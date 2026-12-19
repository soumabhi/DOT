import { NativeEventEmitter, NativeModules } from 'react-native';

type BodhanNative = {
  isReady(): Promise<boolean>;
  modelDir(): Promise<string>;
  transcribeChunk(wavPath: string, lang: string, mode: string): Promise<string>;
  clearOldModels(): Promise<number>;
  downloadModel(): Promise<boolean>;
};

export const Bodhan: BodhanNative | undefined = NativeModules.BodhanOnnx;

export function onBodhanDownloadProgress(fn: (e: { percent: number; label: string }) => void): () => void {
  if (!Bodhan) return () => {};
  const emitter = new NativeEventEmitter(NativeModules.BodhanOnnx);
  const sub = emitter.addListener('bodhanDownloadProgress', fn);
  return () => sub.remove();
}
