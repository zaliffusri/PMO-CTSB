import { issueCategoryLabel, issuePriorityLabel, issueStatusLabel } from './issueConstants.js';

const MAX_EVENTS = 300;

export function issueEvent(actor, type, summary, extra = {}) {
  return {
    at: new Date().toISOString(),
    type,
    user_id: actor?.id ?? null,
    user_name: actor?.name || 'System',
    summary,
    ...extra,
  };
}

export function appendIssueEvents(issue, events = []) {
  const log = Array.isArray(issue?.activity_log) ? issue.activity_log : [];
  return [...log, ...events.filter(Boolean)].slice(-MAX_EVENTS);
}

function malaysiaTime(value) {
  return new Date(value).toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short' });
}

function personName(people, id) {
  if (id == null || id === '') return 'Unassigned';
  return people.find((p) => Number(p.id) === Number(id))?.name || `Person ${id}`;
}

/** History entries for the meaningful fields changed by a patch. */
export function issueChangeEvents(actor, before, patch, people = []) {
  const events = [];
  if (patch.status !== undefined && patch.status !== before.status) {
    events.push(issueEvent(actor, 'status', `Status: ${issueStatusLabel(before.status)} → ${issueStatusLabel(patch.status)}`));
  }
  if (patch.external_ticket_ref !== undefined && patch.external_ticket_ref !== before.external_ticket_ref) {
    const from = before.external_ticket_ref || before.ticket_no;
    events.push(issueEvent(actor, 'update', `C360 ticket no.: ${from ? `${from} → ` : ''}${patch.external_ticket_ref}`));
  }
  if (patch.submitted_at !== undefined && patch.submitted_at !== before.submitted_at) {
    const from = before.submitted_at || before.created_at;
    events.push(issueEvent(actor, 'update', `Client sent: ${from ? `${malaysiaTime(from)} → ` : ''}${malaysiaTime(patch.submitted_at)}`));
  }
  if (patch.assignee_person_id !== undefined
    && Number(patch.assignee_person_id || 0) !== Number(before.assignee_person_id || 0)) {
    events.push(issueEvent(
      actor,
      'assign',
      `Assignee: ${personName(people, before.assignee_person_id)} → ${personName(people, patch.assignee_person_id)}`,
    ));
  }
  if (patch.category !== undefined && patch.category !== before.category) {
    events.push(issueEvent(actor, 'category', `Category: ${issueCategoryLabel(before.category)} → ${issueCategoryLabel(patch.category)}`));
  }
  if (patch.project_id !== undefined && Number(patch.project_id || 0) !== Number(before.project_id || 0)) {
    events.push(issueEvent(actor, 'update', 'Project link changed'));
  }
  if (patch.client_id !== undefined && Number(patch.client_id || 0) !== Number(before.client_id || 0)) {
    events.push(issueEvent(actor, 'update', 'Client link changed'));
  }
  return events;
}

/** Combined timeline, newest first. */
export function buildIssueTimeline(issue, { people = [], reporterName = null } = {}) {
  const log = Array.isArray(issue?.activity_log) ? issue.activity_log : [];
  const items = log.map((row, index) => ({ id: `e${index}`, ...row }));

  items.push({
    id: 'created',
    at: issue.submitted_at || issue.created_at,
    type: 'created',
    user_name: reporterName || issue.client_pic || 'Client',
    summary: 'Ticket created',
  });

  (Array.isArray(issue.classification_log) ? issue.classification_log : []).forEach((row, index) => {
    const parts = [];
    // New tickets keep severity equal to priority, so only show it when it was reviewed on its own.
    if (row.from_severity !== row.to_severity && row.to_severity !== row.to_priority) {
      parts.push(`Severity ${row.from_severity} → ${row.to_severity}`);
    }
    if (row.from_priority !== row.to_priority) {
      parts.push(`Priority ${issuePriorityLabel(row.from_priority)} → ${issuePriorityLabel(row.to_priority)}`);
    }
    items.push({
      id: `c${index}`,
      at: row.at,
      type: 'classification',
      user_name: row.user_name || 'Leader',
      summary: parts.join(' · ') || 'Classification reviewed',
      body: row.reason || null,
    });
  });

  // Older tickets only recorded hand-offs in the assignment clock.
  const firstLogged = log.length ? Math.min(...log.map((row) => Date.parse(row.at) || Infinity)) : Infinity;
  (Array.isArray(issue.assignment_log) ? issue.assignment_log : []).forEach((row, index) => {
    const at = Date.parse(row.started_at);
    if (!Number.isFinite(at) || at >= firstLogged - 5000) return;
    items.push({
      id: `a${index}`,
      at: row.started_at,
      type: 'assign',
      user_name: 'Helpdesk',
      summary: `Assigned to ${personName(people, row.person_id)}`,
    });
  });

  return items
    .filter((row) => row.at)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
