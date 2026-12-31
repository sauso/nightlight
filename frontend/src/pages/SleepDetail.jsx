import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { Calendar, SlidersHorizontal, ChevronDown, Moon, DoorOpen, Sunrise, Thermometer, Sparkles, Zap, AudioLines, Play, Video, HeartPulse, Wind } from 'lucide-react';
import { api } from '../lib/api.js';
import { useCameras } from '../lib/CamerasContext.jsx';
import { useSettings } from '../lib/SettingsContext.jsx';
import AppHeader from '../components/AppHeader.jsx';
import MoreMenu from '../components/MoreMenu.jsx';
import SleepNightStrip from '../components/SleepNightStrip.jsx';
import ClipPlayerModal from '../components/ClipPlayerModal.jsx';
import ImagePreviewModal from '../components/ImagePreviewModal.jsx';
import WakeClipPlayerModal from '../components/WakeClipPlayerModal.jsx';
import { ProtectedBadge } from '../components/ClipProtection.jsx';
import { audioLabelText } from '../lib/audioLabel.js';
import RecomputeNight from '../components/RecomputeNight.jsx';
import ReviewNightButton from '../components/ReviewNightButton.jsx';
import ReviewReceipt from '../components/ReviewReceipt.jsx';
import ReportLink from '../components/ReportLink.jsx';
import LoadFailed from '../components/LoadFailed.jsx';
import SleepScoreCard from '../components/SleepScoreCard.jsx';
import TimelapseCard from '../components/TimelapseCard.jsx';
import NightPendingRing from '../components/NightPendingRing.jsx';
import { scoreOf, sheetScoreOf, bandOf } from '../lib/sleepScoreText.js';
import { showsInBed } from '../lib/inBed.js';
import { addDays, nightDetailPath, describeSettings } from '../lib/nightView.js';
import { timelineDrawingSegments } from '../lib/timelineDrawing.js';
import { splitMorningWake } from '../lib/nightWakes.js';
import { markerLeft, tickLabelAlign } from '../lib/timelineEdges.js';
import SimulatedBadge from '../components/SimulatedBadge.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { durationText, secondsText } from '../lib/timeWords.js';
import { useDisplay, useHomeTime } from '../lib/useHomeTime.js';
import { formatDecimal, formatNumberText } from '../lib/numberWords.js';
import { dateFormatter, ENGLISH_DISPLAY } from '../lib/displayLocale.js';
import { createTranslator, ENGLISH, tk } from '../lib/i18n.js';
import { bold, boldParts } from '../lib/i18nParts.jsx';

// Translations phase 2d-1 (#1282): the words on this page and ReviewReceipt are in locales/en.json under sleepDetail.* and
// reviewReceipt.*. Three rules this file keeps, each from a defect the earlier phases found:
//   - the HELPERS BELOW THAT RETURN WORDS (labelFor, alertLabel) take the translator as an optional last argument and answer English
//     without one, so the tests that call them bare, and any other caller, see what they always did;
//   - nothing that is shown later holds a finished sentence: the timeline's hover bubble keeps the SLEEP STATE (`stateName`) and
//     words it at render, so a language that arrives while it is open still reaches it;
//   - what stays English on purpose (phase 3c formatting: units and decimals; the dash between two times; phase 4: the
//     server's own text; and the components this page embeds that are not this PR's) is listed in docs/translating.md.
const english = createTranslator(ENGLISH);
// The space that separates an icon from the words after it is layout, not a word: it stays out of the word file.
const afterIcon = (phrase) => ` ${phrase}`;

// Sleep detail: a to-scale timeline of one night for a child, with the wake-ups marked, plus a date
// picker to browse back through the retained nights (~30 days of activity_samples). Reached by tapping
// the "last night" summary on the child page. Data comes from GET /children/:id/sleep/:date?detail=1,
// which recomputes the night (segments + wake list) from the per-minute activity samples on demand.
//
// #361 PR 4a: WITH WHICH SETTINGS. The page asks with `context=auto`, so a FINISHED night whose saved camera,
// timezone or sleep window differ from today's is worked out with the saved ones (what the child's card shows),
// and the server says so in `night.scoring_view`; every other night is worked out with today's settings, as it
// always was. `settingsView` is the person's switch between the two ('auto' or 'current'): page state only, never
// remembered, back to 'auto' on another child or night and after any Recompute save.

const HISTORY_DAYS = 30; // how far back the underlying activity_samples are retained

// Moved to lib/nightView.js (the night strip needs it too, and the strip is imported by this page); still exported from here.
export { addDays };

// Minutes as "7h 12m" ("7 h 12 min" in French: lib/timeWords.js). `t` is the caller's translator; with none it is English, which is
// what the helper tests and any plain caller get.
export function fmtDur(min, t) {
  if (min == null) return '';
  return durationText(t, min);
}

// Does the detector doubt this night's wake? `wake_unconfirmed` (a fresh night) or `wake_unconfirmed_at` (a stored one) names an
// EARLIER exit the app set aside as far earlier than this child usually gets up (#700); the wake it kept is then the app's
// best guess, so the page does not print it as "Up for the day" (the score treats it the same way, "the time up is not certain").
// ⚠️ ...UNLESS A PARENT HAS GIVEN THE WAKE. A review that carries a wake time sets `wake_given` on the night (sleepReviews.js
// applyCorrection, #1041) and leaves the detector's note in place, so the flags alone would hide the parent's own confirmed
// time for good: the score already counts it as confirmed (`sleepScore.js`: wake_given || no doubt), and so does this.
// Found by checking the Codex review's suspicion against the server's shape (sleep-early-exit-lead.test.js T13: a real later
// wake_at beside a wake_unconfirmed for the earlier exit); the doubted-but-ungiven case is deliberate and unchanged.
function wakeDoubted(night) {
  return Boolean(night.wake_unconfirmed || night.wake_unconfirmed_at) && night.wake_given !== true;
}

// Colours for the timeline segments — tuned to read on both themes (defined against tokens in CSS).
// 'gap' (issue #442): minutes with no sample at all — a distinct neutral, not folded into 'asleep'
// or any other state, so a camera outage reads as missing data rather than a claim about the child.
const SEG_CLASS = {
  asleep: 'sleep-seg--asleep', stir: 'sleep-seg--stir', wake: 'sleep-seg--wake',
  settling: 'sleep-seg--awake', awake: 'sleep-seg--awake', gap: 'sleep-seg--gap',
};

export default function SleepDetail() {
  const t = useT();
  const display = useDisplay();
  const { id } = useParams();
  const navigate = useNavigate();
  const { settings } = useSettings();
  const tz = settings.timezone || 'UTC';
  const { kids } = useCameras();
  const kid = kids.find((k) => k.id === id);

  const [searchParams] = useSearchParams();
  // The latest browsable night (last completed) and the selected night's local start date, KEPT WITH THE CHILD THEY WERE WORKED OUT
  // FOR. This page stays mounted when the route moves to another child, and /sleep/live has to answer before either is known
  // again: held in plain state, the new child spent that time with the PREVIOUS child's newest night and selected date (the
  // strip drew the new child's rows against the old night, review of PR #1061). Read through `id`, they are null until the new
  // child's own answer lands.
  const [pos, setPos] = useState({ childId: null, maxDate: null, date: null });
  const maxDate = pos.childId === id ? pos.maxDate : null;
  const date = pos.childId === id ? pos.date : null;
  const setDate = (d) => setPos((p) => ({ ...p, childId: id, date: d }));
  const [night, setNight] = useState(undefined); // undefined = loading (or failed: see nightError)
  // The failure of the night request, kept apart from `night` (#375). A failed request used to become
  // `null`, the very value the server's "nothing recorded" answer produces, so an outage read as "No sleep
  // data for this night - either it predates tracking...". `night` is now only ever set by an answer.
  const [nightError, setNightError] = useState('');
  const [nightRetry, setNightRetry] = useState(0); // bumped by Retry to re-run the fetch effect
  // #361 PR 4a: 'auto' (the default: a finished night with differing saved settings is shown with them) or
  // 'current' (today's settings, after "Show with today's settings"). See the header.
  //
  // ⚠️ KEYED TO THE CHILD AND NIGHT IT WAS CHOSEN ON, and DERIVED during render, not only reset by an effect. The
  // plan (R5) put a reset in the reset effect below, declared before the fetch effect, to keep the first request for
  // another night from carrying the old view. That alone does not do it: a setState inside an effect only takes
  // effect on the NEXT render, so the fetch effect of the same commit still reads the old value, sends one request
  // with it, and only the re-render fixes it (the first answer is dropped by `alive`, but the request is wrong).
  // Deriving the view from the key makes it 'auto' in the very render that changes the night, so the first request
  // is right; the reset effect then forgets the choice, so coming back to a night does not bring it back either.
  const nightKey = `${id}|${date}`;
  const [viewChoice, setViewChoice] = useState({ key: null, view: 'auto' });
  const settingsView = viewChoice.key === nightKey ? viewChoice.view : 'auto';
  const chooseSettingsView = (view) => {
    // #813: after a failed switch the old night still supplies the button's label, but the requested view
    // is already selected. Pressing that same button must retry instead of setting the same state again.
    if (view === settingsView && nightError) setNightRetry((n) => n + 1);
    else setViewChoice({ key: nightKey, view });
  };
  // The receipt for a correction just saved, when we arrived here from the review screen.
  const [receipt, setReceipt] = useState(null);
  // Bumped each time the receipt is dropped because the correction it quotes was removed (#679). The receipt
  // fetch below remembers the value it started under and discards its answer if it has moved: a GET still
  // in flight when the person removes the correction would otherwise land AFTER `setReceipt(null)` and put
  // the removed times back. A counter, not `alive`: that only flips when the page's date or id changes.
  const receiptRemovals = useRef(0);

  // Local calendar 'today' in the app tz, and the default max = yesterday (a completed night).
  const todayLocal = useMemo(
    () => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()),
    [tz]
  );

  // Start on the live night — the one in progress if a window is open (so you land on "tonight · so
  // far"), else the last completed night. That date is also the max the picker allows.
  //
  // ...UNLESS `?date=` names one. Saving a review returns you here, and landing on the live night
  // instead of the night you just corrected meant re-picking the date for every older night you
  // wanted to fix — which is exactly when someone is working through a backlog of them. The param is
  // additive: every existing link into this page has none and is unaffected.
  useEffect(() => {
    let alive = true;
    const fallback = addDays(todayLocal, -1);
    // Only a well-formed local date is honoured; anything else falls through to the live night rather
    // than loading a night that cannot exist.
    const wanted = /^\d{4}-\d{2}-\d{2}$/.test(searchParams.get('date') || '') ? searchParams.get('date') : null;
    api.get(`/children/${id}/sleep/live`)
      .then((r) => {
        const nd = r?.night?.night_date || fallback;
        if (!alive) return;
        const max = nd > fallback ? nd : fallback;
        // Clamp: the picker will not go past `max`, so neither may a hand-typed or stale URL.
        setPos({ childId: id, maxDate: max, date: wanted && wanted <= max ? wanted : nd });
      })
      .catch(() => {
        if (!alive) return;
        setPos({ childId: id, maxDate: fallback, date: wanted && wanted <= fallback ? wanted : fallback });
      });
    return () => { alive = false; };
  }, [id, todayLocal, searchParams]);

  // Forget the night only when the child or the date CHANGES. This used to be the first lines of the fetch
  // effect below, which Retry (nightRetry) also re-runs: Retry on the "may be out of date" banner then blanked
  // a night that was on screen, and a retry that failed again became a blocking first-load error that
  // unmounted NightContent (an open clip modal with it). Declared BEFORE the fetch effect so a date change
  // resets and then fetches within the same commit. (Review finding on PR #716.)
  //
  // #361 PR 4a: the settings view is forgotten here too (see `viewChoice` above for why that is not what keeps the
  // first request for another night right, and what does), so it is never remembered across nights.
  useEffect(() => {
    setNight(undefined);
    setNightError('');
    setViewChoice({ key: null, view: 'auto' });
  }, [id, date]);

  // ONE read of the night, used for the first load, the 2-minute refresh and Retry, always in the page's current
  // settings view (`settingsView` is a dependency, so the switch only sets state and this effect refetches, under
  // its own `alive` guard). The Recompute dialog's re-reads build the same URL (lib/nightView.js).
  useEffect(() => {
    if (!date) return;
    let alive = true;
    const load = () => api.get(nightDetailPath(id, date, settingsView))
      .then((r) => { if (alive) { setNight(r || null); setNightError(''); } })
      // A failed 2-minute refresh leaves the night already on screen in place (stale) rather than blanking it.
      .catch((err) => { if (alive) setNightError(err?.message || 'Request failed'); });
    load();
    // Keep the live (in-progress) night fresh — only the latest night can still be changing.
    // (Named `poll`, not `t`: `t` is the translator of this component. Same behaviour.)
    const poll = date === maxDate ? setInterval(load, 2 * 60 * 1000) : null;
    return () => { alive = false; if (poll) clearInterval(poll); };
  }, [id, date, maxDate, nightRetry, settingsView]);

  // ⚠️ THE RECEIPT HAS TO FOLLOW YOU HERE, and this is not a nicety.
  //
  // Saving a correction used to land on the child's page, where the morning prompt turns into
  // "Thanks — that's recorded". Sending you to the night you just corrected is better for working
  // through a backlog, but the first attempt at it simply dropped that confirmation — and the e2e
  // suite caught what the unit tests could not. A save that shows nothing is indistinguishable from
  // one that failed, which is the exact report that caused the receipt to be built in the first place.
  //
  // Fetched for THIS date rather than reusing the child page's "pending" card, because that card is
  // about the most recent reviewable night and you may well have just corrected an older one.
  useEffect(() => {
    if (searchParams.get('saved') !== '1' || !date) { setReceipt(null); return; }
    let alive = true;
    const removalsAtStart = receiptRemovals.current;
    // ⚠️ The saved times are under `review`, NOT at the top level: GET /review/:date returns
    // { computed, review, transitions }. Reading them from the root silently yields undefined and the
    // receipt simply never appears — which is what shipped, because the unit test mocked the shape I
    // had assumed rather than the one the route returns. Only e2e, which talks to the real server,
    // could tell the difference.
    api.get(`/children/${id}/review/${date}`)
      .then((r) => {
        if (!alive || removalsAtStart !== receiptRemovals.current) return;
        // ⚠️ Gated on the flag TOO (plan review R4), not only the two times: "no one was in the bed"
        // carries neither, so the original `true_onset_at || true_wake_at` check alone showed nothing
        // after a flag-only save — a successful save that reads exactly like a failed one, the same
        // class of bug the receipt exists to prevent in the first place. `nobody_in_bed` here is the
        // RAW stored column (0/1, same as `dismissed`), not reviewCardState's boolean, hence truthiness.
        // An in-bed-only answer (2026-09-30) is an answer too, and gets a receipt of its own: the gate is
        // no longer "raw onset or wake present" (plan review R1).
        //
        // The receipt reads back ONLY what the parent answered (the review's own `true_*` times), never the
        // detector's: the review now asks one question, and a wake-only answer must not be read back with an
        // asleep time the person never gave (2026-10-27; see ReviewReceipt).
        const rev = r?.review;
        setReceipt(rev && (rev.true_onset_at || rev.true_wake_at || rev.true_in_bed_at || rev.nobody_in_bed)
          ? rev
          : null);
      })
      .catch(() => { /* the receipt is confirmation, not function — never block the night on it */ });
    return () => { alive = false; };
  }, [id, date, searchParams]);

  // The calendar button's floor and ceiling. The previous / next arrows that used to enforce the same range are gone
  // (UI refresh PR E): the strip reaches the newest seven nights and this picker everything else in range, so no night
  // the arrows could reach is out of reach.
  const minDate = maxDate ? addDays(maxDate, -(HISTORY_DAYS - 1)) : null;

  // The "⋯" menu (UI refresh PR E): what is in it, and whether there is any menu at all. "Show with today's settings" is
  // known from the night; "Recompute this night" is reported by RecomputeNight itself (admin-only, and on a night today's
  // settings cannot score it depends on its own read), so the page asks it and shows no "⋯" while neither is on offer.
  const settingsSwitch = settingsSwitchOf(night);
  const [recomputeAvailable, setRecomputeAvailable] = useState(false);
  const [menuSlot, setMenuSlot] = useState(null); // the element inside the open menu that Recompute's item is portaled into
  const hasMenu = !!settingsSwitch || recomputeAvailable;
  // Bumped when a Recompute saves, so the strip re-reads: its bar for a re-scored night would otherwise go on showing the old score.
  const [stripVersion, setStripVersion] = useState(0);
  // The line under the header follows the night on screen: its band, neutral for no score and for an early estimate
  // ('early' is neutral by construction, bandOf). Decorative; the score and its word are on the night card.
  const band = bandOf(scoreOf(night)) || 'none';

  // Home time, with the zone named on a device that is in another one (#1384), as on the alert list and the review screen.
  const homeTime = useHomeTime();
  const fmtTime = (utc) => (utc ? homeTime.time(new Date(String(utc).replace(' ', 'T') + 'Z')) : '');
  // "Mon, Nov 9": the date string alone, formatted at noon UTC in UTC so no zone can move the day (see SleepNightStrip).
  const fmtNightTitle = (dstr) => (dstr
    ? dateFormatter(display, { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${dstr}T12:00:00Z`))
    : '');

  // The child's name is data; "Child" is only the word for a child whose name is not known yet, so it is ours to translate.
  const back = { to: `/children/${id}`, label: kid?.name || t('sleepDetail.childFallback') };

  const menu = hasMenu ? (
    <MoreMenu label={t('sleepDetail.menuLabel')} menuLabel={t('sleepDetail.menuTitle')} onSlot={setMenuSlot}>
      {settingsSwitch && (
        <button type="button" role="menuitem" className="more-menu__item" onClick={() => chooseSettingsView(settingsSwitch.to)}>
          <SlidersHorizontal size={16} aria-hidden="true" /> {t(settingsSwitch.labelKey)}
        </button>
      )}
    </MoreMenu>
  ) : null;

  return (
    <>
      <AppHeader title={t('sleepDetail.title')} back={back} bandLine={band} actions={menu} />
      <main className="app-main">
        {/* "Night of …" and the calendar button. The native date input sits invisibly over the button, so a tap opens the
            platform's own picker (min / max keep the history window the arrows used to enforce). Clicking it also asks
            the browser to open the picker, because on desktop Chrome a click on the middle of a date input only
            focuses a field of it. */}
        <div className="sleep-title">
          <h2 className="sleep-title__text">
            {t('sleepDetail.nightOf', { date: date ? fmtNightTitle(date) : '…' })}
            {night?.in_progress && <span className="sleep-live-badge">{t('sleepDetail.soFar')}</span>}
          </h2>
          {date && (
            <label className="sleep-title__cal">
              <Calendar size={20} aria-hidden="true" />
              <input type="date" className="sleep-title__cal-input" value={date} min={minDate || undefined} max={maxDate || undefined}
                onChange={(e) => e.target.value && setDate(e.target.value)}
                onClick={(e) => { try { e.currentTarget.showPicker?.(); } catch { /* not allowed here: the native control still works */ } }}
                aria-label={t('sleepDetail.pickNight')} />
            </label>
          )}
        </div>

        <SleepNightStrip childId={id} maxDate={maxDate} minDate={minDate} selected={date} onSelect={setDate} version={stripVersion} />

        {/* #1236: the way to the weekly and monthly report. Under the strip, which it continues (one night, seven nights, a week or
            a month), and always shown: it needs no night, so it is there while the night loads or has failed. */}
        <ReportLink childId={id} className="report-link--sleep" />

        {/* Recompute (admin-only) lives in the "⋯" menu. Mounted once, here, for every status but `off` and for a night
            that has been answered (null / loading: nothing to recompute): it was in each status's card before, which is the
            same set. It shows nothing itself (the menu item is portaled into `menuSlot`, and its read-failure message and
            dialog render here), and `key` makes a new night start with a clean slate, as the card did when it remounted. */}
        {night && night.status !== 'off' && (
          <RecomputeNight key={`${id}|${date}`} childId={id} date={date} night={night} fmtTime={fmtTime}
            onRecomputed={(n) => { setNight(n); setStripVersion((v) => v + 1); }}
            onCorrectionRemoved={() => { receiptRemovals.current += 1; setReceipt(null); }}
            settingsView={settingsView} onSettingsViewChange={chooseSettingsView}
            menuSlot={menuSlot} onAvailable={setRecomputeAvailable} />
        )}

        {/* On an `ok` night the receipt sits inside the night card (NightBody); other statuses keep it here. */}
        {receipt && night?.status !== 'ok' && (
          <ReviewReceipt onsetAt={receipt.true_onset_at} wakeAt={receipt.true_wake_at} inBedAt={receipt.true_in_bed_at}
            nobodyInBed={!!receipt.nobody_in_bed}
            fmtTime={fmtTime} onOpen={() => navigate(`/children/${id}/review/${date}`)} />
        )}

        <NightBody night={night} error={nightError} onRetry={() => setNightRetry((n) => n + 1)} fmtTime={fmtTime} tz={tz} tempUnit={settings.temp_unit}
          childId={id} date={date} receipt={receipt} onReview={() => navigate(`/children/${id}/review/${date}`)}
          onAlertProtectionChange={(clipId, value) => setNight((prev) => prev && ({ ...prev,
            alerts: (prev.alerts || []).map((clip) => clip.id === clipId ? { ...clip, protected: value } : clip),
          }))}
          onWakeProtectionChange={(clipId, value) => setNight((prev) => prev && ({ ...prev,
            wakeClips: (prev.wakeClips || []).map((clip) => clip.id === clipId ? { ...clip, protected: value } : clip),
          }))} />

        <SleepInsights childId={id} tempUnit={settings.temp_unit} childName={kid?.name} />

        <div className="sleep-detail__est">
          {/* The score is part of the same estimate, so the line says so whenever a score is on the page. */}
          <Moon size={13} aria-hidden="true" />
          {/* Two whole sentences, not one with a piece switched on: where the score sits in the sentence is the translator's. */}
          {afterIcon(sheetScoreOf(night) ? t('sleepDetail.estimateWithScore') : t('sleepDetail.estimate'))}
        </div>
      </main>
    </>
  );
}

function NightBody({ night, error, onRetry, ...rest }) {
  const t = useT();
  // "Displayable" = something worth keeping on screen beside a stale banner. A null / `no_data` answer is the
  // EMPTY result: its copy ("No sleep data for this night") cannot be verified once a refresh fails, so a
  // failure after it is a blocking `error`, the same rule as loadState (docs/design-language.md, #375). The
  // other statuses (`ok`, `empty`, `no_sleep`, `off`) are real answers and stay as stale. (Review finding on PR #716.)
  const displayable = !!night && night.status !== 'no_data';
  if (!displayable) {
    if (error) return <LoadFailed what="this night" error={error} onRetry={onRetry} />;
    if (night === undefined) return <div className="card"><div className="empty-state" style={{ padding: 20 }}>{t('sleepDetail.loading')}</div></div>;
  }
  // A refresh failed but the last night is still shown: say it may be out of date, then render it as usual.
  // One fragment shape whether or not the banner is there, so NightContent keeps its state (an open clip
  // modal) when the banner comes and goes. The settings line (#361 PR 4a) is a slot of its own in that same
  // shape, so it coming and going does not remount NightContent either. It sits ABOVE NightContent, whose
  // statuses each return early, so it is there for every status that can carry it (plan D4/R3). For a saved
  // camera that no longer exists, the line takes the place of the no-data card's text (NightContent, below).
  // #813: keep it in this slot even when the deleted-camera night changes to today's view, so the card does not
  // remount across the switch. (The switch itself is in the "⋯" menu since UI refresh PR E.)
  return (
    <>
      {error && <LoadFailed what="this night" error={error} onRetry={onRetry} stale />}
      {night?.scoring_view && <SettingsViewLine night={night} />}
      {/* The night card sits under the date navigator and above the night for EVERY status: a night whose
          timeline has aged out reads `no_data` and can still carry its saved score. Always rendered in this
          slot (it returns nothing when there is nothing to say), so NightContent's position never changes and
          it keeps its state. It is handed the night on screen, so it follows a switch to today's settings.
          The review receipt and button keep their old conditions (the receipt for any answered night, the button
          only for a finished one); only their position moves, into the night card of an `ok` night. Other
          statuses keep their old routes (receipt above the date navigator, button in NightContent's early
          returns). A saved score on no_data still renders. */}
      <SleepScoreCard night={night} reviewAction={night?.status === 'ok' && (rest.receipt || !night.in_progress)
        ? <>
            {rest.receipt && <ReviewReceipt onsetAt={rest.receipt.true_onset_at} wakeAt={rest.receipt.true_wake_at}
              inBedAt={rest.receipt.true_in_bed_at} nobodyInBed={!!rest.receipt.nobody_in_bed}
              fmtTime={rest.fmtTime} onOpen={rest.onReview} embedded />}
            {!night.in_progress && <ReviewNightButton childId={rest.childId} date={rest.date} corrected={night.corrected} />}
          </>
        : null} />
      <NightContent night={night} {...rest} />
    </>
  );
}

// #361 PR 4a: the saved settings name a camera that has since been deleted, so the replay is `no_data` with
// `scoring.problem` set (never quietly another camera's night: sleepAnalysis.js computeNight).
const savedCameraGone = (night) => night?.scoring?.problem === 'camera_deleted';

// #361 PR 4a: which settings this night was worked out with, and the switch to the other ones. Shown only when the
// server sent `scoring_view`, which it does only for a FINISHED night whose saved camera, timezone or window differ
// from today's, and never for a child whose sleep tracking is off (sleepAnalysis.js computeNightForDisplay, plan R3:
// `off` has nothing to choose between, so no line and no switch; checked here too, so an `off` night never offers
// one). The switch only changes the page's view: SleepDetail's fetch effect does the request.
//
// ⚠️ What the line names are the SETTINGS, from the server's two contexts, with the camera's LIVE name (a deleted one
// reads "a camera that no longer exists"). The timezone it names is the one the night was saved in, while every
// time on the page is shown in today's (the app setting): a stated limit (docs/sleep-tracking.md).
//
// UI refresh PR E: THE SWITCH ITSELF MOVED TO THE "⋯" MENU (`settingsSwitchOf` below is the one definition of it, used by
// the menu), so this card is the explanation only and ends by saying where the switch went. Without that sentence a person
// reading "Showing today's settings" would look for a button that is no longer under it.
function SettingsViewLine({ night }) {
  const t = useT();
  if (!night?.scoring_view || night.status === 'off') return null;
  const v = night.scoring_view;
  const showingSaved = v.applied === 'stored';
  // `describeSettings` (lib/nightView.js) returns one phrase ("Bed cam, 19:30–07:00, Australia/Melbourne", with "no camera" and "a camera
  // that no longer exists" for the two cases without a name); since phase 2d-2 it takes `t`, and the sentence takes it whole as {settings}.
  let text;
  if (showingSaved && savedCameraGone(night)) {
    text = t('sleepDetail.settingsView.cameraGone');
  } else if (showingSaved) {
    // The saved numbers came from older rules: the replay can match the settings but not the rules (plan R3). Two whole sentences, one
    // with the extra sentence in it, so a translator can word the pair as one.
    const settings = describeSettings(v.stored, v.camera_names?.stored, t);
    text = v.algo_differs
      ? t('sleepDetail.settingsView.savedEarlierRules', { settings })
      : t('sleepDetail.settingsView.saved', { settings });
  } else {
    text = t('sleepDetail.settingsView.current', { settings: describeSettings(v.current, v.camera_names?.current, t) });
  }
  return (
    <div className="card sleep-settings-view">
      <div className="sleep-settings-view__text">{text}</div>
      {/* Its own element, so the explanation above stays one sentence that tests and readers can quote. */}
      <div className="sleep-settings-view__text">{t('sleepDetail.settingsView.whereSwitch')}</div>
    </div>
  );
}

// The page's settings-view switch, for the "⋯" menu: which view it goes to and what it says. null when there is nothing to
// switch between (the same test as the line above: the server sent `scoring_view`, and sleep tracking is not off).
function settingsSwitchOf(night) {
  if (!night?.scoring_view || night.status === 'off') return null;
  return night.scoring_view.applied === 'stored'
    ? { to: 'current', labelKey: tk('sleepDetail.settingsView.showToday') }
    : { to: 'auto', labelKey: tk('sleepDetail.settingsView.showSaved') };
}

// The night's content plus, for the statuses that return early below, its timelapse. The card sits between the Timeline and the
// event tabs on an ordinary night (inside NightContentBody); those early states have no Timeline, so it goes under their message.
// It matters for `empty`: a parent who marks a night "No one was in the bed" KEEPS that night's timelapse (docs/recording.md), the
// timelapse list still returns it, and since the card left the child's page this is the only place left to watch or delete it
// (found in the Codex review of #1111). `no_data` is left out on purpose: such a night has no timelapse and the card would only
// make a request for nothing. The card renders nothing when the night has none.
const TIMELAPSE_AFTER_MESSAGE = ['off', 'no_sleep', 'empty'];
function NightContent(props) {
  const { night, childId, date } = props;
  return (
    <>
      <NightContentBody {...props} />
      {night && TIMELAPSE_AFTER_MESSAGE.includes(night.status) && <TimelapseCard key={childId} childId={childId} nightDate={date} />}
    </>
  );
}

function NightContentBody({ night, fmtTime, tz, tempUnit, childId, date, onAlertProtectionChange, onWakeProtectionChange }) {
  const t = useT();
  // The wake↔alert clip currently open in the shared player (or null). Lives here so it survives a
  // 2-min live refresh of `night` without tearing the modal down mid-watch.
  const [clipFor, setClipFor] = useState(null);
  const [wakeClip, setWakeClip] = useState(null);
  // The saved bed-transition frame open in the viewer (or null), kept as the frame itself and not an index so it
  // also survives the 2-minute refresh (#907).
  const [frameFor, setFrameFor] = useState(null);
  if (night && night.status === 'off') {
    return (
      <div className="card">
        <div className="camera-tile__sub" style={{ padding: 14 }}>
          {t('sleepDetail.off')}
        </div>
      </div>
    );
  }
  if (!night || night.status === 'no_data') {
    // #813: the deleted-camera explanation is the stable settings line above this content, and a replay that
    // names a deleted camera has no generic no-data explanation: nothing is drawn here (the "⋯" menu's Recompute,
    // when offered, is the only thing left to do with such a night).
    if (savedCameraGone(night) && night.scoring_view) return null;
    // The dashed moon ring (UI refresh PR H, the approved "no data" state) says "nothing here" by shape; the words under it are
    // unchanged, and the Recompute entry stays in the "⋯" menu (the design's "Go to last night" button is not built: see the PR).
    return (
      <div className="card sleep-empty">
        <NightPendingRing surface="card" />
        <div className="camera-tile__sub">
          {t('sleepDetail.noData')}
        </div>
      </div>
    );
  }
  if (night.status === 'no_sleep') {
    return (
      <div className="card">
        {/* A night still running has not ended without sleep: it says what the child's card says (#1341). */}
        <div className="camera-tile__sub" style={{ padding: 14 }}>{night.in_progress ? t('sleepSummary.notAsleepYet') : t('sleepDetail.noSleep')}</div>
      </div>
    );
  }
  if (night.status === 'empty') {
    // `nobody_in_bed` splits the copy, deliberately NOT `corrected` (code-review finding, 2026-09-29):
    // a detector-empty night can honestly claim full camera coverage, but a PARENT-flagged one cannot —
    // the cameras may have seen the whole night just fine, the parent is simply overruling what the
    // detector made of it, so the coverage claim would be false here. `corrected` alone is too broad a
    // test for that split: a plain TIME correction on a night that was ALREADY `status: 'empty'` also
    // sets `corrected: true` (sleepReviews.js's other `applyCorrection` branch, not `asNobodyInBed`), so
    // keying on `corrected` told a parent who had only fixed a time "You said no one was in the bed" —
    // false. `nobody_in_bed` is true ONLY on the flag path.
    return (
      <div className="card">
        <div className="camera-tile__sub" style={{ padding: 14 }}>
          {night.nobody_in_bed
            ? t('sleepDetail.empty.flagged')
            // `?? ''`: the translator leaves a literal {count} in the text for a missing value, where the old template printed "undefined".
            // A plural phrase, so the count is also what picks the form ("1 minute covered").
            : t('sleepDetail.empty.detected', { count: night.coverage_minutes ?? '' })}
        </div>
        {/* The way into the review on an `empty` night, which otherwise returns above the `ok`-night render
            and its `ReviewNightButton`. Two jobs. A flagged night MUST stay reachable here, or the flag could
            never be taken back. And a detector-empty night is the "reverse error" (the detector says empty,
            a child was really there), which #355 made correctable: giving it both an asleep and a wake-up
            time turns it into a scored night (sleepReviews.js, asScoredFromEmpty). Before #355 this was shown
            only on a `corrected` night, so that correction was unreachable from the app (PR #721 review): the
            morning card never asks about an empty night (pendingReview offers `ok` nights only, on purpose),
            and this was the one other way in. The review page opens on its time field with the bedtime
            disclosure already open for a night with no times, so both are offered. Same rule as on an `ok` night: not while the night is in progress
            (nothing is promoted until it is over). Deliberately not added to a morning prompt for every
            empty night. */}
        {!night.in_progress && (
          <div style={{ padding: '0 14px 14px' }}>
            <ReviewNightButton childId={childId} date={date} corrected={night.corrected} />
          </div>
        )}
        {/* Recompute on an `empty` night (#521) is in the page's "⋯" menu like every other status: see where
            SleepDetail mounts RecomputeNight. */}
      </div>
    );
  }

  // UI consistency (PR-C): the in-progress, still-asleep value sits under the label "Asleep" (below), so it says only
  // "<time>, ongoing"; it used to read "asleep since <time> (ongoing)" and repeat the word right under its own label.
  // The plain "<time> – <time>" range (a finished night with a wake) holds no words, only two formatted times and a dash, so it is
  // left as it was (phase 3 formats ranges); the other three have words around the times and are whole phrases.
  const range = night.in_progress
    ? night.wake_at
      ? t('sleepDetail.range.awakeSince', { onset: fmtTime(night.onset_at), wake: fmtTime(night.wake_at) })
      : t('sleepDetail.range.ongoing', { onset: fmtTime(night.onset_at) })
    : night.wake_at
      ? `${fmtTime(night.onset_at)} – ${fmtTime(night.wake_at)}`
      : t('sleepDetail.range.stillAsleep', { onset: fmtTime(night.onset_at), end: fmtTime(night.window_end) });
  const wakes = night.wakes || [];
  const visits = night.visits || [];
  const hasChildOut = visits.some((v) => v.type === 'child_out');
  const hasRoom = visits.some((v) => v.type !== 'child_out');
  const hasGap = (night.segments || []).some((s) => s.state === 'gap');
  const states = new Set((night.segments || []).map((s) => s.state));
  const transitionTypes = new Set((night.transitions || []).map((tx) => tx.type));
  const alerts = night.alerts || [];
  const wakeClips = night.wakeClips || [];
  // #1379: a corrected night whose minutes have aged out is served from its saved row, which has totals and neither list. An
  // ABSENT list is "not known"; drawing it as an empty one put "No wake-ups" under a count of 3. An empty list is a measured night.
  const hasRecord = Array.isArray(night.segments) || Array.isArray(night.wakes);
  // #907. Absent on a server from before the field existed (and on a night with no camera): no buttons, no error.
  const frames = night.transition_frames || [];
  // Coverage is measured against elapsed time so far for a live night, not the full window.
  const covEnd = night.in_progress && night.as_of ? night.as_of : night.window_end;
  const covWindowMin = Math.max(1, Math.round((utcMs(covEnd) - utcMs(night.window_start)) / 60000));
  // Shown whenever ANY minute was not covered, judged on the raw minutes: 719 of 720 rounds to 100%, and a line that vanishes for
  // a night with a gap would hide exactly what it is for. A partial night is never printed as 100% (capped at 99).
  const partialCoverage = night.coverage_minutes < covWindowMin;
  const covPct = Math.min(99, Math.round((night.coverage_minutes / covWindowMin) * 100));

  return (
    <>
      {/* A night whose card has no sheet (no score, or still in progress with a stale one) keeps its facts here.
          A scored night gets these same facts in the sheet (sheetScoreOf is the card's own test); the tools below
          remain reachable on the page. */}
      {!sheetScoreOf(night) && <div className="card sleep-detail__summary">
        <div className="sleep-detail__stats">
          {/* "In bed" first, so the two times read in the order they happened. Only when the put-down
              is a real minute or more before sleep — see showsInBed for why that check is one-way. */}
          {showsInBed(night) && <Stat label={t('sleepDetail.stat.inBed')} value={fmtTime(night.in_bed_at)} />}
          <Stat label={night.in_progress ? t('sleepDetail.stat.asleep') : t('sleepDetail.stat.asleepFromTo')} value={range} />
          {/* #355: null means nothing was measured, so it gets the page's own empty-value dash (the one
              fmtDurAbbr returns; #355 review, Opus L6), never a made-up 0. A measured 0 still reads 0 / 0m:
              fmtDurAbbr(0) would hide it behind that dash. Since the review's amendment A a correction no
              longer nulls these, but a null from anywhere else still renders honestly. */}
          <Stat label={t('sleepDetail.stat.wakeUps')} value={night.wake_count == null ? '—' : String(night.wake_count)} />
          <Stat label={t('sleepDetail.stat.longestStretch')} value={night.longest_stretch_minutes == null ? '—' : night.longest_stretch_minutes === 0 ? fmtDurBig(0, t) : fmtDurAbbr(night.longest_stretch_minutes, t)} />
          {partialCoverage && <Stat label={t('sleepDetail.stat.coverage')} value={`${covPct}%`} />}
        </div>
      </div>}
      <div className="sleep-detail__tools">
        <RefinedTimes night={night} fmtTime={fmtTime} />
        {night.analysis_camera_name && (
          <div className="sleep-detail__source">
            {/* The camera's name is data, in bold wherever the translator puts it in the sentence. */}
            {boldParts(t('sleepDetail.measuredFrom', { camera: bold(night.analysis_camera_name) }))}
          </div>
        )}
        <FaultyMicNote night={night} />
        {/* The review button for an `ok` night is inside the night card (NightBody); Recompute is in the "⋯" menu. */}
      </div>

      <div className="card">
        <div className="sleep-card-title">{t('sleepDetail.timeline.title')}</div>
        {hasRecord
          ? <Timeline night={night} fmtTime={fmtTime} tz={tz} tempUnit={tempUnit} />
          : <div className="camera-tile__sub">{t('sleepDetail.timeline.unavailable')}</div>}
        <div className="sleep-legend">
          {states.has('asleep') && <span><i className="sleep-legend__sw sleep-seg--asleep" aria-hidden="true" />{afterIcon(t('sleepDetail.legend.asleep'))}</span>}
          {states.has('stir') && <span><i className="sleep-legend__sw sleep-seg--stir" aria-hidden="true" />{afterIcon(t('sleepDetail.legend.stirring'))}</span>}
          {states.has('wake') && <span><i className="sleep-legend__sw sleep-seg--wake" aria-hidden="true" />{afterIcon(t('sleepDetail.legend.awake'))}</span>}
          {(states.has('awake') || states.has('settling')) && <span><i className="sleep-legend__sw sleep-seg--awake" aria-hidden="true" />{afterIcon(t('sleepDetail.legend.beforeAfterSleep'))}</span>}
          {hasGap && <span><i className="sleep-legend__sw sleep-seg--gap" aria-hidden="true" />{afterIcon(t('sleepDetail.legend.noData'))}</span>}
          {hasRoom && <span><i className="sleep-legend__sw sleep-legend__sw--visit" aria-hidden="true" />{afterIcon(t('sleepDetail.movementOutside'))}</span>}
          {hasChildOut && <span><i className="sleep-legend__sw sleep-legend__sw--out" aria-hidden="true" />{afterIcon(t('sleepDetail.outOfBed'))}</span>}
          {transitionTypes.has('into_bed') && <span><i className="sleep-tl__tx sleep-tl__tx--in" aria-hidden="true" style={{ position: 'static', display: 'inline-block', transform: 'none', margin: '0 4px 1px 0', verticalAlign: 'middle' }} />{afterIcon(t('sleepDetail.gotIntoBed'))}</span>}
          {transitionTypes.has('out_of_bed') && <span><i className="sleep-tl__tx sleep-tl__tx--out" aria-hidden="true" style={{ position: 'static', display: 'inline-block', transform: 'none', margin: '0 4px 0 0', verticalAlign: 'middle' }} />{afterIcon(t('sleepDetail.gotOutOfBed'))}</span>}
        </div>
        <ClimateTrack night={night} startMs={utcMs(night.display_start || night.window_start)} endMs={utcMs(night.display_end || night.window_end)} tempUnit={tempUnit} />
        <VitalsTracks night={night} startMs={utcMs(night.display_start || night.window_start)} endMs={utcMs(night.display_end || night.window_end)} />
      </div>

      {/* This night's timelapse, directly under the Timeline (owner, 2026-11-15: it moved here from the child's page). Keyed by
          child only: the card fetches the child's list and picks this night's row from it. It is drawn here and not in the
          early-return states above because a night with no data has no timelapse either. It renders nothing when this night
          has none. ⚠️ Stepping to another night passes through "Loading night…" (NightBody), which unmounts this whole block,
          so the card asks for the list again for each night drawn: one small request, and the card appears a moment after the
          night does. Keeping the list across nights would mean fetching it in this page instead of in the card. */}
      <TimelapseCard key={childId} childId={childId} nightDate={date} />

      {hasRecord && <NightEventTabs key={`${childId}|${date}`} wakes={wakes} wakeCount={night.wake_count} visits={visits} alerts={alerts}
        wakeClips={wakeClips} frames={frames} fmtTime={fmtTime} onPlay={setClipFor}
        onPlayWake={setWakeClip} onShowFrame={setFrameFor}
        morningWakeAt={!night.in_progress && !wakeDoubted(night) ? night.wake_at : null} />}

      {clipFor && <ClipPlayerModal ev={clipFor} onClose={() => setClipFor(null)}
        onProtectedChange={(clipId, value) => {
          setClipFor((prev) => prev && ({ ...prev, protected: value }));
          onAlertProtectionChange(clipId, value);
        }} />}
      {frameFor && (
        <ImagePreviewModal
          title={t('sleepDetail.frame.modalTitle', { time: fmtTime(frameFor.at) })}
          imagePath={`/cameras/bed-transitions/${frameFor.id}/snapshot`}
          meta={frameFor.type === 'out_of_bed' ? t('sleepDetail.frame.metaOut') : t('sleepDetail.frame.metaIn')}
          onClose={() => setFrameFor(null)}
        />
      )}
      {wakeClip && (
        <WakeClipPlayerModal
          clip={wakeClip}
          title={t('sleepDetail.wakeClip.modalTitle', { time: fmtTime(wakeClip.started_at) })}
          onClose={() => setWakeClip(null)}
          onProtectedChange={(clipId, value) => {
            setWakeClip((prev) => prev && ({ ...prev, protected: value }));
            onWakeProtectionChange(clipId, value);
          }}
        />
      )}
    </>
  );
}

function NightEventTabs({ wakes: allWakes, wakeCount, visits, alerts, wakeClips, frames, fmtTime, onPlay, onPlayWake, onShowFrame, morningWakeAt }) {
  const t = useT();
  // The tab says N wake-ups and the summary says `wake_count`, so both must come from the same rows: the server's standalone
  // morning-wake row is listed with "Up for the day", not counted (see splitMorningWake). The old card counted every row.
  const { counted: wakes, morning } = splitMorningWake(allWakes, wakeCount);
  // The parent keys this component by child and night, so a newly opened night chooses its own useful default.
  const [selected, setSelected] = useState(() => wakes.length === 0 && visits.length > 0 ? 'room' : 'wakes');
  // The Room activity explanation is behind a "What is this?" button (owner, staging phone 2026-11-13: a six-line paragraph above the list).
  const [explainOpen, setExplainOpen] = useState(false);
  const tabs = ['wakes', 'room'];
  // Every id here carries a per-instance prefix: fixed strings ("sleep-events-wakes-tab") would collide as soon as two of these
  // sit in one document (two nights open at once, a modal that embeds one), and a duplicate id points aria-controls and
  // aria-labelledby at the FIRST copy, so the second instance's tabs would drive the wrong panel for a screen reader.
  const ids = useId();
  const tabId = (tab) => `${ids}-${tab}-tab`;
  const panelId = (tab) => `${ids}-${tab}-panel`;
  const explainId = `${ids}-explain`;
  const chooseFromKey = (event, index) => {
    let next;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    setSelected(tabs[next]);
    event.currentTarget.parentElement.querySelectorAll('[role="tab"]')[next].focus();
  };
  return (
    <div className="card sleep-events">
      <div className="sleep-events__tabs seg-track seg-track--tabs" role="tablist" aria-label={t('sleepDetail.tabs.label')}>
        {tabs.map((tab, index) => (
          <button key={tab} type="button" role="tab" id={tabId(tab)}
            aria-controls={panelId(tab)} aria-selected={selected === tab}
            className={`seg-track__btn${selected === tab ? ' seg-track__btn--active' : ''}`}
            tabIndex={selected === tab ? 0 : -1} onClick={() => setSelected(tab)}
            onKeyDown={(event) => chooseFromKey(event, index)}>
            {/* `number`, not `count`: this is a label with a figure after it ("Wake-ups · 1"), not a counted noun, so it is one phrase. */}
            {tab === 'wakes' ? t('sleepDetail.tabs.wakeUps', { number: wakes.length }) : t('sleepDetail.tabs.roomActivity', { number: visits.length })}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={panelId('wakes')} aria-labelledby={tabId('wakes')} hidden={selected !== 'wakes'}>
        {wakes.length === 0 ? (
            <div className="camera-tile__sub sleep-events__empty">{t('sleepDetail.tabs.noWakeUps')}</div>
          ) : (
            <ul className="sleep-wakes">
              {wakes.map((w, i) => (
                <WakeItem key={`${w.start_at}|${i}`} wake={w} hits={alertsInRange(alerts, w.start_at, w.end_at)}
                  clip={clipForWake(wakeClips, w.start_at, w.end_at)}
                  fmtTime={fmtTime} onPlay={onPlay} onPlayWake={onPlayWake} />
              ))}
            </ul>
          )}
        {/* The morning row keeps what the server attached to it (a clip, alerts), so it is a real row when it has any. */}
        {morning && morningWakeAt ? (
          <ul className="sleep-wakes sleep-events__morning-list">
            <WakeItem wake={morning} morningAt={morningWakeAt} hits={alertsInRange(alerts, morning.start_at, morning.end_at)}
              clip={clipForWake(wakeClips, morning.start_at, morning.end_at)}
              fmtTime={fmtTime} onPlay={onPlay} onPlayWake={onPlayWake} />
          </ul>
        ) : (
          <>
            {/* An unconfirmed morning wake has no "Up for the day" time to show: its row stays a plain, uncounted wake row. */}
            {morning && (
              <ul className="sleep-wakes sleep-events__morning-list">
                <WakeItem wake={morning} hits={alertsInRange(alerts, morning.start_at, morning.end_at)}
                  clip={clipForWake(wakeClips, morning.start_at, morning.end_at)}
                  fmtTime={fmtTime} onPlay={onPlay} onPlayWake={onPlayWake} />
              </ul>
            )}
            {!morning && morningWakeAt && <div className="sleep-events__morning"><span><Sunrise size={16} aria-hidden="true" />{afterIcon(t('sleepDetail.upForTheDay'))}</span><time>{fmtTime(morningWakeAt)}</time></div>}
          </>
        )}
      </div>
      <div role="tabpanel" id={panelId('room')} aria-labelledby={tabId('room')} hidden={selected !== 'room'}>
        <>
            {visits.length > 0 && (
              <>
                {/* ONE short line: the kind every plain row stands for (the dot is the same teal as the timeline's ring), and the button that
                    opens the full explanation, unchanged. The rows themselves no longer repeat "Movement outside the bed" as a chip. */}
                <div className="sleep-events__explain">
                  <span className="sleep-events__caption"><i className="sleep-visit-dot" aria-hidden="true" />{afterIcon(t('sleepDetail.movementOutside'))}</span>
                  <button type="button" className="sleep-events__what" aria-expanded={explainOpen} aria-controls={explainOpen ? explainId : undefined}
                    onClick={() => setExplainOpen((o) => !o)}>{t('sleepDetail.tabs.whatIsThis')}</button>
                </div>
                {/* Two whole texts (the second carries the extra sentence about saved frames), so a translator words each as one. */}
                {explainOpen && <div id={explainId} className="camera-tile__sub sleep-events__explain-text">{frames.length > 0 ? t('sleepDetail.tabs.explainWithFrames') : t('sleepDetail.tabs.explain')}</div>}
              </>
            )}
            {visits.length === 0 ? <div className="camera-tile__sub sleep-events__empty">{t('sleepDetail.tabs.noRoomActivity')}</div> : (
              <ul className="sleep-wakes">
                {/* A live update may insert a row before an open one; time and type keep its state with that row. */}
                {visits.map((v) => (
                  <VisitItem key={`${v.start_at}|${v.type}`} visit={v} frames={framesForVisit(frames, v)} fmtTime={fmtTime} onShowFrame={onShowFrame} />
                ))}
              </ul>
            )}
        </>
      </div>
    </div>
  );
}

// One wake-up row. Collapsed by default (time + duration + chips); expand it to see the correlated
// alerts and play whatever was recorded.
//
// Most wakes have no alert at all — measured over 101 nights, 53% of them — because the sleep tracker
// counts a minute active on a ~200 ms blip while an alert waits for 2-3 seconds sustained. That used to
// leave a row you couldn't investigate. The automatic wake clip (roadmap 2.4) fills exactly that gap,
// so a wake is expandable when it has EITHER an alert or a clip.
// `morningAt` marks the morning-wake row: it reads "Up for the day" with the time the child got up, instead of a range and a length.
function WakeItem({ wake, hits, clip, fmtTime, onPlay, onPlayWake, morningAt }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const expandable = hits.length > 0 || !!clip;
  const head = (
    <>
      {morningAt
        ? <span className="sleep-wakes__time sleep-events__morning-label"><Sunrise size={16} aria-hidden="true" />{afterIcon(t('sleepDetail.upForTheDay'))}</span>
        : <span className="sleep-wakes__time">{fmtTime(wake.start_at)} – {fmtTime(wake.end_at)}</span>}
      <span className="sleep-wakes__headright">
        <span className="sleep-wakes__dur">{morningAt ? fmtTime(morningAt) : fmtDur(wake.minutes, t)}</span>
        {hits.length > 0 && (
          <span className="sleep-wakes__badge">
            <Zap size={11} aria-hidden="true" />{t('sleepDetail.wake.alerts', { count: hits.length })}
          </span>
        )}
        {clip && (
          <span className="sleep-wakes__badge" title={t('sleepDetail.wake.clipTitle')}>
            <Video size={11} aria-hidden="true" />{t('sleepDetail.wake.clip')}
          </span>
        )}
        {!!clip?.protected && <ProtectedBadge />}
        {expandable && <ChevronDown size={16} className={`sleep-wakes__chev${open ? ' is-open' : ''}`} aria-hidden="true" />}
      </span>
    </>
  );
  return (
    <li className={`sleep-wakes__item${expandable ? ' sleep-wakes__item--expandable' : ''}`}>
      {expandable ? (
        <button type="button" className="sleep-wakes__head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {head}
        </button>
      ) : (
        <div className="sleep-wakes__head">{head}</div>
      )}
      {open && (
        <ul className="sleep-wakes__alerts">
          {clip && <WakeClipRow clip={clip} fmtTime={fmtTime} onPlay={onPlayWake} />}
          {hits.map((a) => <AlertRow key={a.id} a={a} fmtTime={fmtTime} onPlay={onPlay} />)}
        </ul>
      )}
    </li>
  );
}

// One Room activity row. Same shape as a wake-up row (a head that expands, the detail underneath), because
// that is where people already look for "what did the camera see here": the first version put one picture
// button per frame in the row's header, and with two or three frames plus the tag and the duration the header
// no longer fitted a phone (owner's screenshot, 2026-10-31).
//
// Expandable only when a saved frame lies near the row; a row with none is a plain line, with no arrow and no
// empty state. It lists ALL the frames near it, never one picked for the row: a row can span two bed events,
// and choosing between them here would hide the very frame someone is looking for. The head is ONE line at 320px
// for a viewer at home: the right group (chip, duration, arrow) never drops under the time (index.css, the
// `.sleep-wakes__head--visit` rules). The only wrap left is INSIDE the time cell, for a viewer away from home whose two
// times each carry a zone suffix and cannot fit; the time wraps there rather than being cut or pushing the page sideways.
export function VisitItem({ visit, frames, fmtTime, onShowFrame }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const expandable = frames.length > 0;
  const isOut = visit.type === 'child_out';
  const head = (
    <>
      <span className="sleep-wakes__time">
        {/* The common kind is a dot with the full wording as its name and title (a screen reader still hears "Movement outside the bed" on
            every row, and a pointer shows it), and only the less common "Out of bed" keeps a chip. One line per row: the long chip made every
            row wrap on a phone and put the time on a line of its own. */}
        {!isOut && <span className="sleep-visit-dot" role="img" aria-label={t('sleepDetail.movementOutside')} title={t('sleepDetail.movementOutside')} />}
        {isOut && <span className="sleep-visit-dot sleep-visit-dot--out" aria-hidden="true" />}
        {fmtTime(visit.start_at)}{visit.minutes > 1 ? ` – ${fmtTime(visit.end_at)}` : ''}
      </span>
      <span className="sleep-visit-right">
        {/* ONE phrase in two parts: the CSS hides the second on a narrow phone (so the row fits 320px) and the tag reads "Out". A translation
            words them as a pair ("Out" + " of bed"); the second part starts with the space that joins them, as the English always did. */}
        {isOut && <span className="sleep-visit-tag sleep-visit-tag--out">{t('sleepDetail.visit.out')}<span className="sleep-visit-tag__more">{t('sleepDetail.visit.outMore')}</span></span>}
        <span className={`sleep-wakes__dur ${isOut ? 'sleep-wakes__dur--out' : 'sleep-wakes__dur--visit'}`}>{fmtDur(visit.minutes, t)}</span>
        {expandable && <ChevronDown size={16} className={`sleep-wakes__chev${open ? ' is-open' : ''}`} aria-hidden="true" />}
      </span>
    </>
  );
  return (
    <li className={`sleep-wakes__item${expandable ? ' sleep-wakes__item--expandable' : ''}`}>
      {expandable ? (
        <button type="button" className="sleep-wakes__head sleep-wakes__head--visit" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {head}
        </button>
      ) : (
        <div className="sleep-wakes__head sleep-wakes__head--visit">{head}</div>
      )}
      {/* `expandable` too: a refresh can leave an open row with no frames, and it must not keep an empty detail box. */}
      {open && expandable && (
        <ul className="sleep-wakes__alerts">
          {frames.map((f) => {
            const isOutFrame = f.type === 'out_of_bed';
            return (
              <li key={f.id} className="sleep-wakes__alert">
                {/* Whole phrases for each of the two, not the label lower-cased inside a sentence: lower-casing is English's rule. */}
                <button type="button" className="sleep-wakes__thumbwrap" onClick={() => onShowFrame(f)}
                  aria-label={isOutFrame ? t('sleepDetail.frame.showOut', { time: fmtTime(f.at) }) : t('sleepDetail.frame.showIn', { time: fmtTime(f.at) })}>
                  <img className="sleep-wakes__thumb sleep-wakes__thumb--frame" src={api.url(`/cameras/bed-transitions/${f.id}/snapshot`)} alt="" loading="lazy" />
                </button>
                <div className="sleep-wakes__alert-body">
                  <span className="sleep-wakes__alert-label">{isOutFrame ? t('sleepDetail.gotOutOfBed') : t('sleepDetail.gotIntoBed')}</span>
                  <span className="sleep-wakes__alert-meta">{t('sleepDetail.frame.rowMeta', { time: fmtTime(f.at) })}</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

// A single correlated alert inside an expanded wake. Shows the snapshot thumbnail (falling back to a
// type icon) + label + time/camera/detail; when a clip was recorded (clip_status === 'ready') the
// thumbnail becomes a play button that opens the same clip player used in the alert feed.
function AlertRow({ a, fmtTime, onPlay }) {
  const t = useT();
  const hasClip = a.clip_status === 'ready';
  // Same rule as the alert lists (#1159): only a sound alert shows what the clip's audio was heard to be. The alert query
  // returns the stored label on any row, so the type check lives here, as it does in AlertList and RecentAlerts.
  const heard = a.type === 'sound' ? audioLabelText(a.audio_label, t) : null;
  const thumb = a.snapshot ? (
    <img className="sleep-wakes__thumb" src={api.url(`/cameras/alerts/${a.id}/snapshot`)} alt="" loading="lazy" />
  ) : (
    <span className="sleep-wakes__thumb sleep-wakes__thumb--empty" aria-hidden="true"><AlertTypeIcon type={a.type} /></span>
  );
  return (
    <li className="sleep-wakes__alert">
      {hasClip ? (
        <button type="button" className="sleep-wakes__thumbwrap" onClick={() => onPlay(a)}
          aria-label={a.camera_name ? t('sleepDetail.alert.playClip', { camera: a.camera_name }) : t('sleepDetail.alert.playClipNoName')}>
          {thumb}
          <span className="sleep-wakes__play" aria-hidden="true"><Play size={13} fill="currentColor" /></span>
        </button>
      ) : (
        <span className="sleep-wakes__thumbwrap">{thumb}</span>
      )}
      <div className="sleep-wakes__alert-body">
        <span className="sleep-wakes__alert-label">{a.clip_status === 'pending' ? t('sleepDetail.alert.labelRecording', { label: alertLabel(a.type, t) }) : alertLabel(a.type, t)}{hasClip && !!a.protected && <ProtectedBadge />}{heard && <span className="clip-protected-badge">{heard}</span>}</span>
        <span className="sleep-wakes__alert-meta">
          {fmtTime(a.created_at)}{a.camera_name ? ` · ${a.camera_name}` : ''}{a.detail ? ` · ${a.detail}` : ''}
        </span>
      </div>
    </li>
  );
}

function Stat({ label, value }) {
  return (
    <div className="sleep-stat">
      <div className="sleep-stat__label">{label}</div>
      <div className="sleep-stat__value">{value}</div>
    </div>
  );
}

// #904: the faulty-microphone guard (backend lib/micGuard.js) ignored this many minutes of the night's sound, so the
// night does not count them as awake time; a parent seeing "asleep" over a night the microphone was banging needs to
// know why. `sound_discounted_minutes` is an ADDED key: a server from before it (no key), an unscored night (null)
// and an ordinary night (0) all show nothing. The detail page only: the child's card and the morning push read the
// stored night, which has no such column (docs/sleep-tracking.md, "A microphone that looks faulty"). On a night a
// parent corrected, the count stays the detector's own (over the span it worked out, see applyCorrection), so the line
// is about the microphone during that night, not about the corrected times shown: the wording claims no span.
function FaultyMicNote({ night }) {
  const t = useT();
  const minutes = night.sound_discounted_minutes;
  if (!(typeof minutes === 'number' && minutes > 0)) return null;
  return (
    <div className="sleep-detail__source">
      {t('sleepDetail.faultyMic', { duration: fmtDurBig(minutes, t) })}
    </div>
  );
}

// The headline times now come from bed entry/exit detection where a real transition supports them. This
// strip shows what movement & sound ALONE would have reported, and only when the two differ — so the two
// methods can still be compared each morning now that the better one is the default. Older nights
// (computed before the promotion) have no *_algo values and simply show nothing.
function RefinedTimes({ night, fmtTime }) {
  const t = useT();
  // #1380: a time the parent corrected is left out. It came from neither method, and the note under the strip says the times
  // above come from bed entry/exit detection. `algo_*` is the detector's own headline time, which a correction replaced.
  const parentSet = (shown, detector) => Boolean(night.corrected) && shown !== detector;
  const onsetDiff = night.onset_at_algo && night.onset_at_algo !== night.onset_at && !parentSet(night.onset_at, night.algo_onset_at);
  const wakeDiff = night.wake_at_algo && night.wake_at_algo !== night.wake_at && !parentSet(night.wake_at, night.algo_wake_at);
  if (!onsetDiff && !wakeDiff) return null;
  return (
    <div className="sleep-refined">
      <span className="sleep-refined__label"><DoorOpen size={13} aria-hidden="true" />{afterIcon(t('sleepDetail.refined.label'))}</span>
      {onsetDiff && (
        <span className="sleep-refined__item">
          {/* A word, then two times (the algorithm's struck through, then the one shown): a label before values, not a sentence, so the
              trailing space the English always had is the layout between them and stays in the code. */}
          {`${t('sleepDetail.refined.asleep')} `}<span className="sleep-refined__old">{fmtTime(night.onset_at_algo)}</span><b>{fmtTime(night.onset_at)}</b>
        </span>
      )}
      {wakeDiff && (
        <span className="sleep-refined__item">
          {`${t('sleepDetail.refined.woke')} `}<span className="sleep-refined__old">{fmtTime(night.wake_at_algo)}</span><b>{night.wake_at ? fmtTime(night.wake_at) : '—'}</b>
        </span>
      )}
      <span className="sleep-refined__note">{t('sleepDetail.refined.note')}</span>
    </div>
  );
}

// Half the painted width of the markers above the bar, for markerLeft: the room-activity ring is 9px wide (border-box, border
// included) plus its 1px outer ring, so 5.5px to the edge; the into/out-of-bed triangle is 8px wide (4px). See .sleep-tl__visit / __tx.
const VISIT_HALF_PX = 5.5;
const TX_HALF_PX = 4;
// A heart-rate or breathing point labels the scrubbed minute only within one grid step of it: the server's points are 5 minutes
// apart, so this is "the bucket the finger is in or the one beside it", and anything further is a hole, not a reading.
const VITALS_NEAR_MS = 5 * 60000;
// The tracks break the line where two neighbouring points are further apart than this (a hole of at least two empty 5-minute
// buckets), so a sensor that was off for half an hour does not read as a smooth line through the gap. One empty bucket (10
// minutes between points) is bridged: a single missed bucket is ordinary and a break there would look like a fault.
const VITALS_GAP_MS = 10 * 60000;

// The to-scale bar: each segment positioned by its share of the window, plus hour tick labels and
// onset/wake markers so the wake-ups read against a real time axis.
function Timeline({ night, fmtTime, tz, tempUnit }) {
  const t = useT();
  const display = useDisplay();
  const homeTime = useHomeTime();
  // The bar spans the night that was actually SLEPT, which can start before the configured window — see
  // display_start in sleepAnalysis. Falls back to the window for an older payload that has neither.
  const startMs = utcMs(night.display_start || night.window_start);
  const endMs = utcMs(night.display_end || night.window_end);
  const totalMs = Math.max(1, endMs - startMs);
  const segs = useMemo(() => night.segments || [], [night.segments]);
  // Keyed by the segments, not by every render: a hover (setHover) re-renders this component on each pointer move and the merge
  // must not run again for it.
  const drawingSegs = useMemo(() => timelineDrawingSegments(segs), [segs]);

  // Hover bubble: as the cursor (or a finger) moves across the bar, show the time under it, the sleep
  // status at that moment, and — if the room had a sensor — the temperature then. `null` = not hovering.
  const barRef = useRef(null);
  const tipRef = useRef(null);
  const [hover, setHover] = useState(null);
  const [tipLeft, setTipLeft] = useState(null);
  const [barWidth, setBarWidth] = useState(0);
  // The side gaps need actual screen space. Eight pixels leaves a visible block after both 2px gaps;
  // it is a drawing threshold, unrelated to the minutes used for sleep analysis.
  const STIR_GAP_WIDTH_PX = 8;
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return undefined;
    const measure = () => setBarWidth(bar.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  const tempSeries = useMemo(
    () => (night.climate?.series || []).filter((p) => p.temperature != null).map((p) => ({ ms: utcMs(p.t), c: p.temperature })),
    [night]
  );
  // The radar's heart rate and breathing (`night.vitals.series`, the server's 5-minute points; only on the detail read). Each
  // point holds the bucket's values or null; a bucket with neither is absent, which is a gap in the data and shown as one.
  const vitalsSeries = useMemo(
    () => (night.vitals?.series || []).map((p) => ({ ms: utcMs(p.t), hr: p.hr ?? null, rr: p.rr ?? null })),
    [night]
  );
  const toF = tempUnit === 'F';
  const tempUnitLabel = `°${tempUnit || 'C'}`;

  // The nearest point's value for `key` ('hr' | 'rr') when it is within VITALS_NEAR_MS of the scrubbed time, else null: a hole
  // in the data is not labelled with a reading from further away (the temperature does the same with a wider reach, below).
  function vitalAt(ms, key) {
    let best = null;
    for (const p of vitalsSeries) {
      if (p[key] == null) continue;
      if (!best || Math.abs(p.ms - ms) < Math.abs(best.ms - ms)) best = p;
    }
    return best && Math.abs(best.ms - ms) <= VITALS_NEAR_MS ? best[key] : null;
  }

  function stateAt(ms) {
    const s = segs.find((seg) => utcMs(seg.from_at) <= ms && ms < utcMs(seg.to_at));
    return (s || segs[ms >= endMs ? segs.length - 1 : 0] || {}).state;
  }
  function tempAt(ms) {
    if (!tempSeries.length) return null;
    let best = tempSeries[0];
    for (const p of tempSeries) if (Math.abs(p.ms - ms) < Math.abs(best.ms - ms)) best = p;
    // Only report a nearby reading (within ~10 min) so we don't label a gap with a far-off temperature.
    if (Math.abs(best.ms - ms) > 10 * 60000) return null;
    const c = best.c;
    return `${formatDecimal(toF ? (c * 9) / 5 + 32 : c, 1, display)}${tempUnitLabel}`;
  }
  const fmtMs = (ms) => homeTime.time(new Date(ms));

  function updateHover(clientX) {
    const el = barRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const f = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ms = startMs + f * totalMs;
    // `stateName` and `ms`, not the finished words: the bubble is state, and a finished English word or time kept in state would not
    // follow a language that arrives while the bubble is open (both are worded where they are drawn, below, and so is the temperature: it was a finished string in the state until the phase 3c review).
    setHover({ pct: f * 100, ms, stateName: stateAt(ms), hr: vitalAt(ms, 'hr'), rr: vitalAt(ms, 'rr') });
  }

  useLayoutEffect(() => {
    if (!hover || !tipRef.current || !barRef.current) return;
    const width = barRef.current.getBoundingClientRect().width;
    const tipWidth = tipRef.current.getBoundingClientRect().width;
    if (!width || !tipWidth) return;
    // #1093, Codex plan review 2026-11-17: clamp the bubble's centre, while the cursor keeps the true minute.
    const half = Math.min(tipWidth, width) / 2;
    setTipLeft(Math.max(half, Math.min(width - half, width * hover.pct / 100)));
    // `barWidth` (the ResizeObserver's state, above) is a dependency so a bar that narrows while a bubble is open
    // re-clamps it (Codex code review of #1154, P2) instead of leaving the old pixel position.
  }, [hover, barWidth]);

  // A night still running: the bar is drawn from the start to NOW (display_end is clipped to the analysed minutes), so the
  // window's configured end (7 am) is not where the bar ends. The owner saw "7:00 pm ... 7:00 am" under a bar that stopped at
  // 8:31 pm (2026-11-14). Finished nights are left exactly as they were.
  const live = Boolean(night.in_progress && night.as_of);
  const ticks = useMemo(() => {
    const out = [];
    // First whole hour at/after the window start (the window is aligned to a local hour, so stepping
    // by 1h keeps local-hour alignment). Label every 2h to avoid clutter.
    // A live night is often only an hour or two long, so it labels EVERY hour while it is short, and leaves the label off a tick
    // that sits on either end of the bar: the row below already names the start and the "Now" time there, and a second "7p"
    // directly above "7:00 pm" read as a repeat.
    const every = live && totalMs <= 4 * 3600000 ? 1 : 2;
    let ms = Math.ceil(startMs / 3600000) * 3600000;
    let eligible = 0;
    for (; ms <= endMs; ms += 3600000) {
      const pct = ((ms - startMs) / totalMs) * 100;
      const onEnd = live && (pct < 1 || pct > 99);
      // #1093, Codex plan review 2026-11-17: skipped end ticks do not consume label parity.
      out.push({ pct, label: !onEnd && eligible++ % every === 0 ? shortHour(ms, tz, display) : null });
    }
    return out;
  }, [startMs, endMs, totalMs, tz, live, display]);

  const onsetPct = pctOf(night.onset_at, startMs, totalMs);
  const wakePct = night.wake_at ? pctOf(night.wake_at, startMs, totalMs) : null;
  const nowPct = night.in_progress && night.as_of ? pctOf(night.as_of, startMs, totalMs) : null;
  const visits = night.visits || [];
  // Bed entry/exit transitions — clamp to [0,100] since the morning exit can land just past the window
  // end (the shadow-wake lookahead), and drop any that fall well outside the bar.
  const transitions = (night.transitions || [])
    .map((tx) => ({ ...tx, pct: pctOf(tx.at, startMs, totalMs) }))
    .filter((tx) => tx.pct != null && tx.pct >= -1 && tx.pct <= 101)
    .map((tx) => ({ ...tx, pct: Math.max(0, Math.min(100, tx.pct)) }));

  return (
    <div className="sleep-tl">
      {/* Moment markers: ▼ got into bed / ▲ got out of bed, from the frame-diff detector. These are
          instants; the round markers below are spans, which is why the wording differs. */}
      {transitions.length > 0 && (
        <div className="sleep-tl__txs">
          {transitions.map((tx, i) => (
            <span key={i} className={`sleep-tl__tx ${tx.type === 'into_bed' ? 'sleep-tl__tx--in' : 'sleep-tl__tx--out'}`}
              style={{ left: markerLeft(tx.pct, TX_HALF_PX) }}
              title={tx.type === 'into_bed' ? t('sleepDetail.timeline.intoBedAt', { time: fmtTime(tx.at) }) : t('sleepDetail.timeline.outOfBedAt', { time: fmtTime(tx.at) })} />
          ))}
        </div>
      )}
      <div className={`sleep-tl__barwrap${visits.length > 0 ? ' sleep-tl__barwrap--room' : ''}`} ref={barRef}
        onMouseMove={(e) => updateHover(e.clientX)}
        onMouseLeave={() => setHover(null)}
        onTouchStart={(e) => updateHover(e.touches[0].clientX)}
        onTouchMove={(e) => updateHover(e.touches[0].clientX)}
        onTouchEnd={() => setHover(null)}
      >
        {/* Room-activity (outside-bed) markers sit above the bar (top -20px of the wrapper, which makes room for them) so they
            read as events, not sleep state. They are inside the wrapper so the bar's own coordinates position them. The strip is
            therefore inside the hover wrapper too, and React events bubble through the DOM tree whatever the geometry, so without
            the handlers below moving over a marker would show the bar's sleep-status tooltip for a minute the pointer is not over.
            Over the strip the tooltip is cleared instead (Codex review of #1057); the markers keep their own `title`. */}
        {visits.length > 0 && (
          <div className="sleep-tl__visits"
            onMouseMove={(e) => { e.stopPropagation(); setHover(null); }}
            onTouchStart={(e) => { e.stopPropagation(); setHover(null); }}
            onTouchMove={(e) => { e.stopPropagation(); setHover(null); }}>
            {visits.map((v, i) => (
              <span key={i} className={`sleep-tl__visit${v.type === 'child_out' ? ' sleep-tl__visit--out' : ''}`}
                style={{ left: markerLeft(pctOf(v.start_at, startMs, totalMs), VISIT_HALF_PX) }}
                title={v.type === 'child_out' ? t('sleepDetail.timeline.visitOutAt', { time: fmtTime(v.start_at) }) : t('sleepDetail.timeline.visitMovementAt', { time: fmtTime(v.start_at) })} />
            ))}
          </div>
        )}
        <div className="sleep-tl__bar">
          {drawingSegs.map((s, i) => (
            <div key={i} className={`sleep-seg ${SEG_CLASS[s.state] || 'sleep-seg--awake'}${s.state === 'stir' && (s.minutes === 1 || s.minutes / (totalMs / 60000) * barWidth < STIR_GAP_WIDTH_PX) ? ' sleep-seg--stir-quiet' : ''}`}
              style={{ width: `${(s.minutes / (totalMs / 60000)) * 100}%` }} />
          ))}
          {onsetPct != null && <span className="sleep-tl__mark" style={{ left: `${onsetPct}%` }} />}
          {wakePct != null && <span className="sleep-tl__mark" style={{ left: `${wakePct}%` }} />}
          {nowPct != null && <span className="sleep-tl__now" style={{ left: `${nowPct}%` }} title={t('sleepDetail.timeline.asOfNow')} />}
        </div>
        {hover && (
          <div className="sleep-tl__tip" ref={tipRef} style={{ left: tipLeft == null ? `${hover.pct}%` : `${tipLeft}px` }} aria-hidden="true">
            <span className="sleep-tl__tip-time">{fmtMs(hover.ms)}</span>
            <span className="sleep-tl__tip-status">{labelFor(hover.stateName, t)}</span>
            {tempAt(hover.ms) && <span className="sleep-tl__tip-temp"><Thermometer size={11} aria-hidden="true" />{tempAt(hover.ms)}</span>}
            {hover.hr != null && <span className="sleep-tl__tip-hr"><HeartPulse size={11} aria-hidden="true" />{hover.hr} bpm</span>}
            {hover.rr != null && <span className="sleep-tl__tip-rr"><Wind size={11} aria-hidden="true" />{hover.rr}/min</span>}
          </div>
        )}
        {hover && <span className="sleep-tl__cursor" style={{ left: `${hover.pct}%` }} aria-hidden="true" />}
      </div>
      <div className="sleep-tl__axis">
        {ticks.map((t, i) => (
          <span key={i} className="sleep-tl__tick" style={{ left: `${t.pct}%` }}>
            {t.label && <span className={`sleep-tl__tick-label sleep-tl__tick-label--${tickLabelAlign(t.pct)}`}>{t.label}</span>}
          </span>
        ))}
      </div>
      <div className="sleep-tl__ends">
        {/* Live: label the ends the bar really has (it starts at display_start, which can be earlier than the configured window,
            and ends now), not the window's configured ends. */}
        <span>{fmtTime(live ? (night.display_start || night.window_start) : night.window_start)}</span>
        <span>{live ? t('sleepDetail.timeline.now', { time: fmtTime(night.as_of) }) : fmtTime(night.window_end)}</span>
      </div>
    </div>
  );
}

// A companion track under the sleep bar: ONE line-and-area drawing, shared by the temperature track and the heart-rate and breathing
// tracks (so there is one implementation of the path, the padding and the labels). `points` are { ms, v } in the unit that is
// drawn, positioned by their real timestamp (not index) so the line stays aligned to the timeline above. Draws nothing under two
// points. `gapMs`: break the line (a new `M`) between two neighbours further apart than this; null never breaks, which is the
// temperature track's behaviour, so its path is exactly what it was before the extraction (pinned by a test on a fixed series).
// The y range is the data's min..max, widened to at least 1 so a flat night is not pinned to the edge. `labelsFromData` writes the
// two end labels from the data instead of from the widened range (a flat heart rate would otherwise read 82.5 on a whole-number
// scale); the temperature keeps the widened range it always labelled.
function LineTrack({ points, startMs, endMs, color, icon, label, caption, format, className = '', height = 46, gapMs = null, labelsFromData = false }) {
  if (points.length < 2) return null;
  const totalMs = Math.max(1, endMs - startMs);
  const vals = points.map((p) => p.v);
  const dataMin = Math.min(...vals);
  const dataMax = Math.max(...vals);
  let min = dataMin;
  let max = dataMax;
  if (max - min < 1) { min -= 0.5; max += 0.5; } // don't pin a near-flat night to the edges
  const span = max - min;
  const H = height;
  const coords = points.map((p) => {
    const x = Math.max(0, Math.min(100, ((p.ms - startMs) / totalMs) * 100));
    const y = H - 5 - ((p.v - min) / span) * (H - 10);
    return { x, y, ms: p.ms };
  });
  // Runs of points with no hole between them; each run is its own sub-path.
  const runs = [];
  for (const c of coords) {
    const run = runs[runs.length - 1];
    if (run && (gapMs == null || c.ms - run[run.length - 1].ms <= gapMs)) run.push(c);
    else runs.push([c]);
  }
  const at = (c) => `${c.x.toFixed(2)} ${c.y.toFixed(2)}`;
  // A run of one point (an island between two holes) is drawn as a dot: a lone `M` has no length, so nothing would show.
  const runPath = (run) => (run.length === 1 ? `M${at(run[0])} L${at(run[0])}` : run.map((c, i) => `${i === 0 ? 'M' : 'L'}${at(c)}`).join(' '));
  const d = runs.map(runPath).join(' ');
  const area = runs
    .filter((run) => run.length > 1)
    .map((run) => `${runPath(run)} L${run[run.length - 1].x.toFixed(2)} ${H} L${run[0].x.toFixed(2)} ${H} Z`)
    .join(' ');
  // A hole in the data is bridged by a DASHED straight line from the last reading before it to the first after it, so the
  // track reads as one continuous trace instead of scattered pieces (owner, 2026-11-19). The dashes are the statement that
  // nothing was measured there: the solid line above stays real readings only, and the vitals note says what dashes mean.
  // Never drawn before the first or after the last reading (nothing to join), and never filled like the area.
  const bridges = runs.slice(1).map((run, i) => `M${at(runs[i][runs[i].length - 1])} L${at(run[0])}`).join(' ');

  return (
    <div className={`sleep-climate${className ? ` ${className}` : ''}`}>
      <div className="sleep-climate__head">
        <span className="sleep-climate__label">{icon}{` ${label}`}</span>
        <span className="sleep-climate__caption">{caption}</span>
      </div>
      <div className="sleep-climate__chart">
        <svg width="100%" height={H} viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <path d={area} fill={color} opacity="0.12" />
          <path d={d} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke"
            strokeLinejoin="round" strokeLinecap="round" />
          {bridges && (
            // Third <path>, after the solid stroke, so the stroke stays the second path of the svg (the tests and the
            // area/stroke order rely on it). Dashes are in screen pixels because of the non-scaling stroke.
            <path className="sleep-climate__bridge" d={bridges} fill="none" stroke={color} strokeWidth="1.5" strokeDasharray="3 3"
              opacity="0.7" vectorEffect="non-scaling-stroke" strokeLinecap="butt" />
          )}
        </svg>
        <span className="sleep-climate__hi">{format(labelsFromData ? dataMax : max)}</span>
        <span className="sleep-climate__lo">{format(labelsFromData ? dataMin : min)}</span>
      </div>
    </div>
  );
}

// Room temperature across the same time axis, so you can read a wake against how warm the room was. Temperature is stored in
// Celsius; converted to the user's unit here. Draws nothing when the child's cameras have no sensor (or too few readings).
function ClimateTrack({ night, startMs, endMs, tempUnit }) {
  const t = useT();
  const display = useDisplay();
  const climate = night.climate;
  const series = (climate?.series || []).filter((p) => p.temperature != null);
  if (series.length < 2) return null;
  const toF = tempUnit === 'F';
  const conv = (c) => (toF ? (c * 9) / 5 + 32 : c);
  const unit = `°${tempUnit || 'C'}`;
  const fmt1 = (c) => formatDecimal(conv(c), 1, display);
  // The caption is up to three parts joined with " · " (phase 3 decides how a list is joined); each part that holds a word is its own
  // phrase, with the formatted figure and unit as the placeholder.
  const caption = [t('sleepDetail.climate.avg', { value: `${fmt1(climate.temp_avg)}${unit}` })];
  if (climate.temp_min != null && climate.temp_max != null) caption.push(`${fmt1(climate.temp_min)}–${fmt1(climate.temp_max)}${unit}`);
  if (climate.humidity_avg != null) caption.push(t('sleepDetail.climate.humidity', { percent: climate.humidity_avg }));

  return (
    <LineTrack
      points={series.map((p) => ({ ms: utcMs(p.t), v: conv(p.temperature) }))}
      startMs={startMs} endMs={endMs} color="var(--sleep-temp)"
      icon={<Thermometer size={13} aria-hidden="true" />} label={t('sleepDetail.climate.label')} caption={caption.join(' · ')}
      format={(v) => `${formatDecimal(v, 1, display)}${unit}`}
    />
  );
}

// The radar sensor's heart rate and breathing across the same axis, as two thin tracks under the temperature one (`night.vitals`,
// from the server; the 5-minute series only comes with the detail read). Each needs two points, else nothing is drawn. A hole in
// the data is a hole in the SOLID line (VITALS_GAP_MS); since 2026-11-19 a dashed bridge joins the two sides and a legend says it is
// an estimate, so the solid line never claims a reading that was not taken. The caption is the server's summary, which is over
// the time asleep (onset to wake), while the tracks show the whole timeline: a settling child or a parent at the bed can be on the
// line but is not in the average. ⚠️ A SENSOR ESTIMATE, not a medical measurement: the sleep page says so under the tracks, and
// nothing here is coloured as a warning.
function VitalsTracks({ night, startMs, endMs }) {
  const t = useT();
  const vitals = night.vitals;
  const series = vitals?.series;
  if (!Array.isArray(series)) return null;
  const pointsOf = (key) => series.filter((p) => p[key] != null).map((p) => ({ ms: utcMs(p.t), v: p[key] }));
  const hr = pointsOf('hr');
  const rr = pointsOf('rr');
  const showHr = hr.length >= 2;
  const showRr = rr.length >= 2;
  // The same test LineTrack uses to start a new run, so the legend appears exactly when a dashed bridge is drawn. A track that
  // is not shown (under two points) has no bridge, so it must not trigger the legend either.
  const hasHole = (pts) => pts.length >= 2 && pts.some((p, i) => i > 0 && p.ms - pts[i - 1].ms > VITALS_GAP_MS);
  if (!showHr && !showRr) return null;
  // "avg 82 bpm · 71–103" from the summary when the server sent one for that role. With NO summary (valid readings in the
  // display span but none between onset and wake, so the track draws and its caption used to be blank) the range of the
  // drawn points, "71–103 bpm", without "avg": there is no average over the time asleep to quote.
  const captionOf = (s, unit, points) => {
    // The unit stays as it was (phase 3), inside the figure; "avg" is the word.
    if (s) return t('sleepDetail.vitals.captionAvg', { avg: `${s.avg}${unit}`, min: `${s.min}`, max: `${s.max}` });
    const vs = points.map((p) => Math.round(p.v));
    return `${Math.min(...vs)}–${Math.max(...vs)}${unit}`;
  };
  return (
    <>
      {showHr && (
        <LineTrack points={hr} startMs={startMs} endMs={endMs} color="var(--sleep-hr)" height={36} gapMs={VITALS_GAP_MS} labelsFromData
          className="sleep-climate--hr" icon={<HeartPulse size={13} aria-hidden="true" />} label={t('sleepDetail.vitals.heartRate')}
          caption={captionOf(vitals.hr, ' bpm', hr)} format={(v) => String(Math.round(v))} />
      )}
      {showRr && (
        <LineTrack points={rr} startMs={startMs} endMs={endMs} color="var(--sleep-rr)" height={36} gapMs={VITALS_GAP_MS} labelsFromData
          className={`sleep-climate--rr${showHr ? ' sleep-climate--next' : ''}`} icon={<Wind size={13} aria-hidden="true" />} label={t('sleepDetail.vitals.breathing')}
          caption={captionOf(vitals.rr, '/min', rr)} format={(v) => String(Math.round(v))} />
      )}
      <div className="sleep-vitals__note">
        {t('sleepDetail.vitals.note')}
        {/* Only when a used minute came from a camera running invented bench data (the server adds the flag then and only then). */}
        {vitals.simulated === true && <> <SimulatedBadge /></>}
      </div>
      {/* Only when a dashed bridge is actually drawn on one of the tracks. */}
      {(hasHole(hr) || hasHole(rr)) && (
        <div className="sleep-vitals__legend">
          <svg width="22" height="6" viewBox="0 0 22 6" aria-hidden="true"><path d="M0 3 L22 3" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 3" fill="none" /></svg>
          <span>{t('sleepDetail.vitals.estimated')}</span>
        </div>
      )}
    </>
  );
}

// Phase 5: temperature ↔ sleep correlation across this child's recent nights. Fetched once per child
// (not per night). Only renders something meaningful once there are enough tracked nights; otherwise it
// nudges to keep tracking (or stays hidden when tracking is off / there's no sensor data at all).
function SleepInsights({ childId, tempUnit, childName }) {
  const t = useT();
  const display = useDisplay();
  const [ins, setIns] = useState(undefined); // undefined = loading

  useEffect(() => {
    let alive = true;
    api.get(`/children/${childId}/sleep/insights`)
      .then((r) => { if (alive) setIns(r || null); })
      .catch(() => { if (alive) setIns(null); });
    return () => { alive = false; };
  }, [childId]);

  if (ins === undefined || !ins || ins.status === 'off') return null;

  const toF = tempUnit === 'F';
  const unit = `°${tempUnit || 'C'}`;
  const tempLabel = (c) => (c == null ? '' : `${formatDecimal(toF ? (c * 9) / 5 + 32 : c, 1, display)}${unit}`);
  // The child's name is data; "this child" is the stand-in when it is not known, and a phrase of its own (it sits inside sentences
  // that take {name} whole, so a language can word it as it needs).
  const name = childName || t('sleepDetail.insights.thisChild');
  // The title is the same on every state of the card; a Sparkles icon, a space, the words.
  const title = <div className="sleep-insight__title"><Sparkles size={15} aria-hidden="true" />{afterIcon(t('sleepDetail.insights.title'))}</div>;

  if (ins.status === 'insufficient') {
    // Don't show the card at all until there's at least one tracked night — nothing useful to say yet.
    if (!ins.nights_analyzed) return null;
    return (
      <div className="card sleep-insight">
        {title}
        <div className="sleep-insight__body">
          {/* `?? ''` (here and below): the translator leaves a literal {placeholder} for a missing value, where the JSX printed nothing. */}
          {t('sleepDetail.insights.collecting', { count: ins.min_nights ?? '', name, done: ins.nights_analyzed ?? '' })}
        </div>
      </div>
    );
  }

  const warm = ins.warmer;
  const cool = ins.cooler;

  // #365: the server withholds the verdict until BOTH the cooler and the warmer group have enough nights.
  // Show the counts and no comparison columns: two averages from one or two nights each would read as a
  // finding, which is the thing being held back. The target comes from the server (min_group_nights), so
  // the number is never written in two places.
  if (ins.verdict === 'not_enough_nights') {
    const need = ins.min_group_nights;
    return (
      <div className="card sleep-insight">
        {title}
        <div className="sleep-insight__body">
          {t('sleepDetail.insights.notEnough', { name, need: need ?? '', cooler: cool?.nights ?? 0, warmer: warm?.nights ?? 0 })}
        </div>
      </div>
    );
  }

  // Owner decision 2026-11-17 (#365, Codex plan review): a single-night-sensitive hint is not
  // a headline. The server supplies its direction; showing averages here would imply a firm result.
  if (ins.verdict === 'unstable') {
    return (
      <div className="card sleep-insight">
        {title}
        <div className="sleep-insight__body">
          {ins.direction === 'fewer' ? t('sleepDetail.insights.unstableFewer', { name }) : t('sleepDetail.insights.unstableMore', { name })}
        </div>
        <div className="sleep-insight__foot">{t('sleepDetail.insights.foot', { count: ins.nights_analyzed ?? '', cooler: cool?.nights ?? 0, warmer: warm?.nights ?? 0 })}</div>
      </div>
    );
  }

  let headline;
  if (ins.verdict === 'warm_more_wakes') headline = t('sleepDetail.insights.warmMore', { name });
  else if (ins.verdict === 'warm_fewer_wakes') headline = t('sleepDetail.insights.warmFewer', { name });
  else if (ins.verdict === 'flat') headline = t('sleepDetail.insights.flat');
  else headline = t('sleepDetail.insights.noLink', { name, count: ins.nights_analyzed ?? '' });

  // One column of the comparison. Its words are the heading, "{avg} wake-ups avg" and "{duration} asleep · {count} night(s)".
  // `?? ''` on the average keeps what the JSX did for a missing one (nothing before " wake-ups avg").
  const column = (group, heading, warmClass) => (
    <div className="sleep-insight__col">
      <div className={`sleep-insight__col-h${warmClass}`}><Thermometer size={13} aria-hidden="true" />{afterIcon(heading)}</div>
      <div className="sleep-insight__temp">{tempLabel(group.avg_temp)}</div>
      <div className="sleep-insight__metric">{t('sleepDetail.insights.avgWakes', { avg: group.avg_wakes == null ? '' : formatNumberText(group.avg_wakes, display) })}</div>
      <div className="sleep-insight__sub">{t('sleepDetail.insights.asleepNights', { duration: fmtDur(group.avg_asleep_minutes, t), count: group.nights ?? '' })}</div>
    </div>
  );

  return (
    <div className="card sleep-insight">
      {title}
      <div className="sleep-insight__headline">{headline}</div>
      {warm && cool && ins.verdict !== 'flat' && (
        <div className="sleep-insight__cmp">
          {column(cool, t('sleepDetail.insights.coolerNights'), '')}
          {column(warm, t('sleepDetail.insights.warmerNights'), ' sleep-insight__col-h--warm')}
        </div>
      )}
      {/* ⚠️ The two sentences sit side by side with NOTHING between them, exactly as the JSX has always drawn them (its line break
          after the humidity expression swallowed the space), so an English install reads "...4 warmer).A pattern, not a cause". A
          missing space is a defect to fix on its own, not as a side effect of moving the words (reported in the PR of phase 2d-1). */}
      <div className="sleep-insight__foot">
        {ins.overall?.avg_humidity != null
          ? t('sleepDetail.insights.footHumidity', { count: ins.nights_analyzed ?? '', cooler: cool?.nights ?? 0, warmer: warm?.nights ?? 0, percent: ins.overall.avg_humidity })
          : t('sleepDetail.insights.foot', { count: ins.nights_analyzed ?? '', cooler: cool?.nights ?? 0, warmer: warm?.nights ?? 0 })}
        {t('sleepDetail.insights.pattern')}
      </div>
    </div>
  );
}

// --- small helpers ---
export const utcMs = (s) => new Date(String(s).replace(' ', 'T') + 'Z').getTime();

// The automatic clip recorded at the start of a wake. Deliberately reads as a recording, not an alert:
// nothing was sent to anyone's phone, it was captured so there is something to look at in the morning.
function WakeClipRow({ clip, fmtTime, onPlay }) {
  const t = useT();
  return (
    <li className="sleep-wakes__alert">
      <button
        type="button"
        className="sleep-wakes__thumbwrap"
        onClick={() => onPlay(clip)}
        aria-label={t('sleepDetail.wakeClip.play')}
      >
        <img className="sleep-wakes__thumb" src={api.url(`/recordings/${clip.id}/thumb`)} alt="" loading="lazy" />
        <Play size={14} className="sleep-wakes__play" aria-hidden="true" />
      </button>
      <div className="sleep-wakes__alert-main">
        <div className="sleep-wakes__alert-title">
          <Video size={13} className="sleep-wakes__alert-ico" aria-hidden="true" />
          {t('sleepDetail.wakeClip.title')}
          {!!clip.protected && <ProtectedBadge />}
        </div>
        <div className="sleep-wakes__alert-sub">
          {/* The length is worded by timeWords (phase 3b: "42s", "42 s" in French) and goes in whole; a clip with none has a phrase without it. */}
          {clip.duration_s
            ? t('sleepDetail.wakeClip.subLength', { time: fmtTime(clip.started_at), length: secondsText(t, clip.duration_s) })
            : t('sleepDetail.wakeClip.sub', { time: fmtTime(clip.started_at) })}
        </div>
      </div>
    </li>
  );
}

// #907. The saved bed-transition frames that belong on one Room activity row: those whose time falls within
// [start_at - 60 s, end_at + 60 s], both ends INCLUSIVE, ascending. Returns ALL matches (a row spanning two
// frames gets two) and [] for a row with none.
//
// By TIME, not by transition id, because a row is a block of movement and the night's transitions carry no link
// to it: the frame that matters most is often one the analysis did NOT adopt (a weak burst taken as the wake,
// the true exit later), so no id on the adopted pair could point at it. The minute of slack is because a row is
// drawn to whole minutes (end_at is the minute AFTER the last active one) while a frame keeps its real second.
// `end_at` falls back to `start_at` for a row without one. The server lists only frames within this same slack
// of the drawn range (FRAME_ROW_SLACK_MS in backend/src/lib/bedTransitions.js): change both together.
// A known limit, stated in the docs: a row near a frame always shows it, even when the frame belongs to a
// different cause.
export const FRAME_MATCH_SLACK_MS = 60000;
export function framesForVisit(frames, visit) {
  if (!Array.isArray(frames) || !visit) return [];
  const s = utcMs(visit.start_at) - FRAME_MATCH_SLACK_MS;
  const e = utcMs(visit.end_at || visit.start_at) + FRAME_MATCH_SLACK_MS;
  return frames
    .filter((f) => {
      const t = utcMs(f.at);
      return t >= s && t <= e;
    })
    .sort((a, b) => utcMs(a.at) - utcMs(b.at));
}

// The automatic clip belonging to a wake, if one was captured. Matched on time like the alerts are:
// the clip is anchored on the wake's first active minute, so it lands at the very start of the span.
export function clipForWake(clips, startAt, endAt) {
  const s = utcMs(startAt) - ALERT_MARGIN_MS;
  const e = utcMs(endAt) + ALERT_MARGIN_MS;
  return clips.find((c) => {
    const t = utcMs(c.started_at);
    return t >= s && t <= e;
  }) || null;
}

// Detection alerts that fired within a wake's window, allowing a few minutes either side (a wake run is
// trimmed to its active minutes, and an alert can fire just before/after). Keeps ascending order.
const ALERT_MARGIN_MS = 3 * 60000;
export function alertsInRange(alerts, startAt, endAt) {
  const s = utcMs(startAt) - ALERT_MARGIN_MS;
  const e = utcMs(endAt) + ALERT_MARGIN_MS;
  return alerts.filter((a) => {
    const t = utcMs(a.created_at);
    return t >= s && t <= e;
  });
}
// `t` is optional and defaults to English, so a caller that has no translator (the tests that call this bare) gets what it always did.
// A type this page has no word for (the server's own) is shown as it came.
export const alertLabel = (type, t = english) => (type === 'sound' ? t('sleepDetail.alert.sound') : type === 'motion' ? t('sleepDetail.alert.motion') : type || t('sleepDetail.alert.generic'));
function AlertTypeIcon({ type }) {
  const Icon = type === 'sound' ? AudioLines : Zap;
  return <Icon size={13} className="sleep-wakes__alert-ico" aria-hidden="true" />;
}

export const pctOf = (s, startMs, totalMs) => (s ? ((utcMs(s) - startMs) / totalMs) * 100 : null);
// The timeline bubble's word for a sleep state (lower case: it sits under the time). `t` optional, English without it, as above.
export const labelFor = (state, t = english) => (state === 'asleep' ? t('sleepDetail.state.asleep') : state === 'stir' ? t('sleepDetail.state.stirring') : state === 'wake' ? t('sleepDetail.state.awake') : state === 'gap' ? t('sleepDetail.state.noData') : t('sleepDetail.state.beforeAfterSleep'));
// English keeps its 12-hour "9p" / "12a" (the AM/PM marks cut to a letter). Another language prints the hour in its own form: the
// "a"/"p" shortening is English wording, and `hour12: true` would force a 12-hour clock on a browser that uses 24.
export function shortHour(ms, tz, display = ENGLISH_DISPLAY) {
  if (typeof display.locale === 'string') return dateFormatter(display, { timeZone: tz, hour: 'numeric' }).format(new Date(ms));
  const s = new Intl.DateTimeFormat([], { timeZone: tz, hour: 'numeric', hour12: true }).format(new Date(ms));
  return s.replace(/\s?AM/i, 'a').replace(/\s?PM/i, 'p');
}
export function fmtDurBig(min, t) {
  if (min == null) return '—';
  return durationText(t, min);
}
export function fmtDurAbbr(min, t) { return min ? fmtDurBig(min, t) : '—'; }
