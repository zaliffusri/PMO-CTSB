import { Router } from 'express';
import { store } from '../db/store.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { canCreateProject } from '../lib/permissions.js';
import { getVisibleProjectIdSet, canAccessProject } from '../lib/projectScope.js';
import { RAID_KINDS, RAID_STATUSES, RAID_IMPACTS } from '../lib/raidConstants.js';
import { earnedValueFromTasks } from '../lib/earnedValue.js';
import { issueTicketNo } from '../lib/issueTicketNo.js';
import { isIssueVisible, loadIssueScope } from '../lib/issueAccess.js';
import { canContributeToProject } from '../lib/projectAccess.js';
import { logProjectActivity } from '../lib/projectActivity.js';
import { notifyInApp, userIdForPersonId } from '../lib/notifyUser.js';

export const pmoExtrasRouter = Router();

async function assertProjectAccess(req, projectId) {
  const visible = await getVisibleProjectIdSet(store, req.user);
  if (!canAccessProject(req.user, projectId, visible)) {
    const err = new Error('You do not have access to this project');
    err.status = 403;
    throw err;
  }
}

pmoExtrasRouter.get('/raid', asyncHandler(async (req, res) => {
  const projectId = req.query.project_id ? +req.query.project_id : null;
  if (!Number.isFinite(projectId)) return res.status(400).json({ error: 'project_id is required' });
  await assertProjectAccess(req, projectId);
  const people = await store.listPeople();
  const rows = await store.listRaid({ project_id: projectId });
  res.json(rows.map((r) => ({
    ...r,
    owner_name: people.find((p) => Number(p.id) === Number(r.owner_person_id))?.name || null,
  })));
}));

const RAID_ENUMS = { kind: RAID_KINDS, status: RAID_STATUSES, impact: RAID_IMPACTS };
const raidLabel = (list, id) => list.find((x) => x.id === id)?.label || id;

function raidPatch(body = {}) {
  const patch = {};
  for (const [key, list] of Object.entries(RAID_ENUMS)) {
    if (body[key] === undefined) continue;
    if (!list.some((x) => x.id === body[key])) return { error: `Invalid ${key}` };
    patch[key] = body[key];
  }
  if (body.title !== undefined) {
    patch.title = String(body.title || '').trim().slice(0, 300);
    if (!patch.title) return { error: 'Title is required' };
  }
  for (const key of ['description', 'mitigation']) {
    if (body[key] !== undefined) patch[key] = String(body[key] || '').trim().slice(0, 4000) || null;
  }
  if (body.owner_person_id !== undefined) {
    const owner = Number(body.owner_person_id);
    patch.owner_person_id = body.owner_person_id != null && body.owner_person_id !== '' && owner > 0 ? owner : null;
  }
  if (body.due_date !== undefined) {
    const due = body.due_date ? String(body.due_date).slice(0, 10) : null;
    if (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || Number.isNaN(Date.parse(due)))) return { error: 'Invalid due date' };
    patch.due_date = due;
  }
  return { patch };
}

async function notifyRaidOwner(item, actor) {
  if (!item.owner_person_id) return;
  const userId = await userIdForPersonId(item.owner_person_id);
  if (!userId || Number(userId) === Number(actor?.id)) return;
  await notifyInApp({
    user_id: userId,
    type: 'raid_assigned',
    title: `${raidLabel(RAID_KINDS, item.kind)} assigned: ${item.title}`,
    body: `Impact: ${raidLabel(RAID_IMPACTS, item.impact)}`,
    link: `/projects/${item.project_id}?tab=raid`,
    entity_type: 'project',
    entity_id: item.project_id,
  }).catch((e) => console.warn('raid notify:', e?.message || e));
}

pmoExtrasRouter.post('/raid', asyncHandler(async (req, res) => {
  if (!canCreateProject(req.user)) return res.status(403).json({ error: 'Only PMO can add RAID items' });
  const projectId = +req.body?.project_id;
  if (!Number.isFinite(projectId)) return res.status(400).json({ error: 'project_id is required' });
  await assertProjectAccess(req, projectId);
  const { patch, error } = raidPatch({ ...req.body, title: req.body?.title ?? '' });
  if (error) return res.status(400).json({ error });
  const saved = await store.addRaid({ ...patch, project_id: projectId });
  await logProjectActivity(store, projectId, req.user, `Added ${raidLabel(RAID_KINDS, saved.kind).toLowerCase()} “${saved.title}”`);
  await notifyRaidOwner(saved, req.user);
  res.status(201).json(saved);
}));

pmoExtrasRouter.put('/raid/:id', asyncHandler(async (req, res) => {
  if (!canCreateProject(req.user)) return res.status(403).json({ error: 'Only PMO can update RAID items' });
  const existing = await store.findRaidById(+req.params.id);
  if (!existing) return res.status(404).json({ error: 'RAID item not found' });
  const { patch, error } = raidPatch(req.body || {});
  if (error) return res.status(400).json({ error });
  const saved = await store.updateRaid(existing.id, patch);
  if (!saved) return res.status(404).json({ error: 'RAID item not found' });
  if (patch.status && patch.status !== existing.status) {
    await logProjectActivity(store, existing.project_id, req.user,
      `${raidLabel(RAID_KINDS, saved.kind)} “${saved.title}”: ${raidLabel(RAID_STATUSES, existing.status)} → ${raidLabel(RAID_STATUSES, saved.status)}`);
  }
  if (patch.owner_person_id && Number(patch.owner_person_id) !== Number(existing.owner_person_id || 0)) {
    await notifyRaidOwner(saved, req.user);
  }
  res.json(saved);
}));

pmoExtrasRouter.delete('/raid/:id', asyncHandler(async (req, res) => {
  if (!canCreateProject(req.user)) return res.status(403).json({ error: 'Only PMO can delete RAID items' });
  const existing = await store.findRaidById(+req.params.id);
  if (!existing) return res.status(404).json({ error: 'RAID item not found' });
  await store.deleteRaid(existing.id);
  await logProjectActivity(store, existing.project_id, req.user,
    `Deleted ${raidLabel(RAID_KINDS, existing.kind).toLowerCase()} “${existing.title}”`);
  res.status(204).send();
}));

pmoExtrasRouter.get('/projects/:id/activity', asyncHandler(async (req, res) => {
  const projectId = +req.params.id;
  await assertProjectAccess(req, projectId);
  res.json(await store.listProjectActivity(projectId));
}));

pmoExtrasRouter.get('/tasks/:id/comments', asyncHandler(async (req, res) => {
  const task = await store.findProjectTaskById(+req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  await assertProjectAccess(req, task.project_id);
  const rows = (await store.listTaskComments(task.id))
    .slice()
    .sort((a, b) => Number(a.id) - Number(b.id));
  if (rows.some((r) => !r.author_name && r.author_user_id)) {
    const users = await store.listUsers();
    const byId = new Map(users.map((u) => [Number(u.id), u.name]));
    return res.json(rows.map((r) => ({ ...r, author_name: r.author_name || byId.get(Number(r.author_user_id)) || null })));
  }
  res.json(rows);
}));

pmoExtrasRouter.post('/tasks/:id/comments', asyncHandler(async (req, res) => {
  const taskId = +req.params.id;
  const task = await store.findProjectTaskById(taskId);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  await assertProjectAccess(req, task.project_id);
  if (!canContributeToProject(req.user)) {
    return res.status(403).json({ error: 'You do not have permission to comment on this task' });
  }
  const body = String(req.body?.body || '').trim();
  if (!body) return res.status(400).json({ error: 'Comment is required' });
  if (body.length > 2000) return res.status(400).json({ error: 'Comment is too long (max 2000 characters)' });
  const previous = await store.listTaskComments(taskId).catch(() => []);
  const saved = await store.addTaskComment({
    task_id: taskId,
    author_user_id: req.user?.id,
    author_name: req.user?.name,
    body,
  });
  await logProjectActivity(store, task.project_id, req.user, `Comment on task “${task.name}”`);

  // Notify the assignee and others already in the conversation.
  const recipients = new Set(previous.map((c) => Number(c.author_user_id)).filter((n) => n > 0));
  if (task.assignee_id) {
    const assigneeUserId = await userIdForPersonId(task.assignee_id);
    if (assigneeUserId) recipients.add(Number(assigneeUserId));
  }
  recipients.delete(Number(req.user.id));
  await Promise.all([...recipients].map((userId) => notifyInApp({
    user_id: userId,
    type: 'task_comment',
    title: `New comment on ${task.name}`,
    body: `${req.user?.name || 'Someone'}: ${body.slice(0, 160)}`,
    link: `/projects/${task.project_id}?tab=tasks&task=${task.id}`,
    entity_type: 'project_task',
    entity_id: task.id,
  }).catch((e) => console.warn('task comment notify:', e?.message || e))));
  res.status(201).json(saved);
}));

pmoExtrasRouter.get('/timesheets', asyncHandler(async (req, res) => {
  const projectId = req.query.project_id ? +req.query.project_id : null;
  let rows = await store.listTimeSessions({});
  rows = rows.filter((r) => r.ended_at);
  if (Number.isFinite(projectId)) {
    await assertProjectAccess(req, projectId);
    rows = rows.filter((r) => Number(r.project_id) === projectId);
  } else if (!canCreateProject(req.user) && !canViewAll(req.user)) {
    const visible = await getVisibleProjectIdSet(store, req.user);
    rows = rows.filter((r) => visible?.has(Number(r.project_id)));
  }
  const [tasks, projects, people] = await Promise.all([
    store.listProjectTasks(),
    store.listProjects(),
    store.listPeople(),
  ]);
  res.json(rows.map((s) => ({
    ...s,
    hours: store.hoursFromMinutes(s.minutes || 0),
    task_name: tasks.find((t) => Number(t.id) === Number(s.task_id))?.name || null,
    project_name: projects.find((p) => Number(p.id) === Number(s.project_id))?.name || null,
    person_name: people.find((p) => Number(p.id) === Number(s.person_id))?.name || null,
  })));
}));

function canViewAll(user) {
  return canCreateProject(user);
}

pmoExtrasRouter.post('/timesheets/:id/approve', asyncHandler(async (req, res) => {
  if (!canCreateProject(req.user)) return res.status(403).json({ error: 'Only PMO can approve timesheets' });
  const saved = await store.approveTimeSession(+req.params.id, {
    userId: req.user.id,
    billable: req.body?.billable,
  });
  if (!saved) return res.status(404).json({ error: 'Session not found' });
  res.json(saved);
}));

pmoExtrasRouter.get('/search', asyncHandler(async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q.length < 2) return res.json({ projects: [], tasks: [], issues: [], backlogs: [] });
  const visible = await getVisibleProjectIdSet(store, req.user);
  const match = (text) => String(text || '').toLowerCase().includes(q);
  const inScope = (projectId) => visible == null || visible.has(Number(projectId));
  const [projects, tasks, issues, backlogs, issueScope] = await Promise.all([
    store.listProjects(),
    store.listProjectTasks(),
    store.listIssues(),
    store.listBacklogs(),
    loadIssueScope(store, req.user),
  ]);
  res.json({
    projects: projects.filter((p) => inScope(p.id) && (match(p.name) || match(p.short_code) || match(p.program_name))).slice(0, 8),
    tasks: tasks.filter((t) => inScope(t.project_id) && match(t.name)).slice(0, 8),
    issues: issues
      .filter((i) => isIssueVisible(req.user, i, issueScope) && (match(i.title) || match(issueTicketNo(i))))
      .slice(0, 8)
      .map(({ activity_log: _log, csat_token: _token, sla_alert_state: _alert, ...i }) => ({ ...i, ticket_no: issueTicketNo(i) })),
    backlogs: backlogs.filter((b) => inScope(b.project_id) && (match(b.title) || match(b.ref_no))).slice(0, 8),
  });
}));

pmoExtrasRouter.get('/earned-value', asyncHandler(async (req, res) => {
  const projectId = req.query.project_id ? +req.query.project_id : null;
  let tasks = await store.listProjectTasks(Number.isFinite(projectId) ? { project_id: projectId } : {});
  if (Number.isFinite(projectId)) await assertProjectAccess(req, projectId);
  else {
    const visible = await getVisibleProjectIdSet(store, req.user);
    if (visible) tasks = tasks.filter((t) => visible.has(Number(t.project_id)));
  }
  res.json(earnedValueFromTasks(tasks));
}));
