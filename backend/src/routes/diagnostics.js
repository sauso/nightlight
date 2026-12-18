import { Router } from 'express';
import os from 'os';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import db, { DB_LAYOUT } from '../db.js';
import { dataDirFrom, layoutConflict } from '../lib/dataPaths.js';
import { logger } from '../lib/logger.js';
import { getPathStatus } from '../lib/mediamtx.js';
import { mqttStatus, getReading } from '../lib/mqttClient.js';
import { esphomeStatus } from '../lib/esphomeManager.js';
import { getRecentEvents } from '../lib/cameraEvents.js';
import { getRecentDetectionEvents } from '../lib/detectionEvents.js';
import { pushConfigured, pushEnabled } from '../lib/push.js';
import { pushoverConfigured, pushoverEnabled } from '../lib/pushover.js';
import { findCredentialLeak } from '../lib/urlCredentials.js';
import { createIdentityRedactor } from '../lib/identityRedaction.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { knownLanguage, DEFAULT_LANGUAGE } from '../lib/languages.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// A one-click "support bundle" a self-hoster can attach to a GitHub issue. It's deliberately a
// REDACTED snapshot of everything useful for diagnosing a problem — build/version, host + runtime
// info, the (secret-free) app + camera + detection config, live stream/MQTT/push status, recent
// detection + camera-history events, and the in-memory server log buffer.
//
// SECURITY: this must never leak credentials. Every field below is an explicit allow-list, and
// anything sensitive (RTSP/ONVIF/talk/MQTT/Pushover/Firebase passwords + tokens, snapshot URLs
// that can embed Basic-auth) is reduced to a boolean "is it set?" rather than its value. Admin-only.
//
// PRIVACY (#547): it must not say who the household is either. A child's name, and the camera names people
// choose after their children, are replaced by Child N / Camera N / User N (lib/identityRedaction.js), the
// birthday is left out, and the result is CHECKED before it is sent, like the credentials. What stays is a
// decision, not an oversight: camera/MQTT addresses and topics, the timezone and event times are what a
// connection or a bedtime bug is diagnosed from. SECURITY.md lists both halves; keep it in step.

let appVersion = 'unknown';
try {
  appVersion = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')).version;
} catch { /* leave as unknown */ }

function envOrNull(name) {
  const v = process.env[name];
  return v && v !== 'unknown' ? v : null;
}

// Split an RTSP URL into non-secret address parts. Query values and fragments are deliberately not
// included: supported cameras use query parameters both for ordinary stream selection and for opaque
// access tokens, and firmware does not provide a reliable naming convention that can be deny-listed.
// The pathname is sufficient to identify the endpoint without publishing either kind of value.
function rtspAddress(url) {
  try {
    const u = new URL(url);
    return {
      host: u.hostname,
      port: u.port,
      path: u.pathname || '',
      username: u.username || '',
      hasPassword: !!u.password,
    };
  } catch {
    return { host: '', port: '', path: '', username: '', hasPassword: false };
  }
}

const mb = (n) => Math.round((n / 1024 / 1024) * 10) / 10;

// Allow-listed, secret-free view of one camera row.
function safeCamera(cam) {
  const addr = rtspAddress(cam.rtsp_url || '');
  const subAddr = rtspAddress(cam.sub_rtsp_url || '');
  return {
    id: cam.id,
    name: cam.name,
    child_id: cam.child_id || null,
    mediamtx_path: cam.mediamtx_path,
    sort_order: cam.sort_order,
    created_at: cam.created_at,
    // Address (no credentials)
    rtsp_host: addr.host,
    rtsp_port: addr.port,
    rtsp_path: addr.path,
    rtsp_username: addr.username,
    rtsp_has_password: addr.hasPassword,
    has_sub_stream: !!(cam.sub_rtsp_url && cam.sub_rtsp_url.trim()),
    sub_rtsp_path: subAddr.path,
    has_snapshot_url: !!(cam.snapshot_url && cam.snapshot_url.trim()),
    // Capabilities
    ptz_supported: cam.ptz_supported,
    ptz_relative: cam.ptz_relative,
    backchannel_supported: cam.backchannel_supported,
    talk_backend: cam.talk_backend || null,
    talk_configured: !!(cam.talk_backend && cam.talk_username && cam.talk_password),
    onvif_has_credentials: !!(cam.onvif_username || cam.onvif_password),
    onvif_profile_token_set: !!cam.onvif_profile_token,
    discovery_source: cam.discovery_source || null,
    // Detection config (non-secret)
    detect_motion_enabled: cam.detect_motion_enabled,
    detect_sound_enabled: cam.detect_sound_enabled,
    detect_schedule_enabled: cam.detect_schedule_enabled,
    detect_source: cam.detect_source,
    detect_sensitivity: cam.detect_sensitivity,
    detect_cooldown_s: cam.detect_cooldown_s,
    detect_confirm_s: cam.detect_confirm_s,
    detect_start: cam.detect_start,
    detect_end: cam.detect_end,
    sound_sensitivity: cam.sound_sensitivity,
    sound_confirm_s: cam.sound_confirm_s,
    sound_cooldown_s: cam.sound_cooldown_s,
    motion_mqtt_topic: cam.motion_mqtt_topic || null,
    has_motion_mqtt_value: !!cam.motion_mqtt_value,
    mqtt_topic: cam.mqtt_topic || null,
  };
}

// One Camera history row as the bundle carries it: WHO did it (#552) becomes only whether it was a person
// or the system. This bundle is made to be attached to a public GitHub issue, and a username is often a
// real first name; whether a person or a watchdog restarted a camera is what a diagnosis needs, not which
// person. Every other field is passed through as before. Destructured out rather than allow-listed so the
// row keeps every column an existing reader expects.
function bundleCameraEvent({ actor_user_id, actor_username, ...ev }) {
  return { ...ev, actor: actor_user_id != null || actor_username != null ? 'person' : 'system' };
}

const router = Router();

router.get('/', requireAuth, requireAdmin, asyncHandler(async (req, res) => {
  try {
    const settings = db.prepare('SELECT * FROM settings WHERE id = ?').get('app') || {};
    const cameras = db.prepare('SELECT * FROM cameras ORDER BY sort_order, created_at').all();
    // primary_camera_id (#655): which camera a child's sleep is scored from is the first thing to check when
    // a night looks wrong, and NULL (automatic: first enabled camera in sort_order) is a meaningful answer.
    // ORDER BY: the alias a child gets ("Child 1") is its position here, so the order must be the same on
    // every call. The birthday is not selected at all (#547): nothing in sleep tracking reads it.
    const childRows = db.prepare('SELECT id, name, color, created_at, primary_camera_id FROM children ORDER BY created_at, id').all();
    const userRows = db.prepare('SELECT username, first_name, last_name, role FROM users ORDER BY created_at, id').all();
    // Every name the history tables remember, not just the live ones: a camera renamed or removed since a row
    // was written is not in `cameras`, and its old name is still in that row (and in `detail`).
    const cameraNames = db.prepare(
      `SELECT camera_id, camera_name FROM camera_events UNION SELECT camera_id, camera_name FROM detection_events`
    ).all();
    const actorUsernames = db.prepare(
      'SELECT DISTINCT actor_username FROM camera_events WHERE actor_username IS NOT NULL'
    ).all().map((r) => r.actor_username);
    const ident = createIdentityRedactor({ children: childRows, cameras, users: userRows, cameraNames, actorUsernames });
    // Same keys and shapes as before (open clients, existing tests); values replaced. `birthday` stays as a
    // key so nothing that reads the row breaks, and is always null.
    const children = childRows.map((c) => ({
      id: c.id,
      name: ident.childAlias(c.id),
      birthday: null,
      color: c.color,
      created_at: c.created_at,
      primary_camera_id: c.primary_camera_id,
    }));

    const camerasWithStatus = await Promise.all(
      cameras.map(async (cam) => {
        const safe = safeCamera(cam);
        return {
          ...safe,
          // A camera's name is very often a child's (#547): the alias is the same one its history rows and
          // log lines carry, so "Camera 2" can be followed through the whole bundle.
          name: ident.cameraAlias(cam.id),
          // Skip the MediaMTX query for a disabled camera — its path is removed, so it would 404 and log
          // "path not found". It's intentionally off; report not-ready without asking.
          stream_status: cam.disabled ? { ready: false, tracks: [] } : await getPathStatus(cam.mediamtx_path),
          mqtt_reading: cam.mqtt_topic ? getReading(cam.mqtt_topic) : null,
        };
      })
    );

    const bundle = {
      report: 'nightlight-diagnostics',
      note: 'Redacted support bundle — contains configuration and recent logs, but no passwords or tokens. ' +
        'Children, cameras and user accounts are replaced by Child 1, Camera 1, User 1 (numbered in the order the ' +
        'app lists them) and birthdays are left out. Still included: camera and MQTT addresses and topics, the ' +
        'timezone, and the times of events (which show when a child slept). Review before sharing.',
      // So a reader can tell "this install has no names" from "the names were replaced" (the same reason
      // `[redacted]` marks a removed query string).
      redaction: { identity: 'aliased', birthday: 'omitted' },
      generated_at: new Date().toISOString(),

      app: {
        version: appVersion,
        git_sha: envOrNull('NIGHTLIGHT_GIT_SHA'),
        git_ref: envOrNull('NIGHTLIGHT_GIT_REF'),
        build_time: envOrNull('NIGHTLIGHT_BUILD_TIME'),
      },

      system: {
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        uptime_seconds: Math.round(process.uptime()),
        timezone: process.env.TZ || (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return null; } })(),
        memory_mb: (() => { const m = process.memoryUsage(); return { rss: mb(m.rss), heap_used: mb(m.heapUsed), heap_total: mb(m.heapTotal), external: mb(m.external) }; })(),
        host: { total_mem_mb: mb(os.totalmem()), free_mem_mb: mb(os.freemem()), loadavg: os.loadavg().map((n) => Math.round(n * 100) / 100), os_release: os.release() },
        env: {
          data_dir_set: !!process.env.DATA_DIR,
          public_host_set: !!process.env.PUBLIC_HOST,
          jwt_secret_set: !!process.env.JWT_SECRET,
          puid: process.env.PUID || null,
          pgid: process.env.PGID || null,
        },
        // #553 phase 2a (added): where the opened database is ('private' or 'legacy'), and whether a copy the start-up
        // move set aside waits for a decision. The same two values as GET /api/about; no paths, so nothing to redact.
        data_layout: DB_LAYOUT,
        layout_conflict: layoutConflict(dataDirFrom()),
      },

      settings: {
        // Free text an admin types; a household name is a plausible choice. Support needs to know only
        // whether it was changed.
        app_name: settings.app_name === 'Nightlight' ? 'Nightlight' : '(customised)',
        timezone: settings.timezone,
        font_choice: settings.font_choice,
        temp_unit: settings.temp_unit,
        // #1282: the household language the app actually uses, mapped as GET /api/settings maps it (a value not in the
        // registry reads 'en'), so the bundle never carries free text from that column.
        language: knownLanguage(settings.language) ?? DEFAULT_LANGUAGE,
        ptz_step: settings.ptz_step,
        accent_color: settings.accent_color,
        live_color: settings.live_color,
        offline_color: settings.offline_color,
        mqtt_enabled: settings.mqtt_enabled,
        mqtt_host: settings.mqtt_host || null,
        mqtt_port: settings.mqtt_port || null,
        mqtt_username: settings.mqtt_username || null,
        mqtt_password_set: !!settings.mqtt_password,
      },

      integrations: {
        mqtt: mqttStatus(),
        // Device labels, addresses, keys and readings never belong in a support bundle.
        esphome: {
          configured: db.prepare('SELECT COUNT(*) AS n FROM esphome_devices').get().n,
          devices: esphomeStatus().map((s) => ({ id: s.id, connected: s.state === 'connected',
            encrypted: s.encrypted, error_code: s.error_code })),
        },
        firebase_push: { enabled: pushEnabled(), configured: pushConfigured() },
        pushover: { enabled: pushoverEnabled(), configured: pushoverConfigured() },
      },

      counts: {
        cameras: cameras.length,
        children: children.length,
        users: userRows.length,
        admins: userRows.filter((u) => u.role === 'admin').length,
      },

      cameras: camerasWithStatus,
      children,

      // `camera_name` in these rows is the name AT THE TIME of the event, so it is replaced by the alias of
      // the row's camera_id, not looked up by text (a renamed or removed camera has no current name).
      recent_detection_events: getRecentDetectionEvents(100).map((ev) => ({ ...ev, camera_name: ident.cameraAlias(ev.camera_id) })),
      camera_history: getRecentEvents(200).map((ev) => ({ ...bundleCameraEvent(ev), camera_name: ident.cameraAlias(ev.camera_id) })),
      server_logs: logger.getRecent(),
    };

    // The names that remain are in free text (`server_logs`, each row's `detail`), written by call sites
    // this file does not control: replace them wherever they occur (#547). Plain objects and strings only;
    // anything else is passed through and caught by the check below.
    // NOT scrubbed, and not checked: text this file or the platform writes, which no person typed. The note
    // ("camera and MQTT addresses") would be rewritten for a household whose camera is called "Camera"; the
    // timezone (`America/Phoenix`) for a child called Phoenix, which would remove the one fact a bedtime-off-
    // by-an-hour bug is diagnosed from (found in code review). `app` and `system` are version strings, the
    // runtime and the timezone; `counts` are numbers. Anything else, including a camera's own settings, is
    // scrubbed: a child called "Motion" will see `detect_source` read "Camera 1", a known limit (SECURITY.md).
    const EXEMPT_KEYS = new Set(['report', 'note', 'redaction', 'app', 'system', 'counts']);
    const scrubExcept = (obj, keep) => Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [k, keep.has(k) ? v : ident.scrub(v)])
    );
    const published = scrubExcept(bundle, EXEMPT_KEYS);
    published.settings = scrubExcept(bundle.settings, new Set(['timezone']));
    // What the name check looks at: the same bundle without what was exempted above.
    const withoutExempt = (b) => {
      const { timezone, ...settings } = b.settings; // eslint-disable-line no-unused-vars
      return Object.fromEntries(Object.entries({ ...b, settings }).filter(([k]) => !EXEMPT_KEYS.has(k)));
    };

    // ...and then CHECK, rather than trust. Every field above is meant to be secret-free by
    // construction, but `server_logs` in particular is built from whatever child-process output
    // actually said — this is remediation step 2 of GHSA-wcgj-6p3c-vr9h (see cameras.js's camera
    // report for the original instance) applied to this bundle too: assert the invariant instead of
    // just describing it in this file's own header comment.
    const esphomeKeys = db.prepare('SELECT encryption_key FROM esphome_devices WHERE encryption_key IS NOT NULL').all().map((r) => r.encryption_key);
    const leak = findCredentialLeak(published) || esphomeKeys.map((key) => findCredentialLeak(published, key)).find(Boolean);
    if (leak) {
      logger.error(`[diagnostics] refused to send a bundle that still contained a credential: ${leak}`);
      return res.status(500).json({ error: 'Diagnostics bundle failed a safety check — nothing was sent. Please report this.' });
    }
    // The same check for names (#547), on what would be SENT, for the same reason: the scrub above passes a
    // class instance through untouched, and a future field is not in this file yet.
    const nameLeak = ident.findLeak(withoutExempt(published));
    if (nameLeak) {
      logger.error(`[diagnostics] refused to send a bundle that still contained a name: ${nameLeak}`);
      return res.status(500).json({ error: 'Diagnostics bundle failed a privacy check — nothing was sent. Please report this.' });
    }

    res.json(published);
  } catch (err) {
    logger.error(`[diagnostics] failed to build bundle: ${err.message}`);
    // 4xx (not 5xx): a reverse proxy replaces origin 5xx bodies, hiding the message.
    res.status(400).json({ error: `Failed to build diagnostics: ${err.message}` });
  }
}));

export default router;
