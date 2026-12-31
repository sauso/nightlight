// #1394 step 3a: the slow room level recorded for sleep tracking, beside the old sound figures. Two halves: the pure
// rule (sleepSoundLevel.js), and the tracker that stores it, which must not change one old value, payload or row.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs, makeCamera, makeUser, makeSession, signToken, mountRouter, call } from './helpers/harness.js';

useTempDataDir();

const { default: db } = await import('../src/db.js');
const at = await import('../src/lib/activityTracker.js');
const { createSoundAnalyser, marginDb } = await import('../src/lib/soundBaseline.js');
const { slowFloor, summariseMinute, encodeLevels, decodeLevels, EVIDENCE_SQL } = await import('../src/lib/sleepSoundLevel.js');

const NEW = ['sound_db_floor', 'sound_db_p10', 'sound_db_hist', 'sound_silent_windows'];
const MIN = 60_000;
const M = Date.UTC(2026, 8, 29, 19, 0, 0);
const label = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
const rowsOf = (cam) => db.prepare('SELECT * FROM activity_samples WHERE camera_id = ? ORDER BY id').all(cam);
const rep = (n, v) => new Array(n).fill(v);

before(() => {
  makeCamera(db, { id: 'cam-1', name: 'One' });
  makeCamera(db, { id: 'cam-2', name: 'Two' });
});
after(() => { at.stopActivityTracker(); db.close(); cleanupTempDataDirs(); });
beforeEach(() => {
  at._resetActivityTrackerForTests();
  db.prepare('DELETE FROM activity_samples').run();
});

// One minute of windows at `levels` (dBFS), received evenly from `start`, then written (7 s grace passed).
function minute(cam, start, levels) {
  levels.forEach((db_, i) => at.recordSound(cam, 0, start + Math.floor((i * MIN) / levels.length), db_));
  at.flushActivity(start + MIN + 8000);
}
// Deterministic spread of +-1.5 dB, so nothing here depends on every window being identical.
const spread = (i) => ((i * 7) % 13) / 4 - 1.5;
const quietMinute = () => Array.from({ length: 300 }, (_, i) => -60 + spread(i));
const ev = (p10, audible = 300) => ({ p10, audible });

// --- the rule ----------------------------------------------------------------------------------------------------

test('#1394 an hour of crying with short pauses barely moves the floor', () => {
  // 1.4 s cycle: 5 windows of cry 15 dB up, 2 near the room's level (a breath). A synthetic cry, not a recorded one.
  const cry = Array.from({ length: 300 }, (_, i) => (i % 7 < 2 ? -60 : -45) + spread(i));
  const quiet = summariseMinute(quietMinute(), 0);
  const crying = summariseMinute(cry, 0);
  const before_ = slowFloor(rep(60, ev(quiet.p10)));
  const after_ = slowFloor(rep(60, ev(crying.p10)));
  assert.ok(Math.abs(after_ - before_) < 2, `floor went from ${before_} to ${after_}`);
});

test('#1394 a fan is learned at minute 46 and forgotten at minute 15', () => {
  const mix = (oldN, old, now) => slowFloor([...rep(oldN, ev(old)), ...rep(60 - oldN, ev(now))]);
  assert.equal(mix(15, -60, -50), -60, '45 minutes of fan');
  assert.equal(mix(14, -60, -50), -50, '46 minutes of fan');
  assert.equal(mix(46, -50, -60), -50, '14 minutes after it stops');
  assert.equal(mix(45, -50, -60), -60, '15 minutes after it stops');
});

test('#1394 fewer than 15 usable minutes give no floor, however many windows they hold', () => {
  assert.equal(slowFloor([]), null);
  assert.equal(slowFloor(rep(14, ev(-60, 600))), null, 'catch-up bursts cannot stand in for minutes');
  assert.equal(slowFloor(rep(15, ev(-60))), -60);
});

test('#1394 sparse minutes give no floor until 12 minutes of sound were heard', () => {
  assert.equal(slowFloor(rep(15, ev(-60, 150))), null, '15 half-heard minutes are 7.5 minutes of sound');
  assert.equal(slowFloor(rep(23, ev(-60, 150))), null);
  assert.equal(slowFloor(rep(24, ev(-60, 150))), -60, '24 x 150 = 3600 windows');
});

test('#1394 a minute with under 150 audible windows is not evidence, but its histogram is kept', () => {
  assert.equal(summariseMinute(rep(149, -60), 151).p10, null);
  assert.ok(summariseMinute(rep(149, -60), 151).hist);
  assert.equal(summariseMinute(rep(150, -60), 150).p10, -60);
});

test('#1394 the histogram gives back every count, at the edges of 16-bit audio too', () => {
  const quietest = 20 * Math.log10(Math.sqrt(1 / 1600) / 32768); // one sample of 1 in a window: about -122.3 dBFS
  const levels = [quietest, 0, ...rep(700, -60.4), -60, -59.1];
  assert.deepEqual(decodeLevels(encodeLevels(levels)), [
    { db: -123, count: 1 }, { db: -61, count: 700 }, { db: -60, count: 2 }, { db: 0, count: 1 },
  ]);
  assert.equal(encodeLevels([]), null);
  assert.deepEqual(decodeLevels(null), []);
});

// --- what the tracker stores -------------------------------------------------------------------------------------

test('#1394 a silent window is counted, and is never evidence of a level', () => {
  minute('cam-1', M, [...rep(150, -60), ...rep(150, -Infinity)]);
  minute('cam-1', M + MIN, rep(300, -Infinity));
  const [half, muted] = rowsOf('cam-1');
  assert.equal(half.sound_silent_windows, 150);
  assert.equal(half.sound_db_p10, -60);
  assert.deepEqual(decodeLevels(half.sound_db_hist), [{ db: -60, count: 150 }]);
  assert.deepEqual([muted.sound_silent_windows, muted.sound_db_p10, muted.sound_db_hist], [300, null, null]);
});

test('#1394 a minute without sound stores NULL in all four columns, not 0', () => {
  at.recordMotion('cam-1', 0, null, M);
  at.flushActivity(M + MIN + 8000);
  const [r] = rowsOf('cam-1');
  assert.deepEqual(NEW.map((c) => r[c]), [null, null, null, null]);
});

test('#1394 the floor continues from the stored rows after a restart', () => {
  for (let i = 0; i < 15; i++) {
    if (i === 14) at._resetActivityTrackerForTests(); // a new process
    minute('cam-1', M + i * MIN, rep(300, -60));
  }
  assert.deepEqual(rowsOf('cam-1').map((r) => r.sound_db_floor), [...rep(14, null), -60]);
});

test('#1394 only this camera\'s last 60 minutes, none labelled later, set the floor', () => {
  const plant = db.prepare(`INSERT INTO activity_samples (camera_id, bucket_start, sound_windows, sound_silent_windows, sound_db_p10)
    VALUES (?, ?, 300, 0, -90)`);
  for (let i = 1; i <= 30; i++) {
    plant.run('cam-1', label(M + (14 + i) * MIN)); // after the minute under test: a clock that ran ahead
    plant.run('cam-1', label(M + 14 * MIN - (59 + i) * MIN)); // an hour or more before it
    plant.run('cam-2', label(M + 14 * MIN - i * MIN));
  }
  for (let i = 0; i < 15; i++) minute('cam-1', M + i * MIN, rep(300, -60));
  assert.equal(rowsOf('cam-1').at(-1).sound_db_floor, -60);
});

test('#1394 after a clock set back, every stored floor can be worked out again from the rows', () => {
  for (let i = 0; i < 40; i++) minute('cam-1', M + i * MIN, rep(300, -60 + (i % 5)));
  for (let i = 0; i < 40; i++) minute('cam-1', M + (10 + i) * MIN, rep(300, -40 + (i % 5))); // 30 minutes back
  const rows = rowsOf('cam-1');
  assert.equal(rows.length, 80);
  const evidence = db.prepare(EVIDENCE_SQL);
  const replay = (r, id) => {
    const t = Date.parse(`${r.bucket_start.replace(' ', 'T')}Z`);
    return slowFloor([...evidence.all('cam-1', label(t - 60 * MIN), r.bucket_start, id), ev(r.sound_db_p10)]);
  };
  assert.deepEqual(rows.map((r) => replay(r, r.id)), rows.map((r) => r.sound_db_floor));
  // The fixture is hostile: by label alone, the rows written later would change the answer.
  assert.notDeepEqual(rows.map((r) => replay(r, Number.MAX_SAFE_INTEGER)), rows.map((r) => r.sound_db_floor));
});

test('#1394 a clock set back many times cannot make the past hour unbounded, and a replay still agrees', () => {
  const plant = db.prepare(`INSERT INTO activity_samples (camera_id, bucket_start, sound_windows, sound_silent_windows, sound_db_p10)
    VALUES ('cam-1', ?, 300, 0, ?)`);
  for (let i = 0; i < 240; i++) plant.run(label(M + 29 * MIN), -60);
  for (let i = 0; i < 300; i++) plant.run(label(M), -90); // written later, but labelled earlier: past the limit
  minute('cam-1', M + 30 * MIN, rep(300, -60));
  const r = rowsOf('cam-1').at(-1);
  assert.equal(r.sound_db_floor, -60);
  const args = ['cam-1', label(M - 30 * MIN), r.bucket_start, r.id];
  const past = db.prepare(EVIDENCE_SQL).all(...args);
  assert.equal(past.length, 240);
  assert.equal(slowFloor([...past, ev(r.sound_db_p10)]), r.sound_db_floor);
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${EVIDENCE_SQL}`).all(...args).map((p) => p.detail).join('; ');
  assert.match(plan, /idx_activity_samples_cam_time/, 'by the index, not a walk of the whole table');
  assert.doesNotMatch(plan, /TEMP B-TREE/, 'and it stops at the limit instead of sorting every row');
});

test('#1394 a minute that is never written stops collecting levels, and stores none rather than part of them', () => {
  const pour = (cam, n) => { for (let i = 0; i < n; i++) at.recordSound(cam, 1, M + (i % 60) * 1000, -60); };
  pour('cam-1', 3000);
  pour('cam-2', 3001);
  at.flushActivity(M + MIN + 8000);
  const [full] = rowsOf('cam-1');
  const [over] = rowsOf('cam-2');
  assert.equal(full.sound_db_p10, -60);
  assert.deepEqual(NEW.map((c) => over[c]), [null, null, null, null]);
  assert.equal(over.sound_windows, 3001, 'the old figures are as before');
});

test('#1394 a window without a usable level drops the minute\'s level, so its counts always add up', () => {
  minute('cam-1', M, [...rep(299, -60), NaN]);
  const [r] = rowsOf('cam-1');
  assert.deepEqual([r.sound_windows, ...NEW.map((c) => r[c])], [300, null, null, null, null]);
});

test('#1394 the alert settings change the old figures and not the new ones', () => {
  const results = [[1, 4], [50, 4], [100, 4], [50, 0], [50, 30]].map(([sensitivity, confirmS]) => {
    at._resetActivityTrackerForTests();
    db.prepare('DELETE FROM activity_samples').run();
    const a = createSoundAnalyser({ margin: marginDb(sensitivity), trailN: Math.max(3, confirmS * 5), cooldownMs: 120_000 });
    for (let m = 0; m < 20; m++) {
      for (let i = 0; i < 300; i++) {
        const t = M + m * MIN + i * 200;
        const rms = (m >= 16 ? -52 : -60) + spread(i);
        const r = a.push(rms, t, t);
        if (r.recordDb !== null) at.recordSound('cam-1', r.recordDb, t, rms);
      }
      at.flushActivity(M + (m + 1) * MIN + 8000);
    }
    return rowsOf('cam-1');
  });
  const pick = (rows, cols) => rows.map((r) => cols.map((c) => r[c]));
  for (const rows of results) assert.deepEqual(pick(rows, NEW), pick(results[0], NEW));
  assert.ok(results[0].at(-1).sound_db_floor < -58, 'and there is a floor to compare');
  assert.notDeepEqual(pick(results[0], ['sound_peak']), pick(results[1], ['sound_peak']), 'the old figure does depend on them');
});

// --- nothing else changes ----------------------------------------------------------------------------------------

// The same awkward stream, with and without the level: noise, silence, motion, a minute with no sound, a small clock
// step back (samples clamped), and a big one (minutes stored twice).
const MARK = -33.25;
function awkwardStream(withLevel) {
  at._resetActivityTrackerForTests();
  db.prepare('DELETE FROM activity_samples').run();
  const told = [];
  const stop = at.onMinuteFlushed((p) => told.push(p));
  const send = (over, t, level) => (withLevel ? at.recordSound('cam-1', over, t, level) : at.recordSound('cam-1', over, t));
  const run = (from, minutes) => {
    for (let t = from; t < from + minutes * MIN; t += 1000) {
      const s = (t - M) / 1000;
      if (Math.floor(s / 60) !== 2) send(s % 9, t, s % 11 === 0 ? -Infinity : s % 5 === 2 ? MARK : -60 + (s % 9));
      if (s % 3 === 0) at.recordMotion('cam-1', (s % 4) / 10, null, t);
      at.flushActivity(t);
    }
  };
  try {
    run(M, 5);
    at.flushActivity(M + 5 * MIN); // the fifth minute is closed
    run(M + 4.5 * MIN, 3); // 30 s back, into it
    run(M + 1 * MIN, 3); // over 5 minutes back
    at.flushActivity(M + 20 * MIN, { all: true });
  } finally { stop(); }
  const strip = ({ id, created_at, ...r }) => Object.fromEntries(Object.entries(r).filter(([c]) => !NEW.includes(c)));
  const rows = rowsOf('cam-1');
  return { old: { rows: rows.map(strip), told, counters: at.activityCounters('cam-1') }, rows };
}

test('#1394 the level changes no old column, row, listener payload or counter', () => {
  const plain = awkwardStream(false);
  const levelled = awkwardStream(true);
  assert.deepEqual(levelled.old, plain.old);
  assert.ok(plain.old.counters.clamped > 0 && plain.old.counters.rebaselined > 0, 'both clock steps were exercised');
  assert.ok(levelled.rows.some((r) => r.sound_db_hist) && plain.rows.every((r) => NEW.every((c) => r[c] === null)));
});

test('#1394 a failure while noting a window never reaches the caller, and costs only the new columns', (t) => {
  const plain = awkwardStream(false);
  const real = Number.isFinite;
  let thrown = 0;
  t.mock.method(Number, 'isFinite', (v) => {
    if (v === MARK) { thrown++; throw new Error('planted'); }
    return real(v);
  });
  const broken = awkwardStream(true); // a throw here would reach the sound detector's data handler, before its alert check
  assert.ok(thrown > 0, 'the failure was reached');
  assert.deepEqual(broken.old, plain.old);
  assert.ok(broken.rows.every((r) => NEW.every((c) => r[c] === null)), 'a part-counted minute is not stored as a whole one');
});

test('#1394 a failure while summing up a minute still writes the old row', (t) => {
  const plain = awkwardStream(false);
  const alloc = t.mock.method(Buffer, 'alloc', () => { throw new Error('planted'); });
  const broken = awkwardStream(true);
  assert.ok(alloc.mock.callCount() > 0, 'the failure was reached');
  alloc.mock.restore();
  assert.deepEqual(broken.old, plain.old);
  assert.ok(broken.rows.every((r) => NEW.every((c) => r[c] === null)));
});

test('#1394 the activity history answer has the same fields as before', async () => {
  const { default: camerasRouter } = await import('../src/routes/cameras.js');
  const user = makeUser(db);
  const id = user?.id ?? 'u-admin';
  const sid = makeSession(db, id);
  minute('cam-1', Math.floor(Date.now() / MIN) * MIN - 5 * MIN, rep(300, -60));
  const server = await mountRouter('/api/cameras', camerasRouter);
  try {
    const res = await call(`${server.url}/api/cameras/cam-1/activity-history?hours=1`, { token: signToken({ id, role: 'admin', sid }) });
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body.samples[0]),
      ['t', 'motion_level', 'motion_peak', 'sound_level', 'sound_peak', 'motion_frames', 'sound_windows']);
  } finally { await server.close(); }
});
