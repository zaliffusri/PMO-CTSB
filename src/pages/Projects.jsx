import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { api } from '../api';
import { useSubmitLock } from '../hooks/useSubmitLock';
import { useAuth } from '../AuthContext';
import { canCreateProject } from '../../lib/permissions.js';
import PageHeader from '../components/PageHeader';
import ProjectCreateModal from '../components/ProjectCreateModal';
import UiEmptyState from '../components/UiEmptyState';
import PageLoadingState from '../components/PageLoadingState';
import PageLoadError from '../components/PageLoadError';
import DataPanel from '../components/DataPanel';
import {
  PROJECT_ENGAGEMENT_TYPES,
  engagementTypeLabel,
  deliveryScopeLabel,
  projectStatusLabel,
} from '../../lib/projectConstants.js';
import {
  enrichProjectsWithHealth,
  healthLabel,
  formatProjectDate,
  deadlineSummary,
  progressColor,
} from '../../lib/pmoMetrics.js';
import { useLocale } from '../context/LocaleContext';

const STATUS_FILTERS = [
  { id: 'active', key: 'status.active' },
  { id: 'all', key: 'common.all' },
  { id: 'on-hold', key: 'status.onHold' },
  { id: 'completed', key: 'status.completed' },
  { id: 'archived', key: 'status.archived' },
];

const STATUS_KEYS = { active: 'status.active', 'on-hold': 'status.onHold', completed: 'status.completed', archived: 'status.archived' };

const HEALTH_FILTERS = [
  { id: 'all', key: 'projects.allHealth' },
  { id: 'on_track', key: 'health.on_track' },
  { id: 'at_risk', key: 'health.at_risk' },
  { id: 'blocked', key: 'health.blocked' },
  { id: 'no_plan', key: 'health.no_plan' },
];

const SORT_OPTIONS = [
  { id: 'health', key: 'projects.sortHealth' },
  { id: 'progress', key: 'projects.sortProgress' },
  { id: 'due', key: 'projects.sortDue' },
  { id: 'name', key: 'projects.sortName' },
];

const HEALTH_ORDER = { blocked: 0, at_risk: 1, no_plan: 2, on_track: 3, completed: 4 };
const FILTER_KEY = 'pmo-projects-filters';
const DEFAULT_FILTERS = {
  search: '',
  status: 'active',
  health: 'all',
  engagement: '',
  client: '',
  manager: '',
  sort: 'health',
};

function loadFilters() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(FILTER_KEY) || '{}');
    return { ...DEFAULT_FILTERS, ...saved };
  } catch {
    return DEFAULT_FILTERS;
  }
}

function statusText(t, status) {
  return STATUS_KEYS[status] ? t(STATUS_KEYS[status]) : projectStatusLabel(status);
}

function projectTypeLine(p) {
  return [p.program_name, p.engagement_type ? engagementTypeLabel(p.engagement_type) : deliveryScopeLabel(p.classification)]
    .filter(Boolean)
    .join(' · ');
}

function HealthBadge({ project: p, pending }) {
  const { t } = useLocale();
  if (pending) return <span className="pmo-health-badge pmo-health-no_plan">…</span>;
  return (
    <span className={`pmo-health-badge pmo-health-${p.health}`} title={p.healthReasons?.join(', ') || undefined}>
      {t(`health.${p.health}`) || healthLabel(p.health)}
    </span>
  );
}

function ProjectProgress({ progress, health }) {
  return (
    <div className="project-progress">
      <div className="pmo-progress-bar" aria-hidden>
        <div
          className="pmo-progress-fill"
          style={{ width: `${progress || 0}%`, background: progressColor(health) }}
        />
      </div>
      <span className="project-progress__value">{progress || 0}%</span>
    </div>
  );
}

function ProjectCard({ project: p, pending }) {
  const { t } = useLocale();
  const deadline = deadlineSummary(p.end_date, p.status);
  const title = String(p?.name || 'Untitled project');
  const typeLine = projectTypeLine(p);

  return (
    <article
      id={`project-card-${p.id}`}
      className={`project-card project-card--compact ui-card project-card--${pending ? 'on_track' : p.health || 'on_track'}`}
    >
      <div className="project-card__body">
        <div className="project-card__top">
          {p.short_code && <span className="project-code">{p.short_code}</span>}
          <span className={`dashboard-badge dashboard-badge-${p.status}`}>{statusText(t, p.status)}</span>
          <span className="project-card__top-health"><HealthBadge project={p} pending={pending} /></span>
        </div>
        <Link to={`/projects/${p.id}`} className="project-card__title project-card__link">{title}</Link>
        <p className="project-card__sub">
          {[p.client_name, typeLine].filter(Boolean).join(' · ') || 'No client linked'}
        </p>
        {!pending && p.healthReason && (
          <p className={`project-health-reason project-health-reason--${p.health}`} title={p.healthReasons.join(', ')}>
            {p.healthReason}
          </p>
        )}
        <ProjectProgress progress={pending ? 0 : p.progress} health={p.health} />
        <dl className="project-card__facts">
          <div>
            <dt>Project manager</dt>
            <dd>{p.manager_name || 'Not assigned'}</dd>
          </div>
          <div>
            <dt>Tasks</dt>
            <dd>
              {pending ? '…' : p.taskCount ?? 0}
              {!pending && p.overdueTasks > 0 && <span className="project-card__overdue"> · {p.overdueTasks} overdue</span>}
            </dd>
          </div>
          <div>
            <dt>Team</dt>
            <dd>{p.member_count ?? 0}</dd>
          </div>
        </dl>
      </div>
      <div className="project-card__footer">
        <span className="project-card__dates">
          {p.start_date || p.end_date
            ? `${formatProjectDate(p.start_date) || '—'} → ${formatProjectDate(p.end_date) || 'Open'}`
            : 'No dates set'}
        </span>
        {deadline && (
          <span className={`project-deadline project-deadline--${deadline.tone}`}>{deadline.label}</span>
        )}
        <Link to={`/projects/${p.id}?tab=timeline`} className="btn btn-ghost btn-sm project-card__timeline">Timeline</Link>
      </div>
    </article>
  );
}

export default function Projects() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const { t } = useLocale();
  const mayCreate = canCreateProject(user);
  const [projects, setProjects] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [tasksLoaded, setTasksLoaded] = useState(false);
  const [clients, setClients] = useState([]);
  const [clientsLoading, setClientsLoading] = useState(false);
  const [clientsError, setClientsError] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [filters, setFilters] = useState(loadFilters);
  const [viewMode, setViewMode] = useState(() => localStorage.getItem('pmo-projects-view') || 'grid');
  const { pending: saving, run } = useSubmitLock();
  const deletedId = location.state?.projectDeleted;

  const setFilter = (key) => (e) => setFilters((f) => ({ ...f, [key]: e.target.value }));

  useEffect(() => {
    try { sessionStorage.setItem(FILTER_KEY, JSON.stringify(filters)); } catch { /* storage unavailable */ }
  }, [filters]);

  const load = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    setTasksLoaded(false);

    // Show portfolio as soon as projects arrive — do not block on the full tasks table.
    api.projects.portfolio()
      .then((pr) => {
        const projectRows = Array.isArray(pr) ? pr : [];
        setProjects(deletedId ? projectRows.filter((p) => Number(p.id) !== Number(deletedId)) : projectRows);
      })
      .catch((err) => {
        console.error(err);
        setProjects([]);
        setLoadError(err?.message || 'Failed to load projects');
      })
      .finally(() => setLoading(false));

    api.projectTasks.list()
      .then((tk) => setTasks(Array.isArray(tk) ? tk : []))
      .catch((err) => {
        console.error(err);
        setTasks([]);
      })
      .finally(() => setTasksLoaded(true));
  }, [deletedId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!deletedId) return;
    // Clear one-shot navigation state so refresh does not keep filtering forever.
    navigate(location.pathname, { replace: true, state: null });
  }, [deletedId, location.pathname, navigate]);

  const loadClients = useCallback(() => {
    setClientsLoading(true);
    setClientsError('');
    api.clients
      .list()
      .then((rows) => setClients(Array.isArray(rows) ? rows : []))
      .catch((err) => {
        console.error(err);
        setClients([]);
        setClientsError(err?.message || 'Could not load companies');
      })
      .finally(() => setClientsLoading(false));
  }, []);

  const openForm = () => {
    setShowForm(true);
    if (!clients.length) loadClients();
  };

  const enriched = useMemo(() => enrichProjectsWithHealth(projects, tasks), [projects, tasks]);
  const activeCount = useMemo(() => enriched.filter((p) => p.status === 'active').length, [enriched]);
  const archivedCount = useMemo(() => enriched.filter((p) => p.status === 'archived').length, [enriched]);

  const clientOptions = useMemo(() => {
    const map = new Map();
    for (const p of projects) {
      for (const c of p.clients || []) map.set(String(c.id), c.name);
    }
    return [...map].map(([id, name]) => ({ id, name })).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }, [projects]);

  const managerOptions = useMemo(() => {
    const map = new Map();
    for (const p of projects) {
      if (p.manager_person_id) map.set(String(p.manager_person_id), p.manager_name);
    }
    return [...map].map(([id, name]) => ({ id, name })).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }, [projects]);

  const filtered = useMemo(() => {
    const { search, status, health, engagement, client, manager, sort } = filters;
    let list = status === 'all'
      ? enriched.filter((p) => p.status !== 'archived')
      : enriched.filter((p) => p.status === status);
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((p) => [
        p.name, p.short_code, p.client_name, p.program_name, p.contract_ref, p.manager_name,
        engagementTypeLabel(p.engagement_type), p.classification,
      ].some((v) => String(v || '').toLowerCase().includes(q)));
    }
    if (health !== 'all') list = list.filter((p) => p.health === health);
    if (engagement) list = list.filter((p) => p.engagement_type === engagement);
    if (client) list = list.filter((p) => (p.client_ids || []).some((cid) => String(cid) === client));
    if (manager === 'none') list = list.filter((p) => !p.manager_person_id);
    else if (manager) list = list.filter((p) => String(p.manager_person_id) === manager);

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'progress') return (b.progress || 0) - (a.progress || 0);
      if (sort === 'due') {
        if (!a.end_date && !b.end_date) return 0;
        if (!a.end_date) return 1;
        if (!b.end_date) return -1;
        return String(a.end_date).localeCompare(String(b.end_date));
      }
      const ha = HEALTH_ORDER[a.health] ?? 9;
      const hb = HEALTH_ORDER[b.health] ?? 9;
      if (ha !== hb) return ha - hb;
      return (b.overdueTasks || 0) - (a.overdueTasks || 0) || a.name.localeCompare(b.name);
    });
    return sorted;
  }, [enriched, filters]);

  const setView = (mode) => {
    setViewMode(mode);
    localStorage.setItem('pmo-projects-view', mode);
  };

  const hasActiveFilters = ['search', 'status', 'health', 'engagement', 'client', 'manager']
    .some((k) => String(filters[k] || '').trim() !== DEFAULT_FILTERS[k]);

  const resetFilters = () => setFilters((f) => ({ ...DEFAULT_FILTERS, sort: f.sort }));

  const submit = async (form) => {
    const name = String(form?.name || '').trim();
    const shortCode = String(form?.short_code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!name) return;
    if (shortCode.length < 2) {
      alert('Project short code is required (at least 2 characters).');
      return;
    }
    await run(async () => {
      try {
        const created = await api.projects.create({
          name,
          short_code: shortCode,
          description: form.description || null,
          engagement_type: form.engagement_type || null,
          status: form.status || 'active',
          start_date: form.start_date || null,
          end_date: form.end_date || null,
          program_name: form.program_name || null,
          contract_ref: form.contract_ref || null,
          template_id: form.template_id || null,
          client_ids: Array.isArray(form.client_ids) ? form.client_ids : [],
        });
        setShowForm(false);
        if (created.template_warning) alert(created.template_warning);
        navigate(`/projects/${created.id}`);
      } catch (err) {
        alert(err.message);
      }
    });
  };

  if (loading) {
    return <PageLoadingState message={t('projects.loading')} />;
  }

  if (loadError && projects.length === 0) {
    return <PageLoadError message={loadError} onRetry={load} />;
  }

  const total = filters.status === 'archived' ? archivedCount : enriched.length - archivedCount;
  const pending = !tasksLoaded;

  return (
    <div className="page-module projects-page">
      <PageHeader
        eyebrow={t('eyebrow.delivery')}
        title={t('page.projects')}
        badge={t('common.activeCount', { n: activeCount })}
        actions={mayCreate && (
          <button type="button" className="btn btn-primary" onClick={openForm}>
            {t('action.addProject')}
          </button>
        )}
      />

      <div className="card section-card module-filter-card helpdesk-toolbar-card projects-toolbar-card">
        <div className="module-toolbar helpdesk-toolbar helpdesk-toolbar--compact projects-toolbar--compact">
          <label className="module-toolbar__field module-toolbar__field--grow">
            <span className="module-toolbar__label">{t('common.search')}</span>
            <input
              type="search"
              className="form-field__input helpdesk-filter-input"
              placeholder={t('projects.searchPlaceholder')}
              value={filters.search}
              onChange={setFilter('search')}
            />
          </label>
          <label className="module-toolbar__field">
            <span className="module-toolbar__label">{t('common.status')}</span>
            <select className="form-field__input helpdesk-filter-input" value={filters.status} onChange={setFilter('status')}>
              {STATUS_FILTERS.map((f) => (
                <option key={f.id} value={f.id}>
                  {t(f.key)}{f.id === 'archived' && archivedCount ? ` (${archivedCount})` : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="module-toolbar__field">
            <span className="module-toolbar__label">{t('common.health')}</span>
            <select className="form-field__input helpdesk-filter-input" value={filters.health} onChange={setFilter('health')}>
              {HEALTH_FILTERS.map((f) => (
                <option key={f.id} value={f.id}>{t(f.key)}</option>
              ))}
            </select>
          </label>
          <label className="module-toolbar__field projects-filter-wide">
            <span className="module-toolbar__label">{t('common.client')}</span>
            <select className="form-field__input helpdesk-filter-input" value={filters.client} onChange={setFilter('client')}>
              <option value="">All clients</option>
              {clientOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="module-toolbar__field projects-filter-wide">
            <span className="module-toolbar__label">Project manager</span>
            <select className="form-field__input helpdesk-filter-input" value={filters.manager} onChange={setFilter('manager')}>
              <option value="">All managers</option>
              {managerOptions.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              <option value="none">Not assigned</option>
            </select>
          </label>
          <label className="module-toolbar__field">
            <span className="module-toolbar__label">{t('common.engagement')}</span>
            <select className="form-field__input helpdesk-filter-input" value={filters.engagement} onChange={setFilter('engagement')}>
              <option value="">{t('common.allTypes')}</option>
              {PROJECT_ENGAGEMENT_TYPES.map((o) => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
          </label>
          <label className="module-toolbar__field">
            <span className="module-toolbar__label">{t('common.sort')}</span>
            <select className="form-field__input helpdesk-filter-input" value={filters.sort} onChange={setFilter('sort')}>
              {SORT_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>{t(o.key)}</option>
              ))}
            </select>
          </label>
          <label className="module-toolbar__field module-toolbar__field--view">
            <span className="module-toolbar__label">View</span>
            <select className="form-field__input helpdesk-filter-input" value={viewMode} onChange={(e) => setView(e.target.value)}>
              <option value="grid">Cards</option>
              <option value="table">Table</option>
            </select>
          </label>
          {hasActiveFilters && (
            <button type="button" className="btn btn-ghost btn-sm helpdesk-filter-reset" onClick={resetFilters}>
              Reset
            </button>
          )}
        </div>
        <p className="helpdesk-filter-summary projects-results" aria-live="polite">
          Showing {filtered.length} of {total} project{total === 1 ? '' : 's'}
          {hasActiveFilters ? ' (filtered)' : ''}
        </p>
      </div>

      <ProjectCreateModal
        open={showForm}
        clients={clients}
        clientsLoading={clientsLoading}
        clientsError={clientsError}
        existingShortCodes={projects.map((p) => p.short_code).filter(Boolean)}
        onRetryClients={loadClients}
        saving={saving}
        onClose={() => setShowForm(false)}
        onSubmit={submit}
      />

      {filtered.length === 0 ? (
        <DataPanel>
          <UiEmptyState
            title="No projects match"
            description="Adjust filters or create a new project to get started."
            action={
              hasActiveFilters ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={resetFilters}>Reset filters</button>
              ) : mayCreate && !showForm ? (
                <button type="button" className="btn btn-primary btn-sm" onClick={openForm}>
                  + Add project
                </button>
              ) : null
            }
          />
        </DataPanel>
      ) : viewMode === 'table' ? (
        <div className="card section-card pmo-data-list-card pmo-data-list-card--fluid">
          <div className="table-wrap pmo-data-list-wrap pmo-data-list-wrap--sticky pmo-data-list-wrap--comfortable">
            <table className="pmo-data-list pmo-portfolio-table projects-table">
              <colgroup>
                <col className="col-primary" />
                <col className="col-health" />
                <col className="col-status hide-mobile" />
                <col className="col-progress" />
                <col className="col-narrow hide-mobile" />
                <col className="col-narrow hide-mobile" />
                <col className="col-manager hide-mobile" />
                <col className="col-package hide-mobile" />
                <col className="col-dates" />
              </colgroup>
              <thead>
                <tr>
                  <th className="pmo-data-list__col-primary">{t('common.project')}</th>
                  <th>{t('common.health')}</th>
                  <th className="hide-mobile">{t('common.status')}</th>
                  <th>{t('common.progress')}</th>
                  <th className="hide-mobile">{t('common.tasks')}</th>
                  <th className="hide-mobile">{t('common.overdue')}</th>
                  <th className="hide-mobile">Project manager</th>
                  <th className="hide-mobile">{t('common.client')}</th>
                  <th>{t('common.due')}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => {
                  const deadline = deadlineSummary(p.end_date, p.status);
                  const open = () => navigate(`/projects/${p.id}`);
                  const typeLine = projectTypeLine(p);
                  return (
                    <tr
                      key={p.id}
                      data-project-id={p.id}
                      className="pmo-click-row"
                      tabIndex={0}
                      onClick={open}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          open();
                        }
                      }}
                    >
                      <td className="pmo-data-list__primary">
                        <div className="projects-table__name">
                          {p.short_code && <span className="project-code">{p.short_code}</span>}
                          <Link to={`/projects/${p.id}`} className="pmo-link-strong" onClick={(e) => e.stopPropagation()}>{p.name}</Link>
                        </div>
                        {typeLine && <div className="pmo-table-muted">{typeLine}</div>}
                      </td>
                      <td>
                        <HealthBadge project={p} pending={pending} />
                        {!pending && p.healthReason && (
                          <div className="project-health-reason project-health-reason--table" title={p.healthReasons.join(', ')}>{p.healthReason}</div>
                        )}
                      </td>
                      <td className="hide-mobile"><span className={`dashboard-badge dashboard-badge-${p.status}`}>{statusText(t, p.status)}</span></td>
                      <td>
                        <div className="pmo-progress-cell">
                          <div className="pmo-progress-bar" aria-hidden>
                            <div className="pmo-progress-fill" style={{ width: `${pending ? 0 : p.progress || 0}%`, background: progressColor(p.health) }} />
                          </div>
                          <span>{pending ? '…' : `${p.progress || 0}%`}</span>
                        </div>
                      </td>
                      <td className="hide-mobile">{pending ? '…' : p.taskCount ?? 0}</td>
                      <td className={`hide-mobile ${p.overdueTasks ? 'pmo-stat-warning' : ''}`}>{pending ? '…' : p.overdueTasks ?? 0}</td>
                      <td className="hide-mobile">
                        {p.manager_name || <span className="pmo-table-muted">Not assigned</span>}
                        <div className="pmo-table-muted">{p.member_count ?? 0} in team</div>
                      </td>
                      <td className="hide-mobile">{p.client_name || '—'}</td>
                      <td>
                        {deadline ? (
                          <span className={`project-deadline project-deadline--${deadline.tone}`}>{deadline.label}</span>
                        ) : (formatProjectDate(p.end_date) || '—')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="project-grid">
          {filtered.map((p) => (
            <ProjectCard key={p.id} project={p} pending={pending} />
          ))}
        </div>
      )}
    </div>
  );
}
