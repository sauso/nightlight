// The words of the server's notifications (issue #1282, translations phase 5): lib/alertText.js and the word files in
// backend/src/locales/<code>.json.
//
// THE CLAIMS, each held by a test below that fails without it (mutants: scripts/mutants.json, labels "#1282 5 ..."):
//   * the translator answers the language's phrase, else the English phrase, else LAST_RESORT: never the key name,
//     never an empty string, never a literal `{placeholder}`;                                  "the translator: fallbacks"
//   * a phrase is used only if every `{name}` it needs was sent, decided on the PHRASE (its own placeholders plus
//     English's for the key), so a camera named `Cam {1}` is a value and not a missing placeholder;   "placeholders"
//   * plural phrases pick their form from `count` with Intl.PluralRules of the language (English: 1 = one, 0 and 2 =
//     other; French: 0 and 1 = one, 2 = other, a million = many), and a missing form falls back to English;   "plurals"
//   * a file is read only for a code in the registry; an unknown code, a malformed file, a non-object file and a listed
//     language with no file all read English, and nothing throws;                                 "which files are read"
//   * the real word files follow the web app's rules (frontend/test/i18nKeys.test.js): English is flat, sorted and
//     non-empty; every other language has no key English lacks, keeps each placeholder in every plural form, and has
//     every plural form its language needs; a `complete` language has a file and every key;         "the word files"
//   * every `alert.*` key the senders name exists in en.json, and every en.json key is named by a sender;    "key usage"
//   * every phrase that can reach ntfy is Latin-1 (ntfy strips anything else from a header);           "Latin-1"
//   * no language's long-silence phrases can name an account (their placeholders are English's: camera, length).
// What a person RECEIVES in each language (per device, shared channels, hidden names) is push-language.test.js.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { useTempDataDir, cleanupTempDataDirs } from './helpers/harness.js';

useTempDataDir();

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '..', 'src');
const LOCALES = path.join(SRC, 'locales');

const { createAlertText, alertTranslator, householdLanguage, householdTranslator, LAST_RESORT } = await import('../src/lib/alertText.js');
const { LANGUAGES } = await import('../src/lib/languages.js');
const { default: db } = await import('../src/db.js');

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const ENGLISH = readJson(path.join(LOCALES, 'en.json'));
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const phrasesOf = (value) => (typeof value === 'string' ? [value] : Object.values(value ?? {}));
const placeholdersOf = (phrase) => [...String(phrase).matchAll(/\{(\w+)\}/g)].map((m) => m[1]);

// --- fixtures: a folder of word files per test --------------------------------------------------------------

const tmpDirs = [];
function wordsDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nightlight-alert-words-'));
  tmpDirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return dir;
}
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
  db.close();
  cleanupTempDataDirs();
});

const REGISTRY = [
  { code: 'en', status: 'complete' },
  { code: 'fr', status: 'partial' },
  { code: 'de', status: 'partial' }, // listed, but no file in most fixtures
];
const EN = {
  'a.hello': 'Hello {name}',
  'a.plain': 'Plain',
  'a.only_english': 'Only English',
  'a.minutes': { one: '{count} minute', other: '{count} minutes' },
  'a.empty_in_fr': 'Not empty',
  'a.fr_has_extra': 'Hello {name}',
};
const FR = {
  'a.hello': 'Bonjour {name}',
  'a.plain': 'Simple',
  'a.minutes': { one: '{count} minute', many: '{count} de minutes', other: '{count} minutes' },
  'a.empty_in_fr': '',
  'a.fr_has_extra': 'Bonjour {name} {extra}',
};
const family = (files = {}) => createAlertText({ dir: wordsDir({ 'en.json': EN, 'fr.json': FR, ...files }), registry: REGISTRY });

describe('#1282 5 the translator: fallbacks', () => {
  test('★ the language\'s own phrase, with its values', () => {
    const t = family().alertTranslator('fr');
    assert.equal(t('a.hello', { name: 'Sam' }), 'Bonjour Sam');
    assert.equal(t('a.plain'), 'Simple');
    assert.equal(t.language, 'fr');
  });

  test('★ a key the language does not have, or has as an empty string, is the English phrase (a partial language)', () => {
    const t = family().alertTranslator('fr');
    assert.equal(t('a.only_english'), 'Only English');
    assert.equal(t('a.empty_in_fr'), 'Not empty');
  });

  test('★ English is English, and a region of a listed language is that language', () => {
    const { alertTranslator: tr } = family();
    assert.equal(tr('en')('a.hello', { name: 'Sam' }), 'Hello Sam');
    assert.equal(tr('fr-CA')('a.plain'), 'Simple');
    assert.equal(tr(' FR ')('a.plain'), 'Simple');
  });

  test('★ a key nobody has, or a phrase whose value was not sent in any language, is LAST_RESORT: never the key, never empty', () => {
    const t = family().alertTranslator('fr');
    assert.equal(LAST_RESORT, 'Nightlight');
    assert.equal(t('a.no_such_key'), LAST_RESORT);
    assert.equal(t('a.hello'), LAST_RESORT, 'no {name} sent: neither the French nor the English phrase is usable');
    assert.equal(t('a.hello', 'not an object'), LAST_RESORT, 'params that are not an object count as none');
    for (const out of [t('a.no_such_key'), t('a.hello')]) {
      assert.ok(out !== '' && !out.includes('{') && !out.includes('a.'), out);
    }
  });
});

describe('#1282 5 the translator: placeholders are decided on the phrase', () => {
  test('★ a French phrase asking for a value the call did not send falls back to the English phrase, not to `{extra}`', () => {
    const t = family().alertTranslator('fr');
    assert.equal(t('a.fr_has_extra', { name: 'Sam' }), 'Hello Sam');
  });

  test('★ a value that looks like a placeholder is a value: a camera named `Cam {1}`, `$&` or `{name}` comes out as it is', () => {
    const t = family().alertTranslator('fr');
    assert.equal(t('a.hello', { name: 'Cam {1}' }), 'Bonjour Cam {1}');
    assert.equal(t('a.hello', { name: '{name}' }), 'Bonjour {name}');
    assert.equal(t('a.hello', { name: '$& $1' }), 'Bonjour $& $1');
    // And through the real word files: a French title for a camera named `Cam {suffix}`.
    const real = alertTranslator('fr');
    assert.equal(real('alert.detect.title', { camera: 'Cam {suffix}', suffix: 'mouvement' }), 'Cam {suffix} — mouvement');
  });

  test('a value that is sent but null or a number reads as the old template literal did', () => {
    const t = family().alertTranslator('en');
    assert.equal(t('a.hello', { name: null }), 'Hello null');
    assert.equal(t('a.hello', { name: 0 }), 'Hello 0');
  });
});

describe('#1282 5 the translator: plurals keyed on count', () => {
  test('★ English: 1 is "one", 0 and 2 are "other"', () => {
    const t = family().alertTranslator('en');
    assert.equal(t('a.minutes', { count: 1 }), '1 minute');
    assert.equal(t('a.minutes', { count: 0 }), '0 minutes');
    assert.equal(t('a.minutes', { count: 2 }), '2 minutes');
  });

  test('★ French: 0 and 1 are "one", 2 is "other", a million is "many"', () => {
    const t = family().alertTranslator('fr');
    assert.equal(t('a.minutes', { count: 0 }), '0 minute');
    assert.equal(t('a.minutes', { count: 1 }), '1 minute');
    assert.equal(t('a.minutes', { count: 2 }), '2 minutes');
    assert.equal(t('a.minutes', { count: 1000000 }), '1000000 de minutes');
  });

  test('★ a plural phrase missing the form its count needs falls back to English (English\'s form)', () => {
    const t = family({ 'fr.json': { ...FR, 'a.minutes': { one: '{count} minute FR', other: '{count} minutes FR' } } }).alertTranslator('fr');
    assert.equal(t('a.minutes', { count: 2 }), '2 minutes FR');
    assert.equal(t('a.minutes', { count: 1000000 }), '1000000 minutes', 'no "many" form in French: English\'s "other"');
  });

  test('a plural phrase with no count picks "other" in English, and cannot fill a `{count}` it was not sent', () => {
    const t = family().alertTranslator('en');
    assert.equal(t('a.minutes', {}), LAST_RESORT);
  });
});

describe('#1282 5 the translator: which files are read', () => {
  test('★ a malformed word file reads English, and building the translator does not throw', () => {
    const { alertTranslator: tr } = family({ 'fr.json': '{ "a.plain": "Simple", ' });
    let t;
    assert.doesNotThrow(() => { t = tr('fr'); });
    assert.equal(t('a.plain'), 'Plain');
    assert.equal(t.language, 'en');
  });

  test('a word file that is JSON but not an object of phrases reads English', () => {
    const t = family({ 'fr.json': '["Simple"]' }).alertTranslator('fr');
    assert.equal(t('a.plain'), 'Plain');
  });

  test('★ a listed language with no word file reads English', () => {
    const t = family().alertTranslator('de');
    assert.equal(t('a.hello', { name: 'Sam' }), 'Hello Sam');
    assert.equal(t.language, 'en');
  });

  test('★ only a registry code names a file: an unlisted code reads English even when a file of that name exists', () => {
    const { alertTranslator: tr } = family({ 'xx.json': { 'a.plain': 'XX' }, 'secret.json': { 'a.plain': 'SECRET' } });
    for (const code of ['xx', '../secret', 'secret', '__proto__', 'constructor', '', null, 42, ['fr'], { code: 'fr' }]) {
      const t = tr(code);
      assert.equal(t('a.plain'), 'Plain', JSON.stringify(code));
      assert.equal(t.language, 'en', JSON.stringify(code));
    }
  });

  test('a key such as "constructor" finds no prototype function', () => {
    const t = family().alertTranslator('fr');
    assert.equal(t('constructor'), LAST_RESORT);
    assert.equal(t('__proto__'), LAST_RESORT);
  });

  test('a file is read once and then served from the cache (the image\'s files do not change)', () => {
    const dir = wordsDir({ 'en.json': EN, 'fr.json': FR });
    const { alertTranslator: tr } = createAlertText({ dir, registry: REGISTRY });
    assert.equal(tr('fr')('a.plain'), 'Simple');
    fs.writeFileSync(path.join(dir, 'fr.json'), JSON.stringify({ ...FR, 'a.plain': 'Changed' }));
    assert.equal(tr('fr')('a.plain'), 'Simple');
  });

  test('a malformed English file never throws: the other language still works, and a missing phrase is LAST_RESORT', () => {
    let fam;
    assert.doesNotThrow(() => { fam = createAlertText({ dir: wordsDir({ 'en.json': 'nope', 'fr.json': FR }), registry: REGISTRY }); });
    assert.equal(fam.alertTranslator('fr')('a.plain'), 'Simple');
    assert.equal(fam.alertTranslator('en')('a.plain'), LAST_RESORT);
  });
});

describe('#1282 5 the household language', () => {
  test('★ householdLanguage reads settings.language on every call, and anything unlisted is English', () => {
    const set = (v) => db.prepare("UPDATE settings SET language = ? WHERE id = 'app'").run(v);
    set('fr');
    assert.equal(householdLanguage(), 'fr');
    assert.equal(householdTranslator()('alert.detect.motion_body'), 'Mouvement détecté');
    set('en');
    assert.equal(householdLanguage(), 'en', 'a change applies to the next call (not cached)');
    assert.equal(householdTranslator()('alert.detect.motion_body'), 'Motion detected');
    set('xx-not-listed');
    assert.equal(householdLanguage(), 'en');
    set('en');
  });
});

// --- the real word files ---------------------------------------------------------------------------------------

// The problems in one language's file, as sentences ([] = fine): the web app's checkLanguage (frontend/test/
// i18nKeys.test.js), the same rules for the same reasons.
function checkLanguage(english, words, { code, status }) {
  const problems = [];
  const categories = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
  for (const [key, value] of Object.entries(words)) {
    if (!Object.hasOwn(english, key)) { problems.push(`${code}: "${key}" is not a key in en.json`); continue; }
    const wanted = new Set(phrasesOf(english[key]).flatMap(placeholdersOf));
    if (!(typeof value === 'string' && value !== '') && !(isPlainObject(value) && Object.values(value).every((p) => typeof p === 'string' && p !== ''))) {
      problems.push(`${code}: "${key}" is not a non-empty phrase`);
      continue;
    }
    for (const phrase of phrasesOf(value)) {
      const got = new Set(placeholdersOf(phrase));
      for (const name of wanted) if (!got.has(name)) problems.push(`${code}: "${key}" lost {${name}}`);
      for (const name of got) if (!wanted.has(name)) problems.push(`${code}: "${key}" has {${name}}, which English does not`);
    }
    if (isPlainObject(english[key])) {
      if (!isPlainObject(value)) problems.push(`${code}: "${key}" must have plural forms`);
      else for (const cat of categories) if (!Object.hasOwn(value, cat)) problems.push(`${code}: "${key}" has no "${cat}" form`);
    }
  }
  if (status === 'complete') {
    for (const key of Object.keys(english)) if (!Object.hasOwn(words, key)) problems.push(`${code}: "${key}" is missing (the language is "complete")`);
  }
  return problems;
}

describe('#1282 5 the word files', () => {
  test('★ en.json: flat, sorted, every key `alert.<area>.<name>`, every phrase a non-empty string or English\'s two plural forms', () => {
    const keys = Object.keys(ENGLISH);
    assert.deepEqual(keys, [...keys].sort(), 'keep the keys in alphabetical order');
    for (const [key, value] of Object.entries(ENGLISH)) {
      assert.match(key, /^alert\.[a-z]+\.[a-z_]+$/, key);
      if (typeof value === 'string') assert.notEqual(value, '', key);
      else {
        assert.ok(isPlainObject(value), `${key}: neither a phrase nor plural forms`);
        assert.deepEqual(Object.keys(value).sort(), ['one', 'other'], `${key}: English has exactly "one" and "other"`);
        for (const p of Object.values(value)) assert.ok(typeof p === 'string' && p !== '', key);
      }
    }
  });

  test('★ every registry language with a word file passes the language checks; a `complete` one must have a file', () => {
    for (const entry of LANGUAGES.filter((e) => e.code !== 'en')) {
      const file = path.join(LOCALES, `${entry.code}.json`);
      if (!fs.existsSync(file)) {
        assert.notEqual(entry.status, 'complete', `${entry.code} is "complete" but has no ${entry.code}.json for the notifications`);
        continue;
      }
      const words = readJson(file);
      assert.ok(isPlainObject(words), `${entry.code}.json is not an object of phrases`);
      assert.deepEqual(Object.keys(words), Object.keys(words).sort(), `${entry.code}.json: keep the keys in alphabetical order`);
      assert.deepEqual(checkLanguage(ENGLISH, words, entry), []);
    }
    // Not vacuous: French is listed and has its file.
    assert.ok(fs.existsSync(path.join(LOCALES, 'fr.json')));
  });

  test('the checks catch what they claim to (fixtures)', () => {
    const en = { 'a.two': 'Two {name}', 'a.count': { one: '{count} night', other: '{count} nights' } };
    const fr = { 'a.two': 'Deux {name}', 'a.count': { one: '{count} nuit', many: '{count} de nuits', other: '{count} nuits' } };
    const partial = { code: 'fr', status: 'partial' };
    assert.deepEqual(checkLanguage(en, fr, { code: 'fr', status: 'complete' }), []);
    assert.deepEqual(checkLanguage(en, { ...fr, 'a.new': 'x' }, partial), ['fr: "a.new" is not a key in en.json']);
    assert.deepEqual(checkLanguage(en, { ...fr, 'a.two': 'Deux' }, partial), ['fr: "a.two" lost {name}']);
    assert.deepEqual(checkLanguage(en, { ...fr, 'a.two': 'Deux {name} {user}' }, partial), ['fr: "a.two" has {user}, which English does not']);
    assert.deepEqual(checkLanguage(en, { ...fr, 'a.count': { one: '{count} nuit', other: '{count} nuits' } }, partial), ['fr: "a.count" has no "many" form']);
    assert.deepEqual(checkLanguage(en, { ...fr, 'a.count': '{count} nuits' }, partial), ['fr: "a.count" must have plural forms']);
    assert.deepEqual(checkLanguage(en, { 'a.two': 'Deux {name}' }, { code: 'fr', status: 'complete' }), ['fr: "a.count" is missing (the language is "complete")']);
  });

  test('★ no language\'s long-silence phrases can name an account: their placeholders are exactly English\'s (camera, length)', () => {
    assert.deepEqual(placeholdersOf(ENGLISH['alert.camera.silence_title']), ['camera']);
    assert.deepEqual(placeholdersOf(ENGLISH['alert.camera.silence_body']).sort(), ['camera', 'length']);
    for (const { code } of LANGUAGES) {
      const file = path.join(LOCALES, `${code}.json`);
      if (!fs.existsSync(file)) continue;
      const words = readJson(file);
      for (const key of ['alert.camera.silence_title', 'alert.camera.silence_body']) {
        if (!Object.hasOwn(words, key)) continue;
        for (const name of placeholdersOf(words[key])) assert.ok(['camera', 'length'].includes(name), `${code}: ${key} has {${name}}`);
      }
    }
  });
});

// --- key usage: every key the senders name exists, and every key is named --------------------------------------

// The files that word notifications. A key is named as a quoted literal ('alert.x.y'), anywhere in the code (a table
// of keys counts as well as a t() call), so a reformat cannot hide one. Comments are stripped first: they carry
// examples, and a key mentioned only in a comment is not a use. Same comment rule as the web app's guard.
const SENDERS = [
  'lib/detectionAlert.js', 'lib/cameraStatusAlert.js', 'lib/sleepReportAlert.js', 'lib/push.js', 'lib/alertText.js',
  'routes/pushover.js', 'routes/ntfy.js', 'routes/gotify.js',
];
const stripComments = (source) => source.replace(/(^|[^'"`\\\w/])\/\*[\s\S]*?\*\//g, '$1').replace(/(^|\s)\/\/.*$/gm, '$1');
function keysNamedIn(texts) {
  const used = new Set();
  for (const text of texts) for (const m of stripComments(text).matchAll(/(['"`])(alert\.[A-Za-z0-9_.]+)\1/g)) used.add(m[2]);
  return used;
}

describe('#1282 5 key usage', () => {
  const used = keysNamedIn(SENDERS.map((f) => fs.readFileSync(path.join(SRC, f), 'utf8')));

  test('★ every `alert.*` key a sender names is in en.json', () => {
    assert.deepEqual([...used].filter((k) => !Object.hasOwn(ENGLISH, k)).sort(), []);
    assert.ok(used.size > 20, `the scan found only ${used.size} keys: it is not reading the senders`);
  });

  test('★ every en.json key is named by a sender (no dead phrase left for translators)', () => {
    assert.deepEqual(Object.keys(ENGLISH).filter((k) => !used.has(k)).sort(), []);
  });

  test('the scan catches a missing and an unused key, and ignores comments (fixtures)', () => {
    const fixture = keysNamedIn([
      "const W = { body: 'alert.x.body' };\n// t('alert.x.in_comment')\n/* t('alert.x.in_block') */\nt(\n  \"alert.x.split\",\n  { a: 1 },\n);",
    ]);
    assert.deepEqual([...fixture].sort(), ['alert.x.body', 'alert.x.split']);
  });
});

// --- Latin-1: what ntfy can carry ----------------------------------------------------------------------------

// ntfy sends the title (and the message, when a snapshot rides along) as HTTP headers, and lib/ntfy.js strips every
// character outside Latin-1 from them, so `l’alerte` would arrive as `lalerte` and `œ` would vanish. So a phrase that
// can reach ntfy must be Latin-1: an ASCII apostrophe, `oe`, `...`. French accents (é è à ç « ») are Latin-1 and pass.
// The one exception is the em dash, and only in a phrase whose English already has one (the "<camera> — offline"
// title separator): it degrades on ntfy exactly as English does today ("Nursery  offline", pinned in
// alert-english-frozen.test.js). Exempt: the Pushover and Gotify test messages and the link title, which never reach
// ntfy (plan review L3). Whether ntfy's server shows the Latin-1 accents correctly is NOT shown here (docs say so).
const NOT_TO_NTFY = new Set(['alert.test.pushover', 'alert.test.gotify', 'alert.common.link_title']);
function latin1Problems(code, words) {
  const problems = [];
  for (const [key, value] of Object.entries(words)) {
    if (NOT_TO_NTFY.has(key)) continue;
    const englishDash = phrasesOf(ENGLISH[key]).some((p) => p.includes('—'));
    for (const phrase of phrasesOf(value)) {
      for (const ch of phrase) {
        if (ch.codePointAt(0) <= 0xff) continue;
        if (ch === '—' && englishDash) continue;
        problems.push(`${code}: "${key}" has "${ch}" (U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}), which ntfy would strip`);
      }
    }
  }
  return problems;
}

describe('#1282 5 Latin-1', () => {
  test('★ every phrase that can reach ntfy, in every language, is Latin-1 (the title em dash aside)', () => {
    for (const { code } of LANGUAGES) {
      const file = path.join(LOCALES, `${code}.json`);
      if (fs.existsSync(file)) assert.deepEqual(latin1Problems(code, readJson(file)), []);
    }
  });

  test('the guard catches a typographic apostrophe, an oe ligature and an ellipsis, and an em dash English does not have (fixtures)', () => {
    assert.deepEqual(latin1Problems('fr', { 'alert.detect.motion_body': 'L’alerte', 'alert.sleep.line_no_data': '{name} : œuf…' }), [
      'fr: "alert.detect.motion_body" has "’" (U+2019), which ntfy would strip',
      'fr: "alert.sleep.line_no_data" has "œ" (U+0153), which ntfy would strip',
      'fr: "alert.sleep.line_no_data" has "…" (U+2026), which ntfy would strip',
    ]);
    assert.deepEqual(latin1Problems('fr', { 'alert.detect.motion_body': 'Mouvement — détecté' }), [
      'fr: "alert.detect.motion_body" has "—" (U+2014), which ntfy would strip',
    ]);
    assert.deepEqual(latin1Problems('fr', { 'alert.camera.offline_title': '{camera} — hors ligne', 'alert.test.pushover': 'Test 🌙' }), []);
  });
});
