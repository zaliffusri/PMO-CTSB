import { canCreateProject, isHrUser, normalizeRole, personIdForUser } from './permissions.js';

/** Fields a task assignee may change on their own task. */
export const ASSIGNEE_TASK_FIELDS = new Set(['status', 'progress_percent', 'actual_end_date', 'actual_hours']);

export function isFinanceUser(user) {
  return normalizeRole(user?.role) === 'finance';
}

export function actorPersonId(user, people = []) {
  if (user?.person_id != null && Number.isFinite(Number(user.person_id))) return Number(user.person_id);
  const pid = personIdForUser(user, people);
  return pid != null ? Number(pid) : null;
}

export function isTaskAssignee(user, task, people = []) {
  const pid = actorPersonId(user, people);
  return pid != null && task?.assignee_id != null && Number(task.assignee_id) === pid;
}

export function canUpdateTask(user, task, people = []) {
  if (!user || !task || isHrUser(user)) return false;
  if (canCreateProject(user)) return true;
  if (isFinanceUser(user) || task.task_kind === 'group') return false;
  return isTaskAssignee(user, task, people);
}

/** Returns an error message when the update is not allowed, else null. */
export function taskUpdateDenial(user, task, body = {}, people = []) {
  if (canCreateProject(user)) return null;
  if (!canUpdateTask(user, task, people)) {
    return 'Only PMO or the task assignee can update this task';
  }
  const blocked = Object.keys(body || {}).filter((key) => body[key] !== undefined && !ASSIGNEE_TASK_FIELDS.has(key));
  if (blocked.length) return 'Assignees can only update task status, progress and actual hours';
  return null;
}

/** Comments and task attachments: PMO and project team members. Finance is read-only. */
export function canContributeToProject(user) {
  if (!user || isHrUser(user)) return false;
  if (canCreateProject(user)) return true;
  return !isFinanceUser(user);
}
