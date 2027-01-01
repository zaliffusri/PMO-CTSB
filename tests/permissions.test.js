import { describe, it, expect } from 'vitest';
import {
  canCreateProject,
  canViewFinance,
  canAssignIssues,
  canEditHelpdeskTicket,
  canChooseWorkDestination,
  canHandleHelpdeskTicket,
  helpdeskAssigneeOptions,
  canUserEscalateIssue,
  canUserResolveIssue,
  canUserPromoteBacklogToTask,
  canUserReturnBacklogFromTask,
} from '../lib/permissions.js';

describe('permissions', () => {
  it('allows admin and pmo to create projects', () => {
    expect(canCreateProject({ role: 'admin' })).toBe(true);
    expect(canCreateProject({ role: 'pmo' })).toBe(true);
    expect(canCreateProject({ role: 'user' })).toBe(false);
  });

  it('allows finance to view finance', () => {
    expect(canViewFinance({ role: 'finance' })).toBe(true);
    expect(canViewFinance({ role: 'user' })).toBe(false);
  });

  it('allows pmo to assign issues', () => {
    expect(canAssignIssues({ role: 'pmo' })).toBe(true);
    expect(canAssignIssues({ role: 'user' })).toBe(false);
    expect(canAssignIssues({ role: 'analyst' })).toBe(false);
  });

  it('lets analyst edit helpdesk tickets without making them the leader', () => {
    expect(canEditHelpdeskTicket({ role: 'analyst' })).toBe(true);
    expect(canEditHelpdeskTicket({ role: 'pmo' })).toBe(true);
    expect(canEditHelpdeskTicket({ role: 'user' })).toBe(false);
    expect(canEditHelpdeskTicket({ role: 'delivery_team' })).toBe(false);
  });

  it('lets user escalate tickets and send them to the project team', () => {
    expect(canHandleHelpdeskTicket({ role: 'user' })).toBe(true);
    expect(canHandleHelpdeskTicket({ role: 'analyst' })).toBe(true);
    expect(canHandleHelpdeskTicket({ role: 'delivery_team' })).toBe(false);
    expect(canUserEscalateIssue({ role: 'user' })).toBe(true);
    expect(canUserEscalateIssue({ role: 'analyst' })).toBe(true);
    expect(canUserEscalateIssue({ role: 'delivery_team' })).toBe(false);
    expect(canUserEscalateIssue({ role: 'hr' })).toBe(false);
    expect(canUserEscalateIssue({ role: 'finance' })).toBe(false);
    expect(canUserResolveIssue({ role: 'user' })).toBe(true);
    expect(canUserResolveIssue({ role: 'analyst' })).toBe(true);
    expect(canUserResolveIssue({ role: 'delivery_team' })).toBe(false);
    expect(canUserResolveIssue({ role: 'pmo' })).toBe(true);
    expect(canUserResolveIssue({ role: 'hr' })).toBe(false);
    expect(canUserResolveIssue({ role: 'finance' })).toBe(false);
  });

  it('lets only admin choose backlog or task', () => {
    expect(canChooseWorkDestination({ role: 'admin' })).toBe(true);
    expect(canChooseWorkDestination({ role: 'pmo' })).toBe(false);
    expect(canUserReturnBacklogFromTask({ role: 'admin' })).toBe(true);
    expect(canUserReturnBacklogFromTask({ role: 'pmo' })).toBe(false);
  });

  it('lets PMO turn a change request into a task, and admin convert any backlog type', () => {
    expect(canUserPromoteBacklogToTask({ role: 'pmo' }, { item_type: 'change_request' })).toBe(true);
    expect(canUserPromoteBacklogToTask({ role: 'pmo' }, { item_type: 'defect' })).toBe(false);
    expect(canUserPromoteBacklogToTask({ role: 'admin' }, { item_type: 'defect' })).toBe(true);
    expect(canUserPromoteBacklogToTask({ role: 'user' }, { item_type: 'change_request' })).toBe(false);
  });

  it('lists only helpdesk-capable people as ticket assignees', () => {
    const people = [
      { id: 1, role: 'pmo' },
      { id: 2, role: 'analyst' },
      { id: 3, role: 'delivery_team' },
      { id: 4, role: 'user' },
    ];
    expect(helpdeskAssigneeOptions(people).map((p) => p.id)).toEqual([1, 2, 4]);
    expect(helpdeskAssigneeOptions(people, 3).map((p) => p.id)).toEqual([1, 2, 3, 4]);
  });
});
