import { describe, expect, it } from 'vitest';
import { isChangeRequestBacklogType, normalizeBacklogType, OPEN_BACKLOG_STATUSES } from '../lib/backlogConstants.js';

const OPEN_ISSUE_STATUSES = new Set(['open', 'in_progress', 'waiting_agency']);

function helpdeskStatsFrom(issues, backlogs) {
  return {
    open: issues.filter((i) => OPEN_ISSUE_STATUSES.has(i.status)).length,
    openCr: backlogs.filter((b) => isChangeRequestBacklogType(b.item_type) && OPEN_BACKLOG_STATUSES.has(b.status)).length,
    openBugs: backlogs.filter((b) => normalizeBacklogType(b.item_type) === 'defect' && OPEN_BACKLOG_STATUSES.has(b.status)).length,
    recurring: backlogs.filter((b) => b.item_type === 'recurring' || b.source === 'recurring').length,
  };
}

describe('dashboard home helpdesk stats', () => {
  it('counts open issues and backlog slices without full ticket payloads', () => {
    const stats = helpdeskStatsFrom(
      [
        { id: 1, status: 'open' },
        { id: 2, status: 'resolved' },
        { id: 3, status: 'waiting_agency' },
      ],
      [
        { id: 10, item_type: 'cr', status: 'open' },
        { id: 11, item_type: 'bug', status: 'in_progress' },
        { id: 12, item_type: 'inquiry', status: 'closed', source: 'recurring' },
      ],
    );
    expect(stats).toEqual({ open: 2, openCr: 1, openBugs: 1, recurring: 1 });
  });
});
