import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

/**
 * Pick client company(ies) for a project.
 * Default is multi-select so one project can cover many councils.
 */
export default function ClientMultiSelect({
  clients,
  value = [],
  onChange,
  idPrefix = 'client',
  variant = 'default',
  loading = false,
  error = '',
  onRetry,
  multiple = true,
}) {
  const [query, setQuery] = useState('');
  const selectedIds = (value || [])
    .map((id) => Number(id))
    .filter((id) => Number.isFinite(id));
  const selectedId = multiple ? null : (selectedIds[0] ?? null);
  const selected = new Set(selectedIds);

  const visibleClients = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = clients || [];
    if (!q) return rows;
    return rows.filter((c) => String(c.name || '').toLowerCase().includes(q)
      || String(c.short_code || '').toLowerCase().includes(q));
  }, [clients, query]);

  const selectOne = (clientId) => {
    const id = Number(clientId);
    if (!Number.isFinite(id)) {
      onChange([]);
      return;
    }
    onChange(selectedId === id ? [] : [id]);
  };

  const toggleMany = (clientId) => {
    const id = Number(clientId);
    if (!Number.isFinite(id)) return;
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange([...next]);
  };

  if (loading) {
    return (
      <div className="client-picker-empty">
        <p>Loading companies…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="client-picker-empty">
        <p>{error}</p>
        {onRetry && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
            Retry
          </button>
        )}
      </div>
    );
  }

  if (!clients?.length) {
    return (
      <div className="client-picker-empty">
        <p>No companies yet.</p>
        <Link to="/clients" className="client-picker-empty__link">Add clients first →</Link>
      </div>
    );
  }

  const listClass = variant === 'picker'
    ? 'client-picker-list'
    : 'client-picker-list client-picker-list--compact';

  const search = clients.length > 8 ? (
    <input
      type="search"
      className="form-field__input client-picker-search"
      value={query}
      onChange={(e) => setQuery(e.target.value)}
      placeholder="Search clients…"
      aria-label="Search clients"
    />
  ) : null;

  if (!multiple) {
    return (
      <div className="client-picker">
        {search}
        <div className={listClass} role="radiogroup" aria-label="Client company">
          <label className="client-picker-item" htmlFor={`${idPrefix}-none`}>
            <input
              type="radio"
              id={`${idPrefix}-none`}
              name={`${idPrefix}-single`}
              checked={selectedId == null}
              onChange={() => onChange([])}
              className="client-picker-item__check"
            />
            <span className="client-picker-item__name">No client</span>
          </label>
          {visibleClients.map((c) => {
            const cid = Number(c.id);
            return (
              <label key={c.id} className="client-picker-item" htmlFor={`${idPrefix}-${c.id}`}>
                <input
                  type="radio"
                  id={`${idPrefix}-${c.id}`}
                  name={`${idPrefix}-single`}
                  checked={selectedId === cid}
                  onChange={() => selectOne(cid)}
                  className="client-picker-item__check"
                />
                <span className="client-picker-item__name">{c.name}</span>
                {variant === 'picker' && selectedId === cid && (
                  <span className="client-picker-item__badge">Selected</span>
                )}
              </label>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="client-picker">
      <div className="client-picker__toolbar">
        {search}
        <p className="client-picker__count">{selected.size} selected</p>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(clients.map((c) => Number(c.id)).filter(Number.isFinite))}>
          Select all
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange([])}>
          Clear
        </button>
      </div>
      <div className={listClass} role="group" aria-label="Client companies">
        {visibleClients.map((c) => {
          const cid = Number(c.id);
          return (
            <label key={c.id} className="client-picker-item" htmlFor={`${idPrefix}-${c.id}`}>
              <input
                type="checkbox"
                id={`${idPrefix}-${c.id}`}
                checked={selected.has(cid)}
                onChange={() => toggleMany(cid)}
                className="client-picker-item__check"
              />
              <span className="client-picker-item__name">{c.name}</span>
              {variant === 'picker' && selected.has(cid) && (
                <span className="client-picker-item__badge">Selected</span>
              )}
            </label>
          );
        })}
        {!visibleClients.length && (
          <p className="client-picker-empty__hint">No clients match this search.</p>
        )}
      </div>
    </div>
  );
}
