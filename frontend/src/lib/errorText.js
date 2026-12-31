// Translations phase 4 (issue #1282): a server error, in the language the app is showing.
//
// THE SERVER ANSWERS `{ error: '<English text>', code, key?, params? }` (backend/src/lib/apiError.js). api.js turns that into an Error whose
// `message` is what screens show; this module is the one place that decides whether that message is the server's English or a phrase in the
// app's language. A screen changes nothing: about 145 of them already show `err.message`.
//
// THE RULES, each held by a test (test/i18nErrors.test.jsx):
//   - English, no provider, an answer with no `code` (an older server, a route not converted yet) or a code this language has no phrase for:
//     the server's own text, untouched. A `partial` language therefore never shows English from en.json where the server's English would do,
//     and an English screen shows the server's words, not a copy of them.
//   - Otherwise the phrase `error.<key ?? code>` of the ACTIVE language, with the answer's `params`. `key` is read first: it is present only
//     when a legacy `code` is shared by several messages and so cannot name one (backend/src/lib/apiError.js says why).
//
// WHY A MODULE-LEVEL TRANSLATOR AND NOT A HOOK: api.js is not a component, and the answer is produced inside a request. The I18nProvider
// hands over the language and its words whenever they change. An error message is transient (it is shown, then the person acts), so unlike
// a screen's own phrase it is not kept as a key: a language switched while an error is on screen leaves that one message in the old language
// until the next one. Judged not worth a key in state on 145 screens.
import { createTranslator, DEFAULT_LANGUAGE, tk } from './i18n.js';

let translate = null;

// `messages` are the ACTIVE language's own words (not merged with English); null for English or "no provider".
export function setErrorLanguage(language, messages) {
  translate = language && language !== DEFAULT_LANGUAGE && messages
    // An empty fallback: a code the language has no phrase for must come back as "no translation", so the server's English is used.
    ? createTranslator(messages, { language, fallback: {} })
    : null;
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// The phrase for an error answer's body (`data`), or null when the server's own text should be shown.
export function serverErrorText(data) {
  if (!translate || !isObject(data)) return null;
  const name = typeof data.key === 'string' && data.key ? data.key : data.code;
  if (typeof name !== 'string' || !name) return null;
  const phraseKey = `error.${name}`;
  const params = isObject(data.params) ? data.params : undefined;
  const text = translate(phraseKey, params);
  if (text === phraseKey) return null;
  // A phrase that asks for a value the answer did not send (an older server, a renamed param, a NaN that JSON turned into null) would show a
  // literal "{max}". Translate once more with a stand-in for every value that WAS sent: a `{name}` still in that result is one nobody filled,
  // and the server's English (which has its own value) is shown instead. Numbers stay numbers so a plural phrase picks the same form.
  const stand = {};
  for (const [name, value] of Object.entries(params || {})) if (value != null) stand[name] = typeof value === 'number' ? value : '·';
  return /\{\w+\}/.test(translate(phraseKey, stand)) ? null : text;
}

// The read-only demo's calm copy in the app's language (#1282 phase 4e), or null for English, no provider, or a language
// with no phrase for it: api.js then shows its own English copy, as before. NOT an `error.` key: it is the browser's own
// sentence for the server's DEMO_READ_ONLY refusal (which api.js still recognises by its English `error`, so an older
// server keeps getting it), and it replaces that refusal's text everywhere a form shows err.message.
const DEMO_READ_ONLY_KEY = tk('demo.readOnlyCalm');
export function demoReadOnlyText() {
  if (!translate) return null;
  const text = translate(DEMO_READ_ONLY_KEY);
  return text === DEMO_READ_ONLY_KEY ? null : text;
}
