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
