import { templateForClassification } from './phaseConstants.js';

/** Starter plans for recurring project types. Each phase becomes a project phase with tasks and milestones. */
export const PROJECT_TEMPLATES = [
  {
    id: 'maintenance_support',
    label: 'Maintenance & support',
    description: 'Onboarding, preventive maintenance, reviews and renewal.',
    classification: 'Maintenance & Support',
    engagement_type: 'contract',
    phases: [
      {
        name: 'Maintenance & support',
        tasks: [
          ['Kick-off and handover', 8],
          ['Set up helpdesk and escalation contacts', 4],
          ['Preventive maintenance schedule', 8],
          ['Monthly service report', 4],
          ['Quarterly service review', 6],
          ['Renewal assessment', 4],
        ],
      },
    ],
  },
  {
    id: 'new_system',
    label: 'New system development',
    description: 'Requirements through go-live and warranty.',
    classification: 'New System Development',
    engagement_type: 'contract',
    phases: [
      {
        name: 'Phase 1 — Development',
        tasks: [
          ['Project kick-off', 4],
          ['Requirements gathering (URS)', 40],
          ['System design', 40],
          ['Development', 160],
          ['System integration testing (SIT)', 40],
          ['User acceptance testing (UAT)', 40],
          ['User training', 16],
          ['Go-live', 16],
        ],
      },
    ],
  },
  {
    id: 'enhancement',
    label: 'Enhancement',
    description: 'Scope, build, test and deploy a change.',
    classification: 'Enhancement',
    engagement_type: 'purchase_order',
    phases: [
      {
        name: 'Enhancement',
        tasks: [
          ['Confirm scope', 4],
          ['Development', 40],
          ['Testing and UAT', 16],
          ['Deployment', 4],
        ],
      },
    ],
  },
  {
    id: 'api_integration',
    label: 'API integration',
    description: 'API specification, integration, testing and go-live.',
    classification: 'API Integration',
    engagement_type: 'purchase_order',
    phases: [
      {
        name: 'API integration',
        tasks: [
          ['Discovery and API specification', 16],
          ['Integration development', 60],
          ['SIT with partner system', 16],
          ['UAT', 16],
          ['Go-live', 8],
        ],
      },
    ],
  },
  {
    id: 'data_migration',
    label: 'Data migration',
    description: 'Assessment, mapping, migration and validation.',
    classification: 'Data Migration',
    engagement_type: 'purchase_order',
    phases: [
      {
        name: 'Data migration',
        tasks: [
          ['Data assessment', 16],
          ['Field mapping', 24],
          ['Data cleansing', 40],
          ['Trial migration', 16],
          ['Final migration and validation', 24],
        ],
      },
    ],
  },
  {
    id: 'hardware_supply',
    label: 'Hardware supply',
    description: 'Procurement, delivery, installation and commissioning.',
    classification: 'Hardware Supply',
    engagement_type: 'purchase_order',
    phases: [
      {
        name: 'Hardware supply',
        tasks: [
          ['Procurement', 8],
          ['Delivery', 8],
          ['Installation', 24],
          ['Commissioning and acceptance', 16],
        ],
      },
    ],
  },
];

export function findProjectTemplate(id) {
  return PROJECT_TEMPLATES.find((t) => t.id === id) || null;
}

export function templateTaskCount(template) {
  return template.phases.reduce((n, p) => n + p.tasks.length, 0);
}

function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Spread tasks across the project dates in proportion to their hours. */
export function scheduleTemplateTasks(tasks, startDate, endDate) {
  const start = startDate ? String(startDate).slice(0, 10) : null;
  const end = endDate ? String(endDate).slice(0, 10) : null;
  const span = start && end ? Math.round((Date.parse(end) - Date.parse(start)) / 86400000) : NaN;
  const totalHours = tasks.reduce((s, [, h]) => s + h, 0) || 1;
  let used = 0;
  return tasks.map(([name, hours]) => {
    const row = { name, estimated_hours: hours, planned_start_date: null, planned_end_date: null };
    if (Number.isFinite(span) && span >= 0) {
      const from = Math.round((used / totalHours) * span);
      used += hours;
      const to = Math.max(from, Math.round((used / totalHours) * span));
      row.planned_start_date = addDays(start, from);
      row.planned_end_date = addDays(start, Math.min(span, to));
    }
    return row;
  });
}

export async function applyProjectTemplate(store, projectId, template, { start_date, end_date } = {}) {
  let order = 0;
  for (const phase of template.phases) {
    const saved = await store.addWorkPackage({
      project_id: projectId,
      name: phase.name,
      description: null,
      classification: template.classification,
      status: 'active',
      start_date: start_date || null,
      end_date: end_date || null,
      sort_order: order,
    });
    order += 1;
    const wpId = Number(saved?.id ?? saved);
    await store.initProjectPhasesFromTemplate(projectId, templateForClassification(template.classification), wpId);
    const tasks = scheduleTemplateTasks(phase.tasks, start_date, end_date);
    for (const [i, task] of tasks.entries()) {
      await store.addProjectTask({
        project_id: projectId,
        work_package_id: wpId,
        task_kind: 'task',
        status: 'new',
        progress_percent: 0,
        sort_order: i,
        ...task,
      });
    }
  }
}
