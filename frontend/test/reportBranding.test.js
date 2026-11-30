// The branding of the sleep report PDF (issue #1236, round 2): the dark header band with the logo and the word "Nightlight" on page 1, the
// small logo and word in every footer, and the logo's loading. The BODY of the report is not restyled and is covered by
// reportLayout.test.js and reportPdf.test.js, which still pass unchanged apart from the footer's new word.
//
// WHAT THIS PROTECTS, in order of how silently it would break:
//   1. A MISSING LOGO STOPPING THE DOWNLOAD (offline, a 404, an HTML page where the PNG should be): the person asked for a report, not a logo;
//   2. COLOUR LEAKING INTO THE BODY (a black-and-white print must still be right) or the header's light text going unreadable on the dark bar;
//   3. THE BRAND COLOURS DRIFTING from the app's own (index.css);
//   4. A NEW OP LEAVING THE PAGE (the logo, the band) on a long name or a 31-night month.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { PDFDocument, PDFName } from 'pdf-lib';
import { buildReportPage, BRAND } from '../src/lib/reportLayout.js';
import { monthReport, weekReport, weekWithoutScore } from './helpers/reportFixtures.js';

const NOW = new Date('2026-11-29T10:00:00Z');
const build = (report, over = {}) => buildReportPage(report, { childName: 'Sam', kind: report.period.kind, locale: 'en-US', now: NOW, timeZone: 'UTC', ...over });
const opsOf = (model) => model.pages.flatMap((p) => p.ops);
const css = readFileSync(join(process.cwd(), 'src', 'index.css'), 'utf8').replace(/\r/g, '');

// ---- WCAG contrast, computed here so a changed colour is judged by arithmetic and not by eye ------------------------------------
const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

describe('the header band', () => {
  const model = build(weekReport(), { logo: true });
  const [bar, ...rest] = model.pages[0].ops;
  const rule = rest.find((o) => o.type === 'rect' && o.fill === BRAND.rule);

  test('★ page 1 starts with a full-width band in the app\'s header colour, closed by a thin accent rule at its foot', () => {
    expect(bar).toMatchObject({ type: 'rect', x: 0, y: 0, width: model.page.width, fill: BRAND.bar });
    expect(rule).toMatchObject({ x: 0, y: bar.height, width: model.page.width });
    expect(rule.height).toBeLessThanOrEqual(4);
  });

  test('★ the logo is on page 1 inside the band, 44 points, and the words Nightlight, the kind and the period are in light text beside it', () => {
    const logo = model.pages[0].ops.filter((o) => o.type === 'image');
    // Page 1 holds the header logo and its own footer's; the header one is the large one.
    const head = logo.find((o) => o.size === 44);
    expect(head).toBeTruthy();
    expect(head.y + head.size).toBeLessThan(bar.height);
    const texts = model.pages[0].ops.filter((o) => o.type === 'text' && o.y < bar.height);
    expect(texts.map((t) => t.text).slice(0, 2)).toEqual(['Nightlight', 'Weekly sleep report']);
    // Beside the logo, not under it: the words start to the right of the tile.
    expect(texts[0].x).toBeGreaterThanOrEqual(head.x + head.size);
    for (const t of texts) expect(typeof t.gray).toBe('string');
  });

  test('★ the logo has a rounded corner of 25% of its size, as the tile in the app', () => {
    for (const op of opsOf(model).filter((o) => o.type === 'image')) expect(op.radius).toBe(op.size * 0.25);
  });

  test('★ the band is on page 1 only: a continuation page has no band, no rule and no header logo', () => {
    const month = build(monthReport(), { logo: true });
    expect(month.pages.length).toBeGreaterThan(1);
    for (const page of month.pages.slice(1)) {
      expect(page.ops.some((o) => o.type === 'rect' && (o.fill === BRAND.bar || o.fill === BRAND.rule))).toBe(false);
      expect(page.ops.filter((o) => o.type === 'image').every((o) => o.size < 20)).toBe(true);
    }
  });

  test('★ NO COLOUR IN THE BODY: every colour (a string) is inside the band or is its rule; everything below and on later pages is a grey', () => {
    for (const report of [weekReport(), monthReport(), weekWithoutScore()]) {
      const m = build(report, { logo: true });
      const bandH = m.pages[0].ops[0].height;
      m.pages.forEach((page, i) => {
        for (const op of page.ops) {
          const coloured = [op.gray, op.fill, op.stroke].some((v) => typeof v === 'string');
          if (!coloured) continue;
          expect(i, 'a colour on a later page').toBe(0);
          expect(op.y, `${op.type} ${op.text ?? ''}`).toBeLessThanOrEqual(bandH);
        }
      });
    }
  });
});

describe('the footer', () => {
  test('★ every page has the small logo, the word Nightlight, the date, the safety sentence and the page number', () => {
    const m = build(monthReport(), { logo: true });
    m.pages.forEach((page, i) => {
      const small = page.ops.filter((o) => o.type === 'image' && o.size < 20);
      expect(small).toHaveLength(1);
      const word = page.ops.find((o) => o.type === 'text' && o.text === 'Nightlight' && o.size === 8);
      expect(word.x).toBeGreaterThan(small[0].x + small[0].size);
      const texts = page.ops.filter((o) => o.type === 'text').map((o) => o.text);
      expect(texts.some((t) => /^Generated .*2026\. Nightlight is not a safety device\.$/.test(t))).toBe(true);
      expect(texts).toContain(`Page ${i + 1} of ${m.pages.length}`);
    });
  });

  test('the footer logo stays clear of the rule above it and inside the page margin', () => {
    const m = build(weekReport(), { logo: true });
    const foot = m.pages[0].ops.find((o) => o.type === 'image' && o.size < 20);
    const footRule = m.pages[0].ops.find((o) => o.type === 'line' && o.y1 > m.page.height - 60);
    expect(foot.y).toBeGreaterThan(footRule.y1);
    expect(foot.y + foot.size).toBeLessThanOrEqual(m.page.height - 44);
  });
});

describe('with no logo (it could not be loaded)', () => {
  test('★ the model has no image op at all, the words start at the margin, and the page is otherwise the same height of header', () => {
    for (const opts of [{ logo: false }, {}]) {
      const m = build(weekReport(), opts);
      expect(opsOf(m).some((o) => o.type === 'image')).toBe(false);
      const word = m.pages[0].ops.find((o) => o.type === 'text' && o.text === 'Nightlight');
      expect(word.x).toBe(44);
    }
    expect(build(weekReport()).pages[0].ops[0].height).toBe(build(weekReport(), { logo: true }).pages[0].ops[0].height);
  });
});

describe('every op is inside the page, with the band and the logo', () => {
  const measure = (text, size, bold) => String(text).length * size * (bold ? 0.56 : 0.5);
  const box = (op) => {
    if (op.type === 'image') return { x1: op.x, x2: op.x + op.size, y1: op.y, y2: op.y + op.size };
    if (op.type === 'rect') return { x1: op.x, x2: op.x + op.width, y1: op.y, y2: op.y + op.height };
    if (op.type === 'text') return { x1: op.x, x2: op.x + measure(op.text, op.size, op.bold), y1: op.y - op.size, y2: op.y };
    return null;
  };
  test.each([
    ['a week', weekReport(), 'Sam'],
    ['a month of 31 nights', monthReport(), 'Sam'],
    ['a week with a 1,000-character name', weekReport(), 'W'.repeat(1000)],
    ['a month with a 1,000-character name of words', monthReport(), 'Alexander '.repeat(100)],
    ['a week with the score off', weekWithoutScore(), 'Sam'],
  ])('★ %s: no image, band, rule or text leaves the page', (_label, report, name) => {
    for (const logo of [true, false]) {
      const m = build(report, { childName: name, logo });
      for (const op of opsOf(m)) {
        const b = box(op);
        if (!b) continue;
        expect(b.x1, op.type).toBeGreaterThanOrEqual(0);
        expect(b.x2, `${op.type} ${op.text ?? ''}`).toBeLessThanOrEqual(m.page.width + 0.001);
        expect(b.y1, op.type).toBeGreaterThanOrEqual(0);
        expect(b.y2, `${op.type} ${op.text ?? ''}`).toBeLessThanOrEqual(m.page.height + 0.001);
      }
      // Whatever the name, the band closes before the foot and the body starts below it.
      const bandH = m.pages[0].ops[0].height;
      expect(bandH).toBeLessThan(m.page.height / 3);
    }
  });
});

describe('the brand colours', () => {
  const block = (selector) => {
    const start = css.indexOf(selector);
    return css.slice(start, css.indexOf('}', start));
  };
  const token = (b, name) => new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(b)?.[1].toLowerCase();
  const root = block(':root {');
  const dark = block(":root[data-theme='dark'] {");

  test('★ each header colour is a token the app already uses: --bar, --accent-line by day, and three of the night text colours', () => {
    expect(token(root, '--bar')).toBe(BRAND.bar);
    expect(token(root, '--accent-line')).toBe(BRAND.rule);
    expect(token(dark, '--text-primary')).toBe(BRAND.title);
    expect(token(dark, '--text-secondary')).toBe(BRAND.sub);
    expect(token(dark, '--accent-text')).toBe(BRAND.wordmark);
  });

  test('★ the light text on the dark bar meets WCAG AA for small text (4.5:1): the name and period, the kind line and the word Nightlight', () => {
    for (const key of ['title', 'sub', 'wordmark']) {
      expect(contrast(BRAND[key], BRAND.bar), key).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('the contrast arithmetic itself is right (black on white is 21:1, a grey on white is the published 4.54:1)', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
  });
});

// ---- loading the logo and putting it in the file --------------------------------------------------------------------------------

describe('the logo in the PDF file', () => {
  const png = readFileSync(join(process.cwd(), 'public', 'icons', 'icon-512.png'));
  const pngBytes = new Uint8Array(png.buffer, png.byteOffset, png.byteLength);
  const okResponse = () => ({ ok: true, status: 200, arrayBuffer: async () => pngBytes.buffer.slice(pngBytes.byteOffset, pngBytes.byteOffset + pngBytes.byteLength) });
  const ascii = (bytes, from, to) => String.fromCharCode(...bytes.slice(from, to));
  const images = (doc) => [...doc.context.enumerateIndirectObjects()]
    .map(([, obj]) => obj)
    .filter((obj) => obj?.dict?.get(PDFName.of('Subtype')) === PDFName.of('Image'));
  let make;

  // A FRESH MODULE for each test: the loaded bytes are kept in the module for the session, so a shared instance would let one test's
  // fetch decide the next one's.
  beforeEach(async () => {
    vi.resetModules();
    const { reportPdfBytes } = await import('../src/lib/reportPdf.js');
    make = (report = weekReport()) => reportPdfBytes(report, { childName: 'Sam', kind: report.period.kind, locale: 'en-US', now: NOW, timeZone: 'UTC' });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  const expectValidPdf = async (bytes, { logo }) => {
    expect(ascii(bytes, 0, 5)).toBe('%PDF-');
    expect(ascii(bytes, bytes.length - 16, bytes.length).trim().endsWith('%%EOF')).toBe(true);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(images(doc)).toHaveLength(logo ? 1 : 0);
    return doc;
  };

  test('★ with the logo loaded the file is a valid PDF that embeds ONE image, used on every page, from the same-origin icon', async () => {
    const fetchMock = vi.fn(async () => okResponse());
    vi.stubGlobal('fetch', fetchMock);
    const doc = await expectValidPdf(await make(monthReport()), { logo: true });
    expect(doc.getPageCount()).toBeGreaterThan(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // A path with no scheme or host: the page's own origin (the server, inside the phone apps), which the app's CSP allows.
    expect(fetchMock.mock.calls[0][0]).toBe('/icons/icon-512.png');
    // Every page has the logo in its resources (the band's on page 1 and each footer's).
    for (const page of doc.getPages()) expect(page.node.Resources()?.has(PDFName.of('XObject'))).toBe(true);
  });

  test('★ the logo is fetched ONCE per session: a second and a third PDF do not fetch again', async () => {
    const fetchMock = vi.fn(async () => okResponse());
    vi.stubGlobal('fetch', fetchMock);
    await make();
    await make(monthReport());
    await expectValidPdf(await make(), { logo: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['the network fails (offline)', () => vi.fn(async () => { throw new TypeError('Failed to fetch'); })],
    ['the icon is a 404', () => vi.fn(async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }))],
    ['the server answers with a web page instead of the image', () => vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode('<!doctype html><title>Nightlight</title>').buffer }))],
    ['the bytes are garbage', () => vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => new Uint8Array(2048).fill(7).buffer }))],
    ['the bytes are a truncated PNG', () => vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => pngBytes.slice(0, 40).buffer }))],
    ['reading the body fails', () => vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => { throw new Error('aborted'); } }))],
  ])('★ %s: the PDF is still made, valid, with no logo, and nothing reaches the caller', async (_label, fetchMock) => {
    vi.stubGlobal('fetch', fetchMock());
    const bytes = await make(monthReport());
    const doc = await expectValidPdf(bytes, { logo: false });
    expect(doc.getPageCount()).toBeGreaterThan(1);
  });

  test('a runtime with no fetch at all still makes the PDF, without the logo', async () => {
    vi.stubGlobal('fetch', undefined);
    await expectValidPdf(await make(), { logo: false });
  });

  test('★ a failed load is not remembered: the next PDF tries again and gets the logo', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue(okResponse());
    vi.stubGlobal('fetch', fetchMock);
    await expectValidPdf(await make(), { logo: false });
    await expectValidPdf(await make(), { logo: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('the logo adds to the file (so the image really is in it) and the no-logo file is the same report', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse()));
    const withLogo = await make();
    vi.resetModules();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const { reportPdfBytes } = await import('../src/lib/reportPdf.js');
    const without = await reportPdfBytes(weekReport(), { childName: 'Sam', kind: 'week', locale: 'en-US', now: NOW, timeZone: 'UTC' });
    expect(withLogo.length).toBeGreaterThan(without.length + 5000);
    expect((await PDFDocument.load(withLogo)).getPageCount()).toBe((await PDFDocument.load(without)).getPageCount());
  });
});
