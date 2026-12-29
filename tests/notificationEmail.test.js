import { afterEach, describe, expect, it, vi } from 'vitest';
import { appBaseUrl, buildNotificationEmail, levelDetail } from '../lib/notificationEmail.js';

describe('notification email', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('resolves the app address for deep links', () => {
    expect(appBaseUrl({ APP_URL: 'https://pmo.example.com/' })).toBe('https://pmo.example.com');
    expect(appBaseUrl({ VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'pmo.vercel.app' })).toBe('https://pmo.vercel.app');
    expect(appBaseUrl({})).toBe('');
  });

  it('renders escaped content and a direct link', () => {
    vi.stubEnv('APP_URL', 'https://pmo.example.com');
    const { html, text } = buildNotificationEmail({
      heading: 'Ticket assigned',
      recipientName: 'Aina',
      intro: 'Please act.',
      subjectTitle: '<b>Login</b>',
      details: [{ label: 'Ticket', value: '13237' }, levelDetail('Priority', 'high'), { label: 'Empty', value: null }],
      link: '/helpdesk?issue=12',
      ctaLabel: 'Open ticket',
    });
    expect(html).toContain('href="https://pmo.example.com/helpdesk?issue=12"');
    expect(html).toContain('&lt;b&gt;Login&lt;/b&gt;');
    expect(html).not.toContain('Empty');
    expect(text).toContain('Open ticket: https://pmo.example.com/helpdesk?issue=12');
  });
});
