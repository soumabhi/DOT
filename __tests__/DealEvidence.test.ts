import { dealEvidence, summarize } from '../src/services/summarize';

test('preserves Hindi and Hinglish deal amounts from the original wording', () => {
  const text = 'Deal ek crore par final hua. Meeting Friday ko hai.';
  expect(summarize(text).budget).toBe('ek crore');
  expect(dealEvidence(text)).toEqual(['Deal ek crore par final hua.', 'Meeting Friday ko hai.']);
  expect(summarize('\u090f\u0915 \u0915\u0930\u094b\u0921\u093c').budget).toBe('\u090f\u0915 \u0915\u0930\u094b\u0921\u093c');
});
