// GET / PUT /api/cameras/:id/climate (which ESPHome sensors a camera's room climate is read from) and the one additive key
// `climate_esphome` on the camera list. What must hold: only an admin can read or change it; only a sensor that Nightlight
// can really read is accepted (active, numeric, the right device class, a unit it understands); a refused request changes
// NOTHING (even its valid half); null clears and an absent key leaves a part alone; the list carries `climate_esphome` for
// an ESPHome camera and for no other.
import { test, mock, after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs, makeUser, makeSession, signToken, makeCamera, mountRouter, call } from './helpers/harness.js';

useTempDataDir();
// mqttClient keeps live readings in memory with no setter, so a table of readings stands in for getReading (the rest of the
// module is the real one). It is not in test:core's include list, so mocking it cannot corrupt the coverage run. It lets
// the Off test see a reading that WOULD be on the tile if the camera were not Off.
const realMqtt = await import('../src/lib/mqttClient.js');
const mqttReadings = {};
mock.module('../src/lib/mqttClient.js', { exports: { ...realMqtt, getReading: (topic) => mqttReadings[topic] || null } });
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
  assert.deepEqual((await put('cam-a', { temperature_entity: t, humidity_entity: h })).body, { temperature_entity: t, humidity_entity: h, mqtt_topic: '', off: false });
  assert.deepEqual(stored('cam-a'), { t, h });
  assert.deepEqual((await put('cam-a', { humidity_entity: null })).body, { temperature_entity: t, humidity_entity: null, mqtt_topic: '', off: false });
  assert.deepEqual(stored('cam-a'), { t, h: null }, 'temperature untouched');
  assert.deepEqual((await put('cam-a', {})).body, { temperature_entity: t, humidity_entity: null, mqtt_topic: '', off: false });
  assert.deepEqual((await put('cam-a', { temperature_entity: null })).body, { temperature_entity: null, humidity_entity: null, mqtt_topic: '', off: false });
  assert.deepEqual(stored('cam-a'), { t: null, h: null });
});

const topicOf = (id) => db.prepare('SELECT mqtt_topic FROM cameras WHERE id = ?').get(id).mqtt_topic;

test('PUT saves the MQTT topic on its own: trimmed, cleared by null or blank, left alone when absent, and GET returns it', async () => {
  db.prepare("UPDATE cameras SET mqtt_topic = 'zigbee/old' WHERE id = 'cam-a'").run();
  assert.equal((await call(url('/cam-a/climate'), { token: admin })).body.mqtt_topic, 'zigbee/old');
  assert.equal((await put('cam-a', { humidity_entity: null })).body.mqtt_topic, 'zigbee/old', 'absent: untouched');
  assert.equal(topicOf('cam-a'), 'zigbee/old');
  assert.deepEqual((await put('cam-a', { mqtt_topic: '  zigbee/new-room  ' })).body.mqtt_topic, 'zigbee/new-room');
  assert.equal(topicOf('cam-a'), 'zigbee/new-room');
  assert.equal((await put('cam-a', { mqtt_topic: '   ' })).body.mqtt_topic, '');
  assert.equal(topicOf('cam-a'), null, 'blank clears');
  await put('cam-a', { mqtt_topic: 'zigbee/again' });
  assert.equal((await put('cam-a', { mqtt_topic: null })).status, 200);
  assert.equal(topicOf('cam-a'), null, 'null clears');
});

test('a refused MQTT topic changes nothing, not even a valid sensor choice sent with it', async () => {
  db.prepare("UPDATE cameras SET mqtt_topic = 'zigbee/keep' WHERE id = 'cam-a'").run();
  for (const bad of [5, true, ['a/b'], { a: 1 }, 'x'.repeat(513)]) {
    const r = await put('cam-a', { mqtt_topic: bad, temperature_entity: eid('temp') });
    assert.equal(r.status, 400, JSON.stringify(bad).slice(0, 40));
    assert.deepEqual(stored('cam-a'), { t: null, h: null });
    assert.equal(topicOf('cam-a'), 'zigbee/keep');
  }
  assert.equal((await put('cam-a', { mqtt_topic: 'x'.repeat(512) })).status, 200, 'the bound is inclusive');
  // The limit travels as a param so the French sentence can say it too (#1282 phase 4b).
  const tooLong = await put('cam-a', { mqtt_topic: 'x'.repeat(513) });
  assert.deepEqual(tooLong.body, { error: 'The MQTT topic is too long (at most 512 characters).', code: 'camera.mqtt_topic_too_long', params: { max: 512 } });
  const notText = await put('cam-a', { mqtt_topic: 5 });
  assert.deepEqual(notText.body, { error: 'mqtt_topic must be text or null', code: 'camera.mqtt_topic_text' });
});

test('PUT refuses what Nightlight could not read, with a 4xx and its message, and changes nothing, not even the valid half', async () => {
  const before = eid('temp');
  await put('cam-a', { temperature_entity: before });
  const cases = [
    [{ temperature_entity: '5' }, /sensor id or null/, 'camera.sensor_id_invalid'],
    [{ temperature_entity: 1.5 }, /sensor id or null/, 'camera.sensor_id_invalid'],
    [{ temperature_entity: 99999 }, /not reported by any ESPHome device/, 'camera.sensor_unknown'],
    [{ temperature_entity: eid('hum') }, /not a temperature sensor/, 'camera.sensor_not_temperature'],
    [{ humidity_entity: eid('temp') }, /not a humidity sensor/, 'camera.sensor_not_humidity'],
    [{ temperature_entity: eid('temp_k') }, /another unit/, 'camera.sensor_unit_temperature'],
    [{ temperature_entity: eid('door') }, /not reported by any ESPHome device/, 'camera.sensor_unknown'],
    [{ temperature_entity: eid('temp_f'), humidity_entity: eid('lux') }, /not a humidity sensor/, 'camera.sensor_not_humidity'],
  ];
  for (const [body, message, code] of cases) {
    const r = await put('cam-a', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.body.error, message);
    assert.equal(r.body.code, code, JSON.stringify(body)); // the browser translates by this (#1282 phase 4b)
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

const offOf = (id) => db.prepare('SELECT climate_off FROM cameras WHERE id = ?').get(id).climate_off;

test('Off is its own switch: PUT sets and clears it, GET reports it, and the topic and sensors are kept', async () => {
  db.prepare("UPDATE cameras SET mqtt_topic = 'zigbee/keep' WHERE id = 'cam-a'").run();
  await put('cam-a', { temperature_entity: eid('temp') });
  assert.equal((await call(url('/cam-a/climate'), { token: admin })).body.off, false, 'off by default means ON');
  const r = await put('cam-a', { off: true });
  assert.equal(r.body.off, true);
  assert.equal(offOf('cam-a'), 1);
  assert.deepEqual(stored('cam-a'), { t: eid('temp'), h: null }, 'the sensor choice survives Off');
  assert.equal(topicOf('cam-a'), 'zigbee/keep', 'so does the topic');
  assert.equal((await call(url('/cam-a/climate'), { token: admin })).body.off, true);
  assert.equal((await put('cam-a', { humidity_entity: null })).body.off, true, 'an absent off leaves it alone');
  assert.equal((await put('cam-a', { off: false })).body.off, false);
  assert.equal(offOf('cam-a'), 0);
});

test('choosing a sensor turns Off off, unless the same request says off; a non-boolean off is refused and changes nothing', async () => {
  await put('cam-a', { off: true });
  assert.equal((await put('cam-a', { temperature_entity: eid('temp') })).body.off, false, 'picking a sensor is asking for climate');
  await put('cam-a', { off: true });
  assert.equal((await put('cam-a', { temperature_entity: eid('temp'), off: true })).body.off, true, 'an explicit off wins');
  for (const bad of ['true', 1, 0, null, [true]]) {
    const r = await put('cam-a', { off: bad, mqtt_topic: 'zigbee/never' });
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.match(r.body.error, /off must be true or false/);
    assert.equal(offOf('cam-a'), 1);
    assert.notEqual(topicOf('cam-a'), 'zigbee/never', 'a refused request changes nothing');
  }
  // A refused sensor does not clear Off either.
  assert.equal((await put('cam-a', { temperature_entity: eid('hum') })).status, 400);
  assert.equal(offOf('cam-a'), 1);
});

test('an Off ESPHome camera carries no climate_esphome in the list; a Nightlight Camera whose climate is on ignores Off', async () => {
  await put('cam-a', { temperature_entity: eid('temp') });
  const read = async () => (await call(url(''), { token: admin })).body.find((c) => c.id === 'cam-a');
  assert.ok((await read()).climate_esphome, 'on: the tile has its reading');
  await put('cam-a', { off: true });
  assert.equal('climate_esphome' in await read(), false, 'off: nothing for the tile');
  assert.equal((await read()).climate_off, 1, 'the flag itself is in the camera answer, for the screens');
  // The MQTT reading is withheld too: a topic with a live reading shows it on the tile when on, and nothing when Off.
  db.prepare("UPDATE cameras SET mqtt_topic = 'zigbee/live' WHERE id = 'cam-a'").run();
  mqttReadings['zigbee/live'] = { temperature: 30.5, humidity: 61, receivedAt: Date.now() };
  assert.equal((await read()).mqtt, null, 'off: no MQTT reading either');
  await put('cam-a', { off: false });
  assert.deepEqual((await read()).mqtt, mqttReadings['zigbee/live'], 'on again: the reading is back');
  await put('cam-a', { off: true });
  db.prepare("UPDATE cameras SET sensor_source = 'nightlight-api' WHERE id = 'cam-a'").run();
  assert.equal('climate_esphome' in await read(), false, 'API climate on: still not ESPHome (it has its own source)');
});
