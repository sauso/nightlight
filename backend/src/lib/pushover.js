import db from '../db.js';
import { logger } from './logger.js';
import { errorText } from './errorCatalogue.js';
import { detailOf } from './apiError.js';
import { postWithTimeout, parseJson } from './httpNotify.js';

// Pushover notifications (https://pushover.net) — a self-hosted-friendly alternative to Firebase/FCM.
// The recipient installs the Pushover app (iOS/Android/desktop, one-time ~$5/platform) and the server
// just POSTs to Pushover's API with an application token (this install's Pushover "app") + a user or
// group key (the recipient, or a delivery group for multiple caregivers). No Firebase project, no
// APNs cert — and it works on iOS, which the FCM path can't do yet. See docs/notifications.md.

const API = 'https://api.pushover.net/1';
// Pushover caps messages at 1024 chars / titles at 250 — keep well under.
const MAX_MESSAGE = 1024;

export function getPushoverConfig() {
  const s = db
    .prepare('SELECT pushover_enabled, pushover_app_token, pushover_user_key, pushover_device FROM settings WHERE id = ?')
    .get('app') || {};
  return {
    enabled: !!s.pushover_enabled,
    appToken: (s.pushover_app_token || '').trim(),
    userKey: (s.pushover_user_key || '').trim(),
    // Blank = all of the user's devices (Pushover's default). May be a comma-separated list.
    device: (s.pushover_device || '').trim(),
  };
}

// Both tokens present — the server could send if it wanted to (independent of the on/off switch).
export function pushoverConfigured() {
  const c = getPushoverConfig();
  return !!c.appToken && !!c.userKey;
}

// The single source of truth for "will a Pushover message actually be sent": admin turned it on AND
// both tokens are present. Gates the detector's send.
export function pushoverEnabled() {
  const c = getPushoverConfig();
  return c.enabled && !!c.appToken && !!c.userKey;
}

// Confirm the app token + user/group key are real before saving an "enabled" state, so we never
// accept a config that can't deliver. Uses Pushover's users/validate endpoint. Returns
// { ok: true } or { ok: false, error }. When a single target device is given (no comma), it's
// validated too so a typo'd device name is caught here rather than silently dropping every alert; a
// comma-separated list is left unvalidated (users/validate only checks one device at a time).
// A refusal of ours names its catalogue entry (+ params) beside the English `error` (translations phase 4d); the service's own words carry none.
const refuse = (key, params) => ({ ok: false, error: errorText(key, params), key, params });

export async function validatePushover(appToken, userKey, device = '') {
  if (!appToken || !userKey) return refuse('pushover.both_required');
  try {
    const params = { token: appToken, user: userKey };
    const dev = String(device || '').trim();
    if (dev && !dev.includes(',')) params.device = dev;
    const body = new URLSearchParams(params);
    const res = await postWithTimeout(`${API}/users/validate.json`, { method: 'POST', body }, { label: 'pushover' });
    const data = parseJson(res.text);
    if (data.status === 1) return { ok: true };
    // Pushover's own words (`errors`) are shown as they arrived; only our fallback has a catalogue entry.
    if (Array.isArray(data.errors) && data.errors.length) return { ok: false, error: data.errors.join('; ') };
    return refuse('pushover.token_rejected');
  } catch (e) {
    return refuse('pushover.unreachable', { detail: detailOf(e) });
  }
}

// Fire-and-forget send. Never throws into the caller (a notification failure must not disrupt
// detection). `image` is an optional JPEG Buffer attached to the message (Pushover renders it inline).
// `url`/`urlTitle` add a supplementary link (we use a nightlight:// deep link to open the app).
export async function sendPushover({ title, message, url, urlTitle, priority, image } = {}) {
  const c = getPushoverConfig();
  if (!c.appToken || !c.userKey) return;
  try {
    const form = new FormData();
    form.set('token', c.appToken);
    form.set('user', c.userKey);
    // Deliver only to the chosen device(s); omitted entirely when blank so Pushover fans out to all.
    if (c.device) form.set('device', c.device);
    form.set('message', String(message || '').slice(0, MAX_MESSAGE));
    if (title) form.set('title', String(title).slice(0, 250));
    if (url) form.set('url', url);
    if (urlTitle) form.set('url_title', urlTitle);
    if (priority != null) form.set('priority', String(priority));
    if (image && image.length) {
      form.set('attachment', new Blob([image], { type: 'image/jpeg' }), 'snapshot.jpg');
    }
    const res = await postWithTimeout(`${API}/messages.json`, { method: 'POST', body: form }, { label: 'pushover' });
    if (!res.ok) {
      const data = parseJson(res.text);
      const msg = Array.isArray(data.errors) && data.errors.length ? data.errors.join('; ') : `HTTP ${res.status}`;
      logger.error(`[pushover] send failed (${res.status}): ${msg}`);
      return { ok: false, error: msg };
    }
    logger.info(`[pushover] sent "${title || 'notification'}"${image && image.length ? ` with snapshot (${image.length} bytes)` : ' (no image)'}`);
    return { ok: true };
  } catch (e) {
    logger.error('[pushover] send failed (network):', e.message);
    return { ok: false, error: e.message };
  }
}
