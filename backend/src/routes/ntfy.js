import { Router } from 'express';
import db from '../db.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { logger } from '../lib/logger.js';
import { getNtfyConfig, ntfyConfigured, sendNtfy } from '../lib/ntfy.js';
import { maskSecret } from '../lib/secretMask.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { stripTrailingSlashes } from '../lib/stripTrailingSlashes.js';
import { sendError, sendDetailError } from '../lib/apiError.js';
import { householdTranslator } from '../lib/alertText.js';

const router = Router();

// The access token and basic-auth password are secrets — return a masked preview + "set" flag only,
// never the raw values; blank-on-save means "keep the current one". Server URL / topic / username are
// not secret and come back in full.
function publicConfig() {
  const c = getNtfyConfig();
  return {
    enabled: c.enabled, configured: ntfyConfigured(),
    server_url: c.serverUrl, topic: c.topic, username: c.username,
    token_masked: maskSecret(c.token), token_set: !!c.token,
    password_set: !!c.password,
  };
}

// Current ntfy config for the Settings form (admin only) — masked secrets, see publicConfig.
router.get('/config', requireAuth, requireAdmin, (req, res) => {
  res.json(publicConfig());
});

router.put('/config', requireAuth, requireAdmin, (req, res) => {
  const enabled = !!(req.body && req.body.enabled);
  const serverUrl = stripTrailingSlashes((req.body?.server_url || 'https://ntfy.sh').trim());
  const topic = (req.body?.topic || '').trim();
  const username = (req.body?.username || '').trim();
  const existing = getNtfyConfig();
  const token = (req.body?.token || '').trim() || existing.token; // blank = keep
  const password = req.body?.password ? String(req.body.password) : existing.password; // blank = keep

  if (enabled && (!serverUrl || !topic)) {
    return sendError(res, 400, 'ntfy.url_and_topic_required');
  }

  db.prepare(
    'UPDATE settings SET ntfy_enabled = ?, ntfy_server_url = ?, ntfy_topic = ?, ntfy_token = ?, ntfy_username = ?, ntfy_password = ? WHERE id = ?'
  ).run(enabled ? 1 : 0, serverUrl || 'https://ntfy.sh', topic || null, token || null, username || null, password || null, 'app');
  logger.info(`[ntfy] config saved — notifications ${enabled ? 'ENABLED' : 'disabled'}`);

  res.json(publicConfig());
});

// The test message is worded in the HOUSEHOLD language (#1282 phase 5), like every real alert ntfy carries, not in the
// language of the admin who pressed the button (docs/notifications.md says so).
router.post('/test', requireAuth, requireAdmin, asyncHandler(async (req, res) => {
  if (!ntfyConfigured()) return sendError(res, 400, 'ntfy.not_configured');
  const result = await sendNtfy({ title: 'Nightlight', message: householdTranslator()('alert.test.ntfy'), priority: 3 });
  if (result && result.ok === false) return sendDetailError(res, 400, result.error, 'ntfy.rejected');
  res.json({ ok: true });
}));

export default router;
