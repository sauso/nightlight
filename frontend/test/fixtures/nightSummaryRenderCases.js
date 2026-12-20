// The inputs of the frozen-English RENDERING pin (nightSummaryEnglishFrozen.test.jsx, issue #1282 phase 6). The expected
// sentences live in nightSummaryEnglishRendered.json, written ONCE from the code as it stood before the words moved into
// the word files; this file only says what to feed in, so the same inputs run before and after the move.
//
// The three seeds are fixed strings (the variant pick is a pure function of seed and key). Every key is present, and every
// group of every key is reached: direction more / less / about_the_same, a count of 0, 1, 2, 3 and 25, a temperature range
// and a single figure, in Celsius and in Fahrenheit, an unwatched figure and none. Names are made up: the repo is public.

export const SEEDS = ['child-a|2026-03-10', 'child-b|2026-07-02', 'child-c|2027-01-15'];

const DIRECTIONS = ['more', 'less', 'about_the_same'];
const AT = { from_at: '2026-03-11 01:00:00', to_at: '2026-03-11 02:37:00' };

// Every observation key, every group, in one list (a summary may carry any number of lines: nightSummaryText does not cap).
export const ALL_OBSERVATIONS = [
  { key: 'total_sleep', params: { minutes: 455 } },
  ...DIRECTIONS.map((direction) => ({ key: 'total_sleep_vs_usual', params: { minutes: 600, usual_minutes: 640, direction } })),
  ...[0, 1, 2, 3, 25].map((count) => ({ key: 'wake_ups', params: { count } })),
  ...DIRECTIONS.map((direction) => ({ key: 'wake_ups_vs_usual', params: { count: 4, usual_count: 2.5, direction } })),
  { key: 'longest_stretch', params: { minutes: 190 } },
  ...DIRECTIONS.map((direction) => ({ key: 'longest_stretch_vs_usual', params: { minutes: 190, direction } })),
  { key: 'settling_time', params: { minutes: 12 } },
  { key: 'wake_clustering', params: { count: 3, ...AT } },
  { key: 'room_activity_near_wakes', params: { count: 2, wakes: 4 } },
  { key: 'temperature_range', params: { min_c: 19.2, max_c: 21.4 } },
  { key: 'temperature_range', params: { min_c: 19.6, max_c: 20.4 } },
  { key: 'reduced_coverage', params: { coverage_percent: 69, unwatched_minutes: 0 } },
  { key: 'reduced_coverage', params: { coverage_percent: 69, unwatched_minutes: 25 } },
  { key: 'building_baseline', params: {} },
  { key: 'no_sleep_detected', params: {} },
  { key: 'times_entered_by_hand', params: {} },
  { key: 'sleep_span', params: { onset_at: '2026-03-10 20:10:00', wake_at: '2026-03-11 06:00:00' } },
  { key: 'nobody_in_bed', params: {} },
  { key: 'total_sleep_so_far', params: { minutes: 275 } },
  ...[0, 1, 2, 3, 25].map((count) => ({ key: 'wake_ups_so_far', params: { count } })),
  { key: 'longest_stretch_so_far', params: { minutes: 130 } },
];

const HEADLINES = ['settled', 'typical', 'mixed', 'unsettled', 'neutral_last_night', 'neutral_so_far', 'a_class_from_next_year'];

// The blurb joins a stretch and settling into one sentence, and says only the comparison when the heading shows the time.
const BLURB_SETS = {
  stretch_settle: [{ key: 'longest_stretch', params: { minutes: 190 } }, { key: 'settling_time', params: { minutes: 12 } }],
  ...Object.fromEntries(DIRECTIONS.map((direction) => [`stretch_settle_${direction}`,
    [{ key: 'longest_stretch_vs_usual', params: { minutes: 190, direction } }, { key: 'settling_time', params: { minutes: 12 } }]])),
  ...Object.fromEntries(DIRECTIONS.map((direction) => [`usual_${direction}`,
    [{ key: 'total_sleep_vs_usual', params: { minutes: 600, usual_minutes: 640, direction } }, { key: 'wake_ups', params: { count: 3 } }]])),
  total_and_wakes: [{ key: 'total_sleep', params: { minutes: 600 } }, { key: 'wake_ups', params: { count: 1 } }, { key: 'wake_ups', params: { count: 0 } }],
  stretch_alone: [{ key: 'longest_stretch', params: { minutes: 190 } }],
  settle_alone: [{ key: 'settling_time', params: { minutes: 12 } }],
};

// A clock time reads "2:00 AM", "2:00 am" or "02:00" by the machine's own locale (the English display leaves the form to the
// browser), so every time is reduced to 24-hour "HH:MM" before it is compared: the fixture pins the words around the time and
// the time itself, not the machine's clock form.
function normaliseTimes(text) {
  return text.replace(/\b(\d{1,2}):(\d{2})(?:[\s\u202f\u00a0]*([ap])m\b)?/gi, (_all, h, m, ap) => {
    let hour = Number(h);
    if (ap) hour = (hour % 12) + (ap.toLowerCase() === 'p' ? 12 : 0);
    return `${String(hour).padStart(2, '0')}:${m}`;
  });
}
const norm = (v) => {
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, norm(x)]));
  return typeof v === 'string' ? normaliseTimes(v) : v;
};

export const RENDER_CASES = {
  // `fns` = { nightSummaryText, nightBlurbText, headlineText }: the functions under test, so a later commit can hand in its
  // own adapter without this file changing.
  render(fns, extraOpts = {}) {
    const out = {};
    for (const seed of SEEDS) {
      const at = {};
      at.headlines = Object.fromEntries(HEADLINES.map((key) => [key, fns.headlineText({ headline: { key }, seed }, extraOpts)]));
      const summary = { headline: { key: 'typical' }, seed, observations: ALL_OBSERVATIONS };
      at.celsius = norm(fns.nightSummaryText(summary, { zone: 'Europe/Berlin', tempUnit: 'C', ...extraOpts }));
      at.fahrenheit = norm(fns.nightSummaryText({ ...summary, observations: ALL_OBSERVATIONS.filter((o) => o.key === 'temperature_range') },
        { zone: 'Europe/Berlin', tempUnit: 'F', ...extraOpts }));
      at.blurb = {};
      for (const [name, observations] of Object.entries(BLURB_SETS)) {
        const s = { headline: { key: 'typical' }, seed, observations };
        at.blurb[name] = {
          plain: norm(fns.nightBlurbText(s, extraOpts)),
          durationShown: norm(fns.nightBlurbText(s, { durationShown: true, ...extraOpts })),
        };
      }
      out[seed] = at;
    }
    return out;
  },
};
