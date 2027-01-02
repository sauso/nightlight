import { Router } from 'express';
import db from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { sendError } from '../lib/apiError.js';
import {
  addNap, changeNap, getNap, napHoldCanReturn, recentNaps, removeNap, runningNap, soundAlertState, wallClockToMs,
} from '../lib/naps.js';

// Logging naps by hand (#1412), mounted at /api/children/:id/naps (so mergeParams, for :id). Any signed-in person may
// log, change and delete one, as for the morning review: it is acting in the moment. A TV session is refused by the
// allowlist in middleware/auth.js.
//
// Times come in as wall-clock 'YYYY-MM-DDTHH:MM' in the configured timezone and go out as UTC, like every stored time.
// "Now" is always the server's clock, never the phone's.
const router = Router({ mergeParams: true });
router.use(requireAuth);

const childExists = (id) => db.prepare('SELECT 1 FROM children WHERE id = ?').get(id) !== undefined;

// The times in a body: undefined = not sent, null = sent but not a real date and time.
const sentTime = (body, field) => (body[field] === undefined ? undefined : wallClockToMs(body[field]));

const answer = (res, status, { nap, refused }) =>
  (refused ? sendError(res, refused.status, refused.key, { params: refused.params }) : res.status(status).json(nap));

router.get('/', (req, res) => {
  const { id } = req.params;
  if (!childExists(id)) return sendError(res, 404, 'child.not_found');
  res.json({
    running: runningNap(id), naps: recentNaps(id), soundAlerts: soundAlertState(id), soundCanBeHeld: napHoldCanReturn(id),
  });
});

// No times: start now. `start`: it started earlier. Both: a nap that is over.
router.post('/', (req, res) => {
  if (!childExists(req.params.id)) return sendError(res, 404, 'child.not_found');
  const start = sentTime(req.body, 'start');
  const end = sentTime(req.body, 'end');
  if (start === null || end === null) return sendError(res, 400, 'nap.time_invalid');
  if (end !== undefined && start === undefined) return sendError(res, 400, 'nap.start_required');
  answer(res, 201, addNap(req.params.id, start ?? Date.now(), end ?? null));
});

router.post('/:napId/end', (req, res) => {
  const nap = getNap(req.params.id, req.params.napId);
  if (!nap) return sendError(res, 404, 'nap.not_found');
  const end = sentTime(req.body, 'end');
  if (end === null) return sendError(res, 400, 'nap.time_invalid');
  // A second person pressing End must not move the time the first one recorded.
  if (nap.ended_at !== null) return sendError(res, 409, 'nap.already_ended');
  answer(res, 200, changeNap(req.params.id, nap, { endMs: end ?? Date.now() }));
});

// Only the times sent are changed, so an open form cannot rewrite one the person never touched.
router.patch('/:napId', (req, res) => {
  const nap = getNap(req.params.id, req.params.napId);
  if (!nap) return sendError(res, 404, 'nap.not_found');
  const start = sentTime(req.body, 'start');
  const end = sentTime(req.body, 'end');
  if (start === null || end === null) return sendError(res, 400, 'nap.time_invalid');
  if (start === undefined && end === undefined) return sendError(res, 400, 'nap.no_times');
  answer(res, 200, changeNap(req.params.id, nap, { startMs: start, endMs: end }));
});

router.delete('/:napId', (req, res) => {
  if (!removeNap(req.params.id, req.params.napId)) return sendError(res, 404, 'nap.not_found');
  res.status(204).end();
});

export default router;
