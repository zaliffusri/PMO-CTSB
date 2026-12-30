import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { hashPassword } from '../lib/auth.js';
import { saveAttachmentFile } from '../lib/attachmentStorage.js';
import { templateForClassification } from '../lib/phaseConstants.js';
import { ensureDemoShortCodes, seedBulkVolumeData } from './demoSeedBulk.js';
import { nextBacklogRefNo } from '../lib/issueBacklogLink.js';
import { createTaskFromBacklog, shouldAutoCreateTask } from '../lib/backlogToTask.js';

export const DEMO_SEED_VERSION = 15;

const DEMO_BRAND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/brand');

function dayOffset(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

function isoRange(startDayOffset, endDayOffset, startHour = 9, endHour = 17) {
  const start = new Date();
  start.setDate(start.getDate() + startDayOffset);
  start.setHours(startHour, 0, 0, 0);
  const end = new Date();
  end.setDate(end.getDate() + endDayOffset);
  end.setHours(endHour, 0, 0, 0);
  return { start_at: start.toISOString(), end_at: end.toISOString() };
}

function isoAt(dayOffsetDays, hour, minute = 0) {
  const d = new Date();
  d.setDate(d.getDate() + dayOffsetDays);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

/** Attach sample site photos from public/brand so the calendar gallery has real examples. */
async function attachActivityPhotos(store, activityId, photos, uploadedByUserId = null) {
  if (!activityId || !photos?.length) return;
  for (const photo of photos) {
    try {
      const abs = path.join(DEMO_BRAND_DIR, photo.file);
      if (!fs.existsSync(abs)) continue;
      const buffer = fs.readFileSync(abs);
      const mime = photo.file.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
      const saved = await saveAttachmentFile('activity', activityId, photo.file, buffer, mime);
      await store.addAttachment({
        entity_type: 'activity',
        entity_id: activityId,
        kind: 'file',
        file_name: photo.file,
        mime_type: saved.mime_type,
        file_size: saved.file_size,
        storage_path: saved.storage_path,
        label: photo.label,
        uploaded_by_user_id: uploadedByUserId,
      });
    } catch (err) {
      console.warn(`[demo] Could not attach ${photo.file} to activity ${activityId}:`, err?.message || err);
    }
  }
}

/** Rich calendar spread across the current month for demos and UI testing. */
async function seedCalendarActivities(store, ctx) {
  const {
    p1, p2, p3, p4, p5, p6,
    projPortal, projApi, projMaint, projMigration, projTender,
    adminId,
  } = ctx;
  const add = (row) => store.addActivity(row);
  const withPhotos = async (row, photos) => {
    const id = await add(row);
    await attachActivityPhotos(store, id, photos, adminId);
    return id;
  };

  // —— Past two weeks ——
  await add({
    person_id: p1,
    project_id: projPortal,
    type: 'meeting',
    title: 'Sprint review with DBKL',
    description: 'Fortnightly demo and backlog grooming.',
    location: 'DBKL HQ',
    start_at: isoAt(-12, 10, 0),
    end_at: isoAt(-12, 11, 30),
  });
  await add({
    person_id: p2,
    project_id: projPortal,
    type: 'urs',
    title: 'URS sign-off — licensing module',
    location: 'MBSA',
    start_at: isoAt(-11, 9, 30),
    end_at: isoAt(-11, 12, 0),
  });
  await withPhotos({
    person_id: p3,
    project_id: projApi,
    type: 'fat',
    title: 'FAT session — MOH API gateway',
    description: 'Factory acceptance at MOH Putrajaya. Photos from the test floor.',
    location: 'MOH Putrajaya',
    start_at: isoAt(-10, 14, 0),
    end_at: isoAt(-10, 17, 0),
  }, [
    { file: 'auth-hero-pm.jpg', label: 'FAT floor — gateway test bench' },
    { file: 'c360-pm.png', label: 'Sign-off board' },
  ]);
  await withPhotos({
    person_id: p4,
    project_id: projPortal,
    type: 'uat',
    title: 'UAT cycle 1 — citizen payments',
    description: 'UAT with DBKL clerks. Session photos for the PMO pack.',
    location: 'MSC Office',
    start_at: isoAt(-9, 9, 0),
    end_at: isoAt(-9, 12, 0),
  }, [
    { file: 'auth-hero-pm.jpg', label: 'UAT room — cycle 1' },
  ]);
  await withPhotos({
    person_id: p5,
    project_id: projTender,
    type: 'tender',
    title: 'Smart City RFP — solution design',
    description: 'On-site workshop at NUSAJAYA.',
    location: 'NUSAJAYA',
    start_at: isoAt(-8, 10, 0),
    end_at: isoAt(-8, 16, 0),
  }, [
    { file: 'cybersolution.png', label: 'Workshop venue' },
  ]);
  await add({
    person_id: p6,
    project_id: projMaint,
    type: 'task',
    title: 'DBKL L3 — weekend incident review',
    location: 'Remote',
    start_at: isoAt(-7, 9, 0),
    end_at: isoAt(-7, 10, 30),
  });
  await add({
    person_id: p1,
    project_id: projPortal,
    type: 'demo',
    title: 'Portal demo for MBSA steering',
    location: 'MBSA',
    start_at: isoAt(-6, 15, 0),
    end_at: isoAt(-6, 16, 30),
  });
  await add({
    person_id: p2,
    project_id: projMigration,
    type: 'meeting',
    title: 'UTHM data mapping workshop',
    location: 'UTHM Parit Raja',
    start_at: isoAt(-5, 10, 0),
    end_at: isoAt(-5, 12, 0),
  });

  // Busy day (tests "+N more" in calendar UI)
  const busyDay = -4;
  await add({ person_id: p1, project_id: projPortal, type: 'meeting', title: 'Daily stand-up', location: 'MSC Office', start_at: isoAt(busyDay, 9, 0), end_at: isoAt(busyDay, 9, 15) });
  await add({ person_id: p2, project_id: projPortal, type: 'meeting', title: 'CR review with client', location: 'DBKL HQ', start_at: isoAt(busyDay, 10, 0), end_at: isoAt(busyDay, 11, 0) });
  await add({ person_id: p3, project_id: projApi, type: 'meeting', title: 'API security review', location: 'MSC Office', start_at: isoAt(busyDay, 11, 30), end_at: isoAt(busyDay, 12, 30) });
  await add({ person_id: p4, project_id: projPortal, type: 'uat', title: 'UAT defect triage', location: 'MSC Office', start_at: isoAt(busyDay, 14, 0), end_at: isoAt(busyDay, 15, 30) });
  await withPhotos(
    { person_id: p5, project_id: projPortal, type: 'training', title: 'End-user training — DBKL clerks', description: 'Hands-on training at DBKL HQ.', location: 'DBKL HQ', start_at: isoAt(busyDay, 15, 30), end_at: isoAt(busyDay, 17, 0) },
    [{ file: 'auth-hero-pm.jpg', label: 'Training lab — clerks at terminals' }],
  );

  await add({
    person_id: p3,
    project_id: projApi,
    type: 'task',
    title: 'MOH API load test analysis',
    location: 'Remote',
    start_at: isoAt(-3, 9, 0),
    end_at: isoAt(-3, 12, 0),
  });
  await add({
    person_id: p4,
    project_id: projPortal,
    type: 'uat',
    title: 'UAT cycle 2 — complaints module',
    location: 'MSC Office',
    start_at: isoAt(-2, 9, 0),
    end_at: isoAt(-2, 17, 0),
  });
  await add({
    person_id: p1,
    project_id: projPortal,
    type: 'meeting',
    title: 'Sprint review with DBKL',
    description: 'Fortnightly demo and backlog grooming.',
    location: 'DBKL HQ',
    start_at: isoAt(-1, 10, 0),
    end_at: isoAt(-1, 11, 30),
  });
  await add({
    person_id: p5,
    project_id: projTender,
    type: 'meeting',
    title: 'Pre-sales technical Q&A',
    location: 'MSC Office',
    start_at: isoAt(-1, 14, 0),
    end_at: isoAt(-1, 15, 0),
  });

  // —— Today & near future ——
  await withPhotos({
    person_id: p1,
    project_id: projPortal,
    type: 'outstation',
    title: 'Site visit — MBSA service counters',
    description: 'Floor walk of the new kiosks. Photos so the team can see what is happening on site.',
    location: 'MBSA Shah Alam',
    start_at: isoAt(0, 8, 30),
    end_at: isoAt(0, 12, 0),
  }, [
    { file: 'auth-hero-pm.jpg', label: 'Counter floor — user walkthrough' },
    { file: 'c360-pm.png', label: 'Kiosk rollout board' },
  ]);
  await add({
    person_id: p2,
    project_id: projPortal,
    type: 'meeting',
    title: 'URS clarification — licensing module',
    location: 'MBSA',
    start_at: isoAt(0, 14, 0),
    end_at: isoAt(0, 15, 0),
  });
  await add({
    person_id: p3,
    project_id: projApi,
    type: 'task',
    title: 'MOH API load test analysis',
    location: 'Remote',
    start_at: isoAt(0, 9, 0),
    end_at: isoAt(0, 12, 0),
  });
  await add({
    person_id: p4,
    project_id: projPortal,
    type: 'demo',
    title: 'Sprint demo — payment & licensing',
    location: 'MSC Office',
    start_at: isoAt(0, 10, 0),
    end_at: isoAt(0, 11, 0),
  });
  await add({
    person_id: p6,
    project_id: projMaint,
    type: 'meeting',
    title: 'Weekly support sync',
    location: 'MSC Office',
    start_at: isoAt(0, 16, 0),
    end_at: isoAt(0, 16, 45),
  });

  await add({
    person_id: p6,
    project_id: projMaint,
    type: 'task',
    title: 'L3 support — ticket queue review',
    location: 'MSC Office',
    start_at: isoAt(1, 9, 0),
    end_at: isoAt(1, 10, 0),
  });
  await withPhotos({
    person_id: p1,
    project_id: projPortal,
    type: 'fat',
    title: 'FAT — citizen portal payments',
    description: 'Acceptance test at DBKL HQ with photos from the test room.',
    location: 'DBKL HQ',
    start_at: isoAt(1, 10, 30),
    end_at: isoAt(1, 16, 0),
  }, [
    { file: 'auth-hero-pm.jpg', label: 'FAT room — payments module' },
    { file: 'cybersolution.png', label: 'Client sign-off sheet' },
  ]);
  await add({
    person_id: p2,
    project_id: projMigration,
    type: 'other',
    title: 'Data cleansing — batch 4 validation',
    location: 'Remote',
    start_at: isoAt(1, 13, 0),
    end_at: isoAt(1, 17, 0),
  });

  await add({
    person_id: p5,
    project_id: projTender,
    type: 'meeting',
    title: 'Smart City RFP technical workshop',
    location: 'NUSAJAYA',
    start_at: isoAt(2, 10, 0),
    end_at: isoAt(2, 16, 0),
  });
  await withPhotos({
    person_id: p3,
    project_id: projApi,
    type: 'go-live',
    title: 'MOH API — production cutover rehearsal',
    description: 'Night rehearsal at MOH Putrajaya. Photos from the ops room.',
    location: 'MOH Putrajaya',
    start_at: isoAt(2, 8, 0),
    end_at: isoAt(2, 12, 0),
  }, [
    { file: 'auth-hero-pm.jpg', label: 'Ops room — cutover rehearsal' },
  ]);

  // Multi-day outstation (spans cells across the week)
  const outstation = isoRange(3, 5, 8, 18);
  await withPhotos({
    person_id: p1,
    project_id: projPortal,
    type: 'outstation',
    title: 'On-site deployment — MBSA',
    description: 'Production release and hypercare. Daily photos from Shah Alam.',
    location: 'MBSA Shah Alam',
    ...outstation,
  }, [
    { file: 'auth-hero-pm.jpg', label: 'MBSA datacentre — cutover' },
    { file: 'c360-pm.png', label: 'Hypercare board' },
  ]);
  await add({
    person_id: p3,
    project_id: projPortal,
    type: 'task',
    title: 'On-site deployment — MBSA',
    description: 'Production release and hypercare.',
    location: 'MBSA Shah Alam',
    ...outstation,
  });

  await add({
    person_id: p4,
    project_id: projPortal,
    type: 'training',
    title: 'Admin training — portal back-office',
    location: 'DBKL HQ',
    start_at: isoAt(6, 9, 0),
    end_at: isoAt(6, 17, 0),
  });
  await add({
    person_id: p2,
    project_id: projPortal,
    type: 'uat',
    title: 'UAT sign-off meeting',
    location: 'DBKL HQ',
    start_at: isoAt(7, 14, 0),
    end_at: isoAt(7, 15, 30),
  });
  await add({
    person_id: p5,
    project_id: projTender,
    type: 'tender',
    title: 'RFP submission deadline support',
    location: 'MSC Office',
    start_at: isoAt(8, 9, 0),
    end_at: isoAt(8, 18, 0),
  });
  await add({
    person_id: p6,
    project_id: projMaint,
    type: 'meeting',
    title: 'DBKL SLA monthly review',
    location: 'DBKL HQ',
    start_at: isoAt(9, 10, 0),
    end_at: isoAt(9, 11, 30),
  });
  await add({
    person_id: p1,
    project_id: projPortal,
    type: 'go-live',
    title: 'PBT Portal — go-live readiness review',
    location: 'MSC Office',
    start_at: isoAt(10, 9, 0),
    end_at: isoAt(10, 11, 0),
  });
  await add({
    person_id: p3,
    project_id: projApi,
    type: 'go-live',
    title: 'MOH API — production go-live',
    location: 'MOH Putrajaya',
    start_at: isoAt(12, 6, 0),
    end_at: isoAt(12, 14, 0),
  });
  await add({
    person_id: p2,
    project_id: projMigration,
    type: 'meeting',
    title: 'UTHM migration steering committee',
    location: 'UTHM Parit Raja',
    start_at: isoAt(14, 10, 0),
    end_at: isoAt(14, 12, 0),
  });
  await add({
    person_id: p4,
    project_id: projPortal,
    type: 'other',
    title: 'Post go-live hypercare stand-up',
    location: 'Remote',
    start_at: isoAt(15, 9, 0),
    end_at: isoAt(15, 9, 30),
  });
  await add({
    person_id: p5,
    project_id: projTender,
    type: 'demo',
    title: 'Smart City — client solution demo',
    location: 'Putrajaya',
    start_at: isoAt(18, 14, 0),
    end_at: isoAt(18, 16, 0),
  });
}


async function ensureUser(store, { name, email, role, password }) {
  const existing = await store.findUserByEmail(email);
  if (existing) return existing.id;
  return store.addUser({
    name,
    email,
    role,
    password_hash: hashPassword(password),
  });
}

/**
 * Populate local store with a rich government/PBT-style demo portfolio.
 */
export async function runRichDemoSeed(store) {
  const adminId = await ensureUser(store, {
    name: 'Admin User',
    email: 'admin@pmo.local',
    role: 'admin',
    password: 'admin123',
  });
  const pmoId = await ensureUser(store, {
    name: 'Nurul PMO',
    email: 'pmo@pmo.local',
    role: 'pmo',
    password: 'pmo123',
  });
  await ensureUser(store, {
    name: 'Finance Officer',
    email: 'finance@pmo.local',
    role: 'finance',
    password: 'finance123',
  });
  await ensureUser(store, {
    name: 'Ahmad Rizal',
    email: 'ahmadrizal@company.com',
    role: 'user',
    password: 'user123',
  });
  const zaliffUserId = await ensureUser(store, {
    name: 'Zaliff Bin Usri',
    email: 'zaliff@cybersolution.com.my',
    role: 'pmo',
    password: 'Helpdesk123',
  });
  const nurulUserId = await ensureUser(store, {
    name: 'Nurul Nabilah',
    email: 'nurulnabilah@cybersolution.com.my',
    role: 'user',
    password: 'Helpdesk123',
  });
  const ainaUserId = await ensureUser(store, {
    name: 'Aina',
    email: 'aina@cybersolution.com.my',
    role: 'user',
    password: 'Helpdesk123',
  });

  const mohId = await store.findOrCreateClient('Ministry of Health');
  const dbklId = await store.findOrCreateClient('DBKL');
  const mbsaId = await store.findOrCreateClient('MBSA (Shah Alam)');
  const uthmId = await store.findOrCreateClient('UTHM');
  const pengerangId = await store.findOrCreateClient('PBT Pengerang');
  const mbjbId = await store.findOrCreateClient('MBJB');
  const mbpgId = await store.findOrCreateClient('MBPG');

  const p1 = await store.addPerson({ name: 'Ahmad Rizal', email: 'ahmadrizal@company.com', role: 'Developer' });
  const p2 = await store.addPerson({ name: 'Siti Nur', email: 'sitinu@company.com', role: 'Business Analyst' });
  const p3 = await store.addPerson({ name: 'Lee Wei Ming', email: 'leeweiming@company.com', role: 'Developer' });
  const p4 = await store.addPerson({ name: 'Priya Sharma', email: 'priyasharma@company.com', role: 'QA Engineer' });
  const p5 = await store.addPerson({ name: 'John Tan', email: 'johntan@company.com', role: 'Tech Lead' });
  const p6 = await store.addPerson({ name: 'Farah Ilyana', email: 'farah@company.com', role: 'Support Engineer' });
  const zaliffId = await store.addPerson({
    name: 'Zaliff Bin Usri',
    email: 'zaliff@cybersolution.com.my',
    role: 'PMO Officer',
    user_id: zaliffUserId,
  });
  const nurulId = await store.addPerson({
    name: 'Nurul Nabilah',
    email: 'nurulnabilah@cybersolution.com.my',
    role: 'Support Engineer',
    user_id: nurulUserId,
  });
  const ainaId = await store.addPerson({
    name: 'Aina',
    email: 'aina@cybersolution.com.my',
    role: 'Support Engineer',
    user_id: ainaUserId,
  });

  const projPortal = await store.addProject({
    name: 'PBT Citizen Portal Phase 2',
    description: 'New citizen services portal for local authority — online payments, complaints, and licensing.',
    engagement_type: 'contract',
    classification: null,
    status: 'active',
    start_date: dayOffset(-120),
    end_date: dayOffset(90),
  });
  await store.setProjectClients(projPortal, [dbklId]);

  const projApi = await store.addProject({
    name: 'MOH Health API Gateway',
    description: 'National health data exchange API integration with agency systems.',
    engagement_type: 'letter_of_offer',
    classification: 'API Integration',
    status: 'active',
    start_date: dayOffset(-60),
    end_date: dayOffset(120),
  });
  await store.setProjectClients(projApi, [mohId]);

  const projMaint = await store.addProject({
    name: 'DBKL Core System Maintenance 2026',
    description: 'Annual maintenance and L3 support for legacy council systems.',
    engagement_type: 'contract',
    classification: 'Maintenance & Support',
    status: 'active',
    start_date: dayOffset(-30),
    end_date: dayOffset(335),
  });
  await store.setProjectClients(projMaint, [dbklId]);

  const projMigration = await store.addProject({
    name: 'UTHM Student Records Migration',
    description: 'Migrate legacy student data to the new SIS platform.',
    engagement_type: 'purchase_order',
    classification: 'Data Migration',
    status: 'on-hold',
    start_date: dayOffset(-14),
    end_date: dayOffset(180),
  });
  await store.setProjectClients(projMigration, [uthmId]);

  const projTender = await store.addProject({
    name: 'Smart City RFP — Pre-sales',
    description: 'Tender preparation and solution design for smart city initiative.',
    engagement_type: 'tender',
    classification: 'Pre-Sales / Tender',
    status: 'active',
    start_date: dayOffset(-7),
    end_date: dayOffset(45),
  });
  await store.setProjectClients(projTender, [dbklId]);

  const projects = [
    { id: projApi, classification: 'API Integration' },
    { id: projMaint, classification: 'Maintenance & Support' },
    { id: projMigration, classification: 'Data Migration' },
    { id: projTender, classification: 'Pre-Sales / Tender' },
  ];

  for (const { id, classification } of projects) {
    const template = templateForClassification(classification);
    await store.initProjectPhasesFromTemplate(id, template);
  }

  const maintPhases = store.project_phases.filter((ph) => ph.project_id === projMaint);
  const maintOnboarding = maintPhases.find((ph) => ph.phase_key === 'onboarding');
  const maintPeriod = maintPhases.find((ph) => ph.phase_key === 'maintenance');
  if (maintOnboarding) {
    await store.updateProjectPhase(maintOnboarding.id, {
      status: 'completed',
      progress_percent: 100,
      completed_date: dayOffset(-45),
      payment_amount: 25000,
      payment_status: 'paid',
      paid_date: dayOffset(-40),
      invoice_no: 'INV-2026-014',
      invoice_date: dayOffset(-42),
    });
  }
  if (maintPeriod) {
    await store.updateProjectPhase(maintPeriod.id, {
      status: 'in_progress',
      progress_percent: 35,
      payment_amount: 120000,
      payment_status: 'invoiced',
      invoice_no: 'INV-2026-028',
      invoice_date: dayOffset(-10),
      target_date: dayOffset(275),
    });
  }

  const projMaint2025 = await store.addProject({
    name: 'MBSA IT Support 2025',
    description: 'Annual L2/L3 support — contract ended, pending renewal discussion.',
    engagement_type: 'contract',
    classification: 'Maintenance & Support',
    status: 'completed',
    start_date: dayOffset(-400),
    end_date: dayOffset(-35),
  });
  await store.setProjectClients(projMaint2025, [mbsaId]);
  await store.initProjectPhasesFromTemplate(projMaint2025, templateForClassification('Maintenance & Support'));
  for (const ph of store.project_phases.filter((p) => p.project_id === projMaint2025)) {
    if (ph.payment_status === 'not_applicable') {
      await store.updateProjectPhase(ph.id, { status: 'completed', progress_percent: 100 });
      continue;
    }
    await store.updateProjectPhase(ph.id, {
      status: 'completed',
      progress_percent: 100,
      completed_date: dayOffset(-60),
      payment_amount: ph.phase_key === 'maintenance' ? 96000 : 18000,
      payment_status: 'paid',
      paid_date: dayOffset(-55),
      invoice_no: ph.phase_key === 'maintenance' ? 'INV-2025-088' : 'INV-2025-072',
    });
  }

  // Multi-type engagement: one project, several work packages
  const wpPortalRow = await store.addWorkPackage({
    project_id: projPortal,
    name: 'Citizen portal modules',
    description: 'Core portal UI, licensing, and complaints workflow.',
    classification: 'New System Development',
    status: 'active',
    start_date: dayOffset(-120),
    end_date: dayOffset(90),
  });
  const wpPaymentRow = await store.addWorkPackage({
    project_id: projPortal,
    name: 'Payment gateway API',
    description: 'FPX and card payment integration with treasury.',
    classification: 'API Integration',
    status: 'active',
    start_date: dayOffset(-60),
    end_date: dayOffset(45),
  });
  const wpDataRow = await store.addWorkPackage({
    project_id: projPortal,
    name: 'Legacy records import',
    description: 'Historical complaint and license data migration.',
    classification: 'Data Migration',
    status: 'on-hold',
    start_date: dayOffset(-14),
    end_date: dayOffset(120),
  });
  const wpPortal = wpPortalRow?.id ?? wpPortalRow;
  const wpPayment = wpPaymentRow?.id ?? wpPaymentRow;
  const wpData = wpDataRow?.id ?? wpDataRow;

  await store.initProjectPhasesFromTemplate(projPortal, templateForClassification('New System Development'), wpPortal);
  await store.initProjectPhasesFromTemplate(projPortal, templateForClassification('API Integration'), wpPayment);
  await store.initProjectPhasesFromTemplate(projPortal, templateForClassification('Data Migration'), wpData);

  const portalPhases = store.project_phases.filter((ph) => ph.work_package_id === wpPortal);
  const ursPhase = portalPhases.find((ph) => ph.phase_key === 'urs');
  const devPhase = portalPhases.find((ph) => ph.phase_key === 'development');
  const uatPhase = portalPhases.find((ph) => ph.phase_key === 'uat');
  if (ursPhase) {
    await store.updateProjectPhase(ursPhase.id, {
      status: 'completed',
      progress_percent: 100,
      completed_date: dayOffset(-45),
      payment_amount: 85000,
      payment_status: 'paid',
      paid_date: dayOffset(-40),
    });
  }
  if (devPhase) {
    await store.updateProjectPhase(devPhase.id, {
      status: 'in_progress',
      progress_percent: 62,
      payment_amount: 180000,
      payment_status: 'pending',
    });
  }
  if (uatPhase) {
    await store.updateProjectPhase(uatPhase.id, {
      payment_amount: 95000,
      payment_status: 'pending',
    });
  }

  const paymentPhases = store.project_phases.filter((ph) => ph.work_package_id === wpPayment);
  const payGoLive = paymentPhases.find((ph) => ph.phase_key === 'go_live');
  if (payGoLive) {
    await store.updateProjectPhase(payGoLive.id, {
      status: 'completed',
      progress_percent: 100,
      completed_date: dayOffset(-3),
      payment_amount: 65000,
      payment_status: 'pending',
    });
  }

  const apiPhases = store.project_phases.filter((ph) => ph.project_id === projApi);
  const apiUat = apiPhases.find((ph) => ph.phase_key === 'uat');
  if (apiUat) {
    await store.updateProjectPhase(apiUat.id, {
      status: 'completed',
      progress_percent: 100,
      completed_date: dayOffset(-5),
      payment_amount: 120000,
      payment_status: 'pending',
    });
  }

  await store.addAssignment({ project_id: projPortal, person_id: p5, role_in_project: 'Project Lead', allocation_percent: 50 });
  await store.addAssignment({ project_id: projPortal, person_id: p1, role_in_project: 'Developer', allocation_percent: 80 });
  await store.addAssignment({ project_id: projPortal, person_id: p2, role_in_project: 'BA', allocation_percent: 60 });
  await store.addAssignment({ project_id: projPortal, person_id: p4, role_in_project: 'QA', allocation_percent: 40 });
  await store.addAssignment({ project_id: projApi, person_id: p3, role_in_project: 'Lead Developer', allocation_percent: 90 });
  await store.addAssignment({ project_id: projApi, person_id: p1, role_in_project: 'Developer', allocation_percent: 30 });
  await store.addAssignment({ project_id: projMaint, person_id: p6, role_in_project: 'Support', allocation_percent: 70 });
  await store.addAssignment({ project_id: projMaint, person_id: p2, role_in_project: 'Coordinator', allocation_percent: 20 });
  await store.addAssignment({ project_id: projMigration, person_id: p2, role_in_project: 'Analyst', allocation_percent: 50 });
  await store.addAssignment({ project_id: projTender, person_id: p5, role_in_project: 'Solution Architect', allocation_percent: 40 });

  const gPortal = await store.addProjectTask({
    project_id: projPortal,
    name: 'Citizen modules',
    task_kind: 'group',
    work_package_id: wpPortal,
    planned_start_date: dayOffset(-40),
    planned_end_date: dayOffset(60),
  });
  await store.addProjectTask({
    project_id: projPortal,
    name: 'Payment gateway integration',
    task_kind: 'task',
    parent_id: gPortal,
    work_package_id: wpPortal,
    assignee_id: p1,
    planned_start_date: dayOffset(-20),
    planned_end_date: dayOffset(14),
    actual_start_date: dayOffset(-18),
    progress_percent: 55,
    status: 'ongoing',
    estimated_hours: 40,
    actual_hours: 22,
  });
  await store.addProjectTask({
    project_id: projPortal,
    name: 'Complaint workflow UI',
    task_kind: 'task',
    parent_id: gPortal,
    work_package_id: wpPortal,
    assignee_id: p3,
    planned_start_date: dayOffset(-10),
    planned_end_date: dayOffset(21),
    actual_start_date: dayOffset(-8),
    progress_percent: 30,
    status: 'ongoing',
    estimated_hours: 32,
    actual_hours: 10,
  });
  await store.addProjectTask({
    project_id: projPortal,
    name: 'UAT test scripts',
    task_kind: 'task',
    parent_id: gPortal,
    work_package_id: wpPortal,
    assignee_id: p4,
    planned_start_date: dayOffset(10),
    planned_end_date: dayOffset(35),
    progress_percent: 0,
    status: 'new',
  });
  await store.addProjectTask({
    project_id: projApi,
    name: 'OAuth2 token service',
    task_kind: 'task',
    assignee_id: p3,
    planned_start_date: dayOffset(-25),
    planned_end_date: dayOffset(-3),
    actual_start_date: dayOffset(-24),
    actual_end_date: dayOffset(-2),
    progress_percent: 100,
    status: 'done',
  });
  await store.addProjectTask({
    project_id: projApi,
    name: 'FHIR patient lookup API',
    task_kind: 'task',
    assignee_id: p1,
    planned_start_date: dayOffset(-5),
    planned_end_date: dayOffset(20),
    actual_start_date: dayOffset(-4),
    progress_percent: 40,
    status: 'ongoing',
  });
  await store.addProjectTask({
    project_id: projMaint,
    name: 'Monthly patch release Jan',
    task_kind: 'task',
    assignee_id: p6,
    planned_start_date: dayOffset(-15),
    planned_end_date: dayOffset(-8),
    actual_start_date: dayOffset(-14),
    actual_end_date: dayOffset(-7),
    progress_percent: 100,
    status: 'done',
  });
  await store.addProjectTask({
    project_id: projMaint,
    name: 'Recurring login timeout investigation',
    task_kind: 'task',
    assignee_id: p6,
    planned_start_date: dayOffset(-3),
    planned_end_date: dayOffset(7),
    progress_percent: 10,
    status: 'ongoing',
  });

  const issueLogin = await store.addIssue({
    ticket_no: 'eT-CK-0001',
    title: 'Users cannot login after weekend deployment',
    description: 'Multiple agencies report HTTP 500 on login. Started Saturday 2am.',
    priority: 'critical',
    category: 'defect',
    incident_type: 'bug_defect',
    module_code: 'CK',
    epbt_module: 'Cukai',
    intake_channel: 'helpdesk',
    client_pic: 'Encik Razak (DBKL IT)',
    status: 'in_progress',
    project_id: projPortal,
    client_id: dbklId,
    assignee_person_id: p1,
    reporter_user_id: pmoId,
    external_ticket_ref: 'QA-HD-2026-0088',
    support_level: 'L2',
    l1_assignee_label: 'CTSB | Helpdesk L1',
    l2_assignee_label: 'CTSB | Senior Support',
  });
  const issueCr = await store.addIssue({
    ticket_no: 'eT-PN-0002',
    title: 'CR-2026-004: Add export to Excel for audit report',
    description: 'Client requested new export format before UAT sign-off.',
    priority: 'high',
    category: 'change_request',
    category_details: { purpose: 'Eksport laporan audit ke Excel sebelum UAT disahkan' },
    incident_type: 'change_request',
    module_code: 'PN',
    epbt_module: 'Penilaian',
    intake_channel: 'helpdesk',
    client_pic: 'Puan Siti (MBSA)',
    status: 'open',
    project_id: projPortal,
    client_id: mbsaId,
    assignee_person_id: p2,
    reporter_user_id: adminId,
    external_ticket_ref: 'QA-HD-2026-0103',
    support_level: 'L1',
    l1_assignee_label: 'CTSB | Helpdesk L1',
  });
  const issueSupport = await store.addIssue({
    ticket_no: 'eT-LSN-0003',
    title: 'How to reset user password in admin panel?',
    description: 'Council IT helpdesk inquiry — training documentation needed.',
    priority: 'low',
    category: 'support',
    incident_type: 'inquiry',
    module_code: 'LSN',
    epbt_module: 'Lesen',
    intake_channel: 'helpdesk',
    client_pic: 'DBKL Service Desk',
    status: 'waiting_agency',
    project_id: projMaint,
    client_id: dbklId,
    assignee_person_id: p6,
    reporter_user_id: pmoId,
    external_ticket_ref: 'QA-HD-2026-0091',
    support_level: 'L1',
    action_taken: 'Shared the password reset guide on the client ticket and asked the client to confirm the steps',
    l1_assignee_label: 'CTSB | Helpdesk L1',
  });
  const issueData = await store.addIssue({
    ticket_no: 'eT-CK-0004',
    title: 'Duplicate IC numbers in migrated records',
    description: 'Data quality check found 240 duplicate records in batch 3.',
    priority: 'high',
    category: 'data',
    incident_type: 'issue',
    module_code: 'CK',
    epbt_module: 'Cukai',
    intake_channel: 'helpdesk',
    client_pic: 'UTHM Data Team',
    status: 'in_progress',
    project_id: projMigration,
    client_id: uthmId,
    assignee_person_id: p2,
    reporter_user_id: adminId,
    external_ticket_ref: 'QA-HD-2026-0115',
    support_level: 'L2',
    l1_assignee_label: 'CTSB | Helpdesk L1',
    l2_assignee_label: 'CTSB | Senior Support',
  });
  await store.addIssue({
    ticket_no: 'eT-CK-0005',
    title: 'API rate limit exceeded during load test',
    description: 'MOH integration environment — 429 errors above 200 RPS.',
    priority: 'medium',
    category: 'infrastructure',
    incident_type: 'issue',
    module_code: 'CK',
    epbt_module: 'Cukai',
    intake_channel: 'helpdesk',
    client_pic: 'MOH Integration Team',
    status: 'resolved',
    project_id: projApi,
    client_id: mohId,
    assignee_person_id: p3,
    reporter_user_id: pmoId,
    external_ticket_ref: 'QA-HD-2026-0072',
    support_level: 'L1',
    resolution_method: 'ticket',
    resolution_notes: 'Advised client to throttle requests; closed on the ticket',
    action_taken: 'Explained rate limits on the ticket; client adjusted load test script',
    l1_assignee_label: 'CTSB | Helpdesk L1',
  });

  const blScopeRow = await store.addBacklog({
    project_id: projPortal,
    title: 'License renewal module (original scope)',
    description: 'Core scope item from signed URS section 4.2.',
    item_type: 'defect',
    source: 'scope',
    status: 'open',
    priority: 'high',
    assignee_person_id: p2,
    effort_days: 12,
    estimated_hours: 96,
    actual_hours: 24,
    phase_id: devPhase?.id ?? null,
    work_package_id: wpPortal,
  });
  const blScope = blScopeRow?.id ?? blScopeRow;
  await store.addBacklog({
    project_id: projPortal,
    title: 'CR-2026-004: Excel export for audit report',
    description: 'Promoted from helpdesk change request.',
    item_type: 'change_request',
    approval_status: 'approved',
    source: 'helpdesk',
    status: 'open',
    priority: 'high',
    issue_id: issueCr,
    assignee_person_id: p2,
    estimated_hours: 16,
    phase_id: devPhase?.id ?? null,
    work_package_id: wpPortal,
  });
  const blBugRow = await store.addBacklog({
    project_id: projPortal,
    title: 'Fix login failure after deployment',
    description: 'Root cause analysis for weekend incident.',
    item_type: 'defect',
    source: 'helpdesk',
    status: 'in_progress',
    priority: 'critical',
    issue_id: issueLogin,
    assignee_person_id: p1,
    estimated_hours: 8,
    actual_hours: 5,
    phase_id: devPhase?.id ?? null,
    work_package_id: wpPortal,
  });
  const blBug = blBugRow?.id ?? blBugRow;
  const taskFromBacklog = await store.addProjectTask({
    project_id: projPortal,
    name: 'Hotfix: login session cookie domain',
    task_kind: 'task',
    assignee_id: p1,
    work_package_id: wpPortal,
    planned_start_date: dayOffset(-2),
    planned_end_date: dayOffset(2),
    actual_start_date: dayOffset(-1),
    progress_percent: 70,
    status: 'ongoing',
    backlog_id: blBug,
    estimated_hours: 8,
    actual_hours: 5,
  });
  await store.updateBacklog(blBug, { task_id: taskFromBacklog, status: 'in_progress' });

  await store.addBacklog({
    project_id: projMaint,
    title: 'Recurring session timeout — root cause',
    item_type: 'defect',
    source: 'recurring',
    status: 'open',
    priority: 'medium',
    assignee_person_id: p6,
  });
  await store.addBacklog({
    project_id: projMigration,
    title: 'Deduplicate IC numbers batch 3',
    item_type: 'data',
    source: 'helpdesk',
    status: 'open',
    priority: 'high',
    issue_id: issueData,
    assignee_person_id: p2,
  });
  await store.addBacklog({
    project_id: projApi,
    title: 'Rate limiting configuration for production',
    item_type: 'change_request',
    source: 'manual',
    status: 'open',
    priority: 'medium',
    assignee_person_id: p3,
    effort_days: 5,
  });

  // Extra curated records for full-cycle walkthrough (L1 → L2 → backlog → task → finance)
  await store.addIssue({
    ticket_no: 'eT-ABB-0099',
    title: 'Assessment bill PDF shows wrong owner name',
    description: 'MBSA reported wrong name on printed notice — needs dev fix.',
    priority: 'high',
    category: 'defect',
    incident_type: 'bug_defect',
    module_code: 'ABB',
    epbt_module: 'Akaun Bil',
    intake_channel: 'helpdesk',
    client_pic: 'MBSA Assessment Unit',
    status: 'open',
    project_id: projPortal,
    client_id: mbsaId,
    assignee_person_id: p6,
    reporter_user_id: pmoId,
    support_level: 'L1',
    l1_assignee_label: 'CTSB | Helpdesk L1',
  });
  await store.addIssue({
    ticket_no: 'eT-CK-0100',
    title: 'Batch payment file rejected by treasury',
    description: 'Escalated from L1 — treasury validation error on file format.',
    priority: 'critical',
    category: 'data',
    incident_type: 'issue',
    module_code: 'CK',
    epbt_module: 'Cukai',
    intake_channel: 'helpdesk',
    client_pic: 'DBKL Treasury',
    status: 'in_progress',
    project_id: projPortal,
    client_id: dbklId,
    assignee_person_id: p1,
    reporter_user_id: pmoId,
    support_level: 'L2',
    l1_assignee_label: 'CTSB | Helpdesk L1',
    l2_assignee_label: 'CTSB | Senior Support',
  });
  await store.addProjectTask({
    project_id: projPortal,
    name: 'UAT regression — licensing module',
    task_kind: 'task',
    assignee_id: p1,
    work_package_id: wpPortal,
    planned_start_date: dayOffset(0),
    planned_end_date: dayOffset(10),
    progress_percent: 15,
    status: 'ongoing',
    estimated_hours: 24,
    actual_hours: 4,
  });
  await store.addProjectTask({
    project_id: projApi,
    name: 'Document OpenAPI spec for MOH consumers',
    task_kind: 'task',
    assignee_id: p1,
    planned_start_date: dayOffset(-5),
    planned_end_date: dayOffset(12),
    progress_percent: 40,
    status: 'ongoing',
    estimated_hours: 16,
  });

  await seedCalendarActivities(store, {
    p1, p2, p3, p4, p5, p6,
    projPortal, projApi, projMaint, projMigration, projTender,
    adminId,
  });

  for (const [person_id, role_in_project] of [[zaliffId, 'PMO Officer'], [nurulId, 'Support'], [ainaId, 'Developer']]) {
    await store.addAssignment({ project_id: projPortal, person_id, role_in_project, allocation_percent: 50 });
  }
  const staffTickets = [
    { ticket_no: 'eT-PP-0901', external_ticket_ref: 'EPBT-2026-00045', title: 'Counter staff cannot open the complaints inbox', category: 'access', category_details: { request_type: 'Tukar peranan', affected_user: 'Kaunter 3, Unit Aduan' }, incident_type: 'service_request', assignee_person_id: nurulId, support_level: 'L1', l1_assignee_label: 'CTSB | Nurul Nabilah' },
    { ticket_no: 'eT-PP-0902', title: 'Licence renewal page shows a blank form', category: 'defect', category_details: { screen: 'Pembaharuan lesen', affected: 'Satu unit atau jabatan', error_message: 'Tiada mesej, borang kosong' }, incident_type: 'bug_defect', assignee_person_id: ainaId, support_level: 'L2', l1_assignee_label: 'CTSB | Nurul Nabilah', l2_assignee_label: 'CTSB | Aina' },
  ];
  for (const t of staffTickets) {
    await store.addIssue({
      ...t,
      description: 'Reported by the council service desk.',
      priority: 'medium',
      module_code: 'PP',
      epbt_module: 'Portal Pengguna',
      intake_channel: 'helpdesk',
      client_pic: 'DBKL Service Desk',
      status: t.support_level === 'L2' ? 'in_progress' : 'open',
      project_id: projPortal,
      client_id: dbklId,
      reporter_user_id: zaliffUserId,
    });
  }
  await store.addProjectTask({
    project_id: projPortal,
    name: 'Review UAT sign-off checklist',
    task_kind: 'task',
    assignee_id: zaliffId,
    work_package_id: wpPortal,
    planned_start_date: dayOffset(0),
    planned_end_date: dayOffset(5),
    progress_percent: 0,
    status: 'new',
    estimated_hours: 4,
  });

  await alignCoreDemoWork(store);

  const bulkStats = await seedBulkVolumeData(store, {
    adminId,
    pmoId,
    people: [p1, p2, p3, p4, p5, p6],
    clientIds: [mohId, dbklId, mbsaId, uthmId],
    projectIds: [
      projPortal, projApi, projMaint, projMigration, projTender, projMaint2025,
    ],
    createdByUserId: pmoId,
  });

  await seedOsticketPreviewTickets(store, {
    adminId,
    pmoId,
    p4,
    p6,
    projPortal,
    pengerangId,
    mbjbId,
    mbpgId,
  });

  await store.addIssue({
    ticket_no: 'eT-CK-0206',
    title: 'Resit bayaran tidak keluar',
    description: 'Client submitted a payment receipt issue from the helpdesk portal.',
    external_ticket_ref: '15001',
    help_topic: 'Report a Module Problem',
    osticket_status: 'MSC - Open',
    osticket_department: 'QA Support',
    module_code: 'CK',
    incident_type: 'issue',
    category: 'other',
    priority: 'high',
    severity: 'high',
    client_priority: 'high',
    client_severity: 'high',
    status: 'open',
    support_level: 'L1',
    client_id: mbjbId,
    client_pic: 'JHR_AINA',
    intake_channel: 'helpdesk',
    source_system: 'osticket',
    reporter_user_id: zaliffUserId,
    billable: false,
  });

  await store.addNotification({
    user_id: adminId,
    type: 'info',
    title: 'Portfolio demo data loaded',
    body: 'Sample projects, helpdesk, backlog, and payment milestones are ready.',
    link: '/',
  });
  await store.addNotification({
    user_id: pmoId,
    type: 'issue_assigned',
    title: `Issue assigned: ${store.issues.find((i) => i.id === issueLogin)?.ticket_no}`,
    body: 'Users cannot login after weekend deployment',
    link: '/helpdesk',
    entity_type: 'issue',
    entity_id: issueLogin,
  });
  await store.addNotification({
    user_id: adminId,
    type: 'task_assigned',
    title: 'New task: Hotfix login session cookie',
    body: 'Promoted from backlog for PBT Portal',
    link: `/projects/${projPortal}`,
  });

  await store.appendAuditLog(
    { id: adminId, name: 'Admin User', email: 'admin@pmo.local', role: 'admin' },
    {
      action: 'seed',
      target_type: 'system',
      target_id: null,
      summary: `Demo seed v${DEMO_SEED_VERSION} loaded (core + bulk volume)`,
    },
  );

  return {
    users: { admin: 'admin@pmo.local / admin123', pmo: 'pmo@pmo.local / pmo123', finance: 'finance@pmo.local / finance123' },
    projects: projects.length + bulkStats.extraProjects,
    blScope,
    bulk: bulkStats,
  };
}

/** Keep core demo tickets, backlog items and tasks consistent with the live workflow. */
async function alignCoreDemoWork(store) {
  const codes = await ensureDemoShortCodes(store);
  const roster = new Set((await store.listAssignments()).map((a) => `${a.project_id}:${a.person_id}`));
  const ensureMember = async (projectId, personId) => {
    if (personId == null || roster.has(`${projectId}:${personId}`)) return;
    roster.add(`${projectId}:${personId}`);
    await store.addAssignment({ project_id: projectId, person_id: personId, role_in_project: 'Developer', allocation_percent: 50 });
  };
  for (const t of await store.listProjectTasks()) await ensureMember(t.project_id, t.assignee_id);

  const refs = [];
  for (const row of await store.listBacklogs()) {
    const b = { ...row };
    await ensureMember(b.project_id, b.assignee_person_id);
    const issue = b.issue_id ? await store.findIssueById(b.issue_id) : null;
    const moduleCode = b.module_code || issue?.module_code || null;
    const ref_no = nextBacklogRefNo({
      backlogs: refs,
      menu: issue ? 'HD' : 'GEN',
      projectShortCode: codes.get(Number(b.project_id)),
      moduleCode: moduleCode || 'XXX',
    });
    refs.push({ ref_no });
    const patch = { ref_no };
    if (issue) {
      Object.assign(patch, {
        module_code: moduleCode,
        client_id: b.client_id || issue.client_id || null,
        external_ticket_ref: issue.external_ticket_ref || null,
      });
      await store.updateIssue(issue.id, { backlog_ref: ref_no, project_id: b.project_id, status: 'in_progress' });
    }
    await store.updateBacklog(b.id, patch);
    const next = { ...b, ...patch };
    if (shouldAutoCreateTask(next)) {
      await createTaskFromBacklog(store, next, { assigneeId: next.assignee_person_id, actualHours: next.actual_hours ?? null });
    }
  }
}

async function seedOsticketPreviewTickets(store, ids) {
  const now = Date.now();
  const samples = [
    {
      ticket_no: 'eT-LA-0201',
      title: 'BAKI DI LEJAR 611001 DAN 731001 TIDAK SAMA',
      description: 'Client reported mismatched ledger balances and asked for urgent checking.',
      external_ticket_ref: '13237',
      help_topic: 'Report a Module Problem',
      osticket_status: 'MSC - Acknowledged',
      osticket_department: 'QA Support',
      module_code: 'LA',
      epbt_module: 'Lejer Am',
      incident_type: 'issue',
      category: 'other',
      priority: 'critical',
      severity: 'high',
      client_priority: 'critical',
      client_severity: 'high',
      status: 'in_progress',
      support_level: 'L1',
      client_id: ids.pengerangId,
      client_pic: 'SHIKIN',
      client_contact: 'PBT contact on file',
      billable: false,
      assignee_person_id: ids.p4,
      project_id: ids.projPortal,
    },
    {
      ticket_no: 'eT-PP-0202',
      title: 'Masalah di portal ekhidmat',
      description: 'Client cannot complete a portal transaction.',
      external_ticket_ref: '13782',
      help_topic: 'Report a System Failure',
      osticket_status: 'MSC - Open',
      osticket_department: 'QA Support',
      module_code: 'PP',
      epbt_module: 'Portal Pengguna',
      incident_type: 'bug_defect',
      category: 'defect',
      priority: 'critical',
      severity: 'high',
      client_priority: 'critical',
      client_severity: 'high',
      status: 'open',
      support_level: 'L1',
      client_id: ids.mbjbId,
      client_pic: 'JHR_ZARINA',
      billable: false,
      assignee_person_id: ids.p6,
      project_id: ids.projPortal,
    },
    {
      ticket_no: 'eT-WA-0203',
      title: 'Kontra wang amanah tak tally',
      description: 'Trust account contra does not tally after month-end.',
      external_ticket_ref: '14192',
      help_topic: 'Demand for Data',
      osticket_status: 'PBT - Awaiting Response',
      osticket_department: 'QA Support',
      module_code: 'WA',
      epbt_module: 'Wang Amanah & Deposit',
      incident_type: 'issue',
      category: 'data',
      priority: 'high',
      severity: 'high',
      client_priority: 'high',
      client_severity: 'high',
      status: 'waiting_agency',
      support_level: 'L2',
      client_id: ids.mbpgId,
      client_pic: 'JHR_NURUL',
      billable: false,
      assignee_person_id: ids.p4,
      project_id: ids.projPortal,
    },
  ];

  for (let i = 0; i < samples.length; i++) {
    const created = new Date(now - (i + 1) * 60 * 1000).toISOString();
    await store.addIssue({
      ...samples[i],
      intake_channel: 'helpdesk',
      source_system: 'osticket',
      reporter_user_id: ids.pmoId,
      l1_assignee_label: 'CTSB | Helpdesk L1',
      created_at: created,
      updated_at: created,
      submitted_at: created,
    });
  }
}
