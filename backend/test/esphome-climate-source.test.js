// A camera's room temperature and humidity can come from an ESPHome sensor instead of its MQTT topic
// (lib/climateSource.js, lib/sensorSampler.js). The owner's reason: the MQTT sensor was unreliable.
//
// What must hold, and the test that fails without it:
//  - the chosen ESPHome sensor's LIVE value lands in sensor_readings under the camera's id, with no MQTT topic at all;
//  - ONE source: while ESPHome is chosen the MQTT reading is never written, not even when the ESPHome sensor is silent
//    (no fallback, no blend), and a Nightlight Camera's own climate switch still wins over both;
//  - a value that is stale, from a disconnected device, from a retired or deleted sensor, in an unreadable unit or
//    outside the plausible range writes nothing (or, for one of the two readings, null for that part).
//
// The device is the REAL esphomeManager driven by a fake transport (the pattern of esphome-manager.test.js); only
// mqttClient is replaced, by a table of readings (it keeps live values in memory and has no setter). mqttClient is not in
// test:core's include list, so mocking it cannot corrupt the coverage run.
import { test, mock, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs, makeCamera } from './helpers/harness.js';

useTempDataDir();
const mqtt = {};
mock.module('../src/lib/mqttClient.js', { exports: { getReading: (topic) => mqtt[topic] || null } });
const { default: db } = await import('../src/db.js');
const manager = await import('../src/lib/esphomeManager.js');
const { sampleSensorReadings } = await import('../src/lib/sensorSampler.js');
const { esphomeClimateReading, CLIMATE_ESPHOME_FRESH_MS, usesEsphomeClimate } = await import('../src/lib/climateSource.js');

after(() => { manager.stopEsphomeSampler(); manager.stopEsphome(); cleanupTempDataDirs(); });

const T0 = 1_000_000 * 60_000;
let now = T0;
const connected = { state: 'connected', encrypted: false, error_code: null, error: null };
const sensor = (object_id, device_class, unit) => ({ object_id, kind: 'sensor', name: object_id, device_class, unit,
  state_class: null, entity_category: null, ignored: false });
const rows = () => db.prepare('SELECT camera_id, temperature, humidity, simulated FROM sensor_readings ORDER BY id').all();

// One enabled device with the given sensors, already connected; every earlier device is switched off first.
async function bringUp(entities) {
  manager.stopEsphome();
  db.prepare('UPDATE esphome_devices SET enabled = 0').run();
  const id = Number(db.prepare("INSERT INTO esphome_devices (name, host) VALUES ('Room', '127.0.0.1')").run().lastInsertRowid);
  const hooks = {};
  const open = async (_config, callbacks) => {
    Object.assign(hooks, callbacks);
    callbacks.onEntities(entities);
    callbacks.onConnection(connected);
    return { close() {} };
  };
  manager.refreshEsphome({ open, clock: () => now });
  await Promise.resolve();
  const entityId = (objectId) => db.prepare('SELECT id FROM esphome_entities WHERE device_id = ? AND object_id = ?').get(id, objectId).id;
  const send = (objectId, value) => hooks.onState({ objectId, kind: 'sensor', value, missing: false });
  return { id, hooks, entityId, send };
}
const choose = (camId, t, h) => db.prepare('UPDATE cameras SET climate_esphome_temp = ?, climate_esphome_humidity = ? WHERE id = ?').run(t ?? null, h ?? null, camId);

beforeEach(() => {
  now = T0;
  for (const k of Object.keys(mqtt)) delete mqtt[k];
  db.prepare('DELETE FROM cameras').run();
  db.prepare('DELETE FROM sensor_readings').run();
});

test('an ESPHome camera writes the sensors live value under its id, and needs no MQTT topic', async () => {
  const dev = await bringUp([sensor('temp', 'temperature', '°C'), sensor('hum', 'humidity', '%')]);
  dev.send('temp', 21.5); dev.send('hum', 48);
  makeCamera(db, { id: 'esp-cam' });
  choose('esp-cam', dev.entityId('temp'), dev.entityId('hum'));
  assert.equal(sampleSensorReadings(now), 1);
  assert.deepEqual(rows(), [{ camera_id: 'esp-cam', temperature: 21.5, humidity: 48, simulated: 0 }]);
});

test('ONE source: while ESPHome is chosen the MQTT reading is never written, even when the ESPHome sensor is silent', async () => {
  const dev = await bringUp([sensor('temp', 'temperature', '°C')]);
  makeCamera(db, { id: 'both', extra: { mqtt_topic: 't-both' } });
  mqtt['t-both'] = { temperature: 30.1, humidity: 70, receivedAt: now };
  choose('both', dev.entityId('temp'), null);
  // The ESPHome sensor has not reported: a gap, NOT the MQTT value.
  assert.equal(sampleSensorReadings(now), 0);
  assert.deepEqual(rows(), []);
  // Once it reports, only its value is written: one row, MQTT's 30.1 / 70 nowhere in it.
  dev.send('temp', 19.25);
  assert.equal(sampleSensorReadings(now), 1);
  assert.deepEqual(rows(), [{ camera_id: 'both', temperature: 19.25, humidity: null, simulated: 0 }]);
});

test('clearing the choice hands the camera back to its MQTT topic, which was kept', async () => {
  const dev = await bringUp([sensor('temp', 'temperature', '°C')]);
  dev.send('temp', 19.25);
  makeCamera(db, { id: 'back', extra: { mqtt_topic: 't-back' } });
  mqtt['t-back'] = { temperature: 22, humidity: 40, receivedAt: now };
  choose('back', dev.entityId('temp'), null);
  assert.deepEqual([sampleSensorReadings(now), rows()[0].temperature], [1, 19.25]);
  choose('back', null, null);
  assert.equal(sampleSensorReadings(now), 1);
  assert.deepEqual(rows().map((r) => r.temperature), [19.25, 22]);
});

test('a Nightlight Camera whose own climate switch is on still wins over ESPHome and MQTT', async () => {
  const dev = await bringUp([sensor('temp', 'temperature', '°C')]);
  dev.send('temp', 20);
  makeCamera(db, { id: 'api', extra: { mqtt_topic: 't-api', sensor_source: 'nightlight-api' } });
  mqtt['t-api'] = { temperature: 25, humidity: 50, receivedAt: now };
  choose('api', dev.entityId('temp'), null);
  assert.equal(sampleSensorReadings(now), 0);
  db.prepare("UPDATE cameras SET sensor_groups = '{\"climate\":false}' WHERE id = 'api'").run();
  assert.equal(sampleSensorReadings(now), 1, 'climate off: ESPHome has it');
  assert.equal(rows()[0].temperature, 20);
});

test('only the humidity sensor chosen: the row has humidity and a null temperature', async () => {
  const dev = await bringUp([sensor('hum', 'humidity', '%')]);
  dev.send('hum', 55);
  makeCamera(db, { id: 'h-only' });
  choose('h-only', null, dev.entityId('hum'));
  assert.equal(sampleSensorReadings(now), 1);
  assert.deepEqual(rows(), [{ camera_id: 'h-only', temperature: null, humidity: 55, simulated: 0 }]);
});

test('a value is current for exactly 15 minutes, no longer; a value stamped in the future is not current', async () => {
  const dev = await bringUp([sensor('temp', 'temperature', '°C')]);
  dev.send('temp', 21);
  const cam = { climate_esphome_temp: dev.entityId('temp') };
  assert.equal(esphomeClimateReading(cam, T0 + CLIMATE_ESPHOME_FRESH_MS).temperature, 21);
  assert.equal(esphomeClimateReading(cam, T0 + CLIMATE_ESPHOME_FRESH_MS + 1).temperature, null);
  assert.equal(esphomeClimateReading(cam, T0 - 1).temperature, null, 'a clock that stepped back');
});

test('nothing is written for a disconnected device, a retired sensor or a deleted one', async () => {
  const dev = await bringUp([sensor('temp', 'temperature', '°C')]);
  dev.send('temp', 21);
  makeCamera(db, { id: 'gone' });
  const id = dev.entityId('temp');
  choose('gone', id, null);
  assert.equal(sampleSensorReadings(now), 1);
  db.prepare('DELETE FROM sensor_readings').run();

  dev.hooks.onConnection({ state: 'disconnected', encrypted: false, error_code: 'CLOSED', error: 'closed' });
  assert.equal(sampleSensorReadings(now), 0, 'a dropped device does not hand back its last value');
  dev.hooks.onConnection(connected);
  assert.equal(sampleSensorReadings(now), 0, 'reconnected but has not reported since');
  dev.send('temp', 22);
  assert.equal(sampleSensorReadings(now), 1);
  db.prepare('DELETE FROM sensor_readings').run();

  db.prepare('UPDATE esphome_entities SET active = 0 WHERE id = ?').run(id);
  assert.equal(sampleSensorReadings(now), 0, 'retired');
  db.prepare('DELETE FROM esphome_entities WHERE id = ?').run(id);
  assert.equal(sampleSensorReadings(now), 0, 'deleted: the pointer is kept and simply finds nothing');
});

test('units: Fahrenheit is converted and rounded, a mis-typed degree sign is read, another unit is refused', async () => {
  const dev = await bringUp([sensor('f', 'temperature', '°F'), sensor('ord', 'temperature', 'ºC'), sensor('k', 'temperature', 'K'),
    sensor('pct', 'humidity', '%'), sensor('frac', 'humidity', 'ratio')]);
  const at = (objectId, value, kind) => {
    dev.send(objectId, value);
    return esphomeClimateReading(kind === 'h' ? { climate_esphome_humidity: dev.entityId(objectId) } : { climate_esphome_temp: dev.entityId(objectId) }, now);
  };
  assert.equal(at('f', 70).temperature, 21.11);
  assert.equal(at('ord', 21.5).temperature, 21.5);
  assert.equal(at('k', 294).temperature, null, 'Kelvin is not guessed at');
  assert.equal(at('pct', 48, 'h').humidity, 48);
  assert.equal(at('frac', 0.5, 'h').humidity, null, 'humidity must be in %');
});

test('an implausible value is dropped: a sensor fault must not become a night average', async () => {
  const dev = await bringUp([sensor('temp', 'temperature', '°C'), sensor('hum', 'humidity', '%')]);
  makeCamera(db, { id: 'fault' });
  choose('fault', dev.entityId('temp'), dev.entityId('hum'));
  dev.send('temp', 85.5); dev.send('hum', 100.5);
  assert.equal(sampleSensorReadings(now), 0);
  // Past the bound by less than the rounding step: still ignored (the limit is checked before rounding).
  dev.send('temp', 85.004); dev.send('hum', 100.004);
  assert.equal(sampleSensorReadings(now), 0);
  dev.send('temp', 85); dev.send('hum', 120);
  assert.equal(sampleSensorReadings(now), 1);
  assert.deepEqual(rows().map((r) => [r.temperature, r.humidity]), [[85, null]], 'the bound is inclusive; the bad half is null');
  dev.send('temp', -40.5);
  db.prepare('DELETE FROM sensor_readings').run();
  assert.equal(sampleSensorReadings(now), 0);
});

test('a binary sensor is never read as a temperature, even with a temperature device class and a pointer set directly', async () => {
  const dev = await bringUp([{ object_id: 'door', kind: 'binary_sensor', name: 'door', device_class: 'temperature', unit: '°C',
    state_class: null, entity_category: null, ignored: false }]);
  dev.hooks.onState({ objectId: 'door', kind: 'binary_sensor', value: 1, missing: false });
  assert.deepEqual(esphomeClimateReading({ climate_esphome_temp: dev.entityId('door') }, now), { temperature: null, humidity: null });
});

test('a sensor of the wrong device class is never read, and a camera with no source at all is not sampled', async () => {
  const dev = await bringUp([sensor('lux', 'illuminance', 'lx'), sensor('temp', 'temperature', '°C')]);
  dev.send('lux', 50); dev.send('temp', 21);
  const lux = dev.entityId('lux');
  assert.deepEqual(esphomeClimateReading({ climate_esphome_temp: lux, climate_esphome_humidity: lux }, now), { temperature: null, humidity: null });
  makeCamera(db, { id: 'none' });
  makeCamera(db, { id: 'off-cam' });
  db.prepare('UPDATE cameras SET disabled = 1 WHERE id = ?').run('off-cam');
  choose('off-cam', dev.entityId('temp'), null);
  assert.equal(sampleSensorReadings(now), 0, 'no source: nothing; a disabled camera: nothing');
  assert.equal(usesEsphomeClimate({}), false);
  assert.equal(usesEsphomeClimate({ climate_esphome_humidity: 3 }), true);
});

test('OFF: neither the MQTT topic nor an ESPHome sensor is read, the choice is kept, and switching back resumes', async () => {
  const dev = await bringUp([sensor('temp', 'temperature', '°C')]);
  dev.send('temp', 21);
  makeCamera(db, { id: 'esp-off' });
  makeCamera(db, { id: 'mqtt-off', extra: { mqtt_topic: 't-off' } });
  mqtt['t-off'] = { temperature: 25, humidity: 50, receivedAt: now };
  choose('esp-off', dev.entityId('temp'), null);
  db.prepare("UPDATE cameras SET climate_off = 1 WHERE id IN ('esp-off', 'mqtt-off')").run();
  assert.equal(sampleSensorReadings(now), 0);
  assert.deepEqual(rows(), []);
  db.prepare("UPDATE cameras SET climate_off = 0 WHERE id IN ('esp-off', 'mqtt-off')").run();
  assert.equal(sampleSensorReadings(now), 2, 'the sensor and the topic were never forgotten');
  assert.deepEqual(rows().map((r) => [r.camera_id, r.temperature]).sort(), [['esp-off', 21], ['mqtt-off', 25]]);
});
