import { normalizeModuleCode } from './epbtModules.js';
import { issueTicketNo } from './issueTicketNo.js';
import { suggestProjectShortCode } from './projectShortCode.js';
import {
  issueCategoryToBacklogType,
} from './backlogConstants.js';
import { helpdeskStageForIssue, backlogCategoryForIssue } from './issueWorkflow.js';
import { issueDescriptionWithDetails } from './issueCategoryFields.js';

export function normalizeBacklogRef(ref) {
  if (ref == null || ref === '') return null;
  const v = String(ref).trim().toUpperCase();
  return v || null;
}

export function cleanExternalTicketRef(value) {
  if (value == null || value === '') return null;
  let v = String(value).trim();
  if (!v) return null;
  v = v.replace(/^Ticket\s*#?\s*/i, '').trim();
  return v || null;
}

/** Safe uppercase token for backlog refs (letters/digits only). */
export function slugBacklogRefPart(value, fallback = 'X') {
  const s = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 24);
  return s || fallback;
}

/**
 * Backlog reference: MENU-PROJECTSHORTCODE-MODULE-0001
 * e.g. CUKAI-MBIP-CK-0001
 */
export function nextBacklogRefNo({
  backlogs = [],
  menu,
  projectShortCode,
  moduleCode = 'XXX',
} = {}) {
  const menuPart = slugBacklogRefPart(menu, 'GEN');
  const projectPart = slugBacklogRefPart(projectShortCode, 'PRJ');
  const modulePart = normalizeModuleCode(moduleCode);
  const prefix = `${menuPart}-${projectPart}-${modulePart}-`;
  const prefixUpper = prefix.toUpperCase();
  const nums = (backlogs || [])
    .map((b) => String(b?.ref_no || '').trim().toUpperCase())
    .filter((ref) => ref.startsWith(prefixUpper))
    .map((ref) => parseInt(ref.slice(prefixUpper.length), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
  const next = nums.length ? Math.max(...nums) + 1 : 1;
  return `${prefix}${String(next).padStart(4, '0')}`;
}

/** @deprecated Prefer nextBacklogRefNo — kept for callers that only pass module. */
export function nextModuleBacklogRef(backlogs = [], moduleCode = 'XXX', opts = {}) {
  return nextBacklogRefNo({
    backlogs,
    menu: opts.menu,
    projectShortCode: opts.projectShortCode,
    moduleCode,
  });
}

export function resolveBacklogRefForIssue(issue, backlogs = [], opts = {}) {
  const fromIssue = normalizeBacklogRef(issue?.backlog_ref);
  if (fromIssue) return fromIssue;
  return nextBacklogRefNo({
    backlogs,
    menu: opts.menu || 'HD',
    projectShortCode: opts.projectShortCode,
    moduleCode: issue?.module_code || opts.moduleCode,
  });
}

async function resolveProjectShortCode(store, projectId, issue = null) {
  let project = null;
  if (projectId != null && typeof store.findProjectById === 'function') {
    project = await store.findProjectById(+projectId).catch(() => null);
    const projectCode = String(project?.short_code || '').trim();
    if (projectCode) return projectCode;
  }
  if (issue?.client_short_code) return String(issue.client_short_code).trim();
  if (issue?.client_id && typeof store.findClientById === 'function') {
    const client = await store.findClientById(issue.client_id).catch(() => null);
    if (client?.short_code) return String(client.short_code).trim();
  }
  if (projectId != null && typeof store.getClientsForProject === 'function') {
    const clients = await store.getClientsForProject(+projectId).catch(() => []);
    const code = String(clients?.[0]?.short_code || '').trim();
    if (code) return code;
  }
  return suggestProjectShortCode(project?.name) || null;
}

export function backlogDescriptionFromIssue(issue) {
  const source = `[From helpdesk ${issueTicketNo(issue)} · ${helpdeskStageForIssue(issue).label}]`;
  return [issueDescriptionWithDetails(issue), source].filter(Boolean).join('\n\n');
}

export function buildBacklogPayloadFromIssue(issue, projectId) {
  return {
    project_id: projectId,
    title: issue.title,
    description: backlogDescriptionFromIssue(issue),
    item_type: issueCategoryToBacklogType(backlogCategoryForIssue(issue) || issue.category),
    source: 'helpdesk',
    status: 'open',
    priority: issue.priority,
    issue_id: issue.id,
    assignee_person_id: issue.assignee_person_id,
    module_code: issue.module_code || null,
    client_id: issue.client_id || null,
    external_ticket_ref: issue.external_ticket_ref || null,
  };
}

export async function syncIssueBacklogLink(store, issueId, backlogId, { projectId = null } = {}) {
  const issues = await store.listIssues();
  const backlogs = await store.listBacklogs();
  const issue = issues.find((i) => i.id === +issueId);
  const backlog = (backlogs || []).find((b) => b.id === +backlogId);
  if (!issue || !backlog) return { linked: false };

  const issuePatch = { backlog_ref: backlog.ref_no };
  const resolvedProject = projectId || backlog.project_id || issue.project_id;
  if (resolvedProject && Number(issue.project_id || 0) !== Number(resolvedProject)) issuePatch.project_id = resolvedProject;

  const backlogPatch = { issue_id: issue.id };
  if (!backlog.client_id && issue.client_id) backlogPatch.client_id = issue.client_id;
  if (!backlog.module_code && issue.module_code) backlogPatch.module_code = issue.module_code;
  if (!backlog.external_ticket_ref && issue.external_ticket_ref) {
    backlogPatch.external_ticket_ref = issue.external_ticket_ref;
  }
  if (resolvedProject && !backlog.project_id) backlogPatch.project_id = resolvedProject;

  await store.updateIssue(issue.id, issuePatch);
  await store.updateBacklog(backlog.id, backlogPatch);
  const freshBacklogs = await store.listBacklogs();
  return {
    linked: true,
    issueId: issue.id,
    backlogId: backlog.id,
    backlog: freshBacklogs.find((b) => b.id === backlog.id),
  };
}

export async function tryLinkIssueToBacklogByRef(store, issueId) {
  const issues = await store.listIssues();
  const issue = issues.find((i) => i.id === +issueId);
  if (!issue) return null;

  const byIssue = await store.findBacklogByIssueId(issue.id);
  if (byIssue) {
    if (issue.backlog_ref !== byIssue.ref_no) {
      await store.updateIssue(issue.id, { backlog_ref: byIssue.ref_no });
    }
    return byIssue;
  }

  if (issue.backlog_ref) {
    const backlog = await store.findBacklogByRefNo(issue.backlog_ref);
    if (backlog) {
      await syncIssueBacklogLink(store, issue.id, backlog.id);
      const backlogs = await store.listBacklogs();
      return backlogs.find((b) => b.id === backlog.id);
    }
  }

  if (issue.external_ticket_ref) {
    const backlog = await store.findBacklogByExternalTicketRef(issue.external_ticket_ref);
    if (backlog && !backlog.issue_id) {
      await syncIssueBacklogLink(store, issue.id, backlog.id);
      const backlogs = await store.listBacklogs();
      return backlogs.find((b) => b.id === backlog.id);
    }
  }

  return null;
}

export async function tryLinkBacklogToIssueByRef(store, backlogId) {
  const backlogs = await store.listBacklogs();
  const backlog = (backlogs || []).find((b) => b.id === +backlogId);
  if (!backlog) return null;
  if (backlog.issue_id) {
    const issues = await store.listIssues();
    return issues.find((i) => i.id === backlog.issue_id) || null;
  }

  if (backlog.external_ticket_ref) {
    const issue = await store.findIssueByExternalTicketRef(backlog.external_ticket_ref);
    if (issue) {
      await syncIssueBacklogLink(store, issue.id, backlog.id);
      const issues = await store.listIssues();
      return issues.find((i) => i.id === issue.id);
    }
  }

  const issues = await store.listIssues();
  const issueByRef = (issues || []).find(
    (i) => normalizeBacklogRef(i.backlog_ref) === normalizeBacklogRef(backlog.ref_no),
  );
  if (issueByRef) {
    await syncIssueBacklogLink(store, issueByRef.id, backlog.id);
    const freshIssues = await store.listIssues();
    return freshIssues.find((i) => i.id === issueByRef.id);
  }

  return null;
}

/**
 * Link helpdesk issue to backlog — reuse existing row when PBLID/BUGID or No Tiket matches.
 */
export async function promoteIssueToBacklog(store, issueId, projectId, { createdByUserId = null, assigneePersonId = null } = {}) {
  const issues = await store.listIssues();
  const issue = issues.find((i) => i.id === +issueId);
  if (!issue) throw new Error('Issue not found');

  const assigneeId = assigneePersonId != null && assigneePersonId !== '' ? +assigneePersonId : null;
  if (!assigneeId) throw new Error('assignee_person_id is required when promoting to backlog');

  const applyAssignee = async (backlogId, issuePatch = {}, backlogPatch = {}) => {
    await store.updateBacklog(backlogId, { assignee_person_id: assigneeId, ...backlogPatch });
    await store.updateIssue(issue.id, { assignee_person_id: assigneeId, ...issuePatch });
  };

  const existing = await store.findBacklogByIssueId(issue.id);
  if (existing) {
    await applyAssignee(existing.id);
    const freshBacklogs = await store.listBacklogs();
    return { backlog: freshBacklogs.find((b) => b.id === existing.id), created: false, linked: true };
  }

  if (projectId) {
    const byRef = issue.backlog_ref ? await store.findBacklogByRefNo(issue.backlog_ref) : null;
    const candidate = byRef || (issue.external_ticket_ref
      ? await store.findBacklogByExternalTicketRef(issue.external_ticket_ref)
      : null);
    if (candidate?.task_id && (byRef || !candidate.issue_id) && Number(candidate.project_id) !== Number(projectId)) {
      throw new Error(`Backlog ${candidate.ref_no} already has a task in another project`);
    }
  }

  const linked = await tryLinkIssueToBacklogByRef(store, issue.id);
  if (linked) {
    const issuePatch = { status: 'in_progress' };
    const backlogPatch = {};
    if (projectId) {
      issuePatch.project_id = projectId;
      if (Number(linked.project_id) !== Number(projectId)) {
        backlogPatch.project_id = projectId;
        backlogPatch.work_package_id = null;
      }
    }
    await applyAssignee(linked.id, issuePatch, backlogPatch);
    const freshBacklogs = await store.listBacklogs();
    return {
      backlog: freshBacklogs.find((b) => b.id === linked.id),
      created: false,
      linked: true,
    };
  }

  const allBacklogs = await store.listBacklogs();
  const projectShortCode = await resolveProjectShortCode(store, projectId, issue);
  const refNo = resolveBacklogRefForIssue(issue, allBacklogs, { projectShortCode, menu: 'HD' });
  const existingByRef = await store.findBacklogByRefNo(refNo);
  if (existingByRef) {
    await syncIssueBacklogLink(store, issue.id, existingByRef.id, { projectId });
    await applyAssignee(existingByRef.id, { status: 'in_progress' });
    const freshBacklogs = await store.listBacklogs();
    return {
      backlog: freshBacklogs.find((b) => b.id === existingByRef.id),
      created: false,
      linked: true,
    };
  }

  const payload = buildBacklogPayloadFromIssue(issue, projectId);
  payload.ref_no = refNo;
  payload.assignee_person_id = assigneeId;
  if (createdByUserId != null) payload.created_by_user_id = +createdByUserId;
  const backlogSaved = await store.addBacklog(payload);
  const backlogId = backlogSaved?.id ?? backlogSaved;
  await store.updateIssue(issue.id, {
    backlog_ref: refNo,
    project_id: projectId,
    status: 'in_progress',
    assignee_person_id: assigneeId,
  });
  const freshBacklogs = await store.listBacklogs();
  return {
    backlog: freshBacklogs.find((b) => Number(b.id) === Number(backlogId)),
    created: true,
    linked: true,
  };
}
