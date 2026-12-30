import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sendMail, getSettings } = vi.hoisted(() => ({ sendMail: vi.fn(async () => ({})), getSettings: vi.fn() }));
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail }) } }));
vi.mock('../db/store.js', () => ({ store: { getSettings } }));
vi.mock('../db/runtime/supabaseSync.js', () => ({ hasSupabaseClient: () => false, insertNotificationRemote: vi.fn() }));

const { sendGenericNotificationEmail, sendIssueAssignedEmail } = await import('../lib/mailer.js');
const { sendCsatRequest } = await import('../lib/issueCsat.js');
const { notifyBacklogAssigned } = await import('../lib/backlogNotify.js');
const { store } = await import('../db/store.js');
const {
  buildTeamsPayload, mergeTeamsNotify, normalizeWorkflowUrl, publicTeamsNotify, sendTeamsNotification,
} = await import('../lib/teamsWorkflow.js');

const MAIN = 'https://prod-01.southeastasia.logic.azure.com:443/workflows/main?sig=secret';
const BACKUP = 'https://default1.a1.environment.api.powerplatform.com:443/powerautomate/backup?sig=secret';
const SMTP = { smtp_service: 'gmail', smtp_user: 'a@test.local', smtp_pass: 'x', smtp_from: 'a@test.local' };
const reply = (status) => ({ ok: status < 300, status });
const opts = (fetchImpl) => ({ fetchImpl, retryDelayMs: 0 });

beforeEach(() => {
  sendMail.mockClear();
  vi.unstubAllGlobals();
});

describe('Teams workflow links', () => {
  it('accepts only https Teams workflow hosts', () => {
    expect(normalizeWorkflowUrl(MAIN)).toBe(MAIN);
    expect(normalizeWorkflowUrl(BACKUP)).toBe(BACKUP);
    expect(normalizeWorkflowUrl('')).toBe('');
    for (const bad of [
      'http://prod-01.logic.azure.com/x', 'https://logic.azure.com.evil.com/x', 'https://127.0.0.1/x',
      'https://prod-01.logic.azure.com:8443/x', 'https://u:p@prod-01.logic.azure.com/x', 'text',
    ]) expect(normalizeWorkflowUrl(bad)).toBeNull();
  });

  it('keeps a saved link when left blank and never exposes it', () => {
    const saved = mergeTeamsNotify(null, { url: MAIN, backup_url: BACKUP }).value;
    expect(saved.enabled).toBe(false);
    const on = mergeTeamsNotify(saved, { url: '', enabled: true }).value;
    expect(on).toEqual({ enabled: true, url: MAIN, backup_url: BACKUP });
    expect(mergeTeamsNotify(on, { clear_backup_url: true }).value.backup_url).toBe('');
    expect(mergeTeamsNotify(null, { enabled: true }).ok).toBe(false);
    expect(JSON.stringify(publicTeamsNotify(on))).not.toContain('secret');
  });
});

describe('Teams delivery', () => {
  const content = { to: 'aina@test.local', heading: 'A ticket was assigned to you', tone: 'danger', details: [{ label: 'SLA', value: '40h left' }, null] };

  it('builds a card for one person and blocks markdown links in titles', () => {
    const payload = buildTeamsPayload('aina@test.local', { ...content, subjectTitle: '[click](https://evil.test)' });
    expect(payload.recipient).toBe('aina@test.local');
    const card = payload.attachments[0].content;
    expect(card.body[0].style).toBe('attention');
    expect(card.body.find((b) => b.type === 'FactSet').facts).toEqual([{ title: 'SLA', value: '40h left' }]);
    expect(JSON.stringify(card)).not.toContain('](');
  });

  it('retries once, then uses the backup workflow', async () => {
    const fetchImpl = vi.fn(async (url) => reply(url === MAIN ? 503 : 202));
    await expect(sendTeamsNotification({ url: MAIN, backup_url: BACKUP }, content, opts(fetchImpl)))
      .resolves.toEqual({ sent: true, via: 'teams_backup' });
    expect(fetchImpl.mock.calls.map((c) => c[0])).toEqual([MAIN, MAIN, BACKUP]);
  });

  it('does not retry a rejected request and hides the link in the error', async () => {
    const fetchImpl = vi.fn(async () => reply(401));
    const error = await sendTeamsNotification({ url: MAIN }, content, opts(fetchImpl)).catch((e) => e);
    expect(error.message).toBe('Teams workflow returned 401');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('notification routing', () => {
  it('sends work to Teams, keeps routine updates in PMO and clients on email', async () => {
    const fetchMock = vi.fn(async () => reply(202));
    vi.stubGlobal('fetch', fetchMock);
    getSettings.mockResolvedValue({ ...SMTP, teams_notify: { enabled: true, url: MAIN } });

    await sendIssueAssignedEmail({ to: 'aina@test.local', ticketNo: 'EPBT-2026-00045', title: 'Resit', issue: { priority: 'critical' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.recipient).toBe('aina@test.local');
    expect(JSON.stringify(body)).toContain('Kritikal');

    await expect(sendGenericNotificationEmail({ to: 'aina@test.local', quiet: true, heading: 'Status' }))
      .resolves.toEqual({ sent: false, reason: 'in_app_only' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sendMail).not.toHaveBeenCalled();

    await sendCsatRequest({ id: 1, title: 'Resit' }, 'token', 'client@test.local');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('sends an assigned backlog item to Teams, and adds no email while Teams is off', async () => {
    const fetchMock = vi.fn(async () => reply(202));
    vi.stubGlobal('fetch', fetchMock);
    const person = { id: 7, name: 'Zaliff', email: 'zaliff@test.local' };
    Object.assign(store, {
      listPeople: async () => [person],
      listAssignments: async () => [{ person_id: 7, project_id: 9 }],
      findUserByEmail: async () => null,
      findUserById: async () => null,
      listUsers: async () => [],
    });
    const backlog = {
      id: 3, ref_no: 'MBJB-001', title: 'Laporan', priority: 'high', project_id: 9, project_name: 'ePBT', assignee_person_id: 7,
    };

    getSettings.mockResolvedValue({ ...SMTP, teams_notify: { enabled: false, url: MAIN } });
    await notifyBacklogAssigned(store, backlog, { actorUser: { name: 'PMO' }, isNew: true });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();

    getSettings.mockResolvedValue({ ...SMTP, teams_notify: { enabled: true, url: MAIN } });
    await notifyBacklogAssigned(store, backlog, { actorUser: { name: 'PMO' }, isNew: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.recipient).toBe('zaliff@test.local');
    expect(JSON.stringify(body)).toContain('MBJB-001');
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('never falls back to email when Teams fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(400)));
    getSettings.mockResolvedValue({ ...SMTP, teams_notify: { enabled: true, url: MAIN } });
    await expect(sendGenericNotificationEmail({ to: 'aina@test.local', heading: 'Work' })).rejects.toThrow('400');
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('does not email staff while Teams is off', async () => {
    getSettings.mockResolvedValue({ ...SMTP, teams_notify: { enabled: false, url: MAIN } });
    await expect(sendGenericNotificationEmail({ to: 'aina@test.local', subject: 'S', heading: 'Work', quiet: true }))
      .resolves.toEqual({ sent: false, reason: 'teams_off' });
    expect(sendMail).not.toHaveBeenCalled();
  });
});
