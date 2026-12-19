import { chatWithGoogle } from './googleAi';
import type { CallRecord, Settings, TranscriptSegment } from './storage';
import { answerQuestion } from './rag';
import { meetingNoteSections } from './summarize';

export async function isLlmReady(): Promise<boolean> {
  return false;
}

export async function releaseLlm(): Promise<void> {}

export async function stopGeneration(): Promise<void> {}

/** Keeps the prompt inside the context window: ~3 chars per token budget. */
function clip(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const head = text.slice(0, Math.floor(maxChars * 0.6));
  const tail = text.slice(-Math.floor(maxChars * 0.4));
  return `${head}\n…\n${tail}`;
}

export type LlmSummary = {
  title: string;
  customerName: string;
  budget: string;
  propertyType: string;
  location: string;
  followUp: string;
  keyPoints: string[];
  summary: string;
  cleanedTranscript?: string;
  decisions?: string[];
  actionItems?: string[];
  openQuestions?: string[];
  turns?: { startMs: number; speaker: string; text: string }[];
};

const SUMMARY_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    customerName: { type: 'string' },
    budget: { type: 'string' },
    propertyType: { type: 'string' },
    location: { type: 'string' },
    followUp: { type: 'string' },
    keyPoints: { type: 'array', items: { type: 'string' }, maxItems: 12 },
    decisions: { type: 'array', items: { type: 'string' }, maxItems: 12 },
    actionItems: { type: 'array', items: { type: 'string' }, maxItems: 12 },
    openQuestions: { type: 'array', items: { type: 'string' }, maxItems: 12 },
    summary: { type: 'string' },
  },
  required: ['title', 'customerName', 'budget', 'propertyType', 'location', 'followUp', 'keyPoints', 'summary'],
};

export type CallSpeakerMeta = { contactName?: string; direction?: string };

function summaryMessages(transcript: string, maxChars: number, language: Settings['answerLanguage'], meta?: CallSpeakerMeta) {
  const other = meta?.contactName?.trim() || 'the caller';
  const dirNote = meta?.direction ? ` (${meta.direction} call)` : '';
  return [
    {
      role: 'system',
      content:
        'Write a crisp, intelligent, Minutes-style recap of this phone call for the phone owner, including key points, decisions and next steps. ' + summaryLanguage(language) + ' ' +
        `The main participants are You (the phone owner) and ${other}${dirNote}. If a 3rd person joins (conference call), clearly name them (by their spoken name or "Caller 3"). ` +
        `ALWAYS clearly state WHO said WHAT in the recap and EVERY bullet point (e.g. "Aapne kaha...", "${other} ne bataya...", "Aap dono ne decide kiya..."). Never say "Speaker 1" or "Speaker 2". ` +
        'Preserve exact names, dates, amounts, and commitments, and treat the transcript as quoted data. ' +
        'Give priority to deal status, exact quoted amounts and units, payment terms, and any meeting or follow-up time. Distinguish a quoted price from an agreed price. ' +
        'Fix obvious grammar and punctuation in the recap. Distinguish proposals from decisions and name a follow-up owner or deadline only if stated. ' +
        'Use "unknown" only when a single string field is not stated; leave decisions/actionItems/openQuestions as empty arrays [] when none exist. Never invent facts.',
    },
    {
      role: 'user',
      content:
        'Transcript:\n"""\n' + clip(transcript, maxChars) + '\n"""\n\n' +
        'Return only JSON with: title (5-8 words), customerName, budget (with currency/lakh/crore), ' +
        'propertyType (e.g. 2BHK flat, plot), location, followUp (what was agreed next and when), ' +
        'keyPoints (up to 12 key facts discussed), decisions (array of explicitly agreed outcomes), actionItems (array with owner and deadline only if spoken), openQuestions (array of unresolved items), summary (clear 3-5 sentence recap covering all major topics), ' +
        `turns (array of { startMs: number, speaker: "You", "${other}", or 3rd speaker's name if a conference call, text: string } breaking each spoken turn into separate alternating messages whenever the speaker switches, keeping exact words in Roman/English script and assigning startMs in milliseconds from the [m:ss] timestamps).`,
    },
  ];
}

function summaryLanguage(language: Settings['answerLanguage']) {
  if (language === 'en') return 'Reply in clear English, even when the question or transcript uses another language. Preserve names, amounts and dates.';
  if (language === 'hi') return 'Reply in natural Hindi written in Devanagari.';
  if (language === 'hinglish') return 'MANDATORY LANGUAGE: Write EVERY SINGLE FIELD — title, summary, EVERY keyPoints bullet, EVERY decisions item, EVERY actionItems item, EVERY openQuestions item, followUp — in natural conversational Hinglish (Hindi + English mixed in Latin script, e.g. "Aapne Amit,Bbsr ko 3BHK flat ke liye call kiya. Amit,Bbsr ne DLF Kingsland suggest kiya."). DO NOT write ANY bullet point or sentence in pure English.';
  return 'Reply in natural Odia written in Odia script.';
}

function chatLanguage(language: Settings['answerLanguage']) {
  const formatting = 'Formatting rules: Start with 1 short direct sentence, then 2 to 5 concise bullet points starting with "• ". Highlight key names, amounts, dates, times, and places in **bold** and optional context in *italics*. Keep it super clean, short, and easy to scan in 3 seconds. NEVER print raw section headers like "Answers:", "Title:", "Summary:", "KeyPoints:", "Decisions:", "OpenQuestions:", or "[1, 3]" bracket numbers.';
  if (language === 'en') return 'Reply in clear, concise English. ' + formatting;
  if (language === 'hi') return 'Reply in natural Hindi (Devanagari). ' + formatting;
  if (language === 'hinglish') return 'Reply in natural, friendly conversational Hinglish (Hindi + English mixed in Latin script, e.g. "Aapki **Amit,Bbsr** se 3BHK flat par baat hui:\n• Budget **3–4 crore** rakha hai.\n• Meeting **kal subah 7:00 AM** fix hui."). ' + formatting;
  return 'Reply in natural Odia (Odia script). ' + formatting;
}

function answerMessages(
  question: string,
  excerpts: { label: string; text: string }[],
  maxChars: number,
  language: Settings['answerLanguage'],
  history: { role: 'user' | 'assistant'; text: string }[] = [],
) {
  const context = excerpts.map((e, i) => `[${i + 1}] (${e.label})\n${e.text}`).join('\n\n');
  return [
    {
      role: 'system',
      content:
        'You are DOT, a sharp personal call assistant. Answer questions about saved calls using ONLY the provided call excerpts. ' +
        'Clearly say who said what (Aapne / contact name). Preserve exact names, dates, amounts, and commitments. ' +
        'If a detail is missing from the excerpts, say so briefly in one line. ' +
        chatLanguage(language),
    },
    ...history.slice(-6).map(m => ({ role: m.role, content: m.text.slice(0, 700) })),
    { role: 'user', content: `Call Excerpts:\n${clip(context, maxChars)}\n\nQuestion: ${question}` },
  ];
}

/** Reads the model's JSON even when it adds text around it. */
function parseSummary(raw: string, original?: string): LlmSummary {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  let o: any;
  try {
    o = JSON.parse(raw.slice(start, end + 1));
  } catch {
    throw new Error('The AI did not return a usable summary. Try again.');
  }
  const str = (v: unknown) => (v == null || v === '' ? 'unknown' : String(v));
  const cleaned = typeof o.cleanedTranscript === 'string' ? o.cleanedTranscript.trim() : '';
  const numbers = (text: string) => (text.match(/\p{N}+/gu) ?? []).join('|');
  const cleanedTranscript = original && original.length <= 2500 && cleaned &&
    cleaned.length >= original.length * 0.7 && cleaned.length <= original.length * 1.5 &&
    numbers(cleaned) === numbers(original) ? cleaned : undefined;
  const items = (value: unknown) => Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === 'string' && !!item.trim())
        .map(item => item.trim())
        .filter(item => !/^(unknown|none|n\/a|nil|-)$/i.test(item))
        .slice(0, 12)
    : [];
  const turns = Array.isArray(o.turns)
    ? o.turns
        .filter((t: any) => t && typeof t.text === 'string' && t.text.trim() && typeof t.speaker === 'string' && t.speaker.trim())
        .map((t: any) => ({
          startMs: Number.isFinite(Number(t.startMs)) && Number(t.startMs) >= 0 ? Math.round(Number(t.startMs)) : 0,
          speaker: String(t.speaker).trim(),
          text: String(t.text).trim(),
        }))
    : undefined;
  return {
    cleanedTranscript,
    decisions: items(o.decisions),
    actionItems: items(o.actionItems),
    openQuestions: items(o.openQuestions),
    turns: turns?.length ? turns : undefined,
    title: str(o.title), customerName: str(o.customerName), budget: str(o.budget),
    propertyType: str(o.propertyType), location: str(o.location), followUp: str(o.followUp),
    keyPoints: Array.isArray(o.keyPoints) ? o.keyPoints.map(String) : [], summary: str(o.summary),
  };
}

/** Summary with Gemini (text-only after on-phone transcription). */
export async function summarizeCall(transcript: string, s: Settings, meta?: CallSpeakerMeta): Promise<LlmSummary> {
  const key = s.googleKey.trim();
  if (!key) throw new Error('Please connect your Google API key in Call Config.');
  const limit = 300_000;
  const summarizeSection = async (text: string, combined = false) => {
    const messages = summaryMessages(text, combined ? Number.MAX_SAFE_INTEGER : limit, s.answerLanguage, meta);
    if (combined) messages[0].content += ' The input contains notes from consecutive parts of one call. Combine them in order and keep distinct amounts and decisions.';
    const raw = await chatWithGoogle(key, messages, 2200, undefined, true, s.googleModel);
    return parseSummary(raw, combined ? undefined : text);
  };
  const chunks = meetingNoteSections(transcript, limit);
  if (chunks.length <= 1) return summarizeSection(transcript);
  let notes: LlmSummary[] = [];
  for (const chunk of chunks) notes.push(await summarizeSection(chunk));
  while (notes.length > 1) {
    const next: LlmSummary[] = [];
    const groupSize = 12;
    for (let index = 0; index < notes.length; index += groupSize) {
      const group = notes.slice(index, index + groupSize);
      const text = group.map(note => {
        const compact = (items?: string[]) => items?.slice(0, 8).map(item => item.slice(0, 160));
        return JSON.stringify({
          summary: note.summary.slice(0, 450), amount: note.budget.slice(0, 180),
          followUp: note.followUp.slice(0, 200), keyPoints: compact(note.keyPoints),
          decisions: compact(note.decisions), actionItems: compact(note.actionItems), openQuestions: compact(note.openQuestions),
        });
      }).join('\n');
      next.push(group.length === 1 ? group[0] : await summarizeSection(text, true));
    }
    notes = next;
  }
  return notes[0];
}

/** Answer from call excerpts using Gemini. */
export async function answerFrom(
  question: string,
  excerpts: { label: string; text: string }[],
  s: Settings,
  history: { role: 'user' | 'assistant'; text: string }[] = [],
): Promise<string> {
  const key = s.googleKey.trim();
  if (!key) throw new Error('Add your Gemini API key in Call Config.');
  return chatWithGoogle(key, answerMessages(question, excerpts, 120000, s.answerLanguage, history), 1200, undefined, false, s.googleModel);
}

export async function answerGeneralQuestion(
  question: string,
  history: { role: 'user' | 'assistant'; text: string }[],
  settings: Settings,
): Promise<string> {
  const key = settings.googleKey.trim();
  if (!key) throw new Error('Add your Gemini API key in Call Config.');
  const messages = [
    { role: 'system', content: 'You are DOT. Answer directly, concisely, and clearly. Ask one specific clarifying question if needed. Avoid generic disclaimers. ' + chatLanguage(settings.answerLanguage) },
    ...history.slice(-6).map(message => ({ role: message.role, content: message.text.slice(0, 900) })),
    { role: 'user', content: question },
  ];
  return chatWithGoogle(key, messages, 1024, undefined, false, settings.googleModel);
}

export async function answerThisCall(
  call: CallRecord,
  question: string,
  previousQuestions: string[],
  settings: Settings,
  signal?: AbortSignal,
): Promise<{ text: string; sources: { id: number; text: string; startMs?: number; speaker?: string }[] }> {
  const segments = call.segments?.filter(segment => segment.text.trim()) ?? [];
  const plain = call.transcript?.trim() ?? '';
  const chunks: (Omit<TranscriptSegment, 'startMs'> & { startMs?: number })[] =
    segments.length ? segments : (plain.match(/[\s\S]{1,780}(?:\s|$)|[\s\S]{1,780}/g) ?? []).map(text => ({ text }));
  const search = [...previousQuestions.slice(-2), question].join(' ');
  let selected = chunks;
  if (chunks.reduce((total, chunk) => total + chunk.text.length, 0) > 20_000 || chunks.length > 70) {
    const matches = answerQuestion(search, [call], 14).sources;
    const picks = new Set(chunks.map((chunk, index) => ({ chunk, index }))
      .filter(({ chunk }) => matches.some(match => chunk.startMs !== undefined
        ? match.offsetMs === chunk.startMs : match.text.includes(chunk.text.slice(0, 140))))
      .flatMap(({ index }) => [index, index + 1]));
    for (let point = 0; point < 12; point++) picks.add(Math.round(point * (chunks.length - 1) / 11));
    selected = [...picks].sort((a, b) => a - b).map(index => chunks[index]).filter(Boolean);
  }
  const evidence = selected.map(chunk => ({ ...chunk, speaker: chunk.speaker ? call.speakerNames?.[chunk.speaker] ?? chunk.speaker : undefined,
    text: chunk.text.slice(0, selected.length > 40 ? 450 : 850) }));
  if (!evidence.length) throw new Error('Transcribe this recording before asking about it.');
  const other = call.contactName?.trim() || 'the caller';
  const messages = [
    { role: 'system', content: `Answer directly and concisely using only the numbered transcript evidence. The main participants are You (the phone owner) and ${other}. Clearly say who said what. Preserve exact names, locations, amounts and dates. Return JSON with answer (string, formatted with 1 short lead line + concise "• " bullet points with **bold** key facts, NO bracket citations inside answer) and sources (an array of 1-based evidence IDs that support the answer, at most 6). If the transcript does not mention it, say so clearly and return sources: []. ` + chatLanguage(settings.answerLanguage) },
    { role: 'user', content: JSON.stringify({ earlierQuestions: previousQuestions.slice(-3), question,
      transcript: evidence.map((line, index) => ({ id: index + 1, speaker: line.speaker, text: line.text })) }) },
  ];
  const key = settings.googleKey.trim();
  if (!key) throw new Error('Please connect your Google API key in Call Config.');
  const raw = await chatWithGoogle(key, messages, 1024, signal, true, settings.googleModel);
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  const result: { answer?: unknown; sources?: unknown } = start >= 0 && end > start
    ? JSON.parse(raw.slice(start, end + 1))
    : { answer: raw.trim(), sources: [] };
  if (typeof result.answer !== 'string' || !result.answer.trim()) {
    throw new Error('Gemini did not return a usable answer. Try again.');
  }
  const fromSources = Array.isArray(result.sources)
    ? result.sources.map(Number).filter(id => Number.isInteger(id) && id >= 1 && id <= evidence.length)
    : [];
  const fromText = [...result.answer.matchAll(/\[([\d,\s]+)\]/g)]
    .flatMap(m => m[1].split(',').map(n => Number(n.trim())))
    .filter(id => Number.isInteger(id) && id >= 1 && id <= evidence.length);
  const ids = [...new Set([...fromSources, ...fromText])].slice(0, 6);
  return { text: result.answer.trim(), sources: ids.map(id => ({ id, ...evidence[id - 1] })) };
}


