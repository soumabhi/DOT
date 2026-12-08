// Licence server for RealEstateCallAI. Zero dependencies (Node 20+).
//
//   PORT=8787 ADMIN_TOKEN=change-me node server/index.mjs
//
// Optional Play Integrity verification:
//   PLAY_INTEGRITY_MODE=off|log|require   (default: log)
//   GOOGLE_SERVICE_ACCOUNT_JSON=/path/to/service-account.json
//   ANDROID_PACKAGE=com.realestatecallai
//
// Data is kept in server/data/licenses.json.

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = process.env.DATA_FILE ?? path.join(DIR, 'data', 'licenses.json');
const PORT = Number(process.env.PORT ?? 8787);
const ADMIN_TOKEN = process.env.ADMIN_TOKEN ?? '';
const INTEGRITY_MODE = process.env.PLAY_INTEGRITY_MODE ?? 'log';
const ANDROID_PACKAGE = process.env.ANDROID_PACKAGE ?? 'com.realestatecallai';
const SA_PATH = process.env.GOOGLE_SERVICE_ACCOUNT_JSON ?? '';

if (!ADMIN_TOKEN) {
  console.error('Set ADMIN_TOKEN before starting the server.');
  process.exit(1);
}

// ------------------------------------------------------------------ storage

function loadDb() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    return { licenses: {} };
  }
}

function saveDb(db) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}

let db = loadDb();
const nonces = new Map(); // nonce -> expiry ms

// ------------------------------------------------------------ Play Integrity

let cachedToken = null;

async function googleAccessToken() {
  if (cachedToken && cachedToken.exp > Date.now() + 60_000) return cachedToken.token;
  const sa = JSON.parse(fs.readFileSync(SA_PATH, 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/playintegrity',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${sig}`,
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Google auth failed: ${JSON.stringify(json)}`);
  cachedToken = { token: json.access_token, exp: Date.now() + json.expires_in * 1000 };
  return cachedToken.token;
}

/** Returns { ok, verdict, detail }. */
async function verifyIntegrity(token, nonce) {
  if (INTEGRITY_MODE === 'off') return { ok: true, verdict: 'SKIPPED' };
  if (!token) return { ok: INTEGRITY_MODE !== 'require', verdict: 'NO_TOKEN' };
  if (!SA_PATH) return { ok: INTEGRITY_MODE !== 'require', verdict: 'NOT_CONFIGURED' };
  try {
    const access = await googleAccessToken();
    const res = await fetch(
      `https://playintegrity.googleapis.com/v1/${ANDROID_PACKAGE}:decodeIntegrityToken`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ integrity_token: token }),
      },
    );
    const data = await res.json();
    const p = data.tokenPayloadExternal ?? {};
    const app = p.appIntegrity?.appRecognitionVerdict;
    const device = p.deviceIntegrity?.deviceRecognitionVerdict ?? [];
    const nonceOk = p.requestDetails?.nonce === nonce;
    const ok = nonceOk && app === 'PLAY_RECOGNIZED' && device.includes('MEETS_DEVICE_INTEGRITY');
    return {
      ok: ok || INTEGRITY_MODE !== 'require',
      verdict: ok ? 'PASS' : `FAIL app=${app} device=${device.join(',')} nonce=${nonceOk}`,
    };
  } catch (e) {
    return { ok: INTEGRITY_MODE !== 'require', verdict: `ERROR ${e.message}` };
  }
}

// -------------------------------------------------------------------- logic

function verdictFor(lic) {
  return {
    status: lic.status,
    message: lic.message ?? undefined,
    supportPhone: lic.supportPhone ?? undefined,
    supportEmail: lic.supportEmail ?? undefined,
  };
}

function send(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 64 * 1024) throw new Error('Body too large');
  }
  return raw ? JSON.parse(raw) : {};
}

function isAdmin(req) {
  const h = req.headers.authorization ?? '';
  const given = Buffer.from(h.replace(/^Bearer\s+/i, ''));
  const want = Buffer.from(ADMIN_TOKEN);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}

const routes = {
  'GET /v1/nonce': async () => {
    const nonce = crypto.randomBytes(24).toString('base64url');
    nonces.set(nonce, Date.now() + 5 * 60_000);
    for (const [n, exp] of nonces) if (exp < Date.now()) nonces.delete(n);
    return [200, { nonce }];
  },

  'POST /v1/activate': async body => {
    const { licenseKey, nonce, integrityToken, device } = body;
    const lic = db.licenses[licenseKey];
    if (!lic) return [404, { status: 'LOCKED', message: 'Unknown licence key.' }];
    if (!nonce || !nonces.has(nonce)) return [400, { message: 'Invalid or expired nonce. Try again.' }];
    nonces.delete(nonce);
    if (!device?.fingerprint) return [400, { message: 'Missing device information.' }];

    const integrity = await verifyIntegrity(integrityToken, nonce);
    lic.events = [...(lic.events ?? []).slice(-49), {
      at: new Date().toISOString(), type: 'activate', device, integrity: integrity.verdict,
    }];
    if (!integrity.ok) {
      saveDb(db);
      return [403, { status: 'LOCKED', message: 'Device integrity check failed.' }];
    }

    lic.devices = lic.devices ?? [];
    const known = lic.devices.find(d => d.fingerprint === device.fingerprint);
    if (!known) {
      if (lic.devices.length >= (lic.maxDevices ?? 1)) {
        saveDb(db);
        return [403, { status: 'LOCKED', message: 'This licence is already in use on another phone.' }];
      }
      lic.devices.push({ ...device, activatedAt: new Date().toISOString() });
    }
    lic.lastSeenAt = new Date().toISOString();
    saveDb(db);
    return [200, verdictFor(lic)];
  },

  'POST /v1/check': async body => {
    const { licenseKey, device } = body;
    const lic = db.licenses[licenseKey];
    if (!lic) return [404, { status: 'LOCKED', message: 'Unknown licence key.' }];
    const bound = (lic.devices ?? []).some(d => d.fingerprint === device?.fingerprint);
    if (!bound) return [403, { status: 'LOCKED', message: 'This device is not activated for the licence.' }];
    if (lic.expiresAt && Date.parse(lic.expiresAt) < Date.now() && lic.status === 'ACTIVE') {
      lic.status = 'LOCKED';
      lic.message = 'Licence expired. Please renew.';
    }
    lic.lastSeenAt = new Date().toISOString();
    saveDb(db);
    return [200, verdictFor(lic)];
  },

  // ------------------------------------------------------------- admin API
  'GET /admin/licenses': async () => [200, db.licenses],

  'POST /admin/licenses': async body => {
    const key = body.licenseKey ?? `RECA-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    db.licenses[key] = {
      customer: body.customer ?? '',
      status: 'ACTIVE',
      message: null,
      maxDevices: body.maxDevices ?? 1,
      expiresAt: body.expiresAt ?? null,
      supportPhone: body.supportPhone ?? null,
      supportEmail: body.supportEmail ?? null,
      devices: [],
      createdAt: new Date().toISOString(),
    };
    saveDb(db);
    return [201, { licenseKey: key, ...db.licenses[key] }];
  },

  // body: { licenseKey, status: ACTIVE|WARNING|LOCKED, message? }
  'POST /admin/status': async body => {
    const lic = db.licenses[body.licenseKey];
    if (!lic) return [404, { message: 'Unknown licence key.' }];
    if (!['ACTIVE', 'WARNING', 'LOCKED'].includes(body.status)) return [400, { message: 'Bad status' }];
    lic.status = body.status;
    lic.message = body.message ?? null;
    saveDb(db);
    return [200, lic];
  },

  // body: { licenseKey } — frees the device slot so the client can move phones.
  'POST /admin/reset-devices': async body => {
    const lic = db.licenses[body.licenseKey];
    if (!lic) return [404, { message: 'Unknown licence key.' }];
    lic.devices = [];
    saveDb(db);
    return [200, lic];
  },
};

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const key = `${req.method} ${url.pathname}`;
    const handler = routes[key];
    if (!handler) return send(res, 404, { message: 'Not found' });
    if (url.pathname.startsWith('/admin/') && !isAdmin(req)) return send(res, 401, { message: 'Unauthorized' });
    try {
      const body = req.method === 'POST' ? await readBody(req) : {};
      const [code, out] = await handler(body);
      send(res, code, out);
    } catch (e) {
      send(res, 500, { message: e.message });
    }
  })
  .listen(PORT, () => console.log(`Licence server on :${PORT} (integrity: ${INTEGRITY_MODE})`));
