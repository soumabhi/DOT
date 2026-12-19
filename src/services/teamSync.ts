import AsyncStorage from '@react-native-async-storage/async-storage';
import { CENTRAL_SUPABASE_ANON_KEY, CENTRAL_SUPABASE_URL } from '../config/cloud';
import { listCalls, saveSettings, type CallRecord, type Settings } from './storage';

const QUEUE_KEY = 'dot.teamSyncQueue.v1';

function resolveCloud(s: Settings) {
  const url = (CENTRAL_SUPABASE_URL || s.teamSupabaseUrl || '').trim().replace(/\/+$/, '');
  const key = (CENTRAL_SUPABASE_ANON_KEY || s.teamSupabaseKey || '').trim();
  return { url, key };
}

export function hasBakedCloud(): boolean {
  return !!(CENTRAL_SUPABASE_URL.trim() && CENTRAL_SUPABASE_ANON_KEY.trim());
}

export function isTeamReady(s: Settings): boolean {
  const { url, key } = resolveCloud(s);
  return (
    s.teamMode === 'team' &&
    !!url &&
    !!key &&
    !!s.teamCompanyCode.trim() &&
    !!s.teamDeviceId.trim() &&
    !!s.teamAgentName.trim()
  );
}

async function ensureHwId(s: Settings): Promise<string> {
  if (s.teamHwId) return s.teamHwId;
  const generated = `HW-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
  await saveSettings({ teamHwId: generated }).catch(() => {});
  s.teamHwId = generated;
  return generated;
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

async function sbGet<T>(url: string, key: string, path: string): Promise<T> {
  const res = await fetch(`${url}/rest/v1/${path}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!res.ok) throw new Error(`Sync check failed (${res.status})`);
  return res.json() as Promise<T>;
}

async function verifyCompanyAndDevice(s: Settings): Promise<{ url: string; key: string; code: string; deviceId: string }> {
  const { url, key } = resolveCloud(s);
  const code = s.teamCompanyCode.trim().toUpperCase();
  const deviceId = s.teamDeviceId.trim().toUpperCase();
  const hwId = await ensureHwId(s);

  const companies = await sbGet<{ status: string; expires_at: string }[]>(
    url, key, `companies?company_code=eq.${encodeURIComponent(code)}&select=status,expires_at&limit=1`,
  );
  const comp = companies?.[0];
  if (!comp || comp.status !== 'active' || new Date(comp.expires_at).getTime() <= Date.now()) {
    throw new Error('Company subscription paused or expired.');
  }

  const devices = await sbGet<{ id: number; status: string; bound_hw_id: string | null }[]>(
    url, key, `team_devices?company_code=eq.${encodeURIComponent(code)}&device_id=eq.${encodeURIComponent(deviceId)}&select=id,status,bound_hw_id&limit=1`,
  );
  const dev = devices?.[0];
  if (!dev || dev.status !== 'active') {
    throw new Error('Device ID not active. Contact Super Admin.');
  }
  if (dev.bound_hw_id && dev.bound_hw_id !== hwId) {
    throw new Error('This Device ID is bound to another phone.');
  }

  await fetch(`${url}/rest/v1/team_devices?id=eq.${dev.id}`, {
    method: 'PATCH',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({
      bound_hw_id: dev.bound_hw_id || hwId,
      agent_name: s.teamAgentName.trim(),
      last_seen_at: new Date().toISOString(),
    }),
  });

  return { url, key, code, deviceId };
}

function buildPayload(call: CallRecord, s: Settings, code: string, deviceId: string) {
  return {
    company_code: code,
    device_id: deviceId,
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

export async function syncCallToTeam(call: CallRecord, s: Settings): Promise<boolean> {
  if (!isTeamReady(s)) return false;
  if (!call.transcript?.trim() && !call.summaryText?.trim()) return false;
  try {
    const { url, key, code, deviceId } = await verifyCompanyAndDevice(s);
    const res = await fetch(`${url}/rest/v1/team_calls?on_conflict=${encodeURIComponent('company_code,call_id')}`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(buildPayload(call, s, code, deviceId)),
    });
    if (!res.ok) throw new Error(`Sync error ${res.status}`);
    await dequeue(call.id);
    return true;
  } catch {
    await enqueue(call.id);
    return false;
  }
}

export async function syncAllToTeam(s: Settings): Promise<{ synced: number; failed: number }> {
  if (!isTeamReady(s)) throw new Error('Enter Company code, Device ID, and Agent name first.');
  await verifyCompanyAndDevice(s);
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
