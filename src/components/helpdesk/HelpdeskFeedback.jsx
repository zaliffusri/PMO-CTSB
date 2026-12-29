import { useState } from 'react';
import { api } from '../../api';

export default function HelpdeskFeedback({ issue, mayAssign, onSent }) {
  const [link, setLink] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  if (issue.csat_score != null) {
    return (
      <div className="form-field helpdesk-feedback">
        <span className="form-field__label">Client feedback</span>
        <p className="helpdesk-detail-desc">
          {issue.csat_score}/5{issue.csat_comment ? ` — ${issue.csat_comment}` : ''}
        </p>
      </div>
    );
  }
  if (issue.status !== 'closed' || !mayAssign) return null;

  const prepare = async () => {
    setBusy(true);
    setMsg('');
    try {
      const res = await api.issues.csatLink(issue.id);
      setLink(`${window.location.origin}${res.path}`);
      setEmail(res.client_email || '');
    } catch (err) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setMsg('Link copied.');
    } catch {
      setMsg('Select the link and copy it manually.');
    }
  };

  const send = async () => {
    setBusy(true);
    setMsg('');
    try {
      await api.issues.csatLink(issue.id, email.trim());
      setMsg(`Feedback link sent to ${email.trim()}.`);
      onSent?.();
    } catch (err) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="form-field helpdesk-feedback">
      <span className="form-field__label">Client feedback</span>
      {!link ? (
        <div className="helpdesk-feedback__row">
          <span className="helpdesk-detail-desc">
            {issue.csat_pending ? 'Waiting for the client to rate this ticket.' : 'No rating yet.'}
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={prepare} disabled={busy}>
            Request client feedback
          </button>
        </div>
      ) : (
        <>
          <div className="helpdesk-feedback__row">
            <input className="form-field__input" value={link} readOnly aria-label="Feedback link" onFocus={(e) => e.target.select()} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={copy}>Copy link</button>
          </div>
          <div className="helpdesk-feedback__row">
            <input
              type="email"
              className="form-field__input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Client email"
              aria-label="Client email"
            />
            <button type="button" className="btn btn-primary btn-sm" onClick={send} disabled={busy || !email.trim()}>
              Send email
            </button>
          </div>
        </>
      )}
      {msg && <p className="helpdesk-detail-desc helpdesk-detail-desc--sub" role="status">{msg}</p>}
    </div>
  );
}
