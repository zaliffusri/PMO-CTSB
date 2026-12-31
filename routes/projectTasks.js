import { Router } from 'express';
import { store } from '../db/store.js';
import {
  normalizeTaskStatus,
  resolveTaskProgress,
  actualDatesForStatus,
  clampTaskProgress,
  TASK_STATUS_LABELS,
} from '../lib/taskStatus.js';
import { notifyPersonInApp, emailForPerson } from '../lib/notifyUser.js';
import { sendTaskAssignedEmail } from '../lib/mailer.js';
import { parseHoursInput } from '../lib/hoursUtils.js';
import { persistStore } from '../lib/storeSync.js';
import { getVisibleProjectIdSet, filterByProjectScope, canAccessProject } from '../lib/projectScope.js';
import { canCreateProject } from '../lib/permissions.js';
import { taskUpdateDenial } from '../lib/projectAccess.js';
import { logProjectActivity } from '../lib/projectActivity.js';
import { findLinkedBacklog, syncBacklogFromTask, unlinkBacklogsFromTasks } from '../lib/taskBacklogSync.js';
import { normalizeBacklogStatus } from '../lib/backlogConstants.js';
import { isProjectMember, NOT_PROJECT_MEMBER } from '../lib/backlogToTask.js';
import { todayIso } from '../lib/pmoMetrics.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { defaultProjectClientId, resolveProjectClientId } from '../lib/projectClients.js';

export const projectTasksRouter = Router();

function rollupGroupHours(groupId, allTasks) {
  const kids = allTasks.filter(
    (t) => t.parent_id === groupId && t.task_kind !== 'group',
  );
  const estimated = kids.reduce((s, t) => s + (Number(t.estimated_hours) || 0), 0);
  const actual = kids.reduce((s, t) => s + (Number(t.actual_hours) || 0), 0);
  return {
    estimated_hours: estimated > 0 ? Math.round(estimated * 100) / 100 : null,
    actual_hours: actual > 0 ? Math.round(actual * 100) / 100 : null,
  };
}

function withTaskMeta(t, preloaded = null) {
  if (!t) return null;
  const projects = preloaded?.projects ?? [];
  const people = preloaded?.people ?? [];
  const clients = preloaded?.clients ?? [];
  const allTasks = preloaded?.tasks ?? [];
  const workPackages = preloaded?.workPackages ?? [];
  const project = projects.find((p) => Number(p.id) === Number(t.project_id));
  const assignee = t.assignee_id != null
    ? people.find((p) => Number(p.id) === Number(t.assignee_id))
    : null;
  const client = t.client_id != null
    ? clients.find((c) => Number(c.id) === Number(t.client_id))
    : null;
  const task_kind = t.task_kind === 'group' ? 'group' : 'task';
  const parent = t.parent_id != null
    ? allTasks.find((p) => Number(p.id) === Number(t.parent_id))
    : null;
  const wp = t.work_package_id
    ? workPackages.find((w) => Number(w.id) === Number(t.work_package_id))
    : null;
  const hours = task_kind === 'group' ? rollupGroupHours(t.id, allTasks) : {
    estimated_hours: t.estimated_hours ?? null,
    actual_hours: t.actual_hours ?? null,
  };
  return {
    ...t,
    id: Number(t.id),
    ...hours,
    task_kind,
    status: normalizeTaskStatus(t),
    project_name: project?.name,
    assignee_name: assignee?.name ?? null,
    client_id: t.client_id != null && t.client_id !== '' ? Number(t.client_id) : null,
    client_name: client?.name ?? null,
    parent_name: parent?.name ?? null,
    work_package_name: wp?.name ?? null,
    work_package_classification: wp?.classification ?? null,
    predecessor_id: t.predecessor_id != null ? Number(t.predecessor_id) : null,
    predecessor_name: t.predecessor_id != null
      ? (allTasks.find((p) => Number(p.id) === Number(t.predecessor_id))?.name || null)
      : null,
  };
}

function parseAssigneeId(body, existing = null) {
  if (body.assignee_id === undefined) return existing?.assignee_id ?? null;
  if (body.assignee_id === null || body.assignee_id === '') return null;
  const n = +body.assignee_id;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function hierarchicalTaskSort(tasks) {
  const list = [...tasks];
  const byId = new Set(list.map((t) => t.id));
  const roots = list
    .filter((t) => t.parent_id == null || !byId.has(t.parent_id))
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const out = [];
  for (const r of roots) {
    out.push(r);
    list
      .filter((t) => t.parent_id === r.id)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .forEach((c) => out.push(c));
  }
  return out;
}

function applySort(tasks) {
  return hierarchicalTaskSort(tasks);
}

async function loadTaskMetaContext(filters = {}) {
  const projectId = filters.project_id != null ? Number(filters.project_id) : null;

  // Load tasks + packages first; people only for assignees present in those rows.
  const [tasks, workPackages] = await Promise.all([
    store.listProjectTasks(filters),
    store.listWorkPackages(Number.isFinite(projectId) ? projectId : undefined).catch(() => []),
  ]);

  const assigneeIds = [
    ...new Set(
      (tasks || [])
        .map((t) => Number(t.assignee_id))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];

  const [people, projects, clients] = await Promise.all([
    assigneeIds.length && typeof store.listPeopleByIds === 'function'
      ? store.listPeopleByIds(assigneeIds).catch(() => [])
      : assigneeIds.length
        ? store.listPeople().then((rows) => rows.filter((p) => assigneeIds.includes(Number(p.id)))).catch(() => [])
        : Promise.resolve([]),
    Number.isFinite(projectId) && typeof store.findProjectById === 'function'
      ? store.findProjectById(projectId, { includeCover: false }).then((p) => (p ? [p] : [])).catch(() => [])
      : store.listProjects().catch(() => []),
    store.listClients().catch(() => []),
  ]);

  return { projects, people, clients: clients || [], tasks: tasks || [], workPackages: workPackages || [] };
}

projectTasksRouter.get('/', async (req, res) => {
  try {
    const projectId = req.query.project_id ? +req.query.project_id : null;
    const workPackageId = req.query.work_package_id ? +req.query.work_package_id : null;
    const filters = {};
    if (Number.isFinite(projectId)) filters.project_id = projectId;
    if (Number.isFinite(workPackageId)) filters.work_package_id = workPackageId;
    const ctx = await loadTaskMetaContext(filters);
    const visible = await getVisibleProjectIdSet(store, req.user);
    const scoped = visible == null
      ? ctx.tasks
      : ctx.tasks.filter((t) => visible.has(Number(t.project_id)));
    const tasks = applySort(scoped.map((t) => withTaskMeta(t, { ...ctx, tasks: scoped })).filter(Boolean));
    res.json(tasks);
  } catch (e) {
    console.error('project-tasks GET failed', e);
    res.status(500).json({ error: e?.message || 'Failed to load project tasks' });
  }
});

projectTasksRouter.get('/gantt', asyncHandler(async (req, res) => {
  const from = req.query.from;
  const to = req.query.to;
  const [ctx, visible] = await Promise.all([
    loadTaskMetaContext(),
    getVisibleProjectIdSet(store, req.user),
  ]);
  const scoped = filterByProjectScope(ctx.tasks, visible);
  let tasks = scoped
    .filter((t) => t.task_kind !== 'group')
    .map((t) => withTaskMeta(t, { ...ctx, tasks: scoped }))
    .filter(Boolean);
  if (from && to) {
    tasks = tasks.filter(t => {
      const taskStart = t.planned_start_date || t.actual_start_date;
      const taskEnd = t.planned_end_date || t.actual_end_date;
      if (!taskStart && !taskEnd) return true;
      const start = taskStart || taskEnd;
      const end = taskEnd || taskStart;
      return end >= from && start <= to;
    });
  }
  tasks = applySort(tasks);
  res.json(tasks);
}));

function optionalId(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function optionalDate(value) {
  if (value == null || value === '') return null;
  return String(value).slice(0, 10);
}

function dateRangeError(start, end, label) {
  if (start && end && String(end).slice(0, 10) < String(start).slice(0, 10)) {
    return `${label} end date cannot be before the start date`;
  }
  return null;
}

function predecessorError(predecessorId, taskId, tasks) {
  if (predecessorId == null) return null;
  const byId = new Map(tasks.map((t) => [Number(t.id), t]));
  const pred = byId.get(predecessorId);
  if (!pred || pred.task_kind === 'group') return 'Predecessor must be another task in this project';
  if (taskId == null) return null;
  const seen = new Set();
  let cursor = pred;
  while (cursor) {
    const cid = Number(cursor.id);
    if (cid === Number(taskId) || seen.has(cid)) return 'This predecessor would create a circular dependency';
    seen.add(cid);
    cursor = cursor.predecessor_id != null ? byId.get(Number(cursor.predecessor_id)) : null;
  }
  return null;
}

async function loadTaskResponse(id, projectId) {
  const ctx = await loadTaskMetaContext({ project_id: projectId });
  const task = ctx.tasks.find((t) => Number(t.id) === Number(id)) || await store.findProjectTaskById(id);
  return withTaskMeta(task, ctx);
}

async function notifyTaskAssigned(meta, person, actor, title) {
  const link = `/projects/${meta.project_id}?tab=tasks&task=${meta.id}`;
  await notifyPersonInApp(meta.assignee_id, {
    type: 'task_assigned',
    title,
    body: meta.project_name || '',
    link,
    entity_type: 'project_task',
    entity_id: meta.id,
  });
  const to = await emailForPerson(person);
  if (to) {
    sendTaskAssignedEmail({
      to,
      personName: person?.name,
      taskName: meta.name,
      projectName: meta.project_name,
      assignedBy: actor?.name,
      link,
    }).catch((e) => console.warn('task email:', e.message));
  }
}

projectTasksRouter.post('/', asyncHandler(async (req, res) => {
  if (!canCreateProject(req.user)) {
    return res.status(403).json({ error: 'Only PMO can create tasks' });
  }
  const body = req.body || {};
  const projectId = optionalId(body.project_id);
  const name = String(body.name || '').trim();
  if (!projectId || !name) return res.status(400).json({ error: 'project_id and name are required' });
  const project = await store.findProjectById(projectId, { includeCover: false });
  if (!project) return res.status(404).json({ error: 'Project not found' });

  const task_kind = body.task_kind === 'group' ? 'group' : 'task';
  const isGroup = task_kind === 'group';
  const pid = optionalId(body.parent_id);
  const [projectTasks, people, workPackages] = await Promise.all([
    store.listProjectTasks({ project_id: projectId }),
    store.listPeople(),
    store.listWorkPackages(projectId).catch(() => []),
  ]);

  if (isGroup && pid != null) return res.status(400).json({ error: 'A task group cannot have a parent' });
  if (pid != null) {
    const parent = projectTasks.find((t) => Number(t.id) === pid);
    if (!parent) return res.status(400).json({ error: 'Parent task group not found' });
    if (parent.task_kind !== 'group') {
      return res.status(400).json({ error: 'Subtasks must belong to a task group (create one with + Task group first)' });
    }
    if (parent.parent_id != null) return res.status(400).json({ error: 'Invalid parent' });
  }

  const aid = isGroup ? null : parseAssigneeId(body, {});
  const person = aid != null ? people.find((p) => Number(p.id) === aid) : null;
  if (aid != null && !person) return res.status(400).json({ error: 'Invalid assignee' });

  const workPackageId = optionalId(body.work_package_id);
  if (workPackageId != null && !workPackages.some((w) => Number(w.id) === workPackageId)) {
    return res.status(400).json({ error: 'Phase not found in this project' });
  }
  const predecessorId = isGroup ? null : optionalId(body.predecessor_id);
  const predErr = predecessorError(predecessorId, null, projectTasks);
  if (predErr) return res.status(400).json({ error: predErr });

  const clientResolved = isGroup
    ? { id: null }
    : await defaultProjectClientId(store, projectId, body.client_id);
  if (clientResolved.error) return res.status(400).json({ error: clientResolved.error });

  const plannedStart = optionalDate(body.planned_start_date);
  const plannedEnd = optionalDate(body.planned_end_date);
  const rangeErr = dateRangeError(plannedStart, plannedEnd, 'Planned');
  if (rangeErr) return res.status(400).json({ error: rangeErr });

  const progress = isGroup
    ? { status: 'new', progress_percent: 0 }
    : resolveTaskProgress({ status: 'new', progress_percent: 0 }, {
      status: body.status,
      progress_percent: clampTaskProgress(body.progress_percent),
    });

  const id = await store.addProjectTask({
    project_id: projectId,
    name,
    planned_start_date: plannedStart,
    planned_end_date: plannedEnd,
    actual_start_date: optionalDate(body.actual_start_date),
    actual_end_date: optionalDate(body.actual_end_date),
    progress_percent: progress.progress_percent,
    sort_order: body.sort_order != null ? body.sort_order : undefined,
    status: progress.status,
    assignee_id: aid,
    parent_id: pid,
    task_kind,
    work_package_id: workPackageId,
    client_id: clientResolved.id,
    estimated_hours: isGroup ? null : parseHoursInput(body.estimated_hours),
    actual_hours: isGroup ? null : parseHoursInput(body.actual_hours),
    predecessor_id: predecessorId,
  });
  const meta = await loadTaskResponse(id, projectId);
  if (!meta) return res.status(500).json({ error: 'Task was created but could not be loaded' });
  const kindLabel = isGroup ? 'task group' : 'task';
  await store.appendAuditLog(req.user, {
    action: 'create',
    target_type: 'project_task',
    target_id: id,
    summary: `Created ${kindLabel} "${name}" in "${project.name}"`,
  });
  await logProjectActivity(store, projectId, req.user,
    `Created ${kindLabel} “${name}”${person ? ` for ${person.name}` : ''}`);
  if (aid != null) await notifyTaskAssigned(meta, person, req.user, `New task: ${name}`);
  if (!(await persistStore(res))) return;
  res.status(201).json(meta);
}));

function taskChangeSummary(existing, next, people) {
  const changes = [];
  const prevStatus = normalizeTaskStatus(existing);
  const nameOf = (id) => people.find((p) => Number(p.id) === Number(id))?.name || 'Unassigned';
  if (next.name !== existing.name) changes.push(`renamed to “${next.name}”`);
  if (next.task_kind !== 'group') {
    if (next.status !== prevStatus) {
      changes.push(`${TASK_STATUS_LABELS[prevStatus]} → ${TASK_STATUS_LABELS[next.status]}`);
    } else if (Number(next.progress_percent) !== Number(existing.progress_percent || 0)) {
      changes.push(`progress ${Number(existing.progress_percent || 0)}% → ${next.progress_percent}%`);
    }
    if (Number(next.assignee_id || 0) !== Number(existing.assignee_id || 0)) {
      changes.push(next.assignee_id ? `assigned to ${nameOf(next.assignee_id)}` : 'unassigned');
    }
  }
  if (optionalDate(next.planned_end_date) !== optionalDate(existing.planned_end_date)) {
    changes.push(`due ${next.planned_end_date || 'cleared'}`);
  }
  return changes.length ? `Task “${existing.name}”: ${changes.join(', ')}` : null;
}

projectTasksRouter.put('/:id', asyncHandler(async (req, res) => {
  const id = +req.params.id;
  const existing = await store.findProjectTaskById(id);
  if (!existing) return res.status(404).json({ error: 'Task not found' });
  const body = req.body || {};
  const isPmo = canCreateProject(req.user);
  const people = await store.listPeople();
  if (!isPmo) {
    const visible = await getVisibleProjectIdSet(store, req.user);
    if (!canAccessProject(req.user, existing.project_id, visible)) {
      return res.status(404).json({ error: 'Task not found' });
    }
  }
  const denial = taskUpdateDenial(req.user, existing, body, people);
  if (denial) return res.status(403).json({ error: denial });

  const projectId = Number(existing.project_id);
  const projectTasks = await store.listProjectTasks({ project_id: projectId });
  const hasChildren = projectTasks.some((t) => Number(t.parent_id) === Number(existing.id));
  const existingKind = existing.task_kind === 'group' ? 'group' : 'task';

  let nextKind = existingKind;
  if (body.task_kind !== undefined) nextKind = body.task_kind === 'group' ? 'group' : 'task';
  if (hasChildren && nextKind !== 'group') {
    return res.status(400).json({ error: 'This task has subtasks; keep it as a task group or delete subtasks first' });
  }

  let nextParentId = body.parent_id !== undefined ? optionalId(body.parent_id) : (existing.parent_id ?? null);
  if (nextKind === 'group') nextParentId = null;
  if (nextParentId != null) {
    const parent = projectTasks.find((t) => Number(t.id) === Number(nextParentId));
    if (!parent) return res.status(400).json({ error: 'Parent task group not found' });
    if (parent.task_kind !== 'group') return res.status(400).json({ error: 'Subtasks must belong to a task group' });
    if (parent.parent_id != null) return res.status(400).json({ error: 'Invalid parent' });
    if (Number(parent.id) === Number(existing.id)) return res.status(400).json({ error: 'Task cannot be its own parent' });
  }

  let nextWorkPackageId = existing.work_package_id ?? null;
  if (body.work_package_id !== undefined) {
    nextWorkPackageId = optionalId(body.work_package_id);
    if (nextWorkPackageId != null && nextWorkPackageId !== Number(existing.work_package_id)) {
      const wp = await store.findWorkPackageById(nextWorkPackageId);
      if (!wp || Number(wp.project_id) !== projectId) {
        return res.status(400).json({ error: 'Phase not found in this project' });
      }
    }
  }

  const name = body.name !== undefined ? String(body.name || '').trim() : existing.name;
  if (!name) return res.status(400).json({ error: 'Task name is required' });

  const isGroup = nextKind === 'group';
  const sourceBacklog = existingKind !== 'group' ? await findLinkedBacklog(store, existing) : null;
  if (isGroup && sourceBacklog) {
    return res.status(400).json({ error: 'A task linked to a backlog item cannot become a task group' });
  }
  const progress = isGroup ? { status: 'new', progress_percent: 0 } : resolveTaskProgress(existing, body);
  const reopenClosed = Boolean(sourceBacklog)
    && normalizeBacklogStatus(sourceBacklog.status) === 'closed'
    && progress.status !== 'done';
  if (reopenClosed && !isPmo) {
    return res.status(403).json({
      error: sourceBacklog.issue_id
        ? 'This work was closed by PMO. Ask PMO to reopen the ticket.'
        : 'This work was closed by PMO. Ask PMO to reopen it.',
    });
  }

  const nextAssignee = isGroup ? null : parseAssigneeId(body, existing);
  const person = nextAssignee != null ? people.find((p) => Number(p.id) === Number(nextAssignee)) : null;
  if (body.assignee_id !== undefined && nextAssignee != null && !person) {
    return res.status(400).json({ error: 'Invalid assignee' });
  }
  if (sourceBacklog?.issue_id && nextAssignee != null && Number(nextAssignee) !== Number(existing.assignee_id || 0)
    && !(await isProjectMember(store, projectId, nextAssignee))) {
    return res.status(400).json({ error: NOT_PROJECT_MEMBER });
  }

  const plannedStart = body.planned_start_date !== undefined ? optionalDate(body.planned_start_date) : existing.planned_start_date;
  const plannedEnd = body.planned_end_date !== undefined ? optionalDate(body.planned_end_date) : existing.planned_end_date;
  if (body.planned_start_date !== undefined || body.planned_end_date !== undefined) {
    const rangeErr = dateRangeError(plannedStart, plannedEnd, 'Planned');
    if (rangeErr) return res.status(400).json({ error: rangeErr });
  }

  const autoDates = isGroup
    ? { actual_start_date: existing.actual_start_date, actual_end_date: existing.actual_end_date }
    : actualDatesForStatus(existing, progress.status, todayIso());
  const actualStart = body.actual_start_date !== undefined ? optionalDate(body.actual_start_date) : autoDates.actual_start_date;
  let actualEnd = body.actual_end_date !== undefined ? optionalDate(body.actual_end_date) : autoDates.actual_end_date;
  if (!isPmo) actualEnd = progress.status === 'done' ? (autoDates.actual_end_date || todayIso()) : autoDates.actual_end_date;
  if (isPmo && (body.actual_start_date !== undefined || body.actual_end_date !== undefined)) {
    const rangeErr = dateRangeError(actualStart, actualEnd, 'Actual');
    if (rangeErr) return res.status(400).json({ error: rangeErr });
  }

  let predecessorId = existing.predecessor_id ?? null;
  if (body.predecessor_id !== undefined) {
    predecessorId = optionalId(body.predecessor_id);
    if (predecessorId !== (existing.predecessor_id != null ? Number(existing.predecessor_id) : null)) {
      const predErr = predecessorError(predecessorId, id, projectTasks);
      if (predErr) return res.status(400).json({ error: predErr });
    }
  }
  if (isGroup) predecessorId = null;

  let nextClientId = existing.client_id != null && existing.client_id !== '' ? Number(existing.client_id) : null;
  if (isGroup) nextClientId = null;
  else if (body.client_id !== undefined) {
    const clientResolved = await resolveProjectClientId(store, projectId, body.client_id);
    if (clientResolved.error) return res.status(400).json({ error: clientResolved.error });
    nextClientId = clientResolved.id;
  }

  const next = {
    name,
    planned_start_date: plannedStart ?? null,
    planned_end_date: plannedEnd ?? null,
    actual_start_date: actualStart ?? null,
    actual_end_date: actualEnd ?? null,
    progress_percent: progress.progress_percent,
    sort_order: body.sort_order !== undefined ? body.sort_order : existing.sort_order,
    status: progress.status,
    assignee_id: nextAssignee,
    parent_id: nextParentId,
    task_kind: nextKind,
    work_package_id: nextWorkPackageId,
    client_id: nextClientId,
    estimated_hours: body.estimated_hours !== undefined
      ? (isGroup ? null : parseHoursInput(body.estimated_hours))
      : existing.estimated_hours,
    actual_hours: body.actual_hours !== undefined
      ? (isGroup ? null : parseHoursInput(body.actual_hours))
      : existing.actual_hours,
    predecessor_id: predecessorId,
  };
  await store.updateProjectTask(id, next);
  const meta = await loadTaskResponse(id, projectId);
  if (!meta) return res.status(404).json({ error: 'Task not found' });

  await logProjectActivity(store, projectId, req.user, taskChangeSummary(existing, next, people));

  if (!isGroup && nextAssignee != null && Number(nextAssignee) !== Number(existing.assignee_id || 0)) {
    await notifyTaskAssigned(meta, person, req.user, `Task assigned: ${meta.name}`);
  }

  if (sourceBacklog && Number(next.client_id || 0) !== Number(sourceBacklog.client_id || 0)) {
    await store.updateBacklog(sourceBacklog.id, { client_id: next.client_id });
    if (sourceBacklog.issue_id) {
      await store.updateIssue(sourceBacklog.issue_id, { client_id: next.client_id }).catch(() => {});
    }
  }

  let linkedBacklog = null;
  if (sourceBacklog) {
    try {
      linkedBacklog = await syncBacklogFromTask(store, { ...existing, ...next }, {
        actorUser: req.user,
        previous: existing,
        reopenClosed,
      });
    } catch (e) {
      console.warn('task → backlog sync:', e?.message || e);
    }
  }
  if (!(await persistStore(res))) return;
  res.json(linkedBacklog
    ? {
      ...meta,
      synced_backlog: {
        id: linkedBacklog.id,
        ref_no: linkedBacklog.ref_no,
        status: linkedBacklog.status,
        status_changed: linkedBacklog.status_changed,
      },
    }
    : meta);
}));

projectTasksRouter.delete('/:id', asyncHandler(async (req, res) => {
  if (!canCreateProject(req.user)) {
    return res.status(403).json({ error: 'Only PMO can delete tasks' });
  }
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    return res.status(400).json({ error: 'A valid task id is required' });
  }
  const existing = await store.findProjectTaskById(id);
  if (!existing) return res.status(404).json({ error: 'Task not found' });
  const proj = await store.findProjectById(existing.project_id, { includeCover: false });
  const removedIds = [id];
  if (existing.task_kind === 'group') {
    const siblings = await store.listProjectTasks({ project_id: existing.project_id, columns: 'id,parent_id' });
    for (const t of siblings) if (Number(t.parent_id) === id) removedIds.push(Number(t.id));
  }
  await store.deleteProjectTask(id);
  await unlinkBacklogsFromTasks(store, existing.project_id, removedIds)
    .catch((e) => console.warn('unlink backlog from deleted task:', e?.message || e));
  await store.appendAuditLog(req.user, {
    action: 'delete',
    target_type: 'project_task',
    target_id: id,
    summary: `Deleted task "${existing.name}" from "${proj?.name || existing.project_id}"`,
  });
  await logProjectActivity(store, existing.project_id, req.user,
    `Deleted ${existing.task_kind === 'group' ? 'task group' : 'task'} “${existing.name}”`);
  if (!(await persistStore(res))) return;
  res.status(204).send();
}));

