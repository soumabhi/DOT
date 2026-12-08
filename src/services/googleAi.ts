import type { TranscriptSegment } from './storage';
import { Device } from '../native/Device';
import * as RNFS from '@dr.pogodin/react-native-fs';

/** Google Gemini API: direct audio transcription and chat/summaries without on-phone models. */
const MODEL = 'gemini-3.5-flash-lite';
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

const googleHost = 'https://generativelanguage.googleapis.com';
const inlineLimit = 6 * 1024 * 1024;
const partSeconds = 29 * 60;

async function failure(res: Response): Promise<Error> {
  let msg = '';
  try {
    msg = (await res.json())?.error?.message ?? '';
  } catch {}
  if (res.status === 401 || res.status === 403) {
    return new Error(`Google API key rejected. Check it in Settings → Cloud AI.${msg ? ` (${msg.slice(0, 100)})` : ''}`);
  }
  if (res.status === 429) return new Error('Google API rate limit reached. Try again in a moment.');
  return new Error(`Google API error ${res.status}${msg ? `: ${msg.slice(0, 140)}` : ''}`);
}

export function parseGoogleTranscript(data: any, offsetMs = 0, partLabel = '') {
  const blocks = (data.steps ?? []).flatMap((step: any) => step.type === 'model_output' ? step.content ?? [] : []);
  const output = blocks.length ? blocks : data.outputs ?? [];
  const text = output.filter((entry: any) => entry.type === 'text' && typeof entry.text === 'string')
    .map((entry: any) => entry.text.trim()).filter(Boolean).join('\n');
  const labels = new Map<string, string>();
  const segments: TranscriptSegment[] = [];
  for (const entry of output) {
    for (const word of entry.annotations ?? []) {
      if (word.type !== 'word_info' || typeof word.text !== 'string' || !word.text.trim()) continue;
      const start = /^\d+(?:\.\d+)?s$/.test(word.start_offset) ? Number(word.start_offset.slice(0, -1)) * 1000 : NaN;
      const end = /^\d+(?:\.\d+)?s$/.test(word.end_offset) ? Number(word.end_offset.slice(0, -1)) * 1000 : NaN;
      if (!Number.isFinite(start)) continue;
      const speakerId = typeof word.speaker === 'string' ? word.speaker : '';
      if (speakerId && !labels.has(speakerId)) labels.set(speakerId, `${partLabel}Speaker ${labels.size + 1}`);
      const speaker = labels.get(speakerId);
      const startMs = Math.round(offsetMs + start);
      const endMs = Number.isFinite(end) && end >= start ? Math.round(offsetMs + end) : undefined;
      const previous = segments[segments.length - 1];
      if (previous && previous.speaker === speaker && startMs >= previous.startMs &&
          startMs - (previous.endMs ?? previous.startMs) < 1300 && previous.text.length < 220) {
        previous.text += (/^[.,!?;:?]/u.test(word.text.trim()) ? '' : ' ') + word.text.trim();
        previous.endMs = endMs ?? previous.endMs;
      } else {
        segments.push({ text: word.text.trim(), startMs, endMs, speaker });
      }
    }
  }
  return { text: text || segments.map(segment => segment.text).join('\n'), segments };
}

async function transcribePart(
  path: string, size: number, apiKey: string, question: boolean, offsetMs: number, partLabel: string, signal?: AbortSignal,
): Promise<{ text: string; segments: TranscriptSegment[] }> {
  const headers = { 'x-goog-api-key': apiKey.trim(), 'Content-Type': 'application/json' };
  let fileName: string | undefined;
  try {
    let input;
    if (size <= inlineLimit) {
      input = { type: 'audio', mime_type: 'audio/wav', data: await RNFS.readFile(path, 'base64') };
    } else {
      const start = await fetch(`${googleHost}/upload/v1beta/files`, {
        method: 'POST', signal, headers: { ...headers, 'X-Goog-Upload-Protocol': 'resumable',
          'X-Goog-Upload-Command': 'start', 'X-Goog-Upload-Header-Content-Type': 'audio/wav',
          'X-Goog-Upload-Header-Content-Length': String(size) },
        body: JSON.stringify({ file: { display_name: 'DOT audio' } }),
      });
      if (!start.ok) throw await failure(start);
      const url = start.headers.get('x-goog-upload-url');
      if (!url?.startsWith(`${googleHost}/`)) throw new Error('Google did not return an upload session.');
      const upload = RNFS.uploadFiles({ toUrl: url, method: 'POST', binaryStreamOnly: true,
        headers: { 'Content-Type': 'audio/wav', 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' },
        files: [{ filename: 'audio.wav', filepath: path, filetype: 'audio/wav' }],
      });
      const cancel = () => RNFS.stopUpload(upload.jobId);
      signal?.addEventListener('abort', cancel, { once: true });
      const result = await upload.promise.finally(() => signal?.removeEventListener('abort', cancel));
      if (result.statusCode < 200 || result.statusCode >= 300) throw new Error(`Google upload returned HTTP ${result.statusCode}.`);
      let file = JSON.parse(result.body).file;
      if (typeof file?.name === 'string' && /^files\/[\w-]+$/.test(file.name)) fileName = file.name;
      if (!fileName || typeof file.uri !== 'string') throw new Error('Google did not return an audio file.');
      for (let attempt = 0; file.state === 'PROCESSING' && attempt < 30; attempt++) {
        await new Promise<void>(resolve => setTimeout(resolve, 1000));
        const status = await fetch(`${googleHost}/v1beta/${fileName}`, { headers, signal });
        if (!status.ok) throw await failure(status);
        file = await status.json();
      }
      if (file.state && file.state !== 'ACTIVE') throw new Error('Google could not prepare this audio file.');
      input = { type: 'file', file_uri: file.uri };
    }
    const response = await fetch(`${googleHost}/v1beta/interactions`, {
      method: 'POST', headers, signal,
      body: JSON.stringify({ model: 'models/gemini-3.5-transcribe', store: false, input: [input],
        generation_config: { transcription_config: { mode: question ? { type: 'verbatim' } :
          { type: 'verbatim', diarization_mode: 'speaker', timestamp_granularities: ['word'] } } },
      }),
    });
    if (!response.ok) throw await failure(response);
    const data = await response.json();
    if (data.status && data.status !== 'completed') throw new Error('Google did not complete the transcription.');
    return parseGoogleTranscript(data, offsetMs, partLabel);
  } finally {
    if (fileName) {
      await fetch(`${googleHost}/v1beta/${fileName}`, { method: 'DELETE', headers }).catch(() => {});
    }
  }
}

export async function transcribeWithGoogle(apiKey: string, audioPath: string,
  options?: { question?: boolean; signal?: AbortSignal; onProgress?: (message: string) => void },
): Promise<{ text: string; segments: TranscriptSegment[] }> {
  const size = (await RNFS.stat(audioPath)).size;
  // DOT normalizes call and question audio to 16 kHz mono PCM16.
  if (size <= partSeconds * 32_000 + 44) {
    return transcribePart(audioPath, size, apiKey, !!options?.question, 0, '', options?.signal);
  }
  const paths = await Device.splitWav(audioPath, partSeconds);
  if (!paths.length) throw new Error('Could not prepare the long recording for transcription.');
  const texts: string[] = [];
  const segments: TranscriptSegment[] = [];
  try {
    for (const [index, path] of paths.entries()) {
      options?.onProgress?.(`Transcribing part ${index + 1} of ${paths.length}?`);
      const part = await transcribePart(path, (await RNFS.stat(path)).size, apiKey, false, index * partSeconds * 1000,
        `Part ${index + 1} ? `, options?.signal);
      texts.push(part.text);
      segments.push(...part.segments);
    }
  } finally {
    await RNFS.unlink(paths[0].substring(0, paths[0].lastIndexOf('/'))).catch(() => {});
  }
  return { text: texts.filter(Boolean).join('\n'), segments };
}

export async function chatWithGoogle(
  apiKey: string,
  messages: { role: string; content: string }[],
  maxTokens = 2048,
  signal?: AbortSignal,
  json = false,
): Promise<string> {
  const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  const contents = messages
    .filter(m => m.role !== 'system')
    .map(m => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

  const body: any = {
    contents,
    generationConfig: { maxOutputTokens: maxTokens, ...(json ? { responseMimeType: 'application/json' } : {}) },
  };
  if (sys) body.systemInstruction = { parts: [{ text: sys }] };

  const res = await fetch(ENDPOINT, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey.trim() },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await failure(res);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? '').join('').trim();
  if (!text) throw new Error('Google AI returned an empty answer.');
  return text;
}
