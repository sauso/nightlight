// Scoring faults found by reading the code (issues #1356, #1358, #1359, #1360, #1364), each reproduced here through
// computeNight before it was fixed. #1357 was looked at too and kept; its test pins why.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs } from './helpers/harness.js';

useTempDataDir();

const { computeNight, zonedToUtc } = await import('../src/lib/sleepAnalysis.js');
const { default: db } = await import('../src/db.js');

const TZ = 'Australia/Melbourne'; // UTC+10 in July: no clock change to reason about
const DATE = '2026-07-01';
const CHILD = 'sr-child';
const CAM = 'sr-cam';
// Local time on the night of DATE; an hour past 24 is the next morning.
const at = (h, m = 0, s = 0) => new Date(Date.UTC(2026, 6, 1, h - 10, m, s));
const sqlTime = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

const still = { peak: 0.0001, out: 0.0004 };
const breathing = { peak: 0.001, out: 0.0004 }; // faint movement, under the "active" line
const move = { peak: 0.4, out: 0.0004 };
const light = { peak: 1.0, out: 0.99 };
const span = (h, m, count, e, every = 1) => Array.from({ length: count }, (_, k) => [at(h, m + k * every).getTime(), e]);

// Watch every minute from 16:00 to 10:00 the next day. `events` is a list of [ms, reading]; the rest is `base`.
function night(t, { events = [], transitions = [], base = still, now = at(34) }) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: now.getTime() });
  db.prepare('DELETE FROM activity_samples').run();
  db.prepare('DELETE FROM bed_transitions').run();
  const seen = new Map(events);
  const insert = db.prepare(
    `INSERT INTO activity_samples (camera_id, bucket_start, motion_level, motion_peak, sound_level,
       sound_peak, motion_frames, sound_windows, motion_out_level, motion_out_peak)
     VALUES (?, ?, ?, ?, 0, ?, 1, 300, 0, ?)`
  );
  for (let time = at(16); time < now; time = new Date(time.getTime() + 60000)) {
    const e = seen.get(time.getTime()) ?? base;
    insert.run(CAM, sqlTime(time), e.level ?? e.peak, e.peak, e.sound ?? 0.5, e.out);
  }
  for (const [type, when] of transitions) {
    db.prepare('INSERT INTO bed_transitions (camera_id, type, peak, created_at) VALUES (?, ?, 0.3, ?)').run(CAM, type, sqlTime(when));
  }
  return computeNight(CHILD, DATE, { includeTimeline: true });
}

before(() => {
  db.prepare(`INSERT INTO settings (id, timezone) VALUES ('app', ?)
              ON CONFLICT(id) DO UPDATE SET timezone = excluded.timezone`).run(TZ);
  db.prepare(`INSERT INTO children (id, name, track_sleep, sleep_window_start, sleep_window_end)
              VALUES (?, 'SR', 1, '19:00', '07:00')`).run(CHILD);
  db.prepare(`INSERT INTO cameras (id, name, rtsp_url, child_id, mediamtx_path) VALUES (?, 'SR Cam', 'rtsp://example/stream', ?, ?)`)
    .run(CAM, CHILD, CAM);
});
after(() => { db.close(); cleanupTempDataDirs(); });

describe('an exit before the child was put down (#1356)', () => {
  // Adults in the room until 18:59 (so the hour before is not silent and #1343 does not apply), one leaves at 19:01,
  // the child goes down at 19:35 and settles at 19:50.
  const evening = [...span(18, 50, 10, move), ...span(19, 35, 15, move), ...span(23, 0, 2, move), ...span(27, 0, 1, move)];
  const markers = [['out_of_bed', at(19, 1)], ['into_bed', at(19, 35)]];

  test('is not the morning wake of a child still asleep when the window closes', (t) => {
    const n = night(t, { events: evening, transitions: markers, base: breathing });
    assert.equal(n.onset_at, sqlTime(at(19, 50)));
    assert.equal(n.wake_at, null);
    assert.ok(n.asleep_minutes > 11 * 60, String(n.asleep_minutes));
  });

  test('does not hide the real morning exit', (t) => {
    const n = night(t, {
      events: [...evening, ...span(30, 28, 2, move)], transitions: [...markers, ['out_of_bed', at(30, 30)]], base: breathing,
    });
    assert.equal(n.wake_at, sqlTime(at(30, 30)));
  });
});

describe('a late exit after a child who kept moving (#1358)', () => {
  const morning = (t, stirs) => night(t, {
    events: [...span(19, 30, 6, move), ...span(29, 55, 3, move), ...span(30, 15, stirs, move, 14),
      ...span(31, 40, 1, light), ...span(31, 41, 2, move)],
    transitions: [['into_bed', at(19, 31)], ['out_of_bed', at(31, 41)]], base: breathing,
  }).wake_at;

  test('4 separate movements since the last burst keep the late exit; 3 do not', (t) => {
    assert.equal(morning(t, 4), sqlTime(at(31, 41)));
    assert.equal(morning(t, 3), sqlTime(at(29, 58)));
  });
});

describe('a local time the clocks skip in spring (#1360)', () => {
  const utc = (...args) => zonedToUtc(...args).toISOString().slice(0, 16);

  test('moves forward by the hour skipped, on both sides of UTC', () => {
    assert.equal(utc(2026, 2, 8, 2, 30, 'America/New_York'), '2026-03-08T07:30'); // 03:30 EDT
    assert.equal(utc(2026, 8, 6, 0, 30, 'America/Santiago'), '2026-09-06T04:30'); // 01:30, not 23:30 the day before
    assert.equal(utc(2026, 9, 4, 2, 30, 'Australia/Melbourne'), '2026-10-03T16:30'); // 03:30 AEDT, as before
  });

  test('times that exist around both changes keep their instant', () => {
    assert.equal(utc(2026, 2, 8, 1, 59, 'America/New_York'), '2026-03-08T06:59');
    assert.equal(utc(2026, 2, 8, 3, 0, 'America/New_York'), '2026-03-08T07:00');
    assert.equal(utc(2026, 10, 1, 0, 59, 'America/New_York'), '2026-11-01T04:59');
    assert.equal(utc(2026, 10, 1, 2, 0, 'America/New_York'), '2026-11-01T07:00');
  });
});

describe('activity after the child is up (#1364)', () => {
  const evening = [...span(19, 30, 6, move), ...span(23, 0, 2, move)];
  const markers = [['into_bed', at(19, 31)], ['out_of_bed', at(30, 0)]];
  const states = (n, from) => n.segments.filter((s) => s.from_at >= sqlTime(from)).map((s) => [s.state, s.from_at.slice(11, 16)]);

  test('a bed stripped half an hour later is time awake, not one more wake-up', (t) => {
    const n = night(t, { events: [...evening, ...span(29, 58, 2, move), ...span(30, 30, 15, move)], transitions: markers, base: breathing });
    assert.equal(n.wake_at, sqlTime(at(30, 0)));
    assert.equal(n.wake_count, 0);
    assert.deepEqual(states(n, at(30)), [['awake', '20:00']]);
  });

  test('the run the child got up in keeps the wake colour to its end', (t) => {
    const n = night(t, { events: [...evening, ...span(29, 55, 10, move)], transitions: markers, base: breathing });
    assert.equal(n.wake_at, sqlTime(at(30, 0)));
    assert.deepEqual(states(n, at(29, 55)), [['wake', '19:55'], ['awake', '20:05']]);
  });
});

describe('a long settle after the put-down (#1357, kept on purpose)', () => {
  test('a quiet empty room before the put-down never becomes the start, however long the child fights sleep', (t) => {
    // Three moving minutes in every twelve from 19:30, so no quiet quarter of an hour before 22:21.
    const restless = [0, 1, 2].flatMap((o) => span(19, 30 + o, 15, move, 12));
    const n = night(t, { events: restless, transitions: [['into_bed', at(19, 30)]] });
    assert.equal(n.onset_at, sqlTime(at(22, 21)));
  });
});

describe('a bed made before the window opened (#1359)', () => {
  const made = { events: span(18, 0, 11, move), transitions: [['into_bed', at(18, 5)]] };

  test('an empty room after it is "empty", not 12 hours asleep', (t) => {
    const n = night(t, made);
    assert.equal(n.status, 'empty');
    assert.equal(n.asleep_minutes, null);
  });

  test('a still child put down then, seen moving faintly afterwards, is never "empty"', (t) => {
    // Nothing in the window reaches the empty-bed line, as on a camera that barely registers the child.
    const n = night(t, { ...made, events: [...made.events, ...span(19, 20, 3, breathing, 30)] });
    assert.equal(n.status, 'ok');
  });

  test('faint movement that only starts hours later still keeps the night', (t) => {
    const n = night(t, { ...made, events: [...made.events, ...span(23, 0, 3, breathing, 30)] });
    assert.equal(n.status, 'ok');
  });
});
