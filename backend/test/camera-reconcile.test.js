// #1400: the 5-minute camera check must act on the camera as it is NOW, not on a row read before its awaits. Drives the real
// reconcileCamera (lib/cameraReconcile.js) with fake collaborators; the row it reads is changed from inside each await,
// which is where a disable, delete or edit lands in production.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs, makeCamera } from './helpers/harness.js';

useTempDataDir();
const { default: db } = await import('../src/db.js');
const { reconcileCamera, reconcileCameras } = await import('../src/lib/cameraReconcile.js');
after(() => { db.close(); cleanupTempDataDirs(); });

// Every leg wanted and none running, so an undisturbed pass goes through all of these, in this order.
const ALL = ['check', 'write', 'main', 'sub', 'motion', 'onvif', 'sound', 'ring'];

// `during` = { step: change }: what happens to the row while that step is awaited. `calls` = [step, address the step was
// given]. A step's own await ends a turn later, as the real ones do.
function setup({ during = {}, ...overrides } = {}) {
  const state = { row: { id: 'c1', name: 'Cam', mediamtx_path: 'cam_c1', rtsp_url: 'old', disabled: 0, detect_sound_enabled: 1 } };
  const calls = [];
  const step = (name, result) => async (arg, address) => {
    calls.push([name, typeof arg === 'object' ? arg.rtsp_url : address]);
    await null;
    if (during[name]) state.row = during[name](state.row);
    return result;
  };
  const deps = {
    readCamera: (id) => (state.row?.id === id ? { ...state.row } : undefined),
    isPathConfiguredCorrectly: step('check', false),
    upsertPath: step('write'),
    isRunning: () => false,
    startTranscoder: step('main'),
    subConfigured: () => true,
    isSubRunning: () => false,
    startSubStream: step('sub'),
    reconcileMotionLeg: step('motion'),
    onvifMotionWanted: () => true,
    isOnvifMotion: () => false,
    startOnvifMotion: step('onvif'),
    stopOnvifMotion: step('onvif-stop'),
    isSoundDetecting: () => false,
    startSoundDetector: step('sound'),
    reconcileClipRing: (cam) => { calls.push(['ring', cam.rtsp_url]); },
    ...overrides,
  };
  return { deps, calls, steps: () => calls.map(([name]) => name) };
}

test('#1400 an undisturbed camera gets every leg it wants, and says its path was written', async () => {
  const { deps, steps } = setup();
  assert.equal(await reconcileCamera('c1', deps), true);
  assert.deepEqual(steps(), ALL);
});

for (const [what, change] of [['disabled', (row) => ({ ...row, disabled: 1 })], ['deleted', () => null]]) {
  for (const [i, at] of ALL.slice(0, -1).entries()) {
    test(`#1400 a camera ${what} during "${at}" has nothing started after it`, async () => {
      const { deps, steps } = setup({ during: { [at]: change } });
      await reconcileCamera('c1', deps);
      assert.deepEqual(steps(), ALL.slice(0, i + 1));
    });
  }
  test(`#1400 a camera ${what} before its turn is left alone`, async () => {
    const { deps, steps } = setup();
    const row = change(deps.readCamera('c1'));
    assert.equal(await reconcileCamera('c1', { ...deps, readCamera: () => row }), false);
    assert.deepEqual(steps(), []);
  });
}

for (const [i, at] of ALL.slice(0, -1).entries()) {
  test(`#1400 a camera edited during "${at}": every later start gets the new address`, async () => {
    const { deps, calls } = setup({ during: { [at]: (row) => ({ ...row, rtsp_url: 'new' }) } });
    await reconcileCamera('c1', deps);
    const later = calls.slice(i + 1).filter(([name]) => name !== 'write'); // that one takes the path name only
    assert.deepEqual(later.map(([, address]) => address), later.map(() => 'new'));
    assert.deepEqual(calls.map(([name]) => name), ALL);
  });
}

test('#1400 ONVIF motion is judged on the source the camera has now, for starting and for stopping', async () => {
  const wanted = (row) => row.detect_source === 'onvif';
  const switched = (source) => ({ motion: (row) => ({ ...row, detect_source: source }) });
  const off = setup({ during: switched('mqtt'), onvifMotionWanted: wanted, isOnvifMotion: () => true });
  await reconcileCamera('c1', off.deps);
  assert.ok(off.steps().includes('onvif-stop'));
  const on = setup({ during: switched('onvif'), onvifMotionWanted: wanted });
  await reconcileCamera('c1', on.deps);
  assert.ok(on.steps().includes('onvif'));
});

test('a camera with everything running, and a path MediaMTX did not answer for, is only looked at', async () => {
  const running = () => true;
  const { deps, steps } = setup({ isRunning: running, isSubRunning: running, isOnvifMotion: running, isSoundDetecting: running });
  // null = no answer in time: not a reason to write (#451).
  assert.equal(await reconcileCamera('c1', { ...deps, isPathConfiguredCorrectly: async () => null }), false);
  assert.deepEqual(steps(), ['motion', 'ring']); // both of these decide for themselves
});

test('a detector that fails to start does not stop the rest, but a refused path write reaches the caller, which retries', async () => {
  const fails = async () => { throw new Error('no'); };
  const { deps, steps } = setup({ startOnvifMotion: fails, startSoundDetector: fails });
  await reconcileCamera('c1', deps);
  assert.equal(steps().at(-1), 'ring');
  await assert.rejects(reconcileCamera('c1', { ...deps, upsertPath: fails }), /no/);
});

test('#1400 without a fake, the row comes from the database', async () => {
  makeCamera(db, { id: 'real', name: 'Real', extra: { detect_sound_enabled: 1 } });
  const { deps, steps } = setup();
  delete deps.readCamera;
  await reconcileCamera('real', deps);
  assert.deepEqual(steps(), ALL);
  await reconcileCamera('gone', deps);
  assert.equal(steps().length, ALL.length);
});

test('a camera that fails does not stop the ones after it from being checked', async () => {
  const cameras = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: `Cam ${id}` }));
  const seen = [];
  const refused = new Error('no');
  const { fixed, failed } = await reconcileCameras(cameras, async (id) => {
    seen.push(id);
    if (id === 'b') throw refused;
    return id !== 'c';
  });
  assert.deepEqual(seen, ['a', 'b', 'c', 'd']);
  assert.equal(fixed, 2);
  assert.deepEqual(failed, [{ name: 'Cam b', error: refused }]);
});
