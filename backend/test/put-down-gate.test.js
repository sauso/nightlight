// #1393: the wake watcher must not call a child asleep in a bed they have not been put into.
import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs, makeChild, makeCamera } from './helpers/harness.js';

useTempDataDir();
const { default: db } = await import('../src/db.js');
const { handleMinute, isChildAsleep, startWakeWatcher, stopWakeWatcher, _state, _setLiveNightProviderForTest } = await import('../src/lib/wakeWatcher.js');
const { shouldHold, _reset } = await import('../src/lib/alertHold.js');
const { canSeePutDown, nightPutDown, mainCameraId } = await import('../src/lib/putDown.js');
const { childWindowKeyNow } = await import('../src/lib/sleepAnalysis.js');

// Default timezone is UTC. Every test pins the clock: each rule is measured from the window start.
const BEDTIME = Date.parse('2026-10-31T19:00:00Z');
const MIN = 60 * 1000;
const at = (m) => BEDTIME + m * MIN;
const sql = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const ZONE = JSON.stringify([{ x: 0.1, y: 0.1, w: 0.5, h: 0.5 }]);

// Deliver the minute that STARTS `m` minutes after bedtime; the watcher hears it at its end.
function minute(m, { camera = 'bed', motion = 0 } = {}) {
  mock.timers.setTime(at(m + 1));
  handleMinute({ cameraId: camera, bucketStart: sql(at(m)), motionPeak: motion, soundPeak: 0 });
}
const quiet = (from, to, opts) => { for (let m = from; m < to; m++) minute(m, opts); };
const putDown = (m, camera = 'bed') => db
  .prepare("INSERT INTO bed_transitions (camera_id, type, created_at) VALUES (?, 'into_bed', ?)").run(camera, sql(at(m)));
const armed = (camera = 'bed') => _state().get(camera)?.asleep === true;
const zone = (value) => db.prepare("UPDATE cameras SET detect_zone = ? WHERE id = 'bed'").run(value);
const live = (onsetMin, m) => ({
  in_progress: true, analysis_camera_id: 'bed', onset_at: sql(at(onsetMin)),
  window_start: new Date(childWindowKeyNow('a')).toISOString(), as_of: sql(at(m + 1)),
});

before(() => {
  makeChild(db, { id: 'a', start: '19:00', end: '07:00' });
  makeChild(db, { id: 'b', start: '19:00', end: '07:00' });
  makeCamera(db, { id: 'bed', childId: 'a' });
  makeCamera(db, { id: 'room', childId: 'a' });
  db.prepare("UPDATE cameras SET sort_order = 1 WHERE id = 'room'").run();
});
beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: new Date(BEDTIME) });
  stopWakeWatcher();
  _state().clear();
  _reset();
  _setLiveNightProviderForTest(() => null);
  db.prepare('DELETE FROM bed_transitions').run();
  db.prepare('DELETE FROM wake_asleep_latch').run();
  db.prepare("UPDATE cameras SET child_id = 'a', disabled = 0").run();
  db.prepare("UPDATE children SET track_sleep = 1, hold_alerts_until_asleep = 1").run();
  zone(ZONE);
});
after(() => { stopWakeWatcher(); mock.timers.reset(); db.close(); cleanupTempDataDirs(); });

test('a quiet empty room is not a sleeping child, and alerts stay held', () => {
  quiet(0, 60);
  assert.equal(armed(), false);
  assert.equal(isChildAsleep('a'), false);
  assert.equal(shouldHold({ id: 'bed' }), true);
});

test('after the put-down, only the quiet minutes that follow it count', () => {
  quiet(0, 40);
  putDown(40.5);
  quiet(40, 55);
  assert.equal(armed(), false, 'the minute the put-down happened in does not count: 14 so far');
  minute(55);
  assert.equal(armed(), true);
});

test('with no put-down, quiet counts from bedtime + 2 h: armed no earlier than + 2 h 15', () => {
  quiet(0, 134);
  assert.equal(armed(), false);
  minute(134);
  assert.equal(armed(), true);
});

test('a camera with no usable bed zone cannot see a put-down, so nothing waits for one', () => {
  for (const value of [null, 'not json', JSON.stringify([{ x: 0, y: 0, w: 1, h: 1 }])]) {
    stopWakeWatcher(); _state().clear(); db.prepare('DELETE FROM wake_asleep_latch').run();
    zone(value);
    assert.equal(canSeePutDown('bed'), false, String(value));
    quiet(0, 15);
    assert.equal(armed(), true, String(value));
  }
  zone(ZONE);
  assert.equal(canSeePutDown('bed'), true);
});

test('a live onset does not arm before a put-down, or when it is older than the put-down', () => {
  _setLiveNightProviderForTest((_c, _d, atMs) => live(0, (atMs - BEDTIME) / MIN - 1));
  for (const m of [5, 6, 7]) { minute(m); assert.equal(armed(), false, 'no put-down seen, not even for one minute'); }
  putDown(8.5);
  minute(9, { motion: 0.5 }); minute(10, { motion: 0.5 }); minute(11, { motion: 0.5 });
  assert.equal(armed(), false, 'onset at +0 is the empty bed');
});

test('a live onset at or after the put-down arms', () => {
  putDown(8.5);
  _setLiveNightProviderForTest((_c, _d, atMs) => live(8, (atMs - BEDTIME) / MIN - 1));
  minute(10, { motion: 0.5 });
  minute(11, { motion: 0.5 });
  assert.equal(armed(), true, 'the onset minute is the put-down minute');
});

test('a first put-down drops a latch made without one, at once for the alert hold', () => {
  quiet(0, 135);
  assert.equal(isChildAsleep('a'), true);
  putDown(158);
  mock.timers.setTime(at(158) + 6000);
  assert.equal(isChildAsleep('a'), false, 'before any further minute arrives');
  assert.equal(shouldHold({ id: 'bed' }), true);
  minute(158, { motion: 0.5 });
  assert.equal(armed(), false);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM wake_asleep_latch').get().n, 0);
  quiet(159, 174);
  assert.equal(armed(), true);
  assert.equal(isChildAsleep('a'), true, 'armed with a put-down: the same one does not drop it again');
});

test('a latch made with a put-down survives a later visit', () => {
  putDown(0);
  quiet(1, 16);
  assert.equal(isChildAsleep('a'), true);
  putDown(120);
  assert.equal(isChildAsleep('a'), true);
});

test('after a restart the latch still knows whether a put-down was seen', () => {
  quiet(0, 135);
  stopWakeWatcher(); _state().clear();
  startWakeWatcher();
  assert.equal(isChildAsleep('a'), true);
  putDown(150);
  assert.equal(isChildAsleep('a'), false);
  stopWakeWatcher(); _state().clear();
  db.prepare('DELETE FROM bed_transitions').run();
  putDown(100);
  db.prepare('UPDATE wake_asleep_latch SET had_putdown = 1').run();
  startWakeWatcher();
  assert.equal(isChildAsleep('a'), true);
});

test('only the sleep camera says the child is asleep', () => {
  assert.equal(mainCameraId('a'), 'bed');
  putDown(0);
  quiet(1, 16, { camera: 'room' });
  assert.equal(armed('room'), true);
  assert.equal(isChildAsleep('a'), false);
  assert.equal(shouldHold({ id: 'bed' }), true);
  assert.equal(nightPutDown('room', childWindowKeyNow('a')), null);
});

test('a latch armed without the gate does not count when the sleep camera becomes one that has it', () => {
  zone(null); // the sleep camera cannot see a put-down, so nothing is gated
  quiet(0, 15, { camera: 'room' });
  assert.equal(armed('room'), true);
  db.prepare("UPDATE cameras SET detect_zone = ? WHERE id = 'room'").run(ZONE);
  db.prepare("UPDATE cameras SET disabled = 1 WHERE id = 'bed'").run();
  assert.equal(isChildAsleep('a'), false);
  assert.equal(shouldHold({ id: 'room' }), true);
  db.prepare("UPDATE cameras SET detect_zone = NULL WHERE id = 'room'").run();
});

test('#1366 a camera moved to another child mid-night does not take the asleep state with it', () => {
  zone(null);
  quiet(0, 15);
  assert.equal(isChildAsleep('a'), true);
  db.prepare("UPDATE cameras SET child_id = 'b' WHERE id = 'bed'").run();
  assert.equal(isChildAsleep('b'), false);
  minute(15, { motion: 0.5 });
  assert.equal(armed(), false);
  db.prepare("UPDATE cameras SET child_id = 'a' WHERE id = 'bed'").run();
});
