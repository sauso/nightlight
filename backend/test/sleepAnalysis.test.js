// Sleep-analysis tests. Run with `npm test` in backend/ — Node's built-in runner, no dependencies.
//
// These cover the paths that REAL DATA CANNOT REACH. Every stored night can be replayed against the
// live database, but no night on record has an early bedtime or an empty bed, so those branches would
// otherwise ship unverified — which is exactly how the first early-bedtime implementation went out
// silently inert (it searched the lookbehind for "the first quiet run", and since an unsampled minute
// counts as quiet, it always matched the start of the data gap instead of a real bedtime).
//
// DATA_DIR is pointed at a throwaway directory BEFORE sleepAnalysis is imported, because db.js opens
// the database at module load. Hence the dynamic import below.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nightlight-test-'));
process.env.DATA_DIR = TMP;

const { computeNight, computeAndStoreNight, runNightlySleepJob, detectMidnightEpisodes, quietStretchBeforeExit, settlingQuietWitness, SCORING_ALGO,
  ONSET_BLIP_MAX_LEVEL, ONSET_BLIP_MAX_PEAK } = await import('../src/lib/sleepAnalysis.js');
const { default: db } = await import('../src/db.js');

const CHILD = 'test-child';
const CAM = 'test-cam';
const DATE = '2026-07-01';
const TZ = 'Australia/Melbourne'; // UTC+10 in July, no DST edge to reason about
const TZ_OFF = 10 * 3600 * 1000;

// A local wall-clock time on the night of DATE (dayShift 1 = the following morning) as a UTC Date.
// `s` exists for bed transitions only — see the note on sqlTime below.
const at = (h, m, dayShift = 0, s = 0) => new Date(Date.UTC(2026, 6, 1 + dayShift, h, m, s) - TZ_OFF);

// ⚠️ THIS USED TO ZERO THE SECONDS, and that made it one of the four trap fixtures named in issue
// #263. The two tables it writes are not alike:
//   * `activity_samples.bucket_start` is genuinely always `:00` — activityTracker's minuteBucketUtc
//     writes minute buckets, so forcing it changed nothing there.
//   * `bed_transitions.created_at` carries the REAL SECOND of the event, and that is the only input
//     that distinguishes rounding a transition to the nearest minute from flooring it. Zeroing it
//     erased the discriminating input from every transition this file inserts, which is why the
//     defect in issue #260 is invisible to a 690-test suite (see the known-gap test at the end).
// It now preserves whatever `at()` was given, which is still `:00` unless a test asks otherwise — so
// every existing fixture is byte-identical, and a test that cares about seconds can now express it.
const sqlTime = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const utcMs = (u) => new Date(u.replace(' ', 'T') + 'Z').getTime();
const hhmm = (u) =>
  u ? new Date(u.replace(' ', 'T') + 'Z').toLocaleString('en-AU', { timeZone: TZ, hour12: false, hour: '2-digit', minute: '2-digit' }) : null;

const insertSample = db.prepare(
  `INSERT INTO activity_samples (camera_id, bucket_start, motion_level, motion_peak, sound_level,
     sound_peak, motion_frames, sound_windows) VALUES (?, ?, ?, ?, 0, 0, 1, 0)`
);
const insertTransition = db.prepare(
  `INSERT INTO bed_transitions (camera_id, type, peak, created_at) VALUES (?, ?, ?, ?)`
);

// One sample per minute across [from, to). Minutes inside an `active` range carry real movement; the
// rest are the near-zero readings a quiet room produces.
// `still` is the in-bed peak on a minute with nothing happening, and it is NOT a throwaway number: it
// is the whole difference between a motionless child and an empty bed (see OCCUPANCY_MIN_PEAK).
// Measured over the 14 nights on record, max in-bed peak in the 150 min after onset: 0.0045 for the
// stillest genuine bedtime, 0.0001 for the empty room that was misreported as one. STILL_OCCUPIED sits
// between them — quiet enough to stay under MOTION_ACTIVE, alive enough to prove somebody is there.
const STILL_OCCUPIED = 0.004;
const STILL_EMPTY = 0.0002;

// Default is STILL_EMPTY, because the empty-bed tests below depend on this floor. A test asserting a
// child is actually IN the bed across a still stretch has to pass STILL_OCCUPIED and mean it.
function laySamples(from, to, activeRanges = [], still = STILL_EMPTY) {
  for (let t = from; t < to; t = new Date(t.getTime() + 60000)) {
    const moving = activeRanges.some(([a, b]) => t >= a && t < b);
    insertSample.run(CAM, sqlTime(t), moving ? 0.4 : still, moving ? 0.6 : still);
  }
}

before(() => {
  db.prepare(`INSERT INTO settings (id, timezone) VALUES ('app', ?)
              ON CONFLICT(id) DO UPDATE SET timezone = excluded.timezone`).run(TZ);
  db.prepare(`INSERT INTO children (id, name, track_sleep, sleep_window_start, sleep_window_end)
              VALUES (?, 'Test', 1, '19:30', '07:00')`).run(CHILD);
  db.prepare(`INSERT INTO cameras (id, name, rtsp_url, child_id, mediamtx_path)
              VALUES (?, 'Test Cam', 'rtsp://example/stream', ?, 'testcam')`).run(CAM, CHILD);
});

describe('far pre-window put-downs need watched evidence', () => {
  const windowStart = at(19, 0);
  const minuteBeforeWindow = (gap) => new Date(windowStart.getTime() - gap * 60000);
  const putDown = (time) => insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(time));
  const peak = (time, value = STILL_OCCUPIED, out = 0.0004) =>
    insertFull.run(CAM, sqlTime(time), value, value, 0.5, out);
  const windowAt19 = () => db.prepare("UPDATE children SET sleep_window_start = '19:00' WHERE id = ?").run(CHILD);

  // Sound keeps the plain onset search later while the put-down search discounts distant house noise.
  // The three later bed readings satisfy the older 150-minute guard without vouching for pre-window sleep.
  function farPutDown(gap, stirs = [], { stirPeak = STILL_OCCUPIED, stirOut = 0.0004, noise = true } = {}) {
    windowAt19();
    layNight(at(16, 0), at(7, 0, 1), {
      noise: noise ? [[at(16, 55), at(19, 20)]] : [], still: 0.0001,
      move: [[at(22, 0), at(22, 5)]],
    });
    putDown(minuteBeforeWindow(gap));
    for (const m of stirs) peak(m, stirPeak, stirOut);
    for (const m of [at(19, 10), at(19, 11), at(19, 12)]) peak(m);
  }

  function incident({ completed = false } = {}) {
    windowAt19();
    layNight(at(16, 55), completed ? at(7, 0, 1) : at(19, 22), {
      noise: [[at(16, 55), completed ? at(20, 3) : at(19, 22)]],
      move: completed ? [[at(19, 40), at(20, 3)]] : [],
      out: [[at(19, 9), at(19, 14)]], // room activity, while the bed zone still reads empty
      still: 0.0001,
      noiseP75: 8,
    });
    db.prepare('UPDATE activity_samples SET sound_level = 1.7 WHERE camera_id = ?').run(CAM);
    peak(at(16, 57), 1.0);
    peak(at(17, 0), 0.98);
    peak(at(18, 50), 0.0067);
    peak(at(18, 58), 0.97);
    insertTransition.run(CAM, 'out_of_bed', 1, sqlTime(at(16, 57, 0, 49)));
    insertTransition.run(CAM, 'into_bed', 0.98, sqlTime(at(17, 0, 0, 18)));
    insertTransition.run(CAM, 'out_of_bed', 0.97, sqlTime(at(18, 58, 0, 49)));
    if (completed) {
      peak(at(19, 9)); // older guard's third witness lies INSIDE the window
      putDown(at(19, 40));
    }
  }

  test('incident live: removing the pre-window evidence check restores a 17:03 onset', (t) => {
    incident();
    t.mock.timers.enable({ apis: ['Date'], now: at(19, 22).getTime() });
    const night = computeNight(CHILD, DATE);
    assert.equal(night.in_progress, true);
    assert.equal(night.onset_at, null);
    assert.equal(night.status, 'no_sleep');
  });

  test('incident completed: removing the evidence check restores the false early onset', () => {
    incident({ completed: true });
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '20:03');
    assert.equal(hhmm(night.in_bed_at), '19:40');
  });

  test('a later put-down lead-in cannot rescue the 83-minute false onset', () => {
    windowAt19();
    layNight(at(16, 55), at(7, 0, 1), {
      noise: [[at(16, 55), at(20, 3)]],
      move: [[at(17, 34), at(17, 35)], [at(19, 40), at(20, 3)]],
      still: 0.0001,
    });
    for (const m of [at(19, 35), at(19, 36), at(19, 37)]) peak(m);
    putDown(at(17, 34));
    putDown(at(19, 40));
    assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:03');
  });

  test('50 is free but 51 requires evidence: changing the margin moves the boundary', () => {
    farPutDown(50);
    assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '18:10');
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
    db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
    farPutDown(51);
    const later = computeNight(CHILD, DATE);
    assert.equal(hhmm(later.onset_at ?? later.unconfirmed_onset_at), '19:20');
  });

  test('ceil(watched / 30): 60/61, 90/91 and 117 each require the next counted minute', () => {
    for (const [gap, need] of [[60, 2], [61, 3], [90, 3], [91, 4], [117, 4]]) {
      for (const count of [need - 1, need]) {
        db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
        db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
        const q = minuteBeforeWindow(gap);
        const stirs = Array.from({ length: count }, (_, i) => new Date(q.getTime() + (i + 1) * 10 * 60000));
        farPutDown(gap, stirs);
        assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), count === need ? hhmm(sqlTime(q)) : '19:20',
          `gap ${gap}, occupied ${count}, need ${need}`);
      }
    }
  });

  test('the occupancy threshold includes exactly 0.0005, not a value just below it', () => {
    for (const value of [0.00049, 0.0005]) {
      db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
      db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
      farPutDown(60, [at(18, 10), at(18, 30)], { stirPeak: value });
      assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), value === 0.0005 ? '18:00' : '19:20');
    }
  });

  test('guard: ordinary and sparse real stirs, even with outside-bed motion, keep the early onset', () => {
    const stirs = [at(18, 0), at(18, 20), at(18, 40)];
    farPutDown(80, stirs, { stirOut: 0.04, noise: false });
    assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '17:40');
  });

  test('a later real put-down never vouches across the cut, even during the guard-3 fail-open', (t) => {
    windowAt19();
    layNight(at(16, 55), at(19, 22), {
      noise: [[at(16, 55), at(18, 20)], [at(18, 40), at(19, 22)]], still: 0.0001,
      move: [[at(17, 0), at(17, 1)], [at(18, 30), at(18, 31)], [at(19, 10), at(19, 15)]],
    });
    putDown(at(17, 0));
    putDown(at(18, 30));
    peak(at(18, 29), 0.0001, 0.04); // active left neighbour makes the real put-down the evidence cut
    for (const m of [at(18, 35), at(18, 40), at(18, 45), at(18, 50), at(18, 55), at(19, 5)]) peak(m);
    t.mock.timers.enable({ apis: ['Date'], now: at(19, 22).getTime() });
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '18:31', 'the later real put-down may anchor, but the 17:00 one cannot');
  });

  test('a short evidence cut keeps the full-span need at both live and later clocks', (t) => {
    windowAt19();
    layNight(at(16, 55), at(20, 0), {
      noise: [[at(16, 55), at(19, 20)]], still: 0.0001, noiseP75: 8,
      move: [[at(17, 0), at(17, 1)]],
    });
    db.prepare('UPDATE activity_samples SET sound_level = 1.7 WHERE camera_id = ?').run(CAM);
    peak(at(17, 10));
    // Household sound makes the 17:19 log non-isolated without adding bed evidence.
    putDown(at(17, 0));
    putDown(at(17, 19));
    t.mock.timers.enable({ apis: ['Date'], now: at(19, 22).getTime() });
    const outcomes = [];
    for (const clock of [at(19, 22), at(20, 0)]) {
      t.mock.timers.setTime(clock.getTime());
      const night = computeNight(CHILD, DATE);
      // #1341: live, with no bed movement since it, the onset is withheld from the card and carried separately.
      outcomes.push([night.status, hhmm(night.onset_at ?? night.unconfirmed_onset_at ?? null)]);
    }
    // The later clock is 60 of this window's 720 minutes in. It read `empty` (no onset) until an open night stopped being called
    // empty before half of its window had gone (EMPTY_IN_PROGRESS_MIN_FRAC, sleep-empty-in-progress.test.js): it is now the `ok`
    // night it becomes, with the first quiet run INSIDE the window as its onset. What this test pins is unchanged: the 17:19
    // put-down never anchors the onset, at either clock.
    assert.deepEqual(outcomes, [['no_sleep', null], ['no_sleep', '19:20']]);
  });

  test('guard: a cut after sufficient stirs keeps a real far-early onset', () => {
    windowAt19();
    layNight(at(16, 55), at(7, 0, 1), {
      still: 0.0001, move: [[at(17, 0), at(17, 3)], [at(22, 0), at(22, 5)]],
    });
    for (const m of [at(17, 10), at(17, 30), at(17, 50), at(18, 10)]) peak(m);
    peak(at(18, 29), 0.0001, 0.04); // non-isolated later log cuts after all four stirs
    putDown(at(17, 0));
    putDown(at(18, 30));
    assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '17:03');
  });

  test('an isolated logged blip does not cut far-early evidence', () => {
    windowAt19();
    layNight(at(16, 55), at(7, 0, 1), {
      still: 0.0001, move: [[at(17, 0), at(17, 1)], [at(22, 0), at(22, 5)]],
    });
    putDown(at(17, 0));
    putDown(at(17, 30)); // quiet on both sides: not the next real put-down
    for (const m of [at(17, 40), at(18, 0), at(18, 20), at(18, 40)]) peak(m);
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '17:01');
    assert.equal(hhmm(night.in_bed_at), '17:00');
  });

  test('the second onset pass skips a rejected put-down and takes the real 20:03 settle', () => {
    windowAt19();
    layNight(at(16, 55), at(7, 0, 1), {
      move: [[at(17, 0), at(17, 1)], [at(19, 40), at(20, 3)]],
      still: 0.0001,
    });
    for (const m of [at(18, 0), at(18, 20), at(18, 40)]) peak(m);
    putDown(at(17, 0));
    putDown(at(19, 40));
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '20:03');
    assert.equal(hhmm(night.in_bed_at), '19:40');
  });

  test('a bridged far-early settle rejected by pre-window evidence stays skipped in the second pass', () => {
    windowAt19();
    layNight(at(16, 55), at(7, 0, 1), {
      move: [[at(17, 0), at(17, 1)], [at(17, 8), at(17, 9)], [at(19, 40), at(20, 3)]],
      still: 0.0001,
    });
    for (const m of [at(18, 0), at(18, 20)]) peak(m);
    putDown(at(17, 0));
    putDown(at(19, 40));
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '20:03');
    assert.equal(hhmm(night.in_bed_at), '19:40');
  });

  test('partly watched pre-window span uses watched minutes in ceil, not elapsed minutes', () => {
    for (const count of [2, 3]) {
      db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
      db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
      windowAt19();
      layNight(at(17, 0), at(18, 12), { still: 0.0001 }); // 72 of 120 pre-window minutes
      layNight(at(19, 0), at(7, 0, 1), { move: [[at(22, 0), at(22, 5)]], still: 0.0001 });
      for (const m of [at(17, 20), at(17, 40), at(18, 0)].slice(0, count)) peak(m);
      putDown(at(17, 0));
      assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), count === 3 ? '17:00' : '19:00');
    }
  });

  test('known limit: a very still real early sleeper can fall to the window start', () => {
    windowAt19();
    layNight(at(17, 0), at(7, 0, 1), { still: 0.0001, move: [[at(22, 0), at(22, 5)]] });
    for (const m of [at(17, 20), at(17, 40), at(18, 0)]) peak(m);
    putDown(at(17, 0));
    assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '19:00');
  });

  test('live clocks: a rejected far put-down never moves onset back before the window', (t) => {
    windowAt19();
    layNight(at(17, 0), at(20, 0), { still: 0.0001,
      move: [[at(17, 0), at(17, 1)], [at(19, 15), at(19, 18)]] });
    for (const m of [at(18, 0), at(18, 20), at(18, 40)]) peak(m);
    putDown(at(17, 0));
    // The unanchored baseline can still choose an in-window quiet run: existing behaviour.
    t.mock.timers.enable({ apis: ['Date'], now: at(19, 5).getTime() });
    for (const time of [at(19, 5), at(19, 15), at(19, 30), at(20, 0)]) {
      t.mock.timers.setTime(time.getTime());
      const night = computeNight(CHILD, DATE);
      assert.ok(!night.onset_at || night.onset_at >= night.window_start, sqlTime(time));
    }
  });

  test('guard: a put-down inside the 50-minute margin keeps the old in-progress fail-open', (t) => {
    farPutDown(40);
    t.mock.timers.enable({ apis: ['Date'], now: at(19, 22).getTime() });
    assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '18:20');
  });

  test('within-margin live fail-open needs the end-of-timeline early return', (t) => {
    windowAt19();
    layNight(at(16, 55), at(21, 10), {
      noise: [[at(16, 55), at(19, 20)]], still: 0.0001,
    });
    putDown(at(18, 20)); // 40-minute gap; fewer than three occupied readings
    t.mock.timers.enable({ apis: ['Date'], now: at(19, 22).getTime() });
    // #1341: the choice of onset is what is pinned; with the bed still, the card itself withholds it.
    assert.equal(hhmm(computeNight(CHILD, DATE).unconfirmed_onset_at), '18:20');
    t.mock.timers.setTime(at(21, 10).getTime());
    // 130 of the window's 720 minutes: it read `empty` (no onset) here until an open night stopped being called empty before half
    // of its window had gone (EMPTY_IN_PROGRESS_MIN_FRAC). It is now the `ok` night it becomes, with the first quiet run INSIDE
    // the window as its onset. What this test pins is unchanged: the 18:20 pre-window anchor of the 19:22 clock is gone.
    assert.equal(hhmm(computeNight(CHILD, DATE).unconfirmed_onset_at), '19:20');
  });

  test('guard: a pre-window onset is preserved when a daylight-saving change follows the window', () => {
    const localBeforeJump = (h, m) => new Date(Date.UTC(2026, 9, 3, h - 10, m));
    const localAfterJump = (h, m) => new Date(Date.UTC(2026, 9, 4, h - 11, m));
    windowAt19();
    layNight(localBeforeJump(16, 30), localAfterJump(7, 0), {
      move: [[localBeforeJump(22, 0), localBeforeJump(22, 5)]], still: 0.0001,
    });
    putDown(localBeforeJump(18, 0)); // 60 real minutes before the window, despite the shorter night
    peak(localBeforeJump(18, 20));
    peak(localBeforeJump(18, 40));
    peak(localBeforeJump(19, 10)); // third witness for the older 150-minute guard
    const night = computeNight(CHILD, '2026-10-03');
    assert.equal(hhmm(night.window_start), '19:00');
    assert.equal(hhmm(night.onset_at), '18:00');
  });

  test('guard: three in-window fixture nights keep their sleep figures', () => {
    for (const [hour, minute, asleepMinutes] of [
      [19, 10, 697], [19, 20, 687], [19, 35, 672],
    ]) {
      db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
      db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
      windowAt19();
      const start = at(hour, minute);
      const end = new Date(start.getTime() + 5 * 60000);
      layNight(at(18, 45), at(7, 0, 1), {
        move: [[start, end], [at(2, 0, 1), at(2, 8, 1)]], still: STILL_OCCUPIED,
      });
      putDown(start);
      const night = computeNight(CHILD, DATE);
      assert.equal(hhmm(night.onset_at), hhmm(sqlTime(end)));
      assert.equal(night.status, 'ok');
      assert.equal(hhmm(night.in_bed_at), hhmm(sqlTime(start)));
      assert.equal(night.asleep_minutes, asleepMinutes);
      assert.equal(night.wake_count, 1);
      assert.equal(night.wake_at, null);
    }
  });
});

beforeEach(() => {
  db.prepare("UPDATE children SET sleep_window_start = '19:30' WHERE id = ?").run(CHILD);
  db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
  db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
  db.prepare('DELETE FROM detection_events').run();
  db.prepare("UPDATE settings SET classify_alert_audio = 1 WHERE id = 'app'").run();
});

// #1159: a plain sound run used to count as a wake after the former 30-minute grace.
function soundOnlyNight() {
  laySamples(at(19, 30), at(7, 0, 1), [[at(22, 0), at(22, 6)]], STILL_OCCUPIED);
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
    .run(CAM, sqlTime(at(1, 0, 1)), sqlTime(at(1, 8, 1)));
}
function cryAlert(time, { camera = CAM, type = 'sound', label = 'cry' } = {}) {
  db.prepare('INSERT INTO detection_events (camera_id, camera_name, type, created_at, audio_label) VALUES (?, ?, ?, ?, ?)')
    .run(camera, 'Test camera', type, sqlTime(time), label);
}

test('#1159: unwitnessed sound-only run is not a wake and the timeline agrees', () => {
  soundOnlyNight();
  db.prepare('UPDATE activity_samples SET motion_peak = 0.2 WHERE camera_id = ? AND bucket_start = ?')
    .run(CAM, sqlTime(at(3, 0, 1))); // a genuine one-minute stir belongs in displayed sleep
  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(night.status, 'ok');
  assert.equal(night.timeline.find((m) => m.t === sqlTime(at(1, 4, 1))).state, 'quiet');
  assert.equal(night.segments.filter((s) => ['asleep', 'stir'].includes(s.state))
    .reduce((n, s) => n + s.minutes, 0), night.asleep_minutes);
  assert.equal(night.wake_count, 1, 'only the movement run at 22:00 wakes');
});

test('#1159: a cry-labelled sound alert within two minutes rescues a sound wake', () => {
  soundOnlyNight();
  cryAlert(at(1, 3, 1, 43));
  const night = computeNight(CHILD, DATE);
  assert.equal(night.wake_count, 2);
});

test('#1159: a cry three minutes away, another camera, another type, and other labels do not rescue', () => {
  soundOnlyNight();
  cryAlert(at(0, 57, 1));
  cryAlert(at(1, 3, 1), { camera: 'other-camera' });
  cryAlert(at(1, 3, 1), { type: 'motion' });
  for (const label of [null, 'other', 'voice', 'cough']) cryAlert(at(1, 3, 1), { label });
  assert.equal(computeNight(CHILD, DATE).wake_count, 1);
});

test('#1159: turning classification off ignores a previously stored cry label', () => {
  soundOnlyNight();
  cryAlert(at(1, 3, 1));
  db.prepare("UPDATE settings SET classify_alert_audio = 0 WHERE id = 'app'").run();
  assert.equal(computeNight(CHILD, DATE).wake_count, 1);
});

test('#1159: movement within two minutes witnesses sound; movement and movement-plus-sound stay active', () => {
  soundOnlyNight();
  const baseline = computeNight(CHILD, DATE);
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
    .run(CAM, sqlTime(at(22, 0)), sqlTime(at(22, 6)));
  assert.equal(computeNight(CHILD, DATE).wake_count, baseline.wake_count);
  db.prepare('UPDATE activity_samples SET motion_peak = 0.2 WHERE camera_id = ? AND bucket_start = ?')
    .run(CAM, sqlTime(at(1, 3, 1)));
  assert.equal(computeNight(CHILD, DATE).wake_count, baseline.wake_count + 1);
});

test('#1159: a cry at bedtime can delay onset without movement', () => {
  laySamples(at(19, 30), at(7, 0, 1), [[at(22, 0), at(22, 6)]], STILL_OCCUPIED);
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
    .run(CAM, sqlTime(at(19, 30)), sqlTime(at(19, 40)));
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(19, 30)));
  const noCry = computeNight(CHILD, DATE);
  cryAlert(at(19, 32, 0, 43));
  const withCry = computeNight(CHILD, DATE);
  assert.equal(hhmm(noCry.onset_at), '19:30');
  assert.equal(hhmm(withCry.onset_at), '19:35');
});

test('#1159: the alerts a night returns carry the stored audio label (the wake-ups list shows it as a badge)', (t) => {
  laySamples(at(19, 30), at(7, 15, 1), [[at(22, 0), at(22, 6)]], STILL_OCCUPIED);
  t.mock.timers.enable({ apis: ['Date'], now: at(8, 0, 1).getTime() });
  cryAlert(at(22, 2), { label: 'voice' });
  db.prepare(`INSERT INTO detection_events (camera_id, camera_name, type, created_at) VALUES (?, 'Test camera', 'sound', ?)`)
    .run(CAM, sqlTime(at(22, 4)));
  const alerts = computeNight(CHILD, DATE, { includeTimeline: true }).alerts;
  assert.deepEqual(alerts.map((a) => a.audio_label), ['voice', null], 'the label is returned, and an unclassified alert says null');
});

test('#1159: a cry on a different day cannot witness tonight', () => {
  soundOnlyNight();
  cryAlert(at(1, 3, 0));
  assert.equal(computeNight(CHILD, DATE).wake_count, 1);
});

test('#1159: UTC minute buckets witness a cry across a daylight-saving change', () => {
  const start = new Date('2026-10-03T09:30:00Z');
  const end = new Date('2026-10-03T20:00:00Z');
  laySamples(start, end, [[new Date('2026-10-03T12:00:00Z'), new Date('2026-10-03T12:06:00Z')]], STILL_OCCUPIED);
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
    .run(CAM, '2026-10-03 16:00:00', '2026-10-03 16:08:00');
  assert.equal(computeNight(CHILD, '2026-10-03').wake_count, 1);
  db.prepare(`INSERT INTO detection_events (camera_id, camera_name, type, created_at, audio_label)
    VALUES (?, 'Test camera', 'sound', '2026-10-03 16:03:43', 'cry')`).run(CAM);
  assert.equal(computeNight(CHILD, '2026-10-03').wake_count, 2);
});

test('#1159: sound just across and wholly after the window edge uses the same witness rule', (t) => {
  laySamples(at(19, 30), at(7, 15, 1), [[at(22, 0), at(22, 6)], [at(7, 12, 1), at(7, 15, 1)]], STILL_OCCUPIED);
  laySamples(at(7, 15, 1), at(7, 40, 1), [], STILL_EMPTY);
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(7, 15, 1)));
  t.mock.timers.enable({ apis: ['Date'], now: at(8, 0, 1).getTime() });
  const baseline = computeNight(CHILD, DATE);
  assert.equal(hhmm(baseline.wake_at), '07:15', 'precondition: the post-window extension is used');
  for (const [from, to] of [[at(6, 56, 1), at(7, 5, 1)], [at(7, 1, 1), at(7, 9, 1)]]) {
    db.prepare('UPDATE activity_samples SET sound_peak = 0 WHERE camera_id = ?').run(CAM);
    db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
      .run(CAM, sqlTime(from), sqlTime(to));
    const night = computeNight(CHILD, DATE);
    assert.equal(night.awake_minutes, baseline.awake_minutes);
    assert.equal(night.asleep_minutes, baseline.asleep_minutes);
    assert.equal(night.wake_count, baseline.wake_count);
  }
});

test('#1159: a cry-labelled alert still counts post-window sound', (t) => {
  laySamples(at(19, 30), at(7, 15, 1), [[at(22, 0), at(22, 6)], [at(7, 12, 1), at(7, 15, 1)]], STILL_OCCUPIED);
  laySamples(at(7, 15, 1), at(7, 40, 1), [], STILL_EMPTY);
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(7, 15, 1)));
  t.mock.timers.enable({ apis: ['Date'], now: at(8, 0, 1).getTime() });
  const baseline = computeNight(CHILD, DATE);
  assert.equal(hhmm(baseline.wake_at), '07:15', 'precondition: the metrics pass extends past the window');
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
    .run(CAM, sqlTime(at(7, 3, 1)), sqlTime(at(7, 8, 1)));
  cryAlert(at(7, 5, 1, 43)); // Within two minutes of all five sound minutes in the extension.
  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.equal(hhmm(night.wake_at), '07:15');
  assert.equal(night.awake_minutes, baseline.awake_minutes + 5);
  assert.equal(night.asleep_minutes, baseline.asleep_minutes - 5);
  assert.equal(night.wake_count, baseline.wake_count + 1);
});

test('#1159: a watched still night with short unwitnessed sound bursts remains ok, not empty', () => {
  // Without the empty-bed guard this night reads `empty` (no wake, no awake minute, no in-bed movement), and a final
  // `empty` can delete the timelapse frames. Each burst is under the 20-minute sustained-sound bar, so only the guard
  // keeps the night `ok` (the mutation run found the sustained-sound fixture below no longer exercised it).
  laySamples(at(19, 30), at(7, 0, 1), [], STILL_EMPTY);
  for (const [from, to] of [[at(1, 0, 1), at(1, 8, 1)], [at(3, 0, 1), at(3, 8, 1)]]) {
    db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
      .run(CAM, sqlTime(from), sqlTime(to));
  }
  assert.equal(computeNight(CHILD, DATE).status, 'ok');
});

test('#1159: a cry exactly three minutes before or after a lone sound minute does not extend a movement wake', () => {
  // The witness window is +-2 minutes on BOTH sides (the mutation run found only the "after" side was pinned). A lone
  // sound minute 3 minutes after a movement wake is bridged into that wake only if a witness reaches it.
  const build = () => {
    laySamples(at(19, 30), at(7, 0, 1), [[at(22, 0), at(22, 6)]], STILL_OCCUPIED);
    db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start = ?').run(CAM, sqlTime(at(22, 9)));
  };
  build();
  const baseline = computeNight(CHILD, DATE).awake_minutes;
  cryAlert(at(22, 6, 0, 30)); // 3 minutes before the sound minute
  assert.equal(computeNight(CHILD, DATE).awake_minutes, baseline);
  db.prepare('DELETE FROM detection_events').run();
  cryAlert(at(22, 12, 0, 30)); // 3 minutes after
  assert.equal(computeNight(CHILD, DATE).awake_minutes, baseline);
  db.prepare('DELETE FROM detection_events').run();
  cryAlert(at(22, 7, 0, 30)); // 2 minutes before: the control, the sound minute now counts and the wake grows
  assert.ok(computeNight(CHILD, DATE).awake_minutes > baseline);
});

test('#1159: a watched still night with sustained sound remains ok, not empty', () => {
  laySamples(at(19, 30), at(7, 0, 1), [], STILL_EMPTY);
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
    .run(CAM, sqlTime(at(1, 0, 1)), sqlTime(at(1, 30, 1)));
  assert.equal(computeNight(CHILD, DATE).status, 'ok');
});

test('#1159: 20 consecutive sound-only minutes count from the first minute', () => {
  soundOnlyNight();
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
    .run(CAM, sqlTime(at(2, 0, 1)), sqlTime(at(2, 20, 1)));
  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(night.wake_count, 2);
  assert.equal(night.timeline.find((m) => m.t === sqlTime(at(2, 0, 1))).state, 'active');
  assert.equal(night.segments.find((s) => s.state === 'wake' && s.from_at === sqlTime(at(2, 0, 1)))?.minutes, 20);
  assert.equal(night.segments.filter((s) => ['asleep', 'stir'].includes(s.state))
    .reduce((n, s) => n + s.minutes, 0), night.asleep_minutes);
});

test('#1159: 19 sound-only minutes and two runs split by silence stay discounted', () => {
  soundOnlyNight();
  const setSound = (from, to) => db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
    .run(CAM, sqlTime(from), sqlTime(to));
  setSound(at(2, 0, 1), at(2, 19, 1));
  assert.equal(computeNight(CHILD, DATE).wake_count, 1);
  db.prepare('UPDATE activity_samples SET sound_peak = 0 WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
    .run(CAM, sqlTime(at(2, 0, 1)), sqlTime(at(2, 20, 1)));
  setSound(at(2, 0, 1), at(2, 10, 1));
  setSound(at(2, 11, 1), at(2, 21, 1));
  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(night.wake_count, 1);
  assert.equal(night.timeline.find((m) => m.t === sqlTime(at(2, 11, 1))).state, 'quiet');
});

test('#1159: sustained sound at bedtime does not delay onset', () => {
  laySamples(at(19, 30), at(7, 0, 1), [[at(22, 0), at(22, 6)]], STILL_OCCUPIED);
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(19, 30)));
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
    .run(CAM, sqlTime(at(19, 30)), sqlTime(at(20, 0)));
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '19:30');
});

test('#1159: sustained sound after the window counts in the metrics extension', (t) => {
  laySamples(at(19, 30), at(7, 50, 1), [[at(22, 0), at(22, 6)], [at(7, 27, 1), at(7, 30, 1)]], STILL_OCCUPIED);
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(7, 30, 1)));
  t.mock.timers.enable({ apis: ['Date'], now: at(8, 0, 1).getTime() });
  const baseline = computeNight(CHILD, DATE);
  assert.equal(hhmm(baseline.wake_at), '07:30');
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
    .run(CAM, sqlTime(at(7, 1, 1)), sqlTime(at(7, 21, 1)));
  const night = computeNight(CHILD, DATE);
  assert.equal(night.awake_minutes, baseline.awake_minutes + 20);
  assert.equal(night.asleep_minutes, baseline.asleep_minutes - 20);
});

test('#1159: movement followed by 60 sound-only minutes keeps the morning wake at movement', () => {
  laySamples(at(19, 30), at(7, 0, 1), [[at(22, 0), at(22, 6)], [at(5, 59, 1), at(6, 0, 1)]], STILL_OCCUPIED);
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
    .run(CAM, sqlTime(at(6, 0, 1)), sqlTime(at(7, 0, 1)));
  assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '05:59');
});

test('#1159: the final nightly pass stores a sound-heavy still night as ok', async (t) => {
  db.prepare('DELETE FROM sleep_nights WHERE child_id = ?').run(CHILD);
  laySamples(at(19, 30), at(7, 0, 1), [], STILL_EMPTY);
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
    .run(CAM, sqlTime(at(1, 0, 1)), sqlTime(at(1, 8, 1)));
  t.mock.timers.enable({ apis: ['Date'], now: at(12, 0, 1).getTime() });
  runNightlySleepJob();
  assert.equal(db.prepare('SELECT status FROM sleep_nights WHERE child_id = ? AND night_date = ?').get(CHILD, DATE)?.status, 'ok');
  await new Promise((resolve) => setTimeout(resolve, 100)); // let the job's deferred snapshot refresh finish before DB teardown
});

after(() => {
  db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('early bedtime: sleep starting before the window is measured from when it started', () => {
  // Put down at 18:38, 52 minutes before the 19:30 window opens; sleeps through, stirs once at 02:00.
  // STILL_OCCUPIED, not the default floor: the child IS in this bed, and an early bedtime now has to
  // show it (an empty room satisfies every other early-bedtime guard — that is the 2026-08-28 bug).
  laySamples(at(18, 20), at(7, 0, 1), [[at(2, 0, 1), at(2, 8, 1)]], STILL_OCCUPIED);
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(18, 38)));

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  // The room is already quiet when the put-down lands, so the settle IS the put-down minute.
  assert.equal(hhmm(night.onset_at), '18:38');
  assert.ok(night.onset_at < night.window_start, 'onset must precede the configured window start');
  // The counted night runs from the real onset to the window end — longer than the 690-minute window.
  const expected = Math.round((at(7, 0, 1).getTime() - new Date(night.onset_at.replace(' ', 'T') + 'Z').getTime()) / 60000);
  assert.equal(night.asleep_minutes + night.awake_minutes, expected);
  assert.ok(expected > 690, 'an early night must count MORE minutes than the window itself');
});

test('early bedtime is ignored without a put-down: a quiet room is not a sleeping child', () => {
  // Identical to the night above, minus the into_bed. Quiet alone must never move onset earlier —
  // this is the guard that stops an empty room reading as an early bedtime.
  laySamples(at(18, 20), at(7, 0, 1), [[at(2, 0, 1), at(2, 8, 1)]]);

  const night = computeNight(CHILD, DATE);
  assert.equal(hhmm(night.onset_at), '19:30', 'onset should clamp to the window start');
});

test('a nap the child woke from is not mistaken for the start of the night', () => {
  // Down at 16:45 — deliberately INSIDE the 3h lookbehind, so the nap is a real candidate that guard 2
  // has to reject, rather than one that falls out of range and passes for the wrong reason. Up again at
  // 17:30 (a qualifying awakening before the window), then the real bedtime inside the window. The
  // 02:00 stirring keeps this an ordinary occupied night — without some in-window movement the whole
  // night reads as an empty bed and onset is null, which would fail this assertion for an unrelated reason.
  laySamples(at(16, 0), at(7, 0, 1), [
    [at(17, 30), at(17, 45)],
    [at(19, 0), at(19, 25)],
    [at(2, 0, 1), at(2, 9, 1)],
  ]);
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(16, 45)));

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.ok(night.onset_at >= night.window_start, 'the nap must not be adopted as onset');
});

test('early bedtime is ignored when those minutes were never observed', () => {
  // A put-down before the window, but sampling only starts once the window opens — so the "sleep"
  // before it is a data gap, not an observation. Unsampled minutes read as quiet, so without this
  // guard the gap itself would be claimed as sleep.
  laySamples(at(19, 30), at(7, 0, 1), [[at(19, 35), at(19, 42)], [at(2, 0, 1), at(2, 9, 1)]]);
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(18, 30)));

  const night = computeNight(CHILD, DATE);
  assert.ok(night.onset_at >= night.window_start, 'must not claim sleep across an unsampled stretch');
});

test('empty bed: a night nobody slept in is reported as empty, not as perfect sleep', () => {
  // The regression this exists for: with a child away, this night scored `ok` with 11h06m asleep and
  // zero wake-ups, because an empty room is quiet and quiet reads as sleep.
  laySamples(at(19, 30), at(7, 0, 1), []);

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'empty');
  assert.equal(night.asleep_minutes, null, 'an empty bed must not report a duration');
  assert.equal(night.onset_at, null);
  assert.equal(night.wake_at, null);
  // Distinct from no_data: we DID watch. Coverage proves it, and drives the wording in the UI.
  assert.ok(night.coverage_minutes > 600, 'coverage must survive so empty reads differently from no_data');
});

test('empty bed does not fire for an occupied night', () => {
  // A real child stirs. The quietest occupied night on record still peaked at 0.2883 with one
  // awakening and 10 awake minutes; all three empty-bed conditions must fail here.
  laySamples(at(19, 30), at(7, 0, 1), [
    [at(19, 35), at(19, 42)],
    [at(1, 0, 1), at(1, 9, 1)],
    [at(6, 30, 1), at(7, 0, 1)],
  ]);

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.ok(night.wake_count > 0);
  assert.ok(night.asleep_minutes > 0);
});

// --- Promotion of the transition-derived times to authoritative -------------------------------
//
// The shape below is the real 2026-08-25 night: the child got out of bed at 05:09 and never went back,
// but a parent handled the bed later in the morning, and the movement-only rule read that as the wake.
// Ground truth confirmed 05:09, so the movement-only answer was 89 minutes late.
function layDepartureNight({ withTransition }) {
  laySamples(at(19, 30), at(7, 0, 1), [
    [at(19, 30), at(19, 40)], // settling
    [at(23, 0), at(23, 6)], // a real awakening
    [at(2, 0, 1), at(2, 8, 1)], // another
    [at(5, 0, 1), at(5, 9, 1)], // stirs, then gets out of bed
    [at(6, 45, 1), at(7, 0, 1)], // a parent handling the empty bed afterwards
  ]);
  if (withTransition) insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(5, 9, 1)));
}

test('a corroborated departure becomes the authoritative wake time', () => {
  layDepartureNight({ withTransition: true });

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.equal(hhmm(night.wake_at), '05:09', 'the real departure, not the later bed-handling');
  // The movement-only figure is kept so the two methods stay comparable night by night.
  assert.equal(hhmm(night.wake_at_algo), '06:45');
  assert.equal(hhmm(night.wake_at_shadow), '05:09');
});

// ROADMAP §1.2 item 2 (2026-09-12): bed_transitions grew two new evidence columns, out_peak/out_frames.
// They are recorded now but consulted by NOTHING yet — this is the direct test of that claim, not just
// an assertion of it. If a future change makes computeNight read them, this test is the one that has
// to change on purpose, not silently start failing.
test('the new out_peak/out_frames evidence columns change nothing about computeNight yet', () => {
  const insertTransitionWithEvidence = db.prepare(
    `INSERT INTO bed_transitions (camera_id, type, peak, created_at, out_peak, out_frames) VALUES (?, ?, ?, ?, ?, ?)`
  );
  layDepartureNight({ withTransition: false });
  insertTransitionWithEvidence.run(CAM, 'out_of_bed', 0.4, sqlTime(at(5, 9, 1)), 0.057, 4);
  const withEvidence = computeNight(CHILD, DATE, { includeTimeline: true });

  db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(5, 9, 1))); // same row, evidence columns NULL
  const withoutEvidence = computeNight(CHILD, DATE, { includeTimeline: true });

  assert.deepEqual(withEvidence, withoutEvidence, 'byte-identical output regardless of the new columns');
});

test('adopting the departure also shortens the recorded sleep', () => {
  // The point of computing the adoption BEFORE the metrics: promoting only the displayed time would
  // leave "asleep" still counting the 96 minutes after the child had already left the bed.
  layDepartureNight({ withTransition: true });
  const promoted = computeNight(CHILD, DATE);

  db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
  const movementOnly = computeNight(CHILD, DATE);

  assert.ok(
    promoted.asleep_minutes < movementOnly.asleep_minutes,
    `promoted (${promoted.asleep_minutes}) must be shorter than movement-only (${movementOnly.asleep_minutes})`
  );
  // Both onset and the counted awakenings are unchanged; only the end of the night moved.
  assert.equal(promoted.onset_at, movementOnly.onset_at);
  assert.equal(promoted.wake_count, movementOnly.wake_count);
  const span = Math.round((utcMs(promoted.wake_at) - utcMs(promoted.onset_at)) / 60000);
  assert.equal(promoted.asleep_minutes + promoted.awake_minutes, span);
});

test('with nothing corroborating it, the wake falls back to the movement-only value', () => {
  // Adoption is safe by construction: no transition means exactly the old behaviour.
  layDepartureNight({ withTransition: false });

  const night = computeNight(CHILD, DATE);
  assert.equal(hhmm(night.wake_at), '06:45');
  assert.equal(night.wake_at, night.wake_at_algo, 'must be identical to the movement-only figure');
});

// --- The departure scan waits for real elapsed time, not just calendar time (issue #350) -----------
//
// Same shape as layDepartureNight: real awakenings peppered through the night so the absence-scan's
// candidate genuinely STARTS at the final activity block, not at onset — a fixture that's simply quiet
// from onset onward would have the scan find one giant candidate absence starting at onset, which
// nothing corroborates, and prove nothing about the exit itself. Samples are laid through 07:30
// (30 min past the 07:00 window end) regardless of which test uses this — the frozen clock in each
// test is what actually determines how much of that data the departure scan can see: extRows is
// always fetched for the full 3h calendar lookahead, but cribActExt/cribOccExt are only ever SIZED to
// `evidenceCutoffMs`, so anything past the frozen "now" is fetched and then discarded as
// out-of-bounds — exactly like it would be if it hadn't happened yet.
function layLateExitNight() {
  laySamples(at(19, 30), at(7, 30, 1), [
    [at(19, 30), at(19, 40)], // settling
    [at(23, 0), at(23, 6)], // a real awakening
    [at(6, 49, 1), at(6, 59, 1)], // stirs, then gets out right at window end
  ]);
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(6, 59, 1, 30)));
}

// --- Missing data is never counted as confirmed sleep (issue #442) ---------------------------------
//
// state[] (the per-minute null/false/true array built above) was always correctly tri-state, but a
// single collapsing line right after the coverage gate folded null (no sample) and false (confirmed
// quiet) into the same boolean — so onset detection, duration accumulation, and the displayed segment
// bar could not tell a camera outage from real silence. This block is the regression coverage for that
// fix: it must not be possible to establish onset from inside an outage, count an outage as asleep
// minutes, extend the longest confirmed-quiet run across one, or disagree with the raw timeline about
// what a gap minute is.
describe('★★ missing data is never counted as confirmed sleep (issue #442)', () => {
  test('★★★ THE FIX: the issue\'s own repro — a long outage cannot seed onset or become "confirmed" sleep', () => {
    // Mirrors the issue's literal reproduction: a brief settle, then a genuine camera outage (no rows
    // at all, not quiet ones) long enough to have satisfied the OLD quiet-run test on its own, then
    // real confirmed-quiet data through to the window end. Before this fix: onset landed at 19:35 (the
    // START of the outage, the collapsed active[] reading it as 15+ minutes of "quiet") and
    // asleep_minutes counted the whole 205-minute outage as sleep.
    laySamples(at(19, 30), at(19, 35), [[at(19, 30), at(19, 35)]]);
    // deliberately NO laySamples call for 19:35–23:00 — a genuine 205-minute outage, not quiet data
    laySamples(at(23, 0), at(7, 0, 1), []);

    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.onset_at), '23:00', 'onset must not be established from inside the outage');
    assert.equal(night.asleep_minutes, 480, 'only the real confirmed-quiet span (23:00-07:00) counts');
    assert.equal(night.unknown_minutes, 0, 'the outage sits entirely before onset, so it never enters the metrics span');
  });

  test('★★ a gap strictly AFTER onset breaks the longest confirmed-quiet stretch, not extend it', () => {
    // Onset is established normally from real quiet BEFORE the gap, so this isolates accumulateMetrics'
    // handling from firstQuietRunFrom's — a fix that only touched onset detection would still pass this
    // fixture's asleep_minutes/longest_stretch_minutes with the old, wrong numbers.
    laySamples(at(19, 30), at(20, 0), [[at(19, 30), at(19, 35)]]); // settle, then 25 real quiet minutes
    // deliberately NO laySamples call for 20:00–23:20 — a genuine 200-minute outage
    laySamples(at(23, 20), at(7, 0, 1), []); // real confirmed quiet the rest of the night

    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.onset_at), '19:35');
    assert.equal(night.unknown_minutes, 200, 'the outage minutes must be counted, not silently absorbed');
    assert.equal(night.asleep_minutes, 485, 'only the CONFIRMED quiet minutes count as asleep (25 + 460)');
    assert.equal(
      night.longest_stretch_minutes, 460,
      'the longest run is the post-gap quiet stretch alone — the outage must not bridge it to the pre-gap one'
    );
  });

  test('a brief gap INSIDE an already-established wake is still counted as awake, not lost or manufactured as sleep', () => {
    // Real activity on both sides of a short (<= WAKE_GAP_MIN) data gap — the surrounding evidence
    // already proves the child was awake through it, so it bridges into one wake exactly like a real
    // quiet gap would (unchanged, pre-existing markWakeRuns behavior — this test pins that the fix
    // does not disturb it). The gap must not be pulled back out into unknown_minutes once it is part
    // of a confirmed wake.
    laySamples(at(19, 30), at(22, 0), [[at(19, 30), at(19, 35)]]);
    laySamples(at(22, 0), at(22, 3), [[at(22, 0), at(22, 3)]]); // 3 real active minutes
    // deliberately NO laySamples call for 22:03–22:05 — a 2-minute outage, inside WAKE_GAP_MIN
    laySamples(at(22, 5), at(7, 0, 1), [[at(22, 5), at(22, 8)]]); // 3 more real active minutes, then quiet

    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(night.wake_count, 1, 'one bridged wake, not two, and not silently dropped');
    assert.equal(night.unknown_minutes, 0, 'the bridged gap belongs to the wake, not to unknown');
  });

  test('coverage boundary: one minute below MIN_COVERAGE_FRAC is no_data, exactly at it is not', () => {
    // Window is 690 minutes (19:30-07:00); MIN_COVERAGE_FRAC = 0.5 ⇒ the boundary is 345 minutes. The
    // existing 'a night with too few samples is no_data' test sits well clear of this line (90 min of
    // 690) — this is the boundary itself, both sides.
    //
    // Both sides carry a real settle (19:30-19:35). They used to be all-quiet, and the 345 side then
    // "cleared the gate" by reading `empty` — the only non-no_data answer an all-quiet night has. Since
    // #508 a night watched below EMPTY_MIN_COVERAGE_FRAC (0.9) can never be `empty` (it is `no_data`),
    // so an all-quiet fixture could no longer tell "cleared the coverage gate" from "stopped by the empty
    // guard". With movement in it the night scores `ok` once it clears the gate, which is what this
    // boundary is about. The empty-side boundary is pinned in sleep-zero-frame-minutes.test.js (T6*).
    laySamples(at(19, 30), at(1, 14, 1), [[at(19, 30), at(19, 35)]]); // 344 real minutes — one short
    assert.equal(computeNight(CHILD, DATE).status, 'no_data', '344/690 must still be no_data');
  });

  test('...and 345 real minutes clears the coverage gate', () => {
    laySamples(at(19, 30), at(1, 15, 1), [[at(19, 30), at(19, 35)]]); // 345 real minutes — exactly the boundary
    const night = computeNight(CHILD, DATE);
    assert.equal(night.coverage_minutes, 345);
    assert.notEqual(night.status, 'no_data', '345/690 must clear the coverage gate');
  });

  test('the segment bar and the raw timeline agree on a gap minute', () => {
    // The issue's second complaint: out.timeline (built from state[] directly) already correctly
    // called a gap minute 'gap', while out.segments (built from the collapsed active[]) called the
    // SAME minute 'asleep'. Direct regression for that disagreement.
    laySamples(at(19, 30), at(20, 0), [[at(19, 30), at(19, 35)]]);
    laySamples(at(23, 20), at(7, 0, 1), []);
    // deliberately NO laySamples call for 20:00–23:20

    const night = computeNight(CHILD, DATE, { includeTimeline: true });
    const gapMinute = night.timeline.find((m) => hhmm(m.t) === '21:00');
    assert.equal(gapMinute.state, 'gap', 'sanity: the raw timeline must call this a gap');

    // Match by real timestamp, not array index — night.segments starts from `display_start` (the
    // earlier of onset/window-start/put-down), while night.timeline starts from the analysis origin
    // (which includes the lookbehind), so the two arrays are not index-aligned with each other.
    const gapMs = utcMs(gapMinute.t);
    const seg = night.segments.find((s) => gapMs >= utcMs(s.from_at) && gapMs < utcMs(s.to_at));
    assert.equal(seg.state, 'gap', 'the displayed segment for the SAME minute must say the same thing');
  });

  test('the same holds BEFORE onset, not only inside the sleep span (adversarial review finding)', () => {
    // The first draft's label() fix only replaced 'asleep' with 'gap' inside [onset, sleepEnd) — a gap
    // sitting before onset (exactly the issue's own headline repro) still showed as 'settling', a
    // different but equally wrong positive claim about a stretch nobody observed.
    laySamples(at(19, 30), at(19, 35), [[at(19, 30), at(19, 35)]]);
    laySamples(at(23, 0), at(7, 0, 1), []);
    // deliberately NO laySamples call for 19:35–23:00

    const night = computeNight(CHILD, DATE, { includeTimeline: true });
    const gapMinute = night.timeline.find((m) => hhmm(m.t) === '21:00');
    assert.equal(gapMinute.state, 'gap');
    assert.ok(utcMs(gapMinute.t) < utcMs(night.onset_at), 'sanity: this minute really is before onset');

    const gapMs = utcMs(gapMinute.t);
    const seg = night.segments.find((s) => gapMs >= utcMs(s.from_at) && gapMs < utcMs(s.to_at));
    assert.equal(seg.state, 'gap', 'a pre-onset gap must not display as "settling"');
  });

  test('★★★ a flaky camera (scattered single-minute gaps) still reports the night, not "no sleep" (adversarial review finding)', () => {
    // A REAL, ordinary, fully-occupied quiet night — just with a camera dropping one sample every 5
    // minutes (a flaky connection, not an outage). The first draft of this fix required every
    // ONSET_QUIET_MIN window to be 100% sampled, so a gap recurring more often than every 15 minutes
    // meant NO window anywhere in the whole night was ever fully observed — the entire night came back
    // `status: 'no_sleep'` ("No clear sleep detected overnight"), a far worse, far more visible wrong
    // answer than the bug being fixed.
    laySamples(at(19, 30), at(19, 35), [[at(19, 30), at(19, 35)]]); // brief settle
    for (let t = at(19, 35); t < at(7, 0, 1); t = new Date(t.getTime() + 60000)) {
      const sinceSettle = Math.round((t.getTime() - at(19, 35).getTime()) / 60000);
      if (sinceSettle % 5 === 4) continue; // deliberately skip one minute in five
      insertSample.run(CAM, sqlTime(t), STILL_EMPTY, STILL_EMPTY);
    }

    const night = computeNight(CHILD, DATE);
    assert.notEqual(night.status, 'no_sleep', 'a flaky camera must not read as "no sleep all night"');
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.onset_at), '19:35', 'onset must still be found promptly, not blocked by scattered gaps');
  });

  test('★★ the put-down-anchored search also treats a gap as unknown, not confirmed quiet (adversarial review finding)', () => {
    // Isolates activeForOnset's OWN null-propagation from firstQuietRunFrom's (the unanchored search
    // already has dedicated coverage above). A mutant removing JUST activeForOnset's null guard
    // survived the full suite before this test existed, because every other put-down/outage fixture
    // on record also trips a DIFFERENT, independent guard (`state[q] === null`, checked right after
    // the put-down loop) that happens to catch the same bug for an unrelated reason. This fixture
    // keeps a real sample exactly at the put-down so that other guard passes regardless, isolating
    // this one.
    insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(19, 0)));
    laySamples(at(19, 0), at(19, 1), [], STILL_OCCUPIED); // one real quiet minute right at the put-down
    // deliberately NO laySamples call for 19:01–19:16 — a genuine 15-minute outage
    // A brief real stir well after onset — an occupied night, not the empty-bed guard's "nobody in the
    // bed all night" case, which a fixture with zero active minutes anywhere would otherwise trip.
    laySamples(at(19, 16), at(7, 0, 1), [[at(2, 0, 1), at(2, 3, 1)]], STILL_OCCUPIED);

    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.ok(
      night.onset_at >= sqlTime(at(19, 16)),
      `onset must not be established from inside the outage (got ${hhmm(night.onset_at)})`
    );
  });
});

describe('★ departure confirmation waits for real elapsed time, not just calendar time (issue #350)', () => {
  test('★ THE FIX: a departure is NOT confirmed moments after it happens, before real time proves it', (t) => {
    layLateExitNight();
    // "Now" is only ~2 real minutes after the 06:59:30 exit — nowhere near the 20 (MORNING_ABSENCE_MIN)
    // minutes of real silence the departure scan requires to confirm it.
    t.mock.timers.enable({ apis: ['Date'], now: at(7, 1, 1).getTime() });
    const night = computeNight(CHILD, DATE);
    assert.notEqual(
      hhmm(night.wake_at), '06:59',
      'confirmed a departure before enough real time had elapsed to actually prove it'
    );
  });

  test('the SAME departure IS confirmed once enough real time has actually elapsed', (t) => {
    layLateExitNight();
    t.mock.timers.enable({ apis: ['Date'], now: at(7, 30, 1).getTime() }); // 31 real minutes later
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.wake_at), '06:59');
  });

  test('19 real elapsed minutes still is not enough; 20 is — the boundary, both sides', (t) => {
    layLateExitNight();
    // Offset from the exit's OWN floored minute (06:59:00, what txIdx actually resolves it to — see
    // issue #260), not its exact instant (06:59:30): the array bound rounds `now` to the nearest
    // minute, so anchoring 19 minutes past the exact instant lands on a whole-minute boundary that
    // rounds up, silently granting a free extra minute of confirmed-quiet runway. Anchoring on the
    // same floored minute the gap itself starts from is the only way to land exactly on 19 vs 20.
    t.mock.timers.enable({ apis: ['Date'], now: at(6, 59, 1).getTime() + 19 * 60000 });
    assert.notEqual(hhmm(computeNight(CHILD, DATE).wake_at), '06:59', '19 elapsed minutes confirmed it early');
  });

  test('...20 real elapsed minutes does', (t) => {
    layLateExitNight();
    t.mock.timers.enable({ apis: ['Date'], now: at(6, 59, 1).getTime() + 20 * 60000 });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:59');
  });

  test('a camera outage right after the exit is not silently read as confirming quiet', (t) => {
    // Same shape, but nothing is ever recorded after the exit — a dead camera, not an observed empty
    // bed. Clock frozen well past the full horizon: if a real absence were what's missing here, more
    // time waiting would not help, which is exactly what distinguishes this from the tests above.
    laySamples(at(19, 30), at(6, 59, 1), [
      [at(19, 30), at(19, 40)],
      [at(23, 0), at(23, 6)],
      [at(6, 49, 1), at(6, 59, 1)],
    ]);
    insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(6, 59, 1, 30)));
    t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });
    assert.notEqual(
      hhmm(computeNight(CHILD, DATE).wake_at), '06:59',
      'an unobserved gap (offline camera) must not count as confirming silence'
    );
  });

  test('a fully observed departure, clock frozen well past the horizon — unchanged control', (t) => {
    layDepartureNight({ withTransition: true }); // fixture already fully observed, well inside the window
    t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '05:09');
  });

  test('a duplicate activity_samples row for the same minute must not erase real movement (adversarial review finding)', (t) => {
    laySamples(at(19, 30), at(7, 10, 1), [
      [at(19, 30), at(19, 40)],
      [at(23, 0), at(23, 6)],
      [at(6, 49, 1), at(6, 59, 1)], // stirs, then gets out right at window end
    ]);
    // Two consecutive minutes of REAL movement, each recorded as TWO rows for the same bucket.
    // activity_samples has no uniqueness constraint on (camera_id, bucket_start) — see db.js — and the
    // rows are real: before #447 a forced flush could catch real motion mid-minute and the regular
    // interval flush then write a near-zero remainder under the same flush-time label; since #447 the
    // tracker writes each minute once, but a wall clock that steps back more than two minutes makes it
    // re-baseline and write the repeated minutes' labels again (activityTracker.test.js, "steps back an
    // HOUR"), and pre-#447 rows stay for the table's 30-day retention. The active row is first (lower rowid),
    // the quiet row second — exactly the ordering that would let a last-write-wins implementation
    // silently erase the real movement this test plants, which is what happened before this fix
    // (found by adversarial review, not by this suite).
    insertSample.run(CAM, sqlTime(at(7, 10, 1)), 0.4, 0.6);
    insertSample.run(CAM, sqlTime(at(7, 10, 1)), 0.0002, 0.0002);
    insertSample.run(CAM, sqlTime(at(7, 11, 1)), 0.4, 0.6);
    insertSample.run(CAM, sqlTime(at(7, 11, 1)), 0.0002, 0.0002);
    laySamples(at(7, 12, 1), at(7, 30, 1), []);
    insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(6, 59, 1, 30)));

    t.mock.timers.enable({ apis: ['Date'], now: at(7, 30, 1).getTime() });
    assert.notEqual(
      hhmm(computeNight(CHILD, DATE).wake_at), '06:59',
      'the two real active minutes (each masked by a duplicate quiet row) must still break the confirming quiet run'
    );
  });

  test('a lone active blip next to an UNOBSERVED gap must not be bridged (adversarial review finding)', (t) => {
    // Found by adversarial review, not by this suite: a targeted mutation reverting ONLY bridged()'s
    // right-hand neighbor check from `=== false` to truthy/falsy survived every existing test, because
    // none of them puts a genuine data gap (null) immediately next to an isolated active blip — the one
    // case where the two versions disagree (`!(x || null)` is `true` since `null` is falsy, exactly the
    // "unobserved counts as quiet enough to bridge" bug issue #350 exists to fix). The left neighbor can
    // never discriminate this (see bridged()'s own comment for why); only the right one can.
    //
    // 19 real minutes of confirmed quiet after the exit, then a lone active blip, then a genuine outage
    // (no sample at all — not a quiet reading) immediately after it, then quiet resumes. Strict bridged()
    // must refuse to bridge the blip (its right neighbor is unobserved, not confirmed-quiet), so the run
    // stops one minute short of MORNING_ABSENCE_MIN (19, not 20) — and the second run that starts once
    // quiet resumes starts too far from the transition to be corroborated. Loose bridged() incorrectly
    // treats the null neighbor as "quiet enough", stitching the run to exactly 20 minutes and confirming
    // the departure a mutation-tester should have caught.
    laySamples(at(19, 30), at(6, 59, 1), [
      [at(19, 30), at(19, 40)],
      [at(23, 0), at(23, 6)],
      [at(6, 49, 1), at(6, 59, 1)], // stirs, then gets out
    ]);
    laySamples(at(6, 59, 1), at(7, 18, 1), []); // 19 min confirmed quiet after the exit
    insertSample.run(CAM, sqlTime(at(7, 18, 1)), 0.4, 0.6); // a lone active blip
    // (deliberately NO sample at 07:19 — a genuine outage, not confirmed quiet)
    laySamples(at(7, 20, 1), at(7, 40, 1), []); // quiet resumes after the gap
    insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(6, 59, 1, 30)));

    t.mock.timers.enable({ apis: ['Date'], now: at(7, 40, 1).getTime() });
    assert.notEqual(
      hhmm(computeNight(CHILD, DATE).wake_at), '06:59',
      'a blip next to an UNOBSERVED (not confirmed-quiet) neighbor must not be bridged into a qualifying absence'
    );
  });
});

// --- The metrics span extends to match a confirmed post-window departure (issue #352) --------------
//
// Same shape as layLateExitNight, but the exit itself falls PAST window_end (07:00), not right at it —
// this is what actually exercises the metrics extension. Issue #350's totalMinExt only stops the
// departure SCAN from reading time that hasn't happened yet; it does nothing for the totals unless the
// metrics span itself is widened to match, which is this issue's own fix. Quiet from the exit through
// 07:40 gives 20+ real minutes to corroborate it, comfortably past MORNING_ABSENCE_MIN.
function layPostWindowExitNight() {
  laySamples(at(19, 30), at(7, 40, 1), [
    [at(19, 30), at(19, 40)], // settling
    [at(23, 0), at(23, 6)], // a real awakening
    [at(6, 50, 1), at(7, 15, 1)], // active right through window close and past it, then gets out
  ]);
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(7, 15, 1, 30)));
}

describe('★ the metrics span extends to match a confirmed post-window departure (issue #352)', () => {
  test('late exit with quiet data: totals span onset→the real wake, not onset→window end', (t) => {
    layPostWindowExitNight();
    t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() }); // well past the evidence horizon
    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.wake_at), '07:15', 'the post-window departure must be adopted');
    const span = Math.round((utcMs(night.wake_at) - utcMs(night.onset_at)) / 60000);
    assert.equal(
      night.asleep_minutes + night.awake_minutes, span,
      'totals must cover the full onset-to-wake span, not stop at window end (07:00)'
    );
  });

  test('★ wake_at_algo is unaffected by a post-window transition adoption', (t) => {
    layPostWindowExitNight();
    t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.wake_at), '07:15', 'sanity: the departure IS adopted for the displayed wake');
    assert.equal(
      hhmm(night.wake_at_algo), '06:50',
      'the movement-only shadow figure must reflect only what movement showed by window close, unmoved by the later transition adoption'
    );
  });

  test('late exit with intervening active minutes: counted as awake, not folded into asleep', (t) => {
    laySamples(at(19, 30), at(8, 20, 1), [
      [at(19, 30), at(19, 40)],
      [at(23, 0), at(23, 6)],
      [at(7, 5, 1), at(7, 12, 1)], // an intervening wake, well after window end
      [at(7, 40, 1), at(7, 50, 1)], // stirs, then actually gets out
    ]);
    insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(7, 50, 1, 30)));
    t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });

    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.wake_at), '07:50');
    assert.equal(night.wake_count, 3, 'the intervening post-window wake must be counted separately, not merged into sleep');
    const span = Math.round((utcMs(night.wake_at) - utcMs(night.onset_at)) / 60000);
    assert.equal(night.asleep_minutes + night.awake_minutes, span);
  });

  test('★★ late exit after a camera outage: the unobserved gap becomes unknown, not asleep (issue #442)', (t) => {
    laySamples(at(19, 30), at(7, 5, 1), [
      [at(19, 30), at(19, 40)],
      [at(23, 0), at(23, 6)],
    ]);
    // A genuine outage — no rows at all for 15 minutes, not just quiet ones — sitting INSIDE the
    // extension's span (issue #352's post-window pass, which used to default an unsampled extra
    // minute straight to quiet, exactly the pattern issue #442 fixes for the rest of computeNight
    // too). This is the "at the morning exit" case named in #442's own acceptance criteria: the
    // extension's tri-state twin (stateMetrics) must carry the same null-aware distinction the main
    // population loop's state[] does, not just default to "quiet" here.
    laySamples(at(7, 20, 1), at(7, 50, 1), [
      [at(7, 40, 1), at(7, 50, 1)], // stirs, then gets out
    ]);
    insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(7, 50, 1, 30)));
    laySamples(at(7, 50, 1), at(8, 20, 1), []); // confirmed quiet after the departure
    t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });

    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.wake_at), '07:50');
    const span = Math.round((utcMs(night.wake_at) - utcMs(night.onset_at)) / 60000);
    assert.equal(
      night.asleep_minutes + night.awake_minutes + night.unknown_minutes, span,
      'no crash / mis-total across the outage — every minute lands in exactly one bucket'
    );
    assert.equal(night.unknown_minutes, 15, 'the 15 unsampled minutes must be counted, not silently folded into asleep');
    assert.equal(night.awake_minutes, 16, 'and must not be counted as awake either — unchanged from before this fix');
  });

  test('★ an empty night does not retroactively flip once post-window data is examined', (t) => {
    laySamples(at(19, 30), at(7, 0, 1), []); // nobody in the bed all night — the window alone reads empty
    // Real activity AFTER the window closes, shaped exactly like a genuine departure — this is what the
    // metrics extension would otherwise pull in. The point of this test is that it must never get the
    // chance to: status is decided from window-bounded data alone, before this block is ever reached
    // (issue #352's ordering guarantee — see the comment above the empty-bed check in sleepAnalysis.js).
    laySamples(at(7, 0, 1), at(7, 40, 1), [[at(7, 5, 1), at(7, 15, 1)]]);
    insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(7, 15, 1, 30)));
    t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });

    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'empty', 'an empty night must not flip to ok once the post-window data is looked at');
    assert.equal(night.asleep_minutes, null);
    assert.equal(night.onset_at, null);
    assert.equal(night.wake_at, null);
  });
});

// --- A parent's arm in an empty bed must not hide the departure ------------------------------------
//
// The real 2026-08-29 morning (Child B, prod). He was up for the day at 06:00 and the bed then read
// EXACTLY 0.0000 for 47 minutes — broken by two lone minutes, 06:14 at 0.018 and 06:33 at 0.449, an
// adult reaching in. Those two minutes chopped the one real absence into runs of 13, 18 and 9, none of
// them reaching MORNING_ABSENCE_MIN, so the true departure was never even offered as a candidate and
// the wake was reported at 06:47 — 47 minutes late — on the next gap long enough to qualify.
function layBlippedDepartureNight() {
  // Occupied until 06:00, empty after: one still level across a departure would assert a bed that is
  // simultaneously empty and warm, which is the fixture bug that hid this for so long.
  laySamples(at(19, 30), at(6, 0, 1), [[at(19, 30), at(19, 40)]], STILL_OCCUPIED);
  laySamples(at(6, 0, 1), at(7, 30, 1), [
    [at(6, 0, 1), at(6, 1, 1)], // getting him out
    [at(6, 14, 1), at(6, 15, 1)], // a lone reach into the empty bed
    [at(6, 33, 1), at(6, 34, 1)], // and another
    [at(6, 43, 1), at(6, 48, 1)], // stripping the bed — five minutes, not a blip
  ], STILL_EMPTY);
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(6, 0, 1))); // the real departure
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(6, 47, 1))); // the parent, 47 min later
}

test('a lone minute of a parent reaching in does not break the morning absence', () => {
  layBlippedDepartureNight();

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.equal(hhmm(night.wake_at), '06:00', 'the departure, not the bed-stripping 47 minutes later');
});

// --- An exit that is reversed was not the morning departure -----------------------------------
//
// ★ THE HOLDOUT'S BIGGEST FINDING (10 nights scored, 2026-09-09). Child B's wake was reported HOURS
// early on four of ten nights: -121, -158, -102 and -30 minutes. The shape below is 2026-09-07.
//
// He stirred at 03:11, it registered as an out_of_bed, and he was back in bed a minute later — then
// slept so still that the bed read EMPTY (`MOTION_ACTIVE` = 0.01) right through to the real exit at
// 05:49. The gap test fired on the 03:11 exit and the night was reported as ending there.
//
// ⚠️ Measured, so nobody re-derives it: across those four false gaps the bed is 80-84% of minutes
// below 0.0005 and only 3-7% above 0.01, while Child A's spans run 21-24% above 0.01. Child B is the
// stiller sleeper, which is why it hit him on four nights and Child A on none. Lowering the empty-bed
// threshold to OCCUPANCY_MIN_PEAK does NOT separate them — micro-motion is 13-15% of Child B's false
// gaps and 13-18% of Child A's correct ones.
//
// What DOES separate them is already in the data and was being ignored: the into_bed one to three
// minutes later. The bound is not a new constant — MORNING_ABSENCE_MIN is the absence the rule
// requires, so a return inside it contradicts the very claim being made. On the real nights the false
// returns were 1-3 minutes and the true exit's next into_bed was 69.
// ⚠️ STILL_OCCUPIED until the real exit, and it is load-bearing, not decoration. The child IS in this
// bed from the stir until 05:49, so the bed carries occupancy-level micro-motion — which is precisely
// what the guard demands before it will believe the return. A fixture using the empty-bed floor would
// describe a bed nobody is in and would (correctly) not be treated as a reversal at all.
function layReversedExitNight() {
  laySamples(at(19, 30), at(5, 52, 1), [
    [at(19, 30), at(19, 40)], // settling
    [at(3, 11, 1), at(3, 13, 1)], // the stir: out of bed and straight back in
    [at(5, 49, 1), at(5, 52, 1)], // the real morning exit
  ], STILL_OCCUPIED);
  laySamples(at(5, 52, 1), at(7, 0, 1), [], STILL_EMPTY); // gone: the bed reads empty afterwards
  insertTransition.run(CAM, 'out_of_bed', 0.045, sqlTime(at(3, 11, 1)));
  insertTransition.run(CAM, 'into_bed', 0.023, sqlTime(at(3, 12, 1))); // back in bed one minute later
  insertTransition.run(CAM, 'out_of_bed', 0.039, sqlTime(at(5, 49, 1))); // the real departure
}

test('★ an exit reversed a minute later is not the morning departure', () => {
  layReversedExitNight();

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.equal(hhmm(night.wake_at), '05:49', 'the real exit, not the 03:11 stir he came straight back from');
});

test('★★ a spurious into_bed over an EMPTY bed does not cancel a real departure', () => {
  // ★★★ THE ADVERSARIAL REVIEW'S FINDING, and the reason the guard demands corroboration.
  //
  // The first version trusted the bare transition row. This night is a genuine 05:09 departure — bed
  // empty for the rest of the window — followed by a classifier-invented into_bed six minutes later
  // with NO occupancy behind it. Trusting it rejected the real departure, the scan found no later
  // candidate, and the night reported wake_at = NULL: "still asleep" for a child who had plainly got
  // up. That is worse than the bug the guard exists to fix, which at least produced a wrong time.
  //
  // 62% of this classifier's transitions are provably wrong (same type twice running), so an
  // uncorroborated into_bed is its documented failure mode rather than a contrived input.
  laySamples(at(19, 30), at(5, 9, 1), [[at(19, 30), at(19, 40)], [at(5, 0, 1), at(5, 9, 1)]], STILL_OCCUPIED);
  laySamples(at(5, 9, 1), at(7, 0, 1), [], STILL_EMPTY); // gone, and the bed reads empty
  insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(5, 9, 1))); // the real departure
  insertTransition.run(CAM, 'into_bed', 0.02, sqlTime(at(5, 15, 1))); // noise: nobody actually returned

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.equal(hhmm(night.wake_at), '05:09', 'an into_bed with an empty bed behind it is not a return');
  assert.ok(night.wake_at, 'and the night must not come back as "still asleep"');
});

// ★★ THE BOUNDARY ITSELF, both sides. The adversarial review found the guard's window had no test
// anywhere between 20 and 69 minutes: a mutant widening it to 50 minutes survived a green suite, as
// did narrowing it to 2. MORNING_ABSENCE_MIN is shared with the absence-length threshold and has
// already been retuned once (10 -> 20), so a future retune would silently move this window with
// nothing catching it. These two pin the edge rather than a comfortable distance from it.
const layReturnAfter = (mins) => {
  laySamples(at(19, 30), at(5, 52, 1), [
    [at(19, 30), at(19, 40)],
    [at(3, 11, 1), at(3, 13, 1)],
    [at(5, 49, 1), at(5, 52, 1)],
  ], STILL_OCCUPIED);
  laySamples(at(5, 52, 1), at(7, 0, 1), [], STILL_EMPTY);
  insertTransition.run(CAM, 'out_of_bed', 0.045, sqlTime(at(3, 11, 1)));
  insertTransition.run(CAM, 'into_bed', 0.023, sqlTime(at(3, 11 + mins, 1)));
  insertTransition.run(CAM, 'out_of_bed', 0.039, sqlTime(at(5, 49, 1)));
};

test('★★ a return at exactly MORNING_ABSENCE_MIN still cancels the exit', () => {
  layReturnAfter(20); // 20 minutes exactly — the boundary is inclusive
  assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '05:49');
});

test('★★ a return one minute past it does not', () => {
  layReturnAfter(21); // 21 minutes — outside the absence being claimed, so the exit stands
  assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '03:11');
});

test('★★ the occupancy witness window is CAPPED, not open to the end of the night', () => {
  // ⚠️ A review found that removing `Math.min(from + OCCUPANCY_WITNESS_MIN, totalMinExt)` — letting the
  // window run to the end of the timeline — survived the whole suite. Nothing pinned the cap, which is
  // the same boundary the index-convention defect lived on.
  //
  // Here the child stirs at 03:11 and does NOT come back: the bed is empty from 03:13 onwards, and the
  // only occupancy in the night sits far past the witness window, in the morning after a parent puts
  // him down again. Uncapped, that distant occupancy would corroborate the 03:12 return and cancel a
  // departure that really happened.
  laySamples(at(19, 30), at(3, 13, 1), [[at(19, 30), at(19, 40)], [at(3, 11, 1), at(3, 13, 1)]], STILL_OCCUPIED);
  laySamples(at(3, 13, 1), at(6, 30, 1), [], STILL_EMPTY); // gone — and 197 min is well past the 150-min window
  laySamples(at(6, 30, 1), at(7, 30, 1), [], STILL_OCCUPIED); // put back down long afterwards
  insertTransition.run(CAM, 'out_of_bed', 0.045, sqlTime(at(3, 11, 1)));
  insertTransition.run(CAM, 'into_bed', 0.023, sqlTime(at(3, 12, 1)));

  const night = computeNight(CHILD, DATE);
  assert.equal(hhmm(night.wake_at), '03:11', 'occupancy 197 minutes later must not vouch for the return');
});

test('★ but an exit is NOT disqualified by a return long afterwards', () => {
  // The guard must not eat the correct answer. On the same real night an into_bed followed the true
  // 05:49 exit at 06:58 — 69 minutes later, comfortably outside the absence the rule requires. A rule
  // that rejected any exit with a later into_bed anywhere in the quiet run would break this night
  // while "fixing" the one above, so both directions are pinned.
  laySamples(at(19, 30), at(7, 30, 1), [
    [at(19, 30), at(19, 40)],
    [at(5, 49, 1), at(5, 52, 1)], // the real exit
    [at(6, 58, 1), at(7, 2, 1)], // put back down for a morning nap, over an hour later
  ]);
  insertTransition.run(CAM, 'out_of_bed', 0.039, sqlTime(at(5, 49, 1)));
  insertTransition.run(CAM, 'into_bed', 0.09, sqlTime(at(6, 58, 1)));

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.equal(hhmm(night.wake_at), '05:49', 'a return 69 minutes later says nothing about the 05:49 exit');
});

// --- ...and the exit AFTER that return is the same movement, not a second departure ---------------
//
// ★★★ The guard above tests ONE transition, but the classifier's failure arrives as a CLUSTER. Real,
// prod, 2026-09-09 — the owner reported it ("he got out but went back to bed a few minutes later"):
//
//     out_of_bed 20:41:30 | into_bed 20:43:57 | out_of_bed 20:44:36 | (nothing until 05:17)
//
// The guard above correctly rejects 20:41:30. Then 20:44:36 — 39 seconds after the return, and
// reversed by nothing, because nothing follows it — corroborates the very gap the return falsified.
// The bed stays under MOTION_ACTIVE for hours after it (it does NOT read "exactly 0.0000", as this
// comment used to say: 10-11 of the 150 minutes after the return carry quiet micro-motion, and since
// issue #598 the guard depends on them, see the founding-night replay below), so the gap passes every
// length test on its own terms. Reported: **wake 20:41, asleep 1h15m.** The guard above bought three
// minutes.
//
// Proved by ablation on a prod snapshot: deleting that one 20:44:36 row and nothing else moves the
// night to 05:17 and 9h51m.
//
// ⚠️ The fixture below is the real transition stream to the second, because THE SECONDS ARE THE INPUT.
// A fixture on whole minutes would put the return and its tail in the same minute bucket and could not
// express the gap this rule measures at all.
function laySettlingTailNight(tailSeconds) {
  laySamples(at(19, 30), at(5, 52, 1), [
    [at(19, 30), at(19, 40)], // settling — the put-down
    [at(20, 41), at(20, 46)], // ONE movement: out of bed and straight back in
    [at(5, 49, 1), at(5, 52, 1)], // the real morning exit
  ], STILL_OCCUPIED); // he is IN this bed all night, just very still — see STILL_OCCUPIED
  laySamples(at(5, 52, 1), at(7, 0, 1), [], STILL_EMPTY); // gone: the bed reads empty afterwards
  insertTransition.run(CAM, 'out_of_bed', 0.041, sqlTime(at(20, 41, 0, 30)));
  insertTransition.run(CAM, 'into_bed', 0.07, sqlTime(at(20, 43, 0, 57))); // the return, 2m27s later
  // The tail. `tailSeconds` is measured from the RETURN, so a test can sit either side of the bound.
  insertTransition.run(CAM, 'out_of_bed', 0.048, sqlTime(new Date(at(20, 43, 0, 57).getTime() + tailSeconds * 1000)));
  insertTransition.run(CAM, 'out_of_bed', 0.039, sqlTime(at(5, 49, 1))); // the real departure
}

test('★★★ the exit 39 seconds after a return is the same movement — prod 2026-09-09', () => {
  laySettlingTailNight(39);

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.equal(hhmm(night.wake_at), '05:49', 'the real exit, not the tail of him climbing back in');
  // The number the owner actually sees. Without the fix this night reports 75 minutes of sleep, and
  // asserting only on wake_at would let a change that fixes the time but not the night pass.
  assert.ok(night.asleep_minutes > 500, `a full night, not an evening: got ${night.asleep_minutes} min`);
});

// ★★ THE BOUNDARY, both sides, one second apart. JITTER_REENTRY_MS is 60s because that is the
// resolution of every observation that could contradict it — activity_samples is bucketed per minute.
// ⚠️ These two are the only thing pinning that bound: a mutant widening it to 10 minutes would
// otherwise sail through, and widening it is exactly what breaks the 2026-08-31 Child A night (a REAL
// exit 34 seconds after a return — see the constant's own comment: the populations overlap).
test('★★ a tail at exactly JITTER_REENTRY_MS is still the same movement', () => {
  laySettlingTailNight(60); // 60s exactly — the boundary is inclusive
  assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '05:49');
});

test('★★ one second past it, the exit stands', () => {
  laySettlingTailNight(61); // 61s — outside the bound, so this is a departure like any other
  assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '20:44');
});

// ★★★ THE ADVERSARIAL REVIEW'S FINDING on this guard, and the reason it gives up its veto.
//
// The corroboration below is NOT enough on its own, because the two directions are asymmetric. Forward
// (the reversal guard) the claim is "he came back and stayed", so occupancy across the next 150 minutes
// is the right evidence. Backward the claim is "he was in bed one second ago" — and 150 minutes of
// hindsight says nothing about that. `MAX_POST_EXIT_ACTIVE_MIN` deliberately allows up to 20 ACTIVE
// minutes after a real departure (a parent stripping the bed), and every one of them corroborates a
// spurious `into_bed` that happens to sit just before the real exit.
//
// The reviewer's exact fixture: a genuine 05:50 exit, an invented `into_bed` 30 s before it, and a
// parent handling the bed 40 minutes later. Before the fallback this reported `wake_at = null` —
// "still asleep" for a child who had got up — which is worse than the wrong time the guard fixes.
//
// ⚠️ Tightening the witness window instead was measured and does NOT work: on the real nights the
// false tail (2026-09-09) and a REAL exit (2026-08-31) both show exactly 3 occupied minutes in the
// following 30. There is nothing to tighten to.
//
// Issue #598 explains it: the count mixed ACTIVE minutes (a parent at the bed) with QUIET ones (a still
// sleeper). On the 2026-10-03 night every minute that vouched was a parent's, an hour after the return,
// and the founding night's own quiet minutes are so sparse that on prod any window short enough to
// leave that parent out loses the founding night too (see the source comment). The guard now counts
// quiet minutes only, so the parent above no longer corroborates anything: the first test below no
// longer reaches the fallback at all (its "handed back" message predates #598; the exit now simply
// stands) and is kept as a never-null test. What the fallback still has to survive is a bed that keeps
// micro-moving after the child has gone, and the two tests after it pin that.
function layRealExitBehindASpuriousReturn(afterExit) {
  laySamples(at(19, 30), at(5, 49, 1), [[at(19, 30), at(19, 40)]], STILL_OCCUPIED);
  laySamples(at(5, 49, 1), at(5, 50, 1), [[at(5, 49, 1), at(5, 50, 1)]], STILL_OCCUPIED); // climbing out
  laySamples(at(5, 50, 1), at(7, 0, 1), afterExit.ranges, afterExit.still); // he is gone from here on
  insertTransition.run(CAM, 'into_bed', 0.02, sqlTime(at(5, 49, 1, 40))); // noise: nobody returned
  insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(5, 50, 1, 10))); // the real departure
}

test('★★★ a parent handling the empty bed cannot turn a real departure into "still asleep"', () => {
  layRealExitBehindASpuriousReturn({
    still: STILL_EMPTY, // the bed IS empty — he left
    ranges: [[at(6, 30, 1), at(6, 33, 1)]], // ...but a parent strips it 40 minutes later
  });

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.ok(night.wake_at, 'the night must not come back as "still asleep"');
  assert.equal(hhmm(night.wake_at), '05:50', 'the real departure, handed back because nothing later exists');
});

test('★★ ...and neither can a bed that keeps micro-moving after he leaves', () => {
  // The same shape with the other post-exit condition a review demonstrated: no parent, but the bed
  // never reads dead flat. STILL_OCCUPIED is under MOTION_ACTIVE, so the empty run still forms — and
  // it is over OCCUPANCY_MIN_PEAK, so it corroborates the invented return just as well.
  layRealExitBehindASpuriousReturn({ still: STILL_OCCUPIED, ranges: [] });

  const night = computeNight(CHILD, DATE);
  assert.ok(night.wake_at, 'the night must not come back as "still asleep"');
  assert.equal(hhmm(night.wake_at), '05:50');
});

test('★★ both guards firing on one night still leaves a wake', () => {
  // The review's second finding: the reversal guard rejects the real 05:50 exit (a corroborated return
  // at 05:52), and this guard then rejects the 05:52:30 tail that used to be the accidental answer —
  // so the two together were strictly worse than either alone. With the fallback the tail is handed
  // back, which is exactly what the reversal guard alone reported.
  laySamples(at(19, 30), at(5, 53, 1), [[at(19, 30), at(19, 40)], [at(5, 49, 1), at(5, 53, 1)]], STILL_OCCUPIED);
  laySamples(at(5, 53, 1), at(7, 0, 1), [], STILL_OCCUPIED); // he is back in it, still and alive
  insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(5, 50, 1, 10)));
  insertTransition.run(CAM, 'into_bed', 0.05, sqlTime(at(5, 52, 1))); // reverses the exit above
  insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(5, 52, 1, 30))); // ...and its tail, 30 s later

  const night = computeNight(CHILD, DATE);
  assert.ok(night.wake_at, 'two guards must not add up to "still asleep"');
  assert.equal(hhmm(night.wake_at), '05:52');
});

test('★★ an into_bed at the IDENTICAL second still cancels the exit', () => {
  // ⚠️ `bed_transitions.created_at` has one-second resolution, so a tie is representable, and a review
  // found it escaping through a `<` that should be `<=`. A tie is the strongest case for this guard:
  // if the two markers cannot even be ordered, nothing establishes that the child left.
  laySettlingTailNight(0);
  assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '05:49');
});

test('★★ the return is indexed with txIdx, consistently, on both sides of the second (#260 fixed)', () => {
  // ⚠️ A review mutated `txIdx(back.created_at)` into an inline `Math.floor(...)` and it SURVIVED the
  // whole suite — the source comment claimed the convention and nothing checked it. Before #260 was
  // fixed, that mutation was actually DETECTABLE here: `txIdx` rounded, so a return at :29 and one at
  // :31 landed on different minutes, and with the only corroborating minutes sitting on that boundary
  // the two gave different nights (see git history for that version of this test).
  //
  // Now that txIdx floors — matching the file's own stated rule for a real-second timestamp — :29 and
  // :31 both resolve to the SAME minute, so they must produce the SAME result. That symmetry is itself
  // the regression test for #260 on this call site: the wake path sits on the same txIdx seam as onset,
  // and this proves it moved when #260 did rather than quietly keeping its own rounding.
  //
  // The witness is exactly SETTLING_WITNESS_MIN_QUIET (6) counted quiet occupied minutes, 05:49 and
  // 05:52-05:56; 05:50-05:51 are active, and the climb-out exclusion also covers 05:50. It was
  // OCCUPANCY_MIN_MINUTES (3) occupied ones until issue #598 gave this guard its own, quiet-only witness.
  // Both :29 and :31 now floor into 05:49, so both see all 6 counted minutes and the guard fires. The
  // count sits ON the threshold, so an index one minute late (a hand-rolled ROUND, the #260 defect
  // coming back by hand) loses 05:49, sees 5, and gives a different night: that is the mutant this kills.
  // A LATER real exit is what makes the seam observable at all: without one the fallback below hands
  // the skipped exit straight back and both cases agree, which is how the first version of this test
  // passed for the wrong reason (both `null`).
  const layWitnessOnTheBoundary = (second) => {
    laySamples(at(19, 30), at(5, 49, 1), [[at(19, 30), at(19, 40)], [at(5, 48, 1), at(5, 49, 1)]], STILL_OCCUPIED);
    laySamples(at(5, 49, 1), at(5, 57, 1), [[at(5, 50, 1), at(5, 52, 1)]], STILL_OCCUPIED); // six counted minutes
    // ⚠️ The later exit's own active minute has to sit OUTSIDE the 150-minute witness window. It could
    // not count as a quiet minute anyway (it is active), but keeping it out keeps this test about the
    // index and nothing else. 08:30 is 161 min after 05:49.
    laySamples(at(5, 57, 1), at(9, 0, 1), [[at(8, 30, 1), at(8, 31, 1)]], STILL_EMPTY);
    insertTransition.run(CAM, 'into_bed', 0.02, sqlTime(at(5, 49, 1, second)));
    insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(5, 49, 1, second + 10)));
    insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(8, 30, 1, 5))); // the later, real departure
  };

  layWitnessOnTheBoundary(29); // floors to 05:49 -> all 6 quiet minutes witnessed -> guard fires
  const early = computeNight(CHILD, DATE);
  db.prepare('DELETE FROM bed_transitions').run();
  db.prepare('DELETE FROM activity_samples').run();
  layWitnessOnTheBoundary(31); // ALSO floors to 05:49 now -> all 6 witnessed -> guard fires too
  const late = computeNight(CHILD, DATE);

  assert.equal(hhmm(early.wake_at), '08:30', 'the :29 return is witnessed, so the tail is skipped');
  assert.equal(
    hhmm(late.wake_at), hhmm(early.wake_at),
    ':29 and :31 are the same minute under floor — a return at :31 must be witnessed exactly like :29, ' +
      'not treated as one minute later'
  );
});

test('★★ a spurious into_bed does NOT let this guard eat a real departure', () => {
  // ★★★ The same corroboration lesson as the guard above, and the same reason: without it, this rule
  // is a NEW way to report `wake_at = null` — "still asleep" for a child who plainly got up — which is
  // worse than the wrong time it exists to fix. 62% of this classifier's transitions are provably
  // wrong, so an invented into_bed is its documented failure mode, not a contrived input.
  //
  // Here the child genuinely leaves at 05:50, and the classifier emits an into_bed 30 seconds earlier
  // with NOTHING behind it — the bed is empty from 05:50 onward, so only one minute in the witness
  // window carries occupancy, and that one is ACTIVE (climbing out): 0 quiet minutes, under
  // SETTLING_WITNESS_MIN_QUIET (it was "1 occupied, under OCCUPANCY_MIN_MINUTES" before issue #598 gave
  // this guard its quiet-only witness). The return is not believed, and the exit
  // stands. There is deliberately no later out_of_bed: if the guard fired, the scan would find no
  // other candidate and the night would come back as "still asleep".
  laySamples(at(19, 30), at(5, 49, 1), [[at(19, 30), at(19, 40)]], STILL_OCCUPIED);
  laySamples(at(5, 49, 1), at(5, 50, 1), [[at(5, 49, 1), at(5, 50, 1)]], STILL_OCCUPIED); // climbing out
  laySamples(at(5, 50, 1), at(7, 0, 1), [], STILL_EMPTY); // gone, and the bed reads empty
  insertTransition.run(CAM, 'into_bed', 0.02, sqlTime(at(5, 49, 1, 40))); // noise: nobody returned
  insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(5, 50, 1, 10))); // the real departure

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.ok(night.wake_at, 'the night must not come back as "still asleep"');
  assert.equal(hhmm(night.wake_at), '05:50', 'an into_bed with an empty bed behind it is not a return');
});

// --- #598: the settling-tail guard believes a still sleeper, not a parent at the bed ------------------
//
// ★★★ The night of 2026-10-03, on both databases. A child's real exit at 07:12:05 had a stray `into_bed`
// 51 s before it (07:11:14). Afterwards the bed was empty apart from a parent at it, in three visits
// between 08:10 and 08:39, every minute ACTIVE and not one quiet; the next `out_of_bed` came at 09:27:38.
// The guard's old witness (any 3 occupied minutes in the 150 after the return) believed the stray return
// on the strength of that parent, skipped the real exit, and once 09:27 had its own 20 quiet minutes the
// stored wake moved from 07:12 to 09:27 and froze there. 07:12 is the time the owner called right.
//
// The child's three markers are the real ones to the second. The parent's visits, which the classifier
// logged as `into_bed` too (five markers on prod), are kept as one marker each. What the tests vary:
//   `visitMinutes` — how long each of the three visits lasts (every minute of it ACTIVE);
//   `sleeper`      — the bed after the exit reads a still sleeper instead of an empty bed (the twin);
//   `quietAt`      — single minutes that read a still sleeper (STILL_OCCUPIED) on the empty bed.
function laySettlingTailBehindParentCluster({ visitMinutes = 4, sleeper = false, quietAt = [] } = {}) {
  laySamples(at(19, 30), at(7, 13, 1), [
    [at(19, 30), at(19, 40)], // settling — the put-down
    [at(7, 10, 1), at(7, 13, 1)], // awake, and climbing out
  ], STILL_OCCUPIED); // in this bed all night, and still
  const visits = [at(8, 10, 1), at(8, 23, 1), at(8, 36, 1)]
    .map((from) => [from, new Date(from.getTime() + visitMinutes * 60000)]);
  laySamples(at(7, 13, 1), at(10, 0, 1), [
    ...visits, // the parent at the bed
    [at(9, 27, 1), at(9, 29, 1)], // the next out_of_bed's own movement
  ], sleeper ? STILL_OCCUPIED : STILL_EMPTY);
  for (const minute of quietAt) {
    const { changes } = db
      .prepare('UPDATE activity_samples SET motion_level = ?, motion_peak = ? WHERE camera_id = ? AND bucket_start = ?')
      .run(STILL_OCCUPIED, STILL_OCCUPIED, CAM, sqlTime(minute));
    assert.equal(changes, 1, `the quiet minute ${sqlTime(minute)} was not laid: the fixture is not what it says`);
  }
  insertTransition.run(CAM, 'into_bed', 0.02, sqlTime(at(7, 11, 1, 14))); // the stray return
  insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(7, 12, 1, 5))); // the REAL exit, 51 s later
  for (const [from] of visits) insertTransition.run(CAM, 'into_bed', 0.05, sqlTime(new Date(from.getTime() + 14000)));
  insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(9, 27, 1, 38))); // the next exit
}

// The founding night of the guard (prod 2026-09-09) AT ITS REAL DENSITY. laySettlingTailNight above puts
// STILL_OCCUPIED on every minute, far denser than the real bed, so it cannot pin how a quiet-only witness
// behaves on it. The real bed after the 20:43:57 return read dead on most minutes, with quiet
// micro-motion on these only (minutes after 20:43, prod snapshot of 2026-10-05; staging's are similar,
// with its sixth at 126). The sixth is 133 minutes in.
const FOUNDING_NIGHT_QUIET = [6, 91, 103, 109, 126, 133, 134, 135, 141, 143];
function layStillReturnNight(quietOffsets, exitAt) {
  laySamples(at(19, 30), at(20, 41), [[at(19, 30), at(19, 40)]], STILL_OCCUPIED);
  laySamples(at(20, 41), at(10, 0, 1), [
    [at(20, 41), at(20, 46)], // ONE movement: out of bed and straight back in
    [exitAt, new Date(exitAt.getTime() + 3 * 60000)], // the real exit
  ], STILL_EMPTY); // dead on most minutes, as the real bed was
  for (const m of quietOffsets) {
    const minute = new Date(at(20, 43).getTime() + m * 60000);
    const { changes } = db
      .prepare('UPDATE activity_samples SET motion_level = ?, motion_peak = ? WHERE camera_id = ? AND bucket_start = ?')
      .run(STILL_OCCUPIED, STILL_OCCUPIED, CAM, sqlTime(minute));
    assert.equal(changes, 1, `the quiet minute +${m} was not laid: the fixture is not what it says`);
  }
  insertTransition.run(CAM, 'out_of_bed', 0.041, sqlTime(at(20, 41, 0, 30)));
  insertTransition.run(CAM, 'into_bed', 0.07, sqlTime(at(20, 43, 0, 57))); // the return
  insertTransition.run(CAM, 'out_of_bed', 0.048, sqlTime(at(20, 44, 0, 36))); // its tail, 39 s later
  insertTransition.run(CAM, 'out_of_bed', 0.039, sqlTime(exitAt)); // the real exit
}

describe('★★★ #598: the settling-tail guard believes a still sleeper, not a parent at the bed', () => {
  // C4 lives in this loop: 12 ACTIVE parent minutes (the real visits) and 18, the most that
  // MAX_POST_EXIT_ACTIVE_MIN lets through beside the next exit's own 2. However many, they never count.
  for (const visitMinutes of [4, 6]) {
    test(`#598 C1: the real exit stands behind a stray return and ${3 * visitMinutes} ACTIVE parent minutes`, () => {
      laySettlingTailBehindParentCluster({ visitMinutes });
      const night = computeNight(CHILD, DATE);
      assert.equal(night.status, 'ok');
      assert.equal(hhmm(night.wake_at), '07:12', 'the real exit: before #598 this night reported 09:27');
      // The number the owner sees. Old code counted the empty bed up to 09:27 as sleep: 827 minutes with
      // the real visits, 809 (and 3 wakes) with the longer ones.
      assert.equal(night.asleep_minutes, 692, 'asleep ends at the real exit: 19:40-07:12 is 692 minutes');
    });
  }

  test('#598 C1: ...and still at the drift point, once the next exit has its own 20 quiet minutes', (t) => {
    // 09:29-09:48 are the 20 quiet minutes that let 09:27 qualify: this is the clock at which the old code
    // moved the stored wake. Earlier clocks are deliberately NOT asserted. On the real night an unrelated
    // earlier exit gave a different early answer, and this change does not touch early values.
    t.mock.timers.enable({ apis: ['Date'], now: at(9, 50, 1).getTime() });
    laySettlingTailBehindParentCluster();
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '07:12');
  });

  test('#598 C2: the hostile twin, the SAME stream over a still sleeper: the stray return IS believed', () => {
    // The 2026-09-09 benefit, kept. A guard that stopped believing any return would pass C1 and fail this.
    laySettlingTailBehindParentCluster({ sleeper: true });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '09:27', 'the child is back in bed: 07:12 was the tail');
  });

  // ★★ The threshold itself, one minute under it and on it. Scattered eight minutes apart, not a run: a
  // real still sleeper's quiet minutes are sparse (the founding night's are up to 85 minutes apart), and
  // a rule that quietly demanded a consecutive run would fail them.
  const quietEvery8 = (n) => Array.from({ length: n }, (_, k) => new Date(at(7, 15, 1).getTime() + k * 8 * 60000));
  test('#598 C3: 5 quiet minutes are not a sleeper, so the exit stands', () => {
    laySettlingTailBehindParentCluster({ quietAt: quietEvery8(5) }); // 07:15 ... 07:47
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '07:12');
  });

  test('#598 C3: 6 quiet minutes are, so the tail is skipped and the next exit wins', () => {
    laySettlingTailBehindParentCluster({ quietAt: quietEvery8(6) }); // 07:15 ... 07:55
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '09:27');
  });

  // ★★ The far end of the witness window. The stray return is minute 07:11, so the 150-minute cap is [07:11, 09:41).
  // This pair pinned that cap on its last minute until issue #914, which also stops the count at the next real
  // departure: 09:27:38 here, the nearer end. Six quiet minutes at 09:35-09:40 sat inside the cap and set the real
  // exit aside before #914; they come after the child left AGAIN, so now they do not count and the exit stands. The
  // cap itself is pinned where it is the nearer end, #914 W7 (a later departure here cannot be past 09:41 and still
  // have its 20 quiet minutes before the evidence ends at 10:00).
  const sixFrom = (h, m) => Array.from({ length: 6 }, (_, k) => at(h, m + k, 1));
  test('#598 C5: 6 quiet minutes inside the cap but after the next real departure (09:35-09:40) no longer vouch (#914)', () => {
    laySettlingTailBehindParentCluster({ quietAt: sixFrom(9, 35) });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '07:12', 'before #914 these made six and the night read 09:27');
  });

  test('#598 C7: the mid-night settling guard still believes an ACTIVE-only witness (only the departure scan changed)', () => {
    // detectMidnightEpisodes has its own copy of this guard (`settlingBack`), deliberately NOT switched to
    // the quiet witness: it probably has the same flaw, but that is to be measured, not assumed. Built so
    // the two witnesses disagree: a stray `into_bed` 30 s before an exit at 23:00, a return at 23:08, and a
    // bed that reads only ACTIVE or dead minutes for the whole 150-minute window after the stray marker.
    // The witness it has (3 occupied minutes, active ones included) believes the marker, so the exit is
    // the tail of one movement and no trip is counted. A quiet-only witness would count a 9-minute wake.
    const layNight = (withCluster) => {
      laySamples(at(19, 30), at(23, 0), [[at(19, 30), at(19, 40)]], STILL_OCCUPIED);
      laySamples(at(23, 0), at(1, 31, 1), [
        [at(23, 0), at(23, 1)], // the stir
        [at(23, 8), at(23, 11)], // the return
      ], STILL_EMPTY); // only active or dead minutes: nothing a quiet witness could count
      laySamples(at(1, 31, 1), at(5, 49, 1), [], STILL_OCCUPIED); // outside the window: micro-moving again
      laySamples(at(5, 49, 1), at(7, 30, 1), [[at(5, 49, 1), at(5, 52, 1)]], STILL_EMPTY); // up for the day
      insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(5, 49, 1)));
      if (!withCluster) return;
      insertTransition.run(CAM, 'into_bed', 0.02, sqlTime(at(23, 0, 0, 10))); // the stray marker
      insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(23, 0, 0, 40))); // 30 s later
      insertTransition.run(CAM, 'into_bed', 0.05, sqlTime(at(23, 8, 0, 20))); // the return
    };
    layNight(false);
    const before = computeNight(CHILD, DATE);
    db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
    layNight(true);
    const night = computeNight(CHILD, DATE);

    assert.equal(before.wake_count, 0, 'precondition: the movement alone is not a wake');
    assert.equal(night.wake_count, 0, 'the mid-night settling guard must still suppress this trip');
    assert.equal(night.awake_minutes, before.awake_minutes);
    assert.equal(night.onset_at, before.onset_at);
    assert.equal(hhmm(night.wake_at), '05:49');
  });

  test('#598 C10: the founding night at its real density is still believed, and only with the full window', () => {
    // Its sixth quiet minute is 133 minutes after the return, so a witness window cut below 134 minutes
    // loses this night and reports it as 20:44, an evening. That is what this pins: OCCUPANCY_WITNESS_MIN
    // is shared, and no other test holds this night at its real density.
    layStillReturnNight(FOUNDING_NIGHT_QUIET, at(5, 17, 1));
    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.wake_at), '05:17', 'the real morning exit, not the tail of climbing back in');
  });

  test('#598 C10: KNOWN LIMIT, pinned: a still child who climbs back in and REALLY leaves 100 minutes later', () => {
    // The same return with the real night's sparse start (quiet at +3, +6, +91), then a real exit at
    // 22:23. Only 3 quiet minutes ever exist in the window, so the return is not believed and the 20:44:36
    // tail is taken as the departure: 20:44, 99 minutes EARLY. Before #598 the any-motion witness believed
    // the return and found 22:23. This is the price of the fix, stated in KNOWN-ISSUES; a wrong time,
    // never a missing one. If a future rule fixes it, change this test on purpose.
    layStillReturnNight([3, 6, 91], at(22, 23));
    const night = computeNight(CHILD, DATE);
    assert.ok(night.wake_at, 'never "still asleep"');
    assert.equal(hhmm(night.wake_at), '20:44');
  });

  // ★★ A MISSING MINUTE IS NEITHER QUIET NOR OCCUPIED (issue #350's rule, and the reason the witness tests
  // `=== true` / `=== false` rather than "not the other value"). A camera outage after the real exit must
  // not read as a still sleeper. Twelve minutes is not invented: a stored night in both databases has a
  // 12-minute gap in its readings. The outage sits in the empty-bed stretch between the real exit and the
  // parent's first visit (07:40-07:51). Run twice: with no real quiet minute, and one under the threshold
  // with 5 real ones beside it, where a single missing minute counted as quiet would make the sixth.
  for (const realQuiet of [0, 5]) {
    test(`#598 C11: a 12-minute camera outage is not a still sleeper (${realQuiet} real quiet minutes beside it)`, () => {
      const quietAt = Array.from({ length: realQuiet }, (_, k) => at(7, 15 + 5 * k, 1)); // 07:15, 07:20 ... 07:35
      laySettlingTailBehindParentCluster({ quietAt });
      const { changes } = db
        .prepare('DELETE FROM activity_samples WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
        .run(CAM, sqlTime(at(7, 40, 1)), sqlTime(at(7, 52, 1)));
      assert.equal(changes, 12, 'the outage must really be 07:40-07:51, twelve unobserved minutes');
      assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '07:12', 'minutes nobody observed must not vouch for the return');
    });
  }

  test('#598 C12: the window starts at the return\'s own minute: a quiet minute just before it does not count', () => {
    // The early end of the window, pinned (C5 pins the far end). The return lands at 05:49:29 in a minute
    // that is itself ACTIVE (so not a quiet one), 5 counted quiet minutes follow (05:51-05:55, one under the
    // threshold), and the minute just BEFORE the return (05:48) is quiet too, between two active ones.
    // 05:50 is skipped after the return. Counting 05:48 would make the sixth and skip the exit;
    // it is before the window, so the exit stands.
    // The later real exit (08:30) is 161 minutes after 05:49, outside the window as well.
    laySamples(at(19, 30), at(5, 46, 1), [[at(19, 30), at(19, 40)]], STILL_OCCUPIED);
    laySamples(at(5, 46, 1), at(5, 56, 1), [
      [at(5, 46, 1), at(5, 48, 1)], // awake and moving
      [at(5, 49, 1), at(5, 50, 1)], // the return's own minute: ACTIVE
    ], STILL_OCCUPIED); // so 05:48 is quiet, and 05:51-05:55 are the five counted minutes
    laySamples(at(5, 56, 1), at(9, 0, 1), [[at(8, 30, 1), at(8, 31, 1)]], STILL_EMPTY);
    insertTransition.run(CAM, 'into_bed', 0.02, sqlTime(at(5, 49, 1, 29)));
    insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(5, 49, 1, 39))); // the tail, 10 s later
    insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(8, 30, 1, 5))); // a later exit
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '05:49', 'the quiet minute before the return is outside its window');
  });

  test('#598 C13: the reversal guard still believes an ACTIVE-only return (reversedBy is deliberately unchanged)', () => {
    // #598 changed the settling-tail guard's witness only. The reversal guard asks a different question
    // (did the child come back and stay?), its own witness was not measured by #598, and it keeps the
    // any-motion bedOccupiedFrom. Here a child climbs out at 05:50:30 and back in at 05:52:10 (three
    // ACTIVE minutes), and the bed then reads dead: the only-active camera shape, with no quiet minute to
    // count. The any-motion witness believes the return and the real exit at 07:40 is reported; a quiet
    // witness here would report the child up at 05:50.
    laySamples(at(19, 30), at(5, 50, 1), [[at(19, 30), at(19, 40)]], STILL_OCCUPIED);
    laySamples(at(5, 50, 1), at(10, 0, 1), [
      [at(5, 50, 1), at(5, 51, 1)], // climbing out
      [at(5, 52, 1), at(5, 55, 1)], // climbing back in: three ACTIVE minutes
      [at(7, 40, 1), at(7, 42, 1)], // the real exit
    ], STILL_EMPTY); // dead otherwise: no quiet minute anywhere after the return
    insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(5, 50, 1, 30)));
    insertTransition.run(CAM, 'into_bed', 0.05, sqlTime(at(5, 52, 1, 10))); // the return
    insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(7, 40, 1, 20))); // the real exit
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '07:40', 'the 05:50 exit was reversed by a return the bed corroborates');
  });
});

// #914 excludes the later departure's own minute. The start-side climb-out exclusion uses
// the same witness, with a 06:22 pair and a 09:03 exit after the 07:00 window.
function layClimboutWitness({ quietAt = [23, 24, 45, 48, 58, 117], activeAt = [], pair = true,
  laterActive = true, laterOffset = 183 } = {}) {
  const minute = (k) => new Date(at(6, 0, 1).getTime() + k * 60000);
  laySamples(at(19, 30), minute(23), [[at(19, 30), at(19, 40)], [minute(20), minute(23)]], STILL_OCCUPIED);
  for (let k = 23; k < 240; k++) {
    const motion = activeAt.includes(k) || (laterActive && k >= laterOffset && k < laterOffset + 3) ? 0.4
      : quietAt.includes(k) ? STILL_OCCUPIED : STILL_EMPTY;
    insertSample.run(CAM, sqlTime(minute(k)), motion, motion);
  }
  if (pair) insertTransition.run(CAM, 'into_bed', 0.142, sqlTime(new Date(minute(22).getTime() + 19000)));
  insertTransition.run(CAM, 'out_of_bed', 0.102, sqlTime(new Date(minute(22).getTime() + 31000)));
  insertTransition.run(CAM, 'out_of_bed', 0.028, sqlTime(new Date(minute(laterOffset).getTime() + 4000)));
}

describe('settling witness excludes the exit climb-out', () => {
  test('2026-11-20 shape: six old witness minutes include the first climb-out minute', (t) => {
    layClimboutWitness();
    for (const [h, m] of [[9, 25], [10, 0]]) {
      t.mock.timers.enable({ apis: ['Date'], now: at(h, m, 1).getTime() });
      try { assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:22'); }
      finally { t.mock.timers.reset(); }
    }
  });

  test('prod shape: five old witness minutes already keep the real exit (guard)', () => {
    layClimboutWitness({ quietAt: [23, 24, 45, 48, 58] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:22');
  });

  test('still sleeper: six later occupied quiet minutes still set aside a tail (guard)', () => {
    layClimboutWitness({ quietAt: [23, 35, 45, 48, 58, 70, 117] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '09:03');
  });

  test('five later witness minutes do not meet the six-minute boundary (guard)', () => {
    layClimboutWitness({ quietAt: [35, 45, 48, 58, 117] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:22');
  });

  test('documented cost: one quiet minute at +1 and five others takes the exit; the rule cannot tell this from the measured night', () => {
    layClimboutWitness({ quietAt: [23, 35, 45, 48, 58, 117] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:22');
  });

  test('the second minute after into_bed still counts: it makes six with five later minutes (guard)', () => {
    layClimboutWitness({ quietAt: [24, 35, 45, 48, 58, 117] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '09:03');
  });

  test('uncut witness skips from +1 even when the exit lands at +1, then counts a quiet +3', () => {
    // No later departure cuts this window. The into_bed is minute 22, the exit minute 23;
    // +1 is quiet occupied, +2 is empty, +3 and five later minutes are quiet occupied.
    // Correct count is six if +3 and all five later minutes are present, and five without one.
    const occupied = new Array(150).fill(false);
    const active = new Array(150).fill(false);
    for (const minute of [23, 25, 35, 45, 48, 58, 117]) occupied[minute] = true;
    assert.equal(settlingQuietWitness(22, Infinity, occupied.length, occupied, active), true,
      'the quiet +3 minute counts despite the next-minute exit');
    occupied[117] = false;
    assert.equal(settlingQuietWitness(22, Infinity, occupied.length, occupied, active), false,
      'the +1 minute follows into_bed and cannot make the sixth');
  });

  test('#914: a sixth minute on the later departure itself cannot vouch (guard)', () => {
    layClimboutWitness({ quietAt: [35, 45, 48, 58, 117, 150], activeAt: [151, 152], laterActive: false, laterOffset: 150 });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:22');
  });

  test('a real return with eleven later quiet minutes and small stirs stays protected (guard)', () => {
    layClimboutWitness({ quietAt: [23, 35, 40, 45, 48, 53, 58, 70, 80, 90, 100, 117], activeAt: [43, 63] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '09:03');
  });

  test('without a settling pair the real exit remains the wake (guard)', () => {
    layClimboutWitness({ pair: false, quietAt: [23, 24, 35, 45, 48, 58, 117] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:22');
  });

  test('radar shadow uses the same witness; sensor evidence can still reject the early exit', (t) => {
    layClimboutWitness();
    const dev = db.prepare("INSERT INTO esphome_devices (name, host, child_id) VALUES ('climbout', '192.0.2.14', ?)").run(CHILD).lastInsertRowid;
    const hr = db.prepare(`INSERT INTO esphome_entities (device_id, object_id, child_id, kind, name, unit)
      VALUES (?, 'heart_rate', ?, 'sensor', 'Heart Rate', 'bpm')`).run(dev, CHILD).lastInsertRowid;
    const put = db.prepare('INSERT INTO esphome_readings (entity_id, bucket, last, mean, min, max, n, nzero, nmiss) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)');
    try {
      for (let tt = at(6, 0, 1); tt < at(10, 0, 1); tt = new Date(tt.getTime() + 60000)) {
        const nearExit = tt >= at(6, 23, 1) && tt < at(6, 33, 1);
        put.run(hr, Math.floor(tt.getTime() / 60000), nearExit ? 80 : 0,
          nearExit ? 80 : null, nearExit ? 80 : null, nearExit ? 80 : null,
          nearExit ? 10 : 0, nearExit ? 0 : 10);
      }
      t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });
      const night = computeNight(CHILD, DATE);
      assert.equal(hhmm(night.wake_at), '06:22');
      assert.equal(hhmm(night.wake_at_sensor), '09:03');
      assert.equal(night.sensor_rejects, 1);
    } finally {
      t.mock.timers.reset();
      db.prepare('DELETE FROM esphome_readings').run();
      db.prepare('DELETE FROM esphome_entities').run();
      db.prepare('DELETE FROM esphome_devices').run();
    }
  });
});

// --- #914: the settling-tail witness stops at the next real departure ------------------------------------------------
//
// ★★★ The night of 2026-10-30 (staging, one child): a stray `into_bed` at 06:29:05, the REAL exit 51 s later at 06:29:56
// (the child was seen up then), and an empty bed that read faint noise on ten minutes afterwards. The witness counted
// that noise as a still sleeper (5, 8, 8 and 10 quiet minutes at window end + 1, 31, 61 and 109 minutes), set the real
// exit aside and took the next exit (06:57:12, the child back in the room) instead. Since #914 the count stops at the
// first later `out_of_bed` that is a departure: not within a minute after an `into_bed` (by the time rule only, W3) and
// not reversed by a return (W4). A minute after the child has left AGAIN cannot say "came back and stayed".
//
// layWitnessMorning lays that morning per minute; offsets are minutes from 06:00. Up to 06:21 the child is in the bed and
// still, 06:22-06:29 they move, and the stray return and the exit are the real night's markers to the second. From 06:30
// the bed reads EMPTY (STILL_EMPTY) except on:
//   quietAt  — minutes of faint micro-motion (STILL_OCCUPIED): a still sleeper, or an empty bed's noise (each test says)
//   activeAt — minutes of real movement (a later exit's own, a return)
//   marks    — more bed transitions: [type, minute offset, second]
// No sound anywhere: the #509 veto needs an awake run reaching the window end, so it never runs and the wake is the
// departure scan's own choice: 06:29 when the exit stands, a later exit when it is set aside. The witness window runs
// from the return's minute (06:29, offset 29) for 150 minutes: offsets 29-178. The evidence ends at 10:00 (window end
// + 3 h, offset 240), so a later exit needs its 20 quiet minutes before then.
const om914 = (k, s = 0) => new Date(at(6, 0, 1).getTime() + k * 60000 + s * 1000);
function layWitnessMorning({ quietAt = [], activeAt = [], marks = [] } = {}) {
  laySamples(at(19, 30), om914(30), [[at(19, 30), at(19, 40)], [om914(22), om914(30)]], STILL_OCCUPIED);
  for (let k = 30; k < 240; k++) {
    const motion = activeAt.includes(k) ? 0.4 : quietAt.includes(k) ? STILL_OCCUPIED : STILL_EMPTY;
    insertSample.run(CAM, sqlTime(om914(k)), motion, motion);
  }
  insertTransition.run(CAM, 'into_bed', 0.05, sqlTime(om914(29, 5))); // the stray return
  insertTransition.run(CAM, 'out_of_bed', 0.05, sqlTime(om914(29, 56))); // the real exit, 51 s later
  for (const [type, k, s = 0] of marks) insertTransition.run(CAM, type, 0.05, sqlTime(om914(k, s)));
}
// A real exit long after the window (09:20:10, offset 200), with its own movement and 37 empty minutes after it: what a
// still child who really did climb back in at 06:29 gets up at. Where it is the wake, the 06:29 tail was set aside.
const REAL_LATER = { activeAt: [200, 201, 202], mark: ['out_of_bed', 200, 10] };

describe('★★★ #914: the settling-tail witness stops at the next real departure', () => {
  test('#914 W1: with no departure inside the window the count is the old one: a late sixth quiet minute is still believed', () => {
    // The 2026-09-09 profile moved to the morning: the child climbs back in and lies very still, with quiet minutes 6,
    // 91, 103, 109, 126 and 133 minutes after the return's minute (the founding night's own spacing), and gets up at
    // 09:20:10, past the window, so nothing cuts. Passes before and after #914: it pins what must not change. A cut
    // that fired with no departure (an `until` left undefined is NaN, and the count never runs) reports 06:29.
    layWitnessMorning({ quietAt: [35, 120, 132, 138, 155, 162], activeAt: REAL_LATER.activeAt, marks: [REAL_LATER.mark] });
    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.wake_at), '09:20', 'the tail is set aside and the real exit found');
  });

  test('#914 W2: the 2026-10-30 night: the real exit stands at every clock, from window end + 1 to + 109 minutes', (t) => {
    // The ten noisy minutes as measured, the next exit at 06:57:12. Only four (06:32, 06:35, 06:48, 06:51) come before
    // that departure; any two of the six after it, leaking into the count, would make six. Fails before #914 from + 31
    // on (8 quiet minutes, then 10: the wake read 06:57), and the verdict changed with the clock.
    layWitnessMorning({ quietAt: [32, 35, 48, 51, 58, 64, 65, 79, 135, 136], activeAt: [57], marks: [['out_of_bed', 57, 12]] });
    const seen = [];
    for (const [h, m] of [[7, 1], [7, 31], [8, 1], [8, 49]]) {
      t.mock.timers.enable({ apis: ['Date'], now: at(h, m, 1).getTime() });
      try { seen.push(hhmm(computeNight(CHILD, DATE).wake_at)); } finally { t.mock.timers.reset(); }
    }
    assert.deepEqual(seen, ['06:29', '06:29', '06:29', '06:29'], 'the real exit, and the same answer at every clock');
  });

  test('#914 W3: a later exit that is itself a settling tail does not cut (the 2026-09-28 shape)', () => {
    // A later `into_bed` at 07:10:00 and an `out_of_bed` 24 s after it: the tail of that return, which the scan never
    // takes as a departure, so it does not cut the earlier witness. Three quiet minutes before the pair and three after
    // (a still child): six, the 06:29 tail is set aside, and the later pair's own witness (three, from 07:10) does not
    // believe that return, so 07:10 is the wake. Passes before and after #914. A cut at ANY later exit (the design
    // rejected in review) counts three here and reports 06:29; on the real 2026-09-28 night it moved the reviewed wake
    // about 7 h 50 min early.
    layWitnessMorning({ quietAt: [35, 45, 55, 80, 95, 110], activeAt: [69, 70], marks: [['into_bed', 70, 0], ['out_of_bed', 70, 24]] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '07:10');
  });

  test('#914 W4: a later exit undone by a return does not cut (the child back in bed within 20 minutes)', () => {
    // A later exit at 06:55:10 and the child back in at 06:59:10, the bed occupied after it (the reversal guard's own
    // rule), still until the real exit at 09:20:10. Seven quiet minutes, three of them before that trip: the 06:29 tail is
    // set aside, the scan rejects the trip as reversed, and 09:20 is the wake. Passes before and after #914. A cut at the
    // reversed exit counts three and reports 06:29; an injected trip of this shape on the 2026-09-09 night gave 20:44.
    layWitnessMorning({ quietAt: [35, 40, 44, 75, 90, 110, 130], activeAt: [54, 55, 59, 60, ...REAL_LATER.activeAt],
      marks: [['out_of_bed', 55, 10], ['into_bed', 59, 10], REAL_LATER.mark] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '09:20');
  });

  test('#914 W5: the departure\'s own minute is not counted (the cut is exclusive)', () => {
    // Five quiet minutes before a later exit at 06:55:30, whose own minute (06:55) reads faint noise as the bed empties.
    // Counted, that minute would be the sixth and set the real exit aside. Fails before #914 (06:55).
    layWitnessMorning({ quietAt: [33, 37, 41, 45, 49, 55], activeAt: [53, 54], marks: [['out_of_bed', 55, 30]] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:29');
  });

  test('#914 W5b: ...but the minute just before the departure is counted (the cut is not a minute early)', () => {
    // W5's twin, the other side of the same edge: the sixth quiet minute is 06:54, the minute before the 06:55:30
    // departure, and the departure's own minute is empty. Six before the cut: the 06:29 tail is set aside and 06:55 is
    // the wake. A cut one minute early counts five and reports 06:29. Passes before and after #914.
    layWitnessMorning({ quietAt: [33, 37, 41, 45, 49, 54], activeAt: [52, 53], marks: [['out_of_bed', 55, 30]] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:55');
  });

  test('#914 W6: a later `into_bed` alone does not cut', () => {
    // An `into_bed` at 07:05:00 with no exit near it (35 minutes after the exit: it does not reverse it either), three
    // quiet minutes either side of it, then the real exit at 09:20:10. Six: set aside, 09:20. Passes before and after.
    layWitnessMorning({ quietAt: [35, 45, 55, 80, 100, 120], activeAt: [65, 66, ...REAL_LATER.activeAt],
      marks: [['into_bed', 65, 0], REAL_LATER.mark] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '09:20');
  });

  test('#914 W7: the 150-minute cap still holds when the next departure is past it', () => {
    // The window is 06:29-08:58. Five quiet minutes inside it, then 08:59 (the first minute past it) and 09:05, before the
    // real exit at 09:20:10. The cut (09:20) is past the cap, so the cap is the nearer end: five, the exit stands. A cut
    // that REPLACED the cap instead of tightening it, or no cap at all, counts seven and reports 09:20. Passes before and
    // after #914 (this is where #598 C5 used to pin the cap).
    layWitnessMorning({ quietAt: [40, 80, 120, 150, 170, 179, 185], activeAt: REAL_LATER.activeAt, marks: [REAL_LATER.mark] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:29');
  });

  test('#914 W7b: ...and the window\'s last minute is inside it (the sixth quiet minute on 08:58)', () => {
    // W7's twin, pinning the near side of the same edge: six quiet minutes, the sixth on offset 178, the window's last
    // minute. Six: the tail is set aside and 09:20 is the wake. A window one minute short (149) or any shorter cap counts
    // five and reports 06:29. (#598 C5 pinned this edge until #914 moved its fixture's cut in front of the cap.)
    layWitnessMorning({ quietAt: [40, 80, 120, 150, 170, 178], activeAt: REAL_LATER.activeAt, marks: [REAL_LATER.mark] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '09:20');
  });

  for (const [secs, expected] of [[60, '07:11'], [61, '06:29']]) {
    test(`#914 W8: a later exit ${secs} s after a later \`into_bed\` ${secs === 60 ? 'is a tail and does not cut' : 'is a departure and cuts'}`, () => {
      // The tail bound is JITTER_REENTRY_MS, inclusive, the same test the guard applies. Three quiet minutes before the
      // later pair (07:10:00) and three after. At 60 s the later exit is a tail: no cut, six, the 06:29 exit is set
      // aside, and 07:11 (whose own witness has three) is the wake. At 61 s it is a departure: three, the exit stands.
      // The 61 s case fails before #914 (07:11).
      layWitnessMorning({ quietAt: [35, 45, 55, 80, 95, 110], activeAt: [70, 71], marks: [['into_bed', 70, 0], ['out_of_bed', 70, secs]] });
      assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), expected);
    });
  }

  test('#914 W9a: only a LATER exit cuts: one the evening before, and a second row at the same second, do not', () => {
    // An `out_of_bed` at 23:00:30 the evening before (no return after it, no `into_bed` a minute before it: by the cut's
    // other two tests a departure) and a second row for the 06:29:56 exit at the identical second. Six quiet minutes, then
    // the real exit at 09:20:10. Neither may cut: set aside, 09:20. (The same-second row is also a tail of the 06:29:05
    // return, so `>=` instead of `>` could not let it cut either; the evening one is what the strict test keeps out.)
    // Passes before and after #914.
    layWitnessMorning({ quietAt: [35, 45, 55, 80, 95, 110], activeAt: REAL_LATER.activeAt,
      marks: [['out_of_bed', -420, 30], ['out_of_bed', 29, 56], REAL_LATER.mark] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '09:20');
  });

  test('#914 W9b: of two later departures the EARLIER cuts, whatever order the rows were written in', () => {
    // Departures at 06:55:10 and 07:40:10, written latest first. Three quiet minutes before the first, three between the
    // two and two after the second: a cut at the second would count six and set the exit aside. Fails before #914 (06:55).
    layWitnessMorning({ quietAt: [35, 40, 45, 65, 75, 85, 120, 140], activeAt: [54, 55, 99, 100],
      marks: [['out_of_bed', 100, 10], ['out_of_bed', 55, 10]] });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:29');
  });
});

test('a run of active minutes is NOT bridged — only isolated ones are', () => {
  // The counterpart to the test above, and the reason bridging is safe: TWO consecutive minutes of
  // movement is a person at the bed, not a passing arm, and must still end an absence.
  //
  // Deliberately sitting one minute under the threshold rather than comfortably clear of it. An earlier
  // version of this test used a five-minute run against a thirteen-minute absence — an eight-minute
  // margin — and an implementation that happily bridged runs of two, three or FOUR consecutive minutes
  // passed it, along with every other test in the repo. The invariant the whole change rests on had no
  // coverage at all. Here the absence from 06:01 is 19 minutes against a threshold of 20, so bridging
  // the pair at 06:20 is the difference between reporting 06:00 and reporting 06:22.
  laySamples(at(19, 30), at(6, 0, 1), [[at(19, 30), at(19, 40)]], STILL_OCCUPIED);
  laySamples(at(6, 0, 1), at(7, 30, 1), [
    [at(6, 0, 1), at(6, 1, 1)], // getting him out
    [at(6, 20, 1), at(6, 22, 1)], // exactly two consecutive minutes: a person, not a blip
  ], STILL_EMPTY);
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(6, 0, 1)));
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(6, 22, 1)));

  assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:22', 'the 19-minute absence must not qualify');
});

test('the last minute of the timeline cannot pad an absence to length', () => {
  // `bridged` looks at both neighbours, and at the final minute of the extended timeline the right-hand
  // one does not exist. Reading past the end yields undefined, which is falsy — so without a bounds
  // guard that last minute counts as isolated, gets bridged, and a 19-minute absence measures 20.
  // MORNING_ABSENCE_MIN is then cleared on a minute of evidence that was never observed.
  //
  // The window is 19:30-07:00 and the scan runs three hours past it, so the timeline's last minute is
  // 09:59. The room is busy from 06:30 to 09:40, which disqualifies the real 06:00 departure on trailing
  // activity; then exactly 19 quiet minutes, then that final active minute.
  laySamples(at(19, 30), at(6, 0, 1), [[at(19, 30), at(19, 40)]], STILL_OCCUPIED);
  laySamples(at(6, 0, 1), at(10, 0, 1), [
    [at(6, 0, 1), at(6, 1, 1)],
    [at(6, 30, 1), at(9, 40, 1)], // a busy morning room
    [at(9, 59, 1), at(10, 0, 1)], // the very last minute of the timeline
  ], STILL_EMPTY);
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(6, 0, 1)));
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(9, 40, 1)));

  const night = computeNight(CHILD, DATE);
  assert.equal(
    night.wake_at, night.wake_at_algo,
    'nothing corroborated: the wake must fall back to the movement-only figure, not adopt 09:40'
  );
});

test('a departure INSIDE a bridged absence is still found', () => {
  // Bridging makes absences longer, and a longer absence can contain a later, better candidate. The
  // scan therefore reconsiders every minute the bed falls quiet rather than stepping over a whole
  // absence once it has looked at its start. Measured 2026-08-25 on prod data: without this, bridging
  // joined the night into one 431-minute absence from 23:57 that swallowed the true 05:09 departure
  // whole, and the wake came back at 07:09 — two hours late.
  //
  // Here the isolated blip at 02:00 joins the sleeping hours into one long absence; the real departure
  // at 05:09 sits inside it and must still win.
  laySamples(at(19, 30), at(5, 9, 1), [
    [at(19, 30), at(19, 40)],
    [at(2, 0, 1), at(2, 1, 1)], // one isolated minute mid-sleep
  ], STILL_OCCUPIED);
  laySamples(at(5, 9, 1), at(7, 30, 1), [[at(5, 9, 1), at(5, 10, 1)]], STILL_EMPTY);
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(5, 9, 1)));

  assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '05:09');
});

test('a night with too few samples is no_data, not empty', () => {
  // Coverage gates confidence and is checked first: "we could not see" must never be reported as
  // "nobody was in the bed".
  laySamples(at(19, 30), at(21, 0), []);

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'no_data');
});

// --- Household noise vs. the child's own stillness -------------------------------------------------
//
// A bedroom mic hears the whole house, and bedtime is the loudest part of the evening. Sound travels
// through walls; movement does not. These cover the rule that falls out of that (see
// ONSET_SOUND_MOTION_WITHIN_MIN) and, just as importantly, the two places it must NOT reach.

const insertFull = db.prepare(
  `INSERT INTO activity_samples (camera_id, bucket_start, motion_level, motion_peak, sound_level,
     sound_peak, motion_frames, sound_windows, motion_out_level, motion_out_peak)
   VALUES (?, ?, ?, ?, 0, ?, 1, 1, 0, ?)`
);
// insertFull plus `sound_p75` (#904), for layNight only, so every other caller of insertFull is untouched.
const insertFullP75 = db.prepare(
  `INSERT INTO activity_samples (camera_id, bucket_start, motion_level, motion_peak, sound_level,
     sound_peak, motion_frames, sound_windows, motion_out_level, motion_out_peak, sound_p75)
   VALUES (?, ?, ?, ?, 0, ?, 1, 1, 0, ?, ?)`
);

// One sample per minute across [from, to), driving each channel independently — which `laySamples`
// can't do, since it moves motion and sound together and every interesting case here pulls them apart.
//   move  = real movement in the bed        noise = a clear sound with NOTHING moving
//   out   = movement outside the bed (someone in the room, or the child out of it)
// `noiseP75` (#904) is the noise minutes' `sound_p75`; NULL by default, so every older fixture writes exactly the
// row it always did. A low one (at or under 4 dB) makes each noise minute "spike-only" in the faulty-microphone
// guard's sense (lib/micGuard.js).
function layNight(from, to, { move = [], noise = [], out = [], still = STILL_OCCUPIED, noiseP75 = null } = {}) {
  const within = (t, ranges) => ranges.some(([a, b]) => t >= a && t < b);
  for (let t = from; t < to; t = new Date(t.getTime() + 60000)) {
    insertFullP75.run(
      CAM, sqlTime(t),
      within(t, move) ? 0.4 : still,
      within(t, move) ? 0.4 : still,
      within(t, noise) ? 20 : 0.5,
      within(t, out) ? 0.3 : 0.0004,
      within(t, noise) ? noiseP75 : null
    );
  }
}

// A watched, occupied night with a put-down and an otherwise quiet 20:09 settle.
// Offsets are minutes after 20:09; the long active lead-in prevents an earlier onset.
function layBridgeNight(stirs = [], { putDown = true, still = STILL_OCCUPIED } = {}) {
  const q = at(20, 9);
  const minute = (n) => new Date(q.getTime() + n * 60000);
  layNight(at(19, 30), at(7, 0, 1), {
    move: [[at(19, 30), q], ...stirs.map(([from, to]) => [minute(from), minute(to)])], still,
  });
  if (putDown) insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(20, 0)));
  return minute;
}

test('short in-bed stirs after a put-down keep the first quiet minute as onset', () => {
  const minute = layBridgeNight([[8, 9], [16, 18], [27, 28]]);
  const night = computeNight(CHILD, DATE);
  assert.equal(hhmm(night.onset_at), '20:09');
  assert.equal(hhmm(night.in_bed_at), '20:00');
  assert.equal(night.status, 'ok');
  // The golden fixture pins the literal label; this verifies a saved worked-out row uses the exported one.
  computeAndStoreNight(CHILD, DATE);
  const saved = db.prepare('SELECT scoring_context FROM sleep_nights WHERE child_id = ? AND night_date = ?').get(CHILD, DATE);
  assert.equal(JSON.parse(saved.scoring_context).algo, SCORING_ALGO);
  assert.equal(sqlTime(minute(8)), sqlTime(at(20, 17)));
});

function layGuardRetryNight({ noise = false, sparse = false } = {}) {
  if (sparse) {
    layNight(at(18, 30), at(7, 0, 1), {
      move: [[at(18, 30), at(18, 31)], [at(18, 44), at(18, 45)],
        [at(20, 0), at(20, 1)], [at(20, 30), at(20, 31)], [at(21, 0), at(21, 1)],
        [at(22, 0), at(5, 0, 1)]], still: 0.0001,
    });
    insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(18, 30)));
    return;
  }
  const noises = noise ? Array.from({ length: 70 }, (_, i) => {
    const from = at(19, 15 + i * 10);
    return [from, new Date(from.getTime() + 60000)];
  }) : [];
  layNight(at(18, 50), at(7, 0, 1), {
    move: [[at(18, 50), at(18, 51)], [at(18, 58), at(18, 59)],
      [at(19, 8), at(19, 14)], [at(2, 0, 1), at(2, 3, 1)]],
    noise: noises,
  });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(18, 50)));
}

test('a bridged settle rejected by an awakening retries the plain settle', () => {
  layGuardRetryNight();
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '19:14');
});

test('a rejected bridge still permits the later plain settle amid household noise', () => {
  layGuardRetryNight({ noise: true });
  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.equal(hhmm(night.onset_at), '19:16');
});

test('a bridged far-early settle rejected for missing bed evidence retries the plain settle', () => {
  layGuardRetryNight({ sparse: true });
  const night = computeNight(CHILD, DATE);
  assert.equal(hhmm(night.onset_at), '18:45');
  assert.equal(hhmm(night.in_bed_at), '18:30');
});

test('a bridge that passes the guards remains the chosen settle', () => {
  const minute = layBridgeNight([[8, 9]]);
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:09');
  assert.equal(sqlTime(minute(8)), sqlTime(at(20, 17)));
});

test('when bridged and plain settles both fail the put-down keeps the baseline onset', () => {
  layNight(at(18, 50), at(7, 0, 1), {
    move: [[at(18, 50), at(18, 51)], [at(18, 58), at(18, 59)],
      [at(19, 8), at(19, 41)]],
  });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(18, 50)));
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '19:41');
});

test('a put-down episode with repeated bed stirs stays at 20:09 across live clocks', (t) => {
  const q = at(20, 9);
  const minute = (n) => new Date(q.getTime() + n * 60000);
  const stirs = [[9, 10], [18, 19], [27, 29], [38, 39], [47, 49], [58, 59],
    [67, 69], [78, 79], [87, 89], [98, 99], [107, 109], [118, 119], [127, 129]];
  layNight(at(19, 30), at(7, 0, 1), {
    move: [[at(19, 30), q], ...stirs.map(([a, b]) => [minute(a), minute(b)])],
    still: STILL_OCCUPIED,
  });
  // The witnessed sound minute at 20:17 belongs to the 20:18 bed stir.
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start = ?')
    .run(CAM, sqlTime(minute(8)));
  for (const [hour, min] of [[19, 39], [19, 42], [19, 44], [19, 46], [19, 48],
    [19, 51], [19, 54], [19, 57], [20, 0]]) {
    insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(hour, min)));
  }
  db.prepare(`INSERT INTO bed_transitions (camera_id, type, peak, out_peak, out_frames, created_at)
              VALUES (?, 'out_of_bed', 0.029, 0.029, 2, ?)`).run(CAM, sqlTime(at(20, 5)));
  t.mock.timers.enable({ apis: ['Date'], now: at(20, 10).getTime() });
  assert.equal(computeNight(CHILD, DATE).onset_at, null);
  for (let clock = at(20, 30); clock <= at(22, 15); clock = new Date(clock.getTime() + 5 * 60000)) {
    t.mock.timers.setTime(clock.getTime());
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '20:09', `at ${clock.toISOString()}`);
    assert.equal(hhmm(night.in_bed_at), '19:39');
  }
  t.mock.timers.setTime(at(12, 0, 1).getTime());
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:09');
});

test('one and two active minutes bridge; a three-minute run does not', () => {
  for (const [length, expected] of [[1, '20:09'], [2, '20:09'], [3, '20:20']]) {
    const minute = layBridgeNight([[8, 8 + length]]);
    assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), expected, `stir length ${length}`);
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
    db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
    assert.equal(sqlTime(minute(8)), sqlTime(at(20, 17)));
  }
});

test('outside-bed motion in either minute of a stir cannot be bridged', () => {
  for (const offset of [8, 9]) {
    const minute = layBridgeNight([[8, 10]]);
    db.prepare('UPDATE activity_samples SET motion_out_peak = 0.3 WHERE camera_id = ? AND bucket_start = ?')
      .run(CAM, sqlTime(minute(offset)));
    assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:19', `outside at ${offset}`);
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
    db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
  }
});

test('an outside-bed minute at 20:10 blocks every earlier candidate window', () => {
  const minute = layBridgeNight([[1, 2]]);
  db.prepare('UPDATE activity_samples SET motion_out_peak = 0.3 WHERE camera_id = ? AND bucket_start = ?')
    .run(CAM, sqlTime(minute(1)));
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:11');
});

test('a stir needs confirmed quiet on both sides inside its window', () => {
  let minute = layBridgeNight([[14, 15]]);
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:10', 'right flank beyond first window');
  db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
  db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
  layNight(at(19, 58), at(7, 0, 1), {
    move: [[at(20, 0), at(20, 1)], [at(20, 15), at(20, 18)]],
  });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(20, 0)));
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:18', 'left flank lies just outside the first window');
  db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
  db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
  minute = layBridgeNight([[4, 5]]);
  db.prepare('DELETE FROM activity_samples WHERE camera_id = ? AND bucket_start = ?').run(CAM, sqlTime(minute(3)));
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:14', 'unknown left flank');
});

test('an unknown right flank cannot complete a bridged stir', () => {
  const minute = layBridgeNight([[8, 9]]);
  db.prepare('DELETE FROM activity_samples WHERE camera_id = ? AND bucket_start = ?').run(CAM, sqlTime(minute(9)));
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:19');
});

test('a bed minute followed by witnessed sound forms one bridged stir', () => {
  const minute = layBridgeNight([[8, 9]]);
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start = ?')
    .run(CAM, sqlTime(minute(9)));
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:09');
});

test('a cry on the sound minute after bed movement blocks the bridge', () => {
  const minute = layBridgeNight([[8, 9]]);
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start = ?')
    .run(CAM, sqlTime(minute(9)));
  cryAlert(minute(9));
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:19');
});

test('a sound-active minute with bed peak exactly at the motion threshold is not a bed stir', () => {
  const minute = layBridgeNight([[6, 7]]);
  // Motion at 20:15 witnesses the sound two minutes later; the 0.01 bed peak
  // itself remains quiet under motionAt's strict > convention.
  db.prepare('UPDATE activity_samples SET motion_peak = 0.01, motion_level = 0.01, sound_peak = 20 WHERE camera_id = ? AND bucket_start = ?')
    .run(CAM, sqlTime(minute(8)));
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:18');
});

test('three bridged minutes fit; a fourth moves the returned onset to a later window', () => {
  layBridgeNight([[2, 3], [6, 7], [10, 11]]);
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:09');
  db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
  db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
  layBridgeNight([[2, 3], [5, 6], [8, 9], [11, 12]]);
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:12');
});

test('a sound neighbour shares its bed stir length and the per-window cap', () => {
  const minute = layBridgeNight([[9, 10], [12, 13]]);
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start = ?')
    .run(CAM, sqlTime(minute(8)));
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:09', 'sound plus two bed minutes reaches the cap');
  db.prepare('UPDATE activity_samples SET motion_peak = 0.05 WHERE camera_id = ? AND bucket_start = ?')
    .run(CAM, sqlTime(minute(5)));
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:15', 'sound uses one of three bridge slots');
});

test('a witnessed sound-only stir cannot be bridged without bed movement in its own run', () => {
  const minute = layBridgeNight([[6, 7]]);
  db.prepare('UPDATE activity_samples SET sound_peak = 20 WHERE camera_id = ? AND bucket_start = ?')
    .run(CAM, sqlTime(minute(8))); // movement two minutes away witnesses this separate sound minute
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:18');
});

test('bridged minutes do not fill missing confirmed-quiet coverage', () => {
  const minute = layBridgeNight([[3, 4], [7, 8], [11, 12]]);
  for (const offset of [1, 5, 9, 13, 14]) {
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ? AND bucket_start = ?').run(CAM, sqlTime(minute(offset)));
  }
  // First window: 7 confirmed quiet + 3 bridged + 5 unknown. Its 7/15
  // confirmed share is below MIN_COVERAGE_FRAC; the slide to q+2 has 8.
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:11');
});

test('the second transition-onset pass uses the bridge for a later put-down', () => {
  layNight(at(19, 30), at(7, 0, 1), {
    move: [[at(20, 5), at(20, 10)], [at(20, 18), at(20, 19)]], still: STILL_OCCUPIED,
  });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(20, 5)));
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:10');
});

test('a wake can begin inside the window used to declare onset', () => {
  layBridgeNight([[11, 13], [15, 16], [17, 19]]);
  const night = computeNight(CHILD, DATE);
  assert.equal(hhmm(night.onset_at), '20:09');
  assert.equal(night.wake_count, 1); // existing wake run bridges the later short quiet gaps
});

test('the existing occupancy fail-open can later withdraw a bridged live onset', (t) => {
  layBridgeNight([[8, 9]], { still: STILL_EMPTY });
  t.mock.timers.enable({ apis: ['Date'], now: at(20, 25).getTime() });
  const live = () => { const n = computeNight(CHILD, DATE); return hhmm(n.onset_at ?? n.unconfirmed_onset_at); };
  assert.equal(live(), '20:09');
  t.mock.timers.setTime(at(23, 0).getTime()); // the 150-minute witness horizon is now complete
  assert.notEqual(live(), '20:09');
});

test('a cry-labelled stir is never bridged', () => {
  const minute = layBridgeNight([[8, 9]]);
  cryAlert(minute(8));
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:18');
});

// #1186 follow-up: only sound's onset witness changes. The moving minute itself
// remains active and consumes the existing bridge budget.
const setOnsetMinute = (time, level, peak, sound = 0.5, outside = 0.0004) =>
  db.prepare(`UPDATE activity_samples SET motion_level = ?, motion_peak = ?, sound_peak = ?, motion_out_peak = ?
    WHERE camera_id = ? AND bucket_start = ?`).run(level, peak, sound, outside, CAM, sqlTime(time));

function layBlipOnsetNight() {
  layNight(at(19, 30), at(7, 0, 1), {
    move: [[at(20, 3), at(20, 6)], [at(20, 14), at(20, 25)]],
    still: 0,
  });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(20, 3)));
  insertTransition.run(CAM, 'out_of_bed', 0.5, sqlTime(at(20, 20)));
  for (let m = 14; m <= 24; m++) {
    setOnsetMinute(at(20, m), 0.05, 0.26, 0.5, m >= 19 && m <= 21 ? 0.085 : 0.0004);
  }
  setOnsetMinute(at(20, 33), 0, 0.001, 0.5, 0.035);
  setOnsetMinute(at(20, 35), 0.002, 0.069);
  setOnsetMinute(at(20, 44), 0, 0.05, 6.2);
  setOnsetMinute(at(20, 45), 0, 0, 6.1);
  setOnsetMinute(at(20, 46), 0, 0, 7.5);
  setOnsetMinute(at(20, 53), 0.001, 0.076, 5.8);
  setOnsetMinute(at(21, 0), 0, 0, 8.2);
  setOnsetMinute(at(21, 2), 0.001, 0.057);
  for (const [m, peak] of [[9, 8.9], [10, 6.1], [11, 2.8], [12, 8.8]]) {
    setOnsetMinute(at(21, m), 0, m === 11 ? 0.014 : 0, peak);
  }
}

test('faint bed peaks beside sound allow the 20:34 onset after a real visit', () => {
  layBlipOnsetNight();
  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(hhmm(night.onset_at), '20:34');
  assert.equal(night.status, 'ok');
  assert.ok(!night.timeline.some((row) => hhmm(row.t) >= '20:34' && hhmm(row.t) < '21:13' && row.inWake));
});

test('a fourth blip in the first window exceeds the shared bridge budget', () => {
  // No sound: four bridged blips test the cap without forming a wake that the
  // separate overlap veto would reject first.
  const minute = layBridgeNight([]);
  for (const offset of [2, 5, 8, 12]) setOnsetMinute(minute(offset), 0.001, 0.05);
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:12');
});

test('cleared sound with a wake start vetoes the first onset window', () => {
  const minute = layBridgeNight([]);
  for (let offset = 8; offset < 20; offset++) {
    setOnsetMinute(minute(offset), 0, STILL_OCCUPIED, 12);
  }
  for (const offset of [9, 13, 17]) setOnsetMinute(minute(offset), 0.001, 0.05, 12);
  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(hhmm(night.onset_at), '20:29');
});

test('a wake run beginning before a cleared-sound window vetoes its overlap', () => {
  const minute = layBridgeNight([]);
  for (let offset = -4; offset < 11; offset++) {
    setOnsetMinute(minute(offset), 0, STILL_OCCUPIED, 12);
  }
  for (const offset of [-2, 2, 6, 10]) setOnsetMinute(minute(offset), 0.001, 0.05, 12);
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:20');
});

test('the pre-window nap guard reads cleared sound in the anchored view', () => {
  layNight(at(17, 30), at(7, 0, 1), {
    move: [[at(17, 30), at(18, 15)]], still: STILL_OCCUPIED,
  });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(18, 10)));
  // Keep the noise beyond the first 15 quiet minutes: the overlap veto should
  // leave this fixture to exercise hasAwakening's later pre-window scan.
  for (let m = 31; m < 54; m++) setOnsetMinute(at(18, m), 0, STILL_OCCUPIED, 12);
  for (const m of [33, 41, 49]) setOnsetMinute(at(18, m), 0.001, 0.05, 12);
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '18:15');
});

test('the no-bridge retry reads cleared sound after its first settle fails', () => {
  layGuardRetryNight();
  // The first bridged settle fails the later awakening guard. The next blip
  // ends at 19:18, leaving sound at 19:19-20 beside only that blip. This run
  // is too short to be a wake, so the no-bridge retry must read the cleared view.
  setOnsetMinute(at(19, 18), 0.001, 0.05);
  for (let m = 19; m < 21; m++) setOnsetMinute(at(19, m), 0, STILL_OCCUPIED, 12);
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '19:19');
});

test('a murmuring child with recurring faint movement keeps the late settle', () => {
  for (const interval of [4, 5, 8]) {
    layNight(at(19, 30), at(7, 0, 1), {
      move: [[at(19, 30), at(20, 9)]], still: STILL_OCCUPIED,
    });
    insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(20, 0)));
    for (let minute = 9; minute < 90; minute++) {
      setOnsetMinute(at(20, minute), 0, STILL_OCCUPIED, 12);
    }
    for (let minute = 13; minute < 90; minute += interval) {
      setOnsetMinute(at(20, minute), 0.001, 0.05, 12);
    }
    assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '21:30', `${interval}-minute blips`);
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
    db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
  }
});

test('sustained sound beside blips still contributes to a wake', () => {
  layBridgeNight([]);
  for (let m = 0; m < 20; m++) setOnsetMinute(at(22, m), 0, STILL_OCCUPIED, 12);
  for (const m of [2, 7]) setOnsetMinute(at(22, m), 0.001, 0.05, 12);
  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(night.wake_count, 1);
  assert.equal(night.timeline.find((row) => row.t === sqlTime(at(22, 0))).state, 'active');
  assert.equal(night.timeline.find((row) => row.t === sqlTime(at(22, 19))).state, 'quiet');
});

test('a real duplicate before a blip keeps the minute as a sound witness', () => {
  layWitnessCase({ level: 0.02, peak: 0.2, duplicate: { level: 0.001, peak: 0.05 } });
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:20');
});

test('an outside reading beside a blip blocks the onset through its sound witness', () => {
  const minute = layBridgeNight([]);
  db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(minute(0)));
  setOnsetMinute(minute(-1), 0.001, 0.05, 0.5, 0.2);
  setOnsetMinute(minute(1), 0, STILL_OCCUPIED, 12);
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:11');
});

test('a cry just beyond the window still witnesses its last sound minute', () => {
  layNight(at(19, 30), at(7, 0, 1), {
    move: [[at(19, 30), at(6, 45, 1)]], still: STILL_OCCUPIED,
  });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(6, 45, 1)));
  setOnsetMinute(at(6, 59, 1), 0, STILL_OCCUPIED, 12);
  cryAlert(at(7, 1, 1));
  assert.notEqual(hhmm(computeNight(CHILD, DATE).onset_at), '06:45');
});

test('three minutes of real movement still block the put-down window', () => {
  const minute = layBridgeNight([]);
  for (const offset of [8, 9, 10]) setOnsetMinute(minute(offset), 0.02, 0.05);
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:20');
});

function layWitnessCase({ level = 0.001, peak = 0.05, outside = 0.0004,
  duplicate = null, cry = false, soundOffset = 9, soundCount = 2 } = {}) {
  const minute = layBridgeNight([]);
  setOnsetMinute(minute(8), level, peak, 0.5, outside);
  setOnsetMinute(minute(soundOffset), 0, STILL_OCCUPIED, 12);
  if (soundCount === 2) setOnsetMinute(minute(soundOffset + 1), 0, STILL_OCCUPIED, 12);
  if (duplicate) insertFull.run(CAM, sqlTime(minute(8)), duplicate.level,
    duplicate.peak, 0.5, duplicate.outside ?? 0.0004);
  if (cry) cryAlert(minute(soundOffset));
  return minute;
}

test('exact peak and mean caps are inclusive; one step above either keeps sound active', () => {
  for (const [level, peak, expected] of [[ONSET_BLIP_MAX_LEVEL, ONSET_BLIP_MAX_PEAK, '20:09'],
    [ONSET_BLIP_MAX_LEVEL + 0.000001, ONSET_BLIP_MAX_PEAK, '20:20'],
    [ONSET_BLIP_MAX_LEVEL, ONSET_BLIP_MAX_PEAK + 0.000001, '20:20']]) {
    layWitnessCase({ level, peak });
    assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), expected, `${level}/${peak}`);
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
    db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
  }
});

test('measured onset blip caps stay at 0.002 mean and 0.1 peak', () => {
  // 0.002 is the smallest measured cap that also improves the owner-reviewed night
  // (see the source constant); changing either calibrated cap needs a new whole-night A/B.
  for (const [level, peak, expected] of [
    [0.002, 0.05, '20:09'], [0.0021, 0.05, '20:20'],
    [0.001, 0.1, '20:09'], [0.001, 0.1001, '20:20'],
  ]) {
    layWitnessCase({ level, peak });
    assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), expected, `${level}/${peak}`);
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
    db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
  }
});

test('outside movement and null mean are never blips', () => {
  for (const options of [{ outside: 0.2 }, { level: null }]) {
    layWitnessCase(options);
    assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:20');
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
    db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
  }
});

test('a real duplicate overrides a blip; a quiet duplicate does not', () => {
  for (const [duplicate, expected] of [
    [{ level: 0.02, peak: 0.2 }, '20:20'],
    [{ level: 0, peak: STILL_OCCUPIED }, '20:09'],
  ]) {
    layWitnessCase({ duplicate });
    assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), expected);
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
    db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
  }
});

test('cry near a blip stays active and cannot bridge', () => {
  layWitnessCase({ cry: true });
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:20');
});

test('real movement witnesses sound two minutes away, not three; a blip witnesses neither', () => {
  for (const [level, soundOffset, expected] of [
    [0.02, 6, '20:16'], [0.02, 5, '20:09'],
    [0.001, 6, '20:09'], [0.001, 5, '20:09'],
  ]) {
    layWitnessCase({ level, soundOffset, soundCount: 1 });
    assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), expected, `${level}/${soundOffset}`);
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
    db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
  }
});

test('a mid-night blip with five sound minutes remains a wake on the timeline', () => {
  layBridgeNight([]);
  for (let m = 0; m < 5; m++) setOnsetMinute(at(22, m), 0, STILL_OCCUPIED, 12);
  setOnsetMinute(at(22, 2), 0.001, 0.05, 12);
  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(hhmm(night.onset_at), '20:09');
  assert.equal(night.wake_count, 1);
  for (let m = 0; m < 5; m++) {
    assert.equal(night.timeline.find((row) => row.t === sqlTime(at(22, m))).state, 'active');
  }
});

test('an unchanged onset keeps the entire night object with a mid-night blip', () => {
  layBridgeNight([]);
  for (let m = 0; m < 5; m++) setOnsetMinute(at(22, m), 0, STILL_OCCUPIED, 12);
  setOnsetMinute(at(22, 2), 0.001, 0.05, 12);
  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  // The complete returned object, including wake and timeline arrays, is pinned;
  // the same hash was checked against the old source for this unchanged-onset case.
  assert.equal(createHash('sha256').update(JSON.stringify(night)).digest('hex'),
    '9ed1709068583ae93b6212ac5a04fb459b57ae69200b178b59ee701f819995f3',
    'To regenerate, hash JSON.stringify(night) here; compare the full old/new night objects, especially onset_at, in_bed_at, wake_count and timeline, before replacing the hash.');
});

test('the unanchored onset search is unchanged with the same stirs', () => {
  layBridgeNight([[8, 9], [16, 18]], { putDown: false });
  assert.equal(hhmm(computeNight(CHILD, DATE).onset_at), '20:27');
});

test('a still child in a noisy house is asleep once a put-down proves they are in bed', () => {
  // The real 2026-08-26 night: down at 18:38, then motionless while the house stays loud for another
  // hour (the other child's bedtime, through the wall). Owner-confirmed asleep from the put-down; the
  // movement-only rule reported onset an hour late because it counted every one of those minutes awake.
  layNight(at(18, 20), at(7, 0, 1), { noise: [[at(18, 40), at(19, 40)]] });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(18, 38)));

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.equal(hhmm(night.onset_at), '18:38', 'noise with nothing moving must not hold onset back');
});

test('household noise alone cannot invent a bedtime without a put-down', () => {
  // The same stillness-plus-noise, but no into_bed — and someone is plainly in the room at 20:00.
  // Discounting sound here would call the child asleep at 19:30, before they were even in the bed.
  // (Child A, 2026-08-21: movement in the room until ~20:00; an earlier cut of this change said 19:00.)
  // This is why the discount is scoped to the put-down-anchored search: quiet is not evidence of a
  // child, which is the same lesson EMPTY_BED_MAX_PEAK exists for.
  layNight(at(18, 20), at(7, 0, 1), {
    noise: [[at(19, 30), at(20, 0)]],
    move: [[at(20, 0), at(20, 5)]],
  });

  const night = computeNight(CHILD, DATE);
  assert.equal(hhmm(night.onset_at), '20:05', 'onset must wait for the room to actually settle');
});

test('a child who cries without moving still counts as an awakening when an alert clip heard it', () => {
  // #1159: a sound-only cry needs a classified alert; raw noise alone no longer witnesses it.
  //
  // #904: the cry carries a REAL p75, and a low one (1.5 dB: a child calling out for under 15 s of each minute),
  // so every cry minute is "spike-only" to the faulty-microphone guard (lib/micGuard.js). Expected: still one
  // wake-up of at least 10 minutes, and nothing discounted, because 10 minutes cannot fill 70% of an 8-hour window.
  // With the old NULL p75 this test could not see the guard at all (a NULL p75 is never spike-only); now it fails
  // if the guard's window is made short enough to swallow a crying episode.
  layNight(at(18, 20), at(7, 0, 1), { noise: [[at(2, 0, 1), at(2, 10, 1)]], noiseP75: 1.5 });
  cryAlert(at(2, 2, 1));
  cryAlert(at(2, 7, 1));
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(18, 38)));

  const night = computeNight(CHILD, DATE);
  assert.equal(night.wake_count, 1, 'a sound-only cry is still a wake-up');
  assert.ok(night.awake_minutes >= 10);
  assert.equal(night.sound_discounted_minutes, 0, 'and none of it was taken for a faulty microphone');
});

// --- What the timeline is allowed to claim ---------------------------------------------------------

// A night with the shape real ones have: settling, a few stirs, a departure at 05:09, then a parent
// handling the empty bed. Stirring matters — a bed with NO in-bed movement at all is an empty bed, and
// the morning departure needs a sustained empty gap to sit at the end of.
function layTimelineNight({ out = [] } = {}) {
  layNight(at(18, 20), at(7, 0, 1), {
    move: [
      [at(19, 30), at(19, 40)],
      [at(23, 0), at(23, 6)],
      [at(2, 0, 1), at(2, 8, 1)],
      [at(5, 0, 1), at(5, 9, 1)],
      [at(6, 45, 1), at(7, 0, 1)],
    ],
    out,
  });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(18, 38)));
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(5, 9, 1)));
}

test('★ the run leading straight into the departure is EXTENDED through to window close, not followed by a second row (roadmap §1.5 Gap A)', () => {
  // wake_at (05:09) is exactly where the wakes[] loop below stops, by definition — so the ONE span every
  // night with a real morning wake actually needs is the one that loop can never produce. The frontend
  // only renders an alert inside a wake row (WakeItem), so before this fix an alert firing at the exact
  // moment the child got up had nothing to attach to.
  //
  // layTimelineNight's last active block (05:00-05:09) runs straight into the departure with no gap, so
  // the fix must EXTEND that existing row rather than push an adjacent one starting at the same instant
  // — two rows sharing a boundary would let alertsInRange's independent ±3min margin match a single
  // alert to BOTH (found by adversarial review; see the sibling test below for the direct proof).
  layTimelineNight();

  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(hhmm(night.wake_at), '05:09');
  assert.equal(night.wakes.length, 4, 'no extra row beyond the mid-night wakes — the last run itself was extended');
  const morning = night.wakes[night.wakes.length - 1];
  assert.equal(hhmm(morning.start_at), '05:00', 'the ORIGINAL run start, not sleepEnd — this is an extension, not a new row');
  assert.equal(hhmm(morning.end_at), '07:00', 'and runs to the window close');
  assert.equal(morning.minutes, 120);
});

test('...but a departure after a real quiet gap gets its OWN row, not a merge', (t) => {
  // Unlike the fixture above, real activity stops at 06:59 and the departure isn't corroborated until
  // 07:04 — a 5-minute gap (within WAKE_SNAP_MS) that WAKE_GAP_MIN (3 min) does not bridge, so the run
  // above ends at 06:59 while sleepEnd is 07:04. There is nothing to extend; a standalone row must cover
  // the gap itself, or the moment of departure has no row at all (found by adversarial review — the
  // original fix's "the run already covers it" reasoning silently assumed no such gap could exist).
  //
  // The departure (07:04) is already past window close (07:00), so sleepEnd only reaches it via issue
  // #352's lookahead extension. `morningEnd` is `Math.max(totalMin, sleepEnd)` — NOT issue #350/#352's
  // OWN much-wider departure-SCAN horizon (totalMinExt, up to a full 3h) — so this row is a same-instant
  // marker exactly at the departure, not stretched out to however far the scan was merely PERMITTED to
  // search. That marker is still enough: alertsInRange's ±3-minute margin does the matching.
  laySamples(at(18, 20), at(7, 30, 1), [
    [at(19, 30), at(19, 40)], [at(23, 0), at(23, 6)], [at(6, 45, 1), at(6, 59, 1)],
  ]);
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(18, 38)));
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(7, 4, 1)));
  t.mock.timers.enable({ apis: ['Date'], now: at(7, 30, 1).getTime() });

  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(hhmm(night.wake_at), '07:04', 'sanity: the departure is corroborated despite the gap');
  const morning = night.wakes[night.wakes.length - 1];
  assert.equal(hhmm(morning.start_at), '07:04', 'a standalone row starting at the departure itself');
  assert.equal(hhmm(morning.end_at), '07:04', 'a same-instant marker, not stretched to the scan horizon');
  assert.equal(morning.minutes, 0);
});

test('★ an alert fired at a POST-WINDOW departure is actually fetched, not silently excluded (adversarial review finding)', (t) => {
  // The deeper half of the same finding: even with a wake row covering the departure, an alert firing
  // after the classic window close was previously dropped by the SQL query itself
  // (`WHERE created_at < endSql`, endSql = the classic window_end) before a row ever got the chance to
  // claim it. Same fixture as the standalone-row test above.
  laySamples(at(18, 20), at(7, 30, 1), [
    [at(19, 30), at(19, 40)], [at(23, 0), at(23, 6)], [at(6, 45, 1), at(6, 59, 1)],
  ]);
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(18, 38)));
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(7, 4, 1)));
  db.prepare(`INSERT INTO detection_events (camera_id, camera_name, type, detail, created_at)
              VALUES (?, 'Test Cam', 'motion', '4.1%', ?)`).run(CAM, sqlTime(at(7, 4, 1)));
  t.mock.timers.enable({ apis: ['Date'], now: at(7, 30, 1).getTime() });

  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(hhmm(night.wake_at), '07:04');
  assert.equal(night.alerts.length, 1, 'the alert at the post-window departure must be fetched');
  assert.equal(hhmm(night.alerts[0].created_at), '07:04');
});

test('...but a night still asleep at window close gets no such row', () => {
  // wake_at is null here — there is no "after the wake" to show, and no reason to invent an empty span.
  layNight(at(18, 20), at(7, 0, 1), { move: [[at(19, 30), at(19, 40)], [at(23, 0), at(23, 6)]] });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(18, 38)));

  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(night.wake_at, null, 'sanity: still asleep at window close');
  assert.ok(
    night.wakes.every((w) => hhmm(w.end_at) !== '07:00'),
    'no manufactured row reaching window close when there is nothing after the wake'
  );
});

test('the timeline draws only the two transitions the analysis adopted', () => {
  // A child rolling over reads as an arrival to the frame-diff classifier, so a normal night produces a
  // stream of them: on 2026-08-26 Child A's timeline showed FOUR "got into bed" markers with no "got out of
  // bed" between any of them — impossible — on a night nobody entered his room. Only the put-down that
  // began the sleep and the corroborated morning exit may be drawn.
  layTimelineNight();
  for (const h of [22, 23]) insertTransition.run(CAM, 'into_bed', 0.03, sqlTime(at(h, 12)));
  for (const h of [1, 2]) insertTransition.run(CAM, 'into_bed', 0.03, sqlTime(at(h, 12, 1)));

  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(night.transitions.length, 2, 'exactly one put-down and one departure');
  assert.deepEqual(night.transitions.map((t) => t.type), ['into_bed', 'out_of_bed']);
  assert.equal(hhmm(night.transitions[0].at), '18:38', 'the put-down that started the sleep');
  assert.equal(hhmm(night.transitions[1].at), '05:09', 'the corroborated departure');
});

test('in_bed_at is the adopted put-down, reported WITHOUT a timeline — the summary card never asks for one', () => {
  // Issue #501: "in bed" beside "asleep". The value is the same put-down the timeline draws; what is
  // new is that it reaches the headline, so it must not sit behind the includeTimeline gate. Seconds on
  // the transition (18:38:41) pin that it is the transition's own timestamp, not minuteTime() of it.
  layTimelineNight();
  db.prepare('UPDATE bed_transitions SET created_at = ? WHERE camera_id = ? AND type = ?')
    .run(sqlTime(at(18, 38, 0, 41)), CAM, 'into_bed');

  const plain = computeNight(CHILD, DATE);
  assert.equal(plain.transitions, undefined, 'precondition: this really is the no-timeline shape');
  assert.equal(plain.in_bed_at, sqlTime(at(18, 38, 0, 41)));

  const detailed = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(detailed.in_bed_at, detailed.transitions[0].at, 'the headline and the drawn marker agree');
});

test('in_bed_at is null on a scored night with no qualifying put-down, and on a night that never scores', () => {
  // Real nights almost always carry some into_bed, so the null branch is one real data will rarely
  // exercise. Same quiet-room night as the early-bedtime guard test: onset clamps to the window, and
  // there is no put-down to call "in bed".
  laySamples(at(18, 20), at(7, 0, 1), [[at(2, 0, 1), at(2, 8, 1)]]);
  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok', 'precondition: a real, scored night');
  assert.equal(night.in_bed_at, null);

  db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
  const empty = computeNight(CHILD, DATE);
  assert.equal(empty.status, 'no_data');
  assert.ok(Object.hasOwn(empty, 'in_bed_at'), 'present as null on an early return, not absent');
  assert.equal(empty.in_bed_at, null);
});

test('the timeline is drawn over the sleep, not over the configured window', () => {
  // Bedtimes move nightly and nobody is going to edit the setting each evening, so a night that began
  // before the window must still be shown whole. Child B, 2026-08-26: put down at 19:11, window opens
  // 19:30 — the put-down and his mother leaving the room were both detected, then clipped off the left
  // edge of a bar that started at the setting.
  layTimelineNight({ out: [[at(18, 38), at(18, 48)]] });

  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(hhmm(night.display_start), '18:38', 'the bar starts at the put-down');
  assert.ok(night.display_start < night.window_start, 'and therefore before the window opens');
  assert.equal(night.segments[0].from_at, night.display_start, 'segments must cover the bar');
  assert.ok(
    night.visits.some((v) => hhmm(v.start_at) === '18:38'),
    'the parent settling them, before the window, must be shown rather than clipped'
  );
});

test('movement while the child is in bed is not reported as the child being out of bed', () => {
  // Two blocks of outside-the-bed movement: a parent in the room mid-sleep, and the child themselves
  // after the morning departure. Only the second is the child out of bed — the camera cannot tell who is
  // moving, so in between it may only say that something moved.
  layTimelineNight({ out: [[at(1, 0, 1), at(1, 5, 1)], [at(6, 0, 1), at(6, 5, 1)]] });

  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  const typeAt = (hm) => night.visits.find((v) => hhmm(v.start_at) === hm)?.type;
  assert.equal(typeAt('01:00'), 'room', 'mid-sleep movement must not be attributed to the child');
  assert.equal(typeAt('06:00'), 'child_out', 'after the departure it really is the child');
});

test('the parent walking away at bedtime is not the morning departure', () => {
  // Found on production within the hour 0.26.0 shipped, on a camera whose bed registers very little
  // movement overnight. Child B was put down at 19:11, his mother left at 19:20, he was asleep by 19:23 —
  // and the empty-bed gap that opens AT onset was corroborated by that three-minutes-EARLIER out_of_bed,
  // which sits inside the snap window. The night came back "woke 19:20, slept 0h00m".
  //
  // Reproducing it needs the same shape: so little in-bed motion that the gap starting at onset passes
  // the trailing-activity test, and an out_of_bed just before onset. The gap already had to begin at or
  // after onset; the snap window reaching backwards past it was the hole.
  layNight(at(18, 20), at(7, 0, 1), {
    move: [[at(5, 0, 1), at(5, 9, 1)]],
    out: [[at(18, 38), at(18, 48)]],
  });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(18, 38)));
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(18, 47))); // the parent leaving, NOT a wake
  insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(5, 9, 1))); // the real morning departure

  const night = computeNight(CHILD, DATE);
  assert.equal(hhmm(night.onset_at), '18:48');
  assert.equal(hhmm(night.wake_at), '05:09', 'the morning exit, not the parent leaving at bedtime');
  assert.ok(night.asleep_minutes > 500, `a full night, not ${night.asleep_minutes} minutes`);
});

// --- Bedtime after the window opens (the ordinary case) ---------------------------------------------

// `layNight` drives the outside channel at 0.3 — plainly a person. `layNightOut` is the same but lets a
// test pick the magnitude, so the marginal readings that produced false "movement outside the bed"
// blocks can be reproduced.
function layNightOut(from, to, { move = [], noise = [], out = [], still = STILL_OCCUPIED } = {}, outPeak = 0.3) {
  const within = (t, ranges) => ranges.some(([a, b]) => t >= a && t < b);
  for (let t = from; t < to; t = new Date(t.getTime() + 60000)) {
    insertFull.run(
      CAM, sqlTime(t),
      within(t, move) ? 0.4 : still,
      within(t, move) ? 0.4 : still,
      within(t, noise) ? 20 : 0.5,
      within(t, out) ? outPeak : 0.0004
    );
  }
}

test('a put-down AFTER the window opens still gets the benefit of the sound rule', () => {
  // The bug this exists for: the sound-witness rule was only ever reachable from the early-bedtime
  // path, which required the child to have settled BEFORE the window opened. Every ordinary bedtime —
  // window 19:30, asleep 19:41 — fell through to the raw search and was held back by household noise.
  // Prod 2026-08-27: Child A went down at 19:13 and was reported asleep at 19:52, 39 minutes late.
  //
  // Down at 19:38, still by 19:41, and the house loud until 20:25 with NOTHING moving in his room.
  layNightOut(at(18, 20), at(7, 0, 1), {
    move: [[at(19, 38), at(19, 41)]],
    noise: [[at(19, 45), at(20, 25)]],
  });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(19, 38)));

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.equal(hhmm(night.onset_at), '19:41', 'onset must follow the put-down, not the end of the noise');
});

test('a mid-night re-settle can never become the night bedtime', () => {
  // The put-down anchor walks every into_bed, so a 2am re-settle has a qualifying quiet run after it
  // just as the evening one does. Only the "earlier than the plain search" test stops it being adopted
  // as the night's onset — without it, a night whose evening put-down failed its guards would report
  // bedtime at 2am.
  layNightOut(at(18, 20), at(7, 0, 1), {
    move: [[at(19, 20), at(20, 5)], [at(2, 0, 1), at(2, 5, 1)]],
  });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(2, 5, 1)));

  const night = computeNight(CHILD, DATE);
  assert.equal(hhmm(night.onset_at), '20:05', 'the evening settle, not the 2am re-settle');
});

test('household noise just after bedtime is not the first awakening', () => {
  // The seam between the two rules. Once onset correctly ignores the other child's bedtime next door,
  // the very same sound-only minutes get picked up moments later as this child's first wake-up —
  // measured on prod 2026-08-27, where fixing Child A's onset invented a 10-minute "wake" at 19:21.
  // Nothing moved in this room at all; the noise is through the wall.
  layNightOut(at(18, 20), at(7, 0, 1), {
    move: [[at(19, 38), at(19, 41)]],
    noise: [[at(20, 0), at(20, 12)]],
  });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(19, 38)));

  const night = computeNight(CHILD, DATE);
  assert.equal(hhmm(night.onset_at), '19:41');
  assert.equal(night.wake_count, 0, 'noise with nothing moving, minutes after falling asleep, is not a wake');
});

test('the sound witness rule also applies later in the night', () => {
  // #1159: the former 30-minute grace no longer limits the movement-or-cry rule.
  layNightOut(at(18, 20), at(7, 0, 1), {
    move: [[at(19, 38), at(19, 41)]],
    noise: [[at(21, 0), at(21, 12)]],
  });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(19, 38)));

  const night = computeNight(CHILD, DATE);
  assert.equal(night.wake_count, 0, 'unclassified noise an hour later is not a wake');
});

test('the onset marker is the START of the settling episode, not the last re-settle', () => {
  // A child put down, fussing, and re-settled logs an into_bed each time. The bedtime a parent would
  // name is when that episode began. Drawing the last one reported 19:19 for a 19:10 put-down
  // (2026-08-26 Child B — and 19:19 was actually his mother leaving, misread as an arrival); drawing the
  // earliest that passes the onset guards reported the first attempt on a night with several.
  layNightOut(at(18, 20), at(7, 0, 1), { move: [[at(19, 20), at(19, 41)]] });
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(17, 0))); // hours earlier — a different episode
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(19, 20)));
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(19, 26)));
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(19, 33)));

  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  const into = night.transitions.filter((t) => t.type === 'into_bed');
  assert.equal(into.length, 1, 'exactly one put-down marker is drawn');
  assert.equal(hhmm(into[0].at), '19:20', 'the start of the episode');
});

test('a marginal outside reading is not reported as movement outside the bed', () => {
  // Every false "movement outside the bed" block on record came from a reading barely over the old
  // 0.01: 0.010-0.023 on nights the owner confirmed nobody entered either room, against 0.07-1.0 for
  // real events. The outside area is most of the frame, so it collects far more incidental change
  // (IR gain, a shadow) than the small bed rectangle does.
  layNightOut(at(18, 20), at(7, 0, 1), {
    move: [[at(19, 38), at(19, 41)]],
    out: [[at(1, 0, 1), at(1, 3, 1)]],
  }, 0.02);
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(19, 38)));

  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(night.visits.length, 0, 'a 0.02 outside reading is noise, not someone in the room');
});

test('a real outside reading still is', () => {
  // Guard on the test above — the floor must not silence the channel it exists to clean up.
  layNightOut(at(18, 20), at(7, 0, 1), {
    move: [[at(19, 38), at(19, 41)]],
    out: [[at(1, 0, 1), at(1, 3, 1)]],
  }, 0.10);
  insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(19, 38)));

  const night = computeNight(CHILD, DATE, { includeTimeline: true });
  assert.equal(night.visits.length, 1);
  assert.equal(hhmm(night.visits[0].start_at), '01:00');
});

test('a stray put-down over an empty bed cannot become the bedtime', () => {
  // Child B, 2026-08-28, reported asleep at 16:56 when he actually went to bed at 19:51 — 2h55m early.
  // A stray into_bed at 16:52 was undone by an out_of_bed 23 seconds later and the room then sat empty
  // until his real bedtime. Every existing guard passed, and passed for the same reason: an empty room
  // is quiet, an empty room never wakes, and an empty room still yields samples. The household noise
  // that would have broken the quiet run was discounted by ONSET_SOUND_MOTION_WITHIN_MIN — which is
  // correct behaviour once a put-down proves the child is in the bed, and is exactly why a FALSE
  // put-down disables every safeguard at once. Only positive evidence of occupancy separates them.
  layNight(at(16, 30), at(19, 51), { noise: [[at(17, 0), at(19, 30)]], still: STILL_EMPTY });
  layNight(at(19, 51), at(7, 0, 1), { move: [[at(19, 51), at(19, 58)]], still: STILL_OCCUPIED });
  insertTransition.run(CAM, 'into_bed', 0.076, sqlTime(at(16, 52)));
  insertTransition.run(CAM, 'out_of_bed', 0.016, sqlTime(at(16, 53)));
  insertTransition.run(CAM, 'into_bed', 0.121, sqlTime(at(19, 51)));

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.ok(
    hhmm(night.onset_at) >= '19:30',
    `onset ${hhmm(night.onset_at)} came from the stray afternoon put-down, not the real bedtime`
  );
});

test('a genuinely still child is still occupied: the empty-bed guard must not eat a real bedtime', () => {
  // The other side of the guard above, and the reason its floor is 0.002 rather than something safer-
  // sounding. Child B under a blanket is the stillest bed on record — max in-bed peak 0.0045 across the
  // 150 minutes after onset. A guard set anywhere above that would report NO bedtime on a real night.
  layNight(at(18, 20), at(7, 0, 1), { move: [[at(19, 30), at(19, 40)]], still: 0.0045 });
  insertTransition.run(CAM, 'into_bed', 0.121, sqlTime(at(19, 38)));

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.equal(hhmm(night.onset_at), '19:40', 'the stillest real bed on record must still read as occupied');
});

test('a single blip in an empty room is not evidence the bed is occupied', () => {
  // THE PROD ESCAPE, 2026-08-29. The first cut of the empty-bed guard thresholded the MAXIMUM in-bed
  // peak over the window. It passed its tests and an A/B over 26 staging nights, shipped in 0.27.0, and
  // did nothing at all on prod: the same empty room had recorded ONE minute at 0.0045 — a shadow, or
  // the night-vision adjusting — which cleared a maximum-based bar on its own.
  //
  // Staging and prod run independent detectors against the same cameras, so they are not the same data.
  // The rule now counts MINUTES of movement, because an empty room blips and an occupied one keeps
  // moving. Here: one blip in an otherwise dead room must not rescue the stray 16:52 put-down.
  layNight(at(16, 30), at(19, 51), { noise: [[at(17, 0), at(19, 30)]], still: STILL_EMPTY });
  insertFull.run(CAM, sqlTime(at(17, 30)), 0.0045, 0.0045, 0.5, 0.0004); // the one blip
  layNight(at(19, 51), at(7, 0, 1), { move: [[at(19, 51), at(19, 58)]], still: STILL_OCCUPIED });
  insertTransition.run(CAM, 'into_bed', 0.076, sqlTime(at(16, 52)));
  insertTransition.run(CAM, 'out_of_bed', 0.016, sqlTime(at(16, 53)));
  insertTransition.run(CAM, 'into_bed', 0.121, sqlTime(at(19, 51)));

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.ok(
    hhmm(night.onset_at) >= '19:30',
    `onset ${hhmm(night.onset_at)} — one blip in an empty room was treated as an occupied bed`
  );
});

test('a child who moves just three times in two and a half hours still counts as present', () => {
  // The other edge, and why the threshold is 3 rather than something more comfortable. The quietest
  // genuine bedtime on record (Child B, under a blanket) shows only 5 qualifying minutes in the window;
  // a guard set much higher would report NO bedtime on a real night. Three movements must be enough.
  layNight(at(18, 20), at(7, 0, 1), { move: [[at(19, 30), at(19, 40)]], still: STILL_EMPTY });
  for (const m of [55, 70, 95]) {
    insertFull.run(CAM, sqlTime(new Date(at(19, 40).getTime() + m * 60000)), 0.001, 0.001, 0.5, 0.0004);
  }
  insertTransition.run(CAM, 'into_bed', 0.121, sqlTime(at(19, 38)));

  const night = computeNight(CHILD, DATE);
  assert.equal(night.status, 'ok');
  assert.equal(hhmm(night.onset_at), '19:40', 'three small movements is a child, not an empty bed');
});

// -------------------------------------------------------------------------------------------
// ★★★ #669: A PUT-DOWN'S OCCUPANCY EVIDENCE ENDS WHERE THE NEXT PUT-DOWN BEGINS.
//
// The night this was built on (staging, 2026-10-10, both children, corrected by the owner against the
// timelapse): a false put-down over an EMPTY bed 23-100 minutes before the real one was accepted, because
// guard 3's 150-minute occupancy window reached forward into the real put-down's movement. In-bed was stored
// 100 and 37 minutes early, and one child's night ended at 20:06 on a parent leaving the room.
//
// ⚠️ HOW A FIXTURE HERE REACHES GUARD 3 AT ALL, which is why several of them are noisy. A put-down is only
// asked for occupancy evidence if (a) its settle q is EARLIER than the plain onset search's answer (the loop
// skips `q >= onset`), and (b) guard 2 finds no awakening between q and the window opening (19:30 here). So:
//   - the plain search (raw `state`, sound included) must be broken over the empty bed by household noise from
//     19:30 until after the real settle. Without it the plain search answers 19:30 on the empty bed, the real
//     put-down settles later and is skipped, and the result is the known limit "the plain search can still
//     adopt an empty bed", not this fix;
//   - the real put-down's movement must come AFTER 19:30, or guard 2 rejects the false put-down for the wrong
//     reason and the test is green on the old code.
// T1, T7 and T9 were run against the code before #669 (927b516) and fail there.
describe('★★★ #669: a later put-down never vouches for an earlier one', () => {
  // The 2026-10-10 child A shape, simplified: a false put-down at 18:06 over an empty bed in a noisy house,
  // then the real one at 19:47 (101 minutes later), moving until 19:55. The noise runs on to 20:10, so the
  // plain search answers 20:10 and BOTH put-downs reach guard 3; the real one settles at 19:57 (the onset view
  // counts a noise as movement for 2 minutes after real movement, ONSET_SOUND_MOTION_WITHIN_MIN).
  //   `occupied`      minutes in the empty stretch that carry an occupancy-level twitch (STILL_OCCUPIED: at or
  //                   above OCCUPANCY_MIN_PEAK, under MOTION_ACTIVE). Exactly what guard 3 counts.
  //   `realMoveFrom`  the first minute the real put-down moves the bed (and the first minute the bed is
  //                   occupied). Default: the real into_bed's own minute.
  //   `realAt`        the real into_bed.
  //   `falseAt`       the false into_bed; a within-margin value tests the older guards independently.
  function layFalseThenRealPutDown({ occupied = [], realMoveFrom = at(19, 47), realAt = at(19, 47), falseAt = at(18, 6) } = {}) {
    layNight(at(16, 30), realMoveFrom, { noise: [[at(17, 0), realMoveFrom]], still: STILL_EMPTY });
    layNight(realMoveFrom, at(7, 0, 1), {
      move: [[realMoveFrom, at(19, 55)]],
      noise: [[realMoveFrom, at(20, 10)]],
      still: STILL_OCCUPIED,
    });
    for (const m of occupied) insertFull.run(CAM, sqlTime(m), STILL_OCCUPIED, STILL_OCCUPIED, 0.5, 0.0004);
    insertTransition.run(CAM, 'into_bed', 0.076, sqlTime(falseAt)); // the false one
    insertTransition.run(CAM, 'into_bed', 0.121, sqlTime(realAt)); // the real one
  }

  test('#669 T1: a false put-down over an empty bed 100 minutes before the real one no longer becomes the bedtime', () => {
    // Before #669: in bed 18:06, asleep 18:06, on a bed that read STILL_EMPTY for 101 minutes.
    layFalseThenRealPutDown();
    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.in_bed_at), '19:47', 'in bed at the REAL put-down, not the false one');
    assert.equal(hhmm(night.onset_at), '19:57', 'asleep at the real settle, not on an empty bed');
  });

  test('#669 T2: far-early candidate with 2 occupied minutes is rejected', () => {
    // The 10-10 knife-edge: child A's 19:07 candidate had exactly 2 (19:45 and 19:46, the real put-down's
    // lead-in) against a threshold of 3. Here the real put-down's own minute reads an EMPTY bed (its movement
    // starts at 19:48), so this test is about the threshold alone and not about the exclusive end (T3).
    layFalseThenRealPutDown({ occupied: [at(19, 45), at(19, 46)], realMoveFrom: at(19, 48) });
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '19:57');
    assert.equal(hhmm(night.in_bed_at), '19:47');
  });

  test('#669 T2: far-early candidate with 3 later occupied minutes still lacks pre-window evidence', () => {
    // The three readings are all AFTER the 19:30 window. They still prove guard 3's count,
    // but cannot establish sleep from 18:06 under the new pre-window rule.
    layFalseThenRealPutDown({ occupied: [at(19, 44), at(19, 45), at(19, 46)], realMoveFrom: at(19, 48) });
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '19:57');
    assert.equal(hhmm(night.in_bed_at), '19:47');
  });

  test('#669 T3: far-early candidate is rejected with two minutes before the cut', () => {
    // Two occupied minutes before it, and the into_bed minute itself occupied (the real put-down moves the bed
    // from 19:47): 2, not 3, so the false put-down is rejected.
    layFalseThenRealPutDown({ occupied: [at(19, 45), at(19, 46)] });
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '19:57');
    assert.equal(hhmm(night.in_bed_at), '19:47');
  });

  test('#669 T3: far-early candidate is rejected despite a third minute before the cut', () => {
    // The other side of the boundary: the real into_bed is logged at 19:48, a minute after its movement began,
    // so 19:47 now lies before the cut and makes 3 for guard 3. All three lie after the window opened.
    layFalseThenRealPutDown({ occupied: [at(19, 45), at(19, 46)], realAt: at(19, 48) });
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '19:57');
  });

  test('#669 T2 within margin: two occupied minutes reject, three accept under guard 3', () => {
    for (const count of [2, 3]) {
      db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
      db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
      layFalseThenRealPutDown({ falseAt: at(18, 45), occupied: [at(19, 44), at(19, 45), at(19, 46)].slice(0, count), realMoveFrom: at(19, 48) });
      const night = computeNight(CHILD, DATE);
      assert.equal(hhmm(night.onset_at), count === 3 ? '18:45' : '19:57');
    }
  });

  test('#669 T3 within margin: the next put-down minute is exclusive, its lead-in counts', () => {
    for (const realAt of [at(19, 47), at(19, 48)]) {
      db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
      db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
      layFalseThenRealPutDown({ falseAt: at(18, 45), occupied: [at(19, 45), at(19, 46)], realAt });
      const night = computeNight(CHILD, DATE);
      assert.equal(hhmm(night.onset_at), realAt.getTime() === at(19, 48).getTime() ? '18:45' : '19:57');
    }
  });

  test('#669 T4: into_beds between a put-down and its settle (and one AT the settle minute) do not cut it', () => {
    // A child put down at 19:00, fussing until 19:10 with the detector logging re-settles at 19:04 and 19:07, and
    // one more at 19:10:30, the settle minute itself. All of them belong to this put-down, so none of them may
    // end its evidence: the cut is the first into_bed AFTER the settle q, not after the put-down, and not at q.
    // (The 02:00 stir only keeps it an ordinary occupied night: with no movement inside the window the whole
    // night reads as an empty bed, for a reason unrelated to this test.)
    layNight(at(16, 30), at(7, 0, 1), { move: [[at(19, 0), at(19, 10)], [at(2, 0, 1), at(2, 8, 1)]], still: STILL_OCCUPIED });
    for (const t of [at(19, 0), at(19, 4), at(19, 7), at(19, 10, 0, 30)]) {
      insertTransition.run(CAM, 'into_bed', 0.3, sqlTime(t));
    }
    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.onset_at), '19:10', 'the settle before the window opens, kept');
    assert.equal(hhmm(night.in_bed_at), '19:00', 'the start of the settling episode');
  });

  test('#669 T4b: a second into_bed inside a camera gap before the settle can have its OWN, later settle: the cut follows the first put-down\'s', () => {
    // Why the cut is anchored on the settle q and not on the put-down, and the one shape found (by review) where
    // the two give different answers. Put down at 19:00, moving until 19:04; the camera saw nothing at 19:05-19:06
    // and a second into_bed was logged at 19:06:10; the child is still from 19:07, with one stir at 19:20. The
    // 19:00 put-down's settle is 19:07 (its quiet run 19:05-19:19 tolerates the unknown minutes and stops short of
    // 19:20). The 19:06 into_bed's own settle is 19:21, because its 15 minutes reach the 19:20 stir. Cut after
    // the PUT-DOWN, the 19:06 into_bed would end the 19:00 put-down's evidence before its own settle and reject
    // it, and the night would start at 19:21; cut after q, it does not, and the night starts at 19:07.
    layNight(at(16, 30), at(7, 0, 1), {
      move: [[at(19, 0), at(19, 5)], [at(19, 20), at(19, 21)], [at(2, 0, 1), at(2, 8, 1)]],
      still: STILL_OCCUPIED,
    });
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
      .run(CAM, sqlTime(at(19, 5)), sqlTime(at(19, 7))); // 19:05 and 19:06 unobserved
    insertTransition.run(CAM, 'into_bed', 0.3, sqlTime(at(19, 0)));
    insertTransition.run(CAM, 'into_bed', 0.3, sqlTime(at(19, 6, 0, 10)));
    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.onset_at), '19:07', 'the first put-down\'s settle, not the second into_bed\'s');
    assert.equal(hhmm(night.in_bed_at), '19:00');
  });

  test('#669 T1b: a mid-night re-settle later on does not move the cut: the FIRST later put-down ends the evidence', () => {
    // T1's night plus an ordinary re-settle at 23:02 (the child stirs 23:00-23:04 and the detector logs an
    // into_bed). The cut for the 18:06 put-down is still the real 19:47 one. Cutting at the LAST later put-down
    // instead would put the cut past the 150 minutes and bring the real put-down's movement back into the count.
    layFalseThenRealPutDown();
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
      .run(CAM, sqlTime(at(23, 0)), sqlTime(at(23, 5)));
    layNight(at(23, 0), at(23, 5), { move: [[at(23, 0), at(23, 5)]], still: STILL_OCCUPIED });
    insertTransition.run(CAM, 'into_bed', 0.2, sqlTime(at(23, 2)));
    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.in_bed_at), '19:47');
    assert.equal(hhmm(night.onset_at), '19:57');
  });

  // A child who lies so still that the bed reads like an empty one (STILL_EMPTY) apart from `twitches`, put
  // down at 18:58, settled at 19:04, before the 19:30 window. The plain search answers 19:30 or later, so the
  // put-down needs guard 3. `extra` adds bed-movement ranges, `noise` household-noise ranges (sound with nothing
  // moving); `strayAt` an extra into_bed (a parent check).
  function layStillChild({ twitches, extra = [], noise = [], strayAt = null }) {
    layNight(at(16, 30), at(7, 0, 1), {
      move: [[at(18, 58), at(19, 4)], ...extra, [at(5, 0, 1), at(5, 9, 1)]],
      noise,
      still: STILL_EMPTY,
    });
    for (const m of twitches) insertFull.run(CAM, sqlTime(m), STILL_OCCUPIED, STILL_OCCUPIED, 0.5, 0.0004);
    insertTransition.run(CAM, 'into_bed', 0.3, sqlTime(at(18, 58)));
    if (strayAt) insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(strayAt));
  }
  // The quietest genuine onsets on record show 5-9 occupied minutes in 150 (OCCUPANCY_MIN_PEAK). These are 5,
  // all of them AFTER the 19:32 parent check used below, so a cut there leaves 0.
  const SPARSE = [at(19, 50), at(20, 10), at(20, 30), at(20, 50), at(21, 10)];

  test('#669 T5: with no later put-down the count runs the full 150 minutes, and the put-down is ACCEPTED as before', () => {
    // Exactly 3 twitches in the 150 minutes after the settle, the threshold, and no other into_bed: accepted, as
    // it was before #669. This is the ordinary night. (A missing default for the bound reads as NaN, the count
    // never runs and this put-down would be rejected; the assertion is acceptance, not "same as before".)
    layStillChild({ twitches: [at(19, 50), at(20, 20), at(20, 50)] });
    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.onset_at), '19:04', 'accepted: asleep at the settle, before the window');
    assert.equal(hhmm(night.in_bed_at), '18:58');
  });

  test('#669 T5: ...and a put-down AFTER the 150 minutes (a mid-night re-settle) changes nothing', () => {
    // The cut is min(150 minutes, next put-down): a later into_bed with real movement around it, at 23:00, is
    // past the window and must not shorten it.
    layStillChild({ twitches: [at(19, 50), at(20, 20), at(20, 50)], extra: [[at(23, 0), at(23, 5)]], strayAt: at(23, 1) });
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '19:04');
  });

  test('#669 T6a: far-early evidence rejects despite guard 3 fail-open', (t) => {
    // Fail-open 1 of bedOccupiedAfter, "not enough timeline left to judge", kept and kept FIRST: it returns
    // before the bound is looked at. At 20:30 the 18:06 settle (+150 = 20:36) still passes that guard,
    // but its empty pre-window span fails the new rule. From 20:36 on guard 3 rejects it as well.
    layFalseThenRealPutDown();
    t.mock.timers.enable({ apis: ['Date'], now: at(20, 30).getTime() });
    const early = computeNight(CHILD, DATE);
    assert.equal(early.in_progress, true, 'precondition: an open night, whose timeline ends at 20:30');
    assert.equal(hhmm(early.onset_at), '19:57', 'the separate pre-window rule rejects the false put-down');
    t.mock.timers.setTime(at(21, 0).getTime());
    const later = computeNight(CHILD, DATE);
    assert.equal(later.in_progress, true);
    assert.equal(hhmm(later.onset_at), '19:57', 'enough timeline now: the bound applies and the false put-down goes');
  });

  test('#669 T6b: far-early evidence rejects despite a guard 3 camera-gap fail-open', () => {
    // Fail-open 2, "a gap: can't prove the bed was empty through it", kept: a null minute INSIDE the bounded
    // count still accepts the put-down under guard 3. Watched pre-window minutes remain empty here,
    // so the new rule rejects it. The older fail-open still matters inside the 50-minute margin.
    layFalseThenRealPutDown();
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
      .run(CAM, sqlTime(at(18, 30)), sqlTime(at(18, 40)));
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '19:57', 'watched pre-window minutes still lack evidence');
  });

  test('#669 T6b within margin: a camera gap keeps guard 3 fail-open', () => {
    layFalseThenRealPutDown({ falseAt: at(18, 45) });
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
      .run(CAM, sqlTime(at(19, 20)), sqlTime(at(19, 21)));
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '18:45');
  });

  // The 2026-10-10 child B shape. A false settling episode (into_beds 19:11, 19:16, 19:21: someone at the bed,
  // then an EMPTY bed from its 19:22 settle), household noise from 19:30 until the real put-down `realAt`, which
  // moves the bed until 20:05, the parent walking out at 20:01 (inside the settling), and the real morning exit
  // at 05:09.
  function layFalseEpisodeThenParentExit(realAt) {
    layNight(at(16, 30), realAt, {
      move: [[at(19, 11), at(19, 22)]], // the false episode
      noise: [[at(19, 30), realAt]], // the house: breaks the plain search over the empty bed
      still: STILL_EMPTY,
    });
    layNight(realAt, at(7, 0, 1), {
      move: [[realAt, at(20, 5)], [at(5, 0, 1), at(5, 9, 1)]],
      out: [[at(19, 58), at(20, 2)]], // the parent, out of the bed zone, leaving
      still: STILL_OCCUPIED,
    });
    for (const t of [at(19, 11), at(19, 16), at(19, 21)]) insertTransition.run(CAM, 'into_bed', 0.2, sqlTime(t));
    insertTransition.run(CAM, 'into_bed', 0.3, sqlTime(realAt));
    insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(20, 1))); // the parent leaving, NOT a wake
    insertTransition.run(CAM, 'out_of_bed', 0.4, sqlTime(at(5, 9, 1))); // the real morning exit
  }

  test('#669 T7: the 2026-10-10 child B shape: a parent leaving 15 minutes after the real put-down no longer ends the night', () => {
    // A false settling episode (into_beds 19:11, 19:16, 19:21, someone at the bed, then an EMPTY bed from 19:22),
    // the real put-down at 19:46, settling until 20:05, and the parent walking out at 20:01. Before #669 the
    // false 19:22 settle was accepted on the real put-down's movement, the parent's exit came after that onset,
    // and the exit scan ended the night at 20:01 (on 10-10: "up 20:06", 21 minutes asleep, and a push).
    //
    // ⚠️ The parent's exit sits INSIDE the settling, before the settle at 20:05. That is the shape #669 fixes:
    // with the onset back on the real settle, the exit predates it and the before-onset guard drops it. An exit
    // AFTER the real settle would still end the night (a parent leaving reads as the child leaving: classifier
    // flaw 3, open), so a fixture with the exit later fails on the new code too.
    layFalseEpisodeThenParentExit(at(19, 46)); // the false episode settles at 19:22: the real put-down is +24 min
    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.in_bed_at), '19:46', 'in bed at the real put-down');
    assert.equal(hhmm(night.onset_at), '20:05', 'asleep at the real settle');
    assert.equal(hhmm(night.wake_at), '05:09', 'the morning exit, not the parent leaving at 20:01');
    assert.ok(night.asleep_minutes > 400, `a full night, not ${night.asleep_minutes} minutes`);
  });

  test('#669 T7b: ...with the real night\'s own gap: the real put-down 23 minutes after the false settle still cuts', () => {
    // On 2026-10-10 the false episode settled at 19:22-19:23 and the real put-down was logged at 19:45:48, 22-23
    // minutes later. T7's put-down is 24 minutes after; this one is 23 (19:45 against the 19:22 settle), so a rule
    // that let into_beds within 23 minutes of a settle go uncut would fail here, not only one within 24.
    layFalseEpisodeThenParentExit(at(19, 45));
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.in_bed_at), '19:45');
    assert.equal(hhmm(night.onset_at), '20:05');
    assert.equal(hhmm(night.wake_at), '05:09', 'the morning exit, not the parent leaving at 20:01');
  });

  test('#669 T8: KNOWN LIMIT, pinned: a very still child plus a parent at the bed 28 minutes later loses the put-down', () => {
    // The risk the bound brings. The parent's check (19:32-19:33, TWO active minutes, logged as an into_bed) is
    // not an isolated blip, so it cuts; the child is so still that no occupied minute falls in 19:04-19:31, and
    // the real put-down is rejected. Onset falls back to the plain search, 19:34, 30 minutes late, and the in-bed
    // marker becomes the parent's check. Before #669: 19:04 and 18:58, right. Stated in README and KNOWN-ISSUES.
    layStillChild({ twitches: SPARSE, extra: [[at(19, 32), at(19, 34)]], strayAt: at(19, 32) });
    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.onset_at), '19:34');
    assert.equal(hhmm(night.in_bed_at), '19:32');
  });

  test('#669 T8b: KNOWN LIMIT, pinned: there is no grace period: a duplicate into_bed 8 minutes after the settle, in a noisy house, cuts', () => {
    // How an into_bed can cut this soon at all: the settle q needs 15 quiet minutes in the onset view, so an
    // into_bed inside them cannot have MOVEMENT beside it. But the onset view discounts a household noise with
    // nothing moving, and `state`, which isolation is judged on, does not. Here the house is loud 19:08-19:19
    // (another child's bedtime) while this child lies still, and the classifier logs a weak duplicate into_bed at
    // 19:12 (a twitch under MOTION_ACTIVE). Its neighbours are active by sound, so it is not isolated and cuts 8
    // minutes after the 19:04 settle; the still child has no occupied minute before it and the 18:58 put-down is
    // rejected. The duplicate is then a put-down of its own (its settle 19:12, the sparse twitches after it), so
    // the night starts 8 minutes late and the in-bed marker is 14 minutes late.
    layStillChild({ twitches: [at(19, 12), ...SPARSE], noise: [[at(19, 8), at(19, 20)]], strayAt: at(19, 12) });
    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.onset_at), '19:12', 'was 19:04 before #669');
    assert.equal(hhmm(night.in_bed_at), '19:12', 'was 18:58 before #669');
  });

  test('#669 T9: an ISOLATED into_bed (quiet minutes both sides) does not cut: the 2026-09-20 parent check', () => {
    // Staging 2026-09-20 child A: settled about 19:04, a parent checked the bed at 19:32, ONE active minute with
    // quiet either side, logged as an into_bed. With every later into_bed cutting, the real put-down was
    // rejected and onset fell to the plain search (19:33), 41 minutes from the truth instead of 12.
    layStillChild({ twitches: SPARSE, extra: [[at(19, 32), at(19, 33)]], strayAt: at(19, 32) });
    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.onset_at), '19:04', 'the real settle is kept');
    assert.equal(hhmm(night.in_bed_at), '18:58', 'and so is the real put-down');
  });

  test('#669 T9: ...an active LEFT neighbour makes it a person at the bed, and it cuts', () => {
    // 19:31-19:32 active, the into_bed at 19:32: quiet only on the right.
    layStillChild({ twitches: SPARSE, extra: [[at(19, 31), at(19, 33)]], strayAt: at(19, 32) });
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '19:33');
    assert.equal(hhmm(night.in_bed_at), '19:32');
  });

  test('#669 T9: ...an UNOBSERVED right neighbour is not evidence of quiet, so it cuts too', () => {
    // The one-minute check of the isolated case, but the camera recorded nothing at 19:33. Isolation rests on
    // quiet both sides, observed (the same strict rule as the departure scan's `bridged`, issue #350). (A null
    // LEFT neighbour cannot be tested this way: it lies inside the count, which fails open on it either way.)
    layStillChild({ twitches: SPARSE, extra: [[at(19, 32), at(19, 33)]], strayAt: at(19, 32) });
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ? AND bucket_start = ?').run(CAM, sqlTime(at(19, 33)));
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '19:34');
    assert.equal(hhmm(night.in_bed_at), '19:32');
  });

  test('#669 T9: ...KNOWN LIMIT, pinned: a household NOISE beside a one-minute check also makes it cut (isolation is judged on `state`)', () => {
    // `state` counts sound and movement outside the bed as well as movement in it, so "quiet either side" means
    // no noise either. The isolated case above, plus a noise elsewhere in the house in the minute before the
    // check: the check now cuts, the still child's put-down is rejected and onset falls to the plain search.
    layStillChild({ twitches: SPARSE, extra: [[at(19, 32), at(19, 33)]], noise: [[at(19, 31), at(19, 32)]], strayAt: at(19, 32) });
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.onset_at), '19:33', 'was 19:04 without the noise');
    assert.equal(hhmm(night.in_bed_at), '19:32');
  });

  // A QUIET house (no household noise at all) with a false put-down at 18:06 (someone at the empty bed 18:04-18:06)
  // and the real put-down logged at 19:47:20, which moves the bed at 19:47 and again 19:49-19:52 with one still
  // minute between. Nothing breaks the plain search, so it answers 19:30, on the empty bed. `parentOutside` adds a
  // parent seen OUTSIDE the bed zone at 19:46, the minute before the real put-down.
  function layQuietHouseFalseThenReal({ parentOutside }) {
    layNight(at(16, 30), at(19, 47), {
      move: [[at(18, 4), at(18, 7)]],
      out: parentOutside ? [[at(19, 46), at(19, 47)]] : [],
      still: STILL_EMPTY,
    });
    layNight(at(19, 47), at(7, 0, 1), {
      move: [[at(19, 47), at(19, 48)], [at(19, 49), at(19, 53)], [at(5, 0, 1), at(5, 9, 1)]],
      still: STILL_OCCUPIED,
    });
    insertTransition.run(CAM, 'into_bed', 0.1, sqlTime(at(18, 6)));
    insertTransition.run(CAM, 'into_bed', 0.3, sqlTime(at(19, 47, 0, 20)));
  }

  test('#669 T10: a quiet-sided real put-down remains exempt, but the false far-early one lacks evidence', () => {
    // The price of the isolated-blip exemption: it reads the minutes either side of the into_bed, not the put-down
    // around it. Here those two minutes (19:46 and 19:48) are both quiet, so the real put-down does not cut, the
    // 150 minutes reach its movement again, and guard 3 accepts the false 18:06 put-down. The new rule
    // has too little evidence before the window and rejects it; the real put-down then supplies onset.
    layQuietHouseFalseThenReal({ parentOutside: false });
    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(hhmm(night.in_bed_at), '19:47');
    assert.equal(hhmm(night.onset_at), '19:53');
  });

  test('#669 T10: ...KNOWN LIMIT, pinned: the same night with the parent seen OUTSIDE the bed the minute before cuts, and the in-bed marker goes BLANK', () => {
    // Movement outside the bed counts in `state`, so the real put-down is no longer isolated and cuts: the false
    // put-down is rejected. In this quiet house the real put-down settles (19:53) after the plain search's 19:30,
    // so it is never asked, and the night falls back to 19:30 on the empty bed, with no put-down within 45 minutes
    // before it to draw: in bed shows NOTHING where it used to show the false 18:06. (A rule judged on movement IN
    // the bed alone would call this into_bed isolated, since 19:46 and 19:48 read under MOTION_ACTIVE in the bed,
    // and give back 18:06: the rejected design the code comment names, from production 2026-09-27.)
    layQuietHouseFalseThenReal({ parentOutside: true });
    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(night.in_bed_at, null, 'blank, where the code before #669 showed the false 18:06');
    assert.equal(hhmm(night.onset_at), '19:30');
  });
});

// -------------------------------------------------------------------------------------------
describe('⚠️ seconds on a bed transition — the trap fixture, and the gap it was hiding (#260, #263)', () => {
  // `sqlTime` above used to force `:00` onto every timestamp it wrote. For activity_samples that was
  // harmless (they really are minute buckets); for bed_transitions it erased the real second of the
  // event — the ONLY input that can tell rounding a transition to the nearest minute from flooring it.
  // That is trap #4 of the four named in issue #263, and the reason issue #260 is invisible to this
  // suite: the fix for #260 is a single word (`Math.round` -> `Math.floor` in `txIdx`) and applying it
  // leaves every other test in this file green.
  //
  // The fixture is repaired here. The DEFECT is deliberately NOT fixed in this PR: it moves reported
  // bedtimes by a minute, and the detection holdout running to ~2026-09-09 is scoring exactly those
  // times against ground truth. So the current behaviour is pinned instead, loudly, and the test that
  // WILL fail when #260 lands is written out below ready to swap in.
  const onsetForPutDownAt = (seconds) => {
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
    db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
    // The same night as the early-bedtime test above: quiet from 18:20, one stir at 02:00. The room is
    // already still when the put-down lands, so onset IS the put-down minute — which makes the minute
    // index the transition resolves to directly observable in the reported time.
    laySamples(at(18, 20), at(7, 0, 1), [[at(2, 0, 1), at(2, 8, 1)]], STILL_OCCUPIED);
    insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(at(18, 38, 0, seconds)));
    return hhmm(computeNight(CHILD, DATE).onset_at);
  };

  test('the fixture can now carry a real second — without this the rest of the block is untestable', () => {
    // Asserted rather than assumed: if sqlTime ever goes back to zeroing seconds, this fails FIRST and
    // says why, instead of the tests below quietly passing for the wrong reason.
    assert.equal(sqlTime(at(18, 38, 0, 31)), '2026-07-01 08:38:31', 'sqlTime is discarding the seconds again');
    assert.equal(sqlTime(at(18, 38)), '2026-07-01 08:38:00', 'the default is still a whole minute');
  });

  test('a put-down at :29 and one at :31 are in the SAME minute', () => {
    // The control for the pin below. Both timestamps are 18:38 by every reading a person would make;
    // if these ever stop being the same wall-clock minute the pin is meaningless.
    assert.equal(sqlTime(at(18, 38, 0, 29)).slice(0, 16), sqlTime(at(18, 38, 0, 31)).slice(0, 16));
  });

  test('★ FIXED (#260): the second half of a minute no longer reports a minute late', () => {
    // txIdx floors, not rounds — a put-down at :31 lands in the same minute as one at :29, matching
    // what a person reading a clock would call it. Regression: before the fix, onsetForPutDownAt(31)
    // reported '18:39' (18:38:31 rounded UP to the next minute) while onsetForPutDownAt(29) correctly
    // reported '18:38' — this failed until `Math.round` became `Math.floor` in txIdx.
    //
    // ⚠️ THE ABSOLUTE VALUE, NOT JUST SYMMETRY. An adversarial review caught that an earlier version of
    // this test asserted only `onsetForPutDownAt(31) === onsetForPutDownAt(29)` — which a `Math.ceil`
    // mutation also satisfies (both push to '18:39', equally wrong). Symmetry alone proves the two
    // inputs are treated consistently, not that either is CORRECT; only a real clock reading does that.
    assert.equal(onsetForPutDownAt(29), '18:38', 'the control: this half of the minute already read correctly');
    assert.equal(
      onsetForPutDownAt(31), '18:38',
      'the reported bedtime must not depend on which half of the minute the put-down fell in'
    );
  });
});

describe('corroborated midnight episodes: pairing and evidence boundaries', () => {
  // Synthetic evidence, in seconds from a fixed origin; this is not a production replay.
  function detect(events, { quiet = new Array(200).fill(false), occupied = [20, 21, 22],
    onset = 0, end = 30 } = {}) {
    const origin = at(3, 0, 1).getTime();
    const ms = (value) => utcMs(value);
    const idx = (value) => Math.floor((ms(value) - origin) / 60000);
    const transitions = events.map(([type, seconds, id], i) => ({
      type, id: id ?? i + 1, created_at: sqlTime(new Date(origin + seconds * 1000)),
    }));
    const before = structuredClone(transitions);
    const witness = (from) => occupied.filter((i) =>
      i >= Math.max(0, from) && i < Math.min(from + 150, quiet.length)).length >= 3;
    const result = detectMidnightEpisodes(transitions, quiet, witness, idx, ms, onset, end);
    assert.deepEqual(transitions, before, 'sorting must not mutate the input');
    return result;
  }
  const out = 'out_of_bed', into = 'into_bed';

  test('both endpoints may move; only strictly interior buckets must be quiet', () => {
    const quiet = new Array(200).fill(false);
    quiet[0] = true;
    quiet[8] = true;
    assert.deepEqual(detect([[out, 10], [into, 500]], { quiet }), [{ start: 0, end: 8 }]);
    for (const state of [true, null, undefined]) {
      const broken = quiet.slice();
      broken[4] = state;
      assert.deepEqual(detect([[out, 10], [into, 500]], { quiet: broken }), []);
    }
  });

  test('elapsed-time limits and the nonempty interior are independent', () => {
    assert.deepEqual(detect([[out, 59], [into, 119]]), []); // exactly 60 seconds
    assert.deepEqual(detect([[out, 59], [into, 120]]), [{ start: 0, end: 2 }]); // 61s
    assert.deepEqual(detect([[out, 10], [into, 75]]), []); // 65s, adjacent buckets
    assert.deepEqual(detect([[out, 10], [into, 1210]]), [{ start: 0, end: 20 }]);
    assert.deepEqual(detect([[out, 10], [into, 1211]]), []);
  });

  test('requires observed return occupancy and bounds both ends to the sleep span', () => {
    const pair = [[out, 10], [into, 500]];
    assert.deepEqual(detect(pair, { occupied: [] }), []);
    assert.deepEqual(detect(pair, { occupied: [8, 9] }), []);
    assert.deepEqual(detect(pair, { occupied: [8, 9, 10] }), [{ start: 0, end: 8 }]);
    assert.deepEqual(detect(pair, { onset: 1 }), []);
    assert.deepEqual(detect(pair, { end: 8 }), []);
    assert.deepEqual(detect(pair, { end: 9 }), [{ start: 0, end: 8 }]);
    assert.deepEqual(detect([[out, 1800], [into, 1920]]), []);
    assert.deepEqual(detect([[out, 10]]), []);
  });

  test('sorts by timestamp then ascending id and uses the literal next transition', () => {
    assert.deepEqual(detect([[into, 500, 3], [out, 10, 2], [out, 10, 1]]),
      [{ start: 0, end: 8 }]);
    assert.deepEqual(detect([[out, 0], [into, 35], [out, 50], [into, 480]]), []);
    assert.deepEqual(detect([[out, 0], [into, 120], [into, 600]], {
      occupied: [151, 152, 153],
    }), [], 'failed immediate return must not be skipped in search of a later one');
  });

  test('backward settling guard includes exactly 60 seconds and identical timestamps', () => {
    assert.deepEqual(detect([[into, 0], [out, 60], [into, 540]]), []);
    assert.deepEqual(detect([[into, 0], [out, 61], [into, 540]]),
      [{ start: 1, end: 9 }]);
    assert.deepEqual(detect([[out, 0, 1], [out, 0, 2], [into, 0, 3], [into, 480, 4]]), []);
    assert.deepEqual(detect([[into, 0], [out, 30], [into, 480]], {
      occupied: [150, 151, 152],
    }), [{ start: 0, end: 8 }], 'an uncorroborated prior entry must not suppress the exit');
  });

  test('known limit: two 90-second adult visits manufacture a six-minute episode', () => {
    // The child can remain in bed throughout; this mechanism cannot identify the adult.
    assert.deepEqual(detect([[into, 0], [out, 90], [into, 390], [out, 480]]),
      [{ start: 1, end: 6 }]);
  });

  test('known limit: unrelated later motion can corroborate a false return', () => {
    assert.deepEqual(detect([[out, 0], [into, 120]], { occupied: [100, 101, 102] }),
      [{ start: 0, end: 2 }]);
    // A real return at minute 10 lends its witness to the spurious minute-2 entry.
    assert.deepEqual(detect([[out, 0], [into, 120], [out, 150], [into, 600]], {
      occupied: [10, 11, 12],
    }), [{ start: 0, end: 2 }]);
  });

  test('known limits: a stray prior entry suppresses a real exit; a 70s tail escapes', () => {
    assert.deepEqual(detect([[into, 0], [out, 30], [into, 510]]), []);
    assert.deepEqual(detect([[out, 0], [into, 20], [out, 90], [into, 480]]),
      [{ start: 1, end: 8 }]);
  });

  test('known limit: a repeated exit can shorten an episode or remove it entirely', () => {
    assert.deepEqual(detect([[out, 0], [out, 240], [into, 480]]),
      [{ start: 4, end: 8 }]);
    assert.deepEqual(detect([[out, 0], [out, 240], [into, 270]]), []);
  });
});

describe('midnight episode integration', () => {
  function addPair(exit, entry) {
    insertTransition.run(CAM, 'out_of_bed', 0.5, sqlTime(exit));
    insertTransition.run(CAM, 'into_bed', 0.5, sqlTime(entry));
  }
  function invariantTimes(before, after) {
    for (const key of ['status', 'onset_at', 'wake_at', 'onset_at_algo', 'wake_at_algo',
      'onset_at_shadow', 'wake_at_shadow']) assert.equal(after[key], before[key], key);
  }
  function layNight(wake, extra = []) {
    laySamples(at(19, 30), wake, [
      [at(19, 30), at(19, 40)],
      ...extra,
      [new Date(wake.getTime() - 60000), wake],
    ], STILL_OCCUPIED);
    laySamples(wake, at(10, 0, 1));
    insertTransition.run(CAM, 'out_of_bed', 0.5, sqlTime(wake));
  }

  for (const exitMoves of [false, true]) {
    test(`sparse 20:41:30/20:43:57 episode, synthetic exit motion=${exitMoves}`, (t) => {
      // These timestamps reproduce the motivating shape, not an unqueried production peak.
      // Unlike the existing five-active-minute fixture, neither variant qualifies as a wake alone.
      t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });
      layNight(at(5, 49, 1), [
        ...(exitMoves ? [[at(20, 41), at(20, 42)]] : []),
        [at(20, 44), at(20, 46)],
      ]);
      const before = computeNight(CHILD, DATE, { includeTimeline: true });
      assert.equal(before.status, 'ok');
      assert.equal(before.asleep_minutes, 609);
      assert.equal(before.longest_stretch_minutes, 609);
      assert.equal(before.wake_count, 0);
      addPair(at(20, 41, 0, 30), at(20, 43, 0, 57));
      insertTransition.run(CAM, 'out_of_bed', 0.5, sqlTime(at(20, 44, 0, 36)));
      const night = computeNight(CHILD, DATE, { includeTimeline: true });
      invariantTimes(before, night);
      assert.equal(night.asleep_minutes, 606);
      assert.equal(night.awake_minutes, 3);
      assert.equal(night.wake_count, 1);
      assert.equal(night.longest_stretch_minutes, 545);
      assert.deepEqual(night.wakes[0], {
        start_at: sqlTime(at(20, 41)), end_at: sqlTime(at(20, 44)), minutes: 3,
      });
      assert.equal(night.timeline.find((m) => m.t === sqlTime(at(20, 42))).inWake, true);
      assert.equal(computeNight(CHILD, DATE).wake_count, 1, 'summary and detail must agree');
    });
  }

  test('does not add episodes during an open night', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: at(23, 0).getTime() });
    layNight(at(5, 49, 1));
    const before = computeNight(CHILD, DATE);
    addPair(at(20, 41, 0, 30), at(20, 43, 0, 57));
    const night = computeNight(CHILD, DATE);
    assert.equal(night.in_progress, true);
    invariantTimes(before, night);
    assert.equal(night.awake_minutes, before.awake_minutes);
    assert.equal(night.wake_count, before.wake_count);
  });

  test('a new episode cannot promote an empty night to ok', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });
    laySamples(at(19, 30), at(10, 0, 1), [], STILL_OCCUPIED);
    addPair(at(23, 0), at(23, 8));
    assert.equal(computeNight(CHILD, DATE).status, 'empty');
  });

  test('post-window episodes survive the extended metrics pass', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });
    layNight(at(7, 40, 1));
    const before = computeNight(CHILD, DATE);
    addPair(at(7, 5, 1, 10), at(7, 13, 1, 20));
    const night = computeNight(CHILD, DATE, { includeTimeline: true });
    invariantTimes(before, night);
    assert.equal(hhmm(night.wake_at), '07:40');
    assert.equal(night.awake_minutes, 9);
    assert.equal(night.asleep_minutes, before.asleep_minutes - 9);
    assert.equal(night.wake_count, 1);
    assert.deepEqual(night.wakes[0], {
      start_at: sqlTime(at(7, 5, 1)), end_at: sqlTime(at(7, 14, 1)), minutes: 9,
    });
  });

  test('★★ a data gap surviving into the post-episode metrics pass is unknown, not silently absorbed (adversarial review finding)', (t) => {
    // The 3RD of accumulateMetrics' three call sites — after detectMidnightEpisodes has OR'd episode
    // minutes into inWake and bridgeWakeGaps has re-bridged it — was never exercised by a fixture with
    // a real gap in scope (issue #442). `metricsState` is correct here by construction (traced by
    // adversarial review), but nothing proved it: reverting metricsState back to `state` at this call
    // site left the whole suite green before this test existed.
    t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });
    layNight(at(7, 40, 1));
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ? AND bucket_start >= ? AND bucket_start < ?')
      .run(CAM, sqlTime(at(7, 20, 1)), sqlTime(at(7, 30, 1))); // a genuine 10-minute outage, post-window
    addPair(at(7, 5, 1, 10), at(7, 13, 1, 20));

    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(night.awake_minutes, 9, 'unaffected — matches the sibling test above with no outage');
    assert.equal(night.unknown_minutes, 10, 'the post-episode pass must still see the outage, not silently drop it');
    const span = Math.round((utcMs(night.wake_at) - utcMs(night.onset_at)) / 60000);
    assert.equal(night.asleep_minutes + night.awake_minutes + night.unknown_minutes, span, 'every minute accounted for exactly once');
  });

  test('last-minute return preserves the movement-only final wake', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });
    laySamples(at(19, 30), at(10, 0, 1), [[at(19, 30), at(19, 40)]], STILL_OCCUPIED);
    const before = computeNight(CHILD, DATE);
    addPair(at(6, 57, 1, 10), at(6, 59, 1, 20));
    const night = computeNight(CHILD, DATE, { includeTimeline: true });
    invariantTimes(before, night);
    assert.equal(night.wake_at_algo, null);
    assert.equal(night.wake_at, null);
    assert.deepEqual(night.wakes, [{
      start_at: sqlTime(at(6, 57, 1)), end_at: sqlTime(at(7, 0, 1)), minutes: 3,
    }]);
  });

  test('a last-minute episode merges with the morning row without moving departure', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });
    layNight(at(5, 49, 1));
    for (const m of [49, 50]) {
      db.prepare('UPDATE activity_samples SET motion_peak = ? WHERE camera_id = ? AND bucket_start = ?')
        .run(STILL_OCCUPIED, CAM, sqlTime(at(5, m, 1)));
    }
    const before = computeNight(CHILD, DATE);
    addPair(at(5, 46, 1, 10), at(5, 48, 1, 20));
    const night = computeNight(CHILD, DATE, { includeTimeline: true });
    invariantTimes(before, night);
    assert.equal(night.awake_minutes, 3);
    assert.equal(night.wake_count, 1);
    assert.deepEqual(night.wakes, [{
      start_at: sqlTime(at(5, 46, 1)), end_at: sqlTime(at(7, 0, 1)), minutes: 74,
    }]);
  });

  test('a sound-only interior sample is not observed bed quiet', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });
    layNight(at(5, 49, 1));
    addPair(at(20, 41, 0, 30), at(20, 43, 0, 57));
    db.prepare('UPDATE activity_samples SET motion_peak = NULL, sound_peak = 0 WHERE camera_id = ? AND bucket_start = ?')
      .run(CAM, sqlTime(at(20, 42)));
    const night = computeNight(CHILD, DATE);
    assert.equal(night.status, 'ok');
    assert.equal(night.wake_count, 0);
    assert.equal(night.awake_minutes, 0);
  });

  for (const twoRuns of [false, true]) {
    test(`episode union ${twoRuns ? 'merges two wakes' : 'extends one wake without changing count'}`, (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });
      layNight(at(5, 49, 1));
      // Sound-only activity keeps the bed-quiet interior genuinely distinct from wake evidence.
      for (const [from, to] of twoRuns ? [[2, 7], [11, 16]] : [[5, 10]]) {
        for (let m = from; m < to; m++) {
          db.prepare('UPDATE activity_samples SET sound_peak = 10 WHERE camera_id = ? AND bucket_start = ?')
            .run(CAM, sqlTime(at(23, m)));
        }
        cryAlert(at(23, Math.floor((from + to - 1) / 2)));
      }
      const before = computeNight(CHILD, DATE);
      assert.equal(before.wake_count, twoRuns ? 2 : 1);
      addPair(at(23, 0), at(23, 18));
      const night = computeNight(CHILD, DATE);
      invariantTimes(before, night);
      assert.equal(night.wake_count, 1);
      assert.equal(night.awake_minutes, 19);
      assert.equal(night.asleep_minutes, before.asleep_minutes - (19 - before.awake_minutes));
      assert.ok(night.longest_stretch_minutes <= before.longest_stretch_minutes);
    });
  }

  test('an episode bridges a short quiet gap to an adjacent activity wake, like markWakeRuns does', (t) => {
    // Adversarial review finding: detectMidnightEpisodes ORs its span directly into inWake and skips
    // straight to accumulateMetrics, which (unlike markWakeRuns) does no gap-bridging of its own — so
    // an episode 1-3 minutes from a separate qualifying activity run was counted as a SECOND wake
    // instead of extending the first, contradicting this file's own WAKE_GAP_MIN convention. Traced
    // through real computeNight before the fix: wake_count came back 2, not 1.
    t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });
    layNight(at(5, 49, 1));
    // A real, independent 5-minute activity wake, 2 quiet minutes after the episode's own span ends.
    for (let m = 6; m < 11; m++) {
      db.prepare('UPDATE activity_samples SET sound_peak = 10 WHERE camera_id = ? AND bucket_start = ?')
        .run(CAM, sqlTime(at(23, m)));
    }
    cryAlert(at(23, 8));
    const before = computeNight(CHILD, DATE);
    assert.equal(before.wake_count, 1, 'the activity run alone is already a qualifying wake');
    addPair(at(23, 0), at(23, 3)); // episode spans 23:00-23:03 inclusive; 23:04-23:05 stay quiet
    const night = computeNight(CHILD, DATE, { includeTimeline: true });
    invariantTimes(before, night);
    assert.equal(night.wake_count, 1, 'a 2-minute gap is within WAKE_GAP_MIN and must bridge, not split');
    assert.equal(night.awake_minutes, 11);
    assert.deepEqual(night.wakes[0], {
      start_at: sqlTime(at(23, 0)), end_at: sqlTime(at(23, 11)), minutes: 11,
    });
  });
});

// ============================================================================================================
// #509 — a completed night's wake must not depend on the morning clock.
//
// The shape (2026-10-05 and 2026-09-27, child B): the child's real exit leaves no out_of_bed, the room stays
// audible, the bed reads strictly quiet for a long stretch, and a LATER cluster of exits (a parent handling the
// bed) corroborates a gap once ITS own 20 quiet minutes have elapsed. Before the fix the stored wake was the
// movement-only wake until that moment and the cluster after it. The fixtures below lay that shape minute by
// minute (`layTrace`: the helper above cannot set sound or out-zone movement) and every dimension that does
// work is a parameter, so each hostile twin differs from its sibling in exactly ONE of them.
// ============================================================================================================
describe('★★★ #509: a later corroborated exit does not replace the wake behind a strictly quiet bed stretch', () => {
  const insertTrace = db.prepare(
    `INSERT INTO activity_samples (camera_id, bucket_start, motion_level, motion_peak, sound_level, sound_peak,
       motion_out_peak, motion_frames, sound_windows) VALUES (?, ?, ?, ?, 0, ?, ?, 1, 0)`
  );
  const plus = (d, n, s = 0) => new Date(d.getTime() + n * 60000 + s * 1000);
  const A0 = at(6, 25, 1); // A: the first minute of the final awake run (sound only, then a 4-minute stir)
  const S0 = at(6, 34, 1); // the strictly quiet bed stretch starts here
  const A_CLOCK = '06:25';
  const wipe = () => {
    db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM);
    db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM);
    db.prepare('DELETE FROM detection_events WHERE camera_id = ?').run(CAM);
  };

  // The morning, laid per minute. Returns where things landed so a test can state its expectation from the fixture.
  //   stretchMin  — length of the quiet-bed stretch (audible throughout: sound 10 dB over ambient)
  //   restlessMin — bed-ACTIVE minutes between the stretch and the exit cluster (trailing activity)
  //   blipAt      — offsets into the stretch that read as one isolated active bed minute (a bridging rule would skip them)
  //   nullAt      — offsets (from S0) whose row is NOT written at all (an unobserved minute)
  //   soundStopsAt — if set, sound and the run end here (a child quiet at the window end: no movement-only wake)
  //   strayTail   — a stray `into_bed` 30 s before the final exit, and a quietly OCCUPIED bed afterwards: the
  //                 settling-tail guard skips that exit, and with no other candidate hands it back as the
  //                 `settlingFallback`, the path whose gap start the veto must read (#598 + #509)
  //   dayBase     — days after DATE the evening starts (94 = 2026-10-03, the Melbourne DST night)
  //   morningShiftMs — added to every MORNING instant: -1 h on the DST night, because the morning after the
  //                 clocks go forward is UTC+11 while `at` assumes UTC+10
  function layMorning({ stretchMin = 42, restlessMin = 0, blipAt = [], nullAt = [], soundStopsAt = null,
    strayTail = false, dayBase = 0, morningShiftMs = 0 } = {}) {
    const a0 = new Date(A0.getTime() + dayBase * 86400000 + morningShiftMs);
    const s0 = new Date(S0.getTime() + dayBase * 86400000 + morningShiftMs);
    const stirAt = new Date(at(6, 30, 1).getTime() + dayBase * 86400000 + morningShiftMs);
    laySamples(at(19, 30, dayBase), a0, [[at(19, 30, dayBase), at(19, 40, dayBase)]], STILL_OCCUPIED);
    const stretchEnd = plus(s0, stretchMin);
    const restEnd = plus(stretchEnd, restlessMin);
    const clusterEnd = plus(restEnd, 10);
    for (let t = a0; t < plus(clusterEnd, 150); t = plus(t, 1)) {
      const k = Math.round((t - s0) / 60000); // offset from the stretch start (negative before it)
      if (nullAt.includes(k)) continue; // an unobserved minute: no row at all
      let motion = STILL_EMPTY, out = 0, sound = 10;
      if (t < s0) { if (t >= stirAt) motion = 0.15; } // 06:25-29 sound only, 06:30-33 the stir
      else if (t < stretchEnd) { if (blipAt.includes(k)) motion = 0.15; }
      else if (t < restEnd) motion = 0.15; // restless in the bed
      else if (t < clusterEnd) { motion = 1.0; out = 0.99; } // the parent-handled cluster
      else { sound = 0; if (strayTail) motion = STILL_OCCUPIED; } // quiet and silent afterwards
      if (soundStopsAt && t >= soundStopsAt) sound = 0;
      insertTrace.run(CAM, sqlTime(t), motion, motion, sound, out);
      // These older departure fixtures need their sound-based A wake to remain a wake under #1159.
      // A cry label every five minutes witnesses the whole audible run without altering bed motion.
      if (sound > 0 && Math.round((t - a0) / 60000) % 5 === 2) cryAlert(t);
    }
    const tOut = plus(clusterEnd, -1, 23); // the final exit, 37 s before the gap it corroborates opens
    insertTransition.run(CAM, 'out_of_bed', 0.05, sqlTime(plus(restEnd, 0, 10)));
    insertTransition.run(CAM, 'out_of_bed', 0.05, sqlTime(plus(restEnd, 2, 20)));
    insertTransition.run(CAM, 'into_bed', 0.05, sqlTime(plus(restEnd, 5, 5)));
    insertTransition.run(CAM, 'into_bed', 0.05, sqlTime(plus(restEnd, 8, 10)));
    if (strayTail) insertTransition.run(CAM, 'into_bed', 0.05, sqlTime(plus(tOut, 0, -30)));
    insertTransition.run(CAM, 'out_of_bed', 0.05, sqlTime(tOut));
    return { clusterEnd, tClock: hhmm(sqlTime(tOut)), tOut };
  }
  const clockAt = (t, mins) => plus(t, mins).getTime();

  test('#509 C1: case-2 shape keeps the movement-only wake at every clock, before AND after the old flip', (t) => {
    const { clusterEnd, tClock } = layMorning({ stretchMin: 42 });
    assert.notEqual(tClock, A_CLOCK, 'the fixture must hold two different answers or it proves nothing');
    // -5: the cluster is still in progress; +19..+40 straddle the old code's flip (20 quiet minutes after the
    // last exit, rounded); +90 and +150 are long after. Old code: the cluster's exit from about +20 onwards.
    for (const mins of [-5, 0, 10, 19, 21, 25, 40, 90, 150]) {
      t.mock.timers.enable({ apis: ['Date'], now: clockAt(clusterEnd, mins) });
      const night = computeNight(CHILD, DATE);
      assert.equal(night.status, 'ok');
      assert.equal(hhmm(night.wake_at), A_CLOCK, `clock ${mins} min after the cluster: the wake must not move`);
      t.mock.timers.reset();
    }
  });

  test('#509 C8: what falls back with the wake, and what does not', (t) => {
    const { clusterEnd, tClock } = layMorning({ stretchMin: 42 });
    t.mock.timers.enable({ apis: ['Date'], now: clockAt(clusterEnd, 40) });
    const night = computeNight(CHILD, DATE, { includeTimeline: true });
    assert.equal(hhmm(night.wake_at), A_CLOCK);
    assert.equal(hhmm(night.wake_at_algo), A_CLOCK);
    assert.equal(hhmm(night.wake_at_shadow), tClock, 'the shadow keeps the RAW exit: "recorded whether or not adopted"');
    assert.equal(night.transitions.filter((x) => x.type === 'out_of_bed').length, 0, 'no discarded exit is drawn as the adopted one');
    // The metrics span ends at the wake: nothing after A is counted as sleep or as awake.
    assert.equal(night.asleep_minutes + night.awake_minutes + night.unknown_minutes, (utcMs(night.wake_at) - utcMs(night.onset_at)) / 60000);
  });

  test('#509 C9: the stretch must be 20 minutes: 19 keeps the exit, 20 discards it', (t) => {
    for (const [stretchMin, expectA] of [[19, false], [20, true]]) {
      wipe();
      const { clusterEnd, tClock } = layMorning({ stretchMin });
      t.mock.timers.enable({ apis: ['Date'], now: clockAt(clusterEnd, 40) });
      const got = hhmm(computeNight(CHILD, DATE).wake_at);
      assert.equal(got, expectA ? A_CLOCK : tClock, `stretch of ${stretchMin} minutes`);
      t.mock.timers.reset();
    }
  });

  test('#509 C4: ONE isolated active minute inside the stretch breaks it (no bridging): the exit stays', (t) => {
    // 21 minutes with a blip at offset 10 = 10 + 10 strictly quiet. The scan itself would bridge the blip; this
    // rule must not (2026-10-03 child A on prod needed four bridged minutes to reach 20).
    const { clusterEnd, tClock } = layMorning({ stretchMin: 21, blipAt: [10] });
    t.mock.timers.enable({ apis: ['Date'], now: clockAt(clusterEnd, 40) });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), tClock);
  });

  test('#509 C9c: the trailing activity bound (20 minutes) is exact, and it counts the cluster too', (t) => {
    // restlessMin 10 + the 10 cluster minutes = 20 not-quiet minutes between stretch and gap: discarded.
    // restlessMin 11 = 21: a mid-night-lull shape, the exit stays.
    for (const [restlessMin, expectA] of [[10, true], [11, false]]) {
      wipe();
      const { clusterEnd, tClock } = layMorning({ stretchMin: 30, restlessMin });
      t.mock.timers.enable({ apis: ['Date'], now: clockAt(clusterEnd, 40) });
      assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), expectA ? A_CLOCK : tClock, `restless ${restlessMin} min`);
      t.mock.timers.reset();
    }
  });

  test('#509 C14: an UNOBSERVED minute can only prevent the veto, never enable it', (t) => {
    // restlessMin 10 -> exactly 20 not-quiet minutes (discarded, see C9c). Remove the row of one restless
    // minute: a count that took only CONFIRMED-active minutes would drop to 19 and still discard; here the
    // twin is restlessMin 11 (21, kept) with one restless row removed (20 confirmed-active + 1 unobserved):
    // counting only confirmed minutes reads 20 and would discard it; unobserved counts as not-quiet, so it stays.
    const stretchMin = 30;
    const { clusterEnd, tClock } = layMorning({ stretchMin, restlessMin: 11, nullAt: [stretchMin + 3] });
    t.mock.timers.enable({ apis: ['Date'], now: clockAt(clusterEnd, 40) });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), tClock);
  });

  test('#509 C5: a child quiet at the window end has no movement-only wake, so the exit is kept', (t) => {
    // The activity stops at 06:50 (window end 07:00): no run reaches the end, A does not exist, and the
    // corroborated exit that comes later must still be reported ("knowing they got up beats still asleep").
    const { clusterEnd, tClock } = layMorning({ stretchMin: 60, soundStopsAt: at(6, 50, 1) }); // 60: the quiet bed runs 26 minutes past the window end, enough for the veto to fire if it wrongly ran
    t.mock.timers.enable({ apis: ['Date'], now: clockAt(clusterEnd, 40) });
    const night = computeNight(CHILD, DATE);
    assert.equal(night.wake_at_algo, null, 'precondition: the movement-only wake does not exist');
    assert.equal(hhmm(night.wake_at), tClock);
  });

  test('#509 C3: an exit EARLIER than the movement-only wake is untouched (the designed benefit)', (t) => {
    laySamples(at(19, 30), at(5, 25, 1), [[at(19, 30), at(19, 40)]], STILL_OCCUPIED);
    // a stir ending at 05:30, quiet and silent from 05:31, then the room wakes at 06:25 and stays active
    for (let m = at(5, 25, 1); m < at(5, 31, 1); m = plus(m, 1)) insertTrace.run(CAM, sqlTime(m), 0.15, 0.15, 0, 0);
    for (let m = at(5, 31, 1); m < at(6, 25, 1); m = plus(m, 1)) insertTrace.run(CAM, sqlTime(m), STILL_EMPTY, STILL_EMPTY, 0, 0);
    for (let m = at(6, 25, 1); m < at(8, 0, 1); m = plus(m, 1)) {
      insertTrace.run(CAM, sqlTime(m), STILL_EMPTY, STILL_EMPTY, 10, 0);
      if (Math.round((m - at(6, 25, 1)) / 60000) % 5 === 2) cryAlert(m);
    }
    insertTransition.run(CAM, 'out_of_bed', 0.05, sqlTime(at(5, 31, 1, 10)));
    t.mock.timers.enable({ apis: ['Date'], now: at(8, 0, 1).getTime() });
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.wake_at_algo), A_CLOCK, 'precondition: the exit is earlier than A');
    assert.equal(hhmm(night.wake_at), '05:31');
  });

  test('#509 C12: a night the bed barely moved is never turned into `empty` by the rule', (t) => {
    // The shape that would have flipped status: a night whose bed peak stays under EMPTY_BED_MAX_PEAK, a
    // sound-only final run from 06:00, a quiet bed, one exit at 06:50. Discarding the exit would leave 0
    // wakes and 0 awake minutes and the empty-bed gate would call it `empty`.
    const layNight = (settlePeak) => {
      wipe();
      laySamples(at(19, 30), at(6, 0, 1), [], STILL_OCCUPIED);
      for (let m = at(19, 30); m < at(19, 40); m = plus(m, 1)) {
        db.prepare('UPDATE activity_samples SET motion_level = ?, motion_peak = ? WHERE camera_id = ? AND bucket_start = ?').run(settlePeak, settlePeak, CAM, sqlTime(m));
      }
      for (let m = at(6, 0, 1); m < at(9, 0, 1); m = plus(m, 1)) {
        const stir = m.getTime() === at(6, 50, 1).getTime();
        insertTrace.run(CAM, sqlTime(m), stir ? 0.05 : STILL_EMPTY, stir ? 0.05 : STILL_EMPTY, m < at(7, 0, 1) ? 10 : 0, 0);
        if (m < at(7, 0, 1) && Math.round((m - at(6, 0, 1)) / 60000) % 5 === 2) cryAlert(m);
      }
      insertTransition.run(CAM, 'out_of_bed', 0.05, sqlTime(at(6, 50, 1, 20)));
    };
    t.mock.timers.enable({ apis: ['Date'], now: at(10, 0, 1).getTime() });
    layNight(0.05); // bed peak 0.05 < EMPTY_BED_MAX_PEAK (0.1)
    const kept = computeNight(CHILD, DATE);
    assert.equal(kept.status, 'ok', 'the rule must not create an `empty` night');
    assert.equal(hhmm(kept.wake_at), '06:50', 'and the exit stays');
    layNight(0.099); // just UNDER the threshold: still an empty-bed night, still kept (a threshold of 0.06 would call it `empty`)
    const justUnder = computeNight(CHILD, DATE);
    assert.equal(justUnder.status, 'ok', 'a bed peak of 0.099 is under EMPTY_BED_MAX_PEAK: the rule must not run');
    assert.equal(hhmm(justUnder.wake_at), '06:50');
    layNight(0.4); // the twin: the bed moved properly at bedtime, so the veto IS reachable
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:00', 'twin: with a real bed peak the same stream is discarded');
    layNight(0.1); // the boundary itself: a peak EXACTLY at EMPTY_BED_MAX_PEAK (0.1) counts as an occupied bed (>=)
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:00', 'a bed peak exactly at the threshold is occupied');
  });

  test('#509 C15: no clock flip: a bed-active minute AFTER the exit changes nothing', (t) => {
    // Trailing activity is counted only up to the adopted gap. A count to the end of the night would grow
    // with the clock and flip the veto between these clocks (found in plan review on exactly this night).
    laySamples(at(19, 30), at(6, 0, 1), [[at(19, 30), at(19, 40)]], STILL_OCCUPIED);
    for (let m = at(6, 0, 1); m < at(9, 0, 1); m = plus(m, 1)) {
      const k = Math.round((m - at(6, 0, 1)) / 60000);
      const bedActive = (k >= 20 && k < 40) || k === 75; // 06:20-06:39 restless, one parent minute at 07:15
      insertTrace.run(CAM, sqlTime(m), bedActive ? 0.05 : STILL_EMPTY, bedActive ? 0.05 : STILL_EMPTY, m < at(7, 0, 1) ? 10 : 0, 0);
    }
    insertTransition.run(CAM, 'out_of_bed', 0.05, sqlTime(at(6, 40, 1, 10)));
    const seen = [];
    for (const [h, m] of [[7, 10], [7, 30], [8, 30]]) {
      t.mock.timers.enable({ apis: ['Date'], now: at(h, m, 1).getTime() });
      seen.push(hhmm(computeNight(CHILD, DATE).wake_at));
      t.mock.timers.reset();
    }
    assert.equal(new Set(seen).size, 1, `the same wake at every clock, got ${seen.join(' ')}`);
  });

  test('#509 C10: the veto reads the REAL gap start when the adopted exit is the settling-tail fallback', (t) => {
    // A stray `into_bed` 30 s before the final exit and a quietly occupied bed afterwards: the settling-tail guard
    // skips that exit, there is no other candidate, and it is handed back as `settlingFallback` (verified by an
    // instrumented run in review). The veto must then measure to that fallback's REAL gap start, to the minute:
    // restless 10 + the 10-minute cluster = exactly 20 not-quiet minutes before the gap (discarded), restless 11
    // = 21 (kept). A gap start one minute early or late, or 0, flips one of the two (mutants M-509-17 and the
    // review's i-1 / i+20 / exit-minute variants).
    for (const [restlessMin, expectA] of [[10, true], [11, false]]) {
      wipe();
      const { clusterEnd, tClock } = layMorning({ stretchMin: 30, restlessMin, strayTail: true });
      t.mock.timers.enable({ apis: ['Date'], now: clockAt(clusterEnd, 40) });
      const night = computeNight(CHILD, DATE);
      assert.equal(hhmm(night.wake_at_shadow), tClock, 'precondition: the final exit was adopted (here via the fallback)');
      assert.equal(hhmm(night.wake_at), expectA ? A_CLOCK : tClock, `fallback exit, restless ${restlessMin} min`);
      t.mock.timers.reset();
    }
  });

  // An in-window exit: a sound-only run from 06:00 (A), 10 restless bed minutes at 06:20-06:29, one exit at
  // 06:29:50 whose gap opens at 06:30, silence and a quiet bed after. `blipAt`: one isolated bed minute (offset
  // from 06:00); `lateActivity`: 22 bed-active minutes at 07:10-07:31 and a second exit at 07:31:50.
  //   outZone: movement OUTSIDE the bed zone during the 10 restless minutes (a parent at the bed), for the visit type
  //   restlessFrom: offset (minutes after 06:00) at which the restless bed minutes start; 20 = a strictly quiet
  //                 stretch of exactly 20 from A, 19 = one minute short (the bed was ALSO quiet before A)
  function layInWindow({ blipAt = null, lateActivity = false, outZone = false, restlessFrom = 20 } = {}) {
    laySamples(at(19, 30), at(6, 0, 1), [[at(19, 30), at(19, 40)]], STILL_OCCUPIED);
    for (let m = at(6, 0, 1); m < at(9, 0, 1); m = plus(m, 1)) {
      const k = Math.round((m - at(6, 0, 1)) / 60000);
      const bed = ((k >= restlessFrom && k < 30) || k === blipAt || (lateActivity && k >= 70 && k < 92)) ? 0.15 : STILL_EMPTY;
      insertTrace.run(CAM, sqlTime(m), bed, bed, k < 60 ? 10 : 0, outZone && k >= 20 && k < 30 ? 0.99 : 0);
      if (k < 60 && k % 5 === 2) cryAlert(m);
    }
    insertTransition.run(CAM, 'out_of_bed', 0.05, sqlTime(at(6, 29, 1, 50)));
    if (lateActivity) insertTransition.run(CAM, 'out_of_bed', 0.05, sqlTime(at(7, 31, 1, 50)));
  }

  test('#509 C9b: an exit INSIDE the window is set aside too, and one blip in the stretch keeps it', (t) => {
    layInWindow();
    t.mock.timers.enable({ apis: ['Date'], now: at(8, 0, 1).getTime() });
    const night = computeNight(CHILD, DATE);
    assert.equal(hhmm(night.wake_at_shadow), '06:29', 'precondition: an exit inside the window was adopted');
    assert.equal(hhmm(night.wake_at), '06:00');
    t.mock.timers.reset();
    wipe();
    layInWindow({ blipAt: 10 }); // 06:00-06:09 + 06:11-06:19: no strictly quiet stretch of 20
    t.mock.timers.enable({ apis: ['Date'], now: at(8, 0, 1).getTime() });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:29', 'twin: the stretch is broken, the exit stands');
    t.mock.timers.reset();
    wipe();
    // The stretch counts from A, not from where the bed went quiet: the bed was already quiet before 06:00, so a
    // lower bound of A - 1 would make this 19-minute stretch 20 and discard the exit (found in review).
    layInWindow({ restlessFrom: 19 });
    t.mock.timers.enable({ apis: ['Date'], now: at(8, 0, 1).getTime() });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:29', 'quiet before A does not count towards the stretch');
  });

  test('#509 C8b: the child-out interval opens at the wake, not at the discarded exit', (t) => {
    // The activity outside the bed (06:20-06:29) sits BEFORE the raw exit (06:29:50) but AFTER the wake (06:00).
    // Opening the interval at the raw exit would read it as someone else in the room ('room'); at the wake it is
    // the child out of the bed. Needs an in-window cluster: `visits` only covers the window (a cluster after the
    // window end, as in C1/C8, is not drawn at all).
    layInWindow({ outZone: true });
    t.mock.timers.enable({ apis: ['Date'], now: at(8, 0, 1).getTime() });
    const night = computeNight(CHILD, DATE, { includeTimeline: true });
    assert.equal(hhmm(night.wake_at), '06:00', 'precondition: the exit was set aside');
    assert.deepEqual(night.visits.map((v) => v.type), ['child_out']);
  });

  test('#509 known limit: the scan can still SWITCH gaps as the morning goes on (inherited, not fixed here)', (t) => {
    // The veto judges ONE selected gap. The scan drops the 06:30 gap once more than 20 bed-active minutes follow
    // it (07:10-07:31, a count that grows with the clock) and selects the 07:32 one when it has had 20 quiet
    // minutes, so the wake moves from A to that exit between these clocks. Before #509 the same night read
    // 06:29 (the first gap) and then the same later exit: the veto does not cause this and does not fix it.
    layInWindow({ lateActivity: true });
    t.mock.timers.enable({ apis: ['Date'], now: at(7, 0, 1, 30).getTime() });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '06:00', 'first gap judged: set aside');
    t.mock.timers.reset();
    t.mock.timers.enable({ apis: ['Date'], now: at(8, 30, 1).getTime() });
    assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), '07:31', 'second gap: the strictly quiet stretches are followed by 22+ active minutes, so it stands');
  });

  test('#509 C13a: the Melbourne DST night (a 10.5-hour window) behaves like the ordinary one', (t) => {
    // 2026-10-03: the clocks go forward at 02:00, so the morning is UTC+11 while `at` assumes UTC+10; every
    // morning instant is one hour earlier in UTC than the July fixture. Nothing in the rule may read a clock.
    const { clusterEnd, tClock } = layMorning({ stretchMin: 42, dayBase: 94, morningShiftMs: -3600000 });
    assert.notEqual(tClock, A_CLOCK);
    for (const mins of [-5, 10, 25, 40, 150]) {
      t.mock.timers.enable({ apis: ['Date'], now: clockAt(clusterEnd, mins) });
      const night = computeNight(CHILD, '2026-10-03');
      assert.equal(night.status, 'ok');
      assert.equal(hhmm(night.wake_at), A_CLOCK, `DST night, clock ${mins} min after the cluster`);
      t.mock.timers.reset();
    }
  });

  test('#509 C13b: a short window keeps the movement-only wake too, also when the quiet stretch lies wholly AFTER it', (t) => {
    // 06:50: the stretch (06:34-07:16) straddles the window end. 06:32: it lies wholly after it, which is the real
    // 2026-10-05 shape on production (stretch 07:00-07:41, window end 07:00) and what a window-bounded rule misses.
    try {
      for (const windowEnd of ['06:50', '06:32']) {
        wipe();
        db.prepare('UPDATE children SET sleep_window_end = ? WHERE id = ?').run(windowEnd, CHILD);
        const { clusterEnd, tClock } = layMorning({ stretchMin: 42 });
        assert.notEqual(tClock, A_CLOCK);
        for (const mins of [10, 40, 150]) {
          t.mock.timers.enable({ apis: ['Date'], now: clockAt(clusterEnd, mins) });
          assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), A_CLOCK, `window end ${windowEnd}, clock ${mins} min after the cluster`);
          t.mock.timers.reset();
        }
      }
    } finally {
      db.prepare("UPDATE children SET sleep_window_end = '07:00' WHERE id = ?").run(CHILD);
    }
  });

  test('#509 C13c: a second enabled camera on the child does not move the answer (only the main camera scores)', (t) => {
    const CAM2 = 'test-cam-2';
    db.prepare(`INSERT INTO cameras (id, name, rtsp_url, child_id, mediamtx_path, sort_order)
                VALUES (?, 'Second Cam', 'rtsp://example/second', ?, 'testcam2', 99)`).run(CAM2, CHILD);
    try {
      const { clusterEnd } = layMorning({ stretchMin: 42 });
      // Hostile: the second camera sees the bed moving every minute of the morning, so a rule that read it
      // (or OR-ed the cameras) would find no strictly quiet stretch and keep the later exit.
      for (let m = A0; m < plus(clusterEnd, 150); m = plus(m, 1)) {
        insertTrace.run(CAM2, sqlTime(m), 0.4, 0.4, 10, 0);
      }
      insertTransition.run(CAM2, 'out_of_bed', 0.05, sqlTime(plus(clusterEnd, 30)));
      t.mock.timers.enable({ apis: ['Date'], now: clockAt(clusterEnd, 40) });
      assert.equal(hhmm(computeNight(CHILD, DATE).wake_at), A_CLOCK);
    } finally {
      t.mock.timers.reset();
      db.prepare('DELETE FROM activity_samples WHERE camera_id = ?').run(CAM2);
      db.prepare('DELETE FROM bed_transitions WHERE camera_id = ?').run(CAM2);
      db.prepare('DELETE FROM cameras WHERE id = ?').run(CAM2);
    }
  });

  // ==========================================================================================================
  // #618 (a sibling of its §2): when the veto discards the later exit and the quiet stretch it found is the gap of
  // an exit the settling-tail guard had set aside, THAT exit is the wake, not the movement-only one.
  //
  // The shape is the night of 2026-10-30 (staging, one child), laid per minute from what the snapshot read on
  // 2026-10-31 held (times, levels and witness positions only). A (the movement-only wake) is 06:13: from then the
  // room is audible. The child moves in the bed 06:22-06:29, an `into_bed` is logged at 06:29:05 and the real exit at
  // 06:29:56, 51 s later: the child had LEFT. The bed then reads empty apart from faint noise on ten minutes (06:32,
  // 06:35, 06:48, 06:51, 06:58, 07:04, 07:05, 07:19, 08:15, 08:16), which the settling-tail guard counts as a still
  // sleeper: the sixth is 07:04 (5 at the 07:01 run, 7 at 07:08), so the 06:29:56 exit is set aside as the tail of a
  // return. One active
  // bed minute at 06:57 and an `out_of_bed` at 06:57:12 (the child back in the room, after the wake), then quiet;
  // that exit's gap (06:58) has its 20 quiet minutes from 07:18. Before #618 the wake read 06:29 until then (the
  // scan's fallback) and 06:13 after (the veto discarded 06:57 and fell back to A). The owner saw 06:29.
  //
  // Each twin differs from that night in ONE parameter:
  //   shiftMin    — every MORNING instant moves by this many minutes (the #700 test needs the exit far from 07:00)
  //   soundFrom   — offset in minutes from 06:00 where the final awake run starts: A (13 = 06:13)
  //   activeFrom  — offset where the child's movement in the bed before the exit starts (22 = 06:22)
  //   stray       — the `into_bed` 51 s before the exit (false: nothing for the settling-tail guard to skip)
  //   skippedExit — the 06:29:56 exit itself
  //   witness     — 'noisier' (the default, below), 'measured' (the ten noisy minutes), or 'sleeper' (a child still in
  //                 the bed: a still sleeper's micro-motion on every minute of 06:30-06:56)
  //
  // ⚠️ Since #914 the measured night no longer reaches the hand-back. Only four of its noisy minutes (06:32, 06:35, 06:48,
  // 06:51) come before the 06:57:12 exit, and the witness now stops there, so the 06:29:56 exit is not set aside at all
  // and the scan takes it (#914 H0 pins that). These tests are about the hand-back, so by default the empty bed is
  // noisier than that night's by two minutes BEFORE the later exit (06:40 and 06:44): six before it, the sixth at 06:51,
  // and the exit is set aside at every clock from 07:01. That is the shape #914 does not fix (an empty bed noisy enough
  // before the next departure), and the one the hand-back still covers. Every expectation below is the one these tests
  // had with the measured witness before #914.
  //   blipAt      — offsets that read one isolated ACTIVE bed minute
  //   returnAt    — [minute offset, second] of an `into_bed` AFTER the exit (a return the reversal guard believes)
  //   eveningTail — the 2026-09-09 evening cluster (out, back in, out again 40 s later) over a still sleeper
  //   outZone     — [from, to) offsets with movement OUTSIDE the bed zone (somebody in the room)
  describe('★★★ #618: the veto hands back the exit the settling-tail guard set aside in its stretch', () => {
    const MEASURED_WITNESS = [32, 35, 48, 51, 58, 64, 65, 79, 135, 136];
    const NOISIER_WITNESS = [...MEASURED_WITNESS, 40, 44];
    //   strayAt / exitAt — [minute offset, second] of that `into_bed` and that exit (default 06:29:05 and 06:29:56)
    //   extraExits  — more `out_of_bed` markers, [minute offset, second] each
    //   preActive   — [from, to) offsets before 06:30 that are bed-ACTIVE, in place of [activeFrom, 30)
    function layHandBack({ shiftMin = 0, soundFrom = 13, activeFrom = 22, stray = true, skippedExit = true,
      witness = 'noisier', blipAt = [], returnAt = null, eveningTail = false, outZone = [],
      strayAt = [29, 5], exitAt = [29, 56], extraExits = [], preActive = null } = {}) {
      const m0 = plus(at(6, 0, 1), shiftMin); // 06:00 of the (shifted) morning
      const om = (k, s = 0) => plus(m0, k, s);
      const moving = preActive ?? [[activeFrom, 30]];
      laySamples(at(19, 30), om(-30), [[at(19, 30), at(19, 40)], ...(eveningTail ? [[at(20, 41), at(20, 45)]] : [])], STILL_OCCUPIED);
      for (let k = -30; om(k) < at(10, 30, 1); k++) {
        let motion;
        if (k < 30) motion = moving.some(([a, b]) => k >= a && k < b) ? 0.15 : STILL_OCCUPIED; // in the bed and still, then moving, then out
        else if (k === 57 || blipAt.includes(k)) motion = 0.15;
        else if (witness === 'sleeper' ? k < 57 : (witness === 'measured' ? MEASURED_WITNESS : NOISIER_WITNESS).includes(k)) motion = STILL_OCCUPIED;
        else motion = STILL_EMPTY;
        const out = outZone.some(([a, b]) => k >= a && k < b) ? 0.99 : 0;
        // The room stays audible to 07:30 whatever the shift, so the final awake run always reaches the 07:00 window
        // end and A exists (without it the veto never runs: #509 C5).
        const sound = k >= soundFrom && om(k) < at(7, 30, 1) ? 10 : 0;
        insertTrace.run(CAM, sqlTime(om(k)), motion, motion, sound, out);
        if (sound > 0 && (k - soundFrom) % 5 === 2) cryAlert(om(k));
      }
      if (eveningTail) {
        insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(20, 41, 0, 30)));
        insertTransition.run(CAM, 'into_bed', 0.05, sqlTime(at(20, 44, 0, 20)));
        insertTransition.run(CAM, 'out_of_bed', 0.04, sqlTime(at(20, 45))); // 40 s after the return, on its gap's first minute (dt 0)
      }
      if (stray) insertTransition.run(CAM, 'into_bed', 0.05, sqlTime(om(...strayAt)));
      if (skippedExit) insertTransition.run(CAM, 'out_of_bed', 0.05, sqlTime(om(...exitAt)));
      for (const e of extraExits) insertTransition.run(CAM, 'out_of_bed', 0.05, sqlTime(om(...e)));
      if (returnAt) insertTransition.run(CAM, 'into_bed', 0.05, sqlTime(om(returnAt[0], returnAt[1])));
      insertTransition.run(CAM, 'out_of_bed', 0.05, sqlTime(om(57, 12)));
      return { exitAt: sqlTime(om(...exitAt)), clock: (h, m) => plus(at(h, m, 1), shiftMin).getTime() };
    }
    const nightAt = (t, clockMs, opts) => {
      t.mock.timers.enable({ apis: ['Date'], now: clockMs });
      try { return computeNight(CHILD, DATE, opts); } finally { t.mock.timers.reset(); }
    };
    // The clocks of the nightly job's re-runs that morning (07:08, 07:38, 08:08) plus the boundary (07:17 / 07:18,
    // where 06:58's gap gets its 20 quiet minutes), the end of the evidence (10:00) and long after it (12:00).
    const EARLY = [[7, 1], [7, 8], [7, 17]];
    const LATE = [[7, 18], [7, 38], [8, 8], [9, 0], [10, 0], [12, 0]];

    test('#914 H0: on the measured night itself the exit is no longer set aside, so the scan takes it at every clock', (t) => {
      // The real 2026-10-30 stream (the measured witness). Fails before #914 at every LATE clock: the witness counted the
      // empty bed's noise after the 06:57:12 departure, the scan adopted 06:57 (the shadow) and only #618's hand-back
      // brought the wake back to 06:29. Now the scan itself takes 06:29:56, the veto has nothing later to discard, and the
      // hand-back is never asked.
      const { clock, exitAt } = layHandBack({ witness: 'measured' });
      for (const [h, m] of [...EARLY, ...LATE]) {
        const night = nightAt(t, clock(h, m), { includeTimeline: true });
        assert.equal(hhmm(night.wake_at), '06:29', `clock ${h}:${m}`);
        assert.equal(hhmm(night.wake_at_shadow), '06:29', `clock ${h}:${m}: the scan took the real exit itself`);
        assert.deepEqual(night.transitions.filter((x) => x.type === 'out_of_bed').map((x) => x.at), [exitAt], `clock ${h}:${m}: the marker`);
      }
    });

    test('#618 H1: the 2026-10-30 shape reads the skipped exit at every clock, before AND after the later exit qualifies', (t) => {
      // Fails without #618 at every LATE clock (06:13, the movement-only wake). The EARLY clocks are the guard's own
      // fallback, unchanged (the exit is set aside and nothing later qualifies yet, so it is handed back; with the
      // measured witness before #914, 07:01 had only 5 quiet minutes and simply took the exit).
      const { clock } = layHandBack();
      for (const [h, m] of [...EARLY, ...LATE]) {
        const night = nightAt(t, clock(h, m));
        assert.equal(night.status, 'ok');
        assert.equal(hhmm(night.wake_at), '06:29', `clock ${h}:${m}: the wake must not move`);
      }
      const late = nightAt(t, clock(7, 38));
      assert.equal(hhmm(late.wake_at_algo), '06:13', 'precondition: A is 06:13');
      assert.equal(hhmm(late.wake_at_shadow), '06:57', 'precondition: the scan adopted the later exit (and the veto discarded it)');
    });

    test('#618 H2: the wake, the metrics span, the marker and the child-out interval all move to the handed-back exit', (t) => {
      // Somebody outside the bed zone at 06:15-06:18 (BEFORE the exit: the child is still in the bed, so 'room') and
      // at 06:40-06:44 (after it: 'child_out'). Read the old way (the wake at A, 06:13) both would be 'child_out'.
      const { clock, exitAt } = layHandBack({ outZone: [[15, 19], [40, 45]] });
      const night = nightAt(t, clock(7, 38), { includeTimeline: true });
      assert.equal(hhmm(night.wake_at), '06:29');
      assert.equal(hhmm(night.wake_at_shadow), '06:57', 'the shadow keeps the raw exit the veto discarded');
      assert.deepEqual(night.transitions.filter((x) => x.type === 'out_of_bed').map((x) => x.at), [exitAt],
        'the marker is the handed-back exit, to the second');
      // The exit is at :56 s: its minute is 06:29 by txIdx (a floor), 06:30 by Math.round. The span ends at 06:29.
      assert.equal(night.asleep_minutes + night.awake_minutes + night.unknown_minutes, (utcMs(night.wake_at) - utcMs(night.onset_at)) / 60000,
        'the metrics span ends at the handed-back exit\'s own minute');
      assert.equal(night.awake_minutes, 16, 'awake 06:13-06:28: the final awake run up to the exit');
      assert.equal(night.wake_count, 1);
      assert.deepEqual(night.visits.map((v) => [hhmm(v.start_at), v.type]), [['06:15', 'room'], ['06:40', 'child_out']]);
    });

    test('#618 H3: an evening tail is never what comes back, even holding the smaller dt (the 2026-09-09 shape)', (t) => {
      // The evening cluster's tail sits exactly on its gap's first minute (dt 0), the morning exit 4 s from its gap: the
      // night-wide `settlingFallback` holds the EVENING one, and the scan's own fallback hands it back at 07:08 (an
      // existing limit, #598's KNOWN-ISSUES entry; unchanged here). Only a skip inside the veto's stretch comes back.
      const { clock } = layHandBack({ eveningTail: true });
      assert.equal(hhmm(nightAt(t, clock(7, 8)).wake_at), '20:45', 'precondition: the night-wide fallback is the evening tail');
      assert.equal(hhmm(nightAt(t, clock(7, 38)).wake_at), '06:29', 'the veto hands back the skip in ITS stretch, not the night-wide one');
      wipe();
      // The same evening, and no skipped exit in the morning: nothing inside the stretch, so the veto falls back to A
      // exactly as before #618. A rule that handed back any skip would report 20:45, an evening.
      const only = layHandBack({ eveningTail: true, stray: false, skippedExit: false });
      assert.equal(hhmm(nightAt(t, only.clock(7, 38)).wake_at), '06:13');
    });

    test('#618 H4: the lead test (#700) still refuses a far-early exit at the hand-back, and wake_unconfirmed is untouched', (t) => {
      // The whole morning one hour earlier: the skipped exit is 05:29:56, 91 minutes before the 07:00 window end; the
      // later exit (05:57:12) is 63. Fourteen earlier nights up 5-55 minutes before the window end: p75 40, threshold
      // 80, so 05:29 is far early and 05:57 is not.
      const insertNight = db.prepare(`INSERT INTO sleep_nights (child_id, night_date, window_start, window_end, status, wake_at)
                                      VALUES (?, ?, ?, ?, 'ok', ?)`);
      const leads = [5, 10, 15, 20, 20, 25, 30, 30, 35, 40, 40, 45, 50, 55];
      try {
        const { clock } = layHandBack({ shiftMin: -60 });
        const without = nightAt(t, clock(8, 38));
        assert.equal(hhmm(without.wake_at), '05:29', 'twin: with too little history the rule is off and the exit comes back');
        leads.forEach((lead, i) => {
          const d = -(i + 1);
          const end = at(7, 0, d + 1);
          insertNight.run(CHILD, new Date(Date.UTC(2026, 6, 1 + d)).toISOString().slice(0, 10), sqlTime(at(19, 30, d)), sqlTime(end),
            sqlTime(new Date(end.getTime() - lead * 60000)));
        });
        const night = nightAt(t, clock(8, 38));
        assert.equal(hhmm(night.wake_at_shadow), '05:57', 'precondition: the later exit was adopted, so the veto ran');
        assert.equal(hhmm(night.wake_at), '05:13', 'the far-early exit is not handed back: the movement-only wake, as before');
        assert.equal(night.wake_unconfirmed, null, 'the scan recorded nothing (a later exit won) and the veto records nothing either');
      } finally {
        db.prepare('DELETE FROM sleep_nights WHERE child_id = ?').run(CHILD);
      }
    });

    test('#618 H5: no skip in the stretch, or a reversed exit, or no veto: the night reads exactly as before', (t) => {
      // (a) No exit at 06:29 at all: the veto falls back to A, as #509 has it.
      let n = layHandBack({ stray: false, skippedExit: false });
      assert.equal(hhmm(nightAt(t, n.clock(7, 38)).wake_at), '06:13', 'no skip: A');
      // (b) The same exit, but a return after it that the bed corroborates (06:35:10): the REVERSAL guard rejects it
      // before the settling-tail guard is asked, so it is no skip and does not come back.
      wipe();
      n = layHandBack({ returnAt: [35, 10] });
      assert.equal(hhmm(nightAt(t, n.clock(7, 38)).wake_at), '06:13', 'a reversed exit is not handed back');
      // (c) One isolated active minute at 06:37: 7 + 19 strictly quiet minutes, no stretch of 20, no veto. The later
      // exit stands; a skip is handed back only by the veto, never on its own.
      wipe();
      n = layHandBack({ blipAt: [37] });
      assert.equal(hhmm(nightAt(t, n.clock(7, 38)).wake_at), '06:57', 'no veto: the later exit stands');
      // (d) A night in progress (06:58, the window closes at 07:00): no departure scan, no veto, the movement-only wake.
      wipe();
      n = layHandBack();
      const live = nightAt(t, n.clock(6, 58));
      assert.equal(live.in_progress, true);
      assert.equal(hhmm(live.wake_at), '06:13');
    });

    test('#618 H6: the stretch must open on the skip\'s own gap: a blip within 5 minutes still does, one further on does not', (t) => {
      // One isolated active minute at 06:33: the strictly quiet stretch is 06:34-06:57. The scan also opens a gap at
      // 06:34 (after the blip) and the exit is 4 min 4 s from it, inside WAKE_SNAP_MS: that gap's record is in the
      // stretch, so the exit comes back. This is what "the gap start inside [start, end)" needs on a real night.
      const { clock } = layHandBack({ blipAt: [33] });
      assert.equal(hhmm(nightAt(t, clock(7, 38)).wake_at), '06:29');
      wipe();
      // At 06:36 the stretch is 06:37-06:57 (exactly 20) and the exit is 7 minutes from its start, outside the snap
      // window: no record there, so the veto falls back to A as before. A known limit of the rule, not a guess.
      const far = layHandBack({ blipAt: [36] });
      assert.equal(hhmm(nightAt(t, far.clock(7, 38)).wake_at), '06:13');
    });

    test('#618 H7: KNOWN LIMIT, pinned: a child STILL IN THE BED behind a false settling pair is handed back too', (t) => {
      // The same stream with a still sleeper's micro-motion on every minute of 06:30-06:56: the child never left at
      // 06:29:56 (a stray `into_bed` + `out_of_bed` pair while the child moved), and got up at 06:57. From the bed's readings
      // this cannot be told from an empty bed with faint noise, and the scan's fallback already hands such an exit back
      // when nothing later qualifies (07:08 here); #618 extends that to a later exit the veto discards. If a future
      // rule tells the two apart, change this test on purpose.
      const { clock } = layHandBack({ witness: 'sleeper' });
      assert.equal(hhmm(nightAt(t, clock(7, 8)).wake_at), '06:29', 'the fallback, before the later exit qualifies (unchanged)');
      assert.equal(hhmm(nightAt(t, clock(7, 38)).wake_at), '06:29', 'handed back after it, where the movement-only wake was read before');
    });

    test('#618 H8: KNOWN LIMIT, pinned: the handed-back exit is not put through the veto again', (t) => {
      // A from 05:50, the bed strictly quiet 05:50-06:09 (20 minutes) and active 06:10-06:29 (20), then the evidence
      // night. Judged against the later exit, that first stretch has 21 non-quiet minutes after it (too many) and the
      // 06:30-06:57 stretch is found: the 06:29:56 skip comes back. Judged against the skip itself (as the scan's own
      // fallback is judged at 07:08) the first stretch has exactly 20, and the veto fires: A. So the wake now moves
      // later with the clock on this shape (05:50, then 06:29) where it read 05:50 throughout before #618. The result
      // is never later than the exit the veto discarded (and at most 5 minutes before A: H10).
      const { clock } = layHandBack({ soundFrom: -10, activeFrom: 10 });
      assert.equal(hhmm(nightAt(t, clock(7, 8)).wake_at), '05:50', 'the fallback is vetoed on its own gap');
      assert.equal(hhmm(nightAt(t, clock(7, 38)).wake_at), '06:29', 'handed back, and not re-vetoed');
    });

    test('#618 H9: of two skipped exits in the stretch\'s gap, the one nearest its start comes back, as the scan\'s fallback chooses', (t) => {
      // One `into_bed` at 06:28:50 and TWO exits within a minute of it (06:28:55 and 06:29:45): both are tails of the
      // same return, both are recorded for the 06:30 gap (65 s and 15 s from its start). The scan's own fallback takes
      // the nearer one, 06:29:45, before the later exit qualifies; the hand-back must take the same one after, or the
      // wake moves by a minute with the clock (06:29, then 06:28).
      const { clock, exitAt } = layHandBack({ strayAt: [28, 50], exitAt: [29, 45], extraExits: [[28, 55]] });
      for (const [h, m] of [[7, 8], [7, 38], [10, 0]]) {
        const night = nightAt(t, clock(h, m), { includeTimeline: true });
        assert.equal(hhmm(night.wake_at), '06:29', `clock ${h}:${m}`);
        assert.deepEqual(night.transitions.filter((x) => x.type === 'out_of_bed').map((x) => x.at), [exitAt], `clock ${h}:${m}: the marker`);
      }
    });

    test('#618 H8b: a skipped exit in a stretch BETWEEN the veto\'s stretch and the discarded exit\'s own gap is not handed back', (t) => {
      // H8's twin with 19 active minutes (06:11-06:29) where H8 has 20. The veto now finds the EARLY stretch
      // (05:50-06:10, 20 trailing non-quiet minutes after it, within the allowance), which is not the stretch the
      // 06:29:56 skip's gap opens in; that gap lies after it and before the discarded exit's. Only a hand-back bound
      // by the stretch ([start, end)) leaves the wake at A; one bound by T's gap (a looser upper bound) would hand the
      // skip back and move this night from 05:50 to 06:29. dev reads 05:50 at 07:38 and at 10:00, and so does this.
      const { clock } = layHandBack({ soundFrom: -10, preActive: [[11, 30]] });
      assert.equal(hhmm(nightAt(t, clock(7, 38)).wake_at), '05:50');
      assert.equal(hhmm(nightAt(t, clock(10, 0)).wake_at), '05:50');
    });

    test('#618 H9b: with both skipped exits AFTER the gap\'s start, the one nearest it comes back, not the last', (t) => {
      // H9's mirror. There both exits sit before the gap's start, where the nearest exit is also the latest, so a
      // choice of "the last recorded" passes it. Here the `into_bed` is 06:30:05 and the exits 06:30:10 and 06:31:00,
      // the gap opens at 06:30 and the nearer exit (10 s) is the first one; "the last" would read 06:31 from the
      // moment the later exit qualifies, a clock drift the scan's own fallback does not have (06:30 at 07:08).
      // With one climb-out minute skipped, the 06:32 witness still counts and both exits are set aside;
      // removing the nearest-skip choice makes the 07:38 wake read 06:31.
      const { clock } = layHandBack({ strayAt: [30, 5], exitAt: [30, 10], extraExits: [[31, 0]] });
      for (const [h, m] of [[7, 8], [7, 38], [10, 0]]) {
        assert.equal(hhmm(nightAt(t, clock(h, m)).wake_at), '06:30', `clock ${h}:${m}`);
      }
    });

    test('#618 H10: pinned: the handed-back exit can be up to 5 minutes BEFORE the movement-only wake (its gap cannot)', (t) => {
      // The skip's gap opens at or after A (the stretch is cut at A), but an exit may sit up to WAKE_SNAP_MS before
      // its gap, exactly as a `best` exit may (#509 C3: an exit earlier than A is the designed benefit). Here the room
      // wakes at 06:27 (sound, and the bed moving 06:27-06:29), the stray return and the exit are 06:24:40 and
      // 06:25:20 on minutes the bed reads still, and the gap opens at 06:30, 4 min 40 s after the exit. The scan's own
      // fallback already reports 06:25 at 07:08; after the later exit qualifies the hand-back reports the same 06:25,
      // two minutes before A. Never more than 5 minutes before it, and never later than the discarded exit.
      const { clock } = layHandBack({ soundFrom: 27, preActive: [[27, 30]], strayAt: [24, 40], exitAt: [25, 20] });
      const early = nightAt(t, clock(7, 8));
      const late = nightAt(t, clock(7, 38));
      assert.equal(hhmm(late.wake_at_algo), '06:27', 'precondition: A is 06:27');
      assert.equal(hhmm(late.wake_at_shadow), '06:57', 'precondition: the later exit was adopted, and vetoed');
      assert.equal(hhmm(early.wake_at), '06:25', 'the fallback, before the later exit qualifies (unchanged)');
      assert.equal(hhmm(late.wake_at), '06:25', 'handed back: 2 minutes before A');
    });

    test('#917 S13: the ESPHome shadow hands back an exit the sensor rule set aside, exactly as this veto hands back a settling-tail skip', (t) => {
      // Code review of #917 (Opus probe P2). No stray return, so the camera takes the 06:29:56 exit and the real wake is
      // 06:29 at every clock. In the SHADOW pass an adult at the bed 06:31-06:39 makes the rule set that exit aside; the
      // later exit (06:57:12) qualifies from 07:18 and the #509 veto discards it, and the hand-back must return the rejected
      // exit (it is in `settlingSkips` because it went through the guard's own branch). Without that record the shadow
      // reads A (06:13) from 07:18 on. Sensor rows: the child's vital signs to 06:29, an adult's 06:31-06:39, zeros else.
      const { clock } = layHandBack({ stray: false });
      const dev = db.prepare("INSERT INTO esphome_devices (name, host, child_id) VALUES ('s13', '192.0.2.13', ?)").run(CHILD).lastInsertRowid;
      const ent = (obj, name, cls, unit) => db.prepare(`INSERT INTO esphome_entities (device_id, object_id, child_id, kind, name, device_class, unit)
        VALUES (?, ?, ?, 'sensor', ?, ?, ?)`).run(dev, obj, CHILD, name, cls, unit).lastInsertRowid;
      const hr = ent('heart_rate', 'Heart Rate', null, 'bpm');
      const dist = ent('distance', 'Distance', 'distance', 'cm');
      const put = db.prepare('INSERT INTO esphome_readings (entity_id, bucket, last, mean, min, max, n, nzero, nmiss) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)');
      try {
        for (let tt = at(19, 0); tt < at(10, 30, 1); tt = plus(tt, 1)) {
          const minute = Math.floor(tt.getTime() / 60000);
          const vitals = tt < at(6, 30, 1) || (tt >= at(6, 31, 1) && tt < at(6, 40, 1));
          put.run(dist, minute, 60, 60, 60, 60, 10, 0);
          if (vitals) put.run(hr, minute, 80, 80, 80, 80, 10, 0); else put.run(hr, minute, 0, null, null, null, 0, 10);
        }
        for (const [h, mi] of [[7, 8], [7, 38], [8, 8], [10, 0]]) {
          const night = nightAt(t, clock(h, mi));
          assert.equal(hhmm(night.wake_at), '06:29', `clock ${h}:${mi}: the real wake, untouched`);
          assert.equal(hhmm(night.wake_at_sensor), '06:29', `clock ${h}:${mi}: the rejected exit comes back (fallback, then the hand-back)`);
          assert.equal(night.sensor_rejects, 1, `clock ${h}:${mi}`);
        }
        assert.equal(hhmm(nightAt(t, clock(7, 38)).wake_at_algo), '06:13', 'precondition: A, what the shadow would read without the record');
      } finally {
        db.prepare('DELETE FROM esphome_readings').run();
        db.prepare('DELETE FROM esphome_entities').run();
        db.prepare('DELETE FROM esphome_devices').run();
      }
    });
  });

  describe('quietStretchBeforeExit (the pure rule)', () => {
    const arr = (n, v = false) => new Array(n).fill(v);
    test('length, bounds, blips, nulls and trailing minutes, each one boundary at a time', () => {
      assert.deepEqual(quietStretchBeforeExit(arr(40), 0, 40, 20, 20), [0, 40, 0]);
      assert.equal(quietStretchBeforeExit(arr(19), 0, 19, 20, 20), null, '19 < 20');
      const withBlip = arr(21); withBlip[10] = true;
      assert.equal(quietStretchBeforeExit(withBlip, 0, 21, 20, 20), null, 'a blip is NOT bridged');
      const withNull = arr(21); withNull[10] = null;
      assert.equal(quietStretchBeforeExit(withNull, 0, 21, 20, 20), null, 'an unobserved minute breaks the stretch');
      assert.equal(quietStretchBeforeExit(arr(40), 5, 24, 20, 20), null, 'the stretch must start at or after `from` (19 minutes left)');
      assert.equal(quietStretchBeforeExit(arr(40), 5, 25, 20, 20)[0], 5);
      const trailing = [...arr(20), ...arr(20, true)];
      assert.deepEqual(quietStretchBeforeExit(trailing, 0, 40, 20, 20), [0, 20, 20], '20 trailing is allowed');
      assert.equal(quietStretchBeforeExit(trailing, 0, 40, 20, 19), null, '20 trailing > 19');
      const nullTrailing = [...arr(20), ...arr(20, null)];
      assert.equal(quietStretchBeforeExit(nullTrailing, 0, 40, 20, 19), null, 'unobserved minutes count as trailing');
      assert.deepEqual(quietStretchBeforeExit(nullTrailing, 0, 40, 20, 20), [0, 20, 20]);
      // a later qualifying stretch is found after a short one
      const two = [...arr(5), true, ...arr(25)];
      assert.deepEqual(quietStretchBeforeExit(two, 0, 31, 20, 20), [6, 31, 0]);
    });
  });
});
