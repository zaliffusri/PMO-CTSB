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

  it('does not treat another roster person id as this login user id', () => {
    const roster = [
      { id: 57, name: 'Zaliff', user_id: 56 },
      { id: 56, name: 'Yuhanis', user_id: null },
    ];
    expect(activityIncludesPerson({ person_ids: [56] }, 57, roster)).toBe(false);
    expect(activityIncludesPerson({ person_ids: [57] }, 57, roster)).toBe(true);
    expect(activityIncludesPerson({ person_ids: [56] }, 56, roster)).toBe(true);
  });

  it('uses activity roster ids when the people list is incomplete', () => {
    const linkedOnly = [{ id: 1, name: 'Ahmad', user_id: 4 }];
    expect(activityIncludesPerson({ person_ids: [4] }, 1, linkedOnly)).toBe(true);
    expect(activityIncludesPerson({ person_ids: [4] }, 1, linkedOnly, new Set([1, 4]))).toBe(false);
  });
});
