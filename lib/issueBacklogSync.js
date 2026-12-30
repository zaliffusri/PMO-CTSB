import { canCreateProject, canViewFinance } from './permissions.js';
import { loadHelpdeskLeaders } from './helpdeskLeaders.js';
import { appendIssueEvents, issueChangeEvents, issueEvent } from './issueActivity.js';
import { backlogStatusLabel, isChangeRequestBacklogType, normalizeBacklogStatus } from './backlogConstants.js';
import { issueStatusLabel } from './issueConstants.js';
import { issueStatusForBacklogChange } from './issueWorkflow.js';
import { notifyInApp, notifyPersonInApp, emailForPerson, userIdForPerson } from './notifyUser.js';
import { sendGenericNotificationEmail, issueEmailDetails } from './mailer.js';
import { levelDetail } from './notificationEmail.js';
import { enrichIssues } from './issueListEnrich.js';
import { issueTicketNo } from './issueTicketNo.js';
import { stampIssueSla } from './issueSla.js';
import { resolveHelpdeskSlaPolicy } from './sla.js';
import { clientEmailForIssue, ensureCsatToken, sendCsatRequest } from './issueCsat.js';
import { normalizeTaskStatus, resolveTaskProgress } from './taskStatus.js';
import { todayIso } from './pmoMetrics.js';

async function loadIssue(store, id) {
  if (typeof store.findIssueById === 'function') return store.findIssueById(id);
  const issues = await store.listIssues();
  return issues.find((row) => Number(row.id) === Number(id)) || null;
}

export async function linkedBacklogHref(store, backlog, person) {
  const projectHref = backlog.task_id
    ? `/projects/${backlog.project_id}?tab=tasks&task=${backlog.task_id}`
    : `/projects/${backlog.project_id}?tab=backlog&backlog=${backlog.id}`;
  const userId = await userIdForPerson(person);
  const user = userId ? await store.findUserById(userId) : null;
  if (!user || canCreateProject(user) || canViewFinance(user)) return projectHref;
  const assignments = await store.listAssignments().catch(() => []);
  const onRoster = (assignments || []).some((a) => (
    Number(a.person_id) === Number(person.id) && Number(a.project_id) === Number(backlog.project_id)
  ));
  return onRoster ? projectHref : `/my-work?backlog=${backlog.id}`;
}

/** Single in-app + email notice for the developer who owns a promoted ticket. */
export async function notifyLinkedBacklogAssignee(store, backlog, issue, { actorUser, reopened = false, approved = false } = {}) {
  if (!backlog?.assignee_person_id) return;
  const people = await store.listPeople();
  const person = people.find((p) => Number(p.id) === Number(backlog.assignee_person_id));
  if (!person) return;
  const actorName = actorUser?.name || 'Someone';
  const ticketNo = issueTicketNo(issue);
  const ticket = ticketNo ? ` (${ticketNo})` : '';
  const link = await linkedBacklogHref(store, backlog, person);
  const onTask = Boolean(backlog.task_id);
  const awaitingCr = !onTask && isChangeRequestBacklogType(backlog.item_type) && backlog.approval_status !== 'approved';
  const ref = onTask ? (ticketNo || backlog.ref_no) : backlog.ref_no;
  await notifyPersonInApp(backlog.assignee_person_id, {
    type: onTask ? 'task_assigned' : 'backlog_assigned',
    title: reopened ? `Reopened: ${ref}` : approved ? `CR approved: ${ref}` : onTask ? `New task: ${ref}` : `Backlog assigned: ${ref}`,
    body: `${actorName} ${reopened ? 'sent this back for rework' : approved ? 'approved this change request' : 'assigned you'} — ${backlog.title}${ticket}`,
    link,
    entity_type: onTask ? 'project_task' : 'backlog',
    entity_id: onTask ? backlog.task_id : backlog.id,
  });
  const to = await emailForPerson(person);
  if (!to) return;
  await sendGenericNotificationEmail({
    to,
    subject: reopened
      ? `C360 ${onTask ? 'Task' : 'Backlog'}: ${ref} reopened`
      : onTask ? `C360 Task: ${ticketNo || backlog.ref_no} assigned to you` : `C360 Backlog: ${backlog.ref_no} assigned to you`,
    category: onTask ? 'Task' : 'Backlog',
    heading: reopened ? 'Work was sent back to you' : onTask ? 'A task was assigned to you' : 'A backlog item was assigned to you',
    recipientName: person.name,
    intro: reopened
      ? `${actorName} reopened this ${onTask ? 'task' : 'backlog item'} for rework.`
      : approved
      ? `${actorName} approved this change request and created a task for you.`
      : `${actorName} assigned this ${onTask ? 'task' : 'backlog item'} to you.`,
    subjectTitle: backlog.title,
    details: [
      { label: 'Backlog', value: backlog.ref_no },
      { label: 'Ticket', value: ticketNo },
      levelDetail('Priority', backlog.priority),
      { label: 'Project', value: backlog.project_name },
    ],
    note: onTask
      ? 'Update progress on the task. Completing it resolves the helpdesk ticket.'
      : awaitingCr
        ? 'This change request is waiting for PMO approval. A task will be created once it is approved.'
        : 'Update progress on the backlog item. Marking it Fixed resolves the helpdesk ticket.',
    link,
    ctaLabel: onTask ? 'Open task' : 'Open backlog',
  }).catch((e) => console.warn('backlog email:', e.message));
}

async function notifyLeadersResolved(store, issue, backlog, actorUser, reason) {
  const leaders = await loadHelpdeskLeaders(store, issue);
  const [enriched] = await enrichIssues(store, [issue]).catch(() => [issue]);
  const notified = new Set();
  for (const leader of leaders) {
    notified.add(Number(leader.id));
    if (Number(leader.id) === Number(actorUser?.id)) continue;
    await notifyInApp({
      user_id: leader.id,
      type: 'issue_status',
      title: `${issue.ticket_no} → ${issueStatusLabel('resolved')}`,
      body: `${reason} — ${issue.title}`,
      link: `/helpdesk?issue=${issue.id}`,
      entity_type: 'issue',
      entity_id: issue.id,
    });
    if (leader.email) {
      await sendGenericNotificationEmail({
        to: leader.email,
        subject: `C360 Helpdesk: ${issue.ticket_no} → ${issueStatusLabel('resolved')}`,
        category: 'Helpdesk',
        heading: `${issue.ticket_no} → ${issueStatusLabel('resolved')}`,
        recipientName: leader.name || 'team lead',
        intro: `${reason}. Please review and close the ticket.`,
        subjectTitle: issue.title,
        details: [
          { label: 'Ticket', value: issue.ticket_no },
          { label: 'Backlog', value: backlog.ref_no },
          ...issueEmailDetails(enriched),
          { label: 'Assignee', value: enriched?.assignee_name },
        ],
        tone: 'success',
        link: `/helpdesk?issue=${issue.id}`,
        ctaLabel: 'Review ticket',
      }).catch((e) => console.warn('issue leader email:', e.message));
    }
  }
  return notified;
}

/**
 * Mirror backlog progress onto its linked helpdesk ticket.
 * @returns {Promise<{ issue: object|null, status: string|null, notifiedLeaders: Set<number> }>}
 */
export async function syncIssueFromBacklog(store, backlog, {
  actorUser = null,
  statusChanged = false,
  assigneeChanged = false,
  reopenClosed = false,
  closeWithBacklog = false,
  reason: customReason = null,
} = {}) {
  const result = { issue: null, status: null, notifiedLeaders: new Set() };
  if (!backlog?.issue_id) return result;
  const stored = await loadIssue(store, backlog.issue_id);
  if (!stored) return result;
  const issue = { ...stored, ticket_no: issueTicketNo(stored) };
  result.issue = issue;

  const patch = {};
  const backlogStatus = normalizeBacklogStatus(backlog.status);
  if (assigneeChanged
    && Number(backlog.assignee_person_id || 0) !== Number(issue.assignee_person_id || 0)) {
    patch.assignee_person_id = backlog.assignee_person_id ? Number(backlog.assignee_person_id) : null;
  }

  let reason = null;
  if (statusChanged) {
    let next = issueStatusForBacklogChange(issue.status, backlogStatus);
    const closing = closeWithBacklog && backlogStatus === 'closed' && issue.status !== 'closed';
    const reopening = !next && reopenClosed && issue.status === 'closed' && backlogStatus !== 'closed';
    if (closing) next = 'closed';
    if (reopening) next = backlogStatus === 'fixed' ? 'resolved' : 'in_progress';
    if (closing || reopening) {
      const settings = await store.getSettings().catch(() => null);
      const stamped = stampIssueSla({ ...stored, status: next, closed_at: null }, settings);
      Object.assign(patch, {
        sla_hours: stamped.sla_hours,
        sla_due_at: stamped.sla_due_at,
        sla_clock: stamped.sla_clock,
        sla_alert_state: null,
      });
    }
    if (next) {
      patch.status = next;
      if (next === 'resolved') {
        reason = customReason || (backlog.task_id
          ? `Task for ${backlog.ref_no} is done`
          : `Backlog ${backlog.ref_no} is ${backlogStatusLabel(backlogStatus)}`);
      }
    }
  }

  if (patch.status === 'resolved') {
    patch.resolution_method = 'ticket';
    patch.action_taken = customReason || issue.action_taken || reason;
    patch.resolution_notes = customReason || backlog.notes || issue.resolution_notes || reason;
  } else if (patch.status === 'closed') {
    patch.resolution_method = issue.resolution_method || 'ticket';
    patch.action_taken = issue.action_taken || `Backlog ${backlog.ref_no} was closed`;
    patch.resolution_notes = issue.resolution_notes || backlog.notes || `Backlog ${backlog.ref_no} was closed`;
  } else if (patch.status === 'in_progress') {
    patch.resolution_method = null;
    patch.resolution_notes = null;
  }

  if (!Object.keys(patch).length) return result;
  const people = patch.assignee_person_id !== undefined ? await store.listPeople() : [];
  const events = issueChangeEvents(actorUser, stored, patch, people)
    .map((event) => ({ ...event, type: event.type === 'assign' ? 'backlog' : event.type, body: `From backlog ${backlog.ref_no}` }));
  patch.activity_log = appendIssueEvents(stored, events);
  await store.updateIssue(issue.id, patch);
  result.issue = { ...issue, ...patch };
  result.status = patch.status || null;

  if (patch.status) {
    await store.appendAuditLog(actorUser, {
      action: patch.status === 'resolved' ? 'resolve' : 'update',
      target_type: 'issue',
      target_id: issue.id,
      summary: `${issue.ticket_no} → ${patch.status} from backlog ${backlog.ref_no}`,
    });
  }
  if (patch.status === 'resolved') {
    result.notifiedLeaders = await notifyLeadersResolved(store, result.issue, backlog, actorUser, reason);
  }
  if (patch.status === 'closed' && stored.csat_score == null) {
    const settings = await store.getSettings().catch(() => null);
    const to = resolveHelpdeskSlaPolicy(settings || {}).csat.auto_send ? clientEmailForIssue(result.issue) : null;
    if (to) {
      const token = await ensureCsatToken(store, stored);
      await sendCsatRequest(stored, token, to).catch((e) => console.warn('csat email:', e.message));
    }
  }
  return result;
}

/** Send finished helpdesk work back to the project team. */
export async function reopenLinkedWork(store, backlog, { actorUser = null, ticketNo = '' } = {}) {
  const task = backlog.task_id ? await store.findProjectTaskById(backlog.task_id) : null;
  if (task && normalizeTaskStatus(task) === 'done') {
    const progress = resolveTaskProgress(task, { status: 'ongoing' });
    await store.updateProjectTask(task.id, {
      ...progress,
      actual_start_date: task.actual_start_date || todayIso(),
      actual_end_date: null,
    });
  }
  const patch = { status: task ? 'in_progress' : 'open' };
  if (!task && backlog.task_id) patch.task_id = null;
  if (isChangeRequestBacklogType(backlog.item_type) && backlog.approval_status === 'rejected') {
    Object.assign(patch, { approval_status: 'pending', approved_by_user_id: null, approved_at: null, approval_note: null });
  }
  await store.updateBacklog(backlog.id, patch);
  await store.appendAuditLog(actorUser, {
    action: 'status',
    target_type: 'backlog',
    target_id: backlog.id,
    summary: `Backlog ${backlog.ref_no}: ${normalizeBacklogStatus(backlog.status)} → ${patch.status} from ticket ${ticketNo}`,
  });
  return { ...backlog, ...patch };
}

/** Hand a ticket back to Helpdesk after its backlog item is removed. */
export async function releaseIssueFromBacklog(store, backlog, { actorUser = null, reason = null } = {}) {
  if (!backlog?.issue_id) return;
  const issue = await loadIssue(store, backlog.issue_id);
  if (!issue) return;
  const patch = { backlog_ref: null };
  if (String(issue.support_level || '').toUpperCase() === 'L3') patch.support_level = 'L2';
  if (issue.status === 'resolved') {
    Object.assign(patch, { status: 'in_progress', resolution_method: null, resolution_notes: null });
  }
  patch.activity_log = appendIssueEvents(issue, [issueEvent(
    actorUser,
    'backlog',
    reason || `Returned to Helpdesk after backlog ${backlog.ref_no} was removed`,
  )]);
  await store.updateIssue(issue.id, patch);
}
