import { describe, expect, it } from 'vitest';
import { isIssueVisible, issueUpdateDenial } from '../lib/issueAccess.js';
import { parseSubmittedAt } from '../lib/issueSla.js';
import { issueStatusOptions } from '../lib/issueWorkflow.js';
import { resolveHelpdeskSlaPolicy, slaAlertFor, slaHoursForClassification, slaState, validateHelpdeskSlaPayload } from '../lib/sla.js';
import { leadersForIssue, pickHelpdeskLeaders } from '../lib/helpdeskLeaders.js';
import { buildIssueTimeline, issueChangeEvents } from '../lib/issueActivity.js';
import { HELPDESK_REPORT_HEADER, helpdeskReportRows, slaSummary } from '../lib/slaReport.js';

const people = [{ id: 5, user_id: 2, name: 'Aina' }, { id: 6, user_id: 3, name: 'Nurul' }];
const staff = { id: 2, role: 'user' };
const other = { id: 3, role: 'user' };
const leader = { id: 1, role: 'pmo' };
const issue = { id: 9, status: 'in_progress', assignee_person_id: 5, reporter_user_id: 1, project_id: 4 };

describe('helpdesk access', () => {
  it('limits visibility to the assignee, reporter, and project team', () => {
    expect(isIssueVisible(staff, issue, { personId: 5, visibleProjects: new Set() })).toBe(true);
    expect(isIssueVisible(other, issue, { personId: 6, visibleProjects: new Set() })).toBe(false);
    expect(isIssueVisible(other, issue, { personId: 6, visibleProjects: new Set([4]) })).toBe(true);
    expect(isIssueVisible({ id: 8, role: 'hr' }, issue)).toBe(false);
    expect(isIssueVisible({ id: 4, role: 'analyst' }, issue, { personId: 9, visibleProjects: new Set() })).toBe(true);
  });

  it('limits what an assignee can change', () => {
    expect(issueUpdateDenial(leader, issue, { title: 'x' }, people)).toBeNull();
    expect(issueUpdateDenial(other, issue, { status: 'open' }, people)).toMatch(/assignee/);
    expect(issueUpdateDenial(other, issue, { category: 'change_request' }, people)).toBeNull();
    expect(issueUpdateDenial(staff, issue, { status: 'waiting_agency' }, people)).toBeNull();
    expect(issueUpdateDenial(staff, issue, { title: 'x' }, people)).toMatch(/leader/);
    expect(issueUpdateDenial(staff, { ...issue, status: 'resolved' }, { status: 'open' }, people)).toMatch(/leader/);
    expect(issueUpdateDenial({ id: 4, role: 'analyst' }, issue, { title: 'x', assignee_person_id: 6 }, people)).toBeNull();
    expect(issueUpdateDenial({ id: 7, role: 'delivery_team' }, issue, { title: 'x' }, people)).toMatch(/assignee/);
    expect(issueStatusOptions(issue, false)).not.toContain('closed');
    expect(issueStatusOptions(issue, true)).toContain('closed');
  });
});

describe('helpdesk SLA settings', () => {
  it('applies the change request policy', () => {
    const cr = { category: 'change_request', severity: 'high', priority: 'high' };
    const custom = resolveHelpdeskSlaPolicy({ helpdesk_sla: { change_request: { mode: 'custom', hours: 90 } } });
    const exempt = resolveHelpdeskSlaPolicy({ helpdesk_sla: { change_request: { mode: 'exempt' } } });
    expect(slaHoursForClassification(cr)).toBe(48);
    expect(slaHoursForClassification(cr, custom)).toBe(90);
    const state = slaState({ ...cr, status: 'open', submitted_at: '2026-12-21T00:00:00.000Z' }, Date.now(), exempt);
    expect(state.sla_exempt).toBe(true);
    expect(state.sla_due_at).toBeNull();
  });

  it('uses the current policy for open tickets', () => {
    const policy = resolveHelpdeskSlaPolicy({ helpdesk_sla: { default_hours: 10, holidays: [] } });
    const state = slaState({
      status: 'open', submitted_at: '2026-12-21T00:00:00.000Z', sla_clock: 'working_v1', sla_hours: 48,
      sla_due_at: '2027-01-01T00:00:00.000Z',
    }, Date.parse('2026-12-21T01:00:00.000Z'), policy);
    expect(state.sla_hours).toBe(10);
  });

  it('rejects invalid settings', () => {
    expect(validateHelpdeskSlaPayload({ by_priority: { high: 0 } }).ok).toBe(false);
    expect(validateHelpdeskSlaPayload({ holidays: ['2027-02-30'] }).ok).toBe(false);
    expect(validateHelpdeskSlaPayload({ holidays: ['2028-01-01'] }).policy.holidays).toEqual(['2028-01-01']);
  });

  it('starts the clock when the client sent the ticket', () => {
    const now = Date.parse('2026-12-22T02:00:00.000Z');
    expect(parseSubmittedAt('', now)).toEqual({ value: null });
    expect(parseSubmittedAt('2026-12-21T08:00:00+08:00', now).value).toBe('2026-12-21T00:00:00.000Z');
    expect(parseSubmittedAt('2026-12-23T00:00:00.000Z', now).error).toMatch(/future/);
    expect(parseSubmittedAt('0226-12-21T00:00:00.000Z', now).error).toMatch(/year/);
    expect(parseSubmittedAt('soon', now).error).toMatch(/valid/);
  });

  it('raises each alert once and ignores old breaches', () => {
    const policy = resolveHelpdeskSlaPolicy({});
    const base = { sla_due_at: 'x', sla_hours: 48, sla_breached: false, sla_remaining_minutes: 300, sla_overdue_minutes: 0 };
    expect(slaAlertFor({ status: 'open' }, base, policy)).toBe('warning');
    expect(slaAlertFor({ status: 'open', sla_alert_state: 'warning' }, base, policy)).toBeNull();
    expect(slaAlertFor({ status: 'open' }, { ...base, sla_breached: true, sla_overdue_minutes: 60 }, policy)).toBe('breached');
    expect(slaAlertFor({ status: 'open' }, { ...base, sla_breached: true, sla_overdue_minutes: 5000 }, policy)).toBeNull();
  });
});

describe('helpdesk leaders, history, and reports', () => {
  const users = [{ id: 1, role: 'admin' }, { id: 2, role: 'pmo' }, { id: 3, role: 'pmo' }, { id: 4, role: 'user' }];

  it('narrows leader notifications', () => {
    expect(pickHelpdeskLeaders(users, {}).map((u) => u.id)).toEqual([2, 3]);
    expect(pickHelpdeskLeaders(users, { leader_user_ids: [1] }).map((u) => u.id)).toEqual([1]);
    expect(leadersForIssue(users, {}, { activity_log: [{ type: 'assign', user_id: 3 }] }).map((u) => u.id)).toEqual([3]);
  });

  it('builds a timeline with changes and classification reviews', () => {
    const events = issueChangeEvents({ id: 1, name: 'Lead' }, issue, { assignee_person_id: 6, status: 'open' }, people);
    expect(events.map((e) => e.type)).toEqual(['status', 'assign']);
    const timeline = buildIssueTimeline({
      created_at: '2026-01-01T00:00:00.000Z',
      activity_log: events,
      classification_log: [{ at: '2026-01-02T00:00:00.000Z', from_severity: 'low', to_severity: 'high', reason: 'Impact' }],
    }, { people });
    expect(timeline.at(-1).type).toBe('created');
    expect(timeline.find((t) => t.type === 'classification').body).toBe('Impact');
  });

  it('exports SLA columns', () => {
    const rows = [{ status: 'closed', sla_due_at: 'x' }, { status: 'open', sla_due_at: 'x', sla_breached: true }];
    expect(slaSummary(rows).compliance).toBe(50);
    expect(helpdeskReportRows(rows)[0]).toHaveLength(HELPDESK_REPORT_HEADER.length);
  });
});
