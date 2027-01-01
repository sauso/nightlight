// The rest of the sleep screens behind t() (issue #1282, translations phase 2d-2): the child page's sleep card (SleepSummaryCard), the
// sleep page's score card and its "Why this score?" sheet, the seven-night strip, the weekly-report link, the review button, the
// morning review page (NightReview), the weekly and monthly report page (SleepReport and its two charts), Recompute and its dialog,
// "Update past nights", the "Protected" badge, and the words behind the score (lib/sleepScoreText.js), the saved-settings line
// (lib/nightView.js) and the sound label (lib/audioLabel.js), which the Children card and the alert rows now read through t().
//
// THE ONE INVARIANT: an English install sees exactly what it saw before. That is NOT proved here: it is proved by the existing tests for
// these screens (sleepScore, sleepReport, sleepReportDownload, RecomputeNight, UpdatePastNights, wakeRange, nightReviewTimezoneGate,
// MorningReview, nightStates, sleepDetail, childCards, ...) running UNMODIFIED, by i18nKeys.test.js, and by the byte-comparison of every
// moved phrase against the source it replaced (in the PR). This file proves the OTHER half: that a language other than English really
// reaches these screens, through the real provider, signed in.
//
// THE CLAIMS, each with the test that fails without it:
//   - nothing these screens own stays hard-coded: every visible text, aria-label, title, placeholder and alt in every state reads from the
//     words (a stub language marks every phrase; a string typed into JSX shows up unmarked)               "★ every phrase ..."
//   - EVERY phrase of these screens was actually reached by those tests, both halves of every two-way phrase and both forms of every plural
//     (a state the tests never render proves nothing about it)                                              "★ every phrase was reached"
//   - a phrase built from other phrases has its inner phrases translated too (the walker only sees the outer prefix)
//                                                                                                           "★ composed phrases"
//   - a real stub French reaches the screens as a person would read it: a count in French's own plural form (0 is "one"), the child's name
//     where the translator put it, a placeholder holding data, bold where the translator put it           "reads in French ..."
//   - a message the screen KEEPS in state is a key (or the server's text), so a language that arrives while it is on screen reaches it
//                                                                                                           "re-translates when the language arrives"
//   - a missing value reads as nothing, never as a literal {placeholder}, and a count of exactly one is the singular
//                                                                                                           "a missing value ..."
//   - the Children card and the alert rows, which this PR gives a translator, read French                    "the Children card ...", "the alert rows ..."
//   - a key the language lacks shows English, never the key or a blank                                       "a phrase the language does not have"
//   - the helpers answer English without a translator (the PDF report calls some of them with the language it is made in) and the language's words with one
//
// STUBBED, and why: only English is registered in production, so French exists here as a stub registry and stub word files passed to the
// provider (as in i18nLive.test.jsx). THE NIGHT SUMMARY'S SENTENCES (lib/nightSummaryPhrases.js: the headline and the blurb) follow the
// language since phase 6, but they are not looked at by the walker: their keys (`summary.*`) are lists of variants, which the stub
// words below do not mark. They are tested in the last describe of this file with the REAL French draft, and in nightSummaryWords.test.jsx.
// LEFT ENGLISH ON PURPOSE and not looked at by the walker (docs/translating.md): the timelapse card, the load-failed notice, the back
// link, the shared Modal's own chrome and the two clip viewers, the server's own text, and every date, time, number, duration and unit
// (phase 3). NOT TESTED: a real browser or device, the drawing of the charts (jsdom has no layout), the French draft itself (no fr.json
// ships), and right-to-left layout.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState } from 'react';
import { screen, waitFor, act, within } from '@testing-library/react';
import { Routes, Route, MemoryRouter } from 'react-router-dom';
import { renderAs, ADMIN } from './helpers/render.jsx';
import { MARKED, markedWordsFor, unmarked, unmarkedAttributes } from './helpers/i18nWalk.jsx';
import SleepSummaryCard from '../src/components/SleepSummaryCard.jsx';
import SleepScoreCard from '../src/components/SleepScoreCard.jsx';
import SleepNightStrip from '../src/components/SleepNightStrip.jsx';
import ReportLink from '../src/components/ReportLink.jsx';
import ReviewNightButton from '../src/components/ReviewNightButton.jsx';
import UpdatePastNights from '../src/components/UpdatePastNights.jsx';
import RecomputeNight from '../src/components/RecomputeNight.jsx';
import { ProtectedBadge } from '../src/components/ClipProtection.jsx';
import ChildListCard from '../src/components/ChildListCard.jsx';
import AlertList from '../src/components/AlertList.jsx';
import RecentAlerts from '../src/components/RecentAlerts.jsx';
import NightReview from '../src/pages/NightReview.jsx';
import SleepReport from '../src/pages/SleepReport.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { createTranslator, ENGLISH } from '../src/lib/i18n.js';
import REAL_FRENCH from '../src/locales/fr.json';
import { api } from '../src/lib/api.js';
import {
  bandWord, scoreLabel, scoreQualifier, componentName, componentDetail, droppedTerms, lowConfidenceText, cappedText, unavailableText,
  noScoreText, pendingNightText,
} from '../src/lib/sleepScoreText.js';
import { describeSettings, settingsParts } from '../src/lib/nightView.js';
import { audioLabelText } from '../src/lib/audioLabel.js';
import { weekReport, monthReport, incompleteWeek, sparseWeek, weekWithoutScore } from './helpers/reportFixtures.js';
import { reportPdfBytes } from '../src/lib/reportPdf.js';
import { saveBlobDownload } from '../src/lib/saveBlobDownload.js';

// DATES STAY ENGLISH IN THIS FILE, ON PURPOSE (translations phase 3a). This file proves the WORDS come from the word files, using a
// stub language that is registered as 'fr'; since phase 3a a real 'fr' also prints French weekday and month names, which would turn every
// expected "7:30 pm" into a different string and say nothing about the words. Dates follow the language in i18nDates.test.jsx and
// displayLocale.test.js, so here the display is pinned to the English one, exactly what these screens printed before phase 3.
vi.mock('../src/lib/displayLocale.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, displayLocale: () => real.ENGLISH_DISPLAY };
});

// The PDF is made and saved by modules this file does not test (reportPdfLanguage.test.jsx and saveBlobDownload.test.js do); both are spies here, as in sleepReportDownload.test.jsx,
// so the button's own words (busy label, failure and note lines) can be driven without making a file.
vi.mock('../src/lib/reportPdf.js', () => ({ reportPdfBytes: vi.fn() }));
vi.mock('../src/lib/saveBlobDownload.js', async (importOriginal) => ({ ...(await importOriginal()), saveBlobDownload: vi.fn() }));

const REGISTRY = [
  { code: 'en', name: 'English', status: 'complete', dir: 'ltr', pdf: true, maintainer: 'project' },
  { code: 'fr', name: 'Français', status: 'partial', dir: 'ltr', pdf: true, maintainer: 'test' },
];
const FR_ADMIN = { ...ADMIN, language: 'fr' };
const M = MARKED;

// A stub French that translates SOME of the keys these screens use, deliberately missing most of them (to prove the fallback to
// English). Plurals follow French: 0 and 1 are "one". The sentences put the values where French would.
const FRENCH = {
  'nightReview.title': 'Votre nuit',
  'nightReview.whenDidName': 'À quelle heure {name} s’est-il levé ?',
  'nightReview.upAt': 'Levé à {time} ?',
  'nightReview.stepEarlier': { one: '{count} minute plus tôt', many: '{count} minutes plus tôt', other: '{count} minutes plus tôt' },
  'nightReview.error.save': 'Enregistrement impossible.',
  'nightReview.error.load': 'Chargement impossible.',
  'sleepSummary.leadLastNight': 'Dernière nuit {duration} de sommeil',
  'sleepSummary.label.view': '{lead}. Voir le détail du sommeil',
  'sleepSummary.label.add': '{label}. {part}',
  'sleepSummary.label.score': 'Score de sommeil {score}',
  'sleepSummary.lastNight': 'Dernière nuit',
  'sleepSummary.asleep': 'de sommeil',
  'sleepSummary.nobodyLastNight': 'Personne dans le lit.',
  'sleepSummary.vitals.hr': 'Fréquence cardiaque moyenne {hr} (estimation du capteur)',
  'sleepSummary.vitals.hrAvg': '{value} bpm en moyenne',
  'sleepScore.band.great': 'Excellent',
  'sleepScore.band.good': 'Bon',
  'sleepScore.band.fair': 'Moyen',
  'sleepScore.spoken.band': '{score}, {band}',
  'sleepScore.earlyEstimate': 'estimation précoce',
  'sleepScore.component.duration': 'Durée',
  'sleepScore.unavailable.noInBed': 'Aucune mise au lit détectée.',
  'sleepScore.capped.duration': 'Plafonné par la durée.',
  'sleepScoreCard.wakeUps': { one: '{count} réveil', many: '{count} réveils', other: '{count} réveils' },
  'sleepScoreCard.why': 'Pourquoi ce score ?',
  'sleepScoreCard.openLabel': 'Score de sommeil {score}. Pourquoi ce score ?',
  'sleepScoreCard.numbers.wakeUpsAwake': { one: '{count} réveil, {awake} éveillé', many: '{count} réveils, {awake} éveillé', other: '{count} réveils, {awake} éveillé' },
  'nightStrip.group': 'Nuits récentes',
  'nightStrip.name.score': '{lead}, {date}, score {score}',
  'reportLink.label': 'Rapports hebdomadaires et mensuels',
  'reviewNight.wasRight': 'Cette nuit est-elle juste ?',
  'reviewNight.changeTold': 'Modifier ce que vous nous avez dit sur cette nuit',
  'protected.badge': 'Protégé',
  'audioLabel.cry': 'Pleurs',
  'audioLabel.cough': 'Toux',
  'sleepReport.title': 'Rapport de sommeil',
  'sleepReport.length': 'Durée du rapport',
  'sleepReport.prev.week': 'Semaine précédente',
  'sleepReport.next.week': 'Semaine suivante',
  'sleepReport.download': 'Télécharger le PDF',
  'sleepReport.typical': 'Une nuit typique',
  'reportCharts.bars.week': 'Chaque nuit de cette semaine',
  'reportCharts.drift.descTypical': {
    one: '{count} nuit, typiquement à {time}.', many: '{count} nuits, typiquement à {time}.', other: '{count} nuits, typiquement à {time}.',
  },
  'recompute.menuItem': 'Recalculer cette nuit',
  'recompute.row.fellAsleep': 'Endormi',
  'recompute.compare': 'Enregistré avec : {wasCamera}, {wasWindow}, {wasTz}. Maintenant : {nowCamera}, {nowWindow}, {nowTz}.',
  'recompute.locked': 'Cette nuit est verrouillée. Pour la changer, utilisez {action}.',
  'recompute.error.removedNoRefresh': 'Votre correction a été retirée, mais la page n’a pas pu se rafraîchir ({reason}).',
  'updatePast.title': 'Mettre à jour les nuits passées',
  'updatePast.restored': { one: '{count} nuit rétablie.', many: '{count} nuits rétablies.', other: '{count} nuits rétablies.' },
  'updatePast.leftAsIs': { one: '{count} nuit a été laissée telle quelle.', many: '{count} nuits ont été laissées telles quelles.', other: '{count} nuits ont été laissées telles quelles.' },
  'updatePast.skipped': '{reason} : {number}',
  'updatePast.reason.hasReview': 'Quelqu’un a revu cette nuit',
};
const files = (words = FRENCH) => ({ '../locales/fr.json': async () => ({ default: words }) });

// Every key of the screens this PR moved. The shared walker marks each phrase of these areas (and only these).
const AREAS = /^(simulated|nightReview|sleepReport|recompute|sleepSummary|sleepScore|sleepScoreCard|updatePast|nightStrip|reportCharts|reportLink|reviewNight|protected|audioLabel|nightView)\./;
const markedWords = markedWordsFor(AREAS);

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); }, removeItem: (k) => { data.delete(k); } };
}
const wrapped = (ui, props = {}) => (
  <I18nProvider registry={REGISTRY} files={files()} storage={memoryStorage()} browser={['en']} {...props}>{ui}</I18nProvider>
);
const allWords = (ui, props = {}) => wrapped(ui, { files: files(markedWords), ...props });

// ---------------------------------------------------------------------------------------------- what was on screen, for the coverage test
// Every text and attribute the walker looked at, from every state of every test below: the last test checks that each phrase of these
// areas (each plural form) is in it. It is the proof that a state was RENDERED, not just that the code for it exists.
// A Set of every element's text (whitespace collapsed) and every attribute a person reads, so the final test checks one short string at a time.
const seen = new Set();
const squash = (text) => String(text).replace(/\s+/g, ' ').trim();
function record() {
  for (const el of document.body.querySelectorAll('*')) {
    if (el.textContent.length < 3000) seen.add(squash(el.textContent));
    for (const name of ['aria-label', 'title', 'placeholder', 'alt']) if (el.hasAttribute(name)) seen.add(squash(el.getAttribute(name)));
  }
}
// EVERY change of the page is recorded (once per batch of changes), so a state a test looks at and then unmounts, or one that is on screen
// for a moment (a "Saving…" label), is in the set. The test below reads the set, so it proves a state was RENDERED, not just coded.
let watcher = null;
beforeEach(() => {
  let queued = false;
  watcher = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; record(); });
  });
  watcher.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
});
afterEach(() => { record(); watcher?.disconnect(); });

// What may stay unmarked: a FORMATTED VALUE holds no word (a clock time, a duration, a number, a unit, the dash between two times: all
// phase 3, left exactly as they were), so a text made only of those is not a phrase. Names that came from data are listed by hand.
const VALUE = /\d+:\d\d\s?[ap]m|\d+h|\d+m|\d+s|\d+(?:\.\d+)?|bpm|\/min|°[CF]|\b[ap]m\b|(?<=\d)[ap]\b/gi;
const valueOnly = (text) => text.replace(VALUE, '').replace(/[\s–—·%,.:/→-]/g, '') === '';
// '−', 'm' and '+' are the stepper's unit labels ("−5m"): a unit, phase 3. The period titles ("2–8 Nov 2026") are formatted dates.
// The weekday initials on the night strip and the zone and window in the compare line are formatted values or data (phase 3).
const DATA = ['Child B', 'Child A', 'Bed cam', 'Door cam', '✕', '−', 'm', '+', '2–8 Nov 2026', 'October 2026', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun',
  '19:30–07:00', '20:00–07:00', 'Australia/Melbourne', 'UTC'];
// The shared Modal's own close button and the BackLink's "Back to ...": English until 2g (docs/translating.md), not this change's.
// ('slot' is the test's own stand-in for the sleep page's open menu.)
const CHROME = /^aria-label: (Close|slot|Back to .*)$/;
// Everything in `root` that is not a marked phrase, a formatted value or a name. `extra` is data the test knows is on screen.
// `options.splitSentences`: the exact text of a sentence with bold inside it, which reaches the page as several text nodes (see i18nWalk).
function leftovers(root = document.body, extra = [], options = {}) {
  const data = [...DATA, ...extra];
  record();
  // A sentence with bold in it ("Saved with: <strong>Bed cam</strong>, ...") reaches the page as several text nodes and only the first carries
  // the marker, so each element that holds a <strong> is listed whole (i18nWalk's splitSentences). The tests that have one ALSO assert its exact text.
  const bolded = [...root.querySelectorAll('*')].filter((el) => el.querySelector(':scope > strong')).map((el) => el.textContent.trim());
  const found = [...unmarked(root, data, { splitSentences: bolded, ...options }), ...unmarkedAttributes(root, data)];
  return [...new Set(found)].filter((text) => !valueOnly(text) && !CHROME.test(text));
}

// The words have arrived once something on screen carries the marker (a text, or an aria-label for the pieces that draw no text).
const ready = () => waitFor(() => expect(document.body.textContent.includes(M.trim()) || document.querySelector('[aria-label^="' + M.trim() + '"]') !== null).toBe(true));
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const KID = { id: 'kid-1', name: 'Child B' };
const deferred = () => {
  let resolve; let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
// A late language: the stub file waits on a gate. The tests below put their message on screen BEFORE they release it.
function gated(words = markedWords) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  return { release, files: { '../locales/fr.json': async () => { await gate; return { default: words }; } } };
}
const settle = (g) => act(async () => { g.release(); await new Promise((r) => setTimeout(r, 30)); });

beforeEach(() => {
  reportPdfBytes.mockReset();
  saveBlobDownload.mockReset();
});
afterEach(() => { vi.restoreAllMocks(); });

// ---------------------------------------------------------------------------------------------------------------- fixtures
const part = (key, score, extra = {}) => ({ key, score, weight: 20, available: true, reason: null, value: null, usual: null, ...extra });
const COMPONENTS = [
  part('duration', 90, { value: 600, usual: 615.5, basis: 'asleep_vs_usual' }),
  part('continuity', 77, { value: 0.8, usual: 0.9, terms: [part('efficiency', 80), part('longest_share', 70), part('wake_count', 75, { value: 3, usual: 2 })] }),
  part('settling', 80, { value: 30, usual: 20 }),
  part('restlessness', 100, { value: 1.5, usual: 2 }),
  part('consistency', 92, { terms: [part('onset', 100, { value: 450, usual: 460 }), part('wake', 83, { value: 1140, usual: 1110 })] }),
];
const SCORE = {
  score: 82, band: 'good', version: 2, provisional: false, low_confidence: false, low_confidence_reasons: [], capped_by: null, early_estimate: false,
  unwatched_minutes: 0, components: COMPONENTS,
};
const OK_NIGHT = {
  status: 'ok', night_date: '2026-09-01', onset_at: '2026-09-01 09:10:00', wake_at: '2026-09-01 20:47:00', asleep_minutes: 637, wake_count: 2, longest_stretch_minutes: 300,
};
const SUMMARY = {
  headline: { key: 'typical' },
  observations: [{ key: 'wake_ups', params: { count: 3 } }],
  seed: 'child-a|2026-03-10',
};

// ================================================================================================================ the child page's sleep card
describe('#1282 phase 2d-2: ★ every phrase of the child page\'s sleep card comes from the words', () => {
  // Renders the card with the live answer the page would get; waits for the words and the answer.
  async function card(night, scope = 'last', { props = {}, wrap = allWords } = {}) {
    vi.spyOn(api, 'get').mockResolvedValue(night === undefined ? undefined : { scope, night });
    const view = renderAs(FR_ADMIN, wrap(<SleepSummaryCard childId="kid-1" {...props} />), { kids: [KID] });
    await ready();
    await flush();
    return view;
  }
  const label = () => screen.getByRole('button').getAttribute('aria-label');

  test('loading: the card says so, in the words, and its name does not carry the ellipsis', async () => {
    vi.spyOn(api, 'get').mockReturnValue(new Promise(() => {}));
    renderAs(FR_ADMIN, allWords(<SleepSummaryCard childId="kid-1" />), { kids: [KID] });
    await ready();
    expect(screen.getByText(`${M}Loading sleep…`)).toBeInTheDocument();
    expect(label()).toBe(`${M}${M}Loading sleep. View sleep detail and history`);
    expect(leftovers()).toEqual([]);
  });

  test('tracking off: the head and the line, and the name that points at the settings', async () => {
    await card(null, 'off');
    expect(screen.getByText(`${M}Sleep tracking is off`, { selector: '.night__sleep-head' })).toBeInTheDocument();
    expect(screen.getByText(`${M}Turn it on in this child’s settings to see their nightly sleep.`)).toBeInTheDocument();
    expect(label()).toBe(`${M}${M}Sleep tracking is off. Turn on sleep tracking in settings`);
    expect(leftovers()).toEqual([]);
  });

  test('no data: last night (the long sentence and its opening in the name) and tonight (the head and the tracking line)', async () => {
    const first = await card({ status: 'no_data' });
    expect(screen.getByText(`${M}Once a camera with motion or sound detection runs overnight, last night’s sleep shows here.`)).toBeInTheDocument();
    expect(label()).toContain(`${M}Once a camera with motion or sound detection runs overnight`);
    expect(leftovers()).toEqual([]);
    first.unmount();
    const second = await card(null, 'tonight');
    expect(screen.getByText(`${M}Tonight`, { selector: '.night__sleep-head' })).toBeInTheDocument();
    expect(screen.getByText(`${M}Tracking tonight — sleep will show here once there’s enough overnight data.`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
    second.unmount();
  });

  test('no clear sleep: last night (the head carries the date) and tonight', async () => {
    const first = await card({ status: 'no_sleep', night_date: '2026-09-01' });
    expect(screen.getByText(/^§ Last night · /, { selector: '.night__sleep-head' })).toBeInTheDocument();
    expect(screen.getByText(`${M}No clear sleep detected overnight.`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
    first.unmount();
    await card({ status: 'no_sleep', night_date: '2026-09-01' }, 'tonight');
    expect(screen.getByText(`${M}Not asleep yet.`)).toBeInTheDocument();
    expect(label()).toContain(`${M}Tonight`);
    expect(leftovers()).toEqual([]);
  });

  test('an empty night: the cameras saw no one (last night and tonight), and a night a person flagged', async () => {
    const first = await card({ status: 'empty', night_date: '2026-09-01' });
    expect(screen.getByText(`${M}No one in the bed — nothing to report for this night.`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
    first.unmount();
    const second = await card({ status: 'empty', night_date: '2026-09-01' }, 'tonight');
    expect(screen.getByText(`${M}No one in the bed.`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
    second.unmount();
    await card({ status: 'empty', night_date: '2026-09-01', nobody_in_bed: true });
    expect(screen.getByText(`${M}You said no one was in the bed.`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });

  test('a scored night: the duration and its unit, the ring and its word, and a name built of whole phrases (with the headline)', async () => {
    const { container } = await card({ ...OK_NIGHT, score: SCORE, summary: SUMMARY });
    expect(screen.getByText(`${M}Last night`, { selector: '.night__sleep-head' })).toBeInTheDocument();
    expect(container.querySelector('.night__sleep-unit')).toHaveTextContent(`${M}asleep`);
    expect(container.querySelector('.score-ring__word')).toHaveTextContent(`${M}Good`);
    // ★ COMPOSED: the opening is a phrase around the lead (itself a phrase), the score part is a phrase around the spoken score (itself one).
    const name = label();
    expect(name).toContain(`${M}${M}Last night 10h 37m asleep. View sleep detail and history`);
    expect(name).toContain(`${M}Sleep score ${M}82, ${M}Good`);
    // The night-summary headline stays English by decision; everything around it is the words.
    const headline = container.querySelector('.night__headline').textContent;
    expect(headline.length).toBeGreaterThan(0);
    expect(leftovers(document.body, [headline])).toEqual([]);
  });

  test('every band word beside the ring, the early estimate and the lowest band (no word)', async () => {
    const words = {};
    for (const [name, over] of [['great', { score: 91, band: 'great' }], ['fair', { score: 60, band: 'fair' }], ['low', { score: 48, band: null }], ['early', { score: 64, band: 'good', early_estimate: true }]]) {
      vi.restoreAllMocks();
      const view = await card({ ...OK_NIGHT, score: { ...SCORE, ...over } });
      words[name] = [...view.container.querySelectorAll('.score-ring__word')].map((el) => el.textContent);
      if (name === 'low') expect(label()).toContain(`${M}Sleep score 48`);
      if (name === 'early') expect(label()).toContain(`${M}Sleep score ${M}64, early estimate`);
      expect(leftovers()).toEqual([]);
      view.unmount();
    }
    expect(words).toEqual({ great: [`${M}Great`], fair: [`${M}Fair`], low: [], early: [`${M}Early`] });
  });

  test('tonight, scored so far: the head, the unit with "so far", and the lead that names it', async () => {
    const { container } = await card({ ...OK_NIGHT, score: SCORE }, 'tonight');
    expect(screen.getByText(`${M}Tonight · so far`, { selector: '.night__sleep-head' })).toBeInTheDocument();
    expect(container.querySelector('.night__sleep-unit')).toHaveTextContent(`${M}asleep so far`);
    expect(label()).toContain(`${M}Tonight 10h 37m asleep so far`);
    expect(leftovers()).toEqual([]);
  });

  test('a night in progress: the dashed ring and the line that says when the score arrives', async () => {
    await card({ ...OK_NIGHT, in_progress: true, window_end: '2026-09-02 07:00:00', score: { score: null, reason: 'in_progress', version: 2 } }, 'tonight');
    expect(document.querySelector('.night__pending-line')).toHaveTextContent(/^§ Score and night summary after /);
    expect(label()).toMatch(/§ Score and night summary after /);
    expect(leftovers()).toEqual([]);
  });

  test('the heart rate and breathing line: every sentence of the name, and the two figures drawn', async () => {
    const cases = [
      [{ hr: { avg: 82 }, rr: { avg: 21 } }, `${M}Average heart rate 82 beats per minute, average breathing 21 breaths per minute (sensor estimate)`],
      [{ hr: { avg: 82 }, rr: { avg: 21 }, simulated: true }, `${M}Average heart rate 82 beats per minute, average breathing 21 breaths per minute (sensor estimate, simulated sensors)`],
      [{ hr: { avg: 82 } }, `${M}Average heart rate 82 beats per minute (sensor estimate)`],
      [{ hr: { avg: 82 }, simulated: true }, `${M}Average heart rate 82 beats per minute (sensor estimate, simulated sensors)`],
      [{ rr: { avg: 21 } }, `${M}Average breathing 21 breaths per minute (sensor estimate)`],
      [{ rr: { avg: 21 }, simulated: true }, `${M}Average breathing 21 breaths per minute (sensor estimate, simulated sensors)`],
    ];
    for (const [vitals, sentence] of cases) {
      vi.restoreAllMocks();
      const view = await card({ ...OK_NIGHT, score: SCORE, vitals });
      expect(label(), sentence).toContain(sentence);
      expect(leftovers(), sentence).toEqual([]);
      view.unmount();
    }
    vi.restoreAllMocks();
    const both = await card({ ...OK_NIGHT, score: SCORE, vitals: { hr: { avg: 82 }, rr: { avg: 21 } } });
    expect(both.container.querySelector('.night__vitals')).toHaveTextContent(`${M}82 bpm avg${M}21/min avg`);
  });

  test('the birthday nudge shows only for the one reason it is true, and is a phrase', async () => {
    await card({ ...OK_NIGHT, score: { score: null, reason: 'no_duration_reference', version: 2 } }, 'last', { props: { birthdaySet: false } });
    expect(screen.getByRole('button', { name: `${M}Add a birthday in settings to see a score sooner` })).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });
});

// ================================================================================================================ the sleep page's score card
describe('#1282 phase 2d-2: ★ every phrase of the score card and its "Why this score?" sheet comes from the words', () => {
  const NIGHT = { status: 'ok', night_date: '2026-09-01' };
  const show = async (night, { wrap = allWords } = {}) => {
    const view = renderAs(FR_ADMIN, wrap(<SleepScoreCard night={night} />), { kids: [KID] });
    await ready();
    await flush();
    return view;
  };
  // The sheet in a dialog, opened by the card's own button; the Modal's close button is its chrome, not ours.
  const open = async (user) => {
    await user.click(screen.getByRole('button', { name: new RegExp(`^${M}Sleep score`) }));
    return screen.findByRole('dialog');
  };
  // Every figure the sheet can print: all five parts, each with the figures that give it more than one sentence.
  const FULL = {
    ...NIGHT, in_bed_at: '2026-09-01 08:40:00', onset_at: '2026-09-01 09:10:00', wake_at: '2026-09-01 20:47:00', asleep_minutes: 637, awake_minutes: 24,
    wake_count: 2, longest_stretch_minutes: 300, coverage_minutes: 600, window_start: '2026-09-01 08:00:00', window_end: '2026-09-01 21:00:00',
    analysis_camera_name: 'Bed cam', climate: { temp_min: 19.2, temp_max: 21.4 },
    transitions: [{ type: 'into_bed', at: '2026-09-01 08:40:00' }, { type: 'out_of_bed', at: '2026-09-01 20:50:00' }],
  };

  test('a scored night: the duration, the ring word, the button, and every row of the sheet with its figures', async () => {
    const { user, container } = await show({ ...FULL, score: SCORE });
    expect(container.querySelector('.sleep-night-card__duration')).toHaveTextContent(`${M}10h 37m asleep`);
    expect(container.querySelector('.score-ring__word')).toHaveTextContent(`${M}Good`);
    expect(screen.getByRole('button', { name: `${M}Sleep score ${M}82, ${M}Good. Why this score?` })).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
    const dialog = await open(user);
    expect(within(dialog).getByRole('heading', { name: `${M}Why this score?` })).toBeInTheDocument();
    for (const name of ['Duration', 'Continuity', 'Settling', 'Restlessness', 'Consistency']) expect(within(dialog).getByText(`${M}${name}`)).toBeInTheDocument();
    // The factor numbers and words: duration, continuity (the wake-up sentence with both figures), settling, restlessness, consistency.
    expect(within(dialog).getByText(`${M}10h 0m asleep. Usual: 10h 16m.`)).toBeInTheDocument();
    expect(dialog.textContent).toContain(`${M}${M}2 wake-ups · ${M}longest 5h 0m`);
    expect(dialog.textContent).toContain(`${M}Asleep 7:30 pm`);
    expect(dialog.textContent).toContain(`${M}1.5 min/h`);
    expect(within(dialog).getByRole('heading', { name: `${M}The night in numbers` })).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });

  test('★ every word that sits beside a factor, both halves of each two-way phrase', async () => {
    const make = (duration, continuity, settling, restlessness, consistency) => ({ ...SCORE, components: [duration, continuity, settling, restlessness, consistency] });
    const less = part('duration', 50, { value: 400, usual: 600, basis: 'asleep_vs_usual' });
    const more = part('duration', 95, { value: 700, usual: 600, basis: 'asleep_vs_usual' });
    const same = part('duration', 95, { value: 600, usual: 600, basis: 'asleep_vs_usual' });
    const age = part('duration', 80, { value: 600, usual: 630, basis: 'span_vs_age' });
    const ageNoRef = part('duration', 80, { value: 600, usual: null, basis: 'span_vs_age' });
    const asleepNoUsual = part('duration', 80, { value: 600, usual: null, basis: 'asleep_vs_usual' });
    const plain = part('duration', 80, { value: 600 });
    const contWith = (wake, usual) => part('continuity', 70, { value: 0.8, usual: 0.9, terms: [part('wake_count', 70, { value: wake, usual })] });
    const contUsed = (...keys) => part('continuity', 70, { value: 0.8, usual: null, terms: keys.map((key) => part(key, 70)) });
    const settleWith = (value, usual) => part('settling', 70, { value, usual });
    const restWith = (value, usual) => part('restlessness', 70, { value, usual });
    const consWith = (value, usual) => part('consistency', 70, { terms: [part('onset', 70, { value, usual })] });
    const base = [contWith(3, 2), settleWith(30, 20), restWith(2, 1), consWith(450, 400)];
    const sheets = [
      make(less, ...base), make(more, ...base), make(same, ...base), make(age, ...base), make(ageNoRef, ...base), make(asleepNoUsual, ...base), make(plain, ...base),
      make(less, contWith(1, 2), settleWith(10, 20), restWith(1, 2), consWith(450, 500)),
      make(less, contWith(2, 2), settleWith(20, 20), restWith(2, 2), consWith(450, 450)),
      make(less, contUsed('wake_count', 'longest_share', 'efficiency'), settleWith(30, null), restWith(null, null), part('consistency', 70, { terms: [] })),
      make(less, contUsed('wake_count', 'longest_share'), settleWith(null, null), restWith(null, null), part('consistency', 70, { terms: [part('onset', 70, { value: 450, usual: null }), part('wake', 70, { value: 1140, usual: null })] })),
      make(less, contUsed('wake_count', 'efficiency'), settleWith(null, null), restWith(1.5, null), consWith(450, null)),
      make(less, contUsed('longest_share', 'efficiency'), settleWith(null, null), restWith(null, null), consWith(450, null)),
      make(less, contUsed('wake_count'), settleWith(null, null), restWith(null, null), consWith(450, null)),
      make(less, contUsed('longest_share'), settleWith(null, null), restWith(null, null), consWith(450, null)),
      make(less, contUsed('efficiency'), settleWith(null, null), restWith(null, null), consWith(450, null)),
      make(less, contUsed(), settleWith(null, null), restWith(null, null), consWith(450, null)),
      make(less, part('continuity', 70, { value: null, usual: null }), settleWith(null, null), restWith(null, null), consWith(450, null)),
    ];
    for (const score of sheets) {
      vi.restoreAllMocks();
      const { user, unmount } = await show({ ...NIGHT, wake_count: 2, longest_stretch_minutes: 120, score });
      await open(user);
      expect(leftovers(), JSON.stringify(score.components.map((c) => c.key))).toEqual([]);
      unmount();
    }
  });

  test('★ a part that is not counted says why, in every reason (and the neutral line for one this build does not know)', async () => {
    const reasons = ['no_in_bed', 'in_bed_hidden', 'no_baseline', 'missing', 'span_corrected', 'unwatched', 'no_timezone', 'wake_unconfirmed', 'a_future_reason'];
    for (const reason of reasons) {
      vi.restoreAllMocks();
      const components = COMPONENTS.map((c) => (c.key === 'settling' ? { ...c, score: null, available: false, reason } : c));
      const { user, unmount } = await show({ ...NIGHT, score: { ...SCORE, components } });
      const dialog = await open(user);
      expect(within(dialog).getByText(`${M}Not counted`)).toBeInTheDocument();
      expect(leftovers(), reason).toEqual([]);
      unmount();
    }
  });

  test('★ a figure dropped inside a part that still scored gets its own line, with each reason and each figure name', async () => {
    const inline = ['no_in_bed', 'in_bed_hidden', 'missing', 'span_corrected', 'unwatched', 'no_timezone', 'wake_unconfirmed', 'a_future_reason'];
    const terms = ['efficiency', 'longest_share', 'wake_count'];
    for (const reason of inline) {
      vi.restoreAllMocks();
      const dropped = terms.map((key) => ({ ...part(key, null), available: false, reason }));
      const components = COMPONENTS.map((c) => (c.key === 'continuity' ? { ...c, terms: [...dropped, part('wake_count', 70, { value: 1, usual: 1 })] } : c));
      const { user, unmount } = await show({ ...NIGHT, score: { ...SCORE, components } });
      await open(user);
      expect(leftovers(), reason).toEqual([]);
      unmount();
    }
    vi.restoreAllMocks();
    const consistency = COMPONENTS.map((c) => (c.key === 'consistency' ? { ...c, terms: [{ ...part('onset', null), available: false, reason: 'missing' }, { ...part('wake', null), available: false, reason: 'unwatched' }] } : c));
    const { user } = await show({ ...NIGHT, score: { ...SCORE, components: consistency } });
    const dialog = await open(user);
    expect(leftovers()).toEqual([]);
  });

  test('every note under the sheet: provisional, early estimate, held down (each part), low confidence (each reason), and "from the saved row"', async () => {
    const notes = [
      { provisional: true, window_end: '2026-09-02 07:00:00' },
      { provisional: true },
      { early_estimate: true },
      { low_confidence: true, low_confidence_reasons: ['low_coverage', 'unwatched', 'wake_unconfirmed'], unwatched_minutes: 45 },
      { low_confidence: true, low_confidence_reasons: ['unwatched'], unwatched_minutes: 0 },
      { low_confidence: true, low_confidence_reasons: ['an_unknown_reason'] },
      ...['duration', 'continuity', 'settling', 'restlessness', 'consistency'].map((capped_by) => ({ capped_by })),
    ];
    for (const over of notes) {
      vi.restoreAllMocks();
      const { user, unmount } = await show({ ...NIGHT, window_end: over.window_end ?? '2026-09-02 07:00:00', score_source: 'stored', score: { ...SCORE, ...over } });
      await open(user);
      expect(leftovers(), JSON.stringify(over)).toEqual([]);
      unmount();
    }
  });

  test('the card around the ring: early estimate, provisional, "from the saved row", and the review action slot', async () => {
    const { container } = await show({ ...NIGHT, asleep_minutes: 600, score_source: 'stored', score: { ...SCORE, early_estimate: true, provisional: true } });
    expect(container.querySelector('.sleep-night-card__qualifier')).toHaveTextContent(`${M}Early estimate`);
    expect(container.querySelector('.score-ring__word')).toHaveTextContent(`${M}Early`);
    expect(screen.getByText(`${M}This score may still change.`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });

  test('★ the night in numbers: every way the sleep line and the bed line can read', async () => {
    const base = { ...NIGHT, score: SCORE, asleep_minutes: 600 };
    const variants = [
      { onset_at: '2026-09-01 09:10:00' }, // asleep from, with no wake and no window end
      { onset_at: '2026-09-01 09:10:00', window_end: '2026-09-01 21:00:00' }, // asleep from ..., still asleep at the window end
      { transitions: [{ type: 'out_of_bed', at: '2026-09-01 20:50:00' }] }, // out of bed with no put-down
      { in_bed_at: '2026-09-01 08:00:00', onset_at: '2026-09-01 09:10:00', wake_at: '2026-09-01 20:47:00', wake_count: 1, awake_minutes: 12 },
      { wake_count: 3 }, { longest_stretch_minutes: 90 },
    ];
    for (const over of variants) {
      vi.restoreAllMocks();
      const { user, unmount } = await show({ ...base, ...over });
      await open(user);
      expect(leftovers(), JSON.stringify(over)).toEqual([]);
      unmount();
    }
  });

  test('a night in progress: "so far" and the pending line; no score yet with its reason, and without one', async () => {
    const first = await show({ ...NIGHT, in_progress: true, asleep_minutes: 275, window_end: '2026-09-02 07:00:00', score: { score: null, reason: 'in_progress', version: 2 } });
    expect(first.container.querySelector('.sleep-night-card__duration')).toHaveTextContent(`${M}4h 35m asleep so far`);
    expect(first.container.querySelector('.sleep-night-card__pending')).toHaveTextContent(/^§ §? ?Score and night summary after .*\.$/);
    expect(leftovers()).toEqual([]);
    first.unmount();
    const second = await show({ ...NIGHT, in_progress: true, score: { score: null, reason: 'in_progress', version: 2 } });
    expect(screen.getByText(`${M}No score yet. ${M}The night is still in progress.`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
    second.unmount();
    const reasons = ['not_ok', 'promoted_from_empty', 'no_sleep_measured', 'no_duration_reference', 'under_12_months_no_baseline'];
    for (const reason of reasons) {
      vi.restoreAllMocks();
      const view = await show({ ...NIGHT, score: { score: null, reason, version: 2 } });
      expect(view.container.querySelector('.sleep-night-card__blurb').textContent, reason).toMatch(/^§ No score yet\. §/);
      expect(leftovers(), reason).toEqual([]);
      view.unmount();
    }
    vi.restoreAllMocks();
    await show({ ...NIGHT, score: { score: null, reason: 'a_future_reason', version: 2 } });
    expect(screen.getByText(`${M}No score yet.`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });
});

// ================================================================================================================ the small pieces
describe('#1282 phase 2d-2: ★ every phrase of the small pieces comes from the words', () => {
  const first = (ui, options = {}) => { const view = renderAs(FR_ADMIN, allWords(ui), { kids: [KID], ...options }); return view; };

  test('the seven-night strip: its group name and the name of a night with a score, an early estimate and no score', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ nights: [
      { night_date: '2026-09-01', score: SCORE },
      { night_date: '2026-08-31', score: { ...SCORE, early_estimate: true } },
    ] });
    first(<SleepNightStrip childId="kid-1" maxDate="2026-09-02" minDate="2026-08-20" selected="2026-09-01" onSelect={() => {}} />);
    await ready();
    await flush();
    expect(screen.getByRole('group', { name: `${M}Recent nights` })).toBeInTheDocument();
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(names.some((n) => /^§ .*, score 82$/.test(n))).toBe(true);
    expect(names.some((n) => /^§ .*, score 82 \(early estimate\)$/.test(n))).toBe(true);
    expect(names.some((n) => /^§ .*, no score$/.test(n))).toBe(true);
    expect(names.every((n) => n.startsWith(M))).toBe(true);
    expect(leftovers()).toEqual([]);
  });

  test('the report link, the review button (both of its words) and the Protected badge', async () => {
    const view = first(<><ReportLink childId="kid-1" /><ProtectedBadge /></>);
    await ready();
    expect(screen.getByRole('link', { name: `${M}Weekly and monthly reports` })).toBeInTheDocument();
    // The badge's text, label and title are one phrase, three times (it is a shared badge: alert rows, clip lists, the clip viewer).
    expect(document.querySelector('.clip-protected-badge')).toHaveTextContent(`${M}Protected`);
    expect(leftovers()).toEqual([]);
    view.unmount();
    for (const [corrected, word] of [[false, 'Was this night right?'], [true, 'Change what you told us about this night']]) {
      const one = first(<ReviewNightButton childId="kid-1" date="2026-09-01" corrected={corrected} />);
      await ready();
      expect(screen.getByRole('button', { name: `${M}${word}` })).toBeInTheDocument();
      expect(leftovers()).toEqual([]);
      one.unmount();
    }
  });

  test('the review button renders nothing without a child or a date (no hook order change before its early return)', () => {
    const { container } = renderAs(FR_ADMIN, allWords(<ReviewNightButton childId="" date="2026-09-01" />));
    expect(container.querySelector('button')).toBeNull();
  });
});

// ================================================================================================================ the Children card and the alert rows
describe('#1282 phase 2d-2: the Children card and the alert rows read the score words and the sound labels through t()', () => {
  const CHILD = { id: 'kid-1', name: 'Child B', birthday: null, color: '#7FBFA3', photo: null };
  const EV = { id: 'e1', camera_id: 'cam-1', camera_name: 'Nursery', type: 'sound', created_at: '2026-08-30 09:00:00', clip_status: null, snapshot: 0 };

  test('★ the Children card: the band word beside the ring and the spoken score are the language\'s (and the words it lacks stay English)', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ scope: 'last', night: { ...OK_NIGHT, score: SCORE } });
    const { container } = renderAs(FR_ADMIN, wrapped(<ChildListCard child={CHILD} cameraCount={1} onOpen={() => {}} />));
    await waitFor(() => expect(container.querySelector('.child-card__score-word')).toHaveTextContent('Bon'));
    expect(container.querySelector('button').getAttribute('aria-label')).toContain('82, Bon');
    expect(container.querySelector('button').getAttribute('aria-label')).not.toContain('Good');
  });

  test('★ the Children card, every phrase (the band words go through the card\'s own translator)', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ scope: 'last', night: { ...OK_NIGHT, score: SCORE } });
    renderAs(FR_ADMIN, allWords(<ChildListCard child={CHILD} cameraCount={1} onOpen={() => {}} />));
    await ready();
    await flush();
    expect(document.querySelector('.child-card__score-word')).toHaveTextContent(`${M}Good`);
    expect(document.querySelector('button').getAttribute('aria-label')).toContain(`${M}82, ${M}Good`);
  });

  test('★ the alert rows (the list and the recent-alerts card): the sound label is the language\'s', async () => {
    vi.spyOn(api, 'url').mockReturnValue('http://host/snapshot');
    const first = renderAs(FR_ADMIN, wrapped(<AlertList alerts={[{ ...EV, audio_label: 'cry' }, { ...EV, id: 'e2', audio_label: 'cough' }, { ...EV, id: 'e3', audio_label: 'voice' }]} title="Alerts" />));
    await waitFor(() => expect(screen.getByText('Pleurs')).toBeInTheDocument());
    expect(screen.getByText('Toux')).toBeInTheDocument();
    expect(screen.getByText('Talking')).toBeInTheDocument(); // the stub has no phrase for it: English, never the key
    expect(screen.queryByText('Crying')).toBeNull();
    first.unmount();
    vi.spyOn(api, 'get').mockResolvedValue([{ id: 'a2', camera_name: 'Nursery', type: 'sound', created_at: '2026-08-30 09:00:00', audio_label: 'cry', protected: 1 }]);
    renderAs(FR_ADMIN, wrapped(<RecentAlerts />));
    await waitFor(() => expect(screen.getByText('Pleurs')).toBeInTheDocument());
    expect(screen.getByText('Protégé')).toBeInTheDocument();
  });

  test('the alert rows with every phrase marked: the sound label is a phrase of the words', async () => {
    vi.spyOn(api, 'url').mockReturnValue('http://host/snapshot');
    renderAs(FR_ADMIN, allWords(<AlertList alerts={[{ ...EV, audio_label: 'cry' }, { ...EV, id: 'e2', audio_label: 'cough' }, { ...EV, id: 'e3', audio_label: 'voice' }, { ...EV, id: 'e4', audio_label: 'mystery' }]} title="Alerts" />));
    await ready();
    expect(screen.getByText(`${M}Crying`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Coughing`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Talking`)).toBeInTheDocument();
    // A label this build does not know draws no badge at all (the row keeps its type).
    expect(document.querySelectorAll('.clip-protected-badge')).toHaveLength(3);
  });
});

// ================================================================================================================ the morning review page
describe('#1282 phase 2d-2: ★ every phrase of the morning review page comes from the words', () => {
  const EARLY = '2026-08-28 19:31:00';
  const LATE = '2026-08-28 20:25:00';
  const NIGHT = {
    child_id: 'c-1', night_date: '2026-08-28', settings: { key: 'k', tz: 'Australia/Melbourne' },
    computed: { status: 'ok', onset_at: '2026-08-28 09:33:00', in_bed_at: '2026-08-28 09:20:00', wake_at: EARLY },
    wake_range: null, review: null, transitions: [],
  };
  const routed = <Routes><Route path="/children/:id/review/:date" element={<NightReview />} /></Routes>;
  async function review(night = NIGHT, { kids = [{ id: 'c-1', name: 'Child A' }], wrap = allWords, put = () => new Promise(() => {}), ...options } = {}) {
    vi.spyOn(api, 'get').mockImplementation(() => (typeof night === 'function' ? night() : Promise.resolve(night)));
    const putSpy = vi.spyOn(api, 'put').mockImplementation(put);
    const view = renderAs(FR_ADMIN, wrap(routed), { kids, route: '/children/c-1/review/2026-08-28', ...options });
    await ready();
    await flush();
    return { ...view, put: putSpy };
  }
  const main = () => document.querySelector('main');
  const btn = (name) => screen.getByRole('button', { name: `${M}${name}` });
  // The time shown beside a phrase is a formatted value: read the phrase's own words and let the value through.
  const KID_A = ['Child A'];

  test('loading, and a load that failed with the server\'s own words and with none', async () => {
    const loading = await review(() => new Promise(() => {}));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(`${M}Was this right?`);
    expect(screen.getByText(`${M}Loading…`)).toBeInTheDocument();
    // The back label is the child's name (data); "Back to" is the BackLink's, English until 2g.
    expect(leftovers(document.body, KID_A)).toEqual([]);
    loading.unmount();
    const server = await review(() => Promise.reject(new Error('server said no')));
    expect(await screen.findByText('server said no')).toBeInTheDocument();
    expect(leftovers(document.body, ['server said no', ...KID_A])).toEqual([]);
    server.unmount();
    await review(() => Promise.reject(new Error('')));
    expect(await screen.findByText(`${M}Could not load that night`)).toBeInTheDocument();
    expect(leftovers(document.body, KID_A)).toEqual([]);
  });

  test('the question: the confirm and the way to correct, and the row that opens the sheet (with the child unnamed too)', async () => {
    const named = await review();
    expect(document.querySelector('.review-question')).toHaveTextContent(/^§ Up at .*\. Is that right\?$/);
    btn('That’s right');
    btn('Not quite');
    expect(main()).toHaveTextContent(`${M}Something else was off${M}Change bedtime or fell-asleep time, or say no one was in the bed.`);
    expect(leftovers(main(), KID_A)).toEqual([]);
    named.unmount();
    // No child on file: the back label is the page's own word "Child" (a phrase), and "Back to" is the BackLink's.
    await review(NIGHT, { kids: [] });
    expect(screen.getByRole('button', { name: `Back to ${M}Child` })).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });

  test('"Up between": the question, both ends, another time, and the hint it leaves in the correcting step', async () => {
    const { user } = await review({ ...NIGHT, wake_range: { from: EARLY, to: LATE } });
    expect(document.querySelector('.review-question')).toHaveTextContent(/^§ Up between .* and .*\. When did they get up\?$/);
    expect(screen.getAllByRole('button', { name: /^§ Around / })).toHaveLength(2);
    expect(leftovers(main(), KID_A)).toEqual([]);
    await user.click(btn('Another time'));
    expect(document.querySelector('.review-hint')).toHaveTextContent(/^§ We said up between .* and .*\. § Your time is what Child A’s card will show\.$/);
    expect(leftovers(main(), KID_A)).toEqual([]);
  });

  test('the correcting step: the question, the hint (we had), the stepper in its plural form, a suggestion, the note and Save', async () => {
    const { user } = await review({ ...NIGHT, transitions: [{ id: 7, type: 'out_of_bed', created_at: '2026-08-28 19:40:00' }] });
    await user.click(btn('Not quite'));
    expect(document.querySelector('.review-question')).toHaveTextContent(`${M}When did Child A get up for the day?`);
    expect(document.querySelector('.review-hint')).toHaveTextContent(/^§ We had .*\. § Your time is what Child A’s card will show\.$/);
    expect(screen.getByRole('button', { name: `${M}−5m, 5 minutes earlier` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}+5m, 5 minutes later` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Got up for the day`)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: `${M}Logged out-of-bed times` })).toBeInTheDocument();
    expect(document.querySelector('.review-suggest__btn')).toHaveTextContent(/^§ .* · out of bed$/);
    await user.click(btn('Add a note'));
    expect(screen.getByPlaceholderText(`${M}e.g. put back on the bed to get dressed at 5:45`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Anything else worth noting`)).toBeInTheDocument();
    btn('Save');
    expect(leftovers(main(), KID_A)).toEqual([]);
  });

  test('the correcting step for a child with no name, and for a night already answered', async () => {
    const nameless = await review(NIGHT, { kids: [] });
    await nameless.user.click(btn('Not quite'));
    expect(document.querySelector('.review-question')).toHaveTextContent(`${M}When did they get up for the day?`);
    expect(document.querySelector('.review-hint')).toHaveTextContent(/§ Your time is what their’s card will show\.$/);
    expect(leftovers()).toEqual([]);
    nameless.unmount();
    // Answered: opens straight into the correcting step with what they said; the row names what is stored (all three wordings).
    for (const [stored, sentence] of [
      [{ true_in_bed_at: '2026-08-28 09:10:00', true_onset_at: '2026-08-28 09:30:00' }, /^§ You said in bed .*, asleep .*\. Tap to change it\.$/],
      [{ true_in_bed_at: '2026-08-28 09:10:00' }, /^§ You said in bed .*\. Tap to change it\.$/],
      [{ true_onset_at: '2026-08-28 09:30:00' }, /^§ You said asleep .*\. Tap to change it\.$/],
    ]) {
      vi.restoreAllMocks();
      const view = await review({ ...NIGHT, review: { true_wake_at: '2026-08-28 19:45:00', ...stored } });
      expect(document.querySelector('.review-hint')).toHaveTextContent(/^§ You said up at .*\. § Your time is what Child A’s card will show\.$/);
      expect(document.querySelector('.review-row__sub').textContent).toMatch(sentence);
      expect(leftovers(main(), KID_A)).toEqual([]);
      view.unmount();
    }
  });

  test('a night with no wake worked out: the hint names the row, and the row asks for both times', async () => {
    await review({ ...NIGHT, computed: { status: 'ok', onset_at: null, in_bed_at: null, wake_at: null } });
    expect(document.querySelector('.review-hint')).toHaveTextContent(`${M}We didn’t work out when they got up. To count the night, add when they went to bed and fell asleep too, under “${M}Something else was off”.`);
    expect(document.querySelector('.review-row__sub')).toHaveTextContent(`${M}Add when they went to bed and fell asleep.`);
    expect(leftovers(main(), KID_A)).toEqual([]);
  });

  test('"No one was in the bed": the answer and the way back, and "Saving…" while it is sent', async () => {
    const { user } = await review({ ...NIGHT, review: { nobody_in_bed: 1 } });
    expect(document.querySelector('.review-question')).toHaveTextContent(`${M}You said no one was in the bed.`);
    expect(leftovers(main(), KID_A)).toEqual([]);
    await user.click(btn('Someone was in the bed'));
    expect(await screen.findByRole('button', { name: `${M}Saving…` })).toBeDisabled();
  });

  test('saving: "Saving…" on the confirm button while it is sent', async () => {
    const { user } = await review();
    await user.click(btn('That’s right'));
    expect(await screen.findByRole('button', { name: `${M}Saving…` })).toBeDisabled();
  });

  test('waiting for the timezone and a timezone that failed to load: each says so, and the second names the way out', async () => {
    const waiting = await review(NIGHT, { settingsLoaded: false, loading: true });
    expect(screen.getByText(`${M}Waiting for the app’s timezone setting before any time can be confirmed or changed.`)).toBeInTheDocument();
    expect(leftovers(main(), KID_A)).toEqual([]);
    waiting.unmount();
    await review(NIGHT, { settingsLoaded: false, loading: false });
    // ★ COMPOSED: the sentence holds the sheet's own action name, which is a phrase.
    expect(document.querySelector('.error-banner')).toHaveTextContent(`${M}The app’s timezone setting could not be loaded, so times can’t be confirmed or changed on this visit. Reload the page to try again. “${M}No one was in the bed” still works.`);
    expect(leftovers(main(), KID_A)).toEqual([]);
  });

  test('the "Edit sleep times" sheet: both of its notes, its fields, the "we had" lines, the note and the way to say no one was there', async () => {
    const one = await review();
    await one.user.click(screen.getByRole('button', { name: new RegExp(`^${M}Something else was off`) }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(`${M}Edit sleep times`)).toBeInTheDocument();
    expect(dialog.querySelector('.review-hint')).toHaveTextContent(`${M}Saving also confirms the up time shown on the page. In bed and fell asleep are saved only if you change them. ${M}Closing this without saving throws away what you typed.`);
    expect(within(dialog).getByText(`${M}In bed`)).toBeInTheDocument();
    expect(within(dialog).getByText(`${M}Fell asleep`)).toBeInTheDocument();
    expect(dialog.querySelectorAll('.review-sheet__had')).toHaveLength(2);
    expect(dialog.querySelector('.review-sheet__had')).toHaveTextContent(/^§ We had .*\.$/);
    expect(within(dialog).getByRole('button', { name: `${M}No one was in the bed` })).toBeInTheDocument();
    await one.user.click(within(dialog).getByRole('button', { name: `${M}Add a note` }));
    expect(within(dialog).getByPlaceholderText(`${M}e.g. put back on the bed to get dressed at 5:45`)).toBeInTheDocument();
    expect(leftovers(document.body, KID_A)).toEqual([]);
    one.unmount();
    // A stored answer and nothing typed: the other note.
    const two = await review({ ...NIGHT, review: { true_wake_at: '2026-08-28 19:45:00', note: 'a note' } });
    await two.user.click(screen.getByRole('button', { name: new RegExp(`^${M}Something else was off`) }));
    const sheet = await screen.findByRole('dialog');
    expect(sheet.querySelector('.review-hint')).toHaveTextContent(`${M}Only a time you change here is saved. ${M}Closing this without saving throws away what you typed.`);
    expect(leftovers(document.body, ['a note', ...KID_A])).toEqual([]);
  });

  test('a save that failed: the server\'s own words stay as they came, and a failure with none is the page\'s own phrase (on the page and in the sheet)', async () => {
    const server = await review(NIGHT, { put: () => Promise.reject(new Error('server said no')) });
    await server.user.click(btn('That’s right'));
    expect(await screen.findByText('server said no')).toBeInTheDocument();
    expect(leftovers(document.body, ['server said no', ...KID_A])).toEqual([]);
    server.unmount();
    const none = await review(NIGHT, { put: () => Promise.reject(new Error('')) });
    await none.user.click(btn('That’s right'));
    expect(await screen.findByText(`${M}Could not save`)).toBeInTheDocument();
    expect(leftovers(document.body, KID_A)).toEqual([]);
    none.unmount();
    // In the sheet the same slot is drawn inside the dialog.
    const sheet = await review(NIGHT, { put: () => Promise.reject(new Error('')) });
    await sheet.user.click(screen.getByRole('button', { name: new RegExp(`^${M}Something else was off`) }));
    await sheet.user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: `${M}No one was in the bed` }));
    expect(await within(screen.getByRole('dialog')).findByText(`${M}Could not save`)).toBeInTheDocument();
  });
});

// ================================================================================================================ the report page
describe('#1282 phase 2d-2: ★ every phrase of the report page and its charts comes from the words', () => {
  const page = <Routes><Route path="/children/:id/reports" element={<SleepReport />} /></Routes>;
  const serve = (answer) => vi.spyOn(api, 'get').mockImplementation((path) => (typeof answer === 'function' ? answer(String(path)) : Promise.resolve(answer)));
  const byPeriod = (path) => Promise.resolve(path.includes('period=month') ? monthReport() : weekReport());
  async function report(answer = byPeriod, { query = '', wrap = allWords, kids = [KID] } = {}) {
    serve(answer);
    const view = renderAs(FR_ADMIN, wrap(page), { kids, route: `/children/kid-1/reports${query}` });
    await ready();
    await flush();
    return view;
  }
  // The parts of the page this phase owns. The sentences of reportFormat.js (the figures, the changes, the notes, the slot names) are the `report.*` keys since
  // phase 7 and are not in these elements: reportWords.test.jsx renders the page in the real French draft and holds them.
  const OWN = ['h1', '.report-controls', '#report-typical-h', '#report-nights-h', '#report-drift-h', '.report-drift', 'table.report-sr', '.report-bars'];
  const ownLeftovers = (extra = []) => OWN.flatMap((selector) => [...document.querySelectorAll(selector)].flatMap((el) => leftovers(el, extra)))
    // the chart's slot names and labels (slotName, slotLabel: reportFormat.js, phase 7), the day names in the hidden table, and the clock times
    .filter((text) => !/^aria-label: (Mon|Tue|Wed|Thu|Fri|Sat|Sun)/.test(text) && !/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)/.test(text));

  test('with no child on file the back label is the language\'s word for "Child" (a phrase), not English typed in', async () => {
    await report(byPeriod, { kids: [] });
    expect(screen.getByRole('button', { name: `Back to ${M}Child` })).toBeInTheDocument();
  });

  test('a week: the title, the length group, the download, the arrows, the headings, the hint, the bars and the drift card', async () => {
    const { container } = await report();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(`${M}Reports`);
    expect(screen.getByRole('group', { name: `${M}Report length` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Week` })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: `${M}Month` })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: `${M}Download PDF` })).toBeEnabled();
    expect(screen.getByRole('button', { name: `${M}Previous week` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Next week` })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: `${M}A typical night` })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: `${M}Night by night` })).toBeInTheDocument();
    expect(container.querySelector('.report-card .report-hint')).toHaveTextContent(`${M}Bar height is the sleep score, and its colour is the score band. ${M}Tap a night to open it. A dashed mark is a night that did not count.`);
    expect(screen.getByRole('list', { name: `${M}Each night this week` })).toBeInTheDocument();
    // The score tile's band word is the language's (decided from the number, worded from the key).
    expect([...container.querySelectorAll('.report-tile__unit')].map((el) => el.textContent)).toContain(`${M}Good`);
    expect(screen.getByRole('heading', { name: `${M}Fell asleep and got up` })).toBeInTheDocument();
    expect(container.querySelector('table.report-sr caption')).toHaveTextContent(`${M}Fell asleep and got up, night by night`);
    expect([...container.querySelectorAll('table.report-sr th[scope="col"]')].map((el) => el.textContent)).toEqual([`${M}Night`, `${M}Fell asleep`, `${M}Got up`]);
    // Each chart's own description is one plural phrase on the number of nights drawn.
    expect([...container.querySelectorAll('.report-drift desc')].every((el) => el.textContent.startsWith(M))).toBe(true);
    expect(ownLeftovers()).toEqual([]);
  });

  test('a week with no score: the bars say they are the time asleep', async () => {
    const { container } = await report(() => Promise.resolve(weekWithoutScore()));
    expect(container.querySelector('.report-card .report-hint')).toHaveTextContent(`${M}Bar height is the time asleep. ${M}Tap a night to open it.`);
    expect(ownLeftovers()).toEqual([]);
  });

  test('a month: the arrows and the bars are named for a month', async () => {
    await report(byPeriod, { query: '?period=month' });
    expect(screen.getByRole('button', { name: `${M}Previous month` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Next month` })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: `${M}Each night this month` })).toBeInTheDocument();
    expect(ownLeftovers()).toEqual([]);
  });

  test('not enough nights: the heading says so (the sentence under it is a `report.*` phrase, held by reportWords.test.jsx)', async () => {
    await report(() => Promise.resolve(sparseWeek()));
    expect(screen.getByRole('heading', { name: `${M}Not enough nights yet` })).toBeInTheDocument();
    expect(ownLeftovers()).toEqual([]);
  });

  test('loading, empty, and the three ways a request fails (the server\'s words, none, and an answer that cannot be read)', async () => {
    const loading = await report(() => new Promise(() => {}));
    expect(screen.getByText(`${M}Loading report…`)).toBeInTheDocument();
    expect(document.querySelector('.report-nav__title')).toHaveTextContent(`${M}Loading…`);
    expect(ownLeftovers()).toEqual([]);
    loading.unmount();
    const empty = await report(() => Promise.resolve(weekReport({ earliest_night_date: null, nights: [], previous: null, summary: { nights_counted: 0, nights_in_period: 0 }, comparison: {} })));
    expect(screen.getByText(`${M}No nights yet`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Reports appear after the first night is recorded. Once there is a night of sleep, you can see how each week and month went here.`)).toBeInTheDocument();
    empty.unmount();
    const server = await report(() => Promise.reject(new Error('server said no')));
    expect(await screen.findByText('server said no')).toBeInTheDocument();
    server.unmount();
    const none = await report(() => Promise.reject(new Error('')));
    expect(await screen.findByText(`${M}Request failed`)).toBeInTheDocument();
    none.unmount();
    await report(() => Promise.resolve({ not: 'a report' }));
    expect(await screen.findByText(`${M}The server sent an answer this page could not read.`)).toBeInTheDocument();
  });

  test('the PDF button: "Preparing…" while it is made, a failure to make it, a failure to save (with and without the system\'s words), and the note', async () => {
    const made = deferred();
    reportPdfBytes.mockReturnValueOnce(made.promise);
    const { user } = await report();
    await user.click(screen.getByRole('button', { name: `${M}Download PDF` }));
    expect(await screen.findByRole('button', { name: `${M}Preparing…` })).toBeDisabled();
    await act(async () => { made.reject(new Error('x')); });
    expect(await screen.findByRole('alert')).toHaveTextContent(`${M}Couldn’t make the PDF. Try again.`);
    reportPdfBytes.mockResolvedValue(new Uint8Array([37, 80]));
    saveBlobDownload.mockRejectedValueOnce(new Error(''));
    await user.click(screen.getByRole('button', { name: `${M}Download PDF` }));
    expect(await screen.findByText(`${M}Couldn’t save the file on this device.`)).toBeInTheDocument();
    saveBlobDownload.mockRejectedValueOnce(new Error('disk full'));
    await user.click(screen.getByRole('button', { name: `${M}Download PDF` }));
    expect(await screen.findByText('disk full')).toBeInTheDocument();
    saveBlobDownload.mockResolvedValueOnce('Saved. Look in your Downloads folder.');
    await user.click(screen.getByRole('button', { name: `${M}Download PDF` }));
    expect(await screen.findByRole('status')).toHaveTextContent('Saved. Look in your Downloads folder.');
    expect(ownLeftovers(['disk full', 'Saved. Look in your Downloads folder.'])).toEqual([]);
  });

  test('the PDF button in a language the PDF cannot print: the note that the file is in English is in the APP\'s language, beside the save note', async () => {
    reportPdfBytes.mockResolvedValue(new Uint8Array([37, 80]));
    saveBlobDownload.mockResolvedValueOnce('Saved. Look in your Downloads folder.');
    const noPdf = REGISTRY.map((e) => (e.code === 'fr' ? { ...e, pdf: false } : e));
    const { user } = await report(byPeriod, { wrap: (ui) => allWords(ui, { registry: noPdf }) });
    await user.click(screen.getByRole('button', { name: `${M}Download PDF` }));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Saved. Look in your Downloads folder.');
    expect(status).toHaveTextContent(`${M}The PDF is in English, because its font cannot print this language.`);
    expect(ownLeftovers(['Saved. Look in your Downloads folder.'])).toEqual([]);
  });

  test('the drift description with several nights but no typical time (the plural form of the third sentence)', async () => {
    const nights = ['2026-11-02', '2026-11-03', '2026-11-04'].map((date) => ({ date, status_class: 'counted', score: 80, asleep_minutes: 600, wake_count: 1, onset_clock: 450, wake_clock: 1110 }));
    const notReady = { value: null, n: 3, ready: false };
    const { container } = await report(() => Promise.resolve(weekReport({ nights, summary: { ...weekReport().summary, onset_clock: notReady, wake_clock: notReady } })));
    expect([...container.querySelectorAll('.report-drift desc')].map((el) => el.textContent)).toEqual([`${M}3 nights shown. Too few nights for a typical time.`, `${M}3 nights shown. Too few nights for a typical time.`]);
  });

  test('the drift description in every form (with a spread, without one, with no typical time) and with a count of exactly one', async () => {
    // One night with a clock time: "1 night", the singular. No typical figure: the third sentence.
    const oneNight = weekReport({ nights: [{ date: '2026-11-02', status_class: 'counted', score: 80, asleep_minutes: 600, wake_count: 1, onset_clock: 450, wake_clock: 1110 }],
      summary: { ...weekReport().summary, onset_clock: { value: 450, n: 1, ready: true }, wake_clock: { value: null, n: 1, ready: false } } });
    const { container } = await report(() => Promise.resolve(oneNight));
    const descriptions = [...container.querySelectorAll('.report-drift desc')].map((el) => el.textContent);
    expect(descriptions[0]).toMatch(/^§ Typical time .*\. 1 night shown\.$/);
    expect(descriptions[1]).toBe(`${M}1 night shown. Too few nights for a typical time.`);
    expect(descriptions.join('|')).not.toMatch(/\{/);
  });
});

// ================================================================================================================ Recompute and its dialog
describe('#1282 phase 2d-2: ★ every phrase of Recompute and its dialog comes from the words', () => {
  const FRESH = { night_date: '2026-08-28', onset_at: '2026-08-28 10:15:00', wake_at: '2026-08-28 19:20:00', asleep_minutes: 545, awake_minutes: 0, wake_count: 0, in_progress: false };
  const STORED = { night_date: '2026-08-28', onset_at: '2026-08-28 06:56:00', wake_at: '2026-08-28 19:20:00', asleep_minutes: 568, awake_minutes: 176, wake_count: 3 };
  const CTX_SAVED = { v: 1, camera_id: 'cam-a', tz: 'Australia/Melbourne', window: { start: '19:30', end: '07:00' }, algo: '1' };
  const CTX_NOW = { ...CTX_SAVED, camera_id: 'cam-b', window: { start: '20:00', end: '07:00' }, tz: 'UTC' };
  const DIFFERS = { stored_state: 'ok', stored: CTX_SAVED, current: CTX_NOW, differs: true, camera_names: { stored: 'Bed cam', current: 'Door cam' } };
  const REPLAY = { night_date: '2026-08-28', status: 'ok', onset_at: '2026-08-28 09:40:00', wake_at: '2026-08-28 20:00:00', asleep_minutes: 620, awake_minutes: 5, wake_count: 1 };
  const fmtTime = (utc) => (utc ? String(utc).slice(11, 16) : '');

  function Slot(props) {
    const [slot, setSlot] = useState(null);
    return <><div role="menu" aria-label="slot" ref={setSlot} /><RecomputeNight {...props} menuSlot={slot} /></>;
  }
  // Answers each read by its address; `fail` makes the named read fail with the given error.
  function serve({ stored = STORED, locked = false, contexts, preview = REPLAY, fresh = FRESH, review = { review: { nobody_in_bed: 0 } }, fail = {}, hangStore = false, hangPreview = false } = {}) {
    vi.spyOn(api, 'get').mockImplementation((url) => {
      const which = url.includes('?stored=1') ? 'stored' : url.includes('context=stored&raw=1') ? 'preview' : url.includes('store=1') ? 'store' : url.includes('/review/') ? 'review' : url.includes('detail=1') ? 'overlaid' : 'other';
      if (fail[which]) return Promise.reject(fail[which]);
      if (which === 'stored') return Promise.resolve({ night: stored, locked, ...(contexts ? { contexts } : {}) });
      if (which === 'preview') return hangPreview ? new Promise(() => {}) : Promise.resolve(preview);
      if (which === 'store') return hangStore ? new Promise(() => {}) : Promise.resolve(fresh);
      if (which === 'review') return Promise.resolve(review);
      return Promise.resolve(fresh);
    });
  }
  async function open(props = {}, { wrap = allWords } = {}) {
    const view = renderAs(FR_ADMIN, wrap(<Slot childId="c-1" date="2026-08-28" night={FRESH} fmtTime={fmtTime} onRecomputed={() => {}} {...props} />));
    await ready();
    await view.user.click(screen.getByRole('menuitem', { name: `${M}Recompute this night` }));
    return view;
  }
  const dialog = () => screen.findByRole('dialog');

  test('the menu item, and the note on a corrected night (the times, and the flag), each naming where to change it', async () => {
    serve();
    const first = renderAs(FR_ADMIN, allWords(<Slot childId="c-1" date="2026-08-28" night={{ ...FRESH, corrected: true }} fmtTime={fmtTime} onRecomputed={() => {}} />));
    await ready();
    const note = document.querySelector('.sleep-detail__recompute-note');
    expect(note).toHaveTextContent(`${M}These times are the ones you told us, and recomputing never replaces them. To change them, use ${M}Change what you told us about this night.`);
    // ★ COMPOSED: the action name inside the sentence is bold AND a phrase of its own.
    expect(note.querySelector('strong')).toHaveTextContent(`${M}Change what you told us about this night`);
    expect(leftovers()).toEqual([]);
    first.unmount();
    renderAs(FR_ADMIN, allWords(<Slot childId="c-1" date="2026-08-28" night={{ ...FRESH, corrected: true, nobody_in_bed: true }} fmtTime={fmtTime} onRecomputed={() => {}} />));
    await ready();
    expect(document.querySelector('.sleep-detail__recompute-note')).toHaveTextContent(`${M}Your answer that no one was in the bed is kept, and recomputing never replaces it. To change it, use ${M}Change what you told us about this night.`);
    expect(leftovers()).toEqual([]);
  });

  test('a saved summary that no longer matches: the table with its row names, the explanation and the two buttons; then saving', async () => {
    serve();
    const { user } = await open();
    const box = await dialog();
    expect(within(box).getByText(`${M}Recompute this night`, { selector: 'h2, h3, [class*=title]' })).toBeInTheDocument();
    expect(within(box).getByText(/^§ The summary saved for this night/)).toBeInTheDocument();
    for (const row of ['Fell asleep', 'Woke', 'Asleep', 'Awake', 'Wake-ups']) expect(within(box).getByText(`${M}${row}`)).toBeInTheDocument();
    expect(within(box).getByRole('button', { name: `${M}Cancel` })).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
    serve({ hangStore: true });
    await user.click(within(box).getByRole('button', { name: `${M}Save the new numbers` }));
    expect(await within(box).findByRole('button', { name: `${M}Saving…` })).toBeDisabled();
  });

  test('a summary that already matches, and a night with nothing saved yet', async () => {
    serve({ stored: FRESH });
    const first = await open();
    expect(await within(await dialog()).findByText(`${M}The saved summary already matches the recorded movement, so there is nothing to change.`)).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: `${M}Close` })).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
    first.unmount();
    serve({ stored: null });
    await open();
    expect(await within(await dialog()).findByText(`${M}Nothing is saved for this night yet, so there is no summary on the child’s page to correct. Saving now records the night as it is shown here.`)).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: `${M}Save this night` })).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });

  test('the settings choice: offered (with the saved and current settings compared, the differing values in bold), then ticked', async () => {
    serve({ contexts: DIFFERS });
    const { user } = await open();
    const box = await dialog();
    expect(await within(box).findByLabelText(`${M}Use the settings this night was saved with`)).toBeInTheDocument();
    const compare = box.querySelector('.recompute-choice__help');
    expect(compare).toHaveTextContent(`${M}Saved with: Bed cam, 19:30–07:00, Australia/Melbourne. Now: Door cam, 20:00–07:00, UTC.`);
    // Only what differs is bold: the camera, the window and the zone all differ here (the compare sentence has them in this order).
    expect([...compare.querySelectorAll('strong')].map((el) => el.textContent)).toEqual(['Bed cam', '19:30–07:00', 'Australia/Melbourne', 'Door cam', '20:00–07:00', 'UTC']);
    expect(within(box).getByText(`${M}Uses today’s detection rules either way.`)).toBeInTheDocument();
    expect(leftovers(document.body, ['Bed cam, 19:30–07:00, Australia/Melbourne', 'Door cam, 20:00–07:00, UTC'])).toEqual([]);
    await user.click(within(box).getByRole('checkbox'));
    await waitFor(() => expect(within(box).getByRole('checkbox')).toBeChecked());
    expect(leftovers()).toEqual([]);
  });

  test('★ the saved settings cannot be offered: a night saved before the app recorded them, one it cannot read, and a camera that is gone', async () => {
    serve({ contexts: { ...DIFFERS, stored_state: 'none', stored: null, differs: false } });
    const none = await open();
    expect(await within(await dialog()).findByText(`${M}This night was saved before the app recorded its settings.`)).toBeInTheDocument();
    none.unmount();
    serve({ contexts: { ...DIFFERS, stored_state: 'unreadable', stored: null, differs: false } });
    const unreadable = await open();
    expect(await within(await dialog()).findByText(`${M}The settings saved with this night can’t be read.`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
    unreadable.unmount();
    serve({ contexts: DIFFERS, preview: { ...REPLAY, scoring: { problem: 'camera_deleted' } } });
    const gone = await open();
    await gone.user.click(await within(await dialog()).findByRole('checkbox'));
    expect(await within(screen.getByRole('dialog')).findByText(`${M}The camera this night was saved from no longer exists, so the night can’t be worked out with those settings. Nothing will be saved.`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });

  test('while the preview of the saved settings is read: "Working the night out…"', async () => {
    serve({ contexts: DIFFERS, hangPreview: true });
    const { user } = await open();
    await user.click(await within(await dialog()).findByRole('checkbox'));
    expect(await within(screen.getByRole('dialog')).findByText(`${M}Working the night out with the settings it was saved with…`)).toBeInTheDocument();
  });

  test('the names inside the compare line: no camera, a camera that no longer exists (the saved camera is a phrase)', async () => {
    serve({ contexts: { ...DIFFERS, stored: { ...CTX_SAVED, camera_id: null }, camera_names: { stored: null, current: null } } });
    await open();
    const compare = (await dialog()).querySelector('.recompute-choice__help');
    await waitFor(() => expect(compare).toHaveTextContent(`${M}Saved with: ${M}no camera, 19:30–07:00, Australia/Melbourne. Now: ${M}a camera that no longer exists, 20:00–07:00, UTC.`));
    expect(leftovers(document.body, ['Australia/Melbourne', 'UTC'])).toEqual([]);
  });

  test('a night today\'s settings cannot score: no data and no clear sleep, each with its own sentence', async () => {
    for (const [status, sentence] of [
      ['no_data', `${M}Today’s settings find no data for this night. The settings it was saved with may still work.`],
      ['no_sleep', `${M}Today’s settings find no clear sleep in this night. The settings it was saved with may still work.`],
    ]) {
      vi.restoreAllMocks();
      serve({ contexts: DIFFERS });
      const view = await open({ night: { ...FRESH, status } });
      expect(await within(await dialog()).findByText(sentence)).toBeInTheDocument();
      expect(leftovers()).toEqual([]);
      view.unmount();
    }
    // The saved row has gone since the offer was made.
    vi.restoreAllMocks();
    let reads = 0;
    vi.spyOn(api, 'get').mockImplementation(() => { reads += 1; return Promise.resolve(reads === 1 ? { night: STORED, locked: false, contexts: DIFFERS } : { night: null, locked: false, contexts: { ...DIFFERS, stored_state: 'none', stored: null, differs: false } }); });
    renderAs(FR_ADMIN, allWords(<Slot childId="c-1" date="2026-08-28" night={{ ...FRESH, status: 'no_data' }} fmtTime={fmtTime} onRecomputed={() => {}} />));
    await ready();
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: `${M}Recompute this night` })).not.toBeNull());
    const user = (await import('@testing-library/user-event')).default.setup();
    await user.click(screen.getByRole('menuitem', { name: `${M}Recompute this night` }));
    expect(await within(await dialog()).findByText(`${M}Nothing is saved for this night any more, so there are no saved settings to use.`)).toBeInTheDocument();
  });

  test('★ a locked night: the lock and where to change it (bold), the confirm step, keeping, and "Removing…" while it is sent', async () => {
    serve({ locked: true });
    const { user } = await open({ night: { ...FRESH, corrected: true } });
    const box = await dialog();
    expect(await within(box).findByText(/^§ This night is locked because you corrected it/)).toBeInTheDocument();
    expect(box.querySelector('strong')).toHaveTextContent(`${M}Change what you told us about this night`);
    // The sentence has bold inside it, so it reaches the page as several text nodes: it is listed whole (i18nWalk's splitSentences).
    expect(leftovers(document.body, [], { splitSentences: [box.querySelector('p').textContent.trim()] })).toEqual([]);
    await user.click(within(box).getByRole('button', { name: `${M}Remove my correction` }));
    expect(within(box).getByText(/^§ This removes the times you entered/)).toBeInTheDocument();
    expect(within(box).getByText(/^§ Recomputing shows the app’s own estimate/)).toBeInTheDocument();
    expect(within(box).getByRole('button', { name: `${M}Keep my correction` })).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
    vi.spyOn(api, 'put').mockImplementation(() => new Promise(() => {}));
    await user.click(within(box).getByRole('button', { name: `${M}Remove my correction` }));
    expect(await within(box).findByRole('button', { name: `${M}Removing…` })).toBeDisabled();
  });

  test('★ the failures: the server\'s own words stay as they came; one with none is the component\'s phrase (read, remove, remove then refresh, preview, save)', async () => {
    // The read of the saved row fails: the message sits on the page (the menu has closed), with and without the server's words.
    serve({ fail: { stored: new Error('server said no') } });
    const one = await open();
    expect(await screen.findByText('server said no')).toBeInTheDocument();
    expect(leftovers(document.body, ['server said no'])).toEqual([]);
    one.unmount();
    serve({ fail: { stored: new Error('') } });
    const two = await open();
    expect(await screen.findByText(`${M}Could not read the saved summary for this night.`)).toBeInTheDocument();
    two.unmount();
    // Removing: the write fails with no words; then the write works and the refresh fails, with a reason and without one.
    for (const [put, overlaid, sentence] of [
      [new Error(''), null, `${M}Could not remove your correction.`],
      [null, new Error('net down'), `${M}Your correction was removed, but this page could not refresh (net down). Close this and reload the page.`],
      [null, new Error(''), `${M}Your correction was removed, but this page could not refresh (network error). Close this and reload the page.`],
    ]) {
      vi.restoreAllMocks();
      serve({ locked: true, fail: overlaid ? { overlaid } : {} });
      vi.spyOn(api, 'put').mockImplementation(() => (put ? Promise.reject(put) : Promise.resolve({})));
      const view = await open({ night: { ...FRESH, corrected: true } });
      const box = await dialog();
      await view.user.click(await within(box).findByRole('button', { name: `${M}Remove my correction` }));
      await view.user.click(within(box).getByRole('button', { name: `${M}Remove my correction` }));
      expect(await screen.findByText(sentence), sentence).toBeInTheDocument();
      expect(leftovers(document.body, ['net down']), sentence).toEqual([]);
      view.unmount();
    }
    // The preview of the saved settings fails, and so does a save.
    vi.restoreAllMocks();
    serve({ contexts: DIFFERS, fail: { preview: new Error('') } });
    const preview = await open();
    await preview.user.click(await within(await dialog()).findByRole('checkbox'));
    expect(await screen.findByText(`${M}Could not work this night out with the settings it was saved with.`)).toBeInTheDocument();
    preview.unmount();
    vi.restoreAllMocks();
    serve({ fail: { store: new Error('') } });
    const save = await open();
    await save.user.click(await within(await dialog()).findByRole('button', { name: `${M}Save the new numbers` }));
    expect(await screen.findByText(`${M}Could not save the recomputed night.`)).toBeInTheDocument();
  });
});

// ================================================================================================================ Update past nights
describe('#1282 phase 2d-2: ★ every phrase of "Update past nights" comes from the words', () => {
  const REASONS = ['tracking_off', 'no_saved_settings', 'has_review', 'owned_by_nightly_job', 'partial_data', 'reviewed', 'stored_camera_missing', 'would_downgrade', 'would_blank_notified_wake', 'would_become_empty', 'error'];
  const preview = (over = {}) => ({
    preview: 'a'.repeat(64), changed: 2, figures_changed: 1, facts_only: 1,
    children: [{ child_id: 'child-1', name: 'Child A', unchanged: 2,
      changed: [
        { night_date: '2026-07-01', figures_changed: true,
          before: { onset_at: '2026-07-01 09:00:00', wake_at: '2026-07-01 20:00:00', asleep_minutes: 400, wake_count: 2 },
          after: { onset_at: '2026-07-01 09:20:00', wake_at: '2026-07-01 20:10:00', asleep_minutes: 420, wake_count: 1 } },
        { night_date: '2026-07-02', figures_changed: false,
          before: { onset_at: null, wake_at: null, asleep_minutes: null, wake_count: null }, after: { onset_at: '2026-07-02 09:20:00', wake_at: '2026-07-02 20:10:00', asleep_minutes: 420, wake_count: 1 } },
      ],
      skipped: Object.fromEntries([...REASONS.map((r, i) => [r, i + 1]), ['a_future_reason', 1]]) }],
    ...over,
  });
  const latest = { batch_id: 'batch-1', undoable: true, changed: 1 };
  async function card(wrap = allWords) {
    const view = renderAs(FR_ADMIN, wrap(<UpdatePastNights />));
    await ready();
    return view;
  }

  test('the card, the check with every phrase of the report (a night with figures changed and one with facts only, every skip reason, one this build does not know), and the update', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(latest);
    const post = vi.spyOn(api, 'post').mockResolvedValueOnce(preview()).mockResolvedValueOnce(preview());
    const { user } = await card();
    await waitFor(() => expect(screen.getByRole('button', { name: `${M}Undo these changes` })).toBeInTheDocument());
    expect(screen.getByRole('heading', { name: `${M}Update past nights` })).toBeInTheDocument();
    expect(screen.getByText(`${M}After sleep scoring changes, check saved nights and choose whether to update them. Nothing runs by itself.`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
    await user.click(screen.getByRole('button', { name: `${M}Check what would change` }));
    const box = await screen.findByRole('dialog');
    expect(await within(box).findByText(`${M}2 nights would change`)).toBeInTheDocument();
    expect(within(box).getByText(`${M}Corrected or reviewed nights are never touched. Nights without the minute data or alert history they need are left as they are.`)).toBeInTheDocument();
    expect(box.textContent).toContain(`${M}01/07/2026: Figures changed — ${M}asleep 6h 40m, wakes 2, onset `);
    expect(box.textContent).toContain(`${M}02/07/2026: Facts only — ${M}asleep —, wakes —, onset —, wake —`);
    expect(within(box).getByText(`${M}2 unchanged`)).toBeInTheDocument();
    for (const text of ['Sleep tracking is off: 1', 'Someone reviewed this night: 3', 'The night would become empty: 10', 'Could not work out this night: 11']) {
      expect(within(box).getByText(`${M}${M}${text}`), text).toBeInTheDocument();
    }
    expect(within(box).getByText(`${M}a_future_reason: 1`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
    post.mockResolvedValueOnce(preview());
    await user.click(within(box).getByRole('button', { name: `${M}Update 2 nights` }));
    expect(await within(box).findByText(`${M}Updated 2 nights`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });

  test('the undo: the confirm dialog, the notice with both counts, and what the card says once it can no longer be undone', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce(latest).mockResolvedValue({ ...latest, undoable: false, left: 2 });
    vi.spyOn(api, 'post').mockResolvedValueOnce({ restored: 3, skipped: { a: 1, b: 1 } });
    const { user } = await card();
    await user.click(await screen.findByRole('button', { name: `${M}Undo these changes` }));
    const box = await screen.findByRole('dialog');
    expect(within(box).getByText(`${M}Undo the last update?`)).toBeInTheDocument();
    expect(within(box).getByText(`${M}Nights saved again or corrected since the update will be left as they are.`)).toBeInTheDocument();
    expect(within(box).getByRole('button', { name: `${M}Cancel` })).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
    await user.click(within(box).getByRole('button', { name: `${M}Undo` }));
    expect(await screen.findByText(`${M}Restored 3 nights. ${M}2 nights were left as they are.`)).toBeInTheDocument();
    expect(screen.getByText(/^§ The last update can no longer be undone\. § 2 nights were left as they are\.$/)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });

  test('a check that went stale (the one wording of our own) and a failure in the server\'s words', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(null);
    vi.spyOn(api, 'post').mockResolvedValueOnce(preview()).mockRejectedValueOnce(new Error('Past nights changed since the check'));
    const { user } = await card();
    await user.click(screen.getByRole('button', { name: `${M}Check what would change` }));
    await user.click(await screen.findByRole('button', { name: `${M}Update 2 nights` }));
    expect(await screen.findByRole('alert')).toHaveTextContent(`${M}Past nights changed since the check. Check what would change again.`);
    expect(leftovers()).toEqual([]);
    api.post.mockRejectedValueOnce(new Error('server said no'));
    await user.click(screen.getByRole('button', { name: `${M}Check what would change` }));
    expect(await screen.findByText('server said no')).toBeInTheDocument();
  });

  test('"Checking nights…" while the check runs', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(null);
    vi.spyOn(api, 'post').mockImplementation(() => new Promise(() => {}));
    const { user } = await card();
    await user.click(screen.getByRole('button', { name: `${M}Check what would change` }));
    expect(await screen.findByText(`${M}Checking nights…`)).toBeInTheDocument();
  });
});

// ================================================================================================================ composed phrases
describe('#1282 phase 2d-2: ★ composed phrases have their inner phrases translated', () => {
  test('the settings line of a night is a phrase around the camera, the window and the zone (the camera\'s gone/none are phrases too)', () => {
    const marked = createTranslator(markedWords, { language: 'fr' });
    const ctx = { camera_id: 3, window: { start: '19:30', end: '07:00' }, tz: 'UTC' };
    expect(describeSettings(ctx, 'Bed cam', marked)).toBe(`${M}Bed cam, 19:30–07:00, UTC`);
    // The inner phrase is the words too: the outer prefix alone would not show an English "no camera".
    expect(describeSettings({ ...ctx, camera_id: null }, null, marked)).toBe(`${M}${M}no camera, 19:30–07:00, UTC`);
    expect(describeSettings(ctx, '', marked)).toBe(`${M}${M}a camera that no longer exists, 19:30–07:00, UTC`);
  });

  test('a score\'s spoken form is a phrase around the band word, and the "not counted" line is a phrase around the figure and the reason', () => {
    const marked = createTranslator(markedWords, { language: 'fr' });
    expect(scoreLabel({ score: 82, band: 'good' }, marked)).toBe(`${M}82, ${M}Good`);
    expect(droppedTerms({ available: true, terms: [{ key: 'longest_share', available: false, reason: 'unwatched' }] }, marked))
      .toEqual([`${M}${M}Longest stretch not counted: ${M}part of the night was not observed.`]);
  });

  test('the list of reasons for low confidence is its own phrases between a separator that is a phrase too', () => {
    const marked = createTranslator(markedWords, { language: 'fr' });
    expect(lowConfidenceText({ low_confidence: true, low_confidence_reasons: ['low_coverage', 'wake_unconfirmed'] }, marked))
      .toBe(`${M}Low confidence: ${M}the camera did not watch enough of the sleep window${M}; ${M}the time up is not certain.`);
  });
});

// ================================================================================================================ the helpers
describe('#1282 phase 2d-2: the helpers answer English without a translator and the language\'s words with one', () => {
  const french = createTranslator({
    'sleepScore.band.good': 'Bon', 'sleepScore.spoken.band': '{score}, {band}', 'sleepScore.component.duration': 'Durée', 'audioLabel.cry': 'Pleurs',
    'sleepScore.unavailable.noInBed': 'Aucune mise au lit.', 'sleepScore.noScore.inProgress': 'La nuit est en cours.', 'sleepScore.capped.duration': 'Plafonné.',
    'nightView.noCamera': 'aucune caméra', 'nightView.describe': '{camera} / {window} / {tz}', 'sleepScore.pendingAfter': 'Score après {time}',
  }, { language: 'fr' });

  test('without a translator: the English the screens always read (the PDF report calls these bare)', () => {
    expect(bandWord({ band: 'good' })).toBe('Good');
    expect(scoreLabel({ score: 82, band: 'good' })).toBe('82, Good');
    expect(scoreLabel({ score: 64, early_estimate: true })).toBe('64, early estimate');
    expect(scoreLabel({ score: 48, band: null })).toBe('48');
    expect(scoreQualifier({ score: 64, early_estimate: true })).toBe('Early estimate');
    expect(componentName('duration')).toBe('Duration');
    expect(unavailableText('no_in_bed')).toBe('No put-down was detected for this night.');
    expect(noScoreText('in_progress')).toBe('The night is still in progress.');
    expect(cappedText({ capped_by: 'duration' })).toBe('Held down by duration: the overall score cannot sit far above that part.');
    expect(audioLabelText('cry')).toBe('Crying');
    expect(describeSettings({ camera_id: 1, window: { start: '19:30', end: '07:00' }, tz: 'UTC' }, 'Bed cam')).toBe('Bed cam, 19:30–07:00, UTC');
    expect(settingsParts({ camera_id: null, window: { start: '1', end: '2' }, tz: 'UTC' }, null).camera).toBe('no camera');
  });

  test('★ passed point-free to map (the existing tests do), the index is not mistaken for a translator', () => {
    expect(['no_in_bed', 'missing'].map(unavailableText)).toEqual(['No put-down was detected for this night.', unavailableText('missing')]);
    expect(['in_progress', 'nope'].map(noScoreText)).toEqual(['The night is still in progress.', '']);
  });

  test('with a translator: its words; a phrase it lacks is English, never the key', () => {
    expect(bandWord({ band: 'good' }, french)).toBe('Bon');
    expect(bandWord({ band: 'great' }, french)).toBe('Great');
    expect(scoreLabel({ score: 82, band: 'good' }, french)).toBe('82, Bon');
    expect(componentName('duration', french)).toBe('Durée');
    expect(unavailableText('no_in_bed', french)).toBe('Aucune mise au lit.');
    expect(noScoreText('in_progress', french)).toBe('La nuit est en cours.');
    expect(cappedText({ capped_by: 'duration' }, french)).toBe('Plafonné.');
    expect(audioLabelText('cry', french)).toBe('Pleurs');
    expect(describeSettings({ camera_id: null, window: { start: '1', end: '2' }, tz: 'UTC' }, null, french)).toBe('aucune caméra / 1–2 / UTC');
  });

  test('★ a key this build does not know, or that Object has of its own, reads as unknown (never Object\'s own function)', () => {
    for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(bandWord({ band: key })).toBeNull();
      expect(componentName(key)).toBeNull();
      expect(noScoreText(key)).toBe('');
      expect(unavailableText(key)).toBe(unavailableText('a_future_reason'));
      expect(cappedText({ capped_by: key })).toBe('');
      expect(audioLabelText(key)).toBeNull();
      expect(droppedTerms({ available: true, terms: [{ key, available: false, reason: 'unwatched' }] })).toEqual([]);
    }
    // An unknown reason inside a "not counted" line reads as the neutral fallback, and a reason that is not a string at all too.
    expect(droppedTerms({ available: true, terms: [{ key: 'efficiency', available: false, reason: 'constructor' }] }))
      .toEqual(droppedTerms({ available: true, terms: [{ key: 'efficiency', available: false, reason: 'a_future_reason' }] }));
    expect(audioLabelText(undefined)).toBeNull();
    expect(audioLabelText(null)).toBeNull();
  });

  test('the pending line names the time through its phrase, and says nothing for a night that is not in progress', () => {
    const night = { in_progress: true, score: { score: null }, window_end: '2026-09-02 07:00:00' };
    expect(pendingNightText(night, 'UTC', french)).toMatch(/^Score après 7:00/);
    expect(pendingNightText(night, 'UTC')).toMatch(/^Score and night summary after 7:00/);
    expect(pendingNightText({ ...night, in_progress: false }, 'UTC', french)).toBeNull();
  });

  test('the settings line with a missing zone reads as nothing, not "undefined" or "null" (the guard)', () => {
    const text = describeSettings({ camera_id: 1, window: { start: '19:30', end: '07:00' }, tz: null }, 'Bed cam');
    expect(text).toBe('Bed cam, 19:30–07:00, ');
    expect(describeSettings({ camera_id: 1, window: { start: '19:30', end: '07:00' }, tz: undefined }, 'Bed cam')).not.toMatch(/undefined|null|\{/);
  });

  test('every plural of these screens has both forms in the English words (a language\'s categories are added next to them)', () => {
    const english = createTranslator(ENGLISH);
    expect(english('nightReview.stepEarlier', { count: 1 })).toBe('−1m, 1 minute earlier');
    expect(english('nightReview.stepEarlier', { count: 5 })).toBe('−5m, 5 minutes earlier');
    expect(english('nightReview.stepLater', { count: 1 })).toBe('+1m, 1 minute later');
    expect(english('nightReview.stepLater', { count: 5 })).toBe('+5m, 5 minutes later');
    // A missing count never leaves the placeholder behind: the callers pass 0 (`?? 0`), which English words "nights", French "nuit".
    expect(english('updatePast.restored', { count: 0 })).toBe('Restored 0 nights.');
  });
});

// ================================================================================================================ the singular and the missing value
describe('#1282 phase 2d-2: a count of exactly one is the singular, and a missing value is nothing, never a literal placeholder', () => {
  const noBraces = () => expect(document.body.textContent).not.toMatch(/\{[A-Za-z]+\}/);

  test('★ "Update past nights": one night to change, updated, to update, restored and left (every plural phrase, count 1)', async () => {
    const one = {
      preview: 'a'.repeat(64), changed: 1, children: [{ child_id: 'c', name: 'Child A', unchanged: 1, changed: [], skipped: { has_review: 1 } }],
    };
    vi.spyOn(api, 'get').mockResolvedValueOnce({ batch_id: 'b', undoable: true }).mockResolvedValue({ batch_id: 'b', undoable: false, left: 1 });
    vi.spyOn(api, 'post').mockResolvedValueOnce({ restored: 1, skipped: { a: 1 } }).mockResolvedValueOnce(one).mockResolvedValueOnce(one);
    const { user } = renderAs(FR_ADMIN, allWords(<UpdatePastNights />));
    await ready();
    await user.click(await screen.findByRole('button', { name: `${M}Undo these changes` }));
    await user.click(screen.getByRole('button', { name: `${M}Undo` }));
    expect(await screen.findByText(`${M}Restored 1 night. ${M}1 night was left as it is.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}The last update can no longer be undone. ${M}1 night was left as it is.`)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: `${M}Check what would change` }));
    expect(await screen.findByText(`${M}1 night would change`)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${M}Update 1 night` }));
    expect(await screen.findByText(`${M}Updated 1 night`)).toBeInTheDocument();
    noBraces();
    leftovers();
  });

  test('★ "Update past nights" with the counts the server left out: no literal {placeholder}, the count reads as 0 or nothing', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({ batch_id: 'b', undoable: true }).mockResolvedValue({ batch_id: 'b', undoable: false, left: 1 });
    vi.spyOn(api, 'post').mockResolvedValueOnce({ preview: 'x'.repeat(64), children: [{ child_id: 'c', name: 'Child A', changed: [], skipped: { has_review: null } }] })
      .mockResolvedValueOnce({ skipped: {} });
    const { user } = renderAs(FR_ADMIN, allWords(<UpdatePastNights />));
    await ready();
    await user.click(screen.getByRole('button', { name: `${M}Check what would change` }));
    // (The stub is French, whose rule reads 0 as "one": "0 night".)
    expect(await screen.findByText(`${M}0 night would change`)).toBeInTheDocument();
    expect(screen.getByText(`${M}unchanged`)).toBeInTheDocument();
    expect(screen.getByText(`${M}${M}Someone reviewed this night:`)).toBeInTheDocument();
    noBraces();
    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: `${M}Undo these changes` }));
    await user.click(screen.getByRole('button', { name: `${M}Undo` }));
    expect(await screen.findByText(`${M}Restored 0 night.`)).toBeInTheDocument();
    noBraces();
  });

  test('★ the score sheet: one wake-up is "1 wake-up" (the factor line and the numbers), and a night with no count says nothing about wake-ups', async () => {
    const NIGHT = { status: 'ok', night_date: '2026-09-01', wake_count: 1, awake_minutes: 12, longest_stretch_minutes: 300, score: SCORE };
    const { user, unmount } = renderAs(FR_ADMIN, allWords(<SleepScoreCard night={NIGHT} />));
    await ready();
    await user.click(screen.getByRole('button', { name: new RegExp(`^${M}Sleep score`) }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain(`${M}${M}1 wake-up · ${M}longest 5h 0m`);
    expect(dialog.textContent).toContain(`${M}1 wake-up, 12m awake in all`);
    expect(dialog.textContent).not.toMatch(/\{/);
    unmount();
    const none = renderAs(FR_ADMIN, allWords(<SleepScoreCard night={{ ...NIGHT, wake_count: null, awake_minutes: null }} />));
    await ready();
    await none.user.click(screen.getByRole('button', { name: new RegExp(`^${M}Sleep score`) }));
    const noneDialog = (await screen.findByRole('dialog')).textContent;
    expect(noneDialog).not.toMatch(/\d+ wake-ups?/);
    expect(noneDialog).not.toMatch(/\{/);
  });

  test('★ the report\'s drift description, one night: "1 night shown" (both singular forms)', async () => {
    const oneNight = weekReport({ nights: [{ date: '2026-11-02', status_class: 'counted', score: 80, asleep_minutes: 600, wake_count: 1, onset_clock: 450, wake_clock: 1110 }],
      summary: { ...weekReport().summary, onset_clock: { value: 450, n: 1, ready: true, spread: 20 }, wake_clock: { value: null, n: 1, ready: false } } });
    vi.spyOn(api, 'get').mockResolvedValue(oneNight);
    renderAs(FR_ADMIN, allWords(<Routes><Route path="/children/:id/reports" element={<SleepReport />} /></Routes>), { kids: [KID], route: '/children/kid-1/reports' });
    await ready();
    await flush();
    const descriptions = [...document.querySelectorAll('.report-drift desc')].map((el) => el.textContent);
    expect(descriptions[0]).toMatch(/^§ Typical time .*, .*\. 1 night shown\.$/);
    expect(descriptions[1]).toBe(`${M}1 night shown. Too few nights for a typical time.`);
    expect(document.body.textContent).not.toMatch(/\{[A-Za-z]+\}/);
  });
});

// ================================================================================================================ reads in French
describe('#1282 phase 2d-2: reads in French (the stub), the way a person would', () => {
  const routedReview = <Routes><Route path="/children/:id/review/:date" element={<NightReview />} /></Routes>;
  const frWait = (text) => waitFor(() => expect(document.body.textContent + [...document.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')).join(' ')).toContain(text));

  test('the child page\'s sleep card: the name in French\'s order, the band word spoken in French, and the vitals sentence', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ scope: 'last', night: { ...OK_NIGHT, score: SCORE, vitals: { hr: { avg: 82 } } } });
    renderAs(FR_ADMIN, wrapped(<SleepSummaryCard childId="kid-1" />), { kids: [KID] });
    // Wait for the SCORE, not the card's fixed wording: that is on screen while the night is still loading (#1350).
    await frWait('Score de sommeil 82');
    expect(screen.getByRole('button').getAttribute('aria-label')).toBe('Dernière nuit 10h 37m de sommeil. Voir le détail du sommeil. Score de sommeil 82, Bon. Fréquence cardiaque moyenne 82 (estimation du capteur)');
    expect(document.querySelector('.score-ring__word')).toHaveTextContent('Bon');
    expect(document.querySelector('.night__sleep-unit')).toHaveTextContent('de sommeil');
    expect(document.querySelector('.night__vitals')).toHaveTextContent('82 bpm en moyenne');
  });

  test('the sleep page\'s card: the button and its label, a count in French\'s own form (0 and 1 are "one"), and the part\'s name', async () => {
    const night = { status: 'ok', night_date: '2026-09-01', wake_count: 1, longest_stretch_minutes: 300, score: { ...SCORE, capped_by: 'duration' } };
    const { user } = renderAs(FR_ADMIN, wrapped(<SleepScoreCard night={night} />));
    await frWait('Pourquoi ce score ?');
    expect(screen.getByRole('button', { name: 'Score de sommeil 82, Bon. Pourquoi ce score ?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Pourquoi ce score/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Durée')).toBeInTheDocument();
    expect(dialog.textContent).toContain('1 réveil');
    expect(dialog.textContent).not.toContain('1 réveils');
    expect(within(dialog).getByText('Plafonné par la durée.')).toBeInTheDocument();
    // The sentence the stub does not have stays English, in the same sheet.
    expect(within(dialog).getByText('The night in numbers')).toBeInTheDocument();
  });

  test('the morning review: the title, the question with the child\'s name in French\'s place, the stepper in French, and a failure in French', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      child_id: 'c-1', night_date: '2026-08-28', settings: { key: 'k' },
      computed: { status: 'ok', onset_at: '2026-08-28 09:33:00', in_bed_at: null, wake_at: '2026-08-28 19:31:00' }, wake_range: null, review: null, transitions: [],
    });
    vi.spyOn(api, 'put').mockRejectedValue(new Error(''));
    const { user } = renderAs(FR_ADMIN, wrapped(routedReview), { kids: [{ id: 'c-1', name: 'Child A' }], route: '/children/c-1/review/2026-08-28' });
    // The question needs the night's data; the page title does not (#1350).
    await frWait('Levé à');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Votre nuit');
    expect(document.querySelector('.review-question')).toHaveTextContent(/^Levé à .* \?$/);
    await user.click(screen.getByRole('button', { name: 'Not quite' }));
    expect(document.querySelector('.review-question')).toHaveTextContent('À quelle heure Child A s’est-il levé ?');
    expect(screen.getByRole('button', { name: '5 minutes plus tôt' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enregistrement impossible.')).toBeInTheDocument();
  });

  test('the report page: the title, the arrows and the download, a count of nights in French\'s form (1 is "one", and so is 0)', async () => {
    const report = weekReport({ nights: [{ date: '2026-11-02', status_class: 'counted', score: 80, asleep_minutes: 600, wake_count: 1, onset_clock: 450, wake_clock: 1110 }],
      summary: { ...weekReport().summary, onset_clock: { value: 450, n: 1, ready: true }, wake_clock: { value: 1110, n: 1, ready: true } } });
    vi.spyOn(api, 'get').mockResolvedValue(report);
    renderAs(FR_ADMIN, wrapped(<Routes><Route path="/children/:id/reports" element={<SleepReport />} /></Routes>), { kids: [KID], route: '/children/kid-1/reports' });
    // The list of nights arrives with the report; the title is there before it (#1350).
    await frWait('Chaque nuit de cette semaine');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Rapport de sommeil');
    expect(screen.getByRole('button', { name: 'Semaine précédente' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Semaine suivante' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Télécharger le PDF' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Chaque nuit de cette semaine' })).toBeInTheDocument();
    expect([...document.querySelectorAll('.report-drift desc')][0]).toHaveTextContent(/^1 nuit, typiquement à /);
    // Not in the stub: English, in the same page.
    expect(screen.getByText('Night by night')).toBeInTheDocument();
  });

  test('Recompute: the menu item, a row name, and the compare sentence with the bold values where the translator put them', async () => {
    vi.spyOn(api, 'get').mockImplementation((url) => Promise.resolve(url.includes('?stored=1')
      ? { night: { night_date: '2026-08-28', onset_at: '2026-08-28 06:56:00', wake_at: '2026-08-28 19:20:00', asleep_minutes: 568, awake_minutes: 1, wake_count: 3 }, locked: false,
        contexts: { stored_state: 'ok', differs: true, stored: { camera_id: 'a', tz: 'UTC', window: { start: '19:00', end: '07:00' } }, current: { camera_id: 'b', tz: 'UTC', window: { start: '19:00', end: '07:00' } }, camera_names: { stored: 'Bed cam', current: 'Door cam' } } }
      : { night_date: '2026-08-28', onset_at: '2026-08-28 10:15:00', wake_at: '2026-08-28 19:20:00', asleep_minutes: 545, awake_minutes: 0, wake_count: 0 }));
    function Slot() {
      const [slot, setSlot] = useState(null);
      return <><div role="menu" ref={setSlot} /><RecomputeNight childId="c-1" date="2026-08-28" night={{ night_date: '2026-08-28', onset_at: '2026-08-28 10:15:00', wake_at: '2026-08-28 19:20:00', asleep_minutes: 545, awake_minutes: 0, wake_count: 0 }} fmtTime={(u) => String(u).slice(11, 16)} onRecomputed={() => {}} menuSlot={slot} /></>;
    }
    const { user } = renderAs(FR_ADMIN, wrapped(<Slot />));
    await user.click(await screen.findByRole('menuitem', { name: 'Recalculer cette nuit' }));
    const box = await screen.findByRole('dialog');
    expect(within(box).getByText('Endormi')).toBeInTheDocument();
    const compare = await waitFor(() => { const el = box.querySelector('.recompute-choice__help'); expect(el).not.toBeNull(); return el; });
    expect(compare).toHaveTextContent('Enregistré avec : Bed cam, 19:00–07:00, UTC. Maintenant : Door cam, 19:00–07:00, UTC.');
    // Only the camera differs, so only the camera is bold, wherever the translator put it.
    expect([...compare.querySelectorAll('strong')].map((el) => el.textContent)).toEqual(['Bed cam', 'Door cam']);
  });

  test('Update past nights: the undo result counts in French\'s form (0 and 1 are "one")', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ batch_id: 'b', undoable: true });
    vi.spyOn(api, 'post').mockResolvedValue({ restored: 0, skipped: { x: 1 } });
    const { user } = renderAs(FR_ADMIN, wrapped(<UpdatePastNights />));
    await user.click(await screen.findByRole('button', { name: 'Undo these changes' }));
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('0 nuit rétablie. 1 nuit a été laissée telle quelle.')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: 'Mettre à jour les nuits passées' }).length).toBeGreaterThan(0);
  });

  test('the strip, the report link, the review button and the badge', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ nights: [{ night_date: '2026-09-01', score: SCORE }] });
    renderAs(FR_ADMIN, wrapped(<><SleepNightStrip childId="kid-1" maxDate="2026-09-01" minDate="2026-08-30" selected="2026-09-01" onSelect={() => {}} /><ReportLink childId="kid-1" /><ReviewNightButton childId="kid-1" date="2026-09-01" /><ProtectedBadge /></>));
    await screen.findByRole('group', { name: 'Nuits récentes' });
    expect(screen.getByRole('link', { name: 'Rapports hebdomadaires et mensuels' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cette nuit est-elle juste ?' })).toBeInTheDocument();
    expect(screen.getByText('Protégé')).toBeInTheDocument();
    expect(screen.getAllByRole('button').some((b) => /, score 82$/.test(b.getAttribute('aria-label') ?? ''))).toBe(true);
  });
});

// ================================================================================================================ a phrase the language does not have
describe('#1282 phase 2d-2: a phrase the language does not have shows English, never the key or a blank', () => {
  test('the screens with a stub that has a handful of phrases', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ scope: 'last', night: { ...OK_NIGHT, score: SCORE } });
    const first = renderAs(FR_ADMIN, wrapped(<><SleepSummaryCard childId="kid-1" /><SleepScoreCard night={{ status: 'ok', night_date: '2026-09-01', score: SCORE }} /></>), { kids: [KID] });
    await waitFor(() => expect(document.documentElement.lang).toBe('fr'));
    await flush();
    expect(document.body.textContent).not.toMatch(/\b(sleepSummary|sleepScore|sleepScoreCard|nightStrip|reportLink|reviewNight|updatePast|recompute|nightReview|sleepReport|reportCharts|protected|audioLabel|nightView)\.[A-Za-z.]+/);
    expect(document.body.textContent).not.toMatch(/\{[A-Za-z]+\}/);
    first.unmount();
    vi.restoreAllMocks();
    vi.spyOn(api, 'get').mockResolvedValue(weekReport());
    renderAs(FR_ADMIN, wrapped(<Routes><Route path="/children/:id/reports" element={<SleepReport />} /></Routes>), { kids: [KID], route: '/children/kid-1/reports' });
    await screen.findByText('Night by night');
    expect(document.body.textContent).not.toMatch(/\b(sleepReport|reportCharts)\.[A-Za-z.]+/);
    expect(screen.queryByLabelText('sleepReport.length')).toBeNull();
  });
});

// ================================================================================================================ re-translates when the language arrives
describe('#1282 phase 2d-2: ★ a message the screen keeps re-translates when the language arrives (the message is set BEFORE the gate opens)', () => {
  test('the morning review: a failed load (a key), and a failed save (a key)', async () => {
    const routedReview = <Routes><Route path="/children/:id/review/:date" element={<NightReview />} /></Routes>;
    const g = gated();
    vi.spyOn(api, 'get').mockRejectedValue(new Error(''));
    renderAs(FR_ADMIN, wrapped(routedReview, { files: g.files }), { kids: [KID], route: '/children/kid-1/review/2026-08-28' });
    expect(await screen.findByText('Could not load that night')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText(`${M}Could not load that night`)).toBeInTheDocument();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    const g2 = gated();
    vi.spyOn(api, 'get').mockResolvedValue({ child_id: 'c', night_date: '2026-08-28', settings: { key: 'k' }, computed: { status: 'ok', wake_at: '2026-08-28 19:31:00' }, wake_range: null, review: null, transitions: [] });
    vi.spyOn(api, 'put').mockRejectedValue(new Error(''));
    const { user } = renderAs(FR_ADMIN, wrapped(routedReview, { files: g2.files }), { kids: [KID], route: '/children/kid-1/review/2026-08-28' });
    await user.click(await screen.findByRole('button', { name: 'That’s right' }));
    expect(await screen.findByText('Could not save')).toBeInTheDocument();
    await settle(g2);
    expect(await screen.findByText(`${M}Could not save`)).toBeInTheDocument();
  });

  test('the report page: an answer that could not be read (a key) and a PDF that could not be made (a key)', async () => {
    const reportPage = <Routes><Route path="/children/:id/reports" element={<SleepReport />} /></Routes>;
    const g = gated();
    vi.spyOn(api, 'get').mockResolvedValue({ not: 'a report' });
    renderAs(FR_ADMIN, wrapped(reportPage, { files: g.files }), { kids: [KID], route: '/children/kid-1/reports' });
    expect(await screen.findByText('The server sent an answer this page could not read.')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText(`${M}The server sent an answer this page could not read.`)).toBeInTheDocument();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    const g2 = gated();
    vi.spyOn(api, 'get').mockResolvedValue(weekReport());
    reportPdfBytes.mockRejectedValue(new Error('x'));
    const { user } = renderAs(FR_ADMIN, wrapped(reportPage, { files: g2.files }), { kids: [KID], route: '/children/kid-1/reports' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Download PDF' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t make the PDF. Try again.');
    await settle(g2);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(`${M}Couldn’t make the PDF. Try again.`));
  });

  test('Update past nights: a stale check (a key), and the undo notice (two counts, resolved where drawn)', async () => {
    const g = gated();
    vi.spyOn(api, 'get').mockResolvedValue(null);
    vi.spyOn(api, 'post').mockResolvedValueOnce({ preview: 'a'.repeat(64), changed: 1, children: [] }).mockRejectedValueOnce(new Error('Past nights changed since the check'));
    const { user } = renderAs(FR_ADMIN, wrapped(<UpdatePastNights />, { files: g.files }));
    await user.click(screen.getByRole('button', { name: 'Check what would change' }));
    await user.click(await screen.findByRole('button', { name: 'Update 1 night' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Past nights changed since the check. Check what would change again.');
    await settle(g);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(`${M}Past nights changed since the check. Check what would change again.`));
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    const g2 = gated();
    vi.spyOn(api, 'get').mockResolvedValue({ batch_id: 'b', undoable: true });
    vi.spyOn(api, 'post').mockResolvedValue({ restored: 2, skipped: { a: 1 } });
    const second = renderAs(FR_ADMIN, wrapped(<UpdatePastNights />, { files: g2.files }));
    await second.user.click(await screen.findByRole('button', { name: 'Undo these changes' }));
    await second.user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Restored 2 nights. 1 night was left as it is.')).toBeInTheDocument();
    await settle(g2);
    expect(await screen.findByText(`${M}Restored 2 nights. ${M}1 night was left as it is.`)).toBeInTheDocument();
  });

  test('Recompute: a read that failed (a key), and a removal that worked but could not refresh (a key with the reason as data)', async () => {
    function Slot() {
      const [slot, setSlot] = useState(null);
      return <><div role="menu" ref={setSlot} /><RecomputeNight childId="c-1" date="2026-08-28" night={{ night_date: '2026-08-28', onset_at: '2026-08-28 10:15:00', wake_at: '2026-08-28 19:20:00', asleep_minutes: 545 }} fmtTime={(u) => String(u)} onRecomputed={() => {}} menuSlot={slot} /></>;
    }
    const g = gated();
    vi.spyOn(api, 'get').mockRejectedValue(new Error(''));
    const first = renderAs(FR_ADMIN, wrapped(<Slot />, { files: g.files }));
    await first.user.click(await screen.findByRole('menuitem', { name: 'Recompute this night' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not read the saved summary for this night.');
    await settle(g);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(`${M}Could not read the saved summary for this night.`));
    first.unmount();
    vi.restoreAllMocks();
    const g2 = gated();
    vi.spyOn(api, 'get').mockImplementation((url) => {
      if (url.includes('?stored=1')) return Promise.resolve({ night: { night_date: '2026-08-28' }, locked: true });
      if (url.includes('/review/')) return Promise.resolve({ review: {} });
      return Promise.reject(new Error('net down'));
    });
    vi.spyOn(api, 'put').mockResolvedValue({});
    const second = renderAs(FR_ADMIN, wrapped(<Slot />, { files: g2.files }));
    await second.user.click(await screen.findByRole('menuitem', { name: 'Recompute this night' }));
    const box = await screen.findByRole('dialog');
    await second.user.click(within(box).getByRole('button', { name: 'Remove my correction' }));
    await second.user.click(within(box).getByRole('button', { name: 'Remove my correction' }));
    expect(await within(box).findByText('Your correction was removed, but this page could not refresh (net down). Close this and reload the page.')).toBeInTheDocument();
    await settle(g2);
    expect(await within(box).findByText(`${M}Your correction was removed, but this page could not refresh (net down). Close this and reload the page.`)).toBeInTheDocument();
  });
});

// ================================================================================================================ every phrase was reached
describe('#1282 phase 2d-2: ★ every phrase of these screens was reached by the tests above', () => {
  // A phrase no test can put on screen, with the reason. Each is a branch the data cannot reach from this component, and the test below
  // fails if one of these is reached after all (so the list cannot rot).
  const UNREACHABLE = {
    'nightReview.stepEarlier': 'its count is the constant STEP_MINUTES (5): the "one" form is for a language whose rule puts 5 there, and is read through the translator above',
    'nightReview.stepLater': 'its count is the constant STEP_MINUTES (5): the "one" form is for a language whose rule puts 5 there, and is read through the translator above',
  };
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // The English phrase as a pattern: every {placeholder} is anything (a value), the words around it must be on screen.
  const pattern = (phrase) => new RegExp(phrase.split(/\{[A-Za-z]+\}/).map(escape).join('[\\s\\S]*?'));
  const reached = (phrase) => { const re = pattern(squash(phrase)); return [...seen].some((text) => re.test(text)); };
  const forms = (value) => (typeof value === 'string' ? [value] : [value.one, value.other]);

  test('both halves of every two-way phrase, and both forms of every plural, are on a screen the walker looked at', () => {
    if (seen.size === 0) return; // this test alone (a filtered run): nothing was rendered before it
    const missing = [];
    for (const [key, value] of Object.entries(ENGLISH)) {
      if (!AREAS.test(key)) continue;
      forms(value).forEach((phrase, index) => {
        if (!reached(phrase)) missing.push(`${key}${typeof value === 'string' ? '' : index === 0 ? ' (one)' : ' (other)'}`);
      });
    }
    const unexpected = missing.filter((entry) => !Object.keys(UNREACHABLE).some((key) => entry.startsWith(key)));
    expect(unexpected.join(', ')).toBe('');
    // Nothing on the list is stale: every entry really is unreached (one count of exactly one is in the translator test, not on a screen).
    for (const key of Object.keys(UNREACHABLE)) expect(missing.some((entry) => entry.startsWith(key)), key).toBe(true);
  });
});

// ================================================================================================================ phase 6: the night summary
// The night summary's sentences follow the language (translations phase 6). These use the REAL French draft (src/locales/fr.json), not
// the stub above: the claim is that the summary reaches both screens through the real provider, in French for a French person and
// unchanged for an English one. The words themselves are held by nightSummaryWords.test.jsx and nightSummaryVoice.test.jsx.
describe('#1282 phase 6: the night summary reads French for a French person, and English for everyone else', () => {
  const withRealFrench = (ui) => wrapped(ui, { files: files(REAL_FRENCH) });
  const SUMMARY_FR = {
    headline: { key: 'typical' },
    observations: [
      { key: 'total_sleep_vs_usual', params: { minutes: 600, usual_minutes: 640, direction: 'less' } },
      { key: 'wake_ups', params: { count: 3 } },
    ],
    seed: 'child-a|2026-03-10',
  };
  const FRENCH_HEADLINES = REAL_FRENCH['summary.headline.typical'];
  const ENGLISH_HEADLINES = ENGLISH['summary.headline.typical'];
  const textOf = (variants) => (_content, element) => element?.children.length === 0 && variants.includes(element.textContent.trim());

  test('the child\'s card: the headline is one of the French variants, and the button\'s name says it', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ scope: 'last', night: { ...OK_NIGHT, score: SCORE, summary: SUMMARY_FR } });
    renderAs(FR_ADMIN, withRealFrench(<SleepSummaryCard childId="kid-1" />), { kids: [KID] });
    const headline = await screen.findByText(textOf(FRENCH_HEADLINES));
    expect(headline).toBeInTheDocument();
    expect(screen.getByRole('button').getAttribute('aria-label')).toContain(headline.textContent.trim().replace(/\.$/, ''));
    // None of the English variants is on screen.
    expect(screen.queryByText(textOf(ENGLISH_HEADLINES))).not.toBeInTheDocument();
  });

  test('the sleep page\'s card: the blurb is French (a comparison and a wake-up count, in French durations), the heading shows the time asleep', async () => {
    const { container } = renderAs(FR_ADMIN, withRealFrench(<SleepScoreCard night={{ status: 'ok', night_date: '2026-03-10', asleep_minutes: 600, score: SCORE, summary: SUMMARY_FR }} />));
    await waitFor(() => expect(container.querySelector('.sleep-night-card__blurb')?.textContent ?? '').toMatch(/réveils/));
    const blurb = container.querySelector('.sleep-night-card__blurb').textContent.replace(/ /g, ' ');
    // The heading says the time asleep, so the blurb says only the comparison, with the usual in the French form.
    expect(blurb).toMatch(/10 h 40 min/);
    expect(blurb).not.toMatch(/10 h 0 min/);
    expect(blurb).toMatch(/3 réveils|réveils.*3/);
    expect(blurb).not.toMatch(/\b(wake-ups|asleep|usual)\b/i);
  });

  test('an English person is unchanged: the English sentences, even with the French files available', async () => {
    const { container } = renderAs(ADMIN, withRealFrench(<SleepScoreCard night={{ status: 'ok', night_date: '2026-03-10', asleep_minutes: 600, score: SCORE, summary: SUMMARY_FR }} />));
    await waitFor(() => expect(container.querySelector('.sleep-night-card__blurb')?.textContent ?? '').toMatch(/wake-ups/));
    const blurb = container.querySelector('.sleep-night-card__blurb').textContent;
    expect(blurb).toMatch(/usual 10h 40m/);
    expect(blurb).toMatch(/3 wake-ups/);
    expect(blurb).not.toMatch(/réveils/);
  });
});
