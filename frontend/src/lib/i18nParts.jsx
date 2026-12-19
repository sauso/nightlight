import { splitAround, stripMarker, MARKER } from './i18n.js';

// Two small helpers for the screens moved onto t() in phase 2a (#1282). Both exist so a screen never builds a sentence out of
// pieces, which is the defect this whole phase is about.

// A value to put INSIDE a translated sentence and have drawn in bold: wrap it in the marker, hand that to t() as the
// placeholder, and cut the result with boldParts. stripMarker: a value that held the marker itself would shift every cut
// (see splitAround in i18n.js; AcceptInvite.jsx is the first user).
export const bold = (value) => `${MARKER}${stripMarker(value)}${MARKER}`;

// The translated sentence as React children, the parts that sat between two markers wrapped in <strong>. A phrase with no
// marker (a translation that dropped the placeholder) comes out as plain text, never blank. Keys are the part's position:
// the list is rebuilt from one phrase and never reordered.
export function boldParts(phrase) {
  return splitAround(phrase).map((part, index) => (part.marked ? <strong key={index}>{part.text}</strong> : part.text));
}

// The same cut as boldParts, with the marked parts drawn by `render(text, index)` instead of <strong> (a file name in <code>, a word in
// <em>; phase 2e). `render` must return an element carrying the `key` it is given. A phrase with no marker comes out as plain text.
export function markedParts(phrase, render) {
  return splitAround(phrase).map((part, index) => (part.marked ? render(part.text, index) : part.text));
}

// A message a screen KEPT in state. Either { key, params } (our own words: the key is stored, never the sentence, so a language
// that finishes loading after the message was set still reaches it) or { text } (text that came from the server or from an
// error object: shown as it arrived, English until phase 4). '' or null is "no message". Store the key with tk() so the key
// guard can see it:  setError({ key: tk('setup.error.checkExpired') })
export function messageText(t, message) {
  if (!message) return '';
  if (message.key) return t(message.key, message.params);
  return message.text ?? '';
}

// { text } for something that came from the server or an error object. An empty or missing message is "no message", exactly
// as `setError(err.message)` was when err.message was undefined (an empty banner would be a new, visible change).
export const fromServer = (text) => (text ? { text } : '');
