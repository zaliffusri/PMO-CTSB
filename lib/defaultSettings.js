/** Default activity site presets (Calendar location dropdown). Kept in sync with frontend `constants/activityLocations.js`. */
import { EPBT_MODULES } from './epbtModules.js';
import { defaultHelpdeskSlaPolicy } from './sla.js';

export const DEFAULT_ACTIVITY_LOCATIONS = [
  'MBJB',
  'MBIP Medini',
  'MBPG',
  'MPKU',
  'MDKT',
  'MPPN',
  'MDSR',
  'MPK',
  'MDYP',
  'MPBP',
  'MDM',
  'MPM',
  'MDL',
  'MPS',
  'MDT',
  'MPP',
  'NUSAJAYA',
  'SAJ',
  'MBDK',
  'MBKuantan',
  'MSC Office',
];

export function defaultSettings() {
  return {
    activity_locations: [...DEFAULT_ACTIVITY_LOCATIONS],
    /** ePBT / backlog / helpdesk module catalog ({ code, label }[]). */
    epbt_modules: EPBT_MODULES.map((m) => ({ ...m })),
    /** Display name for the reference point used for mileage (e.g. main office). */
    reference_office_name: 'JB Office',
    /** Distance in km from reference office to each preset location (optional per key). */
    mileage_from_office_km: {},
    /** Free-form notes shown internally (e.g. policy reminders). */
    general_notes: '',
    /** ISO 4217 code for mileage / claims context. */
    currency_code: 'MYR',
    org_display_name: 'C360',
    org_tagline: 'PROJECT MANAGEMENT',
    org_logo_url: '/brand/c360-pm.png',
    org_banner_url: null,
    /** SMTP — optional; falls back to process.env SMTP_* when empty. */
    smtp_service: '',
    smtp_host: '',
    smtp_port: 587,
    smtp_secure: false,
    smtp_user: '',
    smtp_pass: '',
    smtp_from: '',
    azure_ad_client_id: '',
    azure_ad_tenant_id: 'common',
    azure_ad_client_secret: '',
    azure_ad_client_certificate: '',
    azure_ad_client_private_key: '',
    azure_ad_allow_signup: true,
    /** When true, PMO calendar create/edit/cancel writes Outlook / Teams events. */
    teams_calendar_sync: true,
    /** Helpdesk SLA: 48 working hours by default; holidays editable later. */
    helpdesk_sla: defaultHelpdeskSlaPolicy(),
  };
}
