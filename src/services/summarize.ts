export type Summary = {
  budget?: string;
  phones: string[];
  locations: string[];
  followUp?: string;
  highlights: string[];
};

const BUDGET_RE =
  /(?<![\p{L}\p{N}])(?:(?:\u20b9|rs\.?|inr)\s*\d[\d,.]*|\d[\d,.]*\s*(?:lakhs?|lacs?|crores?|karod|cr|k|\u0932\u093e\u0916|\u0915\u0930\u094b\u0921\u093c|\u0915\u0930\u094b\u0921)|(?:one|two|three|four|five|half|ek|do|teen|\u0921\u0947\u0922\u093c|\u090f\u0915|\u0926\u094b|\u0924\u0940\u0928|\u091a\u093e\u0930|\u092a\u093e\u0901\u091a|\u0906\u0927\u093e)\s+(?:lakhs?|crores?|karod|\u0932\u093e\u0916|\u0915\u0930\u094b\u0921\u093c|\u0915\u0930\u094b\u0921))(?![\p{L}\p{N}])/iu;
const PHONE_RE = /(?:\+91[\s-]?)?[6-9]\d{9}/g;
const LOCATION_RE = /\b(?:in|at|near|around)\s+([A-Z][a-zA-Z]+(?:\s[A-Z][a-zA-Z]+){0,2})/g;
const FOLLOW_UP_RE =
  /\b(kal|tomorrow|call back|callback|follow[\s-]?up|visit|next week|parso|shaam|subah|meeting|meet|payment due)\b/i;
const INTEREST_RE = /\b(\d+\s*bhk|flat|plot|villa|apartment|site|registry|loan|possession)\b/i;

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?।])\s+|\n+/)
    .map(s => s.trim())
    .filter(Boolean);
}

/** Original lines worth reviewing alongside the generated recap. */
export function dealEvidence(transcript: string): string[] {
  return unique(splitSentences(transcript).filter(line =>
    BUDGET_RE.test(line) ||
    /\b(?:deal|payment|advance|token|meeting|meet|visit|agreed|confirmed|finali[sz]ed)\b|\u092e\u0940\u091f\u093f\u0902\u0917|\u092d\u0941\u0917\u0924\u093e\u0928|\u0924\u092f \u0939\u0941\u0906|\u092e\u0941\u0932\u093e\u0915\u093e\u0924/iu.test(line),
  ));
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

  const followUp = sentences.find(line => FOLLOW_UP_RE.test(line) || /\u092e\u0940\u091f\u093f\u0902\u0917|\u092e\u0941\u0932\u093e\u0915\u093e\u0924|\u0915\u0932 \u092e\u093f\u0932/u.test(line));
  const highlights = sentences.filter(s => INTEREST_RE.test(s)).slice(0, 5);

  return {
    budget,
    phones,
    locations: unique(locations).slice(0, 5),
    followUp,
    highlights,
  };
}

export function meetingNoteSections(text: string, limit: number): string[] {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('Invalid section size.');
  const sections: string[] = [];
  let offset = 0;
  while (offset < text.length) {
    const boundary = Math.min(offset + limit, text.length);
    const newline = text.lastIndexOf('\n', boundary - 1);
    const end = boundary < text.length && newline > offset + limit / 2 ? newline + 1 : boundary;
    sections.push(text.slice(offset, end));
    offset = end;
  }
  return sections;
}
