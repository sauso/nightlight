// The PDF of the weekly and monthly sleep report, step one: WHAT IS ON EACH PAGE (issue #1236, "Download PDF"). A pure function from the
// report the page already holds to a page model, a plain list of drawing operations; lib/reportPdf.js turns that into bytes. Splitting
// them keeps every decision here (wording, numbers, shapes, where a page ends) testable on plain data (test/reportLayout.test.js),
// with no PDF library and no bytes in the way.
//
// THE PDF SAYS WHAT THE SCREEN SAYS. Every figure and sentence both share comes from lib/reportFormat.js and lib/sleepScoreText.js, the
// same helpers the page uses (reportFigures, changeText, spreadText, notReadyWords, soFarText, gapSummary, chartModel ...), so the two
// cannot word one report differently and a retuned server rule cannot leave one of them stating the old value. What is decided HERE is
// only what print needs and a screen does not: pagination, a grey-scale picture, and a bar that is legible with no colour at all.
//
// RULES THIS FILE KEEPS, each a decision and not an accident:
//   1. NO COLOUR CARRIES MEANING. (The one coloured thing, the first page's brand band, is branding and says nothing a word does not.) A report is printed on a black-and-white printer and read as a photocopy. Bars are print-safe greys
//      AND every night says its band in words beside its bar; a change is "up 8 points", never an arrow alone.
//   2. A GAP IS NOT A ZERO. A night that did not count is a dashed mark and its reason in words, never a bar of any length.
//   3. THE SCORE SWITCH IS HONOURED EXACTLY AS THE SCREEN DOES. With the child's Show sleep score switch off the server sends no `score`
//      anywhere, so no op here can hold score text: the figure rows, the extremes, the bars and the notes are all driven by what the
//      JSON carries and none of them names a score on its own. (test/reportLayout.test.js asserts it on every op.)
//   4. NOTHING IS CLIPPED. Text is wrapped to its box; a row is never split by a page break; a month of 31 nights runs onto a second
//      page. A name too long to fit is wrapped, and a single word too long for the line is broken by letter.
//   5. NOTHING ASSUMES A PLACE. The paper size comes from the viewer's region (paperForLocale), dates are the screen's own, and "today"
//      in the footer is the household's configured timezone, never a literal one (CLAUDE.md, "Building for someone else's house").
//
// COORDINATES. Points (1/72 inch), ORIGIN AT THE TOP LEFT, y growing DOWN, as on a screen: layout is written top-down and a page break
// is one comparison. `text` ops carry the BASELINE y; `rect` ops the TOP y. reportPdf.js flips them for PDF's bottom-left origin.
// Greys are 0 (black) to 1 (white). A `gray`, `fill` or `stroke` may instead be a '#rrggbb' string: only the first page's header band
// (BRAND below) uses one; the body is grey so it survives a black-and-white print.
//
// Op shapes:
//   { type: 'text',   x, y, text, size, bold, gray }
//   { type: 'image',  name: 'logo', x, y, size, radius }              a square, y is the TOP; drawn only if the logo loaded (options.logo)
//   { type: 'line',   x1, y1, x2, y2, width, gray, dash? }            dash: [on, off] or absent for solid
//   { type: 'rect',   x, y, width, height, fill?, stroke?, strokeWidth?, dash? }
//   { type: 'circle', x, y, r, fill?, stroke?, strokeWidth? }         (x, y is the centre)

import { formatDayKey, resolveZone } from './homeTime.js';
import { bandOfValue, bandWord, clockText, minutesText, scoreLabel } from './sleepScoreText.js';
import {
  DRIFT_HINT, ESTIMATE_NOTE, chartModel, comparedWithText, contextChangedText, changeText, driftDomain, extremeRows, gapSummary,
  insufficientText, notReadyWords, periodTitle, plural, reportFigures, slotLabel, soFarText, spreadText, typicalText,
} from './reportFormat.js';

// ---- paper ----------------------------------------------------------------------------------------------------------------

export const PAPERS = Object.freeze({
  a4: { paper: 'a4', width: 595.28, height: 841.89 },
  letter: { paper: 'letter', width: 612, height: 792 },
});

// The regions that print on US Letter. The rest of the world prints on A4, so A4 is the default and this is the short list of the
// exceptions, not a list of countries that use A4. The four are those named when this was written (the United States, Canada, Mexico
// and the Philippines); other Letter-using countries (Chile and Colombia, for example) are not listed, and a person there gets A4, which
// prints fine on Letter paper with a slightly different margin. It is a convenience, not a rule: nothing else depends on the paper.
const LETTER_REGIONS = new Set(['US', 'CA', 'MX', 'PH']);

// 'letter' or 'a4' for a locale tag ('en-US', 'fr-CA', 'en'). The region is found with Intl.Locale(...).maximize(), so a tag with no
// region of its own ("en", "fr") is read as its LIKELY region ("en" -> US, "fr" -> FR), which is how a browser that reports a bare
// language still gets its paper. A tag the runtime cannot read, or a missing one, is A4 (never a throw: a PDF must not fail over paper).
export function paperForLocale(locale) {
  try {
    const region = new Intl.Locale(locale).maximize().region;
    return LETTER_REGIONS.has(region) ? 'letter' : 'a4';
  } catch {
    return 'a4';
  }
}

// ---- measuring text -------------------------------------------------------------------------------------------------------

// How wide a string is, in points. The real width needs the font, so reportPdf.js passes a measure built on the embedded Helvetica
// metrics; this fallback (the average Helvetica letter is about half the font size, a bold one a little more) is what a test and any
// caller without a font get, deterministic and close enough to wrap sensibly.
export const approxMeasure = (text, size, bold = false) => String(text).length * size * (bold ? 0.56 : 0.5);

// ---- the page model -------------------------------------------------------------------------------------------------------

const MARGIN = 44;
const FOOTER_H = 30;
const GRAY = { text: 0.05, soft: 0.38, rule: 0.78, hair: 0.88, band: 0.9, box: 0.965 };
// Print-safe greys for the score bands, darker is better. Four levels a person can tell apart on a grey-scale print, and each night
// ALSO says its band in words, so a photocopy that flattens two of them still reads correctly. The time-asleep bar (no scores) is one
// mid grey.
const BAND_GRAY = { great: 0.22, good: 0.42, fair: 0.62, low: 0.8 };
const TIME_GRAY = 0.5;

// THE BRAND COLOURS OF THE HEADER BAND, the only coloured ops in the file. Each is a value the app already uses (frontend/src/index.css),
// not a new one, and test/reportLayout.test.js reads index.css and fails if one drifts from it:
//   bar        --bar (#14142a), the app header and the logo tile's own ground, so the bar and the tile are one dark block.
//   rule       --accent-line by day (#5663d6), the periwinkle of the logo's crescent family.
//   title      --text-primary at night (#e8e2f7): the name and period, light on the dark bar.
//   sub        --text-secondary at night (#bcb3d5): the "Weekly sleep report" line.
//   wordmark   --accent-text at night (#a7b1ff): "Nightlight".
// Light on #14142a: the three text colours clear WCAG AA's 4.5:1 for small text (test/reportLayout.test.js computes each ratio).
// A colour here is a '#rrggbb' string; a number anywhere else in an op is a grey (see the op shapes above).
export const BRAND = Object.freeze({ bar: '#14142a', rule: '#5663d6', title: '#e8e2f7', sub: '#bcb3d5', wordmark: '#a7b1ff' });
// The header's logo tile, in points: the owner's size for the PDF (about the app header's 44 px tile at 1 pt = 1 px), and the footer's.
const LOGO_TILE = 44;
const LOGO_FOOT = 12;

// reportLayout(report, options) -> { title, page: { paper, width, height }, pages: [{ ops }] }.
//   childName   the name to print (not the id; never anything else about the household). Missing or blank prints "Sleep report" alone.
//   kind        'week' | 'month', the length shown. Falls back to the report's own `period.kind`.
//   locale      a BCP 47 tag (navigator.language): picks the paper and the footer date's format.
//   now         the instant the file is made, for the footer's date. Passed in so the model is a pure function of its inputs.
//   timeZone    the household's configured timezone, for that date.
//   measure     (text, size, bold) -> width in points; reportPdf.js passes the real font's. See approxMeasure.
export function buildReportPage(report, options = {}) {
  const { childName, locale, now = new Date(), timeZone, measure = approxMeasure } = options;
  // Whether the logo image could be loaded. reportPdf.js decides (it fetches the file); the model only lays out where it goes, and with
  // no logo every place it would have been is simply empty and the words move to the margin, so the PDF is complete without it.
  const logo = options.logo === true;
  const kind = (options.kind ?? report.period.kind) === 'month' ? 'month' : 'week';
  const paper = PAPERS[paperForLocale(locale)];
  const W = paper.width;
  const H = paper.height;
  const left = MARGIN;
  const right = W - MARGIN;
  const width = right - left;
  const limit = H - MARGIN - FOOTER_H;

  const name = String(childName ?? '').replace(/\s+/g, ' ').trim();
  const period = periodTitle(kind, report.period.from, report.period.to);
  const kindTitle = kind === 'month' ? 'Monthly sleep report' : 'Weekly sleep report';
  const title = `${name ? `${name} - ` : ''}${kindTitle} - ${period}`;

  // The running head of a continued page is ONE line, so a very long name is cut (with an ellipsis) rather than wrapped; the full name
  // is on the first page and in the file's title.
  const runningName = !name ? 'Sleep report' : (Array.from(name).length > 40 ? `${Array.from(name).slice(0, 39).join('')}…` : name);

  const pages = [];
  let ops;
  let y = 0;

  // ---- drawing primitives ----
  const newPage = () => {
    ops = [];
    pages.push({ ops });
    y = MARGIN;
    // A page after the first says whose report it is and which period, small, so a loose sheet is not anonymous.
    if (pages.length > 1) {
      ops.push({ type: 'text', x: left, y: y + 8, text: `${runningName}, ${period} (continued)`, size: 8.5, bold: false, gray: GRAY.soft });
      y += 24;
    }
  };
  // Start a new page unless `h` more points fit. A block that must stay in one piece (a row, a heading with its first rows) asks for its
  // whole height first.
  const need = (h) => { if (y + h > limit) newPage(); };
  const textOp = (text, x, baseline, size, { bold = false, gray = GRAY.text } = {}) => {
    ops.push({ type: 'text', x, y: baseline, text, size, bold, gray });
  };

  // Words wrapped to `maxWidth`: a word that does not fit on the line starts the next one; one that cannot fit on a line of its own
  // (a long unbroken name) is broken by letter, so it can never run off the page.
  const wrap = (text, size, bold, maxWidth) => {
    const lines = [];
    let line = '';
    const push = () => { if (line) lines.push(line); line = ''; };
    for (const word of String(text ?? '').split(/\s+/).filter(Boolean)) {
      const tryLine = line ? `${line} ${word}` : word;
      if (measure(tryLine, size, bold) <= maxWidth) { line = tryLine; continue; }
      push();
      if (measure(word, size, bold) <= maxWidth) { line = word; continue; }
      for (const ch of Array.from(word)) {
        if (line && measure(line + ch, size, bold) > maxWidth) push();
        line += ch;
      }
    }
    push();
    return lines;
  };
  const lineHeight = (size) => size * 1.35;
  // `wrap`, but at most `maxLines` lines: when the text needs more, the last kept line is cut letter by letter until it and an ellipsis
  // fit the width ('…' is in WinAnsi, so it prints).
  const clampLines = (text, size, bold, maxWidth, maxLines) => {
    const lines = wrap(text, size, bold, maxWidth);
    if (lines.length <= maxLines) return lines;
    const kept = lines.slice(0, maxLines);
    const letters = Array.from(kept[maxLines - 1]);
    while (letters.length && measure(`${letters.join('')}…`, size, bold) > maxWidth) letters.pop();
    kept[maxLines - 1] = `${letters.join('')}…`;
    return kept;
  };

  // A paragraph at the cursor; it may break across pages between lines. Returns nothing, moves `y`.
  const paragraph = (text, { size = 10, bold = false, gray = GRAY.text, x = left, maxWidth = width, after = 6 } = {}) => {
    for (const line of wrap(text, size, bold, maxWidth)) {
      need(lineHeight(size));
      textOp(line, x, y + size, size, { bold, gray });
      y += lineHeight(size);
    }
    y += after;
  };

  // A boxed note (the "so far" line, the camera-changed line): a light fill and a thin outline, so it stands out on a grey-scale print
  // by its frame and not by colour.
  const note = (text) => {
    const size = 9.5;
    const lines = wrap(text, size, false, width - 16);
    const h = lines.length * lineHeight(size) + 10;
    need(h + 6);
    ops.push({ type: 'rect', x: left, y, width, height: h, fill: GRAY.box, stroke: GRAY.rule, strokeWidth: 0.75 });
    lines.forEach((line, i) => textOp(line, left + 8, y + 5 + size + i * lineHeight(size), size));
    y += h + 8;
  };

  // A section heading. `keep` is how much of what follows must fit under it on this page, so a heading is never the last thing on one.
  const heading = (text, keep = 40) => {
    need(26 + keep);
    y += 6;
    textOp(text, left, y + 12, 12, { bold: true });
    y += 20;
  };

  // ---- first page: the branded header, whose report, which period ----
  newPage();
  // THE HEADER BAND (the one branded part of the page; the body below it is the same as it was before the logo). A full-width block in
  // the app's own header colour (`--bar`), the logo tile and the word "Nightlight" at its top, then the child's name and the period in
  // light text, closed by a thin accent rule. WHY ITS OWN COLOURS WHEN THE BODY IS GREY: the body is printed on a black-and-white
  // printer and read as a photocopy, so nothing there may depend on colour; the header carries only branding and every word in it is
  // also a word (name, kind, period), so a grey print loses the brand colour and nothing else. It is on page 1 ONLY: a continuation
  // page keeps its one-line running head, so a long month is not three posters.
  const bandTop = 22;
  const textX = logo ? left + LOGO_TILE + 12 : left; // no logo (it could not be loaded): the words simply start at the margin
  if (logo) ops.push({ type: 'image', name: 'logo', x: left, y: bandTop, size: LOGO_TILE, radius: LOGO_TILE * 0.25 });
  textOp('Nightlight', textX, bandTop + 19, 15, { bold: true, gray: BRAND.wordmark });
  textOp(kindTitle, textX, bandTop + 36, 10, { gray: BRAND.sub });
  y = bandTop + LOGO_TILE + 14;
  // ⚠️ THE TITLE BLOCK IS BOUNDED, NOT PAGINATED. It is drawn before any page-break check, so unbounded text would run off the foot of
  // the first page: a 1,000-character name wrapped to about 40 lines of 26 points put the period at y=801 on a 792-point Letter page.
  // Each of the two is cut to at most two lines of the real width (`measure`, the embedded font's own metrics in the PDF) with an
  // ellipsis on the last, so the block is never more than about 120 points tall whatever the name or the locale's period text. The
  // full name is still in the file's title.
  if (name) {
    for (const line of clampLines(name, 20, true, width, 2)) {
      textOp(line, left, y + 20, 20, { bold: true, gray: BRAND.title });
      y += 26;
    }
  }
  for (const line of clampLines(period, 14, true, width, 2)) {
    textOp(line, left, y + 14, 14, { bold: true, gray: BRAND.title });
    y += 19;
  }
  y += 12;
  // The band is drawn first in the page's op list (unshift) because its height is only known now, and a later op would paint over it.
  ops.unshift({ type: 'rect', x: 0, y: 0, width: W, height: y, fill: BRAND.bar });
  ops.push({ type: 'rect', x: 0, y, width: W, height: 3, fill: BRAND.rule });
  y += 3 + 14;

  // ---- notices ----
  const figures = reportFigures(report);
  const soFar = soFarText(report, kind, figures);
  if (soFar) note(soFar);
  if (figures.contextChanged) note(contextChangedText(kind));

  // ---- a typical night ----
  const { counted } = figures;
  if (figures.insufficient) {
    heading('Not enough nights yet');
    paragraph(insufficientText(kind, figures));
  } else {
    heading('A typical night', 70);
    // Three columns: the figure, its typical value, and how it changed since the period before (in words).
    const colValue = left + 150;
    const colChange = left + 310;
    need(20);
    textOp('Figure', left, y + 9, 8.5, { gray: GRAY.soft });
    textOp('Typical', colValue, y + 9, 8.5, { gray: GRAY.soft });
    textOp('Change', colChange, y + 9, 8.5, { gray: GRAY.soft });
    y += 16;
    for (const { spec, figure, comparison } of figures.tiles) {
      const text = figure?.ready ? typicalText(spec.key, figure.value) : null;
      if (text === null) {
        // Not ready: the words, never a dash or a zero, across the value and change columns.
        const lines = wrap(notReadyWords(figure, counted), 10, false, right - colValue);
        const h = Math.max(22, lines.length * lineHeight(10) + 8);
        need(h);
        textOp(spec.label, left, y + 15, 10);
        lines.forEach((line, i) => textOp(line, colValue, y + 15 + i * lineHeight(10), 10, { gray: GRAY.soft }));
        y += h;
        ops.push({ type: 'line', x1: left, y1: y, x2: right, y2: y, width: 0.5, gray: GRAY.hair });
        continue;
      }
      const band = spec.key === 'score' ? bandOfValue(figure.value) : null;
      const bandText = band ? bandWord({ band }) : null;
      const value = [text, spec.unit, bandText].filter(Boolean).join(' ');
      const spread = spec.change === 'clock' ? spreadText(figure.spread) : null;
      const change = changeText(spec.change, comparison).text;
      const changeLines = wrap(change, 10, false, right - colChange);
      const spreadLines = spread ? wrap(spread, 8.5, false, right - colValue) : [];
      const h = Math.max(22, 8 + Math.max(changeLines.length * lineHeight(10), lineHeight(10) + spreadLines.length * lineHeight(8.5)));
      need(h);
      textOp(spec.label, left, y + 15, 10);
      textOp(value, colValue, y + 15, 10, { bold: true });
      spreadLines.forEach((line, i) => textOp(line, colValue, y + 15 + (i + 1) * lineHeight(8.5), 8.5, { gray: GRAY.soft }));
      changeLines.forEach((line, i) => textOp(line, colChange, y + 15 + i * lineHeight(10), 10));
      y += h;
      ops.push({ type: 'line', x1: left, y1: y, x2: right, y2: y, width: 0.5, gray: GRAY.hair });
    }
    y += 4;
    paragraph(comparedWithText(report, kind), { size: 8.5, gray: GRAY.soft, after: 8 });

    // The two ends of the period, in the same columns.
    for (const { night, label, value } of extremeRows(report.summary)) {
      need(22);
      textOp(label, left, y + 15, 10);
      textOp(value, colValue, y + 15, 10, { bold: true });
      textOp(formatDayKey(night.date, { weekday: 'short', day: 'numeric', month: 'short' }), colChange, y + 15, 10);
      y += 22;
      ops.push({ type: 'line', x1: left, y1: y, x2: right, y2: y, width: 0.5, gray: GRAY.hair });
    }
    y += 6;
  }

  // ---- night by night ----
  const model = chartModel(report);
  heading('Night by night', 3 * 17);
  paragraph(
    `${model.mode === 'score' ? 'Bar length is the sleep score, and each night says its band in words.' : 'Bar length is the time asleep.'}`
    + ' An empty dashed mark is a night that did not count.',
    { size: 8.5, gray: GRAY.soft },
  );
  const colTrack = left + 104;
  const trackW = 170;
  const colText = colTrack + trackW + 10;
  const ROW = 17;
  for (const slot of model.slots) {
    const f = slot.figures;
    let words;
    if (slot.kind === 'gap') {
      words = slot.words;
    } else {
      const parts = [];
      if (slot.kind === 'stub') parts.push(slot.words);
      if (f.score !== null) parts.push(scoreLabel({ score: f.score, band: slot.band }));
      if (f.asleep !== null) parts.push(`${model.mode === 'score' ? 'asleep ' : ''}${minutesText(f.asleep)}`);
      if (f.wakes !== null) parts.push(plural(Math.round(f.wakes * 10) / 10, 'wake-up', 'wake-ups'));
      words = parts.join(', ');
    }
    const lines = wrap(words, 9, false, right - colText);
    const h = Math.max(ROW, lines.length * lineHeight(9) + 5);
    need(h);
    textOp(formatDayKey(slot.date, { weekday: 'short', day: 'numeric', month: 'short' }), left, y + 12, 9);
    if (slot.kind === 'bar') {
      const gray = slot.band ? BAND_GRAY[slot.band] ?? TIME_GRAY : TIME_GRAY;
      ops.push({ type: 'rect', x: colTrack, y: y + 3, width: Math.max(2, (slot.pct / 100) * trackW), height: 10, fill: gray, stroke: GRAY.text, strokeWidth: 0.5 });
    } else if (slot.kind === 'stub') {
      // A counted night without the figure the chart measures: a hollow stub, a night that happened but has no length to claim.
      ops.push({ type: 'rect', x: colTrack, y: y + 3, width: 10, height: 10, stroke: GRAY.text, strokeWidth: 0.75 });
    } else {
      ops.push({ type: 'line', x1: colTrack, y1: y + 8, x2: colTrack + trackW * 0.5, y2: y + 8, width: 1, gray: GRAY.soft, dash: [3, 3] });
    }
    lines.forEach((line, i) => textOp(line, colText, y + 12 + i * lineHeight(9), 9, { gray: slot.kind === 'gap' ? GRAY.soft : GRAY.text }));
    y += h;
  }
  const gaps = gapSummary(model.slots);
  if (gaps) { y += 2; paragraph(gaps, { size: 8.5, gray: GRAY.soft, after: 4 }); }

  // ---- fell asleep and got up ----
  const { nights } = report;
  const has = (field) => nights.some((n) => Number.isFinite(n[field]));
  if (has('onset_clock') || has('wake_clock')) {
    // Keep with the heading its hint and the first chart (about 160 points), so the heading is never left alone at the foot of a page.
    heading('Fell asleep and got up', 190);
    paragraph(DRIFT_HINT, { size: 8.5, gray: GRAY.soft });
    for (const chart of [
      { title: 'Fell asleep', field: 'onset_clock', figure: report.summary.onset_clock },
      { title: 'Got up', field: 'wake_clock', figure: report.summary.wake_clock },
    ]) {
      const dots = nights.map((n, i) => ({ i, value: n[chart.field] })).filter((p) => Number.isFinite(p.value));
      const typical = chart.figure?.ready && Number.isFinite(chart.figure.value) ? chart.figure : null;
      const domain = driftDomain(dots.map((p) => p.value), typical);
      if (!domain) continue;
      const plotH = 96;
      const axisH = kind === 'month' ? 14 : 24;
      need(16 + 12 + plotH + axisH + 8);
      textOp(chart.title, left, y + 10, 10, { bold: true });
      y += 14;
      const spread = typical ? spreadText(typical.spread) : null;
      const desc = typical
        ? `Typical time ${clockText(typical.value)}${spread ? `, ${spread}` : ''}. ${plural(dots.length, 'night', 'nights')} shown.`
        : `${plural(dots.length, 'night', 'nights')} shown. Too few nights for a typical time.`;
      textOp(desc, left, y + 8.5, 8.5, { gray: GRAY.soft });
      y += 12;
      const px = left + 54;
      const plotW = right - px;
      const top = y + 4;
      const yOf = (v) => top + ((domain.hi - v) / (domain.hi - domain.lo)) * plotH;
      const xOf = (i) => px + ((i + 0.5) * plotW) / nights.length;
      const halfSpread = typical && Number.isFinite(typical.spread) ? typical.spread / 2 : 0;
      for (const t of domain.ticks) {
        ops.push({ type: 'line', x1: px, y1: yOf(t), x2: right, y2: yOf(t), width: 0.5, gray: GRAY.hair });
        const label = clockText(t) ?? '';
        textOp(label, px - 6 - measure(label, 8), yOf(t) + 3, 8, { gray: GRAY.soft });
      }
      if (typical && halfSpread > 0) {
        ops.push({ type: 'rect', x: px, y: yOf(typical.value + halfSpread), width: plotW, height: yOf(typical.value - halfSpread) - yOf(typical.value + halfSpread), fill: GRAY.band });
      }
      if (typical) ops.push({ type: 'line', x1: px, y1: yOf(typical.value), x2: right, y2: yOf(typical.value), width: 1, gray: GRAY.text, dash: [4, 3] });
      for (const p of dots) ops.push({ type: 'circle', x: xOf(p.i), y: yOf(p.value), r: 3.2, fill: GRAY.soft, stroke: GRAY.text, strokeWidth: 0.75 });
      // The dates under the plot, the same labels the bars carry (a week: weekday and day; a month: the 1st and every fifth day).
      nights.forEach((n, i) => {
        const label = slotLabel(kind, n.date, i);
        if (!label) return;
        textOp(label.top, xOf(i) - measure(label.top, 7) / 2, top + plotH + 10, 7, { gray: GRAY.soft });
        if (label.bottom) textOp(label.bottom, xOf(i) - measure(label.bottom, 7) / 2, top + plotH + 19, 7, { gray: GRAY.soft });
      });
      y = top + plotH + axisH + 6;
    }
  }

  // ---- the one-line caveat ----
  y += 4;
  paragraph(ESTIMATE_NOTE, { size: 8.5, gray: GRAY.soft, after: 0 });

  // ---- footers, last, because only now is the page count known ----
  const generated = generatedDate(now, locale, timeZone);
  pages.forEach((page, i) => {
    const base = H - MARGIN;
    page.ops.push({ type: 'line', x1: left, y1: base - 14, x2: right, y2: base - 14, width: 0.5, gray: GRAY.rule });
    // The small logo and the word "Nightlight" at the left of every page, then the existing sentence (the date and "not a safety
    // device" are unchanged). The logo is 12 points, bottom edge on the footer's own foot, so it clears the rule above it.
    let footX = left;
    if (logo) { page.ops.push({ type: 'image', name: 'logo', x: left, y: base - LOGO_FOOT, size: LOGO_FOOT, radius: LOGO_FOOT * 0.25 }); footX += LOGO_FOOT + 5; }
    page.ops.push({ type: 'text', x: footX, y: base - 3, text: 'Nightlight', size: 8, bold: true, gray: GRAY.text });
    footX += measure('Nightlight', 8, true) + 8;
    page.ops.push({ type: 'text', x: footX, y: base - 3, text: `Generated ${generated}. Nightlight is not a safety device.`, size: 8, bold: false, gray: GRAY.soft });
    const pageText = `Page ${i + 1} of ${pages.length}`;
    page.ops.push({ type: 'text', x: right - measure(pageText, 8), y: base - 3, text: pageText, size: 8, bold: false, gray: GRAY.soft });
  });

  return { title, page: { paper: paper.paper, width: W, height: H }, pages };
}

// The footer's date in the household's own timezone and the viewer's own format ("29 Nov 2026"). A locale or zone the runtime cannot
// use falls back (the home zone to UTC, the format to the runtime's default) rather than failing the whole file over a footer.
export function generatedDate(now, locale, timeZone) {
  const opts = { day: 'numeric', month: 'short', year: 'numeric', timeZone: resolveZone(timeZone) };
  try {
    return new Intl.DateTimeFormat(locale || [], opts).format(now);
  } catch {
    return new Intl.DateTimeFormat([], opts).format(now);
  }
}
