import { nextId } from '../runtime/helpers.js';
import { isDbMode, dbSelect, dbInsert, dbUpdate, dbDeleteWhere } from '../runtime/query.js';

function rowsOf(getData) {
  const data = getData();
  if (!data.activity_teams_events) data.activity_teams_events = [];
  return data.activity_teams_events;
}

function mailboxKey(mailbox) {
  return String(mailbox || '').trim().toLowerCase();
}

export function createTeamsCalendarRepository(ctx) {
  const { getData, save } = ctx;

  async function listTeamsEventsByGroup(groupId) {
    const key = String(groupId || '').trim();
    if (!key) return [];
    if (!isDbMode()) {
      return rowsOf(getData).filter((r) => String(r.activity_group_id) === key);
    }
    return dbSelect('activity_teams_events', {
      filters: { activity_group_id: key },
      order: 'id',
    });
  }

  async function upsertTeamsEvent({ activity_group_id, mailbox, event_id }) {
    const groupId = String(activity_group_id || '').trim();
    const mail = mailboxKey(mailbox);
    const eventId = String(event_id || '').trim();
    if (!groupId || !mail || !eventId) return null;
    const now = new Date().toISOString();
    if (!isDbMode()) {
      const rows = rowsOf(getData);
      const existing = rows.find(
        (r) => String(r.activity_group_id) === groupId && mailboxKey(r.mailbox) === mail,
      );
      if (existing) {
        existing.event_id = eventId;
        existing.updated_at = now;
        save();
        return existing;
      }
      const saved = {
        id: nextId(rows),
        activity_group_id: groupId,
        mailbox: mail,
        event_id: eventId,
        created_at: now,
        updated_at: now,
      };
      rows.push(saved);
      save();
      return saved;
    }
    const existing = await dbSelect('activity_teams_events', {
      filters: { activity_group_id: groupId, mailbox: mail },
      maybeSingle: true,
    });
    if (existing?.id != null) {
      return dbUpdate('activity_teams_events', existing.id, { event_id: eventId, updated_at: now });
    }
    return dbInsert('activity_teams_events', {
      activity_group_id: groupId,
      mailbox: mail,
      event_id: eventId,
      created_at: now,
      updated_at: now,
    });
  }

  async function deleteTeamsEvent(groupId, mailbox) {
    const key = String(groupId || '').trim();
    const mail = mailboxKey(mailbox);
    if (!key || !mail) return false;
    if (!isDbMode()) {
      const data = getData();
      data.activity_teams_events = rowsOf(getData).filter(
        (r) => !(String(r.activity_group_id) === key && mailboxKey(r.mailbox) === mail),
      );
      save();
      return true;
    }
    await dbDeleteWhere('activity_teams_events', { activity_group_id: key, mailbox: mail });
    return true;
  }

  async function deleteTeamsEventsByGroup(groupId) {
    const key = String(groupId || '').trim();
    if (!key) return false;
    if (!isDbMode()) {
      const data = getData();
      data.activity_teams_events = rowsOf(getData).filter((r) => String(r.activity_group_id) !== key);
      save();
      return true;
    }
    await dbDeleteWhere('activity_teams_events', { activity_group_id: key });
    return true;
  }

  return {
    listTeamsEventsByGroup,
    upsertTeamsEvent,
    deleteTeamsEvent,
    deleteTeamsEventsByGroup,
  };
}
