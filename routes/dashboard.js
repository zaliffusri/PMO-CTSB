import { Router } from 'express';
import { store } from '../db/store.js';
import { isChangeRequestBacklogType, normalizeBacklogType, OPEN_BACKLOG_STATUSES } from '../lib/backlogConstants.js';
import { PORTFOLIO_ISSUE_COLUMNS, withPortfolioSignals } from '../lib/projectPortfolio.js';
import { canAccessModule } from '../lib/rbac.js';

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
    openCr: backlogs.filter((b) => isChangeRequestBacklogType(b.item_type) && OPEN_BACKLOG_STATUSES.has(b.status)).length,
    openBugs: backlogs.filter((b) => normalizeBacklogType(b.item_type) === 'defect' && OPEN_BACKLOG_STATUSES.has(b.status)).length,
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
            columns: 'id,project_id,task_kind,progress_percent,planned_end_date,status,estimated_hours',
          });
        } catch {
          return store.listProjectTasks();
        }
      },
      [],
    ),
    safeLoad(
      'issues',
      () => store.listIssues({ columns: PORTFOLIO_ISSUE_COLUMNS }),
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

  const projectRows = (Array.isArray(projects) ? projects : []).filter((p) => p.status !== 'archived');
  const showHelpdesk = canAccessModule(req.user, 'helpdesk');
  const issueRows = showHelpdesk && Array.isArray(issues) ? issues : [];
  const backlogRows = showHelpdesk && Array.isArray(backlogs) ? backlogs : [];
  const withSignals = await safeLoad(
    'signals',
    () => withPortfolioSignals(store, projectRows, { issues: issueRows, includeManager: false }),
    projectRows,
  );

  res.json({
    projects: withSignals,
    tasks: Array.isArray(tasks) ? tasks : [],
    issues: issueRows.map(({ id, status }) => ({ id, status })),
    backlogs: backlogRows,
    helpdeskStats: helpdeskStatsFrom(issueRows, backlogRows),
  });
});
