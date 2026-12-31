import { describe, expect, it } from 'vitest';
import {
  issueUsesTicketNo,
  normalizeHelpdeskTicketNo,
  ticketNosFromAuditSummary,
  ticketNosFromIssue,
} from '../lib/helpdeskTicketNos.js';
import { nextEticketNo } from '../lib/issueTicketNo.js';

describe('helpdesk ticket numbers', () => {
  it('normalizes ticket numbers for uniqueness checks', () => {
    expect(normalizeHelpdeskTicketNo('  ticket # epbt-2026-00045 ')).toBe('EPBT-2026-00045');
    expect(normalizeHelpdeskTicketNo('')).toBeNull();
  });

  it('treats the stored number and the C360 number as reserved', () => {
    const issue = { ticket_no: 'eT-CK-0001', external_ticket_ref: 'EPBT-2026-00045' };
    expect(ticketNosFromIssue(issue)).toEqual(['ET-CK-0001', 'EPBT-2026-00045']);
    expect(issueUsesTicketNo(issue, 'et-ck-0001')).toBe(true);
    expect(issueUsesTicketNo(issue, 'EPBT-2026-00045')).toBe(true);
    expect(issueUsesTicketNo(issue, 'EPBT-2026-00046')).toBe(false);
  });

  it('keeps deleted ticket numbers from the audit log', () => {
    expect(ticketNosFromAuditSummary('Deleted ticket EPBT-2026-00045: Login gagal')).toEqual(['EPBT-2026-00045']);
    expect(ticketNosFromAuditSummary('Created issue eT-CK-0008 (L1)')).toEqual(['ET-CK-0008']);
  });

  it('does not reuse an eT number that was already issued', () => {
    const issues = [{ ticket_no: 'eT-CK-0003' }];
    expect(nextEticketNo(issues, 'CK', ['eT-CK-0010'])).toBe('eT-CK-0011');
  });
});
