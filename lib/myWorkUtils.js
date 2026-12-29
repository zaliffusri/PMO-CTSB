import { daysUntilDate } from './pmoMetrics.js';
import { OPEN_BACKLOG_STATUSES } from './backlogConstants.js';

const PRIORITY_WEIGHT = { critical: 4, high: 3, medium: 2, low: 1 };

export function resolveMyPerson(people, user) {
  if (!user) return null;
  const list = people || [];
  if (user.person_id != null) {
    const byId = list.find((p) => Number(p.id) === Number(user.person_id));
    if (byId) return byId;
  }
  if (user.id != null) {
    const byUser = list.find((p) => p.user_id != null && Number(p.user_id) === Number(user.id));
    if (byUser) return byUser;
  }
  const email = String(user.email || '').trim().toLowerCase();
  const name = String(user.name || '').trim().toLowerCase();
  if (email) {
    const byEmail = people.find((p) => String(p.email || '').trim().toLowerCase() === email);
    if (byEmail) return byEmail;
  }
  if (name) {
    return people.find((p) => String(p.name || '').trim().toLowerCase() === name) || null;
  }
  return null;
}

export function isMyTask(task, myPerson, user) {
  if (!task || task.task_kind === 'group') return false;
  return isMine(task.assignee_id, task.assignee_name, myPerson, user);
}

export function isMyBacklog(item, myPerson, user) {
  return isMine(item.assignee_person_id, item.assignee_name, myPerson, user);
}

export function isMyIssue(issue, myPerson, user) {
  return isMine(issue.assignee_person_id, issue.assignee_name, myPerson, user);
}

function isMine(assigneeId, assigneeName, myPerson, user) {
  if (myPerson && assigneeId != null) return Number(assigneeId) === Number(myPerson.id);
  if (myPerson) return false;
  const assignee = String(assigneeName || '').trim().toLowerCase();
  const name = String(user?.name || '').trim().toLowerCase();
  return Boolean(assignee && name && assignee === name);
}

/** My open backlog items, minus those already shown as one of my tasks. */
export function selectMyBacklogs(backlogs, myTasks, myPerson, user) {
  const taskIds = new Set(myTasks.map((t) => Number(t.id)));
  const items = [];
  const coveredIds = new Set();
  for (const b of backlogs) {
    if (b.task_id != null && taskIds.has(Number(b.task_id))) {
      coveredIds.add(Number(b.id));
    } else if (OPEN_BACKLOG_STATUSES.has(b.status) && isMyBacklog(b, myPerson, user)) {
      items.push(b);
      coveredIds.add(Number(b.id));
    }
  }
  return { items, coveredIds };
}

export function taskDueMeta(task) {
  const due = task.planned_end_date || task.actual_end_date;
  const days = daysUntilDate(due);
  const status = String(task.status || 'new').toLowerCase();
  if (!due || status === 'done') return { due, days, tone: 'muted', label: due ? 'No urgency' : 'No due date' };
  if (days < 0) return { due, days, tone: 'danger', label: `${Math.abs(days)}d overdue` };
  if (days === 0) return { due, days, tone: 'warning', label: 'Due today' };
  if (days <= 7) return { due, days, tone: 'warning', label: `${days}d left` };
  return { due, days, tone: 'ok', label: `${days}d left` };
}

export function priorityWeight(priority) {
  return PRIORITY_WEIGHT[priority] || 2;
}

export function sortWorkItems(items, sortBy) {
  const sorted = [...items];
  if (sortBy === 'due') {
    sorted.sort((a, b) => {
      const ad = a.dueSort ?? 99999;
      const bd = b.dueSort ?? 99999;
      if (ad !== bd) return ad - bd;
      return (b.priorityWeight || 0) - (a.priorityWeight || 0);
    });
  } else if (sortBy === 'priority') {
    sorted.sort((a, b) => (b.priorityWeight || 0) - (a.priorityWeight || 0));
  } else {
    sorted.sort((a, b) => (b.urgencyScore || 0) - (a.urgencyScore || 0));
  }
  return sorted;
}

export function formatDueDate(str) {
  if (!str) return null;
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return str;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatActivityTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}
