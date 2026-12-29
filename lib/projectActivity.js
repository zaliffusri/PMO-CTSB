/** Best-effort project activity log entry. Never fails the caller. */
export async function logProjectActivity(store, projectId, user, summary) {
  const pid = Number(projectId);
  if (!Number.isFinite(pid) || pid <= 0 || !summary || typeof store?.addProjectActivity !== 'function') return null;
  try {
    return await store.addProjectActivity({
      project_id: pid,
      actor_name: user?.name || user?.email || null,
      summary: String(summary).slice(0, 500),
    });
  } catch (e) {
    console.warn('project activity:', e?.message || e);
    return null;
  }
}
