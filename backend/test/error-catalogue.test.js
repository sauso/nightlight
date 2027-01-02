// Translations phase 4 (issue #1282): the catalogue of server error messages (lib/errorCatalogue.js), the helper that answers with
// one (lib/apiError.js) and the server's own generic answers (middleware/errorHandler.js).
//
// THE CLAIMS, each held by a test below that fails without it:
//   * the catalogue and the browser's en.json say the same thing, key for key ("the catalogue equals en.json"): English on an
//     English screen is the server's text byte for byte, and a reworded message or a missing key cannot go unseen;
//   * a typo cannot reach a person: an unknown code, a missing param and a null param throw ("a typo throws");
//   * an answer is `{ error, code }` with the English text a client has always received, plus `params` when there are any,
//     `key` only when a legacy code rides along, and the extra fields a route adds ("the shape of an answer");
//   * the server's own answers carry a code, and a library's own exposable text does not ("the generic answers").
// Each setup answer's code and text are proved against the real route in setup-routes.test.js.
// Phase 4e (the sign-in, session and account files) adds the checks no request can make: every key those files name exists
// (a typo inside requireAuth's `try` is otherwise answered as the 401), no two share a text, the English is frozen as it
// was, and only the five machine tokens are typed out ("#1282 phase 4e" below).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EN_JSON = path.resolve(HERE, '..', '..', 'frontend', 'src', 'locales', 'en.json');

const { ERRORS, errorText, placeholdersOf } = await import('../src/lib/errorCatalogue.js');
const { apiErrorBody, sendError, sendDetailError, detailOf } = await import('../src/lib/apiError.js');
const { errorHandler } = await import('../src/middleware/errorHandler.js');

describe('#1282 phase 4: the catalogue', () => {
  test('★ the catalogue equals en.json: every entry is `error.<code>` there with the same text, and no stray `error.` key is left', () => {
    const english = JSON.parse(fs.readFileSync(EN_JSON, 'utf8'));
    const inEnglish = Object.keys(english).filter((k) => k.startsWith('error.')).map((k) => k.slice('error.'.length)).sort();
    assert.deepEqual(inEnglish, Object.keys(ERRORS).sort(), 'frontend/src/locales/en.json and lib/errorCatalogue.js hold different codes');
    for (const [code, text] of Object.entries(ERRORS)) {
      assert.equal(english[`error.${code}`], text, `error.${code} differs between en.json and the catalogue`);
    }
    assert.ok(Object.keys(ERRORS).length > 10, 'not vacuous: the catalogue has entries');
  });

  test('every text is a plain non-empty sentence whose placeholders are words', () => {
    for (const [code, text] of Object.entries(ERRORS)) {
      assert.equal(typeof text, 'string', code);
      assert.ok(text.trim() === text && text.length > 0, `${code} is empty or padded`);
      assert.ok(!/[{}]/.test(text.replace(/\{\w+\}/g, '')), `${code} has a stray brace`);
    }
  });

  test('★ a typo throws: an unknown code, a missing param and a null param', () => {
    assert.throws(() => errorText('no.such.code'), /unknown error code/);
    assert.throws(() => errorText('toString'), /unknown error code/, 'a prototype name is not a code');
    assert.throws(() => errorText('__proto__'), /unknown error code/);
    // No catalogue entry has a placeholder yet (the first areas have none), so the param rules are proved on a stand-in table.
    const table = { 'x.long': 'Too long (at most {max} characters), {who}.' };
    assert.deepEqual(placeholdersOf(table['x.long']), ['max', 'who']);
    assert.equal(errorText('x.long', { max: 120, who: 'topic' }, table), 'Too long (at most 120 characters), topic.');
    assert.throws(() => errorText('x.long', { max: 120 }, table), /needs the param "who"/);
    assert.throws(() => errorText('x.long', { max: 120, who: null }, table), /needs the param "who"/);
    assert.throws(() => errorText('x.long', undefined, table), /needs the param/);
    assert.throws(() => errorText('x.long', null, table), /needs the param "max"/, 'null params are "none", not a TypeError');
    assert.equal(errorText('http.404'), ERRORS['http.404']);
  });

  test('★ a param must survive JSON: NaN, Infinity, a Date and an object are refused, a 0 and a negative number are not', () => {
    const table = { 'x.long': 'At most {max}.' };
    for (const bad of [NaN, Infinity, -Infinity, new Date(0), {}, [], true]) {
      assert.throws(() => errorText('x.long', { max: bad }, table), /must be a string or a finite number/, String(bad));
    }
    assert.equal(errorText('x.long', { max: 0 }, table), 'At most 0.');
    assert.equal(errorText('x.long', { max: -1.5 }, table), 'At most -1.5.');
    assert.equal(errorText('x.long', { max: '' }, table), 'At most .');
  });
});

describe('#1282 phase 4: the shape of an answer', () => {
  test('★ `{ error, code }`: the English text a client always received, and the code a translation is looked up by', () => {
    assert.deepEqual(apiErrorBody('http.404'), { error: 'Not found.', code: 'http.404' });
    assert.deepEqual(apiErrorBody('NOT_READY', { extra: { missing: ['CHILD'] } }), {
      error: 'Complete the missing setup steps first.', code: 'NOT_READY', missing: ['CHILD'],
    });
  });

  test('★ a legacy code that several messages share rides along: `key` names the entry and `code` keeps its meaning', () => {
    assert.deepEqual(apiErrorBody('setup.camera_id_required', { code: 'INVALID_CAMERA' }), {
      error: 'A camera id is required.', code: 'INVALID_CAMERA', key: 'setup.camera_id_required',
    });
    // The same code as the key is not repeated.
    assert.deepEqual(apiErrorBody('INVALID_CAMERA', { code: 'INVALID_CAMERA' }), { error: 'Choose a valid camera.', code: 'INVALID_CAMERA' });
  });

  test('★ `params` ride along only when there are some, and `extra` can add fields but never replace the catalogue\'s', () => {
    const table = { 'x.long': 'At most {max}.' };
    assert.deepEqual(apiErrorBody('x.long', { params: { max: 120 }, table }), { error: 'At most 120.', code: 'x.long', params: { max: 120 } });
    // No params, empty params and a param with no value send no `params` field (a `{ a: undefined }` would serialise as `{}`).
    assert.deepEqual(apiErrorBody('http.404', { params: {} }), { error: 'Not found.', code: 'http.404' });
    assert.deepEqual(apiErrorBody('http.404', { params: { a: undefined } }), { error: 'Not found.', code: 'http.404' });
    assert.deepEqual(apiErrorBody('http.404', { params: null }), { error: 'Not found.', code: 'http.404' });
    // An `extra` that names a catalogue field is ignored for that field.
    assert.deepEqual(
      apiErrorBody('http.404', { extra: { error: 'x', code: 'y', key: 'z', params: { q: 1 }, missing: ['A'] } }),
      { error: 'Not found.', code: 'http.404', missing: ['A'] },
    );
  });

  test('sendError answers with that body and the status', () => {
    const sent = [];
    const res = { status(s) { sent.push(s); return this; }, json(b) { sent.push(b); return this; } };
    sendError(res, 409, 'STALE_VERSION');
    assert.deepEqual(sent, [409, { error: 'Setup changed. Reload and try again.', code: 'STALE_VERSION' }]);
    assert.throws(() => sendError(res, 400, 'no.such.code'), /unknown error code/);
  });
});

describe('#1282 phase 4: the generic answers', () => {
  const answer = (err, req = { method: 'GET', originalUrl: '/api/x' }) => {
    const out = {};
    const res = { headersSent: false, status(s) { out.status = s; return this; }, json(b) { out.body = b; return this; } };
    errorHandler(err, req, res, () => {});
    return out;
  };

  test('★ an unhandled error is a 500 with the server.error code and the same English text as before', () => {
    const out = answer(new Error('secret internals'));
    assert.equal(out.status, 500);
    assert.deepEqual(out.body, { error: 'Something went wrong on the server. Check the Nightlight logs for details.', code: 'server.error' });
    assert.ok(!JSON.stringify(out.body).includes('secret'));
  });

  test('★ a status the error asks for is answered with its own generic code; a status with no entry gets the 400 text under http.400', () => {
    assert.deepEqual(answer(Object.assign(new Error('x'), { status: 404 })).body, { error: 'Not found.', code: 'http.404' });
    assert.deepEqual(answer(Object.assign(new Error('x'), { status: 413 })).body, { error: 'The request is too large.', code: 'http.413' });
    const odd = answer(Object.assign(new Error('x'), { status: 429 }));
    assert.equal(odd.status, 429);
    assert.deepEqual(odd.body, { error: 'The request was not valid.', code: 'http.400' });
  });

  test('★ a library\'s own exposable text is shown as it is and carries no code', () => {
    const out = answer(Object.assign(new Error('request entity too large'), { status: 413, expose: true }));
    assert.deepEqual(out.body, { error: 'request entity too large' });
  });

  test('★ a SQLite foreign-key failure is a 409 with the db.foreign_key code', () => {
    const out = answer(Object.assign(new Error('FOREIGN KEY constraint failed'), { code: 'SQLITE_CONSTRAINT_FOREIGNKEY' }));
    assert.equal(out.status, 409);
    assert.equal(out.body.code, 'db.foreign_key');
    assert.equal(out.body.error, ERRORS['db.foreign_key']);
  });
});

describe('#1282 phase 4b: a device\'s own words, and the converted files', () => {
  const fakeRes = () => {
    const sent = [];
    return { sent, status(s) { sent.push(s); return this; }, json(b) { sent.push(b); return this; } };
  };

  test('★ what the device said is shown as it arrived with NO code; only silence gets the translated fallback', () => {
    const said = fakeRes();
    sendDetailError(said, 502, 'Login failed (401)', 'camera.restart_failed');
    assert.deepEqual(said.sent, [502, { error: 'Login failed (401)' }], 'a code here would translate the camera\'s words away');
    for (const nothing of ['', undefined, null, 5]) {
      const quiet = fakeRes();
      sendDetailError(quiet, 502, nothing, 'camera.restart_failed');
      assert.deepEqual(quiet.sent, [502, { error: 'Restart failed', code: 'camera.restart_failed' }], String(nothing));
    }
  });

  test('★ detailOf never hands errorText an undefined (a `throw "text"` or a message-less error must not become a 500)', () => {
    assert.equal(detailOf(new Error('boom')), 'boom');
    assert.equal(detailOf('plain text'), 'plain text');
    assert.equal(detailOf(undefined), '');
    assert.equal(detailOf(null), '');
    assert.equal(detailOf(new Error('')), '');
    assert.equal(errorText('camera.stream_update_failed', { detail: detailOf(undefined) }), 'Could not update stream: ');
  });

  // Grows with each slice. A file listed here answers every refusal through lib/apiError.js (so it carries a code the browser can translate); the
  // check is on tokens, so a reformat cannot break it, and it also catches the `message: { error: ... }` of a rate limiter.
  const CONVERTED = ['routes/setup.js', 'routes/cameras.js', 'routes/children.js', 'routes/naps.js', 'routes/settings.js', 'routes/recordings.js', 'routes/timelapses.js',
    'routes/esphome.js', 'routes/push.js', 'routes/gotify.js', 'routes/ntfy.js', 'routes/pushover.js', 'routes/diagnostics.js', 'routes/remoteAccess.js',
    'routes/tailscale.js', 'lib/mediaFiles.js', 'index.js',
    // Phase 4e. routes/auth.js keeps five answer objects of its own (the machine tokens), which this pattern does not see
    // (`.json(INVITE_INVALID)`); the phase 4e describe below allows exactly those five and pins each one.
    'routes/auth.js', 'middleware/auth.js', 'middleware/demoMode.js', 'middleware/whepOnlyGuard.js'];
  // `error:` anywhere in the object literal, not only as the first key: { reason: 'x', error: '...' } is still an inline message.
  const INLINE_ERROR = /\.json\(\s*\{[^}]*\berror\s*[:,}]|\bmessage\s*:\s*\{[^}]*\berror\s*:/;

  test('★ a converted file has no response that words its own error', () => {
    for (const rel of CONVERTED) {
      const code = fs.readFileSync(path.resolve(HERE, '..', 'src', rel), 'utf8').split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join('\n');
      assert.ok(!INLINE_ERROR.test(code), `${rel} answers with an inline { error: ... }: use sendError / sendDetailError / apiErrorBody (lib/apiError.js)`);
    }
    assert.ok(INLINE_ERROR.test('res.status(400).json({ error: \'x\' })') && INLINE_ERROR.test('message: { error: \'x\' }'), 'the guard itself matches what it is for');
    assert.ok(INLINE_ERROR.test('res.status(409).json({ reason: \'x\', error: \'y\' })'), 'error: is caught when it is not the first key');
    assert.ok(INLINE_ERROR.test('res.status(400).json({ error })') && INLINE_ERROR.test('.json({ error, code })'), 'the shorthand { error } is caught too (an esphome helper hid behind it)');
  });

  test('★ sendCaught answers a CatalogueError with its code and params, anything else with its bare message and no code', async () => {
    const { CatalogueError, sendCaught } = await import('../src/lib/apiError.js');
    const reply = (e) => {
      const out = {};
      const res = { status(s) { out.status = s; return this; }, json(b) { out.body = b; return this; } };
      sendCaught(res, 400, e);
      return out;
    };
    assert.deepEqual(reply(new CatalogueError('photo.too_large')), { status: 400, body: { error: ERRORS['photo.too_large'], code: 'photo.too_large' } });
    // A plain Error, even one that carries a catalogueKey that is not in the catalogue, is sent as it came: never a throw inside a handler.
    assert.deepEqual(reply(new Error('plain')), { status: 400, body: { error: 'plain' } });
    assert.deepEqual(reply(Object.assign(new Error('x'), { catalogueKey: 'no.such.code' })), { status: 400, body: { error: 'x' } });
  });

  test('★ every entry of a converted area is used by some file (an entry nothing sends is a phrase nobody will see)', () => {
    const files = [];
    const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
    walk(path.resolve(HERE, '..', 'src'));
    const all = files.filter((f) => !f.endsWith('errorCatalogue.js')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    for (const code of Object.keys(ERRORS).filter((k) => /^(camera|child|nap|photo|sleep|settings|recording|timelapse|esphome|push|gotify|ntfy|pushover|diagnostics|tailscale|media|http|auth|demo)\./.test(k) && !/^http\.\d/.test(k))) {
      assert.ok(all.includes(`'${code}'`), `${code} is in the catalogue but no route sends it`);
    }
  });
});

// Phase 4e: the sign-in, session and account answers. The routes' answers are proved against real requests in
// error-codes-phase4e.test.js; these are the checks no request can make.
describe('#1282 phase 4e: the sign-in, session and account files', () => {
  const FILES_4E = ['routes/auth.js', 'middleware/auth.js', 'middleware/demoMode.js', 'middleware/whepOnlyGuard.js'];
  const codeOf = (rel) => fs.readFileSync(path.resolve(HERE, '..', 'src', rel), 'utf8').split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join('\n');
  // The five machine tokens of routes/auth.js. NOT entries, on purpose: `error` already IS the token the invite page and
  // PairTv.jsx key on, and an open page on an older bundle must keep reading it (docs/translating.md says so).
  const TOKENS = {
    INVITE_INVALID: 'invite_invalid', INVITE_IN_PROGRESS: 'invite_in_progress', PAIR_INVALID: 'pair_invalid', PAIR_BUSY: 'pair_busy', TV_LIMIT: 'tv_limit',
  };
  // A code that is not an entry: it only rides beside one (`key`), as setup's limits send it.
  const LEGACY_CODES = new Set(['RATE_LIMITED']);
  // Anything shaped like a key: `area.name` or an UPPER_SNAKE code, in either quote.
  const KEY_LITERAL = /['"]([a-z]+\.[a-z0-9_]+|[A-Z]+(?:_[A-Z]+)+)['"]/g;
  // The first argument of every sendError / apiErrorBody that is a literal, whatever its shape (a hyphen typo is not key-shaped).
  const SENT_LITERAL = /\b(?:sendError\(\s*res\s*,\s*\d+\s*,\s*|apiErrorBody\(\s*)(['"])([^'"]*)\1/g;
  const keysIn = (rel) => {
    const src = codeOf(rel);
    return new Set([...[...src.matchAll(KEY_LITERAL)].map((m) => m[1]), ...[...src.matchAll(SENT_LITERAL)].map((m) => m[2])]);
  };
  const sentKeys = () => new Set(FILES_4E.flatMap((rel) => [...keysIn(rel)].filter((k) => !LEGACY_CODES.has(k))));

  // FAILS IF an answer object is typed out again, or a token changes shape (mutant "#1282 4e token gains a code").
  test('★ no answer object is typed out in these files except the five machine tokens, and each token is exactly `{ error: token }`', () => {
    const typedOut = /=\s*\{[^}]*\berror\s*:/g;
    for (const rel of FILES_4E) {
      const src = codeOf(rel);
      const named = [...src.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=\s*\{[^}]*\berror\s*:/g)].map((m) => m[1]).sort();
      const allowed = rel === 'routes/auth.js' ? Object.keys(TOKENS).sort() : [];
      assert.deepEqual(named, allowed, `${rel}: an answer object typed out (use sendError / apiErrorBody)`);
      assert.equal([...src.matchAll(typedOut)].length, allowed.length, `${rel}: an unnamed answer object typed out`);
    }
    const auth = codeOf('routes/auth.js');
    for (const [name, token] of Object.entries(TOKENS)) {
      assert.match(auth, new RegExp(`\\bconst\\s+${name}\\s*=\\s*\\{\\s*error\\s*:\\s*['"]${token}['"]\\s*,?\\s*\\}`), `${name} is not exactly { error: '${token}' }`);
    }
    assert.equal([...'const A = { code: 1, error: 2 };'.matchAll(typedOut)].length, 1, 'the guard sees `error:` when it is not the first key');
  });

  // FAILS ON a mistyped key (mutant "#1282 4e typo key"). Inside requireAuth's `try`, sendError's throw for an unknown key
  // lands in the `catch`, which answers the same 401 body, so no request can see the typo: only this scan can.
  test('★ every key these files name is a catalogue entry, and RATE_LIMITED is only ever a code beside one', () => {
    for (const rel of FILES_4E) {
      for (const k of keysIn(rel)) {
        if (LEGACY_CODES.has(k)) continue;
        assert.ok(Object.hasOwn(ERRORS, k), `${rel} names '${k}', which is not in the catalogue`);
      }
      const src = codeOf(rel);
      assert.equal(src.match(/['"]RATE_LIMITED['"]/g)?.length ?? 0, src.match(/\bcode\s*:\s*['"]RATE_LIMITED['"]/g)?.length ?? 0, `${rel}: RATE_LIMITED outside a \`code:\``);
    }
    // The scan itself: it sees both key shapes and a non-key-shaped literal handed to sendError.
    const probe = "sendError(res, 401, 'auth.sesion-invalid'); x = 'auth.x_y'; y = 'ACCOUNT_DISABLED'; z = 'auth';";
    assert.deepEqual([...probe.matchAll(KEY_LITERAL)].map((m) => m[1]), ['auth.x_y', 'ACCOUNT_DISABLED']);
    assert.deepEqual([...probe.matchAll(SENT_LITERAL)].map((m) => m[2]), ['auth.sesion-invalid']);
    assert.ok(sentKeys().has('auth.session_invalid') && sentKeys().has('DEMO_READ_ONLY'), 'the scan reads the files');
  });

  // FAILS IF one limiter answers with a body of its own (mutant: perClientLimiter or setupLimiter with another message, which tells a
  // guesser WHICH limit stopped them), or a `code:` option splits a group of answers that share one text (a code the English did not
  // carry is an enumeration signal; the unique-text test compares keys, not codes). Found by the Opus review of #1330 (no request test
  // pinned perClientLimiter's or setupLimiter's body, and nothing stopped `{ code: 'ACCOUNT_DISABLED' }` on a shared refusal).
  test('★ every limiter in routes/auth.js sends the one shared body, and RATE_LIMITED is the only `code:` option these files use', () => {
    const auth = codeOf('routes/auth.js');
    const limiters = auth.match(/\brateLimit\(\{/g)?.length ?? 0;
    const messages = [...auth.matchAll(/\bmessage:\s*([^\n]*)/g)].map((m) => m[1].trim());
    assert.ok(limiters >= 10, `the scan found ${limiters} limiters`);
    assert.equal(messages.length, limiters, 'every limiter names its body, and nothing else in the file is a `message:`');
    const shared = messages.filter((m) => m === 'limiterMessage,');
    const demo = messages.filter((m) => m === "apiErrorBody('auth.demo_sign_ins_limited', { code: 'RATE_LIMITED' }),");
    assert.equal(shared.length + demo.length, limiters, `a limiter has a body of its own: ${JSON.stringify(messages)}`);
    assert.equal(demo.length, 1, 'the demo sign-in limiter is the only limiter with its own entry (a different limit, not a guessing bound)');
    assert.match(auth, /const limiterMessage = apiErrorBody\('auth\.too_many_attempts', \{ code: 'RATE_LIMITED' \}\);/);
    for (const rel of FILES_4E) {
      const options = [...codeOf(rel).matchAll(/\bcode\s*:\s*([^,}\n]*)/g)].map((m) => m[1].trim());
      assert.deepEqual(options.filter((o) => o !== "'RATE_LIMITED'"), [], `${rel}: a \`code:\` option other than RATE_LIMITED`);
    }
    // The scan itself: it would see a split code, in either quote.
    assert.deepEqual([...'sendError(res, 400, "auth.x", { code: "ACCOUNT_DISABLED" })'.matchAll(/\bcode\s*:\s*([^,}\n]*)/g)].map((m) => m[1].trim()), ['"ACCOUNT_DISABLED"']);
  });

  // FAILS IF two keys these files send share a text: the code would then tell apart two answers the text never did (the
  // enumeration contract; a fixture for each pair is in error-codes-phase4e.test.js).
  test('★ no two entries these files send share an English text', () => {
    const byText = new Map();
    for (const k of sentKeys()) {
      const other = byText.get(ERRORS[k]);
      assert.equal(other, undefined, `'${k}' and '${other}' share the text "${ERRORS[k]}": one text, one code`);
      byText.set(ERRORS[k], k);
    }
  });

  // FAILS IF an entry is reworded. Copied from origin/dev (fbe21ceb) before the conversion: each is the literal the route
  // sent. A new key these files send must be added here with the text it replaces, or the second assertion fails.
  // auth.field_not_text was the template `${bad} must be text.`; auth.password_unusable was passwordHash's message.
  const FROZEN = {
    ACCOUNT_DISABLED: 'This account is disabled. Ask an admin.',
    DEMO_READ_ONLY: 'This is a read-only public demo - that action is disabled here.',
    TV_SESSION_RESTRICTED: 'This TV sign-in can only show the live cameras.',
    'auth.admin_required': 'Admin access required',
    'auth.cannot_disable_self': "You can't disable your own account",
    'auth.cannot_remove_self': "You can't remove your own account",
    'auth.current_password_wrong': 'Current password is incorrect',
    'auth.demo_full': 'The demo is full - try again in a few minutes.',
    'auth.demo_guest_unavailable': 'Demo guest is not available',
    'auth.demo_sign_ins_limited': 'Too many demo sign-ins - please wait a few minutes and try again.',
    'auth.disabled_flag_invalid': 'disabled must be true or false.',
    'auth.field_not_text': '{field} must be text.',
    'auth.invite_caregiver_only': 'An invite can only create a caregiver account. Create an admin with a password.',
    'auth.invite_not_pending': 'Only a caregiver account that has not chosen its password yet can be sent a new invite.',
    'auth.invite_password_conflict': 'Send either a password or invite: true, not both.',
    'auth.invite_password_too_short': 'Choose a password of at least 8 characters',
    'auth.label_not_text': 'label must be text.',
    'auth.last_admin': 'This is the only admin account. Make another account an admin first, then change this one.',
    'auth.mfa_already_on': 'Two-factor is already on.',
    'auth.mfa_already_on_reenrol': 'Two-factor is already on. Turn it off first to re-enrol.',
    'auth.mfa_code_mismatch': "That code didn't match — check your authenticator app and try again.",
    'auth.mfa_code_wrong': 'Incorrect code',
    'auth.mfa_setup_cancelled': "Too many wrong codes, so this set-up was cancelled. Choose Continue set-up or Start over to get a new key (also check your phone's clock).",
    'auth.mfa_setup_changed': 'The set-up was changed meanwhile, on this or another device. Try again.',
    'auth.mfa_setup_first': 'Start setup first.',
    'auth.mfa_step_expired': 'This verification step expired — please sign in again.',
    'auth.mfa_token_invalid': 'Invalid verification token',
    'auth.names_not_text': 'First and last name must be text',
    'auth.new_password_too_short': 'New password must be at least 8 characters',
    'auth.not_allowed': 'Not allowed',
    'auth.not_authenticated': 'Not authenticated',
    'auth.password_too_short': 'Password must be at least 8 characters',
    'auth.password_unusable': 'That password contains characters that cannot be used',
    'auth.password_wrong': 'Password is incorrect',
    'auth.pending_cannot_be_admin': 'This account has not chosen its password yet, so it cannot be an admin. Set a password for it in the same change, or wait until the invite is used.',
    'auth.session_invalid': 'Invalid or expired session',
    'auth.session_not_found': 'Session not found',
    'auth.setup_already_completed': 'Setup already completed',
    'auth.setup_from_home_network': 'Finish setup from a device on your home network, not through Tailscale.',
    'auth.too_many_attempts': 'Too many attempts - please wait a few minutes and try again.',
    'auth.tv_flag_invalid': 'tv must be true or false.',
    'auth.user_not_found': 'User not found',
    'auth.username_empty': 'Username cannot be empty',
    'auth.username_password_required': 'Username and an 8+ character password are required',
    'auth.username_required': 'A username is required',
    'auth.username_taken': 'That username is already taken',
    'auth.wrong_credentials': 'Incorrect username or password',
    'demo.rate_limited': 'Too many demo requests - please wait a moment and try again.',
    'http.unsupported_request': 'Unsupported request for this endpoint.',
    'settings.language_unavailable': 'That language is not available',
  };

  test('★ the English is what these answers said before the conversion, word for word', async () => {
    for (const [k, text] of Object.entries(FROZEN)) assert.equal(ERRORS[k], text, `${k} was reworded`);
    for (const k of sentKeys()) assert.ok(Object.hasOwn(FROZEN, k), `${k} is sent by a 4e file but its old English is not frozen here`);
    // The hash's own refusal (PasswordUnusable) still carries passwordHash's message: the two must stay one text.
    const { UNUSABLE_PASSWORD_MESSAGE } = await import('../src/lib/passwordHash.js');
    assert.equal(UNUSABLE_PASSWORD_MESSAGE, ERRORS['auth.password_unusable']);
  });
});
