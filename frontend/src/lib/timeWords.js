// Translations phase 3b (issue #1282): the words around an age, a duration and a number of seconds.
//
// WHY THIS FILE EXISTS. Six screens each had their own copy of "3m ago", six places built "7h 12m" and seven printed "42s", all in
// English whatever the app's language. The WORDS are now keys (time.*), so French says "il y a 3 min", "7 h 12 min" and "42 s".
//
// WHAT IT DELIBERATELY DOES NOT DO: the ARITHMETIC. Four of the copies round differently (EventLog and RecentAlerts round to the
// nearest minute, Account and SettingsUsers floor, the ESPHome age has its own thresholds), and each is pinned by tests and by what a
// person has seen. Merging them would move a displayed number, so each caller still works out its own count and unit and this file
// only words the result. ENGLISH IS BYTE-IDENTICAL: the English phrases are exactly the old strings ("3m ago", "7h 12m", "42s").
//
// The `t` parameter defaults to the English translator so a plain function (no component, no provider: the report and PDF code, the
// tests) keeps printing what it always printed. A component passes its own `t` and gets its language.
import { createTranslator } from './i18n.js';

const english = createTranslator({});

// "just now" | "5m ago" | "3h ago" | "2d ago": the compact age in the logs and on the sessions lists.
// `unit` is 'now' | 'm' | 'h' | 'd'; `n` is the count the caller worked out.
export function agoShort(t = english, unit, n) {
  switch (unit) {
    case 'now': return t('time.ago.now');
    case 'm': return t('time.ago.minutes', { n });
    case 'h': return t('time.ago.hours', { n });
    case 'd': return t('time.ago.days', { n });
    default: throw new Error(`timeWords.agoShort: unknown unit ${unit}`); // a typo must not read as "days"
  }
}

// "less than a minute ago" | "{n} s ago" | "{n} min ago" | "{n} h ago" | "{n} days ago": the ESPHome ages, spelled out a little more.
// `unit` is 'less' | 's' | 'm' | 'h' | 'd'.
export function agoLong(t = english, unit, n) {
  switch (unit) {
    case 'less': return t('time.agoLong.lessThanMinute');
    case 's': return t('time.agoLong.seconds', { n });
    case 'm': return t('time.agoLong.minutes', { n });
    case 'h': return t('time.agoLong.hours', { n });
    case 'd': return t('time.agoLong.days', { n });
    default: throw new Error(`timeWords.agoLong: unknown unit ${unit}`);
  }
}

// "24h": a whole number of hours as a window ("last 24h"), not a duration with minutes.
export const hoursText = (t = english, n) => t('time.hours', { n });

// "42s": a clip, a recording or a timelapse's length.
export const secondsText = (t = english, n) => t('time.seconds', { n });

// "7h 12m" / "45m": minutes as hours and minutes. The caller passes whole minutes (or decides what null reads as).
export function durationText(t = english, min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? t('time.dur.hm', { h, m }) : t('time.dur.m', { m });
}
