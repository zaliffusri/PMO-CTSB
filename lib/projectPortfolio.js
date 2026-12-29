import { findProjectManager } from './projectConstants.js';
import { projectHealthSignals, todayIso } from './pmoMetrics.js';
import { resolveHelpdeskSlaPolicy, slaState } from './sla.js';
import { normalizeSeverity } from './issueSla.js';
import { RAID_ENABLED } from './raidConstants.js';

export const PORTFOLIO_ISSUE_COLUMNS = 'id,project_id,status,severity,priority,category,incident_type,submitted_at,created_at,updated_at,resolved_at,sla_pause_log';

function groupByProject(rows = []) {
  const map = new Map();
  for (const row of rows || []) {
    if (row?.project_id == null) continue;
    const pid = Number(row.project_id);
    if (!map.has(pid)) map.set(pid, []);
    map.get(pid).push(row);
  }
  return map;
}

const safe = (promise) => Promise.resolve(promise).catch(() => []);

/** Attach project manager and health signals to a list of projects. */
export async function withPortfolioSignals(store, projects, { issues: preloadedIssues, includeManager = true } = {}) {
  const list = Array.isArray(projects) ? projects : [];
  if (!list.length) return list;
  const [milestones, raid, issues, settings, assignments, people] = await Promise.all([
    safe(store.listProjectPhases(undefined, { columns: 'id,project_id,status,target_date' })),
    RAID_ENABLED ? safe(store.listRaid()) : [],
    preloadedIssues ? preloadedIssues : safe(store.listIssues({ columns: PORTFOLIO_ISSUE_COLUMNS })),
    Promise.resolve(store.getSettings()).catch(() => null),
    includeManager ? safe(store.listAssignments()) : [],
    includeManager ? safe(store.listPeople()) : [],
  ]);
  const policy = resolveHelpdeskSlaPolicy(settings || {});
  const now = Date.now();
  const today = todayIso(now);
  const openIssues = (issues || [])
    .filter((i) => i.project_id != null && i.status !== 'closed')
    .map((i) => ({
      project_id: i.project_id,
      status: i.status,
      sla_breached: slaState(
        { ...i, severity: normalizeSeverity(i.severity, i.priority || 'medium') },
        now,
        policy,
      ).sla_breached,
    }));

  const milestonesBy = groupByProject(milestones);
  const raidBy = groupByProject(raid);
  const issuesBy = groupByProject(openIssues);
  const assignmentsBy = groupByProject(assignments);
  const peopleById = new Map((people || []).map((p) => [Number(p.id), p]));

  return list.map((project) => {
    const pid = Number(project.id);
    const out = {
      ...project,
      health_signals: projectHealthSignals({
        milestones: milestonesBy.get(pid) || [],
        raid: raidBy.get(pid) || [],
        issues: issuesBy.get(pid) || [],
      }, today),
    };
    if (includeManager) {
      const manager = findProjectManager(assignmentsBy.get(pid) || []);
      const person = manager ? peopleById.get(Number(manager.person_id)) : null;
      out.manager_person_id = person ? Number(person.id) : null;
      out.manager_name = person?.name || null;
    }
    return out;
  });
}
