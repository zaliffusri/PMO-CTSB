export { issueStatusLabel as statusLabel } from '../../lib/issueConstants.js';

export function helpdeskStageShortLabel(issue) {
  return issue.helpdesk_stage_label
    || (issue.helpdesk_stage === 'backlog' ? 'Promoted' : (issue.helpdesk_stage || issue.support_level || 'L1'));
}
