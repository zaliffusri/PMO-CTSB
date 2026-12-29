import { normalizeBacklogStatus } from './backlogConstants.js';
import { normalizeTaskStatus } from './taskStatus.js';

export const optionalNumber = (v) => (v == null || v === '' ? null : Number(v));

/** Status a linked backlog item takes from its task. Closed stays closed. */
export function linkedBacklogStatus(backlogStatus, task) {
  if (normalizeBacklogStatus(backlogStatus) === 'closed') return 'closed';
  return normalizeTaskStatus(task) === 'done' ? 'fixed' : 'in_progress';
}

/** Execution fields owned by the linked task. */
export function backlogFieldsFromTask(backlog, task) {
  return {
    status: linkedBacklogStatus(backlog.status, task),
    assignee_person_id: optionalNumber(task.assignee_id),
    estimated_hours: optionalNumber(task.estimated_hours),
    actual_hours: optionalNumber(task.actual_hours),
  };
}

const TASK_OWNED_FIELDS = ['assignee_person_id', 'estimated_hours', 'actual_hours', 'effort_days'];

/**
 * Validate a backlog edit while a task owns execution.
 * @returns {{ error?: string, status?: string }}
 */
export function linkedBacklogUpdate(backlog, task, body, { isPmo }) {
  const owned = backlogFieldsFromTask(backlog, task);
  for (const key of TASK_OWNED_FIELDS) {
    if (body[key] === undefined) continue;
    const current = key === 'effort_days' ? optionalNumber(backlog.effort_days) : owned[key];
    if (optionalNumber(body[key]) !== current) {
      return { error: 'Assignee and hours are managed on the linked task.' };
    }
  }
  if (body.status == null) return {};
  const current = normalizeBacklogStatus(backlog.status);
  const next = normalizeBacklogStatus(body.status);
  if (next === current) return {};
  if (!isPmo) return { error: 'Status is managed on the linked task.' };
  if (next === 'closed') {
    if (normalizeTaskStatus(task) !== 'done') {
      return { error: 'Complete the linked task before closing this backlog item.' };
    }
    return { status: 'closed' };
  }
  if (current === 'closed') return { status: linkedBacklogStatus('open', task) };
  return { error: 'Status is managed on the linked task.' };
}

export function backlogTaskHref(item) {
  return `/projects/${item.project_id}?tab=tasks&task=${item.task_id}`;
}
