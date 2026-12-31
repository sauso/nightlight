// #1282 phase 4e: the sign-in, session and account refusals (routes/auth.js, middleware/auth.js, middleware/demoMode.js,
// middleware/whepOnlyGuard.js) carry a catalogue code. Every answer is asserted WHOLE (deepEqual of the body), so a field
// that appears, disappears or changes fails here, not only a changed `code`.
//
// THE CLAIMS, each held by a test below that fails without it (mutants: scripts/mutants.json, labels "#1282 4e ..."):
//   * THE ENUMERATION CONTRACT. One English text was one answer, so it is one code: a code must not say what the text
//     does not. /login answers an unknown name, a wrong password, an account still waiting on its invite, a disabled
//     account's wrong password and a credential replaced during the compare with ONE body; /login/mfa answers the five
//     refusals of a token that verified but cannot finish a sign-in (no mfa purpose, no such user or two-factor off,
//     pending, disabled, disabled DURING the backup-code compare) with ONE body; every token that came and does not
//     authenticate, in both guards and in the route's own re-check (signInEnded), gets ONE body, and only "no token at
//     all" differs (it always had its own text).
//   * THE TWO LEGACY CODES keep their answers exactly: ACCOUNT_DISABLED and TV_SESSION_RESTRICTED are `{ error, code }`,
//     no `key` (the screens key on the code; an older page must see what it saw before).
//   * THE DEMO AND WHEP GUARDS send their entries from every branch (DEMO_READ_ONLY, http.unsupported_request).
//   * THE FIVE MACHINE TOKENS are unchanged: `error` IS the token and nothing else rides along. invite_invalid and
//     pair_invalid are reached here; invite_in_progress, pair_busy and tv_limit need a race or 3 to 20 pairings, and are
//     pinned byte-for-byte where those fixtures already exist (auth-invite.test.js "invite_in_progress", tv-pairing.test.js
//     "pair_busy" and "tv_limit"); the five constants themselves are pinned by error-catalogue.test.js.
//   * EVERY LIMIT ON GUESSING answers ONE body, RATE_LIMITED with the entry in `key`: the per-account throttle
//     (answerThrottled), the per-account and the cross-address second-step limiters, and the invite limiter. A limiter
//     with its own body would tell a guesser which limit stopped them.
//   * A REFUSAL'S `params` name the field, never what the request typed (no username, id or token).
//   * EVERY OTHER REFUSAL a request can reach sends its entry: the table at the end.
//
// NO DETERMINISTIC FIXTURE, on purpose: the branches only a race reaches, where the work in flight would have to be paused
// at a point no hook exposes. /me/mfa/enable's `mfaEnableInFlight` and `enabled.changes !== 1`, /me/password's
// `swapped.changes !== 1` (two changes from ONE session), /me/mfa/setup's SETUP_CHANGED_MEANWHILE (both sites),
// the invite redeem's InviteGoneError and its hash cap (INVITE_MAX_HASHES_IN_FLIGHT), and DELETE /users/:id's LAST_ADMIN
// (the caller is an admin, so the last enabled admin cannot be someone else). Each sends the same key as a reachable
// sibling or a constant asserted here, the equivalence script compared their old and new answers (the PR), and the race
// tests in mfa-enable-limit.test.js, mfa-setup-resume.test.js and auth-invite.test.js still hold their statuses.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import {
  useTempDataDir, cleanupTempDataDirs, makeUser, makeSession, mountRouter, mountRouterTrustingProxy, signToken, call,
} from './helpers/harness.js';

useTempDataDir();

const { default: db } = await import('../src/db.js');
const { ERRORS } = await import('../src/lib/errorCatalogue.js');
const {
  default: authRouter, resetPasswordThrottles, resetMfaUserLimit, resetInviteAttemptLimits,
} = await import('../src/routes/auth.js');
const { requireAuthQueryOrHeader } = await import('../src/middleware/auth.js');
const { demoGuard } = await import('../src/middleware/demoMode.js');
const { whepOnlyGuard } = await import('../src/middleware/whepOnlyGuard.js');
const passwordHash = await import('../src/lib/passwordHash.js');
const { FREE_FAILURES } = await import('../src/lib/accountThrottle.js');
const { generateSecret, matchTokenStep } = await import('../src/lib/mfa.js');
const { default: express } = await import('express');

const ADMIN_PW = 'admin-password-4e';
const CARER_PW = 'carer-password-4e';

// The answers, typed out. The English is what each answer said before this change (also pinned against origin/dev's
// strings in error-catalogue.test.js): a reworded text fails here as surely as a changed code.
const WRONG_LOGIN = { error: 'Incorrect username or password', code: 'auth.wrong_credentials' };
const BAD_MFA_TOKEN = { error: 'Invalid verification token', code: 'auth.mfa_token_invalid' };
const MFA_EXPIRED = { error: 'This verification step expired — please sign in again.', code: 'auth.mfa_step_expired' };
const SESSION_INVALID = { error: 'Invalid or expired session', code: 'auth.session_invalid' };
const NOT_AUTHENTICATED = { error: 'Not authenticated', code: 'auth.not_authenticated' };
const ACCOUNT_DISABLED = { error: 'This account is disabled. Ask an admin.', code: 'ACCOUNT_DISABLED' };
const TV_RESTRICTED = { error: 'This TV sign-in can only show the live cameras.', code: 'TV_SESSION_RESTRICTED' };
const DEMO_READ_ONLY = { error: 'This is a read-only public demo - that action is disabled here.', code: 'DEMO_READ_ONLY' };
const WHEP_REFUSED = { error: 'Unsupported request for this endpoint.', code: 'http.unsupported_request' };
const LIMITED = {
  error: 'Too many attempts - please wait a few minutes and try again.', code: 'RATE_LIMITED', key: 'auth.too_many_attempts',
};
// An entry's whole answer when the code is the key: exactly `{ error, code }`.
const entry = (key) => ({ error: ERRORS[key], code: key });

let auth;   // routes/auth.js, behind `trust proxy` so each request can claim its own source address
let extra;  // the demo guard, the WHEP guard and a requireAuthQueryOrHeader route, as index.js mounts them
before(async () => {
  auth = await mountRouterTrustingProxy('/api/auth', authRouter);
  const router = express.Router();
  // req.path is /live-stripped inside the guard, as in index.js (app.use('/live', requireAuth, whepOnlyGuard, ...)).
  router.use('/live', whepOnlyGuard, (_req, res) => res.json({ passed: true }));
  router.get('/api/q/x', requireAuthQueryOrHeader, (_req, res) => res.json({ passed: true }));
  router.use((_req, res) => res.json({ passed: true }));
  extra = await mountRouter('/', router, { middleware: [demoGuard] });
});
after(async () => {
  await auth?.close();
  await extra?.close();
  delete process.env.DEMO_MODE;
  delete process.env.DEMO_MAX_GUESTS;
  db.close();
  cleanupTempDataDirs();
});

let ipSeq = 0;
// A fresh source address per request, so the per-source limiters (module-level) never decide a case they do not test.
const nextIp = () => { ipSeq += 1; return `10.42.${(ipSeq >> 8) & 255}.${ipSeq & 255}`; };
const api = (method, p, { body, token, ip = nextIp() } = {}) =>
  call(`${auth.url}/api/auth${p}`, { method, body, token, headers: { 'x-forwarded-for': ip } });
const login = (username, password, more = {}) => api('POST', '/login', { body: { username, password, ...more } });
const mfaStep = (mfaToken, code, ip) => api('POST', '/login/mfa', { body: { mfaToken, code }, ip });
const mfaTokenFor = (id) => signToken({ id, purpose: 'mfa' }, { expiresIn: '5m' });
const userRow = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
const tokenFor = (id, claims = {}) => {
  const u = userRow(id);
  return signToken({ id, username: u.username, role: u.role, sid: makeSession(db, id), ...claims });
};
const flagOff = (id) => db.prepare('UPDATE users SET disabled = 1 WHERE id = ?').run(id);
const makePending = (id) => db.prepare('UPDATE users SET password_set = 0 WHERE id = ?').run(id);
function mfaOn(id) {
  const secret = generateSecret();
  db.prepare('UPDATE users SET mfa_enabled = 1, mfa_secret = ? WHERE id = ?').run(secret, id);
  resetMfaUserLimit(id);
  return secret;
}
// A six-digit code that is wrong for `secret` in every accepted step (a fixed '000000' is right one time in ~300,000).
function wrongCode(secret) {
  for (let n = 0; n < 1000; n += 1) {
    const c = String(n).padStart(6, '0');
    if (matchTokenStep(secret, c) === null) return c;
  }
  throw new Error('no wrong code found');
}

// As account-disable.test.js: sends `send()`, waits until it has SUBMITTED its bcrypt job to the one worker, runs `act`
// while that job is provably still pending (so the route can only resume after it), and returns the response. Fails,
// rather than passing vacuously, if the request ended without hashing.
const stats = () => passwordHash.passwordWorkerStats();
async function duringTheHash(send, act) {
  const before = stats().submitted;
  let settled = false;
  const pending = send().finally(() => { settled = true; });
  while (!settled && stats().submitted === before) await new Promise((r) => setImmediate(r));
  assert.equal(settled, false, 'the request ended without hashing, so nothing happened "meanwhile"');
  assert.ok(stats().pending > 0, 'the hash had already finished, so this case proves nothing');
  act();
  return pending;
}

// A pending account (#1094) with an open invite, straight into the database, as auth-invite.test.js plants them.
const sha256 = (t) => createHash('sha256').update(t).digest('hex');
const utc = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
function plantInvite() {
  const placeholder = bcrypt.hashSync(`unknowable-${randomBytes(8).toString('hex')}`, 4);
  db.prepare("INSERT INTO users (id, username, password_hash, role, password_set) VALUES ('u-pend', 'pending-user', ?, 'caregiver', 0)").run(placeholder);
  const token = randomBytes(32).toString('base64url');
  db.prepare(
    `INSERT INTO user_invites (id, user_id, token_hash, placeholder_hash, created_by, created_at, expires_at)
     VALUES ('inv-4e', 'u-pend', ?, ?, 'u-admin', ?, ?)`
  ).run(sha256(token), placeholder, utc(Date.now()), utc(Date.now() + 7 * 24 * 60 * 60 * 1000));
  return token;
}

let adminToken;
let carerToken;
beforeEach(() => {
  delete process.env.DEMO_MODE;
  delete process.env.DEMO_MAX_GUESTS;
  db.prepare('DELETE FROM tv_pairings').run();
  db.prepare('DELETE FROM sessions').run();
  db.prepare('DELETE FROM users').run(); // and, through the foreign key, every user_invites row
  makeUser(db, { id: 'u-admin', username: 'admin', role: 'admin', password: ADMIN_PW });
  makeUser(db, { id: 'u-carer', username: 'carer', role: 'caregiver', password: CARER_PW });
  adminToken = tokenFor('u-admin');
  carerToken = tokenFor('u-carer');
  resetPasswordThrottles('u-carer', 'carer');
  resetPasswordThrottles('u-admin', 'admin');
  resetMfaUserLimit('u-carer');
  resetInviteAttemptLimits();
});

describe('the enumeration contract: one text, one code', () => {
  // FAILS WITHOUT the shared key at either /login 401 (mutant "#1282 4e login unknown user"; "#1282 4e login replaced
  // credential"): any one of these five with its own code tells a guesser which names exist, or that the password was right.
  test('★ /login: unknown name, wrong password, pending account, disabled account and a credential replaced mid-compare get ONE body', async () => {
    makeUser(db, { id: 'u-pending', username: 'waiting', role: 'caregiver', password: 'waiting-password' });
    makePending('u-pending');
    makeUser(db, { id: 'u-off', username: 'switched-off', role: 'caregiver', password: 'switched-off-pw' });
    flagOff('u-off');
    makeUser(db, { id: 'u-race', username: 'racer', role: 'caregiver', password: 'racer-password' });

    const answers = {
      unknownName: await login('nobody-by-this-name', 'whatever-1'),
      wrongPassword: await login('carer', 'not-the-password'),
      // Its OWN password: an account waiting on its invite never signs in with a password.
      pendingAccount: await login('waiting', 'waiting-password'),
      disabledWrongPassword: await login('switched-off', 'not-the-password'),
      replacedDuringCompare: await duringTheHash(
        () => login('racer', 'racer-password'),
        () => db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync('a-new-password', 4), 'u-race'),
      ),
    };
    for (const [name, res] of Object.entries(answers)) {
      assert.equal(res.status, 401, `${name}: ${JSON.stringify(res.body)}`);
      assert.deepEqual(res.body, WRONG_LOGIN, `${name} answered a body of its own`);
    }
  });

  // FAILS WITHOUT the shared key at any of the five sites (mutants "#1282 4e mfa token ..."). The fifth is the re-check
  // after the backup-code compare, reached by disabling the account while that compare runs.
  test('★ /login/mfa: the five refusals of a token that verified get ONE body; an unverifiable token keeps its own', async () => {
    makeUser(db, { id: 'u-mfa-pend', username: 'mfa-pending', role: 'caregiver', password: 'mfa-pending-pw' });
    mfaOn('u-mfa-pend');
    makePending('u-mfa-pend');
    makeUser(db, { id: 'u-mfa-off', username: 'mfa-off', role: 'caregiver', password: 'mfa-off-password' });
    mfaOn('u-mfa-off');
    flagOff('u-mfa-off');
    // The backup-code race: two cheap codes (the compare accepts any cost); the first is the control.
    makeUser(db, { id: 'u-mfa-race', username: 'mfa-race', role: 'caregiver', password: 'mfa-race-password' });
    const codes = ['aaaa-1111', 'bbbb-2222'];
    db.prepare('UPDATE users SET mfa_enabled = 1, mfa_secret = ?, mfa_backup_codes = ? WHERE id = ?')
      .run(generateSecret(), JSON.stringify(codes.map((c) => bcrypt.hashSync(c.replace('-', ''), 4))), 'u-mfa-race');
    resetMfaUserLimit('u-mfa-race');
    const control = await mfaStep(mfaTokenFor('u-mfa-race'), codes[0]);
    assert.equal(control.status, 200, `the backup-code fixture does not sign in at all: ${JSON.stringify(control.body)}`);

    const answers = {
      notAnMfaToken: await mfaStep(tokenFor('u-carer'), '123456'),
      noSuchUser: await mfaStep(mfaTokenFor('u-gone'), '123456'),
      twoFactorOff: await mfaStep(mfaTokenFor('u-carer'), '123456'),
      pendingAccount: await mfaStep(mfaTokenFor('u-mfa-pend'), '123456'),
      disabledAccount: await mfaStep(mfaTokenFor('u-mfa-off'), '123456'),
      disabledDuringBackupCompare: await duringTheHash(
        () => mfaStep(mfaTokenFor('u-mfa-race'), codes[1]),
        () => flagOff('u-mfa-race'),
      ),
    };
    for (const [name, res] of Object.entries(answers)) {
      assert.equal(res.status, 401, `${name}: ${JSON.stringify(res.body)}`);
      assert.deepEqual(res.body, BAD_MFA_TOKEN, `${name} answered a body of its own`);
    }
    // Its own text before, so its own code now: a token that does not verify at all (expired, forged, garbage).
    const garbage = await mfaStep('not-a-token', '123456');
    assert.equal(garbage.status, 401);
    assert.deepEqual(garbage.body, MFA_EXPIRED);
    // And a wrong code from a token that is fine.
    const secret = mfaOn('u-carer');
    const wrong = await mfaStep(mfaTokenFor('u-carer'), wrongCode(secret));
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.body, { error: 'Incorrect code', code: 'auth.mfa_code_wrong' });
  });

  // FAILS WITHOUT one key for every failing token (mutants "#1282 4e middleware ..."): a code per check would say WHICH
  // check failed (a revoked session vs a disabled account vs a media token). Also fails if "no token" and "bad token"
  // trade keys (they always had different texts).
  test('★ every token that does not authenticate gets ONE body, from both guards and the route re-check; no token has its own', async () => {
    const me = (token) => api('GET', '/me', { token });
    const q = ({ header, query } = {}) => call(`${extra.url}/api/q/x${query ? `?token=${encodeURIComponent(query)}` : ''}`, { token: header });

    makeUser(db, { id: 'u-dis', username: 'disabled-later', role: 'caregiver', password: 'disabled-later-pw' });
    const disabledToken = tokenFor('u-dis');
    flagOff('u-dis');
    makeUser(db, { id: 'u-pnd', username: 'pending-later', role: 'caregiver', password: 'pending-later-pw' });
    const pendingToken = tokenFor('u-pnd');
    makePending('u-pnd');
    const revoked = signToken({ id: 'u-carer', username: 'carer', role: 'caregiver', sid: 'no-such-session' });
    const media = tokenFor('u-carer', { purpose: 'media' });
    const mediaOfRevoked = signToken({ id: 'u-carer', username: 'carer', role: 'caregiver', sid: 'no-such-session', purpose: 'media' });

    // The route's own re-check (signInEnded): the session ends while /me/password is comparing the current password.
    const routeSid = makeSession(db, 'u-carer');
    const routeToken = signToken({ id: 'u-carer', username: 'carer', role: 'caregiver', sid: routeSid });
    const routeEnded = await duringTheHash(
      () => api('PUT', '/me/password', { token: routeToken, body: { current_password: CARER_PW, new_password: 'a-new-password-1' } }),
      () => db.prepare('DELETE FROM sessions WHERE id = ?').run(routeSid),
    );

    const answers = {
      requireAuthGarbage: await me('not-a-token'),
      requireAuthMediaToken: await me(media),
      requireAuthRevokedSession: await me(revoked),
      requireAuthDisabledAccount: await me(disabledToken),
      requireAuthPendingAccount: await me(pendingToken),
      queryGuardGarbageHeader: await q({ header: 'not-a-token' }),
      queryGuardFullTokenInQuery: await q({ query: carerToken }),
      queryGuardMediaTokenOfRevokedSession: await q({ query: mediaOfRevoked }),
      routeReCheck: routeEnded,
    };
    for (const [name, res] of Object.entries(answers)) {
      assert.equal(res.status, 401, `${name}: ${JSON.stringify(res.body)}`);
      assert.deepEqual(res.body, SESSION_INVALID, `${name} answered a body of its own`);
    }
    for (const res of [await me(undefined), await q()]) {
      assert.equal(res.status, 401);
      assert.deepEqual(res.body, NOT_AUTHENTICATED);
    }
    // The controls: the same guards let a good token through, so the refusals above are the checks, not a broken mount.
    assert.equal((await me(carerToken)).status, 200);
    assert.equal((await q({ query: tokenFor('u-carer', { purpose: 'media' }) })).status, 200);
  });

  // FAILS IF the route's re-check of the caller's role (adminRightsEnded) sends a body of its own: it is requireAdmin's
  // refusal, noticed later.
  test('★ an admin demoted while their own request hashes gets the same body as requireAdmin', async () => {
    makeUser(db, { id: 'u-admin2', username: 'second-admin', role: 'admin', password: 'second-admin-pw' });
    const res = await duringTheHash(
      () => api('POST', '/users', { token: adminToken, body: { username: 'new-user', password: 'long-enough-1' } }),
      () => db.prepare("UPDATE users SET role = 'caregiver' WHERE id = 'u-admin'").run(),
    );
    const gate = await api('GET', '/users', { token: carerToken });
    for (const r of [res, gate]) {
      assert.equal(r.status, 403, JSON.stringify(r.body));
      assert.deepEqual(r.body, { error: 'Admin access required', code: 'auth.admin_required' });
    }
  });
});

describe('the legacy codes, the guards and the machine tokens', () => {
  // FAILS WITHOUT the entries named after the codes (mutants "#1282 4e ACCOUNT_DISABLED", "#1282 4e TV_SESSION_RESTRICTED"):
  // sent under an `auth.*` key the code would change, or `key` would appear.
  test('★ ACCOUNT_DISABLED and TV_SESSION_RESTRICTED keep their answers exactly: { error, code }, no key', async () => {
    flagOff('u-carer');
    const disabled = await login('carer', CARER_PW);
    assert.equal(disabled.status, 403);
    assert.deepEqual(disabled.body, ACCOUNT_DISABLED);

    db.prepare("UPDATE users SET disabled = 0 WHERE id = 'u-carer'").run();
    const sid = makeSession(db, 'u-carer');
    db.prepare("UPDATE sessions SET kind = 'tv' WHERE id = ?").run(sid);
    const tv = signToken({ id: 'u-carer', username: 'carer', role: 'caregiver', sid });
    const tvMedia = signToken({ id: 'u-carer', username: 'carer', role: 'caregiver', sid, purpose: 'media' });
    for (const res of [
      await api('GET', '/sessions', { token: tv }), // requireAuth
      await call(`${extra.url}/api/q/x?token=${encodeURIComponent(tvMedia)}`, {}), // requireAuthQueryOrHeader
    ]) {
      assert.equal(res.status, 403, JSON.stringify(res.body));
      assert.deepEqual(res.body, TV_RESTRICTED);
    }
    // The control: the same TV session may read /me (it is on the TV's list).
    assert.equal((await api('GET', '/me', { token: tv })).status, 200);
  });

  // FAILS WITHOUT the entries (mutant "#1282 4e demo blocked key"): each of demoGuard's four refusals, and the WHEP guard's.
  test('★ the demo guard refuses with DEMO_READ_ONLY from every branch, and the WHEP guard with http.unsupported_request', async () => {
    process.env.DEMO_MODE = 'true';
    try {
      for (const [method, p] of [
        ['GET', '/api/esphome'],
        ['GET', '/api/logs'],
        ['GET', '/api/children/c-1/sleep/2026-01-01?store=1'],
        ['PUT', '/api/anything'],
      ]) {
        const res = await call(`${extra.url}${p}`, { method, body: method === 'PUT' ? {} : undefined });
        assert.equal(res.status, 403, `${method} ${p}: ${JSON.stringify(res.body)}`);
        assert.deepEqual(res.body, DEMO_READ_ONLY, `${method} ${p}`);
      }
    } finally {
      delete process.env.DEMO_MODE;
    }
    for (const [method, p] of [['GET', '/live/cam_a/whep'], ['PATCH', '/live/cam_a/whep/session-1']]) {
      const res = await call(`${extra.url}${p}`, { method, body: method === 'PATCH' ? {} : undefined });
      assert.equal(res.status, 403, `${method} ${p}: ${JSON.stringify(res.body)}`);
      assert.deepEqual(res.body, WHEP_REFUSED);
    }
    assert.equal((await call(`${extra.url}/live/cam_a/whep`, { method: 'POST', body: {} })).status, 200, 'the control: a WHEP start passes');
  });

  // FAILS IF a token gains a code or a key (mutant "#1282 4e token gains a code"): the invite page and PairTv.jsx key on
  // `error` itself, and an open page on an older bundle must keep reading it.
  test('★ the machine tokens are sent as before: `error` IS the token, nothing else', async () => {
    for (const p of ['/invite/check', '/invite/redeem']) {
      const res = await api('POST', p, { body: { token: 'no-such-invite', password: 'long-enough-1' } });
      assert.equal(res.status, 404, p);
      assert.deepEqual(res.body, { error: 'invite_invalid' }, p);
    }
    const pending = await api('POST', '/device/pending', { token: carerToken, body: { user_code: 'BCDF-GHJK' } });
    assert.equal(pending.status, 404);
    assert.deepEqual(pending.body, { error: 'pair_invalid' });
  });
});

describe('the limits on guessing', () => {
  // FAILS WITHOUT the one shared body (mutants "#1282 4e limiter loses code", "#1282 4e mfaUserLimiter own message").
  test('★ the throttle, the second-step limiters and the invite limiter answer ONE body: RATE_LIMITED, key auth.too_many_attempts', async () => {
    const answers = {};

    // answerThrottled: the per-account throttle on /login, after its free failures (fresh addresses, so no limiter fires).
    let throttled;
    for (let i = 0; i <= FREE_FAILURES + 2 && throttled?.status !== 429; i += 1) throttled = await login('carer', 'not-the-password');
    answers.loginThrottle = throttled;

    // The per-account second-step limiter (20 per source and token): one source, one unverifiable token.
    const ip = nextIp();
    let account;
    for (let i = 0; i < 21; i += 1) account = await mfaStep('the-same-garbage-token', '123456', ip);
    answers.mfaAccountLimiter = account;

    // mfaUserLimiter, the cross-address bound (30 failures per user): a verified token, a new source every time.
    const secret = mfaOn('u-carer');
    const bad = wrongCode(secret);
    let user;
    for (let i = 0; i < 31; i += 1) user = await mfaStep(mfaTokenFor('u-carer'), bad);
    answers.mfaUserLimiter = user;

    // The invite limiter (failures per source).
    const inviteIp = nextIp();
    let invite;
    for (let i = 0; i < 101; i += 1) invite = await api('POST', '/invite/check', { body: { token: 'no-such-invite' }, ip: inviteIp });
    answers.inviteLimiter = invite;

    for (const [name, res] of Object.entries(answers)) {
      assert.equal(res.status, 429, `${name} never limited: ${JSON.stringify(res.body)}`);
      assert.deepEqual(res.body, LIMITED, `${name} answered a body of its own`);
    }
  });
});

describe('what a refusal carries', () => {
  // FAILS IF a param carries what the request sent (mutant "#1282 4e param carries the username"). The marker goes in
  // every field the form has, as a value the field refuses, so a leak of any of them shows.
  test('★ field_not_text names the field (username, first_name or last_name) and nothing the request typed', async () => {
    const MARKER = 'LEAK-MARKER-4e';
    const cases = [
      ['username', await api('POST', '/users', { token: adminToken, body: { username: [MARKER], password: 'long-enough-1', first_name: MARKER } })],
      ['first_name', await api('PUT', '/users/u-carer', { token: adminToken, body: { username: MARKER, first_name: [MARKER], last_name: MARKER } })],
      ['last_name', await api('PUT', '/users/u-carer', { token: adminToken, body: { username: MARKER, first_name: MARKER, last_name: { MARKER } } })],
    ];
    for (const [field, res] of cases) {
      assert.equal(res.status, 400, `${field}: ${JSON.stringify(res.body)}`);
      assert.deepEqual(res.body, { error: `${field} must be text.`, code: 'auth.field_not_text', params: { field } });
      for (const secret of [MARKER, 'u-carer', 'carer', adminToken]) {
        assert.ok(!JSON.stringify(res.body).includes(secret), `${field}: the answer carries ${secret.slice(0, 20)}`);
      }
    }
  });
});

// Every other refusal a request can reach, one test each (beforeEach resets the accounts between them). The body is the
// entry's WHOLE answer: no `key` (the code is the key) and no `params` (none of these texts has a placeholder). `as` is
// who asks: 'admin', 'carer' or nobody.
const MFA_PENDING_SECRET = generateSecret();
const ROWS = [
  ['a TV sign-in flag that is not true', 'POST', '/login', { body: { username: 'carer', password: CARER_PW, tv: 'yes' } }, 400, 'auth.tv_flag_invalid'],
  ['a TV label that is not text', 'POST', '/login', { body: { username: 'carer', password: CARER_PW, tv: true, label: 42 } }, 400, 'auth.label_not_text'],
  // The route returns after the refusal: no pairing is started for a refused request (the helper returns data, the route sends).
  ['a pairing label that is not text', 'POST', '/device/start', {
    body: { label: 42 }, check: () => assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tv_pairings').get().n, 0, 'a refused start wrote a pairing'),
  }, 400, 'auth.label_not_text'],
  ['the demo guest is missing', 'POST', '/guest', { env: { DEMO_MODE: 'true' } }, 404, 'auth.demo_guest_unavailable'],
  ['the demo is full', 'POST', '/guest', {
    env: { DEMO_MODE: 'true', DEMO_MAX_GUESTS: '1' },
    setup: () => { makeUser(db, { id: 'u-guest', username: 'demo-guest', role: 'admin' }); makeSession(db, 'u-guest'); },
  }, 429, 'auth.demo_full'],
  ['setup once an account exists', 'POST', '/setup', { body: { username: 'first', password: 'long-enough-1' } }, 400, 'auth.setup_already_completed'],
  ['setup without a name and password', 'POST', '/setup', { body: {}, setup: () => db.prepare('DELETE FROM users').run() }, 400, 'auth.username_password_required'],
  ['setup with a password that is not valid text', 'POST', '/setup', {
    body: { username: 'first', password: 'abcdefgh\uD800' }, setup: () => db.prepare('DELETE FROM users').run(),
  }, 400, 'auth.password_unusable'],
  ['ending a session that does not exist', 'DELETE', '/sessions/no-such', { as: 'admin' }, 404, 'auth.session_not_found'],
  ["ending someone else's session as a caregiver", 'DELETE', '/sessions/:adminSid', { as: 'carer' }, 403, 'auth.not_allowed'],
  ['the user list as a caregiver', 'GET', '/users', { as: 'carer' }, 403, 'auth.admin_required'],
  ['every session as a caregiver', 'GET', '/sessions/all', { as: 'carer' }, 403, 'auth.admin_required'],
  ['a new user without a name and password', 'POST', '/users', { as: 'admin', body: {} }, 400, 'auth.username_password_required'],
  ['a new user with a taken name', 'POST', '/users', { as: 'admin', body: { username: 'carer', password: 'long-enough-1' } }, 400, 'auth.username_taken'],
  ['a new user whose photo is not an image', 'POST', '/users', { as: 'admin', body: { username: 'new-user', password: 'long-enough-1', photo: 'nope' } }, 400, 'photo.not_data_url'],
  ['editing a user who does not exist', 'PUT', '/users/no-such', { as: 'admin', body: { first_name: 'x' } }, 404, 'auth.user_not_found'],
  ['a blank name', 'PUT', '/users/u-carer', { as: 'admin', body: { username: '   ' } }, 400, 'auth.username_empty'],
  ["another user's name", 'PUT', '/users/u-carer', { as: 'admin', body: { username: 'admin' } }, 400, 'auth.username_taken'],
  ['a short password for a user', 'PUT', '/users/u-carer', { as: 'admin', body: { password: 'short' } }, 400, 'auth.password_too_short'],
  ['an admin role for an account waiting on its invite', 'PUT', '/users/u-pend', { as: 'admin', body: { role: 'admin' }, setup: plantInvite }, 400, 'auth.pending_cannot_be_admin'],
  ['the last admin stepping down', 'PUT', '/users/u-admin', { as: 'admin', body: { role: 'caregiver' } }, 409, 'auth.last_admin'],
  ['a language the app does not have', 'PUT', '/me', { as: 'carer', body: { language: 'xx' } }, 400, 'settings.language_unavailable'],
  ['a short new password', 'PUT', '/me/password', { as: 'carer', body: { current_password: CARER_PW, new_password: 'short' } }, 400, 'auth.new_password_too_short'],
  ['a wrong current password', 'PUT', '/me/password', { as: 'carer', body: { current_password: 'not-the-password', new_password: 'a-new-password-1' } }, 400, 'auth.current_password_wrong'],
  ['two-factor set-up with a wrong password', 'POST', '/me/mfa/setup', { as: 'carer', body: { password: 'not-the-password' } }, 400, 'auth.password_wrong'],
  ['two-factor set-up when it is on', 'POST', '/me/mfa/setup', { as: 'carer', body: { password: CARER_PW }, setup: () => mfaOn('u-carer') }, 400, 'auth.mfa_already_on_reenrol'],
  ['confirming two-factor with nothing set up', 'POST', '/me/mfa/enable', { as: 'carer', body: { code: '123456' } }, 400, 'auth.mfa_setup_first'],
  ['confirming two-factor when it is on', 'POST', '/me/mfa/enable', { as: 'carer', body: { code: '123456' }, setup: () => mfaOn('u-carer') }, 400, 'auth.mfa_already_on'],
  ['confirming two-factor with a wrong code', 'POST', '/me/mfa/enable', {
    // A function, so the wrong code is found when the case runs, not when the file loads.
    as: 'carer', body: () => ({ code: wrongCode(MFA_PENDING_SECRET) }),
    setup: () => db.prepare("UPDATE users SET mfa_secret = ? WHERE id = 'u-carer'").run(MFA_PENDING_SECRET),
  }, 400, 'auth.mfa_code_mismatch'],
  ['turning two-factor off with a wrong password', 'POST', '/me/mfa/disable', { as: 'carer', body: { password: 'not-the-password' }, setup: () => mfaOn('u-carer') }, 400, 'auth.password_wrong'],
  ["resetting a missing user's two-factor", 'DELETE', '/users/no-such/mfa', { as: 'admin' }, 404, 'auth.user_not_found'],
  ['removing yourself', 'DELETE', '/users/u-admin', { as: 'admin' }, 400, 'auth.cannot_remove_self'],
  ['a disabled flag that is not a boolean', 'PUT', '/users/u-carer/disabled', { as: 'admin', body: { disabled: 'yes' } }, 400, 'auth.disabled_flag_invalid'],
  ['disabling yourself', 'PUT', '/users/u-admin/disabled', { as: 'admin', body: { disabled: true } }, 400, 'auth.cannot_disable_self'],
  ['disabling a user who does not exist', 'PUT', '/users/no-such/disabled', { as: 'admin', body: { disabled: true } }, 404, 'auth.user_not_found'],
  ['an invite with a password', 'POST', '/users', { as: 'admin', body: { invite: true, username: 'invitee', password: 'long-enough-1' } }, 400, 'auth.invite_password_conflict'],
  ['an invite without a name', 'POST', '/users', { as: 'admin', body: { invite: true } }, 400, 'auth.username_required'],
  ['an invite for an admin', 'POST', '/users', { as: 'admin', body: { invite: true, username: 'invitee', role: 'admin' } }, 400, 'auth.invite_caregiver_only'],
  ['an invite with names that are not text', 'POST', '/users', { as: 'admin', body: { invite: true, username: 'invitee', first_name: 5 } }, 400, 'auth.names_not_text'],
  ['an invite with a taken name', 'POST', '/users', { as: 'admin', body: { invite: true, username: 'carer' } }, 400, 'auth.username_taken'],
  ['a new link for a user who does not exist', 'POST', '/users/no-such/invite', { as: 'admin' }, 404, 'auth.user_not_found'],
  ['a new link for an account that is not waiting', 'POST', '/users/u-carer/invite', { as: 'admin' }, 400, 'auth.invite_not_pending'],
  ['withdrawing the link of a user who does not exist', 'DELETE', '/users/no-such/invite', { as: 'admin' }, 404, 'auth.user_not_found'],
  ['redeeming a link with a short password', 'POST', '/invite/redeem', { invite: true, body: { password: 'short' } }, 400, 'auth.invite_password_too_short'],
  ['redeeming a link with a password that is not valid text', 'POST', '/invite/redeem', { invite: true, body: { password: 'abcdefgh\uD800' } }, 400, 'auth.password_unusable'],
];

describe('every other refusal sends its entry', () => {
  for (const [name, method, rawPath, opts, status, key] of ROWS) {
    test(`${name}: ${status} ${key}`, async () => {
      for (const [k, v] of Object.entries(opts.env ?? {})) process.env[k] = v;
      try {
        opts.setup?.();
        const given = typeof opts.body === 'function' ? opts.body() : opts.body;
        const body = opts.invite ? { token: plantInvite(), ...given } : given;
        const token = opts.as === 'admin' ? adminToken : opts.as === 'carer' ? carerToken : undefined;
        const p = rawPath.replace(':adminSid', () => db.prepare("SELECT id FROM sessions WHERE user_id = 'u-admin'").get().id);
        const res = await api(method, p, { token, body });
        assert.equal(res.status, status, JSON.stringify(res.body));
        assert.ok(ERRORS[key], `${key} is not a catalogue entry`);
        assert.deepEqual(res.body, entry(key));
        opts.check?.();
      } finally {
        for (const k of Object.keys(opts.env ?? {})) delete process.env[k];
      }
    });
  }
});
