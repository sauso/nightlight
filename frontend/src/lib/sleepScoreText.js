// The words for the sleep score (sleep score plan, phase 2). The server sends KEYS (a band, a component, a reason);
// this file is the only place that turns them into text, for the child's card (SleepSummaryCard.jsx) and the sleep
// detail page (SleepScoreCard.jsx). Pure functions, so they are tested without rendering anything.
//
// THREE RULES, each of them a decision and not an accident:
//   1. DESCRIPTIVE ONLY. Nothing here gives advice, names a cause, or mentions sleep stages (no REM, deep or light
//      sleep): the score is an estimate from a camera and a microphone, and docs/sleep-tracking.md says the same.
//   2. AN UNKNOWN KEY NEVER THROWS. A tab left open across a deploy can be handed a reason or a component this build
//      has never heard of. Every lookup has a neutral fallback, and an unknown component is skipped by the caller
//      (componentName returns null), so an older page keeps working against a newer server.
//   3. NO NUMBER FROM THE FORMULA IS REPEATED HERE (the 40-point cap, the 7 nights, the 15 minutes). Those live in
//      the server's SCORE_CONFIG and the docs; a retuned formula must not leave this wording stating the old value.
//
// Nothing here assumes a locale, a clock format or a timezone: durations are plain minutes, and the one clock time
// (consistency) goes through lib/homeTime.js like every other time on these screens.

import { formatInZone, resolveZone, zonesDiffer, TIME, ENGLISH_DISPLAY } from './homeTime.js';
import { createTranslator, ENGLISH, tk } from './i18n.js';
import { durationText } from './timeWords.js';
import { formatDecimal } from './numberWords.js';

// THE WORDS (#1282, translations phase 2d-2). Every function here that returns words takes the translator as an OPTIONAL last
// argument and answers English without one, exactly as lib/cameraStatus.js did. That is what lets the report and its PDF (reportFormat.js,
// reportLayout.js) call bandWord / scoreLabel with the translator they were handed (phase 7: the page's, or English for a language the
// PDF cannot print), while the screens pass the `t` they got from useT(). A key is held in the data tables below (tk(), so the key guard can see it) and turned into words where
// the answer is given, never at module load: a language that arrives after this file was imported still reaches it.
// Lookups use Object.hasOwn: a server key such as "constructor" must read as unknown (rule 2 below), and a plain `table[key]`
// answers Object's own function for it.
const english = createTranslator(ENGLISH);
const known = (table, key) => typeof key === 'string' && Object.hasOwn(table, key);

// The night's score object when it carries a NUMBER, else null. The one test for "is there a ring to draw":
// `score` absent (the child's "Show sleep score" switch is off), `null` (scoring failed on the server) and
// `{ score: null, reason }` (no score for this night, with the reason) all have no ring.
export function scoreOf(night) {
  const s = night?.score;
  return s && typeof s === 'object' && typeof s.score === 'number' && Number.isFinite(s.score) ? s : null;
}
// The score the night card draws, and therefore the one whose "Why this score?" sheet exists: none while the night is
// still in progress, whatever a stale response carries. SleepDetail decides whether the page keeps its own facts grid
// with THIS same function, so the grid shows exactly when the card has no sheet to hold those facts.
export function sheetScoreOf(night) {
  return night?.in_progress ? null : scoreOf(night);
}

// The server's band key, worded. Under the lowest band the server sends null and the number stands alone.
const BAND_WORDS = { great: tk('sleepScore.band.great'), good: tk('sleepScore.band.good'), fair: tk('sleepScore.band.fair') };

// The band word, or null. ⚠️ Never on an early estimate, whatever `band` says: until the child has a usual of their
// own the score is measured against an age figure of a different quantity (sleepScore.js AGE_NIGHT_SLEEP_HOURS), and
// a word would claim more than that supports. The server already sends `band: null` then; this is the second lock.
// The WORD is only ever read from the band key: which band a score is in is decided from the number (bandOf), never from this text.
export function bandWord(score, t = english) {
  if (!score || score.early_estimate) return null;
  return known(BAND_WORDS, score.band) ? t(BAND_WORDS[score.band]) : null;
}

// The band as a COLOUR key for the ring: 'great' | 'good' | 'fair' | 'low' | 'early', or null for "no colour".
// (index.css: --band-<key> and --band-<key>-ring; docs/design-language.md, "Band colours".)
//   - 'early' for an early estimate, whatever `band` says (the same second lock as bandWord): the ring goes neutral and
//     its track dashed, so a provisional number does not look like a verdict.
//   - the server's own band key when it is great, good or fair. The 85/70/55 edges live ONLY in the server's
//     SCORE_CONFIG.bands; they are deliberately NOT repeated here, so a retuned server cannot leave the colours
//     disagreeing with the word beside the ring.
//   - 'low' when the server sent `band: null` for a numeric score: that IS the server's "under the lowest edge, the
//     number stands alone", and it gets a colour of its own (a soft rose, not red) while still having no word.
//   - null for a band key this build does not know (a newer server that added one) and for no number at all. Guessing
//     'low' for an unknown key would colour a possibly GOOD night rose; null keeps today's neutral periwinkle ring, and
//     the number and the server's words still say how the night went. Same rule as the unknown reason keys above.
const COLOUR_BANDS = ['great', 'good', 'fair'];
// The server's SCORE_CONFIG.bands uses these edges. A factor has no band key in the response, so the sheet
// mirrors them here in one place; changing the server edges requires changing this tested display mapping too.
export const FACTOR_BAND_EDGES = Object.freeze({ great: 85, good: 70, fair: 55 });
// A factor score is 0 to 100 by construction (sleepScore.js curveAt). A value outside it can only be a newer or
// faulty server, so what is printed and what picks the band is held inside the range rather than showing "101/100".
// Null for anything that is not a finite number (the factor then reads as not counted).
export function clampFactorScore(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, value));
}
export function bandOfValue(value) {
  value = clampFactorScore(value);
  if (value == null) return null;
  if (value >= FACTOR_BAND_EDGES.great) return 'great';
  if (value >= FACTOR_BAND_EDGES.good) return 'good';
  if (value >= FACTOR_BAND_EDGES.fair) return 'fair';
  return 'low';
}
export function bandOf(score) {
  if (!score || typeof score.score !== 'number' || !Number.isFinite(score.score)) return null;
  if (score.early_estimate) return 'early';
  if (COLOUR_BANDS.includes(score.band)) return score.band;
  return score.band === null ? 'low' : null;
}

// What sits beside the number: the band word, "Early estimate", or nothing.
export function scoreQualifier(score, t = english) {
  if (!score) return null;
  if (score.early_estimate) return t('sleepScore.earlyEstimate');
  return bandWord(score, t);
}

// The score as one spoken phrase, for an aria-label: "82, Good", "64, early estimate", or "48". The number goes in as a
// placeholder (a number is formatting: phase 3), and the bare number stays a bare number, as it was.
export function scoreLabel(score, t = english) {
  if (!score) return '';
  const n = Math.round(score.score);
  if (score.early_estimate) return t('sleepScore.spoken.early', { score: n });
  const word = bandWord(score, t);
  return word ? t('sleepScore.spoken.band', { score: n, band: word }) : String(n);
}

// --- units ---------------------------------------------------------------------------------------------------------

// Minutes as "10h 5m" / "45m": the same form the two sleep screens already print (fmtDur in SleepDetail.jsx and
// SleepSummaryCard.jsx). Rounded first, because a usual is a median and can be a half minute.
export function minutesText(min, t = english) {
  if (typeof min !== 'number' || !Number.isFinite(min)) return null;
  return durationText(t, Math.max(0, Math.round(min)));
}

const percentText = (frac) => (typeof frac === 'number' && Number.isFinite(frac) ? `${Math.round(frac * 100)}%` : null);
const oneDecimal = (v, display) => (typeof v === 'number' && Number.isFinite(v) ? formatDecimal(v, 1, display) : null);

// A clock time the server sends as minutes since 12:00 noon (so an evening and the next morning sit on one line:
// 19:30 is 450, 07:00 is 1140). It is already a WALL-CLOCK time in the timezone the night was measured in, so it is
// printed as it is (built in UTC and formatted in UTC: no zone can move it), in the viewer's own 12 or 24 hour form.
export function clockText(minutesSinceNoon, display = ENGLISH_DISPLAY) {
  if (typeof minutesSinceNoon !== 'number' || !Number.isFinite(minutesSinceNoon)) return null;
  const d = new Date(Date.UTC(2000, 0, 1, 12, 0) + Math.round(minutesSinceNoon) * 60000);
  return formatInZone(d, 'UTC', TIME, false, display) || null;
}

// --- the five parts ------------------------------------------------------------------------------------------------

const COMPONENT_NAMES = {
  duration: tk('sleepScore.component.duration'),
  continuity: tk('sleepScore.component.continuity'),
  settling: tk('sleepScore.component.settling'),
  restlessness: tk('sleepScore.component.restlessness'),
  consistency: tk('sleepScore.component.consistency'),
};

// The part's name, or null for one this build does not know: the breakdown skips it (rule 2 above).
export const componentName = (key, t = english) => (known(COMPONENT_NAMES, key) ? t(COMPONENT_NAMES[key]) : null);

// The smaller figures inside continuity and consistency, named for a "not counted" line. Each name is written as it STARTS a
// sentence ("Share of the night asleep not counted: ..."), because that is the only place it is used: it used to be lower-cased
// text with its first letter raised in code, and a translator cannot reach a transformation done in code.
const TERM_NAMES = {
  efficiency: tk('sleepScore.term.efficiency'),
  longest_share: tk('sleepScore.term.longestShare'),
  wake_count: tk('sleepScore.term.wakeCount'),
  onset: tk('sleepScore.term.onset'),
  wake: tk('sleepScore.term.wake'),
};

// Why a part (or one figure inside it) is not in the score. Keys are sleepScore.js's `reason` values.
const UNAVAILABLE = {
  no_in_bed: tk('sleepScore.unavailable.noInBed'),
  in_bed_hidden: tk('sleepScore.unavailable.inBedHidden'),
  no_baseline: tk('sleepScore.unavailable.noBaseline'),
  missing: tk('sleepScore.unavailable.missing'),
  span_corrected: tk('sleepScore.unavailable.spanCorrected'),
  unwatched: tk('sleepScore.unavailable.unwatched'),
  no_timezone: tk('sleepScore.unavailable.noTimezone'),
  wake_unconfirmed: tk('sleepScore.unavailable.wakeUnconfirmed'),
};
// The same reasons as they read INSIDE a "not counted" line (lower case, no full stop). They used to be derived from the sentences
// above by lower-casing the first letter and cutting the full stop; written out, a translator words each one for its place.
// `no_baseline` is not here: droppedTerms never reports it (see there). An unknown reason reads as the fallback, as above.
const UNAVAILABLE_INLINE_FALLBACK = tk('sleepScore.unavailableInline.fallback');
const UNAVAILABLE_INLINE = {
  no_in_bed: tk('sleepScore.unavailableInline.noInBed'),
  in_bed_hidden: tk('sleepScore.unavailableInline.inBedHidden'),
  missing: tk('sleepScore.unavailableInline.missing'),
  span_corrected: tk('sleepScore.unavailableInline.spanCorrected'),
  unwatched: tk('sleepScore.unavailableInline.unwatched'),
  no_timezone: tk('sleepScore.unavailableInline.noTimezone'),
  wake_unconfirmed: tk('sleepScore.unavailableInline.wakeUnconfirmed'),
};
// Exported ONLY for the test that asserts a line never falls back: it is the English text of 'sleepScore.unavailable.fallback'
// (the tests that import it run in English). Nothing in the app reads it; unavailableText answers through t().
const FALLBACK_KEY = tk('sleepScore.unavailable.fallback');
export const UNAVAILABLE_FALLBACK = english(FALLBACK_KEY);
// WHY `asTranslator`: these two are passed point-free (`reasons.map(unavailableText)`), which hands the array INDEX over as the second
// argument; anything that is not a function there is "no translator", i.e. English (found by the existing sleepScore tests, which
// must keep passing unmodified).
const asTranslator = (t) => (typeof t === 'function' ? t : english);
export const unavailableText = (reason, t) => asTranslator(t)(known(UNAVAILABLE, reason) ? UNAVAILABLE[reason] : FALLBACK_KEY);

// Why a night has no score at all. Keys are scoreNight's no-score `reason` values. An unknown one gets no sentence:
// the caller still says "No score yet".
const NO_SCORE = {
  in_progress: tk('sleepScore.noScore.inProgress'),
  not_ok: tk('sleepScore.noScore.notOk'),
  promoted_from_empty: tk('sleepScore.noScore.promotedFromEmpty'),
  no_sleep_measured: tk('sleepScore.noScore.noSleepMeasured'),
  no_duration_reference: tk('sleepScore.noScore.noDurationReference'),
  under_12_months_no_baseline: tk('sleepScore.noScore.under12Months'),
};
export const noScoreText = (reason, t) => (known(NO_SCORE, reason) ? asTranslator(t)(NO_SCORE[reason]) : '');

// A night that is still going has no score and no whole-night summary YET, and the cards say WHEN they arrive instead of
// "No score yet" (UI refresh PR H, the approved design): "Score and night summary after 7:00 AM". The time is the END OF THE
// NIGHT WINDOW in the app's configured zone (home time, never the browser's: docs/design-language.md), because that is when
// the night stops changing; the server may still recheck it for a few hours after (SleepScoreCard's "may still change" note).
//
// `night` is the night object of either card. Null unless the night is in progress, carries a score OBJECT (so the child's
// "Show sleep score" switch being off stays silent: promising a score that will never be shown would be a lie) and has a
// readable window end. The callers fall back to what they said before when this is null, so an older server or a night
// without a window end changes nothing.
export function pendingNightText(night, zone, t = english, display = ENGLISH_DISPLAY) {
  if (!night?.in_progress) return null;
  if (!night.score || typeof night.score !== 'object') return null;
  const s = night.window_end;
  if (typeof s !== 'string' || !s) return null;
  const d = new Date(`${s.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return null;
  // The short zone name rides along when this device sits in another zone than the home one, like every other time of day
  // (useHomeTime): "after 7:00 AM GMT+10" says WHICH 7:00 to someone looking at the card from abroad.
  const home = resolveZone(zone);
  const at = formatInZone(d, home, TIME, zonesDiffer(home), display);
  return at ? t('sleepScore.pendingAfter', { time: at }) : null;
}

// One part's own figures in human units: what was measured and, where there is one, the child's usual.
// '' when there is nothing sensible to say (an unknown part, a missing value): the bar and its score still show.
export function componentDetail(c, t = english, display = ENGLISH_DISPLAY) {
  if (!c || typeof c !== 'object') return '';
  // "<figures>. Usual: <usual>." is ONE sentence per part, written twice (with and without a usual) so a translator words each as
  // a whole, not "<figures>." plus a tail we bolt on. `usual` is already formatted (a duration, a percentage, a number: phase 3).
  switch (c.key) {
    case 'duration': {
      const value = minutesText(c.value, t);
      if (!value) return '';
      // WHICH comparison it was (sleepScore.js `basis`): minutes asleep against the child's usual minutes asleep,
      // or, before there is a usual, the whole span against a published figure for the child's age.
      if (c.basis === 'span_vs_age') {
        const ref = minutesText(c.usual, t);
        return ref
          ? t('sleepScore.detail.duration.spanVsAgeRef', { value, ref })
          : t('sleepScore.detail.duration.spanVsAge', { value });
      }
      if (c.basis === 'asleep_vs_usual') {
        const usual = minutesText(c.usual, t);
        return usual ? t('sleepScore.detail.duration.asleepUsual', { value, usual }) : t('sleepScore.detail.duration.asleep', { value });
      }
      return t('sleepScore.detail.valueOnly', { value });
    }
    case 'continuity': {
      const value = percentText(c.value);
      if (!value) return t('sleepScore.detail.continuity.tail');
      const usual = percentText(c.usual);
      return usual ? t('sleepScore.detail.continuity.fullUsual', { value, usual }) : t('sleepScore.detail.continuity.full', { value });
    }
    case 'settling': {
      const value = minutesText(c.value, t);
      if (!value) return '';
      const usual = minutesText(c.usual, t);
      return usual ? t('sleepScore.detail.settling.usual', { value, usual }) : t('sleepScore.detail.settling.plain', { value });
    }
    case 'restlessness': {
      const value = oneDecimal(c.value, display);
      if (!value) return '';
      const usual = oneDecimal(c.usual, display);
      return usual ? t('sleepScore.detail.restlessness.usual', { value, usual }) : t('sleepScore.detail.restlessness.plain', { value });
    }
    case 'consistency': {
      const terms = Array.isArray(c.terms) ? c.terms : [];
      // Each line is a whole sentence (with and without the child's usual time); the two lines are then side by side.
      const line = (key, plainKey, usualKey) => {
        const term = terms.find((x) => x && x.key === key && x.available);
        const at = term ? clockText(term.value, display) : null;
        if (!at) return '';
        const u = clockText(term.usual, display);
        return u ? t(usualKey, { time: at, usual: u }) : t(plainKey, { time: at });
      };
      return [
        line('onset', tk('sleepScore.detail.consistency.onset'), tk('sleepScore.detail.consistency.onsetUsual')),
        line('wake', tk('sleepScore.detail.consistency.wake'), tk('sleepScore.detail.consistency.wakeUsual')),
      ].filter(Boolean).join(' ');
    }
    default:
      return '';
  }
}

// The figures INSIDE an available part that were left out, each with its reason: "Longest stretch not counted: …".
// Only known terms; `no_baseline` on a term of a part that still scored is not worth a line of its own.
export function droppedTerms(c, t = english) {
  if (!c || !c.available || !Array.isArray(c.terms)) return [];
  return c.terms
    .filter((term) => term && term.available === false && known(TERM_NAMES, term.key) && term.reason !== 'no_baseline')
    .map((term) => t('sleepScore.dropped', {
      term: t(TERM_NAMES[term.key]),
      reason: t(known(UNAVAILABLE_INLINE, term.reason) ? UNAVAILABLE_INLINE[term.reason] : UNAVAILABLE_INLINE_FALLBACK),
    }));
}

// Why a score is marked low confidence, as one sentence. Unknown reasons are left out; with none known the
// sentence is still said, without a list. The reasons are phrases of their own, listed between semicolons (the separator is a
// phrase too, so a language can use its own list punctuation).
export function lowConfidenceText(score, t = english) {
  if (!score || !score.low_confidence) return '';
  const reasons = Array.isArray(score.low_confidence_reasons) ? score.low_confidence_reasons : [];
  const unwatched = minutesText(score.unwatched_minutes, t);
  const parts = [];
  if (reasons.includes('low_coverage')) parts.push(t('sleepScore.lowConfidence.lowCoverage'));
  if (reasons.includes('unwatched')) parts.push(unwatched ? t('sleepScore.lowConfidence.unwatchedMinutes', { minutes: unwatched }) : t('sleepScore.lowConfidence.unwatchedSome'));
  if (reasons.includes('wake_unconfirmed')) parts.push(t('sleepScore.lowConfidence.wakeUnconfirmed'));
  return parts.length ? t('sleepScore.lowConfidence.sentence', { parts: parts.join(t('sleepScore.lowConfidence.separator')) }) : t('sleepScore.lowConfidence.generic');
}

// The line for a capped score, naming the part. '' when nothing capped it or the part is not one this build knows. One whole
// sentence per part (it used to lower-case the part's name into a shared sentence, which a language with its own capital letters
// and genders cannot use).
const CAPPED = {
  duration: tk('sleepScore.capped.duration'),
  continuity: tk('sleepScore.capped.continuity'),
  settling: tk('sleepScore.capped.settling'),
  restlessness: tk('sleepScore.capped.restlessness'),
  consistency: tk('sleepScore.capped.consistency'),
};
export function cappedText(score, t = english) {
  return score && known(CAPPED, score.capped_by) ? t(CAPPED[score.capped_by]) : '';
}
