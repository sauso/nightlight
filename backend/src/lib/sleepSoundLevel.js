// #1394 step 3a: a SECOND, slow idea of how loud a room normally is, recorded for sleep tracking. Pure.
//
// WHY: soundBaseline.js answers "should this alert?". Its level follows the room by rules set by the alert
// sensitivity, and takes in a loud noise after 45 seconds. Sleep tracking reads the same numbers, so moving the slider
// changes sleep data, and a long steady cry reads as quiet from its second minute. This level takes no setting and has
// no such rule.
//
// ⚠️ NOTHING READS IT YET. activityTracker.js stores it beside the old figures, so that real nights can be compared
// before sleep tracking is switched over (step 3b). Audio is not kept, so a night that did not record it cannot be redone.
//
// THE RULE. Each minute gives one piece of evidence: the 10th percentile of its windows' absolute levels. The floor is
// the 25th percentile of the evidence of the last 60 minutes. Crying has breaths and a fan has none, so a cry should
// leave a minute's quietest tenth alone where a fan lifts it. ⚠️ That is a HYPOTHESIS about real cries, and every number
// below was reasoned, not measured on any room: step 3b has to check them against recorded nights.
//
// ⚠️ For step 3b: do not subtract this floor from `sound_peak`'s kind of figure and keep the 6 dB threshold. The floor
// sits below the room's middle level; in a simulated quiet room with a 1.5 dB spread, 75% of minutes would then be loud.

const EVIDENCE_PERCENTILE = 0.10; // 6 seconds of a minute
const FLOOR_PERCENTILE = 0.25; // with a full hour: a louder room is learned in 46 minutes, a quieter one in 15
export const FLOOR_WINDOW_MS = 60 * 60 * 1000; // longer than the 20 minutes after which sleep counts unexplained sound
const MIN_MINUTES = 15; // a quarter of the hour; with fewer, one odd stretch would set the level
// Half a minute of sound. A fragment, or a noise gate that opens only on sound, is no evidence of the room's quiet.
const MIN_MINUTE_WINDOWS = 150;
// 12 minutes of sound (300 windows each) across the hour, so 15 half-heard minutes are not enough on their own.
const MIN_AUDIBLE_WINDOWS = 3600;
// The most levels one minute keeps: 10 minutes' worth. A small clock step back can put about 4 minutes in one row.
export const MAX_MINUTE_LEVELS = 3000;

// The evidence for one row's floor, apart from the row's own: this camera, labelled in the 60 minutes up to it, and
// WRITTEN BEFORE it. The last part matters after the clock was set back: the same minute labels are then stored twice,
// and without it a floor worked out again later would include rows that did not exist when it was stored. The tracker
// and any later replay must both use this one query. An hour is 60 rows; a clock set back again and again can store many
// more under the same labels, so at most 240 are read: the latest labels, and for one label the latest written. That
// order is the (camera_id, bucket_start) index read backwards, so SQLite stops at the limit. Parameters: camera id, label 60 minutes earlier, label, row id.
export const EVIDENCE_SQL = `SELECT sound_db_p10 AS p10, sound_windows - sound_silent_windows AS audible
  FROM activity_samples
  WHERE camera_id = ? AND bucket_start > ? AND bucket_start <= ? AND id < ? AND sound_db_p10 IS NOT NULL
  ORDER BY bucket_start DESC, id DESC LIMIT 240`;

// Nearest rank, as activityTracker.js's soundPercentile.
function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(p * sorted.length) - 1];
}

/** `minutes`: [{ p10, audible }], this minute included. The floor in dBFS, or null for "not known". */
export function slowFloor(minutes) {
  const usable = minutes.filter((m) => m.p10 !== null);
  if (usable.length < MIN_MINUTES) return null;
  if (usable.reduce((n, m) => n + m.audible, 0) < MIN_AUDIBLE_WINDOWS) return null;
  return percentile(usable.map((m) => m.p10), FLOOR_PERCENTILE);
}

/** One minute's `levels` (audible windows, dBFS) and count of digitally silent windows, as stored. */
export function summariseMinute(levels, silent) {
  if (levels.length + silent === 0) return { p10: null, hist: null, silent: null, audible: 0 };
  return {
    p10: levels.length >= MIN_MINUTE_WINDOWS ? percentile(levels, EVIDENCE_PERCENTILE) : null,
    hist: encodeLevels(levels),
    silent,
    audible: levels.length,
  };
}

// The histogram: how many windows fell in each 1 dB step. It lets step 3b try any percentile, or "seconds over X dB",
// which stored percentiles cannot. It holds no order: how long one sound lasted within the minute is not in it.
// Byte 0 is the lowest step + 128 (16-bit audio lies between about -123 and 0 dBFS), then one uint16 LE per step.
export function encodeLevels(levels) {
  if (levels.length === 0) return null;
  const steps = levels.map(Math.floor);
  const low = Math.min(...steps);
  const counts = new Array(Math.max(...steps) - low + 1).fill(0);
  for (const s of steps) counts[s - low]++;
  const out = Buffer.alloc(1 + counts.length * 2);
  out.writeUInt8(low + 128, 0);
  counts.forEach((n, i) => out.writeUInt16LE(n, 1 + i * 2));
  return out;
}

/** [{ db, count }] for the steps that hold any window, lowest first; `db` is the step's lower edge. */
export function decodeLevels(blob) {
  const out = [];
  for (let i = 1; blob && i < blob.length; i += 2) {
    const count = blob.readUInt16LE(i);
    if (count) out.push({ db: blob.readUInt8(0) - 128 + (i - 1) / 2, count });
  }
  return out;
}
