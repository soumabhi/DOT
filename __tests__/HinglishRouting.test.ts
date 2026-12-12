import { routeDotTool } from '../src/services/askTools';
import type { Recording } from '../src/native/CallRecorder';
import type { Settings } from '../src/services/storage';

jest.mock('../src/services/googleAi', () => ({ chatWithGoogle: jest.fn() }));
jest.mock('../src/services/stt', () => ({ chatWithSarvam: jest.fn() }));
jest.mock('../src/services/udgamTools', () => ({ proposeWithUdgam: jest.fn() }));

const now = new Date(2026, 11, 11, 12);
const settings = { googleKey: '', sarvamKey: '', sttMode: 'device' } as Settings;
const recordings = [{ contactName: 'Akash' }] as Recording[];
const route = (text: string) => routeDotTool(text, recordings, settings, false, undefined, now);

test.each([
  'Kal shaam paanch baje Akash ko call karne ka reminder laga do',
  'डॉट कल शाम पाँच बजे Akash को call करने का reminder लगा दो।',
  'DOT, kal shaam 5 baje reminder set karo',
])('directly plans a local reminder from %s', async text => {
  await expect(route(text)).resolves.toMatchObject({
    name: 'schedule_alert',
    args: { kind: 'reminder', date: '2026-12-12', time: '17:00' },
  });
});

test.each(['Kal subah 7 baje alarm laga do', 'kal सुबह सात बजे alarm लगा दो।'])(
  'resolves a morning alarm from %s', async text => {
    await expect(route(text)).resolves.toMatchObject({
      name: 'schedule_alert',
      args: { kind: 'alarm', date: '2026-12-12', time: '07:00' },
    });
  },
);

test.each([
  'Kal shaam 5 baje reminder mat laga do',
  'Akash kaha kal shaam 5 baje reminder laga do',
  'Akash said "kal shaam 5 baje reminder laga do"',
])('does not schedule from negated or quoted text: %s', async text => {
  expect((await route(text)).name).not.toBe('schedule_alert');
});

test('leaves an ambiguous hour empty and recognizes a voice transcription spelling', async () => {
  await expect(route('Kal 5 baje reminder laga do')).resolves.toMatchObject({
    name: 'schedule_alert', args: { time: '' },
  });
  await expect(route('Set an alarm to morrow at 7 AM')).resolves.toMatchObject({
    name: 'schedule_alert', args: { date: '2026-12-12', time: '07:00' },
  });
});

test('routes Hinglish and mixed-script calls to the saved contact and date', async () => {
  for (const text of ['Kal ki Akash wali calls dikha do', 'Kal Akash की calls दिखा दो।']) {
    await expect(route(text)).resolves.toMatchObject({
      name: 'query_calls',
      args: { contact: 'Akash', from: '2026-12-10', through: '2026-12-10', operation: 'list' },
    });
  }
});

test('routes a conversational Hinglish daily recap locally', async () => {
  await expect(route('Hey DOT, aaj kya-kya hua batao?')).resolves.toEqual({
    name: 'daily_recap', date: '2026-12-11',
  });
});

test('treats a request to recall what someone said as a read, never a scheduled alert', async () => {
  await expect(route('Remind me what Akash said on the call today')).resolves.toMatchObject({
    name: 'query_calls', args: { contact: 'Akash', from: '2026-12-11', operation: 'answer' },
  });
});
