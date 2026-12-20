import fs from 'fs';
import { logger } from './logger.js';
import { errorText } from './errorCatalogue.js';
import { dataDirFrom, FIREBASE_CLIENT_CONFIG_FILE, FIREBASE_CREDENTIALS_FILE, resolveDropInFile } from './dataPaths.js';
import db from '../db.js';
import { storeSnapshot } from './pushSnapshots.js';
import { sessionAgeCondition } from '../middleware/auth.js';
import { stripTrailingSlashes } from './stripTrailingSlashes.js';
import { isTailnetOrigin } from './tailnetAddress.js';
import { customUrl } from './customUrl.js';
import { alertTranslator, householdLanguage } from './alertText.js';
import { resolveLanguage, DEFAULT_LANGUAGE } from './languages.js';

// Push notifications via Firebase Cloud Messaging. The service-account credential is a secret,
// so it is NEVER baked into the (public) image — it's mounted as a file into the data dir. If
// it's absent, push is simply disabled (no error): everything else, including the in-app alerts
// list, works without it.
//
// #553 phase 2a: the files live in DATA_DIR/private/ once the start-up move has run; the admin still drops them at
// the TOP of the data directory (docs/notifications.md), where they work at once and are moved into private/ at the
// next start. So the default path is resolved on EVERY call (private/ first, then the top level), not once at load:
// "drop the file in, then enable push, no restart" has to keep working. FIREBASE_CREDENTIALS / FIREBASE_CLIENT_CONFIG
// still override the path, read once at load as before, and the files they name are never moved.
const DATA_DIR = dataDirFrom();
const CRED_OVERRIDE = process.env.FIREBASE_CREDENTIALS || null;
const credPath = () => CRED_OVERRIDE || resolveDropInFile(FIREBASE_CREDENTIALS_FILE, DATA_DIR);
// The client-side Firebase config (the admin's google-services.json). Nightlight is self-hosted,
// so each install uses its OWN Firebase project: the generic app fetches these values from its own
// server at runtime and initializes Firebase with them (rather than baking them into the APK).
const CLIENT_CONFIG_OVERRIDE = process.env.FIREBASE_CLIENT_CONFIG || null;
const clientConfigPath = () => CLIENT_CONFIG_OVERRIDE || resolveDropInFile(FIREBASE_CLIENT_CONFIG_FILE, DATA_DIR);

// Android notification channel the app must define (see the mobile client). Matched here so the
// notification is delivered to the right channel on Android 8+.
const ANDROID_CHANNEL = 'nightlight_alerts';

// firebase-admin's hard cap on messages per sendEach call (its FCM_MAX_BATCH_SIZE). A larger list
// throws before anything is sent, so sendToAll chunks to this size. Measured by calling sendEach
// with 500 (accepted) and 501 (throws messaging/invalid-argument) messages, issue #546.
export const FCM_MAX_BATCH = 500;

let messaging = null;

// Idempotent: initializes firebase-admin from the mounted service-account key the first time it
// finds one. Safe to call again after the admin drops the file in and enables push (no restart
// needed). Returns whether messaging is ready. Absent credential is not an error — push is simply
// unavailable until it's provided.
export async function initPush() {
  if (messaging) return true;
  const file = credPath();
  if (!fs.existsSync(file)) {
    logger.info(`[push] no Firebase credentials at ${file} — push notifications disabled`);
    return false;
  }
  try {
    const cred = JSON.parse(fs.readFileSync(file, 'utf8'));
    const { initializeApp, cert } = await import('firebase-admin/app');
    const { getMessaging } = await import('firebase-admin/messaging');
    initializeApp({ credential: cert(cred) });
    messaging = getMessaging();
    logger.info(`[push] Firebase initialized (project ${cred.project_id})`);
    return true;
  } catch (e) {
    logger.error('[push] failed to initialize Firebase:', e.message);
    return false;
  }
}

// Can this server technically deliver a push right now? Needs both the service-account key (to
// send) and the client config (so the app could register). Independent of the admin on/off switch.
export function pushConfigured() {
  return !!messaging && !!getClientConfig();
}

// The admin's explicit on/off switch (Settings → Notifications). Read live so it takes effect
// without a restart.
function pushSettingOn() {
  try {
    return !!db.prepare('SELECT push_enabled FROM settings WHERE id = ?').get('app')?.push_enabled;
  } catch {
    return false;
  }
}

// The single source of truth for "will a push actually be sent": the admin turned it on AND the
// server is technically able to deliver. Gates sendToAll and is what the app's status reflects.
export function pushEnabled() {
  return pushSettingOn() && pushConfigured();
}

// A refusal names its catalogue entry beside the English `error` (translations phase 4d), so the route can answer with a code.
const refuse = (key) => ({ ok: false, error: errorText(key), key });

// Validate the Firebase setup for the admin's "enable push" action, with a specific message per
// missing/invalid piece so the Settings page can tell the admin exactly what to fix. Returns
// { ok: true } or { ok: false, error }.
export function validatePushSetup() {
  const cred = credPath();
  if (!fs.existsSync(cred)) {
    return refuse('push.service_key_missing');
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(cred, 'utf8'));
    if (!parsed.project_id || !parsed.private_key) throw new Error('missing fields');
  } catch {
    return refuse('push.service_key_invalid');
  }
  if (!fs.existsSync(clientConfigPath())) {
    return refuse('push.google_services_missing');
  }
  if (!getClientConfig()) {
    return refuse('push.google_services_invalid');
  }
  return { ok: true };
}

// The Firebase client config the mobile app needs to initialize FCM at runtime, read from the
// admin's google-services.json. Returns null if it isn't present or is malformed. Re-read each
// call (cheap, tiny file) so dropping the file in doesn't need a restart to take effect.
export function getClientConfig() {
  try {
    const file = clientConfigPath();
    if (!fs.existsSync(file)) return null;
    const gs = JSON.parse(fs.readFileSync(file, 'utf8'));
    const client = gs?.client?.[0];
    const appId = client?.client_info?.mobilesdk_app_id;
    const apiKey = client?.api_key?.[0]?.current_key;
    const projectId = gs?.project_info?.project_id;
    const senderId = gs?.project_info?.project_number;
    if (!appId || !apiKey || !projectId || !senderId) return null;
    // Only the (non-secret) client identifiers — never the service-account private key.
    return { appId, apiKey, projectId, senderId };
  } catch {
    return null;
  }
}

// The only shape of address the app ever legitimately reports is `window.location.origin` — scheme,
// host and optional port, nothing else — so that is the only shape accepted: http(s)://host[:port],
// optionally with ONE trailing slash. The host is limited to the characters a hostname or an IPv4/IPv6
// literal can contain (underscore is allowed because a LAN machine name may have one).
//
// ⚠️ This checks the RAW STRING, on purpose, BEFORE handing it to `new URL()`. The WHATWG parser is
// deliberately forgiving — it turns `http:host`, `https:\\host`, `https://host?`, `https://host/a/..`
// and a tab in the middle of the host into a perfectly good origin — so validating only what it
// returns would quietly accept all of those. An adversarial review demonstrated exactly that against
// an earlier version that checked `pathname`/`search`/`hash` on the parsed result. `new URL()` is kept
// only to reject what the pattern cannot (a port above 65535, an impossible IPv6 literal) and to
// canonicalise. The pattern has no `@`, `/`, `?`, `#`, `\` or whitespace in the host, which is what
// rules out credentials, paths, queries, fragments and smuggled control characters in one place.
//
// It is a CHARACTER filter, not a hostname validator: `http://a..b`, `http://.` and legacy numeric
// IPv4 forms such as `http://0x7f.1` still pass (the parser canonicalises the last to 127.0.0.1, which is
// also what a browser reports). That is accepted on purpose — only an admin's device can set the shared
// address and an app reports exactly what a browser reports, so a stricter grammar would add regex
// complexity to guard a value nothing untrusted can reach.
const ORIGIN_SHAPE = /^https?:\/\/(?:[a-z0-9._-]+|\[[0-9a-f:.]+\])(?::\d{1,5})?\/?$/i;

// Returns the canonical origin (lower-cased host, default port dropped, no trailing slash) or null.
//
// ⚠️ This proves the value is a well-formed http(s) origin, NOT that it reaches this server: nothing
// here can know that. Who is allowed to *teach* the server an address is the job of registerToken's
// admin check; this only stops a malformed or non-web value from being stored at all.
export function normalizeBaseUrl(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  // 255 is well past any real origin (a max-length DNS name is 253); it only bounds hostile input.
  if (!s || s.length > 255) return null;
  if (!ORIGIN_SHAPE.test(s)) return null;
  try {
    return new URL(s).origin;
  } catch {
    return null;
  }
}

// Limits on POST /api/push/register (issue #546, second half). Both exist only to bound what a signed-in
// account can make the server store and later send to; neither is meant to be reached in normal use.
//
// ⚠️ Both numbers are GENEROUS GUESSES, not measurements from this or any house.
//   - MAX_PUSH_TOKEN_LENGTH 4096: a real FCM registration token is roughly 150-200 characters, so this is
//     over twenty times longer than anything seen. It is deliberately NOT tight: rejecting a real token
//     would silently cost a device its alerts, while accepting a long hostile one costs a few kilobytes.
//   - MAX_PUSH_TOKENS_PER_USER 25: one person's phones, tablets and stale tokens left by reinstalls
//     (every reinstall mints a new token and the old one lingers until FCM reports it dead). A household
//     would have to sign one account in on 25 devices to see it, and at the cap the oldest simply make way.
//     Without a cap one account could register without bound and make every alert fan out to all of it.
export const MAX_PUSH_TOKEN_LENGTH = 4096;
export const MAX_PUSH_TOKENS_PER_USER = 25;

function isAdminUser(userId) {
  if (!userId) return false;
  return !!db.prepare("SELECT 1 FROM users WHERE id = ? AND role = 'admin'").get(userId);
}

// sessionId: the login session that made this registration call (req.user.sid — always a live
// session, requireAuth guarantees it). NOT coalesced like base_url — unlike a missing base_url
// (which just means an older app didn't send one), a re-register always carries a real, current
// session, and the whole point is to always rebind to whichever session registered most recently
// (e.g. a fresh sign-in after logging out), never to keep pointing at a now-stale one.
export function registerToken(token, platform, userId, baseUrl, sessionId) {
  if (!token) return;
  // A value that isn't a well-formed origin is dropped, not an error: the device still registers (an
  // unrecognised hint must never cost someone their alerts) and just gets no snapshot/deep-link base.
  const origin = normalizeBaseUrl(baseUrl);
  // COALESCE on base_url so a re-register from an older app that doesn't send it keeps the last
  // known good value rather than nulling out the device's snapshot-fetch base.
  //
  // The upsert and the cap's eviction below are ONE transaction: as two autocommit statements, a crash
  // or error between them would leave the account one over its cap (found in review of #662). The
  // admin public-URL write further down stays outside it on purpose — it is already best-effort and
  // must never roll back a registration.
  db.transaction(() => {
    db.prepare(
      `INSERT INTO push_tokens (token, user_id, platform, base_url, session_id, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(token) DO UPDATE SET
         user_id = excluded.user_id, platform = excluded.platform,
         base_url = COALESCE(excluded.base_url, push_tokens.base_url),
         session_id = excluded.session_id, updated_at = datetime('now')`
    ).run(token, userId || null, platform || null, origin, sessionId || null);
    // Per-user cap, applied AFTER the upsert so that (a) re-registering a token the user already has is a
    // plain refresh that can never be turned away, and (b) a NEW token still registers at the cap, by
    // retiring that user's oldest ones. Rejecting the new token instead would be the wrong trade: the
    // newest token is the live device, the oldest are the likeliest to be stale (a reinstall mints a new
    // token and orphans the old), and a refusal would leave a working phone without alerts with no way
    // for the user to fix it. Keeps the token just registered plus the (MAX - 1) most recently updated
    // others; the tie-break on rowid matters because updated_at has one-second resolution. Scoped to this
    // user_id only, so one account can never evict another's devices. A row with no user (not reachable
    // through the route, which always has one) is not capped.
    //
    // ⚠️ KNOWN LIMIT: the cap is enforced only when an account registers, and it only ever removes down to
    // the cap. An account that already holds more than MAX tokens (registered before this limit existed)
    // is trimmed to MAX the next time ONE of its devices registers — not at upgrade, and not on its own.
    // No startup migration, on purpose: it would be a silent bulk delete of stored data on upgrade, and the
    // next app launch trims it anyway.
    //
    // ⚠️ The `token != ?` guards matter beyond the "never evict the new token" case: a token that MOVES
    // here from another account keeps its old (low) rowid, so on an updated_at tie it would rank oldest
    // and be the one evicted — the guards are what keep it.
    if (userId) {
      db.prepare(
        `DELETE FROM push_tokens
          WHERE user_id = ? AND token != ?
            AND token NOT IN (
              SELECT token FROM push_tokens WHERE user_id = ? AND token != ?
               ORDER BY updated_at DESC, rowid DESC LIMIT ?)`
      ).run(userId, token, userId, token, MAX_PUSH_TOKENS_PER_USER - 1);
    }
  })();
  // Zero-config learning of THIS server's own public URL: the origin an app reaches us through is an
  // address that opens us in that app. Stash it so deep links can carry it and a tap always lands on
  // the sending server (see getPublicBaseUrl / detectionAlert.js).
  //
  // Only an ADMIN's device may teach it. This one value is global — every household member's alert
  // links follow it — so it is server configuration, like everything else only an admin can change,
  // not a per-device hint. A caregiver's own address is still stored on their own token above (it is
  // only ever used to build links delivered to that same device). Decided from the database here,
  // not passed in by the caller, so no future caller can forget the check.
  //
  // Never from a Tailscale origin (2026-11-06): a phone that falls back to the Tailscale address while its owner is away registers
  // under that origin, and one admin phone away from home would then point EVERY household member's alert links at the .ts.net
  // address, including phones that are at home. That device's own token above still keeps its own origin (its alerts are only
  // ever sent to that device), so its alerts keep working; only the shared value ignores it.
  if (origin && isAdminUser(userId) && !isTailnetOrigin(origin)) {
    try {
      db.prepare('UPDATE settings SET public_base_url = ? WHERE id = ?').run(origin, 'app');
    } catch {
      // Non-fatal — deep links just fall back to the server-less scheme.
    }
  }
}

// This server's own public URL, used to stamp deep links so a tapped alert opens the server that
// sent it, not whichever server the app last had open. Prefer the value learned on push-register
// (settings.public_base_url), but fall back to the most recently registered ADMIN device's base_url —
// that too is an address a real app used to reach us, so it's a valid "open this server" URL. The
// fallback matters right after upgrading to this version: a server registered by an older app has a
// token base_url but no settings value yet, and would otherwise emit server-less links until the
// next fresh registration. Null when nothing usable exists — including a household whose only app
// users are caregivers, which degrades to the plain nightlight://camera/:id link (opens in place).
//
// Both the stored value and every fallback candidate are re-validated on READ, and the fallback is
// admin-only for the same reason registerToken's write is: rows written before that check existed
// (or by any other route to the table) must not be able to change where the household's links point.
export function getPublicBaseUrl() {
  // Operator-set: a wrong or unreachable CUSTOM_URL breaks every alert link; the server cannot test reachability.
  const custom = customUrl();
  if (custom) return custom;
  try {
    const stored = normalizeBaseUrl(
      db.prepare('SELECT public_base_url FROM settings WHERE id = ?').get('app')?.public_base_url
    );
    // A stored Tailscale origin (learned before the rule in registerToken existed) is passed over on READ too, so the fix does
    // not wait for the next registration; the fallback then finds the newest admin device that is not on Tailscale.
    return (stored && !isTailnetOrigin(stored) ? stored : null) || newestAdminDeviceBaseUrl();
  } catch {
    return null;
  }
}

// The fallback half of getPublicBaseUrl. `IN (admins)` rather than `NOT IN (caregivers)` on purpose:
// push_tokens.user_id has no foreign key, so a row can name a user that no longer exists, and only
// the positive form excludes it. Walks newest-first and takes the first VALID value, so one malformed
// legacy row can't hide an older good one behind it.
// `disabled = 0` (#1233): a disabled admin's device no longer decides where the household's links point. Disabling
// deletes its registrations anyway (routes/auth.js); this holds for a row that outlived that.
function newestAdminDeviceBaseUrl() {
  const rows = db
    .prepare(
      `SELECT pt.base_url FROM push_tokens pt
        WHERE pt.base_url IS NOT NULL AND pt.base_url != ''
          AND pt.user_id IN (SELECT id FROM users WHERE role = 'admin' AND disabled = 0)
        ORDER BY pt.updated_at DESC`
    )
    .all();
  for (const { base_url } of rows) {
    const origin = normalizeBaseUrl(base_url);
    if (origin && !isTailnetOrigin(origin)) return origin;
  }
  return null;
}

export function removeToken(token) {
  if (token) db.prepare('DELETE FROM push_tokens WHERE token = ?').run(token);
}

// Fire-and-forget push to every registered device. Never throws into the caller (a push failure
// must not disrupt detection). Prunes tokens FCM reports as permanently dead. An optional JPEG
// buffer is attached as a picture: FCM downloads it by URL (it can't carry the bytes like Pushover),
// so we stash the frame behind a short-lived unguessable URL built on each device's own reported
// base (see pushSnapshots.js). A device that never reported a base, or the whole thing when no image
// is given, simply gets the text-only alert.
// Every push_tokens row still worth delivering to. Defense in depth against GHSA-q98f:
// push_tokens.user_id has no FK/cascade, so a caller of DELETE /users/:id that ever misses the
// explicit cleanup there (routes/auth.js) — now, or in a future edit — must not be able to deliver
// to that device anyway. A NULL user_id also can't match this, which is correct: the only real
// caller of registerToken (routes/push.js) always supplies req.user.id, so a NULL row is either
// stale data or something that was never tied to a live, deletable account. Exported (rather than
// left inline in sendToAll) so the filter itself is directly testable without needing a real
// Firebase Admin SDK setup — `messaging` is module-level, non-exported state only initPush() can
// set, which real credentials are needed for.
// Same defense-in-depth reasoning as the user_id filter above, now for the session that registered
// each device: a row whose session has been revoked (signed out, an admin ending a device, a
// password reset) must not be delivered to even if some caller never explicitly cleaned it up. A
// row from before this filter existed (session_id NULL) is excluded too — NULL never satisfies IN
// (...) — until that device re-registers under a live session (see this repo's Security Advisories
// for the full writeup).
//
// The session subquery ALSO checks absolute age, not just row existence: a `sessions` row can still
// be in the table after its lifetime (SESSION_TTL_DAYS) ends, until the daily purge
// (middleware/auth.js's purgeExpiredSessions) deletes it, and that device's API access has already,
// correctly, stopped. The age condition comes from middleware/auth.js's sessionAgeCondition, the same
// one the request check uses (#562), so a lowered SESSION_TTL_DAYS stops push to exactly the devices it
// signs out, at the same moment, and the two cannot drift.
//
// Two optional narrowings (#552, the long-silence notice, which is for the admins and not for whoever set the
// silence), both OFF by default so every existing caller still reaches every live device:
//   adminsOnly     only devices of accounts that are admins NOW, read from `users` at send time, so a demoted
//                  admin stops receiving at once. The positive `IN (admins)` form, not `NOT IN (caregivers)`,
//                  for the reason newestAdminDeviceBaseUrl gives: a row naming a user that no longer exists, or
//                  a role this build does not know, must not match. Aliased `u` on purpose: the same filter
//                  unaliased is newestAdminDeviceBaseUrl's, and scripts/mutants.json anchors each by its exact
//                  text, which must appear exactly once in this file.
//   excludeUserId  not this account's devices (the person who set the silence).
// Both sit on top of the user and session filters above, never instead of them.
//
// The user filter requires an ENABLED account (#1233, `disabled = 0`): a disabled account's devices get none of the
// app's alerts. Disabling deletes its registrations and sessions (routes/auth.js), so this is the same defence in depth
// as the rest of this filter, for a row that outlived that delete. It cannot reach Pushover, ntfy or Gotify: those are
// household-wide destinations, not per account (the docs say so).
//
// Each row also carries `language` (#1282 phase 5): the language that device's alerts are worded in, resolved at SEND
// time from the account's own choice (users.language), then the household's (settings.language), then English, so a
// change of either applies to the next alert. Who receives an alert is a permission property (GHSA-q98f), so reading
// the language must never change the rows: it is a correlated subquery in the SELECT list, not a join. users.id is the
// primary key, so the subquery yields at most one value and can neither add nor drop a row; a row whose user is gone
// reads NULL there and could not pass the WHERE anyway. There is no ORDER BY, as before (push-batching.test.js relies
// on rowid order). The WHERE text below is byte for byte what it was: scripts/mutants.json anchors on it, and the
// recipient tests in push.test.js and push-language.test.js run against it unchanged.
export function activePushTokens({ adminsOnly = false, excludeUserId = null } = {}) {
  const age = sessionAgeCondition();
  let sql = `SELECT pt.token, pt.base_url, (SELECT language FROM users WHERE id = pt.user_id) AS user_language FROM push_tokens pt
        WHERE pt.user_id IN (SELECT id FROM users WHERE disabled = 0)
          AND pt.session_id IN (
            SELECT id FROM sessions WHERE ${age.sql}
          )`;
  const params = [...age.params];
  if (adminsOnly) sql += `\n          AND pt.user_id IN (SELECT u.id FROM users u WHERE u.role = 'admin')`;
  if (excludeUserId) {
    sql += '\n          AND pt.user_id != ?';
    params.push(excludeUserId);
  }
  // Read once per call (every send asks afresh), not once per row and never at module load.
  const household = householdLanguage();
  return db.prepare(sql).all(...params).map(({ token, base_url, user_language }) => ({
    token,
    base_url,
    language: resolveLanguage({ user: user_language, household }),
  }));
}

// The fixed English an alert falls back to when its composer gives nothing usable even in English (plan review M1).
// Plain constants in code, so this last step cannot itself fail.
const FALLBACK_TEXT = Object.freeze({ title: 'Nightlight', body: 'Alert' });
// The longest title and text a composer may hand over, in characters (UTF-16 units, JavaScript's `.length`). Pushover's
// own caps are 250 and 1024 (lib/pushover.js); FCM refuses a message over 4096 bytes in all, and a refused message comes
// back as `invalid-argument`, which sendToEach below treats as a dead device and DELETES. So a text that could be
// refused never reaches FCM: an over-long one falls back to English, then to FALLBACK_TEXT. Today's longest English (a
// camera or child name in a sentence) is far below both; a name of several hundred characters would fall back, which is
// the trade for never losing a device to its own alert's length.
// These caps also bound the BYTES: one UTF-16 unit is at most 3 bytes of UTF-8 (a character outside the BMP is 2 units
// and 4 bytes), so a title is at most 750 bytes and a text at most 3000. A separate byte cap per field could therefore
// never fire, and there is none. Together they can still pass 4096 bytes (review round 1, Codex: a 240-character title
// and a 970-character text of 3-byte characters assemble to about 4.3 KB), which is why sendToEach measures each
// ASSEMBLED message as well (MAX_MESSAGE_BYTES).
const MAX_TITLE = 250;
const MAX_BODY = 1000;
const usableField = (v, max) => typeof v === 'string' && v !== '' && v.length <= max;

// The most a whole message may weigh, in UTF-8 bytes of its JSON, before sendToEach tries a shorter text. FCM's limit
// is 4096 bytes of payload (the notification and the data); this measures MORE than FCM counts (the token, the Android
// and APNs fields and the JSON punctuation as well), and stops at 3800 for a margin, so it can only be stricter than
// FCM, never looser. The cost of strictness is a device that gets English or "Nightlight" / "Alert" when its own text
// would have fitted; the cost of looseness is a deleted device.
const MAX_MESSAGE_BYTES = 3800;
const messageBytes = (msg) => Buffer.byteLength(JSON.stringify(msg), 'utf8');

// One language's { title, body } from a composer, or null when it is not usable: it threw, returned something that is
// not an object of two non-empty strings within the caps above, or returned a Promise (composers are synchronous; a
// Promise's title would be undefined). WHY CHECK AT ALL: a bad result must never cost a device. FCM answers an invalid
// message with `invalid-argument`, and that code prunes the token below, so a broken French phrase would otherwise
// unregister every French reader's phone. A rejected Promise is given a handler so it cannot become an unhandled
// rejection that takes the process down.
function composeIn(compose, language) {
  try {
    const result = compose(alertTranslator(language));
    if (typeof result?.then === 'function') {
      Promise.resolve(result).catch(() => {});
    } else if (usableField(result?.title, MAX_TITLE) && usableField(result?.body, MAX_BODY)) {
      return { title: result.title, body: result.body };
    }
    logger.warn(`[push] the alert's text in "${language}" was not usable; sending it in English`);
  } catch (e) {
    logger.warn(`[push] the alert's text in "${language}" could not be built (${e?.message}); sending it in English`);
  }
  return null;
}

// Each language's text, composed ONCE per send however many devices read it (memoised by language), with the
// fallbacks above: the language, then English, then FALLBACK_TEXT. English is itself memoised, so a send whose French
// fails and whose English readers also exist composes English once.
function textPerLanguage(compose) {
  const memo = new Map();
  const textFor = (language) => {
    if (!memo.has(language)) {
      const own = composeIn(compose, language);
      memo.set(language, own ?? (language === DEFAULT_LANGUAGE ? FALLBACK_TEXT : textFor(DEFAULT_LANGUAGE)));
    }
    return memo.get(language);
  };
  return textFor;
}

// `tag` (ROADMAP §1.6) is a notification-tray dedup key: posting a later message with the SAME tag
// replaces the earlier one instead of sitting alongside it. Set on BOTH platforms' own mechanism —
// Android's `notification.tag` and APNs' `apns-collapse-id` header (64-byte limit; the caller's tag
// format, `sleep_report_<childId>_<nightDate>`, comfortably fits a UUID childId). Optional and backward
// compatible — every existing caller omits it and gets today's exact behavior (no `tag`/`apns` key at
// all).
//
// `adminsOnly` / `excludeUserId` (#552) narrow the recipients, as activePushTokens documents; omitted, every
// live device is messaged, exactly as before.
//
// `compose` (#1282 phase 5) is `(t) => ({ title, body })`: the alert's words, written with the translator it is
// handed. Each device's text is in its own language (activePushTokens' `language`); see textPerLanguage for the
// fallbacks. Only the title and body change with the language. The tag, the data (type, cameraId, server), the image
// URL, the chunking, the pruning and the log line are the same for every device, whatever it reads: in particular the
// collapse tag is NOT derived from the language, so a follow-up still replaces the original in the tray on a device
// whose person changed language in between.
export async function sendToEach(compose, data = {}, imageBuffer = null, { tag, adminsOnly = false, excludeUserId = null } = {}) {
  if (!pushEnabled()) return;
  const rows = activePushTokens({ adminsOnly, excludeUserId });
  if (rows.length === 0) return;
  // FCM data payload values must all be strings.
  const stringData = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)]));
  const snapshotId = imageBuffer ? storeSnapshot(imageBuffer) : null;
  const custom = customUrl();
  const textFor = textPerLanguage(compose);
  let shortened = 0;
  let unfit = 0;
  const messages = rows.map(({ token, base_url, language }) => {
    // Carry the server this alert came from so a tap can switch the app to it if it's showing a
    // different one. Per-device base_url is exactly the address THIS device uses to reach us, so
    // it's the right thing for this device to point at.
    const target = custom || base_url;
    const data = target ? { ...stringData, server: stripTrailingSlashes(target) } : stringData;
    const build = ({ title, body }) => {
      const msg = {
        token,
        notification: { title, body },
        data,
        android: { priority: 'high', notification: { channelId: ANDROID_CHANNEL, ...(tag ? { tag } : {}) } },
        ...(tag ? { apns: { headers: { 'apns-collapse-id': tag } } } : {}),
      };
      if (snapshotId && target) {
        const url = `${stripTrailingSlashes(target)}/api/push/snapshot/${snapshotId}`;
        msg.notification.image = url;
        msg.android.notification.imageUrl = url;
      }
      return msg;
    };
    // The device's own language, then English, then the constants: the first whose WHOLE message fits (each text
    // already passed composeIn's caps; this is the byte check those caps cannot make, see MAX_MESSAGE_BYTES). English
    // is composed only when a device needs it, once per send (textFor memoises it).
    const texts = [() => textFor(language), () => textFor(DEFAULT_LANGUAGE), () => FALLBACK_TEXT];
    let msg;
    for (const [i, text] of texts.entries()) {
      msg = build(text());
      if (messageBytes(msg) <= MAX_MESSAGE_BYTES) {
        if (i > 0) shortened++;
        return msg;
      }
    }
    // Not even "Nightlight" / "Alert" fits: what is too big is this device's server address (twice over with an
    // image), data no text can shrink. The message is sent anyway, as every alert was before this check existed, with
    // the constants as the smallest text, so this case is never made worse: FCM may still accept it (the measure above
    // counts more than FCM does), and if it refuses, the device is treated as it always was. Holding the alert back
    // instead would lose it for certain.
    unfit++;
    return msg;
  });
  if (shortened) logger.warn(`[push] ${shortened} device(s) got this alert in English or as "Nightlight": its text did not fit Firebase's size limit`);
  if (unfit) logger.warn(`[push] ${unfit} device(s): this alert is over the size margin even as "Nightlight" (a very long server address?); sent anyway`);
  // Send in chunks of at most FCM_MAX_BATCH. firebase-admin's sendEach rejects a list of more than
  // 500 messages up front (it throws before sending anything), so a single call over every token
  // meant that once 501+ rows were deliverable EVERY alert failed for EVERY device, and the junk
  // rows were never pruned because pruning only runs on a successful response (issue #546).
  // Sequential on purpose: each chunk is already a parallel fan-out inside the SDK, an alert is
  // not so time-critical that a few extra round trips matter, and awaiting in turn keeps FCM
  // from seeing thousands of simultaneous requests from one alert. Each chunk has its own
  // try/catch so one failing chunk (a network blip, a rejected request) costs only its own devices.
  let sent = 0;
  let chunksReturned = 0;
  const chunkCount = Math.ceil(messages.length / FCM_MAX_BATCH);
  for (let start = 0; start < messages.length; start += FCM_MAX_BATCH) {
    const chunkNo = start / FCM_MAX_BATCH + 1;
    try {
      const res = await messaging.sendEach(messages.slice(start, start + FCM_MAX_BATCH));
      chunksReturned++;
      sent += res.successCount;
      res.responses.forEach((r, i) => {
        if (r.success) return;
        const code = r.error?.code || '';
        if (
          code.includes('registration-token-not-registered') ||
          code.includes('invalid-registration-token') ||
          code.includes('invalid-argument')
        ) {
          // `start + i` maps the chunk-local response back to its row; without the offset a
          // later chunk would prune the wrong (live) tokens from the first chunk.
          removeToken(rows[start + i].token);
        }
      });
    } catch (e) {
      const size = Math.min(FCM_MAX_BATCH, messages.length - start);
      logger.error(`[push] send failed for batch ${chunkNo}/${chunkCount} (${size} device(s)):`, e.message);
    }
  }
  // Same line as before for the normal case (M = every device we tried, not per batch). When every
  // batch threw there is nothing to report as "sent"; the per-batch errors above already say so.
  if (chunksReturned > 0) {
    const withImg = snapshotId ? (custom || rows.some((r) => r.base_url) ? ' with image' : ' (image skipped — no device base URL)') : '';
    logger.info(`[push] alert sent to ${sent}/${rows.length} device(s)${withImg}`);
  }
}

// The same alert, already worded, to every device: the form every caller used before phase 5, kept as a thin wrapper
// so a caller with fixed text (and the tests written against it) works unchanged. Its text is not translated.
export async function sendToAll(title, body, data = {}, imageBuffer = null, opts = {}) {
  return sendToEach(() => ({ title, body }), data, imageBuffer, opts);
}
