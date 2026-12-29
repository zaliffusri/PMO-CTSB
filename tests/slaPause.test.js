import { describe, expect, it } from 'vitest';
import { applyIssueClockPatch, contributionSummary, stampIssueSla } from '../lib/issueSla.js';
import { slaState } from '../lib/sla.js';
import { slaBucket } from '../lib/slaFilter.js';

const policy = { default_hours: 10, by_priority: {}, holidays: [] };
// Working day 08:00–17:00 MYT is 00:00–09:00 UTC. 21 Dec 2026 is a Monday.
const at = (day, hour) => `2026-12-${day}T${String(hour).padStart(2, '0')}:00:00.000Z`;
const ms = (day, hour) => Date.parse(at(day, hour));
const move = (issue, status, time) => ({ ...applyIssueClockPatch(issue, { status }, time), updated_at: time });
const base = {
  status: 'in_progress', priority: 'medium', assignee_person_id: 5,
  submitted_at: at(21, 0), created_at: at(21, 0), updated_at: at(21, 0),
};

describe('SLA pause', () => {
  it('stops during Menunggu and continues afterwards', () => {
    const waiting = move(base, 'waiting_agency', at(21, 4));
    const paused = slaState(waiting, ms(23, 4), policy);
    expect(paused.sla_label).toBe('Paused · 6h left');
    expect(paused.sla_breached).toBe(false);
    expect(slaBucket({ ...waiting, ...paused })).toBe('paused');

    const resumed = move(waiting, 'in_progress', at(23, 4));
    const later = slaState(resumed, ms(23, 6), policy);
    expect(later.sla_label).toBe('4h left');
    expect(later.sla_used_minutes).toBe(6 * 60);
    expect(later.sla_due_at).toBe(at(24, 1));
    expect(contributionSummary(resumed, new Map(), { policy }, ms(23, 6))).toMatchObject({
      sla_waiting_label: '18h',
      sla_contributors: [{ person_id: 5, working_minutes: 360 }],
    });
  });

  it('does not clear a breach when a late ticket is moved to Menunggu', () => {
    const late = move(base, 'waiting_agency', at(22, 4));
    const state = slaState(late, ms(28, 4), policy);
    expect(state.sla_breached).toBe(true);
    expect(state.sla_overdue_minutes).toBe(3 * 60);
    expect(slaState(move(late, 'in_progress', at(28, 4)), ms(28, 5), policy).sla_overdue_minutes).toBe(4 * 60);
  });

  it('keeps the result when Selesai becomes Ditutup, and continues after a reopen', () => {
    const resolved = move(base, 'resolved', at(21, 5));
    const closed = move(resolved, 'closed', at(29, 5));
    const stamped = stampIssueSla(closed, { helpdesk_sla: { default_hours: 10, holidays: [] } });
    const state = slaState(stamped, ms(31, 5), policy);
    expect(state.sla_label).toBe('Closed · 5h used');
    expect(state.sla_closed_breached).toBe(false);

    const reopened = move(closed, 'in_progress', at(30, 0));
    expect(slaState(reopened, ms(30, 2), policy).sla_label).toBe('3h left');
  });

  it('fills in tickets already in Menunggu or closed before pauses were recorded', () => {
    const old = { ...base, status: 'waiting_agency', updated_at: at(23, 0), activity_log: [{ type: 'status', at: at(21, 2) }] };
    expect(slaState(old, ms(24, 0), policy).sla_label).toBe('Paused · 8h left');
    expect(applyIssueClockPatch(old, { status: 'in_progress' }, at(24, 0)).sla_pause_log)
      .toEqual([{ status: 'waiting_agency', started_at: at(21, 2), ended_at: at(24, 0) }]);
    const oldClosed = { ...base, status: 'closed', closed_at: at(21, 3) };
    expect(applyIssueClockPatch(oldClosed, { status: 'in_progress' }, at(24, 0)).sla_pause_log[0].started_at).toBe(at(21, 3));
  });

  it('ends a pause when the status was changed outside the clock', () => {
    const waiting = move(base, 'waiting_agency', at(21, 4));
    const outside = { ...waiting, status: 'in_progress', updated_at: at(22, 4) };
    expect(slaState(outside, ms(22, 5), policy).sla_label).toBe('5h left');
  });
});
