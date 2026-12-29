import { useEffect, useState } from 'react';
import { api } from '../../api';

function when(value) {
  return new Date(value).toLocaleString('en-MY', { dateStyle: 'medium', timeStyle: 'short' });
}

export default function HelpdeskActivity({ issueId, version, canComment }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.issues.activity(issueId)
      .then((rows) => { if (!cancelled) { setItems(rows || []); setError(''); } })
      .catch((err) => { if (!cancelled) setError(err.message || 'Could not load activity'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [issueId, version]);

  const submit = async (e) => {
    e.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setError('');
    try {
      setItems(await api.issues.comment(issueId, body));
      setDraft('');
    } catch (err) {
      setError(err.message || 'Could not add comment');
    } finally {
      setSending(false);
    }
  };

  const shown = expanded ? items : items.slice(0, 6);

  return (
    <section className="helpdesk-activity" aria-label="Comments and history">
      <h3 className="form-field__label">Comments &amp; history</h3>
      {canComment && (
        <form className="helpdesk-activity__form" onSubmit={submit}>
          <textarea
            className="form-field__input form-field__textarea"
            rows={2}
            maxLength={2000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Add an internal progress note…"
            aria-label="New comment"
          />
          <button type="submit" className="btn btn-secondary btn-sm" disabled={sending || !draft.trim()}>
            {sending ? 'Posting…' : 'Post comment'}
          </button>
        </form>
      )}
      {error && <p className="entity-attachments__error" role="alert">{error}</p>}
      {loading ? (
        <p className="helpdesk-detail-desc">Loading activity…</p>
      ) : (
        <ol className="helpdesk-activity__list">
          {shown.map((row) => (
            <li key={row.id} className={`helpdesk-activity__item${row.type === 'comment' ? ' is-comment' : ''}`}>
              <div className="helpdesk-activity__head">
                <strong>{row.user_name}</strong>
                <span>{row.summary}</span>
                <time dateTime={row.at}>{when(row.at)}</time>
              </div>
              {row.body && <p className="helpdesk-activity__body">{row.body}</p>}
            </li>
          ))}
        </ol>
      )}
      {items.length > 6 && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setExpanded((v) => !v)}>
          {expanded ? 'Show less' : `Show all ${items.length}`}
        </button>
      )}
    </section>
  );
}
