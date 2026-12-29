import { useEffect, useState } from 'react';
import { api } from '../api';
import { useLocale } from '../context/LocaleContext';

const INITIAL = 8;

export default function ProjectActivityFeed({ projectId, refreshKey = 0 }) {
  const { t } = useLocale();
  const [rows, setRows] = useState([]);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    let cancelled = false;
    api.projectActivity.list(projectId)
      .then((list) => { if (!cancelled) setRows(Array.isArray(list) ? list : []); })
      .catch(() => { if (!cancelled) setRows([]); });
    return () => { cancelled = true; };
  }, [projectId, refreshKey]);
  if (!rows.length) return <p className="pmo-data-list__meta">{t('activity.empty')}</p>;
  const shown = expanded ? rows : rows.slice(0, INITIAL);
  return (
    <>
      <ol className="project-activity-feed">
        {shown.map((r) => (
          <li key={r.id}>
            <strong>{r.actor_name || t('activity.system')}</strong>
            {' — '}
            {r.summary}
            <span className="pmo-data-list__meta"> {new Date(r.created_at).toLocaleString()}</span>
          </li>
        ))}
      </ol>
      {rows.length > INITIAL && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setExpanded((v) => !v)}>
          {expanded ? 'Show less' : `Show all (${rows.length})`}
        </button>
      )}
    </>
  );
}
