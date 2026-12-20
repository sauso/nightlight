import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import db from '../db.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { validateHost } from '../lib/mqttClient.js';
import { validEsphomeKey } from '../lib/esphomeTransport.js';
import { refreshEsphome, esphomeStatus, getEsphomeEntities, testEsphomeDevice, deleteEsphomeDevice } from '../lib/esphomeManager.js';
import { createScanManager } from '../lib/cameraDiscovery.js';
import { discoverEsphomeDevices } from '../lib/esphomeDiscovery.js';
import { sendError, apiErrorBody, CatalogueError } from '../lib/apiError.js';

const router = Router();
router.use(requireAuth, requireAdmin);
// #1071: one scan is shared server-wide; the per-admin limit bounds repeated multicast searches.
const discoveryLimiter = rateLimit({ windowMs: 60_000, limit: 5, standardHeaders: true,
  legacyHeaders: false, keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${req.user.id}`,
  message: apiErrorBody('esphome.search_limited') });
export function existingEsphomeHostsForDiscovery() {
  return new Set(db.prepare('SELECT host, port FROM esphome_devices').all()
    .map(({ host, port }) => `${host}:${port}`));
}
let discoveryScans = createScanManager({ discover: discoverEsphomeDevices, existingHosts: existingEsphomeHostsForDiscovery });
export function setEsphomeDiscoveryScansForTest(scans) { discoveryScans = scans; }
router.post('/discover', discoveryLimiter, (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json(discoveryScans.start());
});
router.get('/discover/:scanId', (req, res) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.scanId))
    return sendError(res, 404, 'esphome.search_not_found');
  const scan = discoveryScans.get(req.params.scanId);
  if (!scan) return sendError(res, 404, 'esphome.search_not_found');
  res.set('Cache-Control', 'private, no-store');
  res.json({ done: scan.done, candidates: scan.candidates, sourceErrors: scan.sourceErrors, endsAt: scan.endsAt });
});
const bad = (res, key) => sendError(res, 400, key);
// Only these refusals of config() may reach the person; anything else it throws (a database error) is "Could not save the device." (translations phase 4d).
const configKeys = new Set([
  'esphome.config_required', 'esphome.name_length', 'esphome.local_name', 'esphome.host_invalid', 'esphome.port_invalid',
  'esphome.child_missing', 'esphome.key_text', 'esphome.key_invalid',
]);
const safeConfigError = (error) => (error instanceof CatalogueError && configKeys.has(error.catalogueKey) ? error.catalogueKey : 'esphome.save_failed');
const publicDevice = (row, status) => ({ id: row.id, name: row.name, host: row.host, port: row.port,
  child_id: row.child_id, enabled: !!row.enabled, created_at: row.created_at,
  key_set: !!row.encryption_key, status });
const idOf = (raw) => { const n = Number(raw); return Number.isSafeInteger(n) && n > 0 ? n : null; };

function config(body, previous = null) {
  if (!body || typeof body !== 'object') throw new CatalogueError('esphome.config_required');
  const name = body.name === undefined ? previous?.name : body.name;
  if (typeof name !== 'string' || !name.trim() || name.length > 100) throw new CatalogueError('esphome.name_length');
  const enteredHost = body.host === undefined && previous?.host?.includes(':')
    ? `[${previous.host}]` : (body.host === undefined ? previous?.host : body.host);
  if (typeof enteredHost === 'string' && /\.local\.?$/i.test(enteredHost.trim()))
    throw new CatalogueError('esphome.local_name');
  let host;
  try { host = validateHost(enteredHost); } catch { throw new CatalogueError('esphome.host_invalid'); }
  const rawPort = body.port === undefined ? (previous?.port || 6053) : body.port;
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new CatalogueError('esphome.port_invalid');
  const childId = body.child_id === undefined ? (previous?.child_id || null) : (body.child_id || null);
  if (childId !== null && (typeof childId !== 'string' || !db.prepare('SELECT id FROM children WHERE id = ?').get(childId)))
    throw new CatalogueError('esphome.child_missing');
  const enabled = body.enabled === undefined ? (previous?.enabled ?? 1) : (body.enabled ? 1 : 0);
  const rawKey = body.key;
  if (rawKey && typeof rawKey !== 'string') throw new CatalogueError('esphome.key_text');
  let key = previous?.encryption_key || null;
  if (body.clear_key === true) key = null;
  else if (typeof rawKey === 'string' && rawKey.trim()) {
    try { key = validEsphomeKey(rawKey.trim()); } catch { throw new CatalogueError('esphome.key_invalid'); }
  }
  // net.connect expects a bare IPv6 address; only the stored and dialled form is unbracketed.
  return { name: name.trim(), host: host.startsWith('[') ? host.slice(1, -1) : host,
    port, childId, enabled, key };
}

router.get('/devices', (req, res) => {
  const statuses = new Map(esphomeStatus().map((s) => [s.id, s]));
  res.json(db.prepare('SELECT * FROM esphome_devices ORDER BY id').all().map((row) => publicDevice(row, statuses.get(row.id))));
});

router.post('/devices', (req, res) => {
  try {
    if (db.prepare('SELECT COUNT(*) AS n FROM esphome_devices').get().n >= 8) return bad(res, 'esphome.device_limit');
    const c = config(req.body);
    const id = db.prepare('INSERT INTO esphome_devices (name, host, port, encryption_key, child_id, enabled) VALUES (?, ?, ?, ?, ?, ?)')
      .run(c.name, c.host, c.port, c.key, c.childId, c.enabled).lastInsertRowid;
    refreshEsphome();
    res.status(201).json(publicDevice(db.prepare('SELECT * FROM esphome_devices WHERE id = ?').get(id), esphomeStatus().find((s) => s.id === id)));
  } catch (error) { bad(res, safeConfigError(error)); }
});

router.put('/devices/:id', (req, res) => {
  const id = idOf(req.params.id);
  const previous = id && db.prepare('SELECT * FROM esphome_devices WHERE id = ?').get(id);
  if (!previous) return sendError(res, 404, 'esphome.device_not_found');
  try {
    const c = config(req.body, previous);
    db.transaction(() => {
      db.prepare('UPDATE esphome_devices SET name = ?, host = ?, port = ?, encryption_key = ?, child_id = ?, enabled = ? WHERE id = ?')
        .run(c.name, c.host, c.port, c.key, c.childId, c.enabled, id);
      if (c.childId !== previous.child_id) {
        // #506: keep old rows attributed to the child who had the device when recorded.
        const old = db.prepare('SELECT * FROM esphome_entities WHERE device_id = ? AND active = 1').all(id);
        db.prepare('UPDATE esphome_entities SET active = 0 WHERE device_id = ? AND active = 1').run(id);
        const add = db.prepare(`INSERT INTO esphome_entities
          (device_id, object_id, child_id, kind, name, device_class, unit, state_class, entity_category)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const e of old) add.run(id, e.object_id, c.childId, e.kind, e.name, e.device_class,
          e.unit, e.state_class, e.entity_category);
      }
    })();
    refreshEsphome();
    res.json(publicDevice(db.prepare('SELECT * FROM esphome_devices WHERE id = ?').get(id), esphomeStatus().find((s) => s.id === id)));
  } catch (error) { bad(res, safeConfigError(error)); }
});

router.delete('/devices/:id', asyncHandler(async (req, res) => {
  const id = idOf(req.params.id);
  if (!id || !db.prepare('SELECT id FROM esphome_devices WHERE id = ?').get(id))
    return sendError(res, 404, 'esphome.device_not_found');
  await deleteEsphomeDevice(id);
  res.json({ ok: true });
}));

router.get('/devices/:id/entities', (req, res) => {
  const id = idOf(req.params.id);
  if (!id || !db.prepare('SELECT id FROM esphome_devices WHERE id = ?').get(id))
    return sendError(res, 404, 'esphome.device_not_found');
  res.json(getEsphomeEntities(id));
});

router.post('/test', asyncHandler(async (req, res) => {
  let target;
  if (req.body?.device_id !== undefined) {
    const id = idOf(req.body.device_id);
    const row = id && db.prepare('SELECT host, port, encryption_key FROM esphome_devices WHERE id = ?').get(id);
    if (!row) return sendError(res, 404, 'esphome.device_not_found');
    target = { host: row.host, port: row.port, key: row.encryption_key };
  } else {
    try {
      const c = config({ ...req.body, name: 'Device' });
      target = { host: c.host, port: c.port, key: c.key };
    } catch (error) { return bad(res, safeConfigError(error)); }
  }
  const result = await testEsphomeDevice(target);
  if (result.busy) return sendError(res, 409, 'esphome.test_running');
  // A failed test is a 400 whose body carries the catalogue entry of its sentence, with `ok` and `error_code` kept beside it (as before).
  if (!result.ok) return sendError(res, 400, esphomeErrorKey(result.error_code), { extra: { ok: false, error_code: result.error_code } });
  res.json(result);
}));

router.get('/settings', (req, res) => {
  res.json({ retention_days: db.prepare("SELECT esphome_retention_days FROM settings WHERE id = 'app'").get()?.esphome_retention_days ?? 30 });
});
router.put('/settings', (req, res) => {
  const days = req.body?.retention_days;
  if (!Number.isInteger(days) || days < 1 || days > 365) return bad(res, 'esphome.retention_range');
  db.prepare("UPDATE settings SET esphome_retention_days = ? WHERE id = 'app'").run(days);
  res.json({ retention_days: days });
});

// #506 review (L3): only TEXT cells (entity names, child ids) can carry a spreadsheet formula, so only they are
// neutralised. The first version prefixed every cell, which turned a negative reading such as -3.5 into the text '-3.5.
const csvCell = (value) => {
  if (value == null) return '';
  let s = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replaceAll('"', '""')}"`;
};
// #506 review (L7): an ISO date or date-time. A time with no Z or offset is read as UTC, as the file's own times are:
// Date.parse reads "2026-10-01T00:00" in the SERVER's zone, so the same link exported a different window on each
// install. A date alone is already UTC in JavaScript. Other formats are refused rather than guessed.
const ISO_TIME = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/;
function parseUtc(raw) {
  const match = typeof raw === 'string' ? ISO_TIME.exec(raw) : null;
  if (!match) return NaN;
  return Date.parse(raw.includes('T') && !match[1] ? `${raw}Z` : raw);
}
// Rows per query. A judgment, not a measurement: big enough that a 31-day export of a busy device is a few hundred
// short queries, small enough that one page (about 150 KB of CSV) is never a long write or a large allocation.
const EXPORT_PAGE_ROWS = 2000;
router.get('/export', asyncHandler(async (req, res) => {
  const id = idOf(req.query.device);
  if (!id || !db.prepare('SELECT id FROM esphome_devices WHERE id = ?').get(id))
    return sendError(res, 404, 'esphome.device_not_found');
  const from = parseUtc(req.query.from);
  const to = parseUtc(req.query.to);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to || to - from > 31 * 86400000)
    return bad(res, 'esphome.export_range');
  res.type('text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="esphome-${id}.csv"`);
  res.write('minute_utc,device,entity,child,last,mean,min,max,n,nzero,nmiss\r\n');
  // #506 review (H1): keyset pages, never one open statement. The first version streamed a single `.iterate()` and
  // awaited 'drain' inside it; better-sqlite3 keeps the ONE connection busy while an iterator is open and refuses every
  // write meanwhile ("This database connection is busy executing a query"). A download that stalled (a slow or paused
  // client) therefore failed every write in the app: requireAuth's session touch, activity samples, camera events and
  // the ESPHome minute flush. Each page is a finished `.all()`, and the wait for 'drain' happens only between pages.
  // (bucket, entity_id) is the order and the cursor: unique per row, and the `bucket` index keeps its entries in that
  // order (an index on a WITHOUT ROWID table carries the primary key). SQLite does NOT seek on the row-value comparison,
  // though: the plan is `SEARCH r USING INDEX idx_esphome_readings_bucket (bucket>? AND bucket<?)`, so the walk starts at
  // the `r.bucket >= ?` bound and every index entry from there up to the cursor is read and thrown away, other devices'
  // rows included. That bound is therefore the cursor's bucket, not the start of the range (#506 review, round 2): the
  // first paged version bound `first` on every page, so page k re-read everything before it and an export cost O(n^2).
  // Measured through this route with 2 devices x 10 entities x 31 days: 52 s in total and a worst event-loop stall of
  // 3.07 s, against 2.3 s and 56 ms (about 3 ms per page, flat) with the cursor's bucket. The row value stays as the
  // tie-break inside that one bucket.
  const page = db.prepare(`SELECT r.bucket, r.entity_id, e.name, e.object_id, e.child_id, r.last, r.mean, r.min, r.max, r.n, r.nzero, r.nmiss
    FROM esphome_readings r JOIN esphome_entities e ON e.id = r.entity_id
    WHERE e.device_id = ? AND r.bucket >= ? AND r.bucket < ? AND (r.bucket, r.entity_id) > (?, ?)
    ORDER BY r.bucket, r.entity_id LIMIT ${EXPORT_PAGE_ROWS}`);
  const first = Math.floor(from / 60000);
  const end = Math.ceil(to / 60000);
  // Any row in range has bucket >= first, so the starting cursor (first - 1, 0) excludes nothing.
  let after = [first - 1, 0];
  while (!res.destroyed) {
    // Never below `first`: the starting cursor sits one minute before the range.
    const rows = page.all(id, Math.max(first, after[0]), end, after[0], after[1]);
    if (!rows.length) break;
    let text = '';
    for (const row of rows) {
      const fields = [new Date(row.bucket * 60000).toISOString(), `#${id}`, row.name || row.object_id,
        row.child_id, row.last, row.mean, row.min, row.max, row.n, row.nzero, row.nmiss];
      text += fields.map(csvCell).join(',') + '\r\n';
    }
    after = [rows.at(-1).bucket, rows.at(-1).entity_id];
    if (!res.write(text) && !res.destroyed) {
      await new Promise((resolve) => {
        const done = () => { res.off('drain', done); res.off('close', done); resolve(); };
        res.once('drain', done); res.once('close', done);
      });
    }
    if (rows.length < EXPORT_PAGE_ROWS) break;
  }
  res.end();
}));

export default router;
