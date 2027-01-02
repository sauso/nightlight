import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs, makeChild, makeCamera } from './helpers/harness.js';

useTempDataDir();
const { default: db } = await import('../src/db.js');
const { shouldHold, HOLD_CAP_MS, _reset, _state: holdState } = await import('../src/lib/alertHold.js');
const { PUTDOWN_LOOKBACK_MS, PUTDOWN_LATEST_MS, PUTDOWN_LATE_MS, NO_PUTDOWN_QUIET_FROM_MS } = await import('../src/lib/putDown.js');
const { _state, handleMinute, stopWakeWatcher, _setLiveNightProviderForTest } = await import('../src/lib/wakeWatcher.js');
const { childWindowKeyNow, currentNightDate } = await import('../src/lib/sleepAnalysis.js');

// Settings timezone is the default UTC. Every test pins the clock: the countdown is measured from the
// window start, so a real clock would make the verdict depend on when the suite runs.
const BEDTIME = Date.parse('2026-10-31T19:00:00Z');
const MIN = 60 * 1000;
const at = (minAfterBedtime) => BEDTIME + minAfterBedtime * MIN;
const clock = (ms) => mock.timers.setTime(ms);
const ask = (cameraId, minAfterBedtime) => { clock(at(minAfterBedtime)); return shouldHold({ id: cameraId }); };
const flag = (id, on) => db.prepare('UPDATE children SET hold_alerts_until_asleep = ? WHERE id = ?').run(on, id);
const track = (id, on) => db.prepare('UPDATE children SET track_sleep = ? WHERE id = ?').run(on, id);
const window_ = (id, start, end) => db.prepare('UPDATE children SET sleep_window_start = ?, sleep_window_end = ? WHERE id = ?').run(start, end, id);
const transition = (cameraId, ms, { type = 'into_bed', verdict = null } = {}) => db
  .prepare('INSERT INTO bed_transitions (camera_id, type, created_at, verdict) VALUES (?, ?, ?, ?)')
  .run(cameraId, type, new Date(ms).toISOString().slice(0, 19).replace('T', ' '), verdict);

before(() => {
  makeChild(db, { id: 'a', start: '19:00', end: '07:00' });
  makeChild(db, { id: 'b', start: '19:00', end: '07:00' });
  makeCamera(db, { id: 'ca', childId: 'a' });
  makeCamera(db, { id: 'ca2', childId: 'a' });
  makeCamera(db, { id: 'cb', childId: 'b' });
  makeCamera(db, { id: 'none' });
});
beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: new Date(BEDTIME) });
  _reset();
  _state().clear();
  db.prepare('DELETE FROM bed_transitions').run();
  db.prepare('DELETE FROM naps').run();
  db.prepare("UPDATE settings SET timezone = 'UTC' WHERE id = 'app'").run();
  db.prepare('UPDATE cameras SET disabled = 0').run();
  for (const id of ['a', 'b']) { window_(id, '19:00', '07:00'); flag(id, 0); track(id, 1); }
});
after(() => { mock.timers.reset(); db.close(); cleanupTempDataDirs(); });

test('the durations are the chosen ones', () => {
  assert.equal(HOLD_CAP_MS, 45 * MIN);
  assert.equal(PUTDOWN_LOOKBACK_MS, 60 * MIN);
  assert.equal(PUTDOWN_LATEST_MS, 90 * MIN);
  assert.equal(PUTDOWN_LATE_MS, 180 * MIN);
  assert.equal(NO_PUTDOWN_QUIET_FROM_MS, 120 * MIN);
});

test('#919 off by default, missing child and deleted child allow alerts', () => {
  assert.equal(shouldHold({ id: 'ca' }), false);
  assert.equal(shouldHold({ id: 'none' }), false);
  assert.equal(shouldHold({}), false);
  assert.equal(shouldHold({ id: 'deleted' }), false);
});

// The 2026-12-31 evening, moved to a 19:00 bedtime: noise in an empty room before bedtime, the put-down
// 78 minutes later. The old clock ran out at +41 and sent the put-down to the phone.
test('noise before the put-down does not start the countdown', () => {
  flag('a', 1);
  assert.equal(ask('ca', -4), true);
  assert.equal(ask('ca', 48), true, 'more than 45 min after the first noise, still no put-down');
  assert.equal(ask('ca', 78), true, 'the put-down itself, before it is logged');
  transition('ca', at(78));
  assert.equal(ask('ca', 79), true);
  assert.equal(ask('ca', 122), true);
  assert.equal(ask('ca', 123), false, '45 min after the put-down');
});

test('a put-down counts down 45 minutes, boundary released', () => {
  flag('a', 1);
  transition('ca', at(10));
  clock(at(10));
  assert.equal(shouldHold({ id: 'ca' }, at(55) - 1), true);
  assert.equal(shouldHold({ id: 'ca' }, at(55)), false);
});

test('no put-down seen: alerts are released at bedtime + 2 h 15', () => {
  flag('a', 1);
  clock(at(100));
  assert.equal(shouldHold({ id: 'ca' }, at(135) - 1), true);
  assert.equal(shouldHold({ id: 'ca' }, at(135)), false);
});

test('a later put-down restarts the countdown, even after it ran out', () => {
  flag('a', 1);
  transition('ca', at(0));
  assert.equal(ask('ca', 50), false);
  transition('ca', at(60));
  assert.equal(ask('ca', 61), true);
  assert.equal(ask('ca', 105), false);
});

// #1393: a late bedtime. One past night: put down at +158, after the backstop had already released at +135.
test('a late first put-down holds again, up to bedtime + 3 h', () => {
  flag('a', 1);
  assert.equal(ask('ca', 150), false, 'no put-down yet: released by the backstop');
  transition('ca', at(158));
  assert.equal(ask('ca', 159), true);
  assert.equal(ask('ca', 202), true);
  assert.equal(ask('ca', 203), false);
});

test('the late range: the first one counts, one after bedtime + 3 h does not', () => {
  flag('a', 1);
  transition('ca', at(100));
  transition('ca', at(170)); // a parent in again later: must not silence alerts again
  assert.equal(ask('ca', 144), true);
  assert.equal(ask('ca', 145), false, 'counted from the first, at +100');
  assert.equal(ask('ca', 171), false);
  db.prepare('DELETE FROM bed_transitions').run();
  transition('ca', at(181));
  assert.equal(ask('ca', 182), false);
  db.prepare('DELETE FROM bed_transitions').run();
  transition('ca', at(180));
  assert.equal(ask('ca', 182), true);
});

test('a later put-down does not restart a countdown once one was seen in the early range', () => {
  flag('a', 1);
  transition('ca', at(10));
  transition('ca', at(100));
  assert.equal(ask('ca', 101), false, 'the 1 a.m. kind of visit: ran out at +55, stays out');
});

test('the range: a put-down up to 60 minutes early counts from the gate, an older one does not count', () => {
  flag('a', 1);
  transition('ca', at(-60));
  assert.equal(ask('ca', 39), true, 'counts from bedtime - 5, so held until +40');
  assert.equal(ask('ca', 40), false);
  db.prepare('DELETE FROM bed_transitions').run();
  transition('ca', at(-61));
  assert.equal(ask('ca', 41), true);
});

test('only the child’s sleep camera, into_bed, not marked wrong', () => {
  flag('a', 1);
  transition('cb', at(0));
  transition('none', at(0));
  transition('ca', at(0), { type: 'out_of_bed' });
  transition('ca', at(0), { verdict: 'wrong' });
  transition('ca2', at(0));
  assert.equal(ask('ca', 46), true, 'none of these is a put-down, the second camera included (#1393)');
  db.prepare("UPDATE cameras SET disabled = 1 WHERE id = 'ca'").run(); // ca2 is now the sleep camera
  assert.equal(ask('ca2', 46), false);
  db.prepare('UPDATE cameras SET disabled = 0').run();
  db.prepare("UPDATE bed_transitions SET verdict = 'correct' WHERE camera_id = 'ca' AND type = 'into_bed'").run();
  assert.equal(ask('ca', 46), false);
});

test('a countdown that ran out stays out if the clock steps back', () => {
  flag('a', 1);
  transition('ca', at(0));
  assert.equal(ask('ca', 45), false);
  assert.equal(ask('ca', 20), false);
});

test('a restart does not start a fresh countdown', () => {
  flag('a', 1);
  transition('ca', at(0));
  assert.equal(ask('ca', 20), true);
  _reset();
  assert.equal(ask('ca', 45), false);
});

test('each child counts from its own put-down', () => {
  flag('a', 1); flag('b', 1);
  transition('ca', at(0));
  transition('cb', at(30));
  assert.equal(ask('ca', 50), false);
  assert.equal(ask('cb', 50), true);
});

test('#919 asleep releases at once', () => {
  flag('a', 1);
  assert.equal(ask('ca', 5), true);
  _state().set('ca', { asleep: true, window: childWindowKeyNow('a'), childId: 'a' });
  assert.equal(ask('ca', 6), false);
});

test('a persistent live onset releases the hold', () => {
  flag('a', 1);
  clock(at(30));
  const send = (ms) => handleMinute({ cameraId: 'ca', bucketStart: new Date(ms).toISOString().slice(0, 19).replace('T', ' '), motionPeak: 1, soundPeak: 0 });
  _setLiveNightProviderForTest((_id, _date, asOf) => ({ in_progress: true, analysis_camera_id: 'ca',
    onset_at: new Date(at(20)).toISOString(), as_of: new Date(asOf).toISOString(),
    window_start: new Date(childWindowKeyNow('a')).toISOString() }));
  try {
    assert.equal(shouldHold({ id: 'ca' }), true);
    send(at(28));
    assert.equal(shouldHold({ id: 'ca' }), true);
    send(at(29));
    assert.equal(shouldHold({ id: 'ca' }), false);
    assert.equal(_state().get('ca').asleep, true);
  } finally { stopWakeWatcher(); _setLiveNightProviderForTest(null); }
});

test('#919 outside the gate holds indefinitely without a countdown', () => {
  window_('b', '09:00', '23:00');
  flag('a', 1); flag('b', 1);
  clock(Date.parse('2026-10-31T10:00:00Z'));
  _state().set('cb', { asleep: true, window: childWindowKeyNow('b'), childId: 'b' });
  assert.equal(shouldHold({ id: 'ca' }), true);
  assert.equal(shouldHold({ id: 'ca' }, at(8 * 60)), true);
  assert.equal(holdState().has('a'), false, 'no countdown outside the window');
  assert.equal(shouldHold({ id: 'cb' }), false, 'asleep child may alert');
  assert.equal(shouldHold({ id: 'none' }), false, 'unassigned camera may alert');
  flag('a', 0);
  assert.equal(shouldHold({ id: 'ca' }), false, 'flag off allows the same child');
  flag('a', 1);
  track('a', 0);
  assert.equal(shouldHold({ id: 'ca' }), false, 'Track sleep off allows alerts');
});

test('#919 reads the camera’s child assignment fresh', () => {
  flag('a', 1);
  const stale = { id: 'none', child_id: 'a' };
  assert.equal(shouldHold(stale), false);
  db.prepare("UPDATE cameras SET child_id = 'a' WHERE id = 'none'").run();
  try { assert.equal(shouldHold(stale), true); }
  finally { db.prepare("UPDATE cameras SET child_id = NULL WHERE id = 'none'").run(); }
});

// #602: a window opening 00:00-00:04 has its 5-minute lead on the previous calendar day. The countdown
// must be measured from that night's start (tomorrow's date), not today's.
test('#602 a 00:02 window holds from its lead before midnight on one night across midnight', () => {
  window_('a', '00:02', '07:00');
  flag('a', 1);
  const start = Date.parse('2026-11-01T00:02:00Z');
  transition('ca', start - 4 * MIN);
  clock(start - 5 * MIN);
  assert.equal(currentNightDate('a'), null);
  assert.equal(childWindowKeyNow('a'), start);
  assert.equal(shouldHold({ id: 'ca' }), true);
  clock(start + 40 * MIN);
  assert.equal(childWindowKeyNow('a'), start);
  assert.equal(shouldHold({ id: 'ca' }), true);
  clock(start + 41 * MIN);
  assert.equal(shouldHold({ id: 'ca' }), false);
});

test('#919 a new night has a new countdown', () => {
  flag('a', 1);
  transition('ca', at(0));
  assert.equal(ask('ca', 60), false);
  assert.equal(ask('ca', 24 * 60), true);
});

test('#922 a nearly continuous window holds the next night after its old latch', () => {
  window_('a', '00:02', '23:52');
  flag('a', 1);
  clock(Date.parse('2026-11-01T23:54:00Z'));
  const oldKey = childWindowKeyNow('a');
  _state().set('ca', { asleep: true, window: oldKey, childId: 'a' });
  assert.equal(shouldHold({ id: 'ca' }), false);
  clock(Date.parse('2026-11-01T23:58:00Z'));
  assert.notEqual(childWindowKeyNow('a'), oldKey);
  assert.equal(shouldHold({ id: 'ca' }), true);
});

test('#919 an internal database failure allows the alert', () => {
  flag('a', 1);
  const original = db.prepare;
  db.prepare = () => { throw new Error('private detail'); };
  try { assert.equal(shouldHold({ id: 'ca' }), false); }
  finally { db.prepare = original; }
});

// #1412: while a nap runs, sound alerts come through the hold; motion alerts do not. BEDTIME is 19:00 UTC.
const sqlTime = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const nap = (childId, startMs, endMs = null) => db.prepare('INSERT INTO naps (id, child_id, started_at, ended_at) VALUES (?, ?, ?, ?)')
  .run(`nap-${childId}-${startMs}`, childId, sqlTime(startMs), endMs === null ? null : sqlTime(endMs));
const sound = (cameraId, ms) => { clock(ms); return shouldHold({ id: cameraId }, ms, 'sound'); };
const motion = (cameraId, ms) => { clock(ms); return shouldHold({ id: cameraId }, ms); };
const HOUR = 60 * MIN;

test('#1412 a running nap lets sound through and still holds motion, for that child only', () => {
  flag('a', 1); flag('b', 1);
  const noon = at(-7 * 60);
  assert.equal(sound('ca', noon), true, 'no nap: a daytime cry is held');
  nap('a', noon);
  assert.equal(sound('ca', noon + MIN), false);
  assert.equal(motion('ca', noon + MIN), true);
  assert.equal(sound('cb', noon + MIN), true, 'the other child is not napping');
  assert.equal(holdState().size, 0, 'no countdown is started');
});

test('#1412 a nap that is over lets nothing through', () => {
  flag('a', 1);
  const noon = at(-7 * 60);
  nap('a', noon, noon + HOUR);
  assert.equal(sound('ca', noon + 30 * MIN), true);
  assert.equal(sound('ca', noon + 2 * HOUR), true);
});

test('#1412 a running nap stops counting after 6 hours', () => {
  flag('a', 1);
  const start = at(-12 * 60);
  nap('a', start);
  assert.equal(sound('ca', start + 6 * HOUR - 1000), false);
  assert.equal(sound('ca', start + 6 * HOUR), true);
});

test('#1412 a running nap stops counting when bedtime comes, 5 minutes before the window', () => {
  flag('a', 1);
  nap('a', at(-120));
  assert.equal(sound('ca', at(-5) - 1000), false);
  assert.equal(sound('ca', at(-5)), true);
  assert.equal(sound('ca', at(30)), true);
});

test('#1412 a window that opened and closed during the nap still ends it; one that opened before the nap does not', () => {
  flag('a', 1);
  window_('a', '13:00', '13:30');
  nap('a', at(-7 * 60)); // noon
  assert.equal(sound('ca', at(-7 * 60 + 50)), false);
  assert.equal(sound('ca', at(-5 * 60)), true, '14:00, the window closed at 13:30');
  db.prepare('DELETE FROM naps').run();
  nap('a', at(-7 * 60 + 65)); // 13:05, inside the window
  assert.equal(sound('ca', at(-5 * 60)), false);
});

test('#1412 bedtime is read in the home timezone, also when its date is not the UTC date', () => {
  flag('a', 1);
  for (const [tz, bedtime] of [['Pacific/Kiritimati', '2026-10-31T05:00:00Z'], ['Pacific/Pago_Pago', '2026-11-01T06:00:00Z']]) { // UTC+14, UTC-11
    db.prepare('DELETE FROM naps').run();
    db.prepare("UPDATE settings SET timezone = ? WHERE id = 'app'").run(tz);
    const bed = Date.parse(bedtime);
    nap('a', bed - 2 * HOUR);
    assert.equal(sound('ca', bed - 6 * MIN), false, tz);
    assert.equal(sound('ca', bed - 5 * MIN), true, tz);
  }
});

test('#1412 a failed nap check allows the alert', () => {
  flag('a', 1);
  const noon = at(-7 * 60);
  const original = db.prepare;
  db.prepare = function (sql) { if (/FROM naps/.test(sql)) throw new Error('private detail'); return original.call(this, sql); };
  try { assert.equal(sound('ca', noon), false); }
  finally { db.prepare = original; }
});
