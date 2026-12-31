// What the detection state machines do when the server's clock steps BACK (#1369, #1370), when audio arrives in
// clumps at a short confirm time (#1371), and when a bed zone leaves almost nothing outside it (#1374).
// Pure modules only: every one takes `now` as an argument, so an hour replays in milliseconds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBedTransitionTracker } from '../src/lib/bedTransitionTracker.js';
import { createSoundAnalyser, marginDb, SEED_WINDOWS } from '../src/lib/soundBaseline.js';
import { buildZoneMask, zoneHasOutside, FW, FH } from '../src/lib/zoneMask.js';

const T0 = Date.UTC(2026, 8, 2, 20, 0, 0); // a realistic epoch: a stamp of 0 means "never" in both modules
const FRAME_MS = 200;
const HOUR = 3600_000;

// --- #1369: the bed-transition tracker ---

const BED = { cribActive: true, outActive: false, fraction: 0.2, outFraction: 0 };
const OUTSIDE = { cribActive: false, outActive: true, fraction: 0, outFraction: 0.02 };
const STILL = { cribActive: false, outActive: false, fraction: 0, outFraction: 0 };

function trackerRig() {
  const tracker = createBedTransitionTracker({ activeGraceMs: 1500, maxFrameGapMs: 1500 });
  let now = T0;
  let mono = 5000; // the monotonic clock: real time, whatever happens to the wall clock
  let occupied = null;
  const types = [];
  return {
    types,
    // Real time always moves forward; `step` moves only the wall clock the tracker is given.
    run(frame, ms) {
      for (let left = ms; left > 0; left -= FRAME_MS) {
        now += FRAME_MS;
        mono += FRAME_MS;
        const r = tracker.pushFrame(frame, now, occupied, mono);
        occupied = r.believedOccupied;
        types.push(...r.events.map((e) => e.type));
      }
    },
    step(ms) { now += ms; },
    outage(ms) { now += ms; mono += ms; }, // real time passes and no frame arrives
    count: (type) => types.filter((t) => t === type).length,
  };
}

for (const [name, first, second, prefix] of [
  ['exit', BED, OUTSIDE, 'oob'],
  ['entry', OUTSIDE, BED, 'ib'],
]) {
  test(`#1369 a clock step back does not link two movements 10 minutes apart into an ${name}`, () => {
    const r = trackerRig();
    r.run(first, 1000);
    r.step(-HOUR);
    r.run(STILL, 10 * 60_000);
    r.run(second, 1000);
    r.run(STILL, 10_000);
    assert.equal(r.count(`${prefix}-candidate-open`), 0);
    assert.equal(r.count(`${prefix}-confirmed`), 0);
  });

  test(`#1369 a clock step back does not hide a real ${name} once the two-minute pause is over`, () => {
    const r = trackerRig();
    const once = () => { r.run(first, 1000); r.run(second, 1000); r.run(STILL, 10_000); };
    once();
    assert.equal(r.count(`${prefix}-confirmed`), 1, 'precondition: the first one is recorded');
    r.step(-HOUR);
    once();
    assert.equal(r.count(`${prefix}-confirmed`), 1, 'the pause still holds straight after the step');
    r.run(STILL, 3 * 60_000);
    once();
    assert.equal(r.count(`${prefix}-confirmed`), 2);
  });

  // The step can leave the clock behind the last frame, or a moment after it: then the wall clock shows no gap at all.
  for (const [how, back] of [['past the outage', -2 * HOUR], ['by about as much as the outage', -HOUR + 100]]) {
    test(`#1369 a clock step back ${how} does not hide an hour without frames: no ${name} across it`, () => {
      const r = trackerRig();
      r.run(STILL, 5000);
      r.run(first, 1000);
      r.outage(HOUR);
      r.step(back);
      r.run(second, 1000);
      r.run(STILL, 10_000);
      assert.equal(r.count(`${prefix}-candidate-open`), 0);
    });
  }

  test(`#1369 a small time correction in the middle of a real ${name} does not lose it`, () => {
    const r = trackerRig();
    r.run(first, 1000);
    r.step(-500);
    r.run(second, 1000);
    r.run(STILL, 10_000);
    assert.equal(r.count(`${prefix}-confirmed`), 1);
  });
}

// --- #1370, #1371: the sound analyser ---

const MARGIN = marginDb(50);
const QUIET = -60;
function soundRig({ trailN = 20, cooldownMs = 120_000 } = {}) {
  const a = createSoundAnalyser({ margin: MARGIN, trailN, cooldownMs });
  let now = T0;
  let mono = 5000;
  return {
    a,
    // Returns how many readings satisfied the alert rules; an alert that fires starts the cooldown, as in the detector.
    run(db, ms) {
      let alerts = 0;
      for (let left = ms; left > 0; left -= FRAME_MS) {
        now += FRAME_MS;
        mono += FRAME_MS;
        if (a.push(db, now, mono).wouldAlert) { alerts += 1; a.markAlerted(now); }
      }
      return alerts;
    },
    step(ms) { now += ms; },
    outage(ms) { now += ms; mono += ms; }, // real time passes and no audio arrives
  };
}

for (const [how, back] of [['past the outage', -120_000], ['by about as much as the outage', -59_900]]) {
  test(`#1370 a clock step back ${how} does not hide a minute without audio: the cry before it is not averaged in`, () => {
    const r = soundRig({ cooldownMs: 1000 });
    r.run(QUIET, 10_000);
    r.run(QUIET + 40, 2000); // half a confirm window of loud readings: not an alert yet
    r.outage(60_000);
    r.step(back);
    assert.equal(r.run(QUIET, 2200), 0, 'a quiet room alerted');
  });
}

test('#1370 a clock step back does not silence sound alerts beyond the cooldown', () => {
  const r = soundRig();
  r.run(QUIET, 10_000);
  assert.equal(r.run(QUIET + 20, 10_000), 1, 'precondition: the first cry alerts');
  r.step(-HOUR);
  assert.equal(r.run(QUIET + 20, 5000), 0, 'the cooldown still holds straight after the step');
  r.run(QUIET, 130_000);
  assert.equal(r.run(QUIET + 20, 10_000), 1, 'a new cry after the cooldown alerts');
});

test('#1370 a clock step back does not freeze the ambient level under a new steady sound', () => {
  // Above the margin: absorbed 45 s after it began. The step lands 20 s in.
  const loud = soundRig();
  loud.run(QUIET, 10_000);
  loud.run(QUIET + 20, 20_000);
  loud.step(-HOUR);
  loud.run(QUIET + 20, 35_000);
  assert.ok(loud.a.baseline > QUIET + 15, `ambient ${loud.a.baseline}`);

  // Between half the margin and the margin: tracked again after 5 minutes. The step lands 4 minutes in.
  const hum = soundRig();
  hum.run(QUIET, 10_000);
  hum.run(QUIET + MARGIN * 0.75, 4 * 60_000);
  hum.step(-HOUR);
  hum.run(QUIET + MARGIN * 0.75, 2 * 60_000);
  assert.ok(hum.a.baseline > QUIET + MARGIN * 0.5, `ambient ${hum.a.baseline}`);
});

for (const [confirmS, trailN] of [[0, 3], [1, 5]]) {
  test(`#1371 audio that arrives in 2-second clumps still teaches the ambient level at a ${confirmS} s confirm time`, () => {
    const a = createSoundAnalyser({ margin: MARGIN, trailN, cooldownMs: 120_000 });
    for (let clump = 0; clump < 5; clump++) {
      for (let i = 0; i < 10; i++) a.push(QUIET, T0 + clump * 2000 + i);
    }
    assert.equal(a.baseline, QUIET);
  });

  test(`#1371 a detector restart (5 s or more) is still a break in the audio at a ${confirmS} s confirm time`, () => {
    const a = createSoundAnalyser({ margin: MARGIN, trailN, cooldownMs: 120_000 });
    for (let i = 0; i < SEED_WINDOWS - 1; i++) a.push(QUIET, T0 + i * FRAME_MS);
    a.push(QUIET, T0 + (SEED_WINDOWS - 2) * FRAME_MS + 5000);
    assert.equal(a.baseline, null, 'the half-learned level was carried across the restart');
  });
}

// --- #1374: what is left outside the bed zone ---

const px = (x, y, w, h) => ({ x: x / FW, y: y / FH, w: w / FW, h: h / FH });
const zoned = (...rects) => ({ detect_zone: JSON.stringify(rects) });

test('#1374 a bed zone that leaves only a sliver outside is read as the whole picture', () => {
  // Everything but one pixel in the bottom right corner, then everything but 99 of the last row's pixels.
  for (const cam of [zoned(px(0, 0, FW, FH - 1), px(0, 0, FW - 1, FH)), zoned(px(0, 0, FW, FH - 1), px(0, 0, FW - 99, FH))]) {
    const { mask, zonePixels } = buildZoneMask(cam);
    assert.ok(mask === null, 'a mask was kept'); // not assert.equal: a failure would print 57,600 values
    assert.equal(zonePixels, FW * FH);
    assert.equal(zoneHasOutside(cam), false);
  }
});

test('#1374 leaving one square of the Bed area grid unpainted still counts as an outside', () => {
  const cam = zoned(px(0, 0, FW, FH - 10), px(0, 0, FW - 10, FH));
  assert.equal(buildZoneMask(cam).zonePixels, FW * FH - 100);
  assert.equal(zoneHasOutside(cam), true);
});
