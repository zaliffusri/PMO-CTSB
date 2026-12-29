import { Link } from 'react-router-dom';
import UiEmptyState from '../UiEmptyState';
import { priorityClass, levelClass } from '../../utils/issueUi';
import { statusLabel, helpdeskStageShortLabel } from '../../utils/helpdeskUi';
import {
  incidentTypeLabel,
  issueCategoryLabel,
  issuePriorityLabel,
  intakeChannelLabel,
} from '../../../lib/issueConstants.js';
import { supportLevelLabel } from '../../../lib/issueWorkflow.js';
import { useLocale } from '../../context/LocaleContext';

export default function HelpdeskIssueTable({
  visible,
  issuesLength,
  selectedIssueId,
  onOpenIssue,
  onShowForm,
  sortBy = 'default',
  onSortChange,
}) {
  const { t } = useLocale();
  if (visible.length === 0) {
    return (
      <div className="card section-card pmo-data-list-card pmo-data-list-card--fluid">
        <UiEmptyState
          title={t('helpdesk.noMatch')}
          action={<button type="button" className="btn btn-primary btn-sm" onClick={onShowForm}>{t('action.logTicket')}</button>}
        />
      </div>
    );
  }

  return (
    <div className="card section-card pmo-data-list-card pmo-data-list-card--fluid">
      <div className="table-wrap pmo-data-list-wrap pmo-data-list-wrap--sticky pmo-data-list-wrap--comfortable">
        <table className="pmo-data-list pmo-portfolio-table helpdesk-table">
          <colgroup>
            <col className="col-ticket" />
            <col className="col-narrow" />
            <col className="col-level" />
            <col className="col-issue" />
            <col className="col-priority" />
            <col className="col-status" />
            <col className="col-sla hide-mobile" />
            <col className="col-dates hide-mobile" />
            <col className="col-package hide-mobile" />
            <col className="col-assignee" />
          </colgroup>
          <thead>
            <tr>
              <th className="helpdesk-ticket">{t('common.clientRef')}</th>
              <th>{t('common.module')}</th>
              <th>{t('common.level')}</th>
              <th className="pmo-data-list__col-primary">{t('common.issue')}</th>
              <th>{t('common.priority')}</th>
              <th>{t('common.status')}</th>
              <th
                className="hide-mobile"
                aria-sort={sortBy === 'sla_asc' ? 'ascending' : sortBy === 'sla_desc' ? 'descending' : 'none'}
              >
                <button
                  type="button"
                  className={`helpdesk-sort-btn${sortBy !== 'default' ? ' is-active' : ''}`}
                  title="Sort by SLA time left"
                  onClick={() => onSortChange?.(sortBy === 'sla_asc' ? 'sla_desc' : sortBy === 'sla_desc' ? 'default' : 'sla_asc')}
                >
                  {t('common.sla')}
                  <span aria-hidden="true">{sortBy === 'sla_asc' ? '↑' : sortBy === 'sla_desc' ? '↓' : '↕'}</span>
                </button>
              </th>
              <th className="hide-mobile">{t('common.organisation')}</th>
              <th className="hide-mobile">{t('common.project')}</th>
              <th>{t('common.assignee')}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((issue) => (
              <tr
                key={issue.id}
                className={`helpdesk-row${selectedIssueId === issue.id ? ' helpdesk-row--selected' : ''}`}
                tabIndex={0}
                onClick={() => onOpenIssue(issue)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenIssue(issue);
                  }
                }}
              >
                <td className="helpdesk-ticket">
                  {issue.ticket_no}
                </td>
                <td>
                  <span className="project-meta-chip" title={issue.epbt_module_label || issue.epbt_module}>
                    {issue.module_code || '—'}
                  </span>
                </td>
                <td>
                  <span className={levelClass(issue.helpdesk_stage)} title={issue.helpdesk_stage_label || supportLevelLabel(issue.support_level)}>
                    {helpdeskStageShortLabel(issue)}
                  </span>
                </td>
                <td className="pmo-data-list__primary">
                  <span className="helpdesk-title">{issue.title}</span>
                  <div className="pmo-table-muted">
                    {issue.category ? issueCategoryLabel(issue.category) : incidentTypeLabel(issue.incident_type)}
                    {issue.intake_channel && ` · ${intakeChannelLabel(issue.intake_channel)}`}
                    {issue.osticket_status_label && ` · ${issue.osticket_status_label}`}
                  </div>
                </td>
                <td>
                  <span className={`issue-priority ${priorityClass(issue.priority)}`}>{issuePriorityLabel(issue.priority)}</span>
                </td>
                <td>
                  <span className="project-meta-chip">{statusLabel(issue.status)}</span>
                  {issue.backlog_status_label && (
                    <div className="pmo-table-muted">Backlog: {issue.backlog_status_label}</div>
                  )}
                </td>
                <td className="hide-mobile">
                  <span className={`sla-badge ${issue.sla_breached ? 'sla-badge--breach' : ''}`}>
                    {issue.sla_label || '—'}
                  </span>
                </td>
                <td className="hide-mobile">
                  {issue.client_name || '—'}
                </td>
                <td className="hide-mobile">
                  {issue.project_id ? (
                    <Link
                      to={`/projects/${issue.project_id}`}
                      className="pmo-link-strong"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {issue.project_name}
                    </Link>
                  ) : '—'}
                </td>
                <td>
                  {issue.assignee_name || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="pmo-data-list-footer" aria-live="polite">
        Showing {visible.length} of {issuesLength} tickets
      </p>
    </div>
  );
}
