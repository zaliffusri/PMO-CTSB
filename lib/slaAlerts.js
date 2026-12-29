import { resolveHelpdeskSlaPolicy, slaAlertFor, slaState } from './sla.js';
import { leadersForIssue } from './helpdeskLeaders.js';
import { notifyInApp, emailForPerson, userIdForPerson } from './notifyUser.js';
import { isTeamsNotifyEnabled, sendGenericNotificationEmail } from './mailer.js';
import { issueTicketNo } from './issueTicketNo.js';

const CHECK_INTERVAL_MS = 10 * 60 * 1000;
const MAX_ALERTS_PER_RUN = 25;
let lastRunAt = 0;
let running = null;


async function alertSendAllowed(policy) {
  if (!policy.alerts.email) return false;
  if (await isTeamsNotifyEnabled()) return true;
  if (process.env.ALLOW_LOCAL_STORE === '1') return process.env.HELPDESK_ALERT_EMAIL === '1';
  return true;
}

async function runSlaAlertCheck(store, now) {
  const policy = resolveHelpdeskSlaPolicy((await store.getSettings().catch(() => null)) || {});
  if (!policy.alerts.enabled) return { alerts: 0 };

  const issues = await store.listIssues({
    columns: 'id,ticket_no,external_ticket_ref,title,status,severity,priority,category,incident_type,submitted_at,created_at,updated_at,resolved_at,assignee_person_id,sla_alert_state,sla_pause_log,activity_log',
  });
  const due = [];
  for (const issue of issues) {
    if (issue.status === 'closed') continue;
    const state = slaState(issue, now, policy);
    if (state.sla_paused) continue;
    if (issue.sla_alert_state && !slaAlertFor({ ...issue, sla_alert_state: null }, state, policy)
      && !state.sla_breached) {
      // The SLA policy was relaxed; allow a fresh alert later.
      await store.patchIssueMeta(issue.id, { sla_alert_state: null }, { sla_alert_state: issue.sla_alert_state });
      continue;
    }
    const kind = slaAlertFor(issue, state, policy);
    if (kind) due.push({ issue, state, kind });
    if (due.length >= MAX_ALERTS_PER_RUN) break;
  }
  if (!due.length) return { alerts: 0 };

  const [users, people] = await Promise.all([store.listUsers(), store.listPeople()]);
  const digests = new Map();
  let alerts = 0;

  for (const { issue, state, kind } of due) {
    const claimed = await store.patchIssueMeta(
      issue.id,
      { sla_alert_state: kind },
      { sla_alert_state: issue.sla_alert_state ?? null },
    );
    if (!claimed) continue;
    alerts += 1;

    const ticketNo = issueTicketNo(issue);
    const title = kind === 'breached' ? `SLA breached: ${ticketNo}` : `SLA running out: ${ticketNo}`;
    const recipients = new Map();

    const person = issue.assignee_person_id
      ? people.find((p) => Number(p.id) === Number(issue.assignee_person_id))
      : null;
    if (person && issue.status !== 'resolved') {
      const userId = await userIdForPerson(person);
      const email = await emailForPerson(person);
      if (userId || email) recipients.set(userId ? `u${userId}` : `e${email}`, { userId, email, name: person.name });
    }
    if (kind === 'breached' || !recipients.size) {
      for (const leader of leadersForIssue(users, policy, issue)) {
        recipients.set(`u${leader.id}`, { userId: leader.id, email: leader.email, name: leader.name });
      }
    }

    for (const [key, recipient] of recipients) {
      if (recipient.userId) {
        await notifyInApp({
          user_id: recipient.userId,
          type: 'issue_sla',
          title,
          body: `${state.sla_label} — ${issue.title}`,
          link: `/helpdesk?issue=${issue.id}`,
          entity_type: 'issue',
          entity_id: issue.id,
        }).catch((e) => console.warn('sla alert:', e.message));
      }
      if (recipient.email) {
        if (!digests.has(key)) digests.set(key, { recipient, rows: [] });
        digests.get(key).rows.push({ issue, state, kind, ticketNo, title });
      }
    }
  }

  if (await alertSendAllowed(policy)) {
    for (const { recipient, rows } of digests.values()) {
      const breached = rows.some((r) => r.kind === 'breached');
      const single = rows.length === 1 ? rows[0] : null;
      await sendGenericNotificationEmail({
        to: recipient.email,
        subject: single ? `C360 Helpdesk: ${single.title}` : `C360 Helpdesk: ${rows.length} tickets need SLA attention`,
        category: 'Helpdesk SLA',
        heading: single ? single.title : `${rows.length} tickets need SLA attention`,
        recipientName: recipient.name,
        intro: breached
          ? 'A ticket has passed its SLA limit. Please act on it now.'
          : 'The remaining SLA time is running low.',
        subjectTitle: single ? single.issue.title : undefined,
        details: rows.map((r) => ({ label: r.ticketNo, value: `${r.state.sla_label} — ${r.issue.title}` })),
        tone: breached ? 'danger' : 'action',
        link: single ? `/helpdesk?issue=${single.issue.id}` : '/helpdesk',
        ctaLabel: single ? 'Open ticket' : 'Open helpdesk',
      }).catch((e) => console.warn('sla alert email:', e.message));
    }
  }
  return { alerts };
}

export function checkSlaAlerts(store, { force = false, now = Date.now() } = {}) {
  if (running) return running;
  if (!force && now - lastRunAt < CHECK_INTERVAL_MS) return Promise.resolve({ alerts: 0, skipped: true });
  lastRunAt = now;
  running = runSlaAlertCheck(store, now).finally(() => { running = null; });
  return running;
}
