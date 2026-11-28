// The routes a signed-OUT visitor may see, and what a TV does with them (#1237 phase 2, code review of PR #1243).
//
// 1. THE COLD-START RACE. A TV that starts with an expired sign-in has /auth/me refused (a 401) before the shell's isTelevision()
//    answer is back, so api.js sends it to /login while "this is a TV" is still false. The shared /login form makes an ORDINARY
//    session, which is exactly what the pairing screen's own form exists to avoid (design §6.3). So /login must move a TV on to
//    /tv/pair even when the TV answer arrives AFTER the page has drawn. The TV check here is DELAYED on purpose: an answer that
//    resolves at once hides the race.
// 2. EVERY PUBLIC ROUTE meets a TV session: it bypasses Protected, so each one is checked on its own.
//
// REAL: App (shell, routes, providers), api.js and lib/tvMode.js for the race (fetch is stubbed, the 401 is the real path).
// STUBBED: the players, the native shell's answers, push and the Tailscale lookup.
// NOT TESTED: a real TV or the real shell.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { HashRouter } from 'react-router-dom';
import App from '../src/App.jsx';
import { api, setToken } from '../src/lib/api.js';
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

const CAMERAS = [{ id: 'c1', name: 'Nursery', mediamtx_path: 'p1', status: { ready: true } }];
const TV_USER = { id: 'u1', username: 'nanny', role: 'caregiver', kind: 'tv' };

beforeEach(() => {
  resetTvModeForTests();
  vi.spyOn(nativeBridge, 'hasActiveBackgroundAudio').mockReturnValue(false);
  vi.spyOn(push, 'initPushNotifications').mockResolvedValue(undefined);
  vi.spyOn(nativeBridge, 'syncTailscaleEndpoint').mockResolvedValue(null);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetTvModeForTests();
  setToken(null);
  window.location.hash = '';
});

const json = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
const noUsernameField = () => expect(screen.queryByLabelText(/username/i)).toBeNull();

describe('★ the cold-start race: a 401 before the TV answer', () => {
  // The real api.js and a stubbed fetch: the redirect to #/login under test is api.js's own, taken while the flag is false.
  function stubServer() {
    const fetchMock = vi.fn(async (url) => {
      if (url === '/api/auth/me') return json(401, { error: 'Unauthorized' });
      if (url === '/api/auth/status') return json(200, { needsSetup: false, demo: false });
      if (url === '/api/settings') return json(200, { app_name: 'Nightlight', timezone: 'UTC', temp_unit: 'C' });
      if (url === '/api/auth/device/start') return json(200, { device_code: 'd', user_code: 'BCDF-GHJK', expires_in: 600, interval: 3 });
      if (url === '/api/auth/device/poll') return json(200, { status: 'pending' });
      return json(200, {});
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  test('★ an expired sign-in lands on /login, the TV answer arrives LATE and true: the app ends on /tv/pair with no usable /login form', async () => {
    const fetchMock = stubServer();
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(true);
    let answer;
    vi.spyOn(nativeBridge, 'isTelevision').mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    setToken('expired-token');
    window.location.hash = '#/';
    render(<HashRouter><App /></HashRouter>);

    // The refusal arrives first and api.js, not knowing yet that this is a TV, sends the page to /login.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/auth/me', expect.anything()));
    await waitFor(() => expect(window.location.hash).toBe('#/login'));
    noUsernameField();

    // Now the shell says television.
    await act(async () => { answer(true); });
    expect(await screen.findByText('BCDF-GHJK')).toBeTruthy();
    expect(window.location.hash).toBe('#/tv/pair');
    noUsernameField();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
  });

  test('the same TV that is NOT a TV (the shell says no) keeps the ordinary /login', async () => {
    stubServer();
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(true);
    vi.spyOn(nativeBridge, 'isTelevision').mockImplementation(async () => false);
    setToken('expired-token');
    window.location.hash = '#/';
    render(<HashRouter><App /></HashRouter>);
    expect(await screen.findByLabelText(/username/i)).toBeTruthy();
    expect(window.location.hash).toBe('#/login');
  });

  test('★ /login is reactive: it is already on screen when the page learns it is a TV, and moves on by itself', async () => {
    stubServer();
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(false); // a browser: nothing to wait for, /login draws at once
    window.location.hash = '#/login';
    render(<HashRouter><App /></HashRouter>);
    expect(await screen.findByLabelText(/username/i)).toBeTruthy();
    act(() => { markTvMode(); });
    expect(await screen.findByText('BCDF-GHJK')).toBeTruthy();
    expect(window.location.hash).toBe('#/tv/pair');
    noUsernameField();
  });
});

describe('★ every public route, met by a TV session', () => {
  function boot(hash) {
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(false);
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      const p = String(path);
      if (p === '/auth/me') return TV_USER;
      if (p === '/auth/status') return { needsSetup: false, demo: false };
      if (p === '/settings') return { app_name: 'Nightlight', timezone: 'UTC', temp_unit: 'C' };
      if (p === '/cameras') return CAMERAS;
      if (p === '/about') return { stunServers: [] };
      return null;
    });
    vi.spyOn(api, 'post').mockResolvedValue({ token: 'm', expires_in: 3600 });
    setToken('tv-token');
    window.location.hash = hash;
    return render(<HashRouter><App /></HashRouter>);
  }

  test.each([
    ['the sign-in page', '#/login'],
    ['the invite page with a token', '#/invite/anything'],
    ['the invite page without one', '#/invite'],
    ['the approval page', '#/pair'],
    ['the TV pairing screen', '#/tv/pair'],
    ['the first-run setup', '#/setup'],
    ['a settings screen', '#/settings'],
  ])('%s sends a TV session to /tv, and shows it no sign-out or invite controls', async (_name, hash) => {
    boot(hash);
    await screen.findByText('Nursery');
    expect(window.location.hash).toBe('#/tv');
    expect(screen.queryByRole('button', { name: /sign out/i })).toBeNull();
    expect(screen.queryByText(/invite/i)).toBeNull();
    expect(document.querySelector('.app-shell')).toBeNull();
  });
});
