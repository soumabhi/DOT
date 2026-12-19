import type { Settings } from './storage';

export function answerProvider(settings: Settings): 'google' | 'none' {
  return settings.googleKey.trim() ? 'google' : 'none';
}
