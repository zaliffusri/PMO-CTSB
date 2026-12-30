import { Link } from 'react-router-dom';
import { backlogTaskHref } from '../../lib/backlogTaskLink.js';
import { TASK_STATUS_LABELS } from '../../lib/taskStatus.js';
import { isChangeRequestBacklogType } from '../../lib/backlogConstants.js';

export function isLinkedToTask(item) {
  return Boolean(item?.task_id && item.task_status);
}

export function BacklogTaskLink({ item, onNavigate, children }) {
  const label = children || 'Open task';
  if (item.project_accessible === false) return <span>{label}</span>;
  return (
    <Link to={backlogTaskHref(item)} className="backlog-task-link" onClick={onNavigate}>
      {label}
    </Link>
  );
}

export function isAwaitingCrApproval(item) {
  return Boolean(item?.issue_id) && isChangeRequestBacklogType(item.item_type) && item.approval_status !== 'approved';
}

export function backlogSlaText(item) {
  const label = item?.issue_sla_label;
  if (!label || label === '—') return null;
  return label.startsWith('No SLA') ? label : `SLA ${label}`;
}

/** Ticket number and SLA for backlog items that came from Helpdesk. */
export function BacklogTicketSla({ item, link = true }) {
  if (!item?.issue_id || !item.issue_ticket_no) return null;
  const sla = backlogSlaText(item);
  return (
    <span className="backlog-ticket-sla">
      {link ? (
        <Link to={`/helpdesk?issue=${item.issue_id}`} className="backlog-task-link" onClick={(e) => e.stopPropagation()}>
          {item.issue_ticket_no}
        </Link>
      ) : <span>{item.issue_ticket_no}</span>}
      {sla && <span className={`sla-badge ${item.issue_sla_breached ? 'sla-badge--breach' : ''}`}>{sla}</span>}
    </span>
  );
}

export function backlogTaskSummary(item) {
  const status = TASK_STATUS_LABELS[item.task_status] || 'Task';
  return `Task · ${status} ${item.task_progress ?? 0}%`;
}

/** PMO closes a linked item after verifying the finished task. */
export function BacklogCloseAction({ item, canManage, onStatus }) {
  if (!canManage) return null;
  if (item.status === 'closed') {
    return (
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onStatus('open')}>
        Reopen
      </button>
    );
  }
  if (item.task_status !== 'done') return null;
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      title="Confirm the work is verified and close this backlog item"
      onClick={() => {
        const ticket = item.issue_ticket_no && item.issue_status !== 'closed'
          ? `\nHelpdesk ticket ${item.issue_ticket_no} will also be closed.`
          : '';
        if (confirm(`Close ${item.ref_no || item.title}?\n\nClose it once the completed work has been verified.${ticket}`)) onStatus('closed');
      }}
    >
      Close item
    </button>
  );
}
