import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { api } from '../../api';

function teamsReasonText(reason) {
  if (reason === 'disabled') return 'Sync is turned off.';
  if (reason === 'missing_credentials') return 'Add the client secret or certificate to write calendars.';
  if (reason === 'tenant_guid_required') return 'Use your company tenant GUID, not common.';
  if (reason === 'mapping_unavailable') return 'Run the activity_teams_events database migration.';
  return 'Save client ID, tenant GUID, and client secret or certificate. Each staff member then connects Microsoft from Account.';
}

export default function SettingsSso() {
  const { form, setForm, reload } = useOutletContext();
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [secret, setSecret] = useState('');
  const [certificate, setCertificate] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [mailbox, setMailbox] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  if (!form) return null;

  const configured = Boolean(form.azure_ad_configured);
  const teamsReady = Boolean(form.teams_calendar_ready);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const callbackUrl = `${origin}/api/auth/microsoft/callback`;

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      const body = {
        azure_ad_client_id: form.azure_ad_client_id || '',
        azure_ad_tenant_id: form.azure_ad_tenant_id || 'common',
        azure_ad_allow_signup: form.azure_ad_allow_signup !== false,
        teams_calendar_sync: form.teams_calendar_sync !== false,
      };
      if (secret.trim()) body.azure_ad_client_secret = secret.trim();
      if (certificate.trim()) body.azure_ad_client_certificate = certificate.trim();
      if (privateKey.trim()) body.azure_ad_client_private_key = privateKey.trim();
      const saved = await api.settings.update(body);
      setForm((f) => ({
        ...f,
        azure_ad_client_id: saved.azure_ad_client_id || '',
        azure_ad_tenant_id: saved.azure_ad_tenant_id || 'common',
        azure_ad_allow_signup: saved.azure_ad_allow_signup !== false,
        azure_ad_secret_set: Boolean(saved.azure_ad_secret_set),
        azure_ad_certificate_set: Boolean(saved.azure_ad_certificate_set),
        azure_ad_configured: Boolean(saved.azure_ad_configured),
        teams_calendar_sync: saved.teams_calendar_sync !== false,
        teams_calendar_ready: Boolean(saved.teams_calendar_ready),
        teams_calendar_reason: saved.teams_calendar_reason || null,
      }));
      setSecret('');
      setCertificate('');
      setPrivateKey('');
      setMsg(saved.azure_ad_configured
        ? 'Microsoft settings saved.'
        : 'Saved. Add an Application (client) ID to enable Microsoft sign-in.');
      await reload();
    } catch (ex) {
      setErr(ex.message || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const testTeams = async () => {
    setTesting(true);
    setMsg('');
    setErr('');
    try {
      const result = await api.settings.testTeamsCalendar({ mailbox: mailbox.trim() || undefined });
      setMsg(result.mailbox
        ? `Teams calendar access OK for ${result.mailbox}.`
        : 'Microsoft Graph token OK. Enter a staff mailbox to test calendar access.');
    } catch (ex) {
      setErr(ex.message || 'Teams calendar test failed');
    } finally {
      setTesting(false);
    }
  };

  return (
    <form onSubmit={save} className="settings-panel ui-card">
      <div className="settings-panel__header">
        <div className="settings-panel__header-text">
          <h2 className="settings-panel__title">Microsoft sign-in</h2>
          <p className="settings-panel__desc">
            Let people sign in with a work or personal Microsoft account (Azure AD / Entra ID).
          </p>
        </div>
        <span className={`settings-status ${configured ? 'settings-status--ok' : 'settings-status--off'}`}>
          {configured ? 'Enabled' : 'Not configured'}
        </span>
      </div>

      <div className="settings-panel__body">
        {err && <p className="settings-alert settings-alert--error" role="alert">{err}</p>}
        {msg && <p className="settings-alert settings-alert--ok" role="status">{msg}</p>}

        <div className="settings-panel__section">
          <h3 className="settings-panel__section-title">Azure app registration</h3>
          <p className="settings-panel__section-desc">
            In Microsoft Entra admin center, register a web app, then paste the IDs here.
            Redirect URI must be exactly:
          </p>
          <code className="settings-callback-url">{callbackUrl}</code>

          <div className="form-field">
            <label className="form-field__label" htmlFor="azure-client-id">Application (client) ID</label>
            <input
              id="azure-client-id"
              className="form-field__input"
              value={form.azure_ad_client_id || ''}
              onChange={(e) => setForm((f) => ({ ...f, azure_ad_client_id: e.target.value }))}
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              autoComplete="off"
            />
          </div>
          <div className="form-field">
            <label className="form-field__label" htmlFor="azure-tenant-id">Directory (tenant) ID</label>
            <input
              id="azure-tenant-id"
              className="form-field__input"
              value={form.azure_ad_tenant_id || 'common'}
              onChange={(e) => setForm((f) => ({ ...f, azure_ad_tenant_id: e.target.value }))}
              placeholder="common"
              autoComplete="off"
            />
            <p className="settings-panel__section-desc">Use <code>common</code> for any Microsoft account, or your tenant GUID for company accounts only. Calendar sync requires the tenant GUID.</p>
          </div>
          <div className="form-field">
            <label className="form-field__label" htmlFor="azure-secret">Client secret</label>
            <input
              id="azure-secret"
              type="password"
              className="form-field__input"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder={form.azure_ad_secret_set ? 'Saved — leave blank to keep' : 'Optional if you use a certificate'}
              autoComplete="new-password"
            />
          </div>
          <div className="form-field">
            <label className="form-field__label" htmlFor="azure-certificate">Certificate PEM</label>
            <textarea
              id="azure-certificate"
              className="form-field__input"
              rows={4}
              value={certificate}
              onChange={(e) => setCertificate(e.target.value)}
              placeholder={form.azure_ad_certificate_set ? 'Saved — leave blank to keep' : '-----BEGIN CERTIFICATE-----'}
              autoComplete="off"
            />
          </div>
          <div className="form-field">
            <label className="form-field__label" htmlFor="azure-private-key">Certificate private key PEM</label>
            <textarea
              id="azure-private-key"
              className="form-field__input"
              rows={4}
              value={privateKey}
              onChange={(e) => setPrivateKey(e.target.value)}
              placeholder={form.azure_ad_certificate_set ? 'Saved — leave blank to keep' : '-----BEGIN PRIVATE KEY-----'}
              autoComplete="off"
            />
            <p className="settings-panel__section-desc">
              Use a certificate when tenant policy blocks client secrets. Upload the public certificate on the Azure app.
            </p>
          </div>
          <label className="form-field" style={{ display: 'flex', gap: '0.55rem', alignItems: 'flex-start' }}>
            <input
              type="checkbox"
              checked={form.azure_ad_allow_signup !== false}
              onChange={(e) => setForm((f) => ({ ...f, azure_ad_allow_signup: e.target.checked }))}
            />
            <span>
              Create a C360 user automatically when a Microsoft account is not already in Users.
              First Microsoft sign-in on an empty system becomes Administrator.
            </span>
          </label>
        </div>

        <div className="settings-panel__section">
          <h3 className="settings-panel__section-title">Outlook / Teams calendar sync</h3>
          <p className="settings-panel__section-desc">
            When you create, edit, or cancel a PMO calendar activity, C360 sends Outlook / Teams
            meeting mail from each assignee’s mailbox. Each staff member connects Microsoft from
            Account and accepts Send mail as you. That uses their own mailbox consent and does
            not need a tenant admin grant. Staff emails on Team must match their Microsoft 365 mailbox.
          </p>
          <p className="settings-panel__section-desc">
            Status:{' '}
            <strong>{teamsReady ? 'Ready' : 'Not ready'}</strong>
            {!teamsReady ? ` — ${teamsReasonText(form.teams_calendar_reason)}` : ''}
          </p>
          <label className="form-field" style={{ display: 'flex', gap: '0.55rem', alignItems: 'flex-start' }}>
            <input
              type="checkbox"
              checked={form.teams_calendar_sync !== false}
              onChange={(e) => setForm((f) => ({ ...f, teams_calendar_sync: e.target.checked }))}
            />
            <span>Sync PMO calendar create, edit, and cancel to Microsoft Teams / Outlook.</span>
          </label>
          <div className="form-field">
            <label className="form-field__label" htmlFor="teams-mailbox">Test mailbox (optional)</label>
            <input
              id="teams-mailbox"
              className="form-field__input"
              value={mailbox}
              onChange={(e) => setMailbox(e.target.value)}
              placeholder="staff@company.com"
              autoComplete="off"
            />
          </div>
          <button type="button" className="btn btn-secondary" onClick={testTeams} disabled={testing || saving}>
            {testing ? 'Testing…' : 'Test Teams calendar'}
          </button>
        </div>
      </div>

      <div className="settings-panel__footer">
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save Microsoft settings'}
        </button>
      </div>
    </form>
  );
}
