// THE NIGHT SUMMARY'S WORDS, PER LANGUAGE (issue #1282, translations phase 6).
//
// The sentences live in the word files as `summary.*` keys (lists of variants; plural objects of lists for the wake-up count),
// and the library in lib/nightSummaryPhrases.js keeps only the SHAPE (which keys and groups exist). This file holds every
// language's file to that shape. It is the place i18nKeys.test.js hands the `summary.` prefix to: that guard checks ordinary
// keys by one union of placeholders per key, which is wrong for a list of variants whose groups differ (see SUMMARY_PREFIX there).
//
// THE CLAIMS, each with the test that fails without it:
//   - a language's keys are keys English has, each with EVERY group or none ("a key is all or nothing"), 1 to 4 variants a list,
//     every variant keeps the placeholders ALL English variants of its group have and invents none, a plural group has every
//     category the language's own plural rules have                                  "the shape guard, on every registered language"
//   - the `summary.` keys in en.json are EXACTLY what the server's key table and the shape table imply: no stray key, none missing
//                                                                                    "the key set"
//   - the guard can fail (a stray key, half a key, 5 variants, a lost or invented placeholder, a missing plural form)  "the guard catches what it claims"
//   - every wake-up count, in every language (and a stub with Polish's and Arabic's rules), selects a sentence: `none` for 0 and
//     never an Arabic `zero`; a count that is not a whole number selects the plural sentence           "every count selects a sentence"
//   - a key (or a plural category, or a whole list) a language lacks reads in English, never as a key name or a blank  "per-key English fallback"
//   - a newer server's unknown key or headline never throws, with a French translator too             "never throws"
//   - French really reads French, with a 24-hour clock in the person's form, and English is untouched    "French reads French"
//
// NOT CHECKED HERE: that the French reads well (it is a machine draft, status `partial`); that is the native reader's sign-off,
// recorded as `reviewedBy` in test/voice/fr.json, which the voice test (nightSummaryVoice.test.jsx) holds.
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { REGISTRY, ENGLISH, createTranslator } from '../src/lib/i18n.js';
import {
  SHAPE, phraseKey, pluralCount, nightSummaryText, nightBlurbText, headlineText,
} from '../src/lib/nightSummaryPhrases.js';
import { HEADLINE_KEYS, OBSERVATION_PARAMS, DIRECTIONS } from '../../backend/src/lib/nightSummaryKeys.js';
import { shapeEntries, summaryProblems } from './helpers/summaryWords.js';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
// Relative to the frontend folder, where the tests run (as i18nKeys.test.js does).
const LANGUAGES = REGISTRY.map((entry) => ({ entry, messages: entry.code === 'en' ? ENGLISH : readJson(`src/locales/${entry.code}.json`) }));
const hasSummary = (messages) => Object.keys(messages).some((k) => k.startsWith('summary.'));
const FR = LANGUAGES.find((l) => l.entry.code === 'fr').messages;
const frT = createTranslator(FR, { language: 'fr' });
const PLURAL_KEYS = ['wake_ups', 'wake_ups_so_far'];
const without = (messages, ...keys) => Object.fromEntries(Object.entries(messages).filter(([k]) => !keys.includes(k)));
const clone = (v) => JSON.parse(JSON.stringify(v));
// French writes "10 h 0 min" (a no-break space between a number and its unit, as time.dur.* does); a test that spells a duration
// writes it with ordinary spaces and compares through this.
const flat = (text) => String(text).replace(/ /g, ' ');

describe('the night summary\'s words, on every registered language', () => {
  test('precondition: English and French are listed, both have summary words, and the loop below is not vacuous', () => {
    const withWords = LANGUAGES.filter((l) => hasSummary(l.messages)).map((l) => l.entry.code);
    expect(withWords).toEqual(expect.arrayContaining(['en', 'fr']));
  });

  test('the shape guard, on every registered language: no problems', () => {
    for (const { entry, messages } of LANGUAGES) {
      expect({ code: entry.code, problems: summaryProblems(ENGLISH, messages, entry) }).toEqual({ code: entry.code, problems: [] });
    }
  });

  test('French is a partial machine draft: it must NOT be registered complete (a native reader signs that, not a build)', () => {
    expect(REGISTRY.find((e) => e.code === 'fr').status).toBe('partial');
  });
});

describe('the key set: en.json holds exactly what the server\'s key table and the shape table imply', () => {
  const implied = shapeEntries({}).map((e) => e.textKey).sort();
  const actual = Object.keys(ENGLISH).filter((k) => k.startsWith('summary.')).sort();

  test('the shape table lists the same headline and observation keys as the server (a key added on one side only fails here)', () => {
    expect(Object.keys(SHAPE.headline).sort()).toEqual([...HEADLINE_KEYS].sort());
    expect(Object.keys(SHAPE.observation).sort()).toEqual(Object.keys(OBSERVATION_PARAMS).sort());
  });

  test('the blurb\'s sentences are the pairs the server\'s directions make', () => {
    const expected = ['stretch_settle', ...DIRECTIONS.map((d) => `stretch_settle_${d}`), ...DIRECTIONS.map((d) => `usual_${d}`)];
    expect(Object.keys(SHAPE.blurb).sort()).toEqual(expected.sort());
  });

  test('no stray summary key in en.json and none missing', () => {
    expect(implied.length).toBeGreaterThan(40); // precondition: the set is not empty
    expect(actual).toEqual(implied);
  });

  test('the guard sees both failures (fixtures: a stray key, a missing key)', () => {
    const stray = [...actual, 'summary.invented.all'].sort();
    expect(stray).not.toEqual(implied);
    expect(actual.slice(1)).not.toEqual(implied);
  });
});

describe('the guard catches what it claims (fixtures: a tampered copy of the real files)', () => {
  const partial = { code: 'fr', status: 'partial' };
  const problemsOf = (messages, entry = partial) => summaryProblems(ENGLISH, messages, entry);

  test('a stray summary key', () => {
    expect(problemsOf({ ...FR, 'summary.invented.all': ['x.'] })).toEqual(['fr: "summary.invented.all" is not a summary key']);
  });

  test('half a key is a problem, a whole key left out is not (partial), but is for a complete language', () => {
    const half = without(FR, 'summary.total_sleep_vs_usual.less');
    expect(problemsOf(half)).toEqual(['fr: "summary.total_sleep_vs_usual.less" is missing, but its sibling groups are not (a key is all or nothing)']);
    const whole = without(FR, 'summary.total_sleep_vs_usual.more', 'summary.total_sleep_vs_usual.less', 'summary.total_sleep_vs_usual.about_the_same');
    expect(problemsOf(whole)).toEqual([]);
    expect(problemsOf(whole, { code: 'fr', status: 'complete' })).toEqual(['fr: "observation/total_sleep_vs_usual" is missing (the language is "complete")']);
  });

  test('5 variants, an empty list, an empty string and a non-string', () => {
    const list = FR['summary.total_sleep.all'];
    expect(problemsOf({ ...FR, 'summary.total_sleep.all': [...list, 'Un {minutes}.', 'Deux {minutes}.'] })).toEqual(['fr: "summary.total_sleep.all" has 6 variants (1 to 4 are allowed)']);
    expect(problemsOf({ ...FR, 'summary.total_sleep.all': [] })).toEqual(['fr: "summary.total_sleep.all" has 0 variants (1 to 4 are allowed)']);
    expect(problemsOf({ ...FR, 'summary.total_sleep.all': ['{minutes}.', ''] })).toEqual(['fr: "summary.total_sleep.all"[1] is not a non-empty string']);
    expect(problemsOf({ ...FR, 'summary.total_sleep.all': ['{minutes}.', 5] })).toEqual(['fr: "summary.total_sleep.all"[1] is not a non-empty string']);
    expect(problemsOf({ ...FR, 'summary.total_sleep.all': 'a plain string' })).toEqual(['fr: "summary.total_sleep.all" must be a list of variants']);
  });

  test('a lost placeholder, one English variants all have; an invented one', () => {
    const list = FR['summary.total_sleep_vs_usual.more'];
    expect(problemsOf({ ...FR, 'summary.total_sleep_vs_usual.more': ['Plus que d’habitude ({usual_minutes}).', ...list.slice(1)] }))
      .toEqual(['fr: "summary.total_sleep_vs_usual.more"[0] lost {minutes}']);
    expect(problemsOf({ ...FR, 'summary.total_sleep_vs_usual.more': ['{minutes} et {usual_minutes} et {name}.', ...list.slice(1)] }))
      .toEqual(['fr: "summary.total_sleep_vs_usual.more"[0] has {name}, which English does not']);
    // A headline has no placeholder at all.
    expect(problemsOf({ ...FR, 'summary.headline.settled': ['Calme {minutes}.'] })).toEqual(['fr: "summary.headline.settled"[0] has {minutes}, which English does not']);
  });

  test('plural: a missing category, a plural group that is a list, and a form that needs {count} when English\'s same form has none', () => {
    const count = clone(FR['summary.wake_ups.count']);
    const { many: _gone, ...noMany } = count;
    expect(problemsOf({ ...FR, 'summary.wake_ups.count': noMany })).toEqual(['fr: "summary.wake_ups.count" has no "many" form']);
    expect(problemsOf({ ...FR, 'summary.wake_ups.count': ['{count} réveils.'] })).toEqual(['fr: "summary.wake_ups.count" must have plural forms']);
    // English's `one` sentences say "One wake-up" with no number; a French `one` that prints {count} is not what English does.
    expect(problemsOf({ ...FR, 'summary.wake_ups.count': { ...count, one: ['{count} réveil a été compté.'] } }))
      .toEqual(['fr: "summary.wake_ups.count.one"[0] has {count}, which English does not']);
    // A French `many` is checked against English's `other`: {count} is required there.
    expect(problemsOf({ ...FR, 'summary.wake_ups.count': { ...count, many: ['Beaucoup de réveils.'] } }))
      .toEqual(['fr: "summary.wake_ups.count.many"[0] lost {count}']);
  });

  test('a Polish-style language needs one, few, many and other', () => {
    const plural = (cats) => Object.fromEntries(cats.map((c) => [c, [c === 'one' ? 'Un réveil.' : '{count} réveils.']]));
    const pl = (cats) => ({ 'summary.wake_ups.count': plural(cats), 'summary.wake_ups.none': ['Aucun réveil.'] });
    // Only the wake_ups key is present: the rest are left out whole, which a partial language may do.
    const ok = summaryProblems(ENGLISH, pl(['one', 'few', 'many', 'other']), { code: 'pl', status: 'partial' });
    expect(ok.filter((p) => /wake_ups\.count/.test(p))).toEqual([]);
    const bad = summaryProblems(ENGLISH, pl(['one', 'many', 'other']), { code: 'pl', status: 'partial' });
    expect(bad).toContain('pl: "summary.wake_ups.count" has no "few" form');
  });
});

describe('every count selects a sentence, in every language', () => {
  const COUNTS = [...Array.from({ length: 26 }, (_, i) => i), 100000, 1000000, -1, 1.5, 0.5, 2.5];
  const observation = (key, count) => ({ headline: { key: 'typical' }, seed: 's', observations: [{ key, params: { count } }] });

  for (const { entry, messages } of LANGUAGES.filter((l) => hasSummary(l.messages))) {
    test(`${entry.code}: counts 0..25, 100000, 1e6, -1, 1.5, 0.5 and 2.5 each read a sentence with no { left in it, for every plural key`, () => {
      const t = createTranslator(messages, { language: entry.code });
      for (const key of PLURAL_KEYS) {
        for (const count of COUNTS) {
          const line = nightSummaryText(observation(key, count), { t }).observations[0];
          expect([entry.code, key, count, typeof line]).toEqual([entry.code, key, count, 'string']);
          expect([entry.code, key, count, line.includes('{')]).toEqual([entry.code, key, count, false]);
        }
        // NaN and Infinity are dropped by the formatter before a sentence is chosen (nothing to print); the PICK still answers.
        for (const bad of [NaN, Infinity, -Infinity, undefined, 'x']) {
          expect(nightSummaryText(observation(key, bad), { t }).observations).toEqual([]);
          expect(t.variants(phraseKey('observation', key, 'count'), { count: pluralCount(bad) }).length, `${key} ${String(bad)}`).toBeGreaterThan(0);
        }
      }
    });
  }

  // A language whose rules English and French do not have. Each category's sentence names itself, so the sentence says which
  // category was asked for.
  for (const code of ['pl', 'ar']) {
    test(`${code}: a stub with the language's own plural categories gets each one asked for, and 0 is the \`none\` sentence, never the \`zero\` category`, () => {
      const rules = new Intl.PluralRules(code);
      const categories = rules.resolvedOptions().pluralCategories;
      expect(categories.length).toBeGreaterThanOrEqual(4); // precondition: more than English's two
      const stub = {
        'summary.wake_ups.none': ['NONE'],
        'summary.wake_ups.count': Object.fromEntries(categories.map((c) => [c, [`${c.toUpperCase()} {count}`]])),
      };
      const t = createTranslator(stub, { language: code });
      const seen = new Set();
      for (const count of [...Array.from({ length: 26 }, (_, i) => i), 100000]) {
        const line = nightSummaryText(observation('wake_ups', count), { t }).observations[0];
        if (count === 0) { expect(line).toBe('NONE'); continue; }
        const category = rules.select(count);
        seen.add(category);
        expect(line, `${code} ${count}`).toBe(`${category.toUpperCase()} ${count}`);
      }
      // Every category reachable from a whole number >= 1 was reached (Polish `other` is only for fractions, Arabic `zero` only for 0).
      expect([...seen].sort()).toEqual(categories.filter((c) => c !== 'zero' && (code !== 'pl' || c !== 'other')).sort());
      // A count that is not a whole number reads as 2, in the language's own rule.
      expect(nightSummaryText(observation('wake_ups', 1.5), { t }).observations[0]).toBe(`${rules.select(2).toUpperCase()} 2`);
    });
  }
});

describe('the per-key English fallback', () => {
  const SEED = 'child-a|2026-03-10';
  const settling = { headline: { key: 'typical' }, seed: SEED, observations: [{ key: 'settling_time', params: { minutes: 12 } }] };
  // The sentence is English but the duration inside it follows the app's language (the translator is French): "12 min", not "12m".
  const ENGLISH_SETTLING = ENGLISH['summary.settling_time.all'].map((s) => s.replace('{minutes}', '12 min'));

  test('a French file missing one key says that sentence in English, and the rest in French', () => {
    const t = createTranslator(without(FR, 'summary.settling_time.all'), { language: 'fr' });
    const out = nightSummaryText(settling, { t });
    expect(ENGLISH_SETTLING).toContain(flat(out.observations[0]));
    expect(JSON.stringify(out)).not.toContain('summary.');
    expect(FR['summary.headline.typical']).toContain(out.headline);
    // And with the key present it reads French.
    expect(nightSummaryText(settling, { t: frT }).observations[0]).toMatch(/mise au lit/);
    // (The duration inside an English fallback sentence is still the language's own form: a partial language mixes, by design;
    // docs/translating.md says so.)
  });

  test('a missing plural category falls back to English by English\'s rule (a French file with no `many`: 1,000,000 reads English `other`)', () => {
    const count = clone(FR['summary.wake_ups.count']);
    delete count.many;
    const t = createTranslator({ ...FR, 'summary.wake_ups.count': count }, { language: 'fr' });
    const line = nightSummaryText({ headline: { key: 'typical' }, seed: SEED, observations: [{ key: 'wake_ups', params: { count: 1000000 } }] }, { t }).observations[0];
    expect(line).toMatch(/1000000 wake-ups/);
  });

  test('a list that ends up empty (every member blank) asks English, never shows a blank', () => {
    const t = createTranslator({ ...FR, 'summary.settling_time.all': ['', 7] }, { language: 'fr' });
    expect(ENGLISH_SETTLING).toContain(flat(nightSummaryText(settling, { t }).observations[0]));
  });

  test('a language with NO summary words reads exactly as a reader with no translator: English, whole', () => {
    const none = createTranslator(Object.fromEntries(Object.entries(FR).filter(([k]) => !k.startsWith('summary.'))), { language: 'fr' });
    // (Only keys with no duration in them: a duration follows the language's own form even inside an English sentence.)
    const summary = { headline: { key: 'unsettled' }, seed: SEED, observations: [{ key: 'wake_ups', params: { count: 3 } }, { key: 'building_baseline', params: {} }] };
    expect(nightSummaryText(summary, { t: none })).toEqual(nightSummaryText(summary, {}));
    expect(nightBlurbText(summary, { t: none })).toEqual(nightBlurbText(summary, {}));
  });

  test('a blurb sentence missing in French reads English too (the merged stretch and settling line)', () => {
    const t = createTranslator(without(FR, 'summary.blurb.stretch_settle'), { language: 'fr' });
    const summary = { headline: { key: 'typical' }, seed: SEED, observations: [{ key: 'longest_stretch', params: { minutes: 190 } }, { key: 'settling_time', params: { minutes: 12 } }] };
    expect(flat(nightBlurbText(summary, { t })[0])).toMatch(/^The longest stretch (was|lasted) 3 h 10 min/);
    expect(flat(nightBlurbText(summary, { t: frT })[0])).toMatch(/^La plus longue période a duré 3 h 10 min/);
  });
});

describe('never throws, with a French translator too', () => {
  test('an unknown observation key, an unknown headline, null entries and prototype names are skipped or fall back', () => {
    const summary = {
      headline: { key: 'a_class_from_next_year' }, seed: 's',
      observations: [
        { key: 'dream_quality', params: { score: 3 } },
        null,
        { key: 'toString', params: {} },
        { key: 'constructor', params: { count: 1 } },
        { key: 'wake_ups' },
        { key: 'total_sleep', params: { minutes: 480, brand_new_param: 'x' } },
      ],
    };
    const out = nightSummaryText(summary, { t: frT });
    expect(FR['summary.headline.neutral_last_night']).toContain(out.headline);
    expect(out.observations).toHaveLength(1);
    expect(flat(out.observations[0])).toMatch(/8 h 0 min/);
    expect(headlineText({ headline: { key: 'constructor' }, seed: 's' }, { t: frT })).toEqual(expect.any(String));
    expect(headlineText({ headline: { key: '__proto__' }, seed: 's' }, { t: frT })).toEqual(expect.any(String));
    for (const bad of [null, undefined, 'x', 3]) expect(nightSummaryText(bad, { t: frT })).toBe(null);
    expect(nightBlurbText({ headline: null }, { t: frT })).toEqual([]);
  });
});

describe('French reads French, in the person\'s own clock form, and English is untouched', () => {
  const SUMMARY = {
    headline: { key: 'typical' },
    seed: 'child-a|2026-03-10',
    observations: [
      { key: 'total_sleep_vs_usual', params: { minutes: 600, usual_minutes: 640, direction: 'less' } },
      { key: 'wake_ups', params: { count: 3 } },
      { key: 'wake_clustering', params: { count: 3, from_at: '2026-03-11 01:00:00', to_at: '2026-03-11 02:37:00' } },
      { key: 'temperature_range', params: { min_c: 19.2, max_c: 21.4 } },
    ],
  };
  // The display the app builds for French on a 24-hour browser (lib/displayLocale.js displayLocale): a literal here so the test
  // does not depend on the machine's own clock form.
  const FR_DISPLAY = Object.freeze({ locale: 'fr', hourCycle: 'h23' });

  test('the headline, every observation and the durations are French; the clock is 24-hour; the unit stays 19°C', () => {
    const out = nightSummaryText(SUMMARY, { zone: 'Europe/Berlin', tempUnit: 'C', t: frT, display: FR_DISPLAY });
    expect(FR['summary.headline.typical']).toContain(out.headline);
    expect(out.observations).toHaveLength(4);
    expect(flat(out.observations[0])).toMatch(/10 h 0 min/);
    expect(flat(out.observations[0])).toMatch(/10 h 40 min/);
    expect(out.observations[1]).toMatch(/3 réveils/);
    // 01:00 and 02:37 UTC are 02:00 and 03:37 in Berlin in March; French on a 24-hour browser writes "2:00" and "3:37" with no am or pm.
    expect(out.observations[2]).toMatch(/\b2:00\b.*\b3:37\b/);
    expect(out.observations[2]).not.toMatch(/\b(am|pm)\b/i);
    expect(out.observations[3]).toMatch(/19°C.*21°C/);
    for (const line of [out.headline, ...out.observations]) expect(line).not.toMatch(/\b(wake-ups|asleep|usual|room)\b/i);
  });

  test('the same night in English, with the browser in French, is the English sentence (the language follows the app, not the browser)', () => {
    const english = nightSummaryText(SUMMARY, { zone: 'Europe/Berlin', tempUnit: 'C' });
    expect(english.observations[1]).toBe('3 wake-ups were counted overnight.');
    // The app in English hands the English display (`locale: []`): a browser in French changes nothing.
    expect(nightSummaryText(SUMMARY, { zone: 'Europe/Berlin', tempUnit: 'C', t: createTranslator(ENGLISH), display: { locale: [], hourCycle: undefined } })).toEqual(english);
  });

  test('the blurb reads French and says only the comparison when the heading shows the time asleep', () => {
    const lines = nightBlurbText(SUMMARY, { zone: 'Europe/Berlin', t: frT, display: FR_DISPLAY, durationShown: true });
    expect(lines).toHaveLength(3);
    expect(flat(lines[0])).toMatch(/10 h 40 min/);
    expect(flat(lines[0])).not.toMatch(/10 h 0 min/);
    expect(FR['summary.blurb.usual_less'].map((s) => s.replace('{usual_minutes}', '10 h 40 min'))).toContain(flat(lines[0]));
  });
});
