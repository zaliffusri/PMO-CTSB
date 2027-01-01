import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import EntityAttachments from '../EntityAttachments';
import { priorityClass, levelClass } from '../../utils/issueUi';
import { statusLabel } from '../../utils/helpdeskUi';
import { normalizeC360TicketNo } from '../../../lib/c360.js';
import {
  ISSUE_PRIORITIES,
  issueCategoryLabel,
  issueCategoryOptions,
  issuePriorityLabel,
  ISSUE_STATUSES,
  resolutionMethodLabel,
  intakeChannelLabel,
} from '../../../lib/issueConstants.js';
import {
  OPEN_ISSUE_STATUSES,
  nextSupportLevel,
  supportLevelLabel,
  linkedIssueStatusOptions,
  issueStatusOptions,
  isBacklogWorkDone,
  isChangeRequestIssue,
} from '../../../lib/issueWorkflow.js';
import { categoryDetailRows, cleanCategoryDetails } from '../../../lib/issueCategoryFields.js';
import { formatAuditWhen, toApiDateTimeValue, toDatetimeLocalValue } from '../../utils/calendarUtils';
import HelpdeskActivity from './HelpdeskActivity';
import HelpdeskCategoryFields from './HelpdeskCategoryFields';
import HelpdeskFeedback from './HelpdeskFeedback';
import { clientsForTicket, nextClientIdForProject } from '../../../lib/helpdeskClients.js';
import { helpdeskAssigneeOptions } from '../../../lib/permissions.js';

export default function HelpdeskIssueDetail({
  issue,
  projects,
  clients,
  people = [],
  mayAssign,
  canEditFields = false,
  canUpdateStatus,
  onOpenBacklog,
  saving,
  onClose,
  onPatchIssue,
  onOpenResolve,
  onOpenEscalate,
  onPromoteToBacklog,
  onDeleteIssue,
  canResolve,
  canEscalate,
  canChooseDestination = false,
}) {
  const nextLevel = nextSupportLevel(issue.support_level);
  const [status, setStatus] = useState(issue.status || 'open');
  const [assigneeId, setAssigneeId] = useState(issue.assignee_person_id ? String(issue.assignee_person_id) : '');
  const [projectId, setProjectId] = useState(issue.project_id ? String(issue.project_id) : '');
  const [clientId, setClientId] = useState(issue.client_id ? String(issue.client_id) : '');
  const [priority, setPriority] = useState(issue.priority || 'medium');
  const [classificationReason, setClassificationReason] = useState('');
  const [category, setCategory] = useState(issue.category || 'other');
  const [categoryDetails, setCategoryDetails] = useState(issue.category_details || {});
  const [c360No, setC360No] = useState(issue.c360_ticket_no || '');
  const [submittedAt, setSubmittedAt] = useState(toDatetimeLocalValue(issue.submitted_at));
  const [activityTick, setActivityTick] = useState(0);
  const linked = Boolean(issue.backlog_id);
  const allowedStatuses = linked
    ? linkedIssueStatusOptions(issue, issue.backlog_status, mayAssign)
    : issueStatusOptions(issue, mayAssign);
  const statusOptions = ISSUE_STATUSES.filter((s) => allowedStatuses.includes(s.id));
  const showStatus = canUpdateStatus && statusOptions.length > 1;
  const canEdit = Boolean(canEditFields || showStatus || issue.can_reclassify);

  useEffect(() => {
    setStatus(issue.status || 'open');
    setCategory(issue.category || 'other');
    setCategoryDetails(issue.category_details || {});
    setAssigneeId(issue.assignee_person_id ? String(issue.assignee_person_id) : '');
    setProjectId(issue.project_id ? String(issue.project_id) : '');
    setClientId(issue.client_id ? String(issue.client_id) : '');
    setPriority(issue.priority || 'medium');
    setClassificationReason('');
    setC360No(issue.c360_ticket_no || '');
    setSubmittedAt(toDatetimeLocalValue(issue.submitted_at));
  }, [issue]);

  // Follow the category picked in the form, because sending the ticket saves it first.
  const sendsToTask = isChangeRequestIssue({ ...issue, category });
  const categoryChanged = category !== (issue.category || 'other');
  const detailRows = categoryDetailRows(issue);

  const canOpenTask = linked && issue.backlog_task_id
    && projects.some((p) => Number(p.id) === Number(issue.backlog_project_id));
  const selectedProject = (projects || []).find((p) => String(p.id) === String(projectId || issue.project_id));
  const clientOptions = clientsForTicket(selectedProject, clients, clientId || issue.client_id);

  const changeProject = (nextProjectId) => {
    setProjectId(nextProjectId);
    const project = (projects || []).find((p) => String(p.id) === String(nextProjectId));
    setClientId(nextClientIdForProject(project, clientId));
  };

  /** Save pending edits. Resolves to the latest ticket, or null when saving failed. */
  const commitUpdates = async ({ includeStatus = true } = {}) => {
    const nextAssignee = assigneeId ? +assigneeId : null;
    const nextProject = projectId ? +projectId : null;
    const nextClient = clientId ? +clientId : null;
    const patch = {};

    if (issue.can_reclassify && categoryChanged) {
      patch.category = category;
      patch.category_details = cleanCategoryDetails(category, categoryDetails);
    }
    if (includeStatus && showStatus && status !== issue.status) {
      patch.status = status;
    }
    if (canEditFields && !linked && Number(nextAssignee || 0) !== Number(issue.assignee_person_id || 0)) {
      patch.assignee_person_id = nextAssignee;
    }
    if (canEditFields && !linked && Number(nextProject || 0) !== Number(issue.project_id || 0)) {
      patch.project_id = nextProject;
    }
    if (canEditFields && Number(nextClient || 0) !== Number(issue.client_id || 0)) {
      patch.client_id = nextClient;
    }

    if (canEditFields && c360No.trim() !== (issue.c360_ticket_no || '')) {
      const nextC360 = normalizeC360TicketNo(c360No);
      if (!nextC360) {
        alert(issue.c360_ticket_no && !c360No.trim()
          ? 'The C360 ticket number cannot be removed. Enter the correct number instead.'
          : 'Enter the C360 ticket number in full, for example EPBT-2026-00045.');
        return null;
      }
      if (nextC360 !== issue.c360_ticket_no) patch.external_ticket_ref = nextC360;
    }

    if (canEditFields && issue.status !== 'closed' && submittedAt !== toDatetimeLocalValue(issue.submitted_at)) {
      if (!submittedAt) {
        alert('Enter when the client sent the ticket.');
        return null;
      }
      patch.submitted_at = toApiDateTimeValue(submittedAt);
    }

    if (canEditFields && priority !== (issue.priority || 'medium')) {
      if (!classificationReason.trim()) {
        alert('Enter a reason before changing the priority.');
        return null;
      }
      patch.priority = priority;
      patch.classification_reason = classificationReason.trim();
    }

    if (!Object.keys(patch).length) return issue;
    return onPatchIssue(issue.id, patch);
  };

  const runAction = async (action) => {
    const latest = await commitUpdates({ includeStatus: false });
    if (latest) action(latest);
  };

  const saveUpdates = async () => {
    if (showStatus && status === 'resolved' && issue.status !== 'resolved' && OPEN_ISSUE_STATUSES.has(issue.status)) {
      await runAction(onOpenResolve);
      return;
    }
    await commitUpdates();
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-dialog modal-dialog--project-create helpdesk-detail-dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-dialog-header project-create-header">
          <div>
            <p className="project-create-eyebrow">
              Ticket {issue.ticket_no}
            </p>
            <h2 className="modal-dialog-title">{issue.title}</h2>
            <p className="project-create-subtitle">
              <span className={levelClass(issue.helpdesk_stage)}>{issue.helpdesk_stage_label || supportLevelLabel(issue.support_level)}</span>
              {' · '}
              {statusLabel(issue.status)}
              {issue.project_name && ` · ${issue.project_name}`}
            </p>
          </div>
          <button type="button" className="modal-dialog-close" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="project-create-panel helpdesk-detail-body">
          <div className="helpdesk-detail-meta helpdesk-detail-meta--top">
            {issue.module_code && (
              <span className="project-meta-chip" title={issue.epbt_module_label || issue.epbt_module}>
                {issue.module_code}
                {issue.epbt_module && issue.epbt_module !== issue.module_code
                  ? ` · ${issue.epbt_module}`
                  : ''}
              </span>
            )}
            {issue.intake_channel && (
              <span className="project-meta-chip">{intakeChannelLabel(issue.intake_channel)}</span>
            )}
          </div>
          {issue.c360_url && (
            <div className="helpdesk-c360">
              <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">
                Reply to the client and close the ticket in C360. PMO is not connected yet, so update the status here as well.
              </p>
              <a className="btn btn-primary btn-sm" href={issue.c360_url} target="_blank" rel="noopener noreferrer">
                Buka di C360
              </a>
            </div>
          )}
          <div className="form-row form-row-2">
            <div className="form-field">
              <span className="form-field__label">Ticket no.</span>
              <p className="helpdesk-detail-desc helpdesk-ext-ref">{issue.ticket_no}</p>
              {issue.pmo_ticket_no && (
                <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">Earlier PMO no.: {issue.pmo_ticket_no}</p>
              )}
              {issue.submitted_at && (
                <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">Client sent on {formatAuditWhen(issue.submitted_at)}</p>
              )}
            </div>
            <div className="form-field">
              <span className="form-field__label">Category</span>
              <p className="helpdesk-detail-desc">{issueCategoryLabel(issue.category)}</p>
              {(issue.help_topic_label || issue.help_topic) && (
                <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">Earlier help topic: {issue.help_topic_label || issue.help_topic}</p>
              )}
            </div>
            {issue.osticket_status && (
              <div className="form-field">
                <span className="form-field__label">osTicket status</span>
                <p className="helpdesk-detail-desc">{issue.osticket_status_label || issue.osticket_status}</p>
              </div>
            )}
            {issue.osticket_department && (
              <div className="form-field">
                <span className="form-field__label">Department (osTicket)</span>
                <p className="helpdesk-detail-desc">{issue.osticket_department}</p>
              </div>
            )}
            {issue.billable && (
              <div className="form-field">
                <span className="form-field__label">Billable (osTicket)</span>
                <p className="helpdesk-detail-desc">Yes</p>
              </div>
            )}
          </div>
          {(issue.client_pic || issue.client_contact || issue.l1_assignee_label || issue.l2_assignee_label) && (
            <div className="form-row form-row-2">
              {issue.client_pic && (
                <div className="form-field">
                  <span className="form-field__label">PBT User (pengadu)</span>
                  <p className="helpdesk-detail-desc">{issue.client_pic}</p>
                </div>
              )}
              {issue.client_contact && (
                <div className="form-field">
                  <span className="form-field__label">User Contact (pengadu)</span>
                  <p className="helpdesk-detail-desc">{issue.client_contact}</p>
                </div>
              )}
              {issue.l1_assignee_label && (
                <div className="form-field">
                  <span className="form-field__label">1st level (eTicket)</span>
                  <p className="helpdesk-detail-desc">{issue.l1_assignee_label}</p>
                </div>
              )}
              {issue.l2_assignee_label && (
                <div className="form-field">
                  <span className="form-field__label">2nd level (eTicket)</span>
                  <p className="helpdesk-detail-desc">{issue.l2_assignee_label}</p>
                </div>
              )}
            </div>
          )}
          {detailRows.length > 0 && (
            <div className="helpdesk-category-fields">
              {detailRows.map((row) => (
                <div key={row.id} className="form-field">
                  <span className="form-field__label">{row.label}</span>
                  <p className="helpdesk-detail-desc">{row.value}</p>
                </div>
              ))}
            </div>
          )}
          {issue.description && (
            <div className="form-field">
              <span className="form-field__label">Description</span>
              <p className="helpdesk-detail-desc">{issue.description}</p>
            </div>
          )}
          {(issue.resolution_method || issue.resolution_notes || issue.action_taken) && (
            <div className="form-field">
              <span className="form-field__label">{issue.resolution_method || issue.resolution_notes ? 'Resolution' : 'Work done'}</span>
              {(issue.resolution_method || issue.resolution_notes) && (
                <p className="helpdesk-detail-desc">
                  {[issue.resolution_method && resolutionMethodLabel(issue.resolution_method), issue.resolution_notes]
                    .filter(Boolean).join(' — ')}
                </p>
              )}
              {issue.action_taken && (
                <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">
                  <strong>Action taken:</strong> {issue.action_taken}
                </p>
              )}
            </div>
          )}
          {(issue.backlog_ref || issue.issue_attachment_ref || issue.resolution_attachment_ref) && (
            <div className="form-row form-row-2">
              {issue.backlog_ref && (
                <div className="form-field">
                  <span className="form-field__label">Product backlog (PBLID)</span>
                  <p className="helpdesk-detail-desc">
                    {issue.backlog_ref}
                  </p>
                </div>
              )}
              {linked && (
                <div className="form-field">
                  <span className="form-field__label">Backlog status</span>
                  <p className="helpdesk-detail-desc">{issue.backlog_status_label}</p>
                </div>
              )}
              {issue.issue_attachment_ref && (
                <div className="form-field">
                  <span className="form-field__label">Issue attachment</span>
                  <p className="helpdesk-detail-desc helpdesk-ext-ref">{issue.issue_attachment_ref}</p>
                </div>
              )}
              {issue.resolution_attachment_ref && (
                <div className="form-field">
                  <span className="form-field__label">Resolution attachment</span>
                  <p className="helpdesk-detail-desc helpdesk-ext-ref">{issue.resolution_attachment_ref}</p>
                </div>
              )}
            </div>
          )}
          <EntityAttachments entityType="issue" entityId={issue.id} title="Attachments & references" readOnly={issue.can_comment === false} />
          <div className="helpdesk-detail-meta">
            <span className={`issue-priority ${priorityClass(issue.priority)}`}>Priority: {issuePriorityLabel(issue.priority)}</span>
            <span className="project-meta-chip">{issueCategoryLabel(issue.category)}</span>
            {issue.assignee_name && <span className="project-meta-chip">Assignee: {issue.assignee_name}</span>}
            {issue.client_name && <span className="project-meta-chip">{issue.client_name}</span>}
            {issue.sla_label && (
              <span className={`sla-badge ${issue.sla_breached ? 'sla-badge--breach' : ''}`}>SLA: {issue.sla_label}</span>
            )}
          </div>
          <div className="form-field">
            <span className="form-field__label">Working-time record</span>
            <p className="helpdesk-detail-desc">
              Overall: {issue.sla_overall_label || issue.sla_used_label || '—'}
              {' · '}
              Transfer: {issue.sla_transfer_pending ? `${issue.sla_transfer_label} (waiting assign)` : (issue.sla_transfer_label || '—')}
              {' · '}
              Waiting for client: {issue.sla_waiting_label || '—'}
              {' · '}
              SLA used: {issue.sla_used_label || '—'}{issue.sla_hours > 0 ? ` of ${issue.sla_hours}h` : ''}
            </p>
            {Array.isArray(issue.sla_contributors) && issue.sla_contributors.length > 0 && (
              <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">
                {issue.sla_contributors.map((row) => `${row.name}: ${row.working_label}`).join(' · ')}
              </p>
            )}
            {issue.sla_paused && !issue.sla_exempt && (
              <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">
                {issue.status === 'waiting_agency'
                  ? 'The SLA clock is stopped while waiting for the client. It continues when the ticket returns to Dalam tindakan.'
                  : 'The SLA clock stopped when the ticket was marked Selesai. It continues if the ticket is reopened.'}
              </p>
            )}
            {issue.client_priority && issue.client_priority !== issue.priority && (
              <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">
                Client submitted priority {issuePriorityLabel(issue.client_priority)}.
              </p>
            )}
          </div>
          {linked && (
            <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">
              {issue.status === 'closed'
                ? (mayAssign ? 'This ticket is closed. Choose Reopen for rework to send it back to the team.' : 'This ticket is closed.')
                : issue.status === 'resolved' || isBacklogWorkDone(issue.backlog_status)
                  ? 'The work is done. The helpdesk leader closes this ticket and its backlog item, or reopens it for rework.'
                  : issue.backlog_task_id
                    ? 'Work on this ticket happens in a project task. Completing the task resolves this ticket.'
                    : 'Work on this ticket is tracked in the backlog. Marking the backlog Fixed resolves this ticket.'}
            </p>
          )}
          {issue.can_promote_backlog && !linked && (
            <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">
              {canChooseDestination
                ? 'Admin can send this ticket to the backlog or to a task.'
                : sendsToTask
                  ? 'This is a change request, so sending it creates a project task.'
                  : 'Sending this ticket adds it to the project backlog.'}
            </p>
          )}
          {canEdit && (
            <div className="form-row form-row-2 helpdesk-detail-edit">
              {showStatus && (
                <div className="form-field">
                  <label className="form-field__label">Status</label>
                  <select className="form-field__input" value={status} onChange={(e) => setStatus(e.target.value)}>
                    {statusOptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {linked && s.id === 'in_progress' && s.id !== issue.status ? 'Reopen for rework' : s.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {issue.can_reclassify && (
                <div className="form-field">
                  <label className="form-field__label" htmlFor="detail-category">Category</label>
                  <select id="detail-category" className="form-field__input" value={category} onChange={(e) => setCategory(e.target.value)}>
                    {issueCategoryOptions(issue.category || 'other').map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </select>
                </div>
              )}
              {issue.can_reclassify && categoryChanged && (
                <div className="helpdesk-detail-edit__wide">
                  <HelpdeskCategoryFields
                    category={category}
                    values={categoryDetails}
                    onChange={(key, value) => setCategoryDetails((d) => ({ ...d, [key]: value }))}
                    idPrefix="detail"
                    enforceRequired={false}
                  />
                </div>
              )}
              {canEditFields && !linked && (
                <div className="form-field">
                  <label className="form-field__label">Assignee</label>
                  <select className="form-field__input" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
                    <option value="">Unassigned</option>
                    {helpdeskAssigneeOptions(people, issue.assignee_person_id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>
              )}
              {canEditFields && (
                <>
                  <div className="form-field">
                    <label className="form-field__label" htmlFor="detail-c360">C360 ticket no.</label>
                    <input
                      id="detail-c360"
                      className="form-field__input"
                      value={c360No}
                      onChange={(e) => setC360No(e.target.value)}
                      placeholder="EPBT-2026-00045"
                      autoComplete="off"
                    />
                    <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">
                      A ticket number that was already used cannot be entered again.
                    </p>
                  </div>
                  {issue.status !== 'closed' && (
                    <div className="form-field">
                      <label className="form-field__label" htmlFor="detail-submitted">Client sent on (SLA start)</label>
                      <input
                        id="detail-submitted"
                        type="datetime-local"
                        className="form-field__input"
                        value={submittedAt}
                        max={toDatetimeLocalValue(new Date())}
                        onChange={(e) => setSubmittedAt(e.target.value)}
                      />
                    </div>
                  )}
                  <div className="form-field">
                    <label className="form-field__label">Priority</label>
                    <select className="form-field__input" value={priority} onChange={(e) => setPriority(e.target.value)}>
                      {ISSUE_PRIORITIES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                  </div>
                  <div className="form-field">
                    <label className="form-field__label">Review reason</label>
                    <input
                      className="form-field__input"
                      value={classificationReason}
                      onChange={(e) => setClassificationReason(e.target.value)}
                      placeholder="Required if the priority changes"
                    />
                  </div>
                  {!linked && (
                    <div className="form-field">
                      <label className="form-field__label">Project</label>
                      <select className="form-field__input" value={projectId} onChange={(e) => changeProject(e.target.value)}>
                        <option value="">— None —</option>
                        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </div>
                  )}
                  <div className="form-field">
                    <label className="form-field__label">Client</label>
                    <select className="form-field__input" value={clientId} onChange={(e) => setClientId(e.target.value)}>
                      <option value="">— None —</option>
                      {clientOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                </>
              )}
              <div className="form-field">
                <label className="form-field__label">&nbsp;</label>
                <button type="button" className="btn btn-primary" disabled={saving} onClick={saveUpdates}>
                  {saving ? 'Saving…' : 'Save updates'}
                </button>
              </div>
            </div>
          )}
          {!mayAssign && canUpdateStatus && issue.status === 'resolved' && !linked && (
            <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">
              Waiting for the helpdesk leader to review and close this ticket.
            </p>
          )}
          <HelpdeskFeedback issue={issue} mayAssign={mayAssign} onSent={() => setActivityTick((n) => n + 1)} />
          <HelpdeskActivity
            issueId={issue.id}
            version={`${issue.updated_at}:${activityTick}`}
            canComment={Boolean(issue.can_comment)}
          />
        </div>
        {(mayAssign || canResolve(issue) || canEscalate(issue) || issue.can_promote_backlog || linked) && (
        <div className="project-create-footer">
          {mayAssign && (
            <button
              type="button"
              className="btn btn-ghost helpdesk-delete"
              onClick={() => onDeleteIssue?.(issue)}
              disabled={saving}
            >
              Delete ticket
            </button>
          )}
          {canResolve(issue) && (
            <button type="button" className="btn btn-secondary" onClick={() => runAction(onOpenResolve)} disabled={saving}>
              Mark solved
            </button>
          )}
          {canEscalate(issue) && (
            <button type="button" className="btn btn-secondary" onClick={() => runAction(onOpenEscalate)} disabled={saving}>
              Escalate to {nextLevel}
            </button>
          )}
          {issue.can_promote_backlog && !linked && (
            <button type="button" className="btn btn-primary" onClick={() => runAction(onPromoteToBacklog)} disabled={saving}>
              {canChooseDestination ? 'Send to project' : sendsToTask ? 'Send CR to task' : 'Send to backlog'}
            </button>
          )}
          {linked && (
            <button
              type="button"
              className={`btn ${canOpenTask ? 'btn-secondary' : 'btn-primary'}`}
              onClick={() => runAction((latest) => onOpenBacklog(latest.backlog_id))}
              disabled={saving}
            >
              Open backlog
            </button>
          )}
          {canOpenTask && (
            <Link className="btn btn-primary" to={`/projects/${issue.backlog_project_id}?tab=tasks&task=${issue.backlog_task_id}`}>
              Open task
            </Link>
          )}
        </div>
        )}
      </div>
    </div>
  );
}
