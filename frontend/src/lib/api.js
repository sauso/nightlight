import { signedOutPath } from './tvMode.js';
import { serverErrorText, demoReadOnlyText } from './errorText.js';

const TOKEN_KEY = 'nightlight_token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}
export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

// --- Media token: a short-lived, video-only capability for URLs the browser fetches itself
// (<img>/<video>, HLS, the talk WebSocket), where an Authorization header can't be attached. Kept in
// memory ONLY (never localStorage), and refreshed proactively, so a URL that leaks into a proxy log,
// browser history or Referer header carries at most a time-boxed, media-only token — not the full
// session token. Backed by POST /auth/media-token; enforced by the server's requireAuthQueryOrHeader.
let mediaToken = null;
let mediaTokenExpMs = 0;
let mediaTokenInflight = null;

export async function refreshMediaToken() {
  if (!getToken()) { mediaToken = null; mediaTokenExpMs = 0; return null; }
  if (mediaTokenInflight) return mediaTokenInflight;
  mediaTokenInflight = (async () => {
    try {
      const data = await request('POST', '/auth/media-token');
      mediaToken = data.token;
      mediaTokenExpMs = Date.now() + data.expires_in * 1000;
      return mediaToken;
    } catch {
      return mediaToken; // keep any still-valid token on a transient failure
    } finally {
      mediaTokenInflight = null;
    }
  })();
  return mediaTokenInflight;
}

export function getMediaToken() {
  // Kick off a background refresh when missing or within 5 min of expiry; return whatever we hold now
  // (a still-valid token, or null on the very first call before the bootstrap fetch lands).
  if (getToken() && (!mediaToken || Date.now() > mediaTokenExpMs - 5 * 60 * 1000)) {
    refreshMediaToken();
  }
  return mediaToken;
}

export function clearMediaToken() {
  mediaToken = null;
  mediaTokenExpMs = 0;
}

// Who to tell when the server answers 401: this sign-in is over (its lifetime ran out, it was signed out
// from another device, the account was removed). #562.
//
// ⚠️ WHY THIS EXISTS. On a 401 this module clears the token and sets #/login, but the signed-in user lives in
// AuthProvider's state, not here. With the user still set, the router sends #/login straight back to `/`,
// so an open tab (a tablet left on the live view, which is never backgrounded and so never hits the
// reload-after-background rule) sat on a screen where every request failed, with no sign-in prompt, until
// someone reloaded. Any mid-session 401 did this; a shorter SESSION_TTL_DAYS just makes it happen more.
// AuthProvider registers here and drops its user, so the sign-in form appears at once, no reload.
//
// Returns the unsubscribe function, for a useEffect cleanup.
const unauthorizedListeners = new Set();
export function onUnauthorized(callback) {
  unauthorizedListeners.add(callback);
  return () => {
    unauthorizedListeners.delete(callback);
  };
}

// Request timeouts (issue #556). `fetch` has no timeout of its own, so a connection that stalls
// (wifi drop, hung server, a backend route that never replies - #544) used to leave the request
// pending forever: polls stacked up behind it, a per-camera save queue stayed "in flight" for good,
// and every `busy` spinner stayed on until a reload. Every request now carries one.
//
// 30 s: comfortably above any ordinary call here (the slowest routine ones are the notification
// "send a test" calls, which the backend bounds at 10 s) and well above the 15 s status poll, so a
// merely slow network is not mistaken for a dead one. Not measured against real traffic - it is a
// judgement call, which is why a caller can override it (below) rather than it being a constant.
export const DEFAULT_REQUEST_TIMEOUT_MS = 30000;
// For the few calls the backend itself is allowed to run long: the ONVIF/RTSP probes and a camera
// save (which probes each stream in turn, up to ~8-18 s apiece in rtspProbe.js / cameras.js), a
// sleep-night recompute, and photo uploads (a base64 image over a slow link). Cutting these off at
// 30 s would report a failure for work the server is still doing.
export const SLOW_REQUEST_TIMEOUT_MS = 90000;

// `as: 'text'` returns a successful body as the raw string instead of parsing it as JSON, for a file the server
// streams (the ESPHome CSV export). It is an option on THIS function, not a second fetch helper, so the Bearer
// header, the timeout, the late-answer guard and the 401 sign-out are the one copy of that code. An error answer
// is still read as JSON, so a refusal ({ "error": "..." }) reads exactly as it does on every other call.
async function request(method, url, body, { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, as, signal } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  // The timer covers the whole exchange (headers AND body), and it both aborts the fetch (frees the
  // connection for the browser's per-origin pool) and rejects a race - the race is what guarantees
  // the caller is released even if the fetch implementation ignores the signal.
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  let timer;
  const timedOut = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      // Deliberately NOT a server-fault message and carries no `status`: nothing was received, so
      // "the server errored" would be a guess. `timedOut` lets a caller tell it apart if it needs to.
      const err = new Error('The server took too long to respond. Check your connection and try again.');
      err.timedOut = true;
      reject(err);
    }, timeoutMs);
  });
  // A request that settles first leaves `timedOut` pending forever; that is harmless, but a timeout
  // that fires AFTER the real error was already thrown must not become an unhandled rejection.
  timedOut.catch(() => {});

  try {
    return await Promise.race([timedOut, exchange(method, url, body, headers, controller.signal, as)]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

async function exchange(method, url, body, headers, signal, as) {
  const res = await fetch(`/api${url}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });

  // A request the timeout already gave up on must never act on its answer. `request` released the caller
  // with the timeout error, but a fetch implementation that ignores the abort signal (or a response already
  // in flight when it fired) can still resolve here LATER. If that late answer is a 401 it would clear the
  // token and bounce to the login page, even though the user may have logged in again since, so a timed-out
  // request would log someone out. There is no await between this check and the token write below, so one
  // check is enough. The rejection is swallowed: the race has already settled with the timeout error.
  if (signal.aborted) {
    const err = new Error('The request was aborted.');
    err.name = 'AbortError';
    throw err;
  }

  if (res.status === 401) {
    // The token THIS request carried (null for a request that carried none: a wrong password or MFA code on the sign-in form is
    // a 401 too). The listeners get it so the Android app can drop its saved copy of exactly that token and no other: a 401 for a
    // request with no token, or for an old token, must not wipe a newer saved sign-in (review of the one-sign-in plan).
    const rejected = headers.Authorization ? headers.Authorization.slice('Bearer '.length) : null;
    // A refusal of a token that is no longer THE token (the person signed in again, with another token, while this request was out)
    // is about a session that has already been replaced: it must not sign out the newer sign-in (Codex review of the one-sign-in
    // work; before this a request sent with token A could end sign-in B). A request that carried NO token (a wrong password) still
    // takes the path below, exactly as before.
    const replaced = rejected !== null && getToken() !== rejected;
    if (!replaced) {
      setToken(null);
      // A TV goes to its pairing screen, not the password form: a TV has only a remote, and its sign-in is the code
      // (planning/tv-pairing-design.md §8; lib/tvMode.js says how "this is a TV" is known). Only a 401 gets here: a 403
      // (a TV session asked for something it may not have: code TV_SESSION_RESTRICTED) leaves the sign-in alone, because
      // that TV is still signed in and a sign-out would throw it back to pairing every time something refuses it.
      window.location.hash = `#${signedOutPath()}`;
      // After the token is cleared, so a listener sees the signed-out state. Behind the `signal.aborted`
      // check above on purpose: a request that already timed out must not sign anyone out (#562 keeps that).
      // Over a copy, so who is called is fixed when the 401 arrives: a listener registered by another listener
      // during this loop (a re-render subscribing again) waits for the next 401 instead of running now.
      for (const listener of [...unauthorizedListeners]) listener(rejected);
    }
  }

  let data = null;
  const text = await res.text();
  // A file is handed back untouched; trying to parse megabytes of CSV as JSON would only throw it away.
  if (as === 'text' && res.ok) return text;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    // Demo writes are expected exploration, not a frightening permission failure. Keep the backend's
    // exact marker for policy/audit purposes, but turn it into calm, useful copy everywhere forms
    // already display err.message; unrelated 403s must retain their specific explanation.
    // An answer with a code is shown in the app's language when it has a phrase for it (lib/errorText.js); the server's own English is
    // the fallback, so an older server, an unconverted route and English all read exactly as before (translations phase 4, #1282).
    // The demo refusal is still recognised by its English `error` (every server sends it; only a newer one adds its code), and its
    // calm copy is the app language's phrase when there is one, else the English copy below (#1282 phase 4e).
    const demoBlocked = res.status === 403 && data?.error === 'This is a read-only public demo - that action is disabled here.';
    const message = demoBlocked
      ? demoReadOnlyText() || 'This demo is read-only, so changes are disabled. You can still explore the sample data.'
      : serverErrorText(data) || data?.error || `Request failed (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    err.data = data; // lets callers act on structured fields (e.g. needsConfirm)
    throw err;
  }
  return data;
}

export const api = {
  // `opts.timeoutMs` overrides the default for a call known to be slow (see SLOW_REQUEST_TIMEOUT_MS).
  get: (url, opts) => request('GET', url, undefined, opts),
  // A GET whose successful answer is a file, as text (see `as` on request). Slow by default: a long export streams.
  getText: (url, opts) => request('GET', url, undefined, { timeoutMs: SLOW_REQUEST_TIMEOUT_MS, ...opts, as: 'text' }),
  post: (url, body, opts) => request('POST', url, body, opts),
  patch: (url, body, opts) => request('PATCH', url, body, opts),
  put: (url, body, opts) => request('PUT', url, body, opts),
  del: (url, opts) => request('DELETE', url, undefined, opts),
  // Absolute, token-carrying URL for media the browser fetches itself (<img>/<video>,
  // which can't attach an Authorization header). Uses the short-lived MEDIA token (not the session
  // token), so the URL is safe to appear in logs/history. The route must accept it (requireAuthQueryOrHeader).
  url: (path) => {
    const token = getMediaToken();
    if (!token) return `/api${path}`;
    return `/api${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
  },
};
