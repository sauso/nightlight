// What the web app does for a TV session (#1237 phase 2; planning/tv-pairing-design.md §6.4, §8). The server refuses a TV session
// everything but the live cameras (backend/src/middleware/auth.js tvAllowed); this file pins that the FRONTEND never asks.
//
// REAL: api.js against a stubbed fetch (the 401/403 rules), the real providers and shell over a mocked api module (the gates),
// Account and Settings → Users (the sessions rows). STUBBED: the two players, push and the Tailscale lookup (so a test can see
// whether they were CALLED), fetch.
// NOT TESTED: the server (its own tests walk every route as a TV), a real TV.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within, act } from '@testing-library/react';
import { HashRouter, Routes, Route } from 'react-router-dom';
import { useContext } from 'react';
import App, { Protected } from '../src/App.jsx';
import Account from '../src/pages/Account.jsx';
import SettingsUsers from '../src/pages/SettingsUsers.jsx';
import Settings from '../src/pages/Settings.jsx';
import { AuthContext } from '../src/lib/AuthContext.jsx';
import { CamerasProvider, CamerasContext } from '../src/lib/CamerasContext.jsx';
import { api, setToken } from '../src/lib/api.js';
import { renderAs, renderAsAdmin, renderAsCaregiver, ADMIN, CAREGIVER } from './helpers/render.jsx';
import * as nativeBridge from '../src/lib/nativeBridge.js';
import * as push from '../src/lib/pushNotifications.js';
import { markTvMode, resetTvModeForTests } from '../src/lib/tvMode.js';

vi.mock('../src/components/WhepPlayer.jsx', async () => {
  const React = await import('react');
  return { default: (props) => React.createElement('div', { 'data-testid': `whep-${props.mediamtxPath}` }) };
});
vi.mock('../src/components/HlsPlayer.jsx', async () => {
  const React = await import('react');
  return { default: (props) => React.createElement('div', { 'data-testid': `hls-${props.mediamtxPath}` }) };
});

const TV_USER = { id: 'u1', username: 'nanny', role: 'caregiver', kind: 'tv' };
const CAMERAS = [{ id: 'c1', name: 'Nursery', mediamtx_path: 'p1', status: { ready: true } }];

beforeEach(() => resetTvModeForTests());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  setToken(null);
  window.location.hash = '';
  delete window.Capacitor;
});

// ---------------------------------------------------------------------------------------------
describe('Protected: a signed-out visitor, and a TV session on a screen it cannot use', () => {
  const where = (user) => renderAs(user, (
    <Routes>
      <Route path="/login" element={<div>login-page</div>} />
      <Route path="/tv/pair" element={<div>pair-page</div>} />
      <Route path="/tv" element={<Protected allowTv><div>tv-page</div></Protected>} />
      <Route path="/other" element={<Protected><div>other-page</div></Protected>} />
    </Routes>
  ), { route: '/other' });

  test('★ signed out on a phone or browser: /login', () => {
    where(null);
    expect(screen.getByText('login-page')).toBeTruthy();
  });

  test('★ signed out on a TV: /tv/pair', () => {
    markTvMode();
    where(null);
    expect(screen.getByText('pair-page')).toBeTruthy();
  });

  test.each([['admin', ADMIN], ['caregiver', CAREGIVER]])('a %s sees an ordinary screen', (_n, who) => {
    where(who);
    expect(screen.getByText('other-page')).toBeTruthy();
  });

  test('★ a TV session is sent from an ordinary screen to /tv (where it may stay)', () => {
    where(TV_USER);
    expect(screen.getByText('tv-page')).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------------------------
describe('CamerasProvider on a TV session', () => {
  function Probe() {
    const ctx = useContext(CamerasContext);
    return <div data-testid="seen">{`${ctx.loaded}|${ctx.error}|${ctx.cameras.map((c) => c.name).join(',')}|${ctx.kids.length}`}</div>;
  }
  const mountWith = (user) => render(
    <AuthContext.Provider value={{ user }}><CamerasProvider><Probe /></CamerasProvider></AuthContext.Provider>
  );
  function mockApi({ childrenForbidden }) {
    return vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/children') {
        if (childrenForbidden) throw Object.assign(new Error('This TV sign-in can only show the live cameras.'), { status: 403 });
        return [{ id: 'k1', name: 'A child' }];
      }
      if (path === '/cameras') return CAMERAS;
      throw new Error(`unexpected ${path}`);
    });
  }

  test('★ makes NO /children call, and shows the cameras even though children would answer 403', async () => {
    const get = mockApi({ childrenForbidden: true });
    mountWith(TV_USER);
    await waitFor(() => expect(screen.getByTestId('seen').textContent).toBe('true||Nursery|0'));
    expect(get.mock.calls.map(([p]) => p)).not.toContain('/children');
  });

  test('★ control: anyone else still reads the children with the cameras (and a 403 would fail the whole load)', async () => {
    const get = mockApi({ childrenForbidden: false });
    mountWith(ADMIN);
    await waitFor(() => expect(screen.getByTestId('seen').textContent).toBe('true||Nursery|1'));
    expect(get.mock.calls.map(([p]) => p)).toContain('/children');
  });

  test('the 15 second poll keeps skipping the children (the timer must not keep the first render\'s answer)', async () => {
    vi.useFakeTimers();
    const get = mockApi({ childrenForbidden: true });
    mountWith(TV_USER);
    await act(async () => { await vi.advanceTimersByTimeAsync(31000); });
    expect(get.mock.calls.filter(([p]) => p === '/cameras').length).toBeGreaterThanOrEqual(3);
    expect(get.mock.calls.map(([p]) => p)).not.toContain('/children');
  });
});

// ---------------------------------------------------------------------------------------------
describe('the whole app as a TV session', () => {
  // The routes the server lets a TV session reach (backend/src/middleware/auth.js, tvAllowed), written out here on purpose and NOT
  // read from the backend: an independent list, so a new call from the TV screen has to be argued for in two places.
  // '/auth/status' is a PUBLIC route (the server never runs its guards for it), so a TV session may call it.
  const TV_GET = new Set(['/auth/me', '/auth/status', '/about', '/settings', '/cameras']);
  const TV_POST = new Set(['/auth/media-token', '/auth/logout']);
  const PAIR_POST = (path) => (path === '/auth/device/start'
    ? { device_code: 'd', user_code: 'BCDF-GHJK', expires_in: 600, interval: 3 }
    : { status: 'pending' });

  let seen;
  function boot(me, { tv = true, token = true, post } = {}) {
    seen = [];
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(tv);
    vi.spyOn(nativeBridge, 'isTelevision').mockResolvedValue(tv);
    vi.spyOn(nativeBridge, 'hasActiveBackgroundAudio').mockReturnValue(false);
    vi.spyOn(push, 'initPushNotifications').mockResolvedValue(undefined);
    vi.spyOn(nativeBridge, 'syncTailscaleEndpoint').mockResolvedValue(null);
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      seen.push(['GET', String(path)]);
      const p = String(path);
      if (p === '/auth/me') return me;
      if (p === '/auth/status') return { needsSetup: false, demo: false };
      if (p === '/settings') return { app_name: 'Nightlight', timezone: 'UTC', temp_unit: 'C' };
      if (p === '/cameras') return CAMERAS;
      if (p === '/about') return { stunServers: [] };
      return null;
    });
    vi.spyOn(api, 'post').mockImplementation(async (path, body) => {
      seen.push(['POST', String(path)]);
      return post ? post(path, body) : { token: 'm', expires_in: 3600 };
    });
    setToken(token ? 't' : null);
    window.location.hash = '#/';
    return render(<HashRouter><App /></HashRouter>);
  }

  test('★ a TV session\'s screen asks only for what the server allows, never starts push or the Tailscale lookup, and stays on /tv', async () => {
    boot(TV_USER);
    await screen.findByText('Nursery');
    // give any late effect a moment to show itself
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    expect(window.location.hash).toBe('#/tv');
    for (const [method, path] of seen) {
      const allowed = method === 'GET' ? TV_GET : TV_POST;
      expect(allowed.has(path), `${method} ${path} is refused to a TV session by the server`).toBe(true);
    }
    expect(push.initPushNotifications).not.toHaveBeenCalled();
    expect(nativeBridge.syncTailscaleEndpoint).not.toHaveBeenCalled();
  });

  test('★ control: the same shell for a phone user does start both (so the gate above is what stopped them)', async () => {
    boot(CAREGIVER, { tv: false });
    await waitFor(() => expect(document.querySelector('.app-shell')).toBeTruthy());
    await waitFor(() => expect(push.initPushNotifications).toHaveBeenCalled());
    expect(nativeBridge.syncTailscaleEndpoint).toHaveBeenCalled();
  });

  test('★ a TV session opened on a phone screen (/cameras) is moved to /tv and the phone shell never mounts', async () => {
    boot(TV_USER, { tv: false });
    window.location.hash = '#/cameras';
    await screen.findByText('Nursery');
    expect(window.location.hash).toBe('#/tv');
    expect(document.querySelector('.app-shell')).toBeNull();
  });

  test('★ a signed-out TV lands on the pairing screen, not the password page; a signed-out browser lands on /login', async () => {
    boot(null, { tv: true, token: false, post: PAIR_POST });
    await screen.findByText('BCDF-GHJK');
    expect(window.location.hash).toBe('#/tv/pair');
  });

  test('...while a signed-out browser (not a TV) is sent to the sign-in page', async () => {
    boot(null, { tv: false, token: false });
    await screen.findByLabelText(/username/i);
    expect(window.location.hash).toBe('#/login');
  });

  test('the remote\'s Back leaves the app from the pairing screen (it is a root, there is nothing behind it)', async () => {
    let backButton;
    const exitApp = vi.fn();
    window.Capacitor = { Plugins: { App: { addListener: vi.fn((name, fn) => { if (name === 'backButton') backButton = fn; return Promise.resolve({ remove: vi.fn() }); }), exitApp } } };
    boot(null, { tv: true, token: false, post: PAIR_POST });
    await screen.findByText('BCDF-GHJK');
    await waitFor(() => expect(window.Capacitor.Plugins.App.addListener).toHaveBeenCalled());
    act(() => { backButton(); });
    expect(exitApp).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------------------------
describe('the Settings hub offers Connect a TV to every signed-in user', () => {
  beforeEach(() => {
    vi.spyOn(api, 'get').mockResolvedValue({ version: '1' });
  });
  test.each([['admin', renderAsAdmin], ['caregiver', renderAsCaregiver]])('%s: the row is there and opens /pair', async (_n, mount) => {
    const view = mount(<><Routes>
      <Route path="/settings" element={<Settings />} />
      <Route path="/pair" element={<div>pair-page</div>} />
    </Routes></>, { route: '/settings' });
    await view.user.click(await screen.findByRole('button', { name: /Connect a TV/ }));
    expect(await screen.findByText('pair-page')).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------------------------
describe('sessions lists show a TV as a TV', () => {
  const agoIso = (ms) => new Date(Date.now() - ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, '');
  const SESSIONS = [
    { id: 's1', device: 'Chrome on Windows', is_current: true, kind: 'user', label: null, paired_from: null, created_at: agoIso(86400000), last_seen_at: agoIso(20000) },
    { id: 's2', device: 'Chrome on Android TV', is_current: false, kind: 'tv', label: 'Living <b>room</b>', paired_from: 'Safari on iPhone', created_at: agoIso(2 * 3600000), last_seen_at: agoIso(3 * 3600000) },
    { id: 's3', device: 'Chrome on Android TV', is_current: false, kind: 'tv', label: 'TV', paired_from: null, created_at: agoIso(2 * 3600000), last_seen_at: agoIso(3 * 3600000) },
  ];

  describe('Account', () => {
    let del;
    const mockSessions = (list) => vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/auth/sessions') return list;
      if (path === '/auth/me/mfa') return { enabled: false, backup_codes_remaining: 0 };
      return null;
    });
    beforeEach(() => {
      mockSessions(SESSIONS);
      vi.spyOn(api, 'post').mockResolvedValue({});
      del = vi.spyOn(api, 'del').mockResolvedValue({});
    });

    test('★ a TV row shows its label as TEXT, "TV" and where it was connected from, not the browser string', async () => {
      renderAsAdmin(<Account />, { route: '/account' });
      const row = (await screen.findByText(/Living <b>room<\/b> \(TV\)/)).closest('.list-row');
      expect(row.querySelector('b')).toBeNull(); // text, not markup
      expect(within(row).getByText(/Connected from Safari on iPhone, /)).toBeTruthy();
      expect(within(row).queryByText(/Chrome on Android TV/)).toBeNull();
      expect(within(row).getByRole('button', { name: 'Disconnect' })).toBeTruthy();
    });

    test('a TV signed in by password says so, and a TV called just "TV" is not "TV (TV)"', async () => {
      renderAsAdmin(<Account />, { route: '/account' });
      const row = (await screen.findByText(/Signed in with a password, /)).closest('.list-row');
      expect(within(row).getByText('TV')).toBeTruthy();
    });

    test('★ ending another device asks first, with the TV sentence, when the account has a TV; cancelling ends nothing', async () => {
      // s1 is not the current session here, so it is "another device"
      mockSessions([{ ...SESSIONS[0], is_current: false }, SESSIONS[1]]);
      const v2 = renderAsAdmin(<Account />, { route: '/account' });
      const row = (await screen.findByText('Chrome on Windows')).closest('.list-row');
      await v2.user.click(within(row).getByRole('button', { name: 'Sign out' }));
      expect(await screen.findByText(/This also disconnects any TV it connected\./)).toBeTruthy();
      expect(del).not.toHaveBeenCalled();
      await v2.user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(del).not.toHaveBeenCalled();
      await v2.user.click(within(row).getByRole('button', { name: 'Sign out' }));
      await v2.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign out' }));
      await waitFor(() => expect(del).toHaveBeenCalledWith('/auth/sessions/s1'));
    });

    test('★ the sentence is also in the confirmation for signing out THIS device when a TV is listed, and absent when none is', async () => {
      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
      const view = renderAsAdmin(<Account />, { route: '/account' });
      const row = (await screen.findByText(/Chrome on Windows/)).closest('.list-row');
      await view.user.click(within(row).getByRole('button', { name: 'Sign out' }));
      expect(confirmSpy.mock.calls[0][0]).toContain('This also disconnects any TV it connected.');
      view.unmount();

      mockSessions([SESSIONS[0]]);
      const v2 = renderAsAdmin(<Account />, { route: '/account' });
      const row2 = (await screen.findByText(/Chrome on Windows/)).closest('.list-row');
      await v2.user.click(within(row2).getByRole('button', { name: 'Sign out' }));
      expect(confirmSpy.mock.calls[1][0]).not.toContain('TV');
    });
  });

  describe('Settings → Users (admin)', () => {
    test('★ shows the TV row, and revoking a phone\'s session of an account with a TV carries the sentence', async () => {
      const users = [{ id: ADMIN.id, username: 'nacho', role: 'admin', first_name: 'Nacho', photo: null }];
      const sessions = [
        { ...SESSIONS[0], user_id: ADMIN.id, is_current: false },
        { ...SESSIONS[1], user_id: ADMIN.id },
      ];
      vi.spyOn(api, 'get').mockImplementation(async (path) => (path === '/auth/users' ? users : path === '/auth/sessions/all' ? sessions : null));
      const del = vi.spyOn(api, 'del').mockResolvedValue({});
      const view = renderAsAdmin(<Routes><Route path="/settings/users" element={<SettingsUsers />} /></Routes>, { route: '/settings/users' });
      await view.user.click(await screen.findByRole('button', { name: /^Show sessions for Nacho, / }));
      const tvRow = screen.getByText(/Living <b>room<\/b> \(TV\)/).closest('.list-row');
      expect(within(tvRow).getByText(/Connected from Safari on iPhone, /)).toBeTruthy();
      const phoneRow = screen.getByText('Chrome on Windows').closest('.list-row');
      await view.user.click(within(phoneRow).getByRole('button', { name: 'Sign out' }));
      expect(await screen.findByText(/This also disconnects any TV it connected\./)).toBeTruthy();
      expect(del).not.toHaveBeenCalled();
      await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign out' }));
      await waitFor(() => expect(del).toHaveBeenCalledWith('/auth/sessions/s1'));
    });
  });
});
