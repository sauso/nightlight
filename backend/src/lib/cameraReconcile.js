// What index.js reconcileCameraPaths does for ONE camera, at boot and every 5 minutes: bring back a missing MediaMTX path
// and start whatever should be running and is not (main and sub transcoder, motion, ONVIF motion, sound, clip ring).
//
// It lived inline in index.js until #1400, where no test could reach it (index.js spawns MediaMTX at import). Its
// collaborators are injected, as in cameraWatchdogs.js, so a test can change the camera during each await.
//
// ⚠️ THE RULE (#1400): read the row again immediately before every start or stop, with NO await in between. The pass
// used to act on rows read once, before all its awaits, and one camera can hold it for many seconds (a MediaMTX call that
// times out, a transcoder start that probes the stream). A camera disabled, deleted or edited meanwhile was then started
// again from the old row: a disabled camera came back on, or an edited one ran with its old address.
// Why "no await" is enough: every start below claims its slot synchronously (the transcoder's stop epoch #478/#806, the
// detectors' slots #1365), so a disable that lands after the read finds something to stop, and wins.
import db from '../db.js';
import { upsertPath, isPathConfiguredCorrectly } from './mediamtx.js';
import { startTranscoder, isRunning } from './transcoder.js';
import { subConfigured, isSubRunning, startSubStream } from './subStream.js';
import { reconcileMotionLeg } from './motionDetector.js';
import { startOnvifMotion, stopOnvifMotion, isOnvifMotion, onvifMotionWanted } from './onvifMotion.js';
import { startSoundDetector, isSoundDetecting } from './soundDetector.js';
import { reconcileClipRing } from './clipCapture.js';
import { logger } from './logger.js';

const DEFAULT_DEPS = {
  readCamera: (id) => db.prepare('SELECT * FROM cameras WHERE id = ?').get(id),
  upsertPath, isPathConfiguredCorrectly,
  startTranscoder, isRunning,
  subConfigured, isSubRunning, startSubStream,
  reconcileMotionLeg,
  startOnvifMotion, stopOnvifMotion, isOnvifMotion, onvifMotionWanted,
  startSoundDetector, isSoundDetecting,
  reconcileClipRing,
};

// One pass over every camera, in order. Each camera has its own catch: the loop used to share one try in index.js, so a
// camera that threw (MediaMTX refusing its path, say) skipped every camera after it, on all ten retries and again on
// each 5-minute pass. Failures are returned, not swallowed: index.js decides whether to retry and what to log.
// Only the id is handed on: the rest of a row may be out of date by the time the loop gets to it (#1400).
export async function reconcileCameras(cameras, reconcile = reconcileCamera) {
  let fixed = 0;
  const failed = [];
  for (const { id, name } of cameras) {
    try {
      if (await reconcile(id)) fixed++;
    } catch (error) {
      failed.push({ name, error });
    }
  }
  return { fixed, failed };
}

// Returns true when the camera's MediaMTX path had to be written. Rejects when MediaMTX refuses the write (it may still be
// starting up): index.js then retries the whole pass,
// which leaves healthy cameras alone.
export async function reconcileCamera(id, overrides = {}) {
  const {
    readCamera, upsertPath, isPathConfiguredCorrectly, startTranscoder, isRunning, subConfigured, isSubRunning, startSubStream,
    reconcileMotionLeg, startOnvifMotion, stopOnvifMotion, isOnvifMotion, onvifMotionWanted, startSoundDetector, isSoundDetecting,
    reconcileClipRing,
  } = { ...DEFAULT_DEPS, ...overrides };
  // The row as it is NOW, or null when nothing may be started for it. Disabled cameras are deliberately off: that is what
  // keeps them off across an app restart, since this runs on boot. Their legs are stopped by the disable itself.
  const enabledRow = () => {
    const row = readCamera(id);
    return row && !row.disabled ? row : null;
  };
  let fixed = false;

  let cam = enabledRow();
  if (!cam) return fixed;
  // Every config write makes MediaMTX reload the path, which disconnects whatever publishes to it, so only write when the
  // path is missing or wrong. `=== false`, never `!`: null means MediaMTX did not answer in time, and a write we give up
  // on can still land and drop a publisher that was working (#451; see isPathConfiguredCorrectly). An unknown path is left
  // alone and asked about again on the next pass, 5 minutes later.
  if ((await isPathConfiguredCorrectly(cam.mediamtx_path)) === false) {
    if (!(cam = enabledRow())) return fixed;
    // A disable or delete that lands during this write leaves the path entry behind. Harmless, and deliberately not
    // removed: with no transcoder nothing publishes to it, and a delete here could take away the path of a camera that
    // was enabled again in the meantime.
    await upsertPath(cam.mediamtx_path);
    fixed = true;
  }

  if (!(cam = enabledRow())) return fixed;
  if (!isRunning(cam.id)) {
    await startTranscoder(cam.id, cam.rtsp_url, cam.mediamtx_path, cam.name);
  }

  // Keep the optional low-quality sub-stream (adaptive quality) alive the same way.
  if (!(cam = enabledRow())) return fixed;
  if (subConfigured(cam) && !isSubRunning(cam.id)) {
    await startSubStream(cam);
  }

  // Keep the pixel-diff leg alive (reads the stream above). It runs to ALERT for frame-diff cameras, or ACTIVITY-ONLY for
  // child-assigned cameras whose alerts come from MQTT (sleep tracking's motion signal): motionLegWanted() decides and
  // startMotionDetector picks the mode. motionLegWanted() also gates the activity-only leg on the sleep window: it starts
  // 3 h before the window opens and is torn down 3 h after it closes (the inference's own lookbehind and lookahead, #353).
  // The alert leg is 24/7 and never hits the stop branch.
  if (!(cam = enabledRow())) return fixed;
  await reconcileMotionLeg(cam);

  // Keep the ONVIF motion subscription alive for cameras on the 'onvif' source (peer to the pixel-diff leg; the camera
  // reports motion over its Event service). Tear one down if the camera has since switched away from ONVIF.
  if (!(cam = enabledRow())) return fixed;
  if (onvifMotionWanted(cam) && !isOnvifMotion(cam.id)) {
    await startOnvifMotion(cam).catch((e) => logger.error(`[onvif-motion] start failed: ${e.message}`));
  } else if (!onvifMotionWanted(cam) && isOnvifMotion(cam.id)) {
    await stopOnvifMotion(cam.id).catch(() => {});
  }

  // Keep the optional sound detector alive the same way (audio-only leg off the same stream).
  if (!(cam = enabledRow())) return fixed;
  if (cam.detect_sound_enabled && !isSoundDetecting(cam.id)) {
    await startSoundDetector(cam).catch((e) => logger.error(`[sound] start failed: ${e.message}`));
  }

  // Keep the clip/recording ring in step (its own leg off the same path). reconcileClipRing has BOTH directions: until
  // issue #387 this pass only had the start half, so a camera that stopped wanting the ring for a reason nothing else
  // caught (unassigned, its child deleted) kept its segmenter, and its ffmpeg, running indefinitely.
  if (!(cam = enabledRow())) return fixed;
  reconcileClipRing(cam);
  return fixed;
}
