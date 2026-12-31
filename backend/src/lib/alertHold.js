import db from '../db.js';
import { logger } from './logger.js';
import { childTracksSleep, childWindowKeyNow } from './sleepAnalysis.js';
import { isChildAsleep } from './wakeWatcher.js';

// #919: owner/design choice, not measured. The watcher can arm from two persistent live-onset
// computes on the analysis camera or 15 observed quiet minutes; this cap still bounds the hold.
export const HOLD_CAP_MS = 45 * 60 * 1000;

// The countdown runs from the PUT-DOWN, not from the first held alert. 2026-12-31: a noise in an empty
// room at bedtime - 4 min started the old clock, it ran out 45 min later, and the child was only put to
// bed after that, so the put-down itself went to the parent's phone.
// A put-down is an `into_bed` from one of the child's cameras between LOOKBACK before the window start and
// PUTDOWN_LATEST after it. The latest one wins, so an early false `into_bed` is replaced by the real one.
// With none seen, the countdown starts at the end of that range: a missed detection (or a camera with no
// bed rules) still cannot hold alerts past window start + PUTDOWN_LATEST + HOLD_CAP (2 h 15).
// LOOKBACK and PUTDOWN_LATEST were chosen on one house's two cameras, not measured for other rooms.
export const PUTDOWN_LOOKBACK_MS = 60 * 60 * 1000;
export const PUTDOWN_LATEST_MS = 90 * 60 * 1000;
// The watcher's gate opens this long before the window (sleepAnalysis.js WINDOW_MARGIN_MS); an earlier
// put-down counts from the gate, because before it alerts are held whatever the countdown says.
const GATE_LEAD_MS = 5 * 60 * 1000;

const logged = new Map(); // child id -> { key, start, expired }, so each countdown is logged once

const sqlUtc = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

// `key` is the window start in ms (childWindowKeyNow). Read from the database every time rather than
// remembered, so a container restart does not start a fresh countdown.
function countdownStart(childId, key) {
  const at = db.prepare(`SELECT MAX(t.created_at) AS at FROM bed_transitions t
    JOIN cameras c ON c.id = t.camera_id
    WHERE c.child_id = ? AND c.disabled = 0 AND t.type = 'into_bed'
      AND COALESCE(t.verdict, '') <> 'wrong' AND t.created_at BETWEEN ? AND ?`)
    .get(childId, sqlUtc(key - PUTDOWN_LOOKBACK_MS), sqlUtc(key + PUTDOWN_LATEST_MS))?.at;
  if (!at) return { start: key + PUTDOWN_LATEST_MS, putDown: false };
  return { start: Math.max(Date.parse(`${at.replace(' ', 'T')}Z`), key - GATE_LEAD_MS), putDown: true };
}

// A live alert calls this only after schedule and cooldown eligibility. Held alerts are dropped.
export function shouldHold(camera, nowMs = Date.now()) {
  try {
    if (!camera?.id) return false;
    const row = db.prepare(`SELECT c.child_id, k.hold_alerts_until_asleep
      FROM cameras c LEFT JOIN children k ON k.id = c.child_id WHERE c.id = ?`).get(camera.id);
    if (!row?.child_id || row.hold_alerts_until_asleep !== 1) return false;
    const childId = row.child_id;
    // #919: the setting needs Track sleep; without it the watcher cannot detect asleep, so allow alerts.
    if (!childTracksSleep(childId)) return false;
    const asleep = isChildAsleep(childId);
    if (asleep === true) return false;
    // Owner decision, 2026-11-10: alerts reached a phone before the window opened on staging.
    // Outside the gate the watcher cannot report asleep, so hold without a clock, cap, or per-alert log.
    if (asleep === undefined) return true;
    // The 45-minute cap is a design choice, not measured, and applies only inside the gate.
    const key = childWindowKeyNow(childId);
    if (key === null) return false;
    const { start, putDown } = countdownStart(childId, key);
    const held = nowMs < start + HOLD_CAP_MS;
    let entry = logged.get(childId);
    if (!entry || entry.key !== key || entry.start !== start) {
      entry = { key, start, expired: false };
      logged.set(childId, entry);
      logger.info(`[alert-hold] child ${childId}: countdown from ${new Date(start).toISOString()} (${putDown ? 'put-down' : 'no put-down seen'})`);
    }
    if (!held && !entry.expired) {
      entry.expired = true;
      logger.info(`[alert-hold] expired child ${childId}`);
    }
    // Once run out, stay run out for this put-down: a server clock stepped backwards must not start
    // dropping alerts again (fails open, as the first-alert clock did). Lost on restart, which is harmless.
    return !entry.expired;
  } catch {
    // #919: a failed hold check must never silence a live detector or leak household data in a log.
    logger.error('[alert-hold] check failed; alerts allowed');
    return false;
  }
}

export function _reset() { logged.clear(); }
// Test-only snapshot: prove an ineligible alert never reaches the countdown.
export function _state() { return new Map(logged); }
