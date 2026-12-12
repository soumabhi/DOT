/** Sarvam cloud: speech-to-text and chat (contract checked against docs.sarvam.ai on 2 Dec 2026). */
const BASE = 'https://api.sarvam.ai';
const STT_MODEL = 'saaras:v4';
const CHAT_MODEL = 'sarvam-105b';

async function failure(res: Response): Promise<Error> {
  let msg = '';
  try {
    msg = (await res.json())?.error?.message ?? '';
  } catch {}
  if (res.status === 401 || res.status === 403) return new Error('Sarvam rejected the API key. Check it in Settings → AI.');
  if (res.status === 429) return new Error('Sarvam limit reached (credits or requests). Try again later.');
  return new Error(`Sarvam error ${res.status}${msg ? `: ${msg.slice(0, 160)}` : ''}`);
}

export async function transcribeWithSarvam(apiKey: string, wavPath: string, signal?: AbortSignal, mode?: 'codemix'): Promise<{ text: string; segments: { text: string; start: number; end: number }[] }> {
  const form = new FormData();
  form.append('file', { uri: `file://${wavPath}`, name: 'call.wav', type: 'audio/wav' } as any);
  form.append('model', STT_MODEL);
  form.append('timestamp_granularity', 'segment');
  form.append('language_code', 'unknown'); // auto-detect
  if (mode) form.append('mode', mode);
  const res = await fetch(`${BASE}/speech-to-text`, {
    method: 'POST',
    signal,
    headers: { 'api-subscription-key': apiKey },
    body: form,
  });
  if (!res.ok) throw await failure(res);
  const data = await res.json();
  return { text: typeof data.transcript === 'string' ? data.transcript : '', segments: Array.isArray(data.segments) ? data.segments : [] };
}

export async function chatWithSarvam(
  apiKey: string,
  messages: { role: string; content: string }[],
  maxTokens = 2048,
  signal?: AbortSignal,
  format?: 'json',
): Promise<string> {
  const res = await fetch(`${BASE}/v1/chat/completions`, {
    method: 'POST',
    signal,
    headers: { 'api-subscription-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: CHAT_MODEL, messages, max_tokens: maxTokens, temperature: 0.2,
      ...(format === 'json' ? { reasoning_effort: null, response_format: { type: 'json_object' } } : {}),
    }),
  });
  if (!res.ok) throw await failure(res);
  const text = (await res.json())?.choices?.[0]?.message?.content;
  if (!text) throw new Error('Sarvam returned an empty answer.');
  return String(text).trim();
}
