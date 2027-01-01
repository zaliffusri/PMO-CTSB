import { describe, it, expect } from 'vitest';
import {
  isIssueEligibleForBacklogPromote,
  isChangeRequestIssue,
  defaultIssuePromoteDestination,
  resolveIssuePromoteDestination,
  nextSupportLevel,
  helpdeskStageForIssue,
  supportLevelLabel,
  linkedIssueStatusOptions,
  issueStatusForBacklogChange,
} from '../lib/issueWorkflow.js';
import { canUserPromoteIssueToBacklog } from '../lib/permissions.js';

describe('issueWorkflow support levels', () => {
  it('escalates only from L1 to L2', () => {
    expect(nextSupportLevel('L1')).toBe('L2');
    expect(nextSupportLevel('L2')).toBeNull();
    expect(nextSupportLevel('L3')).toBeNull();
  });

  it('labels legacy L3 as Promoted', () => {
    expect(supportLevelLabel('L3')).toBe('Promoted');
  });

  it('maps backlog-linked issues to the promoted stage', () => {
    expect(helpdeskStageForIssue({ support_level: 'L2', backlog_ref: 'ABB-1' }).code).toBe('backlog');
    expect(helpdeskStageForIssue({ support_level: 'L3' }).label).toBe('Promoted');
    expect(helpdeskStageForIssue({ support_level: 'L1' }).code).toBe('L1');
  });
});

describe('issueWorkflow backlog eligibility', () => {
  it('allows every open ticket', () => {
    for (const category of ['defect', 'change_request', 'data', 'support', 'access', 'infrastructure', 'other']) {
      expect(isIssueEligibleForBacklogPromote({ status: 'open', category })).toBe(true);
    }
    expect(isIssueEligibleForBacklogPromote({ status: 'waiting_agency', category: 'data' })).toBe(true);
  });

  it('sends change requests to a task and every other category to the backlog', () => {
    expect(defaultIssuePromoteDestination({ category: 'change_request' })).toBe('task');
    expect(defaultIssuePromoteDestination({ category: 'defect' })).toBe('backlog');
    expect(defaultIssuePromoteDestination({ category: 'access' })).toBe('backlog');
  });

  it('lets only admin override the category destination', () => {
    expect(resolveIssuePromoteDestination({ category: 'defect' }, 'task', false).error).toMatch(/Only admin/);
    expect(resolveIssuePromoteDestination({ category: 'change_request' }, 'backlog', false).error).toMatch(/Only admin/);
    expect(resolveIssuePromoteDestination({ category: 'defect' }, 'task', true)).toEqual({ destination: 'task', error: null });
    expect(resolveIssuePromoteDestination({ category: 'change_request' }, 'backlog', true)).toEqual({ destination: 'backlog', error: null });
    expect(resolveIssuePromoteDestination({ category: 'defect' }, undefined, false)).toEqual({ destination: 'backlog', error: null });
  });

  it('recognises change requests by category, or by incident type when the category is Other', () => {
    expect(isChangeRequestIssue({ category: 'change_request' })).toBe(true);
    expect(isChangeRequestIssue({ category: 'other', incident_type: 'change_request' })).toBe(true);
    expect(isChangeRequestIssue({ category: 'support', incident_type: 'change_request' })).toBe(false);
    expect(isChangeRequestIssue({ category: 'defect' })).toBe(false);
    expect(isChangeRequestIssue({ category: 'other', incident_type: 'issue' })).toBe(false);
  });

  it('rejects resolved or closed issues', () => {
    expect(isIssueEligibleForBacklogPromote({ status: 'resolved', category: 'defect' })).toBe(false);
    expect(isIssueEligibleForBacklogPromote({ status: 'closed', category: 'defect' })).toBe(false);
  });
});

describe('linked backlog progress', () => {
  it('resolves the ticket when backlog work is done and reopens it for rework', () => {
    expect(issueStatusForBacklogChange('in_progress', 'fixed')).toBe('resolved');
    expect(issueStatusForBacklogChange('open', 'closed')).toBe('resolved');
    expect(issueStatusForBacklogChange('resolved', 'closed')).toBeNull();
    expect(issueStatusForBacklogChange('resolved', 'in_progress')).toBe('in_progress');
    expect(issueStatusForBacklogChange('closed', 'in_progress')).toBeNull();
    expect(issueStatusForBacklogChange('in_progress', 'in_progress')).toBeNull();
  });

  it('only lets the leader close or reopen a finished linked ticket', () => {
    expect(linkedIssueStatusOptions({ status: 'in_progress' }, 'in_progress', true)).toEqual(['in_progress']);
    expect(linkedIssueStatusOptions({ status: 'resolved' }, 'fixed', true)).toEqual(['resolved', 'closed', 'in_progress']);
    expect(linkedIssueStatusOptions({ status: 'closed' }, 'closed', true)).toEqual(['closed', 'in_progress']);
    expect(linkedIssueStatusOptions({ status: 'resolved' }, 'fixed', false)).toEqual(['resolved']);
  });
});

describe('canUserPromoteIssueToBacklog', () => {
  const people = [{ id: 1, email: 'dev@company.com', name: 'Dev User', user_id: 2 }];
  const issue = { status: 'open', support_level: 'L1', reporter_user_id: 99, assignee_person_id: 1 };

  it('allows the helpdesk leader', () => {
    expect(canUserPromoteIssueToBacklog({ id: 1, role: 'pmo' }, issue, people)).toBe(true);
  });

  it('allows a user at L1 or L2, even when they are not the assignee', () => {
    const dev = { id: 2, role: 'user', email: 'dev@company.com' };
    expect(canUserPromoteIssueToBacklog(dev, issue, people)).toBe(true);
    expect(canUserPromoteIssueToBacklog(dev, { ...issue, support_level: 'L2' }, people)).toBe(true);
    expect(canUserPromoteIssueToBacklog({ id: 99, role: 'user' }, issue, people)).toBe(true);
  });

  it('denies HR and finance', () => {
    expect(canUserPromoteIssueToBacklog({ id: 8, role: 'hr' }, issue, people)).toBe(false);
    expect(canUserPromoteIssueToBacklog({ id: 9, role: 'finance' }, issue, people)).toBe(false);
    expect(canUserPromoteIssueToBacklog({ id: 10, role: 'delivery_team' }, issue, people)).toBe(false);
    expect(canUserPromoteIssueToBacklog({ id: 11, role: 'analyst' }, issue, people)).toBe(true);
  });
});
