import { isChangeRequestBacklogType } from './backlogConstants.js';

export const CALENDAR_EDITOR_ROLES = new Set(['admin', 'pmo', 'pmo officer', 'pmo_officer']);

export const PMO_ROLES = new Set(['admin', 'pmo', 'pmo officer', 'pmo_officer']);

export const APP_ROLES = new Set(['admin', 'pmo', 'finance', 'hr', 'user']);

export function normalizeRole(role) {
  return String(role || '').trim().toLowerCase();
}

export function isAdminUser(user) {
  return normalizeRole(user?.role) === 'admin';
}

/** Only admin may send a ticket or backlog item to the other destination. */
export function canChooseWorkDestination(user) {
  return isAdminUser(user);
}

export function isHrUser(user) {
  return normalizeRole(user?.role) === 'hr';
}

/** HR accounts are restricted to calendar and their own profile. */
export function isHrCalendarOnly(user) {
  return isHrUser(user);
}

export function canEditCalendarRole(role) {
  return CALENDAR_EDITOR_ROLES.has(normalizeRole(role));
}

export function canEditCalendarUser(user) {
  return canEditCalendarRole(user?.role);
}

/** PMO and admin create projects (delivery portfolio). */
export function canCreateProject(user) {
  return PMO_ROLES.has(normalizeRole(user?.role));
}

/**
 * Change requests may become a task for PMO or admin.
 * Any other backlog type can become a task only when admin converts it.
 */
export function canUserPromoteBacklogToTask(user, item) {
  if (!user || !item) return false;
  if (isAdminUser(user)) return true;
  if (!canCreateProject(user)) return false;
  return isChangeRequestBacklogType(item.item_type);
}

/** Only admin may unlink a task and put the item back in the backlog. */
export function canUserReturnBacklogFromTask(user) {
  return isAdminUser(user);
}

/** Only admins may permanently delete projects. */
export function canDeleteProject(user) {
  return normalizeRole(user?.role) === 'admin';
}

export function canAssignIssues(user) {
  const r = normalizeRole(user?.role);
  return r === 'admin' || r === 'pmo' || r === 'pmo officer' || r === 'pmo_officer';
}

export function canViewFinance(user) {
  const r = normalizeRole(user?.role);
  return r === 'admin' || r === 'pmo' || r === 'pmo officer' || r === 'pmo_officer' || r === 'finance';
}

/**
 * Map logged-in user to people.id via hard FK people.user_id.
 * Soft email/name matching was removed — rename/email changes no longer break links.
 */
export function personIdForUser(user, people = []) {
  if (!user) return null;
  const uid = Number(user.id);
  if (!Number.isFinite(uid)) return null;
  const match = (people || []).find((p) => Number(p.user_id) === uid);
  return match?.id ?? null;
}

/** Resolve roster person row for a login user (by people.user_id). */
export function personForUser(user, people = []) {
  if (!user) return null;
  const uid = Number(user.id);
  if (!Number.isFinite(uid)) return null;
  return (people || []).find((p) => Number(p.user_id) === uid) || null;
}

export function isHelpdeskAssignee(user, issue, people = []) {
  const pid = personIdForUser(user, people);
  return pid != null && issue?.assignee_person_id != null && Number(issue.assignee_person_id) === Number(pid);
}

/** Helpdesk leader, or the 2nd level assignee of that ticket, may promote helpdesk → backlog. */
export function canUserPromoteIssueToBacklog(user, issue, people = []) {
  if (!user || !issue) return false;
  if (canAssignIssues(user)) return true;
  if (String(issue.support_level || '').toUpperCase() !== 'L2') return false;
  const pid = personIdForUser(user, people);
  return pid != null && Number(issue.assignee_person_id) === Number(pid);
}

export function isUserOnProjectRoster(user, projectId, people = [], projectAssignments = []) {
  const pid = personIdForUser(user, people);
  if (pid == null) return false;
  return projectAssignments.some((a) => Number(a.project_id) === Number(projectId) && Number(a.person_id) === Number(pid));
}

export function isBacklogAssignee(user, backlog, people = []) {
  const pid = personIdForUser(user, people);
  return pid != null && backlog?.assignee_person_id != null && Number(backlog.assignee_person_id) === Number(pid);
}

/** PMO full control; assignee may update status and actual hours. */
export function canUserUpdateBacklog(user, backlog, people = []) {
  if (!user || !backlog) return false;
  if (canCreateProject(user)) return true;
  return isBacklogAssignee(user, backlog, people);
}

export function canUserCommentOnBacklog(user, backlog, people = [], projectAssignments = []) {
  if (!user || !backlog) return false;
  if (canCreateProject(user)) return true;
  if (isBacklogAssignee(user, backlog, people)) return true;
  return isUserOnProjectRoster(user, backlog.project_id, people, projectAssignments);
}
