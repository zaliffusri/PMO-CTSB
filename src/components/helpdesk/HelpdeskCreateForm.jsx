import {
  ISSUE_PRIORITIES,
  ISSUE_CATEGORIES,
} from '../../../lib/issueConstants.js';
import { C360_TICKET_PATTERN } from '../../../lib/c360.js';
import { useEpbtModules } from '../../hooks/useEpbtModules.js';
import { toDatetimeLocalValue } from '../../utils/calendarUtils';
import HelpdeskCategoryFields from './HelpdeskCategoryFields';
import { clientsForTicket, nextClientIdForProject } from '../../../lib/helpdeskClients.js';
import { helpdeskAssigneeOptions } from '../../../lib/permissions.js';

export default function HelpdeskCreateForm({
  form,
  onFormChange,
  projects,
  clients,
  people,
  mayAssign,
  saving,
  onCancel,
  onSubmit,
}) {
  const setField = (key, value) => onFormChange((f) => ({ ...f, [key]: value }));
  const { modules: epbtModules } = useEpbtModules();
  const fromC360 = Boolean(form.external_ticket_ref.trim());
  const selectedProject = (projects || []).find((p) => String(p.id) === String(form.project_id));
  const clientOptions = clientsForTicket(selectedProject, clients, form.client_id);

  return (
    <div className="modal-backdrop" role="presentation" onClick={(e) => e.target === e.currentTarget && !saving && onCancel()}>
      <div className="modal-dialog modal-dialog--project-create" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-dialog-header project-create-header">
          <div>
            <p className="project-create-eyebrow">Helpdesk · Client ticket</p>
            <h2 className="modal-dialog-title">Log client ticket</h2>
            <p className="project-create-subtitle">Tickets start in C360. Log one here when the team needs to track it in PMO.</p>
          </div>
          <button type="button" className="modal-dialog-close" onClick={onCancel} aria-label="Close">×</button>
        </div>
        <form className="project-create-form" onSubmit={onSubmit}>
          <div className="project-create-panel">
            {mayAssign && (
              <div className="form-field">
                <label className="form-field__label" htmlFor="issue-c360">C360 ticket no.</label>
                <input
                  id="issue-c360"
                  className="form-field__input"
                  value={form.external_ticket_ref}
                  onChange={(e) => setField('external_ticket_ref', e.target.value)}
                  pattern={C360_TICKET_PATTERN}
                  title="Example: EPBT-2026-00045"
                  placeholder="EPBT-2026-00045"
                  autoComplete="off"
                />
                <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">
                  Copy it from C360. If it is left blank, PMO gives a temporary eT- number that you can replace later. A ticket number that was already used cannot be entered again.
                </p>
              </div>
            )}
            {mayAssign && (
              <div className="form-field">
                <label className="form-field__label" htmlFor="issue-submitted">
                  Client sent on {fromC360 && <span className="form-field__required">*</span>}
                </label>
                <input
                  id="issue-submitted"
                  type="datetime-local"
                  className="form-field__input"
                  value={form.submitted_at}
                  max={toDatetimeLocalValue(new Date())}
                  onChange={(e) => setField('submitted_at', e.target.value)}
                  required={fromC360}
                />
                <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">
                  Copy the date and time from C360. The SLA clock starts from here.{fromC360 ? '' : ' If it is left blank, the clock starts now.'}
                </p>
              </div>
            )}
            <fieldset className="helpdesk-category">
              <legend className="form-field__label">Category <span className="form-field__required">*</span></legend>
              <div className="helpdesk-category__grid">
                {ISSUE_CATEGORIES.map((c) => (
                  <label key={c.id} className={`helpdesk-category__card${form.category === c.id ? ' is-selected' : ''}`}>
                    <input
                      type="radio"
                      name="issue-category"
                      value={c.id}
                      checked={form.category === c.id}
                      onChange={() => setField('category', c.id)}
                      required
                    />
                    <span>
                      <strong>{c.label}</strong>
                      <small>{c.hint}</small>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="form-field">
              <label className="form-field__label" htmlFor="issue-title">Issue title <span className="form-field__required">*</span></label>
              <input id="issue-title" className="form-field__input" value={form.title} onChange={(e) => setField('title', e.target.value)} required placeholder="Ringkasan isu" />
            </div>
            <HelpdeskCategoryFields
              category={form.category}
              values={form.category_details}
              onChange={(key, value) => onFormChange((f) => ({ ...f, category_details: { ...f.category_details, [key]: value } }))}
            />
            <div className="form-field">
              <label className="form-field__label" htmlFor="issue-desc">Description</label>
              <textarea id="issue-desc" className="form-field__input form-field__textarea" rows={3} value={form.description} onChange={(e) => setField('description', e.target.value)} placeholder="Skrin yang mana, apa yang anda lakukan dan apa yang dipaparkan" />
            </div>
            <div className="form-row form-row-2">
              <div className="form-field">
                <label className="form-field__label" htmlFor="issue-module">ePBTP module</label>
                <select id="issue-module" className="form-field__input" value={form.module_code} onChange={(e) => setField('module_code', e.target.value)}>
                  {epbtModules.map((m) => (
                    <option key={m.code} value={m.code}>{m.code} — {m.label}</option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label className="form-field__label" htmlFor="issue-project">Project</label>
                <select
                  id="issue-project"
                  className="form-field__input"
                  value={form.project_id}
                  onChange={(e) => {
                    const projectId = e.target.value;
                    const project = projects.find((p) => String(p.id) === projectId);
                    onFormChange((f) => ({
                      ...f,
                      project_id: projectId,
                      client_id: nextClientIdForProject(project, f.client_id),
                    }));
                  }}
                >
                  <option value="">— None / general —</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div className="form-field">
                <label className="form-field__label" htmlFor="issue-client">Client</label>
                <select id="issue-client" className="form-field__input" value={form.client_id} onChange={(e) => setField('client_id', e.target.value)}>
                  <option value="">— Select client —</option>
                  {clientOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div className="form-field">
                <label className="form-field__label" htmlFor="issue-priority">Priority</label>
                <select id="issue-priority" className="form-field__input" value={form.priority} onChange={(e) => setField('priority', e.target.value)}>
                  {ISSUE_PRIORITIES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </div>
              <div className="form-field">
                <label className="form-field__label" htmlFor="issue-pic">PBT User (pengadu)</label>
                <input id="issue-pic" className="form-field__input" value={form.client_pic} onChange={(e) => setField('client_pic', e.target.value)} placeholder="Complainant name" />
              </div>
              <div className="form-field">
                <label className="form-field__label" htmlFor="issue-contact">User Contact (pengadu)</label>
                <input id="issue-contact" className="form-field__input" value={form.client_contact || ''} onChange={(e) => setField('client_contact', e.target.value)} placeholder="Email or phone" />
              </div>
            </div>
            {mayAssign && (
              <div className="form-field">
                <label className="form-field__label" htmlFor="issue-assignee">Assign to (L1)</label>
                <select id="issue-assignee" className="form-field__input" value={form.assignee_person_id} onChange={(e) => setField('assignee_person_id', e.target.value)}>
                  <option value="">— Later —</option>
                  {helpdeskAssigneeOptions(people).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
            )}
            <p className="helpdesk-detail-desc helpdesk-detail-desc--sub">
              {mayAssign
                ? 'Attachments can be added after the ticket is logged.'
                : 'The helpdesk leader will assign this ticket. Attachments can be added after it is logged.'}
            </p>
          </div>
          <div className="project-create-footer">
            <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Submitting…' : 'Log ticket'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
