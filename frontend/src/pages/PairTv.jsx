import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/AuthContext.jsx';
import { holdReload } from '../lib/reloadGuard.js';
import { linkUserCode, waitingLinkCode, forgetWaitingLinkCode } from '../lib/pairLink.js';
import { useTvMode } from '../lib/tvMode.js';
import { useT } from '../lib/I18nContext.jsx';
import { ENGLISH, createTranslator, tk } from '../lib/i18n.js';
import { bold, boldParts, fromServer, messageText } from '../lib/i18nParts.jsx';
import AppHeader from '../components/AppHeader.jsx';
import Login from './Login.jsx';

// The page that approves a TV (route /pair, Settings → Connect a TV; #1237 phase 2; planning/tv-pairing-design.md §2, §3 row 1, §9).
// The TV shows a code and a QR; this page is where the person looks at what is asking and says yes or no.
//
// THE CODE CAN COME IN THE LINK (owner's decision, 2026-11-29; design §3 row 1b, superseded). The TV's QR opens
// `<address>/#/pair?code=BCDF-GHJK`. Until then the rule was the opposite: the QR carried no code, this page never read the
// address, and the approver always typed the code, so a relayed link could not even fill the box. It changed because the owner
// scanned the TV's QR with a phone signed in at a DIFFERENT address than the TV uses: sign-in does not carry across addresses,
// and the page showed instructions and nothing to do. Most TV apps put the code in the QR; the owner chose that.
// What replaced the rule:
//   * A LINK NEVER APPROVES. The code from the link runs the SAME look-up the typed path runs (POST /auth/device/pending), so
//     the review card appears at once, and Approve stays an explicit button. Nothing on this page calls /approve except that
//     button. Do not "improve" this into a one-tap or automatic approve: it is the one thing the relay risk below rests on.
//   * Only a code of the TV's own shape is read (lib/pairLink.js linkUserCode: 8 letters of the code alphabet, an optional
//     dash), from the hash's query (`useSearchParams`) or, on a cold start, from main.jsx before React (the same function's
//     captureLinkCodeFromLocation). Anything else is ignored: the box stays empty and nothing is said or sent.
//   * The code leaves the address at once (replace, so history and a screenshot do not keep it); it lives in this page's state
//     until the server has answered its look-up, and is then forgotten (a later sign-in on this page opens the empty box).
//   * The review card says, when it came from a link: "You opened this from a link or QR code. Only approve if you scanned it
//     from your own TV's screen."
// THE RESIDUAL RISK, accepted by the owner: a stranger can start a pairing on their own device and send a signed-in person a
// link carrying THAT code; one tap on Approve then gives the stranger's device a view-only TV session (watch and listen) as
// that person. What limits it: the explicit Approve, the TV's label in quotes beside its device text and "requested N minutes
// ago", the arrived-by-link warning, a code that lasts 10 minutes, the view-only role, the caps (5 TVs per account), the audit
// log line, and Disconnect in the session lists (SECURITY.md, "Pairing a TV").
//
// WHAT IS SHOWN BEFORE APPROVING: the TV's own label IN QUOTES, and its browser/device text in a SEPARATE element beside it (design
// §3 row 1g). The label is whatever the TV chose to call itself, so a laptop that calls itself "Living room TV" is exposed by the
// device text next to it; the two are never joined into one string. Both are untrusted plain text (rendered as text, never as
// markup), and control and bidirectional characters are stripped here as well as by the server, so a label cannot reorder the
// text around it.
//
// SIGNED OUT: the ordinary sign-in form (pages/Login.jsx) right here, with `stayHere`, so signing in (two-factor step included)
// re-renders this page signed in with the code still in its state, and the review card follows. This also REVERSES the old rule
// (design §2: instructions only, because a relayed QR "must not teach people to type a password into whatever it opened"). That
// cost is accepted with the rest: people now learn that a TV's QR can lead to a sign-in form, so a fake QR or link to a
// look-alike page could collect a password, the phishing risk of any link, which no code on THIS page can stop. What the real QR
// names is this server: the TV's own address or the operator's CUSTOM_URL (https only, checked by the server and again by the
// TV). A 401 (a typo in the password) keeps the visitor here instead of /login (lib/pairLink.js signInStaysOnPairPage). A
// signed-out TV is sent to its own pairing screen instead: a password typed here makes an ORDINARY session, which a TV must
// never get (design §6.3; the same rule as /login, App.jsx LoginRoute).

// Control characters (C0 and C1), and the bidirectional marks and isolates (U+200E/F, U+202A-E, U+2066-9) that can flip the order
// of the text around them. The server strips the same set (lib/tvPairing.js sanitiseLabel); this is the second wall, for a label
// from an older server or a device string built from a hostile user agent.
// eslint-disable-next-line no-control-regex
const CONTROL_AND_BIDI = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const cleanText = (value) => (typeof value === 'string' ? value.replace(CONTROL_AND_BIDI, '').trim() : '');

// The one answer for every code that names no pairing (unknown, mistyped, expired, already answered): the server answers all of
// them with the same 404 so a guess learns nothing (design §3 row 11), and this page words them the same way.

// What the person typed, shown the way the TV shows it: capitals, with the dash in the middle. Anything that is not eight letters is
// shown as typed (in capitals); the server decides whether it names a TV.
export function displayCode(raw) {
  const letters = String(raw ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  if (letters.length === 8) return `${letters.slice(0, 4)}-${letters.slice(4)}`;
  return String(raw ?? '').trim().toUpperCase();
}

// What requestedAgo says with no translator (the tests, any plain caller).
const english = createTranslator(ENGLISH);

// `created_at` is a SQLite datetime with no zone marker, which is UTC (the same reading as the sessions list and the rest of the
// app: append 'Z'). Whole minutes, because "requested 3 minutes ago" is all a person needs to see that it is the TV in front of them.
export function requestedAgo(createdAt, now = Date.now(), t = english) {
  const then = new Date(`${createdAt}Z`).getTime();
  if (!Number.isFinite(then)) return null;
  const minutes = Math.max(0, Math.floor((now - then) / 60000));
  if (minutes < 1) return t('pairTv.requestedNow');
  return t('pairTv.requestedMinutes', { count: minutes });
}

// Said on the review card only when the code came from a link (see the header): the one place the page can remind a person that
// a link is not proof the TV is theirs.
export const FROM_LINK = ENGLISH['pairTv.fromLink'];

// `linkCode`: the code a link brought (`BCDF-GHJK`), or null. With one, the page skips the box and looks the TV up at once.
// `onLinkUsed`: called once the server has answered that look-up (the TV, or "not waiting"), so the page forgets the code.
function Approve({ linkCode, onLinkUsed }) {
  const t = useT();
  // A typed code or a TV waiting for an answer is state a reload would lose (the app reloads itself after a spell in the
  // background, and the person is looking at the TV, not this page): hold it off while the page is open (lib/reloadGuard.js).
  useEffect(() => holdReload(), []);

  const [code, setCode] = useState(''); // the box
  // 'checking' (a link's code is being looked up), 'enter' (type the code), 'review' (the TV is shown, waiting for Approve or
  // Deny), 'approved', 'denied'.
  const [stage, setStage] = useState(linkCode ? 'checking' : 'enter');
  const [pending, setPending] = useState(null); // { label, device, created_at } of the TV being asked about
  const [asked, setAsked] = useState(''); // the code the review card is about, exactly as it was sent to /pending
  const [shownCode, setShownCode] = useState(''); // the code as the TV shows it, for the warning sentence
  const [fromLink, setFromLink] = useState(false); // the review card came from a link, not from typing
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function start(again) {
    setStage('enter');
    setPending(null);
    setAsked('');
    setFromLink(false);
    setCode('');
    if (again) setError('');
  }

  // The look-up, for a typed code and a link's alike: only ever /pending, which shows what is asking and changes nothing.
  async function lookUp(text, viaLink) {
    setError('');
    setBusy(true);
    try {
      const found = await api.post('/auth/device/pending', { user_code: text });
      // A link's code is USED once the server has answered it (here, or "not waiting" below). The page then forgets it, so a
      // later fresh start of this card (a 401 mid-way, then signing in again) opens on the empty box instead of looking the
      // same code up again: by then it was approved, denied or never waiting, so a second look-up could only cost one of the
      // account's wrong-code attempts and say "That code isn't waiting" about a TV that may be connected (review of c7e95c20).
      // A network error or a limiter's 429 is no answer about the code, so it is kept for a later try.
      if (viaLink) onLinkUsed();
      setPending(found);
      setAsked(text);
      setShownCode(displayCode(text));
      setFromLink(viaLink);
      setStage('review');
    } catch (err) {
      if (viaLink && err.status === 404) onLinkUsed();
      setError(err.status === 404 ? { key: tk('pairTv.notWaiting') } : fromServer(err.message));
      // A link's code that is not waiting ends on the empty box (the typed path keeps what was typed, to correct it).
      if (viaLink) setStage('enter');
    } finally {
      setBusy(false);
    }
  }

  // A link's code is looked up once, when the page opens with it. The ref keeps React's development double-run of effects
  // from asking twice (a code that names nothing costs one of the account's 20 wrong codes per 15 minutes).
  const linkAsked = useRef(false);
  useEffect(() => {
    if (!linkCode || linkAsked.current) return;
    linkAsked.current = true;
    lookUp(linkCode, true);
  }, [linkCode]); // eslint-disable-line react-hooks/exhaustive-deps

  async function answer(verb) {
    setError('');
    setBusy(true);
    try {
      await api.post(`/auth/device/${verb}`, { user_code: asked });
      setStage(verb === 'approve' ? 'approved' : 'denied');
    } catch (err) {
      if (err.status === 409 && err.data?.error === 'tv_limit') {
        // The pairing stays waiting (the server does not touch it), so the person can disconnect one and press Approve again.
        setError({ key: tk('pairTv.tvLimit') });
      } else if (err.status === 404) {
        // It expired, or was answered from somewhere else, while this page was open.
        start(false);
        setError({ key: tk('pairTv.notWaiting') });
      } else {
        setError(fromServer(err.message));
      }
    } finally {
      setBusy(false);
    }
  }

  const label = cleanText(pending?.label);
  const device = cleanText(pending?.device);
  const ago = pending ? requestedAgo(pending.created_at, undefined, t) : null;

  return (
    <>
      <AppHeader title={t('pairTv.title')} back={{ to: '/settings', label: t('pairTv.settings') }} />
      <main className="app-main">
        {error && <div className="error-banner" role="alert">{messageText(t, error)}</div>}

        {stage === 'checking' && (
          <div className="card" role="status">
            <p style={{ margin: 0 }}>{t('pairTv.lookingUp')}</p>
          </div>
        )}

        {stage === 'enter' && (
          <div className="card">
            <p className="camera-tile__sub" style={{ marginTop: 0 }}>
              {t('pairTv.instructions')}
            </p>
            <form onSubmit={(e) => { e.preventDefault(); lookUp(code.trim(), false); }}>
              <div className="field">
                <label htmlFor="pair-code">{t('pairTv.codeLabel')}</label>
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
                {busy ? t('pairTv.checking') : t('pairTv.continue')}
              </button>
            </form>
          </div>
        )}

        {stage === 'review' && pending && (
          <div className="card" data-testid="pair-review">
            <h2 className="card-heading">{t('pairTv.reviewTitle')}</h2>
            <p className="pair-review__who">
              {/* The label in quotes, the device text in its own element: never one joined string (see the header comment). */}
              <span className="pair-review__label">{label ? `“${label}”` : t('pairTv.unnamedTv')}</span>
              {' '}
              <span className="pair-review__device">{device}</span>
            </p>
            {ago && <p className="camera-tile__sub">{ago[0].toUpperCase() + ago.slice(1)}</p>}
            <p>
              {boldParts(t('pairTv.approveWarning', { code: bold(shownCode) }))}
            </p>
            {fromLink && <p data-testid="pair-from-link">{t('pairTv.fromLink')}</p>}
            <p className="camera-tile__sub">
              {t('pairTv.viewOnly')}
            </p>
            <div className="modal-actions">
              <button className="btn btn-primary" type="button" disabled={busy} onClick={() => answer('approve')}>{t('pairTv.approve')}</button>
              <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => answer('deny')}>{t('pairTv.deny')}</button>
            </div>
          </div>
        )}

        {stage === 'approved' && (
          <div className="card" role="status">
            <h2 className="card-heading">{t('pairTv.done')}</h2>
            <p>{t('pairTv.connected')}</p>
            <button className="btn btn-secondary" type="button" onClick={() => start(true)}>{t('pairTv.connectAnother')}</button>
          </div>
        )}

        {stage === 'denied' && (
          <div className="card" role="status">
            <h2 className="card-heading">{t('pairTv.refused')}</h2>
            <p>{t('pairTv.notConnected')}</p>
            <button className="btn btn-secondary" type="button" onClick={() => start(true)}>{t('pairTv.enterAnother')}</button>
          </div>
        )}
      </main>
    </>
  );
}

export default function PairTv() {
  const { user, loading } = useAuth();
  const tv = useTvMode(); // reactive: the shell's "this is a TV" can arrive after the first draw (lib/tvMode.js)
  const [searchParams, setSearchParams] = useSearchParams();
  const addressCode = searchParams.get('code'); // the raw text after `code=` in the hash's query, or null

  // The code a link brought, held in THIS component's state: it outlives the sign-in form (a child of this component, so the
  // code survives signing in, two-factor step included) and the address (the code leaves it at once, below). A cold start's
  // code was already taken out of the address before React started (main.jsx) and waits in lib/pairLink.js. `from` is the
  // address text it came from, so a NEW link opened while this page is open (in the same tab only the hash changes, and
  // nothing remounts) replaces it, and `round` gives Approve a fresh start for it. React's "adjust state while rendering"
  // pattern, as AcceptInvite.jsx does for its token.
  const [link, setLink] = useState(() => ({
    code: addressCode !== null ? linkUserCode(addressCode) : waitingLinkCode(),
    from: addressCode,
    round: 0,
  }));
  if (addressCode !== link.from) {
    setLink(addressCode === null
      ? { ...link, from: null }
      : { code: linkUserCode(addressCode), from: addressCode, round: link.round + 1 });
  }
  // Forgotten from an effect, not in the initialiser above: React runs an initialiser twice in development.
  useEffect(() => { forgetWaitingLinkCode(); }, []);
  // Approve says when the server has answered the link's look-up; from then on the code is spent (see lookUp in Approve).
  // `round` is kept, so the card on screen is not restarted by this.
  const linkUsed = useCallback(() => setLink((current) => ({ ...current, code: null })), []);
  // Signed out with a link's code: the code is in memory only, and fetching a password from a password manager app is a spell
  // in the background, after which the app reloads itself (App.jsx) and would lose it. Hold that off while the sign-in form
  // holds a code (lib/reloadGuard.js). Signed in, Approve holds it, as before. The hold has no expiry, on purpose: it lasts
  // as long as the form is open with a code, even past the code's 10 minutes, which is the same kind of hold Approve keeps for
  // as long as it is open. Acceptable because it only stops the AUTOMATIC reload after a spell in the background (there are
  // no streams on this page for it to repair), and a reload by hand always works.
  const signedOut = !loading && !user;
  useEffect(() => (signedOut && link.code ? holdReload() : undefined), [signedOut, link.code]);

  // A TV session goes to /tv, and a signed-out TV to its own pairing screen (header comment).
  const leaving = !loading && (user?.kind === 'tv' || (!user && tv));

  // The code leaves the address the moment the page has it (replace: no history entry keeps it), a code of the wrong shape
  // too. Not while leaving: the redirect below replaces the address itself, and a second navigation from here would bring the
  // page back to /pair.
  useEffect(() => {
    if (loading || leaving || addressCode === null) return;
    setSearchParams((params) => {
      const next = new URLSearchParams(params);
      next.delete('code');
      return next;
    }, { replace: true });
  }, [loading, leaving, addressCode, setSearchParams]);

  if (loading) return null;
  // A TV session cannot approve anything (the server answers it 403), and it has no use for this page: send it to its own screen.
  if (user?.kind === 'tv') return <Navigate to="/tv" replace />;
  if (!user && tv) return <Navigate to="/tv/pair" replace />;
  if (!user) return <Login stayHere />;
  return <Approve key={link.round} linkCode={link.code} onLinkUsed={linkUsed} />;
}
