/** Persist Azure AD SSO inside mileage JSONB (same pattern as SMTP). */
export const AZURE_AD_EMBED_KEY = '__pmo_azure_ad__';

export function buildAzureAdEmbed(settings = {}) {
  return {
    azure_ad_client_id: settings.azure_ad_client_id != null ? String(settings.azure_ad_client_id) : '',
    azure_ad_tenant_id: settings.azure_ad_tenant_id != null ? String(settings.azure_ad_tenant_id) : 'common',
    azure_ad_client_secret: settings.azure_ad_client_secret != null ? String(settings.azure_ad_client_secret) : '',
    azure_ad_client_certificate: settings.azure_ad_client_certificate != null ? String(settings.azure_ad_client_certificate) : '',
    azure_ad_client_private_key: settings.azure_ad_client_private_key != null ? String(settings.azure_ad_client_private_key) : '',
    azure_ad_allow_signup: settings.azure_ad_allow_signup !== false,
    teams_calendar_sync: settings.teams_calendar_sync !== false,
  };
}

function keepSecret(fromFlat, existing, key) {
  if (!String(fromFlat[key] || '').trim() && existing?.[key]) {
    fromFlat[key] = existing[key];
  }
}

export function embedAzureAdIntoSettings(settings) {
  if (!settings || typeof settings !== 'object') return settings;
  const mileage = {
    ...(settings.mileage_from_office_km && typeof settings.mileage_from_office_km === 'object'
      ? settings.mileage_from_office_km
      : {}),
  };
  const existing = mileage[AZURE_AD_EMBED_KEY];
  const fromFlat = buildAzureAdEmbed(settings);
  keepSecret(fromFlat, existing, 'azure_ad_client_secret');
  keepSecret(fromFlat, existing, 'azure_ad_client_certificate');
  keepSecret(fromFlat, existing, 'azure_ad_client_private_key');
  const flatUsable = Boolean(String(fromFlat.azure_ad_client_id || '').trim());
  if (flatUsable) {
    mileage[AZURE_AD_EMBED_KEY] = fromFlat;
  } else if (existing && typeof existing === 'object') {
    mileage[AZURE_AD_EMBED_KEY] = {
      ...existing,
      teams_calendar_sync: fromFlat.teams_calendar_sync,
    };
  } else {
    mileage[AZURE_AD_EMBED_KEY] = fromFlat;
  }
  settings.mileage_from_office_km = mileage;
  return settings;
}

export function applyAzureAdEmbedToSettings(settings, mileage) {
  const embedded = mileage && typeof mileage === 'object' ? mileage[AZURE_AD_EMBED_KEY] : null;
  if (!embedded || typeof embedded !== 'object') return settings;
  const hasFlatId = Boolean(String(settings.azure_ad_client_id || '').trim());
  const teamsSync = Object.prototype.hasOwnProperty.call(embedded, 'teams_calendar_sync')
    ? embedded.teams_calendar_sync !== false
    : settings.teams_calendar_sync !== false;
  if (hasFlatId) {
    return {
      ...settings,
      azure_ad_client_secret: String(settings.azure_ad_client_secret || '').trim()
        ? settings.azure_ad_client_secret
        : (embedded.azure_ad_client_secret != null ? String(embedded.azure_ad_client_secret) : settings.azure_ad_client_secret),
      azure_ad_client_certificate: String(settings.azure_ad_client_certificate || '').trim()
        ? settings.azure_ad_client_certificate
        : (embedded.azure_ad_client_certificate != null ? String(embedded.azure_ad_client_certificate) : settings.azure_ad_client_certificate),
      azure_ad_client_private_key: String(settings.azure_ad_client_private_key || '').trim()
        ? settings.azure_ad_client_private_key
        : (embedded.azure_ad_client_private_key != null ? String(embedded.azure_ad_client_private_key) : settings.azure_ad_client_private_key),
      teams_calendar_sync: teamsSync,
    };
  }
  return {
    ...settings,
    azure_ad_client_id: embedded.azure_ad_client_id != null ? String(embedded.azure_ad_client_id) : '',
    azure_ad_tenant_id: embedded.azure_ad_tenant_id != null ? String(embedded.azure_ad_tenant_id) : 'common',
    azure_ad_client_secret: embedded.azure_ad_client_secret != null ? String(embedded.azure_ad_client_secret) : '',
    azure_ad_client_certificate: embedded.azure_ad_client_certificate != null ? String(embedded.azure_ad_client_certificate) : '',
    azure_ad_client_private_key: embedded.azure_ad_client_private_key != null ? String(embedded.azure_ad_client_private_key) : '',
    azure_ad_allow_signup: embedded.azure_ad_allow_signup !== false,
    teams_calendar_sync: teamsSync,
  };
}

export function stripAzureAdEmbedFromMileage(mileage) {
  if (!mileage || typeof mileage !== 'object') return {};
  const next = { ...mileage };
  delete next[AZURE_AD_EMBED_KEY];
  return next;
}
