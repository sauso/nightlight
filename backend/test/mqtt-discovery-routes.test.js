// The Find-my-MQTT-broker routes (routes/settings.js): admin only, one scan per search kind, ids hidden unless valid, answers
// never cached, the saved broker marked, a per-admin limit, and refused in demo mode (the results are private LAN addresses).
// The search itself is faked here (it is tested in mqtt-discovery.test.js); this file is about who may ask and what comes back.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs, makeUser, makeSession, signToken, mountRouter, call } from './helpers/harness.js';

useTempDataDir();
const { default: db } = await import('../src/db.js');
const { default: router, setMqttDiscoveryScansForTest, existingMqttHostsForDiscovery } = await import('../src/routes/settings.js');
const { createScanManager } = await import('../src/lib/cameraDiscovery.js');
const { demoGuard } = await import('../src/middleware/demoMode.js');

let server;
let adminToken;
let limitedToken;
let freshToken;
let caregiverToken;
const unknownId = '12345678-1234-1234-1234-123456789abc';
const fakeScan = (via, ip) => createScanManager({ discover: async ({ onCandidate }) => {
  const candidate = { id: `${via}-1`, ip, port: 1883, tls: false, via, name: `MQTT broker at ${ip}`, needsLogin: true, open: false, alreadySet: false };
  onCandidate(candidate);
  return { candidates: [candidate], sourceErrors: [] };
} });

before(async () => {
  server = await mountRouter('/api/settings', router, { middleware: [demoGuard] });
  const admin = makeUser(db, { id: 'mq-admin', username: 'mq-admin', role: 'admin' });
  const limited = makeUser(db, { id: 'mq-limited', username: 'mq-limited', role: 'admin' });
  const fresh = makeUser(db, { id: 'mq-fresh', username: 'mq-fresh', role: 'admin' });
  const caregiver = makeUser(db, { id: 'mq-care', username: 'mq-care', role: 'caregiver' });
  const token = (user) => signToken({ id: user.id, username: user.username, role: user.role, sid: makeSession(db, user.id) });
  adminToken = token(admin);
  limitedToken = token(limited);
  freshToken = token(fresh);
  caregiverToken = token(caregiver);
  setMqttDiscoveryScansForTest({ 'home-assistant': fakeScan('home-assistant', '192.168.1.10'), network: fakeScan('network', '192.168.1.40') });
});
after(async () => { await server.close(); cleanupTempDataDirs(); delete process.env.DEMO_MODE; });

const PATHS = { 'home-assistant': '/api/settings/mqtt/discover', network: '/api/settings/mqtt/discover-network' };
const post = (mode, token) => call(`${server.url}${PATHS[mode]}`, { method: 'POST', token, body: {} });
const get = (mode, id, token) => call(`${server.url}${PATHS[mode]}/${id}`, { token });
// The limit (5 a minute) is shared by the four routes and counted per admin: adminToken starts exactly five searches in this
// file (two, two and one), so any more would be refused; the limit test has its own admins.
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('both searches are admin only, start one scan, answer without caching, and hide invalid ids', async () => {
  for (const mode of Object.keys(PATHS)) {
    assert.equal((await post(mode)).status, 401, `${mode}: anonymous`);
    assert.equal((await post(mode, caregiverToken)).status, 403, `${mode}: caregiver`);
    assert.equal((await get(mode, unknownId, caregiverToken)).status, 403);
    const started = await post(mode, adminToken);
    assert.equal(started.status, 200);
    assert.match(started.body.scanId, /^[0-9a-f-]{36}$/);
    await tick();
    const result = await get(mode, started.body.scanId, adminToken);
    assert.equal(result.status, 200);
    const raw = await fetch(`${server.url}${PATHS[mode]}/${started.body.scanId}`, { headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(raw.headers.get('cache-control'), 'private, no-store');
    assert.equal(started.status, 200);
    assert.equal(result.body.done, true);
    assert.deepEqual(result.body.candidates.map((c) => [c.via, c.port]), [[mode, 1883]]);
    assert.equal((await get(mode, 'not-a-uuid', adminToken)).status, 404);
    assert.equal((await get(mode, unknownId, adminToken)).status, 404);
  }
});

test('a scan id belongs to ITS search: the Home Assistant id is not found on the network path, and the reverse', async () => {
  const ha = await post('home-assistant', adminToken);
  const network = await post('network', adminToken);
  await tick();
  assert.equal((await get('network', ha.body.scanId, adminToken)).status, 404);
  assert.equal((await get('home-assistant', network.body.scanId, adminToken)).status, 404);
  assert.equal((await get('home-assistant', ha.body.scanId, adminToken)).status, 200);
});

test('the broker already saved is marked: host and port, with the TLS and plain defaults', () => {
  const set = (host, port, tls) => db.prepare("UPDATE settings SET mqtt_host = ?, mqtt_port = ?, mqtt_tls = ? WHERE id = 'app'").run(host, port, tls);
  set('', null, 0);
  assert.deepEqual([...existingMqttHostsForDiscovery()], []);
  set('192.168.1.10', null, 0);
  assert.deepEqual([...existingMqttHostsForDiscovery()], ['192.168.1.10:1883']);
  set('192.168.1.10', null, 1);
  assert.deepEqual([...existingMqttHostsForDiscovery()], ['192.168.1.10:8883']);
  set('192.168.1.10', 1884, 0);
  assert.deepEqual([...existingMqttHostsForDiscovery()], ['192.168.1.10:1884']);
  set('', null, 0);
});

test('demo mode refuses both searches and both result paths', async () => {
  const started = await post('network', adminToken);
  await tick();
  process.env.DEMO_MODE = 'true';
  try {
    for (const mode of Object.keys(PATHS)) {
      assert.equal((await post(mode, adminToken)).status, 403, `${mode}: start`);
      assert.equal((await get(mode, started.body.scanId, adminToken)).status, 403, `${mode}: results`);
    }
  } finally {
    delete process.env.DEMO_MODE;
  }
  assert.equal((await get('network', started.body.scanId, adminToken)).status, 200, 'and outside the demo it is readable again');
});

test('★ an admin may start five searches a minute, not six, and the limit is per admin', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await post(i % 2 ? 'network' : 'home-assistant', limitedToken)).status, 200, `search ${i + 1}`);
  const sixth = await post('home-assistant', limitedToken);
  assert.equal(sixth.status, 429);
  assert.match(sixth.body.error, /Too many broker searches/);
  // Another admin is not affected by the first one's limit.
  assert.equal((await post('home-assistant', freshToken)).status, 200);
});
