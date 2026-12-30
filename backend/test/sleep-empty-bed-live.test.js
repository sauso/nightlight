// An empty bed is not "asleep" (issue #1341).
//
// THE INCIDENT (staging, 2026-12-30): nobody had been put to bed. A visit to the room an hour before the window was logged as
// "into bed", the quiet empty room after it read as asleep on the live card, and one minute in which the whole picture changed
// (probably a light) would have let that time pass the occupancy test once it could run.
//
// What must hold, and what fails without it:
//  - a night in progress is `no_sleep` until the bed has moved in three separate minutes since onset (the incident; fails without
//    the live rule);
//  - a whole-picture minute does not count, live or on the finished night (fails without the whole-picture rule);
//  - only BOTH readings being high makes it one: a hard movement in the bed alone still counts, and so does a camera with no
//    outside reading;
//  - a finished night is not held back by the live rule.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs } from './helpers/harness.js';

useTempDataDir();

const { computeNight } = await import('../src/lib/sleepAnalysis.js');
const { default: db } = await import('../src/db.js');

const TZ = 'Australia/Melbourne'; // UTC+10 in July: no DST edge to reason about
const DATE = '2026-07-01';
const CHILD = 'eb-child';
const CAM = 'eb-cam';
// Local time on the night of DATE; an hour past 24 is the next morning.
const at = (h, m = 0) => new Date(Date.UTC(2026, 6, 1, h - 10, m, 0));
const sqlTime = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

const insert = db.prepare(
  `INSERT INTO activity_samples (camera_id, bucket_start, motion_level, motion_peak, sound_level,
     sound_peak, motion_frames, sound_windows, motion_out_level, motion_out_peak)
   VALUES (?, ?, ?, ?, 0, 0.5, 1, 300, 0, ?)`
);
const still = { peak: 0.0001, out: 0.0004 };
const stir = { peak: 0.005, out: 0.0004 };
const wholeFrame = { peak: 1.0, out: 0.99 };
const turnOver = { peak: 0.4, out: 0.0004 }; // a finished night needs one real movement, or it reads as an empty bed

// Watch every minute from 17:00 up to `until`. `events` maps "HH:MM" to what that minute saw.
function watch(until, events = {}) {
  for (let t = at(17); t < until; t = new Date(t.getTime() + 60000)) {
    const local = new Date(t.getTime() + 10 * 3600 * 1000).toISOString().slice(11, 16);
    const e = events[local] ?? still;
    insert.run(CAM, sqlTime(t), e.peak, e.peak, e.out);
  }
}
const intoBed = (when) => db.prepare(
  `INSERT INTO bed_transitions (camera_id, type, peak, created_at) VALUES (?, 'into_bed', 0.3, ?)`
).run(CAM, sqlTime(when));

// The visit: two minutes of an adult at the bed, then nothing.
const VISIT = { '18:05': { peak: 0.3, out: 0.2 }, '18:06': { peak: 0.16, out: 0.08 } };

function nightAt(t, now, events) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: now.getTime() });
  db.prepare('DELETE FROM activity_samples').run();
  db.prepare('DELETE FROM bed_transitions').run();
  watch(now, events);
  intoBed(at(18, 5));
  return computeNight(CHILD, DATE);
}

before(() => {
  db.prepare(`INSERT INTO settings (id, timezone) VALUES ('app', ?)
              ON CONFLICT(id) DO UPDATE SET timezone = excluded.timezone`).run(TZ);
  db.prepare(`INSERT INTO children (id, name, track_sleep, sleep_window_start, sleep_window_end)
              VALUES (?, 'EB', 1, '19:00', '07:00')`).run(CHILD);
  db.prepare(`INSERT INTO cameras (id, name, rtsp_url, child_id, mediamtx_path) VALUES (?, 'EB Cam', 'rtsp://example/stream', ?, ?)`)
    .run(CAM, CHILD, CAM);
});
beforeEach(() => { db.prepare('DELETE FROM activity_samples').run(); });
after(() => { db.close(); cleanupTempDataDirs(); });

describe('a night in progress is not asleep until the bed has moved (#1341)', () => {
  test('the incident: a visit, then a quiet empty room, is `no_sleep`', (t) => {
    const night = nightAt(t, at(19, 48), { ...VISIT, '18:24': stir, '18:25': stir });
    assert.equal(night.in_progress, true, 'sanity: the window is open');
    assert.equal(night.status, 'no_sleep');
    assert.equal(night.onset_at, null);
    assert.equal(night.in_bed_at, null);
    // the wake watcher still gets the time the card withholds, so it starts recording as it did before
    assert.equal(night.unconfirmed_onset_at, sqlTime(at(18, 7)));
  });

  test('the third moving minute since onset makes it `ok`; two do not', (t) => {
    const two = { ...VISIT, '18:24': stir, '18:25': stir };
    assert.equal(nightAt(t, at(19, 48), two).status, 'no_sleep');
    const night = nightAt(t, at(19, 48), { ...two, '19:30': stir });
    assert.equal(night.status, 'ok');
    assert.ok(night.onset_at);
  });

  test('a whole-picture minute is not the third', (t) => {
    const night = nightAt(t, at(19, 48), { ...VISIT, '18:24': stir, '18:25': stir, '19:20': wholeFrame });
    assert.equal(night.status, 'no_sleep');
  });

  test('the line for a whole-picture minute is 0.9 on BOTH readings', (t) => {
    const base = { ...VISIT, '18:24': stir, '18:25': stir };
    assert.equal(nightAt(t, at(19, 48), { ...base, '19:20': { peak: 0.9, out: 0.9 } }).status, 'no_sleep');
    assert.equal(nightAt(t, at(19, 48), { ...base, '19:20': { peak: 0.89, out: 0.99 } }).status, 'ok');
    assert.equal(nightAt(t, at(19, 48), { ...base, '19:20': { peak: 0.99, out: 0.89 } }).status, 'ok');
    // and the room alone lighting up does not hide a real stir in the bed
    assert.equal(nightAt(t, at(19, 48), { ...base, '19:20': { peak: 0.005, out: 0.99 } }).status, 'ok');
  });

  test('a hard movement in the bed alone still counts, and so does a camera with no outside reading', (t) => {
    const base = { ...VISIT, '18:24': stir, '18:25': stir };
    assert.equal(nightAt(t, at(19, 48), { ...base, '19:20': { peak: 1.0, out: 0.2 } }).status, 'ok');
    assert.equal(nightAt(t, at(19, 48), { ...base, '19:20': { peak: 1.0, out: null } }).status, 'ok');
  });
});

describe('a later put-down (#1341)', () => {
  test("its movement never makes an earlier visit read as asleep, so the card cannot go back afterwards", (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: at(19, 38).getTime() });
    // The visit must be thrown out as soon as the real put-down is logged, not only once 150 minutes have passed.
    const moving = { peak: 0.3, out: 0.2 };
    db.prepare('DELETE FROM activity_samples').run();
    db.prepare('DELETE FROM bed_transitions').run();
    // The visit is within 50 minutes of the window: further out, the older far-early rule rejects it on its own.
    watch(at(19, 38), { '18:15': VISIT['18:05'], '18:16': VISIT['18:06'], '19:20': moving, '19:21': moving, '19:22': moving });
    intoBed(at(18, 15));
    intoBed(at(19, 20));
    const night = computeNight(CHILD, DATE);
    assert.notEqual((night.onset_at ?? night.unconfirmed_onset_at) < sqlTime(at(19, 0)), true, 'the visit is not the start');
  });
});

describe('the answer does not go back (#1341)', () => {
  test('a start that moves later, from a quiet room to the real settle, keeps the movement already seen', (t) => {
    const moving = { peak: 0.3, out: 0.2 };
    const events = { '19:29': moving, '19:30': moving, '19:31': moving, '19:32': moving, '19:33': moving };
    const run = (now) => {
      t.mock.timers.reset();
      t.mock.timers.enable({ apis: ['Date'], now: now.getTime() });
      db.prepare('DELETE FROM activity_samples').run();
      db.prepare('DELETE FROM bed_transitions').run();
      watch(now, events);
      intoBed(at(19, 30));
      return computeNight(CHILD, DATE);
    };
    assert.equal(run(at(19, 34)).status, 'ok', 'at the put-down');
    const later = run(at(19, 55));
    assert.equal(later.status, 'ok', 'once the settle has moved the start');
    assert.ok(later.onset_at >= sqlTime(at(19, 33)), 'sanity: the start did move');
  });
});

describe('a finished night (#1341)', () => {
  test('is not held back by the live rule: a very still sleeper is `ok`', (t) => {
    const night = nightAt(t, at(32), { ...VISIT, '19:30': { peak: 0.4, out: 0.0004 } });
    assert.equal(night.in_progress, false);
    assert.equal(night.status, 'ok');
  });

  test('the whole-picture minute does not prop up the early put-down once the occupancy test can run', (t) => {
    // Two movements inside the 150 minutes after the settle (as far as the occupancy test counts), and one long after it.
    const events = { ...VISIT, '18:24': stir, '18:25': stir, '23:00': turnOver };
    const without = nightAt(t, at(32), events).in_bed_at;
    const withLight = nightAt(t, at(32), { ...events, '19:20': wholeFrame }).in_bed_at;
    assert.equal(withLight, without, 'the light changes nothing about when the night began');
    // and a third REAL movement in that place does keep the early start
    assert.notEqual(nightAt(t, at(32), { ...events, '19:20': stir }).in_bed_at, without);
  });

  test('a light does not make up the evidence a put-down far before the window needs', (t) => {
    // Settled 110 watched minutes before the window: 4 moving minutes are needed, and there are 3.
    const events = { ...VISIT, '18:24': stir, '18:25': stir, '18:26': stir, '23:00': turnOver };
    const early = (extra) => {
      t.mock.timers.reset();
      t.mock.timers.enable({ apis: ['Date'], now: at(32).getTime() });
      db.prepare('DELETE FROM activity_samples').run();
      db.prepare('DELETE FROM bed_transitions').run();
      // The visit and the early movements an hour earlier; `extra` is given at its own time.
      const shifted = Object.fromEntries(Object.entries(events).map(([k, v]) => [k.replace(/^18:/, '17:'), v]));
      Object.assign(shifted, extra);
      watch(at(32), shifted);
      intoBed(at(17, 5));
      return computeNight(CHILD, DATE).in_bed_at;
    };
    assert.notEqual(early({ '18:00': stir }), early({}), 'control: a fourth real movement keeps the early start');
    assert.equal(early({ '18:00': wholeFrame }), early({}), 'a light is not a fourth movement');
  });

  test('a light never turns a finished night into "empty", which cannot be undone', (t) => {
    const night = nightAt(t, at(32), { '19:20': wholeFrame });
    assert.equal(night.status, 'ok');
  });
});
