// Translations phase 3c (issue #1282): decimal numbers and file sizes follow the app language.
//
// formatDecimal(value, digits, display) is `value.toFixed(digits)` with ONLY the decimal separator swapped for the language's own
// ("21.5" -> "21,5" in French). WHY NOT Intl.NumberFormat FOR THE WHOLE NUMBER: it rounds differently from toFixed
// (`(1.005).toFixed(2)` is "1.00", `Intl.NumberFormat('en', {maximumFractionDigits: 2}).format(1.005)` is "1.01"), and these
// figures are REPORTED numbers (a sleep score's restlessness, a room temperature). A display change must not move a figure, so
// the digits stay exactly the ones toFixed has always produced and only the one character the reader sees differently changes.
// It also keeps a thousands separator out ("1234.5" stays "1234,5"), as the English text never had one.
//
// ENGLISH IS BYTE-IDENTICAL: for English (display.locale is `[]`), with no provider, or for a language the runtime cannot format,
// the toFixed string is returned untouched.
//
// WHAT STAYS PUT: `°C`/`°F`, `%`, `bpm`, `/min`, `lux`, `cm` and the dB figures keep their symbols in every language (they are
// the same international symbols; French typography would add a no-break space before `°C` and `%`, which is left for the
// native reader to ask for). Machine formats (SVG path coordinates, a stored zone's `toFixed(5)`) never come through here.
import { ENGLISH_DISPLAY } from './displayLocale.js';
import { createTranslator } from './i18n.js';

const english = createTranslator({});

const separators = new Map();

// The language's decimal separator, or null when it cannot be told or the language does not write its digits as 0-9 (then the
// plain toFixed string is the honest answer: swapping one character in a string of other digits would mix two scripts).
function decimalSeparator(locale) {
  // An array and a string that join to the same text are different inputs (['fr', 'en'] is valid, 'fr,en' is not), so the key says which.
  const key = Array.isArray(locale) ? `[${locale.join(',')}]` : String(locale);
  if (separators.has(key)) return separators.get(key);
  let found = null;
  try {
    const parts = new Intl.NumberFormat(locale).formatToParts(1.1);
    const integer = parts.find((p) => p.type === 'integer');
    const decimal = parts.find((p) => p.type === 'decimal');
    if (integer && integer.value === '1' && decimal) found = decimal.value;
  } catch {
    found = null;
  }
  separators.set(key, found);
  return found;
}

// The text with the language's separator in place of the point. An unset locale is English, never the browser's default.
function withSeparator(text, display) {
  const locale = (display || ENGLISH_DISPLAY).locale;
  if (locale == null || (Array.isArray(locale) && locale.length === 0)) return text;
  const sep = decimalSeparator(locale);
  return sep && sep !== '.' ? text.replace('.', sep) : text;
}

export function formatDecimal(value, digits, display = ENGLISH_DISPLAY) {
  return withSeparator(value.toFixed(digits), display);
}

// A number shown at the precision it arrived with (an ESPHome sensor's live value, an average the server already rounded): no digit
// count of ours, only the separator. `String(21.45)` stays "21.45" in English, so English is byte-identical.
export function formatNumberText(value, display = ENGLISH_DISPLAY) {
  return withSeparator(String(value), display);
}

// A file size as "1.20 GB" / "5 MB" / "12 KB": the unit is a phrase (French: Go, Mo, Ko), so the three thresholds and the digits live
// here, in one place, instead of in three copies. GB keeps 2 decimals, MB and KB none, exactly as the screens always printed.
// `atLeastOneKb` is for the clip list, where a tiny file reads "1 KB" and never "0 KB" (the recording settings have always printed 0).
// Not a number (null, NaN, Infinity) is the CALLER's to word: it returns '' here, and the two screens differ in what they show.
export function bytesText(bytes, t = english, display = ENGLISH_DISPLAY, { atLeastOneKb = false } = {}) {
  if (bytes == null || !Number.isFinite(bytes)) return '';
  if (bytes >= 1024 ** 3) return t('size.gb', { n: formatDecimal(bytes / 1024 ** 3, 2, display) });
  if (bytes >= 1024 ** 2) return t('size.mb', { n: (bytes / 1024 ** 2).toFixed(0) });
  const kb = atLeastOneKb ? Math.max(1, Math.round(bytes / 1024)) : (bytes / 1024).toFixed(0);
  return t('size.kb', { n: kb });
}

// The export estimate's size, one decimal: "12.3 MB". Under a megabyte it is a phrase of its own ("under 1 MB").
export function megabytesText(bytes, t = english, display = ENGLISH_DISPLAY) {
  if (bytes < 1048576) return t('esphome.export.underOneMb');
  return t('size.mb', { n: formatDecimal(bytes / 1048576, 1, display) });
}
