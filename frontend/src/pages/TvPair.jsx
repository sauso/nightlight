import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { KeyRound } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/AuthContext.jsx';
import { useSettings } from '../lib/SettingsContext.jsx';
import { nextFocus } from '../lib/tvNav.js';
import { setBackHandler } from '../lib/backInterceptor.js';
import { markTvMode, useNightLook } from '../lib/tvMode.js';
import { pairingLink } from '../lib/pairLink.js';
import Logo from '../components/Logo.jsx';
import QrCode from '../components/QrCode.jsx';

// The TV's sign-in screen (route /tv/pair, #1237 phase 2): a code and a QR for a phone to approve, and a password form as the
// fallback. Design: planning/tv-pairing-design.md §2, §6.3, §9. User-facing description: docs/mobile.md "Android TV".
//
// THE FLOW. POST /auth/device/start gives a `device_code` (a SECRET this TV keeps) and a `user_code` (what the screen shows).
// A person on their phone types the user_code (or scans the QR, which carries it) and approves; this screen polls
// /auth/device/poll with the device_code until it answers `approved` with a session, which is stored exactly as the password
// form stores one (useAuth().login).
//
// THE device_code NEVER LEAVES THIS FILE'S MEMORY (design §3 row 3): it is a local variable of the effect below. It is not
// state (so it is never rendered), not in the address, not in sessionStorage, not in the QR, not in a log. A reload simply starts
// a new pairing (the server drops this address's oldest unapproved one, design §3 row 6), which is why it is not kept across a
// reload: keeping a secret in storage to save one reload's code was not worth the exposure.
//
// THE QR carries the code: `<address>/#/pair?code=BCDF-GHJK`, the approval page with this screen's code in it (owner's decision,
// 2026-11-29; design §2, §3 row 1b). Until then it was `<origin>/#/pair` with NO code and the person typed it; that left a phone
// signed in at a different address than this TV's with nothing to do. The link only OPENS the review: the phone still shows what
// is asking and the person taps Approve (pages/PairTv.jsx says why that is the line that matters). So the QR changes with every
// new code. `<address>` is the server's friendly address when it offers one (`connect_url` in the start answer: CUSTOM_URL,
// so a phone is not sent to a bare IP) and THIS TV's own address otherwise. The TV checks `connect_url` again before using it
// (lib/pairLink.js safeConnectUrl: an https origin and nothing else), because to the TV it is text from a network answer. The
// device_code is never in it. The code is still shown in large type, and typing it on the phone still works.
//
// THE PASSWORD FORM lives HERE and not on /login, and it ALWAYS sends `tv: true` (design §6.3): a password typed on a TV gets a
// view-only TV session like a paired one, never an ordinary one. The flag is tied to this form, not to detecting a television,
// because detection can answer "no" (a timeout, an old shell) and the shared /login drops ?tv=1. It is carried through the
// two-factor step by the server (inside the mfaToken), so the second step sends only the code.

// What this TV calls itself on the approval page. A short constant, not the Android device name: the shell does not expose one
// (nativeBridge.js has no such call), and the approval page shows the TV's own browser string beside it anyway (design §3 row 1 g).
// The server clamps and sanitises a label either way.
export const TV_LABEL = 'TV';

// Judgement, not measured: how long to wait before asking for a code again when the server said too many TVs are waiting
// (`pair_busy`, or the limiter's own 429) or could not be reached. A pairing lasts ten minutes, so a slot frees up on that scale.
const BUSY_RETRY_MS = 30000;
const UNREACHABLE_RETRY_MS = 10000;
// RFC 8628's rule, which the server follows (design §4.2): on `slow_down` add five seconds to the interval for the REST OF THAT
// PAIRING. A new pairing starts from the server's own interval again.
const SLOW_DOWN_STEP_MS = 5000;
// Never wait longer than this between polls after repeated failures; a TV left on overnight must still notice an approval soon
// after the network comes back.
const MAX_BACKOFF_MS = 60000;
// How long "that request was refused" stays on the new code's screen.
const NOTICE_MS = 15000;

function formatRemaining(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

// The loop that gets a code and waits for an answer. Returns what the screen shows and `restart` (used when collecting the
// session fails). `onApproved(answer)` is called once, with the poll's `{ status: 'approved', token, user }`.
function usePairing(onApproved) {
  const [pairing, setPairing] = useState(null); // { userCode, expiresAt } or null while a code is being fetched
  const [problem, setProblem] = useState(null); // 'busy' | 'unreachable' | null
  const [notice, setNotice] = useState(null); // 'denied' | null
  const [generation, setGeneration] = useState(0);
  const onApprovedRef = useRef(onApproved);
  onApprovedRef.current = onApproved;
  const restart = useCallback(() => setGeneration((g) => g + 1), []);
  // Outside the effect below on purpose: a refused request restarts the pairing, which runs that effect's cleanup, and a timer
  // owned by the cleanup would be cancelled the moment it was set, leaving the notice on screen for good.
  const noticeTimer = useRef(null);
  useEffect(() => () => clearTimeout(noticeTimer.current), []);

  useEffect(() => {
    // `over` ends THIS pairing: set on unmount, on any answer that ends it, and on restart. Every continuation checks it, because
    // a request that finishes after the screen has gone (or moved on) must not act, set state or schedule another poll.
    let over = false;
    let timer = null;
    let expiryTimer = null;
    let deviceCode = null; // the secret: see the header comment
    let intervalMs = 3000;
    let failures = 0;

    const later = (fn, ms) => { timer = setTimeout(fn, ms); };
    const finish = () => { over = true; clearTimeout(timer); clearTimeout(expiryTimer); };

    async function poll() {
      let answer;
      try {
        answer = await api.post('/auth/device/poll', { device_code: deviceCode });
      } catch {
        if (over) return;
        // A network error or the limiter's 429 (the poll answers 200 for every pairing state, design §5): back off, never faster
        // than `interval`. The delay doubles with each failure in a row, up to a minute.
        failures += 1;
        setProblem('unreachable');
        later(poll, Math.min(intervalMs * 2 ** failures, MAX_BACKOFF_MS));
        return;
      }
      if (over) return;
      failures = 0;
      setProblem(null);
      switch (answer?.status) {
        case 'approved':
          finish();
          Promise.resolve(onApprovedRef.current(answer)).catch(() => restart());
          return;
        case 'denied':
          finish();
          setNotice('denied');
          clearTimeout(noticeTimer.current);
          noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS);
          restart();
          return;
        case 'expired':
          finish();
          setNotice(null);
          restart();
          return;
        case 'slow_down':
          intervalMs += SLOW_DOWN_STEP_MS;
          break;
        default:
          // `pending`, and any word this version does not know: ask again at the usual pace. Treating an unknown answer as
          // "stop" would leave a TV on a dead screen after a server upgrade.
          break;
      }
      later(poll, intervalMs);
    }

    async function start() {
      setPairing(null);
      let started;
      try {
        started = await api.post('/auth/device/start', { label: TV_LABEL });
      } catch (err) {
        if (over) return;
        // 429: `pair_busy` (every slot is in use) or the start limiter's own. Either way the advice is the same: wait, or use a
        // password. Anything else is a network or server problem.
        const busy = err?.status === 429;
        setProblem(busy ? 'busy' : 'unreachable');
        failures += 1;
        later(start, busy ? BUSY_RETRY_MS : Math.min(UNREACHABLE_RETRY_MS * 2 ** (failures - 1), MAX_BACKOFF_MS));
        return;
      }
      if (over) return;
      if (typeof started?.device_code !== 'string' || typeof started?.user_code !== 'string') {
        // Not an answer this screen can use (a proxy's page, an older server without pairing): the same as not reaching the server,
        // so it tries again later and the password button stays available, instead of drawing a code that is not there.
        failures += 1;
        setProblem('unreachable');
        later(start, Math.min(UNREACHABLE_RETRY_MS * 2 ** (failures - 1), MAX_BACKOFF_MS));
        return;
      }
      failures = 0;
      setProblem(null);
      deviceCode = started.device_code;
      intervalMs = Math.max(1, Number(started.interval) || 3) * 1000;
      const lifetimeMs = Math.max(1, Number(started.expires_in) || 600) * 1000;
      // connect_url is kept as sent (an older server sends none); it is checked where it is used, in the QR.
      setPairing({ userCode: started.user_code, connectUrl: started.connect_url, expiresAt: Date.now() + lifetimeMs });
      // The code runs out: ask for a new one by ourselves (design §4.2). The server says `expired` too, at the next poll, but a
      // TV that cannot reach it still must not show a dead code for hours.
      expiryTimer = setTimeout(() => { finish(); setNotice(null); restart(); }, lifetimeMs);
      later(poll, intervalMs);
    }

    start();
    return finish;
  }, [generation, restart]);

  return { pairing, problem, notice, restart };
}

function Countdown({ expiresAt }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [expiresAt]);
  return <>{formatRemaining(expiresAt - now)}</>;
}

// The password form: sign in, and the two-factor step when the account has one. Always `tv: true` (see the header).
function PasswordForm({ onDone, onCancel, focusProps }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [mfaToken, setMfaToken] = useState(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result = await api.post('/auth/login', { username, password, tv: true, label: TV_LABEL });
      if (result.mfaRequired) {
        setMfaToken(result.mfaToken);
        return;
      }
      await onDone(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      // No `tv` here: the server carried it inside the mfaToken (routes/auth.js signMfaToken), so this step cannot be used to ask
      // for MORE than the first one did, and the form need not remember it.
      const result = await api.post('/auth/login/mfa', { mfaToken, code: code.trim() });
      await onDone(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (mfaToken) {
    return (
      <form className="tv-pair__form" onSubmit={submitCode}>
        <p className="tv-pair__lead">Enter the 6-digit code from your authenticator app.</p>
        {error && <p className="tv-message tv-message--error tv-pair__error" role="alert">{error}</p>}
        <label className="tv-pair__label" htmlFor="tv-mfa-code">Verification code</label>
        <input
          id="tv-mfa-code"
          className="tv-input"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="one-time-code"
          inputMode="numeric"
          required
          // The form swaps to this step by itself, so the page's own focus move (which runs when the form opens) does not reach it.
          autoFocus
          {...focusProps('mfa-code')}
        />
        <button type="submit" className="tv-btn" disabled={busy} {...focusProps('verify')}>{busy ? 'Checking…' : 'Verify'}</button>
        <button type="button" className="tv-btn" onClick={onCancel} {...focusProps('back')}>Back to the code</button>
      </form>
    );
  }

  return (
    <form className="tv-pair__form" onSubmit={submit}>
      <p className="tv-pair__lead">Sign in with your Nightlight username and password.</p>
      {error && <p className="tv-message tv-message--error tv-pair__error" role="alert">{error}</p>}
      <label className="tv-pair__label" htmlFor="tv-username">Username</label>
      <input
        id="tv-username"
        className="tv-input"
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        autoComplete="username"
        // Usernames are typed exactly (the same reason as the sign-in page: an on-screen keyboard capitalises or corrects).
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        required
        {...focusProps('username')}
      />
      <label className="tv-pair__label" htmlFor="tv-password">Password</label>
      <input
        id="tv-password"
        className="tv-input"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="current-password"
        required
        {...focusProps('password')}
      />
      <button type="submit" className="tv-btn" disabled={busy} {...focusProps('sign-in')}>{busy ? 'Please wait…' : 'Sign in'}</button>
      <button type="button" className="tv-btn" onClick={onCancel} {...focusProps('back')}>Back to the code</button>
    </form>
  );
}

function Pairing() {
  const { login } = useAuth();
  const { settings } = useSettings() || {};
  const navigate = useNavigate();
  const [showForm, setShowForm] = useState(false);
  const [focusKey, setFocusKey] = useState(null);

  // Whoever looks at this screen is on a TV (lib/tvMode.js): a 401 later goes back here, not to /login.
  useEffect(() => { markTvMode(); }, []);
  useNightLook(); // always the night palette on a TV (lib/tvMode.js says why)

  // Stores the token EXACTLY as the sign-in form does (AuthContext.login: sets it, keeps it in the app, fetches the media token,
  // then sets the user), and only then opens the screen, so /tv never sees a missing user and bounces back.
  const signedIn = useCallback(async (answer) => {
    await login(answer.token, answer.user);
    navigate('/tv', { replace: true });
  }, [login, navigate]);

  const { pairing, problem, notice } = usePairing(signedIn);

  // The code is shown, and put in the QR, only while there is one that can be approved: not while every slot is busy.
  const showCode = !!pairing && problem !== 'busy';
  // The QR: the approval page with this code, at the friendly address or this TV's own (header comment). Never the device_code.
  const qrValue = useMemo(
    () => pairingLink(pairing?.connectUrl, showCode ? pairing.userCode : null, window.location.origin),
    [pairing, showCode],
  );

  // ---- Focus ----------------------------------------------------------------------------------------------------------
  // The page's own, as TvMonitor's: arrow keys move it by lib/tvNav.js over the controls' rectangles, and the ring is drawn from
  // data-focused rather than :focus-visible, which differs between WebViews. There is one control on the code screen and a short
  // column of them on the form, so nothing here needs more than Up and Down.
  const elements = useRef(new Map());
  const register = (key) => (el) => {
    if (el) elements.current.set(key, el);
    else elements.current.delete(key);
  };
  const focusProps = (key) => ({
    ref: register(key),
    'data-focused': focusKey === key ? 'true' : 'false',
    onFocus: () => setFocusKey(key),
    onBlur: () => setFocusKey((k) => (k === key ? null : k)),
  });

  // Controls in on-screen order. `elements` only holds what is rendered, so the form's two steps share one list.
  const order = () => [...elements.current.keys()].sort((a, b) => {
    const ra = elements.current.get(a).getBoundingClientRect();
    const rb = elements.current.get(b).getBoundingClientRect();
    return ra.top - rb.top || ra.left - rb.left;
  });

  // First control of whatever is showing gets focus when the view changes, so OK always has something to act on.
  useEffect(() => {
    const first = order()[0];
    const el = first && elements.current.get(first);
    if (el) el.focus({ preventScroll: true });
  }, [showForm]);

  const closeForm = useCallback(() => setShowForm(false), []);

  useEffect(() => {
    function onKeyDown(e) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack') {
        if (showForm) { e.preventDefault(); closeForm(); }
        return;
      }
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const typing = e.target instanceof HTMLElement && e.target.matches('input, textarea');
      // Left and Right move the caret inside a text field; only Up and Down leave it.
      if (typing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
      const keys = order();
      const rects = keys.map((key) => elements.current.get(key).getBoundingClientRect());
      const at = keys.findIndex((key) => elements.current.get(key) === document.activeElement);
      e.preventDefault(); // never scroll the page ourselves
      if (at === -1) { if (keys[0]) elements.current.get(keys[0]).focus({ preventScroll: true }); return; }
      const to = nextFocus(rects, at, e.key.slice(5).toLowerCase());
      if (to !== at) elements.current.get(keys[to]).focus({ preventScroll: true });
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showForm, closeForm]);

  // The remote's Back reaches the app as an event, not a key (lib/backInterceptor.js): from the form it returns to the code; from
  // the code it is not ours, and the app leaves (useHardwareBack treats /tv/pair as a root).
  useEffect(() => setBackHandler(() => {
    if (showForm) { closeForm(); return true; }
    return false;
  }), [showForm, closeForm]);

  const appName = settings?.app_name || 'Nightlight';
  const statusLine = problem === 'busy'
    ? 'Too many TVs are waiting to connect. Try again in a few minutes, or use a password.'
    : problem === 'unreachable'
      ? 'Can’t reach Nightlight. Trying again…'
      : pairing ? 'Waiting for approval' : 'Getting a code…';

  return (
    <main className="tv-screen tv-pair" aria-label="Connect this TV">
      {/* The hero: the first thing a person sees on a new TV, so it is the brand's. The logo is 14vh on the code screen (the owner's
          brief was 14 to 18vh) and 9vh on the form, where the fields below need the height: this screen scrolls, but a sign-in
          form that has to be scrolled on a remote is worse than a smaller logo. The line under the name is code-screen only for the
          same reason. vh, not px (see index.css). Decorative image: the name beside it is the label. */}
      <header className="tv-pair__hero">
        <Logo size={showForm ? '9vh' : '14vh'} glow className="tv-logo" />
        <div>
          <h1 className="tv-pair__name">{appName}</h1>
          {!showForm && <p className="tv-pair__tagline">Watch your cameras on the big screen.</p>}
        </div>
      </header>

      {showForm ? (
        <PasswordForm
          onDone={signedIn}
          onCancel={closeForm}
          focusProps={focusProps}
        />
      ) : (
        <>
          <div className="tv-pair__body">
            <div className="tv-pair__main">
              <p className="tv-pair__lead">On your phone, open Nightlight and go to Settings, then Connect a TV, and enter this code</p>
              {showCode ? (
                // Spelled out for a screen reader, which would otherwise read "BCDF-GHJK" as a word.
                <p className="tv-pair__code" aria-label={pairing.userCode.replace(/[^A-Z]/gi, ' ').trim().split('').join(' ')}>{pairing.userCode}</p>
              ) : (
                <p className="tv-pair__code tv-pair__code--empty" aria-hidden="true">----&nbsp;----</p>
              )}
              {pairing && (
                <p className="tv-pair__expires">Code runs out in <Countdown expiresAt={pairing.expiresAt} /></p>
              )}
              {notice === 'denied' && (
                <p className="tv-pair__notice" role="status">That request was refused. Here is a new code.</p>
              )}
              <p className="tv-pair__status" role="status">{statusLine}</p>
            </div>
            <div className="tv-pair__qr">
              {/* The code is in the link, so the caption no longer says "then enter the code". */}
              <QrCode value={qrValue} label="or scan this with your phone" />
            </div>
          </div>
          <button type="button" className="tv-btn tv-pair__alt" onClick={() => setShowForm(true)} {...focusProps('use-password')}>
            <KeyRound aria-hidden="true" /> Sign in with a password instead
          </button>
        </>
      )}
    </main>
  );
}

// The gate: draw nothing until the app knows whether anyone is signed in (the sign-in check can take a moment, and on the Android
// app asks the shell for a saved sign-in first), and never start a pairing for a TV that already is. A signed-in visitor goes to
// the screen the TV is for.
export default function TvPair() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (user) return <Navigate to="/tv" replace />;
  return <Pairing />;
}
