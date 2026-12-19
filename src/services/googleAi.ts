import * as RNFS from '@dr.pogodin/react-native-fs';

export type GeminiModel = 'gemini-3.5-flash-lite' | 'gemini-4-hydrogen' | 'gemini-helium';

export const GEMINI_MODEL_LABELS: Record<GeminiModel, string> = {
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite',
  'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
  'gemini-helium': 'Gemini Helium',
};

const DEFAULT_MODEL: GeminiModel = 'gemini-3.5-flash-lite';
const TRANSCRIBE_MODEL = 'gemini-transcribe-1';
const urlFor = (model: string) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

function mimeFor(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase();
  if (ext === 'ogg' || ext === 'opus') return 'audio/ogg';
  if (ext === 'm4a' || ext === 'mp4') return 'audio/mp4';
  if (ext === 'amr') return 'audio/amr';
  return 'audio/wav';
}

async function failure(res: Response): Promise<Error> {
  let msg = '';
  try {
    msg = (await res.json())?.error?.message ?? '';
  } catch {}
  if (res.status === 401 || res.status === 403) {
    return new Error(`Gemini rejected the API key. Check Call Config.${msg ? ` (${msg.slice(0, 100)})` : ''}`);
  }
  if (res.status === 400) {
    return new Error(`Gemini request error: ${msg ? msg.slice(0, 140) : 'invalid argument'}`);
  }
  if (res.status === 429) return new Error('Gemini rate limit reached. Try again shortly.');
  return new Error(`Gemini error ${res.status}${msg ? `: ${msg.slice(0, 140)}` : ''}`);
}

export async function chatWithGoogle(
  apiKey: string,
  messages: { role: string; content: string }[],
  maxTokens = 2048,
  signal?: AbortSignal,
  json = false,
  model: GeminiModel = DEFAULT_MODEL,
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
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: maxTokens,
      ...(json ? { responseMimeType: 'application/json' } : {}),
    },
  };
  if (sys) body.systemInstruction = { parts: [{ text: sys }] };

  const fallbacks = [...new Set<string>([
    model,
    'gemini-helium',
    'gemini-4-hydrogen',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-3.6-flash',
  ])];
  let lastErr: Error | null = null;
  for (let i = 0; i < fallbacks.length; i++) {
    const candidate = fallbacks[i];
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), i === 0 ? 14_000 : 18_000);
    const onParentAbort = () => ac.abort();
    signal?.addEventListener('abort', onParentAbort, { once: true });
    let res: Response;
    try {
      res = await fetch(`${urlFor(candidate)}?key=${encodeURIComponent(apiKey.trim())}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ac.signal,
      });
    } catch (e: any) {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
      if (signal?.aborted) throw e;
      lastErr = new Error(`Gemini (${candidate}) timed out. Trying next model…`);
      continue;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
    }
    if (res.ok) {
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? '').join('').trim();
      if (!text) throw new Error('Gemini returned an empty answer.');
      return text;
    }
    lastErr = await failure(res);
    if (res.status !== 503 && res.status !== 429 && res.status !== 500 && res.status !== 404) throw lastErr;
    if (signal?.aborted) throw lastErr;
    await new Promise<void>(r => setTimeout(r, 800));
  }
  throw lastErr ?? new Error('Gemini temporarily unavailable. Try again shortly.');
}

export async function transcribeWithGoogle(
  apiKey: string,
  audioPath: string,
  languageHint: 'auto' | 'hi' | 'or' | 'en' = 'auto',
): Promise<string> {
  const b64 = await RNFS.readFile(audioPath, 'base64');
  const prompt = languageHint === 'en'
    ? 'Transcribe this phone call accurately in native English. Label speakers when clear. Output only the transcript.'
    : 'Transcribe this phone call accurately in its spoken language (Hindi, Odia, English, or Hinglish). Label speakers when clear. Output only the transcript.';
  const body = {
    contents: [{
      role: 'user',
      parts: [
        { inline_data: { mime_type: mimeFor(audioPath), data: b64 } },
        { text: prompt },
      ],
    }],
    generationConfig: { temperature: 0.1 },
  };
  let res = await fetch(`${urlFor(TRANSCRIBE_MODEL)}?key=${encodeURIComponent(apiKey.trim())}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok && (res.status === 404 || res.status === 400)) {
    res = await fetch(`${urlFor(DEFAULT_MODEL)}?key=${encodeURIComponent(apiKey.trim())}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  if (!res.ok) throw await failure(res);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? '').join('').trim();
  return text ?? '';
}

export async function routeWithGoogle(
  apiKey: string,
  prompt: string,
  instructions: string,
  tools: { name: string; description: string; parameters: Record<string, unknown> }[],
  signal?: AbortSignal,
  model: GeminiModel = DEFAULT_MODEL,
): Promise<{ name: string; args: Record<string, unknown> } | null> {
  const res = await fetch(`${urlFor(model)}?key=${encodeURIComponent(apiKey.trim())}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instructions + ' Call a tool when the user asks about calls or reminders; otherwise answer directly without calling a tool.' }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      tools: [{ functionDeclarations: tools }],
      toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
      generationConfig: { temperature: 0, maxOutputTokens: 256 },
    }),
  });
  if (!res.ok) throw await failure(res);
  const data = await res.json();
  const parts: any[] = data?.candidates?.[0]?.content?.parts ?? [];
  const call = parts.find(p => p.functionCall)?.functionCall;
  if (!call?.name) return null;
  return { name: String(call.name), args: (call.args && typeof call.args === 'object' ? call.args : {}) as Record<string, unknown> };
}
