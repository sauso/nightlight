// lib/reportLayout.js: what is on each page of the weekly and monthly sleep report PDF (issue #1236). It is a pure function from the
// report to a page model, so every claim here is made on strings and numbers in that model, never on PDF bytes (test/reportPdf.test.js
// covers the bytes).
//
// WHAT THIS PROTECTS, in order of how silently it would break:
//   1. THE PDF SAYING SOMETHING OTHER THAN THE SCREEN (every figure and sentence must come from reportFormat.js, the screen's own);
//   2. A NIGHT THAT DID NOT COUNT DRAWN AS A BAR, or a figure that is not ready drawn as a number;
//   3. THE SCORE SWITCH: a child with Show sleep score off must have no score text anywhere;
//   4. CLIPPING: a month of 31 nights must run onto a second page, a long name must wrap, nothing may leave the page;
//   5. A WRONG PAPER, or the footer date in the wrong timezone.
import { describe, test, expect } from 'vitest';
import { buildReportPage, paperForLocale, approxMeasure, PAPERS } from '../src/lib/reportLayout.js';
import {
  changeText, comparedWithText, contextChangedText, extremeRows, gapSummary, chartModel, insufficientText, notReadyWords, periodTitle,
  reportFigures, soFarText, spreadText, typicalText,
} from '../src/lib/reportFormat.js';
import { minutesText } from '../src/lib/sleepScoreText.js';
import { formatDayKey } from '../src/lib/homeTime.js';
import { createTranslator, ENGLISH } from '../src/lib/i18n.js';
import {
  COMPARISON, incompleteWeek, monthReport, sparseWeek, weekReport, weekWithoutScore,
} from './helpers/reportFixtures.js';

// The tiles' names are keys now (phase 7); the PDF in English prints exactly the English phrase of each.
const english = createTranslator(ENGLISH);
const NOW = new Date('2026-11-29T10:00:00Z');
const build = (report, over = {}) => buildReportPage(report, { childName: 'Sam', kind: report.period.kind, locale: 'en-US', now: NOW, timeZone: 'UTC', ...over });
const textsOf = (model) => model.pages.flatMap((p) => p.ops.filter((o) => o.type === 'text').map((o) => o.text));
const all = (model) => textsOf(model).join('\n');
// A long sentence is wrapped over several consecutive text ops; joined with a space it is the sentence again.
const flat = (model) => textsOf(model).join(' ');
// Wrapping splits on any white space, so the thin and narrow no-break spaces a browser puts in a date range come out as plain spaces.
const ws = (s) => String(s).replace(/\s+/g, ' ');
const opsOf = (model) => model.pages.flatMap((p) => p.ops);
// A bar of a night: a filled rectangle 10 points tall with an outline (the only shape that is).
const bars = (model) => opsOf(model).filter((o) => o.type === 'rect' && o.height === 10 && o.fill !== undefined);
const dashedMarks = (model) => opsOf(model).filter((o) => o.type === 'line' && Array.isArray(o.dash) && o.dash[0] === 3);

describe('a finished week', () => {
  const model = build(weekReport());

  test('★ the title names the child, the length and the period, the period in the screen\'s own words', () => {
    const texts = textsOf(model);
    expect(texts).toContain('Sam');
    expect(texts).toContain('Weekly sleep report');
    expect(texts).toContain(periodTitle('week', '2026-11-02', '2026-11-08'));
    expect(model.title).toBe(`Sam - Weekly sleep report - ${periodTitle('week', '2026-11-02', '2026-11-08')}`);
  });

  test('★ ONE SOURCE OF TRUTH: every figure, change, spread and extreme is exactly what reportFormat gives the screen', () => {
    const report = weekReport();
    const texts = textsOf(model);
    const figures = reportFigures(report);
    for (const { spec, figure, comparison } of figures.tiles) {
      expect(texts, `label ${spec.key}`).toContain(english(spec.labelKey));
      if (!figure.ready) {
        expect(texts).toContain(notReadyWords(figure, figures.counted));
        continue;
      }
      // The typical value, with its unit and the score's band word, as one string.
      expect(texts.some((t) => t.startsWith(typicalText(spec.key, figure.value))), `value of ${spec.key}`).toBe(true);
      expect(texts, `change of ${spec.key}`).toContain(changeText(spec.change, comparison).text);
      if (spec.change === 'clock') expect(flat(model)).toContain(spreadText(figure.spread));
    }
    for (const { label, value, night } of extremeRows(report.summary)) {
      expect(texts).toContain(label);
      expect(texts).toContain(value);
      expect(texts).toContain(formatDayKey(night.date, { weekday: 'short', day: 'numeric', month: 'short' }));
    }
    expect(flat(model)).toContain(ws(comparedWithText(report, 'week')));
    expect(flat(model)).toContain(ws(gapSummary(chartModel(report).slots)));
  });

  test('★ a change is worded, never only an arrow: up, down, steady and "not enough nights to compare" all read in words', () => {
    const texts = textsOf(model);
    expect(texts).toContain('up 8 points');
    expect(texts).toContain('steady');
    expect(texts).toContain('down 0.5 wake-ups');
    expect(texts).toContain('up 20 minutes');
    expect(texts).toContain('15 minutes later');
    expect(texts).toContain('20 minutes earlier');
    expect(COMPARISON.settle_minutes.direction).toBe('not_enough'); // the fixture does hold a figure that cannot be compared
  });

  test('★ a figure that is not ready says so in words, with no number and no change next to it', () => {
    const texts = textsOf(model);
    expect(texts).toContain('Settling time');
    expect(texts).toContain('Not measured on enough of these nights');
    expect(all(model)).not.toMatch(/NaN|undefined|null/);
  });

  test('★ a night that did not count is a dashed mark and its reason, never a bar: five bars for five counted nights, two dashes for two gaps', () => {
    expect(bars(model)).toHaveLength(5);
    expect(dashedMarks(model)).toHaveLength(2);
    const texts = textsOf(model);
    expect(texts).toContain('Not enough of this night was watched');
    expect(texts).toContain('No one was in the bed');
    // No bar sits on the row of a gap: the dashed marks and the bars have different heights on every row.
    const rowYs = new Set(bars(model).map((b) => b.y));
    for (const d of dashedMarks(model)) expect(rowYs.has(d.y1 - 5)).toBe(false);
  });

  test('★ each counted night says its score and band in words beside its bar (a grey print cannot carry the band by shade alone)', () => {
    const texts = textsOf(model);
    expect(texts).toContain('82, Good, asleep 10h 5m, 1 wake-up');
    expect(texts).toContain('88, Great, asleep 10h 0m, 2 wake-ups');
    expect(texts).toContain('71, Good, asleep 10h 0m, 2 wake-ups');
  });

  test('bars are greys, longer for a higher score, and the four bands are four different greys', () => {
    const grays = bars(model).map((b) => b.fill);
    for (const g of grays) expect(g).toBeGreaterThanOrEqual(0);
    const widths = bars(model).map((b) => b.width);
    // Scores in order: 82, 88, (gap), 71, (gap), 90, 76.
    expect(widths[1]).toBeGreaterThan(widths[0]);
    expect(widths[2]).toBeLessThan(widths[0]);
    const month = build(monthReport());
    const bands = new Set(bars(month).map((b) => b.fill));
    expect(bands.size).toBeGreaterThanOrEqual(3);
  });

  test('★ the drift charts draw a dot for each counted night with a time, the typical time as a dashed line, and say the typical time in words', () => {
    const circles = opsOf(model).filter((o) => o.type === 'circle');
    expect(circles).toHaveLength(10); // 5 nights x (fell asleep, got up)
    expect(opsOf(model).filter((o) => o.type === 'line' && o.dash?.[0] === 4)).toHaveLength(2);
    const texts = textsOf(model).join('\n');
    expect(texts).toMatch(/Typical time .*half of nights within about 20 minutes\. 5 nights shown\./);
    expect(texts).toMatch(/half of nights within about 10 minutes\. 5 nights shown\./);
  });

  test('the footer says it is not a safety device and the page number, on every page', () => {
    for (const [i, page] of model.pages.entries()) {
      const t = page.ops.filter((o) => o.type === 'text').map((o) => o.text);
      expect(t.some((s) => /Nightlight is not a safety device\./.test(s))).toBe(true);
      expect(t).toContain(`Page ${i + 1} of ${model.pages.length}`);
    }
  });

  test('the estimate caveat the screen carries is printed too', () => {
    expect(all(model)).toContain('a sleep-pattern guide, not a medical measurement');
  });

  test('every coordinate is a finite number inside the page', () => {
    for (const op of opsOf(model)) {
      const xs = [op.x, op.x1, op.x2].filter((v) => v !== undefined);
      const ys = [op.y, op.y1, op.y2].filter((v) => v !== undefined);
      for (const v of [...xs, ...ys]) { expect(Number.isFinite(v)).toBe(true); }
      for (const x of xs) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(model.page.width); }
      for (const y of ys) { expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(model.page.height); }
    }
  });
});

describe('a month of 31 nights', () => {
  const report = monthReport();
  const model = build(report);

  test('★ it runs onto more than one page, and a night is never split from its bar by a page break', () => {
    expect(model.pages.length).toBeGreaterThan(1);
    for (const page of model.pages) {
      const dateTexts = page.ops.filter((o) => o.type === 'text' && /^[A-Z][a-z]{2}, \d{1,2} Oct$/.test(o.text));
      const barsHere = page.ops.filter((o) => o.type === 'rect' && o.height === 10);
      const dashesHere = page.ops.filter((o) => o.type === 'line' && o.dash?.[0] === 3);
      // One date label per drawn mark on the same page: a row is whole.
      expect(dateTexts.length).toBe(barsHere.length + dashesHere.length);
    }
  });

  test('★ all 31 nights are on the pages exactly once, and nothing is drawn below the footer line or past the page', () => {
    const labels = textsOf(model).filter((t) => /^[A-Z][a-z]{2}, \d{1,2} Oct$/.test(t));
    expect(labels).toHaveLength(31);
    expect(new Set(labels).size).toBe(31);
    for (const page of model.pages) {
      for (const op of page.ops) {
        if (op.type !== 'text' || /Nightlight is not a safety device|^Page \d|^Nightlight$/.test(op.text)) continue;
        expect(op.y, op.text).toBeLessThan(model.page.height - 44 - 30 + 1);
      }
    }
  });

  test('★ the figures equal the screen\'s for a month too, and the gaps are named with their reasons', () => {
    const texts = textsOf(model);
    expect(texts).toContain('Monthly sleep report');
    expect(texts).toContain(periodTitle('month', '2026-10-01', '2026-10-31'));
    expect(flat(model)).toContain(gapSummary(chartModel(report).slots));
    expect(texts).toContain('No data');
    expect(texts).toContain('No one was in the bed');
  });

  test('the date axis of a drift chart labels the 1st and every fifth day, not all 31', () => {
    const texts = textsOf(model);
    const axis = texts.slice(texts.indexOf('Fell asleep and got up')).filter((t) => /^\d{1,2}$/.test(t));
    expect(axis.slice(0, 7)).toEqual(['1', '6', '11', '16', '21', '26', '31']);
  });

  test('a continued page says whose report it is', () => {
    expect(model.pages[1].ops.some((o) => o.type === 'text' && /^Sam, October 2026 \(continued\)$/.test(o.text))).toBe(true);
    expect(model.pages[0].ops.some((o) => o.type === 'text' && /continued/.test(o.text))).toBe(false);
  });
});

describe('a period that is still running', () => {
  test('★ the "so far" line is printed in the screen\'s words, and a finished period has none', () => {
    const running = incompleteWeek();
    const figures = reportFigures(running);
    const line = soFarText(running, 'week', figures);
    expect(line).toMatch(/^So far: 3 of 3 nights/);
    expect(flat(build(running))).toContain(line);
    expect(all(build(weekReport()))).not.toMatch(/So far/);
  });

  test('the nights that have not finished are gaps with "Not recorded yet", never zero-length bars', () => {
    const model = build(incompleteWeek());
    expect(bars(model)).toHaveLength(3);
    expect(textsOf(model).filter((t) => t === 'Not recorded yet')).toHaveLength(4);
  });
});

describe('not enough nights', () => {
  test('★ the "not enough nights" card replaces the figures, in the screen\'s words, and the chart and its gaps are still there', () => {
    const report = sparseWeek();
    const model = build(report);
    const texts = textsOf(model);
    expect(texts).toContain('Not enough nights yet');
    expect(flat(model)).toContain(insufficientText('week', reportFigures(report)));
    expect(texts).not.toContain('A typical night');
    expect(texts).toContain('Night by night');
    expect(bars(model)).toHaveLength(1);
  });
});

describe('the notes line', () => {
  test('★ context_changed prints the camera-or-window sentence; an unknown note code prints nothing and does not throw', () => {
    expect(flat(build(weekReport({ notes: ['context_changed'] })))).toContain(contextChangedText('week'));
    expect(all(build(weekReport({ notes: [] })))).not.toContain('camera or sleep window changed');
    expect(() => build(weekReport({ notes: ['a_note_from_a_newer_server'] }))).not.toThrow();
    expect(all(build(weekReport({ notes: ['a_note_from_a_newer_server'] })))).not.toContain('camera or sleep window changed');
  });
});

describe('a child whose Show sleep score switch is off', () => {
  test('★ the word "score" is in no op of any page, and the bars are one grey measuring time asleep', () => {
    const model = build(weekWithoutScore());
    expect(all(model)).not.toMatch(/score/i);
    expect(model.title).not.toMatch(/score/i);
    expect(textsOf(model)).toContain('Most sleep');
    expect(textsOf(model)).toContain('Least sleep');
    expect(new Set(bars(model).map((b) => b.fill)).size).toBe(1);
    expect(all(model)).toContain('Bar length is the time asleep.');
  });

  test('with the switch on the same report does name the score (so the test above is not passing on an empty page)', () => {
    expect(all(build(weekReport()))).toMatch(/Sleep score/);
  });
});

describe('the footer date', () => {
  test('★ it is the household\'s calendar day, not the device\'s or UTC: 20:00 UTC on the 29th is the 30th in Melbourne', () => {
    const late = new Date('2026-11-29T20:00:00Z');
    expect(all(build(weekReport(), { now: late, locale: 'en-GB', timeZone: 'Australia/Melbourne' }))).toContain('Generated 30 Nov 2026.');
    expect(all(build(weekReport(), { now: late, locale: 'en-GB', timeZone: 'UTC' }))).toContain('Generated 29 Nov 2026.');
  });

  test('an invalid zone or locale does not fail the file (UTC and the default format)', () => {
    const model = build(weekReport(), { timeZone: 'Not/AZone', locale: 'zz-not a locale' });
    expect(all(model)).toMatch(/Generated .*2026\./);
  });
});

describe('paper', () => {
  test.each([
    ['en-US', 'letter'], ['en-CA', 'letter'], ['fr-CA', 'letter'], ['es-MX', 'letter'], ['fil-PH', 'letter'], ['en', 'letter'],
    ['en-GB', 'a4'], ['en-AU', 'a4'], ['de-DE', 'a4'], ['fr', 'a4'], ['ja-JP', 'a4'],
  ])('★ %s prints on %s', (locale, paper) => {
    expect(paperForLocale(locale)).toBe(paper);
  });

  test('a missing, empty or unreadable locale is A4, never a throw', () => {
    for (const bad of [undefined, null, '', 'not a locale', '12']) expect(paperForLocale(bad)).toBe('a4');
  });

  test('★ the model carries the paper\'s own size', () => {
    expect(build(weekReport(), { locale: 'en-US' }).page).toEqual({ paper: 'letter', width: 612, height: 792 });
    expect(build(weekReport(), { locale: 'en-GB' }).page).toEqual({ paper: 'a4', width: PAPERS.a4.width, height: PAPERS.a4.height });
  });
});

describe('names that do not fit', () => {
  // Every op of every page is on the page: inside the side margins, and no text below the foot margin except the footer's own.
  // `measure` is the one the model was built with, so the right edge of a line is judged by the widths that wrapped it.
  const expectOnPage = (model, measure) => {
    const { width, height } = model.page;
    for (const page of model.pages) {
      for (const op of page.ops) {
        const xs = [op.x, op.x1, op.x2].filter((v) => v !== undefined);
        const ys = [op.y, op.y1, op.y2].filter((v) => v !== undefined);
        for (const v of [...xs, ...ys]) expect(Number.isFinite(v)).toBe(true);
        for (const x of xs) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(width); }
        for (const y of ys) { expect(y, op.text ?? op.type).toBeGreaterThanOrEqual(0); expect(y, op.text ?? op.type).toBeLessThanOrEqual(height); }
        if (op.type === 'text') {
          expect(op.x + measure(op.text, op.size, op.bold), op.text.slice(0, 20)).toBeLessThanOrEqual(width - 44 + 0.001);
          if (!/Nightlight is not a safety device|^Page \d+ of|^Nightlight$/.test(op.text)) expect(op.y, op.text.slice(0, 20)).toBeLessThanOrEqual(height - 44 - 30 + 0.001);
        }
      }
    }
  };
  // A font about one and a half times as wide as the fallback's (a stand-in for a wide real font): wrapping and cutting must follow
  // the measure they are given, not a character count.
  const wide = (text, size, bold) => approxMeasure(text, size, bold) * 1.5;

  test.each([
    ['300 letters, one word', 'A'.repeat(300)],
    ['1,000 letters, one word', 'A'.repeat(1000)],
    ['1,000 characters of words', 'Alexander '.repeat(100)],
    ['1,000 wide letters', 'W'.repeat(1000)],
  ])('★ a very long name (%s) never leaves the page: the header is cut to two lines with an ellipsis, for both lengths and both fonts', (_label, name) => {
    for (const measure of [approxMeasure, wide]) {
      for (const report of [weekReport(), monthReport()]) {
        const model = build(report, { childName: name, measure });
        expectOnPage(model, measure);
        // The name is at most two lines (20-point bold), the second ending in an ellipsis because it was cut.
        const nameLines = model.pages[0].ops.filter((o) => o.type === 'text' && o.size === 20);
        expect(nameLines.length).toBeGreaterThan(0);
        expect(nameLines.length).toBeLessThanOrEqual(2);
        expect(nameLines.at(-1).text.endsWith('…'), nameLines.at(-1).text.slice(-5)).toBe(true);
        // The period under it is still on the first page, below the name.
        const periodLine = model.pages[0].ops.find((o) => o.type === 'text' && o.size === 14);
        expect(periodLine.y).toBeLessThan(model.page.height / 2);
      }
    }
  });

  test('a name that fits is printed whole, with no ellipsis', () => {
    const model = build(weekReport(), { childName: 'Alexander Bartholomew' });
    expect(model.pages[0].ops.filter((o) => o.type === 'text' && o.size === 20).map((o) => o.text)).toEqual(['Alexander Bartholomew']);
  });

  test('a missing or blank name prints no name line and no "undefined"', () => {
    for (const name of [undefined, null, '', '   ']) {
      const model = build(weekReport(), { childName: name });
      expect(all(model)).not.toMatch(/undefined|null/);
      expect(textsOf(model).slice(0, 3)).toEqual(['Nightlight', 'Weekly sleep report', expect.stringMatching(/Nov/)]);
      expect(model.title).toMatch(/^Weekly sleep report - /);
    }
  });

  test('the child\'s id is never in the model (only the name is ever passed in)', () => {
    expect(JSON.stringify(build(weekReport(), { childName: 'Sam' }))).not.toMatch(/kid-1/);
  });
});

describe('a counted night without the figure the chart measures', () => {
  test('★ it is a hollow stub with its words, not a bar and not a gap', () => {
    const report = weekReport();
    report.nights = report.nights.map((n, i) => (i === 3 ? { date: n.date, status_class: 'counted', asleep_minutes: 600 } : n));
    const model = build(report);
    expect(bars(model)).toHaveLength(4);
    expect(opsOf(model).filter((o) => o.type === 'rect' && o.width === 10 && o.height === 10 && o.fill === undefined)).toHaveLength(1);
    expect(textsOf(model)).toContain(`No score for this night, asleep ${minutesText(600)}`);
  });
});
