// The "every phrase" walker for the translation tests (issue #1282; moved here from i18nSignedOut.test.jsx in phase 2a so every
// later phase reuses it instead of copying it).
//
// WHAT IT PROVES: a language whose every phrase is the English one behind a marker. Anything that reaches the screen WITHOUT the
// marker did not come from the words: a string typed into JSX, a concatenated piece, a hard-coded label. The marker is also what
// makes a half-translated sentence ("Welcome, Robin." + a plain tail) show up.
//
//   const AREAS = /^(login|unreachable)\./;                     // the keys of the screens under test
//   const markedWords = markedWordsFor(AREAS);                   // pass as the stub language's words
//   ... render under the real I18nProvider with files: { '../locales/fr.json': async () => ({ default: markedWords }) } ...
//   expect(unmarked()).toEqual([]);                              // every text node and aria-label carries the marker
//
// `DATA` is what is allowed to be unmarked: the app's own name (data from settings, and the wordmark: a brand), a person's name or
// username (data), and text that came from the server (not translated until phase 4: its own tests say so). A test passes its own
// extra values as the second argument of `unmarked`.
import { ENGLISH } from '../../src/lib/i18n.js';

export const MARKED = '§ ';

// A plural phrase gets the marker on every category a language might pick (`many` is what French uses for a million; the stub
// has no rule of its own, so one and other are what the screens reach).
export function markedWordsFor(areas, english = ENGLISH) {
  return Object.fromEntries(Object.entries(english).filter(([key]) => areas.test(key)).map(([key, value]) => [
    key,
    typeof value === 'string'
      ? MARKED + value
      : { one: MARKED + value.one, many: MARKED + value.other, other: MARKED + value.other },
  ]));
}

export const DATA = new Set(['Nightlight', 'robin', 'boom', 'Nacho', 'Y']);

// The other attributes a person reads or hears: alt, placeholder and title. Added in phase 2a (the first screens with images and
// placeholders of their own); `unmarked` above is unchanged, so the phase 1b tests that use it mean exactly what they did.
export function unmarkedAttributes(container = document.body, extraData = []) {
  const data = new Set([...DATA, ...extraData]);
  const found = [];
  for (const name of ['alt', 'placeholder', 'title']) {
    for (const el of container.querySelectorAll(`[${name}]`)) {
      const value = el.getAttribute(name);
      if (value && !value.startsWith(MARKED.trim()) && !data.has(value)) found.push(`${name}: ${value}`);
    }
  }
  return found;
}

// Every text node and aria-label under `container` that does not start with the marker and is not known data.
//
// `splitSentences` (phase 2a; default none, so every earlier call means what it did): a sentence with bold inside it ("Add to your
// Home Screen: tap <strong>Share</strong>, then ...") reaches the page as several text nodes, and only the first carries the
// marker. The option is a LIST of the exact full texts (trimmed `textContent`, marker included) of the sentences that legitimately
// arrive that way. A text node passes only when the element it sits in has exactly one of those texts. It was first "the element
// starts with the marker", which let a typed tail pass: `HARDCODED TAIL` appended after a translated sentence in the same element
// was never reported (found by review of the 2a commit). Now a typed tail changes the element's text, it no longer matches the
// list, and the tail is reported. `true` is refused so that a stale call site fails loudly instead of quietly checking nothing.
export function unmarked(container = document.body, extraData = [], { splitSentences = [] } = {}) {
  if (!Array.isArray(splitSentences)) {
    throw new Error('unmarked(): splitSentences must be a list of the exact sentence texts (trimmed textContent, marker included), not a flag');
  }
  const data = new Set([...DATA, ...extraData]);
  const sentences = new Set(splitSentences);
  const found = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent.trim();
    if (!text || text.startsWith(MARKED.trim()) || data.has(text)) continue;
    if (sentences.has(node.parentElement?.textContent.trim())) continue;
    found.push(text);
  }
  for (const el of container.querySelectorAll('[aria-label]')) {
    const label = el.getAttribute('aria-label');
    if (!label.startsWith(MARKED.trim()) && !data.has(label)) found.push(`aria-label: ${label}`);
  }
  return found;
}
