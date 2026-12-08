import type { CallRecord } from './storage';

export type Source = { callId: string; startedAt: number; text: string; offsetMs?: number; speaker?: string };
export type Answer = { text: string; sources: Source[] };

const STOPWORDS = new Set([
  'the', 'and', 'for', 'what', 'when', 'where', 'who', 'how', 'did', 'does',
  'was', 'were', 'is', 'are', 'with', 'about', 'call', 'that', 'this', 'from',
  'they', 'their', 'have', 'has', 'you', 'his', 'her', 'said',
]);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u) // every script, including Odia
    .filter(t => t.length > 2 && !STOPWORDS.has(t));
}

/**
 * Keyword retrieval over transcript sentences. This is the offline local-Q&A
 * baseline; embeddings (react-native-rag + op-sqlite) replace the scorer later.
 */
export function answerQuestion(
  question: string,
  calls: CallRecord[],
  topK = 3,
): Answer {
  const qTerms = new Set(tokens(question));
  if (qTerms.size === 0) {
    return { text: 'Ask a question with at least one specific word.', sources: [] };
  }

  const candidates: (Source & { score: number })[] = [];

  for (const call of calls) {
    if (!call.transcript) continue;
    const segments: { text: string; startMs?: number; speaker?: string }[] = call.segments?.length
      ? call.segments
      : call.transcript.split(/(?<=[.!?।])\s+|\n+/).map(text => ({ text }));
    const sentences = segments.map(segment => {
      const speaker = segment.speaker ? call.speakerNames?.[segment.speaker] ?? segment.speaker : undefined;
      return [speaker, segment.text.trim()].filter(Boolean).join(': ');
    });
    for (const [index, sentence] of sentences.entries()) {
      const terms = new Set(tokens(sentence));
      const score = [...qTerms].filter(term => terms.has(term)).length;
      if (score > 0) {
        const text = [sentences[index - 1]?.slice(-400), sentence.slice(0, 1000), sentences[index + 1]?.slice(0, 400)]
          .filter(Boolean).join(' ');
        candidates.push({ callId: call.id, startedAt: call.startedAt, text, score,
          offsetMs: segments[index - 1]?.startMs ?? segments[index].startMs });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score || b.startedAt - a.startedAt);
  const top: Source[] = candidates
    .slice(0, topK)
    .map(({ callId, startedAt, text, offsetMs }) => ({ callId, startedAt, text, offsetMs }));

  if (top.length === 0) {
    return {
      text: 'No matching statements found in your saved calls.',
      sources: [],
    };
  }
  return {
    text: top.map(s => `• ${s.text}`).join('\n'),
    sources: top,
  };
}
