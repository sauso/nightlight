// The words layer (issue #1282, translations phase 0; the design is planning/translations-scope.md).
//
// In-house and dependency-free on purpose (scope decision 2): the app needs a lookup with an English fallback, `{name}`
// placeholders and plurals, and Intl.PluralRules already knows every language's plural categories. No ICU message
// format, no namespaces, no detection plugins. If a language ever needs more than this, revisit it then.
//
// PHASE 0 BUILT THIS FILE ALONE; PHASE 1A MOUNTED IT. I18nContext.jsx wraps it in a provider (which language, when to load
// it, <html lang>) and the first screens (navigation, the Settings hub) call t() through useT(). What is here is the part
// every phase relies on, tested on its own (frontend/test/i18n.test.js); how to add a string is in docs/translating.md.
//
// ONLY REGISTRY CODES, ON EVERY READ. A language value comes from the server (a person's or the household's setting),
// from this device's storage, or from the browser. Each goes through knownLanguage, the same rule as the server's
// (backend/src/lib/languages.js; frontend/test/i18n.test.js runs both on one table of inputs so the copies cannot
// drift), and anything not in the registry is ignored and the next step of the order is used.
//
// THE REGISTRY (../locales/languages.json) has a twin on the server (backend/src/locales/languages.json): the image
// ships only backend/src and the BUILT frontend, so neither side can read the other's file. The two must stay equal in
// every field; backend/test/language-registry.test.js fails when they drift, and also when a listed language has no
// word file here.
import EN from '../locales/en.json';
import LANGUAGES from '../locales/languages.json';

export const REGISTRY = LANGUAGES;
// What every install shows today and the last step of every fallback; the registry test asserts it is listed and
// complete. English words are bundled with the app (the static import above), so the fallback never waits on a request.
export const DEFAULT_LANGUAGE = 'en';
export const ENGLISH = EN;

// The key this device remembers the last language chosen on it under, for the signed-out screens (phase 1 writes it).
// Named like the app's other keys (nightlight_token, nightlight_install_dismissed).
export const DEVICE_LANGUAGE_KEY = 'nightlight_language';

// RFC 5646 §4.4.1: 35 characters hold any tag worth supporting. 64 leaves room and refuses a huge value before Intl
// parses it. Same number as the server's.
const MAX_TAG_LENGTH = 64;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// The registry code a value means, or null. The same steps as the server's knownLanguage (read its comment for the
// why of each): a string only, trimmed and capped; canonicalised by Intl.getCanonicalLocales, whose RangeError on a
// malformed tag ('__proto__', '../x', 'en_GB') is caught and answered null; then exact match first and one subtag fewer
// at a time (RFC 4647 Lookup), so 'fr-CA' finds 'fr' unless the registry lists 'fr-CA' itself. Codes are compared as
// list entries, never as object keys, so 'toString' (a well-formed tag) cannot reach a prototype property.
// `registry` is a parameter so a test can list languages phase 0 does not ship.
export function knownLanguage(value, registry = REGISTRY) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_TAG_LENGTH) return null;
  let candidates;
  try {
    const [canonical] = Intl.getCanonicalLocales(trimmed);
    const subtags = new Intl.Locale(canonical).baseName.split('-');
    candidates = [canonical];
    for (let n = subtags.length; n >= 1; n -= 1) candidates.push(subtags.slice(0, n).join('-'));
  } catch {
    return null;
  }
  for (const candidate of candidates) {
    if (registry.some((entry) => entry.code === candidate)) return candidate;
  }
  return null;
}

// Which language the app's words should be in.
//   Signed in:  the person's own setting -> the household's -> English. The server already answers an unlisted stored
//               value as null (user) or 'en' (household); this checks again, so an older or newer server cannot
//               hand the app a code this build has no words for.
//   Signed out: this device's last choice -> the browser's languages, in its order -> the household's (GET /api/settings
//               answers it without a token) -> English.
// `browser` is navigator.language or navigator.languages (a string or a list). The optional "Follow this device"
// switch the scope describes is phase 1 UI; it only needs this same `browser` input.
// Nothing here ever looks at a timezone or a country: a language is chosen, or it is English (scope, "What it assumes").
export function resolveLanguage(input, registry = REGISTRY) {
  const { signedIn = false, user, household, device, browser } = input || {};
  const browsers = Array.isArray(browser) ? browser : [browser];
  const order = signedIn ? [user, household] : [device, ...browsers, household];
  for (const value of order) {
    const code = knownLanguage(value, registry);
    if (code) return code;
  }
  return DEFAULT_LANGUAGE;
}

// The language last chosen on this device, or null. Validated on EVERY read, not only when it was written: storage is
// per origin and outlives versions, so it can hold a code from a build that listed a language this one does not, or
// anything a person typed into the browser's tools. Storage that is blocked (some private modes throw on access) reads
// as nothing chosen. The default storage is looked up INSIDE the try, not in a parameter default: in a browser that blocks
// storage, merely reading `localStorage` throws, and a default runs before the try (found by the 2026-12-18 code review).
export function getDeviceLanguage({ storage, registry = REGISTRY } = {}) {
  try {
    return knownLanguage((storage ?? globalThis.localStorage).getItem(DEVICE_LANGUAGE_KEY), registry);
  } catch {
    return null;
  }
}

// Remember (or, with anything not in the registry, forget) the language for this device's signed-out screens. Stores the
// registry's own code, as the server does. Returns what was stored, or null. A storage that refuses the write (full,
// blocked) just means the choice is not remembered on this device.
export function setDeviceLanguage(code, { storage, registry = REGISTRY } = {}) {
  const language = knownLanguage(code, registry);
  try {
    const store = storage ?? globalThis.localStorage; // inside the try, for the same reason as getDeviceLanguage
    if (language) store.setItem(DEVICE_LANGUAGE_KEY, language);
    else store.removeItem(DEVICE_LANGUAGE_KEY);
  } catch {
    return null;
  }
  return language;
}

// The word files, as a map Vite builds AT BUILD TIME from the files in src/locales: each a lazy chunk, so only the
// active language is downloaded. English is bundled (imported above) and the registry is not a word file, so both are
// left out. No path is ever built from input: loadMessages validates the code against the registry FIRST and only then
// looks it up as a key in this fixed map, so '../x', or a listed code whose file is missing, can only miss. That closes
// the path-selection hole that a dynamic import of a path built from the code would open (scope, design point 1).
// Exported only so a test can read which files Vite actually put in the map (the negative patterns included).
export const WORD_FILES = import.meta.glob(['../locales/*.json', '!../locales/languages.json', '!../locales/en.json']);

// Load a language's words. Answers { language, messages } with the language the words are ACTUALLY in, so a caller
// never pairs English words with another language's plural rules: an unknown code, English itself, a listed language
// without a word file, or a chunk that fails to load (a deploy replaced it mid-session, a dropped connection) all answer
// English. `files` and `registry` are parameters for the tests: phase 0 ships no word file but English, so the real map
// is empty and the loading branch is proven with a stub (frontend/test/i18n.test.js says so).
export async function loadMessages(code, { registry = REGISTRY, files = WORD_FILES } = {}) {
  const english = { language: DEFAULT_LANGUAGE, messages: EN };
  const language = knownLanguage(code, registry);
  if (!language || language === DEFAULT_LANGUAGE) return english;
  const file = `../locales/${language}.json`;
  if (!Object.hasOwn(files, file)) return english;
  try {
    const loaded = await files[file]();
    const messages = loaded?.default ?? loaded;
    return isPlainObject(messages) ? { language, messages } : english;
  } catch {
    return english;
  }
}

// Plural rules for a language, or English's when the code is not a tag Intl accepts (a translator must never be able to
// throw from a render).
function pluralRules(language) {
  try {
    return new Intl.PluralRules(language);
  } catch {
    return new Intl.PluralRules(DEFAULT_LANGUAGE);
  }
}

// One language's phrase for a key, or undefined when it has none. A phrase is a non-empty string, or, for a key that
// takes a count, an object of plural categories ({ one, other } in English; Polish adds few and many, Arabic zero, two,
// few and many) from which the category Intl.PluralRules picks for `count` is taken. A selector, not a grammar: the
// category must be there exactly. An empty string, a missing category or any other shape counts as "no phrase", so the
// next language is asked instead of a blank being shown. Own properties only, so a key such as 'constructor' cannot
// find a prototype function.
function phraseIn(messages, key, rules, params) {
  if (!Object.hasOwn(messages, key)) return undefined;
  const entry = messages[key];
  if (typeof entry === 'string') return entry === '' ? undefined : entry;
  if (!isPlainObject(entry)) return undefined;
  const category = rules.select(Number(params.count));
  const phrase = Object.hasOwn(entry, category) ? entry[category] : undefined;
  return typeof phrase === 'string' && phrase !== '' ? phrase : undefined;
}

// One language's VARIANTS for a key, or undefined when it has none (translations phase 6, the night summary). A variants entry is
// a list of sentences: an array of non-empty strings, or, for a key that takes a count, a plural object whose leaves are such
// arrays ({ one: [...], other: [...] }). The category is chosen exactly as phraseIn chooses it, by Intl.PluralRules for `count`.
// Own properties only ('constructor' is not a key); a member that is not a non-empty string is DROPPED, and a list that ends up
// empty (or an entry of any other shape, a plain string included) counts as "no phrase", so the next language is asked rather
// than a blank being shown. Dropping a member shifts the later ones down, which is why the caller picks an index from the
// length of the list it GOT: it never indexes the file's own array.
function variantsIn(messages, key, rules, params) {
  if (!Object.hasOwn(messages, key)) return undefined;
  const entry = messages[key];
  let list = entry;
  if (isPlainObject(entry)) {
    const category = rules.select(Number(params.count));
    list = Object.hasOwn(entry, category) ? entry[category] : undefined;
  }
  if (!Array.isArray(list)) return undefined;
  const clean = list.filter((v) => typeof v === 'string' && v !== '');
  return clean.length > 0 ? clean : undefined;
}

// `{name}` -> params.name. A placeholder with no value is left as written, so a missing parameter shows as `{name}` on
// screen (visible, and a test can see it) rather than vanishing into a sentence that silently reads wrong.
function interpolate(phrase, params) {
  return phrase.replace(/\{(\w+)\}/g, (whole, name) =>
    Object.hasOwn(params, name) && params[name] != null ? String(params[name]) : whole);
}

// t(key, params) for one language. The order, for every key:
//   1. the active language's phrase (its own plural category for `count`);
//   2. else the ENGLISH phrase (English's category for `count`): a missing key, an empty one or a missing plural
//      category falls back to English, so a language still being translated ('partial') shows English for the rest;
//   3. else the key itself. A MISSING key never comes out as an empty string or undefined: it shows as its name, which
//      a person reports and a test finds. (No console warning in this phase.) What a phrase says is what it says: a caller
//      who passes an empty value for a placeholder gets the phrase with that part empty.
export function createTranslator(messages, { language = DEFAULT_LANGUAGE, fallback = EN } = {}) {
  const active = isPlainObject(messages) ? messages : {};
  const english = isPlainObject(fallback) ? fallback : {};
  const activeRules = pluralRules(language);
  const englishRules = pluralRules(DEFAULT_LANGUAGE);
  function t(key, params) {
    const values = isPlainObject(params) ? params : {};
    const phrase = phraseIn(active, key, activeRules, values) ?? phraseIn(english, key, englishRules, values);
    return phrase === undefined ? String(key) : interpolate(phrase, values);
  }
  // t.variants(key, params) -> the LIST of sentences a key holds, for the night summary (phase 6): it says one of several
  // wordings, picked by a hash of the night, so the caller needs the list and not one string. SEPARATE FROM t() ON PURPOSE:
  // t() answers one string and, for a key that is missing everywhere, the key's own name; a list has no such honest
  // fallback (the name of a key is not a sentence, and a list of one name would be picked and shown). So this answers [] when
  // no language has the key and the caller skips the sentence. The order is t()'s: the active language's list (its plural
  // category for `count`), else ENGLISH's (English's category), else []. The fallback is PER KEY: a language that has only some
  // of the summary's keys shows its own sentence for those and English for the rest, never half of a list.
  t.variants = (key, params) => {
    const values = isPlainObject(params) ? params : {};
    return variantsIn(active, key, activeRules, values) ?? variantsIn(english, key, englishRules, values) ?? [];
  };
  return t;
}

// A no-op marker for a key that is stored in DATA (an array of tabs or rows) and translated later, where it is shown:
//   const TABS = [{ to: '/', labelKey: tk('nav.live') }];   ...   t(tab.labelKey)
// It returns its argument and nothing else. It exists so the key guard (test/i18nKeys.test.js) can SEE the key: the guard
// scans the source for t('...') and tk('...') literals, and a key assembled at run time (t(`nav.${name}`)) is invisible
// to it, so that form is not allowed. Phase 1a.
export const tk = (key) => key;

// MARKUP INSIDE A SENTENCE ("Your username is <strong>sam</strong>"), phase 1b. A translator writes ONE whole sentence, in
// any word order, with a plain {username} in it, and the screen still gets its bold. The screen passes the value wrapped in
// MARKER on both sides (t('invite.usernameLine', { username: `${MARKER}${name}${MARKER}` })) and splitAround cuts the
// translated sentence at MARKER, so the bold lands on exactly the value wherever the translator put it. Not HTML in the
// phrase: a word file is data from outside the app, and dangerouslySetInnerHTML on it would be an injection hole.
//
// MARKER is a Unicode private-use character: assigned to no script, so it is in no translator's sentence and no username by
// accident. A value that DID contain it would shift every cut after it, so a caller strips it from the value first (stripMarker).
export const MARKER = '';
export const stripMarker = (value) => String(value ?? '').replaceAll(MARKER, '');

// The sentence as parts in order: [{ text, marked }]. Parts at odd positions sit between two markers and are `marked`.
//   - two markers (one value): before, the value (marked), after. A value shown twice marks both, each between its own pair.
//   - NO marker (a translation that dropped {username}; checkLanguage in i18nKeys.test.js already flags that in CI): one
//     part, the whole sentence, nothing marked. The sentence is shown, never blank, and nothing throws.
//   - an UNPAIRED marker (an odd number of them: not reachable from our own call, which always writes both): nothing is
//     marked, the markers are dropped and the sentence is shown whole. Guessing which half to bold would be worse.
// Empty parts are kept (an empty value is a marked part with no text) so the caller can render the same shape every time.
export function splitAround(phrase, marker = MARKER) {
  const text = String(phrase ?? '');
  if (!marker) return [{ text, marked: false }];
  const pieces = text.split(marker);
  if (pieces.length % 2 === 0) return [{ text: pieces.join(''), marked: false }];
  return pieces.map((piece, index) => ({ text: piece, marked: index % 2 === 1 }));
}
