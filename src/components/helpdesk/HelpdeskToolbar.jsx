import {
  ISSUE_STATUSES,
  HELPDESK_LEVEL_FILTERS,
  ISSUE_CATEGORIES,
  ISSUE_CATEGORIES_LEGACY,
} from '../../../lib/issueConstants.js';
import { SLA_FILTERS, SLA_SORTS } from '../../../lib/slaFilter.js';
import { useEpbtModules } from '../../hooks/useEpbtModules.js';

export default function HelpdeskToolbar({
  searchQuery,
  onSearchQueryChange,
  filter,
  onFilterChange,
  levelFilter,
  onLevelFilterChange,
  moduleFilter,
  onModuleFilterChange,
  incidentFilter,
  onIncidentFilterChange,
  clientFilter,
  onClientFilterChange,
  clients = [],
  slaFilter,
  onSlaFilterChange,
  sortBy,
  onSortChange,
  mineOnly,
  onMineOnlyChange,
  hasExtraFilters,
  onResetFilters,
  visibleCount,
  totalCount,
}) {
  const { modules: epbtModules } = useEpbtModules();
  return (
    <div className="card section-card helpdesk-toolbar-card">
      <div className="module-toolbar helpdesk-toolbar helpdesk-toolbar--compact">
        <label className="module-toolbar__field module-toolbar__field--grow">
          <span className="module-toolbar__label">Search</span>
          <input
            type="search"
            className="form-field__input helpdesk-filter-input"
            placeholder="Ticket, title, PBLID…"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
          />
        </label>
        <label className="module-toolbar__field">
          <span className="module-toolbar__label">Status</span>
          <select className="form-field__input helpdesk-filter-input" value={filter} onChange={(e) => onFilterChange(e.target.value)}>
            <option value="active">Active (not closed)</option>
            <option value="all">All statuses</option>
            {ISSUE_STATUSES.map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
        </label>
        <label className="module-toolbar__field">
          <span className="module-toolbar__label">SLA</span>
          <select className="form-field__input helpdesk-filter-input" value={slaFilter} onChange={(e) => onSlaFilterChange(e.target.value)}>
            <option value="all">All SLA</option>
            {SLA_FILTERS.map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
        </label>
        <label className="module-toolbar__field">
          <span className="module-toolbar__label">Level</span>
          <select className="form-field__input helpdesk-filter-input" value={levelFilter} onChange={(e) => onLevelFilterChange(e.target.value)}>
            <option value="all">All levels</option>
            {HELPDESK_LEVEL_FILTERS.map((l) => (
              <option key={l.id} value={l.id}>{l.label}</option>
            ))}
          </select>
        </label>
        <label className="module-toolbar__field">
          <span className="module-toolbar__label">Module</span>
          <select className="form-field__input helpdesk-filter-input" value={moduleFilter} onChange={(e) => onModuleFilterChange(e.target.value)}>
            <option value="all">All modules</option>
            {epbtModules.map((m) => (
              <option key={m.code} value={m.code}>{m.code} — {m.label}</option>
            ))}
          </select>
        </label>
        <label className="module-toolbar__field">
          <span className="module-toolbar__label">Client</span>
          <select className="form-field__input helpdesk-filter-input" value={clientFilter} onChange={(e) => onClientFilterChange(e.target.value)}>
            <option value="all">All clients</option>
            <option value="none">No client</option>
            {(clients || []).map((c) => (
              <option key={c.id} value={String(c.id)}>{c.name}</option>
            ))}
          </select>
        </label>
        <label className="module-toolbar__field">
          <span className="module-toolbar__label">Category</span>
          <select className="form-field__input helpdesk-filter-input" value={incidentFilter} onChange={(e) => onIncidentFilterChange(e.target.value)}>
            <option value="all">All categories</option>
            {ISSUE_CATEGORIES.map((t) => (
              <option key={t.id} value={t.id}>{t.label}</option>
            ))}
            <optgroup label="Tiket lama">
              {ISSUE_CATEGORIES_LEGACY.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="module-toolbar__field">
          <span className="module-toolbar__label">View</span>
          <select
            className="form-field__input helpdesk-filter-input"
            value={mineOnly ? 'mine' : 'all'}
            onChange={(e) => onMineOnlyChange(e.target.value === 'mine')}
          >
            <option value="all">All tickets</option>
            <option value="mine">My tickets</option>
          </select>
        </label>
        <label className="module-toolbar__field">
          <span className="module-toolbar__label">Sort</span>
          <select className="form-field__input helpdesk-filter-input" value={sortBy} onChange={(e) => onSortChange(e.target.value)}>
            {SLA_SORTS.map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
        </label>
        {hasExtraFilters && (
          <button type="button" className="btn btn-ghost btn-sm helpdesk-filter-reset" onClick={onResetFilters}>
            Reset filters
          </button>
        )}
      </div>
      <p className="helpdesk-filter-summary" aria-live="polite">
        Showing {visibleCount} of {totalCount} tickets
      </p>
    </div>
  );
}
