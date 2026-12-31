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

const RESERVED = new Set(['error', 'code', 'key', 'params']);

// `table` is for tests only (a stand-in catalogue with placeholders; the real one has none in the first areas).
export function apiErrorBody(key, { params, code, extra, table } = {}) {
  const body = { error: errorText(key, params, table), code: code ?? key };
  if (code && code !== key) body.key = key;
  // Only the params the text actually used would matter, but a value that is undefined would serialise as `{}` ("params only when there are
  // some"), so a param with no value is dropped.
  const sent = Object.fromEntries(Object.entries(params ?? {}).filter(([, v]) => v !== undefined));
  if (Object.keys(sent).length) body.params = sent;
  // `extra` adds fields (setup's `missing`); it can never set the catalogue's own, even one this answer does not carry (`key`, `params`):
  // those four names are what the browser reads a translation by.
  if (extra) for (const [name, value] of Object.entries(extra)) if (!RESERVED.has(name)) body[name] = value;
  return body;
}

export function sendError(res, status, key, options) {
  return res.status(status).json(apiErrorBody(key, options));
}

// The text of a thrown value for a `{detail}` param: an Error's message, else the value as a string. errorText refuses an undefined param, and a
// `throw 'text'` or a library error with no message would otherwise turn a clean refusal into a 500.
export const detailOf = (e) => String(e?.message ?? e ?? '');

// An Error that names its catalogue entry (a library that throws a refusal a route will send: lib/photo.js). Its message is the English, so a caller
// that only reads the message (auth.js, until its slice) is unchanged; a route that knows the class answers with the code (sendCaught).
export class CatalogueError extends Error {
  constructor(key, params) {
    super(errorText(key, params));
    this.catalogueKey = key;
    this.catalogueParams = params;
  }
}

// The answer for something a route caught: its catalogue entry when it has one, else its message as it came (no code), as before. `options.extra`
// rides along either way (a `field` or `reason` the screen reads), and can never set the catalogue's own names.
export function sendCaught(res, status, e, options = {}) {
  if (e instanceof CatalogueError) return sendError(res, status, e.catalogueKey, { params: e.catalogueParams, extra: options.extra });
  const body = { error: e?.message };
  if (options.extra) for (const [name, value] of Object.entries(options.extra)) if (!RESERVED.has(name)) body[name] = value;
  return res.status(status).json(body);
}

// A device's or library's OWN words ("Login failed (401)", an ONVIF fault), with a fallback of ours for when it said nothing. The words are
// shown as they arrived, in English, with NO code (a translated phrase would hide the one thing the person needs: what the camera said); only
// the fallback has a phrase to translate.
export function sendDetailError(res, status, detail, fallbackKey, options) {
  if (typeof detail === 'string' && detail) return res.status(status).json({ error: detail });
  return sendError(res, status, fallbackKey, options);
}
