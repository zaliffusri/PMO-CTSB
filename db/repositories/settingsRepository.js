import { defaultSettings } from '../../lib/defaultSettings.js';
import { resolveHelpdeskSlaPolicy } from '../../lib/sla.js';
import { resolveEpbtModules } from '../../lib/epbtModules.js';
import {
  SMTP_EMBED_KEY,
  applySmtpEmbedToSettings,
  embedSmtpIntoSettings,
  stripSmtpEmbedFromMileage,
} from '../../lib/smtpSettingsEmbed.js';
import {
  AZURE_AD_EMBED_KEY,
  applyAzureAdEmbedToSettings,
  embedAzureAdIntoSettings,
} from '../../lib/azureAdSettingsEmbed.js';
import { TEAMS_EMBED_KEY, resolveTeamsNotify } from '../../lib/teamsWorkflow.js';
import { AUDIT_LOG_MAX, nextId } from '../runtime/helpers.js';
import { isDbMode, dbSelect, dbInsert, dbUpsert } from '../runtime/query.js';

/** Legacy Graph embed key — ignore as a location; stop reading/writing Graph secrets. */
const LEGACY_MS_GRAPH_EMBED_KEY = '__pmo_ms_graph__';
const MS_CALENDAR_EMBED_KEY = '__pmo_ms_calendar__';
const SECRET_MILEAGE_KEYS = new Set([SMTP_EMBED_KEY, AZURE_AD_EMBED_KEY, LEGACY_MS_GRAPH_EMBED_KEY, MS_CALENDAR_EMBED_KEY, TEAMS_EMBED_KEY]);

async function ensureEpbtModulesColumn() {
  try {
    const { getPgPool } = await import('../runtime/pgPool.js');
    const pool = getPgPool();
    if (!pool) return false;
    await pool.query(`
      alter table public.settings_app
        add column if not exists epbt_modules jsonb not null default '[]'::jsonb;
    `);
    try {
      await pool.query("NOTIFY pgrst, 'reload schema'");
    } catch {
      /* best-effort */
    }
    await new Promise((r) => setTimeout(r, 400));
    return true;
  } catch (e) {
    console.warn('ensureEpbtModulesColumn failed:', e?.message || e);
    return false;
  }
}

function normalizeSettingsFromRaw(raw = {}) {
  const d = defaultSettings();
  const activity_locations =
    Array.isArray(raw.activity_locations) && raw.activity_locations.length > 0
      ? raw.activity_locations.map((x) => String(x).trim()).filter(Boolean)
      : d.activity_locations;
  const epbt_modules = resolveEpbtModules(raw.epbt_modules);
  const rawMileage = {
    ...(raw.mileage_from_office_km && typeof raw.mileage_from_office_km === 'object'
      ? raw.mileage_from_office_km
      : {}),
  };
  const withSecrets = applyAzureAdEmbedToSettings(
    applySmtpEmbedToSettings({ ...d, ...raw }, rawMileage),
    rawMileage,
  );
  const mileage = { ...rawMileage };
  for (const k of Object.keys(mileage)) {
    if (SECRET_MILEAGE_KEYS.has(k)) continue;
    if (!activity_locations.includes(k)) delete mileage[k];
  }
  return {
    ...d,
    ...withSecrets,
    activity_locations,
    epbt_modules,
    mileage_from_office_km: stripSmtpEmbedFromMileage(mileage),
    reference_office_name: withSecrets.reference_office_name != null && String(withSecrets.reference_office_name).trim()
      ? String(withSecrets.reference_office_name).trim()
      : d.reference_office_name,
    general_notes: withSecrets.general_notes != null ? String(withSecrets.general_notes) : d.general_notes,
    currency_code: withSecrets.currency_code != null && String(withSecrets.currency_code).trim()
      ? String(withSecrets.currency_code).trim().toUpperCase().slice(0, 8)
      : d.currency_code,
    org_display_name: withSecrets.org_display_name != null && String(withSecrets.org_display_name).trim()
      ? String(withSecrets.org_display_name).trim().slice(0, 80)
      : d.org_display_name,
    org_tagline: withSecrets.org_tagline != null ? String(withSecrets.org_tagline).slice(0, 200) : d.org_tagline,
    org_logo_url: withSecrets.org_logo_url || null,
    org_banner_url: withSecrets.org_banner_url || null,
    smtp_service: withSecrets.smtp_service != null ? String(withSecrets.smtp_service) : d.smtp_service,
    smtp_host: withSecrets.smtp_host != null ? String(withSecrets.smtp_host) : d.smtp_host,
    smtp_port: Number.isFinite(Number(withSecrets.smtp_port)) ? Number(withSecrets.smtp_port) : d.smtp_port,
    smtp_secure: withSecrets.smtp_secure === true || withSecrets.smtp_secure === 'true',
    smtp_user: withSecrets.smtp_user != null ? String(withSecrets.smtp_user) : d.smtp_user,
    smtp_pass: withSecrets.smtp_pass != null ? String(withSecrets.smtp_pass) : d.smtp_pass,
    smtp_from: withSecrets.smtp_from != null ? String(withSecrets.smtp_from) : d.smtp_from,
    azure_ad_client_id: withSecrets.azure_ad_client_id != null ? String(withSecrets.azure_ad_client_id) : d.azure_ad_client_id,
    azure_ad_tenant_id: withSecrets.azure_ad_tenant_id != null && String(withSecrets.azure_ad_tenant_id).trim()
      ? String(withSecrets.azure_ad_tenant_id).trim()
      : d.azure_ad_tenant_id,
    azure_ad_client_secret: withSecrets.azure_ad_client_secret != null ? String(withSecrets.azure_ad_client_secret) : d.azure_ad_client_secret,
    azure_ad_client_certificate: withSecrets.azure_ad_client_certificate != null ? String(withSecrets.azure_ad_client_certificate) : d.azure_ad_client_certificate,
    azure_ad_client_private_key: withSecrets.azure_ad_client_private_key != null ? String(withSecrets.azure_ad_client_private_key) : d.azure_ad_client_private_key,
    azure_ad_allow_signup: withSecrets.azure_ad_allow_signup !== false,
    teams_calendar_sync: withSecrets.teams_calendar_sync !== false,
    helpdesk_sla: resolveHelpdeskSlaPolicy({ helpdesk_sla: withSecrets.helpdesk_sla }),
    teams_notify: resolveTeamsNotify(rawMileage[TEAMS_EMBED_KEY] || raw.teams_notify),
    ms_calendar_tokens: rawMileage[MS_CALENDAR_EMBED_KEY] && typeof rawMileage[MS_CALENDAR_EMBED_KEY] === 'object'
      ? rawMileage[MS_CALENDAR_EMBED_KEY]
      : (raw.ms_calendar_tokens && typeof raw.ms_calendar_tokens === 'object' ? raw.ms_calendar_tokens : {}),
  };
}

function buildSettingsAppRow(settings) {
  const s = embedAzureAdIntoSettings(embedSmtpIntoSettings({ ...(settings || {}) }));
  const mileage = {
    ...(s.mileage_from_office_km && typeof s.mileage_from_office_km === 'object'
      ? s.mileage_from_office_km
      : {}),
  };
  if (!mileage[SMTP_EMBED_KEY]) {
    embedSmtpIntoSettings(s);
    Object.assign(mileage, s.mileage_from_office_km || {});
  }
  delete mileage[LEGACY_MS_GRAPH_EMBED_KEY];
  if (s.ms_calendar_tokens && typeof s.ms_calendar_tokens === 'object') {
    mileage[MS_CALENDAR_EMBED_KEY] = s.ms_calendar_tokens;
  }
  mileage[TEAMS_EMBED_KEY] = resolveTeamsNotify(s.teams_notify);
  return {
    id: 1,
    activity_locations: s.activity_locations ?? [],
    epbt_modules: resolveEpbtModules(s.epbt_modules),
    reference_office_name: s.reference_office_name ?? 'Main Office',
    mileage_from_office_km: mileage,
    general_notes: s.general_notes ?? '',
    currency_code: s.currency_code ?? 'MYR',
    updated_at: new Date().toISOString(),
    org_display_name: s.org_display_name ?? null,
    org_tagline: s.org_tagline ?? null,
    org_logo_url: s.org_logo_url ?? null,
    org_banner_url: s.org_banner_url ?? null,
    helpdesk_sla: s.helpdesk_sla ?? null,
  };
}

async function upsertSettingsAppRow(settings) {
  const optionalColumns = ['helpdesk_sla', 'org_display_name', 'org_tagline', 'org_logo_url', 'org_banner_url', 'epbt_modules'];
  let row = buildSettingsAppRow(settings);
  let ensured = false;
  try {
    await dbUpsert('settings_app', row, { onConflict: 'id', returning: false });
    return;
  } catch (error) {
    const msg = String(error?.message || '');
    const isSchemaError = /schema cache|PGRST204|Could not find|does not exist|column/i.test(msg);
    if (!isSchemaError) throw error;
    if (!ensured && /epbt_modules/i.test(msg)) {
      ensured = true;
      const ok = await ensureEpbtModulesColumn();
      if (ok) {
        try {
          await dbUpsert('settings_app', row, { onConflict: 'id', returning: false });
          return;
        } catch {
          /* fall through to column drop retries */
        }
      }
    }
  }
  for (const column of optionalColumns) {
    const next = { ...row };
    delete next[column];
    row = next;
    try {
      await dbUpsert('settings_app', row, { onConflict: 'id', returning: false });
      return;
    } catch (error) {
      const isSchemaError = /schema cache|PGRST204|Could not find|does not exist|column/i.test(
        String(error?.message || ''),
      );
      if (!isSchemaError) throw error;
    }
  }
  await dbUpsert('settings_app', row, { onConflict: 'id', returning: false });
}

function mergeSettingsPatch(cur, patch, prevSmtpEmbed) {
  const next = { ...cur, ...patch };
  if (patch.activity_locations) {
    next.activity_locations = patch.activity_locations.map((x) => String(x).trim()).filter(Boolean);
  }
  if (patch.epbt_modules !== undefined) {
    next.epbt_modules = resolveEpbtModules(patch.epbt_modules);
  }
  if (patch.mileage_from_office_km !== undefined) {
    next.mileage_from_office_km = { ...patch.mileage_from_office_km };
  }
  const allowed = new Set(next.activity_locations);
  next.mileage_from_office_km = { ...(next.mileage_from_office_km || {}) };
  for (const k of Object.keys(next.mileage_from_office_km)) {
    if (SECRET_MILEAGE_KEYS.has(k)) continue;
    if (!allowed.has(k)) delete next.mileage_from_office_km[k];
  }
  if (prevSmtpEmbed && typeof prevSmtpEmbed === 'object' && !String(next.smtp_pass || '').trim()) {
    Object.assign(next, applySmtpEmbedToSettings(next, { [SMTP_EMBED_KEY]: prevSmtpEmbed }));
  }
  const prevAzureEmbed = cur?.mileage_from_office_km?.[AZURE_AD_EMBED_KEY];
  if (prevAzureEmbed && typeof prevAzureEmbed === 'object') {
    Object.assign(next, applyAzureAdEmbedToSettings(next, { [AZURE_AD_EMBED_KEY]: prevAzureEmbed }));
    if (!String(next.azure_ad_client_secret || '').trim() && prevAzureEmbed.azure_ad_client_secret) {
      next.azure_ad_client_secret = prevAzureEmbed.azure_ad_client_secret;
    }
    if (!String(next.azure_ad_client_certificate || '').trim() && prevAzureEmbed.azure_ad_client_certificate) {
      next.azure_ad_client_certificate = prevAzureEmbed.azure_ad_client_certificate;
    }
    if (!String(next.azure_ad_client_private_key || '').trim() && prevAzureEmbed.azure_ad_client_private_key) {
      next.azure_ad_client_private_key = prevAzureEmbed.azure_ad_client_private_key;
    }
  }
  if (patch.teams_calendar_sync !== undefined) {
    next.teams_calendar_sync = patch.teams_calendar_sync !== false && patch.teams_calendar_sync !== 'false';
  }
  const prevCalendarTokens = cur?.ms_calendar_tokens
    || cur?.mileage_from_office_km?.[MS_CALENDAR_EMBED_KEY];
  if (patch.ms_calendar_tokens !== undefined) {
    next.ms_calendar_tokens = patch.ms_calendar_tokens && typeof patch.ms_calendar_tokens === 'object'
      ? patch.ms_calendar_tokens
      : {};
  } else if (prevCalendarTokens && typeof prevCalendarTokens === 'object') {
    next.ms_calendar_tokens = prevCalendarTokens;
  }
  delete next.mileage_from_office_km[LEGACY_MS_GRAPH_EMBED_KEY];
  delete next.ms_graph_tenant_id;
  delete next.ms_graph_client_id;
  delete next.ms_graph_client_secret;
  next.teams_notify = resolveTeamsNotify(patch.teams_notify !== undefined ? patch.teams_notify : cur?.teams_notify);
  next.mileage_from_office_km[TEAMS_EMBED_KEY] = next.teams_notify;
  embedSmtpIntoSettings(next);
  embedAzureAdIntoSettings(next);
  return next;
}

export function createSettingsRepository(ctx, getStore) {
  const { getData, save } = ctx;

  async function getSettings() {
    if (!isDbMode()) {
      return normalizeSettingsFromRaw(getData().settings || {});
    }
    const row = await dbSelect('settings_app', { filters: { id: 1 }, maybeSingle: true });
    if (!row) return normalizeSettingsFromRaw({});
    const { id: _id, updated_at: _updatedAt, ...settingsRaw } = row;
    return normalizeSettingsFromRaw(settingsRaw);
  }

  return {
    /** @deprecated Prefer listAuditLog() — sync getter is local-only. */
    get audit_log() {
      return [...(getData().audit_log || [])];
    },

    getSettings,

    async updateSettings(patch) {
      if (!isDbMode()) {
        const data = getData();
        const cur = await getSettings();
        const prevSmtpEmbed = data.settings?.mileage_from_office_km?.[SMTP_EMBED_KEY];
        const next = mergeSettingsPatch(cur, patch, prevSmtpEmbed);
        data.settings = next;
        save();
        return;
      }
      const cur = await getSettings();
      const existing = await dbSelect('settings_app', { filters: { id: 1 }, maybeSingle: true });
      const prevSmtpEmbed = existing?.mileage_from_office_km?.[SMTP_EMBED_KEY];
      const next = mergeSettingsPatch(cur, patch, prevSmtpEmbed);
      await upsertSettingsAppRow(next);
    },

    async saveMicrosoftCalendarTokens(tokens) {
      await this.updateSettings({
        ms_calendar_tokens: tokens && typeof tokens === 'object' ? tokens : {},
      });
    },

    async appendAuditLog(actor, entry) {
      const row = {
        at: new Date().toISOString(),
        user_id: actor?.id ?? null,
        user_email: actor?.email ?? null,
        user_name: actor?.name ?? null,
        action: entry.action,
        target_type: entry.target_type,
        target_id: entry.target_id ?? null,
        summary: String(entry.summary || ''),
        detail: entry.detail !== undefined ? entry.detail : null,
      };
      // Never send id — Postgres identity/serial must allocate it.
      delete row.id;
      if (!isDbMode()) {
        const data = getData();
        if (!data.audit_log) data.audit_log = [];
        data.audit_log.push({ id: nextId(data.audit_log), ...row });
        if (data.audit_log.length > AUDIT_LOG_MAX) {
          data.audit_log = data.audit_log.slice(-AUDIT_LOG_MAX);
        }
        save();
        return;
      }
      try {
        await dbInsert('audit_log', row, { returning: false });
      } catch (e) {
        // Do not fail the parent mutation (e.g. activity create) on audit PK/sequence drift.
        console.error('appendAuditLog failed:', e?.message || e);
      }
    },

    async listAuditLog({ limit = 100, offset = 0, user_id: filterUserId } = {}) {
      const lim = Math.min(500, Math.max(1, +limit || 100));
      const off = Math.max(0, +offset || 0);
      if (!isDbMode()) {
        let rows = [...(getData().audit_log || [])].sort((a, b) => new Date(b.at) - new Date(a.at));
        if (filterUserId != null && filterUserId !== '') {
          const uid = +filterUserId;
          if (!Number.isNaN(uid)) {
            rows = rows.filter((r) => r.user_id === uid);
          }
        }
        const total = rows.length;
        return { entries: rows.slice(off, off + lim), total, limit: lim, offset: off };
      }
      let rows = await dbSelect('audit_log', { order: 'at', ascending: false });
      if (filterUserId != null && filterUserId !== '') {
        const uid = +filterUserId;
        if (!Number.isNaN(uid)) {
          rows = rows.filter((r) => r.user_id === uid);
        }
      }
      const total = rows.length;
      return { entries: rows.slice(off, off + lim), total, limit: lim, offset: off };
    },
  };
}
