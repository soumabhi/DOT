import type { Settings } from './storage';

export function splitProviders(settings: Settings): boolean {
  return settings.aiWorkflow !== 'single' && (settings.aiEngine === 'google' || settings.aiEngine === 'sarvam')
    && !!settings.googleKey.trim() && !!settings.sarvamKey.trim();
}

export function answerProvider(settings: Settings): Settings['aiEngine'] {
  return splitProviders(settings) ? 'sarvam' : settings.aiEngine;
}
