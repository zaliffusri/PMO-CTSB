/** Shared PMO portfolio / project health helpers (frontend + backend safe). */

const MALAYSIA_OFFSET_MS = 8 * 60 * 60 * 1000;

/** Today's date in Malaysia (UTC+8) as YYYY-MM-DD. */
export function todayIso(now = Date.now()) {
  return new Date(Number(now) + MALAYSIA_OFFSET_MS).toISOString().slice(0, 10);
}

function dateOnly(value) {
  return value ? String(value).slice(0, 10) : '';
}

function leafTasks(tasks = []) {
  return tasks.filter((t) => t.task_kind !== 'group');
}

function clampPercent(value) {
  return Math.min(100, Math.max(0, Number(value) || 0));
}

/**
 * Progress weighted by estimated hours. Tasks without an estimate take the
 * average estimate of the others, so they still count.
 */
export function weightedProgress(tasks = []) {
  const leaves = leafTasks(tasks);
  if (!leaves.length) return 0;
  const estimates = leaves.map((t) => Number(t.estimated_hours) || 0).filter((h) => h > 0);
  const fallback = estimates.length ? estimates.reduce((s, h) => s + h, 0) / estimates.length : 1;
  let total = 0;
  let done = 0;
  for (const t of leaves) {
    const weight = Number(t.estimated_hours) > 0 ? Number(t.estimated_hours) : fallback;
    total += weight;
    done += weight * clampPercent(t.progress_percent);
  }
  return Math.round(done / total);
}

export function isTaskOverdue(t, today = todayIso()) {
  const due = dateOnly(t?.planned_end_date);
  return Boolean(due) && due < today && String(t.status || 'new').toLowerCase() !== 'done';
}

export function isTaskStalled(t, today = todayIso()) {
  return String(t?.status || 'new').toLowerCase() === 'ongoing'
    && clampPercent(t.progress_percent) < 25
    && isTaskOverdue(t, today);
}

/** Count non-task health signals for one project. */
export function projectHealthSignals({ milestones = [], raid = [], issues = [] } = {}, today = todayIso()) {
  return {
    overdue_milestones: milestones.filter((m) => (
      m.status !== 'completed' && dateOnly(m.target_date) && dateOnly(m.target_date) < today
    )).length,
    blocked_milestones: milestones.filter((m) => m.status === 'blocked').length,
    high_risks: raid.filter((r) => (
      r.status !== 'closed'
      && (r.kind === 'risk' || r.kind === 'issue' || r.kind === 'dependency')
      && (r.impact === 'high' || r.impact === 'critical')
    )).length,
    open_tickets: issues.filter((i) => i.status !== 'closed').length,
    breached_tickets: issues.filter((i) => i.status !== 'closed' && i.sla_breached).length,
  };
}

function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

export function computeProjectHealth(project, tasks = [], signals = project?.health_signals) {
  const pid = Number(project.id);
  const leaves = leafTasks(tasks.filter((t) => Number(t.project_id) === pid));
  const progress = weightedProgress(leaves);

  const today = todayIso();
  const overdueTasks = leaves.filter((t) => isTaskOverdue(t, today)).length;
  const stalled = leaves.filter((t) => isTaskStalled(t, today)).length;

  const projectOverdue =
    project.status === 'active' && project.end_date && dateOnly(project.end_date) < today;

  const s = signals || {};
  const overdueMilestones = Number(s.overdue_milestones) || 0;
  const blockedMilestones = Number(s.blocked_milestones) || 0;
  const highRisks = Number(s.high_risks) || 0;
  const breachedTickets = Number(s.breached_tickets) || 0;

  const reasons = [];
  if (stalled) reasons.push(plural(stalled, 'stalled task'));
  if (blockedMilestones) reasons.push(plural(blockedMilestones, 'blocked milestone'));
  if (projectOverdue) reasons.push('Past planned end date');
  if (overdueTasks) reasons.push(plural(overdueTasks, 'overdue task'));
  if (overdueMilestones) reasons.push(plural(overdueMilestones, 'overdue milestone'));
  if (highRisks) reasons.push(plural(highRisks, 'high risk'));
  if (breachedTickets) reasons.push(plural(breachedTickets, 'SLA breach', 'SLA breaches'));

  let health = 'on_track';
  if (project.status === 'completed' || project.status === 'archived') {
    health = 'completed';
    reasons.length = 0;
  } else if (stalled > 0 || blockedMilestones > 0) health = 'blocked';
  else if (reasons.length) health = 'at_risk';
  else if (!leaves.length) health = 'no_plan';

  return {
    health,
    healthReasons: reasons,
    healthReason: reasons.length ? reasons.slice(0, 2).join(' · ') : '',
    progress,
    overdueTasks,
    stalledTasks: stalled,
    taskCount: leaves.length,
    projectOverdue: Boolean(projectOverdue),
    overdueMilestones,
    highRisks,
    breachedTickets,
  };
}

export function healthLabel(health) {
  if (health === 'at_risk') return 'At risk';
  if (health === 'blocked') return 'Blocked';
  if (health === 'no_plan') return 'No plan yet';
  if (health === 'completed') return 'Completed';
  return 'On track';
}

const HEALTH_COLORS = {
  on_track: '#16a34a',
  at_risk: '#d97706',
  blocked: '#dc2626',
  no_plan: '#94a3b8',
  completed: '#64748b',
};

const STATUS_COLORS = {
  active: '#2563eb',
  'on-hold': '#64748b',
  completed: '#16a34a',
  archived: '#94a3b8',
};

export function formatProjectDate(str) {
  if (!str) return null;
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return str;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function daysUntilDate(endDate) {
  if (!endDate) return null;
  const today = Date.parse(`${todayIso()}T00:00:00Z`);
  const end = Date.parse(`${dateOnly(endDate)}T00:00:00Z`);
  if (Number.isNaN(end)) return null;
  return Math.round((end - today) / 86400000);
}

/** @returns {{ label: string, tone: 'ok' | 'warning' | 'danger' | 'muted' } | null} */
export function deadlineSummary(endDate, status = 'active') {
  const days = daysUntilDate(endDate);
  if (days == null) return null;
  if (status === 'completed') return { label: 'Completed', tone: 'muted' };
  if (status === 'archived') return { label: 'Archived', tone: 'muted' };
  if (days < 0) return { label: `${Math.abs(days)}d overdue`, tone: 'danger' };
  if (days === 0) return { label: 'Due today', tone: 'warning' };
  if (days <= 14) return { label: `${days}d left`, tone: 'warning' };
  return { label: `${days}d left`, tone: 'ok' };
}

export function progressColor(health) {
  return HEALTH_COLORS[health] || HEALTH_COLORS.on_track;
}

export function enrichProjectsWithHealth(projects, allTasks) {
  const list = Array.isArray(projects) ? projects : [];
  const byProject = new Map();
  for (const t of Array.isArray(allTasks) ? allTasks : []) {
    const pid = Number(t.project_id);
    if (!byProject.has(pid)) byProject.set(pid, []);
    byProject.get(pid).push(t);
  }
  return list.map((p) => {
    const metrics = computeProjectHealth(p, byProject.get(Number(p.id)) || []);
    return { ...p, name: p?.name != null ? String(p.name) : 'Untitled project', ...metrics };
  });
}

export function portfolioSummary(enrichedProjects, workload = []) {
  const active = enrichedProjects.filter((p) => p.status === 'active');
  const onTrack = active.filter((p) => p.health === 'on_track').length;
  const atRisk = active.filter((p) => p.health === 'at_risk').length;
  const blocked = active.filter((p) => p.health === 'blocked').length;
  const noPlan = active.filter((p) => p.health === 'no_plan').length;
  const planned = active.filter((p) => (p.taskCount || 0) > 0);
  const avgCompletion = planned.length
    ? Math.round(planned.reduce((s, p) => s + (p.progress || 0), 0) / planned.length)
    : 0;
  const overloaded = workload.filter((w) => w.isOverloaded).length;

  return {
    totalProjects: enrichedProjects.filter((p) => p.status !== 'archived').length,
    activeProjects: active.length,
    noPlan,
    onTrack,
    atRisk,
    blocked,
    avgCompletion,
    overloadedPeople: overloaded,
  };
}

export function needsAttentionItems(enrichedProjects) {
  const items = [];
  const today = todayIso();

  enrichedProjects
    .filter((p) => p.status === 'active')
    .forEach((p) => {
      if (p.health === 'at_risk' || p.health === 'blocked') {
        items.push({
          id: `project-${p.id}`,
          type: 'project',
          severity: p.health === 'blocked' ? 'high' : 'medium',
          title: p.name,
          detail: p.healthReason || healthLabel(p.health),
          link: `/projects/${p.id}`,
        });
      }
      if (p.end_date && String(p.end_date).slice(0, 10) < today && (p.progress || 0) < 100) {
        items.push({
          id: `due-${p.id}`,
          type: 'deadline',
          severity: 'medium',
          title: p.name,
          detail: `Due ${p.end_date}`,
          link: `/projects/${p.id}`,
        });
      }
    });

  return items.slice(0, 12);
}

/** Chart data builders */
export function chartHealthData(enrichedProjects) {
  const active = enrichedProjects.filter((p) => p.status === 'active');
  return [
    { key: 'on_track', label: 'On track', value: active.filter((p) => p.health === 'on_track').length, color: HEALTH_COLORS.on_track },
    { key: 'at_risk', label: 'At risk', value: active.filter((p) => p.health === 'at_risk').length, color: HEALTH_COLORS.at_risk },
    { key: 'blocked', label: 'Blocked', value: active.filter((p) => p.health === 'blocked').length, color: HEALTH_COLORS.blocked },
    { key: 'no_plan', label: 'No plan yet', value: active.filter((p) => p.health === 'no_plan').length, color: HEALTH_COLORS.no_plan },
  ].filter((d) => d.value > 0);
}

export function chartStatusData(projects) {
  const counts = {};
  projects.forEach((p) => {
    const s = p.status || 'active';
    counts[s] = (counts[s] || 0) + 1;
  });
  return Object.entries(counts).map(([key, value]) => ({
    key,
    label: key.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    value,
    color: STATUS_COLORS[key] || '#94a3b8',
  }));
}

export function chartProgressData(enrichedProjects, limit = 8) {
  return enrichedProjects
    .filter((p) => p.status === 'active')
    .sort((a, b) => (b.progress || 0) - (a.progress || 0))
    .slice(0, limit)
    .map((p) => ({
      key: String(p.id),
      label: p.name,
      value: p.progress || 0,
      color: HEALTH_COLORS[p.health] || '#2563eb',
    }));
}

export function chartCapacityData(workload = [], limit = 8) {
  return [...workload]
    .sort((a, b) => (b.totalAllocation || 0) - (a.totalAllocation || 0))
    .slice(0, limit)
    .map((w) => ({
      key: String(w.id),
      label: w.name,
      value: w.totalAllocation || 0,
      color: w.isOverloaded ? HEALTH_COLORS.blocked : (w.totalAllocation || 0) >= 80 ? HEALTH_COLORS.at_risk : HEALTH_COLORS.on_track,
    }));
}

export function chartCapacityBands(workload = []) {
  const ok = workload.filter((w) => (w.totalAllocation || 0) < 80).length;
  const high = workload.filter((w) => {
    const v = w.totalAllocation || 0;
    return v >= 80 && v <= 100;
  }).length;
  const overload = workload.filter((w) => w.isOverloaded || (w.totalAllocation || 0) > 100).length;
  return [
    { key: 'ok', label: 'Under 80%', value: ok, color: HEALTH_COLORS.on_track },
    { key: 'high', label: '80–100%', value: high, color: HEALTH_COLORS.at_risk },
    { key: 'overload', label: 'Overloaded', value: overload, color: HEALTH_COLORS.blocked },
  ].filter((d) => d.value > 0);
}

const ENGAGEMENT_COLORS = {
  contract: '#2563eb',
  letter_of_offer: '#8b5cf6',
  purchase_order: '#06b6d4',
  mou: '#14b8a6',
  quotation: '#f59e0b',
  tender: '#ec4899',
  internal: '#64748b',
  unset: '#94a3b8',
};

export function chartEngagementTypeData(projects, labelFn = (id) => id) {
  const counts = {};
  projects.forEach((p) => {
    const k = p.engagement_type || 'unset';
    counts[k] = (counts[k] || 0) + 1;
  });
  return Object.entries(counts)
    .map(([key, value]) => ({
      key: key === 'unset' ? '' : key,
      rawKey: key,
      label: key === 'unset' ? 'Not set' : labelFn(key),
      value,
      color: ENGAGEMENT_COLORS[key] || '#94a3b8',
    }))
    .sort((a, b) => b.value - a.value);
}

export function chartOverdueByProject(enrichedProjects, limit = 8) {
  return enrichedProjects
    .filter((p) => p.status === 'active' && (p.overdueTasks || 0) > 0)
    .sort((a, b) => (b.overdueTasks || 0) - (a.overdueTasks || 0))
    .slice(0, limit)
    .map((p) => ({
      key: String(p.id),
      label: p.name,
      value: p.overdueTasks || 0,
      color: HEALTH_COLORS.blocked,
      meta: `${p.overdueTasks} overdue task(s)`,
    }));
}

export function chartTaskVolumeByProject(enrichedProjects, limit = 8) {
  return enrichedProjects
    .filter((p) => p.status === 'active' && (p.taskCount || 0) > 0)
    .sort((a, b) => (b.taskCount || 0) - (a.taskCount || 0))
    .slice(0, limit)
    .map((p) => ({
      key: String(p.id),
      label: p.name,
      value: p.taskCount || 0,
      color: HEALTH_COLORS[p.health] || '#2563eb',
      meta: `${p.progress || 0}% complete`,
    }));
}
