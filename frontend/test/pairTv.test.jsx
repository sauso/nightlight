// The page that approves a TV (src/pages/PairTv.jsx, route /pair), #1237 phase 2. Design: planning/tv-pairing-design.md §2, §3 row 1, §9.
//
// THE LINK (owner's decision, 2026-11-29; design §3 row 1b superseded): the TV's QR opens `#/pair?code=BCDF-GHJK`. The claims, each
// with the test below that fails without it (mutants: scripts/mutants.json, "#1237 link ..."):
//   - a link with a valid code goes straight to the review card, by the typed path's own look-up      "goes straight to the review"
//   - A LINK ALONE NEVER APPROVES (or denies), on a fake clock moved on by minutes and after the page
//     closes: only the Approve button posts /approve                                                   "never approves"
//   - only that shape is read; anything else (or another name or place, or a new junk link while the
//     page is open) is ignored: empty box, no request, no error                                       "not a code", "other names", "wrong shape opened"
//   - the code leaves the address at once (REPLACED: Back does not return to it), and the page keeps it "leaves the address", "Back after a link"
//   - the code is looked up once: after the server answered, a new sign-in opens on the empty box     "looked up once", "no second look-up"
//   - the arrived-by-link sentence is on the review card only when it came from a link               "only when it came from a link"
//   - signed out: the ordinary sign-in form, and after signing in (two-factor too) the review card
//     for the same code; a wrong password keeps the page and the code                                 "signed out"
//   - a TV session still goes to /tv, and a signed-out TV to its own pairing screen                    "a TV"
// Login's own default (it still goes to `/` after signing in) is test/login.test.jsx's.
//
// REAL: the page, Login, the router, as an admin AND a caregiver (any signed-in user may approve: design §12.1); the real api client
// over a stubbed fetch where a 401's redirect is the point. STUBBED: api.post / api.get elsewhere; the auth context's login (it
// publishes the user the way AuthProvider does, by re-rendering with it).
// NOT TESTED: a phone camera scanning the real QR; a phone at another address than the TV (two origins: the owner tries it on
// staging); the server's own answers (backend tests cover them). The cold start (main.jsx before React) is test/pairLink.test.jsx's.
import { describe, test, expect, vi, afterEach } from 'vitest';
import { screen, waitFor, within, act } from '@testing-library/react';
import { Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { renderAs, forEachRole, ADMIN, CAREGIVER } from './helpers/render.jsx';
import PairTv, { displayCode, requestedAgo, FROM_LINK } from '../src/pages/PairTv.jsx';
import { api, setToken } from '../src/lib/api.js';
import { markTvMode, resetTvModeForTests } from '../src/lib/tvMode.js';
import { resetPairLinkForTests } from '../src/lib/pairLink.js';
import { isReloadHeld } from '../src/lib/reloadGuard.js';

const httpError = (status, data) => Object.assign(new Error(data?.error || `Request failed (${status})`), { status, data });
const naive = (ms) => new Date(Date.now() - ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, '');
const PENDING = { label: 'Living room', device: 'Chrome on Android', created_at: naive(3 * 60000) };
const SESSION = { token: 'tok-new', user: ADMIN };

let posts;
function mockApi({ pending = PENDING, approve = {}, deny = {}, login = SESSION, mfa = SESSION } = {}) {
  posts = [];
  // Login (the signed-out form) asks the server whether setup is needed first.
  vi.spyOn(api, 'get').mockResolvedValue({ needsSetup: false, demo: false });
  vi.spyOn(api, 'post').mockImplementation(async (path, body) => {
    posts.push([path, body]);
    const answer = {
      '/auth/device/pending': pending, '/auth/device/approve': approve, '/auth/device/deny': deny,
      '/auth/login': login, '/auth/login/mfa': mfa,
    }[path] ?? {};
    if (answer instanceof Error) throw answer;
    return Object.keys(answer).length || path.endsWith('pending') ? answer : { ok: true };
  });
}

// Where the router is: the probe prints the search part, so "the code left the address" is read from the router itself.
const Where = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="where">{pathname}{search}</div>;
};
// A handle on the router's navigate, for a link opened while the page is already open (only the hash changes in a real tab).
let goTo;
const Nav = () => { goTo = useNavigate(); return null; };

const mount = (user, route = '/pair', opts = {}) => renderAs(user, (
  <>
    <Where />
    <Nav />
    <Routes>
      <Route path="/pair" element={<PairTv />} />
      <Route path="/tv" element={<div data-testid="tv-screen" />} />
      <Route path="/tv/pair" element={<div data-testid="tv-pair-screen" />} />
      <Route path="*" element={<div data-testid="elsewhere" />} />
    </Routes>
  </>
), { route, ...opts });
const where = () => screen.getByTestId('where').textContent;

// Signing in through the page's own form: the auth context's login publishes the user, as AuthProvider does.
function publishOnLogin(view) {
  view.auth.login.mockImplementation(async (_token, user) => { view.rerenderWith({ user }); });
}
async function signIn(view, { name = 'nacho', pw = 'hunter22' } = {}) {
  await view.user.type(await screen.findByLabelText('Username'), name);
  await view.user.type(screen.getByLabelText('Password'), pw);
  await view.user.click(screen.getByRole('button', { name: 'Sign in' }));
}

afterEach(() => {
  vi.restoreAllMocks();
  resetTvModeForTests();
  resetPairLinkForTests();
  window.history.replaceState(null, '', '/');
});

async function typeCode(view, text) {
  await view.user.type(await screen.findByLabelText('Code on the TV'), text);
  await view.user.click(screen.getByRole('button', { name: 'Continue' }));
}

describe('the code box', () => {
  // Only `code` in the HASH's query is read (useSearchParams under the hash router): not another name, not a fragment, not the
  // real window address in front of the `#` (nothing reads that). Each route is also written to the real window address, in case
  // the page ever reads that instead.
  test.each([
    '/pair?c=BCDFGHJK',
    '/pair?user_code=BCDFGHJK',
    '/pair#code=BCDFGHJK',
    '/pair#/?code=BCDFGHJK',
  ])('★ other names and places are ignored: %s', async (route) => {
    mockApi();
    window.history.replaceState(null, '', '/?code=BCDFGHJK#code=BCDFGHJK');
    const view = mount(CAREGIVER, route);
    const box = await screen.findByLabelText('Code on the TV');
    expect(box.value).toBe('');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(screen.queryByTestId('pair-review')).toBeNull();
    view.unmount();
    expect(posts).toEqual([]);
  });

  test('★ a typed code is sent in the body, as typed (the server normalises it), and Continue needs a code', async () => {
    mockApi();
    const view = mount(CAREGIVER);
    expect(await screen.findByRole('button', { name: 'Continue' })).toBeDisabled();
    await typeCode(view, 'bcdf ghjk');
    await screen.findByRole('button', { name: 'Approve' });
    expect(posts[0]).toEqual(['/auth/device/pending', { user_code: 'bcdf ghjk' }]);
  });

  test('★ an unknown, expired or used code gets ONE uniform message', async () => {
    mockApi({ pending: httpError(404, { error: 'pair_invalid' }) });
    const view = mount(ADMIN);
    await typeCode(view, 'AAAA-AAAA');
    expect((await screen.findByRole('alert')).textContent).toBe('That code isn’t waiting. Check the code on your TV.');
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  test('another failure (a limiter) shows the server\'s own words', async () => {
    mockApi({ pending: httpError(429, { error: 'Too many attempts. Try again later.' }) });
    const view = mount(ADMIN);
    await typeCode(view, 'AAAA-AAAA');
    expect((await screen.findByRole('alert')).textContent).toBe('Too many attempts. Try again later.');
  });
});

describe('★ a link from the TV\'s QR code (#1237 link)', () => {
  test('★ a valid code goes straight to the review card, by the same look-up as typing, as admin and caregiver', async () => {
    await forEachRole(async (_name, who) => {
      mockApi();
      const view = mount(who, '/pair?code=bcdf-ghjk');
      const review = await screen.findByTestId('pair-review');
      // The one request: the typed path's look-up, with the code in the TV's own form.
      expect(posts).toEqual([['/auth/device/pending', { user_code: 'BCDF-GHJK' }]]);
      expect(review.querySelector('.pair-review__label').textContent).toBe('“Living room”');
      expect(review.textContent).toContain('the code on its screen is BCDF-GHJK');
      expect(screen.queryByLabelText('Code on the TV'), 'the typing step is skipped').toBeNull();
      view.unmount();
      vi.restoreAllMocks();
    });
  });

  // On a FAKE clock moved on by minutes, so an approve that follows the look-up later (a timer of 300 ms, a second, a minute:
  // the shapes the review of c7e95c20 found surviving a 50 ms wait) has every chance to happen, and again after the page is gone.
  test('★ a link alone NEVER approves or denies, however long the page stays open, and after it closes', async () => {
    vi.useFakeTimers();
    try {
      mockApi();
      const view = mount(CAREGIVER, '/pair?code=BCDFGHJK');
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByTestId('pair-review')).toBeTruthy();
      expect(posts).toEqual([['/auth/device/pending', { user_code: 'BCDF-GHJK' }]]);
      for (let minute = 0; minute < 5; minute += 1) {
        await act(async () => { await vi.advanceTimersByTimeAsync(60 * 1000); });
      }
      expect(posts.map(([p]) => p), 'something but the look-up was sent while the page stood open').toEqual(['/auth/device/pending']);
      expect(screen.queryByText(/Your TV is connected/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
      view.unmount();
      await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60 * 1000); });
      expect(posts.map(([p]) => p), 'something was sent after the page closed').toEqual(['/auth/device/pending']);
    } finally {
      vi.useRealTimers();
    }
  });

  test('★ the tap on Approve is what approves, with the link\'s code', async () => {
    mockApi();
    const view = mount(CAREGIVER, '/pair?code=BCDFGHJK');
    await screen.findByTestId('pair-review');
    await view.user.click(screen.getByRole('button', { name: 'Approve' }));
    expect((await screen.findByText(/Your TV is connected\./))).toBeTruthy();
    expect(posts).toEqual([
      ['/auth/device/pending', { user_code: 'BCDF-GHJK' }],
      ['/auth/device/approve', { user_code: 'BCDF-GHJK' }],
    ]);
  });

  test('Deny from a link sends deny, with the link\'s code', async () => {
    mockApi();
    const view = mount(ADMIN, '/pair?code=BCDF-GHJK');
    await view.user.click(await screen.findByRole('button', { name: 'Deny' }));
    await screen.findByText(/That TV was not connected/);
    expect(posts.at(-1)).toEqual(['/auth/device/deny', { user_code: 'BCDF-GHJK' }]);
  });

  test('★ the code leaves the address at once, and the page keeps it', async () => {
    mockApi();
    mount(ADMIN, '/pair?code=BCDF-GHJK&keep=1');
    await screen.findByTestId('pair-review');
    expect(where()).toBe('/pair?keep=1'); // only `code` goes; anything else in the query is left alone
    expect(posts[0]).toEqual(['/auth/device/pending', { user_code: 'BCDF-GHJK' }]);
  });

  test('★ a code of the wrong shape leaves the address too, and is not used', async () => {
    mockApi();
    mount(ADMIN, '/pair?code=NOT-A-CODE');
    expect((await screen.findByLabelText('Code on the TV')).value).toBe('');
    await waitFor(() => expect(where()).toBe('/pair'));
    expect(posts).toEqual([]);
  });

  // Not the TV's shape: too short or long, a vowel, an L or a digit, a space or another dash, the long s (which upper-cases to S),
  // a right-to-left mark, empty. Each one: the empty box, no request, no message.
  test.each([
    'BCDF-GHJ', 'BCDFGHJKM', 'ACDF-GHJK', 'BCDL-GHJK', 'BCD1-GHJK', 'BCDF GHJK', 'BCDF_GHJK', 'BCDF–GHJK', 'BCDF--GHJK',
    'ſCDF-GHJK', '‏BCDF-GHJK', '',
  ])('★ not a code: %j gives the empty box and no request', async (code) => {
    mockApi();
    mount(CAREGIVER, `/pair?code=${encodeURIComponent(code)}`);
    expect((await screen.findByLabelText('Code on the TV')).value).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(posts).toEqual([]);
  });

  test('★ the arrived-by-link sentence is on the review card only when it came from a link', async () => {
    mockApi();
    const view = mount(ADMIN, '/pair?code=BCDF-GHJK');
    expect((await screen.findByTestId('pair-from-link')).textContent).toBe(FROM_LINK);
    expect(FROM_LINK).toBe('You opened this from a link or QR code. Only approve if you scanned it from your own TV’s screen.');
    // Approve, then a typed code: no sentence.
    await view.user.click(screen.getByRole('button', { name: 'Approve' }));
    await view.user.click(await screen.findByRole('button', { name: 'Connect another TV' }));
    await typeCode(view, 'MNPQ-RSTV');
    await screen.findByTestId('pair-review');
    expect(screen.queryByTestId('pair-from-link')).toBeNull();
    expect(document.body.textContent).not.toContain('You opened this from a link');
  });

  test('a typed code never shows the sentence', async () => {
    mockApi();
    const view = mount(CAREGIVER);
    await typeCode(view, 'BCDF-GHJK');
    await screen.findByTestId('pair-review');
    expect(screen.queryByTestId('pair-from-link')).toBeNull();
  });

  test('★ a link\'s code that is not waiting ends on the uniform message with the EMPTY box', async () => {
    mockApi({ pending: httpError(404, { error: 'pair_invalid' }) });
    mount(ADMIN, '/pair?code=BCDF-GHJK');
    expect((await screen.findByRole('alert')).textContent).toBe('That code isn’t waiting. Check the code on your TV.');
    expect((await screen.findByLabelText('Code on the TV')).value).toBe('');
    expect(screen.queryByTestId('pair-review')).toBeNull();
  });

  test('a new link opened while the page is open (the same tab) looks up the new code', async () => {
    mockApi();
    mount(ADMIN, '/pair?code=BCDF-GHJK');
    await screen.findByTestId('pair-review');
    act(() => { goTo('/pair?code=WXYZ-MNPQ'); });
    await waitFor(() => expect(posts.at(-1)).toEqual(['/auth/device/pending', { user_code: 'WXYZ-MNPQ' }]));
    expect((await screen.findByTestId('pair-review')).textContent).toContain('the code on its screen is WXYZ-MNPQ');
    await waitFor(() => expect(where()).toBe('/pair'));
    expect(posts.filter(([p]) => p === '/auth/device/approve')).toEqual([]);
  });

  test('★ a new link of the wrong shape opened while the page is open is ignored: the empty box, no request', async () => {
    mockApi();
    mount(ADMIN, '/pair?code=BCDF-GHJK');
    await screen.findByTestId('pair-review');
    act(() => { goTo('/pair?code=JUNK-CODE'); });
    expect((await screen.findByLabelText('Code on the TV')).value).toBe('');
    await waitFor(() => expect(where()).toBe('/pair'));
    expect(posts).toEqual([['/auth/device/pending', { user_code: 'BCDF-GHJK' }]]);
  });

  // The address the link opened is REPLACED, not followed by a new entry: Back must not return to an address that carries the
  // code (where the page would also look it up again).
  test('★ Back after a link goes to where the person was, not to the address with the code', async () => {
    mockApi();
    mount(ADMIN, '/somewhere');
    act(() => { goTo('/pair?code=BCDF-GHJK'); }); // the link opened in this tab
    await screen.findByTestId('pair-review');
    await waitFor(() => expect(where()).toBe('/pair'));
    act(() => { goTo(-1); });
    await waitFor(() => expect(where()).toBe('/somewhere'));
    expect(posts).toEqual([['/auth/device/pending', { user_code: 'BCDF-GHJK' }]]);
  });

  // Once the server has answered the link's look-up, the code is spent. A 401 later (the session revoked while the page is
  // open) brings the sign-in form; signing in again must open on the empty box, not look the same code up a second time.
  test('★ a link\'s code is looked up once: after approving, a sign-out and a new sign-in open on the empty box', async () => {
    mockApi();
    const view = mount(ADMIN, '/pair?code=BCDF-GHJK');
    await view.user.click(await screen.findByRole('button', { name: 'Approve' }));
    await screen.findByText(/Your TV is connected\./);
    view.rerenderWith({ user: null }); // what a 401 does to the signed-in user
    await signIn(view);
    await waitFor(() => expect(posts.map(([p]) => p)).toContain('/auth/login'));
    view.rerenderWith({ user: ADMIN }); // the sign-in is published
    expect((await screen.findByLabelText('Code on the TV')).value).toBe('');
    expect(posts.map(([p]) => p)).toEqual(['/auth/device/pending', '/auth/device/approve', '/auth/login']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('★ the same for a link\'s code that was not waiting: no second look-up after signing in again', async () => {
    mockApi({ pending: httpError(404, { error: 'pair_invalid' }) });
    const view = mount(ADMIN, '/pair?code=BCDF-GHJK');
    await screen.findByRole('alert');
    view.rerenderWith({ user: null });
    await signIn(view);
    await waitFor(() => expect(posts.map(([p]) => p)).toContain('/auth/login'));
    view.rerenderWith({ user: ADMIN });
    expect((await screen.findByLabelText('Code on the TV')).value).toBe('');
    expect(posts.map(([p]) => p)).toEqual(['/auth/device/pending', '/auth/login']);
  });
});

describe('what is shown before approving', () => {
  test('★ the label is in quotes, the device text is its own element, and the warning names the code', async () => {
    await forEachRole(async (_name, who) => {
      mockApi();
      const view = mount(who);
      await typeCode(view, 'bcdfghjk');
      const review = await screen.findByTestId('pair-review');
      const label = review.querySelector('.pair-review__label');
      const device = review.querySelector('.pair-review__device');
      expect(label.textContent).toBe('“Living room”');
      expect(device.textContent).toBe('Chrome on Android');
      // two elements, never one joined string
      expect(label).not.toBe(device);
      expect(label.textContent).not.toContain('Chrome');
      expect(within(review).getByText('Requested 3 minutes ago')).toBeTruthy();
      expect(review.textContent).toContain('Only approve if this is your TV and the code on its screen is BCDF-GHJK');
      expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Deny' })).toBeTruthy();
      view.unmount();
    });
  });

  test('★ control and bidirectional characters in the label or device text are stripped, and it is text, not markup', async () => {
    mockApi({ pending: { label: '‮Living\u0007 <b>room</b>⁦', device: 'Mac‏ OS\u0000', created_at: naive(0) } });
    const view = mount(CAREGIVER);
    await typeCode(view, 'BCDFGHJK');
    const review = await screen.findByTestId('pair-review');
    expect(review.querySelector('.pair-review__label').textContent).toBe('“Living <b>room</b>”');
    expect(review.querySelector('b')).toBeNull();
    expect(review.querySelector('.pair-review__device').textContent).toBe('Mac OS');
    expect(screen.getByText('Requested just now')).toBeTruthy();
  });
});

describe('answering', () => {
  test('★ Approve sends the typed code and says the TV is connected', async () => {
    mockApi();
    const view = mount(ADMIN);
    await typeCode(view, 'bcdfghjk');
    await view.user.click(await screen.findByRole('button', { name: 'Approve' }));
    expect((await screen.findByRole('status')).textContent).toContain('Your TV is connected.');
    expect(posts.at(-1)).toEqual(['/auth/device/approve', { user_code: 'bcdfghjk' }]);
  });

  test('Deny sends deny, not approve', async () => {
    mockApi();
    const view = mount(CAREGIVER);
    await typeCode(view, 'BCDFGHJK');
    await view.user.click(await screen.findByRole('button', { name: 'Deny' }));
    await screen.findByText(/That TV was not connected/);
    expect(posts.map(([p]) => p)).toEqual(['/auth/device/pending', '/auth/device/deny']);
  });

  test('★ 409 tv_limit says how to make room, and the page stays on the TV so Approve can be pressed again', async () => {
    mockApi({ approve: httpError(409, { error: 'tv_limit' }) });
    const view = mount(ADMIN);
    await typeCode(view, 'BCDFGHJK');
    await view.user.click(await screen.findByRole('button', { name: 'Approve' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/You already have 5 TVs connected \(or waiting\)\. Disconnect one/);
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
  });

  test('a code that ran out while the page was open gets the same uniform message and a fresh box', async () => {
    mockApi({ approve: httpError(404, { error: 'pair_invalid' }) });
    const view = mount(ADMIN);
    await typeCode(view, 'BCDFGHJK');
    await view.user.click(await screen.findByRole('button', { name: 'Approve' }));
    expect((await screen.findByRole('alert')).textContent).toBe('That code isn’t waiting. Check the code on your TV.');
    expect((await screen.findByLabelText('Code on the TV')).value).toBe('');
  });
});

describe('★ signed out: the sign-in form on this page, and the code survives it', () => {
  test('★ the ordinary sign-in form; after signing in, the review card for the SAME code, and the page stays here', async () => {
    mockApi();
    const view = mount(null, '/pair?code=BCDF-GHJK');
    publishOnLogin(view);
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
    // Nothing is asked about the TV before anyone is signed in, and the code has already left the address.
    expect(posts).toEqual([]);
    await waitFor(() => expect(where()).toBe('/pair'));
    await signIn(view);
    const review = await screen.findByTestId('pair-review');
    expect(review.textContent).toContain('the code on its screen is BCDF-GHJK');
    expect(screen.getByTestId('pair-from-link')).toBeTruthy();
    expect(posts).toEqual([
      ['/auth/login', { username: 'nacho', password: 'hunter22' }],
      ['/auth/device/pending', { user_code: 'BCDF-GHJK' }],
    ]);
    expect(where(), 'the sign-in did not send the page to /').toBe('/pair');
  });

  test('★ through the two-factor step too', async () => {
    mockApi({ login: { mfaRequired: true, mfaToken: 'mfa-short-lived' } });
    const view = mount(null, '/pair?code=BCDF-GHJK');
    publishOnLogin(view);
    await signIn(view);
    await view.user.type(await screen.findByLabelText('Verification code'), '123456');
    await view.user.click(screen.getByRole('button', { name: 'Verify' }));
    await screen.findByTestId('pair-review');
    expect(posts.map(([p]) => p)).toEqual(['/auth/login', '/auth/login/mfa', '/auth/device/pending']);
    expect(posts.at(-1)).toEqual(['/auth/device/pending', { user_code: 'BCDF-GHJK' }]);
    expect(where()).toBe('/pair');
  });

  test('signed out without a link: the sign-in form, then the empty box', async () => {
    mockApi();
    const view = mount(null);
    publishOnLogin(view);
    await signIn(view);
    expect((await screen.findByLabelText('Code on the TV')).value).toBe('');
    expect(posts.map(([p]) => p)).toEqual(['/auth/login']);
  });

  // Through the REAL api client over a stubbed fetch: a wrong password is a 401, and api.js answers every 401 by setting the
  // address to the signed-out route. Before #1237 link that was #/login, which on this page lost the code and the message.
  test('★ a wrong password keeps the page and the code: the 401 does not send the address to #/login', async () => {
    const json = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
    const seen = [];
    let attempts = 0;
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      seen.push([String(url), init.body ? JSON.parse(init.body) : undefined]);
      if (url === '/api/auth/status') return json(200, { needsSetup: false, demo: false });
      if (url === '/api/auth/login') {
        attempts += 1;
        return attempts === 1 ? json(401, { error: 'Incorrect username or password' }) : json(200, SESSION);
      }
      if (url === '/api/auth/device/pending') return json(200, PENDING);
      return json(200, {});
    }));
    // The real app's address once the code has left it (the router here is a memory one, so the window's is set by hand).
    window.history.replaceState(null, '', '/#/pair');
    try {
      const view = mount(null, '/pair?code=BCDF-GHJK');
      publishOnLogin(view);
      await signIn(view, { pw: 'wrong' });
      expect(await screen.findByText('Incorrect username or password')).toBeTruthy();
      expect(window.location.hash, 'api.js sent the page to the sign-in route').toBe('#/pair');
      // And the right password then shows the TV the link named.
      await view.user.clear(screen.getByLabelText('Password'));
      await view.user.type(screen.getByLabelText('Password'), 'hunter22');
      await view.user.click(screen.getByRole('button', { name: 'Sign in' }));
      expect((await screen.findByTestId('pair-review')).textContent).toContain('BCDF-GHJK');
      expect(seen.find(([u]) => u === '/api/auth/device/pending')[1]).toEqual({ user_code: 'BCDF-GHJK' });
    } finally {
      vi.unstubAllGlobals();
      setToken(null);
    }
  });

  test('★ while the sign-in form holds a link\'s code, the reload after a spell in the background is held off', async () => {
    mockApi();
    const view = mount(null, '/pair?code=BCDF-GHJK');
    await screen.findByRole('button', { name: 'Sign in' });
    expect(isReloadHeld()).toBe(true);
    view.unmount();
    expect(isReloadHeld()).toBe(false);
    // Without a code there is nothing to lose: no hold.
    const plain = mount(null);
    await screen.findByRole('button', { name: 'Sign in' });
    expect(isReloadHeld()).toBe(false);
    plain.unmount();
  });
});

describe('who sees what', () => {
  test('★ a TV session is sent to its own screen and nothing is asked, with a link too', async () => {
    for (const route of ['/pair', '/pair?code=BCDF-GHJK']) {
      mockApi();
      const view = mount({ ...CAREGIVER, kind: 'tv' }, route);
      expect(await screen.findByTestId('tv-screen')).toBeTruthy();
      expect(where()).toBe('/tv');
      expect(posts).toEqual([]);
      view.unmount();
    }
  });

  test('★ a signed-out TV goes to ITS pairing screen, never this sign-in form (a password here makes an ordinary session)', async () => {
    mockApi();
    markTvMode();
    mount(null, '/pair?code=BCDF-GHJK');
    expect(await screen.findByTestId('tv-pair-screen')).toBeTruthy();
    expect(where()).toBe('/tv/pair');
    expect(screen.queryByLabelText('Username')).toBeNull();
    expect(posts).toEqual([]);
  });

  test('nothing renders while the sign-in is still being checked', async () => {
    mockApi();
    const view = renderAs(null, <Routes><Route path="/pair" element={<PairTv />} /></Routes>, { route: '/pair', loading: true });
    await waitFor(() => expect(view.container.textContent).toBe(''));
  });
});

describe('helpers', () => {
  test('displayCode shows eight letters as the TV does, and anything else as typed in capitals', () => {
    expect(displayCode('bcdf ghjk')).toBe('BCDF-GHJK');
    expect(displayCode('BCDFGHJK')).toBe('BCDF-GHJK');
    expect(displayCode('bcd')).toBe('BCD');
  });
  test('requestedAgo is whole minutes, singular and plural, and read as UTC', () => {
    const now = Date.parse('2026-11-28T10:10:00Z');
    expect(requestedAgo('2026-11-28 10:09:30', now)).toBe('requested just now');
    expect(requestedAgo('2026-11-28 10:09:00', now)).toBe('requested 1 minute ago');
    expect(requestedAgo('2026-11-28 10:07:00', now)).toBe('requested 3 minutes ago');
    expect(requestedAgo('garbage', now)).toBeNull();
  });
});
