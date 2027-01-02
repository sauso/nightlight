// #806: two ordering races between PUT /api/cameras/:id/enabled and a camera edit.
//
// RACE 2 (the enable). The enable starts every leg from the row it read BEFORE any await and writes `disabled = 0`
// only at the bottom. An edit saved in between read `disabled = 1`, so it skipped its own start, and the enable finished
// with the OLD address running until the 5-minute reconcile. The fix re-reads the row straight after the flag write (no
// await between) and applies an address that differs from the snapshot the legs started with.
//
// THE DISABLE. The disable route wrote `disabled = 1` only after its stops, so an edit that read the row mid-stop still
// saw 0 and queued a start behind the stop (the sub-stream half is in transcoder-start-chain.test.js, cases r1/r2).
// The flag is now written before the first await.
//
// #1409 (the s and x cases, at the bottom): a start made from a row read before a wait, for a camera switched off or
// removed during that wait. The recorders have no start queue, so those cases check the ORDER of the calls: a start made
// before the last stop is one the real queue cancels (transcoder-start-chain.test.js), one made after it keeps running.
//
// HOW THIS IS OBSERVED. The route, SQLite schema and MediaMTX client are real; transcoder.js and subStream.js are
// replaced by recorders (neither is in test:core's coverage include list, so mock.module() is safe) whose startTranscoder
// can be HELD by the test, which is how the enable is parked part-way through its starts. The edit that lands meanwhile is
// written to SQLite exactly as the edit route writes it (or sent through the real route for the main address).
//
// Which cases FAIL on the code before #806: e1, e2, e3 (the enable never re-reads), e6 (nothing is re-applied at all)
// and d1 (the flag is written last). Guards that pass there too: e4 (A -> B -> A starts nothing), e5 (nothing changed),
// e7 (a refused enable leaves the camera disabled).
import { test, mock, after, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { useTempDataDir, cleanupTempDataDirs, makeUser, makeSession, makeCamera, signToken, mountRouter, call } from './helpers/harness.js';

useTempDataDir();
const ops = [];
let db;
// One entry per startTranscoder call to hold, consumed in call order: the test pushes a deferred, the call awaits it.
const gates = [];
const made = [];
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  const d = { promise, resolve };
  made.push(d);
  return d;
};
// Same shape as the real one, which only checks the string.
const subConfiguredFake = (camera) => !!(camera.sub_rtsp_url && camera.sub_rtsp_url.trim());

mock.module('../src/lib/transcoder.js', {
  exports: {
    startTranscoder: async (id, url) => {
      ops.push({ type: 'start', id, url });
      const gate = gates.shift();
      if (gate) await gate.promise;
      if (gate?.fail) throw new Error('planted start failure');
    },
    stopTranscoder: async (id) => { ops.push({ type: 'stop', id }); const gate = gates.shift(); if (gate && gate.onStop) await gate.promise; },
    isRunning: () => false,
  },
});
mock.module('../src/lib/subStream.js', {
  exports: {
    subCameraId: (id) => `${id}-sub`,
    subConfigured: subConfiguredFake,
    isSubRunning: () => false,
    startSubStream: async (camera) => { ops.push({ type: 'sub-start', id: camera.id, url: camera.sub_rtsp_url }); },
    stopSubStream: async (camera) => { ops.push({ type: 'sub-stop', id: camera.id }); },
  },
});

let mediaStatus = 200;
// While set, the next MediaMTX request it matches waits for it ({ match, promise, resolve, reached }); `paths` is what each asked.
let mediaGate = null;
const paths = [];
const mediamtx = createServer(async (req, res) => {
  paths.push(`${req.method} ${req.url}`);
  const gate = mediaGate;
  if (gate?.match.test(paths.at(-1))) {
    mediaGate = null;
    gate.reached = true;
    await gate.promise;
  }
  res.writeHead(mediaStatus, { 'content-type': 'application/json' });
  res.end(mediaStatus === 200 ? '{}' : '{"error":"rejected"}');
});
await new Promise((resolve) => mediamtx.listen(0, '127.0.0.1', resolve));
process.env.MEDIAMTX_API = `http://127.0.0.1:${mediamtx.address().port}`;

({ default: db } = await import('../src/db.js'));
const { default: camerasRouter } = await import('../src/routes/cameras.js');
const server = await mountRouter('/api/cameras', camerasRouter);
const admin = makeUser(db, { id: 'u-806', username: 'admin-806', role: 'admin' });
const token = signToken({ sub: admin.id, role: 'admin', sid: makeSession(db, admin.id) });
const CAM = 'cam-806';
const MAIN_A = 'rtsp://user:pass@example/stream';
const SUB_A = 'rtsp://user:pass@example/sub-a';
const SUB_B = 'rtsp://user:pass@example/sub-b';
const url = (suffix = '') => `${server.url}/api/cameras/${CAM}${suffix}`;
const enable = (enabled) => call(url('/enabled'), { method: 'PUT', token, body: { enabled } });
const row = () => db.prepare('SELECT rtsp_url, sub_rtsp_url, disabled FROM cameras WHERE id = ?').get(CAM);
const turn = () => new Promise((r) => setImmediate(r));
async function until(cond, what) {
  for (let i = 0; i < 500; i++) {
    if (cond()) return;
    await turn();
  }
  assert.fail(`timed out waiting for ${what}`);
}

// Whatever a case left parked is released, so a case that FAILS (or a mutant that breaks it) fails cleanly instead of
// leaving an enable request waiting on a held start forever, which the mutation runner would report as a HANG.
afterEach(() => {
  for (const d of made.splice(0)) d.resolve();
});

beforeEach(() => {
  ops.length = 0;
  gates.length = 0;
  paths.length = 0;
  mediaGate = null;
  mediaStatus = 200;
  db.prepare('DELETE FROM cameras WHERE id = ?').run(CAM);
  makeCamera(db, { id: CAM, extra: { disabled: 1, sub_rtsp_url: SUB_A, detect_motion_enabled: 0, detect_sound_enabled: 0 } });
  assert.equal(row().disabled, 1, 'precondition: a disabled camera is being enabled');
  assert.equal(row().rtsp_url, MAIN_A);
});

after(async () => {
  for (const gate of gates.splice(0)) gate.resolve();
  await server.close();
  await new Promise((resolve) => mediamtx.close(resolve));
  db.close();
  cleanupTempDataDirs();
});

// Park the enable inside its first startTranscoder (the legs started from the OLD row), run `during`, then let it finish.
async function enableWith(during) {
  const gate = deferred();
  gates.push(gate);
  const pending = enable(true);
  await until(() => ops.some((o) => o.type === 'start'), 'the enable to reach its transcoder start');
  assert.equal(row().disabled, 1, 'precondition: the enable has not written its flag yet');
  await during();
  gate.resolve();
  return pending;
}

test('e1: a main address saved while the enable is starting is started afterwards, last', async () => {
  const res = await enableWith(async () => {
    const edit = await call(url(), { method: 'PUT', token, body: { rtsp_host: 'new.example', force: true } });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.notEqual(row().rtsp_url, MAIN_A, 'precondition: the edit saved a new address');
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const starts = ops.filter((o) => o.type === 'start');
  assert.equal(starts[0].url, MAIN_A, 'precondition: the enable started from the old row');
  assert.equal(starts.at(-1).url, row().rtsp_url, 'the camera ended on the OLD address');
  assert.equal(starts.length, 2);
  assert.equal(row().disabled, 0);
});

test('e2: a sub address saved while the enable is starting is started afterwards', async () => {
  const res = await enableWith(async () => {
    db.prepare('UPDATE cameras SET sub_rtsp_url = ? WHERE id = ?').run(SUB_B, CAM);
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const subs = ops.filter((o) => o.type === 'sub-start');
  assert.equal(subs[0].url, SUB_A, 'precondition: the enable started the sub leg from the old row');
  assert.equal(subs.at(-1).url, SUB_B, 'the sub leg ended on the OLD address');
});

test('e3: a sub address cleared while the enable is starting stops the sub leg', async () => {
  const res = await enableWith(async () => {
    db.prepare("UPDATE cameras SET sub_rtsp_url = NULL WHERE id = ?").run(CAM);
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(ops.filter((o) => o.type === 'sub-start').length, 1, 'precondition: the enable started the old sub leg');
  assert.equal(ops.filter((o) => o.type === 'sub-stop').length, 1, 'the cleared sub address left its old leg running');
});

test('e4: A -> B -> A during the enable starts nothing extra', async () => {
  const res = await enableWith(async () => {
    db.prepare('UPDATE cameras SET sub_rtsp_url = ? WHERE id = ?').run(SUB_B, CAM);
    db.prepare('UPDATE cameras SET sub_rtsp_url = ? WHERE id = ?').run(SUB_A, CAM);
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(ops.filter((o) => o.type === 'start').length, 1);
  assert.equal(ops.filter((o) => o.type === 'sub-start').length, 1);
  assert.equal(ops.filter((o) => o.type === 'sub-stop').length, 0);
});

test('e5: nothing saved during the enable starts nothing extra', async () => {
  const res = await enableWith(async () => {});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(ops.map((o) => o.type), ['start', 'sub-start']);
});

test('e6: both re-applied starts are queued in one synchronous block (the sub does not wait for the main start to finish)', async () => {
  // Hold the enable's own start AND the re-applied main start. If the sub were applied only after the main start
  // finished, a later edit or a disable could land in between and the stale sub address would be queued last.
  const first = deferred();
  const reapply = deferred();
  gates.push(first, reapply);
  const pending = enable(true);
  await until(() => ops.some((o) => o.type === 'start'), 'the enable to reach its transcoder start');
  db.prepare('UPDATE cameras SET rtsp_url = ?, sub_rtsp_url = ? WHERE id = ?').run('rtsp://user:pass@new.example/stream', SUB_B, CAM);
  first.resolve();
  await until(() => ops.filter((o) => o.type === 'start').length === 2, 'the re-applied main start');
  // The main re-apply is still held. The sub re-apply must already have been issued.
  assert.equal(ops.filter((o) => o.type === 'sub-start').at(-1)?.url, SUB_B,
    'the sub start waited for the main start instead of being queued with it');
  reapply.resolve();
  const res = await pending;
  assert.equal(res.status, 200, JSON.stringify(res.body));
});

test('e7: an enable MediaMTX refuses answers 502, starts nothing and leaves the camera disabled', async () => {
  mediaStatus = 500;
  const res = await enable(true);
  assert.equal(res.status, 502, JSON.stringify(res.body));
  assert.equal(row().disabled, 1);
  assert.deepEqual(ops, []);
});

test('d1: a disable records disabled = 1 before its first stop, so an edit reading the row mid-stop sees it', async () => {
  // The camera being disabled is an enabled one (beforeEach leaves it disabled, which would make the check below vacuous).
  db.prepare('UPDATE cameras SET disabled = 0 WHERE id = ?').run(CAM);
  const gate = deferred();
  gate.onStop = true;
  gates.push(gate);
  const pending = call(url('/enabled'), { method: 'PUT', token, body: { enabled: false } });
  await until(() => ops.some((o) => o.type === 'stop'), 'the disable to reach its first stop');
  assert.equal(row().disabled, 1, 'the flag was still 0 while the stops were running');
  gate.resolve();
  const res = await pending;
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(row().disabled, 1);
});

// --- #1409 ---------------------------------------------------------------------------------------------------------
const UPSERT = /^PATCH .*path_cam-806$/;
function holdMedia(match) {
  const gate = Object.assign(deferred(), { match, reached: false });
  mediaGate = gate;
  return gate;
}
const switchOn = () => db.prepare('UPDATE cameras SET disabled = 0 WHERE id = ?').run(CAM);
const gone = () => db.prepare('DELETE FROM cameras WHERE id = ?').run(CAM);
const lastIndex = (...types) => ops.findLastIndex((o) => types.includes(o.type));
// Nothing was started after the last stop of its leg.
function assertEndsStopped() {
  assert.ok(lastIndex('stop') > lastIndex('start'), `the main stream was started after its last stop: ${JSON.stringify(ops)}`);
  assert.ok(lastIndex('sub-stop') > lastIndex('sub-start'), `the Low stream was started after its last stop: ${JSON.stringify(ops)}`);
}

test('#1409 s1: a disable while Restart stream is starting the main stream starts no Low stream', async () => {
  switchOn();
  const gate = deferred();
  gates.push(gate);
  const restarting = call(url('/restart'), { method: 'POST', token });
  await until(() => lastIndex('start') >= 0, 'the restart to reach its transcoder start');
  assert.equal((await enable(false)).status, 200);
  gate.resolve();
  assert.equal((await restarting).status, 200);
  assertEndsStopped();
});

test('#1409 s2: a disable while an enable is starting the main stream starts no Low stream', async () => {
  const res = await enableWith(async () => { assert.equal((await enable(false)).status, 200); });
  assert.equal(res.status, 200);
  assertEndsStopped();
});

test('#1409 s3: an enable whose main stream cannot start leaves no Low stream running on a camera that stays off', async () => {
  const gate = Object.assign(deferred(), { fail: true });
  gates.push(gate);
  const pending = enable(true);
  await until(() => lastIndex('start') >= 0, 'the enable to reach its transcoder start');
  gate.resolve();
  assert.ok((await pending).status >= 500);
  assert.equal(row().disabled, 1);
  assert.ok(lastIndex('sub-stop') > lastIndex('sub-start'), `the Low stream was left running: ${JSON.stringify(ops)}`);
  // The main stream has nothing to stop, and a stop would cancel a second, overlapping enable's queued start.
  assert.equal(lastIndex('stop'), -1, JSON.stringify(ops));
});

test('#1409 x6: a camera deleted while Restart stream is starting it answers 404 and gets no history back', async () => {
  switchOn();
  const gate = deferred();
  gates.push(gate);
  const restarting = call(url('/restart'), { method: 'POST', token });
  await until(() => lastIndex('start') >= 0, 'the restart to reach its transcoder start');
  assert.equal((await call(url(), { method: 'DELETE', token })).status, 204);
  gate.resolve();
  assert.equal((await restarting).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM camera_events WHERE camera_id = ?').get(CAM).n, 0);
});

test('#1409 x1: a stream started while the camera is being deleted is stopped once the camera is gone', async () => {
  switchOn();
  const removal = holdMedia(/^DELETE .*path_cam-806$/); // every stop is done, the row is still there
  const deleting = call(url(), { method: 'DELETE', token });
  await until(() => removal.reached, 'the delete to remove the path');
  assert.equal((await call(url('/restart'), { method: 'POST', token })).status, 200);
  const before = paths.length;
  removal.resolve();
  assert.equal((await deleting).status, 204);
  assertEndsStopped();
  const removed = paths.slice(before).filter((p) => p.startsWith('DELETE')).map((p) => p.split('/').at(-1));
  assert.ok(removed.includes('path_cam-806'), 'the path was not removed again after the row had gone');
});

test('#1409 x2: a camera deleted while an enable registers its path is not started, and its path is taken away again', async () => {
  const upsert = holdMedia(UPSERT);
  const pending = enable(true);
  await until(() => upsert.reached, 'the enable to register the path');
  assert.equal((await call(url(), { method: 'DELETE', token })).status, 204);
  ops.length = 0;
  paths.length = 0;
  upsert.resolve();
  assert.equal((await pending).status, 404);
  assert.deepEqual(ops, []);
  assert.ok(paths.some((p) => /^DELETE .*path_cam-806$/.test(p)), 'the path of a deleted camera was left registered');
});

test('#1409 x3: a camera deleted while an enable is starting it answers 404', async () => {
  const res = await enableWith(async () => { assert.equal((await call(url(), { method: 'DELETE', token })).status, 204); });
  assert.equal(res.status, 404, JSON.stringify(res.body));
  assertEndsStopped();
});

test('#1409 x4: an address saved while an enable registers the path is the one it starts, once', async () => {
  const upsert = holdMedia(UPSERT);
  const pending = enable(true);
  await until(() => upsert.reached, 'the enable to register the path');
  db.prepare('UPDATE cameras SET sub_rtsp_url = ? WHERE id = ?').run(SUB_B, CAM);
  upsert.resolve();
  assert.equal((await pending).status, 200);
  assert.deepEqual(ops.filter((o) => o.type === 'sub-start').map((o) => o.url), [SUB_B]);
});

for (const [what, change] of [['switched off', () => db.prepare('UPDATE cameras SET disabled = 1 WHERE id = ?').run(CAM)], ['gone', gone]]) {
  test(`#1409 x5: a camera ${what} while a failed delete brings it back is not started`, async () => {
    switchOn();
    // A delete fails when its last statement is refused: the row stays, and the route brings the camera back.
    db.exec("CREATE TEMP TRIGGER refuse_1409 BEFORE DELETE ON cameras BEGIN SELECT RAISE(ABORT, 'planted'); END");
    try {
      const upsert = holdMedia(UPSERT);
      const deleting = call(url(), { method: 'DELETE', token });
      await until(() => upsert.reached, 'the failed delete to register the path again');
      db.exec('DROP TRIGGER refuse_1409');
      change();
      upsert.resolve();
      assert.equal((await deleting).status, 409);
      assert.equal(lastIndex('start', 'sub-start'), -1, JSON.stringify(ops));
    } finally {
      db.exec('DROP TRIGGER IF EXISTS refuse_1409');
    }
  });
}

test('#1409 x5 control: a failed delete does bring back a camera nobody touched', async () => {
  switchOn();
  db.exec("CREATE TEMP TRIGGER refuse_1409 BEFORE DELETE ON cameras BEGIN SELECT RAISE(ABORT, 'planted'); END");
  try {
    assert.equal((await call(url(), { method: 'DELETE', token })).status, 409);
    assert.ok(lastIndex('start') > lastIndex('stop') && lastIndex('sub-start') > lastIndex('sub-stop'), JSON.stringify(ops));
  } finally {
    db.exec('DROP TRIGGER IF EXISTS refuse_1409');
  }
});
