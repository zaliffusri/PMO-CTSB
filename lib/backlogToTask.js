import { buildPromotedTaskFields } from './backlogPromoteFields.js';
import { isChangeRequestBacklogType, normalizeBacklogStatus } from './backlogConstants.js';

/** Helpdesk change requests go straight to a task. Other tickets stay in the backlog unless admin converts them. */
export function shouldAutoCreateTask(backlog) {
  if (!backlog?.issue_id || backlog.task_id) return false;
  const status = normalizeBacklogStatus(backlog.status);
  if (status === 'fixed' || status === 'closed') return false;
  return isChangeRequestBacklogType(backlog.item_type) && backlog.approval_status === 'approved';
}

export async function projectMemberIds(store, projectId) {
  const assignments = await store.listAssignments();
  return new Set((assignments || [])
    .filter((a) => Number(a.project_id) === Number(projectId))
    .map((a) => Number(a.person_id)));
}

export async function isProjectMember(store, projectId, personId) {
  return (await projectMemberIds(store, projectId)).has(Number(personId));
}

export const NOT_PROJECT_MEMBER = 'Choose a member of this project team. PMO can add people on the project People tab.';

/** Create the task for a backlog item and link the two. */
export async function createTaskFromBacklog(store, item, { assigneeId, estimatedHours, actualHours = null } = {}) {
  const id = Number(item.id);
  const taskFields = buildPromotedTaskFields(item, { assigneeId, estimatedHours, actualHours });
  let taskRow = null;

  // Production: prefer a short TX when pool is healthy; never wait long — pooler URLs often hang.
  if (process.env.ALLOW_LOCAL_STORE !== '1') {
    try {
      const { promoteBacklogToTaskTx } = await import('./backlogPromoteTaskTx.js');
      const txResult = await Promise.race([
        promoteBacklogToTaskTx(id, { assigneeId, estimatedHours, actualHours }),
        new Promise((resolve) => setTimeout(() => resolve(null), 3500)),
      ]);
      if (txResult?.task?.id) taskRow = txResult.task;
    } catch (e) {
      if (/already linked|cannot be promoted|not found/i.test(String(e?.message || ''))) {
        const err = new Error(e.message);
        err.status = 400;
        throw err;
      }
      console.warn('promoteBacklogToTaskTx:', e?.message || e);
    }
  }

  if (!taskRow) {
    // Re-read in case a timed-out TX still committed (DB mode only).
    const refreshed = await store.findBacklogById(id);
    if (refreshed?.task_id) {
      taskRow = (await store.findProjectTaskById(refreshed.task_id)) || { id: refreshed.task_id, ...taskFields };
    } else {
      const taskId = await store.addProjectTask(taskFields);
      if (taskId == null || !Number.isFinite(Number(taskId))) {
        throw new Error('Failed to create task from backlog');
      }
      await store.updateBacklog(id, {
        status: 'in_progress',
        task_id: taskId,
        assignee_person_id: taskFields.assignee_id,
        estimated_hours: taskFields.estimated_hours,
      });
      taskRow = (await store.findProjectTaskById(taskId)) || { id: taskId, ...taskFields };
    }
  }

  const backlog = {
    ...item,
    status: 'in_progress',
    task_id: taskRow.id,
    assignee_person_id: taskFields.assignee_id,
    estimated_hours: taskFields.estimated_hours,
  };
  return { task: taskRow, backlog };
}
