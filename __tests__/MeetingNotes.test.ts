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
