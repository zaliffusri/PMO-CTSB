import { useEffect, useState } from 'react';
import { api } from '../api';
import SystemLogo from '../components/SystemLogo';

const LABELS = ['Very poor', 'Poor', 'Okay', 'Good', 'Excellent'];

export default function TicketFeedback({ token }) {
  const [ticket, setTicket] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [score, setScore] = useState(0);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    api.feedback.get(token).then(setTicket).catch((err) => setLoadError(err.message || 'Link unavailable'));
  }, [token]);

  const submit = async (e) => {
    e.preventDefault();
    if (!score || sending) return;
    setSending(true);
    setError('');
    try {
      await api.feedback.submit(token, { score, comment });
      setDone(true);
    } catch (err) {
      setError(err.message || 'Could not submit feedback');
    } finally {
      setSending(false);
    }
  };

  return (
    <main className="ticket-feedback">
      <div className="ticket-feedback__card ui-card">
        <SystemLogo size="md" />
        {loadError ? (
          <>
            <h1>Feedback unavailable</h1>
            <p>{loadError}</p>
          </>
        ) : !ticket ? (
          <p>Loading…</p>
        ) : done || ticket.submitted ? (
          <>
            <h1>Thank you for your feedback</h1>
            <p>Your rating for ticket {ticket.ticket_no} has been recorded.</p>
          </>
        ) : (
          <form onSubmit={submit} className="ticket-feedback__form">
            <h1>How was our support?</h1>
            <p className="ticket-feedback__ticket">Ticket {ticket.ticket_no} · {ticket.title}</p>
            <div className="ticket-feedback__stars" role="radiogroup" aria-label="Rating">
              {LABELS.map((label, i) => (
                <button
                  key={label}
                  type="button"
                  role="radio"
                  aria-checked={score === i + 1}
                  aria-label={`${i + 1} – ${label}`}
                  className={score > i ? 'is-on' : ''}
                  onClick={() => setScore(i + 1)}
                >
                  ★
                </button>
              ))}
            </div>
            <p className="ticket-feedback__label">{score ? LABELS[score - 1] : 'Choose a rating'}</p>
            <textarea
              className="form-field__input form-field__textarea"
              rows={4}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Any comments? (optional)"
              aria-label="Comments"
            />
            {error && <p className="entity-attachments__error" role="alert">{error}</p>}
            <button type="submit" className="btn btn-primary" disabled={!score || sending}>
              {sending ? 'Submitting…' : 'Submit feedback'}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
