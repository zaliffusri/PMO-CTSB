function asId(value) {
  const id = Number(value);
  return Number.isFinite(id) && id > 0 ? id : null;
}

/** Clients that belong to the selected project. Falls back to the full list when the project has none linked. */
export function clientsForTicket(project, allClients, currentClientId) {
  const list = Array.isArray(allClients) ? allClients : [];
  const ids = new Set((project?.client_ids || []).map(asId).filter(Boolean));
  if (!ids.size) return list;
  const filtered = list.filter((c) => ids.has(asId(c.id)));
  const current = asId(currentClientId);
  if (current && !ids.has(current)) {
    const extra = list.find((c) => asId(c.id) === current);
    if (extra) return [...filtered, extra];
  }
  return filtered;
}

export function nextClientIdForProject(project, currentClientId) {
  const ids = (project?.client_ids || []).map(asId).filter(Boolean).map(String);
  const current = currentClientId ? String(currentClientId) : '';
  if (!ids.length) return current;
  if (current && ids.includes(current)) return current;
  if (ids.length === 1) return ids[0];
  return '';
}

export function ticketClientKey(issue) {
  const id = asId(issue?.client_id);
  return id ? String(id) : 'none';
}

export function matchesClientFilter(clientId, filter) {
  if (!filter || filter === 'all') return true;
  return ticketClientKey({ client_id: clientId }) === String(filter);
}

/** Task client, falling back to the linked backlog when the task has none yet. */
export function taskClientId(task, backlog) {
  return asId(task?.client_id) || asId(backlog?.client_id) || null;
}

export function showClientControls(projectClients) {
  return Array.isArray(projectClients) && projectClients.length > 1;
}

export function clientNameById(clients, clientId) {
  const id = asId(clientId);
  if (!id) return '';
  const match = (clients || []).find((c) => asId(c.id) === id);
  return match?.name || '';
}

export function countTicketsByClient(issues = []) {
  const counts = new Map();
  for (const issue of issues || []) {
    const key = ticketClientKey(issue);
    const prev = counts.get(key) || {
      id: key,
      name: issue?.client_name || (key === 'none' ? 'No client' : `Client #${key}`),
      total: 0,
      open: 0,
    };
    prev.total += 1;
    if (issue?.status !== 'closed') prev.open += 1;
    if (issue?.client_name) prev.name = issue.client_name;
    counts.set(key, prev);
  }
  return [...counts.values()].sort((a, b) => {
    if (a.id === 'none') return 1;
    if (b.id === 'none') return -1;
    return String(a.name).localeCompare(String(b.name));
  });
}
