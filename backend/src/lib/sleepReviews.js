import db from '../db.js';
import {
  computeNight, computeNightForDisplay, lastCompletedNightDate, childTracksSleep, zonedToUtc, toSqlUtc, storeNightBeforeCorrection,
  displayContextFor, parseSummaryFacts,
} from './sleepAnalysis.js';
import {
  getBedTransitions, getActivitySamples, getPriorTransitionType, setTransitionVerdict, setTransitionReason,
  VERDICTS, WRONG_REASONS,
} from './bedTransitions.js';
import { findQuickReversals, findAllLingeringBedMotion, LINGERING_WINDOW_MS } from './bedTransitionRules.js';
import { correctedSpanFigures } from './correctedSpan.js';
import { logger } from './logger.js';
import { errorText } from './errorCatalogue.js';

// What actually happened last night, as told by the person who was there.
//
// Why this exists: every sleep change so far has been judged against the owner's recollection the next
// morning — "around 6am". That was fine while the errors were hours; it stopped being fine when they
// reached ~10 minutes, because the error became smaller than the measurement. Worse, the same handful
// of nights was used to design a change AND to validate it, so nothing was ever held out. This turns a
// morning's recollection into dated, precise, replayable data, captured while it is still fresh.
//
// It is not analysis and it is not a setting: nothing here feeds back into computeNight. It records
// what was true, so a future change can be scored rather than argued about.
//
// ⚠️ One deliberate exception since 2026-09-30: a night a parent has CORRECTED is locked, and the
// nightly job and the admin Recompute stop re-storing it (see nightIsLocked in sleepAnalysis.js). The
// review still never changes how a night is DETECTED; it only stops a finished night being re-scored
// underneath the parent's answer.

export { VERDICTS, WRONG_REASONS };

const getReviewStmt = db.prepare('SELECT * FROM sleep_reviews WHERE child_id = ? AND night_date = ?');
const storedSpanNight = db.prepare('SELECT status, onset_at, wake_at, in_bed_at, wake_at_sensor, sensor_rejects, window_end, computed_at FROM sleep_nights WHERE child_id = ? AND night_date = ?');
const writeSpanFigures = db.prepare('UPDATE sleep_reviews SET span_figures = ? WHERE child_id = ? AND night_date = ?');
// #355 review (Opus M4, Codex M2): the nightly step runs every 30 minutes, and a correction it cannot
// rebuild (samples gone, a night no longer scored) would otherwise pay a full computeNight on every tick
// for 30 days. One attempt per correction per detector revision per process: the key carries the review's
// reviewed_at (a new save is a new correction) and the stored night's computed_at (a re-stored night is a
// new basis, so it earns one more try; this goes beyond "child|night|reviewed_at" on purpose). In memory
// only: a restart retries once, which is the cost of not adding a column for it.
const failedSnapshotAttempts = new Set();
// A failure is logged once per key per process, so a bad night cannot fill the log at every tick.
const loggedSnapshotFailures = new Set();
const attemptKey = (childId, nightDate, reviewedAt, computedAt) =>
  `${childId}|${nightDate}|${reviewedAt || ''}|${computedAt || ''}`;

function logSnapshotFailure(key, error) {
  if (loggedSnapshotFailures.has(key)) return;
  loggedSnapshotFailures.add(key);
  logger.error(`[sleep] correction snapshot ${key} failed: ${error.message}`);
}

// Tests only: both sets live for the process, and one test file reuses a child and night across tests.
export function _resetCorrectionSnapshotAttemptsForTests() {
  failedSnapshotAttempts.clear();
  loggedSnapshotFailures.clear();
}

function parsedSnapshot(value) {
  if (!value) return null;
  try { const parsed = JSON.parse(value); return parsed?.v === 1 ? parsed : null; }
  catch { return null; }
}

function validSnapshot(review, stored) {
  if (!stored?.computed_at) return null;
  const snapshot = parsedSnapshot(review.span_figures);
  // #355, Opus/Codex plan review 2026-11-16: the two corrected times and
  // the stored detector revision must all match. A fresh display compute is
  // never the authority for these five card and detail figures.
  // #355 review (Codex High; a staging night read 08:04 on the card and 08:02
  // on the detail page): an endpoint the parent did not correct is compared
  // with the STORED row's time, never a fresh compute's, so a fresh compute
  // that drifts can neither invalidate the snapshot nor split the two pages.
  // Callers pass the stored sleep_nights row as `stored`.
  // Fix round 2 (Opus M2): times are compared to the MINUTE. The figures are measured on whole minutes
  // (correctedSpan.js floors both ends), and the review page re-sends a time as HH:MM on every later save
  // (NightReview.jsx), so a wake picked from a frame (with seconds) came back seconds-less on a note-only
  // save and threw away a snapshot that, after 30 days, could never be measured again.
  const onset = review.true_onset_at || stored?.onset_at;
  const wake = review.true_wake_at || stored?.wake_at;
  return snapshot && sameMinute(snapshot.onset_at, onset) && sameMinute(snapshot.wake_at, wake)
    && snapshot.night_computed_at === stored?.computed_at ? snapshot : null;
}

// Two stored UTC times ('YYYY-MM-DD HH:MM:SS') in the same minute. Missing on either side is not a match.
function sameMinute(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a.slice(0, 16) === b.slice(0, 16);
}

export function storedCorrectedNightWithSnapshot(childId, nightDate) {
  const review = getReviewStmt.get(childId, nightDate);
  const stored = db.prepare('SELECT * FROM sleep_nights WHERE child_id = ? AND night_date = ?').get(childId, nightDate);
  if (!review || !stored || stored.status !== 'ok' || !validSnapshot(review, stored)) return null;
  return applyCorrection(childId, stored);
}

// The span_figures value a save of `review` (the merged row about to be written) should store.
// #355 review (Opus H1), the rules in order:
//   - the review stops correcting a sleep time, or its times equal the stored detector night's: null, so
//     un-correcting restores the detector's night exactly. The ONLY case that throws a snapshot away;
//   - the stored snapshot is still valid for these times and this stored row: KEEP it, with no compute. A
//     note, a dismissal or an event answer saved after the samples have expired (30 days) would otherwise
//     compute a night with no basis and wipe the one measurement that can never be made again;
//   - otherwise measure it from a fresh compute. When that compute fails, or the night is not a finished
//     scored `ok` night with a basis, the answer is null: nothing measured fits these times, and any stored
//     snapshot was already found invalid for them. A compute that THROWS is caught and logged once, so it
//     cannot turn the parent's save into a 500 (the review is saved without a snapshot; the nightly step
//     tries again).
export function correctionSnapshot(childId, nightDate, review) {
  const stored = storedSpanNight.get(childId, nightDate);
  const existing = getReviewStmt.get(childId, nightDate);
  const old = stored && existing && validSnapshot({ ...review, span_figures: existing.span_figures }, stored);
  if (!stored || stored.status !== 'ok' || nightNotOverYet(stored)) return old ? existing.span_figures : null;
  const onset = review.true_onset_at || stored.onset_at;
  const wake = review.true_wake_at || stored.wake_at;
  if (!onset || !wake || (onset === stored.onset_at && wake === stored.wake_at)) return null;
  if (old) return existing.span_figures;
  try {
    const fresh = computeNightForDisplay(childId, nightDate, { includeTimeline: true, mode: 'auto' });
    if (fresh.status !== 'ok' || nightNotOverYet(fresh) || !fresh.span_basis) return null;
    const figures = correctedSpanFigures(fresh.span_basis, onset, wake);
    return figures ? JSON.stringify({ v: 1, onset_at: onset, wake_at: wake,
      night_computed_at: stored.computed_at, ...figures }) : null;
  } catch (error) {
    logSnapshotFailure(attemptKey(childId, nightDate, review.reviewed_at, stored.computed_at), error);
    return null;
  }
}

// The nightly backfill. Resolves to how many snapshots it wrote.
// Fix round 2 (Opus L4): one night per turn of the event loop (a setImmediate before each), so the first
// tick after an upgrade, which can owe a full computeNight for every corrected night of the last month,
// never holds the server for the whole backfill. Because a parent's save can land between two nights, each
// night's review and stored row are read AFTER its yield, never from the list read at the start: a
// snapshot measured from a review read before that save would overwrite the save's own. One run at a
// time per process: a call while one is still going gets that run's promise.
let refreshInFlight = null;
export function refreshCorrectionSnapshots(nowMs = Date.now()) {
  if (!refreshInFlight) refreshInFlight = refreshAll(nowMs).finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

async function refreshAll(nowMs) {
  // #355: activity samples live for 30 days. Scanning only that date range
  // backfills old answers and the unscored-then-locked night without
  // repeatedly computing every historical correction.
  const from = new Date(nowMs - 30 * 86400000).toISOString().slice(0, 10);
  const candidates = db.prepare(`SELECT r.child_id, r.night_date
    FROM sleep_reviews r JOIN sleep_nights n USING (child_id, night_date)
    WHERE r.night_date >= ? AND n.status = 'ok'
      AND (r.true_onset_at IS NOT NULL OR r.true_wake_at IS NOT NULL)`).all(from);
  let refreshed = 0;
  for (const { child_id: childId, night_date: nightDate } of candidates) {
    await new Promise((resolve) => setImmediate(resolve));
    // Reading the two rows can only fail with the database itself (closed, locked); such a night is
    // skipped and logged once, like any other failure, and the rest still run.
    try { if (refreshOne(childId, nightDate)) refreshed++; }
    catch (error) { logSnapshotFailure(`${childId}|${nightDate}`, error); }
  }
  return refreshed;
}

// One night of the backfill, read fresh. True when it wrote a snapshot.
function refreshOne(childId, nightDate) {
  const r = getReviewStmt.get(childId, nightDate);
  const stored = storedSpanNight.get(childId, nightDate);
  if (!r || !stored || stored.status !== 'ok' || (!r.true_onset_at && !r.true_wake_at)) return false;
  if (nightNotOverYet(stored) || validSnapshot(r, stored)) return false;
  if ((r.true_onset_at || stored.onset_at) === stored.onset_at
      && (r.true_wake_at || stored.wake_at) === stored.wake_at) return false;
  const key = attemptKey(childId, nightDate, r.reviewed_at, stored.computed_at);
  if (failedSnapshotAttempts.has(key)) return false;
  // #355 review (Opus M4): one night is isolated from the rest. correctionSnapshot already catches its
  // compute; this also catches anything else (the write itself, a malformed row), so one bad night can
  // neither stop the nights after it nor the nightly job that called this. Either way the night is
  // remembered, so it is not recomputed on every tick.
  try {
    const snapshot = correctionSnapshot(childId, nightDate, r);
    if (snapshot) { writeSpanFigures.run(snapshot, childId, nightDate); return true; }
    failedSnapshotAttempts.add(key);
  } catch (error) {
    failedSnapshotAttempts.add(key);
    logSnapshotFailure(key, error);
  }
  return false;
}

// Both in-bed columns are in the INSERT AND in the ON CONFLICT SET (plan review R5). Missing from the SET,
// a second save of the same night would silently keep the FIRST in-bed answer, which is exactly the
// two-edits case (change your mind about the put-down) this column exists for.
// The same trap for the answered-by pair (#552): missing from the SET, the FIRST person to answer a night
// would be named on it forever, whoever answered after them. previewNightReview decides the values (the
// stored pair is carried over unless this save is an answer), so the SET always writes what it is given.
const upsertReviewStmt = db.prepare(
  `INSERT INTO sleep_reviews
     (child_id, night_date, true_onset_at, true_wake_at, true_onset_transition_id,
      true_wake_transition_id, true_in_bed_at, true_in_bed_transition_id, computed_onset_at,
      computed_wake_at, note, dismissed, nobody_in_bed, span_figures, answered_by_user_id, answered_by_username, reviewed_at)
   VALUES (@child_id, @night_date, @true_onset_at, @true_wake_at, @true_onset_transition_id,
           @true_wake_transition_id, @true_in_bed_at, @true_in_bed_transition_id, @computed_onset_at,
           @computed_wake_at, @note, @dismissed, @nobody_in_bed, @span_figures, @answered_by_user_id, @answered_by_username,
           datetime('now'))
   ON CONFLICT(child_id, night_date) DO UPDATE SET
     true_onset_at            = excluded.true_onset_at,
     true_wake_at             = excluded.true_wake_at,
     true_onset_transition_id = excluded.true_onset_transition_id,
     true_wake_transition_id  = excluded.true_wake_transition_id,
     true_in_bed_at           = excluded.true_in_bed_at,
     true_in_bed_transition_id = excluded.true_in_bed_transition_id,
     computed_onset_at        = excluded.computed_onset_at,
     computed_wake_at         = excluded.computed_wake_at,
     note                     = excluded.note,
     dismissed                = excluded.dismissed,
     nobody_in_bed            = excluded.nobody_in_bed,
     span_figures             = excluded.span_figures,
     answered_by_user_id      = excluded.answered_by_user_id,
     answered_by_username     = excluded.answered_by_username,
     reviewed_at              = datetime('now')`
);

// Every ENABLED camera of the child: the SET of cameras whose bed-transition frames the review shows.
// Its ORDER no longer matches how the scoring camera is picked (since #655 a child can name a primary
// camera, lib/primaryCamera.js) and does not need to: the events come back ordered by time
// (getBedTransitions, ORDER BY created_at), so this order is invisible, and it is deliberately left as it was. The review shows the frames of all the
// child's enabled cameras, not only the primary's.
const camsForChild = db.prepare(
  'SELECT id, name FROM cameras WHERE child_id = ? AND disabled = 0 ORDER BY sort_order, id'
);
// The camera a night was SAVED from, when the review shows the saved settings (#361 PR 4b), but only while it still
// belongs to THIS child (enabled or not). This is an ownership boundary, not a display choice: a context names a
// camera by id, and that id may since have been given to another child (its events are then the other child's
// nights) or deleted. Listing it would show another child's photos, and since the same list validates the frame ids
// and verdicts a save may name, it would let this child's review label another child's events. A turned-off camera of
// this child is the case the saved settings exist for, so it is included.
const contextCamForChild = db.prepare('SELECT id, name FROM cameras WHERE id = ? AND child_id = ?');

const appTz = () => db.prepare("SELECT timezone FROM settings WHERE id = 'app'").get()?.timezone || 'UTC';

// The UTC span the review covers: local midday on the night's date to local midday the next day.
//
// ⚠️ This MUST follow settings.timezone, and an earlier version did not — it anchored on a literal
// `${nightDate}T04:00:00Z`, which is midday only in Melbourne. On a default install (settings.timezone
// is 'UTC') that window ended before dawn, so every MORNING transition — the wake, the exact events
// this screen exists to collect — was silently missing from the list. It looked like a working feature
// with a quiet night behind it.
//
// Midday-to-midday rather than the child's configured sleep window, deliberately: the review shows what
// HAPPENED, and an event landing outside the window is exactly the sort of thing worth being able to
// see. `zonedToUtc` carries the DST refinement pass, and `d + 1` is normalised by Date.UTC, so month
// and year ends need no special case.
//
// `tz` (#361 PR 4b): the zone of the settings the review shows the night with, the saved one when it uses the saved
// settings (transitionsFor). The night's date key was made in that zone, so its noon to noon is the night's; today's
// zone after a timezone change would shift the list by the difference and drop the edge events.
function nightBounds(nightDate, tz = appTz()) {
  const [y, mo, d] = nightDate.split('-').map(Number);
  return {
    startSql: toSqlUtc(zonedToUtc(y, mo - 1, d, 12, 0, tz)),
    endSql: toSqlUtc(zonedToUtc(y, mo - 1, d + 1, 12, 0, tz)),
  };
}

// A wall-clock 'HH:MM' the person read off their own clock -> the UTC timestamp everything else in this
// database is stored as.
//
// Done HERE and not in the browser, deliberately. The rest of the app renders times in the app's
// CONFIGURED timezone, so converting with the browser's zone instead would make a review typed on a
// travelling phone disagree with the card it was correcting — and it would duplicate timezone maths
// that already exists, tested, in sleepAnalysis. `zonedToUtc` carries the DST refinement pass;
// hand-rolling this is how the daylight-saving bug in `localDateStr` got there in the first place.
//
// The night spans midnight, so a bare time is ambiguous: an hour at or after noon belongs to the
// night's own date, an hour before noon to the morning after. That puts 19:33 on the night's date,
// 05:48 on the next morning, and a child put down at 00:30 on the next morning too. In the hour that
// happens twice on the night the clocks go back, zonedToUtc's refinement lands on the SECOND occurrence at
// or east of UTC and on the FIRST west of it (fix round 4, Opus #2, verified on a copy of the maths; pinned by
// tests for Melbourne and New York). So no doc may promise one answer for a typed time in that hour.
//
// ⚠️ `shownAt` FIRST: THE TIME THE PAGE SHOWED IS SAVED AS THE INSTANT IT SHOWED (fix round 3, 2026-10-02,
// Opus #1, reproduced by a test before the fix). The noon rule is a guess, and the detector's own times can
// break it: any window end is accepted and the departure search runs WAKE_LOOKAHEAD_MS (3 h) past it, so a
// window ending at 10:00 can report a wake at 12:05 the morning after. The page shows "12:05", "That's right"
// (or any edit-card save) sends it back, and the noon rule put it on the night's OWN date, seven hours before
// the asleep time, so the save was refused over the app's own number. A save already carries what the page
// showed (computed_onset_at / computed_wake_at, see saveNightReview), so when the typed HH:MM is exactly that
// timestamp read on the app's clock, that timestamp is the answer and nothing is guessed. The same echo also
// says which of the two 02:30s was meant on the night the clocks go back. A typed time that DIFFERS from the
// one shown still takes the noon rule (README known limit), and so does every in-bed time (nothing is echoed
// for it). So does a time from an EARLIER save that the edit card re-shows and the parent leaves alone, when
// it is not also the app's current time: only the app's own times are echoed, not the review's.
//
// ⚠️ THE ECHO IS THE CLIENT'S WORD, so it is only taken for a time the detector could actually have shown
// for this night: inside `span`, the night's own window opened ONSET_LOOKBEHIND_MS early and closed
// WAKE_LOOKAHEAD_MS late (sleepAnalysis.reportableSpanMs; the route passes it, built from the same settings the
// page showed the night with, #361 PR 4b). Anything outside that span
// is not an echo of this night, and the noon rule decides. Fix round 3 bounded it by CALENDAR DAY (the
// night's date or the next) and fix round 4 (2026-10-02, Opus #1 + Codex #1, both reproduced by a test)
// found that wrong in both directions: a window opening between 00:00 and 02:59 reports an asleep time on
// the PREVIOUS date, so "That's right" was refused over the app's own times; and a hand-made echo of 19:00 on
// the next date put a typed "19:00" on the FOLLOWING evening, which no typed time and no detector could reach.
//
// No `span` (any caller other than the route): the round-3 calendar bound, on the echo's LOCAL date, stays
// as the fallback. The route always has one: a child's window always derives, because computeNight falls
// back to the same default window (childSleepConfig) for a child with none set, so there is no "no child
// settings" case for it to meet. The two-argument form never reads an echo at all.
//
// Returns null for empty (nothing recorded) and undefined for malformed. The caller MUST tell those
// apart: storing a garbled time as "nothing" would lose ground truth while looking like a clean save.
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function localHmToUtcSql(nightDate, hhmm, shownAt = null, span = null) {
  if (hhmm == null || hhmm === '') return null;
  const m = HHMM.exec(String(hhmm));
  if (!m) return undefined;
  // Today's zone even when the review shows a night with its SAVED settings (#361 PR 4b): the page shows every
  // time in today's zone, so a typed time and the echo are read on the clock the person saw. Known limit (docs): after
  // a timezone change, the noon rule for a typed time is today's noon, not the saved zone's.
  const tz = appTz();
  const [y, mo, d] = nightDate.split('-').map(Number);
  const shown = localReading(shownAt, tz);
  // toSqlUtc floors to the minute, as a typed time is. A real echo is already a whole minute (computeNight
  // writes every time through toSqlUtc), so for one this IS the timestamp the page showed.
  if (shown && shown.hm === `${m[1]}:${m[2]}` && echoBelongsToNight(shown, span, nightDate)) return toSqlUtc(new Date(shown.ms));
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return toSqlUtc(zonedToUtc(y, mo - 1, d + (h < 12 ? 1 : 0), h, mi, tz));
}

// Could the detector have shown this echo for this night? See the bound above. The fallback compares the
// LOCAL calendar date (Opus M1, fix round 4): the UTC date of 09:00 on the night's date is the day before
// anywhere east of UTC.
function echoBelongsToNight(shown, span, nightDate) {
  if (span) return shown.ms >= span.fromMs && shown.ms < span.toMs;
  const [y, mo, d] = nightDate.split('-').map(Number);
  const nightDays = [nightDate, new Date(Date.UTC(y, mo - 1, d + 1)).toISOString().slice(0, 10)];
  return nightDays.includes(shown.date);
}

// A UTC 'YYYY-MM-DD HH:MM:SS' as it reads on a clock in `tz`: its local date and 'HH:MM'. The HH:MM is
// formatted exactly as the review page formats the times it shows (NightReview.jsx's toLocalHhmm: en-GB,
// h23, two-digit hour and minute), so "the time the page showed" is the same string on both sides. null for
// anything that is not a timestamp: the route validates the echo first, and this must never throw on one.
function localReading(sqlUtc, tz) {
  if (typeof sqlUtc !== 'string') return null;
  const ms = Date.parse(`${sqlUtc.replace(' ', 'T')}Z`);
  if (!Number.isFinite(ms)) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return { ms, date: `${parts.year}-${parts.month}-${parts.day}`, hm: `${parts.hour}:${parts.minute}` };
}

// The exact instant of a transition the person NAMED as the bedtime or the morning departure, if it
// really belongs to this child and this night.
//
// Pointing at a frame beats typing a time on both counts that matter: it is second-accurate where a
// person rounds from memory, and it records WHICH picture means "they got up", which is the labelled
// pair the detector work needs. The scoping is not optional — an unchecked id would let a review claim
// another child's event, in the one table everything else gets measured against.
//
// Returns the UTC timestamp, null when no frame was named, or undefined when the id is not a
// transition of this night (or not an id at all) — which the caller must reject rather than quietly
// store as "no answer".
//
// `wantType` (optional, added 2026-09-30 for the put-down): also undefined when the transition is not of
// that type. Only the in-bed frame passes it, because "they went into bed" can only be read off a
// got-into-bed event. The onset and wake ids are NOT type-checked, and that is kept on purpose: a page
// loaded before the split still sends a got-into-bed id as `true_onset_transition_id` from its old "Put
// down here" button, and it must keep saving exactly as it did.
//
// The id is read by parseTransitionId (below), the same parser the review route uses for the id it stores,
// so the two can no longer disagree about what was sent (#522).
//
// `shown` (optional, #361 PR 4b): the review route's ONE settings decision for the request (displayContextFor), so
// every check in a save reads the same list (see applyVerdicts for why it matters). Left out (undefined), the list
// makes its own decision, as for every other caller.
export function transitionInstant(childId, nightDate, id, wantType = null, shown = undefined) {
  const n = parseTransitionId(id);
  if (n === null) return null;
  if (Number.isNaN(n)) return undefined;
  const match = transitionsFor(childId, nightDate, shown).find((t) => t.id === n);
  if (!match || (wantType && match.type !== wantType)) return undefined;
  return match.created_at;
}

// A frame id as a review request sends it (true_onset/wake/in_bed_transition_id): null when no frame was
// named, the id as a positive integer, or NaN when the value is not an id at all.
//
// ⚠️ ONE PARSER, FOR BOTH PLACES THAT READ THE ID (#522). The route used to coerce the id with its own
// Number() while transitionInstant used another, and they agreed only by luck: on '' they disagreed
// (transitionInstant read "no frame", the route stored Number('') = 0), and with "no one was in the bed"
// that became a 500 after the verdicts had been written (#571 fix round 2, 2026-09-30, fixed '' alone).
//
// Absent is null, undefined or ''. '' stays absent because that is what shipped with #571 and is pinned
// by a test: an emptied field is "no frame", never an error.
//
// An id is a JSON number that is a positive SAFE integer, or a string of ASCII digits with no leading
// zero (a string is kept because an older page or a <select> could send one; the shipped page sends
// numbers). Everything else is NaN, including shapes Number() quietly turned into a real id: true (1), [5],
// "0x10", "1e1", " 5 ", "5.0", "007". Refused rather than read as "no frame", because quietly dropping a
// frame the client meant to send hides a client bug, and a 400 is a message that survives Cloudflare (a 5xx
// body does not). Beyond 2**53 - 1 the number is no longer the id that was typed (Number("9007199254740993")
// is ...992), so that is refused too rather than matched against the wrong row.
//
// NaN, never undefined, for malformed: in the route `undefined` already means "this key was not sent, keep
// what is stored", and a malformed id must not slip into that meaning.
export function parseTransitionId(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isSafeInteger(v) && v > 0 ? v : NaN;
  if (typeof v === 'string' && /^[1-9][0-9]*$/.test(v)) {
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : NaN;
  }
  return NaN;
}

// THE review's camera set and span, for every caller: the list the page shows, the frame ids and verdicts a save may
// name (transitionInstant, applyVerdicts), and the card's count (pendingReview). `shown` is displayContextFor's answer
// (#361 PR 4b): with the saved settings, the bounds are the saved zone's noon to noon and the saved camera joins the
// child's enabled cameras if it still belongs to this child (contextCamForChild says why only then). Computed here by
// default so every caller gets the same answer the review page got; getNightReview passes the one it already has, so
// one response cannot mix two answers (the decision can flip between two calls, at the window's end).
function transitionsFor(childId, nightDate, shown = displayContextFor(childId, nightDate)) {
  const ctx = shown?.context ?? null;
  const cams = camsForChild.all(childId);
  if (ctx?.camera_id != null && !cams.some((c) => c.id === ctx.camera_id)) {
    const own = contextCamForChild.get(ctx.camera_id, childId);
    if (own) cams.push(own);
  }
  const byId = new Map(cams.map((c) => [c.id, c.name]));
  const { startSql, endSql } = nightBounds(nightDate, ctx ? ctx.tz : appTz());
  const camIds = cams.map((c) => c.id);
  const rows = getBedTransitions(camIds, startSql, endSql);
  // A goodnight kiss (or similar) can read as `out_of_bed` seconds after a genuine `into_bed` — see
  // findQuickReversals's own comment in bedTransitionRules.js for the evidence this is real and common.
  // Flagged here, rather than left for the owner to spot in a list of up to 30 events, because that is
  // what actually gets it labelled: only 1 of 86 such pairs carried a verdict before this (measured
  // 2026-09-13), since nothing had ever drawn attention to the pattern specifically.
  const reversalByOobId = new Map(
    findQuickReversals(rows).map((r) => [r.out_of_bed.id, { into_bed_id: r.into_bed.id, gap_s: Math.round(r.gap_ms / 1000) }])
  );
  // The run's oldest exit supplies the evidence window, while its newest gets the flag.
  // Widen BOTH edges to retain pre-noon anchors and post-noon evidence/returns without
  // scanning the full tables on every review. A prior-type lookup suppresses any leading
  // run whose true anchor is still outside this bounded fetch (plan review, 2026-09-14).
  // ⚠️ KNOWN, ACCEPTED LIMITATION (found in adversarial pre-merge review, a Claude subagent,
  // 2026-09-14, verified with a standalone reproduction): a same-direction run whose OLDEST
  // member sits more than an hour before this boundary while its NEWEST member falls after
  // it can go unreported on BOTH adjacent nights — the earlier night can correctly evaluate
  // it but the reported (newest) id isn't part of that night's own `rows`, and the later
  // night correctly refuses to evaluate it (its own boundary check can't see far enough back
  // to confirm the true anchor, exactly the fabrication guard doing its job). This never
  // fabricates or leaks a flag onto the wrong night — it only means a flag the whole-table
  // `getLingeringBedMotion()` would find can be silently absent from both morning reviews.
  // Same-direction runs are 62% of stored transitions and can plausibly span many hours (see
  // ROADMAP §1.2 item 3), so this is a real if narrow gap, not a contrived one. Not fixed
  // here: correctly attaching the flag to whichever night's page a human would expect it on
  // needs cross-night awareness this function doesn't have, and is out of scope for a
  // diagnostic whose whole posture is "fail toward not flagging" rather than "never miss one".
  const wideStart = toSqlUtc(new Date(Date.parse(`${startSql.replace(' ', 'T')}Z`) - LINGERING_WINDOW_MS));
  const wideEnd = toSqlUtc(new Date(Date.parse(`${endSql.replace(' ', 'T')}Z`) + LINGERING_WINDOW_MS));
  const wideRows = getBedTransitions(camIds, wideStart, wideEnd);
  const wideSamples = getActivitySamples(camIds, wideStart, wideEnd);
  const samplesByCamera = new Map();
  for (const s of wideSamples) {
    if (!samplesByCamera.has(s.camera_id)) samplesByCamera.set(s.camera_id, []);
    samplesByCamera.get(s.camera_id).push(s);
  }
  const boundaryTypeByCamera = new Map(camIds.map((id) => [id, getPriorTransitionType(id, wideStart)]));
  const lingeringByOobId = new Map(
    findAllLingeringBedMotion(wideRows, samplesByCamera, { boundaryTypeByCamera }).map((r) => [r.out_of_bed.id, r])
  );
  return rows.map((t) => ({
    ...t,
    camera_name: byId.get(t.camera_id) || null,
    quick_reversal_of: reversalByOobId.get(t.id)?.into_bed_id ?? null,
    quick_reversal_gap_s: reversalByOobId.get(t.id)?.gap_s ?? null,
    lingering_motion_minutes: lingeringByOobId.get(t.id)?.active_minutes ?? null,
    // Measured from the evaluated (oldest) exit, which can precede this reported transition.
    lingering_motion_gap_s: lingeringByOobId.has(t.id) ? Math.round(lingeringByOobId.get(t.id).gap_ms / 1000) : null,
  }));
}

// A review row as it may leave the server: everything except `answered_by_user_id` (#552 release review,
// 2026-10-11). That column is ANOTHER person's internal account id. It stays stored (the row is traced to an
// account, and a dismissal carries it over: previewNightReview), but no screen reads it, since the page names
// people by `answered_by_username`, and every signed-in user, caregivers included, can open and save any
// night's review. So it is removed from every review response, for every caller: an admin's screen has no
// use for it either, and one shape for every role is one less role check to get wrong. The username IS sent to
// everyone, by design (owner decision 2026-10-10; docs/camera-controls.md). Removed, not nulled: a null would
// read as "answered by nobody we know". Both review routes (GET, and PUT's response) go through here.
// ⚠️ A new column naming a person must be added here too: the test "#552 no account id" reads the schema
// (PRAGMA) and fails on any `*user_id` column it has not been told about.
export function reviewForBrowser(row) {
  if (!row) return null;
  const out = { ...row };
  delete out.answered_by_user_id;
  return out;
}

// Everything the review screen needs for one night: what the app currently says, what a person has
// already said, and every recorded transition with whether it has a frame and a verdict.
//
// "What the app currently says" uses the SAME settings as the sleep detail page (#361 PR 4b): a finished night whose
// saved camera, timezone or window differ from today's is worked out with the saved ones, so the times a person
// confirms here are the ones the detail page and the child's card show. One decision (displayContextFor) for the
// whole answer, the numbers and the list alike. Equivalent to the detail page's computeNightForDisplay in mode
// 'auto' for every key read here; called with the decision rather than through that helper so the numbers and the
// list cannot come from two different answers.
//
// `settings` (additive; plan R1 and R2): `key` is the saved `scoring_context` string when the saved settings are
// used, else '' (today's). The page sends it back with a save, which is refused if it no longer matches (the
// route's `settings_changed`). `tz` is the zone the list and the night's date were worked out in (the saved one, or
// today's), which the page groups "Before bedtime" in. The times on the page stay in today's zone, like the detail
// page's.
export function getNightReview(childId, nightDate) {
  const shown = displayContextFor(childId, nightDate);
  const computed = computeNight(childId, nightDate, { context: shown?.context ?? null });
  return {
    child_id: childId,
    night_date: nightDate,
    settings: { key: shown?.key ?? '', tz: shown ? shown.context.tz : appTz() },
    computed: {
      status: computed.status,
      onset_at: computed.onset_at ?? null,
      // The put-down ("in bed") beside onset_at ("asleep"). The review screen needs it as one of the
      // anchors that decide whether a night has a bedtime at all before it groups daytime events —
      // without it here the screen never receives the value, however correctly computeNight returns
      // it (caught by both plan reviewers, 2026-09-25).
      in_bed_at: computed.in_bed_at ?? null,
      wake_at: computed.wake_at ?? null,
      asleep_minutes: computed.asleep_minutes ?? null,
      wake_count: computed.wake_count ?? null,
    },
    // SELECT *, so a column added to sleep_reviews (true_in_bed_at / true_in_bed_transition_id, 2026-09-30)
    // reaches the screen without a change here, and none is ever dropped from what an open page reads.
    // The one exception is the answerer's account id, which never leaves the server (reviewForBrowser).
    review: reviewForBrowser(getReviewStmt.get(childId, nightDate)),
    transitions: transitionsFor(childId, nightDate, shown),
  };
}

// Save a review.
//
// ⚠️ `computedOnsetAt`/`computedWakeAt` are WHAT THE PERSON WAS LOOKING AT, passed back by the client
// from the GET that filled the form. They are NOT recomputed here, and that is the whole point: a
// completed night's computed wake genuinely moves while the page is open (measured 2026-08-29: 05:51 at
// 08:16 and 08:31 at 09:50, same night, same data, as daytime activity accumulates inside the analysis
// lookahead). An earlier version called computeNight again at save time and stored THAT, so a person
// confirming "yes, 19:40 was right" could have the row record the app as having said nothing at all —
// a confirmation silently becoming a disagreement, in the one table meant to settle such questions.
//
// This does mean trusting the client for those two fields. That is the correct trade here: the value
// being recorded is what the browser displayed, and the browser is the only thing that knows it. They
// are format-validated by the route, and nothing downstream treats them as authoritative about the
// night — only as a record of what was on screen when the judgement was made. One use beyond the record
// (fix round 3, 2026-10-02): the route reads them to tell WHICH DAY a typed time saved exactly as shown is
// on (localHmToUtcSql), and only for an instant inside the span the detector can report for the night (fix
// round 4: its window, opened and closed by the detector's own lookbehind and lookahead). So the client's word
// can name a time this night's detector could have shown, and nothing else.
//
// Only keys actually supplied are written; anything left `undefined` keeps its stored value. Without
// that, a stale card on a second device sending `{dismissed:true}` would blank the times and note a
// parent had carefully entered on the first — the two-phones case this app is built for.
//
// `nobodyInBed` — "no one was in the bed" — and the four true_* fields are MUTUALLY EXCLUSIVE, and this
// is where that is enforced for every caller, not only the route (plan review R1, both reviewers):
//   - A true flag NULLS all four true_* columns. A row saying both "nobody slept here" and "they slept
//     19:40-06:10" would be a contradiction applyCorrection can only resolve by silently ignoring half
//     of it.
//   - A true flag together with a real time is refused with a throw. The route refuses it first with a
//     400, so reaching this throw means a caller skipped validation — a bug, not a user mistake.
//   - A real time with the flag OMITTED clears the flag: the newest answer wins. Without this, an older
//     open page (or a second phone) that has never heard of the flag could save times over a flagged
//     night and have them stored-but-invisible, because the flag would still win at display time.
//   - `null` counts as "not answering", for the flag and the times alike — the current client sends
//     explicit nulls for fields it isn't answering (NightReview.jsx's save), so null must not clear a
//     stored answer any more than `undefined` does.
//   - Explicitly saving the flag (either way) also resets `dismissed` to 0, unless this same save says
//     otherwise: the parent has now answered, and reviewCardState reads a dismissal before anything
//     else, so a dismissed-then-flagged night would never show its receipt.
//
// The in-bed pair (`trueInBedAt`, `trueInBedTransitionId`, added 2026-09-30) are "true_* fields" for all
// of the above: they join the mutual exclusion with the flag, are nulled by it, and a real in-bed time
// with the flag omitted clears it, exactly like the other four.
//
// ⚠️ SAVING A CORRECTION LOCKS THE NIGHT (see nightIsLocked in sleepAnalysis.js), so just before a save
// that leaves the review correcting the night, the night is re-stored once from a fresh compute
// (storeNightBeforeCorrection, which explains exactly when it does and does not). By default that step runs
// HERE, so a caller that does nothing special still gets it, the same way every caller gets the mutual
// exclusion.
//
// But the one production caller, the review route, runs that step ITSELF and passes `storeFirst: false`
// (fix round 2, 2026-09-30, Opus #6; this paragraph corrected in fix round 3, Opus #4, which found the one
// above still claiming the route relied on it). The route has to: it must run the compute before
// applyVerdicts writes, so a compute that throws is a 500 with nothing written, and it then saves through
// here without a second compute. So the default path is what tests and any future caller get, not what a
// parent's save takes.
//
// `actor` and `answered` (#552) decide who the review says ANSWERED it; see previewNightReview. The route
// passes both. The defaults (no actor, not an answer) keep whatever name is stored, so a caller that says
// nothing about who is saving can never put a name on, or take one off, an answer.
export function saveNightReview(childId, nightDate, patch = {}, { storeFirst = true, actor = null, answered = false, spanFigures = undefined } = {}) {
  const next = previewNightReview(childId, nightDate, patch, { actor, answered });
  if (inBedAfterOnset(next)) {
    // The route refuses this first with a 400 (above applyVerdicts). Reaching this throw means a caller
    // skipped that validation: a bug, not a user mistake — same posture as the flag-plus-times throw.
    throw new Error('true_in_bed_at cannot be after true_onset_at — in bed comes before asleep');
  }
  if (storeFirst && reviewCorrectsNight(next)) storeNightBeforeCorrection(childId, nightDate);
  // #355: the route computes before writing verdicts and passes its snapshot;
  // direct callers use the same rule after their own store-first step.
  next.span_figures = spanFigures === undefined ? correctionSnapshot(childId, nightDate, next) : spanFigures;
  upsertReviewStmt.run(next);
  return getReviewStmt.get(childId, nightDate);
}

// The review row a save WOULD write, without writing it: the stored answer with this patch applied under
// every rule above. Exported so the route can validate the MERGED result before anything is written (plan
// review R2: "in bed must not be after asleep" has to hold between an in-bed time saved today and an
// asleep time saved yesterday, not only when both arrive in one request). Throws on flag plus times.
//
// An empty string is stored as NULL, in every field (fix round, 2026-09-30). '' is "nothing" to the JS
// overlay (falsy) but "a value" to SQL (`IS NOT NULL`), and those two spellings decide the lock between
// them (see reviewCorrectsNight); normalising here means no save can create a row they read differently.
// The SQL side is also written to read '' as nothing, for rows written some other way.
//
// WHO ANSWERED (#552, review finding A5, owner decision 2026-10-10). `answered` true: this save carries an
// answer (the route decides: a time, the flag, a note, or an event answer), and the review is now
// "Answered by" `actor`. Otherwise the stored pair is carried over unchanged. A dismissal goes through this
// same upsert, as does an empty save, and neither is an answer: without the carry-over, one person tapping
// "dismiss" on a second phone would put their name on a night someone else answered. Username, never first
// name (see lib/actor.js).
export function previewNightReview(childId, nightDate, patch = {}, { actor = null, answered = false } = {}) {
  const existing = getReviewStmt.get(childId, nightDate) || {};
  const by = answered
    ? { user_id: actor?.user_id ?? null, username: actor?.username ?? null }
    : { user_id: existing.answered_by_user_id ?? null, username: existing.answered_by_username ?? null };
  const blankToNull = (v) => (v === '' ? null : v);
  const pick = (key, val) => blankToNull(val === undefined ? (existing[key] ?? null) : (val ?? null));
  const flagGiven = patch.nobodyInBed != null;
  const timesGiven = [patch.trueOnsetAt, patch.trueWakeAt, patch.trueOnsetTransitionId, patch.trueWakeTransitionId,
    patch.trueInBedAt, patch.trueInBedTransitionId].map(blankToNull)
    .some((v) => v != null);
  if (flagGiven && patch.nobodyInBed && timesGiven) {
    throw new Error('nobody_in_bed cannot be saved together with a true time or event — pick one');
  }
  // A carried-over flag is re-read through `saidNobody`, so every save writes the canonical 0 or 1 even
  // over a row written some other way (a hand-written -1 would otherwise be carried forward as "set" here
  // while the lock and the overlay read it as unset).
  const nobody = flagGiven ? (patch.nobodyInBed ? 1 : 0) : timesGiven ? 0 : (saidNobody(existing) ? 1 : 0);
  // Applied on EVERY save while the flag stands, not only the one that sets it, so no path through this
  // function can leave a flagged row carrying a time.
  const keepTime = (key, val) => (nobody ? null : pick(key, val));
  return {
    child_id: childId,
    night_date: nightDate,
    true_onset_at: keepTime('true_onset_at', patch.trueOnsetAt),
    true_wake_at: keepTime('true_wake_at', patch.trueWakeAt),
    true_onset_transition_id: keepTime('true_onset_transition_id', patch.trueOnsetTransitionId),
    true_wake_transition_id: keepTime('true_wake_transition_id', patch.trueWakeTransitionId),
    true_in_bed_at: keepTime('true_in_bed_at', patch.trueInBedAt),
    true_in_bed_transition_id: keepTime('true_in_bed_transition_id', patch.trueInBedTransitionId),
    computed_onset_at: pick('computed_onset_at', patch.computedOnsetAt),
    computed_wake_at: pick('computed_wake_at', patch.computedWakeAt),
    note: pick('note', patch.note),
    dismissed: patch.dismissed !== undefined ? (patch.dismissed ? 1 : 0) : flagGiven ? 0 : (existing.dismissed ?? 0),
    nobody_in_bed: nobody,
    answered_by_user_id: by.user_id,
    answered_by_username: by.username,
  };
}

// Does this review row CORRECT the night — change what it shows? The JS spelling of the rule whose SQL
// spelling (CORRECTED_REVIEW_SQL in sleepAnalysis.js) decides the lock; see there for why a dismissal, a
// note or a verdict-only save must not count. A PRAGMA-driven test holds the two to the same answer for
// every sleep_reviews column, including values that are falsy but not NULL.
//
// The two spellings read the same values the same way (fix round, 2026-09-30, both reviewers):
//   - "no one was in the bed" is set only by exactly 1 (`saidNobody`), in JS and SQL alike. A truthy test
//     here against `= 1` there disagreed on any other non-zero value (a -1 written by hand read as a
//     correction to the overlay and as none to the lock).
//   - a time counts only when it is a non-empty string: '' is falsy here and `COALESCE(x, '') <> ''`
//     there. `IS NOT NULL` read '' as a correction.
export function saidNobody(r) {
  return r?.nobody_in_bed === 1;
}
export function reviewCorrectsNight(r) {
  return Boolean(r && (saidNobody(r) || r.true_onset_at || r.true_wake_at || r.true_in_bed_at));
}

// "In bed" after "asleep" is a contradiction, refused rather than guessed at.
//
// ⚠️ 60 SECONDS OF SLACK, deliberately (plan review R2). A time picked from a frame keeps its real second
// (a got-into-bed at 19:13:40), while a typed time is to the minute (asleep "19:13" is 19:13:00). Someone
// who says both happened in the same minute is telling the truth, and a strict comparison would refuse
// them. The same one-directional one-minute allowance as the display rule in frontend/src/lib/inBed.js,
// for the same reason. A full minute or more after is refused.
export const IN_BED_AFTER_ASLEEP_SLACK_MS = 60 * 1000;
const utcMs = (s) => Date.parse(`${String(s).replace(' ', 'T')}Z`);
export function inBedAfterOnset(r) {
  if (!r?.true_in_bed_at || !r?.true_onset_at) return false;
  return utcMs(r.true_in_bed_at) - utcMs(r.true_onset_at) >= IN_BED_AFTER_ASLEEP_SLACK_MS;
}

// "Asleep" after "up for the day" is a contradiction too, refused the same way (fix round 2, 2026-09-30, Opus
// #4, verified). Only in bed <= asleep was checked, so an asleep time after the wake was stored, and every
// screen then showed a night ending before it began, with applyCorrection flooring its asleep total at 0.
// The same minute of slack for the same reason: a wake FRAME keeps its second (up 06:29:30) and a typed asleep
// time is to the minute ("06:30" is 06:30:00). It judges whatever pair it is given. The route calls it on the
// merged review, and again (fix round 3, Codex #1) with an asleep time saved while the review has no wake
// against the night's STORED wake, the one the card shows beside it. The route ALSO calls it with a wake
// saved while the review has no asleep time, against the night's STORED asleep time (PR #897, found in the
// Codex plan review of the one-question review, where nearly every save is wake-only).
export const ASLEEP_AFTER_WAKE_SLACK_MS = IN_BED_AFTER_ASLEEP_SLACK_MS;
export function asleepAfterWake(r) {
  if (!r?.true_onset_at || !r?.true_wake_at) return false;
  return utcMs(r.true_onset_at) - utcMs(r.true_wake_at) >= ASLEEP_AFTER_WAKE_SLACK_MS;
}

// Apply verdicts, but ONLY to transitions that belong to this child and this night.
//
// ⚠️ The id in the request is not to be trusted on its own. `setTransitionVerdict` updates by primary
// key alone, so without this scoping any authenticated caller could stamp a label on another child's
// event from another month — and because a verdict exempts a row from the 45-day prune, could also pin
// arbitrary rows and their JPEGs on disk forever. These labels are what every future change gets
// measured against; one written from the wrong screen is exactly the corruption this feature exists to
// prevent.
//
// Rejected as a batch rather than partially applied: a half-saved review leaves the person unable to
// tell which of their answers landed.
//
// `reasons` (id -> a WRONG_REASONS value, or null to clear) is WHO it was, for a 'wrong' answer. Folded
// in here rather than a sibling applyReasons() so both maps are validated up front, before anything is
// written, off ONE transitionsFor() scan — a save already walks the night's transitions three times
// (here, and twice via transitionInstant), and it is the costliest call on this path.
//
// Validation is the same batch-refusal as verdicts: an id outside this night, or a reason value that is
// not in WRONG_REASONS, 400s the whole save — a typo'd label is worse than a missing one.
//
// ⚠️ ONE DELIBERATE ASYMMETRY. A well-formed reason for an id whose verdict AFTER THIS SAVE is not
// 'wrong' is DROPPED, not refused. A reader expecting parity with the all-or-nothing verdicts should
// know this is on purpose: the two are paired in the UI, and refusing would make a reason left over
// from a verdict the person has just changed sink every other answer in the save. Dropping it is
// correct, not merely lenient — a reason beside 'correct' would be a label nobody gave.
//
// ⚠️ "After this save" is `Object.hasOwn(verdicts, id) ? verdicts[id] : stored`, NEVER
// `verdicts[id] ?? stored`: an explicit null in `verdicts` CLEARS the verdict, and `??` would fall
// through to a stored 'wrong' and keep a reason for a verdict that no longer exists.
//
// `shown` (optional, #361 PR 4b): the review route's settings decision, taken ONCE at the top of the save. It must be
// passed, not re-made here: the route runs the store-first step (storeNightBeforeCorrection) BEFORE this, and on a
// still-provisional last night that re-stores the row with TODAY's settings, rewriting its scoring_context. A fresh
// decision here would then see today's settings, and a verdict on an event the page showed from the saved camera
// (say one turned off since) was refused as "not part of this night" after the night had already been re-stored
// (Codex code review of PR #814, reproduced by review-stored-context.test.js). Left out (undefined), the list makes
// its own decision, as for every other caller.
export function applyVerdicts(childId, nightDate, verdicts, reasons, shown = undefined) {
  const entries = Object.entries(verdicts || {});
  const reasonEntries = Object.entries(reasons || {});
  if (entries.length === 0 && reasonEntries.length === 0) return { applied: 0, reasons_applied: 0 };
  const byId = new Map(transitionsFor(childId, nightDate, shown).map((t) => [String(t.id), t]));
  // A refusal carries its catalogue key and params next to the English `error` (#1282 phase 4c), so the route can answer
  // with a `code` and a French screen can say it in French. `error` stays the English sentence for any caller that only reads it.
  const refuse = (key, id) => ({ error: errorText(key, { id: String(id) }), key, params: { id: String(id) } });
  for (const [id, verdict] of entries) {
    if (!byId.has(String(id))) return refuse('sleep.transition_not_in_night', id);
    if (verdict != null && !VERDICTS.includes(verdict)) return refuse('sleep.verdict_invalid', id);
  }
  for (const [id, reason] of reasonEntries) {
    if (!byId.has(String(id))) return refuse('sleep.transition_not_in_night', id);
    if (reason != null && !WRONG_REASONS.includes(reason)) return refuse('sleep.reason_invalid', id);
  }
  const given = verdicts || {};
  let applied = 0;
  let reasonsApplied = 0;
  // One transaction, so verdicts and reasons land together or not at all.
  db.transaction(() => {
    for (const [id, verdict] of entries) if (setTransitionVerdict(id, verdict)) applied++;
    for (const [id, reason] of reasonEntries) {
      const resulting = Object.hasOwn(given, id) ? given[id] : byId.get(String(id)).verdict;
      if (resulting !== 'wrong') continue; // dropped on purpose — see above
      if (setTransitionReason(id, reason)) reasonsApplied++;
    }
  })();
  return { applied, reasons_applied: reasonsApplied };
}

// A night as it should be SHOWN: the algorithm's answer with any human correction laid over the top.
//
// ⚠️ This is the difference between a feature and a chore. Correcting a night and then watching the
// card keep showing the old, wrong time reads as the app having ignored you — the owner's words on
// first use were "this is actually worse". If a person has told us when their child actually woke,
// that IS the best information available and it is what we should display.
//
// It is NOT fed back into detection: `sleep_nights` still holds the algorithm's own answer, untouched,
// and it is returned alongside as `algo_*` so a future change can still be scored against ground truth.
// Overlaying at display time rather than overwriting the row is what keeps both facts.
//
// #355, Opus/Codex plan review 2026-11-16: a moved `ok` span uses a snapshot
// of the detector's minute ranges, stored with the review. Its asleep, awake,
// unknown, wake-count and longest figures, AND its two times (#355 review,
// Codex High: the endpoint the parent left alone included), come from that one
// snapshot on every surface: card, list, detail page, review route. A later
// fresh compute may drift, so it must never replace them. Unobserved minutes
// inside or outside the basis are unknown (#442), rather than assumed asleep.
//
// NO VALID SNAPSHOT (a correction older than the 30-day sample window, saved
// before #355, or one the nightly step could not rebuild): the night reads
// exactly as it did before #355, with ONE addition. #355 review, amendment A,
// measured on the prod and staging databases: nulling the wake figures instead
// would have dropped old corrected nights' scores (on prod 80 to 38 and 82 to
// 47) and moved staging's 55 corrected nights alike. So awake_minutes and
// wake_count stay the detector's (they may not fit the corrected times, a
// documented limit), asleep_minutes keeps the
// span - awake - unknown derivation below, and the only change is that
// longest_stretch_minutes is capped at asleep_minutes: a stretch longer than
// the sleep it is part of is wrong whatever else is unknown. The score already
// applied that cap (sleepScore.js longestKept), so no score moves. The card
// then reads the stored row and the detail page a fresh compute, as for an
// uncorrected night, and they can differ the same way.
//
// `sound_discounted_minutes` (#904, a fresh compute only; no column) is kept as measured over the ORIGINAL span:
// its minute ranges are not in the #355 snapshot, unlike awake_minutes. So on a
// corrected night it is the DETECTOR's count, over the span the detector worked out ([its onset, its sleepEnd)), not
// over the corrected span the night now shows: an original 540 stays 540 when the corrected times lie wholly before
// the fault, or run past the original wake (both pinned by "a time correction keeps it" in sleep-faulty-mic.test.js).
// What the sleep page's "microphone looked faulty for ..." line then means is "while the detector was working the night
// out", not "inside the times shown above it".
//
// "NO ONE WAS IN THE BED" (sleep_reviews.nobody_in_bed) is checked BEFORE the times. It carries no
// times at all — saving it nulls them — so the old "no true_onset_at and no true_wake_at, so nothing to
// do" early return would have swallowed it whole and the flag would have done nothing anywhere (plan
// review; the tests pin this). See asNobodyInBed for what the night becomes.
//
// "IN BED" (sleep_reviews.true_in_bed_at, 2026-09-30) is the parent's put-down, and it is laid over
// `in_bed_at` ONLY. On 2026-09-29 a child was put down at 18:49 for a bedtime story and fell asleep at 19:13,
// which the detector had right; the review's only frame button then wrote 18:49 into the ASLEEP time. So
// an in-bed correction must never move `onset_at` or anything derived from it: an in-bed-only review
// returns BEFORE the span/asleep derivation below (plan review R4), leaving asleep_minutes exactly as
// stored. Returning after it would re-derive asleep_minutes from span - awake - unknown, which is not in
// general what the detector stored, so the night would change although no sleep time had. It carries
// `in_bed_corrected: true` (present only then, like `nobody_in_bed`) so the UI shows the put-down even
// beside a corrected onset, and `algo_in_bed_at` keeps the detector's own put-down alongside, the same way
// `algo_onset_at` / `algo_wake_at` keep its times. Nothing about this is specific to one house: any night,
// any child, a parent can now give "in bed" and "asleep" separately.
//
// ⚠️ AN UNCHANGED TIME IS NOT A CHANGED ONE (fix round, 2026-09-30, both reviewers, verified). The edit
// card always sends the asleep and wake times it shows, which start as the detector's own, and that is
// deliberate: a time the parent saw and saved unchanged is an implicit confirmation, and worth keeping as
// ground truth. But it meant "Put down here" + Save stored in bed AND the detector's own onset and wake,
// so the night took the re-derivation path below and its asleep total changed although no sleep time
// had (on the hostile fixture, 647 minutes against the detector's 600). So the derivation runs only
// when a parent's time actually DIFFERS from the one being overlaid; a supplied time string-equal to the
// night's own (both are minute-floored UTC text, so an unchanged HH:MM round-trips exactly) changes
// nothing. The detector's own asleep figure is the better one whenever the span is the same: it is
// measured minute by minute, while the fallback span derivation can only use
// aggregates when a #355 correction snapshot is unavailable.
//
// ⚠️ "The one being overlaid" is deliberate, and NOT the review's own `computed_*` (what the review page
// showed). Fix round 2, 2026-09-30, Opus #2, decided after trying the alternative. The review page seeds
// from the LIVE compute, the card and history overlay the STORED row, the detail page the live compute, so
// a time the parent left alone can equal one screen's night and not another's, and then one screen
// re-derives while the other does not. Treating "equal to computed_*" as unchanged would hide that, but
// only by keeping a total measured over a DIFFERENT span than the one displayed: on a page left open while
// the wake drifts (05:51 shown, 08:31 stored by the store-first step at save), the card would read "up
// 05:51" above a total running to 08:31, and the detail page likewise. Judged against the night being
// overlaid, every screen's total always fits the times it shows. The cost, a README known limit: when a
// screen's night differs from what the review page showed, that screen re-derives its total even though
// the parent only marked the put-down.
//
// THE SENSOR SHADOW ON A CORRECTED WAKE (#917, plan review): a night whose WAKE a parent changed shows `wake_at_sensor`
// and `sensor_rejects` as null. The shadow is a wake the detector did NOT report, computed from the detector's own
// night; beside the parent's wake it would read as a third opinion about the time shown, which it is not. Only a
// CHANGED wake (wakeChanged below, the same test the re-derivation uses): an in-bed-only or onset-only correction, or a
// wake saved unchanged, still shows the detector's own wake, so the shadow beside it means what it meant, and those
// paths keep every other stored field exactly as stored (review-in-bed-and-lock.test.js pins that for every column).
// "No one was in the bed" nulls them too (asNobodyInBed). Nulled only where the key exists (a stored row has both
// columns, a fresh compute both keys), so no key is added. The stored row keeps both, untouched like everything else
// here, and the comparison they exist for is made from the stored row and this review (docs/esphome.md).
const SENSOR_SHADOW_KEYS = ['wake_at_sensor', 'sensor_rejects'];

// `remeasure` (#1378): the "Show with today's settings" view of the detail page. The saved snapshot was measured from
// the camera and window the night was SAVED with; laid over a compute from today's settings it put one camera's
// figures on another camera's timeline, and scored them against today's camera's usual. With `remeasure` the parent's
// times are measured on the night handed in (its `span_basis`), and the detector times beside them are that night's.
// Nothing is stored: the snapshot stays the authority for the card and for the page's ordinary view. A plain read has
// no `span_basis`, so it falls back to the derivation below, as a correction without a snapshot does (no page asks
// for that combination: the detail page always sends `detail=1`).
export function applyCorrection(childId, night, { remeasure = false } = {}) {
  if (!night || !night.night_date) return night;
  const r = getReviewStmt.get(childId, night.night_date);
  if (!r) return night;
  if (saidNobody(r)) {
    // Plan review R8. An `off` night had tracking disabled: nothing was measured, so there is no
    // detector claim to overrule, and turning "we weren't watching" into "we watched and nobody was
    // there" would invent an observation. A night still IN PROGRESS is the live "tonight so far" view,
    // which must show what the cameras see right now — the flag takes effect once the night is over.
    if (night.status === 'off' || nightNotOverYet(night)) return night;
    return asNobodyInBed(night);
  }
  if (!r.true_onset_at && !r.true_wake_at && !r.true_in_bed_at) return night;

  const onset = r.true_onset_at || night.onset_at;
  const wake = r.true_wake_at || night.wake_at;
  const out = {
    ...night,
    onset_at: onset,
    wake_at: wake,
    corrected: true,
    algo_onset_at: night.onset_at ?? null,
    algo_wake_at: night.wake_at ?? null,
    algo_in_bed_at: night.in_bed_at ?? null,
  };
  if (r.true_in_bed_at) {
    out.in_bed_at = r.true_in_bed_at;
    out.in_bed_corrected = true;
  }
  // `wake_given` (#1041, ADDED; present only then, like `in_bed_corrected`): the review carries a wake time, moved
  // or not. A wake the parent saw and saved unchanged is an implicit confirmation (see "AN UNCHANGED TIME" above),
  // but it leaves the night's own fields exactly as stored, so nothing downstream could tell it from a review that
  // only gave the put-down. The sleep score needs the difference (sleepScore.js toScoringInput: a wake the
  // detector doubted, `wake_unconfirmed_at`, counts as confirmed once a parent has given one). It changes no
  // other field and nothing else reads it.
  if (r.true_wake_at) out.wake_given = true;
  // Nothing about WHEN they slept changed (in bed only, or asleep/wake given but equal to the night's own):
  // nothing about the sleep is re-derived. See "AN UNCHANGED TIME" above.
  const onsetChanged = Boolean(r.true_onset_at) && r.true_onset_at !== night.onset_at;
  const wakeChanged = Boolean(r.true_wake_at) && r.true_wake_at !== night.wake_at;
  const finished = night.status === 'ok' && !nightNotOverYet(night);
  const storedSpan = !finished ? null : remeasure ? night : storedSpanNight.get(childId, night.night_date);
  const snapshot = !storedSpan ? null
    : remeasure ? measuredHere(night, onset, wake, onsetChanged || wakeChanged) : validSnapshot(r, storedSpan);
  // #355 review (Codex High, a staging night: onset 08:04 on the card, 08:02 on
  // the detail page): a valid snapshot owns both displayed endpoints, including
  // the one the parent did not edit, which a later fresh compute may have moved.
  // Its figures were measured between exactly these two times. The detector
  // times they are compared with (`algo_*`) come from the same stored row: the
  // score (sleepScore.js) and the page's in-bed rule (frontend inBed.js) read
  // "onset corrected" as onset_at !== algo_onset_at, so a fresh compute's
  // drifted onset beside the stored one would make the detail page alone treat
  // an onset nobody corrected as corrected (no settling term, put-down hidden).
  // Fix round 2 (Opus L2): the put-down too. The score's settling term is onset minus in_bed_at, so the
  // stored onset beside a fresh compute's put-down could still give the detail page a different score
  // from the card's. A put-down the parent gave stays theirs.
  if (snapshot) {
    out.onset_at = snapshot.onset_at;
    out.wake_at = snapshot.wake_at;
    out.algo_onset_at = storedSpan.onset_at ?? null;
    out.algo_wake_at = storedSpan.wake_at ?? null;
    out.algo_in_bed_at = storedSpan.in_bed_at ?? null;
    if (!r.true_in_bed_at) out.in_bed_at = storedSpan.in_bed_at ?? null;
    // #1381: the sensor's answer belongs to the detector wake beside it, so it comes from the same row.
    for (const k of SENSOR_SHADOW_KEYS) if (k in out) out[k] = storedSpan[k] ?? null;
  }
  // #1381: judged against the detector wake this night SHOWS. With a snapshot that is the stored row's, not the wake
  // of the compute handed in: a compute that had drifted onto the parent's time left the sensor wake on the detail
  // page beside a corrected wake, and one that had drifted off an unchanged wake cleared it there and not on the card.
  const wakeCorrected = Boolean(r.true_wake_at) && r.true_wake_at !== (snapshot ? storedSpan.wake_at : night.wake_at);
  if (wakeCorrected) for (const k of SENSOR_SHADOW_KEYS) if (k in out) out[k] = null;
  // #355: the fresh detector may drift until it equals the parent's answer.
  // The snapshot still wins, or card and detail could show different totals.
  if (!onsetChanged && !wakeChanged && !snapshot) return out;
  if (out.onset_at && out.wake_at) {
    const span = Math.round((Date.parse(`${out.wake_at.replace(' ', 'T')}Z`) - Date.parse(`${out.onset_at.replace(' ', 'T')}Z`)) / 60000);
    if (night.status === 'empty' && span > 0 && !nightNotOverYet(night)) return asScoredFromEmpty(out, night, span);
    out.asleep_minutes = Math.max(0, span - (night.awake_minutes ?? 0) - (night.unknown_minutes ?? 0));
  }
  // #1382: a night still in progress too. A window end moved later after the correction reopens the night, and its
  // asleep total was re-derived above for the parent's times while the longest stretch stayed uncapped.
  if (night.status === 'ok') {
    if (snapshot) {
      // #355: every surface reads these figures from the same stored revision,
      // even when a later fresh compute sees different wake minutes.
      for (const key of ['asleep_minutes', 'awake_minutes', 'unknown_minutes',
        'wake_count', 'longest_stretch_minutes']) out[key] = snapshot[key];
      if (Array.isArray(out.timeline)) rebuildCorrectionLists(out, snapshot, night);
    } else {
      // #355 review, amendment A (see NO VALID SNAPSHOT above): the detector's
      // wake figures and the old derivation stay; only the stretch is capped.
      if (out.longest_stretch_minutes != null && out.asleep_minutes != null)
        out.longest_stretch_minutes = Math.min(out.longest_stretch_minutes, out.asleep_minutes);
    }
  }
  return out;
}

// The parent's times measured on one compute's own minutes (applyCorrection's `remeasure`), in a snapshot's shape. Null
// when no time moved (the detector's figures stand) or there are no minutes to measure on.
function measuredHere(night, onset, wake, moved) {
  if (!moved || !night.span_basis || !onset || !wake) return null;
  const figures = correctedSpanFigures(night.span_basis, onset, wake);
  return figures ? { onset_at: onset, wake_at: wake, ...figures } : null;
}

function rebuildCorrectionLists(out, snapshot, raw) {
  const ms = (s) => Date.parse(`${s.replace(' ', 'T')}Z`);
  const sql = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
  const step = 60000;
  // #355 review (Opus L3): a corrected time picked from a bed-transition frame
  // carries seconds. The detector floors such a time to its minute (txIdx), and
  // the counted runs and timeline rows are minute aligned, so both ends are
  // floored here too. Unfloored, the morning row never merged with a run ending
  // in that minute, and segments started off the minute and missed their rows.
  const onsetMs = Math.floor(ms(snapshot.onset_at) / step) * step;
  const wakeMs = Math.floor(ms(snapshot.wake_at) / step) * step;
  const basis = raw.span_basis;
  if (!basis) return;
  const inRuns = (runs, t) => runs.some((r) => t >= ms(r.start_at) && t < ms(r.end_at));
  const counted = snapshot.wakes;
  const morningEnd = Math.max(ms(raw.window_end), raw.wake_at ? ms(raw.wake_at) : 0, wakeMs);
  const wakes = counted.map((w) => ({ ...w }));
  // #355, Design 4: mirror the detector's morning-row merge rule at the
  // corrected wake, while keeping alert queries bounded by its old morning.
  if (wakes.length && ms(wakes[wakes.length - 1].end_at) === wakeMs) {
    const last = wakes[wakes.length - 1];
    last.end_at = sql(morningEnd);
    last.minutes = Math.round((morningEnd - ms(last.start_at)) / step);
  } else wakes.push({ start_at: sql(wakeMs), end_at: sql(morningEnd),
    minutes: Math.round((morningEnd - wakeMs) / step) });
  out.wakes = wakes;

  const timeline = new Map(raw.timeline.map((row) => [ms(row.t), row]));
  const startMs = Math.max(ms(basis.start_at), Math.min(ms(raw.display_start || raw.window_start), onsetMs));
  const endMs = Math.max(ms(raw.display_end || raw.window_end), wakeMs);
  out.display_start = sql(startMs);
  out.display_end = sql(endMs);
  const label = (t) => {
    const item = timeline.get(t);
    const rawWake = item ? item.inWake : inRuns(basis.wake_runs, t);
    const gap = item ? item.state === 'gap' : t < ms(basis.start_at) || t >= ms(basis.end_at)
      || inRuns(basis.gap_runs, t);
    // Outside the correction retain the detector's wake colour, including
    // its morning run. Inside it, only counted clipped runs are wake-ups.
    if (t < onsetMs || t >= wakeMs) {
      if (rawWake) return 'wake';
      if (gap) return 'gap';
      return t < onsetMs ? 'settling' : 'awake';
    }
    if (inRuns(counted, t)) return 'wake';
    if (rawWake) return 'stir';
    if (gap) return 'gap';
    return item?.state === 'active' ? 'stir' : 'asleep';
  };
  const segments = [];
  for (let t = startMs; t < endMs; ) {
    const state = label(t);
    let next = t + step;
    while (next < endMs && label(next) === state) next += step;
    segments.push({ state, from_at: sql(t), to_at: sql(next), minutes: (next - t) / step });
    t = next;
  }
  out.segments = segments;
}

// #355. A night the detector scored `empty` that a parent then gave BOTH an asleep and a wake time becomes a
// scored night: status 'ok', with its figures taken from the corrected span. Owner decision (2026-10-14):
// the parent has told us a child slept, which is better evidence than the detector's "nobody was there", and
// leaving it `empty` hid the night from the child card and the detail page under times the parent had just
// entered. The detector's own verdict stays on `algo_status`, as asNobodyInBed keeps it, and `corrected`
// stays true so the UI can still say who the times came from. sleep_nights is never written (un-correcting
// restores the `empty` night exactly) and computeNight is untouched: this is the overlay only. So only the
// readers that lay the overlay over a night see the promotion (the child card and the sleep detail page);
// sleepInsights and the morning push read the stored row, which still says `empty` (README, #355).
//
// THE PARENT'S TWO TIMES ARE TAKEN AS GIVEN (fix round 1 of PR #721, decided after a review measured the first
// version): asleep_minutes = the corrected span, unknown_minutes 0, awake 0, wakes 0, longest stretch = the
// span. Minutes the cameras missed are NOT subtracted. The first version subtracted the window-wide unwatched
// minutes (window length - coverage_minutes), the only figure an `empty` row has, since the detector found no
// sleep span to count them over. That figure says nothing about the parent's span: a 60-minute gap at 20:00
// to 21:00 took 60 minutes off a 21:00 to 06:00 correction it lies wholly outside (480, not 540), and turned
// a fully watched 05:30 to 06:00 correction into "ok, 0 minutes asleep". There is no honest per-span figure on
// the card path (the stored row has no per-minute data), and the card and the detail page must agree, so
// neither subtracts. KNOWN LIMIT: if the cameras missed minutes inside the span the parent
// entered, they are counted as slept. A corrected `ok` night instead uses the
// #355 minute snapshot; an `empty` night has no detector span to measure it against.
//
// Where the other figures come from, none of it invented:
//   - wake_count 0 and awake_minutes 0: computeNight only returns `empty` when the whole night's in-bed peak
//     stays under EMPTY_BED_MAX_PEAK and wakeCount === 0 && awake === 0 over its own candidate sleep span
//     [onset, sleepEnd) (sleepAnalysis.js, EMPTY BED). So the detector measured no stirring where it looked;
//     the parent's span can reach outside that candidate span, so 0 is "none measured", not "none happened".
//   - longest_stretch_minutes = the span: no wake splits it, so it is one stretch, and it equals the total
//     (a longest stretch above the total is the contradiction issue #355 reported on ok nights).
// NOT produced: timeline, segments, wakes, visits, transitions. An `empty` night never had them, and
// corrected timestamps alone must not manufacture an observed timeline (#355 acceptance). Nor
// `sound_discounted_minutes` (#904): it stays as the empty night had it (null on a fresh compute, absent on a
// stored row), because computeNight never returns `empty` for a night with a discounted minute in its span, so
// there is no count to carry, and none is invented for the parent's span.
//
// `stir_minutes` and the `sleep` part of `summary_facts` (sleep score plan, phase 1a) are NOT given a value here: an
// `empty` night carries them as null (computeNight), and they stay null. Unlike wake_count, a 0 would be read later
// as a measured, perfectly still night, and nothing was measured over the parent's span. The temperature range in
// `summary_facts` stays: it is the room's, whoever was in the bed. Pinned in sleep-night-facts.test.js.
//
// ⚠️ Only when BOTH times exist and the span is positive (span > 0, so a one-minute span promotes and a zero
// or negative one does not), and only once the night is over (nightNotOverYet, which reads `in_progress` on a
// fresh compute and window_end on a stored row). One-sided or in-bed-only corrections on an `empty` night
// have no span to score and stay `empty` + `corrected`, exactly as before (and stay locked); a night still in
// progress keeps showing what the cameras see now. A `nobody_in_bed` answer never reaches here (checked first
// in applyCorrection) and wins. no_data / no_sleep nights are deliberately NOT promoted: the owner decision
// names `empty` only.
//
// ⚠️ KNOWN LIMIT: the 'ok' night is thinner than a detector one (no timeline in the detail view, wake_count 0
// is "none measured" not "none happened"), and a parent with a long-still child who was actually elsewhere
// can score an `ok` night by typing times. That is the decision: the parent's word wins.
function asScoredFromEmpty(out, night, span) {
  out.status = 'ok';
  out.algo_status = night.status;
  out.asleep_minutes = span;
  out.awake_minutes = 0;
  out.unknown_minutes = 0;
  out.wake_count = 0;
  out.longest_stretch_minutes = span;
  return out;
}

export function applyCorrections(childId, nights) {
  return (nights || []).map((n) => applyCorrection(childId, n));
}

// The sleep CLAIMS a detector-`empty` night carries as null. They are exactly the fields computeNight's
// EMPTY BED early return leaves at `base`'s null defaults (sleepAnalysis.js), and so exactly the columns
// upsertNight stores as NULL for such a night, including the shadow and algo figures (plan review R7).
// Everything NOT listed is an OBSERVATION about the night and is kept as measured: its window, how many
// minutes the camera actually saw (coverage_minutes), the room's temperature, which camera scored it (and,
// since #361, the stored `scoring_context`: camera id, timezone, window and scoring version), and
// what the parent was already notified. "Nobody was in the bed" is a statement about the child. It says
// nothing about whether the camera was watching, and a detector-empty night keeps all of those too.
//
// ⚠️ A sleep claim or detail-only field added to sleep_nights or computeNight later must be listed here,
// or it leaks onto a night the parent said was empty. The shape tests in nobody-in-bed.test.js exist to
// catch that, and they read the schema (PRAGMA) and a real detector-empty computeNight output rather than
// a list: a new sleep_nights column fails them until it is classified, and a new computeNight key fails
// them if it leaks (as long as the test's `ok` night gives it a value). A new OBSERVATION key on
// computeNight's `base` is kept automatically, which is the right default for those.
// (`wake_at_sensor` and `sensor_rejects` are only non-null where the child has ESPHome rows, which those fixtures do not
// lay: sleep-sensor-shadow.test.js checks them on a fresh `ok` night that has them.)
//
// `wake_unconfirmed` (#700, in `base`) and its stored time `wake_unconfirmed_at` are deliberately NOT listed: they
// are the detector's note that it skipped an exit as far earlier than this child gets up, a remark about its own
// answer like the `algo_*` fields kept below, not a claim that anyone slept. A night the parent said was empty
// therefore keeps them as the detector computed them (pinned by the "no one was in the bed" test in
// sleep-early-exit-lead.test.js, and by OBSERVED_COLUMNS in nobody-in-bed.test.js). They can only be non-null when
// the detector's own night was `ok`, so a real detector-empty night always has them null.
//
// `wake_at_sensor` and `sensor_rejects` (#917, the ESPHome sensor shadow; both columns and computeNight keys) ARE listed:
// a night shown as empty must not carry a sensor wake (#917 plan review). The stored row keeps them, so the
// comparison they exist for is not lost (see SENSOR_SHADOW_KEYS above).
//
// `stir_minutes` (sleep score plan, phase 1a; a column and a computeNight key) IS listed: minutes of in-bed movement
// during the sleep are a claim about a sleeping child, and a detector-empty night stores it NULL.
// `summary_facts` (same phase) is NEITHER wholly a claim nor wholly an observation, so it is not in this list and has
// its own line in asNobodyInBed: its `sleep` part (the counted wakes) is a claim and is nulled, its `climate` part
// (the room's temperature range) was measured whoever was in the bed and is kept. That is exactly what a
// detector-empty night stores (`sleep: null` beside a real `climate`), so the two still read alike.
const EMPTY_NIGHT_NULLS = [
  'onset_at', 'wake_at', 'in_bed_at',
  'onset_at_shadow', 'wake_at_shadow', 'onset_at_algo', 'wake_at_algo',
  'asleep_minutes', 'awake_minutes', 'unknown_minutes', 'wake_count', 'longest_stretch_minutes', 'stir_minutes',
  'wake_at_sensor', 'sensor_rejects',
];
// `summary_facts` with its sleep part removed (see the note above EMPTY_NIGHT_NULLS). The text is parsed and written
// back whole, so a member added to it later is kept unless it is put under `sleep`. A value that does not parse, or
// has a version this code does not know, becomes null rather than being passed through: what is in it cannot be
// checked, and leaking a wake list onto a night the parent said was empty is the harmful direction. NULL (a night
// stored before the column, or never scored) stays NULL.
function withoutSleepFacts(raw) {
  const facts = parseSummaryFacts(raw);
  return facts ? JSON.stringify({ ...facts, sleep: null }) : null;
}
// Sleep claims computeNight returns that are NOT sleep_nights columns, so a stored row never has them. Nulled ONLY
// when present: setting one on a stored row would give the flagged row a key a detector-empty stored row does not
// have (the PRAGMA shape test in nobody-in-bed.test.js). `sound_discounted_minutes` (#904) counts minutes of the
// night's sleep span whose sound the faulty-microphone guard ignored; a night the parent says nobody slept in has no
// such span, and a real detector-empty night carries null, so a fresh `ok` night flagged here must not keep a count
// (pinned by the #904 "no one was in the bed" test in sleep-faulty-mic.test.js).
const COMPUTED_ONLY_EMPTY_NULLS = ['sound_discounted_minutes'];
// The detail view's per-minute extras (`?detail=1`). computeNight builds these only AFTER it has decided
// the night is `ok`, so a detector-empty night never has them. Removed rather than nulled, so a flagged
// night's response has the same keys as a detector-empty one, not the same keys with nulls in them.
const SCORED_NIGHT_DETAIL = [
  'transitions', 'timeline', 'span_basis', 'wakes', 'visits', 'segments', 'display_start', 'display_end', 'alerts', 'wakeClips',
];

// The night exactly as a detector-`empty` night of the same window would read, plus what the parent
// overruled. `corrected: true` is what tells the UI this came from a parent and not the cameras, so its
// copy can say "you said" instead of claiming the cameras "saw no one sleeping here". `algo_status`,
// `algo_onset_at` and `algo_wake_at` keep the detector's own answer visible alongside, the same way a
// time correction keeps `algo_*`, and `sleep_nights` itself is never touched, so un-flagging restores
// the detector's night exactly.
//
// Applied whatever the stored status was (`ok`, `no_sleep`, `no_data`, or already `empty`). The UI
// attributes it to the parent, so it stays honest either way.
//
// `nobody_in_bed: true` is its OWN field, separate from `corrected` (code-review finding, 2026-09-29):
// a time correction on a night already `status:'empty'` ALSO sets `corrected: true` (see the branch
// below), so a frontend that keyed its "you said no one was in the bed" copy on `corrected` alone would
// mislabel a night where a parent had only fixed a time. This field is the one thing that's true only
// on THIS path.
function asNobodyInBed(night) {
  const out = { ...night };
  for (const k of EMPTY_NIGHT_NULLS) out[k] = null;
  for (const k of COMPUTED_ONLY_EMPTY_NULLS) if (k in out) out[k] = null;
  // Only where the key exists (a stored row has the column, a fresh compute the key), so no key is added to a
  // hand-built night that has neither.
  if ('summary_facts' in out) out.summary_facts = withoutSleepFacts(out.summary_facts);
  for (const k of SCORED_NIGHT_DETAIL) delete out[k];
  out.status = 'empty';
  out.corrected = true;
  out.nobody_in_bed = true;
  out.algo_status = night.status ?? null;
  out.algo_onset_at = night.onset_at ?? null;
  out.algo_wake_at = night.wake_at ?? null;
  return out;
}

// Is this night's window still open? computeNight's output says so directly (`in_progress`). A STORED
// row has no such column, so for those it is read off window_end. An admin `?store=1` for tonight's
// date is the one way a still-running night gets into sleep_nights, and it must not slip past R8.
// Nor past #355's promotion of a corrected `empty` night (asScoredFromEmpty): its own test reads a stored
// row with an open window, as R8's does.
function nightNotOverYet(night) {
  if (typeof night.in_progress === 'boolean') return night.in_progress;
  const endMs = night.window_end ? Date.parse(`${night.window_end.replace(' ', 'T')}Z`) : NaN;
  return Number.isFinite(endMs) && Date.now() < endMs;
}

// Is last night waiting to be reviewed? Drives the card on the child's page.
//
// ⚠️ THE CARD IS ABOUT THE LAST COMPLETED NIGHT AND NOTHING ELSE. An earlier version offered the most
// recent UNREVIEWED night within a week, which sounded generous and behaved terribly: every answer or
// dismissal made the card jump to an older night, so it walked backwards through the week while the
// night you actually wanted was no longer on offer. The owner hit exactly that — "the card I
// originally selected for 5.49 is now gone" — with the night they wanted to correct unreachable.
//
// A card that is always about last night is predictable. Older nights are reached from the sleep
// detail page's own button (ReviewNightButton), which is where you already are when you notice a night
// looks wrong, and which can reach ANY night the date picker offers rather than only unreviewed ones.
export function pendingReview(childId) {
  if (!childTracksSleep(childId)) return null;
  const nightDate = lastCompletedNightDate(childId);
  if (!nightDate) return null;
  if (getReviewStmt.get(childId, nightDate)) return null; // answered or dismissed — stop asking

  // Only a night there is something to be right or wrong about. 'no_data' and 'empty' carry no times to
  // confirm, and asking anyway would teach the habit of dismissing the card unread — which would cost
  // exactly the nights that matter.
  const stored = db
    .prepare("SELECT status, onset_at, wake_at FROM sleep_nights WHERE child_id = ? AND night_date = ? AND status = 'ok'")
    .get(childId, nightDate);
  if (!stored) return null;
  return {
    night_date: nightDate,
    onset_at: stored.onset_at,
    wake_at: stored.wake_at,
    transition_count: transitionsFor(childId, nightDate).length,
  };
}

// What the card on the child's page should show. Three states, and the middle one exists because a
// prompt that simply VANISHES on save is indistinguishable from one that failed: the owner's first
// report was "it then disappeared and the card didn't update". Answering now leaves a short
// confirmation with a way back in, so a mistake is correctable and a success is visible.
//
//   { state: 'none' }  nothing to say
//   { state: 'ask'  }  a night is waiting to be reviewed
//   { state: 'done' }  last night has been reviewed — show what was recorded, and let them change it
// ⚠️ `pending` is repeated alongside `state` FOR THE CLIENT THAT IS ALREADY OPEN. This response used
// to be `{ pending }` and nothing else; adding `state` and dropping `pending` silently blanked the card
// on every page that had been loaded before the deploy — a phone left open on the child's screen simply
// lost the feature, with no error and nothing to click. The owner hit exactly that, minutes after
// telling me it "feels like a real backwards step", and they were right.
//
// A running SPA is a deployed client you cannot update. Add to a response shape; never take away.
export function reviewCardState(childId) {
  const pending = pendingReview(childId);
  if (pending) return { state: 'ask', pending, ...pending };
  if (!childTracksSleep(childId)) return { state: 'none', pending: null };
  const nightDate = lastCompletedNightDate(childId);
  if (!nightDate) return { state: 'none', pending: null };
  const r = getReviewStmt.get(childId, nightDate);
  // A dismissal is not an answer: there is nothing to confirm back, and re-showing it would defeat
  // the dismissal. "No one was in the bed" IS an answer even though it carries no times. Without it
  // here, a parent who flagged last night would see the card simply vanish, which is the "did it
  // save?" failure this state exists to prevent. The same holds for an in-bed-only answer (2026-09-30),
  // which is why this reads the one shared "does this review correct the night" rule.
  if (!r || r.dismissed || !reviewCorrectsNight(r)) return { state: 'none', pending: null };
  // The times the receipt reads back, RESOLVED: the parent's own where they gave one, otherwise the
  // stored detector time the card is showing beside it (plan review R1). An in-bed-only answer carries no
  // asleep or wake time at all, and a receipt of "You said — to —" for a save that worked reads exactly
  // like one that failed.
  const stored = db
    .prepare('SELECT onset_at, wake_at FROM sleep_nights WHERE child_id = ? AND night_date = ?')
    .get(childId, nightDate);
  return {
    state: 'done',
    pending: null,
    night_date: nightDate,
    true_onset_at: r.true_onset_at,
    true_wake_at: r.true_wake_at,
    // Additive (never break open clients). A page loaded before this existed ignores the field and,
    // finding no times, renders its receipt as "You said — to —" (ReviewReceipt.jsx's '—' fallback).
    // That is still a visible "recorded" with a way back in, and it lasts only until that page reloads.
    // `saidNobody`, the same reading of the flag the lock and the overlay use (see reviewCorrectsNight).
    nobody_in_bed: saidNobody(r),
    // Additive too (2026-09-30), for the same reason. `true_onset_at`/`true_wake_at` above keep their
    // meaning (what the parent typed, or null); these three are new keys, never a change to old ones.
    true_in_bed_at: r.true_in_bed_at ?? null,
    onset_at: saidNobody(r) ? null : (r.true_onset_at || stored?.onset_at || null),
    wake_at: saidNobody(r) ? null : (r.true_wake_at || stored?.wake_at || null),
  };
}
