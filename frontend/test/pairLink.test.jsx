// The TV pairing code in a link (src/lib/pairLink.js), #1237 link (owner's decision, 2026-11-29; planning/tv-pairing-design.md §2).
//
// THE CLAIMS, each with the test below that fails without it (mutants: scripts/mutants.json, "#1237 link ..."):
//   - the web side's code alphabet is the server's, and every link code it accepts the server reads as the same code  "the server's"
//   - only the TV's own shape is a link code (8 symbols, optional dash, either case; nothing non-ASCII)               "linkUserCode"
//   - the TV puts only an https origin with nothing else in it in its QR; anything else falls back to its own address  "safeConnectUrl"
//   - on a cold start the code leaves the address before React starts, and waits in memory                           "capture"
//   - a signed-out visitor on /pair stays there; elsewhere still /login; a TV still its pairing screen                "signedOutPath"
//   - THE WHOLE APP, cold start with a stale sign-in: the 401 neither loses the code nor leaves /pair, and after signing
//     in the review card shows the link's code                                                                       "the whole app"
//
// REAL: the module, lib/tvMode.js, and for the last block App, AuthProvider, api.js and the hash router (fetch is stubbed).
// STUBBED: the players, push and the Tailscale lookup (as tvPublicRoutes.test.jsx). main.jsx itself is not loaded (it renders into
// #root); the test calls captureLinkCodeFromLocation where main.jsx does, before rendering.
// NOT TESTED: a real phone's camera app opening the link, and whether a browser reuses a tab for it.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HashRouter } from 'react-router-dom';
import {
  USER_CODE_ALPHABET, linkUserCode, safeConnectUrl, pairingLink, captureLinkCodeFromLocation, waitingLinkCode,
  forgetWaitingLinkCode, signInStaysOnPairPage, resetPairLinkForTests,
} from '../src/lib/pairLink.js';
import { signedOutPath, markTvMode, resetTvModeForTests } from '../src/lib/tvMode.js';
// The server's own rule, loaded directly (it imports only node:crypto), so the two copies are compared, not restated.
import { USER_CODE_ALPHABET as SERVER_ALPHABET, normaliseUserCode } from '../../backend/src/lib/tvPairing.js';
import App from '../src/App.jsx';
import { setToken } from '../src/lib/api.js';
import * as nativeBridge from '../src/lib/nativeBridge.js';
import * as push from '../src/lib/pushNotifications.js';

vi.mock('../src/components/WhepPlayer.jsx', async () => {
  const React = await import('react');
  return { default: (props) => React.createElement('div', { 'data-testid': `whep-${props.mediamtxPath}` }) };
});
vi.mock('../src/components/HlsPlayer.jsx', async () => {
  const React = await import('react');
  return { default: (props) => React.createElement('div', { 'data-testid': `hls-${props.mediamtxPath}` }) };
});

beforeEach(() => {
  resetPairLinkForTests();
  resetTvModeForTests();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetPairLinkForTests();
  resetTvModeForTests();
  setToken(null);
  window.history.replaceState(null, '', '/');
});

describe('★ linkUserCode: what counts as a code in a link', () => {
  test('★ the alphabet is the server\'s, character for character', () => {
    expect(USER_CODE_ALPHABET).toBe(SERVER_ALPHABET);
  });

  test('★ the TV\'s own shape, with or without the dash, either case, gives the code as the TV shows it', () => {
    for (const raw of ['BCDF-GHJK', 'bcdf-ghjk', 'BCDFGHJK', 'bcdfghjk', 'BcDf-gHjK']) expect(linkUserCode(raw), raw).toBe('BCDF-GHJK');
    expect(linkUserCode('ZYXW-VTSR')).toBe('ZYXW-VTSR');
  });

  test('★ anything else is no code: length, a symbol outside the alphabet, spaces, another dash, non-ASCII look-alikes', () => {
    const cp = (n) => String.fromCodePoint(n);
    for (const raw of [
      'BCDF-GHJ', 'BCDF-GHJKM', 'BCDFGHJ', 'ACDF-GHJK', 'BCDE-GHJK', 'BCDL-GHJK', 'BCD0-GHJK', 'BCDF GHJK', ' BCDF-GHJK',
      'BCDF-GHJK ', 'BCDF–GHJK', 'BCDF--GHJK', 'BC-DFGHJK', 'BCDF_GHJK', '',
      `BCDF-GHJ${cp(0x17f)}`, // the long s, which upper-cases to S
      `BCDF-GHJ${cp(0x212a)}`, // the Kelvin sign, which a case-insensitive Unicode match folds to k
      `${cp(0x200f)}BCDF-GHJK`, // a right-to-left mark
      'ＢＣＤＦ-ＧＨＪＫ', // full-width letters
    ]) {
      expect(linkUserCode(raw), JSON.stringify(raw)).toBeNull();
    }
    for (const notText of [null, undefined, 12345678, ['BCDF-GHJK'], { code: 'BCDF-GHJK' }]) expect(linkUserCode(notText)).toBeNull();
  });

  test('★ every code a link may carry is one the server reads as the SAME code (the link rule is inside the server\'s)', () => {
    const samples = [];
    for (let i = 0; i < 200; i += 1) {
      let s = '';
      for (let j = 0; j < 8; j += 1) s += SERVER_ALPHABET[(i * 7 + j * 3) % 20];
      samples.push(s, `${s.slice(0, 4)}-${s.slice(4)}`, s.toLowerCase());
    }
    for (const raw of samples) {
      const code = linkUserCode(raw);
      expect(code, raw).not.toBeNull();
      expect(normaliseUserCode(raw), raw).toBe(code.replace('-', ''));
    }
  });
});

describe('★ safeConnectUrl and pairingLink: the address in the TV\'s QR', () => {
  test('★ an https origin (with a port, too) is used as it is', () => {
    expect(safeConnectUrl('https://home.example.com')).toBe('https://home.example.com');
    expect(safeConnectUrl('https://home.example.com:8443')).toBe('https://home.example.com:8443');
  });

  test('★ anything that is not exactly an https origin is null', () => {
    for (const raw of [
      'http://home.example.com', 'https://home.example.com/', 'https://home.example.com/path', 'https://u:p@home.example.com',
      'https://u@home.example.com', 'https://home.example.com?x', 'https://home.example.com#x', 'HTTPS://HOME.EXAMPLE.COM',
      'https://home.example.com:443', 'ftp://home.example.com', 'javascript:alert(1)', 'data:text/html,hi', '//home.example.com',
      'home.example.com', ' https://home.example.com', '', null, undefined, 42, {},
    ]) {
      expect(safeConnectUrl(raw), JSON.stringify(raw)).toBeNull();
    }
  });

  test('★ pairingLink: the friendly address when usable, else the TV\'s own; the code only when it is one', () => {
    const own = 'http://192.168.1.20:4000';
    expect(pairingLink('https://home.example.com', 'BCDF-GHJK', own)).toBe('https://home.example.com/#/pair?code=BCDF-GHJK');
    expect(pairingLink(null, 'BCDF-GHJK', own)).toBe('http://192.168.1.20:4000/#/pair?code=BCDF-GHJK');
    expect(pairingLink('http://evil.example', 'BCDF-GHJK', own)).toBe('http://192.168.1.20:4000/#/pair?code=BCDF-GHJK');
    expect(pairingLink('https://home.example.com', null, own)).toBe('https://home.example.com/#/pair');
    // A user_code from the server that is not the TV shape is not put in the link (it is shown as text only).
    expect(pairingLink(null, 'BCDF-GHJK&x=1', own)).toBe('http://192.168.1.20:4000/#/pair');
  });
});

describe('★ captureLinkCodeFromLocation: the cold start, before React', () => {
  function fakeWindow(hash, { pathname = '/', search = '' } = {}) {
    const win = {
      location: { hash, pathname, search },
      history: { state: { keep: true }, replaceState: vi.fn((state, _title, url) => { win.replaced = url; }) },
    };
    return win;
  }

  test('★ takes a valid code out of the address (replaceState, the rest kept) and holds it', () => {
    const win = fakeWindow('#/pair?code=bcdf-ghjk', { pathname: '/app/', search: '?x=1' });
    expect(captureLinkCodeFromLocation(win)).toBe(true);
    expect(win.history.replaceState).toHaveBeenCalledWith({ keep: true }, '', '/app/?x=1#/pair');
    expect(waitingLinkCode()).toBe('BCDF-GHJK');
    forgetWaitingLinkCode();
    expect(waitingLinkCode()).toBeNull();
  });

  test('★ other parameters stay; a code of the wrong shape is taken out too but not held', () => {
    const win = fakeWindow('#/pair?code=NOPE&tv=1');
    expect(captureLinkCodeFromLocation(win)).toBe(true);
    expect(win.replaced).toBe('/#/pair?tv=1');
    expect(waitingLinkCode()).toBeNull();
  });

  test('leaves every other address alone', () => {
    for (const hash of ['', '#/', '#/pair', '#/pairing?code=BCDF-GHJK', '#/tv/pair?code=BCDF-GHJK', '#/pair?user_code=BCDF-GHJK', '#/login?code=BCDF-GHJK']) {
      const win = fakeWindow(hash);
      expect(captureLinkCodeFromLocation(win), hash).toBe(false);
      expect(win.history.replaceState, hash).not.toHaveBeenCalled();
      expect(waitingLinkCode(), hash).toBeNull();
    }
  });
});

describe('★ signedOutPath: where a 401 sends a signed-out visitor', () => {
  test('★ /pair keeps its visitor (it has its own sign-in form); every other address still goes to /login', () => {
    for (const hash of ['#/pair', '#/pair?keep=1']) {
      window.history.replaceState(null, '', `/${hash}`);
      expect(signInStaysOnPairPage(), hash).toBe(true);
      expect(signedOutPath(), hash).toBe('/pair');
    }
    for (const hash of ['', '#/', '#/settings', '#/pairing', '#/tv/pair', '#/login']) {
      window.history.replaceState(null, '', `/${hash}`);
      expect(signedOutPath(), hash).toBe('/login');
    }
  });

  test('★ a TV goes to its own pairing screen, from /pair too', () => {
    markTvMode();
    window.history.replaceState(null, '', '/#/pair');
    expect(signedOutPath()).toBe('/tv/pair');
  });
});

// The cold start the capture exists for: a phone that still holds an old, now-refused sign-in for the TV's address scans the QR.
// AuthProvider's first check is refused (401) and api.js rewrites the address to signedOutPath(): before #1237 link that was
// #/login, which threw the code away with the rest of the address and left the person on the ordinary sign-in page, from which a
// sign-in goes to `/`.
describe('★ the whole app: a cold start from the QR link with a stale sign-in', () => {
  const json = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
  const ADMIN = { id: 'u-admin', username: 'nacho', role: 'admin' };

  test('★ the code survives the 401 and the sign-in; the review card shows it, and nothing approves', async () => {
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(false);
    vi.spyOn(push, 'initPushNotifications').mockResolvedValue(undefined);
    vi.spyOn(nativeBridge, 'syncTailscaleEndpoint').mockResolvedValue(null);
    const hashes = [];
    const onHash = () => hashes.push(window.location.hash);
    window.addEventListener('hashchange', onHash);
    const calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      calls.push([String(url), init.body ? JSON.parse(init.body) : undefined]);
      if (url === '/api/auth/me') return json(401, { error: 'Invalid or expired session' });
      if (url === '/api/auth/status') return json(200, { needsSetup: false, demo: false });
      if (url === '/api/settings') return json(200, { app_name: 'Nightlight', timezone: 'UTC', temp_unit: 'C' });
      if (url === '/api/auth/login') return json(200, { token: 'fresh-token', user: ADMIN });
      if (url === '/api/auth/media-token') return json(200, { token: 'media', expires_in: 3600 });
      if (url === '/api/auth/device/pending') {
        return json(200, { label: 'Living room', device: 'Chrome on Android', created_at: '2026-11-29 10:00:00' });
      }
      return json(200, {});
    }));
    try {
      setToken('stale-token');
      window.history.replaceState(null, '', '/#/pair?code=BCDF-GHJK');
      captureLinkCodeFromLocation(); // what main.jsx does before rendering
      expect(window.location.hash).toBe('#/pair');
      render(<HashRouter><App /></HashRouter>);

      const user = userEvent.setup();
      await user.type(await screen.findByLabelText('Username'), 'nacho');
      await waitFor(() => expect(calls.some(([u]) => u === '/api/auth/me')).toBe(true));
      expect(window.location.hash, 'the refused sign-in moved the page off /pair').toBe('#/pair');
      await user.type(screen.getByLabelText('Password'), 'hunter22');
      await user.click(screen.getByRole('button', { name: 'Sign in' }));

      const review = await screen.findByTestId('pair-review');
      expect(review.textContent).toContain('the code on its screen is BCDF-GHJK');
      expect(calls.find(([u]) => u === '/api/auth/device/pending')[1]).toEqual({ user_code: 'BCDF-GHJK' });
      expect(calls.some(([u]) => u === '/api/auth/device/approve'), 'a link approved by itself').toBe(false);
      expect(window.location.hash).toBe('#/pair');
      expect(hashes.filter((h) => h.startsWith('#/login')), 'the address went to the sign-in route').toEqual([]);
      expect(waitingLinkCode(), 'the page took the code and forgot the copy').toBeNull();
    } finally {
      window.removeEventListener('hashchange', onHash);
    }
  });
});
