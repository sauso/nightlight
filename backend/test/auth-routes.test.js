// routes/auth.js — login, MFA, session issuance, password change. Issue #263.
//
// THE DEFECT THIS FILE EXISTS FOR. An adversarial audit mutation-tested the backend at ~99% line
// coverage on core logic and found **8 auth mutants surviving**, because this file — login, the second
// factor, and every session the app ever issues — had NO TEST FILE AT ALL. Two of the survivors:
//
//   * login skipping the bcrypt check entirely, issuing a valid 30-day token for ANY password
//   * MFA accepting any code, removing the second factor
//
// Both passed a green 389-test suite. Coverage measures execution; mutation testing measures
// discrimination, and nothing here was being discriminated because nothing here was being executed.
//
// ⚠️ WRITTEN MUTATION-FIRST, NOT COVERAGE-FIRST. Every case below exists because a specific mutant
// survived without it — the mutants are listed against each describe. A test written to "cover a
// route" tends to assert the happy path, which is exactly what let `if (!bcrypt.compareSync(...))`
// survive being deleted.
//
// ⚠️ AND THE FIXTURE IS HOSTILE. The repo's recurring trap (four confirmed instances, see #263) is a
// test whose NAME states an invariant while its fixture guarantees the invariant cannot be violated.
// So: real bcrypt hashes rather than stubs, a real TOTP secret, and the no-leak scan derives its
// field list from `PRAGMA table_info` rather than a list anyone typed.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { useTempDataDir, cleanupTempDataDirs, mountRouter, mountRouterTrustingProxy, call, makeSession, signToken } from './helpers/harness.js';

useTempDataDir();

const { default: db } = await import('../src/db.js');
const { default: authRouter } = await import('../src/routes/auth.js');
const { passwordWorkerStats } = await import('../src/lib/passwordHash.js');
const { generateSecret, keyUri, generateBackupCodes } = await import('../src/lib/mfa.js');
// The app verifies with otplib v13's verifySync; generate with the SAME library so the fixture cannot
// drift from the implementation it is testing.
const { generateSync } = await import('otplib');
const totp = (secret) => generateSync({ secret });

let server;
const PASSWORD = 'correct-horse-battery';
// A marker planted in every free-text column that could carry a secret out. If any of these strings
// appears in a response, something is leaking that column verbatim.
const MARKER = 'leak-marker-4f2a';

before(async () => { server = await mountRouter('/api/auth', authRouter); });
after(async () => { await server?.close(); db.close(); cleanupTempDataDirs(); });

let mfaSecret;

beforeEach(() => {
  // push_tokens has no FK to either table (deliberate — see GHSA-q98f), so it needs its own explicit
  // reset: without this, a row one test inserts and never deletes (e.g. the GHSA-q98f block's
  // "unrelated user's token survives" case) leaks into every test that runs after it in this file,
  // which would make any later exhaustive `SELECT * FROM push_tokens` assertion order-dependent.
  db.prepare('DELETE FROM push_tokens').run();
  db.prepare('DELETE FROM sessions').run();
  db.prepare('DELETE FROM users').run();
  mfaSecret = generateSecret();
  // Real hashes. A stubbed compare would let the "skip the bcrypt check" mutant live.
  db.prepare(
    `INSERT INTO users (id, username, password_hash, role, first_name, last_name, mfa_enabled, mfa_secret)
     VALUES (?, ?, ?, ?, ?, ?, 0, NULL)`
    // ⚠️ The marker goes in SECRET columns only, never in first_name/last_name. An earlier draft
    // planted it there too and the leak test failed — correctly: those are the user's name and are
    // meant to come back. A marker in a field that is supposed to be returned tests nothing except
    // whether the author knew which fields were secret.
  ).run('u-admin', 'alice', bcrypt.hashSync(PASSWORD, 4), 'admin', 'Alice', 'Anderson');
  db.prepare(
    `INSERT INTO users (id, username, password_hash, role, first_name, last_name, mfa_enabled, mfa_secret)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
  ).run('u-mfa', 'bob', bcrypt.hashSync(PASSWORD, 4), 'caregiver', null, null, mfaSecret);
});

const post = (path, body, token) =>
  call(`${server.url}/api/auth${path}`, { method: 'POST', body, token });
const put = (path, body, token) =>
  call(`${server.url}/api/auth${path}`, { method: 'PUT', body, token });

const sessionsFor = (id) => db.prepare('SELECT * FROM sessions WHERE user_id = ?').all(id);

describe('POST /login — the password is actually checked', () => {
  // MUTANTS THIS KILLS: deleting the `!bcrypt.compareSync(...)` test; inverting it; returning a token
  // before the check; dropping `|| !user` so an unknown username with any password succeeds.

  test('★ a WRONG password is refused, and no session is created', async () => {
    const res = await post('/login', { username: 'alice', password: 'not-the-password' });
    assert.equal(res.status, 401, 'a wrong password was accepted — the bcrypt check is not running');
    assert.equal(res.body.token, undefined, 'a token was issued for a wrong password');
    assert.equal(sessionsFor('u-admin').length, 0, 'a session row was created for a failed login');
  });

  test('the RIGHT password is accepted — the control', async () => {
    // Without this, the case above passes for an implementation that refuses everything.
    const res = await post('/login', { username: 'alice', password: PASSWORD });
    assert.equal(res.status, 200, `a correct password was refused: ${JSON.stringify(res.body)}`);
    assert.ok(res.body.token, 'no token issued for a correct password');
    assert.equal(sessionsFor('u-admin').length, 1, 'a successful login created no session');
  });

  test('an unknown username is refused even with a password that matches someone else', async () => {
    const res = await post('/login', { username: 'nobody-here', password: PASSWORD });
    assert.equal(res.status, 401);
    assert.equal(res.body.token, undefined);
  });

  test('★ an unknown username is refused even against the TIMING-EQUALISER password', async () => {
    // ⚠️ THE DISCRIMINATING INPUT, and the case above does not supply it. To equalise response timing
    // between "no such user" and "wrong password", the route compares against a DUMMY_HASH when the
    // username is unknown — and the string that hash is made from is a literal in the source. So the
    // `|| !user` half of the guard is the only thing standing between that public constant and a
    // successful login. Dropping it survived every other test here; only this input kills it.
    const res = await post('/login', { username: 'nobody-here', password: 'timing-equalizer' });
    assert.equal(res.status, 401, 'the dummy-hash password logged in as a user that does not exist');
    assert.equal(res.body.token, undefined);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM sessions').get().c, 0, 'a session was created for a non-existent user');
  });

  test('a non-string username cannot bypass the lookup', async () => {
    // The route guards with `typeof username === 'string'`; without it a crafted object could reach
    // the query. Objects, arrays and null must all be refused rather than throwing a 500.
    for (const username of [{ toString: () => 'alice' }, ['alice'], null, 42, undefined]) {
      const res = await post('/login', { username, password: PASSWORD });
      assert.equal(res.status, 401, `${JSON.stringify(username)} was not refused with 401`);
    }
  });

  test('the issued token names a REAL session row, and identifies the user', async () => {
    const res = await post('/login', { username: 'alice', password: PASSWORD });
    const payload = jwt.decode(res.body.token);
    assert.equal(payload.id, 'u-admin');
    assert.ok(payload.sid, 'the token carries no session id — "sign out this device" could not work');
    const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(payload.sid);
    assert.ok(row, 'the token names a session that does not exist');
    assert.equal(row.user_id, 'u-admin');
    // Not a media capability: a login token must be usable on the API.
    assert.notEqual(payload.purpose, 'media');
  });
});

describe('POST /login — an MFA account does NOT get a session from the password alone', () => {
  // MUTANT THIS KILLS: dropping the `if (user.mfa_enabled)` branch, so the first factor alone issues
  // a full session and the second factor is silently skipped for everyone who enabled it.

  test('★ it returns mfaRequired and NO session token', async () => {
    const res = await post('/login', { username: 'bob', password: PASSWORD });
    assert.equal(res.status, 200);
    assert.equal(res.body.mfaRequired, true, 'an MFA account logged straight in on the password alone');
    assert.equal(res.body.token, undefined, 'a session token was issued before the second factor');
    assert.equal(sessionsFor('u-mfa').length, 0, 'a session existed before the second factor was given');
  });

  test('the interim token is scoped to MFA and cannot be used as a session', async () => {
    const { body } = await post('/login', { username: 'bob', password: PASSWORD });
    const payload = jwt.decode(body.mfaToken);
    assert.equal(payload.purpose, 'mfa', 'the interim token is not purpose-scoped');
    assert.equal(payload.sid, undefined, 'the interim token names a session — it would authenticate the API');
  });
});

describe('POST /login/mfa — the code is actually verified', () => {
  // MUTANTS THIS KILLS: accepting any code; skipping the `purpose !== 'mfa'` check; accepting a token
  // for a user who has since turned MFA off; not consuming a backup code.
  const startMfa = async () => (await post('/login', { username: 'bob', password: PASSWORD })).body.mfaToken;

  test('★ a WRONG code is refused, and no session is created', async () => {
    const mfaToken = await startMfa();
    const res = await post('/login/mfa', { mfaToken, code: '000000' });
    assert.equal(res.status, 401, 'any code was accepted — the second factor is not being checked');
    assert.equal(sessionsFor('u-mfa').length, 0);
  });

  test('the RIGHT code is accepted — the control', async () => {
    const mfaToken = await startMfa();
    const code = totp(mfaSecret);
    const res = await post('/login/mfa', { mfaToken, code });
    assert.equal(res.status, 200, `a valid TOTP code was refused: ${JSON.stringify(res.body)}`);
    assert.ok(res.body.token, 'no session token after a correct second factor');
    assert.equal(sessionsFor('u-mfa').length, 1);
  });

  test('a token that is not MFA-scoped is refused', async () => {
    // A full session token must not be exchangeable for another session at this endpoint.
    const login = await post('/login', { username: 'alice', password: PASSWORD });
    const res = await post('/login/mfa', { mfaToken: login.body.token, code: totp(mfaSecret) });
    assert.equal(res.status, 401, 'a session token was accepted as an MFA token');
  });

  test('★ …including a session token belonging to an MFA user, which is the discriminating case', async () => {
    // ⚠️ The case above passes even with the purpose check DELETED, because alice has MFA off, so the
    // route's later `!user.mfa_enabled` test refuses her anyway — it passes for the wrong reason.
    // Killing the mutant needs a session token whose owner DOES have MFA on: then the only thing
    // standing between it and a freshly minted second session is the purpose check itself.
    //
    // ⚠️ And the code must be one that has NOT been used yet (review of #720). Since #550 a code works once,
    // so re-sending the code that signed bob in is refused by the replay rule with or without the purpose
    // check, and this case passed with the check deleted. The code for the NEXT 30 s step is still inside
    // the drift allowance and newer than the one used, so only the purpose check can refuse it, and the
    // refusal must be that check's own text.
    const start = await post('/login', { username: 'bob', password: PASSWORD });
    const sessionToken = (await post('/login/mfa', { mfaToken: start.body.mfaToken, code: totp(mfaSecret) })).body.token;
    assert.ok(sessionToken, 'precondition: bob is fully logged in');
    const before = sessionsFor('u-mfa').length;

    const unusedCode = generateSync({ secret: mfaSecret, epoch: Math.floor(Date.now() / 1000) + 30 });
    const res = await post('/login/mfa', { mfaToken: sessionToken, code: unusedCode });
    assert.equal(res.status, 401, "an MFA user's own session token was exchanged for another session");
    assert.deepEqual(res.body, { error: 'Invalid verification token', code: 'auth.mfa_token_invalid' }, 'refused, but not by the purpose check');
    assert.equal(sessionsFor('u-mfa').length, before, 'a second session was minted from a session token');
  });

  test('a forged MFA token is refused', async () => {
    const forged = jwt.sign({ id: 'u-mfa', purpose: 'mfa' }, 'not-the-real-secret', { algorithm: 'HS256' });
    const res = await post('/login/mfa', { mfaToken: forged, code: totp(mfaSecret) });
    assert.equal(res.status, 401);
  });

  test('garbage in place of a token does not 500', async () => {
    for (const mfaToken of ['', 'not-a-jwt', null, 42]) {
      const res = await post('/login/mfa', { mfaToken, code: '123456' });
      assert.equal(res.status, 401, `${JSON.stringify(mfaToken)} produced ${res.status}`);
    }
  });
});

describe('PUT /me/password — the CURRENT password is required', () => {
  // MUTANTS THIS KILLS: deleting the current-password check (anyone holding a token could change the
  // password); not re-hashing; not revoking other sessions.
  const login = async () => (await post('/login', { username: 'alice', password: PASSWORD })).body.token;

  test('#1093 malformed password fields return their existing 400s without reaching the hash worker', async () => {
    const token = await login();
    // #1093, Codex plan review 2026-11-17 (#1095 review): malformed CURRENT values are not guesses.
    // An array NEW value can be long enough for the old length test yet still cannot be hashed.
    for (const current_password of [[], {}, 42, null]) {
      const before = passwordWorkerStats().submitted;
      const res = await put('/me/password', { current_password, new_password: 'a-new-long-password' }, token);
      assert.equal(res.status, 400);
      assert.deepEqual(res.body, { error: 'Current password is incorrect', code: 'auth.current_password_wrong' });
      assert.equal(passwordWorkerStats().submitted, before, 'malformed current password reached the worker');
    }
    const before = passwordWorkerStats().submitted;
    const res = await put('/me/password', { current_password: PASSWORD, new_password: Array(8).fill('a') }, token);
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: 'New password must be at least 8 characters', code: 'auth.new_password_too_short' });
    assert.equal(passwordWorkerStats().submitted, before, 'malformed new password reached the worker');
  });

  test('#1093 malformed current password spends the action limiter but no password guess', async () => {
    // #1093, Codex plan review 2026-11-17: same-source malformed calls hit the 20-request route budget.
    // Fresh source addresses then prove those calls did not consume the 30-guess account throttle.
    const proxyServer = await mountRouterTrustingProxy('/api/auth', authRouter);
    try {
      db.prepare('INSERT INTO users (id, username, password_hash, role) VALUES (?, ?, ?, ?)')
        .run('u-malformed', 'malformed', bcrypt.hashSync(PASSWORD, 4), 'caregiver');
      const sid = makeSession(db, 'u-malformed');
      const token = signToken({ id: 'u-malformed', username: 'malformed', role: 'caregiver', sid });
      const request = (current_password, source) => call(`${proxyServer.url}/api/auth/me/password`, {
        method: 'PUT', token, body: { current_password, new_password: 'a-new-long-password' },
        headers: { 'x-forwarded-for': source },
      });
      for (let i = 0; i < 20; i++) {
        const res = await request([], '198.51.100.1');
        assert.equal(res.status, 400, `malformed request ${i + 1} was refused early by the action limiter`);
      }
      assert.equal((await request([], '198.51.100.1')).status, 429, 'the action limiter did not count malformed requests');
      for (let i = 0; i < 30; i++) {
        const res = await request('wrong', `198.51.100.${i + 2}`);
        assert.equal(res.status, 400, `password guess ${i + 1} was charged for malformed input`);
      }
      assert.equal((await request('wrong', '198.51.100.40')).status, 429, 'the account guess throttle did not engage');
    } finally {
      await proxyServer.close();
    }
  });

  test('★ a wrong current password is refused, and the stored hash is unchanged', async () => {
    const token = await login();
    const before = db.prepare('SELECT password_hash FROM users WHERE id = ?').get('u-admin').password_hash;
    const res = await put('/me/password', { current_password: 'wrong', new_password: 'a-new-long-password' }, token);
    assert.equal(res.status, 400, 'the current password was not verified');
    const after = db.prepare('SELECT password_hash FROM users WHERE id = ?').get('u-admin').password_hash;
    assert.equal(after, before, 'the password was changed despite the wrong current password');
  });

  test('the right current password changes it, and the NEW one then works — the control', async () => {
    const token = await login();
    const res = await put('/me/password', { current_password: PASSWORD, new_password: 'a-new-long-password' }, token);
    assert.equal(res.status, 200, `a correct change was refused: ${JSON.stringify(res.body)}`);
    // Asserted by logging in, not by reading the hash: that proves the stored value is a usable hash
    // of the new password rather than merely different.
    const relogin = await post('/login', { username: 'alice', password: 'a-new-long-password' });
    assert.equal(relogin.status, 200, 'the new password does not work — the hash was not written correctly');
    const old = await post('/login', { username: 'alice', password: PASSWORD });
    assert.equal(old.status, 401, 'the OLD password still works after a change');
  });

  test('★ every OTHER session is revoked, and the current one survives', async () => {
    // The reason the route does this: changing a password is what someone does when a logged-in
    // device is lost. Leaving those sessions valid for the rest of their 30 days defeats the point.
    const keep = await login();
    await post('/login', { username: 'alice', password: PASSWORD }); // a second device
    assert.equal(sessionsFor('u-admin').length, 2, 'precondition: two sessions');

    await put('/me/password', { current_password: PASSWORD, new_password: 'a-new-long-password' }, keep);

    const left = sessionsFor('u-admin');
    assert.equal(left.length, 1, 'other devices were not signed out by the password change');
    assert.equal(left[0].id, jwt.decode(keep).sid, 'the wrong session survived — the current device was signed out');
  });

  test('a too-short new password is refused before anything is written', async () => {
    const token = await login();
    const res = await put('/me/password', { current_password: PASSWORD, new_password: 'short' }, token);
    assert.equal(res.status, 400);
    assert.equal((await post('/login', { username: 'alice', password: PASSWORD })).status, 200, 'the old password stopped working');
  });

  test('★ the OTHER session’s push registration is revoked too, the current one’s is not', async () => {
    const keep = await login();
    const other = await post('/login', { username: 'alice', password: PASSWORD }); // a second device
    const otherSid = jwt.decode(other.body.token).sid;
    db.prepare('INSERT INTO push_tokens (token, user_id, session_id, platform) VALUES (?,?,?,?)')
      .run('tok-keep', 'u-admin', jwt.decode(keep).sid, 'android');
    db.prepare('INSERT INTO push_tokens (token, user_id, session_id, platform) VALUES (?,?,?,?)')
      .run('tok-other', 'u-admin', otherSid, 'android');

    await put('/me/password', { current_password: PASSWORD, new_password: 'a-new-long-password' }, keep);

    assert.deepEqual(
      db.prepare('SELECT token FROM push_tokens ORDER BY token').all().map((r) => r.token),
      ['tok-keep'],
      'a password change did not revoke the signed-out device’s push registration'
    );
  });
});

// #697. frontend/src/lib/api.js treats ANY 401 as "this sign-in is over" and clears the token, so a mistyped
// confirmation password must never answer 401: the sign-in is fine, only the typed value is wrong.
// MUTANTS THIS KILLS: either route going back to 401 (status), a wrong password revoking the caller's
// session (it must stay usable), and the body drifting (same message, same single `error` field). Added
// after review of #706: a wrong password signing the user's OTHER devices out (needs two sessions: with one,
// `DELETE ... AND id != <caller>` deletes nothing), and a wrong password clearing the two-factor secret or
// backup codes while leaving `mfa_enabled` at 1 (needs every MFA column compared, not only the flag).
describe('#697 a wrong confirmation password does not look like a dead sign-in', () => {
  const sessionRow = (token) => db.prepare('SELECT * FROM sessions WHERE id = ?').get(jwt.decode(token).sid);
  // ⚠️ Every token in this block is MINTED (a session row plus the claims /login signs), never logged in, as
  // loginAs below does. The whole file shares one per-account login budget (PER_ACCOUNT_LIMIT: 20 per IP and
  // username per 15 min) and already runs at its edge: the first version of this block logged alice in three
  // more times, her 21st login further down got a 429, and "a backup code is single-use" then passed for the
  // wrong reason (the replay was refused as an expired step, not as a spent code), so a mutant that never
  // consumed backup codes survived (review of #706; measured). So: not one /login call in this block.
  const mint = (username) => {
    const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    return signToken({ id: row.id, username: row.username, role: row.role, sid: makeSession(db, row.id) });
  };
  const cases = [
    {
      name: 'PUT /me/password',
      username: 'alice',
      wrong: (t) => put('/me/password', { current_password: 'wrong', new_password: 'a-new-long-password' }, t),
      right: (t) => put('/me/password', { current_password: PASSWORD, new_password: 'a-new-long-password' }, t),
      message: 'Current password is incorrect',
      code: 'auth.current_password_wrong',
    },
    {
      name: 'POST /me/mfa/disable',
      username: 'bob',
      wrong: (t) => post('/me/mfa/disable', { password: 'wrong' }, t),
      right: (t) => post('/me/mfa/disable', { password: PASSWORD }, t),
      message: 'Password is incorrect',
      code: 'auth.password_wrong',
    },
  ];

  for (const c of cases) {
    test(`★ ${c.name}: wrong password answers a 4xx that is not 401, with the same body`, async () => {
      const res = await c.wrong(mint(c.username));
      assert.notEqual(res.status, 401, 'a 401 makes the web client clear the token and show the sign-in form');
      assert.equal(res.status, 400);
      // The same text, and since #1282 phase 4e the catalogue code beside it: additive-only response changes, and no rename.
      assert.deepEqual(res.body, { error: c.message, code: c.code });
    });

    test(`★ ${c.name}: after a wrong password the token and session are still valid`, async () => {
      const token = mint(c.username);
      const sid = jwt.decode(token).sid;
      // Stale on purpose: requireAuth's normal throttled touch (60 s) then runs on this request, and
      // nothing else may touch the row, so the only change allowed is that normal one.
      db.prepare("UPDATE sessions SET last_seen_at = datetime('now', '-10 minutes') WHERE id = ?").run(sid);
      const before = sessionRow(token);

      await c.wrong(token);

      const after = sessionRow(token);
      assert.ok(after, 'the wrong password deleted the caller’s session');
      assert.equal(after.user_id, before.user_id);
      assert.equal(after.created_at, before.created_at, 'the session was replaced rather than kept');
      assert.equal(sessionsFor(before.user_id).length, 1, 'a session appeared or disappeared');
      const me = await call(`${server.url}/api/auth/me`, { token });
      assert.equal(me.status, 200, 'the token stopped working after a wrong password');
    });

    // Why TWO sessions: the test above has only the caller's, so a wrong-password branch that ran the success
    // branch's "sign every other device out" delete early (`WHERE user_id = ? AND id != <caller>`) deleted
    // nothing it could see, and survived (review of #706). A second device's session is what that delete hits.
    test(`★ ${c.name}: a wrong password signs no OTHER device out, and the old password still works`, async () => {
      // The old password is checked with bcrypt, not a /login, for the login-budget reason at the top of the block.
      const row = db.prepare('SELECT * FROM users WHERE username = ?').get(c.username);
      const token = mint(c.username);
      const other = mint(c.username);
      const sids = [jwt.decode(token).sid, jwt.decode(other).sid];
      assert.notEqual(sids[0], sids[1], 'the fixture needs two distinct sessions for one user');

      const res = await c.wrong(token);
      assert.equal(res.status, 400);

      assert.deepEqual(sessionsFor(row.id).map((r) => r.id).sort(), [...sids].sort(), 'a wrong password signed a session out');
      const me = await call(`${server.url}/api/auth/me`, { token: other });
      assert.equal(me.status, 200, 'a wrong password on one device signed the OTHER device out');
      const hashAfter = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(row.id).password_hash;
      assert.equal(hashAfter, row.password_hash, 'a wrong password changed the stored password');
      // The same check /login makes, so this is "signing in with the old password still works".
      assert.ok(bcrypt.compareSync(PASSWORD, hashAfter), 'the old password stopped working after a wrong one');
    });

    test(`${c.name}: the right password still works — the control`, async () => {
      const res = await c.right(mint(c.username));
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(res.body, { ok: true });
    });
  }

  // Both routes, and the WHOLE users row: `SELECT *`, so a column added later is covered without anyone
  // listing it. Backup codes are planted for each user first, because the shared fixture leaves them NULL and
  // a NULL that gets cleared looks unchanged. (The first version covered only /me/mfa/disable and compared
  // only mfa_enabled and password_hash, so a branch that cleared the secret passed it; review of #706.)
  test('a wrong password writes nothing on either route', async () => {
    for (const c of cases) {
      const { id } = db.prepare('SELECT id FROM users WHERE username = ?').get(c.username);
      // `await`: generateBackupCodes is async since #548 (the hashing runs in a worker). Without it, `.hashesJson`
      // of the Promise is undefined, better-sqlite3 binds that as NULL, and this test plants nothing.
      const { hashesJson } = await generateBackupCodes(2);
      assert.equal(JSON.parse(hashesJson).length, 2, 'the fixture did not plant two backup codes');
      db.prepare('UPDATE users SET mfa_backup_codes = ? WHERE id = ?').run(hashesJson, id);
      const before = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      assert.equal(before.mfa_backup_codes, hashesJson, `${c.name}: the fixture did not plant`);

      const res = await c.wrong(mint(c.username));
      assert.equal(res.status, 400, `${c.name}: ${JSON.stringify(res.body)}`);

      assert.deepEqual(db.prepare('SELECT * FROM users WHERE id = ?').get(id), before, `${c.name}: a wrong password changed the user's row`);
    }
  });

  // The row check above shows the two-factor columns keep their bytes; this one shows the second factor still
  // WORKS afterwards, which is what a cleared secret with `mfa_enabled` left at 1 breaks: the account can no
  // longer finish its own sign-in. Real backup codes are planted for the reason given above. Two, not the
  // default count: each is a bcrypt hash and only their bytes matter.
  test('POST /me/mfa/disable: a wrong password leaves the second factor exactly as it was', async () => {
    const { hashesJson } = await generateBackupCodes(2); // async since #548: see the test above
    db.prepare('UPDATE users SET mfa_backup_codes = ? WHERE id = ?').run(hashesJson, 'u-mfa');
    const columns = () => db.prepare('SELECT mfa_enabled, mfa_secret, mfa_backup_codes FROM users WHERE id = ?').get('u-mfa');
    assert.deepEqual(columns(), { mfa_enabled: 1, mfa_secret: mfaSecret, mfa_backup_codes: hashesJson }, 'the fixture did not plant');

    const res = await cases[1].wrong(mint('bob'));
    assert.equal(res.status, 400);

    // Strict string equality on TEXT columns: the same bytes, not merely "still set".
    assert.deepEqual(columns(), { mfa_enabled: 1, mfa_secret: mfaSecret, mfa_backup_codes: hashesJson },
      'a wrong password changed the two-factor columns');
    // And the second step still completes with the planted secret. The first step (/login) is skipped: it
    // reads only password_hash and mfa_enabled, both asserted unchanged by the row check above, and it would
    // spend the login budget. The MFA token is the one /login would hand out (same claims, 5 min).
    const mfaStep = signToken({ id: 'u-mfa', purpose: 'mfa' }, { expiresIn: '5m' });
    const second = await post('/login/mfa', { mfaToken: mfaStep, code: totp(mfaSecret) });
    assert.equal(second.status, 200, `the authenticator code stopped working: ${JSON.stringify(second.body)}`);
    assert.ok(second.body.token);
  });
});

describe('POST /me/mfa/disable — the password is required', () => {
  // MUTANT THIS KILLS: dropping the password check, so anyone holding a token can strip the second
  // factor off the account it belongs to.
  test('#hygiene text credentials: array-wrapped real password is refused and leaves MFA on', async () => {
    const token = signToken({ id: 'u-mfa', username: 'bob', role: 'caregiver', sid: makeSession(db, 'u-mfa') });
    const wrong = await post('/me/mfa/disable', { password: 'wrong' }, token);
    const before = db.prepare('SELECT mfa_enabled, mfa_secret, mfa_backup_codes FROM users WHERE id = ?').get('u-mfa');
    const wrapped = await post('/me/mfa/disable', { password: [PASSWORD] }, token);
    assert.equal(wrapped.status, 400);
    assert.deepEqual(wrapped.body, wrong.body);
    assert.deepEqual(wrapped.body, { error: 'Password is incorrect', code: 'auth.password_wrong' });
    assert.deepEqual(db.prepare('SELECT mfa_enabled, mfa_secret, mfa_backup_codes FROM users WHERE id = ?').get('u-mfa'), before);
    const text = await post('/me/mfa/disable', { password: PASSWORD }, token);
    assert.equal(text.status, 200, 'the string password must still disable MFA');
  });
  test('★ a wrong password leaves MFA enabled', async () => {
    const { body } = await post('/login', { username: 'bob', password: PASSWORD });
    const token = (await post('/login/mfa', { mfaToken: body.mfaToken, code: totp(mfaSecret) })).body.token;
    const res = await post('/me/mfa/disable', { password: 'wrong' }, token);
    assert.equal(res.status, 400, 'MFA was disabled without the password');
    assert.equal(db.prepare('SELECT mfa_enabled FROM users WHERE id = ?').get('u-mfa').mfa_enabled, 1);
  });

  test('the right password disables it and clears the secret — the control', async () => {
    const { body } = await post('/login', { username: 'bob', password: PASSWORD });
    const token = (await post('/login/mfa', { mfaToken: body.mfaToken, code: totp(mfaSecret) })).body.token;
    const res = await post('/me/mfa/disable', { password: PASSWORD }, token);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = db.prepare('SELECT mfa_enabled, mfa_secret, mfa_backup_codes FROM users WHERE id = ?').get('u-mfa');
    assert.equal(row.mfa_enabled, 0);
    assert.equal(row.mfa_secret, null, 'the TOTP secret was left in the row after disabling');
    assert.equal(row.mfa_backup_codes, null);
  });
});

describe('POST /setup — only before there is an account', () => {
  test('★ it is refused once any user exists', async () => {
    const res = await post('/setup', { username: 'intruder', password: 'a-long-enough-password' });
    assert.equal(res.status, 400, 'setup ran again on an installed system — anyone could mint an admin');
    assert.equal(db.prepare('SELECT COUNT(*) c FROM users WHERE username = ?').get('intruder').c, 0);
  });

  test('on an empty install it creates an ADMIN and a real session — the control', async () => {
    db.prepare('DELETE FROM users').run();
    const res = await post('/setup', { username: 'first', password: 'a-long-enough-password' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = db.prepare('SELECT * FROM users WHERE username = ?').get('first');
    assert.equal(row.role, 'admin', 'the first account is not an admin — nobody could administer the app');
    assert.notEqual(row.password_hash, 'a-long-enough-password', 'the password was stored in plain text');
    assert.ok(bcrypt.compareSync('a-long-enough-password', row.password_hash), 'the stored hash does not verify');
    assert.ok(db.prepare('SELECT * FROM sessions WHERE id = ?').get(jwt.decode(res.body.token).sid));
    // WHY #941: creating the first admin must not silently mark a fresh wizard completed.
    assert.equal(db.prepare("SELECT status FROM setup_state WHERE id = 'app'").get().status, 'not_started');
    const { default: setupRouter } = await import('../src/routes/setup.js');
    const setupServer = await mountRouter('/api/setup', setupRouter);
    try {
      const handoff = await call(`${setupServer.url}/api/setup`, { token: res.body.token });
      assert.equal(handoff.status, 200);
      assert.equal(handoff.body.status, 'not_started');
    } finally { await setupServer.close(); }
  });

  test('a short password is refused', async () => {
    db.prepare('DELETE FROM users').run();
    const res = await post('/setup', { username: 'first', password: 'short' });
    assert.equal(res.status, 400);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM users').get().c, 0);
  });

  test('#hygiene password text /setup: malformed values get the short-password 400 and leave setup open', async () => {
    db.prepare('DELETE FROM users').run();
    const error = { error: 'Username and an 8+ character password are required', code: 'auth.username_password_required' };
    for (const password of [Array(8).fill('x'), 12345678, { value: 'long-enough' }]) {
      const before = passwordWorkerStats().submitted;
      const res = await post('/setup', { username: 'first', password });
      assert.equal(res.status, 400, `${JSON.stringify(password)} returned ${res.status}`);
      assert.deepEqual(res.body, error);
      assert.equal(passwordWorkerStats().submitted, before, 'malformed password reached the hash worker');
      assert.equal(db.prepare('SELECT COUNT(*) c FROM users').get().c, 0);
      assert.equal(db.prepare('SELECT COUNT(*) c FROM sessions').get().c, 0);
    }
    const valid = await post('/setup', { username: 'first', password: 'a-long-enough-password' });
    assert.equal(valid.status, 200, JSON.stringify(valid.body));
    assert.ok(bcrypt.compareSync('a-long-enough-password', db.prepare('SELECT password_hash FROM users WHERE username = ?').get('first').password_hash));
  });

  // #1224: the same hygiene for the account's TEXT fields. Each of these used to throw on `.trim()` or in the database
  // driver and answer 500 (Cloudflare strips a 5xx body, so the person saw no reason), after the password was hashed.
  test('#1224 /setup: a non-text username or name gets a readable 400 before the hash, and leaves setup open', async () => {
    db.prepare('DELETE FROM users').run();
    // Few requests on purpose: /setup has its own 20-per-window limiter (setupLimiter) that the tests before this one
    // already draw on, and a 429 here would hide the answer under test. 0 is falsy but still not text (`0?.trim()`
    // throws), so it is tried once, on a name; the other two routes below try every value.
    const cases = [
      ...['username', 'first_name', 'last_name'].flatMap((field) => [42, { a: 1 }].map((value) => [field, value])),
      ['first_name', 0],
    ];
    for (const [field, value] of cases) {
      const before = passwordWorkerStats().submitted;
      const res = await post('/setup', { username: 'first', password: 'a-long-enough-password', [field]: value });
      const label = `${field}=${JSON.stringify(value)}`;
      assert.equal(res.status, 400, `${label} returned ${res.status}: ${JSON.stringify(res.body)}`);
      assert.deepEqual(res.body, { error: `${field} must be text.`, code: 'auth.field_not_text', params: { field } }, label);
      assert.equal(passwordWorkerStats().submitted, before, `${label} reached the hash worker`);
      assert.equal(db.prepare('SELECT COUNT(*) c FROM users').get().c, 0, `${label} created an account`);
    }
    // Absent and null names are fine (they are optional), and text still works.
    const ok = await post('/setup', { username: 'first', password: 'a-long-enough-password', first_name: null, last_name: ' Ada ' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(db.prepare('SELECT last_name FROM users WHERE username = ?').get('first').last_name, 'Ada');
  });
});

describe('★★ no response ever carries a secret column', () => {
  // ⚠️ THE FIELD LIST COMES FROM THE SCHEMA, NOT FROM A LIST I TYPED. This repo's standing rule: a
  // hand-written list cannot catch a column added later, and asserting that it can is itself an
  // unverified claim. The same PRAGMA tripwire caught a real unclassified column in
  // cameras-assign-exposure.test.js on its first run.
  const SECRET_COLUMNS = ['password_hash', 'mfa_secret', 'mfa_backup_codes'];
  // Columns the tripwire matches that are classified as NOT secret, each with why. A stale entry fails below.
  //   password_set (#1094): a 0/1 flag, "has this account chosen a password", answered on purpose in the Users list.
  const NOT_SECRET = ['password_set'];

  test('the schema has no secret-looking column this test does not know about', () => {
    const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
    for (const c of NOT_SECRET) assert.ok(cols.includes(c), `${c} is classified as not secret but no longer exists`);
    const suspicious = cols.filter((c) => /pass|secret|token|hash|code|key/i.test(c) && !NOT_SECRET.includes(c));
    assert.deepEqual(
      suspicious.sort(),
      [...SECRET_COLUMNS].sort(),
      'a secret-looking column was added to `users` and is not covered below — classify it, then extend SECRET_COLUMNS'
    );
  });

  test('★ login, /setup and /me never return one', async () => {
    // Planted values in EVERY secret column, so a leak is unmistakable rather than a judgement call.
    // alice's mfa_secret can hold the marker because she has MFA off — no test verifies a code
    // against it, so it is free to be a tripwire rather than a working secret.
    db.prepare('UPDATE users SET mfa_secret = ?, mfa_backup_codes = ? WHERE id = ?').run(MARKER, MARKER, 'u-admin');
    db.prepare('UPDATE users SET mfa_backup_codes = ? WHERE id = ?').run(MARKER, 'u-mfa');
    const login = await post('/login', { username: 'alice', password: PASSWORD });
    const me = await call(`${server.url}/api/auth/me`, { token: login.body.token });
    const mfaStart = await post('/login', { username: 'bob', password: PASSWORD });

    for (const [name, res] of [['login', login], ['/me', me], ['mfa-start', mfaStart]]) {
      const json = JSON.stringify(res.body);
      for (const col of SECRET_COLUMNS) {
        assert.ok(!json.includes(col), `${name} response names the ${col} column: ${json}`);
      }
      assert.ok(!json.includes(MARKER), `${name} leaked a planted secret value: ${json}`);
      // The hash itself, by shape — bcrypt hashes start $2a$/$2b$.
      assert.doesNotMatch(json, /\$2[aby]\$/, `${name} returned a bcrypt hash`);
    }
  });
});

// -------------------------------------------------------------------------------------------
// The rest of the surface: sessions, user management, media tokens, MFA enrolment. Added so
// routes/auth.js can go into the `test:core` coverage include list — issue #263's root cause 1 is that
// whole modules were absent from that list, "so their absence is invisible in the coverage number."
const makeCaregiver = () =>
  db.prepare('INSERT INTO users (id, username, password_hash, role) VALUES (?,?,?,?)')
    .run('u-care', 'carol', bcrypt.hashSync(PASSWORD, 4), 'caregiver');

// ⚠️ MINTS A SESSION DIRECTLY rather than calling /login. These cases are not testing login, and
// logging in repeatedly exhausts the per-account rate limiter added for #248 — every case after the
// twentieth got a 401 that had nothing to do with what it was asserting. Using the same signToken
// the middleware verifies keeps them honest without paying that budget.
const loginAs = async (u) => {
  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(u);
  const sid = makeSession(db, row.id);
  return signToken({ id: row.id, username: row.username, role: row.role, sid });
};

describe('sessions — you see and revoke your own; an admin sees everyone', () => {
  test('#1093 own and admin session lists carry the owner user_id on every row', async () => {
    // #1093, Codex plan review 2026-11-17: one account can have multiple sessions; assert per row.
    makeCaregiver();
    const adminToken = await loginAs('alice');
    await loginAs('alice');
    const caregiverToken = await loginAs('carol');
    const own = await call(`${server.url}/api/auth/sessions`, { token: adminToken });
    assert.equal(own.status, 200);
    assert.equal(own.body.length, 2);
    assert.ok(own.body.every((s) => s.user_id === 'u-admin'));
    const all = await call(`${server.url}/api/auth/sessions/all`, { token: adminToken });
    assert.equal(all.status, 200);
    assert.equal(all.body.length, 3);
    const ownerBySession = new Map([
      ...sessionsFor('u-admin').map((s) => [s.id, 'u-admin']),
      ...sessionsFor('u-care').map((s) => [s.id, 'u-care']),
    ]);
    assert.ok(all.body.every((s) => s.user_id === ownerBySession.get(s.id)));
    assert.ok(all.body.some((s) => s.id === jwt.decode(caregiverToken).sid && s.user_id === 'u-care'));
  });

  test('GET /sessions returns only your own, and marks the current one', async () => {
    const token = await loginAs('alice');
    await post('/login', { username: 'alice', password: PASSWORD }); // a second device
    const res = await call(`${server.url}/api/auth/sessions`, { token });
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 2);
    // #1093, Codex plan review 2026-11-17: the response is one row per session, including two for this owner.
    assert.ok(res.body.every((s) => s.user_id === 'u-admin'));
    assert.equal(res.body.filter((s) => s.is_current).length, 1, 'exactly one session must be marked current');
    assert.equal(res.body.find((s) => s.is_current).id, jwt.decode(token).sid);
  });

  test('★ a caregiver cannot list every account’s sessions', async () => {
    makeCaregiver();
    const res = await call(`${server.url}/api/auth/sessions/all`, { token: await loginAs('carol') });
    assert.equal(res.status, 403, 'a caregiver read every account’s sessions');
  });

  test('an admin can, and it names the account each belongs to', async () => {
    makeCaregiver();
    await loginAs('carol');
    await loginAs('alice'); // two rows for the same owner
    const res = await call(`${server.url}/api/auth/sessions/all`, { token: await loginAs('alice') });
    assert.equal(res.status, 200);
    assert.ok(res.body.some((s) => s.username === 'alice'));
    // #1093, Codex plan review 2026-11-17: check every row, including the duplicate owner's sessions.
    assert.equal(res.body.length, 3);
    assert.equal(res.body.filter((s) => s.user_id === 'u-admin').length, 2);
    assert.ok(res.body.every((s) => s.user_id === (s.username === 'alice' ? 'u-admin' : 'u-care')));
  });

  test('★ a caregiver cannot revoke somebody else’s session', async () => {
    makeCaregiver();
    const victim = await loginAs('alice');
    const attacker = await loginAs('carol');
    const sid = jwt.decode(victim).sid;
    const res = await call(`${server.url}/api/auth/sessions/${sid}`, { method: 'DELETE', token: attacker });
    assert.equal(res.status, 403, 'a caregiver signed another user out');
    assert.ok(db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(sid), 'the session was deleted anyway');
  });

  test('but can revoke their OWN — the control', async () => {
    makeCaregiver();
    const token = await loginAs('carol');
    const sid = jwt.decode(token).sid;
    assert.equal((await call(`${server.url}/api/auth/sessions/${sid}`, { method: 'DELETE', token })).status, 204);
    assert.equal(db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(sid), undefined);
  });

  test('logout ends the current session immediately', async () => {
    const token = await loginAs('alice');
    assert.equal((await post('/logout', {}, token)).status, 204);
    assert.equal((await call(`${server.url}/api/auth/me`, { token })).status, 401, 'the token still worked after logout');
  });

  test('★ logout also revokes that device’s push registration, not other devices’', async () => {
    const token = await loginAs('alice');
    const other = await loginAs('alice'); // a second device, same account
    const sid = jwt.decode(token).sid;
    const otherSid = jwt.decode(other).sid;
    db.prepare('INSERT INTO push_tokens (token, user_id, session_id, platform) VALUES (?,?,?,?)')
      .run('tok-signed-out', 'u-admin', sid, 'android');
    db.prepare('INSERT INTO push_tokens (token, user_id, session_id, platform) VALUES (?,?,?,?)')
      .run('tok-other-device', 'u-admin', otherSid, 'android');

    await post('/logout', {}, token);

    assert.deepEqual(
      db.prepare('SELECT token FROM push_tokens ORDER BY token').all().map((r) => r.token),
      ['tok-other-device'],
      'logout left the signed-out device’s push registration behind, or removed the wrong one'
    );
  });

  test('★ explicitly revoking a session (self or, for an admin, someone else’s) revokes its push registration too', async () => {
    makeCaregiver();
    const victimToken = await loginAs('carol');
    const victimSid = jwt.decode(victimToken).sid;
    db.prepare('INSERT INTO push_tokens (token, user_id, session_id, platform) VALUES (?,?,?,?)')
      .run('tok-victim', 'u-care', victimSid, 'android');

    const adminToken = await loginAs('alice');
    const res = await call(`${server.url}/api/auth/sessions/${victimSid}`, { method: 'DELETE', token: adminToken });
    assert.equal(res.status, 204);

    assert.equal(
      db.prepare('SELECT 1 FROM push_tokens WHERE token = ?').get('tok-victim'),
      undefined,
      'an admin revoking a caregiver’s session left that device’s push registration active'
    );
  });
});

describe('user management is admin-only', () => {
  test('★ a caregiver cannot list, create, edit or delete accounts', async () => {
    makeCaregiver();
    const token = await loginAs('carol');
    const attempts = [
      ['GET', '/users', undefined],
      ['POST', '/users', { username: 'x', password: 'a-long-enough-pw' }],
      ['PUT', '/users/u-admin', { username: 'x' }],
      ['DELETE', '/users/u-admin', undefined],
      ['DELETE', '/users/u-mfa/mfa', undefined],
    ];
    for (const [method, p, body] of attempts) {
      const res = await call(`${server.url}/api/auth${p}`, { method, body, token });
      assert.equal(res.status, 403, `${method} ${p} was allowed for a caregiver (got ${res.status})`);
    }
    assert.equal(db.prepare('SELECT COUNT(*) c FROM users').get().c, 3, 'the account list changed');
  });

  test('an admin can create one, and the password is hashed — the control', async () => {
    const token = await loginAs('alice');
    const res = await post('/users', { username: 'dave', password: 'a-long-enough-pw', role: 'caregiver' }, token);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const row = db.prepare('SELECT * FROM users WHERE username = ?').get('dave');
    assert.notEqual(row.password_hash, 'a-long-enough-pw', 'the password was stored in plain text');
    assert.ok(bcrypt.compareSync('a-long-enough-pw', row.password_hash));
    assert.doesNotMatch(JSON.stringify(res.body), /\$2[aby]\$/, 'the response returned a bcrypt hash');
  });

  test('#hygiene password text POST /users: malformed values get the short-password 400 without creating an account', async () => {
    const token = await loginAs('alice');
    const error = { error: 'Username and an 8+ character password are required', code: 'auth.username_password_required' };
    for (const password of [Array(8).fill('x'), 12345678, { value: 'long-enough' }]) {
      const before = passwordWorkerStats().submitted;
      const res = await post('/users', { username: 'new-account', password }, token);
      assert.equal(res.status, 400, `${JSON.stringify(password)} returned ${res.status}`);
      assert.deepEqual(res.body, error);
      assert.equal(passwordWorkerStats().submitted, before, 'malformed password reached the hash worker');
      assert.equal(db.prepare('SELECT 1 FROM users WHERE username = ?').get('new-account'), undefined);
    }
    const valid = await post('/users', { username: 'new-account', password: 'a-long-enough-password' }, token);
    assert.equal(valid.status, 201, JSON.stringify(valid.body));
    assert.ok(bcrypt.compareSync('a-long-enough-password', db.prepare('SELECT password_hash FROM users WHERE username = ?').get('new-account').password_hash));
  });

  test('#1224 POST /users: a non-text username or name gets a readable 400 before the hash and creates nothing', async () => {
    const token = await loginAs('alice');
    const accounts = () => db.prepare('SELECT COUNT(*) c FROM users').get().c;
    const startCount = accounts();
    for (const field of ['username', 'first_name', 'last_name']) {
      for (const value of [42, 0, false, true, { a: 1 }, ['x']]) {
        const before = passwordWorkerStats().submitted;
        const res = await post('/users', { username: 'new-account', password: 'a-long-enough-password', [field]: value }, token);
        const label = `${field}=${JSON.stringify(value)}`;
        assert.equal(res.status, 400, `${label} returned ${res.status}: ${JSON.stringify(res.body)}`);
        if (!(field === 'username' && !value)) assert.deepEqual(res.body, { error: `${field} must be text.`, code: 'auth.field_not_text', params: { field } }, label);
        assert.equal(passwordWorkerStats().submitted, before, `${label} reached the hash worker`);
        assert.equal(accounts(), startCount, `${label} created an account`);
      }
    }
    // Absent and null names stay allowed.
    const ok = await post('/users', { username: 'new-account', password: 'a-long-enough-password', first_name: null }, token);
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
  });

  test('an unknown role cannot be smuggled in — anything but "admin" is a caregiver', async () => {
    const token = await loginAs('alice');
    await post('/users', { username: 'eve', password: 'a-long-enough-pw', role: 'superuser' }, token);
    assert.equal(db.prepare('SELECT role FROM users WHERE username = ?').get('eve').role, 'caregiver');
  });

  test('a duplicate username is refused', async () => {
    const token = await loginAs('alice');
    const res = await post('/users', { username: 'alice', password: 'a-long-enough-pw' }, token);
    assert.equal(res.status, 400);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM users WHERE username = ?').get('alice').c, 1);
  });
});

describe('★ DELETE /users/:id removes push subscriptions too (GHSA-q98f)', () => {
  test('★ THE FIX: a deleted caregiver\'s push token is gone, not just their account', async () => {
    const token = await loginAs('alice');
    db.prepare(
      `INSERT INTO push_tokens (token, user_id, platform) VALUES ('tok-bob', 'u-mfa', 'android')`
    ).run();
    assert.equal(db.prepare('SELECT COUNT(*) c FROM push_tokens WHERE token = ?').get('tok-bob').c, 1);

    const res = await call(`${server.url}/api/auth/users/u-mfa`, { method: 'DELETE', token });
    assert.equal(res.status, 204);

    assert.equal(
      db.prepare('SELECT COUNT(*) c FROM push_tokens WHERE token = ?').get('tok-bob').c,
      0,
      'deleting the caregiver left their push subscription behind'
    );
  });

  test('an unrelated user\'s push token survives — this deletes one caregiver\'s subscriptions, not all', async () => {
    const token = await loginAs('alice');
    db.prepare(`INSERT INTO push_tokens (token, user_id, platform) VALUES ('tok-bob', 'u-mfa', 'android')`).run();
    db.prepare(`INSERT INTO push_tokens (token, user_id, platform) VALUES ('tok-alice', 'u-admin', 'android')`).run();

    await call(`${server.url}/api/auth/users/u-mfa`, { method: 'DELETE', token });

    assert.equal(db.prepare('SELECT COUNT(*) c FROM push_tokens WHERE token = ?').get('tok-alice').c, 1);
  });
});

describe('media tokens are scoped, not full sessions', () => {
  test('★ the issued media token carries purpose=media and the same session', async () => {
    // The whole point: a leaked HLS URL must be a video capability, never account access. The
    // middleware enforces that; this pins the token THIS route mints.
    const token = await loginAs('alice');
    const res = await post('/media-token', {}, token);
    assert.equal(res.status, 200);
    const payload = jwt.decode(res.body.token);
    assert.equal(payload.purpose, 'media', 'not purpose-scoped — a leaked URL would be account access');
    assert.equal(payload.sid, jwt.decode(token).sid, 'the media token outlives revoking the session it came from');
    assert.ok(res.body.expires_in > 0 && res.body.expires_in <= 24 * 3600, `implausible TTL: ${res.body.expires_in}`);
  });
});

describe('MFA enrolment', () => {
  test('GET /me/mfa reports state without ever returning the secret', async () => {
    db.prepare('UPDATE users SET mfa_secret = ? WHERE id = ?').run(MARKER, 'u-admin');
    const res = await call(`${server.url}/api/auth/me/mfa`, { token: await loginAs('alice') });
    assert.equal(res.status, 200);
    assert.ok(!JSON.stringify(res.body).includes(MARKER), `the TOTP secret leaked: ${JSON.stringify(res.body)}`);
  });

  test('★ enable requires a code that verifies against the pending secret', async () => {
    const token = await loginAs('alice');
    // Every set-up call needs the account password (review of #765).
    const setup = await post('/me/mfa/setup', { password: PASSWORD }, token);
    assert.equal(setup.status, 200, JSON.stringify(setup.body));
    const wrong = await post('/me/mfa/enable', { code: '000000' }, token);
    assert.notEqual(wrong.status, 200, 'MFA was enabled with a wrong code');
    assert.equal(db.prepare('SELECT mfa_enabled FROM users WHERE id = ?').get('u-admin').mfa_enabled, 0);
  });
});

// -------------------------------------------------------------------------------------------
// Gaps found by adversarial review of this PR. Each existed because the file tested a route's
// REFUSAL path (403 for a caregiver) and never its success path — so every rule applied *inside* the
// route was unreachable by any test, and mutating it away left the suite green.
describe('gaps found by review — the success paths nobody reached', () => {
  const admin = async () => loginAs('alice');

  test('★ a backup code is single-use', async () => {
    // F2: no test ever completed /login/mfa with an actual backup code, so a mutant that VERIFIES the
    // code correctly but never persists the consumed list — making it infinitely replayable — left
    // the suite green. That is the whole point of a one-time code.
    const token = await loginAs('alice');
    await post('/me/mfa/setup', { password: PASSWORD }, token);
    const secret = db.prepare('SELECT mfa_secret FROM users WHERE id = ?').get('u-admin').mfa_secret;
    const enable = await post('/me/mfa/enable', { code: totp(secret) }, token);
    assert.equal(enable.status, 200, JSON.stringify(enable.body));
    const [backup] = enable.body.backup_codes;
    assert.ok(backup, 'enabling MFA returned no backup codes');

    const first = await post('/login', { username: 'alice', password: PASSWORD });
    const used = await post('/login/mfa', { mfaToken: first.body.mfaToken, code: backup });
    assert.equal(used.status, 200, `a fresh backup code was refused: ${JSON.stringify(used.body)}`);

    // The same code again must NOT work.
    const second = await post('/login', { username: 'alice', password: PASSWORD });
    // ⚠️ Pin WHY the replay fails. When the file's /login budget for alice ran out (review of #706: a block
    // above logged her in three more times), this login got a 429, the replay was refused as "verification
    // step expired" instead, and a mutant that never consumed the code survived behind a green test.
    assert.equal(second.status, 200, `the second sign-in did not reach the MFA step: ${JSON.stringify(second.body)}`);
    const replay = await post('/login/mfa', { mfaToken: second.body.mfaToken, code: backup });
    assert.equal(replay.status, 401, 'a backup code was accepted twice — it is not being consumed');
    assert.deepEqual(replay.body, { error: 'Incorrect code', code: 'auth.mfa_code_wrong' }, 'the replay was refused, but not as a spent code');
  });

  test('POST /me/mfa/enable succeeds with a correct code, and hands back backup codes', async () => {
    // F6: the only "enable" case asserted the wrong-code rejection, so everything after the guard —
    // including generating and storing the backup codes — was untested.
    const token = await loginAs('alice');
    await post('/me/mfa/setup', { password: PASSWORD }, token);
    const secret = db.prepare('SELECT mfa_secret FROM users WHERE id = ?').get('u-admin').mfa_secret;
    const res = await post('/me/mfa/enable', { code: totp(secret) }, token);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(Array.isArray(res.body.backup_codes) && res.body.backup_codes.length > 0, 'no backup codes issued');
    const row = db.prepare('SELECT mfa_enabled, mfa_backup_codes FROM users WHERE id = ?').get('u-admin');
    assert.equal(row.mfa_enabled, 1);
    // Stored HASHED, never in the clear — the same standard as the password.
    assert.ok(row.mfa_backup_codes, 'no backup codes stored');
    for (const code of res.body.backup_codes) {
      assert.ok(!row.mfa_backup_codes.includes(code), `backup code ${code} is stored in plain text`);
    }
  });

  test('★ PUT /users/:id sanitises the role, exactly as POST does', async () => {
    // F3: POST /users has a test for this; PUT did not, and dropping its sanitisation left the suite
    // green. An arbitrary role string stored verbatim is a privilege question, not a typo question.
    const token = await admin();
    const res = await put('/users/u-mfa', { role: 'superuser' }, token);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(db.prepare('SELECT role FROM users WHERE id = ?').get('u-mfa').role, 'caregiver');
  });

  test('PUT /users/:id can promote and demote, and 404s for a stranger', async () => {
    const token = await admin();
    assert.equal((await put('/users/u-mfa', { role: 'admin' }, token)).status, 200);
    assert.equal(db.prepare('SELECT role FROM users WHERE id = ?').get('u-mfa').role, 'admin');
    assert.equal((await put('/users/u-mfa', { role: 'caregiver' }, token)).status, 200);
    assert.equal(db.prepare('SELECT role FROM users WHERE id = ?').get('u-mfa').role, 'caregiver');
    assert.equal((await put('/users/nobody', { role: 'admin' }, token)).status, 404);
  });

  test('PUT /users/:id refuses an empty username, a duplicate, and a short password', async () => {
    const token = await admin();
    assert.equal((await put('/users/u-mfa', { username: '   ' }, token)).status, 400);
    assert.equal((await put('/users/u-mfa', { username: 'alice' }, token)).status, 400, 'a taken username was allowed');
    assert.equal((await put('/users/u-mfa', { password: 'short' }, token)).status, 400);
    // None of those may have changed anything.
    const row = db.prepare('SELECT username FROM users WHERE id = ?').get('u-mfa');
    assert.equal(row.username, 'bob');
  });

  test('#hygiene password text PUT /users/:id: malformed values get the short-password 400 without changing account state', async () => {
    const token = await admin();
    const otherSid = makeSession(db, 'u-mfa');
    db.prepare('INSERT INTO push_tokens (token, user_id, session_id, platform) VALUES (?,?,?,?)')
      .run('tok-malformed-target', 'u-mfa', otherSid, 'android');
    const beforeRow = db.prepare('SELECT * FROM users WHERE id = ?').get('u-mfa');
    const beforeSessions = sessionsFor('u-mfa');
    const beforeTokens = db.prepare('SELECT * FROM push_tokens WHERE user_id = ?').all('u-mfa');
    for (const password of [Array(8).fill('x'), 12345678, { value: 'long-enough' }, null]) {
      const beforeHashes = passwordWorkerStats().submitted;
      const res = await put('/users/u-mfa', { password, first_name: 'Changed', role: 'admin' }, token);
      assert.equal(res.status, 400, `${JSON.stringify(password)} returned ${res.status}`);
      assert.deepEqual(res.body, { error: 'Password must be at least 8 characters', code: 'auth.password_too_short' });
      assert.equal(passwordWorkerStats().submitted, beforeHashes, 'malformed password reached the hash worker');
      assert.deepEqual(db.prepare('SELECT * FROM users WHERE id = ?').get('u-mfa'), beforeRow);
      assert.deepEqual(sessionsFor('u-mfa'), beforeSessions);
      assert.deepEqual(db.prepare('SELECT * FROM push_tokens WHERE user_id = ?').all('u-mfa'), beforeTokens);
    }
    const valid = await put('/users/u-mfa', { password: 'a-brand-new-password', first_name: 'Changed' }, token);
    assert.equal(valid.status, 200, JSON.stringify(valid.body));
    const changed = db.prepare('SELECT first_name, password_hash FROM users WHERE id = ?').get('u-mfa');
    assert.equal(changed.first_name, 'Changed');
    assert.ok(bcrypt.compareSync('a-brand-new-password', changed.password_hash));
  });

  test('#1224 PUT /users/:id: a non-text username or name gets a readable 400 before the hash and changes nothing', async () => {
    const token = await admin();
    const beforeRow = db.prepare('SELECT * FROM users WHERE id = ?').get('u-mfa');
    const beforeSessions = sessionsFor('u-mfa');
    for (const field of ['username', 'first_name', 'last_name']) {
      // null is a non-text USERNAME (it used to throw on `.trim()`), but a valid way to CLEAR a name, so it is
      // checked separately below.
      for (const value of [42, 0, false, true, { a: 1 }, ['x'], ...(field === 'username' ? [null] : [])]) {
        const hashes = passwordWorkerStats().submitted;
        const res = await put('/users/u-mfa', { password: 'a-brand-new-password', [field]: value }, token);
        const label = `${field}=${JSON.stringify(value)}`;
        assert.equal(res.status, 400, `${label} returned ${res.status}: ${JSON.stringify(res.body)}`);
        assert.deepEqual(res.body, { error: `${field} must be text.`, code: 'auth.field_not_text', params: { field } }, label);
        assert.equal(passwordWorkerStats().submitted, hashes, `${label} reached the hash worker`);
        assert.deepEqual(db.prepare('SELECT * FROM users WHERE id = ?').get('u-mfa'), beforeRow, `${label} changed the account`);
        assert.deepEqual(sessionsFor('u-mfa'), beforeSessions, `${label} ended a session`);
      }
    }
    // null still CLEARS a name, and text still works.
    const clear = await put('/users/u-mfa', { first_name: null, last_name: ' Lovelace ' }, token);
    assert.equal(clear.status, 200, JSON.stringify(clear.body));
    const row = db.prepare('SELECT first_name, last_name FROM users WHERE id = ?').get('u-mfa');
    assert.equal(row.first_name, null);
    assert.equal(row.last_name, 'Lovelace');
  });

  test('★ an admin cannot delete their OWN account', async () => {
    // F4: only the caregiver-403 path was tested, so deleting this guard entirely left the suite
    // green — and an admin removing themselves is how an install ends up with no administrator.
    const token = await admin();
    const res = await call(`${server.url}/api/auth/users/u-admin`, { method: 'DELETE', token });
    assert.equal(res.status, 400, 'an admin deleted their own account');
    assert.ok(db.prepare('SELECT 1 FROM users WHERE id = ?').get('u-admin'), 'the account was removed anyway');
  });

  test('but can delete somebody else — the control', async () => {
    const token = await admin();
    const res = await call(`${server.url}/api/auth/users/u-mfa`, { method: 'DELETE', token });
    assert.equal(res.status, 204);
    assert.equal(db.prepare('SELECT 1 FROM users WHERE id = ?').get('u-mfa'), undefined);
    // The FK cascade must take their sessions with them, or a deleted account keeps working.
    assert.equal(db.prepare('SELECT COUNT(*) c FROM sessions WHERE user_id = ?').get('u-mfa').c, 0);
  });

  test('an admin can clear a locked-out user’s MFA', async () => {
    const token = await admin();
    const res = await call(`${server.url}/api/auth/users/u-mfa/mfa`, { method: 'DELETE', token });
    assert.equal(res.status, 200);
    const row = db.prepare('SELECT mfa_enabled, mfa_secret, mfa_backup_codes FROM users WHERE id = ?').get('u-mfa');
    assert.equal(row.mfa_enabled, 0);
    assert.equal(row.mfa_secret, null, 'the TOTP secret survived an admin reset');
    assert.equal(row.mfa_backup_codes, null);
  });

  test('PUT /me edits your own name without touching anyone else', async () => {
    // F5: this route had no test at all.
    const token = await loginAs('alice');
    const res = await put('/me', { first_name: '  Alicia  ', last_name: '' }, token);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = db.prepare('SELECT first_name, last_name FROM users WHERE id = ?').get('u-admin');
    assert.equal(row.first_name, 'Alicia', 'the name was not trimmed');
    assert.equal(row.last_name, null, 'an empty string should clear the field, not store ""');
    assert.equal(db.prepare('SELECT first_name FROM users WHERE id = ?').get('u-mfa').first_name, null, 'it edited another account');
  });

  test('PUT /me cannot be used to change your own role', async () => {
    // The route only reads first_name/last_name/photo from the body — assert that, because a future
    // edit that spreads req.body into the UPDATE would be a silent privilege escalation.
    db.prepare("UPDATE users SET role = 'caregiver' WHERE id = ?").run('u-mfa');
    const sid = makeSession(db, 'u-mfa');
    const token = signToken({ id: 'u-mfa', username: 'bob', role: 'caregiver', sid });
    await put('/me', { first_name: 'Bob', role: 'admin' }, token);
    assert.equal(db.prepare('SELECT role FROM users WHERE id = ?').get('u-mfa').role, 'caregiver', 'PUT /me changed the caller’s role');
  });
});

// -------------------------------------------------------------------------------------------
// Missing/blank bodies and optional fields. These are the `req.body || {}` and `x?.trim() || null`
// branches — individually dull, collectively most of this file's branch coverage, and the shape a
// real client sends when a form field is simply left empty.
describe('missing and blank fields are handled, not assumed', () => {
  test('every route survives a completely absent body', async () => {
    // A request with no JSON body at all must produce a 4xx, never a 500 from reading a property of
    // undefined. Asserted across the unauthenticated routes, which are the ones an outsider can reach.
    for (const p of ['/login', '/login/mfa', '/setup']) {
      const res = await call(`${server.url}/api/auth${p}`, { method: 'POST' });
      assert.ok(res.status >= 400 && res.status < 500, `${p} returned ${res.status} for an empty body`);
    }
  });

  test('optional name fields may be omitted entirely when creating a user', async () => {
    const token = await loginAs('alice');
    const res = await post('/users', { username: 'frank', password: 'a-long-enough-pw' }, token);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const row = db.prepare('SELECT first_name, last_name FROM users WHERE username = ?').get('frank');
    assert.equal(row.first_name, null);
    assert.equal(row.last_name, null);
  });

  test('blank names are stored as NULL, not as empty strings', async () => {
    // `?.trim() || null` — the difference matters because the UI renders a blank string as a name.
    const token = await loginAs('alice');
    await post('/users', { username: 'gina', password: 'a-long-enough-pw', first_name: '   ', last_name: '' }, token);
    const row = db.prepare('SELECT first_name, last_name FROM users WHERE username = ?').get('gina');
    assert.equal(row.first_name, null);
    assert.equal(row.last_name, null);
  });

  test('PUT /users/:id leaves a field alone when it is not sent', async () => {
    const token = await loginAs('alice');
    await put('/users/u-mfa', { first_name: 'Bobby' }, token);
    await put('/users/u-mfa', { role: 'caregiver' }, token); // no name in this one
    assert.equal(db.prepare('SELECT first_name FROM users WHERE id = ?').get('u-mfa').first_name, 'Bobby',
      'an unrelated update cleared a field it did not mention');
  });

  test('PUT /users/:id with a password resets it and signs that user out elsewhere', async () => {
    const token = await loginAs('alice');
    makeSession(db, 'u-mfa'); // bob is logged in on a device
    assert.ok(db.prepare('SELECT COUNT(*) c FROM sessions WHERE user_id = ?').get('u-mfa').c > 0);
    const res = await put('/users/u-mfa', { password: 'a-brand-new-password' }, token);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get('u-mfa');
    assert.ok(bcrypt.compareSync('a-brand-new-password', row.password_hash), 'the new password does not verify');
    assert.equal(
      db.prepare('SELECT COUNT(*) c FROM sessions WHERE user_id = ?').get('u-mfa').c,
      0,
      'an admin password reset left the user signed in — the old credential outlived itself'
    );
  });

  test('★ an admin password reset also revokes the reset account’s push registrations', async () => {
    const token = await loginAs('alice');
    const bobSid = makeSession(db, 'u-mfa'); // bob is logged in on a device
    db.prepare('INSERT INTO push_tokens (token, user_id, session_id, platform) VALUES (?,?,?,?)')
      .run('tok-bob-device', 'u-mfa', bobSid, 'android');
    db.prepare('INSERT INTO push_tokens (token, user_id, session_id, platform) VALUES (?,?,?,?)')
      .run('tok-alice-device', 'u-admin', jwt.decode(token).sid, 'android');

    await put('/users/u-mfa', { password: 'a-brand-new-password' }, token);

    assert.deepEqual(
      db.prepare('SELECT token FROM push_tokens ORDER BY token').all().map((r) => r.token),
      ['tok-alice-device'],
      'resetting bob’s password left his device’s push registration active, or touched an unrelated account'
    );
  });

  test('GET /users lists accounts without any secret column', async () => {
    const res = await call(`${server.url}/api/auth/users`, { token: await loginAs('alice') });
    assert.equal(res.status, 200);
    assert.ok(res.body.length >= 2);
    assert.doesNotMatch(JSON.stringify(res.body), /\$2[aby]\$/, 'the user list returned a bcrypt hash');
  });

  test('GET /status reports whether setup has happened', async () => {
    const res = await call(`${server.url}/api/auth/status`);
    assert.equal(res.status, 200);
    assert.equal(res.body.needsSetup, false, 'users exist, so setup must not be offered');
  });
});

// -------------------------------------------------------------------------------------------
// Issue #441: the sole administrator could demote (or, on a future async route, delete)
// themselves, stranding an install with no one who could manage accounts or settings. The next
// request reads the role live from the database (middleware/auth.js, issue #261), so the demotion
// took effect immediately and irreversibly — first-run setup refuses to run again once a user
// exists, so there was no way back in short of editing the database by hand (see the recovery
// script, backend/src/scripts/promote-admin.js).
//
// MUTANTS THIS KILLS: M1 (the post-condition removed from keepingAnAdmin), M2 (the password-driven
// session/push-token deletes moved back outside the transaction).
describe('the only admin cannot be demoted or deleted (#441)', () => {
  test('★ T1: the sole admin cannot demote themselves — 409, and nothing changed', async () => {
    const token = await loginAs('alice'); // alice is the only admin in this file's fixture
    const res = await put('/users/u-admin', { role: 'caregiver' }, token);
    assert.equal(res.status, 409, `a sole admin was demoted: ${JSON.stringify(res.body)}`);
    assert.equal(
      db.prepare('SELECT role FROM users WHERE id = ?').get('u-admin').role,
      'admin',
      'the role was changed despite the rejection'
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) c FROM users WHERE role = 'admin'").get().c,
      1,
      'the install now has zero admins'
    );
  });

  test('★★ T2: a rejected demotion makes NO partial change — hostile fixture, a second live session', async () => {
    // ⚠️ THE HOSTILE PART: `otherSid` is a SECOND session for the same admin, deliberately not the one
    // making this request, carrying a push token whose session_id names IT. A token on NULL or on the
    // requesting session would survive even the unfixed route (it isn't in the DELETE...WHERE id !=
    // req.user.sid target set) and would prove nothing about whether the rejection rolled back what the
    // route already did before failing.
    const token = await loginAs('alice'); // the requesting session
    const otherSid = makeSession(db, 'u-admin');
    db.prepare('INSERT INTO push_tokens (token, user_id, session_id, platform) VALUES (?,?,?,?)')
      .run('tok-other-admin-device', 'u-admin', otherSid, 'android');
    const passwordBefore = db.prepare('SELECT password_hash FROM users WHERE id = ?').get('u-admin').password_hash;

    const res = await put('/users/u-admin', { role: 'caregiver', password: 'newpassword1' }, token);

    assert.equal(res.status, 409, `a partial demotion was accepted: ${JSON.stringify(res.body)}`);
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get('u-admin');
    assert.equal(row.password_hash, passwordBefore, 'the password was changed even though the demotion was rejected');
    assert.equal(row.role, 'admin', 'the role was changed even though the demotion was rejected');
    assert.ok(
      db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(otherSid),
      'the second session was deleted before the rejection took effect'
    );
    assert.ok(
      db.prepare('SELECT 1 FROM push_tokens WHERE token = ?').get('tok-other-admin-device'),
      'the push token was deleted before the rejection took effect'
    );
    assert.equal(db.prepare("SELECT COUNT(*) c FROM users WHERE role = 'admin'").get().c, 1);
  });

  const makeAdmin = (id, username) =>
    db.prepare('INSERT INTO users (id, username, password_hash, role) VALUES (?,?,?,?)')
      .run(id, username, bcrypt.hashSync(PASSWORD, 4), 'admin');

  test('★ T3: demotion works once a second admin exists, and takes effect on the demoted admin’s EXISTING token', async () => {
    makeAdmin('u-admin2', 'zara');
    const aToken = await loginAs('alice');
    const bToken = await loginAs('zara'); // minted while zara is STILL an admin (Codex F5) — a token
    // minted AFTER the demotion would prove nothing about the live-role check running on old tokens.

    const res = await put('/users/u-admin2', { role: 'caregiver' }, aToken);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(db.prepare('SELECT role FROM users WHERE id = ?').get('u-admin2').role, 'caregiver');

    // middleware/auth.js reads role LIVE (issue #261): zara's pre-existing token is refused on an
    // admin route on its very next use, not just tokens minted after the demotion.
    const after = await call(`${server.url}/api/auth/users`, { token: bToken });
    assert.equal(after.status, 403, 'a token minted while still admin kept admin access after being demoted');
  });

  test('T3b: self-demotion succeeds once a second admin exists — the rule is about the COUNT, not "self"', async () => {
    makeAdmin('u-admin2', 'zara');
    const token = await loginAs('alice');
    const res = await put('/users/u-admin', { role: 'caregiver' }, token);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(db.prepare('SELECT role FROM users WHERE id = ?').get('u-admin').role, 'caregiver');
  });

  test('T4(a): two concurrent self-demotions from the sole admin both fail, and one admin remains', async () => {
    // Pins TODAY'S behaviour, not the transactional design (see the Context note in the plan and
    // keepingAnAdmin's own comment): Node runs each request's synchronous middleware+handler back to
    // back with no `await` in between, so these two requests were already serialized before either
    // reached this route. A naive check-then-write implementation passes this exact test for the same
    // reason. It's here because the invariant must hold today, not because this test can tell the two
    // designs apart.
    const token = await loginAs('alice');
    const [r1, r2] = await Promise.all([
      put('/users/u-admin', { role: 'caregiver' }, token),
      put('/users/u-admin', { role: 'caregiver' }, token),
    ]);
    assert.equal(r1.status, 409, JSON.stringify(r1.body));
    assert.equal(r2.status, 409, JSON.stringify(r2.body));
    assert.equal(db.prepare("SELECT COUNT(*) c FROM users WHERE role = 'admin'").get().c, 1);
  });

  test('T4(b): two admins demoting each other simultaneously — exactly one succeeds, one admin remains', async () => {
    // Same pinning caveat as T4(a). Both tokens are minted BEFORE either request fires (Codex F5),
    // matching T3's requirement that a live-role check is what's under test, not token freshness.
    makeAdmin('u-admin2', 'zara');
    const aToken = await loginAs('alice');
    const bToken = await loginAs('zara');

    const [r1, r2] = await Promise.all([
      put('/users/u-admin2', { role: 'caregiver' }, aToken), // alice demotes zara
      put('/users/u-admin', { role: 'caregiver' }, bToken), // zara demotes alice
    ]);

    const statuses = [r1.status, r2.status];
    assert.equal(statuses.filter((s) => s === 200).length, 1, `expected exactly one 200: ${JSON.stringify(statuses)}`);
    assert.ok(
      statuses.every((s) => s === 200 || s === 409 || s === 403),
      `unexpected status pair: ${JSON.stringify(statuses)}`
    );
    assert.equal(
      db.prepare("SELECT COUNT(*) c FROM users WHERE role = 'admin'").get().c,
      1,
      'zero or two admins remained after the race'
    );
  });
});

describe('DELETE /users/:id honours the same invariant (#441)', () => {
  test('T5: self-delete is still refused, and deleting a DIFFERENT admin succeeds when two exist', async () => {
    db.prepare('INSERT INTO users (id, username, password_hash, role) VALUES (?,?,?,?)')
      .run('u-admin2', 'zara', bcrypt.hashSync(PASSWORD, 4), 'admin');
    const token = await loginAs('alice');

    // Existing behaviour (already covered above by "an admin cannot delete their OWN account") must
    // be unchanged by this route now also wrapping its deletes in keepingAnAdmin.
    const self = await call(`${server.url}/api/auth/users/u-admin`, { method: 'DELETE', token });
    assert.equal(self.status, 400, 'self-delete behaviour changed');

    const res = await call(`${server.url}/api/auth/users/u-admin2`, { method: 'DELETE', token });
    assert.equal(res.status, 204, JSON.stringify(res.body));
    assert.equal(db.prepare('SELECT 1 FROM users WHERE id = ?').get('u-admin2'), undefined);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM users WHERE role = 'admin'").get().c, 1);
  });
});
