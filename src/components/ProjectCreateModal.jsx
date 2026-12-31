import { useState, useEffect, useRef, useMemo } from 'react';
import ClientMultiSelect from './ClientMultiSelect';

import { PROJECT_ENGAGEMENT_TYPES } from '../../lib/projectConstants.js';
import { normalizeProjectShortCode, suggestProjectShortCode } from '../../lib/projectShortCode.js';
import { PROJECT_TEMPLATES, findProjectTemplate, templateTaskCount } from '../../lib/projectTemplates.js';
import { templateForClassification } from '../../lib/phaseConstants.js';
import { api } from '../api';

export { PROJECT_ENGAGEMENT_TYPES };

const STATUS_OPTIONS = [
  { id: 'active', label: 'Active' },
  { id: 'on-hold', label: 'On hold' },
  { id: 'completed', label: 'Completed' },
];

const EMPTY_FORM = {
  name: '',
  short_code: '',
  description: '',
  engagement_type: '',
  status: 'active',
  start_date: '',
  end_date: '',
  program_name: '',
  contract_ref: '',
  template_id: '',
  client_ids: [],
};

function formatPreviewDate(str) {
  if (!str) return '—';
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return str;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function ProjectCreateModal({
  open,
  clients,
  clientsLoading = false,
  clientsError = '',
  onRetryClients,
  existingShortCodes = [],
  saving,
  onClose,
  onSubmit,
}) {
  const [step, setStep] = useState(1);
  const [form, setForm] = useState(EMPTY_FORM);
  const [touched, setTouched] = useState({});
  const [shortCodeEdited, setShortCodeEdited] = useState(false);
  /** @type {'idle'|'too_short'|'checking'|'available'|'taken'} */
  const [shortCodeStatus, setShortCodeStatus] = useState('idle');
  const nameRef = useRef(null);
  const checkSeq = useRef(0);

  const takenCodes = useMemo(() => {
    const set = new Set(
      (existingShortCodes || [])
        .map((c) => normalizeProjectShortCode(c))
        .filter(Boolean),
    );
    return set;
  }, [existingShortCodes]);

  const normalizedShortCode = normalizeProjectShortCode(form.short_code);

  // Reset only when the modal opens — do NOT depend on onClose/saving
  // (parent re-renders were resetting step back to 1).
  useEffect(() => {
    if (!open) return undefined;
    setStep(1);
    setForm(EMPTY_FORM);
    setTouched({});
    setShortCodeEdited(false);
    setShortCodeStatus('idle');
    const t = setTimeout(() => nameRef.current?.focus(), 120);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose, saving]);

  // Live uniqueness: instant local check, then debounced server confirm.
  useEffect(() => {
    if (!open) return undefined;
    const code = normalizedShortCode;
    if (!code) {
      setShortCodeStatus('idle');
      return undefined;
    }
    if (code.length < 2) {
      setShortCodeStatus('too_short');
      return undefined;
    }
    if (takenCodes.has(code)) {
      setShortCodeStatus('taken');
      return undefined;
    }

    setShortCodeStatus('checking');
    const seq = ++checkSeq.current;
    const timer = setTimeout(() => {
      api.projects
        .checkShortCode(code)
        .then((res) => {
          if (seq !== checkSeq.current) return;
          if (res?.available === false || res?.reason === 'taken') {
            setShortCodeStatus('taken');
          } else {
            setShortCodeStatus('available');
          }
        })
        .catch(() => {
          if (seq !== checkSeq.current) return;
          // Network/API soft-fail: local list already said free.
          setShortCodeStatus('available');
        });
    }, 280);

    return () => clearTimeout(timer);
  }, [open, normalizedShortCode, takenCodes]);

  const errors = useMemo(() => {
    const e = {};
    if (touched.name && !form.name.trim()) e.name = 'Project name is required';
    if (shortCodeStatus === 'taken') {
      e.short_code = `"${normalizedShortCode}" is already used — choose a unique code`;
    } else if (
      (touched.short_code || form.name.trim() || normalizedShortCode)
      && shortCodeStatus === 'too_short'
    ) {
      e.short_code = 'Short code is required (at least 2 characters)';
    }
    if (form.start_date && form.end_date && form.end_date < form.start_date) {
      e.end_date = 'End date must be on or after start date';
    }
    return e;
  }, [form, touched, shortCodeStatus, normalizedShortCode]);

  // Step 1 → 2: don't wait on async short-code API (checking/idle is OK).
  const canContinue = form.name.trim().length > 0
    && normalizedShortCode.length >= 2
    && shortCodeStatus !== 'taken'
    && shortCodeStatus !== 'too_short';

  // Final create: prefer confirmed available; still allow if check is pending but not taken.
  const canCreate = canContinue
    && shortCodeStatus !== 'taken'
    && !errors.end_date;

  const clientNames = useMemo(() => {
    if (!form.client_ids.length) return [];
    const map = new Map((clients || []).map((c) => [c.id, c.name]));
    return form.client_ids.map((id) => map.get(id)).filter(Boolean);
  }, [form.client_ids, clients]);

  const template = findProjectTemplate(form.template_id);

  if (!open) return null;

  const handleBackdrop = (e) => {
    if (e.target === e.currentTarget && !saving) onClose();
  };

  const onNameChange = (value) => {
    setForm((f) => {
      const next = { ...f, name: value };
      if (!shortCodeEdited) {
        next.short_code = suggestProjectShortCode(value);
      }
      return next;
    });
  };

  const goNext = (e) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    setTouched((t) => ({ ...t, name: true, short_code: true }));
    const nameOk = form.name.trim().length > 0;
    const codeOk = normalizedShortCode.length >= 2;
    if (!nameOk || !codeOk) return;
    if (shortCodeStatus === 'taken') return;
    setStep(2);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    // Enter on step 1 should advance, not create
    if (step === 1) {
      goNext();
      return;
    }
    setTouched({ name: true, short_code: true, end_date: true });
    if (!canCreate) return;
    if (shortCodeStatus === 'taken') return;
    onSubmit({ ...form, short_code: normalizedShortCode });
  };

  const shortCodeInputClass = [
    'form-field__input',
    shortCodeStatus === 'taken' || errors.short_code ? 'form-field__input--error' : '',
    shortCodeStatus === 'available' ? 'form-field__input--ok' : '',
  ].filter(Boolean).join(' ');

  let shortCodeFeedback = null;
  if (shortCodeStatus === 'checking') {
    shortCodeFeedback = (
      <span className="form-field__status form-field__status--pending" role="status" aria-live="polite">
        Checking availability…
      </span>
    );
  } else if (shortCodeStatus === 'available') {
    shortCodeFeedback = (
      <span className="form-field__status form-field__status--ok" role="status" aria-live="polite">
        <span className="form-field__status-icon" aria-hidden>✓</span>
        Available
      </span>
    );
  } else if (shortCodeStatus === 'taken') {
    shortCodeFeedback = (
      <span className="form-field__status form-field__status--err" role="status" aria-live="polite">
        <span className="form-field__status-icon" aria-hidden>×</span>
        Already used — choose another code
      </span>
    );
  } else if (shortCodeStatus === 'too_short' && (touched.short_code || form.name.trim() || normalizedShortCode)) {
    shortCodeFeedback = (
      <span className="form-field__error">{errors.short_code || 'Short code is required (at least 2 characters)'}</span>
    );
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={handleBackdrop}>
      <div
        className="modal-dialog modal-dialog--project-create"
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-create-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-dialog-header project-create-header">
          <div>
            <p className="project-create-eyebrow">New delivery workspace</p>
            <h2 id="project-create-title" className="modal-dialog-title">Create project</h2>
          </div>
          <button type="button" className="modal-dialog-close" onClick={onClose} disabled={saving} aria-label="Close">×</button>
        </div>

        <div className="project-create-steps" aria-label="Form progress">
          <div className={`project-create-step ${step >= 1 ? 'active' : ''} ${step > 1 ? 'done' : ''}`}>
            <span className="project-create-step__num">1</span>
            <span className="project-create-step__label">Details</span>
          </div>
          <div className="project-create-step__line" aria-hidden />
          <div className={`project-create-step ${step >= 2 ? 'active' : ''}`}>
            <span className="project-create-step__num">2</span>
            <span className="project-create-step__label">Schedule & client</span>
          </div>
        </div>

        <form className="project-create-form" onSubmit={handleSubmit} noValidate>
          {step === 1 && (
            <div className="project-create-panel">
              <div className="form-field">
                <label className="form-field__label" htmlFor="project-create-name">
                  Project name <span className="form-field__required">*</span>
                </label>
                <input
                  ref={nameRef}
                  id="project-create-name"
                  type="text"
                  className={`form-field__input ${errors.name ? 'form-field__input--error' : ''}`}
                  placeholder="e.g. PKPJ Implementation"
                  value={form.name}
                  onChange={(e) => onNameChange(e.target.value)}
                  onBlur={() => setTouched((t) => ({ ...t, name: true, short_code: true }))}
                  maxLength={120}
                  required
                />
                {errors.name && <span className="form-field__error">{errors.name}</span>}
              </div>

              <div className="form-field">
                <label className="form-field__label" htmlFor="project-create-short-code">
                  Project short code <span className="form-field__required">*</span>
                </label>
                <input
                  id="project-create-short-code"
                  type="text"
                  className={shortCodeInputClass}
                  placeholder="e.g. PKPJ"
                  value={form.short_code}
                  onChange={(e) => {
                    setShortCodeEdited(true);
                    setForm((f) => ({
                      ...f,
                      short_code: normalizeProjectShortCode(e.target.value),
                    }));
                  }}
                  onBlur={() => setTouched((t) => ({ ...t, short_code: true }))}
                  maxLength={16}
                  autoCapitalize="characters"
                  spellCheck={false}
                  aria-describedby="project-create-short-code-status"
                  required
                />
                <div id="project-create-short-code-status">
                  {shortCodeFeedback}
                </div>
              </div>

              <div className="form-field">
                <label className="form-field__label" htmlFor="project-create-template">
                  Template
                  <span className="form-field__optional">Optional</span>
                </label>
                <select
                  id="project-create-template"
                  className="form-field__input"
                  value={form.template_id}
                  onChange={(e) => {
                    const next = findProjectTemplate(e.target.value);
                    setForm((f) => ({
                      ...f,
                      template_id: e.target.value,
                      engagement_type: f.engagement_type || next?.engagement_type || '',
                    }));
                  }}
                >
                  <option value="">Blank project</option>
                  {PROJECT_TEMPLATES.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>{tpl.label}</option>
                  ))}
                </select>
                {template && (
                  <span className="form-field__hint">
                    {template.description} Adds {template.phases.length} phase, {templateTaskCount(template)} tasks
                    and {templateForClassification(template.classification).length} milestones.
                  </span>
                )}
              </div>

              <div className="form-field">
                <label className="form-field__label" htmlFor="project-create-desc">
                  Description
                  <span className="form-field__optional">Optional</span>
                </label>
                <textarea
                  id="project-create-desc"
                  className="form-field__input form-field__textarea"
                  placeholder="Brief scope, goals, or context for your team…"
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  rows={3}
                  maxLength={500}
                />
                <span className="form-field__hint">{form.description.length}/500</span>
              </div>

              <fieldset className="form-fieldset">
                <legend className="form-field__label">Engagement type</legend>
                <div className="project-type-grid">
                  {PROJECT_ENGAGEMENT_TYPES.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`project-type-card ${form.engagement_type === c.id ? 'selected' : ''}`}
                      onClick={() => setForm((f) => ({
                        ...f,
                        engagement_type: f.engagement_type === c.id ? '' : c.id,
                      }))}
                    >
                      <span className="project-type-card__label">{c.label}</span>
                    </button>
                  ))}
                </div>
              </fieldset>

              <fieldset className="form-fieldset">
                <legend className="form-field__label">Status</legend>
                <div className="project-status-row">
                  {STATUS_OPTIONS.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={`project-status-chip ${form.status === s.id ? 'selected' : ''}`}
                      onClick={() => setForm((f) => ({ ...f, status: s.id }))}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </fieldset>
            </div>
          )}

          {step === 2 && (
            <div className="project-create-panel">
              <div className="form-row form-row-2">
                <div className="form-field">
                  <label className="form-field__label" htmlFor="project-create-start">Start date</label>
                  <input
                    id="project-create-start"
                    type="date"
                    className="form-field__input"
                    value={form.start_date}
                    onChange={(e) => setForm((f) => ({ ...f, start_date: e.target.value }))}
                  />
                </div>
                <div className="form-field">
                  <label className="form-field__label" htmlFor="project-create-end">End date</label>
                  <input
                    id="project-create-end"
                    type="date"
                    className={`form-field__input ${errors.end_date ? 'form-field__input--error' : ''}`}
                    value={form.end_date}
                    min={form.start_date || undefined}
                    onChange={(e) => setForm((f) => ({ ...f, end_date: e.target.value }))}
                    onBlur={() => setTouched((t) => ({ ...t, end_date: true }))}
                  />
                  {errors.end_date && <span className="form-field__error">{errors.end_date}</span>}
                </div>
              </div>

              <div className="form-field">
                <label className="form-field__label" htmlFor="project-create-program">
                  Program
                  <span className="form-field__optional">Optional</span>
                </label>
                <input
                  id="project-create-program"
                  type="text"
                  className="form-field__input"
                  placeholder="e.g. Digital transformation"
                  value={form.program_name}
                  onChange={(e) => setForm((f) => ({ ...f, program_name: e.target.value }))}
                />
              </div>

              <div className="form-field">
                <label className="form-field__label" htmlFor="project-create-contract">
                  Contract / LO / PO reference
                  <span className="form-field__optional">Optional</span>
                </label>
                <input
                  id="project-create-contract"
                  type="text"
                  className="form-field__input"
                  placeholder="e.g. PO-2026-0142"
                  maxLength={120}
                  value={form.contract_ref}
                  onChange={(e) => setForm((f) => ({ ...f, contract_ref: e.target.value }))}
                />
              </div>

              <div className="form-field">
                <label className="form-field__label">Client companies</label>
                <ClientMultiSelect
                  clients={clients}
                  value={form.client_ids}
                  onChange={(client_ids) => setForm((f) => ({ ...f, client_ids }))}
                  idPrefix="project-create-client"
                  variant="picker"
                  loading={clientsLoading}
                  error={clientsError}
                  onRetry={onRetryClients}
                  multiple
                />
              </div>

              <div className="project-create-preview" aria-live="polite">
                <h3 className="project-create-preview__title">Summary</h3>
                <dl className="project-create-preview__list">
                  <div><dt>Name</dt><dd>{form.name.trim() || '—'}</dd></div>
                  <div><dt>Short code</dt><dd>{normalizedShortCode || '—'}</dd></div>
                  <div><dt>Engagement</dt><dd>{PROJECT_ENGAGEMENT_TYPES.find((t) => t.id === form.engagement_type)?.label || 'Not set'}</dd></div>
                  <div><dt>Status</dt><dd>{STATUS_OPTIONS.find((s) => s.id === form.status)?.label}</dd></div>
                  <div><dt>Timeline</dt><dd>{formatPreviewDate(form.start_date)} → {formatPreviewDate(form.end_date)}</dd></div>
                  <div><dt>Program</dt><dd>{form.program_name.trim() || '—'}</dd></div>
                  <div><dt>Clients</dt><dd>{clientNames.length ? clientNames.join(', ') : 'None linked'}</dd></div>
                  {form.contract_ref.trim() && <div><dt>Reference</dt><dd>{form.contract_ref.trim()}</dd></div>}
                  {template && <div><dt>Template</dt><dd>{template.label}</dd></div>}
                </dl>
              </div>
            </div>
          )}

          <div className="project-create-footer">
            {step === 2 ? (
              <button type="button" className="btn btn-secondary" onClick={() => setStep(1)} disabled={saving}>
                Back
              </button>
            ) : (
              <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
                Cancel
              </button>
            )}
            <div className="project-create-footer__primary">
              {step === 1 ? (
                <button type="button" className="btn btn-primary" onClick={goNext} disabled={!canContinue}>
                  Next
                </button>
              ) : (
                <button type="submit" className="btn btn-primary" disabled={saving || !canCreate}>
                  {saving ? 'Creating…' : 'Confirm'}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
