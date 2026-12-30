/** @typedef {'new' | 'ongoing' | 'on_hold' | 'done'} TaskStatus */

export const TASK_STATUS_IDS = ['new', 'ongoing', 'on_hold', 'done'];
const VALID = new Set(TASK_STATUS_IDS);

export const TASK_STATUS_LABELS = {
  new: 'New',
  ongoing: 'In progress',
  on_hold: 'On hold',
  done: 'Done',
};

export function taskStatusLabel(status) {
  return TASK_STATUS_LABELS[status] || TASK_STATUS_LABELS.new;
}

/**
 * Resolve display/storage status from a task row (handles legacy rows without status).
 * @param {object} t
 * @returns {TaskStatus}
 */
export function normalizeTaskStatus(t) {
  const raw = String(t?.status || '').toLowerCase();
  if (VALID.has(raw)) return raw;
  const p = t?.progress_percent ?? 0;
  if (p >= 100) return 'done';
  if (t?.actual_start_date || p > 0) return 'ongoing';
  return 'new';
}

/** Completion used for portfolio math: done = 100, everything else = 0. */
export function progressFromStatus(t) {
  return normalizeTaskStatus(t) === 'done' ? 100 : 0;
}

export function clampTaskProgress(value) {
  return Math.round(Math.min(100, Math.max(0, Number(value) || 0)));
}

/**
 * Status is the source of truth. Progress is derived so the UI never asks
 * people to guess a percentage. Legacy progress writes still map onto status.
 * @returns {{ status: TaskStatus, progress_percent: number }}
 */
export function resolveTaskProgress(existing, body = {}) {
  const prevStatus = normalizeTaskStatus(existing);
  const hasStatus = VALID.has(body.status);
  const hasProgress = body.progress_percent !== undefined && body.progress_percent !== null;
  let status = hasStatus ? body.status : prevStatus;

  if (!hasStatus && hasProgress) {
    const progress = clampTaskProgress(body.progress_percent);
    if (progress >= 100) status = 'done';
    else if (progress > 0 && status !== 'on_hold') status = 'ongoing';
    else if (progress < 100 && prevStatus === 'done') status = 'ongoing';
    else if (progress <= 0 && prevStatus === 'done') status = 'new';
  }

  return { status, progress_percent: status === 'done' ? 100 : 0 };
}

/** Fill or clear actual dates to match a status change. */
export function actualDatesForStatus(existing, nextStatus, today) {
  const prevStatus = normalizeTaskStatus(existing);
  const dates = {
    actual_start_date: existing.actual_start_date || null,
    actual_end_date: existing.actual_end_date || null,
  };
  if (nextStatus === prevStatus) return dates;
  if (nextStatus === 'ongoing' || nextStatus === 'on_hold') {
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
