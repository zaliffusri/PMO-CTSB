import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';

/**
 * Loads helpdesk list data (issues, projects, clients, people).
 */
export function useHelpdeskData(mineOnly) {
  const [issues, setIssues] = useState([]);
  const [projects, setProjects] = useState([]);
  const [clients, setClients] = useState([]);
  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    return Promise.all([
      api.issues.list(mineOnly ? { mine: '1' } : {}),
      api.projects.list(),
      api.clients.list(),
      api.people.list(),
    ])
      .then(([iss, pr, cl, pe]) => {
        setIssues(iss);
        setProjects(pr);
        setClients(cl);
        setPeople(pe);
      })
      .catch((err) => setLoadError(err.message || 'Failed to load helpdesk'))
      .finally(() => setLoading(false));
  }, [mineOnly]);

  useEffect(() => { load(); }, [load]);

  return {
    issues,
    setIssues,
    projects,
    clients,
    people,
    loading,
    loadError,
    load,
  };
}
