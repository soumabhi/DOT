import { answerQuestion } from '../src/services/rag';
import { reminderFields } from '../src/services/reminderFields';
import type { CallRecord } from '../src/services/storage';

test('resolves a spoken Hinglish reminder and leaves an ambiguous time unset', () => {
  const now = new Date(2026, 11, 11, 12);
  expect(reminderFields('Kal shaam paanch baje Akash ko call karne ka reminder laga do', now))
    .toEqual({ date: '2026-12-12', time: '17:00' });
  expect(reminderFields('Kal 5 baje reminder laga do', now).time).toBe('');
  expect(reminderFields('Kal shaam 5:30 baje reminder laga do', now).time).toBe('17:30');
  expect(reminderFields('ଆସନ୍ତାକାଲି ସନ୍ଧ୍ୟା ୫ଟା ମନେ ପକାଇଦିଅ', now))
    .toEqual({ date: '2026-12-12', time: '17:00' });
});

test('retrieves local transcript evidence with its recording ID and playback offset', () => {
  const call: CallRecord = {
    id: 'fixture', startedAt: 1000, audioPath: '', source: 'fixture', consentAt: 0,
    status: 'done', transcript: 'The plot costs 45 lakh.',
    segments: [{ text: 'The plot costs 45 lakh.', startMs: 2200 }],
  };
  expect(answerQuestion('plot costs', [call]).sources).toEqual([
    { callId: 'fixture', startedAt: 1000, offsetMs: 2200, text: 'The plot costs 45 lakh.' },
  ]);
  expect(answerQuestion('taxi fare', [call]).sources).toEqual([]);
});
