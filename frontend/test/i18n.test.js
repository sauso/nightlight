// The words layer (src/lib/i18n.js), issue #1282, translations phase 0. Nothing in the app calls it yet; these tests are
// what holds it until phase 1 mounts it.
//
// THE CLAIMS, each with the test below that fails without it (mutants: scripts/mutants.json, labels "#1282 ..."):
//   - knownLanguage here is the server's rule: one table of inputs, both copies, the same answers     "the server's rule"
//   - only registry codes, from the server, this device's storage or the browser; anything else is
//     ignored and the next step used; 'fr-CA' finds a listed 'fr'                                        "resolveLanguage"
//   - the device's stored language is checked on every READ, and only a registry code is written       "device storage"
//   - a missing key, an empty phrase or a missing plural category falls back to English; a key in no
//     file renders as the key, never '' or undefined                                                   "createTranslator"
//   - every count from 0 to 25 and 100000 selects a phrase the stub language defines, in a language
//     with four categories (Polish) and one with six (Arabic)                                          "plurals"
//   - loadMessages loads only a registry code's file from the build-time map, and answers the
//     language the words are really in (English whenever it falls back)                                "loadMessages"
//
// STUBBED, and why: phase 0 ships English only, so a second language (French, Polish, Arabic) exists here as a stub
// registry and stub phrases passed in as parameters. The REAL import.meta.glob map is tested only for what it holds in
// phase 0 (no file but English, which is bundled and kept out of the map); its loading branch is proven with a stub
// map. backend/test/language-registry.test.js guards the other half: every listed language has its word file.
// NOT TESTED: a real browser (nothing on screen changes in phase 0), a right-to-left language (`dir` is only an enum).
import { describe, test, expect, vi } from 'vitest';
import {
  REGISTRY, DEFAULT_LANGUAGE, ENGLISH, DEVICE_LANGUAGE_KEY, WORD_FILES, knownLanguage, resolveLanguage,
  getDeviceLanguage, setDeviceLanguage, loadMessages, createTranslator,
} from '../src/lib/i18n.js';
// The server's own rule, loaded directly (it imports only its registry file), so the two copies are compared, not
// restated.
import { knownLanguage as serverKnownLanguage, LANGUAGES as SERVER_REGISTRY } from '../../backend/src/lib/languages.js';

const FRENCH = [{ code: 'en' }, { code: 'fr' }];

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
    data,
  };
}

describe('#1282 knownLanguage', () => {
  test('★ #1282 the server\'s rule: both copies give the same answer for every input, with every registry', () => {
    const inputs = [
      'en', 'EN', ' en ', 'en-GB', 'en-US-u-hc-h12', 'fr', 'fr-CA', 'FR-ca', 'fr-BE', 'zh-Hant-TW', 'zh-hans-cn', 'de-CH',
      '', '   ', '__proto__', 'constructor', 'toString', 'valueOf', '../x', 'en/../../etc', 'en_GB', 'en--GB', 'e',
      'a'.repeat(10_000), `en-x${'-aaaaaaaa'.repeat(6)}-bbbbb`, `en-x${'-aaaaaaaa'.repeat(6)}-bbbbbb`,
      null, undefined, 1, true, ['en'], { code: 'en' },
    ];
    const registries = [REGISTRY, FRENCH, [{ code: 'fr' }, { code: 'fr-CA' }], [{ code: 'zh' }, { code: 'zh-Hant' }], []];
    // The registries themselves are one list (backend/test/language-registry.test.js compares the files field by field).
    expect(REGISTRY).toEqual(SERVER_REGISTRY);
    let answered = 0;
    for (const registry of registries) {
      for (const value of inputs) {
        const ours = knownLanguage(value, registry);
        expect(ours, `${String(value).slice(0, 30)} with ${JSON.stringify(registry)}`).toBe(serverKnownLanguage(value, registry));
        if (ours) answered += 1;
      }
    }
    // Control: the table is not all nulls, so "both null" is not the only thing compared.
    expect(answered).toBeGreaterThan(10);
  });

  test('★ #1282 a listed code in any case, trimmed or with a region is the registry code; anything else is null', () => {
    for (const v of ['en', 'EN', ' en ', 'en-GB', 'en-US-u-hc-h12']) expect(knownLanguage(v)).toBe('en');
    for (const v of ['pl', 'toString', '__proto__', '../x', '', 'a'.repeat(10_000), null, ['en'], { code: 'en' }, 7]) {
      expect(knownLanguage(v)).toBeNull();
    }
    expect(knownLanguage('fr-CA', FRENCH)).toBe('fr');
    expect(knownLanguage('fr-CA', [{ code: 'fr' }, { code: 'fr-CA' }])).toBe('fr-CA');
    // The cap: a well-formed tag of 64 characters is read, 65 is refused.
    expect(knownLanguage(`en-x${'-aaaaaaaa'.repeat(6)}-bbbbb`)).toBe('en');
    expect(knownLanguage(`en-x${'-aaaaaaaa'.repeat(6)}-bbbbbb`)).toBeNull();
  });
});

describe('#1282 resolveLanguage', () => {
  test('★ #1282 signed in: the person, then the household, then English; an unknown code from the server is ignored', () => {
    const cases = [
      [{ signedIn: true, user: 'fr', household: 'en' }, 'fr'],
      [{ signedIn: true, user: 'en', household: 'fr' }, 'en'],
      [{ signedIn: true, user: null, household: 'fr' }, 'fr'],
      [{ signedIn: true, user: 'fr-CA', household: 'en' }, 'fr'],
      [{ signedIn: true, user: 'xx', household: 'fr' }, 'fr'],
      [{ signedIn: true, user: '__proto__', household: 'xx' }, 'en'],
      // Signed in, this device's choice and the browser do not count (the person's own setting is the answer).
      [{ signedIn: true, user: null, household: null, device: 'fr', browser: ['fr'] }, 'en'],
    ];
    for (const [input, expected] of cases) expect(resolveLanguage(input, FRENCH), JSON.stringify(input)).toBe(expected);
  });

  test('★ #1282 signed out: this device, then the browser in its order, then the household, then English', () => {
    const cases = [
      [{ device: 'fr', browser: 'en', household: 'en' }, 'fr'],
      [{ device: null, browser: 'fr-CA', household: 'en' }, 'fr'],
      [{ device: 'xx', browser: ['de-DE', 'fr-FR', 'en'], household: 'en' }, 'fr'],
      [{ device: undefined, browser: ['de', 'xx'], household: 'fr' }, 'fr'],
      [{ device: '../x', browser: ['', null], household: 'xx' }, 'en'],
      // Signed out, a person's own setting is not known and is not used even when passed.
      [{ user: 'fr', household: 'en' }, 'en'],
    ];
    for (const [input, expected] of cases) expect(resolveLanguage(input, FRENCH), JSON.stringify(input)).toBe(expected);
  });

  test('#1282 no input is English; the shipped registry answers English for a language it does not list', () => {
    expect(resolveLanguage(undefined, FRENCH)).toBe('en');
    expect(resolveLanguage(null, FRENCH)).toBe('en');
    expect(resolveLanguage({ signedIn: true, user: 'pl', household: 'pl' })).toBe('en');
    expect(resolveLanguage({ browser: 'en-AU' })).toBe('en');
  });
});

describe('#1282 device storage', () => {
  test('★ #1282 a stored value is checked on every read: unknown or hostile is null, a listed one its registry code', () => {
    for (const stored of ['pl', 'xx', '__proto__', '../x', '', 'a'.repeat(10_000)]) {
      expect(getDeviceLanguage({ storage: memoryStorage({ [DEVICE_LANGUAGE_KEY]: stored }) }), stored.slice(0, 20)).toBeNull();
    }
    expect(getDeviceLanguage({ storage: memoryStorage() })).toBeNull();
    expect(getDeviceLanguage({ storage: memoryStorage({ [DEVICE_LANGUAGE_KEY]: 'EN-gb' }) })).toBe('en');
    expect(getDeviceLanguage({ storage: memoryStorage({ [DEVICE_LANGUAGE_KEY]: 'fr-CA' }), registry: FRENCH })).toBe('fr');
  });

  test('★ #1282 only a registry code is written (its canonical code); anything else removes the stored value', () => {
    const storage = memoryStorage();
    expect(setDeviceLanguage('EN-gb', { storage })).toBe('en');
    expect(storage.data.get(DEVICE_LANGUAGE_KEY)).toBe('en');
    expect(setDeviceLanguage('pl', { storage })).toBeNull();
    expect(storage.data.has(DEVICE_LANGUAGE_KEY)).toBe(false);
    expect(setDeviceLanguage('fr-CA', { storage, registry: FRENCH })).toBe('fr');
    expect(storage.data.get(DEVICE_LANGUAGE_KEY)).toBe('fr');
    expect(setDeviceLanguage(null, { storage })).toBeNull();
    expect(storage.data.has(DEVICE_LANGUAGE_KEY)).toBe(false);
  });

  test('#1282 blocked or full storage reads as nothing chosen and a refused write answers null, never throws', () => {
    const blocked = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('QuotaExceededError'); },
      removeItem: () => { throw new Error('SecurityError'); },
    };
    expect(getDeviceLanguage({ storage: blocked })).toBeNull();
    expect(setDeviceLanguage('en', { storage: blocked })).toBeNull();
    expect(setDeviceLanguage('xx', { storage: blocked })).toBeNull();
  });

  // Found by the 2026-12-18 code review: a browser that blocks storage throws on merely READING globalThis.localStorage,
  // and the default used to be evaluated before the try, so both helpers threw.
  test('#1282 a browser whose localStorage getter itself throws reads as nothing chosen and a write answers null', () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new DOMException('Blocked storage', 'SecurityError'); } });
    try {
      expect(getDeviceLanguage()).toBeNull();
      expect(setDeviceLanguage('en')).toBeNull();
    } finally {
      Object.defineProperty(globalThis, 'localStorage', real);
    }
  });

  test('#1282 by default it is this browser\'s localStorage, under nightlight_language', () => {
    localStorage.removeItem('nightlight_language');
    expect(setDeviceLanguage('en')).toBe('en');
    expect(localStorage.getItem('nightlight_language')).toBe('en');
    expect(getDeviceLanguage()).toBe('en');
    localStorage.setItem('nightlight_language', 'xx');
    expect(getDeviceLanguage()).toBeNull();
    localStorage.removeItem('nightlight_language');
  });
});

describe('#1282 loadMessages', () => {
  const frenchWords = { 'live.title': 'En direct' };
  const files = { '../locales/fr.json': vi.fn(async () => ({ default: frenchWords })) };

  test('★ #1282 a listed language loads its own file from the map, and says it is that language', async () => {
    await expect(loadMessages('fr', { registry: FRENCH, files })).resolves.toEqual({ language: 'fr', messages: frenchWords });
    await expect(loadMessages('fr-CA', { registry: FRENCH, files })).resolves.toEqual({ language: 'fr', messages: frenchWords });
    // A module without a default export (an object straight from the loader) is read too.
    const plain = { '../locales/fr.json': async () => frenchWords };
    await expect(loadMessages('fr', { registry: FRENCH, files: plain })).resolves.toEqual({ language: 'fr', messages: frenchWords });
  });

  test('★ #1282 anything else answers English, and says so: unknown, unlisted, no file, a failed or odd chunk', async () => {
    const english = { language: 'en', messages: ENGLISH };
    const fileOfHostile = vi.fn(async () => ({ default: { leaked: 'yes' } }));
    const hostileFiles = { ...files, '../locales/../x.json': fileOfHostile, '../locales/__proto__.json': fileOfHostile };
    for (const code of ['xx', '../x', '__proto__', '', null, ['fr'], 'en', 'EN-gb']) {
      await expect(loadMessages(code, { registry: FRENCH, files: hostileFiles }), String(code)).resolves.toEqual(english);
    }
    expect(fileOfHostile).not.toHaveBeenCalled();
    // A language the shipped registry does not list is not loaded even when the map has a file for it.
    // The spy is on the UNLISTED language's own file: a spy on French's would stay quiet whatever the registry check did.
    const polishFile = vi.fn(async () => ({ default: { 'live.title': 'Na żywo' } }));
    await expect(loadMessages('pl', { files: { ...files, '../locales/pl.json': polishFile } })).resolves.toEqual(english);
    expect(polishFile).not.toHaveBeenCalled();
    // Listed, but no file in the map.
    await expect(loadMessages('fr', { registry: FRENCH, files: {} })).resolves.toEqual(english);
    // The chunk fails to load, or loads something that is not an object of phrases.
    for (const loader of [async () => { throw new Error('chunk gone'); }, async () => null, async () => ({ default: ['x'] }),
      async () => ({ default: 'words' })]) {
      await expect(loadMessages('fr', { registry: FRENCH, files: { '../locales/fr.json': loader } })).resolves.toEqual(english);
    }
  });

  test('#1282 the real build-time map holds a file for every non-English registry language (English is bundled, the registry is not a word file)', async () => {
    // Every non-English registry language is here, which also proves the two negative patterns keep en.json and
    // languages.json out of it.
    const expected = REGISTRY.filter((e) => e.code !== DEFAULT_LANGUAGE).map((e) => `../locales/${e.code}.json`).sort();
    expect(Object.keys(WORD_FILES).sort()).toEqual(expected);
    await expect(loadMessages('en')).resolves.toEqual({ language: 'en', messages: ENGLISH });
    // An unlisted language answers English; French (listed since phase 2h) loads its real word file.
    await expect(loadMessages('pl')).resolves.toEqual({ language: 'en', messages: ENGLISH });
    const french = await loadMessages('fr');
    expect(french.language).toBe('fr');
    expect(french.messages['nav.live']).toBeTruthy();
  });
});

describe('#1282 createTranslator', () => {
  const english = {
    'live.title': 'Live',
    'live.greeting': 'Hello {name}',
    'night.wakes': { one: '{count} wake', other: '{count} wakes' },
    'only.english': 'Only in English',
    'empty.both': '',
  };

  test('★ #1282 a key the language lacks, or leaves empty, falls back to the English phrase', () => {
    const t = createTranslator({ 'live.title': 'En direct', 'only.english': '' }, { language: 'fr', fallback: english });
    expect(t('live.title')).toBe('En direct');
    expect(t('live.greeting', { name: 'Sam' })).toBe('Hello Sam');
    expect(t('only.english')).toBe('Only in English');
  });

  test('★ #1282 a key in no file renders as the key, never an empty string or undefined', () => {
    const t = createTranslator({ 'empty.both': '' }, { language: 'fr', fallback: english });
    for (const key of ['missing.everywhere', 'empty.both', 'constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(t(key), key).toBe(key);
    }
    // Shapes that are not a phrase count as missing too: a number, a list, a plural object with a non-string value.
    const odd = createTranslator({ a: 5, b: ['x'], c: { other: 7 }, d: null }, { language: 'fr', fallback: {} });
    for (const key of ['a', 'b', 'c', 'd']) expect(odd(key, { count: 2 })).toBe(key);
  });

  test('★ #1282 {placeholders}: filled from params; a missing, null or prototype name stays visible as written', () => {
    const t = createTranslator({ g: '{name} woke {count} times at {time}', p: 'a {constructor} b' }, { fallback: {} });
    expect(t('g', { name: 'Sam', count: 3, time: '02:10' })).toBe('Sam woke 3 times at 02:10');
    expect(t('g', { name: 'Sam', count: 0, time: null })).toBe('Sam woke 0 times at {time}');
    expect(t('g')).toBe('{name} woke {count} times at {time}');
    expect(t('g', 'not-an-object')).toBe('{name} woke {count} times at {time}');
    expect(t('p', {})).toBe('a {constructor} b');
  });

  test('★ #1282 plurals: English one/other, the count filled in, and no count reads as other', () => {
    const t = createTranslator({}, { language: 'en', fallback: english });
    expect(t('night.wakes', { count: 1 })).toBe('1 wake');
    expect(t('night.wakes', { count: 0 })).toBe('0 wakes');
    expect(t('night.wakes', { count: 2 })).toBe('2 wakes');
    expect(t('night.wakes')).toBe('{count} wakes');
  });

  for (const code of ['pl', 'ar']) {
    // 1.5 as well: Polish uses `other` only for fractions, so without it the loop could not reach every category.
    test(`★ #1282 plurals (${code}): every count 0..25, 1.5 and 100000 selects a phrase the language defines, never English`, () => {
      const categories = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
      expect(categories.length).toBeGreaterThanOrEqual(4); // the stub must really need more than English's two
      const stub = { 'night.wakes': Object.fromEntries(categories.map((c) => [c, `${code}:${c}:{count}`])) };
      const t = createTranslator(stub, { language: code, fallback: english });
      const rules = new Intl.PluralRules(code);
      const seen = new Set();
      for (const n of [...Array.from({ length: 26 }, (_, i) => i), 1.5, 100000]) {
        const out = t('night.wakes', { count: n });
        expect(out, `${code} ${n}`).toBe(`${code}:${rules.select(n)}:${n}`);
        seen.add(rules.select(n));
      }
      expect([...seen].sort()).toEqual([...categories].sort()); // the counts really reached every category
    });
  }

  test('★ #1282 plurals: a category the language does not supply falls back to the English phrase; an extra one is never used', () => {
    // Polish 2 is 'few'; this stub has no 'few', so English decides, by English's own rule (2 -> other).
    const missingFew = { 'night.wakes': { one: 'pl:one', many: 'pl:many', other: 'pl:other' } };
    const pl = createTranslator(missingFew, { language: 'pl', fallback: english });
    expect(pl('night.wakes', { count: 2 })).toBe('2 wakes');
    expect(pl('night.wakes', { count: 1 })).toBe('pl:one');
    expect(pl('night.wakes', { count: 5 })).toBe('pl:many');
    // German has only one/other: a stray 'few' is harmless.
    const extra = { 'night.wakes': { one: 'de:one', few: 'de:few', other: 'de:other' } };
    const de = createTranslator(extra, { language: 'de', fallback: english });
    for (let n = 0; n <= 25; n += 1) expect(de('night.wakes', { count: n })).not.toBe('de:few');
  });

  test('#1282 a code Intl cannot read uses English plural rules; non-object messages or fallback are treated as empty', () => {
    const t = createTranslator({ w: { one: 'x:one', other: 'x:other' } }, { language: '!!', fallback: {} });
    expect(t('w', { count: 1 })).toBe('x:one');
    expect(t('w', { count: 2 })).toBe('x:other');
    expect(createTranslator(null, { fallback: english })('live.title')).toBe('Live');
    expect(createTranslator(['x'], { fallback: 'nope' })('live.title')).toBe('live.title');
    // The defaults: English and the bundled English words (empty in phase 0, so a key renders as itself).
    expect(createTranslator({ k: 'v' })('k')).toBe('v');
    expect(createTranslator()('k')).toBe('k');
  });
});

// t.variants (translations phase 6): the LIST of sentences a key holds, for the night summary, which picks one by a hash of the night.
describe('#1282 createTranslator: t.variants', () => {
  const english = {
    'v.list': ['en a', 'en b', 'en c'],
    'v.count': { one: ['en one a', 'en one b'], other: ['en other a', 'en other b'] },
    'v.onlyEnglish': ['only a', 'only b'],
  };

  test('the active language\'s list first, a copy the caller may not alter the file through', () => {
    const file = { 'v.list': ['fr a', 'fr b'] };
    const t = createTranslator(file, { language: 'fr', fallback: english });
    expect(t.variants('v.list')).toEqual(['fr a', 'fr b']);
    t.variants('v.list').push('x');
    expect(file['v.list']).toEqual(['fr a', 'fr b']);
  });

  test('a key the language lacks falls back to English\'s list, PER KEY (never half of a list, never the key\'s name)', () => {
    const t = createTranslator({ 'v.list': ['fr a'] }, { language: 'fr', fallback: english });
    expect(t.variants('v.onlyEnglish')).toEqual(['only a', 'only b']);
    expect(t.variants('v.list')).toEqual(['fr a']);
  });

  test('a key in no language answers an empty list, not the key and not undefined', () => {
    const t = createTranslator({}, { language: 'fr', fallback: english });
    expect(t.variants('nowhere')).toEqual([]);
    expect(t.variants('')).toEqual([]);
    expect(t.variants(undefined)).toEqual([]);
  });

  test('a plural object of lists: the language\'s own category for `count`, French one / many / other', () => {
    const fr = { 'v.count': { one: ['fr one'], many: ['fr many'], other: ['fr other'] } };
    const t = createTranslator(fr, { language: 'fr', fallback: english });
    expect(t.variants('v.count', { count: 1 })).toEqual(['fr one']);
    expect(t.variants('v.count', { count: 0 })).toEqual(['fr one']); // French reads 0 as singular; the summary never asks for 0
    expect(t.variants('v.count', { count: 2 })).toEqual(['fr other']);
    expect(t.variants('v.count', { count: 1000000 })).toEqual(['fr many']);
    // No count: Number(undefined) is NaN, which every language reads as `other`.
    expect(t.variants('v.count')).toEqual(['fr other']);
  });

  test('a plural category the language lacks falls back to ENGLISH, by English\'s own rule (not the language\'s)', () => {
    // Polish 2 is `few`, this file has no `few`: English asks about 2 under English rules (other).
    const pl = { 'v.count': { one: ['pl one'], many: ['pl many'], other: ['pl other'] } };
    const t = createTranslator(pl, { language: 'pl', fallback: english });
    expect(t.variants('v.count', { count: 2 })).toEqual(['en other a', 'en other b']);
    expect(t.variants('v.count', { count: 1 })).toEqual(['pl one']);
    // And English's rule reads 1 as `one`, so a Polish file lacking `one` AND `few` gets English's `one` for 1.
    const bare = createTranslator({ 'v.count': { other: ['pl other'] } }, { language: 'pl', fallback: english });
    expect(bare.variants('v.count', { count: 1 })).toEqual(['en one a', 'en one b']);
  });

  test('a list entry ignores the count; a plural entry with no params at all still answers', () => {
    const t = createTranslator({}, { language: 'en', fallback: english });
    expect(t.variants('v.list', { count: 7 })).toEqual(['en a', 'en b', 'en c']);
    expect(t.variants('v.list', 'not-an-object')).toEqual(['en a', 'en b', 'en c']);
    expect(t.variants('v.count', null)).toEqual(['en other a', 'en other b']);
  });

  test('own properties only: \'constructor\', \'toString\' and \'__proto__\' are not keys', () => {
    const t = createTranslator({}, { language: 'fr', fallback: {} });
    for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) expect(t.variants(key), key).toEqual([]);
    // A plural object's categories are own properties too.
    const odd = createTranslator({ 'v.count': Object.create({ other: ['inherited'] }) }, { language: 'fr', fallback: {} });
    expect(odd.variants('v.count', { count: 2 })).toEqual([]);
  });

  test('a malformed entry is "no phrase": members that are not non-empty strings are dropped, a list that ends empty asks the next language', () => {
    const t = createTranslator({
      'v.mixed': ['kept', '', 5, null, ['nested'], 'also kept'],
      'v.empty': ['', 7],
      'v.string': 'a plain string is not a list',
      'v.nullEntry': null,
      'v.badLeaf': { one: 'not a list', other: [''] },
    }, { language: 'fr', fallback: english });
    expect(t.variants('v.mixed')).toEqual(['kept', 'also kept']);
    // The next language is asked, not a blank shown.
    const withFallback = createTranslator({ 'v.list': ['', 7], 'v.count': { one: 'x', other: [] } }, { language: 'fr', fallback: english });
    expect(withFallback.variants('v.list')).toEqual(['en a', 'en b', 'en c']);
    expect(withFallback.variants('v.count', { count: 1 })).toEqual(['en one a', 'en one b']);
    expect(withFallback.variants('v.count', { count: 5 })).toEqual(['en other a', 'en other b']);
    for (const key of ['v.empty', 'v.string', 'v.nullEntry', 'v.badLeaf']) expect(t.variants(key, { count: 2 }), key).toEqual([]);
  });

  test('t() itself is unchanged by a list: a list is "no phrase" for t, which shows the key, as before', () => {
    const t = createTranslator({ 'v.list': ['fr a'] }, { language: 'fr', fallback: {} });
    expect(t('v.list')).toBe('v.list');
    expect(typeof t.variants).toBe('function');
  });

  test('bad inputs never throw: no messages, a fallback that is not an object, a code Intl cannot read', () => {
    expect(createTranslator(null, { fallback: 'nope' }).variants('v.list')).toEqual([]);
    const t = createTranslator({ 'v.count': { one: ['x one'], other: ['x other'] } }, { language: '!!', fallback: {} });
    expect(t.variants('v.count', { count: 1 })).toEqual(['x one']);
    expect(t.variants('v.count', { count: 2 })).toEqual(['x other']);
  });
});
