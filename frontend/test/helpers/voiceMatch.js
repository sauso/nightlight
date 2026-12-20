// Matching a language's banned words against a sentence (translations phase 6, issue #1282; used by
// nightSummaryPhrases.test.jsx for English and nightSummaryVoice.test.jsx for every language).
//
// WHOLE WORDS, ANY CASE, IN ANY SCRIPT. A term matches only between two non-letters (`\p{L}`, the Unicode letter class), so
// "cot" is not found in "scotch" and "il" is not found in "fil", and an accented French letter counts as a letter, not as a
// boundary (`\b` would treat "é" as a boundary and find "sur" in "sûr"). A space inside a term matches any run of whitespace
// (the term "deep sleep" also finds "deep  sleep" and a line break, and a non-breaking space French puts before ":" or ";").
//
// TYPOGRAPHIC APOSTROPHES. French is written with "’" as often as with "'", and a list written with one must find the other:
// the text AND the terms are reduced to the straight "'" first.
//
// A term that ENDS in an apostrophe ("jusqu'") is a word-start: what follows it is the next word's first letter, so the trailing
// boundary is skipped. (`l'` is NOT banned in French: it is also the article, and the pronoun forms are listed whole.)
// Also NFC (a decomposed "u" + combining circumflex is the same "û" to a reader) and the look-alike hyphens and apostrophes
// (U+2010, U+2011, U+2212 for "-"; U+2019, U+02BC, U+2018 for "'"), found by the phase 6 review: a banned "elle-même" or "sûre"
// slipped past a variant that used a non-breaking hyphen or a decomposed accent.
const normalise = (s) => String(s).normalize('NFC').replace(/[’ʼ‘]/g, "'").replace(/[‐‑−]/g, '-');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function bannedRe(term) {
  const t = normalise(term);
  const body = escapeRe(t).replace(/ /g, '\\s+');
  const after = t.endsWith("'") ? '' : '($|[^\\p{L}])';
  return new RegExp(`(^|[^\\p{L}])${body}${after}`, 'iu');
}

// Does `text` contain the banned `term`?
export const isBanned = (text, term) => bannedRe(term).test(normalise(text));
