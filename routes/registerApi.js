/**
 * Central API route registration — keeps server.js focused on bootstrap only.
 */
import express from 'express';
import { authRouter } from './auth.js';
import { projectsRouter } from './projects.js';
import { clientsRouter } from './clients.js';
import { peopleRouter } from './people.js';
import { assignmentsRouter } from './assignments.js';
import { activitiesRouter } from './activities.js';
import { availabilityRouter } from './availability.js';
import { projectTasksRouter } from './projectTasks.js';
import { issuesRouter } from './issues.js';
import { notificationsRouter } from './notifications.js';
import { backlogsRouter } from './backlogs.js';
import { projectPhasesRouter } from './projectPhases.js';
import { workPackagesRouter } from './workPackages.js';
import { usersRouter } from './users.js';
import { settingsRouter, publicBrandingPayload } from './settings.js';
import { auditLogRouter } from './auditLog.js';
import { adminDbRouter } from './adminDb.js';
import { attachmentsRouter } from './attachments.js';
import { timeSessionsRouter } from './timeSessions.js';
import { pmoExtrasRouter } from './pmoExtras.js';
import { dashboardRouter } from './dashboard.js';
import { helpdeskPublicRouter } from './helpdeskPublic.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { enforceApiRbac } from '../middleware/rbacApi.js';
import { publicAppShellPayload } from '../lib/publicAppShell.js';

export { publicBrandingPayload };

export function registerApiRoutes(app, { jsonLimitAttachments = '4mb' } = {}) {
  app.use('/api/auth', authRouter);
  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.get('/api/app/public', async (req, res) => {
    res.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
    res.json(await publicAppShellPayload());
  });
  app.get('/api/settings/public', async (req, res) => {
    const shell = await publicAppShellPayload();
    res.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
    res.json(shell.branding);
  });

  app.use('/api/helpdesk-public', helpdeskPublicRouter);

  app.use('/api', requireAuth);
  app.use('/api', enforceApiRbac);

  app.use('/api/projects', projectsRouter);
  app.use('/api/clients', clientsRouter);
  app.use('/api/people', peopleRouter);
  app.use('/api/assignments', assignmentsRouter);
  app.use('/api/activities', activitiesRouter);
  app.use('/api/availability', availabilityRouter);
  app.use('/api/project-tasks', projectTasksRouter);
  app.use('/api/time-sessions', timeSessionsRouter);
  app.use('/api', pmoExtrasRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/issues', issuesRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/backlogs', backlogsRouter);
  app.use('/api/project-phases', projectPhasesRouter);
  app.use('/api/work-packages', workPackagesRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/audit-log', auditLogRouter);
  app.use('/api/admin/db', adminDbRouter);
  app.use('/api/attachments', express.json({ limit: jsonLimitAttachments }), attachmentsRouter);
}
