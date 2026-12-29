function compareTasks(a, b) {
  return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || Number(a.id) - Number(b.id);
}

/** Each group followed by its own subtasks, then standalone tasks. */
export function orderTaskTree(tasks = []) {
  const groups = tasks.filter((t) => t.task_kind === 'group').sort(compareTasks);
  const groupIds = new Set(groups.map((g) => Number(g.id)));
  const children = new Map();
  const standalone = [];
  for (const t of tasks) {
    if (t.task_kind === 'group') continue;
    const parent = t.parent_id != null ? Number(t.parent_id) : null;
    if (parent != null && groupIds.has(parent)) {
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(t);
    } else {
      standalone.push(t);
    }
  }
  const out = [];
  for (const g of groups) out.push(g, ...(children.get(Number(g.id)) || []).sort(compareTasks));
  return [...out, ...standalone.sort(compareTasks)];
}
