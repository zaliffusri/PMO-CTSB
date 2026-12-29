import { resolveEpbtModules } from '../../../lib/epbtModules.js';

export { btnPrimary, btnSecondary, btnSecondarySm, card, inputStyle } from '../../styles/commonStyles';
export const labelMuted = { color: 'var(--text-muted)', fontSize: '0.85rem', marginTop: '0.35rem' };

export function mapApiToForm(s) {
  return {
    activity_locations_text: (s.activity_locations || []).join('\n'),
    epbt_modules: resolveEpbtModules(s.epbt_modules),
    reference_office_name: s.reference_office_name || '',
    general_notes: s.general_notes || '',
    currency_code: s.currency_code || 'MYR',
    mileage_from_office_km: { ...(s.mileage_from_office_km || {}) },
    org_display_name: s.org_display_name || 'C360',
    org_tagline: s.org_tagline || '',
    org_logo_url: s.org_logo_url || null,
    org_banner_url: s.org_banner_url || null,
    smtp_service: s.smtp_service || 'gmail',
    smtp_host: s.smtp_host || '',
    smtp_port: s.smtp_port || 587,
    smtp_secure: Boolean(s.smtp_secure),
    smtp_user: s.smtp_user || '',
    smtp_from: s.smtp_from || '',
    smtp_pass_set: Boolean(s.smtp_pass_set),
    smtp_configured: Boolean(s.smtp_configured),
    azure_ad_client_id: s.azure_ad_client_id || '',
    azure_ad_tenant_id: s.azure_ad_tenant_id || 'common',
    azure_ad_allow_signup: s.azure_ad_allow_signup !== false,
    azure_ad_secret_set: Boolean(s.azure_ad_secret_set),
    azure_ad_certificate_set: Boolean(s.azure_ad_certificate_set),
    azure_ad_configured: Boolean(s.azure_ad_configured),
    teams_calendar_sync: s.teams_calendar_sync !== false,
    teams_calendar_ready: Boolean(s.teams_calendar_ready),
    teams_calendar_reason: s.teams_calendar_reason || null,
    helpdesk_sla: s.helpdesk_sla || null,
    teams_notify: s.teams_notify || { enabled: false, url_set: false, backup_set: false },
  };
}
