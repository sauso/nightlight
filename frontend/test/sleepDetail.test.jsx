// The sleep detail screen itself — the date navigator and the states its body can be in.
//
// (`sleepDetailHelpers.test.jsx` covers the exported pure helpers. This file is the component around
// them: which night it asks for, how it moves between nights, and what it says when there isn't one.)
//
// ★ WHY. Two classes of failure, both silent:
//
//  1. **Every date on this screen is a LOCAL calendar date in the APP's timezone**, not the browser's
//     and not UTC. "Last night" is a different day either side of midnight, and this repo has already
//     shipped a review window anchored on a literal `04:00Z` — midday only in Melbourne, and on a
//     default install (`timezone` defaults to `'UTC'`) it hid every morning transition. A screen that
//     asked for the wrong night would render a perfectly convincing "No sleep data for this night".
//     These tests set the app timezone AWAY from the suite's own clock so the two cannot agree by
//     accident.
//  2. **Only the latest night can still be changing**, so only it is polled. Polling an old night
//     would be pointless traffic; NOT polling the live one leaves "tonight · so far" frozen at
//     whatever it was when the screen opened, which reads as sleep tracking having stopped.
//
// The five empty states are each a different message on purpose — "tracking is off", "no data",
// "no sleep detected" and "nobody in the bed" mean quite different things, and collapsing them would
// send someone to check the wrong thing.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within, fireEvent, act, render } from '@testing-library/react';
import { Routes, Route, Link } from 'react-router-dom';
import { renderAsAdmin, renderAsCaregiver, renderAs, forEachRole } from './helpers/render.jsx';
import { nameStartsWithPrinted, accessibleName } from './helpers/accessibleName.js';
import SleepDetail, { addDays, framesForVisit, VisitItem } from '../src/pages/SleepDetail.jsx';
import NightReview from '../src/pages/NightReview.jsx';
import { api } from '../src/lib/api.js';
import { timelineDrawingSegments } from '../src/lib/timelineDrawing.js';

// A passthrough spy, so one test can see whether a hover redoes the drawing merge. The real function still runs everywhere.
vi.mock('../src/lib/timelineDrawing.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, timelineDrawingSegments: vi.fn(real.timelineDrawingSegments) };
});

const KID = { id: 'kid-1', name: 'Child B' };

// A complete night, as the detail endpoint returns it. Times are naive UTC, exactly as SQLite stores
// them. 2026-08-30 09:30Z is 19:30 on the 30th in Melbourne — deliberately an evening that is a
// DIFFERENT calendar day in some zones, so a screen formatting in the wrong one is visible.
const NIGHT = {
  night_date: '2026-08-30',
  status: 'ok',
  in_progress: false,
  onset_at: '2026-08-30 09:30:00',
  wake_at: '2026-08-30 20:15:00',
  window_start: '2026-08-30 09:00:00',
  window_end: '2026-08-30 21:00:00',
  total_sleep_minutes: 645,
  coverage_minutes: 720,
  wakes: [],
  visits: [],
  alerts: [],
  wakeClips: [],
};

// What the seven-night strip reads (GET /children/:id/sleep?nights=7: stored nights, NEWEST first, each with its `score`).
// Seven nights ending at NIGHT's date, 2026-08-30. Scores are all different so a button cannot be mistaken for another; the
// 08-27 row has no score (the server's { score: null, reason } shape), 08-28 is an early estimate, and 08-24 is below the
// lowest band (band: null), so every bar class is exercised.
const strip = (n, i) => ({ night_date: n, score: { score: 70 + i, band: 'good', early_estimate: false } });
const STRIP_ROWS = [
  strip('2026-08-30', 6), strip('2026-08-29', 5),
  { night_date: '2026-08-28', score: { score: 58, band: null, early_estimate: true } },
  { night_date: '2026-08-27', score: { score: null, reason: 'low_coverage' } },
  strip('2026-08-26', 2), strip('2026-08-25', 1),
  { night_date: '2026-08-24', score: { score: 41, band: null, early_estimate: false } },
];

// Route the GETs this screen makes. A single mockResolvedValue would let a test pass while the
// component asked for the wrong night entirely — which is the bug class this file is about.
function mockSleep({ live = { scope: 'last', night: { night_date: '2026-08-30' } }, night = NIGHT, insights = null, nights = { nights: STRIP_ROWS } } = {}) {
  const get = vi.fn((path) => {
    if (path.includes('/sleep/live')) return Promise.resolve(live);
    if (path.includes('/sleep/insights')) return Promise.resolve(insights);
    if (path.includes('/sleep?nights=')) return typeof nights === 'function' ? nights(path) : Promise.resolve(nights);
    if (path.includes('/sleep/')) return Promise.resolve(typeof night === 'function' ? night(path) : night);
    return Promise.resolve(null);
  });
  vi.spyOn(api, 'get').mockImplementation(get);
  return get;
}

// tz is the APP timezone, which is NOT the suite's clock (Pacific/Auckland) — see the header.
const mount = (tz = 'Australia/Melbourne') =>
  renderAsAdmin(
    <Routes><Route path="/children/:id/sleep" element={<SleepDetail />} /></Routes>,
    { kids: [KID], settings: { timezone: tz }, route: '/children/kid-1/sleep' }
  );

// The path of the last detail request, which is where the requested night date shows up. Since #361 PR 4a every
// one ends `&context=auto` (the page's default settings view; the block "#361 PR 4a" below tests the view itself).
const lastNightPath = (get) =>
  get.mock.calls.map((c) => c[0]).filter((p) => p.includes('/sleep/') && !p.includes('live') && !p.includes('insights')).at(-1);

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

test('#355 unavailable wake figures show a dash while measured zero stays zero', async () => {
  // The dash is the page's own empty value (fmtDurAbbr's), not a hyphen (#355 review, Opus L6).
  mockSleep({ night: { ...NIGHT, asleep_minutes: 590, awake_minutes: null,
    wake_count: null, longest_stretch_minutes: null } });
  const view = mount();
  expect((await screen.findByText('Wake-ups')).closest('.sleep-stat')).toHaveTextContent('—');
  expect(screen.getByText('Longest stretch').closest('.sleep-stat')).toHaveTextContent('—');
  view.unmount();
  vi.restoreAllMocks();
  mockSleep({ night: { ...NIGHT, asleep_minutes: 590, awake_minutes: 0,
    wake_count: 0, longest_stretch_minutes: 0 } });
  mount();
  expect((await screen.findByText('Wake-ups')).closest('.sleep-stat')).toHaveTextContent('0');
  expect(screen.getByText('Longest stretch').closest('.sleep-stat')).toHaveTextContent('0m');
});

// UI refresh PR E: "Recompute this night" and the settings switch live in the page's "⋯" menu, not in the night card. These
// open the menu the way a person does (press the button, then the item) and look for an item even while the menu is closed
// (a closed menu is hidden, so a plain query would call a present-but-closed item "absent").
const MENU_BUTTON = { name: /more options for this night/i };
async function menuItem(user, name) {
  const btn = await screen.findByRole('button', MENU_BUTTON);
  if (btn.getAttribute('aria-expanded') !== 'true') await user.click(btn);
  return screen.findByRole('menuitem', { name });
}
const queryRecompute = () => screen.queryByRole('menuitem', { name: /recompute this night/i, hidden: true });

describe('which night it opens on', () => {
  // ⚠️ THE CLOCK IS PINNED FOR THIS WHOLE GROUP (#534, 2026-10-02: CI had been red on every PR since
  // 2026-10-01). The newest night the screen allows is the later of the live night and YESTERDAY by the
  // real clock, so a fixture that names a fixed "future" date stops being in the future the day the real
  // date reaches it. `never past the newest browsable night` asked for 2026-09-30 against a live night of
  // 2026-08-30 and began returning 09-30 once yesterday WAS 09-30. Nothing in the app was wrong; the
  // fixture had a shelf life. The `moving between nights` group below was fixed the same way on 2026-09-29.
  //
  // Same instant as that group, for the same reason (NIGHT's times assume Melbourne's +10, which changes
  // in October, so a derived date would exercise a different offset by season): 02:00Z on the 31st is noon
  // there, so yesterday is 2026-08-30 and the newest browsable night is exactly the live night. Only `Date`
  // is faked, so waitFor keeps working; the afterEach at the top of the file restores it.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-31T02:00:00Z'));
  });

  test('the night the server calls live', async () => {
    const get = mockSleep({ live: { scope: 'tonight', night: { night_date: '2026-08-30' } } });
    mount();
    await waitFor(() => expect(lastNightPath(get)).toBe('/children/kid-1/sleep/2026-08-30?detail=1&context=auto'));
  });

  // ★ `?date=` — how saving a review returns you to the night you just corrected.
  //
  // Without it the screen always opened on the LIVE night, so correcting a backlog of older nights
  // meant re-picking the date after every save. These three tests pin the whole contract, because the
  // dangerous half is the clamp: a screen that honoured any date in the URL would happily load a night
  // past the one the picker allows, or a malformed one, and render a convincing "no sleep data".
  const mountAt = (route, tz = 'Australia/Melbourne') =>
    renderAsAdmin(
      <Routes><Route path="/children/:id/sleep" element={<SleepDetail />} /></Routes>,
      { kids: [KID], settings: { timezone: tz }, route }
    );

  test('★ a date in the query string wins over the live night', async () => {
    const get = mockSleep({ live: { scope: 'tonight', night: { night_date: '2026-08-30' } } });
    mountAt('/children/kid-1/sleep?date=2026-08-24');
    await waitFor(() => expect(lastNightPath(get)).toBe('/children/kid-1/sleep/2026-08-24?detail=1&context=auto'));
  });

  // ⚠️⚠️ THE SHAPE HERE IS THE ROUTE'S, NOT A CONVENIENT ONE. `GET /children/:id/review/:date`
  // returns `{ computed, review, transitions }` — the saved times live under `review`.
  //
  // ★ This is not a detail, it is the bug this fixture exists to prevent recurring: the first version
  // of the receipt read the times from the ROOT of the response, and the first version of this test
  // mocked that same wrong shape. Both agreed, both were green, and the receipt never appeared in the
  // real app. Only e2e — which talks to an actual server — could tell them apart. A mock is only
  // evidence to the extent it matches what the server really sends.
  const REVIEW_RESPONSE = {
    child_id: 'kid-1',
    night_date: '2026-08-24',
    computed: { status: 'ok', onset_at: '2026-08-24 09:28:00', wake_at: '2026-08-24 20:14:00' },
    review: { true_onset_at: '2026-08-24 09:30:00', true_wake_at: '2026-08-24 20:15:00' },
    transitions: [],
  };

  // ★★ THE RECEIPT MUST FOLLOW THE SAVE. e2e caught the absence of this when the first attempt at the
  // `?date=` navigation shipped: the confirmation "Thanks — that's recorded" lives on the CHILD page,
  // and routing here instead dropped it. A save that shows nothing is indistinguishable from one that
  // failed — the report that caused the receipt to exist at all. Unit tests could not see it, because
  // each screen passed its own tests; only crossing the seam exposed it.
  test('★★ arriving from a save shows the receipt for that night', async () => {
    const get = vi.fn((path) => {
      if (path.includes('/sleep/live')) return Promise.resolve({ scope: 'tonight', night: { night_date: '2026-08-30' } });
      if (path.includes('/sleep/insights')) return Promise.resolve(null);
      if (path.includes('/review/')) return Promise.resolve(REVIEW_RESPONSE);
      if (path.includes('/sleep/')) return Promise.resolve(NIGHT);
      return Promise.resolve(null);
    });
    vi.spyOn(api, 'get').mockImplementation(get);
    mountAt('/children/kid-1/sleep?date=2026-08-24&saved=1');

    await waitFor(() => expect(screen.getByText('Thanks — that’s recorded')).toBeVisible());
    // The receipt must be for the night just corrected, so it reads back the times that were saved.
    await waitFor(() => expect(get.mock.calls.map((c) => c[0])).toContain('/children/kid-1/review/2026-08-24'));
  });

  test('★★ and without the saved flag there is no receipt', async () => {
    // Browsing to an old night must not claim you just recorded something. Asserting the absence
    // matters as much as the presence: a receipt that shows on every visit is a lie, not a courtesy.
    const get = vi.fn((path) => {
      if (path.includes('/sleep/live')) return Promise.resolve({ scope: 'tonight', night: { night_date: '2026-08-30' } });
      if (path.includes('/review/')) return Promise.resolve(REVIEW_RESPONSE);
      if (path.includes('/sleep/insights')) return Promise.resolve(null);
      if (path.includes('/sleep/')) return Promise.resolve(NIGHT);
      return Promise.resolve(null);
    });
    vi.spyOn(api, 'get').mockImplementation(get);
    mountAt('/children/kid-1/sleep?date=2026-08-24');

    // Wait for the night itself to have been requested, so the absence below is a real absence rather
    // than a screen that simply has not finished loading yet.
    await waitFor(() => expect(lastNightPath(get)).toBe('/children/kid-1/sleep/2026-08-24?detail=1&context=auto'));
    expect(screen.queryByText('Thanks — that’s recorded')).toBeNull();
    expect(get.mock.calls.map((c) => c[0]).some((p) => p.includes('/review/'))).toBe(false);
  });

  // ★ THE R4 REGRESSION TEST. A flag-only save has NEITHER `true_onset_at` NOR `true_wake_at` — that is
  // the whole point of the flag, it carries no times — so the original gate
  // `r?.review?.true_onset_at || r?.review?.true_wake_at` is false here and the receipt shows nothing,
  // which reads exactly like a failed save (the class of bug the receipt exists to prevent in the first
  // place). Gating on `nobody_in_bed` too is what this test pins.
  test('★ arriving from a FLAG-ONLY save still shows the receipt (R4) — a flag carries no times', async () => {
    const get = vi.fn((path) => {
      if (path.includes('/sleep/live')) return Promise.resolve({ scope: 'tonight', night: { night_date: '2026-08-30' } });
      if (path.includes('/sleep/insights')) return Promise.resolve(null);
      if (path.includes('/review/')) {
        return Promise.resolve({
          child_id: 'kid-1',
          night_date: '2026-08-24',
          computed: { status: 'ok', onset_at: '2026-08-24 09:28:00', wake_at: '2026-08-24 20:14:00' },
          review: { true_onset_at: null, true_wake_at: null, nobody_in_bed: 1 },
          transitions: [],
        });
      }
      if (path.includes('/sleep/')) return Promise.resolve({ ...NIGHT, night_date: '2026-08-24', status: 'empty', corrected: true, nobody_in_bed: true });
      return Promise.resolve(null);
    });
    vi.spyOn(api, 'get').mockImplementation(get);
    mountAt('/children/kid-1/sleep?date=2026-08-24&saved=1');

    expect(await screen.findByText('Thanks — that’s recorded')).toBeVisible();
    expect(screen.getByText('You said no one was in the bed. Tap to change it.')).toBeInTheDocument();
  });

  // ★ Plan review R1 (2026-09-30). An in-bed-only save has neither true_onset_at nor true_wake_at, so the
  // old gate showed no receipt at all, and a receipt that read the missing times would have said "— to —".
  // It reads back the put-down they gave. Since the one-question review (2026-10-27) the receipt says ONLY
  // what the person answered, so the detector's asleep and wake times in the same response are planted here
  // as the markers that must NOT appear.
  test('★ arriving from an IN-BED-ONLY save shows "in bed …" and nothing the person did not say', async () => {
    const get = vi.fn((path) => {
      if (path.includes('/sleep/live')) return Promise.resolve({ scope: 'tonight', night: { night_date: '2026-08-30' } });
      if (path.includes('/sleep/insights')) return Promise.resolve(null);
      if (path.includes('/review/')) {
        return Promise.resolve({
          ...REVIEW_RESPONSE,
          review: { true_onset_at: null, true_wake_at: null, true_in_bed_at: '2026-08-24 08:49:00', nobody_in_bed: 0 },
        });
      }
      if (path.includes('/sleep/')) return Promise.resolve(NIGHT);
      return Promise.resolve(null);
    });
    vi.spyOn(api, 'get').mockImplementation(get);
    mountAt('/children/kid-1/sleep?date=2026-08-24&saved=1');

    expect(await screen.findByText('Thanks — that’s recorded')).toBeVisible();
    // 08:49Z is 6:49 pm in Melbourne (the locale is pinned to en-AU in test/setup.js, so this exact string is
    // deterministic). The detector's 09:28Z / 20:14Z (7:28 pm, 6:14 am) are in the response and not said.
    expect(screen.getByText('You said in bed 6:49 pm AEST. Tap to change it.')).toBeInTheDocument();
    expect(screen.queryByText(/7:28 pm|6:14 am/)).not.toBeInTheDocument();
  });

  // ★ A RECEIPT MUST NOT OUTLIVE THE CORRECTION IT QUOTES. Arriving from a save and pressing "Recompute this
  // night" is the natural way to meet the locked dialog, and "Remove my correction" there deletes the very
  // times the receipt reads back. Without `onCorrectionRemoved` the "Thanks — that's recorded" card stayed
  // up, saying the removed times had been recorded. Crosses the seam the unit tests cannot: the callback is
  // wired in SleepDetail, not in RecomputeNight.
  test('★ removing the correction from the locked Recompute dialog drops the "that\'s recorded" receipt', async () => {
    const corrected = { ...NIGHT, night_date: '2026-08-24', corrected: true };
    const get = vi.fn((path) => {
      if (path.includes('/sleep/live')) return Promise.resolve({ scope: 'tonight', night: { night_date: '2026-08-30' } });
      if (path.includes('/sleep/insights')) return Promise.resolve(null);
      if (path.includes('/review/')) return Promise.resolve(REVIEW_RESPONSE);
      if (path.includes('stored=1')) return Promise.resolve({ night: { ...NIGHT, night_date: '2026-08-24' }, locked: true });
      if (path.includes('/sleep/')) return Promise.resolve(corrected);
      return Promise.resolve(null);
    });
    vi.spyOn(api, 'get').mockImplementation(get);
    const put = vi.spyOn(api, 'put').mockResolvedValue({ review: {} });
    const { user } = mountAt('/children/kid-1/sleep?date=2026-08-24&saved=1');

    expect(await screen.findByText('Thanks — that’s recorded')).toBeVisible();
    await user.click(await menuItem(user, /recompute this night/i));
    await user.click(await screen.findByRole('button', { name: /^remove my correction$/i }));
    await user.click(await screen.findByRole('button', { name: /^remove my correction$/i }));

    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText('Thanks — that’s recorded')).toBeNull());
  });

  // ★ A SLOW RECEIPT FETCH MUST NOT BRING BACK A RECEIPT THAT WAS JUST REMOVED (#679, from the #678 review).
  // The page reads the review for the receipt on arrival; if that GET is still in flight when the person
  // opens Recompute and removes the correction, `onCorrectionRemoved` clears the receipt and the OLDER
  // response then lands and sets it again, quoting times that no longer exist. The effect's own `alive`
  // guard cannot see this: it only flips on cleanup (a date or id change), not on a removal.
  //
  // The receipt fetch is held by hand (the FIRST `/review/` GET; the dialog's own read before its PUT is
  // the second and answers at once), so the order is exactly the bad one: removal first, stale answer
  // after. The answer carries the removed times, as a real one would.
  test('★ a receipt fetch still in flight when the correction is removed does not bring the receipt back', async () => {
    const corrected = { ...NIGHT, night_date: '2026-08-24', corrected: true };
    let reviewReads = 0;
    let releaseReceipt;
    let removed = false;
    const get = vi.fn((path) => {
      if (path.includes('/sleep/live')) return Promise.resolve({ scope: 'tonight', night: { night_date: '2026-08-30' } });
      if (path.includes('/sleep/insights')) return Promise.resolve(null);
      if (path.includes('/review/')) {
        reviewReads += 1;
        if (reviewReads === 1) return new Promise((resolve) => { releaseReceipt = () => resolve(REVIEW_RESPONSE); });
        return Promise.resolve(REVIEW_RESPONSE);
      }
      if (path.includes('stored=1')) return Promise.resolve({ night: { ...NIGHT, night_date: '2026-08-24' }, locked: !removed });
      if (path.includes('/sleep/')) return Promise.resolve(corrected);
      return Promise.resolve(null);
    });
    vi.spyOn(api, 'get').mockImplementation(get);
    const put = vi.spyOn(api, 'put').mockImplementation(() => { removed = true; return Promise.resolve({ review: {} }); });
    const { user } = mountAt('/children/kid-1/sleep?date=2026-08-24&saved=1');

    await user.click(await menuItem(user, /recompute this night/i));
    // The receipt's GET is the one still pending: no receipt yet, and it has been asked for exactly once.
    expect(reviewReads).toBe(1);
    expect(screen.queryByText('Thanks — that’s recorded')).toBeNull();
    await user.click(await screen.findByRole('button', { name: /^remove my correction$/i }));
    await user.click(await screen.findByRole('button', { name: /^remove my correction$/i }));
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    // The dialog has finished (the locked notice goes once its refresh has read the unlocked row).
    await waitFor(() => expect(screen.queryByText(/This night is locked because you corrected it/)).toBeNull());

    // NOW the older read answers. It must be ignored.
    await act(async () => { releaseReceipt(); });
    expect(screen.queryByText('Thanks — that’s recorded')).toBeNull();
  });

  test('★ but never past the newest browsable night', async () => {
    // With the clock pinned (above) the newest night is 2026-08-30, so 08-31 is exactly ONE day past it:
    // the picker could not reach it, and a URL must not either. One day, not a month, so a clamp widened
    // by a day fails here. (#534 — the old fixture asked for 2026-09-30 and went stale with the real clock.)
    const get = mockSleep({ live: { scope: 'tonight', night: { night_date: '2026-08-30' } } });
    mountAt('/children/kid-1/sleep?date=2026-08-31');
    await waitFor(() => expect(lastNightPath(get)).toBe('/children/kid-1/sleep/2026-08-30?detail=1&context=auto'));
  });

  // The other side of the same boundary: the newest night itself IS allowed. Without it, a clamp that
  // became `<` instead of `<=` would pass the test above. The live night is set a day EARLIER than the
  // newest browsable night so the answer cannot be the live-night fallback by coincidence.
  test('★ and the newest browsable night itself is honoured', async () => {
    const get = mockSleep({ live: { scope: 'tonight', night: { night_date: '2026-08-29' } } });
    mountAt('/children/kid-1/sleep?date=2026-08-30');
    await waitFor(() => expect(lastNightPath(get)).toBe('/children/kid-1/sleep/2026-08-30?detail=1&context=auto'));
  });

  test('★ and a malformed date falls back rather than requesting it', async () => {
    const get = mockSleep({ live: { scope: 'tonight', night: { night_date: '2026-08-30' } } });
    mountAt('/children/kid-1/sleep?date=yesterday');
    await waitFor(() => expect(lastNightPath(get)).toBe('/children/kid-1/sleep/2026-08-30?detail=1&context=auto'));
    // Asserting the fallback alone would pass if the component simply ignored the param on a later
    // render; this pins that the bad value was never requested at all.
    expect(get.mock.calls.map((c) => c[0]).some((p) => p.includes('yesterday'))).toBe(false);
  });

  test('★★ and when the server cannot say, YESTERDAY in the app timezone', async () => {
    // The fallback is `todayLocal - 1`, and `todayLocal` is computed with Intl in `settings.timezone`.
    // Under the suite's Pacific/Auckland clock those are different dates for part of every day, so a
    // fallback computed from the browser instead would ask for the wrong night — and get back a
    // convincing "No sleep data for this night".
    // ⚠️ Etc/GMT+12 (UTC−12), not Melbourne. The suite's own clock is Pacific/Auckland (UTC+12), and
    // Melbourne shares Auckland's calendar date for 22 hours of every day — so a mutant computing
    // "today" in the BROWSER's zone agrees with the app's almost always, and survived. Etc/GMT+12 is
    // a full 24 hours behind Auckland, so its local date is never the same one: the mutant now has
    // nowhere to hide, whatever time of day the suite runs.
    const tz = 'Etc/GMT+12';
    vi.spyOn(api, 'get').mockImplementation((path) => {
      if (path.includes('/sleep/live')) return Promise.reject(new Error('no live night'));
      return Promise.resolve(NIGHT);
    });
    mount(tz);

    const todayThere = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const expected = new Date(`${todayThere}T00:00:00Z`);
    expected.setUTCDate(expected.getUTCDate() - 1);
    const wanted = expected.toISOString().slice(0, 10);

    await waitFor(() => expect(api.get).toHaveBeenCalledWith(`/children/kid-1/sleep/${wanted}?detail=1&context=auto`));
  });

  test('a live night ahead of yesterday raises the browsable maximum', async () => {
    // The picker's max is normally yesterday, but when a window is open right now the night in
    // progress is browsable too — otherwise the screen would open on a night it refused to show.
    const tz = 'Australia/Melbourne';
    const todayThere = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    mockSleep({ live: { scope: 'tonight', night: { night_date: todayThere } }, night: { ...NIGHT, in_progress: true } });
    mount(tz);

    const picker = await screen.findByLabelText('Pick a night');
    expect(picker.getAttribute('max')).toBe(todayThere);
  });
});

describe('timeline legend and night-event tabs', () => {
  const wake = { start_at: '2026-08-30 10:00:00', end_at: '2026-08-30 10:10:00', minutes: 10 };
  const visit = { type: 'visitor', start_at: '2026-08-30 12:00:00', end_at: '2026-08-30 12:05:00', minutes: 5 };
  const seg = (state, from_at, to_at, minutes) => ({ state, from_at, to_at, minutes });

  test('the title and legend describe only states and markers actually on the bar', async () => {
    mockSleep({ night: { ...NIGHT, segments: [seg('asleep', '2026-08-30 09:00:00', '2026-08-30 09:01:00', 1)],
      transitions: [{ type: 'into_bed', at: '2026-08-30 09:00:00' }] } });
    const { container } = mount();
    expect(await screen.findByText('Timeline', { exact: true })).toBeInTheDocument();
    const legend = container.querySelector('.sleep-legend');
    expect(legend.textContent).toContain('Asleep');
    for (const absent of ['Stirring', 'Awake', 'Before/after sleep', 'No data', 'Movement outside the bed']) {
      expect(legend.textContent).not.toContain(absent);
    }
    expect(legend.textContent).toContain('Got into bed');
    expect(legend.textContent).not.toContain('Got out of bed');
  });

  test('a busy fixture draws grouped stirs without removing awake blocks or markers', async () => {
    const at = (minute) => new Date(Date.UTC(2026, 7, 30, 9, minute)).toISOString().slice(0, 19).replace('T', ' ');
    const segments = [];
    let minute = 0;
    for (let i = 0; i < 40; i += 1) {
      segments.push(seg('stir', at(minute), at(minute + 1), 1));
      minute += 1;
      if ([9, 19, 29].includes(i)) {
        segments.push(seg('wake', at(minute), at(minute + 5), 5));
        minute += 5;
      } else if (i < 39) {
        segments.push(seg('asleep', at(minute), at(minute + 1), 1));
        minute += 1;
      }
    }
    mockSleep({ night: { ...NIGHT, segments, wake_count: 3, visits: [visit, { ...visit, start_at: at(30) }] } });
    const { container } = mount();
    await screen.findByRole('tab', { name: 'Room activity · 2' });
    expect(container.querySelectorAll('.sleep-tl__bar .sleep-seg--stir')).toHaveLength(4);
    expect(container.querySelectorAll('.sleep-tl__bar .sleep-seg--wake')).toHaveLength(3);
    expect(container.querySelectorAll('.sleep-tl__visit')).toHaveLength(2);
    expect((await screen.findByText('Wake-ups')).closest('.sleep-stat')).toHaveTextContent('3');
    expect(segments.filter((s) => s.state === 'stir')).toHaveLength(40);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 720, bottom: 30, width: 720, height: 30, x: 0, y: 0, toJSON() {} });
    fireEvent.mouseMove(container.querySelector('.sleep-tl__bar'), { clientX: 1.5 });
    expect(container.querySelector('.sleep-tl__tip-status')).toHaveTextContent('asleep');
  });

  test('a lone stir is a quiet dash while a wide run keeps its side-gap treatment', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(720);
    mockSleep({ night: { ...NIGHT, segments: [
      seg('stir', '2026-08-30 09:00:00', '2026-08-30 09:01:00', 1),
      seg('asleep', '2026-08-30 09:01:00', '2026-08-30 10:00:00', 59),
      seg('stir', '2026-08-30 10:00:00', '2026-08-30 10:30:00', 30),
    ] } });
    const { container } = mount();
    await screen.findByRole('tab', { name: 'Wake-ups · 0' });
    await waitFor(() => expect(container.querySelectorAll('.sleep-tl__bar .sleep-seg--stir')).toHaveLength(2));
    const [short, wide] = container.querySelectorAll('.sleep-tl__bar .sleep-seg--stir');
    // The bar is measured after it is first drawn: until then every stir is narrow. Wait for the wide one (#1321).
    await waitFor(() => expect(wide).not.toHaveClass('sleep-seg--stir-quiet'));
    expect(short).toHaveClass('sleep-seg--stir-quiet');
  });

  test('tabs expose counts, keyboard navigation, separate rows and the original clip player', async () => {
    mockSleep({ night: { ...NIGHT, wakes: [wake], wake_count: 1, visits: [visit],
      wakeClips: [{ id: 'clip-1', started_at: wake.start_at, camera_name: 'Camera A', duration_s: 30 }] } });
    mount();
    const wakeTab = await screen.findByRole('tab', { name: 'Wake-ups · 1' });
    const roomTab = screen.getByRole('tab', { name: 'Room activity · 1' });
    expect(wakeTab.closest('[role="tablist"]')).toHaveClass('seg-track', 'seg-track--tabs');
    expect(wakeTab).toHaveClass('seg-track__btn--active');
    expect(wakeTab).toHaveAttribute('aria-selected', 'true');
    expect(wakeTab).toHaveAttribute('tabindex', '0');
    expect(roomTab).toHaveAttribute('tabindex', '-1');
    // The ids are per instance (React useId), so what is pinned is the relationship: each tab names a real panel that names it back.
    expect(document.getElementById(wakeTab.getAttribute('aria-controls'))).toHaveAttribute('aria-labelledby', wakeTab.id);
    expect(document.getElementById(roomTab.getAttribute('aria-controls'))).toHaveAttribute('aria-labelledby', roomTab.id);
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', wakeTab.id);
    expect(screen.getByRole('tabpanel')).toHaveTextContent('10m');
    expect(within(screen.getByRole('tabpanel')).getByText('Up for the day')).toBeVisible();
    expect(within(screen.getByRole('tabpanel')).getByText('6:15 am AEST')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /10mclip/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Play the clip recorded at the start of this wake' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    wakeTab.focus();
    fireEvent.keyDown(wakeTab, { key: 'ArrowRight' });
    expect(roomTab).toHaveAttribute('aria-selected', 'true');
    expect(roomTab).toHaveFocus();
    expect(screen.getByRole('tabpanel')).toHaveTextContent('5m');
    expect(screen.queryByRole('tabpanel', { name: 'Wake-ups · 1' })).toBeNull();
    fireEvent.keyDown(roomTab, { key: 'Home' });
    expect(wakeTab).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(wakeTab, { key: 'End' });
    expect(roomTab).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(roomTab, { key: 'ArrowLeft' });
    expect(wakeTab).toHaveAttribute('aria-selected', 'true');
  });

  test('room activity is the default only when wake-ups is empty; each empty tab has its own line', async () => {
    mockSleep({ night: { ...NIGHT, visits: [visit] } });
    const first = mount();
    const roomTab = await screen.findByRole('tab', { name: 'Room activity · 1' });
    expect(roomTab).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Wake-ups · 0' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('No wake-ups counted');
    first.unmount();
    mockSleep();
    mount();
    expect(await screen.findByRole('tab', { name: 'Wake-ups · 0' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Room activity · 0' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('No room activity recorded');
  });

  test('coverage is shown when part of the night was not watched', async () => {
    mockSleep({ night: { ...NIGHT, coverage_minutes: 600 } });
    mount();
    expect(await screen.findByText('Coverage')).toBeInTheDocument();
    expect(screen.getByText('83%')).toBeInTheDocument();
  });

  test('coverage shows for a single missing minute (719 of 720), and never reads 100% for a partial night', async () => {
    // 719/720 rounds to 100%; a gate on the rounded figure hid the line for exactly the night it exists for.
    mockSleep({ night: { ...NIGHT, coverage_minutes: 719 } });
    mount();
    expect(await screen.findByText('Coverage')).toBeInTheDocument();
    expect(screen.getByText('99%')).toBeInTheDocument();
    expect(screen.queryByText('100%')).toBeNull();
  });

  test('the Wake-ups count matches wake_count: the standalone morning row is "Up for the day", not a wake-up', async () => {
    const midnight = { start_at: '2026-08-30 12:00:00', end_at: '2026-08-30 12:10:00', minutes: 10 };
    const morning = { start_at: '2026-08-30 20:15:00', end_at: '2026-08-30 21:00:00', minutes: 45 };
    mockSleep({ night: { ...NIGHT, wake_count: 1, wakes: [midnight, morning] } });
    mount();
    expect(await screen.findByRole('tab', { name: 'Wake-ups · 1' })).toBeInTheDocument();
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByText('Up for the day')).toBeVisible();
    expect(panel.querySelectorAll('.sleep-wakes__item')).toHaveLength(2);
    expect(panel).not.toHaveTextContent('45m');
    // The row is the morning one only when the list is exactly one longer than wake_count: an older server without the field
    // counts every row, and a list that already matches keeps all of its rows.
  });

  test('without wake_count (an older server) every row counts and "Up for the day" is the plain line', async () => {
    const midnight = { start_at: '2026-08-30 12:00:00', end_at: '2026-08-30 12:10:00', minutes: 10 };
    mockSleep({ night: { ...NIGHT, wake_count: undefined, wakes: [midnight] } });
    mount();
    expect(await screen.findByRole('tab', { name: 'Wake-ups · 1' })).toBeInTheDocument();
    expect(within(screen.getByRole('tabpanel')).getByText('Up for the day')).toBeVisible();
  });

  test('the first and last hour labels align to the bar ends; markers are clamped inside it', async () => {
    mockSleep({ night: { ...NIGHT, visits: [{ type: 'visitor', start_at: '2026-08-30 09:00:00', end_at: '2026-08-30 09:02:00', minutes: 2 },
      { type: 'visitor', start_at: '2026-08-30 21:00:00', end_at: '2026-08-30 21:00:00', minutes: 1 }],
    transitions: [{ type: 'into_bed', at: '2026-08-30 09:00:00' }, { type: 'out_of_bed', at: '2026-08-30 21:00:00' }] } });
    const { container } = mount();
    await screen.findByRole('tab', { name: 'Room activity · 2' });
    const labels = [...container.querySelectorAll('.sleep-tl__tick-label')];
    expect(labels.length).toBeGreaterThan(2);
    expect(labels[0]).toHaveClass('sleep-tl__tick-label--start');
    expect(labels[labels.length - 1]).toHaveClass('sleep-tl__tick-label--end');
    for (const middle of labels.slice(1, -1)) expect(middle).toHaveClass('sleep-tl__tick-label--center');
    // The clamp is an inline CSS function that jsdom may not keep; the attribute is what React wrote.
    const markers = container.querySelectorAll('.sleep-tl__visits .sleep-tl__visit, .sleep-tl__txs .sleep-tl__tx');
    expect(markers).toHaveLength(4);
    for (const marker of markers) expect(marker.getAttribute('style') || '').toMatch(/clamp\(/);
  });

  // Owner, 2026-11-14: a night in progress showed "7:00 pm ... 7:00 am" under a bar that stopped at 8:31 pm, and "7p" printed
  // right above "7:00 pm". The bar is drawn from the start to NOW (display_end is clipped), so the labels must say so.
  describe('a night still in progress labels the bar it really draws', () => {
    // 09:00Z is 19:00 in Melbourne in August (UTC+10): the window is 7 pm to 7 am; "now" is 8:31 pm.
    const live = (asOf, extra = {}) => ({
      ...NIGHT, in_progress: true, wake_at: null, as_of: asOf, display_start: NIGHT.window_start, display_end: asOf, ...extra,
    });
    const endsOf = (container) => [...container.querySelectorAll('.sleep-tl__ends span')].map((s) => s.textContent);
    const tickLabels = (container) => [...container.querySelectorAll('.sleep-tl__tick-label')].map((s) => s.textContent);

    test('the right-hand end says "Now" with the time, not the window\'s 7:00 am; the first hour is not printed twice', async () => {
      mockSleep({ night: live('2026-08-30 10:31:00') });
      const { container } = mount();
      await screen.findByRole('tab', { name: /Wake-ups/ });
      const [left, right] = endsOf(container);
      expect(left).toMatch(/^7:00\s?pm AEST$/i);
      expect(right).toMatch(/^Now, 8:31\s?pm AEST$/i);
      expect(right, 'never the configured window end').not.toMatch(/7:00\s?am/i);
      // 7p sits on the left end (named below the bar already), so only 8p is labelled; every hour while the night is this short.
      expect(tickLabels(container)).toEqual(['8p']);
    });

    test('a longer live night labels every second hour again, and never a tick sitting on either end', async () => {
      mockSleep({ night: live('2026-08-30 15:00:00') });
      const { container } = mount();
      await screen.findByRole('tab', { name: /Wake-ups/ });
      // #1093, Codex plan review 2026-11-17: the suppressed 7p end tick no longer consumes parity, so 8p starts the sequence.
      expect(tickLabels(container)).toEqual(['8p', '10p', '12a']);
      expect(endsOf(container)[1]).toMatch(/^Now, 1:00\s?am AEST$/i);
    });

    // The 4-hour edge of "label every hour while the live night is short". Melbourne is UTC+10 in August: 09:00Z is 7 pm.
    test('exactly 4 hours is still short: every hour is labelled, except the ticks on the two ends', async () => {
      mockSleep({ night: live('2026-08-30 13:00:00') });
      const { container } = mount();
      await screen.findByRole('tab', { name: /Wake-ups/ });
      // Ticks at 7p (left end), 8p, 9p, 10p, 11p (right end = now): the interior three, every hour.
      expect(tickLabels(container)).toEqual(['8p', '9p', '10p']);
    });

    test('4 hours 1 minute is no longer short: every SECOND hour again', async () => {
      mockSleep({ night: live('2026-08-30 13:01:00') });
      const { container } = mount();
      await screen.findByRole('tab', { name: /Wake-ups/ });
      // #1093, Codex plan review 2026-11-17: 7p and 11p are end ticks, so eligible parity starts at 8p.
      expect(tickLabels(container)).toEqual(['8p', '10p']);
    });

    test('a tick between 0.5% and 1% from the left, or between 99% and 99.5% from the right, is treated as on the end and not labelled', async () => {
      // A 2 h 2 min bar, 18:59 to 21:01 local: the 7 pm tick is at 0.82% and the 9 pm tick at 99.18%. Both are within a
      // pixel or two of a bar end, where the row below already prints the start / "Now" time, so neither gets a label.
      mockSleep({ night: live('2026-08-30 11:01:00', { display_start: '2026-08-30 08:59:00' }) });
      const { container } = mount();
      await screen.findByRole('tab', { name: /Wake-ups/ });
      expect(tickLabels(container)).toEqual(['8p']);
    });

    test('#1093: a live 18:58 start labels 20:00 then 22:00 after the 19:00 end tick', async () => {
      // Codex plan review 2026-11-17: the old n-based parity labelled 21:00 and 23:00 instead.
      mockSleep({ night: live('2026-08-30 13:30:00', { display_start: '2026-08-30 08:58:00' }) });
      const { container, unmount } = mount();
      await screen.findByRole('tab', { name: /Wake-ups/ });
      expect(tickLabels(container)).toEqual(['8p', '10p']);
      unmount();
      // Finished nights retain the old n % every labels across aligned, offset and overnight windows.
      for (const [start, end, expected] of [
        ['2026-08-30 09:00:00', '2026-08-30 13:00:00', ['7p', '9p', '11p']],
        ['2026-08-30 08:30:00', '2026-08-30 13:30:00', ['7p', '9p', '11p']],
        ['2026-08-30 09:00:00', '2026-08-30 21:00:00', ['7p', '9p', '11p', '1a', '3a', '5a', '7a']],
      ]) {
        mockSleep({ night: { ...NIGHT, display_start: start, display_end: end } });
        const finished = mount();
        await screen.findByRole('tab', { name: /Wake-ups/ });
        expect(tickLabels(finished.container)).toEqual(expected);
        finished.unmount();
      }
    });

    test('the left end follows the bar when it starts before the configured window', async () => {
      mockSleep({ night: live('2026-08-30 10:31:00', { display_start: '2026-08-30 08:40:00' }) });
      const { container } = mount();
      await screen.findByRole('tab', { name: /Wake-ups/ });
      expect(endsOf(container)[0]).toMatch(/^6:40\s?pm AEST$/i);
    });

    test('a finished night is unchanged: window start and end, first and last hour labelled', async () => {
      mockSleep({ night: NIGHT });
      const { container } = mount();
      await screen.findByRole('tab', { name: /Wake-ups/ });
      const [left, right] = endsOf(container);
      expect(left).toMatch(/^7:00\s?pm AEST$/i);
      expect(right).toMatch(/^7:00\s?am AEST$/i);
      // Every second hour from the first tick, and on a finished night the tick at each end keeps its label (the live
      // end-tick suppression must not leak): 7 pm is the first, 7 am (12 h on) the last.
      const labels = tickLabels(container);
      expect(labels[0]).toBe('7p');
      expect(labels[labels.length - 1]).toBe('7a');
    });
  });

  test('hovering the bar does not redo the drawing merge', async () => {
    mockSleep({ night: { ...NIGHT, segments: [seg('stir', '2026-08-30 09:00:00', '2026-08-30 09:01:00', 1),
      seg('asleep', '2026-08-30 09:01:00', '2026-08-30 10:00:00', 59)] } });
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('.sleep-tl__bar')).not.toBeNull());
    await screen.findByRole('tab', { name: 'Wake-ups · 0' });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 720, bottom: 30, width: 720, height: 30, x: 0, y: 0, toJSON() {} });
    timelineDrawingSegments.mockClear();
    fireEvent.mouseMove(container.querySelector('.sleep-tl__barwrap'), { clientX: 100 });
    fireEvent.mouseMove(container.querySelector('.sleep-tl__barwrap'), { clientX: 200 });
    expect(container.querySelector('.sleep-tl__tip')).not.toBeNull();
    expect(timelineDrawingSegments).not.toHaveBeenCalled();
  });

  test('#1093: the hover bubble clamps at both bar ends while the cursor keeps the actual percentage', async () => {
    // Codex plan review 2026-11-17: jsdom checks inline positions; a browser must verify the actual 320px geometry.
    mockSleep({ night: NIGHT });
    const { container } = mount();
    await screen.findByRole('tab', { name: /Wake-ups/ });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
      const width = this.classList.contains('sleep-tl__tip') ? 120 : 272;
      return { left: 0, right: width, top: 0, bottom: 30, width, height: 30, x: 0, y: 0, toJSON() {} };
    });
    for (const [x, left, pct] of [[0, '60px', '0%'], [136, '136px', '50%'], [272, '212px', '100%']]) {
      fireEvent.mouseMove(container.querySelector('.sleep-tl__barwrap'), { clientX: x });
      await waitFor(() => expect(container.querySelector('.sleep-tl__tip').style.left).toBe(left));
      expect(container.querySelector('.sleep-tl__cursor').style.left).toBe(pct);
    }
  });

  test('a new night chooses its own default instead of retaining the previous tab', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-31T02:00:00Z'));
    mockSleep({ night: (path) => path.includes('/2026-08-29')
      ? { ...NIGHT, night_date: '2026-08-29', wakes: [wake] }
      : { ...NIGHT, visits: [visit] } });
    mount();
    expect(await screen.findByRole('tab', { name: 'Room activity · 1' })).toHaveAttribute('aria-selected', 'true');
    // Another night is reached through the seven-night strip (the arrows went with the sleep page frame, PR E).
    fireEvent.click(await screen.findByRole('button', { name: /(Aug 29|29 Aug)/ }));
    expect(await screen.findByRole('tab', { name: 'Wake-ups · 1' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('moving between nights', () => {
  // ⚠️ THE CLOCK IS PINNED FOR THIS WHOLE GROUP (2026-09-29, CI went red on a PR that touched no
  // frontend). The fixture night is a fixed 2026-08-30, but the screen's maximum comes from the REAL
  // clock — yesterday in the app timezone, or the live night if later — and its floor is 29 nights
  // before that. Once real time moved on, the fixture stopped being the latest night, and on
  // 2026-09-29 it fell exactly ON the floor, so `Previous night` was disabled and both the arrows
  // test and the latest-night test failed. Nothing in the app was wrong; the fixtures had a shelf life.
  //
  // Pinned to a fixed instant rather than derived from now on purpose: NIGHT's times assume
  // Melbourne's +10, and Melbourne changes offset in October, so a derived date would exercise a
  // different offset by season. Only `Date` is faked (timers stay real, so waitFor and userEvent
  // keep working); the afterEach at the top of the file restores it.
  // 02:00Z on the 31st is noon there, so 2026-08-30 is "yesterday".
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-31T02:00:00Z'));
  });

  // (Strip buttons are found by name with the day in either order, "Aug 30" or "30 Aug": the date text follows the machine's locale.)
  // UI refresh PR E: the previous / next arrows are GONE. Every night they could reach is reachable another way: the
  // seven-night strip for the newest seven, the calendar button for the rest of the history window. These tests pin that,
  // and that the range the arrows enforced (not past the newest night, not before the floor) is still enforced.
  test('★ the arrows are gone, and the strip steps between nights instead', async () => {
    const get = mockSleep();
    const { user } = mount();
    await waitFor(() => expect(lastNightPath(get)).toContain('2026-08-30'));
    expect(screen.queryByLabelText('Previous night')).toBeNull();
    expect(screen.queryByLabelText('Next night')).toBeNull();

    await user.click(await screen.findByRole('button', { name: /(Aug 29|29 Aug), score 75/ }));
    await waitFor(() => expect(lastNightPath(get)).toContain('2026-08-29'));
    await user.click(screen.getByRole('button', { name: /(Aug 30|30 Aug), score 76/ }));
    await waitFor(() => expect(lastNightPath(get)).toContain('2026-08-30'));
  });

  test('★ you cannot go past the latest night (the calendar stops there)', async () => {
    // The picker's max is the newest browsable night. Without it the screen would ask for a night that does not exist yet
    // and show "no data" for tomorrow. (It used to be the next arrow's disabled state as well; the strip ends at that
    // night too, so there is nothing after it to press.)
    //
    // ⚠️ The wait is for the night's own request, not for the picker to appear: the picker is rendered as soon as a date
    // is known, and the request is made in the same step that sets the maximum.
    const get = mockSleep();
    mount();
    await waitFor(() => expect(lastNightPath(get)).toContain('2026-08-30'));
    expect(screen.getByLabelText('Pick a night').getAttribute('max')).toBe('2026-08-30');
    const items = screen.getAllByRole('button', { name: /score|no score/ });
    expect(items.at(-1).getAttribute('aria-label')).toMatch(/Aug 30|30 Aug/); // the newest night is the LAST item, not followed by another
  });

  test('★ nor back beyond the history window (the calendar floor)', async () => {
    // Nights are kept for a bounded number of days; walking past that would page through empty screens with nothing to
    // say why. The calendar is now the only way back past the strip, so its floor is the whole boundary.
    mockSleep();
    mount();
    const picker = await screen.findByLabelText('Pick a night');
    const min = picker.getAttribute('min');
    expect(min, 'the picker publishes the floor').toBeTruthy();

    // ⚠️ THE EXACT FLOOR, not merely "earlier than today". `HISTORY_DAYS` is 30 and the window is
    // INCLUSIVE of both ends, so the floor is max − 29. Asserting only `min < max` let two mutants
    // through the whole suite: changing the constant, and dropping the `- 1` — and that second one is
    // precisely the PR #229 class, an inclusive/exclusive slip that would offer a 31st night the
    // underlying activity_samples retention does not cover, which reads as data silently missing.
    expect(min).toBe(addDays(picker.getAttribute('max'), -29));
  });

  // The old arrows were walked to BOTH ends by a test; the replacement only read the input's min (review of PR #1061). These open
  // the floor night and the newest night and check the page loads each and the selected date follows.
  test('★ the FLOOR night and the NEWEST night can both be opened, and the page loads each', async () => {
    const get = mockSleep();
    mount();
    const picker = await screen.findByLabelText('Pick a night');
    const min = picker.getAttribute('min');
    const max = picker.getAttribute('max');
    await waitFor(() => expect(lastNightPath(get)).toBe(`/children/kid-1/sleep/${max}?detail=1&context=auto`));

    fireEvent.change(screen.getByLabelText('Pick a night'), { target: { value: min } });
    await waitFor(() => expect(lastNightPath(get)).toBe(`/children/kid-1/sleep/${min}?detail=1&context=auto`));
    expect(screen.getByLabelText('Pick a night').value).toBe(min);
    // The strip is at the very start of the history: nothing older than the floor is offered.
    const labels = screen.getAllByRole('button', { name: /score|no score/ }).map((b) => b.getAttribute('aria-label'));
    expect(labels[0]).toMatch(/(Aug 1|1 Aug),/);
    expect(labels).toHaveLength(7);

    fireEvent.change(screen.getByLabelText('Pick a night'), { target: { value: max } });
    await waitFor(() => expect(lastNightPath(get)).toBe(`/children/kid-1/sleep/${max}?detail=1&context=auto`));
    expect(screen.getByLabelText('Pick a night').value).toBe(max);
    expect(screen.getByRole('heading', { level: 2, name: /^Night of .*(Aug 30|30 Aug)/ })).toBeInTheDocument();
  });

  test('picking a date from the calendar loads that night', async () => {
    // fireEvent, not user.type: a native date input is typed segment-by-segment and jsdom has no
    // date-picker UI, so typing produces a string of intermediate values rather than one change.
    const get = mockSleep();
    mount();
    const picker = await screen.findByLabelText('Pick a night');
    fireEvent.change(picker, { target: { value: '2026-08-25' } });
    await waitFor(() => expect(lastNightPath(get)).toContain('2026-08-25'));
  });

  test('★ an empty date from the picker is ignored rather than clearing the screen', async () => {
    // Clearing a native date input fires a change with ''. Accepting it would set `date` to empty and
    // leave the screen stuck on "Loading night…" with no night to load.
    const get = mockSleep();
    mount();
    const picker = await screen.findByLabelText('Pick a night');
    await waitFor(() => expect(lastNightPath(get)).toContain('2026-08-30'));
    fireEvent.change(picker, { target: { value: '' } });
    expect(screen.getByLabelText('Pick a night').value).toBe('2026-08-30');
  });
});

// ★ The nightly timelapse lives on the night's page, directly under the Timeline card (owner, 2026-11-15: it moved here from the
// child's page). The card gets the page's selected date and picks that night's row from the child's list.
describe('the night\'s timelapse, under the Timeline', () => {
  // Same pinned clock as "moving between nights" (2026-08-30 is the newest browsable night), for the same reason.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-31T02:00:00Z'));
  });

  const TIMELAPSES = [
    { id: 't-30', night_date: '2026-08-30', duration_s: 42 },
    { id: 't-28', night_date: '2026-08-28', duration_s: 40 },
  ];
  // The sleep routes of mockSleep, plus the child's timelapse list. Returns the spy so a test can count the list requests.
  function mockWithTimelapses(rows, opts) {
    const sleep = mockSleep(opts);
    const get = vi.fn((path) => (path.includes('/timelapses/child/') ? Promise.resolve(rows) : sleep(path)));
    api.get.mockImplementation(get);
    return get;
  }
  const listRequests = (get) => get.mock.calls.filter((c) => c[0] === '/timelapses/child/kid-1').length;

  test('★ the card for the shown night sits directly below the Timeline card', async () => {
    mockWithTimelapses(TIMELAPSES);
    const { container } = mount();
    const hero = await screen.findByRole('button', { name: 'Sun, 30 Aug · 42s, play timelapse' });
    const timeline = screen.getByText('Timeline', { exact: true }).closest('.card');
    expect(timeline).not.toBeNull();
    // Immediately after it, not merely somewhere later on the page.
    expect(timeline.nextElementSibling).toBe(container.querySelector('.timelapse-card'));
    expect(timeline.nextElementSibling).toContainElement(hero);
  });

  test('★ it follows the date: a night with no timelapse shows none, and no other night\'s is borrowed', async () => {
    mockWithTimelapses(TIMELAPSES);
    const { container, user } = mount();
    await screen.findByRole('button', { name: 'Sun, 30 Aug · 42s, play timelapse' });

    // 29 Aug has no timelapse (only the 30th and the 28th do): the card goes away rather than showing the 30th or the 28th.
    await user.click(await screen.findByRole('button', { name: /(Aug 29|29 Aug), score 75/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /play timelapse/ })).not.toBeInTheDocument());
    expect(container.querySelector('.timelapse-card')).toBeNull();

    // 28 Aug has its own.
    await user.click(await screen.findByRole('button', { name: /(Aug 28|28 Aug),/ }));
    expect(await screen.findByRole('button', { name: 'Fri, 28 Aug · 40s, play timelapse' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sun, 30 Aug/ })).not.toBeInTheDocument();
  });

  test('the list asked for is the child\'s own, once per night drawn', async () => {
    const get = mockWithTimelapses(TIMELAPSES);
    mount();
    await screen.findByRole('button', { name: 'Sun, 30 Aug · 42s, play timelapse' });
    expect(listRequests(get)).toBe(1);
    expect(get.mock.calls.filter((c) => String(c[0]).includes('/timelapses/')).every((c) => c[0] === '/timelapses/child/kid-1')).toBe(true);
  });

  test('a night with no data has no timelapse card and asks for none', async () => {
    const get = mockWithTimelapses(TIMELAPSES, { night: { night_date: '2026-08-30', status: 'no_data' } });
    const { container } = mount();
    await screen.findByText(/No sleep data for this night/);
    expect(container.querySelector('.timelapse-card')).toBeNull();
    expect(listRequests(get)).toBe(0);
  });

  // ★ A parent who marks a night "No one was in the bed" keeps that night's timelapse (docs/recording.md) and the list still returns it.
  // With the card gone from the child's page, the night's page is the only place to watch or delete it, and an `empty` night returns
  // before the Timeline. Fails if the card is mounted only in the ordinary night's render (Codex review of #1111).
  test('★ a night marked "no one in the bed" still shows its timelapse, under the message', async () => {
    mockWithTimelapses(TIMELAPSES, { night: { night_date: '2026-08-30', status: 'empty', nobody_in_bed: true, corrected: true, coverage_minutes: 700, onset_at: null, wake_at: null } });
    mount();
    await screen.findByText(/You said no one was in the bed for this night/);
    expect(await screen.findByRole('button', { name: 'Sun, 30 Aug · 42s, play timelapse' })).toBeInTheDocument();
  });
});

describe('★ only the live night is polled', () => {
  // Under fake timers the two chained fetches (live night, then that night's detail) settle over
  // several microtask turns, so "let everything settle" needs more than a single tick — and counting
  // BEFORE it has settled is what makes a polling test pass or fail for the wrong reason.
  const settle = async () => { for (let i = 0; i < 6; i += 1) await vi.advanceTimersByTimeAsync(1); };
  const detailCalls = (get) => get.mock.calls.filter(([p]) => p.includes('/sleep/') && !p.includes('live') && !p.includes('insights')).length;

  // ⚠️ The polled night has to be TODAY in the app timezone, not a fixed date in the past. Polling
  // runs only while `date === maxDate`, and maxDate is at least yesterday-local — so a hard-coded
  // 2026-08-30 fixture is simply an old night, and the test would "prove" the live night is not
  // polled. That is the same trap as picking a fixture without checking what it exercises.
  const TZ = 'Australia/Melbourne';
  const todayThere = () =>
    new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

  test('the latest night refreshes on its own', async () => {
    // "Tonight · so far" has to keep moving. Frozen numbers on a live night read as tracking having
    // stopped, and there is nothing on screen that would say otherwise.
    vi.useFakeTimers();
    const live = { scope: 'tonight', night: { night_date: todayThere() } };
    const get = mockSleep({ live, night: { ...NIGHT, night_date: todayThere(), in_progress: true } });
    mount(TZ);
    await settle();
    const before = detailCalls(get);
    expect(before, 'the night has been fetched once before we start counting').toBeGreaterThan(0);

    await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    expect(detailCalls(get), 'polled after two minutes').toBeGreaterThan(before);
  });

  test('★★ an older night does NOT — it cannot change any more', async () => {
    // The discriminating half. A completed night is finished; polling it would be traffic every two
    // minutes for a screen that can never differ.
    vi.useFakeTimers();
    const get = mockSleep();
    mount();
    await settle();

    // Step back one night, off the maximum (through the calendar: this group's clock is not pinned, so the strip's window is
    // the real last seven nights, which do not include the fixture's date), then let plenty of poll windows pass.
    fireEvent.change(screen.getByLabelText('Pick a night'), { target: { value: '2026-08-29' } });
    await settle();
    const settled = detailCalls(get);
    expect(settled, 'the older night was fetched').toBeGreaterThan(0);

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(detailCalls(get), 'a finished night is asked for once').toBe(settled);
  });
});

describe('what it shows for a night', () => {
  test('the sleep range is rendered in the APP timezone', async () => {
    // 09:30Z is 19:30 in Melbourne and 21:30 in Auckland (the suite's own clock). Formatting in the
    // browser's zone instead of the configured one is the exact mutation this suite's timezone pin
    // exists to expose — and it would put a wrong bedtime in front of a parent.
    mockSleep();
    mount('Australia/Melbourne');
    expect(await screen.findByText(/7:30\s*pm/i)).toBeTruthy();
  });

  test('and follows the configured timezone when it changes', async () => {
    mockSleep();
    mount('UTC');
    expect(await screen.findByText(/9:30\s*am/i)).toBeTruthy();
  });

  test('a night in progress is badged "so far"', async () => {
    // Otherwise the totals read as a finished night's, and they are not — they are "so far".
    mockSleep({ night: { ...NIGHT, in_progress: true, wake_at: null } });
    mount();
    expect(await screen.findByText('so far')).toBeTruthy();
  });

  test('a live night still asleep says so rather than showing a wake time', async () => {
    mockSleep({ night: { ...NIGHT, in_progress: true, wake_at: null } });
    mount();
    // UI consistency (PR-C): the stat sits under the label "Asleep", so its value is "<time>, ongoing", not "asleep since <time> (ongoing)".
    const value = await screen.findByText(/, ongoing$/);
    expect(value.textContent).toMatch(/^\d{1,2}:\d{2}(\s?[ap]m)? AEST, ongoing$/i);
    expect(screen.queryByText(/asleep since/i)).toBeNull();
  });

  // Issue #501: "In bed" and "Asleep" as two times, on a night with a real gap between them (a bedtime
  // story), and ONLY then — both branches, since a fixture that always had a gap would pass even if
  // the condition were deleted.
  test('a story night shows "In bed" as its own stat, before the asleep range, in the APP timezone', async () => {
    mockSleep({ night: { ...NIGHT, in_bed_at: '2026-08-30 09:13:41' } }); // 19:13 Melbourne, 17 min before sleep
    mount();
    const stat = (await screen.findByText('In bed')).closest('.sleep-stat');
    expect(within(stat).getByText(/7:13\s*pm/i)).toBeTruthy();
    const labels = [...document.querySelectorAll('.sleep-stat__label')].map((n) => n.textContent);
    expect(labels.slice(0, 2)).toEqual(['In bed', 'Asleep from → to']);
  });

  test.each([
    ['no put-down was found', null],
    ['the put-down is the same minute as sleep', '2026-08-30 09:30:00'],
    ['the put-down carries seconds past the floored onset', '2026-08-30 09:30:40'],
  ])('no "In bed" stat when %s', async (_why, inBed) => {
    mockSleep({ night: { ...NIGHT, in_bed_at: inBed } });
    mount();
    await screen.findByText('Wake-ups');
    expect(screen.queryByText('In bed')).toBeNull();
  });

  test('no "In bed" stat on a night whose onset was corrected LATER than the computed put-down', async () => {
    // Computed put-down 19:13, the person said asleep at 19:45 (algorithm: 19:30). A full gap, so only
    // the corrected-onset guard in showsInBed keeps the stale put-down off the page.
    mockSleep({
      night: {
        ...NIGHT, in_bed_at: '2026-08-30 09:13:41', algo_onset_at: NIGHT.onset_at,
        onset_at: '2026-08-30 09:45:00', corrected: true,
      },
    });
    mount();
    await screen.findByText('Wake-ups');
    expect(screen.queryByText('In bed')).toBeNull();
  });

  // #904: the faulty-microphone guard's one line. Both sides: shown with the duration when minutes were discounted,
  // and nothing at all for 0, null (an unscored night) or a server from before the key existed.
  test('a night whose microphone looked faulty says so, with how long', async () => {
    mockSleep({ night: { ...NIGHT, sound_discounted_minutes: 540 } });
    mount();
    expect(await screen.findByText(
      'The microphone looked faulty for 9h 0m, so its sound was not counted as awake time. Movement still was.'
    )).toBeTruthy();
  });

  test('...in minutes when it was under an hour', async () => {
    mockSleep({ night: { ...NIGHT, sound_discounted_minutes: 45 } });
    mount();
    expect(await screen.findByText(/^The microphone looked faulty for 45m,/)).toBeTruthy();
  });

  test.each([
    ['nothing was discounted', 0],
    ['the night carries null', null],
    ['a server from before the key existed sends none', undefined],
  ])('no microphone line when %s', async (_why, minutes) => {
    const night = { ...NIGHT };
    if (minutes !== undefined) night.sound_discounted_minutes = minutes;
    mockSleep({ night });
    mount();
    await screen.findByText('Wake-ups');
    expect(screen.queryByText(/microphone looked faulty/)).toBeNull();
  });
});

describe('★ the empty states each say a different thing', () => {
  // Collapsing these would send someone to check the wrong thing entirely: "tracking is off" is a
  // setting they can change, "no data" is a coverage problem, and "no one in the bed" is neither.
  const cases = [
    ['off', /Sleep tracking is off for this child/],
    ['no_data', /No sleep data for this night/],
    ['no_sleep', /No clear sleep detected/],
    ['empty', /No one in the bed for this night/],
  ];

  for (const [status, pattern] of cases) {
    test(`status "${status}"`, async () => {
      mockSleep({ night: { ...NIGHT, status, coverage_minutes: 720 } });
      mount();
      expect(await screen.findByText(pattern)).toBeTruthy();
    });
  }

  // A detector-empty night and a PARENT-flagged one share `status: 'empty'`, but the honest claims they
  // can make differ (the detector one really did watch the whole window; the flagged one is a parent
  // overruling the detector, and the cameras may have seen something else entirely) — and only the
  // flagged one can be undone, so only it may reach the review form at all. `nobody_in_bed: true` is
  // what a real `asNobodyInBed` overlay carries (sleepReviews.js) — see the next test for why `corrected`
  // alone is not a safe stand-in for it here.
  test('a PARENT-flagged empty night says so, and stays reachable to undo — unlike a detector-empty one', async () => {
    mockSleep({ night: { ...NIGHT, status: 'empty', corrected: true, nobody_in_bed: true, coverage_minutes: 720 } });
    mount();
    expect(await screen.findByText('You said no one was in the bed for this night.')).toBeInTheDocument();
    // The false claim a detector-empty night is allowed to make ("the cameras watched...") must not
    // survive onto a night that is actually a parent's statement, not a coverage report.
    expect(screen.queryByText(/cameras watched the whole window/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /change what you told us about this night/i })).toBeInTheDocument();
  });

  test('a genuine detector-empty night keeps the old copy, and offers the review as an uncorrected night', async () => {
    mockSleep({ night: { ...NIGHT, status: 'empty', coverage_minutes: 720 } });
    mount();
    expect(await screen.findByText(/No one in the bed for this night. The cameras watched the whole window/)).toBeInTheDocument();
    expect(screen.queryByText('You said no one was in the bed for this night.')).not.toBeInTheDocument();
    // Until #355 this asserted NO button: the "reverse error" (detector says empty, child was really there)
    // had no correction path. #355 is that path, so the night now reads like any night nobody has answered.
    expect(screen.getByRole('button', { name: /was this night right/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /change what you told us/i })).not.toBeInTheDocument();
  });

  // #355 (PR #721 review, Codex P1): a detector-empty night that a parent gives both times becomes a scored
  // night, but the only ways into the review were the morning card (which offers `ok` nights only) and this
  // button, shown only on a night that was ALREADY corrected. So the new behaviour was unreachable from the
  // app. Mounted on the real review route so pressing the button has to land on a screen with both times.
  test('★ #355: a detector-empty night offers the review, and opening it offers both times', async () => {
    const EMPTY = { ...NIGHT, status: 'empty', coverage_minutes: 720, onset_at: null, wake_at: null };
    // GET /review/:date for that night: the detector worked out no times, nobody has answered.
    const REVIEW = { child_id: 'kid-1', night_date: '2026-08-30', computed: { status: 'empty', onset_at: null, wake_at: null }, review: null, transitions: [] };
    vi.spyOn(api, 'get').mockImplementation((path) => {
      if (path.includes('/sleep/live')) return Promise.resolve({ scope: 'last', night: { night_date: '2026-08-30' } });
      if (path.includes('/sleep/insights')) return Promise.resolve(null);
      if (path.includes('/review/')) return Promise.resolve(REVIEW);
      if (path.includes('/sleep/')) return Promise.resolve(EMPTY);
      return Promise.resolve(null);
    });
    const { user } = renderAsAdmin(
      <Routes>
        <Route path="/children/:id/sleep" element={<SleepDetail />} />
        <Route path="/children/:id/review/:date" element={<NightReview />} />
      </Routes>,
      { kids: [KID], settings: { timezone: 'Australia/Melbourne' }, route: '/children/kid-1/sleep' }
    );
    await user.click(await screen.findByRole('button', { name: /was this night right/i }));
    // A night with no times opens straight into the time field (NightReview's no-opinion branch), and the row under it says
    // where the other two go: a lone wake would leave the night "no one in the bed", and both are what make it a scored night.
    expect(await screen.findByLabelText('Got up for the day')).toBeEnabled();
    await user.click(screen.getByRole('button', { name: /Something else was off/ }));
    expect(screen.getByLabelText('Fell asleep')).toBeEnabled();
  });

  test('…but not while that empty night is still in progress (the same rule as an `ok` night)', async () => {
    mockSleep({ night: { ...NIGHT, status: 'empty', in_progress: true, coverage_minutes: 720 } });
    mount();
    expect(await screen.findByText(/No one in the bed for this night/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /was this night right/i })).not.toBeInTheDocument();
  });

  // ★ REGRESSION (code-review finding, 2026-09-29): a plain TIME correction on a night that was already
  // `status: 'empty'` ALSO sets `corrected: true` (sleepReviews.js's OTHER `applyCorrection` branch —
  // not `asNobodyInBed`, which is the only path that sets `nobody_in_bed`). Keying this copy on
  // `corrected` alone told a parent who had only typed a time that they had said no one was in the bed
  // at all — false. `nobody_in_bed` is absent here on purpose, mirroring that branch's real output.
  test('a TIME correction on an already-empty night is NOT read as "no one was in the bed"', async () => {
    mockSleep({ night: { ...NIGHT, status: 'empty', corrected: true, coverage_minutes: 720 } });
    mount();
    expect(await screen.findByText(/No one in the bed for this night. The cameras watched the whole window/)).toBeInTheDocument();
    expect(screen.queryByText('You said no one was in the bed for this night.')).not.toBeInTheDocument();
    // Still reachable to change, same as any other corrected night — only the WORDING was wrong.
    expect(screen.getByRole('button', { name: /change what you told us about this night/i })).toBeInTheDocument();
  });

  test('a null night reads as no data, not as an error', async () => {
    mockSleep({ night: null });
    mount();
    expect(await screen.findByText(/No sleep data for this night/)).toBeTruthy();
  });

  test('★ a failed request says it could not load, with Retry - not "no data", not "Loading…" forever (#375)', async () => {
    // It used to set `null`, the same value as "no night recorded", so an outage read as "it predates
    // tracking". The other thing it must never do is stay on "Loading night…" forever.
    vi.spyOn(api, 'get').mockImplementation((path) => {
      if (path.includes('/sleep/live')) return Promise.resolve({ scope: 'last', night: { night_date: '2026-08-30' } });
      if (path.includes('/sleep/insights')) return Promise.resolve(null);
      return Promise.reject(new Error('boom'));
    });
    mount();
    expect(await screen.findByText(/Couldn’t load this night/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /retry/i })).toBeTruthy();
    expect(screen.queryByText(/No sleep data for this night/)).toBeNull();
    expect(screen.queryByText('Loading night…')).toBeNull();
  });

  test('it says "Loading night…" while it waits', async () => {
    let resolveNight;
    vi.spyOn(api, 'get').mockImplementation((path) => {
      if (path.includes('/sleep/live')) return Promise.resolve({ scope: 'last', night: { night_date: '2026-08-30' } });
      if (path.includes('/sleep/insights')) return Promise.resolve(null);
      // Only the night's own request (`?detail=1`) is captured. The page also asks for /auth/status and the night strip,
      // which stay pending: they used to overwrite `resolveNight` too, and under React 19 (#634) the night request is made
      // AFTER "Loading night…" first shows, so resolving at once resolved the strip's request and the night never came.
      if (path.includes('?detail=1')) return new Promise((r) => { resolveNight = r; });
      return new Promise(() => {});
    });
    mount();
    expect(await screen.findByText('Loading night…')).toBeTruthy();
    await waitFor(() => expect(resolveNight).toBeDefined());
    resolveNight(NIGHT);
    await waitFor(() => expect(screen.queryByText('Loading night…')).toBeNull());
  });
});

// #521: Recompute used to be unreachable on any `empty` night, because that branch returns before the
// `ok`-night render where the control lives. Same component as on an `ok` night, so these tests only pin
// what is different here: that it is REACHABLE, that the two-step flow (press previews, second press
// applies) and the locked dialog survive the move, and that it stays admin-only.
describe('#521 Recompute is reachable on an empty night', () => {
  const EMPTY = { ...NIGHT, status: 'empty', coverage_minutes: 720, onset_at: null, wake_at: null };
  // What is SAVED for that night: an earlier, scored pass. Differs from the empty night, so the dialog has
  // something to offer.
  const SAVED = { night_date: '2026-08-30', status: 'ok', onset_at: '2026-08-30 09:30:00', wake_at: '2026-08-30 20:15:00',
    asleep_minutes: 600, awake_minutes: 20, wake_count: 1 };

  // Routes by query, because the dialog asks for three different things of the same path.
  function mockEmpty({ night = EMPTY, locked = false } = {}) {
    const get = vi.fn((path) => {
      if (path.includes('/sleep/live')) return Promise.resolve({ scope: 'last', night: { night_date: '2026-08-30' } });
      if (path.includes('/sleep/insights')) return Promise.resolve(null);
      if (path.includes('stored=1')) return Promise.resolve({ night: SAVED, locked });
      return Promise.resolve(night); // the page's own read, and the post-store re-fetch
    });
    vi.spyOn(api, 'get').mockImplementation(get);
    return get;
  }
  const storeCalls = (get) => get.mock.calls.map((c) => c[0]).filter((p) => p.includes('store=1') && !p.includes('stored=1'));

  test('★ a detector-empty night offers it; the first press PREVIEWS and writes nothing, the second applies', async () => {
    const get = mockEmpty();
    const { user } = mount();
    await user.click(await menuItem(user, /recompute this night/i));
    // Step 1: the dialog opens on the saved-vs-now comparison, and nothing has been stored yet.
    expect(await screen.findByRole('button', { name: /save the new numbers/i })).toBeInTheDocument();
    expect(storeCalls(get)).toHaveLength(0);
    // Step 2: only this press writes (the route's allowDowngrade / lock refusals are the server's call).
    fireEvent.click(screen.getByRole('button', { name: /save the new numbers/i }));
    await waitFor(() => expect(storeCalls(get)).toHaveLength(1));
  });

  test('a PARENT-flagged night opens on "locked" and offers no way to store', async () => {
    const get = mockEmpty({ night: { ...EMPTY, corrected: true, nobody_in_bed: true }, locked: true });
    const { user } = mount();
    await user.click(await menuItem(user, /recompute this night/i));
    expect(await screen.findByText(/This night is locked because you corrected it/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save the new numbers/i })).not.toBeInTheDocument();
    expect(storeCalls(get)).toHaveLength(0);
    // The note under the button must not talk about "times" on a night that has none.
    expect(screen.getByText(/Your answer that no one was in the bed is kept/)).toBeInTheDocument();
    expect(screen.queryByText(/These times are the ones you told us/)).not.toBeInTheDocument();
  });

  test('★ still admin-only: a caregiver sees the empty night and no Recompute control', async () => {
    mockEmpty();
    renderAsCaregiver(
      <Routes><Route path="/children/:id/sleep" element={<SleepDetail />} /></Routes>,
      { kids: [KID], settings: { timezone: 'Australia/Melbourne' }, route: '/children/kid-1/sleep' }
    );
    expect(await screen.findByText(/No one in the bed for this night/)).toBeInTheDocument();
    expect(queryRecompute()).not.toBeInTheDocument();
  });

  // Since #361 PR 3 a no_data / no_sleep night CAN show it, but only for a night whose saved settings are usable and
  // differ from today's (the block below). This server answers `?stored=1` with no `contexts` (an older backend),
  // so the three cards must look exactly as they did.
  test('it is not added to the other empty states (no_data, no_sleep, off) without usable, differing saved settings', async () => {
    for (const status of ['no_data', 'no_sleep', 'off']) {
      mockEmpty({ night: { ...NIGHT, status } });
      const { unmount } = mount();
      await screen.findByText(/No sleep data|No clear sleep|tracking is off/);
      expect(queryRecompute()).not.toBeInTheDocument();
      unmount();
      vi.restoreAllMocks();
    }
  });
});

// #361 PR 3, plan R1: the night the stored-settings re-score exists for is exactly the one that reads "No sleep
// data" today (its camera turned off, moved or demoted since it was saved), and SleepDetail returned that card
// before any Recompute was rendered, so the feature was unreachable in its motivating case. These cross the
// SleepDetail -> RecomputeNight seam the component tests cannot: the page must render the control on those cards,
// and the control must decide, from the server's `contexts`, whether to show anything at all.
describe('#361 PR 3: Recompute on a night today\'s settings cannot score', () => {
  const CTX_SAVED = { v: 1, camera_id: 'cam-a', tz: 'Australia/Melbourne', window: { start: '19:30', end: '07:00' }, algo: '1' };
  const CTX_NOW = { ...CTX_SAVED, camera_id: 'cam-b' };
  const contextsWith = (differs) => ({
    stored_state: 'ok', stored: CTX_SAVED, current: differs ? CTX_NOW : CTX_SAVED, differs,
    camera_names: { stored: 'Bed cam', current: differs ? 'Door cam' : 'Bed cam' },
  });
  const SAVED = { night_date: '2026-08-30', status: 'ok', onset_at: '2026-08-30 09:30:00', wake_at: '2026-08-30 20:15:00',
    asleep_minutes: 600, awake_minutes: 20, wake_count: 1, scoring_context: JSON.stringify(CTX_SAVED) };

  function mockUnscored({ status = 'no_data', contexts = contextsWith(true) } = {}) {
    const get = vi.fn((path) => {
      if (path.includes('/sleep/live')) return Promise.resolve({ scope: 'last', night: { night_date: '2026-08-30' } });
      if (path.includes('/sleep/insights')) return Promise.resolve(null);
      if (path.includes('?stored=1')) return Promise.resolve({ night: SAVED, locked: false, contexts });
      return Promise.resolve({ ...NIGHT, status, onset_at: null, wake_at: null, coverage_minutes: status === 'no_data' ? 0 : 700 });
    });
    vi.spyOn(api, 'get').mockImplementation(get);
    return get;
  }
  const storedReads = (get) => get.mock.calls.map((c) => c[0]).filter((p) => p.includes('?stored=1'));

  test('★ an admin sees it on a no_data night whose saved settings differ, and the dialog offers the stored settings', async () => {
    mockUnscored();
    const { user } = mount();
    expect(await screen.findByText(/No sleep data for this night/)).toBeInTheDocument();
    await user.click(await menuItem(user, /recompute this night/i));
    expect(await screen.findByText(/Today’s settings find no data for this night/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /use the settings this night was saved with/i })).not.toBeChecked();
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument();
  });

  test('…and on a no_sleep night', async () => {
    mockUnscored({ status: 'no_sleep' });
    const { user } = mount();
    expect(await screen.findByText(/No clear sleep detected/)).toBeInTheDocument();
    expect(await menuItem(user, /recompute this night/i)).toBeInTheDocument();
  });

  test('not when the saved settings are the same as today\'s (nothing to choose)', async () => {
    const get = mockUnscored({ contexts: contextsWith(false) });
    mount();
    await screen.findByText(/No sleep data for this night/);
    await waitFor(() => expect(storedReads(get)).toHaveLength(1));
    await act(async () => {});
    expect(queryRecompute()).not.toBeInTheDocument();
  });

  test('not for a caregiver, who also causes no read of the saved row', async () => {
    const get = mockUnscored();
    renderAsCaregiver(
      <Routes><Route path="/children/:id/sleep" element={<SleepDetail />} /></Routes>,
      { kids: [KID], settings: { timezone: 'Australia/Melbourne' }, route: '/children/kid-1/sleep' }
    );
    await screen.findByText(/No sleep data for this night/);
    await act(async () => {});
    expect(queryRecompute()).not.toBeInTheDocument();
    expect(storedReads(get)).toHaveLength(0);
  });

  test('not on an `off` night (tracking is off: nothing is scored either way)', async () => {
    const get = mockUnscored({ status: 'off' });
    mount();
    await screen.findByText(/Sleep tracking is off for this child/);
    await act(async () => {});
    expect(queryRecompute()).not.toBeInTheDocument();
    expect(storedReads(get)).toHaveLength(0);
  });
});

// #361 PR 4a: a FINISHED night whose saved settings differ from today's is shown with the saved ones, and the page
// says so, with a switch to today's. The server decides (it answers `scoring_view` only when that applies); these
// pin what the page does with it: the line for every status but `off` (plan R3), the wording, the switch and its
// requests, that the view is per night and never remembered (plan R5), that the 2-minute refresh keeps it (R9), and
// that a Recompute save takes the page back to its default view (R4). The clock is pinned as in "moving between
// nights", so 2026-08-30 is the newest browsable night (and so the one that is refreshed every 2 minutes).
describe('#361 PR 4a: a finished night shown with the settings it was saved with', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-31T02:00:00Z'));
  });

  const CTX_SAVED = { v: 1, camera_id: 'cam-a', tz: 'Australia/Melbourne', window: { start: '19:30', end: '07:00' }, algo: '1' };
  const CTX_NOW = { ...CTX_SAVED, camera_id: 'cam-b', window: { start: '20:00', end: '07:00' } };
  const view = (applied, extra = {}) => ({
    applied, stored: CTX_SAVED, current: CTX_NOW, camera_names: { stored: 'Bed cam', current: 'Door cam' }, algo_differs: false, ...extra,
  });
  const SAVED_LINE = 'Worked out with the settings this night was saved with (Bed cam, 19:30–07:00, Australia/Melbourne), using today’s detection rules.';
  const TODAY_LINE = 'Showing today’s settings (Door cam, 20:00–07:00, Australia/Melbourne). The saved summary for this night keeps the settings it was saved with.';
  const TO_TODAY = 'Show with today’s settings';
  const TO_SAVED = 'Show with the settings this night was saved with';
  const STORED_VIEW = { ...NIGHT, scoring_view: view('stored') };
  const TODAY_VIEW = { ...NIGHT, onset_at: '2026-08-30 10:10:00', scoring_view: view('current') };

  // Answers by the view the page asks for (`context=current` or the default), plus anything `extra` claims first.
  function mockViews({ auto = STORED_VIEW, current = TODAY_VIEW, extra } = {}) {
    const get = vi.fn((path) => {
      if (path.includes('/sleep/live')) return Promise.resolve({ scope: 'last', night: { night_date: '2026-08-30' } });
      if (path.includes('/sleep/insights')) return Promise.resolve(null);
      if (path.includes('/sleep?nights=')) return Promise.resolve({ nights: STRIP_ROWS });
      const claimed = extra?.(path);
      if (claimed !== undefined) return claimed;
      if (path.includes('context=current')) return Promise.resolve(current);
      if (path.includes('/sleep/')) return Promise.resolve(auto);
      return Promise.resolve(null);
    });
    vi.spyOn(api, 'get').mockImplementation(get);
    return get;
  }
  // The page's own night reads (not ?stored=1, the Recompute preview or a store).
  const nightPaths = (get) => get.mock.calls.map((c) => c[0]).filter((p) => /\/sleep\/\d{4}-\d{2}-\d{2}\?detail=1&context=/.test(p));
  // The 2-minute refresh, captured so a test can fire it (as loadStates.test.jsx does).
  function captureRefresh() {
    const box = { fire: null };
    const realSet = globalThis.setInterval;
    vi.spyOn(globalThis, 'setInterval').mockImplementation((fn, ms, ...a) => {
      if (ms === 2 * 60 * 1000) { box.fire = fn; return 0; }
      return realSet(fn, ms, ...a);
    });
    return box;
  }

  for (const status of ['ok', 'no_data', 'no_sleep', 'empty']) {
    test(`★ a "${status}" night shown with its saved settings says so, with the switch to today's`, async () => {
      mockViews({ auto: { ...STORED_VIEW, status, coverage_minutes: 720 } });
      const { user } = mount();
      expect(await screen.findByText(SAVED_LINE)).toBeInTheDocument();
      // The switch is in the "⋯" menu (UI refresh PR E), for every viewer, and the card says where it went.
      expect(await menuItem(user, TO_TODAY)).toBeInTheDocument();
      expect(screen.getByText(/Switch views in the ⋯ menu/)).toBeInTheDocument();
    });
  }

  test('an `off` night has no line and no switch, even if a server sent the settings (plan R3)', async () => {
    mockViews({ auto: { ...STORED_VIEW, status: 'off' } });
    mount();
    expect(await screen.findByText(/Sleep tracking is off for this child/)).toBeInTheDocument();
    expect(screen.queryByText(SAVED_LINE)).toBeNull();
    expect(screen.queryByRole('menuitem', { name: TO_TODAY, hidden: true })).toBeNull();
  });

  test('a night without `scoring_view` (today\'s settings, or nothing to choose) has no line and no switch', async () => {
    mockViews({ auto: NIGHT });
    mount();
    await screen.findByText('Wake-ups');
    expect(screen.queryByRole('menuitem', { name: TO_TODAY, hidden: true })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: TO_SAVED, hidden: true })).toBeNull();
    expect(screen.queryByText(/Worked out with the settings|Showing today’s settings/)).toBeNull();
  });

  test('★ a saved camera that no longer exists: that is the line, in place of the "No sleep data" text', async () => {
    mockViews({
      auto: {
        ...NIGHT, status: 'no_data', onset_at: null, wake_at: null, coverage_minutes: 0,
        scoring: { source: 'stored', algo: '1', current_algo: '1', algo_differs: false, problem: 'camera_deleted' },
        scoring_view: view('stored', { camera_names: { stored: null, current: 'Door cam' } }),
      },
    });
    const { user } = mount();
    expect(await screen.findAllByText(/The camera this night was measured from no longer exists, so it can’t be worked out with those settings./)).toHaveLength(1);
    expect(screen.queryByText(/No sleep data for this night/)).toBeNull();
    expect(await menuItem(user, TO_TODAY)).toBeInTheDocument();
  });

  // #813 asked that the switch be the same focused element across the change. The switch is a menu item now, and a menu item
  // closes the menu and hands focus back to the "⋯" button (so a keyboard user is not dropped on the page): the thing that
  // must stay put is THAT button, the same element before and after.
  test('the deleted-camera settings switch returns focus to the same ⋯ button after showing today', async () => {
    mockViews({
      auto: {
        ...NIGHT, status: 'no_data', onset_at: null, wake_at: null, coverage_minutes: 0,
        scoring: { problem: 'camera_deleted' }, scoring_view: view('stored'),
      },
    });
    const { user } = mount();
    const menuButton = await screen.findByRole('button', MENU_BUTTON);
    await user.click(await menuItem(user, TO_TODAY));
    expect(await screen.findByText(TODAY_LINE)).toBeInTheDocument();
    expect(screen.getByRole('button', MENU_BUTTON)).toBe(menuButton);
    expect(document.activeElement).toBe(menuButton);
    expect(await menuItem(user, TO_SAVED)).toBeInTheDocument();
  });

  test('a night first worked out under earlier rules says its numbers can differ from the card', async () => {
    mockViews({ auto: { ...NIGHT, scoring_view: view('stored', { algo_differs: true }) } });
    mount();
    expect(await screen.findByText(`${SAVED_LINE} It was first worked out under earlier detection rules, so the numbers can differ from the child’s card.`)).toBeInTheDocument();
  });

  test('★ the switch asks for today\'s settings, and back', async () => {
    const get = mockViews();
    const { user } = mount();
    await user.click(await menuItem(user, TO_TODAY));
    expect(await screen.findByText(TODAY_LINE)).toBeInTheDocument();
    expect(nightPaths(get).at(-1)).toBe('/children/kid-1/sleep/2026-08-30?detail=1&context=current');
    // The numbers are today's too (TODAY_VIEW's 10:10Z is 8:10 pm in Melbourne).
    expect(screen.getByText(/8:10\s*pm/i)).toBeInTheDocument();
    await user.click(await menuItem(user, TO_SAVED));
    expect(await screen.findByText(SAVED_LINE)).toBeInTheDocument();
    expect(nightPaths(get).at(-1)).toBe('/children/kid-1/sleep/2026-08-30?detail=1&context=auto');
  });

  test('a failed switch can be retried from the same button while the saved night stays visible', async () => {
    let currentReads = 0;
    const get = mockViews({
      extra: (path) => {
        if (!path.includes('context=current')) return undefined;
        currentReads += 1;
        return currentReads === 1 ? Promise.reject(new Error('Temporary failure')) : Promise.resolve(TODAY_VIEW);
      },
    });
    const { user } = mount();
    await user.click(await menuItem(user, TO_TODAY));
    expect(await screen.findByText(/Couldn’t refresh this night\. Showing what we had\./i)).toBeInTheDocument();
    expect(screen.getByText(SAVED_LINE)).toBeInTheDocument();
    await user.click(await menuItem(user, TO_TODAY));
    expect(await screen.findByText(TODAY_LINE)).toBeInTheDocument();
    expect(currentReads).toBe(2);
    expect(nightPaths(get).slice(-2)).toEqual([
      '/children/kid-1/sleep/2026-08-30?detail=1&context=current',
      '/children/kid-1/sleep/2026-08-30?detail=1&context=current',
    ]);
  });

  // ★ Plan R5. Without a reset the 08-29 request carries 'current'. With a reset done only by a setState in the reset
  // effect (the plan's literal wording), the same commit's fetch still reads the old value, so ONE 08-29 request goes
  // out with 'current' before the re-render corrects it. And without forgetting the choice, coming back to 08-30
  // would bring 'current' back.
  test('★ the view is per night: no request for another night carries it, and coming back does not restore it', async () => {
    const get = mockViews();
    const { user } = mount();
    await user.click(await menuItem(user, TO_TODAY));
    await screen.findByText(TODAY_LINE);
    await user.click(await screen.findByRole('button', { name: /(Aug 29|29 Aug), score/ }));
    await waitFor(() => expect(nightPaths(get).some((p) => p.includes('/2026-08-29?'))).toBe(true));
    await act(async () => {});
    const for29 = nightPaths(get).filter((p) => p.includes('/2026-08-29?'));
    expect(for29).toEqual(['/children/kid-1/sleep/2026-08-29?detail=1&context=auto']);
    await user.click(screen.getByRole('button', { name: /(Aug 30|30 Aug), score/ }));
    await waitFor(() => expect(nightPaths(get).at(-1)).toBe('/children/kid-1/sleep/2026-08-30?detail=1&context=auto'));
    expect(await screen.findByText(SAVED_LINE)).toBeInTheDocument();
  });

  test('★ the 2-minute refresh keeps the view the page is in', async () => {
    const refresh = captureRefresh();
    const get = mockViews();
    const { user } = mount();
    await user.click(await menuItem(user, TO_TODAY));
    await screen.findByText(TODAY_LINE);
    const before = nightPaths(get).length;
    await act(async () => { refresh.fire(); });
    expect(nightPaths(get).slice(before)).toEqual(['/children/kid-1/sleep/2026-08-30?detail=1&context=current']);
    expect(screen.getByText(TODAY_LINE)).toBeInTheDocument();
  });

  test('★ a Recompute save from today\'s settings takes the page back to its default view (and its refresh with it)', async () => {
    const refresh = captureRefresh();
    const contexts = { stored_state: 'ok', stored: CTX_SAVED, current: CTX_NOW, differs: true, camera_names: { stored: 'Bed cam', current: 'Door cam' } };
    const get = mockViews({
      extra: (path) => {
        if (path.includes('?stored=1')) return Promise.resolve({ night: { ...NIGHT, asleep_minutes: 1 }, locked: false, contexts });
        if (path.includes('context=current&raw=1')) return Promise.resolve({ ...NIGHT, onset_at: '2026-08-30 10:10:00' });
        if (path.includes('store=1')) return Promise.resolve({ ...NIGHT, stored: true });
        return undefined;
      },
    });
    const { user } = mount();
    await user.click(await menuItem(user, TO_TODAY));
    await screen.findByText(TODAY_LINE);
    await user.click(await menuItem(user, /recompute this night/i));
    await user.click(await screen.findByRole('button', { name: /save the new numbers/i }));
    expect(await screen.findByText(SAVED_LINE)).toBeInTheDocument();
    const stores = get.mock.calls.map((c) => c[0]).filter((p) => /[?&]store=1/.test(p));
    expect(stores).toEqual(['/children/kid-1/sleep/2026-08-30?store=1&detail=1']);
    // The view itself is back to the default, not only the night on screen: the next refresh asks for it.
    const before = nightPaths(get).length;
    await act(async () => { refresh.fire(); });
    expect(nightPaths(get).slice(before)).toEqual(['/children/kid-1/sleep/2026-08-30?detail=1&context=auto']);
  });
});

describe('the header', () => {
  test('points back at the child by name', async () => {
    mockSleep();
    mount();
    expect(await screen.findByLabelText('Back to Child B')).toBeTruthy();
  });

  test('still offers a way back when the child has not loaded yet', async () => {
    // `kids` is empty until the context resolves; a back link that rendered nothing would strand
    // someone on a sub-page with no way out.
    mockSleep();
    renderAsAdmin(
      <Routes><Route path="/children/:id/sleep" element={<SleepDetail />} /></Routes>,
      { kids: [], settings: { timezone: 'UTC' }, route: '/children/kid-1/sleep' }
    );
    expect(await screen.findByLabelText('Back to Child')).toBeTruthy();
  });

  test('carries the caveat that this is an estimate', async () => {
    // It is a guide, not a medical measurement, and saying so on the screen is deliberate.
    mockSleep();
    mount();
    expect(await screen.findByText(/not a medical measurement/)).toBeTruthy();
  });
});

describe('what a night lists', () => {
  test('★ an alert is listed against the WAKE it happened during', async () => {
    // Alerts are not a flat list on this screen — each one is attached to the wake whose window
    // contains it (`alertsInRange`). That is the whole value of the section: "she woke at 2:05 and
    // here is the sound that went with it". An alert rendered loose, or against the wrong wake, would
    // tell a parent the wrong story about their night.
    mockSleep({
      night: {
        ...NIGHT,
        wake_count: 1,
        wakes: [{ start_at: '2026-08-30 14:00:00', end_at: '2026-08-30 14:20:00', minutes: 20 }],
        alerts: [{ id: 'a1', type: 'sound', camera_name: 'Nursery', detail: '+9 dB', created_at: '2026-08-30 14:05:00' }],
      },
    });
    const { user } = mount('Australia/Melbourne');
    // Collapsed, the wake advertises how many alerts it carries — that badge is what tells you the
    // row is worth opening, and a wake with no alerts is deliberately not expandable at all.
    const badge = await screen.findByText(/1 alert$/);
    expect(badge).toBeTruthy();
    expect(screen.queryByText(/\+9 dB/), 'the detail waits until the row is opened').toBeNull();

    // The wake row's own button (the page's "⋯" menu button is also collapsed, so "the one collapsed button" no longer works).
    await user.click(badge.closest('button'));
    const row = (await screen.findByText(/\+9 dB/)).closest('.sleep-wakes__alert');
    expect(row, 'the alert sits inside the wake it belongs to').toBeTruthy();
    expect(within(row).getByText(/Nursery/)).toBeTruthy();
  });

  test('#1159: a sound alert shows what its clip was heard to be; nothing else does', async () => {
    // The alert lists already showed this badge; the wake-ups list in a night's detail did not, because its alerts come
    // from a different query. The fixture is hostile: a MOTION alert carrying a stored label (the column exists on every
    // row), a sound alert with an unrecognised label, and one with none must show no badge at all.
    mockSleep({
      night: {
        ...NIGHT,
        wake_count: 1,
        wakes: [{ start_at: '2026-08-30 14:00:00', end_at: '2026-08-30 14:30:00', minutes: 30 }],
        alerts: [
          { id: 'a1', type: 'sound', camera_name: 'Nursery', detail: '+11 dB', created_at: '2026-08-30 14:05:00', audio_label: 'voice' },
          { id: 'a2', type: 'sound', camera_name: 'Nursery', detail: '+12 dB', created_at: '2026-08-30 14:10:00', audio_label: 'cry' },
          { id: 'a3', type: 'motion', camera_name: 'Nursery', detail: '3.1%', created_at: '2026-08-30 14:12:00', audio_label: 'cry' },
          { id: 'a4', type: 'sound', camera_name: 'Nursery', detail: '+13 dB', created_at: '2026-08-30 14:15:00', audio_label: 'other' },
          { id: 'a5', type: 'sound', camera_name: 'Nursery', detail: '+14 dB', created_at: '2026-08-30 14:20:00', audio_label: null },
        ],
      },
    });
    const { user } = mount('Australia/Melbourne');
    await user.click((await screen.findByText(/5 alerts$/)).closest('button'));
    const rowOf = async (detail) => (await screen.findByText(detail)).closest('.sleep-wakes__alert');
    expect(within(await rowOf(/\+11 dB/)).getByText('Talking')).toBeTruthy();
    expect(within(await rowOf(/\+12 dB/)).getByText('Crying')).toBeTruthy();
    expect(within(await rowOf(/3\.1%/)).queryByText('Crying'), 'a motion alert never shows an audio badge').toBeNull();
    expect(within(await rowOf(/\+13 dB/)).queryByText(/Crying|Coughing|Talking/), 'other shows nothing').toBeNull();
    expect(within(await rowOf(/\+14 dB/)).queryByText(/Crying|Coughing|Talking/), 'unlabelled shows nothing').toBeNull();
  });

  test('★ an alert AT THE MOMENT OF WAKING attaches to the morning wake (roadmap §1.5 Gap A)', async () => {
    // Closes the client/server seam: the backend now emits one extra row spanning [wake_at, window_end)
    // for the morning wake itself (sleepAnalysis.js), specifically so an alert firing at the exact
    // instant the child got up has a wake to attach to — previously the wakes[] array only ever held
    // mid-night awakenings, and a wake-up alert at wake_at rendered nowhere. This fixture is shaped
    // exactly like what the fixed backend now sends, not a hand-picked shortcut.
    mockSleep({
      night: {
        ...NIGHT,
        wake_count: 0, // the STORED metric counts only mid-night arousals — deliberately untouched by
        // this fix. The list is one row longer on a night with a real wake_at (see the comment above the
        // morning-wake row in sleepAnalysis.js); the tab count follows wake_count and the extra row is the
        // "Up for the day" row (PR G), so the tab reads "Wake-ups · 0" while the row, and its alert, stay reachable.
        wakes: [{ start_at: '2026-08-30 20:15:00', end_at: '2026-08-30 21:00:00', minutes: 45 }],
        alerts: [{ id: 'a1', type: 'motion', camera_name: 'Nursery', detail: '4.2%', created_at: '2026-08-30 20:15:00' }],
      },
    });
    const { user } = mount('Australia/Melbourne');
    const badge = await screen.findByText(/1 alert$/);
    expect(badge).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Wake-ups · 0' }), 'the morning row is not counted as a wake-up').toBeTruthy();
    expect(within(badge.closest('li')).getByText('Up for the day')).toBeTruthy();

    // The wake row's own button (the page's "⋯" menu button is also collapsed, so "the one collapsed button" no longer works).
    await user.click(badge.closest('button'));
    const row = (await screen.findByText(/4\.2%/)).closest('.sleep-wakes__alert');
    expect(row, 'the wake-up alert sits inside the morning wake it belongs to').toBeTruthy();
  });

  test('an alert outside every wake is not attached to one', async () => {
    // The other half of `alertsInRange`. A 6pm alert, hours before the first wake, must not be
    // pinned to it — that would invent a cause for a wake-up that had nothing to do with it.
    mockSleep({
      night: {
        ...NIGHT,
        wake_count: 1,
        wakes: [{ start_at: '2026-08-30 14:00:00', end_at: '2026-08-30 14:20:00', minutes: 20 }],
        alerts: [{ id: 'a1', type: 'sound', camera_name: 'Nursery', detail: '+9 dB', created_at: '2026-08-30 10:00:00' }],
      },
    });
    mount('Australia/Melbourne');
    await screen.findByText(/Wake-ups · 1/);
    expect(screen.queryByText(/1 alert$/), 'no alert is attributed to this wake').toBeNull();
    expect(screen.queryByText(/\+9 dB/)).toBeNull();
  });

  test('a night with no wakes reports zero rather than leaving the stat blank', async () => {
    // The count is always shown — a blank where "0" belongs reads as a missing measurement rather
    // than an undisturbed night, which is the single best thing this screen can tell you.
    mockSleep({ night: { ...NIGHT, wake_count: 0 } });
    mount();
    const stat = (await screen.findByText('Wake-ups')).closest('.sleep-stat');
    expect(within(stat).getByText('0')).toBeTruthy();
  });

  test('complete coverage stays out of the summary', async () => {
    // The full percentage adds no useful information beside the measured nightly figures.
    mockSleep();
    mount();
    await screen.findByRole('tab', { name: 'Wake-ups · 0' });
    expect(screen.queryByText('Coverage')).toBeNull();
  });

  test('a night with a data gap shows the "No data" legend entry (issue #442)', async () => {
    // hasGap follows the same conditional-legend pattern as hasRoom/hasChildOut — shipped with no
    // test covering either branch (adversarial review finding).
    mockSleep({
      night: { ...NIGHT, segments: [{ state: 'gap', from_at: NIGHT.onset_at, to_at: NIGHT.wake_at, minutes: 5 }] },
    });
    mount();
    expect(await screen.findByText('No data')).toBeTruthy();
  });

  test('...and is absent on an ordinary night with no gap', async () => {
    mockSleep({
      night: { ...NIGHT, segments: [{ state: 'asleep', from_at: NIGHT.onset_at, to_at: NIGHT.wake_at, minutes: 5 }] },
    });
    mount();
    await screen.findByText('Wake-ups');
    expect(screen.queryByText('No data')).toBeNull();
  });

  // Timeline legibility (design v3.1): each state is a different SHAPE as well as a colour. The sizes are CSS (not pinned here, a
  // pixel pin rejects equivalent CSS and misses real rendering); what is observable in the DOM is that the stirring and awake
  // segments are drawn as their own elements, the legend has a swatch for each carrying the same class (so the swatch can take
  // the same shape), and room-activity markers live inside the bar wrapper whose class makes room for them.
  test('the timeline draws stirring and awake as their own segments, and the legend has a swatch for each', async () => {
    const seg = (state, from, to) => ({ state, from_at: from, to_at: to, minutes: 5 });
    mockSleep({
      night: {
        ...NIGHT,
        segments: [
          seg('asleep', '2026-08-30 09:30:00', '2026-08-30 10:00:00'), seg('stir', '2026-08-30 10:00:00', '2026-08-30 10:02:00'),
          seg('asleep', '2026-08-30 10:02:00', '2026-08-30 11:00:00'), seg('wake', '2026-08-30 11:00:00', '2026-08-30 11:10:00'),
        ],
      },
    });
    const { container } = mount();
    await screen.findByText('Wake-ups');
    const bar = container.querySelector('.sleep-tl__bar');
    expect(bar.querySelectorAll('.sleep-seg--stir').length, 'one stirring segment').toBe(1);
    expect(bar.querySelectorAll('.sleep-seg--wake').length, 'one awake segment').toBe(1);
    const legend = container.querySelector('.sleep-legend');
    expect(legend.querySelector('.sleep-legend__sw.sleep-seg--stir'), 'a stirring swatch').toBeTruthy();
    expect(legend.querySelector('.sleep-legend__sw.sleep-seg--wake'), 'an awake swatch').toBeTruthy();
  });

  test('★ moving over a room-activity marker does not show the bar\'s sleep-status tooltip (the markers sit inside the hover wrapper)', async () => {
    // jsdom has no layout, and the hover handler bails out on a zero-width bar, so give the wrapper a real width.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 300, bottom: 30, width: 300, height: 30, x: 0, y: 0, toJSON() {} });
    mockSleep({ night: { ...NIGHT, visits: [{ type: 'visitor', start_at: '2026-08-30 12:00:00', end_at: '2026-08-30 12:05:00' }] } });
    const { container } = mount();
    await screen.findByText('Wake-ups');
    const wrap = container.querySelector('.sleep-tl__barwrap');
    fireEvent.mouseMove(wrap.querySelector('.sleep-tl__bar'), { clientX: 100 });
    expect(container.querySelector('.sleep-tl__tip'), 'over the bar the tooltip shows (so the test can tell)').toBeTruthy();
    fireEvent.mouseMove(wrap.querySelector('.sleep-tl__visit'), { clientX: 150 });
    expect(container.querySelector('.sleep-tl__tip'), 'over a marker it is cleared, not moved').toBeNull();
    fireEvent.mouseMove(wrap.querySelector('.sleep-tl__bar'), { clientX: 120 });
    expect(container.querySelector('.sleep-tl__tip'), 'and back on the bar it returns').toBeTruthy();
  });

  test('room-activity markers are inside the bar wrapper, which makes room for them; with none the wrapper does not', async () => {
    mockSleep({ night: { ...NIGHT, visits: [{ type: 'visitor', start_at: '2026-08-30 12:00:00', end_at: '2026-08-30 12:05:00' }] } });
    const withVisit = mount();
    await screen.findByText('Wake-ups');
    const wrap = withVisit.container.querySelector('.sleep-tl__barwrap');
    expect(wrap.classList.contains('sleep-tl__barwrap--room')).toBe(true);
    expect(wrap.querySelectorAll('.sleep-tl__visits .sleep-tl__visit').length).toBe(1);
    withVisit.unmount();
    mockSleep();
    const none = mount();
    await screen.findByText('Wake-ups');
    const plain = none.container.querySelector('.sleep-tl__barwrap');
    expect(plain.classList.contains('sleep-tl__barwrap--room')).toBe(false);
    expect(plain.querySelector('.sleep-tl__visits')).toBeNull();
  });

  test('★ a live night measures coverage against elapsed time and hides the complete-coverage line', async () => {
    // Against the full window, a live night would report ~50% coverage at midnight and look broken.
    // `as_of` is what makes the number honest while the night is still running.
    mockSleep({
      night: {
        ...NIGHT, in_progress: true, wake_at: null,
        as_of: '2026-08-30 15:00:00', coverage_minutes: 360,
      },
    });
    mount();
    await screen.findByRole('tab', { name: 'Wake-ups · 0' });
    expect(screen.queryByText('Coverage')).toBeNull();
  });
});

// #365: the temperature insight shows no verdict until BOTH groups (cooler, warmer) have enough nights.
// The server decides (verdict 'not_enough_nights' + min_group_nights); this is what the card does with it.
describe('★ the temperature insight with too few nights in a group (#365)', () => {
  const half = (nights, avg_temp, avg_wakes) => ({ nights, avg_temp, avg_wakes, avg_asleep_minutes: 600 });
  const base = {
    status: 'ok', nights_analyzed: 21, min_group_nights: 10, temp_wake_r: 1, temp_asleep_r: -1, temp_spread: 2,
    overall: { avg_temp: 21, min_temp: 20, max_temp: 22, avg_humidity: null },
  };
  const mountAs = (who) =>
    renderAs(who, <Routes><Route path="/children/:id/sleep" element={<SleepDetail />} /></Routes>,
      { kids: [KID], settings: { timezone: 'Australia/Melbourne' }, route: '/children/kid-1/sleep' });

  test('says "not enough nights yet" with the counts, and shows no verdict or comparison, for both roles', async () => {
    await forEachRole(async (_name, who) => {
      mockSleep({ insights: { ...base, verdict: 'not_enough_nights', cooler: half(9, 19, 1), warmer: half(10, 22, 6) } });
      const { unmount } = mountAs(who);
      const card = (await screen.findByText(/Not enough nights yet/)).closest('.sleep-insight');
      expect(card.textContent).toMatch(/needs 10 of each/);
      expect(card.textContent).toMatch(/9 cooler and 10 warmer/);
      expect(within(card).queryByText(/tend to mean more wake-ups|saw fewer wake-ups|No clear link/)).toBeNull();
      expect(within(card).queryByText(/Cooler nights/), 'no averages to read as a finding').toBeNull();
      unmount();
      vi.restoreAllMocks();
    });
  });

  // A group with NO nights arrives as null, not as { nights: 0 } (sleepAnalysis.js: `cool.length ? half(cool) :
  // null`). That is reachable: most nights at the median and a few a degree above it give an empty cooler group
  // and no 'flat'. The card must print 0 for the missing half and the real count for the other, and still show
  // nothing to compare. Both null cannot come with this verdict from today's server (a one-degree spread puts a
  // night on at least one side of the median), but the card should not depend on that. Admin only: the role
  // does not reach this branch, and the test above already runs it for both roles.
  const expectCountsOnly = async (groups, counts) => {
    mockSleep({ insights: { ...base, verdict: 'not_enough_nights', ...groups } });
    mount();
    const card = (await screen.findByText(/Not enough nights yet/)).closest('.sleep-insight');
    expect(card.textContent).toMatch(/needs 10 of each/);
    expect(card.textContent).toMatch(counts);
    expect(card.querySelector('.sleep-insight__cmp'), 'no comparison columns').toBeNull();
    expect(within(card).queryByText(/Cooler nights|Warmer nights|wake-ups avg|°C/), 'no averages to read as a finding').toBeNull();
    expect(within(card).queryByText(/tend to mean more wake-ups|saw fewer wake-ups|No clear link/)).toBeNull();
  };

  test('a missing cooler group (null) counts as 0 nights, next to the real warmer count, with no comparison', async () => {
    await expectCountsOnly({ cooler: null, warmer: half(7, 22, 6) }, /so far 0 cooler and 7 warmer\./);
  });

  test('a missing warmer group (null) counts as 0 nights, next to the real cooler count, with no comparison', async () => {
    await expectCountsOnly({ cooler: half(4, 19, 1), warmer: null }, /so far 4 cooler and 0 warmer\./);
  });

  test('both groups missing (null) count as 0 and 0, with no comparison', async () => {
    await expectCountsOnly({ cooler: null, warmer: null }, /so far 0 cooler and 0 warmer\./);
  });

  test('at the minimum the same card shows the verdict and the comparison as before', async () => {
    await forEachRole(async (_name, who) => {
      mockSleep({ insights: { ...base, verdict: 'warm_more_wakes', cooler: half(10, 19, 1), warmer: half(10, 22, 6) } });
      const { unmount } = mountAs(who);
      expect(await screen.findByText(/Warmer nights tend to mean more wake-ups/)).toBeTruthy();
      expect(screen.getByText(/Cooler nights/)).toBeTruthy();
      expect(screen.queryByText(/Not enough nights yet/)).toBeNull();
      unmount();
      vi.restoreAllMocks();
    });
  });
});

describe('#365 temperature hints sensitive to one night', () => {
  const half = (nights, avg_wakes) => ({ nights, avg_temp: 20, avg_wakes, avg_asleep_minutes: 600 });
  for (const direction of ['more', 'fewer']) {
    test(`unstable ${direction} shows the exact hint and evidence without comparison columns`, async () => {
      mockSleep({ insights: {
        status: 'ok', nights_analyzed: 21, verdict: 'unstable', direction,
        cooler: half(10, 2), warmer: half(10, direction === 'more' ? 4 : 1),
        overall: { avg_humidity: null },
      } });
      mount();
      const body = await screen.findByText(new RegExp(`There is a hint that warmer nights go with ${direction} wake-ups`));
      const card = body.closest('.sleep-insight');
      expect(body.textContent).toContain('but it does not hold up if a single night is left out, so it is not reported as a pattern yet.');
      expect(card.querySelector('.sleep-insight__cmp')).toBeNull();
      expect(within(card).getByText('Based on 21 tracked nights (10 cooler, 10 warmer).')).toBeTruthy();
    });
  }

  test('a directional headline shows both group counts in the footer', async () => {
    mockSleep({ insights: {
      status: 'ok', nights_analyzed: 21, verdict: 'warm_more_wakes',
      cooler: half(10, 2), warmer: half(10, 4), overall: { avg_humidity: null },
    } });
    mount();
    const card = (await screen.findByText(/Warmer nights tend to mean more wake-ups/)).closest('.sleep-insight');
    expect(within(card).getByText(/Based on 21 tracked nights \(10 cooler, 10 warmer\)\./)).toBeTruthy();
  });
});

// --- #907: the saved frame of a bed transition, from a Room activity row ------------------------------------------
//
// Pictures here are never real photographs. The viewer is only ever pointed at a URL; jsdom does not load images, so
// what is asserted is WHICH url the viewer was given, not what it shows.
describe('#907 framesForVisit: which saved frames belong on a Room activity row', () => {
  // A row from 15:00 to 15:05 (naive UTC, as the server sends it). The slack is 60 s at each end, both inclusive.
  const VISIT = { start_at: '2026-08-30 15:00:00', end_at: '2026-08-30 15:05:00', minutes: 5, type: 'room' };
  const frame = (id, at, type = 'out_of_bed') => ({ id, type, at });
  const ids = (frames) => frames.map((f) => f.id);

  test('★ a frame exactly 60 s before the start and exactly 60 s after the end match; 61 s either side do not', () => {
    // Each edge on its own, so a slack changed to 59 s fails on the "60 s matches" half and one changed to
    // 61 s fails on the "61 s does not" half, at BOTH ends.
    expect(ids(framesForVisit([frame(1, '2026-08-30 14:59:00')], VISIT))).toEqual([1]);
    expect(ids(framesForVisit([frame(2, '2026-08-30 14:58:59')], VISIT))).toEqual([]);
    expect(ids(framesForVisit([frame(3, '2026-08-30 15:06:00')], VISIT))).toEqual([3]);
    expect(ids(framesForVisit([frame(4, '2026-08-30 15:06:01')], VISIT))).toEqual([]);
  });

  test('a row with no end_at is matched around its start_at alone', () => {
    const open = { start_at: '2026-08-30 15:00:00', minutes: 1, type: 'room' };
    expect(ids(framesForVisit([frame(1, '2026-08-30 15:01:00')], open))).toEqual([1]);
    expect(ids(framesForVisit([frame(2, '2026-08-30 15:01:01')], open))).toEqual([]);
    expect(ids(framesForVisit([frame(3, '2026-08-30 14:59:00')], open))).toEqual([3]);
  });

  test('★ a row that spans two frames gets both, earliest first, whatever order they arrive in', () => {
    const got = framesForVisit([frame(9, '2026-08-30 15:04:10', 'into_bed'), frame(8, '2026-08-30 15:01:30')], VISIT);
    expect(ids(got)).toEqual([8, 9]);
  });

  test('★ several frames around one visit: only the ones near it, so a wrong match is visible', () => {
    const around = [
      frame(1, '2026-08-30 14:40:00'), // long before
      frame(2, '2026-08-30 14:58:00'), // 2 min before: outside
      frame(3, '2026-08-30 14:59:30'), // inside the slack
      frame(4, '2026-08-30 15:03:00'), // inside the row
      frame(5, '2026-08-30 15:06:30'), // just past the slack
      frame(6, '2026-08-30 16:30:00'), // long after
    ];
    expect(ids(framesForVisit(around, VISIT))).toEqual([3, 4]);
  });

  test('a row with none, an empty list, or no list at all, returns an empty list', () => {
    expect(framesForVisit([frame(1, '2026-08-30 12:00:00')], VISIT)).toEqual([]);
    expect(framesForVisit([], VISIT)).toEqual([]);
    expect(framesForVisit(undefined, VISIT)).toEqual([]);
  });
});

describe('#907 the saved frame on a Room activity row (expands like a wake-up row)', () => {
  // Two rows in one night: 15:00 (Melbourne 01:00) with a frame, 17:00 (03:00) without. Melbourne is UTC+10.
  const withFrames = (transition_frames) => ({
    ...NIGHT,
    visits: [
      { start_at: '2026-08-30 15:00:00', end_at: '2026-08-30 15:05:00', minutes: 5, type: 'child_out' },
      { start_at: '2026-08-30 17:00:00', end_at: '2026-08-30 17:02:00', minutes: 2, type: 'room' },
    ],
    ...(transition_frames === undefined ? {} : { transition_frames }),
  });
  // The same words are also in the timeline legend, so pick the row's own tag.
  // The common kind ("Movement outside the bed") is a dot whose name and title carry the words, not a chip (UI refresh PR H), so its row
  // is found by that title; the less common "Out of bed" row still has its chip.
  const rowOf = (text) => (text === 'Movement outside the bed'
    ? screen.getAllByTitle(text)[0].closest('li')
    // The chip's text is "Out" plus a visually-hidden-on-a-narrow-phone " of bed" span (so the row fits 320px), so find it by its own text.
    : screen.getAllByText('Out', { selector: '.sleep-visit-tag' })[0].closest('li'));
  // A row with a frame is a button (aria-expanded) and the frame lies underneath it once open.
  const expand = async (user, text) => user.click(within(rowOf(text)).getByRole('button', { expanded: false }));

  test('★ only a row with a frame expands; its frame shows once opened and opens that frame', async () => {
    mockSleep({ night: withFrames([{ id: 42, type: 'out_of_bed', at: '2026-08-30 15:00:20' }]) });
    const { user } = mount();
    fireEvent.click(await screen.findByRole('tab', { name: /Room activity/ }));

    // Closed: nothing to click but the head, and the frame is not even rendered (so no image is fetched).
    expect(screen.queryByRole('button', { name: /Show the frame/ })).toBeNull();
    expect(rowOf('Out of bed').querySelector('img')).toBeNull();
    const head = within(rowOf('Out of bed')).getByRole('button');
    expect(head.getAttribute('aria-expanded')).toBe('false');
    // The row with no frame is a plain line: no button, no arrow.
    expect(within(rowOf('Movement outside the bed')).queryByRole('button'), 'the row with no frame').toBeNull();
    expect(rowOf('Movement outside the bed').querySelector('svg.sleep-wakes__chev')).toBeNull();

    await user.click(head);
    expect(head.getAttribute('aria-expanded')).toBe('true');
    expect(within(rowOf('Out of bed')).getByRole('button', { name: /Show the frame from 1:00 am AEST \(got out of bed\)/ })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Show the frame/ })).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();

    // Closing the row hides it again.
    await user.click(head);
    expect(screen.queryByRole('button', { name: /Show the frame/ })).toBeNull();
    await user.click(head);

    // Re-queried: closing the row unmounted the first button.
    await user.click(within(rowOf('Out of bed')).getByRole('button', { name: /Show the frame/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Bed transition · 1:00 am AEST/)).toBeTruthy();
    expect(within(dialog).getByText(/Got out of bed/)).toBeTruthy();
    expect(dialog.querySelector('img.image-preview').getAttribute('src')).toContain('/cameras/bed-transitions/42/snapshot');
  });

  test('★ the viewer image is the URL api.url() builds for the snapshot path, not the bare path', async () => {
    // WHY: a bare <img src="/cameras/..."> carries no media token, so on a real install the browser would be
    // refused (401) and the person would see a broken picture; the sign-in protection is exactly what makes the
    // frame unreachable without it. The earlier test only checked the path is CONTAINED in src, which a bare path
    // also satisfies. Here api.url returns a recognisable token URL and the src must be exactly that.
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}?token=media-token`);
    mockSleep({ night: withFrames([{ id: 42, type: 'out_of_bed', at: '2026-08-30 15:00:20' }]) });
    const { user } = mount();
    fireEvent.click(await screen.findByRole('tab', { name: /Room activity/ }));
    await expand(user, 'Out of bed');
    // The thumbnail under the row goes through api.url() as well, for the same reason.
    expect(rowOf('Out of bed').querySelector('img').getAttribute('src'))
      .toBe('http://host/cameras/bed-transitions/42/snapshot?token=media-token');
    await user.click(await screen.findByRole('button', { name: /Show the frame/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelector('img.image-preview').getAttribute('src'))
      .toBe('http://host/cameras/bed-transitions/42/snapshot?token=media-token');
  });

  test('★ a "Movement outside the bed" row expands too, not only an "Out of bed" row', async () => {
    // WHY: the issue wants the frame on both kinds of row. The other tests put the frame on the child_out row, so
    // a rule that only made those expandable would pass them. Here the frame sits within 60 s of the room-kind row
    // (17:00 to 17:02; the frame is 30 s after its end) and nowhere near the child_out row.
    mockSleep({ night: withFrames([{ id: 77, type: 'into_bed', at: '2026-08-30 17:02:30' }]) });
    const { user } = mount();
    fireEvent.click(await screen.findByRole('tab', { name: /Room activity/ }));
    expect(within(rowOf('Out of bed')).queryByRole('button'), 'the other row is a plain line').toBeNull();
    await expand(user, 'Movement outside the bed');
    const button = within(rowOf('Movement outside the bed')).getByRole('button', { name: /Show the frame from 3:02 am AEST \(got into bed\)/ });

    await user.click(button);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelector('img.image-preview').getAttribute('src')).toContain('/cameras/bed-transitions/77/snapshot');
  });

  test('★ an open viewer survives the live night\'s 2-minute refresh (a new night object, same content)', async () => {
    // WHY: only the latest night is polled, and the refresh replaces `night` with a fresh object. The viewer's state
    // is the frame itself, kept in NightContent; if it were reset when `night` changes, a picture someone is
    // looking at would vanish every two minutes. The mock returns a NEW object per call so the refresh really
    // changes identity, and the request count proves a refresh happened.
    vi.useFakeTimers();
    const TZ = 'Australia/Melbourne';
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const fresh = () => ({ ...withFrames([{ id: 42, type: 'out_of_bed', at: '2026-08-30 15:00:20' }]), night_date: today, in_progress: true });
    const get = mockSleep({ live: { scope: 'tonight', night: { night_date: today } }, night: fresh });
    const detailCalls = () => get.mock.calls.filter(([p]) => p.includes('/sleep/') && !p.includes('live') && !p.includes('insights')).length;
    const settle = async () => { for (let i = 0; i < 6; i += 1) await vi.advanceTimersByTimeAsync(1); };
    mount(TZ);
    await settle();

    // Open the row, then the viewer. The row's own open state must survive the refresh too (checked below).
    fireEvent.click(within(rowOf('Out of bed')).getByRole('button', { expanded: false }));
    fireEvent.click(screen.getByRole('button', { name: /Show the frame/ }));
    await settle();
    const img = () => screen.getByRole('dialog').querySelector('img.image-preview').getAttribute('src');
    const srcBefore = img();
    expect(srcBefore).toContain('/cameras/bed-transitions/42/snapshot');
    const callsBefore = detailCalls();

    await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    await settle();
    expect(detailCalls(), 'the page refreshed its night').toBeGreaterThan(callsBefore);
    expect(screen.getByRole('dialog'), 'the viewer is still open').toBeTruthy();
    expect(img()).toBe(srcBefore);
    expect(within(rowOf('Out of bed')).getByRole('button', { expanded: true }), 'and so is the row').toBeTruthy();
  });

  test('★ Escape closes the viewer and focus goes back to the button that opened it', async () => {
    mockSleep({ night: withFrames([{ id: 42, type: 'out_of_bed', at: '2026-08-30 15:00:20' }]) });
    const { user } = mount();
    fireEvent.click(await screen.findByRole('tab', { name: /Room activity/ }));
    await expand(user, 'Out of bed');
    const button = await screen.findByRole('button', { name: /Show the frame/ });
    await user.click(button);
    await screen.findByRole('dialog');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(button);
  });

  test('a row spanning two frames lists two, and each opens its own', async () => {
    mockSleep({
      night: withFrames([
        { id: 5, type: 'out_of_bed', at: '2026-08-30 15:00:20' },
        { id: 6, type: 'into_bed', at: '2026-08-30 15:04:40' },
      ]),
    });
    const { user } = mount();
    fireEvent.click(await screen.findByRole('tab', { name: /Room activity/ }));
    await expand(user, 'Out of bed');
    const buttons = within(rowOf('Out of bed')).getAllByRole('button', { name: /Show the frame/ });
    expect(buttons).toHaveLength(2);
    await user.click(buttons[1]);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelector('img.image-preview').getAttribute('src')).toContain('/cameras/bed-transitions/6/snapshot');
    expect(within(dialog).getByText(/Got into bed/)).toBeTruthy();
  });

  test('★ a payload without transition_frames (an older server) renders plain rows and no error', async () => {
    mockSleep({ night: withFrames(undefined) });
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: /Room activity/ }));
    expect(rowOf('Out of bed')).toBeTruthy();
    expect(within(rowOf('Out of bed')).queryByRole('button')).toBeNull();
    expect(screen.queryByText(/the row opens to show it/i), 'and no explanation of an arrow that is not there').toBeNull();
    expect(screen.queryByText(/could not load|couldn.t load/i)).toBeNull();
  });

  test('★ an open row whose frames disappear in a refresh keeps no empty detail box', () => {
    // WHY: the live night is re-read every two minutes and a frame can vanish (retention, a cleared folder). The
    // row's own open state lives in VisitItem, so without the `expandable` guard it would stay "open" and draw an
    // empty bordered list under a head that is no longer a button.
    const visit = { start_at: '2026-08-30 15:00:00', end_at: '2026-08-30 15:05:00', minutes: 5, type: 'child_out' };
    const fmtTime = () => '1:00 am';
    const frame = { id: 42, type: 'out_of_bed', at: '2026-08-30 15:00:20' };
    const { container, rerender } = render(<VisitItem visit={visit} frames={[frame]} fmtTime={fmtTime} onShowFrame={() => {}} />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(container.querySelector('.sleep-wakes__alerts')).not.toBeNull();

    rerender(<VisitItem visit={visit} frames={[]} fmtTime={fmtTime} onShowFrame={() => {}} />);
    expect(container.querySelector('.sleep-wakes__alerts'), 'no empty detail list').toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  test('★ a row inserted BEFORE an open one does not take over its open state (rows keep their own)', async () => {
    // WHY: rows were keyed by position, so when a refresh put a new earlier row at index 0 the open state stayed at
    // index 0 and moved onto the new row, closing the one the person was looking at. They are now keyed by start
    // time and type. The first call returns one row; every later call returns an extra earlier row as well.
    vi.useFakeTimers();
    const TZ = 'Australia/Melbourne';
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    let phase = 1;
    const fresh = () => ({
      ...NIGHT,
      night_date: today,
      in_progress: true,
      visits: [
        ...(phase === 2 ? [{ start_at: '2026-08-30 14:00:00', end_at: '2026-08-30 14:02:00', minutes: 2, type: 'room' }] : []),
        { start_at: '2026-08-30 15:00:00', end_at: '2026-08-30 15:05:00', minutes: 5, type: 'child_out' },
      ],
      transition_frames: [
        ...(phase === 2 ? [{ id: 41, type: 'into_bed', at: '2026-08-30 14:01:00' }] : []),
        { id: 42, type: 'out_of_bed', at: '2026-08-30 15:00:20' },
      ],
    });
    mockSleep({ live: { scope: 'tonight', night: { night_date: today } }, night: fresh });
    const settle = async () => { for (let i = 0; i < 6; i += 1) await vi.advanceTimersByTimeAsync(1); };
    mount(TZ);
    await settle();
    fireEvent.click(within(rowOf('Out of bed')).getByRole('button', { expanded: false }));
    expect(within(rowOf('Out of bed')).getByRole('button', { expanded: true })).toBeTruthy();

    phase = 2;
    await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    await settle();
    expect(within(rowOf('Movement outside the bed')).getByRole('button', { expanded: false }), 'the new row is closed').toBeTruthy();
    expect(within(rowOf('Out of bed')).getByRole('button', { expanded: true }), 'the row being looked at stays open').toBeTruthy();
  });

  test('an empty list is the same as none', async () => {
    mockSleep({ night: withFrames([]) });
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: /Room activity/ }));
    expect(within(rowOf('Out of bed')).queryByRole('button')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// UI refresh PR E: the frame at the top of the page. Header "⋯" menu (Recompute and the settings switch moved into it), a
// band-coloured line under the header, "Night of <date>" with a calendar button, and the seven-night strip that replaced
// the previous / next arrows. The clock is pinned for the whole group (as in "moving between nights"): the strip's window
// and the picker's range come from the real date, and the fixtures are fixed dates.
// ---------------------------------------------------------------------------------------------------------------------
describe('UI refresh PR E: the frame', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-31T02:00:00Z'));
  });

  const mountCaregiver = () => renderAsCaregiver(
    <Routes><Route path="/children/:id/sleep" element={<SleepDetail />} /></Routes>,
    { kids: [KID], settings: { timezone: 'Australia/Melbourne' }, route: '/children/kid-1/sleep' }
  );
  const CTX_SAVED = { v: 1, camera_id: 'cam-a', tz: 'Australia/Melbourne', window: { start: '19:30', end: '07:00' }, algo: '1' };
  const CTX_NOW = { ...CTX_SAVED, camera_id: 'cam-b' };
  const VIEWED = {
    ...NIGHT,
    scoring_view: { applied: 'stored', stored: CTX_SAVED, current: CTX_NOW, camera_names: { stored: 'Bed cam', current: 'Door cam' }, algo_differs: false },
  };
  const stripGroup = () => screen.queryByRole('group', { name: 'Recent nights' });
  const stripItems = () => within(stripGroup()).getAllByRole('button');
  const stripBar = (btn) => btn.querySelector('.sleep-strip__bar').className;
  const bandLineClass = () => document.querySelector('.app-header')?.className;
  const scored = (score, extra = {}) => ({ score, band: 'fair', early_estimate: false, version: 2, provisional: false, low_confidence: false,
    low_confidence_reasons: [], capped_by: null, unwatched_minutes: 0, components: [], ...extra });

  describe('switching to another child', () => {
    // The page stays mounted when the route moves to another child, and /sleep/live has to answer before the newest night is known
    // again. Held in plain state, the new child spent that time with the PREVIOUS child's newest night, so its strip rows were drawn
    // against the wrong night (review of PR #1061).
    test('★ the strip never draws the new child’s rows against the previous child’s newest night', async () => {
      const KID2 = { id: 'kid-2', name: 'Child C' };
      let releaseLive;
      vi.spyOn(api, 'get').mockImplementation((path) => {
        if (path.includes('/children/kid-2/sleep/live')) return new Promise((resolve) => { releaseLive = () => resolve({ scope: 'last', night: { night_date: '2026-09-02' } }); });
        if (path.includes('/sleep/live')) return Promise.resolve({ scope: 'last', night: { night_date: '2026-08-30' } });
        if (path.includes('/sleep/insights')) return Promise.resolve(null);
        if (path.includes('/children/kid-2/sleep?nights=')) return Promise.resolve({ nights: [{ night_date: '2026-08-28', score: scored(61) }, { night_date: '2026-08-27', score: scored(62) }] });
        if (path.includes('/sleep?nights=')) return Promise.resolve({ nights: STRIP_ROWS });
        if (path.includes('/sleep/')) return Promise.resolve(NIGHT);
        return Promise.resolve(null);
      });
      const { user } = renderAsAdmin(
        <><Link to="/children/kid-2/sleep">other child</Link><Routes><Route path="/children/:id/sleep" element={<SleepDetail />} /></Routes></>,
        { kids: [KID, KID2], settings: { timezone: 'Australia/Melbourne' }, route: '/children/kid-1/sleep' }
      );
      await screen.findByRole('group', { name: 'Recent nights' });
      expect(stripItems()).toHaveLength(7);

      await user.click(screen.getByRole('link', { name: 'other child' }));
      // The new child's live night has not answered: no newest night is known, so no strip (not child 1's, and not child 2's rows
      // drawn against child 1's 2026-08-30: its rows are older than that, so the old code DID draw them), and no calendar either.
      await act(async () => {});
      expect(stripGroup()).toBeNull();
      expect(screen.queryByLabelText('Pick a night')).toBeNull();

      await act(async () => { releaseLive(); });
      await screen.findByRole('group', { name: 'Recent nights' });
      expect(stripItems().map((b) => b.getAttribute('aria-label')).at(-1)).toMatch(/(Sep\w* 2|2 Sep\w*), no score/);
      expect(stripItems().map((b) => b.getAttribute('aria-label')).some((l) => /(Aug 28|28 Aug), score 61/.test(l))).toBe(true);
      expect(screen.getByLabelText('Pick a night').getAttribute('max')).toBe('2026-09-02');
    });
  });

  describe('the "⋯" menu', () => {
    test('★ an admin on an ordinary night has a menu with Recompute in it, and nothing else', async () => {
      mockSleep();
      const { user } = mount();
      await user.click(await screen.findByRole('button', MENU_BUTTON));
      expect(screen.getAllByRole('menuitem').map((i) => i.textContent.trim())).toEqual(['Recompute this night']);
    });

    test('★ with a settings view on offer the menu also holds the switch, in the wording the card had', async () => {
      mockSleep({ night: VIEWED });
      const { user } = mount();
      await user.click(await screen.findByRole('button', MENU_BUTTON));
      expect(screen.getAllByRole('menuitem').map((i) => i.textContent.trim()))
        .toEqual(['Show with today’s settings', 'Recompute this night']);
    });

    test('★ a caregiver with nothing to choose from gets NO "⋯" button at all', async () => {
      mockSleep();
      mountCaregiver();
      await screen.findByText('Wake-ups');
      await act(async () => {});
      expect(screen.queryByRole('button', MENU_BUTTON)).toBeNull();
    });

    test('★ a caregiver can still switch settings view (it was never admin-only): the menu holds that and not Recompute', async () => {
      mockSleep({ night: VIEWED });
      const { user } = mountCaregiver();
      await user.click(await screen.findByRole('button', MENU_BUTTON));
      expect(screen.getAllByRole('menuitem').map((i) => i.textContent.trim())).toEqual(['Show with today’s settings']);
    });

    test('no menu on a night with tracking off, nor on the night in progress (nothing to recompute, nothing to switch)', async () => {
      for (const [night, text] of [[{ ...NIGHT, status: 'off' }, /tracking is off/], [{ ...NIGHT, in_progress: true }, 'Wake-ups']]) {
        mockSleep({ night });
        const { unmount } = mount();
        await screen.findByText(text);
        await act(async () => {});
        expect(screen.queryByRole('button', MENU_BUTTON)).toBeNull();
        unmount();
        vi.restoreAllMocks();
      }
    });

    test('★ no menu while Recompute is not offered on a night today\'s settings cannot score (it asks first)', async () => {
      // An admin on a no_data night: the item appears only once its own read finds usable, differing saved settings.
      // Here that read says "same settings", so the menu must never appear.
      mockSleep({
        night: (path) => (path.includes('?stored=1')
          ? { night: NIGHT, locked: false, contexts: { stored_state: 'ok', stored: CTX_SAVED, current: CTX_SAVED, differs: false } }
          : { ...NIGHT, status: 'no_data', onset_at: null, wake_at: null, coverage_minutes: 0 }),
      });
      mount();
      await screen.findByText(/No sleep data for this night/);
      await act(async () => {});
      expect(screen.queryByRole('button', MENU_BUTTON)).toBeNull();
    });

    test('choosing Recompute closes the menu and opens its dialog', async () => {
      mockSleep({ night: (path) => (path.includes('?stored=1') ? { night: { ...NIGHT, asleep_minutes: 1 }, locked: false } : NIGHT) });
      const { user } = mount();
      await user.click(await menuItem(user, /recompute this night/i));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
      expect(screen.getByRole('button', MENU_BUTTON).getAttribute('aria-expanded')).toBe('false');
    });

    test('★ a failed read is told on the PAGE, since the menu has closed by then', async () => {
      // The menu closes on choosing, so an error shown inside it would be gone before it could be read.
      mockSleep({ night: (path) => (path.includes('?stored=1') ? Promise.reject(new Error('Could not reach the server')) : NIGHT) });
      const { user } = mount();
      await user.click(await menuItem(user, /recompute this night/i));
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain('Could not reach the server');
      expect(alert.closest('[role="menu"]')).toBeNull();
    });

    test('keyboard: Enter on the button opens it, Escape closes it and focus returns to the button', async () => {
      mockSleep();
      const { user } = mount();
      const btn = await screen.findByRole('button', MENU_BUTTON);
      btn.focus();
      await user.keyboard('{Enter}');
      expect(btn.getAttribute('aria-expanded')).toBe('true');
      expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: /recompute this night/i }));
      await user.keyboard('{Escape}');
      expect(btn.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(btn);
    });

    test('★ choosing the Recompute item (which another component owns) closes the menu', async () => {
      // Its item is portaled into the menu by RecomputeNight, which is not a React child of the menu: a click handler on the
      // menu's React tree would never hear it. This pins the whole path, page and all.
      mockSleep({ night: (path) => (path.includes('?stored=1') ? Promise.reject(new Error('nope')) : NIGHT) });
      const { user } = mount();
      const btn = await screen.findByRole('button', MENU_BUTTON);
      await user.click(btn);
      expect(btn.getAttribute('aria-expanded')).toBe('true');
      await user.click(await screen.findByRole('menuitem', { name: /recompute this night/i }));
      expect(btn.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(btn);
    });
  });

  describe('the band line under the header', () => {
    test('★ follows the band of the night on screen: the band with a score, neutral ("early") for an early estimate', async () => {
      mockSleep({
        night: (path) => {
          if (path.includes('2026-08-29')) return { ...NIGHT, night_date: '2026-08-29', score: scored(58, { band: null, early_estimate: true }) };
          return { ...NIGHT, score: scored(64) };
        },
      });
      const { user } = mount();
      await waitFor(() => expect(bandLineClass()).toContain('app-header--band-fair'));
      await user.click(await screen.findByRole('button', { name: /(Aug 29|29 Aug), score/ }));
      await waitFor(() => expect(bandLineClass()).toContain('app-header--band-early'));
    });

    test('a night with no score (and the moments before the night has loaded) is neutral', async () => {
      mockSleep();
      mount();
      expect(bandLineClass()).toContain('app-header--band-none'); // before the night has loaded
      await screen.findByText('Wake-ups');
      expect(bandLineClass()).toContain('app-header--band-none'); // NIGHT carries no score
    });

    test('a below-the-lowest-band score is "low", which has its own colour (not neutral)', async () => {
      mockSleep({ night: { ...NIGHT, score: scored(41, { band: null }) } });
      mount();
      await waitFor(() => expect(bandLineClass()).toContain('app-header--band-low'));
    });
  });

  describe('"Night of <date>" and the calendar', () => {
    test('says which night, and the calendar still jumps to any night in range', async () => {
      const get = mockSleep();
      mount();
      expect(await screen.findByRole('heading', { level: 2, name: /^Night of .*(Aug 30|30 Aug)/ })).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Pick a night'), { target: { value: '2026-08-12' } });
      await waitFor(() => expect(lastNightPath(get)).toContain('2026-08-12'));
      expect(await screen.findByRole('heading', { level: 2, name: /^Night of .*(Aug 12|12 Aug)/ })).toBeInTheDocument();
    });

    test('★ every night the old arrows could reach is reachable: the strip the newest seven (and a window round any older night), the calendar the whole window', async () => {
      mockSleep();
      mount();
      await screen.findByRole('group', { name: 'Recent nights' });
      const picker = screen.getByLabelText('Pick a night');
      expect(stripItems()).toHaveLength(7);
      // The calendar spans the full 30-night window, so anything older than the strip is one pick away.
      expect(picker.getAttribute('min')).toBe(addDays(picker.getAttribute('max'), -29));
      expect(picker.getAttribute('max')).toBe('2026-08-30');
    });
  });

  describe('the seven-night strip', () => {
    test('★ seven buttons, oldest to newest, each with its weekday, date and score', async () => {
      mockSleep();
      mount();
      await screen.findByRole('group', { name: 'Recent nights' });
      const items = stripItems();
      expect(items).toHaveLength(7);
      expect(items.at(-1).getAttribute('aria-label')).toMatch(/(Aug 30|30 Aug), score 76/);
      expect(items[0].getAttribute('aria-label')).toMatch(/(Aug 24|24 Aug), score 41/);
      expect(items.at(-1).textContent).toContain('30');
      expect(items.at(-1).textContent).toContain('76');
    });

    // ★ Label in name (WCAG 2.5.3): each button's name OPENS with what it prints, weekday, day number and (for a scored night) the
    // score, so a voice-control user saying "Sat 29 75" matches. Fails on the old name, "Sat, Aug 29, score 75", which had the
    // pieces but never the printed text in order. A dash is a symbol, not said, so a night with no score leads with the day only.
    test('★ every strip button’s accessible name starts with the text it prints', async () => {
      mockSleep();
      mount();
      await screen.findByRole('group', { name: 'Recent nights' });
      const items = stripItems();
      expect(items.length).toBeGreaterThan(0);
      for (const b of items) {
        const score = b.querySelector('.sleep-strip__score').textContent;
        const printed = `${b.querySelector('.sleep-strip__day').textContent} ${b.querySelector('.sleep-strip__date').textContent}${score === '–' ? '' : ` ${score}`}`;
        expect(nameStartsWithPrinted(b, printed)).toBe(true);
        // The name still carries the month and the spoken score words after the printed text (a name that was ONLY the printed
        // text would pass the check above and lose both).
        const name = accessibleName(b);
        expect(name).toMatch(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep\w*|Oct|Nov|Dec)\b/);
        expect(name).toMatch(score === '–' ? /, no score$/ : new RegExp(`, score ${score}(?: \\(early estimate\\))?$`));
      }
    });

    test('★ the band bar follows the score: a band, "low" under the lowest edge, neutral for an early estimate and for no score', async () => {
      mockSleep();
      mount();
      await screen.findByRole('group', { name: 'Recent nights' });
      const byDay = Object.fromEntries(stripItems().map((b) => [b.querySelector('.sleep-strip__date').textContent, b]));
      expect(stripBar(byDay['30'])).toContain('sleep-strip__bar--good');
      expect(stripBar(byDay['24'])).toContain('sleep-strip__bar--low'); // 41, band: null
      expect(stripBar(byDay['28'])).toContain('sleep-strip__bar--early'); // 58, early estimate: its number, the neutral bar
      expect(byDay['28'].textContent).toContain('58');
      expect(byDay['28'].getAttribute('aria-label')).toMatch(/early estimate/);
      expect(stripBar(byDay['27'])).toContain('sleep-strip__bar--none'); // no score
    });

    test('★ a night with no score shows a dash, and says "no score" to a screen reader', async () => {
      mockSleep();
      mount();
      await screen.findByRole('group', { name: 'Recent nights' });
      const noScore = stripItems().find((b) => /no score/.test(b.getAttribute('aria-label')));
      expect(noScore.getAttribute('aria-label')).toMatch(/(Aug 27|27 Aug), no score/);
      expect(noScore.textContent).toContain('–');
    });

    test('★ the selected night is marked aria-current="date", only that one, and tapping another moves the mark and loads it', async () => {
      const get = mockSleep();
      const { user } = mount();
      await screen.findByRole('group', { name: 'Recent nights' });
      let current = stripItems().filter((b) => b.getAttribute('aria-current') === 'date');
      expect(current).toHaveLength(1);
      expect(current[0].getAttribute('aria-label')).toMatch(/Aug 30|30 Aug/);

      await user.click(stripItems().find((b) => /(Aug 26|26 Aug)/.test(b.getAttribute('aria-label'))));
      await waitFor(() => expect(lastNightPath(get)).toContain('2026-08-26'));
      current = stripItems().filter((b) => b.getAttribute('aria-current') === 'date');
      expect(current).toHaveLength(1);
      expect(current[0].getAttribute('aria-label')).toMatch(/Aug 26|26 Aug/);
    });

    // The strip is a seven-night WINDOW that always holds the selected night (review of PR #1061: with a fixed newest-seven window,
    // an older night picked from the calendar left the strip with nothing to tap, and its neighbour needed the calendar again,
    // where the arrows it replaced were one tap each).
    const dayLabel = (b) => b.querySelector('.sleep-strip__date').textContent;
    const stripDays = () => stripItems().map(dayLabel);
    const current = () => stripItems().filter((b) => b.getAttribute('aria-current') === 'date');
    const pick = (date) => fireEvent.change(screen.getByLabelText('Pick a night'), { target: { value: date } });

    test('★★ an older night picked from the calendar is IN the strip, marked, in the centre, with its neighbours one tap away', async () => {
      const get = mockSleep();
      const { user } = mount();
      await screen.findByRole('group', { name: 'Recent nights' });
      pick('2026-08-12');
      await waitFor(() => expect(lastNightPath(get)).toContain('2026-08-12'));
      expect(stripDays()).toEqual(['9', '10', '11', '12', '13', '14', '15']);
      expect(current()).toHaveLength(1);
      expect(dayLabel(current()[0])).toBe('12');
      // The older neighbour is one tap, and the strip keeps it marked afterwards...
      await user.click(stripItems().find((b) => dayLabel(b) === '11'));
      await waitFor(() => expect(lastNightPath(get)).toContain('2026-08-11'));
      expect(dayLabel(current()[0])).toBe('11');
      // ...and so is the newer one.
      await user.click(stripItems().find((b) => dayLabel(b) === '12'));
      await waitFor(() => expect(lastNightPath(get)).toContain('2026-08-12'));
      expect(dayLabel(current()[0])).toBe('12');
      await user.click(stripItems().find((b) => dayLabel(b) === '13'));
      await waitFor(() => expect(lastNightPath(get)).toContain('2026-08-13'));
      expect(dayLabel(current()[0])).toBe('13');
    });

    test('★ walking back night by night from the strip stays possible all the way to the floor (what the arrows did)', async () => {
      const get = mockSleep();
      const { user } = mount();
      await screen.findByRole('group', { name: 'Recent nights' });
      pick('2026-08-05');
      await waitFor(() => expect(lastNightPath(get)).toContain('2026-08-05'));
      for (const day of ['4', '3', '2', '1']) {
        await user.click(stripItems().find((b) => dayLabel(b) === day));
        await waitFor(() => expect(lastNightPath(get)).toContain(`2026-08-0${day}`));
        expect(dayLabel(current()[0])).toBe(day);
      }
      expect(stripDays()).toEqual(['1', '2', '3', '4', '5', '6', '7']); // clamped at the first night: still seven wide
    });

    test('a night with no stored row in the strip shows a dash and says "no score"', async () => {
      mockSleep();
      mount();
      await screen.findByRole('group', { name: 'Recent nights' });
      pick('2026-08-12');
      await screen.findByRole('heading', { level: 2, name: /(Aug 12|12 Aug)/ });
      const twelve = current()[0];
      expect(twelve.textContent).toContain('–');
      expect(twelve.getAttribute('aria-label')).toMatch(/no score/);
    });

    test('★ the newest-seven window comes back when the newest nights are chosen again', async () => {
      mockSleep();
      mount();
      await screen.findByRole('group', { name: 'Recent nights' });
      pick('2026-08-12');
      await waitFor(() => expect(stripDays()).toEqual(['9', '10', '11', '12', '13', '14', '15']));
      pick('2026-08-30');
      await waitFor(() => expect(stripDays()).toEqual(['24', '25', '26', '27', '28', '29', '30']));
      expect(dayLabel(current()[0])).toBe('30');
    });

    test('★ the strip is read ONCE for the whole history (30 nights) and moving between nights makes no further request', async () => {
      const get = mockSleep();
      const { user } = mount();
      await screen.findByRole('group', { name: 'Recent nights' });
      const stripReads = () => get.mock.calls.map((c) => c[0]).filter((p) => p.includes('/sleep?nights='));
      expect(stripReads()).toEqual(['/children/kid-1/sleep?nights=30']);
      pick('2026-08-12');
      await waitFor(() => expect(lastNightPath(get)).toContain('2026-08-12'));
      await user.click(stripItems().find((b) => dayLabel(b) === '11'));
      await waitFor(() => expect(lastNightPath(get)).toContain('2026-08-11'));
      expect(stripReads()).toHaveLength(1);
    });

    test('★ fewer than seven nights: shows the ones that exist', async () => {
      mockSleep({ nights: { nights: STRIP_ROWS.slice(0, 2) } });
      mount();
      await screen.findByRole('group', { name: 'Recent nights' });
      expect(stripItems()).toHaveLength(2);
    });

    test('★ a FAILED strip request shows nothing in its place and the page still works', async () => {
      mockSleep({ nights: () => Promise.reject(new Error('boom')) });
      mount();
      expect(await screen.findByText('Wake-ups')).toBeInTheDocument(); // the night itself loaded
      await act(async () => {});
      expect(stripGroup()).toBeNull();
      expect(screen.queryByText(/boom/)).toBeNull(); // no error line for a decoration
      expect(screen.getByLabelText('Pick a night')).toBeInTheDocument();
    });

    test('★ a SLOW strip request (never answers) shows nothing and does not hold the page up', async () => {
      mockSleep({ nights: () => new Promise(() => {}) });
      mount();
      expect(await screen.findByText('Wake-ups')).toBeInTheDocument();
      expect(stripGroup()).toBeNull();
    });

    test('an answer that is not a list of nights shows nothing', async () => {
      for (const nights of [null, {}, { nights: 'soon' }, { nights: [] }]) {
        mockSleep({ nights });
        const { unmount } = mount();
        await screen.findByText('Wake-ups');
        await act(async () => {});
        expect(stripGroup()).toBeNull();
        unmount();
        vi.restoreAllMocks();
      }
    });

    test('★ a Recompute save re-reads the strip, so the re-scored night\'s bar is not stale', async () => {
      const get = mockSleep({
        night: (path) => {
          if (path.includes('?stored=1')) return { night: { ...NIGHT, asleep_minutes: 1 }, locked: false };
          if (path.includes('store=1')) return { ...NIGHT, stored: true };
          return NIGHT;
        },
      });
      const stripReads = () => get.mock.calls.filter(([p]) => p.includes('/sleep?nights=')).length;
      const { user } = mount();
      await screen.findByRole('group', { name: 'Recent nights' });
      expect(stripReads()).toBe(1);
      await user.click(await menuItem(user, /recompute this night/i));
      await user.click(await screen.findByRole('button', { name: /save the new numbers/i }));
      await waitFor(() => expect(stripReads()).toBe(2));
    });
  });
});

// --- UI refresh PR H, owner feedback 5 (staging phone 2026-11-13): the Room activity tab is one line per row ----------------------
describe('Room activity rows are one line, with the explanation behind "What is this?"', () => {
  const night = () => ({
    ...NIGHT,
    visits: [
      { start_at: '2026-08-30 15:00:00', end_at: '2026-08-30 15:05:00', minutes: 5, type: 'child_out' },
      { start_at: '2026-08-30 17:00:00', end_at: '2026-08-30 17:02:00', minutes: 2, type: 'room' },
    ],
  });
  const openRoom = async () => {
    mockSleep({ night: night() });
    const view = mount();
    fireEvent.click(await screen.findByRole('tab', { name: /Room activity/ }));
    return view;
  };

  test('★ the common kind is not a chip on every row: a named dot, and a chip only for "Out of bed"', async () => {
    const { container } = await openRoom();
    const tags = [...container.querySelectorAll('.sleep-visit-tag')].map((el) => el.textContent);
    expect(tags).toEqual(['Out of bed']);
    // Nothing is lost: the plain row still NAMES its kind, to a screen reader and to a pointer.
    const dot = screen.getByRole('img', { name: 'Movement outside the bed' });
    expect(dot).toHaveAttribute('title', 'Movement outside the bed');
    expect(dot.closest('li').querySelector('.sleep-visit-tag')).toBeNull();
  });

  test('★ the six-line paragraph is behind a "What is this?" button that holds the full text', async () => {
    const { user } = await openRoom();
    const what = screen.getByRole('button', { name: 'What is this?' });
    expect(what).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/the camera can.t tell who/)).not.toBeInTheDocument();
    await user.click(what);
    expect(what).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/Movement the camera saw away from the bed\. Before a child settles and after they get up it.s them/)).toBeInTheDocument();
    expect(screen.getByText(/the camera can.t tell who/)).toBeInTheDocument();
    await user.click(what);
    expect(screen.queryByText(/the camera can.t tell who/)).not.toBeInTheDocument();
  });

  test('a night with no room activity has no caption and no button', async () => {
    mockSleep({ night: { ...NIGHT, visits: [] } });
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: /Room activity/ }));
    expect(screen.queryByRole('button', { name: 'What is this?' })).not.toBeInTheDocument();
    expect(screen.getByText('No room activity recorded.')).toBeInTheDocument();
  });

  // --- follow-ups from the Codex reviews of #1062 / #1065 ---------------------------------------------------------------------

  test('★ "What is this?" names what it controls only while that exists (no aria-controls pointing at nothing)', async () => {
    const { user } = await openRoom();
    const what = screen.getByRole('button', { name: 'What is this?' });
    // Closed: the explanation is not in the page, so there is nothing to control.
    expect(what).not.toHaveAttribute('aria-controls');
    await user.click(what);
    // Open: the id it names is a real element and it is the explanation.
    const target = document.getElementById(what.getAttribute('aria-controls'));
    expect(target).not.toBeNull();
    expect(target).toHaveTextContent(/the camera can.t tell who/);
    await user.click(what);
    expect(what).not.toHaveAttribute('aria-controls');
  });

  test('★ two of these tab controls on one page do not share ids: each tab drives its OWN panel', async () => {
    // Fixed ids ("sleep-events-wakes-tab") would repeat, and a duplicate id makes aria-controls / aria-labelledby resolve to the FIRST
    // copy, so the second instance's tabs would point a screen reader at the first one's panels.
    mockSleep({ night: night() });
    mount();
    mount();
    await waitFor(() => expect(screen.getAllByRole('tab', { name: /Room activity/ })).toHaveLength(2));
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(4);
    expect(new Set(tabs.map((t) => t.id)).size, 'tab ids are unique across both instances').toBe(4);
    for (const tab of tabs) {
      const panel = document.getElementById(tab.getAttribute('aria-controls'));
      expect(panel, 'the panel a tab controls exists').not.toBeNull();
      expect(panel.closest('.sleep-events'), 'and is in the same instance').toBe(tab.closest('.sleep-events'));
      expect(document.getElementById(panel.getAttribute('aria-labelledby')), 'and is labelled by that same tab').toBe(tab);
    }
  });

  test('the "Out of bed" chip keeps its whole name in the page (the narrow phone only hides the tail visually)', async () => {
    const { container } = await openRoom();
    const tag = container.querySelector('.sleep-visit-tag');
    expect(tag.textContent).toBe('Out of bed');
    expect(tag.querySelector('.sleep-visit-tag__more').textContent).toBe(' of bed');
  });
});

// --- Codex review of #1062 (finding 9): the "Up for the day" row against a doubted wake ------------------------------------------
// The detector can set aside an EARLIER exit as far earlier than this child usually gets up (`wake_unconfirmed`, stored as
// `wake_unconfirmed_at`; backend sleep-early-exit-lead.test.js T13 has a real later `wake_at` beside it). The page then does not print
// the wake as "Up for the day": the score treats it as "not certain" too. But a parent who GIVES the wake confirms it, and the server marks
// that with `wake_given` while leaving the detector's note in place, so the flag alone must not hide the parent's own time.
describe('the "Up for the day" row and a wake the detector doubted', () => {
  const doubted = { wake_unconfirmed: { at: '2026-08-30 17:00:10', lead_min: 240, threshold_min: 80 } };
  const upRow = () => within(screen.getByRole('tabpanel')).queryByText('Up for the day');
  const show = async (over) => {
    mockSleep({ night: { ...NIGHT, ...over } });
    mount();
    await screen.findByRole('tab', { name: /Wake-ups/ });
  };

  test.each([
    ['a fresh night', doubted],
    ['a stored night (the same doubt in its stored form)', { wake_unconfirmed_at: '2026-08-30 17:00:10' }],
  ])('%s: a doubted wake nobody confirmed is not printed as "Up for the day" (unchanged)', async (_name, over) => {
    await show(over);
    expect(upRow()).toBeNull();
  });

  test.each([
    ['a fresh night', { ...doubted, wake_given: true }],
    ['a stored night', { wake_unconfirmed_at: '2026-08-30 17:00:10', wake_given: true }],
  ])('★ %s whose wake a parent gave still shows "Up for the day" with that time', async (_name, over) => {
    await show(over);
    expect(upRow()).not.toBeNull();
    expect(within(screen.getByRole('tabpanel')).getByText('6:15 am AEST')).toBeVisible();
  });

  test('no doubt at all shows the row (unchanged)', async () => {
    await show({});
    expect(upRow()).not.toBeNull();
  });
});

// #1379: a corrected night whose minutes have aged out is served from its saved row, which has totals and NO `segments`
// or `wakes` key. An empty list is a different thing: a measured night with nothing in it.
describe('#1379 a night with totals but no minute-by-minute record', () => {
  const TOTALS_ONLY = { ...NIGHT, corrected: true, asleep_minutes: 590, wake_count: 3, longest_stretch_minutes: 200, wakes: undefined, visits: undefined };

  test('says there is no timeline and draws neither an empty bar nor an empty wake-up list', async () => {
    mockSleep({ night: TOTALS_ONLY });
    const { container } = mount();
    expect(await screen.findByText('There is no timeline or wake-up list for this night, only its times and totals.')).toBeVisible();
    expect(screen.getByText('Wake-ups').closest('.sleep-stat')).toHaveTextContent('3');
    expect(screen.queryByText('No wake-ups recorded.')).toBeNull();
    expect(screen.queryByRole('tablist', { name: /wake-ups/i })).toBeNull();
    expect(container.querySelector('.sleep-tl')).toBeNull();
    expect(container.querySelector('.sleep-events')).toBeNull();
  });

  test('a measured night with no wake-ups keeps its timeline and its list', async () => {
    mockSleep({ night: { ...NIGHT, wake_count: 0 } });
    const { container } = mount();
    await screen.findByText('Wake-ups');
    expect(container.querySelector('.sleep-tl')).not.toBeNull();
    expect(container.querySelector('.sleep-events')).not.toBeNull();
    expect(screen.queryByText(/There is no timeline/)).toBeNull();
  });
});

// #1380: the strip compares the movement-only time with what bed entry/exit detection made of it. A time the parent typed
// is neither, and "the times above use bed entry/exit detection" would be false of it.
describe('#1380 the movement-only strip and a parent\'s correction', () => {
  const ALGO = { onset_at_algo: '2026-08-30 09:40:00', wake_at_algo: '2026-08-30 20:30:00' };
  const strip1380 = (container) => container.querySelector('.sleep-refined');
  const show = async (over) => {
    mockSleep({ night: { ...NIGHT, ...ALGO, ...over } });
    const view = mount();
    await screen.findByText('Wake-ups');
    return strip1380(view.container);
  };

  test('both times corrected: no strip', async () => {
    expect(await show({ corrected: true, onset_at: '2026-08-30 10:00:00', wake_at: '2026-08-30 19:00:00',
      algo_onset_at: NIGHT.onset_at, algo_wake_at: NIGHT.wake_at })).toBeNull();
  });

  test('only the wake corrected: the strip keeps the time asleep and leaves the wake out', async () => {
    const el = await show({ corrected: true, wake_at: '2026-08-30 19:00:00', algo_onset_at: NIGHT.onset_at, algo_wake_at: NIGHT.wake_at });
    expect(el).toHaveTextContent('Asleep');
    expect(el).not.toHaveTextContent('Woke');
  });

  test('no correction: both are shown, as before', async () => {
    const el = await show({});
    expect(el).toHaveTextContent('Asleep');
    expect(el).toHaveTextContent('Woke');
  });
});
