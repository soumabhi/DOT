import { CENTRAL_SUPABASE_ANON_KEY, CENTRAL_SUPABASE_URL } from '../config/cloud';
import { CR } from '../native/CallRecorder';
import { getSettings, saveSettings, type Settings } from './storage';
import { isTeamReady } from './teamSync';

export interface AccessSyncResult {
  unlocked: boolean;
  status: 'active' | 'pending' | 'paused' | 'expired' | 'revoked' | 'team_active' | 'offline';
  expiresAt: number | null;
  deviceCode: string;
}

function resolveCloud(s: Settings) {
  const url = (CENTRAL_SUPABASE_URL || s.teamSupabaseUrl || '').trim().replace(/\/+$/, '');
  const key = (CENTRAL_SUPABASE_ANON_KEY || s.teamSupabaseKey || '').trim();
  return { url, key };
}

function parseExpiry(iso: unknown): number {
  if (typeof iso !== 'string' || !iso.trim()) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Checks server entitlement for either Team (dot_device_sync) or Individual (dot_individual_check)
 * and updates the native AccessGate cache. Offline errors preserve the existing cached state.
 */
export async function syncServerAccess(settingsArg?: Settings): Promise<AccessSyncResult> {
  const s = settingsArg ?? (await getSettings());
  const access = await CR.accessStatus();
  const deviceCode = access.deviceCode || s.teamDeviceId || '';
  const hwId = s.teamHwId || access.hwId || '';
  if (!s.teamHwId && hwId) {
    await saveSettings({ teamHwId: hwId }).catch(() => {});
  }

  const { url, key } = resolveCloud(s);
  if (!url || !key) {
    return {
      unlocked: access.unlocked,
      status: 'offline',
      expiresAt: access.expiresAt || null,
      deviceCode,
    };
  }

  if (isTeamReady(s)) {
    const effectiveDeviceId = (s.teamDeviceId.trim() || deviceCode).toUpperCase();
    const res = await fetch(`${url}/rest/v1/rpc/dot_device_sync`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_company_code: s.teamCompanyCode.trim().toUpperCase(),
        p_device_id: effectiveDeviceId,
        p_hw_id: hwId,
        p_agent_name: s.teamAgentName.trim(),
        p_call: null,
      }),
    });
    if (res.status === 400 || res.status === 403) {
      await CR.setServerAccess(false, 0);
      return { unlocked: false, status: 'revoked', expiresAt: null, deviceCode };
    }
    if (!res.ok) throw new Error(`Server check failed (${res.status})`);
    const data = await res.json().catch(() => ({}));
    const unlocked = data?.unlocked !== false;
    const expMs = parseExpiry(data?.expires_at);
    await CR.setServerAccess(unlocked, expMs);
    return {
      unlocked,
      status: unlocked ? 'team_active' : 'paused',
      expiresAt: expMs || null,
      deviceCode,
    };
  }

  if (!deviceCode || !hwId) {
    return {
      unlocked: access.unlocked,
      status: 'offline',
      expiresAt: access.expiresAt || null,
      deviceCode,
    };
  }

  const res = await fetch(`${url}/rest/v1/rpc/dot_individual_check`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_device_code: deviceCode,
      p_hw_id: hwId,
      p_owner_name: s.teamAgentName?.trim() || null,
      p_trial_count: access.trialCount ?? 0,
    }),
  });
  if (!res.ok) throw new Error(`Server check failed (${res.status})`);
  const data = await res.json().catch(() => ({}));
  const unlocked = !!data?.unlocked;
  const expMs = parseExpiry(data?.expires_at);
  await CR.setServerAccess(unlocked, expMs);
  return {
    unlocked,
    status: (data?.status as AccessSyncResult['status']) || (unlocked ? 'active' : 'pending'),
    expiresAt: expMs || null,
    deviceCode,
  };
}
