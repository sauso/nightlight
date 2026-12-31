import { logger } from './logger.js';
import { recordDetectionEvent, saveEventSnapshot, ALERT } from './detectionEvents.js';
import { sendToEach, pushEnabled, getPublicBaseUrl } from './push.js';
import { pushoverEnabled, sendPushover } from './pushover.js';
import { ntfyEnabled, sendNtfy } from './ntfy.js';
import { gotifyEnabled, sendGotify } from './gotify.js';
import { captureSnapshot, fetchHttpSnapshot } from './snapshot.js';
import { enqueueClip } from './clipCapture.js';
import { householdTranslator } from './alertText.js';

// The single downstream shared by every detector — frame-diff motion (motionDetector.js),
// camera-native MQTT motion (mqttClient.js), and audio-loudness sound (soundDetector.js). Whatever
// detected it, the alert looks the same: one detection_events row (the in-app "Recent alerts" list)
// plus a Firebase and/or Pushover push carrying a snapshot. Callers gate on their own
// cooldown/schedule before calling; this just fires. `type` is an ALERT.* constant.

// The word-file keys for each kind of alert (#1282 phase 5; the English is in ../locales/en.json). An unknown type
// (a detector newer than this table) still alerts, as "Alert", rather than throwing.
const WORDING = {
  [ALERT.MOTION]: { body: 'alert.detect.motion_body', suffix: 'alert.detect.motion_suffix' },
  [ALERT.SOUND]: { body: 'alert.detect.sound_body', suffix: 'alert.detect.sound_suffix' },
};
const UNKNOWN_WORDING = { body: 'alert.detect.unknown_body', suffix: 'alert.detect.unknown_suffix' };

const warnedSnapshotFailures = new Set();

// Resolve the alert image: prefer the camera's own HTTP snapshot endpoint when set (instant, no
// keyframe wait), falling back to a one-shot grab off the local MediaMTX stream. Best-effort —
// returns a Buffer or null, and the alert still sends text-only on null.
async function resolveSnapshot(camera, snapshotPath) {
  if (camera.snapshot_url && String(camera.snapshot_url).trim()) {
    let img;
    try {
      img = await fetchHttpSnapshot(camera.snapshot_url);
    } catch {
      // #743: a snapshot failure must not drop the event's push. Log once per camera without
      // including the URL or the error message, either of which may contain credentials.
      if (!warnedSnapshotFailures.has(camera.id)) {
        warnedSnapshotFailures.add(camera.id);
        logger.warn(`[detect] camera snapshot fetch threw for camera ${camera.id}; falling back to stream grab`);
      }
    }
    if (img) return img;
    logger.info(`[detect] camera snapshot URL failed for "${camera.name}" — falling back to stream grab`);
  }
  return captureSnapshot(snapshotPath || camera.mediamtx_path);
}

export async function fireDetectionAlert(camera, type, detail, { snapshotPath = null } = {}) {
  const at = Date.now(); // trigger time the recorded clip centres on
  const w = WORDING[type] || UNKNOWN_WORDING;
  const eventId = recordDetectionEvent(camera.id, camera.name, type, detail);
  logger.info(`[detect] ${type} on "${camera.name}" (${detail})`);

  // If this camera records clips, kick the capture off now (before the snapshot await below) so the
  // post-roll wait overlaps snapshot work. No-op unless detect_record_clips is on. Never throws.
  enqueueClip(camera, eventId, at);

  const firePush = pushEnabled();
  const firePushover = pushoverEnabled();
  const fireNtfy = ntfyEnabled();
  const fireGotify = gotifyEnabled();

  // Capture ONCE and reuse everywhere: the in-app Alerts feed thumbnail plus both push channels.
  // Done even when no push is configured, so the feed stays useful for push-less setups (best-effort).
  const image = await resolveSnapshot(camera, snapshotPath);
  if (image) {
    if (eventId) saveEventSnapshot(eventId, image);
  } else {
    logger.info(`[detect] no snapshot for "${camera.name}" (grab failed/timed out) — feed/alert without image`);
  }

  if (!firePush && !firePushover && !fireNtfy && !fireGotify) return;

  // Stamp the sending server onto the deep link (?server=…) so tapping an alert opens THIS server in
  // the app even if it was last showing a different one. Omitted until a registering app has taught
  // us our public URL, in which case it degrades to the plain nightlight://camera/:id (open in place).
  // Shared by every channel that carries a tap action.
  const server = getPublicBaseUrl();
  const deepLink = server
    ? `nightlight://camera/${camera.id}?server=${encodeURIComponent(server)}`
    : `nightlight://camera/${camera.id}`;

  if (firePush) {
    logger.info(`[detect] sending Firebase alert for "${camera.name}"`);
    // Worded per device, in each person's language (lib/push.js). The app's push is titled with the camera's name
    // alone, as before: the name is the person's own text and is never translated.
    sendToEach((t) => ({ title: camera.name, body: t(w.body) }), { cameraId: camera.id, type }, image).catch(() => {});
  }

  // Pushover, ntfy and Gotify: one shared destination each, so one text in the household language (lib/alertText.js).
  const ht = householdTranslator();
  const title = ht('alert.detect.title', { camera: camera.name, suffix: ht(w.suffix) });
  const body = ht(w.body);
  if (firePushover) {
    logger.info(`[detect] sending Pushover alert for "${camera.name}"`);
    sendPushover({ title, message: body, url: deepLink, urlTitle: ht('alert.common.link_title'), image })
      .catch((e) => logger.error(`[pushover] alert failed for "${camera.name}": ${e.message}`));
  }
  if (fireNtfy) {
    logger.info(`[detect] sending ntfy alert for "${camera.name}"`);
    sendNtfy({ title, message: body, click: deepLink, image, priority: 4 })
      .catch((e) => logger.error(`[ntfy] alert failed for "${camera.name}": ${e.message}`));
  }
  if (fireGotify) {
    logger.info(`[detect] sending Gotify alert for "${camera.name}"`);
    sendGotify({ title, message: body, click: deepLink })
      .catch((e) => logger.error(`[gotify] alert failed for "${camera.name}": ${e.message}`));
  }
}
