import { describe, it, expect } from 'vitest';
import { canContributeToProject, canUpdateTask, taskUpdateDenial } from '../lib/projectAccess.js';
import { computeProjectHealth, projectHealthSignals, todayIso, weightedProgress } from '../lib/pmoMetrics.js';
import { actualDatesForStatus, resolveTaskProgress } from '../lib/taskStatus.js';
import { backlogFieldsFromTask, linkedBacklogStatus, linkedBacklogUpdate } from '../lib/backlogTaskLink.js';
import { orderTaskTree } from '../lib/taskTree.js';
import { isProjectMember, shouldAutoCreateTask } from '../lib/backlogToTask.js';
import { PROJECT_TEMPLATES, scheduleTemplateTasks } from '../lib/projectTemplates.js';
import { PROJECT_CLASSIFICATION_IDS, findProjectManager } from '../lib/projectConstants.js';

describe('project access', () => {
  const pmo = { id: 1, role: 'pmo' };
  const staff = { id: 2, role: 'staff', person_id: 10 };
  const finance = { id: 3, role: 'finance', person_id: 10 };
  const task = { id: 5, assignee_id: 10, task_kind: 'task' };

  it('lets PMO change any field', () => {
    expect(taskUpdateDenial(pmo, task, { name: 'x', assignee_id: 3 })).toBeNull();
  });
  it('limits assignees to status and progress on their own task', () => {
    expect(taskUpdateDenial(staff, task, { status: 'ongoing', progress_percent: 40 })).toBeNull();
    expect(taskUpdateDenial(staff, task, { name: 'x' })).toBeTruthy();
    expect(canUpdateTask(staff, { ...task, assignee_id: 11 })).toBe(false);
  });
  it('keeps finance read-only', () => {
    expect(canUpdateTask(finance, task)).toBe(false);
    expect(canContributeToProject(finance)).toBe(false);
    expect(canContributeToProject(staff)).toBe(true);
  });
});

describe('task status', () => {
  it('reopens a done task', () => {
    expect(resolveTaskProgress({ status: 'done', progress_percent: 100 }, { status: 'ongoing' }))
      .toEqual({ status: 'ongoing', progress_percent: 0 });
    expect(resolveTaskProgress({ status: 'done', progress_percent: 100 }, { progress_percent: 50 }))
      .toEqual({ status: 'ongoing', progress_percent: 0 });
  });
  it('completes at 100% and clears the actual end on reopen', () => {
    expect(resolveTaskProgress({ status: 'ongoing', progress_percent: 0 }, { status: 'done' }))
      .toEqual({ status: 'done', progress_percent: 100 });
    expect(resolveTaskProgress({ status: 'ongoing', progress_percent: 50 }, { progress_percent: 100 }).status).toBe('done');
    expect(actualDatesForStatus({ status: 'done', actual_start_date: '2026-01-01', actual_end_date: '2026-01-05' }, 'ongoing', '2026-02-01'))
      .toEqual({ actual_start_date: '2026-01-01', actual_end_date: null });
  });
  it('syncs the linked backlog', () => {
    expect(linkedBacklogStatus('in_progress', { status: 'done' })).toBe('fixed');
    expect(linkedBacklogStatus('fixed', { status: 'ongoing' })).toBe('in_progress');
    expect(linkedBacklogStatus('closed', { status: 'done' })).toBe('closed');
    expect(backlogFieldsFromTask({ status: 'open' }, { status: 'new', assignee_id: 4, estimated_hours: '8', actual_hours: null }))
      .toEqual({ status: 'in_progress', assignee_person_id: 4, estimated_hours: 8, actual_hours: null });
  });
  it('leaves execution fields to the linked task', () => {
    const backlog = { status: 'in_progress', assignee_person_id: 2 };
    const task = { status: 'ongoing', assignee_id: 2, estimated_hours: 8 };
    const pmo = { isPmo: true };
    expect(linkedBacklogUpdate(backlog, task, { assignee_person_id: 3 }, pmo).error).toBeTruthy();
    expect(linkedBacklogUpdate(backlog, task, { estimated_hours: 9 }, pmo).error).toBeTruthy();
    expect(linkedBacklogUpdate(backlog, task, { status: 'fixed' }, pmo).error).toBeTruthy();
    expect(linkedBacklogUpdate(backlog, task, { status: 'closed' }, pmo).error).toBeTruthy();
    expect(linkedBacklogUpdate(backlog, task, { notes: 'ok' }, pmo)).toEqual({});
    const done = { ...task, status: 'done' };
    expect(linkedBacklogUpdate({ ...backlog, status: 'fixed' }, done, { status: 'closed' }, pmo)).toEqual({ status: 'closed' });
    expect(linkedBacklogUpdate({ ...backlog, status: 'fixed' }, done, { status: 'closed' }, { isPmo: false }).error).toBeTruthy();
    expect(linkedBacklogUpdate({ ...backlog, status: 'closed' }, done, { status: 'open' }, pmo)).toEqual({ status: 'fixed' });
  });
});

describe('project health', () => {
  const project = { id: 1, status: 'active' };
  const task = (o) => ({ project_id: 1, status: 'new', progress_percent: 0, ...o });

  it('uses the Malaysia date', () => {
    expect(todayIso(Date.parse('2026-12-27T17:00:00Z'))).toBe('2026-12-28');
  });
  it('counts completion from Done tasks, weighted by hours', () => {
    expect(weightedProgress([
      task({ estimated_hours: 90, status: 'done', progress_percent: 100 }),
      task({ estimated_hours: 10, status: 'ongoing', progress_percent: 50 }),
    ])).toBe(90);
  });
  it('marks projects without tasks as no plan', () => {
    expect(computeProjectHealth(project, []).health).toBe('no_plan');
  });
  it('includes milestones, risks and SLA breaches', () => {
    const signals = projectHealthSignals({
      milestones: [{ status: 'pending', target_date: '2000-01-01' }],
      raid: [{ kind: 'risk', impact: 'high', status: 'open' }],
      issues: [{ status: 'open', sla_breached: true }],
    });
    const h = computeProjectHealth(project, [task()], signals);
    expect(h.health).toBe('at_risk');
    expect(h.healthReasons).toHaveLength(3);
  });
  it('never flags completed projects', () => {
    const h = computeProjectHealth({ id: 1, status: 'completed' }, [task({ planned_end_date: '2000-01-01' })]);
    expect(h.health).toBe('completed');
  });
});

describe('task tree and templates', () => {
  it('keeps subtasks under their group', () => {
    const rows = orderTaskTree([
      { id: 1, task_kind: 'group' },
      { id: 2, task_kind: 'group' },
      { id: 3, parent_id: 1 },
      { id: 4, parent_id: 2 },
      { id: 5 },
    ]);
    expect(rows.map((r) => r.id)).toEqual([1, 3, 2, 4, 5]);
  });
  it('schedules template tasks inside the project window', () => {
    const rows = scheduleTemplateTasks([['a', 10], ['b', 10]], '2026-01-01', '2026-01-11');
    expect(rows[0].planned_start_date).toBe('2026-01-01');
    expect(rows[1].planned_end_date).toBe('2026-01-11');
  });
  it('uses known classifications', () => {
    for (const t of PROJECT_TEMPLATES) expect(PROJECT_CLASSIFICATION_IDS).toContain(t.classification);
  });
  it('finds the project manager', () => {
    expect(findProjectManager([{ id: 1, role_in_project: 'Developer' }, { id: 2, role_in_project: 'Project Manager' }]).id).toBe(2);
  });
});

describe('helpdesk to task', () => {
  const bug = { id: 1, issue_id: 9, item_type: 'defect', status: 'open' };
  const cr = { ...bug, item_type: 'change_request', approval_status: 'approved' };
  it('keeps every other ticket in the backlog', () => {
    for (const item_type of ['defect', 'data', 'access', 'report_check', 'data_analysis', 'bug_defect']) {
      expect(shouldAutoCreateTask({ ...bug, item_type })).toBe(false);
    }
  });
  it('still treats a leftover cr type as a change request', () => {
    expect(shouldAutoCreateTask({ ...cr, item_type: 'cr' })).toBe(true);
  });
  it('sends change requests to a task', () => {
    expect(shouldAutoCreateTask(cr)).toBe(true);
    expect(shouldAutoCreateTask({ ...cr, approval_status: 'rejected' })).toBe(false);
  });
  it('skips manual, linked and finished items', () => {
    expect(shouldAutoCreateTask({ ...cr, issue_id: null })).toBe(false);
    expect(shouldAutoCreateTask({ ...cr, task_id: 4 })).toBe(false);
    expect(shouldAutoCreateTask({ ...cr, status: 'closed' })).toBe(false);
  });
  it('checks project membership', async () => {
    const store = { listAssignments: async () => [{ project_id: 3, person_id: 7 }] };
    expect(await isProjectMember(store, 3, 7)).toBe(true);
    expect(await isProjectMember(store, 4, 7)).toBe(false);
  });
});
