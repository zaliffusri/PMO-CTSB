export const SLA_FILTERS = [
  { id: 'breached', label: 'Breached' },
  { id: 'urgent', label: '8h or less left' },
  { id: 'soon', label: '8–24h left' },
  { id: 'ok', label: 'More than 24h left' },
  { id: 'paused', label: 'Clock stopped' },
];

export const SLA_SORTS = [
  { id: 'default', label: 'Latest update' },
  { id: 'sla_asc', label: 'SLA: least time left' },
  { id: 'sla_desc', label: 'SLA: most time left' },
];

function isRunning(issue) {
  return issue?.status !== 'closed' && !issue?.sla_paused && Boolean(issue?.sla_due_at);
}

/** Remaining working minutes; negative when overdue. */
export function slaBalanceMinutes(issue) {
  const remaining = Number(issue?.sla_remaining_minutes) || 0;
  const overdue = Number(issue?.sla_overdue_minutes) || 0;
  return overdue > 0 ? -overdue : remaining;
}

export function slaBucket(issue) {
  if (issue?.sla_breached || issue?.sla_closed_breached) return 'breached';
  if (issue?.sla_paused && issue.sla_due_at) return 'paused';
  if (!isRunning(issue)) return null;
  const minutes = slaBalanceMinutes(issue);
  if (minutes <= 8 * 60) return 'urgent';
  if (minutes <= 24 * 60) return 'soon';
  return 'ok';
}

export function filterBySla(list, filter) {
  if (!filter || filter === 'all') return list;
  return list.filter((issue) => slaBucket(issue) === filter);
}

export function sortBySla(list, sort) {
  if (sort !== 'sla_asc' && sort !== 'sla_desc') return list;
  const dir = sort === 'sla_asc' ? 1 : -1;
  return [...list].sort((a, b) => {
    const ra = isRunning(a);
    const rb = isRunning(b);
    if (ra !== rb) return ra ? -1 : 1;
    if (!ra) return 0;
    return dir * (slaBalanceMinutes(a) - slaBalanceMinutes(b));
  });
}
