import {
  DEFAULT_HELPDESK_HOLIDAYS,
  isValidHolidayDate,
  normalizeHolidayDetails,
  normalizeHolidayList,
} from './malaysiaHolidays.js';
import { DEFAULT_C360_URL, normalizeC360BaseUrl } from './c360.js';
import {
  addWorkingHours,
  addWorkingMinutes,
  formatWorkingDuration,
  workingMinutesBetween,
  WORK_DAY_MINUTES,
} from './workingHours.js';

export const DEFAULT_SLA_WORKING_HOURS = 48;

const DEFAULT_LEVEL_HOURS = {
  critical: DEFAULT_SLA_WORKING_HOURS,
  high: DEFAULT_SLA_WORKING_HOURS,
  medium: DEFAULT_SLA_WORKING_HOURS,
  low: DEFAULT_SLA_WORKING_HOURS,
};

export const SLA_LEVELS = ['critical', 'high', 'medium', 'low'];
export const CHANGE_REQUEST_SLA_MODES = [
  { id: 'standard', label: 'Same as other tickets' },
  { id: 'custom', label: 'Separate working-hour limit' },
  { id: 'exempt', label: 'No SLA clock' },
];
const MAX_SLA_HOURS = 2000;

function positiveHours(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_SLA_HOURS) : fallback;
}

function levelMap(raw, fallback) {
  const out = {};
  for (const level of SLA_LEVELS) out[level] = positiveHours(raw?.[level], fallback);
  return out;
}

export function defaultHelpdeskSlaPolicy() {
  const holidays = [...DEFAULT_HELPDESK_HOLIDAYS];
  return {
    default_hours: DEFAULT_SLA_WORKING_HOURS,
    by_priority: { ...DEFAULT_LEVEL_HOURS },
    change_request: { mode: 'standard', hours: DEFAULT_SLA_WORKING_HOURS },
    holidays,
    holiday_details: normalizeHolidayDetails(holidays),
    alerts: { enabled: true, warning_hours: 8, email: true },
    leader_user_ids: [],
    csat: { auto_send: false },
    c360_url: DEFAULT_C360_URL,
  };
}

export function resolveHelpdeskSlaPolicy(settings = {}) {
  const raw = settings?.helpdesk_sla && typeof settings.helpdesk_sla === 'object'
    ? settings.helpdesk_sla
    : {};
  const defaultHours = positiveHours(raw.default_hours, DEFAULT_SLA_WORKING_HOURS);
  const holidays = normalizeHolidayList(raw.holidays || settings?.helpdesk_holidays || DEFAULT_HELPDESK_HOLIDAYS);
  const cr = raw.change_request || {};
  const alerts = raw.alerts || {};
  return {
    default_hours: defaultHours,
    by_priority: levelMap(raw.by_priority, defaultHours),
    change_request: {
      mode: CHANGE_REQUEST_SLA_MODES.some((m) => m.id === cr.mode) ? cr.mode : 'standard',
      hours: positiveHours(cr.hours, defaultHours),
    },
    holidays,
    holiday_details: normalizeHolidayDetails(holidays, raw.holiday_details),
    alerts: {
      enabled: alerts.enabled !== false,
      warning_hours: positiveHours(alerts.warning_hours, 8),
      email: alerts.email !== false,
    },
    leader_user_ids: [...new Set((Array.isArray(raw.leader_user_ids) ? raw.leader_user_ids : [])
      .map(Number).filter((id) => Number.isInteger(id) && id > 0))],
    csat: { auto_send: raw.csat?.auto_send === true },
    // An empty address is kept: it hides the C360 link.
    c360_url: raw.c360_url == null ? DEFAULT_C360_URL : normalizeC360BaseUrl(raw.c360_url),
  };
}

export function validateHelpdeskSlaPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'helpdesk_sla must be an object' };
  }
  const hours = [
    body.default_hours,
    ...SLA_LEVELS.map((l) => body.by_priority?.[l]),
    body.change_request?.hours,
    body.alerts?.warning_hours,
  ];
  if (hours.some((h) => h !== undefined && !(Number(h) > 0 && Number(h) <= MAX_SLA_HOURS))) {
    return { ok: false, error: `SLA hours must be between 1 and ${MAX_SLA_HOURS}` };
  }
  if (String(body.c360_url ?? '').trim() && !normalizeC360BaseUrl(body.c360_url)) {
    return { ok: false, error: 'Enter a valid C360 address, for example https://helpdesk.example.com' };
  }
  if (body.holidays !== undefined) {
    if (!Array.isArray(body.holidays) || body.holidays.length > 1000) {
      return { ok: false, error: 'holidays must be a list of dates' };
    }
    const bad = body.holidays.find((d) => !isValidHolidayDate(d));
    if (bad !== undefined) return { ok: false, error: `Invalid holiday date: ${bad}` };
  }
  return { ok: true, policy: resolveHelpdeskSlaPolicy({ helpdesk_sla: body }) };
}

export function isChangeRequestIssue(issue) {
  if (!issue) return false;
  if (issue.category) return issue.category === 'change_request';
  return issue.incident_type === 'change_request';
}

function hoursForLevel(map, level, fallback) {
  const key = String(level || 'medium').toLowerCase();
  const n = Number(map?.[key]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** SLA hours follow the ticket priority. */
export function slaHoursForClassification(issue = {}, policy = defaultHelpdeskSlaPolicy()) {
  const fallback = Number(policy.default_hours) > 0 ? Number(policy.default_hours) : DEFAULT_SLA_WORKING_HOURS;
  if (isChangeRequestIssue(issue)) {
    const cr = policy.change_request || {};
    if (cr.mode === 'exempt') return 0;
    if (cr.mode === 'custom') return positiveHours(cr.hours, fallback);
  }
  return hoursForLevel(policy.by_priority, issue.priority, fallback);
}

/** @deprecated Use slaHoursForClassification. Kept for older callers. */
export function slaHoursForPriority(priority, policy) {
  return slaHoursForClassification({ priority }, policy);
}

export function slaStartAt(issue) {
  return issue?.submitted_at || issue?.created_at || null;
}

export function slaStopAt(issue, now = Date.now()) {
  if (String(issue?.status || '').toLowerCase() === 'closed') {
    return issue.closed_at || issue.resolved_at || issue.updated_at || new Date(now).toISOString();
  }
  return new Date(now).toISOString();
}

/** The clock stops while the client has the ticket, and once the work is Selesai or Ditutup. */
export const SLA_PAUSED_STATUSES = new Set(['waiting_agency', 'resolved', 'closed']);

function lastStatusEventAt(issue) {
  const log = Array.isArray(issue?.activity_log) ? issue.activity_log : [];
  return [...log].reverse().find((row) => row?.type === 'status')?.at || null;
}

/** Recorded pauses, one row per stopped status. Fills in changes made before pauses were recorded. */
export function slaPauseLog(issue) {
  const status = String(issue?.status || '').toLowerCase();
  const log = (Array.isArray(issue?.sla_pause_log) ? issue.sla_pause_log : [])
    .filter((row) => row?.started_at)
    .map((row) => ({ ...row }));
  const last = log[log.length - 1];
  if (last && !last.ended_at && !SLA_PAUSED_STATUSES.has(status)) {
    last.ended_at = issue.updated_at || last.started_at;
  }
  if (!last || last.ended_at) {
    let since = null;
    if (status === 'waiting_agency') since = lastStatusEventAt(issue) || issue.updated_at;
    if (status === 'resolved') since = issue.resolved_at || issue.updated_at;
    if (since) log.push({ status, started_at: since, ended_at: null });
  }
  return log;
}

function pausesUntil(issue, until) {
  const startMs = Date.parse(slaStartAt(issue));
  const endMs = Date.parse(until);
  return slaPauseLog(issue)
    .map((row) => ({
      status: row.status,
      from: Math.max(Date.parse(row.started_at), startMs),
      to: Math.min(row.ended_at ? Date.parse(row.ended_at) : endMs, endMs),
    }))
    .filter((row) => row.to > row.from);
}

/** Working minutes within a period while the clock was stopped. */
export function slaPausedMinutes(issue, from, to, holidays, status = null) {
  const fromMs = Date.parse(from);
  return pausesUntil(issue, to)
    .filter((row) => !status || row.status === status)
    .reduce((sum, row) => sum + workingMinutesBetween(Math.max(row.from, fromMs), row.to, holidays), 0);
}

/**
 * Deadline moved forward by the time the clock was stopped.
 * A pause that begins after the deadline changes nothing: the ticket was already late.
 */
export function computeSlaDueAt(issue, slaHours, holidays, until = new Date().toISOString()) {
  let due = addWorkingHours(slaStartAt(issue), slaHours, holidays);
  for (const pause of pausesUntil(issue, until)) {
    if (!due || pause.from >= Date.parse(due)) break;
    const minutes = workingMinutesBetween(pause.from, pause.to, holidays);
    if (minutes > 0) due = addWorkingMinutes(due, minutes, holidays);
  }
  return due;
}

/** Closed tickets keep their recorded SLA; running tickets follow the current policy. */
export function slaState(issue, now = Date.now(), policy = defaultHelpdeskSlaPolicy()) {
  const startAt = slaStartAt(issue);
  const closed = String(issue?.status || '').toLowerCase() === 'closed';
  const frozen = closed && issue?.sla_clock === 'working_v1' && Number(issue?.sla_hours) > 0;
  const exempt = closed && issue?.sla_clock === 'exempt';
  const hours = exempt ? 0 : frozen ? Number(issue.sla_hours) : slaHoursForClassification(issue, policy);
  const stopAt = slaStopAt(issue, now);
  const status = String(issue?.status || '').toLowerCase();
  const paused = !closed && SLA_PAUSED_STATUSES.has(status);
  const usedMinutes = startAt
    ? Math.max(0, workingMinutesBetween(startAt, stopAt, policy.holidays)
      - slaPausedMinutes(issue, startAt, stopAt, policy.holidays))
    : 0;

  if (hours === 0) {
    return {
      sla_hours: 0,
      sla_due_at: null,
      sla_breached: false,
      sla_closed_breached: false,
      sla_exempt: true,
      sla_paused: paused,
      sla_label: 'No SLA (change request)',
      sla_used_label: formatWorkingDuration(usedMinutes),
      sla_remaining_minutes: 0,
      sla_overdue_minutes: 0,
      sla_used_minutes: usedMinutes,
      sla_clock: 'exempt',
    };
  }

  const dueAt = frozen && issue?.sla_due_at
    ? issue.sla_due_at
    : startAt ? computeSlaDueAt(issue, hours, policy.holidays, stopAt) : null;
  const remainingMinutes = dueAt ? workingMinutesBetween(stopAt, dueAt, policy.holidays) : 0;
  const overdueMinutes = dueAt
    ? Math.max(0, workingMinutesBetween(dueAt, stopAt, policy.holidays)
      - slaPausedMinutes(issue, dueAt, stopAt, policy.holidays))
    : 0;
  const breached = Boolean(dueAt) && overdueMinutes > 0;

  let sla_label = '—';
  if (!startAt || !dueAt) sla_label = '—';
  else if (closed && breached) sla_label = `Closed · breached ${formatWorkingDuration(overdueMinutes)}`;
  else if (closed) sla_label = `Closed · ${formatWorkingDuration(usedMinutes)} used`;
  else if (status === 'resolved') {
    sla_label = breached
      ? `Selesai · breached ${formatWorkingDuration(overdueMinutes)}`
      : `Selesai · ${formatWorkingDuration(usedMinutes)} used`;
  } else if (paused) {
    sla_label = breached
      ? `Paused · breached ${formatWorkingDuration(overdueMinutes)}`
      : `Paused · ${formatWorkingDuration(remainingMinutes)} left`;
  } else if (breached) sla_label = `Breached · ${formatWorkingDuration(overdueMinutes)} over`;
  else sla_label = `${formatWorkingDuration(remainingMinutes)} left`;

  return {
    sla_hours: hours,
    sla_due_at: dueAt,
    sla_breached: !closed && breached,
    sla_closed_breached: closed && breached,
    sla_exempt: false,
    sla_paused: paused,
    sla_label,
    sla_used_label: formatWorkingDuration(usedMinutes),
    sla_remaining_minutes: closed ? 0 : remainingMinutes,
    sla_overdue_minutes: overdueMinutes,
    sla_used_minutes: usedMinutes,
    sla_clock: 'working_v1',
  };
}

/** Next SLA alert to raise for a ticket, or null. */
export function slaAlertFor(issue, state, policy) {
  if (!issue || issue.status === 'closed' || state.sla_exempt || state.sla_paused || !state.sla_due_at) return null;
  const previous = issue.sla_alert_state || null;
  if (state.sla_breached) {
    if (previous === 'breached') return null;
    // Skip long-overdue history so enabling alerts does not flood inboxes.
    return state.sla_overdue_minutes <= WORK_DAY_MINUTES ? 'breached' : null;
  }
  const threshold = Math.min(Number(policy.alerts?.warning_hours || 8), Number(state.sla_hours) / 2) * 60;
  if (state.sla_remaining_minutes <= threshold && !previous) return 'warning';
  return null;
}
