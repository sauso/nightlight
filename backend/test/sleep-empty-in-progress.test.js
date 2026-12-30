// An OPEN night is not called "no one in the bed" until half of its window has gone (EMPTY_IN_PROGRESS_MIN_FRAC, sleepAnalysis.js).
//
// THE INCIDENT (staging, 2026-12-02 20:37): a child in bed since 19:18 and asleep by 19:34 had not stirred (in-bed peak at most
// 0.0017) for the 63 minutes since, and the live "Tonight" card said "No one in the bed". The empty-bed test (no in-bed peak at
// 0.1, no wake, no awake minute) was measured on whole nights; an hour in, a child who has not stirred YET looks exactly like an
// empty bed. Nothing was stored wrongly (the guard is decided in full when the window closes), but the screen was wrong.
//
// What must hold, and what fails without it:
//  - an open night at 68 minutes with that activity is `ok`, not `empty` (fails without the guard);
//  - the line is EXACTLY half the FULL window: one minute before it `ok`, at it `empty` (on a window where 0.499 / 0.5 / 0.501
//    give three different lines, so neither a 0.499 nor a 0.501 survives);
//  - a CLOSED night with the same activity is `empty`, exactly as before (the guard is not a blanket removal);
//  - a badly watched open night is still `no_data` (the coverage gate runs first);
//  - an open night with a stir stays `ok` before and after the line (a control: passes with or without the guard).
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs } from './helpers/harness.js';

useTempDataDir();

const { computeNight, EMPTY_IN_PROGRESS_MIN_FRAC } = await import('../src/lib/sleepAnalysis.js');
const { default: db } = await import('../src/db.js');

const TZ = 'Australia/Melbourne'; // UTC+10 in July: no DST edge to reason about
const TZ_OFF = 10 * 3600 * 1000;
const DATE = '2026-07-01';
// The owner's night: 19:30-07:00 = 690 minutes (half = 345). The long one: 17:00-09:40 = 1000 minutes (half = 500), a window where
// 0.499 gives 499, 0.5 gives 500 and 0.501 gives 501, so the three fractions are three different lines.
const NORMAL = { child: 'ep-child', cam: 'ep-cam', start: [19, 30], end: '07:00', startHHMM: '19:30', minutes: 690 };
const LONG = { child: 'ep-long', cam: 'ep-long-cam', start: [17, 0], end: '09:40', startHHMM: '17:00', minutes: 1000 };

const at = (h, m, dayShift = 0) => new Date(Date.UTC(2026, 6, 1 + dayShift, h, m, 0) - TZ_OFF);
const addMin = (d, n) => new Date(d.getTime() + n * 60000);
const sqlTime = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const startOf = (win) => at(win.start[0], win.start[1]);

// The in-bed peak of the child in the incident (above an empty room's, far below a stir) and of an empty bed.
const STILL_CHILD = 0.0017;
const STILL_EMPTY = 0.0002;

const insertRow = db.prepare(
  `INSERT INTO activity_samples (camera_id, bucket_start, motion_level, motion_peak, sound_level,
     sound_peak, motion_frames, sound_windows, motion_out_level, motion_out_peak)
   VALUES (?, ?, ?, ?, 0, ?, 1, 300, 0, 0.0004)`
);
// Watched minutes in [from, to), `still` apart from a stir at `stir` (a minute offset from `from`, eight minutes long). Before `from`
// there are ten minutes of bedtime movement: the child in the incident was put to bed at 19:18, before the 19:30 window opened,
// and the movement of a put-down is what a settled night leaves behind it. (Movement INSIDE the window at its start does not
// reproduce the incident: the old code then reads `ok`, so it could not tell the old rule from the new.)
function watch(win, from, to, { still = STILL_CHILD, stir = null, bedtime = true } = {}) {
  if (bedtime) for (let i = 10; i >= 1; i--) insertRow.run(win.cam, sqlTime(addMin(from, -i)), 0.4, 0.4, 0.5);
  for (let t = from; t < to; t = addMin(t, 1)) {
    const offset = (t - from) / 60000;
    const moving = stir !== null && offset >= stir && offset < stir + 8;
    insertRow.run(win.cam, sqlTime(t), moving ? 0.4 : still, moving ? 0.4 : still, 0.5);
  }
}
// Compute the night with the clock frozen `elapsed` minutes after the window opened, the whole elapsed part watched.
function nightAt(t, win, elapsed, options) {
  const now = addMin(startOf(win), elapsed);
  t.mock.timers.reset(); // a test may freeze the clock at several different times
  t.mock.timers.enable({ apis: ['Date'], now: now.getTime() });
  watch(win, startOf(win), now, options);
  return computeNight(win.child, DATE);
}

before(() => {
  db.prepare(`INSERT INTO settings (id, timezone) VALUES ('app', ?)
              ON CONFLICT(id) DO UPDATE SET timezone = excluded.timezone`).run(TZ);
  for (const win of [NORMAL, LONG]) {
    db.prepare(`INSERT INTO children (id, name, track_sleep, sleep_window_start, sleep_window_end) VALUES (?, 'EP', 1, ?, ?)`)
      .run(win.child, win.startHHMM, win.end);
    db.prepare(`INSERT INTO cameras (id, name, rtsp_url, child_id, mediamtx_path) VALUES (?, 'EP Cam', 'rtsp://example/stream', ?, ?)`)
      .run(win.cam, win.child, win.cam);
  }
});
beforeEach(() => { db.prepare('DELETE FROM activity_samples').run(); });
after(() => { db.close(); cleanupTempDataDirs(); });

describe('an open night is not "no one in the bed" before half of its window has gone', () => {
  test('the constant is a half, and the incident: 68 minutes in, a child who has not stirred yet is `ok`, not `empty`', (t) => {
    assert.equal(EMPTY_IN_PROGRESS_MIN_FRAC, 0.5);
    const night = nightAt(t, NORMAL, 68);
    assert.equal(night.in_progress, true, 'sanity: the window is open');
    assert.equal(night.coverage_minutes, 68, 'sanity: every elapsed minute was watched');
    assert.equal(night.status, 'ok', '68 of 690 minutes: too early to say the bed is empty');
    assert.ok(night.onset_at, 'and it has an onset, so the card can say "asleep since"');
  });

  test('the line is exactly half the FULL window: one minute before it `ok`, at it `empty` (a window where 0.499 / 0.5 / 0.501 are different lines)', (t) => {
    // Half of the 1000-minute window is 500. 0.499 would put the line at 499 (the 499 case would already be empty), 0.501 at 501
    // (the 500 case would still be ok): each side below is killed by one of them.
    // #1341: before half, a bed that has never moved is "not asleep yet" (it read `ok` until then).
    assert.equal(nightAt(t, LONG, 499, { still: STILL_EMPTY }).status, 'no_sleep', '499 of 1000');
    db.prepare('DELETE FROM activity_samples').run();
    assert.equal(nightAt(t, LONG, 500, { still: STILL_EMPTY }).status, 'empty', '500 of 1000: half has gone');
    db.prepare('DELETE FROM activity_samples').run();
    assert.equal(nightAt(t, LONG, 700, { still: STILL_EMPTY }).status, 'empty', 'and it stays empty after');
  });

  test('on the owner\'s own 690-minute window the same line is 345', (t) => {
    assert.equal(nightAt(t, NORMAL, 344).status, 'ok', '344 of 690');
    db.prepare('DELETE FROM activity_samples').run();
    assert.equal(nightAt(t, NORMAL, 345).status, 'empty', '345 of 690');
  });

  test('★ a CLOSED night with the same activity is `empty`, exactly as before: the guard only concerns an open night', (t) => {
    const now = at(8, 0, 1); // an hour after the window closed
    t.mock.timers.enable({ apis: ['Date'], now: now.getTime() });
    watch(NORMAL, startOf(NORMAL), at(7, 0, 1));
    const night = computeNight(NORMAL.child, DATE);
    assert.equal(night.in_progress, false, 'sanity: the window is closed');
    assert.equal(night.status, 'empty');
  });

  test('a badly watched open night is still `no_data`: the coverage gate runs before the early guard, in both halves of the window', (t) => {
    // 360 minutes elapsed (past half) with only 150 watched, then 60 elapsed with only 20 watched.
    const startMs = startOf(NORMAL);
    t.mock.timers.enable({ apis: ['Date'], now: addMin(startMs, 360).getTime() });
    watch(NORMAL, startMs, addMin(startMs, 150));
    assert.equal(computeNight(NORMAL.child, DATE).status, 'no_data', 'past half, 150 of 360 watched');
    db.prepare('DELETE FROM activity_samples').run();
    t.mock.timers.reset();
    t.mock.timers.enable({ apis: ['Date'], now: addMin(startMs, 60).getTime() });
    watch(NORMAL, startMs, addMin(startMs, 20));
    assert.equal(computeNight(NORMAL.child, DATE).status, 'no_data', 'before half, 20 of 60 watched');
  });

  test('control: an open night with a stir is `ok` before and after the line, with or without the guard', (t) => {
    assert.equal(nightAt(t, NORMAL, 68, { stir: 40 }).status, 'ok');
    db.prepare('DELETE FROM activity_samples').run();
    assert.equal(nightAt(t, NORMAL, 400, { stir: 40 }).status, 'ok');
  });
});
