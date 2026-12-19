import { NativeEventEmitter, NativeModules } from 'react-native';
import { useEffect, useState } from 'react';

const N = NativeModules.CallRecorder;
const emitter = N ? new NativeEventEmitter(N) : null;

export type Direction = 'in' | 'out' | 'manual';

export type Recording = {
  id: string;
  path: string;
  fileName: string;
  displayName: string;
  contactName: string | null;
  number: string | null;
  direction: Direction;
  startedAt: number;
  durationMs: number;
  sizeBytes: number;
  codec: string;
  codecLabel: string;
  sampleRate: number;
  channels: number;
  captureMode: string;
  oneSided: boolean;
  silentYou: boolean;
  silentCaller: boolean;
  starred: boolean;
  bookmarks?: number[];
  tags?: string[];
  note: string;
  exportedUri?: string;
};

export type RecorderConfig = {
  recordMode: 'auto' | 'ask';
  callWaitingMode: 'ask' | 'keep_both';
  transcriptMode: 'ask' | 'auto' | 'off';
  cloudTranscriptReady: boolean;
  autoIncoming: boolean;
  autoOutgoing: boolean;
  skipContacts: 'none' | 'all';
  skippedNumbers: string[];
  skipUnknown: boolean;
  skipPrivate: boolean;
  startDelaySec: number;
  minDurationSec: number;
  captureMode: 'stereo' | 'mixed' | 'micdown';
  codec: string;
  bitrate: number;
  sampleRate: number;
  channels: 'stereo' | 'mono';
  gainYouDb: number;
  gainCallerDb: number;
  fileNameTemplate: string;
  autoExport: boolean;
  autoDeleteDays: number;
  notifyAfterCall: boolean;
  askToRecordWhenOff: boolean;
  vibrateOnStart: boolean;
  skipRinging: boolean;
  consentNotice: boolean;
  consentLanguage: 'en-IN' | 'hi-IN' | 'or-IN';
};

export type CodecInfo = {
  key: string;
  label: string;
  ext: string;
  supported: boolean;
  monoOnly: boolean;
  fixedRate: number | null;
  bitrates: number[];
  defaultBitrate: number;
};

export type Status = {
  ready: boolean;
  step: 'OFF' | 'WORKING' | 'NEED_WIFI' | 'NEED_ACCESS' | 'NEED_PAIR' | 'FAILED' | 'READY' | 'UNSUPPORTED';
  message: string;
  autoClick: boolean;
  canRestart: boolean;
  developer: boolean;
  hideDeveloper?: boolean;
  wifi: boolean;
  enabled: boolean;
  backend: string | null;
  batteryUnrestricted: boolean;
  permissions: Record<string, boolean>;
};

export type Live = {
  direction: Direction;
  number: string | null;
  name: string | null;
  inCall: boolean;
  waitingForAnswer?: boolean;
  recording: boolean;
  paused: boolean;
  elapsedMs: number;
  levelYou: number;
  levelCaller: number;
  captureMode: string | null;
  codec: string | null;
  sampleRate: number;
} | null;

export type PlayerState = {
  id: string | null;
  state: 'playing' | 'paused' | 'ended' | 'stopped';
  positionMs: number;
  durationMs: number;
};

export type PendingPrompt =
  | { id: string; kind: 'transcript'; recordingId: string; auto: boolean; at: number }
  | { id: string; kind: 'call_waiting'; recordingIds: string[]; at: number };

const j = <T,>(p: Promise<string>): Promise<T> => p.then(s => JSON.parse(s) as T);

export const CR = {
  available: !!N,
  getConfig: () => j<RecorderConfig>(N.getConfig()),
  setConfig: (patch: Partial<RecorderConfig>) => j<RecorderConfig>(N.setConfig(JSON.stringify(patch))),
  codecs: () => j<CodecInfo[]>(N.codecs()),
  status: () => j<Status>(N.status()),
  startHelper: (): Promise<boolean> => N.startHelper(),
  stopHelper: (): Promise<boolean> => N.stopHelper(),
  setDeveloper: (on: boolean): Promise<boolean> => N.setDeveloper(on),
  setHideDeveloper: (on: boolean): Promise<boolean> => N.setHideDeveloper(on),
  accessStatus: () => (N?.accessStatus
    ? j<{
        unlocked: boolean;
        remainingCalls?: number;
        trialLimit?: number;
        deviceCode?: string;
        hwId?: string;
        trialCount?: number;
        expiresAt?: number;
      }>(N.accessStatus())
    : Promise.resolve<{
        unlocked: boolean;
        remainingCalls?: number;
        trialLimit?: number;
        deviceCode?: string;
        hwId?: string;
        trialCount?: number;
        expiresAt?: number;
      }>({ unlocked: false })),
  setServerAccess: (unlocked: boolean, expiresAtMs = 0): Promise<boolean> =>
    N?.setServerAccess ? N.setServerAccess(unlocked, expiresAtMs) : Promise.resolve(false),
  encryptE2EE: (publicKeyBase64: string, plaintext: string) =>
    j<{ wrappedKey: string; iv: string; ct: string }>(N.encryptE2EE(publicKeyBase64, plaintext)),
  openScreen: (name: 'accessibility' | 'developer' | 'wifi' | 'about') => N.openScreen(name),
  oneTapSetup: () => j<{ step: string; ok: boolean; output: string }[]>(N.oneTapSetup()),
  shellExec: (cmd: string): Promise<string> => N.shellExec(cmd),
  probe: () =>
    j<{ uid: number; sources: { source: string; open: boolean; nonZero: number; error: string | null }[] }>(N.probe()),
  openBatterySettings: () => N.openBatterySettings(),
  recordNow: () => N.recordNow(),
  recordVoiceNote: () => N.recordVoiceNote(),
  startVoiceQuestion: (): Promise<boolean> => N.startVoiceQuestion(),
  finishVoiceQuestion: (): Promise<string> => N.finishVoiceQuestion(),
  cancelVoiceQuestion: (): Promise<boolean> => N.cancelVoiceQuestion(),
  voiceQuestionLevel: (): Promise<number | null> => N.voiceQuestionLevel(),
  stopNow: () => N.stopNow(),
  pause: () => N.pause(),
  resume: () => N.resume(),
  discard: () => N.discard(),
  live: () => j<Live>(N.live()),
  list: () => j<Recording[]>(N.list()),
  update: (id: string, patch: Partial<Pick<Recording, 'starred' | 'note' | 'displayName' | 'bookmarks' | 'tags'>>) =>
    j<Recording>(N.update(id, JSON.stringify(patch))),
  remove: (ids: string[]): Promise<number> => N.remove(JSON.stringify(ids)),
  exportToMusic: (id: string): Promise<string> => N.exportToMusic(id),
  exportAll: (): Promise<number> => N.exportAll(),
  confirmDeviceUnlock: (): Promise<boolean> => N.confirmDeviceUnlock(),
  share: (id: string) => N.share(id),
  shareTranscript: (format: string, text: string): Promise<boolean> => N.shareTranscript(format, text),
  openWith: (id: string) => N.openWith(id),
  waveform: (id: string, buckets: number) => j<number[]>(N.waveform(id, buckets)),
  toWav16k: (id: string): Promise<string> => N.toWav16k(id),
  storage: () => j<{ usedBytes: number; count: number; freeBytes: number; folder: string }>(N.storage()),
  consentLog: () => j<{ at: number; language: string; number: string | null; spokenOnPhone: boolean }[]>(N.consentLog()),
  consumeLaunchRecording: (): Promise<string | null> => N.consumeLaunchRecording(),
  pendingPrompts: () => j<PendingPrompt[]>(N.pendingPrompts()),
  clearPrompt: (promptId: string): Promise<boolean> => N.clearPrompt(promptId),
  play: (id: string, startMs = 0, speed = 1): Promise<number> => N.play(id, startMs, speed),
  playerPause: () => N.playerPause(),
  playerResume: () => N.playerResume(),
  playerSeek: (ms: number) => N.playerSeek(ms),
  playerSpeed: (s: number) => N.playerSpeed(s),
  playerStop: () => N.playerStop(),
};

export function onEvent<T>(name: 'live' | 'player' | 'recordingsChanged' | 'promptChanged' | 'recordingNotificationOpened', fn: (v: T) => void) {
  const sub = emitter?.addListener(name, (s: string) => fn(JSON.parse(s) as T));
  return () => sub?.remove();
}

export function useLive(): Live {
  const [live, setLive] = useState<Live>(null);
  useEffect(() => {
    let active = true;
    let receivedEvent = false;
    const unsubscribe = onEvent<Live>('live', value => {
      receivedEvent = true;
      setLive(value);
    });
    CR.live().then(value => {
      if (active && !receivedEvent) setLive(value);
    }).catch(() => {});
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);
  return live;
}

export function useRecordings(): [Recording[], () => void, boolean] {
  const [items, setItems] = useState<Recording[]>([]);
  const [loading, setLoading] = useState(true);
  const reload = () => {
    CR.list()
      .then(setItems)
      .catch(() => {})
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    reload();
    return onEvent('recordingsChanged', reload);
  }, []);
  return [items, reload, loading];
}

export function usePlayer(): PlayerState {
  const [st, setSt] = useState<PlayerState>({ id: null, state: 'stopped', positionMs: 0, durationMs: 0 });
  useEffect(() => onEvent<PlayerState>('player', setSt), []);
  return st;
}
