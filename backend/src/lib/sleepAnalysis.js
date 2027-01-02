import db from '../db.js';
import { logger } from './logger.js';
import { notifySleepReports, notifySleepReportUpdates, sleepAlertChannelsConfigured, sleepReportPrefs } from './sleepReportAlert.js';
import { getBedTransitions, TRANSITION } from './bedTransitions.js';
import { listChildWakeClips } from './recordings.js';
import { primaryCameraRowFor } from './primaryCamera.js';
import { isSpikeOnlyMinute, discountedMinutes } from './micGuard.js';
import { sensorMinutesFor, sensorContradictsExit, sensorWindowReadable } from './sleepSensor.js';

// A computed night is "fresh" (worth notifying about) only if its window closed within this long — so a
// mid-day container restart that re-computes an already-seen night does NOT re-send the report push.
const REPORT_FRESH_MS = 2 * 60 * 60 * 1000;

// Stage-2 sleep tracking: infer a child's overnight sleep from the per-minute activity_samples the
// motion/sound detectors produce (see activityTracker.js). Nothing here is a medical/vitals claim —
// it's a sleep-PATTERN estimate from movement + noise, labelled as such in the UI.
//
// Approach: over a configurable night window (local time, wraps midnight), build a per-minute
// active/quiet timeline for the child (union of the child's cameras), then:
//   - onset  = start of the first sustained QUIET run (>= ONSET_QUIET_MIN) after the window opens
//   - wake events = sustained ACTIVE runs (>= WAKE_ACTIVE_MIN) after onset — brief stirs don't count
//   - final wake = the morning active run that runs to the window end (else "still asleep at window end")
// All thresholds are deliberately conservative constants up here so we can tune against real nights
// without schema/UI churn (they can graduate to settings later).

// The version of the scoring rules, recorded in every stored night's `scoring_context` (#361) so a night
// can later be told apart as "scored by rules N" after rules N+1 ship.
//
// ⚠️ BUMP RULE: bump this by hand, in the SAME commit, whenever a threshold or rule in this file changes
// what computeNight returns for the same inputs (the samples, the transitions, the camera, the timezone and
// the window). Do NOT bump it for a refactor, a comment, or a change that leaves every output identical.
// The golden test in scoring-context.test.js is one tripwire (it fails when the output for its one fixture
// night moves), not a proof that an untouched golden means nothing moved. It is a label,
// not the app version: a release changes the version without touching scoring, and one release can change
// scoring twice.
//
// Why by hand and not a hash of these constants (decided for #361 PR 1; design question 2 in
// planning/361-scoring-context.md, the owner may overrule): a hash flags harmless edits and still misses a
// rule change that is code rather than a constant. The stored value is a plain string, so moving to a
// derived tag later costs only a new value.
// ⚠️ KNOWN LIMIT: nothing enforces the bump. A scoring change that forgets it stores the old label on nights
// the new rules produced. The only reader is a context replay's `scoring.algo_differs` (#361 step 2, see
// computeNight). Its one caller is the admin Recompute's "use the settings this night was saved with" (#361 PR 3),
// which re-scores with today's rules whatever the label says and writes TODAY's label (scoringContextFor), so a
// forgotten bump costs the history its accuracy and that flag its truth, never a number.
//
// '2' (#700): the lead test in the departure scan (see LEAD_FACTOR). From '2' on, the "same inputs" above also
// include the child's EARLIER stored nights: a night's answer can change when an earlier stored night is
// back-filled, recomputed or deleted, while its own samples, transitions and saved context stay identical.
// '3' (#904): the faulty-microphone guard (lib/micGuard.js). A night whose microphone spiked in most minutes of an
// 8-hour stretch now reads that sound as quiet, so its awake minutes, wake-ups, onset and wake can all move; every
// other night's output is unchanged apart from the added `sound_discounted_minutes` key.
// '4' (#618, a sibling of its §2): when the #509 veto discards a later exit and the quiet stretch it found is the gap
// of an exit the settling-tail guard had set aside, that exit is handed back instead of the movement-only wake. Only
// a night where the veto fires can change; its wake, metrics, marker and child-out interval move together.
// '5' (#914): the settling-tail guard's still-sleeper witness stops counting at the next later departure (see
// SETTLING_WITNESS_MIN_QUIET). Only a night with a skipped settling tail AND a later departure inside the witness
// window can change: an exit the old count set aside on an empty bed's noise is taken, and the wake, metrics, marker,
// `wake_unconfirmed` and child-out interval move with it.
// '6' (#917): the ESPHome sensor SHADOW (lib/sleepSensor.js; computeNight). Every result gains `wake_at_sensor` and
// `sensor_rejects`, null unless a completed night has the child's heart-rate or breathing-rate readings at its exits, and then the wake
// a second pass with the sensor rule would have reported. Every OTHER key, the reported wake included, is unchanged on
// every night (the A/B on both databases), except `scoring.current_algo` in a stored-context replay, which is this
// label. Bumped although no reported number moves, because this rule says "what
// computeNight returns" and the returned object changed (the goldens record #700's and #904's added keys beside their
// bumps too), and from '6' on the readings of the child's ESPHome sensors are among the "same inputs" above: they can
// change these two keys and nothing else. The cost of the bump, the same as every earlier one: a night saved under '5'
// now reads `algo_differs: true` on a stored-context replay, so the sleep detail page's settings line (shown only for
// a finished night whose saved settings differ from today's) adds "first worked out under earlier detection rules".
// '7' (#1159): brief sound-only runs need nearby movement or a cry-labelled alert, while sustained
// sound still counts as awake after onset. The 30-night comparison kept a confirmed morning wake
// that would otherwise have moved 79 minutes later. Other homes may differ because clips are optional.
// '8': a put-down-anchored onset can bridge short in-bed stirs, moving the onset and the score
// computed from it. Old stored rows are not rewritten; their saved context keeps its old label.
// '9': faint in-bed movement with a low mean level no longer witnesses adjacent sound during
// put-down-anchored onset. This can move onset and derived sleep figures. Baseline sameContext
// deliberately ignores this label, so comparison baselines can mix detection rules for 28 days.
// '10': the settling-tail witness no longer counts the minute after the into_bed of a settling pair as proof
// the child stayed. A real exit previously set aside can become the wake, moving stored and reported
// sleep figures; old stored rows are not rewritten and comparison baselines can mix rules for 28 days.
// '11' (#1341): a minute in which the whole picture changed is no longer evidence that the bed was occupied, and a
// night in progress is not reported asleep until the bed has moved. Closed nights can change through the first rule.
// '12' (#1343): a long burst of bed movement with a put-down, after a near-silent hour in the evening, means nothing
// before it was sleep. It moves the start, and the figures computed from it, on nights where a room visit was taken
// for the put-down.
// '13' (#670): an exit logged after the window closed, an hour or more after the bed's last burst of movement, is not
// the child leaving; the wake moves back to where that burst ended. Moves the wake and the figures computed from it.
// '14': faults found by reading the code, shipped together, so one label covers them:
//   #1359: a bed made before the window opened no longer keeps an empty night from reading `empty`.
//   #1356: an exit before the put-down that delayed the start is not a morning wake.
//   #1358: a bed that moved in more than 3 minutes since its last burst was not lying quiet, so #670 leaves the wake.
//   #1360: a window time the clocks skip in spring moves forward west of UTC too, so that night's window can change.
//   #1364: a run of activity that begins after the wake is drawn "awake", not "wake". The bar only, no figure.
export const SCORING_ALGO = '14';

const MOTION_ACTIVE = 0.01; // in-bed per-frame changed-fraction above this = real movement (sleeping room ~0)
// Outside-bed changed-fraction above this = real activity outside the bed (someone in the room, or the
// child out of it). Deliberately HIGHER than MOTION_ACTIVE, and not for symmetry's sake: the outside
// area is most of the frame, so it collects far more incidental change (IR gain shifts, a shadow,
// compression noise) than the small bed rectangle does, and every false 'movement outside the bed' block
// on the timeline has come from a reading barely over the old 0.01.
//
// Measured over the nights of 2026-08-27 (owner-confirmed nobody entered either room after bedtime):
// the five spurious outside blocks read 0.010, 0.013, 0.013, 0.014, 0.018 and 0.023, while the one
// genuine event of the night - Child A climbing out at 05:53 - read 0.104 and 0.074, and a parent in the
// room reads 0.1-1.0. 0.03 clears the highest false reading on record with room to spare and sits well
// below the quietest genuine one.
//
// NB: this is the per-MINUTE display/analysis threshold, deliberately independent of the per-FRAME
// threshold the detector uses to open a bed-transition candidate (motionDetector.js: the fixed
// BED_TRANSITION_ACTIVE_FRACTION in bedTransitionRules.js since #368, no longer detect_sensitivity, which
// now only sets the motion alert). They answer different questions and are not kept in step.
const MOTION_OUT_ACTIVE = 0.03;
const SOUND_ACTIVE = 6; // dB over ambient above this = a clear noise/cry
const ONSET_QUIET_MIN = 15; // sustained quiet window to call it "asleep"; anchored search may bridge brief stirs
// 2026-11-06 (stored 22:06, owner about 19:35) and 2026-11-20 (stored 22:04,
// owner 20:00) set these limits. A 1/2-minute bridge without the outside-bed check
// made a reviewed night 3-10 minutes early; an uncapped bridge accepted 7 of 15
// active minutes. Tuned on one camera in one house; not measured elsewhere. A child
// lying awake and still with occasional bed movement in an otherwise quiet room can
// read as asleep. On the two databases' changed nights, onset moved 2-142 minutes
// earlier; the two reviewed nights moved 124 and 151 minutes closer to the owner's
// time. Another prod night changed from a broken 06:16 onset to 20:49. A bed zone
// moving about every 5 minutes all night (fan, mobile, curtain or pet) can change
// no_sleep to onset 2 minutes after put-down and 673 asleep minutes in a probe.
// With the onset-only sound witness below, a noisy room whose only movement is faint
// blips can still bridge. A child lying awake and murmuring with small movements, a fan,
// a mobile or a pet in the bed zone can read as asleep earlier. The put-down is the
// only bound; the morning review corrects it.
const ONSET_BRIDGE_MAX_STIR_MIN = 2;
const ONSET_BRIDGE_MAX_PER_WINDOW = 3;
// #1186 follow-up: caps set by one night (2026-11-21) and 9,960 + 9,633 minutes
// with in-bed peak > 0.01 on two cameras in one house. 41% had mean <= 0.003; there is
// no natural gap (mean p10/25/50/75/90: 0.0003 / 0.0012 / 0.0045 / 0.013 / 0.035).
// Levels are fractions of the painted zone: a larger zone or more distant camera changes
// what counts as a low mean level despite a peak. Not measured elsewhere. The two-DB A/B
// with the wake-overlap veto moved 3/196 staging and 3/194 prod nights, none later,
// no status changes or new wakes, and every unmoved night was identical. The staging
// moves were 2026-11-12 20:19 to 19:56, 11-20 20:09 to 20:01, and 11-21 21:13 to 20:34.
// A level grid found 0.0005 first fixed the evidence night; 0.002 first also improved
// the reviewed 2026-11-20 night from +9 to +1 minute. 0.003 changed nothing further;
// 0.001 missed that improvement. Peak 0.1 and 0.2 matched; 0.05 lost it.
export const ONSET_BLIP_MAX_PEAK = 0.1;
export const ONSET_BLIP_MAX_LEVEL = 0.002;
const WAKE_ACTIVE_MIN = 5; // active minutes (within a run) to count as an awakening (vs a brief stir)
const WAKE_GAP_MIN = 3; // bridge quiet gaps up to this long inside one awakening (intermittent noise/movement)
// Exported so the LIVE wake watcher (lib/wakeWatcher.js) decides "active minute", "asleep" and
// "this run is a wake, not a stir" with the EXACT same numbers this nightly job uses. If the two ever
// drift, a clip appears for a wake the timeline doesn't show, or a shown wake has no clip — which is
// the confusion the feature exists to remove. One definition, imported, never copied.
export const SLEEP_THRESHOLDS = Object.freeze({
  MOTION_ACTIVE,
  SOUND_ACTIVE,
  ONSET_QUIET_MIN,
  WAKE_ACTIVE_MIN,
  WAKE_GAP_MIN,
});

// Exported (with EMPTY_MIN_COVERAGE_FRAC) only so the Recompute refusal in routes/children.js can quote the
// real lines to a person instead of a copy of them that could drift (issue #508 code review).
export const MIN_COVERAGE_FRAC = 0.5; // need WATCHED minutes (see motionSeen) for at least this fraction of the window, else no_data
// `empty` ("no one was in the bed") needs MORE of the window watched than `no_data` does, and the gap
// between the two matters because `empty` is not a harmless label: it sends the "no one was in the bed"
// report and, once the stored verdict is final, DELETES THE NIGHT'S RAW TIMELAPSE FRAMES (timelapse.js
// discardFinalEmptyNightFrames, #419), irreversibly. At MIN_COVERAGE_FRAC alone, a night exactly half watched (quiet)
// and half unwatched passed the no_data gate and could read `empty` from the quiet half — "we saw nobody"
// said about a night we could not see half of (found by plan review of issue #508, Codex; reachable before
// #508 too, from a plain row gap). Below this fraction the night is `no_data`, never `empty`; an `ok` night
// is unaffected (a night with real movement in it was not empty, however much of it we missed). A fraction
// of the window minutes ELAPSED so far (the whole window once it closes), never counting the lookbehind:
// the same basis as MIN_COVERAGE_FRAC (see the guard itself for why an open night keeps that basis).
//
// ⚠️ 0.9 IS AN UNMEASURED HYPOTHESIS, not a calibrated threshold. It was chosen so that the ~64 s daily
// camera reboot and scattered dropped minutes can never block a genuinely empty, otherwise-watched night,
// while anything missing more than about an hour of a 12-hour window cannot. No stored `empty` night had
// been checked against it when it was written; the pre-merge A/B for #508 checks every stored `empty`
// night's coverage against it on prod and staging. Default 0.9; any value in (MIN_COVERAGE_FRAC, 1] is
// coherent (at MIN_COVERAGE_FRAC this guard does nothing, above 1 nothing could ever be `empty`). A
// constant, not a setting — documented in README "Sleep tracking" and KNOWN-ISSUES alongside #508.
export const EMPTY_MIN_COVERAGE_FRAC = 0.9;
// EMPTY BED, part three: NOT ON A NIGHT THAT IS STILL EARLY (owner, 2026-12-02). The empty-bed test (no in-bed peak at
// EMPTY_BED_MAX_PEAK, no wake, no awake minute) was measured on whole nights: "even the quietest occupied night on record
// stirred". Asked an hour into an open night it can pass for the WRONG reason. Staging, 2026-12-02 20:37: a child in bed since
// 19:18 had every minute from his onset (19:34) read as ACTIVE although his in-bed peak was at most 0.0017, so the night's end
// was a wake run that began AT the onset: the asleep span [onset, sleepEnd) was empty, `awake` and `wakeCount` were 0 over
// nothing, and the three tests passed vacuously. The live "Tonight" card said "No one in the bed". (Why those minutes read as
// active was not established: the activity-only analysis cannot tell a child lying awake from a noisy room.) An open night is
// therefore not called `empty` until this fraction of its FULL window has elapsed (0.5: about 01:15 on a 19:30-07:00 window),
// and shows as the `ok` it would otherwise be (here: awake since 19:34). The night is decided in full when its window closes;
// a closed window is untouched by this. A closed night of the same shape, awake in the bed from onset to the window end, would
// still read `empty`: not changed here, and none of the 120 recent stored nights replayed below was one.
// ⚠️ 0.5 IS A JUDGMENT, not a measurement of how long children stay still: it is the owner's choice, then checked against the
// stored nights (2026-12-02 snapshots, the 60 most recent `ok` nights each on prod and on staging, two children, one house):
// the first minute after onset with an in-bed peak at EMPTY_BED_MAX_PEAK came a MEDIAN 103-105 minutes after the window opened,
// the 90th percentile at 166-177 and the LATEST at 190 (prod) and 257 (staging), i.e. at most about a third of a 720-minute
// window; every one of those 120 nights stirred. So half the window is conservative for this house, and the same evenings
// replayed with the clock frozen showed the old rule calling 1 of 60 nights on each database `empty` at the first hour (the night
// went on to be `ok`) and the new rule none. Another house may have a child who stays still for longer: nothing here knows.
// A constant, not a setting. The cost, stated: a REALLY empty bed (the child is away) reads as asleep on the live card for
// the first half of the window, then `empty`. That is the reversible direction: little acts on an open night's `empty`
// (the nightly job, the "no one was in the bed" report and the frame sweep only see closed windows; the one live reader is the
// wake watcher, which uses an open night's ONSET to start watching for wakes, and now gets it for such a child in the first
// half of the window as it already did on every night not read as `empty`; code review of #1262), while a wrong `empty` tells a
// parent the camera lost their child. Any value in (0, 1] is coherent; 0 would restore the old behaviour.
export const EMPTY_IN_PROGRESS_MIN_FRAC = 0.5;
// WAS THIS MINUTE WATCHED? (issue #508) — true only when the motion detector actually analysed at least
// one real frame in it. The ONE definition every `activity_samples` reader in this file uses (the main
// timeline, the departure scan's extRows, the metrics extension's extraRows), so the three can never
// disagree about the same minute — the same reason isActiveRow is shared.
//
// Why it exists: a row existing used to mean "observed". But the SOUND detector keeps writing rows when
// the VIDEO has died (issue #369: the motion sampler delivered nothing while audio kept flowing), and every
// such row read as a watched, quiet minute. Measured on staging (A/B on a copy of its database, 2026-09-30):
// two stalls, 522 dead-video minutes ending 2026-09-17 10:00 and 284 ending 2026-09-27 10:00, read as covered
// and quiet. Only the part inside the 19:00-07:00 window changes a night: 342 minutes of the first (night
// 2026-09-16: coverage 720 -> 378, `unknown_minutes` 0 -> 342) and 104 of the second (night 2026-09-26:
// coverage 720 -> 616; `unknown_minutes` stays 0 because that stall lies after the analysed sleep span). #442 already made a minute with NO row unknown; a row with no frames
// is the same absence, and now reads the same way (the whole minute becomes `null`, reusing #442's gap
// handling end to end: onset, wake runs, metrics, the timeline's `gap`).
//
// Why ZERO and not a frame-rate threshold: `motion_frames` counts OBSERVED frames (activityTracker's
// writeMinute; #493 subtracts proven ffmpeg clones), so 0 means "no video evidence at all" on every
// camera whatever its frame rate — nothing here assumes 5 fps or 300 frames a minute, so it is per-install
// safe by construction. Both dead-video shapes the writer can produce store 0: a sound-only minute
// (motion_peak NULL) and a clone-only minute (#493: motion_peak 0). A LOW but non-zero count is still
// watched — a daily camera reboot leaves short low-frame runs (measured on staging over 30 days: 36 runs,
// 22 on one camera and 14 on the other, every one a SINGLE minute, 30 of them starting at the 10:00
// reboot, so almost none fall inside a night's window; issue #508 said 21, that did not hold; the count
// on any other install is unknown), and there is no evidence yet that a sparse minute misleads (a peak is a MAXIMUM, so a few real
// frames still see real movement). A sparse-minute rule needs its own data first.
//
// A cost of deciding per WHOLE minute, named (traced in fix round 1): `motion_frames` is the IN-BED
// channel's observed count, and #493 corrects the two channels separately, so a minute whose every frame
// the observation clock called a repeat, yet whose picture changed OUTSIDE the bed, stores frames 0 with a
// real `motion_out_peak` (activityTracker.test.js "#493: ...and the mirror"). This rule discards that
// out-of-bed movement with the rest of the minute. A true repeat cannot change the picture, so it needs
// the clock and the pixels to disagree for a whole minute; how often that happens is unmeasured. Left as
// an owner decision, not changed silently (pinned by the #508 test T9b).
//
// Why sound is NOT used in an unwatched minute, even a loud one: a bedroom mic hears the whole house (see
// ONSET_SOUND_MOTION_WITHIN_MIN), and keeping a loud unwatched minute as `active` breaks two things the
// plan review traced — the onset view turns it into CONFIRMED QUIET (unwitnessed sound is discounted), and
// the metrics count a non-wake active minute as ASLEEP. The cost, named: a child crying through a video
// stall is not shown as awake from the noise alone. Sound alerts are a separate path and still fire.
//
// Known limit: a FROZEN picture (an encoder wedge delivering many real, identical frames) has frames > 0
// and zero movement, so it still reads as a watched, still room. Neither zero nor any frame threshold
// can catch that. `motion_frames` is `NOT NULL DEFAULT 0` and has been written since the original sampler
// (#77), so no stored row lacks it.
const motionSeen = (r) => r.motion_frames > 0;
// How far PAST the window end to keep looking for the morning "out of bed" — a child can sleep past the
// window edge, so the terminal exit that marks "up for the day" may fall a couple hours later. The
// movement-only wake still stops at the window; the transition-derived departure uses this lookahead.
const WAKE_LOOKAHEAD_MS = 3 * 60 * 60 * 1000;
// The morning departure needs the bed to stay empty (no in-bed motion) at least this long after the last
// in-bed movement to call it "up for the day" (vs a momentary lull while still asleep in the bed).
const MORNING_ABSENCE_MIN = 20;
// A morning departure is a sustained empty-bed gap after which only a FEW isolated bed-active minutes
// remain — a parent reaching into the empty bed after the child is already up (getting them, tidying).
// A mid-sleep quiet gap, by contrast, is followed by lots more in-bed stirring. This cap is what keeps a
// parent handling the bed post-wake from dragging the wake time out to the last hand-in-the-bed, and
// keeps a long deep-sleep lull from reading as the morning exit.
//
// Set from the measured separation across every night on record, NOT guessed. Real morning exits leave
// 5-8 trailing active minutes (2026-08-25 Child B 8, 2026-08-24 Child A 5); the one bogus mid-night gap that
// an out_of_bed corroborates leaves 31 (2026-08-24 Child A 01:29). 20 sits midway between those two
// populations. It was 10, which sat right on top of the real exits: on 2026-08-25 Child B's true 05:09
// departure passed with a margin of ZERO on staging (10 trailing, limit 10) and 1 on prod — one extra
// minute of a parent touching the bed would have skipped it and reported the wake ~2h late. Raising to
// 20 changes no pick on any night on record; it only buys margin.
//
// NB: gap LENGTH is deliberately not used as a "this is the terminal one" test. It looks appealing but
// the data disproves it — in-bed motion is sparse enough that MID-SLEEP empty runs of 226 min
// (2026-08-23 Child B) and 312 min (2026-08-25 Child B, five hours before he actually got up) are normal.
const MAX_POST_EXIT_ACTIVE_MIN = 20;
// ★ AN EXIT FAR EARLIER THAN THIS CHILD EVER GETS UP IS NOT TRUSTED ON ITS OWN (issue #700). Every test in
// the departure scan asks what the BED did around a candidate exit; none asks WHEN it happened. A sleeping
// child and an empty bed read the same to the bed zone, so one false `out_of_bed` at 20:30 followed by a
// still child passes every clause (a 20-minute absence, a few active minutes after it, a corroborating
// transition) and ends a twelve-hour night an hour in. Measured on 84 recomputable nights of one house
// (prod and staging agree): 4 were ended 3 to 10.5 hours early this way, the window closing 630, 523, 271
// and 228 minutes after the false exit, and the household was pushed "asleep 58 min" for a 10.5-hour night.
// An instrumented replay confirmed the mechanism (empty stretches of 417, 165, 134 and 674 minutes after
// the exit, with 3, 16, 20 and 12 bed-active minutes left). None of those exits was ever reversed, so the
// reversal guard cannot see them, and its comment already rules out the exit's peak and a lower empty-bed
// threshold.
//
// THE RULE. An exit's LEAD is how long before the night's OWN window end it happened (window_end minus the
// exit truncated to its minute, the way a wake is stored). The child's EARLIER stored nights say how far
// ahead of their window end it usually gets up: each night's lead is measured from its DEPARTURE CANDIDATE,
// the exit the scan would have taken without this rule, which is `wake_unconfirmed_at` when the rule skipped
// one that night and its `wake_at` otherwise (HOW THE HISTORY LEARNS, below). Only `ok` nights count, and only
// those whose window ended at the SAME local clock time (THE WINDOW-END MATCH, below). An exit is SKIPPED when
// the child has at least HISTORY_MIN_NIGHTS such nights and its lead is more than
// LEAD_FACTOR x max(p75 of the newest HISTORY_MAX_NIGHTS leads, LEAD_FLOOR_MIN). A skipped exit is rejected
// like any other candidate: the scan carries on, a later corroborated exit can still win, and if none does
// the night keeps its movement-only wake, which can be "still asleep" (wake_at null). Nothing new is guessed.
// The earliest exit whose skip CHANGED the night is reported as `wake_unconfirmed` and stored as
// `sleep_nights.wake_unconfirmed_at` (which exits those are: see the scan, `noteFlag`).
//
// HOW THE HISTORY LEARNS (PR #888, fix rounds 1 and 2; found by the reviews and reproduced by attack tests).
// A history of stored WAKES alone locks the rule in: a night whose genuine exit is skipped stores no wake (a
// quiet room) or a late movement-only one (a bedroom microphone hearing the house wake up), so a new routine
// never reaches the history. Reproduced: a child now up at 05:15 every day, against a threshold of 80 minutes,
// had 21 of 21 nights skipped. Fix round 1 added a disarm (stop skipping once 4 of the previous 7 stored nights
// were flagged); round 2's reviews starved it: `empty` and `no_data` nights in that count kept a child who is
// home three nights a week, or a camera down every other night, skipped for six weeks, and an early wake on only
// some mornings never reached 4 in 7 (20 of 20 skipped over 60 nights). So there is no disarm. The HISTORY
// learns instead: a skipped night contributes the lead of the exit it skipped. A genuine new routine is learnt
// once 4 of the newest 14 matching nights carry it (the p75 of 14 is the 11th smallest), so after about 4
// nights, during which up to 4 nights can report no wake or a late one, and nothing flips back afterwards (pinned
// over 21 nights, also with the away nights stored `empty` and with `no_data` nights in between). A night that
// is not `ok`, or an `ok` one with neither a wake nor a skipped exit, is not history at all: it neither dilutes
// the count nor counts. The same arithmetic is the limit in both directions, both pinned: a genuine early wake on
// fewer than about 1 night in 4 (3 of 14 or fewer) stays an outlier and is skipped every time; and 4 or more FALSE
// exits within 14 nights lift the p75 and switch the rule off until they age out. Three of the four measured wrong
// nights were one child's, inside 8 days (26 Sep, 27 Sep, 3 Oct; the fourth, 12 Oct, was the other child's), so the
// rule stays on for that child.
//
// THE WINDOW-END MATCH (fix round 1). A lead only compares with leads measured against the same window end:
// after the owner moves the wake time from 07:00 to 08:30, every earlier lead is 90 minutes short and the old
// routine reads as "up far too early". So an earlier night counts only when its own window_end, read in the
// night's timezone, shows the same local HH:MM as this night's window end. On the LOCAL clock (Intl), so a
// 07:00 end on both sides of a clock change still matches although the UTC instants differ by an hour. After
// a change of window end the rule is OFF (fewer than HISTORY_MIN_NIGHTS match) until ten nights with the new
// end are stored, which is the behaviour before #700. The zone is the one the night is worked out in: today's
// app timezone, or the saved one when a stored scoring context is replayed (so a replay judges its history
// in the zone the night had). A window end that does not EXIST on a clock-change night (an end of 02:30 on the
// spring-forward night resolves to 03:30) has no matching history, so the rule is off that night, and that
// night's row (its window_end reads 03:30) drops out of later nights' history. A repeated fall-back hour
// matches: 02:30 exists on that night, twice. The spring-forward case is pinned by tests; the fall-back one is
// stated, not tested.
//
// THE NUMBERS. Over 64 night-ending out_of_bed candidates on 8 snapshots (one house, two cameras, prod and
// staging), lead divided by the child's p75: the 4 wrong nights 17.5, 7.6, 3.8 and 3.2; the 17 nights a
// review confirmed right at most 1.35 (leads of at most 122 minutes). A factor of 2 sits in that gap, and
// the rule changes exactly the 4 wrong nights and none of the other 60 (11 wrong for other reasons, 32
// unreviewed). The p75 is deliberate: a MEDIAN was tried on the same candidates and also changes a correct
// night (lead 100 minutes against a median of 45, so 2 x max(45, 30) = 90 < 100). It does not FIX the four
// nights, it shrinks them: replayed, their wake errors went from -450, -197, -215 and -580 minutes to blank,
// +90, -1 and +96. ⚠️ One house, two cameras: a hypothesis about every other house, not a measurement of it.
//
// WHY THE CHILD'S OWN HISTORY, NOT AN HOUR OR A BEDTIME. A rule like "no departure before 04:00" assumes a
// timezone, a schedule and a household that sleeps at night. The lead is measured against each night's own
// window and compared with the same child's own nights, so a window of 13:00-01:00, a night-shift house or a
// child who is always up an hour before the window closes all get a threshold of their own.
//
// ⚠️ KNOWN LIMITS, all stated in docs/sleep-tracking.md:
//   - A GENUINE very early exit in a quiet room (the child really is up for the day hours before the window
//     closes, or was carried to a parent's bed, and the bed and room are quiet afterwards) is skipped too, and
//     the night reads as asleep until the close unless a later exit or a movement-only wake ends it;
//     `wake_unconfirmed` says so. A new routine is learnt after about 4 such nights (above); one on fewer than
//     about 1 night in 4 is skipped every time. No such night is in the measured data, so false rejection is
//     untested beyond the planted exits in sleep-early-exit-lead.test.js. A parent's correction in the morning
//     review fixes THAT night only: it lives in sleep_reviews, is never read as history, and locks the row.
//     Sound after the exit also separates the two groups on the measured nights, but it is confounded with "it
//     is morning" (a house wakes up whoever left the bed), so it is NOT used and does not rescue an early wake.
//   - The reverse of the above: when a genuine early exit is skipped, a LATER qualifying exit (a false one, or
//     a parent handling the empty bed) can become the wake, so the night is reported up hours late rather than
//     blank (pinned by a test).
//   - A night's answer now depends on EARLIER STORED ROWS. Only nights before this one are read (never the
//     night's own row or a later one), but back-filling, recomputing or deleting an earlier night can change
//     a later night's replay while its samples, transitions and saved context stay identical (SCORING_ALGO).
//   - The history is used AS STORED, whatever camera or rules produced each row and without the parent's
//     corrections. A row with another window end is left out (above). After a TIMEZONE change the rows are read
//     in the new zone: one whose window end still shows the same local time there keeps matching (Melbourne to
//     Sydney, both 07:00), one that shifts (Melbourne to Perth, 07:00 becomes 05:00) is left out, so such a change
//     turns the rule off until ten matching nights are stored again. An earlier FALSE exit with the same window
//     end pollutes it, whether that night stored it as its wake (before #700, or with the rule off) or the rule
//     skipped it (its candidate is the history's lead): the p75 of n rows is the element at index floor(0.75 n) of
//     the ascending list, so it moves once n - floor(0.75 n) rows are long (3 of 10 to 12, 4 of 13 or 14). Three
//     of the four measured wrong nights were one child's inside 8 days (the fourth was the other child's), so a
//     run of false exits like that is real, and 4 of them inside 14 nights switch the rule off until they age out
//     (pinned).
//   - A night whose only candidate is skipped stores wake_at null. A night a parent was already told a wake
//     time for (`notified_wake_at`) cannot be blanked: computeAndStoreNight's `would_blank_notified_wake`
//     guard is unchanged, so the nights stored before this rule keep their figures.
//
// HISTORY_MIN_NIGHTS: fewer earlier `ok` nights with a departure candidate and the same window end than this and
// the rule is off, so a new install, every child's first ten nights and the nights after a change of window end
// (until ten at the new end have built up; going back to an earlier end counts the older nights again at once)
// behave exactly as before #700. A p75 of a handful of nights is a guess. It was 7 in the first plan; the
// four measured nights each had 14 earlier rows, so 10 leaves the measured result unchanged.
const HISTORY_MIN_NIGHTS = 10;
// HISTORY_MAX_NIGHTS: only the newest this many matching nights are used, the same two weeks the measurement
// used. With the p75 at index floor(0.75 x 14) = 10, a change of routine is learnt once 4 of them carry it, and a
// run of 4 false exits switches the rule off: both halves of HOW THE HISTORY LEARNS rest on this 14.
const HISTORY_MAX_NIGHTS = 14;
// HISTORY_SCAN_ROWS: how many earlier rows are read to find HISTORY_MAX_NIGHTS with the same window end (about
// two months of nights). A bound on the read, not a tuned number: fewer than 10 matches inside it turns the rule
// off, which is the behaviour before #700, so a smaller value could only switch the rule off sooner.
const HISTORY_SCAN_ROWS = 60;
// LEAD_FACTOR: measured, see THE NUMBERS above (wrong >= 3.2 x p75, right <= 1.35 x p75).
const LEAD_FACTOR = 2;
// LEAD_FLOOR_MIN: the usual lead is never taken as less than this. A child who usually wakes at or after the
// window end has a p75 near zero (or below it), and 2 x p75 would then skip an exit a few minutes before the
// close. So the threshold is never under LEAD_FACTOR x 30 = 60 minutes. A judgement, not fitted to any night;
// it was part of the rule evaluated on the 64 candidates above.
const LEAD_FLOOR_MIN = 30;
// An `out_of_bed` this soon after the child got back INTO the bed is the tail of that same movement,
// classified twice — not a second departure. Nobody climbs into a bed and leaves it again inside a
// minute. See the guard in the departure scan for the measured nights; this is the bound itself.
//
// ONE MINUTE IS NOT A FITTED NUMBER, it is the resolution of every piece of evidence that could
// contradict it. All the corroborating data here — `cribAct`, `cribOcc`, `bedQuietlyOccupiedFrom` — comes from
// `activity_samples`, which is bucketed per minute. Two transitions inside the same minute share a
// single row, so there is no observation anywhere in this system that can tell them apart. Below that
// resolution the ordering is unverifiable, and a rule that trusts it is trusting nothing.
//
// ⚠️ IT DOES NOT SEPARATE CLEANLY, AND NO WINDOW WOULD. Measured on the reviewed nights: the false
// tails sit at 13 s (2026-09-06 Child B), 26 s (2026-09-08) and 39 s (2026-09-09) — but a REAL exit sits
// at 34 s (2026-08-31 Child A, 07:10:42), inside the false population. The two overlap, so any threshold
// buys the Child B nights at the price of that Child A one. It is bought deliberately: across all 44 scored
// child-nights (22 reviewed nights × prod and staging, which see different `activity_samples`) this
// removes 311 minutes of wake error and adds 82. See the PR for the per-night table.
const JITTER_REENTRY_MS = 60 * 1000;
// What the settling-tail guard accepts as proof that the child really is BACK in the bed after that
// `into_bed`: this many QUIET occupied minutes in the OCCUPANCY_WITNESS_MIN minutes from it, counted only up to
// the next later departure (issue #914, below). Quiet means micro-motion at or above OCCUPANCY_MIN_PEAK on a
// minute that is NOT itself active (MOTION_ACTIVE): the signature of a still sleeper. An ACTIVE minute is
// somebody moving at the bed, and after a child has really got up that somebody is a parent, so it never counts
// (issue #598; the guard's comment has the night that showed it).
//
// Measured 2026-10-05 (#598): every stored night of both tracked children, replayed old-vs-new at 15 frozen
// clocks on prod and staging snapshots (200 nights), scored against the owner's reviews. Every skip the
// guard got WRONG then (the exit it skipped was the real wake: 2026-09-13, 09-20, 09-29 and one child on
// 10-03, with prod 09-16 and 09-18 looking the same) had 0-3 quiet minutes in that window; every skip it
// got RIGHT (2026-09-06, 09-08, 09-09, 09-14, the other child on 10-03) had 10 or more, with the one
// exception named below. The raw occupied counts overlap (wrong 5-16; labelled right skips 11-30, and an
// unlabelled one has 43), which is why counting any motion could not separate them. One skip that old and
// new code both made sat inside the gap: 2026-09-28, 07:09, one child, a 2-minute double exit, with 8
// (prod) / 7 (staging) quiet minutes (since #914 the witness no longer believes it: the pair's second exit,
// 07:11, cuts the count; the night's computed result is unchanged in the #914 replay). Any
// value from 4 to 10 gave identical results on all 200 nights; 3 left three wrong skips in place; 11 broke
// the 2026-09-09 night this guard was built for (exactly 10 quiet minutes on prod). 6 sat mid-gap. That
// 0-3 / 10+ split is NOT a property of the count: see #914 below.
//
// ⚠️ Two cameras in one house. What happens to everyone else: a child who climbs back in and then lies
// stiller than this (fewer than 6 quiet minutes in the 150) loses the skip, so the tail exit stands and
// the wake is reported too EARLY, which is how every such night looked before the guard existed. It is a
// wrong TIME, never a missing wake (the fallback is untouched). A camera whose bed readings are only ever
// active or dead (nothing between 0.0005 and 0.01), or a zone painted so a sleeper's micro-motion falls
// outside it, behaves the same. One night on record may be this case: prod 2026-09-05, a skip whose
// result the owner's review accepted, with 0 quiet minutes behind it, now reported 46 minutes earlier.
// Unconfirmed: the review accepted the computed time rather than correcting it, and the bed there may
// simply have been empty. Scaling every reading by 1/3x to 3x (a tighter or looser zone) kept the wrong
// skips at 5 quiet minutes or fewer and the right ones at 7 or more, so the zone's size matters only
// mildly.
//
// ⚠️⚠️ AN EMPTY BED'S NOISE COUNTS AS QUIET MINUTES TOO (issue #914, measured 2026-10-31 on origin/dev dc39122: 39
// snapshots of both databases, 172 child-nights, 312 candidate exits (an `out_of_bed` within JITTER_REENTRY_MS
// after an `into_bed`), each judged at 8 clocks from window end + 1 minute to the snapshot; the 18 frozen hold-out
// nights excluded and never scored). After a REAL exit the empty bed still reads faint noise (infrared, a shadow)
// on a few % of minutes, and the count grows with the clock. 2026-10-30, one child, staging: the skipped exit
// (06:29:56, an `into_bed` 51 s before it) WAS the real wake (the owner saw it), and the witness counted 5, 8, 8 and
// 10 quiet minutes at window end + 1, 31, 61 and 109, every one after the child had left. The same morning on
// production the other child's real 06:02 exit was skipped at 6 at the snapshot clock and not at the earlier ones
// (the wake read 06:58). Real exits that were never skipped had 0-3. So the old "wrong 0-3 / right 10+" claim was
// contradicted, and no count separates them. Measured on the same population and failed: every threshold from 4 to
// 10 still set a real exit aside and every one from 11 to 20 lost right skips (the 2026-09-09 night among them); a
// first-N-minutes window, a density, a sliding window and an amplitude floor either did the same or needed a new
// number fitted to a handful of minutes.
//
// THE PRINCIPLE, not a tuning: the guard's claim is "he came back and STAYED". A minute after a LATER real departure
// cannot support a stay: by then the bed is empty or an adult is at it. So the count stops at the first later
// `out_of_bed` that is a departure (departureCutIdx: strictly later, not within JITTER_REENTRY_MS after an `into_bed`
// by the time rule only, and not reversed by a return). 6 is unchanged and no number was added. On the same
// population: the 9 real exits are never skipped (before: 2 of them, on 6 of their 64 exit-clock verdicts), no right
// skip is lost (3 labelled right, 5 more before a reviewed wake), and no verdict changed with the clock on these
// nights (before: 4 exits did); it still can, see departureCutIdx.
// Replaying computeNight on every night at those 8 clocks, with the #700 history rule on and off, only the two
// 2026-10-30 nights above change (see the PR for the table). The cut can only take back a skip the old count made.
//
// Why not cut at ANY later `out_of_bed` (rejected in plan review, measured): a later exit that is itself a settling
// tail would cut a real sleeper's evidence (2026-09-28, one child, reviewed: an `into_bed` 24 s before it; with #700
// off that night's wake moved about 7 h 50 min early), and so would a trip the child came straight back from (an
// injected one on the 2026-09-09 profile gave 20:44 instead of 05:17).
//
// ⚠️ LIMITS, stated rather than guessed:
//   1. A lone FALSE `out_of_bed` (no return after it, no `into_bed` a minute before it: the classifier's documented
//      failure mode) inside the 150 minutes still cuts a real still sleeper's evidence: the tail stands and the wake
//      is too EARLY, never missing (the fallback is untouched). Injected on the 2026-09-09 profile: 20:44 with #700
//      off; with it on, #700 refuses that far-early exit and the night keeps 05:17, recording 20:44 as
//      `wake_unconfirmed` (verified by running the injected copy, old vs new).
//   2. With no qualifying later departure inside the 150 minutes the rule IS the old one: an empty bed noisy enough
//      can still set a real exit aside, and the wake lands on a departure more than 2½ hours later, or (none at all)
//      the exit is handed back as before.
//   3. Two cameras in one house. One of them was replaced on 2026-10-29, and whether the new camera's empty bed is
//      noisier is UNPROVEN (two nights): from 30 minutes after the wake that empty bed read like a still sleeper on
//      4.0% of minutes on staging (0.6% over the 19 nights before) and 5.0% on production (4.0% before, a per-night
//      median of 0%). The other child's camera, not replaced, shows the same mechanism, before the swap too.
//   4. `settlingBack` (detectMidnightEpisodes) has the same forward-looking flaw and is deliberately NOT changed:
//      it was not measured (see bedQuietlyOccupiedFrom).
//
// History of the staging 2026-10-30 night, for the #618 comments that cite it: before #914 the skip cost nothing
// while no later exit qualified (the fallback handed it back: 06:29 at 07:08); once one did (06:57:12) the #509 veto
// discarded it and the wake fell to the movement-only 06:13, which #618's hand-back undid. Since #914 the skip is not
// made: only 4 of the noisy minutes come before 06:57:12. Production read that morning's wake for that child right
// only because its `into_bed` was logged 124 s before the exit, outside JITTER_REENTRY_MS.
// Six is the calibrated still-sleeper count from the nights above. On 2026-11-20 it was exactly met
// only because the first minute after the settling pair was counted; excluding it leaves five.
const SETTLING_WITNESS_MIN_QUIET = 6;
// #914 excludes the later departure's own minute because a climb-out is not proof of staying.
// Apply that principle at the start too: skip only the minute after the into_bed of a settling pair.
// The exit can land in the same or next minute (the pair is at most 60 seconds apart). In the latter
// case the skipped minute is the exit's own; a later climb-out minute can still count. On 2026-11-20
// the skipped 06:23 minute was the strongest of six quiet occupied readings; the witness falls from
// six to five, just one occupied quiet minute from setting the real exit aside again. Replay over
// every night with minute readings, 62 on each database, changed only that measured night. Of 23
// settling pairs with a quiet occupied minute at +1 or +2, 22 were real mid-night stays. Skipping
// one costs at most one such witness minute for a still sleeper; later quiet occupied minutes still
// count. Calibrated on two cameras in one house, not measured elsewhere: levels are fractions of
// the painted zone, so a noisier room or larger zone can change what reads as quiet occupancy.
const SETTLING_WITNESS_CLIMBOUT_MIN = 1;
// A bedtime is never a rigid clock time — a tired child can be asleep well before the window opens, and
// clipping onset to window_start silently loses that sleep (and misreports the night's length). So the
// timeline is built from this far BEFORE window_start; symmetric with WAKE_LOOKAHEAD_MS at the other
// end. This costs nothing to collect: on an alerting (framediff) camera the sampling leg already runs
// 24/7, so these minutes are already in activity_samples — measured at ~1437 of a possible 1440 rows
// per camera per day. An early onset is only ACCEPTED under the two guards in computeNight (a real
// into_bed, and sleep continuing into the window) — quiet alone is not evidence of a child, which is
// the whole lesson of the empty-bed case below.
export const ONSET_LOOKBEHIND_MS = 3 * 60 * 60 * 1000;
// An into_bed this long before a quiet run still counts as the put-down that started it (the child is
// placed, fusses a little, then settles).
const EARLY_ONSET_PUTDOWN_MS = 45 * 60 * 1000;
// A far pre-window put-down over an empty-looking bed gave false onsets on 2026-10-10 (#669),
// 2026-09-05, 2026-11-07 and 2026-11-20 (52, 84, 83 and 117 minutes early, respectively).
// On the 2026-11-20 staging snapshot, 62 owner-corrected nights had no confirmed real onset over 50 minutes early; the
// 2026-09-06 real case sits exactly at 50 (displayed gap 46). The 2026-11-20 false span had
// 2 occupied minutes of 117, and 2026-11-07 had 0 of 83. One per 30 watched minutes scales
// the existing OCCUPANCY_MIN_MINUTES comment's quietest-real rate (5-9 per 150) at its low end.
// This rate was NOT measured on confirmed real early nights (2026-09-04, 09-06): their samples
// are beyond retention. About 18-22% of 57 completed staging nights had fewer than 3 occupied
// minutes in their first 46 minutes, and one owner-reviewed night had 0 of 117. This is a number
// tuned on two cameras in one house. A very still real sleeper beyond this margin can be rejected
// and read as asleep only from the window start (an error up to the whole early span); a bed zone
// seeing only part of a child or a window set too late is most exposed. Ordinary stirs still pass,
// and the correction flow can fix a late onset.
const PREWINDOW_ONSET_FREE_MIN = 50;
const PREWINDOW_EVIDENCE_PER_MIN = 30;
// SOUND NEEDS A WITNESS. A bedroom mic hears the whole house, and bedtime is when the
// house is at its loudest — the other child being settled, adults talking, a TV. Sound travels through
// walls; movement does not. So for the ONSET search a sound-only minute counts as "awake" only when the
// same room ALSO saw real movement (in the bed or elsewhere in it) within this many minutes either side.
//
// Measured, not guessed (2026-08-26, owner-confirmed ground truth): Child A was asleep from 18:50 but onset
// was reported at 19:50. Of the 19 sound-active minutes that held it back, 16 were simultaneously loud in
// his brother's room, and his own bed moved in exactly ONE of them — he lay motionless for the hour while
// his brother was put to bed next door. With this rule his onset lands at 18:51 and his brother's at
// 19:23, both matching the ground truth to the minute.
//
// #1159 extends this two-minute witness through the measured span: rule E on 14 staging nights
// changed one restless night from 242 to 435 asleep minutes without moving onset or wake.
// On other installations a missed cry falls back to movement; a false cry keeps the former
// sound-active behaviour for that minute.
const ONSET_SOUND_MOTION_WITHIN_MIN = 2;
// #1159: on 30 staging nights in one house, unwitnessed transient sound ran at most 12 consecutive
// minutes, while the shortest long stretch ran 32. A confirmed morning wake moved 79 minutes late
// when sound after a child left the bed was ignored. Twenty separates those measured cases; in a
// quieter house short stray noises still need a witness, while a noisy household's continuous sound
// counts as before. This threshold has not been measured in other homes.
const SUSTAINED_SOUND_MIN = 20;
// The original witness rule was applied to the FIRST wake run after onset for this long. Onset and the wake
// finder read the timeline with different rules, and that seam produced a contradiction at exactly the
// moment the cross-talk is loudest: once onset correctly ignores the sibling's bedtime next door, the
// very same sound-only minutes are picked up moments later as the child's first awakening. Measured on
// prod, 2026-08-27: Child A's onset moves 19:52 -> 19:21 (right), and the noise that had been delaying it
// immediately reappears as a 10-minute 'wake' at 19:21-19:31 (wrong) - he did not stir once.
//
// #1159 keeps this value only for the in-bed stir measure; the witness now covers the whole
// analysed span. 30 minutes covers the
// other child's bedtime routine (measured 19:19-19:51 on 2026-08-27).
//
// A genuine cry without movement or a saved alert clip can still be missed; alerts remain separate.
const POST_ONSET_SOUND_WITNESS_MIN = 30;
// Consecutive into_bed events closer together than this are ONE settling episode, not several arrivals.
// A child is put down, fusses, is picked up and re-settled — the detector logs each re-settle, but the
// bedtime a parent would name is when the episode STARTED, and that is the marker the timeline draws.
// Measured on the nights on record: within an episode the events sit 2-8 minutes apart (2026-08-27
// Child B 19:29/19:31/19:34/19:36, Child A 18:30/18:33/18:37/18:39; 2026-08-26 Child B 19:11/19:19), while the
// nearest unrelated into_bed is hours away. 10 minutes separates those two populations with margin.
const PUTDOWN_EPISODE_GAP_MIN = 10;
// EMPTY BED. The activity-only algo cannot tell a quiet sleeping child from a bed nobody is in: an empty
// room still yields samples (so coverage passes) and near-zero motion satisfies ONSET_QUIET_MIN, so a
// night with no child in the bed reported a flawless 11h06m sleep with 0 wakes (2026-08-25, Child A away).
// The assumption is written into MOTION_ACTIVE itself ("sleeping room ~0") — an EMPTY room is ~0 too.
// Measured separation, empty vs 17 occupied prod nights: max in-bed motion_peak 0.0163 empty vs a floor
// of 0.2883 occupied (usually ~1.0). 0.10 sits ~6x above the empty night and ~3x below the occupied
// floor. Paired with the wake_count/awake_minutes test below, which no occupied night on record trips.
const EMPTY_BED_MAX_PEAK = 0.1;
// EMPTY BED, part two: the same trap one candidate at a time. EMPTY_BED_MAX_PEAK judges the WHOLE night,
// so it is blind to a night that really did contain sleep but whose onset was anchored on a put-down
// hours before the child was in the bed. Measured 2026-08-28 (Child B): a stray into_bed at 16:52 was
// undone by an out_of_bed 23 seconds later, the room then sat empty until his real 19:51 bedtime, and
// onset was reported at 16:56 — 2h55m early. Every existing guard passed. The quiet run passed because
// an empty room is quiet; the nap guard passed because an empty room never wakes; coverage passed
// because an empty room still yields samples. Household noise would have broken the run, but the
// put-down anchor discounts uncorroborated sound (ONSET_SOUND_MOTION_WITHIN_MIN) — correctly, when the
// put-down is real. So a FALSE put-down turns every safeguard off at once.
//
// The evidence that separates them is positive, not negative: an occupied bed is never perfectly still
// for hours, and an empty one is. What matters is HOW OFTEN it moves, not how hard.
//
// ⚠️ THE FIRST CUT OF THIS GOT IT WRONG, and the way it was wrong is the lesson. It thresholded the
// MAXIMUM peak in the window at 0.002, tuned on staging where the empty stretch maxed at 0.0001. That
// passed its tests, passed an A/B over 26 staging nights, shipped in 0.27.0 — and did nothing on prod,
// where the SAME empty room recorded a single 0.0045 blip and cleared the bar. Prod and staging run
// independent detectors against the same cameras, so their samples are not the same data; and a
// maximum is decided by one minute, which is exactly what a shadow or an IR adjustment produces.
//
// Measured properly afterwards, over 24 prod nights and 14 staging nights — MINUTES in the 150 with an
// in-bed peak at or above 0.0005:
//   empty room / empty bed (4 windows) ........ 0, 0, 1, 1
//   quietest genuine onsets ................... 5, 6, 7, 8, 9
//   typical genuine onset ..................... 16-38
// 3 minutes sits between them with the same margin either way (2 above the worst empty, 2 below the
// quietest real). The 0.0005 floor is load-bearing too: at 0.002 the quietest real night falls to 1-2
// minutes and the separation is gone. 150 minutes is long enough that the stillest child on record
// clears it.
//
// ⚠️ It is NOT short enough to fit between a false put-down and the real bedtime, which this comment used
// to claim (issue #669). On 2026-10-10 (staging, both children) false put-downs over an empty bed came 23
// to 100 minutes before the real one, the 150 minutes reached FORWARD into the real put-down's movement,
// and the real put-down vouched for the false one: in-bed was stored 100 and 37 minutes early, and one
// child's night ended at 20:06 on a parent leaving the room. So the window is now also cut at the next
// put-down after the settle (see bedOccupiedAfter and guard 3); these three numbers did not change.
const OCCUPANCY_WITNESS_MIN = 150;

// The departure scan passes its minute arrays here; keeping this count callable also pins the
// uncut (no later departure) boundary where the scan would otherwise hand its only exit back.
export function settlingQuietWitness(from, until = Infinity, totalMinExt, cribOccExt, cribActExt) {
  const witnessEnd = Math.min(from + OCCUPANCY_WITNESS_MIN, totalMinExt, until);
  let still = 0;
  for (let i = Math.max(from, 0); i < witnessEnd; i++) {
    if (i > from && i <= from + SETTLING_WITNESS_CLIMBOUT_MIN) continue;
    if (cribOccExt[i] === true && cribActExt[i] === false && ++still >= SETTLING_WITNESS_MIN_QUIET) return true;
  }
  return false;
}
const OCCUPANCY_MIN_PEAK = 0.0005;
const OCCUPANCY_MIN_MINUTES = 3;
// A WHOLE-PICTURE CHANGE IS NOT THE BED MOVING (issue #1341). A light switched on or off changes nearly every pixel, so
// it reads as the hardest in-bed movement there is. On 2026-12-30 one such minute at 19:20, over an empty bed, was the
// third of the three "occupied" minutes that would have let a false 18:10 sleep start stand. Both readings must be
// this high: a child moving fills the bed zone without filling the room around it. 0.9 was measured on two cameras in
// one house. Known limits: a real movement in the same minute as the light is not counted, and someone filling the
// whole view reads the same way. A camera with no outside reading is never matched.
const WHOLE_FRAME_MIN_PEAK = 0.9;
const wholeFrameChange = (r) => r.motion_peak >= WHOLE_FRAME_MIN_PEAK && r.motion_out_peak >= WHOLE_FRAME_MIN_PEAK;
// A LATE EXIT OVER A BED THAT HAD ALREADY GONE QUIET (issue #670). On 2026-12-05 two children left their beds about
// 06:00 and 06:12. Both beds then lay flat for 87 and 100 minutes, until an adult came in at 07:39, put the light on and
// was logged as an exit, after the 07:00 window had closed. One real exit had been set aside as a settling tail; the
// other was never logged, so picking among logged exits cannot fix it.
// EVERY condition must hold, because a child sleeping still and carried out late looks much the same:
//  - the exit is after the window end (inside it, 30 to 77 quiet minutes before a wake a parent confirmed were common);
//  - a LIGHT: a whole-picture minute in the 5 minutes up to the exit (someone came in and lit the room);
//  - the bed's last BURST (3 moving minutes within 5) ended within 2 hours of the window end, an hour or more earlier;
//  - from there to the light the bed was watched and quiet, and no cry was detected (a child heard after the last
//    movement is still there: the #509 C5 shape, where nothing else holds the exit);
//  - no return to bed was logged after an exit taken from the burst;
//  - the night's bed movement is not at the empty-bed line, so shortening the night cannot turn it `empty`.
// Measured on about 60 nights in each of two databases, two cameras, one house: only 2026-12-05 changes. The numbers are
// a hypothesis about every other house. Known limits: with no light (broad daylight) the late exit stands; a child who
// stirs, sleeps still past the window and is lifted by someone switching a light on is given the earlier time.
const LATE_EXIT_QUIET_MIN = 60;
const LATE_EXIT_BURST_MOVES = 3;
const LATE_EXIT_BURST_SPAN_MIN = 5;
const LATE_EXIT_BURST_BEFORE_END_MIN = 120;
const LATE_EXIT_LIGHT_MIN = 5;
// #1358: how many moving minutes the "quiet" stretch may hold. The 90% test alone let 10 through in 100 minutes, so a
// child turning over every quarter of an hour until 07:30 was reported up at 05:58. A few are still allowed: an adult's
// arm, or the bed as someone comes in. 3 is a judgment, not a measurement (the beds of 2026-12-05 "lay flat"); a lower
// number moves the wake back less often, which leaves the logged exit standing.
const LATE_EXIT_MAX_MOVES = 3;
// THE REAL PUT-DOWN AFTER A SILENT BED (issue #1343). On 2026-12-30 a visit to the room at 18:05 was logged as "into
// bed". The child was put to bed about 20:07, and the card said asleep from 18:10: the empty bed had collected its
// three "occupied" minutes by chance before then. No count of faint minutes separates that from a still sleeper, but the
// shape of the evening does: a bed that hardly moved for an hour, then a long burst of movement with a put-down in it.
// Nothing before such a burst was sleep.
//  - BUSY: the bed moved (above MOTION_ACTIVE, whole-picture minutes excluded) in 10 of 15 minutes.
//  - SILENT: at most 2 minutes reaching OCCUPANCY_MIN_PEAK in the hour before it, with that hour mostly watched (a camera
//    gap is not silence). The last 2 minutes before the burst are not counted: they are the adult arriving.
//  - PUT DOWN: an into_bed during the burst.
//  - EVENING: the burst starts no later than 2 hours after the window opens, so a restless hour in the night is never
//    taken for a bedtime.
// NUMBERS from two cameras in one house (272 stored nights on each of two databases): sleeping children who were later
// disturbed moved in 5 or more minutes an hour; the false starts 0 to 2. A hypothesis about every other house. Known
// limits: a child who lies completely still for an hour and is then resettled at length gets the later time, and a
// short quiet put-down is not seen by this rule.
const PUTDOWN_BURST_SPAN_MIN = 15;
const PUTDOWN_BURST_ACTIVE_MIN = 10;
const PUTDOWN_SILENT_MIN = 60;
const PUTDOWN_SILENT_MAX_MOVED = 2;
const PUTDOWN_LEAD_IN_MIN = 2;
const PUTDOWN_LATEST_AFTER_START_MIN = 120;
// Use bed-transition-derived onset/wake as the AUTHORITATIVE times rather than merely showing them
// alongside the movement-only figures. The movement timeline cannot distinguish an empty quiet bed from
// a sleeping child; where a real transition supports a time it is simply the better estimate. Against
// owner-confirmed ground truth the movement-only wake has been 55-89 minutes late every morning, while
// the transition-derived one has been exact. Adoption is safe by construction - each value falls back to
// the movement-only figure unless a transition corroborates it, so the uncorroborated case is exactly
// the old behaviour. Both are stored either way (`*_algo` keeps the movement-only figures) so the two
// methods stay comparable night by night. Flip this to false to revert to movement-only everywhere.
const USE_TRANSITION_TIMES = true;
// A corroborated, verified-empty out_of_bed -> into_bed gap of 1-20 minutes counts as an awakening
// even when it never reaches WAKE_ACTIVE_MIN active minutes (see detectMidnightEpisodes) — the
// wake-COUNT path otherwise reads only per-minute activity and ignores bed_transitions entirely,
// unlike wake-TIME above. INDEPENDENT of USE_TRANSITION_TIMES: reverting that one alone does not
// revert this — see planning/reviews/midnight-wake-plan-2026-09-13-v6.md §0.8.
const USE_TRANSITION_WAKE_EPISODES = true;
// When the empty-bed run starts near a recorded bed transition, snap the wake to that transition's clock
// time (its TIMING is trustworthy even though its in/out LABEL isn't — see the destination-state note).
const WAKE_SNAP_MS = 5 * 60 * 1000;

// --- timezone helpers (no library; same Intl approach as detectSchedule.nowMinutesInAppTz) ---

function appSettings() {
  return (
    db.prepare('SELECT timezone, sleep_window_start, sleep_window_end FROM settings WHERE id = ?').get('app') || {}
  );
}

// Per-child sleep config: whether to track this child + their own bedtime/wake window (local HH:MM,
// wraps midnight). Replaces the old single global window. Falls back to the 19:00-07:00 default.
function childSleepConfig(childId) {
  const c = db.prepare('SELECT track_sleep, sleep_window_start, sleep_window_end FROM children WHERE id = ?').get(childId);
  return {
    track: c ? c.track_sleep !== 0 : false,
    start: (c && c.sleep_window_start) || '19:00',
    end: (c && c.sleep_window_end) || '07:00',
  };
}

// Does this child have sleep tracking turned on? Used to gate the nightly compute + the "should this
// child ever run an activity leg" question.
export function childTracksSleep(childId) {
  return childSleepConfig(childId).track;
}

// Slack for the 5-min reconcile (index.js reconcileCameraPaths) that starts and stops the activity leg.
// It is the END-edge slack of every gate below, so the leg lingers 5-10 min past the edge it is told to
// stop at and the final minute before that edge is flushed (activityTracker closes a minute on a 1 s
// tick) before the leg is torn down. childWindowActiveNow additionally uses it as its LEAD (5 min before
// the window start). The sampling gate has no start slack: its lead is the 3 h lookbehind, and the leg
// begins 0-5 min after that edge (plus the wait for the stream path), a known limit in the README.
const WINDOW_MARGIN_MS = 5 * 60 * 1000;

// Is this child's sleep window open RIGHT NOW, widened by `leadMs` before its start and `trailMs` after
// its end? The activity-only motion leg is gated on this so it only samples around the sleep window, not
// all day. Returns false when the child doesn't track sleep. (Frame-diff ALERT legs are not gated on
// this; they run 24/7 regardless - see motionDetector.motionLegWanted.)
//
// Candidate nights are today's (0) and yesterday's (-1), plus tomorrow's (+1) only when `nextNight`.
// Why that range is enough, and no more: a night two or more days AHEAD cannot reach back to now,
// because the lead (at most ONSET_LOOKBEHIND_MS, 3 h) is shorter than the shortest local day (23 h, on
// a spring-forward day); and any night OLDER than yesterday that covers an instant also implies that
// yesterday's night covers it (it starts before the instant and ends after it). Do not "explain" this
// as consecutive windows abutting: they do not, a 19:00-07:00 child has a gap every day.
//
// Why +1 exists: a window opening 00:00-02:59 local has its lookbehind on the PREVIOUS calendar day, so at
// 22:30 the instant belongs to TOMORROW's night (issue #353; the old loop never tried it). The sampling gate
// (3 h lead) got it in #353; the window gate and the hold key (5-minute lead) got it in #602, because
// without it a window opening 00:00-00:04 had its 5-minute lead cut off at midnight (23:57-23:59 read as
// closed). Every caller passes it now.
//
// Why the order is 0, -1, then +1, and not +1 first: the boolean result is an OR, so order cannot change
// it, but childWindowKeyNow returns the START of the first night that matches, and the hold clock is keyed
// on it. Trying +1 last keeps that key exactly what it was wherever the old range already matched, so +1 can
// only fill in an instant that used to be closed. With +1 first, a window of nearly 24 hours (say 00:02-23:56)
// would switch from today's key to tomorrow's at 23:57 while today's window is still open, and a hold in
// progress would restart its 45-minute clock (pinned in sleep-sampling-horizon.test.js, "#602").
// #922: under 10 minutes between windows keeps this gate open, including a true 24-hour window.
// The wake watcher resets on a key change even when the gate stays open. The 0, -1, +1 order means
// the key changes when the selected night changes, which can be local midnight rather than the next lead edge.
//
// `leadMs` and `trailMs` are ABSOLUTE milliseconds added to real instants from windowBoundsUtc, exactly
// as computeNight adds ONSET_LOOKBEHIND_MS and WAKE_LOOKAHEAD_MS, so on a DST night the lead and tail
// are 3 REAL hours (the wall clock may differ by one) - the same horizon the inference reads.
function openWindowStartUtc(childId, leadMs, trailMs, nextNight = false) {
  const cfg = childSleepConfig(childId);
  if (!cfg.track) return null;
  const tz = appSettings().timezone || 'UTC';
  const now = Date.now();
  for (const delta of nextNight ? [0, -1, 1] : [0, -1]) {
    const date = localDateStr(tz, delta);
    const { startUtc, endUtc } = windowBoundsUtc(date, tz, cfg.start, cfg.end);
    if (now >= startUtc.getTime() - leadMs && now < endUtc.getTime() + trailMs) return startUtc.getTime();
  }
  return null;
}

function windowOpenNow(childId, leadMs, trailMs, nextNight = false) {
  return openWindowStartUtc(childId, leadMs, trailMs, nextNight) !== null;
}

// The window itself with a 5-minute slack each side (NOT the sampling horizon below: #353 left this gate at
// the configured window on purpose, because it gates the wake watcher, which has no second gate). It tries
// tomorrow's night too (#602), so a window opening 00:00-00:04 gets its 5-minute lead before midnight like
// any other. The timelapse also calls it, but is already bounded by currentNightDate (non-null only inside
// the configured window), so it never captures outside the window whatever this returns.
export function childWindowActiveNow(childId) {
  return windowOpenNow(childId, WINDOW_MARGIN_MS, WINDOW_MARGIN_MS, true);
}

// #919: use the watcher's exact candidate nights and margins for the hold clock, including its lead margin.
// Must stay the same call as childWindowActiveNow (#602 added tomorrow's night to both): a key that is null
// while the window gate is open would let an alert through the hold for those minutes.
export function childWindowKeyNow(childId) {
  return openWindowStartUtc(childId, WINDOW_MARGIN_MS, WINDOW_MARGIN_MS, true);
}

// Has one of this child's sleep windows started after `sinceMs`? #1412: a nap nobody ended stops counting at bedtime
// (lib/naps.js). "Started" includes the 5-minute lead, as in the gates above. It looks at the STARTS between the two
// instants, not at whether a window is open now, so a short window that has already closed still counts.
// A day either side of the UTC dates covers every timezone's local date. Read-only: no night is computed from this.
export function sleepWindowStartedSince(childId, sinceMs, nowMs) {
  const cfg = childSleepConfig(childId);
  const tz = appSettings().timezone || 'UTC';
  const DAY = 24 * 60 * 60 * 1000;
  for (let t = sinceMs - DAY; t < nowMs + 2 * DAY; t += DAY) {
    const start = windowBoundsUtc(new Date(t).toISOString().slice(0, 10), tz, cfg.start, cfg.end).startUtc.getTime();
    if (start > sinceMs && start <= nowMs + WINDOW_MARGIN_MS) return true;
  }
  return false;
}

// Should the activity-only SAMPLING leg be running now? The window opened ONSET_LOOKBEHIND_MS early and
// closed WAKE_LOOKAHEAD_MS + WINDOW_MARGIN_MS late.
//
// Lead: so a child who goes down before their configured bedtime is already being sampled - otherwise the
// lookbehind in computeNight has nothing to read and an early night is still clipped.
//
// Tail: the inference's OWN horizon. computeNight reads the morning departure evidence (the departure
// scan, the bed-transition read, the metrics extension) up to WAKE_LOOKAHEAD_MS after the window end, and
// isEvidenceFinal / reportableSpanMs close at the same instant; the margin is the reconcile slack above.
// A tail that stops sooner leaves the morning departure UNOBSERVED for an activity-only camera (issue
// #353; found by the 2026-09-11 Codex review, reproduced on dev 11236d7: sampling false at 07:06 and
// 09:59 for a 19:00-07:00 window). No new number: both lengths are the constants the inference uses.
//
// Kept separate from childWindowActiveNow deliberately: that one gates the wake watcher (and is checked by
// the timelapse), which keep the configured window plus 5 minutes. This only widens sampling (and is the
// only gate with the +1 candidate night, see windowOpenNow).
//
// Cost: an activity-only camera runs 3 h more a day (15 h -> 18 h for a 19:00-07:00 child), ONE ffmpeg
// decoding 320x180 gray at 5 fps (not measured as CPU). It costs nothing on a framediff-ALERTING camera,
// which is never window-gated (motionLegWanted returns early for those) and already samples 24/7 -
// measured at ~1437 of a possible 1440 rows/camera/day, or ~10.7 MB at the 30-day retention. It
// matters for the MQTT-source/alerts-off cameras that DO get gated, where running 24/7 would burn
// detector CPU all day for no benefit.
//
// Known limits: the leg starts 0-5 min after the lead edge (no reconcile slack on a start edge), and
// the morning review (local noon to noon, plus 1 h of lingering-motion evidence) lacks transitions after
// about window end + 3 h for such a camera, because nothing past the horizon feeds inference.
export function childSamplingActiveNow(childId) {
  return windowOpenNow(childId, ONSET_LOOKBEHIND_MS, WAKE_LOOKAHEAD_MS + WINDOW_MARGIN_MS, true);
}

// Offset (localWallClock - UTC) in ms for a given instant in a tz.
function tzOffsetMs(instant, tz) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const p = dtf.formatToParts(instant).reduce((a, x) => ((a[x.type] = x.value), a), {});
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUTC - instant.getTime();
}

// A wall-clock local time (moZero is 0-based) in tz -> the corresponding UTC Date. One refinement pass
// is enough for every time that exists.
//
// A time the clocks SKIP in spring (02:30 when 02:00 becomes 03:00) matches neither offset, and the answer then depended
// on which side of UTC the zone is: 03:30 in Melbourne, 01:30 in New York, 23:30 the day before in Santiago (#1360). A
// window of 01:45-02:30 in New York ended before it started. It now always moves FORWARD by the hour skipped, the
// documented answer and the one the eastern zones already gave: the smaller of the two offsets is the one in force
// before the jump, and it gives the later instant.
export function zonedToUtc(y, moZero, d, h, mi, tz) {
  const guess = Date.UTC(y, moZero, d, h, mi, 0);
  const first = tzOffsetMs(new Date(guess), tz);
  const off = tzOffsetMs(new Date(guess - first), tz);
  const exists = tzOffsetMs(new Date(guess - off), tz) === off;
  return new Date(guess - (exists ? off : Math.min(first, off)));
}

const pad = (n) => String(n).padStart(2, '0');
// Format a Date as the UTC 'YYYY-MM-DD HH:MM:00' string that matches activity_samples.bucket_start.
export function toSqlUtc(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:00`;
}
function parseHm(s) {
  const [h, m] = String(s || '').split(':').map((x) => parseInt(x, 10));
  return { h: Number.isFinite(h) ? h : 19, m: Number.isFinite(m) ? m : 0 };
}

// UTC [start, end) for the night that STARTS on local calendar date `nightDate` ('YYYY-MM-DD').
function windowBoundsUtc(nightDate, tz, startHM, endHM) {
  const [y, mo, d] = nightDate.split('-').map(Number);
  const s = parseHm(startHM);
  const e = parseHm(endHM);
  const startUtc = zonedToUtc(y, mo - 1, d, s.h, s.m, tz);
  // End is next local day when the window wraps midnight (end <= start).
  const wraps = e.h * 60 + e.m <= s.h * 60 + s.m;
  const endBase = new Date(Date.UTC(y, mo - 1, d + (wraps ? 1 : 0)));
  const endUtc = zonedToUtc(endBase.getUTCFullYear(), endBase.getUTCMonth(), endBase.getUTCDate(), e.h, e.m, tz);
  return { startUtc, endUtc };
}

// The span of instants computeNight can REPORT an asleep or wake time in, for this child's night: the night's
// own window (the child's start/end in the app timezone, exactly as computeNight derives it), opened
// ONSET_LOOKBEHIND_MS early and closed WAKE_LOOKAHEAD_MS late. Half-open, like the window: the earliest
// asleep time is the first minute of the lookbehind (minute index 0), and the latest departure is strictly
// before the end of the lookahead (getBedTransitions reads `created_at < ?`, and a movement-only wake stops
// at the window end). Derived from these constants and helpers, never a copy of them, so the span moves
// with them.
//
// Why it exists (fix round 4, 2026-10-02, Opus #1 + Codex #1, both reproduced by a test): the morning review
// trusts the client's echo of what the page showed only for a time the detector could have shown for THIS
// night (sleepReviews.localHmToUtcSql). Fix round 3 bounded it by calendar day instead, which was wrong both
// ways: too narrow for a window opening 00:00-02:59, whose lookbehind reaches the PREVIOUS date (the app's
// own asleep time was refused), and too wide for a hand-made echo, which could put a typed time on the
// following evening. Every child gets its own window, in whatever timezone the install is set to.
//
// `ctx` (#361 PR 4b): the saved scoring context the review page showed the night with (displayContextFor, below),
// or null for today's settings. With one, the timezone and window are the CONTEXT's, because the times the page
// echoes were computed with them: after a window or timezone change, a replayed wake of 12:05 can lie outside
// today's span, and the noon rule would then file the person's "That's right" a day early (or refuse it as
// "asleep after up"). Null is exactly the old behaviour.
export function reportableSpanMs(childId, nightDate, ctx = null) {
  const tz = ctx ? ctx.tz : (appSettings().timezone || 'UTC');
  const win = ctx ? ctx.window : childSleepConfig(childId);
  const { startUtc, endUtc } = windowBoundsUtc(nightDate, tz, win.start, win.end);
  return { fromMs: startUtc.getTime() - ONSET_LOOKBEHIND_MS, toMs: endUtc.getTime() + WAKE_LOOKAHEAD_MS };
}

// A night's departure evidence is FINAL once real time has caught up to the same horizon the
// departure scan itself is bounded by (WAKE_LOOKAHEAD_MS past window_end) — see computeNight's
// evidenceCutoffMs. Derived from window_end alone, which every sleep_nights row (old and new) already
// has, so asking this of a historical row needs no migration and no stored provisional/final flag: a
// flag would be a second source of truth that could drift from this formula for no benefit.
//
// Used by runNightlySleepJob (issue #351) to decide whether an existing row may still be recomputed:
// before this, the job wrote a row once and never touched it again, even though the departure scan
// can still change its answer for up to WAKE_LOOKAHEAD_MS after window_end.
export function isEvidenceFinal(windowEndSql, nowMs = Date.now()) {
  return nowMs >= new Date(windowEndSql.replace(' ', 'T') + 'Z').getTime() + WAKE_LOOKAHEAD_MS;
}

// The local calendar date (YYYY-MM-DD) currently in tz, offset by `deltaDays`.
//
// The shift is CALENDAR arithmetic on the local date, not "subtract 86400000 ms and see where you
// land" — a day is not 24 hours on the two nights a year the clocks move, and the old form was wrong
// for a full hour on each of them. Measured for Australia/Melbourne:
//   spring forward — at 00:00-00:59 on 2026-10-05, deltaDays -1 returned 2026-10-03, SKIPPING 10-04
//   fall back      — at 23:00-23:59 on 2026-04-05, deltaDays -1 returned 2026-04-05, TODAY again
// Both matter because the callers below walk `delta` down as a list of candidate nights: a skipped
// date is a night never considered, and a repeated one wastes the only other slot. currentNightDate
// tries just 0 and -1, so on the morning after the spring-forward it found no in-progress night at all
// and the live "tonight so far" view vanished for an hour.
//
// Doing it on the date parts is exact: pull the local Y/M/D, then add days in UTC where every day IS
// 24 hours, and read the date straight back. No instant is ever converted, so no offset can be applied.
// Exported (#1236) for the weekly and monthly report's default date (sleepReport.js), so "today" there is this
// same DST-safe reading and not a second one.
export function localDateStr(tz, deltaDays = 0) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date())
    .reduce((a, x) => ((a[x.type] = x.value), a), {});
  if (!deltaDays) return `${p.year}-${p.month}-${p.day}`;
  return new Date(Date.UTC(+p.year, +p.month - 1, +p.day + deltaDays)).toISOString().slice(0, 10);
}

// The start date of the child's night currently IN PROGRESS (their window contains 'now'), or null in
// the daytime gap. Per-child window. Powers the live "tonight so far" view.
export function currentNightDate(childId) {
  const tz = appSettings().timezone || 'UTC';
  const cfg = childSleepConfig(childId);
  const now = Date.now();
  for (let delta = 0; delta >= -1; delta--) {
    const date = localDateStr(tz, delta);
    const { startUtc, endUtc } = windowBoundsUtc(date, tz, cfg.start, cfg.end);
    if (startUtc.getTime() <= now && now < endUtc.getTime()) return date;
  }
  return null;
}

// The start date of the child's most recent night whose window has fully ended (safe to compute).
export function lastCompletedNightDate(childId) {
  const tz = appSettings().timezone || 'UTC';
  const cfg = childSleepConfig(childId);
  const now = Date.now();
  for (let delta = 0; delta >= -3; delta--) {
    const date = localDateStr(tz, delta);
    const { endUtc } = windowBoundsUtc(date, tz, cfg.start, cfg.end);
    if (endUtc.getTime() <= now) return date;
  }
  return localDateStr(tz, -3);
}

// --- room climate (temp/humidity) over the night, from sensor_readings ---

// Overnight temperature/humidity for the child's cameras (those with an MQTT sensor) across
// [startSql, asOfSql). Returns a summary (avg/min/max, Celsius + %) always, plus a downsampled
// per-5-min series when includeSeries is set (for the detail chart). Null when there are no readings —
// so a child without a temp/humidity sensor simply shows no climate. A reading a Nightlight Camera marked SIMULATED
// (invented bench data) is never part of a night: `simulated = 0` on both queries, because this average is stored on the
// night and feeds the warm/cool insight. Times are the same UTC
// 'YYYY-MM-DD HH:MM:SS' strings sensor_readings.created_at uses, so a lexical range works.
function nightClimate(cams, startSql, asOfSql, { includeSeries = false } = {}) {
  if (!cams.length) return null;
  const ph = cams.map(() => '?').join(',');
  const agg = db
    .prepare(
      `SELECT AVG(temperature) AS ta, MIN(temperature) AS tmin, MAX(temperature) AS tmax, COUNT(temperature) AS tn,
              AVG(humidity) AS ha, MIN(humidity) AS hmin, MAX(humidity) AS hmax, COUNT(humidity) AS hn
         FROM sensor_readings
         WHERE camera_id IN (${ph}) AND created_at >= ? AND created_at < ? AND simulated = 0`
    )
    .get(...cams, startSql, asOfSql);
  if (!agg || (!agg.tn && !agg.hn)) return null;
  const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
  const r0 = (v) => (v == null ? null : Math.round(v));
  const climate = {
    temp_avg: r1(agg.ta), temp_min: r1(agg.tmin), temp_max: r1(agg.tmax), temp_samples: agg.tn,
    humidity_avg: r0(agg.ha), humidity_min: r0(agg.hmin), humidity_max: r0(agg.hmax), humidity_samples: agg.hn,
  };
  if (includeSeries) {
    const rows = db
      .prepare(
        `SELECT created_at AS t, temperature, humidity FROM sensor_readings
           WHERE camera_id IN (${ph}) AND created_at >= ? AND created_at < ? AND simulated = 0 ORDER BY created_at`
      )
      .all(...cams, startSql, asOfSql);
    // Bucket to a 5-min grid and average across cameras, so multiple sensors (or jittery timestamps)
    // give one clean line rather than a zig-zag between rooms.
    const BUCKET_MS = 5 * 60000;
    const buckets = new Map();
    for (const row of rows) {
      const ms = new Date(row.t.replace(' ', 'T') + 'Z').getTime();
      const key = Math.floor(ms / BUCKET_MS);
      let b = buckets.get(key);
      if (!b) { b = { t: toSqlUtc(new Date(key * BUCKET_MS)), ts: [], hs: [] }; buckets.set(key, b); }
      if (typeof row.temperature === 'number') b.ts.push(row.temperature);
      if (typeof row.humidity === 'number') b.hs.push(row.humidity);
    }
    const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
    climate.series = [...buckets.values()]
      .sort((a, b) => (a.t < b.t ? -1 : 1))
      .map((b) => ({ t: b.t, temperature: r1(avg(b.ts)), humidity: r0(avg(b.hs)) }));
  }
  return climate;
}

// A completed night's corroborated exit/return episodes, from the ONE scoring camera's transitions.
// Pure and standalone (issue #352's own reasoning: testable without a spawned process, and callable
// once the departure scan and metrics extension below have both already run and settled onset/sleepEnd).
// Adversarially reviewed across six rounds (planning/reviews/midnight-wake-plan-2026-09-13-v6.md) —
// every guard below exists because an earlier draft, traced against real data, either missed the
// motivating incident or manufactured a fake episode. See the plan's §0/§4 for the full history and
// the named, accepted limitations this mechanism does NOT attempt to close.
export function detectMidnightEpisodes(transitions, cribActExt, bedOccupiedFrom, txIdx, txMs, onset, sleepEnd) {
  // getBedTransitions orders by created_at ASC with no id tie-break (bedTransitions.js), and
  // created_at has one-second resolution — an explicit id tie-break makes "the next transition"
  // deterministic across recomputes of the same night (plan §0.8).
  const sorted = transitions
    .slice()
    .sort((a, b) => (a.created_at === b.created_at ? a.id - b.id : a.created_at < b.created_at ? -1 : 1));

  const episodes = [];
  for (let k = 0; k < sorted.length; k++) {
    const exit = sorted[k];
    if (exit.type !== TRANSITION.OUT_OF_BED) continue;
    const exitIdx = txIdx(exit.created_at);
    if (exitIdx < onset || exitIdx >= sleepEnd) continue; // stay inside the decided range (plan §0.6)

    // BACKWARD settling-cluster guard, mirroring settlingTail's own logic below (not reused directly —
    // that one runs inside the departure scan's own loop). The classifier emits out -> in -> out for a
    // single climb-back-in; without this, the cluster's trailing marker looks like a fresh departure
    // and can pair with an unrelated later return (plan §0.3-of-v4, found by adversarial review).
    // Known limit: an unrelated spurious `into_bed` corroborated by LATER occupancy can suppress a
    // genuine departure this way — a false negative, no fallback added (plan §0.5). Deliberately no
    // early exit from this `.find` based on scan position — only the time-window predicate matters.
    const exitMs = txMs(exit.created_at);
    const settlingBack = sorted.find(
      (back) =>
        back.type === TRANSITION.INTO_BED &&
        txMs(back.created_at) <= exitMs &&
        exitMs - txMs(back.created_at) <= JITTER_REENTRY_MS &&
        bedOccupiedFrom(txIdx(back.created_at))
    );
    if (settlingBack) continue;

    // The LITERAL next transition only — never search past a candidate that fails a check below to
    // find a later one instead. Two earlier drafts did exactly that and each manufactured a fake
    // episode spanning real settling noise (plan §0's v2/v4 findings). The cost is a real known limit:
    // a noisy intervening marker can shorten an episode or drop it entirely (plan §0.7).
    const entry = sorted[k + 1];
    if (!entry || entry.type !== TRANSITION.INTO_BED) continue;
    const entryIdx = txIdx(entry.created_at);
    if (entryIdx >= sleepEnd) continue; // stay inside the decided range

    const gapMs = txMs(entry.created_at) - exitMs;
    if (gapMs <= JITTER_REENTRY_MS) continue; // settled — the tail of the same movement, not a wake
    if (gapMs > MORNING_ABSENCE_MIN * 60000) continue; // out of scope for this pass

    // Corroboration, same primitive the departure scan already trusts for the identical question —
    // but here to ADMIT an episode rather than reject a candidate, the first caller to do so. A false
    // `true` (its 150-minute window reaching unrelated later occupancy) is now a false positive, not a
    // safe false negative — named explicitly rather than left implicit (plan §0.4; see the comment on
    // bedOccupiedFrom itself below).
    if (!bedOccupiedFrom(entryIdx)) continue;

    // BOTH endpoint minute buckets necessarily carry the transition that generated them (the exit's
    // own departure movement; the entry's own return movement) — neither can answer "was the bed
    // empty during the absence". Only the strictly interior buckets can, and at least one must exist:
    // a real, quiet gap spanning fewer than two whole buckets is rejected for lack of evidence rather
    // than falsely admitted (plan §0.1 — the third round in a row a range boundary, not the mechanism,
    // was the actual defect; this one is adversarially re-verified by execution, not just reasoned).
    if (entryIdx - exitIdx < 2) continue;
    let quiet = true;
    for (let i = exitIdx + 1; i < entryIdx; i++) {
      // Strict `=== false`, matching this file's own hardened convention (see cribActExt above): an
      // unobserved minute must never pass as evidence the bed was empty.
      if (cribActExt[i] !== false) { quiet = false; break; }
    }
    if (quiet) episodes.push({ start: exitIdx, end: entryIdx }); // inclusive both ends — the child is
    // "up" from the moment they leave to the moment they're back.
  }
  return episodes;
}

// --- the inference itself ---

// #509: is there a long, strictly quiet bed stretch between the movement-only wake and the exit the scan
// adopted? Returns the stretch [start, end, trailing] or null.
//
// The movement-only wake (A, `fromIdx`) is the start of the final awake run, so a corroborated exit that
// comes LATER than A says the child was still in (or only later left) the bed while the room was
// active. When a long, strictly quiet bed stretch sits between the two, that claim is not believable:
// the scan would have called that stretch the departure had an `out_of_bed` happened to land beside it,
// and the exit that DID corroborate a later gap is typically the parent-handled cluster after the real
// exit (2026-10-05 child B: the real exit at 06:19 left no transition, the stretch 07:00-07:41 was
// quiet, and the cluster 07:42-07:51 became the wake once its own 20 quiet minutes elapsed; 2026-09-27
// child B the same, with a quiet stretch of 20 minutes or more). The conditions are the scan's own gap
// test minus its corroboration, with the stretch cut off at A (a quiet run that began before A counts
// only from A), and add no new number:
//   * `minLen` consecutive minutes CONFIRMED quiet (`=== false`): NO isolated-blip bridging. The scan
//     bridges so that one parent's arm in a dead-flat bed cannot chop a real absence; this rule VETOES a
//     departure, which needs the stricter evidence (a guard's two directions are not symmetric, #342).
//     Measured: bridging discards the right exit on 2026-10-03 child A (prod), whose 20-minute stretch
//     only exists by bridging four lone minutes at 0.014-0.029 (full movement, not micro-motion).
//   * at most `maxTrailing` minutes that are not confirmed quiet (active OR unobserved) between the
//     stretch and the START of the adopted gap. Counted only up to that gap, never to the end of the
//     night: a count that grows with the clock re-introduces the very clock dependence being fixed (a
//     review built that night: the veto flipped between 07:10 and 07:30); and an unobserved minute can
//     only PREVENT a veto here, never enable one.
// The stretch must lie wholly between `fromIdx` and `gapStart`.
// ⚠️ Two things this does NOT look at, both found in review (2026-10-06) and both documented in
// KNOWN-ISSUES (#618): the stretch may itself be a gap the scan corroborated and adopted at an EARLIER clock
// (the scan later drops it once more than 20 bed-active minutes follow, and the rule then falls back to A
// instead of to that exit); and a corroborated RETURN to bed after the stretch (the scan's own reversal
// guard would reject such an absence) is not consulted. Neither was measured, so neither is guessed at.
// A sibling of the first IS handled, by the caller and not here (#618, measured on 2026-10-30): when the stretch is
// the gap of an exit the settling-tail guard set aside, the caller hands that exit back instead of falling back to A
// (it reads the returned stretch's [start, end) for that).
export function quietStretchBeforeExit(cribAct, fromIdx, gapStart, minLen, maxTrailing) {
  for (let s = Math.max(fromIdx, 0); s < gapStart; s++) {
    if (cribAct[s] !== false) continue;
    let e = s;
    while (e < gapStart && cribAct[e] === false) e++;
    if (e - s >= minLen) {
      let trailing = 0;
      for (let m = e; m < gapStart; m++) if (cribAct[m] !== false) trailing++;
      if (trailing <= maxTrailing) return [s, e, trailing];
    }
    s = e - 1; // resume after this run (the loop's s++ steps onto the minute that ended it)
  }
  return null;
}

// --- #361: a night's scoring context (WHAT it was scored with), read back --------------------------------
//
// Step 1 (#808) stores, beside every night, the camera, timezone, window and rules version that produced it
// (`scoring_context`, written by scoringContextFor below). Step 2, this block, is the reading side:
// parseScoringContext turns a stored record into a context, currentScoringContext says what today's settings
// would be, and computeNight accepts a context in place of today's settings. Three callers pass one: the admin
// Recompute route's opt-in `context=stored` (#361 PR 3; routes/children.js, planning/361-scoring-context.md
// section 9), where a stored number moves only when an admin ticks "use the settings this night was saved with"
// and saves; the sleep detail page's `context=auto` (#361 PR 4a, computeNightForDisplay below), which SHOWS a
// finished night with the settings it was saved with and stores nothing; and the morning review (#361 PR 4b,
// displayContextFor below), which follows the detail page's decision. Every other compute (the nightly job,
// /sleep/live, the review's store-first) still passes none.

// `HH:MM` of what parseHm makes of a saved window time: the EFFECTIVE time, never the raw text (see
// scoringContextFor for why). One helper, so the writer and currentScoringContext cannot spell it twice.
const effectiveHm = (s) => {
  const { h, m } = parseHm(s);
  return `${pad(h)}:${pad(m)}`;
};

// The camera a night is scored from TODAY: the child's primary camera (lib/primaryCamera.js, the named one
// while it is still the child's and enabled, else the first enabled one by sort_order). One function, so a
// plain computeNight and currentScoringContext cannot resolve two different cameras.
function currentScoringCamera(childId) {
  // tieBreak 'id': this query's own tie-break before #655, kept so a child with no primary is unchanged.
  return primaryCameraRowFor(childId, { tieBreak: 'id' });
}

// THE ONE DEFINITION of "the scoring context this child's night would get if it were computed NOW": the v1
// shape step 1 stores, in step 1's key order. scoringContextFor builds the stored JSON from it (and only swaps
// in the camera the summary was actually scored from), so a stored row and this function cannot disagree, and
// the Recompute dialog's "Now:" line (scoringContextChoice, #361 PR 3) describes exactly what a plain compute uses. A plain
// computeNight still makes these reads itself (left untouched so its output stays byte-identical); the test
// "replaying with currentScoringContext reproduces a plain computeNight exactly" fails if the two ever drift.
export function currentScoringContext(childId) {
  const cfg = childSleepConfig(childId);
  const cam = currentScoringCamera(childId);
  return {
    v: 1,
    camera_id: cam ? cam.id : null,
    tz: appSettings().timezone || 'UTC',
    window: { start: effectiveHm(cfg.start), end: effectiveHm(cfg.end) },
    algo: SCORING_ALGO,
  };
}

// A stored window time: digits, a colon, digits. NOT an in-range HH:MM, on purpose (#361 plan, refinement b,
// second Codex round): parseHm does no range check and the writer stores pad(h):pad(m) of whatever it read, so
// a saved `25:00` (refused by the route's HH:MM check today, but an older install or a restored database can
// hold one) became a valid v1 context, and that night really was scored 19:30 to 01:00. A replay must accept
// it and hand it to windowBoundsUtc exactly as the original run did.
// ⚠️ Not quite "exactly what the writer can produce", and deliberately so: the writer can also emit a NEGATIVE
// part (`-5:00` from a saved `-5:00`, which only a hand-edited database can hold), and the plan treats a
// negative, a letter or an empty part as "no context". Digits it never pads (`7:5`) are accepted: parseHm reads
// them exactly as it reads `07:05`, so the replay is the same.
const CONTEXT_HM = /^\d+:\d+$/;
// `algo` is a short label bumped by hand (SCORING_ALGO). The bound only rejects text we never wrote.
const CONTEXT_ALGO_MAX = 64;
const CONTEXT_KEYS = ['algo', 'camera_id', 'tz', 'v', 'window'];
const CONTEXT_WINDOW_KEYS = ['end', 'start'];
const isPlainObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const hasExactlyKeys = (o, sortedKeys) => {
  const k = Object.keys(o).sort();
  return k.length === sortedKeys.length && k.every((x, i) => x === sortedKeys[i]);
};
// The same check computeNight's own window maths (tzOffsetMs) would fail on, made up front: a zone Intl
// refuses could never have scored a night (that compute would have thrown before anything was stored).
function isUsableTimeZone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// A stored `scoring_context` (its JSON string, or an already-parsed object) -> a fresh, normalised context
// object in step 1's shape and key order, or null when it is anything step 1 could not have written. NEVER
// throws: a corrupt row must read as "no usable context", for the caller to say so (plan revision 6).
// The WHOLE v1 shape is checked, not only the keys a replay reads: exactly the five keys (an extra one means
// another writer, or a future shape that must not be half-understood), `v === 1` (a number), `camera_id` a
// string or null (null = no enabled camera then, which replays as no_data), `algo` a non-empty bounded string,
// `tz` a zone Intl accepts, `window` exactly { start, end } of CONTEXT_HM text.
export function parseScoringContext(raw) {
  let c = raw;
  if (typeof raw === 'string') {
    try {
      c = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isPlainObject(c) || !hasExactlyKeys(c, CONTEXT_KEYS) || c.v !== 1) return null;
  if (c.camera_id !== null && typeof c.camera_id !== 'string') return null;
  if (typeof c.algo !== 'string' || c.algo.length === 0 || c.algo.length > CONTEXT_ALGO_MAX) return null;
  if (typeof c.tz !== 'string' || !isUsableTimeZone(c.tz)) return null;
  const w = c.window;
  if (!isPlainObject(w) || !hasExactlyKeys(w, CONTEXT_WINDOW_KEYS)) return null;
  if (typeof w.start !== 'string' || typeof w.end !== 'string') return null;
  if (!CONTEXT_HM.test(w.start) || !CONTEXT_HM.test(w.end)) return null;
  return { v: 1, camera_id: c.camera_id, tz: c.tz, window: { start: w.start, end: w.end }, algo: c.algo };
}

// The camera a context names, looked up DIRECTLY by id: any owner, enabled or not. Deliberately NOT
// primaryCameraRowFor, which answers "which camera would score this child today" (enabled cameras of this
// child only): the cases a replay exists for are exactly the ones that rule now refuses (#361: the camera was
// disabled, moved to another child, demoted by a new primary, or dragged down the tile order).
const contextCameraStmt = db.prepare('SELECT id, name FROM cameras WHERE id = ?');

// #700: the child's EARLIER stored nights with a departure candidate, newest first (see LEAD_FACTOR, HOW THE
// HISTORY LEARNS). `night_date < ?` is the causal bound: never this night's own row, never a later one.
// `departure_at` is the exit the scan would have taken without the rule: the skipped one when there was one
// (`wake_unconfirmed_at`), else the stored wake. `status = 'ok'` and "a candidate exists" because a night with
// neither a wake nor a skipped exit says nothing about when this child gets up, and an `empty` or `no_data` night
// says nothing either: they are left out rather than counted as zero, so they can never dilute the history.
// HISTORY_SCAN_ROWS of them, because the window-end match below can leave some out.
const priorDeparturesStmt = db.prepare(
  `SELECT window_end, COALESCE(wake_unconfirmed_at, wake_at) AS departure_at FROM sleep_nights
    WHERE child_id = ? AND night_date < ? AND status = 'ok'
      AND (wake_unconfirmed_at IS NOT NULL OR wake_at IS NOT NULL)
    ORDER BY night_date DESC LIMIT ?`
);
let priorWakeLeadReads = 0;
// Test seam ONLY (sleep-early-exit-lead.test.js), like transcoder.js's startChainCountForTest: how many times the
// history above has been read, so a test can prove an ordinary night (no exit early enough to trip the rule)
// and a night in progress never read it, and a night with several early exits reads it once.
export function priorWakeLeadReadsForTest() {
  return priorWakeLeadReads;
}

// The lead (minutes) above which an exit is skipped for this child's night, or null when the child has too little
// matching history for the rule to apply at all (HISTORY_MIN_NIGHTS). Read at most once per computeNight.
//
// Each lead is that row's OWN window_end minus its departure candidate, the candidate truncated to its minute like
// this night's exit (a stored wake already is; a skipped exit's time carries seconds), and a row counts only when
// its window_end shows the same local HH:MM in `tz` as this night's (`windowEndMs`): THE WINDOW-END MATCH in
// LEAD_FACTOR's comment. The newest HISTORY_MAX_NIGHTS matching rows are used, so the cap applies after the match.
function earlyExitThresholdMin(childId, nightDate, tz, windowEndMs) {
  priorWakeLeadReads++;
  // NaN for an unparseable time, which the finite check below leaves out. Never called with NULL: the query only
  // returns rows that have a candidate, and window_end is NOT NULL.
  const utcMs = (s) => new Date(`${s.replace(' ', 'T')}Z`).getTime();
  const localHm = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
  const endHm = localHm.format(new Date(windowEndMs));
  const leads = [];
  for (const r of priorDeparturesStmt.all(childId, nightDate, HISTORY_SCAN_ROWS)) {
    const endMs = utcMs(r.window_end);
    const lead = (endMs - Math.floor(utcMs(r.departure_at) / 60000) * 60000) / 60000;
    // A row whose times do not parse (never written by upsertNight; a hand-edited database) is left out, so it
    // can only take the child below the minimum, never produce a threshold that is not a number. Checked before
    // the match, because Intl throws on an invalid date.
    if (!Number.isFinite(lead)) continue;
    if (localHm.format(new Date(endMs)) !== endHm) continue;
    leads.push(lead);
    if (leads.length === HISTORY_MAX_NIGHTS) break;
  }
  if (leads.length < HISTORY_MIN_NIGHTS) return null;
  // The rows arrive newest first, not in lead order, so the sort is what makes the index a percentile.
  leads.sort((a, b) => a - b);
  // Nearest rank: the element at index floor(0.75 n), which is always inside the list (0.75 n < n).
  const p75 = leads[Math.floor(0.75 * leads.length)];
  return LEAD_FACTOR * Math.max(p75, LEAD_FLOOR_MIN);
}

// ★ THE NIGHT'S STORED FACTS: `stir_minutes` and `summary_facts` (sleep score plan, phase 1a).
//
// WHY THEY ARE STORED NOW, before anything reads them: both are worked out from the per-minute samples, and those
// are deleted after 30 days (RETENTION_DAYS, activityTracker.js). A later sleep score and night summary need them
// for nights older than that, so they are saved with the night. A night stored before these columns existed has
// NULL in both and cannot be given them afterwards: there is no backfill, because the minutes are gone.
//
// `stir_minutes`: how many minutes of the sleep span had IN-BED movement without being part of a counted wake.
// The exact rule is beside the loop that counts it (computeNightPass, "STIR MINUTES").
//
// `summary_facts`: a small versioned JSON string, the SAME text on a fresh compute and on the stored row (so a
// reader never has to ask which of the two it was handed; parseSummaryFacts reads either):
//   { v: 1,
//     climate: { temp_min, temp_max },            degrees C, each null when the night had no temperature reading
//     sleep: { wakes: [{ start_at, minutes }],    the COUNTED wakes, so wakes.length === wake_count
//              room_activity_wakes } }            how many of those had movement outside the bed around them
// `sleep` is null on a night with no measured sleep (a detector-`empty` night, and a night a parent marked "no one
// was in the bed": sleepReviews.js asNobodyInBed); `climate` is a measurement of the room and is kept either way.
// The whole value is null on a night that was not scored (`off`, `no_data`, `no_sleep`).
//
// Neither changes how a night is scored: no onset, wake, minute count or status reads them, so SCORING_ALGO is
// not bumped for them.
const SUMMARY_FACTS_VERSION = 1;
// A counted wake "has room activity" when movement outside the bed was seen within this many minutes of it,
// either side. 3 is the margin the sleep detail page already uses to line a wake up with an alert or a clip
// (ALERT_MARGIN_MS in frontend/src/pages/SleepDetail.jsx: a wake run is trimmed to its active minutes, and what
// goes with it can start just before or end just after). The backend had no such constant, so it is named here
// with the same value, to keep the stored count in step with what the page shows beside each wake. Like that
// margin it is a judgement, not a measurement: no night set it.
const ROOM_ACTIVITY_WAKE_MARGIN_MIN = 3;

function summaryFactsJson(climate, sleep) {
  return JSON.stringify({
    v: SUMMARY_FACTS_VERSION,
    climate: { temp_min: climate?.temp_min ?? null, temp_max: climate?.temp_max ?? null },
    sleep,
  });
}

// `summary_facts` as an object, from the stored text or a fresh compute's (the same string). Null for a night
// without one (NULL: stored before the column, or not scored), for text that does not parse, and for a version
// this code does not know: a reader must treat all three as "no facts", never guess at another shape.
export function parseSummaryFacts(raw) {
  if (typeof raw !== 'string') return null;
  let facts;
  try {
    facts = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!facts || typeof facts !== 'object' || facts.v !== SUMMARY_FACTS_VERSION) return null;
  return facts;
}

// Compute (but do not store) a child's sleep summary for the night starting on local date `nightDate`.
// Returns { status, ...metrics, timeline? } — timeline only when includeTimeline is set (for tuning).
//
// `context` (#361 step 2): a scoring context (parseScoringContext's shape, or a stored `scoring_context` JSON
// string, which is parsed the same way). Omitted or null: today's behaviour, byte for byte (the golden tests in
// scoring-context.test.js and scoring-context-replay.test.js), and no `scoring` key. Given: the timezone, the
// window and the scored camera come from the context instead of today's settings, and the result gains
// `scoring: { source: 'stored', algo, current_algo, algo_differs, problem }`. A context that does not parse
// THROWS: a caller handing over garbage must find out, not get today's settings silently, which is the very
// behaviour #361 is about. What a context does NOT replay (each also stated where it applies below):
//   - the RULES: one implementation runs, today's. `algo_differs` says the saved numbers came from other rules
//     than the ones this compute used (plan revision 1: settings are replayable, rules are not);
//   - `cfg.track`: tracking off still returns `off` first, whatever the context says (plan refinement a);
//   - `cams` (room climate, the alert list) and the wake clips: today's, as context rather than a score;
//   - who owned the camera when: samples and transitions are read by camera id and time (revision 7).
// The window bounds are rebuilt from the stored zone and window against `nightDate` exactly as the original run
// built them (refinement c), never read from the saved row. ⚠️ KNOWN LIMIT: `nightDate` is a local date key; if
// the timezone has changed since, the caller's key is replayed in the STORED zone, which is the right night for
// a key taken from the stored row and may not be for a key derived under today's zone.
//
// #917: the result also carries `wake_at_sensor` and `sensor_rejects`, the ESPHome sensor SHADOW (addSensorShadow,
// below). Null unless the night is completed and the child has heart-rate or breathing-rate rows; they change nothing
// else in the result, and nothing reads them for any wake, figure, push or alert.
export function computeNight(childId, nightDate, { includeTimeline = false, context = null } = {}) {
  // ONE clock for the night and its shadow (#917): `Date.now()` is read here once and both passes use it, so the two
  // can never see a different "now" (a minute boundary between them would hand the shadow one more minute of evidence).
  const run = { nowMs: Date.now(), sensor: null };
  const night = computeNightPass(childId, nightDate, { includeTimeline, context }, run);
  addSensorShadow(childId, nightDate, context, run, night);
  return night;
}

// ★ #917 (follow-up to #506): THE ESPHOME SENSOR SHADOW. Owner decision 2026-10-31: run the sensor rule (lib/
// sleepSensor.js, SENSOR_REJECT_MIN_VITALS: a camera exit with a person's vital signs at the bed in at least 6 of the
// 10 minutes after it is not a departure) as a SECOND pass of this night, and keep only its wake, as
// `wake_at_sensor`, with `sensor_rejects`, how many distinct camera exits the rule rejected. The real night, `night`,
// is built first and is never read back or changed except for those two keys, which `base` puts in every result as
// null. Why it is not allowed to act: an adult at the bed right after a real exit has the same vital signs, and the
// rule then moves a real wake 56-91 minutes later (plan review, verified; KNOWN-ISSUES.md). So it is evidence only,
// stored beside each night so that it outlives the raw readings' retention (docs/esphome.md says how to read it).
//
// WHEN IT RUNS: only on a COMPLETED night (a night in progress has no departure scan at all) whose pass reached the
// analysis (`run.originMs` is set: not `off`, not a night with no camera), and only when the child has heart-rate or
// breathing-rate rows in the night's span (sensorMinutesFor returns null otherwise: no second pass, both keys null, the
// night exactly as before; the cost is one entity query plus a primary-key range query per heart-rate, breathing-rate
// or distance entity, and nothing more for an install without ESPHome). Then exactly ONCE: the pass below is the inner
// function, not computeNight, so it cannot recurse, and it never builds a timeline (the wake is decided before the
// timeline is drawn), whatever the caller asked for. It runs with the SAME clock (`run.nowMs`) and the SAME `context`
// as the real night, and its sensor minutes start at the real pass's own minute origin and end at its own evidence
// cutoff (`run.originMs`, `run.cutoffMs`), so the rule reads exactly the minutes the camera side reads.
//
// WHAT IS STORED, AND WHAT NULL MEANS (code review of #917, Opus): both keys are set only when the shadow ran AND the
// sensor had at least one known minute (vital signs or a reading of none) in the ten minutes after at least one exit
// the rule could have changed (a candidate: see `readable` in the departure scan). Then `wake_at_sensor` is the
// shadow's `wake_at` when it scored the night `ok` (else null), and `sensor_rejects` the candidates the rule alone set
// aside, 0 meaning "the sensor read those minutes and set nothing aside". Both NULL means no sensor data at the exits:
// no heart-rate or breathing-rate rows in the night's span, or rows only at other times (a sensor switched on at
// bedtime and off at 20:00 has nothing to say at 06:30, and must not read as agreeing with the camera). A weak
// sensor's zeros are known minutes, so such a night is stored, but it can only ever fail to reject.
//
// ⚠️ NEVER ALLOWED TO BREAK THE REAL NIGHT (#917 plan review): the read and the pass are each wrapped, and any error
// leaves both keys null and logs one fixed sentence, never the error's own text (which can carry a child's id or a
// device's name). The real result was already complete before either ran. "No sensor rows" is not an error and logs
// nothing: it is the normal state of an install without ESPHome.
// ⚠️ #700's history counter (priorWakeLeadReads) is restored after the shadow, so the shadow's own reads of the
// history never count: the counter keeps meaning "reads by the real night", which its tests pin.
//
// What the shadow pass does differently, and nothing else: see `sensorRejects` in the departure scan.
let sensorShadowPasses = 0;
// Test seams ONLY, like priorWakeLeadReadsForTest: how many shadow passes have run (so a test proves it runs once, and
// never without sensor data or on a night in progress), and a switch that makes the next shadow pass throw (so a test
// proves a failing pass leaves the real night alone; a real failure there cannot be provoked from outside).
export function sensorShadowPassesForTest() {
  return sensorShadowPasses;
}
let failNextShadowPass = false;
export function failNextSensorShadowPassForTest() {
  failNextShadowPass = true;
}
function addSensorShadow(childId, nightDate, context, run, night) {
  if (night.in_progress || run.originMs === undefined) return;
  let minutes;
  try {
    minutes = sensorMinutesFor(childId, run.originMs, run.cutoffMs, { nowMs: run.nowMs });
  } catch {
    logger.warn('[sleep] sensor shadow skipped: the sensor readings could not be read');
    return;
  }
  if (!minutes) return;
  const historyReads = priorWakeLeadReads;
  try {
    sensorShadowPasses++;
    if (failNextShadowPass) {
      failNextShadowPass = false;
      throw new Error('test fault');
    }
    const shadowRun = { nowMs: run.nowMs, sensor: { minutes, rejected: new Set(), readable: false } };
    const shadow = computeNightPass(childId, nightDate, { includeTimeline: false, context }, shadowRun);
    if (shadowRun.sensor.readable) {
      night.wake_at_sensor = shadow.status === 'ok' ? shadow.wake_at : null;
      night.sensor_rejects = shadowRun.sensor.rejected.size;
    }
  } catch {
    logger.warn('[sleep] sensor shadow skipped: the second pass failed');
  } finally {
    priorWakeLeadReads = historyReads;
  }
}

// The night itself (computeNight's whole contract above), once. `run` is { nowMs, sensor } from computeNight: the clock
// both passes share, and the shadow's sensor minutes (null on the real pass, which therefore runs exactly as before
// #917). The pass writes `run.originMs` and `run.cutoffMs` (its minute origin and evidence cutoff) once it has them.
function computeNightPass(childId, nightDate, { includeTimeline = false, context = null }, run) {
  const ctx = context == null ? null : parseScoringContext(context);
  if (context != null && !ctx) {
    throw new TypeError('computeNight: `context` is not a valid scoring context (see parseScoringContext)');
  }
  const tz = ctx ? ctx.tz : appSettings().timezone || 'UTC';
  const cfg = childSleepConfig(childId);
  const win = ctx ? ctx.window : cfg;
  const { startUtc, endUtc } = windowBoundsUtc(nightDate, tz, win.start, win.end);
  const startSql = toSqlUtc(startUtc);
  const endSql = toSqlUtc(endUtc);

  // In-progress night: the window is still open. Cap the analysis at "now" so a morning wake that's
  // happening right now resolves to a real wake time, instead of the not-yet-elapsed minutes reading as
  // quiet (= "still asleep"). A completed night uses the full window unchanged.
  // The clock is computeNight's, read once there for both passes (#917).
  const nowMs = run.nowMs;
  const inProgress = nowMs >= startUtc.getTime() && nowMs < endUtc.getTime();
  const effEndMs = inProgress ? nowMs : endUtc.getTime();
  const asOfSql = toSqlUtc(new Date(effEndMs));

  // TWO camera sets, and the split is deliberate.
  //
  // `cams` — every camera the child has. Used only for CONTEXT: room climate, and the alert list on the
  // detail view. Both are things where more cameras genuinely means more information, and neither can
  // move a reported time.
  //
  // `scoreCams` — the ONE camera the night is actually SCORED from: the child's primary camera, chosen
  // by lib/primaryCamera.js. That is the camera an admin named in the child's settings (#655) while it is
  // still assigned to this child and enabled; otherwise (and for every child with no choice made, the
  // default) the enabled one with the lowest sort_order, the order of the Live tiles, ties broken by id
  // as this query always has. Motion, sound and bed transitions all come from it and nothing else.
  //
  // Why it can be named (#655): with sort_order alone, dragging a tile on the Live page silently changed
  // which camera a stored night came from. ⚠️ This is read on EVERY compute, so changing the primary
  // re-scores any night that is computed again, not only new ones: the nightly job's re-store of the
  // last completed night (until ~3h after its window), storeNightBeforeCorrection, the admin Recompute
  // button, and every fresh read (/sleep/live, and the detail page and the morning review except where the
  // exception below applies). A stored row that is
  // never re-stored keeps the numbers of the camera it was scored from. Since #361 the stored row records
  // that camera's id in `scoring_context` (see scoringContextFor), and a caller can hand that record back as
  // `context` to score from the same camera again (below). Three do: the admin Recompute's opt-in (#361 PR 3),
  // the sleep detail page for a finished night whose saved settings differ from today's (#361 PR 4a,
  // computeNightForDisplay), and the morning review for the same nights (#361 PR 4b, displayContextFor); the
  // nightly job does not, so it still resolves the camera afresh. Rows stored before #361 have no record (NULL).
  //
  // Why one and not all (owner's call, 2026-08-29): the old code ORed every camera's timeline together,
  // so a minute counted as active if ANY camera saw something. That is not the conservative choice it
  // looks like — it means the NOISIEST camera decides the night. A second camera pointed at the doorway,
  // or one with a wider detect_zone, silently drags bedtime later and manufactures wake-ups, with
  // nothing in the UI saying which camera caused it. The README's per-camera advice ("draw the bed zone
  // so it comfortably contains the child") is per-camera advice that a merge quietly defeats, and a
  // night that comes out wrong becomes unexplainable. Secondary cameras keep streaming, alerting,
  // recording and everything else — they are supported, just not analysed.
  //
  // NB this also fixes a quieter bug: the old query filtered nothing at all, so a DISABLED camera's
  // historical samples were still being merged into the analysis.
  //
  // ⚠️ With a `context` (#361), `cams` STAYS today's on purpose: climate and the alert list cannot move a
  // reported time, and the cameras the child has now are the ones whose readings a person can check. A
  // replay's climate can therefore differ from the stored night's (KNOWN LIMIT, pinned by the test "known
  // limit: climate still comes from the child's cameras today").
  const cams = db.prepare('SELECT id FROM cameras WHERE child_id = ?').all(childId).map((c) => c.id);
  // The scored camera. With no context, today's primary (currentScoringCamera). With one, the camera it names
  // and nothing else (#361 plan, PR 2):
  //   - `camera_id: null` means the night had no enabled camera, so it replays faithfully as no_data;
  //   - a camera that no longer exists is no_data with `scoring.problem = 'camera_deleted'`, NEVER a quiet
  //     fallback to today's primary: that would report another camera's night as this one's replay, the
  //     silent substitution #361 exists to end (design section 4, "never fall back silently").
  // ⚠️ KNOWN LIMIT (plan revision 7): samples and bed transitions below are selected by camera id and time, not
  // by who owned the camera at that time, and no ownership-at-time record exists. A context camera that moved to
  // another child INSIDE the span this night reads (window start - 3 h to window end + 3 h) replays with what it
  // saw in its new room after the move; one that moved after the span replays correctly. Pinned by the test
  // "known limit: a camera that moved to another child within the night's span".
  let mainCam;
  let cameraProblem = null;
  if (!ctx) {
    mainCam = currentScoringCamera(childId);
  } else if (ctx.camera_id === null) {
    mainCam = null;
  } else {
    mainCam = contextCameraStmt.get(ctx.camera_id) || null;
    if (!mainCam) cameraProblem = 'camera_deleted';
  }
  const scoreCams = mainCam ? [mainCam.id] : [];
  // Room climate over the window so far — present on every non-off status (independent of whether we
  // detected sleep). The bigger per-5-min series only when a timeline is asked for (the detail view).
  // Deliberately ALL cameras: nightClimate AVERAGES its sensors, and an average cannot be dragged the
  // way an OR can, so two sensors in one room is strictly better information than one.
  const climate = nightClimate(cams, startSql, asOfSql, { includeSeries: includeTimeline });
  const base = {
    night_date: nightDate,
    window_start: startSql,
    window_end: endSql,
    in_progress: inProgress,
    as_of: asOfSql,
    // Which camera these numbers came from. Surfaced so a night that looks wrong can be traced to the
    // camera that produced it — a silent choice is what makes a wrong night unexplainable.
    analysis_camera_id: mainCam ? mainCam.id : null,
    analysis_camera_name: mainCam ? mainCam.name : null,
    onset_at: null,
    wake_at: null,
    // ⚠️ MUST stay here, not only on `out` below. Six early returns (off, three no_data, no_sleep,
    // empty) hand back `base` without ever reaching `out`, and upsertNight binds @in_bed_at as a
    // named parameter — better-sqlite3 throws "Missing named parameter" for an absent key, so without
    // this default storing any non-'ok' night crashes. Found in plan review (2026-09-25), reproduced
    // before any code was written; see the no_data/off round-trip test in morning-review.test.js.
    in_bed_at: null,
    onset_at_shadow: null,
    wake_at_shadow: null,
    onset_at_algo: null,
    wake_at_algo: null,
    asleep_minutes: null,
    awake_minutes: null,
    unknown_minutes: null,
    wake_count: null,
    longest_stretch_minutes: null,
    coverage_minutes: 0,
    // #700: the out_of_bed the lead test skipped as far earlier than this child gets up, where the skip changed
    // the night (see `noteFlag` in the scan), as `{ at, lead_min, threshold_min }` (the earliest one, `at` exactly
    // as stored), else null. In `base` so every return has the key; only a scored (`ok`) night can carry a value
    // (an `empty` night has no wake to doubt). ADDED to the response shape. Only `at` is stored, as
    // `sleep_nights.wake_unconfirmed_at` (bound by computeAndStoreNight, never a key of this object), because it
    // is that night's departure candidate in later nights' history; the object itself is not in the scoring
    // context, the push text or the morning review's `computed`.
    wake_unconfirmed: null,
    // #904: how many minutes of the night's measured span had their sound ignored by the faulty-microphone guard
    // (lib/micGuard.js; set on the `ok` return, where it says exactly which span). ADDED to the response shape.
    // Null on every other status, like awake_minutes: an `off`, `no_data`, `no_sleep` or `empty` night has no span
    // to count over, and an `empty` night can never have a discounted minute in it (the never-empty rule below).
    // Not a sleep_nights column, so the child's card, the stored-night lists and the morning push never carry it.
    sound_discounted_minutes: null,
    // #917: the ESPHome sensor SHADOW (addSensorShadow, above computeNightPass): the wake a second pass with the sensor
    // rule would have reported, and how many distinct camera exits that rule rejected. Null here, on every status and
    // on both passes; computeNight sets them on the real result only, and only when the shadow ran. ADDED to the
    // response shape (after `sound_discounted_minutes`, as #904 added its key): every older key keeps its value and its
    // order, which the A/B on both databases checked with the two keys removed (apart from `scoring.current_algo` in a
    // stored-context replay, '5' to '6': the SCORING_ALGO bump). Stored as `sleep_nights.wake_at_sensor` and
    // `sensor_rejects` (upsertNight binds them from this object). Nothing reads them for a wake, figure, push or alert.
    wake_at_sensor: null,
    sensor_rejects: null,
    // The night's stored facts (see "THE NIGHT'S STORED FACTS" above computeNight). ADDED to the response shape,
    // after the #917 keys as #917 added its own: every older key keeps its value and its order. In `base` for the
    // reason `in_bed_at` is: upsertNight binds both as named parameters, so every status must carry the keys.
    // `stir_minutes` is set on an `ok` night only; `summary_facts` on an `ok` and an `empty` one.
    stir_minutes: null,
    summary_facts: null,
    climate,
    // #361: present ONLY when a context was passed, so a plain compute's output keeps its exact shape (every
    // API response is built from it). In `base`, so every return below carries it, early ones included.
    // `source` is 'stored' because the only contexts there are come from stored rows. `problem` reports a
    // context camera that no longer exists on EVERY status, `off` included: the camera is looked up before the
    // `off` return, just as a plain compute resolves (and reports, as analysis_camera_id) its camera on an off
    // night. The status itself keeps today's precedence (`off` first).
    ...(ctx
      ? {
          scoring: {
            source: 'stored',
            algo: ctx.algo,
            current_algo: SCORING_ALGO,
            algo_differs: ctx.algo !== SCORING_ALGO,
            problem: cameraProblem,
          },
        }
      : {}),
  };
  // `cfg.track` is today's even with a context (plan refinement a): a child whose tracking is off now reports
  // `off`, whatever camera the context names, as a plain compute does.
  if (!cfg.track) return { ...base, status: 'off' };
  if (scoreCams.length === 0) return { ...base, status: 'no_data' };

  const placeholders = scoreCams.map(() => '?').join(',');

  // The timeline runs from ONSET_LOOKBEHIND_MS before the window opens, so a child who went down early
  // is measured from when they actually fell asleep rather than from the window edge. Index 0 is that
  // earlier origin; `preMin` is the index at which the configured window actually starts. Everything
  // user-facing (coverage, the window bounds we report) still keys off the WINDOW, not this origin.
  const analysisStartUtc = new Date(startUtc.getTime() - ONSET_LOOKBEHIND_MS);
  const analysisStartSql = toSqlUtc(analysisStartUtc);
  const preMin = Math.round(ONSET_LOOKBEHIND_MS / 60000);
  const winMin = Math.max(0, Math.floor((effEndMs - startUtc.getTime()) / 60000));
  if (winMin === 0) return { ...base, status: 'no_data' };
  const totalMin = preMin + winMin;

  // `sound_p75` is read for the faulty-microphone guard only (#904, below); nothing else here uses it.
  const rows = db
    .prepare(
      `SELECT bucket_start AS t, motion_level, motion_peak, sound_peak, sound_p75, motion_out_peak, motion_frames FROM activity_samples
         WHERE camera_id IN (${placeholders}) AND bucket_start >= ? AND bucket_start < ?`
    )
    .all(...scoreCams, analysisStartSql, asOfSql);

  // Per-minute state over the whole timeline: null = not watched (no row, or only rows with no video —
  // see motionSeen), false = quiet, true = active. A minute is active if the main camera saw in-bed
  // movement, a clear noise, OR movement outside the bed (someone in the room / the child out of bed).
  // outAt[] marks the outside-bed minutes so the timeline can surface them as room activity distinct
  // from stirring in the bed.
  //
  // One camera, so one row per minute and nothing to combine. This used to OR across cameras; that OR
  // is exactly how a second camera could add activity the child never produced (see scoreCams above).
  const state = new Array(totalMin).fill(null);
  const outAt = new Array(totalMin).fill(false);
  // The two channels kept apart as well as combined: the onset search below has to ask "did anything
  // actually MOVE in this room", which `state` alone can no longer answer once sound has folded into it.
  const motionAt = new Array(totalMin).fill(false); // real movement seen by a camera (in the bed or not)
  const nonBlipMotionAt = new Array(totalMin).fill(false); // any moving watched row that is not a faint in-bed blip
  const soundAt = new Array(totalMin).fill(false); // a clear noise, wherever in the house it came from
  const idxOf = (t) => Math.round((new Date(t.replace(' ', 'T') + 'Z').getTime() - analysisStartUtc.getTime()) / 60000);
  // Moved up from further down in this function (issue #352's metrics extension needs it earlier than
  // the rest of the output-construction code that originally motivated it).
  const minuteTime = (i) => toSqlUtc(new Date(analysisStartUtc.getTime() + i * 60000));

  // ★ #904 — THE FAULTY-MICROPHONE GUARD. Which minutes' SOUND the whole analysis below ignores, decided ONCE,
  // before anything is classified. The rule, the measurements behind its four numbers and what they mean for
  // other houses are in lib/micGuard.js; this is only the wiring.
  //
  // ONE PASS OVER THE WHOLE TIMELINE, and the order is load-bearing. A window is 8 hours, so whether a minute
  // inside the configured window is discounted can depend on minutes AFTER it (the morning the departure scan
  // and the metrics extension read): a fault from 03:00 to 10:00 fills an 8-hour window only once its
  // post-window half is counted. The extension's own rows (extraRows, further down) are fetched only after onset
  // and the departure are known, and onset itself depends on this discount, so they cannot be what decides it.
  // Instead the post-window minutes are read HERE, up to the same evidence cutoff the departure scan uses (#350:
  // never past "now", at most WAKE_LOOKAHEAD_MS after the window), which is the furthest the extension can ever
  // reach (its metricsEnd is capped at totalMinExt, which is this same cutoff). The main loop, the onset view and
  // the extension then all read this one array, so a minute cannot be discounted in one place and not another.
  // It is also the timeline Phase 0 measured on (3 hours before the window to 3 hours after it).
  //
  // ⚠️ THE ONE EXCEPTION TO "STATUS IS DECIDED FROM WINDOW-BOUNDED DATA" (issue #352, see the empty-bed check):
  // through the discount, post-window sound can now change how in-window minutes read. It can only turn
  // sound-active minutes quiet, but WHICH minutes it turns quiet can change in EITHER direction until the night's
  // evidence is final (3 hours after the window). More evidence adds windows, which can only add discounted
  // minutes; but a minute already inside the timeline can still be waiting for its row (the last index is usually
  // the minute in progress, and a row is written only after its minute closes), and a missing row counts as
  // unwatched, outside a window's share. When it arrives quiet, the share falls: 280 spike-only minutes with 79
  // unwatched and that last minute missing qualify at 280/400, and with it present and quiet (280/401) they do not,
  // so 280 discounted minutes become 0 (found by the #904 review, round 2). So between the nightly job's provisional
  // passes a `no_sleep` night can become `ok`, and, rarely, an `ok` kept from `empty` only by the never-empty rule
  // can later become `empty`; a night in progress can change its mind either way. Once the evidence is final, the
  // answer is fixed. Pinned by the #904 test "a fault that qualifies only through the post-window minutes".
  //
  // An in-progress night has no lookahead and no post-window minutes: its timeline ends now, so it gets no
  // discount until 480 minutes of it exist (micGuard.js WINDOW_MIN, cost (a)). A completed night whose window is
  // under 120 minutes never gets one (preMin + window + at most 180 stays under 480: cost (a')).
  //
  // Hoisted, unchanged, from the transitions read and the departure scan further down, which still use them: the
  // lookahead, and issue #350's evidence cutoff (see the departure scan for why it is bounded by `nowMs`).
  const lookahead = inProgress ? 0 : WAKE_LOOKAHEAD_MS;
  const txEndSql = toSqlUtc(new Date(endUtc.getTime() + lookahead));
  const evidenceCutoffMs = Math.min(nowMs, endUtc.getTime() + lookahead);
  // #917: handed back to computeNight, so the sensor shadow's minutes start at THIS origin (index i is the same minute
  // as cribActExt[i] and txIdx) and end at THIS cutoff, never re-derived from the result's text times.
  run.originMs = analysisStartUtc.getTime();
  run.cutoffMs = evidenceCutoffMs;
  const evidenceEndMin = inProgress
    ? totalMin
    : Math.max(totalMin, Math.round((evidenceCutoffMs - analysisStartUtc.getTime()) / 60000));
  motionAt.length = evidenceEndMin;
  motionAt.fill(false, totalMin);
  // #1159: the 104 alert clips from one house supported cry as a witness; other houses may miss a
  // cry when clips are off or an alert does not fire, in which case movement alone remains the witness.
  // Query the scored camera and full measured span once; floor event seconds into the UTC minute bucket.
  const cryAt = new Array(evidenceEndMin).fill(false);
  if (db.prepare("SELECT classify_alert_audio FROM settings WHERE id = 'app'").get()?.classify_alert_audio !== 0) {
    const alerts = db.prepare(`SELECT created_at FROM detection_events
      WHERE camera_id = ? AND type = 'sound' AND audio_label = 'cry'
        AND created_at >= ? AND created_at < ?`).all(scoreCams[0], analysisStartSql, txEndSql);
    for (const { created_at } of alerts) {
      const i = Math.floor((new Date(created_at.replace(' ', 'T') + 'Z').getTime() - analysisStartUtc.getTime()) / 60000);
      if (i >= 0 && i < cryAt.length) cryAt[i] = true;
    }
  }
  // The post-window rows, from the window end (asOfSql, the main query's exclusive end, so the two never share a
  // row) to the lookahead, as the departure scan reads them; a minute past the cutoff is dropped by index below.
  const postRows = evidenceEndMin > totalMin
    ? db
      .prepare(
        `SELECT bucket_start AS t, sound_peak, sound_p75, motion_peak, motion_out_peak, motion_frames FROM activity_samples
           WHERE camera_id IN (${placeholders}) AND bucket_start >= ? AND bucket_start < ?`
      )
      .all(...scoreCams, asOfSql, txEndSql)
    : [];
  // Per minute: null when no row in it was WATCHED (motionSeen, the rule every reader in this file uses, so an
  // unwatched minute counts neither as spike-only nor as quiet in a window's share), else whether a watched row was
  // loud in spikes only and whether one was loud with a raised p75 (a real sound). Two rows for one minute are real
  // (see the OR-merge note in the departure scan), so a minute is spike-only only when it has a loud spike-only row
  // and NO loud real one: a real sound in either row keeps the minute's sound, the safe direction.
  const soundSeen = new Array(evidenceEndMin).fill(null);
  const noteSound = (r, i) => {
    if (!motionSeen(r)) return;
    const m = soundSeen[i] || (soundSeen[i] = { spike: false, real: false });
    if (!(r.sound_peak != null && r.sound_peak > SOUND_ACTIVE)) return;
    if (isSpikeOnlyMinute({ soundPeak: r.sound_peak, soundP75: r.sound_p75 }, SOUND_ACTIVE)) m.spike = true;
    else m.real = true;
  };
  // The same index ranges the two classifying loops keep: [0, totalMin) for the main loop's rows, and from
  // totalMin to the cutoff for the extension's (which stops at its own metricsEnd, never later than the cutoff).
  for (const r of rows) { const i = idxOf(r.t); if (i >= 0 && i < totalMin) noteSound(r, i); }
  for (const r of postRows) {
    const i = idxOf(r.t);
    if (i < totalMin || i >= evidenceEndMin) continue;
    noteSound(r, i);
    if (motionSeen(r) && ((r.motion_peak != null && r.motion_peak > MOTION_ACTIVE) ||
      (r.motion_out_peak != null && r.motion_out_peak > MOTION_OUT_ACTIVE))) motionAt[i] = true;
  }
  const soundDiscounted = discountedMinutes(soundSeen.map((m) => m && { spikeOnly: m.spike && !m.real }));
  // Does this row's SOUND count? Over SOUND_ACTIVE and not discounted. The one definition every sound reader below
  // uses: the main loop's `heard` (which feeds the onset view) and isActiveRow (which feeds `state`, so the wake
  // runs, the metrics, the timeline, and the metrics extension). `i` is the row's minute index; every caller passes
  // it (a missing one reads `undefined`, which would quietly let the sound count again: the #904 extension test
  // fails if the extension's call drops it).
  const soundCounts = (r, i) => r.sound_peak != null && r.sound_peak > SOUND_ACTIVE && !soundDiscounted[i];
  // #1159 rule E: +-2 minutes on 14 staging nights changed a restless night from 242 to 435
  // asleep minutes without moving onset or wake. One house measured it; elsewhere a missed cry
  // falls back to movement and a false cry keeps the previous sound-active behaviour for that minute.
  const nearEvidence = (i) => {
    for (let j = Math.max(0, i - ONSET_SOUND_MOTION_WITHIN_MIN);
      j <= Math.min(cryAt.length - 1, i + ONSET_SOUND_MOTION_WITHIN_MIN); j++) {
      if (motionAt[j] || cryAt[j]) return true;
    }
    return false;
  };
  // Only the put-down-anchored onset view discounts sound beside a low-mean in-bed blip.
  // nearEvidence remains the witness for wakes, the timeline, sustainedAt and #1159 metrics.
  const nearNonBlipEvidence = (i) => {
    for (let j = Math.max(0, i - ONSET_SOUND_MOTION_WITHIN_MIN);
      j <= Math.min(cryAt.length - 1, i + ONSET_SOUND_MOTION_WITHIN_MIN); j++) {
      if (nonBlipMotionAt[j] || cryAt[j]) return true;
    }
    return false;
  };
  const sustainedAt = new Array(evidenceEndMin).fill(false);
  const soundWitnessed = (i) => nearEvidence(i) || sustainedAt[i];
  // How many discounted minutes lie in [from, to): `sound_discounted_minutes`, and the never-empty rule below.
  const discountedIn = (from, to) => {
    let n = 0;
    for (let i = Math.max(0, from); i < to; i++) if (soundDiscounted[i]) n++;
    return n;
  };

  // A minute is active if the main camera saw in-bed movement, a clear noise, OR movement outside the
  // bed. Factored out (issue #352) so the post-window metrics extension below classifies a minute
  // exactly the same way the main population loop does — a future threshold change updating one site
  // and missing the other would otherwise silently make the two disagree at the window boundary.
  // Since #904 "a clear noise" is soundCounts: a sound the faulty-microphone guard discounted is not one.
  const isActiveRow = (r, i) =>
    (r.motion_peak != null && r.motion_peak > MOTION_ACTIVE) ||
    (r.motion_out_peak != null && r.motion_out_peak > MOTION_OUT_ACTIVE) ||
    soundCounts(r, i);
  // Strongest in-bed movement seen anywhere in the WINDOW — the empty-bed test below reads this.
  let maxBedPeak = 0;
  // Strongest in-bed movement per MINUTE, over the whole timeline including the lookbehind. The
  // whole-night maxBedPeak cannot answer "was the bed occupied at this candidate onset" — that needs the
  // peaks kept where they happened (see OCCUPANCY_MIN_PEAK).
  const bedPeakAt = new Array(totalMin).fill(0);
  // The same peaks with whole-picture changes left out (#1341). Read ONLY by the tests that ask "is anyone in the bed";
  // bedPeakAt keeps every reading for the stir count and the wake evidence.
  // The empty-bed test below keeps maxBedPeak too: `empty` is irreversible (it deletes the night's timelapse), and on a
  // bed zone that barely registers a child, a light over one morning pickup would be the only reading above its line.
  const occupancyPeakAt = new Array(totalMin).fill(0);
  for (const r of rows) {
    const i = idxOf(r.t);
    if (i < 0 || i >= totalMin) continue;
    // An unwatched row contributes NOTHING — not to state, and not to outAt/motionAt/soundAt/bedPeakAt/
    // maxBedPeak either (issue #508). Skipped, not merged: `activity_samples` can hold two rows for one
    // minute (see the OR-merge note in the departure scan below), and merging an unwatched twin as `null`
    // would erase a watched row's verdict (`false || null` is `null`). A minute is therefore exactly as
    // watched as its best row, and a minute with no watched row at all stays `null` (unknown).
    if (!motionSeen(r)) continue;
    const out = r.motion_out_peak != null && r.motion_out_peak > MOTION_OUT_ACTIVE;
    const moved = (r.motion_peak != null && r.motion_peak > MOTION_ACTIVE) || out;
    const heard = soundCounts(r, i);
    const active = isActiveRow(r, i);
    state[i] = state[i] === null ? active : state[i] || active;
    if (out) outAt[i] = true;
    if (moved) {
      motionAt[i] = true;
      // A quiet duplicate cannot hide a moving row; a real moving duplicate must
      // override a blip. Null mean levels on old rows are unknown, never zero.
      const blip = !out && r.motion_peak > MOTION_ACTIVE &&
        r.motion_peak <= ONSET_BLIP_MAX_PEAK && r.motion_level != null &&
        r.motion_level <= ONSET_BLIP_MAX_LEVEL;
      if (!blip) nonBlipMotionAt[i] = true;
    }
    if (heard) soundAt[i] = true;
    if (i >= preMin && r.motion_peak != null && r.motion_peak > maxBedPeak) maxBedPeak = r.motion_peak;
    if (r.motion_peak != null && r.motion_peak > bedPeakAt[i]) bedPeakAt[i] = r.motion_peak;
    if (r.motion_peak != null && !wholeFrameChange(r)) {
      if (r.motion_peak > occupancyPeakAt[i]) occupancyPeakAt[i] = r.motion_peak;
    }
  }
  // Run length uses every counted, watched sound minute, including post-window evidence. Build the
  // whole run before marking its first minute: waiting until minute 20 would lose the start of a wake.
  // The #904 faulty-microphone discount remains upstream in soundCounts.
  const heardAll = new Array(evidenceEndMin).fill(false);
  for (let i = 0; i < totalMin; i++) heardAll[i] = soundAt[i];
  for (const r of postRows) {
    const i = idxOf(r.t);
    if (i >= totalMin && i < evidenceEndMin && motionSeen(r) && soundCounts(r, i)) heardAll[i] = true;
  }
  for (let i = 0; i < evidenceEndMin;) {
    if (!heardAll[i] || nearEvidence(i)) { i++; continue; }
    let end = i + 1;
    while (end < evidenceEndMin && heardAll[end] && !nearEvidence(end)) end++;
    if (end - i >= SUSTAINED_SOUND_MIN) {
      for (let minute = i; minute < end; minute++) sustainedAt[minute] = true;
    }
    i = end;
  }
  // Coverage is a statement about the configured window ("did we watch the night"), so it counts only
  // window minutes — the lookbehind must never inflate or dilute it. "Watched" is literal since #508: a
  // row with no video (motionSeen) left state[i] null above, so it is not coverage either.
  let coverage = 0;
  for (let i = preMin; i < totalMin; i++) if (state[i] !== null) coverage++;
  const result = { ...base, coverage_minutes: coverage };
  if (coverage < winMin * MIN_COVERAGE_FRAC) return { ...result, status: 'no_data' };

  // A gap stays distinct from confirmed quiet in the witnessed view below; coverage above gates confidence.

  // Onset keeps the nearby-movement-or-cry rule: before #1159 the onset search never counted
  // unwitnessed sound, and including sustained sound moved two measured onsets five hours later.
  // Wakes and the displayed timeline use the sustained-sound exception below.
  //
  // Tri-state, matching state[]'s convention (issue #442): a minute with no sample at all stays `null`
  // rather than falling into the same `false` as a real confirmed-quiet minute — motionAt/soundAt are
  // both false either way, so without this check firstQuietRunFrom's put-down-anchored search could not
  // tell a camera outage from silence and would seed onset from inside an outage.
  // Sound beside only blips becomes confirmed-quiet coverage (=== false), not a bridged
  // minute. This onset view is also read by hasAwakening (earlier-nap guard), the
  // no-bridge fallback firstQuietRunFrom(putDown, true, false), and the second
  // transition-onset pass; all three inherit this rule.
  const activeForOnset = new Array(totalMin);
  const clearedSoundAt = new Array(totalMin).fill(0);
  for (let i = 0; i < totalMin; i++) {
    if (state[i] === null) { activeForOnset[i] = null; continue; }
    if (motionAt[i]) { activeForOnset[i] = true; continue; }
    if (!soundAt[i]) { activeForOnset[i] = false; continue; }
    activeForOnset[i] = nearNonBlipEvidence(i);
    if (!activeForOnset[i] && nearEvidence(i)) clearedSoundAt[i] = 1;
  }
  // The start-only veto left settling relabelled as a wake on 6 staging and 5 prod
  // nights in the whole-night A/B. A window inside an actual wake cannot declare onset
  // when it only qualifies because blip-adjacent sound was ignored. Vetoing overlap
  // with the unchanged wake run leaves no night with a new wake in that A/B.
  // The run may begin with the put-down's own movement (#1361): settling that goes on after a gap of 3 minutes or
  // less is still settling, the WAKE_GAP_MIN rule. Kept as measured. What it can delay is small: the part of such a
  // run after the put-down that would not be a wake by itself is at most 4 active minutes and the gaps before them.
  const activeForWake = new Array(totalMin);
  for (let i = 0; i < totalMin; i++) {
    if (state[i] === null) activeForWake[i] = null;
    else if (motionAt[i]) activeForWake[i] = true;
    else if (!soundAt[i]) activeForWake[i] = false;
    else activeForWake[i] = soundWitnessed(i);
  }
  function forEachWakeRun(activeArr, from, to, visit) {
    for (let i = from; i < to; ) {
      if (!activeArr[i]) { i++; continue; }
      let last = i, count = 0, k = i;
      while (k < to) {
        if (activeArr[k]) { last = k; count++; k++; continue; }
        let g = k;
        while (g < to && !activeArr[g]) g++;
        if (g < to && g - k <= WAKE_GAP_MIN) { k = g; continue; }
        break;
      }
      if (count >= WAKE_ACTIVE_MIN) visit(i, last);
      i = last + 1;
    }
  }
  const clearedPrefix = new Array(totalMin + 1).fill(0);
  const inWakeRunPrefix = new Array(totalMin + 1).fill(0);
  const inWakeRunAt = new Array(totalMin).fill(0);
  forEachWakeRun(activeForWake, 0, totalMin, (start, last) => {
    for (let minute = start; minute <= last; minute++) inWakeRunAt[minute] = 1;
  });
  for (let i = 0; i < totalMin; i++) {
    clearedPrefix[i + 1] = clearedPrefix[i] + clearedSoundAt[i];
    inWakeRunPrefix[i + 1] = inWakeRunPrefix[i] + inWakeRunAt[i];
  }

  // Bed transitions across the whole timeline (lookbehind included, plus a lookahead past the window end
  // for the morning exit on a completed night). Fetched once here because BOTH the early-bedtime guard
  // below and the shadow wake block further down need them. (`lookahead` and `txEndSql` are defined above,
  // hoisted for #904's faulty-microphone guard.)
  const transitions = getBedTransitions(scoreCams, analysisStartSql, txEndSql);
  const txMs = (t) => new Date(t.replace(' ', 'T') + 'Z').getTime();
  // FLOOR, not round (issue #260) — a transition carries a real second (`bed_transitions.created_at`),
  // unlike activity_samples' `:00`-only bucket_start, so rounding pushes anything at :30+ into the
  // NEXT minute: an into_bed at 19:38:31 indexed to 19:39 instead of the minute it actually happened
  // in. One-directional (round only ever pushes up), so onset landed a minute late on ~half of all
  // nights and asleep_minutes came up short by one. Matches the rule this file already states for wake
  // time ("an exit recorded at 05:09:31" is minute 05:09, not 05:10) — this was the one place that
  // didn't follow it. Every call site below already keys off txIdx rather than a hand-rolled floor
  // specifically so this single change is what fixes all of them at once (see their own comments).
  const txIdx = (t) => Math.floor((txMs(t) - analysisStartUtc.getTime()) / 60000);

  // First index starting a quiet run of >= ONSET_QUIET_MIN at or after `from` (null if none).
  //
  // `afterPutDown` selects which view of the timeline to read, and the distinction is load-bearing.
  // Discounting uncorroborated sound is only safe once a real into_bed proves the child is IN the bed:
  // then stillness plus household noise means asleep. Applied to the unanchored search it re-creates the
  // exact trap EMPTY_BED_MAX_PEAK exists for — quiet is not evidence of a child. Measured: on 2026-08-21
  // Child A's room had someone in it until ~20:00 (outside-motion peaks up to 0.98), but the ten minutes
  // before he was carried in were still and merely noisy, so discounting there declared him asleep at
  // 19:00, an hour and a half early. Anchored on the put-down, the same data gives the right answer.
  // Only a complete, bed-witnessed stir can interrupt an anchored quiet window.
  // Test the whole active run: sound beside bed motion shares its length, while a
  // cry, outside-bed motion, or an unknown flank leaves the run active.
  const bridgedStirLength = (view, start, windowStart, windowEnd) => {
    let end = start;
    while (end < windowEnd && view[end] === true) end++;
    const length = end - start;
    if (length > ONSET_BRIDGE_MAX_STIR_MIN || start <= windowStart || end >= windowEnd ||
        view[start - 1] !== false || view[end] !== false) return 0;
    let bedWitness = false;
    for (let minute = start; minute < end; minute++) {
      if (outAt[minute] || cryAt[minute]) return 0;
      if (bedPeakAt[minute] > MOTION_ACTIVE) bedWitness = true;
    }
    return bedWitness ? length : 0;
  };
  const firstQuietRunFrom = (from, afterPutDown = false, bridge = true) => {
    // Tri-state view (issue #442): `state` directly for the unanchored search, `activeForOnset` for
    // the put-down-anchored one — both null-aware. Any ACTIVE minute still disqualifies a candidate
    // run unless it is a limited stir after a put-down. Unknown minutes do NOT: requiring every
    // minute to be sampled sounded right but regressed a merely flaky camera's entire night to `status: 'no_sleep'`
    // — scattered single-minute gaps meant no ONSET_QUIET_MIN window anywhere in the night was ever
    // fully observed, even on an otherwise ordinary night (found by adversarial review of this fix's
    // first draft). Instead, a window qualifies once at least MIN_COVERAGE_FRAC of it is CONFIRMED
    // quiet — reusing the coverage ratio this file already applies to an analogous "was this span
    // sufficiently observed" question (the put-down coverage guard below), not inventing a new one. A
    // window that is mostly or entirely missing data (a real outage) still cannot qualify.
    //
    // Returns the window's FIRST CONFIRMED-quiet minute, not its first index — onset must land on real
    // evidence, never on a leading unknown minute the window average merely tolerated. This also keeps
    // the returned index compatible with the put-down guard below (`state[q] === null` must never be
    // true for an accepted q).
    const view = afterPutDown ? activeForOnset : state;
    const minConfirmed = ONSET_QUIET_MIN * MIN_COVERAGE_FRAC;
    for (let i = Math.max(0, from); i + ONSET_QUIET_MIN <= totalMin; i++) {
      if (afterPutDown && clearedPrefix[i + ONSET_QUIET_MIN] > clearedPrefix[i] &&
          inWakeRunPrefix[i + ONSET_QUIET_MIN] > inWakeRunPrefix[i]) continue;
      let confirmed = 0, firstConfirmed = -1, active = false, bridged = 0;
      for (let j = i; j < i + ONSET_QUIET_MIN; j++) {
        if (view[j] === true) {
          const length = afterPutDown && bridge ? bridgedStirLength(view, j, i, i + ONSET_QUIET_MIN) : 0;
          if (!length || (bridged += length) > ONSET_BRIDGE_MAX_PER_WINDOW) { active = true; break; }
          j += length - 1; // bridged minutes are not confirmed-quiet coverage
          continue;
        }
        if (view[j] === false) { confirmed++; if (firstConfirmed < 0) firstConfirmed = j; }
      }
      if (!active && confirmed >= minConfirmed) return firstConfirmed;
    }
    return null;
  };

  // Did the bed show any sign of being OCCUPIED in the OCCUPANCY_WITNESS_MIN minutes from `from`? A
  // sleeping child produces an occasional twitch; an empty bed produces nothing at all. See
  // OCCUPANCY_MIN_PEAK for the measured separation.
  //
  // Returns TRUE when it cannot tell — a window that runs off the end of the data (an in-progress night,
  // or a bedtime close to the morning) is not evidence of an empty bed. That is the safe direction: this
  // guard only ever REJECTS an onset, so failing open leaves today's behaviour untouched rather than
  // inventing a later bedtime from missing data.
  //
  // ⚠️ A VIDEO STALL IS NOW A GAP HERE TOO (issue #508), and that changes one real outcome, traced and
  // kept deliberately. Before #508 a stall's sound-only rows were non-null with an in-bed peak of 0, so a
  // put-down followed within 150 minutes by a stall read as "watched, and the bed never moved" and this
  // guard REJECTED the put-down's onset. Now those minutes are unknown, the loop below meets a `null`
  // and fails open, and the put-down's onset is ACCEPTED (pinned by the #508 test "a stall longer than
  // the occupancy window after a put-down"). That is the same answer a plain row outage (#442) already
  // gets, and the old rejection rested on "no movement" readings nobody took. The residual risk, named:
  // a FALSE put-down over an empty bed followed at once by a stall is no longer caught by this guard. It
  // still has to pass every other onset guard, and the stall itself is reported as unknown minutes.
  //
  // `until` (issue #669): the count stops BEFORE minute `until` (exclusive), so it runs over
  // [from, min(from + OCCUPANCY_WITNESS_MIN, until)). The only caller passes the minute of the next put-down
  // after this one's settle; see guard 3 for why. Exclusive because that minute is the next put-down's own
  // movement (or its lead-in), which is exactly the evidence that must not vouch for this one.
  // ⚠️ The default is Infinity, NOT undefined: `Math.min(x, undefined)` is NaN, `i < NaN` is false, the loop
  // never runs, and every put-down with no later one (the ordinary night) would be REJECTED.
  //
  // ⚠️ BOTH FAIL-OPEN RETURNS ARE KEPT EXACTLY AS THEY WERE, AND IN THE SAME ORDER: the end-of-timeline test
  // first, then a null minute inside the (now bounded) count. The before/after replay of every stored night
  // on both databases was measured with this order, and the 2026-09-21 nights (both children, both databases,
  // counts of 0-1) are accepted only through the data-gap fail-open at +71 minutes, which the bound leaves
  // alone. The consequence, a known limit pinned by the #669 T6 tests: a settle within OCCUPANCY_WITNESS_MIN
  // of the END of the timeline escapes the bound entirely, because the first return fires before the bound
  // is looked at. That is NOT only an in-progress night (corrected 2026-10-12, #679; the first version of
  // this comment said it was, and so did README and KNOWN-ISSUES): it is any candidate whose 150-minute
  // window runs past the end of the timeline. On an in-progress night the timeline ends "now", so tonight's
  // live figures can show a false early put-down for up to 150 minutes after its settle, and the night is
  // worked out again with the bound once enough of it has passed. A COMPLETED night escapes too when the
  // candidate is within 150 minutes of its window end: a false 05:15 put-down over an empty bed, a real
  // 06:00 one and a window ending 07:00 give in_progress false with 05:15 kept as onset and In bed (shown
  // by a fixture on the #676 review). Not a new false acceptance: dev before #669 behaved the same.
  // A null minute AFTER `until` no longer fails open; that is the bound working (it can only matter when
  // the old count also returned true), not a change of contract.
  //
  // Monotone by construction: every `true` the bounded count returns, the unbounded one returned too, so the
  // bound can only REJECT a put-down the old code accepted, never accept a new one.
  const bedOccupiedAfter = (from, until = Infinity) => {
    const to = from + OCCUPANCY_WITNESS_MIN;
    // #1341: not enough timeline left to judge, EXCEPT on a night in progress whose next put-down has already happened.
    // The count stops there anyway, so it is complete now. Waiting for the full window let the next put-down's own
    // movement satisfy the live rule for an earlier false one, and the card then went back to "not asleep yet" when the
    // window filled (found in review).
    if (to > totalMin && !(inProgress && until <= totalMin)) return true;
    const end = Math.min(to, until);
    let moved = 0;
    for (let i = from; i < end; i++) {
      if (state[i] === null) return true; // a gap: can't prove the bed was empty through it
      if (occupancyPeakAt[i] >= OCCUPANCY_MIN_PEAK && ++moved >= OCCUPANCY_MIN_MINUTES) return true;
    }
    return false;
  };

  // Is there a qualifying awakening (>= WAKE_ACTIVE_MIN active minutes, bridging short quiet gaps)
  // anywhere in [from, to)? Same run logic as the wake marking below, used as an early-onset guard — and
  // so, like firstQuietRunFrom, it reads the onset view: the nap it exists to exclude is one the child
  // physically got up from, which is movement, not noise from elsewhere in the house.
  const hasAwakening = (from, to) => {
    for (let i = Math.max(0, from); i < to; ) {
      if (!activeForOnset[i]) { i++; continue; }
      let count = 0;
      let last = i;
      let k = i;
      while (k < to) {
        if (activeForOnset[k]) { last = k; count++; k++; continue; }
        let g = k;
        while (g < to && !activeForOnset[g]) g++;
        if (g < to && g - k <= WAKE_GAP_MIN) { k = g; continue; }
        break;
      }
      if (count >= WAKE_ACTIVE_MIN) return true;
      i = last + 1;
    }
    return false;
  };

  // #1343 (see PUTDOWN_BURST_SPAN_MIN): the first minute that can belong to tonight's sleep; 0 when the rule does not
  // apply. It bounds all three searches below, not just the false candidate: rejecting only that one would fall back to
  // the plain search, which starts "sleep" at the window edge over the same empty bed.
  const bedBusy = (i) => occupancyPeakAt[i] > MOTION_ACTIVE;
  const putDownMinutes = transitions.filter((t) => t.type === TRANSITION.INTO_BED).map((t) => txIdx(t.created_at));
  const silentBefore = (burst) => {
    const to = burst - PUTDOWN_LEAD_IN_MIN;
    let watched = 0;
    let moved = 0;
    for (let i = to - PUTDOWN_SILENT_MIN; i < to; i++) {
      if (state[i] == null) continue; // unwatched, or before the timeline
      watched++;
      if (occupancyPeakAt[i] >= OCCUPANCY_MIN_PEAK) moved++;
    }
    return watched >= PUTDOWN_SILENT_MIN * EMPTY_MIN_COVERAGE_FRAC && moved <= PUTDOWN_SILENT_MAX_MOVED;
  };
  let sleepFloor = 0;
  for (let i = 0; i < totalMin && i <= preMin + PUTDOWN_LATEST_AFTER_START_MIN; i++) {
    if (!bedBusy(i) || (sleepFloor && i < sleepFloor + PUTDOWN_BURST_SPAN_MIN)) continue; // one floor per burst
    let busy = 0;
    for (let j = i; j < Math.min(totalMin, i + PUTDOWN_BURST_SPAN_MIN); j++) if (bedBusy(j)) busy++;
    if (busy < PUTDOWN_BURST_ACTIVE_MIN) continue;
    const from = i - PUTDOWN_LEAD_IN_MIN; // the put-down is often logged as the movement begins
    if (!putDownMinutes.some((p) => p >= from && p < i + PUTDOWN_BURST_SPAN_MIN)) continue;
    if (silentBefore(i)) sleepFloor = from; // no break: a later one supersedes an earlier one
  }

  // Onset. The baseline is the historical rule — first sustained quiet run at or after the window opens.
  let onset = null;

  // PUT-DOWN-ANCHORED ONSET. Bedtime is never a rigid clock time. It moves nightly, and nobody is going
  // to edit the configured window to match it, so the window is a guide and the put-down is the evidence:
  // onset is the settle that follows the into_bed which actually started the sleep, wherever that lands
  // relative to the window edge. Adopt the quiet run that follows it — but only under guards, because a
  // quiet room is not by itself evidence of a sleeping child (that is exactly how an empty bed reports a
  // full night, see EMPTY_BED_MAX_PEAK):
  //   1. a real into_bed put-down starts it — someone actually placed the child in the bed; and
  //   2. that sleep runs CONTINUOUSLY into the window (no qualifying awakening in between).
  // Guard 2 is what excludes a late-afternoon NAP: a nap the child got up from has an awakening between
  // it and bedtime, so it can never be mistaken for the night's onset. It is vacuous for a settle that
  // lands after the window has already opened (there is no nap to confuse with a bedtime by then); what
  // bounds those is the "earlier only" test below.
  //
  // This deliberately does NOT require the settle to land before the window opens. It used to, and that
  // one clause silently disabled ONSET_SOUND_MOTION_WITHIN_MIN for every ordinary bedtime: the discount
  // is only ever applied to a search anchored on a put-down, and this was the only anchored search there
  // was. Measured on prod, 2026-08-27, both children: the anchored search computed 19:20 and 19:38
  // (ground truth 19:13 and 19:36), both were discarded for settling after the window had opened, and
  // the reported onsets fell back to the raw search at 19:52 and 19:51 — 39 and 15 minutes late.
  // Anchored on the PUT-DOWN, not on "the first quiet run in the lookbehind". That distinction is
  // load-bearing: a minute with no sample is treated as quiet for continuity (see `active` above), so
  // before sampling starts the timeline is one long fake quiet run — searching it for quiet would always
  // land on the start of a data gap, never on a real bedtime. Walking the into_bed events instead means
  // we only ever consider stretches an actual put-down began.
  const maxSettleMin = EARLY_ONSET_PUTDOWN_MS / 60000;
  const earlyPutDowns = transitions
    .filter((t) => t.type === TRANSITION.INTO_BED)
    .map((t) => ({ idx: txIdx(t.created_at) }))
    .filter((p) => p.idx >= 0 && p.idx < totalMin)
    .sort((a, b) => a.idx - b.idx);
  // An into_bed that is an ISOLATED BLIP does not end the previous put-down's occupancy count (guard 3). Isolated
  // means both neighbouring minutes, idx-1 and idx+1, were observed and NOT active in `state`; the into_bed's
  // own minute is not consulted. Kept as this one helper so the plain bound (every later into_bed cuts) is a
  // one-line switch at its single call site.
  //
  // ★ Why it exists (issue #669, measured on both databases before the build): with the plain bound, staging
  // 2026-09-20 child A loses its real put-down. The child settled about 19:04 (true onset 18:52) and a parent
  // checked the bed at 19:32: one active minute (peak 1.0) with quiet minutes either side, logged as an
  // into_bed. Cut there, the real put-down has 1 occupied minute (threshold 3), is rejected, and onset falls to
  // the plain search at 19:33: an onset error of 12 minutes becomes 41, and the in-bed marker becomes the
  // parent check itself. A real put-down is a child being lowered and settled, which takes more than one
  // minute of movement; a lone minute in a still room is an adult reaching in. On 2026-10-10 the 19:07, 19:45
  // and 19:47 into_beds all have an active neighbour, so this exemption leaves the night it was built for
  // alone.
  //
  // ⚠️ Defined on `state` (movement, sound, or movement outside the bed), deliberately not on in-bed motion
  // alone and not as the departure scan's `bridged`. `bridged` is built later, only for a completed night, from
  // `cribActExt`; this has to work here and on a night still in progress. And judged by in-bed motion alone,
  // prod 2026-09-27's 19:00:14 into_bed (the REAL put-down that night; the minute after it reads 0.0004) would
  // count as isolated, hand its evidence back to a false 18:06 episode and return prod to in-bed 18:06. Judged
  // by `state` it is not isolated (pinned by the second #669 T10 test).
  //
  // ⚠️ What judging on `state` costs, all three pinned as known limits (#669 T9 noise, T10) and in README and
  // KNOWN-ISSUES. `state` is not "the bed moved": a minute is active for a household NOISE or for movement
  // OUTSIDE the bed zone too. So (a) a one-minute parent check with a noise from elsewhere in the house next
  // to it is not isolated and cuts (the 09-20 shape plus one noise: onset 19:04 -> 19:33); (b) the exemption
  // reads only the two minutes around the into_bed, so a REAL put-down that happens to be logged between two
  // quiet minutes (a quiet house, a put-down that pauses) is exempt, and a false earlier put-down is then
  // accepted on its movement exactly as before #669; (c) where the real put-down does cut but settles after the
  // plain search's answer, the night falls back to the plain onset with no put-down close enough before it to
  // draw: the in-bed marker becomes BLANK where it used to show the false earlier put-down.
  //
  // ⚠️ STRICT `=== false`, the same rule as `bridged` (issue #350): an unobserved neighbour (null), or one
  // outside the timeline (undefined), is not evidence of quiet, so such an into_bed is not isolated and still
  // cuts. The strictness only matters on the right-hand side: a null LEFT neighbour lies inside the count
  // (idx - 1 >= q) and makes bedOccupiedAfter fail open whatever this returns. It is strict there anyway, so
  // the rule reads the same from either side.
  //
  // Known limit, not handled: a second into_bed WITH movement next to it (a parent at the bed for two
  // minutes, a duplicate logged during a stir) shortly after a real settle still cuts, and a child lying so
  // still that fewer than 3 occupied minutes fall before it loses the put-down: to the plain search, or to that
  // second into_bed's own settle (README, KNOWN-ISSUES; pinned by the #669 T8 and T8b tests).
  const isolatedPutDown = (i) => state[i - 1] === false && state[i + 1] === false;
  const rejectedPrewindowPutDowns = new Set();
  const qualifiesPutDownSettle = (q, putDown, failedPrewindow) => {
    if (q == null) return false; // never settled after this put-down
    // Only ever EARLIER than the plain search. The put-down anchor exists to recover sleep the plain
    // search loses to household noise; it must never push onset later. It is also what stops a 3am
    // re-settle — whose own following quiet run qualifies just as well — from being adopted as the
    // night's bedtime on a night where every evening put-down failed its guards.
    if (onset != null && q >= onset) return false;
    if (q - putDown > maxSettleMin) return false; // settled far too long after this put-down to be its result
    // Don't claim sleep we didn't actually observe: the settle minute must have a sample, and the
    // stretch from there to the window must be mostly covered.
    if (state[q] === null) return false;
    let seen = 0;
    for (let i = q; i < preMin; i++) if (state[i] !== null) seen++;
    if (seen < (preMin - q) * MIN_COVERAGE_FRAC) return false;
    // Guard 2: it has to still be the same sleep when the window opens. A nap the child got up from has
    // an awakening between it and bedtime, so it can never be adopted as the night's onset.
    if (hasAwakening(q, preMin)) return false;
    // Guard 3: the bed has to look OCCUPIED afterwards. Guards 1 and 2 both rest on the put-down being
    // real, and a put-down the detector got wrong satisfies them trivially — an empty room never wakes,
    // so guard 2 in particular passes vacuously. This is the only guard that asks for positive evidence
    // of a child rather than an absence of contradiction. Applied HERE and not to the plain search
    // above, because the plain search reads the undiscounted `active` view, where household noise
    // already breaks the quiet run over an empty bed; it is the sound discount that this search turns on
    // — correctly, for a real put-down — that removes that protection.
    //
    // A PUT-DOWN'S EVIDENCE ENDS WHERE THE NEXT PUT-DOWN BEGINS (issue #669): a later put-down never vouches
    // for an earlier one. The count runs from the settle to the first later into_bed that is not an isolated
    // blip (isolatedPutDown above), and only to the full OCCUPANCY_WITNESS_MIN when there is none. Without the
    // cut the 150 minutes reached forward into the real bedtime: on 2026-10-10 (staging, both children) false
    // put-downs over an empty bed 23-100 minutes before the real one were accepted on the real one's movement.
    // Measured with the cut on both databases: child A's 18:06 candidate drops to 1 occupied minute and its
    // 19:07 candidate to 2 (both rejected, margin 1: those 2 are the real put-down's lead-in, 19:45-19:46),
    // child B's 19:11-19:21 episode to 0. Over every accepted early put-down (51 staging, 52 prod) the count
    // fell below 3 on 6 staging and 3 prod nights; no onset or in-bed time moved earlier and no night changed
    // status. Of the reviewed ones, three got much closer to the owner's times (errors of 43, 67 and 127
    // minutes became 8, 7 and 5), one got 7 minutes worse (2026-09-27 child A) and one, 2026-09-20 child A,
    // 29 minutes worse, which is what isolatedPutDown exists for. Those counts were taken with the plain cut,
    // before the isolated-blip exemption; it can only accept more, never fewer.
    // One house, two cameras: a hypothesis about every other house, not a measurement of it.
    //
    // Cut after the SETTLE `q`, not after the put-down: the into_beds logged while the child fusses before
    // settling (between the put-down and q) belong to this put-down, not to the next one. Cutting after the
    // put-down instead usually gives the same onset (it rejects every member of a settling episode but the
    // last, and the members usually share q), but not always: a member can have its own, LATER settle (one
    // logged inside a camera gap before the settle, whose own 15 quiet minutes then reach a later stir), and
    // cut after the put-down it would reject the earlier member whose settle was the right one. Pinned by the
    // #669 T4b test (19:07 against 19:21); found by review after this was first written down as making no
    // difference. And it is the FIRST such into_bed (`find`), never a later one: a mid-night re-settle must not
    // move the cut past the real bedtime (#669 T1b). An into_bed past the window end is not in
    // `earlyPutDowns`, so it never cuts. There is no grace period after q either: an into_bed one minute after
    // the settle cuts like one an hour after (#669 T8b, T7b).
    //
    // Known limit, NOT fixed here: the LEAD-IN of the next put-down (the parent approaching, a minute or two
    // before its into_bed) still counts for the earlier one. On prod 2026-09-17 child B a false 18:48
    // put-down reaches exactly 3 that way and stays accepted. Trimming the lead-in was tested and rejected
    // (cutting at the start of the occupied run before the next into_bed zeroes a child still stirring:
    // staging 2026-09-30 child A, 14 -> 0).
    const nextPutDown = earlyPutDowns.find((p) => p.idx > q && !isolatedPutDown(p.idx));
    if (!bedOccupiedAfter(q, nextPutDown?.idx)) return false;
    if (preMin - q > PREWINDOW_ONSET_FREE_MIN) {
      // A later non-isolated put-down cannot vouch for this one. Size the requirement over
      // every watched minute through the window start, but count evidence only before the cut.
      // Otherwise a spurious put-down shortly after one bed blip makes the required count
      // shrink to one and restores the false early onset (2026-11-20 live reproduction).
      // Missing video raises neither the requirement nor the evidence count.
      const end = Math.min(preMin, nextPutDown?.idx ?? preMin);
      let watched = 0;
      let occupied = 0;
      for (let i = q; i < preMin; i++) {
        if (state[i] === null) continue;
        watched++;
        if (i < end && occupancyPeakAt[i] >= OCCUPANCY_MIN_PEAK) occupied++;
      }
      if (occupied < Math.ceil(watched / PREWINDOW_EVIDENCE_PER_MIN)) {
        failedPrewindow.value = true;
        return false;
      }
    }
    onset = q;
    return true;
  };
  const searchOnset = () => {
    onset = firstQuietRunFrom(Math.max(preMin, sleepFloor));
    rejectedPrewindowPutDowns.clear();
    for (const { idx: putDown } of earlyPutDowns) {
      if (putDown < sleepFloor) continue;
      const qB = firstQuietRunFrom(putDown, true);
      const failedPrewindow = { value: false };
      if (qualifiesPutDownSettle(qB, putDown, failedPrewindow)) break;
      // Review M-1: bridging can move the first window into a span a guard rejects. Keep the
      // later no-bridge settle available to the same put-down before advancing to another one.
      const qP = qB == null ? null : firstQuietRunFrom(putDown, true, false);
      if (qP != null && qP !== qB && qualifiesPutDownSettle(qP, putDown, failedPrewindow)) break;
      if (failedPrewindow.value) rejectedPrewindowPutDowns.add(putDown);
    }
  };
  // Only for the live rule far below: where the night would have started had there been no floor.
  let startWithoutFloor = null;
  if (sleepFloor && inProgress) {
    const floor = sleepFloor;
    sleepFloor = 0;
    searchOnset();
    startWithoutFloor = onset;
    sleepFloor = floor;
  }
  searchOnset();
  // A FINISHED night that finds no start after the burst (noise all night, or a very long settle) keeps the answer it
  // had without the floor: a wrong start can be corrected in the review, "no clear sleep" loses the whole night.
  // A night in progress stays "not asleep yet": the child is still being settled.
  if (onset == null && sleepFloor && !inProgress) {
    sleepFloor = 0;
    searchOnset();
  }
  if (onset == null) return { ...result, status: 'no_sleep' };
  const algoOnset = onset;

  // --- Bed-boundary onset/wake. Computed BEFORE the metrics because, once adopted, they define the span
  // the metrics are measured over - promoting only the displayed times would leave the durations
  // describing a different night from the times printed above them. ---

  // This pass takes the first into_bed with any non-null settle and clamps it to the guarded
  // algoOnset. It has no guard rejection to retry: the no-bridge onset-view fallback belongs only
  // in the put-down loop above (review M-1), where a bridged answer can fail a guard.
  // Onset: an into_bed only ever DELAYS onset - before the child was actually placed in the bed the
  // quiet is an empty bed, not sleep. Onset is a once-per-night event: the FIRST put-down that leads to
  // sustained sleep. Take the EARLIEST into_bed whose following quiet run qualifies (firstQuietRunFrom
  // already skips the evening fussing, so this lands on the settle, not the put-down instant); never move
  // earlier than the movement-only onset. Using the earliest - not the latest - is deliberate: on a
  // restless night the child is re-settled several times (into_bed at ~3am after a 2-4am waking), and the
  // LAST such re-settle must not be mistaken for the night's onset (that bug put onset at 4:20am on
  // 2026-08-23). The first qualifying sleep stretch is the onset; later re-settles are mid-night wakes.
  //
  // Bounded to put-downs within maxSettleMin of the movement-only onset, because "an into_bed only ever
  // delays onset" is only true of the put-down that STARTED this sleep. Put-downs are missed often
  // enough for that to matter — on 2026-08-27 the real 19:13 put-down was recorded as an out_of_bed, so
  // the night had no bedtime into_bed at all. On a night like that the earliest into_bed on the timeline
  // can be a 2am re-settle, and delaying onset to it reports a 10-hour night as a 5-hour one. A
  // put-down hours after the room went quiet is not the one that began the sleep.
  //
  // The SETTLE is deliberately not bounded (#1357 asked for 45 minutes): a child put down at 19:30 in a room that was
  // quiet from 19:00, who then fights sleep until 22:20, really does start at 22:20, and a limit would hand the night
  // back to 19:00, an empty bed. The cost, a known limit: a child already asleep at 19:00 whose put-down was missed, and
  // who is checked at 19:30 and restless until 22:20, gets the same answer. The two differ only by faint movement before
  // 19:30, which has not been measured as a way to tell them apart.
  let transitionOnset = null;
  for (const t of transitions) {
    if (t.type !== TRANSITION.INTO_BED) continue;
    const idx = txIdx(t.created_at);
    if (idx < sleepFloor || idx >= totalMin) continue;
    if (rejectedPrewindowPutDowns.has(idx)) continue; // do not revive a false early anchor as window-start sleep
    if (idx > algoOnset + maxSettleMin) continue; // too late to be the put-down that started this sleep
    const q = firstQuietRunFrom(idx, true);
    if (q != null) { transitionOnset = Math.max(q, algoOnset); break; } // earliest qualifying into_bed wins
  }

  // Wake: find the morning DEPARTURE from the bed-motion timeline, ignoring the unreliable in/out labels
  // (the SAME 06:41 exit was labelled oppositely on two legs of one camera, 2026-08-23) AND ignoring a
  // parent handling the bed after the child is already up. This deliberately does NOT use the LAST in-bed
  // motion: on 2026-08-24 the child was up ~06:38 but a parent then reached into the bed (peaks 0.89/0.99
  // at 07:22-08:11), which the old "last motion then empty" rule mistook for the wake. Completed nights
  // only - mid-night we don't guess a morning wake.
  // Kept as an exact timestamp, NOT a minute index: the reported wake time is this instant truncated to
  // its minute, and rounding to the nearest index instead would report 05:10 for an exit recorded at
  // 05:09:31. The index derived from it (for the metrics span) therefore FLOORS.
  let transitionExitMs = null;
  // Start index of the gap the scan adopted (#509): the morning-exit veto measures its quiet stretch up to
  // here, and it is carried through BOTH the normal pick and the settling-tail fallback (the two can
  // select different gaps for the same exit time) rather than rebuilt from the exit's timestamp.
  let selectedGapStart = null;
  // The out_of_bed that corroborated it — the only exit marker the timeline is entitled to draw.
  let exitTransitionAt = null;
  // Hoisted out of the `!inProgress` block below (still only ever set there) so issue #352's metrics
  // extension, further down, can share the SAME real-time evidence cutoff issue #350 introduced — a
  // post-window wake can never be credited further than this, in either place. Defaults to `totalMin`
  // (no extension at all) for an in-progress night, where none of this ever runs.
  let totalMinExt = totalMin;
  // Hoisted the same way, and for the same reason, as totalMinExt just above: detectMidnightEpisodes
  // (called after this block closes, once onset/sleepEnd are final) needs both. `cribOccExt` does NOT
  // need its own hoist — bedOccupiedFrom's closure keeps it alive for as long as anything still holds
  // a reference to the function itself, the ordinary JS closure guarantee, not a special case.
  let cribActExt = null;
  let lightMinutes = null; // #670, set with cribActExt
  let bedOccupiedFrom = null;
  // #700: the earliest exit the lead test flagged, read into `wake_unconfirmed` on the result. Hoisted for the same
  // reason as the two above (set only inside the block below); stays null on a night in progress, where no
  // departure is looked for at all.
  let earlyExitFlagged = null;
  // #618 (a sibling of its §2): EVERY exit the settling-tail guard set aside within WAKE_SNAP_MS of a gap's start, one
  // record per gap it was asked about ({ gapStart, dt, ms, at }), for the #509 veto after the scan to hand back. Not
  // `settlingFallback`: that is ONE exit, the smallest `dt` over ALL gaps of the night (an evening tail can hold it,
  // the 2026-09-09 shape), and it also feeds #700's `wake_unconfirmed` attribution, so it is left exactly as it was.
  // Hoisted out of the `!inProgress` block like the four above (filled only there; empty on a night in progress,
  // where the veto never runs anyway). `farEarlyAt` is the #700 lead test for an exit's time, set inside the block
  // (it needs the window end and the lazily read history the scan sets up) and asked by the veto, NOT when a record
  // is made: so the scan's own calls, and with them #700's skip bookkeeping and its history-read count, are exactly
  // what they were, and an exit is judged only when it is about to be handed back (an ordinary morning exit, within
  // LEAD_FACTOR x LEAD_FLOOR_MIN of the window end, never reads the history: farEarly's own shortcut).
  const settlingSkips = [];
  let farEarlyAt = null;
  if (!inProgress) {
    // Indices here share the timeline origin (analysisStartUtc) used by idxOf, so the lookbehind is
    // included at the front and the lookahead past the window end at the back.
    //
    // ⚠️ BOUNDED BY REAL ELAPSED TIME, NOT JUST THE CALENDAR (issue #350). This used to size the array
    // from `endUtc.getTime() + lookahead` alone, with no reference to `nowMs` at all — so a night
    // analyzed moments after its window closed allocated array slots for up to 3 hours of clock time
    // that had not happened yet. Bounding by `evidenceCutoffMs` stops indices past "now" from ever
    // being allocated at all, but by itself is NOT the fix: see the cribActExt tri-state change below,
    // which is what stops an unsampled minute INSIDE the bound (a camera outage, or evidence that just
    // hasn't been flushed to activity_samples yet) from reading as confirmed-quiet.
    // `evidenceCutoffMs` and its index `evidenceEndMin` are computed once, above the main loop (hoisted
    // unchanged for #904: the faulty-microphone guard reads the same span), so the scan and the guard cannot
    // disagree about where the evidence ends.
    totalMinExt = evidenceEndMin;
    const extRows = db
      .prepare(
        `SELECT bucket_start AS t, motion_peak, motion_out_peak, motion_frames FROM activity_samples
           WHERE camera_id IN (${placeholders}) AND bucket_start >= ? AND bucket_start < ?`
      )
      .all(...scoreCams, analysisStartSql, txEndSql);
    // TRI-STATE, matching state[]'s convention elsewhere in this file: null = unobserved (no sample —
    // a camera outage, or real time that hasn't happened yet), true = active, false = confirmed quiet.
    // Before issue #350's fix this was boolean-only, defaulting every index to `false` — an unobserved
    // minute was INDISTINGUISHABLE from one a real sample confirmed was quiet, so the absence scan
    // below could treat a dead camera (or simply the future) as proof the bed stayed empty.
    cribActExt = new Array(totalMinExt).fill(null);
    // Occupancy-level micro-motion, from the SAME rows. Twenty times more sensitive than
    // MOTION_ACTIVE, and it answers a different question: not "did something happen in this bed" but
    // "is anyone in it at all". `null` = no sample, a gap that must not read as an empty bed.
    const cribOccExt = new Array(totalMinExt).fill(null);
    lightMinutes = new Set(); // #670: minutes in which the whole picture changed
    for (const r of extRows) {
      const i = idxOf(r.t);
      if (i < 0 || i >= totalMinExt) continue;
      if (wholeFrameChange(r)) lightMinutes.add(i); // #670: a row this bright was watched by definition
      // Only a WATCHED row is evidence here (issue #508, see motionSeen). A clone-only minute (#493:
      // frames 0, motion_peak 0) used to pass the `motion_peak != null` test below as CONFIRMED QUIET
      // and not-occupied — proof the bed was empty, from a camera that saw nothing: #350's failure mode
      // arriving through a dead camera. (A sound-only row has motion_peak NULL and was already skipped
      // below; this is what catches the clone.) Skipped before the merge, for the same reason as the main
      // loop: an unwatched twin must never merge over a watched row's verdict.
      if (!motionSeen(r)) continue;
      // A real watched row sets true OR false — it is evidence either way. Only the absence of any
      // watched row at all leaves an index at its null default now.
      //
      // ⚠️ OR-MERGE, NOT LAST-WRITE-WINS (found by adversarial review of #350's own fix).
      // `activity_samples` has no uniqueness constraint on (camera_id, bucket_start), and a SECOND row
      // for a bucket is real: rows written before #447 were labelled with a flush time, which a forced
      // flush or a clock step could repeat, and since #447 a wall clock that steps back by more than two
      // minutes makes activityTracker re-baseline and write the repeated minutes' labels again (its
      // minuteFor). The query above has no ORDER BY, so which row lands last in the loop is
      // arbitrary. A plain assignment let a later quiet duplicate silently overwrite an earlier
      // active one — manufacturing confirmed-quiet evidence for a minute that had real movement,
      // exactly the failure mode this tri-state conversion exists to prevent. `state[]`'s main
      // population loop already OR-merges duplicates for this same reason; this matches it: once a
      // minute is confirmed active, it stays active regardless of what a later duplicate row says.
      if (r.motion_peak != null) {
        const activeNow = r.motion_peak > MOTION_ACTIVE;
        cribActExt[i] = cribActExt[i] === null ? activeNow : cribActExt[i] || activeNow;
        const occNow = r.motion_peak >= OCCUPANCY_MIN_PEAK;
        cribOccExt[i] = cribOccExt[i] === null ? occNow : cribOccExt[i] || occNow;
      }
    }

    // Is the bed demonstrably OCCUPIED from minute `from` onwards? Requires OCCUPANCY_MIN_MINUTES of
    // real micro-motion in the OCCUPANCY_WITNESS_MIN minutes that follow; a gap in the data supplies no
    // witness either way (returns false, same as finding none).
    //
    // ⚠️ THREE call sites, and they do NOT fail the same safe direction. (`settlingTail` was another until
    // issue #598 gave it its own witness, bedQuietlyOccupiedFrom below: see there for why it left.)
    // `reversedBy` below uses a true result to REJECT a candidate — a false `true`
    // there is a safe false-negative, exactly `bedOccupiedAfter`'s own contract.
    // departureCutIdx (#914) asks `reversedBy` about a LATER exit, and a true result REMOVES that exit as a cut, so
    // a false `true` (an empty bed's noise backing up a stray `into_bed`) leaves the settling-tail witness its old,
    // uncut count: the real exit can still be set aside, exactly as before #914, never worse.
    // `detectMidnightEpisodes` (above `computeNight`) uses a true result to ADMIT an episode — a false
    // `true` there is a false POSITIVE: the 150-minute window can reach forward into an unrelated later
    // event (a parent handling an already-empty bed, or a genuinely later real return) and corroborate
    // a return that never happened, or wasn't this one. This is a named, accepted residual risk (plan
    // §0.4), not a bug to fix here — the alternative is a genuinely new, asymmetric occupancy primitive,
    // which is a redesign, not this function's job.
    //
    // ⚠️ Same forward reach as bedOccupiedAfter had before issue #669, and deliberately NOT given its bound.
    // #669 cut bedOccupiedAfter's window at the next put-down because a later bedtime was vouching for an
    // earlier false one; that was measured for the evening put-down guard only, and neither caller here was
    // measured. The two also fail in OPPOSITE directions on missing data: this one fails CLOSED (an unobserved
    // minute is simply not counted, so a gap reads as "no witness"), bedOccupiedAfter fails OPEN (a null minute
    // returns true, "can't prove the bed was empty"). Do not copy the bound, or the fail-open, across on the
    // strength of the other.
    bedOccupiedFrom = (from) => {
      const to = Math.min(from + OCCUPANCY_WITNESS_MIN, totalMinExt);
      let moved = 0;
      for (let i = Math.max(from, 0); i < to; i++) {
        if (cribOccExt[i] === true && ++moved >= OCCUPANCY_MIN_MINUTES) return true;
      }
      return false;
    };
    // Is a STILL SLEEPER in the bed from minute `from` onwards? The settling-tail guard's witness, and
    // only that guard's (issue #598). Same window and same cap as bedOccupiedFrom just above, but it
    // counts only QUIET occupied minutes (micro-motion at or above OCCUPANCY_MIN_PEAK on a minute that is
    // not itself active) and needs SETTLING_WITNESS_MIN_QUIET of them. Counting active minutes is what let
    // a parent at the bed an hour after a real exit vouch for a stray return: see the guard, and the
    // constant for the nights that separate the two kinds of minute.
    //
    // Strict `=== true` / `=== false` against both tri-state arrays (issue #350): an unobserved minute is
    // neither quiet nor occupied, and a duplicate row that OR-merged a minute to active (see the loop
    // above) is active, not quiet. Both arrays come from the same rows, so an occupied minute is always an
    // observed one; the strict test states the rule rather than leaning on that.
    //
    // ⚠️ Deliberately NOT a change to bedOccupiedFrom. Its callers (the reversal guard, and
    // detectMidnightEpisodes including its mirrored `settlingBack`) keep counting active minutes: this fix
    // moves the departure scan's skip decision and nothing else. `settlingBack` probably has the same
    // flaw (there it would hide a mid-night trip, not move the morning), and that is a follow-up to
    // MEASURE first, not to copy across on the strength of this one.
    //
    // `until` (issue #914): the count stops BEFORE minute `until` (exclusive), so it runs over
    // [from, min(from + OCCUPANCY_WITNESS_MIN, end of the evidence, until)), excluding the minute
    // after `from` (the into_bed minute; #914's climb-out principle). The only caller
    // passes the minute of the next later departure (departureCutIdx below): a quiet minute after the
    // child has really left again cannot say
    // "he came back and stayed" (see SETTLING_WITNESS_MIN_QUIET for the nights). Exclusive because that minute is the
    // departure's own (the climb out, or an empty bed's noise as it empties), not the stay. The cap still applies: a
    // later departure past the 150 minutes does not lengthen the window.
    // ⚠️ The default is Infinity, NOT undefined: `Math.min(x, undefined)` is NaN, `i < NaN` is false, the loop never
    // runs, and every return would be disbelieved (the same trap as bedOccupiedAfter's `until`).
    // Monotone by construction: every `true` the cut count returns, the uncut one returned too, so the cut can only
    // take back a skip the old count made, never skip an exit the old count kept.
    const bedQuietlyOccupiedFrom = (from, until = Infinity) =>
      settlingQuietWitness(from, until, totalMinExt, cribOccExt, cribActExt);
    // Is exit `t` logged within JITTER_REENTRY_MS after the `into_bed` `back` (a tie at the same second included)?
    // The TIME half of the settling-tail guard, shared by the guard itself and by departureCutIdx, so the two cannot
    // disagree about what a tail is. The guard adds its witness on top; the cut does not (see there for why).
    // ⚠️⚠️ `<=` ON THE ORDERING, NOT `<`: see the guard in the departure scan.
    const isSettlingPair = (back, t) => back.type === TRANSITION.INTO_BED
      && txMs(back.created_at) <= txMs(t.created_at)
      && txMs(t.created_at) - txMs(back.created_at) <= JITTER_REENTRY_MS;
    // The `into_bed` that REVERSES exit `t` (the child back in the bed within MORNING_ABSENCE_MIN, and the bed
    // corroborates it), or undefined. The departure scan's reversal guard: its comment, in the scan, has the nights and
    // why the return must be corroborated. A function since issue #914 only so that departureCutIdx applies the same
    // rule instead of a copy of it; the rule itself is unchanged.
    const reversedBy = (t) => transitions.find((u) => u.type === TRANSITION.INTO_BED
      && txMs(u.created_at) > txMs(t.created_at)
      && txMs(u.created_at) - txMs(t.created_at) <= MORNING_ABSENCE_MIN * 60000
      // ⚠️ txIdx, NOT a hand-rolled Math.floor. This indexes an array built by `idxOf`, and a
      // second conversion written out longhand is free to disagree with it — mine did. A review
      // demonstrated the divergence: an into_bed at :31 seconds lands a minute apart under floor
      // and round, and with the only corroborating minutes sitting on that boundary the two give
      // different nights. The file already has one named helper for this; using it means this
      // call moves with issue #260 when the round-vs-floor question is settled globally, instead
      // of quietly holding its own opinion.
      && bedOccupiedFrom(txIdx(u.created_at)));
    // Issue #914: the minute of the first `out_of_bed` after exit `t` that is a DEPARTURE by the rules below, or Infinity
    // when there is none (the count is then exactly what it was before #914). The settling-tail guard's witness stops
    // there (bedQuietlyOccupiedFrom's `until`). NOT exactly "what the scan would take": the scan also takes a later tail
    // whose own witness fails (#914 W3), and that one never cuts here. A later `out_of_bed` cuts only when it is:
    //   - STRICTLY later than `t`, by the second. An exit logged at the same second as `t`, or before it, never cuts.
    //   - NOT itself a settling tail: no `into_bed` within JITTER_REENTRY_MS before it (isSettlingPair, the TIME rule
    //     only). Without this, a later tail would cut a real still sleeper's evidence: 2026-09-28 (one child, both
    //     databases, reviewed) has a later exit 24 s after an `into_bed`, and cutting there moved that night's wake to
    //     about 7 h 50 min before the reviewed one with #700 off. The witness is deliberately NOT asked here: it would
    //     recurse, and a tail is a tail of a return whatever the bed shows after it. It also means an exit within a
    //     minute after the `into_bed` being judged (so in the same minute or the next) is a tail of that same return and
    //     never cuts: the cut is always later than the return's own minute.
    //   - NOT reversed: reversedBy, the scan's own reversal guard, unchanged. A child who gets out and is back in bed
    //     within MORNING_ABSENCE_MIN has not left; an injected trip of that shape on the 2026-09-09 profile moved the wake
    //     from 05:17 to 20:44 when it cut. Its witness is bedOccupiedFrom (any 3 occupied minutes), so an empty bed's
    //     noise can back up a stray `into_bed` after a REAL later departure: that departure then does not cut and the
    //     earlier real exit can still be set aside, as before #914 (KNOWN-ISSUES; review probe P1: 07:40, not 06:29).
    // The EARLIEST qualifying exit by time, taken over all of them rather than the first in the array: getBedTransitions
    // orders by `created_at` alone, so the array order of rows logged at the same second is not defined (rows at the
    // same second share a minute, so it cannot change the answer today; the minimum states the rule).
    // Monotone in the clock, like the old count: a departure logged later can only cut minutes that had not been observed
    // when it was logged, and an exit can only BECOME reversed as more minutes are observed (bedOccupiedFrom only turns
    // true), so a minute once counted stays counted and the witness can turn true with the clock, never back. It CAN turn
    // true: a later trip whose return is backed up only later in the morning stops cutting then, and the exit is set
    // aside from that clock on (review probe P2: 06:29 at 07:20, 07:40 at 08:30). On the measured nights no verdict
    // changed with the clock; the old count changed on 4 exits.
    const departureCutIdx = (t) => {
      let cut = Infinity;
      for (const o of transitions) {
        if (o.type !== TRANSITION.OUT_OF_BED) continue;
        if (!(txMs(o.created_at) > txMs(t.created_at))) continue;
        if (transitions.some((back) => isSettlingPair(back, o))) continue;
        if (reversedBy(o)) continue;
        cut = Math.min(cut, txIdx(o.created_at));
      }
      return cut;
    };
    // Suffix count of bed-active minutes from each index to the end, so we can cheaply ask "how much
    // in-bed motion remains after this point?" for each candidate gap.
    const activeSuffix = new Array(totalMinExt + 1).fill(0);
    for (let i = totalMinExt - 1; i >= 0; i--) activeSuffix[i] = activeSuffix[i + 1] + (cribActExt[i] ? 1 : 0);

    // Morning departure = the EARLIEST sustained empty-bed gap (>= MORNING_ABSENCE_MIN) at/after onset
    // after which only a few isolated bed-active minutes remain (<= MAX_POST_EXIT_ACTIVE_MIN). Scanning
    // for the FIRST such gap - rather than the last in-bed motion - is the fix for a parent handling the
    // bed after the child is already up: those late hand-in-bed spikes fall AFTER the departure gap, so
    // they no longer drag the wake later. The "few active minutes remain" test is what stops a mid-sleep
    // lull (followed by lots more stirring) from being mistaken for the exit.
    //
    // A qualifying gap is only ACCEPTED if a real out-of-bed transition corroborates it (within
    // WAKE_SNAP_MS); otherwise we keep scanning for a later gap that is corroborated. That second,
    // independent signal matters because the gap test alone is knife-edge: on 2026-08-24 a single missing
    // sample minute manufactured a 22-minute gap (threshold 20) carrying 9 trailing active minutes -
    // within 2 of flipping - which put the wake 40 minutes early on staging while prod, reading the same
    // camera, got it exactly right. Scanning on rather than giving up at the first candidate is what lets
    // that bogus gap be skipped and the real departure still be found.
    //
    // Corroboration does most of the discriminating here - see MAX_POST_EXIT_ACTIVE_MIN for why that cap
    // is 20 and not the 10 it started at (real exits leave 5-8 trailing minutes; the one corroborated
    // mid-night impostor on record leaves 31).
    //
    // The transition must be an `out_of_bed` specifically: accepting any transition would let an
    // `into_bed` vouch for a departure, which is how the other child's wake landed 53 minutes late (that
    // bed kept registering motion long after the child was carried out, and the nearest marker was an
    // into-bed). If nothing corroborates any gap we keep the movement-only wake rather than guess.
    // A single active minute inside an otherwise dead-flat bed does not mean the bed is occupied — it
    // means somebody reached into it. Measured 2026-08-29 (Child B, prod): the child was up for the day
    // at 06:00 and the bed then read EXACTLY 0.0000 for 47 minutes, broken by two lone minutes (06:14
    // at 0.018 and 06:33 at 0.449 — an adult's arm). Those two chopped one real 47-minute absence into
    // runs of 13, 18 and 9, none reaching MORNING_ABSENCE_MIN, so the true departure was never offered
    // as a candidate at all and the wake landed on the next gap that happened to be long enough: 06:47,
    // 47 minutes late.
    //
    // Only an ISOLATED minute is bridged. Two consecutive active minutes are a person at the bed, not a
    // passing arm, and still end the absence — that boundary is the whole safety argument here, so it is
    // pinned by a test sitting one minute under the threshold rather than comfortably clear of it.
    //
    // Both neighbours must be in range. At the very last minute of the extended timeline there is no
    // right-hand neighbour, and reading `undefined` there silently counts as "quiet" — which bridges the
    // final minute and lets a 19-minute absence measure 20, clearing MORNING_ABSENCE_MIN on evidence
    // that does not exist. Bridging rests on quiet BOTH sides; where a side cannot be observed, the
    // minute is not isolated. (`i - 1` is provably safe — `bridged` is only ever reached with j > i >= 0
    // — but it is guarded too, so the rule reads the same from either end.)
    //
    // The left-hand term is deliberately kept although it can never fire HERE, and no test can kill it:
    // for the scan below to reach an active minute j, minute j-1 must have passed the same condition,
    // and j-1 cannot have been bridged (bridging j-1 requires j to be quiet), so j-1 is always quiet by
    // the time this is asked. It states the rule — isolated means quiet on BOTH sides — rather than the
    // half of it this particular caller happens to need, and it stays correct if the scan is ever
    // restructured. Do not "simplify" it away on the evidence of a passing suite.
    // ⚠️ STRICT `=== true`/`=== false`, not truthy/falsy (issue #350) — cribActExt is now tri-state, and
    // an unobserved neighbour (`null`) must NOT count as "quiet enough to bridge over". Before this, an
    // unobserved minute was indistinguishable from a confirmed-quiet one (both boolean `false`), so a
    // gap in the data next to a lone active blip could get bridged on evidence that doesn't exist.
    const bridged = (i) =>
      i > 0 && i < totalMinExt - 1 && cribActExt[i] === true && cribActExt[i - 1] === false && cribActExt[i + 1] === false;

    // Every minute the bed falls quiet is its own candidate departure. This is not a widening of the
    // candidate set — it is what PRESERVES it. The old scan walked maximal quiet runs and stepped to the
    // end of each, which was equivalent while a run ended at the first active minute; once bridging lets
    // a run jump over active minutes, that step skips candidates the old code would have examined.
    // Measured on prod's 2026-08-25 night: bridging joined the night into one 431-minute absence from
    // 23:57 which swallowed the true 05:09 departure whole, reporting the wake at 07:09 — two hours
    // late. Verified over 400k random timelines that the candidate START set is identical to the old
    // one, bridged or not; only the run extents differ.
    // ★ #700: IS THIS EXIT FAR EARLIER THAN THIS CHILD EVER GETS UP? (LEAD_FACTOR has the measurement, the
    // rule and every limit.) `farEarly` is asked at both places below that would record an exit, `best` and
    // `settlingFallback`, and only of an exit that has passed every other test there (the onset bound, the
    // reversal and settling-tail guards, the snap window) and that beats what its gap or the fallback already
    // holds. A skipped exit can neither become `best` for its gap (where it would push aside another
    // corroborating exit in the same gap) nor come back through `settlingFallback`, the settling-tail guard's
    // hand-back. A skip is a rejection like the others: the scan goes on to later gaps exactly as it does today.
    //
    // WHICH SKIPS ARE RECORDED (`wake_unconfirmed`, and the stored `wake_unconfirmed_at` that later nights'
    // history reads as this night's departure candidate): only one that CHANGED the night (PR #888 round 2,
    // Opus: a flag on a night the rule did not change taught the history a departure that never was).
    //   - at `best`: always. A skipped `best` sits in a gap no later than whatever is finally accepted, so it is
    //     the exit the scan would have taken without the rule (or one in the same gap, at the same lead).
    //   - at `settlingFallback`: only when NO `best` wins the scan AND no `best`-site skip was recorded. The
    //     settling-tail guard had already set that exit aside, so if a later `best` wins the rule changed nothing;
    //     if none does, the hand-back would have been the night's departure, and the skip did change it, unless a
    //     `best`-site exit was skipped too: without the rule that later `best` would have won over the hand-back,
    //     so IT is the exit the rule changed, and the earlier fallback one must not take its place (round 3,
    //     Opus D1, found by a probe).
    // Being recorded is not proof the exit would have been the wake: a later exit in the same gap that sits
    // closer to the gap's start can still replace a `best`. Both are within WAKE_SNAP_MS of the gap's start, so
    // they are at most 10 minutes apart (5 either side of it; in practice an exit is logged in the minute the
    // bed empties), which bounds how far the stored candidate can be from the exit that would have been taken:
    // a small imprecision in the history's lead, never in the night's wake.
    //
    // CHEAP AND CAUSAL. The child's history is read at most once per computeNight, and only for an exit whose
    // lead could trip the rule at all: no threshold is below LEAD_FACTOR x LEAD_FLOOR_MIN, so an exit closer to
    // the window end than that (every ordinary morning) is taken without a query. Only earlier nights are read
    // (earlyExitThresholdMin).
    //
    // The lead is measured from the exit TRUNCATED TO ITS MINUTE, as a stored wake is (toSqlUtc), so it is on
    // the same footing as the stored history it is compared with. Against a whole-minute threshold (every one
    // the writer can produce: window_end and wake_at are whole minutes) the verdict is the same as for the
    // exact instant, because the truncated lead is the exact one rounded up and the test is a strict `>`.
    //
    // `endUtc` is the night's own window end (the `window_end` of the result), never the scan's lookahead: an
    // exit after the window closes has a negative lead and is never skipped.
    const windowEndMs = endUtc.getTime();
    let threshold; // undefined until read; then null (too little matching history, the rule is off) or minutes
    // The skip record for exit `t` when the rule skips it, else null. Records nothing itself: the two sites below
    // decide what to keep (WHICH SKIPS ARE RECORDED, above).
    const farEarly = (t) => {
      const exitMs = txMs(t.created_at);
      const leadMin = (windowEndMs - Math.floor(exitMs / 60000) * 60000) / 60000;
      if (leadMin <= LEAD_FACTOR * LEAD_FLOOR_MIN) return null;
      if (threshold === undefined) threshold = earlyExitThresholdMin(childId, nightDate, tz, windowEndMs);
      if (threshold == null || leadMin <= threshold) return null;
      return { ms: exitMs, at: t.created_at, lead_min: leadMin, threshold_min: threshold };
    };
    // #618: the same test by an exit's time, for the veto after the scan (see `settlingSkips` above). A yes/no only:
    // the veto records nothing (see there for why `wake_unconfirmed` is left as the scan set it).
    farEarlyAt = (at) => farEarly({ created_at: at }) != null;
    // The EARLIEST recorded skip is the one reported (and stored). The scan meets exits roughly in time order, but
    // one exit can be asked about for two gaps and a later gap can snap to an earlier exit, so it is compared, not
    // assumed.
    const noteFlag = (f) => {
      if (earlyExitFlagged == null || f.ms < earlyExitFlagged.ms) earlyExitFlagged = f;
    };
    // The earliest fallback-site skip, recorded only if no `best` wins (after the scan), and whether one did.
    let fallbackSkipped = null;
    let bestTaken = false;

    // The best exit that ONLY the settling-tail guard rejected, kept across every candidate gap. See
    // the guard for why: it must never be the reason a night reports no wake at all.
    let settlingFallback = null;
    const firstMin = Math.max(algoOnset, 0);
    const reportedOnset = USE_TRANSITION_TIMES && transitionOnset != null ? transitionOnset : algoOnset; // #1356
    for (let i = firstMin; i < totalMinExt; i++) {
      // ⚠️ STRICT checks against cribActExt's tri-state (issue #350): an absence may only begin, and
      // only extend through, a minute CONFIRMED quiet (`=== false`) or a bridged isolated blip. An
      // unobserved minute (`null`) is neither — it must stop a candidate run exactly like a confirmed
      // active one does, not silently extend it the way the old boolean-only array let it.
      if (cribActExt[i] !== false) continue; // an absence begins on a CONFIRMED quiet minute
      if (i > firstMin && cribActExt[i - 1] === false) continue; // ...and only on the FIRST quiet one of a lull
      let j = i;
      while (j < totalMinExt && (cribActExt[j] === false || bridged(j))) j++; // [i, j) is an empty run
      if (j - i >= MORNING_ABSENCE_MIN && activeSuffix[i] <= MAX_POST_EXIT_ACTIVE_MIN) {
        const emptyStartMs = analysisStartUtc.getTime() + i * 60000;
        let best = null;
        for (const t of transitions) {
          if (t.type !== TRANSITION.OUT_OF_BED) continue;
          // The corroborating exit must not PRE-DATE onset. The gap already starts at or after onset,
          // but the snap window let a transition up to WAKE_SNAP_MS EARLIER vouch for it — and at
          // bedtime the nearest out_of_bed is the parent walking away from the bed they have just put
          // the child into. Prod, 2026-08-26: onset 19:23, the mother left at 19:20, and that
          // three-minutes-earlier event corroborated a gap starting at onset — reporting the morning
          // wake as 19:20 and the whole night as 0h00m asleep. A departure before the child fell asleep
          // is not a departure. Latent until onset moved earlier; the earlier onset merely exposed it.
          //
          // #1356: measured from the onset the night will REPORT, not from `algoOnset`. A room quiet as the window
          // opens, a parent leaving at 19:01, the child put down at 19:35 and asleep at 19:50: the start moves to 19:50
          // after this scan, so 19:01 passed here and became the wake, 49 minutes before the start and 0 minutes asleep.
          // Only this test moves. The scan itself still begins at `algoOnset`: beginning it at the later onset would
          // open a gap in the middle of a lull, and a parent leaving minutes after the settle could then vouch for it.
          if (txMs(t.created_at) < analysisStartUtc.getTime() + reportedOnset * 60000) continue;
          // AN EXIT THAT WAS REVERSED IS NOT A DEPARTURE. If the child is back in bed inside the
          // absence this gap claims, the claim is false on its own terms — so the window is
          // MORNING_ABSENCE_MIN itself rather than a new number to tune.
          //
          // ★ Measured on the 10-night holdout scored 2026-09-09. Child B's wake was reported -121,
          // -158, -102 and -30 minutes early on four of ten nights. Every one is the same shape: he
          // stirred, it registered as an out_of_bed, he was back in bed 1-3 minutes later, and then
          // slept so still that the bed read empty (MOTION_ACTIVE) for hours. The into_bed that
          // falsifies the gap was already in the table and nothing looked at it.
          //
          // ⚠️ Peak cannot do this job: the REAL exits (0.021-0.039) are often weaker than the false
          // ones. Nor can a lower empty-bed threshold — micro-motion above OCCUPANCY_MIN_PEAK is
          // 13-15% of the false gaps and 13-18% of the correct ones, i.e. it does not separate them.
          //
          // ⚠️ The bound has to be short. On the same night the TRUE 05:49 exit was followed by an
          // into_bed at 06:58, 69 minutes later, when he was put down again — rejecting an exit for
          // any later return would have broken the night this fixes. Both directions are pinned by
          // tests.
          //
          // ⚠️⚠️ THE RETURN MUST BE CORROBORATED BY AN OCCUPIED BED. This half is not optional, and
          // leaving it out is a worse bug than the one being fixed. The first version of this guard
          // trusted the bare transition row; an adversarial review showed that a SPURIOUS into_bed
          // after a genuine departure then rejects it, the scan finds no later candidate, and the
          // night reports `wake_at = null` — "still asleep" for a child who plainly got up. With 62%
          // of transitions on record as provably wrong (same type twice in a row), an uncorroborated
          // into_bed is this classifier's documented failure mode, not a hypothetical.
          //
          // ⚠️ Corroborate at OCCUPANCY_MIN_PEAK, NOT MOTION_ACTIVE. The whole case being fixed is a
          // child who returns and then lies very still, so demanding real movement after the return
          // would reject exactly the nights this exists for. Measured on the four false gaps: 80-84%
          // of minutes sit below 0.0005, but 13-15% carry micro-motion above it, while a genuinely
          // empty bed reads dead throughout. Micro-motion is what separates "he came back" from "the
          // classifier imagined it".
          // (The rule is `reversedBy`, defined with the witnesses above, because the settling-tail guard's cut
          // applies the same one to a LATER exit: issue #914, departureCutIdx.)
          if (reversedBy(t)) continue;
          // AN EXIT THE CHILD NEVER LEFT FOR. The guard above rejects an exit that a later `into_bed`
          // reverses — but it is a test on ONE transition, and the failure it exists for arrives as a
          // CLUSTER. The classifier emits `out → in → out` for a single climb-back-in, and the third
          // marker, seconds after the return, is not itself reversed by anything: nothing follows it.
          // So it corroborates the very gap the second marker just falsified, and the rejection buys
          // three minutes instead of the night.
          //
          // ★ Measured, prod 2026-09-09 (the owner reported it: "he got out but went back to bed a few
          // minutes later"): `out 20:41:30`, `into_bed 20:43:57`, `out 20:44:36` — then nothing until
          // 05:17. The child sleeps so still that, once the climb back in is over, the bed has only 2
          // (prod) / 4 (staging) active minutes before 05:17, the first at 23:17, so the gap passes
          // MORNING_ABSENCE_MIN and MAX_POST_EXIT_ACTIVE_MIN on its own terms. Reported: wake 20:41,
          // **asleep 1h15m**. Proved by ablation on a prod snapshot — deleting that one row alone moves
          // the night to 05:17 and 9h51m.
          //
          // ⚠️ That bed does NOT read "EXACTLY 0.0000", as this comment used to say, and the witness below
          // now depends on the difference. Most minutes are 0, but 10 (prod) / 11 (staging) of the 150
          // after the return carry micro-motion, sparsely: one (prod) or two (staging) in the first seven
          // minutes, then none until 91 minutes in; the sixth arrives 133 minutes in on prod. So this
          // night is only believed while the witness window is at least 134 minutes long (pinned by a
          // test), and a still child who climbs back in and then REALLY leaves inside about two hours
          // has no witness yet: that tail stands and the reported wake is too early (also pinned, as the
          // known limit it is).
          //
          // This is the same predicate as the reversal guard with the window on the other side, and the
          // corroboration requirement is kept for the same reason: an UNCORROBORATED `into_bed` would
          // let this classifier's documented failure mode (62% of transitions are provably wrong)
          // veto a genuine departure and report `wake_at = null` — "still asleep" for a child who got
          // up, which is worse than the bug being fixed.
          //
          // ⚠️⚠️ THE CORROBORATION IS A STILL SLEEPER, NOT MERELY AN OCCUPIED BED (issue #598). It used to
          // be bedOccupiedFrom, the reversal guard's witness: 3 minutes of ANY motion over
          // OCCUPANCY_MIN_PEAK. That counts ACTIVE minutes, and after a real morning exit the bed's active
          // minutes are a parent (stripping it, tidying, reaching in), which MAX_POST_EXIT_ACTIVE_MIN
          // deliberately lets through. Measured on the night of 2026-10-03, both databases: a child's real
          // 07:12 exit had a stray `into_bed` 51 s before it, and the bed was empty after it apart from a
          // parent at it from 08:10 to 08:39. Its witness window held 14-16 occupied minutes, every one
          // ACTIVE (the climb out, that parent, the next exit's own movement), and not one quiet. The
          // old witness believed the stray return on the strength of that parent an hour later and skipped
          // the real exit; once the next exit (09:27) had its own 20 quiet minutes, the stored wake moved
          // from 07:12 to 09:27 and froze there. On the nights measured then, the wrong skips had 0-3 QUIET
          // minutes and the labelled right ones 10 or more, while the raw occupied counts overlap.
          // bedQuietlyOccupiedFrom counts only the quiet kind.
          //
          // ⚠️⚠️ ...AND ONLY UNTIL THE CHILD LEAVES AGAIN (issue #914). That 0-3 / 10+ split did not hold: after a
          // real exit an EMPTY bed reads faint noise on a few % of minutes, every such minute counts as quiet, and
          // the count grows with the clock (2026-10-30, one child, staging: 5, 8, 8 and 10 at window end + 1, 31, 61
          // and 109 minutes, the exit the real wake). The claim this guard makes is "he came back and STAYED", and a
          // minute after a later real departure cannot vouch for a stay: by then the bed is empty or an adult is at
          // it. So the witness stops at the first later `out_of_bed` that is a departure (departureCutIdx: strictly
          // later, not a settling tail by the time rule only, not reversed). No threshold moved and no number
          // was added. The nights, the alternatives that were measured and failed, and the limits are at
          // SETTLING_WITNESS_MIN_QUIET.
          //
          // On the measured nights every night this changed moved EARLIER. That is not a rule: in
          // principle a night can also move later, when a real exit that used to be set aside is now
          // found where the old answer was an earlier one (for instance an evening tail the fallback
          // handed back because the real morning exit had been set aside as well).
          //
          // That is also why tightening the witness window, which the fallback comment below says was
          // tried and failed, could not have worked: a shorter window counts the same mixture. On the
          // 2026-10-03 night the parent's first active minute is 59 minutes after the stray return, and
          // on the 2026-09-09 night only 2 minutes of any motion fall in the first 90 after the return
          // on prod (4 on staging), so on prod any window short enough to leave out that parent also
          // loses the night this guard was built for. The window was never the problem; the kind of
          // minute was. (The 2026-08-31 real exit that comment cites cannot be split into quiet and
          // active minutes any more: its samples have aged out of both databases.) That comment is kept
          // as written, with one note where it says every post-exit active minute corroborates: true of
          // the old witness only. Its conclusion stands: a bed that keeps micro-moving after the child
          // has gone still corroborates a stray return, so the guard still must not have a veto.
          //
          // ⚠️⚠️ `<=` ON THE ORDERING, NOT `<`. `bed_transitions.created_at` has one-second resolution,
          // so an `into_bed` and an `out_of_bed` at the IDENTICAL second are representable — and that
          // is the strongest case for this guard, not an exclusion: if the two cannot even be ordered,
          // nothing can establish that the child left. An adversarial review found the tie escaping.
          // (The time test is isSettlingPair, shared with the #914 cut.)
          const settlingTail = transitions.find((back) => isSettlingPair(back, t)
            // ⚠️ txIdx, not a hand-rolled floor — same reason as the reversal guard above.
            && bedQuietlyOccupiedFrom(txIdx(back.created_at), departureCutIdx(t)));
          // ★ #917, THE SHADOW PASS ONLY (`run.sensor` is null on the real night, so this is false there and the scan
          // is exactly what it was): the ESPHome sensor contradicts the exit when a person's vital signs were measured
          // at the bed in at least 6 of the 10 minutes after it (lib/sleepSensor.js has the rule, its numbers and the
          // nights behind them). Asked here, after the onset bound and the reversal guard, exactly where the
          // measurement asked it, and the exit is then treated EXACTLY like a settling-tail skip, through the same
          // branch: it can come back as `settlingFallback` when nothing later qualifies, it is recorded in
          // `settlingSkips` for the #618 hand-back, and the smaller-`dt` choice applies. So the shadow, like the guard,
          // is never the reason a night has no wake. Because it only shadows, those behaviours are kept AS MEASURED and
          // pinned by tests (sleep-sensor-shadow.test.js, and the #618 hand-back of a rejected exit in
          // sleepAnalysis.test.js, "#917 S13"), including the clock-dependent one plan review found: a
          // rejected real exit can come back as the fallback early in the morning and lose to a later exit once that
          // one qualifies, so the shadow wake can move with the clock. Deliberately NOT asked by departureCutIdx
          // (#914) or detectMidnightEpisodes: a contradicted exit still cuts a witness and still bounds an episode.
          //
          // WHAT IS COUNTED (code review of #917, Opus): only a CANDIDATE, an exit within WAKE_SNAP_MS of this gap's
          // start (the guard is asked about every exit on every gap, most of them far from it). Into `sensor_rejects`
          // goes a candidate the rule alone set aside (not one the settling-tail guard had already set aside), counted
          // once by its row however many gaps it is a candidate for: an exit far from every gap (a parent's visit after
          // the wake) is never a departure, so rejecting it changes nothing and it is not counted. And `readable`
          // records whether any candidate's ten minutes held a known minute (sensorWindowReadable): computeNight stores
          // no shadow at all for a night where none did, because the sensor then said nothing about any exit the rule
          // could have changed.
          // ⚠️ The sensor's end bound (the evidence cutoff, the replay clock) can never matter HERE: a candidate is at
          // most WAKE_SNAP_MS after the start of a gap that needs MORNING_ABSENCE_MIN observed minutes, so its ten
          // minutes end at least 5 minutes before the evidence does. The bound stays (sensorMinutesFor must never hand
          // back the future), but no night can show it; the mutation catalogue lists that mutant as equivalent.
          const dt = Math.abs(txMs(t.created_at) - emptyStartMs);
          let sensorRejects = false;
          if (run.sensor != null) {
            const sensorExitIdx = txIdx(t.created_at);
            sensorRejects = sensorContradictsExit(run.sensor.minutes, sensorExitIdx);
            if (dt <= WAKE_SNAP_MS) {
              if (sensorWindowReadable(run.sensor.minutes, sensorExitIdx)) run.sensor.readable = true;
              if (sensorRejects && !settlingTail) run.sensor.rejected.add(t);
            }
          }
          if (settlingTail || sensorRejects) {
            // ⚠️⚠️ THIS GUARD MUST NEVER BE THE REASON A NIGHT HAS NO WAKE AT ALL — the same rule the
            // reversal guard's corroboration exists to satisfy, and an adversarial review showed the
            // corroboration alone does not achieve it here.
            //
            // Why not: the two directions are asymmetric. Forward, the claim is "he came back and
            // stayed", so occupancy over the next 150 minutes is exactly the right evidence. Backward,
            // the claim is "he was in bed one second ago" — and 150 minutes of hindsight cannot speak
            // to that. Worse, MAX_POST_EXIT_ACTIVE_MIN deliberately ALLOWS up to 20 active minutes
            // after a real departure (the documented parent-handles-the-bed case), and every one of
            // them corroborates (under the old witness, any motion; the quiet witness now ignores
            // them, issue #598). Demonstrated: a genuine 05:50 exit, a spurious `into_bed` 30 s
            // before it, and a parent tidying the bed at 06:30 — the exit was rejected, no later
            // candidate existed, and the night reported `wake_at = null`, "still asleep" for a child
            // who had got up. That is worse than the wrong TIME this guard exists to fix.
            //
            // Tightening the witness window was tried and does not work: on the real nights the false
            // tail and a REAL exit both show exactly 3 occupied minutes in the following 30. So the
            // guard keeps its reach and gives up its veto instead — it may SKIP an exit in favour of a
            // later one, but if there is no later one it hands this one back. (#618: and if the later one
            // is then discarded by the #509 veto after the scan, the veto hands this one back too, when
            // the quiet stretch it found is this exit's own gap: see `settlingSkips` and the veto.)
            //
            // ...unless the lead test skips it (#700): the hand-back exists so that this guard is never the
            // reason a night has no wake, and an exit hours earlier than this child ever gets up is not one
            // to hand back. Without this, a false 20:30 exit that happened to sit behind a stray into_bed
            // would return through here and end the night exactly as before. Its skip is kept aside, not
            // recorded: it changed the night only if no `best` wins (see after the scan).
            if (dt <= WAKE_SNAP_MS && (settlingFallback == null || dt < settlingFallback.dt)) {
              const earlyFallback = farEarly(t);
              if (earlyFallback) {
                if (fallbackSkipped == null || earlyFallback.ms < fallbackSkipped.ms) fallbackSkipped = earlyFallback;
              } else settlingFallback = { dt, ms: txMs(t.created_at), at: t.created_at, gapStart: i };
            }
            // #618: and every such skip, per gap, for the #509 veto below the scan. Recorded whatever `settlingFallback`
            // already holds and whatever the lead test would say (that is asked at the veto): this list only says
            // "this gap's departure was set aside as the tail of a return"; the veto decides whether it comes back.
            if (dt <= WAKE_SNAP_MS) settlingSkips.push({ gapStart: i, dt, ms: txMs(t.created_at), at: t.created_at });
            continue;
          }
          // #700: asked last, so the history is consulted only for an exit that would otherwise become `best`.
          if (dt <= WAKE_SNAP_MS && (best == null || dt < best.dt)) {
            const earlyBest = farEarly(t);
            if (earlyBest) noteFlag(earlyBest);
            else best = { dt, ms: txMs(t.created_at), at: t.created_at, gapStart: i };
          }
        }
        if (best) { transitionExitMs = best.ms; exitTransitionAt = best.at; selectedGapStart = best.gapStart; bestTaken = true; break; } // corroborated departure - the morning exit
      }

    // Nothing survived, and the settling-tail guard is the only reason: hand back what it skipped
    // rather than report a child who plainly got up as still asleep. See that guard for the evidence.
    // Deliberately NOT extended to the reversal guard — that one has its own corroboration and its own
    // tests, and widening it here would be a second, unmeasured change.
    if (transitionExitMs == null && settlingFallback != null) {
      transitionExitMs = settlingFallback.ms;
      exitTransitionAt = settlingFallback.at;
      selectedGapStart = settlingFallback.gapStart;
    }
    }
    // #700: after the scan's loop (the hand-back just above sits INSIDE it, whatever its indentation suggests).
    // A fallback-site skip changed the night only when no `best` won and no `best`-site exit was skipped: then the
    // hand-back would have been the departure (WHICH SKIPS ARE RECORDED, above the scan).
    if (!bestTaken && earlyExitFlagged == null && fallbackSkipped) noteFlag(fallbackSkipped);
  }

  let transitionExitIdx =
    transitionExitMs == null ? null : Math.floor((transitionExitMs - analysisStartUtc.getTime()) / 60000);

  if (USE_TRANSITION_TIMES && transitionOnset != null) onset = transitionOnset;

  // The single into_bed the timeline may draw for onset: the put-down that actually started this sleep.
  // Take the LATEST into_bed at or before onset that is close enough to have caused it, then walk BACK
  // through the settling episode it belongs to (see PUTDOWN_EPISODE_GAP_MIN) and draw the START of that
  // episode — the moment a parent would call bedtime.
  //
  // Neither end of that alone is right, which is why it is both. Taking the latest event reports the
  // last re-settle as the bedtime (2026-08-26 Child B: put down 19:10, marker 19:19 — which was actually
  // his mother leaving, misread as an arrival). Taking the earliest that passes the onset guards reports
  // the first attempt on a night with several (2026-08-27 Child B: marker 19:29 for a 19:36 put-down).
  // Anchoring on the latest and then walking back over the episode gets 2026-08-26 Child B to 19:11
  // (observed 19:10) and 2026-08-27 Child B to 19:29 (observed 19:28).
  //
  // Deliberately NOT the into_bed that transitionOnset iterates to. That loop stops at the EARLIEST
  // into_bed with any qualifying quiet run after it, then clamps the result up to algoOnset, so its
  // marker can be hours adrift of the sleep it dated (on 2026-08-26 it pointed at a 16:33 afternoon
  // event). Harmless while the value was only clamped; wrong the moment it is drawn on a timeline.
  const putDownsBeforeOnset = transitions
    .filter((t) => t.type === TRANSITION.INTO_BED)
    .map((t) => ({ at: t.created_at, idx: txIdx(t.created_at) }))
    .filter((p) => p.idx <= onset && onset - p.idx <= maxSettleMin)
    .sort((a, b) => a.idx - b.idx);
  let onsetTransitionAt = null;
  if (putDownsBeforeOnset.length) {
    let first = putDownsBeforeOnset.length - 1; // the closest put-down before the settle
    while (first > 0 && putDownsBeforeOnset[first].idx - putDownsBeforeOnset[first - 1].idx <= PUTDOWN_EPISODE_GAP_MIN) first--;
    onsetTransitionAt = putDownsBeforeOnset[first].at;
  }

  // Mark minutes that belong to a qualifying awakening after onset. A run bridges short quiet gaps
  // (<= WAKE_GAP_MIN) so intermittent noise/movement — a child fussing on and off, or moving in and out
  // of view — reads as ONE wake rather than being split into sub-threshold stirs. A run qualifies when
  // it contains >= WAKE_ACTIVE_MIN active minutes; it's trimmed to its first/last active minute.
  //
  // #1159: wake detection uses the sustained-sound exception through the full window, including
  // the former first-30-minute grace. Onset above remains stricter.
  // Mark minutes belonging to a qualifying wake run within activeArr's [from, to) range, writing true
  // into inWakeArr. Factored out (issue #352) so the post-window metrics extension below can re-run the
  // IDENTICAL algorithm over more data as a genuinely separate invocation, rather than by hand-copying
  // it — see the call for algoSleepEnd just below, which stays bounded at totalMin no matter what, and
  // the second call further down which does not.
  function markWakeRuns(activeArr, from, to, inWakeArr) {
    forEachWakeRun(activeArr, from, to, (start, last) => {
      for (let j = start; j <= last; j++) inWakeArr[j] = true;
    });
  }

  // Bridge short quiet gaps (<= WAKE_GAP_MIN) directly between already-true stretches of inWakeArr,
  // with NO activity-count threshold — unlike markWakeRuns, which bridges gaps only while growing a
  // candidate run it will then gate on WAKE_ACTIVE_MIN. Needed because detectMidnightEpisodes ORs an
  // episode's minutes into inWake directly (deliberately bypassing markWakeRuns and its threshold —
  // the whole point of an episode is to count regardless of WAKE_ACTIVE_MIN), so accumulateMetrics
  // sees a hand-edited array markWakeRuns never bridged. Found by adversarial review: an episode
  // 1-3 minutes from an adjacent activity-based wake was counted as a SECOND wake instead of extending
  // the first, contradicting this file's own WAKE_GAP_MIN convention (a short gap is one wake, not two).
  function bridgeWakeGaps(inWakeArr, from, to) {
    for (let i = from; i < to; ) {
      if (!inWakeArr[i]) { i++; continue; }
      let k = i;
      while (k < to) {
        if (inWakeArr[k]) { k++; continue; }
        let g = k;
        while (g < to && !inWakeArr[g]) g++;
        if (g < to && g - k <= WAKE_GAP_MIN) {
          for (let j = k; j < g; j++) inWakeArr[j] = true;
          k = g;
          continue;
        }
        break;
      }
      i = k;
    }
  }

  let inWake = new Array(totalMin).fill(false);
  markWakeRuns(activeForWake, onset, totalMin, inWake);

  // Final (morning) wake = start of the wake run that reaches the window end; else still asleep at end.
  let sleepEnd = totalMin; // exclusive
  if (inWake[totalMin - 1]) {
    let j = totalMin - 1;
    while (j >= onset && inWake[j]) j--;
    sleepEnd = j + 1;
  }
  // ⚠️ CAPTURED AS A NUMBER, NOT RE-DERIVED, and computed ONLY from the call above (bounded at
  // totalMin). This is what keeps wake_at_algo — the movement-only "shadow" figure kept explicitly
  // comparable night by night for holdout scoring — independent of the metrics extension below: even
  // though `inWake` itself is about to be REPLACED wholesale by a second, longer-ranging call, this
  // plain number can never change as a result (issue #352). Do not derive wake_at_algo from `inWake`
  // after this point.
  const algoSleepEnd = sleepEnd;
  // ⚠️ #509 — THE MORNING WAKE MUST NOT DEPEND ON THE CLOCK. Here, and only here, is A (algoSleepEnd) known
  // (it is captured just above, after onset moved and the wake runs were marked), so the check cannot sit
  // inside the departure scan. A corroborated exit T that is later than A is discarded when the bed was
  // strictly quiet for MORNING_ABSENCE_MIN minutes in between (see quietStretchBeforeExit for the nights
  // and the evidence); the wake, the metrics span, the timeline marker and the child-out interval then
  // all fall back to A together, because they all read these three variables, unless the stretch is the gap of
  // an exit the settling-tail guard set aside: then they all move to THAT exit together (#618, the hand-back
  // below). `wake_at_shadow` keeps the raw exit T either way (it is documented as "recorded whether or not
  // adopted").
  //
  // Reached only when: the night is complete (the scan ran), A exists (`< totalMin`: a child quiet at the
  // window end has no A and keeps T, "knowing they got up beats still asleep"), an exit was adopted, and
  // the bed moved enough all night to be an occupied one (`maxBedPeak >= EMPTY_BED_MAX_PEAK`). That last
  // condition is not cosmetic: discarding T shortens the metrics span to A, and on a night the bed barely
  // moved that leaves 0 wakes and 0 awake minutes, which the empty-bed gate below would call `empty`
  // (a real wake turned into "nobody slept here"; verified on a synthetic night in plan review).
  //
  // What this means for someone else's house: the rule trusts "a strictly quiet bed inside the final awake
  // run is an absence". A mic that hears the whole house starts that run early, and the later, correct exit
  // is then set aside: the wake is EARLY (the start of the activity, or a skipped exit inside the stretch,
  // #618), never missing. A zone painted so a
  // departure never reads quiet has the opposite effect: no stretch exists, so the rule does nothing and
  // the later exit stands, as before. A child who fusses, falls back asleep and is carried out later is
  // reported at the fuss, and so is one who got out, was logged back in bed, and left again later (the scan's
  // reversal guard would reject that first absence; this rule does not look for the return, unmeasured, #509
  // review). It judges ONE selected gap: the scan can still switch to a different gap as the morning goes on
  // (it drops a gap once more than 20 minutes of bed activity follow it, and that count grows with the
  // clock). The switch is inherited, but the veto does NOT leave it as it was: it can turn "the first gap,
  // then the later exit" into "the movement-only wake, then the later exit", a longer move in the other
  // direction (pinned by the '#509 known limit' test; measured on 2026-10-01 and 2026-09-19). Calibrated
  // on two children in one house over 30 nights (no untouched validation set); see KNOWN-ISSUES.
  const rawExitMs = transitionExitMs;
  // The stretch [start, end, trailing] when the veto fires, else a falsy value (false, or quietStretchBeforeExit's null).
  const vetoStretch = USE_TRANSITION_TIMES && transitionExitIdx != null && !inProgress && algoSleepEnd < totalMin
      && selectedGapStart != null && maxBedPeak >= EMPTY_BED_MAX_PEAK
      && quietStretchBeforeExit(cribActExt, algoSleepEnd, selectedGapStart, MORNING_ABSENCE_MIN, MAX_POST_EXIT_ACTIVE_MIN);
  if (vetoStretch) {
    // ★ #618 (a sibling of its §2, not §2 as the issue describes it): THE HAND-BACK. When the stretch the veto found is
    // the gap of an exit the settling-tail guard set aside (a `settlingSkips` record whose gap starts inside
    // [start, end)), that exit is the wake instead of A. The stretch is, in quietStretchBeforeExit's own words, the
    // departure "had an out_of_bed happened to land beside it": here one did, and the guard set it aside only in
    // favour of a later exit, which this rule has just discarded. "No later exit survived" is exactly when the guard
    // hands its exit back (the fallback in the scan), so this adds no new rule and no new number; it applies the
    // guard's own contract to a discard that happens after the scan.
    //
    // ★ Measured: 2026-10-30, one child, staging. True wake 06:29 (the owner saw it). The exit 06:29:56 had an
    // `into_bed` 51 s before it and was skipped on a witness of 8-10 quiet minutes that all came after the child had
    // left (see SETTLING_WITNESS_MIN_QUIET); the stretch was 06:30-06:57 and the later exit 06:57:12 (the child back
    // in the room: a real event, after the wake). The wake read 06:29 at 07:08 (the fallback: nothing later had its
    // 20 quiet minutes yet) and 06:13, the movement-only wake, from about 07:18 on. With this it is 06:29 at every
    // clock. On snapshots of both databases (2026-10-31, every child-night with samples, eight clocks) it is the only
    // child-night where the veto fires with such a skip (within WAKE_SNAP_MS, not far early) in its stretch: ONE
    // night of evidence.
    //
    // The conditions, and why each:
    //   * the record's gap start inside [start, end). In a strictly quiet stretch that is the stretch's own start (the
    //     scan opens a gap only on the first quiet minute after one that is not), and on the measured night the
    //     skip's gap start (06:30) is the stretch's start. A skip whose gap opened before A, in another stretch, or in
    //     T's own gap (the exit just discarded, or its tail: the '#509 C10' night) is not this departure. Nor is an
    //     evening tail, which can hold the smaller `dt` and so `settlingFallback` (the 2026-09-09 shape).
    //   * not far earlier than this child gets up (#700), for the reason the scan's fallback refuses one too: the
    //     hand-back exists so a night is never left without a wake, not to revive an exit the lead test rejects.
    //     `wake_unconfirmed` is NOT touched: the scan already decided what it records, and what stands instead is A,
    //     the wake the night then stores, so #700's history (it reads the stored wake when nothing was flagged) learns
    //     exactly what it learnt before #618.
    //   * the smallest `dt`, the scan's own choice between candidate exits.
    //   * the exit's minute by txIdx, the helper the scan uses, never a longhand conversion (an exit at :56 s, like
    //     the measured one, is a minute later under Math.round, and the metrics span would end there).
    //
    // ⚠️ Deliberately NOT re-checked: the exit handed back is not put through the veto again. Its own gap can have a
    // strictly quiet stretch before it, one this call skipped because more than MAX_POST_EXIT_ACTIVE_MIN non-quiet
    // minutes lay between it and T, though not between it and this exit. The result is still bounded: before T (its gap
    // ends at least MORNING_ABSENCE_MIN before T's opens), no more than WAKE_SNAP_MS before A (its gap opens at or
    // after A, and an exit may sit up to WAKE_SNAP_MS before its gap, exactly as a `best` exit may: pinned by '#618
    // H10'; the plan said "never earlier than A", which is true of the gap, not of the exit), and never a wake from
    // nothing. The cost, pinned by '#618 H8': on such a night the scan's own fallback IS vetoed early in the morning
    // (the wake reads A), and the same exit comes back once a later exit qualifies, so the wake moves later with the
    // clock where it used to stay at A.
    //
    // ⚠️ KNOWN LIMIT: a FALSE settling pair is handed back as readily as a real one. If the exit set aside was itself
    // a classifier error (the child still in the bed: a stray `into_bed` + `out_of_bed` pair, quiet micro-motion as
    // the witness), it becomes the wake where A was the better answer. The scan's fallback already does this whenever
    // no later exit qualifies (the 07:08 run on the measured night did); this extends it to a later exit the veto
    // discards. An empty bed reading faint noise and a still child read the same here, so it is pinned by a test,
    // not excluded.
    //
    // For someone else's house: nothing new was measured or tuned. It rests on one night of two cameras in one house,
    // and on the settling-tail guard's witness, which that night read an empty bed as a still sleeper. It changes only
    // a night where the veto fires AND the guard set aside an exit whose gap opens the stretch; every other night is
    // computed exactly as before (KNOWN-ISSUES, #509 and #598).
    const [stretchStart, stretchEnd] = vetoStretch;
    let handBack = null;
    for (const skip of settlingSkips) {
      if (skip.gapStart < stretchStart || skip.gapStart >= stretchEnd) continue;
      if (handBack != null && skip.dt >= handBack.dt) continue;
      if (farEarlyAt(skip.at)) continue;
      handBack = skip;
    }
    if (handBack) {
      transitionExitMs = handBack.ms;
      exitTransitionAt = handBack.at;
      transitionExitIdx = txIdx(handBack.at);
      selectedGapStart = handBack.gapStart; // read by nothing below; kept true to what was adopted
    } else {
      transitionExitMs = null;
      exitTransitionAt = null;
      transitionExitIdx = null;
    }
  }
  // #670 (see LATE_EXIT_QUIET_MIN). Beside the #509 veto because it moves the same variables together: the wake, the
  // metrics span, the timeline marker and the child-out interval. `wake_at_shadow` keeps the raw exit.
  if (USE_TRANSITION_TIMES && !inProgress && transitionExitMs != null && transitionExitMs > endUtc.getTime()
      && maxBedPeak >= EMPTY_BED_MAX_PEAK) {
    let light = null;
    for (let i = transitionExitIdx - LATE_EXIT_LIGHT_MIN; i <= transitionExitIdx && light == null; i++) {
      if (lightMinutes.has(i)) light = i;
    }
    const moves = [];
    for (let i = Math.max(onset, 0); light != null && i < light; i++) {
      if (cribActExt[i] === true && !lightMinutes.has(i)) moves.push(i);
    }
    let burstEnd = null; // first minute after the last burst
    for (let k = moves.length - 1; k >= LATE_EXIT_BURST_MOVES - 1 && burstEnd == null; k--) {
      if (moves[k] - moves[k - LATE_EXIT_BURST_MOVES + 1] < LATE_EXIT_BURST_SPAN_MIN) burstEnd = moves[k] + 1;
    }
    let still = 0;
    if (burstEnd != null) for (let i = burstEnd; i < light; i++) if (cribActExt[i] === false) still++;
    if (burstEnd != null && burstEnd < totalMin && totalMin - burstEnd <= LATE_EXIT_BURST_BEFORE_END_MIN
        && transitionExitIdx - burstEnd >= LATE_EXIT_QUIET_MIN
        // A camera gap is not quiet, and neither is a restless child: watched AND quiet, nearly all the way.
        && still >= (light - burstEnd) * EMPTY_MIN_COVERAGE_FRAC
        && moves.filter((i) => i >= burstEnd).length <= LATE_EXIT_MAX_MOVES // #1358
        // The movement-only reading must not have the child still awake from later than the burst.
        && (algoSleepEnd === totalMin || algoSleepEnd <= burstEnd)
        && !cryAt.slice(burstEnd, light).includes(true)) {
      const burstEndMs = analysisStartUtc.getTime() + burstEnd * 60000;
      // No onset check is needed here (#1358 asked): onset is a quiet minute that starts a 15-minute run whose stirs
      // last 2 minutes at most, so a burst of 3 in 5 ends 5 minutes or more after it: the whole reach of WAKE_SNAP_MS.
      let logged = null; // the exit nearest the end of the burst, if one was logged there
      for (const t of transitions) {
        if (t.type !== TRANSITION.OUT_OF_BED || Math.abs(txMs(t.created_at) - burstEndMs) > WAKE_SNAP_MS) continue;
        if (logged == null || Math.abs(txMs(t.created_at) - burstEndMs) < Math.abs(txMs(logged) - burstEndMs)) logged = t.created_at;
      }
      const returnWithinMs = MORNING_ABSENCE_MIN * 60000;
      const returned = logged != null && transitions.some((t) => t.type === TRANSITION.INTO_BED
        && txMs(t.created_at) > txMs(logged) && txMs(t.created_at) - txMs(logged) <= returnWithinMs);
      if (!returned) {
        transitionExitMs = logged == null ? burstEndMs : txMs(logged);
        exitTransitionAt = logged; // no marker is drawn for a time no exit was logged at
        transitionExitIdx = txIdx(toSqlUtc(new Date(transitionExitMs)));
      }
    }
  }
  if (USE_TRANSITION_TIMES && transitionExitIdx != null) {
    // Clamped because the metrics can only count minutes we hold per-minute state for, while the
    // departure scan deliberately looks PAST the window end (a child can sleep past it). The reported
    // wake TIME is not clamped - see wake_at below. issue #352's extension, further down, may still
    // widen this past totalMin — but only AFTER status has already been decided from these
    // window-bounded numbers (see the ordering note there for why that order is load-bearing).
    sleepEnd = Math.min(Math.max(transitionExitIdx, onset), totalMin);
  }

  // Metrics over [onset, to): asleep = CONFIRMED quiet minutes not in a wake run; awake = minutes in
  // wake runs; unknown = minutes with no sample at all, not in a wake run — issue #442: a data outage
  // cannot itself be evidence of continuous sleep, so it neither counts toward `asleep` nor extends
  // the longest-stretch run (the run breaks there, the same way a wake would break it). Reads
  // inWakeArr for the wake/not-wake split and stateArr for the confirmed-quiet/unknown split — the
  // marking pass (markWakeRuns) is a separate step, called once per array, so re-scoring an
  // already-marked range (the common case just below) never re-runs the marking scan.
  //
  // ⚠️ MAGNITUDE, stated plainly (found worth naming by adversarial review): unlike onset (which
  // tolerates scattered gaps below MIN_COVERAGE_FRAC per window — see firstQuietRunFrom), `longest`
  // resets on EVERY unknown minute, no matter how brief. A camera dropping one sample an hour caps the
  // reported "longest unbroken stretch" at roughly an hour, even on an otherwise perfect night. This is
  // the deliberate, literal reading of "missing intervals must break continuity-sensitive decisions" —
  // claiming an unbroken stretch THROUGH a minute nobody observed is exactly the kind of confident
  // claim from missing data this fix exists to stop making. `asleep_minutes` is gentler by comparison:
  // it only excludes the unknown minutes themselves, it does not also forfeit the minutes around them.
  function accumulateMetrics(inWakeArr, stateArr, from, to) {
    let asleep = 0, awake = 0, unknown = 0, wakeCount = 0, longest = 0, run = 0, prevWake = false;
    for (let i = from; i < to; i++) {
      if (inWakeArr[i]) {
        awake++;
        if (!prevWake) wakeCount++;
        run = 0;
      } else if (stateArr[i] === null) {
        unknown++;
        run = 0;
      } else {
        asleep++;
        run++;
        if (run > longest) longest = run;
      }
      prevWake = inWakeArr[i];
    }
    return { asleep, awake, unknown, wakeCount, longest };
  }

  // ⚠️ WINDOW-BOUNDED, ALWAYS COMPUTED FIRST (issue #352). `status` (empty/no_sleep/ok) is decided from
  // THESE numbers, before the metrics extension below is ever applied — so a night's classification
  // cannot flip between runNightlySleepJob's provisional passes as more evidence arrives (issue #351's
  // first-write-only notification/timelapse-discard timing depends on that: see its own comment).
  // `inWake` here is already fully populated up to totalMin (the markWakeRuns call that fed
  // algoSleepEnd, above) — sleepEnd is <= totalMin at this point, so no further marking is needed.
  //
  // `metricsState` tracks whichever tri-state array actually corresponds to accumulateMetrics' current
  // [onset, to) range — `state` here, reassigned to `stateMetrics` below if the post-window extension
  // widens the range past totalMin (issue #442).
  let metricsState = state;
  // The per-minute in-bed peaks that match the metrics range, for the stir count further down: `bedPeakAt` here,
  // replaced by a longer copy if the post-window extension widens the range (as `metricsState` is).
  let stirBedPeak = bedPeakAt;
  let { asleep, awake, unknown, wakeCount, longest } = accumulateMetrics(inWake, metricsState, onset, sleepEnd);

  // EMPTY BED — nobody slept here. Distinct from no_data ("we couldn't see"): coverage is fine, we
  // watched all night, there was simply no child in the bed. Without this the algo reports a perfect
  // night for an empty room, because an empty room is quiet and quiet is what it reads as sleep.
  // Three independent signals must ALL hold, and no occupied night on record trips even one:
  // essentially no in-bed movement all night, no awakenings, and not one awake minute. A real child —
  // however still a sleeper — stirs: the quietest occupied night on record still peaked at 0.2883 with
  // 1 awakening and 10 awake minutes.
  if (maxBedPeak < EMPTY_BED_MAX_PEAK && wakeCount === 0 && awake === 0) {
    // ...but only on a night we actually WATCHED almost all of (see EMPTY_MIN_COVERAGE_FRAC for why this
    // is stricter than the no_data gate, and why 0.9 is a hypothesis). A night that looks empty in the
    // part we saw, with too much of it unseen, is "we could not see", never "no one was there".
    //
    // `coverage` counts WINDOW minutes only (never the lookbehind, see above), and `winMin` is the ELAPSED
    // part of the window: the whole window once it has closed, "so far" on a night in progress. That is
    // the same basis as the no_data gate, kept deliberately after a trace (#508 fix round 1): nothing ACTS
    // on an in-progress `empty`. Only runNightlySleepJob sends the "no one was in the bed" report, and it
    // only ever computes lastCompletedNightDate, a closed window; frames are discarded only for a STORED
    // `empty` row whose evidence is final (3 h past its window end) and never for the child's open night
    // (timelapse.js discardFinalEmptyNightFrames, #419); RecomputeNight hides itself while `in_progress`.
    // An in-progress `empty` is DISPLAYED ("Tonight"), and it is re-decided against the full window once
    // the night closes. The only paths that STORE an open night are the demo seed and a hand-made admin
    // `?store=1` API call (the UI never makes it); neither sends a report, and the frame sweep waits for
    // that night to close and go final like any other. (A stored open night of ANY status can then be
    // protected by the downgrade guard when it closes: pre-existing, not specific to `empty` or to #508.)
    // Pinned by the #508 tests T6g/T6h.
    if (coverage < winMin * EMPTY_MIN_COVERAGE_FRAC) return { ...result, status: 'no_data' };
    // ★ #904 — NEVER `empty` ON A NIGHT WHOSE SOUND WAS DISCOUNTED: when a minute of this span had its sound ignored
    // by the faulty-microphone guard, the `empty` return below is skipped and the night falls through to `ok`, with
    // the discounted figures (and says so: sound_discounted_minutes > 0). ONLY that return: the coverage `no_data`
    // just above fires exactly as before, whatever was discounted, because "we could not see" deletes nothing and is
    // still the honest answer for a night watched too little (#904 review round 2: the first version put this test
    // on the outer `if` and so also skipped that `no_data`, turning a 74%-watched empty bed into `ok`). For a night
    // with nothing discounted the flow is exactly the pre-#904 one.
    //
    // Why: a final `empty` is irreversible (it sends the "no one was in the bed" report and deletes the night's raw
    // timelapse frames, timelapse.js discardFinalEmptyNightFrames, #419), and on a fault night the minutes the guard
    // has just turned quiet may have been the only awake time, and so the only thing that kept the night `ok`: a
    // still child in a bed zone that barely registers movement would read "nobody slept here" because the microphone
    // was broken. Counted over the same window-bounded span as the three signals above, before the metrics
    // extension. The 2026-10-29 fault night is nowhere near this (its in-bed peak was ~0.97-0.99, the line is 0.1),
    // but a quiet-zone install with the same fault would reach it. Pinned by the #904 tests "a still child, a quiet
    // zone and a faulty microphone stays ok" and "...a 74%-watched empty bed is still no_data".
    //
    // ⚠️ THE COST, a deliberate decision (KNOWN-ISSUES.md): this cannot tell that still child from an EMPTY bed on a
    // camera with the same fault. On the pre-#904 rule such a night read `empty` (the fault ran to the morning, read
    // as the child up from when it began, with no awake time before that), `no_sleep` (the fault ran all evening, so
    // no 15 quiet minutes were ever found) or `no_data` (too little watched), depending on when the fault started and
    // how much was watched. Now the coverage `no_data` is kept, a `no_sleep` night watched for less than
    // EMPTY_MIN_COVERAGE_FRAC becomes `no_data` too, and every other such night reads `ok` with the whole window
    // asleep. A wrong `ok` is reversible (frames kept; a parent can answer "no one was in the bed"), a wrong `empty`
    // is not. Pinned by the #904 tests "KNOWN LIMIT (a deliberate decision): an EMPTY bed with a faulty microphone".
    // #1159: suppressing a watched sound cannot certify an empty bed: a final empty verdict can
    // discard timelapse frames. Prefer reversible ok, as the faulty-microphone guard already does.
    let unwitnessedSound = false;
    for (let i = onset; i < sleepEnd; i++) if (soundAt[i] && !soundWitnessed(i)) { unwitnessedSound = true; break; }
    // Part three (EMPTY_IN_PROGRESS_MIN_FRAC): an open night is not called empty before half of its FULL window has elapsed.
    // `winMin` is the ELAPSED part of the window, so this compares it with the whole window's length; a closed night has
    // `inProgress` false and goes straight past this. Placed AFTER the coverage `no_data` gate above, so a badly watched
    // open night is still `no_data`, and it skips ONLY the `empty` return below, so the night falls through to `ok`.
    const tooEarlyForEmpty = inProgress && winMin < ((endUtc.getTime() - startUtc.getTime()) / 60000) * EMPTY_IN_PROGRESS_MIN_FRAC;
    // #1343: never when a put-down burst moved the start. The burst is the movement this test would otherwise have counted
    // as time awake, and it is itself proof someone was in the bed. Only this return is skipped, as for #904 above.
    // #1359: except a burst that began BEFORE the window opened. No test here would have counted that movement, and an
    // adult making the bed at 18:00 is the same burst: with the child away the night then read 12 hours asleep. So such
    // a burst counts only when the bed also showed someone in it after the start (bedOccupiedAfter, which answers yes
    // through a camera gap: `empty` deletes the night's timelapse, so a doubt keeps the night). Later in the night
    // counts too (faintMovementAfter): a child can lie motionless for the first hours and only show later. KNOWN LIMIT: a bed made
    // after the window opened, with peaks under EMPTY_BED_MAX_PEAK, still reads `ok`; it cannot be told from a still
    // child on a camera that barely registers movement.
    // The same count as bedOccupiedAfter in ANY witness-length stretch up to sleepEnd. Not bedOccupiedAfter called from
    // each minute: it answers yes when too little timeline is left, which would keep every night.
    const faintMovementAfter = (from) => {
      const moved = [];
      for (let i = from; i < sleepEnd; i++) {
        if (occupancyPeakAt[i] >= OCCUPANCY_MIN_PEAK) {
          moved.push(i);
          if (moved.length >= OCCUPANCY_MIN_MINUTES && i - moved[moved.length - OCCUPANCY_MIN_MINUTES] < OCCUPANCY_WITNESS_MIN) return true;
        }
      }
      return false;
    };
    const burstProvesChild = sleepFloor > 0
      && (sleepFloor + PUTDOWN_LEAD_IN_MIN >= preMin || bedOccupiedAfter(onset) || faintMovementAfter(onset));
    if (discountedIn(onset, sleepEnd) === 0 && !unwitnessedSound && !tooEarlyForEmpty && !burstProvesChild) {
      return {
        ...result,
        status: 'empty',
        // Deliberately no onset/wake/duration: reporting "11h06m asleep, 0 wakes" for a bed nobody was in
        // is the bug being fixed. The night is a real observation, it just isn't a sleep.
        //
        // The stored facts keep the room's temperature range, which was measured whoever was or was not in the
        // bed, and carry no sleep facts (`sleep: null`). This is also the shape a night a parent marks "no one
        // was in the bed" is given (sleepReviews.js asNobodyInBed), so the two read alike.
        summary_facts: summaryFactsJson(climate, null),
      };
    }
  }

  // A NIGHT IN PROGRESS IS NOT "ASLEEP" UNTIL THE BED HAS MOVED (issue #1341). A quiet empty room looks exactly like a
  // sleeping child, and the occupancy test above cannot judge a put-down until OCCUPANCY_WITNESS_MIN has passed, so on
  // 2026-12-30 a visit to the room an hour before bedtime read as "asleep" with nobody there. Live, require the same
  // positive evidence that test asks for, counted from `algoOnset` (the start before any put-down delays it) to now; the card says "Not asleep yet" until then. More
  // movement never turns it back. Counting from the final onset did (found in review): a room that was quiet as the
  // window opened gave an early start, the put-down's own movement satisfied the count, then the start moved to the
  // real settle and the count began again at nothing. AFTER the empty test, so `empty` still wins later in the night.
  // The cost, the owner's choice: on the nights on record the third movement came a median 8-13 minutes after onset,
  // 55-63 at the 90th percentile and 178 at worst, so a very still sleeper is shown as asleep late. A finished night is
  // not held back by this.
  // ONLY THE DISPLAY WAITS. The wake watcher (and through it "hold alerts until asleep") reads the live onset to start
  // recording wakes; delaying that too lost the recording of a wake that began before the third movement and held alerts
  // longer (found in review). So the withheld onset is handed to it separately, as `unconfirmed_onset_at`.
  // #1343: when the floor moved the start past a put-down burst, that burst still counts: it is 10 minutes of the bed
  // moving, and counting only from the new start would leave a very still child "not asleep yet" for good. Only then. On
  // an ordinary evening the floor changes nothing, and the wait is for movement after the start as before (the first
  // version skipped the wait after ANY burst, which showed "asleep" sooner on 10 of 70 replayed evenings).
  const countFrom = startWithoutFloor != null && startWithoutFloor < sleepFloor ? sleepFloor : Math.max(algoOnset, 0);
  if (inProgress) {
    let moved = 0;
    for (let i = countFrom; i < totalMin; i++) if (occupancyPeakAt[i] >= OCCUPANCY_MIN_PEAK) moved++;
    if (moved < OCCUPANCY_MIN_MINUTES) {
      return { ...result, status: 'no_sleep', unconfirmed_onset_at: minuteTime(onset) };
    }
  }

  // ⚠️ ONLY NOW, AFTER STATUS IS SETTLED (issue #352). A real, transition-confirmed post-window wake IS
  // evidence we hold, once fetched below — extends the metrics span past totalMin, bounded by
  // totalMinExt (the SAME real-time evidence cutoff issue #350 introduced for the departure scan
  // itself), so a post-window wake can never be credited further than real elapsed time supports.
  if (USE_TRANSITION_TIMES && transitionExitIdx != null) {
    const metricsEnd = Math.min(Math.max(transitionExitIdx, onset), totalMinExt);
    if (metricsEnd > totalMin) {
      // A second, independent pass over a COMBINED array — not an extension of activeForWake/inWake
      // above, which has already been fully consumed into algoSleepEnd's captured number and the
      // status decision just made. Classifies the extra span with the exact same rule (isActiveRow)
      // the main population loop uses. `activeMetrics` still defaults an unsampled minute to
      // not-active (needed for markWakeRuns' run-walk, which only asks "is this minute active");
      // `stateMetrics` is the tri-state twin that lets accumulateMetrics tell that default apart from
      // a real confirmed-quiet row (issue #442 — this block used to default an unsampled minute to
      // quiet here too; see the now-rewritten test in sleepAnalysis.test.js).
      //
      // #904: the faulty-microphone guard's verdict for these minutes was decided above the main loop, from the
      // same post-window rows (postRows, with `sound_p75`), so isActiveRow only needs each row's index here and
      // this query needs no p75 of its own. The minutes fetched here are a subset of postRows': both start at the
      // window end, and metricsEnd never passes the evidence cutoff postRows was read to.
      const extraRows = db
        .prepare(
          `SELECT bucket_start AS t, motion_peak, sound_peak, motion_out_peak, motion_frames FROM activity_samples
             WHERE camera_id IN (${placeholders}) AND bucket_start >= ? AND bucket_start < ?`
        )
        .all(...scoreCams, minuteTime(totalMin), minuteTime(metricsEnd));
      // Build the extension's movement context before judging any sound minute there. A later
      // row can witness a sound two minutes earlier, including across the configured window edge.
      for (const r of extraRows) {
        const i = idxOf(r.t);
        if (i < totalMin || i >= metricsEnd || !motionSeen(r)) continue;
        if ((r.motion_peak != null && r.motion_peak > MOTION_ACTIVE) ||
            (r.motion_out_peak != null && r.motion_out_peak > MOTION_OUT_ACTIVE)) motionAt[i] = true;
      }
      const activeMetrics = activeForWake.concat(new Array(metricsEnd - totalMin).fill(false));
      const stateMetrics = state.concat(new Array(metricsEnd - totalMin).fill(null));
      // The in-bed peaks over the same combined range (stir_minutes reads them): the main loop's, then these
      // rows', kept by the main loop's own rule (the strongest watched row of the minute).
      const bedPeakMetrics = bedPeakAt.concat(new Array(metricsEnd - totalMin).fill(0));
      for (const r of extraRows) {
        const i = idxOf(r.t);
        if (i < totalMin || i >= metricsEnd) continue;
        // The same rule as the main loop (issue #508): an unwatched row is skipped, never merged, so a
        // post-window stall between window end and the departure counts as unknown, not asleep.
        if (!motionSeen(r)) continue;
        const rowActive = isActiveRow(r, i) &&
          ((r.motion_peak != null && r.motion_peak > MOTION_ACTIVE) ||
            (r.motion_out_peak != null && r.motion_out_peak > MOTION_OUT_ACTIVE) || soundWitnessed(i));
        if (r.motion_peak > bedPeakMetrics[i]) bedPeakMetrics[i] = r.motion_peak;
        if (rowActive) activeMetrics[i] = true;
        // OR-merge, matching the main population loop's own rule for `state` (line ~646) — TWO rows for
        // one minute are real (activity_samples has no uniqueness constraint on camera_id+bucket_start:
        // pre-#447 flush-time labels could repeat, and since #447 a big backward clock step re-writes
        // labels — see the cribActExt comment above), and last-write-wins here could let a quiet
        // duplicate silently downgrade a minute activeMetrics already correctly marked active,
        // disagreeing about the same minute for no real reason (issue #442, found by adversarial review).
        stateMetrics[i] = stateMetrics[i] === null ? rowActive : stateMetrics[i] || rowActive;
      }
      metricsState = stateMetrics;
      stirBedPeak = bedPeakMetrics;
      inWake = new Array(metricsEnd).fill(false);
      markWakeRuns(activeMetrics, onset, metricsEnd, inWake);
      ({ asleep, awake, unknown, wakeCount, longest } = accumulateMetrics(inWake, metricsState, onset, metricsEnd));
      sleepEnd = metricsEnd;
    }
  }

  // Combine only here — after algoSleepEnd (captured above, issue #352 style), status (the `empty`
  // return above this point, deliberately not re-run against episode evidence — see the plan's §4 on
  // why that ordering is left alone), and the metrics extension just above have all already settled.
  // `inWake` is replaced IN PLACE (not a parallel array) so the timeline/wakes[]/label() below, which
  // all read `inWake` directly, actually reflect it — see planning/reviews/midnight-wake-plan-2026-09-13-v6.md.
  if (!inProgress && USE_TRANSITION_WAKE_EPISODES) {
    const episodes = detectMidnightEpisodes(transitions, cribActExt, bedOccupiedFrom, txIdx, txMs, onset, sleepEnd);
    if (episodes.length) {
      for (const { start, end } of episodes) {
        for (let i = start; i <= end; i++) inWake[i] = true;
      }
      // Re-establish markWakeRuns' own bridging guarantee for the minutes just OR'd in directly —
      // see bridgeWakeGaps' comment above for why accumulateMetrics cannot be trusted to do this itself.
      bridgeWakeGaps(inWake, onset, sleepEnd);
      // wakeCount can DECREASE here (an episode bridging two previously-separate activity runs merges
      // them into one) even as awake_minutes increases — expected to be rare; scored explicitly (plan §7).
      ({ asleep, awake, unknown, wakeCount, longest } = accumulateMetrics(inWake, metricsState, onset, sleepEnd));
    }
  }

  // ★ STIR MINUTES (`stir_minutes`; see "THE NIGHT'S STORED FACTS" above computeNight for why it is stored).
  // Counted here, after the wake runs are final (the post-window extension and the midnight episodes above both
  // rewrite `inWake`), over the same [onset, sleepEnd) the metrics just measured. A minute counts when ALL hold:
  //   1. it is not part of a counted wake (`inWake`): that minute is already awake time, and counting it again
  //      would make one long wake read as a restless night as well;
  //   2. the camera saw IN-BED movement in it: a watched row's in-bed peak over MOTION_ACTIVE, the same line an
  //      active minute's in-bed term uses (isActiveRow). `bedPeakAt` only ever holds WATCHED rows' peaks (#508:
  //      an unwatched row contributes nothing), so an unwatched minute reads 0 and cannot count. No separate
  //      test for "watched" is needed, and none is written: it would be a condition nothing could exercise;
  //   3. it is at least POST_ONSET_SOUND_WITNESS_MIN minutes after onset. Those first minutes are the settling
  //      grace this file already has (a child put down and still wriggling, a parent leaning in); the constant
  //      is reused so the two can never disagree about how long settling lasts.
  //
  // ⚠️ NARROWER ON PURPOSE than the detail view's 'stir' segment (`label()` below), which is any active minute
  // of the span outside a wake and so includes a noise and movement elsewhere in the room. That label is what
  // the timeline draws and is unchanged. This figure is for judging how restless the CHILD was, and a bedroom
  // microphone hears the whole house (ONSET_SOUND_MOTION_WITHIN_MIN): household noise, or a parent walking
  // through, must not read as a restless child. So sound-only minutes and outside-the-bed-only minutes are out.
  //
  // ⚠️ KNOWN LIMITS, for someone else's house (docs/sleep-tracking.md):
  //   - A camera with NO bed zone painted analyses the whole frame as "the bed" (motionDetector.js buildZoneMask
  //     returns no mask), so ALL movement it sees is in-bed movement and a parent in the room counts here.
  //   - Nothing validates that a painted zone sits on the bed; a zone that takes in the doorway counts the door.
  //   - MOTION_ACTIVE was set on two cameras in one house, so the count is comparable night to night for one
  //     camera, and not between rooms.
  const stirFrom = onset + POST_ONSET_SOUND_WITNESS_MIN;
  let stir = 0;
  for (let i = stirFrom; i < sleepEnd; i++) if (!inWake[i] && stirBedPeak[i] > MOTION_ACTIVE) stir++;

  // ★ THE COUNTED WAKES (`summary_facts.sleep`). The runs of `inWake` inside [onset, sleepEnd): exactly the runs
  // accumulateMetrics counted, over the same array and range, so `wakes.length === wake_count` by construction.
  // Deliberately NOT the detail view's `wakes` list (below): that one adds a row for the morning wake and can
  // stretch the last run to the window's end, so its length can exceed wake_count by one. Stored facts must
  // agree with the stored count, or a summary would say "woke three times" above a card that says two.
  // `start_at` is the run's first minute, UTC, in the format every other time here uses; `minutes` its length.
  //
  // `room_activity_wakes`: how many of those runs had movement OUTSIDE the bed within
  // ROOM_ACTIVITY_WAKE_MARGIN_MIN minutes either side. Read from `outAt`, the per-minute signal the detail
  // view's room-activity blocks (`visits`, of either type) are built from, so "a visit overlaps the wake" and
  // this test agree: a visit starts and ends on an `outAt` minute, and the one-minute gaps it bridges are
  // narrower than the margin. `outAt` covers the timeline up to the window's end only (as `visits` does), so
  // for a wake that runs past the window only its part up to there can match. It says movement was seen, never
  // who moved: one camera cannot tell a parent from a child out of bed (see the outIntervals note below).
  //
  // Cost in the base compute: one pass over the sleep span and at most (run length + 2 * margin) array reads per
  // wake, over arrays already built. No query, and none of the detail payload is built for it.
  const countedWakes = [];
  let roomActivityWakes = 0;
  for (let i = onset; i < sleepEnd; ) {
    if (!inWake[i]) { i++; continue; }
    let k = i;
    while (k < sleepEnd && inWake[k]) k++;
    countedWakes.push({ start_at: minuteTime(i), minutes: k - i });
    // No clamp to the array: an index before 0 or past the window's end reads `undefined`, which is "no movement
    // seen there", the right answer for a minute the timeline does not hold.
    for (let j = i - ROOM_ACTIVITY_WAKE_MARGIN_MIN; j < k + ROOM_ACTIVITY_WAKE_MARGIN_MIN; j++) {
      if (outAt[j]) { roomActivityWakes++; break; }
    }
    i = k;
  }

  // A movement-only wake of null means "still asleep when the window closed". A transition-derived
  // departure may legitimately fall past the window end and is reported as-is - knowing they got up at
  // 07:10 beats reporting "still asleep".
  const algoWakeAt = algoSleepEnd < totalMin ? minuteTime(algoSleepEnd) : null;
  const transitionWakeAt = transitionExitMs != null ? toSqlUtc(new Date(transitionExitMs)) : null;
  const out = {
    ...result,
    status: 'ok',
    onset_at: minuteTime(onset),
    wake_at: (USE_TRANSITION_TIMES && transitionWakeAt) || (sleepEnd < totalMin ? minuteTime(sleepEnd) : null),
    asleep_minutes: asleep,
    awake_minutes: awake,
    // Minutes in [onset, sleepEnd) with no sample at all — never counted toward asleep/awake/longest
    // (issue #442). Persisted to sleep_nights (unlike a purely display-only figure) because
    // applyCorrection() in sleepReviews.js needs it: a parent-corrected span re-derives asleep_minutes
    // from the corrected span minus awake_minutes, and without unknown_minutes to also subtract, a
    // review correction on a night with a real outage would silently reintroduce this exact bug on
    // every subsequent read of that night. Found by adversarial review.
    unknown_minutes: unknown,
    wake_count: wakeCount,
    longest_stretch_minutes: longest,
    // The movement-only figures, kept so the two methods stay comparable night by night.
    onset_at_algo: minuteTime(algoOnset),
    wake_at_algo: algoWakeAt,
    // #700 (see `base`): set even when a LATER exit was then accepted, because it still says an earlier exit was
    // not trusted (and that exit, not the later one, is the night's departure candidate in later nights'
    // history). The key keeps its place from `base`, so the response's key order does not move.
    wake_unconfirmed: earlyExitFlagged
      ? { at: earlyExitFlagged.at, lead_min: earlyExitFlagged.lead_min, threshold_min: earlyExitFlagged.threshold_min }
      : null,
    // #904 (see `base`): the discounted minutes in [onset, sleepEnd), the span asleep + awake + unknown add up over,
    // including the post-window extension when the wake came after the window. A minute counts here when its sound
    // was ignored, whatever else it was: one with movement, or one bridged into a wake run, is still awake time. 0
    // when the guard found nothing. Not counted: discounted minutes before onset (they can move the onset, but no
    // awake time is measured there) and after the wake. The key keeps its place from `base`.
    sound_discounted_minutes: discountedIn(onset, sleepEnd),
    // The night's stored facts, worked out just above. The keys keep their place from `base`.
    stir_minutes: stir,
    summary_facts: summaryFactsJson(climate, { wakes: countedWakes, room_activity_wakes: roomActivityWakes }),
  };

  // Periods the child is OUT of the bed — from an out_of_bed event until the next into_bed — used below
  // to classify each room-activity block as the child being out vs someone else in the room (child in bed).
  let outIntervals = [];

  // --- Bed-boundary extras. The onset/wake themselves are computed further up (they define the span
  // the metrics measure) and recorded below; what's left here is the out-of-bed intervals the timeline
  // needs. `transitions`, `txMs`, `txIdx`, `lookahead`, `txEndSql` and `firstQuietRunFrom` are all
  // hoisted above, because the early-bedtime onset guard needs them too. ---
  {
    // Build the child-out intervals: open on an out_of_bed, close on the next into_bed. Consecutive
    // out_of_bed events (e.g. a morning cluster) stay one interval; an interval still open at the end of
    // the analysis means the child was out through to the end.
    // Built from the ADOPTED times only — the child is out of the bed before the night's onset and again
    // after the morning departure, and in it in between. Deliberately NOT from the raw transition stream.
    //
    // It used to pair every out_of_bed with the next into_bed, which made the timeline assert who was in
    // the room on the strength of markers that cannot carry that weight. On 2026-08-26 (owner ground
    // truth: nobody entered Child A's room all night) the parent WALKING AWAY from the bed at 18:50 read as
    // the child leaving it, and four of his own rolls-over read as arrivals — so the night was rendered as
    // "out of bed 18:50-23:12" followed by three visits from "someone in the room". The detector answers
    // "did movement cross the bed boundary"; the timeline was asking it "who was in the room", and one
    // camera channel cannot tell a parent from a child. Until it can, we only claim what is corroborated.
    {
      // Closes at the PUT-DOWN, not at onset: between being placed in the bed and falling asleep the
      // child is in it, settling. Movement in the room during those minutes is somebody else — which is
      // the whole point of showing it (Child B, 2026-08-26: his mother left the room at 19:20, nine minutes
      // after he went down and six before he was asleep).
      const inBedMs = onsetTransitionAt != null
        ? txMs(onsetTransitionAt)
        : analysisStartUtc.getTime() + onset * 60000;
      if (inBedMs > analysisStartUtc.getTime()) outIntervals.push([analysisStartUtc.getTime(), inBedMs]);
      const upMs = transitionExitMs != null
        ? transitionExitMs
        : (sleepEnd < totalMin ? analysisStartUtc.getTime() + sleepEnd * 60000 : null);
      if (upMs != null) outIntervals.push([upMs, effEndMs + lookahead]);
    }

    // The transition-derived times, recorded whether or not they were adopted. When USE_TRANSITION_TIMES
    // is on these match onset_at/wake_at (except on a night where #670 moved a late exit, or #509 set the exit aside: the headline is
    // then the movement-only wake, or the exit #618 handed back in its place, and the shadow keeps the raw
    // exit); the pair worth comparing is then *_algo vs the headline.
    out.onset_at_shadow = transitionOnset != null ? minuteTime(transitionOnset) : minuteTime(algoOnset);
    out.wake_at_shadow = (rawExitMs != null ? toSqlUtc(new Date(rawExitMs)) : null) || algoWakeAt; // raw exit even when #509 discarded it

    // "In bed": the put-down that began this sleep, as a headline field beside onset_at ("asleep").
    // On a bedtime-story night the two are minutes apart and the owner wants both — the app was
    // answering "asleep" while the parent was checking it against "when I put them down" (2026-09-25).
    // Deliberately OUTSIDE the includeTimeline gate below: the summary card never asks for a timeline.
    // Assigned as-is, NOT through minuteTime() — onsetTransitionAt is already the transition's own
    // created_at string, carrying its real second, while onset_at is floored to the minute. So it can
    // sit up to 59s AFTER onset_at on a night with no real gap; the UI compares one way only
    // (onset_at − in_bed_at ≥ 60s) for exactly that reason. null when no put-down qualified.
    out.in_bed_at = onsetTransitionAt ?? null;


    // Only the two transitions the analysis ACTUALLY ADOPTED — the put-down that began the night's sleep
    // and the corroborated morning departure. Every other marker in the stream is an uncorroborated
    // guess at a boundary crossing, and drawing them all put four impossible "got into bed" markers on
    // one night (there was no intervening "got out of bed" for any of them — see the outIntervals note
    // above). These two are the pair that has matched ground truth to the minute on every night on record,
    // and they are the ones the headline times are built from, so the markers and the numbers now agree
    // by construction instead of contradicting each other.
    if (includeTimeline) {
      out.transitions = [
        onsetTransitionAt && { type: TRANSITION.INTO_BED, at: onsetTransitionAt },
        exitTransitionAt && { type: TRANSITION.OUT_OF_BED, at: exitTransitionAt },
      ].filter(Boolean);
    }
  }
  if (includeTimeline) {
    // #355, Opus/Codex plan review 2026-11-16: the timeline stops at
    // totalMin, but #352 can measure a later wake in metricsState/inWake.
    // Export the final arrays' full measured range without changing any
    // detector figure or the timeline's existing length.
    const basisEnd = Math.max(totalMin, sleepEnd);
    const runsOf = (present) => {
      const runs = [];
      for (let i = 0; i < basisEnd; ) {
        if (!present(i)) { i++; continue; }
        let k = i + 1;
        while (k < basisEnd && present(k)) k++;
        runs.push({ start_at: minuteTime(i), end_at: minuteTime(k) });
        i = k;
      }
      return runs;
    };
    out.span_basis = {
      start_at: minuteTime(0), end_at: minuteTime(basisEnd), onset_at: minuteTime(onset),
      // #355 fix round 2 (Opus M1): where the detector's own counting stopped (sleepEnd: its wake
      // minute, or the window end when it reported no wake). accumulateMetrics counts a run that this
      // boundary cuts as a full wake-up however short the piece, so correctedSpan.js must not apply
      // its short-piece rule at this minute, only at a wake a parent moved earlier.
      sleep_end_at: minuteTime(sleepEnd),
      wake_runs: runsOf((i) => Boolean(inWake[i])),
      gap_runs: runsOf((i) => metricsState[i] === null),
      // #355 review (Opus M1): the wake walk starts at the detector's onset, so
      // movement before it is in no wake run. A parent's EARLIER onset still
      // needs it: correctedSpan.js counts these minutes awake, never as a
      // wake-up. Only before onset, and only minutes not already in a run.
      active_runs: runsOf((i) => i < onset && metricsState[i] === true && !inWake[i]),
    };
    out.timeline = state.map((s, i) => ({ t: minuteTime(i), state: s === null ? 'gap' : activeForWake[i] ? 'active' : 'quiet', inWake: inWake[i], out: outAt[i] }));

    // The counted awakenings, with clock times + duration — powers the "where the wake-ups were" list.
    const wakes = [];
    let lastRunStart = null, lastRunEnd = null;
    for (let i = onset; i < sleepEnd; ) {
      if (!inWake[i]) { i++; continue; }
      let k = i;
      while (k < sleepEnd && inWake[k]) k++;
      wakes.push({ start_at: minuteTime(i), end_at: minuteTime(k), minutes: k - i });
      lastRunStart = i; lastRunEnd = k;
      i = k;
    }
    // ⚠️ THE MORNING WAKE ITSELF (roadmap §1.5 Gap A). `sleepEnd` is where `wake_at` starts — by
    // definition, since the loop above stops there — so the one span every night with a real wake_at
    // actually cares about is the ONE span this loop can never produce. The frontend renders an alert
    // only inside a wake row (`WakeItem`), so an alert at the exact minute the child got up had nothing
    // to attach to: reproduced on prod, ~7% of Child B's alerts and ~7% of nights entirely (his waking is
    // a morning event; a mid-night sleeper like Child A barely notices the gap).
    //
    // ⚠️⚠️ TWO THINGS AN ADVERSARIAL REVIEW FOUND WRONG IN THE FIRST VERSION OF THIS FIX:
    //
    // 1. Bounded to `Math.max(totalMin, sleepEnd)`, NOT the classic `totalMin` alone — the original
    //    version assumed "the active run leading up to a post-window departure already gets its own row,
    //    so this only needs the classic case." Demonstrated false: a departure confirmed after a quiet
    //    buffer longer than ALERT_MARGIN_MS (3 min) but still within WAKE_SNAP_MS (5 min) of the last
    //    activity leaves a real gap between that run's end and the departure that NO row covers, past
    //    `totalMin`. `sleepEnd` already reflects wherever the departure was actually confirmed to land —
    //    classic or issue #352-extended alike — so this is NOT `totalMinExt` (issue #350/#352's OWN
    //    departure-SCAN horizon, deliberately as wide as 3h to search for a candidate): reusing that
    //    would stretch an ordinary night's morning-wake row out to a full 3 hours past window close
    //    whenever `computeNight` runs long after the night itself (the common case for a parent browsing
    //    a past night), which is not what this row is for. `Math.max` collapses to the classic `totalMin`
    //    whenever `sleepEnd` never moved past it.
    // 2. MERGE into the last run when it lands exactly on `sleepEnd`, rather than pushing an adjacent row
    //    — demonstrated to double-render a single alert (once in each of two rows sharing a boundary
    //    instant, since `alertsInRange` applies its ±3-minute margin independently per row with no
    //    cross-row dedup). Only push a NEW standalone row when there's a genuine gap between the last
    //    counted run and the departure (the buffer case above) or no mid-night wakes at all.
    //
    // Only added/extended when there's a real "after" to show — a night still asleep at window close
    // (`wake_at === null`, `sleepEnd === totalMin`) has none.
    //
    // Additive to the response shape (a running SPA is a client that cannot be updated) and to
    // `wakes.length` specifically: it can now exceed the stored `wake_count` by one, on any night with a
    // real wake_at. That is not a bug — `wake_count` is a scored, holdout-calibrated metric for
    // MID-NIGHT arousals and untouched here; this row makes the SAME "awake" span the to-scale timeline
    // bar already shows (see `label()` below) additionally appear in the list above it.
    //
    // Reused below for `alertsEndSql` too — the alerts/wake-clips queries need the identical widened
    // bound, or an alert exactly at a post-window `wake_at` is excluded before a row ever gets the chance
    // to claim it (the deeper half of the same adversarial-review finding). Computed unconditionally —
    // it collapses to plain `totalMin` whenever there's no real wake_at or sleepEnd never moved past it.
    const morningEnd = Math.max(totalMin, sleepEnd);
    // ⚠️ Gated on `out.wake_at != null`, NOT on `morningEnd > sleepEnd` — a departure confirmed EXACTLY
    // at the evidence horizon has `morningEnd === sleepEnd` (nothing left to extend TO), but the moment
    // of departure itself still needs a row to attach an alert to. A same-instant row (`start_at ===
    // end_at`) is still enough: alertsInRange's ±3-minute margin does the rest.
    if (out.wake_at != null) {
      if (lastRunEnd === sleepEnd) {
        const last = wakes[wakes.length - 1];
        last.end_at = minuteTime(morningEnd);
        last.minutes = morningEnd - lastRunStart;
      } else {
        wakes.push({ start_at: minuteTime(sleepEnd), end_at: minuteTime(morningEnd), minutes: morningEnd - sleepEnd });
      }
    }
    out.wakes = wakes;

    // Outside-the-bed movement grouped into "room activity" events, bridging single-minute gaps. Each is
    // typed by whether it falls inside a child-out interval (out_of_bed→into_bed): 'child_out' = the child
    // themselves out of the bed; 'room' = movement while the child is still in the bed (someone in the
    // room). Shown distinctly from the child's own in-bed stirring/waking.
    // The visible timeline starts at the window — or earlier if the child was already asleep before it
    // opened, so an early bedtime is shown rather than silently cropped. It never starts at index 0,
    // which would prepend the whole (usually empty) lookbehind to every night.
    // Include the adopted put-down itself, not just the minute sleep began: the marker sits at the
    // moment the child was placed in the bed, which is minutes EARLIER than the settle. Without this the
    // bar starts at the settle and clips off the very marker it was widened to show (Child B, 2026-08-26:
    // put down 19:11, settled 19:26).
    const onsetTxIdx = onsetTransitionAt == null
      ? null
      : Math.floor((txMs(onsetTransitionAt) - analysisStartUtc.getTime()) / 60000);
    const displayStart = Math.max(0, Math.min(onset, preMin, onsetTxIdx == null ? preMin : onsetTxIdx));
    // The span the timeline should actually be drawn over. A configured bedtime is a rough guide, not a
    // rule — real bedtimes move nightly, and nobody is going to edit the setting each evening — so when
    // the child was already asleep before the window opened, the bar has to start at the SLEEP, not at
    // the setting. Without this the segments and markers below are computed over a range the bar doesn't
    // cover, and everything before the window edge is silently dropped: on 2026-08-26 that is exactly why
    // Child B's 19:11 put-down and his mother leaving at 19:20 never appeared — both were correctly
    // detected, then clipped off the left-hand end of a bar that began at 19:30.
    out.display_start = minuteTime(displayStart);
    out.display_end = minuteTime(totalMin);

    // Typed by where the block's MIDPOINT falls, not by any overlap at all: a block that begins in the
    // same minute the child was put down would otherwise be typed by a few seconds of overlap and label
    // ten minutes of a parent settling them as the child being out of bed.
    const overlapsOut = (a, b) => { const mid = (a + b) / 2; return outIntervals.some(([s, e]) => mid >= s && mid < e); };
    const visits = [];
    for (let i = displayStart; i < totalMin; ) {
      if (!outAt[i]) { i++; continue; }
      let last = i;
      let k = i + 1;
      while (k < totalMin && (outAt[k] || (k + 1 < totalMin && outAt[k + 1]))) { if (outAt[k]) last = k; k++; }
      const vStartMs = analysisStartUtc.getTime() + i * 60000;
      const vEndMs = analysisStartUtc.getTime() + (last + 1) * 60000;
      visits.push({
        start_at: minuteTime(i), end_at: minuteTime(last + 1), minutes: last - i + 1,
        type: overlapsOut(vStartMs, vEndMs) ? 'child_out' : 'room',
      });
      i = last + 1;
    }
    out.visits = visits;

    // Run-length segments across the WHOLE window for the to-scale bar. Each minute is labelled:
    // settling (before onset), asleep (quiet), stir (brief in-bed movement/noise that didn't reach a
    // full awakening), wake (a counted awakening), or awake (morning, after the final wake).
    //
    // state[i] === null ⇒ 'gap', matching out.timeline's own vocabulary (issue #442) — checked BEFORE
    // the settling/awake position checks, not only inside [onset, sleepEnd). An unsampled minute
    // BEFORE onset is not evidence the child was "settling" any more than one inside the sleep span is
    // evidence of "asleep" — both are just missing data, and displaying a specific state either side
    // makes the same over-claim the timeline already correctly avoids. `inWake` still wins over `gap`
    // (unchanged): a data gap bridged into an already-established wake by real activity on both sides
    // is real evidence of being awake, not missing data (see markWakeRuns). Found by adversarial
    // review of this fix's first draft, which only fixed the mislabel inside the sleep span.
    //
    // #1364: activity that BEGINS after the wake (a parent stripping the bed half an hour later) is in `inWake` too, and
    // was drawn as one more wake-up that no count or list has. It is time awake. The run the wake itself falls in, or
    // starts, keeps the wake colour to its end: that is by design (docs/sleep-tracking.md, "its morning run").
    let morningRunEnd = sleepEnd;
    while (inWake[morningRunEnd]) morningRunEnd++;
    const label = (i) =>
      inWake[i] ? (i < morningRunEnd ? 'wake' : 'awake') : state[i] === null ? 'gap' : i < onset ? 'settling' : i >= sleepEnd ? 'awake' : activeForWake[i] === true ? 'stir' : 'asleep';
    const segments = [];
    for (let i = displayStart; i < totalMin; ) {
      const l = label(i);
      let k = i;
      while (k < totalMin && label(k) === l) k++;
      segments.push({ state: l, from_at: minuteTime(i), to_at: minuteTime(k), minutes: k - i });
      i = k;
    }
    out.segments = segments;

    // Detection alerts (motion/sound) that fired anywhere in the window, so the detail view can line
    // each wake-up up with what the cameras actually flagged at that time. A windowed query (not the
    // recent-200 feed) so it works for any night in the date picker. Ascending by time.
    //
    // ⚠️ Bounded to `morningEnd` (`Math.max(totalMin, sleepEnd)`, computed above for the wakes[] morning
    // row), NOT `endSql`/`totalMin` alone (found by adversarial review). A confirmed departure past
    // `window_end` moves `wake_at` — and now the wake row covering it — out to `sleepEnd`, but this query
    // stayed pinned to the classic window close, so an alert firing at exactly the moment being reported
    // as `wake_at` was silently excluded from `out.alerts` altogether, regardless of whether any row
    // existed to attach it to.
    //
    // ⚠️⚠️ +1 WHEN `morningEnd === sleepEnd` (the same-instant marker case, found while writing this
    // fix's own test). `sleepEnd` is the index of the minute the departure happens DURING, not one past
    // it — every other use of it in this file treats it as an EXCLUSIVE bound (e.g. `accumulateMetrics`'s
    // `[onset, sleepEnd)`), so `minuteTime(sleepEnd)` is that minute's OWN START, and a query cut off
    // exactly there would still exclude an alert fired seconds into it. In the classic case (`morningEnd
    // === totalMin > sleepEnd`) minute `sleepEnd` already sits strictly inside `[start, morningEnd)`, so
    // no adjustment is needed there — this only bites the boundary case.
    const alertsEndSql = minuteTime(morningEnd > sleepEnd ? morningEnd : sleepEnd + 1);
    const aph = cams.map(() => '?').join(',');
    out.alerts = aph
      ? db
          .prepare(
            `SELECT id, camera_id, camera_name, type, detail, created_at, snapshot,
                    clip_status, clip_duration_s, protected, audio_label
               FROM detection_events
               WHERE camera_id IN (${aph}) AND created_at >= ? AND created_at < ?
               ORDER BY created_at ASC`
          )
          .all(...cams, startSql, alertsEndSql)
      : [];

    // Automatic wake clips (roadmap 2.4). These deliberately have no detection_events row — they are
    // recorded WITHOUT alerting — so they can't come from the query above. Returned alongside the
    // wakes so the detail view can put a clip against a wake that never produced an alert, which is
    // more than half of them. Same widened bound as the alerts query above, same reason.
    out.wakeClips = listChildWakeClips(childId, startSql, alertsEndSql);
  }
  return out;
}

// ⚠️ `computed_at` is bound (`@computed_at`, from JS `Date.now()`), NOT `datetime('now')` — found by
// adversarial review of issue #351's own fix. `runNightlySleepJob` needs to tell "already computed
// at-or-after the evidence horizon" from "computed before it," and SQLite's own clock is invisible to
// (and inconsistent with) the mocked JS `Date` every other real-time comparison in this file already
// goes through — a SQL-side `datetime('now')` would silently read the REAL wall clock even in a test
// that has frozen "now" to a fictional date, making that comparison meaningless. Binding a JS-derived
// value keeps `computed_at` in the same clock domain as `window_end` and `isEvidenceFinal`.
//
// `scoring_context` (#361) is in BOTH the insert and the ON CONFLICT update, and is written by this one
// statement together with the numbers it explains, never by a separate UPDATE. A provisional night (inside
// its 3 h evidence window) is re-stored by the nightly job and may legitimately be scored from a different
// camera on a later pass (an admin fixed the primary), so a context frozen on the first write would describe
// numbers it did not produce. Once the row is final the existing finality rule stops re-storing it, so its
// context freezes with it.
//
// `wake_unconfirmed_at` (#700) is written the same way, in both halves, for the same reason: a provisional re-store
// recomputes the night's skip, and a later pass that no longer skips anything must clear it, or a stale value would
// stay this night's departure candidate in later nights' history (LEAD_FACTOR, HOW THE HISTORY LEARNS).
//
// `wake_at_sensor` and `sensor_rejects` (#917, the ESPHome sensor shadow) likewise, in both halves: a re-store writes
// what that compute saw, so a provisional row that had no sensor rows yet gains them when they arrive, and one whose
// shadow did not run this time (the readings pruned, the device removed) goes back to NULL. Bound from computeNight's
// own keys (`...summary` in computeAndStoreNight). The point of storing them is that the stored values outlive the raw
// readings' retention; a locked (reviewed) night is never re-stored, so it keeps what it had when it was locked.
//
// `stir_minutes` and `summary_facts` (the night's stored facts; see above computeNight) likewise, in both halves, bound
// from computeNight's own keys: a provisional re-store writes what that compute counted, so the facts always belong to
// the numbers they are stored beside, and a locked night keeps the detector's. ⚠️ SCORING_ALGO IS NOT BUMPED for these
// two columns, on purpose: no scoring rule changed and no existing figure moves (pinned by the golden figures in
// sleep-night-facts.test.js), so a night stored before and after them was scored by the same rules. A row whose
// `scoring_context` says the current algo can therefore still have NULL here: it was stored before the columns.
const upsertNight = db.prepare(
  `INSERT INTO sleep_nights
     (child_id, night_date, window_start, window_end, status, onset_at, wake_at,
      onset_at_shadow, wake_at_shadow, onset_at_algo, wake_at_algo,
      asleep_minutes, awake_minutes, wake_count, longest_stretch_minutes, coverage_minutes,
      unknown_minutes, in_bed_at, avg_temperature, avg_humidity, scoring_context, wake_unconfirmed_at,
      wake_at_sensor, sensor_rejects, stir_minutes, summary_facts, computed_at)
   VALUES (@child_id, @night_date, @window_start, @window_end, @status, @onset_at, @wake_at,
           @onset_at_shadow, @wake_at_shadow, @onset_at_algo, @wake_at_algo,
           @asleep_minutes, @awake_minutes, @wake_count, @longest_stretch_minutes, @coverage_minutes,
           @unknown_minutes, @in_bed_at, @avg_temperature, @avg_humidity, @scoring_context, @wake_unconfirmed_at,
           @wake_at_sensor, @sensor_rejects, @stir_minutes, @summary_facts, @computed_at)
   ON CONFLICT(child_id, night_date) DO UPDATE SET
     window_start=excluded.window_start, window_end=excluded.window_end, status=excluded.status,
     onset_at=excluded.onset_at, wake_at=excluded.wake_at, in_bed_at=excluded.in_bed_at,
     onset_at_shadow=excluded.onset_at_shadow, wake_at_shadow=excluded.wake_at_shadow,
     onset_at_algo=excluded.onset_at_algo, wake_at_algo=excluded.wake_at_algo,
     asleep_minutes=excluded.asleep_minutes,
     awake_minutes=excluded.awake_minutes, wake_count=excluded.wake_count,
     longest_stretch_minutes=excluded.longest_stretch_minutes, coverage_minutes=excluded.coverage_minutes,
     unknown_minutes=excluded.unknown_minutes,
     avg_temperature=excluded.avg_temperature, avg_humidity=excluded.avg_humidity,
     scoring_context=excluded.scoring_context,
     wake_unconfirmed_at=excluded.wake_unconfirmed_at,
     wake_at_sensor=excluded.wake_at_sensor, sensor_rejects=excluded.sensor_rejects,
     stir_minutes=excluded.stir_minutes, summary_facts=excluded.summary_facts,
     computed_at=excluded.computed_at`
);

// The QUESTION a stored night answered (#361; design: planning/361-scoring-context.md section 3): which
// camera scored it, in which timezone, over which window, by which version of the rules. Returned as the
// JSON string upsertNight stores. computeNight can be handed it back as `context` (#361 step 2,
// parseScoringContext) to re-score the night with these settings instead of today's; the admin Recompute's
// opt-in does (#361 PR 3), and then `ctx` below is that context.
//
// - Built from currentScoringContext, the one definition of today's settings (the SAME reads computeNight
//   makes: appSettings, childSleepConfig, parseHm), so the context records what was actually used.
//   computeAndStoreNight calls this straight after computeNight with nothing in between that can yield
//   (better-sqlite3 is synchronous), so the two cannot see different settings.
// - `window` is the EFFECTIVE window, `HH:MM` of what parseHm made of the saved text, never the raw text: a
//   malformed saved time (sleepInsights.test.js allows one) scores the night as 19:00, so 19:00 is stored.
// - `tz` is the configured zone or computeNight's own 'UTC' fallback, never a zone assumed here.
// - `camera_id` is the analysis camera's ID only (null when none was enabled). No camera name, address or
//   credential, and nothing about the child: the name can change and is looked up live, and those fields
//   can identify a household. Camera ids are uuids minted at creation (routes/cameras.js). Taken from the
//   SUMMARY rather than re-resolved, so it is always the camera that produced the numbers it is stored with.
// - `v` versions this JSON's own shape; `algo` versions the scoring rules (SCORING_ALGO, bumped by hand).
// ⚠️ BYTE-IDENTICAL to what step 1 wrote: the spread keeps currentScoringContext's key order (v, camera_id, tz,
// window, algo), and overriding `camera_id` replaces the value in place without moving the key. Pinned by the
// literal strings in "the stored scoring_context string is byte-identical to step 1" (scoring-context-replay).
//
// WITH `ctx` (#361 PR 3: the admin Recompute re-scored the night with the settings it was saved with; `ctx` is
// parseScoringContext's normalised object, so the spread is in step 1's key order too). What is written is the
// context the numbers were produced WITH, which is the replayed one, except for one key:
// - `algo` is TODAY's SCORING_ALGO, never the stored label (plan revision 1: settings are replayable, rules are
//   not). computeNight has one implementation, so the numbers just written came from today's rules; keeping an
//   older label would tell a later replay (and anyone reading the row) that new numbers are old rules' work.
//   Pinned by "the written context is the stored camera, timezone and window with TODAY's algo"
//   (recompute-stored-context.test.js), which plants `algo: 'older-rules'` first.
// - `camera_id` is the context's, not re-read from the summary. The two are the SAME whenever a row gets here:
//   the replay scores exactly the camera the context names, `camera_id: null` replays with no camera (null on
//   both sides), and a context camera that no longer exists is refused before the write
//   (computeAndStoreNight, `stored_camera_missing`). So this is not a second source of truth, only the shorter
//   path to the same id; the same test asserts the written id equals the stored one.
function scoringContextFor(childId, summary, ctx = null) {
  if (ctx) return JSON.stringify({ ...ctx, algo: SCORING_ALGO });
  return JSON.stringify({ ...currentScoringContext(childId), camera_id: summary.analysis_camera_id ?? null });
}

// What the admin Recompute dialog needs to offer the choice between the settings a night was saved with and
// today's (#361 PR 3), returned by the route's `?stored=1` as `contexts`. ADDED to that answer, never replacing
// a key (a running page is a deployed client). Built here rather than in the route so "what counts as a
// difference" has one definition beside the context code it compares.
//   - `stored_state`: 'none' (no saved row, or a row saved before #361 with a NULL column: a legacy night),
//     'unreadable' (a value parseScoringContext refuses), or 'ok'. The UI shows the choice disabled with a
//     reason for the first two on a saved night, so a legacy night is not silently missing the option.
//   - `differs`: the camera, the timezone or the window differ between the two. NOT `algo`: the re-score uses
//     today's rules whichever settings are chosen (computeNight has one implementation), so a different rules
//     label alone leaves nothing to choose between. The windows are compared as the EFFECTIVE `HH:MM`
//     (effectiveHm), the form both sides are written in, so `7:5` and `07:05` (one hand-edited row) are equal.
//   - `camera_names`: looked up LIVE by id (null for none, or for a camera that no longer exists), so a renamed
//     camera shows its new name. Names only: no address, credential or other camera field reaches the browser,
//     and nothing about the child.
export function scoringContextChoice(childId, storedRaw) {
  const current = currentScoringContext(childId);
  const stored = storedRaw == null ? null : parseScoringContext(storedRaw);
  const storedState = storedRaw == null ? 'none' : stored ? 'ok' : 'unreadable';
  const nameOf = (id) => (id == null ? null : contextCameraStmt.get(id)?.name ?? null);
  const differs = !!stored && (
    stored.camera_id !== current.camera_id
    || stored.tz !== current.tz
    || effectiveHm(stored.window.start) !== current.window.start
    || effectiveHm(stored.window.end) !== current.window.end
  );
  return {
    stored_state: storedState,
    stored,
    current,
    differs,
    camera_names: { stored: stored ? nameOf(stored.camera_id) : null, current: nameOf(current.camera_id) },
  };
}

// --- #361 PR 4a: a FINISHED night is shown with the settings it was saved with -------------------------------
//
// Why (owner, 2026-10-20, #361 Q1): the sleep detail page worked every night out afresh with TODAY's camera,
// timezone and window, while the child's card shows the SAVED row. So after a camera was turned off, moved to
// another child, demoted by a new main camera or dragged down the tile order, or after the window or the timezone
// changed, a finished night's page changed (or went `no_data`, the #361 report) while its card did not. This is the
// ONE place that decides which settings the page uses: the route's `context=auto` (what the detail page sends)
// calls it with mode 'auto', and `context=current` or no `context` (the page's "Show with today's settings", and
// every older client) with mode 'current'.
//
// The rule, for mode 'auto': replay the saved row's context iff ALL of these hold, else work the night out with
// today's settings exactly as before:
//   1. the child tracks sleep (plan R3). `off` wins over a context inside computeNight too, and an off night has
//      nothing to choose between, so it gets no `scoring_view` (no line, no toggle on the page);
//   2. a saved row exists and the WALL CLOCK has reached that row's own `window_end` (plan R1, the ⚠️ below);
//   3. its `scoring_context` parses: a legacy NULL row (saved before #361, never backfilled) or an unreadable one
//      stays live, as today;
//   4. it differs from today's in camera, timezone or window (scoringContextChoice's `differs`; NOT the rules label,
//      which a replay cannot honour anyway). With identical settings a replay would give the same numbers and only
//      add keys, so the plain compute is returned untouched and the page shows nothing new;
//   5. the night is NOT in progress under TODAY's settings (`currentNightDate(childId) !== nightDate`; checked right
//      after rule 2, before the parse, because it is cheaper). Found in the PR 4a code review, by a probe: a window
//      END moved later after the night was saved (Melbourne, 19:30-07:00, stored at 07:30; at 07:45 the end becomes
//      09:00; at 08:00) leaves the saved row's window_end in the past while today's window is still open. The child's
//      card and /sleep/live then show the night LIVE ("tonight", in progress), and without this rule the page showed
//      a finished replay beside them (in progress false, other minutes). Staying live is what keeps the three
//      agreeing; the saved settings apply once today's window has closed too.
//
// ⚠️ WHY THE WALL CLOCK AGAINST `window_end`, NOT THE ROW'S `computed_at` (plan R1, from the Opus plan review). The
// nightly job and storeNightBeforeCorrection judge "final" by the row's OWN computed_at (#351), and the first draft
// of this rule copied them. But two common states never get a write after the evidence horizon, so under that rule
// they would be shown LIVE for good while their card shows the saved row:
//   (a) a night a parent corrected before ~10:00. It is locked, the job skips it for ever, and its computed_at stays
//       early (storeNightBeforeCorrection: "a locked row's computed_at stays early for good");
//   (b) THE #361 CASE ITSELF. The job stores `ok` at 07:30, an admin turns the camera off at 08:00, and every later
//       pass computes `no_data`, is refused `would_downgrade` and leaves computed_at at 07:30, so the page would say
//       "no data" for good while the card says `ok`.
// With the window-end rule the page uses the SAME settings as the row the card shows, in every state: a re-store
// that succeeds rewrites the context with today's settings (identical, so rule 4 makes it a plain compute), and a
// refused one leaves the old context beside the old numbers, which is what the card shows. The job's own worry (a
// full-evidence replay while the card still serves an earlier pass) applies just as much to today's live compute, so
// it never favoured computed_at. `window_end` is the ROW's (the pass that was saved), never rebuilt from today's
// window. A row whose window has not ended (an admin store or the demo seed during the night) is live, as today.
//
// Returns computeNight's answer, plus, ONLY when rules 1-5 hold, `scoring_view: { applied, stored, current,
// camera_names, algo_differs }` in BOTH modes (plan R3), so the page can say which settings it used and offer the
// other: `applied` is 'stored' for mode 'auto', 'current' for mode 'current'. A replay also carries computeNight's
// `scoring` block, and a saved camera that no longer exists makes it `no_data` with `scoring.problem:
// 'camera_deleted'`, never a quiet fallback to today's camera. When rules 1-5 do not hold there is NO new key in
// either mode (a plain night's answer is byte-identical: display-stored-context.test.js).
//
// KNOWN LIMITS (docs/sleep-tracking.md, "Finished nights use the settings they were saved with"; where one has a
// remedy it is the page's "Show with today's settings" or an admin's Recompute with today's settings):
//   - the RULES are today's (one implementation); `algo_differs` says the saved numbers came from older ones;
//   - room climate, the alert list and the wake clips follow the child's cameras today, and a camera that moved to
//     another child within the night's span replays with its new room (computeNight's PR 2 limits). Room activity
//     (`visits`) is NOT one of them: it is read from the scored camera, so it follows the replay;
//   - a deleted camera's samples are purged with it (entityPurge), so its nights replay as `no_data` where today's
//     settings would show another camera's night;
//   - a context saved with `camera_id: null` (no camera was on) replays as `no_data` even after a camera is assigned;
//   - a night whose samples have aged out (kept 30 days) is `no_data` either way, while its card keeps the numbers.
//
// Reads only, writes nothing, so a scratch script can call it with Date.now pinned (the old-vs-new A/B).
const displayRowStmt = db.prepare('SELECT window_end, scoring_context FROM sleep_nights WHERE child_id = ? AND night_date = ?');
const DISPLAY_MODES = new Set(['auto', 'current']);

export function computeNightForDisplay(childId, nightDate, { includeTimeline = false, mode = 'auto' } = {}) {
  // A mode nobody asked for must not quietly become one of the two (the route validates first; this is for any
  // other caller).
  if (!DISPLAY_MODES.has(mode)) {
    throw new TypeError(`computeNightForDisplay: mode must be 'auto' or 'current', got ${JSON.stringify(mode)}`);
  }
  const choice = savedSettingsToShow(childId, nightDate);
  if (!choice) return computeNight(childId, nightDate, { includeTimeline });
  const applied = mode === 'auto' ? 'stored' : 'current';
  const night = computeNight(childId, nightDate, { includeTimeline, context: applied === 'stored' ? choice.stored : null });
  return {
    ...night,
    scoring_view: {
      applied,
      stored: choice.stored,
      current: choice.current,
      camera_names: choice.camera_names,
      algo_differs: choice.stored.algo !== SCORING_ALGO,
    },
  };
}

// Rules 1-5 above: scoringContextChoice's answer when the saved settings would be replayed, else null. `raw` is the
// row's `scoring_context` exactly as stored, for displayContextFor's key.
function savedSettingsToShow(childId, nightDate) {
  if (!childSleepConfig(childId).track) return null;
  const row = displayRowStmt.get(childId, nightDate);
  if (!row || row.scoring_context == null) return null;
  // Written as "not at or past", so a window_end that does not parse (NaN; never written by upsertNight) is live.
  const windowEndMs = new Date(`${row.window_end.replace(' ', 'T')}Z`).getTime();
  if (!(Date.now() >= windowEndMs)) return null;
  // Rule 5: still in progress under today's window (a window end moved later after the save), so live, as the
  // card and /sleep/live show it.
  if (currentNightDate(childId) === nightDate) return null;
  const choice = scoringContextChoice(childId, row.scoring_context);
  if (choice.stored_state !== 'ok' || !choice.differs) return null;
  return { ...choice, raw: row.scoring_context };
}

// --- #361 PR 4b: the morning review uses the same settings as the detail page ---------------------------------
//
// Why (owner, #361, "Do both", 2026-10-21): after PR 4a the detail page works a finished night out with the camera,
// timezone and window it was saved with, but the review page ("Was this night right?") still used today's. After a
// window, timezone or camera change its "What we recorded" differed from the page, its photo list came from today's
// cameras and today's timezone's noon to noon, and the save-time check of an echoed time (reportableSpanMs) used
// today's window, which could file a replayed time a day out.
//
// So this is the ONE decision for the review, and it is the detail page's: `savedSettingsToShow`, rules 1-5 above, no
// rule of its own. Returns `{ context, key }` when the page would show the saved settings (`context` the parsed saved
// context, `key` the row's `scoring_context` string exactly as stored), else null (today's settings). One decision
// serves all four uses, so they cannot disagree with each other or with the detail page: the review's `computed`
// numbers, the photo list (which camera set, whose noon to noon), the frame ids and verdicts a save may name (they
// are validated against that same list), and the span an echoed time is trusted in (reportableSpanMs). Reads only.
//
// `key` exists for the PUT (plan R1): the review route sends it with the page and the page sends it back, and a save
// whose key no longer matches is refused (409 `settings_changed`) BEFORE anything is written. Without that, a night
// shown with its saved 00:00-08:00 window (asleep just after midnight, up at 07:00) and re-saved with today's
// 19:00-07:00 before the save is checked against today's span: both times fall outside it, the noon rule dates BOTH a
// day later, they still pass the ordering checks, and a wrong night is stored (review-stored-context.test.js).
// The exact string, not the parsed fields: any re-save of the night (the nightly job, a Recompute, a review's
// store-first) is a reason to look again, and string equality cannot be fooled by key order. ⚠️ KNOWN LIMIT: with
// no usable saved context the key is '' before and after a settings change, so the PUT cannot see that change.
export function displayContextFor(childId, nightDate) {
  const choice = savedSettingsToShow(childId, nightDate);
  return choice ? { context: choice.stored, key: choice.raw } : null;
}

// ROADMAP §1.6: what the parent was actually TOLD about a night's wake time, so a later recompute can
// tell "never notified" from "notified, wake was unknown" apart — see runNightlySleepJob. Deliberately
// separate from upsertNight (never in its column list) — an ordinary recompute, including the admin
// "Recompute this night" route, must never touch these; only the notify path below writes them.
const recordFirstNotified = db.prepare(
  'UPDATE sleep_nights SET notified_at = ?, notified_wake_at = ? WHERE child_id = ? AND night_date = ?'
);
const recordFollowupNotified = db.prepare(
  'UPDATE sleep_nights SET notified_wake_at = ? WHERE child_id = ? AND night_date = ?'
);
// A night that was actually scored. Anything else is an absence of data, not a measurement.
const SCORED = new Set(['ok', 'empty']);

// ★ HAS A PARENT CORRECTED THIS NIGHT? One definition, used by every lock and gate below.
//
// A review row CORRECTS a night when it carries any of the four things applyCorrection (sleepReviews.js)
// lays over the detector's answer: "no one was in the bed", or a true asleep, wake or in-bed time. It is
// NOT "a review row exists": a dismissal, a note, or a save of per-event verdicts alone all write a row
// with none of those, and none of them change what the night shows, so none of them may lock it.
// `dismissed` is deliberately absent for the same reason (the overlay ignores it).
//
// ⚠️ This SQL and sleepReviews.js's `reviewCorrectsNight` are two spellings of ONE rule and must never
// drift: a column the overlay starts reading but this ignores would leave a corrected night unlocked, and
// the reverse would freeze a night whose display nothing changed. The PRAGMA-driven test in
// review-in-bed-and-lock.test.js plants each sleep_reviews column on its own and fails if the two
// disagree about any of them. Read directly here rather than through sleepReviews.js, which imports this
// module.
//
// The two read the same VALUES the same way too, not just the same columns (fix round, 2026-09-30): the
// flag counts only when it is exactly 1 (`saidNobody` in JS), and a time only when it is a non-empty
// string. `IS NOT NULL` alone read '' as a correction that the overlay (where '' is falsy) ignores, so a
// row could lock a night whose display nothing had changed. The same test plants '' and 0 / -1 as well.
const CORRECTED_REVIEW_SQL =
  "r.nobody_in_bed = 1 OR COALESCE(r.true_onset_at, '') <> '' OR COALESCE(r.true_wake_at, '') <> '' "
  + "OR COALESCE(r.true_in_bed_at, '') <> ''";
const parentCorrectedNight = db.prepare(
  `SELECT 1 FROM sleep_reviews r WHERE r.child_id = ? AND r.night_date = ? AND (${CORRECTED_REVIEW_SQL})`
);

// ★ THE LOCK: a night a parent has corrected is complete, and nothing recomputes its stored row again.
//
// Why (owner's rule, 2026-09-30): a child's wake was corrected to 06:10 on staging, and a couple of hours
// later the night "recalculated" after the bed was changed. runNightlySleepJob keeps re-storing a night for
// ~3h after its window closes (issue #351) and never read sleep_reviews, and applyCorrection derives the
// corrected night's asleep minutes and wake count from whatever that stored row says at read time, so a
// later pass could change a night the parent had already put right. "Once a parent has corrected a night
// it is complete and must not be overridden." Nothing here is specific to that house: it is per child
// and per night, it reads no clock but the row's own, and every install gets the same rule.
//
// Locked = the correction above AND a stored row that is SCORED (ok/empty) AND was computed at or after
// its own window closed. Each extra condition is there for a reason:
//   - SCORED: a correction on a `no_data` (or missing) row must not freeze it unscored. The job keeps
//     refining such a night until it scores, which also keeps its timelapse (started on the first pass
//     that stores it `ok`, see the gate at the end of runNightlySleepJob), and the lock takes hold from
//     the first SCORED pass on.
//     ⚠️ KNOWN LIMIT (documented in the README): that first scored pass is what locks. If it scores
//     `empty` where a later pass would have found the child (`ok`, the empty->ok case of #419), the night
//     stays `empty` under the parent's times, because the later pass never runs. Removing the correction
//     unlocks it while it is still the last completed night, and its frames are still there then: the
//     #419 sweep keeps a locked `empty` night's frames until the next night closes (its computed_at is
//     before the horizon), so the owed pass can still make its timelapse.
//   - `computed_at >= window_end`: a row written while its window was still open is a snapshot of a night
//     in progress (only an admin `?store=1` for tonight, or the demo seed, writes one). It is never "the
//     night as the parent judged it", so it must not freeze. This is plan review R9 ("a nobody flag on an
//     in-progress night does not lock"; the overlay ignores it there too), done from the row's OWN columns
//     rather than the wall clock, so it cannot drift into the #351 "gate on now" bug. Both are
//     'YYYY-MM-DD HH:MM:SS' UTC text, so the string comparison is a time comparison.
const nightLockedStmt = db.prepare(
  `SELECT 1 FROM sleep_nights n
     JOIN sleep_reviews r ON r.child_id = n.child_id AND r.night_date = n.night_date
    WHERE n.child_id = ? AND n.night_date = ?
      AND n.status IN (${[...SCORED].map((s) => `'${s}'`).join(', ')})
      AND n.computed_at >= n.window_end
      AND (${CORRECTED_REVIEW_SQL})`
);

// Is this child-night locked against recomputation? Exported for the route's `?stored=1` answer, so the
// UI keys on the server's own verdict rather than re-deriving it from `night.corrected` (a corrected night
// whose stored row is missing or `no_data` is NOT locked, and Recompute is its only fix).
export function nightIsLocked(childId, nightDate) {
  return !!nightLockedStmt.get(childId, nightDate);
}

// Compute a night and store it, upserting over whatever was there.
//
// ⚠️ `allowDowngrade: false` is THE data-loss guard, and it exists because recomputing is now something
// a person can ask for (the admin "Recompute" control on the sleep detail view). Two retention numbers
// sit exactly on top of each other: `activity_samples` are kept 30 days (RETENTION_DAYS,
// activityTracker.js) and the sleep detail date picker offers exactly 30 days (HISTORY_DAYS,
// SleepDetail.jsx). So THE OLDEST NIGHT A USER CAN BROWSE IS SITTING ON THE RETENTION BOUNDARY —
// recompute it and the minutes behind it are already gone, so it comes back `no_data` and overwrites a
// perfectly good scored row that is kept forever. Irreversible: the samples that produced the original
// no longer exist.
//
// So a recompute may improve a night, or re-score it differently, but it may never turn a night that
// WAS scored into one that isn't.
//
// ⚠️ Since issue #508 there is a SECOND way to reach this refusal, and the guard is kept for it on
// purpose: a night stored `ok` before #508 whose video had stalled for more than half the window now
// computes `no_data` (those minutes are unwatched), so a recompute is refused and the stored `ok` stays
// until the guard is revisited. The admin route tells the cases apart by the refused summary's `status`
// first (anything but `no_data`, e.g. a fully watched `ok` that now reads `no_sleep`, is neither "aged
// out" nor "too little watched") and only then by `coverage_minutes` (0 = nothing left to read, i.e. aged
// out; > 0 = data present, too little of it watched). In runNightlySleepJob a refusal leaves `computed_at` untouched, so the night is retried on
// every 30-minute tick — TRACED for #508: bounded, because the job only ever visits
// lastCompletedNightDate, which moves on when the next night's window closes (at most ~48 ticks, each
// one computeNight and no write, no notification, no timelapse action). Pinned by the #508 multi-pass
// test in recompute-night.test.js. Not new with #508: any refused downgrade (a camera deleted mid-window)
// already behaved this way. The guard lives here rather than in the route so it protects every
// caller — including `runNightlySleepJob` itself, which passes `allowDowngrade: false` explicitly (found
// missing by adversarial review of issue #351's own fix). Two DIFFERENT protections are in play and it
// is easy to conflate them: within a SINGLE computeNight call, status is decided from window-bounded
// coverage/metrics alone, before the post-window lookahead extension (issue #352) ever runs, so status
// cannot regress from the metrics extension itself. But issue #351 means the job can now call
// computeNight AGAIN, later, as a SEPARATE invocation — and nothing stops that second call from seeing
// LESS data than the first (a camera unassigned/deleted, a child's window changed) and legitimately
// computing `no_data` where the first call saw `ok`. `allowDowngrade: false` is what actually stops that
// from overwriting a good row — the single-call ordering guarantee above does not reach across two
// separate job passes at all.
//
// ⚠️ A THIRD REFUSAL, `reviewed` (2026-09-30): a night a parent has corrected is never re-stored — see
// nightIsLocked above for why and for exactly what "corrected" and "locked" mean. It lives in the SAME
// `!allowDowngrade` path as the other two, so it covers every production caller (the job, the admin
// `?store=1` route and the demo seed all pass `allowDowngrade: false`), and it is checked FIRST, before
// `would_downgrade`, so a locked night is never told its data aged out when the real reason is the
// parent's correction. `allowDowngrade: true` (only tests use it) skips all three. This makes
// computeAndStoreNight the only writer of the computed summary that the lock has to guard; the
// notification-ledger updates (recordFirstNotified / recordFollowupNotified) and deleting a child touch
// sleep_nights separately and are unaffected.
//
// `context` (#361 PR 3): a scoring context (parseScoringContext's shape, or the stored JSON string) to re-score
// the night WITH instead of today's settings; the admin Recompute's opt-in "use the settings this night was
// saved with" is the only caller that passes one. Omitted or null: exactly the call it always was (the job,
// the review's store-first, the demo seed and the default Recompute all pass none). Garbage THROWS, as
// computeNight does, and before anything is computed or written: a caller that meant "the stored settings"
// must never get today's silently. It is normalised here so the context written (scoringContextFor) is in step
// 1's key order whatever object a caller handed over.
//
// ⚠️ A FOURTH REFUSAL, `stored_camera_missing` (#361 PR 3): a replay whose context camera no longer exists
// (computeNight answers no_data with `scoring.problem: 'camera_deleted'`) is NEVER stored, whatever
// `allowDowngrade` says and whatever the saved row's status. Storing it would add nothing (a no_data row that
// only says the camera is gone) and, over a scored row, the `would_downgrade` refusal would blame aged-out
// data for what is really a deleted camera. It comes AFTER `reviewed`, so a locked night still says it is
// locked (the precedence the lock was given above), and BEFORE the two downgrade guards, so the reason given
// is the real one. Order: reviewed, stored_camera_missing, would_downgrade, would_blank_notified_wake.
export function computeAndStoreNight(childId, nightDate, { allowDowngrade = true, context = null } = {}) {
  const ctx = context == null ? null : parseScoringContext(context);
  if (context != null && !ctx) {
    throw new TypeError('computeAndStoreNight: `context` is not a valid scoring context (see parseScoringContext)');
  }
  const summary = computeNight(childId, nightDate, { context: ctx });
  // Read only for the guarded path, exactly as before: `allowDowngrade: true` (tests only) skips every guard
  // except `stored_camera_missing`.
  const existing = allowDowngrade
    ? null
    : db
      .prepare('SELECT status, notified_wake_at FROM sleep_nights WHERE child_id = ? AND night_date = ?')
      .get(childId, nightDate);
  if (existing && nightIsLocked(childId, nightDate)) {
    return { ...summary, stored: false, refused: 'reviewed' };
  }
  if (ctx && summary.scoring?.problem) {
    return { ...summary, stored: false, refused: 'stored_camera_missing' };
  }
  if (existing) {
    if (!SCORED.has(summary.status) && SCORED.has(existing.status)) {
      return { ...summary, stored: false, refused: 'would_downgrade', stored_status: existing.status };
    }
    // ROADMAP §1.6: once a parent has been TOLD a specific wake time (a follow-up notification
    // fired, see notifySleepReportUpdates/runNightlySleepJob), never let a later, weaker pass
    // quietly take it back. The departure scan can lose a previously-qualifying exit candidate as
    // accumulated daytime activity grows (activeSuffix, this file's !inProgress block) and fall back
    // to wake_at: null while status stays 'ok' — the allowDowngrade guard above does not catch this,
    // it only protects `status`. Without this second guard, the notification tray could say "up
    // 06:50" while the stored card silently went back to "still asleep" minutes later — a
    // self-contradiction this feature would introduce, not one that exists today.
    if (existing.notified_wake_at != null && summary.wake_at == null) {
      return { ...summary, stored: false, refused: 'would_blank_notified_wake' };
    }
  }
  upsertNight.run({
    child_id: childId,
    ...summary,
    avg_temperature: summary.climate?.temp_avg ?? null,
    avg_humidity: summary.climate?.humidity_avg ?? null,
    // After `...summary`, so it can never be shadowed by a computeNight key. Only bound here, never added
    // to `summary` or the return value below: computeNight's output, and so every API response built from
    // it, stays exactly as it was (#361 PR 1 changes no number and no response shape except the stored row).
    // With a context, the context the night was re-scored WITH, and today's rules label (see scoringContextFor).
    scoring_context: scoringContextFor(childId, summary, ctx),
    // #700: only the skipped exit's time is stored: it is this night's departure candidate in later nights' history,
    // which is how a skipped night still teaches the rule a new routine (LEAD_FACTOR, HOW THE HISTORY LEARNS).
    // Bound here like scoring_context, never a key of `summary`, so the response shape stays as computeNight made it.
    wake_unconfirmed_at: summary.wake_unconfirmed?.at ?? null,
    // toSqlUtc truncates to the minute (it exists to match activity_samples.bucket_start) — a harmless
    // sub-minute fuzz against runNightlySleepJob's 3h/30min-granularity finality check, and nothing else
    // reads computed_at at second precision.
    computed_at: toSqlUtc(new Date()),
  });
  return { ...summary, stored: true };
}

// The refresh the nightly job still owes a night, done NOW, because a parent is about to lock it by
// saving a correction. Called on EVERY save that leaves the review correcting the night, BEFORE anything of
// that save is written: by the review route (routes/children.js) after its last refusal and before
// applyVerdicts writes the event answers, and by saveNightReview itself for any other caller (the route
// passes `storeFirst: false` so it is not run twice; wording corrected in fix round 3, Opus #4). For the
// FIRST correction the lock is not yet in force, so computeAndStoreNight lets the store through once; for
// every later save (a re-edit, a note, a verdict) the night is already locked, and the first check below
// returns before any compute (see there).
//
// Why (both plan reviewers, 2026-09-30): the morning card is offered on the FIRST stored row, and that
// row stays provisional for ~3h after the window closes (#351) while the job keeps refining it. Locking
// at review time without this would freeze most corrected nights at their first rough pass, and a plain
// "That's right" confirmation locks too. So the night is re-stored from a fresh computeNight at the
// moment of the save, and it is THAT row the lock keeps.
//
// ⚠️ KNOWN LIMIT: "fresh at the moment of the save" is not always what the parent was looking at. A page
// left open shows the night as it was computed when the page loaded, and a completed night's wake keeps
// drifting until ~10:00 as daytime activity fills the lookahead (measured 2026-08-29: 05:51 at 08:16,
// 08:31 at 09:50). The row stored and locked here is the SAVE-time compute. The review row still records
// what was on screen (computed_onset_at / computed_wake_at), so the difference stays visible. README.
//
// ⚠️ DELIBERATELY NARROWER than "store on every correction", and each skip is a case where storing would
// do harm or add nothing:
//   - already LOCKED: a later save on a night the parent has already corrected. The store would be refused
//     (`reviewed`) anyway, but only AFTER a full computeNight: every re-edit, note or verdict on a corrected
//     night paid for one, and a compute that threw would have 500'd a save after applyVerdicts had written
//     (both reviewers, fix round 2026-09-30). Checked first, before anything else is read.
//   - no row, or an unscored one (`no_data`/`no_sleep`/`off`): the lock does not hold on those anyway,
//     and creating or upgrading the row here would take the night's FIRST scored pass away from the job.
//     That pass sends the first sleep report and starts the night's timelapse. When this was decided, it
//     was also the only thing that ever assembled a night's frames or discarded an empty night's, so a
//     night scored here kept its raw frames on disk forever with no timelapse; since then the #450 retry
//     assembles an `ok` night that has frames and no video, and the #419 sweep discards a final `empty`
//     night's frames, so what storing here would still cost is the first report. The job scores such a
//     night on its next tick (with its report and timelapse as usual) and the lock takes hold from then.
//     ⚠️ OWNER DECISION (2026-09-30, fix round 2, raised by both code reviewers): kept this way knowing
//     its cost. The lock then holds whatever that first scored pass stored, so a corrected night whose
//     first pass has no wake yet (a departure still being confirmed) keeps that blank wake until the parent
//     adds one to the review, or removes the correction while it is still the last night. Storing here
//     instead would cost the first report (and, when this was decided, the timelapse), which is worse.
//     README, "Known limits".
//   - not the child's LAST COMPLETED night: the job only ever visits that one night, so it owes no other
//     night anything. ⚠️ The finality check below cannot stand in for this (found in fix-round review,
//     2026-09-30): rows written before #351 (0.31.0) were written once and never finalised, and a locked
//     row's computed_at stays early for good, so an old night's OWN computed_at can still read
//     "provisional" weeks later. Without this, any signed-in user saving a correction on a ten-day-old
//     night re-scored it with today's detector.
//   - the window has not closed yet: storing now would write a night in progress.
//   - the row is already FINAL: computed at or after its evidence horizon, judged on the row's OWN
//     computed_at exactly as the job's gate does. ⚠️ NOT on the current time: that is the #351 bug. Between
//     the horizon and the job's next 30-minute tick, a row last written BEFORE the horizon is still owed
//     one pass (the one that can see the whole lookahead); judged on "now" it would look final, this
//     would skip, and the lock would then freeze that early row forever. Re-scoring a truly final row
//     would also let a caregiver re-score with today's detector, which is what the admin Recompute is for.
// So this only ever does what the job itself would have done on its next tick, earlier.
export function storeNightBeforeCorrection(childId, nightDate, nowMs = Date.now()) {
  if (nightIsLocked(childId, nightDate)) return { stored: false, skipped: 'locked' };
  const row = db
    .prepare('SELECT status, window_end, computed_at FROM sleep_nights WHERE child_id = ? AND night_date = ?')
    .get(childId, nightDate);
  if (!row || !SCORED.has(row.status)) return { stored: false, skipped: 'unscored' };
  if (nightDate !== lastCompletedNightDate(childId)) return { stored: false, skipped: 'not_last_night' };
  const utcMs = (s) => new Date(`${s.replace(' ', 'T')}Z`).getTime();
  if (nowMs < utcMs(row.window_end)) return { stored: false, skipped: 'in_progress' };
  if (isEvidenceFinal(row.window_end, utcMs(row.computed_at))) return { stored: false, skipped: 'final' };
  return computeAndStoreNight(childId, nightDate, { allowDowngrade: false });
}

export function getStoredNights(childId, limit = 14) {
  return db
    .prepare('SELECT * FROM sleep_nights WHERE child_id = ? ORDER BY night_date DESC LIMIT ?')
    .all(childId, Math.min(60, Math.max(1, limit)));
}

// --- Phase 5: temperature ↔ sleep correlation ---

const INSIGHT_MIN_NIGHTS = 5; // fewer than this and any correlation is noise — say "keep tracking"
const INSIGHT_R = 0.35; // |Pearson r| at/above this counts as a real link (moderate)
const INSIGHT_TEMP_SPREAD = 1; // need at least this much °C spread across nights, else "too flat to tell"
// A verdict needs at least this many nights in EACH of the cooler and the warmer group (#365). A
// JUDGEMENT, NOT A MEASUREMENT: it was chosen by the owner, not fitted to any household's data, and no
// night anywhere set it. It is deliberately house-agnostic: it counts nights, never degrees, minutes or
// a timezone, so it means the same thing in every home and climate. What it guards against: the median
// split can leave a group of one (the case the issue filed: four nights at 20°C and one at 22°C gave
// "warm_more_wakes" from a single warm night). Below it the card says "not enough nights yet" and shows
// no verdict. Known limit: 10 per group is not a statistical guarantee, only a floor under the worst
// case; the card is still "a pattern, not a cause". The median night(s) belong to neither group, so the
// least that can ever qualify is 21 tracked nights.
const INSIGHT_MIN_GROUP_NIGHTS = 10;

function pearson(xs, ys) {
  const n = xs.length;
  if (n < 2) return null;
  if (Math.max(...ys) === Math.min(...ys)) return null; // exact constant rates can leave rounding dust after centering
  const mx = xs.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx, b = ys[i] - my;
    num += a * b; dx += a * a; dy += b * b;
  }
  if (dx === 0 || dy === 0) return null;
  return num / Math.sqrt(dx * dy);
}

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const wakeRate = (row) => row.wake_count * 60 / row.coverage_minutes;

function leaveOneOutStable(temps, rates, median, verdictClass) {
  // Owner decision 2026-11-17 (#365, Codex plan review): a single night must not carry a headline.
  // This hard gate is judgement, not a measured confidence level. Recheck both correlation and the
  // direction of the displayed groups; keep their full-set median and membership fixed, and do not
  // reapply the minimum group size after a drop. Compare drop rates before rounding: rounding here
  // could mark a night unstable even when the displayed averages would not change.
  for (let i = 0; i < temps.length; i++) {
    const remainingR = pearson(temps.filter((_, j) => j !== i), rates.filter((_, j) => j !== i));
    if (verdictClass === 'warm_more_wakes' ? remainingR == null || remainingR < INSIGHT_R
      : remainingR == null || remainingR > -INSIGHT_R) return false;
    const coolRates = rates.filter((_, j) => j !== i && temps[j] < median);
    const warmRates = rates.filter((_, j) => j !== i && temps[j] > median);
    if (!coolRates.length || !warmRates.length) return false;
    const agrees = verdictClass === 'warm_more_wakes'
      ? mean(warmRates) > mean(coolRates) : mean(warmRates) < mean(coolRates);
    if (!agrees) return false;
  }
  return true;
}

// Does room temperature correlate with this child's sleep, across their recent stored nights? Uses the
// per-night avg_temperature stored on each 'ok' night (so it needs no re-scan of sensor history). Splits
// the nights at the median temperature into a warmer half and a cooler half and compares wake-up rates
// per watched hour of the window + sleep duration, and reports a Pearson r for temp↔rate. All temperatures are Celsius (the client converts to
// the user's unit). Returns { status }: 'off' | 'insufficient' | 'ok'. The client renders the wording.
//
// ⚠️ A night a parent marked "no one was in the bed" is EXCLUDED, even though its stored row still
// says 'ok'. This reads sleep_nights directly rather than through applyCorrection, so the overlay never
// reaches it. Without the NOT EXISTS below, a night the detector scored as sleep in an empty bed would
// keep its invented wake count and duration in these averages after the parent has said it never
// happened. Time corrections are NOT applied here (pre-existing: the stored detector figures are used),
// which is a smaller error of degree, not a whole fictional night.
export function sleepInsights(childId, { nights = 30 } = {}) {
  if (!childTracksSleep(childId)) return { status: 'off' };
  const rows = db
    .prepare(
      `SELECT n.night_date, n.wake_count, n.asleep_minutes, n.coverage_minutes, n.avg_temperature, n.avg_humidity
         FROM sleep_nights n
         WHERE n.child_id = ? AND n.status = 'ok' AND n.avg_temperature IS NOT NULL
           AND n.wake_count IS NOT NULL AND n.asleep_minutes IS NOT NULL AND n.coverage_minutes > 0
           AND NOT EXISTS (SELECT 1 FROM sleep_reviews r WHERE r.child_id = n.child_id AND r.night_date = n.night_date AND r.nobody_in_bed = 1)
         ORDER BY n.night_date DESC LIMIT ?`
    )
    .all(childId, Math.min(60, Math.max(1, nights)));

  if (rows.length < INSIGHT_MIN_NIGHTS) {
    return { status: 'insufficient', nights_analyzed: rows.length, min_nights: INSIGHT_MIN_NIGHTS };
  }

  const temps = rows.map((r) => r.avg_temperature);
  // Owner decision 2026-11-17 (#365, Codex plan review): use wake-ups per watched hour of the
  // configured window, not per hour slept. Sleep is an outcome and short spans can inflate that rate.
  // The denominator is observed coverage, not an estimate of time between onset and wake.
  const rates = rows.map(wakeRate);
  const averageCoverageHours = mean(rows.map((r) => r.coverage_minutes)) / 60;
  const asleep = rows.map((r) => r.asleep_minutes);
  const spread = Math.max(...temps) - Math.min(...temps);

  const rWakes = pearson(temps, rates);
  const rAsleep = pearson(temps, asleep);

  // Median split into cooler/warmer halves (the middle night, on an odd count, drops out of both).
  const sorted = [...temps].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const cool = rows.filter((r) => r.avg_temperature < median);
  const warm = rows.filter((r) => r.avg_temperature > median);

  const half = (set) => ({
    nights: set.length,
    avg_temp: Math.round(mean(set.map((r) => r.avg_temperature)) * 10) / 10,
    // Owner decision 2026-11-17 (#365, Codex plan review): both columns use the SAME average
    // observed night so they agree with the rate verdict. This scale is judgement, not measurement.
    avg_wakes: Math.round(mean(set.map(wakeRate)) * averageCoverageHours * 10) / 10,
    avg_asleep_minutes: Math.round(mean(set.map((r) => r.asleep_minutes))),
  });
  const cooler = cool.length ? half(cool) : null;
  const warmer = warm.length ? half(warm) : null;

  // Verdict the UI turns into a sentence. 'flat' = temperature barely varied, so we can't say anything.
  // 'flat' stays FIRST (#365): it says nothing about sleep, only that the room barely varied. A room
  // that barely varies leaves one or both groups short or empty (nights equal to the median join
  // neither), so gating it would tell that house "not enough nights yet" when the honest answer is
  // "the room did not change enough to compare".
  // 'not_enough_nights' withholds every actual verdict until both groups reach the minimum; the
  // arithmetic below it is unchanged once they do.
  let verdict = 'none';
  if (spread < INSIGHT_TEMP_SPREAD) verdict = 'flat';
  else if (cool.length < INSIGHT_MIN_GROUP_NIGHTS || warm.length < INSIGHT_MIN_GROUP_NIGHTS) verdict = 'not_enough_nights';
  // Owner decision 2026-11-17 (#365, Codex plan review): median-tied nights affect r but appear
  // in neither column. A directional headline needs the rounded values readers see to agree too;
  // an unrounded difference that displays as equal is not evidence for a directional headline.
  else if (rWakes != null && rWakes >= INSIGHT_R &&
    warmer.avg_wakes > cooler.avg_wakes) verdict = 'warm_more_wakes';
  else if (rWakes != null && rWakes <= -INSIGHT_R &&
    warmer.avg_wakes < cooler.avg_wakes) verdict = 'warm_fewer_wakes';

  let direction;
  if (verdict === 'warm_more_wakes' || verdict === 'warm_fewer_wakes') {
    if (!leaveOneOutStable(temps, rates, median, verdict)) {
      direction = verdict === 'warm_more_wakes' ? 'more' : 'fewer';
      verdict = 'unstable';
    }
  }

  return {
    status: 'ok',
    nights_analyzed: rows.length,
    verdict,
    ...(direction ? { direction } : {}),
    min_group_nights: INSIGHT_MIN_GROUP_NIGHTS, // additive (#365): the UI says "N of 10" with it
    temp_wake_r: rWakes == null ? null : Math.round(rWakes * 100) / 100,
    temp_asleep_r: rAsleep == null ? null : Math.round(rAsleep * 100) / 100,
    temp_spread: Math.round(spread * 10) / 10,
    overall: {
      avg_temp: Math.round(mean(temps) * 10) / 10,
      min_temp: Math.round(Math.min(...temps) * 10) / 10,
      max_temp: Math.round(Math.max(...temps) * 10) / 10,
      avg_humidity: rows.some((r) => r.avg_humidity != null)
        ? Math.round(mean(rows.filter((r) => r.avg_humidity != null).map((r) => r.avg_humidity)))
        : null,
    },
    cooler,
    warmer,
  };
}

// How often startSleepJob runs the job. Named because the follow-up's freshness limit below is built on it.
const SLEEP_JOB_INTERVAL_MS = 30 * 60 * 1000;
// The latest a "Sleep report updated" follow-up may go out, counted from the window's end: the evidence
// horizon (WAKE_LOOKAHEAD_MS) plus ONE job tick. That last tick is the only pass that can see a departure
// confirmed in the final minutes before the horizon (the #351 gate in runNightlySleepJob), so its follow-up
// is still "within about 3 hours" (docs/notifications.md). Anything later is not news (fix round 2,
// 2026-09-30): see the gate where the follow-up is decided.
const FOLLOWUP_FRESH_MS = WAKE_LOOKAHEAD_MS + SLEEP_JOB_INTERVAL_MS;

// Compute + store the most recent completed night for every child, if not already stored. Called from
// the scheduler (and once at startup) so "last night" is ready without an on-request compute.
export function runNightlySleepJob() {
  try {
    const kids = db.prepare('SELECT id, name FROM children').all();
    let computed = 0;
    const fresh = []; // freshly-closed nights to notify about ({ name, summary, childId, nightDate })
    const followups = []; // ROADMAP §1.6: nights whose wake time just resolved null -> real, same shape
    // Nights to assemble a memories timelapse for. There is no list of empty nights any more: their frames are
    // discarded by their own sweep, once the verdict is final (#419, see the gate near the end of the loop).
    const toTimelapse = [];
    const now = Date.now();
    // ROADMAP §1.6: a report switched ON does not mean a notification can actually go out — it defaults ON
    // even on a fresh install with no push credential and every other provider off. Without this second
    // check, a night computed before push was ever configured would get stamped "notified" for nothing,
    // and the first real notification the owner ever saw once they DID configure push would be
    // mislabelled "updated". Whether a provider is configured is global; whether THIS child's report is on is
    // per child (#397), so `canNotify` below is decided inside the loop from both. The old global
    // `settings.sleep_report_alert_enabled` is no longer read: db.js carried its value into each existing child.
    const channelsConfigured = sleepAlertChannelsConfigured();
    for (const kid of kids) {
      if (!childTracksSleep(kid.id)) continue; // sleep tracking off for this child
      // ROADMAP §1.6, found by adversarial review: this per-child body used to have no isolation of its
      // own — a throw on any LATER child was caught only by the whole-function try/catch below, which
      // aborts EVERY remaining child for this tick and skips the batched sends/timelapse code after the
      // loop entirely. That silently dropped whatever an EARLIER child had already collected into
      // `fresh`/`followups` — and worse, an earlier child's `notified_at` may already be committed
      // (`recordFirstNotified` runs synchronously, per-child, above), so that child's real notification
      // would never actually go out this tick, yet the NEXT tick would see it as already-notified and
      // could only ever reach the follow-up branch — mislabeling its real first message as "updated".
      // Isolating each child's failure here means the rest of the batch, and whatever was already
      // collected, still goes out.
      try {
        // A child whose report is off is never stamped "notified" either (see channelsConfigured above): had it
        // been, switching the report back on would mislabel its next message as an "update".
        const canNotify = channelsConfigured && sleepReportPrefs(kid.id).enabled;
        const nightDate = lastCompletedNightDate(kid.id); // each child on their own window
        const existing = db
          .prepare(`SELECT status, window_end, computed_at, notified_at, notified_wake_at
                      FROM sleep_nights WHERE child_id = ? AND night_date = ?`)
          .get(kid.id, nightDate);
        // ⚠️ KEEP RECOMPUTING UNTIL THE EVIDENCE IS ACTUALLY FINAL (issue #351). This used to be a bare
        // `if (existing) continue` — a row was written once, on whichever 30-minute tick first saw the
        // night, and never touched again, even though the departure scan (computeNight's !inProgress
        // block) can still change its answer for up to WAKE_LOOKAHEAD_MS after window_end. A night could
        // get "finalized" with wake_at=null minutes after its window closed and never correct itself even
        // once the real morning wake became observable.
        //
        // ⚠️⚠️ THE GATE CHECKS THE EXISTING ROW'S OWN `computed_at`, NOT THE CURRENT `now` (found by
        // adversarial review). Checking `isEvidenceFinal(existing.window_end, now)` looks right but is
        // not: the job runs on a 30-minute timer, and the FIRST tick where `now` crosses the horizon is
        // ALSO the only tick that could ever see the full evidence window (computeNight bounds its own
        // lookahead by `min(now, horizon)`) — skipping that exact tick, as the naive check does, means
        // computeNight is NEVER called with enough evidence to see a departure whose confirming quiet
        // run only completes in the final ~30-minute tick interval before the horizon. Demonstrated: an
        // exit at window_end+2h55m needing 20 minutes of confirming quiet resolves at window_end+3h15m —
        // past the horizon — so the tick AT the horizon is the only one that could ever have captured
        // it, and the naive check skips precisely that tick, freezing `wake_at` at null FOREVER. Checking
        // the PREVIOUS write's own `computed_at` instead means: if that write happened before evidence
        // was final, one more recompute is still owed (this one, using the CURRENT `now`, capped at the
        // horizon like every other pass) — and only once a write has itself already happened at or after
        // the horizon does every future tick skip for good.
        if (existing && isEvidenceFinal(existing.window_end, new Date(existing.computed_at.replace(' ', 'T') + 'Z').getTime())) continue;
        // ⚠️ A NIGHT A PARENT HAS CORRECTED IS LEFT ALONE (the lock, see nightIsLocked; a child's night on
        // staging, 2026-09-30, "recalculated" hours after its wake was corrected). Checked HERE, before
        // computeNight, and not only inside computeAndStoreNight: that refusal would still cost a full
        // computeNight every 30-minute tick for as long as the night stays the last completed one (~21h).
        // Skipped quietly, WITHOUT touching `computed_at`. That is what makes un-locking work: if the
        // parent later removes their last correction, the gate above still reads the row's own, older
        // `computed_at`, so a row last written before the evidence horizon is owed one more pass and gets
        // it on the next tick, even hours after the horizon, for as long as it is still the last completed
        // night. Gating un-lock on the current time instead would be the #351 bug again.
        if (existing && nightIsLocked(kid.id, nightDate)) continue;
        // ⚠️ `allowDowngrade: false` (found by adversarial review). Before issue #351, a row was only ever
        // written ONCE, so this call could never see an `existing` scored row and the downgrade guard was
        // moot here. Now that a provisional row can be recomputed several times over its 3h window, a
        // camera being unassigned/deleted, or a child's window/settings changing mid-window, can make THIS
        // pass see less data than an earlier one — silently turning an already-good `ok`/`empty` result
        // into `no_data`, which (combined with the computed_at-based finality check above) would then
        // freeze there forever once evidence goes final. `allowDowngrade: false` refuses exactly that
        // downgrade and leaves the existing good row alone; it never blocks the FIRST write (there is no
        // `existing` scored row to protect yet) or an UPGRADE across passes (no_data -> empty/ok is not a
        // downgrade), so provisional refinement keeps working exactly as before.
        const summary = computeAndStoreNight(kid.id, nightDate, { allowDowngrade: false });
        computed++;
        // The FIRST notification fires once, at first creation, matching the original behavior exactly —
        // it must never become conditional on the new bookkeeping below succeeding (a write failure here
        // is harmless: computeAndStoreNight already wrote the row, so `!existing` is false next tick
        // regardless, and nothing depends on notified_at/notified_wake_at being set for the ORIGINAL
        // report to have gone out).
        //
        // #1363: a row can also be there because an admin pressed Recompute (or saved the open night through the API)
        // before this job's first pass; "a row exists" then silenced the night for good. The job ticks every
        // SLEEP_JOB_INTERVAL_MS, so a night nobody was told about, seen within one interval of its window closing, is on
        // its first pass. Later than that an untold night is one whose report was off or had nowhere to go at that
        // pass, and it stays unsent as documented. (A restart inside the interval is a second pass: a night told on the
        // first is stamped and not sent again.) `stored`: a refused pass describes a night worse than the saved one.
        const endMs = summary.window_end ? new Date(summary.window_end.replace(' ', 'T') + 'Z').getTime() : 0;
        const savedByHand = existing && canNotify && existing.notified_at == null && summary.stored
          && now - endMs <= SLEEP_JOB_INTERVAL_MS;
        if (!existing || savedByHand) {
          // Only notify if the window closed recently (guards against a mid-day restart re-notifying).
          if (endMs && now - endMs <= REPORT_FRESH_MS) {
            fresh.push({ name: kid.name, summary, childId: kid.id, nightDate });
            if (canNotify) {
              try { recordFirstNotified.run(toSqlUtc(new Date()), summary.wake_at, kid.id, nightDate); }
              catch (e) { logger.error(`[sleep] failed to record notify state for ${kid.name}: ${e.message}`); }
            }
          }
        } else if (
          // ROADMAP §1.6: a follow-up when a wake time that was UNKNOWN when first reported has now
          // resolved. Never on real->real drift (a later recompute is not always more accurate — see the
          // comment on computeAndStoreNight's `would_blank_notified_wake` refusal for the mechanism that
          // makes this unsafe) and never for a night whose original report was never actually sent
          // (`notified_at` stays null in that case — no baseline to correct).
          canNotify &&
          existing.notified_at != null &&
          existing.notified_wake_at == null &&
          // #1363: ...or a night first reported as "no sleep data" (or "no one in the bed") that has now scored. It may
          // have no wake time, and the parent was otherwise left with "no sleep data" for a night the card shows in
          // full. Once per change: the row reads `ok` from here on. A wake time found later still sends its own update.
          (summary.wake_at != null || (summary.status === 'ok' && existing.status !== 'ok')) &&
          // ⚠️ ...and only while it is still news: no later than one job tick past the evidence horizon
          // (FOLLOWUP_FRESH_MS). Fix round 2, 2026-09-30, Opus #3, verified. The follow-up had no time limit
          // of its own; it relied on the job never recomputing a night past the horizon. Un-locking breaks
          // that on purpose (plan review R7): a correction removed at 13:00 lets the owed pass run at 13:30,
          // and it pushed "Sleep report updated" six and a half hours after the window closed. A container
          // that was down across the morning did the same on its first tick back. Judged on the CURRENT time
          // on purpose, unlike the #351 gate above: this decides only whether to SEND, never whether to
          // recompute or store, so the owed pass still stores the night exactly as before. Skipped WITHOUT
          // recording notified_wake_at, like the correction gate below: nothing was sent.
          now - new Date(existing.window_end.replace(' ', 'T') + 'Z').getTime() <= FOLLOWUP_FRESH_MS &&
          // ⚠️ Not after a parent has CORRECTED the night in any way (plan review R2 for "no one was in
          // the bed", widened 2026-09-30 to every correction). The follow-up exists to tell a parent the
          // detector's wake time; a parent who has typed the wake themselves, or said nobody was there,
          // must not be pushed the detector's "up 07:20" over their own answer. Most corrected nights
          // never reach here at all (the lock above skips a corrected SCORED row before computing); this
          // gate is what covers a corrected night whose stored row was still `no_data`, which the lock
          // deliberately leaves running until it scores.
          // Skipped WITHOUT recording notified_wake_at: nothing was sent, so recording it would claim
          // otherwise and arm computeAndStoreNight's `would_blank_notified_wake` guard on a value nobody
          // was told. The follow-up therefore still goes out if the correction is taken back inside the
          // window, which is right, because the detector's night is being shown again.
          // The FIRST report is not recalled; it has already been sent (docs/notifications.md).
          !parentCorrectedNight.get(kid.id, nightDate)
        ) {
          // Push into `followups` is CONDITIONAL on the write succeeding — the opposite of the
          // first-notify path above, which pushes into `fresh` unconditionally. (Both sends actually
          // happen after the whole loop either way — `notifySleepReports`/`notifySleepReportUpdates`
          // below — so this is a conditionality difference, not a literal ordering one.)
          // `notified_wake_at` becoming non-null is the ONLY thing that stops this branch re-firing every
          // subsequent tick, so if the write fails, the follow-up must NOT be queued this tick either —
          // it will be retried, safely, on the next tick the condition is still true. Doing this the
          // other way (as the first-notify path does, deliberately) would let a single transient DB
          // failure send the follow-up while leaving the one-shot guard unset, re-firing it every 30 min.
          try {
            recordFollowupNotified.run(summary.wake_at, kid.id, nightDate);
            followups.push({ name: kid.name, summary, childId: kid.id, nightDate });
          } catch (e) {
            logger.error(`[sleep] failed to record follow-up state for ${kid.name}: ${e.message}`);
          }
        }
        // ⚠️ The timelapse starts on the first pass that stores the night `ok`, not merely the first pass ever
        // (found by adversarial review of #351). assembleTimelapse deletes the raw frame directory on success
        // (or on a hard "too few frames" skip of its own), irreversibly, so firing on a `no_data` first pass,
        // before the provisional refresh (issue #351) has had a chance to see the night's real classification,
        // could destroy a real night's frames on the strength of a look that was always going to be superseded
        // 30 minutes later.
        //
        // ★ #419: an `empty` night is no longer acted on here at all. This gate used to send a night's FIRST
        // scored pass that said `empty` straight to discardTimelapseFrames, and a LATER pass can still turn it
        // `ok` (activity rows the first pass had not read yet), which left that night nothing to make its
        // timelapse from. Its frames are now discarded by timelapse.js discardFinalEmptyNightFrames (run every
        // tick, below) once the stored verdict is final, so the `empty -> ok` pass finds them still on disk
        // and starts the assembly HERE, like any first `ok`. The #450 retry would also pick that night up,
        // but not while it is busy encoding another night; starting it here does not depend on that, and the
        // in-flight guard in assembleTimelapse makes the two harmless together.
        // The issue's own suggestion (delete a stale video on `empty -> ok`) is not needed: an `empty` night
        // never had a video made. `ok` (video made, frames gone) -> `empty`, and `empty -> ok -> empty`, leave
        // that video on disk; it is hidden from the child's list while the stored row says `empty` and shown
        // again if a Recompute makes it `ok` (listChildTimelapses, #850: deleting it was found unsafe there).
        if (summary.status === 'ok' && (!existing || !SCORED.has(existing.status) || existing.status === 'empty')) {
          toTimelapse.push({ childId: kid.id, nightDate });
        }
      } catch (e) {
        logger.error(`[sleep] failed to process ${kid.name}: ${e.message}`);
      }
    }
    if (computed > 0) logger.info(`[sleep] Computed ${computed} sleep summary(ies).`);
    // #355, Opus/Codex plan review 2026-11-16: after storing nights, backfill
    // correction snapshots while their minute samples still exist.
    // #355 review (Opus M4, Codex M2): deferred with setImmediate so it never
    // runs inside this pass, which boot calls directly for its first tick. It
    // may compute up to a month of corrected nights; each failure is isolated
    // and remembered inside refreshCorrectionSnapshots. The import stays
    // dynamic: sleepReviews.js already imports this module, so a static import
    // here would be a module cycle (the same reason CORRECTED_REVIEW_SQL,
    // above, reads sleep_reviews itself).
    setImmediate(() => {
      import('./sleepReviews.js')
        .then((m) => m.refreshCorrectionSnapshots())
        .catch((e) => logger.error(`[sleep] correction snapshot refresh failed: ${e.message}`));
    });
    // Which of these actually go out, and under what name, is decided per child inside the two functions (#397, #398).
    if (fresh.length > 0) notifySleepReports(fresh);
    if (followups.length > 0) notifySleepReportUpdates(followups);
    // Assemble each freshly-closed night's memories timelapse from the frames the sampler collected
    // overnight. Fire-and-forget (one FFmpeg pass each) and dynamically imported to avoid a static
    // import cycle (timelapse.js imports the window helpers from this module). This FIRST attempt runs once per
    // night: the gate above lists a night only on the pass that first stores it `ok` (from nothing, an unscored
    // row, or an `empty` one, #419). A night whose assembly then failed, was interrupted, or never started is
    // picked up by the retry just below (#450).
    if (toTimelapse.length) {
      import('./timelapse.js')
        .then((m) => {
          for (const t of toTimelapse) m.assembleTimelapse(t.childId, t.nightDate).catch(() => {});
        })
        .catch((e) => logger.error(`[timelapse] assembly trigger import failed: ${e.message}`));
    }
    // #450: EVERY tick, whether or not this one scored anything, look for a night that has frames but no video (one query
    // and a directory listing when there is none). Registered after the first-attempt block on purpose: both wait on the
    // same module import, so the first attempt's assemblies are already marked in flight when this pass looks, and it
    // skips them. Fire-and-forget, like the first attempt: it can run for as long as an encode and must not hold the job.
    import('./timelapse.js')
      .then((m) => m.retryStrandedTimelapses())
      .catch((e) => logger.error(`[timelapse] retry pass failed: ${e.message}`));
    // #419: EVERY tick, discard the frames of a night whose STORED verdict is a final `empty` (see
    // discardFinalEmptyNightFrames for the exact rule and its disk cost). Keyed on the stored row and the clock,
    // not on this tick's passes, so a night the loop above skipped (locked, already final, or a child whose
    // tracking was switched off) is still cleaned up. After the loop, so a night this tick turned `ok` is already
    // stored `ok` and is left alone. Its own call, not part of the retry: see there for why.
    import('./timelapse.js')
      .then((m) => m.discardFinalEmptyNightFrames())
      .catch((e) => logger.error(`[timelapse] empty-night sweep failed: ${e.message}`));
    // #851: EVERY tick, delete the frame folders of nights more than 32 days old, whatever their stored status or none
    // (see discardExpiredFrames for the rule, the margin's derivation and the per-pass cap). Registered LAST on purpose:
    // all of these wait on the same module import and run in the order registered, so an assembly the retry has just
    // started is already marked in flight when this pass looks, and is skipped. Its own call, not part of the retry,
    // for the same reason as the empty-night sweep: a nearly full disk must not stop a delete.
    import('./timelapse.js')
      .then((m) => m.discardExpiredFrames())
      .catch((e) => logger.error(`[timelapse] old-frames sweep failed: ${e.message}`));
  } catch (err) {
    logger.error('[sleep] Nightly job failed:', err.message);
  }
}

let jobTimer = null;
export function startSleepJob() {
  if (jobTimer) return;
  runNightlySleepJob(); // backfill the last completed night on boot
  jobTimer = setInterval(runNightlySleepJob, SLEEP_JOB_INTERVAL_MS); // and catch the window closing within 30 min
  logger.info('[sleep] Nightly sleep computation scheduled (every 30 min; last completed night).');
}

// Stop the nightly job. Idempotent, and safe when it was never started.
//
// ⚠️ THIS EXISTS BECAUSE A START WITH NO STOP IS HOW ISSUE #278 HAPPENED (see #286). The activity
// tracker had exactly this shape: an interval nothing could clear, so `node --test` could never exit,
// which was papered over with `--test-force-exit` — and that flag went on to cancel a third of the
// suite on a contended runner while reporting `fail 0`. The only reason this module never did the same
// is that the one test calling `startSleepJob()` for real wraps it in `mock.timers.enable`, so the
// interval is never actually created. That is a coincidence of how a test is written, not a property
// of this code.
//
// shutdown() in index.js calls this alongside the detectors and the activity tracker.
export function stopSleepJob() {
  clearInterval(jobTimer);
  // Nulled, not merely cleared: `startSleepJob` guards on `if (jobTimer) return`, so a stale handle
  // here would make every later restart a silent no-op.
  jobTimer = null;
}
