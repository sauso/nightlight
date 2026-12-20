// Translations phase 4 (issue #1282): how a route answers with an error the browser can translate. The table of messages is
// lib/errorCatalogue.js; this builds the answer.
//
//   sendError(res, 400, 'camera.name_required');
//   sendError(res, 400, 'camera.topic_too_long', { params: { max: 120 } });
//   sendError(res, 409, 'NOT_READY', { extra: { missing: ['CHILD'] } });
//   sendError(res, 400, 'setup.camera_id_required', { code: 'INVALID_CAMERA' });   // a legacy code several messages share
//
// The answer is `{ error, code }` (+ `params` when there are any, + `key` when a legacy `code` is sent, + `extra`): `error` is the English text,
// as it always was, so a client that has never heard of `code` shows exactly what it showed before. `code` and `key` are what a translation is
// looked up by: the browser reads `key` when it is there, else `code`.
//
// WHY `key` EXISTS: some codes were already sent before the catalogue did, with MORE THAN ONE message under one code (setup's INVALID_CAMERA).
// Their meaning must not change, and a catalogue entry has one text, so the second message gets its own entry and the legacy code rides along.
import { errorText } from './errorCatalogue.js';

export function apiErrorBody(key, { params, code, extra } = {}) {
  const body = { error: errorText(key, params), code: code ?? key };
  if (code && code !== key) body.key = key;
  if (params && Object.keys(params).length) body.params = params;
  return extra ? { ...body, ...extra } : body;
}

export function sendError(res, status, key, options) {
  return res.status(status).json(apiErrorBody(key, options));
}
