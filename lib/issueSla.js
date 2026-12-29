import { ISSUE_PRIORITY_SET } from './issueConstants.js';
import {
  computeSlaDueAt,
  resolveHelpdeskSlaPolicy,
  slaHoursForClassification,
  slaPauseLog,
  slaPausedMinutes,
  SLA_PAUSED_STATUSES,
  slaStartAt,
  slaStopAt,
} from './sla.js';
import { formatWorkingDuration, workingMinutesBetween } from './workingHours.js';

export const ISSUE_SEVERITY_SET = ISSUE_PRIORITY_SET;

export function normalizeSeverity(value, fallback = 'medium') {
  const v = String(value || '').toLowerCase();
  return ISSUE_SEVERITY_SET.has(v) ? v : fallback;
}

/**
 * When the client sent the ticket, typed in while C360 is not connected.
 * The SLA clock starts here. Blank gives a null value, meaning "now" for a new ticket.
 */
export function parseSubmittedAt(value, now = Date.now()) {
  if (value == null || String(value).trim() === '') return { value: null };
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return { error: 'Enter a valid date and time for when the client sent the ticket' };
  if (ms > now + 60_000) return { error: 'The time the client sent the ticket cannot be in the future' };
  if (ms < now - 2 * 365 * 86_400_000) return { error: 'Check the year for when the client sent the ticket' };
  return { value: new Date(ms).toISOString() };
}

export function seedAssignmentLog(issue) {
  if (Array.isArray(issue?.assignment_log) && issue.assignment_log.length) {
    return issue.assignment_log.map((row) => ({ ...row }));
  }
  const start = slaStartAt(issue);
  if (!issue?.assignee_person_id || !start) return [];
  const closed = String(issue.status || '').toLowerCase() === 'closed';
  return [{
    person_id: Number(issue.assignee_person_id),
    started_at: start,
    ended_at: closed ? (issue.closed_at || issue.resolved_at || issue.updated_at || start) : null,
  }];
}

function closeOpenSegments(log, at) {
  return log.map((row) => (row.ended_at ? row : { ...row, ended_at: at }));
}

export function applyIssueClockPatch(current, patch, at = new Date().toISOString()) {
  const next = { ...current, ...patch };
  let log = seedAssignmentLog(current);
  const prevAssignee = current.assignee_person_id != null ? Number(current.assignee_person_id) : null;
  const nextAssignee = patch.assignee_person_id !== undefined
    ? (patch.assignee_person_id != null && patch.assignee_person_id !== '' ? Number(patch.assignee_person_id) : null)
    : prevAssignee;
  const prevStatus = String(current.status || '');
  const nextStatus = String(patch.status || current.status || '');

  if (prevAssignee !== nextAssignee) {
    log = closeOpenSegments(log, at);
    if (nextAssignee && nextStatus !== 'closed') {
      log.push({ person_id: nextAssignee, started_at: at, ended_at: null });
    }
  }

  if (nextStatus === 'closed' && prevStatus !== 'closed') {
    next.closed_at = at;
    log = closeOpenSegments(log, at);
  }
  if (prevStatus === 'closed' && nextStatus !== 'closed') {
    next.closed_at = null;
    if (nextAssignee) log.push({ person_id: nextAssignee, started_at: at, ended_at: null });
  }

  const pauses = slaPauseLog(current);
  if (prevStatus !== nextStatus) {
    let open = pauses.find((row) => !row.ended_at);
    if (!open && prevStatus === 'closed' && current.closed_at) {
      open = { status: 'closed', started_at: current.closed_at, ended_at: null };
      pauses.push(open);
    }
    if (open) open.ended_at = at;
    if (SLA_PAUSED_STATUSES.has(nextStatus)) pauses.push({ status: nextStatus, started_at: at, ended_at: null });
  }

  next.assignment_log = log;
  next.sla_pause_log = pauses;
  if (!next.submitted_at) next.submitted_at = current.submitted_at || current.created_at || at;
  if (!next.severity) next.severity = normalizeSeverity(current.severity, current.priority || 'medium');
  return next;
}

export function stampIssueSla(issue, settings) {
  const policy = resolveHelpdeskSlaPolicy(settings);
  const severity = normalizeSeverity(issue.severity, issue.priority || 'medium');
  const priority = ISSUE_PRIORITY_SET.has(issue.priority) ? issue.priority : 'medium';
  const submitted_at = issue.submitted_at || issue.created_at || new Date().toISOString();
  const sla_hours = slaHoursForClassification({ ...issue, severity, priority }, policy);
  const until = (issue.status === 'closed' && issue.closed_at) || new Date().toISOString();
  return {
    ...issue,
    severity,
    priority,
    client_severity: issue.client_severity || severity,
    client_priority: issue.client_priority || priority,
    submitted_at,
    sla_hours,
    sla_due_at: sla_hours > 0 ? computeSlaDueAt({ ...issue, submitted_at }, sla_hours, policy.holidays, until) : null,
    sla_clock: sla_hours > 0 ? 'working_v1' : 'exempt',
    assignment_log: seedAssignmentLog({ ...issue, submitted_at, severity, priority }),
    classification_log: Array.isArray(issue.classification_log) ? issue.classification_log : [],
  };
}

export function contributionSummary(issue, peopleById = new Map(), settings, now = Date.now()) {
  const policy = settings?.policy || resolveHelpdeskSlaPolicy(settings);
  const startAt = slaStartAt(issue);
  const stopAt = slaStopAt(issue, now);
  const log = seedAssignmentLog(issue);
  const firstAssign = log.find((row) => row.person_id)?.started_at || null;
  const transferEnd = firstAssign || stopAt;
  const byPerson = new Map();

  for (const row of log) {
    const pid = Number(row.person_id);
    if (!Number.isFinite(pid) || !row.started_at) continue;
    const end = row.ended_at || stopAt;
    const mins = Math.max(0, workingMinutesBetween(row.started_at, end, policy.holidays)
      - slaPausedMinutes(issue, row.started_at, end, policy.holidays));
    byPerson.set(pid, (byPerson.get(pid) || 0) + mins);
  }

  return {
    sla_overall_label: startAt ? formatWorkingDuration(workingMinutesBetween(startAt, stopAt, policy.holidays)) : '—',
    sla_transfer_label: startAt
      ? formatWorkingDuration(workingMinutesBetween(startAt, transferEnd, policy.holidays))
      : '—',
    sla_waiting_label: startAt
      ? formatWorkingDuration(slaPausedMinutes(issue, startAt, stopAt, policy.holidays, 'waiting_agency'))
      : '—',
    sla_transfer_pending: !firstAssign && String(issue.status || '') !== 'closed',
    sla_contributors: [...byPerson.entries()].map(([personId, minutes]) => ({
      person_id: personId,
      name: peopleById.get(personId)?.name || `Person ${personId}`,
      working_minutes: Math.round(minutes),
      working_label: formatWorkingDuration(minutes),
    })),
  };
}
