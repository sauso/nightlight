// Find my MQTT broker (lib/mqttDiscovery.js). What must hold, and the test that fails without it:
//  - the probe recognises a broker by its CONNACK and nothing else: an HTTP banner, silence, a refusal, a wrong-shaped
//    reply and a TLS failure are NOT brokers, and every socket is destroyed;
//  - the probe NEVER sends a credential (the packet it sends is pinned byte by byte: no user-name, password or will flag);
//  - the discover layer probes only literal private LAN IPv4 addresses (never public, loopback or 169.254), takes its
//    targets only from an mDNS record or its own interfaces, never goes wider than a /24 around an interface address, and
//    never has more than 48 checks in flight;
//  - Home Assistant's machine comes first, text from the network is never echoed, and an abort stops further probing.
// The probe runs against REAL local sockets; the discover layer gets an injected probe, bonjour and interface list, so
// nothing here depends on the machine the test runs on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import tls from 'node:tls';
import {
  probeMqttBroker, discoverMqttBrokers, localScanHosts, PROBE_CONCURRENCY, _connectPacketForTests,
} from '../src/lib/mqttDiscovery.js';
import { SERVER_CERT_PEM, SERVER_KEY_PEM } from './fixtures/mqtt-tls.js';

// A server that records what it receives and replies with `reply(socket, received)`; closes() counts closed sockets.
function serve(reply, { secure = false } = {}) {
  const state = { received: [], closed: 0, connections: 0 };
  const onConnection = (socket) => {
    state.connections++;
    // unref: a test that fails halfway never reaches its `await server.close()`, and a server that keeps the process alive turned a
    // plain failed assertion into a HANG (killed by the clock) in the mutation run: a weaker kill than the assertion deserves.
    socket.unref?.();
    socket.on('data', (chunk) => { state.received.push(Buffer.from(chunk)); reply?.(socket, state); });
    socket.on('error', () => {});
    socket.on('close', () => { state.closed++; });
  };
  const server = secure ? tls.createServer({ key: SERVER_KEY_PEM, cert: SERVER_CERT_PEM }, onConnection) : net.createServer(onConnection);
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => server.unref() && resolve({
    port: server.address().port, state, close: () => new Promise((done) => server.close(done)),
  })));
}
const connack = (code, flags = 0) => Buffer.from([0x20, 0x02, flags, code]);
const probe = (port, options = {}) => probeMqttBroker({ host: '127.0.0.1', port, connectMs: 500, answerMs: 300, ...options });
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

test('a CONNACK makes a broker: accepted is open, 4 and 5 need a login, any other code is a broker that says no', async () => {
  for (const [code, expected] of [[0, { broker: true, needsLogin: false, open: true }], [5, { broker: true, needsLogin: true, open: false }],
    [4, { broker: true, needsLogin: true, open: false }], [2, { broker: true, needsLogin: false, open: false }],
    [3, { broker: true, needsLogin: false, open: false }], [1, { broker: true, needsLogin: false, open: false }]]) {
    const server = await serve((socket) => socket.write(connack(code)));
    assert.deepEqual(await probe(server.port), expected, `return code ${code}`);
    await server.close();
  }
});

test('★ the packet it sends carries NO user name, password or will, and is followed by a DISCONNECT', async () => {
  const server = await serve((socket, state) => { if (state.received.length === 1) socket.write(connack(5)); });
  assert.equal((await probe(server.port)).broker, true);
  await settle();
  const first = server.state.received[0];
  assert.deepEqual([...first], [..._connectPacketForTests]);
  assert.equal(first[0], 0x10, 'a CONNECT');
  assert.equal(first[1], first.length - 2, 'the remaining length is exactly the rest of the packet');
  assert.equal(first.subarray(2, 8).toString('latin1'), '\u0000\u0004MQTT');
  assert.equal(first[8], 4, 'MQTT 3.1.1');
  // Connect flags: bit 7 user name, bit 6 password, bit 5 will retain, bits 4-3 will QoS, bit 2 will, bit 1 clean session.
  assert.equal(first[9], 0x02, 'clean session only: no user name, no password, no will');
  assert.equal(first.subarray(12).toString('latin1'), '\u0000\u000Fnightlight-find', 'the payload is the client id and nothing else');
  assert.deepEqual([...Buffer.concat(server.state.received).subarray(first.length)], [0xe0, 0x00], 'then a polite DISCONNECT');
  await server.close();
});

test('what is not a broker: an HTTP banner, a wrong-shaped CONNACK, silence, a refusal, and TLS on a plain port', async () => {
  const wrong = [
    Buffer.from('HTTP/1.1 400 Bad Request\r\n\r\n'),
    Buffer.from([0x20, 0x03, 0x00, 0x00]), // wrong remaining length
    Buffer.from([0x20, 0x02, 0x02, 0x00]), // session-present flag out of range
    Buffer.from([0x20, 0x02, 0x00, 0x06]), // return code out of range
    Buffer.from([0x30, 0x02, 0x00, 0x00]), // a PUBLISH, not a CONNACK
    Buffer.from([0x20, 0x02, 0x00, 0x00, 0x99]), // a CONNACK followed by more: a CONNACK is exactly four bytes
  ];
  for (const bytes of wrong) {
    const server = await serve((socket) => socket.write(bytes));
    assert.deepEqual(await probe(server.port), { broker: false }, bytes.toString('hex'));
    await settle();
    assert.equal(server.state.closed, 1, 'the socket is closed, not left open');
    await server.close();
  }
  const silent = await serve(null);
  assert.deepEqual(await probe(silent.port, { answerMs: 80 }), { broker: false });
  await settle();
  assert.equal(silent.state.closed, 1, 'a silent server is hung up on at the deadline');
  await silent.close();
  const free = await serve(null);
  const { port } = free;
  await free.close();
  assert.deepEqual(await probe(port), { broker: false }, 'nothing listens: refused');
  const plain = await serve((socket) => socket.write(connack(0)));
  assert.deepEqual(await probe(plain.port, { tls: true }), { broker: false }, 'a plain broker is not a TLS broker');
  await plain.close();
});

test('TLS: a broker with an untrusted certificate is still found (nothing secret is sent), a plain probe of it is not', async () => {
  const server = await serve((socket) => socket.write(connack(5)), { secure: true });
  assert.deepEqual(await probe(server.port, { tls: true }), { broker: true, needsLogin: true, open: false });
  assert.deepEqual(await probe(server.port, { tls: false }), { broker: false }, 'plain bytes to a TLS port are not an answer');
  await server.close();
});

test('an abort before or during a probe ends it as not-a-broker, and a pre-aborted one never connects', async () => {
  const server = await serve(null);
  const before = new AbortController();
  before.abort();
  assert.deepEqual(await probe(server.port, { signal: before.signal }), { broker: false });
  await settle();
  assert.equal(server.state.connections, 0, 'no connection was made');
  const during = new AbortController();
  const pending = probe(server.port, { signal: during.signal, answerMs: 5000 });
  setTimeout(() => during.abort(), 40);
  assert.deepEqual(await pending, { broker: false });
  await settle();
  assert.equal(server.state.closed, 1);
  await server.close();
});

// --- which addresses are searched ---------------------------------------------------------------------------------------

const iface = (address, netmask = '255.255.255.0', extra = {}) => ({ address, netmask, family: 'IPv4', internal: false, ...extra });
const nics = (map) => () => map;

test('a /24 searches its own 253 neighbours, a /16 is cut to the /24, a smaller subnet keeps its real size', () => {
  const lan = localScanHosts(nics({ eth0: [iface('192.168.1.20')] }));
  assert.equal(lan.hosts.length, 253);
  assert.ok(!lan.hosts.includes('192.168.1.20') && !lan.hosts.includes('192.168.1.0') && !lan.hosts.includes('192.168.1.255'));
  assert.ok(lan.hosts.every((ip) => ip.startsWith('192.168.1.')));
  const wide = localScanHosts(nics({ eth0: [iface('10.20.30.40', '255.255.0.0')] }));
  assert.equal(wide.hosts.length, 253, 'a /16 is NOT 65,000 hosts');
  assert.ok(wide.hosts.every((ip) => ip.startsWith('10.20.30.')));
  const small = localScanHosts(nics({ eth0: [iface('192.168.1.70', '255.255.255.192')] }));
  assert.equal(small.hosts.length, 61, '.65 to .126 without itself');
  assert.equal(small.hosts[0], '192.168.1.65');
  assert.equal(small.hosts.at(-1), '192.168.1.126');
});

test('what is never searched: internal, public, link-local, IPv6, odd masks, a /31 or /32; and the same subnet once', () => {
  const none = localScanHosts(nics({
    lo: [iface('127.0.0.1', '255.0.0.0', { internal: true })],
    pub: [iface('8.8.8.8')],
    ll: [iface('169.254.10.2')],
    v6: [{ address: 'fe80::1', netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', internal: false }],
    odd: [iface('192.168.7.5', '255.0.255.0')],
    p2p: [iface('192.168.8.5', '255.255.255.254'), iface('192.168.9.5', '255.255.255.255')],
    blank: [iface('192.168.10.5', '')],
  }));
  assert.deepEqual(none, { hosts: [], truncated: false });
  const twice = localScanHosts(nics({ a: [iface('192.168.1.20')], b: [iface('192.168.1.21')] }));
  assert.equal(twice.hosts.length, 253, 'one /24 is searched once (the second address is just another neighbour of the first)');
  assert.equal(localScanHosts(nics({ a: [{ ...iface('192.168.1.20'), family: 4 }] })).hosts.length, 253, 'older Node reports the family as 4');
});

test('at most two subnets are searched, and the search says it was limited', () => {
  const result = localScanHosts(nics({ a: [iface('192.168.1.20')], b: [iface('192.168.2.20')], c: [iface('10.0.0.5')] }));
  assert.equal(result.hosts.length, 506);
  assert.equal(result.truncated, true);
  assert.ok(!result.hosts.some((ip) => ip.startsWith('10.0.0.')));
});

// --- discovery ---------------------------------------------------------------------------------------------------------

function fakeBonjour() {
  const state = { type: null, protocol: null, stopped: 0, destroyed: 0, emit: () => {} };
  const bonjour = {
    find(options, callback) { state.type = options.type; state.protocol = options.protocol; state.emit = callback; return { stop() { state.stopped++; } }; },
    destroy() { state.destroyed++; },
  };
  return { bonjour, state };
}
const recordingProbe = (brokers = {}) => {
  const calls = [];
  const fn = async ({ host, port, tls: useTls }) => { calls.push({ host, port, tls: useTls }); return brokers[`${host}:${port}`] || { broker: false }; };
  return { fn, calls };
};

test('Home Assistant search: browses _home-assistant._tcp, probes ONLY private addresses on 1883 and 8883, and cleans up', async () => {
  const { bonjour, state } = fakeBonjour();
  const { fn, calls } = recordingProbe({
    '192.168.1.10:1883': { broker: true, needsLogin: true, open: false },
    '192.168.1.10:8883': { broker: true, needsLogin: false, open: true },
  });
  const seen = [];
  const run = discoverMqttBrokers({ mode: 'home-assistant', createBonjour: () => bonjour, probe: fn, browseMs: 20, onCandidate: (c) => seen.push(c),
    existingHosts: new Set(['192.168.1.10:1883']) });
  state.emit({ name: '<script>alert(1)</script>', addresses: ['192.168.1.10', '8.8.8.8', '127.0.0.1', '169.254.1.1', '0.0.0.0', '192.168.1.10'] });
  const result = await run;
  assert.equal(state.type, 'home-assistant');
  assert.equal(state.protocol, 'tcp');
  assert.deepEqual(calls.map((c) => `${c.host}:${c.port}:${c.tls}`).sort(), ['192.168.1.10:1883:false', '192.168.1.10:8883:true']);
  assert.equal(result.dropped, 4, 'public, loopback, link-local and 0.0.0.0 were refused, not probed');
  assert.deepEqual(result.candidates.map((c) => [c.ip, c.port, c.tls, c.needsLogin, c.open, c.alreadySet, c.via]), [
    ['192.168.1.10', 1883, false, true, false, true, 'home-assistant'],
    ['192.168.1.10', 8883, true, false, true, false, 'home-assistant'],
  ]);
  assert.equal(seen.length, 2, 'each hit is reported as it is found');
  assert.ok(!JSON.stringify(result).includes('script'), 'text from the network is never shown');
  assert.equal(state.stopped, 1);
  assert.equal(state.destroyed, 1);
});

test('Home Assistant search: at most five machines, and a broken mDNS socket is a quiet source error', async () => {
  const { bonjour, state } = fakeBonjour();
  const { fn, calls } = recordingProbe();
  const run = discoverMqttBrokers({ mode: 'home-assistant', createBonjour: () => bonjour, probe: fn, browseMs: 20 });
  state.emit({ addresses: Array.from({ length: 9 }, (_, i) => `192.168.1.${10 + i}`) });
  await run;
  assert.equal(new Set(calls.map((c) => c.host)).size, 5);
  const failed = await discoverMqttBrokers({ mode: 'home-assistant', createBonjour: () => { throw new Error('no multicast'); }, probe: fn, browseMs: 20 });
  assert.deepEqual(failed.sourceErrors, [{ source: 'mdns', code: 'DISCOVERY_FAILED' }]);
  assert.deepEqual(failed.candidates, []);
});

test('network search: probes the interface /24 on both ports, never itself or anything else, and reports a limited range', async () => {
  const { fn, calls } = recordingProbe({ '192.168.1.40:1883': { broker: true, needsLogin: false, open: false } });
  const result = await discoverMqttBrokers({ mode: 'network', probe: fn,
    interfaces: nics({ eth0: [iface('192.168.1.20')], lo: [iface('127.0.0.1', '255.0.0.0', { internal: true })], pub: [iface('8.8.4.4')] }) });
  assert.equal(calls.length, 253 * 2);
  assert.ok(calls.every((c) => /^192\.168\.1\.\d+$/.test(c.host) && c.host !== '192.168.1.20'));
  assert.ok(calls.every((c) => (c.port === 1883 && c.tls === false) || (c.port === 8883 && c.tls === true)));
  assert.deepEqual(result.candidates.map((c) => [c.ip, c.port, c.via]), [['192.168.1.40', 1883, 'network']]);
  const limited = await discoverMqttBrokers({ mode: 'network', probe: fn,
    interfaces: nics({ a: [iface('192.168.1.20')], b: [iface('192.168.2.20')], c: [iface('192.168.3.20')] }) });
  assert.deepEqual(limited.sourceErrors, [{ source: 'scan', code: 'RANGE_LIMITED' }]);
});

// --- the one button: Home Assistant first, the subnet only as the fallback (owner, 2026-12-03) ------------------------------

const LAN = nics({ eth0: [iface('192.168.1.20')] });

test('★ one search: when Home Assistant is found WITH a broker, the subnet is never scanned', async () => {
  const { bonjour, state } = fakeBonjour();
  const { fn, calls } = recordingProbe({ '192.168.1.10:1883': { broker: true, needsLogin: true, open: false } });
  const run = discoverMqttBrokers({ createBonjour: () => bonjour, probe: fn, browseMs: 20, interfaces: LAN });
  state.emit({ addresses: ['192.168.1.10'] });
  const result = await run;
  assert.deepEqual(result.candidates.map((c) => [c.ip, c.via]), [['192.168.1.10', 'home-assistant']]);
  assert.deepEqual(calls.map((c) => c.host), ['192.168.1.10', '192.168.1.10'], 'only the Home Assistant machine was probed (two ports)');
});

test('★ one search: Home Assistant found but no broker on its machine, so the subnet is scanned, without re-checking that machine', async () => {
  const { bonjour, state } = fakeBonjour();
  const { fn, calls } = recordingProbe({ '192.168.1.40:8883': { broker: true, needsLogin: false, open: true } });
  const run = discoverMqttBrokers({ createBonjour: () => bonjour, probe: fn, browseMs: 20, interfaces: LAN });
  state.emit({ addresses: ['192.168.1.10'] });
  const result = await run;
  assert.deepEqual(result.candidates.map((c) => [c.ip, c.port, c.via]), [['192.168.1.40', 8883, 'network']]);
  assert.equal(calls.filter((c) => c.host === '192.168.1.10').length, 2, 'the Home Assistant machine was checked once, on both ports, not again by the scan');
  assert.equal(calls.length, 2 + 252 * 2, 'then the other 252 neighbours of 192.168.1.20 (not itself, not .10)');
});

test('★ one search: no Home Assistant at all falls straight through to the subnet, and a broken mDNS socket still does', async () => {
  const { bonjour } = fakeBonjour();
  const { fn, calls } = recordingProbe({ '192.168.1.40:1883': { broker: true, needsLogin: true, open: false } });
  const none = await discoverMqttBrokers({ createBonjour: () => bonjour, probe: fn, browseMs: 20, interfaces: LAN });
  assert.deepEqual(none.candidates.map((c) => [c.ip, c.via]), [['192.168.1.40', 'network']]);
  assert.equal(calls.length, 253 * 2);
  const broken = await discoverMqttBrokers({ createBonjour: () => { throw new Error('no multicast'); }, probe: fn, browseMs: 20, interfaces: LAN });
  assert.deepEqual(broken.sourceErrors, [{ source: 'mdns', code: 'DISCOVERY_FAILED' }]);
  assert.deepEqual(broken.candidates.map((c) => c.ip), ['192.168.1.40']);
});

test('one search: an abort during the Home Assistant step never starts the subnet scan', async () => {
  const controller = new AbortController();
  const { bonjour } = fakeBonjour();
  const { fn, calls } = recordingProbe();
  const run = discoverMqttBrokers({ createBonjour: () => bonjour, probe: fn, browseMs: 60_000, interfaces: LAN, signal: controller.signal });
  controller.abort();
  await run;
  assert.equal(calls.length, 0);
});

test('★ never more than 48 checks at once', async () => {
  let inFlight = 0;
  let peak = 0;
  const probeSlow = async () => { inFlight++; peak = Math.max(peak, inFlight); await new Promise((resolve) => setTimeout(resolve, 2)); inFlight--; return { broker: false }; };
  await discoverMqttBrokers({ mode: 'network', probe: probeSlow, interfaces: nics({ eth0: [iface('192.168.1.20')] }) });
  assert.equal(PROBE_CONCURRENCY, 48);
  assert.ok(peak <= 48, `peak ${peak}`);
  assert.ok(peak > 8, `the pool really runs in parallel (peak ${peak})`);
});

test('an abort stops further probing', async () => {
  const controller = new AbortController();
  let started = 0;
  const probeAbortAfter = async () => { started++; if (started === 10) controller.abort(); await new Promise((resolve) => setTimeout(resolve, 1)); return { broker: false }; };
  await discoverMqttBrokers({ mode: 'network', probe: probeAbortAfter, signal: controller.signal, interfaces: nics({ eth0: [iface('192.168.1.20')] }) });
  assert.ok(started < 120, `stopped early (${started} of 506)`);
});

test('candidates are listed by address then port; at most 20 are reported', async () => {
  const { bonjour, state } = fakeBonjour();
  const hit = { broker: true, needsLogin: true, open: false };
  const run = discoverMqttBrokers({ mode: 'home-assistant', createBonjour: () => bonjour, browseMs: 20, probe: async ({ host, port }) => (port === 1883 ? hit : { broker: false }) });
  state.emit({ addresses: ['192.168.1.30', '192.168.1.5'] });
  const result = await run;
  assert.deepEqual(result.candidates.map((c) => c.ip), ['192.168.1.5', '192.168.1.30']);
  const many = await discoverMqttBrokers({ mode: 'network', probe: async () => hit, interfaces: nics({ eth0: [iface('192.168.1.20')] }) });
  assert.equal(many.candidates.length, 20);
});
