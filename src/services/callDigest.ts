import * as RNFS from '@dr.pogodin/react-native-fs';
import { listCalls, type CallRecord } from './storage';

export type CallDigestEntry = {
  id: string;
  contactName: string;
  date: string;
  startedAt: number;
  title?: string;
  summary?: string;
  followUp?: string;
  budget?: string;
  location?: string;
  keyPoints: string[];
};

const DIGEST_PATH = `${RNFS.DocumentDirectoryPath}/dot-call-digest.json`;

function toEntry(call: CallRecord): CallDigestEntry {
  return {
    id: call.id,
    contactName: call.contactName || call.title || 'Unknown',
    date: new Date(call.startedAt).toLocaleDateString(),
    startedAt: call.startedAt,
    title: call.title,
    summary: call.summaryText || call.ai?.summary || call.transcript?.slice(0, 220),
    followUp: call.ai?.followUp && call.ai.followUp !== 'unknown' ? call.ai.followUp : undefined,
    budget: call.ai?.budget && call.ai.budget !== 'unknown' ? call.ai.budget : undefined,
    location: call.ai?.location && call.ai.location !== 'unknown' ? call.ai.location : undefined,
    keyPoints: (call.ai?.keyPoints ?? []).slice(0, 6),
  };
}

/** Updates the persistent local JSON digest of all important calls for fast ₹0 offline fallback. */
export async function syncCallDigest(): Promise<void> {
  try {
    const calls = await listCalls();
    const entries = calls
      .filter(c => Boolean(c.transcript?.trim() || c.summaryText?.trim()))
      .sort((a, b) => b.startedAt - a.startedAt)
      .map(toEntry);
    await RNFS.writeFile(DIGEST_PATH, JSON.stringify({ updatedAt: Date.now(), calls: entries }, null, 2), 'utf8');
  } catch {
    // Non-fatal: SQLite remains the primary store.
  }
}
