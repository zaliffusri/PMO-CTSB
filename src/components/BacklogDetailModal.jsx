import { useState, useEffect, useRef, useMemo } from 'react';
import { api } from '../api';
import { useSubmitLock } from '../hooks/useSubmitLock';
import EntityAttachments from './EntityAttachments';
import HoursField from './HoursField';
import BacklogWorkflowActions from './BacklogWorkflowActions';
import {
  BacklogCloseAction,
  BacklogTaskLink,
  BacklogTicketSla,
  backlogTaskSummary,
  isAwaitingCrApproval,
  isLinkedToTask,
} from './BacklogTaskLink';
import { formatProjectDate } from '../../lib/pmoMetrics.js';
import {
  BACKLOG_TYPES,
  BACKLOG_SOURCES,
  BACKLOG_STATUSES,
  BACKLOG_PRIORITIES,
  backlogStatusLabel,
  backlogStatusTone,
  backlogTypeLabel,
  normalizeBacklogType,
} from '../../lib/backlogConstants.js';
import { moduleLabelForCode } from '../../lib/epbtModules.js';
import { personIdForUser, canUserReturnBacklogFromTask } from '../../lib/permissions.js';
import { useEpbtModules } from '../hooks/useEpbtModules.js';

function typeLabel(id) {
  return backlogTypeLabel(id);
}

function sourceLabel(id) {
  return BACKLOG_SOURCES.find((s) => s.id === id)?.label || id;
}

function priorityLabel(id) {
  return BACKLOG_PRIORITIES.find((p) => p.id === id)?.label || id;
}

function DetailTextField({
  label,
  value,
  canEdit,
  multiline = false,
  type = 'text',
  placeholder = '—',
  required = false,
  wide = false,
  onSave,
}) {
  const [draft, setDraft] = useState(value || '');
  useEffect(() => {
    setDraft(value || '');
  }, [value]);

  if (!canEdit) {
    if (type === 'url' && value) {
      return (
        <div>
          <dt>{label}</dt>
          <dd><a href={value} target="_blank" rel="noopener noreferrer">{value}</a></dd>
        </div>
      );
    }
    return (
      <div>
        <dt>{label}</dt>
        <dd>{value || '—'}</dd>
      </div>
    );
  }

  const commit = () => {
    const next = String(draft || '').trim() || null;
    const prev = String(value || '').trim() || null;
    if (required && !next) {
      setDraft(value || '');
      return;
    }
    if (next !== prev) onSave(next);
  };

  return (
    <div className={wide ? 'backlog-detail__fact--wide' : undefined}>
      <dt>{label}</dt>
      <dd>
        {multiline ? (
          <textarea
            aria-label={label}
            className="form-field__input form-field__textarea"
            rows={wide ? 3 : 2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            placeholder={placeholder}
          />
        ) : (
          <input
            aria-label={label}
            className="form-field__input"
            type={type}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            placeholder={placeholder}
          />
        )}
      </dd>
    </div>
  );
}

function HoursInput({ label, value, disabled, onSave }) {
  const [draft, setDraft] = useState(value ?? '');
  useEffect(() => { setDraft(value ?? ''); }, [value]);
  const commit = () => {
    const next = draft === '' ? null : Number(draft);
    const prev = value == null || value === '' ? null : Number(value);
    if (next !== prev) onSave(next);
  };
  return (
    <input
      aria-label={label}
      className="form-field__input"
      type="number"
      min={0}
      step="any"
      placeholder="0"
      value={draft}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    />
  );
}

export default function BacklogDetailModal({
  item,
  people = [],
  user,
  canManage = false,
  workPackages = null,
  projectClients = [],
  onClose,
  onUpdated,
  onDeleted,
  onPromoted = null,
}) {
  const [comments, setComments] = useState([]);
  const [commentText, setCommentText] = useState('');
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionFilter, setMentionFilter] = useState('');
  const [loadingComments, setLoadingComments] = useState(true);
  const textareaRef = useRef(null);
  const { pending: busy, run } = useSubmitLock();
  const { modules: epbtModules } = useEpbtModules();

  const myPersonId = personIdForUser(user, people);
  const isAssignee = myPersonId != null && item.assignee_person_id != null && Number(item.assignee_person_id) === Number(myPersonId);
  const linked = isLinkedToTask(item);
  const canWork = canManage || (isAssignee && !isAwaitingCrApproval(item) && item.status !== 'closed');
  const canUpdateStatus = !linked && canWork;
  const canUpdateHours = !linked && canWork;
  const statusOptions = canManage ? BACKLOG_STATUSES : BACKLOG_STATUSES.filter((s) => s.id !== 'closed');
  const canReturnToBacklog = canUserReturnBacklogFromTask(user) && linked && item.status !== 'closed';

  const [teamIds, setTeamIds] = useState(null);
  const restrictAssignee = Boolean(canManage && !linked && item.issue_id && item.project_id);
  useEffect(() => {
    setTeamIds(null);
    if (!item.project_id || item.project_accessible === false) return undefined;
    let live = true;
    api.assignments.list({ project_id: item.project_id })
      .then((rows) => { if (live) setTeamIds(new Set((rows || []).map((r) => Number(r.person_id)))); })
      .catch(() => {});
    return () => { live = false; };
  }, [item.project_id, item.project_accessible]);
  const assigneePeople = restrictAssignee && teamIds ? people.filter((p) => teamIds.has(Number(p.id))) : people;

  const [loadedPhases, setLoadedPhases] = useState([]);
  useEffect(() => {
    if (workPackages || !canManage || !item.project_id) return undefined;
    let live = true;
    api.workPackages.list({ project_id: item.project_id })
      .then((rows) => { if (live) setLoadedPhases(Array.isArray(rows) ? rows : []); })
      .catch(() => {});
    return () => { live = false; };
  }, [workPackages, canManage, item.project_id]);
  const phases = workPackages || loadedPhases;

  const roster = useMemo(
    () => (teamIds ? people.filter((p) => teamIds.has(Number(p.id))) : people),
    [people, teamIds],
  );

  const mentionCandidates = useMemo(() => {
    const q = mentionFilter.trim().toLowerCase();
    if (!q) return roster.slice(0, 8);
    return roster
      .filter((p) => String(p.name || '').toLowerCase().includes(q)
        || String(p.email || '').toLowerCase().includes(q))
      .slice(0, 8);
  }, [roster, mentionFilter]);

  const loadComments = () => {
    setLoadingComments(true);
    api.backlogs.listComments(item.id)
      .then(setComments)
      .catch(console.error)
      .finally(() => setLoadingComments(false));
  };

  useEffect(() => {
    loadComments();
  }, [item.id]);

  const patchItem = async (partial) => {
    try {
      const updated = await api.backlogs.update(item.id, partial);
      onUpdated?.(updated);
    } catch (err) {
      alert(err.message);
    }
  };

  const returnToBacklog = () => run(async () => {
    if (!confirm(`Move ${item.ref_no || item.title} back to the backlog?\n\nThe linked task stays on the Tasks tab. Status and hours will be managed on the backlog item again.`)) {
      return;
    }
    try {
      const updated = await api.backlogs.returnToBacklog(item.id);
      onUpdated?.(updated);
    } catch (err) {
      alert(err.message || 'Failed to move this item back to the backlog');
    }
  });

  const deleteItem = async () => {
    const label = item.ref_no ? `${item.ref_no}: ${item.title}` : item.title;
    const effects = ['This removes its comments and attachments.'];
    if (item.issue_id) {
      effects.push(`Ticket ${item.issue_ticket_no || ''} goes back to Helpdesk.`.replace('  ', ' '));
      if (linked) effects.push(item.task_status === 'done' ? 'The finished task is kept.' : 'The linked task is also deleted.');
    } else if (linked) {
      effects.push('The linked task is kept.');
    }
    if (!confirm(`Delete backlog item "${label}"?\n\n${effects.join(' ')}`)) {
      return;
    }
    await run(async () => {
      try {
        await api.backlogs.delete(item.id);
        onDeleted?.(item.id);
        onClose?.();
      } catch (err) {
        alert(err.message);
      }
    });
  };

  const insertMention = (person) => {
    const name = person.name || person.email || 'user';
    const el = textareaRef.current;
    const prefix = commentText && !commentText.endsWith(' ') ? `${commentText} ` : commentText;
    setCommentText(`${prefix}@${name} `);
    setMentionOpen(false);
    setMentionFilter('');
    el?.focus();
  };

  const onCommentInput = (e) => {
    const val = e.target.value;
    setCommentText(val);
    const at = val.lastIndexOf('@');
    if (at >= 0 && (at === 0 || /\s/.test(val[at - 1]))) {
      const frag = val.slice(at + 1);
      if (!frag.includes(' ')) {
        setMentionFilter(frag);
        setMentionOpen(true);
        return;
      }
    }
    setMentionOpen(false);
  };

  const submitComment = async (e) => {
    e.preventDefault();
    const body = commentText.trim();
    if (!body) return;
    await run(async () => {
      try {
        const created = await api.backlogs.addComment(item.id, { body });
        setComments((prev) => [...prev, created]);
        setCommentText('');
        setMentionOpen(false);
        onUpdated?.({ ...item, comment_count: (item.comment_count || 0) + 1 });
      } catch (err) {
        alert(err.message);
      }
    });
  };

  const tone = backlogStatusTone(item.status);

  return (
    <div className="modal-backdrop" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-dialog modal-dialog--wide" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-dialog-header project-create-header">
          <div>
            <p className="backlog-detail__ref">{item.ref_no}</p>
            <h2 className="modal-dialog-title">{item.title}</h2>
            <div className="backlog-detail__meta">
              <span className={`backlog-status-badge backlog-status-badge--${tone}`}>
                {backlogStatusLabel(item.status)}
              </span>
              <span className="project-meta-chip">{typeLabel(item.item_type)}</span>
              <span className="pmo-table-muted">{sourceLabel(item.source)} · {priorityLabel(item.priority)}</span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem' }}>
            {canManage && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ color: 'var(--danger)' }}
                onClick={deleteItem}
                disabled={busy}
              >
                Delete
              </button>
            )}
            <button type="button" className="modal-dialog-close" onClick={onClose} aria-label="Close">×</button>
          </div>
        </div>

        <div className="backlog-detail__body">
          {linked && (
            <section className="backlog-detail__task">
              <div>
                <p className="backlog-detail__task-label">{backlogTaskSummary(item)}{item.task_due_date ? ` · Due ${formatProjectDate(item.task_due_date)}` : ''}</p>
                <BacklogTaskLink item={item}>{item.task_name}</BacklogTaskLink>
                <p className="pmo-table-muted backlog-detail__task-hint">
                  {item.status === 'closed'
                    ? 'This backlog item is closed.'
                    : item.task_status === 'done'
                      ? (item.issue_id
                        ? 'The task is done. Closing this item or the helpdesk ticket closes both.'
                        : 'The task is done. PMO can close this item after verifying the work.')
                      : 'Status, assignee and hours are managed on this task.'}
                </p>
              </div>
              <div className="backlog-detail__actions">
                {canReturnToBacklog && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={returnToBacklog} disabled={busy}>
                    Move to backlog
                  </button>
                )}
                <BacklogCloseAction item={item} canManage={canManage} onStatus={(status) => patchItem({ status })} />
              </div>
            </section>
          )}
          <BacklogWorkflowActions
            item={item}
            people={people}
            user={user}
            canManage={canManage}
            onUpdated={onUpdated}
            onPromoted={onPromoted}
          />
          <section className="backlog-detail__section">
            <h3 className="backlog-detail__section-title">Details</h3>
            {(canManage || canUpdateStatus) && (
              <p className="backlog-detail__hint">Changes are saved as soon as you edit a field.</p>
            )}
            {!canManage && item.description && (
              <p className="backlog-detail__description">{item.description}</p>
            )}
            <dl className="backlog-detail__facts">
              {canManage && (
                <>
                  <DetailTextField label="Title" value={item.title} canEdit required wide onSave={(v) => patchItem({ title: v })} />
                  <DetailTextField
                    label="Description"
                    value={item.description}
                    canEdit
                    multiline
                    wide
                    placeholder="What needs to be done…"
                    onSave={(v) => patchItem({ description: v })}
                  />
                </>
              )}
              <div>
                <dt>Type</dt>
                <dd>
                  {canManage ? (
                    <select
                      className="form-field__input"
                      value={normalizeBacklogType(item.item_type)}
                      onChange={(e) => patchItem({ item_type: e.target.value })}
                    >
                      {BACKLOG_TYPES.map((t) => (
                        <option key={t.id} value={t.id}>{t.label}</option>
                      ))}
                    </select>
                  ) : typeLabel(item.item_type)}
                </dd>
              </div>
              <div>
                <dt>Module</dt>
                <dd>
                  {canManage ? (
                    <select
                      className="form-field__input"
                      value={item.module_code || 'XXX'}
                      onChange={(e) => patchItem({ module_code: e.target.value })}
                    >
                      {epbtModules.map((m) => (
                        <option key={m.code} value={m.code}>{m.code} — {m.label}</option>
                      ))}
                    </select>
                  ) : (item.module_code ? `${item.module_code} — ${moduleLabelForCode(item.module_code, epbtModules)}` : '—')}
                </dd>
              </div>
              <DetailTextField
                label="Menu"
                value={item.menu}
                canEdit={canManage}
                onSave={(v) => patchItem({ menu: v })}
              />
              <DetailTextField
                label="Submenu"
                value={item.submenu}
                canEdit={canManage}
                onSave={(v) => patchItem({ submenu: v })}
              />
              <DetailTextField
                label="URL"
                value={item.url}
                canEdit={canManage}
                placeholder="https://…"
                onSave={(v) => patchItem({ url: v })}
              />
              {(projectClients.length > 0 || item.client_name) && (
                <div>
                  <dt>Client</dt>
                  <dd>
                    {canManage ? (
                      <select
                        className="form-field__input"
                        value={item.client_id || ''}
                        onChange={(e) => patchItem({ client_id: e.target.value ? +e.target.value : null })}
                      >
                        <option value="">No client</option>
                        {(
                          projectClients.some((c) => Number(c.id) === Number(item.client_id))
                            ? projectClients
                            : [
                                ...projectClients,
                                ...(item.client_id
                                  ? [{ id: item.client_id, name: item.client_name || `Client #${item.client_id}` }]
                                  : []),
                              ]
                        ).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    ) : (item.client_name || 'No client')}
                  </dd>
                </div>
              )}
              <div>
                <dt>Priority</dt>
                <dd>
                  {canManage ? (
                    <select
                      className="form-field__input"
                      value={item.priority || 'medium'}
                      onChange={(e) => patchItem({ priority: e.target.value })}
                    >
                      {BACKLOG_PRIORITIES.map((p) => (
                        <option key={p.id} value={p.id}>{p.label}</option>
                      ))}
                    </select>
                  ) : priorityLabel(item.priority)}
                </dd>
              </div>
              <div>
                <dt>Assignee</dt>
                <dd>
                  {canManage && !linked ? (
                    <select
                      className="form-field__input"
                      value={item.assignee_person_id || ''}
                      onChange={(e) => patchItem({ assignee_person_id: e.target.value ? +e.target.value : null })}
                    >
                      <option value="">Unassigned</option>
                      {(
                        assigneePeople.some((p) => Number(p.id) === Number(item.assignee_person_id))
                          ? assigneePeople
                          : [
                              ...assigneePeople,
                              ...(item.assignee_person_id
                                ? [{ id: item.assignee_person_id, name: item.assignee_name || `Person #${item.assignee_person_id}` }]
                                : []),
                            ]
                      ).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      {!people.length && !item.assignee_person_id && (
                        <option value="" disabled>Assign people on the People tab first</option>
                      )}
                    </select>
                  ) : (item.assignee_name || 'Unassigned')}
                </dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>
                  {canUpdateStatus ? (
                    <select
                      className="form-field__input"
                      value={item.status}
                      onChange={(e) => {
                        const status = e.target.value;
                        if (status === 'closed' && item.issue_ticket_no && item.issue_status !== 'closed'
                          && !confirm(`Close ${item.ref_no || item.title}?\n\nHelpdesk ticket ${item.issue_ticket_no} will also be closed.`)) return;
                        patchItem({ status });
                      }}
                    >
                      {statusOptions.map((s) => (
                        <option key={s.id} value={s.id}>{s.label}</option>
                      ))}
                    </select>
                  ) : (
                    <span className={`backlog-status-badge backlog-status-badge--${tone}`}>
                      {backlogStatusLabel(item.status)}
                    </span>
                  )}
                </dd>
              </div>
              <DetailTextField
                label="Notes"
                value={item.notes}
                canEdit={canManage}
                multiline
                placeholder="Internal notes…"
                onSave={(v) => patchItem({ notes: v })}
              />
              {canUpdateHours ? (
                <>
                  <div>
                    <dt>Estimated hours</dt>
                    <dd>
                      <HoursInput
                        label="Estimated hours"
                        value={item.estimated_hours}
                        disabled={!canManage}
                        onSave={(v) => patchItem({ estimated_hours: v })}
                      />
                    </dd>
                  </div>
                  <div>
                    <dt>Actual hours</dt>
                    <dd>
                      <HoursInput label="Actual hours" value={item.actual_hours} onSave={(v) => patchItem({ actual_hours: v })} />
                    </dd>
                  </div>
                </>
              ) : (
                <div>
                  <dt>Hours (est / act)</dt>
                  <dd><HoursField estimated={item.estimated_hours} actual={item.actual_hours} readOnly /></dd>
                </div>
              )}
              {(phases.length > 0 || item.work_package_name) && (
                <div>
                  <dt>Phase</dt>
                  <dd>
                    {canManage && phases.length > 0 ? (
                      <select
                        aria-label="Phase"
                        className="form-field__input"
                        value={item.work_package_id || ''}
                        onChange={(e) => patchItem({ work_package_id: e.target.value ? +e.target.value : null })}
                      >
                        <option value="">None</option>
                        {phases.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                      </select>
                    ) : (item.work_package_name || '—')}
                  </dd>
                </div>
              )}
              {item.created_by_name && (
                <div>
                  <dt>Created by</dt>
                  <dd>{item.created_by_name}</dd>
                </div>
              )}
              {item.issue_ticket_no && (
                <div>
                  <dt>Helpdesk</dt>
                  <dd>
                    <BacklogTicketSla item={item} />
                  </dd>
                </div>
              )}
            </dl>
          </section>

          <section className="backlog-detail__section">
            <h3 className="backlog-detail__section-title">Attachments</h3>
            <EntityAttachments entityType="backlog" entityId={item.id} />
          </section>

          <section className="backlog-detail__section backlog-detail__comments">
            <h3 className="backlog-detail__section-title">
              Discussion
              <span className="backlog-detail__count">{comments.length}</span>
            </h3>
            {loadingComments ? (
              <p className="pmo-table-muted">Loading comments…</p>
            ) : comments.length === 0 ? (
              <p className="pmo-table-muted">No comments yet — start the discussion.</p>
            ) : (
              <ul className="backlog-comment-list">
                {comments.map((c) => (
                  <li key={c.id} className="backlog-comment">
                    <div className="backlog-comment__head">
                      <strong>{c.author_name}</strong>
                      <time dateTime={c.created_at}>
                        {new Date(c.created_at).toLocaleString()}
                      </time>
                    </div>
                    <p className="backlog-comment__body">{c.body}</p>
                    {c.mentioned_names?.length > 0 && (
                      <p className="backlog-comment__mentions">
                        Mentioned: {c.mentioned_names.join(', ')}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}

            <form className="backlog-comment-form" onSubmit={submitComment}>
              <div className="backlog-comment-form__wrap">
                <textarea
                  ref={textareaRef}
                  className="form-field__input form-field__textarea backlog-comment-form__input"
                  rows={3}
                  placeholder="Add a comment… Type @ to mention someone"
                  value={commentText}
                  onChange={onCommentInput}
                  disabled={busy}
                />
                {mentionOpen && mentionCandidates.length > 0 && (
                  <ul className="backlog-mention-suggest" role="listbox">
                    {mentionCandidates.map((p) => (
                      <li key={p.id}>
                        <button type="button" onClick={() => insertMention(p)}>
                          @{p.name}
                          {p.email && <span className="pmo-table-muted"> · {p.email}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="backlog-comment-form__actions">
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !commentText.trim()}>
                  {busy ? 'Posting…' : 'Post comment'}
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
