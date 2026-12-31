// The sleep detail page and the review receipt behind t() (issue #1282, translations phase 2d-1): the night's summary, the timeline and
// its legend, hover bubble, climate and heart-rate / breathing tracks, the Wake-ups and Room activity tabs and their rows, the two
// viewers' titles, the empty / off / no-data statuses, the saved-settings line, the temperature insight card, the footer, and
// ReviewReceipt (shown here and on the child page).
//
// THE ONE INVARIANT: an English install sees exactly what it saw before. That is NOT proved here: it is proved by the existing tests for
// these screens (sleepDetail, sleepDetailHelpers, sleepVitals, nightStates, loadStates, MorningReview, ...) running UNMODIFIED, by
// i18nKeys.test.js, and by the byte-comparison of every moved phrase against the source it replaced, plus a dump of the page's HTML in
// 64 states before and after (both in the PR). This file proves the OTHER half: that a language other than English really reaches the
// page, through the real provider, signed in.
//
// THE CLAIMS, each with the test that fails without it:
//   - nothing on the page's own parts stays hard-coded: every visible text, aria-label, title and alt in every state reads from the
//     words (a stub language that marks every phrase; a string typed into JSX shows up unmarked)             "★ every phrase ..."
//   - a phrase that is built from other phrases has its inner phrases translated too (the walker only sees the outer prefix)
//                                                                                                              "★ composed phrases"
//   - a real stub French reaches the page as a person would read it: a count in French's own plural form (0 is "one"), the camera's
//     name in bold where the translator put it, a placeholder holding data                                     "reads in French ..."
//   - a key the language lacks shows English, never the key or a blank                                         "a phrase the language does not have"
//   - the one thing the page keeps in state that holds words, the hover bubble's sleep state, is a state and not a sentence, so a
//     language that arrives while the bubble is open reaches it                                                "re-translates when the language arrives"
//   - a value that is missing is shown as nothing, never as a literal {placeholder}                            "a missing value ..."
//   - the helpers labelFor and alertLabel answer English without a translator and the language's words with one
//
// STUBBED, and why: only English is registered in production, so French exists here as a stub registry and stub word files passed to
// the provider (as in i18nLive.test.jsx). WHAT THE WALKER DOES NOT LOOK AT, and is English until its own phase (docs/translating.md):
// the components this page embeds that are not this PR's (the night strip, the weekly-report link, the score card, the review button,
// Recompute and its dialog, the timelapse card, the load-failed notice, the back link, the two clip viewers' own chrome), the server's
// own text, and every date, time, number, duration and unit (phase 3). NOT TESTED: a real browser or device, the drawing of the
// timeline (jsdom has no layout), the French draft itself (no fr.json ships), and right-to-left layout.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, act, fireEvent, within, render } from '@testing-library/react';
import { Routes, Route } from 'react-router-dom';
import { renderAs, ADMIN } from './helpers/render.jsx';
import { MARKED, markedWordsFor, unmarked, unmarkedAttributes } from './helpers/i18nWalk.jsx';
import SleepDetail, { labelFor, alertLabel, VisitItem } from '../src/pages/SleepDetail.jsx';
import ReviewReceipt from '../src/components/ReviewReceipt.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { createTranslator, ENGLISH } from '../src/lib/i18n.js';
import { api } from '../src/lib/api.js';

// DATES STAY ENGLISH IN THIS FILE, ON PURPOSE (translations phase 3a). This file proves the WORDS come from the word files, using a
// stub language that is registered as 'fr'; since phase 3a a real 'fr' also prints French weekday and month names, which would turn every
// expected "7:30 pm" into a different string and say nothing about the words. Dates follow the language in i18nDates.test.jsx and
// displayLocale.test.js, so here the display is pinned to the English one, exactly what these screens printed before phase 3.
vi.mock('../src/lib/displayLocale.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, displayLocale: () => real.ENGLISH_DISPLAY };
});

const REGISTRY = [
  { code: 'en', name: 'English', status: 'complete', dir: 'ltr', pdf: true, maintainer: 'project' },
  { code: 'fr', name: 'Français', status: 'partial', dir: 'ltr', pdf: true, maintainer: 'test' },
];
const FR_ADMIN = { ...ADMIN, language: 'fr' };
const M = MARKED;

// A stub French that translates SOME of the keys this page uses. Deliberately missing most of them, to prove the fallback to English.
// The two plural phrases follow French: 0 and 1 are "one". The camera sentence puts the bold name FIRST, the opposite of English.
const FRENCH = {
  'sleepDetail.title': 'Sommeil',
  'sleepDetail.nightOf': 'Nuit du {date}',
  'sleepDetail.stat.wakeUps': 'Réveils',
  'sleepDetail.measuredFrom': '{camera} a servi à la mesure',
  'sleepDetail.state.asleep': 'endormi',
  'sleepDetail.wake.alerts': { one: '{count} alerte', many: '{count} alertes', other: '{count} alertes' },
  'sleepDetail.alert.sound': 'Son',
  'sleepDetail.alert.labelRecording': '{label} · enregistrement…',
  'sleepDetail.settingsView.current': 'Réglages actuels ({settings}).',
  'sleepDetail.insights.asleepNights': { one: '{duration} de sommeil · {count} nuit', many: '{duration} de sommeil · {count} nuits', other: '{duration} de sommeil · {count} nuits' },
  'sleepDetail.insights.thisChild': 'cet enfant',
  'sleepDetail.insights.warmMore': 'Les nuits chaudes ont plus de réveils pour {name}.',
  'sleepDetail.tabs.wakeUps': 'Réveils · {number}',
  'sleepDetail.empty.detected': {
    one: 'Personne dans le lit. ({count} minute couverte)',
    many: 'Personne dans le lit. ({count} minutes couvertes)',
    other: 'Personne dans le lit. ({count} minutes couvertes)',
  },
  'reviewReceipt.said': 'Vous avez dit : {parts}. Touchez pour changer.',
  'reviewReceipt.part.upAt': 'levé à {time}',
};
const files = (words = FRENCH) => ({ '../locales/fr.json': async () => ({ default: words }) });

const AREAS = /^(sleepDetail|reviewReceipt|simulated|moreMenu)\./;
const markedWords = markedWordsFor(AREAS);

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); }, removeItem: (k) => { data.delete(k); } };
}
const wrapped = (ui, props = {}) => (
  <I18nProvider registry={REGISTRY} files={files()} storage={memoryStorage()} browser={['en']} {...props}>{ui}</I18nProvider>
);
const allWords = (ui, props = {}) => wrapped(ui, { files: files(markedWords), ...props });

// ---------------------------------------------------------------------------------------------- fixtures
const KID = { id: 'kid-1', name: 'Child B' };
const seg = (state, from_at, to_at, minutes) => ({ state, from_at, to_at, minutes });
const at = (h, m = 0, s = 0) => `2026-08-30 ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
const BASE = {
  night_date: '2026-08-30', status: 'ok', in_progress: false, onset_at: at(9, 30), wake_at: at(20, 15), window_start: at(9), window_end: at(21),
  total_sleep_minutes: 645, coverage_minutes: 720, wakes: [], visits: [], alerts: [], wakeClips: [],
};
// Five-minute heart-rate and breathing points with a hole of more than ten minutes at 14:10-14:40, so the dashed bridge and its legend show.
const points = [];
for (let h = 9; h < 21; h += 1) {
  for (const m of [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]) {
    if (h === 14 && m >= 10 && m <= 40) continue;
    points.push({ t: at(h, m), hr: 80 + (m % 7), rr: 20 + (m % 3) });
  }
}
// A night with every section the page can show. Names are made up (the repo is public).
const RICH = {
  ...BASE, wake_count: 2, longest_stretch_minutes: 300, coverage_minutes: 650, in_bed_at: at(9, 20),
  analysis_camera_name: 'Bed cam', onset_at_algo: at(9, 40), wake_at_algo: at(20, 30), sound_discounted_minutes: 45,
  segments: [
    seg('settling', at(9), at(9, 30), 30), seg('asleep', at(9, 30), at(10), 30), seg('wake', at(10), at(10, 10), 10), seg('stir', at(10, 10), at(10, 11), 1),
    seg('asleep', at(10, 11), at(13), 169), seg('wake', at(13), at(13, 8), 8), seg('asleep', at(13, 8), at(15), 112), seg('gap', at(15), at(16), 60),
    seg('awake', at(16), at(21), 300),
  ],
  transitions: [{ type: 'into_bed', at: at(9, 25) }, { type: 'out_of_bed', at: at(20, 20) }],
  visits: [
    { type: 'room', start_at: at(12), end_at: at(12, 5), minutes: 5 },
    { type: 'child_out', start_at: at(15), end_at: at(15, 5), minutes: 5 },
    { type: 'child_out', start_at: at(17), end_at: at(17, 1), minutes: 1 },
  ],
  wakes: [
    { start_at: at(10), end_at: at(10, 10), minutes: 10 }, { start_at: at(13), end_at: at(13, 8), minutes: 8 },
    { start_at: at(20, 10), end_at: at(20, 15), minutes: 5 },
  ],
  alerts: [
    { id: 1, type: 'motion', created_at: at(10, 2), camera_name: 'Bed cam', detail: 'Large movement', snapshot: true, clip_status: 'ready' },
    { id: 2, type: 'sound', created_at: at(13, 1), camera_name: 'Bed cam', audio_label: 'cry', clip_status: 'pending', snapshot: false },
    { id: 3, type: 'sound', created_at: at(13, 3), camera_name: null, clip_status: 'none', snapshot: false },
    { id: 4, type: 'door', created_at: at(10, 3), camera_name: 'Door cam', snapshot: false, clip_status: 'ready' },
    // A clip with no camera name (the aria-label has its own phrase) and an alert with no type (the page's own "Alert").
    { id: 5, type: 'motion', created_at: at(10, 4), camera_name: null, snapshot: true, clip_status: 'ready' },
    { id: 6, type: null, created_at: at(13, 4), camera_name: 'Bed cam', snapshot: false, clip_status: 'none' },
  ],
  // The first clip has a length, the second has none: each has a phrase of its own.
  wakeClips: [{ id: 'wc-1', started_at: at(10, 0, 30), duration_s: 30, camera_name: 'Bed cam' }, { id: 'wc-2', started_at: at(13, 0, 40) }],
  transition_frames: [{ id: 7, type: 'out_of_bed', at: at(15, 0, 20) }, { id: 8, type: 'into_bed', at: at(15, 4, 50) }],
  climate: { series: [0, 1, 2, 3].map((i) => ({ t: at(9 + i * 3), temperature: 20 + i * 0.4 })), temp_avg: 20.6, temp_min: 20, temp_max: 21.2, humidity_avg: 45 },
  vitals: { hr: { avg: 82, min: 71, max: 103 }, rr: { avg: 21, min: 16, max: 28 }, series: points, simulated: true },
};
const SCORE = {
  score: 82, band: 'good', version: 2, provisional: false, low_confidence: false, low_confidence_reasons: [], capped_by: null, early_estimate: false,
  unwatched_minutes: 0, components: [],
};
const ctx = (tz, camera_id = 1) => ({ camera_id, window: { start: '19:30', end: '07:00' }, tz });
const view = (applied, extra = {}) => ({
  applied, stored: ctx('Australia/Melbourne'), current: ctx('UTC'), camera_names: { stored: 'Bed cam', current: 'Door cam' }, algo_differs: false, ...extra,
});
const group = (nights, avg_temp = 21.5) => ({ nights, avg_temp, avg_wakes: 1.5, avg_asleep_minutes: 600 });
const INSIGHTS = { status: 'ok', nights_analyzed: 8, min_nights: 5, min_group_nights: 3, warmer: group(4, 23.5), cooler: group(1, 19.5) };

function mockSleep({ night = BASE, insights = null, review = null } = {}) {
  vi.spyOn(api, 'get').mockImplementation((path) => {
    if (path.includes('/sleep/live')) return Promise.resolve({ scope: 'tonight', night: { night_date: '2026-08-30' } });
    if (path.includes('/sleep/insights')) return Promise.resolve(insights);
    if (path.includes('/review/')) return Promise.resolve(review);
    if (path.includes('/sleep?nights=')) return Promise.resolve({ nights: [] });
    if (path.includes('/sleep/')) return typeof night === 'function' ? night(path) : Promise.resolve(night);
    return Promise.resolve(null);
  });
}

beforeEach(() => {
  // Only Date is faked (as sleepDetail.test.jsx does): the page's newest browsable night is the later of the live night and "yesterday".
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-08-31T02:00:00Z'));
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

const ready = () => waitFor(() => expect(document.documentElement.lang).toBe('fr'));
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const route = '/children/kid-1/sleep';
const pageUi = (wrap = allWords, props) => wrap(<Routes><Route path="/children/:id/sleep" element={<SleepDetail />} /></Routes>, props);
// The page under the real provider, signed in as a French-speaking admin, once its words and its night have arrived.
async function page({ night = BASE, insights = null, review = null, wrap = allWords, url = route, kids = [KID], settings = {} } = {}) {
  mockSleep({ night, insights, review });
  const rendered = renderAs(FR_ADMIN, pageUi(wrap), { kids, settings: { timezone: 'Australia/Melbourne', ...settings }, route: url });
  await ready();
  await flush();
  return rendered;
}
const rect = (width = 720) => vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: width, bottom: 30, width, height: 30, x: 0, y: 0, toJSON() {} });

// What may stay unmarked in the parts of the page this PR owns. A FORMATTED VALUE holds no word: a clock time, a duration, a number, a
// unit, the dash between two times (all phase 3, left exactly as they were), so a text made only of those is not a phrase. Names that
// came from data, and the server's own words, are listed by hand.
const VALUE = /\d+:\d\d\s?[ap]m(?: AEST)?|\d+h|\d+m|\d+s|\d+(?:\.\d+)?|bpm|\/min|°[CF]|\b[ap]m\b|(?<=\d)[ap]\b/gi;
const valueOnly = (text) => text.replace(VALUE, '').replace(/[\s–—·%,.:/-]/g, '') === '';
const DATA = ['Child B', 'Bed cam', 'Door cam', 'Large movement', 'Crying', 'door'];
// "<time> · <camera> · <detail>": a row's meta line, data joined by the page's own separators.
const META = /^(\d{1,2}:\d\d [ap]m AEST)?( ?· (Bed cam|Door cam|Large movement))*$/;
const PARTS = ['h1', '.sleep-title', '.sleep-card-title', '.sleep-detail__summary', '.sleep-detail__tools', '.sleep-settings-view', '.sleep-tl', '.sleep-legend',
  '.sleep-climate', '.sleep-vitals__note', '.sleep-vitals__legend', '.sleep-events', '.sleep-insight', '.sleep-detail__est'];
function findings(extra = []) {
  const found = [];
  for (const selector of PARTS) {
    for (const el of document.querySelectorAll(selector)) {
      found.push(...unmarked(el, [...DATA, ...extra]), ...unmarkedAttributes(el, [...DATA, ...extra]));
    }
  }
  return [...new Set(found)].filter((text) => !valueOnly(text) && !META.test(text));
}
const has = (selector) => expect(document.querySelector(selector), selector).not.toBeNull();

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2d-1: ★ every phrase of the sleep detail page comes from the words', () => {
  test('a night with everything: the header, summary, tools, timeline, legend, both tracks, tabs and footer', async () => {
    await page({ night: RICH, insights: INSIGHTS });
    for (const selector of ['.sleep-title', '.sleep-detail__summary', '.sleep-detail__tools', '.sleep-tl', '.sleep-legend', '.sleep-climate--hr', '.sleep-climate--rr',
      '.sleep-vitals__note', '.sleep-vitals__legend', '.sleep-events', '.sleep-insight', '.sleep-detail__est']) has(selector);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(`${M}Sleep`);
    expect(document.querySelector('.sleep-title__text')).toHaveTextContent(`${M}Night of Sun, 30 Aug`);
    expect(screen.getByLabelText(`${M}Pick a night`)).toBeInTheDocument();
    for (const label of ['In bed', 'Asleep from → to', 'Wake-ups', 'Longest stretch', 'Coverage']) expect(screen.getByText(`${M}${label}`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Movement-only estimate`)).toBeInTheDocument();
    expect(screen.getByText(`${M}The times above use bed entry/exit detection. Struck through is what movement & sound alone would have reported.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}The microphone looked faulty for 45m, so its sound was not counted as awake time. Movement still was.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Timeline`)).toBeInTheDocument();
    for (const label of ['Asleep', 'Stirring', 'Awake', 'Before/after sleep', 'No data', 'Movement outside the bed', 'Out of bed', 'Got into bed', 'Got out of bed']) {
      expect(within(document.querySelector('.sleep-legend')).getByText(`${M}${label}`), label).toBeInTheDocument();
    }
    expect(screen.getByText(`${M}Room temperature`, { exact: false })).toBeInTheDocument();
    expect(screen.getByText(`${M}avg 20.6°C · 20.0–21.2°C · ${M}45% humidity`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Heart rate`, { exact: false })).toBeInTheDocument();
    expect(screen.getByText(`${M}Breathing`, { exact: false })).toBeInTheDocument();
    expect(screen.getByText(`${M}avg 82 bpm · 71–103`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Estimated: no data was available`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Estimated from movement & sound over the night window — a sleep-pattern guide, not a medical measurement.`, { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('tablist', { name: `${M}Night events` })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: `${M}Wake-ups · 2` })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: `${M}Room activity · 3` })).toBeInTheDocument();
    // The "Measured from <bold>" sentence: the name is the page's data, drawn in bold.
    expect(screen.getByText('Bed cam', { selector: 'strong' })).toBeInTheDocument();
    // The titles the bar's markers carry (a hover title on each) and the walker over everything above.
    const titles = [...document.querySelectorAll('.sleep-tl [title]')].map((el) => el.getAttribute('title'));
    expect(titles).toEqual(expect.arrayContaining([`${M}Got into bed · 7:25 pm AEST`, `${M}Got out of bed · 6:20 am AEST`, `${M}Movement outside the bed · 10:00 pm AEST`, `${M}Out of bed · 1:00 am AEST`]));
    expect(findings()).toEqual([]);
  });

  test('the hover bubble, in every state the bar can be in', async () => {
    const { container } = await page({ night: RICH });
    rect();
    // The 12-hour window is 720 minutes drawn 720 px wide, so x is the minute after 9:00Z: settling 0-30, asleep 30-60, wake 60-70, a stir
    // 70-71, asleep again, a gap 360-420, then the "before/after" stretch.
    const words = {};
    for (const [x, state] of [[5, 'settling'], [100, 'asleep'], [65, 'wake'], [70.5, 'stir'], [400, 'gap'], [600, 'awake']]) {
      fireEvent.mouseMove(container.querySelector('.sleep-tl__barwrap'), { clientX: x });
      words[state] = container.querySelector('.sleep-tl__tip-status').textContent;
      expect(findings(), state).toEqual([]);
    }
    expect(words).toEqual({
      settling: `${M}before/after sleep`, asleep: `${M}asleep`, wake: `${M}awake`, stir: `${M}stirring`, gap: `${M}no data`, awake: `${M}before/after sleep`,
    });
  });

  // SleepDetail hands its translator to the shared helpers (lib/nightView.js describeSettings, lib/audioLabel.js audioLabelText). A stub that
  // words their phrases differently from English is the only way to see that it did: pass `t` nowhere and the page shows the English forms.
  test('the settings text and a sound alert\'s label come from the language, because the page passes its translator to the shared helpers', async () => {
    const words = { ...FRENCH, 'nightView.describe': '{camera} / {window} / {tz}', 'audioLabel.cry': 'Pleurs' };
    const { user, container } = await page({ night: { ...RICH, scoring_view: view('current') }, wrap: (ui) => wrapped(ui, { files: files(words) }) });
    expect(container.querySelector('.sleep-settings-view')).toHaveTextContent('Réglages actuels (Door cam / 19:30–07:00 / UTC).');
    for (const head of container.querySelectorAll('.sleep-wakes__head[aria-expanded="false"]')) await user.click(head);
    expect(screen.getAllByText('Pleurs', { exact: false }).length).toBeGreaterThan(0);
    expect(screen.queryByText('Crying', { exact: false })).toBeNull();
  });

  test('the rows: an expanded wake-up with alerts and clips of every kind, the morning row, and the Room activity tab', async () => {
    const { user, container } = await page({ night: RICH });
    expect(container.querySelector('.sleep-events__morning-label')).toHaveTextContent(`${M}Up for the day`);
    for (const head of container.querySelectorAll('.sleep-wakes__head[aria-expanded="false"]')) await user.click(head);
    // Three alerts fall in each of the first two wakes (times are Melbourne's: 10:00Z is 8:00 pm); the French test has the row with one.
    expect(screen.getAllByText(`${M}3 alerts`)).toHaveLength(2);
    expect(screen.getAllByText(`${M}clip`)).toHaveLength(2);
    expect(screen.getAllByTitle(`${M}Recorded automatically — this wake did not raise an alert`)).toHaveLength(2);
    expect(screen.getAllByText(`${M}Recorded at the start of this wake`)).toHaveLength(2);
    // A clip with a length has a phrase with it; a clip with none has the phrase without.
    expect(screen.getByText(`${M}8:00 pm AEST · 30s · no alert was sent`)).toBeInTheDocument();
    expect(screen.getByText(`${M}11:00 pm AEST · no alert was sent`)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: `${M}Play the clip recorded at the start of this wake` })).toHaveLength(2);
    expect(screen.getByRole('button', { name: `${M}Play clip from Bed cam` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Play clip from camera` })).toBeInTheDocument();
    // The label of a pending clip is a phrase built around the alert's own label: both parts are the words.
    expect(screen.getByText(`${M}${M}Sound · recording…`, { exact: false })).toBeInTheDocument();
    expect(screen.getByText(`${M}Alert`)).toBeInTheDocument(); // an alert with no type
    expect(screen.getAllByText(`${M}Motion`)).toHaveLength(2);
    expect(screen.getAllByText(`${M}Sound`).length).toBeGreaterThan(0);
    expect(findings(['door'])).toEqual([]);

    await user.click(screen.getByRole('tab', { name: new RegExp(`^${M}Room activity`) }));
    await user.click(screen.getByRole('button', { name: `${M}What is this?` }));
    expect(screen.getByText(`${M}Movement the camera saw away from the bed. Before a child settles and after they get up it’s them; in between, it could be them or someone else — the camera can’t tell who. Where the camera saved a frame when it decided the bed was entered or left, the row opens to show it. Older nights have none.`)).toBeInTheDocument();
    // The tag is ONE phrase in two parts ("Out" + " of bed"): both are the words.
    const tag = container.querySelector('.sleep-visit-tag');
    expect(tag.textContent).toBe(`${M}Out${M} of bed`);
    expect(screen.getByRole('img', { name: `${M}Movement outside the bed` })).toHaveAttribute('title', `${M}Movement outside the bed`);
    for (const head of container.querySelectorAll('[role="tabpanel"]:not([hidden]) .sleep-wakes__head[aria-expanded="false"]')) await user.click(head);
    expect(screen.getByRole('button', { name: `${M}Show the frame from 1:00 am AEST (got out of bed)` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Show the frame from 1:04 am AEST (got into bed)` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Got out of bed`, { selector: '.sleep-wakes__alert-label' })).toBeInTheDocument();
    expect(screen.getByText(`${M}Got into bed`, { selector: '.sleep-wakes__alert-label' })).toBeInTheDocument();
    expect(screen.getByText(`${M}1:00 am AEST · the frame the camera saved when it decided this`)).toBeInTheDocument();
    expect(findings()).toEqual([]);
  });

  test('the Room activity tab with no saved frames: the explanation has no frame sentence, and an empty tab says so', async () => {
    const { user } = await page({ night: { ...RICH, transition_frames: undefined, wakes: [], wake_count: 0 } });
    expect(screen.getByRole('tab', { name: `${M}Wake-ups · 0` })).toBeInTheDocument();
    expect(screen.getByText(`${M}No wake-ups counted (a stir under 5 minutes doesn’t count).`)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: new RegExp(`^${M}Room activity`) }));
    await user.click(screen.getByRole('button', { name: `${M}What is this?` }));
    expect(screen.getByText(`${M}Movement the camera saw away from the bed. Before a child settles and after they get up it’s them; in between, it could be them or someone else — the camera can’t tell who.`)).toBeInTheDocument();
    expect(findings()).toEqual([]);
  });

  test('a night with no room activity says so', async () => {
    const { user } = await page({ night: { ...BASE, wake_count: 0 } });
    await user.click(screen.getByRole('tab', { name: new RegExp(`^${M}Room activity`) }));
    expect(screen.getByText(`${M}No room activity recorded.`)).toBeInTheDocument();
  });

  test('the two viewers open with our titles, in the language', async () => {
    const { user, container } = await page({ night: RICH });
    for (const head of container.querySelectorAll('.sleep-wakes__head[aria-expanded="false"]')) await user.click(head);
    await user.click(screen.getAllByRole('button', { name: `${M}Play the clip recorded at the start of this wake` })[0]);
    expect(await screen.findByText(`${M}Wake-up · 8:00 pm AEST`)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('tab', { name: new RegExp(`^${M}Room activity`) }));
    for (const head of container.querySelectorAll('[role="tabpanel"]:not([hidden]) .sleep-wakes__head[aria-expanded="false"]')) await user.click(head);
    await user.click(screen.getByRole('button', { name: `${M}Show the frame from 1:00 am AEST (got out of bed)` }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(`${M}Bed transition · 1:00 am AEST`)).toBeInTheDocument();
    expect(within(dialog).getByText(`${M}Got out of bed · the frame the camera saved when it decided this`)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: `${M}Show the frame from 1:04 am AEST (got into bed)` }));
    expect(within(await screen.findByRole('dialog')).getByText(`${M}Got into bed · the frame the camera saved when it decided this`)).toBeInTheDocument();
  });

  test('a night still in progress: "so far", the ongoing and awake-since ranges, and the bar that ends at "Now"', async () => {
    const live = { ...RICH, in_progress: true, as_of: at(15), wake_at: at(14) };
    const first = await page({ night: live });
    expect(document.querySelector('.sleep-live-badge')).toHaveTextContent(`${M}so far`);
    expect(screen.getByText(`${M}Asleep`, { selector: '.sleep-stat__label' })).toBeInTheDocument();
    expect(document.querySelector('.sleep-detail__summary')).toHaveTextContent(`${M}7:30 pm AEST – awake since 12:00 am AEST`);
    expect(document.querySelector('.sleep-tl__ends')).toHaveTextContent(`${M}Now, 1:00 am AEST`);
    expect(findings()).toEqual([]);
    first.unmount();
    await page({ night: { ...live, wake_at: null, in_bed_at: null } });
    expect(document.querySelector('.sleep-detail__summary')).toHaveTextContent(`${M}7:30 pm AEST, ongoing`);
    expect(findings()).toEqual([]);
  });

  test('a finished night with no wake time: "from ..., still asleep at ..."; and a plain range holds no words', async () => {
    const first = await page({ night: { ...BASE, wake_count: 0, wake_at: null } });
    expect(document.querySelector('.sleep-detail__summary')).toHaveTextContent(`${M}from 7:30 pm AEST · still asleep at 7:00 am AEST`);
    first.unmount();
    await page({ night: { ...BASE, wake_count: 0 } });
    expect(document.querySelector('.sleep-detail__summary')).toHaveTextContent('7:30 pm AEST – 6:15 am AEST');
    expect(findings()).toEqual([]);
  });

  test('the statuses: off, no data, no clear sleep, and an empty night (found by the detector, and flagged by a parent)', async () => {
    const cases = [
      [{ status: 'off' }, `${M}Sleep tracking is off for this child. Turn it on in their settings to record and see nightly sleep.`],
      [{ status: 'no_data' }, `${M}No sleep data for this night — either it predates tracking, or the cameras weren’t running motion/sound detection with enough coverage.`],
      [{ status: 'no_sleep' }, `${M}No clear sleep detected in this night’s window.`],
      [{ status: 'empty', coverage_minutes: 690 }, `${M}No one in the bed for this night. The cameras watched the whole window (690 minutes covered) and saw no one sleeping here, so there’s no sleep to report.`],
      [{ status: 'empty', coverage_minutes: 1 }, `${M}No one in the bed for this night. The cameras watched the whole window (1 minute covered) and saw no one sleeping here, so there’s no sleep to report.`],
      [{ status: 'empty', nobody_in_bed: true, corrected: true }, `${M}You said no one was in the bed for this night.`],
    ];
    for (const [patch, sentence] of cases) {
      const rendered = await page({ night: { ...BASE, ...patch } });
      expect(screen.getByText(sentence), sentence).toBeInTheDocument();
      expect(findings(), sentence).toEqual([]);
      rendered.unmount();
    }
  });

  test('loading: "Loading night…"', async () => {
    mockSleep({ night: () => new Promise(() => {}) });
    renderAs(FR_ADMIN, pageUi(), { kids: [KID], route });
    await ready();
    expect(await screen.findByText(`${M}Loading night…`)).toBeInTheDocument();
    expect(findings()).toEqual([]);
  });

  test('the line about which settings a night was worked out with, and the "⋯" menu item that switches', async () => {
    const lines = [
      [view('stored'), `${M}Worked out with the settings this night was saved with (Bed cam, 19:30–07:00, Australia/Melbourne), using today’s detection rules.`, 'Show with today’s settings'],
      [view('stored', { algo_differs: true }), `${M}Worked out with the settings this night was saved with (Bed cam, 19:30–07:00, Australia/Melbourne), using today’s detection rules. It was first worked out under earlier detection rules, so the numbers can differ from the child’s card.`, 'Show with today’s settings'],
      [view('current'), `${M}Showing today’s settings (Door cam, 19:30–07:00, UTC). The saved summary for this night keeps the settings it was saved with.`, 'Show with the settings this night was saved with'],
    ];
    for (const [scoring_view, sentence, item] of lines) {
      const { user, unmount } = await page({ night: { ...BASE, scoring_view } });
      // The settings text is the page's words around data: the camera, window and timezone (lib/nightView.js, still English: phase 2d-2).
      expect(screen.getByText(sentence)).toBeInTheDocument();
      expect(screen.getByText(`${M}Switch views in the ⋯ menu at the top.`)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: `${M}More options for this night` }));
      expect(screen.getByRole('menu', { name: `${M}This night` })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: `${M}${item}` })).toBeInTheDocument();
      expect(findings(['Bed cam, 19:30–07:00, Australia/Melbourne'])).toEqual([]);
      unmount();
    }
    // The saved camera is gone: its sentence, with no settings in it.
    await page({ night: { ...BASE, status: 'no_data', scoring: { problem: 'camera_deleted' }, scoring_view: view('stored') } });
    expect(screen.getByText(`${M}The camera this night was measured from no longer exists, so it can’t be worked out with those settings.`)).toBeInTheDocument();
  });

  test('the receipt after a save: on an ok night (inside the night card) and on another status (above it), every wording', async () => {
    const cases = [
      [{ true_in_bed_at: at(9, 15), true_onset_at: at(9, 30), true_wake_at: at(20, 15) }, `${M}You said ${M}in bed 7:15 pm AEST, ${M}asleep 7:30 pm AEST, ${M}up at 6:15 am AEST. Tap to change it.`],
      [{ true_wake_at: at(20, 15) }, `${M}You said ${M}up at 6:15 am AEST. Tap to change it.`],
      [{ true_onset_at: at(9, 30) }, `${M}You said ${M}asleep 7:30 pm AEST. Tap to change it.`],
      [{ nobody_in_bed: 1 }, `${M}You said no one was in the bed. Tap to change it.`],
    ];
    for (const status of ['ok', 'empty']) {
      for (const [review, sentence] of cases) {
        const rendered = await page({ night: { ...BASE, status }, review: { review }, url: `${route}?saved=1` });
        const title = await screen.findByText(`${M}Thanks — that’s recorded`);
        expect(title.closest('button')).toHaveTextContent(sentence);
        rendered.unmount();
      }
    }
  });

  test('the temperature insight card, in every state it can be in', async () => {
    const cases = [
      [{ status: 'insufficient', nights_analyzed: 2, min_nights: 5 },
        [`${M}Collecting nights — after about 5 tracked nights this will compare Child B’s wake-ups on warmer vs cooler nights. 2 so far.`]],
      [{ ...INSIGHTS, verdict: 'not_enough_nights', warmer: null },
        [`${M}Not enough nights yet to compare Child B’s wake-ups on warmer vs cooler nights. It needs 3 of each: so far 1 cooler and 0 warmer.`]],
      [{ ...INSIGHTS, verdict: 'unstable', direction: 'fewer' },
        [`${M}There is a hint that warmer nights go with fewer wake-ups for Child B, but it does not hold up if a single night is left out, so it is not reported as a pattern yet.`,
          `${M}Based on 8 tracked nights (1 cooler, 4 warmer).`]],
      [{ ...INSIGHTS, verdict: 'unstable', direction: 'more' },
        [`${M}There is a hint that warmer nights go with more wake-ups for Child B, but it does not hold up if a single night is left out, so it is not reported as a pattern yet.`]],
      [{ ...INSIGHTS, verdict: 'warm_more_wakes', overall: { avg_humidity: 48 } },
        [`${M}Warmer nights tend to mean more wake-ups for Child B.`, `${M}Cooler nights`, `${M}Warmer nights`, `${M}1.5 wake-ups avg`, `${M}10h 0m asleep · 1 night`, `${M}10h 0m asleep · 4 nights`,
          `${M}Based on 8 tracked nights (1 cooler, 4 warmer). 48% avg humidity.`, `${M}A pattern, not a cause — lots of things affect sleep.`]],
      [{ ...INSIGHTS, verdict: 'warm_fewer_wakes' }, [`${M}Warmer nights actually saw fewer wake-ups for Child B.`]],
      [{ ...INSIGHTS, verdict: 'flat' }, [`${M}Room temperature barely changed across these nights, so there’s no clear link to report yet.`]],
      [{ ...INSIGHTS, verdict: 'none' }, [`${M}No clear link between room temperature and Child B’s wake-ups over these 8 nights.`]],
    ];
    for (const [insights, sentences] of cases) {
      const rendered = await page({ night: BASE, insights });
      const card = document.querySelector('.sleep-insight');
      expect(within(card).getByText(`${M}Sleep & room temperature`, { exact: false })).toBeInTheDocument();
      // textContent, not getByText: the headline "Warmer nights tend ..." and the column heading "Warmer nights" both contain the heading.
      for (const sentence of sentences) expect(card.textContent, sentence).toContain(sentence);
      expect(findings(), JSON.stringify(insights.verdict ?? insights.status)).toEqual([]);
      rendered.unmount();
    }
    // A child with no name on file: "this child" is a phrase, inside the sentence.
    const nameless = await page({ night: BASE, insights: { ...INSIGHTS, verdict: 'warm_more_wakes' }, kids: [] });
    expect(document.querySelector('.sleep-insight__headline')).toHaveTextContent(`${M}Warmer nights tend to mean more wake-ups for ${M}this child.`);
    nameless.unmount();
  });

  test('the footer when the night has a score names the score, in a sentence of its own', async () => {
    await page({ night: { ...RICH, score: SCORE } });
    expect(document.querySelector('.sleep-detail__est')).toHaveTextContent(`${M}Estimated from movement & sound over the night window, the sleep score included — a sleep-pattern guide, not a medical measurement.`);
  });

  test('the child page falls back to a word for a child it does not know yet: "Child"', async () => {
    await page({ night: BASE, kids: [] });
    // The back label is the BackLink's; its "Back to" is English until 2g, the fallback word is ours.
    expect(screen.getByRole('button', { name: `Back to ${M}Child` })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2d-1: ★ the review receipt', () => {
  const fmt = (s) => `T:${s}`;
  const receipt = (props) => renderAs(FR_ADMIN, allWords(<ReviewReceipt fmtTime={fmt} onOpen={() => {}} {...props} />));

  test('every wording, on its own and embedded, with the inner phrases of the sentence it builds', async () => {
    const all = receipt({ inBedAt: 'a', onsetAt: 'b', wakeAt: 'c' });
    await ready();
    expect(screen.getByText(`${M}Thanks — that’s recorded`)).toBeInTheDocument();
    // ★ COMPOSED: the walker only checks the outer prefix, so each inner clause is asserted as its own phrase.
    expect(document.querySelector('.camera-tile__sub')).toHaveTextContent(`${M}You said ${M}in bed T:a, ${M}asleep T:b, ${M}up at T:c. Tap to change it.`);
    all.unmount();
    receipt({ nobodyInBed: true, embedded: true });
    await ready();
    expect(document.querySelector('.night__review--done')).not.toBeNull();
    expect(document.querySelector('.camera-tile__sub')).toHaveTextContent(`${M}You said no one was in the bed. Tap to change it.`);
  });

  test('an answer with no times and no flag reads "Your answer is saved."', async () => {
    receipt({});
    await ready();
    expect(document.querySelector('.camera-tile__sub')).toHaveTextContent(`${M}Your answer is saved. Tap to change it.`);
    // The arrow at the right edge is a glyph (aria-hidden), not a word.
    expect(unmarked(document.body, ['›'])).toEqual([]);
  });

  test('without a provider it reads English (the child page\'s existing tests render it alone)', () => {
    render(<ReviewReceipt fmtTime={fmt} onOpen={() => {}} wakeAt="c" />);
    expect(screen.getByText('You said up at T:c. Tap to change it.')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2d-1: ★ composed phrases have their inner phrases translated', () => {
  test('a pending clip: "{label} · recording…" holds the alert label, and both come from the words', async () => {
    const { user, container } = await page({ night: RICH });
    for (const head of container.querySelectorAll('.sleep-wakes__head[aria-expanded="false"]')) await user.click(head);
    // Outer prefix, then the inner label's own prefix: the label is "§ Sound", so the whole is "§ § Sound · recording…".
    expect(screen.getByText(`${M}${M}Sound · recording…`, { exact: false })).toBeInTheDocument();
  });

  test('the child\'s name in the insight sentences is data, and "this child" inside one is a phrase', async () => {
    await page({ night: BASE, insights: { ...INSIGHTS, verdict: 'warm_more_wakes' }, kids: [] });
    const headline = document.querySelector('.sleep-insight__headline').textContent;
    expect(headline).toBe(`${M}Warmer nights tend to mean more wake-ups for ${M}this child.`);
  });

  test('a column of the comparison: its heading, its average, and its "<duration> asleep · <n> nights" are three phrases', async () => {
    await page({ night: BASE, insights: { ...INSIGHTS, verdict: 'warm_more_wakes' } });
    const columns = document.querySelectorAll('.sleep-insight__col');
    expect(columns).toHaveLength(2);
    expect(columns[0].querySelector('.sleep-insight__col-h')).toHaveTextContent(`${M}Cooler nights`);
    expect(columns[1].querySelector('.sleep-insight__col-h')).toHaveTextContent(`${M}Warmer nights`);
    expect(columns[1].querySelector('.sleep-insight__col-h--warm')).not.toBeNull();
    expect(columns[0].querySelector('.sleep-insight__col-h--warm')).toBeNull();
    expect(columns[0].querySelector('.sleep-insight__metric')).toHaveTextContent(`${M}1.5 wake-ups avg`);
    expect(columns[0].querySelector('.sleep-insight__sub')).toHaveTextContent(`${M}10h 0m asleep · 1 night`);
    expect(columns[1].querySelector('.sleep-insight__sub')).toHaveTextContent(`${M}10h 0m asleep · 4 nights`);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2d-1: reads in French (the stub), the way a person would', () => {
  test('words, a count in French\'s own plural form, a bold name where the translator put it, and data inside a sentence', async () => {
    const { user, container } = await page({ night: RICH, insights: { ...INSIGHTS, verdict: 'warm_more_wakes' }, wrap: wrapped });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sommeil');
    expect(container.querySelector('.sleep-title__text')).toHaveTextContent('Nuit du Sun, 30 Aug');
    // The bold name comes FIRST in this sentence, and is still the bold part.
    const source = container.querySelector('.sleep-detail__source strong');
    expect(source).toHaveTextContent('Bed cam');
    expect(source.parentElement).toHaveTextContent('Bed cam a servi à la mesure');
    expect(screen.getByText('Réveils', { selector: '.sleep-stat__label' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Réveils · 2' })).toBeInTheDocument();
    // The phrases the stub does not have stay English (the fallback), in the same sentence of the page.
    expect(screen.getByText('Longest stretch')).toBeInTheDocument();
    expect(container.querySelector('.sleep-detail__est')).toHaveTextContent('Estimated from movement & sound over the night window');
    // Plural: three alerts are "alertes" (the one-alert row is in the next test).
    for (const head of container.querySelectorAll('.sleep-wakes__head[aria-expanded="false"]')) await user.click(head);
    expect(screen.getAllByText('3 alertes')).toHaveLength(2);
    expect(screen.getByText('Son · enregistrement…', { exact: false })).toBeInTheDocument();
    // The insight column: 4 warmer nights and 1 cooler night, each in the French form (and 0 would be "one" too).
    expect(container.querySelectorAll('.sleep-insight__sub')[0]).toHaveTextContent('10h 0m de sommeil · 1 nuit');
    expect(container.querySelectorAll('.sleep-insight__sub')[1]).toHaveTextContent('10h 0m de sommeil · 4 nuits');
    // Hover words.
    rect();
    fireEvent.mouseMove(container.querySelector('.sleep-tl__barwrap'), { clientX: 100 });
    expect(container.querySelector('.sleep-tl__tip-status')).toHaveTextContent('endormi');
  });

  test('0 is "one" in French: an empty night that covered 0 minutes reads "0 minute couverte"', async () => {
    await page({ night: { ...BASE, status: 'empty', coverage_minutes: 0 }, wrap: wrapped });
    expect(screen.getByText('Personne dans le lit. (0 minute couverte)')).toBeInTheDocument();
  });

  test('exactly one alert in a wake reads "1 alerte"', async () => {
    await page({ night: { ...BASE, wake_count: 1, wakes: [RICH.wakes[0]], alerts: [RICH.alerts[0]] }, wrap: wrapped });
    expect(screen.getByText('1 alerte')).toBeInTheDocument();
  });

  test('the settings line takes the settings as data inside the translator\'s sentence', async () => {
    await page({ night: { ...BASE, scoring_view: view('current') }, wrap: wrapped });
    expect(document.querySelector('.sleep-settings-view__text')).toHaveTextContent('Réglages actuels (Door cam, 19:30–07:00, UTC).');
  });

  test('the receipt: the sentence that holds the clauses, and the clause the language has', async () => {
    renderAs(FR_ADMIN, wrapped(<ReviewReceipt fmtTime={(s) => `T:${s}`} onOpen={() => {}} inBedAt="a" wakeAt="c" />));
    await ready();
    // "in bed" stays English (the stub has no phrase for it); "up at" is French; the sentence is French.
    expect(document.querySelector('.camera-tile__sub')).toHaveTextContent('Vous avez dit : in bed T:a, levé à T:c. Touchez pour changer.');
  });

  test('"this child" is French when the stub has it, inside a sentence of English words', async () => {
    await page({ night: BASE, insights: { ...INSIGHTS, verdict: 'warm_more_wakes' }, kids: [], wrap: wrapped });
    expect(document.querySelector('.sleep-insight__headline')).toHaveTextContent('Les nuits chaudes ont plus de réveils pour cet enfant.');
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2d-1: a phrase the language does not have', () => {
  test('shows English, never the key or a blank', async () => {
    await page({ night: RICH, wrap: wrapped });
    // Only a handful of keys are in FRENCH: the rest of the page reads English.
    expect(screen.getByText('Timeline')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Room activity · 3' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/sleepDetail\.|reviewReceipt\./);
    expect(screen.queryByLabelText('sleepDetail.pickNight')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2d-1: re-translates when the language arrives', () => {
  // The page keeps no sentence in state. The one thing that is state AND words is the timeline bubble's sleep state: it was the word
  // for it ("asleep") until this phase, so a bubble open when the language file landed stayed English. The stub file waits on `gate`.
  function gated(words = markedWords) {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    return { release, files: { '../locales/fr.json': async () => { await gate; return { default: words }; } } };
  }
  const settle = (g) => act(async () => { g.release(); await new Promise((r) => setTimeout(r, 20)); });

  test('★ the hover bubble opened in English becomes French when the words arrive (the message is set BEFORE the gate opens)', async () => {
    const g = gated();
    mockSleep({ night: RICH });
    const { container } = renderAs(FR_ADMIN, pageUi(wrapped, { files: g.files }), { kids: [KID], route });
    await flush();
    expect(screen.getByText('Timeline')).toBeInTheDocument(); // English: the words have not arrived
    rect();
    fireEvent.mouseMove(container.querySelector('.sleep-tl__barwrap'), { clientX: 100 });
    expect(container.querySelector('.sleep-tl__tip-status')).toHaveTextContent(/^asleep$/);
    await settle(g);
    await ready();
    await waitFor(() => expect(container.querySelector('.sleep-tl__tip-status')).toHaveTextContent(`${M}asleep`));
    // And the rest of the page followed.
    expect(screen.getByText(`${M}Timeline`)).toBeInTheDocument();
  });

  test('★ a settings line, an insight sentence and the empty-night count (all derived at render) follow the language too', async () => {
    const g = gated();
    mockSleep({ night: { ...BASE, status: 'empty', coverage_minutes: 5, scoring_view: view('current') }, insights: { ...INSIGHTS, verdict: 'warm_fewer_wakes' } });
    renderAs(FR_ADMIN, pageUi(wrapped, { files: g.files }), { kids: [KID], route });
    await flush();
    expect(screen.getByText('Warmer nights actually saw fewer wake-ups for Child B.')).toBeInTheDocument();
    await settle(g);
    await ready();
    expect(await screen.findByText(`${M}Warmer nights actually saw fewer wake-ups for Child B.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}No one in the bed for this night. The cameras watched the whole window (5 minutes covered) and saw no one sleeping here, so there’s no sleep to report.`)).toBeInTheDocument();
    expect(document.querySelector('.sleep-settings-view__text')).toHaveTextContent(`${M}Showing today’s settings`);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2d-1: a missing value is shown as nothing, never as a literal placeholder', () => {
  const noBraces = () => expect(document.body.textContent).not.toMatch(/\{[A-Za-z]+\}/);

  test('★ an empty night whose coverage is missing: "( minutes covered)", not "({count} minutes covered)"', async () => {
    await page({ night: { ...BASE, status: 'empty', coverage_minutes: null }, wrap: allWords });
    // A missing count reads as 0, which French's rules call "one": either way the text has no braces and the count is simply absent.
    expect(document.body.textContent).toMatch(/\(\s?minutes? covered\) and saw no one sleeping here/);
    noBraces();
  });

  test('★ a count of exactly one reads in the singular in all four insight phrases, and a missing count leaves no braces', async () => {
    // Found by the agy review: the four singular ("one") forms were only ever rendered through a loose regex or not at all, so the
    // plural could have been typed back in, and two `?? ''` guards on the night count had no test that reaches them.
    const one = [
      [{ status: 'insufficient', nights_analyzed: 1, min_nights: 1 },
        `${M}Collecting nights — after about 1 tracked night this will compare Child B’s wake-ups on warmer vs cooler nights. 1 so far.`],
      [{ ...INSIGHTS, verdict: 'warm_more_wakes', nights_analyzed: 1 }, `${M}Based on 1 tracked night (1 cooler, 4 warmer).`],
      [{ ...INSIGHTS, verdict: 'warm_more_wakes', nights_analyzed: 1, overall: { avg_humidity: 48 } },
        `${M}Based on 1 tracked night (1 cooler, 4 warmer). 48% avg humidity.`],
      [{ ...INSIGHTS, verdict: 'none', nights_analyzed: 1 }, `${M}No clear link between room temperature and Child B’s wake-ups over this 1 night.`],
    ];
    for (const [insights, sentence] of one) {
      const rendered = await page({ night: BASE, insights });
      expect(document.querySelector('.sleep-insight').textContent, sentence).toContain(sentence);
      rendered.unmount();
    }
    // The footers of the "hint" and the humidity line with NO night count at all: nothing like `{count}` may show.
    for (const insights of [
      { ...INSIGHTS, verdict: 'unstable', direction: 'fewer', nights_analyzed: undefined },
      { ...INSIGHTS, verdict: 'warm_more_wakes', nights_analyzed: undefined, overall: { avg_humidity: 48 } },
    ]) {
      const rendered = await page({ night: BASE, insights, wrap: allWords });
      noBraces();
      rendered.unmount();
    }
  });

  test('★ the insight card with figures the server left out', async () => {
    const first = await page({ night: BASE, insights: { status: 'insufficient', nights_analyzed: 3 }, wrap: allWords });
    expect(document.querySelector('.sleep-insight__body')).toHaveTextContent(/after about tracked nights? this will compare Child B’s wake-ups on warmer vs cooler nights\. 3 so far\./);
    noBraces();
    first.unmount();
    const second = await page({ night: BASE, insights: { ...INSIGHTS, verdict: 'not_enough_nights', min_group_nights: undefined }, wrap: allWords });
    expect(document.querySelector('.sleep-insight__body')).toHaveTextContent('It needs of each');
    noBraces();
    second.unmount();
    await page({ night: BASE, insights: { ...INSIGHTS, nights_analyzed: undefined, verdict: 'none', warmer: { ...group(2), avg_wakes: null, nights: null }, cooler: { ...group(2), avg_wakes: undefined } }, wrap: allWords });
    noBraces();
    expect(document.querySelector('.sleep-insight__metric')).toHaveTextContent(`${M}wake-ups avg`); // (the empty average leaves a double space, which toHaveTextContent collapses)
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2d-1: the helpers the page relies on', () => {
  const french = createTranslator({ 'sleepDetail.state.asleep': 'endormi', 'sleepDetail.alert.sound': 'Son', 'sleepDetail.alert.generic': 'Alerte' }, { language: 'fr' });

  test('labelFor and alertLabel answer English without a translator (the tests that call them bare, and any other caller)', () => {
    expect(['asleep', 'stir', 'wake', 'gap', undefined].map((s) => labelFor(s))).toEqual(['asleep', 'stirring', 'awake', 'no data', 'before/after sleep']);
    expect(['sound', 'motion', 'door', null].map((type) => alertLabel(type))).toEqual(['Sound', 'Motion', 'door', 'Alert']);
  });

  test('with a translator they use its words, and a type the page has no word for is shown as it came', () => {
    expect(labelFor('asleep', french)).toBe('endormi');
    expect(labelFor('stir', french)).toBe('stirring'); // the language has no phrase: English
    expect(alertLabel('sound', french)).toBe('Son');
    expect(alertLabel('door', french)).toBe('door');
    expect(alertLabel(null, french)).toBe('Alerte');
  });

  test('every key the helpers use is in the English words, with the text the screen used to show', () => {
    const english = createTranslator(ENGLISH);
    expect(english('sleepDetail.state.beforeAfterSleep')).toBe('before/after sleep');
    expect(english('sleepDetail.alert.generic')).toBe('Alert');
  });

  test('a Room activity row rendered alone (the export the existing tests use) reads English without a provider', () => {
    render(<VisitItem visit={{ type: 'child_out', start_at: at(15), end_at: at(15, 5), minutes: 5 }} frames={[]} fmtTime={(s) => s} onShowFrame={() => {}} />);
    expect(screen.getByText('Out', { selector: '.sleep-visit-tag' })).toBeInTheDocument();
    expect(document.querySelector('.sleep-visit-tag__more')).toHaveTextContent('of bed');
    expect(document.querySelector('.sleep-visit-tag').textContent).toBe('Out of bed');
  });
});
