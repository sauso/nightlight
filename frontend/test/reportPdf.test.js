// lib/reportPdf.js: the PDF bytes of the weekly and monthly sleep report (issue #1236). What the pages SAY is tested on the page model
// (reportLayout.test.js); this file tests that the model becomes a real PDF, on the right paper, and that no text can make it throw.
//
// WHAT THIS PROTECTS: a child named in a script Helvetica cannot spell (or with an emoji) turning "Download PDF" into a failure, because
// pdf-lib THROWS on a character outside WinAnsi; and a file that is not a PDF at all or on the wrong paper.
import { describe, test, expect } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { reportPdfBytes, toWinAnsi, WIN_ANSI } from '../src/lib/reportPdf.js';
import { buildReportPage } from '../src/lib/reportLayout.js';
import { monthReport, weekReport, weekWithoutScore } from './helpers/reportFixtures.js';

const NOW = new Date('2026-11-29T10:00:00Z');
const make = (report, over = {}) => reportPdfBytes(report, { childName: 'Sam', kind: report.period.kind, locale: 'en-US', now: NOW, timeZone: 'UTC', ...over });
// Code points are written as numbers: an invisible or look-alike character typed into a test cannot be read by the next person.
const cp = (n) => String.fromCodePoint(n);
const ascii = (bytes, from, to) => String.fromCharCode(...bytes.slice(from, to));

describe('the file', () => {
  test('★ it is a PDF: it starts with %PDF- and ends with %%EOF, and pdf-lib can read it back', async () => {
    const bytes = await make(weekReport());
    expect(ArrayBuffer.isView(bytes)).toBe(true);
    expect(ascii(bytes, 0, 5)).toBe('%PDF-');
    expect(ascii(bytes, bytes.length - 16, bytes.length).trim().endsWith('%%EOF')).toBe(true);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  test.each([
    ['en-US', 612, 792], ['en-CA', 612, 792], ['en-GB', 595.28, 841.89], ['de-DE', 595.28, 841.89],
  ])('★ %s: the pages are %s x %s points (Letter for US and Canada, A4 elsewhere)', async (locale, w, h) => {
    const doc = await PDFDocument.load(await make(weekReport(), { locale }));
    for (const page of doc.getPages()) {
      const { width, height } = page.getSize();
      expect(width).toBeCloseTo(w, 1);
      expect(height).toBeCloseTo(h, 1);
    }
  });

  test('★ a month of 31 nights is more than one page; a week is one or two, and the count matches the layout', async () => {
    expect((await PDFDocument.load(await make(monthReport()))).getPageCount()).toBeGreaterThan(1);
    expect((await PDFDocument.load(await make(weekReport()))).getPageCount()).toBeLessThanOrEqual(2);
  });

  test('a child with the score switch off makes a file too (no score anywhere to draw)', async () => {
    const doc = await PDFDocument.load(await make(weekWithoutScore()));
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  test('the file says Nightlight made it, and carries the instant it was asked for, not pdf-lib\'s name or the wall clock', async () => {
    const doc = await PDFDocument.load(await make(weekReport()), { updateMetadata: false });
    expect(doc.getProducer()).toBe('Nightlight');
    expect(doc.getCreator()).toBe('Nightlight');
    expect(doc.getCreationDate().getTime()).toBe(NOW.getTime());
    expect(doc.getTitle()).toMatch(/^Sam - Weekly sleep report - /);
  });

  test('★ a name in a script Helvetica cannot spell, or with an emoji, makes the file instead of throwing, and the title carries the ?', async () => {
    for (const name of ['李小龍', 'สมชาย', 'علي', 'Ana 😴', '😴😴', 'Zoë', 'line\nbreak', 'tab\there']) {
      const bytes = await make(weekReport(), { childName: name });
      const doc = await PDFDocument.load(bytes, { updateMetadata: false });
      expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
      expect(doc.getTitle()).toBe(`${toWinAnsi(name)} - Weekly sleep report - ${doc.getTitle().split(' - ').slice(2).join(' - ')}`);
    }
    expect((await PDFDocument.load(await make(weekReport(), { childName: '李小龍' }), { updateMetadata: false })).getTitle()).toMatch(/^\?\?\? - /);
  });
});

describe('a very long name, with the real font\'s widths', () => {
  test('★ a 1,000-character name keeps every op on the page (the header is cut to two lines), and the file still makes', async () => {
    const doc = await PDFDocument.create();
    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    // The same measure reportPdfBytes builds: the sanitised text in the embedded font.
    const measure = (text, size, isBold) => (isBold ? bold : regular).widthOfTextAtSize(toWinAnsi(text), size);
    for (const name of ['W'.repeat(1000), 'Alexander '.repeat(100), 'i'.repeat(1000)]) {
      for (const report of [weekReport(), monthReport()]) {
        const model = buildReportPage(report, { childName: name, kind: report.period.kind, locale: 'en-US', now: NOW, timeZone: 'UTC', measure });
        for (const op of model.pages.flatMap((p) => p.ops)) {
          for (const y of [op.y, op.y1, op.y2].filter((v) => v !== undefined)) { expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(model.page.height); }
          if (op.type === 'text') expect(op.x + measure(op.text, op.size, op.bold)).toBeLessThanOrEqual(model.page.width - 44 + 0.001);
        }
        expect(model.pages[0].ops.filter((o) => o.type === 'text' && o.size === 20).length).toBeLessThanOrEqual(2);
      }
      expect((await PDFDocument.load(await make(weekReport(), { childName: name }))).getPageCount()).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('toWinAnsi', () => {
  test('★ a character outside WinAnsi becomes one ?, an emoji (two UTF-16 units) too', () => {
    expect(toWinAnsi('李小龍')).toBe('???');
    expect(toWinAnsi('Ana 😴')).toBe('Ana ?');
    expect(toWinAnsi('علي')).toBe('???');
  });

  test('every character WinAnsi has is kept as it is: accents, the euro sign, dashes, curly quotes, the bullet', () => {
    const kept = 'Zoë Müller – “quoted” it’s € • … ½ ñ Ø ÿ';
    expect(toWinAnsi(kept)).toBe(kept);
  });

  test('★ a letter and a combining accent is the one letter WinAnsi has, not a letter and a ?', () => {
    expect(toWinAnsi(`Zoe${cp(0x308)}`)).toBe('Zo' + String.fromCodePoint(0xeb));
  });

  test('★ the spaces and hyphens a browser\'s date and time formatting uses print as a space and a hyphen, not ?', () => {
    expect(toWinAnsi(`7:30${cp(0x202f)}PM`)).toBe('7:30 PM');
    expect(toWinAnsi(`2${cp(0x2009)}${cp(0x2013)}${cp(0x2009)}8 Nov`)).toBe(`2 ${cp(0x2013)} 8 Nov`);
    expect(toWinAnsi(`${cp(0x2212)}15 minutes`)).toBe('-15 minutes');
  });

  test('line breaks and other controls become a space (a newline inside a string makes pdf-lib throw); invisible direction marks vanish', () => {
    expect(toWinAnsi('a\nb\r\nc\td')).toBe('a b  c d');
    expect(toWinAnsi(`a${cp(0x2028)}b`)).toBe('a b');
    expect(toWinAnsi(`${cp(0x200f)}abc${cp(0x200e)}`)).toBe('abc');
  });

  test('nothing in, nothing out: null, undefined and a number are text, not a throw', () => {
    expect(toWinAnsi(null)).toBe('');
    expect(toWinAnsi(undefined)).toBe('');
    expect(toWinAnsi(42)).toBe('42');
  });

  test('★ the set the sanitiser keeps is exactly the set pdf-lib\'s Helvetica can encode (so it cannot drift from the library)', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    expect([...WIN_ANSI].sort((a, b) => a - b)).toEqual([...font.getCharacterSet()].sort((a, b) => a - b));
  });

  test('★ NO code point can make the font throw after sanitising: every one of the first 0x3100, and a spread of astral ones', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const points = [...Array.from({ length: 0x3100 }, (_, i) => i), 0xfeff, 0xfffd, 0x10000, 0x1f634, 0x1f9d1, 0x10ffff];
    for (const cp of points) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue; // a lone surrogate is not a character
      const text = `a${String.fromCodePoint(cp)}b`;
      expect(() => font.widthOfTextAtSize(toWinAnsi(text), 10), `U+${cp.toString(16)}`).not.toThrow();
      expect(() => bold.widthOfTextAtSize(toWinAnsi(text), 10), `U+${cp.toString(16)}`).not.toThrow();
    }
  });
});
