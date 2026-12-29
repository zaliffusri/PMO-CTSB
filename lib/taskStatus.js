/** @typedef {'new' | 'ongoing' | 'done'} TaskStatus */

const VALID = new Set(['new', 'ongoing', 'done']);

/**
 * Resolve display/storage status from a task row (handles legacy rows without status).
 * @param {object} t
 * @returns {TaskStatus}
 */
export function normalizeTaskStatus(t) {
  if (t.status && VALID.has(t.status)) return t.status;
  const p = t.progress_percent ?? 0;
  if (p >= 100) return 'done';
  if (t.actual_start_date || p > 0) return 'ongoing';
  return 'new';
}

export const TASK_STATUS_LABELS = { new: 'New', ongoing: 'Ongoing', done: 'Done' };

export function clampTaskProgress(value) {
  return Math.round(Math.min(100, Math.max(0, Number(value) || 0)));
}

/**
 * Keep status and progress consistent, including reopening a finished task.
 * @returns {{ status: TaskStatus, progress_percent: number }}
 */
export function resolveTaskProgress(existing, body = {}) {
  const prevStatus = normalizeTaskStatus(existing);
  const prevProgress = clampTaskProgress(existing.progress_percent);
  const hasStatus = VALID.has(body.status);
  const hasProgress = body.progress_percent !== undefined && body.progress_percent !== null;
  let status = hasStatus ? body.status : prevStatus;
  let progress = hasProgress ? clampTaskProgress(body.progress_percent) : prevProgress;

  if (hasStatus && status === 'done') {
    progress = 100;
  } else if (hasStatus && prevStatus === 'done') {
    if (progress >= 100) progress = status === 'new' ? 0 : 90;
  } else if (progress >= 100) {
    status = 'done';
  } else if (status === 'done') {
    status = progress > 0 ? 'ongoing' : 'new';
  } else if (!hasStatus && status === 'new' && progress > 0) {
    status = 'ongoing';
  }
  return { status, progress_percent: progress };
}

/** Fill or clear actual dates to match a status change. */
export function actualDatesForStatus(existing, nextStatus, today) {
  const prevStatus = normalizeTaskStatus(existing);
  const dates = {
    actual_start_date: existing.actual_start_date || null,
    actual_end_date: existing.actual_end_date || null,
  };
  if (nextStatus === prevStatus) return dates;
  if (nextStatus === 'ongoing') {
    dates.actual_start_date = dates.actual_start_date || today;
    dates.actual_end_date = null;
  } else if (nextStatus === 'done') {
    dates.actual_start_date = dates.actual_start_date || today;
    dates.actual_end_date = dates.actual_end_date || today;
  } else if (nextStatus === 'new') {
    dates.actual_end_date = null;
  }
  return dates;
}
