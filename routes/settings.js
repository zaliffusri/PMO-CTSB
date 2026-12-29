import { Router } from 'express';
import { store } from '../db/store.js';
import { requireAdmin } from '../middleware/requireAuth.js';
import { defaultSettings } from '../lib/defaultSettings.js';
import { validateHelpdeskSlaPayload } from '../lib/sla.js';
import { validateEpbtModulesPayload } from '../lib/epbtModules.js';
import { validateImageDataUrl } from '../lib/validateImageDataUrl.js';
import { isMailerConfigured, invalidateMailerCache, sendAssignmentEmail } from '../lib/mailer.js';
import { mergeTeamsNotify, publicTeamsNotify, resolveTeamsNotify, sendTeamsNotification } from '../lib/teamsWorkflow.js';
import { publicSmtpStatus, resolveSmtpConfig } from '../lib/smtpConfig.js';
import {
  publicTeamsCalendarStatus,
  resolveTeamsCalendarConfig,
  testTeamsCalendarConnection,
} from '../lib/teamsCalendarSync.js';

export const settingsRouter = Router();

async function settingsForClient(raw, { includeSecrets = false } = {}) {
  const s = { ...raw };
  const passSet = Boolean(String(s.smtp_pass || '').trim());
  delete s.smtp_pass;
  delete s.ms_graph_client_secret;
  delete s.ms_graph_tenant_id;
  delete s.ms_graph_client_id;
  const azureSecretSet = Boolean(String(s.azure_ad_client_secret || '').trim());
  const azureCertificateSet = Boolean(
    String(s.azure_ad_client_certificate || '').trim()
    && String(s.azure_ad_client_private_key || '').trim(),
  );
  const azureClientId = String(s.azure_ad_client_id || '').trim();
  delete s.azure_ad_client_secret;
  delete s.azure_ad_client_certificate;
  delete s.azure_ad_client_private_key;
  delete s.ms_calendar_tokens;
  return {
    ...s,
    teams_notify: publicTeamsNotify(s.teams_notify),
    azure_ad_client_id: azureClientId,
    azure_ad_tenant_id: String(s.azure_ad_tenant_id || 'common').trim() || 'common',
    azure_ad_allow_signup: s.azure_ad_allow_signup !== false,
    azure_ad_secret_set: azureSecretSet,
    azure_ad_certificate_set: azureCertificateSet,
    azure_ad_configured: Boolean(azureClientId || String(process.env.AZURE_AD_CLIENT_ID || '').trim()),
    teams_calendar_sync: s.teams_calendar_sync !== false,
    ...publicTeamsCalendarStatus(await resolveTeamsCalendarConfig()),
    smtp_pass_set: passSet,
    smtp_configured: await isMailerConfigured(),
    smtp_status: await publicSmtpStatus(),
    ...(includeSecrets ? {} : {}),
  };
}

export async function publicBrandingPayload() {
  const s = await store.getSettings();
  return {
    org_display_name: s.org_display_name,
    org_tagline: s.org_tagline,
    org_logo_url: s.org_logo_url || null,
    org_banner_url: s.org_banner_url || null,
  };
}

settingsRouter.get('/', async (req, res) => {
  res.json(await settingsForClient(await store.getSettings()));
});

settingsRouter.put('/', requireAdmin, async (req, res) => {
  const body = req.body || {};
  const patch = {};

  if (body.activity_locations !== undefined) {
    if (!Array.isArray(body.activity_locations)) {
      return res.status(400).json({ error: 'activity_locations must be an array' });
    }
    const locs = body.activity_locations
      .map((s) => String(s ?? '').trim())
      .filter(Boolean);
    if (locs.length === 0) {
      return res.status(400).json({ error: 'At least one activity location is required' });
    }
    patch.activity_locations = locs;
  }

  if (body.epbt_modules !== undefined) {
    const checked = validateEpbtModulesPayload(body.epbt_modules);
    if (!checked.ok) {
      return res.status(400).json({ error: checked.error });
    }
    patch.epbt_modules = checked.modules;
  }

  if (body.helpdesk_sla !== undefined) {
    const checked = validateHelpdeskSlaPayload(body.helpdesk_sla);
    if (!checked.ok) return res.status(400).json({ error: checked.error });
    patch.helpdesk_sla = checked.policy;
  }

  if (body.reference_office_name !== undefined) {
    patch.reference_office_name = String(body.reference_office_name ?? '').trim() || defaultSettings().reference_office_name;
  }

  if (body.mileage_from_office_km !== undefined) {
    if (body.mileage_from_office_km !== null && typeof body.mileage_from_office_km !== 'object') {
      return res.status(400).json({ error: 'mileage_from_office_km must be an object' });
    }
    const next = {};
    if (body.mileage_from_office_km && typeof body.mileage_from_office_km === 'object') {
      for (const [k, v] of Object.entries(body.mileage_from_office_km)) {
        const key = String(k).trim();
        if (!key) continue;
        const n = Number(v);
        if (Number.isFinite(n) && n >= 0) next[key] = n;
        else if (v === '' || v === null || v === undefined) next[key] = 0;
      }
    }
    patch.mileage_from_office_km = next;
  }

  if (body.general_notes !== undefined) {
    patch.general_notes = body.general_notes == null ? '' : String(body.general_notes);
  }

  if (body.currency_code !== undefined) {
    const c = String(body.currency_code ?? '').trim().toUpperCase();
    patch.currency_code = c.slice(0, 8) || defaultSettings().currency_code;
  }

  if (body.org_display_name !== undefined) {
    patch.org_display_name = String(body.org_display_name ?? '').trim().slice(0, 80)
      || defaultSettings().org_display_name;
  }

  if (body.org_tagline !== undefined) {
    patch.org_tagline = String(body.org_tagline ?? '').slice(0, 200);
  }

  if (body.org_logo_url !== undefined) {
    patch.org_logo_url = body.org_logo_url === null || body.org_logo_url === ''
      ? null
      : validateImageDataUrl(body.org_logo_url, { maxBytes: 120_000, field: 'org_logo_url' });
  }

  if (body.org_banner_url !== undefined) {
    patch.org_banner_url = body.org_banner_url === null || body.org_banner_url === ''
      ? null
      : validateImageDataUrl(body.org_banner_url, { maxBytes: 320_000, field: 'org_banner_url' });
  }

  if (body.smtp_service !== undefined) {
    patch.smtp_service = String(body.smtp_service ?? '').trim().toLowerCase().slice(0, 32);
  }
  if (body.smtp_host !== undefined) {
    patch.smtp_host = String(body.smtp_host ?? '').trim().slice(0, 200);
  }
  if (body.smtp_port !== undefined) {
    const p = Number(body.smtp_port);
    patch.smtp_port = Number.isFinite(p) && p > 0 ? Math.min(65535, Math.floor(p)) : 587;
  }
  if (body.smtp_secure !== undefined) {
    patch.smtp_secure = body.smtp_secure === true || body.smtp_secure === 'true';
  }
  if (body.smtp_user !== undefined) {
    patch.smtp_user = String(body.smtp_user ?? '').trim().slice(0, 200);
  }
  if (body.smtp_from !== undefined) {
    patch.smtp_from = String(body.smtp_from ?? '').trim().slice(0, 200);
  }
  if (body.smtp_pass !== undefined) {
    const pass = String(body.smtp_pass ?? '');
    // Empty string = keep existing password (UI leaves blank when unchanged)
    if (pass.trim()) {
      patch.smtp_pass = pass.replace(/\s/g, '');
    }
  }
  if (body.clear_smtp_pass === true) {
    patch.smtp_pass = '';
  }

  if (body.azure_ad_client_id !== undefined) {
    patch.azure_ad_client_id = String(body.azure_ad_client_id ?? '').trim().slice(0, 80);
  }
  if (body.azure_ad_tenant_id !== undefined) {
    const tenant = String(body.azure_ad_tenant_id ?? '').trim().slice(0, 80);
    patch.azure_ad_tenant_id = tenant || 'common';
  }
  if (body.azure_ad_allow_signup !== undefined) {
    patch.azure_ad_allow_signup = body.azure_ad_allow_signup === true || body.azure_ad_allow_signup === 'true';
  }
  if (body.azure_ad_client_secret !== undefined) {
    const secret = String(body.azure_ad_client_secret ?? '');
    if (secret.trim()) patch.azure_ad_client_secret = secret.trim();
  }
  if (body.clear_azure_ad_secret === true) {
    patch.azure_ad_client_secret = '';
  }
  if (body.azure_ad_client_certificate !== undefined) {
    const cert = String(body.azure_ad_client_certificate ?? '');
    if (cert.trim()) patch.azure_ad_client_certificate = cert.trim();
  }
  if (body.azure_ad_client_private_key !== undefined) {
    const key = String(body.azure_ad_client_private_key ?? '');
    if (key.trim()) patch.azure_ad_client_private_key = key.trim();
  }
  if (body.clear_azure_ad_certificate === true) {
    patch.azure_ad_client_certificate = '';
    patch.azure_ad_client_private_key = '';
  }
  if (body.teams_calendar_sync !== undefined) {
    patch.teams_calendar_sync = body.teams_calendar_sync === true || body.teams_calendar_sync === 'true';
  }

  const cur = await store.getSettings();
  if (body.teams_notify !== undefined) {
    const merged = mergeTeamsNotify(cur.teams_notify, body.teams_notify);
    if (!merged.ok) return res.status(400).json({ error: merged.error });
    patch.teams_notify = merged.value;
  }

  // Changing provider with the old password left in place causes Gmail 535 BadCredentials
  // (e.g. Microsoft 365 password kept after switching back to Gmail).
  const nextService = patch.smtp_service !== undefined
    ? String(patch.smtp_service || '').toLowerCase()
    : String(cur.smtp_service || '').toLowerCase();
  const curService = String(cur.smtp_service || '').toLowerCase();
  const providerChanged = patch.smtp_service !== undefined && nextService !== curService;
  const passProvided = Boolean(patch.smtp_pass && String(patch.smtp_pass).trim());
  if (providerChanged && !passProvided && !body.clear_smtp_pass) {
    return res.status(400).json({
      error: 'Re-enter the email password when changing provider (Gmail App Password or Microsoft 365 password). Leaving it blank keeps the old password and login will fail.',
    });
  }

  if (Object.keys(patch).length === 0) {
    return res.status(400).json({ error: 'Nothing to update' });
  }

  await store.updateSettings(patch);
  invalidateMailerCache();
  await store.appendAuditLog(req.user, {
    action: 'update',
    target_type: 'settings',
    target_id: null,
    summary: 'Updated system settings',
    detail: {
      fields: Object.keys(patch).map((k) => (
        k === 'smtp_pass' || k === 'azure_ad_client_secret' || k === 'azure_ad_client_certificate' || k === 'azure_ad_client_private_key'
          ? `${k}(updated)`
          : k
      )),
    },
  });
  try {
    await store.persistToSupabase();
  } catch (e) {
    console.warn('settings persist:', e.message);
  }
  res.json(await settingsForClient(await store.getSettings()));
});

/** Admin: send a test email using current SMTP config. */
settingsRouter.post('/test-email', requireAdmin, async (req, res) => {
  const to = String(req.body?.to || req.user?.email || '').trim();
  if (!to || !to.includes('@')) {
    return res.status(400).json({ error: 'Provide a valid recipient email in "to"' });
  }
  if (!(await isMailerConfigured())) {
    return res.status(503).json({
      error: 'SMTP is not configured. Save Gmail/SMTP settings first (Settings → Email).',
      smtp_status: await publicSmtpStatus(),
    });
  }
  try {
    const result = await sendAssignmentEmail({
      to,
      personName: req.user?.name || 'Admin',
      projectName: 'SMTP configuration test',
      roleInProject: null,
      assignedBy: 'C360 Settings',
      action: 'assigned',
      external: true,
    });
    if (!result.sent) {
      return res.status(502).json({ error: result.reason || 'Failed to send', smtp_status: await publicSmtpStatus() });
    }
    const cfg = await resolveSmtpConfig();
    res.json({ ok: true, to, smtp_status: await publicSmtpStatus(), config: { source: cfg.source } });
  } catch (e) {
    const raw = String(e?.message || e || 'SMTP send failed');
    const badCreds = /535|BadCredentials|Username and Password not accepted/i.test(raw);
    const cfg = await resolveSmtpConfig();
    res.status(502).json({
      error: badCreds
        ? `Gmail login rejected for ${cfg.user || 'this account'}. Use an App Password created while logged into THAT same Gmail (Google Account → Security → App passwords), then save it again in Settings → Email. Normal Gmail password will not work.`
        : raw,
    });
  }
});

/** Admin: post a test card through each saved Teams workflow, even before Teams is turned on. */
settingsRouter.post('/test-teams', requireAdmin, async (req, res) => {
  const to = String(req.body?.to || req.user?.email || '').trim();
  if (!to.includes('@')) return res.status(400).json({ error: 'Provide a valid recipient email in "to"' });
  const cfg = resolveTeamsNotify((await store.getSettings()).teams_notify);
  if (!cfg.url) return res.status(400).json({ error: 'Save the workflow link first.' });
  const failed = [];
  for (const [name, url] of [['Main', cfg.url], ['Backup', cfg.backup_url]]) {
    if (!url) continue;
    try {
      await sendTeamsNotification({ url }, {
        to,
        category: 'Settings',
        heading: 'Teams notifications are working',
        intro: `${name} workflow test. PMO work notifications will arrive here.`,
        tone: 'success',
        link: '/my-work',
        ctaLabel: 'Open PMO',
      });
    } catch (e) {
      failed.push(`${name} workflow: ${e.message}`);
    }
  }
  if (failed.length) return res.status(502).json({ error: failed.join('. ') });
  res.json({ ok: true, to, backup_tested: Boolean(cfg.backup_url) });
});

/** Admin: confirm Graph app credentials can reach Outlook / Teams calendars. */
settingsRouter.post('/test-teams-calendar', requireAdmin, async (req, res) => {
  const mailbox = String(req.body?.mailbox || req.user?.email || '').trim();
  try {
    const result = await testTeamsCalendarConnection({ mailbox });
    res.json(result);
  } catch (e) {
    const status = e?.code === 'disabled' || e?.code === 'missing_credentials' || e?.code === 'tenant_guid_required'
      ? 400
      : 502;
    res.status(status).json({ error: e?.message || 'Teams calendar test failed' });
  }
});
