import {
  PDFDocument, StandardFonts, grayscale, rgb, pushGraphicsState, popGraphicsState, moveTo, lineTo, appendBezierCurve, closePath, clip, endPath,
} from 'pdf-lib';
import { buildReportPage } from './reportLayout.js';

// The PDF of the weekly and monthly sleep report, step two: the page model (lib/reportLayout.js) drawn with pdf-lib. This module is the
// ONLY place that imports pdf-lib, and it is itself imported only by the first press of Download PDF (pages/SleepReport.jsx, a dynamic
// import()), so the library is never in the page's own download.
//
// THE PDF IS MADE ON THIS DEVICE. Nothing is uploaded and no server is asked: pdf-lib builds the file in memory from the report the
// page already holds. pdf-lib is used only to WRITE a document we compose ourselves, never to open one, so its age (its last release is
// from 2022) and its old parser are not a concern: no untrusted PDF ever reaches it. It needs no eval or inline script, so the app's
// Content-Security-Policy (script-src 'self', no unsafe-eval, docs/architecture.md "CSP is enforced") is not touched.

// ---- the character set --------------------------------------------------------------------------------------------------------
//
// ⚠️ HELVETICA ONLY, AND ONLY WHAT IT CAN SPELL. The file uses the built-in Helvetica and Helvetica-Bold (the standard fonts every PDF
// viewer already has), so it adds no font file to the app or to the PDF (a few kB, not hundreds), and it can write only the WinAnsi
// (Windows-1252) characters: Latin letters with accents, the usual punctuation, the euro sign. Anything else makes pdf-lib THROW
// ("WinAnsi cannot encode ..."), so a child named in Thai, Arabic, Chinese or with an emoji would otherwise make the whole download fail.
// toWinAnsi() cleans every string first: a character it cannot print becomes '?'. That is a known limit, stated in docs/sleep-tracking.md
// ("Download as PDF"): such a name prints as question marks. Embedding a full Unicode font would fix it at a cost of about a megabyte
// per script; it was judged not worth it for a first version.
// THE SAME LIMIT DECIDES WHICH LANGUAGES GET A PDF IN THEIR OWN WORDS (translations phase 7): the registry's `pdf` flag. A language whose
// phrases are all WinAnsi (French, Spanish, German ...) is `pdf: true` and its PDF is in it; one that is not (Polish needs letters
// WinAnsi lacks, Greek, Cyrillic, Arabic, Chinese ...) is `pdf: false` and its PDF is made in English, with a note. A guard test renders
// the report in every `pdf: true` language and fails if any letter would print as '?', so a language cannot be marked `true` by mistake.
// A child's NAME is data and can still be anything: it prints as '?' wherever Helvetica cannot spell it, in any language.

// What WinAnsi holds: printable ASCII, the Latin-1 block from the no-break space up (U+00A0 to U+00FF), and these 27 characters that
// Windows-1252 puts in the slots Latin-1 leaves for control codes. test/reportPdf.test.js checks this set against pdf-lib's own list for
// Helvetica, so it cannot drift from what the library will actually encode.
const WIN_ANSI_EXTRAS = [
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d,
  0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
];
export const WIN_ANSI = new Set([
  ...Array.from({ length: 0x7e - 0x20 + 1 }, (_, i) => 0x20 + i),
  ...Array.from({ length: 0xff - 0xa0 + 1 }, (_, i) => 0xa0 + i),
  ...WIN_ANSI_EXTRAS,
]);

// Characters a locale's own formatting puts BETWEEN things, which WinAnsi cannot print but which mean "a space" or "a hyphen": the narrow
// no-break space modern browsers put before "PM" in "7:30 PM" and the thin space they put around the dash of a date range, and the
// Unicode minus. Turning them into '?' would print "7:30?PM" on every English report, so they become what they stand for.
// (Code point ranges, [first, last], written as numbers: a source file full of invisible characters or escapes cannot be read by the
// next person, and a line separator pasted into a regular expression is a syntax error.)
const SPACE_LIKE = [[0x1680, 0x1680], [0x2000, 0x200a], [0x202f, 0x202f], [0x205f, 0x205f], [0x3000, 0x3000]];
const HYPHEN_LIKE = [[0x2010, 0x2012], [0x2212, 0x2212]];
// No width or only a direction (the marks a right-to-left locale's formatting adds, the zero-width space, the byte order mark): dropped,
// not '?'.
const INVISIBLE = [[0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x2064], [0x2066, 0x2069], [0xfeff, 0xfeff]];
// Controls and line breaks (including the Unicode line and paragraph separators): a line break inside a string makes pdf-lib THROW, so
// every one becomes a space.
const CONTROLS = [[0x00, 0x1f], [0x7f, 0x9f], [0x2028, 0x2029]];
const within = (cp, ranges) => ranges.some(([first, last]) => cp >= first && cp <= last);

// `lost`, when given, is an array that collects every character the function REPLACED with '?' (not a '?' that was already in the text).
// It exists for the guard that every language marked `pdf: true` in the registry can be printed (test/reportPdfLanguage.test.jsx): the
// guard must tell "this phrase has a letter Helvetica cannot print" from "this phrase has a question mark", and only the function that
// does the replacing knows which it was, so the answer comes from here and not from a second copy of the rules.
export function toWinAnsi(text, lost = null) {
  // Composed form first, so "e" + a combining accent is the single letter WinAnsi has, not an "e" and a '?'.
  // By code point, so one emoji (two UTF-16 units) is one '?' and not two.
  let out = '';
  for (const ch of String(text ?? '').normalize('NFC')) {
    const cp = ch.codePointAt(0);
    if (within(cp, INVISIBLE)) continue;
    if (within(cp, SPACE_LIKE) || within(cp, CONTROLS)) out += ' ';
    else if (within(cp, HYPHEN_LIKE)) out += '-';
    else if (WIN_ANSI.has(cp)) out += ch;
    else { out += '?'; if (lost) lost.push(ch); }
  }
  return out;
}

// ---- colour -------------------------------------------------------------------------------------------------------------------

// A model colour -> a pdf-lib colour: a number is a grey (0 black .. 1 white), a '#rrggbb' string is the header band's brand colour.
const paint = (v) => {
  if (typeof v === 'string') return rgb(parseInt(v.slice(1, 3), 16) / 255, parseInt(v.slice(3, 5), 16) / 255, parseInt(v.slice(5, 7), 16) / 255);
  return grayscale(v);
};

// ---- the logo -----------------------------------------------------------------------------------------------------------------

// The logo is the app's own icon, the owner's crescent and sleeping baby on the dark rounded ground (icons/icon-512.png, about 37 kB),
// the same tile the app shows everywhere but its header (components/Logo.jsx). pdf-lib embeds PNG and JPEG, not SVG, so the PNG is used
// as it is: nothing is redrawn or recoloured.
// WHY FETCHED AT THE MOMENT OF USE AND NOT BUNDLED: the PDF library is already a lazy chunk fetched on the first press, and a bundled
// 37 kB PNG would sit inside the app's code for everyone who never makes a PDF; the file is already on the server for the app's icons
// and the browser has usually cached it. It is the same origin as the page (also inside the Android and iOS apps, which load the web UI
// from the server), so the app's enforcing Content-Security-Policy allows it: `default-src 'self'` covers a same-origin fetch
// (connect-src falls back to it), and the image is embedded in the file, never shown as an <img>, so img-src is not involved.
const LOGO_URL = '/icons/icon-512.png';
// The bytes, kept for the rest of the session so a second PDF does not fetch again. Only a FETCH THAT EMBEDDED CLEANLY is kept: a failure
// is retried on the next PDF (a person who was offline a moment ago should get the logo next time).
let logoBytes = null;

// The logo as an embedded image of `doc`, or null. ⚠️ NEVER THROWS, AND SAYS NOTHING: a logo that cannot be had (offline, a 404, a proxy
// answering with a page, a corrupt file, a runtime with no fetch) must not stop the person getting their report, so every failure
// becomes "no logo" and the PDF is made without it (the layout leaves out the places it would sit). Branding is not worth an error
// message about a picture the person never asked for.
async function embedLogo(doc) {
  try {
    if (!logoBytes) {
      const res = await fetch(LOGO_URL);
      if (!res.ok) return null;
      const bytes = new Uint8Array(await res.arrayBuffer());
      const image = await doc.embedPng(bytes);
      logoBytes = bytes;
      return image;
    }
    return await doc.embedPng(logoBytes);
  } catch {
    return null;
  }
}

// A rounded square as a clipping path (the corner radius is the model's, 25% of the size, as in the app), so the square PNG shows as the
// same rounded tile the app draws, with no white corners on the dark band. Four Bezier corners; 0.5523 is the standard quarter-circle
// control-point factor. pdf-lib has no rounded-image call of its own.
function drawRoundedImage(page, image, { x, y, size, radius }) {
  const k = radius * (1 - 0.5523);
  const r = x + size;
  const t = y + size;
  page.pushOperators(
    pushGraphicsState(),
    moveTo(x + radius, y), lineTo(r - radius, y), appendBezierCurve(r - k, y, r, y + k, r, y + radius),
    lineTo(r, t - radius), appendBezierCurve(r, t - k, r - k, t, r - radius, t),
    lineTo(x + radius, t), appendBezierCurve(x + k, t, x, t - k, x, t - radius),
    lineTo(x, y + radius), appendBezierCurve(x, y + k, x + k, y, x + radius, y),
    closePath(), clip(), endPath(),
  );
  page.drawImage(image, { x, y, width: size, height: size });
  page.pushOperators(popGraphicsState());
}

// ---- the writer ---------------------------------------------------------------------------------------------------------------

// The report as the bytes of a PDF (a Uint8Array). `options` are buildReportPage's (childName, kind, locale, now, timeZone, and `t` and
// `display`: the language the words and dates are in, English when absent); the paper size comes from the locale, see paperForLocale in
// reportLayout.js. The language is the caller's decision (pages/SleepReport.jsx): this file draws what the model says, in WinAnsi.
// Throws only if pdf-lib itself fails; text can never be the cause.
export async function reportPdfBytes(report, options = {}) {
  const now = options.now ?? new Date();
  // updateMetadata false: pdf-lib would otherwise stamp its own name and the current time as Producer and dates. The file says it was
  // made by Nightlight, and carries the instant it was asked for.
  const doc = await PDFDocument.create({ updateMetadata: false });
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const measure = (text, size, isBold) => (isBold ? bold : regular).widthOfTextAtSize(toWinAnsi(text), size);

  const logo = await embedLogo(doc);
  const model = buildReportPage(report, { ...options, now, measure, logo: logo !== null });
  doc.setTitle(toWinAnsi(model.title));
  doc.setProducer('Nightlight');
  doc.setCreator('Nightlight');
  doc.setCreationDate(now);
  doc.setModificationDate(now);

  const { width, height } = model.page;
  for (const { ops } of model.pages) {
    const page = doc.addPage([width, height]);
    // The model's y runs down from the top; PDF's runs up from the bottom.
    const flip = (y) => height - y;
    for (const op of ops) {
      if (op.type === 'text') {
        page.drawText(toWinAnsi(op.text), { x: op.x, y: flip(op.y), size: op.size, font: op.bold ? bold : regular, color: paint(op.gray) });
      } else if (op.type === 'line') {
        page.drawLine({
          start: { x: op.x1, y: flip(op.y1) }, end: { x: op.x2, y: flip(op.y2) }, thickness: op.width, color: paint(op.gray),
          ...(op.dash ? { dashArray: op.dash } : {}),
        });
      } else if (op.type === 'rect') {
        page.drawRectangle({
          x: op.x, y: flip(op.y + op.height), width: op.width, height: op.height,
          ...(op.fill !== undefined ? { color: paint(op.fill) } : {}),
          ...(op.stroke !== undefined ? { borderColor: paint(op.stroke), borderWidth: op.strokeWidth ?? 0.5 } : {}),
          ...(op.dash ? { borderDashArray: op.dash } : {}),
        });
      } else if (op.type === 'image') {
        // The model only asks for the logo when it loaded (options.logo), so `logo` is set here; the check keeps a hand-built model safe.
        if (logo) drawRoundedImage(page, logo, { x: op.x, y: flip(op.y + op.size), size: op.size, radius: op.radius });
      } else if (op.type === 'circle') {
        page.drawCircle({
          x: op.x, y: flip(op.y), size: op.r,
          ...(op.fill !== undefined ? { color: paint(op.fill) } : {}),
          ...(op.stroke !== undefined ? { borderColor: paint(op.stroke), borderWidth: op.strokeWidth ?? 0.5 } : {}),
        });
      }
    }
  }
  return doc.save();
}
