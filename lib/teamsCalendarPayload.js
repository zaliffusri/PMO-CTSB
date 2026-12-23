/**
 * Graph event payload helpers for PMO → Outlook / Teams calendar sync.
 * Kept free of store imports so unit tests can run without Supabase.
 */
import { interpretActivitySchedule, zonedDateTimeParts } from './activityDailyWindows.js';

const TZ = 'Asia/Kuala_Lumpur';

function trim(v) {
  return v == null ? '' : String(v).trim();
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function graphDateTime(iso) {
  const p = zonedDateTimeParts(iso, TZ);
  if (!p) return '';
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`;
}

function graphDate(iso) {
  const p = zonedDateTimeParts(iso, TZ);
  if (!p) return '';
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

export function activityGroupKey(row, fallbackId = null) {
  const group = trim(row?.activity_group_id);
  if (group) return group;
  const id = row?.id ?? fallbackId;
  return id != null ? `activity-${id}` : '';
}

export function publicTeamsCalendarStatus(cfg) {
  return {
    teams_calendar_sync: cfg?.enabled !== false,
    teams_calendar_ready: Boolean(cfg?.ready),
    teams_calendar_reason: cfg?.reason || null,
  };
}

export function buildGraphEventPayload(activity = {}, { forUpdate = false } = {}) {
  const schedule = interpretActivitySchedule(activity.start_at, activity.end_at, TZ);
  const startIso = schedule.firstStartIso || activity.start_at;
  const endIso = schedule.mode === 'daily' ? schedule.firstEndIso : (schedule.lastEndIso || activity.end_at);
  const typeLabel = trim(activity.type) || 'activity';
  const project = trim(activity.projectName);
  const lines = [
    `<p><strong>${escapeHtml(activity.title || 'PMO activity')}</strong></p>`,
    `<p>Type: ${escapeHtml(typeLabel)}</p>`,
  ];
  if (project) lines.push(`<p>Project: ${escapeHtml(project)}</p>`);
  if (trim(activity.location)) lines.push(`<p>Location: ${escapeHtml(activity.location)}</p>`);
  if (trim(activity.description)) lines.push(`<p>${escapeHtml(activity.description)}</p>`);
  lines.push('<p>Created from C360 PMO calendar.</p>');

  const payload = {
    subject: trim(activity.title) || 'PMO activity',
    body: { contentType: 'HTML', content: lines.join('') },
    start: { dateTime: graphDateTime(startIso), timeZone: TZ },
    end: { dateTime: graphDateTime(endIso), timeZone: TZ },
    location: { displayName: trim(activity.location) },
    isReminderOn: true,
    reminderMinutesBeforeStart: 15,
  };

  if (schedule.mode === 'daily' && schedule.dayCount > 1) {
    payload.recurrence = {
      pattern: { type: 'daily', interval: 1 },
      range: {
        type: 'endDate',
        startDate: graphDate(schedule.firstStartIso),
        endDate: graphDate(schedule.lastStartIso),
      },
    };
  } else if (forUpdate) {
    payload.recurrence = null;
  }

  if (String(activity.type || '') === 'meeting') {
    payload.isOnlineMeeting = true;
    payload.onlineMeetingProvider = 'teamsForBusiness';
  } else if (forUpdate) {
    payload.isOnlineMeeting = false;
  }
  return payload;
}
