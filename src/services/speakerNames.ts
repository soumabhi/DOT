import type { TranscriptSegment } from './storage';
import { romanizeVoiceHindi } from './voiceInput';

const nameWord = /^[\p{L}\p{M}][\p{L}\p{M}'-]{1,24}$/u;
const nonNames = new Set(['there', 'ji', 'sir', 'madam', 'bolo', 'haan', 'hello', 'bhai', 'dot', 'everyone']);

function greetingName(transcript: string): string | undefined {
  const words = romanizeVoiceHindi(transcript).trim().split(/[\s,.!?;:]+/u);
  const first = words[0]?.toLowerCase();
  let name: string | undefined;
  if (first && ['hello', 'hi', 'hey', 'namaste'].includes(first)) name = words[1];
  else if (first && ['haan', 'han', 'ha', 'yes'].includes(first)) {
    const command = words.findIndex(word => /^(?:bolo|boliye|bolie)$/i.test(word));
    if (command > 0) name = words[command - 1];
  }
  if (!name || !nameWord.test(name) || nonNames.has(name.toLowerCase())) return;
  return name[0].toUpperCase() + name.slice(1);
}

export function suggestSpeakerNames(segments: TranscriptSegment[], contact: string | undefined): Record<string, string> | null {
  const voices = [...new Set(segments.map(turn => turn.speaker).filter((voice): voice is string => !!voice))];
  const contactFirst = contact?.split(/[\s,]+/)[0]?.toLowerCase();
  if (voices.length !== 2 || !contactFirst || !nameWord.test(contactFirst)) return null;
  const names = new Map<string, string>();
  const shortSample = segments.filter(turn => turn.startMs <= 45_000).slice(0, 10);
  for (const turn of shortSample) {
    if (!turn.speaker) continue;
    const addressed = greetingName(turn.text);
    if (!addressed) continue;
    const listener = voices.find(voice => voice !== turn.speaker)!;
    const previous = names.get(listener);
    if (previous && previous.toLowerCase() !== addressed.toLowerCase()) return null;
    names.set(listener, addressed);
  }
  if (names.size !== 2 || new Set([...names.values()].map(name => name.toLowerCase())).size !== 2 ||
      ![...names.values()].some(name => name.toLowerCase() === contactFirst)) return null;
  return Object.fromEntries(names);
}


export type SpeakerStat = { speaker: string; ms: number; percent: number; turns: number };

/** Orders voices by first appearance and numbers them Speaker 1, Speaker 2... */
export function speakerOrder(segments: TranscriptSegment[]): string[] {
  return [...new Set(segments.map(turn => turn.speaker).filter((voice): voice is string => !!voice))];
}

export function speakerLabel(speaker: string, order: string[], names?: Record<string, string>): string {
  const saved = names?.[speaker]?.trim();
  return saved || `Speaker ${order.indexOf(speaker) + 1}`;
}

/** Talk time per voice, from segment ends (or the next segment start). */
export function speakerStats(segments: TranscriptSegment[], totalMs: number): SpeakerStat[] {
  const order = speakerOrder(segments);
  const totals = new Map<string, { ms: number; turns: number }>(order.map(voice => [voice, { ms: 0, turns: 0 }]));
  segments.forEach((turn, index) => {
    if (!turn.speaker) return;
    const end = turn.endMs ?? segments[index + 1]?.startMs ?? totalMs;
    const entry = totals.get(turn.speaker)!;
    entry.ms += Math.max(0, Math.min(end, totalMs > 0 ? totalMs : end) - turn.startMs);
    entry.turns += 1;
  });
  const all = [...totals.values()].reduce((sum, entry) => sum + entry.ms, 0);
  return order.map(speaker => {
    const entry = totals.get(speaker)!;
    return { speaker, ms: entry.ms, turns: entry.turns, percent: all > 0 ? Math.round((entry.ms / all) * 100) : 0 };
  });
}

/** Transcript text for the notes model: "Name: words" per turn when voices are separated. */
export function labeledTranscript(call: { transcript?: string; segments?: TranscriptSegment[]; speakerNames?: Record<string, string> }): string {
  const segments = call.segments?.filter(turn => turn.text.trim()) ?? [];
  if (!segments.length || !segments.some(turn => turn.speaker)) return call.transcript?.trim() ?? '';
  const order = speakerOrder(segments);
  return segments.map(turn => turn.speaker
    ? `${speakerLabel(turn.speaker, order, call.speakerNames)}: ${turn.text.trim()}`
    : turn.text.trim()).join('\n');
}

/** Voices that still need a real name before notes can attribute them. */
export function unnamedVoices(segments: TranscriptSegment[], names?: Record<string, string>): string[] {
  return speakerOrder(segments).filter(voice => !names?.[voice]?.trim());
}
