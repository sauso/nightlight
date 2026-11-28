// "This page is running on a TV": one flag, kept in memory for the life of the page, so the two places that send a
// signed-out visitor to a sign-in screen can send a TV to the pairing screen (/tv/pair) instead of /login
// (planning/tv-pairing-design.md §8: the redirect lives in lib/api.js and in Protected in App.jsx, never in AuthContext).
//
// WHY a flag here and not a read of the shell at the moment of the 401: api.js is a plain module with no React and no
// router, and nativeBridge.isTelevision() is asynchronous with a 1.5 s deadline. By the time a request is refused the
// question has long been answered by whoever mounted first, so it is recorded once and read synchronously.
//
// Who marks it (each one is evidence the page IS a TV, never a guess):
//   * App.jsx Shell: the shell said "television" (isTelevision), or the address carried ?tv=1 (desktop preview of the TV);
//   * the two TV screens themselves (pages/TvMonitor.jsx, pages/TvPair.jsx): a person is looking at one;
//   * lib/AuthContext.jsx: the server says this sign-in is a TV session (`kind: 'tv'`), whatever the shell said.
//
// In memory ONLY, not localStorage or sessionStorage, on purpose: a stored flag would outlive the reason for it (a desktop
// tab opened once with ?tv=1 would send that browser's signed-out visitors to a pairing screen for as long as the tab
// lived, with no way for the person to see why). Every route into a 401 on a TV passes through one of the marks above in
// the same page load, so nothing needs to survive a reload.
let tv = false;

export function markTvMode() {
  tv = true;
}

export function isTvMode() {
  return tv;
}

// Tests only: the flag is module state, so one test's TV would be the next test's.
export function resetTvModeForTests() {
  tv = false;
}

// Where a signed-out visitor goes, as a router path (Protected) and as a hash (api.js on a 401).
export function signedOutPath() {
  return tv ? '/tv/pair' : '/login';
}
