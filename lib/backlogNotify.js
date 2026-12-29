import { emailForPerson, notifyInApp, notifyPersonInApp, userIdForPerson } from './notifyUser.js';
import { linkedBacklogHref } from './issueBacklogSync.js';
import { isTeamsNotifyEnabled, sendGenericNotificationEmail } from './mailer.js';
import { levelDetail } from './notificationEmail.js';
import { backlogStatusLabel, normalizeBacklogStatus } from './backlogConstants.js';

function backlogLink(projectId, backlogId) {
  return `/projects/${projectId}?tab=backlog&backlog=${backlogId}`;
}

/** Notify assignee when backlog is created or assigned. */
export async function notifyBacklogAssigned(store, backlog, { actorUser, isNew = false } = {}) {
  if (!backlog?.assignee_person_id) return;
  const actorName = actorUser?.name || 'Someone';
  await notifyPersonInApp(backlog.assignee_person_id, {
    type: 'backlog_assigned',
    title: isNew ? `New backlog: ${backlog.ref_no}` : `Backlog assigned: ${backlog.ref_no}`,
    body: `${actorName} assigned you — ${backlog.title}`,
    link: backlogLink(backlog.project_id, backlog.id),
    entity_type: 'backlog',
    entity_id: backlog.id,
  });
  await sendBacklogAssignedToTeams(store, backlog, actorName)
    .catch((e) => console.warn('backlog teams notification:', e?.message || e));
}

/** Teams only: with Teams off, a plain backlog item stays in the PMO bell and adds no email. */
async function sendBacklogAssignedToTeams(store, backlog, actorName) {
  if (!(await isTeamsNotifyEnabled())) return;
  const people = await store.listPeople();
  const person = people.find((p) => Number(p.id) === Number(backlog.assignee_person_id));
  const to = await emailForPerson(person);
  if (!to) return;
  await sendGenericNotificationEmail({
    to,
    subject: `C360 Backlog: ${backlog.ref_no} assigned to you`,
    category: 'Backlog',
    heading: 'A backlog item was assigned to you',
    recipientName: person.name,
    intro: `${actorName} assigned this backlog item to you.`,
    subjectTitle: backlog.title,
    details: [
      { label: 'Backlog', value: backlog.ref_no },
      levelDetail('Priority', backlog.priority),
      { label: 'Project', value: backlog.project_name },
    ],
    link: await linkedBacklogHref(store, backlog, person),
    ctaLabel: 'Open backlog',
  });
}

/** Notify creator when assignee (or anyone) changes status. */
export async function notifyBacklogStatusChanged(store, backlog, { actorUser, previousStatus } = {}) {
  const creatorId = backlog.created_by_user_id;
  if (!creatorId || Number(creatorId) === Number(actorUser?.id)) return;
  const prev = backlogStatusLabel(previousStatus);
  const next = backlogStatusLabel(backlog.status);
  const actorName = actorUser?.name || 'Assignee';
  await notifyInApp({
    user_id: creatorId,
    type: 'backlog_status',
    title: `${backlog.ref_no} → ${next}`,
    body: `${actorName} updated status from ${prev} to ${next}`,
    link: backlogLink(backlog.project_id, backlog.id),
    entity_type: 'backlog',
    entity_id: backlog.id,
  });
}

/** Notify creator, assignee, and @mentioned people on new comment. */
export async function notifyBacklogComment(store, backlog, comment, { actorUser, mentionedPersonIds = [] } = {}) {
  const link = backlogLink(backlog.project_id, backlog.id);
  const actorName = actorUser?.name || 'Someone';
  const preview = String(comment.body || '').slice(0, 120);
  const notifiedUsers = new Set();
  if (actorUser?.id) notifiedUsers.add(Number(actorUser.id));

  const people = await store.listPeople();
  const userFor = (personId) => userIdForPerson(people.find((p) => Number(p.id) === Number(personId)));

  const ping = async (userId, title, type = 'backlog_comment') => {
    const uid = Number(userId);
    if (!uid || notifiedUsers.has(uid)) return;
    notifiedUsers.add(uid);
    await notifyInApp({
      user_id: uid,
      type,
      title,
      body: `${actorName}: ${preview}`,
      link,
      entity_type: 'backlog',
      entity_id: backlog.id,
    });
  };

  for (const personId of mentionedPersonIds) {
    await ping(await userFor(personId), `Mentioned on ${backlog.ref_no}`, 'backlog_mention');
  }

  if (backlog.created_by_user_id) {
    await ping(backlog.created_by_user_id, `Comment on ${backlog.ref_no}`);
  }
  if (backlog.assignee_person_id) {
    await ping(await userFor(backlog.assignee_person_id), `Comment on ${backlog.ref_no}`);
  }
}

export function canPromoteBacklogToTask(backlog) {
  if (!backlog || backlog.task_id) return false;
  const st = normalizeBacklogStatus(backlog.status);
  return st !== 'closed';
}
