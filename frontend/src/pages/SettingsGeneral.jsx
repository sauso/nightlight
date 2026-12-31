import { useState } from 'react';
import { api } from '../lib/api.js';
import { useLater } from '../lib/useLater.js';
import { useSettings } from '../lib/SettingsContext.jsx';
import { getCommonTimezones } from '../lib/greeting.js';
import AppHeader from '../components/AppHeader.jsx';
import UnsavedNotice from '../components/UnsavedNotice.jsx';
import { loadDraft } from '../lib/formDraft.js';
import { useDraftKey, useFormDraft } from '../lib/useFormDraft.js';
import { useSettingsDraft } from '../lib/useSettingsDraft.js';
import UpdatePastNights from '../components/UpdatePastNights.jsx';
import { useAuth } from '../lib/AuthContext.jsx';
import { useT, useLanguage, languageLabel } from '../lib/I18nContext.jsx';
import { DEFAULT_LANGUAGE } from '../lib/i18n.js';
import { fromServer, messageText } from '../lib/i18nParts.jsx';

// The fields this screen edits: what Save sends, and what a reload-surviving draft may store (#377). All plain
// strings, no secrets on this page.
const DRAFT_FIELDS = ['app_name', 'timezone', 'temp_unit'];

const valuesOf = (src) => Object.fromEntries(DRAFT_FIELDS.map((k) => [k, src[k]]));

// Words (#1282, phase 2e): `settingsGeneral.*` (the page's own phrases; its title and back label reuse the Settings hub's `settings.*`
// phrases, which are the same words). What stays English on purpose: the two temperature symbols (°C, °F: units, phase 3), the
// "unsaved changes" notice (shared, phase 2g), the timezone names (data: IANA names), and what the server said when a save failed
// (err.message, shown as it came: phase 4).
export default function SettingsGeneral() {
  // The first hook, before anything else (it used to be declared further down, with the language card).
  const t = useT();
  const { settings, refresh, commit, loaded } = useSettings();
  // Server settings vs. this screen's own unsaved edits, kept separate (#377, the #449 pattern from the Recording
  // screen). This page used to copy `settings` into its form in an effect on every change, so ANY refresh of the
  // context (a background poll, a save on another screen) silently overwrote what was being typed.
  const draftKey = useDraftKey('settings:general');
  // Read once on mount: edits typed before a background reload, or before a visit to another screen.
  const [restoredDraft] = useState(() => loadDraft(draftKey, DRAFT_FIELDS));
  const { form, setField, markSaved, discard } = useSettingsDraft(settings, restoredDraft || {});
  const [restored, setRestored] = useState(!!restoredDraft);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const later = useLater(); // blanks the "Saved" tick; cancelled when the page goes away (#855)
  const [busy, setBusy] = useState(false);
  const [timezones] = useState(getCommonTimezones);

  // `ready` waits for the server's settings: until then `settings` is the provider's placeholder (a placeholder
  // timezone), and a restored draft that happens to equal one would read as "no change" and be
  // cleared from storage, one reload from lost.
  const unsaved = useFormDraft({ key: draftKey, allow: DRAFT_FIELDS, form: valuesOf(form), baseline: valuesOf(settings), ready: loaded !== false });

  function discardChanges() {
    discard();
    setRestored(false);
  }

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      // Only the general fields — the settings PUT keeps any field left out unchanged (each one falls
      // back to its stored value when the key is absent, see routes/settings.js), so MQTT and
      // Recording, which have their own sub-pages, aren't touched from here.
      //
      // ⚠️ Send ONLY what this screen actually shows. It used to also post ondemand_enabled,
      // ondemand_pre_roll_s and ondemand_max_duration_s — left behind when on-demand recording moved
      // out to its own page. Writing back a setting nobody can see here is never useful and is
      // occasionally harmful: the Recording page's switch applies the instant it is flipped, so a
      // General page still holding the old value would silently revert it on its next Save, with
      // nothing shown to either person.
      const payload = valuesOf(form);
      const response = await api.put('/settings', payload);
      if (response && typeof response === 'object') {
        // Commit this write's own response, as the Recording screen does, instead of a second refresh() that could
        // fail silently and leave the old value in the context: with drafts, the edit would then be dropped as
        // "saved" while the field reverted on screen. markSaved only drops a draft that still equals what was sent.
        commit(response);
        markSaved(payload);
      } else {
        // Defensive fallback (the route always answers with the settings object): drafts stay, nothing has
        // confirmed the save landed.
        await refresh();
      }
      setSaved(true);
      later(() => setSaved(false), 2500);
    } catch (err) {
      // The server's text, as it came (phase 4); held as { text } so the banner is drawn through messageText like every message in state.
      setError(fromServer(err.message));
    } finally {
      setBusy(false);
    }
  }

  // #1282, phase 1a: the household's DEFAULT language (the one used before anyone signs in, and by anyone who has not chosen
  // their own). Phase 2e moved the rest of the page onto t() as well.
  //
  // ⚠️ NOT part of the settings draft above, on purpose. This screen's Save sends exactly DRAFT_FIELDS (a test pins the three
  // keys), and a language change that waited for Save would be one more thing to lose in a reload. It saves the moment it is
  // changed, like the on-demand switch on the Recording page: it sends `{ language }` ONLY (the route keeps every field that is
  // left out, see routes/settings.js) and commits the response, so it neither needs nor touches the form's unsaved edits.
  const { languages } = useLanguage();
  const { user } = useAuth() || {};
  const [languageBusy, setLanguageBusy] = useState(false);
  const [languageError, setLanguageError] = useState('');
  async function chooseHouseholdLanguage(code) {
    setLanguageBusy(true);
    setLanguageError('');
    try {
      const response = await api.put('/settings', { language: code });
      if (response && typeof response === 'object') commit(response);
      else await refresh();
    } catch (err) {
      // The select is controlled by settings.language, which has not changed: it still shows the old language.
      setLanguageError(fromServer(err.message));
    } finally {
      setLanguageBusy(false);
    }
  }

  function useBrowserTimezone() {
    setField('timezone', Intl.DateTimeFormat().resolvedOptions().timeZone);
  }

  return (
    <>
      <AppHeader title={t('settings.hub.general.label')} back={{ to: '/settings', label: t('settings.title') }} />
      <main className="app-main">
        {error && <div className="error-banner">{messageText(t, error)}</div>}
        {saved && <div className="saved-banner">{t('settingsGeneral.saved')}</div>}
        {unsaved && <UnsavedNotice restored={restored} onDiscard={discardChanges} />}

        <form onSubmit={save}>
          <div className="card">
            <h2 className="card-heading">{t('settingsGeneral.heading')}</h2>
            <div className="field">
              <label htmlFor="app-name">{t('settingsGeneral.appName')}</label>
              <input
                id="app-name"
                value={form.app_name || ''}
                onChange={(e) => setField('app_name', e.target.value)}
                required
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="timezone">{t('settingsGeneral.timezone')}</label>
              <select
                id="timezone"
                value={form.timezone || ''}
                onChange={(e) => setField('timezone', e.target.value)}
              >
                {!timezones.includes(form.timezone) && (
                  <option value={form.timezone}>{form.timezone}</option>
                )}
                {timezones.map((tz) => (
                  <option key={tz} value={tz}>{tz}</option>
                ))}
              </select>
              <button
                type="button"
                className="icon-btn"
                style={{ padding: '8px 0 0' }}
                onClick={useBrowserTimezone}
              >
                {t('settingsGeneral.useDeviceTimezone')}
              </button>
            </div>
          </div>

          <div className="card">
            <h2 className="card-heading">{t('settingsGeneral.tempUnit')}</h2>
            <div className="seg-track" role="group" aria-label={t('settingsGeneral.tempUnit')}>
              <button
                type="button"
                className={`seg-track__btn${form.temp_unit === 'C' ? ' seg-track__btn--active' : ''}`}
                aria-pressed={form.temp_unit === 'C'}
                onClick={() => setField('temp_unit', 'C')}
              >
                <span>°C</span>
              </button>
              <button
                type="button"
                className={`seg-track__btn${form.temp_unit === 'F' ? ' seg-track__btn--active' : ''}`}
                aria-pressed={form.temp_unit === 'F'}
                onClick={() => setField('temp_unit', 'F')}
              >
                <span>°F</span>
              </button>
            </div>
          </div>

          {/* Admins only (a caregiver cannot reach this page, but the control must not depend on that alone), and hidden while the
              registry lists ONE language: nothing to choose, nothing visible changes until a second one is added. It sits inside the
              form only for the layout; a select never submits it, and its change handler saves on its own. */}
          {user?.role === 'admin' && languages.length > 1 && (
            <div className="card">
              <h2 className="card-heading">{t('settings.general.language.heading')}</h2>
              {languageError && <div className="error-banner">{messageText(t, languageError)}</div>}
              <div className="field" style={{ marginBottom: 0 }}>
                <select
                  aria-label={t('settings.general.language.heading')}
                  value={settings.language ?? DEFAULT_LANGUAGE}
                  disabled={languageBusy}
                  onChange={(e) => chooseHouseholdLanguage(e.target.value)}
                >
                  {languages.map((entry) => (
                    <option key={entry.code} value={entry.code}>{languageLabel(entry, t)}</option>
                  ))}
                </select>
              </div>
              <div className="camera-tile__sub" style={{ marginTop: 8 }}>
                {t('settings.general.language.help')}
              </div>
            </div>
          )}

          {/* A card like the two above it, so it sits ABOVE Save changes: Save belongs to the settings on this page, and
              this card runs its own action (every control in it is type="button", so it can never submit this form). */}
          <UpdatePastNights />

          <div className="form-actions">
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? t('settingsGeneral.saving') : t('settingsGeneral.saveChanges')}
            </button>
          </div>
        </form>
      </main>
    </>
  );
}
