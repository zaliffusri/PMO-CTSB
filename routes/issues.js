import { Router } from 'express';
import { store } from '../db/store.js';
import { normalizeC360TicketNo } from '../lib/c360.js';
import {
  issueStatusLabel,
  ISSUE_STATUS_SET,
  ISSUE_PRIORITY_SET,
  ISSUE_SEVERITY_SET,
  ISSUE_CATEGORY_ACTIVE_SET,
  ISSUE_SUPPORT_LEVEL_SET,
  ISSUE_INCIDENT_TYPE_SET,
  parseIncidentType,
  categoryForIncidentType,
  incidentTypeForCategory,
} from '../lib/issueConstants.js';
import { cleanCategoryDetails, mergeCategoryDetails, missingCategoryFields } from '../lib/issueCategoryFields.js';
import { moduleLabelForCode, normalizeModuleCode } from '../lib/epbtModules.js';
import { parseCsv, mapEticketRowToIssue, personLabelFromUser } from '../lib/eticketImport.js';
import { mapHelpTopicToIncident, mapOsticketStatusToPmo } from '../lib/osticketMap.js';
import {
  canAssignIssues,
  canEditHelpdeskTicket,
  personIdForUser,
  isHelpdeskAssignee,
  isHelpdeskPerson,
  isHrCalendarOnly,
  canUserPromoteIssueToBacklog,
  canUserEscalateIssue,
  canUserResolveIssue,
  canChooseWorkDestination,
} from '../lib/permissions.js';
import { parseSubmittedAt, stampIssueSla } from '../lib/issueSla.js';
import { getVisibleProjectIdSet, canViewAllProjects } from '../lib/projectScope.js';
import {
  OPEN_ISSUE_STATUSES,
  normalizeSupportLevel,
  nextSupportLevel,
  isIssueEligibleForBacklogPromote,
  isChangeRequestIssue,
  resolveIssuePromoteDestination,
  parseResolutionMethod,
  supportLevelLabel,
  helpdeskStageForIssue,
  linkedIssueStatusOptions,
  issueStatusOptions,
  statusAfterEscalation,
  isBacklogWorkDone,
} from '../lib/issueWorkflow.js';
import {
  canCommentOnIssue,
  canViewIssue,
  isIssueVisible,
  issueUpdateDenial,
  loadIssueScope,
} from '../lib/issueAccess.js';
import { appendIssueEvents, buildIssueTimeline, issueChangeEvents, issueEvent } from '../lib/issueActivity.js';
import { loadHelpdeskLeaders } from '../lib/helpdeskLeaders.js';
import { checkSlaAlerts } from '../lib/slaAlerts.js';
import { resolveHelpdeskSlaPolicy } from '../lib/sla.js';
import { clientEmailForIssue, csatPath, ensureCsatToken, isValidEmail, sendCsatRequest } from '../lib/issueCsat.js';
import { notifyInApp, notifyPersonInApp, emailForPerson, userIdForPerson } from '../lib/notifyUser.js';
import { notifyLinkedBacklogAssignee, reopenLinkedWork, syncIssueFromBacklog } from '../lib/issueBacklogSync.js';
import { sendGenericNotificationEmail, sendIssueAssignedEmail, issueEmailDetails } from '../lib/mailer.js';
import {
  issueCategoryToBacklogType,
  issueCategoryToBacklogSource,
  isChangeRequestBacklogType,
  normalizeBacklogStatus,
  BACKLOG_PRIORITY_SET,
} from '../lib/backlogConstants.js';
import {
  tryLinkIssueToBacklogByRef,
} from '../lib/issueBacklogLink.js';
import { promoteIssueToBacklogDurable } from '../lib/issueBacklogPromoteTx.js';
import {
  createTaskFromBacklog,
  isProjectMember,
  NOT_PROJECT_MEMBER,
  shouldAutoCreateTask,
} from '../lib/backlogToTask.js';
import { logProjectActivity } from '../lib/projectActivity.js';
import { validateBody } from '../middleware/validate.js';
import { createIssueSchema, promoteBacklogSchema } from '../lib/validationSchemas.js';
import { copyAttachments } from '../lib/attachmentCopy.js';
import { enrichIssues } from '../lib/issueListEnrich.js';
import { issueTicketNo } from '../lib/issueTicketNo.js';
import { deleteAttachmentFile } from '../lib/attachmentStorage.js';

export const issuesRouter = Router();

async function loadIssueById(id) {
  if (typeof store.findIssueById === 'function') {
    return store.findIssueById(id);
  }
  const issues = await store.listIssues();
  return issues.find((row) => Number(row.id) === Number(id)) || null;
}

async function enrichIssue(issue, user = null) {
  if (!issue) return null;
  const [enriched] = await enrichIssues(store, [issue], user);
  return enriched || null;
}

async function canEscalateIssue(user, issue) {
  const backlog = await store.findBacklogByIssueId(issue.id);
  const stage = helpdeskStageForIssue(issue, backlog);
  if (stage.code !== 'L1') return false;
  if (!OPEN_ISSUE_STATUSES.has(issue.status)) return false;
  return canUserEscalateIssue(user);
}

async function canResolveIssue(user, issue) {
  if (!OPEN_ISSUE_STATUSES.has(issue.status)) return false;
  const backlog = await store.findBacklogByIssueId(issue.id);
  if (backlog) {
    return canAssignIssues(user) && isBacklogWorkDone(normalizeBacklogStatus(backlog.status));
  }
  if (canAssignIssues(user)) return true;
  const people = await store.listPeople();
  if (isHelpdeskAssignee(user, issue, people)) return true;
  return helpdeskStageForIssue(issue, backlog).code === 'L1' && canUserResolveIssue(user);
}

async function notifyAssignee(issue, assigneeId, assignedBy, id) {
  if (!assigneeId) return;
  const people = await store.listPeople();
  const person = people.find((p) => Number(p.id) === Number(assigneeId));
  await notifyPersonInApp(assigneeId, {
    type: 'issue_assigned',
    title: `Issue assigned: ${issue.ticket_no}`,
    body: issue.title,
    link: `/helpdesk?issue=${id}`,
    entity_type: 'issue',
    entity_id: id,
  });
  const to = await emailForPerson(person);
  if (to) {
    await sendIssueAssignedEmail({
      to,
      personName: person?.name,
      ticketNo: issue.ticket_no,
      title: issue.title,
      projectName: issue.project_name,
      assignedBy,
      issueId: id,
      issue,
    }).catch((e) => console.warn('issue email:', e.message));
  }
}

async function loadVisibleIssue(req, res) {
  const issue = await loadIssueById(req.params.id);
  if (!issue || !(await canViewIssue(store, req.user, issue))) {
    res.status(404).json({ error: 'Issue not found' });
    return null;
  }
  return issue;
}

function slaStamp(issue, settings) {
  const stamped = stampIssueSla(issue, settings);
  return { sla_hours: stamped.sla_hours, sla_due_at: stamped.sla_due_at, sla_clock: stamped.sla_clock };
}

function issueEmailTone(status) {
  if (status === 'resolved' || status === 'closed') return 'success';
  if (status === 'waiting_agency') return 'action';
  return 'info';
}

function issueEmailContent(issue, id, { recipientName, heading, intro, tone }) {
  return {
    category: 'Helpdesk',
    heading,
    recipientName,
    intro,
    subjectTitle: issue.title,
    details: [
      { label: 'Ticket', value: issue.ticket_no },
      ...issueEmailDetails(issue),
      { label: 'Project', value: issue.project_name },
      { label: 'Assignee', value: issue.assignee_name },
    ],
    tone: tone || issueEmailTone(issue.status),
    link: `/helpdesk?issue=${id}`,
    ctaLabel: 'Open ticket',
  };
}

async function notifyLeaders(issue, id, { actorUserId, type, title, body, emailSubject, emailIntro }) {
  const stored = type === 'issue_new' ? null : await loadIssueById(id);
  const leaders = await loadHelpdeskLeaders(store, stored);
  // One email at a time used to add several seconds per leader and trip the Vercel timeout.
  await Promise.all(leaders.map(async (leader) => {
    if (Number(leader.id) === Number(actorUserId)) return;
    try {
      await notifyInApp({
        user_id: leader.id,
        type,
        title,
        body,
        link: `/helpdesk?issue=${id}`,
        entity_type: 'issue',
        entity_id: id,
      });
    } catch (e) {
      console.warn('issue leader notice:', e?.message || e);
    }
    if (leader.email) {
      await sendGenericNotificationEmail({
        to: leader.email,
        subject: emailSubject,
        ...issueEmailContent(issue, id, {
          recipientName: leader.name || 'team lead',
          heading: title,
          intro: emailIntro,
          tone: type === 'issue_new' ? 'action' : undefined,
        }),
      }).catch((e) => console.warn('issue leader email:', e.message));
    }
  }));
}

async function notifyAssigneeWork(issue, id, { actorUserId, title, body, emailSubject, emailIntro, quiet = false }) {
  if (!issue?.assignee_person_id) return;
  const people = await store.listPeople();
  const person = people.find((p) => Number(p.id) === Number(issue.assignee_person_id));
  const assigneeUserId = await userIdForPerson(person);
  if (assigneeUserId && Number(assigneeUserId) === Number(actorUserId)) return;
  await notifyPersonInApp(issue.assignee_person_id, {
    type: 'issue_status',
    title,
    body,
    link: `/helpdesk?issue=${id}`,
    entity_type: 'issue',
    entity_id: id,
  });
  const to = await emailForPerson(person);
  if (to) {
    await sendGenericNotificationEmail({
      to,
      quiet,
      subject: emailSubject,
      ...issueEmailContent(issue, id, {
        recipientName: person?.name,
        heading: title,
        intro: emailIntro,
      }),
    }).catch((e) => console.warn('issue status email:', e.message));
  }
}

issuesRouter.get('/', async (req, res) => {
  try {
    const status = req.query.status;
    const projectId = req.query.project_id ? +req.query.project_id : null;
    const supportLevel = req.query.support_level;
    const moduleCode = req.query.module_code;
    const incidentType = req.query.incident_type;
    const mine = req.query.mine === '1' || req.query.mine === 'true';
    let issues = await store.listIssues();

    if (status && status !== 'all') issues = issues.filter((i) => i.status === status);
    if (projectId) issues = issues.filter((i) => Number(i.project_id) === projectId);
    if (moduleCode && moduleCode !== 'all') {
      const mc = String(moduleCode).toUpperCase();
      issues = issues.filter((i) => (i.module_code || 'XXX') === mc);
    }
    if (incidentType && incidentType !== 'all') {
      issues = issues.filter((i) => i.incident_type === incidentType);
    }
    const scope = await loadIssueScope(store, req.user);
    issues = issues.filter((i) => isIssueVisible(req.user, i, scope));
    if (mine) {
      const myPerson = scope.personId ?? personIdForUser(req.user, await store.listPeople());
      issues = issues.filter(
        (i) => Number(i.reporter_user_id) === Number(req.user.id)
          || (myPerson && Number(i.assignee_person_id) === Number(myPerson)),
      );
    }

    let list = await enrichIssues(store, issues, req.user);
    if (supportLevel && supportLevel !== 'all') {
      const lvl = String(supportLevel).toLowerCase();
      if (lvl === 'backlog') {
        list = list.filter((i) => i.helpdesk_stage === 'backlog');
      } else {
        const up = lvl.toUpperCase();
        list = list.filter((i) => i.helpdesk_stage === up);
      }
    }
    list.sort((a, b) => new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at));
    res.json(list);
  } catch (e) {
    console.error('issues GET failed', e);
    res.status(500).json({ error: e?.message || 'Failed to load issues' });
  }
});

issuesRouter.post('/import-eticket', async (req, res) => {
  if (!canAssignIssues(req.user)) {
    return res.status(403).json({ error: 'Only PMO can import eTicket CSV' });
  }
  const csvText = req.body?.csv;
  if (!csvText || !String(csvText).trim()) {
    return res.status(400).json({ error: 'csv body field is required' });
  }
  const rows = parseCsv(String(csvText));
  let imported = 0;
  let skipped = 0;
  const errors = [];

  for (const row of rows) {
    try {
      const ticketNo = String(row.TicketID || '').trim();
      if (!ticketNo) {
        skipped += 1;
        continue;
      }
      if (await store.isTicketNoTaken(ticketNo)) {
        skipped += 1;
        continue;
      }
      const clientCode = row.Client ? String(row.Client).trim() : null;
      const clientId = clientCode ? await store.findOrCreateClient(clientCode, clientCode) : null;
      const payload = mapEticketRowToIssue(row, { clientId, reporterUserId: req.user.id });
      const issueId = await store.addIssue(payload);
      await tryLinkIssueToBacklogByRef(store, issueId);
      imported += 1;
    } catch (e) {
      errors.push({ ticket: row.TicketID, error: e.message });
    }
  }

  await store.appendAuditLog(req.user, {
    action: 'import',
    target_type: 'issue',
    target_id: null,
    summary: `Imported ${imported} eTicket rows (${skipped} skipped)`,
  });

  try { await store.persistToSupabase(); } catch (e) { console.warn('persist:', e.message); }
  res.json({ imported, skipped, errors: errors.slice(0, 20) });
});

issuesRouter.post('/sla-alerts/check', async (req, res) => {
  try {
    res.json(await checkSlaAlerts(store));
  } catch (e) {
    console.warn('sla alert check failed', e?.message || e);
    res.json({ alerts: 0 });
  }
});

issuesRouter.get('/:id', async (req, res) => {
  const issue = await loadVisibleIssue(req, res);
  if (!issue) return;
  res.json(await enrichIssue(issue, req.user));
});

issuesRouter.delete('/:id', async (req, res) => {
  if (!canAssignIssues(req.user)) {
    return res.status(403).json({ error: 'Only the helpdesk leader can delete tickets' });
  }
  const issue = await loadVisibleIssue(req, res);
  if (!issue) return;

  const linked = await store.findBacklogByIssueId(issue.id);
  if (linked) {
    return res.status(409).json({
      error: `This ticket is linked to backlog ${linked.ref_no || linked.id}. Delete the backlog item first.`,
    });
  }

  const attachments = await store.listAttachments('issue', issue.id).catch(() => []);
  for (const att of attachments || []) {
    if (att?.kind === 'file' && att.storage_path) {
      await deleteAttachmentFile(att.storage_path).catch((e) => {
        console.warn('delete issue file:', e?.message || e);
      });
    }
  }

  const removed = await store.deleteIssue(issue.id);
  if (!removed) return res.status(404).json({ error: 'Issue not found' });

  await store.appendAuditLog(req.user, {
    action: 'delete',
    target_type: 'issue',
    target_id: issue.id,
    summary: `Deleted ticket ${issueTicketNo(issue)}: ${issue.title}`,
  });
  res.json({ ok: true, id: issue.id });
});

async function issueTimeline(issue) {
  const [people, reporter] = await Promise.all([
    store.listPeople(),
    issue.reporter_user_id ? store.findUserById(issue.reporter_user_id) : null,
  ]);
  return buildIssueTimeline(issue, { people, reporterName: reporter?.name });
}

issuesRouter.get('/:id/activity', async (req, res) => {
  const issue = await loadVisibleIssue(req, res);
  if (!issue) return;
  res.json(await issueTimeline(issue));
});

issuesRouter.post('/:id/comments', async (req, res) => {
  const issue = await loadVisibleIssue(req, res);
  if (!issue) return;
  const people = await store.listPeople();
  if (!canCommentOnIssue(req.user, issue, people)) {
    return res.status(403).json({ error: 'You cannot comment on this ticket' });
  }
  const body = String(req.body?.body || '').trim();
  if (!body) return res.status(400).json({ error: 'Comment cannot be empty' });
  if (body.length > 2000) return res.status(400).json({ error: 'Comment is limited to 2000 characters' });

  const activity_log = appendIssueEvents(issue, [issueEvent(req.user, 'comment', 'Added a comment', { body })]);
  await store.updateIssue(issue.id, { activity_log });

  const ticketNo = issueTicketNo(issue);
  const notice = {
    type: 'issue_comment',
    title: `${req.user.name || 'Someone'} commented on ${ticketNo}`,
    body: body.slice(0, 160),
    link: `/helpdesk?issue=${issue.id}`,
    entity_type: 'issue',
    entity_id: issue.id,
  };
  const person = people.find((p) => Number(p.id) === Number(issue.assignee_person_id));
  const assigneeUserId = person ? await userIdForPerson(person) : null;
  const recipients = new Set();
  if (assigneeUserId) recipients.add(Number(assigneeUserId));
  if (!canAssignIssues(req.user)) {
    for (const leader of await loadHelpdeskLeaders(store, issue)) recipients.add(Number(leader.id));
  }
  recipients.delete(Number(req.user.id));
  for (const userId of recipients) {
    await notifyInApp({ ...notice, user_id: userId }).catch((e) => console.warn('comment notice:', e.message));
  }

  res.status(201).json(await issueTimeline({ ...issue, activity_log }));
});

issuesRouter.post('/:id/csat-link', async (req, res) => {
  if (!canAssignIssues(req.user)) {
    return res.status(403).json({ error: 'Only the helpdesk leader can request client feedback' });
  }
  const issue = await loadVisibleIssue(req, res);
  if (!issue) return;
  if (issue.status !== 'closed') return res.status(400).json({ error: 'Close the ticket before requesting feedback' });
  if (issue.csat_score != null) return res.status(400).json({ error: 'Feedback has already been received' });

  const sendTo = req.body?.email != null ? String(req.body.email).trim() : '';
  if (sendTo && !isValidEmail(sendTo)) return res.status(400).json({ error: 'Enter a valid client email' });

  const token = await ensureCsatToken(store, issue);
  let sent = false;
  if (sendTo) {
    try {
      const result = await sendCsatRequest(issue, token, sendTo);
      if (!result.sent) return res.status(503).json({ error: 'Email is not configured. Copy the link instead.' });
      sent = true;
    } catch (e) {
      return res.status(502).json({ error: e?.message || 'Could not send the feedback email' });
    }
    await store.patchIssueMeta(issue.id, {
      activity_log: appendIssueEvents(issue, [issueEvent(req.user, 'csat', `Feedback link emailed to ${sendTo}`)]),
    });
  }
  res.json({ path: csatPath(token), client_email: clientEmailForIssue(issue), sent });
});

issuesRouter.post('/', validateBody(createIssueSchema), async (req, res) => {
  const {
    title,
    description,
    priority,
    severity,
    category,
    project_id,
    client_id,
    assignee_person_id,
    status,
    external_ticket_ref,
    incident_type,
    module_code,
    epbt_module,
    intake_channel,
    client_pic,
    client_contact,
    action_taken,
    issue_attachment_ref,
    backlog_ref,
    help_topic,
    osticket_status,
    osticket_department,
    billable,
    source_system,
  } = req.body || {};
  if (!title || !String(title).trim()) return res.status(400).json({ error: 'title is required' });

  if (isHrCalendarOnly(req.user)) return res.status(403).json({ error: 'You cannot log helpdesk tickets' });
  const isLeader = canAssignIssues(req.user);
  const canEditTicket = canEditHelpdeskTicket(req.user);
  const people = await store.listPeople();
  const assigneeId = assignee_person_id != null && assignee_person_id !== '' ? +assignee_person_id : null;
  if (assigneeId != null && !canEditTicket) {
    return res.status(403).json({ error: 'Only the helpdesk leader can assign tickets' });
  }
  if (assigneeId != null && !people.some((p) => Number(p.id) === assigneeId)) {
    return res.status(400).json({ error: 'Assignee not found' });
  }
  if (assigneeId != null && !isHelpdeskPerson(people.find((p) => Number(p.id) === assigneeId))) {
    return res.status(400).json({ error: 'Assignee cannot work helpdesk tickets' });
  }
  if (!canEditTicket && project_id != null && project_id !== '' && !canViewAllProjects(req.user)) {
    const visible = await getVisibleProjectIdSet(store, req.user);
    if (!visible?.has(Number(project_id))) {
      return res.status(403).json({ error: 'You cannot log a ticket for that project' });
    }
  }

  const mapped = help_topic ? mapHelpTopicToIncident(help_topic) : null;
  if (category && !ISSUE_CATEGORY_ACTIVE_SET.has(category)) return res.status(400).json({ error: 'Choose a category from the C360 list' });
  const chosenCategory = category || null;
  const categoryDetails = cleanCategoryDetails(chosenCategory, req.body.category_details);
  const missing = missingCategoryFields(chosenCategory, categoryDetails);
  if (missing.length) return res.status(400).json({ error: `Fill in: ${missing.join(', ')}` });
  const givenIncident = parseIncidentType(incident_type) || mapped?.incident_type || null;
  const parsedIncident = chosenCategory && mapped?.category === chosenCategory
    ? mapped.incident_type
    : chosenCategory
    ? incidentTypeForCategory(chosenCategory, givenIncident)
    : (givenIncident || 'issue');
  const settings = await store.getSettings().catch(() => null);
  const modCode = normalizeModuleCode(module_code || epbt_module, settings?.epbt_modules);
  const assignee = assigneeId ? people.find((p) => Number(p.id) === assigneeId) : null;
  const l1Label = assignee?.name ? `CTSB | ${assignee.name}` : (canEditTicket ? personLabelFromUser(req.user) : null);

  const c360No = canEditTicket ? normalizeC360TicketNo(external_ticket_ref) : null;
  const externalRef = c360No || (canEditTicket ? external_ticket_ref : null);
  const helpdeskNo = issueTicketNo({ external_ticket_ref: externalRef });
  if (helpdeskNo && await store.isTicketNoTaken(helpdeskNo)) {
    return res.status(409).json({ error: `Ticket ${helpdeskNo} already exists` });
  }

  const sent = canEditTicket ? parseSubmittedAt(req.body.submitted_at) : { value: null };
  if (sent.error) return res.status(400).json({ error: sent.error });
  const loggedAt = new Date().toISOString();

  let id;
  try {
    id = await store.addIssue({
    ...(helpdeskNo ? { ticket_no: helpdeskNo } : {}),
    title: String(title).trim(),
    description: description != null ? String(description) : null,
    priority: ISSUE_PRIORITY_SET.has(priority) ? priority : 'medium',
    severity: ISSUE_SEVERITY_SET.has(severity) ? severity : (ISSUE_PRIORITY_SET.has(priority) ? priority : 'medium'),
    client_priority: ISSUE_PRIORITY_SET.has(priority) ? priority : 'medium',
    client_severity: ISSUE_SEVERITY_SET.has(severity) ? severity : (ISSUE_PRIORITY_SET.has(priority) ? priority : 'medium'),
    submitted_at: sent.value || loggedAt,
    // The assignee's own time starts when the ticket is logged, not when the client sent it.
    assignment_log: assigneeId && sent.value ? [{ person_id: assigneeId, started_at: loggedAt, ended_at: null }] : [],
    category: chosenCategory || mapped?.category || categoryForIncidentType(parsedIncident),
    category_details: categoryDetails,
    incident_type: parsedIncident,
    module_code: modCode,
    epbt_module: epbt_module || moduleLabelForCode(modCode),
    intake_channel: 'helpdesk',
    client_pic: client_pic != null ? String(client_pic).trim() || null : null,
    client_contact: client_contact != null ? String(client_contact).trim() || null : null,
    help_topic: help_topic != null ? String(help_topic).trim() || null : null,
    osticket_status: isLeader && osticket_status != null ? String(osticket_status).trim() || null : null,
    osticket_department: osticket_department != null ? String(osticket_department).trim() || null : null,
    billable,
    source_system: c360No ? 'c360' : source_system != null ? String(source_system).trim() || null : (help_topic ? 'osticket' : 'pmo'),
    action_taken: isLeader && action_taken != null ? String(action_taken) : null,
    issue_attachment_ref: isLeader && issue_attachment_ref != null ? String(issue_attachment_ref).trim() || null : null,
    backlog_ref: isLeader && backlog_ref != null ? String(backlog_ref).trim() || null : null,
    l1_assignee_label: l1Label,
    status: !isLeader
      ? 'open'
      : ISSUE_STATUS_SET.has(status)
        ? status
        : (osticket_status ? mapOsticketStatusToPmo(osticket_status).status : 'open'),
    support_level: isLeader && osticket_status
      ? mapOsticketStatusToPmo(osticket_status).support_level
      : 'L1',
    project_id: project_id != null && project_id !== '' ? +project_id : null,
    client_id: client_id != null && client_id !== '' ? +client_id : null,
    assignee_person_id: assigneeId,
    reporter_user_id: req.user.id,
    external_ticket_ref: externalRef != null ? String(externalRef).trim() : null,
    activity_log: [
      sent.value ? issueEvent(req.user, 'update', 'Logged in PMO') : null,
      assignee ? issueEvent(req.user, 'assign', `Assigned to ${assignee.name}`) : null,
    ].filter(Boolean),
    });
  } catch (e) {
    if (e?.status === 409 || /already exists/i.test(e?.message || '')) {
      return res.status(409).json({ error: e.message });
    }
    throw e;
  }
  const issue = await enrichIssue(await loadIssueById(id), req.user);
  await store.appendAuditLog(req.user, {
    action: 'create',
    target_type: 'issue',
    target_id: id,
    summary: `Created issue ${issue.ticket_no} (${issue.support_level})`,
  });

  // Unassigned tickets stay quiet. The assignee is notified only after someone is assigned.
  Promise.resolve()
    .then(async () => {
      if (issue.assignee_person_id) {
        await notifyAssignee(issue, issue.assignee_person_id, req.user.name, id);
      }
      await tryLinkIssueToBacklogByRef(store, id);
      try { await store.persistToSupabase(); } catch (e) { console.warn('persist:', e.message); }
    })
    .catch((e) => console.warn('issue create side-effects:', e?.message || e));

  res.status(201).json(issue);
});

issuesRouter.put('/:id', async (req, res) => {
  const id = +req.params.id;
  const existing = await loadVisibleIssue(req, res);
  if (!existing) return;
  req.body = req.body || {};
  const people = await store.listPeople();
  const denial = issueUpdateDenial(req.user, existing, req.body, people);
  if (denial) return res.status(403).json({ error: denial });

  const patch = {};
  const linkedBacklog = await store.findBacklogByIssueId(id);
  if (req.body.title !== undefined) {
    patch.title = String(req.body.title).trim();
    if (!patch.title) return res.status(400).json({ error: 'title is required' });
  }
  if (req.body.description !== undefined) patch.description = req.body.description != null ? String(req.body.description) : null;
  if (req.body.status !== undefined) {
    if (!ISSUE_STATUS_SET.has(req.body.status)) return res.status(400).json({ error: 'Invalid status' });
    if (!canAssignIssues(req.user) && req.body.status !== existing.status) {
      if (req.body.status === 'resolved') {
        return res.status(400).json({ error: 'Use Mark solved to resolve this ticket' });
      }
      if (!issueStatusOptions(existing, false).includes(req.body.status)) {
        return res.status(403).json({ error: 'Only the helpdesk leader can close a ticket' });
      }
    }
    if (linkedBacklog) {
      const allowed = linkedIssueStatusOptions(
        existing,
        normalizeBacklogStatus(linkedBacklog.status),
        canAssignIssues(req.user),
      );
      if (!allowed.includes(req.body.status)) {
        return res.status(400).json({
          error: linkedBacklog.task_id
            ? `This ticket follows the task for backlog ${linkedBacklog.ref_no}. Update progress on that task.`
            : `This ticket follows backlog ${linkedBacklog.ref_no}. Update progress there.`,
        });
      }
    }
    patch.status = req.body.status;
  }
  if (req.body.priority !== undefined || req.body.severity !== undefined) {
    if (!canEditHelpdeskTicket(req.user)) {
      return res.status(403).json({ error: 'Only PMO can change the priority' });
    }
    const reason = req.body.classification_reason != null ? String(req.body.classification_reason).trim() : '';
    if (req.body.priority !== undefined) {
      if (!ISSUE_PRIORITY_SET.has(req.body.priority)) return res.status(400).json({ error: 'Invalid priority' });
      patch.priority = req.body.priority;
      // C360 has one priority; severity is kept equal to it.
      if (req.body.severity === undefined && patch.priority !== existing.priority) patch.severity = patch.priority;
    }
    if (req.body.severity !== undefined) {
      if (!ISSUE_SEVERITY_SET.has(req.body.severity)) return res.status(400).json({ error: 'Invalid severity' });
      patch.severity = req.body.severity;
    }
    const nextPriority = patch.priority || existing.priority;
    const nextSeverity = patch.severity || existing.severity || existing.priority;
    const changed = nextPriority !== existing.priority || nextSeverity !== (existing.severity || existing.priority);
    if (changed) {
      if (!reason) return res.status(400).json({ error: 'Enter a reason for the priority change' });
      const log = Array.isArray(existing.classification_log) ? [...existing.classification_log] : [];
      log.push({
        at: new Date().toISOString(),
        user_id: req.user.id,
        user_name: req.user.name,
        from_severity: existing.severity || existing.priority,
        to_severity: nextSeverity,
        from_priority: existing.priority,
        to_priority: nextPriority,
        reason,
      });
      patch.classification_log = log;
    }
  }
  if (req.body.category !== undefined || req.body.incident_type !== undefined || req.body.category_details !== undefined) {
    if (linkedBacklog) {
      return res.status(400).json({ error: `This ticket is already in backlog ${linkedBacklog.ref_no}` });
    }
    if (!canUserPromoteIssueToBacklog(req.user, existing, people)) {
      return res.status(403).json({ error: 'You cannot change the ticket type' });
    }
  }
  if (req.body.category !== undefined) {
    if (req.body.category !== existing.category && !ISSUE_CATEGORY_ACTIVE_SET.has(req.body.category)) {
      return res.status(400).json({ error: 'Choose a category from the C360 list' });
    }
    patch.category = req.body.category;
    patch.incident_type = incidentTypeForCategory(req.body.category, existing.incident_type);
  }
  if (req.body.category_details !== undefined) {
    patch.category_details = mergeCategoryDetails(
      existing.category_details,
      patch.category || existing.category,
      req.body.category_details,
    );
  }
  if (req.body.external_ticket_ref !== undefined) {
    const nextRef = req.body.external_ticket_ref != null ? String(req.body.external_ticket_ref).trim() : '';
    const currentRef = String(existing.external_ticket_ref || '').trim();
    if (nextRef !== currentRef) {
      if (!canEditHelpdeskTicket(req.user)) {
        return res.status(403).json({ error: 'Only the helpdesk leader can set the C360 ticket number' });
      }
      const c360No = normalizeC360TicketNo(nextRef);
      if (!c360No) {
        return res.status(400).json({ error: 'Enter the C360 ticket number, for example EPBT-2026-00045' });
      }
      if (await store.isTicketNoTaken(c360No, { exceptIssueId: id })) {
        return res.status(409).json({ error: `Ticket ${c360No} already exists` });
      }
      if (c360No !== currentRef) {
        patch.external_ticket_ref = c360No;
        patch.source_system = 'c360';
        // A ticket logged with a C360 number uses it as its own number too; an older eT- number stays on record.
        if (currentRef && existing.ticket_no === currentRef) patch.ticket_no = c360No;
      }
    }
  }
  if (req.body.submitted_at !== undefined) {
    const sent = parseSubmittedAt(req.body.submitted_at);
    if (sent.error || !sent.value) {
      return res.status(400).json({ error: sent.error || 'Enter when the client sent the ticket' });
    }
    if (Date.parse(sent.value) !== Date.parse(existing.submitted_at || existing.created_at)) {
      if (existing.status === 'closed') {
        return res.status(400).json({ error: 'This ticket is closed, so its SLA start time cannot be changed' });
      }
      patch.submitted_at = sent.value;
    }
  }
  if (req.body.incident_type !== undefined) {
    const it = parseIncidentType(req.body.incident_type);
    if (!it || !ISSUE_INCIDENT_TYPE_SET.has(it)) return res.status(400).json({ error: 'Invalid incident type' });
    patch.incident_type = it;
    patch.category = categoryForIncidentType(it);
  }
  if (req.body.module_code !== undefined || req.body.epbt_module !== undefined) {
    if (!canEditHelpdeskTicket(req.user)) return res.status(403).json({ error: 'Only PMO can change module' });
    const settings = await store.getSettings().catch(() => null);
    const mc = normalizeModuleCode(req.body.module_code || req.body.epbt_module, settings?.epbt_modules);
    patch.module_code = mc;
    if (req.body.epbt_module !== undefined) patch.epbt_module = req.body.epbt_module != null ? String(req.body.epbt_module).trim() : null;
    else patch.epbt_module = moduleLabelForCode(mc, settings?.epbt_modules);
  }
  if (req.body.intake_channel !== undefined) {
    patch.intake_channel = 'helpdesk';
  }
  if (req.body.client_pic !== undefined) {
    patch.client_pic = req.body.client_pic != null ? String(req.body.client_pic).trim() || null : null;
  }
  if (req.body.client_contact !== undefined) {
    patch.client_contact = req.body.client_contact != null ? String(req.body.client_contact).trim() || null : null;
  }
  if (req.body.help_topic !== undefined) {
    patch.help_topic = req.body.help_topic != null ? String(req.body.help_topic).trim() || null : null;
  }
  if (req.body.osticket_status !== undefined) {
    patch.osticket_status = req.body.osticket_status != null ? String(req.body.osticket_status).trim() || null : null;
  }
  if (req.body.osticket_department !== undefined) {
    patch.osticket_department = req.body.osticket_department != null ? String(req.body.osticket_department).trim() || null : null;
  }
  if (req.body.billable !== undefined) {
    patch.billable = Boolean(req.body.billable);
  }
  if (req.body.source_system !== undefined && !patch.external_ticket_ref) {
    patch.source_system = req.body.source_system != null ? String(req.body.source_system).trim() || null : null;
  }
  if (req.body.action_taken !== undefined) {
    patch.action_taken = req.body.action_taken != null ? String(req.body.action_taken) : null;
  }
  if (req.body.backlog_ref !== undefined) {
    if (!canAssignIssues(req.user)) return res.status(403).json({ error: 'Only PMO can set backlog ref' });
    patch.backlog_ref = req.body.backlog_ref != null ? String(req.body.backlog_ref).trim() || null : null;
  }
  if (req.body.issue_attachment_ref !== undefined) {
    patch.issue_attachment_ref = req.body.issue_attachment_ref != null ? String(req.body.issue_attachment_ref).trim() || null : null;
  }
  if (req.body.resolution_attachment_ref !== undefined) {
    patch.resolution_attachment_ref = req.body.resolution_attachment_ref != null ? String(req.body.resolution_attachment_ref).trim() || null : null;
  }
  if (req.body.project_id !== undefined) {
    if (!canEditHelpdeskTicket(req.user)) {
      return res.status(403).json({ error: 'Only PMO can change project link' });
    }
    patch.project_id = req.body.project_id != null && req.body.project_id !== '' ? +req.body.project_id : null;
    if (linkedBacklog && Number(patch.project_id || 0) !== Number(existing.project_id || 0)
      && Number(patch.project_id || 0) !== Number(linkedBacklog.project_id || 0)) {
      return res.status(400).json({ error: `This ticket is already in backlog ${linkedBacklog.ref_no}. Its project cannot be changed.` });
    }
  }
  if (req.body.client_id !== undefined) {
    if (!canEditHelpdeskTicket(req.user)) {
      return res.status(403).json({ error: 'Only PMO can change client link' });
    }
    patch.client_id = req.body.client_id != null && req.body.client_id !== '' ? +req.body.client_id : null;
  }
  if (req.body.assignee_person_id !== undefined) {
    if (!canEditHelpdeskTicket(req.user)) {
      return res.status(403).json({ error: 'Use Escalate to pass the ticket to another level' });
    }
    patch.assignee_person_id = req.body.assignee_person_id != null && req.body.assignee_person_id !== ''
      ? +req.body.assignee_person_id
      : null;
    if (patch.assignee_person_id != null && !people.some((p) => Number(p.id) === patch.assignee_person_id)) {
      return res.status(400).json({ error: 'Assignee not found' });
    }
    if (
      patch.assignee_person_id != null
      && Number(patch.assignee_person_id) !== Number(existing.assignee_person_id || 0)
      && !isHelpdeskPerson(people.find((p) => Number(p.id) === patch.assignee_person_id))
    ) {
      return res.status(400).json({ error: 'Assignee cannot work helpdesk tickets' });
    }
    if (linkedBacklog && Number(patch.assignee_person_id || 0) !== Number(existing.assignee_person_id || 0)) {
      return res.status(400).json({
        error: linkedBacklog.task_id
          ? `Change the assignee on the task for backlog ${linkedBacklog.ref_no}.`
          : `Change the assignee on backlog ${linkedBacklog.ref_no}.`,
      });
    }
  }
  if (req.body.support_level !== undefined) {
    if (!canAssignIssues(req.user)) {
      return res.status(403).json({ error: 'Use Escalate to change support level' });
    }
    const lvl = String(req.body.support_level).toUpperCase();
    if (!ISSUE_SUPPORT_LEVEL_SET.has(lvl)) return res.status(400).json({ error: 'Invalid support level' });
    patch.support_level = lvl;
  }

  const prevAssignee = existing.assignee_person_id;
  const assigneeChanged = patch.assignee_person_id != null
    && Number(patch.assignee_person_id) !== Number(prevAssignee || 0);
  if (assigneeChanged) {
    const name = people.find((p) => Number(p.id) === patch.assignee_person_id)?.name;
    const level = normalizeSupportLevel(patch.support_level || existing.support_level);
    if (name && level === 'L1') patch.l1_assignee_label = `CTSB | ${name}`;
    if (name && level === 'L2') patch.l2_assignee_label = `CTSB | ${name}`;
  }
  const closing = patch.status === 'closed' && existing.status !== 'closed';
  const reopening = existing.status === 'closed' && patch.status && patch.status !== 'closed';
  const rework = !OPEN_ISSUE_STATUSES.has(existing.status) && OPEN_ISSUE_STATUSES.has(patch.status);
  if (rework) {
    patch.resolution_method = null;
    patch.resolution_notes = null;
  }
  const slaChanged = Boolean(patch.classification_log) || Boolean(patch.submitted_at) || (patch.category && patch.category !== existing.category);
  let settings = null;
  if (closing || reopening || slaChanged) {
    settings = await store.getSettings().catch(() => null);
    Object.assign(patch, slaStamp({ ...existing, ...patch }, settings));
    if (reopening || slaChanged) patch.sla_alert_state = null;
  }
  const events = issueChangeEvents(req.user, existing, patch, people);
  if (events.length) patch.activity_log = appendIssueEvents(existing, events);
  await store.updateIssue(id, patch);

  if (closing && existing.csat_score == null && resolveHelpdeskSlaPolicy(settings || {}).csat.auto_send) {
    const to = clientEmailForIssue({ ...existing, ...patch });
    if (to) {
      const token = await ensureCsatToken(store, existing);
      await sendCsatRequest(existing, token, to).catch((e) => console.warn('csat email:', e.message));
    }
  }

  if (patch.backlog_ref !== undefined) {
    await tryLinkIssueToBacklogByRef(store, id);
  }

  if (linkedBacklog && closing) {
    const current = normalizeBacklogStatus(linkedBacklog.status);
    if (current !== 'closed') {
      await store.updateBacklog(linkedBacklog.id, { status: 'closed' });
      await store.appendAuditLog(req.user, {
        action: 'status',
        target_type: 'backlog',
        target_id: linkedBacklog.id,
        summary: `Backlog ${linkedBacklog.ref_no}: ${current} → closed from ticket ${issueTicketNo(existing)}`,
      });
    }
  }

  let reopenedWork = null;
  if (linkedBacklog && rework) {
    reopenedWork = await reopenLinkedWork(store, linkedBacklog, { actorUser: req.user, ticketNo: issueTicketNo(existing) });
    await logProjectActivity(store, linkedBacklog.project_id, req.user,
      `Reopened ${linkedBacklog.ref_no} from helpdesk ticket ${issueTicketNo(existing)}`);
  }
  if (linkedBacklog && patch.priority && patch.priority !== existing.priority && BACKLOG_PRIORITY_SET.has(patch.priority)) {
    await store.updateBacklog(linkedBacklog.id, { priority: patch.priority });
  }
  if (linkedBacklog && patch.external_ticket_ref) {
    await store.updateBacklog(linkedBacklog.id, { external_ticket_ref: patch.external_ticket_ref });
  }
  if (linkedBacklog && patch.client_id !== undefined) {
    await store.updateBacklog(linkedBacklog.id, { client_id: patch.client_id });
  }

  const issue = await enrichIssue(await loadIssueById(id), req.user);

  await store.appendAuditLog(req.user, {
    action: 'update',
    target_type: 'issue',
    target_id: id,
    summary: `Updated issue ${issue.ticket_no}`,
  });

  Promise.resolve()
    .then(async () => {
      if (assigneeChanged) {
        await notifyAssignee(issue, patch.assignee_person_id, req.user.name, id);
      }

      if (reopenedWork) {
        await notifyLinkedBacklogAssignee(
          store,
          { ...reopenedWork, project_name: issue.project_name },
          issue,
          { actorUser: req.user, reopened: true },
        );
      } else if (patch.status && patch.status !== existing.status) {
        await notifyAssigneeWork(issue, id, {
          actorUserId: req.user.id,
          quiet: !rework,
          title: `${issue.ticket_no} → ${issueStatusLabel(patch.status)}`,
          body: issue.title,
          emailSubject: `C360 Helpdesk: ${issue.ticket_no} status updated`,
          emailIntro: patch.status === 'closed'
            ? 'This ticket has been reviewed and closed.'
            : `Ticket status is now ${issueStatusLabel(patch.status)}. This work needs your action.`,
        });
        if (patch.status === 'resolved') {
          await notifyLeaders(issue, id, {
            actorUserId: req.user.id,
            type: 'issue_status',
            title: `${issue.ticket_no} → ${issueStatusLabel(patch.status)}`,
            body: issue.title,
            emailSubject: `C360 Helpdesk: ${issue.ticket_no} → ${issueStatusLabel(patch.status)}`,
            emailIntro: `Ticket status is now ${issueStatusLabel(patch.status)}. Please review and close it.`,
          });
        }
      }
      try { await store.persistToSupabase(); } catch (e) { console.warn('persist:', e.message); }
    })
    .catch((e) => console.warn('issue update side-effects:', e?.message || e));

  res.json(issue);
});

issuesRouter.post('/:id/escalate', async (req, res) => {
  const id = +req.params.id;
  const existing = await loadIssueById(id);
  if (!existing) return res.status(404).json({ error: 'Issue not found' });
  if (!(await canEscalateIssue(req.user, existing))) {
    return res.status(403).json({ error: 'You cannot escalate this issue' });
  }

  const nextLevel = nextSupportLevel(existing.support_level);
  if (!nextLevel) {
    return res.status(400).json({ error: 'Already at 2nd level — promote to backlog for dev/data work' });
  }

  const people = await store.listPeople();
  const assigneeId = req.body?.assignee_person_id != null && req.body.assignee_person_id !== ''
    ? +req.body.assignee_person_id
    : null;
  if (!assigneeId || !people.some((p) => Number(p.id) === assigneeId)) {
    return res.status(400).json({ error: 'assignee_person_id is required when escalating' });
  }
  if (!isHelpdeskPerson(people.find((p) => Number(p.id) === assigneeId))) {
    return res.status(400).json({ error: 'Assignee cannot work helpdesk tickets' });
  }

  const note = req.body?.note != null ? String(req.body.note).trim() : '';
  const prevLevel = normalizeSupportLevel(existing.support_level);
  const assigneePerson = people.find((p) => Number(p.id) === assigneeId);
  const assigneeLabel = assigneePerson?.name ? `CTSB | ${assigneePerson.name}` : null;

  const escalatePatch = {
    support_level: nextLevel,
    assignee_person_id: assigneeId,
    status: statusAfterEscalation(existing.status),
    activity_log: appendIssueEvents(existing, [issueEvent(
      req.user,
      'escalate',
      `Escalated ${prevLevel} → ${nextLevel} to ${assigneePerson?.name || 'assignee'}`,
      { body: note || null },
    )]),
    resolution_method: null,
    resolution_notes: null,
  };
  if (nextLevel === 'L2') escalatePatch.l2_assignee_label = assigneeLabel;

  await store.updateIssue(id, escalatePatch);

  const issue = await enrichIssue(await loadIssueById(id), req.user);
  await store.appendAuditLog(req.user, {
    action: 'escalate',
    target_type: 'issue',
    target_id: id,
    summary: `Escalated ${issue.ticket_no} from ${prevLevel} to ${nextLevel}`,
  });
  Promise.resolve()
    .then(() => notifyAssignee(issue, assigneeId, req.user.name, id))
    .catch((e) => console.warn('issue escalate side-effects:', e?.message || e));

  try { await store.persistToSupabase(); } catch (e) { console.warn('persist:', e.message); }
  res.json(issue);
});

issuesRouter.post('/:id/resolve', async (req, res) => {
  const id = +req.params.id;
  const existing = await loadIssueById(id);
  if (!existing || !(await canViewIssue(store, req.user, existing))) {
    return res.status(404).json({ error: 'Issue not found' });
  }
  if (!(await canResolveIssue(req.user, existing))) {
    return res.status(403).json({ error: 'You cannot resolve this issue' });
  }

  const method = parseResolutionMethod(req.body?.resolution_method);
  if (!method) {
    return res.status(400).json({ error: 'resolution_method is required (ticket)' });
  }

  const notes = req.body?.resolution_notes != null ? String(req.body.resolution_notes).trim() : '';
  const actionTaken = req.body?.action_taken != null ? String(req.body.action_taken).trim() : '';
  const level = normalizeSupportLevel(existing.support_level);

  await store.updateIssue(id, {
    status: 'resolved',
    resolution_method: method,
    resolution_notes: notes || null,
    action_taken: actionTaken || existing.action_taken || notes || null,
    activity_log: appendIssueEvents(existing, [issueEvent(
      req.user,
      'resolve',
      'Marked solved',
      { body: actionTaken || notes || null },
    )]),
    resolution_attachment_ref: req.body?.resolution_attachment_ref != null
      ? String(req.body.resolution_attachment_ref).trim() || null
      : existing.resolution_attachment_ref,
  });

  const issue = await enrichIssue(await loadIssueById(id), req.user);
  await store.appendAuditLog(req.user, {
    action: 'resolve',
    target_type: 'issue',
    target_id: id,
    summary: `Resolved ${issue.ticket_no} at ${level} via ${method}`,
  });
  Promise.resolve()
    .then(() => notifyLeaders(issue, id, {
      actorUserId: req.user.id,
      type: 'issue_status',
      title: `${issue.ticket_no} → ${issueStatusLabel('resolved')}`,
      body: issue.title,
      emailSubject: `C360 Helpdesk: ${issue.ticket_no} → ${issueStatusLabel('resolved')}`,
      emailIntro: 'The assignee marked this ticket solved. Please review and close it.',
    }))
    .catch((e) => console.warn('issue resolve side-effects:', e?.message || e));

  try { await store.persistToSupabase(); } catch (e) { console.warn('persist:', e.message); }
  res.json(issue);
});

issuesRouter.post('/:id/promote-backlog', validateBody(promoteBacklogSchema), async (req, res) => {
  const id = +req.params.id;
  const issue = await loadIssueById(id);
  if (!issue) return res.status(404).json({ error: 'Issue not found' });

  const people = await store.listPeople();
  if (!canUserPromoteIssueToBacklog(req.user, issue, people)) {
    return res.status(403).json({ error: 'You cannot send this ticket to the project team' });
  }

  if (!isIssueEligibleForBacklogPromote(issue)) {
    return res.status(400).json({
      error: 'Only open tickets can be sent to the project team.',
    });
  }
  const alreadyLinked = await store.findBacklogByIssueId(id);
  if (alreadyLinked) {
    return res.status(400).json({ error: `This ticket is already in backlog ${alreadyLinked.ref_no}` });
  }

  const projectId = req.body?.project_id != null && req.body.project_id !== ''
    ? +req.body.project_id
    : issue.project_id;
  if (!projectId) {
    return res.status(400).json({ error: 'project_id is required — link this issue to a project first' });
  }
  if (!canEditHelpdeskTicket(req.user) && Number(projectId) !== Number(issue.project_id || 0)) {
    const visible = await getVisibleProjectIdSet(store, req.user);
    if (visible && !visible.has(Number(projectId))) {
      return res.status(403).json({ error: 'You cannot promote this ticket into that project' });
    }
  }

  const assigneeId = req.body?.assignee_person_id != null && req.body.assignee_person_id !== ''
    ? +req.body.assignee_person_id
    : null;
  if (!assigneeId || !people.some((p) => Number(p.id) === assigneeId)) {
    return res.status(400).json({ error: 'assignee_person_id is required when promoting to backlog' });
  }
  if (!(await isProjectMember(store, projectId, assigneeId))) {
    return res.status(400).json({ error: NOT_PROJECT_MEMBER });
  }

  const { destination, error: destinationError } = resolveIssuePromoteDestination(
    issue,
    req.body?.destination,
    canChooseWorkDestination(req.user),
  );
  if (destinationError) {
    return res.status(403).json({ error: destinationError });
  }

  const prevIssueAssignee = issue.assignee_person_id;

  let result;
  try {
    result = await promoteIssueToBacklogDurable(store, id, projectId, {
      createdByUserId: req.user.id,
      assigneePersonId: assigneeId,
    });
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }

  const { backlog, created, linked } = result;
  const level = normalizeSupportLevel(issue.support_level);

  if (created && backlog?.id && !backlog.created_by_user_id) {
    await store.updateBacklog(backlog.id, { created_by_user_id: req.user.id });
  }
  const backlogs = await store.listBacklogs();
  let freshBacklog = backlogs.find((b) => Number(b.id) === Number(backlog?.id)) || backlog;
  if (freshBacklog?.id && destination === 'task' && isChangeRequestIssue(issue)
    && !isBacklogWorkDone(normalizeBacklogStatus(freshBacklog.status))
    && (!isChangeRequestBacklogType(freshBacklog.item_type) || freshBacklog.approval_status !== 'approved')) {
    const crPatch = {
      item_type: 'change_request',
      approval_status: 'approved',
      approved_by_user_id: req.user.id,
      approved_at: new Date().toISOString(),
    };
    await store.updateBacklog(freshBacklog.id, crPatch);
    freshBacklog = { ...freshBacklog, ...crPatch };
  } else if (freshBacklog?.id && isChangeRequestBacklogType(freshBacklog.item_type) && !freshBacklog.approval_status) {
    const approval_status = destination === 'task' || freshBacklog.task_id ? 'approved' : 'pending';
    await store.updateBacklog(freshBacklog.id, { approval_status });
    freshBacklog = { ...freshBacklog, approval_status };
  }

  if (issue.id && freshBacklog?.id) {
    await copyAttachments(store, 'issue', issue.id, 'backlog', freshBacklog.id);
  }

  let task = null;
  let taskFailed = false;
  const shouldCreateTask = destination === 'task' && freshBacklog?.id && !freshBacklog.task_id
    && (isChangeRequestIssue(issue) ? shouldAutoCreateTask(freshBacklog) : true);
  if (shouldCreateTask) {
    try {
      const promoted = await createTaskFromBacklog(store, freshBacklog, {
        assigneeId,
        actualHours: freshBacklog.actual_hours ?? null,
      });
      task = promoted.task;
      freshBacklog = promoted.backlog;
      await copyAttachments(store, 'backlog', freshBacklog.id, 'task', task.id)
        .catch((e) => console.warn('helpdesk task attachments:', e?.message || e));
      await logProjectActivity(store, freshBacklog.project_id, req.user,
        `Created task “${freshBacklog.title}” from helpdesk ticket ${issueTicketNo(issue)}`);
    } catch (e) {
      taskFailed = true;
      console.warn('helpdesk → task:', e?.message || e);
    }
  } else if (freshBacklog?.task_id) {
    await store.updateProjectTask(freshBacklog.task_id, { assignee_id: assigneeId });
  }

  await store.appendAuditLog(req.user, {
    action: created ? 'promote' : 'link',
    target_type: 'issue',
    target_id: id,
    summary: created
      ? `Promoted ${level} issue ${issueTicketNo(issue)} to backlog ${freshBacklog.ref_no}`
      : `Linked ${level} issue ${issueTicketNo(issue)} to backlog ${freshBacklog.ref_no}`,
  });

  if (freshBacklog?.assignee_person_id) {
    const project = typeof store.findProjectById === 'function'
      ? await store.findProjectById(freshBacklog.project_id, { includeCover: false }).catch(() => null)
      : null;
    await notifyLinkedBacklogAssignee(
      store,
      { ...freshBacklog, project_name: project?.name },
      issue,
      { actorUser: req.user },
    );
  }

  let updatedIssue = await loadIssueById(id);
  const openSegment = Array.isArray(updatedIssue?.assignment_log)
    ? [...updatedIssue.assignment_log].reverse().find((row) => !row.ended_at)
    : null;
  if (
    updatedIssue
    && Number(updatedIssue.assignee_person_id || 0) !== Number(prevIssueAssignee || 0)
    && Number(openSegment?.person_id || 0) !== Number(updatedIssue.assignee_person_id || 0)
  ) {
    await store.updateIssue(id, { assignee_person_id: prevIssueAssignee });
    await store.updateIssue(id, {
      assignee_person_id: updatedIssue.assignee_person_id,
      status: updatedIssue.status,
    });
    updatedIssue = await loadIssueById(id);
  }
  if (updatedIssue && freshBacklog) {
    const developer = people.find((p) => Number(p.id) === Number(freshBacklog.assignee_person_id));
    await store.patchIssueMeta(id, {
      activity_log: appendIssueEvents(updatedIssue, [issueEvent(
        req.user,
        'promote',
        `${task ? 'Sent to project task via' : 'Promoted to'} backlog ${freshBacklog.ref_no}${developer ? ` (${developer.name})` : ''}`,
      )]),
    });
  }
  if (freshBacklog && isBacklogWorkDone(normalizeBacklogStatus(freshBacklog.status))) {
    await syncIssueFromBacklog(store, freshBacklog, { actorUser: req.user, statusChanged: true });
    updatedIssue = await loadIssueById(id);
  }

  try { await store.persistToSupabase(); } catch (e) { console.warn('persist:', e.message); }
  const projects = await store.listProjects();
  res.status(created ? 201 : 200).json({
    issue: await enrichIssue(updatedIssue, req.user),
    backlog: {
      ...freshBacklog,
      project_name: projects.find((p) => p.id === freshBacklog.project_id)?.name,
    },
    task_id: task?.id ?? null,
    task_failed: taskFailed,
    linked,
    created,
  });
});
