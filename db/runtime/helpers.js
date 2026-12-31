import { defaultSettings } from '../../lib/defaultSettings.js';
import { normalizeBacklogStatus } from '../../lib/backlogConstants.js';

export const AUDIT_LOG_MAX = 5000;

/** Values some deployments use for `users_app.status` (NOT NULL in DB). */
export const USER_ROW_STATUSES = new Set(['active', 'inactive', 'pending', 'suspended']);

export function emptyData() {
  return {
    people: [],
    projects: [],
    project_assignments: [],
    activities: [],
    project_tasks: [],
    clients: [],
    client_contacts: [],
    project_clients: [],
    users: [],
    sessions: [],
    settings: defaultSettings(),
    audit_log: [],
    issues: [],
    used_ticket_nos: [],
    notifications: [],
    backlogs: [],
    project_phases: [],
    work_packages: [],
    attachments: [],
    backlog_comments: [],
    task_time_sessions: [],
    activity_teams_events: [],
    raid_items: [],
    task_comments: [],
    project_activity: [],
  };
}

export function nextId(arr) {
  const ids = arr.map((x) => x.id).filter(Boolean);
  return ids.length ? Math.max(...ids) + 1 : 1;
}

/** DB: `active` boolean; some DBs also have `status` text NOT NULL — always set a valid default. */
export function normalizeUserRow(u) {
  if (!u || typeof u !== 'object') return u;
  const raw = u.status != null ? String(u.status).trim().toLowerCase() : '';
  const status = USER_ROW_STATUSES.has(raw) ? raw : 'active';
  return { ...u, active: u.active === false ? false : true, status };
}

export function migrateLegacyClientContacts(snapshot) {
  if (!snapshot.client_contacts) snapshot.client_contacts = [];
  for (const c of snapshot.clients || []) {
    if (!c.contact_name && !c.email && !c.phone) continue;
    const hasContact = snapshot.client_contacts.some((cc) => cc.client_id === c.id);
    if (!hasContact) {
      snapshot.client_contacts.push({
        id: nextId(snapshot.client_contacts),
        client_id: c.id,
        contact_name: c.contact_name || null,
        email: c.email || null,
        phone: c.phone || null,
        created_at: c.created_at || new Date().toISOString(),
      });
    }
    delete c.contact_name;
    delete c.email;
    delete c.phone;
  }
  return snapshot;
}

export function migrateLegacyProjectClients(snapshot) {
  if (!snapshot.project_clients) snapshot.project_clients = [];
  for (const p of snapshot.projects || []) {
    if (p.client_id == null || p.client_id === '') continue;
    const clientId = +p.client_id;
    if (!Number.isFinite(clientId)) continue;
    const exists = snapshot.project_clients.some(
      (pc) => pc.project_id === p.id && pc.client_id === clientId,
    );
    if (!exists) {
      snapshot.project_clients.push({
        id: nextId(snapshot.project_clients),
        project_id: p.id,
        client_id: clientId,
        created_at: p.created_at || new Date().toISOString(),
      });
    }
    delete p.client_id;
  }
  return snapshot;
}

export function companyRowForDb(c) {
  const row = {
    id: c.id,
    name: c.name,
    created_at: c.created_at,
  };
  if (c.short_code !== undefined) row.short_code = c.short_code;
  if (c.logo_url !== undefined) row.logo_url = c.logo_url;
  return row;
}

export function projectRowForDb(p) {
  // Explicit columns only — spreading unknown fields breaks upsert on older schemas.
  const row = {
    id: p.id,
    name: p.name,
    description: p.description ?? null,
    classification: p.classification ?? null,
    engagement_type: p.engagement_type ?? null,
    status: p.status || 'active',
    start_date: p.start_date || null,
    end_date: p.end_date || null,
    tags: Array.isArray(p.tags) ? p.tags : [],
    created_at: p.created_at || new Date().toISOString(),
  };
  if (p.short_code !== undefined) {
    row.short_code = p.short_code != null && String(p.short_code).trim()
      ? String(p.short_code).trim().toUpperCase()
      : null;
  }
  if (p.baseline_end_date !== undefined) {
    row.baseline_end_date = p.baseline_end_date || null;
  }
  if (p.eot_log !== undefined) {
    row.eot_log = Array.isArray(p.eot_log) ? p.eot_log : [];
  }
  if (p.contract_ref) {
    row.contract_ref = String(p.contract_ref).trim();
  }
  if (p.program_name !== undefined) {
    row.program_name = p.program_name != null && String(p.program_name).trim()
      ? String(p.program_name).trim()
      : null;
  }
  return row;
}

export function normalizeBacklogRows(rows) {
  return (rows || []).map((b) => ({
    ...b,
    status: normalizeBacklogStatus(b.status),
  }));
}
