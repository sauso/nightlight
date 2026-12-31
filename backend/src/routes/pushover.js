import { Router } from 'express';
import db from '../db.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { logger } from '../lib/logger.js';
import { getPushoverConfig, pushoverConfigured, validatePushover, sendPushover } from '../lib/pushover.js';
import { maskSecret } from '../lib/secretMask.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { sendError, sendDetailError } from '../lib/apiError.js';
import { householdTranslator } from '../lib/alertText.js';

const router = Router();

// What the Settings form gets back: never the raw tokens, only a masked preview (enough to recognise
// which token is saved) plus a "set" flag. Blank-on-save then means "keep the current one".
function publicConfig() {
  const c = getPushoverConfig();
  return {
    enabled: c.enabled,
    configured: pushoverConfigured(),
    app_token_masked: maskSecret(c.appToken),
    app_token_set: !!c.appToken,
    user_key_masked: maskSecret(c.userKey),
    user_key_set: !!c.userKey,
    // Device name isn't a secret — round-trip it in the clear so the field shows the current value.
    device: c.device,
  };
}

// Current Pushover config for the Settings form (admin only) — masked, see publicConfig.
router.get('/config', requireAuth, requireAdmin, (req, res) => {
  res.json(publicConfig());
});

// Save Pushover config. A blank token/key keeps the currently-saved one (the secret is never sent to
// the client to echo back). Turning it ON validates the effective app token + user/group key with
// Pushover first and rejects (400, so the message survives any reverse proxy) if they don't check out.
router.put('/config', requireAuth, requireAdmin, asyncHandler(async (req, res) => {
  const enabled = !!(req.body && req.body.enabled);
  // The three text fields are trimmed below, which throws on a non-string (`app_token: 5`). That used to
  // leave the request with no response at all (issue #544); it is the caller's mistake, so say so as a 400.
  // The rule mirrors exactly what the lines below already survive, so no request that was answered before
  // is answered differently now: app_token/user_key use `|| ''`, so ANY falsy value (null, false, 0, '')
  // already meant "keep the saved one" and stays accepted; device uses `?? ''`, so only null/undefined
  // are safe there.
  const notText = (v, falsyIsBlank) => typeof v !== 'string' && (falsyIsBlank ? !!v : v !== undefined && v !== null);
  for (const [field, falsyIsBlank] of [['app_token', true], ['user_key', true], ['device', false]]) {
    if (notText(req.body?.[field], falsyIsBlank)) {
      return sendError(res, 400, 'pushover.field_text', { params: { field } });
    }
  }
  const existing = getPushoverConfig();
  const appToken = (req.body?.app_token || '').trim() || existing.appToken;
  const userKey = (req.body?.user_key || '').trim() || existing.userKey;
  // Device isn't a secret and round-trips in the clear, so — unlike the tokens — a blank value means
  // "clear it → send to all devices", not "keep the saved one". Save exactly what was submitted.
  const device = (req.body?.device ?? '').trim();

  if (enabled) {
    const check = await validatePushover(appToken, userKey, device);
    if (!check.ok) {
      logger.info(`[pushover] enable rejected: ${check.error}`);
      return check.key ? sendError(res, 400, check.key, { params: check.params }) : sendDetailError(res, 400, check.error, 'pushover.token_rejected');
    }
  }

  db.prepare(
    'UPDATE settings SET pushover_enabled = ?, pushover_app_token = ?, pushover_user_key = ?, pushover_device = ? WHERE id = ?'
  ).run(enabled ? 1 : 0, appToken || null, userKey || null, device || null, 'app');
  logger.info(`[pushover] config saved — notifications ${enabled ? 'ENABLED' : 'disabled'}`);

  res.json(publicConfig());
}));

// Send a test notification with the CURRENTLY SAVED config, so the admin can confirm delivery end to
// end (including on their phone). 400s with Pushover's reason if it doesn't go through.
// Worded in the HOUSEHOLD language (#1282 phase 5), like every real alert Pushover carries, not in the language of the
// admin who pressed the button: the test shows what the shared destination will read (docs/notifications.md says so).
router.post('/test', requireAuth, requireAdmin, asyncHandler(async (req, res) => {
  if (!pushoverConfigured()) return sendError(res, 400, 'pushover.not_configured');
  const result = await sendPushover({
    title: 'Nightlight',
    message: householdTranslator()('alert.test.pushover'),
    priority: 0,
  });
  if (result && result.ok === false) return sendDetailError(res, 400, result.error, 'pushover.rejected');
  res.json({ ok: true });
}));

export default router;
