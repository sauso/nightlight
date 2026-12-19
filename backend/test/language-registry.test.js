// The list of languages and the one rule that reads a language value (issue #1282, translations phase 0):
// backend/src/locales/languages.json, its twin frontend/src/locales/languages.json, and lib/languages.js.
//
// THE CLAIMS, each held by a test below that fails without it (mutants: scripts/mutants.json, labels "#1282 ..."):
//   * the two registry files are deeply EQUAL, every field (the image cannot share one file: the server ships only
//     backend/src, the browser only the built frontend), and every listed language has its word file;
//   * each entry is well formed: a canonical, unique code; status complete|partial; dir ltr|rtl; pdf a boolean; and
//     English is listed and complete, because every fallback ends there;
//   * knownLanguage accepts only registry codes, canonicalised ('EN', ' en ', 'en-GB' -> 'en'), refuses every hostile or
//     malformed value without throwing, matches exactly before it drops a region ('fr-CA' finds 'fr', but a listed
//     'fr-CA' wins), and refuses a value longer than its cap before Intl parses it;
//   * resolveLanguage is user -> household -> en, each step checked again, so a bad stored value falls through.
// The route behaviour (PUT /me, PUT /settings, what each answer carries, the migration) is language-setting.test.js.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_FILE = path.resolve(HERE, '..', 'src', 'locales', 'languages.json');
const FRONTEND_LOCALES = path.resolve(HERE, '..', '..', 'frontend', 'src', 'locales');
const FRONTEND_FILE = path.join(FRONTEND_LOCALES, 'languages.json');

const { LANGUAGES, DEFAULT_LANGUAGE, knownLanguage, resolveLanguage } = await import('../src/lib/languages.js');

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const FIELDS = ['code', 'dir', 'maintainer', 'name', 'pdf', 'status'];

describe('#1282 the registry', () => {
  test('★ #1282 the server and frontend registry files are deeply equal, every field', () => {
    const server = readJson(SERVER_FILE);
    const frontend = readJson(FRONTEND_FILE);
    assert.ok(Array.isArray(server) && server.length >= 1, 'the server registry is not a list of languages');
    assert.deepEqual(frontend, server, 'frontend/src/locales/languages.json and backend/src/locales/languages.json differ');
    // And what the module serves is that file, not a copy of its own.
    assert.deepEqual(LANGUAGES, server);
  });

  test('★ #1282 every entry is well formed: canonical unique code, known status and dir, boolean pdf, named', () => {
    const codes = new Set();
    for (const entry of LANGUAGES) {
      assert.deepEqual(Object.keys(entry).sort(), FIELDS, `${entry.code}: fields`);
      assert.equal(typeof entry.code, 'string');
      // Canonical, so knownLanguage (which canonicalises what it is given before comparing) can ever match it.
      assert.equal(Intl.getCanonicalLocales(entry.code)[0], entry.code, `${entry.code} is not in canonical form`);
      assert.ok(!codes.has(entry.code), `${entry.code} is listed twice`);
      codes.add(entry.code);
      assert.ok(['complete', 'partial'].includes(entry.status), `${entry.code}: status ${entry.status}`);
      assert.ok(['ltr', 'rtl'].includes(entry.dir), `${entry.code}: dir ${entry.dir}`);
      assert.equal(typeof entry.pdf, 'boolean', `${entry.code}: pdf`);
      assert.ok(typeof entry.name === 'string' && entry.name.trim(), `${entry.code}: name`);
      assert.ok(typeof entry.maintainer === 'string' && entry.maintainer.trim(), `${entry.code}: maintainer`);
    }
    const english = LANGUAGES.find((e) => e.code === DEFAULT_LANGUAGE);
    assert.ok(english, 'English is not listed, and every fallback ends at it');
    assert.equal(english.status, 'complete');
  });

  test('★ #1282 every listed language has its word file in frontend/src/locales, a JSON object', () => {
    // The loader (frontend/src/lib/i18n.js) can only load a file Vite saw at build time; a listed language without
    // one would quietly show English. With only English listed in phase 0 this guards the next language added.
    for (const { code } of LANGUAGES) {
      const file = path.join(FRONTEND_LOCALES, `${code}.json`);
      assert.ok(fs.existsSync(file), `${code} is listed but ${path.relative(path.resolve(HERE, '..', '..'), file)} does not exist`);
      const words = readJson(file);
      assert.ok(words !== null && typeof words === 'object' && !Array.isArray(words), `${code}.json is not an object of phrases`);
    }
  });

  test('#1282 lists English and French (a language is listed only together with its word file)', () => {
    assert.deepEqual(LANGUAGES.map((e) => e.code), ['en', 'fr']);
  });
});

describe('#1282 knownLanguage', () => {
  test('★ #1282 a listed code, in any case, trimmed, or with a region or extension, is the registry code', () => {
    for (const value of ['en', 'EN', ' en ', 'en-GB', 'en-gb', 'EN-us', 'en-US-u-hc-h12', 'en-Latn-AU']) {
      assert.equal(knownLanguage(value), 'en', JSON.stringify(value));
    }
  });

  test('#1282 French is listed: its regional spellings are read as fr, and a person or household can be set to it', () => {
    for (const value of ['fr', 'FR', ' fr ', 'fr-CA', 'fr-be']) {
      assert.equal(knownLanguage(value), 'fr', JSON.stringify(value));
    }
    assert.equal(resolveLanguage({ user: 'fr' }), 'fr');
    assert.equal(resolveLanguage({ user: null, household: 'fr' }), 'fr');
    assert.equal(resolveLanguage({ user: 'en', household: 'fr' }), 'en');
  });

  test('★ #1282 a well-formed code that is not listed is null (Polish is not listed)', () => {
    for (const value of ['pl', 'pl-PL', 'de', 'zh-Hant-TW', 'toString', 'valueOf']) {
      assert.equal(knownLanguage(value), null, JSON.stringify(value));
    }
  });

  test('★ #1282 hostile and malformed values are null, never thrown, never coerced', () => {
    const hostile = [
      undefined, null, 0, 1, true, NaN, ['en'], { code: 'en' }, { toString: () => 'en' }, () => 'en', Symbol('en'),
      '', '   ', '__proto__', 'constructor', 'hasOwnProperty', '../x', 'en/../../etc', '..\\en', 'en\u0000', 'en_GB',
      'en--GB', 'en-', '-en', 'e', '1234', 'en GB', 'a'.repeat(10_000), `en-${'x'.repeat(10_000)}`,
    ];
    for (const value of hostile) {
      let answer;
      assert.doesNotThrow(() => { answer = knownLanguage(value); }, `threw on ${String(value).slice(0, 40)}`);
      assert.equal(answer, null, `${typeof value} ${String(value).slice(0, 40)} was accepted as ${answer}`);
    }
  });

  test('#1282 the length cap: a well-formed tag of 64 characters is read, one of 65 is refused before Intl parses it', () => {
    // 'en-x-' then private-use subtags of 8: well formed at any length, so only the cap can refuse it.
    const tagOf = (length) => {
      let tag = 'en-x';
      while (tag.length + 9 <= length) tag += '-aaaaaaaa';
      const left = length - tag.length - 1;
      return left > 0 ? `${tag}-${'b'.repeat(left)}` : tag;
    };
    const atCap = tagOf(64);
    const overCap = tagOf(65);
    assert.equal(atCap.length, 64);
    assert.equal(overCap.length, 65);
    assert.doesNotThrow(() => Intl.getCanonicalLocales(overCap), 'the over-cap fixture must be well formed, or the cap is untested');
    assert.equal(knownLanguage(atCap), 'en');
    assert.equal(knownLanguage(overCap), null);
  });

  test('★ #1282 the region is dropped only when the exact code is not listed: fr-CA finds fr, a listed fr-CA wins', () => {
    const french = [{ code: 'en' }, { code: 'fr' }];
    assert.equal(knownLanguage('fr-CA', french), 'fr');
    assert.equal(knownLanguage('FR-ca', french), 'fr');
    assert.equal(knownLanguage('fr', french), 'fr');
    // Listed after 'fr' on purpose, so the answer cannot come from the registry's order.
    const canadian = [{ code: 'fr' }, { code: 'fr-CA' }];
    assert.equal(knownLanguage('fr-CA', canadian), 'fr-CA');
    assert.equal(knownLanguage('fr-ca', canadian), 'fr-CA');
    assert.equal(knownLanguage('fr-BE', canadian), 'fr');
    assert.equal(knownLanguage('fr', canadian), 'fr');
    // One subtag at a time from the right (RFC 4647 Lookup): the script before the bare language.
    const chinese = [{ code: 'zh' }, { code: 'zh-Hant' }];
    assert.equal(knownLanguage('zh-Hant-TW', chinese), 'zh-Hant');
    assert.equal(knownLanguage('zh-hans-cn', chinese), 'zh');
    assert.equal(knownLanguage('zh-TW', chinese), 'zh');
    // Matching is by code only: a code whose language is not listed at all stays unknown.
    assert.equal(knownLanguage('de-CH', french), null);
  });
});

describe('#1282 resolveLanguage: the person, then the household, then English', () => {
  const listed = [{ code: 'en' }, { code: 'fr' }];
  const cases = [
    ['the person\'s own choice wins', { user: 'fr', household: 'en' }, 'fr'],
    ['the person\'s English wins over a French household', { user: 'en', household: 'fr' }, 'en'],
    ['not chosen: the household\'s', { user: null, household: 'fr' }, 'fr'],
    ['a region is read as its language', { user: 'fr-CA', household: 'en' }, 'fr'],
    ['an unlisted stored choice falls through to the household', { user: 'xx', household: 'fr' }, 'fr'],
    ['a hostile stored choice falls through to the household', { user: '__proto__', household: 'fr' }, 'fr'],
    ['an unlisted household falls through to English', { user: null, household: 'xx' }, 'en'],
    ['nothing at all is English', {}, 'en'],
  ];
  for (const [name, input, expected] of cases) {
    test(`★ #1282 ${name}`, () => assert.equal(resolveLanguage(input, listed), expected));
  }

  test('#1282 no input at all is English, and the shipped registry answers English for a language it does not list', () => {
    assert.equal(resolveLanguage(undefined, listed), 'en');
    assert.equal(resolveLanguage(null, listed), 'en');
    assert.equal(resolveLanguage({ user: 'pl', household: 'pl' }), 'en');
    assert.equal(resolveLanguage({ user: 'en-GB' }), 'en');
  });
});
