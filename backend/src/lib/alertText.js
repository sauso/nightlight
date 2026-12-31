// The words of the notifications the server sends, in a language (issue #1282, translations phase 5; the design is
// planning/translations-scope.md, phase 5).
//
// The phone app's own push (Firebase) is worded in EACH RECIPIENT'S language: lib/push.js asks an alert's composer
// for its title and text once per language among the devices it sends to. Pushover, ntfy and Gotify each deliver to
// one shared household destination, so they are worded in the HOUSEHOLD language (householdTranslator below), and so
// are their "Send test" messages. docs/notifications.md ("Language") says so, with the limits.
//
// The phrases live in ../locales/<code>.json, one flat file per language, keys `alert.<area>.<name>`, `{name}`
// placeholders, and plural phrases as objects of Intl.PluralRules categories keyed on `count`: the same shape as the
// web app's word files (frontend/src/lib/i18n.js), which the server cannot import (the image ships backend/src only).
// backend/test/alert-text.test.js holds the files to the web app's rules (keys, placeholders, plural forms).
//
// The order for every phrase, and the two places it differs from the web app on purpose:
//   1. the language's own phrase, if it has one (its own plural category for `count`);
//   2. else the English phrase (English's category);
//   3. else LAST_RESORT, never the key name and never an empty string.
//   (a) A phrase is used only if EVERY `{name}` it needs is a param the call sent; otherwise the next step is asked.
//       The web app leaves a missing placeholder on screen as `{name}` so a person reports it; a lock screen must
//       never show a literal `{minutes}`. What a phrase needs is decided on the PHRASE (its own placeholders plus
//       every placeholder English uses for the key, in any plural category), never by scanning the finished text for
//       braces: a camera named `Cam {1}` is a value, not a missing placeholder (plan review M3). The union over
//       English's categories is the web app's guard rule (frontend/test/i18nKeys.test.js): a French `many` phrase has
//       no English twin to compare with, so it is held to what the key needs in English as a whole.
//   (b) The files are read with fs, and only for a code that is in the language registry (knownLanguage): no path is
//       ever built from a value someone sent or stored, which closes the path-selection hole the scope names. A
//       registry language with no file here (a `partial` language whose alerts are not translated yet) reads English.
//
// Synchronous and cached (plan review L5): a file is read once per process, the first time a language is asked for.
// A file that cannot be read or parsed is caught here and that language reads English; nothing here throws, at import
// or later (detectionAlert.js loads with the detectors at boot, and an alert must never fail on its words).
//
// What stays English whatever the language (docs/notifications.md): the clock form of a time (`HH:MM`, 24 h, in the
// app's timezone), the log lines (they are for whoever runs the server), the Android channel name and the app's
// fallback banner words (frontend/src/lib/pushNotifications.js, which has no language to read).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import db from '../db.js';
import { knownLanguage, resolveLanguage, DEFAULT_LANGUAGE, LANGUAGES } from './languages.js';

const LOCALES_DIR = fileURLToPath(new URL('../locales/', import.meta.url));

// What t() answers when neither the language nor English has a usable phrase: a key that is not in en.json, or a call
// that did not send a value the phrase needs. Both are programming errors the guard tests catch (every key used is in
// en.json; every call sends its values), so a person should never see it. The app's own name, as the Gotify sender
// already uses for an untitled message: it reads as "something from Nightlight", where a key name would read as a bug
// and an empty string would make Firebase refuse the message.
export const LAST_RESORT = 'Nightlight';

const PLACEHOLDER = /\{(\w+)\}/g;
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const placeholdersIn = (phrase) => [...phrase.matchAll(PLACEHOLDER)].map((m) => m[1]);
// Every phrase an entry holds: the string itself, or each plural category's.
const phrasesOf = (entry) => (typeof entry === 'string' ? [entry] : isPlainObject(entry) ? Object.values(entry).filter((p) => typeof p === 'string') : []);

function readWords(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null; // missing (ENOENT) or malformed: that language reads English
  }
}

// English's rules when the code is one Intl refuses: a translator must never throw.
function pluralRules(code) {
  try {
    return new Intl.PluralRules(code);
  } catch {
    return new Intl.PluralRules(DEFAULT_LANGUAGE);
  }
}

// One language's phrase for a key, or undefined. A plural entry picks the category Intl.PluralRules gives for `count`
// (a selector, not a grammar: the category must be there); an empty string, a missing category or any other shape is
// "no phrase", so the next step is asked. Own properties only, so a key such as 'constructor' finds nothing.
function phraseIn(words, key, rules, params) {
  if (!words || !Object.hasOwn(words, key)) return undefined;
  const entry = words[key];
  if (typeof entry === 'string') return entry === '' ? undefined : entry;
  if (!isPlainObject(entry)) return undefined;
  const category = rules.select(Number(params.count));
  const phrase = Object.hasOwn(entry, category) ? entry[category] : undefined;
  return typeof phrase === 'string' && phrase !== '' ? phrase : undefined;
}

// `{name}` -> params.name, in ONE pass with a replacer function: a value is inserted as it is and never scanned again,
// so a camera named `Cam {suffix}` or `$&` stays exactly that. A placeholder with no value is left as written; step (a)
// above means a phrase with one is never chosen, so this only shows if that check is broken (the guard mutant).
function interpolate(phrase, params) {
  return phrase.replace(PLACEHOLDER, (whole, name) => (Object.hasOwn(params, name) ? String(params[name]) : whole));
}

// A translator family over one folder of word files. The module's own (below) reads ../locales with the real
// registry; a test builds one over a temporary folder (a malformed file, a listed language with no file).
export function createAlertText({ dir = LOCALES_DIR, registry = LANGUAGES } = {}) {
  const english = readWords(path.join(dir, `${DEFAULT_LANGUAGE}.json`)) ?? {};
  const englishRules = pluralRules(DEFAULT_LANGUAGE);
  const loaded = new Map(); // registry code -> words, or null when the file is missing or broken (asked once)
  const wordsFor = (code) => {
    if (code === DEFAULT_LANGUAGE) return english;
    if (!loaded.has(code)) loaded.set(code, readWords(path.join(dir, `${code}.json`)));
    return loaded.get(code);
  };
  // Every placeholder English uses for a key, across its plural categories (step (a) above).
  const neededByEnglish = (key) => (Object.hasOwn(english, key) ? phrasesOf(english[key]).flatMap(placeholdersIn) : []);

  // t(key, params) for one language. `language` is any value: only a registry code is used, anything else is English.
  // A param counts as sent when the call passes it at all, whatever its value: the English text then reads exactly as
  // the old template literal did, even for a value that should never occur (`null wakes`), rather than changing it.
  function alertTranslator(language) {
    const code = knownLanguage(language, registry) ?? DEFAULT_LANGUAGE;
    const words = wordsFor(code);
    const rules = code === DEFAULT_LANGUAGE ? englishRules : pluralRules(code);
    const t = (key, params) => {
      const values = isPlainObject(params) ? params : {};
      const usable = (phrase) =>
        phrase !== undefined && [...neededByEnglish(key), ...placeholdersIn(phrase)].every((name) => Object.hasOwn(values, name));
      let phrase = phraseIn(words, key, rules, values);
      if (!usable(phrase)) phrase = phraseIn(english, key, englishRules, values);
      if (!usable(phrase)) return LAST_RESORT;
      return interpolate(phrase, values);
    };
    // The language the words are actually in (English when the language has no file), for logs and tests.
    t.language = words ? code : DEFAULT_LANGUAGE;
    return t;
  }
  return { alertTranslator };
}

export const { alertTranslator } = createAlertText();

// The household language (settings.language), as a registry code: what Pushover, ntfy and Gotify are worded in, and
// the default behind each person's own choice on the app's push (lib/push.js). Read on EVERY call, never cached: an
// admin who changes it expects the next alert to follow. A value that is not in the registry (a hand edit, a downgrade
// and upgrade) or a database that cannot be read is English, never an error.
export function householdLanguage() {
  try {
    return resolveLanguage({ household: db.prepare('SELECT language FROM settings WHERE id = ?').get('app')?.language });
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

// The translator for the shared channels (Pushover, ntfy, Gotify) and their test messages. Never a person's own
// language: these destinations are read by everyone on them, so one person's choice must not decide for the rest.
export function householdTranslator() {
  return alertTranslator(householdLanguage());
}
