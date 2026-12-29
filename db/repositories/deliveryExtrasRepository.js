import { nextId } from '../runtime/helpers.js';
import { isDbMode, dbSelect, dbInsert, dbUpdate, dbDelete } from '../runtime/query.js';

function coll(getData, key) {
  const data = getData();
  if (!data[key]) data[key] = [];
  return data[key];
}

function isMissingColumn(err, column) {
  const msg = String(err?.message || err || '');
  return msg.includes(column) && /schema cache|PGRST204|does not exist|Could not find/i.test(msg);
}

async function ensureColumn(table, column, type) {
  try {
    const { getPgPool } = await import('../runtime/pgPool.js');
    const pool = getPgPool();
    if (!pool) return false;
    await pool.query(`alter table public.${table} add column if not exists ${column} ${type}`);
    await pool.query("NOTIFY pgrst, 'reload schema'").catch(() => {});
    return true;
  } catch (e) {
    console.warn(`ensure ${table}.${column}:`, e?.message || e);
    return false;
  }
}

/** Write with an optional newer column, adding it when the schema is behind. */
async function writeWithOptionalColumn(write, payload, { table, column, type, dropOnMissing = false }) {
  try {
    return await write(payload);
  } catch (e) {
    if (payload[column] === undefined || !isMissingColumn(e, column)) throw e;
    const { [column]: value, ...rest } = payload;
    if (value == null) return write(rest);
    if (await ensureColumn(table, column, type)) {
      try {
        return await write(payload);
      } catch (retryErr) {
        if (!isMissingColumn(retryErr, column)) throw retryErr;
      }
    }
    if (dropOnMissing) return write(rest);
    const err = new Error(`Cannot save ${column}: database column is missing. Run migration 20261228060000_project_workspace_improvements.sql.`);
    err.status = 503;
    throw err;
  }
}

const RAID_DUE = { table: 'raid_items', column: 'due_date', type: 'date' };
const COMMENT_AUTHOR = { table: 'task_comments', column: 'author_name', type: 'text', dropOnMissing: true };

export function createDeliveryExtrasRepository(ctx) {
  const { getData, save } = ctx;

  async function listLocal(key, filters = {}) {
    let rows = [...coll(getData, key)];
    if (filters.project_id != null) {
      rows = rows.filter((r) => Number(r.project_id) === Number(filters.project_id));
    }
    if (filters.task_id != null) {
      rows = rows.filter((r) => Number(r.task_id) === Number(filters.task_id));
    }
    return rows.sort((a, b) => Number(b.id) - Number(a.id));
  }

  async function addLocal(key, row) {
    const data = getData();
    const arr = coll(getData, key);
    const id = nextId(arr);
    const saved = { id, created_at: new Date().toISOString(), ...row };
    arr.push(saved);
    save();
    return saved;
  }

  return {
    async listRaid(filters = {}) {
      if (!isDbMode()) return listLocal('raid_items', filters);
      return dbSelect('raid_items', {
        filters: filters.project_id != null ? { project_id: Number(filters.project_id) } : {},
        order: 'id',
        ascending: false,
      });
    },
    async addRaid(row) {
      const payload = {
        project_id: Number(row.project_id),
        kind: row.kind || 'risk',
        title: String(row.title || '').trim(),
        description: row.description || null,
        status: row.status || 'open',
        impact: row.impact || 'medium',
        owner_person_id: row.owner_person_id != null && row.owner_person_id !== '' ? +row.owner_person_id : null,
        mitigation: row.mitigation || null,
        due_date: row.due_date || null,
        updated_at: new Date().toISOString(),
      };
      if (!payload.title) throw new Error('Title is required');
      if (!isDbMode()) return addLocal('raid_items', payload);
      return writeWithOptionalColumn((p) => dbInsert('raid_items', p), payload, RAID_DUE);
    },
    async findRaidById(id) {
      if (!isDbMode()) return coll(getData, 'raid_items').find((r) => Number(r.id) === Number(id)) || null;
      return dbSelect('raid_items', { filters: { id: Number(id) }, maybeSingle: true });
    },
    async updateRaid(id, patch) {
      if (!isDbMode()) {
        const arr = coll(getData, 'raid_items');
        const i = arr.findIndex((r) => Number(r.id) === Number(id));
        if (i === -1) return false;
        arr[i] = { ...arr[i], ...patch, updated_at: new Date().toISOString() };
        save();
        return arr[i];
      }
      return writeWithOptionalColumn(
        (p) => dbUpdate('raid_items', Number(id), p),
        { ...patch, updated_at: new Date().toISOString() },
        RAID_DUE,
      );
    },
    async deleteRaid(id) {
      if (!isDbMode()) {
        const arr = coll(getData, 'raid_items');
        const i = arr.findIndex((r) => Number(r.id) === Number(id));
        if (i === -1) return false;
        arr.splice(i, 1);
        save();
        return true;
      }
      await dbDelete('raid_items', Number(id));
      return true;
    },

    async listTaskComments(taskId) {
      if (!isDbMode()) return listLocal('task_comments', { task_id: taskId });
      return dbSelect('task_comments', { filters: { task_id: Number(taskId) }, order: 'id', ascending: true });
    },
    async addTaskComment(row) {
      const payload = {
        task_id: Number(row.task_id),
        author_user_id: row.author_user_id != null ? Number(row.author_user_id) : null,
        author_name: row.author_name || null,
        body: String(row.body || '').trim(),
        created_at: new Date().toISOString(),
      };
      if (!payload.body) throw new Error('Comment is required');
      if (!isDbMode()) return addLocal('task_comments', payload);
      const saved = await writeWithOptionalColumn((p) => dbInsert('task_comments', p), payload, COMMENT_AUTHOR);
      return { ...saved, author_name: saved?.author_name || payload.author_name };
    },

    async listProjectActivity(projectId) {
      if (!isDbMode()) return (await listLocal('project_activity', { project_id: projectId })).slice(0, 50);
      return dbSelect('project_activity', {
        filters: { project_id: Number(projectId) },
        order: 'id',
        ascending: false,
        limit: 50,
      });
    },
    async addProjectActivity(row) {
      const payload = {
        project_id: Number(row.project_id),
        actor_name: row.actor_name || null,
        summary: String(row.summary || '').trim(),
        created_at: new Date().toISOString(),
      };
      if (!payload.summary) return null;
      if (!isDbMode()) return addLocal('project_activity', payload);
      return dbInsert('project_activity', payload);
    },
  };
}
