import * as RNFS from '@dr.pogodin/react-native-fs';
import { createSTT, type SttEngine } from 'react-native-sherpa-onnx/stt';
import {
  createEnhancement,
  type EnhancementEngine,
} from 'react-native-sherpa-onnx/enhancement';
import { Device } from '../native/Device';
import { modelPath } from './models';
import { transcribeWithSarvam } from './stt';
import { transcribeWithGoogle } from './googleAi';
import { splitProviders } from './providerRoles';
import { speechProvider, transcribeWithShruti } from './voiceInput';
import type { Settings } from './storage';

// Omnilingual ASR accepts at most ~40 s of audio per pass; Sarvam's sync API ~30 s.
const CHUNK_SECONDS = 25;

let stt: SttEngine | null = null;
let enhancer: EnhancementEngine | null = null;

async function getStt(): Promise<SttEngine> {
  if (stt) return stt;
  const path = await modelPath('stt');
  if (!path) throw new Error('Speech model not downloaded. Open Settings → Models.');
  stt = await createSTT({
    modelPath: { type: 'file', path },
    modelType: 'omnilingual',
    preferInt8: true,
    numThreads: 4,
  });
  return stt;
}

async function getEnhancer(): Promise<EnhancementEngine | null> {
  if (enhancer) return enhancer;
  const path = await modelPath('enhance');
  if (!path) return null;
  try {
    enhancer = await createEnhancement({
      modelPath: { type: 'file', path: path.slice(0, path.lastIndexOf('/')) },
      modelType: 'gtcrn',
      numThreads: 2,
    });
  } catch (e: any) {
    console.log(`[AI] noise reduction unavailable: ${e?.message}`);
    enhancer = null;
  }
  return enhancer;
}

/** Frees model memory (e.g. before loading the LLM on a low-RAM phone). */
export async function releaseSpeechModels(): Promise<void> {
  await stt?.destroy().catch(() => {});
  await enhancer?.destroy().catch(() => {});
  stt = null;
  enhancer = null;
}

export type TranscribeResult = { text: string; engine: string; segments?: import('./storage').TranscriptSegment[] };

/**
 * Transcribes a call recording. Splits it into short chunks, optionally
 * denoises each chunk, then runs on-device STT (or Sarvam cloud per settings).
 */
export async function transcribeCall(
  wavPath: string,
  settings: Settings,
  onProgress: (msg: string) => void,
): Promise<TranscribeResult> {
  if (settings.sttMode !== 'cloud') {
    try {
      const { text, engine } = await transcribeWithShruti(wavPath, settings, undefined, onProgress);
      if (text || settings.sttMode === 'device' || !speechProvider(settings)) return { text, engine };
    } catch (error) {
      if (settings.sttMode === 'device' || !speechProvider(settings)) throw error;
    }
  }

  if (settings.aiEngine === 'none') {
    throw new Error('Choose Sarvam or Google API in Settings → Cloud AI first.');
  }

  if (settings.aiEngine === 'google' || splitProviders(settings)) {
    if (!settings.googleKey.trim()) throw new Error('Add your Google Gemini API key in Settings → Cloud AI.');
    onProgress('Transcribing with Gemini 3.5…');
    const result = await transcribeWithGoogle(settings.googleKey, wavPath, { onProgress });
    return { ...result, engine: 'Gemini 3.5 Transcribe' };
  }

  const chunks = await Device.splitWav(wavPath, CHUNK_SECONDS);
  if (chunks.length === 0) return { text: '', engine: 'none' };

  const deviceReady = (await modelPath('stt')) != null;
  const cloudReady = settings.sarvamKey.trim().length > 0;

  const useCloud = settings.aiEngine === 'sarvam';
  if (useCloud && !cloudReady) throw new Error('Add your Sarvam API key in Settings → Cloud AI.');
  if (!useCloud && !deviceReady) throw new Error('Install the on-phone AI in Settings → Cloud AI.');

  const parts: string[] = [];
  const segments: NonNullable<TranscribeResult['segments']> = [];
  const engineName = useCloud ? 'Sarvam saaras:v4 (online)' : 'Omnilingual ASR (on-device)';
  const enh = useCloud ? null : await getEnhancer();
  const engine = useCloud ? null : await getStt();

  try {
    for (let i = 0; i < chunks.length; i++) {
      onProgress(`Transcribing ${i + 1}/${chunks.length}…`);
      let input = chunks[i];
      if (enh) {
        const clean = input.replace(/\.wav$/, '.clean.wav');
        try {
          await enh.enhanceFile(input, clean);
          if (await RNFS.exists(clean)) input = clean;
        } catch {
          // fall back to the raw chunk
        }
      }
      const result = useCloud
        ? await transcribeWithSarvam(settings.sarvamKey.trim(), input, undefined, 'codemix')
        : { text: (await engine!.transcribeFile(input)).text, segments: [] };
      const offset = i * CHUNK_SECONDS * 1000;
      if (result.text.trim()) {
        parts.push(result.text.trim());
        const timed = result.segments.filter(segment => segment && typeof segment.text === 'string' &&
          Number.isFinite(segment.start) && segment.start >= 0 && segment.start < CHUNK_SECONDS);
        if (timed.length) {
          timed.forEach(segment => segments.push({
            text: segment.text,
            startMs: offset + Math.round(segment.start * 1000),
            endMs: Number.isFinite(segment.end) && segment.end >= segment.start
              ? offset + Math.round(Math.min(segment.end, CHUNK_SECONDS) * 1000) : undefined,
          }));
        } else {
          segments.push({ text: result.text.trim(), startMs: offset });
        }
      }
    }
  } finally {
    // Clean temporary chunk files.
    const dir = chunks[0].substring(0, chunks[0].lastIndexOf('/'));
    RNFS.unlink(dir).catch(() => {});
  }

  return { text: parts.join('\n'), engine: engineName, segments };
}
