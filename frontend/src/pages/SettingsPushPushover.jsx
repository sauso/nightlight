import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useLater } from '../lib/useLater.js';
import AppHeader from '../components/AppHeader.jsx';
import SwitchRow from '../components/SwitchRow.jsx';
import SecretField from '../components/SecretField.jsx';
import { hasUnsavedEdits } from '../lib/unsavedEdits.js';
import UnsavedNotice from '../components/UnsavedNotice.jsx';
import { loadDraft } from '../lib/formDraft.js';
import { useDraftKey, useFormDraft } from '../lib/useFormDraft.js';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';
import { bold, boldParts, markedParts, messageText } from '../lib/i18nParts.jsx';

const INITIAL = { enabled: false, configured: false, app_token_set: false, app_token_masked: '', user_key_set: false, user_key_masked: '', device: '' };

// What a reload-surviving draft may store (#377). Not the application token or the user key (secrets, kept apart from
// `po`). Only two fields are worth keeping on this page.
const DRAFT_FIELDS = ['enabled', 'device'];

export default function SettingsPushPushover() {
  const t = useT();
  // Built here, not at module level: the label is words (#1282).
  const BACK = { to: '/settings/integrations/notifications', label: t('push.backNotifications') };
  const draftKey = useDraftKey('push:pushover');
  // Read once on mount: edits typed before a background reload, or before a visit to another screen.
  const [restoredDraft] = useState(() => loadDraft(draftKey, DRAFT_FIELDS));
  const [restored, setRestored] = useState(!!restoredDraft);
  const [po, setPo] = useState(INITIAL);
  // The config as last loaded or last successfully SAVED, never touched by typing: Send test tests this,
  // so it is what the on-screen form is compared against (#396). A failed save leaves it alone.
  const [lastSaved, setLastSaved] = useState(INITIAL);
  // Secret inputs are separate and start empty; the server never sends the tokens back, so a blank
  // field on save means "keep the saved one".
  const [appToken, setAppToken] = useState('');
  const [userKey, setUserKey] = useState('');
  const [loaded, setLoaded] = useState(false);
  // The GET answered. Separate from `loaded` (which also becomes true after a FAILED load so the page stays usable):
  // a draft is written, restored and cleared only against a config that really arrived, or an unloaded form would
  // read as "nothing changed" and wipe it.
  const [configLoaded, setConfigLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const later = useLater(); // blanks the "Saved" tick; cancelled when the page goes away (#855)
  const [testMsg, setTestMsg] = useState(null);

  useEffect(() => {
    api.get('/pushover/config').then((c) => {
      // The restored draft goes back over the server's values (the load replaces the whole form object).
      setPo({ ...c, ...restoredDraft }); setLastSaved(c); setConfigLoaded(true); setLoaded(true);
    }).catch(() => setLoaded(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function save(e) {
    e.preventDefault();
    setBusy(true); setError(''); setSaved(false); setTestMsg(null);
    try {
      // Server validates the tokens with Pushover when enabling and 400s if they don't check out.
      // Blank fields keep the saved secrets.
      const next = await api.put('/pushover/config', { enabled: po.enabled, app_token: appToken, user_key: userKey, device: po.device || '' });
      setPo(next); setLastSaved(next); setConfigLoaded(true); setAppToken(''); setUserKey(''); setSaved(true); later(() => setSaved(false), 2500);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  // Send test goes to the SAVED config (POST has no body), so it is held back while the screen differs.
  const dirty = hasUnsavedEdits(po, lastSaved, [appToken, userKey]);
  // Keeps the stored draft equal to "what is on screen, if it differs from what is saved". Its return value is not
  // used: `dirty` above is what gates Send test and works on a failed load too (settingsPush.test.jsx).
  useFormDraft({ key: draftKey, allow: DRAFT_FIELDS, form: po, baseline: lastSaved, ready: configLoaded, secrets: [appToken, userKey] });

  // Back to what is saved: useFormDraft sees form == baseline and removes the stored draft.
  function discardChanges() {
    setPo(lastSaved);
    setAppToken('');
    setUserKey('');
    setRestored(false);
  }

  async function sendTest() {
    setBusy(true); setTestMsg(null); setError('');
    // Our own success line is a KEY resolved where it is drawn (a late language reaches it); a failure is the server's text as it came.
    try { await api.post('/pushover/test'); setTestMsg({ ok: true, key: tk('pushPushover.testSent') }); }
    catch (err) { setTestMsg({ ok: false, text: err.message }); } finally { setBusy(false); }
  }

  return (
    <>
      <AppHeader title="Pushover" back={BACK} />
      <main className="app-main">
        {error && <div className="error-banner">{error}</div>}
        {saved && <div className="saved-banner">{t('push.saved')}</div>}
        {dirty && configLoaded && (
          <UnsavedNotice restored={restored} onDiscard={discardChanges}
            note={t('pushPushover.draftNotice')} />
        )}
        <div className="page-intro">
          {boldParts(t('pushPushover.intro', { pushover: bold('Pushover'), apiToken: bold(t('pushPushover.introApiToken')), userKey: bold(t('pushPushover.introUserKey')) }))}
        </div>
        <form onSubmit={save}>
          <div className="card">
            <h2 className="card-heading">{t('push.connection')}</h2>
            <SwitchRow label={t('pushPushover.enable')} checked={!!po.enabled} disabled={busy || !loaded}
              onChange={(e) => setPo({ ...po, enabled: e.target.checked })} />
            <div className="field">
              <SecretField
                id="po-token"
                label={t('pushPushover.appToken')}
                value={appToken}
                onChange={(e) => setAppToken(e.target.value)}
                isSet={po.app_token_set}
                masked={po.app_token_masked}
                placeholder="a1b2c3…"
                disabled={busy || !loaded}
              />
            </div>
            <SecretField
              id="po-user"
              label={t('pushPushover.userKey')}
              value={userKey}
              onChange={(e) => setUserKey(e.target.value)}
              isSet={po.user_key_set}
              masked={po.user_key_masked}
              placeholder="u1v2w3…"
              disabled={busy || !loaded}
            />
            <div className="field" style={{ marginTop: 14, marginBottom: 0 }}>
              <label htmlFor="po-device">{markedParts(t('pushPushover.device', { optional: bold(t('pushPushover.deviceOptional')) }), (value, key) => <span key={key} style={{ fontWeight: 400, color: 'var(--text-secondary)' }}>{value}</span>)}</label>
              <input
                id="po-device"
                value={po.device || ''}
                onChange={(e) => setPo({ ...po, device: e.target.value })}
                placeholder={t('pushPushover.devicePlaceholder')}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                disabled={busy || !loaded}
              />
              <div className="camera-tile__sub" style={{ marginTop: 6 }}>
                {t('pushPushover.deviceHelp')}
              </div>
            </div>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary" type="submit" disabled={busy || !loaded}>{busy ? t('push.working') : t('push.saveChanges')}</button>
            <button className="btn btn-secondary" type="button" disabled={busy || !po.configured || dirty}
              aria-describedby={dirty ? 'po-test-hint' : undefined} onClick={sendTest}>{t('push.sendTest')}</button>
          </div>
          {dirty && <div id="po-test-hint" className="camera-tile__sub" style={{ marginTop: 8 }}>{t('push.unsavedTestHint')}</div>}
          {testMsg && (
            <div className="camera-tile__sub" style={{ marginTop: 8, color: testMsg.ok ? 'var(--live)' : 'var(--offline)' }}>{messageText(t, testMsg)}</div>
          )}
        </form>
      </main>
    </>
  );
}
