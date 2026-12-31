// The inputs of the frozen-English pin for the weekly and monthly report and its PDF (reportEnglishFrozen.test.jsx, issue #1282 phase 7).
// The expected words live in reportEnglishFrozen.json, written ONCE from the code as it stood before the words moved into the word
// files; this file only says what to feed in, so the SAME inputs run before and after the move. It reaches the code through an adapter
// (helpers/reportEnglishApi.js), so a renamed export changes the adapter and never this file or the JSON.
//
// Every name and number is made up: the repo is public.
//
// DELIBERATELY NOT HERE: a night whose status is `constructor` or another name Object has. The old code read `GAP_WORDS[status]` and
// `status in GAP_SUMMARY`, so such a status got Object's own function for its words and was silently left out of "Not counted"; phase 7
// fixes that on purpose (plan correction H2, tested in reportWords.test.jsx), and a frozen test must not pin the bug.
import {
  COMPARISON, SUMMARY, WEEK_NIGHTS, figure, incompleteWeek, monthReport, night, notReady, sparseWeek, weekReport, weekWithoutScore,
} from '../helpers/reportFixtures.js';

export const NOW = new Date('2026-11-29T10:00:00Z');
export const TIME_ZONE = 'UTC';
export const LOCALES = ['en-GB', 'en-US'];

// The browser's own locale is what an English display prints in (`[]` is "the viewer's locale"), and that is whatever machine runs the
// test. So the test stands in for the browser: while `fn` runs, a formatter asked for `[]` (or nothing) gets `locale`. That is what a
// real browser does, and it makes the weekday and month names and the 12/24 hour clock of each fixture the same on every machine.
export function withBrowserLocale(locale, fn) {
  const Real = Intl.DateTimeFormat;
  const pick = (l) => (l === undefined || (Array.isArray(l) && l.length === 0) ? locale : l);
  Intl.DateTimeFormat = new Proxy(Real, {
    construct: (target, args) => new target(pick(args[0]), ...args.slice(1)),
    apply: (target, _this, args) => target(pick(args[0]), ...args.slice(1)),
  });
  try { return fn(); } finally { Intl.DateTimeFormat = Real; }
}

// ICU puts a narrow no-break space before "PM" and a thin space round a range dash, and which one depends on the ICU version. The
// pin is about WORDS, so every space-like character is one plain space on both sides of the comparison.
export const plain = (s) => String(s).replace(/[   ]/g, ' ');

// ---- the reports --------------------------------------------------------------------------------------------------------------

const day = (n, month = '11') => `2026-${month}-${String(n).padStart(2, '0')}`;
const gapNight = (date, status_class) => ({ date, status_class });

// One of every reason a night does not count, in a month (so there is room for a date beyond the finished nights): a real "no data",
// "low coverage", "empty bed", "in progress" and a class this build does not know, then dates after the last finished night
// (`nights_in_period` is 7): a "no data" one (not recorded YET, which the summary leaves out) and a "low coverage" one (a real gap).
const EVERY_GAP = monthReport({
  period: { kind: 'month', from: '2026-10-01', to: '2026-10-31', complete: false },
  nights: [
    night(day(1, '10'), { score: 84 }),
    gapNight(day(2, '10'), 'no_data'),
    gapNight(day(3, '10'), 'low_coverage'),
    gapNight(day(4, '10'), 'empty_bed'),
    gapNight(day(5, '10'), 'in_progress'),
    gapNight(day(6, '10'), 'something_new'),
    night(day(7, '10'), { score: 66 }),
    gapNight(day(8, '10'), 'no_data'),
    gapNight(day(9, '10'), 'low_coverage'),
  ],
  summary: { ...SUMMARY, nights_counted: 2, nights_in_period: 7 },
});

// A night with one and a half wake-ups, and a typical figure and a change that are halves too.
const HALF_WAKES = weekReport({
  nights: WEEK_NIGHTS.map((n, i) => (n.status_class === 'counted' ? { ...n, wake_count: i % 2 ? 1.5 : 2.5 } : n)),
  summary: { ...SUMMARY, wake_count: figure(1.5) },
  comparison: { ...COMPARISON, wake_count: { direction: 'up', delta: 1.5 } },
});

// A period of one night: a week the server has only one finished night of.
const ONE_NIGHT = weekReport({
  period: { kind: 'week', from: '2026-11-02', to: '2026-11-08', complete: false },
  nights: [night('2026-11-02', { score: 77, wake_count: 1 })],
  summary: {
    nights_counted: 1, nights_in_period: 1, score: figure(77, { n: 1 }), asleep_minutes: figure(600, { n: 1 }), wake_count: figure(1, { n: 1 }),
    longest_stretch_minutes: figure(300, { n: 1 }), settle_minutes: notReady(1), onset_clock: figure(450, { n: 1, spread: 0 }), wake_clock: figure(1110, { n: 1 }),
    best_night: { date: '2026-11-02', score: 77 }, worst_night: { date: '2026-11-02', score: 77 },
  },
  previous: null,
  comparison: {},
});

// A counted night with no score in a week that has scores (a stub), and one with no time asleep in a week that has none.
const STUBS = weekReport({
  nights: [night('2026-11-02', { score: 82 }), { date: '2026-11-03', status_class: 'counted', asleep_minutes: 600, wake_count: 2 }, night('2026-11-04', { score: 55 })],
});
const STUBS_NO_SCORE = weekWithoutScore();
STUBS_NO_SCORE.nights = [{ date: '2026-11-02', status_class: 'counted', asleep_minutes: 500 }, { date: '2026-11-03', status_class: 'counted' }];

const LONG_NAME = `${'Bartholomew-Maximilian Featherstonehaugh-Cholmondeley '.repeat(3).trim()} ${'Z'.repeat(70)}`;

// name -> { report, childName, kind } for buildReportPage. `logo` is varied separately.
export const REPORT_CASES = {
  week: { report: weekReport(), childName: 'Sam', kind: 'week' },
  month: { report: monthReport(), childName: 'Sam', kind: 'month' },
  noScoreChild: { report: weekWithoutScore(), childName: 'Sam', kind: 'week' },
  insufficientNights: { report: sparseWeek(), childName: 'Sam', kind: 'week' },
  soFar: { report: incompleteWeek(), childName: 'Sam', kind: 'week' },
  contextChanged: { report: weekReport({ notes: ['context_changed'] }), childName: 'Sam', kind: 'week' },
  everyGap: { report: EVERY_GAP, childName: 'Sam', kind: 'month' },
  halfWakeUps: { report: HALF_WAKES, childName: 'Sam', kind: 'week' },
  oneNightPeriod: { report: ONE_NIGHT, childName: 'Sam', kind: 'week' },
  stubs: { report: STUBS, childName: 'Sam', kind: 'week' },
  stubsNoScore: { report: STUBS_NO_SCORE, childName: 'Sam', kind: 'week' },
  longName: { report: weekReport(), childName: LONG_NAME, kind: 'week' },
  noName: { report: weekReport(), childName: '', kind: 'week' },
};

// ---- the page model, as plain lines ---------------------------------------------------------------------------------------

// Every text op, in order, with where it is and how big (the English layout is pinned, not just the words), and how many drawing ops of
// each other kind a page holds.
const num = (n) => Number(n.toFixed(2));
export function modelLines(model) {
  return {
    title: plain(model.title),
    page: model.page,
    pages: model.pages.map((p) => ({
      text: p.ops.filter((o) => o.type === 'text').map((o) => `${num(o.x)} ${num(o.y)} ${o.size}${o.bold ? 'b' : ''} ${plain(o.text)}`),
      others: p.ops.reduce((acc, o) => (o.type === 'text' ? acc : { ...acc, [o.type]: (acc[o.type] ?? 0) + 1 }), {}),
    })),
  };
}

// Every page model: each case at each locale (the paper and the footer's date follow it), and the first page with the logo on.
export function pageModels(api) {
  const out = {};
  for (const locale of LOCALES) {
    withBrowserLocale(locale, () => {
      for (const [name, c] of Object.entries(REPORT_CASES)) {
        out[`${name} | ${locale}`] = modelLines(api.buildReportPage(c.report, { childName: c.childName, kind: c.kind, locale, now: NOW, timeZone: TIME_ZONE }));
      }
      out[`week with the logo | ${locale}`] = modelLines(api.buildReportPage(REPORT_CASES.week.report, { childName: 'Sam', kind: 'week', locale, now: NOW, timeZone: TIME_ZONE, logo: true }));
    });
  }
  return out;
}

// ---- the helpers --------------------------------------------------------------------------------------------------------------

const gapsOnly = (status, n) => weekReport({
  nights: [night('2026-11-02'), ...Array.from({ length: n }, (_, i) => gapNight(day(3 + i), status))],
  summary: { ...SUMMARY, nights_in_period: 1 + n },
});

export function helperTable(api, locale = 'en-GB') {
  return withBrowserLocale(locale, () => {
    const out = {};

    out.tiles = api.tiles();

    const keys = ['score', 'asleep_minutes', 'wake_count', 'longest_stretch_minutes', 'settle_minutes', 'onset_clock', 'wake_clock'];
    out.typicalText = Object.fromEntries(keys.map((k) => [k, [0, 1, 1.5, 2, 81.4, 59.6, 450, 605, null, undefined, NaN].map((v) => [String(v), api.typicalText(k, v)])]));

    out.spreadText = [undefined, null, -1, 0, 0.4, 0.99, 1, 1.4, 4.6, 5, 9.9, 10, 12, 47, 47.4, 1000].map((v) => [String(v), api.spreadText(v)]);

    // Every kind of change x every direction x a spread of sizes (0 and 0.4 round to nothing, 59 and 60 straddle an hour, 125 is 2h 5m).
    out.changeText = {};
    for (const change of ['points', 'count', 'clock', 'minutes']) {
      for (const dir of ['up', 'down']) {
        out.changeText[`${change} ${dir}`] = [0, 0.04, 0.4, 0.6, 1, 1.04, 1.5, 2, 7.6, 59, 60, 61, 125].map((size) => [size, api.changeText(change, { direction: dir, delta: dir === 'up' ? size : -size })]);
      }
      out.changeText[`${change} steady`] = [api.changeText(change, { direction: 'steady', delta: 2 })];
      out.changeText[`${change} no comparison`] = [
        api.changeText(change, { direction: 'not_enough', delta: null }), api.changeText(change, undefined), api.changeText(change, { direction: 'sideways', delta: 3 }),
        api.changeText(change, { direction: 'up', delta: null }), api.changeText(change, { direction: 'up' }),
      ];
    }

    out.gapWords = ['no_data', 'low_coverage', 'empty_bed', 'in_progress', 'something_new', undefined].map((s) => [String(s), api.gapWords(s, {}), api.gapWords(s, { upcoming: true })]);

    // The chart's words per slot and the summary line, from real answers (the summary reads what chartModel built, as the page does).
    const gapReports = {
      everyGap: EVERY_GAP, week: weekReport(), month: monthReport(), soFar: incompleteWeek(), stubs: STUBS, stubsNoScore: STUBS_NO_SCORE, noScore: weekWithoutScore(),
      ...Object.fromEntries(['no_data', 'low_coverage', 'empty_bed', 'in_progress', 'something_new'].flatMap((s) => [1, 2, 5].map((n) => [`${s} x${n}`, gapsOnly(s, n)]))),
      'something_new x3': gapsOnly('something_new', 3),
    };
    out.chartModel = {};
    out.slotNames = {};
    out.gapSummary = {};
    for (const [name, r] of Object.entries(gapReports)) {
      const model = api.chartModel(r);
      out.chartModel[name] = { mode: model.mode, slots: model.slots.map((s) => [s.date, s.kind, s.words ?? null, s.band ?? null, s.pct === undefined ? null : num(s.pct)]) };
      out.slotNames[name] = model.slots.map((s) => plain(api.slotName(s)));
      out.gapSummary[name] = api.gapSummary(model.slots);
    }

    out.notReadyWords = [[undefined, 5], [{ n: 1 }, 5], [{ n: 5 }, 5], [{ n: 6 }, 5], [{ n: 0 }, 30], [{ n: 2 }, undefined], [null, NaN], [{ ready: false }, 7]]
      .map(([f, n]) => [`${JSON.stringify(f)} of ${n}`, api.notReadyWords(f, n)]);

    const running = { period: { complete: false } };
    out.soFarText = {};
    for (const kind of ['week', 'month']) {
      out.soFarText[kind] = [];
      for (const inPeriod of [0, 1, 5]) for (const counted of [0, 1, 3]) out.soFarText[kind].push([`${counted} of ${inPeriod}`, api.soFarText(running, kind, { counted, inPeriod })]);
    }
    out.soFarText.finished = [api.soFarText({ period: { complete: true } }, 'week', { counted: 3, inPeriod: 7 }), api.soFarText({ period: {} }, 'week', { counted: 3, inPeriod: 7 })];

    out.contextChangedText = ['week', 'month', 'year', undefined].map((k) => [String(k), api.contextChangedText(k)]);

    out.insufficientText = {};
    for (const kind of ['week', 'month']) {
      out.insufficientText[kind] = [];
      for (const counted of [0, 1, 3]) for (const inPeriod of [0, 5]) out.insufficientText[kind].push([`${counted} of ${inPeriod}`, api.insufficientText(kind, { counted, inPeriod })]);
    }

    const withPrevious = weekReport();
    const monthWithPrevious = monthReport();
    const withoutPrevious = weekReport({ previous: null });
    out.comparedWithText = [
      api.comparedWithText(withPrevious, 'week'), api.comparedWithText(monthWithPrevious, 'month'),
      api.comparedWithText(withoutPrevious, 'week'), api.comparedWithText({ ...withoutPrevious }, 'month'),
    ].map(plain);

    out.periodTitle = [
      ['week', '2026-11-02', '2026-11-08'], ['week', '2026-10-28', '2026-11-03'], ['week', '2026-12-28', '2027-01-03'], ['month', '2026-10-01', '2026-10-31'],
      ['month', '2026-02-01', '2026-02-28'], ['week', 'x', 'y'], ['month', 'x', '2026-10-31'], ['week', '2026-02-31', '2026-03-01'],
    ].map(([kind, from, to]) => [`${kind} ${from} ${to}`, plain(api.periodTitle(kind, from, to))]);

    out.driftHint = api.driftHint();
    out.estimateNote = api.estimateNote();

    // The two ends of the period: with a score, without one, one end only, an end with no usable figure, and none.
    out.extremeRows = [
      ['with a score', { best_night: { date: '2026-11-07', score: 90.4 }, worst_night: { date: '2026-11-05', score: 71 } }],
      ['without a score', { best_night: { date: '2026-11-02', asleep_minutes: 605 }, worst_night: { date: '2026-11-08', asleep_minutes: 540 } }],
      ['one end', { best_night: { date: '2026-11-07', score: 90 } }],
      ['mixed', { best_night: { date: '2026-11-07', score: 90 }, worst_night: { date: '2026-11-05', asleep_minutes: 300 } }],
      ['no usable figure', { best_night: { date: '2026-11-07' }, worst_night: { date: 5, score: 3 } }],
      ['none', {}],
    ].map(([name, summary]) => [name, api.extremeRows(summary).map((r) => [r.label, r.value, r.night.date])]);

    return out;
  });
}
