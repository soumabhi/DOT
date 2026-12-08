import AsyncStorage from '@react-native-async-storage/async-storage';
import { requestIntegrityToken } from 'react-native-device-attestation';
import { CONFIG } from '../config';
import { Device, type DeviceInfo } from '../native/Device';

export type LicenseStatus = 'ACTIVE' | 'WARNING' | 'LOCKED' | 'UNACTIVATED' | 'DISABLED';

export type LicenseState = {
  status: LicenseStatus;
  message?: string;
  licenseKey?: string;
  fingerprint?: string;
  lastCheckAt?: number;
  supportPhone?: string;
  supportEmail?: string;
};

const KEY = 'license.v1';

async function load(): Promise<LicenseState> {
  const raw = await AsyncStorage.getItem(KEY);
  return raw ? JSON.parse(raw) : { status: 'UNACTIVATED' };
}

async function store(s: LicenseState): Promise<LicenseState> {
  await AsyncStorage.setItem(KEY, JSON.stringify(s));
  return s;
}

export function licensingEnabled(): boolean {
  return CONFIG.LICENSE_SERVER_URL.trim().length > 0;
}

/** Local integrity checks that do not need the network. Returns a lock reason or null. */
export function localTamperReason(info: DeviceInfo): string | null {
  if (
    CONFIG.EXPECTED_SIGNATURE_SHA256 &&
    info.signatureSha256.toLowerCase() !== CONFIG.EXPECTED_SIGNATURE_SHA256.toLowerCase()
  ) {
    return 'This copy of the app has been modified or re-signed.';
  }
  if (CONFIG.BLOCK_EMULATORS && info.emulator) return 'This app cannot run on an emulator.';
  if (CONFIG.BLOCK_ROOTED && info.rooted) return 'This app cannot run on a rooted device.';
  return null;
}

async function api<T>(path: string, body?: object): Promise<T> {
  const base = CONFIG.LICENSE_SERVER_URL.replace(/\/+$/, '');
  const res = await fetch(`${base}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error(json.message ?? `Licence server error ${res.status}`), {
      server: json,
      httpStatus: res.status,
    });
  }
  return json as T;
}

type ServerVerdict = {
  status: 'ACTIVE' | 'WARNING' | 'LOCKED';
  message?: string;
  supportPhone?: string;
  supportEmail?: string;
};

function devicePayload(info: DeviceInfo) {
  return {
    fingerprint: info.fingerprint,
    model: `${info.manufacturer} ${info.model}`,
    sdk: info.sdk,
    signatureSha256: info.signatureSha256,
    installer: info.installer,
    rooted: info.rooted,
    emulator: info.emulator,
  };
}

/** First-time activation: binds this licence key to this device (with Play Integrity token). */
export async function activate(licenseKey: string): Promise<LicenseState> {
  const info = await Device.info();
  const tamper = localTamperReason(info);
  if (tamper) return store({ status: 'LOCKED', message: tamper });

  const { nonce } = await api<{ nonce: string }>('/v1/nonce');
  let integrityToken: string | null = null;
  try {
    integrityToken = await requestIntegrityToken(nonce);
  } catch {
    integrityToken = null; // server policy decides whether this is acceptable
  }
  const verdict = await api<ServerVerdict>('/v1/activate', {
    licenseKey: licenseKey.trim(),
    nonce,
    integrityToken,
    device: devicePayload(info),
  });
  return store({
    ...verdict,
    licenseKey: licenseKey.trim(),
    fingerprint: info.fingerprint,
    lastCheckAt: Date.now(),
  });
}

/**
 * Called on launch and periodically. Applies local tamper checks, device
 * binding, server status (remote lock/warn) and the offline grace period.
 */
export async function checkLicense(force = false): Promise<LicenseState> {
  if (!licensingEnabled()) return { status: 'DISABLED' };

  const info = await Device.info();
  const tamper = localTamperReason(info);
  if (tamper) return store({ ...(await load()), status: 'LOCKED', message: tamper });

  const state = await load();
  if (!state.licenseKey) return { status: 'UNACTIVATED' };

  // App data copied to another phone: fingerprint no longer matches.
  if (state.fingerprint && state.fingerprint !== info.fingerprint) {
    return store({
      status: 'UNACTIVATED',
      licenseKey: state.licenseKey,
      message: 'This licence is bound to a different device. Activate again.',
    });
  }

  const due =
    force ||
    !state.lastCheckAt ||
    Date.now() - state.lastCheckAt > CONFIG.RECHECK_HOURS * 3600 * 1000;
  if (!due) return state;

  try {
    const verdict = await api<ServerVerdict>('/v1/check', {
      licenseKey: state.licenseKey,
      device: devicePayload(info),
    });
    return store({ ...state, ...verdict, lastCheckAt: Date.now() });
  } catch (e: any) {
    if (e.httpStatus && e.server?.status) {
      return store({ ...state, ...e.server, lastCheckAt: Date.now() });
    }
    // Network failure: allow until the grace period expires.
    const graceMs = CONFIG.OFFLINE_GRACE_DAYS * 24 * 3600 * 1000;
    if (state.lastCheckAt && Date.now() - state.lastCheckAt < graceMs) return state;
    return store({
      ...state,
      status: 'LOCKED',
      message: `Could not verify the licence for ${CONFIG.OFFLINE_GRACE_DAYS} days. Connect to the internet.`,
    });
  }
}

export async function currentLicense(): Promise<LicenseState> {
  if (!licensingEnabled()) return { status: 'DISABLED' };
  return load();
}
