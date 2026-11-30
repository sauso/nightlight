import { useLayoutEffect, useSyncExternalStore } from 'react';
import { signInStaysOnPairPage } from './pairLink.js';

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

// OBSERVABLE, because the answer can arrive AFTER a screen has drawn. A TV that starts with an expired sign-in has /auth/me refused
// (a 401) before the shell's isTelevision() answer is back, so api.js sends it to /login while the flag is still false; the flag
// turns true a moment later and that page must then move on to the pairing screen by itself, or a password typed on it would make an
// ORDINARY session (the whole point of keeping the password form off /login, design §6.3). Code review of PR #1243.
const listeners = new Set();

export function markTvMode() {
  if (tv) return;
  tv = true;
  for (const listener of [...listeners]) listener();
}

export function isTvMode() {
  return tv;
}

// For useSyncExternalStore: returns the unsubscribe function.
export function subscribeTvMode(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// React hook: re-renders its component when the flag turns on.
export function useTvMode() {
  return useSyncExternalStore(subscribeTvMode, isTvMode, () => false);
}

// The TV screens are ALWAYS drawn in the night palette, whatever this device's theme says (#1237, owner: "needs more branding").
// WHY: a TV has no theme toggle and a remote cannot reach one; a TV whose device theme is light (not checked what a real
// TV's WebView reports) would put a lavender-white screen in a dark nursery, which is the opposite of calm. WHY by the attribute and not by
// redefining the colour tokens on .tv-screen: the tokens live only in the two theme blocks of index.css and a test
// (paletteTokens.test.jsx) fails on any other place that declares them, so the one source of the night colours stays one.
// It is set before the first paint (layout effect: no light flash) and the previous value is put back when the screen unmounts,
// so nothing else in the app is affected. NOT handled: the OS flipping light/dark while a TV screen is open (lib/theme.js would
// re-stamp the attribute); a TV screen is left on for hours but its system theme does not change under it in practice.
export function useNightLook() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const before = root.getAttribute('data-theme');
    root.setAttribute('data-theme', 'dark');
    return () => {
      if (before === null) root.removeAttribute('data-theme');
      else root.setAttribute('data-theme', before);
    };
  }, []);
}

// Tests only: the flag is module state, so one test's TV would be the next test's.
export function resetTvModeForTests() {
  tv = false; // silent on purpose: whatever is still mounted is about to be unmounted by the test's cleanup
}

// Where a signed-out visitor goes, as a router path (Protected) and as a hash (api.js on a 401).
// A TV first, always (its only sign-in is the pairing screen, design §6.3). Then the approval page (#1237 link, owner
// 2026-11-29): a signed-out visitor whose address is /pair STAYS there, because that page has its own sign-in form and
// holds the TV's code; /login would lose both (lib/pairLink.js signInStaysOnPairPage says why).
export function signedOutPath() {
  if (tv) return '/tv/pair';
  return signInStaysOnPairPage() ? '/pair' : '/login';
}
