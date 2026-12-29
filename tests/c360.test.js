import { describe, expect, it } from 'vitest';
import { C360_TICKET_PATTERN, DEFAULT_C360_URL, c360TicketUrl, normalizeC360BaseUrl, normalizeC360TicketNo } from '../lib/c360.js';
import { resolveHelpdeskSlaPolicy, validateHelpdeskSlaPayload } from '../lib/sla.js';
import { ISSUE_STATUSES } from '../lib/issueConstants.js';
import { statusAfterEscalation } from '../lib/issueWorkflow.js';
import { issueChangeEvents } from '../lib/issueActivity.js';

describe('C360 link', () => {
  it('accepts only C360 ticket numbers', () => {
    expect(normalizeC360TicketNo(' epbt-2026-00045 ')).toBe('EPBT-2026-00045');
    for (const other of ['eT-CK-0001', '15001', 'QA-HD-2026-0088', '', null]) {
      expect(normalizeC360TicketNo(other)).toBeNull();
    }
    const input = new RegExp(`^(?:${C360_TICKET_PATTERN})$`);
    expect(input.test('epbt-2026-00045')).toBe(true);
    expect(input.test('EPBT-45')).toBe(false);
  });

  it('builds a link that searches C360 by number', () => {
    expect(c360TicketUrl('EPBT-2026-00045', 'https://c360.test/'))
      .toBe('https://c360.test/tickets?queue=all&show=all&search=EPBT-2026-00045');
    expect(c360TicketUrl('eT-CK-0001', 'https://c360.test')).toBeNull();
    expect(c360TicketUrl('EPBT-2026-00045', '')).toBeNull();
  });

  it('keeps the address in helpdesk settings', () => {
    expect(resolveHelpdeskSlaPolicy({}).c360_url).toBe(DEFAULT_C360_URL);
    expect(resolveHelpdeskSlaPolicy({ helpdesk_sla: { c360_url: '' } }).c360_url).toBe('');
    expect(normalizeC360BaseUrl('javascript:alert(1)')).toBe('');
    expect(validateHelpdeskSlaPayload({ c360_url: 'not a url' }).ok).toBe(false);
    expect(validateHelpdeskSlaPayload({ c360_url: 'https://c360.test/' }).policy.c360_url).toBe('https://c360.test');
  });
});

describe('C360 statuses', () => {
  it('uses the official names', () => {
    expect(ISSUE_STATUSES.map((s) => s.label)).toEqual(['Baharu', 'Dalam tindakan', 'Menunggu', 'Selesai', 'Ditutup']);
  });

  it('keeps an L2 ticket in progress rather than new', () => {
    expect(statusAfterEscalation('open')).toBe('in_progress');
    expect(statusAfterEscalation('in_progress')).toBe('in_progress');
    expect(statusAfterEscalation('waiting_agency')).toBe('waiting_agency');
  });

  it('records a number change in the history', () => {
    const [event] = issueChangeEvents({ id: 1, name: 'Lead' }, { ticket_no: 'eT-CK-0001' }, { external_ticket_ref: 'EPBT-2026-00045' });
    expect(event.summary).toBe('C360 ticket no.: eT-CK-0001 → EPBT-2026-00045');
  });
});
