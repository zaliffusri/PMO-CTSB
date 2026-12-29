import { describe, expect, it } from 'vitest';
import {
  mapHelpTopicToIncident,
  mapOsticketModule,
  mapOsticketPriority,
  mapOsticketStatusToPmo,
  mapOsticketTicketToIssue,
} from '../lib/osticketMap.js';

describe('osticketMap', () => {
  it('maps Emergency priority and High importance', () => {
    expect(mapOsticketPriority('Emergency')).toBe('critical');
    expect(mapOsticketPriority('High')).toBe('high');
  });

  it('maps help topic and module names from osTicket', () => {
    expect(mapHelpTopicToIncident('Report a System Failure')).toEqual({
      incident_type: 'bug_defect',
      category: 'defect',
      help_topic: 'Report a System Failure',
    });
    expect(mapOsticketModule('Pengurusan Akaun')).toBe('LA');
    expect(mapOsticketModule('Cukai')).toBe('CK');
  });

  it('maps osTicket status onto PMO status and level', () => {
    expect(mapOsticketStatusToPmo('MSC - Acknowledged')).toMatchObject({
      status: 'in_progress',
      support_level: 'L1',
    });
    expect(mapOsticketStatusToPmo('PBT - Awaiting Response', 'L2')).toMatchObject({
      status: 'waiting_agency',
      support_level: 'L2',
    });
    expect(mapOsticketStatusToPmo('Closed')).toMatchObject({ status: 'closed' });
  });

  it('maps a client ticket payload into a PMO issue', () => {
    const issue = mapOsticketTicketToIssue({
      number: '13237',
      subject: 'BAKI DI LEJAR TIDAK SAMA',
      message: 'Mohon semakan',
      'Help Topic': 'Report a Module Problem',
      module: 'Pengurusan Akaun',
      importance: 'High',
      priority: 'Emergency',
      status: 'MSC - Acknowledged',
      department: 'QA Support',
      billable: 'No',
      'PBT User (pengadu)': 'SHIKIN',
    }, { clientId: 9 });

    expect(issue.external_ticket_ref).toBe('13237');
    expect(issue.module_code).toBe('LA');
    expect(issue.priority).toBe('critical');
    expect(issue.severity).toBe('high');
    expect(issue.status).toBe('in_progress');
    expect(issue.intake_channel).toBe('helpdesk');
    expect(issue.source_system).toBe('osticket');
    expect(issue.client_id).toBe(9);
    expect(issue.billable).toBe(false);
  });
});
