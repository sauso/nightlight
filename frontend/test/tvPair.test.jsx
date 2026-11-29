// The TV's sign-in screen (src/pages/TvPair.jsx, route /tv/pair), #1237 phase 2. Design: planning/tv-pairing-design.md §2, §6.3, §9.
//
// REAL: the page, its polling loop and timers (fake clock), its focus and key handling, the router. STUBBED: the API (api.post answers
// by path), the auth context's login (a vi.fn from the render helper: "stores the token the way the login form does" is asserted as
// "calls login(token, user)", which IS how the form stores it), and QrCode (so the test reads the string the QR would encode).
// NOT TESTED: the real remote and its focus, an on-screen keyboard, a phone scanning the QR (the owner tries those on the TV).
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, act } from '@testing-library/react';
import { Routes, Route } from 'react-router-dom';
import { renderAs, CAREGIVER } from './helpers/render.jsx';
import TvPair from '../src/pages/TvPair.jsx';
import { api } from '../src/lib/api.js';
import { offerBackToScreen } from '../src/lib/backInterceptor.js';
import { isTvMode, resetTvModeForTests } from '../src/lib/tvMode.js';

vi.mock('../src/components/QrCode.jsx', async () => {
  const React = await import('react');
  return { default: ({ value, label }) => React.createElement('div', { 'data-testid': 'qr', 'data-value': value }, label) };
});

const DEVICE_CODE = 'DEVICE-SECRET-0123456789abcdefghijklmnopqrstuvwxyz';
const started = (over = {}) => ({ device_code: DEVICE_CODE, user_code: 'BCDF-GHJK', expires_in: 600, interval: 3, ...over });
const httpError = (status, data) => Object.assign(new Error(data?.error || `Request failed (${status})`), { status, data });

let polls; // answers the next polls, in order; the last one repeats
let calls; // every api.post: [path, body]
let startAnswers; // answers the next starts, in order; the last one repeats

function mockApi({ pollAnswers = [{ status: 'pending' }], starts = [started()], login = {} } = {}) {
  polls = [...pollAnswers];
  startAnswers = [...starts];
  calls = [];
  vi.spyOn(api, 'post').mockImplementation(async (path, body) => {
    calls.push([path, body]);
    if (path === '/auth/device/start') {
      const next = startAnswers.length > 1 ? startAnswers.shift() : startAnswers[0];
      if (next instanceof Error) throw next;
      return next;
    }
    if (path === '/auth/device/poll') {
      const next = polls.length > 1 ? polls.shift() : polls[0];
      if (next instanceof Error) throw next;
      return next;
    }
    if (path === '/auth/login') return login.first ?? { token: 'tok', user: { id: 'u1', role: 'caregiver', kind: 'tv' } };
    if (path === '/auth/login/mfa') return login.mfa ?? { token: 'tok2', user: { id: 'u1', role: 'caregiver', kind: 'tv' } };
    throw new Error(`unexpected ${path}`);
  });
}
const count = (path) => calls.filter(([p]) => p === path).length;

function mount(user = null) {
  return renderAs(user, (
    <Routes>
      <Route path="/tv/pair" element={<TvPair />} />
      <Route path="/tv" element={<div data-testid="tv-screen" />} />
    </Routes>
  ), { route: '/tv/pair' });
}
const advance = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  resetTvModeForTests();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the code and the QR', () => {
  test('★ asks for a code with a label, and shows the code in the big text', async () => {
    mockApi();
    mount();
    await advance(0);
    expect(calls[0]).toEqual(['/auth/device/start', { label: 'TV' }]);
    expect(screen.getByText('BCDF-GHJK')).toBeTruthy();
    expect(screen.getByText(/Settings, then Connect a TV, and enter this code/)).toBeTruthy();
    expect(screen.getByText('Waiting for approval')).toBeTruthy();
    expect(screen.getByText(/Code runs out in 10:00/)).toBeTruthy();
  });

  // #1237 link (owner, 2026-11-29): the QR carries the code the screen shows, and the friendly address when the server offers one.
  test('★ the QR is the approval page WITH the code on screen, at this TV\'s own address when the server names none; never the device_code', async () => {
    mockApi();
    mount();
    await advance(0);
    const qr = screen.getByTestId('qr');
    const value = qr.getAttribute('data-value');
    expect(value).toBe(`${window.location.origin}/#/pair?code=BCDF-GHJK`);
    expect(qr.textContent, 'the caption no longer says to enter the code').toBe('or scan this with your phone');
    expect(value).not.toContain(DEVICE_CODE);
    // The secret is held in the loop's memory only: not rendered, not in storage (a reload must not be able to find it).
    expect(document.documentElement.outerHTML).not.toContain(DEVICE_CODE);
    expect(JSON.stringify({ ...localStorage })).not.toContain(DEVICE_CODE);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(DEVICE_CODE);
    // ...but it IS what the poll sends, in the body.
    await advance(3000);
    expect(calls.find(([p]) => p === '/auth/device/poll')[1]).toEqual({ device_code: DEVICE_CODE });
  });

  test('★ the QR uses the server\'s friendly address (connect_url) when it is an https origin', async () => {
    for (const connectUrl of ['https://home.example.com', 'https://nightlight.example.org:8443']) {
      mockApi({ starts: [started({ connect_url: connectUrl })] });
      const view = mount();
      await advance(0);
      expect(screen.getByTestId('qr').getAttribute('data-value')).toBe(`${connectUrl}/#/pair?code=BCDF-GHJK`);
      view.unmount();
      vi.restoreAllMocks();
    }
  });

  // To the TV, connect_url is text from a network answer: only an https origin with nothing else in it is used. Everything else
  // falls back to the address this TV uses (so the QR still works), and none of it leaks into the QR.
  test.each([
    ['plain http', 'http://home.example.com'],
    ['a path', 'https://home.example.com/nightlight'],
    ['a final slash', 'https://home.example.com/'],
    ['sign-in details', 'https://user:secret@home.example.com'],
    ['a query', 'https://home.example.com?x=1'],
    ['a fragment', 'https://home.example.com#x'],
    ['another scheme', 'javascript:alert(1)'],
    ['not a URL', 'home.example.com'],
    ['empty', ''],
    ['a number', 42],
    ['null', null],
  ])('★ a connect_url with %s falls back to this TV\'s own address', async (_why, connectUrl) => {
    mockApi({ starts: [started({ connect_url: connectUrl })] });
    mount();
    await advance(0);
    const value = screen.getByTestId('qr').getAttribute('data-value');
    expect(value).toBe(`${window.location.origin}/#/pair?code=BCDF-GHJK`);
    if (typeof connectUrl === 'string' && connectUrl) expect(value).not.toContain(connectUrl);
  });

  test('★ the QR follows the code: a new pairing puts the new code in it', async () => {
    mockApi({ pollAnswers: [{ status: 'expired' }], starts: [started(), started({ user_code: 'WXYZ-MNPQ' })] });
    mount();
    await advance(0);
    expect(screen.getByTestId('qr').getAttribute('data-value')).toContain('code=BCDF-GHJK');
    await advance(3000);
    expect(screen.getByTestId('qr').getAttribute('data-value')).toBe(`${window.location.origin}/#/pair?code=WXYZ-MNPQ`);
  });

  test('while no code is shown (every slot busy), the QR carries none', async () => {
    mockApi({ starts: [httpError(429, { error: 'pair_busy' })] });
    mount();
    await advance(0);
    expect(screen.getByTestId('qr').getAttribute('data-value')).toBe(`${window.location.origin}/#/pair`);
  });

  test('marks the page as a TV, so a later 401 comes back here', async () => {
    mockApi();
    mount();
    await advance(0);
    expect(isTvMode()).toBe(true);
  });

  test('a signed-in visitor is sent on to /tv and no pairing is started', async () => {
    mockApi();
    mount(CAREGIVER);
    await advance(0);
    expect(screen.getByTestId('tv-screen')).toBeTruthy();
    expect(count('/auth/device/start')).toBe(0);
  });

  test('focus starts on the one button, which is the page\'s focus (data-focused)', async () => {
    mockApi();
    mount();
    await advance(0);
    const button = screen.getByRole('button', { name: /Sign in with a password instead/ });
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('data-focused')).toBe('true');
  });
});

describe('polling', () => {
  test('★ polls at `interval`, not before and not faster', async () => {
    mockApi();
    mount();
    await advance(0);
    await advance(2999);
    expect(count('/auth/device/poll')).toBe(0);
    await advance(1);
    expect(count('/auth/device/poll')).toBe(1);
    await advance(3000);
    expect(count('/auth/device/poll')).toBe(2);
  });

  test('★ slow_down adds 5 seconds to the interval for the rest of this pairing', async () => {
    mockApi({ pollAnswers: [{ status: 'slow_down' }, { status: 'pending' }] });
    mount();
    await advance(0);
    await advance(3000); // first poll: slow_down
    expect(count('/auth/device/poll')).toBe(1);
    await advance(7999); // 3 s + 5 s = 8 s to the next
    expect(count('/auth/device/poll')).toBe(1);
    await advance(1);
    expect(count('/auth/device/poll')).toBe(2);
    await advance(7999); // and it stays at 8 s
    expect(count('/auth/device/poll')).toBe(2);
    await advance(1);
    expect(count('/auth/device/poll')).toBe(3);
  });

  test('★ a network error or a 429 backs off, never faster than `interval`', async () => {
    mockApi({ pollAnswers: [httpError(429, { error: 'Too many requests' }), { status: 'pending' }] });
    mount();
    await advance(0);
    await advance(3000);
    expect(count('/auth/device/poll')).toBe(1);
    expect(screen.getByText(/Can’t reach Nightlight/)).toBeTruthy();
    await advance(3000); // plain interval would poll again here; the back-off waits longer
    expect(count('/auth/device/poll')).toBe(1);
    await advance(3000);
    expect(count('/auth/device/poll')).toBe(2);
    // and a good answer clears the message
    expect(screen.getByText('Waiting for approval')).toBeTruthy();
  });

  test('★ unmounting stops polling (and a request that lands later does nothing)', async () => {
    mockApi();
    const view = mount();
    await advance(0);
    await advance(3000);
    expect(count('/auth/device/poll')).toBe(1);
    view.unmount();
    await advance(60000);
    expect(count('/auth/device/poll')).toBe(1);
  });
});

describe('how a pairing ends', () => {
  test('★ approved: the token is stored the login form\'s way (login(token, user)), then /tv opens, and polling stops', async () => {
    const user = { id: 'u1', username: 'nanny', role: 'caregiver', kind: 'tv' };
    mockApi({ pollAnswers: [{ status: 'approved', token: 'session-token', user }] });
    const view = mount();
    await advance(0);
    await advance(3000);
    expect(view.auth.login).toHaveBeenCalledWith('session-token', user);
    expect(screen.getByTestId('tv-screen')).toBeTruthy();
    await advance(60000);
    expect(count('/auth/device/poll')).toBe(1);
    expect(count('/auth/device/start')).toBe(1);
  });

  test('★ denied: says so and starts a new pairing', async () => {
    mockApi({ pollAnswers: [{ status: 'denied' }, { status: 'pending' }], starts: [started(), started({ user_code: 'WXYZ-MNPQ' })] });
    mount();
    await advance(0);
    await advance(3000);
    expect(count('/auth/device/start')).toBe(2);
    expect(screen.getByText('WXYZ-MNPQ')).toBeTruthy();
    expect(screen.getByText(/That request was refused/)).toBeTruthy();
    // the notice does not stay for ever
    await advance(15000);
    expect(screen.queryByText(/That request was refused/)).toBeNull();
  });

  test('★ expired (the server says so): a new pairing starts by itself, with no refusal message', async () => {
    mockApi({ pollAnswers: [{ status: 'expired' }], starts: [started(), started({ user_code: 'WXYZ-MNPQ' })] });
    mount();
    await advance(0);
    await advance(3000);
    expect(count('/auth/device/start')).toBe(2);
    expect(screen.getByText('WXYZ-MNPQ')).toBeTruthy();
    expect(screen.queryByText(/That request was refused/)).toBeNull();
  });

  test('★ the code running out on the clock starts a new pairing too (a TV that cannot reach the server must not show a dead code)', async () => {
    mockApi({ starts: [started({ expires_in: 60 }), started({ user_code: 'WXYZ-MNPQ' })] });
    mount();
    await advance(0);
    await advance(59000);
    expect(count('/auth/device/start')).toBe(1);
    await advance(1000);
    expect(count('/auth/device/start')).toBe(2);
    expect(screen.getByText('WXYZ-MNPQ')).toBeTruthy();
  });

  test('★ pair_busy: says so, and tries again later', async () => {
    mockApi({ starts: [httpError(429, { error: 'pair_busy' }), started()] });
    mount();
    await advance(0);
    expect(screen.getByText('Too many TVs are waiting to connect. Try again in a few minutes, or use a password.')).toBeTruthy();
    expect(screen.queryByText('BCDF-GHJK')).toBeNull();
    // the password fallback is still there
    expect(screen.getByRole('button', { name: /Sign in with a password instead/ })).toBeTruthy();
    await advance(30000);
    expect(count('/auth/device/start')).toBe(2);
    expect(screen.getByText('BCDF-GHJK')).toBeTruthy();
  });
});

describe('the password form (a TV only ever gets a view-only session from it)', () => {
  async function openForm() {
    mockApi();
    const view = mount();
    await advance(0);
    fireEvent.click(screen.getByRole('button', { name: /Sign in with a password instead/ }));
    return view;
  }
  const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  test('★ opened by the button; sends tv: true and the label with the password', async () => {
    const view = await openForm();
    expect(document.activeElement).toBe(screen.getByLabelText('Username'));
    fill('Username', 'nanny');
    fill('Password', 'hunter22');
    await act(async () => { fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form')); });
    const login = calls.find(([p]) => p === '/auth/login');
    expect(login[1]).toEqual({ username: 'nanny', password: 'hunter22', tv: true, label: 'TV' });
    expect(view.auth.login).toHaveBeenCalledWith('tok', expect.objectContaining({ kind: 'tv' }));
    expect(screen.getByTestId('tv-screen')).toBeTruthy();
  });

  test('★ works through the two-factor step; the second step sends only the token and the code', async () => {
    const view = await openForm();
    api.post.mockImplementation(async (path, body) => {
      calls.push([path, body]);
      if (path === '/auth/login') return { mfaRequired: true, mfaToken: 'mfa-token' };
      if (path === '/auth/login/mfa') return { token: 'tok2', user: { id: 'u1', role: 'caregiver', kind: 'tv' } };
      return started();
    });
    fill('Username', 'nanny');
    fill('Password', 'hunter22');
    await act(async () => { fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form')); });
    expect(calls.find(([p]) => p === '/auth/login')[1].tv).toBe(true);
    fill('Verification code', ' 123456 ');
    await act(async () => { fireEvent.submit(screen.getByRole('button', { name: 'Verify' }).closest('form')); });
    const mfa = calls.find(([p]) => p === '/auth/login/mfa');
    expect(mfa[1]).toEqual({ mfaToken: 'mfa-token', code: '123456' });
    expect(view.auth.login).toHaveBeenCalledWith('tok2', expect.objectContaining({ kind: 'tv' }));
    expect(screen.getByTestId('tv-screen')).toBeTruthy();
  });

  test('a wrong password shows the server\'s message and stays on the form', async () => {
    await openForm();
    api.post.mockImplementation(async (path, body) => {
      calls.push([path, body]);
      if (path === '/auth/login') throw httpError(401, { error: 'Invalid username or password' });
      return started();
    });
    fill('Username', 'nanny');
    fill('Password', 'nope');
    await act(async () => { fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form')); });
    expect(screen.getByRole('alert').textContent).toContain('Invalid username or password');
    expect(screen.queryByTestId('tv-screen')).toBeNull();
  });

  test('★ Back (the remote\'s event) closes the form and returns to the code; from the code it is not taken', async () => {
    await openForm();
    expect(screen.getByLabelText('Username')).toBeTruthy();
    act(() => { expect(offerBackToScreen()).toBe(true); });
    expect(screen.queryByLabelText('Username')).toBeNull();
    expect(screen.getByText('BCDF-GHJK')).toBeTruthy();
    expect(offerBackToScreen()).toBe(false);
  });

  test('Up and Down move the page\'s focus down the form; Left and Right stay in the text field', async () => {
    await openForm();
    // jsdom has no layout: a column of rectangles, in DOM order.
    const order = ['tv-username', 'tv-password'];
    const controls = [...document.querySelectorAll('.tv-pair__form input, .tv-pair__form button')];
    controls.forEach((el, i) => { el.getBoundingClientRect = () => ({ left: 0, right: 100, top: i * 100, bottom: i * 100 + 50 }); });
    const username = document.getElementById(order[0]);
    expect(document.activeElement).toBe(username);
    fireEvent.keyDown(username, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(username);
    fireEvent.keyDown(username, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(document.getElementById(order[1]));
  });
});

// BRANDING (owner, 2026-11-29): the logo and the app name are on the code screen AND the password form, and the screen takes the night
// palette. NOT checked here: how it looks (test/tvBranding.test.js checks contrast from the stylesheet; the look was reviewed in a desktop browser).
describe('branding: the logo and the app name', () => {
  const heroLogo = () => document.querySelector('.tv-pair__hero img[src$="nightlight-logo.svg"]');

  test('★ the code screen has the logo (empty alt), the app name and the friendly line', async () => {
    mockApi();
    mount();
    await advance(0);
    expect(heroLogo()).toBeTruthy();
    expect(heroLogo().getAttribute('alt')).toBe('');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nightlight');
    expect(screen.getByText('Watch your cameras on the big screen.')).toBeTruthy();
  });

  test('★ the password form keeps the logo and the name, and drops only the friendly line', async () => {
    mockApi();
    mount();
    await advance(0);
    fireEvent.click(screen.getByRole('button', { name: /Sign in with a password instead/ }));
    expect(heroLogo()).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nightlight');
    expect(screen.queryByText('Watch your cameras on the big screen.')).toBeNull();
  });

  test('the logo shows before a code has arrived (the screen is branded while it waits)', () => {
    mockApi({ starts: [new Error('down')] });
    mount();
    expect(heroLogo()).toBeTruthy();
  });

  test('★ the screen uses the night palette whatever the device theme is, and puts the theme back when it goes', async () => {
    mockApi();
    document.documentElement.setAttribute('data-theme', 'light');
    const { unmount } = mount();
    await advance(0);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    unmount();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    document.documentElement.removeAttribute('data-theme');
  });
});
