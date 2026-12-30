// A late exit over a bed that had already gone quiet is not the child leaving (issue #670).
//
// THE INCIDENT (2026-12-05): two children left their beds about 06:00. Both beds lay flat for an hour and a half, an adult came
// in after the window had closed, and that visit became the wake time on both cards.
//
// What must hold, and what fails without it:
//  - an exit after the window, 60+ minutes after the bed's last burst of movement, moves the wake back to that burst, whether
//    or not an exit was logged there;
//  - nothing moves for an exit inside the window, a quiet stretch under 60 minutes, a child who was still moving after the
//    window closed, or a stretch the camera did not watch.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs } from './helpers/harness.js';

useTempDataDir();

const { computeNight } = await import('../src/lib/sleepAnalysis.js');
const { default: db } = await import('../src/db.js');

const TZ = 'Australia/Melbourne'; // UTC+10 in July
const DATE = '2026-07-01';
const CHILD = 'le-child';
const CAM = 'le-cam';
// Local time on the night of DATE; an hour past 24 is the next morning.
const at = (h, m = 0, s = 0) => new Date(Date.UTC(2026, 6, 1, h - 10, m, s));
const sqlTime = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const hhmm = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const minutes = (h, m, count, e) => Object.fromEntries(Array.from({ length: count }, (_, k) => [hhmm(h * 60 + m + k), e]));

const move = { peak: 0.2, out: 0.05 };
const flash = { peak: 1.0, out: 0.99 };
const noise = { peak: 0.001, out: 0.0004 }; // an empty bed on a camera whose noise floor reads as "occupied"
const still = { peak: 0.0001, out: 0.0004 };

// An ordinary evening and night, then up at 06:00. `events` maps "HH:MM" to what that minute saw.
const NIGHT = { ...minutes(19, 30, 6, move), '23:00': move, '02:00': move };
const UP = minutes(5, 55, 7, move); // last moving minute 06:01
const VISIT = { '07:39': flash, '07:41': { peak: 0.02, out: 0.06 }, '07:42': move };

function night(t, { events = {}, transitions, gap = null, cries = [] }) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: at(34).getTime() });
  db.prepare('DELETE FROM activity_samples').run();
  db.prepare('DELETE FROM bed_transitions').run();
  db.prepare('DELETE FROM detection_events').run();
  for (const when of cries) {
    db.prepare(`INSERT INTO detection_events (camera_id, camera_name, type, created_at, audio_label) VALUES (?, ?, 'sound', ?, 'cry')`)
      .run(CAM, 'LE Cam', sqlTime(when));
  }
  const all = { ...NIGHT, ...events };
  const insert = db.prepare(
    `INSERT INTO activity_samples (camera_id, bucket_start, motion_level, motion_peak, sound_level,
       sound_peak, motion_frames, sound_windows, motion_out_level, motion_out_peak)
     VALUES (?, ?, ?, ?, 0, 0.5, 1, 300, 0, ?)`
  );
  for (let time = at(17); time < at(34); time = new Date(time.getTime() + 60000)) {
    if (gap && time >= gap[0] && time < gap[1]) continue;
    const local = new Date(time.getTime() + 10 * 3600 * 1000).toISOString().slice(11, 16);
    // after 06:02 the empty bed reads faint noise until the adult comes in
    const e = all[local] ?? (time >= at(30, 2) && time < at(31, 39) ? noise : still);
    insert.run(CAM, sqlTime(time), e.peak, e.peak, e.out);
  }
  for (const [type, when] of transitions) {
    db.prepare(`INSERT INTO bed_transitions (camera_id, type, peak, created_at) VALUES (?, ?, 0.3, ?)`).run(CAM, type, sqlTime(when));
  }
  return computeNight(CHILD, DATE, { includeTimeline: true });
}

const PUT_DOWN = ['into_bed', at(19, 31)];
const LATE = ['out_of_bed', at(31, 42, 10)];
// A real exit a few seconds after an "into bed": the scan sets it aside as the tail of a return.
const SET_ASIDE = [PUT_DOWN, ['into_bed', at(30, 1, 0)], ['out_of_bed', at(30, 1, 13)], LATE];
const NEVER_LOGGED = [PUT_DOWN, ['into_bed', at(30, 1, 0)], LATE];
const outMarker = (n) => n.transitions.find((x) => x.type === 'out_of_bed')?.at ?? null;

before(() => {
  db.prepare(`INSERT INTO settings (id, timezone) VALUES ('app', ?)
              ON CONFLICT(id) DO UPDATE SET timezone = excluded.timezone`).run(TZ);
  db.prepare(`INSERT INTO children (id, name, track_sleep, sleep_window_start, sleep_window_end)
              VALUES (?, 'LE', 1, '19:00', '07:00')`).run(CHILD);
  db.prepare(`INSERT INTO cameras (id, name, rtsp_url, child_id, mediamtx_path) VALUES (?, 'LE Cam', 'rtsp://example/stream', ?, ?)`)
    .run(CAM, CHILD, CAM);
});
after(() => { db.close(); cleanupTempDataDirs(); });

describe('a late exit over a bed that had already gone quiet (#670)', () => {
  const morning = { ...UP, ...VISIT };
  const kept = (n) => assert.equal(n.wake_at, sqlTime(at(31, 42)));

  test('an exit that had been set aside is the wake again, with its marker and its figures', (t) => {
    const n = night(t, { events: morning, transitions: SET_ASIDE });
    assert.equal(n.wake_at, sqlTime(at(30, 1)));
    assert.equal(outMarker(n), sqlTime(at(30, 1, 13)));
    assert.equal(n.wake_at_shadow, sqlTime(at(31, 42)), 'the raw exit is still recorded');
    assert.ok(n.asleep_minutes + n.awake_minutes < 11 * 60, 'the figures stop at the wake, not at the visit');
  });

  test('with no exit logged, the wake is where the movement ended, and no marker is drawn', (t) => {
    const n = night(t, { events: morning, transitions: NEVER_LOGGED });
    assert.equal(n.wake_at, sqlTime(at(30, 2)));
    assert.equal(outMarker(n), null);
  });

  test('with no light going on, the late exit stands', (t) => {
    kept(night(t, { events: { ...morning, '07:39': move }, transitions: NEVER_LOGGED }));
  });

  test('an exit inside the window is left alone, however long the bed was quiet', (t) => {
    const n = night(t, { events: { ...minutes(4, 55, 6, move), '06:57': flash, '06:58': move }, transitions: [PUT_DOWN, ['out_of_bed', at(30, 58)]] });
    assert.equal(n.wake_at, sqlTime(at(30, 58)));
  });

  test('60 quiet minutes are enough and 59 are not', (t) => {
    const run = (m) => night(t, { events: { ...minutes(6, 18, 3, move), [`07:${m - 1}`]: flash, [`07:${m}`]: move }, transitions: [PUT_DOWN, ['out_of_bed', at(31, m)]] }).wake_at;
    assert.equal(run(21), sqlTime(at(30, 21)));
    assert.equal(run(20), sqlTime(at(31, 20)));
  });

  test('two moving minutes, or three spread over seven, are not a burst', (t) => {
    const n = night(t, { events: { ...morning, '06:40': move, '06:43': move, '06:46': move }, transitions: NEVER_LOGGED });
    assert.equal(n.wake_at, sqlTime(at(30, 2)));
  });

  test('a burst more than two hours before the window end is too old to be the morning', (t) => {
    kept(night(t, { events: { ...minutes(4, 50, 6, move), ...VISIT }, transitions: [PUT_DOWN, LATE] }));
  });

  test('a burst after the window closed keeps the late exit', (t) => {
    const n = night(t, { events: { ...minutes(7, 5, 5, move), '08:19': flash, '08:20': move }, transitions: [PUT_DOWN, ['out_of_bed', at(32, 20)]] });
    assert.equal(n.wake_at, sqlTime(at(32, 20)));
  });

  test('a restless child is not a quiet bed', (t) => {
    const restless = Object.fromEntries(Array.from({ length: 30 }, (_, k) => [hhmm(6 * 60 + 5 + k * 3), move]));
    kept(night(t, { events: { ...morning, ...restless }, transitions: NEVER_LOGGED }));
  });

  test('a stretch the camera did not watch is not quiet', (t) => {
    kept(night(t, { events: morning, transitions: NEVER_LOGGED, gap: [at(30, 20), at(30, 40)] }));
  });

  test('a child heard crying after the last movement keeps the late exit', (t) => {
    kept(night(t, { events: morning, transitions: NEVER_LOGGED, cries: [at(30, 30)] }));
  });

  test('a movement-only wake later than the burst is not overtaken by the burst', (t) => {
    // Someone moves about outside the bed from 06:30: the movement-only wake is there, and stays there.
    const about = minutes(6, 30, 35, { peak: 0.001, out: 0.5 });
    assert.equal(night(t, { events: { ...morning, ...about }, transitions: NEVER_LOGGED }).wake_at, sqlTime(at(30, 30)));
  });

  test('a child awake until minutes before the late exit keeps it', (t) => {
    // The movement-only wake is 06:50 and the exit 07:05: too close for #509 to have judged it, so only this rule's
    // own check stops it reaching back to the 06:02 burst.
    const about = minutes(6, 50, 10, { peak: 0.001, out: 0.5 });
    const events = { ...UP, ...about, '07:03': flash, '07:05': move };
    const n = night(t, { events, transitions: [PUT_DOWN, ['out_of_bed', at(31, 5, 10)]] });
    assert.equal(n.wake_at, sqlTime(at(31, 5)));
  });

  test('an exit followed by a return to bed is not taken for the wake', (t) => {
    kept(night(t, { events: morning, transitions: [...SET_ASIDE, ['into_bed', at(30, 4)]] }));
  });

  test('a night whose bed barely moved is never shortened into "empty"', (t) => {
    const faint = { peak: 0.05, out: 0.01 };
    const events = { ...Object.fromEntries(Object.keys(NIGHT).map((k) => [k, faint])), ...minutes(5, 55, 7, faint), ...VISIT, '07:42': faint };
    const n = night(t, { events, transitions: NEVER_LOGGED });
    assert.equal(n.status, 'ok');
    kept(n);
  });
});
