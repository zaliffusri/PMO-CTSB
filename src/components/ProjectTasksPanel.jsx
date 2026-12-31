import { useMemo, useState, useCallback, useRef, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';
import { useSubmitLock } from '../hooks/useSubmitLock';
import UiEmptyState from './UiEmptyState';
import KpiStrip from './KpiStrip';
import DataListShell from './DataListShell';
import HoursField from './HoursField';
import { formatProjectDate, todayIso, daysUntilDate, isTaskOverdue, isTaskStalled } from '../../lib/pmoMetrics.js';
import { TASK_STATUS_IDS, TASK_STATUS_LABELS, normalizeTaskStatus, taskStatusLabel } from '../../lib/taskStatus.js';
import { canContributeToProject, canUpdateTask } from '../../lib/projectAccess.js';
import { backlogStatusLabel } from '../../lib/backlogConstants.js';
import { orderTaskTree } from '../../lib/taskTree.js';
import { sumHours, formatHours } from '../../lib/hoursUtils.js';
import { PHASE_UI } from '../../lib/projectConstants.js';
import { canCreateProject, personIdForUser } from '../../lib/permissions.js';
import { formatElapsedMinutes, liveElapsedMinutes } from '../utils/timeSessionUi.js';
import TaskDetailModal from './TaskDetailModal';
import { BacklogTicketSla } from './BacklogTaskLink';
import {
  clientNameById,
  matchesClientFilter,
  nextClientIdForProject,
  showClientControls,
  taskClientId,
} from '../../lib/helpdeskClients.js';

const SORT_OPTIONS = [
  { id: 'group', label: 'Group order' },
  { id: 'due', label: 'Due date' },
  { id: 'status', label: 'Status' },
  { id: 'name', label: 'Name' },
];

const STATUS_ORDER = { new: 0, ongoing: 1, on_hold: 2, done: 3 };

const EMPTY_ADD_DRAFT = {
  kind: 'task',
  name: '',
  parent_id: '',
  assignee_id: '',
  planned_end_date: '',
  planned_start_date: '',
  estimated_hours: '',
  work_package_id: '',
  predecessor_id: '',
  client_id: '',
  showMore: false,
  addAnother: false,
};

function createAddDraft(overrides = {}, packageFilter = '') {
  return {
    ...EMPTY_ADD_DRAFT,
    work_package_id: packageFilter || '',
    ...overrides,
  };
}

function taskDueMeta(t) {
  if (!t.planned_end_date || t.task_kind === 'group') return null;
  const status = String(t.status || 'new').toLowerCase();
  if (status === 'done') return { tone: 'ok', label: 'Completed' };
  const days = daysUntilDate(t.planned_end_date);
  if (days == null) return null;
  if (days < 0) return { tone: 'danger', label: 'Overdue' };
  if (days === 0) return { tone: 'warning', label: 'Due today' };
  if (days <= 7) return { tone: 'warning', label: `${days}d left` };
  return { tone: 'ok', label: formatProjectDate(t.planned_end_date) };
}

function TaskStatusBadge({ status }) {
  const s = normalizeTaskStatus({ status });
  return <span className={`project-task-status project-task-status--${s}`}>{taskStatusLabel(s)}</span>;
}

function openProps(onOpen) {
  return {
    tabIndex: 0,
    onClick: onOpen,
    onKeyDown: (e) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onOpen();
      }
    },
  };
}

export default function ProjectTasksPanel({
  projectId,
  tasks = [],
  workPackages = [],
  packageFilter = '',
  allPeople = [],
  /** Full roster for linking login → people.id (timers). Defaults to allPeople. */
  rosterPeople,
  chartFilter,
  onClearChartFilter,
  canManage = true,
  loading = false,
  backlogItems = [],
  projectClients = [],
  onReload,
}) {
  const clientControls = showClientControls(projectClients);
  const [searchParams, setSearchParams] = useSearchParams();
  const [taskSearch, setTaskSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [clientFilter, setClientFilter] = useState('all');
  const [sortBy, setSortBy] = useState('group');
  const [viewMode, setViewMode] = useState('table');
  const [collapsedGroups, setCollapsedGroups] = useState(() => new Set());
  const [addOpen, setAddOpen] = useState(false);
  const [addDraft, setAddDraft] = useState(() => createAddDraft());
  const [quickName, setQuickName] = useState('');
  const [openTaskId, setOpenTaskId] = useState(null);
  const [notice, setNotice] = useState('');
  const [activeTimer, setActiveTimer] = useState(null);
  const [timerTick, setTimerTick] = useState(0);
  const nameInputRef = useRef(null);
  const { pending: busy, run } = useSubmitLock();
  const { user } = useAuth();
  const myPersonId = personIdForUser(user, rosterPeople?.length ? rosterPeople : allPeople);
  const isPmo = canCreateProject(user);
  const canContribute = canContributeToProject(user);

  const backlogByTask = useMemo(
    () => new Map(backlogItems.filter((b) => b.task_id != null).map((b) => [Number(b.task_id), b])),
    [backlogItems],
  );

  const linkedTask = searchParams.get('task');
  useEffect(() => {
    if (!linkedTask || loading) return;
    const found = tasks.find((t) => String(t.id) === linkedTask);
    if (found) {
      setOpenTaskId(found.id);
      setNotice('');
    } else {
      setNotice('That task is no longer available on this project.');
    }
    const next = new URLSearchParams(searchParams);
    next.delete('task');
    setSearchParams(next, { replace: true });
  }, [linkedTask, loading, tasks, searchParams, setSearchParams]);

  const refreshActiveTimer = useCallback(() => {
    api.timeSessions.active()
      .then((s) => setActiveTimer(s || null))
      .catch(() => setActiveTimer(null));
  }, []);

  useEffect(() => { refreshActiveTimer(); }, [refreshActiveTimer, projectId]);

  useEffect(() => {
    if (!activeTimer?.started_at || activeTimer.ended_at) return undefined;
    const id = setInterval(() => setTimerTick((n) => n + 1), 15000);
    return () => clearInterval(id);
  }, [activeTimer?.started_at, activeTimer?.ended_at, activeTimer?.id]);

  const canTimeTask = useCallback((t) => {
    if (!t || t.task_kind === 'group') return false;
    if (isPmo) return true;
    if (myPersonId == null) return false;
    return Number(t.assignee_id) === Number(myPersonId);
  }, [isPmo, myPersonId]);

  const startTimerOnTask = useCallback(async (task) => {
    await run(async () => {
      const applyStart = async (forceSwitch) => {
        const res = await api.timeSessions.start({ task_id: task.id, switch: forceSwitch });
        setActiveTimer(res?.session || null);
        if (onReload && (res?.previous_task || res?.hours_added_to_previous != null)) onReload({ timed: true });
      };
      try {
        await applyStart(false);
      } catch (err) {
        if (err?.code === 'TIMER_CONFLICT' && err?.data?.active) {
          const other = err.data.active;
          const label = other.task_name || `Task #${other.task_id}`;
          const ok = confirm(
            `You are already timing "${label}" (${formatElapsedMinutes(other.elapsed_minutes)}).\n\nSwitch work to "${task.name}"? Previous time will be saved.`,
          );
          if (!ok) return;
          try {
            await applyStart(true);
          } catch (e2) {
            alert(e2.message || 'Could not switch timer');
          }
          return;
        }
        alert(err.message || 'Could not start timer');
      }
    });
  }, [run, onReload]);

  const stopTimerOnTask = useCallback(async (task) => {
    await run(async () => {
      try {
        const res = await api.timeSessions.stop({ task_id: task?.id });
        setActiveTimer(null);
        if (onReload) onReload({ timed: Boolean(res) });
      } catch (err) {
        alert(err.message || 'Could not stop timer');
      }
    });
  }, [run, onReload]);

  /** Project team for assignee pickers; keep current assignee visible if they left the team. */
  const assigneePeopleFor = useCallback((assigneeId, assigneeName) => {
    const list = [...(allPeople || [])];
    const id = assigneeId != null && assigneeId !== '' ? Number(assigneeId) : null;
    if (id != null && Number.isFinite(id) && !list.some((p) => Number(p.id) === id)) {
      list.push({ id, name: assigneeName || `Person #${id}` });
    }
    return list;
  }, [allPeople]);

  const taskGroups = useMemo(() => tasks.filter((t) => t.task_kind === 'group'), [tasks]);
  const leafTasks = useMemo(() => {
    let list = tasks.filter((t) => t.task_kind !== 'group');
    if (packageFilter) list = list.filter((t) => Number(t.work_package_id) === +packageFilter);
    return list;
  }, [tasks, packageFilter]);

  const stats = useMemo(() => {
    const today = todayIso();
    return {
      total: leafTasks.length,
      groups: taskGroups.length,
      new: leafTasks.filter((t) => normalizeTaskStatus(t) === 'new').length,
      ongoing: leafTasks.filter((t) => normalizeTaskStatus(t) === 'ongoing').length,
      onHold: leafTasks.filter((t) => normalizeTaskStatus(t) === 'on_hold').length,
      done: leafTasks.filter((t) => normalizeTaskStatus(t) === 'done').length,
      overdue: leafTasks.filter((t) => isTaskOverdue(t, today)).length,
      estHours: Math.round(sumHours(leafTasks, 'estimated_hours') * 10) / 10,
      actHours: Math.round(sumHours(leafTasks, 'actual_hours') * 10) / 10,
    };
  }, [leafTasks, taskGroups]);

  const visibleTasks = useMemo(() => {
    let list = tasks;
    if (packageFilter) {
      const inPackage = list.filter((t) => t.task_kind !== 'group' && Number(t.work_package_id) === +packageFilter);
      const parents = new Set(inPackage.map((t) => Number(t.parent_id)).filter(Boolean));
      list = list.filter((t) => (t.task_kind === 'group'
        ? parents.has(Number(t.id)) || Number(t.work_package_id) === +packageFilter
        : Number(t.work_package_id) === +packageFilter));
    }
    if (chartFilter?.taskStatus) {
      const status = chartFilter.taskStatus;
      const matchingIds = new Set(
        list
          .filter((t) => t.task_kind !== 'group' && String(t.status || 'new').toLowerCase() === status)
          .map((t) => t.parent_id || t.id),
      );
      list = list.filter((t) => {
        if (t.task_kind === 'group') return matchingIds.has(t.id);
        return String(t.status || 'new').toLowerCase() === status;
      });
    }
    if (chartFilter?.assigneeKey) {
      const key = chartFilter.assigneeKey;
      const matchingIds = new Set(
        list
          .filter((t) => {
            if (t.task_kind === 'group') return false;
            const k = String(t.assignee_id ?? t.assignee_name ?? 'Unassigned');
            return k === key;
          })
          .map((t) => t.parent_id || t.id),
      );
      list = list.filter((t) => {
        if (t.task_kind === 'group') return matchingIds.has(t.id);
        const k = String(t.assignee_id ?? t.assignee_name ?? 'Unassigned');
        return k === key;
      });
    }
    if (chartFilter?.healthKey) {
      const today = todayIso();
      const matchesHealth = (t) => {
        const st = String(t.status || 'new').toLowerCase();
        if (st === 'done') return chartFilter.healthKey === 'on_track';
        const overdue = isTaskOverdue(t, today);
        const stalled = isTaskStalled(t, today);
        if (chartFilter.healthKey === 'blocked') return stalled;
        if (chartFilter.healthKey === 'at_risk') return overdue && !stalled;
        return !overdue && !stalled;
      };
      const matchingIds = new Set(
        list.filter((t) => t.task_kind !== 'group' && matchesHealth(t)).map((t) => t.parent_id || t.id),
      );
      list = list.filter((t) => {
        if (t.task_kind === 'group') return matchingIds.has(t.id);
        return matchesHealth(t);
      });
    }

    const q = taskSearch.trim().toLowerCase();
    if (q) {
      const matchIds = new Set();
      list.forEach((t) => {
        const source = backlogByTask.get(Number(t.id));
        const hit =
          String(t.name || '').toLowerCase().includes(q)
          || String(source?.ref_no || '').toLowerCase().includes(q)
          || String(source?.issue_ticket_no || '').toLowerCase().includes(q)
          || String(t.assignee_name || '').toLowerCase().includes(q)
          || String(t.client_name || source?.client_name || '').toLowerCase().includes(q)
          || String(t.parent_name || '').toLowerCase().includes(q);
        if (hit) {
          matchIds.add(t.id);
          if (t.parent_id) matchIds.add(t.parent_id);
        }
      });
      list = list.filter((t) => matchIds.has(t.id) || (t.parent_id && matchIds.has(t.parent_id)));
    }

    if (statusFilter !== 'all') {
      const today = todayIso();
      const matches = (t) => (statusFilter === 'overdue'
        ? isTaskOverdue(t, today)
        : normalizeTaskStatus(t) === statusFilter);
      const matchingIds = new Set(
        list.filter((t) => t.task_kind !== 'group' && matches(t)).map((t) => t.parent_id || t.id),
      );
      list = list.filter((t) => (t.task_kind === 'group' ? matchingIds.has(t.id) : matches(t)));
    }

    if (clientControls && clientFilter !== 'all') {
      const clientIdOf = (t) => taskClientId(t, backlogByTask.get(Number(t.id)));
      const matchingIds = new Set(
        list
          .filter((t) => t.task_kind !== 'group' && matchesClientFilter(clientIdOf(t), clientFilter))
          .map((t) => t.parent_id || t.id),
      );
      list = list.filter((t) => {
        if (t.task_kind === 'group') return matchingIds.has(t.id);
        return matchesClientFilter(clientIdOf(t), clientFilter);
      });
    }

    if (assigneeFilter) {
      const assigneeKey = (t) => String(t.assignee_id ?? t.assignee_name ?? 'Unassigned');
      const matchingIds = new Set(
        list
          .filter((t) => t.task_kind !== 'group' && assigneeKey(t) === assigneeFilter)
          .map((t) => t.parent_id || t.id),
      );
      list = list.filter((t) => {
        if (t.task_kind === 'group') return matchingIds.has(t.id);
        return assigneeKey(t) === assigneeFilter;
      });
    }

    list = list.filter((t) => {
      if (t.task_kind !== 'group' && t.parent_id && collapsedGroups.has(t.parent_id)) return false;
      return true;
    });

    if (sortBy === 'group') return orderTaskTree(list);
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'name') return String(a.name).localeCompare(String(b.name));
      if (sortBy === 'status') {
        const sa = STATUS_ORDER[normalizeTaskStatus(a)] ?? 9;
        const sb = STATUS_ORDER[normalizeTaskStatus(b)] ?? 9;
        return sa - sb || String(a.name).localeCompare(String(b.name));
      }
      const da = a.planned_end_date || '9999';
      const db = b.planned_end_date || '9999';
      return String(da).localeCompare(String(db));
    });
    return sorted;
  }, [tasks, packageFilter, chartFilter, taskSearch, statusFilter, assigneeFilter, clientFilter, clientControls, sortBy, collapsedGroups, backlogByTask]);

  const openAddModal = useCallback((preset = {}) => {
    const preferred = clientFilter !== 'all' && clientFilter !== 'none' ? clientFilter : '';
    setAddDraft(createAddDraft({
      ...preset,
      client_id: preset.client_id ?? nextClientIdForProject(
        { client_ids: projectClients.map((c) => c.id) },
        preferred,
      ),
    }, packageFilter));
    setAddOpen(true);
  }, [packageFilter, clientFilter, projectClients]);

  const closeAddModal = useCallback(() => {
    setAddOpen(false);
    setAddDraft(createAddDraft({}, packageFilter));
  }, [packageFilter]);

  useEffect(() => {
    if (addOpen) nameInputRef.current?.focus();
  }, [addOpen, addDraft.kind]);

  const handleSaved = async (saved) => {
    await onReload?.(saved);
    const b = saved?.synced_backlog;
    return b?.status_changed ? `Saved. Backlog ${b.ref_no || 'item'} is now ${backlogStatusLabel(b.status)}.` : 'Saved.';
  };

  const deleteTask = async (taskId, taskKind) => {
    if (taskId == null || taskId === '' || Number.isNaN(Number(taskId))) {
      alert('This task has no id yet. Refresh the page and try again.');
      onReload?.();
      return;
    }
    const linkedIds = new Set([Number(taskId), ...tasks.filter((t) => Number(t.parent_id) === Number(taskId)).map((t) => Number(t.id))]);
    const hasBacklog = backlogItems.some((b) => b.task_id != null && linkedIds.has(Number(b.task_id)));
    const msg = (taskKind === 'group'
      ? 'Delete this task group and all of its subtasks?'
      : 'Delete this task?') + (hasBacklog ? '\n\nThe linked backlog item will stay in the backlog.' : '');
    if (!confirm(msg)) return;
    await run(async () => {
      try {
        await api.projectTasks.delete(taskId);
        setOpenTaskId(null);
        onReload?.(hasBacklog ? { deleted: true } : undefined);
      } catch (err) {
        alert(err.message);
      }
    });
  };

  const createTaskPayload = (draft) => {
    const pkgId = draft.work_package_id || undefined;
    const name = draft.name.trim();
    if (draft.kind === 'group') {
      return {
        project_id: +projectId,
        name,
        task_kind: 'group',
        planned_start_date: draft.planned_start_date || undefined,
        planned_end_date: draft.planned_end_date || undefined,
        work_package_id: pkgId,
      };
    }
    const parentId = draft.parent_id ? +draft.parent_id : null;
    return {
      project_id: +projectId,
      name,
      task_kind: 'task',
      parent_id: parentId || undefined,
      planned_start_date: draft.planned_start_date || undefined,
      planned_end_date: draft.planned_end_date || undefined,
      progress_percent: 0,
      status: 'new',
      assignee_id: draft.assignee_id ? +draft.assignee_id : null,
      work_package_id: pkgId,
      estimated_hours: draft.estimated_hours !== '' && draft.estimated_hours != null
        ? +draft.estimated_hours
        : undefined,
      predecessor_id: draft.predecessor_id ? +draft.predecessor_id : null,
      client_id: draft.client_id ? +draft.client_id : null,
    };
  };

  const submitAdd = async (e) => {
    e.preventDefault();
    if (!addDraft.name.trim()) return;
    await run(async () => {
      try {
        await api.projectTasks.create(createTaskPayload(addDraft));
        onReload?.();
        if (addDraft.addAnother) {
          const keep = {
            kind: addDraft.kind,
            parent_id: addDraft.parent_id,
            assignee_id: addDraft.assignee_id,
            client_id: addDraft.client_id,
            estimated_hours: addDraft.estimated_hours,
            work_package_id: addDraft.work_package_id,
            showMore: addDraft.showMore,
            addAnother: true,
          };
          setAddDraft(createAddDraft(keep, packageFilter));
        } else {
          closeAddModal();
        }
      } catch (err) {
        alert(err.message);
      }
    });
  };

  const quickAdd = async (e) => {
    e?.preventDefault();
    const name = quickName.trim();
    if (!name) return;
    await run(async () => {
      try {
        const parentId = taskGroups.length === 1 ? taskGroups[0].id : null;
        await api.projectTasks.create({
          project_id: +projectId,
          name,
          task_kind: 'task',
          parent_id: parentId || undefined,
          progress_percent: 0,
          status: 'new',
          work_package_id: packageFilter || undefined,
          client_id: clientFilter !== 'all' && clientFilter !== 'none'
            ? +clientFilter
            : (projectClients.length === 1 ? Number(projectClients[0].id) : null),
        });
        setQuickName('');
        onReload?.();
      } catch (err) {
        alert(err.message);
      }
    });
  };

  const toggleGroup = (groupId) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const groupChildStats = (groupId) => {
    const kids = leafTasks.filter((t) => Number(t.parent_id) === Number(groupId));
    const done = kids.filter((t) => t.status === 'done').length;
    return { count: kids.length, done };
  };

  const timerRunning = (t) => Number(activeTimer?.task_id) === Number(t.id);
  const timerLabel = () => formatElapsedMinutes(liveElapsedMinutes(activeTimer.started_at) || activeTimer.elapsed_minutes);

  const renderTimer = (t) => {
    if (!canTimeTask(t)) return null;
    if (timerRunning(t)) {
      return (
        <button type="button" className="btn btn-secondary btn-sm project-task-timer project-task-timer--running" onClick={() => stopTimerOnTask(t)} disabled={busy}>
          Stop timer · {timerLabel()}
          <span className="sr-only">{timerTick}</span>
        </button>
      );
    }
    return (
      <button type="button" className="btn btn-secondary btn-sm project-task-timer" onClick={() => startTimerOnTask(t)} disabled={busy || t.status === 'done'}>
        Start timer
      </button>
    );
  };

  const renderTaskRow = (t) => {
    const isGroup = t.task_kind === 'group';
    const isChild = t.parent_id != null;
    const due = taskDueMeta(t);
    const collapsed = isGroup && collapsedGroups.has(t.id);
    const gStats = isGroup ? groupChildStats(t.id) : null;

    return (
      <tr
        key={t.id}
        className={`project-task-row pmo-click-row ${isGroup ? 'project-task-row--group' : ''} ${isChild ? 'project-task-row--child' : ''} ${due?.tone === 'danger' ? 'project-task-row--overdue' : ''}`}
        {...openProps(() => setOpenTaskId(t.id))}
      >
        <td className="pmo-data-list__primary">
          <div className="project-task-row__name-inner">
            {isGroup && (
              <button
                type="button"
                className="project-task-group-toggle"
                onClick={(e) => { e.stopPropagation(); toggleGroup(t.id); }}
                aria-expanded={!collapsed}
                aria-label={collapsed ? `Expand ${t.name}` : `Collapse ${t.name}`}
              >
                <span className="project-task-group-toggle__icon">{collapsed ? '▸' : '▾'}</span>
              </button>
            )}
            <div className="project-task-name-block">
              {isGroup ? (
                <>
                  <span className="project-task-name project-task-name--group">{t.name}</span>
                  <span className="pmo-data-list__meta">
                    {gStats?.count ?? 0} subtasks · {gStats?.done ?? 0} done
                  </span>
                </>
              ) : (
                <>
                  {isChild && sortBy !== 'group' && <span className="pmo-data-list__meta">{t.parent_name || 'Group'}</span>}
                  <span className="project-task-name">{t.name}</span>
                  {t.predecessor_name && <span className="pmo-data-list__meta">After: {t.predecessor_name}</span>}
                  <BacklogTicketSla item={backlogByTask.get(Number(t.id))} link={false} />
                  {timerRunning(t) && <span className="project-task-running">Timer running · {timerLabel()}</span>}
                </>
              )}
            </div>
          </div>
        </td>
        {workPackages.length > 0 && (
          <td className="hide-mobile">
            {isGroup || !t.work_package_name ? '—' : t.work_package_name}
          </td>
        )}
        <td className="project-task-assignee">
          {isGroup ? '—' : (t.assignee_name || <span className="pmo-table-muted">Unassigned</span>)}
        </td>
        {clientControls && (
          <td className="hide-mobile">
            {isGroup ? '—' : (clientNameById(projectClients, taskClientId(t, backlogByTask.get(Number(t.id)))) || t.client_name || <span className="pmo-table-muted">No client</span>)}
          </td>
        )}
        <td>
          {isGroup ? <span className="pmo-table-muted">Group</span> : <TaskStatusBadge status={t.status} />}
        </td>
        <td className="project-task-dates hide-mobile">
          <span className="project-task-dates__range">
            {formatProjectDate(t.planned_start_date) || '—'} → {formatProjectDate(t.planned_end_date) || '—'}
          </span>
          {due && due.tone !== 'ok' && <span className={`project-task-due project-task-due--${due.tone}`}>{due.label}</span>}
        </td>
        <td className="project-task-hours">
          {isGroup ? '—' : <HoursField estimated={t.estimated_hours} actual={t.actual_hours} readOnly />}
        </td>
      </tr>
    );
  };

  const renderTaskCard = (t) => {
    const isGroup = t.task_kind === 'group';
    const due = taskDueMeta(t);
    const gStats = isGroup ? groupChildStats(t.id) : null;

    return (
      <article
        key={t.id}
        className={`project-task-card pmo-click-card ${isGroup ? 'project-task-card--group' : ''} ${due?.tone === 'danger' ? 'project-task-card--overdue' : ''}`}
        {...openProps(() => setOpenTaskId(t.id))}
      >
        <div className="project-task-card__head">
          <div>
            {isGroup ? (
              <span className="project-task-card__kind">Task group</span>
            ) : (
              <TaskStatusBadge status={t.status} />
            )}
            <h3 className="project-task-card__title">{t.name}</h3>
            {!isGroup && t.parent_name && <p className="project-task-card__parent">{t.parent_name}</p>}
            {!isGroup && t.predecessor_name && <p className="project-task-card__parent">After: {t.predecessor_name}</p>}
            {!isGroup && <BacklogTicketSla item={backlogByTask.get(Number(t.id))} link={false} />}
          </div>
          {due && <span className={`project-task-due project-task-due--${due.tone}`}>{due.label}</span>}
        </div>
        {!isGroup && (
          <p className="project-task-card__assignee">{t.assignee_name || 'Unassigned'}</p>
        )}
        {!isGroup && clientControls && (
          <p className="project-task-card__assignee">
            {clientNameById(projectClients, taskClientId(t, backlogByTask.get(Number(t.id)))) || t.client_name || 'No client'}
          </p>
        )}
        {isGroup && (
          <p className="project-task-card__assignee">{gStats?.count ?? 0} subtasks · {gStats?.done ?? 0} done</p>
        )}
        <HoursField estimated={t.estimated_hours} actual={t.actual_hours} readOnly />
        <div className="project-task-card__dates">
          <span>Plan: {formatProjectDate(t.planned_start_date) || '—'} – {formatProjectDate(t.planned_end_date) || '—'}</span>
        </div>
      </article>
    );
  };

  const openTask = openTaskId != null ? tasks.find((t) => Number(t.id) === Number(openTaskId)) : null;
  const openTaskBacklog = openTask
    ? backlogItems.find((b) => b.task_id != null && Number(b.task_id) === Number(openTask.id))
    : null;

  return (
    <div className="project-tasks-panel">
      {notice && (
        <div className="project-charts-filter-bar project-charts-filter-bar--inline" role="status">
          <span>{notice}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setNotice('')}>Dismiss</button>
        </div>
      )}
      {activeTimer?.started_at && !activeTimer.ended_at && (
        <div className="project-charts-filter-bar project-charts-filter-bar--inline" role="status">
          <span>Timer running on <strong>{activeTimer.task_name || `Task #${activeTimer.task_id}`}</strong> · {timerLabel()}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => stopTimerOnTask({ id: activeTimer.task_id })} disabled={busy}>Stop timer</button>
        </div>
      )}
      {(chartFilter || statusFilter !== 'all' || assigneeFilter || clientFilter !== 'all' || taskSearch) && (
        <div className="project-charts-filter-bar project-charts-filter-bar--inline">
          <span>
            Active filters
            {chartFilter?.taskStatus && <> · status <strong>{chartFilter.taskStatus}</strong></>}
            {chartFilter?.assigneeLabel && <> · <strong>{chartFilter.assigneeLabel}</strong></>}
            {statusFilter !== 'all' && <> · <strong>{statusFilter}</strong></>}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setStatusFilter('all');
              setAssigneeFilter('');
              setClientFilter('all');
              setTaskSearch('');
              onClearChartFilter?.();
            }}
          >
            Clear all
          </button>
        </div>
      )}

      <KpiStrip
        aria-label="Task summary"
        items={[
          {
            id: 'all',
            label: 'Tasks',
            value: stats.total,
            onClick: () => setStatusFilter('all'),
            className: statusFilter === 'all' ? 'kpi-strip-item--active' : '',
          },
          {
            id: 'new',
            label: 'New',
            value: stats.new,
            onClick: () => setStatusFilter('new'),
            className: statusFilter === 'new' ? 'kpi-strip-item--active' : '',
          },
          {
            id: 'ongoing',
            label: 'In progress',
            value: stats.ongoing,
            onClick: () => setStatusFilter('ongoing'),
            className: statusFilter === 'ongoing' ? 'kpi-strip-item--active' : '',
          },
          {
            id: 'on_hold',
            label: 'On hold',
            value: stats.onHold,
            onClick: () => setStatusFilter('on_hold'),
            className: statusFilter === 'on_hold' ? 'kpi-strip-item--active' : '',
          },
          {
            id: 'done',
            label: 'Done',
            value: stats.done,
            onClick: () => setStatusFilter('done'),
            className: statusFilter === 'done' ? 'kpi-strip-item--active' : '',
          },
          {
            id: 'overdue',
            label: 'Overdue',
            value: stats.overdue,
            onClick: () => setStatusFilter('overdue'),
            className: `${stats.overdue ? 'kpi-strip-item--warn' : ''} ${statusFilter === 'overdue' ? 'kpi-strip-item--active' : ''}`.trim(),
          },
          { id: 'est', label: 'Est hours', value: formatHours(stats.estHours) },
          { id: 'act', label: 'Actual hours', value: formatHours(stats.actHours) },
        ]}
      />

      <div className="card section-card module-filter-card project-tasks-toolbar">
        <div className="module-toolbar helpdesk-toolbar helpdesk-toolbar--compact project-tasks-toolbar__main">
          <label className="module-toolbar__field module-toolbar__field--grow">
            <span className="module-toolbar__label">Search</span>
            <input
              type="search"
              className="form-field__input pmo-filter-input"
              placeholder="Task, assignee, ticket or backlog ref…"
              value={taskSearch}
              onChange={(e) => setTaskSearch(e.target.value)}
            />
          </label>
          <label className="module-toolbar__field">
            <span className="module-toolbar__label">Assignee</span>
            <select className="form-field__input pmo-filter-input" value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)}>
              <option value="">Everyone</option>
              <option value="Unassigned">Unassigned</option>
              {allPeople.map((p) => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
            </select>
          </label>
          {clientControls && (
            <label className="module-toolbar__field">
              <span className="module-toolbar__label">Client</span>
              <select className="form-field__input pmo-filter-input" value={clientFilter} onChange={(e) => setClientFilter(e.target.value)}>
                <option value="all">All clients</option>
                <option value="none">No client</option>
                {projectClients.map((c) => (
                  <option key={c.id} value={String(c.id)}>{c.name}</option>
                ))}
              </select>
            </label>
          )}
          <label className="module-toolbar__field">
            <span className="module-toolbar__label">Sort</span>
            <select className="form-field__input pmo-filter-input" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
              {SORT_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <label className="module-toolbar__field">
            <span className="module-toolbar__label">View</span>
            <select className="form-field__input pmo-filter-input" value={viewMode} onChange={(e) => setViewMode(e.target.value)}>
              <option value="table">Table</option>
              <option value="board">Kanban</option>
              <option value="cards">Cards</option>
            </select>
          </label>
          <div className="module-toolbar__actions project-tasks-toolbar__actions">
            <Link to="/gantt" className="btn btn-secondary btn-sm">Gantt</Link>
            <Link to={`/projects/${projectId}?tab=timeline`} className="btn btn-secondary btn-sm">Timeline</Link>
            {canManage && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => openAddModal()} disabled={busy}>
                + Add task
              </button>
            )}
          </div>
        </div>
        {canManage && (
          <form className="project-tasks-quick-add" onSubmit={quickAdd}>
            <input
              type="text"
              className="form-field__input pmo-filter-input project-tasks-quick-add__input"
              placeholder={taskGroups.length === 1
                ? `Quick add under “${taskGroups[0].name}”…`
                : 'Quick add — type name and press Enter'}
              value={quickName}
              onChange={(e) => setQuickName(e.target.value)}
              disabled={busy}
            />
            <button type="submit" className="btn btn-secondary btn-sm" disabled={busy || !quickName.trim()}>
              Add
            </button>
          </form>
        )}
        <p className="pmo-filter-summary" aria-live="polite">
          {visibleTasks.length} of {tasks.length} rows · {viewMode === 'table' ? 'Table' : viewMode === 'board' ? 'Kanban' : 'Cards'} view · Click a task to open it
        </p>
      </div>

      {addOpen && (
        <div className="modal-backdrop" role="presentation" onClick={(e) => e.target === e.currentTarget && !busy && closeAddModal()}>
          <div className="modal-dialog project-task-add-modal" role="dialog" aria-modal="true" aria-labelledby="project-task-add-title">
            <div className="modal-dialog-header">
              <div>
                <p className="project-create-eyebrow">Tasks</p>
                <h2 id="project-task-add-title" className="modal-dialog-title">
                  {addDraft.kind === 'group' ? 'New group' : 'New task'}
                </h2>
              </div>
              <button type="button" className="modal-dialog-close" onClick={closeAddModal} aria-label="Close" disabled={busy}>×</button>
            </div>
            <form className="project-task-add-form" onSubmit={submitAdd}>
              <div className="project-task-add-kind" role="group" aria-label="Type">
                <button
                  type="button"
                  className={`chip-filter ${addDraft.kind === 'task' ? 'active' : ''}`}
                  onClick={() => setAddDraft((d) => ({ ...d, kind: 'task' }))}
                >
                  Task
                </button>
                <button
                  type="button"
                  className={`chip-filter ${addDraft.kind === 'group' ? 'active' : ''}`}
                  onClick={() => setAddDraft((d) => ({ ...d, kind: 'group', parent_id: '', assignee_id: '' }))}
                >
                  Group
                </button>
              </div>

              <label className="form-field">
                <span className="form-field__label">{addDraft.kind === 'group' ? 'Group name' : 'Task name'} *</span>
                <input
                  ref={nameInputRef}
                  type="text"
                  className="ui-input"
                  value={addDraft.name}
                  onChange={(e) => setAddDraft((d) => ({ ...d, name: e.target.value }))}
                  required
                  placeholder={addDraft.kind === 'group' ? 'e.g. Phase 1 — Discovery' : 'e.g. Draft requirements doc'}
                />
              </label>

              {addDraft.kind === 'task' && (
                <>
                  {taskGroups.length > 0 && (
                    <label className="form-field">
                      <span className="form-field__label">Under group</span>
                      <select
                        className="ui-input"
                        value={addDraft.parent_id}
                        onChange={(e) => setAddDraft((d) => ({ ...d, parent_id: e.target.value }))}
                      >
                        <option value="">None — standalone task</option>
                        {taskGroups.map((g) => (
                          <option key={g.id} value={g.id}>{g.name}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  {projectClients.length > 0 && (
                    <label className="form-field">
                      <span className="form-field__label">Client</span>
                      <select
                        className="ui-input"
                        value={addDraft.client_id}
                        onChange={(e) => setAddDraft((d) => ({ ...d, client_id: e.target.value }))}
                      >
                        <option value="">No client</option>
                        {projectClients.map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="form-row form-row-2">
                    <label className="form-field">
                      <span className="form-field__label">Assignee</span>
                      <select
                        className="ui-input"
                        value={addDraft.assignee_id}
                        onChange={(e) => setAddDraft((d) => ({ ...d, assignee_id: e.target.value }))}
                      >
                        <option value="">Unassigned</option>
                        {allPeople.map((p) => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                        {!allPeople.length && (
                          <option value="" disabled>Assign people on the People tab first</option>
                        )}
                      </select>
                    </label>
                    <label className="form-field">
                      <span className="form-field__label">Due date</span>
                      <input
                        type="date"
                        className="ui-input"
                        value={addDraft.planned_end_date}
                        onChange={(e) => setAddDraft((d) => ({ ...d, planned_end_date: e.target.value }))}
                      />
                    </label>
                  </div>
                  <label className="form-field">
                    <span className="form-field__label">Estimated hours</span>
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      className="ui-input"
                      value={addDraft.estimated_hours}
                      onChange={(e) => setAddDraft((d) => ({ ...d, estimated_hours: e.target.value }))}
                      placeholder="e.g. 8"
                    />
                  </label>
                  <label className="form-field">
                    <span className="form-field__label">Predecessor (finish-to-start)</span>
                    <select
                      className="ui-input"
                      value={addDraft.predecessor_id}
                      onChange={(e) => setAddDraft((d) => ({ ...d, predecessor_id: e.target.value }))}
                    >
                      <option value="">None</option>
                      {tasks.filter((p) => p.task_kind !== 'group').map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                  </label>
                </>
              )}

              {addDraft.kind === 'group' && (
                <div className="form-row form-row-2">
                  <label className="form-field">
                    <span className="form-field__label">Start</span>
                    <input
                      type="date"
                      className="ui-input"
                      value={addDraft.planned_start_date}
                      onChange={(e) => setAddDraft((d) => ({ ...d, planned_start_date: e.target.value }))}
                    />
                  </label>
                  <label className="form-field">
                    <span className="form-field__label">End</span>
                    <input
                      type="date"
                      className="ui-input"
                      value={addDraft.planned_end_date}
                      onChange={(e) => setAddDraft((d) => ({ ...d, planned_end_date: e.target.value }))}
                    />
                  </label>
                </div>
              )}

              <button
                type="button"
                className="project-task-add-more-toggle"
                onClick={() => setAddDraft((d) => ({ ...d, showMore: !d.showMore }))}
                aria-expanded={addDraft.showMore}
              >
                {addDraft.showMore ? '▾ Less options' : '▸ More options'}
              </button>

              {addDraft.showMore && (
                <div className="project-task-add-more">
                  {addDraft.kind === 'task' && (
                    <label className="form-field">
                      <span className="form-field__label">Start date</span>
                      <input
                        type="date"
                        className="ui-input"
                        value={addDraft.planned_start_date}
                        onChange={(e) => setAddDraft((d) => ({ ...d, planned_start_date: e.target.value }))}
                      />
                    </label>
                  )}
                  {workPackages.length > 0 && (
                    <label className="form-field">
                      <span className="form-field__label">{PHASE_UI.singular}</span>
                      <select
                        className="ui-input"
                        value={addDraft.work_package_id || ''}
                        onChange={(e) => setAddDraft((d) => ({ ...d, work_package_id: e.target.value }))}
                      >
                        <option value="">— None —</option>
                        {workPackages.map((wp) => (
                          <option key={wp.id} value={wp.id}>{wp.name}</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              )}

              <div className="project-task-add-footer">
                <label className="project-task-add-another">
                  <input
                    type="checkbox"
                    checked={addDraft.addAnother}
                    onChange={(e) => setAddDraft((d) => ({ ...d, addAnother: e.target.checked }))}
                  />
                  Add another
                </label>
                <div className="project-task-add-footer__actions">
                  <button type="button" className="btn btn-secondary" onClick={closeAddModal} disabled={busy}>Cancel</button>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? 'Saving…' : addDraft.kind === 'group' ? 'Create group' : 'Create task'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {loading && tasks.length === 0 ? (
        <div className="page-loading">Loading tasks…</div>
      ) : tasks.length === 0 ? (
        <UiEmptyState
          title="No tasks yet"
          description={canManage ? 'Use quick add for fast entry, or open Add task for assignee, dates, and groups.' : 'Tasks for this project will appear here.'}
          action={canManage && (
            <button type="button" className="btn btn-primary" onClick={() => openAddModal()}>+ Add task</button>
          )}
        />
      ) : visibleTasks.length === 0 ? (
        <UiEmptyState
          title="No tasks match filters"
          description="Try clearing search or status filters."
          action={<button type="button" className="btn btn-secondary" onClick={() => { setStatusFilter('all'); setAssigneeFilter(''); setClientFilter('all'); setTaskSearch(''); onClearChartFilter?.(); }}>Clear filters</button>}
        />
      ) : viewMode === 'board' ? (
        <div className="task-kanban">
          {TASK_STATUS_IDS.map((col) => (
            <section key={col} className="task-kanban__col">
              <h3 className="task-kanban__title">{TASK_STATUS_LABELS[col]}</h3>
              {visibleTasks.filter((t) => t.task_kind !== 'group' && normalizeTaskStatus(t) === col).map((t) => (
                <article key={t.id} className="task-kanban__card pmo-click-card" {...openProps(() => setOpenTaskId(t.id))}>
                  <strong>{t.name}</strong>
                  <p className="pmo-data-list__meta">{t.assignee_name || 'Unassigned'}</p>
                  {clientControls && (
                    <p className="pmo-data-list__meta">
                      {clientNameById(projectClients, taskClientId(t, backlogByTask.get(Number(t.id)))) || t.client_name || 'No client'}
                    </p>
                  )}
                  {t.predecessor_name && <p className="pmo-data-list__meta">After: {t.predecessor_name}</p>}
                  <BacklogTicketSla item={backlogByTask.get(Number(t.id))} link={false} />
                  {t.planned_end_date && <p className="pmo-data-list__meta">Due {formatProjectDate(t.planned_end_date)}</p>}
                </article>
              ))}
            </section>
          ))}
        </div>
      ) : viewMode === 'cards' ? (
        <div className="project-task-board">
          {visibleTasks.map(renderTaskCard)}
        </div>
      ) : (
        <DataListShell
          count={visibleTasks.length}
          total={tasks.length}
          stickyHeader
          comfortable
          fluid
          className="project-tasks-table-card"
          aria-label="Task list"
        >
          <table className="pmo-data-list pmo-portfolio-table project-tasks-table">
            <colgroup>
              <col className="col-primary" />
              {workPackages.length > 0 && <col className="col-package hide-mobile" />}
              <col className="col-assignee" />
              {clientControls && <col className="col-client hide-mobile" />}
              <col className="col-status" />
              <col className="col-dates hide-mobile" />
              <col className="col-hours" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className="pmo-data-list__col-primary">Task</th>
                {workPackages.length > 0 && <th scope="col" className="hide-mobile">{PHASE_UI.singular}</th>}
                <th scope="col">Assignee</th>
                {clientControls && <th scope="col" className="hide-mobile">Client</th>}
                <th scope="col">Status</th>
                <th scope="col" className="hide-mobile">Planned</th>
                <th scope="col" title="Estimated / actual hours">Hours</th>
              </tr>
            </thead>
            <tbody>{visibleTasks.map(renderTaskRow)}</tbody>
          </table>
        </DataListShell>
      )}

      {openTask && (
        <TaskDetailModal
          key={openTask.id}
          task={{
            ...openTask,
            client_id: taskClientId(openTask, openTaskBacklog),
            client_name: openTask.client_name || openTaskBacklog?.client_name || clientNameById(projectClients, taskClientId(openTask, openTaskBacklog)) || null,
          }}
          tasks={tasks}
          people={assigneePeopleFor(openTask.assignee_id, openTask.assignee_name)}
          workPackages={workPackages}
          projectClients={projectClients}
          backlog={openTaskBacklog}
          canManage={canManage}
          canUpdate={canUpdateTask(user, openTask, rosterPeople?.length ? rosterPeople : allPeople)}
          canContribute={canContribute}
          timer={renderTimer(openTask)}
          onClose={() => setOpenTaskId(null)}
          onSaved={handleSaved}
          onDelete={(t) => deleteTask(t.id, t.task_kind)}
          onAddSubtask={(g) => { setOpenTaskId(null); openAddModal({ kind: 'task', parent_id: String(g.id) }); }}
        />
      )}
    </div>
  );
}
