import { chooseSpeechRoute, speechRouteLabel } from '../src/services/speechLanguage';

test.each([
  ['Hindi', { hindi: 0.956, urdu: 0.022 }, 'hi'],
  ['Odia', { odia: 0.997, tamil: 0.001 }, 'or'],
  ['Indian English', { english: 0.927, hindi: 0.061 }, 'en'],
] as const)('routes a high-confidence %s sample', (_label, scores, language) => {
  expect(chooseSpeechRoute([scores])).toEqual({ language, evidence: 'detected' });
});

const ambiguousScores: Record<string, number>[] = [
  { telugu: 0.577, gujarati: 0.281, english: 0.072 },
  { english: 0.666, bengali: 0.047, dogri: 0.047 },
  { urdu: 0.583, hindi: 0.411, sanskrit: 0.001 },
  { english: 0.82, hindi: 0.72 },
];

test.each(ambiguousScores)('uses an unforced fallback for weak or unsupported results: %p', scores => {
  expect(chooseSpeechRoute([scores])).toEqual({ language: 'hi', evidence: 'uncertain' });
});

test('preserves the Indic model when English appears elsewhere in the recording', () => {
  expect(chooseSpeechRoute([{ odia: 0.997 }, { english: 0.95 }]))
    .toEqual({ language: 'or', evidence: 'detected' });
  expect(chooseSpeechRoute([{ hindi: 0.97 }, { english: 0.95 }]))
    .toEqual({ language: 'hi', evidence: 'detected' });
});

test('marks Hindi and Odia disagreement and names the model actually used', () => {
  const route = chooseSpeechRoute([{ hindi: 0.99 }, { odia: 0.99 }, { odia: 0.94 }]);
  expect(route).toEqual({ language: 'or', evidence: 'mixed' });
  expect(speechRouteLabel(route)).toBe('Shruti Odia · Hindi and Odia detected');
});

test('does not claim English from one window when the others are inconclusive', () => {
  expect(chooseSpeechRoute([{ english: 0.95 }, { bengali: 0.35 }, { dogri: 0.32 }]).evidence)
    .toBe('uncertain');
  expect(chooseSpeechRoute([])).toEqual({ language: 'hi', evidence: 'uncertain' });
});
