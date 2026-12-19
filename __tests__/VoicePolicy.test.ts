import { romanizeVoiceHindi } from '../src/services/voiceInput';
import { bodhanParams } from '../src/services/transcribe';
import type { Settings } from '../src/services/storage';

test('turns Hindi script and digits in a voice command into Roman Hinglish', () => {
  expect(romanizeVoiceHindi('Dot \u0906\u091c \u0915\u094d\u092f\u093e \u0939\u0941\u0906\u0964'))
    .toBe('Dot aaj kya hua.');
  expect(romanizeVoiceHindi('\u0915\u0932 \u096d \u092c\u091c\u0947 reminder \u0932\u0917\u093e'))
    .toBe('kal 7 baje reminder laga');
});

test('routes Indic languages to Romanised script and English to native script on-phone', () => {
  expect(bodhanParams({ speechLanguage: 'auto' } as Settings)).toEqual({ lang: 'hi', mode: 'romanised' });
  expect(bodhanParams({ speechLanguage: 'hi' } as Settings)).toEqual({ lang: 'hi', mode: 'romanised' });
  expect(bodhanParams({ speechLanguage: 'or' } as Settings)).toEqual({ lang: 'or', mode: 'romanised' });
  expect(bodhanParams({ speechLanguage: 'en' } as Settings)).toEqual({ lang: 'en', mode: 'native' });
});
