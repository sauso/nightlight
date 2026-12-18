// demoGuard is the only thing standing between "read-only public demo" and "public admin access
// to a real running app" once the demo account is admin (see docs/demo-mode.md and
// middleware/demoMode.js's own comments for the full context). Two invariants matter more than
// the rest, both found only by adversarial design review, not by the original design:
//
//   1. GET is not automatically safe. GET /children/:id/sleep/:date?store=1 performs a real
//      database write (computeAndStoreNight) — the server side of the admin "Recompute this
//      night" feature. A test suite that only tried mutating verbs would never have caught this.
//   2. The mutation allowlist must be EXACT-ROUTE, not a /api/auth prefix allow — that prefix
//      also covers password change, MFA enrolment and user CRUD, all of which must stay blocked
//      even though the demo account is admin and could otherwise reach every one of them.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mountRouter, call } from './helpers/harness.js';

const { demoGuard, isDemoModeActive } = await import('../src/middleware/demoMode.js');
const { Router } = await import('express');

let server;
let hits;

before(async () => {
  const router = Router();
  const record = (name) => (_req, res) => {
    hits[name] = (hits[name] || 0) + 1;
    res.json({ hit: name });
  };

  router.post('/api/auth/login', record('login'));
  router.post('/api/auth/login/mfa', record('login-mfa'));
  router.post('/api/auth/logout', record('logout'));
  router.post('/api/auth/media-token', record('media-token'));
  router.post('/api/auth/setup', record('setup')); // real route, same prefix, NOT allowlisted
  router.get('/api/setup', record('get-setup'));
  router.patch('/api/setup/progress', record('setup-progress'));
  router.post('/api/setup/monitor-tests', record('setup-test'));
  router.post('/api/setup/monitor-tests/:id/confirm', record('setup-confirm'));
  router.post('/api/setup/complete', record('setup-complete'));
  router.put('/api/auth/me/password', record('change-password'));
  // #1282: PUT /me now also sets a person's language. Not on the allowlist: every demo visitor signs in as the same
  // guest, so one visitor's language would become the next one's.
  router.put('/api/auth/me', record('put-me'));
  router.delete('/api/cameras/cam-1', record('delete-cam'));
  router.put('/api/settings', record('put-settings'));
  router.get('/api/diagnostics', record('diagnostics'));
  router.get('/api/remote-access', record('remote-access'));
  router.get('/api/remote-access/tailscale', record('tailscale-get'));
  router.put('/api/remote-access/tailscale', record('tailscale-put'));
  router.get('/api/logs', record('logs'));
  router.delete('/api/logs', record('delete-logs'));
  router.get('/api/auth/sessions', record('sessions'));
  router.get('/api/auth/sessions/all', record('sessions-all'));
  router.get('/api/children/:id/sleep/:date', (req, res) => {
    // Mirrors the real route's shape closely enough to test the guard: only reports a "store"
    // hit when the query flag the real handler treats as a write is present.
    if (req.query.store === '1') hits.store = (hits.store || 0) + 1;
    else if (req.query.stored === '1') hits.stored = (hits.stored || 0) + 1;
    else hits['sleep-read'] = (hits['sleep-read'] || 0) + 1;
    res.json({ ok: true });
  });
  router.get('/api/cameras', record('list-cameras'));
  router.get('/api/cameras/discover/:scanId', record('discovery-get'));
  router.post('/api/cameras/discover', record('discovery-post'));
  router.get('/api/cameras/clips/protected', record('protected-clips'));
  router.put('/api/cameras/alerts/:id/protected', record('protect-alert'));
  router.put('/api/recordings/:id/protected', record('protect-wake'));
  router.get('/api/health', record('health'));
  // #1094: the caregiver invite routes. Not on the allowlist: the demo's shared admin must not mint links into
  // accounts, and the public check/redeem have nothing to do on a demo.
  router.post('/api/auth/users/:id/invite', record('invite-reissue'));
  router.delete('/api/auth/users/:id/invite', record('invite-revoke'));
  router.post('/api/auth/invite/check', record('invite-check'));
  router.post('/api/auth/invite/redeem', record('invite-redeem'));
  router.post('/api/auth/users', record('create-user'));
  // #1233: disabling or re-enabling an account. Not on the allowlist: the demo's shared admin must not lock others out.
  router.put('/api/auth/users/:id/disabled', record('disable-user'));
  // #1237: signing in a TV by code. Not on the allowlist: a demo visitor signs in as the shared admin, and a pairing would
  // hand some other device a session of that account that outlives the visit.
  for (const step of ['start', 'poll', 'pending', 'approve', 'deny']) router.post(`/api/auth/device/${step}`, record(`device-${step}`));

  // Mounted at '/' with demoGuard as global middleware, matching index.js's real registration
  // order (after express.json(), before every router) rather than nesting demoGuard inside a
  // sub-router, which would rebase req.path and defeat the exact-path assertions below.
  server = await mountRouter('/', router, { middleware: [demoGuard] });
});

after(async () => {
  await server?.close();
});

test('#967 demo blocks tunnel status and enable', async () => {
  process.env.DEMO_MODE = 'true';
  assert.equal((await call(`${server.url}/api/remote-access/tailscale`)).status, 403);
  assert.equal((await call(`${server.url}/api/remote-access/tailscale`, { method: 'PUT', body: { enabled: true } })).status, 403);
  assert.equal(hits['tailscale-get'], undefined);
  assert.equal(hits['tailscale-put'], undefined);
});

beforeEach(() => {
  hits = {};
  delete process.env.DEMO_MODE;
});

describe('isDemoModeActive', () => {
  test('is true only for the exact string "true"', () => {
    process.env.DEMO_MODE = 'true';
    assert.equal(isDemoModeActive(), true);
  });

  test('is false when unset, "false", "1", or differently cased', () => {
    delete process.env.DEMO_MODE;
    assert.equal(isDemoModeActive(), false);
    for (const v of ['false', '1', 'TRUE', 'yes']) {
      process.env.DEMO_MODE = v;
      assert.equal(isDemoModeActive(), false);
    }
  });
});

describe('demoGuard — DEMO_MODE off is a true no-op', () => {
  test('unset: a normally-blocked mutation reaches its real handler', async () => {
    const res = await call(`${server.url}/api/cameras/cam-1`, { method: 'DELETE' });
    assert.equal(res.status, 200);
    assert.equal(hits['delete-cam'], 1);
  });

  test('explicit "false" (not just absent) also reaches the real handler', async () => {
    process.env.DEMO_MODE = 'false';
    const res = await call(`${server.url}/api/cameras/cam-1`, { method: 'DELETE' });
    assert.equal(res.status, 200);
    assert.equal(hits['delete-cam'], 1);
  });

  test('unset: the blocked-when-active GETs reach their real handlers', async () => {
    const res = await call(`${server.url}/api/diagnostics`);
    assert.equal(res.status, 200);
    assert.equal(hits.diagnostics, 1);
  });
});

describe('demoGuard — DEMO_MODE=true, mutation allowlist', () => {
  beforeEach(() => { process.env.DEMO_MODE = 'true'; });

  test('POST /api/auth/login passes through', async () => {
    const res = await call(`${server.url}/api/auth/login`, { method: 'POST' });
    assert.equal(res.status, 200);
    assert.equal(hits.login, 1);
  });

  test('POST /api/auth/login/mfa passes through', async () => {
    const res = await call(`${server.url}/api/auth/login/mfa`, { method: 'POST' });
    assert.equal(res.status, 200);
    assert.equal(hits['login-mfa'], 1);
  });

  test('POST /api/auth/logout passes through', async () => {
    const res = await call(`${server.url}/api/auth/logout`, { method: 'POST' });
    assert.equal(res.status, 200);
    assert.equal(hits.logout, 1);
  });

  test('POST /api/auth/media-token passes through (found missing in design review)', async () => {
    const res = await call(`${server.url}/api/auth/media-token`, { method: 'POST' });
    assert.equal(res.status, 200);
    assert.equal(hits['media-token'], 1);
  });

  test('POST /api/auth/setup — same prefix, NOT allowlisted — is blocked, handler never invoked', async () => {
    const res = await call(`${server.url}/api/auth/setup`, { method: 'POST' });
    assert.equal(res.status, 403);
    assert.match(res.body.error, /read-only public demo/);
    assert.equal(hits.setup, undefined);
  });

  test('PUT /api/auth/me/password is blocked despite admin role having access in real life', async () => {
    const res = await call(`${server.url}/api/auth/me/password`, { method: 'PUT' });
    assert.equal(res.status, 403);
    assert.equal(hits['change-password'], undefined);
  });

  // A GUARD, not a regression test: PUT /me was already an unlisted mutation before #1282. Kept because adding it to
  // MUTATION_ALLOWLIST (say, "let visitors try the language setting") would let one visitor set the shared guest's
  // language for everyone after them, and that must fail here.
  test('#1282 PUT /api/auth/me (names, photo, language) is blocked, handler never invoked', async () => {
    const res = await call(`${server.url}/api/auth/me`, { method: 'PUT', body: { language: 'en' } });
    assert.equal(res.status, 403);
    assert.equal(hits['put-me'], undefined);
  });

  test('a generic DELETE elsewhere in the app is blocked, handler never invoked', async () => {
    const res = await call(`${server.url}/api/cameras/cam-1`, { method: 'DELETE' });
    assert.equal(res.status, 403);
    assert.equal(hits['delete-cam'], undefined);
  });

  test('a generic PUT elsewhere in the app is blocked, handler never invoked', async () => {
    const res = await call(`${server.url}/api/settings`, { method: 'PUT' });
    assert.equal(res.status, 403);
    assert.equal(hits['put-settings'], undefined);
  });

  test('a mutation to a path with no route registered anywhere gets 403, not 404', async () => {
    const res = await call(`${server.url}/api/totally-made-up`, { method: 'POST' });
    assert.equal(res.status, 403);
  });

  // A GUARD, not a regression test: these are blocked by the default rule (an unlisted mutation), so this passes before
  // and after #1094. It is kept because adding any of them to MUTATION_ALLOWLIST (say, to "let demo visitors try the
  // invite page") would hand the public a way to mint accounts on the demo, and that must fail here.
  test('#1094: making, re-issuing, revoking, checking and redeeming an invite are all blocked, handlers never invoked', async () => {
    const cases = [
      ['POST', '/api/auth/users', 'create-user', { username: 'x', invite: true }],
      ['POST', '/api/auth/users/u-1/invite', 'invite-reissue'],
      ['DELETE', '/api/auth/users/u-1/invite', 'invite-revoke'],
      ['POST', '/api/auth/invite/check', 'invite-check', { token: 'x'.repeat(43) }],
      ['POST', '/api/auth/invite/redeem', 'invite-redeem', { token: 'x'.repeat(43), password: 'long-enough-1' }],
    ];
    for (const [method, path, hit, body] of cases) {
      const res = await call(`${server.url}${path}`, { method, body });
      assert.equal(res.status, 403, `${method} ${path} was not blocked`);
      assert.match(res.body.error, /read-only public demo/);
      assert.equal(hits[hit], undefined, `${method} ${path} reached its handler`);
    }
  });

  // The same kind of GUARD (#1233): blocked by the default rule today. Adding it to the allowlist would let any demo
  // visitor, who signs in as the shared admin, disable the demo account for everyone else.
  test('#1233: disabling or enabling an account is blocked, handler never invoked', async () => {
    for (const disabled of [true, false]) {
      const res = await call(`${server.url}/api/auth/users/u-1/disabled`, { method: 'PUT', body: { disabled } });
      assert.equal(res.status, 403, `disabled: ${disabled} was not blocked`);
      assert.match(res.body.error, /read-only public demo/);
    }
    assert.equal(hits['disable-user'], undefined, 'the disable route reached its handler');
  });

  // The same kind of GUARD (#1237): all five pairing routes are POSTs, so the default rule blocks them (design §5: no
  // GET blocklist entry is needed, the approval page's lookup is a POST too). On the allowlist, any visitor could pair a
  // device of their own as the demo's shared admin, and that TV session would outlive the visit.
  test('#1237: every TV pairing route is blocked, handlers never invoked', async () => {
    for (const step of ['start', 'poll', 'pending', 'approve', 'deny']) {
      const res = await call(`${server.url}/api/auth/device/${step}`, { method: 'POST', body: { user_code: 'BCDFGHJK', device_code: 'x'.repeat(43) } });
      assert.equal(res.status, 403, `${step} was not blocked`);
      assert.match(res.body.error, /read-only public demo/);
      assert.equal(hits[`device-${step}`], undefined, `${step} reached its handler`);
    }
  });
});

describe('demoGuard — DEMO_MODE=true, the one GET that mutates', () => {
  beforeEach(() => { process.env.DEMO_MODE = 'true'; });

  test('GET .../sleep/:date?store=1 is blocked, handler never records a store hit', async () => {
    const res = await call(`${server.url}/api/children/c1/sleep/2026-01-01?store=1`);
    assert.equal(res.status, 403);
    assert.equal(hits.store, undefined);
  });

  test('the same path WITHOUT ?store=1 passes through normally', async () => {
    const res = await call(`${server.url}/api/children/c1/sleep/2026-01-01`);
    assert.equal(res.status, 200);
    assert.equal(hits['sleep-read'], 1);
  });

  test('the read-only sibling ?stored=1 passes through normally', async () => {
    const res = await call(`${server.url}/api/children/c1/sleep/2026-01-01?stored=1`);
    assert.equal(res.status, 200);
    assert.equal(hits.stored, 1);
  });

  // Regression test for a real bug found by adversarial review: an earlier normalize() only
  // stripped a TRAILING slash, so an INTERNAL double slash reached the real handler (Express
  // collapses it when routing) while failing to match this regex (which never saw it collapsed) —
  // reproduced against a real router/DB and confirmed a night could actually be written this way.
  test('an internal double slash cannot bypass the block (regression)', async () => {
    const res = await call(`${server.url}/api/children//c1/sleep/2026-01-01?store=1`);
    assert.equal(res.status, 403);
    assert.equal(hits.store, undefined);
  });

  test('HEAD to the same store=1 path is blocked too, not just GET', async () => {
    const res = await call(`${server.url}/api/children/c1/sleep/2026-01-01?store=1`, { method: 'HEAD' });
    assert.equal(res.status, 403);
    assert.equal(hits.store, undefined);
  });

  // Discriminates RECOMPUTE_STORE_PATH's [^/]+ from a looser .+ — an extra unexpected segment
  // between "children" and "sleep" must NOT match (no route exists there either, so this should
  // 404 via Express's own routing, never a demoGuard 403 — proving the regex didn't over-match it).
  test('an extra path segment does not falsely match the recompute-write pattern', async () => {
    const res = await call(`${server.url}/api/children/c1/extra/sleep/2026-01-01?store=1`);
    assert.equal(res.status, 404);
  });
});

describe('demoGuard — DEMO_MODE=true, blocked GETs (server internals / cross-visitor data)', () => {
  beforeEach(() => { process.env.DEMO_MODE = 'true'; });

  test('GET /api/diagnostics is blocked, handler never invoked', async () => {
    const res = await call(`${server.url}/api/diagnostics`);
    assert.equal(res.status, 403);
    assert.equal(hits.diagnostics, undefined);
  });

  test('camera discovery GET and POST are blocked before LAN addresses are exposed', async () => {
    assert.equal((await call(`${server.url}/api/cameras/discover/scan-1`)).status, 403);
    assert.equal((await call(`${server.url}/api/cameras/discover`, { method: 'POST' })).status, 403);
    assert.equal(hits['discovery-get'], undefined);
    assert.equal(hits['discovery-post'], undefined);
  });

  test('GET /api/remote-access is blocked, handler never invoked', async () => {
    const res = await call(`${server.url}/api/remote-access`);
    assert.equal(res.status, 403);
    assert.equal(hits['remote-access'], undefined);
  });

  test('HEAD /api/remote-access is blocked before the GET handler', async () => {
    const res = await call(`${server.url}/api/remote-access`, { method: 'HEAD' });
    assert.equal(res.status, 403);
    assert.equal(hits['remote-access'], undefined);
  });

  test('GET /api/logs is blocked, handler never invoked', async () => {
    const res = await call(`${server.url}/api/logs`);
    assert.equal(res.status, 403);
    assert.equal(hits.logs, undefined);
  });

  test('DELETE /api/logs is separately blocked via the generic mutation rule', async () => {
    const res = await call(`${server.url}/api/logs`, { method: 'DELETE' });
    assert.equal(res.status, 403);
    assert.equal(hits['delete-logs'], undefined);
  });

  test('GET /api/auth/sessions is blocked — one shared login must not leak cross-visitor data', async () => {
    const res = await call(`${server.url}/api/auth/sessions`);
    assert.equal(res.status, 403);
    assert.equal(hits.sessions, undefined);
  });

  // Regression test — see the matching one in the "one GET that mutates" block above for the full
  // story: an earlier normalize() only stripped a TRAILING slash, so this internal double slash
  // reached the real handler while failing to match GET_BLOCKLIST.
  test('an internal double slash cannot bypass the sessions block (regression)', async () => {
    const res = await call(`${server.url}/api/auth//sessions`);
    assert.equal(res.status, 403);
    assert.equal(hits.sessions, undefined);
  });

  test('GET /api/auth/sessions/all is blocked', async () => {
    const res = await call(`${server.url}/api/auth/sessions/all`);
    assert.equal(res.status, 403);
    assert.equal(hits['sessions-all'], undefined);
  });

  test('HEAD /api/diagnostics is blocked too, not just GET', async () => {
    const res = await call(`${server.url}/api/diagnostics`, { method: 'HEAD' });
    assert.equal(res.status, 403);
    assert.equal(hits.diagnostics, undefined);
  });
});

describe('demoGuard — DEMO_MODE=true, ordinary reads pass through', () => {
  beforeEach(() => { process.env.DEMO_MODE = 'true'; });

  test('setup can be read, but every setup write is blocked before its handler', async () => {
    // WHY #941: a demo visitor is an admin, so the global write guard is essential.
    assert.equal((await call(`${server.url}/api/setup`)).status, 200);
    assert.equal(hits['get-setup'], 1);
    for (const [path, method] of [
      ['/api/setup/progress', 'PATCH'], ['/api/setup/monitor-tests', 'POST'],
      ['/api/setup/monitor-tests/anything/confirm', 'POST'], ['/api/setup/complete', 'POST'],
    ]) assert.equal((await call(`${server.url}${path}`, { method })).status, 403);
    for (const key of ['setup-progress', 'setup-test', 'setup-confirm', 'setup-complete']) assert.equal(hits[key], undefined);
  });

  test('an unrelated GET passes through', async () => {
    const res = await call(`${server.url}/api/cameras`);
    assert.equal(res.status, 200);
    assert.equal(hits['list-cameras'], 1);
  });

  test('GET /api/health passes through', async () => {
    const res = await call(`${server.url}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(hits.health, 1);
  });

  test('protected clip list is a read, while both protect writes are blocked', async () => {
    assert.equal((await call(`${server.url}/api/cameras/clips/protected`)).status, 200);
    assert.equal(hits['protected-clips'], 1);
    assert.equal((await call(`${server.url}/api/cameras/alerts/1/protected`, { method: 'PUT' })).status, 403);
    assert.equal((await call(`${server.url}/api/recordings/1/protected`, { method: 'PUT' })).status, 403);
    assert.equal(hits['protect-alert'], undefined);
    assert.equal(hits['protect-wake'], undefined);
  });
});

describe('demoGuard — DEMO_MODE=true, query strings cannot bypass or falsely trigger the guard', () => {
  beforeEach(() => { process.env.DEMO_MODE = 'true'; });

  test('an allowlisted POST with an extra query string still passes (req.path, not req.originalUrl)', async () => {
    const res = await call(`${server.url}/api/auth/login?foo=bar`, { method: 'POST' });
    assert.equal(res.status, 200);
    assert.equal(hits.login, 1);
  });

  test('a blocked GET with a query string appended is still blocked, not bypassed', async () => {
    const res = await call(`${server.url}/api/diagnostics?x=1`);
    assert.equal(res.status, 403);
    assert.equal(hits.diagnostics, undefined);
  });
});

describe('demoGuard — DEMO_MODE=true, trailing slash / case / double-slash cannot bypass a blocked GET', () => {
  beforeEach(() => { process.env.DEMO_MODE = 'true'; });

  const variants = ['/api/diagnostics/', '/api/diagnostics//', '/API/DIAGNOSTICS', '/Api/Diagnostics'];
  for (const variant of variants) {
    test(`${variant} is still blocked`, async () => {
      const res = await call(`${server.url}${variant}`);
      assert.equal(res.status, 403);
      assert.equal(hits.diagnostics, undefined);
    });
  }
});
