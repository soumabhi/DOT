import { meetingNoteSections, dealEvidence } from '../src/services/summarize';

test('covers the entire long transcript and retains middle deal evidence', () => {
  const middle = 'A separate deal at 1 crore was proposed. Meeting on Friday.';
  const transcript = ['Earlier discussion.\n'.repeat(3500), middle, '\nLater discussion.\n'.repeat(3500)].join('');
  for (const limit of [4500, 24000]) {
    const sections = meetingNoteSections(transcript, limit);
    expect(sections.join('')).toBe(transcript);
    expect(Math.max(...sections.map(section => section.length))).toBeLessThanOrEqual(limit);
  }
  expect(dealEvidence(transcript)).toEqual(['A separate deal at 1 crore was proposed.', 'Meeting on Friday.']);
});
import { chatWithSarvam } from '../src/services/stt';

test('reserves the cloud recap token budget for structured output', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => ({ choices: [{ message: { content: '{"summary":"Call recap"}' } }] }),
  } as Response);
  try {
    await chatWithSarvam('test-key', [{ role: 'user', content: 'Write JSON' }], 2200, undefined, 'json');
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      model: 'sarvam-105b', reasoning_effort: null, response_format: { type: 'json_object' },
    });
  } finally {
    fetchMock.mockRestore();
  }
});
