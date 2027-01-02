import { spawnChild } from './childEnv.js';
import { logger } from './logger.js';
import { forwardProcessLines } from './processOutput.js';
import { getPathStatus, mediamtxRtspUrl } from './mediamtx.js';
import { inActiveWindow } from './detectSchedule.js';
import { shouldHold } from './alertHold.js';
import { fireDetectionAlert } from './detectionAlert.js';
import { ALERT } from './detectionEvents.js';
import { recordSound } from './activityTracker.js';
import { createSoundAnalyser, marginDb } from './soundBaseline.js';
import {
  killIfSpawned, detectorHealthOf, killStalledDetector, isKillError, execFailureBackoff, describeExecFailure,
} from './processGuards.js';
import { buildSoundTaps, createStderrRouter, SIDE_CHANNEL_LOG_ARGS } from './ffmpegSideChannel.js';
import { openObservation } from './observationClock.js';

// Server-side SOUND detection, parallel to motionDetector.js. Per camera with sound detection
// enabled, a cheap audio-only FFmpeg leg reads the already-published MediaMTX stream and reports a
// windowed loudness (RMS dBFS) a few times a second. We track a ROLLING ambient baseline so a
// white-noise machine / fan is learned continuously (not a one-time boot calibration).
// An alert fires when loudness stays a sensitivity-controlled margin ABOVE that ambient for
// sound_confirm_s, rate-limited by sound_cooldown_s and gated by the same quiet-hours schedule as
// motion. Never touches the WebRTC/HLS pipeline — a separate, tiny reader off 127.0.0.2:8554.
//
// This file is now only the PLUMBING — ffmpeg lifecycle, restart/back-off, logging. Everything that
// decides what the ambient floor is and when to alert lives in soundBaseline.js, which is pure and
// tested. ⚠️ The old header claimed the baseline "rises to the new floor within its time constant";
// that was FACTUALLY FALSE for any step landing inside the dead band, and the comment stated it
// confidently for months while the opposite shipped. See soundBaseline.js's DEAD_BAND_MAX_MS.

// camera_id -> { proc, stopped, pathReady, inputOpened, path, spawnedMono, lastDataMono, lastInputRecordMono, watchdogKill }
// The four #369 fields are the detector watchdog's only view of this leg (getSoundDetectorHealth below).
const detectors = new Map();

// Cameras with a relaunch SCHEDULED but no process yet — the 5s gap between an ffmpeg exit and the
// restart. The exit handler removes the camera from `detectors` before arming that timer, so during
// the gap the entry is unreachable and `entry.stopped`, the only brake on the relaunch, cannot be set.
// stop() was therefore a no-op inside the window, and a camera deleted or disabled mid-restart kept
// respawning ffmpeg every 5s for the life of the container, invisible to isSoundDetecting(). Keeping
// the timer handle here is what makes the relaunch cancellable. See #253.
const pendingRestarts = new Map(); // cameraId -> timeout handle

// Cancel a scheduled relaunch, if any. Safe to call for a camera that has none.
function cancelPendingRestart(cameraId) {
  const t = pendingRestarts.get(cameraId);
  if (t) {
    clearTimeout(t);
    pendingRestarts.delete(cameraId);
  }
}

// #1365: cameras whose start is waiting for the previous process to exit. See motionDetector.js, same map, same reason.
const starting = new Map(); // cameraId -> that start's token
const stopping = new Map(); // cameraId -> a promise for the exit of its killed process (motionDetector.js too)

const RESTART_DELAY_MS = 5000;
const FORCE_KILL_TIMEOUT_MS = 3000;
const PATH_GRACE_MS = 45000;
const READY_POLL_MS = 2000;

// 200 ms loudness windows at 8 kHz mono — smooth enough to be stable, frequent enough (~5/s) to be
// responsive. We read RAW PCM and compute RMS in JS (like motionDetector reads raw frames) rather
// than parsing ffmpeg's astats text: ffmpeg block-buffers its stdout text output, so the level lines
// don't stream in real time, whereas the raw audio byte stream is delivered promptly.
const WIN_RATE = 8000;
const WIN_SAMPLES = 1600;
const WIN_BYTES = WIN_SAMPLES * 2; // s16le = 2 bytes/sample, mono

// Issue #373: one ashowinfo tap BEFORE the downmix/resample, so the observation clock sees the camera's own
// rate and sample counts. It changes what ffmpeg prints, never the PCM it writes (stdout sha256 identical
// on G711 8 kHz and AAC 16/48 kHz, ffmpegSideChannel.js's header), so no decision here moves.
const TAPS = buildSoundTaps();

// If a launch yields no loudness readings at all and exits quickly this many times in a row, the
// camera almost certainly has no audio track — stop trying (and say so) instead of restart-looping.
const NO_AUDIO_MAX_STRIKES = 3;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Resolves to the path once MediaMTX says it is publishing, or null if the detector was stopped meanwhile.
// #1375: it used to give up after PATH_GRACE_MS whatever the answer was, so while a camera was away ffmpeg was
// started against a path that did not exist, and three of those quick exits read as "this camera has no
// microphone". A camera that is plainly not publishing is now waited for, as the motion detector always did. Only
// when MediaMTX cannot SAY (`unknown`, a timeout; `failed`, an error or no connection) does the wait end: the stream
// may be fine, so let ffmpeg try.
// `entry.pathReady` says which it was; the exit handler's no-microphone count reads it.
async function waitForPath(camera, entry) {
  const main = camera.mediamtx_path;
  const deadline = Date.now() + PATH_GRACE_MS;
  for (;;) {
    if (entry.stopped) return null;
    const st = await getPathStatus(main).catch(() => null);
    if (st && st.ready) {
      entry.pathReady = true;
      return main;
    }
    if ((!st || st.unknown || st.failed) && Date.now() > deadline) return main;
    await sleep(READY_POLL_MS);
  }
}

// True while a start is pending too (#1365): the reconcile pass must not start a second one from an older row.
export function isSoundDetecting(cameraId) {
  return detectors.has(cameraId) || starting.has(cameraId);
}

// #369: this leg's freshness for the detector watchdog, as AGES (processGuards.js detectorHealthOf). Bytes, not
// readings: the stamp is taken on every stdout 'data' event before any window is decoded, so a silent room (all-zero
// PCM) reads as fresh whatever the analysis makes of it. (Since #453 a silent window is also a READING, which sets
// `sawReading`; the watchdog never looked at that.) Test the result with `!= null`, never truthiness.
export function getSoundDetectorHealth(cameraId) {
  return detectorHealthOf(detectors.get(cameraId));
}

// #369: the watchdog's lever for this leg (it has no L2: see createDetectorWatchdog). See killStalledDetector.
export function restartSoundDetector(cameraId, expect) {
  return killStalledDetector(detectors.get(cameraId), expect, FORCE_KILL_TIMEOUT_MS);
}

export async function startSoundDetector(camera) {
  const stopped = stopSoundDetector(camera.id);
  const token = {};
  starting.set(camera.id, token); // after the stop above, which takes away any earlier start's token
  await stopped;
  if (starting.get(camera.id) !== token) return; // a later start or a stop took over while we waited (#1365)
  starting.delete(camera.id);
  if (!camera.detect_sound_enabled || camera.disabled) return;

  const margin = marginDb(camera.sound_sensitivity);
  const confirmMs = Math.max(0, (camera.sound_confirm_s ?? 4) * 1000);
  const cooldownMs = Math.max(1, camera.sound_cooldown_s ?? 120) * 1000;
  // Number of ~200 ms readings to average over = the confirm window (min ~0.6 s of context).
  const READING_MS = (WIN_SAMPLES / WIN_RATE) * 1000;
  const trailN = Math.max(3, Math.round(confirmMs / READING_MS));
  let noAudioStrikes = 0;
  // #553 (review of PR #869): a 126/127 at once (ffmpeg, or the switch to the media user, could not run) relaunches with
  // a back-off from RESTART_DELAY_MS to a minute and one log line per run (processGuards.js, execFailureBackoff). Next
  // to noAudioStrikes because it spans relaunches the same way. See the exit handler for why it is not a strike.
  const execBackoff = execFailureBackoff(RESTART_DELAY_MS);

  // ⚠️ DELIBERATELY OUTSIDE `launch()`: the analyser (and with it the learned ambient floor) must
  // OUTLIVE an ffmpeg relaunch. It used to be re-created per launch, so every restart — and the
  // detector restarts 5 s after any exit — threw away hours of learning and re-seeded the floor from
  // a single 200 ms window. A relaunch during a cry therefore seeded ambient AT CRY LEVEL. It is also
  // why two containers could never be assumed comparable for a sound A/B: they had independent,
  // arbitrarily-seeded floors.
  //
  // ⚠️ RESIDUAL, not fixed here: the floor is still lost if `startSoundDetector` itself is called
  // again, which the 5-minute reconcile tick does when `isSoundDetecting` is false. `detectors` is
  // cleared on ffmpeg's exit and repopulated 5 s later, so a tick landing in that gap (~1.7% of
  // exits) re-creates the analyser. Left alone deliberately: closing it means moving the detector
  // registry's lifetime out of this function, and the 5 s seed window now costs 5 s of readings
  // rather than an arbitrary single sample.
  // `readingMs` is how the analyser recognises a hole in the stream: because it now survives an
  // ffmpeg restart, it has to be able to tell "45 s of sustained noise" from "45 s of outage".
  const analyser = createSoundAnalyser({ margin, trailN, cooldownMs, readingMs: READING_MS });

  async function launch() {
    const entry = { proc: null, stopped: false };
    detectors.set(camera.id, entry);
    const path = await waitForPath(camera, entry);
    if (!path || entry.stopped) {
      if (detectors.get(camera.id) === entry) detectors.delete(camera.id);
      return;
    }
    const args = [
      '-nostdin',
      // `+level+info -nostats` (was `-loglevel error`) so the tap's INFO records reach us; the router below
      // drops everything under ERROR again. See ffmpegSideChannel.js.
      ...SIDE_CHANNEL_LOG_ARGS,
      '-rtsp_transport', 'tcp',
      '-i', mediamtxRtspUrl(path),
      '-vn',
      '-af', TAPS.filter,
      '-ac', '1', // mono
      '-ar', String(WIN_RATE),
      '-f', 's16le', '-', // raw 16-bit PCM to stdout — streamed promptly, RMS computed below
    ];
    const proc = spawnChild('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    execBackoff.launched();
    entry.proc = proc;
    // #369: freshness stamps for the detector watchdog, monotonic and per process; see motionDetector.js.
    entry.path = path;
    entry.spawnedMono = performance.now();
    // One observation generation per ffmpeg process (#373, C3); fail-safe, see motionDetector.js.
    const obs = openObservation(camera.id, 'sound', { label: camera.name, path, windowSeconds: WIN_SAMPLES / WIN_RATE });

    proc.on('error', (err) => {
      // #553: a SIGNAL that could not be delivered (EPERM), not a failed spawn (isKillError, processGuards.js): the
      // process is alive, and dropping the entry would let reconcile start a second one. Keep it; 'exit' does the rest.
      if (isKillError(err)) {
        logger.error(`[sound:${path}] could not signal ffmpeg (pid ${proc.pid}): ${err.code || err.message}. It is still running.`);
        return;
      }
      // A spawn that never started. Node emits 'error' INSTEAD OF 'exit' here, so nothing downstream
      // runs — and with no listener on it an EventEmitter 'error' THROWS, taking the whole backend down.
      // On a baby monitor that is an outage. ENOENT (no ffmpeg on PATH — a broken image layer, a bad
      // volume mount) is the obvious trigger; EACCES, and EMFILE/EAGAIN under file-descriptor or fork
      // pressure, arrive the same way. See issue #257.
      //
      // Deliberately NOT scheduling the 5s relaunch the exit path uses: a binary that cannot be executed
      // fails identically every time, so that would be a hot loop writing a log line every five seconds
      // forever. Clearing the map entry instead lets the reconcile pass (every 5 minutes) retry at a
      // sane cadence, and isSoundDetecting() reports the truth in the meantime — without this the leg would be
      // left claimed by a process that never existed, and reconcile would skip it as healthy.
      logger.error(`[sound:${path}] could not start ffmpeg: ${err.code || err.message}`);
      if (detectors.get(camera.id) === entry) detectors.delete(camera.id);
    });
    const startedAt = Date.now();
    logger.info(`[sound] watching "${camera.name}" — fires at +${Math.round(margin)} dB over ambient, sustained ${Math.round(confirmMs / 1000)}s`);

    let sawReading = false;
    let pcm = Buffer.alloc(0);
    // Periodic level line (throttled) so the ambient baseline + recent peak are visible for tuning
    // without needing an actual alert — e.g. "ambient=-32.1 peak=-18.3 (fires at +15)".
    let windowPeak = -Infinity;
    let windowMaxOver = -Infinity; // max trailing-avg-over-ambient in the window (what actually triggers)
    let lastLevelLog = Date.now();
    const LEVEL_LOG_MS = 15000;

    // `atMs` = the receipt time of the stdout event that delivered this window (`rx.wall`, #447): every window
    // of one event is filed under the same minute. `now` below stays this handler's own Date.now(), which the
    // baseline and the alert rules read exactly as before.
    function handleReading(rms, atMs) {
      // ★ #453: -Infinity is DIGITAL SILENCE (an all-zero window), and it is an observation, not a missing one:
      // the stream delivered real bytes and the room was heard. It used to be dropped right here, before
      // `sawReading`, the analyser and recordSound, so a muted or gated microphone stored no sound at all,
      // counted toward "does this camera have a microphone?", and was invisible to the confirm window (which
      // let separate sounds with silence between them add up to an alert). It now takes the SAME path as any
      // reading: the analyser decides what silence means (a reading at the ambient: soundBaseline.js) and its
      // `recordDb` is the ONE source of what is stored. Do not call recordSound(…, 0, …) for silence here: that
      // would bypass the analyser's own silent branch (and its seeding rule) and make it unreachable again.
      // Anything else non-finite (NaN, +Infinity) is not something 16-bit PCM can produce; ignored as before.
      if (rms !== -Infinity && !Number.isFinite(rms)) return;
      sawReading = true;
      const now = Date.now();
      // A silent window never sets the peak (-Infinity is not greater than anything), so the level line's
      // `peak=` stays the loudest AUDIBLE window, and reads `?` when every window since the last line was silent.
      if (rms > windowPeak) windowPeak = rms;
      // The level line runs for silent windows too, so a muted microphone still logs `ambient=… peak=?` every
      // 15 s instead of going quiet in the log as if the detector had stopped.
      if (now - lastLevelLog >= LEVEL_LOG_MS) {
        const b = analyser.baseline;
        logger.info(
          `[sound] "${camera.name}" ambient=${b === null ? '?' : b.toFixed(1)}dB ` +
            `peak=${windowPeak === -Infinity ? '?' : windowPeak.toFixed(1)}dB ` +
            `maxAvgOver=${windowMaxOver === -Infinity ? '?' : `+${windowMaxOver.toFixed(1)}`} (fires at +${Math.round(margin)})`
        );
        windowPeak = -Infinity;
        windowMaxOver = -Infinity;
        lastLevelLog = now;
      }

      const r = analyser.push(rms, now, performance.now());
      // `rms` (#1394): the level itself, for the slow room level sleep tracking will use. Recorded only.
      if (r.recordDb !== null) recordSound(camera.id, r.recordDb, atMs, rms);
      if (r.confirmed && r.over > windowMaxOver) windowMaxOver = r.over;
      // The analyser reports that the ALERT RULES are satisfied; the quiet-hours schedule is this
      // layer's business. `markAlerted` only runs when a notification actually went out, so the
      // cooldown is never consumed by an alert that was suppressed by the schedule.
      if (r.wouldAlert && inActiveWindow(camera) && !shouldHold(camera, now, 'sound')) {
        analyser.markAlerted(now);
        fireDetectionAlert(camera, ALERT.SOUND, `+${Math.round(r.over)} dB over ambient`, { snapshotPath: path }).catch(() => {});
      }
    }

    proc.stdout.on('data', (chunk) => {
      // #369: "a stdout byte arrived", from performance.now() directly, once per event, before the #373 receipt
      // (see motionDetector.js for why it is not rx.mono).
      entry.lastDataMono = performance.now();
      // #373: the receipt time, once per 'data' event (see motionDetector.js). #447: also the minute every
      // window of this event is filed under in activity_samples.
      const rx = obs.receipt();
      pcm = pcm.length ? Buffer.concat([pcm, chunk]) : chunk;
      while (pcm.length >= WIN_BYTES) {
        const win = pcm.subarray(0, WIN_BYTES);
        pcm = pcm.subarray(WIN_BYTES);
        let sumSq = 0;
        for (let i = 0; i < WIN_BYTES; i += 2) {
          const s = win.readInt16LE(i);
          sumSq += s * s;
        }
        const rms = Math.sqrt(sumSq / WIN_SAMPLES);
        // dBFS: 0 dB = full scale (32768). True digital silence (rms 0) -> -Infinity, which handleReading
        // records as a quiet reading at the ambient (#453).
        const level = rms > 0 ? 20 * Math.log10(rms / 32768) : -Infinity;
        handleReading(level, rx.wall);
        // #373: one observation per window, AFTER its decision handler returned (R1-F8). It runs for every
        // window, silent ones included, whatever handleReading did with it — and a silent window counts as
        // SAMPLED but not ANALYSED coverage (C5). ANALYSED is the observation clock's own sense (it had a
        // measurable loudness); #453 left it alone on purpose, so the `[obs]` line's `silent=` and `cover=`
        // mean what KNOWN-ISSUES.md documents even though the window is now recorded as quiet.
        obs.onSample(win, rx.mono, rx.wall, { analysed: Number.isFinite(level) });
      }
    });

    // #373: records to the observation clock, errors to the log as before (ffmpegSideChannel.js).
    const router = createStderrRouter({
      taps: TAPS.taps,
      forward: (line) => logger.raw(`sound:${path}`, line),
      // #369, DIAGNOSIS ONLY: the leg's input tap is `audio` (the ashowinfo before the downmix); its absence is
      // inconclusive, exactly as for motion's `in` tap.
      onRecord: (rec) => {
        if (rec?.tap === 'audio') entry.lastInputRecordMono = performance.now();
        obs.onRecord(rec);
      },
      onConfig: obs.onConfig,
      onParseError: obs.onParseError,
    });
    forwardProcessLines(proc, proc.stderr, (line) => {
      // ffmpeg prints this once it has opened the stream, whether or not it finds audio in it. Node can report the exit
      // before this line; that try then does not count as a strike, and a later one does.
      if (line.includes('Input #0,')) entry.inputOpened = true;
      if (line.trim()) router.line(line);
    });
    // The generation ends on 'close', never 'exit' (R1-F7); see motionDetector.js.
    proc.once('close', (code, signal) => {
      router.end();
      obs.end(entry.stopped ? 'stop' : 'exit', { code, signal });
    });

    proc.on('exit', (code) => {
      const wasTracked = detectors.get(camera.id) === entry;
      if (wasTracked) detectors.delete(camera.id);
      if (entry.stopped || !wasTracked) return;
      // #553: checked FIRST, and NOT a no-microphone strike. A 126/127 at once means ffmpeg (or the switch to the
      // media user) could not run at all; counting it as a strike would stop sound detection after 3 tries with "does
      // this camera have a microphone?", the wrong diagnosis, and it would not come back when the program is fixed.
      // It neither adds a strike nor resets them. A real ffmpeg on a camera with no audio track exits 1, and ffmpeg
      // can in principle return a raw error code that looks like 126/127 (processGuards.js says so), so a rare such
      // exit may be read as an exec failure here; the no-microphone rule below sees the exits it always saw.
      const next = execBackoff.exited(code);
      if (next.execFailed) {
        if (next.log) logger.error(`[sound:${path}] ${describeExecFailure('ffmpeg', next)}`);
        pendingRestarts.set(camera.id, setTimeout(() => {
          pendingRestarts.delete(camera.id);
          if (!entry.stopped && !detectors.has(camera.id)) launch().catch(() => {});
        }, next.delayMs));
        return;
      }
      if (entry.watchdogKill) {
        // #369: a kill by the detector watchdog is NEVER a no-microphone strike, and it resets the count the way
        // any exit of a long-lived process does: the lever only kills an entry at least MIN_KILL_AGE_MS old on
        // the MONOTONIC clock, i.e. not a quick exit. Checked BEFORE the rule below because that rule reads the
        // WALL clock: a backward clock step makes `Date.now() - startedAt` small or negative, so without this a
        // stalled leg killed three times could be declared "no microphone" and stopped for good (Astra R2).
        noAudioStrikes = 0;
      } else if (!sawReading && !entry.pathReady && !entry.inputOpened) {
        // #1375: neither MediaMTX nor ffmpeg found a stream to read, so this exit says nothing about a microphone.
        // It neither adds a strike nor clears the count.
      } else if (!sawReading && Date.now() - startedAt < 10000) {
        // A quick exit with no readings ever = almost certainly no audio track on this camera. A digitally
        // silent window IS a reading (#453): a muted or gated microphone delivers real zero bytes, so its quick
        // exits are ordinary reconnects, never a strike. Only a leg that delivered no complete window strikes.
        noAudioStrikes += 1;
        if (noAudioStrikes >= NO_AUDIO_MAX_STRIKES) {
          logger.error(`[sound:${path}] no audio readings after ${noAudioStrikes} tries — does this camera have a microphone? Sound detection stopped.`);
          return;
        }
      } else {
        noAudioStrikes = 0;
      }
      // #369: a watchdog kill is a recovery, logged at INFO, keeping "restarting in 5s" (see motionDetector.js).
      if (entry.watchdogKill) logger.info(`[sound:${path}] stopped by the detector watchdog (no audio data), restarting in 5s`);
      else if (code === 0) logger.raw(`sound:${path}`, 'stream ended, reconnecting');
      else logger.error(`[sound:${path}] exited (code ${code}), restarting in 5s`);
      pendingRestarts.set(camera.id, setTimeout(() => {
        pendingRestarts.delete(camera.id);
        if (!entry.stopped && !detectors.has(camera.id)) launch().catch(() => {});
      }, RESTART_DELAY_MS));
    });
  }

  launch().catch(() => {});
}

export function stopSoundDetector(cameraId) {
  // FIRST, before the early return: a camera in the 5s restart gap has no entry but does have a
  // relaunch armed, and stop() used to return without cancelling it (#253).
  cancelPendingRestart(cameraId);
  starting.delete(cameraId); // and a start still waiting for the old process gives up (#1365)

  // With nothing of our own to stop, an earlier stop may still be waiting for its process to exit: wait for it too.
  const entry = detectors.get(cameraId);
  if (!entry) return stopping.get(cameraId) ?? Promise.resolve();
  entry.stopped = true;
  detectors.delete(cameraId);
  if (!entry.proc) return stopping.get(cameraId) ?? Promise.resolve();
  const gone = new Promise((resolve) => {
    let resolved = false;
    const done = () => {
      if (!resolved) {
        resolved = true;
        resolve();
      }
    };
    // See stopTranscoder for the full reasoning: a process that never spawned must not be killed
    // directly (on Linux that signals the whole process group — see killIfSpawned in processGuards.js),
    // and it emits 'error'/'close' but never 'exit', so waiting on 'exit' alone stalls for the whole timeout.
    // #553: an undelivered SIGTERM (EPERM) arrives on 'error' too and is NOT "gone": only 'exit' or the fallback end it.
    const kill = (sig) => killIfSpawned(entry.proc, sig);
    entry.proc.once('exit', done);
    entry.proc.once('error', (err) => { if (!isKillError(err)) done(); });
    kill('SIGTERM');
    setTimeout(() => {
      if (!resolved) {
        kill('SIGKILL');
        done();
      }
    }, FORCE_KILL_TIMEOUT_MS);
  }).then(() => { stopping.delete(cameraId); });
  stopping.set(cameraId, gone);
  return gone;
}

export async function stopAllSoundDetectors() {
  // Union of the four maps: a camera in its restart gap is in pendingRestarts only, and one waiting to start is
  // in `starting` only, so iterating detectors alone would let either launch during shutdown. One in `stopping`
  // only still has a process that has not exited.
  const ids = new Set([...detectors.keys(), ...pendingRestarts.keys(), ...starting.keys(), ...stopping.keys()]);
  await Promise.all([...ids].map(stopSoundDetector));
}
