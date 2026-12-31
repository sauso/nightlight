// Translations phase 3b (issue #1282): the words around an age, a duration and a number of seconds (lib/timeWords.js).
//
// THE INVARIANT, and the test that fails without it: English prints exactly what it printed before. The English phrases are the old
// strings ("3m ago", "7h 12m", "42s"), proved over a grid against the old formulas typed out below ("English is byte-identical").
// The ARITHMETIC (which count and unit an age or a duration shows) was not touched and is pinned by the screens' own tests, which run
// unmodified (logsAndClips, childListCard, sleepDetailHelpers ...).
//
// THE OTHER HALF, French: the real fr.json gives "il y a 5 min", "7 h 12 min", "42 s", with a no-break space between a number and its
// unit (the style guide's rule), and the plural phrase for the TV request ("1 minute", "2 minutes").
//   - the helpers, through the real French words                                                  "French words"
//   - the ESPHome age and the TV request age, which are plain functions that take the translator   "the plain functions"
//   - a log row, a children card and the timelapse card under the real provider, no mocks         "under the real provider"
//
// NOT TESTED: every screen that calls these helpers. Rendered in French here: a log row, Recent alerts, a children card, the score
// card's heading, the room climate card's window and the timelapse card. i18nUsers also renders the sessions line with every key marked
// ("just now" only). The wiring of the rest (Account sessions, the ESPHome entity age, the clip, recording and wake clip lengths, the
// sleep detail page, Recompute and Update past nights, the score sheet, the report tiles) was edited by the same mechanical change
// and is READ, not rendered: a call that dropped `t` there would pass every test and print English under French (the review of this PR
// found exactly that once, in the score card, and the third bullet's test now fails without that fix).
import { describe, test, expect, vi, afterEach } from 'vitest';
import { waitFor } from '@testing-library/react';
import { renderAs, ADMIN } from './helpers/render.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { DEVICE_LANGUAGE_KEY, createTranslator } from '../src/lib/i18n.js';
import { agoShort, agoLong, secondsText, durationText, hoursText } from '../src/lib/timeWords.js';
import { fmtDur as fmtDurLib } from '../src/lib/duration.js';
import { relativeAge } from '../src/lib/esphomeUi.js';
import { requestedAgo } from '../src/pages/PairTv.jsx';
import { fmtDur, fmtDurBig, fmtDurAbbr } from '../src/pages/SleepDetail.jsx';
import { minutesText } from '../src/lib/sleepScoreText.js';
import { api } from '../src/lib/api.js';
import EventLog from '../src/components/EventLog.jsx';
import Children from '../src/pages/Children.jsx';
import TimelapseCard from '../src/components/TimelapseCard.jsx';
import SleepScoreCard from '../src/components/SleepScoreCard.jsx';
import SensorHistoryCard from '../src/components/SensorHistoryCard.jsx';
import RecentAlerts from '../src/components/RecentAlerts.jsx';
import FR from '../src/locales/fr.json';

afterEach(() => vi.restoreAllMocks());

const NB = ' ';
const fr = createTranslator(FR, { language: 'fr' });

function frenchProvider() {
  const data = new Map([[DEVICE_LANGUAGE_KEY, 'fr']]);
  const storage = { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
  return ({ children }) => <I18nProvider storage={storage} browser={['en-US']}>{children}</I18nProvider>;
}
const FR_USER = { ...ADMIN, language: 'fr' };

describe('#1282 phase 3b: the words around an age, a duration and seconds', () => {
  test('★ English is byte-identical to the strings the screens built by hand before', () => {
    // The old formulas, typed out here on purpose: they are the thing the new words must equal.
    const oldDur = (min) => { const h = Math.floor(min / 60); const m = min % 60; return h ? `${h}h ${m}m` : `${m}m`; };
    for (let min = 0; min <= 3000; min += 1) {
      expect(durationText(undefined, min), String(min)).toBe(oldDur(min));
      expect(fmtDur(min)).toBe(oldDur(min));
      expect(fmtDurBig(min)).toBe(oldDur(min));
      expect(minutesText(min)).toBe(oldDur(min));
    }
    // A fractional minute is NOT rounded by durationText or SleepDetail's formatters (only minutesText rounds first), as before.
    expect(durationText(undefined, 95.5)).toBe('1h 35.5m');
    expect(fmtDur(95.5)).toBe('1h 35.5m');
    expect(durationText(fr, 95.5)).toBe(`1${NB}h 35.5${NB}min`);
    expect(minutesText(95.4)).toBe('1h 35m');
    // The children cards' own copy (lib/duration.js).
    expect(fmtDurLib(432)).toBe('7h 12m');
    expect(fmtDurLib(null)).toBe('');
    expect(fmtDurLib(432, fr)).toBe(`7${NB}h 12${NB}min`);
    expect(hoursText(undefined, 24)).toBe('24h');
    expect(hoursText(fr, 24)).toBe(`24${NB}h`);
    // A typo in a unit must not read as "days".
    expect(() => agoShort(undefined, 'min', 5)).toThrow(/unknown unit/);
    expect(() => agoLong(undefined, 'hr', 5)).toThrow(/unknown unit/);
    expect(fmtDur(null)).toBe('');
    expect(fmtDurBig(null)).toBe('—');
    expect(fmtDurAbbr(0)).toBe('—');
    // minutesText rounds first (a usual is a median) and never goes below zero, exactly as before.
    expect(minutesText(59.6)).toBe('1h 0m');
    expect(minutesText(-4)).toBe('0m');
    expect(minutesText(null)).toBeNull();
    for (const n of [1, 5, 59, 60, 119, 23]) {
      expect(agoShort(undefined, 'm', n)).toBe(`${n}m ago`);
      expect(agoShort(undefined, 'h', n)).toBe(`${n}h ago`);
      expect(agoShort(undefined, 'd', n)).toBe(`${n}d ago`);
      expect(agoLong(undefined, 's', n)).toBe(`${n} s ago`);
      expect(agoLong(undefined, 'm', n)).toBe(`${n} min ago`);
      expect(agoLong(undefined, 'h', n)).toBe(`${n} h ago`);
      expect(agoLong(undefined, 'd', n)).toBe(`${n} days ago`);
      expect(secondsText(undefined, n)).toBe(`${n}s`);
    }
    expect(agoShort(undefined, 'now')).toBe('just now');
    expect(agoLong(undefined, 'less')).toBe('less than a minute ago');
  });

  test('★ French words: the real fr.json, with a no-break space between a number and its unit', () => {
    expect(agoShort(fr, 'now')).toBe('à l’instant');
    expect(agoShort(fr, 'm', 5)).toBe(`il y a 5${NB}min`);
    expect(agoShort(fr, 'h', 3)).toBe(`il y a 3${NB}h`);
    expect(agoShort(fr, 'd', 2)).toBe(`il y a 2${NB}j`);
    expect(agoLong(fr, 'less')).toBe('il y a moins d’une minute');
    expect(agoLong(fr, 's', 40)).toBe(`il y a 40${NB}s`);
    expect(agoLong(fr, 'd', 3)).toBe(`il y a 3${NB}jours`);
    expect(secondsText(fr, 42)).toBe(`42${NB}s`);
    expect(durationText(fr, 432)).toBe(`7${NB}h 12${NB}min`);
    expect(durationText(fr, 45)).toBe(`45${NB}min`);
    // The three formatters and the score text take the same translator.
    expect(fmtDur(432, fr)).toBe(`7${NB}h 12${NB}min`);
    expect(fmtDurBig(45, fr)).toBe(`45${NB}min`);
    expect(fmtDurAbbr(432, fr)).toBe(`7${NB}h 12${NB}min`);
    expect(fmtDurAbbr(0, fr)).toBe('—');
    expect(minutesText(95.4, fr)).toBe(`1${NB}h 35${NB}min`);
    expect(minutesText(null, fr)).toBeNull();
  });

  test('★ the plain functions take the translator: the ESPHome age and the TV request age (English with none)', () => {
    const now = Date.parse('2026-12-20T12:00:00Z');
    const at = (ms) => new Date(now - ms).toISOString();
    expect(relativeAge(at(30e3), now)).toBe('less than a minute ago');
    expect(relativeAge(at(30e3), now, fr)).toBe('il y a moins d’une minute');
    expect(relativeAge(at(3 * 60e3), now, fr)).toBe(`il y a 3${NB}min`);
    expect(relativeAge(at(5 * 3600e3), now, fr)).toBe(`il y a 5${NB}h`);
    expect(relativeAge(at(72 * 3600e3), now, fr)).toBe(`il y a 3${NB}jours`);
    expect(relativeAge('', now, fr)).toBeNull();
    // The thresholds: 59 s is still "less than a minute", 60 s is "1 min"; 59 min then "1 h"; 47 h is hours, 48 h is days.
    expect(relativeAge(at(59e3), now)).toBe('less than a minute ago');
    expect(relativeAge(at(60e3), now)).toBe('1 min ago');
    expect(relativeAge(at(59 * 60e3), now)).toBe('59 min ago');
    expect(relativeAge(at(60 * 60e3), now)).toBe('1 h ago');
    expect(relativeAge(at(47 * 3600e3), now)).toBe('47 h ago');
    expect(relativeAge(at(48 * 3600e3), now)).toBe('2 days ago');

    const sql = (ms) => new Date(now - ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, '');
    expect(requestedAgo(sql(10e3), now)).toBe('requested just now');
    expect(requestedAgo(sql(60e3), now)).toBe('requested 1 minute ago');
    expect(requestedAgo(sql(180e3), now)).toBe('requested 3 minutes ago');
    expect(requestedAgo(sql(10e3), now, fr)).toBe('demandé à l’instant');
    expect(requestedAgo(sql(60e3), now, fr)).toBe(`demandé il y a 1${NB}minute`);
    expect(requestedAgo(sql(180e3), now, fr)).toBe(`demandé il y a 3${NB}minutes`);
    expect(requestedAgo('not a date', now, fr)).toBeNull();
    // Whole minutes, rounded DOWN: 59 s is still "just now". And French's third plural form (exact millions) has its no-break space too.
    expect(requestedAgo(sql(59e3), now)).toBe('requested just now');
    expect(requestedAgo(sql(1_000_000 * 60e3), now, fr)).toBe(`demandé il y a 1000000${NB}minutes`);
  });

  test('★ under the real provider: a log row\'s age, a children card\'s night and the timelapse length are French', async () => {
    const Wrapper = frenchProvider();
    const sqlAgo = (ms) => new Date(Date.now() - ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, '');

    // A log row: two hours ago.
    vi.spyOn(api, 'get').mockResolvedValue({ events: [{ id: 'e3', type: 'restart', camera_name: 'Playroom', detail: '', created_at: sqlAgo(2 * 3600e3) }] });
    const log = renderAs(FR_USER, <Wrapper><EventLog /></Wrapper>, { settings: { language: 'fr' } });
    await waitFor(() => expect(log.container.querySelector('.event-log__time')?.textContent).toBe(`il y a 2${NB}h`));
    log.unmount();

    // A children card: 432 minutes asleep.
    vi.restoreAllMocks();
    vi.spyOn(api, 'get').mockResolvedValue({ scope: 'last', night: { status: 'ok', asleep_minutes: 432 } });
    const kids = renderAs(FR_USER, <Wrapper><Children /></Wrapper>, { settings: { language: 'fr' }, kids: [{ id: 'first', name: 'First child', birthday: null }], cameras: [] });
    await waitFor(() => expect(kids.container.textContent).toContain(`7${NB}h 12${NB}min`));
    expect(kids.container.textContent).not.toMatch(/7h 12m/);
    kids.unmount();

    // Recent alerts: three hours ago.
    vi.restoreAllMocks();
    vi.spyOn(api, 'get').mockResolvedValue([{ id: 'a2', type: 'sound', camera_name: 'Playroom', detail: '', created_at: sqlAgo(3 * 3600e3) }]);
    const alerts = renderAs(FR_USER, <Wrapper><RecentAlerts /></Wrapper>, { settings: { language: 'fr' } });
    await waitFor(() => expect(alerts.container.querySelector('.event-log__time')?.textContent).toBe(`il y a 3${NB}h`));
    alerts.unmount();

    // The room climate card's window ("last 24h"), which a typed '24h' used to leave without its space in French.
    vi.restoreAllMocks();
    vi.spyOn(api, 'get').mockResolvedValue({ readings: [{ temperature: 21, humidity: 50, ts: '2026-12-20 01:00:00' }] });
    const climate = renderAs(FR_USER, <Wrapper><SensorHistoryCard camera={{ id: 'cam', name: 'Camera A' }} /></Wrapper>, { settings: { language: 'fr', temp_unit: 'C' } });
    await waitFor(() => expect(climate.container.querySelector('.sensor-card__title')?.textContent).toContain(`sur 24${NB}h`));
    climate.unmount();

    // The sleep page's score card: the duration in its heading (the review of this PR found one call that still lacked the translator).
    vi.restoreAllMocks();
    const card = renderAs(FR_USER, <Wrapper><SleepScoreCard night={{ status: 'ok', night_date: '2026-09-01', asleep_minutes: 432 }} /></Wrapper>, { settings: { language: 'fr' } });
    await waitFor(() => expect(card.container.querySelector('.sleep-night-card__duration')?.textContent).toContain(`7${NB}h 12${NB}min`));
    card.unmount();

    // The timelapse card: 42 seconds.
    vi.restoreAllMocks();
    vi.spyOn(api, 'get').mockResolvedValue([{ id: 't-1', night_date: '2026-09-01', duration_s: 42 }]);
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
    const tl = renderAs(FR_USER, <Wrapper><TimelapseCard childId="kid-1" nightDate="2026-09-01" /></Wrapper>, { settings: { timezone: 'UTC', language: 'fr' } });
    await waitFor(() => expect(tl.container.querySelector('.timelapse-hero__meta')?.textContent).toContain(`42${NB}s`));
    expect(tl.container.querySelector('.timelapse-hero__meta').textContent).not.toMatch(/\b42s\b/);
  });
});
