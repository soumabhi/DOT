import type { Settings } from './storage';

export function answerProvider(settings: Settings): 'sarvam' | 'local' | 'none' {
  if (settings.aiEngine === 'sarvam' && settings.sarvamKey.trim()) return 'sarvam';
  return settings.aiEngine === 'local' ? 'local' : 'none';
}
