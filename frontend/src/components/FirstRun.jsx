import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, SLOW_REQUEST_TIMEOUT_MS } from '../lib/api.js';
import { useAuth } from '../lib/AuthContext.jsx';
import { fileToAvatarDataUrl } from '../lib/imageResize.js';
import { useSetupChrome } from '../lib/useSetupChrome.js';
import SetupStepShell from './SetupStepShell.jsx';
import AvatarEditor from './AvatarEditor.jsx';
import ChangeServerLink from './ChangeServerLink.jsx';
import Logo from './Logo.jsx';
import { useT } from '../lib/I18nContext.jsx';

// What a brand-new installation shows before anyone has signed in (owner, 2026-11-06): first the welcome screen with the steps
// of the setup guide, THEN the form that creates the first admin, in the same card and look as the guide's caregiver form.
// (It used to be the other way round: a bare account form first, and the welcome screen only after signing in.)
//
// The server step is unchanged: POST /auth/setup with { username, password, first_name, last_name }. It takes no photo, so a
// photo picked here is saved with PUT /auth/me right after the new admin is signed in. The photo is optional, so if that
// second request fails the new admin is signed in and continues anyway; they can add it under Account (said on the screen).
const BLANK = { first_name: '', last_name: '', username: '', password: '', photo: null };
// The server's own minimum (routes/auth.js). It was a literal 8 in three places; one name now, and the number is passed to the
// words as `count` so a language that says it differently for one or for many has the form to do it (a minimum of 1 reads
// "1 character", not "1 characters").
const MIN_PASSWORD = 8;
// Our own "too short" message is held in `error` as this marker, not as a finished sentence, and turned into words where it is
// shown (`shownError` below): a language that finishes loading after the message was set still reaches it. Text that came from
// the server or the client is a plain string and is shown as it is.
const TOO_SHORT = { short: true };

// Words (#1282, translations phase 1b): every phrase goes through t(), in the language chosen for a signed-OUT visitor. The
// server's own error text (err.message) and the client's (imageResize.js) stay English until phase 4 gives errors codes. The
// name on the avatar (`fullName || 'You'`) only feeds aria-hidden initials, so it is left as it was.
export default function FirstRun() {
  const t = useT(); // first hook
  const { login, refresh } = useAuth();
  const navigate = useNavigate();
  const [stage, setStage] = useState('welcome'); // 'welcome' | 'account'
  const [form, setForm] = useState(BLANK);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Owner testing 2026-11-06: these screens have no header, so on a phone the page showed under the status bar and its light icons
  // vanished on the light page. Same navy strip as the guide, for as long as either screen is up.
  useSetupChrome();

  const shownError = error?.short ? t('firstRun.passwordTooShort', { count: MIN_PASSWORD }) : error;
  const fullName = [form.first_name, form.last_name].map((part) => part.trim()).filter(Boolean).join(' ');
  const set = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));

  async function pickPhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    try {
      const photo = await fileToAvatarDataUrl(file);
      setForm((current) => ({ ...current, photo }));
    } catch (err) {
      setError(err.message);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    // The field's `minLength` stops a short password in a browser, but the check is repeated here so it never depends on the
    // browser's form validation; the server's message is the same words (routes/auth.js).
    if (form.password.length < MIN_PASSWORD) { setError(TOO_SHORT); return; }
    setBusy(true);
    setError('');
    try {
      const result = await api.post('/auth/setup', {
        username: form.username.trim(), password: form.password, first_name: form.first_name, last_name: form.last_name,
      });
      // Must await: login() fetches the media token before setting the user, and navigating first would let Protected see
      // a null user and bounce straight back to /login.
      await login(result.token, result.user);
      if (form.photo) {
        try {
          await api.put('/auth/me', { photo: form.photo }, { timeoutMs: SLOW_REQUEST_TIMEOUT_MS });
          await refresh();
        } catch { /* optional: the admin is already signed in, and Account has the photo control */ }
      }
      // Straight to the guide's next step (Step 2), not '/' and the setup gate's redirect, so the Live page does not flash up
      // between the account and the first step of the guide.
      navigate('/setup');
    } catch (err) {
      // A failed account creation keeps what was typed (password included, as the sign-in form does) so a taken username can be fixed.
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (stage === 'welcome') {
    return (
      <SetupStepShell step="welcome" primary={{ label: t('firstRun.getStarted'), onClick: () => setStage('account') }}>
        <Logo size={72} className="setup-welcome-icon" />
        <ul className="setup-checklist"><li>{t('firstRun.checklist.child')}</li><li>{t('firstRun.checklist.camera')}</li><li>{t('firstRun.checklist.monitor')}</li><li>{t('firstRun.checklist.caregivers')}</li><li>{t('firstRun.checklist.remote')}</li></ul>
        <p>{t('firstRun.intro')}</p>
        <ChangeServerLink />
      </SetupStepShell>
    );
  }

  return (
    <SetupStepShell
      step="account"
      error={shownError}
      busy={busy}
      onBack={() => { setError(''); setStage('welcome'); }}
      primary={{ label: busy ? t('firstRun.pleaseWait') : t('firstRun.createAdmin'), form: 'first-run-form' }}
    >
      <form id="first-run-form" className="setup-caregivers" onSubmit={submit}>
        <div className="setup-caregivers__photo">
          <AvatarEditor name={fullName || 'You'} src={form.photo} size={64} onChange={pickPhoto} />
          {form.photo && <button type="button" className="icon-btn" onClick={() => setForm((current) => ({ ...current, photo: null }))}>{t('firstRun.remove')}</button>}
        </div>
        <div className="onvif-box__row">
          <div className="field">
            <label htmlFor="fr-first">{t('firstRun.firstName')}</label>
            <input id="fr-first" value={form.first_name} onChange={set('first_name')} autoComplete="given-name" required disabled={busy} />
          </div>
          <div className="field">
            <label htmlFor="fr-last">{t('firstRun.lastName')}</label>
            <input id="fr-last" value={form.last_name} onChange={set('last_name')} autoComplete="family-name" required disabled={busy} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="fr-username">{t('firstRun.username')}</label>
          <input id="fr-username" value={form.username} onChange={set('username')} autoComplete="username" autoCapitalize="none" required disabled={busy} />
        </div>
        <div className="field">
          <label htmlFor="fr-password">{t('firstRun.password')}</label>
          <input id="fr-password" type="password" minLength={MIN_PASSWORD} value={form.password} onChange={set('password')} autoComplete="new-password" required disabled={busy} />
          <div className="camera-tile__sub">{t('firstRun.passwordHelp', { count: MIN_PASSWORD })}</div>
        </div>
        <p className="camera-tile__sub">{t('firstRun.photoHelp')}</p>
      </form>
    </SetupStepShell>
  );
}
