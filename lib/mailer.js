import nodemailer from 'nodemailer';
import {
  buildActivityNotificationEmail,
  buildActivityUpdatedEmail,
  buildActivityCancelledEmail,
  buildTeamScheduleEmail,
} from './emailTemplates.js';
import { buildNotificationEmail, levelDetail } from './notificationEmail.js';
import { issuePriorityLabel } from './issueConstants.js';
import { resolveTeamsNotify, sendTeamsNotification } from './teamsWorkflow.js';
import { store } from '../db/store.js';
import { typeLabel as activityTypeLabel } from './scheduleEmailUtils.js';
import { resolveSmtpConfig } from './smtpConfig.js';
import {
  buildActivityIcs,
  buildOutlookCalendarUrl,
  graphMeetingOrganizerEmail,
  parseEmailAddress,
} from './calendarInvite.js';
import {
  hasAnyCalendarConnection,
  resolveDelegatedCalendarConfig,
  resolveDelegatedMailSender,
} from './microsoftCalendarAuth.js';
import { sendDelegatedMimeMail } from './microsoftGraph.js';
import { buildMeetingMime } from './microsoftMeetingMail.js';

let warnedMissingConfig = false;
let cachedKey = '';
let cachedTransporter = null;
let cachedFrom = '';

/** Keep a stuck SMTP server from holding a Vercel request until the function times out. */
const SMTP_TIMEOUTS = {
  connectionTimeout: 8_000,
  greetingTimeout: 8_000,
  socketTimeout: 12_000,
};

async function getTransport() {
  const cfg = await resolveSmtpConfig();
  if (!cfg.configured) {
    cachedKey = '';
    cachedTransporter = null;
    cachedFrom = '';
    return { configured: false, transporter: null, from: '' };
  }

  const key = [
    cfg.source,
    cfg.service,
    cfg.host,
    cfg.port,
    cfg.user,
    cfg.pass,
    cfg.from,
    cfg.secure ? '1' : '0',
  ].join('|');

  if (cachedTransporter && cachedKey === key) {
    return { configured: true, transporter: cachedTransporter, from: cachedFrom };
  }

  const useGmailPreset = cfg.service === 'gmail';
  const transportOpts = useGmailPreset
    ? {
        service: 'gmail',
        auth: { user: cfg.user, pass: cfg.pass },
        ...SMTP_TIMEOUTS,
      }
    : {
        host: cfg.host || 'smtp.office365.com',
        port: cfg.port || 587,
        secure: Boolean(cfg.secure),
        requireTLS: cfg.requireTLS !== false && !(cfg.secure),
        auth: cfg.user && cfg.pass ? { user: cfg.user, pass: cfg.pass } : undefined,
        tls: { ciphers: 'TLSv1.2', minVersion: 'TLSv1.2' },
        ...SMTP_TIMEOUTS,
      };

  cachedTransporter = nodemailer.createTransport(transportOpts);
  cachedKey = key;
  cachedFrom = cfg.from;
  return { configured: true, transporter: cachedTransporter, from: cachedFrom };
}

export async function isMailerConfigured() {
  return (await resolveSmtpConfig()).configured;
}

async function teamsNotifyConfig() {
  try {
    return resolveTeamsNotify((await store.getSettings())?.teams_notify);
  } catch {
    return resolveTeamsNotify(null);
  }
}

/** Work notifications go to the Teams workflow when an admin turns it on. */
export async function isTeamsNotifyEnabled() {
  return (await teamsNotifyConfig()).enabled;
}

/**
 * Send one work notification.
 * Staff messages use Teams and the PMO bell. Email is only for people outside the company.
 * `quiet` marks routine updates that stay in the PMO bell when Teams is on.
 */
async function deliver({ to, subject, text, external = false, quiet = false, ...content }) {
  if (!external) {
    const teams = await teamsNotifyConfig();
    if (teams.enabled) {
      if (quiet) return { sent: false, reason: 'in_app_only' };
      return sendTeamsNotification(teams, {
        ...content, to, heading: content.heading || subject, intro: content.intro || text,
      });
    }
    return { sent: false, reason: 'teams_off' };
  }
  const { configured, transporter, from } = await getTransport();
  if (!configured || !transporter || !to) {
    if (!configured && !warnedMissingConfig) {
      warnedMissingConfig = true;
      console.warn('mailer: SMTP not configured, emails are disabled');
    }
    return { sent: false, reason: 'not_configured_or_missing_recipient' };
  }
  if (!content.heading) {
    await transporter.sendMail({ from, to, subject, text });
    return { sent: true };
  }
  const built = buildNotificationEmail({ orgName: await orgDisplayName(), ...content });
  await transporter.sendMail({ from, to, subject, text: built.text, html: built.html });
  return { sent: true };
}

/** Calendar invites can go out through SMTP or any connected Microsoft mailbox. */
export async function isActivityMailAvailable() {
  if (await isMailerConfigured()) return true;
  try {
    const cfg = await resolveDelegatedCalendarConfig();
    if (!cfg.ready) return false;
    return await hasAnyCalendarConnection();
  } catch {
    return false;
  }
}

export function invalidateMailerCache() {
  cachedKey = '';
  cachedTransporter = null;
  cachedFrom = '';
}

async function orgDisplayName() {
  try {
    const s = await store.getSettings();
    return s?.org_display_name || 'C360';
  } catch {
    return 'C360';
  }
}

export async function sendAssignmentEmail({
  to,
  personName,
  projectName,
  roleInProject,
  assignedBy,
  action = 'assigned',
  projectId = null,
  external = false,
}) {
  const updated = action === 'updated';
  return deliver({
    to,
    external,
    subject: `C360: ${updated ? 'assignment updated' : 'new assignment'} for ${projectName}`,
    category: 'Projects',
    heading: updated ? 'Your project assignment was updated' : 'You have a new project assignment',
    recipientName: personName,
    intro: updated ? 'Your assignment on this project has changed.' : 'You have been assigned to this project.',
    subjectTitle: projectName,
    details: [
      { label: 'Role', value: roleInProject },
      { label: 'Assigned by', value: assignedBy },
    ],
    link: projectId ? `/projects/${projectId}` : '/projects',
    ctaLabel: projectId ? 'Open project' : 'Open projects',
  });
}

/**
 * Notify the person an activity was logged for them (Calendar / API).
 */
export async function sendActivityLoggedEmail(opts) {
  return sendActivityCalendarEmail({ ...opts, variant: 'scheduled' });
}

/**
 * Notify recipients that a calendar activity was updated (e.g. new end date / more days).
 */
export async function sendActivityUpdatedEmail(opts) {
  return sendActivityCalendarEmail({ ...opts, variant: 'updated' });
}

/**
 * Notify recipients that a calendar activity was cancelled.
 */
export async function sendActivityCancelledEmail(opts) {
  return sendActivityCalendarEmail({ ...opts, variant: 'cancelled' });
}

async function sendActivityCalendarEmail({
  to,
  recipientName,
  title,
  typeKey,
  location,
  startAt,
  endAt,
  whenLabel,
  startAtIso,
  endAtIso,
  projectName,
  description,
  loggedBy,
  updatedBy,
  cancelledBy,
  calendarUid,
  sequence = 0,
  attendees = [],
  skipIcs = false,
  variant = 'scheduled',
  senderEmail = null,
}) {
  const { configured, transporter, from } = await getTransport();
  let delegatedSender = null;
  if (to) {
    try {
      delegatedSender = await resolveDelegatedMailSender({
        recipientEmail: to,
        preferredEmails: [senderEmail],
      });
    } catch (e) {
      console.warn('mailer: Microsoft mailbox token', e?.message || e);
    }
  }
  const delegatedToken = delegatedSender?.token || null;
  const delegatedFrom = delegatedSender?.email || null;
  if ((!configured || !transporter || !to) && !delegatedToken) {
    if (!configured && !warnedMissingConfig) {
      warnedMissingConfig = true;
      console.warn('mailer: SMTP not configured, emails are disabled');
    }
    return { sent: false, reason: 'not_configured_or_missing_recipient' };
  }
  if (!to) {
    return { sent: false, reason: 'not_configured_or_missing_recipient' };
  }

  const whenStart = startAtIso || startAt;
  const whenEnd = endAtIso || endAt;
  const isCancel = variant === 'cancelled';
  const outlookCalendarUrl = isCancel
    ? null
    : buildOutlookCalendarUrl({
        title,
        description,
        location,
        startAt: whenStart,
        endAt: whenEnd,
      });

  const orgName = await orgDisplayName();
  const common = {
    recipientName,
    title,
    typeKey,
    typeLabel: activityTypeLabel(typeKey),
    location,
    startAt,
    endAt,
    whenLabel,
    projectName,
    description,
    loggedBy,
    updatedBy,
    cancelledBy,
    orgName,
    outlookCalendarUrl,
  };

  const built =
    isCancel
      ? buildActivityCancelledEmail(common)
      : variant === 'updated'
        ? buildActivityUpdatedEmail(common)
        : buildActivityNotificationEmail(common);

  const smtpOrganizer = parseEmailAddress(from) || from;
  const recipientEmail = parseEmailAddress(to) || String(to).trim().toLowerCase();
  const graphOrganizer = graphMeetingOrganizerEmail(
    recipientEmail,
    delegatedFrom || smtpOrganizer,
  );
  const uid = calendarUid || `activity-${Date.now()}`;
  const icsBase = {
    title,
    description,
    location,
    startAt: whenStart,
    endAt: whenEnd,
    calendarUid: uid,
    sequence,
    attendeeEmail: to,
    attendeeName: recipientName,
    attendees,
  };
  const smtpIcsOpts = {
    ...icsBase,
    organizerEmail: smtpOrganizer,
    organizerName: orgName,
  };
  const graphIcsOpts = {
    ...icsBase,
    organizerEmail: graphOrganizer,
    organizerName: graphOrganizer ? orgName : (recipientName || recipientEmail),
  };

  async function sendMicrosoftMeeting({ subject, text, html, ics, method }) {
    if (!delegatedToken || !ics) return false;
    const mime = buildMeetingMime({
      fromEmail: delegatedFrom || recipientEmail,
      fromName: delegatedFrom || recipientName || recipientEmail,
      toEmail: to,
      toName: recipientName,
      subject,
      text,
      html,
      ics,
      method,
    });
    try {
      await sendDelegatedMimeMail(delegatedToken, mime);
      return true;
    } catch (e) {
      console.warn('mailer: Microsoft meeting mail failed, using SMTP', e?.message || e);
      return false;
    }
  }

  // Cancel: send METHOD:CANCEL so Outlook / Teams remove the meeting.
  // Do not send a REQUEST "Canceled:" update first — that leaves a cancelled
  // block on the calendar instead of deleting the event.
  // When Microsoft Graph already synced this recipient, skip ICS to avoid duplicates.
  if (isCancel) {
    if (skipIcs) {
      if (!transporter) return { sent: false, reason: 'not_configured_or_missing_recipient' };
      await transporter.sendMail({
        from,
        to,
        subject: `Canceled: ${title || 'Activity'}`,
        text: built.text,
        html: built.html,
      });
      return { sent: true };
    }

    const cancelSeq = Math.max(2, (Number(sequence) || 1) + 1);
    const graphCancelIcs = buildActivityIcs({
      ...graphIcsOpts,
      method: 'cancel',
      markAsCanceled: false,
      sequence: cancelSeq,
    });
    const cancelIcs = buildActivityIcs({
      ...smtpIcsOpts,
      method: 'cancel',
      markAsCanceled: false,
      sequence: cancelSeq,
    });
    const cancelSubject = `Canceled: ${title || 'Activity'}`;
    const cancelText = [
      `The activity "${title || 'Activity'}" was cancelled in C360.`,
      'This message removes it from your Outlook / Teams calendar.',
    ].join('\n');

    if (await sendMicrosoftMeeting({
      subject: cancelSubject,
      text: cancelText,
      html: built.html,
      ics: graphCancelIcs,
      method: 'CANCEL',
    })) {
      return { sent: true, via: 'microsoft' };
    }

    if (!transporter) return { sent: false, reason: 'not_configured_or_missing_recipient' };
    await transporter.sendMail({
      from,
      to,
      subject: cancelSubject,
      text: cancelText,
      html: built.html,
      headers: { 'Content-Class': 'urn:content-classes:calendarmessage' },
      icalEvent: cancelIcs
        ? {
            filename: 'invite.ics',
            method: 'CANCEL',
            content: Buffer.from(cancelIcs, 'utf8'),
          }
        : undefined,
    });

    return { sent: true };
  }

  const ics = skipIcs
    ? null
    : buildActivityIcs({
        ...smtpIcsOpts,
        method: 'request',
      });
  const graphIcs = skipIcs
    ? null
    : buildActivityIcs({
        ...graphIcsOpts,
        method: 'request',
      });

  if (await sendMicrosoftMeeting({
    subject: built.subject,
    text: built.text,
    html: built.html,
    ics: graphIcs,
    method: 'REQUEST',
  })) {
    return { sent: true, via: 'microsoft' };
  }

  if (!transporter) return { sent: false, reason: 'not_configured_or_missing_recipient' };

  const mail = {
    from,
    to,
    subject: built.subject,
    text: built.text,
    html: built.html,
    headers: {
      'Content-Class': 'urn:content-classes:calendarmessage',
    },
  };

  if (ics) {
    mail.icalEvent = {
      filename: 'invite.ics',
      method: 'REQUEST',
      content: Buffer.from(ics, 'utf8'),
    };
  }

  await transporter.sendMail(mail);
  return { sent: true };
}

/** Send a period schedule digest to one recipient. */
export async function sendTeamScheduleEmail({
  to,
  recipientName,
  periodLabel,
  activities,
  customMessage,
  sentBy,
}) {
  const { configured, transporter, from } = await getTransport();
  if (!configured || !transporter || !to) {
    if (!configured && !warnedMissingConfig) {
      warnedMissingConfig = true;
      console.warn('mailer: SMTP not configured, emails are disabled');
    }
    return { sent: false, reason: 'not_configured_or_missing_recipient' };
  }

  const { html, text, subject } = buildTeamScheduleEmail({
    recipientName,
    periodLabel,
    activities,
    customMessage,
    sentBy,
    orgName: await orgDisplayName(),
  });

  await transporter.sendMail({
    from,
    to,
    subject,
    text,
    html,
  });

  return { sent: true };
}

export async function sendIssueAssignedEmail({
  to,
  personName,
  ticketNo,
  title,
  projectName,
  assignedBy,
  issueId = null,
  issue = null,
}) {
  return deliver({
    to,
    subject: `C360 Helpdesk: ${ticketNo} — ${title}`,
    category: 'Helpdesk',
    heading: 'A ticket was assigned to you',
    recipientName: personName,
    intro: 'This helpdesk ticket needs your action.',
    subjectTitle: title,
    details: [
      { label: 'Ticket', value: ticketNo },
      ...issueEmailDetails(issue),
      { label: 'Project', value: projectName },
      { label: 'Assigned by', value: assignedBy },
    ],
    tone: issue?.priority === 'critical' ? 'danger' : 'info',
    link: issueId ? `/helpdesk?issue=${issueId}` : '/helpdesk',
    ctaLabel: 'Open ticket',
  });
}

/** Shared detail rows for helpdesk notification emails. */
export function issueEmailDetails(issue) {
  if (!issue) return [];
  return [
    { label: 'Client', value: issue.client_name },
    { label: 'Module', value: issue.epbt_module_label || issue.epbt_module || issue.module_code },
    levelDetail('Priority', issue.priority, issuePriorityLabel(issue.priority)),
    { label: 'SLA', value: issue.sla_label },
  ];
}

export async function sendTaskAssignedEmail({
  to,
  personName,
  taskName,
  projectName,
  assignedBy,
  link = null,
}) {
  return deliver({
    to,
    subject: `C360: Task assigned — ${taskName}`,
    category: 'Tasks',
    heading: 'A task was assigned to you',
    recipientName: personName,
    intro: 'You have been assigned the following task.',
    subjectTitle: taskName,
    details: [
      { label: 'Project', value: projectName },
      { label: 'Assigned by', value: assignedBy },
    ],
    link: link || '/my-work',
    ctaLabel: 'Open task',
  });
}

export async function sendGenericNotificationEmail(opts) {
  return deliver(opts);
}
