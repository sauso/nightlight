// The TV pairing code as it arrives in a LINK (#1237). The QR code on the TV opens `<address>/#/pair?code=BCDF-GHJK`, so a
// scan lands on the approval page (pages/PairTv.jsx) with the code already there, as most TV apps do. That is the owner's
// decision of 2026-11-29 (planning/tv-pairing-design.md §2, §3 row 1b): until then the QR carried no code and the approver
// always typed it. It changed because a phone signed in at a DIFFERENT address than the TV's (the owner's case: the TV on
// one address, the phone on another) met a page with instructions and nothing to do. What a link can NOT do is approve:
// the person still reads the TV's name and taps Approve. The accepted risk, the relay, is stated in PairTv.jsx's header.
//
// This file is the web side's one copy of three rules:
//   1. which text from an address counts as a code (linkUserCode);
//   2. which server-sent address the TV may put in its QR (safeConnectUrl, pairingLink);
//   3. where a code waits between leaving the address and reaching the page (captureLinkCodeFromLocation), and that a
//      signed-out visitor on /pair stays there, because /pair has its own sign-in form now, instead of being sent to
//      /login (signInStaysOnPairPage, read by lib/tvMode.js signedOutPath).

// THE SHAPE A LINK MAY CARRY: exactly what the TV shows. 8 symbols of the code alphabet in two groups of four, with or
// without the dash between them, in either case (`BCDF-GHJK`, `bcdfghjk`). Anything else is not a code and is IGNORED: the
// page opens with an empty box and says nothing. Stricter than the server's normaliseUserCode
// (backend/src/lib/tvPairing.js), which also takes the spaces and other dashes a person may TYPE: a link is made by a TV,
// so it has no reason to carry them, and each extra form accepted is one more way to dress a link up.
//
// The alphabet is the server's, COPIED (the web app cannot import the server); test/pairLink.test.jsx fails if the two
// differ. Both cases are spelled out in the character class and the pattern has NO `i` flag on purpose: a case-insensitive
// Unicode match folds non-ASCII letters into ASCII ones (the long s U+017F to `s`, the Kelvin sign U+212A to `k`), the
// trap the server's own review found (normaliseUserCode's comment).
export const USER_CODE_ALPHABET = 'BCDFGHJKMNPQRSTVWXYZ';
const SYMBOL = `[${USER_CODE_ALPHABET}${USER_CODE_ALPHABET.toLowerCase()}]`;
const LINK_CODE = new RegExp(`^(${SYMBOL}{4})-?(${SYMBOL}{4})$`);

// The code a link carries, in the TV's own form (`BCDF-GHJK`), or null for anything that is not one.
export function linkUserCode(raw) {
  if (typeof raw !== 'string') return null;
  const match = LINK_CODE.exec(raw);
  return match ? `${match[1]}-${match[2]}`.toUpperCase() : null;
}

// The friendly address the server offers for the QR (`connect_url` in POST /auth/device/start: CUSTOM_URL, already checked
// by the server's lib/customUrl.js). The TV checks it AGAIN, because to the TV it is text from a network answer: only an
// `https://` origin with nothing else in it (no path, query, fragment or sign-in details: the whole text must be exactly the
// origin the URL parser makes of it) is used. Anything else is null, and the TV falls back to its own address. Why https
// only: the page the QR opens has a sign-in form, and a password must not be typed into a plain-HTTP page because a server
// answer said so.
export function safeConnectUrl(raw) {
  if (typeof raw !== 'string') return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  return url.protocol === 'https:' && raw === url.origin ? url.origin : null;
}

// What the TV's QR code encodes: the approval page at the friendly address when there is a usable one, else at the address
// this TV uses (`origin`), with the code when the screen shows one. No other part of the pairing goes in it: never the
// device_code, which only the TV holds (pages/TvPair.jsx).
export function pairingLink(connectUrl, userCode, origin) {
  const base = safeConnectUrl(connectUrl) ?? origin;
  const code = linkUserCode(userCode);
  return code ? `${base}/#/pair?code=${code}` : `${base}/#/pair`;
}

// ---- where a code waits --------------------------------------------------------------------------------------------
//
// In memory only, for this page load: the code is not a secret (it names a pairing to a person who is signed in, and runs
// out in ten minutes), but it has no business outliving the visit, so it is not put in storage.
let waiting = null;

// Called from main.jsx BEFORE React renders, as captureInviteTokenFromLocation is (lib/inviteToken.js), for the reason
// that function gives: the approval page is a lazy chunk behind AuthProvider's first check, and a phone that still holds
// an old, refused sign-in for this address gets a 401 from that check, and api.js then rewrites the address to the
// signed-out route, dropping the code with the rest of it, before the page exists. So the code is taken out first
// (replaceState: no history entry, no hashchange; the router reads the address when it starts) and held here; the address
// is left at `#/pair`, where signInStaysOnPairPage keeps that 401 from moving it. Only `#/pair?…` is read, only the `code`
// parameter is taken out (any other is left), and a `code` that is not a code is taken out too but not held. Returns
// true when the address changed. The page itself reads the address as well (useSearchParams), for a link opened while
// the app is already running, where this never runs.
export function captureLinkCodeFromLocation(win = window) {
  const hash = win.location.hash;
  const query = hash.indexOf('?');
  if (query === -1 || hash.slice(0, query) !== '#/pair') return false;
  const params = new URLSearchParams(hash.slice(query + 1));
  if (!params.has('code')) return false;
  const code = linkUserCode(params.get('code'));
  if (code) waiting = code;
  params.delete('code');
  const rest = params.toString();
  win.history.replaceState(win.history.state, '', `${win.location.pathname}${win.location.search}#/pair${rest ? `?${rest}` : ''}`);
  return true;
}

// The approval page takes the waiting code at its first render (read here, and only forgotten by forgetWaitingLinkCode
// from an effect, so React's double-invoked initialisers in development cannot lose it).
export function waitingLinkCode() {
  return waiting;
}
export function forgetWaitingLinkCode() {
  waiting = null;
}

// True when the address is the approval page (`#/pair`, with or without a query). WHY: api.js answers every 401 by
// sending the page to the signed-out route, and a wrong password or two-factor code on a sign-in form is a 401 too. On
// /pair that sent the person to /login after one typo, without the code and without the error message. /pair has its own
// sign-in form now (Login with `stayHere`), so a signed-out visitor there is already where they should be. Read from the
// ADDRESS, not from "the page is mounted": during a route change the next screen renders before the old one unmounts, so
// a mounted-flag would send a signed-out visitor who pressed Back from /pair to a protected screen straight back here.
export function signInStaysOnPairPage(win = window) {
  return win.location.hash.split('?')[0] === '#/pair';
}

// Tests only: module state, so one test's waiting code would be the next test's.
export function resetPairLinkForTests() {
  waiting = null;
}
