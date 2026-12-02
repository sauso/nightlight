// The Find-my-MQTT-broker routes (routes/settings.js): admin only, one search, ids hidden unless valid, answers never cached,
// the saved broker marked, a per-admin limit, and refused in demo mode (the results are private LAN addresses).
// The search itself is faked here (it is tested in mqtt-discovery.test.js); this file is about who may ask and what comes back.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs, makeUser, makeSession, signToken, mountRouter, call } from './helpers/harness.js';

useTempDataDir();
const { default: db } = await import('../src/db.js');
const { default: router, setMqttDiscoveryScanForTest, createMqttDiscoveryScan, existingMqttHostsForDiscovery } = await import('../src/routes/settings.js');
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
  setMqttDiscoveryScanForTest(fakeScan('home-assistant', '192.168.1.10'));
});
after(async () => { await server.close(); cleanupTempDataDirs(); delete process.env.DEMO_MODE; });

const PATH = '/api/settings/mqtt/discover';
const post = (token) => call(`${server.url}${PATH}`, { method: 'POST', token, body: {} });
const get = (id, token) => call(`${server.url}${PATH}/${id}`, { token });
// The limit (5 a minute) is counted per admin: adminToken starts fewer than five searches in this file, and the limit test
// has its own admins.
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('the search is admin only, starts one scan, answers without caching, and hides invalid ids', async () => {
  assert.equal((await post()).status, 401, 'anonymous');
  assert.equal((await post(caregiverToken)).status, 403, 'caregiver');
  assert.equal((await get(unknownId, caregiverToken)).status, 403);
  const started = await post(adminToken);
  assert.equal(started.status, 200);
  assert.match(started.body.scanId, /^[0-9a-f-]{36}$/);
  await tick();
  const result = await get(started.body.scanId, adminToken);
  assert.equal(result.status, 200);
  const raw = await fetch(`${server.url}${PATH}/${started.body.scanId}`, { headers: { authorization: `Bearer ${adminToken}` } });
  assert.equal(raw.headers.get('cache-control'), 'private, no-store');
  assert.equal(result.body.done, true);
  assert.deepEqual(result.body.candidates.map((c) => [c.via, c.port]), [['home-assistant', 1883]]);
  assert.equal((await get('not-a-uuid', adminToken)).status, 404);
  assert.equal((await get(unknownId, adminToken)).status, 404);
});

test('★ there is ONE search: the old separate network path is gone, and the route asks for the combined mode', async () => {
  // A second path would bring back the two-button design the owner rejected (2026-12-03); a POST to it must not start a scan.
  const gone = await call(`${server.url}${PATH}-network`, { method: 'POST', token: adminToken, body: {} });
  assert.equal(gone.status, 404);
  // The route must ask for 'auto' (Home Assistant first, the subnet only as the fallback). Asking for 'home-assistant'
  // would make the one button find nothing on a network without Home Assistant, and tests of the search alone cannot see that.
  const modes = [];
  const scan = createMqttDiscoveryScan(async (options) => { modes.push(options.mode); return { candidates: [], sourceErrors: [] }; });
  scan.start();
  await tick();
  assert.deepEqual(modes, ['auto']);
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

test('demo mode refuses the search and its result path', async () => {
  const started = await post(adminToken);
  await tick();
  process.env.DEMO_MODE = 'true';
  try {
    assert.equal((await post(adminToken)).status, 403, 'start');
    assert.equal((await get(started.body.scanId, adminToken)).status, 403, 'results');
  } finally {
    delete process.env.DEMO_MODE;
  }
  assert.equal((await get(started.body.scanId, adminToken)).status, 200, 'and outside the demo it is readable again');
});

test('★ an admin may start five searches a minute, not six, and the limit is per admin', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await post(limitedToken)).status, 200, `search ${i + 1}`);
  const sixth = await post(limitedToken);
  assert.equal(sixth.status, 429);
  assert.match(sixth.body.error, /Too many broker searches/);
  // Another admin is not affected by the first one's limit.
  assert.equal((await post(freshToken)).status, 200);
});
