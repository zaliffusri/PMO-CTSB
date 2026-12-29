import { incidentTypeLabel, intakeChannelLabel } from './issueConstants.js';
import { issueTicketNo } from './issueTicketNo.js';
import { c360TicketUrl, normalizeC360TicketNo } from './c360.js';
import { backlogStatusLabel, normalizeBacklogStatus } from './backlogConstants.js';
import { helpTopicLabel, osticketStatusLabel } from './osticketMap.js';
import { moduleLabelForCode } from './epbtModules.js';
import { canUserPromoteIssueToBacklog } from './permissions.js';
import { canCommentOnIssue, canEditIssue } from './issueAccess.js';
import { slaState, resolveHelpdeskSlaPolicy } from './sla.js';
import { contributionSummary, normalizeSeverity } from './issueSla.js';
import {
  OPEN_ISSUE_STATUSES,
  normalizeSupportLevel,
  isIssueEligibleForBacklogPromote,
  helpdeskStageForIssue,
} from './issueWorkflow.js';

function indexById(rows = []) {
  const map = new Map();
  for (const row of rows || []) {
    if (row?.id == null) continue;
    map.set(Number(row.id), row);
  }
  return map;
}

export function backlogByIssueId(backlogs = []) {
  const map = new Map();
  for (const row of backlogs || []) {
    if (row?.issue_id == null || row.issue_id === '') continue;
    const issueId = Number(row.issue_id);
    if (!Number.isFinite(issueId) || map.has(issueId)) continue;
    map.set(issueId, row);
  }
  return map;
}

export function enrichIssueFromContext(issue, ctx, user = null) {
  const project = issue.project_id ? ctx.projectsById.get(Number(issue.project_id)) : null;
  const client = issue.client_id ? ctx.clientsById.get(Number(issue.client_id)) : null;
  const assignee = issue.assignee_person_id
    ? ctx.peopleById.get(Number(issue.assignee_person_id))
    : null;
  const reporter = issue.reporter_user_id
    ? ctx.usersById.get(Number(issue.reporter_user_id))
    : null;
  const backlog = ctx.backlogsByIssueId.get(Number(issue.id)) || null;
  const level = normalizeSupportLevel(issue.support_level);
  const stage = helpdeskStageForIssue(issue, backlog);
  const backlogRef = backlog?.ref_no || issue.backlog_ref || null;
  const eligibleForBacklog = isIssueEligibleForBacklogPromote(issue) && !backlog;
  const canPromote = user
    ? eligibleForBacklog && canUserPromoteIssueToBacklog(user, issue, ctx.people)
    : eligibleForBacklog;
  const canReclassify = Boolean(user) && !backlog && OPEN_ISSUE_STATUSES.has(issue.status)
    && canUserPromoteIssueToBacklog(user, issue, ctx.people);
  const backlogStatus = backlog ? normalizeBacklogStatus(backlog.status) : null;
  const severity = normalizeSeverity(issue.severity, issue.priority || 'medium');
  const slaIssue = { ...issue, severity };
  const policy = ctx.slaPolicy;
  const { activity_log: _activity, csat_token: csatToken, sla_alert_state: _alert, ...fields } = issue;

  return {
    ...fields,
    csat_pending: Boolean(csatToken) && issue.csat_score == null,
    can_edit: Boolean(user) && canEditIssue(user, issue, ctx.people),
    can_comment: Boolean(user) && canCommentOnIssue(user, issue, ctx.people),
    severity,
    client_severity: issue.client_severity || severity,
    client_priority: issue.client_priority || issue.priority || 'medium',
    submitted_at: issue.submitted_at || issue.created_at || null,
    support_level: level,
    support_level_label: stage.label,
    helpdesk_stage: stage.code,
    helpdesk_stage_label: stage.label,
    incident_type_label: incidentTypeLabel(issue.incident_type),
    intake_channel_label: intakeChannelLabel(issue.intake_channel),
    help_topic_label: helpTopicLabel(issue.help_topic) || null,
    osticket_status_label: osticketStatusLabel(issue.osticket_status) || null,
    billable: Boolean(issue.billable),
    ticket_no: issueTicketNo(issue),
    client_ticket_no: issueTicketNo(issue),
    pmo_ticket_no: issue.ticket_no && issue.ticket_no !== issueTicketNo(issue) ? issue.ticket_no : null,
    c360_ticket_no: normalizeC360TicketNo(issue.external_ticket_ref),
    c360_url: c360TicketUrl(issue.external_ticket_ref, policy?.c360_url),
    epbt_module_label: issue.epbt_module || moduleLabelForCode(issue.module_code),
    project_name: project?.name ?? null,
    client_name: client?.name ?? null,
    client_short_code: client?.short_code ?? null,
    assignee_name: assignee?.name ?? null,
    reporter_name: reporter?.name ?? null,
    backlog_ref: backlogRef,
    backlog_id: backlog?.id ?? null,
    backlog_project_id: backlog?.project_id ?? null,
    backlog_task_id: backlog?.task_id ?? null,
    backlog_status: backlogStatus,
    backlog_status_label: backlogStatus ? backlogStatusLabel(backlogStatus) : null,
    can_promote_backlog: canPromote,
    can_reclassify: canReclassify,
    ...slaState(slaIssue, Date.now(), policy),
    ...contributionSummary(slaIssue, ctx.peopleById, policy ? { policy } : {}),
  };
}

export async function loadIssueEnrichmentContext(store, issues = []) {
  const reporterIds = [
    ...new Set(
      (issues || [])
        .map((issue) => Number(issue.reporter_user_id))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];

  const [projects, clients, people, users, backlogs, settings] = await Promise.all([
    store.listProjects(),
    store.listClients(),
    store.listPeople(),
    reporterIds.length && typeof store.listUsersByIds === 'function'
      ? store.listUsersByIds(reporterIds)
      : store.listUsers(),
    store.listBacklogs({ columns: 'id,issue_id,ref_no,project_id,status,task_id' }).catch(() => store.listBacklogs()),
    store.getSettings().catch(() => null),
  ]);

  return {
    people: people || [],
    projectsById: indexById(projects),
    clientsById: indexById(clients),
    peopleById: indexById(people),
    usersById: indexById(users),
    backlogsByIssueId: backlogByIssueId(backlogs),
    slaPolicy: resolveHelpdeskSlaPolicy(settings || {}),
  };
}

export async function enrichIssues(store, issues = [], user = null) {
  const rows = Array.isArray(issues) ? issues : [];
  if (!rows.length) return [];
  const ctx = await loadIssueEnrichmentContext(store, rows);
  return rows.map((issue) => enrichIssueFromContext(issue, ctx, user));
}
