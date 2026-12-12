import { exportTranscript } from '../src/services/transcriptExport';

const turns = [
  { startMs: 3000, endMs: 4400, speaker: 'B', text: 'Meet <tomorrow>.' },
  { startMs: 1000, speaker: 'A', text: 'When?' },
];

test('exports sorted speaker turns as SubRip with a fallback end time', () => {
  const text = exportTranscript('srt', '', turns, { A: 'You', B: 'Client' }, 5000);
  expect(text).toContain('1\n00:00:01,000 --> 00:00:03,000\nYou: When?');
  expect(text).toContain('2\n00:00:03,000 --> 00:00:04,400\nClient: Meet <tomorrow>.');
});

test('escapes WebVTT text and preserves untimed transcripts in text and JSON', () => {
  expect(exportTranscript('vtt', '', turns, undefined, 5000)).toContain('Meet &lt;tomorrow&gt;.');
  expect(exportTranscript('txt', 'Untimed text', [], undefined, 5000)).toBe('Untimed text');
  expect(JSON.parse(exportTranscript('json', 'Untimed text', [], undefined, 5000))).toEqual({
    transcript: 'Untimed text',
    segments: [],
  });
});
