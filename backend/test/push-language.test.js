// Who reads a notification in which language (issue #1282, translations phase 5). The phone app's own push (Firebase)
// is worded per device, in that person's language; Pushover, ntfy and Gotify, one shared destination each, in the
// household language (lib/alertText.js, lib/push.js sendToEach, the three alert libs, the three test routes).
//
// THE CLAIMS, each held by a test below that fails without it (mutants: scripts/mutants.json, labels "#1282 5 ..."):
//   R2 who receives an alert is unchanged: activePushTokens returns exactly the rows the old query returned, in the
//      same order and with no duplicate, under every filter combination, with a disabled account, an expired and a
//      revoked session, an orphan row, admins only and excludeUserId; the language column adds nothing.  "★ R2"
//   R3 each device gets its person's language; a person with none follows the household (then English); a stored
//      value that is not in the registry follows the household; both are read at SEND time.            "★ R3"
//   R4 one composer call per language; a composer that throws, returns a Promise, an empty title, a non-string field,
//      a title over 250 or a text over 1000 characters for one language sends that language's devices the English
//      instead, and NO device is unregistered; so does a text inside those caps whose ASSEMBLED message is over
//      FCM's byte limit (3-byte characters, a long server address), falling to "Nightlight" / "Alert" when English
//      is too big as well; the tag, the data, the server and the image are the same whatever the language. "★ R4"
//   R5 Pushover, ntfy and Gotify get one text in the household language (camera notices, detection alerts with
//      their link title), and so do the three test routes, whatever the language of the person pressing
//      "Send test".                                                                                      "★ R5"
//   R6 a hidden child's name is in no payload in any language, and the long-silence notice names no account in any
//      language.                                                                                         "★ R6"
//
// Faked: the Firebase SDK's sendEach, which answers like FCM does for a message it cannot accept (invalid-argument,
// the code push.js treats as a dead device and prunes), and global fetch for the three providers' hosts. Everything
// inside Nightlight is real. NOT covered (negative space): delivery to a real phone, how a lock screen renders the
// French, and the providers' own rendering; the French phrases are a machine draft and are not judged here.
import { test, describe, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { useTempDataDir, cleanupTempDataDirs, makeUser, makeSession, makeCamera, signToken, mountRouter, call } from './helpers/harness.js';
import { readNtfyHeader, readNtfyHeaders } from './helpers/ntfyHeader.js';

const dataDir = useTempDataDir();

// FCM refuses a message it cannot carry with `invalid-argument` (firebase-admin's own validation, or the 4096-byte
// payload limit). This fake does the same for a title or text that is not a non-empty string or a payload over 4096
// bytes, so a bad text reaching it would make push.js prune the device, which is exactly what R4 must rule out.
// (Real FCM accepts an empty title; refusing it here is the stricter case.) `behave` overrides per test.
let behave = null;
function fcmVerdict(m) {
  const { title, body } = m.notification || {};
  const ok = typeof title === 'string' && title !== '' && typeof body === 'string' && body !== ''
    && Buffer.byteLength(JSON.stringify(m)) <= 4096;
  return ok ? { success: true } : { success: false, error: { code: 'messaging/invalid-argument' } };
}
const sendEach = mock.fn(async (messages) => {
  const responses = messages.map((m) => (behave ? behave(m) : fcmVerdict(m)));
  return { responses, successCount: responses.filter((r) => r.success).length };
});
mock.module('firebase-admin/app', { namedExports: { initializeApp: () => {}, cert: () => ({}) } });
mock.module('firebase-admin/messaging', { namedExports: { getMessaging: () => ({ sendEach }) } });

const { default: db } = await import('../src/db.js');
const { initPush, activePushTokens, sendToEach } = await import('../src/lib/push.js');
const { sessionAgeCondition } = await import('../src/middleware/auth.js');
const { alertTranslator } = await import('../src/lib/alertText.js');
const { notifyCameraOffline, notifyLongSilence } = await import('../src/lib/cameraStatusAlert.js');
const { notifySleepReports, notifySleepReportUpdates } = await import('../src/lib/sleepReportAlert.js');
const { default: pushoverRouter } = await import('../src/routes/pushover.js');
const { default: ntfyRouter } = await import('../src/routes/ntfy.js');
const { default: gotifyRouter } = await import('../src/routes/gotify.js');

const FR = alertTranslator('fr');
const EN = alertTranslator('en');
const CAM = { id: 'cam-lang', name: 'Nursery Cam' };

let fetched = [];
const realFetch = globalThis.fetch;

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
  makeCamera(db, { id: CAM.id, name: CAM.name });
});
after(() => {
  globalThis.fetch = realFetch;
  db.close();
  cleanupTempDataDirs();
});
beforeEach(() => {
  db.exec('DELETE FROM push_tokens; DELETE FROM sessions; DELETE FROM users; DELETE FROM children;');
  db.prepare(`UPDATE settings SET push_enabled = 1, language = 'en', timezone = 'UTC',
    pushover_enabled = 0, ntfy_enabled = 0, gotify_enabled = 0 WHERE id = 'app'`).run();
  fetched = [];
  behave = null;
  sendEach.mock.resetCalls();
});

const setHousehold = (code) => db.prepare("UPDATE settings SET language = ? WHERE id = 'app'").run(code);
const setLanguage = (userId, code) => db.prepare('UPDATE users SET language = ? WHERE id = ?').run(code, userId);
// One account with one device. `language` is stored raw (null = not chosen), so an unlisted value can be planted.
function person(id, { language = null, role = 'caregiver', baseUrl = null } = {}) {
  makeUser(db, { id, username: `user-${id}`, role });
  setLanguage(id, language);
  const sid = makeSession(db, id);
  db.prepare('INSERT INTO push_tokens (token, user_id, session_id, platform, base_url) VALUES (?, ?, ?, ?, ?)')
    .run(`tok-${id}`, id, sid, 'android', baseUrl);
  return sid;
}
// Every message the fake FCM was handed, by token.
const messages = () => sendEach.mock.calls.flatMap((c) => c.arguments[0]);
const byToken = () => Object.fromEntries(messages().map((m) => [m.token, m]));
const tokensLeft = () => db.prepare('SELECT token FROM push_tokens ORDER BY token').all().map((r) => r.token);
const settle = () => new Promise((r) => setTimeout(r, 50));
// A composer over real keys, counting its calls per language.
function countingComposer() {
  const calls = [];
  const compose = (t) => {
    calls.push(t.language);
    return { title: t('alert.camera.offline_title', { camera: 'Cam' }), body: t('alert.detect.motion_body') };
  };
  return { compose, calls };
}

describe('★ R3 each device is worded in its person\'s language, read at send time', () => {
  test('★ R3 a French person, an English person, one with no choice, one with an unlisted stored value: household French, then English', async () => {
    person('fr', { language: 'fr' });
    person('en', { language: 'en' });
    person('none', { language: null });
    person('bad', { language: 'xx-unlisted' });
    assert.notEqual(FR('alert.detect.motion_body'), EN('alert.detect.motion_body'), 'precondition: the French differs');

    setHousehold('fr');
    notifyCameraOffline(CAM, 7);
    await settle();
    let got = byToken();
    const offline = (t) => ({ title: t('alert.camera.offline_title', { camera: CAM.name }), body: t('alert.camera.offline_body', { camera: CAM.name, count: 7 }) });
    const words = (m) => ({ title: m.notification.title, body: m.notification.body });
    assert.deepEqual(words(got['tok-fr']), offline(FR), 'the French reader');
    assert.deepEqual(words(got['tok-en']), offline(EN), 'the English reader, in a French household');
    assert.deepEqual(words(got['tok-none']), offline(FR), 'no choice: the household\'s French');
    assert.deepEqual(words(got['tok-bad']), offline(FR), 'an unlisted stored value: the household\'s French');

    sendEach.mock.resetCalls();
    setHousehold('en');
    notifyCameraOffline(CAM, 7);
    await settle();
    got = byToken();
    assert.deepEqual(words(got['tok-fr']), offline(FR), 'their own French still wins');
    assert.deepEqual(words(got['tok-none']), offline(EN), 'no choice: now the household\'s English');
    assert.deepEqual(words(got['tok-bad']), offline(EN));
  });

  test('★ R3 a person who changes language between two sends gets the next one in the new language (no cache, no registration-time copy)', async () => {
    person('a', { language: 'fr' });
    const { compose } = countingComposer();
    await sendToEach(compose, { type: 'x' });
    assert.equal(byToken()['tok-a'].notification.body, FR('alert.detect.motion_body'));
    setLanguage('a', 'en');
    sendEach.mock.resetCalls();
    await sendToEach(compose, { type: 'x' });
    assert.equal(byToken()['tok-a'].notification.body, EN('alert.detect.motion_body'), 'still French after the change');
  });

  test('★ R3 a household change between two sends reaches the people who follow it', async () => {
    person('a', { language: null });
    const { compose } = countingComposer();
    await sendToEach(compose, {});
    assert.equal(byToken()['tok-a'].notification.body, EN('alert.detect.motion_body'));
    setHousehold('fr');
    sendEach.mock.resetCalls();
    await sendToEach(compose, {});
    assert.equal(byToken()['tok-a'].notification.body, FR('alert.detect.motion_body'), 'the household change was not read');
  });

  test('the detection alert keeps the camera\'s own name as the title in every language; only the text is translated', async () => {
    person('fr', { language: 'fr' });
    person('en', { language: 'en' });
    const { fireDetectionAlert } = await import('../src/lib/detectionAlert.js');
    const cam = db.prepare('SELECT * FROM cameras WHERE id = ?').get(CAM.id);
    const realPath = process.env.PATH;
    process.env.PATH = ''; // no ffmpeg to find: the stream grab resolves null, the alert goes out text-only
    try {
      await fireDetectionAlert(cam, 'motion', 'test');
    } finally {
      process.env.PATH = realPath;
    }
    await settle();
    const got = byToken();
    assert.equal(got['tok-fr'].notification.title, 'Nursery Cam');
    assert.equal(got['tok-en'].notification.title, 'Nursery Cam');
    assert.equal(got['tok-fr'].notification.body, FR('alert.detect.motion_body'));
    assert.equal(got['tok-en'].notification.body, 'Motion detected');
  });
});

describe('★ R2 who receives an alert is unchanged by the language', () => {
  // The query as it was before phase 5, text for text: the reference every filter combination is compared with.
  function oldQuery({ adminsOnly = false, excludeUserId = null } = {}) {
    const age = sessionAgeCondition();
    let sql = `SELECT pt.token, pt.base_url FROM push_tokens pt
        WHERE pt.user_id IN (SELECT id FROM users WHERE disabled = 0)
          AND pt.session_id IN (
            SELECT id FROM sessions WHERE ${age.sql}
          )`;
    const params = [...age.params];
    if (adminsOnly) sql += `\n          AND pt.user_id IN (SELECT u.id FROM users u WHERE u.role = 'admin')`;
    if (excludeUserId) {
      sql += '\n          AND pt.user_id != ?';
      params.push(excludeUserId);
    }
    return db.prepare(sql).all(...params);
  }

  function household() {
    person('admin-fr', { language: 'fr', role: 'admin' });
    person('admin-none', { language: null, role: 'admin' });
    person('carer-en', { language: 'en' });
    person('carer-bad', { language: 'zz' });
    person('viewer-fr', { language: 'fr', role: 'viewer' });
    // A second device for one account, so a join on users could duplicate it.
    db.prepare('INSERT INTO push_tokens (token, user_id, session_id, platform) VALUES (?, ?, ?, ?)')
      .run('tok-carer-en-2', 'carer-en', makeSession(db, 'carer-en'), 'android');
    // Rows that must NOT be reached, each with a language that a join would happily carry along.
    person('disabled-fr', { language: 'fr', role: 'admin' });
    db.prepare("UPDATE users SET disabled = 1 WHERE id = 'disabled-fr'").run();
    const old = person('expired-fr', { language: 'fr', role: 'admin' });
    db.prepare("UPDATE sessions SET created_at = datetime('now', '-45 days') WHERE id = ?").run(old);
    makeUser(db, { id: 'revoked-fr', username: 'revoked', role: 'admin' });
    setLanguage('revoked-fr', 'fr');
    db.prepare('INSERT INTO push_tokens (token, user_id, session_id, platform) VALUES (?, ?, ?, ?)').run('tok-revoked', 'revoked-fr', 'sess-gone', 'android');
    db.prepare('INSERT INTO push_tokens (token, user_id, session_id, platform) VALUES (?, ?, ?, ?)').run('tok-orphan', 'u-gone', 'sess-gone', 'android');
    db.prepare('INSERT INTO push_tokens (token, user_id, session_id, platform) VALUES (?, ?, ?, ?)').run('tok-null', null, null, 'android');
  }

  const FILTERS = [
    {},
    { adminsOnly: true },
    { excludeUserId: 'carer-en' },
    { adminsOnly: true, excludeUserId: 'admin-fr' },
    { adminsOnly: false, excludeUserId: 'nobody' },
  ];

  test('★ R2 the same tokens, in the same order, no duplicate, under every filter combination; each with the right language', () => {
    household();
    setHousehold('fr');
    const expectedLanguage = { 'tok-admin-fr': 'fr', 'tok-admin-none': 'fr', 'tok-carer-en': 'en', 'tok-carer-en-2': 'en', 'tok-carer-bad': 'fr', 'tok-viewer-fr': 'fr' };
    for (const filter of FILTERS) {
      const now = activePushTokens(filter);
      const before = oldQuery(filter);
      assert.ok(before.length > 0, `precondition: ${JSON.stringify(filter)} reaches someone`);
      assert.deepEqual(now.map((r) => [r.token, r.base_url]), before.map((r) => [r.token, r.base_url]), JSON.stringify(filter));
      assert.equal(new Set(now.map((r) => r.token)).size, now.length, `a token appears twice for ${JSON.stringify(filter)}`);
      for (const r of now) assert.equal(r.language, expectedLanguage[r.token], `${r.token} under ${JSON.stringify(filter)}`);
    }
    assert.deepEqual(oldQuery().map((r) => r.token).sort(), Object.keys(expectedLanguage).sort(), 'precondition: the fixture reaches exactly these');
  });

  test('★ R2 sendToEach messages exactly those devices, once each', async () => {
    household();
    const { compose } = countingComposer();
    await sendToEach(compose, {}, null, { adminsOnly: true, excludeUserId: 'admin-none' });
    assert.deepEqual(messages().map((m) => m.token), oldQuery({ adminsOnly: true, excludeUserId: 'admin-none' }).map((r) => r.token));
  });
});

describe('★ R4 composed once per language, never at a device\'s cost', () => {
  test('★ R4 one composer call per language, however many devices read it', async () => {
    for (const id of ['f1', 'f2', 'f3']) person(id, { language: 'fr' });
    for (const id of ['e1', 'e2']) person(id, { language: 'en' });
    const { compose, calls } = countingComposer();
    await sendToEach(compose, {});
    assert.deepEqual([...calls].sort(), ['en', 'fr']);
    assert.equal(messages().length, 5);
  });

  for (const [label, bad] of [
    ['throws', () => { throw new Error('broken phrase'); }],
    ['returns a Promise', () => Promise.reject(new Error('async composer'))],
    ['returns an empty title', () => ({ title: '', body: 'Corps' })],
    ['returns a 5 KB text', () => ({ title: 'Titre', body: 'é'.repeat(5000) })],
    ['returns nothing', () => undefined],
  ]) {
    test(`★ R4 a composer that ${label} in French: the French devices get the English, and no device is unregistered`, async () => {
      person('fr', { language: 'fr' });
      person('en', { language: 'en' });
      const compose = (t) => (t.language === 'fr' ? bad() : { title: 'Cam — offline', body: t('alert.detect.motion_body') });
      await sendToEach(compose, { type: 'offline' });
      const got = byToken();
      assert.equal(got['tok-fr'].notification.body, 'Motion detected', 'the French device did not get the English');
      assert.equal(got['tok-fr'].notification.title, 'Cam — offline');
      assert.equal(got['tok-en'].notification.body, 'Motion detected');
      assert.deepEqual(tokensLeft(), ['tok-en', 'tok-fr'], 'a device was unregistered because of its alert\'s text');
    });
  }

  test('★ R4 a composer that fails in every language: the fixed English constants, and still no device is unregistered', async () => {
    person('fr', { language: 'fr' });
    person('en', { language: 'en' });
    await sendToEach(() => ({ title: '', body: '' }), {});
    for (const m of messages()) assert.deepEqual(m.notification, { title: 'Nightlight', body: 'Alert' });
    assert.equal(messages().length, 2);
    assert.deepEqual(tokensLeft(), ['tok-en', 'tok-fr']);
  });

  for (const [label, text] of [
    ['an array title', { title: ['Titre'], body: 'Corps' }],
    ['a number text', { title: 'Titre', body: 42 }],
    ['an object text', { title: 'Titre', body: { fr: 'Corps' } }],
  ]) {
    test(`★ R4 a composer that returns ${label} in French: English, and no device is unregistered`, async () => {
      person('fr', { language: 'fr' });
      await sendToEach((t) => (t.language === 'fr' ? text : { title: 'English', body: 'Text' }), {});
      assert.deepEqual(byToken()['tok-fr'].notification, { title: 'English', body: 'Text' });
      assert.deepEqual(tokensLeft(), ['tok-fr']);
    });
  }

  test('★ R4 the caps, at their edges: a 250-character title and a 1000-character text pass; 251 or 1001 fall back to English', async () => {
    person('fr', { language: 'fr' });
    const english = { title: 'English', body: 'Text' };
    for (const [text, passes] of [
      [{ title: 'T'.repeat(250), body: 'B'.repeat(1000) }, true],
      [{ title: 'T'.repeat(251), body: 'B' }, false],
      [{ title: 'T', body: 'B'.repeat(1001) }, false],
    ]) {
      sendEach.mock.resetCalls();
      await sendToEach((t) => (t.language === 'fr' ? text : english), {});
      assert.deepEqual(byToken()['tok-fr'].notification, passes ? text : english, `${text.title.length} / ${text.body.length}`);
    }
    assert.deepEqual(tokensLeft(), ['tok-fr']);
  });

  // Inside the character caps, over FCM's 4096 bytes once assembled: 3-byte characters (720 + 2910 bytes) and the
  // device's server address (review round 1, Codex). FCM would refuse it with invalid-argument and the device would go.
  const LONG_SERVER = `https://${'a'.repeat(600)}.example`;
  const HEAVY = { title: '€'.repeat(240), body: '€'.repeat(970) };

  test('★ R4 a text inside the caps but over the byte limit once assembled: the English, and no device is unregistered', async () => {
    person('fr', { language: 'fr', baseUrl: LONG_SERVER });
    person('en', { language: 'en', baseUrl: LONG_SERVER });
    const english = { title: 'Cam — offline', body: 'Motion detected' };
    await sendToEach((t) => (t.language === 'fr' ? HEAVY : english), { type: 'offline' });
    const got = byToken();
    assert.deepEqual(got['tok-fr'].notification, english, 'the French device did not get the English');
    assert.equal(got['tok-fr'].data.server, LONG_SERVER, 'the server address is data, never shortened');
    assert.deepEqual(got['tok-en'].notification, english);
    assert.deepEqual(tokensLeft(), ['tok-en', 'tok-fr'], 'a device was unregistered because of its alert\'s size');
    // Not vacuous: the French message, as it would have been sent, is one FCM refuses.
    assert.equal(fcmVerdict({ ...got['tok-fr'], notification: HEAVY }).success, false, 'precondition: the French message fits after all');
  });

  test('★ R4 over the byte limit in every language: "Nightlight" / "Alert", and still no device is unregistered', async () => {
    person('fr', { language: 'fr', baseUrl: LONG_SERVER });
    person('en', { language: 'en', baseUrl: LONG_SERVER });
    await sendToEach(() => HEAVY, {});
    assert.equal(messages().length, 2);
    for (const m of messages()) assert.deepEqual(m.notification, { title: 'Nightlight', body: 'Alert' });
    assert.deepEqual(tokensLeft(), ['tok-en', 'tok-fr']);
  });

  test('a server address too long for even "Nightlight" / "Alert": the alert is still sent, with the constants (as before the check)', async () => {
    person('en', { language: 'en', baseUrl: `https://${'a'.repeat(3900)}.example` });
    behave = () => ({ success: true }); // whether FCM takes it is FCM's call; the point is that it is not held back
    await sendToEach(countingComposer().compose, {});
    assert.equal(messages().length, 1, 'the alert was held back');
    assert.deepEqual(messages()[0].notification, { title: 'Nightlight', body: 'Alert' });
  });

  test('the control: FCM\'s invalid-argument DOES unregister a device, which is why a bad text must never reach it', async () => {
    person('fr', { language: 'fr' });
    behave = () => ({ success: false, error: { code: 'messaging/invalid-argument' } });
    await sendToEach(() => ({ title: 'T', body: 'B' }), {});
    assert.deepEqual(tokensLeft(), [], 'the fake no longer models the pruning this file guards against');
  });

  test('★ R4 the tag, the data, the server and the image are the same whatever the language; only the words differ', async () => {
    person('fr', { language: 'fr', baseUrl: 'https://home.example' });
    person('en', { language: 'en', baseUrl: 'https://home.example' });
    const { compose } = countingComposer();
    await sendToEach(compose, { cameraId: 'cam-1', type: 'offline' }, Buffer.from([0xff, 0xd8, 0xff]), { tag: 'silence_cam-1' });
    const got = byToken();
    const strip = (m) => {
      const { notification: { title, body, ...rest }, token, ...others } = structuredClone(m);
      return { notification: rest, ...others };
    };
    assert.notEqual(got['tok-fr'].notification.body, got['tok-en'].notification.body, 'precondition: the words differ');
    assert.deepEqual(strip(got['tok-fr']), strip(got['tok-en']));
    assert.equal(got['tok-fr'].android.notification.tag, 'silence_cam-1');
    assert.equal(got['tok-fr'].apns.headers['apns-collapse-id'], 'silence_cam-1');
    assert.match(got['tok-fr'].notification.image, /^https:\/\/home\.example\/api\/push\/snapshot\//);
    assert.equal(got['tok-fr'].data.server, 'https://home.example');
  });
});

// The shared channels, configured to the intercepted hosts.
function providersOn() {
  db.prepare(
    `UPDATE settings SET
       pushover_enabled = 1, pushover_app_token = 'app-token-1234567890', pushover_user_key = 'user-key-1234567890',
       ntfy_enabled = 1, ntfy_topic = 'a-topic', ntfy_server_url = 'https://ntfy.example',
       gotify_enabled = 1, gotify_server_url = 'https://gotify.example', gotify_app_token = 'gotify-token-12345'
     WHERE id = 'app'`
  ).run();
}
function shared() {
  const from = (host) => fetched.filter((f) => f.url.includes(host));
  return {
    pushover: from('pushover.net').map(({ options: { body } }) => ({ title: body.get('title'), message: body.get('message'), url_title: body.get('url_title') })),
    gotify: from('gotify.example').map(({ options }) => JSON.parse(options.body)),
    ntfy: from('ntfy.example').map(({ options }) => ({ title: readNtfyHeader(options.headers.Title), body: options.body })),
  };
}
// Everything that left the process, as one string per provider, to search for a planted marker.
function outgoing() {
  const push = sendEach.mock.calls.map((c) => JSON.stringify(c.arguments[0])).join('\n');
  const text = (f) => {
    const b = f.options.body;
    const body = b instanceof FormData ? JSON.stringify([...b.entries()]) : String(b ?? '');
    return `${f.url}\n${JSON.stringify(readNtfyHeaders(f.options.headers))}\n${body}`;
  };
  const by = (host) => fetched.filter((f) => f.url.includes(host)).map(text).join('\n');
  return { push, pushover: by('pushover.net'), ntfy: by('ntfy.example'), gotify: by('gotify.example') };
}

describe('★ R5 the shared channels read the household language', () => {
  test('★ R5 a French household whose every person reads English: Pushover, ntfy and Gotify get French; the app\'s push English', async () => {
    providersOn();
    setHousehold('fr');
    person('en-a', { language: 'en', role: 'admin' });
    person('en-b', { language: 'en' });
    notifyCameraOffline(CAM, 3);
    await settle();
    const s = shared();
    const title = FR('alert.camera.offline_title', { camera: CAM.name });
    const body = FR('alert.camera.offline_body', { camera: CAM.name, count: 3 });
    assert.deepEqual(s.pushover, [{ title, message: body, url_title: FR('alert.common.link_title') }]);
    assert.deepEqual(s.gotify.map(({ title: t, message }) => ({ title: t, message })), [{ title, message: body }]);
    assert.equal(s.ntfy.length, 1);
    assert.equal(s.ntfy[0].body, body);
    for (const m of messages()) assert.equal(m.notification.body, EN('alert.camera.offline_body', { camera: CAM.name, count: 3 }));
  });

  test('★ R5 an English household whose people read French: the shared channels stay English', async () => {
    providersOn();
    setHousehold('en');
    person('fr-a', { language: 'fr' });
    notifyCameraOffline(CAM, 3);
    await settle();
    assert.equal(shared().gotify[0].message, 'No video from "Nursery Cam" for 3+ minutes.');
    assert.equal(messages()[0].notification.body, FR('alert.camera.offline_body', { camera: CAM.name, count: 3 }));
  });

  test('★ R5 a detection alert in a French household of English readers: Pushover, ntfy and Gotify get the French title, text and link title', async () => {
    providersOn();
    setHousehold('fr');
    person('en-a', { language: 'en', role: 'admin' });
    const { fireDetectionAlert } = await import('../src/lib/detectionAlert.js');
    const cam = db.prepare('SELECT * FROM cameras WHERE id = ?').get(CAM.id);
    const realPath = process.env.PATH;
    process.env.PATH = ''; // no ffmpeg to find: the stream grab resolves null, the alert goes out text-only
    try {
      await fireDetectionAlert(cam, 'motion', 'test');
    } finally {
      process.env.PATH = realPath;
    }
    await settle();
    const title = FR('alert.detect.title', { camera: CAM.name, suffix: FR('alert.detect.motion_suffix') });
    const body = FR('alert.detect.motion_body');
    assert.notEqual(title, EN('alert.detect.title', { camera: CAM.name, suffix: EN('alert.detect.motion_suffix') }), 'precondition: the French differs');
    assert.notEqual(FR('alert.common.link_title'), EN('alert.common.link_title'), 'precondition: the French link title differs');
    const s = shared();
    assert.deepEqual(s.pushover, [{ title, message: body, url_title: FR('alert.common.link_title') }]);
    assert.deepEqual(s.gotify.map(({ title: t, message }) => ({ title: t, message })), [{ title, message: body }]);
    // ntfy's title header carries it whole, encoded (#1332); the text, sent as the body, keeps its accents.
    assert.deepEqual(s.ntfy, [{ title, body }]);
    assert.equal(messages()[0].notification.body, 'Motion detected', 'the English reader\'s own push stays English');
  });

  test('★ R5 "Send test" is worded in the household language, not in the language of the admin who pressed it', async () => {
    providersOn();
    setHousehold('fr');
    const sid = person('admin-en', { language: 'en', role: 'admin' });
    const token = signToken({ id: 'admin-en', username: 'user-admin-en', role: 'admin', sid });
    const servers = [
      await mountRouter('/api/pushover', pushoverRouter),
      await mountRouter('/api/ntfy', ntfyRouter),
      await mountRouter('/api/gotify', gotifyRouter),
    ];
    try {
      for (const [server, name] of [[servers[0], 'pushover'], [servers[1], 'ntfy'], [servers[2], 'gotify']]) {
        const res = await call(`${server.url}/api/${name}/test`, { method: 'POST', token });
        assert.equal(res.status, 200, `${name}: ${JSON.stringify(res.body)}`);
      }
    } finally {
      for (const s of servers) await s.close();
    }
    const s = shared();
    assert.equal(s.pushover[0].message, FR('alert.test.pushover'));
    assert.equal(s.ntfy[0].body, FR('alert.test.ntfy'));
    assert.equal(s.gotify[0].message, FR('alert.test.gotify'));
    assert.notEqual(FR('alert.test.gotify'), EN('alert.test.gotify'), 'precondition: the French differs');
  });
});

describe('★ R6 nothing private leaves in any language', () => {
  const SECRET_FIRST = 'Zephyrine';
  const SECRET_LAST = 'Quillfeather';
  const report = { name: `${SECRET_FIRST} ${SECRET_LAST}`, childId: 'kid-hidden', nightDate: '2026-07-01',
    summary: { status: 'ok', asleep_minutes: 492, wake_count: 2, wake_at: '2026-07-01 06:47:00' } };

  for (const householdCode of ['fr', 'en']) {
    test(`★ R6 a hidden name is in no payload, for French and English readers, household ${householdCode}; each says its own "a child"`, async () => {
      providersOn();
      setHousehold(householdCode);
      person('fr', { language: 'fr' });
      person('en', { language: 'en' });
      db.prepare('INSERT INTO children (id, name, sleep_report_show_name) VALUES (?, ?, 0)').run(report.childId, report.name);
      for (const send of [notifySleepReports, notifySleepReportUpdates]) {
        sendEach.mock.resetCalls();
        fetched = [];
        send([report]);
        await settle();
        const o = outgoing();
        assert.ok(o.push && o.pushover && o.ntfy && o.gotify, 'every provider must have been sent something');
        for (const [provider, text] of Object.entries(o)) {
          assert.ok(!text.toLowerCase().includes(SECRET_FIRST.toLowerCase()), `${provider} carries the first name`);
          assert.ok(!text.toLowerCase().includes(SECRET_LAST.toLowerCase()), `${provider} carries the last name`);
          assert.ok(!text.includes('Symbol('), `${provider} carries the marker itself`);
        }
        // The whole text, in each language: the hidden-name words, and the duration in the reader's own form (French
        // "8 h 12", English "8h12"), so a line worded in one language with another's pieces is caught.
        const titleKey = send === notifySleepReports ? 'alert.sleep.title_single' : 'alert.sleep.updated_title_single';
        const expected = (t) => ({
          title: t(titleKey, { name: t('alert.sleep.hidden_name_title') }),
          body: t('alert.sleep.line_ok', {
            name: t('alert.sleep.hidden_name'), duration: t('alert.sleep.hours_minutes', { hours: 8, minutes: '12' }), count: 2, time: '06:47',
          }),
        });
        assert.notEqual(expected(FR).body, expected(EN).body, 'precondition: the French differs');
        const got = byToken();
        const words = (m) => ({ title: m.notification.title, body: m.notification.body });
        assert.deepEqual(words(got['tok-fr']), expected(FR));
        assert.deepEqual(words(got['tok-en']), {
          title: send === notifySleepReports ? 'Sleep report — a child' : 'Sleep report updated — a child',
          body: 'A child: asleep 8h12, 2 wakes, up 06:47',
        });
        const t = householdCode === 'fr' ? FR : EN;
        assert.equal(shared().gotify[0].message, expected(t).body, 'the shared channels say the household\'s "a child"');
      }
    });
  }

  test('★ R6 the long-silence notice names no account, for French and English readers and on the shared channels', async () => {
    providersOn();
    setHousehold('fr');
    const MARK = 'ZZ-ACCOUNT-MARKER';
    person('admin-fr', { language: 'fr', role: 'admin' });
    person('admin-en', { language: 'en', role: 'admin' });
    makeUser(db, { id: `${MARK}-uid`, username: `${MARK}-login`, role: 'caregiver' });
    notifyLongSilence(CAM, 125, `${MARK}-uid`);
    await settle();
    const o = outgoing();
    assert.ok(o.push && o.pushover && o.ntfy && o.gotify, 'every provider must have been sent the notice');
    for (const [provider, text] of Object.entries(o)) assert.ok(!text.includes(MARK), `${provider} carries the account`);
    const got = byToken();
    assert.equal(got['tok-admin-fr'].notification.title, FR('alert.camera.silence_title', { camera: CAM.name }));
    assert.equal(got['tok-admin-en'].notification.title, 'Alerts silenced on Nursery Cam');
  });
});
