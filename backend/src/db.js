import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { isDemoModeActive } from './middleware/demoMode.js';
import { dataDirFrom, ensurePrivateDir, present, privateDirOf, resolveDbPath } from './lib/dataPaths.js';

const DATA_DIR = dataDirFrom();
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true }); // fence-ok: the data directory itself; CLIPS_DIR is named only in a SQL comment below

// #553 phase 2a: the database lives in DATA_DIR/private/ (0700), or at the top level on an install the start-up
// move has not reached (lib/dataPaths.js has the rule). This file only RESOLVES; it never moves anything, so a
// start without the image's start-up script cannot split a database from its WAL or open an empty copy next to it.
export const DB_PATH = resolveDbPath(DATA_DIR);
// 'private' or 'legacy', as opened: what About and the diagnostics bundle report (routes/about.js, diagnostics.js).
export const DB_LAYOUT = path.dirname(DB_PATH) === privateDirOf(DATA_DIR) ? 'private' : 'legacy';
// A fresh install creates private/ itself, 0700 by an explicit chmod, BEFORE SQLite creates the file in it (SQLite
// does not create folders, and a folder made under UMASK=022 would be 0755).
if (DB_LAYOUT === 'private' && !present(DB_PATH)) ensurePrivateDir(DATA_DIR);

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ── Everything below, to the COMMIT at the bottom, runs as ONE transaction. ────────────────────────
//
// SQLite has transactional DDL, and the migrations at the bottom of this file badly need it. They are
// groups of ALTER TABLE statements behind a single sentinel-column check, and each db.exec used to
// autocommit on its own — so an interruption (power loss, OOM kill, a `docker stop` landing mid-
// upgrade) could leave a group half applied, permanently, with no way back. Both orderings failed, and
// both were reproduced:
//
//   • Sentinel added LAST — the activity_samples group adds `motion_out_level` and then
//     `motion_out_peak`, and the guard tests the second. Crash between them and the guard is still
//     false, so the next boot re-runs the first ALTER and throws `duplicate column name` — AT MODULE
//     LOAD, before the server starts. Every subsequent restart repeats it identically. The install is
//     bricked and needs manual sqlite3 surgery.
//   • Sentinel added FIRST — the ntfy group and about a dozen others. Crash after the sentinel and the
//     guard is true forever, the remaining columns never arrive, db.js loads "fine", and the failure
//     surfaces later as `no such column: ntfy_server_url` the first time that feature is used.
//
// Wrapping the whole schema section rather than each group individually is deliberate: it is a
// two-line change instead of twenty scattered ones, it cannot be half-applied by someone adding a new
// group and forgetting the wrapper, and there is no partial state worth preserving — a boot either
// brings the schema fully up to date or leaves it exactly as it was, and retries next time.
//
// Rollback needs no explicit handler. If anything in here throws, module load fails and the process
// dies with the transaction still open, and SQLite discards an uncommitted transaction when the
// connection goes — including on a hard kill, where the next open rolls the journal back. Measured,
// not assumed: stalling a migration group mid-way and SIGKILLing the process leaves 0 of that group's
// 6 columns applied and the next boot completes all 6, while the same experiment without this
// transaction leaves 2 of 6 committed and permanently torn.
//
// An earlier version of this block registered a process.once('exit') ROLLBACK as belt and braces. It
// was removed: it is unreachable as a fix — 'exit' fires only when the process is already ending, at
// which point the connection close does the same job — and every mutation of it (inverting its guard,
// making it unconditional, deleting it outright) left the suite green, i.e. nothing could hold it
// honest. Its comment also claimed it covered a caller that CATCHES the import error and keeps
// running, which is exactly the case it cannot help: nothing has exited, so the handler never fires
// and the transaction stays open holding the write lock. Nothing does that today (index.js imports
// this module statically), but if anything ever needs to, the fix is a try/catch with an explicit
// ROLLBACK around the section — not an exit hook. See issue #258.
db.exec('BEGIN');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'caregiver',
    first_name TEXT,
    last_name TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS children (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    birthday TEXT,
    color TEXT NOT NULL DEFAULT '#F5D9A8',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS cameras (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    rtsp_url TEXT NOT NULL,
    child_id TEXT,
    mediamtx_path TEXT UNIQUE NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    mqtt_topic TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (child_id) REFERENCES children(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    id TEXT PRIMARY KEY DEFAULT 'app',
    app_name TEXT NOT NULL DEFAULT 'Nightlight',
    accent_color TEXT NOT NULL DEFAULT '#F5D9A8',
    live_color TEXT NOT NULL DEFAULT '#7FBFA3',
    offline_color TEXT NOT NULL DEFAULT '#E08585',
    timezone TEXT NOT NULL DEFAULT 'UTC',
    font_choice TEXT NOT NULL DEFAULT 'warm-serif',
    temp_unit TEXT NOT NULL DEFAULT 'C',
    mqtt_host TEXT,
    mqtt_port INTEGER,
    mqtt_username TEXT,
    mqtt_password TEXT
  );

  -- One row per login. The JWT carries this row's id (see routes/auth.js) - a request
  -- is only valid if this row still exists, which is what makes both "sign out this
  -- device" and "delete this caregiver" take effect immediately rather than waiting
  -- for the token to naturally expire.
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    user_agent TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- A persistent history of camera up/down/restart events, so "was that the camera or
  -- my phone?" can be answered after the fact from the app itself, not just by SSHing in
  -- to read docker logs. camera_name is denormalized (copied in at insert time) rather
  -- than joined, so the history survives the camera being deleted or renamed - it's a
  -- record of what happened, not a live foreign-key relationship. No FK to cameras for
  -- the same reason. Pruned by lib/cameraEvents.js so it can't grow unbounded.
  --
  -- actor_user_id / actor_username (#552): WHO did it, for the events a person causes (a silence, a
  -- restart or a reboot from the tile). NULL = the system (a watchdog, a crashed stream). Copied in at
  -- insert time like camera_name, so renaming or deleting the account cannot rewrite what happened. The
  -- username, never first_name: anyone can set their own first name (PUT /api/auth/me), only an admin can
  -- set a username, and it is UNIQUE. Also added by a guarded ALTER below, for upgrades.
  CREATE TABLE IF NOT EXISTS camera_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    camera_id TEXT NOT NULL,
    camera_name TEXT NOT NULL,
    type TEXT NOT NULL,
    detail TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    actor_user_id TEXT,
    actor_username TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_camera_events_created_at ON camera_events(created_at);

  -- Detection alerts (motion now, sound later): a separate history from camera_events
  -- above, because "the baby stirred / there's crying" is a different question from "was
  -- the camera up?" and is surfaced as its own "Recent alerts" view. Same denormalized,
  -- pruned, FK-free shape as camera_events (see lib/detectionEvents.js).
  CREATE TABLE IF NOT EXISTS detection_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    camera_id TEXT NOT NULL,
    camera_name TEXT NOT NULL,
    type TEXT NOT NULL,
    detail TEXT,
    protected INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_detection_events_created_at ON detection_events(created_at);
  CREATE INDEX IF NOT EXISTS idx_detection_events_cam_time ON detection_events(camera_id, created_at);

  -- Historical temperature/humidity samples, one row per camera per sample tick (see
  -- lib/sensorSampler.js). MQTT temp/humidity is otherwise live-only (getReading in mqttClient);
  -- this persists it over time so the app can chart trends and (Stage 2) correlate overnight
  -- warmth with wake-ups. Same denormalized, FK-free, pruned shape as the event tables above -
  -- camera_id is a loose reference, not a foreign key, so history survives a camera being removed.
  CREATE TABLE IF NOT EXISTS sensor_readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    camera_id TEXT NOT NULL,
    temperature REAL,
    humidity REAL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_sensor_readings_cam_time ON sensor_readings(camera_id, created_at);

  -- #506: independent raw ESPHome history. The camera readers never use these tables; the one sleep-side reader is
  -- lib/sleepSensor.js (#917, SELECT only), whose result is stored as a SHADOW beside each night
  -- (sleep_nights.wake_at_sensor / sensor_rejects) and changes no wake, figure, push or alert.
  CREATE TABLE IF NOT EXISTS esphome_devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    host TEXT NOT NULL,
    port INTEGER NOT NULL DEFAULT 6053,
    encryption_key TEXT,
    child_id TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS esphome_entities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id INTEGER NOT NULL,
    object_id TEXT NOT NULL,
    child_id TEXT,
    kind TEXT NOT NULL,
    name TEXT,
    device_class TEXT,
    unit TEXT,
    state_class INTEGER,
    entity_category INTEGER,
    first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen_at TEXT,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_esphome_entity_active
    ON esphome_entities(device_id, object_id) WHERE active = 1;
  -- bucket is a UTC epoch minute. last is the last valid update, a zero included.
  -- For a numeric sensor, mean/min/max describe the valid NON-ZERO updates and n
  -- counts them; nzero counts the updates of exactly 0, which on the sensors this
  -- was built for usually mean "no reading" (#506 review, round 2; see
  -- esphomeManager.js acceptState). For a binary sensor a 0 is data: it counts in
  -- n and mean, and nzero stays 0. n=0 marks a binary carry-over, or a numeric
  -- minute of only zeros and/or missing updates. nmiss counts updates flagged
  -- without a valid reading.
  CREATE TABLE IF NOT EXISTS esphome_readings (
    entity_id INTEGER NOT NULL,
    bucket INTEGER NOT NULL,
    last REAL,
    mean REAL,
    min REAL,
    max REAL,
    n INTEGER NOT NULL,
    nzero INTEGER NOT NULL DEFAULT 0,
    nmiss INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (entity_id, bucket)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS idx_esphome_readings_bucket ON esphome_readings(bucket);

  -- Per-minute activity timeline for sleep tracking (see lib/activityTracker.js). The motion and
  -- sound DETECTORS already compute a continuous signal each ~5/s (motion = fraction of the zone that
  -- changed; sound = dB above a rolling ambient baseline), but detection_events are cooldown-throttled
  -- and far too coarse to infer sleep. This buckets the raw signal into one row per camera per minute -
  -- a real overnight movement/noise timeline the nightly sleep computation (Stage 2 phase 3) reads.
  -- levels are null when that detector wasn't running; the *_frames/_windows counts are the coverage.
  -- Same FK-free, denormalized, pruned shape as the event tables. bucket_start is a UTC minute.
  CREATE TABLE IF NOT EXISTS activity_samples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    camera_id TEXT NOT NULL,
    bucket_start TEXT NOT NULL,
    motion_level REAL,
    motion_peak REAL,
    sound_level REAL,
    sound_peak REAL,
    motion_frames INTEGER NOT NULL DEFAULT 0,
    sound_windows INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_activity_samples_cam_time ON activity_samples(camera_id, bucket_start);

  -- One computed sleep summary per child per night (see lib/sleepAnalysis.js). A nightly job reads the
  -- child's cameras' activity_samples over the configured night window, infers asleep/awake per minute,
  -- and stores the derived metrics here so the app shows "last night" without recomputing. night_date is
  -- the LOCAL calendar date the night started (its evening). UNIQUE(child_id, night_date) so a recompute
  -- (after tuning) overwrites rather than duplicates. Times are UTC; status: ok | no_sleep | no_data |
  -- empty (watched all night, nobody in the bed) | off (tracking disabled). A parent's "no one was in the
  -- bed" (sleep_reviews.nobody_in_bed) is NOT written here — this row stays the detector's own answer and
  -- the correction is overlaid at read time (lib/sleepReviews.js applyCorrection).
  CREATE TABLE IF NOT EXISTS sleep_nights (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    child_id TEXT NOT NULL,
    night_date TEXT NOT NULL,
    window_start TEXT NOT NULL,
    window_end TEXT NOT NULL,
    status TEXT NOT NULL,
    onset_at TEXT,
    wake_at TEXT,
    asleep_minutes INTEGER,
    awake_minutes INTEGER,
    wake_count INTEGER,
    longest_stretch_minutes INTEGER,
    coverage_minutes INTEGER,
    unknown_minutes INTEGER,
    in_bed_at TEXT,
    scoring_context TEXT,
    wake_unconfirmed_at TEXT,
    wake_at_sensor TEXT,
    sensor_rejects INTEGER,
    stir_minutes INTEGER,
    summary_facts TEXT,
    computed_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (child_id, night_date)
  );

  -- A changed stored night and its exact undo fingerprint live in the same transaction.
  -- The rows are deleted with the child rather than exposing old sleep data after deletion.
  CREATE TABLE IF NOT EXISTS sleep_night_rewrites (
    batch_id TEXT NOT NULL,
    child_id TEXT NOT NULL,
    night_date TEXT NOT NULL,
    before_json TEXT NOT NULL,
    after_json TEXT NOT NULL,
    applied_at TEXT NOT NULL,
    applied_by_user_id TEXT,
    undone_at TEXT,
    undo_skip_reason TEXT,
    PRIMARY KEY (batch_id, child_id, night_date)
  );

  -- Bed-boundary transition events from the frame-diff detector: a child leaving the bed
  -- ('out_of_bed') or being placed into it ('into_bed'), classified by the SEQUENCE of the in-bed vs
  -- outside-bed motion channels (see lib/motionDetector.js). Low-rate signal, distinct from the
  -- cooldown-throttled detection_events alert feed and NOT surfaced there. sleepAnalysis reads these to
  -- correct onset (gate on the last into_bed before sleep) and wake (the terminal out_of_bed for the
  -- day, even past the window). Denormalized camera_id (no FK), pruned by age. Times are UTC text.
  CREATE TABLE IF NOT EXISTS bed_transitions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    camera_id TEXT NOT NULL,
    type TEXT NOT NULL,
    peak REAL,
    wrong_reason TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_bed_transitions_cam_time ON bed_transitions(camera_id, created_at);

  -- What actually happened, as told by the person who was there. The detector's own numbers drift and
  -- get re-derived; this table never does. It is the ground truth every future change is scored
  -- against, so it is deliberately NOT pruned — a night's worth of it is a few hundred bytes.
  --
  -- computed_* records what the app was SAYING at the moment it was judged, which is not the same as
  -- what it says now: measured 2026-08-29, a completed night's wake moved from 05:51 to 08:31 over the
  -- course of one morning as ordinary daytime activity accumulated inside the analysis lookahead. A
  -- ground-truth row that stored only the true time would silently re-score itself against a different
  -- answer later, and "we were right about this night" would quietly become true or false on its own.
  --
  -- nobody_in_bed (0/1, default 0): the parent's "no one was in the bed" for the WHOLE night. Mutually
  -- exclusive with the true_* columns — saveNightReview nulls them when it is set, and a time saved
  -- later clears it — so a row can never claim both "nobody slept here" and "they slept 19:40-06:10".
  --
  -- true_in_bed_at / true_in_bed_transition_id: when the parent says the child went INTO the bed (the
  -- put-down), separate from true_onset_at (when they fell ASLEEP). Added 2026-09-30: the only frame
  -- button used to fill the asleep time, so a bedtime story made a put-down overwrite a correct onset.
  --
  -- answered_by_user_id / answered_by_username (#552): who last ANSWERED this review (a time, the flag, a
  -- note, or an event answer). A dismissal or an empty save keeps the stored pair (see previewNightReview).
  -- NULL on every review saved before this existed. Username, not first name, for the reason given on
  -- camera_events above. Also added by a guarded ALTER below, for upgrades.
  CREATE TABLE IF NOT EXISTS sleep_reviews (
    child_id TEXT NOT NULL,
    night_date TEXT NOT NULL,
    true_onset_at TEXT,
    true_wake_at TEXT,
    true_onset_transition_id INTEGER,
    true_wake_transition_id INTEGER,
    true_in_bed_at TEXT,
    true_in_bed_transition_id INTEGER,
    computed_onset_at TEXT,
    computed_wake_at TEXT,
    note TEXT,
    dismissed INTEGER NOT NULL DEFAULT 0,
    nobody_in_bed INTEGER NOT NULL DEFAULT 0,
    span_figures TEXT,
    reviewed_at TEXT NOT NULL DEFAULT (datetime('now')),
    answered_by_user_id TEXT,
    answered_by_username TEXT,
    PRIMARY KEY (child_id, night_date)
  );

  -- One "memories" timelapse per child per night (spec A3): the sleep window's sampled frames
  -- assembled into a short MP4. Kept in its OWN table (not detection_events) so keepsakes never
  -- leak into the alert feed / clip-management list and aren't swept by clip retention — they get
  -- their own keep-last-N-per-child prune (lib/timelapse.js). path/thumb_path are relative to
  -- CLIPS_DIR. night_date is the child's local window-start date; created_at is UTC text.
  CREATE TABLE IF NOT EXISTS timelapses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    child_id TEXT NOT NULL,
    night_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    path TEXT,
    thumb_path TEXT,
    frame_count INTEGER,
    duration_s INTEGER,
    bytes INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_timelapses_child_night ON timelapses(child_id, night_date);

  -- On-demand ("Record" button) recordings. Deliberately their OWN table rather than detection_events,
  -- for the same reason timelapses got one: these are keepsakes a person chose to capture, and mixing
  -- them into the alert feed would both bury them among motion/sound events and expose them to the
  -- clip retention sweeper, which would quietly delete the very moments someone meant to keep.
  -- started_at already includes the pre-roll reach-back, so it is the true first frame of the video.
  CREATE TABLE IF NOT EXISTS recordings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    camera_id TEXT NOT NULL,
    child_id TEXT,
    status TEXT NOT NULL DEFAULT 'recording',
    started_at TEXT NOT NULL,
    ended_at TEXT,
    duration_s INTEGER,
    path TEXT,
    thumb_path TEXT,
    bytes INTEGER,
    triggered_by TEXT,
    protected INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_recordings_child ON recordings(child_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_recordings_camera ON recordings(camera_id, created_at DESC);

  -- FCM device tokens for push notifications (one row per app install that registered). The
  -- token is the primary key so re-registering the same device is idempotent; user_id is who
  -- was logged in when it registered (informational). Tokens FCM reports as dead are pruned by
  -- lib/push.js when a send fails against them.
  CREATE TABLE IF NOT EXISTS push_tokens (
    token TEXT PRIMARY KEY,
    user_id TEXT,
    platform TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- #1094: one-time invites. An admin creates a caregiver account WITHOUT a password and gets a link that
  -- carries a random token; the caregiver opens it and chooses their own password (routes/auth.js,
  -- /invite/check and /invite/redeem). Only sha256(token), as hex, is stored: the token itself is 256 random
  -- bits, so a fast hash is enough (nothing to brute-force), and the lookup is by equality on token_hash.
  -- Times are UTC TEXT 'YYYY-MM-DD HH:MM:SS', the same shape as datetime('now') and users/sessions, so they
  -- compare as text and come back in the API like every other time here. expires_at = created_at + 7 days;
  -- used_at is set once, by the redeem that wins (NULL = not used). The account owns its invites: removing
  -- it removes them (CASCADE). created_by is the admin's user id, informational only (no FK, so removing
  -- that admin leaves the row alone). Purged daily once used or expired more than 30 days ago
  -- (middleware/auth.js, purgeOldInvites).
  -- placeholder_hash: the account's password_hash when this invite was made (the unknowable placeholder).
  -- A link only ever replaces exactly that hash, so a password set some other way since (an admin, or an
  -- OLDER version of the app, which knows nothing of invites) is never overwritten by a link (plan review M4).
  CREATE TABLE IF NOT EXISTS user_invites (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    placeholder_hash TEXT NOT NULL,
    created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    used_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_user_invites_user ON user_invites(user_id);
`);

// Migrations: columns added after the initial release, for databases created before them.
const usersColumns = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
if (!usersColumns.includes('first_name')) {
  db.exec('ALTER TABLE users ADD COLUMN first_name TEXT');
}
if (!usersColumns.includes('last_name')) {
  db.exec('ALTER TABLE users ADD COLUMN last_name TEXT');
}
// Optional TOTP two-factor auth (added later). mfa_secret is the base32 shared secret (kept while a
// setup is pending AND once enabled); mfa_backup_codes is a JSON array of bcrypt-hashed one-time
// recovery codes. mfa_enabled gates whether login requires the second step.
if (!usersColumns.includes('mfa_enabled')) {
  db.exec('ALTER TABLE users ADD COLUMN mfa_enabled INTEGER NOT NULL DEFAULT 0');
}
if (!usersColumns.includes('mfa_secret')) {
  db.exec('ALTER TABLE users ADD COLUMN mfa_secret TEXT');
}
if (!usersColumns.includes('mfa_backup_codes')) {
  db.exec('ALTER TABLE users ADD COLUMN mfa_backup_codes TEXT');
}
// Newest TOTP time step already accepted for this user (#550). /login/mfa refuses a code whose step is
// not GREATER than this, so a code cannot be replayed inside its ~90 s validity window. Nullable with no
// default on purpose: NULL means "no code accepted yet", every existing row keeps working untouched, and
// the first login after upgrade simply sets it. Reset to NULL whenever the secret is cleared, so a new
// secret never inherits an old secret's step.
if (!usersColumns.includes('mfa_last_step')) {
  db.exec('ALTER TABLE users ADD COLUMN mfa_last_step INTEGER');
}
// Optional caregiver/admin avatar photo — same browser-resized base64 data-URL as children.photo.
if (!usersColumns.includes('photo')) {
  db.exec('ALTER TABLE users ADD COLUMN photo TEXT');
}
// #1094: has this account chosen (or been given) a password? 0 = an invited caregiver who has not opened their
// invite yet: their password_hash is a bcrypt hash of 32 random bytes nobody knows, and no sign-in path accepts
// them (/login, /login/mfa and every session check require 1). DEFAULT 1, so every account that existed before
// this column keeps working exactly as before. An older build ignores the column: if it sets a password for a
// pending account, the account stays 0 here until an admin sets the password again from this version
// (docs/caregivers.md says so).
if (!usersColumns.includes('password_set')) {
  db.exec('ALTER TABLE users ADD COLUMN password_set INTEGER NOT NULL DEFAULT 1');
}
// #1233: has an admin switched this account off? 1 = disabled: it cannot sign in or stay signed in (the session check
// in middleware/auth.js, /login, /login/mfa and the invite routes all require 0), but the row, its history, its
// settings, its two-factor and any open invite are kept, so an admin can switch it back on (routes/auth.js,
// PUT /users/:id/disabled). DEFAULT 0, so every account that existed before this column keeps working exactly as
// before. An older build ignores the column, so going back to one signs a disabled account in again: the docs say so
// (docs/caregivers.md).
if (!usersColumns.includes('disabled')) {
  db.exec('ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0');
}
// #1282 (translations, phase 0): the language this person chose for the app's words. Nullable with NO default, on
// purpose: NULL means "not chosen", and a person who has not chosen follows the household's language (settings.language
// below) and then English (lib/languages.js, resolveLanguage). A DEFAULT 'en' would make every existing account look as
// if it had picked English, so a household that later chose another default would still show English to everyone who
// never touched the setting. Only a registry code is ever written (PUT /api/auth/me stores the registry's own spelling,
// so 'en-GB' is stored as 'en'), and the value is checked against the registry again on every read (toPublicUser), so a
// hand-edited or no-longer-listed value is answered as null, never as itself. Existing rows get NULL, which is exactly
// today's behaviour. An older build ignores the column.
if (!usersColumns.includes('language')) {
  db.exec('ALTER TABLE users ADD COLUMN language TEXT');
}
// #1237 (phase 2 of the Android TV app, the restricted session; planning/tv-pairing-design.md §4.3). Four columns, all
// additive:
//   kind               'user' (every sign-in there has ever been, and the DEFAULT, so every existing row stays one) or
//                      'tv', a TV's view-only session: middleware/auth.js forces its effective role to caregiver and lets
//                      it reach only the allowlist in tvAllowed. NOTHING IN THIS VERSION CREATES A 'tv' ROW: the pairing
//                      that will (the next change) is not built, so on its own this group changes no behaviour.
//   label              what the TV called itself, plain text for the session lists. NULL for an ordinary session.
//   paired_by_session  the id of the session that approved the TV. Revoking THAT session (DELETE /api/auth/sessions/:id)
//                      also ends this one (routes/auth.js). No foreign key on purpose: ON DELETE CASCADE would also end
//                      the TV on a plain sign-out of the phone that paired it, which the design says must not happen.
//   paired_from        describeDevice() of the approving request ("Chrome on Android"), for the session lists.
// ONE guard, on the last column: the group sits inside the schema transaction opened at the top of this file (#258),
// so a boot that dies half-way leaves none of the four and the next boot adds them all. Downgrade: an older build
// ignores `kind`, so it would treat a TV session as an ordinary one with its approver's real role (the design's §13;
// SECURITY.md says so from the release that can create one).
const sessionsColumns = db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
if (!sessionsColumns.includes('paired_from')) {
  db.exec("ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'user'");
  db.exec('ALTER TABLE sessions ADD COLUMN label TEXT');
  db.exec('ALTER TABLE sessions ADD COLUMN paired_by_session TEXT');
  db.exec('ALTER TABLE sessions ADD COLUMN paired_from TEXT');
}

// #1237: a TV asking to be signed in by code (routes/auth.js, the pairing section; planning/tv-pairing-design.md §4.1).
// One row per pairing, from the TV's start until it is collected (the claim DELETES the row: there is no claimed_at,
// because it could never be seen), denied, evicted, or past expires_at (every start deletes the dead rows first, and a
// daily purge is the backstop).
//   device_hash          sha256 hex of the TV's device_code, UNIQUE. The code itself is never stored: 256 random bits need
//                        no slow hash, and the poll looks it up by equality (as user_invites.token_hash).
//   user_code            the code the TV shows, upper case without the dash, UNIQUE. Not a secret: it only names a pairing
//                        to a signed-in approver who types it.
//   label                what the TV called itself, sanitised and at most 40 characters. Untrusted: shown as text only.
//   client_bucket        clientBucketKey of the start request, for the per-bucket cap only. Never shown.
//   device               describeDevice of the start request's user agent, shown beside the label on the approval page.
//   last_poll_at         epoch MILLISECONDS of the TV's last poll: the slow_down rule (2 s) lives in the row, and whole
//                        seconds cannot judge it.
//   created_at, expires_at, approved_at, denied_at   UTC 'YYYY-MM-DD HH:MM:SS' text from the JavaScript clock, like the
//                        invites' times. pending = neither approved_at nor denied_at.
//   user_id              the approver, NULL until approved. CASCADE: removing the account removes its pairings.
//   approved_by_session  the session that approved. No foreign key: sessions are deleted by several paths, and the claim
//                        checks it is still live instead (design §3 row 7).
//   approved_from        describeDevice of the approving request; copied onto the TV session as paired_from.
// No index beyond the two UNIQUE ones: the table holds at most 20 live rows (the global cap), so the per-bucket and
// per-user statements read a handful of rows. CREATE IF NOT EXISTS is the fresh-install and the upgrade path, inside the
// schema transaction like everything here; an older version ignores the table.
db.exec(`
  CREATE TABLE IF NOT EXISTS tv_pairings (
    id TEXT PRIMARY KEY,
    device_hash TEXT NOT NULL UNIQUE,
    user_code TEXT NOT NULL UNIQUE,
    label TEXT,
    client_bucket TEXT NOT NULL,
    device TEXT NOT NULL,
    last_poll_at INTEGER,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    approved_by_session TEXT,
    approved_from TEXT,
    approved_at TEXT,
    denied_at TEXT
  )
`);

// Optional child avatar photo — a browser-resized (~256px square) base64 data-URL, stored inline
// (small; the frontend caps the size). Null = fall back to the coloured initials avatar.
const childrenColumns = db.prepare('PRAGMA table_info(children)').all().map((c) => c.name);
if (!childrenColumns.includes('photo')) {
  db.exec('ALTER TABLE children ADD COLUMN photo TEXT');
}

// Per-child sleep tracking (Stage 2). track_sleep gates whether we run the activity leg + compute a
// nightly summary for this child; sleep_window_start/_end are that child's bedtime/wake window (local
// HH:MM, wraps midnight) — replacing the old single global window. Existing children default to ON with
// the previous 19:00-07:00 default so behaviour is unchanged. See lib/sleepAnalysis.js.
if (!childrenColumns.includes('track_sleep')) {
  db.exec('ALTER TABLE children ADD COLUMN track_sleep INTEGER NOT NULL DEFAULT 1');
  db.exec("ALTER TABLE children ADD COLUMN sleep_window_start TEXT NOT NULL DEFAULT '19:00'");
  db.exec("ALTER TABLE children ADD COLUMN sleep_window_end TEXT NOT NULL DEFAULT '07:00'");
}

// The camera a child's sleep is measured from (#655). NULL = the old rule, "the first enabled camera in
// tile order" (sort_order), so every child that existed before this column scores exactly as it did.
// Its OWN guard, not inside the track_sleep block above: that block only runs on a database old enough
// to lack track_sleep, so nesting this there would never add the column to any current install.
// No FOREIGN KEY: lib/primaryCamera.js re-validates the pointer on every read (still this child's camera,
// still enabled), and a dangling id there falls back instead of failing. An FK could not express "and
// still assigned to this child" anyway.
if (!childrenColumns.includes('primary_camera_id')) {
  db.exec('ALTER TABLE children ADD COLUMN primary_camera_id TEXT');
}

const camerasColumns = db.prepare('PRAGMA table_info(cameras)').all().map((c) => c.name);
if (!camerasColumns.includes('sort_order')) {
  db.exec('ALTER TABLE cameras ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0');
  const existing = db.prepare('SELECT id FROM cameras ORDER BY created_at').all();
  const setOrder = db.prepare('UPDATE cameras SET sort_order = ? WHERE id = ?');
  existing.forEach((cam, index) => setOrder.run(index, cam.id));
}

// A frame captured at the moment each bed transition fired, so a transition that looks wrong can be
// LOOKED AT rather than argued about. Measured on 2026-08-29: 62% of stored transitions are physically
// impossible on sequence alone (two `into_bed` in a row, or two `out_of_bed`), so at least one of every
// such pair is wrong — but with no image there was no way to see WHY. Flag column only; the JPEG lives
// on disk beside it (same split as detection_events.snapshot) so the SQLite file stays small.
const bedTxColumns = db.prepare('PRAGMA table_info(bed_transitions)').all().map((c) => c.name);
if (!bedTxColumns.includes('snapshot')) {
  db.exec('ALTER TABLE bed_transitions ADD COLUMN snapshot INTEGER NOT NULL DEFAULT 0');
}

// A person's verdict on one recorded transition: 'correct', 'wrong', or 'unclear'. NULL = not yet
// reviewed. Kept on the transition itself rather than in its own table so a verdict cannot outlive the
// event it judges — but see the prune in lib/bedTransitions.js: a transition that HAS a verdict is
// retained past the 45-day window, because a labelled frame is the scarce thing here and dropping one
// on a timer would defeat the point of collecting them.
if (!bedTxColumns.includes('verdict')) {
  db.exec('ALTER TABLE bed_transitions ADD COLUMN verdict TEXT');
}

// WHO it was, when the verdict is 'wrong': 'adult', 'child_moved' or 'other' (WRONG_REASONS in
// lib/bedTransitions.js). NULL = not said, and always NULL unless verdict is 'wrong' — the verdict write
// clears it in the same statement. Why a separate column rather than more verdict values: "wrong" alone
// cannot tell a parent leaving after a story from a child rolling over, and a rule for telling them
// apart can be neither designed nor scored until the labels carry it. Replayed 2026-09-25 against 542
// staging-verdicted exits, the obvious candidate ("movement after they leave = it was the parent")
// fired on 16% of wrong and 17% of correct exits alike — zero discrimination, measurable only once the
// labels say who it was. Also in the CREATE TABLE above for fresh installs; this guard is the upgrade.
if (!bedTxColumns.includes('wrong_reason')) {
  db.exec('ALTER TABLE bed_transitions ADD COLUMN wrong_reason TEXT');
}

// Outside-channel evidence (ROADMAP §1.2 item 2). What it means depends on the transition's type:
// for `out_of_bed`, the outside channel's peak/duration DURING the exit candidate (already partly
// captured as the legacy `peak` column, which for this type IS the outside peak — these add the
// duration half); for `into_bed`, the outside channel's peak/duration in the LEAD-UP before the bed
// moved (previously thrown away entirely — the legacy `peak` column for this type is the BED
// channel's peak instead). RECORD-ONLY: nothing reads these yet. A peak-only floor was measured
// (2026-09-12) against 468 owner-reviewed verdicts and does NOT separate real transitions from false
// ones on either direction (overlapping ranges, "wrong" has the higher ceiling on both) — duration is
// the untested half, and it can't be evaluated until it's actually been recorded for a while. See
// bed-transition-classifier-flaws.md and ROADMAP §1.2 item 2 before picking a threshold on these.
// `out_frames` is a raw frame count at the fixed 5fps sampling rate (~200ms/frame), not milliseconds.
if (!bedTxColumns.includes('out_peak')) {
  db.exec('ALTER TABLE bed_transitions ADD COLUMN out_peak REAL');
}
if (!bedTxColumns.includes('out_frames')) {
  db.exec('ALTER TABLE bed_transitions ADD COLUMN out_frames INTEGER');
}

// Which recorded transition the person named as the bedtime or the morning departure, when they chose
// one instead of typing a time. Worth storing beyond the time it produced: a frame somebody has
// identified as "this is the moment they got up" is a LABELLED EXAMPLE, and that pairing — picture to
// meaning — is the thing an occupancy check would have to be measured against. The time alone loses it.
const sleepReviewColumns = db.prepare('PRAGMA table_info(sleep_reviews)').all().map((c) => c.name);
// `true_in_bed_transition_id` joined this loop 2026-09-30: it is an INTEGER id like the two before it,
// and NULL on every existing review is the right answer ("no put-down frame was named").
for (const col of ['true_onset_transition_id', 'true_wake_transition_id', 'true_in_bed_transition_id']) {
  if (!sleepReviewColumns.includes(col)) db.exec(`ALTER TABLE sleep_reviews ADD COLUMN ${col} INTEGER`);
}

// The parent's own "in bed" (put-down) time, separate from their "asleep" time (true_onset_at). Added
// 2026-09-30 after the night of 2026-09-29: the detector had the onset right (asleep 19:13), the child had
// been put down at 18:49 for a bedtime story, and the review's only frame button ("Put down here") wrote
// 18:49 into the ASLEEP time. Also in the CREATE TABLE above for fresh installs; this is the upgrade path.
//
// ⚠️ Its OWN statement, NOT a fourth entry in the loop above (plan review): that loop emits `INTEGER`,
// and this column holds a UTC timestamp string like every other true_* time. NULL on existing reviews is
// correct: no review before this ever recorded a put-down, and none can be reinterpreted as one (there is
// no way to tell which stored onsets came from the old "Put down here" button).
if (!sleepReviewColumns.includes('true_in_bed_at')) {
  db.exec('ALTER TABLE sleep_reviews ADD COLUMN true_in_bed_at TEXT');
}

// #355, Opus/Codex plan review 2026-11-16: old reviews have no measured
// correction snapshot until the bounded nightly backfill reaches them.
if (!sleepReviewColumns.includes('span_figures')) {
  db.exec('ALTER TABLE sleep_reviews ADD COLUMN span_figures TEXT');
}

// "No one was in the bed" — a parent saying the detector's whole night was about an empty bed (added
// 2026-09-29, after a night the detector scored as 628 minutes asleep in a bed nobody slept in, with no
// way to say so). Also in the CREATE TABLE above for fresh installs; this guard is the upgrade path.
//
// ⚠️ Its OWN statement, deliberately NOT a third entry in the loop above (plan review R6). That loop
// emits a bare `INTEGER`, which leaves every EXISTING review NULL — a third state ("never asked") that
// every reader would have to remember to coalesce, and `r.nobody_in_bed = 0` in SQL silently does not
// match NULL. `NOT NULL DEFAULT 0` backfills every existing row to "not said" in the same statement;
// SQLite accepts ADD COLUMN ... NOT NULL only when a non-null default is given, which this is.
if (!sleepReviewColumns.includes('nobody_in_bed')) {
  db.exec('ALTER TABLE sleep_reviews ADD COLUMN nobody_in_bed INTEGER NOT NULL DEFAULT 0');
}

const settingsColumns = db.prepare('PRAGMA table_info(settings)').all().map((c) => c.name);
if (!settingsColumns.includes('classify_alert_audio')) {
  db.exec('ALTER TABLE settings ADD COLUMN classify_alert_audio INTEGER NOT NULL DEFAULT 1');
}
// Opus plan review of #967: this is intent only; a fresh or restored database stays off.
if (!settingsColumns.includes('tailscale_enabled')) {
  db.exec('ALTER TABLE settings ADD COLUMN tailscale_enabled INTEGER NOT NULL DEFAULT 0');
}
if (!settingsColumns.includes('tailscale_hostname')) {
  db.exec("ALTER TABLE settings ADD COLUMN tailscale_hostname TEXT NOT NULL DEFAULT 'nightlight'");
}
if (!settingsColumns.includes('esphome_retention_days')) {
  db.exec('ALTER TABLE settings ADD COLUMN esphome_retention_days INTEGER NOT NULL DEFAULT 30');
}
if (!settingsColumns.includes('timezone')) {
  db.exec("ALTER TABLE settings ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC'");
}
if (!settingsColumns.includes('font_choice')) {
  db.exec("ALTER TABLE settings ADD COLUMN font_choice TEXT NOT NULL DEFAULT 'warm-serif'");
}
if (!settingsColumns.includes('temp_unit')) {
  db.exec("ALTER TABLE settings ADD COLUMN temp_unit TEXT NOT NULL DEFAULT 'C'");
}
// #1282 (translations, phase 0): the household's language: the default behind each person's own choice (users.language
// above, which is nullable) and the language of the signed-out screens (GET /api/settings answers it without a token).
// NOT NULL DEFAULT 'en', unlike users.language, because a household always has a language and there is no "not chosen"
// state to keep apart from English: every existing row reads 'en', which is what every install shows today, so the
// upgrade changes nothing anyone can see. Written only by PUT /api/settings (admin) with a registry code, and checked
// against the registry again on every read (an invalid value is answered as 'en'). Here, before the settings-row seed
// further down, so a fresh install's row takes the DEFAULT without the seed INSERT naming the column. An older build
// ignores the column.
if (!settingsColumns.includes('language')) {
  db.exec("ALTER TABLE settings ADD COLUMN language TEXT NOT NULL DEFAULT 'en'");
}
if (!settingsColumns.includes('mqtt_host')) {
  db.exec('ALTER TABLE settings ADD COLUMN mqtt_host TEXT');
  db.exec('ALTER TABLE settings ADD COLUMN mqtt_port INTEGER');
  db.exec('ALTER TABLE settings ADD COLUMN mqtt_username TEXT');
  db.exec('ALTER TABLE settings ADD COLUMN mqtt_password TEXT');
}
// TLS to the MQTT broker (#537). All three are additive and default to what every install does today, so an upgrade
// keeps connecting over plain mqtt:// until an admin changes it:
//   mqtt_tls         0 = plain mqtt:// (today), 1 = mqtts://
//   mqtt_tls_ca      optional PEM text of the CA (or, for a SELF-SIGNED broker, its own certificate) to trust INSTEAD of the system
//                    list, for a broker with a private or self-signed certificate. A certificate is public
//                    information, so this is not a secret and is returned to the admin form; NULL = use the
//                    system's trusted authorities
//   mqtt_tls_verify  1 = refuse a broker whose certificate does not check out (the default, and the only safe
//                    setting), 0 = connect anyway (encryption without identity: it stops a passive eavesdropper,
//                    not someone impersonating the broker)
// The names deliberately avoid password/secret/token/key words: the secrets-never-returned test derives the secret
// columns from the schema by name, and none of these is one.
if (!settingsColumns.includes('mqtt_tls')) {
  db.exec('ALTER TABLE settings ADD COLUMN mqtt_tls INTEGER NOT NULL DEFAULT 0');
}
if (!settingsColumns.includes('mqtt_tls_ca')) {
  db.exec('ALTER TABLE settings ADD COLUMN mqtt_tls_ca TEXT');
}
if (!settingsColumns.includes('mqtt_tls_verify')) {
  db.exec('ALTER TABLE settings ADD COLUMN mqtt_tls_verify INTEGER NOT NULL DEFAULT 1');
}
// Separate on/off switch rather than "blank host means off" - lets the broker
// config stay saved while MQTT is temporarily disabled (e.g. broker down for
// maintenance) instead of the client endlessly retrying a dead broker.
if (!settingsColumns.includes('mqtt_enabled')) {
  db.exec('ALTER TABLE settings ADD COLUMN mqtt_enabled INTEGER NOT NULL DEFAULT 1');
}

// Admin-level switch for push notifications, separate from motion detection: motion
// detection still records in-app alerts on its own, but no push is sent unless an admin
// has explicitly enabled it here (which also validates the Firebase files are present).
// Defaults off so an existing install never starts pushing until it's deliberately turned on.
if (!settingsColumns.includes('push_enabled')) {
  db.exec('ALTER TABLE settings ADD COLUMN push_enabled INTEGER NOT NULL DEFAULT 0');
}

// Pushover notifications — an alternative to the Firebase/FCM path that needs no Firebase project
// and works on iOS (the recipient installs the Pushover app). The server just POSTs to Pushover's
// API with an application token + a user/group key. Off until configured + enabled.
if (!settingsColumns.includes('pushover_enabled')) {
  db.exec('ALTER TABLE settings ADD COLUMN pushover_enabled INTEGER NOT NULL DEFAULT 0');
  db.exec('ALTER TABLE settings ADD COLUMN pushover_app_token TEXT');
  db.exec('ALTER TABLE settings ADD COLUMN pushover_user_key TEXT');
}

// Optional Pushover target device(s). Blank/NULL = deliver to all of the user's devices (Pushover's
// default); a device name (or comma-separated list) limits delivery to just those. Not a secret, so
// unlike the tokens it round-trips to the UI in the clear. Separate idempotent migration so existing
// installs pick it up too.
if (!settingsColumns.includes('pushover_device')) {
  db.exec('ALTER TABLE settings ADD COLUMN pushover_device TEXT');
}

// ntfy notifications (https://ntfy.sh, or any self-hosted ntfy server) — the server POSTs the alert
// to a topic; the recipient subscribes in the ntfy app/browser. Optional auth via an access token
// (bearer) or username/password (basic). Off until configured + enabled.
if (!settingsColumns.includes('ntfy_enabled')) {
  db.exec('ALTER TABLE settings ADD COLUMN ntfy_enabled INTEGER NOT NULL DEFAULT 0');
  db.exec("ALTER TABLE settings ADD COLUMN ntfy_server_url TEXT NOT NULL DEFAULT 'https://ntfy.sh'");
  db.exec('ALTER TABLE settings ADD COLUMN ntfy_topic TEXT');
  db.exec('ALTER TABLE settings ADD COLUMN ntfy_token TEXT');
  db.exec('ALTER TABLE settings ADD COLUMN ntfy_username TEXT');
  db.exec('ALTER TABLE settings ADD COLUMN ntfy_password TEXT');
}

// Gotify notifications (self-hosted https://gotify.net) — the server POSTs to a Gotify application's
// message endpoint with its app token; the recipient runs the Gotify server + app. Text only (Gotify
// has no native image attachments). Off until configured + enabled.
if (!settingsColumns.includes('gotify_enabled')) {
  db.exec('ALTER TABLE settings ADD COLUMN gotify_enabled INTEGER NOT NULL DEFAULT 0');
  db.exec('ALTER TABLE settings ADD COLUMN gotify_server_url TEXT');
  db.exec('ALTER TABLE settings ADD COLUMN gotify_app_token TEXT');
  db.exec('ALTER TABLE settings ADD COLUMN gotify_priority INTEGER NOT NULL DEFAULT 5');
}

// The server's own public URL, learned zero-config from the origin the mobile app reports on
// push-register (last writer wins — each server only ever hears its own address from its own app).
// Embedded in deep links so tapping an alert from THIS server opens THIS server in the app, even if
// the app was last pointed at a different one (e.g. a prod alert while the app is showing dev).
if (!settingsColumns.includes('public_base_url')) {
  db.exec('ALTER TABLE settings ADD COLUMN public_base_url TEXT');
}

// Global PTZ step size for cameras driven by ONVIF RelativeMove (see lib/onvif.js ptzRelativeStep):
// how far one D-pad tap moves, in the camera's own relative-translation units. Adjustable because
// the right value depends on the camera's ONVIF space (12 suits the Sonoff pan/tilt cams). Cameras
// that fall back to continuous-move nudges ignore this.
if (!settingsColumns.includes('ptz_step')) {
  db.exec('ALTER TABLE settings ADD COLUMN ptz_step INTEGER NOT NULL DEFAULT 12');
}

// Event recording (Stage 1): how much of the stream to keep around each detection. clip_pre_roll_s
// is seconds BEFORE the trigger (drives how deep the segmenter ring must be), clip_post_roll_s is
// seconds after. Global defaults 5s/15s; bounds enforced in routes/settings.js. See lib/clipCapture.js.
if (!settingsColumns.includes('clip_pre_roll_s')) {
  db.exec('ALTER TABLE settings ADD COLUMN clip_pre_roll_s INTEGER NOT NULL DEFAULT 5');
  db.exec('ALTER TABLE settings ADD COLUMN clip_post_roll_s INTEGER NOT NULL DEFAULT 15');
}

// On-demand recording (the tile's Record button). ondemand_enabled gates the whole feature: while it's
// on, every enabled camera keeps a rolling ring so Record can reach BACKWARD by ondemand_pre_roll_s and
// capture the moment before the button was pressed — that buffering is the cost the toggle turns off.
// ondemand_max_duration_s auto-stops a forgotten recording so it can't grow unbounded or fill the disk.
// Defaults on / 30s back / 2 min cap; bounds enforced in routes/settings.js. See lib/recordings.js.
if (!settingsColumns.includes('ondemand_enabled')) {
  db.exec('ALTER TABLE settings ADD COLUMN ondemand_enabled INTEGER NOT NULL DEFAULT 1');
  db.exec('ALTER TABLE settings ADD COLUMN ondemand_pre_roll_s INTEGER NOT NULL DEFAULT 30');
  db.exec('ALTER TABLE settings ADD COLUMN ondemand_max_duration_s INTEGER NOT NULL DEFAULT 120');
}

// Wake clips (roadmap 2.4): when the sleep tracker sees a wake-up, record a short clip and send
// NOTHING. Measured over 101 prod wakes, 53% never raised an alert — an alert waits for 2-3 seconds
// sustained so it doesn't disturb a parent for a creak, while sleep tracking counts a minute on the
// first flicker — so most wake-ups had no footage to explain them.
// wake_clip_seconds is the storage dial: capture runs ~172 KiB/s, so 30s is ~29 MiB/night per child.
// Unlike on-demand recordings (keepsakes, never swept) these accrue nightly, hence their own retention.
// Bounds enforced in routes/settings.js. See lib/wakeWatcher.js and lib/recordings.js.
if (!settingsColumns.includes('wake_clips_enabled')) {
  db.exec('ALTER TABLE settings ADD COLUMN wake_clips_enabled INTEGER NOT NULL DEFAULT 1');
  db.exec('ALTER TABLE settings ADD COLUMN wake_clip_seconds INTEGER NOT NULL DEFAULT 30');
  db.exec('ALTER TABLE settings ADD COLUMN wake_clip_retention_days INTEGER NOT NULL DEFAULT 14');
}

// Clip retention (Stage 1 phase 3): clips are deleted when EITHER bound is exceeded — older than
// clip_retention_days, OR total clip size over clip_retention_max_gb (oldest deleted first). 0 =
// that bound is off. Defaults 14 days / 5 GB. The cap is what makes sharing the SSD safe by default.
// See lib/clipStorage.js.
if (!settingsColumns.includes('clip_retention_days')) {
  db.exec('ALTER TABLE settings ADD COLUMN clip_retention_days INTEGER NOT NULL DEFAULT 14');
  db.exec('ALTER TABLE settings ADD COLUMN clip_retention_max_gb INTEGER NOT NULL DEFAULT 5');
}

// Offline-camera notification: push an alert when a camera stops delivering frames for longer than
// camera_offline_alert_minutes (one push per outage, plus a "back online" push on recovery). The
// watchdog in index.js already tracks per-camera up/down; this just gates a notification off that.
// Off by default; threshold in whole minutes (bounds enforced in routes/settings.js).
if (!settingsColumns.includes('camera_offline_alert_enabled')) {
  db.exec('ALTER TABLE settings ADD COLUMN camera_offline_alert_enabled INTEGER NOT NULL DEFAULT 0');
  db.exec('ALTER TABLE settings ADD COLUMN camera_offline_alert_minutes INTEGER NOT NULL DEFAULT 5');
}

// Long-silence notice (#552): tell the admins when one camera's alerts are kept silenced, on and off (short gaps
// between silences count, lib/silences.js), for longer than snooze_alert_minutes. ON by default, unlike the offline alert above: a silence is
// a person switching every alert from a camera off, and the admins finding out is the point of the feature,
// so an install should not have to discover a setting to get it. 60 minutes is the tile's longest single
// silence (CameraTile.jsx offers 15, 30 and 60), so one press of the tile never notifies and a renewal does.
// Range 1-719, enforced in routes/settings.js (why 719 is there). Both columns are added together by one
// sentinel; the schema transaction around this file is what makes the pair atomic.
if (!settingsColumns.includes('snooze_alert_enabled')) {
  db.exec('ALTER TABLE settings ADD COLUMN snooze_alert_enabled INTEGER NOT NULL DEFAULT 1');
  db.exec('ALTER TABLE settings ADD COLUMN snooze_alert_minutes INTEGER NOT NULL DEFAULT 60');
}

// Sleep tracking (Stage 2): the nightly "night window" in the app timezone, as 'HH:MM' local times.
// The window bounds where sleep is inferred from the per-minute activity timeline; it wraps midnight
// when end <= start (the default 19:00–07:00). Global for now; a per-child override can come later.
if (!settingsColumns.includes('sleep_window_start')) {
  db.exec("ALTER TABLE settings ADD COLUMN sleep_window_start TEXT NOT NULL DEFAULT '19:00'");
  db.exec("ALTER TABLE settings ADD COLUMN sleep_window_end TEXT NOT NULL DEFAULT '07:00'");
}

if (!camerasColumns.includes('mqtt_topic')) {
  db.exec('ALTER TABLE cameras ADD COLUMN mqtt_topic TEXT');
}

// ONVIF: how a camera was added and (for cameras added via ONVIF) where its ONVIF device
// service lives, so later ONVIF operations (two-way-audio capability check, PTZ) can
// reconnect without re-discovering. discovery_source is 'manual' | 'onvif'.
if (!camerasColumns.includes('discovery_source')) {
  db.exec("ALTER TABLE cameras ADD COLUMN discovery_source TEXT NOT NULL DEFAULT 'manual'");
}
if (!camerasColumns.includes('onvif_capable')) {
  db.exec('ALTER TABLE cameras ADD COLUMN onvif_capable INTEGER NOT NULL DEFAULT 0');
}
// Whether the camera advertises a motion event topic over its ONVIF Event service (captured at
// ONVIF add/re-probe time). Gates the "Camera via ONVIF" motion source — a camera can speak ONVIF
// for streaming/PTZ yet expose no event service, where an ONVIF motion subscription would sit idle.
if (!camerasColumns.includes('onvif_motion_capable')) {
  db.exec('ALTER TABLE cameras ADD COLUMN onvif_motion_capable INTEGER NOT NULL DEFAULT 0');
}
if (!camerasColumns.includes('onvif_device_url')) {
  db.exec('ALTER TABLE cameras ADD COLUMN onvif_device_url TEXT');
}
// Two-way-audio (ONVIF backchannel) capability, captured at ONVIF add time:
// 'yes' | 'no' | 'unknown' (unknown = manually added, or ONVIF didn't say). Informational
// for now; Phase 3 (two-way audio) would only ever be offered on 'yes'.
if (!camerasColumns.includes('backchannel_supported')) {
  db.exec("ALTER TABLE cameras ADD COLUMN backchannel_supported TEXT NOT NULL DEFAULT 'unknown'");
}
// PTZ: whether the camera supports pan/tilt/zoom, plus the ONVIF credentials and media
// profile token needed to issue control commands later (stored at ONVIF add time so PTZ
// moves don't need to re-authenticate/re-query profiles each time). Credentials are as
// sensitive as the ones already embedded in rtsp_url, and are redacted from non-admin API
// responses the same way.
if (!camerasColumns.includes('ptz_supported')) {
  db.exec('ALTER TABLE cameras ADD COLUMN ptz_supported INTEGER NOT NULL DEFAULT 0');
}
if (!camerasColumns.includes('onvif_username')) {
  db.exec('ALTER TABLE cameras ADD COLUMN onvif_username TEXT');
}
if (!camerasColumns.includes('onvif_password')) {
  db.exec('ALTER TABLE cameras ADD COLUMN onvif_password TEXT');
}
if (!camerasColumns.includes('onvif_profile_token')) {
  db.exec('ALTER TABLE cameras ADD COLUMN onvif_profile_token TEXT');
}
// Whether this camera supports ONVIF RelativeMove — a single fixed-distance PTZ command the camera
// stops itself, which is far more predictable than start→hold→stop continuous moves on cameras whose
// ContinuousMove latency swings wildly (cheap Sonoff/thingino cams). null = not yet probed, 1 = yes
// (use RelativeMove), 0 = no (fall back to continuous+stop nudge). Probed lazily on first PTZ.
if (!camerasColumns.includes('ptz_relative')) {
  db.exec('ALTER TABLE cameras ADD COLUMN ptz_relative INTEGER');
}

// Admin can turn a camera off entirely (server-side): its transcoder is stopped and its
// MediaMTX path dropped, so it consumes no camera/server/network resources and disappears
// from the live grid, without deleting it. Distinct from the per-device "stop playback"
// toggle on a tile, which only tears down that one viewer's stream.
if (!camerasColumns.includes('disabled')) {
  db.exec('ALTER TABLE cameras ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0');
}

// Two-way audio (talk-back). The camera's speaker is reached by a "talk sink" whose type is
// talk_backend ('hikvision-isapi' | 'onvif-backchannel' | null=off). It needs its own credentials:
// on Hikvision the speaker is driven via ISAPI, which authenticates against the camera's regular
// web/ISAPI user database - SEPARATE from the ONVIF users we store in onvif_username/password (an
// ONVIF-only account gets 401 on ISAPI). Stored as sensitively as the ONVIF creds and redacted from
// non-admin API responses the same way.
if (!camerasColumns.includes('talk_backend')) {
  db.exec('ALTER TABLE cameras ADD COLUMN talk_backend TEXT');
}
if (!camerasColumns.includes('talk_username')) {
  db.exec('ALTER TABLE cameras ADD COLUMN talk_username TEXT');
}
if (!camerasColumns.includes('talk_password')) {
  db.exec('ALTER TABLE cameras ADD COLUMN talk_password TEXT');
}

// Adaptive stream quality: an optional lower-resolution sub-stream URL. Nearly every IP camera
// exposes a second, lower-bitrate RTSP endpoint in hardware (for Hikvision, .../Streaming/Channels/
// 102), giving a "Low" quality tier at zero server-side transcoding cost - a fallback for congested
// connections (WebRTC can then drop to it instead of just stuttering). When set, the transcoder runs
// a second leg publishing this into a `<path>-sub` MediaMTX path. Full URL (with creds) like
// rtsp_url, so a camera whose sub-stream uses a different path/host still works; redacted from
// non-admin API responses.
if (!camerasColumns.includes('sub_rtsp_url')) {
  db.exec('ALTER TABLE cameras ADD COLUMN sub_rtsp_url TEXT');
}

// Motion detection (server-side, per camera). Off by default. When enabled, a cheap
// low-res/low-fps FFmpeg leg (off the sub-stream when there is one) frame-diffs the video
// and logs a detection_event when movement is sustained past the confirmation delay, no
// more than once per cooldown. detect_zone is an optional JSON {x,y,w,h} rectangle in
// 0..1 frame fractions to restrict detection to (e.g. just the bed); null = whole frame.
// See lib/motionDetector.js.
if (!camerasColumns.includes('detect_motion_enabled')) {
  db.exec('ALTER TABLE cameras ADD COLUMN detect_motion_enabled INTEGER NOT NULL DEFAULT 0');
}
if (!camerasColumns.includes('detect_zone')) {
  db.exec('ALTER TABLE cameras ADD COLUMN detect_zone TEXT');
}
if (!camerasColumns.includes('detect_sensitivity')) {
  db.exec('ALTER TABLE cameras ADD COLUMN detect_sensitivity INTEGER NOT NULL DEFAULT 50');
}
if (!camerasColumns.includes('detect_cooldown_s')) {
  db.exec('ALTER TABLE cameras ADD COLUMN detect_cooldown_s INTEGER NOT NULL DEFAULT 60');
}
if (!camerasColumns.includes('detect_confirm_s')) {
  db.exec('ALTER TABLE cameras ADD COLUMN detect_confirm_s INTEGER NOT NULL DEFAULT 3');
}

// Optional per-camera active window for motion alerts ("quiet hours"): when enabled, motion outside
// the window is fully ignored (no push, no in-app alert). detect_start/detect_end are minutes since
// midnight (0..1439) in the app's configured timezone; start > end means the window wraps midnight
// (e.g. 20:00–07:00). Off by default = alert 24/7.
if (!camerasColumns.includes('detect_schedule_enabled')) {
  db.exec('ALTER TABLE cameras ADD COLUMN detect_schedule_enabled INTEGER NOT NULL DEFAULT 0');
  db.exec('ALTER TABLE cameras ADD COLUMN detect_start INTEGER NOT NULL DEFAULT 0');
  db.exec('ALTER TABLE cameras ADD COLUMN detect_end INTEGER NOT NULL DEFAULT 0');
}

// Sound detection: a separate audio-loudness detector (lib/soundDetector.js), parallel to motion.
// It tracks each camera's rolling ambient level (so a white-noise machine/fan is learned, not a
// one-time boot calibration) and fires when the level stays a sensitivity-controlled margin above
// that ambient for sound_confirm_s, rate-limited by sound_cooldown_s. Shares the per-camera
// quiet-hours schedule with motion. Off by default.
if (!camerasColumns.includes('detect_sound_enabled')) {
  db.exec('ALTER TABLE cameras ADD COLUMN detect_sound_enabled INTEGER NOT NULL DEFAULT 0');
  db.exec('ALTER TABLE cameras ADD COLUMN sound_sensitivity INTEGER NOT NULL DEFAULT 50');
  db.exec('ALTER TABLE cameras ADD COLUMN sound_confirm_s INTEGER NOT NULL DEFAULT 4');
  db.exec('ALTER TABLE cameras ADD COLUMN sound_cooldown_s INTEGER NOT NULL DEFAULT 120');
}

// Detection source: 'framediff' (the server-side frame-diff detector, the universal default) or
// 'mqtt' (the camera detects motion itself and publishes it — thingino/sonoff-hack etc. — which
// costs the server ~nothing). For 'mqtt', motion_mqtt_topic is the topic the camera publishes to,
// and motion_mqtt_value is an optional payload matcher override (blank = the built-in smart matcher).
// snapshot_url is an optional camera HTTP snapshot endpoint used for the alert image (avoids the
// stream keyframe-wait); it benefits BOTH sources. See lib/mqttClient.js + lib/detectionAlert.js.
if (!camerasColumns.includes('detect_source')) {
  db.exec("ALTER TABLE cameras ADD COLUMN detect_source TEXT NOT NULL DEFAULT 'framediff'");
  db.exec('ALTER TABLE cameras ADD COLUMN motion_mqtt_topic TEXT');
  db.exec('ALTER TABLE cameras ADD COLUMN motion_mqtt_value TEXT');
  db.exec('ALTER TABLE cameras ADD COLUMN snapshot_url TEXT');
}

// base_url: the origin the app reaches this server through (window.location.origin), reported on
// push registration. Used to build a device-fetchable snapshot URL for FCM image alerts — FCM
// downloads the picture by URL (unlike Pushover, which takes the bytes), so it must be a base the
// phone can actually reach (LAN IP or public domain, whichever that device used).
const pushTokenColumns = db.prepare('PRAGMA table_info(push_tokens)').all().map((c) => c.name);
if (!pushTokenColumns.includes('base_url')) {
  db.exec('ALTER TABLE push_tokens ADD COLUMN base_url TEXT');
}

// Which login session registered this device — so revoking that session (sign-out, an admin
// remotely ending a device, a password reset) can stop this device from receiving further alerts.
// Plain column, no FK — the same deliberate choice already made for user_id above (see the
// GHSA-q98f comment below): push.js filters live at send time, so a row surviving here by any
// path still can't be delivered to. A row from before this migration has session_id = NULL, which
// can never satisfy that filter — it simply stops receiving pushes until the device re-registers
// (automatic on next sign-in; see this repo's Security Advisories for the full writeup).
if (!pushTokenColumns.includes('session_id')) {
  db.exec('ALTER TABLE push_tokens ADD COLUMN session_id TEXT');
}

// GHSA-q98f: push_tokens.user_id was never cleaned up when its owning user was deleted (no FK/cascade
// — unlike sessions.user_id, which does have one). routes/auth.js's DELETE /users/:id now deletes the
// matching rows going forward; this is the one-time sweep for accounts removed BEFORE that fix existed,
// so an already-orphaned row doesn't sit there until the next unrelated schema migration happens to run
// this file at all. Runs every boot, but is a no-op after the first once there's nothing left to match.
db.exec('DELETE FROM push_tokens WHERE user_id IS NOT NULL AND user_id NOT IN (SELECT id FROM users)');

// Event-recording opt-in, per camera (separate from alerts — every detection still logs an event +
// snapshot; a video clip is only captured when this is on). Turning it on starts that camera's
// segmenter (lib/clipCapture.js). Off by default so a camera costs no disk unless asked. See
// the CHANGELOG entry for 0.17.0.
if (!camerasColumns.includes('detect_record_clips')) {
  db.exec('ALTER TABLE cameras ADD COLUMN detect_record_clips INTEGER NOT NULL DEFAULT 0');
}

// snapshot: 1 when the alert-time image was captured and saved to disk (DATA_DIR/private/detection-snapshots/
// <id>.jpg since #553; at the top level on an install not yet moved), so the in-app Alerts feed knows to show a
// thumbnail. See lib/detectionEvents.js.
const detectionEventsColumns = db.prepare('PRAGMA table_info(detection_events)').all().map((c) => c.name);
if (!detectionEventsColumns.includes('audio_label')) db.exec('ALTER TABLE detection_events ADD COLUMN audio_label TEXT');
if (!detectionEventsColumns.includes('audio_score')) db.exec('ALTER TABLE detection_events ADD COLUMN audio_score REAL');
if (!detectionEventsColumns.includes('snapshot')) {
  db.exec('ALTER TABLE detection_events ADD COLUMN snapshot INTEGER NOT NULL DEFAULT 0');
}

// Clip columns on the same detection_events row (Stage 1 recording). clip_status: NULL = no clip for
// this event (recording was off), 'pending' = capture enqueued/in progress, 'ready' = clip_path is a
// playable MP4, 'failed' = capture errored. clip_path is relative to CLIPS_DIR. The event's existing
// JPEG snapshot doubles as the clip thumbnail. See lib/clipCapture.js + lib/clipRecorder.js.
if (!detectionEventsColumns.includes('clip_status')) {
  db.exec('ALTER TABLE detection_events ADD COLUMN clip_status TEXT');
  db.exec('ALTER TABLE detection_events ADD COLUMN clip_path TEXT');
  db.exec('ALTER TABLE detection_events ADD COLUMN clip_duration_s INTEGER');
  db.exec('ALTER TABLE detection_events ADD COLUMN clip_bytes INTEGER');
}
// #932: retain a protected alert and its files through automatic history pruning.
if (!detectionEventsColumns.includes('protected')) {
  db.exec('ALTER TABLE detection_events ADD COLUMN protected INTEGER NOT NULL DEFAULT 0');
}

// Outside-the-bed motion channel on activity_samples (sleep tracking). When a camera has a bed zone,
// the motion detector now also measures movement OUTSIDE that zone — a parent coming in, or the child
// out of bed — kept separate from the in-bed motion so the sleep timeline can distinguish stirring in
// the bed from someone moving around the room. Null when there's no bed zone (whole-frame = no
// "outside") or the detector wasn't running. See lib/activityTracker.js + lib/motionDetector.js.
const activitySamplesColumns = db.prepare('PRAGMA table_info(activity_samples)').all().map((c) => c.name);
if (!activitySamplesColumns.includes('motion_out_peak')) {
  db.exec('ALTER TABLE activity_samples ADD COLUMN motion_out_level REAL');
  db.exec('ALTER TABLE activity_samples ADD COLUMN motion_out_peak REAL');
}

// ROADMAP §1.4 Phase 1: diagnostic percentiles and population sd of each minute's sound excursion.
// Historical rows stay NULL; no backfill or live gating. Keep this last-sentinel group inside the
// schema transaction so a failed boot cannot leave only some of the three columns committed.
if (!activitySamplesColumns.includes('sound_sd')) {
  db.exec('ALTER TABLE activity_samples ADD COLUMN sound_p75 REAL');
  db.exec('ALTER TABLE activity_samples ADD COLUMN sound_p90 REAL');
  db.exec('ALTER TABLE activity_samples ADD COLUMN sound_sd REAL');
}

// #1394 step 3a: the slow room level for sleep tracking and what it was worked out from (lib/sleepSoundLevel.js), in
// dBFS. Nothing reads them yet. NULL = not known: an older row, no sound in the minute, or too little to go on.
// `sound_silent_windows` is last-sentinel, and is NULL rather than 0 on rows from before it was counted.
if (!activitySamplesColumns.includes('sound_silent_windows')) {
  db.exec('ALTER TABLE activity_samples ADD COLUMN sound_db_floor REAL');
  db.exec('ALTER TABLE activity_samples ADD COLUMN sound_db_p10 REAL');
  db.exec('ALTER TABLE activity_samples ADD COLUMN sound_db_hist BLOB');
  db.exec('ALTER TABLE activity_samples ADD COLUMN sound_silent_windows INTEGER');
}

// Sleep Stage 2 phase 5 (temp/humidity correlation): store each computed night's average room
// temperature (Celsius) and humidity (%), derived from the child's cameras' sensor_readings over the
// window. Kept on the night row so the insights correlation reads them without re-scanning sensor
// history. Null when the child's cameras have no MQTT sensor. See lib/sleepAnalysis.js (nightClimate).
const sleepNightsColumns = db.prepare('PRAGMA table_info(sleep_nights)').all().map((c) => c.name);
if (!sleepNightsColumns.includes('avg_temperature')) {
  db.exec('ALTER TABLE sleep_nights ADD COLUMN avg_temperature REAL');
  db.exec('ALTER TABLE sleep_nights ADD COLUMN avg_humidity REAL');
}

// Automatic wake clips (roadmap 2.4). A wake detected by the sleep tracker records a short clip so
// there is something to look at in the morning, WITHOUT firing an alert — measured over 101 prod
// wakes, 53% never alert, because the tracker counts a minute active on a ~200 ms blip while an alert
// needs 2-3 seconds sustained. `kind` keeps those automatic clips out of the manual keepsakes list:
// a manual recording is something a person chose to keep and is never auto-deleted, whereas wake clips
// accumulate nightly and are pruned on a retention window like alert clips.
const recordingsColumns = db.prepare('PRAGMA table_info(recordings)').all().map((c) => c.name);
if (!recordingsColumns.includes('kind')) {
  db.exec("ALTER TABLE recordings ADD COLUMN kind TEXT NOT NULL DEFAULT 'manual'");
  db.exec('CREATE INDEX IF NOT EXISTS idx_recordings_kind ON recordings(kind, created_at DESC)');
}
if (!recordingsColumns.includes('protected')) {
  db.exec('ALTER TABLE recordings ADD COLUMN protected INTEGER NOT NULL DEFAULT 0');
}

// Onset/wake derived from the out-of-bed / into-bed transition events (bed_transitions below). These
// were introduced as shadow values for validation; they are now what onset_at/wake_at are set from when
// a transition corroborates them, and are still recorded separately so the promotion stays auditable
// (and revertible). See lib/sleepAnalysis.js.
if (!sleepNightsColumns.includes('onset_at_shadow')) {
  db.exec('ALTER TABLE sleep_nights ADD COLUMN onset_at_shadow TEXT');
  db.exec('ALTER TABLE sleep_nights ADD COLUMN wake_at_shadow TEXT');
}

// The transition-derived times are now the AUTHORITATIVE onset_at/wake_at (sleepAnalysis's
// USE_TRANSITION_TIMES). These keep the movement-only figures the app used before that promotion, so the
// two methods stay comparable night by night and a regression is visible rather than silent. Nullable:
// rows computed before this migration simply have no algo value recorded.
if (!sleepNightsColumns.includes('onset_at_algo')) {
  db.exec('ALTER TABLE sleep_nights ADD COLUMN onset_at_algo TEXT');
  db.exec('ALTER TABLE sleep_nights ADD COLUMN wake_at_algo TEXT');
}

// Sleep report notification history (ROADMAP 1.6): what the parent was actually TOLD about this
// night's wake time. Deliberately excluded from upsertNight's own column list — an ordinary recompute
// (including the admin "Recompute this night" route) must never touch these; only the notify path in
// runNightlySleepJob writes them. notified_at is written once (the first notification) and never
// overwritten — its only job is telling "never notified" apart from "notified, wake was unknown"
// (notified_wake_at still null). notified_wake_at doubles as the one-shot follow-up cap: once a
// follow-up sets it to a real value, nothing can make it null again (see sleepAnalysis.js's
// `would_blank_notified_wake` refusal), so the condition that gates a follow-up can never be true twice
// for the same night.
if (!sleepNightsColumns.includes('notified_at')) {
  db.exec('ALTER TABLE sleep_nights ADD COLUMN notified_at TEXT');
  db.exec('ALTER TABLE sleep_nights ADD COLUMN notified_wake_at TEXT');
}

// Minutes within [onset, sleepEnd) with no activity_samples row at all — never counted toward
// asleep/awake (issue #442). NULL on rows computed before this migration, same as every other
// figure here for a pre-existing row; applyCorrection() (sleepReviews.js) treats a NULL the same
// as 0 via `?? 0`, matching how it already treats a missing awake_minutes.
if (!sleepNightsColumns.includes('unknown_minutes')) {
  db.exec('ALTER TABLE sleep_nights ADD COLUMN unknown_minutes INTEGER');
}

// "In bed" — when the child was put down, as distinct from onset_at ("asleep", when the room went
// quiet). On a bedtime-story night the two are minutes apart, and showing only "asleep" made every such
// night look wrong to the parent who put them down. The value itself is not new: it is the put-down the
// analysis already adopts (sleepAnalysis.js's onsetTransitionAt, the into_bed marker on the timeline) —
// it just never reached a headline field or this table before. NULL when no qualifying put-down was
// found, and on rows computed before this column existed. Also in the CREATE TABLE above for fresh
// installs, same as unknown_minutes; this guard is the upgrade path.
if (!sleepNightsColumns.includes('in_bed_at')) {
  db.exec('ALTER TABLE sleep_nights ADD COLUMN in_bed_at TEXT');
}

// What produced a stored night (#361): a small versioned JSON of the scored camera's id, the timezone, the
// window actually used and the scoring version (`SCORING_ALGO`), written by upsertNight on every store
// (sleepAnalysis.js scoringContextFor). Before this, a row kept the answer but not the question, so a later
// re-score silently used today's camera and settings. NULL means "unknown provenance": every row stored
// before this column. There is no automatic backfill, on purpose: the old camera cannot be known, and
// inventing one would be worse than NULL. A legacy row stays NULL until it is next successfully re-stored (the
// nightly job or a review save re-storing a provisional last night, or an admin Recompute), which writes a
// context like any other store.
// Every reader must treat NULL as "today's behaviour". The one reader (#361 PR 3) is the admin Recompute's
// "use the settings this night was saved with", which a NULL row cannot offer (the dialog says why). Also in
// the CREATE TABLE above for fresh installs; this guard is the upgrade path.
if (!sleepNightsColumns.includes('scoring_context')) {
  db.exec('ALTER TABLE sleep_nights ADD COLUMN scoring_context TEXT');
}

// #700: the `created_at` (UTC 'YYYY-MM-DD HH:MM:SS', as stored in bed_transitions) of the EARLIEST out_of_bed
// that the departure scan's lead test skipped on this night as far earlier than the child usually gets up, where
// the skip changed the night (sleepAnalysis.js, LEAD_FACTOR). NULL when nothing was skipped, and on every row
// stored before this column: no backfill, because whether an old night would have been skipped depends on the
// history it had then. Its one reader is the lead test's history, which takes it as that night's departure
// candidate in place of wake_at (COALESCE), so a skipped night still teaches the rule a new routine; NULL means
// "use wake_at". Written by upsertNight with the other computed columns. Also in the CREATE TABLE above for fresh
// installs; this guard is the upgrade path.
if (!sleepNightsColumns.includes('wake_unconfirmed_at')) {
  db.exec('ALTER TABLE sleep_nights ADD COLUMN wake_unconfirmed_at TEXT');
}

// #917 (follow-up to #506): the ESPHome sensor SHADOW of the night (sleepAnalysis.js, addSensorShadow). `wake_at_sensor`
// is the wake (UTC 'YYYY-MM-DD HH:MM:00', like wake_at) a second pass with the sensor rule would have reported, and
// `sensor_rejects` how many distinct camera exits that rule rejected. Both NULL means the night had no heart-rate or
// breathing-rate rows when it was stored, and on every row stored before these columns: no backfill, because the raw
// readings behind an old night may already be pruned. Written by upsertNight with the other computed columns. NOTHING
// reads them for a wake, a figure, a push or an alert; they are kept so the sensor rule can be judged against reviewed
// nights after the raw readings are gone (docs/esphome.md). Also in the CREATE TABLE above for fresh installs; these
// are the upgrade path, one guard per column so neither can be skipped because the other exists.
if (!sleepNightsColumns.includes('wake_at_sensor')) {
  db.exec('ALTER TABLE sleep_nights ADD COLUMN wake_at_sensor TEXT');
}
if (!sleepNightsColumns.includes('sensor_rejects')) {
  db.exec('ALTER TABLE sleep_nights ADD COLUMN sensor_rejects INTEGER');
}

// The night's stored facts (sleep score plan, phase 1a; sleepAnalysis.js, "THE NIGHT'S STORED FACTS"). `stir_minutes`
// is how many minutes of the sleep span had in-bed movement outside a counted wake; `summary_facts` a small versioned
// JSON text ({ v, climate: { temp_min, temp_max }, sleep: { wakes, room_activity_wakes } }). Both come from the
// per-minute samples, which are deleted after 30 days, and that is why they are stored: a later sleep score and night
// summary need them for older nights. Both NULL on every row stored before these columns, and there is NO backfill:
// the samples behind an old night may already be gone, and a figure worked out from part of a night would be worse
// than none. A reader must take NULL as "not known", never as zero stirring. Written by upsertNight with the other
// computed columns; nothing reads them for an onset, a wake, a figure, a push or an alert. Also in the CREATE TABLE
// above for fresh installs; these are the upgrade path, one guard per column so neither can be skipped because the
// other exists.
if (!sleepNightsColumns.includes('stir_minutes')) {
  db.exec('ALTER TABLE sleep_nights ADD COLUMN stir_minutes INTEGER');
}
if (!sleepNightsColumns.includes('summary_facts')) {
  db.exec('ALTER TABLE sleep_nights ADD COLUMN summary_facts TEXT');
}

// Quick-silence: a per-camera temporary mute of ALL alerts (motion/sound/ONVIF/MQTT), for when you're
// still up as the alert schedule kicks in. Epoch millis; NULL/past = not muted. inActiveWindow() reads
// it fresh each check so a snooze set from the UI takes effect without restarting the detector leg.
if (!camerasColumns.includes('alerts_snoozed_until')) {
  db.exec('ALTER TABLE cameras ADD COLUMN alerts_snoozed_until INTEGER');
}

// WHO did it (#552). Every column below is nullable with no default, and NULL is the right answer for
// every row that already exists: nothing before this recorded a person, and none may be invented (an old
// restart could have been a person or the watchdog, and the history cannot say which). Each column has its
// own guard, so no group can be skipped half way; the transaction around this whole section is what makes
// the set atomic (see the top of this file). Downgrade-safe for the SCHEMA: older code names the columns it
// inserts, so an extra nullable column is invisible to it.
//
// ⚠️ NOT downgrade-safe for PRIVACY (PR #663 review; KNOWN LIMIT, docs/camera-controls.md). An older version's
// diagnostics bundle sends Camera history as a SELECT * (getRecentEvents), with no person/system reduction,
// so after a downgrade it carries actor_user_id and actor_username for every row this version wrote, until
// those rows age out (up to 30 days) or Camera history is cleared. Nothing here can prevent that: the old
// code is what runs.
//
// camera_events: the actor of a person-caused event (a silence, a restart, a reboot); NULL = the system.
const cameraEventsColumns = db.prepare('PRAGMA table_info(camera_events)').all().map((c) => c.name);
for (const col of ['actor_user_id', 'actor_username']) {
  if (!cameraEventsColumns.includes(col)) db.exec(`ALTER TABLE camera_events ADD COLUMN ${col} TEXT`);
}
// cameras.alerts_snoozed_by: the username of whoever set the CURRENT silence, shown on the tile while it
// lasts. NULL = not muted, or muted before this column existed (the tile then shows no name). Named
// `_by`, not `_user`/`_username`, on purpose: cameras-assign-exposure.test.js fails on any cameras column
// matching /user/ until someone decides whether it is a credential, and this one is not.
if (!camerasColumns.includes('alerts_snoozed_by')) {
  db.exec('ALTER TABLE cameras ADD COLUMN alerts_snoozed_by TEXT');
}
// sleep_reviews: who last answered the review (see the CREATE TABLE above).
for (const col of ['answered_by_user_id', 'answered_by_username']) {
  if (!sleepReviewColumns.includes(col)) db.exec(`ALTER TABLE sleep_reviews ADD COLUMN ${col} TEXT`);
}

// camera_silences (#552, the long-silence notice): ONE row per camera, describing its current or most recent
// silence "episode" — consecutive silences of that camera's alerts, renewed within lib/silences.js's rejoin gap,
// counted as one. Written only inside the snooze route's transaction (routes/cameras.js), so it moves exactly
// when the mute does. Epoch millis, like cameras.alerts_snoozed_until:
//   started_at  when the episode's first silence was set;
//   ended_at    when its latest silence ends (or ended: an un-mute brings it forward to the un-mute);
//   notified    1 once the admins have been told about THIS episode, so it is told once, not per renewal.
// No person is stored here (the who is in camera_events), so the diagnostics bundle has nothing to strip.
//
// Why a table of its own and not the SNOOZE rows in camera_events: that history is pruned at 2,000 rows / 30
// days SHARED by every camera (lib/cameraEvents.js), so a flapping camera elsewhere can prune a silence's rows
// mid-episode, and their detail is free text ("muted for 30 min") a count would have to parse. CASCADE: deleting
// a camera deletes its episode (a demo reset deletes every camera, lib/demoSeed.js). CREATE IF NOT EXISTS is both
// the fresh-install and the upgrade path; nothing to backfill (a silence set before the upgrade starts its episode
// at its next renewal). Downgrade-safe: older code never reads it.
db.exec(`
  CREATE TABLE IF NOT EXISTS camera_silences (
    camera_id TEXT PRIMARY KEY,
    started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL,
    notified INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (camera_id) REFERENCES cameras(id) ON DELETE CASCADE
  )
`);

// Naps logged by hand (#1412, lib/naps.js). Times are UTC text WITH seconds; ended_at NULL = still running, and the
// partial unique index allows one running nap per child. Kept until someone deletes them, like sleep_nights.
// CREATE IF NOT EXISTS upgrades existing databases; older versions ignore the table.
db.exec(`
  CREATE TABLE IF NOT EXISTS naps (
    id TEXT PRIMARY KEY,
    child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_naps_child ON naps(child_id, started_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_naps_running ON naps(child_id) WHERE ended_at IS NULL;
`);

// #1037, Opus/Codex plan review: the asleep latch belongs to both the camera and its child.
// A camera can be reassigned, and its child_id becomes NULL on child deletion. These timestamps are epoch ms;
// the window start, rather than the saved time, decides whether a latch is still valid after a restart.
// CREATE IF NOT EXISTS upgrades existing databases; older versions simply ignore this table.
db.exec(`
  CREATE TABLE IF NOT EXISTS wake_asleep_latch (
    camera_id TEXT PRIMARY KEY REFERENCES cameras(id) ON DELETE CASCADE,
    child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
    window_start_ms INTEGER NOT NULL,
    asleep_at INTEGER NOT NULL
  )
`);
// #1393: 0 = the watcher marked the child asleep before any put-down was seen, so the first one drops the latch.
// Stored rather than worked out from asleep_at, so a server clock stepped backwards cannot reorder the two.
// Rows written before this column count as 1: an upgrade must not wake a child who is already asleep.
if (!db.prepare('PRAGMA table_info(wake_asleep_latch)').all().some((c) => c.name === 'had_putdown')) {
  db.exec('ALTER TABLE wake_asleep_latch ADD COLUMN had_putdown INTEGER NOT NULL DEFAULT 1');
}

// Nightlight Camera sensors (lib/nightlightCamera.js, lib/cameraSensors.js). All additive; an older version ignores them.
//  - cameras.sensor_source: NULL, or 'nightlight-api' when the owner chose to use the camera's own sensors.
//    sensor_api_port is the camera's API port (8080), nlcam_device_id the camera's own id (set by the server after it
//    has asked the camera, never taken from a client), sensor_groups the switches as JSON ({climate,radar,light,pad}
//    booleans; NULL means all on). None of these names holds a secret: the login is the stream login already stored.
//  - sensor_readings.simulated: 1 for a reading the camera said was invented (a bench camera). DEFAULT 0, so every
//    existing row keeps meaning "real" and no stored or reported number moves. sleepAnalysis.js nightClimate ignores
//    rows with simulated = 1.
//  - nlcam_readings: per-minute radar / light / bed-pad aggregates, shaped like esphome_readings. CASCADE: deleting a
//    camera deletes its rows. Nothing reads it yet (a later phase feeds the night card; see lib/cameraSensors.js).
const camerasColumnsNl = db.prepare('PRAGMA table_info(cameras)').all().map((c) => c.name);
if (!camerasColumnsNl.includes('sensor_source')) db.exec('ALTER TABLE cameras ADD COLUMN sensor_source TEXT');
if (!camerasColumnsNl.includes('sensor_api_port')) db.exec('ALTER TABLE cameras ADD COLUMN sensor_api_port INTEGER NOT NULL DEFAULT 8080');
if (!camerasColumnsNl.includes('nlcam_device_id')) db.exec('ALTER TABLE cameras ADD COLUMN nlcam_device_id TEXT');
if (!camerasColumnsNl.includes('sensor_groups')) db.exec('ALTER TABLE cameras ADD COLUMN sensor_groups TEXT');
const sensorReadingsColumns = db.prepare('PRAGMA table_info(sensor_readings)').all().map((c) => c.name);
if (!sensorReadingsColumns.includes('simulated')) db.exec('ALTER TABLE sensor_readings ADD COLUMN simulated INTEGER NOT NULL DEFAULT 0');
// ESPHome as a camera's room-climate source (lib/climateSource.js). Two nullable ids of esphome_entities rows: the sensor
// that gives this camera's temperature and the one that gives its humidity. NULL on both (every existing camera) means
// the camera's climate comes from its MQTT topic exactly as before, so no stored or reported number moves on upgrade.
// Deliberately NOT foreign keys: esphome_entities rows are deleted when a device or child is deleted and retired when a
// sensor stops being reported, and a camera must keep its choice through a retire. A pointer to a row that is gone is
// safe because esphome_entities.id is AUTOINCREMENT (ids are never reused), so it can only ever mean "that sensor, not
// reporting" and never silently become some other entity.
const camerasColumnsClimate = db.prepare('PRAGMA table_info(cameras)').all().map((c) => c.name);
if (!camerasColumnsClimate.includes('climate_esphome_temp')) db.exec('ALTER TABLE cameras ADD COLUMN climate_esphome_temp INTEGER');
if (!camerasColumnsClimate.includes('climate_esphome_humidity')) db.exec('ALTER TABLE cameras ADD COLUMN climate_esphome_humidity INTEGER');
// cameras.climate_off: 1 = this camera has NO room climate from MQTT or ESPHome (owner, 2026-12-02: "an off on it"). It is a
// flag of its own, not a cleared topic and cleared sensors, so switching back restores what was set. DEFAULT 0, so every
// existing camera is exactly as before. A Nightlight Camera's own climate switch (sensor_source) is separate and still wins.
if (!camerasColumnsClimate.includes('climate_off')) db.exec('ALTER TABLE cameras ADD COLUMN climate_off INTEGER NOT NULL DEFAULT 0');
db.exec(`
  CREATE TABLE IF NOT EXISTS nlcam_readings (
    camera_id TEXT NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
    bucket INTEGER NOT NULL,
    metric TEXT NOT NULL,
    n INTEGER NOT NULL,
    mean REAL,
    min REAL,
    max REAL,
    last REAL,
    simulated INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (camera_id, bucket, metric)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS idx_nlcam_readings_bucket ON nlcam_readings(bucket);
`);

// Push a notification when a child's nightly sleep report is computed (window closed + row stored).
// On by default; fires only for a freshly-closed night (a mid-day restart re-computing an old night
// does not re-notify). See lib/sleepReportAlert.js.
if (!settingsColumns.includes('sleep_report_alert_enabled')) {
  db.exec('ALTER TABLE settings ADD COLUMN sleep_report_alert_enabled INTEGER NOT NULL DEFAULT 1');
}

// The nightly sleep report is now chosen PER CHILD (#397, #398), with two switches on the child:
//   sleep_report_enabled    send this child's nightly report at all (default 1 = on, as it has always been)
//   sleep_report_show_name  put the child's name in it (default 1 = shown, as it has always been) or say "a child"
// Both default ON so an install that upgrades behaves exactly as before. The old global switch above
// (settings.sleep_report_alert_enabled) had no control anywhere in the app, so the only way it could be 0 is a
// hand edit of the database, or the demo seed: its value is carried into every EXISTING child once, when the
// column is first added, so that choice survives and is now visible and changeable on the child. After that the
// global column is no longer read (lib/sleepReportAlert.js); it stays in the table so a downgrade still finds it.
// Runs only when the column is missing, so a later boot never overwrites a choice made on the child. A child
// created later gets the column default (on), which is the same as a new install.
// The ALTER and the copy are atomic WITHOUT a db.transaction of their own: like every group here they sit inside the
// one schema transaction opened at the top of this file (#258), so a boot that dies between them leaves neither, and
// the next boot, finding the column still absent, runs both (sleep-report-prefs-migration.test.js, "leaves NOTHING
// behind"). A nested wrapper would only add a savepoint and suggest the rest of the file needed one.
// Downgrade: an older build reads only the global switch and ignores these columns, so after a downgrade every
// tracked child's report is sent again, with its name (docs/notifications.md says so).
if (!childrenColumns.includes('sleep_report_enabled')) {
  db.exec('ALTER TABLE children ADD COLUMN sleep_report_enabled INTEGER NOT NULL DEFAULT 1');
  db.exec(
    `UPDATE children SET sleep_report_enabled =
       CASE WHEN (SELECT sleep_report_alert_enabled FROM settings WHERE id = 'app') = 0 THEN 0 ELSE 1 END`
  );
}
if (!childrenColumns.includes('sleep_report_show_name')) {
  db.exec('ALTER TABLE children ADD COLUMN sleep_report_show_name INTEGER NOT NULL DEFAULT 1');
}
if (!childrenColumns.includes('hold_alerts_until_asleep')) {
  db.exec('ALTER TABLE children ADD COLUMN hold_alerts_until_asleep INTEGER NOT NULL DEFAULT 0');
}
// "Show sleep score" (sleep score plan, phase 2), per child. DEFAULT 1: the score is shown unless an admin turns it
// off, on a new install and for every child that existed before the column did (alert-hold-migration.test.js).
// While it is 0 the sleep routes leave `score` out of every night they return for that child
// (lib/sleepScoreAttach.js); nothing else reads it. An older build ignores the column and returns the score again.
if (!childrenColumns.includes('show_sleep_score')) {
  db.exec('ALTER TABLE children ADD COLUMN show_sleep_score INTEGER NOT NULL DEFAULT 1');
}

// #941: classify before this boot seeds settings. Existing rows (including a restored backup or an
// unclaimed old install with only settings) mean this is not a new wizard install. INSERT OR IGNORE
// inside the schema transaction lets two fresh processes agree on one not_started row.
export function ensureSetupState(connection, demoMode = isDemoModeActive()) {
  connection.exec(`CREATE TABLE IF NOT EXISTS setup_state (
    id TEXT PRIMARY KEY CHECK (id = 'app'),
    status TEXT NOT NULL CHECK (status IN ('not_started', 'in_progress', 'completed', 'completed_limited', 'legacy_completed')),
    active_step TEXT NOT NULL DEFAULT 'welcome',
    flow_version INTEGER NOT NULL DEFAULT 1,
    row_version INTEGER NOT NULL DEFAULT 0,
    completed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  const legacySetup = demoMode || ['settings', 'users', 'children', 'cameras'].some(
    (table) => !!connection.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get()
  );
  connection.prepare("INSERT OR IGNORE INTO setup_state (id, status, active_step) VALUES ('app', ?, ?)")
    .run(legacySetup ? 'legacy_completed' : 'not_started', legacySetup ? 'review' : 'welcome');
}
ensureSetupState(db);

// Ensure the single settings row always exists.
db.prepare(
  `INSERT OR IGNORE INTO settings (id, app_name, accent_color, live_color, offline_color, timezone, font_choice, temp_unit)
   VALUES ('app', 'Nightlight', '#f4c56a', '#7FBFA3', '#E08585', 'UTC', 'warm-serif', 'C')`
).run();

// The default accent moved from the old pale gold (#F5D9A8) to the deeper gold (#f4c56a) that
// the refreshed UI uses. Migrate installs still on the exact old default to the new one; a value
// that isn't the old default means the user picked their own colour, so leave it untouched.
db.prepare("UPDATE settings SET accent_color = '#f4c56a' WHERE accent_color = '#F5D9A8'").run();

// #937: this server's identity, a random UUID made once and then kept. /api/health returns it and the mDNS
// announcement carries it (lib/serverIdentity.js, lib/mdnsAnnounce.js), so a phone can tell "the server I saved"
// from "another Nightlight on this network" and can recognise its server at a new address.
// WHY A COLUMN IN THE DATABASE, not a file in the data directory: the documented backup is the database file alone,
// restored into what may be a brand-new data directory. Identity that lives in the row survives that restore, so
// phones still recognise the server; a file next to it would give a restored server a new identity and every phone
// would treat it as a stranger. The cost goes the other way: a COPY of the database (production copied to a test
// server) shares the id until a "Reset server identity" action exists (planned, not built: nothing trusts the id
// yet), and of two servers with one id on one network only one is announced (docs/networking.md states it).
// Here, after the settings-row seed, so the row the UPDATE targets always exists; inside the schema transaction like
// every group above (#258), so the ALTER and the first id land together. `IS NULL` is what makes it run once: every
// later boot finds the id already set and writes nothing, so the id is stable across restarts. A database from an
// older build gets the column and a fresh id at its first boot on this one (server-identity.test.js).
if (!settingsColumns.includes('server_id')) {
  db.exec('ALTER TABLE settings ADD COLUMN server_id TEXT');
}
db.prepare("UPDATE settings SET server_id = ? WHERE id = 'app' AND server_id IS NULL").run(crypto.randomUUID());

// ── End of the schema transaction opened after the pragmas at the top. ────────────────────────────
// Reaching here means every CREATE, every migration group and the settings-row seed applied. Anything
// that threw on the way left the transaction open and unrolled, so the database still holds the schema
// it had before this boot and the next start retries from there — rather than being stuck half-way.
db.exec('COMMIT');

// How many days the per-minute device readings are kept: the one setting both the ESPHome readings and a Nightlight
// Camera's (lib/cameraSensors.js) follow, default 30. It lives here because only the files in esphome-boundaries.test.js
// may name the ESPHome settings and tables, and a reader should not have to.
export function deviceReadingRetentionDays() {
  const days = Number(db.prepare("SELECT esphome_retention_days AS days FROM settings WHERE id = 'app'").get()?.days);
  return Number.isFinite(days) && days > 0 ? days : 30;
}

export default db;
