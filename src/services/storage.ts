import { open, type DB } from '@op-engineering/op-sqlite';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as RNFS from '@dr.pogodin/react-native-fs';
import type { Summary } from './summarize';
import type { LlmSummary } from './llm';

export type CallStatus = 'recording' | 'processing' | 'done' | 'error';

export type TranscriptSegment = { text: string; startMs: number; endMs?: number; speaker?: string };

export type CallRecord = {
  id: string;
  title?: string;
  startedAt: number;
  endedAt?: number;
  audioPath: string;
  source: string;
  consentAt: number;
  consentLanguage?: string;
  status: CallStatus;
  progress?: string;
  transcript?: string;
  segments?: TranscriptSegment[];
  speakerJobId?: string;
  speakerNames?: Record<string, string>;
  contactName?: string;
  direction?: string;
  transcriptEngine?: string;
  summary?: Summary;
  ai?: LlmSummary;
  summaryText?: string;
  summaryEngine?: string;
  indexed?: boolean;
  automatic?: boolean;
  error?: string;
};

export type SttMode = 'device' | 'cloud' | 'auto';

export type Settings = {
  sarvamKey: string;
  googleKey: string;
  googleModel: 'gemini-3.5-flash-lite' | 'gemini-4-hydrogen' | 'gemini-helium';
  openVinoUrl: string;
  callAnswerEngine: 'selected' | 'google';
  aiWorkflow: 'split' | 'single';
  answerLanguage: 'en' | 'hi' | 'hinglish' | 'od';
  answerLanguageVersion: 2;
  dotVoiceId: string;
  dotVoicePreset: 'shubh' | 'ritu' | 'custom';
  dotVoiceLanguage: 'en-IN' | 'hi-IN' | 'od-IN';
  /** Cloud AI (Sarvam / Google) or none by default — no local models required. */
  aiEngine: 'none' | 'sarvam' | 'google' | 'local';
  sttMode: SttMode;
  speechLanguage: 'auto' | 'hi' | 'or' | 'en';
  speechLanguageVersion: 1;
  cloudSummary: boolean;
  consentLanguage: 'en-IN' | 'hi-IN' | 'or-IN';
  speakConsent: boolean;
  preferShizuku: boolean;
  onboarded: boolean;
  teamMode: 'solo' | 'team';
  teamSupabaseUrl: string;
  teamSupabaseKey: string;
  teamCompanyCode: string;
  teamDeviceId: string;
  teamAgentName: string;
  teamHwId: string;
  termsAcceptedAt: number;
};

export const DEFAULT_SETTINGS: Settings = {
  sarvamKey: '',
  googleKey: '',
  googleModel: 'gemini-3.5-flash-lite',
  openVinoUrl: 'http://127.0.0.1:8790',
  callAnswerEngine: 'google',
  aiWorkflow: 'split',
  answerLanguage: 'hinglish',
  answerLanguageVersion: 2,
  dotVoiceId: '',
  dotVoicePreset: 'shubh',
  dotVoiceLanguage: 'hi-IN',
  aiEngine: 'google',
  sttMode: 'device',
  speechLanguage: 'hi',
  speechLanguageVersion: 1,
  cloudSummary: true,
  consentLanguage: 'hi-IN',
  speakConsent: true,
  preferShizuku: true,
  onboarded: false,
  teamMode: 'solo',
  teamSupabaseUrl: '',
  teamSupabaseKey: '',
  teamCompanyCode: '',
  teamDeviceId: '',
  teamAgentName: '',
  teamHwId: '',
  termsAcceptedAt: 0,
};

const CALLS_KEY = 'calls.v1';
const SETTINGS_KEY = 'settings.v1';
const CONSENT_LOG_KEY = 'consent-log.v1';

let callDatabase: Promise<DB> | undefined;

function callsDb(): Promise<DB> {
  if (!callDatabase) {
    callDatabase = (async () => {
      const db = open({ name: 'dot-calls.sqlite' });
      try {
        await db.execute('CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, started_at INTEGER NOT NULL, payload TEXT NOT NULL)');
        await db.execute('CREATE INDEX IF NOT EXISTS calls_started_at ON calls(started_at)');
        await db.execute('CREATE TABLE IF NOT EXISTS deleted_calls (id TEXT PRIMARY KEY)');
        const legacy = await AsyncStorage.getItem(CALLS_KEY);
        if (legacy) {
          const records: CallRecord[] = JSON.parse(legacy);
          await db.transaction(async tx => {
            for (const record of records) {
              await tx.execute('INSERT OR IGNORE INTO calls (id, started_at, payload) VALUES (?, ?, ?)',
                [record.id, record.startedAt, JSON.stringify(record)]);
            }
          });
          await AsyncStorage.removeItem(CALLS_KEY);
        }
        return db;
      } catch (error) {
        db.close();
        throw error;
      }
    })().catch(error => {
      callDatabase = undefined;
      throw error;
    });
  }
  return callDatabase;
}

export async function listCalls(range?: { start: number; end: number }): Promise<CallRecord[]> {
  const db = await callsDb();
  const result = range
    ? await db.execute('SELECT payload FROM calls WHERE started_at >= ? AND started_at < ? ORDER BY started_at DESC', [range.start, range.end])
    : await db.execute('SELECT payload FROM calls ORDER BY started_at DESC');
  return result.rows.map(row => JSON.parse(String(row.payload)) as CallRecord);
}

export async function getCall(id: string): Promise<CallRecord | undefined> {
  const db = await callsDb();
  const { rows } = await db.execute('SELECT payload FROM calls WHERE id = ?', [id]);
  return rows[0] ? JSON.parse(String(rows[0].payload)) as CallRecord : undefined;
}

export async function saveCall(call: CallRecord): Promise<void> {
  const db = await callsDb();
  await db.transaction(async tx => {
    await tx.execute(
      'INSERT INTO calls (id, started_at, payload) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM deleted_calls WHERE id = ?) ON CONFLICT(id) DO UPDATE SET started_at=excluded.started_at, payload=excluded.payload',
      [call.id, call.startedAt, JSON.stringify(call), call.id],
    );
  });
}

export async function deleteCall(id: string): Promise<void> {
  const db = await callsDb();
  let target: CallRecord | undefined;
  await db.transaction(async tx => {
    const { rows } = await tx.execute('SELECT payload FROM calls WHERE id = ?', [id]);
    if (rows[0]) target = JSON.parse(String(rows[0].payload)) as CallRecord;
    await tx.execute('INSERT OR IGNORE INTO deleted_calls (id) VALUES (?)', [id]);
    await tx.execute('DELETE FROM calls WHERE id = ?', [id]);
  });
  if (target?.audioPath) await RNFS.unlink(target.audioPath).catch(() => {});
}

export async function getSettings(): Promise<Settings> {
  const raw = await AsyncStorage.getItem(SETTINGS_KEY);
  const saved: Partial<Settings> = raw ? JSON.parse(raw) : {};
  const settings = { ...DEFAULT_SETTINGS, ...saved };
  if (settings.aiEngine === 'google') settings.aiEngine = settings.sarvamKey.trim() ? 'sarvam' : 'none';
  if (settings.sttMode === 'cloud') settings.sttMode = 'device';
  if (saved.answerLanguageVersion !== 2) {
    settings.answerLanguageVersion = 2;
    if (settings.answerLanguage === 'en') settings.answerLanguage = DEFAULT_SETTINGS.answerLanguage;
  }
  if (saved.speechLanguageVersion !== 1 || !['auto', 'hi', 'or', 'en'].includes(settings.speechLanguage)) {
    settings.speechLanguageVersion = 1;
    settings.speechLanguage = DEFAULT_SETTINGS.speechLanguage;
  }
  if (settings.answerLanguage !== 'en' && settings.answerLanguage !== 'hi' && settings.answerLanguage !== 'hinglish' && settings.answerLanguage !== 'od') {
    settings.answerLanguage = DEFAULT_SETTINGS.answerLanguage;
  }
  return settings;
}

let settingsWriteQueue: Promise<unknown> = Promise.resolve();

export function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const job = settingsWriteQueue.then(async () => {
    const next = { ...(await getSettings()), ...patch };
    await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    return next;
  });
  settingsWriteQueue = job.catch(() => {});
  return job;
}

// ------------------------------------------------------------ Consent log

export type ConsentEvent = {
  id: string;
  at: number;
  callId: string;
  kind: 'announced' | 'acknowledged' | 'recording_started' | 'recording_stopped' | 'deleted';
  language?: string;
  text?: string;
  spoken?: boolean;
};

export async function listConsentEvents(): Promise<ConsentEvent[]> {
  const raw = await AsyncStorage.getItem(CONSENT_LOG_KEY);
  const items: ConsentEvent[] = raw ? JSON.parse(raw) : [];
  return items.sort((a, b) => b.at - a.at);
}

export async function logConsentEvent(e: Omit<ConsentEvent, 'id' | 'at'>): Promise<void> {
  const items = await listConsentEvents();
  items.push({ ...e, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at: Date.now() });
  // Consent records are retained (append-only); cap to the latest 5000 entries.
  await AsyncStorage.setItem(CONSENT_LOG_KEY, JSON.stringify(items.slice(-5000)));
}
