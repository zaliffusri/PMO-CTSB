import { randomBytes } from 'node:crypto';
import { sendGenericNotificationEmail } from './mailer.js';
import { issueTicketNo } from './issueTicketNo.js';

export function newCsatToken() {
  return randomBytes(24).toString('base64url');
}

export function isCsatToken(value) {
  return /^[A-Za-z0-9_-]{32}$/.test(String(value || ''));
}

export function csatPath(token) {
  return `/feedback/${token}`;
}

export function clientEmailForIssue(issue) {
  const match = String(issue?.client_contact || '').match(/[^\s<>(),;:"]+@[^\s<>(),;:"]+\.[A-Za-z]{2,}/);
  return match ? match[0] : null;
}

export function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

export async function ensureCsatToken(store, issue) {
  if (issue.csat_token) return issue.csat_token;
  const token = newCsatToken();
  const saved = await store.patchIssueMeta(issue.id, { csat_token: token }, { csat_token: null });
  if (saved) return token;
  const fresh = await store.findIssueById(issue.id);
  return fresh?.csat_token || null;
}

export async function sendCsatRequest(issue, token, to) {
  const ticketNo = issueTicketNo(issue);
  return sendGenericNotificationEmail({
    to,
    external: true,
    subject: `How did we do? Ticket ${ticketNo}`,
    category: 'Helpdesk',
    heading: 'Your ticket has been closed',
    recipientName: issue.client_pic || 'there',
    intro: 'Please take a moment to rate the support you received.',
    subjectTitle: issue.title,
    details: [{ label: 'Ticket', value: ticketNo }],
    tone: 'success',
    link: csatPath(token),
    ctaLabel: 'Rate this ticket',
  });
}
