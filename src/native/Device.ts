import { NativeModules } from 'react-native';

export type DeviceInfo = {
  androidId: string;
  manufacturer: string;
  model: string;
  device: string;
  sdk: number;
  packageName: string;
  signatureSha256: string;
  installer: string;
  debuggable: boolean;
  emulator: boolean;
  rooted: boolean;
  fingerprint: string;
};

type DeviceNative = {
  getTtsLanguages(): Promise<string[]>;
  speak(text: string, languageTag: string): Promise<string | null>;
  stopSpeaking(): Promise<boolean>;
  synthesizeSample(text: string, languageTag: string): Promise<string>;
  bundledSample(name: string): Promise<string>;
  playAudio(path: string): Promise<number>;
  stopAudio(): Promise<boolean>;
  getAudioDurationMs(path: string): Promise<number>;
  splitWav(path: string, chunkSeconds: number): Promise<string[]>;
  getDeviceInfo(): Promise<DeviceInfo>;
};

const native = NativeModules.DeviceModule as DeviceNative | undefined;

function requireNative(): DeviceNative {
  if (!native) {
    throw new Error('DeviceModule is not linked. Rebuild the Android app.');
  }
  return native;
}

export const Device = {
  ttsLanguages: () => requireNative().getTtsLanguages(),
  speak: (text: string, lang: string) => requireNative().speak(text, lang),
  bundledSample: (name: string) => requireNative().bundledSample(name),
  synthesizeSample: (text: string, lang: string) => requireNative().synthesizeSample(text, lang),
  stopSpeaking: () => requireNative().stopSpeaking(),
  play: (path: string) => requireNative().playAudio(path),
  stopAudio: () => requireNative().stopAudio(),
  durationMs: (path: string) => requireNative().getAudioDurationMs(path),
  splitWav: (path: string, chunkSeconds: number) =>
    requireNative().splitWav(path, chunkSeconds),
  info: () => requireNative().getDeviceInfo(),
};
