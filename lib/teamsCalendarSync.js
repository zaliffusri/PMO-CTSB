/**
 * Mirror PMO calendar create / edit / cancel onto Outlook and Microsoft Teams calendars.
 */
import { store } from '../db/store.js';
import { resolveAzureAdConfig } from './microsoftSso.js';
import { userIdFromActivityPersonId } from './activityNotify.js';
import {
  createDelegatedCalendarEvent,
  createGraphCalendarEvent,
  deleteDelegatedCalendarEvent,
  deleteGraphCalendarEvent,
  findDelegatedCalendarEventsByIcalUid,
  findDelegatedCalendarEventsInWindow,
  findGraphCalendarEventsByIcalUid,
  findGraphCalendarEventsInWindow,
  isTenantGuid,
  testGraphCalendarAccess,
  updateDelegatedCalendarEvent,
  updateGraphCalendarEvent,
} from './microsoftGraph.js';
import { findCalendarConnectionByEmail, getDelegatedCalendarAccessToken } from './microsoftCalendarAuth.js';
import { activityIcsUid } from './calendarInvite.js';
import { hasAppCredential } from './azureClientAssertion.js';
import {
  activityGroupKey,
  buildGraphEventPayload,
  publicTeamsCalendarStatus,
} from './teamsCalendarPayload.js';

export { activityGroupKey, buildGraphEventPayload, publicTeamsCalendarStatus };

function trim(v) {
  return v == null ? '' : String(v).trim();
}

export async function resolveTeamsCalendarConfig() {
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
  let reason = null;
  if (!enabled) reason = 'disabled';
  else if (!trim(cfg.clientId) || !hasAppCredential(cfg)) reason = 'missing_credentials';
  else if (!isTenantGuid(cfg.tenantId)) reason = 'tenant_guid_required';
  return { ...cfg, enabled, ready, reason };
}

export async function resolveAssigneeMailboxes(personIds) {
  const out = [];
  const seen = new Set();
  const [people, users] = await Promise.all([store.listPeople(), store.listUsers()]);
  for (const pid of [...new Set((personIds || []).filter((x) => x != null))]) {
    const uid = await userIdFromActivityPersonId(pid, { people, users });
    const assignee = uid != null ? users.find((u) => Number(u.id) === Number(uid)) : null;
    const person = people.find((p) => Number(p.id) === Number(pid));
    const email = String(assignee?.email || person?.email || '').trim().toLowerCase();
    if (!email || !email.includes('@') || seen.has(email)) continue;
    seen.add(email);
    out.push({ email, name: assignee?.name || person?.name || email.split('@')[0] });
  }
  return out;
}

function mappingMissing(error) {
  return /activity_teams_events|schema cache|Could not find|does not exist|PGRST204|PGRST205/i.test(
    String(error?.message || error || ''),
  );
}

async function loadMappings(groupId) {
  if (typeof store.listTeamsEventsByGroup !== 'function') return [];
  try {
    return await store.listTeamsEventsByGroup(groupId);
  } catch (e) {
    if (mappingMissing(e)) {
      const err = new Error('activity_teams_events table is missing — run supabase/migrations/20261222140000_activity_teams_events.sql');
      err.code = 'mapping_unavailable';
      throw err;
    }
    throw e;
  }
}

async function saveMapping(groupId, mailbox, eventId) {
  if (typeof store.upsertTeamsEvent !== 'function') return;
  await store.upsertTeamsEvent({ activity_group_id: groupId, mailbox, event_id: eventId });
}

async function dropMapping(groupId, mailbox) {
  if (typeof store.deleteTeamsEvent !== 'function') return;
  await store.deleteTeamsEvent(groupId, mailbox);
}

function skipped(reason) {
  return {
    skipped: true,
    reason,
    attempted: 0,
    synced: 0,
    failed: 0,
    recipients: [],
  };
}

/**
 * @param {'create'|'update'|'delete'} action
 */
export async function syncActivityTeamsCalendar({
  action = 'create',
  groupId,
  rows = [],
  projectName = null,
  fetchImpl = fetch,
} = {}) {
  const key = trim(groupId) || activityGroupKey(rows[0]);
  if (!key) return skipped('missing_group');

  const cfg = await resolveTeamsCalendarConfig();
  if (!cfg.enabled) return skipped('disabled');
  if (!cfg.ready) return skipped(cfg.reason || 'not_configured');

  let mappings = [];
  try {
    mappings = await loadMappings(key);
  } catch (e) {
    if (e.code === 'mapping_unavailable') {
      console.warn('teams calendar:', e.message);
      mappings = [];
    } else {
      throw e;
    }
  }

  const seed = rows[0] || {};
  const personIds = [...new Set(rows.map((r) => r.person_id).filter((x) => x != null))];
  const mailboxes = await resolveAssigneeMailboxes(personIds);
  const wanted = new Set(mailboxes.map((m) => m.email));
  const byMailbox = new Map(mappings.map((m) => [trim(m.mailbox).toLowerCase(), m]));
  const payloadBase = {
    title: seed.title,
    type: seed.type,
    location: seed.location,
    description: seed.description,
    start_at: seed.start_at,
    end_at: seed.end_at,
    projectName,
  };

  const result = {
    skipped: false,
    action,
    attempted: 0,
    synced: 0,
    failed: 0,
    recipients: [],
  };

  const targets = action === 'delete'
    ? [
      ...mailboxes.map((m) => ({ email: m.email, mapping: byMailbox.get(m.email) || null })),
      ...mappings
        .filter((m) => !wanted.has(trim(m.mailbox).toLowerCase()))
        .map((m) => ({ email: trim(m.mailbox).toLowerCase(), mapping: m })),
    ]
    : [
      ...mailboxes.map((m) => ({ email: m.email, mapping: byMailbox.get(m.email) || null })),
      ...mappings
        .filter((m) => !wanted.has(trim(m.mailbox).toLowerCase()))
        .map((m) => ({ email: trim(m.mailbox).toLowerCase(), mapping: m, remove: true })),
    ];

  const icalUid = activityIcsUid(key);
  const canceledTitle = seed.title
    ? (String(seed.title).toLowerCase().startsWith('canceled:') ? String(seed.title) : `Canceled: ${seed.title}`)
    : '';

  async function collectEventIds(mailbox, mapping, delegatedToken) {
    const ids = new Set();
    if (mapping?.event_id) ids.add(String(mapping.event_id));
    const byUid = delegatedToken
      ? await findDelegatedCalendarEventsByIcalUid(delegatedToken, icalUid, { fetchImpl })
      : await findGraphCalendarEventsByIcalUid(cfg, mailbox, icalUid, { fetchImpl });
    for (const ev of byUid) {
      if (ev?.id) ids.add(String(ev.id));
    }
    if (!ids.size && seed.start_at && seed.end_at) {
      const windowEvents = delegatedToken
        ? await findDelegatedCalendarEventsInWindow(delegatedToken, seed.start_at, seed.end_at, { fetchImpl })
        : await findGraphCalendarEventsInWindow(
          cfg,
          mailbox,
          seed.start_at,
          seed.end_at,
          { fetchImpl },
        );
      const title = trim(seed.title);
      for (const ev of windowEvents) {
        const subject = trim(ev?.subject);
        if (ev?.id && (subject === title || subject === canceledTitle)) {
          ids.add(String(ev.id));
        }
      }
    }
    return [...ids];
  }

  for (const target of targets) {
    const mailbox = target.email;
    if (!mailbox) continue;
    result.attempted += 1;
    try {
      let delegatedToken = null;
      try {
        const connection = await findCalendarConnectionByEmail(mailbox);
        // Mail.Send connections send meeting mail; they cannot write /me/events.
        if (connection && connection.scope !== 'mail') {
          delegatedToken = await getDelegatedCalendarAccessToken(mailbox, { fetchImpl });
        }
      } catch (tokenErr) {
        console.warn('teams calendar delegated token', mailbox, tokenErr?.message || tokenErr);
      }

      if (action === 'delete' || target.remove) {
        const eventIds = await collectEventIds(mailbox, target.mapping, delegatedToken);
        for (const eventId of eventIds) {
          if (delegatedToken) await deleteDelegatedCalendarEvent(delegatedToken, eventId, { fetchImpl });
          else await deleteGraphCalendarEvent(cfg, mailbox, eventId, { fetchImpl });
        }
        await dropMapping(key, mailbox);
        if (eventIds.length) result.synced += 1;
        result.recipients.push({
          email: mailbox,
          status: eventIds.length ? 'deleted' : 'not_found',
        });
        continue;
      }

      const existingId = target.mapping?.event_id;
      if (existingId && action !== 'create') {
        const payload = buildGraphEventPayload(payloadBase, { forUpdate: true });
        const updated = delegatedToken
          ? await updateDelegatedCalendarEvent(delegatedToken, existingId, payload, { fetchImpl })
          : await updateGraphCalendarEvent(cfg, mailbox, existingId, payload, { fetchImpl });
        if (updated?.id) {
          await saveMapping(key, mailbox, updated.id);
          result.synced += 1;
          result.recipients.push({ email: mailbox, status: 'updated' });
          continue;
        }
      }

      const createdPayload = {
        ...buildGraphEventPayload(payloadBase),
        transactionId: `${key}:${mailbox}`.slice(0, 256),
      };
      const created = delegatedToken
        ? await createDelegatedCalendarEvent(delegatedToken, createdPayload, { fetchImpl })
        : await createGraphCalendarEvent(cfg, mailbox, createdPayload, { fetchImpl });
      if (!created?.id) throw new Error('Graph did not return an event id');
      await saveMapping(key, mailbox, created.id);
      result.synced += 1;
      result.recipients.push({ email: mailbox, status: existingId ? 'recreated' : 'created' });
    } catch (e) {
      const reason = e?.message || String(e);
      if (/access is denied|insufficient privileges/i.test(reason)) {
        result.recipients.push({ email: mailbox, status: 'ics_fallback', reason });
        console.warn('teams calendar app access unavailable, using email invite', mailbox);
        continue;
      }
      result.failed += 1;
      result.recipients.push({ email: mailbox, status: 'failed', reason });
      console.warn('teams calendar sync failed', mailbox, reason);
    }
  }

  if (action === 'delete' && typeof store.deleteTeamsEventsByGroup === 'function') {
    try {
      await store.deleteTeamsEventsByGroup(key);
    } catch (e) {
      console.warn('teams calendar mapping cleanup:', e?.message || e);
    }
  }

  return result;
}

export async function syncActivityTeamsCalendarSafe(opts = {}, { timeoutMs = 8000 } = {}) {
  const fallback = {
    skipped: false,
    timed_out: true,
    attempted: 0,
    synced: 0,
    failed: 0,
    recipients: [],
    error: 'Teams calendar sync timed out — PMO calendar was still saved',
  };
  try {
    return await Promise.race([
      syncActivityTeamsCalendar(opts),
      new Promise((resolve) => setTimeout(() => resolve(fallback), timeoutMs)),
    ]);
  } catch (e) {
    console.error('teams calendar sync:', e?.message || e);
    return {
      skipped: false,
      attempted: 0,
      synced: 0,
      failed: 1,
      recipients: [],
      error: e?.message || String(e),
    };
  }
}

export async function testTeamsCalendarConnection({ mailbox, fetchImpl = fetch } = {}) {
  const cfg = await resolveTeamsCalendarConfig();
  if (!cfg.enabled) {
    const err = new Error('Teams calendar sync is turned off in Settings → Microsoft');
    err.code = 'disabled';
    throw err;
  }
  if (!trim(cfg.clientId) || !hasAppCredential(cfg)) {
    const err = new Error('Save the Azure client ID and a client secret or certificate first');
    err.code = 'missing_credentials';
    throw err;
  }
  if (!isTenantGuid(cfg.tenantId)) {
    const err = new Error('Teams calendar sync needs your company tenant GUID, not "common"');
    err.code = 'tenant_guid_required';
    throw err;
  }
  return testGraphCalendarAccess(cfg, { mailbox, fetchImpl });
}
