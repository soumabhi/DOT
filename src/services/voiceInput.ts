import type { Settings } from './storage';
import { transcribeWithGoogle } from './googleAi';
import { transcribeWithSarvam } from './stt';
import { splitProviders } from './providerRoles';

export function speechProvider(settings: Settings): 'google' | 'sarvam' | null {
  if (splitProviders(settings)) return 'google';
  if (settings.aiEngine === 'google' && settings.googleKey.trim()) return 'google';
  if (settings.aiEngine === 'sarvam' && settings.sarvamKey.trim()) return 'sarvam';
  return null;
}

export async function transcribeQuestion(path: string, settings: Settings, signal: AbortSignal) {
  const provider = speechProvider(settings);
  if (provider === 'google') return (await transcribeWithGoogle(settings.googleKey, path, { question: true, signal })).text;
  if (provider === 'sarvam') return (await transcribeWithSarvam(settings.sarvamKey.trim(), path, signal, 'codemix')).text;
  throw new Error('Connect Gemini or Sarvam in Settings → Cloud AI.');
}
