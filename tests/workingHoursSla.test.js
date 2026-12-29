import { describe, expect, it } from 'vitest';
import {
  addWorkingHours,
  workingMinutesBetween,
} from '../lib/workingHours.js';
import { slaHoursForClassification, slaState } from '../lib/sla.js';

const HOLIDAYS = ['2026-12-25'];
const POLICY = { default_hours: 48, by_severity: {}, by_priority: {}, holidays: [] };

describe('working hours SLA', () => {
  it('counts only weekday office hours and skips holidays', () => {
    // Thursday 24 Dec 2026 16:00 MYT = 08:00 UTC; +2h crosses 17:00, Friday holiday, weekend, then Monday 09:00 MYT.
    expect(addWorkingHours('2026-12-24T08:00:00.000Z', 2, HOLIDAYS)).toBe('2026-12-28T01:00:00.000Z');
    // Thursday 16:30 MYT + 2h would land Friday 09:30, but 25 Dec is a holiday, so Monday 09:30 MYT.
    expect(addWorkingHours('2026-12-24T08:30:00.000Z', 2, HOLIDAYS)).toBe('2026-12-28T01:30:00.000Z');
    expect(workingMinutesBetween('2026-12-24T08:30:00.000Z', '2026-12-28T01:30:00.000Z', HOLIDAYS)).toBe(120);
  });

  it('uses 48 working hours and stops the clock at Selesai', () => {
    expect(slaHoursForClassification({ severity: 'critical', priority: 'low' })).toBe(48);
    const resolved = slaState({
      status: 'resolved',
      submitted_at: '2026-12-21T00:00:00.000Z',
      resolved_at: '2026-12-21T03:00:00.000Z',
      priority: 'medium',
    }, Date.parse('2027-01-30T03:00:00.000Z'), POLICY);
    expect(resolved.sla_breached).toBe(false);
    expect(resolved.sla_paused).toBe(true);
    expect(resolved.sla_label).toBe('Selesai · 3h used');

    const closed = slaState({
      status: 'closed',
      submitted_at: '2026-12-21T00:00:00.000Z',
      closed_at: '2026-12-21T03:00:00.000Z',
      severity: 'medium',
      priority: 'medium',
      sla_clock: 'working_v1',
      sla_hours: 48,
      sla_due_at: addWorkingHours('2026-12-21T00:00:00.000Z', 48, []),
    }, Date.parse('2026-12-28T00:00:00.000Z'), POLICY);
    expect(closed.sla_label).toMatch(/Closed/);
    expect(closed.sla_breached).toBe(false);
  });
});
