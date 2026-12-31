/** Canonical helpdesk ticket number: trimmed, Ticket # prefix removed, upper-cased. */
export function normalizeHelpdeskTicketNo(value) {
  const v = String(value ?? '').trim().replace(/^Ticket\s*#?\s*/i, '').trim().toUpperCase();
  return v || null;
}

export function ticketNosFromIssue(issue) {
  const out = [];
  const ticketNo = normalizeHelpdeskTicketNo(issue?.ticket_no);
  const external = normalizeHelpdeskTicketNo(issue?.external_ticket_ref);
  if (ticketNo) out.push(ticketNo);
  if (external && external !== ticketNo) out.push(external);
  return out;
}

export function issueUsesTicketNo(issue, ticketNo) {
  const wanted = normalizeHelpdeskTicketNo(ticketNo);
  if (!wanted) return false;
  return ticketNosFromIssue(issue).includes(wanted);
}

/** Recover ticket numbers from create/delete audit lines so a deleted number stays reserved. */
export function ticketNosFromAuditSummary(summary) {
  const text = String(summary || '').trim();
  const deleted = text.match(/^Deleted ticket\s+(.+?):\s/i);
  if (deleted) {
    const no = normalizeHelpdeskTicketNo(deleted[1]);
    return no ? [no] : [];
  }
  const created = text.match(/^Created issue\s+(\S+)/i);
  if (created) {
    const no = normalizeHelpdeskTicketNo(created[1].replace(/[,(].*$/, ''));
    return no ? [no] : [];
  }
  return [];
}
