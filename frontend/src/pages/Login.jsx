import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/AuthContext.jsx';
import { useSettings } from '../lib/SettingsContext.jsx';
import { useAutoRetry } from '../lib/useAutoRetry.js';
import ServerUnreachable from '../components/ServerUnreachable.jsx';
import ChangeServerLink from '../components/ChangeServerLink.jsx';
import Logo from '../components/Logo.jsx';
import FirstRun from '../components/FirstRun.jsx';

// `stayHere` (#1237 link, 2026-11-29): sign in and STAY on the page that rendered this form, instead of going to `/`. For
// the TV approval page (pages/PairTv.jsx), which shows this form to a signed-out visitor and holds the TV's code in its
// own state: once `login()` has published the user, that page re-renders signed in and shows the TV. It covers every way
// this form signs someone in (password, the two-factor step, the demo's guest sign-in), so none of them drops the
// visitor somewhere else. Off by default: the shared /login page is unchanged. First-run setup (FirstRun) is not affected:
// creating the first admin goes on to /setup as before.
export default function Login({ stayHere = false }) {
  const [needsSetup, setNeedsSetup] = useState(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [demoSignIn, setDemoSignIn] = useState(false);
  const signInStarted = useRef(false);
  const statusCheckInFlight = useRef(false);
  // Set once a status check has started the demo's guest sign-in; never cleared while this screen is up (see
  // chooseSignIn). The demo screen's own Try again calls handleDemoSignIn directly and is not affected.
  const guestSignInBegun = useRef(false);
  // #382: /auth/status failed (network, timeout, 5xx). `statusFailures` drives useAutoRetry's backoff.
  const [statusFailures, setStatusFailures] = useState(0);
  const [statusRetrying, setStatusRetrying] = useState(false);
  // When a login needs a second factor, /auth/login hands back a short-lived token instead of a
  // session; we hold it here and swap the form for the code step.
  const [mfaToken, setMfaToken] = useState(null);
  const [code, setCode] = useState('');
  const { login } = useAuth();
  const { settings } = useSettings();
  const navigate = useNavigate();

  useEffect(() => {
    // React StrictMode deliberately re-runs mount effects in development. A ref keeps that safety
    // probe from minting two guest sessions and consuming two of the shared demo's active slots.
    if (signInStarted.current) return;
    signInStarted.current = true;
    chooseSignIn();
  }, []);

  // Also the retry target. Only the first call is guarded by signInStarted; the two guards at the top keep a
  // retry from minting a second guest session.
  async function chooseSignIn() {
    // At most one status check at a time. After the first failure `statusFailures` stays positive, so the
    // automatic retry timer is armed while a manual "Try again" is pending; without this guard the timer
    // launched a second GET beside it, and when both answered { demo: true } both called handleDemoSignIn()
    // and posted /auth/guest twice, consuming two of the shared demo's active slots (the thing signInStarted
    // exists to prevent). A skipped call loses nothing: the check in flight either succeeds, or fails and
    // bumps statusFailures, which re-arms the timer.
    // And none at all once a guest sign-in has begun. statusCheckInFlight only covers a check still pending: if
    // the retry timer comes due after a successful check's continuation (flag already false) but before React
    // has committed statusFailures = 0 (which is what clears the timer), the timer's call started a second GET
    // and a second POST /auth/guest, two of the shared demo's slots again (found in the review of #715). Once
    // the demo sign-in has started there is nothing left for a status check to decide. Only the guest sign-in is
    // guarded this way: on an ordinary install a late extra check would only set the same form again.
    if (guestSignInBegun.current) return;
    if (statusCheckInFlight.current) return;
    statusCheckInFlight.current = true;
    setStatusRetrying(true);
    let status;
    try {
      status = await api.get('/auth/status');
    } catch {
      // Used to fall open to the sign-in form (needsSetup = false), on the guess that a failing status
      // endpoint belongs to an established install. That showed a password form that could not work to
      // someone whose server was just down (#382), and on a fresh install it hid the setup form. Say the
      // server is unreachable and retry; the form appears once the server has actually answered.
      statusCheckInFlight.current = false;
      setStatusFailures((n) => n + 1);
      setStatusRetrying(false);
      return;
    }
    statusCheckInFlight.current = false;
    setStatusFailures(0);
    setStatusRetrying(false);
    if (!status.demo) {
      setNeedsSetup(status.needsSetup);
      return;
    }
    guestSignInBegun.current = true;
    handleDemoSignIn();
  }

  useAutoRetry(statusFailures, chooseSignIn);

  async function handleDemoSignIn() {
    // The public demo has exactly one seeded identity. Do not render or populate the credential
    // form: posting the bodyless guest route makes it impossible for page state to select a user.
    setDemoSignIn(true);
    setError('');
    setBusy(true);
    try {
      const result = await api.post('/auth/guest');
      // As with normal/MFA login, publish the session only after its media token is ready; otherwise
      // the protected route can observe a transient signed-out state and bounce back here.
      await login(result.token, result.user);
      if (!stayHere) navigate('/');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      // Creating the first admin is FirstRun.jsx's job now; this form only ever signs in.
      const result = await api.post('/auth/login', { username, password });
      if (result.mfaRequired) {
        setMfaToken(result.mfaToken);
        setBusy(false);
        return;
      }
      // Must await: login() fetches the media token before setting the user, and navigating
      // first would let Protected see a null user and bounce straight back to /login.
      await login(result.token, result.user);
      if (!stayHere) navigate('/');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleMfaSubmit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result = await api.post('/auth/login/mfa', { mfaToken, code: code.trim() });
      // Must await: login() fetches the media token before setting the user, and navigating
      // first would let Protected see a null user and bounce straight back to /login.
      await login(result.token, result.user);
      if (!stayHere) navigate('/');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function cancelMfa() {
    setMfaToken(null);
    setCode('');
    setPassword('');
    setError('');
  }

  if (statusFailures > 0 && needsSetup === null && !demoSignIn) {
    return <ServerUnreachable onRetry={chooseSignIn} retrying={statusRetrying} />;
  }

  if (needsSetup === null && !demoSignIn) return null;

  if (demoSignIn) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <Logo size={84} glow className="auth-icon" />
          <h1>{settings.app_name}</h1>
          <p className="tagline">
            {busy ? 'Opening the read-only demo…' : 'The read-only demo could not be opened.'}
          </p>
          {error && <div className="error-banner">{error}</div>}
          {error && (
            <button className="btn btn-primary" type="button" onClick={handleDemoSignIn}>
              Try again
            </button>
          )}
        </div>
      </div>
    );
  }

  // A fresh installation (no admin yet): the welcome screen with the steps, then the account form (owner, 2026-11-06).
  if (needsSetup) return <FirstRun />;

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <Logo size={84} glow className="auth-icon" />
        <h1>{settings.app_name}</h1>
        <p className="tagline">
          {mfaToken
            ? 'Enter the 6-digit code from your authenticator app.'
            : 'Sign in to watch over the nursery.'}
        </p>
        {error && <div className="error-banner">{error}</div>}
        {mfaToken ? (
          <form onSubmit={handleMfaSubmit}>
            <div className="field">
              <label htmlFor="mfa-code">Verification code</label>
              <input
                id="mfa-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="one-time-code"
                inputMode="numeric"
                placeholder="123456"
                required
              />
              <div className="camera-tile__sub" style={{ marginTop: 6 }}>
                Lost your authenticator? Enter one of your backup codes instead.
              </div>
            </div>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? 'Verifying…' : 'Verify'}
            </button>
            <button className="btn btn-secondary" type="button" onClick={cancelMfa} style={{ marginTop: 8 }}>
              Back
            </button>
          </form>
        ) : (
        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="username">Username</label>
            <input
              id="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              // WHY: iOS capitalises the first letter of a plain text field, so "sam" was sent as "Sam"
              // (owner, 2026-11-10, in the iPhone/iPad app, which shows this page). Usernames are typed
              // exactly, and auto-correct and spell-check have no business altering one either. The
              // other username fields (first-run, caregivers) already say this; the sign-in page was missed.
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </div>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? 'Please wait…' : 'Sign in'}
          </button>
        </form>
        )}
        <ChangeServerLink />
      </div>
    </div>
  );
}
