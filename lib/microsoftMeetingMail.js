/**
 * Build a MIME meeting message that Outlook / Teams treat as a calendar invite
 * or cancellation. Sent with delegated Mail.Send from the assignee mailbox.
 */

function trim(v) {
  return v == null ? '' : String(v).trim();
}

function encodeHeaderWord(value) {
  const text = trim(value).replace(/[\r\n]+/g, ' ');
  if (!text) return '';
  if (/^[\x20-\x7E]*$/.test(text)) return text.replace(/"/g, '');
  return `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`;
}

function formatAddress(_name, email) {
  // Graph MIME sendMail rejects some display names (for example "|") as invalid recipients.
  return trim(email).toLowerCase();
}

function encodeSubject(value) {
  return encodeHeaderWord(value) || 'C360 activity';
}

function wrapBase64(value) {
  const raw = Buffer.from(String(value || ''), 'utf8').toString('base64');
  return raw.replace(/.{1,76}/g, (chunk) => `${chunk}\r\n`).trim();
}

/**
 * @param {'REQUEST'|'CANCEL'} method
 */
export function buildMeetingMime({
  fromEmail,
  fromName,
  toEmail,
  toName,
  subject,
  text,
  html,
  ics,
  method = 'REQUEST',
}) {
  const calMethod = String(method || 'REQUEST').toUpperCase() === 'CANCEL' ? 'CANCEL' : 'REQUEST';
  const mixed = `pmo_mixed_${Date.now().toString(36)}`;
  const alt = `pmo_alt_${Date.now().toString(36)}`;
  const plain = String(text || '').replace(/\r?\n/g, '\r\n');
  const rich = String(html || `<p>${plain}</p>`).replace(/\r?\n/g, '\r\n');
  const calendar = String(ics || '').replace(/\r?\n/g, '\r\n');

  return [
    `From: ${formatAddress(fromName, fromEmail)}`,
    `To: ${formatAddress(toName, toEmail)}`,
    `Subject: ${encodeSubject(subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${mixed}"`,
    '',
    `--${mixed}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    '',
    `--${alt}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    plain,
    `--${alt}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    rich,
    `--${alt}`,
    `Content-Type: text/calendar; charset=UTF-8; method=${calMethod}`,
    'Content-Class: urn:content-classes:calendarmessage',
    'Content-Transfer-Encoding: 8bit',
    '',
    calendar,
    `--${alt}--`,
    `--${mixed}`,
    'Content-Type: application/ics; name="invite.ics"',
    'Content-Disposition: attachment; filename="invite.ics"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(calendar),
    `--${mixed}--`,
    '',
  ].join('\r\n');
}
