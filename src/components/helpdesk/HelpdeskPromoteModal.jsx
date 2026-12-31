import { useEffect, useState } from 'react';
import { api } from '../../api';
import { defaultIssuePromoteDestination } from '../../../lib/issueWorkflow.js';

export default function HelpdeskPromoteModal({
  issue,
  projects,
  people,
  projectId,
  onProjectIdChange,
  assignee,
  onAssigneeChange,
  destination,
  onDestinationChange,
  canChooseDestination = false,
  saving,
  onCancel,
  onSubmit,
}) {
  const [members, setMembers] = useState(null);
  const sendsToTask = (destination || defaultIssuePromoteDestination(issue)) === 'task';

  useEffect(() => {
    setMembers(null);
    if (!projectId) return undefined;
    let live = true;
    api.assignments.list({ project_id: projectId })
      .then((rows) => { if (live) setMembers(Array.isArray(rows) ? rows : []); })
      .catch(() => { if (live) setMembers([]); });
    return () => { live = false; };
  }, [projectId]);

  const team = (members || []).map((m) => ({
    id: Number(m.person_id),
    name: m.person_name || people.find((p) => Number(p.id) === Number(m.person_id))?.name || `Person #${m.person_id}`,
    role: m.role_in_project,
  }));
  const validAssignee = team.some((m) => m.id === Number(assignee));

  useEffect(() => {
    if (members && assignee && !members.some((m) => Number(m.person_id) === Number(assignee))) onAssigneeChange('');
  }, [members, assignee, onAssigneeChange]);

  const options = issue.project_id && !projects.some((p) => Number(p.id) === Number(issue.project_id))
    ? [{ id: issue.project_id, name: issue.project_name || `Project #${issue.project_id}` }, ...projects]
    : projects;
  return (
    <div className="modal-backdrop" role="presentation" onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal-dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-dialog-header project-create-header">
          <div>
            <h2 className="modal-dialog-title">{sendsToTask ? 'Send to task' : 'Send to backlog'}</h2>
            <p className="project-create-subtitle">{issue.title}</p>
          </div>
        </div>
        <form className="project-create-form" onSubmit={onSubmit}>
          <div className="project-create-panel">
            <div className="form-field">
              <label className="form-field__label" htmlFor="promote-project">Project <span className="form-field__required">*</span></label>
              <select id="promote-project" className="form-field__input" value={projectId} onChange={(e) => onProjectIdChange(e.target.value)} required>
                <option value="">— Select project —</option>
                {options.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              {!options.length && (
                <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">
                  Ask the helpdesk leader to link this ticket to a project first.
                </p>
              )}
            </div>
            <div className="form-field">
              <label className="form-field__label" htmlFor="promote-assignee">Assign to project member <span className="form-field__required">*</span></label>
              <select
                id="promote-assignee"
                className="form-field__input"
                value={validAssignee ? assignee : ''}
                onChange={(e) => onAssigneeChange(e.target.value)}
                disabled={!team.length}
                required
              >
                <option value="">{projectId && !members ? 'Loading team…' : '— Select team member —'}</option>
                {team.map((p) => <option key={p.id} value={p.id}>{p.role ? `${p.name} · ${p.role}` : p.name}</option>)}
              </select>
              {members && !team.length && (
                <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">
                  This project has no team yet. PMO needs to add members on the project People tab first.
                </p>
              )}
            </div>
            {canChooseDestination && (
              <fieldset className="form-field">
                <legend className="form-field__label">Send to</legend>
                <label className="helpdesk-detail-desc">
                  <input
                    type="radio"
                    name="promote-destination"
                    value="backlog"
                    checked={!sendsToTask}
                    onChange={() => onDestinationChange('backlog')}
                  />
                  {' '}Backlog
                </label>
                <label className="helpdesk-detail-desc">
                  <input
                    type="radio"
                    name="promote-destination"
                    value="task"
                    checked={sendsToTask}
                    onChange={() => onDestinationChange('task')}
                  />
                  {' '}Task
                </label>
              </fieldset>
            )}
            <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">
              {sendsToTask
                ? 'A task is created in this project straight away. Completing the task resolves this ticket.'
                : 'This ticket is added to the project backlog for this person. Marking the backlog item Fixed resolves this ticket.'}
            </p>
          </div>
          <div className="project-create-footer">
            <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving || !projectId || !validAssignee}>
              {sendsToTask ? 'Create task' : 'Send to backlog'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
