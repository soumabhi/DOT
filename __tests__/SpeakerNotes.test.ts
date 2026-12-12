import { labeledTranscript, speakerLabel, speakerOrder, speakerStats, unnamedVoices } from '../src/services/speakerNames';

const segments = [
  { startMs: 0, endMs: 4000, speaker: 'A', text: 'Namaste Amit ji, budget kitna hai?' },
  { startMs: 4000, endMs: 10000, speaker: 'B', text: 'Ek crore tak, Saturday 4:15 baje meeting rakhte hain.' },
  { startMs: 10000, endMs: 12000, speaker: 'A', text: 'Theek hai.' },
];

test('orders voices by first appearance and falls back to numbered labels', () => {
  const order = speakerOrder(segments);
  expect(order).toEqual(['A', 'B']);
  expect(speakerLabel('B', order)).toBe('Speaker 2');
  expect(speakerLabel('B', order, { B: ' Amit ' })).toBe('Amit');
  expect(unnamedVoices(segments, { A: 'You' })).toEqual(['B']);
});

test('computes talk time per voice', () => {
  const stats = speakerStats(segments, 12000);
  expect(stats).toEqual([
    { speaker: 'A', ms: 6000, turns: 2, percent: 50 },
    { speaker: 'B', ms: 6000, turns: 1, percent: 50 },
  ]);
});

test('labels each turn with the saved speaker name for the notes model', () => {
  const text = labeledTranscript({ transcript: 'plain', segments, speakerNames: { A: 'You', B: 'Amit' } });
  expect(text.split('\n')).toEqual([
    'You: Namaste Amit ji, budget kitna hai?',
    'Amit: Ek crore tak, Saturday 4:15 baje meeting rakhte hain.',
    'You: Theek hai.',
  ]);
  expect(labeledTranscript({ transcript: 'plain', segments, speakerNames: {} }).startsWith('Speaker 1:')).toBe(true);
});

test('keeps the plain transcript when no voices were separated', () => {
  expect(labeledTranscript({ transcript: ' only text ', segments: [{ startMs: 0, text: 'only text' }] })).toBe('only text');
  expect(labeledTranscript({ transcript: 'x' })).toBe('x');
});
