import { backlogStatusLabel, normalizeBacklogStatus } from './backlogConstants.js';
import { backlogFieldsFromTask, optionalNumber } from './backlogTaskLink.js';

export async function findLinkedBacklog(store, task) {
  if (task.backlog_id && typeof store.findBacklogById === 'function') {
    const backlog = await store.findBacklogById(task.backlog_id);
    if (backlog && Number(backlog.task_id) === Number(task.id)) return backlog;
  }
  const rows = await store.listBacklogs({ project_id: task.project_id });
  return rows.find((b) => b.task_id != null && Number(b.task_id) === Number(task.id)) || null;
}

export async function syncBacklogFromTask(store, task, { actorUser, previous = null, reopenClosed = false }) {
  const backlog = await findLinkedBacklog(store, task);
  if (!backlog) return null;
  const previousStatus = normalizeBacklogStatus(backlog.status);
  const owned = backlogFieldsFromTask(reopenClosed ? { ...backlog, status: 'open' } : backlog, task);
  const patch = {};
  if (owned.status !== previousStatus) patch.status = owned.status;
  for (const key of ['assignee_person_id', 'estimated_hours', 'actual_hours']) {
    if (owned[key] !== optionalNumber(backlog[key])) patch[key] = owned[key];
  }
  if (previous && optionalNumber(previous.work_package_id) !== optionalNumber(task.work_package_id)) {
    patch.work_package_id = optionalNumber(task.work_package_id);
  }
  if (!Object.keys(patch).length) return null;

  await store.updateBacklog(backlog.id, patch);
  const updated = { ...backlog, ...patch };
  const statusChanged = patch.status !== undefined;
  const assigneeChanged = patch.assignee_person_id !== undefined;
  if (statusChanged || assigneeChanged) {
    const { syncIssueFromBacklog } = await import('./issueBacklogSync.js');
    const synced = await syncIssueFromBacklog(store, updated, { actorUser, statusChanged, assigneeChanged, reopenClosed });
    if (statusChanged) {
      const { notifyBacklogStatusChanged } = await import('./backlogNotify.js');
      if (!synced.notifiedLeaders.has(Number(updated.created_by_user_id))) {
        await notifyBacklogStatusChanged(store, updated, { actorUser, previousStatus });
      }
      await store.appendAuditLog(actorUser, {
        action: 'status',
        target_type: 'backlog',
        target_id: updated.id,
        summary: `Backlog ${updated.ref_no}: ${backlogStatusLabel(previousStatus)} → ${backlogStatusLabel(updated.status)} from task "${task.name}"`,
      });
    }
  }
  return { ...updated, status_changed: statusChanged };
}

/** Return backlog items to the queue when their tasks are deleted. */
export async function unlinkBacklogsFromTasks(store, projectId, taskIds) {
  const ids = new Set(taskIds.map(Number));
  const rows = await store.listBacklogs({ project_id: projectId });
  for (const b of rows) {
    if (b.task_id == null || !ids.has(Number(b.task_id))) continue;
    const status = normalizeBacklogStatus(b.status);
    await store.updateBacklog(b.id, {
      task_id: null,
      ...(status === 'in_progress' ? { status: 'open' } : {}),
    });
  }
}
