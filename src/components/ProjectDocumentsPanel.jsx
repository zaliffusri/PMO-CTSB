import { useState } from 'react';
import { api } from '../api';
import EntityAttachments from './EntityAttachments';
import { engagementTypeLabel } from '../../lib/projectConstants.js';

export default function ProjectDocumentsPanel({ project, canManage, onUpdated }) {
  const [editing, setEditing] = useState(false);
  const [ref, setRef] = useState(project.contract_ref || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const updated = await api.projects.update(project.id, { contract_ref: ref.trim() || null });
      onUpdated?.(updated);
      setEditing(false);
    } catch (err) {
      setError(err.message || 'Could not save reference');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="project-documents">
      <div className="section-card__header section-card__header--compact">
        <div>
          <h2 className="section-card__title">Project documents</h2>
          <p className="section-card__desc">Contract, LO, PO, minutes and other reference documents for this project.</p>
        </div>
      </div>

      <div className="project-documents__ref">
        <div>
          <span className="project-documents__label">Engagement type</span>
          <strong>{project.engagement_type ? engagementTypeLabel(project.engagement_type) : 'Not set'}</strong>
        </div>
        <div className="project-documents__ref-value">
          <span className="project-documents__label">Contract / LO / PO reference</span>
          {editing ? (
            <form className="project-documents__ref-form" onSubmit={save}>
              <input
                className="ui-input form-field__input"
                value={ref}
                onChange={(e) => setRef(e.target.value)}
                maxLength={120}
                aria-label="Contract reference"
                placeholder="e.g. CTSB/LO/2026/014"
                autoFocus
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(false)} disabled={busy}>Cancel</button>
            </form>
          ) : (
            <div className="project-documents__ref-form">
              <strong>{project.contract_ref || 'Not set'}</strong>
              {canManage && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setRef(project.contract_ref || ''); setError(''); setEditing(true); }}>
                  Edit
                </button>
              )}
            </div>
          )}
          {error && <p className="form-field__error" role="alert">{error}</p>}
        </div>
      </div>

      <EntityAttachments
        entityType="project"
        entityId={project.id}
        title="Files and links"
        readOnly={!canManage}
        emptyHint={canManage
          ? 'No documents yet. Upload a file (max 2.5 MB) or paste a link to a shared folder.'
          : 'No documents have been added to this project.'}
      />
    </div>
  );
}
