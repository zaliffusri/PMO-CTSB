import { describe, it, expect } from 'vitest';
import { resolveMyPerson, taskDueMeta, sortWorkItems, selectMyBacklogs } from '../lib/myWorkUtils.js';

describe('myWorkUtils', () => {
  const people = [{ id: 5, name: 'Ahmad Rizal', email: 'ahmad@company.com' }];

  it('resolves person by email', () => {
    const p = resolveMyPerson(people, { name: 'X', email: 'ahmad@company.com' });
    expect(p?.id).toBe(5);
  });

  it('detects overdue tasks', () => {
    const meta = taskDueMeta({
      status: 'ongoing',
      planned_end_date: '2020-01-01',
    });
    expect(meta.tone).toBe('danger');
  });

  it('hides backlog items already shown as my tasks', () => {
    const mine = { status: 'in_progress', assignee_person_id: 5 };
    const { items, coveredIds } = selectMyBacklogs([
      { id: 1, ...mine, task_id: 10 },
      { id: 2, ...mine },
      { id: 3, ...mine, task_id: 99 },
    ], [{ id: 10 }], people[0], { name: 'Ahmad Rizal' });
    expect(items.map((b) => b.id)).toEqual([2, 3]);
    expect([...coveredIds]).toEqual([1, 2, 3]);
  });

  it('sorts by urgency score', () => {
    const sorted = sortWorkItems([
      { id: 'a', urgencyScore: 10 },
      { id: 'b', urgencyScore: 90 },
    ], 'urgency');
    expect(sorted[0].id).toBe('b');
  });
});
