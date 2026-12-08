export type Summary = {
  budget?: string;
  phones: string[];
  locations: string[];
  followUp?: string;
  highlights: string[];
};

const BUDGET_RE =
  /(?:₹|rs\.?|inr)?\s*\d+(?:\.\d+)?\s*(?:lakhs?|lacs?|crores?|cr|k)\b/i;
const PHONE_RE = /(?:\+91[\s-]?)?[6-9]\d{9}/g;
const LOCATION_RE = /\b(?:in|at|near|around)\s+([A-Z][a-zA-Z]+(?:\s[A-Z][a-zA-Z]+){0,2})/g;
const FOLLOW_UP_RE =
  /\b(kal|tomorrow|call back|callback|follow[\s-]?up|visit|next week|parso|shaam|subah)\b/i;
const INTEREST_RE = /\b(\d+\s*bhk|flat|plot|villa|apartment|site|registry|loan|possession)\b/i;

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?।])\s+|\n+/)
    .map(s => s.trim())
    .filter(Boolean);
}

function unique<T>(items: T[]): T[] {
  return Array.from(new Set(items));
}

/**
 * Rule-based extraction of real-estate call details. Deterministic and offline,
 * so it works without any LLM. Replace or augment with llama.rn later.
 */
export function summarize(transcript: string): Summary {
  const sentences = splitSentences(transcript);

  const budget = transcript.match(BUDGET_RE)?.[0]?.trim();
  const phones = unique(transcript.match(PHONE_RE) ?? []);

  const locations: string[] = [];
  for (const m of transcript.matchAll(LOCATION_RE)) {
    locations.push(m[1]);
  }

  const followUp = sentences.find(s => FOLLOW_UP_RE.test(s));
  const highlights = sentences.filter(s => INTEREST_RE.test(s)).slice(0, 5);

  return {
    budget,
    phones,
    locations: unique(locations).slice(0, 5),
    followUp,
    highlights,
  };
}
