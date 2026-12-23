/**
 * Microsoft Graph application-permission client (client credentials).
 * Used to write Outlook / Teams calendar events for PMO activities.
 */

import { applyClientCredential, hasAppCredential } from './azureClientAssertion.js';

const GRAPH_SCOPE = 'https://graph.microsoft.com/.default';
const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

let tokenCache = { key: '', token: '', exp: 0 };

function trim(v) {
  return v == null ? '' : String(v).trim();
}

export function isTenantGuid(tenantId) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trim(tenantId));
}

export function resetGraphTokenCache() {
  tokenCache = { key: '', token: '', exp: 0 };
}

function cacheKey(cfg) {
  return `${trim(cfg?.tenantId)}:${trim(cfg?.clientId)}`;
}

async function readJson(res) {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { error: { message: text.slice(0, 240) } };
  }
}

function graphErrorMessage(data, fallback) {
  return trim(data?.error?.message || data?.error_description || data?.error || fallback) || fallback;
}

export async function getGraphAppToken(cfg, { fetchImpl = fetch, force = false } = {}) {
  const tenant = trim(cfg?.tenantId);
  const clientId = trim(cfg?.clientId);
  if (!clientId || !hasAppCredential(cfg) || !isTenantGuid(tenant)) {
    const err = new Error('Microsoft Graph needs a client ID, client secret or certificate, and company tenant GUID');
    err.code = 'graph_not_configured';
    throw err;
  }
  const key = cacheKey(cfg);
  if (!force && tokenCache.key === key && tokenCache.token && tokenCache.exp > Date.now() + 30_000) {
    return tokenCache.token;
  }
  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'client_credentials',
    scope: GRAPH_SCOPE,
  });
  applyClientCredential(body, { ...cfg, tenantId: tenant, clientId });
  const res = await fetchImpl(
    `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    },
  );
  const data = await readJson(res);
  if (!res.ok || !data.access_token) {
    const err = new Error(graphErrorMessage(data, 'Microsoft Graph token request failed'));
    err.code = 'graph_token_failed';
    err.status = res.status;
    throw err;
  }
  const expiresIn = Number(data.expires_in);
  tokenCache = {
    key,
    token: data.access_token,
    exp: Date.now() + (Number.isFinite(expiresIn) ? expiresIn * 1000 : 3_000_000),
  };
  return tokenCache.token;
}

async function graphRequest(cfg, path, {
  method = 'GET',
  body,
  fetchImpl = fetch,
  timeoutMs = 8000,
  retryAuth = true,
} = {}) {
  const token = await getGraphAppToken(cfg, { fetchImpl });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${GRAPH_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: body == null ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (res.status === 401 && retryAuth) {
      resetGraphTokenCache();
      return graphRequest(cfg, path, { method, body, fetchImpl, timeoutMs, retryAuth: false });
    }
    if (res.status === 204) return { ok: true, status: 204, data: null };
    const data = await readJson(res);
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

function mailboxPath(mailbox) {
  return `/users/${encodeURIComponent(trim(mailbox).toLowerCase())}`;
}

export async function getGraphUser(cfg, mailbox, opts = {}) {
  return graphRequest(cfg, `${mailboxPath(mailbox)}?$select=id,mail,userPrincipalName,displayName`, opts);
}

export async function createGraphCalendarEvent(cfg, mailbox, event, opts = {}) {
  const path = `${mailboxPath(mailbox)}/calendar/events`;
  let result = await graphRequest(cfg, path, { ...opts, method: 'POST', body: event });
  if (!result.ok && event?.isOnlineMeeting && result.status === 400) {
    const fallback = { ...event };
    delete fallback.isOnlineMeeting;
    delete fallback.onlineMeetingProvider;
    result = await graphRequest(cfg, path, { ...opts, method: 'POST', body: fallback });
  }
  if (!result.ok) {
    const err = new Error(graphErrorMessage(result.data, `Could not create calendar event for ${mailbox}`));
    err.status = result.status;
    throw err;
  }
  return result.data;
}

export async function updateGraphCalendarEvent(cfg, mailbox, eventId, event, opts = {}) {
  const path = `${mailboxPath(mailbox)}/events/${encodeURIComponent(eventId)}`;
  let result = await graphRequest(cfg, path, { ...opts, method: 'PATCH', body: event });
  if (!result.ok && event?.isOnlineMeeting && result.status === 400) {
    const fallback = { ...event };
    delete fallback.isOnlineMeeting;
    delete fallback.onlineMeetingProvider;
    result = await graphRequest(cfg, path, { ...opts, method: 'PATCH', body: fallback });
  }
  if (result.status === 404) return null;
  if (!result.ok) {
    const err = new Error(graphErrorMessage(result.data, `Could not update calendar event for ${mailbox}`));
    err.status = result.status;
    throw err;
  }
  return result.data;
}

function odataString(value) {
  return `'${String(value || '').replace(/'/g, "''")}'`;
}

export async function findGraphCalendarEventsByIcalUid(cfg, mailbox, icalUid, opts = {}) {
  const uid = trim(icalUid);
  if (!uid) return [];
  const filter = encodeURIComponent(`iCalUId eq ${odataString(uid)}`);
  const path = `${mailboxPath(mailbox)}/events?$select=id,iCalUId,subject,start,end&$filter=${filter}&$top=20`;
  const result = await graphRequest(cfg, path, opts);
  if (!result.ok) {
    const err = new Error(graphErrorMessage(result.data, `Could not look up calendar event for ${mailbox}`));
    err.status = result.status;
    throw err;
  }
  return Array.isArray(result.data?.value) ? result.data.value : [];
}

export async function findGraphCalendarEventsInWindow(cfg, mailbox, startIso, endIso, opts = {}) {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return [];
  const padMs = 60 * 60 * 1000;
  const from = new Date(start.getTime() - padMs).toISOString();
  const to = new Date(end.getTime() + padMs).toISOString();
  const path = `${mailboxPath(mailbox)}/calendar/calendarView?startDateTime=${encodeURIComponent(from)}&endDateTime=${encodeURIComponent(to)}&$select=id,iCalUId,subject,start,end&$top=50`;
  const result = await graphRequest(cfg, path, opts);
  if (!result.ok) {
    const err = new Error(graphErrorMessage(result.data, `Could not read calendar window for ${mailbox}`));
    err.status = result.status;
    throw err;
  }
  return Array.isArray(result.data?.value) ? result.data.value : [];
}

export async function deleteGraphCalendarEvent(cfg, mailbox, eventId, opts = {}) {
  const path = `${mailboxPath(mailbox)}/events/${encodeURIComponent(eventId)}`;
  const result = await graphRequest(cfg, path, { ...opts, method: 'DELETE' });
  if (result.status === 404) return true;
  if (!result.ok) {
    const err = new Error(graphErrorMessage(result.data, `Could not delete calendar event for ${mailbox}`));
    err.status = result.status;
    throw err;
  }
  return true;
}

async function graphDelegatedRequest(accessToken, path, {
  method = 'GET',
  body,
  fetchImpl = fetch,
  timeoutMs = 8000,
} = {}) {
  const token = trim(accessToken);
  if (!token) {
    const err = new Error('Microsoft calendar is not connected');
    err.code = 'calendar_not_connected';
    throw err;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${GRAPH_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: body == null ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (res.status === 204) return { ok: true, status: 204, data: null };
    const data = await readJson(res);
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function createDelegatedCalendarEvent(accessToken, event, opts = {}) {
  let result = await graphDelegatedRequest(accessToken, '/me/events', { ...opts, method: 'POST', body: event });
  if (!result.ok && event?.isOnlineMeeting && result.status === 400) {
    const fallback = { ...event };
    delete fallback.isOnlineMeeting;
    delete fallback.onlineMeetingProvider;
    result = await graphDelegatedRequest(accessToken, '/me/events', { ...opts, method: 'POST', body: fallback });
  }
  if (!result.ok) {
    const err = new Error(graphErrorMessage(result.data, 'Could not create Outlook / Teams calendar event'));
    err.status = result.status;
    throw err;
  }
  return result.data;
}

export async function updateDelegatedCalendarEvent(accessToken, eventId, event, opts = {}) {
  const path = `/me/events/${encodeURIComponent(eventId)}`;
  let result = await graphDelegatedRequest(accessToken, path, { ...opts, method: 'PATCH', body: event });
  if (!result.ok && event?.isOnlineMeeting && result.status === 400) {
    const fallback = { ...event };
    delete fallback.isOnlineMeeting;
    delete fallback.onlineMeetingProvider;
    result = await graphDelegatedRequest(accessToken, path, { ...opts, method: 'PATCH', body: fallback });
  }
  if (result.status === 404) return null;
  if (!result.ok) {
    const err = new Error(graphErrorMessage(result.data, 'Could not update Outlook / Teams calendar event'));
    err.status = result.status;
    throw err;
  }
  return result.data;
}

export async function findDelegatedCalendarEventsByIcalUid(accessToken, icalUid, opts = {}) {
  const uid = trim(icalUid);
  if (!uid) return [];
  const filter = encodeURIComponent(`iCalUId eq ${odataString(uid)}`);
  const result = await graphDelegatedRequest(
    accessToken,
    `/me/events?$select=id,iCalUId,subject,start,end&$filter=${filter}&$top=20`,
    opts,
  );
  if (!result.ok) {
    const err = new Error(graphErrorMessage(result.data, 'Could not look up Outlook / Teams calendar event'));
    err.status = result.status;
    throw err;
  }
  return Array.isArray(result.data?.value) ? result.data.value : [];
}

export async function findDelegatedCalendarEventsInWindow(accessToken, startIso, endIso, opts = {}) {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return [];
  const padMs = 60 * 60 * 1000;
  const from = new Date(start.getTime() - padMs).toISOString();
  const to = new Date(end.getTime() + padMs).toISOString();
  const result = await graphDelegatedRequest(
    accessToken,
    `/me/calendar/calendarView?startDateTime=${encodeURIComponent(from)}&endDateTime=${encodeURIComponent(to)}&$select=id,iCalUId,subject,start,end&$top=50`,
    opts,
  );
  if (!result.ok) {
    const err = new Error(graphErrorMessage(result.data, 'Could not read Outlook / Teams calendar'));
    err.status = result.status;
    throw err;
  }
  return Array.isArray(result.data?.value) ? result.data.value : [];
}

export async function sendDelegatedMimeMail(accessToken, mime, {
  fetchImpl = fetch,
  timeoutMs = 15000,
} = {}) {
  const token = trim(accessToken);
  const raw = String(mime || '');
  if (!token) {
    const err = new Error('Microsoft mailbox is not connected');
    err.code = 'calendar_not_connected';
    throw err;
  }
  if (!raw.trim()) {
    const err = new Error('Meeting mail is empty');
    err.code = 'empty_mime';
    throw err;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${GRAPH_BASE}/me/sendMail`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'text/plain',
      },
      body: Buffer.from(raw, 'utf8').toString('base64'),
      // Graph MIME sendMail expects standard base64, not base64url.
      signal: ctrl.signal,
    });
    if (res.status === 202 || res.status === 200) return true;
    const data = await readJson(res);
    const err = new Error(graphErrorMessage(data, 'Could not send Outlook / Teams meeting mail'));
    err.status = res.status;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function deleteDelegatedCalendarEvent(accessToken, eventId, opts = {}) {
  const result = await graphDelegatedRequest(
    accessToken,
    `/me/events/${encodeURIComponent(eventId)}`,
    { ...opts, method: 'DELETE' },
  );
  if (result.status === 404) return true;
  if (!result.ok) {
    const err = new Error(graphErrorMessage(result.data, 'Could not delete Outlook / Teams calendar event'));
    err.status = result.status;
    throw err;
  }
  return true;
}

export async function testGraphCalendarAccess(cfg, { mailbox, fetchImpl = fetch } = {}) {
  await getGraphAppToken(cfg, { fetchImpl, force: true });
  const target = trim(mailbox).toLowerCase();
  if (!target) {
    return { ok: true, token: true, mailbox: null };
  }
  const user = await getGraphUser(cfg, target, { fetchImpl });
  if (!user.ok) {
    const err = new Error(graphErrorMessage(user.data, `Mailbox ${target} was not found in this tenant`));
    err.status = user.status;
    throw err;
  }
  const cal = await graphRequest(cfg, `${mailboxPath(target)}/calendar?$select=id,name`, { fetchImpl });
  if (!cal.ok) {
    const err = new Error(graphErrorMessage(cal.data, `Could not read calendar for ${target}. Grant Calendars.ReadWrite application permission and admin consent.`));
    err.status = cal.status;
    throw err;
  }
  return {
    ok: true,
    token: true,
    mailbox: target,
    display_name: user.data?.displayName || null,
  };
}
