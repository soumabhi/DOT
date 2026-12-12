import { NativeModules } from 'react-native';
import type { Settings } from './storage';
import { transcribeWithGoogle } from './googleAi';
import { transcribeWithSarvam } from './stt';
import { splitProviders } from './providerRoles';
import { chooseSpeechRoute, speechRouteLabel, type SpeechRoute } from './speechLanguage';

export function speechProvider(settings: Settings): 'google' | 'sarvam' | null {
  if (splitProviders(settings)) return 'google';
  if (settings.aiEngine === 'google' && settings.googleKey.trim()) return 'google';
  if (settings.aiEngine === 'sarvam' && settings.sarvamKey.trim()) return 'sarvam';
  return null;
}

export function canUseSpeech(settings: Settings) {
  return (settings.sttMode !== 'cloud' && !!NativeModules.DotNeedle?.transcribe)
    || (settings.sttMode !== 'device' && !!speechProvider(settings));
}

export async function transcribeWithShruti(path: string, settings: Settings, signal?: AbortSignal, onProgress?: (message: string) => void) {
  if (signal?.aborted) throw new Error('Transcription cancelled.');
  const needle = NativeModules.DotNeedle;
  if (!needle?.transcribe) throw new Error('Offline speech is unavailable on this device.');
  let route: SpeechRoute;
  if (settings.speechLanguage === 'auto') {
    onProgress?.('Checking the spoken language on this phone…');
    let windows: Record<string, number>[] = [];
    try {
      if (needle.detectSpeechLanguage) windows = await needle.detectSpeechLanguage(path);
    } catch (error) {
      console.warn('Offline speech language detection unavailable:', (error as Error).message);
    }
    route = chooseSpeechRoute(windows);
  } else {
    route = { language: settings.speechLanguage, evidence: 'manual' };
  }
  if (signal?.aborted) throw new Error('Transcription cancelled.');
  const engine = speechRouteLabel(route);
  onProgress?.(`Transcribing with ${engine}…`);
  const text: string = await needle.transcribe(path, route.language);
  if (signal?.aborted) throw new Error('Transcription cancelled.');
  return { text: text.trim(), engine, route };
}

export async function transcribeQuestion(path: string, settings: Settings, signal: AbortSignal) {
  if (settings.sttMode !== 'cloud') {
    try {
      const spokenLanguage = settings.speechLanguage === 'auto' ? 'hi' : settings.speechLanguage;
      const local = await transcribeWithShruti(path, { ...settings, speechLanguage: spokenLanguage }, signal);
      if (local.text || settings.sttMode === 'device') return local.text;
    } catch (error) {
      if (signal.aborted || settings.sttMode === 'device') throw error;
    }
  }
  const provider = speechProvider(settings);
  if (provider && settings.sarvamKey.trim() && ['auto', 'hi'].includes(settings.speechLanguage)) {
    try {
      const mixed = await transcribeWithSarvam(settings.sarvamKey.trim(), path, signal, 'codemix');
      if (mixed.text.trim() || provider === 'sarvam') return mixed.text;
    } catch (error) {
      if (signal.aborted || provider === 'sarvam') throw error;
    }
  }
  if (provider === 'google') return (await transcribeWithGoogle(settings.googleKey, path, { question: true, signal })).text;
  if (provider === 'sarvam') return (await transcribeWithSarvam(settings.sarvamKey.trim(), path, signal, 'codemix')).text;
  throw new Error('Connect Gemini or Sarvam in Settings → Cloud AI.');
}
