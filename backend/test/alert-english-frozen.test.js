// The English of every notification the server sends, frozen BEFORE the alert text moved into a word file
// (issue #1282, translations phase 5). Written and committed on the unmodified code, where it passes; the change
// that follows must leave it passing untouched. That is the proof that English readers see exactly the words they
// saw before, byte for byte.
//
// WHY A FILE OF ITS OWN. Before this, no test pinned most of these strings (a grep for "No video from", "back online"
// and "Test notification" found none): the long-silence, detection and sleep-report tests pin some of them, through
// mocks that the phase-5 change has to touch. This file observes only what LEAVES THE PROCESS, at the boundary of each
// provider: the Firebase SDK's sendEach (faked) for the app's own push, and the HTTP request for Pushover, ntfy and
// Gotify (global fetch intercepted for their hosts; requests to the routers under test go through). Nothing inside
// Nightlight is mocked except the snapshot grabber, so a detection alert never starts ffmpeg.
//
// Pinned here (each table row is a string a person reads):
//   - camera offline at 1, 2 and 125 minutes; back online after 1 and 2 minutes, and with no known start;
//   - the long-silence notice, and formatSilenceLength's "45 min", "1 h", "2 h 5 min", "12 h";
//   - the three "Send test" messages (Pushover, ntfy, Gotify);
//   - the sleep report: "no sleep data", "no one in the bed", "asleep 8h12, N wake(s), up HH:MM", the duration
//     shapes ("0h05", "10h00", "?"), the caveat sentence, the one-child and multi-child titles, "Sleep reports
//     updated", and the hidden-name wording;
//   - the detection alert's words on the app's push (title = the camera's name), including the unknown-type
//     fallback ("Alert" / "alert");
//   - Pushover's link title, "Open in Nightlight", on every kind that has a tap link.
// ntfy's title shows the em dash stripped ("Cam  offline", two spaces): that is how ntfy.js treats a character
// outside Latin-1 in a header, pinned as it behaves, not as an endorsement.
//
// NOT covered (negative space): whether any provider accepts or renders these requests (the e2e/manual layer), and
// which devices receive what (push.test.js).
import { test, describe, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { useTempDataDir, cleanupTempDataDirs, makeUser, makeSession, makeCamera, signToken, mountRouter, call } from './helpers/harness.js';

const dataDir = useTempDataDir();

const sendEach = mock.fn(async (messages) => ({
  responses: messages.map(() => ({ success: true })),
  successCount: messages.length,
}));
mock.module('firebase-admin/app', { namedExports: { initializeApp: () => {}, cert: () => ({}) } });
mock.module('firebase-admin/messaging', { namedExports: { getMessaging: () => ({ sendEach }) } });
// No camera, no ffmpeg: the alert goes out text-only, which is all this file reads.
mock.module('../src/lib/snapshot.js', {
  namedExports: { fetchHttpSnapshot: async () => null, captureSnapshot: async () => null },
});

const { default: db } = await import('../src/db.js');
const { initPush } = await import('../src/lib/push.js');
const { notifyCameraOffline, notifyCameraRecovered, notifyLongSilence, formatSilenceLength } =
  await import('../src/lib/cameraStatusAlert.js');
const { notifySleepReports, notifySleepReportUpdates } = await import('../src/lib/sleepReportAlert.js');
const { fireDetectionAlert } = await import('../src/lib/detectionAlert.js');
const { ALERT } = await import('../src/lib/detectionEvents.js');
const { default: pushoverRouter } = await import('../src/routes/pushover.js');
const { default: ntfyRouter } = await import('../src/routes/ntfy.js');
const { default: gotifyRouter } = await import('../src/routes/gotify.js');

const CAM = { id: 'cam-frozen', name: 'Nursery Cam' };
const KID = 'kid-frozen';
const KID2 = 'kid-frozen-2';

let fetched = [];
const realFetch = globalThis.fetch;
let servers = [];
let adminToken;

before(async () => {
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).startsWith('http://127.0.0.1')) return realFetch(url, options);
    fetched.push({ url: String(url), options });
    return new Response(JSON.stringify({ status: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  fs.writeFileSync(path.join(dataDir, 'firebase-service-account.json'), JSON.stringify({ project_id: 'test-project', private_key: 'x' }));
  fs.writeFileSync(
    path.join(dataDir, 'google-services.json'),
    JSON.stringify({ client: [{ client_info: { mobilesdk_app_id: 'app-1' }, api_key: [{ current_key: 'key-1' }] }], project_info: { project_id: 'test-project', project_number: '123' } })
  );
  assert.equal(await initPush(), true, 'precondition: fake Firebase setup must initialise');
  // An admin, so the long-silence notice (admins only) reaches the one device too.
  const admin = makeUser(db, { id: 'u-frozen', username: 'frozen-admin', role: 'admin' });
  const sid = makeSession(db, admin.id);
  db.prepare('INSERT INTO push_tokens (token, user_id, session_id, platform) VALUES (?, ?, ?, ?)').run('tok-frozen', admin.id, sid, 'android');
  adminToken = signToken({ id: admin.id, username: admin.username, role: 'admin', sid });
  makeCamera(db, { id: CAM.id, name: CAM.name });
  db.prepare(
    `UPDATE settings SET push_enabled = 1, timezone = 'UTC',
       pushover_enabled = 1, pushover_app_token = 'app-token-1234567890', pushover_user_key = 'user-key-1234567890',
       ntfy_enabled = 1, ntfy_topic = 'a-topic', ntfy_server_url = 'https://ntfy.example',
       gotify_enabled = 1, gotify_server_url = 'https://gotify.example', gotify_app_token = 'gotify-token-12345'
     WHERE id = 'app'`
  ).run();
  servers = [
    await mountRouter('/api/pushover', pushoverRouter),
    await mountRouter('/api/ntfy', ntfyRouter),
    await mountRouter('/api/gotify', gotifyRouter),
  ];
});
after(async () => {
  globalThis.fetch = realFetch;
  for (const s of servers) await s.close();
  db.close();
  cleanupTempDataDirs();
});
beforeEach(() => {
  fetched = [];
  sendEach.mock.resetCalls();
  db.prepare('DELETE FROM children').run();
  db.prepare('INSERT INTO children (id, name) VALUES (?, ?), (?, ?)').run(KID, 'Robin', KID2, 'Sky');
});

// Every send is fire-and-forget; give the un-awaited requests a moment to reach the capture.
const settle = () => new Promise((r) => setTimeout(r, 50));

// What each channel was handed, reduced to the words a person reads.
function words() {
  const fcm = sendEach.mock.calls.flatMap((c) => c.arguments[0].map((m) => ({ title: m.notification.title, body: m.notification.body })));
  const from = (host) => fetched.filter((f) => f.url.includes(host));
  const pushover = from('pushover.net').map(({ options: { body } }) => ({
    title: body.get('title'), message: body.get('message'), url_title: body.get('url_title'),
  }));
  const gotify = from('gotify.example').map(({ options }) => {
    const { title, message } = JSON.parse(options.body);
    return { title, message };
  });
  const ntfy = from('ntfy.example').map(({ options }) => ({ title: options.headers.Title, body: options.body }));
  return { fcm, pushover, gotify, ntfy };
}

// The same title and text on every channel, as each one carries it.
function expectEverywhere(title, text, { urlTitle = 'Open in Nightlight' } = {}) {
  const w = words();
  assert.deepEqual(w.fcm, [{ title, body: text }], 'the app\'s own push');
  assert.deepEqual(w.pushover, [{ title, message: text, url_title: urlTitle }], 'Pushover');
  assert.deepEqual(w.gotify, [{ title, message: text }], 'Gotify');
  assert.deepEqual(w.ntfy, [{ title: title.replace('—', '').trim(), body: text }], 'ntfy (the em dash is stripped from its header)');
}

describe('camera offline and back online', () => {
  for (const [minutes, text] of [
    [1, 'No video from "Nursery Cam" for 1+ minute.'],
    [2, 'No video from "Nursery Cam" for 2+ minutes.'],
    [125, 'No video from "Nursery Cam" for 125+ minutes.'],
  ]) {
    test(`offline for ${minutes}: "${text}"`, async () => {
      notifyCameraOffline(CAM, minutes);
      await settle();
      expectEverywhere('Nursery Cam — offline', text);
    });
  }

  for (const [label, since, text] of [
    ['after 1 minute', () => Date.now() - 60_000, '"Nursery Cam" is back online after about 1 minute offline.'],
    ['after 2 minutes', () => Date.now() - 120_000, '"Nursery Cam" is back online after about 2 minutes offline.'],
    ['after 20 seconds (rounded up to 1 minute)', () => Date.now() - 20_000, '"Nursery Cam" is back online after about 1 minute offline.'],
    ['with no known start', () => null, '"Nursery Cam" is back online.'],
  ]) {
    test(`back online ${label}: "${text}"`, async () => {
      notifyCameraRecovered(CAM, since());
      await settle();
      expectEverywhere('Nursery Cam — back online', text);
    });
  }
});

describe('the long-silence notice', () => {
  test('formatSilenceLength: a length, in minutes and hours', () => {
    assert.equal(formatSilenceLength(45), '45 min');
    assert.equal(formatSilenceLength(60), '1 h');
    assert.equal(formatSilenceLength(125), '2 h 5 min');
    assert.equal(formatSilenceLength(720), '12 h');
  });

  for (const [minutes, length] of [[45, '45 min'], [60, '1 h'], [125, '2 h 5 min']]) {
    test(`silenced on and off for ${length}`, async () => {
      notifyLongSilence(CAM, minutes, null);
      await settle();
      expectEverywhere('Alerts silenced on Nursery Cam',
        `Alerts from "Nursery Cam" have been silenced on and off for ${length}. Camera history shows who set each silence.`);
    });
  }
});

describe('the "Send test" messages', () => {
  test('Pushover', async () => {
    const res = await call(`${servers[0].url}/api/pushover/test`, { method: 'POST', token: adminToken });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(words().pushover, [{ title: 'Nightlight', message: 'Test notification — Pushover is working. 🌙', url_title: null }]);
  });

  test('ntfy', async () => {
    const res = await call(`${servers[1].url}/api/ntfy/test`, { method: 'POST', token: adminToken });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(words().ntfy, [{ title: 'Nightlight', body: 'Test notification - ntfy is working.' }]);
  });

  test('Gotify', async () => {
    const res = await call(`${servers[2].url}/api/gotify/test`, { method: 'POST', token: adminToken });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(words().gotify, [{ title: 'Nightlight', message: 'Test notification — Gotify is working.' }]);
  });
});

describe('the sleep report', () => {
  const night = (summary, childId = KID, name = 'Robin') => ({ name, summary, childId, nightDate: '2026-07-01' });
  const ok = (over = {}) => ({ status: 'ok', asleep_minutes: 492, wake_count: 2, wake_at: '2026-07-01 06:47:00', ...over });

  for (const [label, summary, line] of [
    ['a scored night', ok(), 'Robin: asleep 8h12, 2 wakes, up 06:47'],
    ['one wake', ok({ wake_count: 1 }), 'Robin: asleep 8h12, 1 wake, up 06:47'],
    ['no wakes', ok({ wake_count: 0 }), 'Robin: asleep 8h12, 0 wakes, up 06:47'],
    ['no wake time yet', ok({ wake_at: null }), 'Robin: asleep 8h12, 2 wakes'],
    ['a short night (minutes padded)', ok({ asleep_minutes: 5 }), 'Robin: asleep 0h05, 2 wakes, up 06:47'],
    ['whole hours', ok({ asleep_minutes: 600 }), 'Robin: asleep 10h00, 2 wakes, up 06:47'],
    ['no asleep figure', ok({ asleep_minutes: null }), 'Robin: asleep ?, 2 wakes, up 06:47'],
    ['the caveat', ok({ wake_unconfirmed: { at: '2026-07-01 03:12:20' } }), 'Robin: asleep 8h12, 2 wakes, up 06:47. The night may have ended earlier than this.'],
    ['the caveat, no wake time', ok({ wake_at: null, wake_unconfirmed: { at: '2026-07-01 03:12:20' } }), 'Robin: asleep 8h12, 2 wakes. The night may have ended earlier than this.'],
    ['an empty bed', { status: 'empty' }, 'Robin: no one in the bed'],
    ['no data', { status: 'no_data' }, 'Robin: no sleep data'],
    ['no summary at all', null, 'Robin: no sleep data'],
  ]) {
    test(`one child, ${label}: "${line}"`, async () => {
      notifySleepReports([night(summary)]);
      await settle();
      expectEverywhere('Sleep report — Robin', line);
    });
  }

  test('the follow-up for one child', async () => {
    notifySleepReportUpdates([night(ok())]);
    await settle();
    expectEverywhere('Sleep report updated — Robin', 'Robin: asleep 8h12, 2 wakes, up 06:47');
  });

  test('several children: "Sleep reports ready", one line each, and "Sleep reports updated"', async () => {
    const both = [night(ok()), night({ status: 'empty' }, KID2, 'Sky')];
    notifySleepReports(both);
    await settle();
    expectEverywhere('Sleep reports ready', 'Robin: asleep 8h12, 2 wakes, up 06:47\nSky: no one in the bed');
    fetched = [];
    sendEach.mock.resetCalls();
    notifySleepReportUpdates(both);
    await settle();
    expectEverywhere('Sleep reports updated', 'Robin: asleep 8h12, 2 wakes, up 06:47\nSky: no one in the bed');
  });

  test('a hidden name: "a child" in the title, "A child" at the start of the line', async () => {
    db.prepare('UPDATE children SET sleep_report_show_name = 0 WHERE id = ?').run(KID);
    notifySleepReports([night(ok())]);
    await settle();
    expectEverywhere('Sleep report — a child', 'A child: asleep 8h12, 2 wakes, up 06:47');
    fetched = [];
    sendEach.mock.resetCalls();
    notifySleepReportUpdates([night(ok())]);
    await settle();
    expectEverywhere('Sleep report updated — a child', 'A child: asleep 8h12, 2 wakes, up 06:47');
  });

  // The old code lowercased ANY name equal to its hidden-name text in the title, so a child actually named "A child",
  // name shown, read "a child" there (added in review round 1; passes on the code before phase 5 too).
  test('a child actually named "A child", name shown: the title lowercases it, as before; the line does not', async () => {
    db.prepare("UPDATE children SET name = 'A child' WHERE id = ?").run(KID);
    notifySleepReports([night(ok(), KID, 'A child')]);
    await settle();
    expectEverywhere('Sleep report — a child', 'A child: asleep 8h12, 2 wakes, up 06:47');
  });
});

describe('the detection alert', () => {
  for (const [type, body, suffix] of [
    [ALERT.MOTION, 'Motion detected', 'motion'],
    [ALERT.SOUND, 'Sound detected', 'sound'],
    ['something-new', 'Alert', 'alert'],
  ]) {
    test(`${type}: the app's push is titled with the camera's name; the others say "<camera> — ${suffix}"`, async () => {
      const cam = db.prepare('SELECT * FROM cameras WHERE id = ?').get(CAM.id);
      await fireDetectionAlert(cam, type, 'detail');
      await settle();
      const w = words();
      assert.deepEqual(w.fcm, [{ title: 'Nursery Cam', body }], 'the app\'s own push');
      assert.deepEqual(w.pushover, [{ title: `Nursery Cam — ${suffix}`, message: body, url_title: 'Open in Nightlight' }], 'Pushover');
      assert.deepEqual(w.gotify, [{ title: `Nursery Cam — ${suffix}`, message: body }], 'Gotify');
      assert.deepEqual(w.ntfy, [{ title: `Nursery Cam  ${suffix}`, body }], 'ntfy');
    });
  }
});
