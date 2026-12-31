// How much real time passed between two readings, when the server's wall clock may have been set back in between.
//
// WHY (#1369, #1370): the detectors keep wall-clock times, because the log lines and stored rows need them. A
// clock set back makes "how long ago" come out too short. Set back during an outage, it can hide the outage
// completely: an hour without video looked like 100 ms, so movements either side of it became one bed exit.
// A monotonic clock (performance.now()) is never set back, so the caller passes one alongside.

// The two clocks are read a moment apart and drift slightly, so a small difference is not a step. 1 s is a choice, not
// a measurement: far above either effect, and far below the 4 s and 6 s rules that use the result.
export const STEP_TOLERANCE_MS = 1000;

/**
 * Returns `measure(wall, mono)`, to be called once per reading. It gives, since the previous call:
 *   elapsed: the time that passed. The wall clock's own answer, unless it was set back; then the monotonic one, or
 *            0 when the caller has none (`mono` null), because the wall clock alone cannot know.
 *   behind:  how far the wall clock was set back (0 = it was not). Take it off a stored wall-clock time and what had
 *            elapsed since that time still has.
 * A clock set FORWARD is not corrected: `elapsed` is then too long, so it reads as a gap, which is the safe side. It
 * also cannot be told apart from a host that slept, when the monotonic clock may stop.
 */
export function createStepMeter() {
  let lastWall = null;
  let lastMono = null;
  return function measure(wall, mono = null) {
    const wallDelta = lastWall === null ? 0 : wall - lastWall;
    const monoDelta = mono === null || lastMono === null ? null : Math.round(mono - lastMono); // whole ms, like the times it is taken off
    lastWall = wall;
    lastMono = mono;
    const real = monoDelta ?? Math.max(0, wallDelta);
    if (wallDelta < 0 || real - wallDelta > STEP_TOLERANCE_MS) return { elapsed: real, behind: real - wallDelta };
    return { elapsed: wallDelta, behind: 0 };
  };
}
