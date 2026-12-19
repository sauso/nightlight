// Translations phase 3c (issue #1282): decimal numbers and file sizes follow the app language (lib/numberWords.js).
//
// THE INVARIANT, and the test that fails without it: English prints exactly what it printed before. `formatDecimal` returns the
// `toFixed` string untouched for English, and `bytesText` reproduces the two old `fmtBytes` copies and the ESPHome `mb`, typed out
// below as the thing the new code must equal ("English is byte-identical").
//
// THE SECOND INVARIANT: a display change must not move a REPORTED figure. In French the digits are still the ones `toFixed` gives and
// only the decimal separator differs, proved over a grid including the cases where `Intl.NumberFormat` would round differently
// ("the digits are toFixed's"). `(1.005).toFixed(2)` is "1.00" and Intl says "1.01"; a restlessness figure or a temperature must
// not change with the language.
//
// THE OTHER HALF, French: "1,20 Go", "5 Mo", "12 Ko" (a no-break space before the unit), "21,5°C".
//
// NOT TESTED: every screen that calls these helpers. Rendered in French here: the clip list's sizes, the recording settings' storage
// card, the room climate card's temperatures and the score sheet's restlessness figure; the plain functions (`readingParts`,
// `cameraReadingParts`, the score detail text) are called with a French display. The wiring of the rest (the sleep detail page's climate
// track, tooltip and insights, the ESPHome entity value and export estimate, the detection settings' dB figures, the Nightlight Camera
// readings, the room climate setting and its sensor list, the recording settings' delete question, the protected rows of the clip list
// and the tile's chips in place) was
// edited by the same mechanical change and is READ, not rendered: a call that dropped `display` there would pass every test and print a
// decimal point under French.
import { describe, test, expect, vi, afterEach } from 'vitest';
import { waitFor } from '@testing-library/react';
import { renderAs, ADMIN } from './helpers/render.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { DEVICE_LANGUAGE_KEY, createTranslator } from '../src/lib/i18n.js';
import { displayLocale, ENGLISH_DISPLAY } from '../src/lib/displayLocale.js';
import { formatDecimal, formatNumberText, bytesText, megabytesText } from '../src/lib/numberWords.js';
import { readingParts, cameraReadingParts } from '../src/components/CameraTile.jsx';
import { componentDetail } from '../src/lib/sleepScoreText.js';
import { api } from '../src/lib/api.js';
import ClipManagement from '../src/pages/ClipManagement.jsx';
import SettingsRecording from '../src/pages/SettingsRecording.jsx';
import SensorHistoryCard from '../src/components/SensorHistoryCard.jsx';
import SleepScoreCard from '../src/components/SleepScoreCard.jsx';
import FR from '../src/locales/fr.json';

afterEach(() => vi.restoreAllMocks());

const NB = ' ';
const fr = createTranslator(FR, { language: 'fr' });
const FRENCH = displayLocale('fr', { languages: ['en-US'], hourCycle: 'h23' });

function frenchProvider() {
  const data = new Map([[DEVICE_LANGUAGE_KEY, 'fr']]);
  const storage = { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
  return ({ children }) => <I18nProvider storage={storage} browser={['en-US']}>{children}</I18nProvider>;
}
const FR_USER = { ...ADMIN, language: 'fr' };

const GRID = [0, 0.04, 0.05, 0.1, 0.5, 1, 1.005, 1.15, 1.25, 2.5, 2.675, 10.45, 21.55, 99.99, 1234.5, -0.04, -1.5, -21.55, 1e-7];

describe('#1282 phase 3c: decimal numbers and sizes', () => {
  test('★ English is byte-identical: formatDecimal is toFixed, with no provider, the English display or none at all', () => {
    for (const v of GRID) {
      for (const d of [0, 1, 2]) {
        expect(formatDecimal(v, d, ENGLISH_DISPLAY), `${v}/${d}`).toBe(v.toFixed(d));
        expect(formatDecimal(v, d), `${v}/${d} (no display)`).toBe(v.toFixed(d));
        expect(formatDecimal(v, d, null), `${v}/${d} (null display)`).toBe(v.toFixed(d));
      }
    }
    // A language the runtime cannot format is English too (displayLocale returns the English display for it).
    expect(formatDecimal(21.5, 1, displayLocale('zz-not-a-language'))).toBe('21.5');
  });

  test('★ formatNumberText keeps the precision it was given: English is String(), French swaps only the point', () => {
    for (const v of [0, 2, 1.4, 21.45, 48.2, -3.5, 1e-7, 123456.789]) {
      expect(formatNumberText(v), String(v)).toBe(String(v));
      expect(formatNumberText(v, ENGLISH_DISPLAY)).toBe(String(v));
      expect(formatNumberText(v, FRENCH)).toBe(String(v).replace('.', ','));
    }
    expect(formatNumberText(2, FRENCH)).toBe('2');
    // A display with no locale at all is English, never the browser's own default (a stray `{}` must not pick a separator).
    expect(formatNumberText(21.5, {})).toBe('21.5');
    expect(formatDecimal(21.5, 1, {})).toBe('21.5');
    // A malformed locale string and an array that joins to the same text are different inputs: the first must not poison the second.
    expect(formatDecimal(21.5, 1, { locale: 'fr,en' })).toBe('21.5');
    expect(formatDecimal(21.5, 1, { locale: ['fr', 'en'] })).toBe('21,5');
  });

  test('★ the digits are toFixed\'s: French changes the decimal separator and NOTHING else', () => {
    for (const v of GRID) {
      for (const d of [0, 1, 2]) {
        const got = formatDecimal(v, d, FRENCH);
        expect(got.replace(',', '.'), `${v}/${d}`).toBe(v.toFixed(d));
        expect(got.includes('.'), `${v}/${d} still has a point`).toBe(false);
        // No thousands separator ever appears (the English text never had one), however large the number.
        expect(got.length, `${v}/${d}`).toBe(v.toFixed(d).length);
      }
    }
    expect(formatDecimal(21.5, 1, FRENCH)).toBe('21,5');
    // The case Intl.NumberFormat would round the other way: 1.005 is 1.00 by toFixed, and must stay 1,00.
    expect(formatDecimal(1.005, 2, FRENCH)).toBe('1,00');
    expect((1.005).toFixed(2)).toBe('1.00');
    // Zero digits has no separator to swap.
    expect(formatDecimal(1234.5, 0, FRENCH)).toBe((1234.5).toFixed(0));
  });

  test('★ a language that does not write its digits 0-9 is left as toFixed gives it (no mixed scripts)', () => {
    // 'ar-EG' formats 1.1 as "١٫١" on engines that default to Arabic-Indic digits; where the engine uses Latin digits the swap is fine.
    const display = { locale: 'ar-EG', hourCycle: undefined };
    const got = formatDecimal(21.5, 1, display);
    const parts = new Intl.NumberFormat('ar-EG').formatToParts(1.1);
    const latin = parts.find((p) => p.type === 'integer')?.value === '1';
    if (latin) expect(got.replace(/[^0-9]/g, '')).toBe('215');
    else expect(got).toBe('21.5');
  });

  test('★ English sizes equal the old fmtBytes copies and the ESPHome mb, over a grid', () => {
    // The old formulas, typed out on purpose: they are the thing the new words must equal.
    const oldClip = (b) => {
      if (b == null || !isFinite(b)) return '';
      if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
      if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(0)} MB`;
      return `${Math.max(1, Math.round(b / 1024))} KB`;
    };
    const oldRecording = (b) => {
      if (b == null || !isFinite(b)) return '—';
      if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
      if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(0)} MB`;
      return `${(b / 1024).toFixed(0)} KB`;
    };
    const oldMb = (bytes, tt) => (bytes < 1048576 ? tt('esphome.export.underOneMb') : `${(bytes / 1048576).toFixed(1)} MB`);
    const english = createTranslator({});
    const points = [0, 1, 511, 512, 513, 1023, 1024, 1500, 1536, 1048575, 1048576, 1572864, 5 * 1048576, 1073741823, 1073741824, 1288490189, 5e9, 123456789012,
      null, undefined, NaN, Infinity];
    for (const b of points) {
      expect(bytesText(b, undefined, undefined, { atLeastOneKb: true }), String(b)).toBe(oldClip(b));
      expect(bytesText(b) || '—', String(b)).toBe(oldRecording(b));
      if (Number.isFinite(b)) expect(megabytesText(b), String(b)).toBe(oldMb(b, english));
    }
    for (let b = 0; b <= 4096; b += 7) {
      expect(bytesText(b, undefined, undefined, { atLeastOneKb: true })).toBe(oldClip(b));
      expect(bytesText(b) || '—').toBe(oldRecording(b));
    }
  });

  test('★ French sizes: Go, Mo, Ko with a no-break space and a decimal comma', () => {
    expect(bytesText(1288490189, fr, FRENCH)).toBe(`1,20${NB}Go`);
    expect(bytesText(5 * 1048576, fr, FRENCH)).toBe(`5${NB}Mo`);
    expect(bytesText(12 * 1024, fr, FRENCH)).toBe(`12${NB}Ko`);
    expect(bytesText(100, fr, FRENCH, { atLeastOneKb: true })).toBe(`1${NB}Ko`);
    expect(bytesText(100, fr, FRENCH)).toBe(`0${NB}Ko`);
    expect(bytesText(null, fr, FRENCH)).toBe('');
    expect(megabytesText(1572864, fr, FRENCH)).toBe(`1,5${NB}Mo`);
    expect(megabytesText(1000, fr, FRENCH)).toBe(`moins de 1${NB}Mo`);
  });

  test('★ the plain functions take the display: a tile\'s chips, a Nightlight Camera tile and the score detail text', () => {
    expect(readingParts({ temperature: 21.5, humidity: 45.2 }, 'C').map((p) => p.text)).toEqual(['21.5°C', '45%']);
    expect(readingParts({ temperature: 21.5, humidity: 45.2 }, 'C', FRENCH).map((p) => p.text)).toEqual(['21,5°C', '45%']);
    expect(readingParts({ temperature: 21.5 }, 'F', FRENCH).map((p) => p.text)).toEqual(['70,7°F']);
    // Both branches of cameraReadingParts hand the display on: the room's MQTT reading, and a camera that reports its own climate.
    expect(cameraReadingParts({ mqtt: { temperature: 21.5 } }, 'C', FRENCH).map((p) => p.text)).toEqual(['21,5°C']);
    const live = { status: 'ok', simulated: false, metrics: { temperature: 19.5, humidity: 40 } };
    const own = { sensor_source: 'nightlight-api', sensor_groups: null, mqtt: { temperature: 10 }, nightlight_sensors: live };
    expect(cameraReadingParts(own, 'C').map((p) => p.text)).toEqual(['19.5°C', '40%']);
    expect(cameraReadingParts(own, 'C', FRENCH).map((p) => p.text)).toEqual(['19,5°C', '40%']);
    // ...and the same camera with its climate switch off falls back to the room's MQTT reading (a third branch).
    const off = { ...own, sensor_groups: JSON.stringify({ climate: false }), mqtt: { temperature: 18.5 } };
    expect(cameraReadingParts(off, 'C').map((p) => p.text)[0]).toBe('18.5°C');
    expect(cameraReadingParts(off, 'C', FRENCH).map((p) => p.text)[0]).toBe('18,5°C');
    // A camera that is not a Nightlight Camera at all: the room reading.
    expect(cameraReadingParts({ mqtt: { temperature: 17.5 } }, 'C', FRENCH).map((p) => p.text)[0]).toBe('17,5°C');

    const detail = (display) => componentDetail({ key: 'restlessness', value: 1.5, usual: 2.5 }, undefined, display);
    expect(detail()).toContain('1.5');
    expect(detail()).toContain('2.5');
    const inFrench = componentDetail({ key: 'restlessness', value: 1.5, usual: 2.5 }, fr, FRENCH);
    expect(inFrench).toContain('1,5');
    expect(inFrench).toContain('2,5');
    expect(inFrench).not.toMatch(/\d\.\d/);
  });

  test('★ under the real provider: the clip list and the storage card show Go/Mo, the climate card a decimal comma', async () => {
    const Wrapper = frenchProvider();

    // The clip list: a 1.2 GB clip, a 5 MB clip, and the total in the heading.
    vi.spyOn(api, 'get').mockResolvedValue([
      { id: 'c2', type: 'sound', camera_name: 'Nursery', created_at: '2026-08-31 08:00:00', clip_bytes: 1288490189 },
      { id: 'c1', type: 'motion', camera_name: 'Nursery', created_at: '2026-08-31 07:00:00', clip_bytes: 5 * 1048576 },
      { id: 'c0', type: 'motion', camera_name: 'Nursery', created_at: '2026-08-31 06:00:00', clip_bytes: 314572800 },
    ]);
    const clips = renderAs(FR_USER, <Wrapper><ClipManagement /></Wrapper>, { route: '/settings/clips', settings: { timezone: 'UTC', language: 'fr' } });
    // The sizes are in the ROWS (1,20 Go / 5 Mo / 300 Mo) and their sum, a different figure (1,50 Go), is in the heading: a row and the
    // total each have to be formatted by their own call.
    const metas = () => [...clips.container.querySelectorAll('.clip-row__meta')].map((n) => n.textContent).join('|');
    await waitFor(() => expect(metas()).toContain(`1,20${NB}Go`));
    expect(metas()).toContain(`5${NB}Mo`);
    expect(metas()).toContain(`300${NB}Mo`);
    expect(clips.container.textContent).toContain(`1,50${NB}Go`);
    expect(clips.container.textContent).not.toMatch(/\bGB\b|\bMB\b/);
    clips.unmount();

    // The recording settings' storage card.
    vi.restoreAllMocks();
    vi.spyOn(api, 'get').mockImplementation(async (path) => (String(path).includes('clip-storage')
      ? { usedBytes: 1288490189, clipCount: 3, freeBytes: 50 * 1073741824, wakeClips: { count: 0, bytes: 0 }, manualRecordings: { count: 0, bytes: 0 } }
      : []));
    const rec = renderAs(FR_USER, <Wrapper><SettingsRecording /></Wrapper>, {
      settings: { language: 'fr', clip_pre_roll_s: 5, clip_post_roll_s: 15, clip_retention_days: 14, clip_retention_max_gb: 5 },
    });
    await waitFor(() => expect(rec.container.querySelector('.storage-readout')?.textContent).toContain(`1,20${NB}Go`));
    // An empty line reads "0 Ko" here (the clip list says "1 Ko" for a tiny file; the recording settings have always printed 0).
    expect(rec.container.querySelector('.storage-readout').textContent).toContain(`0${NB}Ko`);
    expect(rec.container.querySelector('.storage-readout').textContent).not.toMatch(/\bGB\b|\bKB\b/);
    rec.unmount();

    // The score sheet: the restlessness figure and the child's usual, in the factor's own line.
    vi.restoreAllMocks();
    const part = (key, score, extra = {}) => ({ key, score, weight: 20, available: true, reason: null, value: null, usual: null, ...extra });
    const night = {
      status: 'ok', night_date: '2026-09-01', asleep_minutes: 600,
      score: { score: 82, band: 'good', version: 2, provisional: false, low_confidence: false, low_confidence_reasons: [], capped_by: null, early_estimate: false, unwatched_minutes: 0, components: [part('restlessness', 100, { value: 1.5, usual: 2.5 })] },
    };
    const sheet = renderAs(FR_USER, <Wrapper><SleepScoreCard night={night} /></Wrapper>, { settings: { language: 'fr' } });
    const open = await waitFor(() => { const b = sheet.container.querySelector('button'); expect(b).toBeTruthy(); return b; });
    await sheet.user.click(open);
    const dialog = await waitFor(() => { const d = document.querySelector('[role="dialog"]'); expect(d).toBeTruthy(); return d; });
    expect(dialog.querySelector('.score-part__score').textContent).toMatch(/^1,5\s+min\/h$/);
    expect(dialog.textContent).toContain('2,5');
    expect(dialog.textContent).not.toMatch(/\b1\.5\b|\b2\.5\b/);
    sheet.unmount();

    // The room climate card: the latest temperature and the range.
    vi.restoreAllMocks();
    vi.spyOn(api, 'get').mockResolvedValue({ readings: [
      { temperature: 20.5, humidity: 50, ts: '2026-12-20 00:00:00' },
      { temperature: 21.5, humidity: 52, ts: '2026-12-20 01:00:00' },
    ] });
    const climate = renderAs(FR_USER, <Wrapper><SensorHistoryCard camera={{ id: 'cam', name: 'Camera A' }} /></Wrapper>, { settings: { language: 'fr', temp_unit: 'C' } });
    await waitFor(() => expect(climate.container.querySelector('.sensor-series__now')?.textContent).toBe('21,5°C'));
    expect(climate.container.textContent).not.toMatch(/\d\.\d°C/);
  });
});
