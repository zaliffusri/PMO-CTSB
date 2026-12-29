/**
 * Stateless projects repository — Supabase when configured, in-memory when ALLOW_LOCAL_STORE only.
 * Table: projects (+ project_clients on delete / client link)
 */
import { nextId, projectRowForDb } from '../runtime/helpers.js';
import { formatClientNames, normalizeProjectClientIds } from '../../lib/projectClients.js';
import {
  isDbMode,
  dbSelect,
  dbInsert,
  dbUpdate,
  dbDelete,
  dbDeleteWhere,
  requireSupabase,
} from '../runtime/query.js';

const DEFAULT_PROJECTS_LIMIT = 500;
const MAX_PROJECTS_LIMIT = 2000;

/** Prefer richer columns; fall back when production schema is behind migrations. */
const PROJECT_LITE_COLUMN_CANDIDATES = [
  'id,name,short_code,description,classification,engagement_type,program_name,contract_ref,status,start_date,end_date,baseline_end_date,eot_log,tags,created_at',
  'id,name,short_code,description,classification,engagement_type,program_name,status,start_date,end_date,baseline_end_date,eot_log,tags,created_at',
  'id,name,short_code,description,classification,engagement_type,status,start_date,end_date,baseline_end_date,eot_log,tags,created_at',
  'id,name,short_code,description,classification,engagement_type,status,start_date,end_date,tags,created_at',
  'id,name,description,classification,engagement_type,status,start_date,end_date,tags,created_at',
  'id,name,description,engagement_type,status,start_date,end_date,tags,created_at',
  'id,name,description,classification,status,start_date,end_date,tags,created_at',
  'id,name,description,status,start_date,end_date,tags,created_at',
  'id,name,description,status,start_date,end_date,created_at',
  'id,name,description,status,created_at',
  'id,name,status,created_at',
];

function isMissingColumnError(err) {
  const msg = String(err?.message || err || '');
  return /schema cache|PGRST204|does not exist|column .* does not exist/i.test(msg);
}

let cachedProjectLiteColumns = null;

function clearProjectLiteColumnsCache() {
  cachedProjectLiteColumns = null;
}

/** Best-effort DDL so optional project columns exist on older production DBs.
 * Must stay fast on the create hot path — never sleep, never build indexes here.
 */
async function ensureProjectsOptionalColumns() {
  try {
    const { getPgPool } = await import('../runtime/pgPool.js');
    const pool = getPgPool();
    if (!pool) return false;
    const client = await pool.connect();
    try {
      await client.query('SET statement_timeout = 4000');
      await client.query(`
        alter table public.projects add column if not exists engagement_type text;
        alter table public.projects add column if not exists classification text;
        alter table public.projects add column if not exists short_code text;
        alter table public.projects add column if not exists baseline_end_date date;
        alter table public.projects add column if not exists eot_log jsonb not null default '[]'::jsonb;
        alter table public.projects add column if not exists program_name text;
        alter table public.projects add column if not exists contract_ref text;
      `);
      try {
        await client.query("NOTIFY pgrst, 'reload schema'");
      } catch {
        /* best-effort PostgREST cache reload */
      }
    } finally {
      client.release();
    }
    clearProjectLiteColumnsCache();
    return true;
  } catch (e) {
    console.warn('ensureProjectsOptionalColumns failed:', e?.message || e);
    return false;
  }
}

async function selectProjectsLite({ filters = undefined, maybeSingle = false, order = 'id' } = {}) {
  const candidates = cachedProjectLiteColumns
    ? [cachedProjectLiteColumns, ...PROJECT_LITE_COLUMN_CANDIDATES.filter((c) => c !== cachedProjectLiteColumns)]
    : PROJECT_LITE_COLUMN_CANDIDATES;

  let lastError;
  for (const columns of candidates) {
    try {
      const data = await dbSelect('projects', {
        columns,
        filters,
        maybeSingle,
        order: maybeSingle ? null : order,
      });
      cachedProjectLiteColumns = columns;
      return data;
    } catch (e) {
      lastError = e;
      if (isMissingColumnError(e)) {
        if (cachedProjectLiteColumns === columns) cachedProjectLiteColumns = null;
        continue;
      }
      throw e;
    }
  }
  throw lastError;
}

function stripProjectTags(project) {
  if (!project || typeof project !== 'object') return project;
  const { tags: _tags, ...rest } = project;
  return rest;
}

/**
 * Enrich projects with clients + member_count using a few batched queries (no per-project N+1).
 * DB mode only.
 */
async function enrichProjectsBatched(projects) {
  const list = Array.isArray(projects) ? projects : [];
  if (!list.length) return [];

  const projectIds = list.map((p) => Number(p.id)).filter((id) => Number.isFinite(id));
  let links = [];
  let clients = [];
  let assignmentRows = [];
  try {
    links = projectIds.length
      ? await dbSelect('project_clients', { inFilters: { project_id: projectIds } })
      : [];
  } catch (e) {
    console.warn('enrichProjectsBatched: project_clients unavailable', e?.message || e);
  }
  try {
    const clientIds = [...new Set(links.map((l) => Number(l.client_id)).filter(Number.isFinite))];
    clients = clientIds.length
      ? await dbSelect('clients', { inFilters: { id: clientIds } })
      : [];
  } catch (e) {
    console.warn('enrichProjectsBatched: clients unavailable', e?.message || e);
  }
  try {
    assignmentRows = projectIds.length
      ? await dbSelect('project_assignments', {
        columns: 'id,project_id',
        inFilters: { project_id: projectIds },
      })
      : [];
  } catch (e) {
    console.warn('enrichProjectsBatched: project_assignments unavailable', e?.message || e);
  }

  const clientById = new Map((clients || []).map((c) => [Number(c.id), c]));
  const clientsByProject = new Map();
  for (const link of links || []) {
    const pid = Number(link.project_id);
    const client = clientById.get(Number(link.client_id));
    if (!client) continue;
    if (!clientsByProject.has(pid)) clientsByProject.set(pid, []);
    clientsByProject.get(pid).push(client);
  }
  for (const [, arr] of clientsByProject) {
    arr.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }

  const memberCountByProject = new Map();
  for (const a of assignmentRows || []) {
    const pid = Number(a.project_id);
    memberCountByProject.set(pid, (memberCountByProject.get(pid) || 0) + 1);
  }

  return list.map((p) => {
    const pid = Number(p.id);
    const projectClients = clientsByProject.get(pid) || [];
    const client_ids = projectClients.map((c) => c.id);
    return {
      ...stripProjectTags(p),
      clients: projectClients,
      client_ids,
      client_name: formatClientNames(projectClients),
      client_id: client_ids[0] ?? null,
      member_count: memberCountByProject.get(pid) || 0,
    };
  });
}

export function createProjectsRepository(ctx, getStore) {
  const { getData, save } = ctx;

  async function listProjects() {
    if (!isDbMode()) return [...getData().projects];
    // Never SELECT * — cover_image_url data URLs blow up Vercel timeouts on list/enrich paths.
    return selectProjectsLite({ order: 'id' });
  }

  /**
   * Fast list for GET /api/projects — RPC when available, else batched selects.
   * @param {{ limit?: number, offset?: number }} opts
   */
  async function listProjectsEnriched({ limit = DEFAULT_PROJECTS_LIMIT, offset = 0 } = {}) {
    const lim = Math.max(1, Math.min(Number(limit) || DEFAULT_PROJECTS_LIMIT, MAX_PROJECTS_LIMIT));
    const off = Math.max(0, Number(offset) || 0);

    if (!isDbMode()) {
      const projects = [...getData().projects]
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .slice(off, off + lim);
      const links = (getData().project_clients || []).filter((pc) =>
        projects.some((p) => Number(p.id) === Number(pc.project_id)),
      );
      const clients = getData().clients || [];
      const clientById = new Map(clients.map((c) => [Number(c.id), c]));
      const clientsByProject = new Map();
      for (const link of links) {
        const pid = Number(link.project_id);
        const client = clientById.get(Number(link.client_id));
        if (!client) continue;
        if (!clientsByProject.has(pid)) clientsByProject.set(pid, []);
        clientsByProject.get(pid).push(client);
      }
      for (const [, arr] of clientsByProject) {
        arr.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
      }
      const assignments = getData().project_assignments || [];
      const memberCountByProject = new Map();
      for (const a of assignments) {
        const pid = Number(a.project_id);
        memberCountByProject.set(pid, (memberCountByProject.get(pid) || 0) + 1);
      }
      return projects.map((p) => {
        const pid = Number(p.id);
        const projectClients = clientsByProject.get(pid) || [];
        const client_ids = projectClients.map((c) => c.id);
        return {
          ...stripProjectTags(p),
          clients: projectClients,
          client_ids,
          client_name: formatClientNames(projectClients),
          client_id: client_ids[0] ?? null,
          member_count: memberCountByProject.get(pid) || 0,
        };
      });
    }

    try {
      const sb = requireSupabase();
      const { data, error } = await sb.rpc('list_projects_enriched', {
        p_limit: lim,
        p_offset: off,
      });
      if (error) throw error;
      if (Array.isArray(data)) return data.map(stripProjectTags);
      return [];
    } catch (e) {
      console.warn(
        'list_projects_enriched RPC unavailable, using batched select:',
        e?.message || e,
      );
      const sb = requireSupabase();
      let projects;
      let error;
      try {
        ({ data: projects, error } = await sb
          .from('projects')
          .select(PROJECT_LITE_COLUMN_CANDIDATES[0])
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(off, off + lim - 1));
        if (error) throw error;
      } catch (selectErr) {
        if (!isMissingColumnError(selectErr) && !isMissingColumnError(error)) throw selectErr || error;
        projects = await selectProjectsLite({ order: 'id' });
        projects = [...(projects || [])]
          .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
          .slice(off, off + lim);
      }
      return enrichProjectsBatched(projects || []);
    }
  }

  return {
    /** @deprecated Prefer listProjects() — sync getter is local-only. */
    get projects() {
      return [...getData().projects];
    },

    listProjects,
    listProjectsEnriched,

    async findProjectById(id, { includeCover = true } = {}) {
      const pid = Number(id);
      if (!Number.isFinite(pid)) return null;
      if (!isDbMode()) {
        return getData().projects.find((p) => Number(p.id) === pid) || null;
      }
      if (includeCover) {
        try {
          return await dbSelect('projects', { columns: '*', filters: { id: pid }, maybeSingle: true });
        } catch (e) {
          // Fall back to lite columns if * fails for any reason.
          if (!isMissingColumnError(e)) throw e;
        }
      }
      return selectProjectsLite({ filters: { id: pid }, maybeSingle: true });
    },

    async findProjectByShortCode(shortCode, { excludeId = null } = {}) {
      const code = String(shortCode || '').trim().toUpperCase();
      if (!code) return null;
      if (!isDbMode()) {
        const data = getData();
        return (
          (data.projects || []).find((p) => {
            if (excludeId != null && Number(p.id) === Number(excludeId)) return false;
            return String(p.short_code || '').trim().toUpperCase() === code;
          }) || null
        );
      }
      try {
        const row = await dbSelect('projects', {
          columns: 'id,name,short_code',
          filters: { short_code: code },
          maybeSingle: true,
        });
        if (row && excludeId != null && Number(row.id) === Number(excludeId)) return null;
        if (row) return row;
        return null;
      } catch (e) {
        // Column missing or schema lag — skip uniqueness probe (do not scan all projects).
        if (isMissingColumnError(e)) return null;
        throw e;
      }
    },

    async addProject(row) {
      const created_at = new Date().toISOString();
      const { client_id, client_ids, tags: _tags, classification, engagement_type, short_code, ...rest } = row;
      const normalizedClassification =
        classification != null && String(classification).trim()
          ? String(classification).trim()
          : null;
      const normalizedEngagementType =
        engagement_type != null && String(engagement_type).trim()
          ? String(engagement_type).trim()
          : null;
      const normalizedShortCode =
        short_code != null && String(short_code).trim()
          ? String(short_code).trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16)
          : null;
      const initialEnd = rest.end_date || null;
      const projectFields = {
        status: 'active',
        classification: normalizedClassification,
        engagement_type: normalizedEngagementType,
        short_code: normalizedShortCode,
        ...rest,
        // Lock original end date as baseline when creating with a schedule
        baseline_end_date: rest.baseline_end_date || initialEnd || null,
        eot_log: Array.isArray(rest.eot_log) ? rest.eot_log : [],
        created_at,
      };
      const ids = normalizeProjectClientIds(
        Array.isArray(client_ids)
          ? client_ids
          : client_id != null && client_id !== ''
            ? [client_id]
            : [],
      );

      if (!isDbMode()) {
        const data = getData();
        if (normalizedShortCode) {
          const taken = (data.projects || []).some(
            (p) => String(p.short_code || '').trim().toUpperCase() === normalizedShortCode,
          );
          if (taken) throw new Error('Project short code already in use');
        }
        const id = nextId(data.projects);
        data.projects.push({ id, ...projectFields });
        if (ids.length) await getStore().setProjectClients(id, ids);
        else save();
        return id;
      }

      const payload = projectRowForDb(projectFields);
      delete payload.id;
      let saved;
      try {
        saved = await dbInsert('projects', payload);
      } catch (e) {
        if (isMissingColumnError(e) && payload.contract_ref !== undefined && /contract_ref/i.test(String(e?.message || e || ''))) {
          const ensured = await Promise.race([
            ensureProjectsOptionalColumns(),
            new Promise((resolve) => setTimeout(() => resolve(false), 4500)),
          ]);
          if (!ensured) {
            throw new Error('Cannot save contract reference: database column is missing. Run migration `20261228060000_project_workspace_improvements.sql`.');
          }
          saved = await dbInsert('projects', payload);
        } else if (isMissingColumnError(e) && /short_code/i.test(String(e?.message || e || ''))) {
          const ensured = await Promise.race([
            ensureProjectsOptionalColumns(),
            new Promise((resolve) => setTimeout(() => resolve(false), 4500)),
          ]);
          if (ensured) {
            try {
              saved = await dbInsert('projects', payload);
            } catch (retryErr) {
              // PostgREST schema cache may still lag — insert without short_code rather than hang.
              if (isMissingColumnError(retryErr) && /short_code/i.test(String(retryErr?.message || ''))) {
                const { short_code: _sc, ...withoutCode } = payload;
                saved = await dbInsert('projects', withoutCode);
                console.warn('projects.add: saved without short_code (schema cache lag); run migration 20260913120000');
              } else {
                throw retryErr;
              }
            }
          } else {
            const { short_code: _sc, ...withoutCode } = payload;
            try {
              saved = await dbInsert('projects', withoutCode);
              console.warn('projects.add: saved without short_code (column missing); run migration 20260913120000');
            } catch (fallbackErr) {
              throw new Error(
                'Cannot save project short code: database column is missing. Run migration '
                  + '`20260913120000_projects_short_code.sql` (or set SUPABASE_DB_URL so the API can add it). '
                  + `(${fallbackErr?.message || fallbackErr})`,
              );
            }
          }
        } else if (/unique|duplicate/i.test(String(e?.message || e || ''))) {
          throw new Error('Project short code already in use');
        } else {
          throw e;
        }
      }
      if (ids.length) await getStore().setProjectClients(saved.id, ids);
      return saved.id;
    },

    async updateProject(id, row) {
      const { client_id, client_ids, ...patch } = row;
      if (patch.classification !== undefined) {
        patch.classification =
          patch.classification != null && String(patch.classification).trim()
            ? String(patch.classification).trim()
            : null;
      }
      if (patch.engagement_type !== undefined) {
        patch.engagement_type =
          patch.engagement_type != null && String(patch.engagement_type).trim()
            ? String(patch.engagement_type).trim()
            : null;
      }
      if (patch.short_code !== undefined) {
        patch.short_code =
          patch.short_code != null && String(patch.short_code).trim()
            ? String(patch.short_code).trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16)
            : null;
      }
      delete patch.tags;
      delete patch.client_id;
      delete patch.client_ids;

      if (!isDbMode()) {
        const data = getData();
        const i = data.projects.findIndex((p) => Number(p.id) === Number(id));
        if (i === -1) return false;
        data.projects[i] = { ...data.projects[i], ...patch };
        if (client_ids !== undefined) {
          await getStore().setProjectClients(id, client_ids);
        } else if (client_id !== undefined) {
          await getStore().setProjectClients(
            id,
            client_id != null && client_id !== '' ? [client_id] : [],
          );
        } else {
          save();
        }
        return true;
      }

      const existing = await dbSelect('projects', {
        columns: 'id',
        filters: { id: Number(id) },
        maybeSingle: true,
      });
      if (!existing) return false;

      // Partial update only — never rewrite the full row.
      const forDb = {};
      for (const key of [
        'name',
        'short_code',
        'description',
        'status',
        'start_date',
        'end_date',
        'baseline_end_date',
        'eot_log',
        'classification',
        'engagement_type',
        'program_name',
        'contract_ref',
      ]) {
        if (patch[key] !== undefined) forDb[key] = patch[key];
      }
      if (!Object.keys(forDb).length && client_ids === undefined && client_id === undefined) {
        return true;
      }
      if (Object.keys(forDb).length) {
        // Retry while stripping *non-critical* optional columns missing from older schemas.
        // Never silently drop engagement_type / classification when the user sent them.
        let pending = { ...forDb };
        const softDropKeys = ['tags'];
        const identityKeys = ['engagement_type', 'classification', 'short_code', 'baseline_end_date', 'eot_log', 'contract_ref'];
        let ensuredSchema = false;
        for (let attempt = 0; attempt < 6; attempt += 1) {
          try {
            await dbUpdate('projects', Number(id), pending, { returning: false });
            if (identityKeys.some((k) => forDb[k] !== undefined)) {
              clearProjectLiteColumnsCache();
            }
            break;
          } catch (e) {
            if (!isMissingColumnError(e)) throw e;
            const msg = String(e?.message || e || '');

            if (
              !ensuredSchema
              && identityKeys.some((k) => pending[k] !== undefined || msg.includes(k))
            ) {
              ensuredSchema = true;
              if (await ensureProjectsOptionalColumns()) continue;
            }

            const namedKey = [...identityKeys, ...softDropKeys].find(
              (key) => pending[key] !== undefined && msg.includes(key),
            );
            if (namedKey === 'contract_ref') {
              throw new Error('Cannot save contract reference: database column is missing. Run migration `20261228060000_project_workspace_improvements.sql`.');
            }
            if (namedKey && identityKeys.includes(namedKey)) {
              const label =
                namedKey === 'engagement_type'
                  ? 'engagement type'
                  : namedKey === 'short_code'
                    ? 'short code'
                    : 'classification';
              throw new Error(
                `Cannot save ${label}: `
                  + 'database column is missing. Run migration '
                  + '`20260913120000_projects_short_code.sql` (or set SUPABASE_DB_URL so the API can add it).',
              );
            }
            if (namedKey) {
              console.warn(`projects.update: omitting missing column ${namedKey}`);
              delete pending[namedKey];
              if (!Object.keys(pending).length) break;
              continue;
            }

            // Unknown missing-column error — only soft-drop tags, never identity fields.
            let changed = false;
            for (const key of softDropKeys) {
              if (pending[key] !== undefined) {
                delete pending[key];
                changed = true;
              }
            }
            if (!changed) {
              if (identityKeys.some((k) => pending[k] !== undefined)) {
                throw new Error(
                  'Cannot save project details: a required database column is missing. '
                    + 'Run migration `20260627170000_project_engagement_type.sql` '
                    + '(or set SUPABASE_DB_URL so the API can add engagement_type / classification).',
                );
              }
              throw e;
            }
            if (!Object.keys(pending).length) break;
          }
        }
      }
      if (client_ids !== undefined) {
        await getStore().setProjectClients(id, client_ids);
      } else if (client_id !== undefined) {
        await getStore().setProjectClients(
          id,
          client_id != null && client_id !== '' ? [client_id] : [],
        );
      }
      return true;
    },

    async deleteProject(id, { skipSave = false } = {}) {
      const pid = +id;

      if (!isDbMode()) {
        const data = getData();
        const i = data.projects.findIndex((p) => Number(p.id) === pid);
        if (i === -1) return false;

        const removedTaskIds = new Set(
          (data.project_tasks || [])
            .filter((t) => Number(t.project_id) === pid)
            .map((t) => Number(t.id)),
        );
        const removedBacklogIds = new Set();
        if (data.backlogs) {
          for (const b of data.backlogs) {
            if (Number(b.project_id) === pid) removedBacklogIds.add(Number(b.id));
          }
        }
        const removedPhaseIds = new Set(
          (data.project_phases || [])
            .filter((p) => Number(p.project_id) === pid)
            .map((p) => Number(p.id)),
        );
        const removedWpIds = new Set(
          (data.work_packages || [])
            .filter((w) => Number(w.project_id) === pid)
            .map((w) => Number(w.id)),
        );

        data.projects.splice(i, 1);
        if (data.project_clients) {
          data.project_clients = data.project_clients.filter((pc) => Number(pc.project_id) !== pid);
        }
        data.project_assignments = data.project_assignments.filter(
          (a) => Number(a.project_id) !== pid,
        );
        data.project_tasks = data.project_tasks.filter((t) => Number(t.project_id) !== pid);
        if (data.backlogs) {
          data.backlogs = data.backlogs.filter((b) => Number(b.project_id) !== pid);
        }
        if (data.backlog_comments && removedBacklogIds.size) {
          data.backlog_comments = data.backlog_comments.filter(
            (c) => !removedBacklogIds.has(Number(c.backlog_id)),
          );
        }
        if (data.project_phases) {
          data.project_phases = data.project_phases.filter((p) => Number(p.project_id) !== pid);
        }
        for (const key of ['raid_items', 'project_activity']) {
          if (data[key]) data[key] = data[key].filter((r) => Number(r.project_id) !== pid);
        }
        if (data.task_comments) {
          data.task_comments = data.task_comments.filter((c) => !removedTaskIds.has(Number(c.task_id)));
        }
        if (data.work_packages) {
          data.work_packages = data.work_packages.filter((w) => Number(w.project_id) !== pid);
        }
        if (data.attachments) {
          data.attachments = data.attachments.filter((a) => {
            const type = String(a.entity_type || '');
            const eid = Number(a.entity_id);
            if (type === 'project' && eid === pid) return false;
            if ((type === 'task' || type === 'project_task') && removedTaskIds.has(eid)) return false;
            if (type === 'backlog' && removedBacklogIds.has(eid)) return false;
            if ((type === 'phase' || type === 'project_phase') && removedPhaseIds.has(eid)) {
              return false;
            }
            if (type === 'work_package' && removedWpIds.has(eid)) return false;
            return true;
          });
        }
        if (data.notifications) {
          data.notifications = data.notifications.filter((n) => {
            const type = String(n.entity_type || '');
            const eid = Number(n.entity_id);
            const link = String(n.link || '');
            if (type === 'project' && eid === pid) return false;
            if ((type === 'project_task' || type === 'task') && removedTaskIds.has(eid)) return false;
            if (type === 'backlog' && removedBacklogIds.has(eid)) return false;
            if (link === `/projects/${pid}` || link.startsWith(`/projects/${pid}?`) || link.startsWith(`/projects/${pid}/`)) return false;
            return true;
          });
        }
        if (data.issues) {
          data.issues = data.issues.map((issue) =>
            Number(issue.project_id) === pid ? { ...issue, project_id: null } : issue,
          );
        }
        data.activities.forEach((a) => {
          if (Number(a.project_id) === pid) a.project_id = null;
        });
        if (!skipSave) save();
        return true;
      }

      // DB path: delete project + project_clients; FKs may cascade for the rest. skipSave is a no-op.
      void skipSave;
      await dbDeleteWhere('project_clients', { project_id: pid });
      await dbDelete('projects', pid);
      return true;
    },
  };
}
