import { v4 as uuid } from 'uuid';
import db from '../db.js';
import { childTracksSleep, localDateStr, sleepWindowStartedSince, zonedToUtc } from './sleepAnalysis.js';
import { inActiveWindow, isSnoozed } from './detectSchedule.js';

// Naps a person logs by hand (#1412). A nap is a start and, once it is over, an end. Nothing here is read by the
// night analysis, the score or the reports, and no camera is needed.
//
// The one effect outside this file: while a nap runs, lib/alertHold.js lets SOUND alerts through "Hold alerts until
// asleep" (owner decision: a cry always comes through during a nap; motion stays held).

const MIN_MS = 60_000;
const HOUR_MS = 60 * MIN_MS;

// Longer than any real nap, so a nap that was never ended is caught when someone ends it "now" the next morning.
export const NAP_MAX_HOURS = 12;
// How long a running nap may let sound through the hold. A design choice, not measured: past it, the nap has more
// likely been forgotten than slept.
export const NAP_HOLD_LIFT_MS = 6 * HOUR_MS;
// Times are typed to the minute on a phone whose clock may run slightly ahead of the server's.
const FUTURE_SLACK_MS = MIN_MS;
// Today and the six calendar days before it, in the configured timezone.
export const NAP_LIST_DAYS = 7;

// Stored with seconds, unlike toSqlUtc (which floors to the minute): a nap started and ended by the buttons inside one
// minute would otherwise end when it started and be refused.
const toSql = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const toMs = (sql) => Date.parse(`${sql.replace(' ', 'T')}Z`);

const timezone = () => db.prepare("SELECT timezone FROM settings WHERE id = 'app'").get()?.timezone || 'UTC';

const WALL_CLOCK = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/**
 * A wall-clock 'YYYY-MM-DDTHH:MM' in the configured timezone as epoch ms, or null when it is not a real date and time.
 * A time the clocks skip moves forward (zonedToUtc). A time that happens twice when they go back means the EARLIER one:
 * zonedToUtc alone gives the later one east of UTC, so the same typed time would depend on where the house is.
 */
export function wallClockToMs(text) {
  const m = typeof text === 'string' ? WALL_CLOCK.exec(text) : null;
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const asUtc = new Date(Date.UTC(y, mo - 1, d, h, mi));
  // 31 February or 25:00 rolls over to another date or time instead of failing.
  if (asUtc.toISOString().slice(0, 16) !== text) return null;
  const tz = timezone();
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' });
  const ms = zonedToUtc(y, mo - 1, d, h, mi, tz).getTime();
  // Clocks go back by an hour almost everywhere, by two at Antarctica/Troll, by half an hour on Lord Howe Island.
  // Largest first, so the earliest match wins.
  for (const back of [2 * HOUR_MS, HOUR_MS, HOUR_MS / 2]) {
    if (clock.format(ms - back) === clock.format(ms)) return ms - back;
  }
  return ms;
}

const COLUMNS = 'id, started_at, ended_at';

export const getNap = (childId, napId) =>
  db.prepare(`SELECT ${COLUMNS} FROM naps WHERE id = ? AND child_id = ?`).get(napId, childId) ?? null;

export const runningNap = (childId) =>
  db.prepare(`SELECT ${COLUMNS} FROM naps WHERE child_id = ? AND ended_at IS NULL`).get(childId) ?? null;

/** The finished naps that started in the last NAP_LIST_DAYS days, newest first. */
export function recentNaps(childId) {
  const tz = timezone();
  const [y, mo, d] = localDateStr(tz, 1 - NAP_LIST_DAYS).split('-').map(Number);
  return db.prepare(
    `SELECT ${COLUMNS} FROM naps WHERE child_id = ? AND ended_at IS NOT NULL AND started_at >= ? ORDER BY started_at DESC`
  ).all(childId, toSql(zonedToUtc(y, mo - 1, d, 0, 0, tz).getTime()));
}

// Compared to the minute, because that is what people see and type: a nap ended by the button at 13:05:30 reads
// "13:05", and the next one typed as starting at 13:05 is not an overlap.
function overlapsAnother(childId, napId, startMs, endMs) {
  return db.prepare(
    `SELECT 1 FROM naps WHERE child_id = ? AND id IS NOT ? AND substr(started_at, 1, 16) < ?
       AND (ended_at IS NULL OR substr(ended_at, 1, 16) > ?)`
  ).get(childId, napId, endMs === null ? '9999' : toSql(endMs).slice(0, 16), toSql(startMs).slice(0, 16)) !== undefined;
}

// Why these times cannot be stored, as { status, key, params } for sendError, or null. `endMs` null = still running.
function refusal(childId, napId, startMs, endMs, nowMs) {
  if (Math.max(startMs, endMs ?? startMs) > nowMs + FUTURE_SLACK_MS) return { status: 400, key: 'nap.in_future' };
  if (endMs !== null && endMs <= startMs) return { status: 400, key: 'nap.end_before_start' };
  if ((endMs ?? nowMs) - startMs > NAP_MAX_HOURS * HOUR_MS) return { status: 400, key: 'nap.too_long', params: { hours: NAP_MAX_HOURS } };
  if (overlapsAnother(childId, napId, startMs, endMs)) return { status: 409, key: 'nap.overlaps' };
  return null;
}

// The check and the write are not awaited apart (better-sqlite3 is synchronous), so two requests cannot interleave.
// The unique index on running naps (db.js) is the backstop.

/** Add a nap; `endMs` null starts one. Returns { nap } or { refused }. */
export function addNap(childId, startMs, endMs, nowMs = Date.now()) {
  // Said on its own, not as an overlap: it is what the second of two people pressing Start sees.
  if (endMs === null && runningNap(childId)) return { refused: { status: 409, key: 'nap.already_running' } };
  const refused = refusal(childId, null, startMs, endMs, nowMs);
  if (refused) return { refused };
  const id = uuid();
  db.prepare('INSERT INTO naps (id, child_id, started_at, ended_at) VALUES (?, ?, ?, ?)')
    .run(id, childId, toSql(startMs), endMs === null ? null : toSql(endMs));
  return { nap: getNap(childId, id) };
}

/** Change a nap's times. A time left undefined keeps its stored value, seconds included. */
export function changeNap(childId, nap, { startMs, endMs }, nowMs = Date.now()) {
  const start = startMs ?? toMs(nap.started_at);
  const end = endMs ?? (nap.ended_at === null ? null : toMs(nap.ended_at));
  const refused = refusal(childId, nap.id, start, end, nowMs);
  if (refused) return { refused };
  db.prepare("UPDATE naps SET started_at = ?, ended_at = ?, updated_at = datetime('now') WHERE id = ?")
    .run(toSql(start), end === null ? null : toSql(end), nap.id);
  return { nap: getNap(childId, nap.id) };
}

export const removeNap = (childId, napId) =>
  db.prepare('DELETE FROM naps WHERE id = ? AND child_id = ?').run(napId, childId).changes > 0;

/**
 * Does a running nap let this child's SOUND alerts through "Hold alerts until asleep" (lib/alertHold.js)?
 * Not once it has run for NAP_HOLD_LIFT_MS, and not once bedtime has come: a nap nobody ended must not cancel the
 * evening's hold.
 */
export function liftsSoundHold(childId, nowMs) {
  const nap = runningNap(childId);
  if (!nap) return false;
  const startMs = toMs(nap.started_at);
  return nowMs - startMs < NAP_HOLD_LIFT_MS && !sleepWindowStartedSince(childId, startMs, nowMs);
}

/**
 * Is a nap running that no longer lifts "Hold alerts until asleep", for a child who has that setting working (it needs
 * Track sleep, as in lib/alertHold.js)? Then a cry alert can be held although the nap still shows as running, and the
 * nap card must say so. "Can": once the night watcher sees the child asleep, alerts come through again.
 */
export function napHoldCanReturn(childId, nowMs = Date.now()) {
  const holds = db.prepare('SELECT hold_alerts_until_asleep AS on_ FROM children WHERE id = ?').get(childId)?.on_ === 1;
  return holds && childTracksSleep(childId) && runningNap(childId) !== null && !liftsSoundHold(childId, nowMs);
}

/**
 * Could a cry alert arrive for this child right now, going by the SETTINGS of their cameras? The best camera decides:
 * 'on', else 'silenced' (quick silence), 'outside_hours' (alert schedule), 'off' (sound detection or the camera is
 * off), 'no_camera'. It does not look at whether the detector is running, nor at "Hold alerts until asleep" (napHoldCanReturn).
 */
export function soundAlertState(childId) {
  const cameras = db.prepare(
    'SELECT id, disabled, detect_sound_enabled, detect_schedule_enabled, detect_start, detect_end FROM cameras WHERE child_id = ?'
  ).all(childId);
  const states = cameras.map((camera) => {
    if (camera.disabled || !camera.detect_sound_enabled) return 'off';
    if (isSnoozed(camera.id)) return 'silenced';
    return inActiveWindow(camera) ? 'on' : 'outside_hours';
  });
  return ['on', 'silenced', 'outside_hours', 'off'].find((state) => states.includes(state)) ?? 'no_camera';
}
