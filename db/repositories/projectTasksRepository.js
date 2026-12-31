import { nextId } from '../runtime/helpers.js';
import { isDbMode, dbSelect, dbInsert, dbUpdate, dbDelete, dbDeleteWhere, dbUpdateWhere } from '../runtime/query.js';

let taskClientColumnReady = false;

/** Best-effort DDL so task client filtering works on older DBs. */
async function ensureTaskClientColumn() {
  if (taskClientColumnReady || !isDbMode()) return true;
  try {
    const { getPgPool } = await import('../runtime/pgPool.js');
    const pool = getPgPool();
    if (!pool) return false;
    await pool.query(`
      alter table public.project_tasks
        add column if not exists client_id bigint references public.clients(id) on delete set null;
      create index if not exists idx_project_tasks_client_id on public.project_tasks(client_id);
      update public.project_tasks t
      set client_id = b.client_id
      from public.backlogs_app b
      where b.task_id = t.id
        and t.client_id is null
        and b.client_id is not null;
    `);
    try {
      await pool.query("NOTIFY pgrst, 'reload schema'");
    } catch {
      /* best-effort */
    }
    taskClientColumnReady = true;
    return true;
  } catch (e) {
    console.warn('ensureTaskClientColumn failed:', e?.message || e);
    return false;
  }
}

export function createProjectTasksRepository(ctx, getStore) {
  const { getData, save } = ctx;

  async function listProjectTasks(filters = {}) {
    await ensureTaskClientColumn();
    const projectId = filters.project_id != null && filters.project_id !== ''
      ? Number(filters.project_id)
      : null;
    const workPackageId = filters.work_package_id != null && filters.work_package_id !== ''
      ? Number(filters.work_package_id)
      : null;
    const columns = filters.columns || '*';

    if (!isDbMode()) {
      let rows = [...getData().project_tasks];
      if (Number.isFinite(projectId)) rows = rows.filter((t) => Number(t.project_id) === projectId);
      if (Number.isFinite(workPackageId)) rows = rows.filter((t) => Number(t.work_package_id) === workPackageId);
      return rows;
    }

    const dbFilters = {};
    if (Number.isFinite(projectId)) dbFilters.project_id = projectId;
    if (Number.isFinite(workPackageId)) dbFilters.work_package_id = workPackageId;
    return dbSelect('project_tasks', {
      columns,
      filters: dbFilters,
      order: 'id',
    });
  }

  return {
    /** @deprecated Prefer listProjectTasks() — sync getter is local-only. */
    get project_tasks() {
      return [...getData().project_tasks];
    },

    listProjectTasks,

    async addProjectTask(row) {
      const created_at = new Date().toISOString();
      const project_id = +row.project_id;
      const parent_id = row.parent_id != null && row.parent_id !== '' ? +row.parent_id : null;
      const task_kind = row.task_kind === 'group' ? 'group' : 'task';
      let assignee_id = row.assignee_id != null && row.assignee_id !== '' ? +row.assignee_id : null;
      if (task_kind === 'group') assignee_id = null;
      let prog = task_kind === 'group' ? 0 : (row.progress_percent ?? 0);
      let st = row.status && ['new', 'ongoing', 'on_hold', 'done'].includes(row.status) ? row.status : 'new';
      if (task_kind === 'group') st = 'new';
      else if (prog >= 100) st = 'done';

      let sort_order = row.sort_order;
      if (sort_order == null) {
        let siblings;
        if (!isDbMode()) {
          siblings = getData().project_tasks.filter((t) =>
            t.project_id === project_id &&
            (parent_id == null ? t.parent_id == null : t.parent_id === parent_id),
          );
        } else {
          siblings = await dbSelect('project_tasks', {
            columns: 'sort_order',
            filters: { project_id, parent_id },
          });
        }
        sort_order = siblings.reduce((m, t) => Math.max(m, t.sort_order ?? 0), -1) + 1;
      }

      const task = {
        project_id,
        name: row.name,
        planned_start_date: row.planned_start_date || null,
        planned_end_date: row.planned_end_date || null,
        actual_start_date: row.actual_start_date || null,
        actual_end_date: row.actual_end_date || null,
        progress_percent: prog,
        sort_order,
        parent_id,
        task_kind,
        assignee_id,
        status: st,
        backlog_id: row.backlog_id != null && row.backlog_id !== '' ? +row.backlog_id : null,
        client_id: row.client_id != null && row.client_id !== '' ? +row.client_id : null,
        work_package_id: row.work_package_id != null && row.work_package_id !== '' ? +row.work_package_id : null,
        estimated_hours: row.estimated_hours != null && row.estimated_hours !== '' ? +row.estimated_hours : null,
        actual_hours: row.actual_hours != null && row.actual_hours !== '' ? +row.actual_hours : null,
        predecessor_id: row.predecessor_id != null && row.predecessor_id !== '' ? +row.predecessor_id : null,
        created_at,
      };

      if (!isDbMode()) {
        const data = getData();
        const id = nextId(data.project_tasks);
        data.project_tasks.push({ id, ...task });
        save();
        return id;
      }
      await ensureTaskClientColumn();
      const saved = await dbInsert('project_tasks', task);
      return saved.id;
    },

    async findProjectTaskById(id) {
      const tid = Number(id);
      if (!Number.isFinite(tid)) return null;
      if (!isDbMode()) {
        return (getData().project_tasks || []).find((t) => Number(t.id) === tid) || null;
      }
      return dbSelect('project_tasks', {
        columns: '*',
        filters: { id: tid },
        maybeSingle: true,
      });
    },

    async updateProjectTask(id, row) {
      const tid = Number(id);
      if (!Number.isFinite(tid)) return false;
      if (!isDbMode()) {
        const data = getData();
        const i = data.project_tasks.findIndex((t) => Number(t.id) === tid);
        if (i === -1) return false;
        data.project_tasks[i] = { ...data.project_tasks[i], ...row };
        save();
        return true;
      }
      const saved = await dbUpdate('project_tasks', tid, row);
      return Boolean(saved);
    },

    async deleteProjectTask(id) {
      const tid = Number(id);
      if (!Number.isFinite(tid)) return false;
      if (!isDbMode()) {
        const data = getData();
        const childIds = data.project_tasks
          .filter((t) => Number(t.parent_id) === tid)
          .map((t) => t.id);
        for (const cid of childIds) {
          await getStore().deleteProjectTask(cid);
        }
        const i = data.project_tasks.findIndex((t) => Number(t.id) === tid);
        if (i === -1) return false;
        data.project_tasks.splice(i, 1);
        data.project_tasks = data.project_tasks.map((t) => (
          Number(t.predecessor_id) === tid ? { ...t, predecessor_id: null } : t
        ));
        if (data.task_comments) data.task_comments = data.task_comments.filter((c) => Number(c.task_id) !== tid);
        if (data.task_time_sessions) {
          data.task_time_sessions = data.task_time_sessions.filter((s) => Number(s.task_id) !== tid);
        }
        if (data.attachments) {
          data.attachments = data.attachments.filter((a) => !(a.entity_type === 'task' && Number(a.entity_id) === tid));
        }
        if (data.notifications) {
          data.notifications = data.notifications.filter((n) => !(n.entity_type === 'project_task' && Number(n.entity_id) === tid));
        }
        save();
        return true;
      }

      const children = await dbSelect('project_tasks', { filters: { parent_id: tid } });
      for (const child of children) {
        await getStore().deleteProjectTask(child.id);
      }
      const cleanup = (job) => job.catch((e) => console.warn('deleteProjectTask cleanup:', e?.message || e));
      await cleanup(dbUpdateWhere('project_tasks', { predecessor_id: tid }, { predecessor_id: null }));
      await cleanup(dbDeleteWhere('task_comments', { task_id: tid }));
      await cleanup(dbDeleteWhere('attachments_app', { entity_type: 'task', entity_id: tid }));
      await cleanup(dbDeleteWhere('notifications_app', { entity_type: 'project_task', entity_id: tid }));
      await cleanup(dbUpdateWhere('task_time_sessions', { task_id: tid, ended_at: null }, { ended_at: new Date().toISOString() }));
      await dbDelete('project_tasks', tid);
      return true;
    },
  };
}
