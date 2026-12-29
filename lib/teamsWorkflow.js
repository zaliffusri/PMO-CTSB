/**
 * Work notifications through Microsoft Teams Workflows (Power Automate).
 * The workflow reads `recipient` and posts the card to that person as Flow bot.
 */
import { appLink } from './notificationEmail.js';

export const TEAMS_EMBED_KEY = '__pmo_teams__';

const TIMEOUT_MS = 8000;
const RETRY_DELAY_MS = 800;
const MAX_FACTS = 20;
const WORKFLOW_HOSTS = ['.logic.azure.com', '.api.powerplatform.com'];
const STYLES = { info: 'accent', action: 'warning', success: 'good', danger: 'attention' };

/** Returns the normalized link, '' when empty, or null when it is not a Teams workflow link. */
export function normalizeWorkflowUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (raw.length > 2000) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (url.port && url.port !== '443') return null;
    if (!WORKFLOW_HOSTS.some((host) => url.hostname.endsWith(host))) return null;
    return raw;
  } catch {
    return null;
  }
}

export function resolveTeamsNotify(raw) {
  const url = normalizeWorkflowUrl(raw?.url) || '';
  return {
    enabled: raw?.enabled === true && Boolean(url),
    url,
    backup_url: normalizeWorkflowUrl(raw?.backup_url) || '',
  };
}

/** The links work like passwords, so the browser only learns whether they are set. */
export function publicTeamsNotify(raw) {
  const cfg = resolveTeamsNotify(raw);
  return { enabled: cfg.enabled, url_set: Boolean(cfg.url), backup_set: Boolean(cfg.backup_url) };
}

/** Blank links keep the saved value; clear_* removes it. */
export function mergeTeamsNotify(current, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'teams_notify must be an object' };
  }
  const cur = resolveTeamsNotify(current);
  const next = { ...cur };
  for (const key of ['url', 'backup_url']) {
    if (body[`clear_${key}`] === true) next[key] = '';
    const value = normalizeWorkflowUrl(body[key]);
    if (value === null) {
      return { ok: false, error: 'Paste the full link from the Teams workflow. It starts with https:// and is on logic.azure.com or api.powerplatform.com.' };
    }
    if (value) next[key] = value;
  }
  if (body.enabled !== undefined) next.enabled = body.enabled === true;
  if (!next.url) {
    if (body.enabled === true) return { ok: false, error: 'Add the workflow link before turning on Teams notifications.' };
    next.enabled = false;
  }
  return { ok: true, value: next };
}

/** Card text supports markdown; stop ticket titles from turning into links. */
function plain(value, max = 300) {
  const text = String(value ?? '').replace(/\]\(/g, '] (').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function buildTeamsCard({
  category = 'Notification', heading, intro, subjectTitle, details = [], note, tone = 'info', link, ctaLabel = 'Open in C360',
}) {
  const facts = details
    .filter((d) => d && d.value != null && String(d.value).trim() !== '')
    .slice(0, MAX_FACTS)
    .map((d) => ({ title: plain(d.label, 60), value: plain(d.value) }));
  const url = appLink(link);
  return {
    type: 'AdaptiveCard',
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    version: '1.4',
    msteams: { width: 'Full' },
    body: [
      {
        type: 'Container',
        style: STYLES[tone] || STYLES.info,
        bleed: true,
        items: [
          { type: 'TextBlock', text: plain(category, 60), size: 'Small', isSubtle: true, wrap: true },
          { type: 'TextBlock', text: plain(heading), size: 'Medium', weight: 'Bolder', spacing: 'None', wrap: true },
        ],
      },
      ...(subjectTitle ? [{ type: 'TextBlock', text: plain(subjectTitle), weight: 'Bolder', wrap: true }] : []),
      ...(intro ? [{ type: 'TextBlock', text: plain(intro, 500), wrap: true }] : []),
      ...(facts.length ? [{ type: 'FactSet', facts }] : []),
      ...(note ? [{ type: 'TextBlock', text: plain(note, 500), isSubtle: true, wrap: true }] : []),
    ],
    ...(url ? { actions: [{ type: 'Action.OpenUrl', title: plain(ctaLabel, 40), url }] } : {}),
  };
}

export function buildTeamsPayload(to, content) {
  return {
    type: 'message',
    recipient: String(to).trim(),
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      contentUrl: null,
      content: buildTeamsCard(content),
    }],
  };
}

async function post(url, payload, fetchImpl) {
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) return { ok: true };
    return { ok: false, error: `Teams workflow returned ${res.status}`, retry: res.status === 429 || res.status >= 500 };
  } catch (e) {
    // Never include the link. A timed-out request may have been accepted, so it is not retried.
    const timedOut = e?.name === 'TimeoutError';
    return { ok: false, error: timedOut ? 'Teams workflow did not answer in time' : 'Could not reach the Teams workflow', retry: !timedOut };
  }
}

async function postWithRetry(url, payload, { fetchImpl, retryDelayMs }) {
  const first = await post(url, payload, fetchImpl);
  if (first.ok || !first.retry) return first;
  await new Promise((resolve) => { setTimeout(resolve, retryDelayMs); });
  return post(url, payload, fetchImpl);
}

/** Main workflow, one retry, then the backup workflow. Throws when nothing accepted the card. */
export async function sendTeamsNotification(config, { to, ...content }, {
  fetchImpl = fetch, retryDelayMs = RETRY_DELAY_MS,
} = {}) {
  const cfg = resolveTeamsNotify(config);
  if (!cfg.url || !to) return { sent: false, reason: 'not_configured_or_missing_recipient' };
  const payload = buildTeamsPayload(to, content);
  const main = await postWithRetry(cfg.url, payload, { fetchImpl, retryDelayMs });
  if (main.ok) return { sent: true, via: 'teams' };
  if (cfg.backup_url) {
    const backup = await postWithRetry(cfg.backup_url, payload, { fetchImpl, retryDelayMs });
    if (backup.ok) return { sent: true, via: 'teams_backup' };
    throw new Error(`${main.error}; backup: ${backup.error}`);
  }
  throw new Error(main.error);
}
