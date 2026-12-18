import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import db from '../db.js';
import { createScanManager } from '../lib/cameraDiscovery.js';
import { discoverMqttBrokers } from '../lib/mqttDiscovery.js';
import { requireAuth, requireAdmin, optionalAuth, isAdminRequest } from '../middleware/auth.js';
import { refreshMqttConnection, mqttStatus, mqttBrokerUrl, parseMqttCa } from '../lib/mqttClient.js';
import { applyRecordingSettingsChange } from '../lib/clipCapture.js';
import { clipStorageStats, sweepClips } from '../lib/clipStorage.js';
import { wakeClipStats } from '../lib/recordings.js';
import { previewClipRetention } from '../lib/clipRetentionPreview.js';
import { rewritePastNights, undoRewrite, latestRewrite } from '../lib/sleepRewrite.js';
import { knownLanguage, DEFAULT_LANGUAGE } from '../lib/languages.js';

const router = Router();

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const VALID_FONTS = ['warm-serif', 'modern-sans', 'rounded-friendly', 'classic-serif'];
const VALID_TEMP_UNITS = ['C', 'F'];

function getSettings() {
  return db.prepare('SELECT * FROM settings WHERE id = ?').get('app');
}

// GET /settings answers WITHOUT a token, because the login screen needs the app name, colours and
// font before anyone can sign in. That makes the response an ALLOW-LIST, and the distinction is not
// stylistic: the settings table gains columns with nearly every feature, and several of those columns
// are credentials. A deny-list is correct only until the next migration, and then it silently leaks
// whatever was added.
//
// It already failed exactly that way. This function used to exclude the five mqtt_* columns and spread
// the rest, which was right when it was written and wrong the moment ntfy, Gotify and Pushover added
// their own token columns to the same table — those were served to any unauthenticated caller. See
// GHSA-qffc-965c-x74m. Adding a field here must be a deliberate act; forgetting to add one is a
// missing setting on a page, which is visible, rather than a leaked secret, which is not.
const PUBLIC_FIELDS = [
  'app_name',
  'accent_color',
  'live_color',
  'offline_color',
  'font_choice',
  'temp_unit',
  'timezone',
  // #1282: the household's language. Public because the signed-out screens (sign-in, invite, first-run setup) need it
  // before anyone is known; it is a registry code, never free text, and answer() below checks it on the way out.
  'language',
];

// Additionally returned to an ADMIN. These are the non-secret config values the admin settings forms
// bind. SettingsGeneral / SettingsCamera / SettingsRecording seed their form state from the SETTINGS
// CONTEXT — i.e. from THIS route's GET, which they re-read via refresh() after every save — so
// removing a name here blanks a form field. (They discard the PUT response body entirely; if you are
// looking for what constrains this list, it is the GET, not the PUT.) Nothing here is a credential —
// provider tokens and broker passwords are served only by their own admin-only /config routes, which
// mask them.
// Caregivers deliberately get PUBLIC_FIELDS only: every settings page that uses these is admin-gated
// in the UI, and PUT /settings is requireAdmin.
const ADMIN_FIELDS = [
  ...PUBLIC_FIELDS,
  'camera_offline_alert_enabled',
  'camera_offline_alert_minutes',
  'snooze_alert_enabled',
  'snooze_alert_minutes',
  'clip_pre_roll_s',
  'clip_post_roll_s',
  'clip_retention_days',
  'clip_retention_max_gb',
  'ondemand_enabled',
  'ondemand_pre_roll_s',
  'ondemand_max_duration_s',
  'ptz_step',
  'wake_clips_enabled',
  'wake_clip_seconds',
  'wake_clip_retention_days',
  'classify_alert_audio',
];

function pick(row, fields) {
  const out = {};
  for (const f of fields) if (f in row) out[f] = row[f];
  return out;
}

// pick(), plus the read-side check on the one field whose stored value must be a registry code (#1282): a language
// that is not in the registry (a hand edit, a restored backup, a language later removed from the list) is answered as
// English, the household default every install starts with, never as itself. Every answer of this router that carries
// settings goes through here, so a GET and a PUT reply cannot disagree.
function answer(row, fields) {
  const out = pick(row, fields);
  if ('language' in out) out.language = knownLanguage(out.language) ?? DEFAULT_LANGUAGE;
  return out;
}

// Public: the login screen (pre-authentication) also needs the app name/colors. optionalAuth attaches
// req.user when a valid token is present without rejecting when it isn't, so one route can serve both.
router.get('/', optionalAuth, (req, res) => {
  // This response now varies by credential — the same URL answers an anonymous visitor and an admin
  // differently. Any shared cache in front of the app must be told that, or it can serve one user's
  // body to another. The shipped SWAG config caches nothing here, so this changes nothing today; it
  // is for the operator who puts Cloudflare "Cache Everything" in front of their instance, which the
  // README's remote-access section makes a realistic deployment.
  res.set('Vary', 'Authorization');
  res.set('Cache-Control', 'private, no-store');
  // isAdminRequest, not a plain `req.user?.role === 'admin'` — see middleware/auth.js for why the
  // read must be own-property-only. Every route that varies a response SHAPE by role goes through
  // that one function so the copies cannot drift.
  const fields = isAdminRequest(req) ? ADMIN_FIELDS : PUBLIC_FIELDS;
  res.json(answer(getSettings(), fields));
});

// Admin-only: MQTT broker config for the Settings page form. The password itself is
// never sent back once saved - only whether one is currently set - the same
// "leave blank to keep current" pattern used for resetting a caregiver's password.
router.get('/mqtt', requireAuth, requireAdmin, (req, res) => {
  const s = getSettings();
  res.json({
    mqtt_enabled: !!s.mqtt_enabled,
    mqtt_host: s.mqtt_host || '',
    mqtt_port: s.mqtt_port || '',
    mqtt_username: s.mqtt_username || '',
    mqtt_password_set: !!s.mqtt_password,
    // TLS (#537), additive. The CA is a certificate, not a secret, so the form gets it back to show and edit; the
    // password still never leaves the server, only whether one is set.
    mqtt_tls: !!s.mqtt_tls,
    mqtt_tls_ca: s.mqtt_tls_ca || '',
    mqtt_tls_verify: s.mqtt_tls_verify !== 0,
  });
});

// Admin-only: live broker connection state, for the "Connected" indicator on the Settings hub.
router.get('/mqtt/status', requireAuth, requireAdmin, (req, res) => {
  res.json(mqttStatus());
});

// Find my MQTT broker (lib/mqttDiscovery.js). ONE admin-pressed search: Home Assistant first (an mDNS announcement, then the
// MQTT ports on that machine) and, only when that finds no broker, this server's own subnet. It shares one scan server-wide (a
// second press while one runs gets the same scan), is limited per admin like the ESPHome search, and answers `no-store`: a
// result is a list of private LAN addresses. The targets are never taken from the request; the body is ignored.
// Typical worst case is about 16 s (5 s listening, then up to 1012 checks, 48 at a time, a silent host costing 0.5 s). The scan
// manager stops EVERY search at 30 s and keeps what it had found; a network where many hosts hold a port open without
// answering (1.5 s each, so about 33 s for a full /24, found by the #1264 review) would be cut there. The card says 30 s.
const mqttDiscoveryLimiter = rateLimit({
  windowMs: 60_000, limit: 5, standardHeaders: true, legacyHeaders: false,
  // Per ADMIN, not per admin and address: the claim is "5 searches a minute per admin", and keying on the address too gave one
  // admin a fresh budget from every address (code review of #1261). The ESPHome search keys on both; this one is the scanner.
  keyGenerator: (req) => `mqtt-find|${req.user.id}`,
  message: { error: 'Too many broker searches. Try again in a minute.' },
});
// The broker already saved, as `host:port`, so the screen can mark it instead of offering it as new.
export function existingMqttHostsForDiscovery() {
  const s = db.prepare('SELECT mqtt_host, mqtt_port, mqtt_tls FROM settings WHERE id = ?').get('app');
  if (!s?.mqtt_host) return new Set();
  return new Set([`${s.mqtt_host}:${s.mqtt_port || (s.mqtt_tls ? 8883 : 1883)}`]);
}
// `mode: 'auto'` is the whole point of the one button (Home Assistant, then the subnet if nothing was found); the factory takes
// the search so a test can see which mode the route asks for.
export const createMqttDiscoveryScan = (discover = discoverMqttBrokers) => createScanManager({
  discover: (options) => discover({ ...options, mode: 'auto' }), existingHosts: existingMqttHostsForDiscovery,
});
let mqttDiscoveryScan = createMqttDiscoveryScan();
export function setMqttDiscoveryScanForTest(scan) { mqttDiscoveryScan = scan; }
router.post('/mqtt/discover', requireAuth, requireAdmin, mqttDiscoveryLimiter, (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json(mqttDiscoveryScan.start());
});
router.get('/mqtt/discover/:scanId', requireAuth, requireAdmin, (req, res) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.scanId)) {
    return res.status(404).json({ error: 'Broker search not found.' });
  }
  const scan = mqttDiscoveryScan.get(req.params.scanId);
  if (!scan) return res.status(404).json({ error: 'Broker search not found.' });
  res.set('Cache-Control', 'private, no-store');
  return res.json({ done: scan.done, candidates: scan.candidates, sourceErrors: scan.sourceErrors, endsAt: scan.endsAt });
});

// Admin-only: recording storage usage + where clips live, for the Settings → Recording display.
router.get('/clip-storage', requireAuth, requireAdmin, (req, res) => {
  // Wake clips are reported alongside the alert clips they sit next to on disk: they are a NEW
  // automatic consumer, and their length/retention settings only mean something if you can see what
  // they are actually costing.
  // #932: wakeClips retains its all-wake meaning for existing clients; protected wake use is extra.
  res.json({ ...clipStorageStats(), wakeClips: wakeClipStats() });
});

// Admin-only: what saving these two limits would delete RIGHT NOW (#395), so the Recording form can ask first.
// A dry run of the same sweep PUT /api/settings runs when either limit changes (lib/clipRetentionPreview.js).
// It changes no clips and no settings and answers with counts, bytes and one timestamp only. (Not "strictly
// read-only": any authenticated request refreshes the session's last-seen time in requireAuth.)
// A limit that is given is held to the same range as the save, so a value the save would refuse is refused here
// too. A limit that is OMITTED means "keep what is stored", exactly as in PUT /api/settings, where an absent
// field is left alone: the form sends only the limits the person changed (a page left open in an old tab would
// otherwise re-send a stale limit and trigger a sweep nobody was asked about), so the preview must combine the
// changed limit with the CURRENT stored one, as the save will. Strict whole numbers: parseInt would read "5abc"
// as 5 and a preview of a limit that is not the one saved is worse than none.
router.get('/clip-retention-preview', requireAuth, requireAdmin, (req, res) => {
  const whole = (v, max) => (typeof v === 'string' && /^\d{1,6}$/.test(v) && Number(v) <= max ? Number(v) : null);
  const stored = getSettings();
  const days = req.query.days === undefined ? stored.clip_retention_days : whole(req.query.days, 365);
  const maxGb = req.query.max_gb === undefined ? stored.clip_retention_max_gb : whole(req.query.max_gb, 2000);
  if (days === null || maxGb === null) {
    return res.status(400).json({ error: 'days must be a whole number from 0 to 365 and max_gb from 0 to 2000' });
  }
  res.json(previewClipRetention({ days, maxGb }));
});

function rewriteError(res, error) {
  if (error.status && error.reason) return res.status(error.status).json({ error: error.message, reason: error.reason });
  throw error;
}

router.get('/sleep-rewrite', requireAuth, requireAdmin, (req, res) => {
  res.json(latestRewrite());
});

router.post('/sleep-rewrite', requireAuth, requireAdmin, (req, res) => {
  const { apply, expect } = req.body || {};
  if (apply !== undefined && typeof apply !== 'boolean') {
    return res.status(400).json({ error: 'apply must be true or false', reason: 'invalid_apply' });
  }
  if (apply === true && (typeof expect !== 'string' || !/^[0-9a-f]{64}$/.test(expect))) {
    return res.status(400).json({ error: 'Check what would change first, then update.', reason: 'preview_required' });
  }
  if (expect !== undefined && (typeof expect !== 'string' || !/^[0-9a-f]{64}$/.test(expect))) {
    return res.status(400).json({ error: 'expect must be a preview hash', reason: 'invalid_expect' });
  }
  try {
    return res.json(rewritePastNights({ apply: apply === true, expect, userId: req.user.id }));
  } catch (error) { return rewriteError(res, error); }
});

router.post('/sleep-rewrite/undo', requireAuth, requireAdmin, (req, res) => {
  try {
    return res.json(undoRewrite({ batchId: req.body?.batch_id }));
  } catch (error) { return rewriteError(res, error); }
});

function isValidTimezone(tz) {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

router.put('/', requireAuth, requireAdmin, (req, res) => {
  const existing = getSettings();
  const {
    app_name, accent_color, live_color, offline_color, timezone, font_choice,
    temp_unit, mqtt_enabled, mqtt_host, mqtt_port, mqtt_username, mqtt_password,
    mqtt_tls, mqtt_tls_ca, mqtt_tls_verify,
    ptz_step, clip_pre_roll_s, clip_post_roll_s, clip_retention_days, clip_retention_max_gb,
    ondemand_enabled, ondemand_pre_roll_s, ondemand_max_duration_s,
    wake_clips_enabled, wake_clip_seconds, wake_clip_retention_days, classify_alert_audio,
    camera_offline_alert_enabled, camera_offline_alert_minutes,
    snooze_alert_enabled, snooze_alert_minutes, language,
  } = req.body || {};

  if (app_name !== undefined && !app_name.trim()) {
    return res.status(400).json({ error: 'App name cannot be empty' });
  }
  for (const [label, value] of [
    ['Accent color', accent_color],
    ['Live color', live_color],
    ['Offline color', offline_color],
  ]) {
    if (value !== undefined && !HEX_COLOR.test(value)) {
      return res.status(400).json({ error: `${label} must be a hex value like #F5D9A8` });
    }
  }
  if (timezone !== undefined && !isValidTimezone(timezone)) {
    return res.status(400).json({ error: 'That timezone is not recognized' });
  }
  if (font_choice !== undefined && !VALID_FONTS.includes(font_choice)) {
    return res.status(400).json({ error: 'That font choice is not recognized' });
  }
  if (temp_unit !== undefined && !VALID_TEMP_UNITS.includes(temp_unit)) {
    return res.status(400).json({ error: 'Temperature unit must be C or F' });
  }
  // #1282: the household language. Absent = keep the stored one (written out below, never `language || 'en'`, which
  // would reset a household's language on every save from a form or an older client that does not send it). Present =
  // a code knownLanguage accepts, stored as the REGISTRY's code ('en-GB' stores 'en'); anything else, including null,
  // '' and any non-string, is a 400 and nothing is saved. Unlike a person's own language (PUT /api/auth/me) it cannot
  // be cleared: the column is NOT NULL and a household always has a language.
  let languageVal = existing.language;
  if (language !== undefined) {
    languageVal = knownLanguage(language);
    if (!languageVal) return res.status(400).json({ error: 'That language is not available' });
  }
  let ptzStepVal = existing.ptz_step;
  if (ptz_step !== undefined) {
    const n = parseInt(ptz_step, 10);
    if (!Number.isFinite(n) || n < 1 || n > 100) {
      return res.status(400).json({ error: 'PTZ step size must be a whole number between 1 and 100' });
    }
    ptzStepVal = n;
  }
  // Recording clip length. Bounds keep the segmenter ring sane and the disk safe.
  let preRoll = existing.clip_pre_roll_s;
  if (clip_pre_roll_s !== undefined) {
    const n = parseInt(clip_pre_roll_s, 10);
    if (!Number.isFinite(n) || n < 0 || n > 30) {
      return res.status(400).json({ error: 'Pre-roll must be between 0 and 30 seconds' });
    }
    preRoll = n;
  }
  let postRoll = existing.clip_post_roll_s;
  if (clip_post_roll_s !== undefined) {
    const n = parseInt(clip_post_roll_s, 10);
    if (!Number.isFinite(n) || n < 5 || n > 120) {
      return res.status(400).json({ error: 'Post-roll must be between 5 and 120 seconds' });
    }
    postRoll = n;
  }
  const clipLenChanged = preRoll !== existing.clip_pre_roll_s || postRoll !== existing.clip_post_roll_s;

  // On-demand recording. The pre-roll drives the segmenter ring depth (like the clip pre-roll), so a
  // change here has to re-arm the rings too. Cap it at 60s: the ring holds that much video for every
  // camera continuously, and reaching back further than a minute isn't what the button is for.
  let ondEnabled = existing.ondemand_enabled;
  if (ondemand_enabled !== undefined) ondEnabled = ondemand_enabled ? 1 : 0;
  let ondPreRoll = existing.ondemand_pre_roll_s;
  if (ondemand_pre_roll_s !== undefined) {
    const n = parseInt(ondemand_pre_roll_s, 10);
    if (!Number.isFinite(n) || n < 0 || n > 60) {
      return res.status(400).json({ error: 'Record pre-roll must be between 0 and 60 seconds' });
    }
    ondPreRoll = n;
  }
  let ondMaxDur = existing.ondemand_max_duration_s;
  if (ondemand_max_duration_s !== undefined) {
    const n = parseInt(ondemand_max_duration_s, 10);
    if (!Number.isFinite(n) || n < 5 || n > 600) {
      return res.status(400).json({ error: 'Maximum recording length must be between 5 and 600 seconds' });
    }
    ondMaxDur = n;
  }
  // Turning the feature on or off, or changing its pre-roll, changes which cameras need a ring and how
  // deep it must be — so both need the same re-arm as a clip-length change.
  const ondemandChanged =
    ondEnabled !== existing.ondemand_enabled || ondPreRoll !== existing.ondemand_pre_roll_s;
  // Retention. 0 disables a bound; otherwise days 1-365, cap 1-2000 GB.
  let retentionDays = existing.clip_retention_days;
  if (clip_retention_days !== undefined) {
    const n = parseInt(clip_retention_days, 10);
    if (!Number.isFinite(n) || n < 0 || n > 365) {
      return res.status(400).json({ error: 'Keep clips for must be between 0 and 365 days (0 = no day limit)' });
    }
    retentionDays = n;
  }
  let retentionGb = existing.clip_retention_max_gb;
  if (clip_retention_max_gb !== undefined) {
    const n = parseInt(clip_retention_max_gb, 10);
    if (!Number.isFinite(n) || n < 0 || n > 2000) {
      return res.status(400).json({ error: 'Storage cap must be between 0 and 2000 GB (0 = no size limit)' });
    }
    retentionGb = n;
  }
  const retentionChanged =
    retentionDays !== existing.clip_retention_days || retentionGb !== existing.clip_retention_max_gb;

  // Wake clips: on/off, clip length, and their own retention. Length is bounded at 120s because the
  // whole point is a bounded clip — an average wake runs ~19 minutes, and capturing wakes end to end
  // would be ~1.1 GiB a night. Retention takes 0 = keep forever, matching the clip-retention idiom
  // above, but note wake clips accrue every night whether or not anyone looks at them.
  let wakeEnabled = existing.wake_clips_enabled;
  if (wake_clips_enabled !== undefined) wakeEnabled = wake_clips_enabled ? 1 : 0;
  // #1159: strict switch parsing prevents a string "false" from silently enabling analysis.
  if (classify_alert_audio !== undefined && ![true, false, 1, 0].includes(classify_alert_audio)) {
    return res.status(400).json({ error: 'Alert audio analysis must be on or off (0 or 1)', field: 'classify_alert_audio' });
  }
  const classifyAlertAudio = classify_alert_audio === undefined ? existing.classify_alert_audio : Number(Boolean(classify_alert_audio));
  // Turning wake clips on or off changes which cameras clipRingWanted() says need a ring (issue #387)
  // — same re-arm as on-demand's own on/off, below.
  const wakeClipsChanged = wakeEnabled !== existing.wake_clips_enabled;
  let wakeSeconds = existing.wake_clip_seconds;
  if (wake_clip_seconds !== undefined) {
    const n = parseInt(wake_clip_seconds, 10);
    if (!Number.isFinite(n) || n < 5 || n > 120) {
      return res.status(400).json({ error: 'Wake clip length must be between 5 and 120 seconds' });
    }
    wakeSeconds = n;
  }
  let wakeRetentionDays = existing.wake_clip_retention_days;
  if (wake_clip_retention_days !== undefined) {
    const n = parseInt(wake_clip_retention_days, 10);
    if (!Number.isFinite(n) || n < 0 || n > 365) {
      return res.status(400).json({ error: 'Keep wake clips for must be between 0 and 365 days (0 = keep forever)' });
    }
    wakeRetentionDays = n;
  }

  // Offline-camera alert: enable flag + threshold in whole minutes (1–1440).
  let offlineAlertEnabled = existing.camera_offline_alert_enabled;
  if (camera_offline_alert_enabled !== undefined) {
    offlineAlertEnabled = camera_offline_alert_enabled ? 1 : 0;
  }
  let offlineAlertMinutes = existing.camera_offline_alert_minutes;
  if (camera_offline_alert_minutes !== undefined) {
    const n = parseInt(camera_offline_alert_minutes, 10);
    if (!Number.isFinite(n) || n < 1 || n > 1440) {
      return res.status(400).json({ error: 'Offline alert threshold must be between 1 and 1440 minutes' });
    }
    offlineAlertMinutes = n;
  }

  // Long-silence notice (#552, lib/silences.js): enable flag + threshold in whole minutes (1-719).
  // ⚠️ Why the ceiling is 719 and not 720: one silence is capped at 720 minutes (the snooze route in
  // routes/cameras.js) and the notice fires only on MORE than the threshold, so 719 is the largest value at which
  // the longest single silence still notifies. At 720 or above only silences chained by renewals could, and the
  // setting would read like "off" to anyone who tried one long silence. 0 is refused rather than meaning "off":
  // the switch is the off.
  //
  // Both are validated STRICTLY, unlike the parseInt / truthiness of the fields above (PR #664 review, reproduced):
  // parseInt reads 59.5 as 59 and 1e100 as 1, and truthiness stores the string "false" as ON, so a mistyped or
  // hostile value would silently become a different setting. Only a whole number (a number, or a string of digits)
  // and only true/false/1/0 are accepted. The older fields keep their behaviour; tightening them is out of scope.
  let snoozeAlertEnabled = existing.snooze_alert_enabled;
  if (snooze_alert_enabled !== undefined) {
    if (![true, false, 1, 0].includes(snooze_alert_enabled)) {
      return res.status(400).json({ error: 'Long-silence alerts must be switched on or off (true or false)' });
    }
    snoozeAlertEnabled = snooze_alert_enabled ? 1 : 0;
  }
  let snoozeAlertMinutes = existing.snooze_alert_minutes;
  if (snooze_alert_minutes !== undefined) {
    const v = snooze_alert_minutes;
    const n = Number.isInteger(v) ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
    if (!(n >= 1 && n <= 719)) {
      return res.status(400).json({ error: 'Long-silence alert threshold must be between 1 and 719 minutes' });
    }
    snoozeAlertMinutes = n;
  }

  // MQTT broker host and port (#543). Validated HERE, before anything is written: a bad value used to be stored,
  // then make `mqtt.connect` throw, so the request answered 500 with the value already saved and the rest of this
  // handler skipped, and on every later boot the same call took the process down. A blank port means "the default
  // (1883)" and is stored as NULL, exactly as before; a blank host means "not configured".
  let mqttPortVal = existing.mqtt_port;
  if (mqtt_port !== undefined) {
    // Only a string or a number can be a port. `String(['1883'])` is "1883", so without this an array would pass.
    const s = typeof mqtt_port === 'string' || typeof mqtt_port === 'number' ? String(mqtt_port).trim() : 'not a number';
    if (!mqtt_port || s === '') {
      mqttPortVal = null;
    } else {
      const n = /^\d+$/.test(s) ? parseInt(s, 10) : NaN;
      if (!(n >= 1 && n <= 65535)) {
        return res.status(400).json({ error: 'The MQTT port must be a whole number between 1 and 65535 (leave it blank for 1883)' });
      }
      mqttPortVal = n;
    }
  }
  // TLS (#537). The two switches are strict (true/false/1/0 only): `"false"` is truthy, and turning verification
  // off by a mistyped value is a security downgrade nobody asked for. `field` names the control the message belongs
  // to, so the form can show it next to that control instead of in a banner (additive; `error` is unchanged).
  const tlsFlag = (v, current) => (v === undefined ? current : v ? 1 : 0);
  for (const [name, v] of [['mqtt_tls', mqtt_tls], ['mqtt_tls_verify', mqtt_tls_verify]]) {
    if (v !== undefined && ![true, false, 1, 0].includes(v)) {
      return res.status(400).json({ error: 'This MQTT TLS setting must be on or off (true or false)', field: name });
    }
  }
  const mqttTlsVal = tlsFlag(mqtt_tls, existing.mqtt_tls);
  const mqttTlsVerifyVal = tlsFlag(mqtt_tls_verify, existing.mqtt_tls_verify);
  let mqttTlsCaVal = existing.mqtt_tls_ca;
  if (mqtt_tls_ca !== undefined) {
    try { mqttTlsCaVal = parseMqttCa(mqtt_tls_ca); } catch (e) {
      return res.status(400).json({ error: e.message, field: 'mqtt_tls_ca' });
    }
  }
  const mqttHostVal = mqtt_host !== undefined ? (mqtt_host || '').trim() || null : existing.mqtt_host;
  if ((mqtt_host !== undefined || mqtt_port !== undefined || mqtt_tls !== undefined) && mqttHostVal) {
    try { mqttBrokerUrl(mqttHostVal, mqttPortVal, { tls: !!mqttTlsVal }); } catch (e) {
      return res.status(400).json({ error: `The MQTT broker is not usable: ${e.message}` });
    }
  }

  db.prepare(
    `UPDATE settings
     SET app_name = ?, accent_color = ?, live_color = ?, offline_color = ?, timezone = ?, font_choice = ?,
         temp_unit = ?, mqtt_enabled = ?, mqtt_host = ?, mqtt_port = ?, mqtt_username = ?, mqtt_password = ?,
         mqtt_tls = ?, mqtt_tls_ca = ?, mqtt_tls_verify = ?,
         ptz_step = ?, clip_pre_roll_s = ?, clip_post_roll_s = ?, clip_retention_days = ?, clip_retention_max_gb = ?,
         camera_offline_alert_enabled = ?, camera_offline_alert_minutes = ?,
         snooze_alert_enabled = ?, snooze_alert_minutes = ?,
         ondemand_enabled = ?, ondemand_pre_roll_s = ?, ondemand_max_duration_s = ?,
         wake_clips_enabled = ?, wake_clip_seconds = ?, wake_clip_retention_days = ?, classify_alert_audio = ?,
         language = ?
     WHERE id = ?`
  ).run(
    app_name?.trim() || existing.app_name,
    accent_color || existing.accent_color,
    live_color || existing.live_color,
    offline_color || existing.offline_color,
    timezone || existing.timezone,
    font_choice || existing.font_choice,
    temp_unit || existing.temp_unit,
    mqtt_enabled !== undefined ? (mqtt_enabled ? 1 : 0) : existing.mqtt_enabled,
    mqttHostVal,
    mqttPortVal,
    mqtt_username !== undefined ? (mqtt_username || '').trim() || null : existing.mqtt_username,
    mqtt_password ? mqtt_password : existing.mqtt_password, // blank submission keeps the existing one
    mqttTlsVal,
    mqttTlsCaVal,
    mqttTlsVerifyVal,
    ptzStepVal,
    preRoll,
    postRoll,
    retentionDays,
    retentionGb,
    offlineAlertEnabled,
    offlineAlertMinutes,
    snoozeAlertEnabled,
    snoozeAlertMinutes,
    ondEnabled,
    ondPreRoll,
    ondMaxDur,
    wakeEnabled,
    wakeSeconds,
    wakeRetentionDays,
    classifyAlertAudio,
    languageVal,
    'app'
  );
  refreshMqttConnection();
  // New pre/post-roll changes the required ring depth, and on-demand/wake-clips changes what wants the
  // ring at all — re-evaluate every enabled camera's ring against the new settings.
  //
  // #446: this used to STOP AND RESTART every enabled camera's segmenter for ANY of these changes —
  // which deleted every ring segment and cleared every hold (stopSegmenter's clearHolds), destroying an
  // active recording, a wake-clip hold, or a detection clip mid-extraction, on nothing more than an
  // admin editing a pre-roll number. applyRecordingSettingsChange resizes a running, still-wanted ring
  // IN PLACE instead (no restart needed — depth is a plain field the janitor re-reads every tick), and
  // only stops a camera that no longer wants the ring at ALL — deferring even that stop while an
  // in-flight capture still holds it, so the stop happens on a later reconcile once the hold clears
  // rather than destroying that capture's footage. See clipCapture.js's reconcileClipRing.
  if (clipLenChanged || ondemandChanged || wakeClipsChanged) {
    applyRecordingSettingsChange();
  }
  // Tighter retention should apply now, not just at the next 15-min sweep.
  if (retentionChanged) {
    try { sweepClips(); } catch { /* logged inside */ }
  }
  // PUT is requireAdmin, so it answers with the admin view. No client reads this body — all five
  // callers discard it and re-read via GET — but it is filtered anyway: before the allow-list, this
  // line returned the whole row minus the five mqtt_* columns, which handed the ntfy/Gotify/Pushover
  // tokens to the admin's browser on every save. Same class as GHSA-qffc-965c-x74m, much less severe
  // because it needs an admin session, and closed here rather than left as the one path still spraying
  // credentials into a page.
  res.json(answer(getSettings(), ADMIN_FIELDS));
});

export default router;
