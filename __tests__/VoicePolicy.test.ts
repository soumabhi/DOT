import { romanizeVoiceHindi, speechProvider } from '../src/services/voiceInput';
import type { Settings } from '../src/services/storage';

test('turns Hindi script and digits in a voice command into Roman Hinglish', () => {
  expect(romanizeVoiceHindi('Dot \u0906\u091c \u0915\u094d\u092f\u093e \u0939\u0941\u0906\u0964'))
    .toBe('Dot aaj kya hua.');
  expect(romanizeVoiceHindi('\u0915\u0932 \u096d \u092c\u091c\u0947 reminder \u0932\u0917\u093e'))
    .toBe('kal 7 baje reminder laga');
});

test('keeps Sarvam audio fallback opt-in even with a saved key', () => {
  const configured = { sttMode: 'device', sarvamKey: 'test' } as Settings;
  expect(speechProvider(configured)).toBeNull();
  expect(speechProvider({ ...configured, sttMode: 'auto' })).toBe('sarvam');
});
