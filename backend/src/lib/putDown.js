import db from '../db.js';
import { primaryCameraRowFor } from './primaryCamera.js';
import { zoneHasOutside } from './zoneMask.js';

// ONE rule for "when was this child put to bed tonight", shared by the alert hold and the wake watcher (#1393).
// Both used to answer it, or not ask it, on their own: a quiet empty room counted as asleep, which released the
// hold before the child had been put down (6 of 21 past nights for one child, median 59 minutes early).
//
// The times are design choices made on one household's two cameras, not measured for other rooms:
//   * LOOKBACK: an early bedtime, up to this long before the window starts, still counts;
//   * LATEST: within this range the LATEST put-down wins, so an early false one is replaced by the real one;
//   * LATE: a put-down after LATEST counts only when none was seen before it (the first such one). A late
//     bedtime is then still held, while a parent settling a child later in the evening cannot silence alerts again;
//   * NO_PUTDOWN_QUIET_FROM: with no put-down seen, quiet starts counting towards asleep this long after the
//     window starts. 15 quiet minutes later is the same moment the alert hold's countdown gives up (2 h 15), so
//     there is no earlier release through an empty room.
export const PUTDOWN_LOOKBACK_MS = 60 * 60 * 1000;
export const PUTDOWN_LATEST_MS = 90 * 60 * 1000;
export const PUTDOWN_LATE_MS = 180 * 60 * 1000;
export const NO_PUTDOWN_QUIET_FROM_MS = 120 * 60 * 1000;

const sqlUtc = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const zoneQ = db.prepare('SELECT detect_zone FROM cameras WHERE id = ?');
const rangeSql = `SELECT created_at AS at FROM bed_transitions WHERE camera_id = ? AND type = 'into_bed'
  AND COALESCE(verdict, '') <> 'wrong' AND created_at`;
const latestQ = db.prepare(`${rangeSql} BETWEEN ? AND ? ORDER BY created_at DESC LIMIT 1`);
const firstLateQ = db.prepare(`${rangeSql} > ? AND created_at <= ? ORDER BY created_at LIMIT 1`);

// The camera the child's sleep is scored from (the same resolver and tie-break as computeNight), or null.
export function mainCameraId(childId) {
  return primaryCameraRowFor(childId, { tieBreak: 'id' })?.id ?? null;
}

// Whether this camera could ever record a put-down. Without that, nothing may wait for one.
export function canSeePutDown(cameraId) {
  const row = zoneQ.get(cameraId);
  return !!row && zoneHasOutside(row);
}

// `key` is the window start in ms (childWindowKeyNow). Epoch ms of the night's put-down, or null. Read from the
// database every time, so a container restart does not forget it.
export function nightPutDown(cameraId, key) {
  const row = latestQ.get(cameraId, sqlUtc(key - PUTDOWN_LOOKBACK_MS), sqlUtc(key + PUTDOWN_LATEST_MS))
    ?? firstLateQ.get(cameraId, sqlUtc(key + PUTDOWN_LATEST_MS), sqlUtc(key + PUTDOWN_LATE_MS));
  return row ? Date.parse(`${row.at.replace(' ', 'T')}Z`) : null;
}
