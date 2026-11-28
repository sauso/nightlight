import { PDFDocument, StandardFonts, grayscale } from 'pdf-lib';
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

export function toWinAnsi(text) {
  // Composed form first, so "e" + a combining accent is the single letter WinAnsi has, not an "e" and a '?'.
  // By code point, so one emoji (two UTF-16 units) is one '?' and not two.
  let out = '';
  for (const ch of String(text ?? '').normalize('NFC')) {
    const cp = ch.codePointAt(0);
    if (within(cp, INVISIBLE)) continue;
    if (within(cp, SPACE_LIKE) || within(cp, CONTROLS)) out += ' ';
    else if (within(cp, HYPHEN_LIKE)) out += '-';
    else out += WIN_ANSI.has(cp) ? ch : '?';
  }
  return out;
}

// ---- the writer ---------------------------------------------------------------------------------------------------------------

// The report as the bytes of a PDF (a Uint8Array). `options` are buildReportPage's (childName, kind, locale, now, timeZone); the paper
// size comes from the locale, see paperForLocale in reportLayout.js. Throws only if pdf-lib itself fails; text can never be the cause.
export async function reportPdfBytes(report, options = {}) {
  const now = options.now ?? new Date();
  // updateMetadata false: pdf-lib would otherwise stamp its own name and the current time as Producer and dates. The file says it was
  // made by Nightlight, and carries the instant it was asked for.
  const doc = await PDFDocument.create({ updateMetadata: false });
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const measure = (text, size, isBold) => (isBold ? bold : regular).widthOfTextAtSize(toWinAnsi(text), size);

  const model = buildReportPage(report, { ...options, now, measure });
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
        page.drawText(toWinAnsi(op.text), { x: op.x, y: flip(op.y), size: op.size, font: op.bold ? bold : regular, color: grayscale(op.gray) });
      } else if (op.type === 'line') {
        page.drawLine({
          start: { x: op.x1, y: flip(op.y1) }, end: { x: op.x2, y: flip(op.y2) }, thickness: op.width, color: grayscale(op.gray),
          ...(op.dash ? { dashArray: op.dash } : {}),
        });
      } else if (op.type === 'rect') {
        page.drawRectangle({
          x: op.x, y: flip(op.y + op.height), width: op.width, height: op.height,
          ...(op.fill !== undefined ? { color: grayscale(op.fill) } : {}),
          ...(op.stroke !== undefined ? { borderColor: grayscale(op.stroke), borderWidth: op.strokeWidth ?? 0.5 } : {}),
          ...(op.dash ? { borderDashArray: op.dash } : {}),
        });
      } else if (op.type === 'circle') {
        page.drawCircle({
          x: op.x, y: flip(op.y), size: op.r,
          ...(op.fill !== undefined ? { color: grayscale(op.fill) } : {}),
          ...(op.stroke !== undefined ? { borderColor: grayscale(op.stroke), borderWidth: op.strokeWidth ?? 0.5 } : {}),
        });
      }
    }
  }
  return doc.save();
}
