// #1375: a camera that is away for a few minutes must not end as "does this camera have a microphone? Sound detection
// stopped". The sound detector used to start ffmpeg after 45 s whether or not the stream was back, and three quick
// failures read as "no microphone"; the later restart then had to learn the room's level again.
// HOW: as helpers/detectorExecBackoff.js (its header explains the mocked clock with real local HTTP), plus a mocked Date
// because the 45 s wait is measured with it.
import { test, mock, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs } from './helpers/harness.js';
import { FakeFfmpeg, startFakeMediamtx } from './helpers/fakeFfmpeg.js';

useTempDataDir();
let answer = false; // what MediaMTX says about the path: true, false, or 'hang' (never answers)
let asked = 0;
const mediamtx = await startFakeMediamtx({ isReady: () => { asked += 1; return answer; } });

const procs = [];
let quickExit = false;
mock.module('node:child_process', {
  exports: {
    spawn(command, args) {
      const proc = new FakeFfmpeg(command, args);
      procs.push(proc);
      if (quickExit) proc.finish(1); // what ffmpeg does on a path that is not there
      return proc;
    },
  },
});

const { logger } = await import('../src/lib/logger.js');
const { startSoundDetector, stopAllSoundDetectors } = await import('../src/lib/soundDetector.js');
const { setMediamtxApiTimeoutForTest } = await import('../src/lib/mediamtx.js');

before(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 8, 2, 20, 0, 0) }));
after(async () => {
  await stopAllSoundDetectors();
  setMediamtxApiTimeoutForTest(null);
  mock.timers.reset();
  await mediamtx.close();
  cleanupTempDataDirs();
});

const turn = () => new Promise((r) => setImmediate(r));
async function until(pred, what) {
  const deadline = performance.now() + 10_000; // Date is mocked
  while (!pred()) {
    if (performance.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await turn();
  }
  for (let i = 0; i < 5; i++) await turn();
}
const cam = (id) => ({ id, name: id, mediamtx_path: `path_${id}`, detect_sound_enabled: 1, sound_sensitivity: 50, sound_confirm_s: 4, sound_cooldown_s: 120 });
const saidNoMicrophone = () => logger.getRecent().some((l) => l.includes('does this camera have a microphone'));

test('#1375 a camera that is away for five minutes is waited for, then listened to', async () => {
  answer = false;
  quickExit = true;
  await startSoundDetector(cam('away'));
  for (let s = 0; s < 300; s += 2) {
    const n = asked;
    await until(() => asked > n || s === 0 || procs.length > 0, 'the next readiness check');
    mock.timers.tick(2000);
  }
  assert.equal(procs.length, 0, 'ffmpeg was started against a stream that was not there');
  assert.equal(saidNoMicrophone(), false);
  quickExit = false;
  answer = true;
  mock.timers.tick(2000);
  await until(() => { mock.timers.tick(100); return procs.length > 0; }, 'the launch once the stream is back');
  assert.equal(procs.length, 1);
  await stopAllSoundDetectors();
});

test('#1375 when MediaMTX does not answer, ffmpeg is still tried, and its quick failures are not "no microphone"', async () => {
  procs.length = 0;
  setMediamtxApiTimeoutForTest(20); // this deadline runs on the real clock (AbortSignal), so keep it short
  answer = 'hang';
  quickExit = true;
  await startSoundDetector(cam('silent-api'));
  await until(() => { mock.timers.tick(250); return procs.length >= 3; }, 'three tries');
  assert.equal(saidNoMicrophone(), false);
  await until(() => { mock.timers.tick(250); return procs.length >= 4; }, 'a fourth: it goes on trying');
});
