// #561: every screen that shows a time shows it in HOME time (settings.timezone), with a zone label
// when the viewer's device is in a different zone. One test group per screen, each proving the screen
// formats in the HOME zone rather than the device's.
//
// ★ HOW THE TWO ZONES ARE KEPT APART. The suite's device zone is pinned to Pacific/Auckland
// (vite.config.js) and its locale to en-AU (test/setup.js). Home is set per test through
// `settings.timezone`:
//   * America/Los_Angeles — a zone that is NOT the device's. The screen must show Los Angeles time and
//     carry the label ("GMT-7").
//   * Pacific/Auckland    — the device's own zone. The screen must show the same clock and NO label: a
//     household that never travels must see nothing new.
//   * undefined           — an unset timezone is the backend default, UTC (labelled, as UTC != device).
// One instant is used throughout so the three readings can be compared:
//   2026-08-31 02:00:00 UTC  =  7:00 pm on 30 Aug in Los Angeles  =  2:00 pm on 31 Aug in Auckland.
import { describe, test, expect, vi, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { Routes, Route } from 'react-router-dom';
import { renderAsAdmin } from './helpers/render.jsx';
import { nameStartsWithPrinted } from './helpers/accessibleName.js';
import AlertList from '../src/components/AlertList.jsx';
import RecentAlerts from '../src/components/RecentAlerts.jsx';
import EventLog from '../src/components/EventLog.jsx';
import ClipPlayerModal from '../src/components/ClipPlayerModal.jsx';
import ClipManagement from '../src/pages/ClipManagement.jsx';
import ClipDatePicker from '../src/components/ClipDatePicker.jsx';
import RecordingsCard from '../src/components/RecordingsCard.jsx';
import TimelapseCard from '../src/components/TimelapseCard.jsx';
import LiveMonitor from '../src/components/LiveMonitor.jsx';
import SleepScoreCard from '../src/components/SleepScoreCard.jsx';
import SleepDetail from '../src/pages/SleepDetail.jsx';
import ChildDetail from '../src/pages/ChildDetail.jsx';
import { api } from '../src/lib/api.js';
import * as nativeBridge from '../src/lib/nativeBridge.js';

const LA = 'America/Los_Angeles';
const DEVICE = 'Pacific/Auckland';
const X = '2026-08-31 02:00:00'; // naive UTC, exactly as SQLite stores it

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('AlertList (the tooltip carries the clock time)', () => {
  const alert = { id: 'a1', type: 'motion', camera_name: 'Nursery', created_at: X };
  const titleOf = (container) => container.querySelector('time').getAttribute('title');

  test('★ shows HOME time with the zone label when the device is elsewhere', () => {
    const { container } = renderAsAdmin(<AlertList alerts={[alert]} />, { settings: { timezone: LA } });
    expect(titleOf(container)).toBe('30/08/2026, 7:00:00 pm GMT-7');
  });

  test('★ no label when home and device are the same zone', () => {
    const { container } = renderAsAdmin(<AlertList alerts={[alert]} />, { settings: { timezone: DEVICE } });
    expect(titleOf(container)).toBe('31/08/2026, 2:00:00 pm');
  });

  test('★ an unset timezone is UTC, the backend default — not the device zone', () => {
    const { container } = renderAsAdmin(<AlertList alerts={[alert]} />, { settings: { timezone: undefined } });
    expect(titleOf(container)).toBe('31/08/2026, 2:00:00 am UTC');
  });
});

describe('RecentAlerts', () => {
  test('★ the row\'s tooltip is HOME time with the label', async () => {
    vi.spyOn(api, 'get').mockResolvedValue([{ id: 'a1', type: 'motion', camera_name: 'Nursery', detail: '', created_at: X }]);
    const { container } = renderAsAdmin(<RecentAlerts />, { settings: { timezone: LA } });
    await screen.findByText('Nursery');
    expect(container.querySelector('time').getAttribute('title')).toBe('30/08/2026, 7:00:00 pm GMT-7');
  });

  test('★ and has no label when the device is at home', async () => {
    vi.spyOn(api, 'get').mockResolvedValue([{ id: 'a1', type: 'motion', camera_name: 'Nursery', detail: '', created_at: X }]);
    const { container } = renderAsAdmin(<RecentAlerts />, { settings: { timezone: DEVICE } });
    await screen.findByText('Nursery');
    expect(container.querySelector('time').getAttribute('title')).toBe('31/08/2026, 2:00:00 pm');
  });
});

describe('EventLog', () => {
  const rows = { events: [{ id: 'e1', type: 'offline', camera_name: 'Nursery', detail: '', created_at: X }] };

  test('★ the row\'s tooltip is HOME time with the label', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(rows);
    const { container } = renderAsAdmin(<EventLog />, { settings: { timezone: LA } });
    await screen.findByText('Nursery');
    expect(container.querySelector('time').getAttribute('title')).toBe('30/08/2026, 7:00:00 pm GMT-7');
  });

  test('★ and has no label when the device is at home', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(rows);
    const { container } = renderAsAdmin(<EventLog />, { settings: { timezone: DEVICE } });
    await screen.findByText('Nursery');
    expect(container.querySelector('time').getAttribute('title')).toBe('31/08/2026, 2:00:00 pm');
  });
});

describe('ClipPlayerModal', () => {
  const ev = { id: 'a1', type: 'motion', camera_name: 'Nursery', created_at: X, clip_duration_s: 12 };

  test('★ the capture time is HOME time with the label', async () => {
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
    renderAsAdmin(<ClipPlayerModal ev={ev} onClose={() => {}} />, { settings: { timezone: LA } });
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('30/08/2026, 7:00:00 pm GMT-7 · 12s');
  });

  test('★ no label when the device is at home', async () => {
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
    renderAsAdmin(<ClipPlayerModal ev={ev} onClose={() => {}} />, { settings: { timezone: DEVICE } });
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('31/08/2026, 2:00:00 pm · 12s');
    expect(dialog.textContent).not.toMatch(/GMT|NZST|NZDT/);
  });
});

describe('ClipManagement', () => {
  // Newest first, as the endpoint returns them. In Los Angeles these are two different DAYS (30 Aug,
  // 7:00 pm / 31 Aug, 1:00 am); in Auckland, the device, they are the SAME day (31 Aug, 2:00 pm / 8:00 pm).
  const CLIPS = [
    { id: 'c2', type: 'sound', camera_name: 'Nursery', created_at: '2026-08-31 08:00:00', clip_bytes: 1024 * 1024 },
    { id: 'c1', type: 'motion', camera_name: 'Nursery', created_at: X, clip_bytes: 1024 * 1024 },
  ];
  const mount = (timezone) => {
    vi.spyOn(api, 'get').mockResolvedValue(CLIPS);
    return renderAsAdmin(<ClipManagement />, { route: '/settings/clips', settings: { timezone } });
  };
  const headings = () => [...document.querySelectorAll('.card.tight .card-title')].map((n) => n.textContent);
  const metas = () => [...document.querySelectorAll('.clip-row__meta')].map((n) => n.textContent.replace(/\s+/g, ' ').trim());

  test('★★ clips are grouped by the HOME-zone day: two clips the device calls one day are two days at home', async () => {
    mount(LA);
    await screen.findByText(/2 clips/);
    expect(headings()).toEqual(['31/08/2026', '30/08/2026']);
  });

  test('★★ …and a household whose device is at home still sees one day (nothing changes for them)', async () => {
    mount(DEVICE);
    await screen.findByText(/2 clips/);
    expect(headings()).toEqual(['31/08/2026']);
  });

  test('★ each row\'s clock time is HOME time with the label, and has none when the device is at home', async () => {
    const away = mount(LA);
    await screen.findByText(/2 clips/);
    expect(metas()[0]).toMatch(/^Sound · 01:00 am GMT-7/);
    expect(metas()[1]).toMatch(/^Motion · 07:00 pm GMT-7/);
    away.unmount();

    mount(DEVICE);
    await screen.findByText(/2 clips/);
    expect(metas()[0]).toMatch(/^Sound · 08:00 pm(?! GMT)/);
    expect(metas()[0]).not.toMatch(/GMT|NZST|NZDT/);
  });

  test('★★ the day FILTER uses the home-zone day too: picking 30 Aug shows only the clip made that evening', async () => {
    const { user } = mount(LA);
    await screen.findByText(/2 clips/);
    await user.click(screen.getByRole('button', { name: /All dates/ }));
    await user.click(screen.getByRole('button', { name: '30/08/2026 — clips available' }));
    await waitFor(() => expect(metas()).toHaveLength(1));
    expect(metas()[0]).toMatch(/^Motion · 07:00 pm GMT-7/);
  });

  test('★★ "Select all shown" after a day filter selects only that HOME day\'s clips (the list and the selection agree)', async () => {
    // The filter feeds two things: which day headings render, and `visible`, which "Select all shown" and
    // its Delete act on. They must use the same day key — a selection that quietly spans a day the screen
    // is not showing would delete clips the person cannot see.
    const { user } = mount(LA);
    await screen.findByText(/2 clips/);
    await user.click(screen.getByRole('button', { name: /All dates/ }));
    await user.click(screen.getByRole('button', { name: '30/08/2026 — clips available' }));
    await user.click(await screen.findByRole('button', { name: 'Select all shown' }));
    expect(await screen.findByText('1 selected')).toBeInTheDocument();
  });

  test('★★ changing the home zone after mount clears the selection and the day filter (nothing hidden can be deleted)', async () => {
    // The real setting arrives AFTER first paint, replacing the placeholder 'UTC'. These two clips share
    // a UTC day but are on different Los Angeles days, so the switch re-buckets them. A selection made
    // under UTC must not survive it: it would still hold ids the new grouping/filter may not show, and
    // Delete would send them.
    vi.spyOn(api, 'get').mockResolvedValue(CLIPS);
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({});
    const { user, rerenderWith } = renderAsAdmin(<ClipManagement />, { route: '/settings/clips', settings: { timezone: 'UTC' } });
    await screen.findByText(/2 clips/);
    expect(headings()).toHaveLength(1); // one UTC day
    await user.click(screen.getByRole('button', { name: 'Select all' }));
    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /All dates/ }));
    await user.click(screen.getByRole('button', { name: /clips available/ })); // filter to the one UTC day

    rerenderWith({ settings: { timezone: LA } });

    await waitFor(() => expect(headings()).toHaveLength(2)); // the filter is gone: both LA days show
    expect(screen.queryByText(/\d+ selected/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(postSpy).not.toHaveBeenCalled();
  });

  test('★ the player\'s timestamp is HOME time with the label', async () => {
    const { user } = mount(LA);
    await screen.findByText(/2 clips/);
    // The second row is c1 (the older clip, made at X).
    await user.click(screen.getAllByRole('button', { name: 'Play clip from Nursery' })[1]);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('30/08/2026, 7:00:00 pm GMT-7');
  });
});

describe('ClipDatePicker — "today" is the HOME zone\'s today', () => {
  // 20:00 UTC on 30 Sep is still 30 Sep in Los Angeles but already 1 Oct in Auckland (the device). With
  // no clips and nothing selected the picker opens on today's month, which therefore depends on the zone.
  const NOW = '2026-09-30T20:00:00Z';
  const open = async (timezone) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    const r = renderAsAdmin(
      <ClipDatePicker selected={new Set()} onToggle={() => {}} onClear={() => {}} availableDays={new Set()} labelFor={() => null} />,
      { settings: { timezone } },
    );
    await r.user.click(screen.getByRole('button', { name: /All dates/ }));
    return r;
  };

  test('★ opens on September when home is Los Angeles (the device\'s own today would be October)', async () => {
    await open(LA);
    expect(screen.getByText('September 2026')).toBeInTheDocument();
  });

  test('★ opens on October when home is the device\'s own zone', async () => {
    await open(DEVICE);
    expect(screen.getByText('October 2026')).toBeInTheDocument();
  });
});

describe('RecordingsCard', () => {
  const ROWS = [{ id: 'r-1', camera_name: 'Nursery', started_at: X, duration_s: 30 }];
  const mount = (timezone) => {
    vi.spyOn(api, 'get').mockResolvedValue(ROWS);
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(false);
    // The row shows the time alone for a recording from today and the day for an earlier one; pin "now" two days after X so it
    // is an earlier day. Only Date is faked, so waitFor and userEvent keep working.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-02T00:00:00Z'));
    return renderAsAdmin(<RecordingsCard childId="kid-1" />, { settings: { timezone } });
  };
  afterEach(() => { vi.useRealTimers(); });

  test('★ the entry\'s time is HOME time with the label', async () => {
    const { container } = mount(LA);
    await waitFor(() => expect(container.querySelector('.alert-item--btn')).not.toBeNull());
    const row = container.querySelector('.alert-item--btn');
    expect(row.querySelector('.alert-item__time').textContent).toBe('Sun, 30 Aug, 7:00 pm GMT-7');
    expect(row).toHaveAccessibleName(/Sun, 30 Aug, 7:00 pm GMT-7/);
    // ★ Label in name (WCAG 2.5.3): the name opens with the printed camera name and carries the time with its zone label.
    expect(nameStartsWithPrinted(row, 'Nursery')).toBe(true);
  });

  test('★ no label when the device is at home', async () => {
    const { container } = mount(DEVICE);
    await waitFor(() => expect(container.querySelector('.alert-item--btn')).not.toBeNull());
    const row = container.querySelector('.alert-item--btn');
    const text = row.querySelector('.alert-item__time').textContent;
    expect(text).toBe('Mon, 31 Aug, 2:00 pm');
    expect(text).not.toMatch(/GMT|NZST|NZDT/);
    expect(row).toHaveAccessibleName(/Mon, 31 Aug, 2:00 pm/);
  });
});

describe('TimelapseCard — a night is a calendar date, not an instant', () => {
  test('★ the home zone does not shift the night\'s date (8 Mar stays Sun 8 Mar in Los Angeles)', async () => {
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(false);
    vi.spyOn(api, 'get').mockResolvedValue([{ id: 't-1', night_date: '2026-03-08', duration_s: 42 }]);
    // ⚠️ This case does NOT distinguish the old device-local code from the new (both print Sun 8 Mar under
    // the pinned device zone). What it guards is the OTHER wrong fix: a naive "convert to home time" that
    // reads '2026-03-08' as 00:00 UTC and prints the evening before in Los Angeles. The next case is the
    // one that fails on the old formatter.
    renderAsAdmin(<TimelapseCard childId="kid-1" nightDate="2026-03-08" />, { settings: { timezone: LA } });
    expect(await screen.findByRole('button', { name: 'Sun, 8 Mar · 42s, play timelapse' })).toBeInTheDocument();
  });

  test('★★ a night whose local midnight does not exist on this device still prints its own date', async () => {
    // Samoa skipped 30 Dec 2011 entirely (it crossed the date line). On a device in Pacific/Apia the old
    // `new Date('2011-12-30T00:00:00')` is a time that never happened, so it rolled forward and the card
    // read "Sat, 31 Dec". The night_date is a calendar date and must print as itself ("Fri, 30 Dec").
    // The suite's pinned device zone (Pacific/Auckland) has no such gap, so for this one test the process
    // zone is switched to Apia and put back afterwards; the pin in vite.config.js is not touched.
    const pinned = process.env.TZ;
    process.env.TZ = 'Pacific/Apia';
    try {
      // Guard the fixture: if this runtime ignores a runtime TZ change the test would prove nothing.
      expect(new Date('2011-12-30T00:00:00').getDate()).toBe(31);
      vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
      vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(false);
      vi.spyOn(api, 'get').mockResolvedValue([{ id: 't-1', night_date: '2011-12-30', duration_s: 42 }]);
      renderAsAdmin(<TimelapseCard childId="kid-1" nightDate="2011-12-30" />, { settings: { timezone: LA } });
      expect(await screen.findByRole('button', { name: 'Fri, 30 Dec · 42s, play timelapse' })).toBeInTheDocument();
    } finally {
      process.env.TZ = pinned;
    }
  });
});

describe('CameraTile — the snooze end time', () => {
  // A mute that ends at a fixed wall-clock instant, a few hours from now.
  const snoozedUntil = Date.now() + 3 * 60 * 60 * 1000;
  const expected = (zone, withZone) => new Intl.DateTimeFormat('en-AU', {
    timeZone: zone, hour: 'numeric', minute: '2-digit', ...(withZone ? { timeZoneName: 'short' } : null),
  }).format(snoozedUntil);
  const mount = (timezone) => renderAsAdmin(<LiveMonitor />, {
    settings: { timezone },
    cameras: [{ id: 'c1', name: 'Nursery', mediamtx_path: 'p1', alerts_snoozed_until: snoozedUntil }],
  });

  test('★ the mute\'s end is shown in HOME time with the label', () => {
    mount(LA);
    // Guard the fixture: the two zones must read differently, or the assertion below proves nothing.
    expect(expected(LA, true)).not.toBe(expected(DEVICE, true));
    expect(screen.getByTitle(/Alerts muted until/).getAttribute('title')).toBe(`Alerts muted until ${expected(LA, true)}`);
  });

  test('★ no label when the device is at home', () => {
    mount(DEVICE);
    const title = screen.getByTitle(/Alerts muted until/).getAttribute('title');
    expect(title).toBe(`Alerts muted until ${expected(DEVICE, false)}`);
    expect(title).not.toMatch(/GMT|NZST|NZDT/);
  });
});

// #1384: the sleep screens were in home time but said nothing about it on a phone in another zone, beside a review screen and
// an alert list that did.
describe('the sleep screens', () => {
  const night = {
    night_date: '2026-08-30', status: 'ok', in_progress: false, onset_at: X, wake_at: '2026-08-31 13:15:00',
    window_start: '2026-08-31 01:30:00', window_end: '2026-08-31 14:00:00', asleep_minutes: 675, coverage_minutes: 750,
    wake_count: 0, longest_stretch_minutes: 675, segments: [], wakes: [], visits: [], alerts: [], wakeClips: [],
  };
  const PENDING = { night_date: night.night_date, state: 'ask', onset_at: X, wake_at: night.wake_at };
  const serve = () => vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(
    path.includes('/sleep/live') ? { scope: 'last', night } : path.includes('/sleep?nights=') ? { nights: [] }
      : path.includes('/review/pending') ? PENDING
        : path.includes('/sleep/2') ? night : path.includes('/insights') ? null : []));
  const detail = (timezone) => {
    serve();
    return renderAsAdmin(<Routes><Route path="/children/:id/sleep" element={<SleepDetail />} /></Routes>,
      { kids: [{ id: 'k1', name: 'Child A' }], settings: { timezone }, route: '/children/k1/sleep?date=2026-08-30' });
  };

  test('★ the night page labels its times when the device is elsewhere', async () => {
    detail(LA);
    expect(await screen.findByText('7:00 pm GMT-7 – 6:15 am GMT-7')).toBeInTheDocument();
  });

  test('★ and adds nothing when the device is at home', async () => {
    detail(DEVICE);
    expect(await screen.findByText('2:00 pm – 1:15 am')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/GMT|NZST|NZDT/);
  });

  test('★ the "why this score" list labels its times too', async () => {
    const score = { version: 2, score: 80, band: 'good', components: [], early_estimate: false, provisional: true };
    const { user } = renderAsAdmin(<SleepScoreCard night={{ ...night, score }} />, { settings: { timezone: LA } });
    await user.click(screen.getByRole('button', { name: /why this score/i }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('7:00 pm GMT-7');
    expect(dialog.textContent).toContain('6:15 am GMT-7');
    expect(dialog.textContent).toContain('10:00 am GMT-7'); // when a provisional score is final
  });

  test('★ and so do the times inside the night summary', () => {
    const summary = { headline: { key: 'typical' }, seed: 0, observations: [{ key: 'sleep_span', params: { onset_at: X, wake_at: night.wake_at } }] };
    const first = renderAsAdmin(<SleepScoreCard night={{ ...night, summary }} />, { settings: { timezone: LA } });
    expect(document.querySelector('.sleep-night-card__blurb')).toHaveTextContent(/7:00 pm GMT-7.*6:15 am GMT-7/);
    first.unmount();
    renderAsAdmin(<SleepScoreCard night={{ ...night, summary }} />, { settings: { timezone: DEVICE } });
    expect(document.querySelector('.sleep-night-card__blurb').textContent).not.toMatch(/GMT|NZST|NZDT/);
  });

  test('★ the child page\'s morning question names the zone', async () => {
    serve();
    renderAsAdmin(<Routes><Route path="/children/:id" element={<ChildDetail />} /></Routes>,
      { kids: [{ id: 'k1', name: 'Child A' }], settings: { timezone: LA }, route: '/children/k1' });
    expect(await screen.findByText('Up at 6:15 am GMT-7. Is that right?')).toBeInTheDocument();
  });
});
