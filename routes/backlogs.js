import { Router } from 'express';
import { store } from '../db/store.js';
import {
  BACKLOG_TYPE_SET,
  BACKLOG_SOURCE_SET,
  BACKLOG_STATUS_SET,
  BACKLOG_PRIORITY_SET,
  DEFAULT_BACKLOG_TYPE,
  isChangeRequestBacklogType,
  normalizeBacklogStatus,
  normalizeBacklogType,
  backlogStatusLabel,
} from '../lib/backlogConstants.js';
import {
  canCreateProject,
  canUserUpdateBacklog,
  canUserCommentOnBacklog,
  canUserPromoteBacklogToTask,
  canUserReturnBacklogFromTask,
  personIdForUser,
} from '../lib/permissions.js';
import { notifyLinkedBacklogAssignee, releaseIssueFromBacklog, syncIssueFromBacklog } from '../lib/issueBacklogSync.js';
import { suggestProjectShortCode } from '../lib/projectShortCode.js';
import { issueTicketNo } from '../lib/issueTicketNo.js';
import { reloadStore, persistStore } from '../lib/storeSync.js';
import { emailForPerson } from '../lib/notifyUser.js';
import { sendTaskAssignedEmail } from '../lib/mailer.js';
import { parseHoursInput } from '../lib/hoursUtils.js';
import { normalizeModuleCode } from '../lib/epbtModules.js';
import { defaultProjectClientId, resolveProjectClientId } from '../lib/projectClients.js';
import {
  tryLinkBacklogToIssueByRef,
  syncIssueBacklogLink,
  nextBacklogRefNo,
} from '../lib/issueBacklogLink.js';
import { normalizeTaskStatus } from '../lib/taskStatus.js';
import { copyAttachments } from '../lib/attachmentCopy.js';
import {
  notifyBacklogAssigned,
  notifyBacklogStatusChanged,
  notifyBacklogComment,
  canPromoteBacklogToTask,
} from '../lib/backlogNotify.js';
import {
  projectRosterPeople,
  parseMentionedPersonIds,
} from '../lib/backlogComments.js';
import { notifyPersonInApp } from '../lib/notifyUser.js';
import { getVisibleProjectIdSet } from '../lib/projectScope.js';
import { logProjectActivity } from '../lib/projectActivity.js';
import { backlogFieldsFromTask, linkedBacklogUpdate } from '../lib/backlogTaskLink.js';
import {
  createTaskFromBacklog,
  isProjectMember,
  NOT_PROJECT_MEMBER,
  shouldAutoCreateTask,
} from '../lib/backlogToTask.js';
import { resolveHelpdeskSlaPolicy, slaState } from '../lib/sla.js';
import { normalizeSeverity } from '../lib/issueSla.js';

const LINKED_TASK_COLUMNS = 'id,name,project_id,status,progress_percent,assignee_id,estimated_hours,actual_hours,planned_end_date,actual_start_date';

function parseOptionalAssignee(value) {
  if (value == null || value === '') return { id: null };
  const id = Number(value);
  return Number.isFinite(id) && id > 0 ? { id } : { error: 'Invalid assignee' };
}

export const backlogsRouter = Router();

function issueSlaFields(issue, policy) {
  if (!issue || !policy) return { issue_status: null, issue_sla_label: null, issue_sla_breached: false };
  const sla = slaState(
    { ...issue, severity: normalizeSeverity(issue.severity, issue.priority || 'medium') },
    Date.now(),
    policy,
  );
  return {
    issue_status: issue.status || null,
    issue_sla_label: sla.sla_label || null,
    issue_sla_breached: Boolean(sla.sla_breached),
  };
}

async function enrichBacklog(item, preloaded = null) {
  const ctx = preloaded || {
    projects: await store.listProjects(),
    clients: await store.listClients(),
    people: await store.listPeople(),
    issues: await store.listIssues(),
    tasks: await store.listProjectTasks(
      item.project_id != null ? { project_id: item.project_id } : {},
    ),
    phases: await store.listProjectPhases(item.project_id ?? undefined),
    workPackages: await store.listWorkPackages(item.project_id ?? undefined),
    users: await store.listUsers(),
    slaPolicy: item.issue_id ? resolveHelpdeskSlaPolicy((await store.getSettings().catch(() => null)) || {}) : null,
    commentCountByBacklog: new Map(),
  };
  const project = ctx.projects.find((p) => Number(p.id) === Number(item.project_id));
  const client = item.client_id
    ? ctx.clients.find((c) => Number(c.id) === Number(item.client_id))
    : null;
  const issue = item.issue_id
    ? ctx.issues.find((i) => Number(i.id) === Number(item.issue_id))
    : null;
  const task = item.task_id
    ? ctx.tasks.find((t) => Number(t.id) === Number(item.task_id))
    : null;
  const owned = task ? backlogFieldsFromTask(item, task) : null;
  const assigneeId = owned ? owned.assignee_person_id : item.assignee_person_id;
  const assignee = assigneeId
    ? ctx.people.find((p) => Number(p.id) === Number(assigneeId))
    : null;
  const phase = item.phase_id
    ? ctx.phases.find((ph) => Number(ph.id) === Number(item.phase_id))
    : null;
  const wp = item.work_package_id
    ? ctx.workPackages.find((w) => Number(w.id) === Number(item.work_package_id))
    : null;
  const creator = item.created_by_user_id
    ? ctx.users.find((u) => Number(u.id) === Number(item.created_by_user_id))
    : null;
  const commentCount = ctx.commentCountByBacklog?.has(Number(item.id))
    ? ctx.commentCountByBacklog.get(Number(item.id))
    : (await store.listBacklogComments(item.id)).length;

  return {
    ...item,
    ...(owned ? {
      assignee_person_id: owned.assignee_person_id,
      estimated_hours: owned.estimated_hours,
      actual_hours: owned.actual_hours,
    } : {}),
    task_id: item.task_id && !task && !ctx.tasksUnavailable ? null : (item.task_id ?? null),
    status: normalizeBacklogStatus(item.status),
    project_name: project?.name ?? null,
    client_name: client?.name ?? null,
    assignee_name: assignee?.name ?? null,
    created_by_name: creator?.name ?? null,
    issue_ticket_no: issueTicketNo(issue),
    ...issueSlaFields(issue, ctx.slaPolicy),
    issue_id: item.issue_id ?? issue?.id ?? null,
    issue_external_ticket_ref: issue?.external_ticket_ref ?? item.external_ticket_ref ?? null,
    task_name: task?.name ?? null,
    task_status: task ? normalizeTaskStatus(task) : null,
    task_progress: task ? Number(task.progress_percent) || 0 : null,
    task_due_date: task?.planned_end_date ?? null,
    phase_name: phase?.name ?? null,
    work_package_name: wp?.name ?? null,
    work_package_classification: wp?.classification ?? null,
    comment_count: commentCount,
  };
}

async function loadBacklogListContext(projectId = null, backlogRows = []) {
  const taskIds = [
    ...new Set(
      (backlogRows || [])
        .map((b) => Number(b.task_id))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];
  const phaseIds = [
    ...new Set(
      (backlogRows || [])
        .map((b) => Number(b.phase_id))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];
  const wpIds = [
    ...new Set(
      (backlogRows || [])
        .map((b) => Number(b.work_package_id))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];
  const issueIds = [
    ...new Set(
      (backlogRows || [])
        .map((b) => Number(b.issue_id))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];
  const clientIds = [
    ...new Set(
      (backlogRows || [])
        .map((b) => Number(b.client_id))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];
  const assigneeIds = [
    ...new Set(
      (backlogRows || [])
        .map((b) => Number(b.assignee_person_id))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];
  const creatorIds = [
    ...new Set(
      (backlogRows || [])
        .map((b) => Number(b.created_by_user_id))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];

  const taskFilters = Number.isFinite(projectId)
    ? { project_id: projectId, columns: LINKED_TASK_COLUMNS }
    : { columns: LINKED_TASK_COLUMNS };
  let tasksUnavailable = false;

  const settingsPromise = issueIds.length ? Promise.resolve(store.getSettings()).catch(() => null) : null;
  let [projects, clients, people, issues, tasks, phases, workPackages, users] = await Promise.all([
    Number.isFinite(projectId) && typeof store.findProjectById === 'function'
      ? store.findProjectById(projectId, { includeCover: false }).then((p) => (p ? [p] : [])).catch(() => [])
      : store.listProjects().catch(() => []),
    clientIds.length && typeof store.listClientsByIds === 'function'
      ? store.listClientsByIds(clientIds).catch(() => [])
      : clientIds.length
        ? store.listClients().then((rows) => rows.filter((c) => clientIds.includes(Number(c.id)))).catch(() => [])
        : Promise.resolve([]),
    assigneeIds.length && typeof store.listPeopleByIds === 'function'
      ? store.listPeopleByIds(assigneeIds).catch(() => [])
      : assigneeIds.length
        ? store.listPeople().then((rows) => rows.filter((p) => assigneeIds.includes(Number(p.id)))).catch(() => [])
        : Promise.resolve([]),
    issueIds.length && typeof store.listIssuesByIds === 'function'
      ? store.listIssuesByIds(issueIds, { columns: '*' }).catch(() => [])
      : issueIds.length
        ? store.listIssues().then((rows) => rows.filter((i) => issueIds.includes(Number(i.id)))).catch(() => [])
        : Promise.resolve([]),
    taskIds.length
      ? store.listProjectTasks(taskFilters)
          .then((rows) => rows.filter((t) => taskIds.includes(Number(t.id))))
          .catch(() => { tasksUnavailable = true; return []; })
      : Promise.resolve([]),
    phaseIds.length
      ? store.listProjectPhases(
          Number.isFinite(projectId) ? projectId : undefined,
          { columns: 'id,name' },
        )
          .then((rows) => rows.filter((ph) => phaseIds.includes(Number(ph.id))))
          .catch(() => [])
      : Promise.resolve([]),
    wpIds.length
      ? store.listWorkPackages(
          Number.isFinite(projectId) ? projectId : undefined,
          { columns: 'id,name,classification' },
        )
          .then((rows) => rows.filter((w) => wpIds.includes(Number(w.id))))
          .catch(() => [])
      : Promise.resolve([]),
    creatorIds.length && typeof store.listUsersByIds === 'function'
      ? store.listUsersByIds(creatorIds).catch(() => [])
      : creatorIds.length
        ? store.listUsers().then((rows) => rows.filter((u) => creatorIds.includes(Number(u.id)))).catch(() => [])
        : Promise.resolve([]),
  ]);
  const missingPeople = [...new Set(tasks.map((t) => Number(t.assignee_id)))]
    .filter((pid) => pid > 0 && !assigneeIds.includes(pid));
  if (missingPeople.length) {
    const extra = typeof store.listPeopleByIds === 'function'
      ? await store.listPeopleByIds(missingPeople).catch(() => [])
      : (await store.listPeople().catch(() => [])).filter((p) => missingPeople.includes(Number(p.id)));
    people = [...people, ...extra];
  }
  return {
    tasksUnavailable,
    slaPolicy: settingsPromise ? resolveHelpdeskSlaPolicy((await settingsPromise) || {}) : null,
    projects,
    clients,
    people,
    issues,
    tasks,
    phases,
    workPackages,
    users,
    commentCountByBacklog: new Map(),
  };
}

backlogsRouter.get('/', async (req, res) => {
  try {
    const projectId = req.query.project_id ? +req.query.project_id : null;
    const status = req.query.status;
    const itemType = req.query.item_type;
    const source = req.query.source;
    const workPackageId = req.query.work_package_id ? +req.query.work_package_id : null;
    const filters = {};
    if (Number.isFinite(projectId)) filters.project_id = projectId;
    if (Number.isFinite(workPackageId)) filters.work_package_id = workPackageId;
    let backlogs = await store.listBacklogs(filters);
    const visible = await getVisibleProjectIdSet(store, req.user);
    if (visible) {
      const myPersonId = personIdForUser(req.user, await store.listPeople());
      backlogs = backlogs.filter((b) => visible.has(Number(b.project_id))
        || (myPersonId != null && Number(b.assignee_person_id) === Number(myPersonId)));
    }
    if (status && status !== 'all') backlogs = backlogs.filter((b) => b.status === status);
    if (itemType && itemType !== 'all') {
      const wantedType = normalizeBacklogType(itemType);
      backlogs = backlogs.filter((b) => normalizeBacklogType(b.item_type) === wantedType);
    }
    if (source && source !== 'all') backlogs = backlogs.filter((b) => b.source === source);
    if (!backlogs?.length) return res.json([]);

    const ctx = await loadBacklogListContext(
      Number.isFinite(projectId) ? projectId : null,
      backlogs,
    );
    // Skip per-row comment fetches on list views — keep workspace opens fast.
    ctx.commentCountByBacklog = new Map(backlogs.map((b) => [Number(b.id), 0]));
    let list = await Promise.all(backlogs.map((b) => enrichBacklog(b, ctx)));
    if (visible) {
      list = list.map((b) => (visible.has(Number(b.project_id)) ? b : { ...b, project_accessible: false }));
    }
    list.sort((a, b) => new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at));
    res.json(list);
  } catch (e) {
    console.error('backlogs GET failed', e);
    const msg = String(e?.message || e || '');
    if (/does not exist|schema cache|PGRST204/i.test(msg)) {
      return res.json([]);
    }
    res.status(500).json({ error: e?.message || 'Failed to load backlogs' });
  }
});

async function enrichComment(comment) {
  const [users, backlogs, people] = await Promise.all([
    store.listUsers(),
    store.listBacklogs(),
    store.listPeople(),
  ]);
  const author = users.find((u) => u.id === comment.author_user_id);
  const backlog = backlogs.find((b) => b.id === comment.backlog_id);
  const roster = backlog ? await projectRosterPeople(store, backlog.project_id) : [];
  const mentioned = (comment.mentioned_person_ids || [])
    .map((pid) => people.find((p) => p.id === +pid))
    .filter(Boolean)
    .map((p) => p.name);
  return {
    ...comment,
    author_name: author?.name ?? 'User',
    mentioned_names: mentioned,
    roster_people: roster.map((p) => ({ id: p.id, name: p.name, email: p.email })),
  };
}

async function canViewBacklog(user, item) {
  const visible = await getVisibleProjectIdSet(store, user);
  if (visible == null || visible.has(Number(item.project_id))) return true;
  const pid = user?.person_id ?? personIdForUser(user, await store.listPeople());
  return pid != null && Number(item.assignee_person_id) === Number(pid);
}

backlogsRouter.get('/:id/comments', async (req, res) => {
  const backlogs = await store.listBacklogs();
  const item = backlogs.find((b) => b.id === +req.params.id);
  if (!item || !(await canViewBacklog(req.user, item))) return res.status(404).json({ error: 'Backlog item not found' });
  const comments = await store.listBacklogComments(item.id);
  res.json(await Promise.all(comments.map(enrichComment)));
});

backlogsRouter.post('/:id/comments', async (req, res) => {
  const id = +req.params.id;
  const backlogs = await store.listBacklogs();
  const item = backlogs.find((b) => b.id === id);
  if (!item) return res.status(404).json({ error: 'Backlog item not found' });
  const [people, assignments] = await Promise.all([
    store.listPeople(),
    store.listAssignments(),
  ]);
  if (!canUserCommentOnBacklog(req.user, item, people, assignments)) {
    return res.status(403).json({ error: 'You do not have permission to comment on this backlog item' });
  }
  const body = String(req.body?.body || '').trim();
  if (!body) return res.status(400).json({ error: 'Comment body is required' });
  const roster = await projectRosterPeople(store, item.project_id);
  const mentionedPersonIds = parseMentionedPersonIds(body, roster);
  const commentId = await store.addBacklogComment({
    backlog_id: id,
    author_user_id: req.user.id,
    body,
    mentioned_person_ids: mentionedPersonIds,
  });
  const comments = await store.listBacklogComments(id);
  const comment = await enrichComment(comments.find((c) => c.id === commentId));
  await notifyBacklogComment(store, item, comment, {
    actorUser: req.user,
    mentionedPersonIds,
  });
  await store.appendAuditLog(req.user, {
    action: 'comment',
    target_type: 'backlog',
    target_id: id,
    summary: `Comment on backlog ${item.ref_no}`,
  });
  if (!(await persistStore(res))) return;
  res.status(201).json(comment);
});

backlogsRouter.get('/:id', async (req, res) => {
  const backlogs = await store.listBacklogs();
  const item = backlogs.find((b) => b.id === +req.params.id);
  if (!item || !(await canViewBacklog(req.user, item))) return res.status(404).json({ error: 'Backlog item not found' });
  res.json(await enrichBacklog(item));
});

backlogsRouter.post('/', async (req, res) => {
  try {
    if (!canCreateProject(req.user)) {
      return res.status(403).json({ error: 'Only PMO can create backlog items' });
    }
    const body = req.body || {};
    if (!body.project_id || !body.title) {
      return res.status(400).json({ error: 'project_id and title are required' });
    }
    const assigneeInput = parseOptionalAssignee(body.assignee_person_id);
    if (assigneeInput.error) return res.status(400).json({ error: assigneeInput.error });
    const assigneePersonId = assigneeInput.id;

    const projectId = +body.project_id;
    const settings = await store.getSettings().catch(() => null);
    const modules = settings?.epbt_modules;
    let refNo = body.ref_no ? String(body.ref_no).trim() : '';
    if (!refNo) {
      const refRows = await store.listBacklogs({ columns: 'ref_no' }).catch(() => []);
      let projectShortCode = null;
      try {
        const project = typeof store.findProjectById === 'function'
          ? await store.findProjectById(projectId)
          : null;
        projectShortCode = String(project?.short_code || '').trim() || null;
        if (!projectShortCode) {
          const clients = await store.getClientsForProject(projectId);
          projectShortCode = String(clients?.[0]?.short_code || '').trim() || null;
        }
        if (!projectShortCode && project?.name) projectShortCode = suggestProjectShortCode(project.name) || null;
      } catch (e) {
        console.warn('backlog ref project short code:', e?.message || e);
      }
      refNo = nextBacklogRefNo({
        backlogs: refRows,
        menu: body.menu,
        projectShortCode,
        moduleCode: body.module_code != null ? normalizeModuleCode(body.module_code, modules) : 'XXX',
      });
    }

    const clientResolved = await defaultProjectClientId(store, projectId, body.client_id);
    if (clientResolved.error) return res.status(400).json({ error: clientResolved.error });

    const saved = await store.addBacklog({
      ref_no: refNo || undefined,
      project_id: projectId,
      title: String(body.title).trim(),
      description: body.description != null ? String(body.description) : null,
      item_type: normalizeBacklogType(body.item_type || DEFAULT_BACKLOG_TYPE),
      source: BACKLOG_SOURCE_SET.has(body.source) ? body.source : 'manual',
      status: BACKLOG_STATUS_SET.has(body.status) ? body.status : 'open',
      priority: BACKLOG_PRIORITY_SET.has(body.priority) ? body.priority : 'medium',
      issue_id: body.issue_id != null && body.issue_id !== '' ? +body.issue_id : null,
      assignee_person_id: assigneePersonId,
      created_by_user_id: req.user.id,
      module_code: body.module_code != null ? normalizeModuleCode(body.module_code, modules) : null,
      client_id: clientResolved.id,
      external_ticket_ref: body.external_ticket_ref != null ? String(body.external_ticket_ref).trim() : null,
      menu: body.menu != null ? String(body.menu).trim() || null : null,
      submenu: body.submenu != null ? String(body.submenu).trim() || null : null,
      url: body.url != null ? String(body.url).trim() || null : null,
      notes: body.notes != null ? String(body.notes).trim() || null : null,
      effort_days: body.effort_days != null && body.effort_days !== '' ? +body.effort_days : null,
      estimated_hours: parseHoursInput(body.estimated_hours)
        ?? (body.effort_days != null && body.effort_days !== '' ? +body.effort_days * 8 : null),
      actual_hours: parseHoursInput(body.actual_hours),
      phase_id: body.phase_id != null && body.phase_id !== '' ? +body.phase_id : null,
      work_package_id: body.work_package_id != null && body.work_package_id !== '' ? +body.work_package_id : null,
    });

    const row = saved && typeof saved === 'object'
      ? saved
      : { id: saved, project_id: projectId, title: String(body.title).trim() };
    const id = Number(row.id);

    const ctx = await loadBacklogListContext(projectId, [row]);
    ctx.commentCountByBacklog = new Map([[id, 0]]);
    const item = await enrichBacklog(row, ctx);

    // Link / notify / audit after response — do not block Vercel on full-table scans or email.
    Promise.resolve()
      .then(async () => {
        if (body.issue_id) {
          await syncIssueBacklogLink(store, +body.issue_id, id);
        } else if (row.external_ticket_ref || row.ref_no) {
          await tryLinkBacklogToIssueByRef(store, id);
        }
        await notifyBacklogAssigned(store, item, { actorUser: req.user, isNew: true });
        await store.appendAuditLog(req.user, {
          action: 'create',
          target_type: 'backlog',
          target_id: id,
          summary: `Created backlog ${item.ref_no}: ${item.title}`,
        });
        await store.persistToSupabase();
      })
      .catch((e) => console.warn('backlog create side-effects:', e?.message || e));

    res.status(201).json(item);
  } catch (e) {
    console.error('backlogs POST failed', e);
    const msg = String(e?.message || e || '');
    if (/does not exist|schema cache|PGRST204|PGRST205|Could not find the table/i.test(msg)) {
      return res.status(503).json({
        error: 'Backlogs table/columns missing. Run backlog migrations (20260627140000+).',
      });
    }
    res.status(500).json({ error: e?.message || 'Failed to create backlog item' });
  }
});

backlogsRouter.put('/:id', async (req, res) => {
  const id = +req.params.id;
  const backlogs = await store.listBacklogs();
  const cur = backlogs.find((b) => b.id === id);
  if (!cur) return res.status(404).json({ error: 'Backlog item not found' });
  const people = await store.listPeople();
  if (!canUserUpdateBacklog(req.user, cur, people)) {
    return res.status(403).json({ error: 'You do not have permission to update this backlog item' });
  }
  const isPmo = canCreateProject(req.user);
  let body = req.body || {};
  const patch = {};
  const previousStatus = normalizeBacklogStatus(cur.status);
  const previousAssignee = cur.assignee_person_id;
  if (!isPmo && previousStatus === 'closed') {
    return res.status(403).json({ error: 'This backlog item is closed. Ask PMO to reopen it.' });
  }

  const linkedTask = cur.task_id ? await store.findProjectTaskById(cur.task_id) : null;
  if (linkedTask) {
    const verdict = linkedBacklogUpdate(cur, linkedTask, body, { isPmo });
    if (verdict.error) return res.status(isPmo ? 400 : 403).json({ error: verdict.error });
    body = { ...body };
    for (const key of ['assignee_person_id', 'estimated_hours', 'actual_hours', 'effort_days', 'status']) delete body[key];
    if (verdict.status) body.status = verdict.status;
  }

  if (isPmo) {
    if (body.title != null) patch.title = String(body.title).trim();
    if (body.description !== undefined) patch.description = body.description != null ? String(body.description) : null;
    if (body.item_type != null) {
      const nextType = BACKLOG_TYPE_SET.has(body.item_type)
        ? body.item_type
        : normalizeBacklogType(body.item_type);
      if (BACKLOG_TYPE_SET.has(nextType)) {
        patch.item_type = nextType;
        if (isChangeRequestBacklogType(nextType) && !cur.approval_status) {
          patch.approval_status = linkedTask ? 'approved' : 'pending';
        }
      }
    }
    if (body.source != null && BACKLOG_SOURCE_SET.has(body.source)) patch.source = body.source;
    if (body.priority != null && BACKLOG_PRIORITY_SET.has(body.priority)) patch.priority = body.priority;
    if (body.assignee_person_id !== undefined) {
      const nextAssignee = parseOptionalAssignee(body.assignee_person_id);
      if (nextAssignee.error) return res.status(400).json({ error: nextAssignee.error });
      if (nextAssignee.id != null && !people.some((p) => Number(p.id) === nextAssignee.id)) {
        return res.status(400).json({ error: 'Invalid assignee' });
      }
      if (cur.issue_id && nextAssignee.id != null
        && nextAssignee.id !== Number(previousAssignee || 0)
        && !(await isProjectMember(store, cur.project_id, nextAssignee.id))) {
        return res.status(400).json({ error: NOT_PROJECT_MEMBER });
      }
      patch.assignee_person_id = nextAssignee.id;
    }
    if (body.effort_days !== undefined) {
      patch.effort_days = body.effort_days != null && body.effort_days !== '' ? +body.effort_days : null;
    }
    if (body.estimated_hours !== undefined) {
      patch.estimated_hours = parseHoursInput(body.estimated_hours);
    }
    if (body.phase_id !== undefined) {
      patch.phase_id = body.phase_id != null && body.phase_id !== '' ? +body.phase_id : null;
    }
    if (body.work_package_id !== undefined) {
      patch.work_package_id = body.work_package_id != null && body.work_package_id !== '' ? +body.work_package_id : null;
      if (patch.work_package_id != null && patch.work_package_id !== Number(cur.work_package_id || 0)) {
        const wp = await store.findWorkPackageById(patch.work_package_id);
        if (!wp || Number(wp.project_id) !== Number(cur.project_id)) {
          return res.status(400).json({ error: 'Phase not found in this project' });
        }
      }
    }
    if (body.module_code !== undefined) {
      const settings = await store.getSettings().catch(() => null);
      patch.module_code = body.module_code != null
        ? normalizeModuleCode(body.module_code, settings?.epbt_modules)
        : null;
    }
    if (body.client_id !== undefined) {
      const clientResolved = await resolveProjectClientId(store, cur.project_id, body.client_id);
      if (clientResolved.error) return res.status(400).json({ error: clientResolved.error });
      patch.client_id = clientResolved.id;
    }
    if (body.external_ticket_ref !== undefined) {
      const nextRef = body.external_ticket_ref != null ? String(body.external_ticket_ref).trim() || null : null;
      if (cur.issue_id && nextRef !== (cur.external_ticket_ref || null)) {
        return res.status(400).json({ error: 'Client ticket number is generated by the helpdesk system and cannot be changed' });
      }
      patch.external_ticket_ref = nextRef;
    }
    if (body.menu !== undefined) {
      patch.menu = body.menu != null ? String(body.menu).trim() || null : null;
    }
    if (body.submenu !== undefined) {
      patch.submenu = body.submenu != null ? String(body.submenu).trim() || null : null;
    }
    if (body.url !== undefined) {
      patch.url = body.url != null ? String(body.url).trim() || null : null;
    }
    if (body.notes !== undefined) {
      patch.notes = body.notes != null ? String(body.notes).trim() || null : null;
    }
    if (body.issue_id !== undefined) {
      patch.issue_id = body.issue_id != null && body.issue_id !== '' ? +body.issue_id : null;
    }
  }

  if (!isPmo && cur.issue_id && isChangeRequestBacklogType(cur.item_type) && cur.approval_status !== 'approved') {
    return res.status(403).json({ error: 'This change request is waiting for PMO approval.' });
  }

  if (body.status != null && BACKLOG_STATUS_SET.has(body.status)) {
    if (!isPmo && body.status !== previousStatus && (body.status === 'closed' || previousStatus === 'closed')) {
      return res.status(403).json({ error: 'Only PMO can close or reopen a backlog item. Mark it Fixed instead.' });
    }
    patch.status = body.status;
    if (previousStatus === 'closed' && body.status !== 'closed' && cur.approval_status === 'rejected') {
      Object.assign(patch, { approval_status: 'pending', approved_by_user_id: null, approved_at: null, approval_note: null });
    }
  }
  if (body.actual_hours !== undefined) {
    patch.actual_hours = parseHoursInput(body.actual_hours);
  }

  if (!isPmo && Object.keys(patch).length === 0) {
    return res.status(400).json({ error: 'No allowed fields to update' });
  }

  if (cur.task_id && !linkedTask) patch.task_id = null;
  await store.updateBacklog(id, patch);
  if (linkedTask && patch.work_package_id !== undefined
    && Number(patch.work_package_id || 0) !== Number(linkedTask.work_package_id || 0)) {
    await store.updateProjectTask(linkedTask.id, { work_package_id: patch.work_package_id });
  }
  if (patch.client_id !== undefined) {
    if (linkedTask && Number(linkedTask.client_id || 0) !== Number(patch.client_id || 0)) {
      await store.updateProjectTask(linkedTask.id, { client_id: patch.client_id });
    }
    if (cur.issue_id) {
      await store.updateIssue(cur.issue_id, { client_id: patch.client_id }).catch(() => {});
    }
  }
  if (patch.issue_id) {
    await syncIssueBacklogLink(store, patch.issue_id, id);
  } else if (patch.external_ticket_ref !== undefined) {
    await tryLinkBacklogToIssueByRef(store, id);
  }

  const backlogsAfter = await store.listBacklogs();
  const updated = await enrichBacklog(backlogsAfter.find((b) => b.id === id));

  const statusChanged = Boolean(patch.status && normalizeBacklogStatus(patch.status) !== previousStatus);
  const assigneeChanged = patch.assignee_person_id !== undefined
    && Number(patch.assignee_person_id || 0) !== Number(previousAssignee || 0);
  const synced = await syncIssueFromBacklog(store, updated, {
    actorUser: req.user,
    statusChanged,
    assigneeChanged,
    reopenClosed: previousStatus === 'closed',
    closeWithBacklog: isPmo,
  });

  if (statusChanged) {
    if (!synced.notifiedLeaders.has(Number(updated.created_by_user_id))) {
      await notifyBacklogStatusChanged(store, updated, {
        actorUser: req.user,
        previousStatus,
      });
    }
    await store.appendAuditLog(req.user, {
      action: 'status',
      target_type: 'backlog',
      target_id: id,
      summary: `Backlog ${updated.ref_no}: ${backlogStatusLabel(previousStatus)} → ${backlogStatusLabel(updated.status)}`,
    });
  }

  if (assigneeChanged && updated.assignee_person_id) {
    if (synced.issue) {
      await notifyLinkedBacklogAssignee(store, updated, synced.issue, { actorUser: req.user });
    } else {
      await notifyBacklogAssigned(store, updated, { actorUser: req.user, isNew: false });
    }
  }

  if (!(await persistStore(res))) return;

  res.json(synced.status ? await enrichBacklog(await store.findBacklogById(id)) : updated);
});

backlogsRouter.post('/:id/approve', async (req, res) => {
  try {
    if (!canCreateProject(req.user)) {
      return res.status(403).json({ error: 'Only PMO can approve change requests' });
    }
    const id = +req.params.id;
    const item = await store.findBacklogById(id);
    if (!item) return res.status(404).json({ error: 'Backlog item not found' });
    const decision = String(req.body?.decision || 'approved').toLowerCase();
    if (!['approved', 'rejected'].includes(decision)) {
      return res.status(400).json({ error: 'decision must be approved or rejected' });
    }
    if (!isChangeRequestBacklogType(item.item_type)) {
      return res.status(400).json({ error: 'Only change requests need approval' });
    }
    if (item.task_id && await store.findProjectTaskById(item.task_id)) {
      return res.status(400).json({ error: 'This change request already has a task' });
    }
    if (normalizeBacklogStatus(item.status) === 'closed') {
      return res.status(400).json({ error: 'Reopen this change request before deciding on it' });
    }
    const note = req.body?.note != null ? String(req.body.note).trim() || null : null;
    await store.updateBacklog(id, {
      approval_status: decision,
      approved_by_user_id: req.user.id,
      approved_at: new Date().toISOString(),
      approval_note: note,
      ...(decision === 'rejected' ? { status: 'closed' } : {}),
    });
    let updated = await store.findBacklogById(id);
    await logProjectActivity(store, item.project_id, req.user, `CR ${item.ref_no} ${decision}`);
    if (decision === 'rejected') {
      await syncIssueFromBacklog(store, updated, {
        actorUser: req.user,
        statusChanged: true,
        reason: `Change request ${updated.ref_no} was rejected${note ? `: ${note}` : ''}`,
      });
      if (updated.assignee_person_id) {
        await notifyPersonInApp(updated.assignee_person_id, {
          type: 'backlog_status',
          title: `CR rejected: ${updated.ref_no}`,
          body: updated.title,
          link: `/projects/${updated.project_id}?tab=backlog&backlog=${id}`,
          entity_type: 'backlog',
          entity_id: id,
        });
      }
    }
    if (decision === 'approved' && shouldAutoCreateTask(updated)) {
      const assigneeId = updated.assignee_person_id != null
        && await isProjectMember(store, updated.project_id, updated.assignee_person_id)
        ? Number(updated.assignee_person_id)
        : null;
      const { task, backlog } = await createTaskFromBacklog(store, updated, {
        assigneeId,
        actualHours: updated.actual_hours ?? null,
      });
      updated = backlog;
      await copyAttachments(store, 'backlog', id, 'task', task.id)
        .catch((e) => console.warn('CR task attachments:', e?.message || e));
      await logProjectActivity(store, updated.project_id, req.user, `Created task for approved CR ${updated.ref_no}`);
      const synced = await syncIssueFromBacklog(store, updated, {
        actorUser: req.user,
        statusChanged: true,
        assigneeChanged: true,
      });
      if (assigneeId && synced.issue) {
        const project = await store.findProjectById(updated.project_id, { includeCover: false }).catch(() => null);
        await notifyLinkedBacklogAssignee(store, { ...updated, project_name: project?.name }, synced.issue, {
          actorUser: req.user,
          approved: true,
        });
      }
    }
    await store.persistToSupabase().catch((e) => console.warn('CR approve persist:', e?.message || e));
    const ctx = await loadBacklogListContext(Number(updated.project_id), [updated]);
    ctx.commentCountByBacklog = new Map([[id, 0]]);
    const { comment_count: _count, ...enriched } = await enrichBacklog(updated, ctx);
    res.json(enriched);
  } catch (e) {
    res.status(500).json({ error: e?.message || 'Failed to approve backlog item' });
  }
});

backlogsRouter.post('/:id/promote-task', async (req, res) => {
  try {
    const id = +req.params.id;
    let item = typeof store.findBacklogById === 'function'
      ? await store.findBacklogById(id)
      : (await store.listBacklogs()).find((b) => Number(b.id) === id) || null;
    if (!item) return res.status(404).json({ error: 'Backlog item not found' });
    if (!canUserPromoteBacklogToTask(req.user, item)) {
      return res.status(403).json({
        error: isChangeRequestBacklogType(item.item_type)
          ? 'Only PMO can promote a change request to a task'
          : 'Only admin can convert this backlog item to a task',
      });
    }
    if (item.task_id) {
      if (await store.findProjectTaskById(item.task_id)) {
        return res.status(400).json({ error: 'Backlog item already linked to a task' });
      }
      await store.updateBacklog(id, { task_id: null });
      item = { ...item, task_id: null };
    }
    if (!canPromoteBacklogToTask(item)) {
      return res.status(400).json({ error: 'Closed backlog items cannot be promoted to a task' });
    }
    if (isChangeRequestBacklogType(item.item_type) && item.approval_status !== 'approved') {
      return res.status(400).json({ error: 'Change requests must be approved before promoting to a task' });
    }

    const assigneeId = req.body?.assignee_id !== undefined
      ? (req.body.assignee_id != null && req.body.assignee_id !== '' ? +req.body.assignee_id : null)
      : (item.assignee_person_id != null ? +item.assignee_person_id : null);

    let person = null;
    if (assigneeId != null) {
      const people = typeof store.listPeopleByIds === 'function'
        ? await store.listPeopleByIds([assigneeId]).catch(() => [])
        : (await store.listPeople()).filter((p) => Number(p.id) === assigneeId);
      person = people.find((p) => Number(p.id) === assigneeId) || null;
      if (!person) return res.status(400).json({ error: 'Invalid assignee' });
      if (item.issue_id && !(await isProjectMember(store, item.project_id, assigneeId))) {
        return res.status(400).json({ error: NOT_PROJECT_MEMBER });
      }
    }

    const estimatedHours = req.body?.estimated_hours !== undefined
      ? parseHoursInput(req.body.estimated_hours)
      : (item.estimated_hours ?? (item.effort_days != null ? item.effort_days * 8 : null));
    const actualHours = item.actual_hours ?? null;
    let created;
    try {
      created = await createTaskFromBacklog(store, item, { assigneeId, estimatedHours, actualHours });
    } catch (err) {
      if (err.status === 400) return res.status(400).json({ error: err.message });
      throw err;
    }
    const { task: taskRow, backlog: backlogRow } = created;
    const projectId = Number(item.project_id);
    const [project, ctx] = await Promise.all([
      typeof store.findProjectById === 'function'
        ? store.findProjectById(projectId, { includeCover: false }).catch(() => null)
        : store.listProjects().then((rows) => rows.find((p) => Number(p.id) === projectId) || null).catch(() => null),
      loadBacklogListContext(projectId, [backlogRow]),
    ]);
    ctx.commentCountByBacklog = new Map([[id, 0]]);
    // Avoid loading comments on promote response.
    const backlog = await enrichBacklog(backlogRow, ctx);
    const assigneeChanged = Number(backlog.assignee_person_id || 0) !== Number(item.assignee_person_id || 0);
    if (backlog.issue_id) {
      await syncIssueFromBacklog(store, backlog, { actorUser: req.user, statusChanged: true, assigneeChanged });
    }

    // Attachments / notify / email / audit must not block the gateway.
    Promise.resolve()
      .then(async () => {
        await copyAttachments(store, 'backlog', id, 'task', taskRow.id);
        await logProjectActivity(store, projectId, req.user, `Promoted backlog ${item.ref_no} to task “${item.title}”`);
        await store.appendAuditLog(req.user, {
          action: 'promote',
          target_type: 'backlog',
          target_id: id,
          summary: `Promoted backlog ${item.ref_no} to task #${taskRow.id}`,
        });
        if (assigneeId && person && assigneeChanged) {
          await notifyPersonInApp(assigneeId, {
            type: 'task_assigned',
            title: 'New task from backlog',
            body: `${item.ref_no}: ${item.title}`,
            link: `/projects/${item.project_id}?tab=tasks&task=${taskRow.id}`,
            entity_type: 'project_task',
            entity_id: taskRow.id,
          });
          const email = await emailForPerson(person);
          if (email) {
            await sendTaskAssignedEmail({
              to: email,
              personName: person?.name,
              taskName: item.title,
              projectName: project?.name,
              assignedBy: req.user.name,
              link: `/projects/${item.project_id}?tab=tasks&task=${taskRow.id}`,
            });
          }
        }
        await store.persistToSupabase();
      })
      .catch((e) => console.warn('promote-task side-effects:', e?.message || e));

    res.json({
      backlog,
      task: {
        ...taskRow,
        status: normalizeTaskStatus(taskRow),
        project_name: project?.name ?? null,
        assignee_name: person?.name ?? null,
      },
    });
  } catch (e) {
    console.error('backlogs promote-task failed', e);
    const msg = String(e?.message || e || '');
    if (/does not exist|schema cache|PGRST204|PGRST205/i.test(msg)) {
      return res.status(503).json({
        error: 'Task or backlog schema is missing a required column. Run task/backlog migrations.',
      });
    }
    res.status(500).json({ error: e?.message || 'Failed to promote backlog to task' });
  }
});

backlogsRouter.post('/:id/return-to-backlog', async (req, res) => {
  try {
    if (!canUserReturnBacklogFromTask(req.user)) {
      return res.status(403).json({ error: 'Only admin can move a task back to the backlog' });
    }
    const id = +req.params.id;
    let item = typeof store.findBacklogById === 'function'
      ? await store.findBacklogById(id)
      : (await store.listBacklogs()).find((b) => Number(b.id) === id) || null;
    if (!item) return res.status(404).json({ error: 'Backlog item not found' });
    if (!item.task_id) {
      return res.status(400).json({ error: 'This item is already in the backlog' });
    }
    if (normalizeBacklogStatus(item.status) === 'closed') {
      return res.status(400).json({ error: 'Reopen this item before moving it back to the backlog' });
    }
    const previousTaskId = Number(item.task_id);
    await store.updateBacklog(id, {
      task_id: null,
      status: normalizeBacklogStatus(item.status) === 'fixed' ? 'fixed' : 'in_progress',
    });
    item = typeof store.findBacklogById === 'function'
      ? await store.findBacklogById(id)
      : (await store.listBacklogs()).find((b) => Number(b.id) === id) || null;
    if (!item) return res.status(404).json({ error: 'Backlog item not found' });
    await logProjectActivity(store, item.project_id, req.user, `Moved ${item.ref_no} back to the backlog`);
    await store.appendAuditLog(req.user, {
      action: 'update',
      target_type: 'backlog',
      target_id: id,
      summary: `Moved backlog ${item.ref_no} back from task #${previousTaskId}`,
    });
    if (item.issue_id) {
      await syncIssueFromBacklog(store, item, { actorUser: req.user, statusChanged: true });
    }
    await store.persistToSupabase().catch((e) => console.warn('return-to-backlog persist:', e?.message || e));
    const ctx = await loadBacklogListContext(Number(item.project_id), [item]);
    ctx.commentCountByBacklog = new Map([[id, 0]]);
    const { comment_count: _count, ...enriched } = await enrichBacklog(item, ctx);
    res.json(enriched);
  } catch (e) {
    console.error('backlogs return-to-backlog failed', e);
    res.status(500).json({ error: e?.message || 'Failed to move the item back to the backlog' });
  }
});

backlogsRouter.delete('/:id', async (req, res) => {
  try {
    if (!canCreateProject(req.user)) {
      return res.status(403).json({ error: 'Only PMO can delete backlog items' });
    }
    const id = +req.params.id;
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid backlog id' });

    const cur = typeof store.findBacklogById === 'function'
      ? await store.findBacklogById(id)
      : (await store.listBacklogs()).find((b) => Number(b.id) === id) || null;
    if (!cur) return res.status(404).json({ error: 'Backlog item not found' });

    const ok = await store.deleteBacklog(id);
    if (!ok) return res.status(404).json({ error: 'Backlog item not found' });

    let removedTaskId = null;
    if (cur.issue_id) {
      const task = cur.task_id ? await store.findProjectTaskById(cur.task_id) : null;
      if (task && normalizeTaskStatus(task) !== 'done') {
        await store.deleteProjectTask(task.id);
        removedTaskId = Number(task.id);
      }
      await releaseIssueFromBacklog(store, cur, { actorUser: req.user });
    }
    await logProjectActivity(store, cur.project_id, req.user,
      `Deleted backlog ${cur.ref_no}${removedTaskId ? ' and its task' : ''}`);

    store.appendAuditLog(req.user, {
      action: 'delete',
      target_type: 'backlog',
      target_id: id,
      summary: `Deleted backlog ${cur.ref_no || id}: ${cur.title || ''}`.trim(),
    }).catch((e) => console.warn('backlog delete audit:', e?.message || e));
    store.persistToSupabase().catch((e) => console.warn('backlog delete persist:', e?.message || e));

    res.json({ ok: true, id, removed_task_id: removedTaskId });
  } catch (e) {
    console.error('backlogs DELETE failed', e);
    res.status(500).json({ error: e?.message || 'Failed to delete backlog item' });
  }
});
