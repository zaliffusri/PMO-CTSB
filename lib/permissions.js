import { isChangeRequestBacklogType } from './backlogConstants.js';

export const CALENDAR_EDITOR_ROLES = new Set(['admin', 'pmo', 'pmo officer', 'pmo_officer']);

export const PMO_ROLES = new Set(['admin', 'pmo', 'pmo officer', 'pmo_officer']);

export const APP_ROLES = new Set(['admin', 'pmo', 'finance', 'hr', 'analyst', 'delivery_team', 'user']);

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

/** Admin, PMO, and Analyst may edit helpdesk ticket details. Close and delete stay with the leader. */
export function canEditHelpdeskTicket(user) {
  return canAssignIssues(user) || normalizeRole(user?.role) === 'analyst';
}

/** Admin, PMO, Analyst, and leftover User may work helpdesk tickets. Delivery Team, HR, and Finance stay out. */
export function canHandleHelpdeskTicket(user) {
  const r = normalizeRole(user?.role);
  if (r === 'pmo officer' || r === 'pmo_officer') return true;
  return r === 'admin' || r === 'pmo' || r === 'analyst' || r === 'user';
}

/** Roster rows whose login role can work helpdesk tickets. */
export function isHelpdeskPerson(person) {
  return canHandleHelpdeskTicket({ role: person?.role });
}

export function helpdeskAssigneeOptions(people = [], currentPersonId = null) {
  const current = currentPersonId != null && currentPersonId !== '' ? Number(currentPersonId) : null;
  return (people || []).filter((person) => (
    isHelpdeskPerson(person) || (current != null && Number(person.id) === current)
  ));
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

/** Admin, PMO, and User may send an open ticket to the project backlog or a task. */
export function canUserPromoteIssueToBacklog(user, issue, _people = []) {
  if (!user || !issue) return false;
  return canHandleHelpdeskTicket(user);
}

/** Admin, PMO, and User may escalate an L1 ticket to L2. */
export function canUserEscalateIssue(user) {
  return canHandleHelpdeskTicket(user);
}

/** Admin, PMO, and User may mark an L1 ticket solved when they can settle it themselves. */
export function canUserResolveIssue(user) {
  return canHandleHelpdeskTicket(user);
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
