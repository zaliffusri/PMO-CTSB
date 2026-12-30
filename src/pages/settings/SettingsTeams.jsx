import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { api } from '../../api';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { mapApiToForm } from './settingsStyles';

const RECIPIENT_EXPRESSION = "triggerBody()?['recipient']";
const CARD_EXPRESSION = "string(triggerBody()?['attachments']?[0]?['content'])";

export default function SettingsTeams() {
  const { form, setForm } = useOutletContext();
  const { pending: saving, run } = useSubmitLock();
  const { pending: testing, run: runTest } = useSubmitLock();
  const [url, setUrl] = useState('');
  const [backupUrl, setBackupUrl] = useState('');
  const [testTo, setTestTo] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  if (!form) return null;
  const status = form.teams_notify;

  const save = (patch, done) => run(async () => {
    setErr('');
    setMsg('');
    try {
      const saved = await api.settings.update({ teams_notify: patch });
      setForm(mapApiToForm(saved));
      setUrl('');
      setBackupUrl('');
      setMsg(done);
    } catch (e) {
      setErr(e.message || 'Save failed');
    }
  });

  const sendTest = () => runTest(async () => {
    setErr('');
    setMsg('');
    try {
      const r = await api.settings.testTeams({ to: testTo.trim() || undefined });
      setMsg(`Teams accepted the test for ${r.to}${r.backup_tested ? ' on both workflows' : ''}. Check the Workflows chat in Teams. If nothing arrives, open the workflow's run history.`);
    } catch (e) {
      setErr(e.message || 'Test failed');
    }
  });

  return (
    <form
      className="settings-panel ui-card"
      onSubmit={(e) => {
        e.preventDefault();
        save({ url, backup_url: backupUrl }, 'Workflow links saved. Send a test before turning Teams on.');
      }}
    >
      <div className="settings-panel__header">
        <div className="settings-panel__header-text">
          <h2 className="settings-panel__title">Teams notifications</h2>
        </div>
        <span className={`settings-status ${status.enabled ? 'settings-status--ok' : 'settings-status--off'}`}>
          {status.enabled ? 'On' : 'Off'}
        </span>
      </div>

      <div className="settings-panel__body">
        {err && <p className="settings-alert settings-alert--error" role="alert">{err}</p>}
        {msg && <p className="settings-alert settings-alert--ok" role="status">{msg}</p>}

        <div className="settings-panel__section">
          <label className="helpdesk-check">
            <input
              type="checkbox"
              checked={status.enabled}
              disabled={saving || !status.url_set}
              onChange={(e) => save(
                { enabled: e.target.checked },
                e.target.checked ? 'Work notifications now go to Teams.' : 'Work notifications now stay in the PMO bell.',
              )}
            />
            Send work notifications to Teams
          </label>
          <p className="helpdesk-settings__hint">
            After a ticket is assigned, the assignee gets a Teams message and a PMO notification.
            Tickets with no assignee send nothing. Routine status changes stay in the PMO bell.
            Client feedback and calendar invites still use email.
          </p>
        </div>

        <div className="settings-panel__section">
          <h3 className="settings-panel__section-title">Workflow links</h3>
          <div className="form-field">
            <label className="form-field__label" htmlFor="teams-url">Main workflow link</label>
            <input
              id="teams-url" type="password" autoComplete="off" className="form-field__input ui-input"
              value={url} onChange={(e) => setUrl(e.target.value)}
              placeholder={status.url_set ? 'Saved. Leave blank to keep it' : 'https://'}
            />
          </div>
          <div className="form-field">
            <label className="form-field__label" htmlFor="teams-backup-url">Backup workflow link (optional)</label>
            <input
              id="teams-backup-url" type="password" autoComplete="off" className="form-field__input ui-input"
              value={backupUrl} onChange={(e) => setBackupUrl(e.target.value)}
              placeholder={status.backup_set ? 'Saved. Leave blank to keep it' : 'https://'}
            />
          </div>
          {status.backup_set && (
            <button
              type="button" className="btn btn-ghost btn-sm" disabled={saving}
              onClick={() => save({ clear_backup_url: true }, 'Backup workflow removed.')}
            >
              Remove backup workflow
            </button>
          )}
          <p className="helpdesk-settings__hint">
            The backup is used when the main workflow does not accept a message. Create it from another account.
            Treat both links like passwords: anyone who has one can post messages.
          </p>
        </div>

        <div className="settings-panel__section">
          <h3 className="settings-panel__section-title">Set up the workflow</h3>
          <ol className="helpdesk-settings__hint">
            <li>In Teams, open Workflows and create a new flow from blank.</li>
            <li>Add the trigger <strong>When a Teams webhook request is received</strong>. Set who can trigger it to <strong>Anyone</strong>.</li>
            <li>Add the action <strong>Post card in a chat or channel</strong>. Set Post as to <strong>Flow bot</strong> and Post in to <strong>Chat with Flow bot</strong>.</li>
            <li>For Recipient, add this expression: <code>{RECIPIENT_EXPRESSION}</code></li>
            <li>For Adaptive Card, add this expression: <code>{CARD_EXPRESSION}</code></li>
            <li>Save the flow, copy the link shown in the trigger, and paste it above.</li>
          </ol>
        </div>

        <div className="settings-panel__section">
          <h3 className="settings-panel__section-title">Send a test</h3>
          <div className="form-field">
            <label className="form-field__label" htmlFor="teams-test-to">Recipient</label>
            <input
              id="teams-test-to" type="email" className="form-field__input ui-input"
              value={testTo} onChange={(e) => setTestTo(e.target.value)}
              placeholder="Leave blank to use your login email"
            />
          </div>
        </div>
      </div>

      <div className="settings-panel__footer settings-panel__footer--split">
        <button type="button" className="btn btn-secondary" onClick={sendTest} disabled={testing || !status.url_set}>
          {testing ? 'Sending…' : 'Send test'}
        </button>
        <button type="submit" className="btn btn-primary" disabled={saving || (!url.trim() && !backupUrl.trim())}>
          {saving ? 'Saving…' : 'Save workflow links'}
        </button>
      </div>
    </form>
  );
}
