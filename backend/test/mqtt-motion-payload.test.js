// #564: pin camera-native MQTT motion payloads and the broker-message path that gates alerts.
import { test, mock, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { useTempDataDir, cleanupTempDataDirs, makeCamera, makeChild } from './helpers/harness.js';

useTempDataDir();

const broker = new EventEmitter();
broker.subscribe = (_topics, done) => done?.(null);
broker.end = () => {};
const alerts = [];
// Keep the real DB and dispatch logic; replace only the broker socket and the alert side effect.
mock.module('mqtt', { exports: { default: { connect: () => broker } } });
mock.module('../src/lib/detectionAlert.js', {
  exports: { fireDetectionAlert: (...args) => { alerts.push(args); return Promise.resolve(); } },
});

const { default: db } = await import('../src/db.js');
const { isMotionPayload, getReading, refreshMqttConnection, stopMqtt, forgetMqttMotionAlert, _mqttMotionStampForTests, _setMqttMotionStampForTests } = await import('../src/lib/mqttClient.js');
const { _reset, _state: holdState } = await import('../src/lib/alertHold.js');
const { _state } = await import('../src/lib/wakeWatcher.js');
const { childWindowKeyNow } = await import('../src/lib/sleepAnalysis.js');

after(() => {
  stopMqtt();
  db.close();
  cleanupTempDataDirs();
});

test('#919 MQTT cooldown cannot start a hold, held motion keeps its stamp, release fires', () => {
  const id = 'hold-mqtt';
  const childId = 'hold-mqtt-child';
  const topic = 'test/hold/motion';
  const pad = (n) => String(n).padStart(2, '0');
  const hm = (ms) => { const d = new Date(ms); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
  const now = Date.now();
  makeChild(db, { id: childId, start: hm(now - 10 * 60_000), end: hm(now + 3 * 3600_000) });
  db.prepare('UPDATE children SET hold_alerts_until_asleep = 1 WHERE id = ?').run(childId);
  makeCamera(db, { id, childId, extra: { detect_motion_enabled: 1, detect_source: 'mqtt', motion_mqtt_topic: topic, detect_cooldown_s: 60 } });
  db.prepare("UPDATE settings SET mqtt_enabled = 1, mqtt_host = 'broker.example', mqtt_port = 1883, timezone = 'UTC' WHERE id = 'app'").run();
  refreshMqttConnection();
  _reset();
  const publish = () => broker.emit('message', topic, Buffer.from('ON'));
  const before = alerts.length;
  const minute = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
  db.prepare('UPDATE cameras SET detect_schedule_enabled = 1, detect_start = ?, detect_end = ? WHERE id = ?')
    .run((minute + 120) % 1440, (minute + 121) % 1440, id);
  publish();
  assert.equal(holdState().has(childId), false, 'out-of-schedule motion started the countdown');
  _reset();
  db.prepare('UPDATE cameras SET detect_schedule_enabled = 0 WHERE id = ?').run(id);
  _setMqttMotionStampForTests(id, now);
  publish();
  assert.equal(alerts.length, before);
  assert.equal(holdState().has(childId), false, 'cooling message started the countdown');
  _reset();
  _setMqttMotionStampForTests(id, now - 61_000);
  publish();
  assert.equal(alerts.length, before);
  assert.equal(_mqttMotionStampForTests(id), now - 61_000, 'held message stamped cooldown');
  _state().set(id, { asleep: true, window: childWindowKeyNow(childId), childId }); // #922: a pre-armed slot carries its window key
  publish();
  assert.equal(alerts.length, before + 1);
  _state().delete(id);
  alerts.length = 0;
});

test('payload interpretation covers plain tokens, JSON fields, overrides and rejects', () => {
  const cases = [
    // Bare values and words: OFF takes priority even when motion appears in the same payload.
    ...['ON', '1', 'true', 'yes', 'motion', 'active', 'detected', 'start', 'started', 'open', 'alarm', 'detect',
      'motion_start', 'motionDetected', 'alarm-trigger'].map((payload) => [payload, undefined, true]),
    ...['OFF', '0', 'false', 'no', 'clear', 'cleared', 'inactive', 'idle', 'stop', 'stopped', 'end',
      'ended', 'closed', 'none', 'normal', 'motion_stop'].map((payload) => [payload, undefined, false]),
    [' true ', undefined, true], ['   ', undefined, false], ['', 'ON', false],
    ['garbage', undefined, false], ['{}', undefined, false], ['{"other":"garbage"}', undefined, false],
    ['["motion"]', undefined, true],
    ...['motion', 'motion_detected', 'motionDetected', 'event', 'state', 'alarm', 'occupancy',
      'value', 'status', 'detected'].map((field) => [JSON.stringify({ [field]: 'ON' }), undefined, true]),
    ['{"motion":true}', undefined, true], ['{"motion":1}', undefined, true],
    ['{"motion":0}', undefined, false], ['{"motion":-1}', undefined, false],
    ['{"motion":null}', undefined, false], ['{"motion":[]}', undefined, false],
    ['{"motion":"motion_stop"}', undefined, false],
    ['{"motion":"OFF","event":"ON"}', undefined, true],
    ['{"motion":"garbage","other":"ON"}', undefined, false], ['{"other":"ON"}', undefined, true], // unknown shape: whole-payload check, deliberate (isMotionPayload comment)
    ['alarm-trigger', 'alarm-trigger', true], ['prefix ALARM-TRIGGER suffix', 'alarm-trigger', true],
    ['{"custom":"ALARM-TRIGGER"}', 'alarm-trigger', true],
    ['{"custom":1}', '1', true], ['{"custom":"OFF"}', 'alarm-trigger', false],
    ['ON', 'alarm-trigger', false], ['garbage', 'alarm-trigger', false],
    ['{"other":"garbage"}', '  ', false],
    // Review of #564: a blank known field is not motion; an override can match a JSON value that the raw text does not contain.
    ['{"motion":"   "}', undefined, false], ['{"custom":["ON","OFF"]}', 'on,off', true],
  ];
  for (const [payload, override, expected] of cases) {
    assert.equal(isMotionPayload(payload, override), expected, `${JSON.stringify(payload)} / ${JSON.stringify(override)}`);
  }
});

// #1373. Each row reads the other way without the fix.
test('#1373 a Motion value is matched as a word, not as letters inside another word', () => {
  for (const [payload, override, expected] of [
    ['motion_off', 'ON', false], ['{"state":"OFF","motion":"none"}', 'on', false], // the "on" in "motion"
    ['inactive', 'active', false], ['nomotion', 'motion', false],
    ['{"battery":100,"state":0}', '1', false], ['{"temperature":21.1}', '1', false],
    // Still found: next to punctuation, in camelCase, at the start of a longer word, as a piece of JSON.
    ['{"state":"ON"}', 'on', true], ['pir1', '1', true], ['cameraMotion', 'motion', true],
    ['motiondetected', 'motion', true], ['{"state":"ON","x":2}', '"state":"on"', true],
  ]) assert.equal(isMotionPayload(payload, override), expected, `${payload} / ${override}`);
});

test('#1373 with no Motion value, fields about something else are not motion', () => {
  for (const [payload, expected] of [
    ['{"motion":false,"status":1}', false], ['{"occupancy":false,"state":"ON"}', false],
    ['{"motion":"","state":"ON"}', true], // a blank motion field says nothing, so the state still counts
    ['{"event":"update","state":"ON"}', true], // and neither does a word it does not know
    // A state that says motion in words beats a "no" from a field about something else, but not one that names motion.
    ['{"alarm":false,"state":"motion"}', true], ['{"alarm":0,"status":"motion"}', true], ['{"occupancy":false,"value":"motion_detected"}', true],
    ['{"alarm":false,"state":"motion_stop"}', false], ['{"alarm":false,"state":"ON"}', false],
    ['{"motion":false,"status":"motion detection enabled"}', false],
    ['{"temperature":20.1,"humidity":47}', false], ['{"temperature":21,"battery":1}', false],
    ['{"PIR":1,"battery":80}', true],
  ]) assert.equal(isMotionPayload(payload), expected, payload);
});

test('#1373 a 0 that numbers a zone is not an "off"', () => {
  for (const [payload, expected] of [
    ['zone_0_motion', true], ['zone 0 motion', true], ['{"zone_0":"motion"}', true],
    ['zone_0_motion_stop', false], ['motion_0', false], ['motion:0', false],
  ]) assert.equal(isMotionPayload(payload), expected, payload);
});

test('#1373 a retained message replayed by the broker does not alert; the next live one does', () => {
  const id = 'mqtt-retained';
  const topic = 'test/motion/retained';
  makeCamera(db, { id, name: 'MQTT retained', extra: {
    detect_motion_enabled: 1, detect_source: 'mqtt', motion_mqtt_topic: topic, detect_cooldown_s: 60,
  } });
  db.prepare("UPDATE settings SET mqtt_enabled = 1, mqtt_host = 'broker.example', mqtt_port = 1883 WHERE id = 'app'").run();
  refreshMqttConnection();
  const before = alerts.length;
  broker.emit('message', topic, Buffer.from('ON'), { retain: true });
  assert.equal(alerts.length, before, 'an old message alerted');
  assert.equal(_mqttMotionStampForTests(id), undefined, 'and it must not start the cooldown');
  broker.emit('message', topic, Buffer.from('ON'), { retain: false });
  assert.equal(alerts.length, before + 1);
  // A retained temperature is still a reading.
  broker.emit('message', 'test/climate', Buffer.from('{"temperature":21.5}'), { retain: true });
  assert.equal(getReading('test/climate').temperature, 21.5);
  alerts.length = 0;
});

test('broker messages select the topic camera and gate OFF, schedule and cooldown before alerting', () => {
  const first = 'mqtt-motion-a';
  const second = 'mqtt-motion-b';
  const topic = 'test/motion/a';
  const otherTopic = 'test/motion/b';
  for (const [id, motionTopic] of [[first, topic], [second, otherTopic]]) {
    makeCamera(db, { id, name: `MQTT ${id}`, extra: {
      detect_motion_enabled: 1, detect_source: 'mqtt', motion_mqtt_topic: motionTopic,
      detect_cooldown_s: 60,
    } });
    forgetMqttMotionAlert(id);
  }
  db.prepare("UPDATE settings SET mqtt_enabled = 1, mqtt_host = 'broker.example', mqtt_port = 1883, timezone = 'UTC' WHERE id = 'app'").run();
  refreshMqttConnection();
  const publish = (t, value) => broker.emit('message', t, Buffer.from(value));

  publish('test/motion/unmatched', 'ON');
  publish(topic, 'OFF');
  publish(topic, 'garbage');
  assert.equal(alerts.length, 0);

  // Make a one-minute window two minutes from now in the configured timezone, including at midnight.
  const now = new Date();
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  db.prepare('UPDATE cameras SET detect_schedule_enabled = 1, detect_start = ?, detect_end = ? WHERE id = ?')
    .run((minutes + 2) % 1440, (minutes + 3) % 1440, first);
  publish(topic, 'ON');
  assert.equal(alerts.length, 0, 'motion outside the active window must be ignored');

  db.prepare('UPDATE cameras SET detect_schedule_enabled = 0 WHERE id = ?').run(first);
  publish(topic, 'ON');
  publish(topic, 'ON');
  assert.equal(alerts.length, 1, 'the second motion within cooldown must not alert');
  assert.equal(alerts[0][0].id, first, 'the topic must select its camera');
  assert.equal(alerts[0][1], 'motion');
  assert.equal(alerts[0][2], 'camera-reported (MQTT)');
  publish(otherTopic, 'ON');
  assert.equal(alerts.length, 2, 'a different topic must produce one alert for its own camera');
  assert.equal(alerts[1][0].id, second);
});
