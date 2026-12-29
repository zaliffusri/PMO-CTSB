import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import KpiStrip from './KpiStrip';
import UiEmptyState from './UiEmptyState';
import { priorityClass, levelClass } from '../utils/issueUi';
import { statusLabel, helpdeskStageShortLabel } from '../utils/helpdeskUi';
import { issuePriorityLabel } from '../../lib/issueConstants.js';

const isOpen = (i) => i.status !== 'closed';

export default function ProjectHelpdeskPanel({ issues = [], loading = false }) {
  const navigate = useNavigate();
  const [filter, setFilter] = useState('open');

  const counts = useMemo(() => ({
    open: issues.filter(isOpen).length,
    breached: issues.filter((i) => isOpen(i) && i.sla_breached).length,
    closed: issues.filter((i) => !isOpen(i)).length,
    all: issues.length,
  }), [issues]);

  const rows = useMemo(() => {
    if (filter === 'open') return issues.filter(isOpen);
    if (filter === 'breached') return issues.filter((i) => isOpen(i) && i.sla_breached);
    if (filter === 'closed') return issues.filter((i) => !isOpen(i));
    return issues;
  }, [issues, filter]);

  const kpi = (id, label, warn = false) => ({
    id,
    label,
    value: counts[id],
    onClick: () => setFilter(id),
    className: `${warn ? 'kpi-strip-item--warn' : ''} ${filter === id ? 'kpi-strip-item--active' : ''}`.trim(),
  });

  return (
    <div className="project-helpdesk-panel">
      <div className="section-card__header section-card__header--compact">
        <div>
          <h2 className="section-card__title">Helpdesk tickets</h2>
          <p className="section-card__desc">Tickets linked to this project. Click a ticket to open it in Helpdesk.</p>
        </div>
        <Link to="/helpdesk" className="btn btn-secondary btn-sm">Open Helpdesk</Link>
      </div>

      <KpiStrip
        aria-label="Ticket summary"
        items={[
          kpi('open', 'Open'),
          kpi('breached', 'SLA breached', counts.breached > 0),
          kpi('closed', statusLabel('closed')),
          kpi('all', 'All tickets'),
        ]}
      />

      {loading ? (
        <div className="page-loading">Loading tickets…</div>
      ) : rows.length === 0 ? (
        <UiEmptyState
          title={issues.length ? 'No tickets in this view' : 'No tickets yet'}
          description={issues.length ? 'Choose another summary above to see more tickets.' : 'Helpdesk tickets linked to this project will appear here.'}
        />
      ) : (
        <div className="table-wrap">
          <table className="pmo-data-list project-helpdesk-table">
            <thead>
              <tr>
                <th>Ticket</th>
                <th>Priority</th>
                <th>Status</th>
                <th>SLA</th>
                <th>Assignee</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => {
                const go = () => navigate(`/helpdesk?issue=${i.id}`);
                return (
                  <tr
                    key={i.id}
                    className="pmo-click-row"
                    tabIndex={0}
                    onClick={go}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }}
                  >
                    <td>
                      <span className="helpdesk-ticket">{i.ticket_no || `#${i.id}`}</span>
                      <div className="project-helpdesk-table__title">{i.title}</div>
                    </td>
                    <td>
                      <div className="project-helpdesk-table__tags">
                        <span className={`issue-priority ${priorityClass(i.priority)}`}>{issuePriorityLabel(i.priority)}</span>
                        <span className={levelClass(i.helpdesk_stage || i.support_level)}>{helpdeskStageShortLabel(i)}</span>
                      </div>
                    </td>
                    <td><span className="project-meta-chip">{statusLabel(i.status)}</span></td>
                    <td><span className={`sla-badge ${i.sla_breached ? 'sla-badge--breach' : ''}`}>{i.sla_label || '—'}</span></td>
                    <td>{i.assignee_name || 'Unassigned'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
