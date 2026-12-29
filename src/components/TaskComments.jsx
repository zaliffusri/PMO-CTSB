import { useEffect, useState } from 'react';
import { api } from '../api';

export default function TaskComments({ taskId, canComment = true }) {
  const [rows, setRows] = useState([]);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api.taskComments.list(taskId)
      .then((list) => { if (!cancelled) setRows(Array.isArray(list) ? list : []); })
      .catch((err) => { if (!cancelled) setError(err.message || 'Could not load comments'); });
    return () => { cancelled = true; };
  }, [taskId]);

  const submit = async (e) => {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    setError('');
    try {
      const saved = await api.taskComments.add(taskId, { body: body.trim() });
      setRows((prev) => [...prev, saved]);
      setBody('');
    } catch (err) {
      setError(err.message || 'Could not add comment');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="task-detail__section">
      <h3 className="task-detail__heading">Comments{rows.length ? ` (${rows.length})` : ''}</h3>
      {rows.length === 0 ? (
        <p className="pmo-table-muted">No comments yet.</p>
      ) : (
        <ol className="task-comments">
          {rows.map((c) => (
            <li key={c.id}>
              <div className="task-comments__meta">
                <strong>{c.author_name || 'User'}</strong>
                {c.created_at && <span>{new Date(c.created_at).toLocaleString()}</span>}
              </div>
              <p>{c.body}</p>
            </li>
          ))}
        </ol>
      )}
      {error && <p className="form-field__error" role="alert">{error}</p>}
      {canComment && (
        <form className="task-comments__form" onSubmit={submit}>
          <textarea
            className="form-field__input form-field__textarea"
            rows={2}
            maxLength={2000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Update, blocker, or note for the team…"
            aria-label="Add comment"
          />
          <button type="submit" className="btn btn-secondary btn-sm" disabled={busy || !body.trim()}>
            {busy ? 'Posting…' : 'Post comment'}
          </button>
        </form>
      )}
    </section>
  );
}
