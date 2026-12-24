import { Router } from 'express';
import { store } from '../db/store.js';

export const dashboardRouter = Router();

dashboardRouter.get('/home', async (req, res) => {
  const [projects, tasks, issues, backlogs] = await Promise.all([
    store.listProjects(),
    store.listProjectTasks(),
    store.listIssues(),
    store.listBacklogs(),
  ]);

  res.json({ projects, tasks, issues, backlogs });
});