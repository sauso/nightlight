// #1365: two requests for one camera that overlap must end as the LATER one asked, for every detection leg. A save used
// to wait for the old video process to exit before it touched ONVIF, sound and the clip ring, and then started them from
// the settings it had read before the wait. A delete, a disable or a second save in that wait had already stopped them,
// so sound came back on a camera that was switched off or gone.
// HOW: the real routes and detectors. Only the transcoder and `node:child_process` are fakes: ffmpeg takes a moment to
// exit, which is the wait, and a fake MediaMTX can hold its answer to a path removal, which is the other one.
import { test, mock, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { useTempDataDir, cleanupTempDataDirs, makeUser, makeSession, makeCamera, signToken, mountRouter, call } from './helpers/harness.js';
import { FakeFfmpeg } from './helpers/fakeFfmpeg.js';

useTempDataDir();

// While set, what `at` matches (a path removal, or 'transcoder' for a transcoder start) waits for `until`.
let hold = null;
function holdAt(at) {
  let release;
  const until = new Promise((r) => { release = () => { hold = null; r(); }; });
  hold = { at, until, reached: false, release };
  return hold;
}
async function pass(what) {
  if (!hold?.at.test(what)) return;
  hold.reached = true;
  await hold.until;
}
const mediamtx = createServer(async (req, res) => {
  if (req.method === 'DELETE') await pass(req.url);
  res.setHeader('content-type', 'application/json');
  res.end('{"ready":true}');
});
await new Promise((r) => mediamtx.listen(0, '127.0.0.1', r));
process.env.MEDIAMTX_API = `http://127.0.0.1:${mediamtx.address().port}`; // read when mediamtx.js loads, below

const EXIT_MS = 60;
const procs = [];
class SlowToExit extends FakeFfmpeg {
  kill(signal) {
    this.signals.push(signal);
    setTimeout(() => this.finish(null, signal), EXIT_MS);
    return true;
  }
}
mock.module('node:child_process', {
  exports: {
    spawn(command, args) {
      const proc = new SlowToExit(command, args);
      if (args.includes('rawvideo') || args.includes('s16le') || args.includes('segment')) procs.push(proc);
      else proc.finish(1);
      return proc;
    },
  },
});
mock.module('../src/lib/transcoder.js', {
  exports: { startTranscoder: (id) => pass(id.endsWith('-sub') ? 'transcoder sub' : 'transcoder'), stopTranscoder: async () => {}, isRunning: () => false },
});

const { default: db } = await import('../src/db.js');
const { default: camerasRouter } = await import('../src/routes/cameras.js');
const { isDetecting, stopAllMotionDetectors } = await import('../src/lib/motionDetector.js');
const { isSoundDetecting, stopAllSoundDetectors } = await import('../src/lib/soundDetector.js');
const { isSegmenterRunning, stopAllSegmenters, CLIPS_DIR } = await import('../src/lib/clipRecorder.js');
const { checkClipStorage } = await import('../src/lib/clipStorage.js');
// No clip ring runs until storage is checked. The mount table is made up, as in camera-edit-keeps-ring.test.js.
fs.mkdirSync(CLIPS_DIR, { recursive: true });
checkClipStorage({ mounts: `/dev/sda1 / ext4 rw 0 0\n/dev/sdb1 ${path.resolve(CLIPS_DIR)} xfs rw 0 0\n` });
db.prepare("UPDATE settings SET ondemand_enabled = 0 WHERE id = 'app'").run(); // on, it keeps the clip ring whatever a camera says
const server = await mountRouter('/api/cameras', camerasRouter);
const admin = makeUser(db, { id: 'u-overlap', username: 'admin-overlap', role: 'admin' });
const token = signToken({ sub: admin.id, role: 'admin', sid: makeSession(db, admin.id) });

after(async () => {
  await Promise.all([stopAllMotionDetectors(), stopAllSoundDetectors()]); // only a failed test leaves any
  stopAllSegmenters();
  await server.close();
  await new Promise((r) => { mediamtx.close(r); mediamtx.closeAllConnections(); });
  db.close();
  cleanupTempDataDirs();
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(pred, what) {
  const deadline = Date.now() + 10_000;
  while (!pred()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await sleep(2);
  }
}
const request = (method, path, body) => call(`${server.url}/api/cameras/${path}`, { method, token, body });
const alive = (id) => procs.filter((p) => !p.ended && p.args.some((a) => a.includes(`path_${id}`)));
const legs = (id) => ({ motion: isDetecting(id), sound: isSoundDetecting(id), ring: isSegmenterRunning(id), processes: alive(id).length });
const NOTHING = { motion: false, sound: false, ring: false, processes: 0 };
const ALL_ON = { motion_enabled: true, source: 'framediff', sound_enabled: true, record_clips: true };

async function runningCamera(id) {
  makeCamera(db, { id, path: `path_${id}`, extra: { disabled: 0, detect_source: 'framediff', detect_motion_enabled: 1, detect_sound_enabled: 1, detect_record_clips: 1 } });
  assert.equal((await request('PUT', `${id}/detection`, ALL_ON)).status, 200);
  await until(() => alive(id).length === 3, 'the video, audio and clip processes');
  assert.deepEqual(legs(id), { motion: true, sound: true, ring: true, processes: 3 });
}

for (const [first, save] of [
  ['a detection save', (id) => request('PUT', `${id}/detection`, ALL_ON)],
  ['a camera edit', (id) => request('PUT', id, { name: 'Renamed' })],
]) {
  for (const [later, act] of [
    ['a delete', (id) => request('DELETE', id)],
    ['a disable', (id) => request('PUT', `${id}/enabled`, { enabled: false })],
    ['a save with everything off', (id) => request('PUT', `${id}/detection`, { motion_enabled: false, sound_enabled: false, record_clips: false })],
  ]) {
    test(`#1365 ${later} while ${first} waits for the old process leaves nothing running`, async () => {
      const id = `overlap-${first.split(' ')[1]}-${later.split(' ')[1]}`;
      await runningCamera(id);
      const video = alive(id).find((p) => p.args.includes('rawvideo'));
      const saving = save(id);
      await until(() => video.signals.length > 0, 'the save to stop the old process');
      const acting = act(id);
      const [a, b] = await Promise.all([saving, acting]);
      assert.ok(a.status < 300 && b.status < 300, `${a.status} ${b.status}`);
      await sleep(EXIT_MS * 3); // long enough for a leg started late to have launched
      assert.deepEqual(legs(id), NOTHING);
    });
  }
}

for (const [name, at, slow] of [
  ['an edit changes the sub stream', /-sub$/, (id) => request('PUT', id, { name: 'Renamed' })],
  ['an enable starts the stream', /transcoder/, (id) => request('PUT', `${id}/enabled`, { enabled: true })],
]) {
  test(`#1365 detection switched off while ${name} stays off`, async () => {
    const id = `off-${name.split(' ')[1]}`;
    await runningCamera(id);
    const step = holdAt(at);
    const acting = slow(id);
    await until(() => step.reached, 'the slow step');
    assert.equal((await request('PUT', `${id}/detection`, { motion_enabled: false, sound_enabled: false, record_clips: false })).status, 200);
    step.release();
    assert.equal((await acting).status, 200);
    await sleep(EXIT_MS * 3);
    assert.deepEqual(legs(id), NOTHING);
  });
}

test('#1365 a camera deleted while an enable starts its stream is not started', async () => {
  const id = 'gone';
  await runningCamera(id);
  const step = holdAt(/transcoder/);
  const enabling = request('PUT', `${id}/enabled`, { enabled: true });
  await until(() => step.reached, 'the stream start');
  assert.equal((await request('DELETE', id)).status, 204);
  step.release();
  await enabling;
  await sleep(EXIT_MS * 3);
  assert.deepEqual(legs(id), NOTHING);
});

test('#1365 detection switched off while an enable waits for the old process stays off', async () => {
  const id = 'off-late';
  await runningCamera(id);
  db.prepare('UPDATE cameras SET disabled = 1 WHERE id = ?').run(id); // as in the first moments of a disable: still running
  const video = alive(id).find((p) => p.args.includes('rawvideo'));
  const enabling = request('PUT', `${id}/enabled`, { enabled: true });
  await until(() => video.signals.length > 0, 'the enable to stop the old process');
  // The row still says disabled, so this save leaves the legs to the enable.
  assert.equal((await request('PUT', `${id}/detection`, { motion_enabled: false, sound_enabled: false, record_clips: false })).status, 200);
  assert.equal((await enabling).status, 200);
  await sleep(EXIT_MS * 3);
  assert.deepEqual(legs(id), NOTHING);
});

for (const [later, act, meanwhile] of [
  ['a delete', (id) => request('DELETE', id), (id) => request('PUT', `${id}/detection`, ALL_ON)],
  ['a disable', (id) => request('PUT', `${id}/enabled`, { enabled: false }), (id) => request('PUT', `${id}/enabled`, { enabled: true })],
]) {
  test(`#1365 ${later} that finishes last leaves nothing running, even if another request started the legs meanwhile`, async () => {
    const id = `last-${later.split(' ')[1]}`;
    await runningCamera(id);
    const removal = holdAt(new RegExp(`path_${id}$`)); // the camera's own path: by then its legs are stopped
    const acting = act(id);
    await until(() => removal.reached, 'the path removal');
    assert.equal((await meanwhile(id)).status, 200);
    assert.equal(isSoundDetecting(id), true, 'precondition: the other request started the legs');
    removal.release();
    assert.ok((await acting).status < 300);
    await sleep(EXIT_MS * 3);
    assert.deepEqual(legs(id), NOTHING);
  });
}

// #1409: adding a camera starts its stream, which takes seconds, and then its recording buffer. It started the buffer from
// the row read before that wait, so a camera switched off or removed meanwhile kept a recorder running.
for (const [what, act, status] of [
  ['switched off', (id) => request('PUT', `${id}/enabled`, { enabled: false }), 201],
  ['removed', (id) => request('DELETE', id), 404],
]) {
  test(`#1409 a camera ${what} while it is being added gets no recording buffer`, async () => {
    db.prepare("UPDATE settings SET ondemand_enabled = 1 WHERE id = 'app'").run(); // the one reason a new camera has a buffer
    try {
      const step = holdAt(/transcoder sub/);
      const adding = request('POST', '', { name: 'Added 1409', rtsp_host: '192.0.2.10', rtsp_path: '/stream', sub_rtsp_path: '/low', force: true });
      await until(() => step.reached, 'the add to start the stream');
      const { id } = db.prepare("SELECT id FROM cameras WHERE name = 'Added 1409'").get();
      assert.ok((await act(id)).status < 300);
      step.release();
      assert.equal((await adding).status, status);
      assert.equal(isSegmenterRunning(id), false);
    } finally {
      db.prepare("UPDATE settings SET ondemand_enabled = 0 WHERE id = 'app'").run();
      db.prepare("DELETE FROM cameras WHERE name = 'Added 1409'").run();
    }
  });
}
