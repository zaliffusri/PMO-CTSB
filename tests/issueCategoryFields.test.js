import { describe, expect, it } from 'vitest';
import {
  ISSUE_CATEGORY_FIELDS,
  categoryDetailRows,
  cleanCategoryDetails,
  fieldsForCategory,
  issueDescriptionWithDetails,
  mergeCategoryDetails,
  missingCategoryFields,
} from '../lib/issueCategoryFields.js';
import {
  ISSUE_CATEGORIES,
  ISSUE_CATEGORY_SET,
  incidentTypeForCategory,
  issueCategoryLabel,
} from '../lib/issueConstants.js';
import { buildBacklogPayloadFromIssue } from '../lib/issueBacklogLink.js';
import { issueUpdateDenial } from '../lib/issueAccess.js';

describe('C360 ticket categories', () => {
  it('offers the six C360 categories, each with its own questions', () => {
    expect(ISSUE_CATEGORIES.map((c) => c.label)).toEqual([
      'Lapor masalah sistem',
      'Pembetulan data',
      'Akaun dan akses',
      'Permohonan perubahan',
      'Semakan & pembetulan laporan',
      'Analisa & pengeluaran data',
    ]);
    for (const c of ISSUE_CATEGORIES) expect(fieldsForCategory(c.id).length).toBeGreaterThan(0);
    const ids = Object.values(ISSUE_CATEGORY_FIELDS).flat().map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('still recognises categories on older tickets', () => {
    for (const id of ['support', 'infrastructure', 'other']) {
      expect(ISSUE_CATEGORY_SET.has(id)).toBe(true);
      expect(issueCategoryLabel(id)).toMatch(/\(lama\)$/);
    }
    expect(fieldsForCategory('toString')).toEqual([]);
  });

  it('never turns a new category into a change request', () => {
    expect(incidentTypeForCategory('report_check')).not.toBe('change_request');
    expect(incidentTypeForCategory('data_analysis')).not.toBe('change_request');
  });

  it('keeps only valid answers and lists what is missing', () => {
    const details = cleanCategoryDetails('defect', {
      screen: '  Cetak bil ', affected: 'Entah', started_on: '2026-99-99', purpose: 'not for this category',
    });
    expect(details).toEqual({ screen: 'Cetak bil' });
    expect(missingCategoryFields('defect', details)).toEqual(['Siapa yang terjejas']);
    expect(cleanCategoryDetails('defect', ['x'])).toEqual({});
  });

  it('keeps earlier answers when a ticket is reclassified', () => {
    const merged = mergeCategoryDetails({ screen: 'Cetak bil' }, 'report_check', { report_name: 'Kutipan harian' });
    expect(merged).toEqual({ screen: 'Cetak bil', report_name: 'Kutipan harian' });
    expect(categoryDetailRows({ category: 'report_check', category_details: merged }).map((r) => r.id))
      .toEqual(['report_name', 'screen']);
  });

  it('passes the answers on to the backlog', () => {
    const issue = {
      id: 1, ticket_no: 'eT-CK-0001', title: 'Tambah medan', category: 'change_request',
      description: 'Butiran', category_details: { purpose: 'Memudahkan semakan', needed_by: '2027-01-15' },
    };
    expect(issueDescriptionWithDetails(issue))
      .toBe('Butiran\n\nTujuan perubahan: Memudahkan semakan\nTarikh diperlukan: 15/01/2027');
    const payload = buildBacklogPayloadFromIssue(issue, 9);
    expect(payload.item_type).toBe('change_request');
    expect(payload.description).toContain('Tujuan perubahan: Memudahkan semakan');
    expect(payload.description).toContain('[From helpdesk');
    expect(buildBacklogPayloadFromIssue({ id: 2, title: 'x', category: 'data' }, 9).description).toMatch(/^\[From helpdesk/);
  });

  it('lets the assignee send answers with a category change', () => {
    const user = { id: 5, role: 'staff', person_id: 7 };
    const people = [{ id: 7, user_id: 5 }];
    const issue = { status: 'in_progress', assignee_person_id: 7 };
    expect(issueUpdateDenial(user, issue, { category: 'data', category_details: {} }, people)).toBe(null);
  });
});
