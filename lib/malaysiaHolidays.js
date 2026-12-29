/**
 * Starting federal holiday list for SLA clocks.
 * Weekend dates stay in the list; working-hours logic already skips Sat/Sun.
 * State holidays can be added later in settings.helpdesk_holidays.
 */
export const DEFAULT_HELPDESK_HOLIDAYS = [
  '2026-01-01',
  '2026-02-17',
  '2026-02-18',
  '2026-03-21',
  '2026-03-22',
  '2026-05-01',
  '2026-05-27',
  '2026-05-28',
  '2026-05-31',
  '2026-06-01',
  '2026-06-17',
  '2026-08-25',
  '2026-08-31',
  '2026-09-16',
  '2026-11-08',
  '2026-12-25',
  '2027-01-01',
  '2027-02-06',
  '2027-02-07',
  '2027-03-10',
  '2027-03-11',
  '2027-05-01',
  '2027-05-17',
  '2027-05-18',
  '2027-05-20',
  '2027-06-06',
  '2027-06-07',
  '2027-08-15',
  '2027-08-31',
  '2027-09-16',
  '2027-10-28',
  '2027-12-25',
];

export const DEFAULT_HOLIDAY_NAMES = {
  '2026-01-01': "New Year's Day",
  '2026-02-17': 'Chinese New Year',
  '2026-02-18': 'Chinese New Year (day 2)',
  '2026-03-21': 'Hari Raya Aidilfitri',
  '2026-03-22': 'Hari Raya Aidilfitri (day 2)',
  '2026-05-01': 'Labour Day',
  '2026-05-27': 'Hari Raya Haji',
  '2026-05-28': 'Hari Raya Haji (day 2)',
  '2026-05-31': 'Wesak Day',
  '2026-06-01': "Agong's Birthday",
  '2026-06-17': 'Awal Muharram',
  '2026-08-25': "Prophet Muhammad's Birthday",
  '2026-08-31': 'Merdeka Day',
  '2026-09-16': 'Malaysia Day',
  '2026-11-08': 'Deepavali',
  '2026-12-25': 'Christmas Day',
  '2027-01-01': "New Year's Day",
  '2027-02-06': 'Chinese New Year',
  '2027-02-07': 'Chinese New Year (day 2)',
  '2027-03-10': 'Hari Raya Aidilfitri',
  '2027-03-11': 'Hari Raya Aidilfitri (day 2)',
  '2027-05-01': 'Labour Day',
  '2027-05-17': 'Hari Raya Haji',
  '2027-05-18': 'Hari Raya Haji (day 2)',
  '2027-05-20': 'Wesak Day',
  '2027-06-06': 'Awal Muharram',
  '2027-06-07': "Agong's Birthday",
  '2027-08-15': "Prophet Muhammad's Birthday",
  '2027-08-31': 'Merdeka Day',
  '2027-09-16': 'Malaysia Day',
  '2027-10-28': 'Deepavali',
  '2027-12-25': 'Christmas Day',
};

/** Holidays that fall on the same calendar date every year. */
export const FIXED_DATE_HOLIDAYS = [
  ['01-01', "New Year's Day"],
  ['05-01', 'Labour Day'],
  ['08-31', 'Merdeka Day'],
  ['09-16', 'Malaysia Day'],
  ['12-25', 'Christmas Day'],
];

export function isValidHolidayDate(value) {
  const d = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const parsed = new Date(`${d}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === d;
}

export function normalizeHolidayList(list) {
  const src = Array.isArray(list) ? list : DEFAULT_HELPDESK_HOLIDAYS;
  return [...new Set(src.map((d) => String(d || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
}

export function normalizeHolidayDetails(holidays, details = {}) {
  const out = {};
  for (const date of holidays) {
    const row = details?.[date] || {};
    out[date] = {
      name: String(row.name ?? DEFAULT_HOLIDAY_NAMES[date] ?? '').trim().slice(0, 80) || 'Public holiday',
      scope: row.scope === 'state' ? 'state' : 'national',
    };
  }
  return out;
}
