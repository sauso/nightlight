import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/AuthContext.jsx';
import { useSettings } from '../lib/SettingsContext.jsx';
import { holdReload } from '../lib/reloadGuard.js';
import AppHeader from '../components/AppHeader.jsx';
import Logo from '../components/Logo.jsx';

// The page that approves a TV (route /pair, Settings → Connect a TV; #1237 phase 2; planning/tv-pairing-design.md §2, §3 row 1, §9).
// The TV shows a code and a QR; this page is where the person types that code and says yes.
//
// THE CODE IS ALWAYS TYPED, NEVER READ FROM THE ADDRESS (design §3 row 1b). The TV's QR opens `/#/pair` with nothing after it, and
// this page does not read a query string or a path parameter at all (it does not call useSearchParams or useParams), so a link
// someone relays cannot pre-fill the box or approve anything: approving means reading a code off a screen and entering it. Do not
// "improve" this by pre-filling; it is the one thing the relay attack (a stranger's TV asking a victim to approve it) rests on.
//
// WHAT IS SHOWN BEFORE APPROVING: the TV's own label IN QUOTES, and its browser/device text in a SEPARATE element beside it (design
// §3 row 1g). The label is whatever the TV chose to call itself, so a laptop that calls itself "Living room TV" is exposed by the
// device text next to it; the two are never joined into one string. Both are untrusted plain text (rendered as text, never as
// markup), and control and bidirectional characters are stripped here as well as by the server, so a label cannot reorder the
// text around it.
//
// SIGNED OUT: the QR lands a phone that may not be signed in here. It gets instructions and NO sign-in form (design §2): the TV
// chose this address, and a page reached by a relayed QR must not teach people to type a password into whatever it opened.

// Control characters (C0 and C1), and the bidirectional marks and isolates (U+200E/F, U+202A-E, U+2066-9) that can flip the order
// of the text around them. The server strips the same set (lib/tvPairing.js sanitiseLabel); this is the second wall, for a label
// from an older server or a device string built from a hostile user agent.
// eslint-disable-next-line no-control-regex
const CONTROL_AND_BIDI = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const cleanText = (value) => (typeof value === 'string' ? value.replace(CONTROL_AND_BIDI, '').trim() : '');

// The one answer for every code that names no pairing (unknown, mistyped, expired, already answered): the server answers all of
// them with the same 404 so a guess learns nothing (design §3 row 11), and this page words them the same way.
const NOT_WAITING = 'That code isn’t waiting. Check the code on your TV.';

// What the person typed, shown the way the TV shows it: capitals, with the dash in the middle. Anything that is not eight letters is
// shown as typed (in capitals); the server decides whether it names a TV.
export function displayCode(raw) {
  const letters = String(raw ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  if (letters.length === 8) return `${letters.slice(0, 4)}-${letters.slice(4)}`;
  return String(raw ?? '').trim().toUpperCase();
}

// `created_at` is a SQLite datetime with no zone marker, which is UTC (the same reading as the sessions list and the rest of the
// app: append 'Z'). Whole minutes, because "requested 3 minutes ago" is all a person needs to see that it is the TV in front of them.
export function requestedAgo(createdAt, now = Date.now()) {
  const then = new Date(`${createdAt}Z`).getTime();
  if (!Number.isFinite(then)) return null;
  const minutes = Math.max(0, Math.floor((now - then) / 60000));
  if (minutes < 1) return 'requested just now';
  return `requested ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
}

function SignedOut() {
  const { settings } = useSettings() || {};
  return (
    <div className="auth-screen">
      <div className="auth-card">
        <Logo size={84} glow className="auth-icon" />
        <h1>{settings?.app_name || 'Nightlight'}</h1>
        <p className="tagline">Open Nightlight at your usual address, sign in, then go to Settings, Connect a TV.</p>
      </div>
    </div>
  );
}

function Approve() {
  // A typed code or a TV waiting for an answer is state a reload would lose (the app reloads itself after a spell in the
  // background, and the person is looking at the TV, not this page): hold it off while the page is open (lib/reloadGuard.js).
  useEffect(() => holdReload(), []);

  const [code, setCode] = useState('');
  // 'enter' (type the code), 'review' (the TV is shown, waiting for Approve or Deny), 'approved', 'denied'.
  const [stage, setStage] = useState('enter');
  const [pending, setPending] = useState(null); // { label, device, created_at } of the TV being asked about
  const [shownCode, setShownCode] = useState(''); // the code as the TV shows it, for the warning sentence
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function start(again) {
    setStage('enter');
    setPending(null);
    setCode('');
    if (again) setError('');
  }

  async function lookUp(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const found = await api.post('/auth/device/pending', { user_code: code.trim() });
      setPending(found);
      setShownCode(displayCode(code));
      setStage('review');
    } catch (err) {
      setError(err.status === 404 ? NOT_WAITING : err.message);
    } finally {
      setBusy(false);
    }
  }

  async function answer(verb) {
    setError('');
    setBusy(true);
    try {
      await api.post(`/auth/device/${verb}`, { user_code: code.trim() });
      setStage(verb === 'approve' ? 'approved' : 'denied');
    } catch (err) {
      if (err.status === 409 && err.data?.error === 'tv_limit') {
        // The pairing stays waiting (the server does not touch it), so the person can disconnect one and press Approve again.
        setError('You already have 5 TVs connected (or waiting). Disconnect one in Account, under Signed in on, then try again.');
      } else if (err.status === 404) {
        // It expired, or was answered from somewhere else, while this page was open.
        start(false);
        setError(NOT_WAITING);
      } else {
        setError(err.message);
      }
    } finally {
      setBusy(false);
    }
  }

  const label = cleanText(pending?.label);
  const device = cleanText(pending?.device);
  const ago = pending ? requestedAgo(pending.created_at) : null;

  return (
    <>
      <AppHeader title="Connect a TV" back={{ to: '/settings', label: 'Settings' }} />
      <main className="app-main">
        {error && <div className="error-banner" role="alert">{error}</div>}

        {stage === 'enter' && (
          <div className="card">
            <p className="camera-tile__sub" style={{ marginTop: 0 }}>
              Open Nightlight on your TV. It shows a code. Type that code here to sign the TV in.
            </p>
            <form onSubmit={lookUp}>
              <div className="field">
                <label htmlFor="pair-code">Code on the TV</label>
                <input
                  id="pair-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="BCDF-GHJK"
                  autoComplete="off"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                />
              </div>
              <button className="btn btn-primary" type="submit" disabled={busy || !code.trim()}>
                {busy ? 'Checking…' : 'Continue'}
              </button>
            </form>
          </div>
        )}

        {stage === 'review' && pending && (
          <div className="card" data-testid="pair-review">
            <h2 className="card-heading">A TV wants to sign in</h2>
            <p className="pair-review__who">
              {/* The label in quotes, the device text in its own element: never one joined string (see the header comment). */}
              <span className="pair-review__label">{label ? `“${label}”` : 'A TV with no name'}</span>
              {' '}
              <span className="pair-review__device">{device}</span>
            </p>
            {ago && <p className="camera-tile__sub">{ago[0].toUpperCase() + ago.slice(1)}</p>}
            <p>
              Only approve if this is your TV and the code on its screen is <strong>{shownCode}</strong>.
            </p>
            <p className="camera-tile__sub">
              The TV signs in as you, but it can only watch and listen to the cameras. Nothing else.
            </p>
            <div className="modal-actions">
              <button className="btn btn-primary" type="button" disabled={busy} onClick={() => answer('approve')}>Approve</button>
              <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => answer('deny')}>Deny</button>
            </div>
          </div>
        )}

        {stage === 'approved' && (
          <div className="card" role="status">
            <h2 className="card-heading">Done</h2>
            <p>Your TV is connected. You can disconnect it any time in Account, under Signed in on.</p>
            <button className="btn btn-secondary" type="button" onClick={() => start(true)}>Connect another TV</button>
          </div>
        )}

        {stage === 'denied' && (
          <div className="card" role="status">
            <h2 className="card-heading">Refused</h2>
            <p>That TV was not connected, and it has been told so.</p>
            <button className="btn btn-secondary" type="button" onClick={() => start(true)}>Enter another code</button>
          </div>
        )}
      </main>
    </>
  );
}

export default function PairTv() {
  const { user, loading } = useAuth();
  if (loading) return null;
  // A TV session cannot approve anything (the server answers it 403), and it has no use for this page: send it to its own screen.
  if (user?.kind === 'tv') return <Navigate to="/tv" replace />;
  if (!user) return <SignedOut />;
  return <Approve />;
}
