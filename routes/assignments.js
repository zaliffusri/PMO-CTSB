import { Router } from 'express';
import { store } from '../db/store.js';
import { isMailerConfigured, isTeamsNotifyEnabled, sendAssignmentEmail } from '../lib/mailer.js';
import { notifyPersonInApp } from '../lib/notifyUser.js';
import { normalizeProjectAssignmentRole, PROJECT_ASSIGNMENT_ROLES } from '../lib/projectConstants.js';
import { canCreateProject } from '../lib/permissions.js';
import { logProjectActivity } from '../lib/projectActivity.js';

export const assignmentsRouter = Router();

assignmentsRouter.use((req, res, next) => {
  if (req.method !== 'GET' && !canCreateProject(req.user)) {
    return res.status(403).json({ error: 'Only PMO can manage project teams' });
  }
  next();
});

function normalizePersonName(s) {
  return String(s || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** Team member row, or synthetic from app user when person_id matches a user id (legacy / sync). */
async function resolvePersonForAssignment(personId) {
  const people = await store.listPeople();
  const p = people.find((x) => x.id === personId);
  if (p) return p;
  const u = await store.findUserById(personId);
  if (u) return { id: personId, name: u.name, email: u.email || null };
  return null;
}

/**
 * Resolve where to send assignment mail: team email, then user account by email, then by normalized name.
 */
async function resolveAssigneeEmail(person) {
  if (!person) return '';
  const direct = String(person.email || '').trim();
  if (direct) return direct;

  const nm = normalizePersonName(person.name);
  if (nm) {
    const users = await store.listUsers();
    const u = users.find((x) => normalizePersonName(x.name) === nm);
    if (u?.email) return String(u.email).trim();
  }
  return '';
}

/** @returns {'sent'|'no_recipient'|'smtp_not_configured'|'failed'} */
async function notifyAssignmentEmail({ person, project, roleInProject, actorName, action }) {
  if (!(await isTeamsNotifyEnabled()) && !(await isMailerConfigured())) {
    console.warn('assignments: SMTP not configured; assignment email skipped');
    return 'smtp_not_configured';
  }
  const recipient = await resolveAssigneeEmail(person);
  if (!recipient) {
    const label = person?.name || person?.email || 'assignee';
    console.warn(
      `assignments: no recipient email for "${label}" — add email on Team or ensure a system user has the same name as the team member`,
    );
    return 'no_recipient';
  }
  try {
    await sendAssignmentEmail({
      to: recipient,
      personName: person?.name,
      projectName: project?.name || String(project?.id || ''),
      projectId: project?.id,
      roleInProject,
      assignedBy: actorName,
      action,
    });
    console.info(`assignments: assignment email sent to ${recipient}`);
    return 'sent';
  } catch (e) {
    console.warn(`assignments: failed to send notification email (${e.message})`);
    return 'failed';
  }
}

assignmentsRouter.get('/', async (req, res) => {
  const projectId = req.query.project_id ? +req.query.project_id : null;
  const personId = req.query.person_id ? +req.query.person_id : null;
  const [assignments, people, projects] = await Promise.all([
    store.listAssignments(),
    store.listPeople(),
    store.listProjects(),
  ]);
  let rows = assignments.map(pa => {
    const person = people.find(p => p.id === pa.person_id);
    const project = projects.find(p => p.id === pa.project_id);
    return { ...pa, person_name: person?.name, project_name: project?.name };
  });
  if (projectId) rows = rows.filter(r => r.project_id === projectId);
  if (personId) rows = rows.filter(r => r.person_id === personId);
  rows.sort((a, b) => a.project_id - b.project_id || (people.find(p => p.id === a.person_id)?.name || '').localeCompare(people.find(p => p.id === b.person_id)?.name || ''));
  res.json(rows);
});

assignmentsRouter.post('/', async (req, res) => {
  const { project_id, person_id, role_in_project, allocation_percent } = req.body;
  if (!project_id || !person_id) {
    return res.status(400).json({ error: 'project_id and person_id are required' });
  }
  const normalizedRole = normalizeProjectAssignmentRole(role_in_project, { allowCustom: true });
  if (!normalizedRole) {
    return res.status(400).json({
      error: `Role in project is required. Choose one of: ${PROJECT_ASSIGNMENT_ROLES.join(', ')}, or enter a custom role.`,
    });
  }
  try {
    const id = await store.addAssignment({
      project_id: +project_id,
      person_id: +person_id,
      role_in_project: normalizedRole,
      allocation_percent: allocation_percent ?? 100,
    });
    const assignments = await store.listAssignments();
    const pa = assignments.find(a => a.id === id);
    const person = await resolvePersonForAssignment(pa.person_id);
    const projects = await store.listProjects();
    const project = projects.find(p => p.id === pa.project_id);
    await store.appendAuditLog(req.user, {
      action: 'create',
      target_type: 'assignment',
      target_id: id,
      summary: `Assigned ${person?.name || 'member'} to project "${project?.name || pa.project_id}"`,
    });
    try {
      await store.persistAssignmentsToSupabase();
    } catch (e) {
      console.error('assignments POST persistAssignmentsToSupabase failed', e);
      return res.status(500).json({ error: e.message || 'Failed to save assignment to database' });
    }
    store.persistToSupabase().catch((err) => console.warn('assignments POST full persist:', err.message));
    await logProjectActivity(store, pa.project_id, req.user,
      `Added ${person?.name || 'member'} to the team as ${pa.role_in_project}`);
    const email_notification = await notifyAssignmentEmail({
      person,
      project,
      roleInProject: pa.role_in_project,
      actorName: req.user?.name || req.user?.email || '',
      action: 'assigned',
    });
    await notifyPersonInApp(pa.person_id, {
      type: 'project_assigned',
      title: `Added to project: ${project?.name || 'Project'}`,
      body: [
        pa.role_in_project ? `Role: ${pa.role_in_project}` : null,
        req.user?.name ? `By ${req.user.name}` : null,
      ].filter(Boolean).join(' · ') || null,
      link: `/projects/${pa.project_id}?tab=people`,
      entity_type: 'project',
      entity_id: pa.project_id,
    });
    res.status(201).json({
      ...pa,
      person_name: person?.name,
      project_name: project?.name,
      email_notification,
    });
  } catch (e) {
    if (e.code === 'DUPLICATE') {
      return res.status(409).json({ error: 'Person is already assigned to this project' });
    }
    throw e;
  }
});

assignmentsRouter.delete('/:id', async (req, res) => {
  const id = +req.params.id;
  const assignments = await store.listAssignments();
  const existing = assignments.find(a => a.id === id);
  if (!existing) return res.status(404).json({ error: 'Assignment not found' });
  await store.deleteAssignment(id);
  try {
    await store.persistAssignmentsToSupabase();
  } catch (e) {
    console.error('assignments DELETE persistAssignmentsToSupabase failed', e);
    return res.status(500).json({ error: e.message || 'Failed to save to database' });
  }
  store.persistToSupabase().catch((err) => console.warn('assignments DELETE full persist:', err.message));
  const person = await resolvePersonForAssignment(existing.person_id);
  await logProjectActivity(store, existing.project_id, req.user, `Removed ${person?.name || 'member'} from the team`);
  res.status(204).send();
});

assignmentsRouter.put('/:id', async (req, res) => {
  const { role_in_project, allocation_percent } = req.body;
  const id = +req.params.id;
  const assignments = await store.listAssignments();
  const existing = assignments.find(a => a.id === id);
  if (!existing) return res.status(404).json({ error: 'Assignment not found' });
  let nextRole = existing.role_in_project;
  if (role_in_project !== undefined) {
    const normalizedRole = normalizeProjectAssignmentRole(role_in_project, { allowCustom: true });
    if (role_in_project != null && String(role_in_project).trim() && !normalizedRole) {
      return res.status(400).json({
        error: `Invalid role. Choose a listed role or enter a custom name.`,
      });
    }
    nextRole = normalizedRole;
  }
  await store.updateAssignment(id, {
    role_in_project: nextRole,
    allocation_percent: allocation_percent ?? existing.allocation_percent,
  });
  const updatedAssignments = await store.listAssignments();
  const pa = updatedAssignments.find(a => a.id === id);
  const person = await resolvePersonForAssignment(pa.person_id);
  const projects = await store.listProjects();
  const project = projects.find(p => p.id === pa.project_id);
  await store.appendAuditLog(req.user, {
    action: 'update',
    target_type: 'assignment',
    target_id: id,
    summary: `Updated assignment: ${person?.name || 'member'} ↔ "${project?.name || pa.project_id}"`,
  });
  try {
    await store.persistAssignmentsToSupabase();
  } catch (e) {
    console.error('assignments PUT persistAssignmentsToSupabase failed', e);
    return res.status(500).json({ error: e.message || 'Failed to save to database' });
  }
  store.persistToSupabase().catch((err) => console.warn('assignments PUT full persist:', err.message));
  if (pa.role_in_project !== existing.role_in_project) {
    await logProjectActivity(store, pa.project_id, req.user,
      `Changed ${person?.name || 'member'}'s role to ${pa.role_in_project || 'Member'}`);
  }
  const email_notification = await notifyAssignmentEmail({
    person,
    project,
      roleInProject: pa.role_in_project,
      actorName: req.user?.name || req.user?.email || '',
      action: 'updated',
  });
  res.json({ ...pa, person_name: person?.name, project_name: project?.name, email_notification });
});
