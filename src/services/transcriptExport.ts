import type { TranscriptSegment } from './storage';

export type TranscriptFormat = 'txt' | 'md' | 'json' | 'srt' | 'vtt';

function timestamp(ms: number, separator: string) {
  const time = Math.max(0, Math.round(ms));
  const parts = [Math.floor(time / 3600000), Math.floor(time / 60000) % 60, Math.floor(time / 1000) % 60];
  return parts.map(value => String(value).padStart(2, '0')).join(':') +
    separator + String(time % 1000).padStart(3, '0');
}

export function exportTranscript(
  format: TranscriptFormat,
  text: string,
  segments: TranscriptSegment[],
  names: Record<string, string> | undefined,
  durationMs: number,
): string {
  const turns = segments.filter(turn => turn.text.trim() && Number.isFinite(turn.startMs))
    .map(turn => ({ ...turn, startMs: Math.max(0, turn.startMs), speaker: turn.speaker ? names?.[turn.speaker] ?? turn.speaker : undefined }))
    .sort((a, b) => a.startMs - b.startMs);
  if (format === 'json') return JSON.stringify({ transcript: text, segments: turns }, null, 2);
  const line = (turn: typeof turns[number]) => turn.speaker ? `${turn.speaker}: ${turn.text}` : turn.text;
  if (format === 'srt' || format === 'vtt') {
    const separator = format === 'srt' ? ',' : '.';
    const cues = turns.map((turn, index) => {
      const fallbackEnd = turns[index + 1]?.startMs ?? durationMs;
      const end = Number.isFinite(turn.endMs) && turn.endMs! > turn.startMs ? turn.endMs! : fallbackEnd;
      const safeEnd = Math.max(turn.startMs + 1, end);
      const cue = line(turn).replace(/\r?\n\s*\r?\n/g, '\n');
      const body = format === 'vtt' ? cue.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : cue;
      return `${index + 1}\n${timestamp(turn.startMs, separator)} --> ${timestamp(safeEnd, separator)}\n${body}`;
    });
    return (format === 'vtt' ? 'WEBVTT\n\n' : '') + cues.join('\n\n') + '\n';
  }
  const joined = turns.length ? turns.map(turn => `[${timestamp(turn.startMs, '.')}] ${line(turn)}`).join('\n\n') : text;
  return format === 'md' ? '# DOT transcript\n\n' + joined : joined;
}
