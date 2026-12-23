import { describe, expect, it } from 'vitest';
import {
  calendarNotifyScope,
  newlyAddedGuestEmails,
  newlyAddedIds,
} from '../lib/calendarNotifyScope.js';

describe('calendar edit notify scope', () => {
  it('defaults to all recipients and accepts only newly added', () => {
    expect(calendarNotifyScope(undefined)).toBe('all');
    expect(calendarNotifyScope('all')).toBe('all');
    expect(calendarNotifyScope('NEW')).toBe('new');
    expect(calendarNotifyScope('everyone')).toBe('all');
  });

  it('returns only person ids that were not already on the activity', () => {
    expect(newlyAddedIds([1, 2], [1, 2, 5])).toEqual([5]);
    expect(newlyAddedIds(['3'], [3, '4', 4])).toEqual([4]);
    expect(newlyAddedIds([1, 2], [1, 2])).toEqual([]);
  });

  it('returns only guest emails added during the edit', () => {
    expect(newlyAddedGuestEmails(
      ['DBKL PIC, old@example.com'],
      'DBKL PIC, old@example.com, New.Guest@Example.com',
    )).toEqual(['new.guest@example.com']);
    expect(newlyAddedGuestEmails(
      ['kept@example.com', 'kept@example.com'],
      'kept@example.com',
    )).toEqual([]);
  });
});
