import { beforeAll, describe, expect, it } from 'vitest';

describe('local helpdesk ticket number reservation', () => {
  let store;

  beforeAll(async () => {
    process.env.ALLOW_LOCAL_STORE = '1';
    const { store: s, resetLocalDemoData } = await import('../db/store.js');
    store = s;
    resetLocalDemoData();
  });

  it('rejects a live duplicate and keeps a deleted number reserved', async () => {
    const firstId = await store.addIssue({
      ticket_no: 'EPBT-2026-99991',
      external_ticket_ref: 'EPBT-2026-99991',
      title: 'Reserved number',
      module_code: 'CK',
    });
    expect(firstId).toBeTruthy();
    expect(await store.isTicketNoTaken('epbt-2026-99991')).toBe(true);

    await expect(store.addIssue({
      ticket_no: 'EPBT-2026-99991',
      title: 'Duplicate',
      module_code: 'CK',
    })).rejects.toMatchObject({ status: 409 });

    const removed = await store.deleteIssue(firstId);
    expect(removed).toBe(true);
    expect(await store.findIssueById(firstId)).toBeNull();
    expect(await store.isTicketNoTaken('EPBT-2026-99991')).toBe(true);

    await expect(store.addIssue({
      ticket_no: 'EPBT-2026-99991',
      title: 'Reuse after delete',
      module_code: 'CK',
    })).rejects.toMatchObject({ status: 409 });
  });
});
