import { escapeHtml } from './emailTemplates.js';

const TONES = {
  info: { accent: '#2563eb', soft: '#eff6ff', text: '#1d4ed8' },
  action: { accent: '#d97706', soft: '#fffbeb', text: '#b45309' },
  success: { accent: '#059669', soft: '#ecfdf5', text: '#047857' },
  danger: { accent: '#dc2626', soft: '#fef2f2', text: '#b91c1c' },
};

const LEVEL_TONES = { critical: 'danger', high: 'action', medium: 'info', low: 'success' };

export function appBaseUrl(env = process.env) {
  const configured = String(env.APP_URL || '').trim();
  if (configured) return configured.replace(/\/+$/, '');
  const vercel = env.VERCEL_ENV === 'production'
    ? (env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL)
    : env.VERCEL_URL;
  if (vercel) return `https://${String(vercel).replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  if (env.ALLOW_LOCAL_STORE === '1') return 'http://localhost:5173';
  return '';
}

export function appLink(path, env = process.env) {
  const base = appBaseUrl(env);
  if (!base || !path) return null;
  const p = String(path);
  return `${base}${p.startsWith('/') ? p : `/${p}`}`;
}

function capitalize(v) {
  const s = String(v || '').replace(/_/g, ' ');
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

export function levelDetail(label, level, text = null) {
  if (!level) return null;
  return { label, value: text || capitalize(level), badge: LEVEL_TONES[String(level).toLowerCase()] || 'info' };
}

function detailHtml({ label, value, badge }) {
  const tone = TONES[badge];
  const content = tone
    ? `<span style="display:inline-block;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:700;color:${tone.text};background:${tone.soft};border:1px solid ${tone.accent};">${escapeHtml(value)}</span>`
    : escapeHtml(value);
  return `<tr>
    <td style="padding:8px 16px;font-size:13px;color:#64748b;width:120px;vertical-align:top;">${escapeHtml(label)}</td>
    <td style="padding:8px 16px 8px 0;font-size:14px;color:#0f172a;font-weight:600;vertical-align:top;">${content}</td>
  </tr>`;
}

/** Branded HTML + plain-text notification email with an optional deep link. */
export function buildNotificationEmail({
  orgName = 'C360',
  category = 'Notification',
  heading,
  recipientName,
  intro,
  subjectTitle,
  details = [],
  note,
  tone = 'info',
  link,
  ctaLabel = 'Open in C360',
}) {
  const palette = TONES[tone] || TONES.info;
  const rows = details.filter((d) => d && d.value != null && String(d.value).trim() !== '');
  const url = appLink(link);
  const name = recipientName || 'team member';

  const card = (subjectTitle || rows.length)
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-left:4px solid ${palette.accent};border-radius:10px;">
        ${subjectTitle ? `<tr><td colspan="2" style="padding:16px 16px 8px;font-size:16px;font-weight:700;line-height:1.4;color:#0f172a;">${escapeHtml(subjectTitle)}</td></tr>` : ''}
        ${rows.map(detailHtml).join('')}
        <tr><td colspan="2" style="height:8px;font-size:0;line-height:0;">&nbsp;</td></tr>
      </table>`
    : '';

  const cta = url
    ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0 0;">
        <tr><td bgcolor="${palette.accent}" style="border-radius:8px;background:${palette.accent};">
          <a href="${escapeHtml(url)}" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;">${escapeHtml(ctaLabel)} &rarr;</a>
        </td></tr>
      </table>
      <p style="margin:16px 0 0;font-size:12px;line-height:1.5;color:#94a3b8;word-break:break-all;">Or copy this link: <a href="${escapeHtml(url)}" style="color:#64748b;">${escapeHtml(url)}</a></p>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml([intro, subjectTitle].filter(Boolean).join(' '))}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:28px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e2e8f0;">
        <tr><td bgcolor="#0f172a" style="background:#0f172a;padding:24px 32px;border-bottom:4px solid ${palette.accent};">
          <div style="font-size:12px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#94a3b8;margin-bottom:8px;">${escapeHtml(orgName)} &middot; ${escapeHtml(category)}</div>
          <div style="font-size:22px;font-weight:700;line-height:1.3;color:#ffffff;">${escapeHtml(heading)}</div>
        </td></tr>
        <tr><td style="padding:28px 32px;font-size:15px;line-height:1.6;color:#334155;">
          <p style="margin:0 0 12px;">Hi <strong>${escapeHtml(name)}</strong>,</p>
          <p style="margin:0 0 20px;">${escapeHtml(intro)}</p>
          ${card}
          ${note ? `<p style="margin:18px 0 0;font-size:14px;color:#475569;">${escapeHtml(note)}</p>` : ''}
          ${cta}
        </td></tr>
        <tr><td style="padding:18px 32px 24px;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.5;color:#94a3b8;">
          This is an automated message from ${escapeHtml(orgName)}. Please do not reply.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = [
    `Hi ${name},`,
    '',
    intro,
    '',
    ...(subjectTitle ? [subjectTitle] : []),
    ...rows.map((r) => `${r.label}: ${r.value}`),
    ...(note ? ['', note] : []),
    ...(url ? ['', `${ctaLabel}: ${url}`] : []),
  ].join('\n');

  return { html, text };
}
