// Find the MQTT broker (owner, 2026-12-02): "most brokers do not announce themselves over mDNS, but Home Assistant does".
//
// One admin-pressed search (never automatic), in two steps that run in this order:
//  1. 'home-assistant': browse `_home-assistant._tcp` for a few seconds, then check the MQTT ports on the machine that
//    answered (the Home Assistant Mosquitto add-on lives there for most Home Assistant users).
//  2. 'network': ONLY if step 1 found no broker, check the MQTT ports on every host of this server's OWN subnet. A port scan
//    can look odd to a network monitor. It used to be a second button (#1261); the owner found two buttons confusing
//    (2026-12-03), so it is now the fallback of the one button, and the card says so before it is pressed.
//
// WHAT IS NEVER DONE (each is pinned by a test in mqtt-discovery.test.js):
//  - A target comes only from an mDNS record or from this server's own network interfaces, never from a request, and it is
//    always a literal private LAN IPv4 address (isPrivateLanIPv4, minus 169.254/16 where some clouds keep a metadata
//    service). An mDNS answer is the LAN talking, so it is untrusted: a crafted record can at most make this server check
//    ports 1883 and 8883 on another private address, with the fixed packet below.
//  - No credential is ever sent or guessed. The probe's CONNECT carries no user name and no password, and a broker that
//    says "login needed" is reported as such for the person to fill in.
//  - Text from the network is never shown: a candidate's name is fixed text plus the address.
import net from 'node:net';
import tls from 'node:tls';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { Bonjour } from 'bonjour-service';
import { isPrivateLanIPv4 } from './privateAddress.js';

export const MQTT_PORT = 1883;
export const MQTTS_PORT = 8883;
// How many checks run at once. A judgment: a /24 has 254 hosts and two ports each, so 48 at a time finishes in a few
// seconds without opening hundreds of sockets together. Not measured.
export const PROBE_CONCURRENCY = 48;
// A closed port answers at once; a host that is down or filtered never does, so this is what a silent host costs.
const CONNECT_MS = 500;
// How long a broker gets to send its CONNACK once connected. Brokers answer in milliseconds; TLS adds a handshake.
const ANSWER_MS = 1500;
// How long to listen for Home Assistant's announcement. Responders answer a query within about a second; 5 s leaves
// room for a slow one without making the person wait. A judgment, not a measurement.
export const HA_BROWSE_MS = 5000;
const MAX_HA_HOSTS = 5;
// Two interfaces of at most a /24 each is 506 hosts at most, so this one cap is the whole bound on a search; a server with
// more (a bridge per container, say) searches the first two and says so (sourceErrors RANGE_LIMITED).
const MAX_INTERFACES = 2;
const MAX_CANDIDATES = 20;

// A minimal MQTT 3.1.1 CONNECT: clean session, keep-alive 0, a fixed client id, and NO user name, NO password, NO will.
// The connect-flags byte (0x02) is pinned by a test so a change cannot start sending credentials unnoticed.
const CLIENT_ID = Buffer.from('nightlight-find');
const CONNECT_PACKET = Buffer.concat([
  Buffer.from([0x10, 10 + 2 + CLIENT_ID.length]),
  Buffer.from([0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, 0x04, 0x02, 0x00, 0x00]),
  Buffer.from([0x00, CLIENT_ID.length]), CLIENT_ID,
]);
const DISCONNECT_PACKET = Buffer.from([0xe0, 0x00]);
export const _connectPacketForTests = CONNECT_PACKET;

const NOT_A_BROKER = Object.freeze({ broker: false });

// One check of one address and port. Resolves (never rejects) with { broker: false } or { broker: true, needsLogin, open }.
// `open` means the broker accepted a connection with no login at all (anyone on the network can publish).
// A CONNACK is exactly four bytes: 0x20, 0x02, flags (0 or 1), return code 0..5. Anything else (an HTTP banner, silence,
// a refusal, a long reply, a TLS failure) is not a broker. The socket is always destroyed.
export function probeMqttBroker({ host, port, tls: useTls = false, connectMs = CONNECT_MS, answerMs = ANSWER_MS, signal } = {}) {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(NOT_A_BROKER); return; }
    let socket;
    let timer;
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      try { socket?.destroy(); } catch { /* already gone */ }
      resolve(result);
    };
    function onAbort() { finish(NOT_A_BROKER); }
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => finish(NOT_A_BROKER), connectMs);
    try {
      // TLS: the certificate is NOT verified here. Nothing secret is sent, so there is nothing for a forged certificate to
      // steal; the check only learns whether a broker answers. The saved connection verifies by its own settings.
      socket = useTls
        ? tls.connect({ host, port, rejectUnauthorized: false })
        : net.connect({ host, port });
    } catch { finish(NOT_A_BROKER); return; }
    socket.setNoDelay?.(true);
    socket.on('error', () => finish(NOT_A_BROKER));
    socket.on('close', () => finish(NOT_A_BROKER));
    socket.once(useTls ? 'secureConnect' : 'connect', () => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(NOT_A_BROKER), answerMs);
      socket.write(CONNECT_PACKET);
    });
    let seen = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      seen = Buffer.concat([seen, chunk]);
      // Decide as soon as the bytes seen cannot be a CONNACK, and never buffer more than a few bytes of a stranger's reply.
      if (seen.length >= 1 && seen[0] !== 0x20) return finish(NOT_A_BROKER);
      if (seen.length >= 2 && seen[1] !== 0x02) return finish(NOT_A_BROKER);
      if (seen.length >= 3 && seen[2] > 1) return finish(NOT_A_BROKER);
      // A CONNACK is exactly four bytes: a reply with more is not one (code review of #1261: `20 02 00 00 99` was accepted).
      if (seen.length > 4) return finish(NOT_A_BROKER);
      if (seen.length === 4) {
        const code = seen[3];
        if (code > 5) return finish(NOT_A_BROKER);
        const result = { broker: true, needsLogin: code === 4 || code === 5, open: code === 0 };
        // A polite goodbye, then done. If the write cannot be flushed the answer still stands.
        try { socket.write(DISCONNECT_PACKET, () => finish(result)); } catch { finish(result); }
      }
      return undefined;
    });
  });
}

// Runs `tasks` (functions returning promises) at most `limit` at a time; stops starting new ones once aborted.
async function runPool(tasks, limit, signal) {
  let next = 0;
  const worker = async () => {
    while (next < tasks.length && !signal?.aborted) {
      const task = tasks[next++];
      await task();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

const toInt = (ip) => ip.split('.').reduce((n, part) => (n * 256) + Number(part), 0);
const toIp = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
// A usable target is a literal private LAN IPv4 address and not link-local (169.254/16, where some clouds keep a
// metadata service; the Nightlight Camera code excludes it for the same reason).
const targetable = (ip) => isPrivateLanIPv4(ip) && !ip.startsWith('169.254.');

// The hosts of this server's own subnets. Never wider than a /24 around the interface's address (a /16 would be 65,000
// hosts: the owner's own network is the aim, not the whole address block), and a smaller subnet keeps its real size.
// Returns { hosts, truncated }. Interfaces that are internal, not IPv4, not private or link-local are skipped.
export function localScanHosts(interfaces = os.networkInterfaces) {
  const seen = new Set();
  const hosts = [];
  let used = 0;
  let truncated = false;
  for (const list of Object.values(interfaces() || {})) {
    for (const entry of list || []) {
      if (entry.family !== 'IPv4' && entry.family !== 4) continue;
      if (entry.internal || !targetable(entry.address)) continue;
      const own = toInt(entry.address);
      const maskBits = String(entry.netmask || '').split('.').length === 4 ? toInt(entry.netmask) : null;
      if (maskBits === null || !Number.isFinite(maskBits)) continue;
      // A netmask is contiguous ones then zeros; anything else is not a subnet we can reason about.
      const ones = 32 - Math.log2((~maskBits >>> 0) + 1);
      if (!Number.isInteger(ones)) continue;
      const prefix = Math.max(ones, 24);
      if (prefix > 30) continue; // a /31 or /32 has no neighbours to find
      const mask = (0xffffffff << (32 - prefix)) >>> 0;
      const network = (own & mask) >>> 0;
      if (seen.has(network)) continue;
      if (used >= MAX_INTERFACES) { truncated = true; continue; }
      seen.add(network);
      used++;
      const broadcast = (network | (~mask >>> 0)) >>> 0;
      for (let n = network + 1; n < broadcast; n++) {
        if (n === own) continue;
        const ip = toIp(n);
        if (!targetable(ip)) continue;
        hosts.push(ip);
      }
    }
  }
  return { hosts, truncated };
}

const defaultCreateBonjour = (onError) => new Bonjour({}, onError);

// Browse Home Assistant's announcement for `browseMs`. Returns the private LAN IPv4 addresses it announced (and how many
// it dropped). Same socket handling as lib/esphomeDiscovery.js: an unhandled UDP error can terminate Node (#945), so an
// owned socket gets an error listener and is always destroyed.
async function findHomeAssistant({ createBonjour, reuseBonjour, signal, browseMs, setTimer }) {
  const found = new Set();
  let dropped = 0;
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const cancelTimer = setTimer(abort, browseMs);
  let bonjour; let owned = false; let mdnsEmitter; let browser;
  let rejectMdns;
  const failure = new Promise((_, reject) => { rejectMdns = reject; });
  const onFatal = (error) => rejectMdns(error);
  try {
    const shared = createBonjour === defaultCreateBonjour ? (await import('./mdnsAnnounce.js')).getMdnsBonjour() : reuseBonjour;
    bonjour = shared || createBonjour(onFatal);
    owned = bonjour !== shared;
    if (owned && createBonjour === defaultCreateBonjour) {
      mdnsEmitter = bonjour?.server?.mdns;
      if (typeof mdnsEmitter?.on !== 'function') throw new Error('mDNS socket errors cannot be watched');
      mdnsEmitter.on('error', onFatal);
    }
    browser = bonjour.find({ type: 'home-assistant', protocol: 'tcp' }, (record) => {
      if (controller.signal.aborted) return;
      for (const ip of Array.isArray(record?.addresses) ? record.addresses : []) {
        if (!targetable(ip)) { dropped++; continue; }
        if (found.size < MAX_HA_HOSTS) found.add(ip);
      }
    });
    await Promise.race([new Promise((resolve) => {
      if (controller.signal.aborted) resolve();
      else controller.signal.addEventListener('abort', resolve, { once: true });
    }), failure]);
    return { ips: [...found], dropped, error: null };
  } catch {
    return { ips: [...found], dropped, error: 'DISCOVERY_FAILED' };
  } finally {
    cancelTimer();
    signal?.removeEventListener('abort', abort);
    mdnsEmitter?.off?.('error', onFatal);
    try { browser?.stop(); } catch { /* the socket still needs closing */ }
    if (owned) { try { bonjour?.destroy(); } catch { /* search already ended */ } }
    controller.abort();
  }
}

const candidateId = (ip, port) => createHash('sha256').update(`${ip}:${port}`).digest('hex').slice(0, 12);

// `mode`: 'auto' (what the screen's one button runs) looks for Home Assistant first and ONLY IF that finds no broker checks this
// server's own subnet; 'home-assistant' and 'network' run one half alone (kept for the tests and for a caller that wants one).
export async function discoverMqttBrokers({ mode = 'auto', signal, onCandidate = () => {}, existingHosts = new Set(),
  createBonjour = defaultCreateBonjour, reuseBonjour = null, probe = probeMqttBroker, interfaces = os.networkInterfaces,
  browseMs = HA_BROWSE_MS, concurrency = PROBE_CONCURRENCY, now = Date.now,
  setTimer = (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
} = {}) {
  const begun = now();
  const sourceErrors = [];
  const candidates = new Map();
  let dropped = 0;
  // Addresses already checked on both ports, so the subnet pass does not check Home Assistant's machine a second time.
  const checked = new Set();
  // One pass: probe both MQTT ports on each target and record every broker that answers, labelled with how it was found.
  const runPass = async (targets, via) => {
    const tasks = [];
    for (const ip of targets) {
      if (!targetable(ip)) { dropped++; continue; } // defence in depth: nothing else may ever be probed
      checked.add(ip);
      for (const [port, useTls] of [[MQTT_PORT, false], [MQTTS_PORT, true]]) {
        tasks.push(async () => {
          const result = await probe({ host: ip, port, tls: useTls, signal });
          if (!result?.broker || signal?.aborted || candidates.size >= MAX_CANDIDATES) return;
          const candidate = {
            id: candidateId(ip, port), ip, port, tls: useTls, via,
            name: via === 'home-assistant' ? `MQTT broker on your Home Assistant machine (${ip})` : `MQTT broker at ${ip}`,
            needsLogin: result.needsLogin === true, open: result.open === true,
            alreadySet: existingHosts.has(`${ip}:${port}`),
          };
          candidates.set(candidate.id, candidate);
          onCandidate({ ...candidate });
        });
      }
    }
    await runPool(tasks, concurrency, signal);
  };
  if (mode === 'auto' || mode === 'home-assistant') {
    const ha = await findHomeAssistant({ createBonjour, reuseBonjour, signal, browseMs, setTimer });
    dropped += ha.dropped;
    if (ha.error) sourceErrors.push({ source: 'mdns', code: ha.error });
    await runPass(ha.ips, 'home-assistant');
  }
  // Owner, 2026-12-03: one button, not two ("2 find buttons is not intuitive"). The subnet pass is the fallback, so a person
  // whose Home Assistant answered is not port-scanned at all; it runs when Home Assistant was not found or its machine has no
  // broker (the broker is on another machine). Never after an abort, and a 'network'-only run is always the subnet pass.
  if ((mode === 'network' || (mode === 'auto' && candidates.size === 0)) && !signal?.aborted) {
    const local = localScanHosts(interfaces);
    if (local.truncated) sourceErrors.push({ source: 'scan', code: 'RANGE_LIMITED' });
    await runPass(local.hosts.filter((ip) => !checked.has(ip)), 'network');
  }
  const ordered = [...candidates.values()].sort((a, b) => toInt(a.ip) - toInt(b.ip) || a.port - b.port);
  return { candidates: ordered, sourceErrors, dropped, elapsedMs: now() - begun };
}
