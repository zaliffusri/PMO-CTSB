import { useEffect, useMemo, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { api } from '../../api';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { mapApiToForm } from './settingsStyles';
import { CHANGE_REQUEST_SLA_MODES, SLA_LEVELS, resolveHelpdeskSlaPolicy } from '../../../lib/sla.js';
import { FIXED_DATE_HOLIDAYS, isValidHolidayDate } from '../../../lib/malaysiaHolidays.js';
import { issuePriorityLabel } from '../../../lib/issueConstants.js';
import { canAssignIssues } from '../../../lib/permissions.js';

function toDraft(policy) {
  const p = resolveHelpdeskSlaPolicy({ helpdesk_sla: policy });
  return {
    ...p,
    holidayRows: p.holidays.map((date) => ({ date, ...p.holiday_details[date] })),
  };
}

function toPayload(draft) {
  const { holidayRows, ...rest } = draft;
  const numbers = (map) => Object.fromEntries(SLA_LEVELS.map((l) => [l, Number(map[l])]));
  return {
    ...rest,
    by_priority: numbers(draft.by_priority),
    change_request: { mode: draft.change_request.mode, hours: Number(draft.change_request.hours) },
    alerts: { ...draft.alerts, warning_hours: Number(draft.alerts.warning_hours) },
    holidays: holidayRows.map((r) => r.date),
    holiday_details: Object.fromEntries(holidayRows.map((r) => [r.date, { name: r.name, scope: r.scope }])),
  };
}

const cap = (s) => s[0].toUpperCase() + s.slice(1);

export default function SettingsHelpdesk() {
  const { form, setForm } = useOutletContext();
  const { pending: saving, run } = useSubmitLock();
  const [draft, setDraft] = useState(() => toDraft(form?.helpdesk_sla));
  const [leaders, setLeaders] = useState([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [year, setYear] = useState(() => String(new Date().getFullYear()));
  const [holiday, setHoliday] = useState({ date: '', name: '', scope: 'national' });

  useEffect(() => {
    if (form?.helpdesk_sla) setDraft(toDraft(form.helpdesk_sla));
  }, [form?.helpdesk_sla]);

  useEffect(() => {
    api.users.list()
      .then((rows) => setLeaders((rows || []).filter((u) => u.active !== false && canAssignIssues(u))))
      .catch(() => setLeaders([]));
  }, []);

  const years = useMemo(() => {
    const now = new Date().getFullYear();
    const set = new Set([String(now), String(now + 1), ...draft.holidayRows.map((r) => r.date.slice(0, 4))]);
    return [...set].sort();
  }, [draft.holidayRows]);

  const missingYears = years.filter((y) => Number(y) >= new Date().getFullYear()
    && !draft.holidayRows.some((r) => r.date.startsWith(y)));

  if (!form) return null;

  const update = (patch) => { setMsg(''); setDraft((d) => ({ ...d, ...patch })); };
  const nested = (key, patch) => { setMsg(''); setDraft((d) => ({ ...d, [key]: { ...d[key], ...patch } })); };
  const setRows = (rows) => update({ holidayRows: [...rows].sort((a, b) => a.date.localeCompare(b.date)) });

  const addHoliday = () => {
    if (!isValidHolidayDate(holiday.date)) { setErr('Choose a valid holiday date.'); return; }
    if (draft.holidayRows.some((r) => r.date === holiday.date)) { setErr('That date is already a holiday.'); return; }
    setErr('');
    setRows([...draft.holidayRows, { ...holiday, name: holiday.name.trim() || 'Public holiday' }]);
    setYear(holiday.date.slice(0, 4));
    setHoliday({ date: '', name: '', scope: holiday.scope });
  };

  const addFixed = () => {
    const have = new Set(draft.holidayRows.map((r) => r.date));
    const extra = FIXED_DATE_HOLIDAYS
      .map(([md, name]) => ({ date: `${year}-${md}`, name, scope: 'national' }))
      .filter((r) => !have.has(r.date));
    setRows([...draft.holidayRows, ...extra]);
  };

  const toggleLeader = (id) => {
    const ids = draft.leader_user_ids;
    update({ leader_user_ids: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id] });
  };

  const save = (e) => {
    e.preventDefault();
    run(async () => {
      setErr('');
      setMsg('');
      try {
        const s = await api.settings.update({ helpdesk_sla: toPayload(draft) });
        setForm(mapApiToForm(s));
        setMsg('Helpdesk settings saved. Open tickets now follow these settings.');
      } catch (e2) {
        setErr(e2.message || 'Save failed');
      }
    });
  };

  const yearRows = draft.holidayRows.filter((r) => r.date.startsWith(year));

  return (
    <form onSubmit={save} className="settings-panel ui-card">
      <div className="settings-panel__header">
        <div className="settings-panel__header-text">
          <h2 className="settings-panel__title">Helpdesk SLA</h2>
        </div>
      </div>
      <div className="settings-panel__body">
        {err && <p className="settings-alert settings-alert--error" role="alert">{err}</p>}
        {msg && <p className="settings-alert settings-alert--ok" role="status">{msg}</p>}

        <div className="settings-panel__section">
          <h3 className="settings-panel__section-title">C360 Helpdesk</h3>
          <div className="form-field">
            <label className="form-field__label" htmlFor="c360-url">C360 address</label>
            <input id="c360-url" type="url" className="form-field__input ui-input" placeholder="https://"
              value={draft.c360_url} onChange={(e) => update({ c360_url: e.target.value })} />
          </div>
          <p className="helpdesk-settings__hint">
            Used by the Buka di C360 button on tickets. Leave it blank to hide the button.
          </p>
        </div>

        <div className="settings-panel__section">
          <h3 className="settings-panel__section-title">SLA hours</h3>
          <p className="helpdesk-settings__hint">
            Working hours run 8:00–17:00 on weekdays. The clock stops while a ticket is Menunggu and when it is marked Selesai.
          </p>
          <table className="helpdesk-settings__table">
            <thead><tr><th>Priority</th><th>Working hours</th></tr></thead>
            <tbody>
              {SLA_LEVELS.map((level) => (
                <tr key={level}>
                  <td>{issuePriorityLabel(level)}</td>
                  <td>
                    <input
                      type="number" min="1" max="2000" step="any" required
                      className="form-field__input ui-input"
                      aria-label={`${issuePriorityLabel(level)} hours`}
                      value={draft.by_priority[level]}
                      onChange={(e) => nested('by_priority', { [level]: e.target.value })}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="settings-panel__section">
          <h3 className="settings-panel__section-title">Change requests</h3>
          <div className="settings-grid-2">
            <div className="form-field">
              <label className="form-field__label" htmlFor="cr-mode">SLA for change requests</label>
              <select id="cr-mode" className="form-field__input ui-input" value={draft.change_request.mode}
                onChange={(e) => nested('change_request', { mode: e.target.value })}>
                {CHANGE_REQUEST_SLA_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </div>
            {draft.change_request.mode === 'custom' && (
              <div className="form-field">
                <label className="form-field__label" htmlFor="cr-hours">Working hours</label>
                <input id="cr-hours" type="number" min="1" max="2000" step="any" required className="form-field__input ui-input"
                  value={draft.change_request.hours} onChange={(e) => nested('change_request', { hours: e.target.value })} />
              </div>
            )}
          </div>
        </div>

        <div className="settings-panel__section">
          <h3 className="settings-panel__section-title">SLA alerts</h3>
          <label className="helpdesk-check">
            <input type="checkbox" checked={draft.alerts.enabled} onChange={(e) => nested('alerts', { enabled: e.target.checked })} />
            Notify when SLA is running out or breached
          </label>
          {draft.alerts.enabled && (
            <>
              <div className="form-field helpdesk-settings__narrow">
                <label className="form-field__label" htmlFor="warn-hours">Warn when this many working hours remain</label>
                <input id="warn-hours" type="number" min="1" max="2000" step="any" required className="form-field__input ui-input"
                  value={draft.alerts.warning_hours} onChange={(e) => nested('alerts', { warning_hours: e.target.value })} />
              </div>
              <label className="helpdesk-check">
                <input type="checkbox" checked={draft.alerts.email} onChange={(e) => nested('alerts', { email: e.target.checked })} />
                Also send SLA alerts to Teams
              </label>
            </>
          )}
        </div>

        <div className="settings-panel__section">
          <h3 className="settings-panel__section-title">Helpdesk leaders</h3>
          <p className="helpdesk-settings__hint">
            New tickets with no assignee do not notify anyone. After assignment, follow-ups go to the leader who assigned the ticket.
            If none are selected, PMO users are used for those follow-ups.
          </p>
          {leaders.map((u) => (
            <label key={u.id} className="helpdesk-check">
              <input type="checkbox" checked={draft.leader_user_ids.includes(Number(u.id))} onChange={() => toggleLeader(Number(u.id))} />
              {u.name} <span className="helpdesk-settings__muted">{u.email}</span>
            </label>
          ))}
        </div>

        <div className="settings-panel__section">
          <h3 className="settings-panel__section-title">Client feedback</h3>
          <label className="helpdesk-check">
            <input type="checkbox" checked={draft.csat.auto_send} onChange={(e) => nested('csat', { auto_send: e.target.checked })} />
            Email a feedback link to the client automatically when a ticket is closed
          </label>
          <p className="helpdesk-settings__hint">
            Used when the client contact is an email address. Otherwise the leader can send the link from the ticket.
          </p>
        </div>

        <div className="settings-panel__section">
          <h3 className="settings-panel__section-title">Public holidays</h3>
          <p className="helpdesk-settings__hint">National and state holidays listed here are excluded from every ticket's SLA.</p>
          {missingYears.length > 0 && (
            <p className="settings-alert settings-alert--error" role="status">
              No holidays are set for {missingYears.join(', ')}.
            </p>
          )}
          <div className="helpdesk-settings__row">
            <select className="form-field__input ui-input" aria-label="Holiday year" value={year} onChange={(e) => setYear(e.target.value)}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <button type="button" className="btn btn-secondary btn-sm" onClick={addFixed}>Add fixed-date holidays for {year}</button>
          </div>
          <div className="helpdesk-settings__row">
            <input type="date" className="form-field__input ui-input" aria-label="Holiday date" value={holiday.date}
              onChange={(e) => setHoliday((h) => ({ ...h, date: e.target.value }))} />
            <input className="form-field__input ui-input" aria-label="Holiday name" placeholder="Holiday name" maxLength={80}
              value={holiday.name} onChange={(e) => setHoliday((h) => ({ ...h, name: e.target.value }))}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addHoliday(); } }} />
            <select className="form-field__input ui-input" aria-label="Holiday scope" value={holiday.scope}
              onChange={(e) => setHoliday((h) => ({ ...h, scope: e.target.value }))}>
              <option value="national">National</option>
              <option value="state">State</option>
            </select>
            <button type="button" className="btn btn-secondary btn-sm" onClick={addHoliday}>Add</button>
          </div>
          {yearRows.length === 0 ? (
            <p className="helpdesk-settings__hint">No holidays for {year}.</p>
          ) : (
            <table className="helpdesk-settings__table">
              <thead><tr><th>Date</th><th>Holiday</th><th>Scope</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {yearRows.map((r) => (
                  <tr key={r.date}>
                    <td>{r.date}</td>
                    <td>{r.name}</td>
                    <td>{cap(r.scope)}</td>
                    <td>
                      <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove ${r.name} on ${r.date}`}
                        onClick={() => setRows(draft.holidayRows.filter((x) => x.date !== r.date))}>Remove</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <div className="settings-panel__footer">
        <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save helpdesk settings'}</button>
      </div>
    </form>
  );
}
