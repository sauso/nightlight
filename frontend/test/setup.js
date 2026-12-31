import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Opt-in "as if it were later" run (issue #570): `NIGHTLIGHT_CLOCK_SHIFT_DAYS=365 npm test` moves
// `new Date()` / `Date.now()` a year ahead (or to an ISO instant), and NIGHTLIGHT_CLOCK_TZ changes the
// zone, to find fixtures with a shelf life BEFORE the calendar does. Dynamic and conditional on purpose:
// the ordinary run, and the coverage gate, must not load it. Everything about what moves and what does
// not is in scripts/clock-shift.mjs.
if (process.env.NIGHTLIGHT_CLOCK_SHIFT_DAYS) await import('../../scripts/clock-shift.mjs');

// Opt-in "slow server" run (issue #570): `NIGHTLIGHT_TEST_LATENCY_MS=10 npm test` makes every
// `vi.spyOn(api, 'get').mockResolvedValue(x)` settle after a real 10 ms instead of in a microtask.
//
// WHY. A mocked request that settles instantly hides a whole family of tests that are RACES: they find a
// control, then read it or click it before the data it depends on has arrived. A form renders empty and
// disabled, `findByLabelText` resolves at once, `.value` is read straight away — and it passes only
// because the mock beat the assertion. On a loaded CI runner it does not always (settingsSecrets "loads
// the stored broker details" went red that way). Measured 2026-10-09: with 10 ms, eleven tests failed;
// they are fixed (the wait is now for the VALUE, or for the button to ENABLE — see `enabledButton` in
// helpers/render.jsx) and this keeps the next one from growing back unnoticed.
// Only `mockResolvedValue` on a spy is delayed: promises made some other way, fake-timer tests and
// rejections are untouched, so a failure here is a test that depends on timing it did not state.
// #736: 'reloads when the parent bumps the refresh nonce' failed in this mode more than once (a 1000 ms waitFor,
// then a missing third row). It now answers by URL and by how many times the list was requested, so it no longer
// depends on request order or latency; the wrapper does not delay that mock on purpose, because the test must not
// care. (A first rewrite that kept queued mockResolvedValueOnce values still failed here in CI on 2026-10-19.)
const LATENCY_MS = Number(process.env.NIGHTLIGHT_TEST_LATENCY_MS) || 0;
// #1209: the delayed requests still in flight. A test that clicks Save and ends as soon as the request was MADE
// leaves the page's continuation (refresh, navigate, setBusy(false) in ChildSettings.save) to run after the test,
// and on a slow runner after Vitest has torn jsdom down: React then reads `window` and throws outside any test.
// Vitest counts that as an unhandled error and fails the whole weekly run although all 3307 tests passed
// (runs 45259810790 and 45267609658). The ordinary run settles requests in a microtask, so nothing outlives a test
// there; this mode is what makes a request outlive it, so this mode is what waits for it (afterEach below).
const inFlight = new Set();
if (LATENCY_MS > 0) {
  const realSpyOn = vi.spyOn.bind(vi);
  vi.spyOn = (obj, method, ...rest) => {
    const spy = realSpyOn(obj, method, ...rest);
    if (spy && typeof spy.mockResolvedValue === 'function') {
      spy.mockResolvedValue = (value) =>
        spy.mockImplementation(() => {
          const p = new Promise((resolve) => setTimeout(() => resolve(value), LATENCY_MS));
          // Only a request made under REAL timers can be waited for. One made under fake timers answers only when
          // the test advances the clock, and a test that then calls useRealTimers() (childListCard does, in its own
          // afterEach, which runs before ours) would leave us waiting for a timer that no longer exists: the first
          // version of this fix hung that test's afterEach for 10 s (run 45362711247).
          if (!vi.isFakeTimers()) inFlight.add(p);
          return p;
        });
    }
    return spy;
  };
}

// Waits until the requests a test left in flight have answered AND the code that was waiting on them has run, which
// may start the next request (save -> refresh): so rounds, each ending on a macrotask, until nothing is left.
// Skipped while fake timers are installed, and bounded by a wall-clock cap on the REAL setTimeout (captured here,
// before any test can fake it), so a wait that cannot finish costs at most a second instead of failing the hook.
// The set is cleared at the end so nothing carries into the next test.
const realSetTimeout = setTimeout;
async function settleInFlight() {
  if (inFlight.size === 0) return;
  if (!vi.isFakeTimers()) {
    const wait = (async () => {
      for (let round = 0; round < 10 && inFlight.size > 0; round++) {
        const pending = [...inFlight];
        await Promise.all(pending);
        pending.forEach((p) => inFlight.delete(p));
        await new Promise((resolve) => realSetTimeout(resolve, 0));
      }
    })();
    await Promise.race([wait, new Promise((resolve) => realSetTimeout(resolve, 1000))]);
  }
  inFlight.clear();
}

// jsdom has no layout engine and no media stack, so a few browser APIs the app legitimately uses
// simply do not exist. Stub the ones whose absence would throw during a render — never the ones whose
// BEHAVIOUR is under test.

// ⚠️ THIS ONE MUST BE AT MODULE SCOPE, NOT IN beforeEach.
// `src/lib/theme.js` calls window.matchMedia at IMPORT time (module top level), and a test file's
// imports are resolved before any hook runs — so a stub installed in beforeEach arrives too late and
// the import throws "window.matchMedia is not a function" before a single test starts. Anything the
// app touches while modules are being evaluated has to be stubbed here.
// It is a plain function rather than a vi.fn(), so afterEach's restoreAllMocks leaves it alone and it
// survives for the whole run.
// ⚠️ ASSIGNED ALWAYS, not only when missing: jsdom 31.3 added its own matchMedia, which reports a LIGHT system theme.
// The suite was written against "no preference matches" (the app starts dark), and a fallback silently stopped applying.
window.matchMedia = ((query) => ({
  matches: false, media: query, onchange: null,
  addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  addListener: () => {}, removeListener: () => {},
}));

// ⚠️⚠️ PIN THE LOCALE, for the same reason vite.config.js pins the timezone: otherwise the suite
// gives a different verdict on a different machine. The app formats dates and times with an EMPTY
// locale list (`toLocaleDateString([], …)`, `new Intl.DateTimeFormat([], …)`), which means "whatever
// the runtime default is" — and that comes from the OS through ICU. vitest's `env` cannot set it:
// Node reads LANG/LC_ALL for ICU on Linux but not on Windows, so there is no environment variable
// that works in both places. Patching the two entry points is the only thing that does.
//
// ★ THIS WAS NOT THEORETICAL. Ten tests passed locally and failed in CI on exactly this: a fixture
// asserted "Play Tue, 1 Sept timelapse" (en-AU), CI renders "Tue, Sep 1" (en-US), and even the
// "locale-tolerant" regex written to survive it — `/Play .*1.*Sep.*/` — still assumed day-BEFORE-month
// and failed too. Tolerant matchers are a losing game; determinism is the fix.
//
// en-AU is chosen because it is what the deployed install uses, so pinning changes nothing about what
// the existing suite was written against. ⚠️ It does mean the suite can no longer NOTICE a hardcoded
// locale — so prefer asserting values over formatted strings where a test has the choice.
const PINNED_LOCALE = 'en-AU';
const noLocale = (l) => l === undefined || (Array.isArray(l) && l.length === 0);

// `Date.prototype.toLocale*String` does NOT route through Intl.DateTimeFormat in V8 — it has its own
// path — so both have to be patched or half the app keeps using the OS locale.
for (const method of ['toLocaleDateString', 'toLocaleTimeString', 'toLocaleString']) {
  const real = Date.prototype[method];
  Date.prototype[method] = function pinned(locales, options) {
    return real.call(this, noLocale(locales) ? PINNED_LOCALE : locales, options);
  };
}

const RealDateTimeFormat = Intl.DateTimeFormat;
function PinnedDateTimeFormat(locales, options) {
  // Callable with or without `new` — the spec allows both, and the app uses `new`.
  return new RealDateTimeFormat(noLocale(locales) ? PINNED_LOCALE : locales, options);
}
PinnedDateTimeFormat.prototype = RealDateTimeFormat.prototype;
PinnedDateTimeFormat.supportedLocalesOf = RealDateTimeFormat.supportedLocalesOf.bind(RealDateTimeFormat);
Intl.DateTimeFormat = PinnedDateTimeFormat;

beforeEach(() => {
  // These are re-applied per test because afterEach's restoreAllMocks strips vi.fn() implementations.
  window.HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
  window.HTMLMediaElement.prototype.pause = vi.fn();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  if (!window.ResizeObserver) {
    window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  }
});

afterEach(async () => {
  // Before cleanup(): the page is still mounted while its save finishes, as it would be for a person.
  await settleInFlight();
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  // Form drafts (#377) live here; one test's half-typed form must never be restored in the next.
  sessionStorage.clear();
});
