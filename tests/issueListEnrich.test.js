import { describe, expect, it } from 'vitest';
import { backlogByIssueId, enrichIssueFromContext } from '../lib/issueListEnrich.js';

describe('issue list enrich', () => {
  it('joins project, client, assignee, reporter, and backlog without extra lookups', () => {
    const ctx = {
      people: [{ id: 7, name: 'Amina', user_id: 3 }],
      projectsById: new Map([[10, { id: 10, name: 'Portal' }]]),
      clientsById: new Map([[4, { id: 4, name: 'MBSA', short_code: 'MBSA' }]]),
      peopleById: new Map([[7, { id: 7, name: 'Amina', user_id: 3 }]]),
      usersById: new Map([[2, { id: 2, name: 'Zaliff' }]]),
      backlogsByIssueId: backlogByIssueId([{ id: 88, issue_id: 15, ref_no: 'BLG-2026-0001', project_id: 10 }]),
    };

    const enriched = enrichIssueFromContext(
      {
        id: 15,
        title: 'Login gagal',
        status: 'open',
        support_level: 'L1',
        project_id: 10,
        client_id: 4,
        assignee_person_id: 7,
        reporter_user_id: 2,
        incident_type: 'bug_defect',
        intake_channel: 'whatsapp',
        help_topic: 'Report a System Failure',
        osticket_status: 'MSC - Acknowledged',
        external_ticket_ref: '13237',
        billable: false,
        module_code: 'CK',
        created_at: '2026-12-01T00:00:00.000Z',
        priority: 'high',
      },
      ctx,
      { id: 2, role: 'pmo' },
    );

    expect(enriched.project_name).toBe('Portal');
    expect(enriched.client_name).toBe('MBSA');
    expect(enriched.assignee_name).toBe('Amina');
    expect(enriched.reporter_name).toBe('Zaliff');
    expect(enriched.helpdesk_stage).toBe('backlog');
    expect(enriched.backlog_ref).toBe('BLG-2026-0001');
    expect(enriched.can_promote_backlog).toBe(false);
    expect(enriched.help_topic_label).toBe('Report a System Failure');
    expect(enriched.osticket_status_label).toBe('MSC - Acknowledged');
    expect(enriched.client_ticket_no).toBe('13237');
    expect(enriched.ticket_no).toBe('13237');
    expect(enriched.billable).toBe(false);
  });
});
