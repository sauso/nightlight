import { useContext, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import Modal from './Modal.jsx';
import ScoreRing from './ScoreRing.jsx';
import { SettingsContext } from '../lib/SettingsContext.jsx';
import { nightBlurbText } from '../lib/nightSummaryPhrases.js';
import { formatInZone, zonesDiffer, TIME } from '../lib/homeTime.js';
import { showsInBed } from '../lib/inBed.js';
import {
  sheetScoreOf, scoreQualifier, scoreLabel, componentName, componentDetail, droppedTerms, unavailableText, noScoreText,
  lowConfidenceText, cappedText, bandOf, bandOfValue, clampFactorScore, minutesText, clockText, pendingNightText,
} from '../lib/sleepScoreText.js';
import NightPendingRing from './NightPendingRing.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { useDisplay } from '../lib/useHomeTime.js';
import { formatDecimal } from '../lib/numberWords.js';
import { tk } from '../lib/i18n.js';

// Words (#1282, phase 2d-2): the card and its "Why this score?" sheet read from the word files (`sleepScoreCard.*`; the score words,
// reasons and per-part sentences come from lib/sleepScoreText.js, which takes this `t`). The night summary's blurb
// (lib/nightSummaryPhrases.js, `summary.*` keys) follows the language since phase 6: it is handed this `t` and `display`, and a language
// without a sentence shows the English one. Still LEFT ENGLISH on purpose: every temperature, percentage and count's SHAPE (`20°C`, `50%`; formatting:
// phase 3c, a known limit in docs/translating.md). Durations and clock times read the word files and the language since phase 3a and 3b. Each of those sits inside a sentence of ours as a {placeholder}.
const ORDER = ['duration', 'continuity', 'settling', 'restlessness', 'consistency'];
// The nightly job rechecks the end of a window for three hours (sleepAnalysis.runNightlySleepJob).
// The server's provisional flag, rather than this offset, decides whether the note appears.
const PROVISIONAL_CHECK_HOURS = 3;
const measured = (n) => typeof n === 'number' && Number.isFinite(n);
const utcDate = (s) => {
  if (typeof s !== 'string' || !s) return null;
  const d = new Date(`${s.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};
// Home time, with the zone named on a device that is in another one (#1384), as everywhere else a time is shown.
const time = (s, zone, display) => {
  const d = utcDate(s);
  return d ? formatInZone(d, zone, TIME, zonesDiffer(zone), display) : null;
};
const temp = (v, unit) => measured(v) ? `${Math.round(unit === 'F' ? v * 9 / 5 + 32 : v)}°${unit === 'F' ? 'F' : 'C'}` : null;

// Continuity's component.value is efficiency. The night also carries the measured wake count and
// longest stretch, which the approved row shows together without changing the score calculation.
function factorValue(c, night, t, display) {
  switch (c.key) {
    case 'duration': return minutesText(c.value, t);
    case 'continuity': {
      const wakes = measured(night.wake_count) ? t('sleepScoreCard.wakeUps', { count: night.wake_count }) : null;
      const stretch = minutesText(night.longest_stretch_minutes, t);
      const longest = stretch ? t('sleepScoreCard.longest', { duration: stretch }) : null;
      // Both: one phrase with both in it (the dot between them is the translator's), else whichever there is, else nothing.
      if (wakes && longest) return t('sleepScoreCard.wakesAndLongest', { wakes, longest });
      return wakes || longest || '';
    }
    case 'settling': return minutesText(c.value, t);
    case 'restlessness': return measured(c.value) ? t('sleepScoreCard.perHour', { value: formatDecimal(c.value, 1, display) }) : null;
    case 'consistency': {
      const onset = Array.isArray(c.terms) ? c.terms.find((term) => term?.key === 'onset' && term.available) : null;
      const at = onset ? clockText(onset.value, display) : null;
      return at ? t('sleepScoreCard.asleepAt', { time: at }) : null;
    }
    default: return null;
  }
}

// Continuity's fallback line names only the terms that counted, as one whole sentence per combination (wake-ups, longest stretch,
// time asleep: the order they were always listed in). It used to join the names with commas and "and" in code, which fits one
// language; seven phrases are what lets a translator word each combination.
const BASED_ON = {
  w: tk('sleepScoreCard.basedOn.w'), l: tk('sleepScoreCard.basedOn.l'), e: tk('sleepScoreCard.basedOn.e'),
  wl: tk('sleepScoreCard.basedOn.wl'), we: tk('sleepScoreCard.basedOn.we'), le: tk('sleepScoreCard.basedOn.le'),
  wle: tk('sleepScoreCard.basedOn.wle'),
};

// A plain phrase accompanies every scored bar; the colour is never the only comparison.
function factorWord(c, t) {
  if (c.key === 'duration' && c.basis === 'span_vs_age') return t('sleepScoreCard.factor.comparedWithAge');
  if (c.key === 'duration' && measured(c.usual) && measured(c.value))
    return c.value < c.usual ? t('sleepScoreCard.factor.lessThanUsual') : c.value > c.usual ? t('sleepScoreCard.factor.moreThanUsual') : t('sleepScoreCard.factor.aboutUsual');
  if (c.key === 'continuity') {
    const wakes = Array.isArray(c.terms) ? c.terms.find((term) => term?.key === 'wake_count' && term.available) : null;
    if (wakes && measured(wakes.value) && measured(wakes.usual))
      return wakes.value > wakes.usual ? t('sleepScoreCard.factor.moreWakeUps') : wakes.value < wakes.usual ? t('sleepScoreCard.factor.fewerWakeUps') : t('sleepScoreCard.factor.aboutUsual');
    // Continuity can be scored from any of its three terms (the server drops one it could not measure), so the
    // fallback names only the terms that counted, never one that did not.
    const has = (key) => Array.isArray(c.terms) && c.terms.some((term) => term?.key === key && term.available);
    const used = `${has('wake_count') ? 'w' : ''}${has('longest_share') ? 'l' : ''}${has('efficiency') ? 'e' : ''}`;
    if (used === '') return t('sleepScoreCard.factor.measuredThisNight');
    return t(BASED_ON[used]);
  }
  if (c.key === 'settling') {
    if (measured(c.usual) && measured(c.value))
      return c.value > c.usual ? t('sleepScoreCard.factor.longerThanUsual') : c.value < c.usual ? t('sleepScoreCard.factor.shorterThanUsual') : t('sleepScoreCard.factor.aboutUsual');
    return t('sleepScoreCard.factor.timeToFallAsleep');
  }
  if (c.key === 'restlessness' && measured(c.usual) && measured(c.value))
    return c.value > c.usual ? t('sleepScoreCard.factor.moreStirring') : c.value < c.usual ? t('sleepScoreCard.factor.lessStirring') : t('sleepScoreCard.factor.aboutUsual');
  if (c.key === 'consistency') {
    const onset = Array.isArray(c.terms) ? c.terms.find((term) => term?.key === 'onset' && term.available) : null;
    if (onset && measured(onset.value) && measured(onset.usual)) {
      // The server stores clock times since noon. Compare by the shorter way around midnight so
      // a time just past noon does not read as a day later than a time just before it.
      const delta = ((onset.value - onset.usual + 2160) % 1440) - 720;
      return delta > 0 ? t('sleepScoreCard.factor.later') : delta < 0 ? t('sleepScoreCard.factor.earlier') : t('sleepScoreCard.factor.aboutUsual');
    }
    return t('sleepScoreCard.factor.timingOfSleep');
  }
  return t('sleepScoreCard.factor.measuredThisNight');
}

function nightNumbers(night, score, zone, unit, t, display) {
  const lines = [];
  const inBed = showsInBed(night) ? time(night.in_bed_at, zone, display) : null;
  const up = time(night.wake_at, zone, display);
  const outEvent = Array.isArray(night.transitions)
    ? night.transitions.find((ev) => ev?.type === 'out_of_bed') : null;
  const outBed = time(outEvent?.at, zone, display);
  if (inBed) lines.push(outBed ? t('sleepScoreCard.numbers.inBedOut', { inBed, outBed }) : t('sleepScoreCard.numbers.inBed', { inBed }));
  else if (outBed) lines.push(t('sleepScoreCard.numbers.outOfBed', { outBed }));
  const onset = time(night.onset_at, zone, display);
  // No confirmed wake: the old stats row said "still asleep at <window end>", so the sheet keeps that fact.
  const windowEnd = time(night.window_end, zone, display);
  if (onset && up) lines.push(t('sleepScoreCard.numbers.asleepTo', { onset, up }));
  else if (onset) lines.push(windowEnd ? t('sleepScoreCard.numbers.asleepFromStill', { onset, windowEnd }) : t('sleepScoreCard.numbers.asleepFrom', { onset }));
  if (measured(night.wake_count)) {
    const awake = minutesText(night.awake_minutes, t);
    lines.push(awake ? t('sleepScoreCard.numbers.wakeUpsAwake', { count: night.wake_count, awake }) : t('sleepScoreCard.wakeUps', { count: night.wake_count }));
  }
  if (minutesText(night.longest_stretch_minutes, t)) lines.push(t('sleepScoreCard.numbers.longestStretch', { duration: minutesText(night.longest_stretch_minutes, t) }));
  if (minutesText(night.asleep_minutes, t)) {
    const duration = Array.isArray(score.components) ? score.components.find((c) => c?.key === 'duration' && c.basis === 'asleep_vs_usual') : null;
    const usual = minutesText(duration?.usual, t);
    lines.push(usual
      ? t('sleepScoreCard.numbers.asleepUsually', { duration: minutesText(night.asleep_minutes, t), usual })
      : t('sleepScoreCard.numbers.asleep', { duration: minutesText(night.asleep_minutes, t) }));
  }
  let facts = night.summary_facts;
  if (typeof facts === 'string') { try { facts = JSON.parse(facts); } catch { facts = null; } }
  const climate = facts?.climate ?? night.climate;
  const range = Array.isArray(night.summary?.observations)
    ? night.summary.observations.find((o) => o?.key === 'temperature_range')?.params : null;
  const min = temp(climate?.temp_min ?? range?.min_c, unit);
  const max = temp(climate?.temp_max ?? range?.max_c, unit);
  if (min && max) lines.push(t('sleepScoreCard.numbers.room', { min, max }));
  if (night.analysis_camera_name) lines.push(t('sleepScoreCard.numbers.measuredFrom', { camera: night.analysis_camera_name ?? '' }));
  const start = utcDate(night.window_start);
  const end = utcDate(night.window_end);
  if (measured(night.coverage_minutes) && start && end && end > start) {
    const windowMin = Math.max(1, Math.round((end - start) / 60000));
    const percent = Math.round(night.coverage_minutes / windowMin * 100);
    // #1384: 719 of 720 rounds to 100, which says nothing was missed. Same cap as the detail page's own Coverage line.
    lines.push(t('sleepScoreCard.numbers.coverage', { percent: night.coverage_minutes < windowMin ? Math.min(99, percent) : percent }));
  }
  return lines;
}

// The ring, summary and sheet follow the same response object through date and settings changes.
export default function SleepScoreCard({ night, reviewAction = null }) {
  const t = useT();
  const display = useDisplay();
  const [open, setOpen] = useState(false);
  const settings = useContext(SettingsContext)?.settings;
  if (!night || night.status === 'off') return null;
  const raw = night.score;
  const hasScore = Boolean(raw) && typeof raw === 'object';
  const score = sheetScoreOf(night);
  // The heading already shows the time asleep, so the blurb says how it compares without restating it.
  const blurb = nightBlurbText(night.summary, { zone: settings?.timezone, zoneLabel: zonesDiffer(settings?.timezone), tempUnit: settings?.temp_unit, durationShown: measured(night.asleep_minutes), t, display });
  if (!hasScore && !blurb && night.status !== 'ok') return null;
  const fromSaved = night.score_source === 'stored';
  const why = hasScore && !score ? noScoreText(night.in_progress ? 'in_progress' : raw.reason, t) : '';
  // Tonight in progress (UI refresh PR H): a dashed ring and "Score and night summary after 7:00 AM" instead of "No score yet. The
  // night is still in progress." The so-far observations (the blurb) are unchanged. Null when there is no window end to name, or
  // the child's score switch is off (no score object): the card then says what it said before.
  const pendingLine = !score ? pendingNightText(night, settings?.timezone, t, display) : null;
  return (
    <div className="card night sleep-score sleep-night-card">
      <div className="sleep-night-card__main">
        {score && <ScoreRing value={score.score} size="xl" surface="dark" band={bandOf(score)} word={score.early_estimate ? t('sleepScoreCard.ringEarly') : scoreQualifier(score, t)} />}
        {pendingLine && <NightPendingRing surface="dark" />}
        <div className="sleep-night-card__story">
          {measured(night.asleep_minutes) && <div className="sleep-night-card__duration">{t(night.in_progress ? tk('sleepScoreCard.asleepSoFar') : tk('sleepScoreCard.asleep'), { duration: minutesText(night.asleep_minutes, t) })}</div>}
          {score?.early_estimate && <div className="sleep-night-card__qualifier">{t('sleepScoreCard.earlyEstimate')}</div>}
          {blurb?.length > 0 && <p className="sleep-night-card__blurb">{blurb.join(' ')}</p>}
          {pendingLine && <p className="sleep-night-card__blurb sleep-night-card__pending">{t('sleepScoreCard.pendingSentence', { line: pendingLine })}</p>}
          {hasScore && !score && !pendingLine && <p className="sleep-night-card__blurb">{why ? t('sleepScoreCard.noScoreYetWhy', { why }) : t('sleepScoreCard.noScoreYet')}</p>}
          {score?.provisional && <p className="sleep-score__note">{t('sleepScoreCard.provisional')}</p>}
          {fromSaved && <p className="sleep-score__note">{t('sleepScoreCard.fromSaved')}</p>}
        </div>
      </div>
      {score && <button type="button" className="sleep-score__open" aria-haspopup="dialog" onClick={() => setOpen(true)}
        aria-label={t('sleepScoreCard.openLabel', { score: scoreLabel(score, t) })}>{t('sleepScoreCard.why')} <ChevronRight size={18} aria-hidden="true" /></button>}
      {reviewAction && <div className="sleep-night-card__review">{reviewAction}</div>}
      {open && score && <ScoreBreakdown night={night} score={score} fromSaved={fromSaved} zone={settings?.timezone}
        unit={settings?.temp_unit} onClose={() => setOpen(false)} />}
    </div>
  );
}

function ScoreBreakdown({ night, score, fromSaved, zone, unit, onClose }) {
  const t = useT();
  const display = useDisplay();
  // Unknown keys from a newer server are skipped; known factors retain the approved order.
  const components = Array.isArray(score.components) ? score.components : [];
  const parts = ORDER.map((key) => components.find((c) => c?.key === key)).filter((c) => c && componentName(c.key, t));
  const capped = cappedText(score, t);
  const lowConfidence = lowConfidenceText(score, t);
  const end = utcDate(night.window_end);
  const finalAt = end ? formatInZone(new Date(end.getTime() + PROVISIONAL_CHECK_HOURS * 60 * 60 * 1000), zone, TIME, zonesDiffer(zone), display) : null;
  const numbers = nightNumbers(night, score, zone, unit, t, display);
  return (
    <Modal title={t('sleepScoreCard.why')} onClose={onClose} wide>
      <ul className="score-parts">
        {parts.map((c) => {
          const counted = c.available && measured(c.score);
          const band = counted ? bandOfValue(c.score) : null;
          return <li key={c.key} className="score-part">
            <div className="score-part__head"><span className="score-part__name">{componentName(c.key, t)}</span>
              <span className="score-part__score">{counted ? factorValue(c, night, t, display) || t('sleepScoreCard.scoreOf100', { score: Math.round(clampFactorScore(c.score)) }) : t('sleepScoreCard.notCounted')}</span></div>
            <div className="score-part__line">
              <div className={`score-part__bar${band ? ` score-part__bar--${band}` : ' score-part__bar--empty'}`} aria-hidden="true">
                {counted && <span style={{ width: `${clampFactorScore(c.score)}%` }} />}
              </div>
              {/* The factor's number is for a screen reader only: the bar and the word are the sighted signals, and
                  the printed number made each row wrap on a phone (owner, 11-13). It is held to 0..100. */}
              <div className="score-part__detail">{counted ? <>{factorWord(c, t)}<span className="score-part__num">{t('sleepScoreCard.outOf100', { score: Math.round(clampFactorScore(c.score)) })}</span></> : unavailableText(c.reason, t)}</div>
            </div>
            {counted && componentDetail(c, t, display) && <div className="score-part__detail score-part__detail--extra">{componentDetail(c, t, display)}</div>}
            {droppedTerms(c, t).map((line) => <div key={line} className="score-part__detail score-part__detail--extra">{line}</div>)}
          </li>;
        })}
      </ul>
      {numbers.length > 0 && <section className="sleep-score__numbers">
        <h3>{t('sleepScoreCard.inNumbers')}</h3><ul>{numbers.map((line) => <li key={line}>{line}</li>)}</ul>
      </section>}
      {score.provisional && <p className="sleep-score__note-box">{finalAt ? t('sleepScoreCard.provisionalUntil', { time: finalAt }) : t('sleepScoreCard.provisional')}</p>}
      {score.early_estimate && <p className="sleep-score__note-box">{t('sleepScoreCard.earlyNote')}</p>}
      {capped && <p className="sleep-score__note-box">{capped}</p>}
      {lowConfidence && <p className="sleep-score__note-box">{lowConfidence}</p>}
      {fromSaved && <p className="sleep-score__note-box">{t('sleepScoreCard.fromSaved')}</p>}
    </Modal>
  );
}
