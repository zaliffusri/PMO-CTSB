export default function HelpdeskResolveModal({
  issue,
  method,
  onMethodChange,
  notes,
  onNotesChange,
  action,
  onActionChange,
  saving,
  onCancel,
  onSubmit,
}) {
  return (
    <div className="modal-backdrop" role="presentation" onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal-dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-dialog-header project-create-header">
          <div>
            <h2 className="modal-dialog-title">Mark issue solved</h2>
            <p className="project-create-subtitle">{issue.title}</p>
          </div>
        </div>
        <form className="project-create-form" onSubmit={onSubmit}>
          <div className="project-create-panel">
            <div className="form-field">
              <label className="form-field__label" htmlFor="resolve-method">Resolution channel</label>
              <input id="resolve-method" className="form-field__input" value="Client ticket" readOnly />
              <p className="project-create-subtitle">Record the work on this ticket. Clients raise issues by ticket only.</p>
            </div>
            <div className="form-field">
              <label className="form-field__label" htmlFor="resolve-action">Action taken</label>
              <textarea id="resolve-action" className="form-field__input form-field__textarea" rows={3} value={action} onChange={(e) => onActionChange(e.target.value)} placeholder="Steps taken, fix applied, or guidance given to client…" />
            </div>
            <div className="form-field">
              <label className="form-field__label" htmlFor="resolve-notes">Notes</label>
              <textarea id="resolve-notes" className="form-field__input form-field__textarea" rows={2} value={notes} onChange={(e) => onNotesChange(e.target.value)} placeholder="Internal summary (optional)…" />
            </div>
            <p className="project-create-subtitle">
              The helpdesk leader reviews and closes this ticket. The client can then rate the support.
            </p>
          </div>
          <div className="project-create-footer">
            <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>Mark solved</button>
          </div>
        </form>
      </div>
    </div>
  );
}
