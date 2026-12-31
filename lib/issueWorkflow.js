import {
  ISSUE_SUPPORT_LEVEL_SET,
  ISSUE_RESOLUTION_METHOD_ACTIVE_SET,
} from './issueConstants.js';

export const OPEN_ISSUE_STATUSES = new Set(['open', 'in_progress', 'waiting_agency']);

export function normalizeSupportLevel(value) {
  const v = String(value || 'L1').toUpperCase();
  return ISSUE_SUPPORT_LEVEL_SET.has(v) ? v : 'L1';
}

export function nextSupportLevel(level) {
  const l = normalizeSupportLevel(level);
  if (l === 'L1') return 'L2';
  return null;
}

/** L1 → L2 changes who handles the ticket. The work itself is already in progress. */
export function statusAfterEscalation(status) {
  return status === 'waiting_agency' ? status : 'in_progress';
}

export function supportLevelLabel(level) {
  const l = normalizeSupportLevel(level);
  if (l === 'L1') return '1st level';
  if (l === 'L2') return '2nd level';
  if (l === 'L3') return 'Promoted';
  return '1st level';
}

/** True when ticket is in the backlog stage (linked backlog or legacy L3). */
export function isIssueInBacklogStage(issue, backlog = null) {
  if (!issue) return false;
  if (backlog) return true;
  if (issue.backlog_id || issue.backlog_ref) return true;
  return normalizeSupportLevel(issue.support_level) === 'L3';
}

/** Helpdesk stage shown in UI: L1, L2, or Promoted (never "L3"). */
export function helpdeskStageForIssue(issue, backlog = null) {
  if (isIssueInBacklogStage(issue, backlog)) {
    return { code: 'backlog', label: 'Promoted', shortLabel: 'Promoted' };
  }
  const l = normalizeSupportLevel(issue.support_level);
  return {
    code: l,
    label: supportLevelLabel(l),
    shortLabel: l,
  };
}

const INCIDENT_CATEGORIES = { bug_defect: 'defect', change_request: 'change_request' };

/** Working category of a ticket. "Other" falls back to the incident type the client chose. */
export function backlogCategoryForIssue(issue) {
  if (!issue) return null;
  if (issue.category && issue.category !== 'other') return issue.category;
  return INCIDENT_CATEGORIES[issue.incident_type] || 'other';
}

/** Change requests become a project task. Every other ticket goes to the product backlog. */
export function isChangeRequestIssue(issue) {
  return backlogCategoryForIssue(issue) === 'change_request';
}

export function normalizePromoteDestination(value) {
  const v = String(value || '').trim().toLowerCase();
  return v === 'task' || v === 'backlog' ? v : null;
}

/** Default helpdesk send: change request → task, everything else → backlog. */
export function defaultIssuePromoteDestination(issue) {
  return isChangeRequestIssue(issue) ? 'task' : 'backlog';
}

/**
 * Resolve where a ticket should go.
 * Non-admin roles stay on the category default. Admin may choose the other destination.
 */
export function resolveIssuePromoteDestination(issue, requested, canChoose) {
  const fallback = defaultIssuePromoteDestination(issue);
  const destination = normalizePromoteDestination(requested) || fallback;
  if (destination !== fallback && !canChoose) {
    return {
      destination: fallback,
      error: fallback === 'task'
        ? 'Change requests are sent to a task. Only admin can send them to the backlog.'
        : 'This ticket is sent to the backlog. Only admin can send it to a task.',
    };
  }
  return { destination, error: null };
}

/** Any open ticket may be sent to the project team. */
export function isIssueEligibleForBacklogPromote(issue) {
  return Boolean(issue) && OPEN_ISSUE_STATUSES.has(issue.status);
}

export function isBacklogWorkDone(status) {
  return status === 'fixed' || status === 'closed';
}

/**
 * Status changes still allowed on a helpdesk ticket linked to a backlog.
 * Development progress lives on the backlog; the leader closes the ticket or sends it back for rework.
 */
export function linkedIssueStatusOptions(issue, backlogStatus, isLeader) {
  if (!issue) return [];
  const options = [issue.status];
  if (!isLeader) return options;
  if (issue.status !== 'closed' && (issue.status === 'resolved' || isBacklogWorkDone(backlogStatus))) {
    options.push('closed');
  }
  if (issue.status === 'resolved' || issue.status === 'closed') options.push('in_progress');
  return options;
}

/**
 * Status changes on an unlinked ticket.
 * Assignees move work between active states; closing and reopening belong to the leader.
 */
export function issueStatusOptions(issue, isLeader) {
  if (!issue) return [];
  if (isLeader) return ['open', 'in_progress', 'waiting_agency', 'resolved', 'closed'];
  if (!OPEN_ISSUE_STATUSES.has(issue.status)) return [issue.status];
  return ['open', 'in_progress', 'waiting_agency', 'resolved'];
}

/** Helpdesk status implied by a backlog status change, or null to leave it unchanged. */
export function issueStatusForBacklogChange(issueStatus, backlogStatus) {
  if (isBacklogWorkDone(backlogStatus) && OPEN_ISSUE_STATUSES.has(issueStatus)) return 'resolved';
  if (!isBacklogWorkDone(backlogStatus) && issueStatus === 'resolved') return 'in_progress';
  return null;
}

/** @deprecated use isIssueEligibleForBacklogPromote */
export function canPromoteIssueToBacklog(issue) {
  return isIssueEligibleForBacklogPromote(issue);
}

export function parseResolutionMethod(value) {
  if (value == null || value === '') return null;
  const v = String(value).toLowerCase();
  return ISSUE_RESOLUTION_METHOD_ACTIVE_SET.has(v) ? v : null;
}
