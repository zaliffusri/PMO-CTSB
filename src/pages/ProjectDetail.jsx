import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useParams, Link, useSearchParams, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useSubmitLock } from '../hooks/useSubmitLock';
import ClientMultiSelect from '../components/ClientMultiSelect';
import ProjectMiniTimeline from '../components/ProjectMiniTimeline';
import ProjectTimelinePanel from '../components/ProjectTimelinePanel';
import PageHeader from '../components/PageHeader';
import {
  computeProjectHealth, healthLabel, formatProjectDate, deadlineSummary,
  projectHealthSignals, isTaskOverdue, todayIso, progressColor,
} from '../../lib/pmoMetrics.js';
import { formatHours } from '../../lib/hoursUtils.js';
import { useAuth } from '../AuthContext';
import { canCreateProject, canDeleteProject, canViewFinance } from '../../lib/permissions.js';
import { canAccessModule } from '../../lib/rbac.js';
import ProjectBacklogPanel from '../components/ProjectBacklogPanel';
import ProjectDeliveryPanel from '../components/ProjectDeliveryPanel';
import ProjectOverviewCharts from '../components/ProjectOverviewCharts';
import ProjectTasksPanel from '../components/ProjectTasksPanel';
import ProjectWorkPackagesPanel from '../components/ProjectWorkPackagesPanel';
import ProjectEotPanel from '../components/ProjectEotPanel';
import ModuleTabs from '../components/ModuleTabs';
import PageLoadError from '../components/PageLoadError';
import {
  PROJECT_ENGAGEMENT_TYPES,
  PROJECT_STATUSES,
  projectStatusLabel,
  findProjectManager,
  PROJECT_ASSIGNMENT_ROLES,
  PROJECT_ASSIGNMENT_ROLE_SET,
  PHASE_UI,
  engagementTypeLabel,
  deliveryScopeLabel,
  normalizeProjectAssignmentRole,
} from '../../lib/projectConstants.js';
import { OPEN_BACKLOG_STATUSES } from '../../lib/backlogConstants.js';
import ProjectRaidPanel from '../components/ProjectRaidPanel';
import ProjectActivityFeed from '../components/ProjectActivityFeed';
import ProjectHelpdeskPanel from '../components/ProjectHelpdeskPanel';
import ProjectCalendarPanel from '../components/ProjectCalendarPanel';
import ProjectDocumentsPanel from '../components/ProjectDocumentsPanel';
import { RAID_ENABLED } from '../../lib/raidConstants.js';
import { useLocale } from '../context/LocaleContext';

const WORKSPACE_TABS = [
  { id: 'overview', key: 'tab.overview' },
  { id: 'packages', key: 'tab.phases' },
  { id: 'backlog', key: 'tab.backlog' },
  { id: 'tasks', key: 'tab.tasks' },
  { id: 'helpdesk', key: 'tab.helpdesk' },
  { id: 'delivery', key: 'tab.delivery' },
  { id: 'timeline', key: 'tab.timeline' },
  { id: 'people', key: 'tab.people' },
  ...(RAID_ENABLED ? [{ id: 'raid', key: 'tab.raid' }] : []),
  { id: 'activities', key: 'tab.activities' },
  { id: 'documents', key: 'tab.documents' },
];

const PHASE_FILTER_TABS = new Set(['tasks', 'backlog', 'timeline']);
const asList = (rows) => (Array.isArray(rows) ? rows : []);
const day = (v) => (v ? String(v).slice(0, 10) : '');
const tabFrom = (t) => (t && WORKSPACE_TABS.some((x) => x.id === t) ? t : 'overview');

function editFormFrom(p) {
  return {
    name: p?.name || '',
    short_code: p?.short_code || '',
    description: p?.description || '',
    status: p?.status || 'active',
    engagement_type: p?.engagement_type || '',
    contract_ref: p?.contract_ref || '',
    program_name: p?.program_name || '',
    start_date: day(p?.start_date),
    end_date: day(p?.end_date),
    client_ids: Array.isArray(p?.client_ids)
      ? p.client_ids.map((cid) => Number(cid)).filter((cid) => Number.isFinite(cid))
      : p?.client_id
        ? [Number(p.client_id)]
        : [],
  };
}

function ProjectDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const { t: tr } = useLocale();
  const canManage = canCreateProject(user);
  const canRemoveProject = canDeleteProject(user);
  const canFinance = canViewFinance(user);
  const canHelpdesk = canAccessModule(user, 'helpdesk');
  const [project, setProject] = useState(null);
  const [people, setPeople] = useState([]);
  const [allPeople, setAllPeople] = useState([]);
  const [clients, setClients] = useState([]);
  const [clientsLoading, setClientsLoading] = useState(false);
  const [clientsError, setClientsError] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [assignOpen, setAssignOpen] = useState(false);
  /** When set, modal edits this assignment's role instead of creating. */
  const [editingAssignment, setEditingAssignment] = useState(null);
  const [assignForm, setAssignForm] = useState({ person_id: '', role_in_project: '', custom_role: '' });

  const closeAssignModal = ({ force = false } = {}) => {
    if (busy && !force) return;
    setAssignOpen(false);
    setEditingAssignment(null);
    setAssignForm({ person_id: '', role_in_project: '', custom_role: '' });
  };

  const openAssignModal = () => {
    setEditingAssignment(null);
    setAssignForm({ person_id: '', role_in_project: '', custom_role: '' });
    setAssignOpen(true);
  };

  const openEditRoleModal = (member) => {
    const rawRole = String(member.role_in_project || '').trim();
    const normalized = normalizeProjectAssignmentRole(rawRole, { allowCustom: true });
    const listed = normalized && PROJECT_ASSIGNMENT_ROLE_SET.has(normalized);
    setEditingAssignment({
      ...member,
      role_in_project: rawRole || normalized || '',
    });
    setAssignForm({
      person_id: String(member.person_id || ''),
      role_in_project: listed ? normalized : (rawRole || normalized ? '__custom__' : ''),
      custom_role: listed ? '' : (normalized || rawRole),
    });
    setAssignOpen(true);
  };
  const [activeTab, setActiveTab] = useState(() => tabFrom(searchParams.get('tab')));
  const [tasks, setTasks] = useState([]);
  const [tasksLoading, setTasksLoading] = useState(true);
  const [issues, setIssues] = useState([]);
  const [issuesLoading, setIssuesLoading] = useState(true);
  const [raidItems, setRaidItems] = useState([]);
  const [activityKey, setActivityKey] = useState(0);
  const [showAllAttention, setShowAllAttention] = useState(false);
  const detailsRef = useRef(null);
  const bumpActivity = useCallback(() => setActivityKey((k) => k + 1), []);
  const [backlogItems, setBacklogItems] = useState([]);
  const [phases, setPhases] = useState([]);
  const [workPackages, setWorkPackages] = useState([]);
  const [packageFilter, setPackageFilter] = useState('');
  const [chartFilter, setChartFilter] = useState(null);
  const { pending: busy, run } = useSubmitLock();

  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState(() => editFormFrom(null));

  const loadClients = useCallback(() => {
    setClientsLoading(true);
    setClientsError('');
    return api.clients
      .list()
      .then((rows) => {
        setClients(Array.isArray(rows) ? rows : []);
      })
      .catch((err) => {
        console.error(err);
        setClients([]);
        setClientsError(err?.message || 'Could not load companies');
      })
      .finally(() => setClientsLoading(false));
  }, []);

  const load = () => {
    if (!id) return;
    setLoadError(null);
    setLoading(true);
    setTasks([]);
    setTasksLoading(true);
    setIssues([]);
    setIssuesLoading(true);
    setRaidItems([]);
    setBacklogItems([]);
    setPhases([]);
    setWorkPackages([]);

    // Critical path: open workspace as soon as the project shell is available.
    api.projects.get(id)
      .then((p) => {
        if (!p || p.error) throw new Error(p?.error || 'Project not found');
        setProject(p);
        setEditForm(editFormFrom(p));
        setLoading(false);

        // Clients are needed for Edit project — load independently (do not bury failures).
        loadClients();

        // Stagger secondary loads — parallel fan-out was causing Vercel 504s (auth + heavy enrich).
        const loadWorkspaceSecondary = async () => {
          const [taskList, packageList] = await Promise.all([
            api.projectTasks.list({ project_id: id }).catch(() => []),
            api.workPackages.list({ project_id: id }).catch(() => []),
          ]);
          setTasks(asList(taskList));
          setTasksLoading(false);
          setWorkPackages(asList(packageList));

          const [backlogList, phaseList] = await Promise.all([
            api.backlogs.list({ project_id: id }).catch(() => []),
            api.projectPhases.list({ project_id: id }).catch(() => []),
          ]);
          setBacklogItems(asList(backlogList));
          setPhases(asList(phaseList));

          const [peopleList, raidList] = await Promise.all([
            api.people.list().catch(() => []),
            RAID_ENABLED ? api.raid.list(id).catch(() => []) : [],
          ]);
          const peopleRows = asList(peopleList);
          setAllPeople(peopleRows);
          setPeople(peopleRows.filter((pe) => !p.members?.some((m) => Number(m.person_id) === Number(pe.id))));
          setRaidItems(asList(raidList));

          const issueList = canHelpdesk
            ? await api.issues.list({ project_id: id }).catch(() => [])
            : [];
          setIssues(asList(issueList));
          setIssuesLoading(false);
        };
        return loadWorkspaceSecondary();
      })
      .catch((err) => {
        setProject(null);
        setLoadError(err.message || 'Failed to load project');
        setLoading(false);
      });
  };

  useEffect(() => { load(); }, [id]);

  const reloadTasks = useCallback(async (saved) => {
    try {
      setTasks(asList(await api.projectTasks.list({ project_id: id })));
      if (saved?.timed) {
        const backlogList = await api.backlogs.list({ project_id: id }).catch(() => null);
        if (backlogList) setBacklogItems(asList(backlogList));
      }
      if (saved?.synced_backlog || saved?.deleted) {
        const [backlogList, issueList] = await Promise.all([
          api.backlogs.list({ project_id: id }).catch(() => null),
          canHelpdesk ? api.issues.list({ project_id: id }).catch(() => null) : Promise.resolve(null),
        ]);
        if (backlogList) setBacklogItems(asList(backlogList));
        if (issueList) setIssues(asList(issueList));
      }
    } catch (e) {
      console.warn('reload tasks:', e?.message || e);
    }
    bumpActivity();
  }, [id, bumpActivity, canHelpdesk]);

  const reloadLinkedWork = useCallback(async () => {
    const [taskList, issueList] = await Promise.all([
      api.projectTasks.list({ project_id: id }).catch(() => null),
      canHelpdesk ? api.issues.list({ project_id: id }).catch(() => null) : Promise.resolve(null),
    ]);
    if (taskList) setTasks(asList(taskList));
    if (issueList) setIssues(asList(issueList));
    bumpActivity();
  }, [id, bumpActivity, canHelpdesk]);

  const handlePackagesChange = useCallback((next) => {
    const rows = asList(next);
    const before = new Map(workPackages.map((w) => [Number(w.id), w.name]));
    const after = new Map(rows.map((w) => [Number(w.id), w.name]));
    setWorkPackages(rows);
    if (packageFilter && !after.has(Number(packageFilter))) setPackageFilter('');
    const changed = [...before].some(([wid, name]) => after.get(wid) !== name);
    if (!changed) return;
    Promise.all([
      api.projectTasks.list({ project_id: id }).catch(() => null),
      api.backlogs.list({ project_id: id }).catch(() => null),
      api.projectPhases.list({ project_id: id }).catch(() => null),
    ]).then(([taskList, backlogList, phaseList]) => {
      if (taskList) setTasks(asList(taskList));
      if (backlogList) setBacklogItems(asList(backlogList));
      if (phaseList) setPhases(asList(phaseList));
      bumpActivity();
    });
  }, [id, workPackages, packageFilter, bumpActivity]);

  const reloadMembers = useCallback(async () => {
    const p = await api.projects.get(id);
    setProject(p);
    setPeople(allPeople.filter((pe) => !p.members?.some((m) => Number(m.person_id) === Number(pe.id))));
    bumpActivity();
  }, [id, allPeople, bumpActivity]);

  const mergeProject = useCallback((updated) => {
    setProject((prev) => ({ ...prev, ...updated, members: updated.members ?? prev?.members }));
    bumpActivity();
  }, [bumpActivity]);

  const changeTab = useCallback((tab, extra = {}) => {
    setActiveTab(tab);
    const next = new URLSearchParams(searchParams);
    if (!tab || tab === 'overview') next.delete('tab');
    else next.set('tab', tab);
    next.delete('backlog');
    next.delete('task');
    for (const [k, v] of Object.entries(extra)) next.set(k, String(v));
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    const nextTab = tabFrom(searchParams.get('tab'));
    setActiveTab(!canHelpdesk && nextTab === 'helpdesk' ? 'overview' : nextTab);
  }, [searchParams, canHelpdesk]);

  const addAssignment = async (e) => {
    e.preventDefault();
    if (!editingAssignment && !assignForm.person_id) return;
    const role =
      assignForm.role_in_project === '__custom__'
        ? String(assignForm.custom_role || '').trim()
        : String(assignForm.role_in_project || '').trim();
    if (!role) {
      alert(assignForm.role_in_project === '__custom__'
        ? 'Please enter a custom role name.'
        : 'Please select a role in project.');
      return;
    }
    await run(async () => {
      try {
        let result;
        if (editingAssignment) {
          result = await api.assignments.update(editingAssignment.id, { role_in_project: role });
        } else {
          result = await api.assignments.create({
            project_id: +id,
            person_id: +assignForm.person_id,
            role_in_project: role,
          });
        }
        closeAssignModal({ force: true });
        await reloadMembers();
        const en = result?.email_notification;
        if (en && en !== 'sent') {
          const hint = {
            no_recipient:
              'Saved. No Teams message: add an email for this person on Team, or use the same name as their system user account.',
            smtp_not_configured: 'Saved. Teams notifications are off, so only the PMO bell was used.',
            failed: 'Saved, but the Teams notification could not be sent. Ask an admin to check Settings → Teams notifications.',
          }[en];
          if (hint) alert(hint);
        }
      } catch (err) {
        alert(err.message);
      }
    });
  };

  const removeAssignment = async (assignId) => {
    const member = project?.members?.find((m) => Number(m.id) === Number(assignId));
    const pid = Number(member?.person_id);
    const openTasks = tasks.filter((t) => t.task_kind !== 'group' && t.status !== 'done' && Number(t.assignee_id) === pid).length;
    const openBacklog = backlogItems.filter((b) => !b.task_id && OPEN_BACKLOG_STATUSES.has(b.status) && Number(b.assignee_person_id) === pid).length;
    const warning = openTasks || openBacklog
      ? `\n\n${member?.name || 'This person'} still has ${[
        openTasks && `${openTasks} open task${openTasks === 1 ? '' : 's'}`,
        openBacklog && `${openBacklog} open backlog item${openBacklog === 1 ? '' : 's'}`,
      ].filter(Boolean).join(' and ')}. Reassign that work, because they will lose access to this project.`
      : '';
    if (!confirm(`Remove ${member?.name || 'this team member'} from the project?${warning}`)) return;
    await run(async () => {
      try {
        await api.assignments.delete(assignId);
        await reloadMembers();
      } catch (err) {
        alert(err.message);
      }
    });
  };

  const openWorkWarning = (status) => {
    if (status !== 'completed' || project?.status === 'completed') return true;
    const openTasks = tasks.filter((t) => t.task_kind !== 'group' && t.status !== 'done').length;
    const openTickets = issues.filter((i) => i.status !== 'closed').length;
    const openBacklog = backlogItems.filter((b) => !b.task_id && !b.issue_id && OPEN_BACKLOG_STATUSES.has(b.status)).length;
    if (!openTasks && !openTickets && !openBacklog) return true;
    const parts = [];
    if (openTasks) parts.push(`${openTasks} open task${openTasks === 1 ? '' : 's'}`);
    if (openBacklog) parts.push(`${openBacklog} open backlog item${openBacklog === 1 ? '' : 's'}`);
    if (openTickets) parts.push(`${openTickets} open helpdesk ticket${openTickets === 1 ? '' : 's'}`);
    return confirm(`This project still has ${parts.join(', ')}.\n\nMark the project as completed anyway?`);
  };

  const saveProjectEdit = async (e) => {
    e.preventDefault();
    if (editForm.start_date && editForm.end_date && editForm.end_date < editForm.start_date) {
      alert('End date cannot be before the start date');
      return;
    }
    if (!openWorkWarning(editForm.status)) return;
    const before = editFormFrom(project);
    const patch = {
      name: editForm.name,
      description: editForm.description || null,
      status: editForm.status,
      engagement_type: editForm.engagement_type || null,
      program_name: editForm.program_name || null,
      client_ids: editForm.client_ids,
    };
    if (editForm.short_code.trim() !== before.short_code) patch.short_code = editForm.short_code.trim();
    if (editForm.contract_ref.trim() !== before.contract_ref) patch.contract_ref = editForm.contract_ref.trim() || null;
    if (editForm.start_date !== before.start_date) patch.start_date = editForm.start_date || null;
    if (editForm.end_date !== before.end_date) patch.end_date = editForm.end_date || null;
    await run(async () => {
      try {
        const updated = await api.projects.update(id, patch);
        mergeProject(updated);
        setEditForm(editFormFrom(updated));
        setEditOpen(false);
      } catch (err) {
        alert(err.message);
      }
    });
  };

  const startProjectEdit = () => {
    changeTab('overview');
    setEditForm(editFormFrom(project));
    setEditOpen(true);
    if (!clients.length || clientsError) loadClients();
    setTimeout(() => detailsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const cancelProjectEdit = () => {
    setEditOpen(false);
    setEditForm(editFormFrom(project));
  };

  const toggleArchive = async () => {
    const archived = project.status === 'archived';
    const msg = archived
      ? `Restore "${project.name}" as an active project?`
      : `Archive "${project.name}"?\n\nIt will be hidden from the default project list. All data is kept and you can restore it later.`;
    if (!confirm(msg)) return;
    await run(async () => {
      try {
        mergeProject(await api.projects.update(id, { status: archived ? 'active' : 'archived' }));
      } catch (err) {
        alert(err.message);
      }
    });
  };

  const healthSignals = useMemo(
    () => projectHealthSignals({ milestones: phases, raid: raidItems, issues }),
    [phases, raidItems, issues],
  );

  const projectHealth = useMemo(
    () => (project ? computeProjectHealth(project, tasks, healthSignals) : null),
    [project, tasks, healthSignals],
  );

  const leafTasks = useMemo(
    () => {
      let list = tasks.filter((t) => t.task_kind !== 'group');
      if (packageFilter) list = list.filter((t) => Number(t.work_package_id) === +packageFilter);
      return list;
    },
    [tasks, packageFilter],
  );

  const handleChartDrillDown = useCallback((payload) => {
    if (payload?.clear) {
      setChartFilter(null);
      return;
    }
    const next = {};
    if (payload.taskStatus) next.taskStatus = payload.taskStatus;
    if (payload.packageId) next.packageId = payload.packageId;
    if (payload.assigneeKey) {
      next.assigneeKey = payload.assigneeKey;
      next.assigneeLabel = payload.assigneeLabel;
    }
    if (payload.healthKey) next.healthKey = payload.healthKey;
    setChartFilter(Object.keys(next).length ? next : null);
    if (payload.packageId) setPackageFilter(String(payload.packageId));
    if (payload.tab) changeTab(payload.tab);
  }, [changeTab]);

  const attentionItems = useMemo(() => {
    if (!project || project.status === 'completed' || project.status === 'archived') return [];
    const today = todayIso();
    const items = [];
    if (projectHealth?.projectOverdue) {
      items.push({ key: 'project', name: 'Project is past its planned end date', due: `Ended ${formatProjectDate(project.end_date)}`, tab: 'overview', edit: true });
    }
    for (const i of issues) {
      if (i.status !== 'closed' && i.sla_breached) {
        items.push({ kind: 'ticket', key: `i${i.id}`, name: `${i.ticket_no || 'Ticket'} · ${i.title}`, due: i.sla_label || 'SLA breached', who: i.assignee_name, href: `/helpdesk?issue=${i.id}` });
      }
    }
    for (const m of phases) {
      if (m.status === 'completed') continue;
      const late = m.target_date && day(m.target_date) < today;
      if (m.status === 'blocked' || late) {
        items.push({ kind: 'milestone', key: `m${m.id}`, name: `Milestone · ${m.name}`, due: m.status === 'blocked' ? 'Blocked' : `Due ${formatProjectDate(m.target_date)}`, tab: 'delivery' });
      }
    }
    for (const r of raidItems) {
      if (r.status !== 'closed' && r.kind !== 'assumption' && (r.impact === 'high' || r.impact === 'critical')) {
        items.push({ kind: 'raid', key: `r${r.id}`, name: `RAID · ${r.title}`, due: `${r.impact === 'critical' ? 'Critical' : 'High'} impact`, who: r.owner_name, tab: 'raid' });
      }
    }
    for (const t of tasks) {
      if (t.task_kind !== 'group' && isTaskOverdue(t, today)) {
        items.push({ kind: 'task', key: `t${t.id}`, name: t.name, due: `Due ${formatProjectDate(t.planned_end_date)}`, who: t.assignee_name, tab: 'tasks', extra: { task: t.id } });
      }
    }
    // Interleave categories so one noisy source does not hide the others.
    const buckets = new Map();
    for (const item of items) {
      const k = item.kind || 'project';
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(item);
    }
    const out = [];
    const lists = ['project', 'task', 'milestone', 'raid', 'ticket'].map((k) => buckets.get(k) || []);
    for (let i = 0; out.length < items.length; i += 1) {
      for (const list of lists) if (list[i]) out.push(list[i]);
    }
    return out;
  }, [project, projectHealth, issues, phases, raidItems, tasks]);

  const workload = useMemo(() => {
    const today = todayIso();
    const map = new Map();
    const row = (pid) => {
      const key = Number(pid);
      if (!map.has(key)) map.set(key, { open: 0, done: 0, overdue: 0, hoursLeft: 0, tickets: 0 });
      return map.get(key);
    };
    for (const t of tasks) {
      if (t.task_kind === 'group' || t.assignee_id == null) continue;
      const w = row(t.assignee_id);
      if (t.status === 'done') { w.done += 1; continue; }
      w.open += 1;
      if (isTaskOverdue(t, today)) w.overdue += 1;
      const est = Number(t.estimated_hours) || 0;
      w.hoursLeft += est;
    }
    for (const i of issues) {
      if (i.status !== 'closed' && i.assignee_person_id != null) row(i.assignee_person_id).tickets += 1;
    }
    return map;
  }, [tasks, issues]);

  const manager = useMemo(() => findProjectManager(project?.members || []), [project?.members]);

  const deadline = useMemo(
    () => (project ? deadlineSummary(project.end_date, project.status) : null),
    [project],
  );

  const projectClientNames = useMemo(() => {
    if (!project) return [];
    if (Array.isArray(project.clients) && project.clients.length) {
      return project.clients.map((c) => c.name).filter(Boolean);
    }
    if (project.client_name) {
      return String(project.client_name)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    const ids = new Set(
      (Array.isArray(project.client_ids) ? project.client_ids : [])
        .map((cid) => Number(cid))
        .filter((cid) => Number.isFinite(cid)),
    );
    if (!ids.size) return [];
    return clients.filter((c) => ids.has(Number(c.id))).map((c) => c.name).filter(Boolean);
  }, [project, clients]);

  /** People assigned to this project — used for task/backlog assignee pickers. */
  const projectAssignees = useMemo(() => {
    const byId = new Map((allPeople || []).map((p) => [Number(p.id), p]));
    const seen = new Set();
    const rows = [];
    for (const m of project?.members || []) {
      const pid = Number(m.person_id);
      if (!Number.isFinite(pid) || seen.has(pid)) continue;
      seen.add(pid);
      const roster = byId.get(pid);
      rows.push({
        id: pid,
        name: m.name || roster?.name || `Person #${pid}`,
        email: m.email || roster?.email || null,
        user_id: roster?.user_id ?? null,
      });
    }
    rows.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    return rows;
  }, [project?.members, allPeople]);

  const workspaceTabs = useMemo(() => {
    const inPackage = (row) => !packageFilter || Number(row.work_package_id) === +packageFilter;
    const counts = {
      packages: workPackages.length,
      tasks: leafTasks.length,
      helpdesk: healthSignals.open_tickets,
      people: project?.members?.length ?? 0,
      backlog: backlogItems.filter((b) => !b.task_id && OPEN_BACKLOG_STATUSES.has(b.status) && inPackage(b)).length,
      delivery: phases.filter((p) => p.status !== 'completed').length,
      raid: raidItems.filter((r) => r.status !== 'closed').length,
    };
    return WORKSPACE_TABS
      .filter((tab) => tab.id !== 'helpdesk' || canHelpdesk)
      .map((tab) => ({ id: tab.id, label: tr(tab.key), badge: counts[tab.id] || null }));
  }, [leafTasks, project, backlogItems, phases, workPackages, packageFilter, healthSignals, raidItems, tr, canHelpdesk]);

  const deleteProject = async () => {
    if (!canRemoveProject || !project?.id) return;
    const ok = confirm(
      `Delete project "${project.name}"?\n\nConsider Archive instead if you only want to hide it.\n\nThis permanently removes the project and linked team, tasks, backlog, phases, milestones${RAID_ENABLED ? ', RAID items' : ''} and documents. Calendar activities and helpdesk tickets stay, but are unlinked.`,
    );
    if (!ok) return;
    const typed = window.prompt(`Type DELETE to confirm deleting "${project.name}".`);
    if (String(typed || '').trim().toUpperCase() !== 'DELETE') {
      if (typed != null) alert('Delete cancelled — confirmation text did not match.');
      return;
    }
    await run(async () => {
      try {
        await api.projects.delete(project.id);
        navigate('/projects', { replace: true, state: { projectDeleted: project.id } });
      } catch (err) {
        alert(err.message || 'Failed to delete project');
      }
    });
  };

  if (loadError) return <PageLoadError message={loadError} onRetry={load} />;
  if (loading || !project) return <div className="page-loading">{tr('project.loading')}</div>;

  return (
    <div className="page-module project-workspace">
      <Link to="/projects" className="page-breadcrumb">{tr('project.back')}</Link>

      <PageHeader
        compact={false}
        title={project.name}
        badge={projectHealth && !tasksLoading && (
          <span className={`pmo-health-badge pmo-health-${projectHealth.health}`} title={projectHealth.healthReasons.join(', ') || undefined}>
            {tr(`health.${projectHealth.health}`) || healthLabel(projectHealth.health)}
          </span>
        )}
        subtitle={
          <div className="project-header-meta">
            {project.description && <p className="project-header-desc">{project.description}</p>}
            <div className="project-meta-chips">
              {project.short_code && <span className="project-code">{project.short_code}</span>}
              <span className={`dashboard-badge dashboard-badge-${project.status}`}>{projectStatusLabel(project.status)}</span>
              {manager?.name && <span className="project-meta-chip">PM: {manager.name}</span>}
              {project.engagement_type && (
                <span className="project-meta-chip">{engagementTypeLabel(project.engagement_type)}</span>
              )}
              {project.program_name && (
                <span className="project-meta-chip">{tr('project.program', { name: project.program_name })}</span>
              )}
              {project.classification && (
                <span className="project-meta-chip" title="Primary delivery scope">{deliveryScopeLabel(project.classification)}</span>
              )}
              {projectClientNames.length === 1 && (
                <span className="project-meta-chip">Client: {projectClientNames[0]}</span>
              )}
              {projectClientNames.length > 1 && (
                <span className="project-meta-chip" title={projectClientNames.join(', ')}>
                  Clients: {projectClientNames.length}
                </span>
              )}
              {(project.start_date || project.end_date) && (
                <span className="project-meta-chip">
                  {formatProjectDate(project.start_date) || '—'} → {formatProjectDate(project.end_date) || 'Open'}
                </span>
              )}
              {project.is_extended && (
                <span className="project-meta-chip project-meta-chip--eot" title="Extension of Time recorded">
                  EOT ×{project.eot_count || 1}
                  {project.eot_total_days != null ? ` (+${project.eot_total_days}d)` : ''}
                </span>
              )}
              {deadline && (
                <span className={`project-deadline project-deadline--${deadline.tone}`}>{deadline.label}</span>
              )}
            </div>
            {!tasksLoading && projectHealth?.healthReason && (
              <p className="project-health-reason project-health-reason--header">{projectHealth.healthReasons.join(' · ')}</p>
            )}
          </div>
        }
        actions={
          <>
            {canManage && (
              <button type="button" className="btn btn-secondary" onClick={startProjectEdit} disabled={busy}>Edit project</button>
            )}
            {canManage && (
              <button type="button" className="btn btn-secondary" onClick={toggleArchive} disabled={busy}>
                {project.status === 'archived' ? 'Restore' : 'Archive'}
              </button>
            )}
            {canRemoveProject && (
              <button
                type="button"
                className="btn btn-secondary project-delete-btn"
                onClick={deleteProject}
                disabled={busy}
              >
                {tr('action.deleteProject')}
              </button>
            )}
          </>
        }
      />

      <div className="project-workspace-nav">
        <ModuleTabs
          tabs={workspaceTabs}
          active={activeTab}
          onChange={changeTab}
          ariaLabel="Project workspace"
          badgeTone="count"
        />
      </div>

      <div className="project-workspace-panels">
      {workPackages.length > 0 && PHASE_FILTER_TABS.has(activeTab) && (
        <div className="card section-card module-toolbar-card">
          <div className="module-toolbar">
            <div className="module-toolbar__field">
              <span className="module-toolbar__label">{PHASE_UI.singular}</span>
              <div className="chip-group">
                <button type="button" className={`chip-filter ${!packageFilter ? 'active' : ''}`} onClick={() => setPackageFilter('')}>{PHASE_UI.filterAll}</button>
                {workPackages.map((wp) => (
                  <button key={wp.id} type="button" className={`chip-filter ${packageFilter === String(wp.id) ? 'active' : ''}`} onClick={() => setPackageFilter(String(wp.id))}>
                    {wp.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'packages' && (
        <div className="ui-card section-card">
          <ProjectWorkPackagesPanel
            projectId={+id}
            canManage={canManage}
            onPackagesChange={handlePackagesChange}
            onFocusPackage={(wpId) => {
              setPackageFilter(String(wpId));
              changeTab('tasks');
            }}
          />
        </div>
      )}

      {activeTab === 'overview' && projectHealth && (
        <>
        <div className="pmo-overview-kpis project-workspace-kpis">
          <div className="pmo-overview-kpi" title="Weighted by estimated task hours">
            <span className="pmo-overview-kpi-label">Completion</span>
            <span className="pmo-overview-kpi-value">{projectHealth.taskCount ? `${projectHealth.progress}%` : '—'}</span>
            <div className="pmo-progress-bar project-workspace-progress" aria-hidden>
              <div
                className="pmo-progress-fill"
                style={{ width: `${projectHealth.progress}%`, background: progressColor(projectHealth.health) }}
              />
            </div>
          </div>
          <div className="pmo-overview-kpi">
            <span className="pmo-overview-kpi-label">Tasks</span>
            <span className="pmo-overview-kpi-value">{projectHealth.taskCount}</span>
          </div>
          <div className={`pmo-overview-kpi ${projectHealth.overdueTasks ? 'pmo-overview-kpi--warn' : ''}`}>
            <span className="pmo-overview-kpi-label">Overdue</span>
            <span className="pmo-overview-kpi-value">{projectHealth.overdueTasks}</span>
          </div>
          <div className="pmo-overview-kpi">
            <span className="pmo-overview-kpi-label">Team</span>
            <span className="pmo-overview-kpi-value">{project.members?.length ?? 0}</span>
          </div>
          <div className={`pmo-overview-kpi ${healthSignals.breached_tickets ? 'pmo-overview-kpi--warn' : ''}`} title={`${healthSignals.breached_tickets} SLA breached`}>
            <span className="pmo-overview-kpi-label">Open tickets</span>
            <span className="pmo-overview-kpi-value">{issuesLoading ? '…' : healthSignals.open_tickets}</span>
          </div>
        </div>

        {attentionItems.length > 0 && (
          <div className="ui-card section-card project-attention-card project-attention-card--top">
            <div className="section-card__header section-card__header--compact">
              <div>
                <h2 className="section-card__title">Needs attention</h2>
                <p className="section-card__desc">{attentionItems.length} item{attentionItems.length === 1 ? '' : 's'}</p>
              </div>
            </div>
            <ul className="project-attention-list project-attention-list--grid">
              {(showAllAttention ? attentionItems : attentionItems.slice(0, 6)).map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    className="project-attention-item"
                    onClick={() => {
                      if (item.href) navigate(item.href);
                      else if (item.edit) { if (canManage) startProjectEdit(); else changeTab('timeline'); }
                      else changeTab(item.tab, item.extra);
                    }}
                  >
                    <span className="project-attention-name">{item.name}</span>
                    <span className="project-attention-due">{item.due}</span>
                    {item.who && <span className="project-attention-assignee">{item.who}</span>}
                  </button>
                </li>
              ))}
            </ul>
            {attentionItems.length > 6 && (
              <div className="project-attention-more">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowAllAttention((v) => !v)}>
                  {showAllAttention ? 'Show less' : `Show all (${attentionItems.length})`}
                </button>
              </div>
            )}
          </div>
        )}

        <ProjectOverviewCharts
          tasks={tasks}
          workPackages={workPackages}
          phases={phases}
          backlogItems={backlogItems}
          progress={projectHealth.progress}
          health={projectHealth.health}
          onDrillDown={handleChartDrillDown}
        />
        </>
      )}

      {activeTab === 'overview' && (
        <div className="project-overview-grid">
          <div className="ui-card section-card">
            <div className="section-card__header section-card__header--compact">
              <h2 className="section-card__title">Timeline preview</h2>
            </div>
            <div className="project-overview-timeline">
              <ProjectMiniTimeline tasks={tasks} projectName={project.name} compact />
            </div>
            <div className="project-overview-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => changeTab('timeline')}>Full timeline</button>
              {canAccessModule(user, 'gantt') && (
                <Link to="/gantt" className="btn btn-secondary btn-sm">Portfolio Gantt</Link>
              )}
            </div>
          </div>

          <div className="ui-card section-card">
            <div className="section-card__header section-card__header--compact">
              <h2 className="section-card__title">Team</h2>
              <p className="section-card__desc">{project.members?.length ?? 0} assigned</p>
            </div>
            {!project.members?.length ? (
              <p className="project-overview-empty">No one assigned yet.</p>
            ) : (
              <ul className="project-team-preview">
                {project.members.slice(0, 5).map((m) => (
                  <li key={m.id} className="project-team-preview__row">
                    <span className="project-team-preview__name">{m.name}</span>
                    <span className="project-team-preview__role">{m.role_in_project || 'Member'}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="project-overview-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => changeTab('people')}>{canManage ? 'Manage team' : 'View team'}</button>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'overview' && (
        <div className="ui-card section-card" style={{ padding: '1rem 1.15rem', marginBottom: '1rem' }}>
          <h2 className="section-card__title">Activity</h2>
          <ProjectActivityFeed projectId={id} refreshKey={activityKey} />
        </div>
      )}

      {activeTab === 'overview' && (
        <ProjectEotPanel
          project={project}
          canManage={canManage}
          onUpdated={mergeProject}
        />
      )}

      {activeTab === 'overview' && (
        <div ref={detailsRef} className={`ui-card section-card project-details-card${editOpen ? ' project-details-card--editing' : ''}`}>
          <div className="section-card__header section-card__header--compact">
            <div>
              <h2 className="section-card__title">Project details</h2>
            </div>
            {canManage && !editOpen && (
              <div className="card-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={startProjectEdit}
                  disabled={busy}
                >
                  Edit details
                </button>
              </div>
            )}
          </div>

          {editOpen ? (
            <form onSubmit={saveProjectEdit} className="project-details-edit">
              <div className="project-details-grid project-details-grid--edit">
                <label className="project-details-item">
                  <span className="project-details-item__label">
                    Name <span className="project-details-item__req">*</span>
                  </span>
                  <input
                    type="text"
                    value={editForm.name}
                    onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                    required
                    className="ui-input form-field__input"
                  />
                </label>
                <label className="project-details-item project-details-item--wide">
                  <span className="project-details-item__label">Description</span>
                  <textarea
                    value={editForm.description}
                    onChange={(e) => setEditForm((f) => ({ ...f, description: e.target.value }))}
                    rows={3}
                    className="ui-input form-field__input"
                  />
                </label>
                <label className="project-details-item">
                  <span className="project-details-item__label">Engagement type</span>
                  <select
                    value={editForm.engagement_type}
                    onChange={(e) => setEditForm((f) => ({ ...f, engagement_type: e.target.value }))}
                    className="ui-input form-field__input"
                  >
                    <option value="">Not set</option>
                    {PROJECT_ENGAGEMENT_TYPES.map((t) => (
                      <option key={t.id} value={t.id}>{t.label}</option>
                    ))}
                  </select>
                </label>
                <label className="project-details-item">
                  <span className="project-details-item__label">Program</span>
                  <input
                    type="text"
                    value={editForm.program_name}
                    onChange={(e) => setEditForm((f) => ({ ...f, program_name: e.target.value }))}
                    className="ui-input form-field__input"
                    placeholder="e.g. Digital transformation"
                  />
                </label>
                <label className="project-details-item">
                  <span className="project-details-item__label">Status</span>
                  <select
                    value={editForm.status}
                    onChange={(e) => setEditForm((f) => ({ ...f, status: e.target.value }))}
                    className="ui-input form-field__input"
                  >
                    {PROJECT_STATUSES.map((st) => <option key={st.id} value={st.id}>{st.label}</option>)}
                  </select>
                </label>
                <label className="project-details-item">
                  <span className="project-details-item__label">Short code</span>
                  <input
                    type="text" maxLength={16} required={Boolean(project.short_code)}
                    value={editForm.short_code}
                    onChange={(e) => setEditForm((f) => ({ ...f, short_code: e.target.value }))}
                    className="ui-input form-field__input"
                  />
                </label>
                <label className="project-details-item">
                  <span className="project-details-item__label">Contract / LO / PO reference</span>
                  <input
                    type="text" maxLength={120}
                    value={editForm.contract_ref}
                    onChange={(e) => setEditForm((f) => ({ ...f, contract_ref: e.target.value }))}
                    className="ui-input form-field__input"
                  />
                </label>
                <label className="project-details-item">
                  <span className="project-details-item__label">Start date</span>
                  <input
                    type="date"
                    value={editForm.start_date}
                    onChange={(e) => setEditForm((f) => ({ ...f, start_date: e.target.value }))}
                    className="ui-input form-field__input"
                  />
                </label>
                <label className="project-details-item">
                  <span className="project-details-item__label">End date</span>
                  <input
                    type="date" min={editForm.start_date || undefined}
                    value={editForm.end_date}
                    onChange={(e) => setEditForm((f) => ({ ...f, end_date: e.target.value }))}
                    className="ui-input form-field__input"
                  />
                </label>
                <div className="project-details-item project-details-item--wide">
                  <span className="project-details-item__label">Clients</span>
                  <ClientMultiSelect
                    clients={clients}
                    value={editForm.client_ids}
                    onChange={(client_ids) => setEditForm((f) => ({ ...f, client_ids }))}
                    idPrefix="project-edit-client"
                    loading={clientsLoading}
                    error={clientsError}
                    onRetry={loadClients}
                    multiple
                  />
                </div>
              </div>
              {project.is_extended && editForm.end_date !== day(project.end_date) && (
                <p className="pmo-table-muted">This corrects the recorded end date. Use EOT to record an approved extension.</p>
              )}
              <div className="project-details-edit__actions form-actions">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Saving…' : 'Save changes'}
                </button>
                <button type="button" className="btn btn-secondary" onClick={cancelProjectEdit} disabled={busy}>
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <dl className="project-details-grid">
              <div className="project-details-item">
                <dt>Name</dt>
                <dd>{project.name || '—'}</dd>
              </div>
              <div className="project-details-item project-details-item--wide">
                <dt>Description</dt>
                <dd className={project.description ? '' : 'project-details-item__muted'}>
                  {project.description?.trim() || 'No description provided'}
                </dd>
              </div>
              <div className="project-details-item">
                <dt>Engagement type</dt>
                <dd>
                  {project.engagement_type
                    ? engagementTypeLabel(project.engagement_type)
                    : <span className="project-details-item__muted">Not set</span>}
                </dd>
              </div>
              <div className="project-details-item">
                <dt>Program</dt>
                <dd>
                  {project.program_name
                    ? project.program_name
                    : <span className="project-details-item__muted">Not set</span>}
                </dd>
              </div>
              <div className="project-details-item">
                <dt>Status</dt>
                <dd>
                  <span className={`dashboard-badge dashboard-badge-${project.status}`}>
                    {projectStatusLabel(project.status)}
                  </span>
                </dd>
              </div>
              <div className="project-details-item">
                <dt>Short code</dt>
                <dd>{project.short_code || <span className="project-details-item__muted">Not set</span>}</dd>
              </div>
              <div className="project-details-item">
                <dt>Project Manager</dt>
                <dd>{manager?.name || <span className="project-details-item__muted">Not set</span>}</dd>
              </div>
              <div className="project-details-item">
                <dt>Contract / LO / PO reference</dt>
                <dd>{project.contract_ref || <span className="project-details-item__muted">Not set</span>}</dd>
              </div>
              <div className="project-details-item">
                <dt>Start date</dt>
                <dd>{formatProjectDate(project.start_date) || <span className="project-details-item__muted">Not set</span>}</dd>
              </div>
              <div className="project-details-item">
                <dt>End date</dt>
                <dd>{formatProjectDate(project.end_date) || <span className="project-details-item__muted">Not set</span>}</dd>
              </div>
              <div className="project-details-item project-details-item--wide">
                <dt>Clients</dt>
                <dd>
                  {projectClientNames.length ? (
                    <span className="project-client-names">
                      {projectClientNames.map((name, idx) => (
                        <span key={`${name}-${idx}`}>
                          {idx > 0 ? ', ' : ''}
                          <Link to="/clients" className="pmo-link-strong">{name}</Link>
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="project-details-item__muted">No company linked</span>
                  )}
                </dd>
              </div>
            </dl>
          )}
        </div>
      )}

      {activeTab === 'people' && (
        <div className="ui-card section-card project-people-panel">
          <div className="section-card__header section-card__header--compact">
            <div>
              <h2 className="section-card__title">Team assigned to this project</h2>
              {project.members?.length > 0 && (
                <p className="section-card__desc">
                  {project.members.length} member{project.members.length === 1 ? '' : 's'}
                </p>
              )}
            </div>
            {canManage && (
              <div className="card-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={openAssignModal}
                  disabled={busy}
                >
                  + Assign member
                </button>
              </div>
            )}
          </div>
          {!project.members?.length ? (
            <div className="project-people-empty">
              <p>No team members on this project yet.</p>
            </div>
          ) : (
            <div className="table-wrap pmo-data-list-wrap pmo-data-list-wrap--sticky pmo-data-list-wrap--comfortable project-people-table">
              <table className="pmo-data-list pmo-portfolio-table project-people-table__grid">
                <colgroup>
                  <col className="col-name" />
                  <col className="col-role" />
                  <col className="col-load" />
                  <col className="col-load" />
                  <col className="col-load" />
                  <col className="col-load" />
                  {canManage && <col className="col-actions" />}
                </colgroup>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Role</th>
                    <th>Open tasks</th>
                    <th>Overdue</th>
                    <th title="Remaining estimated hours on open tasks">Hours left</th>
                    <th>Open tickets</th>
                    {canManage && <th className="table-actions-col">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {project.members.map((m) => {
                    const w = workload.get(Number(m.person_id)) || { open: 0, done: 0, overdue: 0, hoursLeft: 0, tickets: 0 };
                    return (
                    <tr key={m.id}>
                      <td>
                        <Link to="/team" className="pmo-link-strong">{m.name}</Link>
                      </td>
                      <td>{m.role_in_project || '–'}</td>
                      <td>
                        {w.open + w.done > 0 ? (
                          <button type="button" className="project-link-btn" onClick={() => handleChartDrillDown({ tab: 'tasks', assigneeKey: String(m.person_id), assigneeLabel: m.name })}>
                            {w.open}
                          </button>
                        ) : 0}
                        {w.done > 0 && <span className="pmo-table-muted"> · {w.done} done</span>}
                      </td>
                      <td className={w.overdue ? 'project-card__overdue' : ''}>{w.overdue}</td>
                      <td>{w.hoursLeft > 0 ? formatHours(Math.round(w.hoursLeft * 10) / 10) : '—'}</td>
                      <td>{w.tickets}</td>
                      {canManage && (
                        <td className="table-actions-col">
                          <div className="pmo-row-actions">
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm project-people-edit"
                              onClick={() => openEditRoleModal(m)}
                              disabled={busy}
                              aria-label={`Edit role for ${m.name}`}
                              title="Edit role"
                            >
                              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                                <path d="M12 20h9" />
                                <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
                              </svg>
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm project-people-remove"
                              onClick={() => removeAssignment(m.id)}
                              disabled={busy}
                              aria-label={`Remove ${m.name}`}
                              title={`Remove ${m.name}`}
                            >
                              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                                <polyline points="3 6 5 6 21 6" />
                                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                                <path d="M10 11v6" />
                                <path d="M14 11v6" />
                                <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                              </svg>
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {assignOpen && (
        <div className="modal-backdrop" role="presentation">
          <div
            className="modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="project-assign-title"
          >
            <div className="modal-dialog-header project-create-header">
              <h2 id="project-assign-title" className="modal-dialog-title">
                {editingAssignment ? 'Edit role' : 'Assign team member'}
              </h2>
              <button
                type="button"
                className="modal-dialog-close"
                onClick={closeAssignModal}
                disabled={busy}
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <form className="project-create-form" onSubmit={addAssignment}>
              <div className="project-create-panel form-stack">
                {editingAssignment ? (
                  <>
                    <div className="form-field">
                      <span className="form-field__label">Person</span>
                      <p className="form-field__static">{editingAssignment.name}</p>
                    </div>
                    <div className="form-field">
                      <span className="form-field__label">Current role</span>
                      <p className="form-field__static">
                        {editingAssignment.role_in_project || '—'}
                      </p>
                    </div>
                  </>
                ) : (
                  <label className="form-field">
                    <span className="form-field__label">Person <span className="form-field__required">*</span></span>
                    <select
                      value={assignForm.person_id}
                      onChange={(e) => setAssignForm((f) => ({ ...f, person_id: e.target.value }))}
                      required
                      className="form-field__input ui-input"
                      autoFocus
                    >
                      <option value="">Select...</option>
                      {people.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}{p.project_count > 0 ? ` (${p.project_count} projects)` : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="form-field">
                  <span className="form-field__label">
                    {editingAssignment ? 'Change role to' : 'Role in project'}{' '}
                    <span className="form-field__required">*</span>
                  </span>
                  <select
                    value={assignForm.role_in_project}
                    onChange={(e) => setAssignForm((f) => ({
                      ...f,
                      role_in_project: e.target.value,
                      custom_role: e.target.value === '__custom__' ? f.custom_role : '',
                    }))}
                    required
                    className="form-field__input ui-input"
                    autoFocus={!!editingAssignment}
                  >
                    <option value="">Select role…</option>
                    {PROJECT_ASSIGNMENT_ROLES.map((role) => (
                      <option key={role} value={role}>{role}</option>
                    ))}
                    <option value="__custom__">Other (create new role)…</option>
                  </select>
                </label>
                {assignForm.role_in_project === '__custom__' && (
                  <label className="form-field">
                    <span className="form-field__label">
                      {editingAssignment ? 'Role name' : 'New role name'}{' '}
                      <span className="form-field__required">*</span>
                    </span>
                    <input
                      type="text"
                      value={assignForm.custom_role}
                      onChange={(e) => setAssignForm((f) => ({ ...f, custom_role: e.target.value }))}
                      placeholder="e.g. Scrum Master, DevOps"
                      maxLength={80}
                      required
                      className="form-field__input ui-input"
                    />
                  </label>
                )}
                <div className="form-actions">
                  <button type="button" className="btn btn-secondary" onClick={closeAssignModal} disabled={busy}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy
                      ? (editingAssignment ? 'Saving…' : 'Assigning…')
                      : (editingAssignment ? 'Save role' : 'Assign')}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {activeTab === 'backlog' && (
        <div className="ui-card section-card">
          <ProjectBacklogPanel
            projectId={+id}
            people={projectAssignees}
            workPackages={workPackages}
            workPackageFilter={packageFilter}
            canManage={canManage}
            openBacklogId={searchParams.get('backlog')}
            onItemsChange={setBacklogItems}
            onCloseDeepLink={() => changeTab('backlog')}
            onLinkedChange={reloadLinkedWork}
            projectClients={project?.clients || []}
            onPromoted={async (task) => {
              try {
                const [backlogList] = await Promise.all([
                  api.backlogs.list({ project_id: id }).catch(() => []),
                  reloadLinkedWork(),
                ]);
                setBacklogItems(Array.isArray(backlogList) ? backlogList : []);
              } catch (e) {
                console.warn('reload after promote:', e?.message || e);
              }
              // Clear phase filter so the new task is not hidden.
              if (packageFilter) setPackageFilter('');
              changeTab('tasks', task?.id ? { task: task.id } : {});
            }}
          />
        </div>
      )}

      {activeTab === 'delivery' && (
        <div className="ui-card section-card">
          <ProjectDeliveryPanel
            projectId={+id}
            classification={project.classification}
            workPackages={workPackages}
            canManage={canManage}
            canFinance={canFinance}
            onChange={setPhases}
          />
        </div>
      )}

      {activeTab === 'timeline' && (
        <div className="ui-card section-card project-timeline-page">
          <ProjectTimelinePanel
            project={project}
            tasks={tasks}
            phases={phases}
            workPackages={workPackages}
            workPackageFilter={packageFilter}
            onGoToTasks={() => changeTab('tasks')}
          />
        </div>
      )}

      {RAID_ENABLED && activeTab === 'raid' && (
        <div className="ui-card section-card project-panel-card">
          <ProjectRaidPanel projectId={id} people={projectAssignees} canManage={canManage} onChange={setRaidItems} />
        </div>
      )}

      {activeTab === 'tasks' && (
        <ProjectTasksPanel
          projectId={id}
          tasks={tasks}
          workPackages={workPackages}
          packageFilter={packageFilter}
          allPeople={projectAssignees}
          rosterPeople={allPeople}
          chartFilter={chartFilter}
          onClearChartFilter={() => handleChartDrillDown({ clear: true })}
          canManage={canManage}
          loading={tasksLoading}
          backlogItems={backlogItems}
          projectClients={project?.clients || []}
          onReload={reloadTasks}
        />
      )}

      {canHelpdesk && activeTab === 'helpdesk' && (
        <div className="ui-card section-card project-panel-card">
          <ProjectHelpdeskPanel
            issues={issues}
            loading={issuesLoading}
            projectClients={project?.clients || []}
          />
        </div>
      )}

      {activeTab === 'activities' && (
        <div className="ui-card section-card project-panel-card">
          <ProjectCalendarPanel projectId={+id} />
        </div>
      )}

      {activeTab === 'documents' && (
        <div className="ui-card section-card project-panel-card">
          <ProjectDocumentsPanel project={project} canManage={canManage} onUpdated={mergeProject} />
        </div>
      )}

      </div>
    </div>
  );
}


export default ProjectDetail;
