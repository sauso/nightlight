// Translations phase 3a (issue #1282): which locale dates are printed in (lib/displayLocale.js).
//
// THE INVARIANT, and the test that fails without it: an English install prints exactly what it printed before. English gets the
// same empty locale list the callers always passed, so the formatted text is identical to `Intl.DateTimeFormat([], …)` for every
// shape of date the app prints ("English is byte-identical" below). Another language gets its own names and order, and keeps the
// BROWSER's clock form ("a French app on an English browser keeps 12 hours").
//
// NOT TESTED: a real browser's language list (the lists here are injected; jsdom answers en-US); an engine that reports only
// `hour12` and not `hourCycle` (that fallback in browserHourCycle is read, not run: it needs a fake Intl); the week start (untouched, it
// still comes from the browser in reportFormat.localeWeekStart); right-to-left languages (none are listed).
import { describe, test, expect } from 'vitest';
import { displayLocale, dateFormatter, weekdayInitials, ENGLISH_DISPLAY } from '../src/lib/displayLocale.js';

const NOON = new Date(Date.UTC(2026, 0, 5, 15, 12, 0)); // Monday 5 January 2026, 15:12 UTC

describe('#1282 displayLocale: which locale', () => {
  test('★ English, no language and anything that is not a code give the English display (the same empty list as before)', () => {
    for (const language of ['en', undefined, null, '', 42, {}, ['fr'], true]) {
      expect(displayLocale(language, { languages: ['fr-CA'], hourCycle: 'h23' }), String(language)).toBe(ENGLISH_DISPLAY);
    }
    expect(ENGLISH_DISPLAY.locale).toEqual([]);
    expect(ENGLISH_DISPLAY.hourCycle).toBeUndefined();
  });

  test('★ another language uses the browser\'s own tag for that language, so its region keeps its conventions, AND still lends the browser\'s clock form', () => {
    // The review of phase 3a found the first version lent nothing here: fr-CA is 24-hour, so an English-US browser that merely LISTS
    // French second flipped from 12 to 24 hours the moment French was picked. The hour cycle is the browser's primary, always.
    const d = displayLocale('fr', { languages: ['en-US', 'fr-CA', 'fr'], hourCycle: 'h12' });
    expect(d.locale).toBe('fr-CA');
    expect(d.hourCycle).toBe('h12');
    expect(dateFormatter(d, { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }).format(NOON)).toMatch(/^3\D+12\D+p\.m\./);
  });

  test('with no injected environment it reads the real browser: a French display with a real locale and a real hour cycle', () => {
    const d = displayLocale('fr');
    expect(d).not.toBe(ENGLISH_DISPLAY);
    expect(String(d.locale)).toMatch(/^fr/);
    expect(d.hourCycle).toMatch(/^h(11|12|23|24)$/);
  });

  test('★ a language the browser does not list uses the bare code and borrows the BROWSER\'s clock form (12 or 24 hour)', () => {
    expect(displayLocale('fr', { languages: ['en-US'], hourCycle: 'h12' })).toEqual({ locale: 'fr', hourCycle: 'h12' });
    expect(displayLocale('fr', { languages: ['en-GB'], hourCycle: 'h23' })).toEqual({ locale: 'fr', hourCycle: 'h23' });
    expect(displayLocale('fr', { languages: [], hourCycle: 'h23' }).locale).toBe('fr');
  });

  test('a browser list with junk in it is read safely, and a language no runtime knows falls back to English, never throws', () => {
    expect(displayLocale('fr', { languages: [null, 7, {}, 'fr-FR'], hourCycle: 'h12' }).locale).toBe('fr-FR');
    expect(displayLocale('zz', { languages: ['en-US'], hourCycle: 'h12' })).toBe(ENGLISH_DISPLAY);
    expect(displayLocale('fr', { languages: ['fr-ZZ-bogus-@@'], hourCycle: 'h12' }).locale).toBe('fr');
    // A malformed tag does not hide a good one that comes after it in the same language.
    expect(displayLocale('fr', { languages: ['fr-ZZ-bogus-@@', 'fr-CA'], hourCycle: 'h12' }).locale).toBe('fr-CA');
  });
});

describe('#1282 dateFormatter: what it prints', () => {
  test('★ English is byte-identical to the formatter the app used before, for every shape of date it prints', () => {
    const zones = ['UTC', 'Australia/Melbourne', 'America/New_York', 'Pacific/Auckland'];
    const shapes = [
      { hour: 'numeric', minute: '2-digit' },
      { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' },
      { year: 'numeric', month: 'numeric', day: 'numeric' },
      { weekday: 'short', day: 'numeric', month: 'short' },
      { weekday: 'short', month: 'short', day: 'numeric' },
      { month: 'long', year: 'numeric' },
      { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' },
    ];
    // Two dates either side of a clock change in Melbourne, plus an ordinary one.
    const dates = [NOON, new Date(Date.UTC(2026, 3, 4, 15, 30)), new Date(Date.UTC(2026, 3, 4, 16, 30)), new Date(Date.UTC(2026, 9, 3, 16, 30))];
    let compared = 0;
    for (const timeZone of zones) {
      for (const shape of shapes) {
        for (const d of dates) {
          const was = new Intl.DateTimeFormat([], { ...shape, timeZone }).format(d);
          expect(dateFormatter(ENGLISH_DISPLAY, { ...shape, timeZone }).format(d), `${timeZone} ${JSON.stringify(shape)}`).toBe(was);
          // And a missing display is English too (every older caller).
          expect(dateFormatter(undefined, { ...shape, timeZone }).format(d)).toBe(was);
          compared += 1;
        }
      }
    }
    expect(compared).toBe(zones.length * shapes.length * dates.length);
  });

  test('★ French prints French weekday and month names', () => {
    const fr = displayLocale('fr', { languages: [], hourCycle: 'h12' });
    expect(dateFormatter(fr, { timeZone: 'UTC', weekday: 'long' }).format(NOON)).toBe('lundi');
    expect(dateFormatter(fr, { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(NOON)).toBe('janvier 2026');
    expect(dateFormatter(fr, { timeZone: 'UTC', weekday: 'long' }).format(NOON)).not.toBe(
      new Intl.DateTimeFormat('en', { timeZone: 'UTC', weekday: 'long' }).format(NOON),
    );
  });

  test('★ the browser\'s clock form is kept: 12 hours when the browser uses 12, 24 when it uses 24, and a caller\'s own choice wins', () => {
    const time = { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' };
    const twelve = dateFormatter({ locale: 'fr', hourCycle: 'h12' }, time).format(NOON);
    const twentyFour = dateFormatter({ locale: 'fr', hourCycle: 'h23' }, time).format(NOON);
    expect(twelve).toMatch(/3.12/);
    expect(twelve).toMatch(/PM/i);
    expect(twentyFour).toMatch(/15.12/);
    expect(twentyFour).not.toMatch(/PM/i);
    // A caller that asks for hour12 / hourCycle itself keeps it.
    expect(dateFormatter({ locale: 'fr', hourCycle: 'h12' }, { ...time, hour12: false }).format(NOON)).toMatch(/15.12/);
    expect(dateFormatter({ locale: 'fr', hourCycle: 'h12' }, { ...time, hourCycle: 'h23' }).format(NOON)).toMatch(/15.12/);
    // No hour in the format: nothing is lent (the formatter really has no hour cycle), and the date prints as it does without it.
    const dateOnly = dateFormatter({ locale: 'fr', hourCycle: 'h12' }, { timeZone: 'UTC', month: 'long' });
    expect(dateOnly.format(NOON)).toBe('janvier');
    expect(dateOnly.resolvedOptions().hourCycle).toBeUndefined();
    // No options at all (the About page's build date) is a plain date in the language, not a throw.
    expect(dateFormatter({ locale: 'fr', hourCycle: 'h12' }).format(NOON)).toBe(new Intl.DateTimeFormat('fr').format(NOON));
  });

  test('a timeStyle counts as asking for a time, so the browser\'s clock form is lent to it too', () => {
    const styled = dateFormatter({ locale: 'fr', hourCycle: 'h12' }, { timeZone: 'UTC', timeStyle: 'short' });
    expect(styled.format(NOON)).toMatch(/PM/i);
    expect(dateFormatter({ locale: 'fr', hourCycle: 'h23' }, { timeZone: 'UTC', timeStyle: 'short' }).format(NOON)).toMatch(/15.12/);
  });
});

describe('#1282 weekdayInitials', () => {
  test('★ French gives its own seven initials, Sunday first; the English list (fixed in ClipDatePicker) is what English keeps', () => {
    const fr = weekdayInitials({ locale: 'fr', hourCycle: undefined });
    expect(fr).toEqual(['D', 'L', 'M', 'M', 'J', 'V', 'S']);
    expect(weekdayInitials({ locale: 'en-US', hourCycle: undefined })).toEqual(['S', 'M', 'T', 'W', 'T', 'F', 'S']);
  });
});
