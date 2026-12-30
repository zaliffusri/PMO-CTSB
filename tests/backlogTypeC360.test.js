import { describe, expect, it } from 'vitest';
import { ISSUE_CATEGORIES } from '../lib/issueConstants.js';
import {
  BACKLOG_TYPES,
  backlogTypeLabel,
  isChangeRequestBacklogType,
  issueCategoryToBacklogType,
  normalizeBacklogType,
} from '../lib/backlogConstants.js';

describe('backlog types follow helpdesk C360', () => {
  it('uses the same six helpdesk categories', () => {
    expect(BACKLOG_TYPES.map((t) => t.id)).toEqual(ISSUE_CATEGORIES.map((c) => c.id));
    expect(BACKLOG_TYPES.map((t) => t.label)).toEqual(ISSUE_CATEGORIES.map((c) => c.label));
  });

  it('keeps the helpdesk category when a ticket is promoted', () => {
    for (const category of ISSUE_CATEGORIES) {
      expect(issueCategoryToBacklogType(category.id)).toBe(category.id);
    }
  });

  it('maps leftover backlog type ids onto C360 types', () => {
    expect(normalizeBacklogType('bug_defect')).toBe('defect');
    expect(normalizeBacklogType('issue')).toBe('defect');
    expect(normalizeBacklogType('cr')).toBe('change_request');
    expect(normalizeBacklogType('changes')).toBe('change_request');
    expect(normalizeBacklogType('golive')).toBe('change_request');
    expect(normalizeBacklogType('inquiry')).toBe('data_analysis');
    expect(backlogTypeLabel('cr')).toBe('Permohonan perubahan');
    expect(isChangeRequestBacklogType('cr')).toBe(true);
    expect(isChangeRequestBacklogType('change_request')).toBe(true);
    expect(isChangeRequestBacklogType('defect')).toBe(false);
  });
});
