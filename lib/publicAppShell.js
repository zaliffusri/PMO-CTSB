import { store } from '../db/store.js';
import { publicBrandingPayload } from '../routes/settings.js';
import { isAzureAdConfigured, resolveAzureAdConfig } from './microsoftSso.js';
import { cachedAsync } from './ttlCache.js';

const PUBLIC_SHELL_TTL_MS = 5 * 60 * 1000;

async function microsoftStatusPayload() {
  const cfg = await resolveAzureAdConfig(() => store.getSettings());
  return {
    configured: isAzureAdConfigured(cfg),
    source: cfg.source,
    tenant: cfg.clientId ? (cfg.tenantId || 'common') : null,
  };
}

/** Anonymous shell: branding + Microsoft SSO readiness (one round trip for login page). */
export async function publicAppShellPayload() {
  return cachedAsync('public_app_shell', PUBLIC_SHELL_TTL_MS, async () => {
    const [branding, microsoft] = await Promise.all([
      publicBrandingPayload(),
      microsoftStatusPayload(),
    ]);
    return { branding, microsoft };
  });
}