// Report answers for the PDF tests (lib/reportLayout.js, lib/reportPdf.js and the Download PDF button). The shapes are the server's own
// (backend/src/lib/sleepReport.js, docs/sleep-tracking.md "For developers: the report in the API"); the numbers are made up and belong
// to no household. test/sleepReport.test.jsx keeps its own copies for the screen; these are kept apart so that file stays untouched.

export const figure = (value, extra = {}) => ({ value, n: 6, ready: true, ...extra });
export const notReady = (n = 1) => ({ value: null, n, ready: false });
export const night = (date, over = {}) => ({
  date, status_class: 'counted', score: 80, asleep_minutes: 600, wake_count: 2, longest_stretch_minutes: 300, onset_clock: 450, wake_clock: 1110, ...over,
});

export const WEEK_NIGHTS = [
  night('2026-11-02', { score: 82, asleep_minutes: 605, wake_count: 1 }),
  night('2026-11-03', { score: 88, onset_clock: 440 }),
  { date: '2026-11-04', status_class: 'low_coverage' },
  night('2026-11-05', { score: 71 }),
  { date: '2026-11-06', status_class: 'empty_bed' },
  night('2026-11-07', { score: 90 }),
  night('2026-11-08', { score: 76, onset_clock: 460 }),
];

export const SUMMARY = {
  nights_counted: 5, nights_in_period: 7,
  score: figure(81),
  asleep_minutes: figure(605),
  wake_count: figure(2),
  longest_stretch_minutes: figure(300),
  settle_minutes: notReady(2),
  onset_clock: figure(450, { spread: 20 }),
  wake_clock: figure(1110, { spread: 10 }),
  best_night: { date: '2026-11-07', score: 90 },
  worst_night: { date: '2026-11-05', score: 71 },
};

// One of each direction, so a test sees "up", "down" and "steady" worded, and a figure that cannot be compared.
export const COMPARISON = {
  score: { direction: 'up', delta: 8.2 },
  asleep_minutes: { direction: 'steady', delta: -5 },
  wake_count: { direction: 'down', delta: -0.5 },
  longest_stretch_minutes: { direction: 'up', delta: 20.4 },
  settle_minutes: { direction: 'not_enough', delta: null },
  onset_clock: { direction: 'up', delta: 15 },
  wake_clock: { direction: 'down', delta: -20 },
};

// A finished Monday-to-Sunday week: five counted nights, one not watched enough, one empty bed.
export const weekReport = (over = {}) => ({
  period: { kind: 'week', from: '2026-11-02', to: '2026-11-08', complete: true },
  earliest_night_date: '2026-09-01',
  nights: WEEK_NIGHTS,
  summary: SUMMARY,
  previous: { from: '2026-10-26', to: '2026-11-01', summary: SUMMARY },
  comparison: COMPARISON,
  notes: [],
  ...over,
});

// The same week for a child whose Show sleep score switch is off: no `score` key ANYWHERE (not a null: the server omits it), and the
// extremes ranked by time asleep.
export const weekWithoutScore = () => {
  const { score: _s, ...summary } = SUMMARY;
  const { score: _c, ...comparison } = COMPARISON;
  return weekReport({
    nights: WEEK_NIGHTS.map(({ score: _n, ...rest }) => rest),
    summary: { ...summary, best_night: { date: '2026-11-02', asleep_minutes: 605 }, worst_night: { date: '2026-11-08', asleep_minutes: 540 } },
    comparison,
    previous: { from: '2026-10-26', to: '2026-11-01', summary },
  });
};

// A finished October, 31 nights: every sixth night a gap (alternating reasons), the rest counted with a varying score.
export const monthReport = (over = {}) => {
  const nights = Array.from({ length: 31 }, (_, i) => {
    const date = `2026-10-${String(i + 1).padStart(2, '0')}`;
    if (i % 6 === 5) return { date, status_class: i % 12 === 5 ? 'no_data' : 'empty_bed' };
    return night(date, { score: 60 + ((i * 7) % 35), asleep_minutes: 540 + ((i * 11) % 90), wake_count: i % 4, onset_clock: 430 + ((i * 5) % 40), wake_clock: 1100 + ((i * 3) % 30) });
  });
  const counted = nights.filter((n) => n.status_class === 'counted').length;
  return {
    period: { kind: 'month', from: '2026-10-01', to: '2026-10-31', complete: true },
    earliest_night_date: '2026-01-01',
    nights,
    summary: { ...SUMMARY, nights_counted: counted, nights_in_period: 31 },
    previous: { from: '2026-09-01', to: '2026-09-30', summary: SUMMARY },
    comparison: COMPARISON,
    notes: [],
    ...over,
  };
};

// A week still running: three nights finished, the rest not yet recorded.
export const incompleteWeek = () => weekReport({
  period: { kind: 'week', from: '2026-11-02', to: '2026-11-08', complete: false },
  nights: [
    night('2026-11-02', { score: 82 }), night('2026-11-03', { score: 88 }), night('2026-11-04', { score: 70 }),
    { date: '2026-11-05', status_class: 'no_data' }, { date: '2026-11-06', status_class: 'no_data' },
    { date: '2026-11-07', status_class: 'no_data' }, { date: '2026-11-08', status_class: 'no_data' },
  ],
  summary: { ...SUMMARY, nights_counted: 3, nights_in_period: 3 },
});

// Too few nights for any figure: every figure not ready.
export const sparseWeek = () => weekReport({
  nights: [night('2026-11-02', { score: 82 }), ...WEEK_NIGHTS.slice(1).map((n) => ({ date: n.date, status_class: 'no_data' }))],
  summary: {
    nights_counted: 1, nights_in_period: 7, score: notReady(1), asleep_minutes: notReady(1), wake_count: notReady(1),
    longest_stretch_minutes: notReady(1), settle_minutes: notReady(1), onset_clock: notReady(1), wake_clock: notReady(1),
  },
  comparison: {},
});
