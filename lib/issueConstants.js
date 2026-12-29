/** Labels are the official C360 status names. L1/L2 is who handles the ticket, not a status. */
export const ISSUE_STATUSES = [
  { id: 'open', label: 'Baharu', hint: 'New ticket, work has not started' },
  { id: 'in_progress', label: 'Dalam tindakan', hint: 'L1 or L2 is working on it' },
  { id: 'waiting_agency', label: 'Menunggu', hint: 'Waiting for the client to respond' },
  { id: 'resolved', label: 'Selesai', hint: 'Completed, pending confirmation' },
  { id: 'closed', label: 'Ditutup', hint: 'Ticket closed' },
];

export function issueStatusLabel(id) {
  return ISSUE_STATUSES.find((s) => s.id === id)?.label || String(id || '—');
}

/** C360 names. C360 also shows Segera, which is the same level as Kritikal. */
export const ISSUE_PRIORITIES = [
  { id: 'low', label: 'Rendah' },
  { id: 'medium', label: 'Sederhana' },
  { id: 'high', label: 'Tinggi' },
  { id: 'critical', label: 'Kritikal' },
];

export function issuePriorityLabel(id) {
  return ISSUE_PRIORITIES.find((p) => p.id === id)?.label || String(id || '—');
}

/** Older tickets only. New tickets use one priority, and severity is stored equal to it. */
export const ISSUE_SEVERITIES = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'critical', label: 'Critical' },
];

/** Official C360 ticket types. Their questions are in issueCategoryFields.js. */
export const ISSUE_CATEGORIES = [
  { id: 'defect', label: 'Lapor masalah sistem', hint: 'Sesuatu tidak berfungsi atau memaparkan ralat' },
  { id: 'data', label: 'Pembetulan data', hint: 'Data dalam sistem salah dan perlu dibetulkan' },
  { id: 'access', label: 'Akaun dan akses', hint: 'Akaun baharu, kata laluan atau peranan pengguna' },
  { id: 'change_request', label: 'Permohonan perubahan', hint: 'Fungsi baharu atau perubahan kepada sistem' },
  { id: 'report_check', label: 'Semakan & pembetulan laporan', hint: 'Angka atau maklumat dalam laporan tidak seperti yang sepatutnya' },
  { id: 'data_analysis', label: 'Analisa & pengeluaran data', hint: 'Data atau analisa khas dari sistem, termasuk untuk pihak ketiga' },
];

/** Older tickets only. C360 has no matching type, so new tickets cannot use these. */
export const ISSUE_CATEGORIES_LEGACY = [
  { id: 'support', label: 'Bantuan (lama)' },
  { id: 'infrastructure', label: 'Infrastruktur (lama)' },
  { id: 'other', label: 'Lain-lain (lama)' },
];

const ALL_ISSUE_CATEGORIES = [...ISSUE_CATEGORIES, ...ISSUE_CATEGORIES_LEGACY];

export function issueCategoryLabel(id) {
  return ALL_ISSUE_CATEGORIES.find((c) => c.id === id)?.label || String(id || '—');
}

/** Categories to offer for an existing ticket: the C360 types, plus its own older one. */
export function issueCategoryOptions(current) {
  return ALL_ISSUE_CATEGORIES.filter((c) => c.id === current || ISSUE_CATEGORY_ACTIVE_SET.has(c.id));
}

/** Legacy eTicket incident types */
export const ISSUE_INCIDENT_TYPES = [
  { id: 'bug_defect', label: 'Bug / Defect', category: 'defect' },
  { id: 'inquiry', label: 'Inquiry', category: 'support' },
  { id: 'issue', label: 'Issue', category: 'other' },
  { id: 'change_request', label: 'Change Request', category: 'change_request' },
  { id: 'service_request', label: 'Service Request', category: 'support' },
];

/** Current intake: clients raise a ticket. No WhatsApp, call, or other side channel. */
export const ISSUE_INTAKE_CHANNELS = [
  { id: 'helpdesk', label: 'Client ticket' },
];

/** Historical eTicket mediums kept so old records still display. */
export const ISSUE_INTAKE_CHANNELS_LEGACY = [
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'email', label: 'Email' },
  { id: 'call', label: 'Phone call' },
  { id: 'other', label: 'Other' },
];

const ISSUE_INTAKE_CHANNEL_LABELS = [...ISSUE_INTAKE_CHANNELS, ...ISSUE_INTAKE_CHANNELS_LEGACY];

export { EPBT_MODULES } from './epbtModules.js';

/** L1 = frontline support, L2 = senior support; dev/data work → product backlog (not a third helpdesk level). */
export const ISSUE_SUPPORT_LEVELS = [
  { id: 'L1', label: '1st level', hint: 'Frontline — work the client ticket' },
  { id: 'L2', label: '2nd level', hint: 'Escalated support — still on helpdesk ticket' },
];

/** Helpdesk list filters — backlog replaces legacy L3 in the UI. */
export const HELPDESK_LEVEL_FILTERS = [
  ...ISSUE_SUPPORT_LEVELS,
  { id: 'backlog', label: 'Promoted', hint: 'Promoted to the project backlog for development or data work' },
];

/** Current close-out: record the work on the client ticket. */
export const ISSUE_RESOLUTION_METHODS = [
  { id: 'ticket', label: 'Client ticket' },
];

/** Historical close-out methods kept so old records still display. */
export const ISSUE_RESOLUTION_METHODS_LEGACY = [
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'call', label: 'Phone call' },
  { id: 'email', label: 'Email' },
  { id: 'onsite', label: 'On-site / remote session' },
  { id: 'other', label: 'Other' },
];

const ISSUE_RESOLUTION_METHOD_LABELS = [...ISSUE_RESOLUTION_METHODS, ...ISSUE_RESOLUTION_METHODS_LEGACY];

export const ISSUE_STATUS_SET = new Set(ISSUE_STATUSES.map((s) => s.id));
export const ISSUE_PRIORITY_SET = new Set(ISSUE_PRIORITIES.map((p) => p.id));
export const ISSUE_SEVERITY_SET = new Set(ISSUE_SEVERITIES.map((s) => s.id));
export const ISSUE_CATEGORY_SET = new Set(ALL_ISSUE_CATEGORIES.map((c) => c.id));
export const ISSUE_CATEGORY_ACTIVE_SET = new Set(ISSUE_CATEGORIES.map((c) => c.id));
export const ISSUE_INCIDENT_TYPE_SET = new Set(ISSUE_INCIDENT_TYPES.map((t) => t.id));
export const ISSUE_INTAKE_CHANNEL_SET = new Set(ISSUE_INTAKE_CHANNEL_LABELS.map((c) => c.id));
export const ISSUE_SUPPORT_LEVEL_SET = new Set(['L1', 'L2', 'L3']);
export const ISSUE_RESOLUTION_METHOD_SET = new Set(ISSUE_RESOLUTION_METHOD_LABELS.map((m) => m.id));
export const ISSUE_RESOLUTION_METHOD_ACTIVE_SET = new Set(ISSUE_RESOLUTION_METHODS.map((m) => m.id));

export function resolutionMethodLabel(id) {
  if (!id) return '';
  return ISSUE_RESOLUTION_METHOD_LABELS.find((m) => m.id === id)?.label ?? id;
}

export function incidentTypeLabel(id) {
  if (!id) return '';
  return ISSUE_INCIDENT_TYPES.find((t) => t.id === id)?.label ?? id;
}

export function intakeChannelLabel(id) {
  if (!id) return '';
  return ISSUE_INTAKE_CHANNEL_LABELS.find((c) => c.id === id)?.label ?? id;
}

export function parseIncidentType(value) {
  if (value == null || value === '') return null;
  const raw = String(value).trim();
  const byId = ISSUE_INCIDENT_TYPES.find((t) => t.id === raw.toLowerCase().replace(/\s+/g, '_'));
  if (byId) return byId.id;
  const norm = raw.toLowerCase();
  if (norm.includes('bug') || norm.includes('defect')) return 'bug_defect';
  if (norm.includes('change')) return 'change_request';
  if (norm.includes('service')) return 'service_request';
  if (norm.includes('inquir')) return 'inquiry';
  if (norm === 'issue') return 'issue';
  return ISSUE_INCIDENT_TYPE_SET.has(raw) ? raw : null;
}

export function categoryForIncidentType(incidentType) {
  const t = ISSUE_INCIDENT_TYPES.find((x) => x.id === incidentType);
  return t?.category ?? 'other';
}

export function incidentTypeForCategory(category, currentIncident = null) {
  if (currentIncident && categoryForIncidentType(currentIncident) === category) return currentIncident;
  const map = {
    defect: 'bug_defect',
    change_request: 'change_request',
    support: 'service_request',
    access: 'service_request',
    data: 'issue',
    report_check: 'issue',
    data_analysis: 'service_request',
    infrastructure: 'issue',
    other: 'issue',
  };
  return map[category] || 'issue';
}

export function parseIntakeChannel(value) {
  if (value == null || value === '') return null;
  const v = String(value).trim().toLowerCase();
  if (v.includes('whatsapp')) return 'whatsapp';
  if (v.includes('helpdesk')) return 'helpdesk';
  if (v.includes('email')) return 'email';
  if (v.includes('phone') || v === 'call') return 'call';
  if (ISSUE_INTAKE_CHANNEL_SET.has(v)) return v;
  return 'other';
}
