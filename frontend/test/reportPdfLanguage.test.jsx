// WHICH LANGUAGE THE PDF IS IN, AND WHETHER IT FITS AND PRINTS (issue #1282, translations phase 7).
//
// The weekly and monthly report's PDF is drawn with the standard Helvetica, which can print only the WinAnsi characters. So a language is
// registered with a `pdf` flag (locales/languages.json): `true` means every letter of its report phrases is in WinAnsi and the PDF is made
// in it; `false` means it is not, and the PDF is made in English with a note. Three things can go wrong silently, and each is a test here:
//
//   (a) THE FLAG IS IGNORED OR HALF-APPLIED: a `pdf: false` language must give an ALL-English file (words AND month and weekday names),
//       with the note beside the save's own note; a `pdf: true` one the page's own words and dates. A French heading over English
//       sentences is the failure this guards. Run with the real page and the real French draft, and the page model the page's call builds.
//   (b) A LETTER HELVETICA CANNOT PRINT IN A LANGUAGE MARKED `pdf: true`: it would come out as '?'. For every registered language marked
//       true, every report phrase and every page the report cases make is passed through toWinAnsi and nothing may be replaced. A hostile
//       stub (a Polish letter in one phrase) proves the guard fails when it should: a guard that only ever passes proves nothing.
//   (c) A LANGUAGE THAT IS LONGER THAN ENGLISH (French is about a fifth longer, German more) RUNNING OFF THE PAGE OR INTO THE PAGE NUMBER:
//       a stub language whose every phrase is 1.6 times as long as English must still keep every text op inside the right margin, the
//       footer's three parts apart, and the body clear of a footer that moved above the rule.
//
// NOT HERE: how the PDF looks (a real viewer; the release checklist), the English layout (reportEnglishFrozen.test.jsx), the words'
// quality (a French draft), a right-to-left language (none is registered).
import { describe, test, expect, vi, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { Routes, Route } from 'react-router-dom';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { renderAs, ADMIN } from './helpers/render.jsx';
import SleepReport from '../src/pages/SleepReport.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { api } from '../src/lib/api.js';
import { createTranslator, ENGLISH, REGISTRY, loadMessages } from '../src/lib/i18n.js';
import { displayLocale } from '../src/lib/displayLocale.js';
import { reportPdfBytes, toWinAnsi } from '../src/lib/reportPdf.js';
import { saveBlobDownload } from '../src/lib/saveBlobDownload.js';
import { buildReportPage } from '../src/lib/reportLayout.js';
import FRENCH from '../src/locales/fr.json';
import { REPORT_CASES, NOW, TIME_ZONE, withBrowserLocale, plain } from './fixtures/reportEnglishCases.js';
import { weekReport } from './helpers/reportFixtures.js';

// The page's call into the PDF is a spy: what is tested is WHAT IT ASKS FOR (the translator and the display), then the page model that
// call would build is made for real, and the bytes are made for real in reportPdf.test.js. (The spy is the real module's name, so the
// page's dynamic import gets it.)
vi.mock('../src/lib/reportPdf.js', async (importOriginal) => ({ ...(await importOriginal()), reportPdfBytes: vi.fn() }));
vi.mock('../src/lib/saveBlobDownload.js', async (importOriginal) => ({ ...(await importOriginal()), saveBlobDownload: vi.fn() }));

afterEach(() => { vi.restoreAllMocks(); vi.mocked(reportPdfBytes).mockReset(); vi.mocked(saveBlobDownload).mockReset(); });

const KID = { id: 'kid-1', name: 'Child B' };
const FR_ADMIN = { ...ADMIN, language: 'fr' };
const PAGE = <Routes><Route path="/children/:id/reports" element={<SleepReport />} /></Routes>;
const memoryStorage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const withRegistry = (frPdf) => REGISTRY.map((e) => (e.code === 'fr' ? (frPdf === undefined ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'pdf')) : { ...e, pdf: frPdf }) : e));

// The week report page, in the real French draft, with French's `pdf` flag set to `frPdf` in the registry. Returns what the page handed
// the PDF and what it said on screen after the save.
async function download(frPdf, saveNote = '') {
  vi.spyOn(api, 'get').mockResolvedValue(weekReport());
  vi.mocked(reportPdfBytes).mockResolvedValue(new Uint8Array([37, 80, 68, 70]));
  vi.mocked(saveBlobDownload).mockResolvedValue(saveNote);
  const files = { '../locales/fr.json': async () => ({ default: FRENCH }) };
  const { user } = renderAs(FR_ADMIN, (
    <I18nProvider registry={withRegistry(frPdf)} files={files} storage={memoryStorage()} browser={['fr']}>{PAGE}</I18nProvider>
  ), { kids: [KID], route: '/children/kid-1/reports' });
  const button = await screen.findByRole('button', { name: 'Télécharger le PDF' });
  await waitFor(() => expect(button).toBeEnabled());
  await user.click(button);
  await waitFor(() => expect(saveBlobDownload).toHaveBeenCalled());
  const [report, options] = vi.mocked(reportPdfBytes).mock.calls[0];
  return { report, options };
}

const textsOf = (model) => model.pages.flatMap((p) => p.ops.filter((o) => o.type === 'text').map((o) => plain(o.text))).join(' ').replace(/\s+/g, ' ');
const pageFor = ({ report, options }) => withBrowserLocale('en-GB', () => buildReportPage(report, { ...options, locale: 'en-GB', now: NOW, timeZone: TIME_ZONE }));

describe('(a) ★ the registry\'s `pdf` flag decides the language of the file', () => {
  test('precondition: French is registered, partial, and ships with `pdf: true` (so the tests below change it on purpose)', () => {
    const fr = REGISTRY.find((e) => e.code === 'fr');
    expect(fr).toBeTruthy();
    expect(fr.pdf).toBe(true);
  });

  test('★ `pdf: true`: the file is asked for with the page\'s own French words and French dates', async () => {
    const call = await download(true);
    expect(call.options.t('report.pdf.sleepReport')).toBe('Rapport de sommeil');
    expect(call.options.display.locale).toMatch(/^fr/);
    const text = textsOf(pageFor(call));
    expect(text).toContain('Rapport de sommeil hebdomadaire');
    expect(text).toContain('n’est pas un dispositif de sécurité');
    expect(text).toMatch(/\bnov\./); // a French month name in the footer date, so the display is in use, not just the words
    // And NO note that the file is in English: the file is in the language the person reads.
    expect(screen.queryByText(/anglais/)).toBeNull();
  });

  test.each([['false', false], ['absent (a registry written before the flag existed)', undefined]])('★ `pdf` %s: the file is asked for ENTIRELY in English, words and month names, and the page says so beside the save\'s note', async (_name, flag) => {
    const call = await download(flag, 'Saved. Look in your Downloads folder.');
    expect(call.options.t('report.pdf.sleepReport')).toBe('Sleep report');
    expect(call.options.display.locale).toBe('en');
    const text = textsOf(pageFor(call));
    expect(text).toContain('Weekly sleep report');
    expect(text).toContain('Nightlight is not a safety device');
    expect(text).toMatch(/\bNov\b/); // the English month name, not "nov." and not whatever the browser is
    // Not one French phrase of the report, anywhere in the file (a mixture is the failure).
    for (const key of Object.keys(FRENCH).filter((k) => k.startsWith('report.') && typeof FRENCH[k] === 'string' && !/[{}]/.test(FRENCH[k]) && FRENCH[k].split(' ').length >= 3)) {
      expect(text, key).not.toContain(FRENCH[key]);
    }
    expect(text).not.toMatch(/Rapport|nuit |sommeil/);
    // The note is in the APP's language (French), and it sits BESIDE the phone app's own save note, never instead of it.
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Saved. Look in your Downloads folder.');
    expect(status).toHaveTextContent(FRENCH['sleepReport.pdf.englishOnly']);
  });

  test('`pdf: false` keeps the person\'s own clock: only the language of the NAMES is forced to English', async () => {
    const call = await download(false);
    expect(call.options.display).toHaveProperty('hourCycle');
    expect(call.options.display.hourCycle).toBe(displayLocale('fr').hourCycle);
  });

  test('a save that fails shows the save\'s own error and NOT the English note (the file was not saved)', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(weekReport());
    vi.mocked(reportPdfBytes).mockResolvedValue(new Uint8Array([37, 80]));
    vi.mocked(saveBlobDownload).mockRejectedValue(new Error('Disk full'));
    const files = { '../locales/fr.json': async () => ({ default: FRENCH }) };
    const { user } = renderAs(FR_ADMIN, (
      <I18nProvider registry={withRegistry(false)} files={files} storage={memoryStorage()} browser={['fr']}>{PAGE}</I18nProvider>
    ), { kids: [KID], route: '/children/kid-1/reports' });
    const button = await screen.findByRole('button', { name: 'Télécharger le PDF' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Disk full');
    expect(screen.queryByText(FRENCH['sleepReport.pdf.englishOnly'])).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// (b) every language marked `pdf: true` can be printed by Helvetica

const PDF_LANGUAGES = REGISTRY.filter((e) => e.pdf === true).map((e) => e.code);
// The keys outside `report.*` that the PDF also prints: the "not enough nights" heading phrase and the drift charts' description lines.
const PDF_SHARED = (messages) => Object.keys(messages).filter((k) => k === 'sleepReport.notEnough' || k.startsWith('reportCharts.drift.desc'));
const phrasesOf = (value) => (typeof value === 'string' ? [value] : Object.values(value ?? {}));

// What the guard does, as one function so the hostile stub goes through exactly the same code: every phrase of the language's report words,
// and every text of every report case's page in that language, with the characters toWinAnsi had to replace.
function lostCharacters(messages, language) {
  const lost = [];
  const t = createTranslator(messages, { language });
  const display = displayLocale(language, { languages: [language], hourCycle: 'h23' });
  const keys = [...Object.keys(messages).filter((k) => k.startsWith('report.')), ...PDF_SHARED(messages)];
  for (const key of keys) for (const phrase of phrasesOf(messages[key])) toWinAnsi(phrase, lost);
  for (const c of Object.values(REPORT_CASES)) {
    const model = withBrowserLocale('en-GB', () => buildReportPage(c.report, { childName: c.childName, kind: c.kind, locale: 'en-GB', now: NOW, timeZone: TIME_ZONE, t, display }));
    toWinAnsi(model.title, lost);
    for (const op of model.pages.flatMap((p) => p.ops)) if (op.type === 'text') toWinAnsi(op.text, lost);
  }
  return [...new Set(lost)];
}

describe('(b) ★ every language the registry marks `pdf: true` can be printed in WinAnsi', () => {
  test('precondition: the guard has languages to run on (English and French at least)', () => {
    expect(PDF_LANGUAGES).toEqual(expect.arrayContaining(['en', 'fr']));
  });

  test.each(PDF_LANGUAGES)('★ %s: no phrase of the report, and no page of any report case, has a letter Helvetica cannot print', async (code) => {
    // The registry's own word file as the app loads it (loadMessages answers English if the file is missing, which the line below catches).
    const messages = code === 'en' ? ENGLISH : (await loadMessages(code)).messages;
    expect(Object.keys(messages).filter((k) => k.startsWith('report.')).length).toBeGreaterThan(50);
    expect(lostCharacters(messages, code)).toEqual([]);
  });

  test('★ the guard is not vacuous: one Polish letter in one phrase, and one character from another script in another, are found', () => {
    const hostile = { ...FRENCH, 'report.tile.score': 'Wynik snu ł', 'report.stub.noScore': { one: '睡眠', other: '睡眠' } };
    const lost = lostCharacters(hostile, 'fr');
    expect(lost).toEqual(expect.arrayContaining(['ł', '睡', '眠']));
    // And the French phrase in the plural form of a key, not only the plain strings, is looked at.
    const plural = { ...FRENCH, 'report.count.points': { one: '{count} ł', many: '{count} ł', other: '{count} ł' } };
    expect(lostCharacters(plural, 'fr')).toEqual(['ł']);
  });

  test('the two characters a locale puts between things (the narrow no-break space, the thin space) are not "lost": they become spaces', () => {
    const lost = [];
    expect(toWinAnsi('7:30 PM 2 – 3', lost)).toBe('7:30 PM 2 – 3');
    expect(lost).toEqual([]);
  });

  test('a `?` that was already in the text is not reported as lost', () => {
    const lost = [];
    toWinAnsi('Why?', lost);
    expect(lost).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// (c) a language longer than English still fits

// A stub language whose every phrase is `factor` times as long as the English one: the words of the phrase, repeated and cut to that many
// times the word count (never fewer than one more word), placeholders kept as the words they are. It is longer in every phrase at once,
// which is worse than any one real language (French is about a fifth longer than English, German a little more).
function longer(factor) {
  const stretch = (phrase) => {
    const words = String(phrase).split(' ');
    const n = Math.max(words.length + 1, Math.ceil(words.length * factor));
    return Array.from({ length: n }, (_, i) => words[i % words.length]).join(' ');
  };
  return Object.fromEntries(Object.entries(ENGLISH).map(([k, v]) => [
    k,
    typeof v === 'string' ? stretch(v) : Object.fromEntries(Object.entries(v).map(([c, s]) => [c, stretch(s)])),
  ]));
}

const MARGIN = 44; // reportLayout.js MARGIN: the page's own margin; stated here on purpose so a change to it is a visible decision
// The real Helvetica's widths, as reportPdfBytes measures (the sanitised text in the embedded font).
async function measureOf() {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return (text, size, isBold) => (isBold ? bold : regular).widthOfTextAtSize(toWinAnsi(text), size);
}
const buildWith = (c, measure, t) => withBrowserLocale('en-GB', () => buildReportPage(c.report, {
  childName: c.childName, kind: c.kind, locale: 'en-GB', now: NOW, timeZone: TIME_ZONE, measure, t,
}));

describe.each([[1.6], [3]])('(c) ★ a language %s times as long as English still fits the page', (factor) => {
  const STUB = createTranslator(longer(factor));

  test('precondition: the stub really is longer (in every report phrase)', () => {
    const keys = Object.keys(ENGLISH).filter((k) => k.startsWith('report.') && typeof ENGLISH[k] === 'string' && ENGLISH[k].split(' ').length >= 3);
    expect(keys.length).toBeGreaterThan(10);
    for (const key of keys) expect(STUB(key).length, key).toBeGreaterThan(ENGLISH[key].length * (factor > 2 ? 2 : 1.3));
  });

  test.each(Object.keys(REPORT_CASES))('★ "%s": every text stays inside the right margin, on every page', async (name) => {
    const measure = await measureOf();
    const model = buildWith(REPORT_CASES[name], measure, STUB);
    const right = model.page.width - MARGIN;
    const over = [];
    for (const [i, page] of model.pages.entries()) {
      for (const op of page.ops) {
        if (op.type === 'text' && op.x + measure(op.text, op.size, op.bold) > right + 0.001) over.push(`page ${i + 1}: ${op.text.slice(0, 60)}`);
      }
    }
    expect(over).toEqual([]);
  });
});

// The footer: its three parts on one line when the sentence fits, the sentence above the rule (and the body stopping short of it) when not.
describe('(c) ★ the footer of a long language', () => {
  // The sentence above the rule, found by its spacing: the last baseline 4 points over the rule, each earlier one 10.8 above the next.
  const footerLines = (texts, base) => {
    const found = [];
    for (let y = base - 14 - 4; ; y -= 10.8) {
      const hit = texts.find((o) => o.size === 8 && !o.bold && o.x === MARGIN && Math.abs(o.y - y) < 0.01);
      if (!hit) return found;
      found.push(hit);
    }
  };

  // Swept over several lengths: the body is only at risk where a page happens to end near the footer's sentence, and each length moves
  // that point (a sentence of two lines lowers the body less than one of three, and a page ends near it only by luck: the sweep is the luck,
  // and with it a body that is not lowered fails). From English to four times its length, 1 to 4 in steps of 0.2: past that the page
  // number itself ("Page 3 of 9") would run into the word "Nightlight", and that is no longer a language.
  const SWEEP = Array.from({ length: Math.round((4 - 1) / 0.2) + 1 }, (_, i) => Math.round((1 + i * 0.2) * 10) / 10);

  test.each(Object.keys(REPORT_CASES))('★ "%s": the three parts do not overlap and the body stays clear of a sentence moved above the rule', async (name) => {
    const measure = await measureOf();
    for (const factor of SWEEP) {
      const model = buildWith(REPORT_CASES[name], measure, createTranslator(longer(factor)));
      const base = model.page.height - MARGIN;
      for (const [i, page] of model.pages.entries()) {
        const where = `x${factor}, page ${i + 1}`;
        const texts = page.ops.filter((o) => o.type === 'text');
        // The footer line: the word, the sentence (when it fits inline) and the page number, all on one baseline.
        const line = texts.filter((o) => Math.abs(o.y - (base - 3)) < 0.01).sort((a, b) => a.x - b.x);
        expect(line.length, `${where} footer`).toBeGreaterThanOrEqual(2);
        for (let k = 1; k < line.length; k += 1) {
          expect(line[k].x, `${where}: "${line[k].text.slice(0, 30)}" starts after "${line[k - 1].text.slice(0, 30)}" ends`)
            .toBeGreaterThanOrEqual(line[k - 1].x + measure(line[k - 1].text, line[k - 1].size, line[k - 1].bold) - 0.001);
        }
        const above = footerLines(texts, base);
        if (above.length) {
          const top = Math.min(...above.map((o) => o.y)) - 8;
          const body = texts.filter((o) => !above.includes(o) && o.y <= base - 14);
          expect(Math.max(...body.map((o) => o.y)), `${where} body above the footer's sentence`).toBeLessThanOrEqual(top);
        }
      }
    }
  });

  test('★ English keeps the sentence on its line, and a language three times as long moves it above the rule (so the test above ran both branches)', async () => {
    const measure = await measureOf();
    const moved = (t) => {
      const model = buildWith(REPORT_CASES.week, measure, t);
      return footerLines(model.pages[0].ops.filter((o) => o.type === 'text'), model.page.height - MARGIN).length > 0;
    };
    expect(moved(createTranslator(ENGLISH))).toBe(false);
    expect(moved(createTranslator(longer(1.6)))).toBe(false); // a short sentence still fits at 1.6 times, which is why the fit tests run at 3 too
    expect(moved(createTranslator(longer(3)))).toBe(true);
  });
});
