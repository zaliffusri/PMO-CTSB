import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { store } from '../db/store.js';
import { isCsatToken } from '../lib/issueCsat.js';
import { issueTicketNo } from '../lib/issueTicketNo.js';
import { appendIssueEvents, issueEvent } from '../lib/issueActivity.js';
import { loadHelpdeskLeaders } from '../lib/helpdeskLeaders.js';
import { notifyInApp } from '../lib/notifyUser.js';
import { checkSlaAlerts } from '../lib/slaAlerts.js';

export const helpdeskPublicRouter = Router();

async function findFeedbackIssue(token) {
  if (!isCsatToken(token)) return null;
  const issue = await store.findIssueByCsatToken(token);
  return issue && issue.status === 'closed' ? issue : null;
}

helpdeskPublicRouter.get('/feedback/:token', async (req, res, next) => {
  try {
    const issue = await findFeedbackIssue(req.params.token);
    if (!issue) return res.status(404).json({ error: 'This feedback link is no longer available' });
    res.set('Cache-Control', 'no-store');
    res.json({
      ticket_no: issueTicketNo(issue),
      title: issue.title,
      submitted: issue.csat_score != null,
    });
  } catch (e) {
    next(e);
  }
});

helpdeskPublicRouter.post('/feedback/:token', async (req, res, next) => {
  try {
    const issue = await findFeedbackIssue(req.params.token);
    if (!issue) return res.status(404).json({ error: 'This feedback link is no longer available' });
    if (issue.csat_score != null) return res.status(409).json({ error: 'Feedback has already been submitted' });
    const score = Number(req.body?.score);
    if (!Number.isInteger(score) || score < 1 || score > 5) {
      return res.status(400).json({ error: 'Choose a rating from 1 to 5' });
    }
    const comment = String(req.body?.comment || '').trim().slice(0, 1000) || null;
    const saved = await store.patchIssueMeta(issue.id, {
      csat_score: score,
      csat_comment: comment,
      csat_submitted_at: new Date().toISOString(),
      activity_log: appendIssueEvents(issue, [issueEvent(
        { id: null, name: issue.client_pic || 'Client' },
        'csat',
        `Client rated this ticket ${score}/5`,
        { body: comment },
      )]),
    }, { csat_score: null });
    if (!saved) return res.status(409).json({ error: 'Feedback has already been submitted' });

    for (const leader of await loadHelpdeskLeaders(store, issue)) {
      await notifyInApp({
        user_id: leader.id,
        type: 'issue_csat',
        title: `Client feedback ${score}/5: ${issueTicketNo(issue)}`,
        body: comment || issue.title,
        link: `/helpdesk?issue=${issue.id}`,
        entity_type: 'issue',
        entity_id: issue.id,
      }).catch((e) => console.warn('csat notice:', e.message));
    }
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

helpdeskPublicRouter.get('/cron/sla-alerts', async (req, res, next) => {
  const secret = String(process.env.CRON_SECRET || '');
  const given = Buffer.from(String(req.headers.authorization || ''));
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    res.json(await checkSlaAlerts(store, { force: true }));
  } catch (e) {
    next(e);
  }
});
