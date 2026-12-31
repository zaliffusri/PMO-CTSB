import { describe, expect, it } from 'vitest';
import {
  activityIncludesPerson,
  defaultCalendarPersonFilter,
} from '../lib/calendarPersonFilter.js';

const user = { id: 9, role: 'user' };
const people = [
  { id: 3, name: 'Ahmad', user_id: 9 },
  { id: 4, name: 'Siti', user_id: 10 },
];

describe('calendar person filter', () => {
  it('defaults to the logged-in roster person', () => {
    expect(defaultCalendarPersonFilter(user, people)).toBe('3');
  });

  it('falls back to all people when the login is not linked', () => {
    expect(defaultCalendarPersonFilter({ id: 99 }, people)).toBe('');
  });

  it('matches roster email when user_id is empty', () => {
    expect(defaultCalendarPersonFilter({ id: 99, email: 'Siti@example.com' }, [
      { id: 4, name: 'Siti', email: 'siti@example.com', user_id: null },
    ])).toBe('4');
  });

  it('matches grouped person_ids and legacy user ids', () => {
    expect(activityIncludesPerson({ person_ids: [3, 4] }, 3, people)).toBe(true);
    expect(activityIncludesPerson({ person_id: 4 }, 3, people)).toBe(false);
    expect(activityIncludesPerson({ person_ids: [9] }, 3, people)).toBe(true);
  });
});
