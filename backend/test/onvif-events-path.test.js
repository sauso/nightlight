// #1372: ONVIF motion must be subscribed on the event path the camera really uses. Drives the real onvif client over
// HTTP against a small fake camera that answers on the paths a test gives it, and records which path was subscribed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { subscribeMotionEvents } from '../src/lib/onvif.js';

const envelope = (body) => `<?xml version="1.0"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body>${body}</s:Body></s:Envelope>`;
const fault = envelope('<s:Fault><s:Code><s:Value>s:Receiver</s:Value></s:Code><s:Reason><s:Text xml:lang="en">not supported</s:Text></s:Reason></s:Fault>');
// Wrong credentials, in the words of two kinds of camera: the second says so only in the fault's code.
const refused = (reason) => envelope(`<s:Fault><s:Code><s:Value>s:Sender</s:Value><s:Subcode><s:Value>ter:NotAuthorized</s:Value></s:Subcode></s:Code><s:Reason><s:Text xml:lang="en">${reason}</s:Text></s:Reason></s:Fault>`);
const topics = envelope('<tev:GetEventPropertiesResponse xmlns:tev="x"><wstop:TopicSet xmlns:wstop="y"><tns1:VideoSource xmlns:tns1="z"><MotionAlarm wstop:topic="true"/></tns1:VideoSource></wstop:TopicSet></tev:GetEventPropertiesResponse>');

const subscription = envelope(`<tev:CreatePullPointSubscriptionResponse xmlns:tev="x"><tev:SubscriptionReference><wsa:Address xmlns:wsa="y">http://127.0.0.1:1/sub</wsa:Address></tev:SubscriptionReference><wsnt:CurrentTime xmlns:wsnt="z">2026-01-01T00:00:00Z</wsnt:CurrentTime><wsnt:TerminationTime xmlns:wsnt="z">2026-01-01T00:02:00Z</wsnt:TerminationTime></tev:CreatePullPointSubscriptionResponse>`);

const cameras = [];
// `eventsPath` serves events; `advertised` is what GetCapabilities says (null = it faults, as minimal servers do);
// `topicsKnown` false = the event path faults on GetEventProperties but still takes a subscription. `mute` = it closes the
// connection on anything but a subscription. `host` = the host name GetCapabilities gives. `seen.subscribed` = accepted ones.
// `page` = the usual path answers with a web page, not ONVIF. `refuse` = every request is refused for its login, in these words.
async function fakeCamera({ eventsPath, advertised = null, topicsKnown = true, port = 0, mute = false, host = '127.0.0.1', page = false, refuse = null }) {
  const seen = { subscribed: [], capabilities: 0 };
  let logins = 0; // requests that carried the user name and password
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (mute && !body.includes('CreatePullPointSubscription')) return req.socket.destroy();
      res.setHeader('content-type', 'application/soap+xml');
      if (body.includes('UsernameToken')) logins += 1;
      if (refuse) return res.end(refused(refuse));
      if (page && req.url === '/onvif/events_service') { res.statusCode = 404; return res.end('<html><body>Not found</body></html>'); }
      if (body.includes('GetCapabilities')) {
        seen.capabilities += 1;
        const at = `http://${host}:${server.address().port}`;
        return res.end(advertised ? envelope(`<tds:GetCapabilitiesResponse xmlns:tds="x"><tds:Capabilities><tt:Events xmlns:tt="y"><tt:XAddr>${at}${advertised}</tt:XAddr></tt:Events></tds:Capabilities></tds:GetCapabilitiesResponse>`) : fault);
      }
      if (body.includes('GetEventProperties')) return res.end(req.url === eventsPath && topicsKnown ? topics : fault);
      if (body.includes('CreatePullPointSubscription') && req.url === eventsPath) {
        seen.subscribed.push(req.url);
        return res.end(subscription);
      }
      return res.end(fault);
    });
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  cameras.push(server);
  return { port: server.address().port, seen, logins: () => logins };
}
const subs = [];
const subscribe = (port, extra = {}) => {
  const s = subscribeMotionEvents({ host: '127.0.0.1', port, username: 'u', password: 'p', ...extra });
  subs.push(s);
  return s;
};
after(() => {
  for (const s of subs) s.stop();
  for (const c of cameras) { c.close(); c.closeAllConnections(); }
});
async function until(pred, what) {
  const deadline = Date.now() + 10_000;
  while (!pred()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

for (const [name, setup, expected] of [
  ['the path the camera advertises', { eventsPath: '/onvif/Events', advertised: '/onvif/Events' }, '/onvif/Events'],
  ['the device path, when that is the one that answers', { eventsPath: '/onvif/device_service' }, '/onvif/device_service'],
  ['the usual path, when it takes a subscription but will not list its topics', { eventsPath: '/onvif/events_service', topicsKnown: false }, '/onvif/events_service'],
  ['the usual path, when that is all the camera answers', { eventsPath: '/onvif/events_service', mute: true }, '/onvif/events_service'],
  ['the path the camera advertises, when the usual one answers with a web page', { eventsPath: '/onvif/Events', advertised: '/onvif/Events', page: true }, '/onvif/Events'],
  // Cameras often advertise an address that is not theirs (an old one, or one behind a router): only its path is used.
  ['the camera itself, when it advertises another host', { eventsPath: '/onvif/Events', advertised: '/onvif/Events', host: 'elsewhere.invalid' }, '/onvif/Events'],
]) {
  test(`#1372 motion events are subscribed on ${name}`, async () => {
    const { port, seen } = await fakeCamera(setup);
    subscribe(port);
    await until(() => seen.subscribed.length > 0, 'a subscription');
    assert.deepEqual(seen.subscribed, [expected]);
  });
}

test('#1372 a camera that works on the usual path keeps it, and is not asked for its capabilities', async () => {
  const { port, seen } = await fakeCamera({ eventsPath: '/onvif/events_service', advertised: '/onvif/Other' });
  subscribe(port);
  await until(() => seen.subscribed.length > 0, 'a subscription');
  assert.deepEqual(seen, { subscribed: ['/onvif/events_service'], capabilities: 0 });
});

for (const reason of ['Sender not Authorized', 'Access denied']) {
  test(`#1372 wrong credentials are not tried on every path: cameras lock out after a few (${reason})`, async () => {
    const { port, logins } = await fakeCamera({ eventsPath: '/x', refuse: reason });
    const errors = [];
    subscribe(port, { onError: (e) => errors.push(e.message) });
    await until(() => errors.length > 0, 'the refusal');
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(logins(), 3); // the clock (the library retries it with the login), one question, the subscription
  });
}

test('#1372 a camera that is off is asked again until it answers, and then subscribed on its own path', async () => {
  const { port } = await fakeCamera({ eventsPath: '/x' }); // borrow a free port, then free it again
  const off = cameras.pop();
  off.closeAllConnections();
  await new Promise((r) => off.close(r));
  const errors = [];
  subscribe(port, { retryMs: 50, onError: (e) => errors.push(e.message) });
  await until(() => errors.length > 0, 'the first failure');
  await new Promise((r) => setTimeout(r, 300)); // several tries
  assert.equal(errors.length, 1, 'said once, not on every try');
  const { seen } = await fakeCamera({ eventsPath: '/onvif/Events', advertised: '/onvif/Events', port });
  await until(() => seen.subscribed.length > 0, 'a subscription');
  assert.deepEqual(seen.subscribed, ['/onvif/Events']);
});

// #1399: the library's event loop can end for good. A camera with a working subscription, whose behaviour a test changes
// while the client is on it. `mode`: 'ok' answers everything (a pull after 20 ms, with nothing to report unless `motion`);
// 'fault' and 'refuse' fault every request, the second for its login; 'hold' answers all but the pulls, which it keeps
// until `release()`; 'off' closes every connection. `requests` = everything asked, `creates` = subscriptions asked for, `pulledBy` = which subscription each pull was for.
const stamps = '<wsnt:CurrentTime xmlns:wsnt="z">2026-01-01T00:00:00Z</wsnt:CurrentTime><wsnt:TerminationTime xmlns:wsnt="z">2026-01-01T00:02:00Z</wsnt:TerminationTime>';
const pulledMotion = '<wsnt:NotificationMessage xmlns:wsnt="z"><wsnt:Topic Dialect="d">tns1:VideoSource/MotionAlarm</wsnt:Topic><wsnt:Message><tt:Message xmlns:tt="y"><tt:Data><tt:SimpleItem Name="State" Value="true"/></tt:Data></tt:Message></wsnt:Message></wsnt:NotificationMessage>';
async function liveCamera({ mode = 'ok' } = {}) {
  const cam = { mode, motion: false, requests: 0, creates: 0, pulledBy: [] };
  const held = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      cam.requests += 1;
      if (cam.mode === 'off') return req.socket.destroy();
      res.setHeader('content-type', 'application/soap+xml');
      if (body.includes('<CreatePullPointSubscription')) cam.creates += 1;
      if (cam.mode === 'fault') return res.end(fault);
      if (cam.mode === 'refuse') return res.end(refused('Sender not Authorized'));
      if (body.includes('<GetEventProperties')) return res.end(topics);
      if (body.includes('<CreatePullPointSubscription')) {
        return res.end(subscription.replace('http://127.0.0.1:1/sub', `http://127.0.0.1:${server.address().port}/sub${cam.creates}`));
      }
      if (body.includes('<Renew')) return res.end(envelope(`<wsnt:RenewResponse xmlns:wsnt="z">${stamps}</wsnt:RenewResponse>`));
      if (!body.includes('<PullMessages')) return res.end(fault);
      cam.pulledBy.push(req.url);
      const answer = () => res.end(envelope(`<tev:PullMessagesResponse xmlns:tev="x">${stamps}${cam.motion ? pulledMotion : ''}</tev:PullMessagesResponse>`));
      if (cam.mode === 'hold') held.push(answer);
      else setTimeout(answer, 20);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  cameras.push(server);
  cam.port = server.address().port;
  cam.release = () => { for (const answer of held.splice(0)) answer(); };
  return cam;
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test('#1399 motion comes back after the camera refused to renew its subscription, which ends the library loop', async () => {
  const cam = await liveCamera();
  const errors = [];
  let motions = 0;
  subscribe(cam.port, { silenceMs: 150, maxSilenceMs: 300, onError: (e) => errors.push(e.message), onMotion: () => { motions += 1; } });
  await until(() => cam.pulledBy.length > 1, 'a working subscription');
  for (const outage of [1, 2]) {
    const before = cam.creates;
    cam.mode = 'fault';
    await until(() => cam.creates >= before + 3, 'several tries');
    assert.equal(errors.length, outage, 'one warning per outage, however many tries');
    cam.mode = 'ok';
    const pulls = cam.pulledBy.length;
    await until(() => cam.pulledBy.length > pulls + 1, 'a new subscription');
  }
  cam.motion = true;
  await until(() => motions > 0, 'motion from the new subscription');
});

test('#1399 a pull the camera never answers is given up on, and the old client does not come back when it is answered late', async () => {
  const cam = await liveCamera({ mode: 'hold' });
  subscribe(cam.port, { silenceMs: 150, maxSilenceMs: 150 });
  await until(() => cam.pulledBy.length >= 2, 'a pull on a second subscription');
  assert.equal(new Set(cam.pulledBy).size, 2);
  cam.mode = 'ok';
  await until(() => cam.creates >= 3, 'one that is answered');
  cam.release();
  await pause(300);
  const live = new Set(cam.pulledBy.slice(-5));
  assert.equal(live.size, 1, `one subscription is being pulled, not ${[...live]}`);
});

test('#1399 a quiet camera that answers its pulls keeps its one subscription', async () => {
  const cam = await liveCamera();
  const errors = [];
  subscribe(cam.port, { silenceMs: 500, maxSilenceMs: 500, onError: (e) => errors.push(e.message) });
  await until(() => cam.pulledBy.length > 0, 'a subscription');
  await pause(1500); // three times the limit
  assert.equal(cam.creates, 1);
  assert.deepEqual(errors, []);
});

test('#1399 a refused login waits far longer than any other failure, at once: cameras lock out after a few', async () => {
  const cam = await liveCamera({ mode: 'refuse' });
  subscribe(cam.port, { silenceMs: 50, maxSilenceMs: 100, refusedMs: 60_000 });
  await until(() => cam.creates > 0, 'the refusal');
  await pause(700);
  assert.equal(cam.creates, 1);
});

test('#1399 a camera that refuses the OLD client (it rebooted, its clock changed) is not made to wait as long as a wrong password', async () => {
  const cam = await liveCamera();
  subscribe(cam.port, { silenceMs: 200, maxSilenceMs: 60_000, refusedMs: 60_000 });
  await until(() => cam.pulledBy.length > 1, 'a working subscription');
  cam.mode = 'refuse';
  await until(() => cam.creates > 1, 'the refusal');
  cam.mode = 'ok';
  await until(() => cam.creates > 2, 'a new subscription');
});

test('#1399 the wait doubles while nothing succeeds, up to the limit', async () => {
  const doubling = await liveCamera({ mode: 'fault' });
  const limited = await liveCamera({ mode: 'fault' });
  subscribe(doubling.port, { silenceMs: 100, maxSilenceMs: 60_000 });
  subscribe(limited.port, { silenceMs: 50, maxSilenceMs: 100 });
  await until(() => doubling.creates > 0, 'the first try');
  await pause(1500);
  // Tries at 0, 100, 300, 700 and 1500 ms. Without doubling there would be about 14.
  assert.ok(doubling.creates <= 6, `${doubling.creates} tries in 1.5 s: the wait does not grow`);
  // At most 100 ms apart: 24 tries take under 3 seconds. Growing without a limit they would take days.
  await until(() => limited.creates >= 24, 'tries at the limit');
});

test('#1399 a success puts the wait back to the short one', async () => {
  const cam = await liveCamera({ mode: 'refuse' });
  subscribe(cam.port, { silenceMs: 100, maxSilenceMs: 3000, refusedMs: 3000 });
  await until(() => cam.creates > 0, 'the refusal'); // the wait is now 3 s
  cam.mode = 'ok';
  await until(() => cam.pulledBy.length > 1, 'a working subscription');
  const before = cam.creates;
  cam.mode = 'hold';
  const since = Date.now();
  await until(() => cam.creates > before, 'a new subscription');
  assert.ok(Date.now() - since < 2500, `took ${Date.now() - since} ms`);
});

test('#1399 stop() ends the retries', async () => {
  const cam = await liveCamera({ mode: 'fault' });
  const s = subscribe(cam.port, { silenceMs: 200, maxSilenceMs: 200 });
  await until(() => cam.creates >= 2, 'a second try');
  s.stop();
  await pause(50); // a request already on its way
  const before = cam.requests; // all of them: a leftover try gives up before it asks for a subscription
  await pause(500);
  assert.equal(cam.requests, before);
});

test('#1399 a wrong password is reported even when the camera was off first', async () => {
  const cam = await liveCamera({ mode: 'off' });
  const errors = [];
  subscribe(cam.port, { retryMs: 50, silenceMs: 60_000, maxSilenceMs: 60_000, onError: (e) => errors.push(e.message) });
  await until(() => errors.length > 0, 'the first failure');
  cam.mode = 'refuse';
  await until(() => errors.length > 1, 'the refusal');
  assert.match(errors[1], /not Authorized/);
});
