import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useLater } from '../lib/useLater.js';
import { useSettings } from '../lib/SettingsContext.jsx';
import AppHeader from '../components/AppHeader.jsx';
import SwitchRow from '../components/SwitchRow.jsx';
import { useT } from '../lib/I18nContext.jsx';

// Words (#1282, phase 2b-2): `settingsCamera.*`. The server's own error text (the `error` state) is shown as it came (phase 4).
// Camera controls — global camera behaviour that isn't per-camera: the PTZ step size (moved here out
// of General), the offline-camera push alert and the long-silence alert (#552). Save-on-submit, same pattern
// as SettingsGeneral; the settings PUT leaves any field we don't send untouched, so this page only owns
// these five.
//
// The fallbacks below (12, 5, on, 60) are the server's defaults (db.js), shown only for the moment before the
// settings arrive; docs/camera-controls.md quotes the same numbers.
export default function SettingsCamera() {
  const t = useT(); // first hook
  const { settings, refresh } = useSettings();
  const [form, setForm] = useState(settings);
  const [error, setError] = useState(''); // the server's own text (err.message), shown as it came: no sentence of ours is kept in state
  const [saved, setSaved] = useState(false);
  const later = useLater(); // blanks the "Saved" tick; cancelled when the page goes away (#855)
  const [busy, setBusy] = useState(false);

  useEffect(() => setForm((f) => ({ ...f, ...settings })), [settings]);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      await api.put('/settings', {
        ptz_step: form.ptz_step,
        camera_offline_alert_enabled: !!form.camera_offline_alert_enabled,
        camera_offline_alert_minutes: form.camera_offline_alert_minutes,
        // Sent only once KNOWN: a value still undefined (the settings have not arrived and nobody touched the
        // control) drops out of the JSON and the server keeps what it has, so this page's fallback can never be
        // saved over a stored value (the trap the "context resolves AFTER first paint" test describes).
        snooze_alert_enabled: form.snooze_alert_enabled === undefined ? undefined : !!form.snooze_alert_enabled,
        snooze_alert_minutes: form.snooze_alert_minutes,
      });
      await refresh();
      setSaved(true);
      later(() => setSaved(false), 2500);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const offlineOn = !!form.camera_offline_alert_enabled;
  // On by default (db.js), so an unknown value shows as on, matching what the server holds on a fresh install.
  const silenceOn = form.snooze_alert_enabled === undefined ? true : !!form.snooze_alert_enabled;

  return (
    <>
      <AppHeader title={t('settingsCamera.title')} back={{ to: '/settings/camera-recording', label: t('settingsCamera.backLabel') }} />
      <main className="app-main">
        {error && <div className="error-banner">{error}</div>}
        {saved && <div className="saved-banner">{t('settingsCamera.saved')}</div>}

        <form className="camera-controls" onSubmit={save}>
          <div className="card">
            <div className="field" style={{ marginBottom: 0 }}>
              <h3 className="card-heading"><label htmlFor="ptz-step">{t('settingsCamera.ptzStep')}</label></h3>
              <input
                id="ptz-step"
                type="number"
                min="1"
                max="100"
                value={form.ptz_step ?? 12}
                onChange={(e) => setForm({ ...form, ptz_step: e.target.value })}
              />
              <div className="camera-tile__sub">
                {t('settingsCamera.ptzStepHint')}
              </div>
            </div>
          </div>

          <div className="card">
            <SwitchRow heading id="offline-alerts" label={t('settingsCamera.offlineAlert')}
              checked={offlineOn} disabled={busy}
              onChange={(e) => setForm({ ...form, camera_offline_alert_enabled: e.target.checked })}>
              {t('settingsCamera.offlineAlertNote')}
            </SwitchRow>

            <div className="field" style={{ marginTop: 14, marginBottom: 0 }}>
              <label htmlFor="offline-mins">{t('settingsCamera.offlineMinutes')}</label>
              <input
                id="offline-mins"
                type="number"
                min="1"
                max="1440"
                disabled={!offlineOn}
                value={form.camera_offline_alert_minutes ?? 5}
                onChange={(e) => setForm({ ...form, camera_offline_alert_minutes: e.target.value })}
              />
              <div className="camera-tile__sub">
                {t('settingsCamera.offlineMinutesHint')}
              </div>
            </div>
          </div>

          {/* #552. Who receives it is stated here, not only in the docs, because it differs by channel and the
              difference is the part people get wrong: only the app's own push can leave someone out. */}
          <div className="card">
            <SwitchRow heading id="silence-alerts" label={t('settingsCamera.silenceAlert')}
              checked={silenceOn} disabled={busy}
              onChange={(e) => setForm({ ...form, snooze_alert_enabled: e.target.checked })}>
              {t('settingsCamera.silenceAlertNote')}
            </SwitchRow>

            <div className="field" style={{ marginTop: 14, marginBottom: 0 }}>
              <label htmlFor="silence-mins">{t('settingsCamera.silenceMinutes')}</label>
              <input
                id="silence-mins"
                type="number"
                min="1"
                max="719"
                disabled={!silenceOn}
                value={form.snooze_alert_minutes ?? 60}
                onChange={(e) => setForm({ ...form, snooze_alert_minutes: e.target.value })}
              />
              <div className="camera-tile__sub">
                {t('settingsCamera.silenceMinutesHint')}
              </div>
            </div>
          </div>

          <div className="form-actions">
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? t('settingsCamera.saving') : t('settingsCamera.saveChanges')}
            </button>
          </div>
        </form>
      </main>
    </>
  );
}
