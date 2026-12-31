import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Moon, ChevronRight, HeartPulse, Wind } from 'lucide-react';
import { useLiveSleep } from '../lib/useLiveSleep.js';
import { fmtDur } from '../lib/duration.js';
import { useSettings } from '../lib/SettingsContext.jsx';
import { scoreOf, scoreLabel, bandOf, bandWord, pendingNightText } from '../lib/sleepScoreText.js';
import { nightSummaryText } from '../lib/nightSummaryPhrases.js';
import ScoreRing from './ScoreRing.jsx';
import NightPendingRing from './NightPendingRing.jsx';
import SimulatedBadge from './SimulatedBadge.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { useDisplay } from '../lib/useHomeTime.js';
import { dateFormatter } from '../lib/displayLocale.js';
import { tk } from '../lib/i18n.js';

// Words (#1282, phase 2d-2): every phrase of this card reads from the word files (`sleepSummary.*`; the score words come from
// lib/sleepScoreText.js, which takes this `t`). The night summary's headline (lib/nightSummaryPhrases.js, `summary.headline.*`) follows the
// language since phase 6: it is handed this `t` and `display`, and a language without it shows the English sentence. Still LEFT ENGLISH on purpose: the
// heart-rate and breathing numbers (formatting: phase 3c). The durations ("10h 37m"),
// the date ("Mon, Nov 9") and the time in "after 7:00 AM" follow the language since phases 3a and 3b. The accessible name is built from whole phrases that each name
// the part they carry, so a language can reorder or re-punctuate them.

// Sleep summary in the Child detail hero. Reads the LIVE endpoint: while a night is in progress it shows
// "Tonight · so far" (recomputed on demand, capped at now — so a morning wake shows within a minute or
// two of it happening), otherwise the last completed "Last night". A sleep-PATTERN estimate from
// movement + sound, never a medical claim. The whole card is a button into the Sleep detail page.
//
// ★ WHAT THIS CARD HOLDS (UI refresh PR C, 2026-11-13, the approved design): on a scored night only the label, the
// duration, ONE ring with its band word, and ONE headline. It used to carry the time range, wake-up count, longest
// stretch, an "In bed ... Asleep ..." line and the estimate disclaimer as well; all of those are on the sleep page
// (SleepDetail.jsx), which is one tap away, and a hero that says the same thing twice is the "wall of numbers" the redesign
// removed. The estimate/"not a medical measurement" line is the sleep page's one-line footer now, and "You corrected this"
// is the receipt under the card (MorningReviewCard.jsx). The wording of every state that is NOT a scored night is unchanged.

// `onBand` (optional): told the band colour key of the night shown (bandOf), or null when no score is shown, so the
// child page can tint its hero card (index.css, `.night--<band>`). Without it the card behaves exactly as before.
//
// `birthdaySet` (default true, so no other caller changes): false when the child has no birthday. It matters only for the
// quiet line under the card: a night with no score BECAUSE there is no birthday and no week of history yet is the one case
// where "add a birthday" is real information (the age figure is what scores such a night), and the child page no longer
// carries the old "Tap to add birthday & photo" invitation on the age line.
//
// `onNightShown` (optional): told the date of the FINISHED night the card shows ("Last night"), or null while loading, while
// tonight is in progress, and with tracking off or no night. The child page uses it so the morning question and its receipt
// (fetched by child alone, about the last completed night) are drawn only under the night they belong to.
export default function SleepSummaryCard({ childId, onBand, onNightShown, birthdaySet = true }) {
  const t = useT();
  const display = useDisplay();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const tz = settings.timezone || 'UTC';
  const data = useLiveSleep(childId);

  const fmtDate = (nightDate) => {
    if (!nightDate) return '';
    const d = new Date(String(nightDate) + 'T00:00:00');
    return dateFormatter(display, { weekday: 'short', day: 'numeric', month: 'short' }).format(d);
  };

  const scope = data?.scope;
  const night = data?.night;
  const tonight = scope === 'tonight';

  // The sleep score (sleep score plan, phase 2), only on a scored (`ok`) night that carries a NUMBER. Every other
  // case leaves the card exactly as it was before the score existed: a night in progress (`score.score` is null),
  // a night with no score, a failed score (null), and the child's "Show sleep score" switch off (no `score` key).
  const score = night?.status === 'ok' ? scoreOf(night) : null;
  const band = bandOf(score);
  // The word inside the ring: the band word, "Early" for an early estimate (the full "early estimate" is in the button's
  // name; see ScoreRing), nothing under the lowest band. Colour is never the only signal, so a ring with a number always
  // says what the number means where it can.
  const ringWord = score ? (score.early_estimate ? t('sleepSummary.ringEarly') : bandWord(score, t)) : null;

  // Report the band up for the hero card's tint, and clear it when the score goes away or the card unmounts, so a tint
  // never outlives the ring it belongs to (a child switch, a night that loses its score, a failed refresh).
  useEffect(() => {
    if (!onBand) return undefined;
    onBand(band);
    return () => onBand(null);
  }, [band, onBand]);

  // The finished night on screen, for the review question under the card. A night in progress (`tonight`, or a night flagged
  // `in_progress`) is not finished, so it has no review row: nothing is promoted until the window is over (sleepReviews.js).
  const shownDate = !tonight && night && !night.in_progress && typeof night.night_date === 'string' ? night.night_date : null;
  useEffect(() => {
    if (!onNightShown) return undefined;
    onNightShown(shownDate);
    return () => onNightShown(null);
  }, [shownDate, onNightShown]);

  // The night summary's headline (phase 3), ONE line on a scored (`ok`) night, under the duration. Null when the server
  // sent no summary (an older server, a failure), and the card is exactly as it was. It shows with the child's "Show
  // sleep score" switch off too: the switch hides the number, not the description of the night.
  const summaryHeadline = night?.status === 'ok'
    ? nightSummaryText(night.summary, { zone: tz, tempUnit: settings.temp_unit, t, display })?.headline ?? null
    : null;

  // A night still in progress (UI refresh PR H): a dashed ring where the score will go and "Score and night summary after
  // 7:00 AM" in place of the headline, so tonight's card makes no whole-night statement (the headline of a night in progress is
  // "Sleep so far tonight, as measured", which is the summary the line says is still to come). Null for a night with no window
  // end, an older server, or a child whose score switch is off (no `score` key): the card is then exactly as it was before.
  const pendingLine = night?.status === 'ok' ? pendingNightText(night, tz, t, display) : null;
  const headline = pendingLine ? null : summaryHeadline;

  // The radar's heart rate and breathing, averaged over the time asleep (`night.vitals`, ADDED by the server only for a child
  // whose ESPHome radar measured them; nothing is drawn, and the card is exactly as it was, without it). ONE line under
  // the headline, and the button's name says it too (below). It is a sensor ESTIMATE, not a medical measurement, so the
  // name says so; the longer "not for medical use" note is on the sleep page, under the tracks, one tap away. Whole numbers:
  // the server rounds them, so a figure never claims more precision than the sensor has. Each one only when present: a
  // child can have one sensor reading without the other.
  const vitals = night?.status === 'ok' ? night.vitals : null;
  const hrAvg = Number.isFinite(vitals?.hr?.avg) ? vitals.hr.avg : null;
  const rrAvg = Number.isFinite(vitals?.rr?.avg) ? vitals.rr.avg : null;
  // Six whole sentences (which readings are present, and whether the sensors are simulated), where it used to be a list joined and
  // capitalised in code: a translator words each as a sentence.
  const simulated = vitals?.simulated === true;
  const vitalsLabel = hrAvg == null && rrAvg == null ? null
    : hrAvg != null && rrAvg != null ? t(simulated ? tk('sleepSummary.vitals.bothSimulated') : tk('sleepSummary.vitals.both'), { hr: hrAvg, rr: rrAvg })
      : hrAvg != null ? t(simulated ? tk('sleepSummary.vitals.hrSimulated') : tk('sleepSummary.vitals.hr'), { hr: hrAvg })
        : t(simulated ? tk('sleepSummary.vitals.rrSimulated') : tk('sleepSummary.vitals.rr'), { rr: rrAvg });

  // The label above the duration: a small moon and the words. The moon marks "overnight sleep" the way it did when it sat
  // at the left of the card; one place for it so every state that has a label gets the same one.
  const head = (text) => (
    <div className="night__sleep-head"><Moon size={14} aria-hidden="true" />{text}</div>
  );

  // `lead` is the card's printed label and main line as one string, set beside each `body` below. The button's accessible
  // name STARTS with it (WCAG 2.5.3, label in name), so a voice-control user saying what they see ("Last night") matches.
  let body;
  let lead;
  if (data === undefined) {
    lead = t('sleepSummary.loadingLead'); // the printed ellipsis is dropped so the name does not read "Loading sleep…. View…"
    body = <div className="night__soon">{t('sleepSummary.loading')}</div>;
  } else if (scope === 'off') {
    lead = t('sleepSummary.off');
    body = (
      <>
        <div className="night__sleep-head">{t('sleepSummary.off')}</div>
        <div className="night__soon">{t('sleepSummary.offBody')}</div>
      </>
    );
  } else if (!night || night.status === 'no_data') {
    // Not tonight: the printed sentence is long, so the name carries only its opening (still the start of what is printed, and
    // under 60 characters) and leaves the rest to the card text. Tonight: the head alone, the line is short.
    // `noDataLead` must stay the OPENING of `noData` in every language (WCAG 2.5.3, label in name): it is the part of the printed
    // sentence the accessible name carries, so a language that words one without the other breaks "say what you see".
    lead = tonight ? t('sleepSummary.tonight') : t('sleepSummary.noDataLead');
    body = tonight ? (
      <>
        {head(t('sleepSummary.tonight'))}
        <div className="night__soon">{t('sleepSummary.tracking')}</div>
      </>
    ) : (
      <div className="night__soon">
        {t('sleepSummary.noData')}
      </div>
    );
  } else if (night.status === 'no_sleep') {
    lead = tonight ? t('sleepSummary.tonight') : t('sleepSummary.lastNightDate', { date: fmtDate(night.night_date) });
    body = (
      <>
        {head(tonight ? t('sleepSummary.tonight') : t('sleepSummary.lastNightDate', { date: fmtDate(night.night_date) }))}
        <div className="night__soon">{tonight ? t('sleepSummary.notAsleepYet') : t('sleepSummary.noClearSleep')}</div>
      </>
    );
  } else if (night.status === 'empty') {
    // Deliberately different from no_data: the cameras watched all night and saw the bed stay empty.
    // Saying "no one in the bed" is the honest answer — the old behaviour invented a full night's sleep.
    // `nobody_in_bed` splits it again, deliberately NOT `corrected` (code-review finding, 2026-09-29):
    // that wording claims the CAMERAS watched and saw an empty bed, which is only true for a night the
    // detector itself scored empty. A night a PARENT flagged instead is a statement about the child,
    // not the coverage — the cameras may have seen the whole night fine. `corrected` is too broad a
    // test for that: a plain TIME correction on a night already `status: 'empty'` also sets
    // `corrected: true` (sleepReviews.js's other `applyCorrection` branch), so it would tell a parent
    // who had only fixed a time that they had said no one was there — false. `nobody_in_bed` is true
    // ONLY on the flag path.
    lead = tonight ? t('sleepSummary.tonight') : t('sleepSummary.lastNightDate', { date: fmtDate(night.night_date) });
    body = (
      <>
        {head(tonight ? t('sleepSummary.tonight') : t('sleepSummary.lastNightDate', { date: fmtDate(night.night_date) }))}
        <div className="night__soon">
          {night.nobody_in_bed
            ? t('sleepSummary.youSaidNobody')
            : tonight ? t('sleepSummary.nobodyTonight') : t('sleepSummary.nobodyLastNight')}
        </div>
      </>
    );
  } else {
    // status ok. The date is not in the label any more ("Last night", as drawn): the card is always the latest night, and
    // the sleep page has the date navigator.
    // "so far" once only: tonight's printed head is "Tonight · so far" and the line "10h 37m asleep so far", so the name is
    // "Tonight 10h 37m asleep so far" (it starts with the head's first word and carries the whole line).
    lead = t(tonight ? tk('sleepSummary.leadTonight') : tk('sleepSummary.leadLastNight'), { duration: fmtDur(night.asleep_minutes, t) });
    body = (
      <>
        {head(tonight ? t('sleepSummary.tonightSoFar') : t('sleepSummary.lastNight'))}
        <div className="night__sleep-big">
          {/* The unit is its own styled element, so it is its own phrase ("asleep so far" beside the duration), as in the ring's number and word. */}
          {fmtDur(night.asleep_minutes, t)} <span className="night__sleep-unit">{tonight ? t('sleepSummary.asleepSoFar') : t('sleepSummary.asleep')}</span>
        </div>
      </>
    );
  }

  // The whole card is a button into the Sleep detail page (timeline + wake breakdown + date picker).
  // Clickable even with no data, so you can still browse other nights via the date picker there.
  //
  // ⚠️ The `aria-label` REPLACES everything inside the button for a screen reader, and the ring is decorative, so
  // the score has to be said here or it is not said at all: "…history. Sleep score 82, Good" (the number alone
  // under the lowest band; "early estimate" in place of a band word). With no score the label is what it always was.
  // The headline is said too (phase 3), after the destination and before the score: "…history. A fairly steady night
  // overall. Sleep score 82, Good". Its own full stop is dropped so the label does not carry two.
  //
  // It opens with `lead`, the label and main line the card prints (WCAG 2.5.3, label in name): the card's name used to start
  // at "View sleep detail and history" and never said "Last night" or the hours, so what a voice-control user could see was
  // not what they could say. The destination, headline and score follow as before.
  // Built from whole phrases, each carrying its own part: the opening ("{lead}. View sleep detail and history") and one joiner phrase
  // ("{label}. {part}") per extra part that is present, in the same order as before. A language can re-punctuate the joiner (its
  // sentence break) without touching the parts; with every part absent the label is the opening alone.
  let label;
  if (scope === 'off') {
    label = t('sleepSummary.label.off', { lead });
  } else {
    label = t('sleepSummary.label.view', { lead });
    const add = (part) => { label = t('sleepSummary.label.add', { label, part }); };
    if (headline) add(headline.replace(/\.$/, ''));
    if (pendingLine) add(pendingLine);
    if (score) add(t('sleepSummary.label.score', { score: scoreLabel(score, t) }));
    if (vitalsLabel) add(vitalsLabel);
  }

  // "Add a birthday" is shown ONLY for a night that has no score for want of one (the server's own reason key, the same one
  // the sleep page words as "...or a birthday in this child's settings") AND the child really has none. Anything else, a
  // score, no night, tracking off, a different reason, a birthday already set, is silent: the invitation used to sit on the
  // age line of every child without a birthday, scored or not, which is a nag where it carries no information.
  const needsBirthday = !birthdaySet && night?.status === 'ok' && night.score?.score == null && night.score?.reason === 'no_duration_reference';

  return (
    <>
      <button type="button" className="night__sleep night__sleep--btn"
        onClick={() => navigate(scope === 'off' ? `/children/${childId}/edit` : `/children/${childId}/sleep`)}
        aria-label={label}>
        <div className="night__sleep-row">
          <div className="night__sleep-body">{body}</div>
          {score && (
            <span className="night__score">
              <ScoreRing value={score.score} size="xl" surface="dark" band={band} word={ringWord} />
            </span>
          )}
          {pendingLine && <span className="night__score"><NightPendingRing surface="dark" /></span>}
          <ChevronRight size={18} aria-hidden="true" className="night__sleep-chev" />
        </div>
        {/* The headline wraps (two lines at 320px) instead of ending in an ellipsis that hides what it says. */}
        {headline && <div className="night__headline">{headline}</div>}
        {pendingLine && <div className="night__pending-line">{pendingLine}</div>}
        {vitalsLabel && (
          <div className="night__vitals">
            {hrAvg != null && <span className="night__vital"><HeartPulse size={14} aria-hidden="true" />{t('sleepSummary.vitals.hrAvg', { value: hrAvg })}</span>}
            {rrAvg != null && <span className="night__vital"><Wind size={14} aria-hidden="true" />{t('sleepSummary.vitals.rrAvg', { value: rrAvg })}</span>}
            {vitals?.simulated === true && <SimulatedBadge />}
          </div>
        )}
      </button>
      {needsBirthday && (
        <button type="button" className="night__nudge" onClick={() => navigate(`/children/${childId}/edit`)}>
          {t('sleepSummary.addBirthday')}
        </button>
      )}
    </>
  );
}
