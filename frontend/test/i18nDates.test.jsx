// Translations phase 3a (issue #1282): dates and times follow the app's language, through the REAL provider and the REAL French draft.
//
// THE INVARIANT: an English install prints what it printed before. That is NOT proved here; it is proved by displayLocale.test.js
// ("English is byte-identical", a grid of shapes, zones and clock-change dates) and by the existing screens' tests running UNMODIFIED
// (homeTimeScreens, sleepDetail*, sleepReport*, clipManagement ...). This file proves the OTHER half: French reaches the screens.
//
// THE CLAIMS, each with the test that fails without it:
//   - the shared hook prints French names under French and English names with no provider        "useHomeTime follows the language"
//   - a language that finishes loading AFTER the first render still reaches the formatters (the display is in the memo's
//     dependencies)                                                                                  "reaches a language that loads late"
//   - the clip date picker's month and weekday initials are French, and English keeps its S M T W T F S      "the clip date picker"
//   - the report range and the night strip's weekday are French                                       "the report title and a slot"
//
// NOT TESTED: a real browser's own language list (jsdom answers en-US), the staging build, a real French reader, the week start (it
// stays on the browser and is not touched), the PDF (phase 7), relative ages, durations and decimals (3b, 3c).
import { describe, test, expect } from 'vitest';
import { render, renderHook, screen, fireEvent, waitFor } from '@testing-library/react';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { useHomeTime } from '../src/lib/useHomeTime.js';
import { DEVICE_LANGUAGE_KEY } from '../src/lib/i18n.js';
import { displayLocale } from '../src/lib/displayLocale.js';
import { periodTitle, slotLabel, slotName } from '../src/lib/reportFormat.js';
import ClipDatePicker from '../src/components/ClipDatePicker.jsx';

// A device whose last choice was French; no auth, so the provider reads the device's language.
function frenchProvider() {
  const data = new Map([[DEVICE_LANGUAGE_KEY, 'fr']]);
  const storage = { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
  return ({ children }) => <I18nProvider storage={storage} browser={['en-US']}>{children}</I18nProvider>;
}

const LONG_DAY = { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' };

describe('#1282 phase 3a: dates follow the app language', () => {
  test('★ useHomeTime follows the language: English words with no provider, French words under French', async () => {
    const english = renderHook(() => useHomeTime());
    expect(english.result.current.dayLabel('2026-01-05', LONG_DAY)).toMatch(/Monday/);
    english.unmount();

    const french = renderHook(() => useHomeTime(), { wrapper: frenchProvider() });
    await waitFor(() => expect(french.result.current.dayLabel('2026-01-05', LONG_DAY)).toMatch(/lundi/));
    const label = french.result.current.dayLabel('2026-01-05', LONG_DAY);
    expect(label).toMatch(/janvier/);
    expect(label).not.toMatch(/Monday|January/);
    // The time-of-day formatter is bound to the same display, and the home zone is untouched (UTC with no settings).
    const when = new Date(Date.UTC(2026, 0, 5, 15, 12));
    expect(french.result.current.day(when, { weekday: 'long' })).toBe('lundi');
    expect(french.result.current.dayKey(when)).toBe('2026-01-05');
  });

  test('★ the formatters reach a language that loads late (the display sits in the memo\'s dependencies)', async () => {
    const first = [];
    const { result } = renderHook(() => { const h = useHomeTime(); first.push(h.display); return h; }, { wrapper: frenchProvider() });
    // The very first render is English (the words load after it); the final one is French. A memo that forgot the display would
    // stay on the first object for ever.
    expect(first[0]).toBe(displayLocale('en'));
    await waitFor(() => expect(result.current.dayLabel('2026-01-05', { month: 'long' })).toBe('janvier'));
    expect(new Set(first).size).toBeGreaterThan(1);
  });

  test('★ the clip date picker: French month and weekday initials, and English keeps S M T W T F S', async () => {
    const props = { selected: new Set(), onToggle: () => {}, onClear: () => {}, availableDays: new Set(['2026-01-05']), labelFor: (k) => k };

    const english = render(<ClipDatePicker {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /./ }));
    const dowEnglish = english.container.querySelector('.clip-cal__dow');
    expect(Array.from(dowEnglish.children).map((s) => s.textContent)).toEqual(['S', 'M', 'T', 'W', 'T', 'F', 'S']);
    expect(english.container.querySelector('.clip-cal__title').textContent).toMatch(/January 2026/);
    english.unmount();

    const Wrapper = frenchProvider();
    const french = render(<Wrapper><ClipDatePicker {...props} /></Wrapper>);
    await waitFor(() => expect(screen.getAllByRole('button')[0].textContent).not.toMatch(/All dates/i));
    fireEvent.click(screen.getAllByRole('button')[0]);
    await waitFor(() => expect(french.container.querySelector('.clip-cal__title').textContent).toMatch(/janvier 2026/));
    const dow = Array.from(french.container.querySelector('.clip-cal__dow').children).map((s) => s.textContent);
    expect(dow).toEqual(['D', 'L', 'M', 'M', 'J', 'V', 'S']);
  });

  test('★ the report title and a slot: French weekday and month names from the same display, English with none', () => {
    const fr = displayLocale('fr', { languages: [], hourCycle: 'h12' });
    expect(periodTitle('month', '2026-01-01', '2026-01-31', fr)).toBe('janvier 2026');
    expect(periodTitle('month', '2026-01-01', '2026-01-31')).toBe('January 2026');
    const week = periodTitle('week', '2026-01-05', '2026-01-11', fr);
    expect(week).toMatch(/janv/);
    expect(week).not.toMatch(/Jan\b/);
    expect(slotLabel('week', '2026-01-05', 0, fr)).toEqual({ top: 'lun.', bottom: '5' });
    expect(slotLabel('week', '2026-01-05', 0).top).toMatch(/^Mon/);
    expect(slotName({ date: '2026-01-05', kind: 'gap', words: 'x' }, fr)).toMatch(/^lun\. 5, 5 janv\./);
  });
});
