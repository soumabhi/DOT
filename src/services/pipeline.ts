import { getCall, getSettings, saveCall, type CallRecord } from './storage';
import { summarize } from './summarize';
import { transcribeCall } from './transcribe';
import { isLlmReady, releaseLlm, summarizeCall } from './llm';
import { indexCall, isSearchReady, releaseSearch } from './vectorIndex';
import { CR, type Recording } from '../native/CallRecorder';
import * as RNFS from '@dr.pogodin/react-native-fs';
import { analyzeSpeakers } from './sarvamSpeakers';
import { answerProvider } from './providerRoles';
import { labeledTranscript } from './speakerNames';

type Listener = (call: CallRecord) => void;
const listeners = new Set<Listener>();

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

export type RecordingModel = 'auto' | 'hi' | 'or' | 'sarvam';

export function rebuildCallTranscript(callId: string, model: RecordingModel, onProgress: (message: string) => void): Promise<void> {
  const existing = pending.get(callId);
  if (existing) return existing;
  const job = queue.then(async () => {
    const [call, settings] = await Promise.all([getCall(callId), getSettings()]);
    if (!call) throw new Error('Open a saved transcript first.');
    onProgress('Preparing the complete recording');
    const wav = await RNFS.exists(call.audioPath) ? call.audioPath : await CR.toWav16k(callId);
    const result = await (model === 'sarvam'
      ? (async () => {
        if (!settings.sarvamKey.trim()) throw new Error('Connect Sarvam in Call Config.');
        const segments = await analyzeSpeakers(settings.sarvamKey.trim(), wav, call.speakerJobId,
          async speakerJobId => { await update(call, { speakerJobId }); }, onProgress);
        return { text: segments.map(segment => segment.text).join('\n'), engine: 'Sarvam Saaras v4', segments };
      })()
      : transcribeCall(wav, { ...settings, speechLanguage: model, sttMode: model === 'auto' ? settings.sttMode : 'device' }, onProgress));
    if (!result.text.trim()) throw new Error('No speech recognized. The previous transcript is still saved.');
    const current = await getCall(callId);
    if (!current) return;
    await update(current, {
      ...{ transcript: result.text, transcriptEngine: result.engine, segments: result.segments, audioPath: wav },
      speakerNames: undefined, speakerJobId: undefined, ai: undefined, summaryText: undefined,
      summary: summarize(result.text), summaryEngine: 'rules', indexed: false, error: undefined, status: 'done',
    });
    if ((settings.cloudSummary && settings.sarvamKey.trim()) || await isLlmReady()) {
      onProgress('Writing meeting notes');
      await writeNotes(current, settings);
    }
  }).finally(() => pending.delete(callId));
  pending.set(callId, job);
  queue = job.catch(() => { });
  return job;
}

async function writeNotes(call: CallRecord, settings: Awaited<ReturnType<typeof getSettings>>) {
  const transcript = call.transcript?.trim();
  if (!transcript) throw new Error('Open a saved transcript first.');
  const cloud = settings.cloudSummary && !!settings.sarvamKey.trim();
  try {
    const ai = await summarizeCall(labeledTranscript(call) || transcript, settings);
    const current = await getCall(call.id);
    if (!current || current.transcript?.trim() !== transcript) throw new Error('The transcript changed while generating notes.');
    await update(current, {
      ai, summary: summarize(transcript), summaryText: ai.summary,
      summaryEngine: cloud ? 'Sarvam 105B' : 'On-phone AI'
    });
  } finally {
    if (!cloud) await releaseLlm();
  }
}

export function refreshCallNotes(callId: string): Promise<void> {
  const existing = pending.get(callId);
  if (existing) return existing;
  const job = queue.then(async () => {
    const [call, settings] = await Promise.all([getCall(callId), getSettings()]);
    if (!call) throw new Error('Open a saved transcript first.');
    const cloud = settings.cloudSummary && !!settings.sarvamKey.trim();
    if (!cloud && !await isLlmReady()) throw new Error('Download the offline notes model in Call Config, or enable Sarvam notes.');
    await writeNotes(call, settings);
  }).finally(() => pending.delete(callId));
  pending.set(callId, job);
  queue = job.catch(() => { });
  return job;
}

export function identifyCallSpeakers(callId: string, onProgress: (message: string) => void): Promise<void> {
  return rebuildCallTranscript(callId, 'sarvam', onProgress);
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
  const job = queue.then(async () => {
    if (recording && !await getCall(callId)) {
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
      });
    }
    await runPipeline(callId);
  }).finally(() => pending.delete(callId));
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

    // 2. AI summary
    const isCloud = settings.cloudSummary && !!settings.sarvamKey.trim();
    if (isCloud || (await isLlmReady())) {
      await update(call, { progress: 'Writing summary…' });
      try {
        const ai = await summarizeCall(labeledTranscript(call) || text, settings);
        await update(call, {
          ai,
          title: ai.title && ai.title !== 'unknown' ? ai.title : call.title,
          summaryText: ai.summary,
          summaryEngine: isCloud ? 'Sarvam 105B' : 'On-phone AI',
        });
      } catch (e: any) {
        await update(call, { summaryEngine: `rules (LLM failed: ${e.message})` });
      }
      if (!isCloud) await releaseLlm();
    } else {
      await update(call, { summaryEngine: 'rules' });
    }

    // 3. Semantic index
    if (settings.aiEngine === 'local' && (await isSearchReady())) {
      await update(call, { progress: 'Indexing for search…' });
      try {
        await indexCall(call);
        await update(call, { indexed: true });
      } catch (e: any) {
        await update(call, { indexed: false, error: `Search indexing failed: ${e.message}` });
      }
      await releaseSearch();
    }

    await update(call, { status: 'done', progress: undefined });
  } catch (e: any) {
    await update(call, { status: 'error', progress: undefined, error: e.message ?? String(e) });
  }
}
