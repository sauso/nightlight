// Naps logged by hand (#1412): lib/naps.js and routes/naps.js over real HTTP and a real database.
// What a running nap does to alerts is in alert-hold.test.js and, through the real sound detector, in
// sound-digital-silence.test.js. Who may reach the routes is pinned by route-permissions.test.js and tv-session.test.js.
import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  useTempDataDir, cleanupTempDataDirs, makeUser, makeSession, makeChild, makeCamera, mountRouter, signToken, call,
} from './helpers/harness.js';

useTempDataDir();
const { default: db } = await import('../src/db.js');
const { default: napsRouter } = await import('../src/routes/naps.js');
const { defaultBody } = await import('../src/middleware/defaultBody.js');
const { NAP_MAX_HOURS } = await import('../src/lib/naps.js');
const { purgeChild } = await import('../src/lib/entityPurge.js');

const NOW = Date.parse('2026-07-15T13:05:20Z');
const clock = (iso) => mock.timers.setTime(typeof iso === 'number' ? iso : Date.parse(iso));
const zone = (tz) => db.prepare("UPDATE settings SET timezone = ? WHERE id = 'app'").run(tz);

let server;
let sid;
before(async () => {
  // defaultBody as in index.js: the Start and End buttons send no body at all.
  server = await mountRouter('/api/children/:id/naps', napsRouter, { middleware: [defaultBody] });
  makeUser(db, { id: 'carer', username: 'carer', role: 'caregiver' });
  sid = makeSession(db, 'carer');
  makeChild(db, { id: 'a' });
  makeChild(db, { id: 'b' });
});
beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: NOW });
  db.prepare('DELETE FROM naps').run();
  db.prepare('DELETE FROM cameras').run();
  zone('UTC');
});
after(async () => { mock.timers.reset(); await server.close(); db.close(); cleanupTempDataDirs(); });

// A caregiver, the least account that may use these routes. Signed per call, so moving the clock cannot expire it.
const api = (method, path, body) => call(`${server.url}/api/children/${path}`,
  { method, body, token: signToken({ id: 'carer', username: 'carer', role: 'caregiver', sid }) });
const past = (start, end, child = 'a') => api('POST', `${child}/naps`, { start, end });
const refused = (res, status, code) => assert.deepEqual([res.status, res.body?.code], [status, code]);
const stored = (id) => ({ ...db.prepare('SELECT started_at, ended_at FROM naps WHERE id = ?').get(id) });

test('start and end inside one minute, by the server clock, with seconds', async () => {
  const started = await api('POST', 'a/naps');
  assert.equal(started.status, 201);
  assert.deepEqual(started.body, { id: started.body.id, started_at: '2026-07-15 13:05:20', ended_at: null });
  assert.deepEqual((await api('GET', 'a/naps')).body, { running: started.body, naps: [], soundAlerts: 'no_camera', soundCanBeHeld: false });
  clock('2026-07-15T13:05:50Z');
  const ended = await api('POST', `a/naps/${started.body.id}/end`);
  assert.equal(ended.status, 200);
  assert.equal(ended.body.ended_at, '2026-07-15 13:05:50');
  assert.deepEqual((await api('GET', 'a/naps')).body, { running: null, naps: [ended.body], soundAlerts: 'no_camera', soundCanBeHeld: false });
});

test('a second start and a second end are refused, and change nothing', async () => {
  const { body: nap } = await api('POST', 'a/naps');
  refused(await api('POST', 'a/naps'), 409, 'nap.already_running');
  assert.equal((await api('POST', 'b/naps')).status, 201, 'another child may nap at the same time');
  clock('2026-07-15T14:00:00Z');
  await api('POST', `a/naps/${nap.id}/end`);
  clock('2026-07-15T14:10:00Z');
  refused(await api('POST', `a/naps/${nap.id}/end`), 409, 'nap.already_ended');
  assert.equal(stored(nap.id).ended_at, '2026-07-15 14:00:00');
});

test('the database itself allows one running nap per child', () => {
  const add = (id) => db.prepare("INSERT INTO naps (id, child_id, started_at) VALUES (?, 'a', '2026-07-15 01:00:00')").run(id);
  add('one');
  assert.throws(() => add('two'), /UNIQUE/);
});

test('times are read in the configured timezone; an earlier start and a past nap', async () => {
  zone('America/New_York'); // UTC-4 in July
  const running = await api('POST', 'a/naps', { start: '2026-07-15T08:30' });
  assert.equal(running.body.started_at, '2026-07-15 12:30:00');
  const done = await past('2026-07-14T10:00', '2026-07-14T11:15');
  assert.deepEqual([done.status, done.body.started_at, done.body.ended_at], [201, '2026-07-14 14:00:00', '2026-07-14 15:15:00']);
});

test('a time that happens twice when the clocks go back is the earlier one, on both sides of UTC', async () => {
  for (const [tz, typed, utc] of [
    ['Europe/London', '2026-10-25T01:30', '2026-10-25 00:30:00'],
    ['America/New_York', '2026-11-01T01:30', '2026-11-01 05:30:00'],
    ['Australia/Lord_Howe', '2026-04-05T01:45', '2026-04-04 14:45:00'], // half an hour
    ['Antarctica/Troll', '2026-10-25T01:30', '2026-10-24 23:30:00'], // two hours
    ['Europe/London', '2026-10-25T03:30', '2026-10-25 03:30:00'], // an ordinary time the same night
  ]) {
    db.prepare('DELETE FROM naps').run();
    zone(tz);
    clock('2026-11-02T00:00:00Z');
    const res = await past(typed, typed.replace(/T.*/, 'T05:00'));
    assert.deepEqual([tz, res.body.started_at], [tz, utc]);
  }
});

test('a time the clocks skip moves forward', async () => {
  zone('America/New_York');
  clock('2026-03-09T00:00:00Z');
  assert.equal((await past('2026-03-08T02:30', '2026-03-08T05:00')).body.started_at, '2026-03-08 07:30:00');
});

test('what is not a real date and time is refused', async () => {
  for (const bad of ['', '13:05', '2026-02-31T10:00', '2026-07-15T24:00', '2026-07-15T10:60', '2026-07-15 10:00', null, 5, ['2026-07-15T10:00']]) {
    refused(await api('POST', 'a/naps', { start: bad }), 400, 'nap.time_invalid');
  }
  refused(await api('POST', 'a/naps', { start: '2026-07-15T10:00', end: 'x' }), 400, 'nap.time_invalid');
  refused(await api('POST', 'a/naps', { end: '2026-07-15T10:00' }), 400, 'nap.start_required');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM naps').get().n, 0);
});

test('the rules: not in the future, end after start, at most 12 hours', async () => {
  refused(await api('POST', 'a/naps', { start: '2026-07-15T13:07' }), 400, 'nap.in_future');
  refused(await past('2026-07-15T12:00', '2026-07-15T13:07'), 400, 'nap.in_future');
  refused(await past('2026-07-15T10:00', '2026-07-15T10:00'), 400, 'nap.end_before_start');
  refused(await past('2026-07-15T00:00', '2026-07-15T12:01'), 400, 'nap.too_long');
  refused(await api('POST', 'a/naps', { start: '2026-07-15T01:05' }), 400, 'nap.too_long');
  assert.equal(NAP_MAX_HOURS, 12);
  assert.equal((await past('2026-07-15T00:00', '2026-07-15T12:00')).status, 201, 'exactly 12 hours');
  assert.equal((await api('POST', 'a/naps', { start: '2026-07-15T13:06' })).status, 201, 'a phone clock up to a minute ahead');
});

test('a nap nobody ended cannot be ended "now" the next day, but can with its real end', async () => {
  const { body: nap } = await api('POST', 'a/naps');
  clock('2026-07-16T08:00:00Z');
  const res = await api('POST', `a/naps/${nap.id}/end`);
  refused(res, 400, 'nap.too_long');
  assert.deepEqual(res.body.params, { hours: 12 });
  assert.equal((await api('POST', `a/naps/${nap.id}/end`, { end: '2026-07-15T14:30' })).body.ended_at, '2026-07-15 14:30:00');
});

test('naps of one child cannot overlap; naps that touch, and another child, can', async () => {
  const { body: first } = await past('2026-07-15T09:00', '2026-07-15T10:00');
  for (const [s, e] of [['08:30', '09:01'], ['09:59', '10:30'], ['09:10', '09:20'], ['08:00', '11:00'], ['09:00', '10:00']]) {
    refused(await past(`2026-07-15T${s}`, `2026-07-15T${e}`), 409, 'nap.overlaps');
  }
  refused(await api('POST', 'a/naps', { start: '2026-07-15T09:30' }), 409, 'nap.overlaps');
  assert.equal((await past('2026-07-15T09:00', '2026-07-15T10:00', 'b')).status, 201);
  assert.equal((await past('2026-07-15T08:00', '2026-07-15T09:00')).status, 201);
  const { body: running } = await api('POST', 'a/naps', { start: '2026-07-15T12:00' });
  refused(await past('2026-07-15T11:30', '2026-07-15T12:01'), 409, 'nap.overlaps');
  refused(await api('PATCH', `a/naps/${first.id}`, { end: '2026-07-15T12:30' }), 409, 'nap.overlaps');
  assert.equal((await api('PATCH', `a/naps/${running.id}`, { start: '2026-07-15T10:00' })).status, 200);
});

test('a nap may start in the minute the last one ended in, whatever its seconds', async () => {
  const { body: nap } = await api('POST', 'a/naps', { start: '2026-07-15T12:00' });
  await api('POST', `a/naps/${nap.id}/end`); // 13:05:20, which people see as 13:05
  assert.equal((await api('POST', 'a/naps', { start: '2026-07-15T13:05' })).status, 201);
});

test('an edit changes only the time it sends', async () => {
  const { body: nap } = await api('POST', 'a/naps');
  clock('2026-07-15T14:00:40Z');
  await api('POST', `a/naps/${nap.id}/end`);
  await api('PATCH', `a/naps/${nap.id}`, { start: '2026-07-15T13:00' });
  assert.deepEqual(stored(nap.id), { started_at: '2026-07-15 13:00:00', ended_at: '2026-07-15 14:00:40' });
  await api('PATCH', `a/naps/${nap.id}`, { end: '2026-07-15T13:45' });
  assert.deepEqual(stored(nap.id), { started_at: '2026-07-15 13:00:00', ended_at: '2026-07-15 13:45:00' });
  refused(await api('PATCH', `a/naps/${nap.id}`, {}), 400, 'nap.no_times');
  refused(await api('PATCH', `a/naps/${nap.id}`, { end: null }), 400, 'nap.time_invalid');
  refused(await api('PATCH', `a/naps/${nap.id}`, { end: '2026-07-15T12:00' }), 400, 'nap.end_before_start');
  const { body: running } = await api('POST', 'a/naps');
  assert.equal((await api('PATCH', `a/naps/${running.id}`, { start: '2026-07-15T13:50' })).body.ended_at, null, 'still running');
});

test('a nap of another child, and an unknown child, are not found', async () => {
  const { body: nap } = await api('POST', 'a/naps');
  refused(await api('POST', `b/naps/${nap.id}/end`), 404, 'nap.not_found');
  refused(await api('PATCH', `b/naps/${nap.id}`, { start: '2026-07-15T12:00' }), 404, 'nap.not_found');
  refused(await api('DELETE', `b/naps/${nap.id}`), 404, 'nap.not_found');
  assert.deepEqual(stored(nap.id), { started_at: '2026-07-15 13:05:20', ended_at: null });
  refused(await api('GET', 'nobody/naps'), 404, 'child.not_found');
  refused(await api('POST', 'nobody/naps'), 404, 'child.not_found');
  assert.equal((await api('DELETE', `a/naps/${nap.id}`)).status, 204);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM naps').get().n, 0);
});

test('the list: today and the six days before it in the home timezone, newest first, this child only', async () => {
  zone('America/New_York'); // it is 09:05 on the 15th there; the list starts at midnight on the 9th, 04:00 UTC
  const add = (id, child, start, end) => db.prepare('INSERT INTO naps (id, child_id, started_at, ended_at) VALUES (?, ?, ?, ?)').run(id, child, start, end);
  add('too-old', 'a', '2026-07-09 03:59:59', '2026-07-09 05:00:00');
  add('oldest', 'a', '2026-07-09 04:00:00', '2026-07-09 05:00:00');
  add('newest', 'a', '2026-07-15 10:00:00', '2026-07-15 11:00:00');
  add('other', 'b', '2026-07-15 10:00:00', '2026-07-15 11:00:00');
  add('forgotten', 'a', '2026-07-01 10:00:00', null);
  const { body } = await api('GET', 'a/naps');
  assert.deepEqual(body.naps.map((n) => n.id), ['newest', 'oldest']);
  assert.equal(body.running.id, 'forgotten', 'a running nap is shown however old it is');
});

test('soundAlerts: what the camera settings allow now, by the best camera', async () => {
  const state = async () => (await api('GET', 'a/naps')).body.soundAlerts;
  const set = (id, col, v) => db.prepare(`UPDATE cameras SET ${col} = ? WHERE id = ?`).run(v, id);
  makeCamera(db, { id: 'elsewhere', childId: 'b', extra: { detect_sound_enabled: 1 } });
  assert.equal(await state(), 'no_camera');
  makeCamera(db, { id: 'c1', childId: 'a', extra: { detect_sound_enabled: 0 } });
  assert.equal(await state(), 'off');
  set('c1', 'detect_sound_enabled', 1);
  assert.equal(await state(), 'on');
  set('c1', 'disabled', 1);
  assert.equal(await state(), 'off', 'a camera that is off hears nothing');
  set('c1', 'disabled', 0);
  // 20:00-07:00, and it is 13:05.
  set('c1', 'detect_schedule_enabled', 1); set('c1', 'detect_start', 1200); set('c1', 'detect_end', 420);
  assert.equal(await state(), 'outside_hours');
  set('c1', 'alerts_snoozed_until', NOW + 60_000);
  assert.equal(await state(), 'silenced');
  makeCamera(db, { id: 'c2', childId: 'a', extra: { detect_sound_enabled: 1 } });
  assert.equal(await state(), 'on', 'one camera that can alert is enough');
});

test('soundCanBeHeld: a running nap has stopped lifting the hold, only where the hold is in use', async () => {
  const held = async () => (await api('GET', 'a/naps')).body.soundCanBeHeld;
  const child = (track, hold, from, to) => db.prepare(`UPDATE children SET track_sleep = ?, hold_alerts_until_asleep = ?,
    sleep_window_start = ?, sleep_window_end = ? WHERE id = 'a'`).run(track, hold, from, to);
  try {
    child(1, 1, '22:00', '23:00');
    assert.equal(await held(), false, 'no nap');
    const { body: nap } = await api('POST', 'a/naps'); // 13:05:20
    assert.equal(await held(), false);
    clock('2026-07-15T19:05:19Z');
    assert.equal(await held(), false);
    clock('2026-07-15T19:05:20Z');
    assert.equal(await held(), true, '6 hours');
    child(1, 0, '22:00', '23:00');
    assert.equal(await held(), false, 'the hold is off');
    child(0, 1, '22:00', '23:00');
    assert.equal(await held(), false, 'the hold does nothing without Track sleep');
    child(1, 1, '15:00', '16:00');
    clock('2026-07-15T14:54:00Z');
    assert.equal(await held(), false);
    clock('2026-07-15T14:55:00Z');
    assert.equal(await held(), true, 'bedtime');
    await api('POST', `a/naps/${nap.id}/end`);
    assert.equal(await held(), false, 'the nap is over');
  } finally { child(1, 0, '19:00', '07:00'); }
});

test('deleting a child deletes its naps even where foreign keys are not enforced', () => {
  makeChild(db, { id: 'gone' });
  const add = (id, child) => db.prepare("INSERT INTO naps (id, child_id, started_at) VALUES (?, ?, '2026-07-15 01:00:00')").run(id, child);
  add('gone-nap', 'gone');
  add('kept-nap', 'a');
  db.pragma('foreign_keys = OFF');
  try { purgeChild('gone'); } finally { db.pragma('foreign_keys = ON'); }
  assert.deepEqual(db.prepare('SELECT id FROM naps').all().map((n) => n.id), ['kept-nap']);
});
