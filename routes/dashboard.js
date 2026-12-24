import { Router } from 'express';
import { store } from '../db/store.js';
import { OPEN_BACKLOG_STATUSES } from '../lib/backlogConstants.js';

export const dashboardRouter = Router();

const OPEN_ISSUE_STATUSES = new Set(['open', 'in_progress', 'waiting_agency']);

async function safeLoad(label, loader, fallback) {
  try {
    return await loader();
  } catch (e) {
    console.warn(`dashboard/home: ${label} failed`, e?.message || e);
    return fallback;
  }
}

function helpdeskStatsFrom(issues, backlogs) {
  return {
    open: issues.filter((i) => OPEN_ISSUE_STATUSES.has(i.status)).length,
    openCr: backlogs.filter((b) => b.item_type === 'cr' && OPEN_BACKLOG_STATUSES.has(b.status)).length,
    openBugs: backlogs.filter((b) => ['bug', 'defect'].includes(b.item_type) && OPEN_BACKLOG_STATUSES.has(b.status)).length,
    recurring: backlogs.filter((b) => b.item_type === 'recurring' || b.source === 'recurring').length,
  };
}

dashboardRouter.get('/home', async (req, res) => {
  const [projects, tasks, issues, backlogs] = await Promise.all([
    safeLoad(
      'projects',
      async () => {
        if (typeof store.listProjectsEnriched === 'function') {
          try {
            return await store.listProjectsEnriched();
          } catch (e) {
            console.warn('dashboard/home: enriched projects failed', e?.message || e);
          }
        }
        return store.listProjects();
      },
      [],
    ),
    safeLoad(
      'tasks',
      async () => {
        try {
          return await store.listProjectTasks({
            columns: 'id,project_id,task_kind,progress_percent,planned_end_date,status',
          });
        } catch {
          return store.listProjectTasks();
        }
      },
      [],
    ),
    safeLoad(
      'issues',
      () => store.listIssues({ columns: 'id,status' }),
      [],
    ),
    safeLoad(
      'backlogs',
      async () => {
        try {
          return await store.listBacklogs({ columns: 'id,item_type,source,status' });
        } catch {
          return store.listBacklogs();
        }
      },
      [],
    ),
  ]);

  res.json({
    projects: Array.isArray(projects) ? projects : [],
    tasks: Array.isArray(tasks) ? tasks : [],
    issues: Array.isArray(issues) ? issues : [],
    backlogs: Array.isArray(backlogs) ? backlogs : [],
    helpdeskStats: helpdeskStatsFrom(
      Array.isArray(issues) ? issues : [],
      Array.isArray(backlogs) ? backlogs : [],
    ),
  });
});
