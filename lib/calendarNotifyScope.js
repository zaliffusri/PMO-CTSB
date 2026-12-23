import { extractEmailsFromText } from './scheduleEmailUtils.js';

/** Edit-time notify scope: `all` current recipients, or `new` newly added only. */
export function calendarNotifyScope(value) {
  return String(value || 'all').trim().toLowerCase() === 'new' ? 'new' : 'all';
}

export function newlyAddedIds(previousIds, nextIds) {
  const previous = new Set((previousIds || []).map((id) => Number(id)).filter((id) => Number.isFinite(id)));
  return [...new Set((nextIds || []).map((id) => Number(id)).filter((id) => Number.isFinite(id) && !previous.has(id)))];
}

export function newlyAddedGuestEmails(previousGuestText, nextGuestText) {
  const previous = new Set(
    (Array.isArray(previousGuestText) ? previousGuestText : [previousGuestText])
      .flatMap((text) => extractEmailsFromText(text)),
  );
  return extractEmailsFromText(nextGuestText).filter((email) => !previous.has(email));
}
