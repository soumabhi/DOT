import * as RNFS from '@dr.pogodin/react-native-fs';
import { Device } from '../native/Device';
import { transcribeWithSarvam } from './stt';
import { detectShrutiRoute, speechProvider, transcribeWithShruti } from './voiceInput';
import { speechRouteLabel } from './speechLanguage';
import type { Settings } from './storage';

const CHUNK_SECONDS = 25;

export type TranscribeResult = { text: string; engine: string; segments?: import('./storage').TranscriptSegment[] };

export async function transcribeCall(wavPath: string, settings: Settings, onProgress: (msg: string) => void): Promise<TranscribeResult> {
  const route = await detectShrutiRoute(wavPath, settings, onProgress);
  const engine = speechRouteLabel(route);
  if (route.evidence === 'mixed' && speechProvider(settings)) {
    try {
      const mixed = await transcribeSarvamCall(wavPath, settings.sarvamKey, onProgress);
      if (mixed.text.trim()) return mixed;
    } catch {
      onProgress('Continuing with on-device transcription');
    }
  }
  const chunks = await Device.splitWav(wavPath, CHUNK_SECONDS);
  const segments: NonNullable<TranscribeResult['segments']> = [];
  try {
    for (const [index, path] of chunks.entries()) {
      onProgress(`${engine} ? ${index + 1}/${chunks.length}`);
      const result = await transcribeWithShruti(path, { ...settings, speechLanguage: route.language });
      if (result.text) segments.push({
        text: result.text, startMs: index * CHUNK_SECONDS * 1000,
      });
    }
  } finally {
    if (chunks[0]) await RNFS.unlink(chunks[0].slice(0, chunks[0].lastIndexOf('/'))).catch(() => {});
  }
  return { text: segments.map(segment => segment.text).join('\n'), engine, segments };
}

export async function transcribeSarvamCall(wavPath: string, key: string, onProgress: (msg: string) => void): Promise<TranscribeResult> {
  if (!key.trim()) throw new Error('Add a Sarvam key in Call Config.');
  const chunks = await Device.splitWav(wavPath, CHUNK_SECONDS);
  const segments: NonNullable<TranscribeResult['segments']> = [];
  const parts: string[] = [];
  try {
    for (const [index, path] of chunks.entries()) {
      onProgress(`Sarvam Saaras v4 ? ${index + 1}/${chunks.length}`);
      const result = await transcribeWithSarvam(key.trim(), path, undefined, 'codemix');
      const text = result.text.trim();
      if (!text) continue;
      parts.push(text);
      const offset = index * CHUNK_SECONDS * 1000;
      const timed = result.segments.filter(segment => segment && typeof segment.text === 'string' &&
        Number.isFinite(segment.start) && segment.start >= 0 && segment.start < CHUNK_SECONDS);
      if (!timed.length) segments.push({ text, startMs: offset });
      for (const segment of timed) {
        segments.push({
          text: segment.text,
          startMs: offset + Math.round(segment.start * 1000),
          endMs: Number.isFinite(segment.end) && segment.end >= segment.start
            ? offset + Math.round(Math.min(segment.end, CHUNK_SECONDS) * 1000) : undefined,
        });
      }
    }
  } finally {
    if (chunks[0]) await RNFS.unlink(chunks[0].slice(0, chunks[0].lastIndexOf('/'))).catch(() => {});
  }
  return { text: parts.join('\n'), engine: 'Sarvam Saaras v4', segments };
}
