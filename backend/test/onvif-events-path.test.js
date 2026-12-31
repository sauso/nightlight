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
