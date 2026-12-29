import { canAssignIssues, normalizeRole } from './permissions.js';
import { resolveHelpdeskSlaPolicy } from './sla.js';

export function helpdeskLeaderCandidates(users = []) {
  return (users || []).filter((u) => u.active !== false && canAssignIssues(u));
}

/**
 * Leaders who receive helpdesk notifications.
 * Configured leaders win; otherwise PMO users; admins only when there is no PMO user.
 */
export function pickHelpdeskLeaders(users = [], policy = {}) {
  const candidates = helpdeskLeaderCandidates(users);
  const chosen = new Set((policy.leader_user_ids || []).map(Number));
  const configured = candidates.filter((u) => chosen.has(Number(u.id)));
  if (configured.length) return configured;
  const pmo = candidates.filter((u) => normalizeRole(u.role) !== 'admin');
  return pmo.length ? pmo : candidates;
}

/** For an existing ticket, notify the leader who last assigned it when known. */
export function leadersForIssue(users = [], policy = {}, issue = null) {
  const log = Array.isArray(issue?.activity_log) ? issue.activity_log : [];
  const candidates = helpdeskLeaderCandidates(users);
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const row = log[i];
    if (row.type !== 'assign' && row.type !== 'owner') continue;
    const owner = candidates.find((u) => Number(u.id) === Number(row.user_id));
    if (owner) return [owner];
  }
  return pickHelpdeskLeaders(users, policy);
}

export async function loadHelpdeskLeaders(store, issue = null) {
  const [users, settings] = await Promise.all([store.listUsers(), store.getSettings().catch(() => null)]);
  return leadersForIssue(users, resolveHelpdeskSlaPolicy(settings || {}), issue);
}
