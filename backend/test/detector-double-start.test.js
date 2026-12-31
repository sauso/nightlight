// #1365: saving a camera's detection settings twice quickly must leave ONE video process and ONE audio process, on the
// settings saved last. Each start first stops the old process and waits for it to exit; a second start in that wait
// used to launch, and the first then launched as well and overwrote it, so one ffmpeg ran on that nothing could stop.
// HOW: the real detectors, a fake ffmpeg that takes a moment to exit on SIGTERM, and a fake MediaMTX (all paths ready).
// The ONVIF twin of this bug is in onvif-motion-dispatch.test.js.
import { test, mock, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs } from './helpers/harness.js';
import { FakeFfmpeg, startFakeMediamtx } from './helpers/fakeFfmpeg.js';

useTempDataDir();
const mediamtx = await startFakeMediamtx(); // before the imports below: mediamtx.js reads its address at load

const EXIT_MS = 60;
class SlowToExit extends FakeFfmpeg {
  kill(signal) {
    this.signals.push(signal);
    setTimeout(() => this.finish(null, signal), EXIT_MS);
    return true;
  }
}
const procs = [];
mock.module('node:child_process', {
  exports: {
    spawn(command, args) {
      const detector = args.includes('rawvideo') || args.includes('s16le');
      const proc = detector ? new SlowToExit(command, args) : new FakeFfmpeg(command, args);
      proc.besides = procs.filter((p) => !p.ended).flatMap((p) => p.args.filter((a) => a.includes('path_'))); // still running at this launch
      if (detector) procs.push(proc);
      else proc.finish(1);
      return proc;
    },
  },
});

const motion = await import('../src/lib/motionDetector.js');
const sound = await import('../src/lib/soundDetector.js');

after(async () => {
  await Promise.all([motion.stopAllMotionDetectors(), sound.stopAllSoundDetectors()]);
  await mediamtx.close();
  cleanupTempDataDirs();
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(pred, what) {
  const deadline = Date.now() + 10_000;
  while (!pred()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

for (const leg of [
  { name: 'motion', start: motion.startMotionDetector, stop: motion.stopMotionDetector, stopAll: motion.stopAllMotionDetectors, running: motion.isDetecting },
  { name: 'sound', start: sound.startSoundDetector, stop: sound.stopSoundDetector, stopAll: sound.stopAllSoundDetectors, running: sound.isSoundDetecting },
]) {
  // The path stands in for "which save was this": it is the one part of the settings the ffmpeg command shows.
  const cam = (id, version) => ({
    id, name: id, mediamtx_path: `path_${id}_${version}`, sub_rtsp_url: null, disabled: 0, child_id: null,
    detect_motion_enabled: 1, detect_source: 'framediff', detect_sensitivity: 50, detect_zone: null,
    detect_sound_enabled: 1, sound_sensitivity: 50, sound_confirm_s: 4, sound_cooldown_s: 120,
  });
  const alive = (id) => procs.filter((p) => !p.ended && p.args.some((a) => a.includes(`path_${id}_`)));

  test(`#1365 ${leg.name}: two quick saves leave one process, on the last settings, and stop ends it`, async () => {
    const id = `twice-${leg.name}`;
    await leg.start(cam(id, 'v1'));
    await until(() => alive(id).length === 1, 'the first process');

    await Promise.all([leg.start(cam(id, 'v2')), leg.start(cam(id, 'v3'))]);
    await until(() => alive(id).length >= 1 && !alive(id).some((p) => p.args.some((a) => a.includes('_v1'))), 'the relaunch');
    await sleep(EXIT_MS * 3); // long enough for the overtaken start to have launched too
    assert.deepEqual(alive(id).map((p) => p.args.find((a) => a.includes('path_')).split('_').at(-1)), ['v3']);

    assert.deepEqual(alive(id)[0].besides.filter((a) => a.includes(`path_${id}_`)), [], 'it was launched before the old process had exited');

    await leg.stop(id);
    assert.equal(alive(id).length, 0);
  });

  for (const [how, stop] of [['a stop', (id) => leg.stop(id)], ['a shutdown', () => leg.stopAll()]]) {
    test(`#1365 ${leg.name}: ${how} while a start waits for the old process keeps the camera off`, async () => {
      const id = `off-${how.at(-1)}-${leg.name}`;
      await leg.start(cam(id, 'v1'));
      await until(() => alive(id).length === 1, 'the first process');
      const starting = leg.start(cam(id, 'v2'));
      assert.equal(leg.running(id), true, 'a pending start counts as running, so reconcile leaves it alone');
      await stop(id);
      assert.equal(alive(id).length, 0, 'the stop returned before the old process had exited');
      await starting;
      await sleep(EXIT_MS * 3);
      assert.equal(alive(id).length, 0);
      assert.equal(leg.running(id), false);
    });
  }
}
