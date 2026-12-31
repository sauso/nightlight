// The key guard for the words layer (issue #1282, translations phase 1a). It reads the SOURCE, not the running app, so it
// catches the mistakes a render never would: a key typed wrong (the screen shows the key name instead of a sentence, in
// English too), a phrase left in en.json that nothing uses any more, and a translation that has lost a `{placeholder}`.
//
// THE CLAIMS, each with the test below that fails without it:
//   - every key written as t('...') or tk('...') under src exists in en.json                        "every key used in the source exists"
//   - every key in en.json is used somewhere, so a deleted screen does not leave dead phrases       "every key in en.json is used"
//   - a key built at run time (t(`nav.${x}`)) is refused, because the two checks above could not
//     see it: the list-in-data form is tk('...') instead                                             "a computed key is refused"
//   - comments are not scanned (they carry t('...') examples), and neither are strings after //   "comments are not scanned"
//   - every OTHER language file has no key English lacks, keeps every {placeholder}, and has the
//     plural forms its language needs; a `complete` language also has every key                      "a language file is checked against English"
//   - THE NIGHT SUMMARY'S `summary.*` KEYS (phase 6) are LISTS of variants, or plural objects of lists. They are exempt from
//     "every key is used" and from the placeholder-union and plural-form checks here, and held instead by
//     test/nightSummaryWords.test.jsx (see the comment on SUMMARY_PREFIX)
//
// WHAT THE REAL-TREE TESTS PROVE IN PHASE 1a: only English is listed, so the per-language loop is empty (vacuous). The
// logic it runs is proven with a fixture pair (English-like and French-like) in the tests named above; the real loop starts
// checking the day a language file is added. The guard's own failure modes (a deleted key, an unused key) are proven on
// fixtures too, not by editing en.json.
//
// NOT CHECKED HERE: a string typed straight into JSX instead of going through t(). A regex cannot tell it from code; test/
// noTypedEnglish.test.js (phase 2h) parses the JSX and does. English built in a helper and passed in stays a review rule.
import { describe, test, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REGISTRY } from '../src/lib/i18n.js';

// Relative to the frontend folder, where the tests run (as brandingOrigins.test.js reads src/index.css): in the jsdom
// environment import.meta.url is not a file: URL, so it cannot locate the source.
const SRC = 'src';
const LOCALES = join(SRC, 'locales');

// Block comments, then line comments. A line comment is `//` at the start of a line or after whitespace, which leaves the
// `//` inside a URL string ("https://...") alone.
//
// A block comment opens at `/*` only when the character before it is not a quote, a word character, `/` or a backslash. Found
// in the review of PR #1302: App.jsx has `path="/*"`, whose `/*` started a "comment" that swallowed everything up to the NEXT
// `*/`, hiding every `t('...')` in between, so a typo'd key there would not have been reported missing (silent). A real
// comment follows whitespace, `{`, `;`, `)` or a line start, never a quote.
// Known limit: a string that really contains " //" loses the rest of its line, which hides a LATER call on that line too (a
// missing key there goes unreported, an unused one is reported). Nothing in the tree does it; word such a string differently.
export function stripComments(source) {
  return source.replace(/(^|[^'"`\\\w/])\/\*[\s\S]*?\*\//g, '$1').replace(/(^|\s)\/\/.*$/gm, '$1');
}

const CALL = /\b(?:t|tk)\(\s*(['"`])([^'"`$\\\n]+?)\1/g;
const COMPUTED = /\b(?:t|tk)\(\s*`[^`]*\$\{/g;

// What a set of source files uses: every literal key, the keys called with a `count` (so they must be plural phrases), and
// any computed key. `files` is [{ name, text }] so a test can pass a fixture instead of the tree.
export function scanSource(files) {
  const used = new Set();
  const counted = new Set();
  const computed = [];
  for (const { name, text } of files) {
    const code = stripComments(text);
    for (const m of code.matchAll(CALL)) {
      used.add(m[2]);
      // t('key', { count }) or t('key', { ..., count: n, ... }): the phrase is a plural object (phase 0 reads params.count).
      const after = code.slice(m.index + m[0].length, m.index + m[0].length + 200);
      if (/^\s*,\s*\{[^}]*\bcount\b/.test(after)) counted.add(m[2]);
    }
    for (const m of code.matchAll(COMPUTED)) computed.push(`${name}: ${m[0]}`);
  }
  return { used, counted, computed };
}

// Keys used but not in English, and keys in English that nothing uses.
// `error.<code>` keys are the server's error messages (translations phase 4): they are looked up at run time by the code an answer carries
// (lib/errorText.js), so no source line names them. They are held to the server's catalogue instead, by backend/test/error-catalogue.test.js
// (the same codes, the same English), so an `error.` key here is neither "unused" nor allowed to drift.
const SERVER_ERROR_PREFIX = 'error.';
// `summary.*` keys are the night summary's sentences (translations phase 6). Like `error.`, no source line names them: the library
// BUILDS each key from its shape table (summary.<key>.<group>, lib/nightSummaryPhrases.js), and a key assembled at run time is the
// one thing this scan cannot see. Their value is also a different shape (a LIST of variants, or a plural object of lists), and
// each variant of a group may name a different set of placeholders (English's "One wake-up was counted" has none where its plural
// form has {count}), so the "union of English's placeholders" rule below would be wrong for them. What holds them instead is
// test/nightSummaryWords.test.jsx: the key set equals EXACTLY what the server's key table and the shape table imply (so neither a
// stray key nor a missing one passes), and each language's variants are checked per group, per plural category, per variant.
export const SUMMARY_PREFIX = 'summary.';
export function compareKeys(used, english) {
  const have = new Set(Object.keys(english));
  return {
    missing: [...used].filter((k) => !have.has(k)).sort(),
    unused: [...have].filter((k) => !used.has(k) && !k.startsWith(SERVER_ERROR_PREFIX) && !k.startsWith(SUMMARY_PREFIX)).sort(),
  };
}

const placeholdersOf = (phrase) => [...String(phrase).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
// Every phrase a value holds: the string itself, each category of a plural object, each member of a list of variants, and each
// leaf of a plural object of lists (a summary phrase, phase 6), however deep.
export const phrasesOf = (value) => {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(phrasesOf);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(phrasesOf);
  return value === undefined || value === null ? [] : [value];
};
// A set of plural forms ({ one, other }): an object, NOT a list (a list is a set of variants, which is not a plural).
const isPluralForms = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// The shape a phrase may have in en.json: a non-empty string or a set of plural forms of such strings, for every key; and, UNDER
// `summary.` only, a non-empty list of non-empty strings (variants) or plural forms whose leaves are such lists. A list anywhere
// else is a mistake (t() would show the key), so it is not accepted there.
const isText = (v) => typeof v === 'string' && v !== '';
const isVariantList = (v) => Array.isArray(v) && v.length > 0 && v.every(isText);
export function phraseShapeOk(key, value) {
  if (isText(value)) return true;
  if (key.startsWith(SUMMARY_PREFIX)) {
    if (isVariantList(value)) return true;
    return isPluralForms(value) && Object.keys(value).length > 0 && Object.values(value).every(isVariantList);
  }
  return isPluralForms(value) && Object.keys(value).length > 0 && Object.values(value).every(isText);
}

// The problems in one language's file, as plain sentences ([] = fine). `status` is the registry's: only a `complete` language
// must have every key (a `partial` one falls back to English for the rest, by design).
export function checkLanguage(english, messages, { code, status }) {
  const problems = [];
  const categories = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
  for (const [key, value] of Object.entries(messages)) {
    if (!Object.hasOwn(english, key)) { problems.push(`${code}: "${key}" is not a key in en.json`); continue; }
    // The summary's keys are checked by nightSummaryWords.test.jsx (see SUMMARY_PREFIX): per variant and per plural category,
    // not by one union of placeholders over the whole key.
    if (key.startsWith(SUMMARY_PREFIX)) continue;
    const wanted = new Set(phrasesOf(english[key]).flatMap(placeholdersOf));
    for (const phrase of phrasesOf(value)) {
      const got = new Set(placeholdersOf(phrase));
      for (const name of wanted) if (!got.has(name)) problems.push(`${code}: "${key}" lost {${name}}`);
      for (const name of got) if (!wanted.has(name)) problems.push(`${code}: "${key}" has {${name}}, which English does not`);
    }
    // A key English writes as plural forms needs this language's own forms (Polish four, Arabic six), all of them.
    if (isPluralForms(english[key])) {
      if (!isPluralForms(value)) problems.push(`${code}: "${key}" must have plural forms`);
      else for (const cat of categories) if (!Object.hasOwn(value, cat)) problems.push(`${code}: "${key}" has no "${cat}" form`);
    }
  }
  if (status === 'complete') {
    for (const key of Object.keys(english)) if (!Object.hasOwn(messages, key)) problems.push(`${code}: "${key}" is missing (the language is "complete")`);
  }
  return problems;
}

function sourceFiles() {
  return readdirSync(SRC, { recursive: true })
    .filter((f) => /\.(js|jsx)$/.test(String(f)))
    .map((f) => ({ name: String(f), text: readFileSync(join(SRC, String(f)), 'utf8') }));
}
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const english = readJson(join(LOCALES, 'en.json'));

describe('#1282 the key guard, on the real tree', () => {
  const scanned = scanSource(sourceFiles());
  const { missing, unused } = compareKeys(scanned.used, english);

  test('every key used in the source exists in en.json', () => {
    expect(missing).toEqual([]);
    // Not vacuous: the scan really finds the keys the first screens use.
    expect(scanned.used.has('nav.live')).toBe(true);
    expect(scanned.used.has('settings.hub.general.label')).toBe(true);
    expect(scanned.used.size).toBeGreaterThan(20);
  });

  test('every key in en.json is used somewhere', () => {
    expect(unused).toEqual([]);
  });

  test('no key is built at run time', () => {
    expect(scanned.computed).toEqual([]);
  });

  test('every phrase in en.json is a non-empty string or a set of plural forms (a list of variants only under summary.)', () => {
    for (const [key, value] of Object.entries(english)) expect(phraseShapeOk(key, value), key).toBe(true);
    // Precondition: the summary keys really are lists, so the exemption above is exercised.
    expect(Object.keys(english).filter((k) => k.startsWith(SUMMARY_PREFIX)).length).toBeGreaterThan(30);
  });

  test('a key used with a count is a plural phrase in English', () => {
    for (const key of scanned.counted) {
      expect(isPluralForms(english[key]), key).toBe(true);
      expect(Object.keys(english[key]), key).toEqual(expect.arrayContaining(['one', 'other']));
    }
  });

  test('every other language in the registry passes the language checks (vacuous while only English is listed)', () => {
    for (const entry of REGISTRY.filter((e) => e.code !== 'en')) {
      const messages = readJson(join(LOCALES, `${entry.code}.json`));
      expect(checkLanguage(english, messages, entry)).toEqual([]);
    }
  });
});

describe('#1282 the key guard catches what it claims to (fixtures)', () => {
  const en = { 'a.one': 'One', 'a.two': 'Two {name}', 'a.count': { one: '{count} night', other: '{count} nights' } };

  test('a key used in the source but not in en.json is reported missing', () => {
    const { used } = scanSource([{ name: 'x.jsx', text: "t('a.one'); t('a.typo');" }]);
    expect(compareKeys(used, en).missing).toEqual(['a.typo']);
  });

  test('a key in en.json that nothing uses is reported unused', () => {
    const { used } = scanSource([{ name: 'x.jsx', text: "t('a.one'); tk('a.two'); t('a.count', { count: 2 });" }]);
    expect(compareKeys(used, { ...en, 'a.dead': 'Dead' }).unused).toEqual(['a.dead']);
    expect(compareKeys(used, en)).toEqual({ missing: [], unused: [] });
  });

  test('tk() marks a key stored in data, in single, double and backtick quotes', () => {
    const { used } = scanSource([{ name: 'x.js', text: "const A = [tk('k.single'), tk(\"k.double\"), tk(`k.back`)];" }]);
    expect([...used].sort()).toEqual(['k.back', 'k.double', 'k.single']);
  });

  test('a computed key is refused', () => {
    const { computed } = scanSource([{ name: 'x.jsx', text: 'const s = t(`nav.${name}`);' }]);
    expect(computed).toHaveLength(1);
  });

  test('comments are not scanned, but a URL string is left alone', () => {
    const text = [
      "// the example t('in.line.comment') is not a use",
      "/* and neither is t('in.block.comment') */",
      "{/* nor t('in.jsx.comment') */}",
      "const url = 'https://example.com'; t('real.key'); // trailing t('trailing.comment')",
    ].join('\n');
    expect([...scanSource([{ name: 'x.jsx', text }]).used]).toEqual(['real.key']);
  });

  test('a "/*" inside a string (a route path, a glob) does not start a comment that hides real calls', () => {
    const text = [
      "<Route path=\"/*\" element={<Shell />} />",
      "<p>{t('after.route.path')}</p>",
      "const files = import.meta.glob('./locales/*.json'); t('after.glob');",
      "{/* a real comment, closed here */} t('after.comment');",
    ].join('\n');
    expect([...scanSource([{ name: 'x.jsx', text }]).used].sort()).toEqual(['after.comment', 'after.glob', 'after.route.path']);
  });

  test('a key called with a count is recognised as plural', () => {
    const { counted } = scanSource([{ name: 'x.jsx', text: "t('a.count', { count: n }); t('a.two', { name: 'x' });" }]);
    expect([...counted]).toEqual(['a.count']);
  });
});

describe('#1282 a language file is checked against English (fixtures)', () => {
  const en = { 'a.one': 'One', 'a.two': 'Two {name}', 'a.count': { one: '{count} night', other: '{count} nights' } };
  // French has three plural categories (one, many, other), so a French plural phrase needs all three.
  const fr = { 'a.one': 'Un', 'a.two': 'Deux {name}', 'a.count': { one: '{count} nuit', many: '{count} de nuits', other: '{count} nuits' } };

  test('a correct, complete translation has no problems', () => {
    expect(checkLanguage(en, fr, { code: 'fr', status: 'complete' })).toEqual([]);
  });

  test('a key English does not have is a problem', () => {
    expect(checkLanguage(en, { ...fr, 'a.new': 'Nouveau' }, { code: 'fr', status: 'partial' })).toEqual(['fr: "a.new" is not a key in en.json']);
  });

  test('a lost or an extra {placeholder} is a problem', () => {
    expect(checkLanguage(en, { ...fr, 'a.two': 'Deux' }, { code: 'fr', status: 'partial' })).toEqual(['fr: "a.two" lost {name}']);
    expect(checkLanguage(en, { ...fr, 'a.two': 'Deux {nom}' }, { code: 'fr', status: 'partial' }).sort())
      .toEqual(['fr: "a.two" has {nom}, which English does not', 'fr: "a.two" lost {name}']);
  });

  test('a plural phrase missing a form its language needs is a problem', () => {
    const noMany = { ...fr, 'a.count': { one: '{count} nuit', other: '{count} nuits' } };
    expect(checkLanguage(en, noMany, { code: 'fr', status: 'partial' })).toEqual(['fr: "a.count" has no "many" form']);
    expect(checkLanguage(en, { ...fr, 'a.count': '{count} nuits' }, { code: 'fr', status: 'partial' })).toEqual(['fr: "a.count" must have plural forms']);
  });

  test('a partial language may leave keys out; a complete one may not', () => {
    const { 'a.two': _dropped, ...fewer } = fr;
    expect(checkLanguage(en, fewer, { code: 'fr', status: 'partial' })).toEqual([]);
    expect(checkLanguage(en, fewer, { code: 'fr', status: 'complete' })).toEqual(['fr: "a.two" is missing (the language is "complete")']);
  });
});

describe('#1282 the summary exemptions and the list-aware helpers (fixtures)', () => {
  test('phrasesOf flattens a string, plural forms, a list of variants and a plural object of lists', () => {
    expect(phrasesOf('a {x}')).toEqual(['a {x}']);
    expect(phrasesOf({ one: 'a', other: 'b' })).toEqual(['a', 'b']);
    expect(phrasesOf(['a', 'b'])).toEqual(['a', 'b']);
    expect(phrasesOf({ one: ['a', 'b'], other: ['c'] })).toEqual(['a', 'b', 'c']);
    expect(phrasesOf(null)).toEqual([]);
    expect(phrasesOf(undefined)).toEqual([]);
  });

  test('a variants key is not unused, a plain key still is, and error. keeps its own exemption', () => {
    const en = { 'summary.x.all': ['a'], 'error.y': 'b', 'z.dead': 'c' };
    expect(compareKeys(new Set(), en).unused).toEqual(['z.dead']);
    // And only the PREFIX is exempt: a key that merely contains "summary" is not.
    expect(compareKeys(new Set(), { 'sleepSummary.x': 'a', 'summaryx.y': 'b' }).unused).toEqual(['sleepSummary.x', 'summaryx.y']);
  });

  test('the shape check accepts summary lists and plural objects of lists under summary. only', () => {
    expect(phraseShapeOk('summary.x.all', ['a', 'b'])).toBe(true);
    expect(phraseShapeOk('summary.x.count', { one: ['a'], other: ['b', 'c'] })).toBe(true);
    expect(phraseShapeOk('summary.x.all', 'a plain string is still fine')).toBe(true);
    expect(phraseShapeOk('summary.x.all', [])).toBe(false);
    expect(phraseShapeOk('summary.x.all', ['a', ''])).toBe(false);
    expect(phraseShapeOk('summary.x.count', { one: ['a'], other: [] })).toBe(false);
    expect(phraseShapeOk('summary.x.count', { one: ['a'], other: 'b' })).toBe(false);
    expect(phraseShapeOk('summary.x.all', {})).toBe(false);
    // Anywhere else a list is a mistake.
    expect(phraseShapeOk('a.one', ['a'])).toBe(false);
    expect(phraseShapeOk('a.count', { one: ['a'], other: ['b'] })).toBe(false);
    expect(phraseShapeOk('a.count', { one: 'a', other: 'b' })).toBe(true);
    expect(phraseShapeOk('a.one', '')).toBe(false);
  });

  test('checkLanguage skips the summary\'s placeholder and plural rules, but not "is it a key English has" nor a complete language\'s missing keys', () => {
    const en = { 'summary.x.all': ['One {a}', 'Two'], 'summary.y.count': { one: ['x'], other: ['{count} y'] }, 'a.one': 'One' };
    // A French list that drops {a} and has no plural categories is NOT this guard's business.
    const fr = { 'summary.x.all': ['Un'], 'summary.y.count': ['pas un objet'], 'a.one': 'Un' };
    expect(checkLanguage(en, fr, { code: 'fr', status: 'partial' })).toEqual([]);
    expect(checkLanguage(en, { ...fr, 'summary.z.all': ['?'] }, { code: 'fr', status: 'partial' })).toEqual(['fr: "summary.z.all" is not a key in en.json']);
    const { 'summary.x.all': _gone, ...fewer } = fr;
    expect(checkLanguage(en, fewer, { code: 'fr', status: 'complete' })).toEqual(['fr: "summary.x.all" is missing (the language is "complete")']);
    // The same lost placeholder on an ordinary key IS reported, so the skip is the prefix and not the rule being off.
    expect(checkLanguage({ 'a.two': 'Two {name}' }, { 'a.two': 'Deux' }, { code: 'fr', status: 'partial' })).toEqual(['fr: "a.two" lost {name}']);
  });

  test('a list is not "plural forms": an ordinary key whose English is a plural object still needs plural forms, a list does not count as one', () => {
    const en = { 'a.count': { one: '{count} night', other: '{count} nights' } };
    expect(checkLanguage(en, { 'a.count': ['{count} nuits'] }, { code: 'fr', status: 'partial' })).toEqual(['fr: "a.count" must have plural forms']);
  });
});
