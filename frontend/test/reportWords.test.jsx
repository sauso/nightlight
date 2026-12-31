// The report's WORDS in more than one language (issue #1282, translations phase 7): every sentence of the weekly and monthly report that
// the page and the PDF share (lib/reportFormat.js) and the PDF's own (lib/reportLayout.js) now comes from the word files.
// reportEnglishFrozen.test.jsx pins what English says; THIS file is about everything that is not English.
//
// WHAT THIS PROTECTS, in order of how silently it would break:
//   1. A WRONG PLURAL OR DECIMAL: "1 wake-ups", "1,5 réveils", "25 minute". Each language has its own plural categories (French has
//      `many` for a million and 1.5 reads as "one"), and a wake-up count can be a half. The plural form is picked by the NUMBER, the
//      printed text is a separate placeholder (rule 7 in reportFormat.js). Run in English and in the real French draft at 0, 1, 1.5, 2, 25
//      and 100000;
//   2. A COUNT THAT DEPENDS ON THE WORDS: "Not counted: 2 nights with no data" decided by comparing a night's words with the English
//      "Not recorded yet". In another language those words differ, so the same report would give a different count. The slot carries an
//      explicit `upcoming` flag; the count is the same in every language, and a night whose status is called `constructor` is a gap
//      with the generic words and is counted (the old `in` test found Object's own members);
//   3. A PHRASE A LANGUAGE LACKS: it falls back to the English phrase for that key, never to the key's name, a blank or "{count}";
//   4. THE REAL FRENCH DRAFT: over every shared helper and the whole page model, no `{`, no bare key and no English `report.*` sentence
//      is left.
//
// NOT HERE: the PDF's fit with a longer language and the font's alphabet (reportPdfLanguage.test.jsx), the screen in a language
// (i18nSleepScreens.test.jsx), and whether the French is GOOD French (a draft, partial, for a native speaker to read).
import { describe, test, expect } from 'vitest';
import { createTranslator, ENGLISH } from '../src/lib/i18n.js';
import { displayLocale } from '../src/lib/displayLocale.js';
import FRENCH from '../src/locales/fr.json';
import { buildReportPage } from '../src/lib/reportLayout.js';
import {
  FIGURE_TILES, changeText, chartModel, comparedWithText, contextChangedText, driftHintText, estimateNoteText, extremeRows, gapSummary, gapWords,
  insufficientText, notReadyWords, periodTitle, slotName, soFarText, spreadText, typicalText, wakeUpsText,
} from '../src/lib/reportFormat.js';
import { REPORT_CASES, NOW, TIME_ZONE, helperTable, withBrowserLocale, plain } from './fixtures/reportEnglishCases.js';
import { SUMMARY, monthReport, night, weekReport } from './helpers/reportFixtures.js';

const tEn = createTranslator(ENGLISH);
const tFr = createTranslator(FRENCH, { language: 'fr' });
const FR_DISPLAY = displayLocale('fr', { languages: ['fr-FR'], hourCycle: 'h23' });

// A language with NOTHING of its own: every phrase is English (the per-key fallback), not the key.
const tNothing = createTranslator({}, { language: 'fr' });

const reportKeys = Object.keys(ENGLISH).filter((k) => k.startsWith('report.'));
const pluralKeys = reportKeys.filter((k) => typeof ENGLISH[k] === 'object');
const placeholders = (value) => [...new Set([...JSON.stringify(value).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))];

// The helpers a translator and a display are handed to, in the shape helperTable calls them (helpers/reportEnglishApi.js is the English
// version of this table; this one takes the language).
const apiIn = (t, display) => ({
  buildReportPage: (report, o) => buildReportPage(report, { ...o, t, display }),
  tiles: () => FIGURE_TILES.map((s) => ({ key: s.key, label: t(s.labelKey), unit: s.unitKey ? t(s.unitKey) : null, change: s.change })),
  typicalText: (k, v) => typicalText(k, v, display, t),
  spreadText: (v) => spreadText(v, t),
  changeText: (c, cmp) => changeText(c, cmp, t, display),
  gapWords: (s, o) => gapWords(s, o, t),
  chartModel: (r) => chartModel(r, t),
  slotName: (s) => slotName(s, display, t),
  gapSummary: (s) => gapSummary(s, t),
  notReadyWords: (f, n) => notReadyWords(f, n, t),
  soFarText: (r, k, c) => soFarText(r, k, c, t),
  contextChangedText: (k) => contextChangedText(k, t),
  insufficientText: (k, c) => insufficientText(k, c, t),
  comparedWithText: (r, k) => comparedWithText(r, k, display, t),
  periodTitle: (k, f, to) => periodTitle(k, f, to, display, t),
  driftHint: () => driftHintText(t),
  estimateNote: () => estimateNoteText(t),
  extremeRows: (s) => extremeRows(s, t),
});

// Every string of a nested answer, with its path, so the English and the French answer can be compared place by place.
function strings(value, path = '', out = new Map()) {
  if (typeof value === 'string') out.set(path, value);
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) strings(v, `${path}.${k}`, out);
  return out;
}

describe('★ plurals and decimals, in English and in the real French draft', () => {
  const COUNTS = [0, 1, 1.5, 2, 25, 100000];

  test.each(['en', 'fr'])('every plural phrase of the report answers every count in %s with its placeholders filled', (language) => {
    const t = language === 'en' ? tEn : tFr;
    expect(pluralKeys.length).toBeGreaterThan(10);
    for (const key of pluralKeys) {
      const names = placeholders([ENGLISH[key], FRENCH[key]]);
      for (const count of COUNTS) {
        const params = Object.fromEntries(names.map((n) => [n, n === 'count' || n === 'n' ? count : 'X']));
        const out = t(key, params);
        expect(out, `${key} at ${count}`).not.toMatch(/[{}]/);
        expect(out, `${key} at ${count}`).not.toBe(key);
        expect(out.length, `${key} at ${count}`).toBeGreaterThan(0);
      }
    }
  });

  // The pick for a count that can be a half. `wakeUpsText` rounds to a tenth, picks the form by the number and prints the number's own
  // text; mutating the pick to the unrounded value, or the printed text to the raw one, fails here (the #1282 7 catalogue entry).
  test('★ wake-ups: English "1 wake-up" for 1 and for 1.04 (a tenth that rounds to one), "1.5 wake-ups", "0 wake-ups", "2 wake-ups"', () => {
    const texts = [0, 1, 1.04, 1.5, 2, 25, 100000].map((v) => wakeUpsText(v, tEn));
    expect(texts).toEqual(['0 wake-ups', '1 wake-up', '1 wake-up', '1.5 wake-ups', '2 wake-ups', '25 wake-ups', '100000 wake-ups']);
  });

  test('★ wake-ups in French: 0 and 1 and 1.5 are "one" (réveil), 2 and 25 are "other" (réveils), the decimal mark is a comma', () => {
    const texts = [0, 1, 1.04, 1.5, 2, 25].map((v) => plain(wakeUpsText(v, tFr, FR_DISPLAY)));
    expect(texts).toEqual(['0 réveil', '1 réveil', '1 réveil', '1,5 réveil', '2 réveils', '25 réveils']);
  });

  test('★ French "many" (a million, or a million and a half) is its own form, with "de", and never English\'s', () => {
    expect(tFr('report.length.minutes', { count: 1000000 })).toBe('1000000 de minutes');
    expect(tFr('report.length.minutes', { count: 1 })).toBe('1 minute');
    expect(tFr('report.length.minutes', { count: 25 })).toBe('25 minutes');
  });

  test('a half in a typical wake-up count and in a change is printed once, the same way, in both places', () => {
    expect(typicalText('wake_count', 1.5, FR_DISPLAY, tFr)).toBe('1,5');
    expect(typicalText('wake_count', 2, FR_DISPLAY, tFr)).toBe('2');
    expect(typicalText('wake_count', 1.5, undefined, tEn)).toBe('1.5');
    expect(changeText('count', { direction: 'up', delta: 1.5 }, tFr, FR_DISPLAY).text).toBe('en hausse de 1,5 réveil');
    expect(changeText('count', { direction: 'up', delta: 1.5 }, tEn).text).toBe('up 1.5 wake-ups');
  });
});

describe('★ gaps are counted the same in every language (plan correction H2)', () => {
  const countsIn = (text) => (text ?? '').match(/\d+/g) ?? [];
  const everyGap = REPORT_CASES.everyGap.report;

  test('the slots say what they are by a flag, the same in English, in French and in a language with no words at all', () => {
    const shape = (t) => chartModel(everyGap, t).slots.map((s) => [s.date, s.kind, s.status ?? null, s.upcoming ?? null]);
    expect(shape(tFr)).toEqual(shape(tEn));
    expect(shape(tNothing)).toEqual(shape(tEn));
    // And the flag is not vacuous: this report has both a gap that is "not recorded yet" and a real "no data" one.
    const flags = chartModel(everyGap, tEn).slots.filter((s) => s.kind === 'gap' && s.status === 'no_data').map((s) => s.upcoming);
    expect(flags).toEqual([false, true]);
  });

  test('★ the "Not counted" line has the same numbers in English and in French, and leaves out the not-recorded-yet date in both', () => {
    const en = gapSummary(chartModel(everyGap, tEn).slots, tEn);
    const fr = gapSummary(chartModel(everyGap, tFr).slots, tFr);
    expect(en).toBe('Not counted: 1 night with no data, 2 nights not watched enough, 1 night with no one in the bed, 1 night still in progress, 1 night that did not count.');
    expect(countsIn(fr)).toEqual(countsIn(en));
    expect(fr).toMatch(/^Nuits non comptées/);
    expect(fr).not.toMatch(/[{}]/);
  });

  test('★ a language\'s words for "not recorded yet" are not what makes a date upcoming: a report whose only gap is one has no line, in French too', () => {
    const report = weekReport({
      nights: [night('2026-11-02'), { date: '2026-11-03', status_class: 'no_data' }, { date: '2026-11-04', status_class: 'no_data' }],
      summary: { ...SUMMARY, nights_in_period: 1 },
    });
    for (const t of [tEn, tFr, tNothing]) {
      const slots = chartModel(report, t).slots;
      expect(slots.filter((s) => s.upcoming)).toHaveLength(2);
      expect(gapSummary(slots, t)).toBeNull();
    }
    // The words themselves are the language's: French is not English's "Not recorded yet".
    expect(chartModel(report, tFr).slots[1].words).toBe('Pas encore enregistrée');
    expect(chartModel(report, tEn).slots[1].words).toBe('Not recorded yet');
  });

  test.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])('★ a night whose status is called "%s" is a gap with the generic words, and is counted as "did not count", in every language', (status) => {
    const report = weekReport({ nights: [night('2026-11-02'), { date: '2026-11-03', status_class: status }], summary: { ...SUMMARY, nights_in_period: 2 } });
    for (const [t, words, line] of [
      [tEn, 'This night did not count', /1 night that did not count/],
      [tFr, 'Cette nuit n’a pas été comptée', /1 nuit non comptée/],
    ]) {
      const { slots } = chartModel(report, t);
      expect(slots[1]).toMatchObject({ kind: 'gap', status, upcoming: false, words });
      expect(typeof slots[1].words).toBe('string');
      expect(gapSummary(slots, t)).toMatch(line);
    }
    expect(gapWords(status, {}, tEn)).toBe('This night did not count');
  });
});

describe('★ a phrase the language does not have shows English, never the key or a hole', () => {
  // French with `report.*` taken out one key at a time: whatever it is, the helper answers a sentence.
  test('every report key, removed from French alone, leaves the English phrase (a plural key too)', () => {
    for (const key of reportKeys) {
      const { [key]: _gone, ...rest } = FRENCH;
      const t = createTranslator(rest, { language: 'fr' });
      const names = placeholders(ENGLISH[key]);
      const params = Object.fromEntries(names.map((n) => [n, n === 'count' || n === 'n' ? 2 : 'X']));
      expect(t(key, params), key).toBe(tEn(key, params));
    }
  });

  test('a language with no words at all gives the English sentences from every shared helper', () => {
    const enTable = helperTable(apiIn(tEn, FR_DISPLAY), 'en-GB');
    const noneTable = helperTable(apiIn(tNothing, FR_DISPLAY), 'en-GB');
    // Same words (the display is the same French one in both, so the dates and the decimal mark agree and only the phrases can differ).
    expect(noneTable).toEqual(enTable);
  });

  test('a count with a placeholder that was never passed stays as written, so a missing value is visible and not a silent blank', () => {
    expect(tEn('report.slot.asleep')).toBe('asleep {duration}');
  });
});

describe('★ the real French draft over the shared helpers and the whole PDF page', () => {
  const english = helperTable(apiIn(tEn, FR_DISPLAY), 'en-GB');
  const french = helperTable(apiIn(tFr, FR_DISPLAY), 'en-GB');
  const englishStrings = strings(english);
  const frenchStrings = strings(french);

  test('the French table has the same shape as the English one (nothing missing, nothing extra)', () => {
    expect([...frenchStrings.keys()]).toEqual([...englishStrings.keys()]);
    expect(frenchStrings.size).toBeGreaterThan(300);
  });

  // The table's own labels (an input printed as text, such as {"n":1} of 5) are the same on both sides, so a `{` is only a leak where
  // the French answer has one that the English answer does not.
  test('★ no French answer has a placeholder left that the English answer does not, and none is a bare key', () => {
    const leaks = [];
    for (const [path, fr] of frenchStrings) {
      if (/[{}]/.test(fr) && !/[{}]/.test(englishStrings.get(path))) leaks.push([path, fr]);
      if (/\breport\.[a-z]+/i.test(fr) || /\bsleepReport\./.test(fr)) leaks.push([path, fr]);
    }
    expect(leaks).toEqual([]);
  });

  test('★ French is really in use: most phrases differ from English, and the ones that do not are figures, dates and the like', () => {
    // (extremeRows' first column is the TABLE's own label for a case, not an answer.)
    const same = [...frenchStrings].filter(([path, fr]) => fr === englishStrings.get(path) && !/^\.extremeRows\[\d+\]\[0\]$/.test(path) && /[A-Za-z]{4,} [A-Za-z]{3,}/.test(fr));
    // A sentence (two words of letters) that is word for word the same as English is a phrase left untranslated.
    expect(same).toEqual([]);
  });

  const staticEnglishPhrases = reportKeys
    .filter((k) => typeof ENGLISH[k] === 'string' && !/[{}]/.test(ENGLISH[k]) && ENGLISH[k].split(' ').length >= 3)
    .map((k) => ENGLISH[k]);

  test('precondition: the English-phrase leak check has phrases to look for', () => {
    expect(staticEnglishPhrases.length).toBeGreaterThan(12);
  });

  test.each(Object.keys(REPORT_CASES))('★ the PDF page for "%s" in French has no English report sentence, no placeholder and no key', (name) => {
    const c = REPORT_CASES[name];
    const model = withBrowserLocale('en-GB', () => buildReportPage(c.report, { childName: c.childName, kind: c.kind, locale: 'en-GB', now: NOW, timeZone: TIME_ZONE, t: tFr, display: FR_DISPLAY }));
    const text = plain(model.pages.flatMap((p) => p.ops.filter((o) => o.type === 'text').map((o) => o.text)).join(' ')).replace(/\s+/g, ' ');
    expect(text).not.toMatch(/[{}]/);
    expect(text).not.toMatch(/\breport\.[a-z]|\bsleepReport\./i);
    for (const phrase of staticEnglishPhrases) {
      if (FRENCH[reportKeys.find((k) => ENGLISH[k] === phrase)] === phrase) continue;
      expect(text, phrase).not.toContain(phrase);
    }
    expect(text).toContain('Rapport de sommeil');
    expect(text).toContain('n’est pas un dispositif de sécurité');
    expect(model.title).toMatch(/Rapport de sommeil/);
  });

  test('the two warnings survive translation: "not a safety device" on every page of the PDF and "not a medical measurement" on the last', () => {
    const c = REPORT_CASES.month;
    const model = withBrowserLocale('en-GB', () => buildReportPage(c.report, { childName: c.childName, kind: c.kind, locale: 'en-GB', now: NOW, timeZone: TIME_ZONE, t: tFr, display: FR_DISPLAY }));
    expect(model.pages.length).toBeGreaterThan(1);
    const pageText = (p) => plain(p.ops.filter((o) => o.type === 'text').map((o) => o.text).join(' ')).replace(/\s+/g, ' ');
    for (const p of model.pages) expect(pageText(p)).toContain('n’est pas un dispositif de sécurité');
    expect(pageText(model.pages.at(-1))).toContain('pas une mesure médicale');
  });

  test('the French draft keeps to the rules it was written under: no advice, no pronoun for the child, no sleep stage', () => {
    const phrases = reportKeys.flatMap((k) => (typeof FRENCH[k] === 'string' ? [FRENCH[k]] : Object.values(FRENCH[k] ?? {})));
    expect(phrases.length).toBeGreaterThan(70);
    const pronoun = /(^|[^\p{L}])(il|elle|ils|elles|lui|leur|leurs|son|sa|ses|eux)([^\p{L}]|$)/iu;
    const stage = /sommeil (léger|profond|paradoxal)|\bREM\b/i;
    const advice = /\b(devriez|devez|essayez|conseil|recommand)/i;
    for (const phrase of phrases) {
      // "Il n’y a pas de ..." is the impersonal "there is not": its "il" stands for nobody, least of all the child.
      // "du son" is the noun "of the sound" (the app's other phrases say it too), not the possessive "son".
      const spoken = phrase.replace(/\bil (n[’']y a|y a)\b/gi, '').replace(/\b(du|le|au|un|ce) son\b/gi, '');
      expect(spoken, phrase).not.toMatch(pronoun);
      expect(phrase, phrase).not.toMatch(stage);
      expect(phrase, phrase).not.toMatch(advice);
    }
    // The bed is "lit", never a word for a cot or a crib.
    expect(phrases.join(' ')).not.toMatch(/berceau|couchette/i);
  });
});

describe('the report in English still reads as before when no translator is passed', () => {
  test('a helper called with no translator, and with the English one, answer the same words', () => {
    expect(changeText('points', { direction: 'up', delta: 8 })).toEqual(changeText('points', { direction: 'up', delta: 8 }, tEn));
    expect(spreadText(12)).toBe(spreadText(12, tEn));
    expect(gapSummary(chartModel(REPORT_CASES.everyGap.report).slots)).toBe(gapSummary(chartModel(REPORT_CASES.everyGap.report, tEn).slots, tEn));
    expect(monthReport().period.kind).toBe('month');
  });
});
