/** C360 Helpdesk is the system of record for client tickets. PMO only links to it. */

/** Staging address. Change it in Settings → Helpdesk when C360 goes live. */
export const DEFAULT_C360_URL = 'https://frontend-staging-2b5a03a1.up.railway.app';

/** System code, year, running number: EPBT-2026-00045 */
const C360_TICKET_NO = /^[A-Z][A-Z0-9]*-\d{4}-\d{5,}$/;

/** Same shape for form inputs, before the number is upper-cased. */
export const C360_TICKET_PATTERN = '\\s*[A-Za-z][A-Za-z0-9]*-[0-9]{4}-[0-9]{5,}\\s*';

/** Returns the canonical C360 number, or null when the value is not one. */
export function normalizeC360TicketNo(value) {
  const v = String(value ?? '').trim().replace(/^Ticket\s*#?\s*/i, '').toUpperCase();
  return C360_TICKET_NO.test(v) ? v : null;
}

/** Returns the address without a trailing slash, or '' when it is not a web address. */
export function normalizeC360BaseUrl(value) {
  const v = String(value ?? '').trim();
  if (!v) return '';
  try {
    const url = new URL(v);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/** C360 addresses tickets by an internal id PMO does not have, so open its list searched by number. */
export function c360TicketUrl(ticketNo, baseUrl) {
  const no = normalizeC360TicketNo(ticketNo);
  const base = normalizeC360BaseUrl(baseUrl);
  if (!no || !base) return null;
  return `${base}/tickets?queue=all&show=all&search=${encodeURIComponent(no)}`;
}
