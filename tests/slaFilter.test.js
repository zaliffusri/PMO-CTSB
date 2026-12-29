import { describe, expect, it } from 'vitest';
import { filterBySla, slaBucket, sortBySla } from '../lib/slaFilter.js';

const row = (id, hours, extra = {}) => ({
  id,
  status: 'open',
  sla_due_at: '2026-12-30T00:00:00Z',
  sla_remaining_minutes: Math.max(0, hours * 60),
  sla_overdue_minutes: Math.max(0, -hours * 60),
  sla_breached: hours < 0,
  ...extra,
});

describe('sla filter', () => {
  const list = [row(1, 40), row(2, -2), row(3, 6), row(4, 16), row(5, -10), row(6, 0, { status: 'closed' })];

  it('groups tickets by time left', () => {
    expect(list.map(slaBucket)).toEqual(['ok', 'breached', 'urgent', 'soon', 'breached', null]);
    expect(filterBySla(list, 'urgent').map((r) => r.id)).toEqual([3]);
    expect(filterBySla(list, 'all')).toBe(list);
  });

  it('sorts by time left and keeps closed tickets last', () => {
    expect(sortBySla(list, 'sla_asc').map((r) => r.id)).toEqual([5, 2, 3, 4, 1, 6]);
    expect(sortBySla(list, 'sla_desc').map((r) => r.id)).toEqual([1, 4, 3, 2, 5, 6]);
  });
});
