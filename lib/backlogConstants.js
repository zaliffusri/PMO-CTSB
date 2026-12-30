import { ISSUE_CATEGORIES } from './issueConstants.js';

/** Same types and labels as helpdesk C360. */
export const BACKLOG_TYPES = ISSUE_CATEGORIES.map(({ id, label, hint }) => ({ id, label, hint }));

export const DEFAULT_BACKLOG_TYPE = 'defect';

export const BACKLOG_SOURCES = [
  { id: 'scope', label: 'Contract scope' },
  { id: 'helpdesk', label: 'Helpdesk' },
  { id: 'cr', label: 'Approved CR' },
  { id: 'inquiry', label: 'Inquiry' },
  { id: 'recurring', label: 'Recurring' },
  { id: 'manual', label: 'Manual' },
];

/** Workflow statuses aligned with helpdesk / eTicket practice. */
export const BACKLOG_STATUSES = [
  { id: 'open', label: 'Open', hint: 'Queued — not started' },
  { id: 'in_progress', label: 'In progress', hint: 'Assignee is working on it' },
  { id: 'fixed', label: 'Fixed', hint: 'Work complete — awaiting verification or closure' },
  { id: 'closed', label: 'Closed', hint: 'Verified or no further action' },
];

export const BACKLOG_PRIORITIES = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'critical', label: 'Critical' },
];

export const BACKLOG_TYPE_SET = new Set(BACKLOG_TYPES.map((t) => t.id));
export const BACKLOG_SOURCE_SET = new Set(BACKLOG_SOURCES.map((s) => s.id));
export const BACKLOG_STATUS_SET = new Set(BACKLOG_STATUSES.map((s) => s.id));
export const BACKLOG_PRIORITY_SET = new Set(BACKLOG_PRIORITIES.map((p) => p.id));

export const OPEN_BACKLOG_STATUSES = new Set(['open', 'in_progress']);

const LEGACY_STATUS_MAP = {
  new: 'open',
  triaged: 'open',
  approved: 'open',
  in_sprint: 'in_progress',
  done: 'fixed',
  rejected: 'closed',
};

/** Map older backlog and helpdesk type ids onto the C360 catalog. */
const LEGACY_TYPE_MAP = {
  inquiry: 'data_analysis',
  support: 'data_analysis',
  issue: 'defect',
  bug: 'defect',
  bug_defect: 'defect',
  'bug/defect': 'defect',
  other: 'defect',
  scope: 'defect',
  recurring: 'defect',
  cr: 'change_request',
  changes: 'change_request',
  enhancement: 'change_request',
  golive: 'change_request',
  'go-live': 'change_request',
  go_live: 'change_request',
  infrastructure: 'change_request',
};

export function normalizeBacklogStatus(status) {
  const s = String(status || 'open').toLowerCase();
  if (BACKLOG_STATUS_SET.has(s)) return s;
  return LEGACY_STATUS_MAP[s] || 'open';
}

export function normalizeBacklogType(type) {
  const raw = String(type || DEFAULT_BACKLOG_TYPE).trim().toLowerCase();
  if (BACKLOG_TYPE_SET.has(raw)) return raw;
  if (LEGACY_TYPE_MAP[raw]) return LEGACY_TYPE_MAP[raw];
  return DEFAULT_BACKLOG_TYPE;
}

export function isChangeRequestBacklogType(type) {
  return normalizeBacklogType(type) === 'change_request';
}

export function backlogStatusLabel(status) {
  const id = normalizeBacklogStatus(status);
  return BACKLOG_STATUSES.find((s) => s.id === id)?.label || id;
}

export function backlogTypeLabel(type) {
  const id = normalizeBacklogType(type);
  return BACKLOG_TYPES.find((t) => t.id === id)?.label || id;
}

export function backlogStatusTone(status) {
  const id = normalizeBacklogStatus(status);
  const map = {
    open: 'open',
    in_progress: 'progress',
    fixed: 'fixed',
    closed: 'closed',
  };
  return map[id] || 'open';
}

export function issueCategoryToBacklogType(category) {
  return normalizeBacklogType(category);
}

export function issueCategoryToBacklogSource(category) {
  if (category === 'change_request') return 'cr';
  if (category === 'support' || category === 'access' || category === 'data_analysis') return 'inquiry';
  return 'helpdesk';
}
