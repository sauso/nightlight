// ★ THE NIGHT SUMMARY'S SENTENCES (sleep score plan, phase 3, Design 5; the words moved into the word files in translations
// phase 6, issue #1282). The server (backend/src/lib/nightSummary.js) picks WHICH facts to say, as keys and raw parameters; this
// file is the only place that turns them into sentences, for the sleep detail page (SleepScoreCard.jsx) and the child's card
// (SleepSummaryCard.jsx). Pure functions, so the whole library is tested without rendering anything
// (test/nightSummaryPhrases.test.jsx, which runs EVERY variant of EVERY key through the guardrails below, and
// test/nightSummaryWords.test.jsx, which holds every language's file to the same shape).
//
// WHERE THE WORDS ARE. Not here: in the word files, `summary.headline.<key>`, `summary.<key>.<group>` and `summary.blurb.<name>`
// (src/locales/en.json is the reference, one file per language beside it). A value is a LIST of 2 to 4 variants, or, for a
// group that names a number of wake-ups, a plural object of such lists ({ one, other } in English; French adds many, Polish
// few and many). This file keeps the SHAPE (which keys exist, which groups each has, which parameter picks the group) and
// the formatting; it never holds a sentence. How a translator adds a language: docs/translating.md, "How the night summary
// is translated".
//
// THE VOICE, in every language (each part a decision and not an accident; the per-language banned-word list that holds a
// translation to it is frontend/test/voice/<code>.json, and a native reader signs that list):
//   1. DESCRIPTIVE ONLY. What was measured, and how it compares with this child's own recent nights. Never a cause,
//      advice, a diagnosis, praise or blame, and never a sleep stage (no REM, deep or light sleep): the score and the
//      summary come from a camera and a microphone, and docs/sleep-tracking.md says so.
//   2. Calm, short, past tense, one sentence under about 90 characters, no emoji, no exclamation marks. Never a pronoun for the
//      child (in English "they", "them", "their" and the rest; the guardrail tests ban each language's own) and never a name: the page knows the child's name and no default phrase needs it (`childName` is accepted
//      and filled into a `{childName}` token should a phrase ever want it). The bed is "bed", never crib or cot.
//   3. A PLURAL NEVER READS WRONG. A count of 0 gets its own group (`none`), where the noun is part of the sentence, a count of
//      1 or more goes through the language's own plural rule (group `count`), and a comparison puts the number last
//      ("...than usual: 3"), so "1 wake-ups" cannot be built.
//
// HOW A SENTENCE IS CHOSEN. Each key has 2 to 4 variants per group. The variant is `hash(seed + key) % variants.length`
// with a small fixed string hash: no randomness, no clock. The server's `seed` is (child, night date), so the wording
// for a night is the same on every render and every refetch, differs between nights, and a phrase added to the library
// later changes the wording only for the keys it was added to. (A language with a different NUMBER of variants for a key
// picks a different one for the same night, which is fine: the pick is per language, and English is unchanged.) An UNKNOWN key (a tab left open across a deploy of a
// newer server) is skipped without a sound; an unknown or missing headline falls back to the neutral line; a parameter
// that cannot be formatted drops that one observation. Nothing here ever throws on server data.
//
// Nothing here assumes a locale, a timezone, a clock format or a temperature unit: times go through lib/homeTime.js in
// the HOME zone and the viewer's own 12 or 24 hour form (as every other sleep screen does), temperatures arrive as
// degrees Celsius and are shown in the household's unit (`settings.temp_unit`), durations are "7h 30m" (the language's own form).
// KNOWN LIMIT: `°C`/`°F` and `N%` keep ONE shape in every language (French writes "20 °C" and "50 %"), and digits are Latin.

import { formatInZone, TIME } from './homeTime.js';
import { minutesText } from './sleepScoreText.js';
import { createTranslator, ENGLISH } from './i18n.js';

// --- the shape ---------------------------------------------------------------------------------------------------------
// WHY THE SHAPE STAYS IN CODE and not in the word files: a translator may write words, never the structure. Which keys the
// server can send, which groups a key has and which parameter picks the group are decisions about the SERVER's facts, so they
// are held here and by a test against the server's own table (backend/src/lib/nightSummaryKeys.js); a word file that invented
// a group would be dead text, and one that lacked a group would be caught by test/nightSummaryWords.test.jsx.
//
// An entry is { by: null, groups: ['all'] } or { by: '<selector>', groups: [...] } where the selector (PHRASE_SELECTORS)
// names the group a night's params fall in. Placeholders in a sentence are {param} names the server declares for that key
// (backend/src/lib/nightSummaryKeys.js); the tests fail on any other.
const ALL = Object.freeze({ by: null, groups: Object.freeze(['all']) });
const COMPARE = Object.freeze({ by: 'direction', groups: Object.freeze(['more', 'less', 'about_the_same']) });
// WHY `none` AND NOT `zero`: `zero` is also a CLDR plural category (Arabic has one), and a word file reads its plural objects by
// category name, so a group called `zero` beside plural forms would be two different things under one name. `none` is the
// night with no wake-ups at all: its own sentence, not a plural form ("No wake-ups were counted" is not "0 wake-ups").
const COUNT = Object.freeze({ by: 'count', groups: Object.freeze(['none', 'count']) });

export const SHAPE = Object.freeze({
  // "Settled" and "typical" say how the night held together, not how many wake-ups there were: a count that is
  // ordinary in one room (the score's curves were tuned on two cameras in one house) is not "few" in another.
  // HEADLINES ARE SHORT ON PURPOSE (under 40 characters in every language, held by test/nightSummaryVoice.test.jsx): on the
  // child's card one line is all there is, and beside the score ring on a 375px screen about 35 characters fit before it is
  // cut with an ellipsis. `neutral_*` (no score, or a night the score cannot judge: too little of it was watched, times
  // entered by hand): only a plain line, never a judgement.
  headline: Object.freeze({
    settled: ALL, typical: ALL, mixed: ALL, unsettled: ALL, neutral_last_night: ALL, neutral_so_far: ALL,
  }),
  observation: Object.freeze({
    total_sleep: ALL,
    total_sleep_vs_usual: COMPARE,
    // `none` says COUNTED, in every language and variant: see wake_ups_so_far below.
    wake_ups: COUNT,
    wake_ups_vs_usual: COMPARE,
    longest_stretch: ALL,
    // The server compares the stretch's SHARE of the night with the child's usual share (the score's own measure), so the
    // sentences say "share of the night": a shorter stretch in a shorter night can be a larger share (Codex review of PR #1052).
    longest_stretch_vs_usual: COMPARE,
    settling_time: ALL,
    // `{count}` beside a noun is safe ONLY where the server guarantees a plural: wake_clustering.count >= the cluster's
    // min_wakes (>= 2), and room_activity_near_wakes' noun follows `wakes`, which is always >= 2 (`count` may be 1 and sits
    // before "of the N wake-ups"). A key whose count can be 1 uses the `count` group (a plural object) instead.
    wake_clustering: ALL,
    room_activity_near_wakes: ALL,
    // `single`: the two ends read the same once rounded to a whole degree: one figure, not "between 20° and 20°".
    temperature_range: Object.freeze({ by: 'temperature', groups: Object.freeze(['range', 'single']) }),
    reduced_coverage: Object.freeze({ by: 'unwatched', groups: Object.freeze(['without_unwatched', 'with_unwatched']) }),
    building_baseline: ALL,
    no_sleep_detected: ALL,
    times_entered_by_hand: ALL,
    sleep_span: ALL,
    nobody_in_bed: ALL,
    // A night still in progress (phase 4): "so far" in every variant, because the figure is not final, and descriptive
    // only, because half a night is not a night to compare. No "overnight" (the night is still going) and no "usual".
    total_sleep_so_far: ALL,
    // COUNTED, in every `none` variant: a wake-up in progress right now is not counted until it ends, so "no wake-ups so far"
    // could sit beside "awake since 2:10 AM" and contradict it.
    wake_ups_so_far: COUNT,
    longest_stretch_so_far: ALL,
  }),
  // The sleep page joins the two related end-of-night measurements into one sentence (stretch_settle*), and, when the
  // heading beside it already shows the time asleep, says only the comparison without restating the figure (usual_*; owner
  // review of PR #1063: the same minutes twice in a row read as a stutter). Used only when the caller says the duration is on
  // screen (opts.durationShown). Unpaired facts keep their ordinary sentences, so a newer server or a partial night never
  // produces a broken clause.
  blurb: Object.freeze({
    stretch_settle: ALL,
    stretch_settle_more: ALL,
    stretch_settle_less: ALL,
    stretch_settle_about_the_same: ALL,
    usual_more: ALL,
    usual_less: ALL,
    usual_about_the_same: ALL,
  }),
});

// The word-file key of one group of one entry. An observation's `all` group is `summary.<key>.all`, so every key has the same
// shape (no key is sometimes a list and sometimes a set of groups); a headline and a blurb sentence have no group.
export function phraseKey(kind, key, group = 'all') {
  if (kind === 'headline') return `summary.headline.${key}`;
  if (kind === 'blurb') return `summary.blurb.${key}`;
  return `summary.${key}.${group}`;
}

// What a person with no translator sees (a caller that has not been given the app's `t`): English, built once.
const ENGLISH_T = createTranslator(ENGLISH);
// A translator that can answer a list of variants. Anything else a caller hands in (a plain function from an old test, a
// non-function) is ignored and English is used, so a render never throws on the words.
const translatorOf = (opts) => (typeof opts?.t?.variants === 'function' ? opts.t : ENGLISH_T);

// --- formatting ------------------------------------------------------------------------------------------------------

// 'YYYY-MM-DD HH:MM:SS' (UTC, as the database stores it) -> a Date, or null.
function utcDate(s) {
  if (typeof s !== 'string' || !s) return null;
  const d = new Date(`${s.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}
const wholeNumber = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v)) : null);
// A UTC time as the clock reads in the home zone, in the language's own form (`o.display`, English when absent), with the
// zone named when the caller says the device is elsewhere (`o.zoneLabel`, #1384: this file never asks the device itself).
const timeText = (v, o) => { const d = utcDate(v); return d ? formatInZone(d, o?.zone, TIME, o?.zoneLabel === true, o?.display) || null : null; };
// A duration in the language's own form (`o.t`, English when absent: minutesText's own default).
const durationText = (v, o) => minutesText(v, typeof o?.t === 'function' ? o.t : undefined);

// Every parameter the server can send, but `direction` (which picks a group and is never printed), and how it reads.
// `opts`: { zone, zoneLabel, tempUnit, t, display }. A formatter returns null for a value it cannot read; the observation is then dropped.
export const PARAM_FORMATTERS = Object.freeze({
  minutes: durationText,
  usual_minutes: durationText,
  unwatched_minutes: durationText,
  count: wholeNumber,
  usual_count: wholeNumber, // a usual is a median and can be 1.5: "about 2" is as exact as a camera's count is
  wakes: wholeNumber,
  from_at: timeText,
  to_at: timeText,
  onset_at: timeText,
  wake_at: timeText,
  // Degrees Celsius in, the household's unit out, a whole degree: a room reading to a tenth of a degree says more
  // than the sensor knows, and a sentence is not a chart (the detail page's climate track shows the tenths).
  min_c: (v, o) => temperatureText(v, o?.tempUnit),
  max_c: (v, o) => temperatureText(v, o?.tempUnit),
  coverage_percent: (v) => (typeof v === 'number' && Number.isFinite(v) ? `${Math.round(v)}%` : null),
});

function temperatureText(celsius, unit) {
  if (typeof celsius !== 'number' || !Number.isFinite(celsius)) return null;
  const f = unit === 'F';
  return `${Math.round(f ? (celsius * 9) / 5 + 32 : celsius)}°${f ? 'F' : 'C'}`;
}

// Which group of an entry a night's params fall in. `text` is the formatted params (so "the same once rounded" is
// decided on what is printed). Returns a group name; a name the entry does not have drops the observation.
// `count`: 0 is its own group (`none`), anything else is `count`, whose sentence is then chosen by the LANGUAGE's plural rule
// (see pluralCount): the selector says nothing about one or many, because that is not the same split in every language.
export const PHRASE_SELECTORS = Object.freeze({
  direction: (params) => params.direction,
  count: (params) => (params.count === 0 ? 'none' : 'count'),
  temperature: (_params, text) => (text.min_c === text.max_c ? 'single' : 'range'),
  unwatched: (params) => (params.unwatched_minutes > 0 ? 'with_unwatched' : 'without_unwatched'),
});

// The number the plural rule is asked about for the `count` group. The server only sends a whole number of wake-ups, 0 or
// more, and 0 never gets here. But a count that is NOT a whole number >= 1 (negative, 1.5, NaN, a string: no server sends
// one, yet it used to print as the `other` sentence and must go on doing so) would be read by Intl.PluralRules by the
// language's own rule: English reads -1 as `one`, French reads 1.5 and 0.5 as `one`. Asking about 2 instead picks the plural
// sentence ("other" in English, French and every language that has one) while the real number is still the one printed. A
// language with several plural forms (Polish: 2 is `few`) still gets a sentence for a number it can say. Pinned by
// test/nightSummaryPhrases.test.jsx ("a count that is not a whole number"). Exported so test/nightSummaryWords.test.jsx can ask
// every language's file for the sentence this number selects, including the ones the formatter drops before they get here (NaN).
export const pluralCount = (count) => (Number.isInteger(count) && count >= 1 ? count : 2);

// --- choosing ------------------------------------------------------------------------------------------------------------

// FNV-1a, 32 bit, over the UTF-16 code units: small, fixed, and the same in every browser. Not for security.
function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// The index of the variant for this night and key: a pure function of its inputs, so the wording never changes
// between renders. The key is part of the hash so two observations on one night do not all pick "the third".
export function variantIndex(seed, key, length) {
  if (!Number.isInteger(length) || length < 1) return 0;
  return hash(`${seed ?? ''}|${key}`) % length;
}

function fill(template, text, childName) {
  return template
    .replace(/\{(\w+)\}/g, (whole, name) => (name === 'childName' ? (childName ?? '') : (text[name] ?? whole)))
    .trim();
}

// One entry's sentence, or null when it cannot be said (unreadable params, a group the entry lacks, no words anywhere).
// `key` is the NAME the hash is taken over ('total_sleep', 'neutral_last_night'): the same string as before the words moved, so
// every English pick is unchanged (test/nightSummaryEnglishFrozen.test.jsx).
function sentence(kind, key, params, seed, opts) {
  const entry = Object.hasOwn(SHAPE[kind], key) ? SHAPE[kind][key] : null;
  if (!entry || !params || typeof params !== 'object') return null;
  const text = {};
  for (const [name, value] of Object.entries(params)) {
    if (name === 'direction') continue;
    // A parameter this build has never heard of (a newer server added one to a key it knew) is ignored: the templates
    // only name the ones they were written for. One that is known but unreadable drops the observation.
    const format = PARAM_FORMATTERS[name];
    if (!format) continue;
    const out = format(value, opts);
    if (out == null) return null; // say nothing rather than a half sentence
    text[name] = out;
  }
  const select = entry.by ? PHRASE_SELECTORS[entry.by] : null;
  const group = select ? select(params, text) : 'all';
  if (!entry.groups.includes(group)) return null;
  // Only the `count` group is a plural object; the other groups ignore the number they are given.
  const variants = translatorOf(opts).variants(phraseKey(kind, key, group), group === 'count' ? { count: pluralCount(params.count) } : {});
  if (variants.length === 0) return null;
  const line = fill(variants[variantIndex(seed, key, variants.length)], text, opts.childName);
  // A placeholder left unfilled means the template asked for a parameter the server did not send: not shown.
  return /\{\w+\}/.test(line) ? null : line;
}

// The headline's sentence. An unknown or missing key falls back to the neutral line, so a newer server's new class
// still shows something true rather than nothing or a crash.
export function headlineText(summary, opts = {}) {
  if (!summary || typeof summary !== 'object') return null;
  const key = summary.headline && typeof summary.headline === 'object' ? summary.headline.key : null;
  const known = typeof key === 'string' && Object.hasOwn(SHAPE.headline, key);
  const use = known ? key : 'neutral_last_night';
  return sentence('headline', use, {}, summary.seed, opts);
}

// The whole summary as text: { headline, observations: [string] }, or null when the night carries no usable summary
// (`summary` absent or null: an older server, a failure, or a night with nothing to say), and the caller shows what it
// always showed. Unknown observation keys are skipped.
//   opts: { zone, tempUnit, childName, t, display }. `t` and `display` are the app's translator and its date display
//   (useT(), useDisplay()); without them the words and the clock are English, as they were before the language existed.
export function nightSummaryText(summary, opts = {}) {
  const headline = headlineText(summary, opts);
  if (!headline) return null;
  const observations = [];
  for (const o of Array.isArray(summary.observations) ? summary.observations : []) {
    if (!o || typeof o.key !== 'string' || !Object.hasOwn(SHAPE.observation, o.key)) continue;
    const line = sentence('observation', o.key, o.params ?? {}, summary.seed, opts);
    if (line) observations.push(line);
  }
  return { headline, observations };
}

// The blurb's variants for one sentence name, or [] (an unknown name, such as 'stretch_settle_null' from a null direction, has none).
const blurbVariants = (opts, name) => (Object.hasOwn(SHAPE.blurb, name) ? translatorOf(opts).variants(phraseKey('blurb', name)) : []);

export function nightBlurbText(summary, opts = {}) {
  const base = nightSummaryText(summary, opts);
  if (!base) return null;
  const entries = Array.isArray(summary.observations) ? summary.observations : [];
  const stretch = entries.find((o) => o?.key === 'longest_stretch' || o?.key === 'longest_stretch_vs_usual');
  const settle = entries.find((o) => o?.key === 'settling_time');
  // Validate the whole observation first: a null usual or other required param must never be
  // smuggled into a merged sentence just because its minutes field happens to be present.
  const stretchValid = stretch && sentence('observation', stretch.key, stretch.params ?? {}, summary.seed, opts);
  const settleValid = settle && sentence('observation', 'settling_time', settle.params ?? {}, summary.seed, opts);
  const stretchText = stretchValid && PARAM_FORMATTERS.minutes(stretch.params.minutes, opts);
  const settleText = settleValid && PARAM_FORMATTERS.minutes(settle.params.minutes, opts);
  const mergeKey = stretch?.key === 'longest_stretch_vs_usual' ? `stretch_settle_${stretch.params?.direction}` : 'stretch_settle';
  const variants = blurbVariants(opts, mergeKey);
  const merged = stretchText && settleText && variants.length > 0
    ? fill(variants[variantIndex(summary.seed, mergeKey, variants.length)],
      { minutes: stretchText, settle_minutes: settleText }, opts.childName)
    : null;
  const lines = [];
  for (const o of entries) {
    if (!o || typeof o.key !== 'string' || !Object.hasOwn(SHAPE.observation, o.key)) continue;
    if (merged && o === settle) continue;
    if (merged && o === stretch) { lines.push(merged); continue; }
    if (opts.durationShown && (o.key === 'total_sleep' || o.key === 'total_sleep_so_far')) continue; // the heading says it
    if (opts.durationShown && o.key === 'total_sleep_vs_usual') {
      // Validate the whole observation first (a null param drops it), then say only the comparison.
      const full = sentence('observation', o.key, o.params ?? {}, summary.seed, opts);
      const compareKey = `usual_${o.params?.direction}`;
      const compareVariants = blurbVariants(opts, compareKey);
      if (full && compareVariants.length > 0) {
        lines.push(fill(compareVariants[variantIndex(summary.seed, compareKey, compareVariants.length)],
          { usual_minutes: PARAM_FORMATTERS.usual_minutes(o.params.usual_minutes, opts) }, opts.childName));
        continue;
      }
    }
    const line = sentence('observation', o.key, o.params ?? {}, summary.seed, opts);
    if (line) lines.push(line);
  }
  return lines.slice(0, 3);
}
