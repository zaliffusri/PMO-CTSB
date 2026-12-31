import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import EntityAttachments from './EntityAttachments';
import TaskComments from './TaskComments';
import { BacklogTicketSla } from './BacklogTaskLink';
import { PHASE_UI } from '../../lib/projectConstants.js';
import { formatProjectDate } from '../../lib/pmoMetrics.js';
import { formatHours } from '../../lib/hoursUtils.js';
import { TASK_STATUS_LABELS, normalizeTaskStatus } from '../../lib/taskStatus.js';
import { backlogStatusLabel } from '../../lib/backlogConstants.js';

const str = (v) => (v == null ? '' : String(v));
const day = (v) => (v ? String(v).slice(0, 10) : '');

function draftFrom(t) {
  return {
    name: t.name || '',
    status: normalizeTaskStatus(t),
    assignee_id: str(t.assignee_id),
    parent_id: str(t.parent_id),
    work_package_id: str(t.work_package_id),
    predecessor_id: str(t.predecessor_id),
    client_id: str(t.client_id),
    planned_start_date: day(t.planned_start_date),
    planned_end_date: day(t.planned_end_date),
    actual_start_date: day(t.actual_start_date),
    actual_end_date: day(t.actual_end_date),
    estimated_hours: str(t.estimated_hours),
    actual_hours: str(t.actual_hours),
  };
}

const ID_FIELDS = new Set(['assignee_id', 'parent_id', 'work_package_id', 'predecessor_id', 'client_id']);
const HOUR_FIELDS = new Set(['estimated_hours', 'actual_hours']);

function buildPatch(base, draft, keys) {
  const patch = {};
  for (const key of keys) {
    if (draft[key] === base[key]) continue;
    const v = draft[key];
    if (ID_FIELDS.has(key) || HOUR_FIELDS.has(key)) patch[key] = v === '' ? null : Number(v);
    else if (key.endsWith('_date')) patch[key] = v || null;
    else if (key === 'name') patch[key] = v.trim();
    else patch[key] = v;
  }
  if (patch.status !== undefined) {
    patch.status = draft.status;
  }
  return patch;
}

function Field({ label, children, wide }) {
  return (
    <label className={`form-field${wide ? ' task-detail__wide' : ''}`}>
      <span className="form-field__label">{label}</span>
      {children}
    </label>
  );
}

export default function TaskDetailModal({
  task,
  tasks = [],
  people = [],
  workPackages = [],
  projectClients = [],
  backlog = null,
  canManage,
  canUpdate,
  canContribute,
  timer,
  onClose,
  onSaved,
  onDelete,
  onAddSubtask,
}) {
  const isGroup = task.task_kind === 'group';
  const base = useMemo(() => draftFrom(task), [task]);
  const [draft, setDraft] = useState(base);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedMsg, setSavedMsg] = useState('');

  const prevBase = useRef(base);
  useEffect(() => {
    const before = prevBase.current;
    prevBase.current = base;
    // Keep unsaved edits when the task refreshes in the background (e.g. timer stop).
    setDraft((d) => {
      const next = { ...base };
      for (const key of Object.keys(base)) {
        if (d[key] !== before[key]) next[key] = d[key];
      }
      return next;
    });
  }, [base]);

  const locked = backlog?.status === 'closed' && !canManage;
  const canEditOwn = canUpdate && !locked;
  const editable = isGroup ? canManage : (canManage || canEditOwn);
  const keys = isGroup
    ? ['name', 'planned_start_date', 'planned_end_date']
    : canManage ? Object.keys(base) : ['status', 'actual_hours'];
  const patch = editable ? buildPatch(base, draft, keys) : {};
  const dirty = Object.keys(patch).length > 0;

  const close = () => {
    if (saving) return;
    if (dirty && !confirm('Discard unsaved changes?')) return;
    onClose();
  };

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const set = (key) => (e) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const setStatus = (status) => setDraft((d) => ({ ...d, status }));

  const save = async (e) => {
    e.preventDefault();
    if (!dirty) return;
    if (!draft.name.trim()) { setError('Task name is required'); return; }
    if (draft.planned_start_date && draft.planned_end_date && draft.planned_end_date < draft.planned_start_date) {
      setError('Planned end date cannot be before the start date');
      return;
    }
    setSaving(true);
    setError('');
    setSavedMsg('');
    try {
      const saved = await api.projectTasks.update(task.id, patch);
      setDraft(draftFrom(saved));
      prevBase.current = draftFrom(saved);
      setSavedMsg(await onSaved(saved) || 'Saved.');
    } catch (err) {
      setError(err.message || 'Could not save task');
    } finally {
      setSaving(false);
    }
  };

  const groups = tasks.filter((t) => t.task_kind === 'group');
  const others = tasks.filter((t) => t.task_kind !== 'group' && Number(t.id) !== Number(task.id));
  const range = (a, b) => (a || b ? `${formatProjectDate(a) || '—'} → ${formatProjectDate(b) || '—'}` : '—');

  return (
    <div className="modal-backdrop" role="presentation" onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="modal-dialog task-detail" role="dialog" aria-modal="true" aria-labelledby="task-detail-title">
        <div className="modal-dialog-header project-create-header">
          <div>
            <p className="project-create-eyebrow">{isGroup ? 'Task group' : task.parent_name || 'Task'}</p>
            <h2 id="task-detail-title" className="modal-dialog-title">{task.name}</h2>
            {backlog && <BacklogTicketSla item={backlog} />}
          </div>
          <button type="button" className="modal-dialog-close" onClick={close} aria-label="Close" disabled={saving}>×</button>
        </div>

        <div className="task-detail__body">
          {backlog?.description && (
            <div className="form-field">
              <span className="form-field__label">{backlog.issue_id ? 'Ticket description' : 'Description'}</span>
              <p className="helpdesk-detail-desc">{backlog.description}</p>
            </div>
          )}
          <form onSubmit={save} className="task-detail__form">
            {canManage ? (
              <div className="task-detail__grid">
                <Field label={isGroup ? 'Group name' : 'Task name'} wide>
                  <input className="ui-input form-field__input" value={draft.name} onChange={set('name')} required />
                </Field>
                {!isGroup && (
                  <>
                    <Field label="Assignee">
                      <select className="ui-input form-field__input" value={draft.assignee_id} onChange={set('assignee_id')}>
                        <option value="">Unassigned</option>
                        {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </Field>
                    <Field label="Status">
                      <select className="ui-input form-field__input" value={draft.status} onChange={(e) => setStatus(e.target.value)}>
                        {Object.entries(TASK_STATUS_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                      </select>
                    </Field>
                    {(projectClients.length > 0 || task.client_name) && (
                      <Field label="Client">
                        <select className="ui-input form-field__input" value={draft.client_id} onChange={set('client_id')}>
                          <option value="">No client</option>
                          {(
                            projectClients.some((c) => String(c.id) === String(draft.client_id))
                              ? projectClients
                              : [
                                  ...projectClients,
                                  ...(draft.client_id
                                    ? [{ id: draft.client_id, name: task.client_name || `Client #${draft.client_id}` }]
                                    : []),
                                ]
                          ).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                      </Field>
                    )}
                  </>
                )}
                <Field label="Planned start">
                  <input type="date" className="ui-input form-field__input" value={draft.planned_start_date} onChange={set('planned_start_date')} />
                </Field>
                <Field label="Planned end">
                  <input type="date" className="ui-input form-field__input" min={draft.planned_start_date || undefined} value={draft.planned_end_date} onChange={set('planned_end_date')} />
                </Field>
                {!isGroup && (
                  <>
                    <Field label="Actual start">
                      <input type="date" className="ui-input form-field__input" value={draft.actual_start_date} onChange={set('actual_start_date')} />
                    </Field>
                    <Field label="Actual end">
                      <input type="date" className="ui-input form-field__input" min={draft.actual_start_date || undefined} value={draft.actual_end_date} onChange={set('actual_end_date')} />
                    </Field>
                    <Field label="Estimated hours">
                      <input type="number" min={0} step="any" className="ui-input form-field__input" value={draft.estimated_hours} onChange={set('estimated_hours')} />
                    </Field>
                    <Field label="Actual hours">
                      <input type="number" min={0} step="any" className="ui-input form-field__input" value={draft.actual_hours} onChange={set('actual_hours')} />
                    </Field>
                    {groups.length > 0 && (
                      <Field label="Group">
                        <select className="ui-input form-field__input" value={draft.parent_id} onChange={set('parent_id')}>
                          <option value="">None</option>
                          {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                        </select>
                      </Field>
                    )}
                    {workPackages.length > 0 && (
                      <Field label={PHASE_UI.singular}>
                        <select className="ui-input form-field__input" value={draft.work_package_id} onChange={set('work_package_id')}>
                          <option value="">None</option>
                          {workPackages.map((wp) => <option key={wp.id} value={wp.id}>{wp.name}</option>)}
                        </select>
                      </Field>
                    )}
                    <Field label="Predecessor (finish-to-start)" wide>
                      <select className="ui-input form-field__input" value={draft.predecessor_id} onChange={set('predecessor_id')}>
                        <option value="">None</option>
                        {others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </Field>
                  </>
                )}
              </div>
            ) : (
              <>
                <dl className="task-detail__facts">
                  {!isGroup && <div><dt>Assignee</dt><dd>{task.assignee_name || 'Unassigned'}</dd></div>}
                  {!isGroup && (task.client_name || projectClients.length > 0) && (
                    <div><dt>Client</dt><dd>{task.client_name || 'No client'}</dd></div>
                  )}
                  {!isGroup && !canEditOwn && <div><dt>Status</dt><dd>{TASK_STATUS_LABELS[base.status]}</dd></div>}
                  <div><dt>Planned</dt><dd>{range(task.planned_start_date, task.planned_end_date)}</dd></div>
                  {!isGroup && <div><dt>Actual</dt><dd>{range(task.actual_start_date, task.actual_end_date)}</dd></div>}
                  <div><dt>Hours</dt><dd>{formatHours(task.actual_hours)} of {formatHours(task.estimated_hours)}</dd></div>
                  {task.work_package_name && <div><dt>{PHASE_UI.singular}</dt><dd>{task.work_package_name}</dd></div>}
                  {task.predecessor_name && <div><dt>Starts after</dt><dd>{task.predecessor_name}</dd></div>}
                </dl>
                {!isGroup && canEditOwn && (
                  <div className="task-detail__grid">
                    <Field label="Status">
                      <select className="ui-input form-field__input" value={draft.status} onChange={(e) => setStatus(e.target.value)}>
                        {Object.entries(TASK_STATUS_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                      </select>
                    </Field>
                    <Field label="Actual hours">
                      <input type="number" min={0} step="any" className="ui-input form-field__input" value={draft.actual_hours} onChange={set('actual_hours')} />
                    </Field>
                  </div>
                )}
              </>
            )}

            {backlog && (
              <p className="pmo-table-muted task-detail__note">
                Linked to <Link to={`/projects/${task.project_id}?tab=backlog&backlog=${backlog.id}`}>{backlog.ref_no || 'a backlog item'}</Link>
                {` (${backlogStatusLabel(backlog.status)})`}.
                {backlog.status === 'closed'
                  ? (canManage ? ' Reopening this task also reopens the linked work.' : ' This work is closed. Ask PMO to reopen it.')
                  : backlog.issue_id
                  ? ' Completing this task resolves the helpdesk ticket.'
                  : ' Completing this task marks the backlog item Fixed.'}
              </p>
            )}
            {patch.assignee_id && (
              <p className="pmo-table-muted task-detail__note">The new assignee will be notified when you save.</p>
            )}
            {error && <p className="form-field__error" role="alert">{error}</p>}
            {savedMsg && !dirty && <p className="task-detail__saved" role="status">{savedMsg}</p>}

            <div className="task-detail__actions">
              <div className="task-detail__actions-left">
                {canManage && (
                  <button type="button" className="btn btn-ghost btn-sm project-task-delete" onClick={() => onDelete(task)} disabled={saving}>
                    Delete
                  </button>
                )}
                {canManage && isGroup && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => onAddSubtask(task)} disabled={saving}>
                    + Add subtask
                  </button>
                )}
                {timer}
              </div>
              {editable && (
                <div className="task-detail__actions-right">
                  {dirty && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setDraft(base); setError(''); }} disabled={saving}>
                      Reset
                    </button>
                  )}
                  <button type="submit" className="btn btn-primary btn-sm" disabled={!dirty || saving}>
                    {saving ? 'Saving…' : 'Save'}
                  </button>
                </div>
              )}
            </div>
          </form>

          {!isGroup && (
            <>
              <TaskComments taskId={task.id} canComment={canContribute} />
              <section className="task-detail__section">
                <EntityAttachments
                  entityType="task"
                  entityId={task.id}
                  readOnly={!canContribute}
                  emptyHint={canContribute ? undefined : 'No attachments.'}
                />
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
