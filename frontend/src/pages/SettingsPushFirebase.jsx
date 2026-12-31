import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useLater } from '../lib/useLater.js';
import AppHeader from '../components/AppHeader.jsx';
import SwitchRow from '../components/SwitchRow.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { bold, boldParts } from '../lib/i18nParts.jsx';

export default function SettingsPushFirebase() {
  const t = useT();
  // Built here, not at module level: the label is words, and a module constant would be fixed in the language the page loaded in (#1282).
  const BACK = { to: '/settings/integrations/notifications', label: t('push.backNotifications') };
  const [pushStatus, setPushStatus] = useState(null); // { push_enabled, configured } | null
  const [fbEnabled, setFbEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const later = useLater(); // blanks the "Saved" tick; cancelled when the page goes away (#855)

  useEffect(() => {
    // ⚠️ On failure the page stays disabled ON PURPOSE, and that is the half worth protecting.
    // `pushStatus` is both the data and the ready signal, so there is no safe default to fall back to:
    // guessing `configured: false` would put "your Firebase files aren't detected" on screen — a
    // specific, actionable, and quite possibly false claim — when the truth is that we do not know.
    // A greyed-out page is the honest state. What was wrong was swallowing the reason with it, which
    // left nothing on screen to explain why nothing worked; the error is now shown.
    api.get('/push/status')
      .then((s) => { setPushStatus(s); setFbEnabled(!!s.push_enabled); })
      .catch((err) => setError(err.message));
  }, []);

  async function save(e) {
    e.preventDefault();
    setBusy(true); setError(''); setSaved(false);
    try {
      const next = await api.put('/push/enable', { enabled: fbEnabled });
      setPushStatus(next); setFbEnabled(!!next.push_enabled);
      setSaved(true); later(() => setSaved(false), 2500);
    } catch (err) {
      setError(err.message); setFbEnabled(!!pushStatus?.push_enabled);
    } finally { setBusy(false); }
  }

  return (
    <>
      <AppHeader title="Firebase" back={BACK} />
      <main className="app-main">
        {error && <div className="error-banner">{error}</div>}
        {saved && <div className="saved-banner">{t('push.saved')}</div>}
        <div className="page-intro">
          {/* The three file names are data (what to drop, where to read): bolded values inside the one sentence. */}
          {boldParts(t('pushFirebase.intro', { serviceAccount: bold('firebase-service-account.json'), googleServices: bold('google-services.json'), docs: bold('docs/notifications.md') }))}
        </div>
        <form onSubmit={save}>
          <div className="card">
            <h2 className="card-heading">{t('push.connection')}</h2>
            <SwitchRow label={t('pushFirebase.enable')} checked={fbEnabled} disabled={busy || !pushStatus}
              onChange={(e) => setFbEnabled(e.target.checked)} />
            {pushStatus && !pushStatus.configured && (
              <div className="camera-tile__sub" style={{ marginTop: 10 }}>
                {t('pushFirebase.notDetected')}
              </div>
            )}
          </div>
          <div className="form-actions">
            <button className="btn btn-primary" type="submit" disabled={busy || !pushStatus}>
              {busy ? t('pushFirebase.saving') : t('push.saveChanges')}
            </button>
          </div>
        </form>
      </main>
    </>
  );
}
