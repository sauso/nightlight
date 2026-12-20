// Translations phase 4 (issue #1282): every server error message a person can read, ONCE, with the code the browser translates it by.
//
// HOW IT WORKS. A route answers `{ error: '<English text>', code: '<code>' }` (lib/apiError.js builds it from this table). The English
// `error` is what every client has always received and still does. The browser looks `error.<code>` up in the language it is showing and
// falls back to the English text when it has no phrase for the code (an old language file, a code a newer server added, a language still
// `partial`). So nothing breaks when the two sides are out of step, and an answer without a code reads exactly as before.
//
// THE ENGLISH LIVES HERE AND IN frontend/src/locales/en.json, and a test (backend/test/error-catalogue.test.js) fails when the two differ:
// the text on an English screen is the server's text byte for byte, and a reworded message cannot silently stop being translated.
//
// RULES FOR AN ENTRY
//   - The key is the code. New codes are lower-case, dotted by area (`camera.name_required`). A code that routes already sent before this
//     table existed (`NOT_READY`, `DEMO_READ_ONLY`, `STALE_VERSION` ...) keeps its spelling and its meaning.
//   - ONE English text per entry. Two messages that shared a legacy code (setup's `INVALID_CAMERA` is "A camera id is required." in the
//     route and "Choose a valid camera." in the state module) are two entries: the answer keeps the legacy `code` and names the entry in
//     `key`, which the browser reads first (apiError.js).
//   - A message with a field in it uses {name} placeholders and the route passes `params`. A message that wraps an exception keeps the
//     exception's own text in a {detail} placeholder, which stays English whatever the language: it is a technical detail, not our wording.
//   - Never a child's name or any household detail in a text: this file is public.
//   - Adding an entry means adding `error.<code>` to frontend/src/locales/en.json with the same text (the test says which is missing).
export const ERRORS = Object.freeze({
  // The server's own answers, not any one route's (middleware/errorHandler.js).
  'server.error': 'Something went wrong on the server. Check the Nightlight logs for details.',
  'http.400': 'The request was not valid.',
  'http.404': 'Not found.',
  'http.405': 'That method is not allowed here.',
  'http.409': 'That conflicts with the current state. Reload the page and try again.',
  'http.413': 'The request is too large.',
  'http.415': 'Unsupported content type.',
  'http.422': 'The request could not be processed.',
  'db.foreign_key': 'That refers to something that no longer exists (it may have been deleted in another tab). Reload the page and try again.',

  // The first-run setup (routes/setup.js, lib/setupState.js). Codes are the ones the setup answers have always carried.
  DEMO_READ_ONLY: 'This is a read-only public demo - that action is disabled here.',
  INVALID_COMPLETION: 'Limited must be true or false.',
  INVALID_CAMERA: 'Choose a valid camera.',
  INVALID_PROGRESS: 'Choose a valid setup step and row version.',
  INVALID_TEST: 'Choose a valid monitor test and camera.',
  CAMERA_NOT_FOUND: 'Camera not found.',
  CAMERA_NOT_READY: 'Assign and enable the camera first.',
  NOT_READY: 'Complete the missing setup steps first.',
  SETUP_FINISHED: 'This setup state cannot be moved backwards.',
  STALE_VERSION: 'Setup changed. Reload and try again.',
  TEST_CHANGED: 'The camera or session changed. Start a new monitor test.',
  TEST_UNAVAILABLE: 'This monitor test has expired or was already confirmed.',
  'setup.camera_id_required': 'A camera id is required.',
  'setup.changes_limited': 'Too many setup changes. Try again later.',
  'setup.monitor_tests_limited': 'Too many monitor tests. Try again later.',
  'setup.progress_fields_invalid': 'Invalid progress fields.',

  // The camera routes (routes/cameras.js, translations phase 4b). A device's or library's own words (an ONVIF fault, ffprobe's output, a
  // purge's reason) travel as `{detail}` / `{reason}` and stay in English: they are what the camera said, not our sentence. The `camera.*_failed`
  // entries with no placeholder are only what is said when the device said nothing (lib/apiError.js sendDetailError).
  'camera.address_required': 'A camera IP address is required',
  'camera.alerts_change_failed': 'Could not change this camera\'s alerts right now. Nothing was changed; try again.',
  'camera.clip_protected': 'This clip is protected. Unprotect it first.',
  'camera.delete_refused': 'Could not delete everything for this camera ({reason}), so the camera was not removed. Try again, and check the server log if it keeps failing.',
  'camera.disabled': 'Camera is disabled',
  'camera.enabled_boolean': 'enabled must be true or false',
  'camera.frame_unavailable': 'Could not grab a frame right now',
  'camera.groups_invalid': 'groups must only hold {groups}, each true or false',
  'camera.ip_required': 'Camera IP address is required',
  'camera.mqtt_topic_text': 'mqtt_topic must be text or null',
  'camera.mqtt_topic_too_long': 'The MQTT topic is too long (at most {max} characters).',
  'camera.name_required': 'Name is required',
  'camera.no_alert_clip': 'No clip for this alert',
  'camera.no_alert_snapshot': 'No snapshot for this alert',
  'camera.no_ready_clip': 'No ready clip for this alert',
  'camera.no_transition_frame': 'No frame for this transition',
  'camera.not_found': 'Camera not found',
  'camera.not_nightlight_camera': 'This camera did not answer as a Nightlight Camera. Check that it is on, and that it was added by its IP address.',
  'camera.off_boolean': 'off must be true or false',
  'camera.onvif_address_invalid': 'Stored ONVIF address for this camera is invalid',
  'camera.onvif_probe_timeout': 'ONVIF probe timed out — the camera didn’t respond in time. Check the IP/port, that the camera is reachable, and the ONVIF username/password.',
  'camera.onvif_probe_failed': 'ONVIF probe failed',
  'camera.order_not_array': 'order must be an array of camera ids',
  'camera.order_too_long': 'order lists more cameras than there are',
  'camera.protected_boolean': 'protected must be a boolean',
  'camera.ptz_move_failed': 'PTZ move failed',
  'camera.ptz_unsupported': 'This camera does not support PTZ',
  'camera.reboot_failed': 'Camera reboot failed',
  'camera.reboot_unsupported': 'This camera cannot be rebooted over ONVIF',
  'camera.recording_remove_blocked': 'This camera is recording. Stop the recording first, then remove the camera.',
  'camera.recording_start_failed': 'Could not start recording',
  'camera.reorder_changes_sleep_camera': 'This move would change which camera is used for sleep tracking and the nightly timelapse of {names}, so the new order was not saved. An admin can choose a main camera that is turned on for {names} in their settings, after which tiles can be rearranged freely.',
  'camera.report_ip_required': 'Camera IP address is required to build a report.',
  'camera.report_unsafe': 'Could not build a report that is safe to share. Nothing was saved — please report this.',
  'camera.restart_failed': 'Restart failed',
  'camera.retry_boolean': 'retry must be true or false',
  'camera.search_limited': 'Too many camera searches. Try again in a minute.',
  'camera.search_not_found': 'Camera search not found.',
  'camera.sensor_id_invalid': '{field} must be a sensor id or null',
  'camera.sensor_not_humidity': 'That sensor is not a humidity sensor.',
  'camera.sensor_not_temperature': 'That sensor is not a temperature sensor.',
  'camera.sensor_unit_humidity': 'Nightlight reads humidity in %. That sensor reports another unit.',
  'camera.sensor_unit_temperature': 'Nightlight reads temperature in °C or °F. That sensor reports another unit.',
  'camera.sensor_unknown': 'That sensor is not reported by any ESPHome device.',
  'camera.stream_register_failed': 'Could not register stream with MediaMTX: {detail}',
  'camera.stream_reregister_failed': 'Could not re-register stream with MediaMTX: {detail}',
  'camera.stream_unreachable': 'Couldn\'t reach the camera stream: {detail}',
  'camera.stream_update_failed': 'Could not update stream: {detail}',
  'camera.talk_credentials_required': 'Enter the talk username and password first',
  'camera.talk_verification_failed': 'Verification failed',
  'child.not_found': 'Child not found',
  // The child and sleep routes (routes/children.js, lib/sleepReport.js, lib/photo.js; translations phase 4c). A message that quotes the screen's own
  // label ("In bed", "Fell asleep") is worded in French with the label the French screen shows. The re-score refusals are one entry per wording,
  // because the plural of "minute" and the three readings of a night are chosen on the server (the sentence is whole in each language).
  'child.name_not_text': 'Name must be text',
  'child.report_flag_invalid': 'Sleep report settings must be on or off (true or false)',
  'child.hold_flag_invalid': 'Hold alerts until asleep must be on or off (true or false)',
  'child.score_flag_invalid': 'Show sleep score must be on or off (true or false)',
  'child.name_required': 'Name is required',
  'child.color_invalid': 'Colour must be a hex colour like #F5D9A8',
  'child.birthday_invalid': 'Birthday must be a date like 2023-04-01',
  'child.bedtime_invalid': 'Bedtime must be a time like 19:00',
  'child.waketime_invalid': 'Wake time must be a time like 07:00',
  'child.primary_not_id': 'The sleep camera must be a camera id, or empty for automatic',
  'child.new_has_no_cameras': 'A new child has no cameras yet. Assign a camera to them first, then choose it in their settings.',
  'child.admin_only_fields': 'Only an admin can turn sleep tracking on or off, change the sleep window or choose the camera a child\'s sleep is measured from, or hold alerts until asleep. Your other changes were not saved.',
  'child.primary_not_assigned': 'That camera isn\'t assigned to this child. Assign it to them first, or choose another camera.',
  'child.recording_remove_blocked': 'One of this child\'s cameras is recording. Stop the recording first, then remove the child.',
  'child.delete_refused': 'Could not delete everything for this child ({reason}), so the child was not removed. Try again, and check the server log if it keeps failing.',
  'photo.not_data_url': 'Photo must be an image data URL',
  'photo.bad_type': 'Photo must be a JPEG, PNG or WebP image',
  'photo.too_large': 'Photo is too large — try a smaller image',
  'sleep.date_format': 'date must be YYYY-MM-DD',
  'sleep.context_invalid': 'context must be "stored" or "current", or "auto" on a read',
  'sleep.context_auto_store': 'context=auto is only for reading a night. To save it, use context=stored, or context=current (or no context) for today\'s settings.',
  'sleep.no_stored_context': 'This night has no saved settings that can be used (it was saved before the app recorded them, or what was saved can\'t be read). Recompute it with the current settings instead.',
  'sleep.context_changed': 'This night was saved again while you were looking at it. Close this and open Recompute again.',
  'sleep.recompute_reviewed': 'This night can\'t be recomputed: it was corrected in the morning review, and a corrected night is locked. To change it, change or remove the correction ("Change what you told us about this night"). The saved summary has been left as it is.',
  'sleep.stored_camera_missing': 'The camera this night was saved from no longer exists, so it cannot be re-scored with those settings. Nothing was saved. Recompute with the current settings instead.',
  'sleep.rescore_aged_out': 'This night can\'t be re-scored: its minute-by-minute data has aged out (kept 30 days). The saved summary has been left as it is.',
  'sleep.rescore_too_little_watched_one': 'This night can\'t be re-scored: the camera\'s video was only seen for {minutes} minute of it. That is too little to score it the way it now reads (a night needs at least {min}% of its window watched to be scored at all, and {empty}% before it can be called "no one in the bed"); the video was missing for the rest, or that part of the data has aged out. The saved summary has been left as it is.',
  'sleep.rescore_too_little_watched_other': 'This night can\'t be re-scored: the camera\'s video was only seen for {minutes} minutes of it. That is too little to score it the way it now reads (a night needs at least {min}% of its window watched to be scored at all, and {empty}% before it can be called "no one in the bed"); the video was missing for the rest, or that part of the data has aged out. The saved summary has been left as it is.',
  'sleep.rescore_no_longer_scored_no_sleep': 'This night can\'t be re-scored: re-scored with the current rules it no longer counts as a scored night (it now reads "no clear sleep"). This is not because data is missing or has aged out. The saved summary has been left as it is.',
  'sleep.rescore_no_longer_scored_off': 'This night can\'t be re-scored: re-scored with the current rules it no longer counts as a scored night (it now reads "sleep tracking is off for this child"). This is not because data is missing or has aged out. The saved summary has been left as it is.',
  'sleep.rescore_no_longer_scored_other': 'This night can\'t be re-scored: re-scored with the current rules it no longer counts as a scored night (it now reads "{status}"). This is not because data is missing or has aged out. The saved summary has been left as it is.',
  'sleep.would_blank_notified_wake': 'This night already has a wake time a parent was notified about. Recomputing would have cleared it back to unknown, so nothing was saved — the existing wake time has been left as it is.',
  'sleep.settings_key_text': 'settings_key must be text',
  'sleep.settings_changed': 'The settings for this night changed while you were reviewing. Reload the page and check your times.',
  'sleep.timestamp_format': '{label} must be \'YYYY-MM-DD HH:MM:SS\' in UTC',
  'sleep.time_format': '{label} must be a time like 19:33',
  'sleep.event_not_in_night': '{label} is not an event of this night',
  'sleep.in_bed_event_invalid': 'true_in_bed_transition_id is not a got-into-bed event of this night',
  'sleep.note_text': 'note must be text',
  'sleep.nobody_in_bed_boolean': 'nobody_in_bed must be true or false',
  'sleep.nobody_or_times': 'Choose either "no one was in the bed" or the times, not both',
  'sleep.in_bed_after_asleep': '"In bed" can\'t be after "Fell asleep" — they go into bed first. Check both times.',
  'sleep.asleep_after_wake': '"Fell asleep" can\'t be after "Got up for the day". Check both times.',
  'sleep.in_bed_after_stored_asleep': '"In bed" can\'t be after the time they fell asleep — they go into bed first. Check "In bed", or give "Fell asleep" too.',
  'sleep.asleep_after_stored_wake': '"Fell asleep" can\'t be after the time they got up for the day. Check "Fell asleep", or give "Got up for the day" too.',
  'sleep.wake_before_stored_asleep': '"Got up for the day" can\'t be before the time they fell asleep, which this night already has. Check the time, or open "Change bedtime or fell-asleep time" and fix "Fell asleep" too.',
  'sleep.transition_not_in_night': 'Transition {id} is not part of this night',
  'sleep.verdict_invalid': 'Not a valid verdict for transition {id}',
  'sleep.reason_invalid': 'Not a valid reason for transition {id}',
  'sleep.report_period': 'period must be week or month',
  'sleep.report_date': 'date must be a real calendar date from {min} to {max}, as YYYY-MM-DD',
  'sleep.report_week_start': 'week_start must be a whole number from 1 (Monday) to 7 (Sunday)',
  // Settings, recordings, timelapses, ESPHome, the notification services, diagnostics and Tailscale (translations phase 4d). A message that
  // quotes a screen's own label is worded in French with the label the French screen shows. `tailscale.*` entries keep the legacy `code`
  // they were always sent with (busy, stop_uncertain ...); `auth.session_invalid` and `auth.admin_required` are shared with middleware/auth.js.
  'settings.mqtt_discovery_limited': 'Too many broker searches. Try again in a minute.',
  'settings.broker_search_not_found': 'Broker search not found.',
  'settings.clip_retention_range': 'days must be a whole number from 0 to 365 and max_gb from 0 to 2000',
  'settings.app_name_empty': 'App name cannot be empty',
  'settings.accent_color_invalid': 'Accent color must be a hex value like #F5D9A8',
  'settings.live_color_invalid': 'Live color must be a hex value like #F5D9A8',
  'settings.offline_color_invalid': 'Offline color must be a hex value like #F5D9A8',
  'settings.timezone_invalid': 'That timezone is not recognized',
  'settings.font_invalid': 'That font choice is not recognized',
  'settings.temp_unit_invalid': 'Temperature unit must be C or F',
  'settings.language_unavailable': 'That language is not available',
  'settings.ptz_step_range': 'PTZ step size must be a whole number between 1 and 100',
  'settings.preroll_range': 'Pre-roll must be between 0 and 30 seconds',
  'settings.postroll_range': 'Post-roll must be between 5 and 120 seconds',
  'settings.record_preroll_range': 'Record pre-roll must be between 0 and 60 seconds',
  'settings.record_max_range': 'Maximum recording length must be between 5 and 600 seconds',
  'settings.clip_days_range': 'Keep clips for must be between 0 and 365 days (0 = no day limit)',
  'settings.clip_cap_range': 'Storage cap must be between 0 and 2000 GB (0 = no size limit)',
  'settings.classify_audio_flag': 'Alert audio analysis must be on or off (0 or 1)',
  'settings.wake_clip_length_range': 'Wake clip length must be between 5 and 120 seconds',
  'settings.wake_clip_days_range': 'Keep wake clips for must be between 0 and 365 days (0 = keep forever)',
  'settings.offline_alert_range': 'Offline alert threshold must be between 1 and 1440 minutes',
  'settings.silence_alert_flag': 'Long-silence alerts must be switched on or off (true or false)',
  'settings.silence_alert_range': 'Long-silence alert threshold must be between 1 and 719 minutes',
  'settings.mqtt_port_range': 'The MQTT port must be a whole number between 1 and 65535 (leave it blank for 1883)',
  'settings.mqtt_tls_flag': 'This MQTT TLS setting must be on or off (true or false)',
  'settings.mqtt_broker_unusable': 'The MQTT broker is not usable: {detail}',
  'settings.mqtt_ca_not_text': 'The CA certificate must be text in PEM format.',
  'settings.mqtt_ca_too_long': 'The CA certificate text is too long.',
  'settings.mqtt_ca_private_key': 'That is a private key, not a certificate. Paste only the CA certificate (it begins with -----BEGIN CERTIFICATE-----) and never share the key.',
  'settings.mqtt_ca_none_found': 'No certificate found. Paste the CA certificate in PEM format, starting with -----BEGIN CERTIFICATE-----.',
  'settings.mqtt_ca_extra_text': 'The CA certificate field contains text that is not a certificate. Remove everything except the -----BEGIN CERTIFICATE----- blocks.',
  'settings.mqtt_ca_too_many': 'Too many certificates: at most {max} are accepted.',
  'settings.mqtt_ca_invalid': 'Certificate {n} of {total} is not a valid certificate.',
  'sleep.rewrite_invalid_apply': 'apply must be true or false',
  'sleep.rewrite_preview_required': 'Check what would change first, then update.',
  'sleep.rewrite_invalid_expect': 'expect must be a preview hash',
  'sleep.rewrite_in_progress': 'An update or undo is already running',
  'sleep.rewrite_changed_since_preview': 'Past nights changed since the check. Check what would change again.',
  'sleep.rewrite_invalid_batch': 'Choose a rewrite batch to undo',
  'sleep.rewrite_not_latest': 'Only the latest update can be undone',
  'sleep.rewrite_already_undone': 'This update has already been undone',
  'recording.limit_range': 'limit must be an integer from 1 to 200',
  'recording.cursor_invalid': 'before_created_at and before_id must be a valid cursor together',
  'recording.not_found': 'No recording for this id',
  'recording.thumbnail_not_found': 'No thumbnail for this id',
  'recording.protected_flag': 'protected must be a boolean',
  'recording.wake_clip_not_found': 'No ready wake clip for this id',
  'recording.protected': 'This clip is protected. Unprotect it first.',
  'recording.start_off': 'On-demand recording is turned off in Settings.',
  'recording.camera_disabled': 'This camera is disabled.',
  'recording.not_buffering': 'This camera isn’t buffering yet — it may be offline. Try again in a moment.',
  'recording.disk_low': 'Not enough free disk space to record.',
  'timelapse.not_found': 'No timelapse for this id',
  'timelapse.thumbnail_not_found': 'No thumbnail for this id',
  'esphome.search_limited': 'Too many device searches. Try again in a minute.',
  'esphome.search_not_found': 'Device search not found.',
  'esphome.device_not_found': 'Device not found.',
  'esphome.test_running': 'A connection test is already running.',
  'push.token_required': 'token is required',
  'push.token_too_long': 'token is too long (at most {max} characters)',
  'push.firebase_init_failed': 'Firebase failed to initialize from those files — check the server logs.',
  'push.service_key_missing': 'The Firebase service-account key (firebase-service-account.json) is missing from the data directory.',
  'push.service_key_invalid': 'firebase-service-account.json is present but is not a valid service-account key.',
  'push.google_services_missing': 'google-services.json is missing from the data directory.',
  'push.google_services_invalid': 'google-services.json is present but is missing required fields (app id / api key / project id / sender id).',
  'gotify.token_text': 'app_token must be text.',
  'gotify.token_invalid': 'The application token can only contain letters, digits, dots, hyphens and underscores. Copy it again from the Apps page of your Gotify server.',
  'gotify.url_and_token_required': 'A server URL and an application token are required to enable Gotify.',
  'gotify.not_configured': 'Set a server URL and application token first.',
  'gotify.rejected': 'Gotify rejected the message.',
  'ntfy.url_and_topic_required': 'A server URL and a topic are required to enable ntfy.',
  'ntfy.not_configured': 'Set a server URL and topic first.',
  'ntfy.rejected': 'ntfy rejected the message.',
  'pushover.field_text': '{field} must be text.',
  'pushover.not_configured': 'Save an application token and user/group key first.',
  'pushover.rejected': 'Pushover rejected the message.',
  'pushover.both_required': 'Both an application token and a user/group key are required.',
  'pushover.token_rejected': 'Pushover rejected the token or user/group key.',
  'pushover.unreachable': 'Couldn\'t reach Pushover to validate: {detail}',
  'diagnostics.safety_check': 'Diagnostics bundle failed a safety check — nothing was sent. Please report this.',
  'diagnostics.privacy_check': 'Diagnostics bundle failed a privacy check — nothing was sent. Please report this.',
  'diagnostics.build_failed': 'Failed to build diagnostics: {detail}',
  'tailscale.status_unavailable': 'The Tailscale address is not known right now.',
  'tailscale.enabled_only': 'Expected only enabled as a boolean.',
  'auth.session_invalid': 'Invalid or expired session',
  'auth.admin_required': 'Admin access required',
  'tailscale.could_not_save': 'The Tailscale setting could not be saved.',
  'tailscale.stop_uncertain': 'The tunnel daemon may still be running.',
  'tailscale.operation_failed': 'Tailscale could not complete the request.',
  'tailscale.consent_required': 'Tailscale needs HTTPS approval.',
  'tailscale.invalid_action': 'Invalid Tailscale action.',
  'tailscale.busy': 'A video address check is in progress. Try again in a moment.',
  'tailscale.video_address_not_applied': 'The video address could not be applied.',
  'tailscale.daemon_not_ready': 'The tunnel daemon is not ready.',
  'tailscale.reset_failed': 'Could not reset the Tailscale connection.',
  'tailscale.no_admin': 'Create the first admin account on your home network before turning on Tailscale.',
  'tailscale.host_network': 'Tailscale cannot be used with host networking or an unverified network. Give Nightlight its own address first.',
  'tailscale.not_installed': 'The Tailscale tunnel daemon is not installed.',
  'media.not_found': 'Not found.',
  'http.api_not_found': 'Not found',
  // Tailscale answers added after the first pass (same rules as the tailscale.* entries above).
  'tailscale.status_unreadable': 'Tailscale status is unavailable.',
  'tailscale.daemon_stopping': 'The tunnel daemon is still stopping.',
  'tailscale.daemon_start_failed': 'The tunnel daemon could not start.',
});

// `{name}` -> params.name, exactly as the browser's t() does it (frontend/src/lib/i18n.js interpolate), so the English a route sends and the
// English the browser builds from en.json are the same string.
const PLACEHOLDER = /\{(\w+)\}/g;
export const placeholdersOf = (text) => [...String(text).matchAll(PLACEHOLDER)].map((m) => m[1]);

// The English text for a code, with its params filled in. THROWS for an unknown code or a missing param: a typo must fail in a test,
// never reach a person as `{name}` or as a blank.
// `table` is the catalogue; a test passes its own to prove the param rules on an entry that has placeholders.
export function errorText(key, params = {}, table = ERRORS) {
  if (!Object.hasOwn(table, key)) throw new Error(`errorCatalogue: unknown error code "${key}"`);
  const text = table[key];
  const given = params ?? {}; // `null` is "no params" too (the default above only covers undefined)
  for (const name of placeholdersOf(text)) {
    if (!Object.hasOwn(given, name) || given[name] == null) throw new Error(`errorCatalogue: "${key}" needs the param "${name}"`);
    // Only a string or a finite number survives the trip to the browser unchanged: JSON turns NaN/Infinity into null (the browser would then
    // find no value and fall back to English while the English text here said "NaN"), and a Date becomes an ISO string here but not there.
    const value = given[name];
    if (typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) {
      throw new Error(`errorCatalogue: "${key}" param "${name}" must be a string or a finite number`);
    }
  }
  return text.replace(PLACEHOLDER, (_whole, name) => String(given[name]));
}
