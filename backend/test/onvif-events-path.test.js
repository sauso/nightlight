// #1372: ONVIF motion must be subscribed on the event path the camera really uses. Drives the real onvif client over
// HTTP against a small fake camera that answers on the paths a test gives it, and records which path was subscribed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { subscribeMotionEvents } from '../src/lib/onvif.js';

const envelope = (body) => `<?xml version="1.0"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body>${body}</s:Body></s:Envelope>`;
const fault = envelope('<s:Fault><s:Code><s:Value>s:Receiver</s:Value></s:Code><s:Reason><s:Text xml:lang="en">not supported</s:Text></s:Reason></s:Fault>');
const topics = envelope('<tev:GetEventPropertiesResponse xmlns:tev="x"><wstop:TopicSet xmlns:wstop="y"><tns1:VideoSource xmlns:tns1="z"><MotionAlarm wstop:topic="true"/></tns1:VideoSource></wstop:TopicSet></tev:GetEventPropertiesResponse>');

const cameras = [];
// `eventsPath` serves events; `advertised` is what GetCapabilities says (null = it faults, as minimal servers do);
// `topicsKnown` false = the event path faults on GetEventProperties but still takes a subscription.
async function fakeCamera({ eventsPath, advertised = null, topicsKnown = true, port = 0 }) {
  const seen = { subscribed: [], capabilities: 0 };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.setHeader('content-type', 'application/soap+xml');
      if (body.includes('GetCapabilities')) {
        seen.capabilities += 1;
        const at = `http://127.0.0.1:${server.address().port}`;
        return res.end(advertised ? envelope(`<tds:GetCapabilitiesResponse xmlns:tds="x"><tds:Capabilities><tt:Events xmlns:tt="y"><tt:XAddr>${at}${advertised}</tt:XAddr></tt:Events></tds:Capabilities></tds:GetCapabilitiesResponse>`) : fault);
      }
      if (body.includes('GetEventProperties')) return res.end(req.url === eventsPath && topicsKnown ? topics : fault);
      if (body.includes('CreatePullPointSubscription')) seen.subscribed.push(req.url);
      return res.end(fault); // the subscription itself: which path it was sent to is all this file asks
    });
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  cameras.push(server);
  return { port: server.address().port, seen };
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
  ['the usual path, when no path names a motion topic', { eventsPath: '/onvif/Events', advertised: '/onvif/Events', topicsKnown: false }, '/onvif/events_service'],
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
