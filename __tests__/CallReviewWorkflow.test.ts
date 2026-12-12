import { meetingAlertTime, reminderFields } from '../src/services/reminderFields';
import { suggestSpeakerNames } from '../src/services/speakerNames';

test('treats greeted names as listeners and requires reciprocal evidence', () => {
  const greeting = { startMs: 0, speaker: 'A', text: 'Hello Abhishek' };
  const reply = { startMs: 1000, speaker: 'B', text: 'Haan, haan, Amit bolo' };
  expect(suggestSpeakerNames([greeting, reply], 'Amit, BBSR')).toEqual({ A: 'Amit', B: 'Abhishek' });
  expect(suggestSpeakerNames([greeting, { ...reply, text: 'Good morning' }], 'Amit')).toBeNull();
  expect(suggestSpeakerNames([greeting, reply], 'Someone else')).toBeNull();
  expect(suggestSpeakerNames([greeting, reply, { ...reply, startMs: 2000, text: 'Hello Sumit' }], 'Amit')).toBeNull();
});

test('anchors upcoming Saturday to the recording date and subtracts reminder lead time', () => {
  const anchor = new Date(2026, 11, 9, 12, 0);
  const fields = reminderFields('Meeting aane wala Saturday ko 4:15 baje shaam ko', anchor);
  expect(fields).toEqual({ date: '2026-12-12', time: '16:15' });
  expect(meetingAlertTime(fields.date, fields.time, 5)).toBe(new Date(2026, 11, 12, 16, 10).getTime());
  expect(meetingAlertTime(fields.date, fields.time, 2)).toBe(new Date(2026, 11, 12, 16, 13).getTime());
  expect(meetingAlertTime('2026-12-12', '00:02', 5)).toBe(new Date(2026, 11, 11, 23, 57).getTime());
  expect(reminderFields('Meeting Saturday at 4:15', anchor).time).toBe('');
  expect(reminderFields('Meeting last Saturday at 4:15 pm', anchor).date).toBe('');
});
