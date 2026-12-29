import { normalizeHolidayList } from './malaysiaHolidays.js';

export const HELPDESK_TZ_OFFSET_MIN = 8 * 60;
export const WORK_START_MIN = 8 * 60;
export const WORK_END_MIN = 17 * 60;
export const WORK_DAY_MINUTES = WORK_END_MIN - WORK_START_MIN;

function pad(n) {
  return String(n).padStart(2, '0');
}

export function toMytParts(value) {
  const ms = new Date(value).getTime();
  if (!Number.isFinite(ms)) return null;
  const shifted = new Date(ms + HELPDESK_TZ_OFFSET_MIN * 60000);
  return {
    ms,
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    dow: shifted.getUTCDay(),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes() + shifted.getUTCSeconds() / 60,
    dateKey: `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`,
  };
}

export function mytWallTimeToUtcMs(year, month, day, minutes) {
  const utcGuess = Date.UTC(year, month - 1, day, 0, 0, 0) - HELPDESK_TZ_OFFSET_MIN * 60000;
  return utcGuess + minutes * 60000;
}

const holidayCache = new WeakMap();

function holidaySet(holidays) {
  if (!Array.isArray(holidays)) return new Set(normalizeHolidayList(holidays));
  let set = holidayCache.get(holidays);
  if (!set) {
    set = new Set(normalizeHolidayList(holidays));
    holidayCache.set(holidays, set);
  }
  return set;
}

export function isWorkingDay(parts, holidays) {
  if (!parts) return false;
  if (parts.dow === 0 || parts.dow === 6) return false;
  return !holidaySet(holidays).has(parts.dateKey);
}

function nextCalendarDay(parts) {
  const noon = mytWallTimeToUtcMs(parts.year, parts.month, parts.day, 12 * 60);
  return toMytParts(noon + 24 * 3600000);
}

function workingWindow(parts) {
  return {
    startMs: mytWallTimeToUtcMs(parts.year, parts.month, parts.day, WORK_START_MIN),
    endMs: mytWallTimeToUtcMs(parts.year, parts.month, parts.day, WORK_END_MIN),
  };
}

/** Move a timestamp forward to the next instant that counts as working time. */
export function alignToWorkingTime(value, holidays) {
  let parts = toMytParts(value);
  if (!parts) return null;
  for (let i = 0; i < 400; i += 1) {
    if (isWorkingDay(parts, holidays)) {
      const win = workingWindow(parts);
      if (parts.ms < win.startMs) return win.startMs;
      if (parts.ms < win.endMs) return parts.ms;
    }
    parts = nextCalendarDay(parts);
    parts = toMytParts(mytWallTimeToUtcMs(parts.year, parts.month, parts.day, WORK_START_MIN));
  }
  return null;
}

export function addWorkingMinutes(start, minutes, holidays) {
  let remaining = Math.max(0, Number(minutes) || 0);
  let cursor = alignToWorkingTime(start, holidays);
  if (cursor == null) return null;
  if (remaining === 0) return new Date(cursor).toISOString();

  for (let i = 0; i < 800 && remaining > 0; i += 1) {
    const parts = toMytParts(cursor);
    const win = workingWindow(parts);
    const available = Math.max(0, (win.endMs - cursor) / 60000);
    if (available <= 0) {
      cursor = alignToWorkingTime(win.endMs, holidays);
      continue;
    }
    if (remaining <= available) {
      return new Date(cursor + remaining * 60000).toISOString();
    }
    remaining -= available;
    cursor = alignToWorkingTime(win.endMs, holidays);
  }
  return new Date(cursor).toISOString();
}

export function addWorkingHours(start, hours, holidays) {
  return addWorkingMinutes(start, Number(hours) * 60, holidays);
}

export function workingMinutesBetween(start, end, holidays) {
  const from = new Date(start).getTime();
  const to = new Date(end).getTime();
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return 0;

  let cursor = alignToWorkingTime(from, holidays);
  if (cursor == null || cursor >= to) return 0;
  let total = 0;

  for (let i = 0; i < 800 && cursor < to; i += 1) {
    const parts = toMytParts(cursor);
    if (!isWorkingDay(parts, holidays)) {
      cursor = alignToWorkingTime(cursor, holidays);
      if (cursor == null) break;
      continue;
    }
    const win = workingWindow(parts);
    const sliceEnd = Math.min(win.endMs, to);
    if (sliceEnd > cursor) total += (sliceEnd - cursor) / 60000;
    if (to <= win.endMs) break;
    cursor = alignToWorkingTime(win.endMs, holidays);
    if (cursor == null) break;
  }
  return Math.max(0, total);
}

export function formatWorkingDuration(minutes) {
  const mins = Math.max(0, Math.round(Number(minutes) || 0));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h <= 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}
