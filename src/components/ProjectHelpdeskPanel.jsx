import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import KpiStrip from './KpiStrip';
import UiEmptyState from './UiEmptyState';
import { priorityClass, levelClass } from '../utils/issueUi';
import { statusLabel, helpdeskStageShortLabel } from '../utils/helpdeskUi';
import { issuePriorityLabel } from '../../lib/issueConstants.js';
import { countTicketsByClient, ticketClientKey } from '../../lib/helpdeskClients.js';

const isOpen = (i) => i.status !== 'closed';

export default function ProjectHelpdeskPanel({ issues = [], loading = false, projectClients = [] }) {
  const navigate = useNavigate();
  const [filter, setFilter] = useState('open');
  const [clientFilter, setClientFilter] = useState('all');

  const counts = useMemo(() => ({
    open: issues.filter(isOpen).length,
    breached: issues.filter((i) => isOpen(i) && i.sla_breached).length,
    closed: issues.filter((i) => !isOpen(i)).length,
    all: issues.length,
  }), [issues]);

  const clientCounts = useMemo(() => {
    const fromTickets = countTicketsByClient(issues);
    const seen = new Set(fromTickets.map((row) => row.id));
    const extras = (projectClients || [])
      .filter((c) => c?.id != null && !seen.has(String(c.id)))
      .map((c) => ({ id: String(c.id), name: c.name || `Client #${c.id}`, total: 0, open: 0 }));
    return [...fromTickets, ...extras].sort((a, b) => {
      if (a.id === 'none') return 1;
      if (b.id === 'none') return -1;
      return String(a.name).localeCompare(String(b.name));
    });
  }, [issues, projectClients]);

  const rows = useMemo(() => {
    let list = issues;
    if (filter === 'open') list = list.filter(isOpen);
    else if (filter === 'breached') list = list.filter((i) => isOpen(i) && i.sla_breached);
    else if (filter === 'closed') list = list.filter((i) => !isOpen(i));
    if (clientFilter !== 'all') list = list.filter((i) => ticketClientKey(i) === clientFilter);
    return list;
  }, [issues, filter, clientFilter]);

  const kpi = (id, label, warn = false) => ({
    id,
    label,
    value: counts[id],
    onClick: () => setFilter(id),
    className: `${warn ? 'kpi-strip-item--warn' : ''} ${filter === id ? 'kpi-strip-item--active' : ''}`.trim(),
  });

  const clientOptions = useMemo(() => {
    const map = new Map();
    for (const c of projectClients || []) {
      if (c?.id == null) continue;
      map.set(String(c.id), c.name || `Client #${c.id}`);
    }
    for (const row of clientCounts) {
      if (row.id === 'none') continue;
      if (!map.has(row.id)) map.set(row.id, row.name);
    }
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }, [projectClients, clientCounts]);

  return (
    <div className="project-helpdesk-panel">
      <div className="section-card__header section-card__header--compact">
        <div>
          <h2 className="section-card__title">Helpdesk tickets</h2>
          <p className="section-card__desc">Tickets linked to this project. Filter by client to see one council at a time.</p>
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

      <div className="project-helpdesk-filters">
        <label className="module-toolbar__field">
          <span className="module-toolbar__label">Client</span>
          <select
            className="form-field__input helpdesk-filter-input"
            value={clientFilter}
            onChange={(e) => setClientFilter(e.target.value)}
          >
            <option value="all">All clients</option>
            <option value="none">No client</option>
            {clientOptions.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
      </div>

      {clientCounts.length > 0 && (
        <div className="project-helpdesk-clients" aria-label="Tickets by client">
          {clientCounts.map((row) => (
            <button
              key={row.id}
              type="button"
              className={`project-helpdesk-clients__item${clientFilter === row.id ? ' is-active' : ''}`}
              onClick={() => setClientFilter((current) => (current === row.id ? 'all' : row.id))}
            >
              <span>{row.name}</span>
              <strong>{row.open} open · {row.total}</strong>
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="page-loading">Loading tickets…</div>
      ) : rows.length === 0 ? (
        <UiEmptyState
          title={issues.length ? 'No tickets in this view' : 'No tickets yet'}
          description={issues.length ? 'Choose another summary or client to see more tickets.' : 'Helpdesk tickets linked to this project will appear here.'}
        />
      ) : (
        <div className="table-wrap">
          <table className="pmo-data-list project-helpdesk-table">
            <thead>
              <tr>
                <th>Ticket</th>
                <th>Client</th>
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
                    <td>{i.client_name || '—'}</td>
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
