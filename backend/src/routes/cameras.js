import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { readFileSync } from 'fs';
import { join as joinPath } from 'path';
import { serveMediaFile } from '../lib/mediaFiles.js';
import { v4 as uuid } from 'uuid';
import db from '../db.js';
import { requireAuth, requireAdmin, requireAuthQueryOrHeader, isAdminRequest, isTvRequest } from '../middleware/auth.js';
import { upsertPath, removePath, getPathStatus, toPathName, hlsPathName } from '../lib/mediamtx.js';
import { startTranscoder, stopTranscoder } from '../lib/transcoder.js';
import { recordCameraEvent, insertCameraEvent, pruneCameraEvents, EVENT } from '../lib/cameraEvents.js';
import { actorOf } from '../lib/actor.js';
import { noteSilence, sendLongSilenceNotice } from '../lib/silences.js';
import { startSubStream, stopSubStream, subConfigured } from '../lib/subStream.js';
import { startMotionDetector, stopMotionDetector, motionLegWanted, forgetMotionAlert } from '../lib/motionDetector.js';
import { startOnvifMotion, stopOnvifMotion, onvifMotionWanted, forgetOnvifAlert } from '../lib/onvifMotion.js';
import { startSoundDetector, stopSoundDetector } from '../lib/soundDetector.js';
import { forgetObservationClocks } from '../lib/observationClock.js';
import { startClipCapture, stopClipCapture, isClipCapturing, reconcileClipRing } from '../lib/clipCapture.js';
import { transitionSnapshotPath } from '../lib/bedTransitions.js';
import {
  getRecentDetectionEvents,
  clearDetectionEvents,
  getEventSnapshotFile,
  getEventClipFile,
  deleteClipForEvent,
  getClips,
  getProtectedClips,
  isProtectedEvent,
  setEventProtected,
} from '../lib/detectionEvents.js';
import { listProtectedWakeClips } from '../lib/recordings.js';
import { verifyTalkCreds, talkConfigured, verifyBackchannel } from '../lib/twoWayAudio.js';
import { getReading, subscribeAllCameraTopics, refreshMqttConnection, forgetMqttMotionAlert } from '../lib/mqttClient.js';
import { probeOnvifCamera, ptzNudge, ptzRelativeStep, probePtzRelativeSupport, rebootCamera } from '../lib/onvif.js';
import { validateRtspStream, probeRtspDetailed, ffprobeVersion } from '../lib/rtspProbe.js';
import { grabLiveFrame } from '../lib/snapshot.js';
import { logger } from '../lib/logger.js';
import { startRecording, stopRecording, recordingState, getOndemandSettings, isRecording } from '../lib/recordings.js';
import { stripUrlPassword, urlHasPassword, resolveUrlPassword, scrubSecrets, findCredentialLeak, decodeUrlCredential } from '../lib/urlCredentials.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { sendError, sendDetailError, sendCaught, CatalogueError, apiErrorBody, detailOf } from '../lib/apiError.js';
import { errorText } from '../lib/errorCatalogue.js';
import { clearStalePrimaryPointers, primaryCameraRowFor } from '../lib/primaryCamera.js';
// For the reorder guard (#675). Not a new import cycle: this file already reaches sleepAnalysis.js through
// recordingReadiness.js and clipCapture.js, and sleepAnalysis.js imports no route.
import { childTracksSleep } from '../lib/sleepAnalysis.js';
import { purgeCamera, preflightCameraPurge, purgeFailureReason } from '../lib/entityPurge.js';
import { recordingReadiness } from '../lib/recordingReadiness.js';
import { createScanManager } from '../lib/cameraDiscovery.js';
import { NLCAM_SOURCE, NLCAM_PORT, GROUPS, isNightlightHost, cameraHost, cameraLogin, readHealth, readCapabilities, parseGroups, usesApiClimate } from '../lib/nightlightCamera.js';
import { liveSensors, retryCameraSensors } from '../lib/cameraSensors.js';
import { usesEsphomeClimate, esphomeClimateReading, climateEntityUsable, climateOff, CLIMATE_CLASS } from '../lib/climateSource.js';
import { getEsphomeLive, getClimateEntity, listClimateEntities } from '../lib/esphomeManager.js';

const router = Router();

// Is this child_id acceptable to store on a camera? Falsy means "no child" and is always fine (null / ''
// unassigns). Anything else must be the id of a child that exists NOW. A non-string (a number, an object)
// is never a child id, and is rejected here rather than handed to SQLite, whose binding of an object throws.
function childExists(child_id) {
  if (!child_id) return true;
  if (typeof child_id !== 'string') return false;
  return !!db.prepare('SELECT id FROM children WHERE id = ?').get(child_id);
}

// App version for the camera report (read once). Best-effort — matches routes/diagnostics.js.
let appVersion = 'unknown';
try {
  const url = new URL('../../package.json', import.meta.url);
  appVersion = JSON.parse(readFileSync(url, 'utf8')).version;
} catch { /* leave as unknown */ }

// Alert snapshot image — any authenticated user. Registered BEFORE the router-wide requireAuth
// so it can accept a ?token= query param: an <img> can't attach an Authorization header (same
// reason HLS uses query-token auth). The literal "/alerts/" prefix keeps it clear of the /:id
// routes further down.
router.get('/alerts/:id/snapshot', requireAuthQueryOrHeader, (req, res) => {
  const file = getEventSnapshotFile(req.params.id);
  // Only while its alert row exists, for the same reason as the bed-transition frame below (#719 review).
  if (!file || !db.prepare('SELECT 1 FROM detection_events WHERE id = ?').get(Number(req.params.id))) {
    return sendError(res, 404, 'camera.no_alert_snapshot');
  }
  // { root, path } form: Express jails the send under root and rejects any `..`, on top of the
  // integer-only id validation upstream (belt-and-suspenders against path traversal).
  res.sendFile(file.path, { root: file.root, dotfiles: 'deny' }); // app-only: an alert snapshot, in private/
});

// The frame captured at one bed transition. Query-token auth like the alert snapshot above, for the
// same reason: an <img> cannot attach an Authorization header. These are diagnostic stills behind the
// morning review — see lib/bedTransitions.js for why they are collected at all.
router.get('/bed-transitions/:id/snapshot', requireAuthQueryOrHeader, (req, res) => {
  const file = transitionSnapshotPath(req.params.id);
  // Served only while its transition row exists (#719 review). The file is named by the id alone, so a frame
  // left behind by any route (a capture that finished after its child or camera was removed, a pre-fix
  // orphan) would otherwise stay viewable by any signed-in user for good.
  if (!file || !db.prepare('SELECT 1 FROM bed_transitions WHERE id = ?').get(Number(req.params.id))) {
    return sendError(res, 404, 'camera.no_transition_frame');
  }
  // transitionSnapshotPath coerces the id to a positive integer and builds the path itself, so nothing
  // user-supplied reaches the filesystem; sendFile's dotfile guard is the second layer.
  res.sendFile(file, { dotfiles: 'deny' }); // app-only: a bed-transition frame, in private/
});

// Recorded clip for an alert — same query-token auth as the snapshot above (a <video> element
// fetches the URL itself and can't attach an Authorization header). serveMediaFile honours Range
// requests, so seeking/scrubbing works. 404 until the clip is 'ready'.
router.get('/alerts/:id/clip', requireAuthQueryOrHeader, (req, res) => {
  const file = getEventClipFile(req.params.id);
  if (!file) return sendError(res, 404, 'camera.no_alert_clip');
  // The clip was written by ffmpeg, which may run as another user (#553): it is opened once, checked (not a link, one
  // name, a regular file) and served from that same descriptor, not by path (lib/mediaFiles.js).
  serveMediaFile(req, res, joinPath(file.root, file.path), { contentType: 'video/mp4', root: file.root });
});

// Live still frame — the backdrop for the bed-zone picker. Query-token auth so an <img> can load it
// (same reason as the alert snapshot). Prefers the camera's HTTP snapshot URL, else grabs one frame
// off the local MediaMTX stream. Registered before requireAuth; the literal "snapshot" segment keeps
// it clear of the other /:id routes.
//
// Single-flight per camera (#552): every viewer can call this, so requests for a camera whose grab is
// already under way share that grab instead of each starting an ffmpeg. See grabLiveFrame in
// lib/snapshot.js for why the flight is held until the ffmpeg has EXITED, and why there is no global cap.
router.get('/:id/snapshot', requireAuthQueryOrHeader, asyncHandler(async (req, res) => {
  const cam = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!cam) return sendError(res, 404, 'camera.not_found');
  const img = await grabLiveFrame(cam);
  if (!img) return sendError(res, 503, 'camera.frame_unavailable');
  res.set('Content-Type', 'image/jpeg');
  res.set('Cache-Control', 'no-store');
  res.send(img);
}));

router.use(requireAuth);

// A single scan is shared server-wide; this limit also bounds requests from one admin (#945).
const discoveryLimiter = rateLimit({ windowMs: 60_000, limit: 5, standardHeaders: true,
  legacyHeaders: false, keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${req.user.id}`,
  message: apiErrorBody('camera.search_limited') });
// rtsp_host is a public API field derived from the saved URL, not a database column (#945).
export function existingCameraHostsForDiscovery() {
  return new Set(db.prepare('SELECT rtsp_url FROM cameras').all()
    .map((row) => parseRtspComponents(row.rtsp_url)?.host).filter(Boolean));
}
let discoveryScans = createScanManager({ existingHosts: existingCameraHostsForDiscovery });
// Route tests inject a scan manager without opening multicast sockets.
export function setCameraDiscoveryScansForTest(scans) { discoveryScans = scans; }
router.post('/discover', requireAdmin, discoveryLimiter, (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json(discoveryScans.start());
});
router.get('/discover/:scanId', requireAdmin, (req, res) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.scanId)) {
    return sendError(res, 404, 'camera.search_not_found');
  }
  const scan = discoveryScans.get(req.params.scanId);
  if (!scan) return sendError(res, 404, 'camera.search_not_found');
  res.set('Cache-Control', 'private, no-store');
  res.json({ done: scan.done, candidates: scan.candidates, sourceErrors: scan.sourceErrors, endsAt: scan.endsAt });
});

function isValidRtsp(url) {
  return typeof url === 'string' && /^rtsps?:\/\/.+/i.test(url.trim());
}

// The credential parts live in the UI as separate fields (IP / port / path / username /
// password) and only get combined into the rtsp:// URL that FFmpeg uses here on the server -
// so the password never appears in a visible URL field. assembleRtspUrl builds the URL;
// parseRtspComponents splits an existing one back into fields for the edit form.
function assembleRtspUrl({ host, port, path, username, password }) {
  const h = String(host || '').trim();
  if (!h) return null;
  const p = String(port || '').trim() || '554';
  let pathPart = String(path || '').trim();
  if (pathPart && !pathPart.startsWith('/')) pathPart = `/${pathPart}`;
  const cred = username ? `${encodeURIComponent(username)}:${encodeURIComponent(password || '')}@` : '';
  return `rtsp://${cred}${h}:${p}${pathPart}`;
}
function parseRtspComponents(url) {
  try {
    const u = new URL(url);
    return {
      host: u.hostname,
      port: u.port || '554',
      path: (u.pathname || '') + (u.search || ''),
      username: u.username ? decodeUrlCredential(u.username) : '',
      password: u.password ? decodeUrlCredential(u.password) : '',
    };
  } catch {
    return null;
  }
}

// Sanitized camera for API responses: never leaks the password or the credentialed URL.
// Admins additionally get the address broken into fields (for the edit form) plus a
// credential-free display URL and a flag for whether a password is set. ONVIF credentials
// (used server-side for PTZ) are always stripped.
// The bed zone is stored as a JSON string — a LIST of rectangles [{x,y,w,h}, ...] in 0..1 frame
// fractions (null/empty = whole frame). Multiple rectangles let a bed on a diagonal be covered by a
// few boxes. A legacy single-object `{x,y,w,h}` still reads correctly (treated as a one-item list).
// Parse leniently for output; null on anything malformed.
function parseZone(raw) {
  if (!raw) return null;
  try {
    const z = JSON.parse(raw);
    const rects = (Array.isArray(z) ? z : [z]).filter(
      (r) => r && ['x', 'y', 'w', 'h'].every((k) => typeof r[k] === 'number')
    );
    return rects.length ? rects : null;
  } catch {
    /* fall through */
  }
  return null;
}

// Validate + clamp a zone (single rect or a list) from the client into a storable JSON list string
// (or null = whole frame). Degenerate rectangles are dropped.
function serializeZone(z) {
  if (!z) return null;
  const rects = Array.isArray(z) ? z : [z];
  const clean = [];
  for (const r of rects) {
    const nums = ['x', 'y', 'w', 'h'].map((k) => Number(r?.[k]));
    if (nums.some((n) => !Number.isFinite(n))) continue;
    const [x, y, w, h] = nums.map((n) => Math.min(1, Math.max(0, n)));
    if (w <= 0.02 || h <= 0.02) continue;
    clean.push({ x, y, w, h });
  }
  return clean.length ? JSON.stringify(clean) : null;
}

function publicCamera(cam, isAdmin) {
  const recState = recordingState(cam.id);
  // snapshot_url can carry Basic-auth creds, so keep it admin-only (like the RTSP/ONVIF secrets).
  const { rtsp_url, onvif_username, onvif_password, talk_username, talk_password, sub_rtsp_url, snapshot_url, ...rest } = cam;
  // talk_configured / has_sub (safe for everyone) drive the tile's talk button + quality selector.
  const base = {
    ...rest,
    talk_configured: talkConfigured(cam),
    has_sub: !!(sub_rtsp_url && sub_rtsp_url.trim()),
    // Can we power-cycle this camera over ONVIF (Device SystemReboot)? True only for ONVIF-added
    // cameras with a stored device endpoint — drives whether the tile shows a "Restart camera" button.
    reboot_capable: !!(cam.onvif_capable && cam.onvif_device_url),
    // Parse the bed zone (stored as a JSON string) into an object for the client.
    detect_zone: parseZone(cam.detect_zone),
    // On-demand recording state, so the tile can show Record vs a running Stop after a reload or on a
    // second device. `can_record` is false while the ring isn't up (camera offline / feature off), which
    // is exactly when Start would be rejected — so the button can disable itself instead of failing.
    can_record: getOndemandSettings().enabled && isClipCapturing(cam.id) && !cam.disabled,
    // Mapped field by field, NOT spread: recordingState carries its own `id` (the recording's), which
    // spreading would silently overwrite the camera's `id` for exactly as long as a recording runs.
    recording: recState.recording,
    recording_id: recState.id ?? null,
    recording_elapsed_s: recState.elapsed_s ?? 0,
    // Who set the CURRENT silence (#552), for the tile's "Muted until 21:30 by …". Forced to null once
    // the silence has run out: the stored name is left behind when a silence simply expires (only an
    // un-mute clears it), and a name with no silence beside it would say someone is muting a camera
    // that nobody is.
    alerts_snoozed_by: cam.alerts_snoozed_until > Date.now() ? (cam.alerts_snoozed_by ?? null) : null,
  };
  if (!isAdmin) return base;
  const parts = parseRtspComponents(rtsp_url) || {};
  const subParts = sub_rtsp_url ? parseRtspComponents(sub_rtsp_url) || {} : {};
  return {
    ...base,
    rtsp_host: parts.host || '',
    rtsp_port: parts.port || '',
    rtsp_path: parts.path || '',
    rtsp_username: parts.username || '',
    rtsp_has_password: !!parts.password,
    rtsp_display: parts.host ? `rtsp://${parts.host}:${parts.port}${parts.path || ''}` : '',
    // Two-way-audio creds for the edit form: username shown, password never returned (a set flag
    // plus "blank keeps existing" on save, same pattern as the RTSP password).
    talk_username: talk_username || '',
    talk_has_password: !!talk_password,
    // Low-quality sub-stream: only the path is edited (it reuses the main stream's host/creds).
    sub_rtsp_path: subParts.path || '',
    // Camera HTTP snapshot endpoint. ⚠️ THE PASSWORD IS STRIPPED, not merely gated behind admin
    // (issue #271). This used to be returned verbatim while `rtsp_url` and `talk_password` — both also
    // admin-only, both three lines up — were reduced first. Admin-only is a weaker guarantee than
    // not-sent: whatever reaches the browser is in the DOM, in memory, and in any error report or
    // session replay. Same shape as rtsp_display/rtsp_has_password, and `snapshot_password` blank on
    // save keeps the stored one.
    snapshot_url: stripUrlPassword(snapshot_url),
    snapshot_has_password: urlHasPassword(snapshot_url),
  };
}

// ONVIF auto-fill: given a camera's IP + ONVIF credentials, connect and return a
// ready-to-use RTSP URL plus detected codec/resolution, so the admin doesn't hand-type the
// RTSP path. Read-only probe - creates nothing; the normal POST / still does the adding.
router.post('/onvif-probe', requireAdmin, asyncHandler(async (req, res) => {
  const { host, port, username, id } = req.body || {};
  let { password } = req.body || {};
  if (!host || !host.trim()) return sendError(res, 400, 'camera.ip_required');
  // On edit, the password field comes back blank (we never return it). Fall back to the stored
  // credential so re-fetching ONVIF on an existing camera works without re-typing the password.
  if (!password && id) {
    const cam = db.prepare('SELECT rtsp_url, onvif_password FROM cameras WHERE id = ?').get(id);
    password = cam?.onvif_password || parseRtspComponents(cam?.rtsp_url || '')?.password || undefined;
  }
  try {
    // Cap the whole probe so a slow/unresponsive camera can't keep the request open long
    // enough for a reverse proxy in front of us to time out and return its own (bodiless)
    // 502 - which the client can only show as a generic "Request failed". We'd rather always
    // answer with a clear JSON error the UI can surface in the add-camera dialog.
    const result = await Promise.race([
      probeOnvifCamera({ host, port, username, password }),
      new Promise((_, reject) =>
        setTimeout(
          () => reject(Object.assign(new Error(errorText('camera.onvif_probe_timeout')), { catalogueKey: 'camera.onvif_probe_timeout' })),
          18000
        )
      ),
    ]);
    // When the device advertises an audio output, live-verify the ONVIF/RTSP audio backchannel with
    // the entered stream creds — the same test the save path uses to PICK the talk backend. This lets
    // the form tell the two 'yes' cases apart: a camera that plays talk-back over its stream (no
    // separate login — Thingino/Sonoff/most ONVIF) vs. a Hikvision that needs its web (ISAPI) login.
    // Without it the form can't distinguish them and wrongly prompts for a login the save path discards.
    if (result?.backchannel === 'yes') {
      const rtspUrl = assembleRtspUrl({
        host: result.rtspHost, port: result.rtspPort, path: result.rtspPath, username, password,
      });
      result.backchannelVerified = rtspUrl ? await verifyBackchannel(rtspUrl) : false;
    }
    // Is it a Nightlight Camera (its own sensor API on port 8080)? Asked only after the ONVIF probe succeeded, only of a
    // literal private address, and silently: most cameras have nothing there. The ONVIF answer is unchanged in every
    // case; a Nightlight Camera just carries one extra object, validated and filtered by readHealth.
    const nightlight = await readHealth(String(host).trim());
    res.json(nightlight ? { ...result, nightlight_camera: nightlight } : result);
  } catch (err) {
    // Expected failure mode (wrong IP/creds, not an ONVIF camera, timeout). Use 422, NOT a
    // 5xx: a reverse proxy (e.g. Cloudflare) will replace a 5xx from the origin with its own
    // bodiless error page, so the client would only ever see a generic "Request failed (502)"
    // instead of the real reason. A 4xx passes through with our JSON message intact.
    logger.info(`[onvif] probe of ${host} failed: ${err.message}`);
    // Our own timeout sentence is translated by its code; whatever the camera said is shown as it came (sendDetailError).
    if (err.catalogueKey) sendError(res, 422, err.catalogueKey);
    else sendDetailError(res, 422, err.message, 'camera.onvif_probe_failed');
  }
}));

// "Unsupported camera" diagnostic report. When adding a camera fails (ONVIF probe or stream
// validation), the add screen offers to build this — a redacted JSON bundle of exactly what's needed
// to add support for a new camera: the address (no password), what ONVIF returned (or the fault), and
// a full ffprobe stream/codec dump of the main + low streams. The user downloads it and attaches it
// to a GitHub issue. Read-only; creates nothing.
//
// The camera block is an allow-list (host/port/path/user + a has_password flag), same discipline as
// the diagnostics bundle. The ONVIF and stream blocks are NOT — they carry messages produced by
// ffmpeg and by the ONVIF library, whose wording we do not control. Those are credential-redacted
// by their producers and then scrubbed again here before the response is sent.
//
// ⚠️ GHSA-wcgj-6p3c-vr9h: this comment used to say "NEVER includes the password", and the report
// shipped the RTSP password in ffprobe's stderr for two releases. The allow-list was real; it just
// did not cover the two fields that were pasted in wholesale. Redaction is now asserted on the
// assembled report rather than reasoned about per-field.
router.post('/probe-report', requireAdmin, asyncHandler(async (req, res) => {
  const b = req.body || {};
  const host = String(b.host || b.rtsp_host || '').trim();
  const port = String(b.port || b.rtsp_port || '554').trim() || '554';
  const rtspPath = String(b.path || b.rtsp_path || '').trim();
  const subPath = String(b.sub_path || b.sub_rtsp_path || '').trim();
  let username = String(b.username || b.rtsp_username || '').trim();
  // String()-wrapped like every other field here: a JSON body can send a number or an object, and a
  // non-string password silently disabled the literal scrub in scrubSecrets (it type-checks its
  // argument), leaving only the URL pattern.
  let password = String(b.password || b.rtsp_password || '');
  const id = b.id;
  if (!host) return sendError(res, 400, 'camera.report_ip_required');
  // On edit the password comes back blank (never returned); fall back to the stored credentials for
  // whichever field the caller didn't supply, so the probe authenticates like the real camera does.
  if (id && (!username || !password)) {
    const cam = db.prepare('SELECT rtsp_url, onvif_password FROM cameras WHERE id = ?').get(id);
    const parts = parseRtspComponents(cam?.rtsp_url || '') || {};
    if (!username) username = parts.username || '';
    if (!password) password = parts.password || cam?.onvif_password || '';
  }

  const withTimeout = (p, ms, onTimeout) =>
    Promise.race([p, new Promise((resolve) => setTimeout(() => resolve(onTimeout), ms))]);

  // ONVIF: capture the result or the fault/error message — both are useful for adding support.
  let onvif;
  try {
    const r = await withTimeout(
      probeOnvifCamera({ host, port, username, password }),
      18000,
      { __timeout: true }
    );
    onvif = r && r.__timeout ? { ok: false, error: 'ONVIF probe timed out (no response in 18s)' } : { ok: true, ...r };
  } catch (err) {
    onvif = { ok: false, error: err.message || 'ONVIF probe failed' };
  }

  // Full stream/codec dump for the main and (if given) low-quality paths.
  const mainStream = await probeRtspDetailed(assembleRtspUrl({ host, port, path: rtspPath, username, password }));
  const subStream = subPath
    ? await probeRtspDetailed(assembleRtspUrl({ host, port, path: subPath, username, password }))
    : null;

  const report = {
    report: 'nightlight-camera-probe',
    note: 'Camera report for adding support — address, ONVIF result, and stream codecs. Passwords are redacted (shown as ***). Review before sharing.',
    generated_at: new Date().toISOString(),
    app: {
      version: appVersion,
      git_sha: process.env.NIGHTLIGHT_GIT_SHA || null,
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      ffprobe: await ffprobeVersion(),
    },
    camera: {
      rtsp_host: host,
      rtsp_port: port,
      rtsp_path: rtspPath || null,
      sub_rtsp_path: subPath || null,
      rtsp_username: username || null,
      rtsp_has_password: !!password,
      mqtt_topic: (b.mqtt_topic || '').trim() || null,
    },
    onvif,
    stream_main: mainStream,
    stream_low: subStream,
  };

  // ⚠️ `host` and `rtspPath` are unvalidated free text — an operator whose camera will not connect
  // pastes their whole `rtsp://user:pass@host/path` in here, which is exactly the moment this report
  // is offered. That password used to reach the container log, and `routes/diagnostics.js`
  // republishes `server_logs` in the support bundle under a note promising "no passwords or tokens".
  // The redaction now lives in lib/logger.js, at the one choke point every producer goes through —
  // fixing it here only would have left lib/onvif.js logging the same string on the next line.
  logger.info(`[camera-report] built for ${host}:${port}${rtspPath} (onvif ${onvif.ok ? 'ok' : 'failed'}, main ${mainStream.ok ? 'ok' : 'failed'})`);

  // Last gate before a file the user is told to publish. `scrubSecrets` is deliberately redundant
  // with the producers' own redaction — see its comment for why one unredacted producer was enough.
  const safe = scrubSecrets(report, password);

  // ...and then CHECK, rather than trust. `scrubSecrets` passes any value it does not recognise
  // through untouched (a class instance, a cross-realm object), so on its own it fails OPEN: a field
  // added later could be published unscrubbed and nothing would say so. This is remediation step 2
  // of GHSA-wcgj-6p3c-vr9h — assert the invariant instead of describing it. The advisory exists
  // because FOUR places described this guarantee and none of them checked.
  const leak = findCredentialLeak(safe, password);
  if (leak) {
    // Fail closed. A report that cannot be proven clean must not be written to a file the user is
    // about to attach to a public issue. 500 (not 4xx) because nothing the caller did is wrong —
    // note a proxy may strip this body (see the Cloudflare note in index.js), which is why the
    // actionable detail goes to the log, not the response.
    logger.error(`[camera-report] REFUSED to send: ${leak}`);
    return sendError(res, 500, 'camera.report_unsafe');
  }
  res.json(safe);
}));

// PTZ control. Any signed-in user can reposition a camera (day-to-day, like reordering) -
// not admin-only. The camera auto-stops a few seconds after a move server-side (runaway
// failsafe in ptzContinuousMove); the client also calls /stop on release.
// Returns { cam, conn } for a PTZ-capable camera, or null after having sent the error response.
function ptzConnForCamera(id, res) {
  const cam = db.prepare('SELECT * FROM cameras WHERE id = ?').get(id);
  if (!cam) {
    sendError(res, 404, 'camera.not_found');
    return null;
  }
  if (!cam.ptz_supported || !cam.onvif_device_url) {
    sendError(res, 400, 'camera.ptz_unsupported');
    return null;
  }
  try {
    const u = new URL(cam.onvif_device_url);
    return {
      cam,
      conn: {
        host: u.hostname,
        port: u.port || 80,
        username: cam.onvif_username,
        password: cam.onvif_password,
        profileToken: cam.onvif_profile_token,
      },
    };
  } catch {
    sendError(res, 500, 'camera.onvif_address_invalid');
    return null;
  }
}

// --- On-demand recording (the tile's Record button) ---
// Any signed-in user can record; this is a household app and capturing a moment isn't an admin action
// (owner decision 2026-10-10: stays open to caregivers; deleting a recording is admin-only).
// Both routes are idempotent by design (see lib/recordings.js): a second Start returns the in-progress
// state, and a Stop with nothing running is a no-op — so a double-tap or a retried request is harmless.

router.post('/:id/record/start', (req, res) => {
  const cam = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!cam) return sendError(res, 404, 'camera.not_found');
  try {
    res.json(startRecording(cam, req.user?.id ?? null));
  } catch (err) {
    // 4xx, not 5xx: these are all actionable user-facing conditions (feature off, camera offline,
    // disk full), and a reverse proxy would strip the message off a 5xx (see the onvif-probe note).
    if (err instanceof CatalogueError) sendCaught(res, 409, err);
    else sendDetailError(res, 409, err.message, 'camera.recording_start_failed');
  }
});

router.post('/:id/record/stop', asyncHandler(async (req, res) => {
  const cam = db.prepare('SELECT id FROM cameras WHERE id = ?').get(req.params.id);
  if (!cam) return sendError(res, 404, 'camera.not_found');
  // Resolves once the clip has been cut, so the client can refresh and see the new recording.
  const id = await stopRecording(req.params.id);
  res.json({ ok: true, recording_id: id });
}));

// One fixed-distance step per call, so each press of a D-pad arrow travels a consistent amount. The
// client sends one per tap and repeats while a button is held. Prefer ONVIF RelativeMove (the camera
// moves a set distance and stops itself — deterministic) when the camera supports it; fall back to
// the continuous start->hold->stop nudge otherwise. Relative support is probed once on first PTZ and
// cached in cameras.ptz_relative (null = unprobed).
router.post('/:id/ptz/nudge', asyncHandler(async (req, res) => {
  const ctx = ptzConnForCamera(req.params.id, res);
  if (!ctx) return;
  const { cam, conn } = ctx;
  const { pan, tilt, zoom } = req.body || {};
  try {
    let relative = cam.ptz_relative;
    if (relative === null || relative === undefined) {
      relative = (await probePtzRelativeSupport(conn)) ? 1 : 0;
      db.prepare('UPDATE cameras SET ptz_relative = ? WHERE id = ?').run(relative, cam.id);
      logger.info(`[ptz] ${cam.name}: RelativeMove support = ${relative ? 'yes' : 'no'} (probed)`);
    }
    if (relative) {
      try {
        const step = db.prepare('SELECT ptz_step FROM settings WHERE id = ?').get('app')?.ptz_step;
        await ptzRelativeStep({ ...conn, pan, tilt, zoom, step });
        return res.json({ ok: true });
      } catch (e) {
        // Advertised but this move failed — fall back to the continuous nudge for THIS call. Left
        // as still-supported (a transient failure shouldn't permanently downgrade the camera).
        logger.info(`[ptz] ${cam.name}: RelativeMove failed (${e.message}); falling back to continuous nudge`);
      }
    }
    await ptzNudge({ ...conn, pan, tilt, zoom });
    res.json({ ok: true });
  } catch (e) {
    logger.info(`[ptz] nudge failed for ${req.params.id}: ${e.message}`);
    sendDetailError(res, 502, e.message, 'camera.ptz_move_failed');
  }
}));

// Force a fresh restart of a camera's server-side stream (main transcoder + sub-stream). Useful when a
// feed has drifted behind live or wedged in a way the watchdog hasn't caught yet — it tears down the
// FFmpeg leg(s) (SIGTERM→SIGKILL) and relaunches, so every viewer reconnects at the live edge. Any
// signed-in user (a recovery action, like a heavier pull-to-refresh that fixes it for everyone; owner
// decision 2026-10-10: stays open to caregivers).
//
// WHO restarted it goes into Camera history (#552). Both outcomes are recorded: a restart that failed may
// still have torn the old stream down, so "someone restarted it and it did not come back" is exactly what
// the history needs to say. The failure row has FIXED text, never e.message: an error from a stream or a
// camera can carry its address (see diagnostics-credential-leak-gate.test.js), and this history goes into
// the support bundle. Best-effort (recordCameraEvent): the restart has already happened and cannot be
// rolled back, so a failed history write must not turn it into an error. A silence is the opposite case.
router.post('/:id/restart', requireAuth, asyncHandler(async (req, res) => {
  // ⚠️ FIRST, before any await (see lib/actor.js): the account can be deleted while this awaits.
  const actor = actorOf(req);
  const cam = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!cam) return sendError(res, 404, 'camera.not_found');
  if (cam.disabled) return sendError(res, 400, 'camera.disabled');
  try {
    await startStreams(cam, '[restart] sub');
    // #1409: deleted while it started. Its history went with it, and a row written now would bring some back for good.
    if (!db.prepare('SELECT 1 FROM cameras WHERE id = ?').get(cam.id)) return sendError(res, 404, 'camera.not_found');
    recordCameraEvent(cam.id, cam.name, EVENT.RESTART, 'stream restarted manually', actor);
    res.json({ ok: true });
  } catch (e) {
    recordCameraEvent(cam.id, cam.name, EVENT.RESTART, 'stream restart failed', actor);
    sendDetailError(res, 502, e.message, 'camera.restart_failed');
  }
}));

// Power-cycle the whole camera over ONVIF (Device SystemReboot). A heavier recovery than /restart —
// it takes the feed offline for ~30-60s — but it clears states a stream restart can't (e.g. a wedged
// on-camera video encoder). Only for ONVIF-added cameras (reboot_capable); the UI hides the button
// otherwise. Any signed-in user, same as /restart (owner decision 2026-10-10: stays open to caregivers).
// Recorded with WHO, on success and on failure, best-effort, exactly as /restart above and for the same
// reasons. A failed reboot is recorded as "requested; the camera did not confirm" because a camera can
// accept SystemReboot and drop the connection before answering, so a failure here does not prove nothing
// happened.
router.post('/:id/reboot', requireAuth, asyncHandler(async (req, res) => {
  // ⚠️ FIRST, before any await (see lib/actor.js).
  const actor = actorOf(req);
  const cam = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!cam) return sendError(res, 404, 'camera.not_found');
  if (!cam.onvif_capable || !cam.onvif_device_url) {
    return sendError(res, 400, 'camera.reboot_unsupported');
  }
  let conn;
  try {
    const u = new URL(cam.onvif_device_url);
    conn = { host: u.hostname, port: u.port || 80, username: cam.onvif_username, password: cam.onvif_password };
  } catch {
    return sendError(res, 500, 'camera.onvif_address_invalid');
  }
  try {
    await rebootCamera(conn);
    recordCameraEvent(cam.id, cam.name, EVENT.RESTART, 'camera reboot requested (ONVIF)', actor);
    res.json({ ok: true });
  } catch (e) {
    logger.info(`[onvif] reboot failed for ${cam.name}: ${e.message}`);
    recordCameraEvent(cam.id, cam.name, EVENT.RESTART, 'camera reboot requested (ONVIF); the camera did not confirm', actor);
    sendDetailError(res, 502, e.message, 'camera.reboot_failed');
  }
}));

// Quick-silence: temporarily mute ALL of this camera's alerts (motion/sound/ONVIF/MQTT) for `minutes`
// from now — for when you're still up as the alert schedule kicks in. minutes=0 clears the mute early.
// Any signed-in user (an operational action, like /restart; owner decision 2026-10-10: stays open to
// caregivers, with the 720-minute cap below as the bound). Enforced in lib/detectSchedule.js.
//
// ⚠️ A SILENCE IS APPLIED ONLY TOGETHER WITH THE HISTORY ROW SAYING WHO APPLIED IT (#552, review finding
// B10, owner decision 2026-10-10). Silencing every alert from a camera is the one action here that can
// hide something from everyone else, so "who did it" is part of the action, not a log line beside it: the
// mute, the name on the tile and the Camera history row are written in ONE transaction, and if the row
// cannot be written nothing is (a 500, the camera stays as it was). Not muting is the safe direction.
// Contrast /restart and /reboot, which have already acted on the camera by the time they record, so
// theirs is best-effort. The username is NOT logged: server logs go into the support bundle.
//
// The same transaction also updates the camera's silence episode (lib/silences.js, #552), which is what the
// long-silence notice counts, so the count moves exactly when the mute does. The notice itself is sent after the
// commit and can neither fail nor undo the silence (sendLongSilenceNotice never throws).
const snoozeStmt = db.prepare('UPDATE cameras SET alerts_snoozed_until = ?, alerts_snoozed_by = ? WHERE id = ?');
router.post('/:id/snooze', requireAuth, (req, res) => {
  const actor = actorOf(req);
  const cam = db.prepare('SELECT id, name, alerts_snoozed_until FROM cameras WHERE id = ?').get(req.params.id);
  if (!cam) return sendError(res, 404, 'camera.not_found');
  const minutes = Math.max(0, Math.min(720, Math.round(Number(req.body?.minutes) || 0)));
  // ONE clock reading for the whole request: the episode compares this `now` with the end it stored for the last
  // silence, so the mute's `until`, the not-muted check and the episode must all see the same instant.
  const now = Date.now();
  const until = minutes > 0 ? now + minutes * 60000 : null;
  // ⚠️ AN UN-MUTE OF A CAMERA THAT IS NOT MUTED WRITES NOTHING (#552, PR #663 review, reproduced: 2,000 such
  // un-mutes pushed another camera's silence row out of Camera history). That history is ONE 2,000-row cap
  // shared by every camera (lib/cameraEvents.js), and this route is open to every signed-in user, so an
  // un-mute that changes nothing must not write a row: otherwise one account could flood the cap and erase
  // the record of who silenced the other cameras. Nothing changes and nothing is recorded; the answer is the
  // same one a real un-mute gives (not muted: no time, no name). "Not muted" includes a silence that has run
  // out: its stored time and name are left as they are, and both readers already treat them as ended
  // (lib/detectSchedule.js compares the time with now; publicCamera nulls the name).
  if (!until && !(cam.alerts_snoozed_until > now)) {
    return res.json({ ok: true, alerts_snoozed_until: null, alerts_snoozed_by: null });
  }
  // An un-mute clears the name with the time: a stored name with no silence beside it is not shown
  // anyway (publicCamera), and leaving it would be a claim about a silence that has ended.
  const by = until ? (actor?.username ?? null) : null;
  try {
    db.transaction(() => {
      snoozeStmt.run(until, by, cam.id);
      insertCameraEvent(cam.id, cam.name, EVENT.SNOOZE, until ? `muted for ${minutes} min` : 'un-muted', actor);
      // Required like the history row: a silence the long-silence notice cannot count is not applied either,
      // otherwise a failing episode write would let silences be chained without the admins ever being told.
      noteSilence(cam.id, now, until);
    })();
  } catch (err) {
    logger.error(`[snooze] "${cam.name}": not applied, its Camera history row or silence record could not be written (${err.message})`);
    return sendError(res, 500, 'camera.alerts_change_failed');
  }
  // After the commit and best-effort: pruning is housekeeping the silence must not depend on. Pinned by
  // who-did-it.test.js ("a silence prunes Camera history back to its cap"). Moving this call INTO the
  // transaction, after the insert, is an equivalent mutant (PR #663 review), deliberately not chased:
  // pruneCameraEvents swallows its own errors, so it cannot roll a silence back, and on success its deletes
  // commit either way. It stays outside so that holds by construction, not by that try/catch.
  pruneCameraEvents();
  // The long-silence notice (#552): after the commit, never throws (see lib/silences.js). Only a mute can make an
  // episode long enough; an un-mute only ever shortens one, so it never sends.
  if (until) sendLongSilenceNotice(cam, actor);
  logger.info(`[snooze] "${cam.name}" alerts ${until ? `muted for ${minutes} min` : 'un-muted'}`);
  // `alerts_snoozed_by` is ADDED to the response; every key an open page already reads is still there.
  res.json({ ok: true, alerts_snoozed_until: until, alerts_snoozed_by: by });
});

// What a TV session gets for each camera (#1237; planning/tv-pairing-design.md §6.4): ONLY what the TV screen reads
// (frontend/src/pages/TvMonitor.jsx and lib/CamerasContext.jsx, read when this was built: the id, the name on the tile,
// the stream path for the two players, `disabled` to leave a switched-off camera out, and `status.ready` /
// `status.unknown` for the Live / Reconnecting / Status unknown line). Built field by field, never from publicCamera:
// the caregiver shape spreads every camera column but the credentials, so it carries the camera's LAN address
// (onvif_device_url), the bed zone, the child it is assigned to, MQTT readings, a Nightlight Camera's sensors and the
// username of whoever muted it, none of which a TV shows and all of which a TV signed in by a stranger (the relay
// attack, the design's §3 row 1) would hand over. A field the TV screen needs later is added here on purpose, and
// tv-session.test.js pins this list independently. No MQTT reading or sensor read is made for a TV either.
async function tvCamera(cam) {
  const status = cam.disabled ? { ready: false } : await getPathStatus(cam.mediamtx_path);
  return {
    id: cam.id,
    name: cam.name,
    mediamtx_path: cam.mediamtx_path,
    disabled: cam.disabled,
    status: status.unknown ? { ready: !!status.ready, unknown: true } : { ready: !!status.ready },
  };
}

router.get('/', asyncHandler(async (req, res) => {
  const cameras = db.prepare('SELECT * FROM cameras ORDER BY sort_order, created_at').all();
  if (isTvRequest(req)) return res.json(await Promise.all(cameras.map(tvCamera)));
  const isAdmin = isAdminRequest(req);
  const withStatus = await Promise.all(
    cameras.map(async (cam) => ({
      ...publicCamera(cam, isAdmin),
      // A disabled camera has no MediaMTX path (it's removed when the camera is disabled), so asking
      // MediaMTX for its status would 404 and spam its log with "ERR [API] path not found" on every
      // poll of this list. It's off by design — report not-ready without querying.
      status: cam.disabled ? { ready: false, tracks: [] } : await getPathStatus(cam.mediamtx_path),
      mqtt: cam.mqtt_topic && !climateOff(cam) ? getReading(cam.mqtt_topic) : null,
      // Only on a camera whose owner switched its own sensors on; from memory, no request to the camera. Additive.
      ...(cam.sensor_source === NLCAM_SOURCE ? { nightlight_sensors: liveSensors(cam.id) } : {}),
      // Only on a camera whose room climate is set to an ESPHome sensor: its current temperature (°C) and humidity (%) from
      // memory, null for a part that is not reporting. The tile shows these in place of the MQTT reading. Additive.
      ...(usesEsphomeClimate(cam) && !usesApiClimate(cam) && !climateOff(cam) ? { climate_esphome: esphomeClimateReading(cam) } : {}),
    }))
  );
  res.json(withStatus);
}));

// Recent detection alerts (motion now, sound later) — the "Recent alerts" list. Any signed-in
// caregiver can see them. Literal path, mounted before /:id so it isn't treated as an :id.
router.get('/alerts', requireAuth, (req, res) => {
  res.json(getRecentDetectionEvents(200));
});

// Clear the whole Recent alerts history (admin only). Mounted before /:id like the GET above.
router.delete('/alerts', requireAuth, requireAdmin, (req, res) => {
  res.json({ cleared: clearDetectionEvents() });
});

// Delete just the recorded clip for one alert. Removes the video file; the alert row + snapshot stay.
// Admin-only (owner decision 2026-10-10, #538): a caregiver can watch and act in the moment but not
// destroy, and a deleted clip cannot be got back. Watching and downloading stay open to every signed-in
// user (GET /alerts/:id/clip above); the automatic retention sweep (lib/clipStorage.js) is not a person
// and is not affected.
router.delete('/alerts/:id/clip', requireAuth, requireAdmin, (req, res) => {
  // #932: single-item deletes require an explicit unprotect; the purge uses the lower-level helper.
  if (isProtectedEvent(req.params.id)) return sendError(res, 409, 'camera.clip_protected');
  const had = deleteClipForEvent(req.params.id);
  if (!had) return sendError(res, 404, 'camera.no_alert_clip');
  res.status(204).end();
});

router.put('/alerts/:id/protected', requireAuth, requireAdmin, (req, res) => {
  if (typeof req.body?.protected !== 'boolean') return sendError(res, 400, 'camera.protected_boolean');
  if (!setEventProtected(req.params.id, req.body.protected)) return sendError(res, 404, 'camera.no_ready_clip');
  res.json({ protected: req.body.protected });
});

// #932: recent lists are capped; this route keeps old protected clips findable without a time limit.
router.get('/clips/protected', requireAuth, requireAdmin, (req, res) => {
  res.json({ alerts: getProtectedClips(), wake: listProtectedWakeClips() });
});

// List every alert that has a playable clip, for the Clip Management screen. Metadata only.
router.get('/clips', requireAuth, (req, res) => {
  res.json(getClips());
});

// Historical temperature/humidity for one camera, for charting on the Child detail page. Any signed-in
// user. `hours` (default 24, capped at 7 days) selects the window; readings are ascending by time so
// the client can plot them directly. Empty array if the camera has no sensor / no samples yet.
router.get('/:id/sensor-history', requireAuth, (req, res) => {
  const hours = Math.min(168, Math.max(1, parseInt(req.query.hours, 10) || 24));
  const rows = db
    .prepare(
      `SELECT created_at AS t, temperature, humidity, simulated FROM sensor_readings
         WHERE camera_id = ? AND created_at >= datetime('now', ?)
         ORDER BY created_at ASC`
    )
    .all(req.params.id, `-${hours} hours`)
    // `simulated` is ADDED (a boolean): a Nightlight Camera's invented bench readings stay on the chart, labelled.
    .map((row) => ({ ...row, simulated: !!row.simulated }));
  res.json({ hours, readings: rows });
});

// A Nightlight Camera's own sensors (lib/nightlightCamera.js). Admin only.
// GET asks the camera now (health and capabilities, 3 s each, silently "not detected" on any failure) and joins what the
// poller holds in memory. Never returns the login.
// /capabilities needs the camera's login, and a camera blocks an address for 5 minutes after 10 wrong logins in a minute
// (code review, 2026-11-20: ten page refreshes with a stale password reached that). So this page sends it at most once a
// minute per camera and login (the answer, or the lack of one, is remembered), and never while the poller already knows
// the login is wrong.
const capabilitiesCache = new Map();
const CAPABILITIES_TTL_MS = 60 * 1000;
async function capabilitiesFor(cam, host, port, live) {
  const login = cameraLogin(cam);
  if (!login || live?.status === 'login_failed') return null;
  // The values themselves, as JSON, compared in memory only (see fingerprint() in lib/cameraSensors.js for why this is
  // not a hash: the 0.50.0 release scan read the hash as password hashing, and the plaintext is already in `cam`).
  const key = JSON.stringify([host, port, login.username, login.password]);
  const hit = capabilitiesCache.get(cam.id);
  if (hit && hit.key === key && Date.now() - hit.at < CAPABILITIES_TTL_MS) return hit.value;
  const value = await readCapabilities(host, login, { port });
  capabilitiesCache.set(cam.id, { key, at: Date.now(), value });
  return value;
}

async function nightlightState(cam) {
  const host = cameraHost(cam);
  const port = cam.sensor_api_port || NLCAM_PORT;
  const enabled = cam.sensor_source === NLCAM_SOURCE;
  const base = { enabled, groups: parseGroups(cam.sensor_groups), device_id: cam.nlcam_device_id || null };
  const live = enabled ? liveSensors(cam.id) : null;
  if (!isNightlightHost(host)) return { ...base, detected: false, reason: 'address', status: live?.status || 'off', readings: live?.metrics || {} };
  const health = await readHealth(host, { port });
  if (!health) return { ...base, detected: false, reason: 'no_answer', status: live?.status || 'off', readings: live?.metrics || {} };
  const capabilities = await capabilitiesFor(cam, host, port, live);
  return {
    ...base, detected: true, device_id: health.device_id, firmware: health.firmware, simulated: health.simulated,
    capabilities, status: live?.status || 'off', readings: live?.metrics || {},
  };
}

router.get('/:id/nightlight', requireAdmin, asyncHandler(async (req, res) => {
  const cam = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!cam) return sendError(res, 404, 'camera.not_found');
  res.json(await nightlightState(cam));
}));

// `enabled` switches the camera's sensors on or off (on re-asks the camera: the server, not the client, decides it is a
// Nightlight Camera and records its id); `groups` sets any of climate/radar/light/pad; `retry` resumes a poll stopped by
// a failed login. A refusal is a 4xx with its message (a proxy hides a 5xx body).
router.put('/:id/nightlight', requireAdmin, asyncHandler(async (req, res) => {
  const cam = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!cam) return sendError(res, 404, 'camera.not_found');
  const { enabled, groups, retry } = req.body || {};
  if (enabled !== undefined && typeof enabled !== 'boolean') return sendError(res, 400, 'camera.enabled_boolean');
  if (retry !== undefined && typeof retry !== 'boolean') return sendError(res, 400, 'camera.retry_boolean');
  if (groups !== undefined && (!groups || typeof groups !== 'object' || Array.isArray(groups)
    || Object.keys(groups).some((key) => !GROUPS.includes(key) || typeof groups[key] !== 'boolean'))) {
    return sendError(res, 400, 'camera.groups_invalid', { params: { groups: GROUPS.join(', ') } });
  }
  if (enabled === true) {
    const host = cameraHost(cam);
    const port = cam.sensor_api_port || NLCAM_PORT;
    const health = isNightlightHost(host) ? await readHealth(host, { port }) : null;
    if (!health) {
      return sendError(res, 422, 'camera.not_nightlight_camera');
    }
    db.prepare('UPDATE cameras SET sensor_source = ?, nlcam_device_id = ?, sensor_api_port = ? WHERE id = ?')
      .run(NLCAM_SOURCE, health.device_id, health.api_port, cam.id);
  } else if (enabled === false) {
    db.prepare('UPDATE cameras SET sensor_source = NULL WHERE id = ?').run(cam.id);
  }
  if (groups) {
    db.prepare('UPDATE cameras SET sensor_groups = ? WHERE id = ?').run(JSON.stringify({ ...parseGroups(cam.sensor_groups), ...groups }), cam.id);
  }
  if (retry) retryCameraSensors(cam.id);
  const fresh = db.prepare('SELECT * FROM cameras WHERE id = ?').get(cam.id);
  const on = fresh?.sensor_source === NLCAM_SOURCE;
  res.json({ enabled: on, groups: parseGroups(fresh?.sensor_groups), status: on ? liveSensors(cam.id).status : 'off' });
}));

// Where this camera's room temperature and humidity come from: its MQTT topic (the default) or ESPHome sensors
// (lib/climateSource.js). Admin only, like the camera's other settings. A camera has ONE source; there is no fallback.
// The sensors offered are the ACTIVE numeric ESPHome sensors whose device class is temperature / humidity and whose unit
// Nightlight can read (°C or °F; %), from any device: ESPHome devices are assigned to a child, a camera is not tied to the
// device's child, and nothing here checks that the sensor is in the camera's room (the same trust as an MQTT topic).
function climateCandidates() {
  const rows = listClimateEntities().filter((e) => climateEntityUsable(e.device_class, e.device_class, e.unit));
  const out = { temperature: [], humidity: [] };
  for (const e of rows) {
    out[e.device_class].push({ id: e.id, name: e.name, device: e.device_name, unit: e.unit, value: getEsphomeLive(e.id)?.value ?? null });
  }
  return out;
}

router.get('/:id/climate', requireAdmin, (req, res) => {
  const cam = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!cam) return sendError(res, 404, 'camera.not_found');
  const candidates = climateCandidates();
  const now = esphomeClimateReading(cam);
  // 'ok' reporting now; 'waiting' chosen and still offered but nothing current (device off, silent or stale); 'missing'
  // the sensor is gone (device or child deleted, sensor retired, or its class/unit changed). null = none chosen.
  const state = (kind, id) => (!Number.isInteger(id) ? null
    : !candidates[kind].some((e) => e.id === id) ? 'missing' : now[kind] === null ? 'waiting' : 'ok');
  res.json({
    temperature_entity: cam.climate_esphome_temp ?? null,
    humidity_entity: cam.climate_esphome_humidity ?? null,
    candidates,
    now,
    status: { temperature: state('temperature', cam.climate_esphome_temp), humidity: state('humidity', cam.climate_esphome_humidity) },
    // A Nightlight Camera with its own climate switch on wins over both (lib/nightlightCamera.js usesApiClimate).
    overridden_by_nightlight_camera: !!usesApiClimate(cam),
    has_mqtt_topic: !!cam.mqtt_topic,
    // The topic itself, for the same screen's MQTT field (it is already in every camera answer, so nothing new is exposed).
    mqtt_topic: cam.mqtt_topic || '',
    // Room climate switched off for this camera (MQTT and ESPHome both); the topic and sensors above are kept.
    off: cam.climate_off === 1,
  });
});

// `temperature_entity` / `humidity_entity`: an ESPHome sensor id to use, null to stop using ESPHome for that reading,
// absent to leave it alone. Both null puts the camera back on its MQTT topic (kept stored all along). A refusal is a 4xx
// with its message (a proxy hides a 5xx body).
// `mqtt_topic` (a string, or null/"" to clear) is the same field the camera form's PUT /:id saves, offered here so the
// MQTT topic sits beside the choice it belongs to. It changes ONLY the topic and re-subscribes; the camera form's save
// also restarts the camera's detectors and clip ring, which editing a topic has no reason to do. Absent = leave alone.
// The cap is only a sanity bound (the form's own save has none); a real topic is far shorter.
const MQTT_TOPIC_MAX = 512;
router.put('/:id/climate', requireAdmin, (req, res) => {
  const cam = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!cam) return sendError(res, 404, 'camera.not_found');
  const body = req.body || {};
  let topic = cam.mqtt_topic ?? null;
  if (body.mqtt_topic !== undefined && body.mqtt_topic !== null) {
    if (typeof body.mqtt_topic !== 'string') return sendError(res, 400, 'camera.mqtt_topic_text');
    if (body.mqtt_topic.trim().length > MQTT_TOPIC_MAX) return sendError(res, 400, 'camera.mqtt_topic_too_long', { params: { max: MQTT_TOPIC_MAX } });
    topic = body.mqtt_topic.trim() || null;
  } else if (body.mqtt_topic === null) {
    topic = null;
  }
  // `off` (true/false): switch this camera's room climate off or on again. Absent leaves it alone, EXCEPT that choosing an
  // ESPHome sensor in the same request turns it back on, because picking a sensor is asking for climate: the screen cannot
  // leave a camera Off behind a sensor that was just chosen. An explicit `off` in the same body wins over that.
  if (body.off !== undefined && typeof body.off !== 'boolean') return sendError(res, 400, 'camera.off_boolean');
  let off = cam.climate_off === 1;
  if (typeof body.off === 'boolean') off = body.off;
  else if (Number.isInteger(body.temperature_entity) || Number.isInteger(body.humidity_entity)) off = false;
  const next = { temperature: cam.climate_esphome_temp ?? null, humidity: cam.climate_esphome_humidity ?? null };
  for (const [kind, key] of [['temperature', 'temperature_entity'], ['humidity', 'humidity_entity']]) {
    const v = body[key];
    if (v === undefined) continue;
    if (v === null) { next[kind] = null; continue; }
    if (!Number.isInteger(v)) return sendError(res, 400, 'camera.sensor_id_invalid', { params: { field: key } });
    const row = getClimateEntity(v);
    if (!row) return sendError(res, 400, 'camera.sensor_unknown');
    if (row.device_class !== CLIMATE_CLASS[kind]) return sendError(res, 400, kind === 'temperature' ? 'camera.sensor_not_temperature' : 'camera.sensor_not_humidity');
    if (!climateEntityUsable(kind, row.device_class, row.unit)) {
      return sendError(res, 400, kind === 'temperature' ? 'camera.sensor_unit_temperature' : 'camera.sensor_unit_humidity');
    }
    next[kind] = v;
  }
  db.prepare('UPDATE cameras SET climate_esphome_temp = ?, climate_esphome_humidity = ?, mqtt_topic = ?, climate_off = ? WHERE id = ?')
    .run(next.temperature, next.humidity, topic, off ? 1 : 0, cam.id);
  // A topic that changed is subscribed now, as the camera form's save does (mqttClient.js subscribeAllCameraTopics).
  if (topic !== (cam.mqtt_topic ?? null)) subscribeAllCameraTopics();
  res.json({ temperature_entity: next.temperature, humidity_entity: next.humidity, mqtt_topic: topic || '', off });
});

// Per-minute motion/sound activity timeline for one camera (the raw signal sleep tracking is built
// on). Any signed-in user. `hours` (default 24, capped at 7 days); ascending by minute. Empty until
// the camera has run a detector for a while. `t` is the UTC minute the samples ARRIVED in (#447; before
// it, the minute a flush timer fired in), and the latest minute appears ~7 s after it ends. Two rows can
// share a `t` after a big backward clock step (KNOWN-ISSUES.md, "The sleep timeline's minutes...").
router.get('/:id/activity-history', requireAuth, (req, res) => {
  const hours = Math.min(168, Math.max(1, parseInt(req.query.hours, 10) || 24));
  const rows = db
    .prepare(
      `SELECT bucket_start AS t, motion_level, motion_peak, sound_level, sound_peak, motion_frames, sound_windows
         FROM activity_samples
         WHERE camera_id = ? AND bucket_start >= datetime('now', ?)
         ORDER BY bucket_start ASC`
    )
    .all(req.params.id, `-${hours} hours`);
  res.json({ hours, samples: rows });
});

// What this camera is READY to save right now (#394), for the "Recording and alerts" panel on its settings
// page. Read-only, additive, no setting and no write. ADMIN-ONLY because that page is: the panel's
// "set up" half comes from the camera's own fields, which an admin already gets, and this route says
// nothing a caregiver's screens use. Booleans and enums only (lib/recordingReadiness.js says why).
// Literal suffix after /:id, so it cannot be mistaken for the /alerts or /clips routes above.
router.get('/:id/recording-readiness', requireAuth, requireAdmin, (req, res) => {
  const cam = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!cam) return sendError(res, 404, 'camera.not_found');
  res.json(recordingReadiness(cam));
});

// Bulk-delete clips (admin — this lives on the admin Settings screen). Body: { ids: [eventId, ...] }.
router.post('/clips/delete', requireAdmin, (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  let deleted = 0;
  let skipped_protected = 0;
  for (const id of ids) {
    // Ignore malformed entries without aborting the valid members of a bulk request (#932).
    if (!(typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id)))) continue;
    // #932: a mixed selection still deletes its unprotected entries.
    if (isProtectedEvent(id)) { skipped_protected++; continue; }
    if (deleteClipForEvent(id)) deleted++;
  }
  res.json({ deleted, skipped_protected });
});

// Thrown inside the reorder transaction to roll it back (#675). A class of its own so that ONLY this refusal
// becomes the 409 below: anything else thrown in there (a locked database, a bug) is re-thrown and stays a 500
// through the error handler, rather than telling a person to fix what is a server fault.
class ReorderWouldChangeSleepCamera extends Error {
  constructor(children) {
    super('the reorder would change the camera a tracked child is measured from');
    this.children = children;
  }
}

// "A", "A and B", "A, B and C": the names in the refusal's sentence.
const joinNames = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

// The camera each child is measured from, under BOTH tie-breaks (why both: see the route comment). `?? null`: a
// child with no enabled camera answers null, before and after alike, since sort_order cannot enable a camera.
function sleepCameraPicks(kids) {
  return kids.map((c) => ({
    byId: primaryCameraRowFor(c.id, { tieBreak: 'id' })?.id ?? null,
    byRowid: primaryCameraRowFor(c.id, { tieBreak: 'rowid' })?.id ?? null,
  }));
}

// Persists a custom drag-and-drop order for the Nursery page. Mounted before /:id so
// Express matches this literal path first, rather than treating "reorder" as an :id.
//
// ANY SIGNED-IN USER, with one refusal for a non-admin (#675, owner 2026-10-20, "option A"). History: #552
// (owner decision 2026-10-10) made this admin-only because `sort_order` is not only layout. For a child with no
// main camera chosen (children.primary_camera_id NULL: the default, and every child set up before #655), or
// whose chosen one is turned off or gone, the first ENABLED camera in it is the ONE that child's sleep is scored
// from and the nightly timelapse is built from (lib/primaryCamera.js, used by lib/sleepAnalysis.js and
// lib/timelapse.js), so a caregiver's drag could reconfigure sleep tracking. #675 reopens the drag and refuses
// only that: a non-admin's order is written inside the transaction, and if any TRACKED child is then measured
// from a different camera than before, the whole transaction is rolled back and the answer is 409 with
// { error, reason: 'would_change_sleep_camera', children: [{ id, name }] } (a 4xx so Cloudflare keeps the body;
// additive JSON). An admin's reorder is not checked: admins keep the unrestricted reorder #552 left them.
//
// Why the REAL resolver on the REAL post-write state, not a rule written out here: it cannot drift from what
// scoring and the timelapse do. A chosen main camera, a turned-off camera, a camera that left the child, ties
// and partial `order` lists (cameras left out keep their sort_order) are all handled by construction.
// Why BOTH tie-breaks: scoring ('id', and the camera child settings names) and the nightly timelapse ('rowid')
// have always broken a sort_order tie differently, and a parent sees both; a reorder that settles a tie can
// move one pick and not the other (pinned by a pair of tests in reorder-scoring-guard.test.js).
// Why only TRACKED children (childTracksSleep): an untracked child is not scored (its nights answer `off`) and
// gets no timelapse, so moving its cameras changes nothing anyone sees and must not cause a refusal.
//
// ⚠️ A NORMAL HOUSEHOLD CAN BE FULLY LOCKED for a caregiver: one tracked child on Automatic with two cameras means
// every swap of those two moves the first one, so nothing can be moved until an admin chooses a main camera for
// that child (child settings), after which its tiles move freely. That is option A as chosen, and the refusal's
// text says it.
// ⚠️ KNOWN LIMIT, the general rule (stated once here and in docs/sleep-tracking.md): the guard protects the
// cameras that are measuring a tracked child NOW. A caregiver may freely place an unassigned camera, a turned-off
// one, an untracked child's, or one that is not first; a later ADMIN action (assigning a camera, enabling,
// disabling or deleting one, clearing a child's main camera, turning tracking on) then picks from that order,
// exactly as it would from an order an admin had set. The order is also shared by every viewer (one sort_order
// per camera, not per person; a per-person order was option C, not chosen).
// Cost, measured on a dev laptop (2026-10-20, #675 build): per tracked child one tracking lookup and four
// resolver calls (each a primary-key lookup or a scan of the small cameras table); 0.24 ms for 2 children and
// 6 cameras, 1.1 ms for 10 and 30, 6.5 ms for 50 and 150. Once per drop, so not worth caching.
router.put('/reorder', (req, res) => {
  const { order } = req.body || {};
  if (!Array.isArray(order) || order.some((id) => typeof id !== 'string')) {
    return sendError(res, 400, 'camera.order_not_array');
  }
  // Bounded, for everyone (#675 review): the UI sends each camera once, so a longer list is abuse-only input,
  // and without a bound one request runs an UPDATE (and, for a non-admin, the guard) per element for as long as
  // the body limit allows. Side effect: a page whose list is still one 15 s poll behind an admin DELETING a
  // camera sends one id too many and gets this 400 (silently, LiveMonitor.jsx); its next poll puts the grid
  // right and the drag can be made again.
  if (order.length > db.prepare('SELECT COUNT(*) AS n FROM cameras').get().n) {
    return sendError(res, 400, 'camera.order_too_long');
  }
  const isAdmin = isAdminRequest(req);
  const setOrder = db.prepare('UPDATE cameras SET sort_order = ? WHERE id = ?');
  const trackedChildren = () => db.prepare('SELECT id, name FROM children').all().filter((c) => childTracksSleep(c.id));
  const applyOrder = db.transaction((ids) => {
    const guarded = isAdmin ? [] : trackedChildren();
    const before = sleepCameraPicks(guarded);
    ids.forEach((id, index) => setOrder.run(index, id));
    const after = sleepCameraPicks(guarded);
    const moved = guarded.filter((c, i) => before[i].byId !== after[i].byId || before[i].byRowid !== after[i].byRowid);
    // Thrown INSIDE db.transaction, so every UPDATE above is rolled back: a refused reorder writes nothing.
    if (moved.length) throw new ReorderWouldChangeSleepCamera(moved);
  });
  try {
    applyOrder(order);
  } catch (err) {
    if (!(err instanceof ReorderWouldChangeSleepCamera)) throw err;
    // Ids, not names: server logs go into the support bundle (the same reason the snooze line has no username).
    logger.info(`[reorder] user ${req.user?.id}: refused, it would change the sleep camera of child ${err.children.map((c) => c.id).join(', ')}`);
    const names = joinNames(err.children.map((c) => c.name));
    return sendError(res, 409, 'camera.reorder_changes_sleep_camera', {
      params: { names },
      extra: { reason: 'would_change_sleep_camera', children: err.children.map(({ id, name }) => ({ id, name })) },
    });
  }
  // One line per non-admin reorder (#675 review): a snooze records who did it, and a reorder that can now come
  // from any account recorded nothing. An admin's is not logged, as before.
  if (!isAdmin) logger.info(`[reorder] user ${req.user?.id}: accepted (${order.length} cameras)`);
  res.json({ ok: true });
});

// Verify two-way-audio (talk) credentials without saving - the "Verify login" button in the
// add/edit form. On edit, a blank password + camera id falls back to the stored password (same
// "blank = keep" rule as elsewhere). Mounted before /:id so "verify-talk" isn't matched as an :id.
router.post('/verify-talk', requireAdmin, asyncHandler(async (req, res) => {
  const { host, username, password, id } = req.body || {};
  if (!host || !host.trim()) return sendError(res, 400, 'camera.ip_required');
  let pass = password;
  if (!pass && id) pass = db.prepare('SELECT talk_password FROM cameras WHERE id = ?').get(id)?.talk_password || null;
  if (!username || !pass) return sendError(res, 400, 'camera.talk_credentials_required');
  const result = await verifyTalkCreds({ host: host.trim(), username, password: pass });
  // 422 (not 5xx) so a reverse proxy passes the message through - see the onvif-probe note above.
  if (!result.ok) return sendDetailError(res, 422, result.error, 'camera.talk_verification_failed');
  res.json({ ok: true, codec: result.codec });
}));

router.post('/', requireAdmin, asyncHandler(async (req, res) => {
  const {
    name, rtsp_host, rtsp_port, rtsp_path, rtsp_username, rtsp_password,
    child_id, mqtt_topic, force,
    discovery_source, onvif_device_url, backchannel_supported, motion_events_supported,
    ptz_supported, onvif_profile_token,
    talk_username, talk_password, sub_rtsp_path,
  } = req.body || {};
  // typeof first: `name: 5` used to throw on `.trim()` and, with no error middleware, left the request
  // hanging with no response at all (issue #544). A non-string name is the same mistake as a missing one.
  if (typeof name !== 'string' || !name.trim()) return sendError(res, 400, 'camera.name_required');
  const rtsp_url = assembleRtspUrl({
    host: rtsp_host,
    port: rtsp_port,
    path: rtsp_path,
    username: rtsp_username,
    password: rtsp_password,
  });
  if (!isValidRtsp(rtsp_url)) {
    return sendError(res, 400, 'camera.address_required');
  }
  // Same check as PUT /:id/assign, and BEFORE the stream probe and the MediaMTX registration below so a
  // stale child id cannot leave a half-created camera behind (issue #544).
  if (!childExists(child_id)) return sendError(res, 400, 'child.not_found');
  // Verify the stream actually works before saving (unless the user chose "save anyway"
  // after a failed check). Catches wrong credentials / path / IP instead of storing a dead
  // camera. 422 + needsConfirm lets the UI offer an override for a camera that's just
  // briefly offline.
  if (!force) {
    const check = await validateRtspStream(rtsp_url);
    if (!check.ok) {
      return sendError(res, 422, 'camera.stream_unreachable', { params: { detail: String(check.error ?? "") }, extra: { needsConfirm: true } });
    }
  }
  const id = uuid();
  const mediamtx_path = toPathName(id);
  try {
    await upsertPath(mediamtx_path);
  } catch (e) {
    return sendError(res, 502, 'camera.stream_register_failed', { params: { detail: detailOf(e) } });
  }
  // Record ONVIF provenance when the RTSP URL was auto-filled via the probe above, so
  // later ONVIF work (capability check, PTZ) can reconnect. Defaults to a plain manual add.
  const source = discovery_source === 'onvif' ? 'onvif' : 'manual';
  const isOnvif = source === 'onvif';
  const onvifUrl = isOnvif && onvif_device_url ? onvif_device_url.trim() : null;
  const backchannel = ['yes', 'no'].includes(backchannel_supported) ? backchannel_supported : 'unknown';
  // Motion-over-ONVIF capability, from the probe — gates whether the "Camera via ONVIF" motion
  // source is offered for this camera. Only meaningful for an ONVIF-added camera.
  const onvifMotionCapable = isOnvif && motion_events_supported === 'yes' ? 1 : 0;
  // PTZ control needs the ONVIF credentials + profile token later - only meaningful for
  // ONVIF-added cameras. ptz_supported gates whether the UI ever shows PTZ controls.
  const ptz = isOnvif && ptz_supported ? 1 : 0;
  // ONVIF control (PTZ) reuses the same single credential set the user entered for the
  // camera - no separate ONVIF login to enter twice.
  const onvifUser = isOnvif ? rtsp_username || null : null;
  const onvifPass = isOnvif ? rtsp_password || null : null;
  const profileToken = isOnvif ? onvif_profile_token || null : null;
  // Two-way audio backend, chosen by what the camera actually answers (not just what was typed):
  // if the ONVIF/RTSP audio backchannel verifies live, use it (reuses the stream creds, right protocol
  // for Thingino/Sonoff & most ONVIF cams); else explicit talk creds enable the Hikvision ISAPI sink
  // (a real Hikvision won't answer the backchannel); else fall back to the capability-based default if
  // the camera was unreachable at add time. Picking by verification is what keeps the protocol correct.
  let talkUser = talk_username && talk_username.trim() ? talk_username.trim() : null;
  let talkBackend = null;
  let talkPass = null;
  if (isOnvif && backchannel === 'yes' && (await verifyBackchannel(rtsp_url))) {
    talkBackend = 'onvif-backchannel';
    talkUser = null; // creds come from the stream URL
  } else if (isOnvif && backchannel === 'yes') {
    // Backchannel-capable but couldn't verify right now (camera briefly unreachable at add): still the
    // right protocol for it. Don't let a username typed into the two-way-audio field downgrade it to the
    // Hikvision ISAPI sink — prefer the backchannel on the probed capability and drop the spurious creds.
    talkBackend = 'onvif-backchannel';
    talkUser = null;
  } else if (talkUser) {
    talkBackend = 'hikvision-isapi';
    talkPass = talk_password || null;
  }
  // Low-quality sub-stream: a path on the same camera (reuses the main host/port/creds).
  const subUrl = sub_rtsp_path && sub_rtsp_path.trim()
    ? assembleRtspUrl({ host: rtsp_host, port: rtsp_port, path: sub_rtsp_path.trim(), username: rtsp_username, password: rtsp_password })
    : null;
  const { maxOrder } = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS maxOrder FROM cameras').get();
  db.prepare(
    `INSERT INTO cameras (id, name, rtsp_url, child_id, mediamtx_path, sort_order, mqtt_topic,
       discovery_source, onvif_capable, onvif_motion_capable, onvif_device_url, backchannel_supported,
       ptz_supported, onvif_username, onvif_password, onvif_profile_token,
       talk_backend, talk_username, talk_password, sub_rtsp_url)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, name.trim(), rtsp_url.trim(), child_id || null, mediamtx_path, maxOrder + 1, mqtt_topic?.trim() || null,
    source, isOnvif ? 1 : 0, onvifMotionCapable, onvifUrl, backchannel,
    ptz, onvifUser, onvifPass, profileToken,
    talkBackend, talkUser, talkPass, subUrl
  );
  await startStreams(db.prepare('SELECT * FROM cameras WHERE id = ?').get(id), '[substream] add failed');
  // Read again: the starts above take seconds, and a camera switched off or removed meanwhile must not get a buffer (#1409).
  const added = db.prepare('SELECT * FROM cameras WHERE id = ?').get(id);
  if (!added) return sendError(res, 404, 'camera.not_found');
  // Start buffering straight away. This call was simply MISSING: a new camera got no ring until
  // something else happened to start one, so with on-demand recording on (the default) and detection
  // clips off (also the default) the tile's Record button never appeared on a newly added camera —
  // `can_record` stays false while nothing is buffering. Detection clips are off at this point by
  // definition (they're configured later, on the detection screen), so on-demand is the only reason
  // the ring can be wanted here — which is exactly the case that was missed.
  startClipCapture(added);
  subscribeAllCameraTopics();
  res.status(201).json(publicCamera(db.prepare('SELECT * FROM cameras WHERE id = ?').get(id), true));
}));

// Admin-only, same as adding one: editing includes changing the RTSP URL, which
// points this server's FFmpeg at an arbitrary address - that's camera management,
// not day-to-day caregiving. (Reordering, above, is open to every signed-in user with a
// sleep-camera guard for a non-admin, #675; child assignment, below, is admin-only, #552.)
router.put('/:id', requireAdmin, asyncHandler(async (req, res) => {
  const existing = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!existing) return sendError(res, 404, 'camera.not_found');
  const { name, rtsp_host, rtsp_port, rtsp_path, rtsp_username, rtsp_password, child_id, mqtt_topic, force,
    talk_username, talk_password, sub_rtsp_path,
    discovery_source, onvif_device_url, backchannel_supported, motion_events_supported, ptz_supported, onvif_profile_token } = req.body || {};

  // A child_id naming a child that no longer exists (deleted in another tab) used to reach the UPDATE below,
  // fail the foreign key and, with no error middleware, leave the request without any response (issue #544).
  // Answered as a 400 BEFORE any side effect, exactly as PUT /:id/assign already does. Falsy (null, '') still
  // means "unassign" and an absent field still means "leave it alone".
  if (!childExists(child_id)) return sendError(res, 400, 'child.not_found');

  // Reassemble the RTSP URL from the edited fields. A field not sent keeps its current
  // value; a blank password specifically means "keep the existing one" (the browser never
  // received it, so it can't resend it). Nothing address-related sent => URL unchanged.
  let newRtsp = existing.rtsp_url;
  const addressEdited = [rtsp_host, rtsp_port, rtsp_path, rtsp_username, rtsp_password].some((v) => v !== undefined);
  if (addressEdited) {
    const cur = parseRtspComponents(existing.rtsp_url) || {};
    const password = rtsp_password ? rtsp_password : cur.password; // blank/absent => keep
    newRtsp = assembleRtspUrl({
      host: rtsp_host !== undefined ? rtsp_host : cur.host,
      port: rtsp_port !== undefined ? rtsp_port : cur.port,
      path: rtsp_path !== undefined ? rtsp_path : cur.path,
      username: rtsp_username !== undefined ? rtsp_username : cur.username,
      password,
    });
    if (!isValidRtsp(newRtsp)) return sendError(res, 400, 'camera.address_required');
  }

  // Validate the new address before applying it (unless overridden) - same as adding.
  if (newRtsp !== existing.rtsp_url && !force) {
    const check = await validateRtspStream(newRtsp);
    if (!check.ok) {
      return sendError(res, 422, 'camera.stream_unreachable', { params: { detail: String(check.error ?? "") }, extra: { needsConfirm: true } });
    }
  }

  // #793: validation can wait while DELETE or disable removes the path. Check the current row before
  // registering it again; the later saved-row check is too late to undo a MediaMTX write.
  const afterValidation = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!afterValidation) return sendError(res, 404, 'camera.not_found');
  // A disabled camera has no MediaMTX path or transcoder by design - just save the new
  // address; it takes effect when the camera is re-enabled. Touching MediaMTX here would
  // silently bring a turned-off camera back to life.
  if (newRtsp !== existing.rtsp_url && !afterValidation.disabled) {
    try {
      await upsertPath(afterValidation.mediamtx_path);
    } catch (e) {
      return sendError(res, 502, 'camera.stream_update_failed', { params: { detail: detailOf(e) } });
    }
  }
  // Two-way audio credentials. talk_username not sent => leave unchanged; sent empty => disable
  // talk-back (clear backend + creds); a value => enable the Hikvision ISAPI sink. A blank password
  // keeps the stored one (same "blank = keep" rule as the RTSP password).
  let talkBackend = existing.talk_backend;
  let talkUser = existing.talk_username;
  let talkPass = existing.talk_password;
  if (talk_username !== undefined) {
    if (!talk_username.trim()) {
      talkBackend = null; talkUser = null; talkPass = null;
    } else if (existing.backchannel_supported === 'yes') {
      // Backchannel-capable ONVIF cam (Thingino/Sonoff/most ONVIF): talk goes over the RTSP audio
      // backchannel using the STREAM creds, so it needs no separate username. A value left in the
      // two-way-audio field must NOT force the Hikvision ISAPI backend — that footgun silently reverted
      // these cams to a dead ISAPI endpoint on a plain edit (owner hit this 2026-08-23). Keep the
      // backchannel and drop the spurious creds. (A re-probe below still live-verifies.)
      talkBackend = 'onvif-backchannel'; talkUser = null; talkPass = null;
    } else {
      talkBackend = 'hikvision-isapi';
      talkUser = talk_username.trim();
      talkPass = talk_password ? talk_password : existing.talk_password;
    }
  }
  // Low-quality sub-stream (adaptive quality). sub_rtsp_path not sent => unchanged; sent empty =>
  // no sub-stream; a value => build a sub URL reusing the (possibly updated) main stream's host/
  // port/creds, differing only in the path (e.g. Hikvision .../Streaming/Channels/102).
  let subUrl = existing.sub_rtsp_url;
  if (sub_rtsp_path !== undefined) {
    const sp = String(sub_rtsp_path).trim();
    if (!sp) {
      subUrl = null;
    } else {
      const cur = parseRtspComponents(newRtsp) || {};
      subUrl = assembleRtspUrl({ host: cur.host, port: cur.port, path: sp, username: cur.username, password: cur.password });
    }
  }
  // ONVIF-detected capabilities, from a re-fetch in the edit form (payload has discovery_source
  // === 'onvif'). Lets an existing camera pick up two-way-audio / PTZ support without re-adding it.
  // A plain edit doesn't send these, so everything stays as-is.
  let discSource = existing.discovery_source;
  let onvifCapable = existing.onvif_capable;
  let onvifMotionCapable = existing.onvif_motion_capable;
  let onvifUrl = existing.onvif_device_url;
  let backchannel = existing.backchannel_supported;
  let ptz = existing.ptz_supported;
  let profileToken = existing.onvif_profile_token;
  let onvifUser = existing.onvif_username;
  let onvifPass = existing.onvif_password;
  if (discovery_source === 'onvif') {
    discSource = 'onvif';
    onvifCapable = 1;
    if (onvif_device_url !== undefined) onvifUrl = onvif_device_url ? onvif_device_url.trim() : null;
    if (backchannel_supported !== undefined) backchannel = ['yes', 'no'].includes(backchannel_supported) ? backchannel_supported : 'unknown';
    if (motion_events_supported !== undefined) onvifMotionCapable = motion_events_supported === 'yes' ? 1 : 0;
    if (ptz_supported !== undefined) ptz = ptz_supported ? 1 : 0;
    if (onvif_profile_token !== undefined) profileToken = onvif_profile_token || null;
    // ONVIF control (PTZ) reuses the RTSP credentials the user entered.
    if (rtsp_username !== undefined) onvifUser = rtsp_username || null;
    if (rtsp_password) onvifPass = rtsp_password; // blank keeps the stored one
    // Self-correct the talk backend on a re-probe: if the camera actually answers the ONVIF/RTSP audio
    // backchannel (verified live with the stream creds), switch to it — even over a stale/mismatched
    // stored backend (e.g. legacy hikvision-isapi from before this protocol existed, or left behind when
    // the camera was re-pointed at a different device). This is the "check and update to the correct
    // protocol on change" behaviour: a real Hikvision won't answer the backchannel and stays on ISAPI.
    // Skip when the user is explicitly disabling talk in this same request.
    const disablingTalk = talk_username !== undefined && !String(talk_username).trim();
    if (!disablingTalk && backchannel === 'yes' && (await verifyBackchannel(newRtsp))) {
      talkBackend = 'onvif-backchannel';
      talkUser = null; talkPass = null; // backchannel uses the stream creds
    } else if (talk_username === undefined && talkBackend == null && backchannel === 'yes') {
      // Couldn't verify (camera momentarily unreachable) but capability says yes — keep the old
      // set-if-none default so we don't regress.
      talkBackend = 'onvif-backchannel';
    }
  }
  // #787: an ONVIF probe can wait about 25 s while another edit saves this camera. Preserve
  // that edit's columns unless this request changed them; its own changed columns win last.
  // Re-sending an old value is indistinguishable from leaving that column untouched.
  const fresh = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!fresh) return sendError(res, 404, 'camera.not_found');
  const keepFresh = (col, mine) => mine !== existing[col] ? mine : fresh[col];
  // #787: only a changed sub path follows a concurrently edited main address. The edit form also
  // re-sends old paths; rebuilding one would overwrite a newer sub path or a removal from another save.
  if (subUrl !== existing.sub_rtsp_url && sub_rtsp_path !== undefined && newRtsp === existing.rtsp_url && fresh.rtsp_url !== existing.rtsp_url) {
    const sp = String(sub_rtsp_path).trim();
    if (sp) {
      const cur = parseRtspComponents(fresh.rtsp_url) || {};
      subUrl = assembleRtspUrl({ host: cur.host, port: cur.port, path: sp, username: cur.username, password: cur.password });
    }
  }
  const updatedRows = db.prepare(`UPDATE cameras SET name = ?, rtsp_url = ?, child_id = ?, mqtt_topic = ?,
      talk_backend = ?, talk_username = ?, talk_password = ?, sub_rtsp_url = ?,
      discovery_source = ?, onvif_capable = ?, onvif_motion_capable = ?, onvif_device_url = ?, backchannel_supported = ?,
      ptz_supported = ?, onvif_profile_token = ?, onvif_username = ?, onvif_password = ?
    WHERE id = ?`).run(
    keepFresh('name', name?.trim() || existing.name),
    keepFresh('rtsp_url', newRtsp),
    keepFresh('child_id', child_id !== undefined ? child_id || null : existing.child_id),
    keepFresh('mqtt_topic', mqtt_topic !== undefined ? mqtt_topic?.trim() || null : existing.mqtt_topic),
    keepFresh('talk_backend', talkBackend),
    keepFresh('talk_username', talkUser),
    keepFresh('talk_password', talkPass),
    keepFresh('sub_rtsp_url', subUrl),
    keepFresh('discovery_source', discSource),
    keepFresh('onvif_capable', onvifCapable),
    keepFresh('onvif_motion_capable', onvifMotionCapable),
    keepFresh('onvif_device_url', onvifUrl),
    keepFresh('backchannel_supported', backchannel),
    keepFresh('ptz_supported', ptz),
    keepFresh('onvif_profile_token', profileToken),
    keepFresh('onvif_username', onvifUser),
    keepFresh('onvif_password', onvifPass),
    req.params.id
  ).changes;
  // The child may have changed (#655): see clearStalePrimaryPointers (lib/primaryCamera.js). Synchronous, straight after the
  // UPDATE, so no other request can run between the two.
  clearStalePrimaryPointers(req.params.id);
  // #780: queue the changed-address start only after the row is saved. Watchdogs and manual restarts
  // read this row; a start they queue after this point must get the new address. `existing` can be
  // stale across the ONVIF probe: a disable or delete may finish while it awaits. Check the saved
  // row, then enqueue without another await so #478's stop generation covers any later disable.
  // A failed UPDATE (including a child deleted during the probe) cannot queue a start. A failed
  // start still errors as before, but leaves the saved row for the next retry.
  const saved = updatedRows ? db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id) : undefined;
  if (saved && !saved.disabled && newRtsp !== existing.rtsp_url) {
    try {
      await startTranscoder(saved.id, saved.rtsp_url, saved.mediamtx_path, saved.name);
    } catch (e) {
      // #787: a delete can stop a pending start, which may reject after its row is gone.
      if (!db.prepare('SELECT 1 FROM cameras WHERE id = ?').get(req.params.id)) {
        return sendError(res, 404, 'camera.not_found');
      }
      throw e;
    }
  }
  // Apply the sub-stream change to the running pipeline (unless the camera is disabled): start/
  // restart its transcoder if a sub-stream is configured, or tear it down if it was cleared.
  // #793: gate on the row as saved NOW, not on `existing`, which was read before the ONVIF probe (up to ~25 s).
  // `existing.disabled` let a camera disabled during the probe get its sub-stream transcoder started, because
  // startSubStream never checks `disabled` itself (the legs below do, each on the row it is handed). The other
  // direction is deliberate too: a camera enabled during the probe was started by the enable route from a row that
  // may predate this save's sub path, so this save applies the saved one (starts are serialised per camera, #478).
  const updated = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!updated) return sendError(res, 404, 'camera.not_found');
  if (!updated.disabled) {
    try {
      if (subConfigured(updated)) await startSubStream(updated);
      else await stopSubStream(updated);
    } catch (e) {
      logger.error(`[substream] failed to apply for ${updated?.name || req.params.id}: ${e.message}`);
    }
    // The stream (or which path the detector should read) may have changed — restart the pixel-diff
    // leg so it re-attaches to the current stream. motionLegWanted covers both the alerting leg and
    // the activity-only sleep leg; no-op if neither applies. The ONVIF motion subscription and the sound leg
    // follow the same restart (the endpoint or credentials may have changed).
    // #490: RECONCILE the clip ring, never restart it. This used to be stopClipCapture + startClipCapture "so it
    // re-attaches to the (possibly changed) path", but stopSegmenter clears every ring hold and startSegmenter
    // deletes every segment, so ANY save (a rename too) lost an on-demand recording in progress, a detection clip's
    // post-roll, a wake clip being cut and the pre-roll of every later clip. The reason never applied: the
    // segmenter reads only `mediamtx_path`, which this UPDATE does not change (it is set once, from the id, when
    // the camera is added); an address change restarts the TRANSCODER after the write, and the segmenter rides out the path's
    // brief absence through its own exit handler (relaunch every 5 s, old segments kept: clipRecorder.js).
    // What a save CAN change is whether the ring is wanted (child_id, so clipRingWanted), and reconcileClipRing
    // already decides every case, as the assign route and index.js's 5-minute reconcile use it: wanted and running
    // -> resized in place; wanted and not running -> started; no longer wanted -> stopped, but deferred while any
    // capture still holds the ring (#446).
    // Given up, deliberately: the old restart also restarted a segmenter that had stalled but still answered
    // SIGTERM. Nothing designed that, the 5-minute reconcile never did it, and it cost every capture in flight.
    // Read again: the sub-stream change above was awaited, and the camera may be disabled or gone by now (#1365).
    const now = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
    if (now && !now.disabled) await applyDetectionLegs(now);
  }
  subscribeAllCameraTopics();
  res.json(publicCamera(db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id), true));
}));

// Start or stop every detection leg of a camera, and its clip ring, to match `cam`. The one place a route does it.
//
// ⚠️ EVERY LEG IS CLAIMED BEFORE THE FIRST AWAIT (#1365). Each start and stop takes over its leg as soon as it is called
// and only then waits, so the last request to call wins. Awaiting one leg before calling the next broke that: a delete
// or a disable that arrived in the wait stopped sound, and this request then started it again from its older settings,
// on a camera that was off or gone. So: no `await` in here before the last call, and none in the CALLER between reading
// `cam` from the database and calling this.
function applyDetectionLegs(cam) {
  const failed = (leg) => (e) => logger.error(`[${leg}] could not apply the settings of "${cam.name}": ${e.message}`);
  const claimed = [
    (motionLegWanted(cam) ? startMotionDetector(cam) : stopMotionDetector(cam.id)).catch(failed('detect')),
    (onvifMotionWanted(cam) ? startOnvifMotion(cam) : stopOnvifMotion(cam.id)).catch(failed('onvif-motion')),
    (cam.detect_sound_enabled ? startSoundDetector(cam) : stopSoundDetector(cam.id)).catch(failed('sound')),
  ];
  reconcileClipRing(cam);
  return Promise.all(claimed);
}

// Stop all of them, for a camera that is being disabled or deleted. Those two call it twice: at the start, and again once
// the row says so. In between they wait for MediaMTX, and a request that starts the legs then has nothing to stop it.
function stopDetectionLegs(cameraId) {
  const stopped = [stopMotionDetector(cameraId), stopOnvifMotion(cameraId), stopSoundDetector(cameraId)];
  stopClipCapture(cameraId);
  return Promise.all(stopped.map((p) => p.catch(() => {})));
}

// Start a camera's main stream and, if it has one, its sub-stream (Low), and wait for both. Rejects if the main one fails;
// a sub failure is only logged, after `subFailed`.
// ⚠️ BOTH ARE QUEUED BEFORE THE FIRST AWAIT (#1409; startSubStream reaches startTranscoder before its own first await). A
// disable or delete cancels what is already queued and nothing that is queued later, and the main start takes seconds:
// with the sub start made after it, a camera switched off in that wait got a sub-stream ffmpeg that nothing stopped. For
// the same reason a CALLER must not await between reading `cam` from the database and calling this.
function startStreams(cam, subFailed) {
  return Promise.all([
    startTranscoder(cam.id, cam.rtsp_url, cam.mediamtx_path, cam.name),
    subConfigured(cam) && startSubStream(cam).catch((e) => logger.error(`${subFailed}: ${e.message}`)),
  ]);
}

// Remove a camera's MediaMTX paths once its row has gone, when a request that overlapped the delete may have registered
// them again (#1409). Best effort: with nothing publishing, a path left behind is harmless.
async function removePathsOfDeleted(cam) {
  try {
    await removePath(cam.mediamtx_path);
    await removePath(hlsPathName(cam.mediamtx_path)); // sibling AAC/HLS path
  } catch (e) {
    logger.error('Failed to remove the MediaMTX path of a deleted camera:', e.message);
  }
}

// Start every leg of a camera that is about to run: the transcoder, the sub-stream, motion, ONVIF motion, sound
// and the clip ring, each only if the camera wants it. Its MediaMTX path must already exist. Extracted from the
// enable route below, unchanged, so the DELETE route can bring a camera straight back when its delete fails
// part-way (#719 re-review). The 5-minute reconcileCameraPaths in index.js keeps the same legs alive, but its
// per-camera body is inline there (index.js cannot be imported by a test, and structural tests and catalogue
// entries are anchored on that body), so it is not shared with this. Returns the row the detection legs were started from.
async function startCameraLegs(cam, { enabling = false } = {}) {
  await startStreams(cam, '[substream] enable failed');
  // The starts above take seconds: the camera may have been deleted, or its detection settings saved, since `cam` was
  // read (#1365). While a camera is being enabled its row still says disabled, so that one is set here.
  const saved = db.prepare('SELECT * FROM cameras WHERE id = ?').get(cam.id);
  if (saved) await applyDetectionLegs({ ...saved, ...(enabling && { disabled: 0 }) });
  return saved;
}

// Turn a camera fully on/off server-side (admin-only, like editing). Disabling stops the
// transcoder and drops the MediaMTX path, so it stops pulling from the camera and streaming
// entirely; enabling re-registers the path and restarts the transcoder. The row (and its
// settings/history) is kept - this is a reversible on/off switch, not a delete.
router.put('/:id/enabled', requireAdmin, asyncHandler(async (req, res) => {
  let existing = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!existing) return sendError(res, 404, 'camera.not_found');
  const enabled = !!(req.body || {}).enabled;
  let startedFrom; // the row the detection legs were started from, on an enable
  if (enabled) {
    try {
      await upsertPath(existing.mediamtx_path);
    } catch (e) {
      return sendError(res, 502, 'camera.stream_reregister_failed', { params: { detail: detailOf(e) } });
    }
    // #1409: read again after that wait, with no await before the starts below. The camera may have been deleted meanwhile:
    // starting it then left an ffmpeg running for a camera that no longer exists, and the write above put back the path the
    // delete had removed. An address saved meanwhile is the one to start from, and to compare with at the bottom.
    const registered = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
    if (!registered) {
      await removePathsOfDeleted(existing);
      return sendError(res, 404, 'camera.not_found');
    }
    existing = registered;
    // ⚠️ THE START CALLS MUST SEE THE CAMERA AS IT IS ABOUT TO BE, NOT AS IT IS. `existing` was read
    // before the UPDATE at the bottom, so its `disabled` is still 1 — and
    // `motionLegWanted`, `onvifMotionWanted`, `startSoundDetector` and `clipRingWanted` ALL return
    // early for a disabled camera. Handing them `existing` made four of the five restarts below
    // silent no-ops: re-enabling a camera brought its stream back but left motion detection, ONVIF
    // motion, sound detection and the recording ring stopped until `reconcileCameraPaths` noticed —
    // up to 5 minutes later, and for the ring (before this change) never, since reconcile pre-gated
    // it on detect_record_clips. Only the transcoder and sub-stream, which don't check the flag,
    // actually came back.
    // The UPDATE deliberately stays at the bottom: a failed upsertPath above returns 502 and must
    // leave the camera recorded as disabled, so the flag is corrected here rather than written early.
    const cam = { ...existing, disabled: 0 };
    try {
      startedFrom = await startCameraLegs(cam, { enabling: true });
    } catch (e) {
      // The main stream could not start, so the camera stays recorded as off. Its sub-stream was queued beside it (#1409)
      // and would keep running, since nothing looks after a disabled camera. Not if the row says enabled: it was on already.
      // Only the sub-stream: the main one has nothing running, and stopping it would cancel the start a second, overlapping
      // enable has queued, which would then report a camera switched on with no stream.
      const current = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
      if (!current || current.disabled) await stopSubStream(cam).catch(() => {});
      throw e;
    }
  } else {
    // #806: RECORD THE DISABLE BEFORE THE FIRST AWAIT, and again at the bottom (unchanged). The stops below take seconds
    // (three detector stops, then two MediaMTX removals), and every other route decides "may I start this camera?" by
    // reading `disabled` (the edit's saved-row checks, DELETE, restart). With the flag written only at the bottom, an
    // edit that read the row after stopSubStream finished still saw 0 and queued a start behind the stop: nothing was
    // pending for #478's stop generation to cancel, so a sub transcoder launched for a disabled camera that nothing
    // stops (reconcile and the watchdogs skip disabled cameras). Written first, "read 0, then queue with no await" is
    // always covered by the generation the stops below bump. The bottom write stays so the outcome against a
    // concurrent enable (whichever route writes last) is exactly what it was.
    db.prepare('UPDATE cameras SET disabled = 1 WHERE id = ?').run(req.params.id);
    await stopTranscoder(req.params.id);
    await stopSubStream(existing).catch(() => {});
    await stopDetectionLegs(req.params.id);
    try {
      await removePath(existing.mediamtx_path);
      await removePath(hlsPathName(existing.mediamtx_path)); // sibling AAC/HLS path
    } catch (e) {
      // Log but still record it as disabled - the transcoder is already stopped, so no
      // frames flow regardless of whether the path removal succeeded.
      logger.error('Failed to remove MediaMTX path on disable:', e.message);
    }
  }
  db.prepare('UPDATE cameras SET disabled = ? WHERE id = ?').run(enabled ? 0 : 1, req.params.id);
  if (!enabled) await stopDetectionLegs(req.params.id); // an enable may have started them during the waits above (#1365)
  if (enabled) {
    // #806: AN EDIT THAT SAVED A NEW ADDRESS WHILE THIS ENABLE WAS STARTING THE CAMERA. The legs above started from
    // `existing`, read before those starts, and `disabled` was still 1 until the UPDATE just above, so that edit skipped
    // its own start (it only restarts an enabled camera) and the old address kept running until the 5-minute reconcile.
    // Read the row again with NO await between the UPDATE and this read (SQLite is synchronous): an edit either saved
    // before the flag write, and is seen here, or saw 0 and applies its own start. Compared with `existing`, the
    // snapshot the legs were started from, so an A -> B -> A double edit starts nothing. BOTH starts are queued in this
    // one synchronous block (startSubStream reaches startTranscoder before its first await), so a later edit's
    // start queues behind them and a disable's stop generation covers both; awaiting the main start first would let
    // a stale sub address land after a newer edit's. Starts are serialised per camera (#478). A failure is logged and
    // never fails the enable. The detection legs follow the same rule, compared with the row they were started from: a
    // detection save in between saw a disabled camera and left them alone, and nothing else would stop sound (#1365).
    const fresh = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
    if (fresh) {
      const reapply = [];
      if (JSON.stringify({ ...fresh, disabled: 0 }) !== JSON.stringify({ ...startedFrom, disabled: 0 })) reapply.push(applyDetectionLegs(fresh));
      if (fresh.rtsp_url !== existing.rtsp_url) {
        reapply.push(startTranscoder(fresh.id, fresh.rtsp_url, fresh.mediamtx_path, fresh.name)
          .catch((e) => logger.error(`[enable] applying the address saved during the enable failed: ${e.message}`)));
      }
      if (fresh.sub_rtsp_url !== existing.sub_rtsp_url) {
        reapply.push((subConfigured(fresh) ? startSubStream(fresh) : stopSubStream(fresh))
          .catch((e) => logger.error(`[enable] applying the sub-stream address saved during the enable failed: ${e.message}`)));
      }
      await Promise.all(reapply);
    }
  }
  const answer = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!answer) return sendError(res, 404, 'camera.not_found'); // deleted during the waits above; the delete stopped its streams (#1409)
  res.json(publicCamera(answer, true));
}));

// Motion-detection settings for a camera (admin). Applies immediately — starts/stops/restarts
// the detector to match. `zone` is {x,y,w,h} in 0..1 frame fractions, or null for the whole frame.
router.put('/:id/detection', requireAdmin, asyncHandler(async (req, res) => {
  const existing = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!existing) return sendError(res, 404, 'camera.not_found');
  const {
    motion_enabled, zone, sensitivity, cooldown_s, confirm_s, schedule_enabled, start, end,
    source, motion_mqtt_topic, motion_mqtt_value, snapshot_url,
    sound_enabled, sound_sensitivity, sound_confirm_s, sound_cooldown_s,
    record_clips,
  } = req.body || {};

  // Keep-on-absent, same as every other field below (issue #443) — an omitted `motion_enabled`
  // used to hard-code OFF, a trap for any future caller that sends a partial body.
  const enabled = motion_enabled === undefined ? existing.detect_motion_enabled : motion_enabled ? 1 : 0;
  const recordClips = record_clips === undefined ? existing.detect_record_clips : record_clips ? 1 : 0;
  const zoneJson = zone === undefined ? existing.detect_zone : serializeZone(zone);
  // Detection source: only the known values; anything else falls back to the current value. 'onvif'
  // is only honoured for a camera that advertised a motion topic (onvif_motion_capable) — otherwise
  // it degrades to frame-diff so a stale/forged request can't leave the camera on a dead source.
  const detectSource =
    source === undefined
      ? existing.detect_source
      : source === 'mqtt'
      ? 'mqtt'
      : source === 'onvif' && existing.onvif_motion_capable
      ? 'onvif'
      : 'framediff';
  const motionTopic =
    motion_mqtt_topic === undefined ? existing.motion_mqtt_topic : (motion_mqtt_topic?.trim() || null);
  const motionValue =
    motion_mqtt_value === undefined ? existing.motion_mqtt_value : (motion_mqtt_value?.trim() || null);
  // ⚠️ The client no longer receives the snapshot password (issue #271), so it cannot send it back —
  // which means a plain save would WIPE it. resolveUrlPassword carries the stored one forward, but
  // only while the submitted URL still points at the same protocol/host/username/path. Retype the
  // host and the password is dropped rather than silently forwarded to somewhere else.
  //
  // A password can also arrive on its OWN: the detection screen autosaves only what changed (#444), so
  // typing a password with the address untouched sends `{ snapshot_password }` alone. Ignoring it and
  // answering 200 made the screen say "Saved" for a change that never happened (0.33.1 release review,
  // finding F1). It now applies to the address already stored, stripped of its old password first
  // (otherwise resolveUrlPassword's rule 1 would keep the old one). So it can only ever land on the
  // host the operator already chose.
  // ⚠️ With nothing usable to attach it to (no stored address, or one that does not parse, where the
  // strip returns ''), it is deliberately NOT a 400. The autosave queue merges a failed patch into every
  // later one (detectionSaves.js), so a 400 here would block every later detection save for the camera.
  // Nor may it fall through to resolveUrlPassword(''), which returns null and would WIPE an unparseable
  // stored address. Those cases keep the stored value, as 0.33.0 did (fix-round review of this change).
  const typedSnapPassword =
    typeof req.body?.snapshot_password === 'string' && req.body.snapshot_password !== '' ? req.body.snapshot_password : null;
  const strippedStored = typedSnapPassword && existing.snapshot_url ? stripUrlPassword(existing.snapshot_url) : '';
  const snapUrl =
    snapshot_url !== undefined
      ? resolveUrlPassword({
          submitted: snapshot_url,
          stored: existing.snapshot_url,
          password: req.body?.snapshot_password,
        })
      : typedSnapPassword && strippedStored !== ''
      ? resolveUrlPassword({
          submitted: strippedStored,
          stored: existing.snapshot_url,
          password: typedSnapPassword,
        })
      : existing.snapshot_url;
  const sens =
    sensitivity === undefined
      ? existing.detect_sensitivity
      : Math.min(100, Math.max(1, Math.round(Number(sensitivity)) || 50));
  const cooldown =
    cooldown_s === undefined ? existing.detect_cooldown_s : Math.max(1, Math.round(Number(cooldown_s)) || 60);
  const confirm =
    confirm_s === undefined ? existing.detect_confirm_s : Math.max(0, Math.round(Number(confirm_s)) || 0);
  // Alert-window schedule. start/end are minutes since midnight (0..1439) in the app timezone; the
  // frontend converts to/from HH:MM. start > end means the window wraps midnight.
  const clampMin = (v, fb) => (v === undefined ? fb : Math.min(1439, Math.max(0, Math.round(Number(v)) || 0)));
  const schedEnabled = schedule_enabled === undefined ? existing.detect_schedule_enabled : schedule_enabled ? 1 : 0;
  const startMin = clampMin(start, existing.detect_start);
  const endMin = clampMin(end, existing.detect_end);
  // Sound detection (its own enable + sensitivity/confirm/cooldown; shares the schedule above).
  const soundEnabled = sound_enabled === undefined ? existing.detect_sound_enabled : sound_enabled ? 1 : 0;
  const soundSens =
    sound_sensitivity === undefined
      ? existing.sound_sensitivity
      : Math.min(100, Math.max(1, Math.round(Number(sound_sensitivity)) || 50));
  const soundConfirm =
    sound_confirm_s === undefined ? existing.sound_confirm_s : Math.max(0, Math.round(Number(sound_confirm_s)) || 0);
  const soundCooldown =
    sound_cooldown_s === undefined ? existing.sound_cooldown_s : Math.max(1, Math.round(Number(sound_cooldown_s)) || 120);

  db.prepare(
    `UPDATE cameras SET detect_motion_enabled = ?, detect_zone = ?, detect_sensitivity = ?,
       detect_cooldown_s = ?, detect_confirm_s = ?, detect_schedule_enabled = ?, detect_start = ?,
       detect_end = ?, detect_source = ?, motion_mqtt_topic = ?, motion_mqtt_value = ?,
       snapshot_url = ?, detect_sound_enabled = ?, sound_sensitivity = ?, sound_confirm_s = ?,
       sound_cooldown_s = ?, detect_record_clips = ? WHERE id = ?`
  ).run(
    enabled, zoneJson, sens, cooldown, confirm, schedEnabled, startMin, endMin,
    detectSource, motionTopic, motionValue, snapUrl,
    soundEnabled, soundSens, soundConfirm, soundCooldown, recordClips, req.params.id
  );

  const updated = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  // Apply to the live frame-diff detector now (a disabled camera's detector starts when it's
  // re-enabled). startMotionDetector itself no-ops for the 'mqtt' source, so switching a camera to
  // MQTT here stops any running frame-diff leg; switching back to frame-diff starts it.
  if (!updated.disabled) {
    // The ONVIF motion subscription runs when the camera is on the 'onvif' source, and is stopped otherwise.
    // The ring follows all three reasons a camera can want it (clipRingWanted) — turning detection
    // clips off must not take the Record button away with them, and now a wake-only camera's edit
    // must not drop its buffer either. reconcileClipRing (issue #387) so this stays one implementation
    // with index.js/cameras.js's /assign/children.js instead of a fifth copy free to drift from them.
    await applyDetectionLegs(updated);
  }
  // Re-subscribe MQTT so a new/changed/removed motion topic takes effect immediately.
  refreshMqttConnection();
  res.json(publicCamera(updated, true));
}));

// Dedicated assignment endpoint: attach (or unattach with child_id: null) a camera to a child.
// Admin-only (owner decision 2026-10-10, #552): which child a camera belongs to decides whether that
// camera's nights are tracked at all, so unassigning one stops tracking exactly as switching the child's
// `track_sleep` off does, and left open it would let a caregiver do what PUT /api/children/:id refuses.
router.put('/:id/assign', requireAdmin, asyncHandler(async (req, res) => {
  const existing = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!existing) return sendError(res, 404, 'camera.not_found');
  const { child_id } = req.body || {};
  if (!childExists(child_id)) return sendError(res, 400, 'child.not_found');
  db.prepare('UPDATE cameras SET child_id = ? WHERE id = ?').run(child_id || null, req.params.id);
  // See clearStalePrimaryPointers in lib/primaryCamera.js (#655). Synchronous, straight after the UPDATE, so no other request can
  // run between the two.
  clearStalePrimaryPointers(existing.id);
  const updated = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  // Child assignment drives the activity-only sleep-motion leg (motionLegWanted keys off child_id), so
  // (un)assigning may start or stop it. No-op for a camera already covered by the frame-diff alert leg.
  //
  // clipRingWanted keys off child_id too, now that wake clips are a reason to buffer (issue #387) — this
  // route was the gap an adversarial review found: assigning a camera to a sleep-tracked child left the
  // wake-only ring unarmed until the next periodic reconcile (up to 5 min, and this is the path someone
  // actually takes to reach wake-clip eligibility — create child, assign camera, THEN toggle tracking).
  // Unassigning was worse: with no periodic stop path at the time (see index.js), the ring never stopped
  // at all. That half is fixed too, but reconciling here still matters so it's immediate, not eventual.
  if (!updated.disabled) {
    // Both claimed before the wait, as in applyDetectionLegs (#1365).
    const motion = motionLegWanted(updated) ? startMotionDetector(updated) : stopMotionDetector(updated.id);
    reconcileClipRing(updated);
    await motion.catch(() => {});
  }
  // Through publicCamera like every other camera response. This route used to be open to caregivers, and
  // it was the ONLY site in this file returning the raw row — which handed rtsp_url, with the stream
  // password embedded in it, plus the ONVIF and talk credentials, to any signed-in caregiver. See
  // GHSA-43c3-wrx8-fq39. Only an admin reaches this line now, but isAdminRequest(req) stays rather than a
  // hard-coded `true`: defence in depth, so removing the gate above can never hand a caregiver the admin
  // edit-form shape again.
  res.json(publicCamera(updated, isAdminRequest(req)));
}));

router.delete('/:id', requireAdmin, asyncHandler(async (req, res) => {
  const existing = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!existing) return sendError(res, 404, 'camera.not_found');
  // #719 review: an on-demand recording in progress would be cut AFTER the purge removed its row, leaving a video
  // with no row and, since recordings have no retention, on disk for good. Refused before anything is stopped or
  // deleted. A 409 with a readable reason, not a 5xx (Cloudflare strips 5xx bodies). A recording already stopped
  // and still being cut, and a wake clip, are not refused here: their writers delete their own file when the
  // row has gone (lib/recordings.js).
  if (isRecording(existing.id)) {
    return sendError(res, 409, 'camera.recording_remove_blocked');
  }
  // The reason (`purgeFailureReason`, lib/entityPurge.js) is English and stays so; the sentence around it is translated.
  const refusal = (res, e) => sendError(res, 409, 'camera.delete_refused', { params: { reason: purgeFailureReason(e) } });
  // #719 re-review: the purge's folder check (a link inside the clips folder leading outside it) is pure, so it
  // runs HERE, before any leg is stopped. Found only inside purgeCamera, the refusal came after the stops below,
  // and the camera stayed dark (no stream, no alerts, no activity samples) until the 5-minute reconcile, with
  // every retry starting the gap again. Same 409 and reason as a failure in the purge itself.
  try {
    preflightCameraPurge(existing.id);
  } catch (e) {
    logger.error(`Refused to delete camera ${req.params.id}:`, e.message);
    return refusal(res, e);
  }
  await stopTranscoder(req.params.id);
  await stopSubStream(existing).catch(() => {});
  await stopDetectionLegs(req.params.id);
  // #373: a deleted camera's observation clocks go, tombstones included (a stopped camera keeps its own
  // until the idle sweep, so its next start still reports the restart).
  forgetObservationClocks(req.params.id);
  // #454: and its motion alert stamp. DELETE is the ONLY route that clears it: a settings save, a rename, an
  // assign and an enable/disable all keep the cooldown on purpose (see the header over `motionAlertStamps`), and
  // this comes AFTER the stop above. That stop waits for the process to exit for at most FORCE_KILL_TIMEOUT_MS
  // (3 s, then it resolves either way), so a stdout frame can still drain after it and re-stamp a deleted camera
  // once: a known, documented residual (one number per UUID), not guarded. The ORDER (stop, then forget) is not
  // covered by a test: the route tests plant a stamp and have no running detector to race.
  forgetMotionAlert(req.params.id);
  // #555 bullet 10: the two other per-camera cooldown maps (ONVIF and MQTT motion), cleared here for the same reason
  // and the same reason only: a deleted camera's id is never seen again. Not on a stop or an edit.
  forgetOnvifAlert(req.params.id);
  forgetMqttMotionAlert(req.params.id);
  try {
    await removePath(existing.mediamtx_path);
    await removePath(hlsPathName(existing.mediamtx_path)); // sibling AAC/HLS path
  } catch (e) {
    // Log but don't block deletion of the DB record.
    logger.error('Failed to remove MediaMTX path:', e.message);
  }
  // #554: deleting a camera deletes EVERYTHING that belongs to it - its bed transitions and their snapshot
  // JPEGs, activity samples, alert history with its clips and snapshots, recordings, camera events, sensor
  // readings, clip dir and segment ring - then the camera row, last. See lib/entityPurge.js for the order
  // and why. The legs above are stopped first so nothing is still writing for it. If a file cannot be
  // removed the purge throws before the camera row goes: the camera stays and the admin can retry. A 409, not a
  // 500 (#719 review): Cloudflare strips 5xx bodies, so the Remove modal would have shown "Request failed (500)"
  // instead of this reason.
  try {
    purgeCamera(req.params.id);
  } catch (e) {
    logger.error(`Failed to delete camera ${req.params.id}:`, e.message);
    // The camera stays, so bring it straight back (#719 re-review) rather than leave it dark until the 5-minute
    // reconcile: its MediaMTX path (removed above) and its legs, as the enable route does. Not if it was
    // disabled: then nothing was running. A failure here is logged; the reconcile is still the backstop.
    const cam = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
    if (cam && !cam.disabled) {
      try {
        await upsertPath(cam.mediamtx_path);
        // Read again after that wait: switched off or deleted meanwhile, it must not be started (#1409).
        const current = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
        if (current && !current.disabled) await startCameraLegs(current);
      } catch (re) {
        logger.error(`Could not restart camera ${req.params.id} after the failed delete (the reconcile will):`, re.message);
      }
    }
    return refusal(res, e);
  }
  // #1409: and the streams, for the same reason. The row still said "enabled" while the legs above were being stopped, so a
  // watchdog or a Restart stream could queue a start behind those stops. Everything queued while the row existed is
  // cancelled here; anything later finds no row. All three are claimed before the first wait.
  const streams = Promise.all([stopTranscoder(req.params.id), stopSubStream(existing).catch(() => {})]);
  await stopDetectionLegs(req.params.id); // a save may have started them while the row was still there (#1365)
  await streams;
  await removePathsOfDeleted(existing);
  res.status(204).end();
}));

export default router;
