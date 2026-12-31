import { describe, expect, it } from 'vitest';
import { formatClientNames, normalizeProjectClientIds, parseClientIds } from '../lib/projectClients.js';
import {
  clientsForTicket,
  countTicketsByClient,
  matchesClientFilter,
  nextClientIdForProject,
  showClientControls,
  taskClientId,
} from '../lib/helpdeskClients.js';

describe('project clients', () => {
  it('keeps every unique client id for one project', () => {
    expect(normalizeProjectClientIds([3, 1, 3, '2'])).toEqual([3, 1, 2]);
    expect(parseClientIds({ client_ids: [4, 5] })).toEqual([4, 5]);
    expect(parseClientIds({ client_id: 9 })).toEqual([9]);
    expect(formatClientNames([{ name: 'MBJB' }, { name: 'MBIP' }])).toBe('MBJB, MBIP');
  });
});

describe('helpdesk client filter helpers', () => {
  const clients = [
    { id: 1, name: 'MBJB' },
    { id: 2, name: 'MBIP' },
    { id: 3, name: 'MPKu' },
  ];

  it('limits ticket clients to the project list', () => {
    const project = { client_ids: [1, 2] };
    expect(clientsForTicket(project, clients, '').map((c) => c.id)).toEqual([1, 2]);
    expect(nextClientIdForProject(project, '')).toBe('');
    expect(nextClientIdForProject({ client_ids: [2] }, '')).toBe('2');
    expect(nextClientIdForProject(project, '3')).toBe('');
  });

  it('counts tickets by client', () => {
    const rows = countTicketsByClient([
      { client_id: 1, client_name: 'MBJB', status: 'open' },
      { client_id: 1, client_name: 'MBJB', status: 'closed' },
      { client_id: 2, client_name: 'MBIP', status: 'in_progress' },
      { client_id: null, status: 'open' },
    ]);
    expect(rows.map((r) => [r.id, r.total, r.open])).toEqual([
      ['2', 1, 1],
      ['1', 2, 1],
      ['none', 1, 1],
    ]);
  });

  it('filters work items by client and falls back to the linked backlog', () => {
    expect(showClientControls([{ id: 1 }, { id: 2 }])).toBe(true);
    expect(showClientControls([{ id: 1 }])).toBe(false);
    expect(matchesClientFilter(2, '2')).toBe(true);
    expect(matchesClientFilter(null, 'none')).toBe(true);
    expect(matchesClientFilter(1, '2')).toBe(false);
    expect(taskClientId({ client_id: null }, { client_id: 7 })).toBe(7);
    expect(taskClientId({ client_id: 3 }, { client_id: 7 })).toBe(3);
  });
});
