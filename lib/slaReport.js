import { issueCategoryLabel, issuePriorityLabel, issueStatusLabel } from './issueConstants.js';

export function slaCompliance(issue) {
  if (issue?.sla_exempt) return 'Exempt';
  if (!issue?.sla_due_at) return 'No SLA';
  if (issue.sla_breached || issue.sla_closed_breached) return 'Breached';
  return ['resolved', 'closed'].includes(issue.status) ? 'Met' : 'Within SLA';
}

export function slaSummary(issues = []) {
  const counts = { met: 0, breached: 0, within: 0, exempt: 0 };
  for (const issue of issues) {
    const result = slaCompliance(issue);
    if (result === 'Met') counts.met += 1;
    else if (result === 'Breached') counts.breached += 1;
    else if (result === 'Within SLA') counts.within += 1;
    else if (result === 'Exempt') counts.exempt += 1;
  }
  const decided = counts.met + counts.breached;
  return { ...counts, compliance: decided ? Math.round((counts.met / decided) * 100) : null };
}

function hours(minutes) {
  return Math.round(((Number(minutes) || 0) / 60) * 10) / 10;
}

function myt(value) {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
}

export const HELPDESK_REPORT_HEADER = [
  'Ticket', 'Title', 'Status', 'Level', 'Priority', 'Category', 'Module',
  'Project', 'Client', 'Assignee',
  'Submitted (MYT)', 'SLA target (working h)', 'SLA due (MYT)', 'SLA used (working h)', 'Waiting for client',
  'SLA remaining (working h)', 'SLA overdue (working h)', 'SLA result',
  'Transfer time', 'Closed (MYT)', 'Client rating', 'Client comment',
];

export function helpdeskReportRows(issues = []) {
  return issues.map((i) => [
    i.ticket_no,
    i.title,
    issueStatusLabel(i.status),
    i.helpdesk_stage_label || i.support_level || '',
    issuePriorityLabel(i.priority),
    i.category ? issueCategoryLabel(i.category) : '',
    i.module_code || '',
    i.project_name || '',
    i.client_name || '',
    i.assignee_name || '',
    myt(i.submitted_at || i.created_at),
    i.sla_exempt ? '' : (i.sla_hours ?? ''),
    myt(i.sla_due_at),
    hours(i.sla_used_minutes),
    i.sla_waiting_label || '',
    i.sla_exempt || i.status === 'closed' ? '' : hours(i.sla_remaining_minutes),
    hours(i.sla_overdue_minutes),
    slaCompliance(i),
    i.sla_transfer_label || '',
    myt(i.closed_at),
    i.csat_score ?? '',
    i.csat_comment || '',
  ]);
}
