// GET / PUT /api/cameras/:id/climate (which ESPHome sensors a camera's room climate is read from) and the one additive key
// `climate_esphome` on the camera list. What must hold: only an admin can read or change it; only a sensor that Nightlight
// can really read is accepted (active, numeric, the right device class, a unit it understands); a refused request changes
// NOTHING (even its valid half); null clears and an absent key leaves a part alone; the list carries `climate_esphome` for
// an ESPHome camera and for no other.
import { test, after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs, makeUser, makeSession, signToken, makeCamera, mountRouter, call } from './helpers/harness.js';

useTempDataDir();
const { default: db } = await import('../src/db.js');
const manager = await import('../src/lib/esphomeManager.js');
const { default: router } = await import('../src/routes/cameras.js');

let server, admin, caregiver, dev;
const url = (p) => `${server.url}/api/cameras${p}`;
const connected = { state: 'connected', encrypted: false, error_code: null, error: null };
const entity = (object_id, kind, device_class, unit) => ({ object_id, kind, name: `Name of ${object_id}`, device_class, unit,
  state_class: null, entity_category: null, ignored: false });
const stored = (id) => db.prepare('SELECT climate_esphome_temp AS t, climate_esphome_humidity AS h FROM cameras WHERE id = ?').get(id);
const eid = (objectId) => db.prepare('SELECT id FROM esphome_entities WHERE device_id = ? AND object_id = ?').get(dev.id, objectId).id;
const put = (id, body, token = admin) => call(url(`/${id}/climate`), { method: 'PUT', token, body });
const clock = () => Date.now();

before(async () => {
  server = await mountRouter('/api/cameras', router);
  const a = makeUser(db, { id: 'cl-admin', username: 'cl-admin', role: 'admin' });
  const c = makeUser(db, { id: 'cl-care', username: 'cl-care', role: 'caregiver' });
  admin = signToken({ id: a.id, username: a.username, role: a.role, sid: makeSession(db, a.id) });
  caregiver = signToken({ id: c.id, username: c.username, role: c.role, sid: makeSession(db, c.id) });
  const id = Number(db.prepare("INSERT INTO esphome_devices (name, host) VALUES ('Nursery node', '127.0.0.1')").run().lastInsertRowid);
  const hooks = {};
  manager.refreshEsphome({
    open: async (_config, callbacks) => {
      Object.assign(hooks, callbacks);
      callbacks.onEntities([
        entity('temp', 'sensor', 'temperature', '°C'), entity('temp_f', 'sensor', 'temperature', '°F'),
        entity('temp_k', 'sensor', 'temperature', 'K'), entity('hum', 'sensor', 'humidity', '%'),
        entity('lux', 'sensor', 'illuminance', 'lx'), entity('door', 'binary_sensor', 'temperature', null),
        entity('silent', 'sensor', 'temperature', '°C'),
      ]);
      callbacks.onConnection(connected);
      return { close() {} };
    },
    clock,
  });
  await Promise.resolve();
  dev = { id, hooks };
  hooks.onState({ objectId: 'temp', kind: 'sensor', value: 21.5, missing: false });
  hooks.onState({ objectId: 'hum', kind: 'sensor', value: 48, missing: false });
});
after(async () => { manager.stopEsphomeSampler(); manager.stopEsphome(); await server.close(); cleanupTempDataDirs(); });
beforeEach(() => {
  db.prepare('DELETE FROM cameras').run();
  makeCamera(db, { id: 'cam-a', name: 'Bed' });
});

test('both routes are admin only, and an unknown camera is a 404', async () => {
  for (const method of ['GET', 'PUT']) {
    const body = method === 'PUT' ? { temperature_entity: null } : undefined;
    assert.equal((await call(url('/cam-a/climate'), { method, body })).status, 401);
    assert.equal((await call(url('/cam-a/climate'), { method, token: caregiver, body })).status, 403);
    assert.equal((await call(url('/nope/climate'), { method, token: admin, body })).status, 404);
  }
});

test('a new camera has no ESPHome sensor chosen', () => {
  assert.deepEqual(stored('cam-a'), { t: null, h: null });
});

test('GET offers only sensors Nightlight can read, with their live value, and says which is reporting', async () => {
  const r = await call(url('/cam-a/climate'), { token: admin });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.candidates.temperature.map((e) => [e.id, e.name, e.device, e.unit, e.value]), [
    [eid('temp'), 'Name of temp', 'Nursery node', '°C', 21.5],
    [eid('temp_f'), 'Name of temp_f', 'Nursery node', '°F', null],
    [eid('silent'), 'Name of silent', 'Nursery node', '°C', null],
  ], 'not Kelvin, not a binary sensor, not another device class');
  assert.deepEqual(r.body.candidates.humidity.map((e) => e.id), [eid('hum')]);
  assert.deepEqual(r.body.status, { temperature: null, humidity: null });
  assert.equal(r.body.temperature_entity, null);
  assert.equal(r.body.has_mqtt_topic, false);
  assert.equal(r.body.overridden_by_nightlight_camera, false);
});

test('GET status: ok when reporting, waiting when chosen but silent, missing when the sensor is gone', async () => {
  const ok = eid('temp'); const silent = eid('silent');
  assert.equal((await put('cam-a', { temperature_entity: ok, humidity_entity: eid('hum') })).status, 200);
  let r = await call(url('/cam-a/climate'), { token: admin });
  assert.deepEqual(r.body.status, { temperature: 'ok', humidity: 'ok' });
  assert.deepEqual(r.body.now, { temperature: 21.5, humidity: 48 });
  await put('cam-a', { temperature_entity: silent });
  r = await call(url('/cam-a/climate'), { token: admin });
  assert.equal(r.body.status.temperature, 'waiting');
  db.prepare('UPDATE esphome_entities SET active = 0 WHERE id = ?').run(silent);
  r = await call(url('/cam-a/climate'), { token: admin });
  assert.equal(r.body.status.temperature, 'missing', 'retired: kept, shown as gone');
  assert.equal(r.body.temperature_entity, silent, 'the choice itself is not thrown away');
  db.prepare('UPDATE esphome_entities SET active = 1 WHERE id = ?').run(silent);
});

test('PUT stores the choice, null clears one part, an absent key leaves it alone', async () => {
  const t = eid('temp'); const h = eid('hum');
  assert.deepEqual((await put('cam-a', { temperature_entity: t, humidity_entity: h })).body, { temperature_entity: t, humidity_entity: h });
  assert.deepEqual(stored('cam-a'), { t, h });
  assert.deepEqual((await put('cam-a', { humidity_entity: null })).body, { temperature_entity: t, humidity_entity: null });
  assert.deepEqual(stored('cam-a'), { t, h: null }, 'temperature untouched');
  assert.deepEqual((await put('cam-a', {})).body, { temperature_entity: t, humidity_entity: null });
  assert.deepEqual((await put('cam-a', { temperature_entity: null })).body, { temperature_entity: null, humidity_entity: null });
  assert.deepEqual(stored('cam-a'), { t: null, h: null });
});

test('PUT refuses what Nightlight could not read, with a 4xx and its message, and changes nothing, not even the valid half', async () => {
  const before = eid('temp');
  await put('cam-a', { temperature_entity: before });
  const cases = [
    [{ temperature_entity: '5' }, /sensor id or null/],
    [{ temperature_entity: 1.5 }, /sensor id or null/],
    [{ temperature_entity: 99999 }, /not reported by any ESPHome device/],
    [{ temperature_entity: eid('hum') }, /not a temperature sensor/],
    [{ humidity_entity: eid('temp') }, /not a humidity sensor/],
    [{ temperature_entity: eid('temp_k') }, /another unit/],
    [{ temperature_entity: eid('door') }, /not reported by any ESPHome device/],
    [{ temperature_entity: eid('temp_f'), humidity_entity: eid('lux') }, /not a humidity sensor/],
  ];
  for (const [body, message] of cases) {
    const r = await put('cam-a', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.body.error, message);
    assert.deepEqual(stored('cam-a'), { t: before, h: null }, `${JSON.stringify(body)} changed something`);
  }
  const retired = eid('silent');
  db.prepare('UPDATE esphome_entities SET active = 0 WHERE id = ?').run(retired);
  assert.equal((await put('cam-a', { temperature_entity: retired })).status, 400, 'a retired sensor cannot be chosen');
  db.prepare('UPDATE esphome_entities SET active = 1 WHERE id = ?').run(retired);
});

test('the camera list carries climate_esphome for an ESPHome camera only, in Celsius and percent', async () => {
  makeCamera(db, { id: 'cam-plain', name: 'Plain' });
  makeCamera(db, { id: 'cam-api', name: 'Api', extra: { sensor_source: 'nightlight-api' } });
  await put('cam-a', { temperature_entity: eid('temp_f'), humidity_entity: eid('hum') });
  await put('cam-api', { temperature_entity: eid('temp') });
  dev.hooks.onState({ objectId: 'temp_f', kind: 'sensor', value: 70, missing: false });
  const list = (await call(url(''), { token: admin })).body;
  const by = (id) => list.find((c) => c.id === id);
  assert.deepEqual(by('cam-a').climate_esphome, { temperature: 21.11, humidity: 48 });
  assert.equal('climate_esphome' in by('cam-plain'), false);
  assert.equal('climate_esphome' in by('cam-api'), false, 'a Nightlight Camera with climate on shows its own, not ESPHome');
  const asCaregiver = (await call(url(''), { token: caregiver })).body;
  assert.deepEqual(asCaregiver.find((c) => c.id === 'cam-a').climate_esphome, { temperature: 21.11, humidity: 48 });
});

test('GET says when a Nightlight Camera climate switch overrides the choice, and whether an MQTT topic is kept', async () => {
  db.prepare("UPDATE cameras SET sensor_source = 'nightlight-api', mqtt_topic = 'zigbee/room' WHERE id = 'cam-a'").run();
  let r = await call(url('/cam-a/climate'), { token: admin });
  assert.equal(r.body.overridden_by_nightlight_camera, true);
  assert.equal(r.body.has_mqtt_topic, true);
  db.prepare("UPDATE cameras SET sensor_groups = '{\"climate\":false}' WHERE id = 'cam-a'").run();
  r = await call(url('/cam-a/climate'), { token: admin });
  assert.equal(r.body.overridden_by_nightlight_camera, false);
});
