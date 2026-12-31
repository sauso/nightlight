// The languages Nightlight offers, and the one rule that turns a value someone sent or stored into one of them
// (issue #1282, translations phase 0; the design is planning/translations-scope.md).
//
// WHY ONE FUNCTION, ON EVERY READ AS WELL AS EVERY WRITE. A language code always comes from outside: a request body,
// a database column that a hand edit, a restored backup or a later downgrade-and-upgrade may have filled. Only a code
// in the registry is ever accepted, stored or answered. A WRITE of anything else is refused with a 400 (routes/auth.js
// PUT /me, routes/settings.js PUT /). A READ of anything else falls through to the next step of the order
// (resolveLanguage below, and the GET answers map it to null or 'en'); it never becomes an error, so a bad stored value
// cannot break a screen or lock anyone out of one.
//
// THE REGISTRY (../locales/languages.json) HAS A TWIN, frontend/src/locales/languages.json. The image ships only
// backend/src and the built frontend (Dockerfile), so the server cannot read the frontend's copy. The two must stay
// EQUAL in every field: backend/test/language-registry.test.js fails the moment they drift.
//
// Pure: no database, no request. Nothing in phase 0 translates anything yet; this is the foundation the later phases
// (screens, error codes, alerts) build on.
//
// Loaded by a STATIC JSON import, resolved once when the module loads: nothing a request sends can name a file here, and
// the only thing ever looked up is this list. (The plan said readFileSync on a path built from import.meta.url; that
// works in Node, but the web app's test, which loads this module to compare the two copies of knownLanguage, runs under
// jsdom, where import.meta.url is not a file URL. A static import works in both and is no less fixed.)
import registry from '../locales/languages.json' with { type: 'json' };

export const LANGUAGES = Object.freeze(registry.map((entry) => Object.freeze({ ...entry })));

// What every install shows today, and the last step of every fallback. The registry test asserts it is listed and
// `complete`, so falling back to it can never name a language without words.
export const DEFAULT_LANGUAGE = 'en';

// RFC 5646 §4.4.1 says 35 characters hold any tag worth supporting; 64 leaves room and still refuses a 10,000-character
// body before Intl parses it (a long private-use tag such as `en-x-aaaaaaaa-aaaaaaaa-...` is otherwise well formed).
const MAX_TAG_LENGTH = 64;

// The registry code a value means, or null. Steps, in order:
//   1. Only a string. A number, an array or an object is never coerced (`['en']` is not 'en').
//   2. Trim, cap the length, then CANONICALISE with Intl.getCanonicalLocales, so 'EN', 'en-gb' and ' en ' compare as
//      'en' and 'en-GB'. It throws RangeError on anything that is not a well-formed tag ('', '__proto__', '../x',
//      'en/../../etc', 'en_GB'), which is caught here and answered null: a hostile value is just an unknown one.
//   3. Exact match first, then drop one subtag from the right at a time (RFC 4647 §3.4 "Lookup"): 'fr-CA' finds 'fr',
//      'zh-Hant-TW' tries 'zh-Hant' before 'zh'. So a registry entry 'fr-CA' WINS over 'fr' for a Canadian browser,
//      and a region nobody listed still gets the language. Extensions ('-u-hc-h12') are dropped before the walk.
// The registry is compared as a list of codes (Array.some), never as object keys, so 'toString' or 'valueOf', which
// ARE well-formed language tags, cannot reach a prototype property.
// `registry` is a parameter so a test can list a language phase 0 does not ship (a stub 'fr', 'fr-CA').
export function knownLanguage(value, registry = LANGUAGES) {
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

// Which language a person's words should be in: their own choice (users.language, null = not chosen), then the
// household's (settings.language), then English. Each step goes through knownLanguage again, so a stored value that is
// no longer (or never was) in the registry falls through to the next step instead of being used or throwing.
// The per-recipient push text calls it once per device (lib/push.js activePushTokens, #1282 phase 5).
export function resolveLanguage(input, registry = LANGUAGES) {
  const { user, household } = input || {};
  return knownLanguage(user, registry) ?? knownLanguage(household, registry) ?? DEFAULT_LANGUAGE;
}
