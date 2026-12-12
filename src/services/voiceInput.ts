import { NativeModules } from 'react-native';
import type { Settings } from './storage';
import { chooseSpeechRoute, speechRouteLabel, type SpeechRoute } from './speechLanguage';

export function speechProvider(settings: Settings): 'sarvam' | null {
  return settings.sttMode === 'auto' && settings.sarvamKey.trim() ? 'sarvam' : null;
}

export function canUseSpeech(_settings: Settings) {
  return typeof NativeModules.DotNeedle?.transcribe === 'function';
}

export async function detectShrutiRoute(path: string, settings: Settings, onProgress?: (message: string) => void): Promise<SpeechRoute> {
  const needle = NativeModules.DotNeedle;
  if (!needle?.transcribe) throw new Error('Offline speech is unavailable on this device.');
  let route: SpeechRoute;
  if (settings.speechLanguage === 'auto') {
    onProgress?.('Checking the spoken language on this phone…');
    let windows: Record<string, number>[] = [];
    try {
      if (needle.detectSpeechLanguage) windows = await needle.detectSpeechLanguage(path);
    } catch (error) {
      console.warn('Offline speech language detection unavailable:', (error as Error).message);
    }
    route = chooseSpeechRoute(windows);
  } else {
    route = { language: settings.speechLanguage, evidence: 'manual' };
  }
  return route;
}

export async function transcribeWithShruti(path: string, settings: Settings, signal?: AbortSignal, onProgress?: (message: string) => void) {
  if (signal?.aborted) throw new Error('Transcription cancelled.');
  const needle = NativeModules.DotNeedle;
  const route = await detectShrutiRoute(path, settings, onProgress);
  if (signal?.aborted) throw new Error('Transcription cancelled.');
  const engine = speechRouteLabel(route);
  onProgress?.(`Transcribing with ${engine}…`);
  const text: string = await needle.transcribe(path, route.language);
  if (signal?.aborted) throw new Error('Transcription cancelled.');
  return { text: text.trim(), engine, route };
}

const consonants = [
  'k', 'kh', 'g', 'gh', 'ng', 'ch', 'chh', 'j', 'jh', 'ny', 't', 'th', 'd',
  'dh', 'n', 't', 'th', 'd', 'dh', 'n', 'n', 'p', 'ph', 'b', 'bh', 'm',
  'y', 'r', 'r', 'l', 'l', 'l', 'v', 'sh', 'sh', 's', 'h',
];
const marks: Record<string, string> = {
  '\u093e': 'aa', '\u093f': 'i', '\u0940': 'i', '\u0941': 'u', '\u0942': 'oo',
  '\u0943': 'ri', '\u0947': 'e', '\u0948': 'ai', '\u0949': 'o', '\u094b': 'o',
  '\u094c': 'au', '\u094d': '',
};
const vowels = ['a', 'aa', 'i', 'i', 'u', 'oo', 'ri', 'li', 'e', 'e', 'e', 'ai', 'o', 'o', 'o', 'au'];
const common: Record<string, string> = {
  '\u0906\u091c': 'aaj', '\u0915\u094d\u092f\u093e': 'kya', '\u0939\u0941\u0906': 'hua',
  '\u0915\u0932': 'kal', '\u0938\u0947': 'se', '\u092c\u093e\u0924': 'baat',
  '\u092c\u091c\u0947': 'baje', '\u092e\u0941\u091d\u0947': 'mujhe',
  '\u092f\u093e\u0926': 'yaad', '\u0926\u093f\u0932\u093e': 'dila',
  '\u0932\u0917\u093e': 'laga', '\u092c\u0924\u093e\u0913': 'batao',
  '\u0928\u0939\u0940\u0902': 'nahi', '\u092e\u0924': 'mat',
  '\u090f\u0915': 'ek', '\u0915\u0930\u094b\u0921\u093c': 'crore',
  '\u0915\u0949\u0932': 'call', '\u0905\u0932\u093e\u0930\u094d\u092e': 'alarm',
  '\u0930\u093f\u092e\u093e\u0907\u0902\u0921\u0930': 'reminder',
};
const nukta: Record<string, string> = {
  '\u0915': 'q', '\u0916': 'kh', '\u0917': 'gh', '\u091c': 'z',
  '\u0921': 'r', '\u0922': 'rh', '\u092b': 'f',
};

export function romanizeVoiceHindi(text: string): string {
  return text.replace(/[\u0964\u0965]/gu, '.').replace(/[\u0900-\u0963\u0966-\u097f]+/gu, input => {
    const word = input.normalize('NFD');
    if (common[word]) return common[word];
    const letters = [...word];
    let output = '';
    for (let index = 0; index < letters.length; index++) {
      const char = letters[index];
      const code = char.charCodeAt(0);
      if (code >= 0x0915 && code <= 0x0939) {
        let sound = consonants[code - 0x0915];
        if (letters[index + 1] === '\u093c') {
          sound = nukta[char] ?? sound;
          index++;
        }
        const next = letters[index + 1];
        if (next !== undefined && Object.prototype.hasOwnProperty.call(marks, next)) {
          output += sound + marks[next];
          index++;
        } else output += sound + (next === undefined ? '' : 'a');
      } else if (code >= 0x0905 && code <= 0x0914) {
        output += vowels[code - 0x0905];
      } else if (code >= 0x0966 && code <= 0x096f) {
        output += String(code - 0x0966);
      } else if (/[\u0901-\u0903]/u.test(char)) {
        output += 'n';
      } else output += char;
    }
    return output;
  });
}

export async function transcribeQuestion(path: string, settings: Settings, signal: AbortSignal) {
  const result = await transcribeWithShruti(path, { ...settings, speechLanguage: 'hi' }, signal);
  return romanizeVoiceHindi(result.text);
}
