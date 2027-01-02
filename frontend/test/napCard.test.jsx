// The nap card on a child's page (#1412): components/NapCard.jsx. The rules themselves are the server's
// (backend/test/naps.test.js); here the server is a small stand-in that keeps naps and can be told to refuse.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within, fireEvent, act } from '@testing-library/react';
import { Routes, Route, useNavigate } from 'react-router-dom';
import { renderAs, renderAsAdmin, forEachRole, enabledButton } from './helpers/render.jsx';
import NapCard from '../src/components/NapCard.jsx';
import ChildDetail from '../src/pages/ChildDetail.jsx';
import { api } from '../src/lib/api.js';

// 14:00 on Wed 15 July in Melbourne (UTC+10). The suite's own clock is Auckland's, two hours ahead, so a time read in the
// device's zone is visibly wrong everywhere below.
const NOW = '2026-07-15T04:00:00Z';
const TODAY = { id: 'n1', started_at: '2026-07-15 00:05:50', ended_at: '2026-07-15 01:10:10' }; // 10:05 – 11:10
const EARLIER = { id: 'n2', started_at: '2026-07-13 03:00:00', ended_at: '2026-07-13 03:45:00' }; // Mon 13:00 – 13:45
const RUNNING = { id: 'r', started_at: '2026-07-15 03:05:00', ended_at: null }; // 13:05

const refusal = (status, code, message = code) => Object.assign(new Error(message), { status, data: { code } });
let server;
const answer = (over = {}) => ({ running: null, naps: [], soundAlerts: 'on', soundCanBeHeld: false, ...over });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
  server = answer();
  vi.spyOn(api, 'get').mockImplementation(async () => structuredClone(server));
  vi.spyOn(api, 'post').mockImplementation(async (url) => {
    if (url.endsWith('/end')) {
      server = { ...server, naps: [{ ...server.running, ended_at: '2026-07-15 04:00:00' }, ...server.naps], running: null };
    } else server = { ...server, running: RUNNING };
    return {};
  });
  vi.spyOn(api, 'patch').mockResolvedValue({});
  vi.spyOn(api, 'del').mockImplementation(async () => { server = { ...server, naps: [] }; return null; });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const card = <NapCard childId="kid" />;
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const row = (name) => screen.findByRole('button', { name });
const dialog = () => screen.findByRole('dialog');

describe('starting and ending', () => {
  test('★ #1412 either role starts a nap and ends it, with no time sent: "now" is the server\'s', async () => {
    await forEachRole(async (_name, who) => {
      server = answer();
      api.post.mockClear();
      const { user, unmount } = renderAs(who, card);
      await user.click(await enabledButton('Start nap'));
      expect(await screen.findByText(/^Napping since 1:05\s?pm/i)).toBeInTheDocument();
      await user.click(await enabledButton('End nap'));
      expect(await screen.findByText('Finished naps today: 55m')).toBeInTheDocument();
      expect(await enabledButton('Start nap')).toBeInTheDocument();
      expect(api.post.mock.calls).toEqual([['/children/kid/naps'], ['/children/kid/naps/r/end']]);
      unmount();
    });
  });

  test('the second tap of a double tap on Start does not end the nap', async () => {
    const { user } = renderAsAdmin(card);
    await user.click(await enabledButton('Start nap'));
    await user.click(await screen.findByRole('button', { name: 'End nap' }));
    await enabledButton('End nap');
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['Start nap', answer(), { running: RUNNING }, 'nap.already_running', /^Napping since/],
    ['End nap', answer({ running: RUNNING }), { running: null, naps: [TODAY] }, 'nap.already_ended', /^Finished naps today/],
  ])('★ #1412 %s after another person got there first: says so and shows what is true now', async (button, before, after, code, shows) => {
    server = before;
    const { user } = renderAsAdmin(card);
    await enabledButton(button);
    api.post.mockImplementation(async () => { server = answer(after); throw refusal(409, code, 'someone was first'); });
    await user.click(screen.getByRole('button', { name: button }));
    expect(await screen.findByText('someone was first')).toBeInTheDocument();
    expect(await screen.findByText(shows)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: button })).toBeNull();
  });

  test('★ #1412 a nap too old to end now asks for the real end, and sends that', async () => {
    server = answer({ running: { ...RUNNING, started_at: '2026-07-14 03:05:00' } });
    api.post.mockImplementationOnce(async () => { throw refusal(400, 'nap.too_long'); });
    const { user } = renderAsAdmin(card);
    await user.click(await enabledButton('End nap'));
    await dialog();
    expect(screen.getByLabelText('End')).toHaveValue('2026-07-14T13:05');
    expect(screen.getByLabelText('End')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    type('End', '2026-07-14T14:20');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.post).toHaveBeenLastCalledWith('/children/kid/naps/r/end', { end: '2026-07-14T14:20' });
  });

  test('"Ended earlier" on a nap someone else has just ended closes the dialog and shows the card as it is now', async () => {
    server = answer({ running: RUNNING });
    const { user } = renderAsAdmin(card);
    await user.click(await enabledButton('Ended earlier'));
    await dialog();
    type('End', '2026-07-15T13:40');
    api.post.mockImplementation(async () => { server = answer({ naps: [TODAY] }); throw refusal(409, 'nap.already_ended', 'ended already'); });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('ended already')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await enabledButton('Start nap')).toBeInTheDocument();
  });
});

describe('the list and its form', () => {
  test('naps read in the home timezone, with a length that agrees with the times shown and today\'s total', async () => {
    server = answer({ naps: [TODAY, EARLIER] });
    renderAsAdmin(card);
    // 64 min 20 s on the clock; 10:05 to 11:10 on the screen.
    expect(await row(/^10:05\s?am.* – 11:10\s?am.*, Today · 1h 5m/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^1:00\s?pm.* – 1:45\s?pm.*, Mon.* · 45m/i })).toBeInTheDocument();
    expect(screen.getByText('Finished naps today: 1h 5m')).toBeInTheDocument();
  });

  test('the newest three are listed, the rest on request', async () => {
    server = answer({ naps: [1, 2, 3, 4].map((n) => ({ ...EARLIER, id: `n${n}` })) });
    const { user } = renderAsAdmin(card);
    expect(await screen.findAllByRole('button', { name: /Edit nap$/ })).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Show all from the last 7 days' }));
    expect(screen.getAllByRole('button', { name: /Edit nap$/ })).toHaveLength(4);
  });

  test('a past nap needs both times', async () => {
    const { user } = renderAsAdmin(card);
    await user.click(await enabledButton('Add past nap'));
    type('Start', '2026-07-14T09:00');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    type('End', '2026-07-14T10:00');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/children/kid/naps', { start: '2026-07-14T09:00', end: '2026-07-14T10:00' }));
  });

  test('★ #1412 an edit sends only the time that was changed', async () => {
    server = answer({ naps: [TODAY] });
    const { user } = renderAsAdmin(card);
    await user.click(await row(/^10:05/));
    expect(screen.getByLabelText('Start')).toHaveValue('2026-07-15T10:05');
    type('Start', '2026-07-15T09:00');
    type('Start', '2026-07-15T10:05');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    type('End', '2026-07-15T11:30');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/children/kid/naps/n1', { end: '2026-07-15T11:30' }));
  });

  test('editing a running nap offers its start only', async () => {
    server = answer({ running: RUNNING });
    const { user } = renderAsAdmin(card);
    await user.click(await enabledButton('Edit'));
    expect(screen.getByLabelText('Start')).toHaveValue('2026-07-15T13:05');
    expect(screen.queryByLabelText('End')).toBeNull();
  });

  test('a refused time stays in the form with the reason, and the card behind is read again', async () => {
    server = answer({ naps: [TODAY] });
    api.patch.mockImplementation(async () => { server = answer({ naps: [TODAY, EARLIER] }); throw refusal(409, 'nap.overlaps', 'overlaps another'); });
    const { user } = renderAsAdmin(card);
    await user.click(await row(/^10:05/));
    type('End', '2026-07-15T11:30');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await within(await dialog()).findByText('overlaps another')).toBeInTheDocument();
    expect(screen.getByLabelText('End')).toHaveValue('2026-07-15T11:30');
    await waitFor(() => expect(screen.getAllByRole('button', { name: /Edit nap$/, hidden: true })).toHaveLength(2));
  });

  test('delete asks first; either role may; one already deleted elsewhere is no error', async () => {
    await forEachRole(async (_name, who) => {
      server = answer({ naps: [TODAY] });
      api.del.mockClear();
      const { user, unmount } = renderAs(who, card);
      await user.click(await row(/^10:05/));
      await user.click(screen.getByRole('button', { name: 'Delete nap' }));
      expect(api.del).not.toHaveBeenCalled();
      if (who.role === 'caregiver') api.del.mockImplementationOnce(async () => { server = answer(); throw refusal(404, 'nap.not_found', 'gone'); });
      await user.click(screen.getByRole('button', { name: 'Delete' }));
      expect(await screen.findByText('No naps in the last 7 days.')).toBeInTheDocument();
      expect(api.del).toHaveBeenCalledWith('/children/kid/naps/n1');
      expect(screen.queryByText('gone')).toBeNull();
      unmount();
    });
  });
});

describe('whether a cry can alert', () => {
  const cry = /cry alerts/i;
  test.each([
    ['off', false, true], ['no_camera', false, true], ['outside_hours', false, true], ['silenced', false, true],
    ['on', true, true], ['on', false, false], ['a state from a newer server', false, false],
  ])('★ #1412 running, soundAlerts %s, soundCanBeHeld %s: warns %s', async (soundAlerts, soundCanBeHeld, warns) => {
    server = answer({ running: RUNNING, soundAlerts, soundCanBeHeld });
    renderAsAdmin(card);
    await screen.findByText(/^Napping since/);
    expect(screen.queryAllByText(cry)).toHaveLength(warns ? 1 : 0);
  });

  test('no warning without a running nap', async () => {
    server = answer({ soundAlerts: 'off' });
    renderAsAdmin(card);
    await enabledButton('Start nap');
    expect(screen.queryByText(cry)).toBeNull();
  });

  test('★ #1412 the warning appears on an open card when the nap stops lifting the hold', async () => {
    vi.useFakeTimers({ now: new Date(NOW) });
    server = answer({ running: RUNNING });
    renderAsAdmin(card);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText(/^Napping since/)).toBeInTheDocument();
    expect(screen.queryByText(cry)).toBeNull();
    server = answer({ running: RUNNING, soundCanBeHeld: true });
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.getByText(cry)).toBeInTheDocument();
  });
});

describe('loading, failing, and the wrong answer', () => {
  test('★ #1412 before the timezone is known no time is shown or offered; then it is', async () => {
    server = answer({ running: RUNNING, naps: [TODAY] });
    const { rerenderWith } = renderAsAdmin(card, { settings: { timezone: 'UTC' }, settingsLoaded: false, loading: true });
    await act(async () => {});
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByText(/\d:\d\d/)).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    rerenderWith({ settings: { timezone: 'Australia/Melbourne' }, settingsLoaded: true, loading: false });
    expect(screen.getByText(/^Napping since 1:05/)).toBeInTheDocument();
  });

  test('settings that failed to load give a Retry that asks for them again', async () => {
    const view = renderAsAdmin(card, { settingsLoaded: false });
    await view.user.click(await enabledButton('Retry'));
    expect(view.settingsValue.refresh).toHaveBeenCalled();
    expect(screen.queryByText('No naps in the last 7 days.')).toBeNull();
  });

  test('a failed load says so and is not "no naps"; Retry recovers', async () => {
    api.get.mockRejectedValueOnce(new Error('naps down'));
    const { user } = renderAsAdmin(card);
    expect(await screen.findByText('naps down')).toBeInTheDocument();
    expect(screen.queryByText('No naps in the last 7 days.')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No naps in the last 7 days.')).toBeInTheDocument();
  });

  test('★ #1412 an answer sent before a tap does not undo it', async () => {
    vi.useFakeTimers({ now: new Date(NOW) });
    renderAsAdmin(card);
    await act(() => vi.advanceTimersByTimeAsync(0));
    let late;
    api.get.mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }));
    await act(() => vi.advanceTimersByTimeAsync(60_000)); // the poll goes out and hangs
    fireEvent.click(screen.getByRole('button', { name: 'Start nap' }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    await act(async () => late(answer()));
    expect(screen.getByText(/^Napping since/)).toBeInTheDocument();
  });

  // ChildDetail is not remounted when only :id changes, so without its key the card would keep child A's nap while B's loads.
  test('★ #1412 on the page, one child\'s nap, loaded or late, is not shown on another, and a failure stays on the card', async () => {
    let lateA;
    let failB;
    api.get.mockImplementation((url) => {
      if (url === '/children/a/naps') return new Promise((resolve) => { lateA = resolve; });
      if (url === '/children/b/naps') return new Promise((_resolve, reject) => { failB = reject; });
      return Promise.resolve(url === '/cameras/alerts' ? [] : null);
    });
    function Jump() { const go = useNavigate(); return ['a', 'b'].map((to) => <button key={to} type="button" onClick={() => go(`/children/${to}`)}>to {to}</button>); }
    const kids = [{ id: 'a', name: 'Child A' }, { id: 'b', name: 'Child B' }];
    const { user } = renderAsAdmin(
      <Routes><Route path="/children/:id" element={<><Jump /><ChildDetail /></>} /></Routes>, { route: '/children/a', kids });
    await waitFor(() => expect(lateA).toBeDefined());
    await act(async () => lateA(answer({ running: RUNNING })));
    expect(screen.getByText(/^Napping since/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'to b' }));
    expect(screen.queryByText(/^Napping since/)).toBeNull();
    await act(async () => failB(new Error('naps down')));
    expect(screen.getByText('naps down')).toBeInTheDocument();
    expect(await screen.findByText('No alerts for Child B yet.')).toBeInTheDocument();
    lateA = undefined;
    await user.click(screen.getByRole('button', { name: 'to a' }));
    await waitFor(() => expect(lateA).toBeDefined());
    await user.click(screen.getByRole('button', { name: 'to b' }));
    await act(async () => lateA(answer({ running: RUNNING })));
    expect(screen.queryByText(/^Napping since/)).toBeNull();
  });
});
