import {
  canAssignIssues,
  canEditHelpdeskTicket,
  canHandleHelpdeskTicket,
  isHelpdeskAssignee,
  isHrCalendarOnly,
  normalizeRole,
  personIdForUser,
} from './permissions.js';
import { canAccessModule, isFinanceRole } from './rbac.js';
import { canViewAllProjects, getVisibleProjectIdSet } from './projectScope.js';
import { OPEN_ISSUE_STATUSES } from './issueWorkflow.js';

function canSeeHelpdesk(user) {
  return Boolean(user) && canAccessModule(user, 'helpdesk') && !isHrCalendarOnly(user) && !isFinanceRole(user);
}

export function isIssueReporter(user, issue) {
  return issue?.reporter_user_id != null && Number(issue.reporter_user_id) === Number(user?.id);
}

export function isIssueVisible(user, issue, { personId = null, visibleProjects = null } = {}) {
  if (!issue || !canSeeHelpdesk(user)) return false;
  if (canViewAllProjects(user)) return true;
  if (normalizeRole(user.role) === 'analyst') return true;
  if (isIssueReporter(user, issue)) return true;
  if (personId != null && issue.assignee_person_id != null
    && Number(issue.assignee_person_id) === Number(personId)) return true;
  if (issue.project_id == null) return false;
  return Boolean(visibleProjects?.has(Number(issue.project_id)));
}

export async function loadIssueScope(store, user) {
  if (!canSeeHelpdesk(user) || canViewAllProjects(user)) return { personId: null, visibleProjects: null };
  const [visibleProjects, people] = await Promise.all([getVisibleProjectIdSet(store, user), store.listPeople()]);
  return { personId: personIdForUser(user, people), visibleProjects };
}

export async function canViewIssue(store, user, issue) {
  if (!issue || !canSeeHelpdesk(user)) return false;
  if (canViewAllProjects(user) || isIssueReporter(user, issue)) return true;
  return isIssueVisible(user, issue, await loadIssueScope(store, user));
}

/** Leader, Analyst, or the current assignee may change a ticket. */
export function canEditIssue(user, issue, people = []) {
  return canEditHelpdeskTicket(user) || isHelpdeskAssignee(user, issue, people);
}

/** Anyone who can see the ticket may add internal notes, except read-only finance viewers. */
export function canCommentOnIssue(user, issue, people = []) {
  if (!issue || !canSeeHelpdesk(user)) return false;
  if (canEditIssue(user, issue, people)) return true;
  return normalizeRole(user.role) !== 'finance';
}

const ASSIGNEE_FIELDS = new Set([
  'status',
  'action_taken',
  'resolution_attachment_ref',
  'category',
  'category_details',
  'incident_type',
]);

const CATEGORY_FIELDS = new Set([
  'category',
  'category_details',
  'incident_type',
]);

/** Returns an error message when this user may not apply the requested fields. */
export function issueUpdateDenial(user, issue, body = {}, people = []) {
  if (canEditHelpdeskTicket(user)) return null;
  const requested = Object.keys(body).filter((key) => body[key] !== undefined);
  const categoryOnly = requested.length > 0 && requested.every((key) => CATEGORY_FIELDS.has(key));
  if (categoryOnly && canHandleHelpdeskTicket(user) && OPEN_ISSUE_STATUSES.has(issue.status)) {
    return null;
  }
  if (!isHelpdeskAssignee(user, issue, people)) {
    return 'Only the assignee or the helpdesk leader can update this ticket';
  }
  if (!OPEN_ISSUE_STATUSES.has(issue.status)) {
    return 'This ticket is waiting for the helpdesk leader to review and close it';
  }
  const blocked = Object.keys(body).filter((key) => body[key] !== undefined && !ASSIGNEE_FIELDS.has(key));
  if (blocked.length) return `Only the helpdesk leader can change ${blocked.join(', ')}`;
  return null;
}
