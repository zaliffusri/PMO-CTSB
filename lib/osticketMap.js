import { categoryForIncidentType, parseIncidentType } from './issueConstants.js';
import { moduleCodeFromLabel, normalizeModuleCode } from './epbtModules.js';

export const OSTICKET_HELP_TOPICS = [
  { id: 'report_module_problem', label: 'Report a Module Problem', incident_type: 'issue', category: 'other' },
  { id: 'report_system_failure', label: 'Report a System Failure', incident_type: 'bug_defect', category: 'defect' },
  { id: 'report_hardware_problem', label: 'Report a Hardware Problem', incident_type: 'issue', category: 'infrastructure' },
  { id: 'demand_modification', label: 'Demand a Modification', incident_type: 'change_request', category: 'change_request' },
  { id: 'demand_new_functionality', label: 'Demand a New Functionality', incident_type: 'change_request', category: 'change_request' },
  { id: 'demand_data', label: 'Demand for Data', incident_type: 'issue', category: 'data' },
  { id: 'demand_training', label: 'Demand for Training', incident_type: 'service_request', category: 'support' },
  { id: 'demand_quotation', label: 'Demand for Quotation', incident_type: 'inquiry', category: 'other' },
  { id: 'general_inquiry', label: 'General Inquiry', incident_type: 'inquiry', category: 'support' },
  { id: 'ask_for_help', label: 'Ask for Help', incident_type: 'inquiry', category: 'support' },
  { id: 'feedback', label: 'Feedback', incident_type: 'inquiry', category: 'other' },
  { id: 'others', label: 'Others', incident_type: 'issue', category: 'other' },
];

export const OSTICKET_STATUSES = [
  { id: 'new_not_attributed', label: 'NEW - Not Attributed', pmo_status: 'open', support_level: 'L1' },
  { id: 'msc_open', label: 'MSC - Open', pmo_status: 'open', support_level: 'L1' },
  { id: 'msc_acknowledged', label: 'MSC - Acknowledged', pmo_status: 'in_progress', support_level: 'L1' },
  { id: 'pbt_awaiting_response', label: 'PBT - Awaiting Response', pmo_status: 'waiting_agency', support_level: null },
  { id: 'ictj_pending', label: 'ICTJ - Pending', pmo_status: 'in_progress', support_level: 'L2' },
  { id: 'ictj_technical_discussion', label: 'ICTJ - Technical Discussion', pmo_status: 'in_progress', support_level: 'L2' },
  { id: 'msc_in_development', label: 'MSC - In Development', pmo_status: 'in_progress', support_level: 'L2' },
  { id: 'msc_in_quality', label: 'MSC - In Quality', pmo_status: 'in_progress', support_level: 'L2' },
  { id: 'msc_in_production', label: 'MSC - In Production', pmo_status: 'resolved', support_level: null },
  { id: 'pending_upgrade', label: 'Pending for Upgrade', pmo_status: 'in_progress', support_level: 'L2' },
  { id: 'resolved', label: 'Resolved', pmo_status: 'resolved', support_level: null },
  { id: 'closed', label: 'Closed', pmo_status: 'closed', support_level: null },
  { id: 'msc_archived', label: 'MSC - Archived', pmo_status: 'closed', support_level: null },
];

export const OSTICKET_DEPARTMENTS = [
  'QA Support',
  'Administrative',
  'System Support',
  'Technical Support',
];

const MODULE_ALIASES = {
  cukai: 'CK',
  lesen: 'LSN',
  penilaian: 'PN',
  kompaun: 'MK',
  sewa: 'SE',
  'sewa pelbagai': 'SP',
  ekutipan: 'EK',
  'pengurusan akaun': 'LA',
  glpost: 'LA',
  'pengurusan bayaran': 'ABB',
  'pengurusan pembelian': 'PROC',
  'pengurusan wang amanah': 'WA',
  'system kaunter': 'KU',
  'bil pelbagai': 'XXX',
  lbs: 'XXX',
  edds: 'XXX',
  'epbt setting': 'XXX',
  'pengurusan aset': 'XXX',
  'pengurusan jejakan pangkalan data': 'XXX',
  'pengurusan nota minta': 'XXX',
  'pengurusan gst': 'XXX',
  'pengurusan pinjaman': 'XXX',
  'perkakasan dan infrastruktur': 'XXX',
  'ebpt3.0 (kewangan)': 'XXX',
  quotation: 'XXX',
  pmo: 'XXX',
  'not attributed': 'XXX',
};

function norm(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function parseHelpTopic(value) {
  if (value == null || value === '') return null;
  const raw = String(value).trim();
  const key = norm(raw);
  return OSTICKET_HELP_TOPICS.find((t) => t.id === raw || norm(t.label) === key) || null;
}

export function helpTopicLabel(value) {
  return parseHelpTopic(value)?.label || (value ? String(value).trim() : '');
}

export function parseOsticketStatus(value) {
  if (value == null || value === '') return null;
  const raw = String(value).trim();
  const key = norm(raw);
  return OSTICKET_STATUSES.find((s) => s.id === raw || norm(s.label) === key) || null;
}

export function osticketStatusLabel(value) {
  return parseOsticketStatus(value)?.label || (value ? String(value).trim() : '');
}

export function mapOsticketPriority(value) {
  const v = norm(value);
  if (!v) return 'medium';
  if (v.includes('emerg') || v === 'critical') return 'critical';
  if (v === 'high') return 'high';
  if (v === 'low') return 'low';
  if (v === 'medium' || v === 'normal') return 'medium';
  return 'medium';
}

export function mapOsticketImportance(value) {
  return mapOsticketPriority(value);
}

export function mapOsticketModule(value, modules) {
  const key = norm(value);
  if (MODULE_ALIASES[key]) return MODULE_ALIASES[key];
  const fromLabel = moduleCodeFromLabel(value, modules);
  if (fromLabel && fromLabel !== 'XXX') return fromLabel;
  return normalizeModuleCode(value, modules);
}

export function mapHelpTopicToIncident(value) {
  const topic = parseHelpTopic(value);
  if (topic) {
    return { incident_type: topic.incident_type, category: topic.category, help_topic: topic.label };
  }
  const incident = parseIncidentType(value) || 'issue';
  return {
    incident_type: incident,
    category: categoryForIncidentType(incident),
    help_topic: value ? String(value).trim() : null,
  };
}

export function mapOsticketStatusToPmo(value, currentLevel = 'L1') {
  const mapped = parseOsticketStatus(value);
  if (!mapped) {
    return { status: 'open', support_level: currentLevel || 'L1', osticket_status: value ? String(value).trim() : null };
  }
  return {
    status: mapped.pmo_status,
    support_level: mapped.support_level || currentLevel || 'L1',
    osticket_status: mapped.label,
  };
}

export function parseBillable(value) {
  if (value === true || value === 1) return true;
  if (value === false || value === 0 || value == null || value === '') return false;
  const v = norm(value);
  return v === 'yes' || v === 'true' || v === '1' || v === 'y';
}

/** Map a future osTicket payload into a PMO issue create body. */
export function mapOsticketTicketToIssue(row = {}, { clientId = null } = {}) {
  const help = mapHelpTopicToIncident(row.help_topic || row.topic || row['Help Topic']);
  const statusMap = mapOsticketStatusToPmo(row.status || row.osticket_status);
  const priority = mapOsticketPriority(row.priority);
  const severity = mapOsticketImportance(row.importance || row.severity || row.priority);
  const moduleCode = mapOsticketModule(row.module || row.epbt_module);
  return {
    title: String(row.subject || row.title || row['Issue Summary'] || '').trim(),
    description: row.message || row.description || row['Issue Details'] || null,
    external_ticket_ref: row.number || row.ticket_number || row.external_ticket_ref || null,
    help_topic: help.help_topic,
    incident_type: help.incident_type,
    category: help.category,
    module_code: moduleCode,
    epbt_module: row.module || row.epbt_module || null,
    priority,
    severity,
    client_priority: priority,
    client_severity: severity,
    intake_channel: 'helpdesk',
    source_system: 'osticket',
    osticket_status: statusMap.osticket_status,
    osticket_department: row.department || row.osticket_department || null,
    status: statusMap.status,
    support_level: statusMap.support_level,
    client_id: clientId,
    client_pic: row.pbt_user || row.client_pic || row['PBT User (pengadu)'] || null,
    client_contact: row.pbt_contact || row.client_contact || row['User Contact (pengadu)'] || null,
    billable: parseBillable(row.billable),
    created_at: row.created_at || row.created || null,
    submitted_at: row.created_at || row.created || null,
  };
}
