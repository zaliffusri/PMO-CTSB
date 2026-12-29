import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { RAID_KINDS, RAID_STATUSES, RAID_IMPACTS } from '../../lib/raidConstants.js';
import { formatProjectDate, todayIso } from '../../lib/pmoMetrics.js';
import { useLocale } from '../context/LocaleContext';
import UiEmptyState from './UiEmptyState';

const EMPTY = {
  kind: 'risk', title: '', description: '', impact: 'medium', status: 'open',
  mitigation: '', owner_person_id: '', due_date: '',
};

const label = (list, id) => list.find((x) => x.id === id)?.label || id || '—';

function formFrom(r) {
  return {
    kind: r.kind || 'risk',
    title: r.title || '',
    description: r.description || '',
    impact: r.impact || 'medium',
    status: r.status || 'open',
    mitigation: r.mitigation || '',
    owner_person_id: r.owner_person_id != null ? String(r.owner_person_id) : '',
    due_date: r.due_date ? String(r.due_date).slice(0, 10) : '',
  };
}

function isLate(r, today) {
  return r.status !== 'closed' && r.due_date && String(r.due_date).slice(0, 10) < today;
}

export default function ProjectRaidPanel({ projectId, people = [], canManage, onChange }) {
  const { t } = useLocale();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [kindFilter, setKindFilter] = useState('');
  const [showClosed, setShowClosed] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = () => api.raid.list(projectId)
    .then((list) => {
      const next = Array.isArray(list) ? list : [];
      setRows(next);
      onChange?.(next);
    })
    .catch(() => setRows([]))
    .finally(() => setLoading(false));

  useEffect(() => { load(); }, [projectId]);

  const today = todayIso();
  const closedCount = rows.filter((r) => r.status === 'closed').length;
  const visible = useMemo(() => rows.filter((r) => (
    (!kindFilter || r.kind === kindFilter) && (showClosed || r.status !== 'closed')
  )), [rows, kindFilter, showClosed]);

  const open = (r = null) => {
    setEditing(r || { id: null });
    setForm(r ? formFrom(r) : { ...EMPTY, kind: kindFilter || 'risk' });
    setError('');
  };
  const close = () => { if (!busy) setEditing(null); };
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (!canManage) return;
    setBusy(true);
    setError('');
    const payload = {
      ...form,
      title: form.title.trim(),
      description: form.description.trim() || null,
      mitigation: form.mitigation.trim() || null,
      owner_person_id: form.owner_person_id ? +form.owner_person_id : null,
      due_date: form.due_date || null,
    };
    try {
      if (editing.id) await api.raid.update(editing.id, payload);
      else await api.raid.create({ ...payload, project_id: +projectId });
      setEditing(null);
      await load();
    } catch (err) {
      setError(err.message || 'Could not save RAID item');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirm(`Delete "${editing.title}"? This cannot be undone.`)) return;
    setBusy(true);
    setError('');
    try {
      await api.raid.delete(editing.id);
      setEditing(null);
      await load();
    } catch (err) {
      setError(err.message || 'Could not delete RAID item');
    } finally {
      setBusy(false);
    }
  };

  const owners = editing?.owner_person_id && !people.some((p) => Number(p.id) === Number(editing.owner_person_id))
    ? [...people, { id: editing.owner_person_id, name: editing.owner_name || `Person #${editing.owner_person_id}` }]
    : people;

  return (
    <div className="project-raid-panel">
      <div className="section-card__header section-card__header--compact">
        <div>
          <h2 className="section-card__title">{t('raid.title')}</h2>
          <p className="section-card__desc">{t('raid.hint')}</p>
        </div>
        {canManage && (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => open()}>+ {t('raid.add')}</button>
        )}
      </div>

      {rows.length > 0 && (
        <div className="project-panel-filters">
          <div className="chip-group">
            <button type="button" className={`chip-filter ${!kindFilter ? 'active' : ''}`} onClick={() => setKindFilter('')}>All</button>
            {RAID_KINDS.map((k) => (
              <button key={k.id} type="button" className={`chip-filter ${kindFilter === k.id ? 'active' : ''}`} onClick={() => setKindFilter(k.id)}>
                {k.label}
              </button>
            ))}
          </div>
          {closedCount > 0 && (
            <label className="project-panel-check">
              <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
              Show closed ({closedCount})
            </label>
          )}
        </div>
      )}

      {loading ? (
        <div className="page-loading">Loading RAID…</div>
      ) : visible.length === 0 ? (
        <UiEmptyState
          title={rows.length ? 'No matching RAID items' : 'No RAID items yet'}
          description={rows.length ? 'Try another filter or show closed items.' : 'Record risks, assumptions, impediments and dependencies for this project.'}
        />
      ) : (
        <div className="table-wrap">
          <table className="pmo-data-list project-raid-table">
            <thead>
              <tr>
                <th>{t('raid.kind')}</th>
                <th>{t('common.title')}</th>
                <th>{t('raid.impact')}</th>
                <th>{t('common.status')}</th>
                <th>{t('raid.owner')}</th>
                <th>Due</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr
                  key={r.id}
                  className="pmo-click-row"
                  tabIndex={0}
                  onClick={() => open(r)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(r); } }}
                >
                  <td>{label(RAID_KINDS, r.kind)}</td>
                  <td>
                    <strong>{r.title}</strong>
                    {r.mitigation && <div className="pmo-table-muted project-raid-table__mitigation">Mitigation: {r.mitigation}</div>}
                  </td>
                  <td><span className={`raid-impact raid-impact--${r.impact}`}>{label(RAID_IMPACTS, r.impact)}</span></td>
                  <td>{label(RAID_STATUSES, r.status)}</td>
                  <td>{r.owner_name || '—'}</td>
                  <td>
                    {formatProjectDate(r.due_date) || '—'}
                    {isLate(r, today) && <div><span className="project-task-due project-task-due--danger">Overdue</span></div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <div className="modal-backdrop" role="presentation" onClick={(e) => e.target === e.currentTarget && close()}>
          <div className="modal-dialog task-detail" role="dialog" aria-modal="true" aria-labelledby="raid-title">
            <div className="modal-dialog-header project-create-header">
              <div>
                <p className="project-create-eyebrow">RAID</p>
                <h2 id="raid-title" className="modal-dialog-title">{editing.id ? editing.title : 'New RAID item'}</h2>
              </div>
              <button type="button" className="modal-dialog-close" onClick={close} aria-label="Close" disabled={busy}>×</button>
            </div>
            <div className="task-detail__body">
              {canManage ? (
                <form className="task-detail__form" onSubmit={submit}>
                  <div className="task-detail__grid">
                    <label className="form-field task-detail__wide">
                      <span className="form-field__label">{t('common.title')} *</span>
                      <input className="ui-input form-field__input" value={form.title} onChange={set('title')} required maxLength={300} autoFocus={!editing.id} />
                    </label>
                    <label className="form-field">
                      <span className="form-field__label">{t('raid.kind')}</span>
                      <select className="ui-input form-field__input" value={form.kind} onChange={set('kind')}>
                        {RAID_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                      </select>
                    </label>
                    <label className="form-field">
                      <span className="form-field__label">{t('raid.impact')}</span>
                      <select className="ui-input form-field__input" value={form.impact} onChange={set('impact')}>
                        {RAID_IMPACTS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                      </select>
                    </label>
                    <label className="form-field">
                      <span className="form-field__label">{t('common.status')}</span>
                      <select className="ui-input form-field__input" value={form.status} onChange={set('status')}>
                        {RAID_STATUSES.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                      </select>
                    </label>
                    <label className="form-field">
                      <span className="form-field__label">{t('raid.owner')}</span>
                      <select className="ui-input form-field__input" value={form.owner_person_id} onChange={set('owner_person_id')}>
                        <option value="">Unassigned</option>
                        {owners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </label>
                    <label className="form-field">
                      <span className="form-field__label">Due date</span>
                      <input type="date" className="ui-input form-field__input" value={form.due_date} onChange={set('due_date')} />
                    </label>
                    <label className="form-field task-detail__wide">
                      <span className="form-field__label">Description</span>
                      <textarea className="form-field__input form-field__textarea" rows={3} value={form.description} onChange={set('description')} />
                    </label>
                    <label className="form-field task-detail__wide">
                      <span className="form-field__label">Mitigation / action</span>
                      <textarea className="form-field__input form-field__textarea" rows={3} value={form.mitigation} onChange={set('mitigation')} placeholder="What will be done to reduce or resolve this?" />
                    </label>
                  </div>
                  {error && <p className="form-field__error" role="alert">{error}</p>}
                  <div className="task-detail__actions">
                    <div className="task-detail__actions-left">
                      {editing.id && (
                        <button type="button" className="btn btn-ghost btn-sm project-task-delete" onClick={remove} disabled={busy}>{t('action.delete')}</button>
                      )}
                    </div>
                    <div className="task-detail__actions-right">
                      <button type="button" className="btn btn-secondary btn-sm" onClick={close} disabled={busy}>Cancel</button>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
                    </div>
                  </div>
                </form>
              ) : (
                <dl className="task-detail__facts">
                  <div><dt>{t('raid.kind')}</dt><dd>{label(RAID_KINDS, editing.kind)}</dd></div>
                  <div><dt>{t('raid.impact')}</dt><dd>{label(RAID_IMPACTS, editing.impact)}</dd></div>
                  <div><dt>{t('common.status')}</dt><dd>{label(RAID_STATUSES, editing.status)}</dd></div>
                  <div><dt>{t('raid.owner')}</dt><dd>{editing.owner_name || '—'}</dd></div>
                  <div><dt>Due date</dt><dd>{formatProjectDate(editing.due_date) || '—'}</dd></div>
                  <div className="task-detail__wide"><dt>Description</dt><dd>{editing.description || '—'}</dd></div>
                  <div className="task-detail__wide"><dt>Mitigation / action</dt><dd>{editing.mitigation || '—'}</dd></div>
                </dl>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
