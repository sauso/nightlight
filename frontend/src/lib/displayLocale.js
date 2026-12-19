// Translations phase 3 (issue #1282): which locale the app's dates and times are printed in.
//
// WHY IT EXISTS. Until now every date went through `Intl.DateTimeFormat([], …)`, whose `[]` means "the browser's own
// language". A person who picks French in Nightlight but browses in English therefore saw French words around English
// weekday and month names ("Lun" never appeared; "Mon" did). The app's language now decides the NAMES and the ORDER.
//
// THE ONE RULE: ENGLISH STAYS BYTE-IDENTICAL. For English this returns `[]`, exactly what the callers passed before, so an
// English install, in any browser, prints exactly what it printed (every existing test runs unmodified). Only another
// language changes anything.
//
// WHAT STAYS ON THE BROWSER (scope decision 9, planning/translations-scope.md): the clock form (12 or 24 hour), the first
// day of the week and the paper size. The week start is read elsewhere (reportFormat.localeWeekStart, from the browser) and is
// not touched. The clock form is kept here: when the locale we format with is NOT the browser's own tag, the browser's own
// hour cycle is passed along, so a French app on an English-US browser still shows "3:12 PM", not "15:12".
//
// REGION. If the browser's language list has a tag in the same language (the browser says `fr-CA`, the app says `fr`), that tag
// is used, so Canadian French keeps its own date and clock conventions; otherwise the bare code (`fr`) is used. Nothing is
// ever guessed from the timezone or a country (the same rule as docs/translating.md).
import { DEFAULT_LANGUAGE } from './i18n.js';

// What every formatter gets when the app is in English, with no provider, or when the language is not one we can format in.
export const ENGLISH_DISPLAY = Object.freeze({ locale: [], hourCycle: undefined });

// The primary subtag, lower case: 'fr-CA' -> 'fr'.
const primary = (tag) => String(tag).split(/[-_]/)[0].toLowerCase();

function browserLanguages() {
  try {
    if (typeof navigator === 'undefined') return [];
    if (Array.isArray(navigator.languages) && navigator.languages.length) return navigator.languages;
    return navigator.language ? [navigator.language] : [];
  } catch {
    return [];
  }
}

// The browser's own 12/24-hour choice ('h11' | 'h12' | 'h23' | 'h24'), or undefined when the runtime will not say.
function browserHourCycle() {
  try {
    return new Intl.DateTimeFormat([], { hour: 'numeric' }).resolvedOptions().hourCycle;
  } catch {
    return undefined;
  }
}

// `language` is the app's language code ('en', 'fr'). `env` is for tests: { languages, hourCycle }.
export function displayLocale(language, env = {}) {
  if (typeof language !== 'string' || !language || language === DEFAULT_LANGUAGE) return ENGLISH_DISPLAY;
  const languages = env.languages ?? browserLanguages();
  const match = languages.find((tag) => typeof tag === 'string' && primary(tag) === primary(language));
  // A tag the runtime does not know falls back to the bare code instead of throwing later, inside a render.
  // A malformed tag in the browser's list throws RangeError from supportedLocalesOf; that tag is skipped, not the language.
  const known = (tag) => {
    try { return Intl.DateTimeFormat.supportedLocalesOf([tag]).length > 0; } catch { return false; }
  };
  const usable = match && known(match) ? match : null;
  const locale = usable || language;
  if (!known(locale)) return ENGLISH_DISPLAY;
  // The browser's own tag already carries the browser's clock conventions; only a locale chosen by the app needs them lent.
  const hourCycle = usable ? undefined : (env.hourCycle ?? browserHourCycle());
  return Object.freeze({ locale, hourCycle });
}

// Intl.DateTimeFormat for `display`, with the browser's hour cycle added when the formatting asks for an hour and the caller
// did not pick one itself (a caller that says `hour12: true` or `hourCycle: 'h23'` means it).
export function dateFormatter(display, opts) {
  const { locale, hourCycle } = display || ENGLISH_DISPLAY;
  const wantsHour = opts && (opts.hour !== undefined || opts.timeStyle !== undefined);
  const lend = hourCycle && wantsHour && opts.hour12 === undefined && opts.hourCycle === undefined;
  return new Intl.DateTimeFormat(locale, lend ? { ...opts, hourCycle } : opts);
}

// The seven narrow weekday names, Sunday first, in `display`'s language ("D L M M J V S" in French). 2023-01-01 was a Sunday, and
// noon UTC keeps every zone on the same day. Only called for a non-English display: English keeps its own fixed initials.
export function weekdayInitials(display) {
  const f = dateFormatter(display, { weekday: 'narrow', timeZone: 'UTC' });
  return Array.from({ length: 7 }, (_, i) => f.format(new Date(Date.UTC(2023, 0, 1 + i, 12))));
}
