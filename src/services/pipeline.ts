import { getCall, getSettings, saveCall, type CallRecord } from './storage';
import { summarize } from './summarize';
import { transcribeCall } from './transcribe';
import { GEMINI_MODEL_LABELS } from './googleAi';
import { summarizeCall } from './llm';
import { CR, type Recording } from '../native/CallRecorder';
import * as RNFS from '@dr.pogodin/react-native-fs';
import { labeledTranscript } from './speakerNames';
import { syncCallDigest } from './callDigest';
import { syncCallToTeam } from './teamSync';
import { Reminders } from '../native/Reminders';
import { parseReminderTime, reminderFields } from './reminderFields';

type Listener = (call: CallRecord) => void;
const listeners = new Set<Listener>();

export type QueueSnapshot = { activeId: string | null; queuedIds: string[] };
type QueueListener = (snapshot: QueueSnapshot) => void;
const queueListeners = new Set<QueueListener>();
const queueOrder: string[] = [];

export function getQueueSnapshot(): QueueSnapshot {
  return { activeId: queueOrder[0] ?? null, queuedIds: queueOrder.slice(1) };
}

export function onQueueUpdated(fn: QueueListener): () => void {
  queueListeners.add(fn);
  fn(getQueueSnapshot());
  return () => queueListeners.delete(fn);
}

function emitQueue() {
  const snap = getQueueSnapshot();
  queueListeners.forEach(l => l(snap));
}

function enqueueId(id: string): number {
  if (!queueOrder.includes(id)) queueOrder.push(id);
  emitQueue();
  return queueOrder.indexOf(id);
}

function dequeueId(id: string) {
  const idx = queueOrder.indexOf(id);
  if (idx >= 0) queueOrder.splice(idx, 1);
  emitQueue();
}

/** Subscribe to live progress of any call being processed. */
export function onCallUpdated(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

async function update(call: CallRecord, patch: Partial<CallRecord>): Promise<CallRecord> {
  Object.assign(call, patch);
  await saveCall(call);
  listeners.forEach(l => l({ ...call }));
  return call;
}

let queue: Promise<unknown> = Promise.resolve();
const pending = new Map<string, Promise<void>>();

export type RecordingModel = 'hi' | 'or' | 'en' | 'gemini';

export async function deleteCallTranscript(callId: string): Promise<void> {
  const call = await getCall(callId);
  if (!call) return;
  if (call.audioPath && call.audioPath.endsWith('.wav')) {
    await RNFS.unlink(call.audioPath).catch(() => { });
  }
  await update(call, {
    transcript: undefined,
    segments: undefined,
    transcriptEngine: undefined,
    speakerNames: undefined,
    speakerJobId: undefined,
    ai: undefined,
    summary: undefined,
    summaryText: undefined,
    summaryEngine: undefined,
    indexed: false,
    progress: undefined,
    error: undefined,
    status: 'done',
  });
  void syncCallDigest();
}

export function rebuildCallTranscript(callId: string, model: RecordingModel, onProgress: (message: string) => void): Promise<void> {
  const existing = pending.get(callId);
  if (existing) return existing;
  const pos = enqueueId(callId);
  if (pos > 0) onProgress(`Queued (#${pos + 1})…`);
  const job = queue.then(async () => {
    const [call, settings] = await Promise.all([getCall(callId), getSettings()]);
    if (!call) throw new Error('Open a saved transcript first.');
    onProgress('Preparing the complete recording…');
    const wav = await RNFS.exists(call.audioPath) ? call.audioPath : await CR.toWav16k(callId);
    const nextSettings = model === 'gemini'
      ? { ...settings, sttMode: 'cloud' as const }
      : { ...settings, speechLanguage: model, sttMode: 'device' as const };
    const result = await transcribeCall(wav, nextSettings, onProgress);
    if (!result.text.trim()) throw new Error('No speech recognized. The previous transcript is still saved.');
    const current = await getCall(callId);
    if (!current) return;
    await update(current, {
      ...{ transcript: result.text, transcriptEngine: result.engine, segments: result.segments, audioPath: wav },
      speakerNames: undefined, speakerJobId: undefined, ai: undefined, summaryText: undefined,
      summary: summarize(result.text), summaryEngine: 'rules', indexed: false, error: undefined, status: 'done',
    });
    if (settings.googleKey.trim()) {
      onProgress('Writing meeting notes…');
      await writeNotes(current, settings);
    }
  }).finally(() => {
    pending.delete(callId);
    dequeueId(callId);
  });
  pending.set(callId, job);
  queue = job.catch(() => { });
  return job;
}

function timestampedInput(call: CallRecord, fallback: string): string {
  const segs = call.segments?.filter(s => s.text.trim()) ?? [];
  if (!segs.length) return labeledTranscript(call) || fallback;
  return segs.map(s => {
    const mins = Math.floor(s.startMs / 60000);
    const secs = String(Math.floor((s.startMs % 60000) / 1000)).padStart(2, '0');
    return `[${mins}:${secs}] ${s.text.trim()}`;
  }).join('\n');
}

async function maybeAutoScheduleReminder(call: CallRecord, followUp?: string) {
  if (!followUp || followUp === 'unknown') return;
  try {
    const fields = reminderFields(followUp, new Date(call.startedAt));
    if (!fields.date || !fields.time) return;
    const dueAt = parseReminderTime(fields.date, fields.time);
    if (!dueAt || dueAt <= Date.now()) return;
    const existing = await Reminders.list().catch(() => []);
    if (existing.some(r => r.recordingId === call.id && r.state === 'pending')) return;
    const isMeeting = /meeting|meet|visit/i.test(followUp);
    const alertAt = isMeeting && dueAt - 5 * 60_000 > Date.now() ? dueAt - 5 * 60_000 : dueAt;
    const label = call.contactName ? `${call.contactName}: ${followUp}` : followUp;
    await Reminders.save(null, label.slice(0, 180), alertAt, call.id, true, isMeeting ? dueAt : null);
  } catch {
    // Non-fatal: user can still tap Review reminder manually.
  }
}

function alignTurnTimestamps(
  turns: { startMs: number; speaker: string; text: string }[],
  existing: { startMs: number; text: string }[] | undefined,
  durationMs: number,
): { startMs: number; speaker: string; text: string }[] {
  if (!turns.length) return turns;
  const maxExisting = existing?.reduce((m, s) => Math.max(m, s.startMs || 0), 0) ?? 0;
  const totalMs = Math.max(durationMs > 0 ? durationMs : 0, maxExisting + 15_000, turns.length * 6_000);
  const distinct = new Set(turns.map(t => Math.round(t.startMs / 1000))).size;
  const monotonic = turns.every((t, i) => i === 0 || t.startMs >= turns[i - 1].startMs);
  const inRange = turns.every(t => t.startMs >= 0 && t.startMs <= totalMs + 5_000);
  if (turns.length === 1) return [{ ...turns[0], startMs: 0 }];
  if (distinct >= Math.min(turns.length, 2) && monotonic && inRange && turns[turns.length - 1].startMs > 0) {
    return turns;
  }
  const totalChars = Math.max(1, turns.reduce((sum, t) => sum + Math.max(10, t.text.length), 0));
  let offset = 0;
  return turns.map((t, i) => {
    const ms = i === 0 ? 0 : Math.min(totalMs - 2_000, Math.round((offset / totalChars) * totalMs));
    offset += Math.max(10, t.text.length);
    return { ...t, startMs: Math.max(0, ms) };
  });
}

async function writeNotes(call: CallRecord, settings: Awaited<ReturnType<typeof getSettings>>) {
  const transcript = call.transcript?.trim();
  if (!transcript) throw new Error('Open a saved transcript first.');
  const ai = await summarizeCall(timestampedInput(call, transcript), settings, { contactName: call.contactName, direction: call.direction });
  const current = await getCall(call.id);
  if (!current || current.transcript?.trim() !== transcript) throw new Error('The transcript changed while generating notes.');
  const durationMs = current.endedAt && current.endedAt > current.startedAt ? current.endedAt - current.startedAt : 0;
  const alignedTurns = ai.turns?.length ? alignTurnTimestamps(ai.turns, current.segments, durationMs) : undefined;
  const speakerNames = alignedTurns?.length
    ? Object.fromEntries([...new Set(alignedTurns.map(t => t.speaker))].map(s => [s, s]))
    : undefined;
  await update(current, {
    ai: alignedTurns ? { ...ai, turns: alignedTurns } : ai,
    summary: summarize(transcript),
    summaryText: ai.summary,
    ...(alignedTurns?.length ? { segments: alignedTurns, speakerNames } : {}),
    summaryEngine: GEMINI_MODEL_LABELS[settings.googleModel] ?? 'Gemini 3.5 Flash-Lite',
  });
  void syncCallDigest();
  void syncCallToTeam(current, settings);
  void maybeAutoScheduleReminder(current, ai.followUp);
}

export function refreshCallNotes(callId: string): Promise<void> {
  const existing = pending.get(callId);
  if (existing) return existing;
  const job = queue.then(async () => {
    const [call, settings] = await Promise.all([getCall(callId), getSettings()]);
    if (!call) throw new Error('Open a saved transcript first.');
    if (!settings.googleKey.trim()) throw new Error('Add your Gemini API key in Call Config.');
    await writeNotes(call, settings);
  }).finally(() => pending.delete(callId));
  pending.set(callId, job);
  queue = job.catch(() => { });
  return job;
}

export function identifyCallSpeakers(callId: string, onProgress: (message: string) => void): Promise<void> {
  return rebuildCallTranscript(callId, 'gemini', onProgress);
}

export async function nameCallSpeakers(callId: string, speakerNames?: Record<string, string>) {
  const call = await getCall(callId);
  if (call) await update(call, { speakerNames });
}

/**
 * Full on-device pipeline for one call:
 * enhance → transcribe → summarise (LLM, with rule-based fallback) → index for search.
 * Calls are processed one at a time so models never compete for RAM.
 */
export function processCall(callId: string, recording?: Recording, automatic = false): Promise<void> {
  const existing = pending.get(callId);
  if (existing) return existing;
  const pos = enqueueId(callId);
  const job = queue.then(async () => {
    const existingCall = await getCall(callId);
    if (recording && !existingCall) {
      const wav = await CR.toWav16k(callId);
      await saveCall({
        id: callId,
        title: recording.displayName,
        contactName: recording.contactName ?? undefined,
        direction: recording.direction,
        startedAt: recording.startedAt,
        endedAt: recording.startedAt + recording.durationMs,
        audioPath: wav,
        source: recording.captureMode,
        consentAt: 0,
        automatic,
        status: 'processing',
        progress: pos > 0 ? `Queued (#${pos + 1})…` : 'Preparing audio…',
      });
    } else if (existingCall && !existingCall.transcript?.trim()) {
      await update(existingCall, { status: 'processing', error: undefined, progress: 'Preparing audio…' });
    }
    await runPipeline(callId);
  }).finally(() => {
    pending.delete(callId);
    dequeueId(callId);
  });
  pending.set(callId, job);
  queue = job.catch(() => { });
  return job;
}

async function runPipeline(callId: string): Promise<void> {
  const call = await getCall(callId);
  if (!call || call.status === 'done') return;
  const savedSettings = await getSettings();
  const settings = call.automatic ? { ...savedSettings, sttMode: 'device' as const, cloudSummary: false } : savedSettings;

  await update(call, { status: 'processing', error: undefined, progress: 'Preparing audio…' });

  try {
    // 1. Speech to text
    if (typeof call.transcript !== 'string') {
      const audioPath = await RNFS.exists(call.audioPath) ? call.audioPath : await CR.toWav16k(callId);
      const { text, engine, segments } = await transcribeCall(audioPath, settings, msg =>
        update(call, { progress: msg }),
      );
      await update(call, {
        audioPath,
        transcript: text,
        segments,
        transcriptEngine: engine,
        summary: summarize(text),
        progress: 'Transcript ready',
      });
    }
    const text = call.transcript ?? '';

    if (!text.trim()) {
      await update(call, {
        status: 'error',
        transcript: undefined,
        progress: undefined,
        error: 'No speech detected. Check the speech language and retry.',
      });
      return;
    }

    // 2. AI summary (Gemini text-only, cached — never re-called if already generated)
    if (settings.googleKey.trim() && !call.ai) {
      await update(call, { progress: 'Writing summary…' });
      try {
        const ai = await summarizeCall(timestampedInput(call, text), settings, { contactName: call.contactName, direction: call.direction });
        const speakerNames = ai.turns?.length
          ? Object.fromEntries([...new Set(ai.turns.map(t => t.speaker))].map(s => [s, s]))
          : undefined;
        await update(call, {
          ai,
          title: ai.title && ai.title !== 'unknown' ? ai.title : call.title,
          summaryText: ai.summary,
          ...(ai.turns?.length ? { segments: ai.turns, speakerNames } : {}),
          summaryEngine: GEMINI_MODEL_LABELS[settings.googleModel] ?? 'Gemini 3.5 Flash-Lite',
        });
        void maybeAutoScheduleReminder(call, ai.followUp);
      } catch (e: any) {
        await update(call, { summaryEngine: `rules (LLM failed: ${e.message})` });
      }
    } else {
      await update(call, { summaryEngine: 'rules' });
    }

    // 3. Done — update local digest and mark done
    await update(call, { status: 'done', progress: undefined });
    void syncCallDigest();
    void syncCallToTeam(call, settings);
  } catch (e: any) {
    await update(call, { status: 'error', progress: undefined, error: e.message ?? String(e) });
  }
}
