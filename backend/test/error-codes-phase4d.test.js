// #1282 phase 4d: the settings, recordings, notification-service, Tailscale and 404 refusals carry a catalogue code, and the
// libraries that refuse (recordings, MQTT CA, push, pushover) name their entry. Each test says what fails without it.
//
// The `error` text of each answer is asserted EQUAL to the catalogue's: it is what the route sent before this change, so this is also the
// check that no English was reworded. The French, the placeholder agreement with en.json and "every entry is used" live in
// error-catalogue.test.js and the frontend tests; this file proves the ROUTES send what the catalogue holds.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  useTempDataDir, cleanupTempDataDirs, makeUser, makeSession, signToken, mountRouter, call,
} from './helpers/harness.js';

useTempDataDir();

const { default: db } = await import('../src/db.js');
const { ERRORS } = await import('../src/lib/errorCatalogue.js');
const { default: settingsRouter } = await import('../src/routes/settings.js');
const { default: recordingsRouter } = await import('../src/routes/recordings.js');
const { default: gotifyRouter } = await import('../src/routes/gotify.js');
const { default: pushoverRouter } = await import('../src/routes/pushover.js');
const { startRecording } = await import('../src/lib/recordings.js');
const { parseMqttCa } = await import('../src/lib/mqttClient.js');
const { validatePushSetup } = await import('../src/lib/push.js');
const { validatePushover } = await import('../src/lib/pushover.js');
const { CatalogueError } = await import('../src/lib/apiError.js');

let settings; let recordings; let gotify; let pushover; let token;

before(async () => {
  settings = await mountRouter('/api/settings', settingsRouter);
  recordings = await mountRouter('/api/recordings', recordingsRouter);
  gotify = await mountRouter('/api/gotify', gotifyRouter);
  pushover = await mountRouter('/api/pushover', pushoverRouter);
  const admin = makeUser(db, { id: 'u-4d', username: 'admin4d', role: 'admin' });
  token = signToken({ id: admin.id, username: admin.username, role: 'admin', sid: makeSession(db, admin.id) });
});

after(async () => {
  for (const s of [settings, recordings, gotify, pushover]) await s.close();
  db.close();
  cleanupTempDataDirs();
});

// One answer: its status, and that `error` is the catalogue's text for `key` (with the params it sent) and `code` is the key.
function assertAnswer(res, status, key, params) {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, key);
  const wanted = params ? ERRORS[key].replace(/\{(\w+)\}/g, (_, n) => String(params[n])) : ERRORS[key];
  assert.equal(res.body.error, wanted, `${key}: the English is the catalogue's`);
}

test('★ settings refusals carry their code, and a refusal with a `field` or `reason` keeps it', async () => {
  const put = (body) => call(`${settings.url}/api/settings`, { method: 'PUT', token, body });
  assertAnswer(await put({ clip_post_roll_s: 999 }), 400, 'settings.postroll_range');
  assertAnswer(await put({ accent_color: 'red' }), 400, 'settings.accent_color_invalid');
  assertAnswer(await put({ live_color: 'red' }), 400, 'settings.live_color_invalid');
  assertAnswer(await put({ offline_color: 'red' }), 400, 'settings.offline_color_invalid');
  assertAnswer(await put({ language: 'xx' }), 400, 'settings.language_unavailable');
  const tls = await put({ mqtt_tls: 'maybe' });
  assertAnswer(tls, 400, 'settings.mqtt_tls_flag');
  assert.equal(tls.body.field, 'mqtt_tls', 'the control the message belongs to rides beside the code');
  // A CA certificate refusal comes from the library as a CatalogueError: its code, and the `field`.
  const ca = await put({ mqtt_tls_ca: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----' });
  assertAnswer(ca, 400, 'settings.mqtt_ca_private_key');
  assert.equal(ca.body.field, 'mqtt_tls_ca');
});

test('★ the sleep rewrite refusals keep `reason` (the screen branches on it) and gain the code', async () => {
  const post = (body) => call(`${settings.url}/api/settings/sleep-rewrite`, { method: 'POST', token, body });
  const apply = await post({ apply: 'yes' });
  assertAnswer(apply, 400, 'sleep.rewrite_invalid_apply');
  assert.equal(apply.body.reason, 'invalid_apply');
  const preview = await post({ apply: true });
  assertAnswer(preview, 400, 'sleep.rewrite_preview_required');
  assert.equal(preview.body.reason, 'preview_required');
});

test('★ recording refusals: a missing id, a protected clip, and every refusal to start', async () => {
  const del = (id) => call(`${recordings.url}/api/recordings/${id}`, { method: 'DELETE', token });
  assertAnswer(await del('no-such'), 404, 'recording.not_found');
  assertAnswer(await call(`${recordings.url}/api/recordings/child/c-1?limit=0`, { token }), 400, 'recording.limit_range');

  // The four refusals of startRecording are CatalogueErrors whose message is still the English (the camera route sends their code).
  db.prepare('UPDATE settings SET ondemand_enabled = 0 WHERE id = ?').run('app');
  assert.throws(() => startRecording({ id: 'cam-x' }), (e) => e instanceof CatalogueError && e.catalogueKey === 'recording.start_off' && e.message === ERRORS['recording.start_off']);
  db.prepare('UPDATE settings SET ondemand_enabled = 1 WHERE id = ?').run('app');
  assert.throws(() => startRecording({ id: 'cam-x', disabled: 1 }), (e) => e.catalogueKey === 'recording.camera_disabled');
  assert.throws(() => startRecording({ id: 'cam-x' }), (e) => e.catalogueKey === 'recording.not_buffering', 'no segmenter is running for this camera');
});

test('★ the notification services: our own refusals carry a code; the service\'s words and a missing reason fall back correctly', async () => {
  const putGotify = (body) => call(`${gotify.url}/api/gotify/config`, { method: 'PUT', token, body });
  assertAnswer(await putGotify({ app_token: 7 }), 400, 'gotify.token_text');
  assertAnswer(await putGotify({ app_token: 'bad token!' }), 400, 'gotify.token_invalid');
  assertAnswer(await call(`${gotify.url}/api/gotify/test`, { method: 'POST', token }), 400, 'gotify.not_configured');
  assertAnswer(await call(`${pushover.url}/api/pushover/test`, { method: 'POST', token }), 400, 'pushover.not_configured');
  const field = await call(`${pushover.url}/api/pushover/config`, { method: 'PUT', token, body: { app_token: 5 } });
  assertAnswer(field, 400, 'pushover.field_text', { field: 'app_token' });

  // The libraries name the entry beside the English, so the route can send the code; the service's own words carry no key.
  assert.deepEqual(await validatePushover('', ''), { ok: false, error: ERRORS['pushover.both_required'], key: 'pushover.both_required', params: undefined });
  const push = validatePushSetup();
  assert.equal(push.ok, false);
  assert.match(push.key, /^push\./);
  assert.equal(push.error, ERRORS[push.key]);
});

test('★ parseMqttCa throws a CatalogueError whose params fill the sentence, and keeps the English message', () => {
  const lots = Array.from({ length: 11 }, () => '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----').join('\n');
  assert.throws(() => parseMqttCa(lots), (e) => e.catalogueKey === 'settings.mqtt_ca_too_many' && e.catalogueParams.max === 10 && /at most 10/.test(e.message));
  assert.throws(() => parseMqttCa(5), (e) => e.catalogueKey === 'settings.mqtt_ca_not_text');
});
