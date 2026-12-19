import * as RNFS from '@dr.pogodin/react-native-fs';
import { Device } from '../native/Device';
import { Bodhan } from '../native/Bodhan';
import { transcribeWithGoogle } from './googleAi';
import type { Settings, TranscriptSegment } from './storage';

const CHUNK_SECONDS = 25;

export type TranscribeResult = { text: string; engine: string; segments?: TranscriptSegment[] };

export function bodhanParams(settings: Settings): { lang: 'hi' | 'or' | 'en'; mode: 'native' | 'romanised' } {
  const lang = settings.speechLanguage === 'en' ? 'en' : settings.speechLanguage === 'or' ? 'or' : 'hi';
  const mode = lang === 'en' ? 'native' : 'romanised';
  return { lang, mode };
}

export async function transcribeWithBodhan(
  wavPath: string,
  settings: Settings,
): Promise<string> {
  if (!Bodhan) throw new Error('On-phone ONNX speech engine is unavailable on this device.');
  const { lang, mode } = bodhanParams(settings);
  return (await Bodhan.transcribeChunk(wavPath, lang, mode)).trim();
}

export async function transcribeCall(
  wavPath: string,
  settings: Settings,
  onProgress: (msg: string) => void,
): Promise<TranscribeResult> {
  const { lang, mode } = bodhanParams(settings);

  if (settings.sttMode === 'cloud' && settings.googleKey.trim()) {
    try {
      onProgress('Transcribing with Gemini Transcribe 1…');
      const text = await transcribeWithGoogle(settings.googleKey, wavPath, lang);
      if (text.trim()) {
        return { text: text.trim(), engine: `Gemini Transcribe 1 (${lang})`, segments: [{ text: text.trim(), startMs: 0 }] };
      }
    } catch {
      onProgress('Gemini STT unavailable, switching to on-phone model…');
    }
  }

  const engine = `Indic-Transcribe Flex (${lang} · ${mode})`;
  const chunks = await Device.splitWav(wavPath, CHUNK_SECONDS);
  const segments: TranscriptSegment[] = [];
  try {
    for (const [index, path] of chunks.entries()) {
      onProgress(`${engine} · ${index + 1}/${chunks.length}`);
      const text = await transcribeWithBodhan(path, settings);
      if (text) {
        segments.push({ text, startMs: index * CHUNK_SECONDS * 1000 });
      }
    }
  } finally {
    for (const path of chunks) {
      if (path !== wavPath) await RNFS.unlink(path).catch(() => {});
    }
  }

  return {
    text: segments.map(s => s.text).join(' ').trim(),
    engine,
    segments,
  };
}
