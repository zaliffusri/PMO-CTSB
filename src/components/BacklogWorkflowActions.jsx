import { useEffect, useState } from 'react';
import { api } from '../api';
import { useSubmitLock } from '../hooks/useSubmitLock';
import { isChangeRequestBacklogType } from '../../lib/backlogConstants.js';
import { canUserPromoteBacklogToTask } from '../../lib/permissions.js';
import { isAwaitingCrApproval, isLinkedToTask } from './BacklogTaskLink';

/** CR approval and task creation for a backlog item that has no task yet. */
export default function BacklogWorkflowActions({ item, people = [], user, canManage, onUpdated, onPromoted }) {
  const [promoting, setPromoting] = useState(false);
  const [form, setForm] = useState({ assignee_id: '', estimated_hours: '' });
  const [team, setTeam] = useState(null);
  const { pending: busy, run } = useSubmitLock();

  useEffect(() => { setPromoting(false); }, [item.id]);

  useEffect(() => {
    if (!promoting || !item.project_id) return undefined;
    let live = true;
    api.assignments.list({ project_id: item.project_id })
      .then((rows) => {
        if (!live) return;
        setTeam((Array.isArray(rows) ? rows : []).map((r) => ({
          id: Number(r.person_id),
          name: r.person_name || people.find((p) => Number(p.id) === Number(r.person_id))?.name || `Person #${r.person_id}`,
        })));
      })
      .catch(() => { if (live) setTeam(people); });
    return () => { live = false; };
  }, [promoting, item.project_id, people]);

  const isCr = isChangeRequestBacklogType(item.item_type);
  const rejected = isCr && item.approval_status === 'rejected';
  if (rejected && item.status === 'closed') {
    return (
      <section className="backlog-detail__task">
        <div>
          <p className="backlog-detail__task-label">Change request rejected</p>
          <p className="pmo-table-muted backlog-detail__task-hint">
            {item.approval_note ? `${item.approval_note}. ` : ''}
            {canManage ? 'Change the status to reopen it for a new decision.' : 'This change request will not be worked on.'}
          </p>
        </div>
      </section>
    );
  }
  if (isLinkedToTask(item) || item.task_id || item.status === 'closed') return null;
  const needsApproval = isCr && item.approval_status !== 'approved';
  const canCreateTask = canUserPromoteBacklogToTask(user, item);

  if (!canManage) {
    if (!isAwaitingCrApproval(item)) return null;
    return (
      <section className="backlog-detail__task">
        <div>
          <p className="backlog-detail__task-label">{rejected ? 'Change request rejected' : 'Waiting for CR approval'}</p>
          {!rejected && (
            <p className="pmo-table-muted backlog-detail__task-hint">A task is created once PMO approves this change request.</p>
          )}
        </div>
      </section>
    );
  }

  const finish = async (task) => {
    if (onPromoted) await onPromoted(task);
  };

  const decide = (decision) => run(async () => {
    let note = null;
    if (decision === 'rejected') {
      note = prompt(`Reject ${item.ref_no || item.title}?\n\nThe item will be closed${item.issue_ticket_no ? ` and ticket ${item.issue_ticket_no} marked resolved` : ''}. Enter a reason:`);
      if (note == null) return;
    }
    try {
      const updated = await api.backlogs.approve(item.id, { decision, note });
      onUpdated?.(updated);
      if (updated.task_id) {
        await finish({ id: updated.task_id, name: updated.task_name || updated.title, project_id: updated.project_id });
      }
    } catch (err) {
      alert(err.message || 'Failed to record CR decision');
    }
  });

  if (!isCr && !canCreateTask) {
    return (
      <section className="backlog-detail__task">
        <div>
          <p className="backlog-detail__task-label">In backlog</p>
          <p className="pmo-table-muted backlog-detail__task-hint">
            This item stays in the backlog. Only a change request, or an admin, can turn it into a task.
          </p>
        </div>
      </section>
    );
  }

  if (needsApproval) {
    return (
      <section className="backlog-detail__task">
        <div>
          <p className="backlog-detail__task-label">{rejected ? 'Change request rejected' : 'Waiting for CR approval'}</p>
          <p className="pmo-table-muted backlog-detail__task-hint">
            {rejected
              ? 'This change request was rejected. You can still approve it.'
              : item.issue_id
                ? 'Approving this change request creates a task for the assignee.'
                : 'Approve this change request before turning it into a task.'}
          </p>
        </div>
        <div className="backlog-detail__actions">
          {!rejected && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => decide('rejected')} disabled={busy}>Reject</button>
          )}
          <button type="button" className="btn btn-primary btn-sm" onClick={() => decide('approved')} disabled={busy}>Approve CR</button>
        </div>
      </section>
    );
  }

  const openPromote = () => {
    setForm({
      assignee_id: item.assignee_person_id ? String(item.assignee_person_id) : '',
      estimated_hours: item.estimated_hours ?? '',
    });
    setTeam(null);
    setPromoting(true);
  };

  const options = [...(team || people)];
  const current = item.assignee_person_id ? Number(item.assignee_person_id) : null;
  if (current && !item.issue_id && !options.some((p) => Number(p.id) === current)) {
    options.push({ id: current, name: item.assignee_name || `Person #${current}` });
  }
  const assigneeId = options.some((p) => String(p.id) === form.assignee_id) ? form.assignee_id : '';

  const promote = async (e) => {
    e.preventDefault();
    await run(async () => {
      try {
        const res = await api.backlogs.promoteToTask(item.id, {
          assignee_id: assigneeId ? +assigneeId : null,
          estimated_hours: form.estimated_hours === '' ? null : Number(form.estimated_hours),
        });
        setPromoting(false);
        if (res?.backlog) {
          const { comment_count: _count, ...updated } = res.backlog;
          onUpdated?.(updated);
        }
        await finish(res?.task || { id: res?.backlog?.task_id, name: item.title, project_id: item.project_id });
      } catch (err) {
        alert(err.message || 'Failed to create task from backlog');
      }
    });
  };

  return (
    <section className="backlog-detail__task">
      <div>
        <p className="backlog-detail__task-label">{isCr ? 'CR approved' : item.status === 'fixed' ? 'No linked task' : 'In backlog'}</p>
        <p className="pmo-table-muted backlog-detail__task-hint">
          {isCr
            ? 'Turn this item into a task when work is ready to start. Status, assignee and hours will then be managed on the task.'
            : 'Admin can convert this backlog item to a task. Status, assignee and hours will then be managed on the task.'}
        </p>
      </div>
      {!promoting && (
        <div className="backlog-detail__actions">
          <button type="button" className="btn btn-primary btn-sm" onClick={openPromote} disabled={busy}>
            {isCr ? 'Create task' : 'Convert to task'}
          </button>
        </div>
      )}
      {promoting && (
        <form className="backlog-promote" onSubmit={promote}>
          <div className="form-row form-row-2">
            <label className="form-field">
              <span className="form-field__label">Task assignee</span>
              <select
                className="form-field__input"
                value={assigneeId}
                onChange={(e) => setForm((f) => ({ ...f, assignee_id: e.target.value }))}
              >
                <option value="">Unassigned</option>
                {options.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label className="form-field">
              <span className="form-field__label">Estimated hours</span>
              <input
                type="number"
                min={0}
                step="any"
                className="form-field__input"
                value={form.estimated_hours}
                onChange={(e) => setForm((f) => ({ ...f, estimated_hours: e.target.value }))}
              />
            </label>
          </div>
          {assigneeId && Number(assigneeId) !== Number(item.assignee_person_id || 0) && (
            <p className="pmo-table-muted backlog-detail__task-hint">The assignee will be notified.</p>
          )}
          <div className="backlog-detail__actions backlog-promote__actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPromoting(false)} disabled={busy}>Cancel</button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !team}>{busy ? 'Creating…' : 'Confirm and create task'}</button>
          </div>
        </form>
      )}
    </section>
  );
}
