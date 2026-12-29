import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import UiEmptyState from './UiEmptyState';
import {
  formatActivityDisplayTitle,
  groupActivitiesForCalendar,
  withoutCancelledActivityKeys,
} from '../utils/calendarUtils';

const TZ = 'Asia/Kuala_Lumpur';
const fmtDate = (d) => d.toLocaleDateString(undefined, { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const fmtTime = (d) => d.toLocaleTimeString(undefined, { timeZone: TZ, hour: '2-digit', minute: '2-digit' });

function when(a) {
  const start = new Date(a.start_at);
  if (Number.isNaN(start.getTime())) return '—';
  const end = a.end_at ? new Date(a.end_at) : null;
  if (!end || Number.isNaN(end.getTime())) return `${fmtDate(start)}, ${fmtTime(start)}`;
  if (fmtDate(start) === fmtDate(end)) return `${fmtDate(start)}, ${fmtTime(start)} – ${fmtTime(end)}`;
  return `${fmtDate(start)} – ${fmtDate(end)}`;
}

function ActivityList({ title, rows }) {
  if (!rows.length) return null;
  return (
    <section className="project-calendar__group">
      <h3 className="task-detail__heading">{title} ({rows.length})</h3>
      <ul className="project-calendar__list">
        {rows.map((a) => (
          <li key={a.id}>
            <Link to={`/calendar?project=${a.project_id}&activity=${a.id}`} className="project-calendar__item">
              <span className="project-calendar__when">{when(a)}</span>
              <strong>{formatActivityDisplayTitle(a)}</strong>
              <span className="pmo-table-muted">
                {[a.type, a.location, a.person_name].filter(Boolean).join(' · ')}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function ProjectCalendarPanel({ projectId }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api.activities.list({ project_id: projectId })
      .then((list) => {
        if (cancelled) return;
        const scoped = (Array.isArray(list) ? list : []).filter((a) => Number(a.project_id) === Number(projectId));
        setRows(groupActivitiesForCalendar(withoutCancelledActivityKeys(scoped)));
        setError('');
      })
      .catch((err) => { if (!cancelled) setError(err.message || 'Could not load activities'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [projectId]);

  const { upcoming, past } = useMemo(() => {
    const now = Date.now();
    const time = (a) => new Date(a.start_at).getTime() || 0;
    const endTime = (a) => new Date(a.end_at || a.start_at).getTime() || 0;
    return {
      upcoming: rows.filter((a) => endTime(a) >= now).sort((a, b) => time(a) - time(b)),
      past: rows.filter((a) => endTime(a) < now).sort((a, b) => time(b) - time(a)),
    };
  }, [rows]);

  return (
    <div className="project-calendar">
      <div className="section-card__header section-card__header--compact">
        <div>
          <h2 className="section-card__title">Project calendar</h2>
          <p className="section-card__desc">Meetings and activities linked to this project.</p>
        </div>
        <Link to={`/calendar?project=${projectId}`} className="btn btn-secondary btn-sm">Open in Calendar</Link>
      </div>
      {loading ? (
        <div className="page-loading">Loading activities…</div>
      ) : error ? (
        <p className="form-field__error" role="alert">{error}</p>
      ) : rows.length === 0 ? (
        <UiEmptyState title="No activities yet" description="Calendar activities linked to this project will appear here." />
      ) : (
        <>
          <ActivityList title="Upcoming" rows={upcoming} />
          <ActivityList title="Past" rows={past} />
        </>
      )}
    </div>
  );
}
