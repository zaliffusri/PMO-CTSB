/**
 * Delegated Microsoft mailbox access for Outlook / Teams meeting mail.
 * Each staff member consents for their own mailbox. Mail.Send is user-consentable
 * on this tenant; Graph calendar write is not required and is not requested.
 */
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { applyClientCredential, hasAppCredential } from './azureClientAssertion.js';
import { isTenantGuid } from './microsoftGraph.js';
import { resolveAzureAdConfig } from './microsoftSso.js';

async function getStore() {
  const mod = await import('../db/store.js');
  return mod.store;
}

export const MS_CALENDAR_EMBED_KEY = '__pmo_ms_calendar__';
export const CALENDAR_SCOPES = 'openid profile email offline_access User.Read Mail.Send';
export const CALENDAR_CONNECT_SCOPE = 'mail';

const LOCAL_TOKEN_FILE = path.join(os.homedir(), '.pmo-ctsb', 'ms-calendar-tokens.json');

function trim(v) {
  return v == null ? '' : String(v).trim();
}

function tokenKey() {
  const material = [
    process.env.MS_CALENDAR_TOKEN_KEY,
    process.env.AZURE_AD_CLIENT_ID,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    'pmo-ctsb-ms-calendar',
  ].map((v) => trim(v)).filter(Boolean).join('|');
  return crypto.createHash('sha256').update(material).digest();
}

export function encryptCalendarSecret(plain) {
  const text = trim(plain);
  if (!text) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', tokenKey(), iv);
  const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

export function decryptCalendarSecret(payload) {
  const raw = trim(payload);
  if (!raw) return '';
  const parts = raw.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return '';
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const enc = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', tokenKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function localStoreEnabled() {
  return process.env.ALLOW_LOCAL_STORE === '1';
}

function readLocalTokenFile() {
  if (!localStoreEnabled()) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(LOCAL_TOKEN_FILE, 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function writeLocalTokenFile(map) {
  if (!localStoreEnabled()) return;
  try {
    fs.mkdirSync(path.dirname(LOCAL_TOKEN_FILE), { recursive: true });
    fs.writeFileSync(LOCAL_TOKEN_FILE, JSON.stringify(map || {}, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch (e) {
    console.warn('microsoft calendar token file:', e?.message || e);
  }
}

function normalizeTokenMap(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const [userId, row] of Object.entries(src)) {
    if (!row || typeof row !== 'object') continue;
    const email = trim(row.email).toLowerCase();
    const refresh = trim(row.refresh_token);
    if (!email || !refresh) continue;
    out[String(userId)] = {
      email,
      refresh_token: refresh,
      connected_at: row.connected_at || null,
      scope: trim(row.scope) || CALENDAR_CONNECT_SCOPE,
    };
  }
  return out;
}

export async function readCalendarTokenMap() {
  let fromSettings = {};
  try {
    const settings = await (await getStore()).getSettings();
    fromSettings = normalizeTokenMap(settings?.ms_calendar_tokens);
  } catch {
    fromSettings = {};
  }
  if (Object.keys(fromSettings).length) return fromSettings;
  return normalizeTokenMap(readLocalTokenFile());
}

export async function writeCalendarTokenMap(map) {
  const next = normalizeTokenMap(map);
  const store = await getStore();
  if (typeof store.saveMicrosoftCalendarTokens === 'function') {
    await store.saveMicrosoftCalendarTokens(next);
  }
  writeLocalTokenFile(next);
  return next;
}

export async function saveUserCalendarConnection({ userId, email, refreshToken }) {
  const id = String(userId);
  const map = await readCalendarTokenMap();
  map[id] = {
    email: trim(email).toLowerCase(),
    refresh_token: encryptCalendarSecret(refreshToken),
    connected_at: new Date().toISOString(),
    scope: CALENDAR_CONNECT_SCOPE,
  };
  await writeCalendarTokenMap(map);
  return publicCalendarConnection(map[id]);
}

export async function clearUserCalendarConnection(userId) {
  const map = await readCalendarTokenMap();
  delete map[String(userId)];
  await writeCalendarTokenMap(map);
}

export function publicCalendarConnection(row) {
  if (!row?.email) return { connected: false, email: null, connected_at: null };
  return {
    connected: true,
    email: row.email,
    connected_at: row.connected_at || null,
  };
}

export async function getUserCalendarConnection(userId) {
  const map = await readCalendarTokenMap();
  return publicCalendarConnection(map[String(userId)]);
}

export async function findCalendarConnectionByEmail(email) {
  const target = trim(email).toLowerCase();
  if (!target) return null;
  const map = await readCalendarTokenMap();
  for (const [userId, row] of Object.entries(map)) {
    if (row.email === target) {
      return { userId, ...row };
    }
  }
  return null;
}

export async function listCalendarConnectionEmails() {
  const map = await readCalendarTokenMap();
  return [...new Set(Object.values(map).map((row) => trim(row.email).toLowerCase()).filter(Boolean))];
}

export async function hasAnyCalendarConnection() {
  const emails = await listCalendarConnectionEmails();
  return emails.length > 0;
}

/**
 * Prefer a connected mailbox that is not the recipient, so Graph can send a
 * real meeting invite to that person. Fall back to the recipient mailbox.
 */
export function calendarSenderEmailOrder({
  recipientEmail,
  preferredEmails = [],
  connectedEmails = [],
} = {}) {
  const recipient = trim(recipientEmail).toLowerCase();
  const connected = [...new Set((connectedEmails || []).map((email) => trim(email).toLowerCase()).filter(Boolean))];
  const connectedSet = new Set(connected);
  const ordered = [];
  const push = (email) => {
    const value = trim(email).toLowerCase();
    if (!value || !connectedSet.has(value) || ordered.includes(value)) return;
    ordered.push(value);
  };
  for (const email of preferredEmails || []) {
    if (trim(email).toLowerCase() !== recipient) push(email);
  }
  for (const email of connected) {
    if (email !== recipient) push(email);
  }
  push(recipient);
  return ordered;
}

export async function resolveDelegatedMailSender({
  recipientEmail,
  preferredEmails = [],
  fetchImpl = fetch,
} = {}) {
  const connectedEmails = await listCalendarConnectionEmails();
  const order = calendarSenderEmailOrder({ recipientEmail, preferredEmails, connectedEmails });
  for (const email of order) {
    try {
      const token = await getDelegatedCalendarAccessToken(email, { fetchImpl });
      if (token) return { token, email };
    } catch (e) {
      console.warn('microsoft calendar sender token', email, e?.message || e);
    }
  }
  return null;
}

export async function resolveDelegatedCalendarConfig() {
  const store = await getStore();
  const cfg = await resolveAzureAdConfig(() => store.getSettings());
  let settings = {};
  try {
    settings = (await store.getSettings()) || {};
  } catch {
    settings = {};
  }
  const enabled = settings.teams_calendar_sync !== false;
  const ready = Boolean(
    enabled
    && trim(cfg.clientId)
    && hasAppCredential(cfg)
    && isTenantGuid(cfg.tenantId),
  );
  return { ...cfg, enabled, ready };
}

async function refreshDelegatedToken(cfg, refreshToken, fetchImpl = fetch) {
  const body = new URLSearchParams({
    client_id: trim(cfg.clientId),
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    scope: CALENDAR_SCOPES,
  });
  applyClientCredential(body, cfg);
  const tenant = trim(cfg.tenantId) || 'common';
  const res = await fetchImpl(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const err = new Error(data.error_description || data.error || 'Microsoft calendar token refresh failed');
    err.code = 'calendar_token_failed';
    throw err;
  }
  return data;
}

export async function getDelegatedCalendarAccessToken(email, { fetchImpl = fetch } = {}) {
  const connection = await findCalendarConnectionByEmail(email);
  if (!connection) return null;
  const refresh = decryptCalendarSecret(connection.refresh_token);
  if (!refresh) return null;
  const cfg = await resolveDelegatedCalendarConfig();
  if (!cfg.ready) return null;
  const tokens = await refreshDelegatedToken(cfg, refresh, fetchImpl);
  if (tokens.refresh_token && tokens.refresh_token !== refresh) {
    const map = await readCalendarTokenMap();
    if (map[String(connection.userId)]) {
      map[String(connection.userId)] = {
        ...map[String(connection.userId)],
        refresh_token: encryptCalendarSecret(tokens.refresh_token),
      };
      await writeCalendarTokenMap(map);
    }
  }
  return tokens.access_token;
}
