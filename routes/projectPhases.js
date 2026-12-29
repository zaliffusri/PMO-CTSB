import { Router } from 'express';
import { store } from '../db/store.js';
import {
  PHASE_STATUS_SET,
  PAYMENT_STATUS_SET,
  templateForClassification,
  phaseStatusLabel,
} from '../lib/phaseConstants.js';
import { buildMaintenanceRenewals } from '../lib/financeRenewals.js';
import { canCreateProject, canViewFinance } from '../lib/permissions.js';
import { persistStore } from '../lib/storeSync.js';
import { getVisibleProjectIdSet, canAccessProject, filterByProjectScope } from '../lib/projectScope.js';
import { logProjectActivity } from '../lib/projectActivity.js';
import { todayIso } from '../lib/pmoMetrics.js';

export const projectPhasesRouter = Router();

async function enrichPhase(phase, preloaded = null) {
  const projects = preloaded?.projects ?? await store.listProjects();
  const workPackages = preloaded?.workPackages ?? (
    phase.project_id != null
      ? await store.listWorkPackages(phase.project_id)
      : await store.listWorkPackages()
  );
  const backlogs = preloaded?.backlogs ?? (
    phase.project_id != null
      ? await store.listBacklogs({ project_id: phase.project_id })
      : await store.listBacklogs()
  );
  const project = projects.find((p) => Number(p.id) === Number(phase.project_id));
  const wp = phase.work_package_id
    ? workPackages.find((w) => Number(w.id) === Number(phase.work_package_id))
    : null;
  const backlogCount = backlogs.filter((b) => Number(b.phase_id) === Number(phase.id)).length;
  return {
    ...phase,
    project_name: project?.name ?? null,
    project_classification: project?.classification ?? null,
    project_engagement_type: project?.engagement_type ?? null,
    work_package_name: wp?.name ?? null,
    work_package_classification: wp?.classification ?? null,
    backlog_count: backlogCount,
  };
}

async function loadPhaseMetaContext(projectId = null) {
  const pid = Number.isFinite(projectId) ? projectId : null;
  const backlogFilters = pid != null
    ? { project_id: pid, columns: 'id,phase_id,work_package_id' }
    : { columns: 'id,phase_id,work_package_id,project_id' };

  const [projects, workPackages, backlogs] = await Promise.all([
    pid != null && typeof store.findProjectById === 'function'
      ? store.findProjectById(pid, { includeCover: false }).then((p) => (p ? [p] : [])).catch(() => [])
      : store.listProjects().catch(() => []),
    store.listWorkPackages(pid ?? undefined, { columns: 'id,name,classification,project_id' }).catch(() => []),
    store.listBacklogs(backlogFilters).catch(() => []),
  ]);
  return { projects, workPackages, backlogs };
}

projectPhasesRouter.get('/finance-summary', async (req, res) => {
  if (!canViewFinance(req.user)) {
    return res.status(403).json({ error: 'Finance access required' });
  }
  const [ctx, phaseRows] = await Promise.all([
    loadPhaseMetaContext(),
    store.listProjectPhases(),
  ]);
  const phases = await Promise.all(phaseRows.map((p) => enrichPhase(p, ctx)));
  const readyToBill = phases.filter(
    (p) => p.status === 'completed'
      && p.payment_status === 'pending'
      && p.payment_amount != null
      && +p.payment_amount > 0,
  );
  const invoiced = phases.filter((p) => p.payment_status === 'invoiced');
  const paid = phases.filter((p) => p.payment_status === 'paid');
  const byProject = {};
  const byWorkPackage = {};
  for (const p of phases) {
    if (!byProject[p.project_id]) {
      const project = ctx.projects.find((pr) => pr.id === p.project_id);
      byProject[p.project_id] = {
        project_id: p.project_id,
        project_name: project?.name,
        client_name: project?.client_name,
        classification: project?.classification,
        engagement_type: project?.engagement_type,
        current_phase: null,
        phases: [],
        work_packages: [],
        total_contract: 0,
        total_paid: 0,
        total_invoiced: 0,
      };
    }
    byProject[p.project_id].phases.push(p);
    if (p.work_package_id) {
      if (!byWorkPackage[p.work_package_id]) {
        const wp = ctx.workPackages.find((w) => w.id === p.work_package_id);
        byWorkPackage[p.work_package_id] = {
          work_package_id: p.work_package_id,
          work_package_name: wp?.name || p.work_package_name,
          classification: wp?.classification || p.work_package_classification,
          project_id: p.project_id,
          project_name: p.project_name,
          current_phase: null,
          phases: [],
          total_contract: 0,
          total_paid: 0,
          total_invoiced: 0,
        };
        if (!byProject[p.project_id].work_packages.some((w) => w.work_package_id === p.work_package_id)) {
          byProject[p.project_id].work_packages.push(byWorkPackage[p.work_package_id]);
        }
      }
      byWorkPackage[p.work_package_id].phases.push(p);
    }
    if (p.payment_amount) {
      const amt = +p.payment_amount || 0;
      byProject[p.project_id].total_contract += amt;
      if (p.payment_status === 'paid') byProject[p.project_id].total_paid += amt;
      if (p.payment_status === 'invoiced') byProject[p.project_id].total_invoiced += amt;
    }
    if (p.status === 'in_progress') {
      byProject[p.project_id].current_phase = p.name;
      if (p.work_package_id && byWorkPackage[p.work_package_id]) {
        byWorkPackage[p.work_package_id].current_phase = p.name;
      }
    }
  }
  for (const row of Object.values(byWorkPackage)) {
    if (!row.current_phase) {
      const active = row.phases.find((ph) => ph.status === 'in_progress')
        || row.phases.find((ph) => ph.status === 'pending');
      row.current_phase = active?.name || row.phases[row.phases.length - 1]?.name || '—';
    }
    row.phases.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    for (const ph of row.phases) {
      const amt = +ph.payment_amount || 0;
      row.total_contract += amt;
      if (ph.payment_status === 'paid') row.total_paid += amt;
      if (ph.payment_status === 'invoiced') row.total_invoiced += amt;
    }
  }
  for (const row of Object.values(byProject)) {
    if (!row.current_phase) {
      const active = row.phases.find((ph) => ph.status === 'in_progress')
        || row.phases.find((ph) => ph.status === 'pending');
      row.current_phase = active?.name || row.phases[row.phases.length - 1]?.name || '—';
    }
    row.phases.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    row.work_packages.sort((a, b) => (a.work_package_name || '').localeCompare(b.work_package_name || ''));
  }
  res.json({
    ready_to_bill: readyToBill,
    invoiced,
    paid: paid.sort((a, b) => String(b.paid_date || '').localeCompare(String(a.paid_date || ''))),
    maintenance_renewals: buildMaintenanceRenewals(
      ctx.projects,
      phases,
      ctx.workPackages,
    ),
    work_packages: Object.values(byWorkPackage).sort((a, b) =>
      (a.project_name || '').localeCompare(b.project_name || '') ||
      (a.work_package_name || '').localeCompare(b.work_package_name || '')),
    projects: Object.values(byProject).sort((a, b) => (a.project_name || '').localeCompare(b.project_name || '')),
  });
});

projectPhasesRouter.get('/', async (req, res) => {
  try {
    const projectId = req.query.project_id ? +req.query.project_id : null;
    const workPackageId = req.query.work_package_id ? +req.query.work_package_id : null;
    const scopedProjectId = Number.isFinite(projectId) ? projectId : null;

    const visible = await getVisibleProjectIdSet(store, req.user);
    if (scopedProjectId != null && !canAccessProject(req.user, scopedProjectId, visible)) return res.json([]);
    const [ctx, phaseRows] = await Promise.all([
      loadPhaseMetaContext(scopedProjectId),
      scopedProjectId != null
        ? store.listProjectPhases(scopedProjectId)
        : store.listProjectPhases(),
    ]);

    let list = await Promise.all(filterByProjectScope(phaseRows, visible).map((p) => enrichPhase(p, ctx)));
    if (workPackageId) list = list.filter((p) => Number(p.work_package_id) === workPackageId);
    if (!canViewFinance(req.user) && !canCreateProject(req.user)) {
      list = list.map((p) => ({ ...p, payment_amount: null, invoice_no: null, invoice_date: null, paid_date: null }));
    }
    list.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    res.json(list);
  } catch (e) {
    console.error('project-phases GET failed', e);
    const msg = String(e?.message || e || '');
    if (/does not exist|schema cache|PGRST204/i.test(msg)) {
      return res.json([]);
    }
    res.status(500).json({ error: e?.message || 'Failed to load project phases' });
  }
});

projectPhasesRouter.post('/init-template', async (req, res) => {
  if (!canCreateProject(req.user)) {
    return res.status(403).json({ error: 'Only PMO can initialize phases' });
  }
  const projectId = req.body?.project_id ? +req.body.project_id : null;
  const workPackageId = req.body?.work_package_id ? +req.body.work_package_id : null;
  if (!projectId) return res.status(400).json({ error: 'project_id is required' });
  const projects = await store.listProjects();
  const project = projects.find((p) => p.id === projectId);
  if (!project) return res.status(404).json({ error: 'Project not found' });

  const projectPackages = await store.listWorkPackages(projectId);
  if (projectPackages.length > 0 && !workPackageId) {
    return res.status(400).json({
      error: 'This project uses work packages. Initialize delivery phases on each work package instead.',
    });
  }

  let classification = project.classification;
  if (workPackageId) {
    const wp = projectPackages.find((w) => w.id === workPackageId);
    if (!wp) return res.status(404).json({ error: 'Work package not found' });
    classification = wp.classification;
    const existingForPackage = (await store.listProjectPhases(projectId))
      .filter((p) => p.work_package_id === workPackageId);
    if (existingForPackage.length > 0) {
      return res.status(400).json({ error: 'This work package already has phases' });
    }
  } else {
    const existing = await store.listProjectPhases(projectId);
    if (existing.length > 0) {
      return res.status(400).json({ error: 'Project already has phases. Delete or edit existing phases first.' });
    }
  }

  const template = templateForClassification(classification);
  const ids = await store.initProjectPhasesFromTemplate(projectId, template, workPackageId || null);
  const allPhases = await store.listProjectPhases(projectId);
  const phases = await Promise.all(
    ids.map((id) => enrichPhase(allPhases.find((p) => p.id === id))),
  );
  await store.appendAuditLog(req.user, {
    action: 'create',
    target_type: 'project_phases',
    target_id: projectId,
    summary: `Initialized ${phases.length} delivery phases for ${project.name}`,
  });
  if (!(await persistStore(res))) return;
  res.status(201).json(phases);
});

projectPhasesRouter.post('/', async (req, res) => {
  if (!canCreateProject(req.user)) {
    return res.status(403).json({ error: 'Only PMO can create phases' });
  }
  const body = req.body || {};
  if (!body.project_id || !body.name) {
    return res.status(400).json({ error: 'project_id and name are required' });
  }
  const projectId = +body.project_id;
  const workPackageId = body.work_package_id != null && body.work_package_id !== ''
    ? +body.work_package_id
    : null;
  const projectPackages = await store.listWorkPackages(projectId).catch(() => []);
  if (projectPackages.length > 0) {
    if (!workPackageId) {
      return res.status(400).json({ error: 'work_package_id is required when the project has work packages' });
    }
    const wp = projectPackages.find((w) => Number(w.id) === workPackageId);
    if (!wp) return res.status(404).json({ error: 'Work package not found' });
  }

  const id = await store.addProjectPhase({
    project_id: projectId,
    work_package_id: workPackageId,
    name: String(body.name).trim(),
    phase_key: body.phase_key || 'custom',
    sort_order: body.sort_order != null ? +body.sort_order : 99,
    status: PHASE_STATUS_SET.has(body.status) ? body.status : 'pending',
    target_date: body.target_date || null,
    completed_date: body.completed_date || (body.status === 'completed' ? todayIso() : null),
    progress_percent: body.status === 'completed' ? 100 : body.progress_percent != null ? +body.progress_percent : 0,
    payment_amount: body.payment_amount != null && body.payment_amount !== '' ? +body.payment_amount : null,
    payment_currency: body.payment_currency || 'MYR',
    invoice_no: body.invoice_no || null,
    invoice_date: body.invoice_date || null,
    paid_date: body.paid_date || null,
    payment_status: PAYMENT_STATUS_SET.has(body.payment_status) ? body.payment_status : 'pending',
    notes: body.notes || null,
  });
  await logProjectActivity(store, projectId, req.user, `Added milestone “${String(body.name).trim()}”`);
  if (!(await persistStore(res))) return;
  const phases = await store.listProjectPhases(projectId);
  res.status(201).json(await enrichPhase(phases.find((p) => p.id === id)));
});

projectPhasesRouter.put('/:id', async (req, res) => {
  const id = +req.params.id;
  const allPhases = await store.listProjectPhases();
  const cur = allPhases.find((p) => p.id === id);
  if (!cur) return res.status(404).json({ error: 'Phase not found' });
  const canFinance = canViewFinance(req.user);
  const canPmo = canCreateProject(req.user);
  if (!canFinance && !canPmo) {
    return res.status(403).json({ error: 'PMO or Finance access required' });
  }
  const body = req.body || {};
  const patch = {};
  if (canPmo) {
    if (body.name != null) {
      patch.name = String(body.name).trim();
      if (!patch.name) return res.status(400).json({ error: 'Milestone name is required' });
    }
    if (body.status != null && PHASE_STATUS_SET.has(body.status)) patch.status = body.status;
    if (body.target_date !== undefined) patch.target_date = body.target_date || null;
    if (body.completed_date !== undefined) patch.completed_date = body.completed_date || null;
    if (body.progress_percent != null) patch.progress_percent = Math.min(100, Math.max(0, +body.progress_percent || 0));
    if (patch.status === 'completed') {
      patch.progress_percent = 100;
    } else if (patch.status && cur.status === 'completed') {
      if (patch.progress_percent == null || patch.progress_percent >= 100) {
        patch.progress_percent = patch.status === 'pending' ? 0 : 90;
      }
      if (patch.completed_date === undefined) patch.completed_date = null;
    } else if (patch.status === 'pending' && patch.progress_percent == null) {
      patch.progress_percent = 0;
    } else if (!patch.status && patch.progress_percent != null) {
      if (patch.progress_percent >= 100) patch.status = 'completed';
      else if (cur.status === 'completed') {
        patch.status = patch.progress_percent > 0 ? 'in_progress' : 'pending';
        if (patch.completed_date === undefined) patch.completed_date = null;
      } else if (cur.status === 'pending' && patch.progress_percent > 0) patch.status = 'in_progress';
    }
    if (body.notes !== undefined) patch.notes = body.notes || null;
    if (body.sort_order != null) patch.sort_order = +body.sort_order;
    if (body.work_package_id !== undefined) {
      const wpId = body.work_package_id != null && body.work_package_id !== '' ? +body.work_package_id : null;
      if (wpId != null) {
        const wp = await store.findWorkPackageById(wpId);
        if (!wp || Number(wp.project_id) !== Number(cur.project_id)) {
          return res.status(400).json({ error: 'Phase not found in this project' });
        }
      }
      patch.work_package_id = wpId;
    }
  }
  if (canFinance || canPmo) {
    if (body.payment_amount !== undefined) {
      patch.payment_amount = body.payment_amount != null && body.payment_amount !== '' ? +body.payment_amount : null;
    }
    if (body.payment_currency != null) patch.payment_currency = body.payment_currency;
    if (body.invoice_no !== undefined) patch.invoice_no = body.invoice_no || null;
    if (body.invoice_date !== undefined) patch.invoice_date = body.invoice_date || null;
    if (body.paid_date !== undefined) patch.paid_date = body.paid_date || null;
    if (body.payment_status != null && PAYMENT_STATUS_SET.has(body.payment_status)) {
      patch.payment_status = body.payment_status;
      if (body.payment_status === 'paid' && body.paid_date === undefined && !cur.paid_date) {
        patch.paid_date = todayIso();
      }
      if (body.payment_status === 'invoiced' && body.invoice_date === undefined && !cur.invoice_date) {
        patch.invoice_date = todayIso();
      }
      if (cur.payment_status === 'paid' && body.payment_status !== 'paid' && body.paid_date === undefined) {
        patch.paid_date = null;
      }
    }
  }
  await store.updateProjectPhase(id, patch);
  if (patch.status && patch.status !== cur.status) {
    await logProjectActivity(store, cur.project_id, req.user,
      `Milestone “${patch.name || cur.name}”: ${phaseStatusLabel(cur.status)} → ${phaseStatusLabel(patch.status)}`);
  }
  if (!(await persistStore(res))) return;
  const updated = (await store.listProjectPhases(cur.project_id)).find((p) => p.id === id);
  res.json(await enrichPhase(updated));
});

projectPhasesRouter.delete('/:id', async (req, res) => {
  try {
    if (!canCreateProject(req.user)) return res.status(403).json({ error: 'Only PMO can delete milestones' });
    const id = +req.params.id;
    const cur = (await store.listProjectPhases()).find((p) => Number(p.id) === id);
    if (!cur) return res.status(404).json({ error: 'Milestone not found' });
    if (cur.payment_status === 'paid' || cur.payment_status === 'invoiced') {
      return res.status(400).json({ error: 'Invoiced or paid milestones cannot be deleted. Change the payment status first.' });
    }
    await store.deleteProjectPhase(id);
    await logProjectActivity(store, cur.project_id, req.user, `Deleted milestone “${cur.name}”`);
    await store.appendAuditLog(req.user, {
      action: 'delete',
      target_type: 'project_phases',
      target_id: id,
      summary: `Deleted milestone "${cur.name}"`,
    });
    if (!(await persistStore(res))) return;
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e?.message || 'Failed to delete milestone' });
  }
});
