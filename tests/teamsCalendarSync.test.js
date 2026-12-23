import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildGraphEventPayload, publicTeamsCalendarStatus } from '../lib/teamsCalendarPayload.js';
import {
  createDelegatedCalendarEvent,
  createGraphCalendarEvent,
  findGraphCalendarEventsByIcalUid,
  getGraphAppToken,
  isTenantGuid,
  resetGraphTokenCache,
} from '../lib/microsoftGraph.js';
import { activityIcsUid, buildActivityIcs, graphMeetingOrganizerEmail } from '../lib/calendarInvite.js';
import {
  decryptCalendarSecret,
  encryptCalendarSecret,
  CALENDAR_SCOPES,
  calendarSenderEmailOrder,
} from '../lib/microsoftCalendarAuth.js';
import { sendDelegatedMimeMail } from '../lib/microsoftGraph.js';
import { buildMeetingMime } from '../lib/microsoftMeetingMail.js';

afterEach(() => {
  resetGraphTokenCache();
  vi.unstubAllGlobals();
});

describe('teams calendar helpers', () => {
  it('accepts a tenant GUID and rejects common', () => {
    expect(isTenantGuid('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isTenantGuid('common')).toBe(false);
  });

  it('builds a same-day Graph event in Malaysia time', () => {
    const payload = buildGraphEventPayload({
      title: 'Site visit',
      type: 'outstation',
      location: 'MBJB',
      start_at: '2026-12-22T01:00:00.000Z',
      end_at: '2026-12-22T03:00:00.000Z',
      projectName: 'C360',
    });
    expect(payload.subject).toBe('Site visit');
    expect(payload.start).toEqual({ dateTime: '2026-12-22T09:00:00', timeZone: 'Asia/Kuala_Lumpur' });
    expect(payload.end).toEqual({ dateTime: '2026-12-22T11:00:00', timeZone: 'Asia/Kuala_Lumpur' });
    expect(payload.recurrence).toBeUndefined();
    expect(payload.isOnlineMeeting).toBeUndefined();
  });

  it('uses daily recurrence for multi-day same-clock windows', () => {
    const payload = buildGraphEventPayload({
      title: 'UAT',
      type: 'uat',
      location: 'MBIP Medini',
      start_at: '2026-12-22T01:00:00.000Z',
      end_at: '2026-12-24T03:00:00.000Z',
    });
    expect(payload.start.dateTime).toBe('2026-12-22T09:00:00');
    expect(payload.end.dateTime).toBe('2026-12-22T11:00:00');
    expect(payload.recurrence).toEqual({
      pattern: { type: 'daily', interval: 1 },
      range: { type: 'endDate', startDate: '2026-12-22', endDate: '2026-12-24' },
    });
  });

  it('marks meetings as Teams online meetings', () => {
    const payload = buildGraphEventPayload({
      title: 'Standup',
      type: 'meeting',
      location: 'MSC Office',
      start_at: '2026-12-22T01:00:00.000Z',
      end_at: '2026-12-22T02:00:00.000Z',
    });
    expect(payload.isOnlineMeeting).toBe(true);
    expect(payload.onlineMeetingProvider).toBe('teamsForBusiness');
  });

  it('reports why sync is not ready', () => {
    expect(publicTeamsCalendarStatus({ enabled: true, ready: false, reason: 'tenant_guid_required' }))
      .toEqual({
        teams_calendar_sync: true,
        teams_calendar_ready: false,
        teams_calendar_reason: 'tenant_guid_required',
      });
  });
});

describe('microsoft graph client', () => {
  const cfg = {
    tenantId: '11111111-1111-4111-8111-111111111111',
    clientId: 'app-id',
    clientSecret: 'secret',
  };

  it('caches the app token', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ access_token: 'tok-1', expires_in: 3600 }),
    }));
    await expect(getGraphAppToken(cfg, { fetchImpl })).resolves.toBe('tok-1');
    await expect(getGraphAppToken(cfg, { fetchImpl })).resolves.toBe('tok-1');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('requests a token with a certificate assertion', async () => {
    const { generateKeyPairSync } = await import('crypto');
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const certPem = '-----BEGIN CERTIFICATE-----\nMIIBdummyCertBytesForThumbprintOnly=\n-----END CERTIFICATE-----';
    const fetchImpl = vi.fn(async (_url, init) => {
      const body = String(init?.body || '');
      expect(body).toContain('client_assertion_type=');
      expect(body).toContain('client_assertion=');
      expect(body).not.toContain('client_secret=');
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ access_token: 'tok-cert', expires_in: 3600 }),
      };
    });
    await expect(getGraphAppToken({
      tenantId: cfg.tenantId,
      clientId: cfg.clientId,
      clientCertificate: certPem,
      clientPrivateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }, { fetchImpl })).resolves.toBe('tok-cert');
  });

  it('creates a calendar event on the assignee mailbox', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes('/oauth2/v2.0/token')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ access_token: 'tok-1', expires_in: 3600 }),
        };
      }
      return {
        ok: true,
        status: 201,
        text: async () => JSON.stringify({ id: 'evt-9' }),
      };
    });
    const created = await createGraphCalendarEvent(cfg, 'Aina@Contoso.com', { subject: 'UAT' }, { fetchImpl });
    expect(created.id).toBe('evt-9');
    expect(fetchImpl.mock.calls[1][0]).toContain('/users/aina%40contoso.com/calendar/events');
  });

  it('looks up Outlook events by the PMO invite UID', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes('/oauth2/v2.0/token')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ access_token: 'tok-1', expires_in: 3600 }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ value: [{ id: 'evt-ics', iCalUId: 'group-1@pmo-ctsb' }] }),
      };
    });
    const found = await findGraphCalendarEventsByIcalUid(
      cfg,
      'Aina@Contoso.com',
      activityIcsUid('group-1'),
      { fetchImpl },
    );
    expect(found).toEqual([{ id: 'evt-ics', iCalUId: 'group-1@pmo-ctsb' }]);
    expect(decodeURIComponent(fetchImpl.mock.calls[1][0])).toContain("iCalUId eq 'group-1@pmo-ctsb'");
  });

  it('creates a calendar event with a delegated user token', async () => {
    const fetchImpl = vi.fn(async (url, init) => {
      expect(String(url)).toContain('/me/events');
      expect(init?.headers?.Authorization).toBe('Bearer user-tok');
      return {
        ok: true,
        status: 201,
        text: async () => JSON.stringify({ id: 'evt-me' }),
      };
    });
    const created = await createDelegatedCalendarEvent('user-tok', { subject: 'UAT' }, { fetchImpl });
    expect(created.id).toBe('evt-me');
  });
});

describe('microsoft calendar token storage', () => {
  it('round-trips an encrypted refresh token', () => {
    const enc = encryptCalendarSecret('refresh-secret');
    expect(enc.startsWith('v1.')).toBe(true);
    expect(enc).not.toContain('refresh-secret');
    expect(decryptCalendarSecret(enc)).toBe('refresh-secret');
  });
});

describe('microsoft meeting mail', () => {
  it('asks for Mail.Send so staff can consent without a tenant admin', () => {
    expect(CALENDAR_SCOPES).toContain('Mail.Send');
    expect(CALENDAR_SCOPES).not.toContain('Calendars.ReadWrite');
  });

  it('sends invites from another connected mailbox so assignees need not connect', () => {
    expect(calendarSenderEmailOrder({
      recipientEmail: 'aina@contoso.com',
      preferredEmails: ['zaliff@contoso.com'],
      connectedEmails: ['zaliff@contoso.com', 'aina@contoso.com'],
    })).toEqual(['zaliff@contoso.com', 'aina@contoso.com']);
    expect(calendarSenderEmailOrder({
      recipientEmail: 'aina@contoso.com',
      preferredEmails: [],
      connectedEmails: ['zaliff@contoso.com'],
    })).toEqual(['zaliff@contoso.com']);
  });

  it('builds a MIME cancel that Outlook can match', () => {
    const mime = buildMeetingMime({
      fromEmail: 'zaliff@example.com',
      fromName: 'Zaliff',
      toEmail: 'zaliff@example.com',
      toName: 'Zaliff',
      subject: 'Canceled: Site visit',
      text: 'Cancelled',
      html: '<p>Cancelled</p>',
      ics: 'BEGIN:VCALENDAR\r\nMETHOD:CANCEL\r\nEND:VCALENDAR\r\n',
      method: 'CANCEL',
    });
    expect(mime).toContain('method=CANCEL');
    expect(mime).toContain('METHOD:CANCEL');
    expect(mime).toContain('From: zaliff@example.com');
    expect(mime).toContain('To: zaliff@example.com');
  });

  it('keeps a distinct organizer so Graph can send mailbox meeting mail', () => {
    expect(graphMeetingOrganizerEmail('zaliff@cybersolution.com.my', 'c360@example.com'))
      .toBe('c360@example.com');
    expect(graphMeetingOrganizerEmail('zaliff@cybersolution.com.my', 'zaliff@cybersolution.com.my'))
      .toBe('');
    const ics = buildActivityIcs({
      title: 'Mailbox invite',
      startAt: '2026-12-22T09:00:00.000Z',
      endAt: '2026-12-22T10:00:00.000Z',
      calendarUid: 'group-mail',
      organizerEmail: graphMeetingOrganizerEmail('zaliff@cybersolution.com.my', 'c360@example.com'),
      organizerName: 'C360',
      attendeeEmail: 'zaliff@cybersolution.com.my',
      attendeeName: 'Zaliff',
    });
    expect(ics).toContain('ORGANIZER;CN=C360:mailto:c360@example.com');
    expect(ics).toContain('ATTENDEE;');
    expect(ics).toContain('mailto:zaliff@cybersolution.com.my');
  });

  it('sends base64 MIME through Graph sendMail', async () => {
    const fetchImpl = vi.fn(async (url, opts) => {
      expect(String(url)).toContain('/me/sendMail');
      expect(opts.headers['Content-Type']).toBe('text/plain');
      expect(Buffer.from(opts.body, 'base64').toString('utf8')).toContain('METHOD:REQUEST');
      return { status: 202, ok: true, text: async () => '' };
    });
    await sendDelegatedMimeMail('tok', 'BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nEND:VCALENDAR\r\n', { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('calendar cancel invite', () => {
  it('keeps the original title on METHOD:CANCEL so Outlook can match the meeting', () => {
    const ics = buildActivityIcs({
      title: 'Teams calendar remove test',
      startAt: '2026-12-22T09:00:00.000Z',
      endAt: '2026-12-22T10:00:00.000Z',
      calendarUid: 'group-1',
      sequence: 2,
      method: 'cancel',
      organizerEmail: 'c360@example.com',
      attendeeEmail: 'aina@contoso.com',
      attendeeName: 'Aina',
    });
    expect(ics).toContain('METHOD:CANCEL');
    expect(ics).toContain('STATUS:CANCELLED');
    expect(ics).toContain('UID:group-1@pmo-ctsb');
    expect(ics).toContain('SUMMARY:Teams calendar remove test');
    expect(ics).not.toContain('SUMMARY:Canceled:');
  });
});
