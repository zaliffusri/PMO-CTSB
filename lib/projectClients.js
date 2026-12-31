export const MAX_PROJECT_CLIENTS = 50;

/** Unique positive client ids, capped for one project. */
export function normalizeProjectClientIds(ids) {
  if (!Array.isArray(ids)) return [];
  const cleaned = [
    ...new Set(
      ids
        .map((id) => Number(id))
        .filter((id) => Number.isFinite(id) && id > 0),
    ),
  ];
  return cleaned.slice(0, MAX_PROJECT_CLIENTS);
}

/** Parse client IDs from API body (supports legacy single client_id). */
export function parseClientIds(body) {
  if (body == null || typeof body !== 'object') return null;
  if (Array.isArray(body.client_ids)) {
    return normalizeProjectClientIds(body.client_ids);
  }
  if (body.client_id !== undefined && body.client_id !== null && body.client_id !== '') {
    const id = +body.client_id;
    return Number.isFinite(id) && id > 0 ? [id] : [];
  }
  if (body.client_id === null || body.client_id === '') return [];
  return null;
}

export function formatClientNames(clients) {
  if (!clients?.length) return null;
  return clients
    .map((c) => c.name)
    .filter(Boolean)
    .join(', ');
}

/**
 * Resolve a work-item client against the project's linked companies.
 * `undefined` means the caller did not send a client.
 */
export async function resolveProjectClientId(store, projectId, raw) {
  if (raw === undefined) return { skip: true, id: null };
  if (raw === null || raw === '') return { id: null };
  const id = Number(raw);
  if (!Number.isFinite(id) || id <= 0) return { error: 'Invalid client' };
  const client = typeof store.getClientById === 'function'
    ? await store.getClientById(id)
    : null;
  if (!client) return { error: 'Client not found' };
  const linked = typeof store.getClientsForProject === 'function'
    ? await store.getClientsForProject(projectId)
    : [];
  if (linked.length && !linked.some((c) => Number(c.id) === id)) {
    return { error: 'Client is not linked to this project' };
  }
  return { id };
}

export async function defaultProjectClientId(store, projectId, raw) {
  const resolved = await resolveProjectClientId(store, projectId, raw);
  if (resolved.error || resolved.id != null || raw !== undefined) return resolved;
  const linked = typeof store.getClientsForProject === 'function'
    ? await store.getClientsForProject(projectId)
    : [];
  if (linked.length === 1) return { id: Number(linked[0].id) };
  return { id: null };
}
