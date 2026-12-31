import { nextEticketNo } from '../../lib/issueTicketNo.js';
import {
  issueUsesTicketNo,
  normalizeHelpdeskTicketNo,
  ticketNosFromAuditSummary,
  ticketNosFromIssue,
} from '../../lib/helpdeskTicketNos.js';
import { normalizeModuleCode, moduleLabelForCode } from '../../lib/epbtModules.js';
import {
  parseIncidentType,
  categoryForIncidentType,
  parseIntakeChannel,
  ISSUE_INCIDENT_TYPE_SET,
  ISSUE_INTAKE_CHANNEL_SET,
} from '../../lib/issueConstants.js';
import { cleanExternalTicketRef, normalizeBacklogRef } from '../../lib/issueBacklogLink.js';
import { applyIssueClockPatch, stampIssueSla } from '../../lib/issueSla.js';
import {
  helpTopicLabel,
  mapHelpTopicToIncident,
  osticketStatusLabel,
  parseBillable,
} from '../../lib/osticketMap.js';
import { nextId } from '../runtime/helpers.js';
import { isDbMode, dbSelect, dbInsert, dbUpdate, dbUpdateWhere, dbDelete, dbDeleteWhere, dbUpsert, requireSupabase } from '../runtime/query.js';

const ISSUE_PAGE_SIZE = 1000;

export function createIssuesRepository(ctx, getStore) {
  const { getData, save } = ctx;

  async function listIssues(filters = {}) {
    const columns = filters.columns || '*';
    if (!isDbMode()) {
      const rows = [...(getData().issues || [])];
      if (columns === '*') return rows;
      const keys = columns.split(',').map((k) => k.trim()).filter(Boolean);
      return rows.map((row) => {
        const slim = {};
        for (const key of keys) slim[key] = row[key];
        return slim;
      });
    }

    const sb = requireSupabase();
    const all = [];
    for (let from = 0; ; from += ISSUE_PAGE_SIZE) {
      const { data, error } = await sb
        .from('issues_app')
        .select(columns)
        .order('id')
        .range(from, from + ISSUE_PAGE_SIZE - 1);
      if (error) {
        const msg = String(error.message || error);
        if (columns !== '*' && /column|schema cache|PGRST204/i.test(msg)) {
          return listIssues({ ...filters, columns: '*' });
        }
        const retries = Number(filters._schemaRetry || 0);
        if (retries < 3 && /schema cache|Could not find the table|PGRST205/i.test(msg)) {
          await new Promise((resolve) => setTimeout(resolve, 250 * (retries + 1)));
          return listIssues({ ...filters, _schemaRetry: retries + 1 });
        }
        throw error;
      }
      const page = data || [];
      all.push(...page);
      if (page.length < ISSUE_PAGE_SIZE) break;
    }
    return all;
  }

  async function listIssuesByIds(ids = [], { columns = 'id,ticket_no,external_ticket_ref' } = {}) {
    const want = [...new Set((ids || []).map(Number).filter((id) => Number.isFinite(id) && id > 0))];
    if (!want.length) return [];
    if (!isDbMode()) {
      return (getData().issues || []).filter((i) => want.includes(Number(i.id)));
    }
    return dbSelect('issues_app', {
      columns,
      inFilters: { id: want },
      order: 'id',
    });
  }

  return {
    /** @deprecated Prefer listIssues() — sync getter is local-only. */
    get issues() {
      return [...(getData().issues || [])];
    },

    listIssues,
    listIssuesByIds,

    async findIssueById(id) {
      const issueId = Number(id);
      if (!Number.isFinite(issueId)) return null;
      if (!isDbMode()) {
        return (getData().issues || []).find((row) => Number(row.id) === issueId) || null;
      }
      return dbSelect('issues_app', { filters: { id: issueId }, maybeSingle: true });
    },

    async nextIssueTicketNo(moduleCode = 'XXX') {
      const used = await this.listUsedTicketNos();
      if (!isDbMode()) {
        return nextEticketNo(getData().issues, moduleCode, used);
      }
      const rows = await dbSelect('issues_app', { columns: 'ticket_no,external_ticket_ref' });
      return nextEticketNo(rows, moduleCode, used);
    },

    async listUsedTicketNos() {
      await this.ensureUsedTicketNos();
      if (!isDbMode()) {
        return [...new Set((getData().used_ticket_nos || []).map((n) => normalizeHelpdeskTicketNo(n)).filter(Boolean))];
      }
      try {
        const rows = await dbSelect('helpdesk_used_ticket_nos', { columns: 'ticket_no' });
        return [...new Set((rows || []).map((r) => normalizeHelpdeskTicketNo(r.ticket_no)).filter(Boolean))];
      } catch (e) {
        console.warn('listUsedTicketNos fallback:', e?.message || e);
        return [];
      }
    },

    async rememberTicketNos(values = []) {
      const nos = [...new Set((values || []).map((n) => normalizeHelpdeskTicketNo(n)).filter(Boolean))];
      if (!nos.length) return;
      if (!isDbMode()) {
        const data = getData();
        if (!Array.isArray(data.used_ticket_nos)) data.used_ticket_nos = [];
        const have = new Set(data.used_ticket_nos.map((n) => normalizeHelpdeskTicketNo(n)));
        nos.forEach((no) => {
          if (!have.has(no)) data.used_ticket_nos.push(no);
        });
        save();
        return;
      }
      try {
        await dbUpsert(
          'helpdesk_used_ticket_nos',
          nos.map((ticket_no) => ({ ticket_no })),
          { onConflict: 'ticket_no', returning: false },
        );
      } catch (e) {
        console.warn('rememberTicketNos skipped:', e?.message || e);
      }
    },

    async ensureUsedTicketNos() {
      if (this._usedTicketNosReady) return;
      if (!isDbMode()) {
        const data = getData();
        if (!Array.isArray(data.used_ticket_nos)) data.used_ticket_nos = [];
        const seed = [
          ...(data.issues || []).flatMap((issue) => ticketNosFromIssue(issue)),
          ...(data.audit_log || []).flatMap((row) => ticketNosFromAuditSummary(row.summary)),
        ];
        this._usedTicketNosReady = true;
        await this.rememberTicketNos(seed);
        return;
      }
      try {
        const { getPgPool } = await import('../runtime/pgPool.js');
        const pool = getPgPool();
        if (pool) {
          await pool.query(`
            create table if not exists public.helpdesk_used_ticket_nos (
              ticket_no text primary key,
              remembered_at timestamptz not null default now()
            );
            alter table public.helpdesk_used_ticket_nos enable row level security;
          `);
        }
      } catch (e) {
        console.warn('ensureUsedTicketNos table skipped:', e?.message || e);
      }
      try {
        const [issues, audit] = await Promise.all([
          dbSelect('issues_app', { columns: 'ticket_no,external_ticket_ref' }),
          dbSelect('audit_log', { columns: 'summary' }),
        ]);
        const seed = [
          ...(issues || []).flatMap((issue) => ticketNosFromIssue(issue)),
          ...(audit || []).flatMap((row) => ticketNosFromAuditSummary(row.summary)),
        ];
        await this.rememberTicketNos(seed);
      } catch (e) {
        console.warn('ensureUsedTicketNos backfill skipped:', e?.message || e);
      }
      this._usedTicketNosReady = true;
    },

    async findIssueByAnyTicketNo(ticketNo, { exceptIssueId } = {}) {
      const wanted = normalizeHelpdeskTicketNo(ticketNo);
      if (!wanted) return null;
      const rows = !isDbMode()
        ? (getData().issues || [])
        : await dbSelect('issues_app', { order: 'id' });
      return (rows || []).find((issue) => {
        if (exceptIssueId != null && Number(issue.id) === Number(exceptIssueId)) return false;
        return issueUsesTicketNo(issue, wanted);
      }) || null;
    },

    async isTicketNoTaken(ticketNo, { exceptIssueId } = {}) {
      const wanted = normalizeHelpdeskTicketNo(ticketNo);
      if (!wanted) return false;
      const live = await this.findIssueByAnyTicketNo(wanted, { exceptIssueId });
      if (live) return true;
      const used = await this.listUsedTicketNos();
      if (!used.includes(wanted)) return false;
      // A reserved number that still belongs to this same ticket is not a clash.
      if (exceptIssueId != null) {
        const own = await this.findIssueById(exceptIssueId);
        if (own && issueUsesTicketNo(own, wanted)) return false;
      }
      return true;
    },

    async findIssueByTicketNo(ticketNo) {
      if (!ticketNo) return null;
      const q = String(ticketNo).trim().toUpperCase();
      if (!isDbMode()) {
        const data = getData();
        if (!data.issues) return null;
        return data.issues.find((i) => String(i.ticket_no || '').toUpperCase() === q) || null;
      }
      const rows = await dbSelect('issues_app', { order: 'id' });
      return rows.find((i) => String(i.ticket_no || '').toUpperCase() === q) || null;
    },

    async findIssueByExternalTicketRef(ref) {
      if (!ref) return null;
      const q = cleanExternalTicketRef(ref);
      if (!q) return null;
      const qu = q.toUpperCase();
      const match = (i) => {
        const ir = cleanExternalTicketRef(i.external_ticket_ref);
        return ir && ir.toUpperCase() === qu;
      };
      if (!isDbMode()) {
        const data = getData();
        if (!data.issues) return null;
        return data.issues.find(match) || null;
      }
      const rows = await dbSelect('issues_app', { order: 'id' });
      return rows.find(match) || null;
    },

    async findBacklogByRefNo(refNo) {
      if (!refNo) return null;
      const q = normalizeBacklogRef(refNo);
      if (!q) return null;
      if (!isDbMode()) {
        const data = getData();
        if (!data.backlogs) return null;
        return data.backlogs.find((b) => normalizeBacklogRef(b.ref_no) === q) || null;
      }
      const rows = await dbSelect('backlogs_app', { order: 'id' });
      return rows.find((b) => normalizeBacklogRef(b.ref_no) === q) || null;
    },

    async findBacklogByExternalTicketRef(ref) {
      if (!ref) return null;
      const q = cleanExternalTicketRef(ref);
      if (!q) return null;
      const qu = q.toUpperCase();
      const match = (b) => {
        const br = cleanExternalTicketRef(b.external_ticket_ref);
        return br && br.toUpperCase() === qu;
      };
      if (!isDbMode()) {
        const data = getData();
        if (!data.backlogs) return null;
        return data.backlogs.find(match) || null;
      }
      const rows = await dbSelect('backlogs_app', { order: 'id' });
      return rows.find(match) || null;
    },

    async addIssue(row) {
      const store = getStore();
      const now = new Date().toISOString();
      const settings = await store.getSettings().catch(() => null);
      const modules = settings?.epbt_modules;
      const moduleCode = normalizeModuleCode(row.module_code || row.epbt_module, modules);
      const epbtModule = row.epbt_module != null ? String(row.epbt_module).trim() : moduleLabelForCode(moduleCode, modules);
      const helpMapped = row.help_topic ? mapHelpTopicToIncident(row.help_topic) : null;
      const incidentType = row.incident_type && ISSUE_INCIDENT_TYPE_SET.has(row.incident_type)
        ? row.incident_type
        : (helpMapped?.incident_type || parseIncidentType(row.incident_type) || 'issue');
      const intakeChannel = row.intake_channel && ISSUE_INTAKE_CHANNEL_SET.has(row.intake_channel)
        ? row.intake_channel
        : parseIntakeChannel(row.intake_channel);
      const ticket_no = row.ticket_no || await store.nextIssueTicketNo(moduleCode);
      if (await store.isTicketNoTaken(ticket_no) || (row.external_ticket_ref && await store.isTicketNoTaken(row.external_ticket_ref))) {
        const clash = ticket_no || row.external_ticket_ref;
        const err = new Error(`Ticket ${clash} already exists`);
        err.status = 409;
        throw err;
      }
      const issue = {
        ticket_no,
        title: String(row.title || '').trim(),
        description: row.description != null ? String(row.description) : null,
        status: row.status || 'open',
        priority: row.priority || 'medium',
        category: row.category || helpMapped?.category || categoryForIncidentType(incidentType),
        category_details: row.category_details && typeof row.category_details === 'object' ? row.category_details : {},
        incident_type: incidentType,
        module_code: moduleCode,
        epbt_module: epbtModule || null,
        intake_channel: intakeChannel,
        client_pic: row.client_pic != null ? String(row.client_pic).trim() || null : null,
        client_contact: row.client_contact != null ? String(row.client_contact).trim() || null : null,
        help_topic: helpMapped?.help_topic || (row.help_topic != null ? helpTopicLabel(row.help_topic) || String(row.help_topic).trim() || null : null),
        osticket_status: row.osticket_status != null ? osticketStatusLabel(row.osticket_status) || String(row.osticket_status).trim() || null : null,
        osticket_department: row.osticket_department != null ? String(row.osticket_department).trim() || null : null,
        billable: parseBillable(row.billable),
        source_system: row.source_system != null ? String(row.source_system).trim() || null : null,
        action_taken: row.action_taken != null ? String(row.action_taken) : null,
        l1_assignee_label: row.l1_assignee_label != null ? String(row.l1_assignee_label).trim() || null : null,
        l2_assignee_label: row.l2_assignee_label != null ? String(row.l2_assignee_label).trim() || null : null,
        backlog_ref: row.backlog_ref != null ? String(row.backlog_ref).trim() || null : null,
        issue_attachment_ref: row.issue_attachment_ref != null ? String(row.issue_attachment_ref).trim() || null : null,
        resolution_attachment_ref: row.resolution_attachment_ref != null ? String(row.resolution_attachment_ref).trim() || null : null,
        project_id: row.project_id != null && row.project_id !== '' ? +row.project_id : null,
        client_id: row.client_id != null && row.client_id !== '' ? +row.client_id : null,
        reporter_user_id: row.reporter_user_id != null ? +row.reporter_user_id : null,
        assignee_person_id: row.assignee_person_id != null && row.assignee_person_id !== '' ? +row.assignee_person_id : null,
        external_ticket_ref: row.external_ticket_ref != null ? String(row.external_ticket_ref).trim() || null : null,
        support_level: ['L1', 'L2', 'L3'].includes(String(row.support_level || '').toUpperCase())
          ? String(row.support_level).toUpperCase()
          : 'L1',
        resolution_method: row.resolution_method || null,
        resolution_notes: row.resolution_notes != null ? String(row.resolution_notes) : null,
        created_at: row.created_at || now,
        updated_at: row.updated_at || now,
        resolved_at: row.resolved_at || null,
        closed_at: row.closed_at || ((row.status || 'open') === 'closed' ? (row.resolved_at || row.updated_at || now) : null),
        submitted_at: row.submitted_at || row.created_at || now,
        severity: row.severity || row.priority || 'medium',
        client_severity: row.client_severity || row.severity || row.priority || 'medium',
        client_priority: row.client_priority || row.priority || 'medium',
        sla_hours: row.sla_hours != null && row.sla_hours !== '' ? Number(row.sla_hours) : null,
        sla_due_at: row.sla_due_at || null,
        sla_clock: row.sla_clock || null,
        assignment_log: Array.isArray(row.assignment_log) ? row.assignment_log : [],
        classification_log: Array.isArray(row.classification_log) ? row.classification_log : [],
        csat_score: row.csat_score != null && row.csat_score !== '' ? Number(row.csat_score) : null,
        csat_comment: row.csat_comment || null,
        activity_log: Array.isArray(row.activity_log) ? row.activity_log : [],
      };
      Object.assign(issue, stampIssueSla(issue, settings));

      if (!isDbMode()) {
        const data = getData();
        if (!data.issues) data.issues = [];
        const id = nextId(data.issues);
        data.issues.push({ id, ...issue });
        save();
        await store.rememberTicketNos(ticketNosFromIssue(issue));
        return id;
      }
      const saved = await dbInsert('issues_app', issue);
      await store.rememberTicketNos(ticketNosFromIssue(saved || issue));
      return saved.id;
    },

    async findIssueByCsatToken(token) {
      if (!token) return null;
      if (!isDbMode()) {
        return (getData().issues || []).find((row) => row.csat_token === token) || null;
      }
      return dbSelect('issues_app', { filters: { csat_token: token }, maybeSingle: true });
    },

    /** Write bookkeeping fields without touching updated_at or the assignment clock. */
    async patchIssueMeta(id, patch, expect = {}) {
      if (!isDbMode()) {
        const row = (getData().issues || []).find((x) => Number(x.id) === Number(id));
        if (!row) return false;
        for (const [key, value] of Object.entries(expect)) {
          if ((row[key] ?? null) !== (value ?? null)) return false;
        }
        Object.assign(row, patch);
        save();
        return true;
      }
      const rows = await dbUpdateWhere('issues_app', { id: Number(id), ...expect }, patch, { returning: true });
      return rows.length > 0;
    },

    async updateIssue(id, patch) {
      if (!isDbMode()) {
        const data = getData();
        if (!data.issues) data.issues = [];
        const i = data.issues.findIndex((x) => x.id === +id);
        if (i === -1) return false;
        const cur = data.issues[i];
        const stamped = applyIssueClockPatch(cur, patch);
        const next = { ...stamped, updated_at: new Date().toISOString() };
        if (patch.status === 'resolved' || patch.status === 'closed') {
          if (!cur.resolved_at) next.resolved_at = new Date().toISOString();
        }
        if (patch.status === 'open' || patch.status === 'in_progress' || patch.status === 'waiting_agency') {
          next.resolved_at = null;
        }
        data.issues[i] = next;
        save();
        await this.rememberTicketNos(ticketNosFromIssue(next));
        return true;
      }

      const cur = await dbSelect('issues_app', { filters: { id: +id }, maybeSingle: true });
      if (!cur) return false;
      const stamped = applyIssueClockPatch(cur, patch);
      const next = {
        ...patch,
        assignment_log: stamped.assignment_log,
        sla_pause_log: stamped.sla_pause_log,
        closed_at: stamped.closed_at ?? null,
        submitted_at: stamped.submitted_at || cur.submitted_at || cur.created_at,
        severity: stamped.severity || cur.severity || cur.priority || 'medium',
        updated_at: new Date().toISOString(),
      };
      if (patch.status === 'resolved' || patch.status === 'closed') {
        if (!cur.resolved_at) next.resolved_at = new Date().toISOString();
      }
      if (patch.status === 'open' || patch.status === 'in_progress' || patch.status === 'waiting_agency') {
        next.resolved_at = null;
      }
      const saved = await dbUpdate('issues_app', +id, next);
      if (saved) await this.rememberTicketNos([...ticketNosFromIssue(cur), ...ticketNosFromIssue(saved)]);
      return Boolean(saved);
    },

    async deleteIssue(id) {
      const issueId = Number(id);
      if (!Number.isFinite(issueId)) return false;

      if (!isDbMode()) {
        const data = getData();
        if (!data.issues) return false;
        const i = data.issues.findIndex((row) => Number(row.id) === issueId);
        if (i === -1) return false;
        await this.rememberTicketNos(ticketNosFromIssue(data.issues[i]));
        data.issues.splice(i, 1);
        if (data.attachments) {
          data.attachments = data.attachments.filter(
            (a) => !(String(a.entity_type) === 'issue' && Number(a.entity_id) === issueId),
          );
        }
        if (data.notifications) {
          data.notifications = data.notifications.filter(
            (n) => !(String(n.entity_type) === 'issue' && Number(n.entity_id) === issueId),
          );
        }
        save();
        return true;
      }

      const existing = await dbSelect('issues_app', { filters: { id: issueId }, maybeSingle: true });
      if (!existing) return false;
      await this.rememberTicketNos(ticketNosFromIssue(existing));
      try {
        await dbDeleteWhere('attachments_app', { entity_type: 'issue', entity_id: issueId });
      } catch (e) {
        console.warn('deleteIssue attachments cleanup:', e?.message || e);
      }
      try {
        await dbDeleteWhere('notifications_app', { entity_type: 'issue', entity_id: issueId });
      } catch (e) {
        console.warn('deleteIssue notifications cleanup:', e?.message || e);
      }
      await dbDelete('issues_app', issueId);
      return true;
    },
  };
}
