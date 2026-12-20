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
  const CONVERTED = ['routes/setup.js', 'routes/cameras.js', 'routes/children.js', 'routes/settings.js', 'routes/recordings.js', 'routes/timelapses.js',
    'routes/esphome.js', 'routes/push.js', 'routes/gotify.js', 'routes/ntfy.js', 'routes/pushover.js', 'routes/diagnostics.js', 'routes/remoteAccess.js',
    'routes/tailscale.js', 'lib/mediaFiles.js', 'index.js'];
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
    for (const code of Object.keys(ERRORS).filter((k) => /^(camera|child|photo|sleep|settings|recording|timelapse|esphome|push|gotify|ntfy|pushover|diagnostics|tailscale|media|http|auth)\./.test(k) && !/^http\.\d/.test(k))) {
      assert.ok(all.includes(`'${code}'`), `${code} is in the catalogue but no route sends it`);
    }
  });
});
