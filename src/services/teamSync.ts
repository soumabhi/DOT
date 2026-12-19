import AsyncStorage from '@react-native-async-storage/async-storage';
import { CENTRAL_SUPABASE_ANON_KEY, CENTRAL_SUPABASE_URL } from '../config/cloud';
import { CR } from '../native/CallRecorder';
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

function buildCallJson(call: CallRecord) {
  return {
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
  };
}

async function rpcSync(s: Settings, call: CallRecord | null): Promise<void> {
  const { url, key } = resolveCloud(s);
  const hwId = await ensureHwId(s);
  let deviceId = s.teamDeviceId.trim().toUpperCase();
  if (!deviceId) {
    const acc = await CR.accessStatus().catch(() => null);
    deviceId = (acc?.deviceCode || '').trim().toUpperCase();
    if (deviceId) {
      s.teamDeviceId = deviceId;
      await saveSettings({ teamDeviceId: deviceId }).catch(() => {});
    }
  }
  const res = await fetch(`${url}/rest/v1/rpc/dot_device_sync`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_company_code: s.teamCompanyCode.trim().toUpperCase(),
      p_device_id: deviceId,
      p_hw_id: hwId,
      p_agent_name: s.teamAgentName.trim(),
      p_call: call ? buildCallJson(call) : null,
    }),
  });
  if (!res.ok) {
    let msg = `Sync error ${res.status}`;
    try {
      const j = await res.json();
      if (j?.message) msg = j.message;
    } catch {}
    throw new Error(msg);
  }
}

export async function syncCallToTeam(call: CallRecord, s: Settings): Promise<boolean> {
  if (!isTeamReady(s)) return false;
  if (!call.transcript?.trim() && !call.summaryText?.trim()) return false;
  try {
    await rpcSync(s, call);
    await dequeue(call.id);
    return true;
  } catch {
    await enqueue(call.id);
    return false;
  }
}

export async function syncAllToTeam(s: Settings): Promise<{ synced: number; failed: number }> {
  if (!isTeamReady(s)) throw new Error('Enter Company code, Device ID, and Agent name first.');
  await rpcSync(s, null);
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
