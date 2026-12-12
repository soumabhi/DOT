import { NativeModules } from 'react-native';
import type { Recording } from '../native/CallRecorder';
import type { Settings } from './storage';
import { chatWithGoogle } from './googleAi';
import { chatWithSarvam } from './stt';
import { reminderFields } from './reminderFields';
import { answerProvider } from './providerRoles';
import { proposeWithUdgam } from './udgamTools';

export type CallQuery = { contact?: string; from?: string; through?: string; direction?: 'in' | 'out'; operation: 'list' | 'count' | 'answer' };
export type DotTool =
  | { name: 'query_calls'; args: CallQuery }
  | { name: 'draft_reminder'; args: { title: string; date?: string; time?: string } }
  | { name: 'list_reminders'; args: { from?: string; through?: string } }
  | { name: 'schedule_alert'; args: { kind: 'reminder' | 'alarm'; title: string; date?: string; time?: string } }
  | { name: 'daily_recap'; date: string }
  | { name: 'chat' };

const str = { type: 'string' };
const date = { ...str, description: 'Local date as YYYY-MM-DD. Omit if unspecified.' };
const fromDate = { ...date, description: 'First local date, inclusive, as YYYY-MM-DD. For one date, set both from and through to that date.' };
const throughDate = { ...date, description: 'Last local date, inclusive, as YYYY-MM-DD. Omit for an open-ended range.' };
const tools = [
  { name: 'query_calls', description: 'Search saved phone calls and transcripts, including questions about what a named person said or agreed to.',
    parameters: { type: 'object', properties: { contact: str, from: fromDate, through: throughDate, direction: { ...str, enum: ['in', 'out'] },
      operation: { ...str, enum: ['list', 'count', 'answer'] } } } },
  { name: 'draft_reminder', description: 'Prepare an Android reminder for the user to review and save. Only use when asked to create a reminder.',
    parameters: { type: 'object', properties: { title: str, date, time: { ...str, description: 'Explicit local 24-hour time as HH:MM. Omit ambiguous times.' } }, required: ['title'] } },
  { name: 'list_reminders', description: 'List reminders already saved in DOT, optionally for a local date range.',
    parameters: { type: 'object', properties: { from: fromDate, through: throughDate } } },
];

const latin: Record<string, string> = {
  'क':'k','ख':'kh','ग':'g','घ':'gh','च':'ch','छ':'ch','ज':'j','झ':'jh','ट':'t','ठ':'th','ड':'d','ढ':'dh',
  'त':'t','थ':'th','द':'d','ध':'dh','न':'n','ण':'n','प':'p','फ':'f','ब':'b','भ':'bh','म':'m',
  'य':'y','र':'r','ल':'l','व':'v','श':'sh','ष':'sh','स':'s','ह':'h','ङ':'n','ञ':'n','ं':'n',
};
function nameKey(value: string) {
  return Array.from(value.normalize('NFKD').toLowerCase()).map(char => latin[char] ?? char).join('').replace(/[^b-df-hj-np-tv-z]/g, '');
}

export function matchContact(input: string, recordings: Recording[]): string | undefined {
  const words: string[] = input.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? [];
  const lower = input.toLowerCase();
  const names = [...new Set(recordings.map(item => item.contactName).filter((name): name is string => !!name))];
  return names.sort((a, b) => b.length - a.length).find(name => {
    if (name.length < 3) return false;
    if (lower === name.toLowerCase() || (name.includes(' ') && lower.includes(name.toLowerCase()))) return true;
    const first = name.split(/\s+/)[0].toLowerCase();
    const key = nameKey(first);
    const matches = words.includes(first) || (key.length >= 3 && words.some(word => nameKey(word) === key));
    return matches && names.filter(other => nameKey(other.split(/\s+/)[0]) === key).length === 1;
  });
}

export function validDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  const parsed = new Date(`${value}T12:00:00`);
  if (Number.isFinite(parsed.getTime()) && localDate(parsed) === value) return value;
}

const pad = (value: number) => String(value).padStart(2, '0');
const localDate = (value: Date) => `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthPattern = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
function namedDate(input: string, now: Date) {
  const first = input.match(new RegExp(`\\b${monthPattern}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'i'));
  const second = input.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${monthPattern}(?:,?\\s+(\\d{4}))?\\b`, 'i'));
  if (!first && !second) return;
  const month = first?.[1] ?? second![2];
  const day = Number(first?.[2] ?? second![1]);
  const year = first?.[3] ?? second?.[3] ?? now.getFullYear();
  return validDate(`${year}-${pad(months.indexOf(month.slice(0, 3).toLowerCase()) + 1)}-${pad(day)}`);
}

export function dateBounds(from?: string, through?: string) {
  const start = from ? new Date(`${from}T00:00:00`).getTime() : -Infinity;
  const last = through ? new Date(`${through}T00:00:00`) : null;
  if (last) last.setDate(last.getDate() + 1);
  return { start, end: last?.getTime() ?? Infinity };
}

function parseTool(value: any): DotTool | undefined {
  const name = value?.name ?? value?.function?.name;
  let args = value?.args ?? value?.arguments ?? value?.function?.arguments ?? {};
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { return; }
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) return;
  const from = validDate(args.from);
  const through = validDate(args.through);
  if ((args.from && !from) || (args.through && !through) || (from && through && from > through)) return;
  if (name === 'query_calls') return { name, args: { from, through,
    contact: typeof args.contact === 'string' ? args.contact.trim().slice(0, 100) || undefined : undefined,
    direction: args.direction === 'in' || args.direction === 'out' ? args.direction : undefined,
    operation: args.operation === 'list' || args.operation === 'count' ? args.operation : 'answer' } };
  if (name === 'list_reminders') return { name, args: { from, through } };
  if (name === 'draft_reminder' && typeof args.title === 'string' && args.title.trim()) {
    return { name, args: { title: args.title.trim().slice(0, 200), date: validDate(args.date),
      time: typeof args.time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(args.time) ? args.time : undefined } };
  }
  if (name === 'chat') return { name };
}

export async function routeDotTool(q: string, recordings: Recording[], settings: Settings, useCloud: boolean, signal?: AbortSignal, now = new Date()): Promise<DotTool> {
  q = q.trim().replace(/^(?:hey[ ,]+)?(?:dot|डॉट)[ ,]+/i, '').replace(/[।॥]+$/u, '.').trim();
  const dailyRecap = /^(?:what (?:did (?:i|we|you) do|happened) today|(?:give me |show me )?(?:a |my )?(?:daily recap|today(?:'s)? (?:recap|activity))|aaj (?:kya(?:[- ]kya)? (?:hua|kiya)|(?:ka |ki )?(?:recap|summary))(?: batao| dikhao)?|आज क्या(?:[\s-]+क्या)?\s*(?:हुआ|किया))[.!?\s]*$/i.test(q.trim());
  if (dailyRecap) return { name: 'daily_recap', date: localDate(now) };
  const contact = matchContact(q, recordings);
  const fields = reminderFields(q, now);
  const clock = `${localDate(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const recallRequest = /^(?:please\s+)?remind me (?:what|who|when|where|why|how|whether)\b/i.test(q);
  const blockedWrite = /["“”]|\b(?:don['’]?t|do not|never|if|should|could you tell|how (?:do|can)|bol[ae]|kaha|mat)\b|मत|नहीं|कहा|बोला|ନାହିଁ/i.test(q);
  const directReminder = /^(?:dot[ ,]+)?(?:please\s+)?(?:remind me\b|set (?:a |an )?reminder\b)|(?:\b(?:reminder (?:laga|daal|set)(?: do| karo| kar do)|yaad dila(?: do| dena))|याद दिला(?: दो| देना|ओ)|(?:रिमाइंडर|reminder)\s*(?:लगा दो|सेट करो)|ମନେ ପକାଇଦିଅ)[.!\s]*$/i.test(q);
  const directAlarm = /^(?:dot[ ,]+)?(?:please\s+)?(?:set (?:an? )?alarm\b|wake me up\b)|(?:\balarm (?:laga|set)(?: do| karo| kar do)|(?:अलार्म|alarm)\s*(?:लगा दो|सेट करो)|ଆଲାର୍ମ ସେଟ୍ କର)[.!\s]*$/i.test(q);
  if (!recallRequest && !blockedWrite && (directAlarm || directReminder)) {
    const kind = directAlarm ? 'alarm' : 'reminder';
    const title = q.replace(/^(?:dot[ ,]+)?(?:please\s+)?(?:remind me(?:\s+to)?|set (?:an? )?(?:reminder|alarm)(?:\s+to)?|wake me up)\s*/i, '')
      .replace(/\s+(?:ka )?(?:reminder|alarm) (?:laga|daal|set)(?: do| karo| kar do)[.!\s]*$/i, '').trim();
    return { name: 'schedule_alert', args: {
      kind, title: kind === 'alarm' ? 'Alarm' : title.slice(0, 200) || 'Reminder',
      date: fields.date || namedDate(q, now), time: fields.time,
    } };
  }
  const explicitDates = [...q.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map(match => validDate(match[0])).filter((item): item is string => !!item);
  const previousDay = new Date(now);
  previousDay.setDate(previousDay.getDate() - 1);
  const period = explicitDates[0] || namedDate(q, now) || (/\b(yesterday|kal)\b|बीते कल|कल.*(?:था|थी|किया|आया)|ଗତକାଲି/i.test(q) ? localDate(previousDay)
    : /\b(today|aaj)\b|आज|ଆଜି/i.test(q) ? localDate(now) : undefined);
  const reminder = !recallRequest && /\b(remind me|set (?:a |an )?reminder|yaad dila|reminder laga|reminder set|reminder daal)\b|याद दिला|रिमाइंडर.*(?:लग|सेट)|ମନେ ପକା/i.test(q);
  const listing = /\b(my reminders|show.*reminders|list.*reminders|pending reminders)\b|रिमाइंडर.*(?:दिखा|बताओ)|कौन.*रिमाइंडर/i.test(q);
  const callWords = /\b(calls?|called|recordings?|transcripts?|voice notes?|baat ki|baat hui)\b|कॉल|रिकॉर्डिंग|फोन|बात (?:की|हुई|किए)|ଫୋନ|କଲ୍/i.test(q);
  const operation = /\b(how many|count|kitne|kitni)\b|कितने|कितनी|କେତେ/i.test(q) ? 'count'
    : /\b(who called|list|show.*calls|dikhao|dikhana|dikha do)\b|किसने (?:फोन|कॉल)|कॉल.*दिखा|दिखा दो/i.test(q) ? 'list' : 'answer';
  const direction = /\bincoming\b/i.test(q) ? 'in' : /\boutgoing\b/i.test(q) ? 'out' : undefined;
  const expected = listing ? 'list_reminders' : reminder ? 'draft_reminder' : contact || callWords ? 'query_calls' : undefined;
  if (reminder && !listing) return { name: 'draft_reminder', args: {
    title: q.replace(/^(?:(?:please\s+)?remind me(?:\s+to)?|मुझे|mujhe)\s*/i, '').slice(0, 200), ...fields, date: fields.date || namedDate(q, now) } };
  if (!reminder && (contact || callWords) && (period || contact) &&
      (!/\b(last|next|week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday|between|since)\b|हफ्त|महीन/i.test(q) || explicitDates.length === 2)) {
    return { name: 'query_calls', args: { contact, from: period, through: explicitDates[1] ?? period, direction, operation } };
  }
  if (listing && (period || !/\b(week|month)\b|हफ्त|महीन/i.test(q))) return { name: 'list_reminders', args: { from: period, through: explicitDates[1] ?? period } };

  const instructions = `Local time is ${clock}. Route this request using the English tool descriptions. Input can be English, Hindi, Hinglish, or Odia. Resolve explicit month names and relative dates using local time. Never invent a missing time. Prefer a call lookup when asked what a person said, agreed to, or whether a discussed task was complete.`;
  if (expected && !signal?.aborted) {
    try {
      const proposal = parseTool(await proposeWithUdgam(q, instructions +
        ' Respond with JSON containing name and args. Select only a tool in this schema: ' + JSON.stringify(tools), signal));
      if (proposal?.name === 'query_calls' && expected === 'query_calls' &&
          (!proposal.args.contact || contact) && (proposal.args.from || proposal.args.through)) {
        return { ...proposal, args: { ...proposal.args, contact, direction, operation } };
      }
      if (proposal?.name === 'list_reminders' && expected === 'list_reminders' &&
          (proposal.args.from || proposal.args.through)) return proposal;
    } catch { /* The bundled Needle and local matching remain available. */ }
  }
  const needle = NativeModules.DotNeedle as { route: (input: string, schema: string, instructions: string) => Promise<string> } | undefined;
  if (needle && /^[\x00-\x7F]+$/.test(q) && !signal?.aborted) {
    try {
      const result = JSON.parse(await needle.route(q, JSON.stringify(tools), instructions));
      const plan = parseTool(result.function_calls?.[0]);
      if (result.success === true && plan && plan.name !== 'chat' && (!expected || plan.name === expected)) return plan.name === 'draft_reminder'
        ? { ...plan, args: { ...plan.args, date: fields.date || namedDate(q, now), time: fields.time } } : plan;
    } catch { /* Continue with cloud or local matching. */ }
  }
  if (useCloud && !signal?.aborted) {
    try {
      const messages = [{ role: 'system', content: instructions +
        ' Return a single JSON object with name and args. Use name chat with empty args for general knowledge. Request only an available tool. ' + JSON.stringify(tools) },
      { role: 'user', content: q }];
      const raw = answerProvider(settings) === 'google'
        ? await chatWithGoogle(settings.googleKey, messages, 1000, signal, true)
        : await chatWithSarvam(settings.sarvamKey, messages, 1500, signal);
      const plan = parseTool(JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)));
      if (plan && plan.name !== 'chat' && (!expected || plan.name === expected)) return plan.name === 'draft_reminder'
        ? { ...plan, args: { ...plan.args, date: fields.date || namedDate(q, now), time: fields.time } } : plan;
    } catch { /* Use the local result when the provider is unavailable. */ }
  }
  if (listing) return { name: 'list_reminders', args: { from: period, through: explicitDates[1] ?? period } };
  if (contact || callWords) return { name: 'query_calls', args: { contact, from: period, through: explicitDates[1] ?? period, direction, operation } };
  return { name: 'chat' };
}
