import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useSubmitLock } from '../hooks/useSubmitLock';
import { useAuth } from '../AuthContext';
import UiEmptyState from './UiEmptyState';
import KpiStrip from './KpiStrip';
import DataListShell from './DataListShell';
import BacklogDetailModal from './BacklogDetailModal';
import HoursField from './HoursField';
import { BacklogTicketSla, backlogTaskSummary, isLinkedToTask } from './BacklogTaskLink';
import { priorityClass } from '../utils/issueUi';
import {
  BACKLOG_TYPES,
  BACKLOG_SOURCES,
  BACKLOG_STATUSES,
  BACKLOG_PRIORITIES,
  DEFAULT_BACKLOG_TYPE,
  OPEN_BACKLOG_STATUSES,
  backlogStatusLabel,
  backlogStatusTone,
  backlogTypeLabel,
  isChangeRequestBacklogType,
  normalizeBacklogType,
} from '../../lib/backlogConstants.js';
import { ATTACHMENT_ACCEPT } from '../../lib/attachmentConstants.js';
import { prepareAttachmentUpload } from '../lib/attachmentUpload.js';
import { sumHours, formatHours } from '../../lib/hoursUtils.js';
import { moduleLabelForCode } from '../../lib/epbtModules.js';
import { useEpbtModules } from '../hooks/useEpbtModules.js';
import { matchesClientFilter, nextClientIdForProject, showClientControls } from '../../lib/helpdeskClients.js';

function typeLabel(id) {
  return backlogTypeLabel(id);
}

function sourceLabel(id) {
  return BACKLOG_SOURCES.find((s) => s.id === id)?.label || id;
}

function statusLabel(id) {
  return backlogStatusLabel(id);
}

const PRIORITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 };
const isQueued = (b) => !isLinkedToTask(b) && OPEN_BACKLOG_STATUSES.has(b.status);
const isReadyToClose = (b) => isLinkedToTask(b) && b.task_status === 'done' && b.status !== 'closed';

function emptyBacklogForm(workPackageFilter = '') {
  return {
    title: '',
    description: '',
    item_type: DEFAULT_BACKLOG_TYPE,
    module_code: 'XXX',
    menu: '',
    submenu: '',
    url: '',
    notes: '',
    status: 'open',
    priority: 'medium',
    assignee_person_id: '',
    source: 'manual',
    estimated_hours: '',
    actual_hours: '',
    phase_id: '',
    work_package_id: workPackageFilter || '',
    client_id: '',
  };
}

function formatPendingBytes(n) {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function isImageFile(file) {
  if (file?.type?.startsWith('image/')) return true;
  return /\.(png|jpe?g|gif|webp)$/i.test(String(file?.name || ''));
}

export default function ProjectBacklogPanel({
  projectId,
  people = [],
  workPackages = [],
  workPackageFilter = '',
  canManage = false,
  onPromoted = null,
  onItemsChange = null,
  openBacklogId = null,
  onCloseDeepLink = null,
  onLinkedChange = null,
  projectClients = [],
}) {
  const clientControls = showClientControls(projectClients);
  const { user } = useAuth();
  const { modules: epbtModules } = useEpbtModules();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState('all');
  const [filterSource, setFilterSource] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterStage, setFilterStage] = useState('all');
  const [filterClient, setFilterClient] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [detailItem, setDetailItem] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(() => emptyBacklogForm(workPackageFilter));
  const [pendingFiles, setPendingFiles] = useState([]);
  const [pendingPreviews, setPendingPreviews] = useState([]);
  const { pending: busy, run } = useSubmitLock();

  useEffect(() => {
    const next = pendingFiles.map((file, idx) => {
      const image = isImageFile(file);
      return {
        idx,
        file,
        image,
        url: image ? URL.createObjectURL(file) : null,
      };
    });
    setPendingPreviews(next);
    return () => {
      next.forEach((p) => {
        if (p.url) URL.revokeObjectURL(p.url);
      });
    };
  }, [pendingFiles]);

  const load = () => {
    setLoading(true);
    api.backlogs.list({ project_id: projectId })
      .then(setItems)
      .catch(console.error)
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, [projectId]);

  useEffect(() => {
    if (!loading) onItemsChange?.(items);
  }, [items, loading, onItemsChange]);

  useEffect(() => {
    if (!openBacklogId || !items.length) return;
    const found = items.find((b) => Number(b.id) === +openBacklogId);
    if (found) setDetailItem(found);
  }, [openBacklogId, items]);

  const closeDetail = () => {
    setDetailItem(null);
    if (openBacklogId) onCloseDeepLink?.();
  };

  const scoped = useMemo(
    () => (workPackageFilter ? items.filter((b) => Number(b.work_package_id) === +workPackageFilter) : items),
    [items, workPackageFilter],
  );

  const stats = useMemo(() => {
    const queued = scoped.filter(isQueued);
    const countOf = (type) => queued.filter((b) => normalizeBacklogType(b.item_type) === type).length;
    return {
      queued: queued.length,
      ready: scoped.filter(isReadyToClose).length,
      cr: countOf('change_request'),
      bugs: countOf('defect'),
      changes: countOf('data'),
      estHours: Math.round(sumHours(queued, 'estimated_hours') * 10) / 10,
    };
  }, [scoped]);

  const visible = useMemo(() => {
    let list = scoped;
    if (filterType !== 'all') {
      list = list.filter((b) => normalizeBacklogType(b.item_type) === filterType);
    }
    if (filterSource !== 'all') list = list.filter((b) => b.source === filterSource);
    if (filterStatus !== 'all') list = list.filter((b) => b.status === filterStatus);
    if (filterStage === 'queued') list = list.filter(isQueued);
    if (filterStage === 'task') list = list.filter(isLinkedToTask);
    if (filterStage === 'ready') list = list.filter(isReadyToClose);
    if (clientControls && filterClient !== 'all') {
      list = list.filter((b) => matchesClientFilter(b.client_id, filterClient));
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((b) => (
        String(b.ref_no || '').toLowerCase().includes(q)
        || String(b.title || '').toLowerCase().includes(q)
        || String(b.menu || '').toLowerCase().includes(q)
        || String(b.submenu || '').toLowerCase().includes(q)
        || String(b.module_code || '').toLowerCase().includes(q)
        || String(b.client_name || '').toLowerCase().includes(q)
        || String(b.issue_ticket_no || '').toLowerCase().includes(q)
        || String(b.issue_external_ticket_ref || '').toLowerCase().includes(q)
      ));
    }
    const rank = (b) => (b.status === 'closed' ? 10 : 0) + (PRIORITY_RANK[b.priority] ?? 2);
    return [...list].sort((a, b) => rank(a) - rank(b));
  }, [scoped, filterType, filterSource, filterStatus, filterStage, filterClient, clientControls, searchQuery]);

  const handleItemUpdated = (updated) => {
    const prevItem = items.find((b) => Number(b.id) === Number(updated.id));
    setItems((prev) => prev.map((b) => (b.id === updated.id ? { ...b, ...updated } : b)));
    setDetailItem((prev) => (prev?.id === updated.id ? { ...prev, ...updated } : prev));
    if (prevItem && (updated.issue_id || updated.task_id)
      && (prevItem.status !== updated.status
        || Number(prevItem.assignee_person_id || 0) !== Number(updated.assignee_person_id || 0)
        || Number(prevItem.work_package_id || 0) !== Number(updated.work_package_id || 0)
        || Number(prevItem.client_id || 0) !== Number(updated.client_id || 0)
        || Number(prevItem.task_id || 0) !== Number(updated.task_id || 0))) {
      onLinkedChange?.();
    }
  };

  const openCreateForm = () => {
    const next = emptyBacklogForm(workPackageFilter);
    next.client_id = nextClientIdForProject({ client_ids: projectClients.map((c) => c.id) }, filterClient !== 'all' && filterClient !== 'none' ? filterClient : '');
    setForm(next);
    setPendingFiles([]);
    setShowForm(true);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!form.title.trim()) return;
    if (!form.menu.trim()) {
      alert('Menu is required (used in the reference ID).');
      return;
    }
    await run(async () => {
      try {
        const created = await api.backlogs.create({
          project_id: +projectId,
          title: form.title.trim(),
          description: form.description || null,
          item_type: form.item_type,
          module_code: form.module_code || null,
          menu: form.menu || null,
          submenu: form.submenu || null,
          url: form.url || null,
          notes: form.notes || null,
          status: form.status,
          priority: form.priority,
          source: form.source || 'manual',
          assignee_person_id: form.assignee_person_id ? +form.assignee_person_id : null,
          estimated_hours: form.estimated_hours || null,
          actual_hours: form.actual_hours || null,
          phase_id: form.phase_id || null,
          work_package_id: form.work_package_id || null,
          client_id: form.client_id ? +form.client_id : null,
        });
        const backlogId = created?.id;
        if (backlogId && pendingFiles.length) {
          for (const file of pendingFiles) {
            try {
              const prepared = await prepareAttachmentUpload(file);
              await api.attachments.create({
                entity_type: 'backlog',
                entity_id: backlogId,
                kind: 'file',
                file_name: prepared.file_name,
                mime_type: prepared.mime_type,
                data_url: prepared.data_url,
              });
            } catch (attachErr) {
              console.warn('backlog attachment upload failed', attachErr);
              alert(attachErr?.message || 'Attachment upload failed');
            }
          }
        }
        setShowForm(false);
        setPendingFiles([]);
        setForm(emptyBacklogForm(workPackageFilter));
        load();
      } catch (err) {
        alert(err.message);
      }
    });
  };

  if (loading) return <div className="page-loading">Loading backlog…</div>;

  return (
    <div className="project-backlog-panel">
      <KpiStrip
        aria-label="Backlog summary"
        items={[
          {
            id: 'queued',
            label: 'In backlog',
            value: stats.queued,
            onClick: () => setFilterStage((s) => (s === 'queued' ? 'all' : 'queued')),
            className: filterStage === 'queued' ? 'kpi-strip-item--active' : '',
          },
          { id: 'cr', label: 'Permohonan perubahan', value: stats.cr, valueClass: 'pmo-stat-warning' },
          { id: 'bugs', label: 'Lapor masalah sistem', value: stats.bugs, valueClass: 'pmo-stat-danger' },
          { id: 'changes', label: 'Pembetulan data', value: stats.changes },
          { id: 'est', label: 'Est hours in backlog', value: formatHours(stats.estHours) },
          {
            id: 'ready',
            label: 'Ready to close',
            value: stats.ready,
            onClick: () => setFilterStage((s) => (s === 'ready' ? 'all' : 'ready')),
            className: filterStage === 'ready' ? 'kpi-strip-item--active' : '',
          },
        ]}
      />

      <div className="section-card__header section-card__header--compact">
        <div>
          <h2 className="section-card__title">Product backlog</h2>
          <p className="section-card__desc">Review and prioritise requests here, then turn approved work into a task.</p>
        </div>
        {canManage && (
          <div className="card-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={openCreateForm}>+ Backlog item</button>
          </div>
        )}
      </div>

      <div className="card section-card helpdesk-toolbar-card">
        <div className="module-toolbar helpdesk-toolbar helpdesk-toolbar--compact">
          <label className="module-toolbar__field module-toolbar__field--grow">
            <span className="module-toolbar__label">Search</span>
            <input
              type="search"
              className="form-field__input helpdesk-filter-input"
              placeholder="Ref, title, helpdesk ticket…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </label>
          <label className="module-toolbar__field">
            <span className="module-toolbar__label">Type</span>
            <select className="form-field__input helpdesk-filter-input" value={filterType} onChange={(e) => setFilterType(e.target.value)}>
              <option value="all">All types</option>
              {BACKLOG_TYPES.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </select>
          </label>
          <label className="module-toolbar__field">
            <span className="module-toolbar__label">Source</span>
            <select className="form-field__input helpdesk-filter-input" value={filterSource} onChange={(e) => setFilterSource(e.target.value)}>
              <option value="all">All sources</option>
              {BACKLOG_SOURCES.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
          </label>
          <label className="module-toolbar__field">
            <span className="module-toolbar__label">Stage</span>
            <select className="form-field__input helpdesk-filter-input" value={filterStage} onChange={(e) => setFilterStage(e.target.value)}>
              <option value="all">All stages</option>
              <option value="queued">In backlog</option>
              <option value="task">Turned into task</option>
              <option value="ready">Ready to close</option>
            </select>
          </label>
          <label className="module-toolbar__field">
            <span className="module-toolbar__label">Status</span>
            <select className="form-field__input helpdesk-filter-input" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
              <option value="all">All statuses</option>
              {BACKLOG_STATUSES.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
          </label>
          {clientControls && (
            <label className="module-toolbar__field">
              <span className="module-toolbar__label">Client</span>
              <select className="form-field__input helpdesk-filter-input" value={filterClient} onChange={(e) => setFilterClient(e.target.value)}>
                <option value="all">All clients</option>
                <option value="none">No client</option>
                {projectClients.map((c) => (
                  <option key={c.id} value={String(c.id)}>{c.name}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p className="helpdesk-filter-summary" aria-live="polite">
          Showing {visible.length} of {items.length} items · Click an item to view or update it
        </p>
      </div>

      {visible.length === 0 ? (
        <UiEmptyState
          title={items.length ? 'No matching backlog items' : 'No backlog items yet'}
          description={items.length ? 'Try changing the filters.' : <>Promote an issue from <Link to="/helpdesk">Helpdesk</Link> or add a new item.</>}
        />
      ) : (
        <DataListShell count={visible.length} total={items.length} comfortable fluid aria-label="Backlog items">
          <table className="pmo-data-list pmo-portfolio-table backlog-table">
            <colgroup>
              <col className="col-ticket" />
              <col className="col-module" />
              {clientControls && <col className="col-client hide-mobile" />}
              <col className="col-issue" />
              <col className="col-type" />
              {workPackages.length > 0 && <col className="col-package hide-mobile" />}
              <col className="col-status" />
              <col className="col-source hide-mobile" />
              <col className="col-assignee" />
              <col className="col-hours" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">Ref</th>
                <th scope="col">Module</th>
                {clientControls && <th scope="col" className="hide-mobile">Client</th>}
                <th scope="col" className="pmo-data-list__col-primary">Item</th>
                <th scope="col">Type / Priority</th>
                {workPackages.length > 0 && <th scope="col" className="hide-mobile">Phase</th>}
                <th scope="col">Status</th>
                <th scope="col" className="hide-mobile">Source</th>
                <th scope="col">Assignee</th>
                <th scope="col" title="Estimated / actual hours">Hours</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((item) => {
                const moduleCode = item.module_code || '';
                const moduleTitle = moduleCode
                  ? moduleLabelForCode(moduleCode, epbtModules)
                  : '';
                const linked = isLinkedToTask(item);
                const crState = !linked && (item.status !== 'closed' || item.approval_status === 'rejected') && isChangeRequestBacklogType(item.item_type)
                  ? (item.approval_status === 'approved' ? 'CR approved' : item.approval_status === 'rejected' ? 'CR rejected' : 'Awaiting CR approval')
                  : null;

                return (
                <tr
                  key={item.id}
                  className={`backlog-row${detailItem?.id === item.id ? ' helpdesk-row--selected' : ''}`}
                  tabIndex={0}
                  aria-label={`Open ${item.ref_no || ''} ${item.title}`}
                  onClick={() => setDetailItem(item)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setDetailItem(item);
                    }
                  }}
                >
                  <td className="backlog-table__ref">{item.ref_no || '—'}</td>
                  <td className="backlog-table__module" title={moduleCode || undefined}>
                    {moduleTitle || moduleCode || '—'}
                  </td>
                  {clientControls && (
                    <td className="hide-mobile">{item.client_name || <span className="pmo-table-muted">No client</span>}</td>
                  )}
                  <td className="pmo-data-list__primary">
                    <span className="backlog-table__title">{item.title}</span>
                    <BacklogTicketSla item={item} link={false} />
                    {linked && <span className="pmo-data-list__meta backlog-table__task">{backlogTaskSummary(item)}</span>}
                    {crState && <span className="pmo-data-list__meta backlog-table__task">{crState}</span>}
                  </td>
                  <td>
                    {typeLabel(item.item_type)}
                    <div className="backlog-table__priority">
                      <span className={`issue-priority ${priorityClass(item.priority)}`}>{item.priority || 'medium'}</span>
                    </div>
                  </td>
                  {workPackages.length > 0 && (
                    <td className="hide-mobile">{item.work_package_name || '—'}</td>
                  )}
                  <td>
                    <span className={`backlog-status-badge backlog-status-badge--${backlogStatusTone(item.status)}`}>
                      {statusLabel(item.status)}
                    </span>
                  </td>
                  <td className="hide-mobile">{sourceLabel(item.source)}</td>
                  <td>{item.assignee_name || <span className="pmo-table-muted">Unassigned</span>}</td>
                  <td className="backlog-table__hours">
                    <HoursField estimated={item.estimated_hours} actual={item.actual_hours} readOnly />
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </DataListShell>
      )}

      {showForm && (
        <div className="modal-backdrop" role="presentation" onClick={(e) => e.target === e.currentTarget && !busy && setShowForm(false)}>
          <div className="modal-dialog modal-dialog--project-create" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="modal-dialog-header project-create-header">
              <h2 className="modal-dialog-title">New backlog item</h2>
              <button type="button" className="modal-dialog-close" onClick={() => setShowForm(false)} aria-label="Close">×</button>
            </div>
            <form className="project-create-form" onSubmit={submit}>
              <div className="project-create-panel">
                <div className="form-row form-row-2">
                  <div className="form-field">
                    <label className="form-field__label">Type <span className="form-field__required">*</span></label>
                    <select
                      className="form-field__input"
                      value={form.item_type}
                      onChange={(e) => setForm((f) => ({ ...f, item_type: e.target.value }))}
                      required
                    >
                      {BACKLOG_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                    </select>
                  </div>
                  <div className="form-field">
                    <label className="form-field__label">Module <span className="form-field__required">*</span></label>
                    <select
                      className="form-field__input"
                      value={form.module_code}
                      onChange={(e) => setForm((f) => ({ ...f, module_code: e.target.value }))}
                      required
                    >
                      {epbtModules.map((m) => (
                        <option key={m.code} value={m.code}>{m.code} — {m.label}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="form-field">
                  <label className="form-field__label">Backlog item <span className="form-field__required">*</span></label>
                  <input
                    className="form-field__input"
                    value={form.title}
                    onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                    required
                    placeholder="Short name for this backlog item"
                  />
                </div>
                <div className="form-row form-row-2">
                  <div className="form-field">
                    <label className="form-field__label">Menu <span className="form-field__required">*</span></label>
                    <input
                      className="form-field__input"
                      value={form.menu}
                      onChange={(e) => setForm((f) => ({ ...f, menu: e.target.value }))}
                      placeholder="e.g. Cukai"
                      required
                      title="Used in reference ID: MENU-PROJECT-MODULE-0001"
                    />
                  </div>
                  <div className="form-field">
                    <label className="form-field__label">Submenu</label>
                    <input
                      className="form-field__input"
                      value={form.submenu}
                      onChange={(e) => setForm((f) => ({ ...f, submenu: e.target.value }))}
                      placeholder="e.g. Bil Cukai"
                    />
                  </div>
                </div>
                <div className="form-field">
                  <label className="form-field__label">Description</label>
                  <textarea
                    className="form-field__input form-field__textarea"
                    rows={3}
                    value={form.description}
                    onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                    placeholder="What needs to be done…"
                  />
                </div>
                <div className="form-field">
                  <label className="form-field__label">Attachment</label>
                  {pendingPreviews.length > 0 && (
                    <ul className="entity-attachments__list backlog-pending-attachments">
                      {pendingPreviews.map(({ idx, file, image, url }) => (
                        <li key={`${file.name}-${idx}-${file.size}`} className="entity-attachments__item">
                          {image && url ? (
                            <img className="entity-attachments__thumb" src={url} alt={file.name} />
                          ) : (
                            <span className="entity-attachments__icon" aria-hidden>📎</span>
                          )}
                          <div className="entity-attachments__meta">
                            <span className="pmo-link-strong">{file.name}</span>
                            <span className="pmo-table-muted">{formatPendingBytes(file.size)}</span>
                          </div>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => setPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
                            title="Remove"
                          >
                            ×
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <label className="btn btn-secondary btn-sm entity-attachments__upload-btn" style={{ marginTop: pendingPreviews.length ? '0.5rem' : 0 }}>
                    + Add file
                    <input
                      type="file"
                      accept={ATTACHMENT_ACCEPT}
                      multiple
                      className="sr-only"
                      onChange={(e) => {
                        const files = [...(e.target.files || [])];
                        e.target.value = '';
                        if (!files.length) return;
                        setPendingFiles((prev) => [...prev, ...files]);
                      }}
                    />
                  </label>
                  {!pendingPreviews.length && (
                    <p className="pmo-table-muted" style={{ margin: '0.35rem 0 0', fontSize: '0.82rem' }}>
                      Screenshots, PDF, Office, or zip — max 2.5 MB (images are compressed automatically).
                    </p>
                  )}
                </div>
                <div className="form-field">
                  <label className="form-field__label">URL</label>
                  <input
                    className="form-field__input"
                    type="text"
                    value={form.url}
                    onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
                    placeholder="https://…"
                  />
                </div>
                {projectClients.length > 0 && (
                  <div className="form-field">
                    <label className="form-field__label">Client</label>
                    <select
                      className="form-field__input"
                      value={form.client_id}
                      onChange={(e) => setForm((f) => ({ ...f, client_id: e.target.value }))}
                    >
                      <option value="">No client</option>
                      {projectClients.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="form-row form-row-2">
                  <div className="form-field">
                    <label className="form-field__label">Assignee</label>
                    <select
                      className="form-field__input"
                      value={form.assignee_person_id}
                      onChange={(e) => setForm((f) => ({ ...f, assignee_person_id: e.target.value }))}
                    >
                      <option value="">Unassigned</option>
                      {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      {!people.length && (
                        <option value="" disabled>Assign people on the People tab first</option>
                      )}
                    </select>
                  </div>
                  <div className="form-field">
                    <label className="form-field__label">Status <span className="form-field__required">*</span></label>
                    <select
                      className="form-field__input"
                      value={form.status}
                      onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
                      required
                    >
                      {BACKLOG_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                    </select>
                  </div>
                </div>
                <div className="form-row form-row-2">
                  <div className="form-field">
                    <label className="form-field__label">Priority <span className="form-field__required">*</span></label>
                    <select
                      className="form-field__input"
                      value={form.priority}
                      onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value }))}
                      required
                    >
                      {BACKLOG_PRIORITIES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                  </div>
                  <div className="form-field">
                    <label className="form-field__label">Estimated hours</label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      className="form-field__input"
                      value={form.estimated_hours}
                      onChange={(e) => setForm((f) => ({ ...f, estimated_hours: e.target.value }))}
                    />
                  </div>
                </div>
                {workPackages.length > 0 && (
                  <div className="form-field">
                    <label className="form-field__label" htmlFor="backlog-new-phase">Phase</label>
                    <select
                      id="backlog-new-phase"
                      className="form-field__input"
                      value={form.work_package_id}
                      onChange={(e) => setForm((f) => ({ ...f, work_package_id: e.target.value }))}
                    >
                      <option value="">None</option>
                      {workPackages.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </select>
                  </div>
                )}
                <div className="form-field">
                  <label className="form-field__label">Notes</label>
                  <textarea
                    className="form-field__input form-field__textarea"
                    rows={2}
                    value={form.notes}
                    onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                    placeholder="Internal notes…"
                  />
                </div>
              </div>
              <div className="project-create-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setShowForm(false)} disabled={busy}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {detailItem && (
        <BacklogDetailModal
          item={detailItem}
          people={people}
          user={user}
          canManage={canManage}
          workPackages={workPackages}
          projectClients={projectClients}
          onClose={closeDetail}
          onUpdated={handleItemUpdated}
          onPromoted={async (task) => {
            if (typeof onPromoted === 'function') await onPromoted(task);
            else load();
          }}
          onDeleted={(id) => {
            closeDetail();
            setItems((prev) => prev.filter((b) => Number(b.id) !== Number(id)));
            if (detailItem.issue_id || detailItem.task_id) onLinkedChange?.();
            load();
          }}
        />
      )}

    </div>
  );
}
