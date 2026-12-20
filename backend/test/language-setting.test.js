// The two language settings (issue #1282, translations phase 0): a person's own (users.language, PUT /api/auth/me) and
// the household's (settings.language, PUT /api/settings), what every answer carries, and the migration that adds them.
//
// THE CLAIMS this file holds, each by a test that fails without the code it names (mutants: scripts/mutants.json, labels
// "#1282 ..."; the pure rule itself is in language-registry.test.js):
//   * PUT /me stores the REGISTRY's code for anything knownLanguage accepts ('EN-gb' stores 'en'), clears on null or '',
//     LEAVES the value when the key is absent (an older client that sends only its names), and refuses anything else
//     (an unknown code, a non-string, a malformed tag) with a 400 that writes NOTHING, names included;
//   * it touches no other column of the caller's row and no column of anyone else's (whole rows compared, the column
//     list read from PRAGMA table_info, every column planted first so "unchanged" cannot be NULL == NULL);
//   * every user object carries `language` (/me, /login, the invite redeem), and a value that is not a registry code,
//     planted straight into the column, is answered as null, never as itself and never as an error;
//   * GET /api/settings carries `language` to anyone (the signed-out screens need it), an unlisted stored value is
//     answered as 'en', PUT /settings (admin only) validates and stores the canonical code, and leaves the stored value
//     alone when the key is absent;
//   * an older database gains users.language (nullable, no default) and settings.language (NOT NULL DEFAULT 'en') with
//     every existing row otherwise unchanged, and a further boot changes nothing.
//
// 'pl' is not in the registry (English and French are), so a "non-listed stored value" is written straight into the column ('pl'):
// that is exactly the case the omission rule must preserve, and the read-side check must answer as unlisted.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  useTempDataDir, cleanupTempDataDirs, makeUser, makeSession, mountRouter, mountRouterTrustingProxy, signToken, call,
} from './helpers/harness.js';

useTempDataDir();

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { default: db } = await import('../src/db.js');
const { default: authRouter, resetPasswordThrottles, resetInviteAttemptLimits } = await import('../src/routes/auth.js');
const { default: settingsRouter } = await import('../src/routes/settings.js');

const PASSWORD = 'language-test-pw-1';
const NOT_AVAILABLE = { error: 'That language is not available' };
// PUT /api/settings is converted (4d) and carries a code; /me (routes/auth.js) stays code-less until 4e.
const NOT_AVAILABLE_SETTINGS = { error: 'That language is not available', code: 'settings.language_unavailable' };
// A value that is NOT a registry code, shaped like the leak markers elsewhere so a test can also say it never came back.
const PLANTED = 'qqqqLEAK-language';

let authServer;
let settingsServer;
before(async () => {
  authServer = await mountRouterTrustingProxy('/api/auth', authRouter);
  settingsServer = await mountRouter('/api/settings', settingsRouter);
});
after(async () => {
  await authServer?.close();
  await settingsServer?.close();
  db.close();
  cleanupTempDataDirs();
});

const userRow = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
const settingsRow = () => db.prepare("SELECT * FROM settings WHERE id = 'app'").get();
const tokenFor = (id) => {
  const u = userRow(id);
  return signToken({ id, username: u.username, role: u.role, sid: makeSession(db, id) });
};
let ipSeq = 0;
const nextIp = () => { ipSeq += 1; return `10.82.${(ipSeq >> 8) & 255}.${ipSeq & 255}`; };
const auth = (method, p, { body, token, headers } = {}) =>
  call(`${authServer.url}/api/auth${p}`, { method, body, token, headers: { 'x-forwarded-for': nextIp(), ...headers } });
const settings = (method, { body, token } = {}) => call(`${settingsServer.url}/api/settings`, { method, body, token });
const putMe = (body, token = carerToken) => auth('PUT', '/me', { token, body });
const setUserLanguage = (id, value) => db.prepare('UPDATE users SET language = ? WHERE id = ?').run(value, id);
const setHouseholdLanguage = (value) => db.prepare("UPDATE settings SET language = ? WHERE id = 'app'").run(value);

// Every column of `users`, from the schema (so a column added later is planted too), given a recognisable non-NULL
// value. The few that decide whether the account can be signed in with at all keep values that let it.
function plantUser(id) {
  const keep = new Set(['id', 'username', 'role', 'password_hash', 'password_set', 'disabled', 'created_at', 'language']);
  for (const { name, type } of db.prepare('PRAGMA table_info(users)').all()) {
    if (keep.has(name)) continue;
    const value = /INT/i.test(type) ? 4000 + name.length : `marker-${id}-${name}`;
    db.prepare(`UPDATE users SET ${name} = ? WHERE id = ?`).run(value, id);
  }
}
// The whole row minus `language`, every column named by the schema.
function rowWithoutLanguage(id) {
  const row = userRow(id);
  const names = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name).filter((n) => n !== 'language');
  assert.ok(names.includes('mfa_secret') && names.includes('photo') && names.includes('first_name'), `schema read found too little: ${names}`);
  return Object.fromEntries(names.map((n) => [n, row[n]]));
}

let adminToken;
let carerToken;
beforeEach(() => {
  db.prepare('DELETE FROM sessions').run();
  db.prepare('DELETE FROM users').run();
  makeUser(db, { id: 'u-admin', username: 'admin', role: 'admin', password: PASSWORD });
  makeUser(db, { id: 'u-carer', username: 'carer', role: 'caregiver', password: PASSWORD });
  adminToken = tokenFor('u-admin');
  carerToken = tokenFor('u-carer');
  resetPasswordThrottles('u-carer', 'carer');
  resetPasswordThrottles('u-admin', 'admin');
  resetInviteAttemptLimits();
  // mqtt_enabled off so a successful PUT /settings never dials a broker (settings-exposure.test.js explains).
  db.prepare("UPDATE settings SET mqtt_enabled = 0, language = 'en' WHERE id = 'app'").run();
});

// ---------------------------------------------------------------------------------------------------------------------

describe('#1282 PUT /api/auth/me: the language', () => {
  test('★ #1282 /me stores the registry code: en, and EN-gb as en; the answer carries it', async () => {
    for (const sent of ['en', 'EN-gb', ' en ']) {
      setUserLanguage('u-carer', null);
      const res = await putMe({ language: sent });
      assert.equal(res.status, 200, `${JSON.stringify(sent)}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.language, 'en');
      assert.equal(userRow('u-carer').language, 'en', `${JSON.stringify(sent)} was not stored as the registry's code`);
    }
  });

  test('★ #1282 /me clears the language with null and with \'\'', async () => {
    for (const sent of [null, '']) {
      setUserLanguage('u-carer', 'en');
      const res = await putMe({ language: sent });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.language, null);
      assert.equal(userRow('u-carer').language, null, `${JSON.stringify(sent)} did not clear the language`);
    }
  });

  test('★ #1282 /me omitted: an older client sending only its names keeps the stored language, listed or not', async () => {
    setUserLanguage('u-carer', 'en');
    assert.equal((await putMe({ first_name: 'Robin' })).status, 200);
    assert.equal(userRow('u-carer').language, 'en', 'a PUT without `language` reset it');
    // A value this build does not list (written by a newer build, or a hand edit) is left alone too, and answered null.
    setUserLanguage('u-carer', 'pl');
    const res = await putMe({ first_name: 'Sam' });
    assert.equal(res.status, 200);
    assert.equal(userRow('u-carer').language, 'pl', 'a PUT without `language` overwrote a stored value');
    assert.equal(userRow('u-carer').first_name, 'Sam');
    assert.equal(res.body.language, null, 'an unlisted stored value was answered as itself');
  });

  test('★ #1282 /me refuses an unknown code, a malformed tag and any non-string, and writes nothing (names included)', async () => {
    const refused = ['pl', 'xx', 'en_GB', '__proto__', 'constructor', '../x', 'en/../../etc', 'a'.repeat(10_000),
      ['en'], { code: 'en' }, 1, true, 0];
    for (const sent of refused) {
      setUserLanguage('u-carer', 'en');
      db.prepare("UPDATE users SET first_name = 'Before' WHERE id = 'u-carer'").run();
      const res = await putMe({ first_name: 'After', language: sent });
      const shown = JSON.stringify(sent).slice(0, 40);
      assert.equal(res.status, 400, `${shown} was accepted: ${JSON.stringify(res.body)}`);
      assert.deepEqual(res.body, NOT_AVAILABLE, shown);
      assert.equal(userRow('u-carer').language, 'en', `${shown} changed the stored language`);
      assert.equal(userRow('u-carer').first_name, 'Before', `${shown}: the refused request still wrote the name`);
    }
  });

  test('★ #1282 /me changes only the caller\'s language: every other column of the row, and anyone else\'s row, unchanged', async () => {
    plantUser('u-carer');
    plantUser('u-admin');
    setUserLanguage('u-admin', 'en');
    const mineBefore = rowWithoutLanguage('u-carer');
    const theirsBefore = userRow('u-admin');
    for (const sent of ['en', null, 'en-GB', '']) {
      const res = await putMe({ language: sent });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(rowWithoutLanguage('u-carer'), mineBefore, `${JSON.stringify(sent)}: another column of the caller's row changed`);
      assert.deepEqual(userRow('u-admin'), theirsBefore, `${JSON.stringify(sent)}: another account's row changed`);
    }
    assert.equal(userRow('u-carer').language, null, 'the last request (\'\') should have cleared it');
  });

  test('#1282 /me without a session is a 401 and writes nothing', async () => {
    setUserLanguage('u-carer', null);
    const res = await auth('PUT', '/me', { body: { language: 'en' } });
    assert.equal(res.status, 401);
    assert.equal(userRow('u-carer').language, null);
  });
});

describe('#1282 every user object carries the language, checked on the way out', () => {
  async function signIn(username) {
    const res = await auth('POST', '/login', { body: { username, password: PASSWORD } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.user;
  }
  async function redeemedUser(prepare) {
    const created = await auth('POST', '/users', { token: adminToken, body: { username: 'invitee', invite: true } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    prepare(created.body.id);
    const redeemed = await auth('POST', '/invite/redeem', { body: { token: created.body.invite.token, password: 'chosen-password-1' } });
    assert.equal(redeemed.status, 200, JSON.stringify(redeemed.body));
    return redeemed.body.user;
  }

  test('★ #1282 /me, /login and the invite redeem answer the stored code, and null when none is chosen', async () => {
    assert.equal((await auth('GET', '/me', { token: carerToken })).body.language, null);
    assert.equal((await signIn('carer')).language, null);
    setUserLanguage('u-carer', 'en');
    const me = await auth('GET', '/me', { token: carerToken });
    assert.equal(me.status, 200);
    assert.equal(me.body.language, 'en');
    assert.equal((await signIn('carer')).language, 'en');
    assert.equal((await redeemedUser((id) => setUserLanguage(id, 'en'))).language, 'en');
  });

  test('★ #1282 hostile: a value that is not a registry code, planted in the column, is answered as null everywhere', async () => {
    setUserLanguage('u-carer', PLANTED);
    setUserLanguage('u-admin', 'pl'); // well formed, just not listed
    const answers = {
      'GET /me': (await auth('GET', '/me', { token: carerToken })).body,
      'POST /login': await signIn('carer'),
      'GET /me (unlisted pl)': (await auth('GET', '/me', { token: adminToken })).body,
      'POST /invite/redeem': await redeemedUser((id) => setUserLanguage(id, PLANTED)),
    };
    const list = await auth('GET', '/users', { token: adminToken });
    assert.equal(list.status, 200);
    for (const u of list.body) answers[`GET /users ${u.username}`] = u;
    for (const [where, user] of Object.entries(answers)) {
      assert.ok('language' in user, `${where}: no language key`);
      assert.equal(user.language, null, `${where}: an unlisted stored value was answered as ${JSON.stringify(user.language)}`);
      assert.ok(!JSON.stringify(user).includes('LEAK-'), `${where}: the planted value came back`);
    }
  });
});

describe('#1282 the household language on /api/settings', () => {
  const ANON_KEYS = ['accent_color', 'app_name', 'font_choice', 'language', 'live_color', 'offline_color', 'temp_unit', 'timezone'];

  test('★ #1282 GET without a token carries `language` (default en) and nothing else new', async () => {
    const res = await settings('GET');
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body).sort(), ANON_KEYS);
    assert.equal(res.body.language, 'en');
  });

  test('★ #1282 hostile: an unlisted value planted in the column is answered as en, to every caller and in the PUT reply', async () => {
    for (const planted of [PLANTED, 'pl', '']) {
      setHouseholdLanguage(planted);
      for (const [who, token] of [['anonymous', undefined], ['caregiver', carerToken], ['admin', adminToken]]) {
        const res = await settings('GET', { token });
        assert.equal(res.status, 200);
        assert.equal(res.body.language, 'en', `${who}, stored ${JSON.stringify(planted)}: answered ${JSON.stringify(res.body.language)}`);
        assert.ok(!JSON.stringify(res.body).includes('LEAK-'), `${who}: the planted value came back`);
      }
    }
    setHouseholdLanguage(PLANTED);
    const put = await settings('PUT', { token: adminToken, body: { app_name: 'Nightlight' } });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.equal(put.body.language, 'en', 'the PUT reply answered the planted value');
  });

  test('★ #1282 PUT (admin) stores the registry code: en, and en-GB as en', async () => {
    for (const sent of ['en', 'en-GB', 'EN']) {
      setHouseholdLanguage('pl');
      const res = await settings('PUT', { token: adminToken, body: { language: sent } });
      assert.equal(res.status, 200, `${sent}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.language, 'en');
      assert.equal(settingsRow().language, 'en', `${sent} was not stored as the registry's code`);
    }
  });

  test('★ #1282 PUT refuses an unknown code, null, \'\', a malformed tag and any non-string, and saves nothing', async () => {
    for (const sent of ['pl', 'xx', null, '', '__proto__', '../x', 'a'.repeat(10_000), ['en'], { code: 'en' }, 1, true]) {
      setHouseholdLanguage('en');
      db.prepare("UPDATE settings SET app_name = 'Before' WHERE id = 'app'").run();
      const res = await settings('PUT', { token: adminToken, body: { app_name: 'After', language: sent } });
      const shown = JSON.stringify(sent).slice(0, 40);
      assert.equal(res.status, 400, `${shown} was accepted: ${JSON.stringify(res.body)}`);
      assert.deepEqual(res.body, NOT_AVAILABLE_SETTINGS, shown);
      assert.equal(settingsRow().language, 'en', `${shown} changed the stored language`);
      assert.equal(settingsRow().app_name, 'Before', `${shown}: the refused request still saved another setting`);
    }
  });

  test('★ #1282 PUT omitted: a save from a form or an older client that does not send `language` keeps the stored one', async () => {
    setHouseholdLanguage('pl'); // not listed: the omission must still leave it, and GET answers it as en
    const res = await settings('PUT', { token: adminToken, body: { app_name: 'Our monitor' } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(settingsRow().language, 'pl', 'a PUT without `language` reset the household language');
    assert.equal(settingsRow().app_name, 'Our monitor');
  });

  test('#1282 PUT as a caregiver is still a 403 and saves nothing', async () => {
    setHouseholdLanguage('pl');
    const res = await settings('PUT', { token: carerToken, body: { language: 'en' } });
    assert.equal(res.status, 403);
    assert.equal(settingsRow().language, 'pl');
  });
});

describe('#1282 the schema', () => {
  test('★ #1282 an older database gains both columns, existing rows otherwise unchanged, and a further boot changes nothing', () => {
    // A separate process per boot (db.js migrates at import, once per process), against one database file, as in
    // account-disable.test.js: boot 1 builds today's schema and takes both columns away again, with rows in it; boot 2 is
    // the upgrade.
    const dbJs = pathToFileURL(path.join(HERE, '..', 'src', 'db.js')).href;
    const boot = (dir, script) => execFileSync(
      process.execPath,
      ['-e', `process.env.DATA_DIR = ${JSON.stringify(dir)};\nconst { default: db } = await import(${JSON.stringify(dbJs)});\n${script}`],
      { encoding: 'utf8' }
    ).trim();
    const read = `console.log(JSON.stringify({
      users: db.prepare('PRAGMA table_info(users)').all().map((c) => ({ name: c.name, type: c.type, notnull: c.notnull, dflt: c.dflt_value })),
      settings: db.prepare('PRAGMA table_info(settings)').all().map((c) => ({ name: c.name, type: c.type, notnull: c.notnull, dflt: c.dflt_value })),
      userRows: db.prepare('SELECT * FROM users ORDER BY id').all(),
      settingsRow: db.prepare("SELECT * FROM settings WHERE id = 'app'").get(),
    }));`;
    const without = (list, name) => list.filter((c) => c.name !== name);
    const omit = (row, name) => Object.fromEntries(Object.entries(row).filter(([k]) => k !== name));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nightlight-test-language-mig-'));
    try {
      const old = JSON.parse(boot(dir, `
        db.exec('ALTER TABLE users DROP COLUMN language');
        db.exec('ALTER TABLE settings DROP COLUMN language');
        db.prepare("INSERT INTO users (id, username, password_hash, role, first_name) VALUES ('u1', 'a', 'h1', 'admin', 'One'), ('u2', 'b', 'h2', 'caregiver', 'Two')").run();
        db.prepare("UPDATE settings SET app_name = 'Old household', temp_unit = 'F', timezone = 'Pacific/Auckland' WHERE id = 'app'").run();
        ${read}`));
      assert.ok(!old.users.some((c) => c.name === 'language'), 'the fixture is not an older database (users)');
      assert.ok(!old.settings.some((c) => c.name === 'language'), 'the fixture is not an older database (settings)');

      const upgraded = JSON.parse(boot(dir, read));
      assert.deepEqual(upgraded.users.find((c) => c.name === 'language'), { name: 'language', type: 'TEXT', notnull: 0, dflt: null });
      assert.deepEqual(upgraded.settings.find((c) => c.name === 'language'), { name: 'language', type: 'TEXT', notnull: 1, dflt: "'en'" });
      assert.deepEqual(without(upgraded.users, 'language'), old.users, 'the upgrade changed another users column');
      assert.deepEqual(without(upgraded.settings, 'language'), old.settings, 'the upgrade changed another settings column');
      // Existing accounts have chosen nothing (NULL, not 'en'), and the household reads 'en': today's behaviour.
      assert.deepEqual(upgraded.userRows.map((r) => r.language), [null, null], 'an existing account was given a language');
      assert.deepEqual(upgraded.userRows.map((r) => omit(r, 'language')), old.userRows, 'the upgrade changed an existing account');
      assert.equal(upgraded.settingsRow.language, 'en');
      assert.deepEqual(omit(upgraded.settingsRow, 'language'), old.settingsRow, 'the upgrade changed another setting');

      boot(dir, "db.prepare(\"UPDATE users SET language = 'en' WHERE id = 'u2'\").run(); db.prepare(\"UPDATE settings SET language = 'pl' WHERE id = 'app'\").run();");
      const again = JSON.parse(boot(dir, read));
      assert.deepEqual([again.users, again.settings], [upgraded.users, upgraded.settings], 'a further boot changed the schema');
      assert.deepEqual(again.userRows.map((r) => r.language), [null, 'en'], 're-running the migration reset a chosen language');
      assert.equal(again.settingsRow.language, 'pl', 're-running the migration reset the household language');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
