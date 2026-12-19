import AsyncStorage from '@react-native-async-storage/async-storage';
import { listCalls, type CallRecord, type Settings } from './storage';

const QUEUE_KEY = 'dot.teamSyncQueue.v1';

function cleanUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function isTeamReady(s: Settings): boolean {
  return (
    s.teamMode === 'team' &&
    !!cleanUrl(s.teamSupabaseUrl) &&
    !!s.teamSupabaseKey.trim() &&
    !!s.teamCompanyCode.trim() &&
    !!s.teamAgentName.trim()
  );
}

async function getQueue(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function setQueue(ids: string[]): Promise<void> {
  try {
    await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify([...new Set(ids)].slice(-200)));
  } catch {}
}

async function enqueue(id: string): Promise<void> {
  const q = await getQueue();
  if (!q.includes(id)) await setQueue([...q, id]);
}

async function dequeue(id: string): Promise<void> {
  const q = await getQueue();
  if (q.includes(id)) await setQueue(q.filter(x => x !== id));
}

function buildPayload(call: CallRecord, s: Settings) {
  return {
    company_code: s.teamCompanyCode.trim().toUpperCase(),
    agent_name: s.teamAgentName.trim(),
    call_id: call.id,
    contact_name: call.contactName ?? null,
    title: call.title || call.contactName || 'Call',
    direction: call.direction ?? 'in',
    started_at: new Date(call.startedAt).toISOString(),
    duration_ms: call.endedAt && call.endedAt > call.startedAt ? call.endedAt - call.startedAt : 0,
    summary_text: call.summaryText ?? call.summary?.highlights?.join(' ') ?? '',
    budget: call.ai?.budget && call.ai.budget !== 'unknown' ? call.ai.budget : null,
    property_type: call.ai?.propertyType && call.ai.propertyType !== 'unknown' ? call.ai.propertyType : null,
    location: call.ai?.location && call.ai.location !== 'unknown' ? call.ai.location : null,
    follow_up: call.ai?.followUp && call.ai.followUp !== 'unknown' ? call.ai.followUp : null,
    key_points: call.ai?.keyPoints ?? [],
    decisions: call.ai?.decisions ?? [],
    action_items: call.ai?.actionItems ?? [],
    open_questions: call.ai?.openQuestions ?? [],
    transcript: (call.transcript ?? '').slice(0, 60_000),
    segments: (call.segments ?? []).slice(0, 400),
    updated_at: new Date().toISOString(),
  };
}

async function postSupabase(url: string, key: string, table: string, body: unknown, onConflict?: string): Promise<void> {
  const query = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : '';
  const res = await fetch(`${cleanUrl(url)}/rest/v1/${table}${query}`, {
    method: 'POST',
    headers: {
      apikey: key.trim(),
      Authorization: `Bearer ${key.trim()}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const msg = await res.text().catch(() => '');
    throw new Error(`Sync error ${res.status}${msg ? `: ${msg.slice(0, 120)}` : ''}`);
  }
}

export async function syncCallToTeam(call: CallRecord, s: Settings): Promise<boolean> {
  if (!isTeamReady(s)) return false;
  if (!call.transcript?.trim() && !call.summaryText?.trim()) return false;
  try {
    await postSupabase(s.teamSupabaseUrl, s.teamSupabaseKey, 'team_calls', buildPayload(call, s), 'company_code,call_id');
    await postSupabase(
      s.teamSupabaseUrl,
      s.teamSupabaseKey,
      'team_agents',
      {
        company_code: s.teamCompanyCode.trim().toUpperCase(),
        agent_name: s.teamAgentName.trim(),
        last_seen_at: new Date().toISOString(),
      },
      'company_code,agent_name',
    ).catch(() => {});
    await dequeue(call.id);
    return true;
  } catch {
    await enqueue(call.id);
    return false;
  }
}

export async function syncAllToTeam(s: Settings): Promise<{ synced: number; failed: number }> {
  if (!isTeamReady(s)) throw new Error('Fill Company code, Agent name, Supabase URL, and Key first.');
  const all = await listCalls();
  const ready = all.filter(c => c.transcript?.trim() || c.summaryText?.trim()).slice(0, 50);
  let synced = 0;
  let failed = 0;
  for (const call of ready) {
    const ok = await syncCallToTeam(call, s);
    if (ok) synced++;
    else failed++;
  }
  return { synced, failed };
}
