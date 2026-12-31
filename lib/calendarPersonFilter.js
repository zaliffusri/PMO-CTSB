import { personIdForUser } from './permissions.js';

/** Roster id for the logged-in user: hard user_id first, then matching email. */
export function calendarPersonIdForUser(user, people = []) {
  const linked = personIdForUser(user, people);
  if (linked != null) return linked;
  const email = String(user?.email || '').trim().toLowerCase();
  if (!email) return null;
  const match = (people || []).find((p) => String(p.email || '').trim().toLowerCase() === email);
  return match?.id ?? null;
}

/** Default Person filter: logged-in roster id, or '' when the login is not linked. */
export function defaultCalendarPersonFilter(user, people = []) {
  const id = calendarPersonIdForUser(user, people);
  return id != null ? String(id) : '';
}

export function activityIncludesPerson(activity, personId, people = []) {
  if (personId == null || personId === '') return true;
  const wanted = Number(personId);
  if (!Number.isFinite(wanted)) return true;
  const ids = Array.isArray(activity?.person_ids) && activity.person_ids.length
    ? activity.person_ids
    : (activity?.person_id != null ? [activity.person_id] : []);
  if (ids.some((id) => Number(id) === wanted)) return true;
  const person = (people || []).find((p) => Number(p.id) === wanted);
  if (person?.user_id != null && ids.some((id) => Number(id) === Number(person.user_id))) return true;
  return false;
}
