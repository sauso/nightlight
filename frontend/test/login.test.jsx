// The login screen — first-run setup, sign-in, and the second-factor step.
//
// ★ WHY UNITS HERE WHEN e2e ALREADY SIGNS IN. The Playwright suite covers the happy paths against a
// real server, so these deliberately go where it cannot cheaply reach: the states BETWEEN screens.
// This one component is three screens (setup / sign-in / code), switched by two pieces of state, and
// the failure modes are all "the wrong screen, convincingly rendered":
//
//   * `needsSetup === null` renders NOTHING. A first-run install that flashed "Sign in" before
//     switching to "Create admin account" would invite someone to type credentials for an account
//     that does not exist yet.
//   * `await login()` before `navigate('/')` — not awaiting sends you to a guarded route with a user
//     the context has not published, and the guard bounces you straight back to the login screen. It
//     looks exactly like a rejected password.
//   * the code step must not leak the short-lived MFA token, and backing out of it must not leave a
//     half-authenticated state lying around.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, act } from '@testing-library/react';
import { RETRY_BASE_MS } from '../src/lib/useAutoRetry.js';
import { Routes, Route, useLocation } from 'react-router-dom';
import { renderAs, ADMIN } from './helpers/render.jsx';
import Login from '../src/pages/Login.jsx';
import { api } from '../src/lib/api.js';

const Probe = () => <div>at {useLocation().pathname}</div>;

// Signed OUT: the login screen is the one place the app renders with no user.
function mount() {
  return renderAs(
    null,
    <>
      <Probe />
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="*" element={<div>signed in</div>} />
      </Routes>
    </>,
    { route: '/login' }
  );
}

const SESSION = { token: 'tok-123', user: ADMIN };

let postSpy;

function mockStatus(needsSetup) {
  vi.spyOn(api, 'get').mockResolvedValue({ needsSetup });
}

afterEach(() => { vi.restoreAllMocks(); delete window.Capacitor; });

// Owner testing 2026-11-05 (Android): a server whose username you do not know left you stuck here, because "Change server"
// only lived in Settings. The sign-in screen offers it in the native app (and only there: a browser has no saved server).
describe('★ Change server on the sign-in screen', () => {
  const native = () => {
    const ServerConfig = { clear: vi.fn().mockResolvedValue(), restart: vi.fn().mockResolvedValue() };
    window.Capacitor = { isNativePlatform: () => true, Plugins: { ServerConfig } };
    return ServerConfig;
  };

  test('in the native app the button is there on sign-in and on first-run setup, and forgets the server', async () => {
    const ServerConfig = native();
    mockStatus(false);
    const first = mount();
    await first.user.click(await screen.findByRole('button', { name: 'Change server' }));
    await waitFor(() => expect(ServerConfig.restart).toHaveBeenCalled());
    expect(ServerConfig.clear).toHaveBeenCalled();
    first.unmount();
    mockStatus(true);
    mount();
    expect(await screen.findByRole('button', { name: 'Change server' })).toBeTruthy();
  });

  test('in a browser there is no Change server button', async () => {
    mockStatus(false);
    mount();
    await screen.findByRole('button', { name: 'Sign in' });
    expect(screen.queryByRole('button', { name: 'Change server' })).toBeNull();
  });

  test('the "Can\'t reach" screen offers it too, in the native app', async () => {
    native();
    vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'));
    mount();
    await screen.findByText(/Can't reach Nightlight/);
    expect(screen.getByRole('button', { name: 'Change server' })).toBeTruthy();
  });
});

describe('which of the three screens is shown', () => {
  test('★ nothing at all until the server says whether setup is needed', async () => {
    // A flash of the wrong screen is the failure here, so the assertion is that neither appears —
    // not merely that the right one eventually does.
    let resolveStatus;
    vi.spyOn(api, 'get').mockReturnValue(new Promise((r) => { resolveStatus = r; }));
    mount();
    expect(screen.queryByLabelText('Username')).toBeNull();
    expect(screen.queryByRole('button', { name: /Sign in|Create admin/ })).toBeNull();

    resolveStatus({ needsSetup: true });
    // A fresh install opens on the welcome screen (FirstRun.jsx); the account form comes after "Get started".
    expect(await screen.findByRole('button', { name: 'Get started' })).toBeTruthy();
  });

  test('an established install gets the sign-in form', async () => {
    mockStatus(false);
    mount();
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByLabelText('First name'), 'no name fields once an admin exists').toBeNull();
  });

  test('★ a fresh install opens on the welcome screen with the steps, and only then asks for the account (names included)', async () => {
    mockStatus(true);
    const { user } = mount();
    expect(await screen.findByRole('heading', { name: 'Welcome to Nightlight' })).toBeTruthy();
    expect(screen.getByText('Add your child')).toBeTruthy();
    expect(screen.queryByLabelText('Username'), 'no account form yet').toBeNull();
    await user.click(screen.getByRole('button', { name: 'Get started' }));
    expect(await screen.findByLabelText('First name')).toBeTruthy();
    expect(screen.getByLabelText('Last name')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Create your account' })).toBeTruthy();
  });

  test('★ #382: a failed status check says the server cannot be reached; it does NOT show sign-in', async () => {
    // Was: the sign-in form (needsSetup = false). That put a password form in front of someone whose
    // server was down, and on a fresh install it hid the setup form. Neither form until the server answers.
    vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'));
    mount();
    expect(await screen.findByText(/Can't reach Nightlight/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    expect(screen.queryByLabelText('Username')).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  test('★ #382: Try again asks again, and the right form appears once the server answers', async () => {
    const get = vi.spyOn(api, 'get').mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ needsSetup: true });
    const { user } = mount();
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Welcome to Nightlight' }), 'the first-run welcome screen, not a guessed sign-in').toBeTruthy();
    expect(get).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/Can't reach/)).toBeNull();
  });

  test('★ #382: it retries by itself, without a tap', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const get = vi.spyOn(api, 'get').mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ needsSetup: false });
      mount();
      await screen.findByText(/Can't reach Nightlight/);
      expect(get).toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_BASE_MS); });
      expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
      expect(get).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('#382: a manual Try again and the automatic retry never run together', () => {
  test('★ Try again pressed just before the timer fires, GET still pending: ONE status check, ONE guest sign-in', async () => {
    // After the first failure `statusFailures` stays positive, so the 5 s timer is armed while the manual
    // check is pending. Unguarded, the timer started a second GET; both answered { demo: true } and both
    // posted /auth/guest, consuming two of the shared demo's active session slots.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const pending = [];
      const get = vi.spyOn(api, 'get')
        .mockRejectedValueOnce(new Error('offline'))
        .mockImplementation(() => new Promise((resolve) => { pending.push(resolve); }));
      const guest = vi.spyOn(api, 'post').mockResolvedValue(SESSION);
      mount();
      const tryAgain = await screen.findByRole('button', { name: 'Try again' });
      await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_BASE_MS - 500); });
      expect(get, 'the timer has not fired yet').toHaveBeenCalledTimes(1);

      act(() => { tryAgain.click(); }); // manual retry; its GET stays pending
      expect(get).toHaveBeenCalledTimes(2);
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); // the 5 s timer's moment passes
      expect(get, 'the timer must not start a second status check beside the pending one').toHaveBeenCalledTimes(2);

      await act(async () => { pending.forEach((resolve) => resolve({ demo: true })); });
      await waitFor(() => expect(guest).toHaveBeenCalled());
      expect(guest.mock.calls.filter(([path]) => path === '/auth/guest')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('★ the status answer and the retry timer land in the same tick, before React re-renders: ONE guest sign-in', async () => {
    // The ordering the in-flight guard above does not cover (review of #715): the manual check has ANSWERED, so
    // its flag is already clear, but React has not yet committed statusFailures = 0, which is what clears the
    // 5 s timer. The timer's call then started a second GET and a second POST /auth/guest.
    vi.useFakeTimers(); // no shouldAdvanceTime: the test alone decides when the timer comes due
    try {
      const pending = [];
      const get = vi.spyOn(api, 'get')
        .mockRejectedValueOnce(new Error('offline'))
        .mockImplementation(() => new Promise((resolve) => { pending.push(resolve); }));
      const guest = vi.spyOn(api, 'post').mockImplementation(() => new Promise(() => {})); // the guest sign-in stays out
      mount();
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      const tryAgain = screen.getByRole('button', { name: 'Try again' });
      await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_BASE_MS - 10); });
      act(() => { tryAgain.click(); });
      expect(pending, 'precondition: the manual check is out').toHaveLength(1);

      await act(async () => {
        pending[0]({ demo: true }); // the manual check answers, and its continuation runs...
        for (let i = 0; i < 3; i += 1) await Promise.resolve();
        await vi.advanceTimersByTimeAsync(20); // ...then the 5 s timer comes due, all inside one act: no commit yet
        pending.slice(1).forEach((resolve) => resolve({ demo: true }));
        for (let i = 0; i < 3; i += 1) await Promise.resolve();
      });
      expect(guest.mock.calls.filter(([path]) => path === '/auth/guest'), 'one guest session only').toHaveLength(1);
      expect(get, 'and no status check after the guest sign-in began').toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  test('★ a Try again that succeeds cancels the pending automatic retry: no further status check', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const get = vi.spyOn(api, 'get').mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ needsSetup: false });
      mount();
      const tryAgain = await screen.findByRole('button', { name: 'Try again' });
      await act(async () => { tryAgain.click(); });
      expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
      expect(get).toHaveBeenCalledTimes(2);
      await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
      expect(get, 'the 5 s retry armed by the first failure was cancelled by the answer').toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  test('★ while /auth/status keeps failing it retries after 5, 10 and 20 s, then every 30 s', async () => {
    // The schedule README.md promises. Setting the count to 1 instead of adding one stopped after the first
    // retry: the count never changed again, so nothing re-armed the timer.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const at = [];
      vi.spyOn(api, 'get').mockImplementation(() => {
        at.push(Date.now());
        return Promise.reject(new Error('offline'));
      });
      mount();
      await screen.findByText(/Can't reach Nightlight/);
      // Short slices, each in its own act(), so React commits each failure (and the next timer is armed) before
      // the clock moves on; a slice is also how late a retry can be seen, hence the one second of slack below.
      for (let t = 0; t < 130000; t += 250) {
        await act(async () => { await vi.advanceTimersByTimeAsync(250); });
      }
      const gaps = at.slice(1).map((t, i) => t - at[i]);
      const expected = [5000, 10000, 20000, 30000, 30000, 30000];
      expect(gaps, `the gaps between checks were ${gaps.join(', ')} ms`).toHaveLength(expected.length);
      expected.forEach((wait, i) => {
        expect(gaps[i], `check ${i + 2}`).toBeGreaterThanOrEqual(wait);
        expect(gaps[i], `check ${i + 2}`).toBeLessThan(wait + 1000);
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('signing in', () => {
  beforeEach(() => {
    mockStatus(false);
    postSpy = vi.spyOn(api, 'post').mockResolvedValue(SESSION);
  });

  const fillAndSubmit = async (user, { name = 'nacho', pw = 'hunter22' } = {}) => {
    await user.type(await screen.findByLabelText('Username'), name);
    await user.type(screen.getByLabelText('Password'), pw);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
  };

  test('posts the credentials and lands inside the app', async () => {
    const { user } = mount();
    await fillAndSubmit(user);
    await waitFor(() => expect(postSpy).toHaveBeenCalledWith('/auth/login', { username: 'nacho', password: 'hunter22' }));
    expect(await screen.findByText('at /')).toBeTruthy();
  });

  test('★★ it waits for the session to be established BEFORE navigating', async () => {
    // `login()` fetches the media token and only then publishes the user. Navigating first would put
    // a guarded route in front of a context that still says "signed out", and the guard would bounce
    // straight back here — indistinguishable, to the person, from a wrong password.
    const { user, auth } = mount();
    let finishLogin;
    auth.login.mockImplementation(() => new Promise((r) => { finishLogin = r; }));

    await fillAndSubmit(user);
    await waitFor(() => expect(auth.login).toHaveBeenCalledWith('tok-123', ADMIN));
    expect(screen.getByText('at /login'), 'still here while the session is being set up').toBeTruthy();

    finishLogin();
    expect(await screen.findByText('at /')).toBeTruthy();
  });

  test('a rejected sign-in shows the reason and stays put', async () => {
    postSpy = vi.spyOn(api, 'post').mockRejectedValue(new Error('Invalid username or password'));
    const { user, auth } = mount();
    await fillAndSubmit(user);

    expect(await screen.findByText('Invalid username or password')).toBeTruthy();
    expect(screen.getByText('at /login')).toBeTruthy();
    expect(auth.login).not.toHaveBeenCalled();
  });

  test('★ #1233 a disabled account\'s 403 shows the server\'s message, keeps you on the form, and signs nobody out', async () => {
    // Through the REAL api client over a faked fetch, not a rejected spy: api.js decides by STATUS (any 401 clears the
    // token and goes to #/login; a 403 keeps the server's message), so only the real client shows what this form does
    // with the answer the server gives a disabled account whose password is right (routes/auth.js, /login).
    postSpy.mockRestore();
    const realFetch = globalThis.fetch;
    const seen = [];
    globalThis.fetch = vi.fn(async (url, init = {}) => {
      seen.push(`${init.method || 'GET'} ${String(url)}`);
      return { ok: false, status: 403, text: async () => JSON.stringify({ error: 'This account is disabled. Ask an admin.', code: 'ACCOUNT_DISABLED' }) };
    });
    window.location.hash = '#/somewhere';
    try {
      const { user, auth } = mount();
      await fillAndSubmit(user);
      expect(await screen.findByText('This account is disabled. Ask an admin.')).toBeTruthy();
      expect(seen).toEqual(['POST /api/auth/login']);
      expect(screen.getByText('at /login')).toBeTruthy();
      expect(auth.login).not.toHaveBeenCalled();
      // A 401 would have sent the page to #/login (api.js); a 403 leaves it alone.
      expect(window.location.hash).toBe('#/somewhere');
      expect(screen.getByRole('button', { name: 'Sign in' }).disabled).toBe(false);
    } finally {
      globalThis.fetch = realFetch;
      window.location.hash = '';
    }
  });

  test('the form is usable again after a failure', async () => {
    // `finally { setBusy(false) }` — without it a single typo would leave the button disabled forever
    // and the only way back would be a page reload.
    postSpy = vi.spyOn(api, 'post').mockRejectedValue(new Error('nope'));
    const { user } = mount();
    await fillAndSubmit(user);
    await screen.findByText('nope');
    expect(screen.getByRole('button', { name: 'Sign in' }).disabled).toBe(false);
  });

  test('★ the sign-in password has NO minimum length', async () => {
    // The other half of the setup-screen assertion, and the half that carries the consequence: a
    // floor here would lock out anyone whose existing password predates the rule, which is not a
    // security improvement. Asserting only the setup side left `minLength={needsSetup ? 8 : undefined}`
    // free to become an unconditional `minLength={8}` with the whole suite green.
    mount();
    expect((await screen.findByLabelText('Password')).getAttribute('minlength')).toBe(null);
  });

  test('password managers are given the right hints', async () => {
    // Wrong autocomplete tokens are why a manager offers to save a "new password" on every sign-in,
    // or silently fills the wrong field on the setup screen.
    mount();
    expect((await screen.findByLabelText('Username')).getAttribute('autocomplete')).toBe('username');
    expect(screen.getByLabelText('Password').getAttribute('autocomplete')).toBe('current-password');
  });

  test('★ the username is not auto-capitalised, auto-corrected or spell-checked (iOS turned "sam" into "Sam")', async () => {
    // A phone keyboard reads these attributes; jsdom cannot show the keyboard, so the attributes are the
    // observable behaviour. Dropping `autoCapitalize` brings the capital back on iOS with nothing else red.
    mount();
    const username = await screen.findByLabelText('Username');
    expect(username.getAttribute('autocapitalize')).toBe('none');
    expect(username.getAttribute('autocorrect')).toBe('off');
    expect(username.getAttribute('spellcheck')).toBe('false');
  });
});

// #1237 link: the TV approval page (pages/PairTv.jsx) shows this form with `stayHere`, and holds the TV's code in its own state;
// the default (every test above: "lands inside the app", "waits ... BEFORE navigating") is that a sign-in goes to `/`.
describe('★ stayHere: sign in and stay on the page that showed the form', () => {
  const mountStaying = () => renderAs(
    null,
    <>
      <Probe />
      <Routes>
        <Route path="/pair" element={<Login stayHere />} />
        <Route path="*" element={<div>somewhere else</div>} />
      </Routes>
    </>,
    { route: '/pair' }
  );
  // login() resolving is not the end: the navigate (when there is one) comes after it, through the router. Let it land.
  const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });

  test('★ a password sign-in publishes the session and does not navigate', async () => {
    mockStatus(false);
    postSpy = vi.spyOn(api, 'post').mockResolvedValue(SESSION);
    const { user, auth } = mountStaying();
    await user.type(await screen.findByLabelText('Username'), 'nacho');
    await user.type(screen.getByLabelText('Password'), 'hunter22');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(auth.login).toHaveBeenCalledWith('tok-123', ADMIN));
    await settle();
    expect(screen.getByText('at /pair')).toBeTruthy();
    expect(screen.queryByText('somewhere else')).toBeNull();
  });

  test('★ so does the two-factor step', async () => {
    mockStatus(false);
    postSpy = vi.spyOn(api, 'post').mockResolvedValueOnce({ mfaRequired: true, mfaToken: 'short-lived' }).mockResolvedValue(SESSION);
    const { user, auth } = mountStaying();
    await user.type(await screen.findByLabelText('Username'), 'nacho');
    await user.type(screen.getByLabelText('Password'), 'hunter22');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await user.type(await screen.findByLabelText('Verification code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(auth.login).toHaveBeenCalledWith('tok-123', ADMIN));
    await settle();
    expect(screen.getByText('at /pair')).toBeTruthy();
  });

  test('and the demo\'s guest sign-in', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ demo: true });
    postSpy = vi.spyOn(api, 'post').mockResolvedValue(SESSION);
    const { auth } = mountStaying();
    await waitFor(() => expect(auth.login).toHaveBeenCalledWith('tok-123', ADMIN));
    await settle();
    expect(postSpy).toHaveBeenCalledWith('/auth/guest');
    expect(screen.getByText('at /pair')).toBeTruthy();
  });
});

describe('first-run setup', () => {
  beforeEach(() => {
    mockStatus(true);
    postSpy = vi.spyOn(api, 'post').mockResolvedValue(SESSION);
  });

  test('posts the names alongside the credentials, to /auth/setup', async () => {
    const { user } = mount();
    await user.click(await screen.findByRole('button', { name: 'Get started' }));
    await user.type(await screen.findByLabelText('First name'), 'Nacho');
    await user.type(screen.getByLabelText('Last name'), 'Leone');
    await user.type(screen.getByLabelText('Username'), 'nacho');
    await user.type(screen.getByLabelText('Password'), 'longenough1');
    await user.click(screen.getByRole('button', { name: 'Create admin account' }));

    await waitFor(() => expect(postSpy).toHaveBeenCalledWith('/auth/setup', {
      username: 'nacho', password: 'longenough1', first_name: 'Nacho', last_name: 'Leone',
    }));
    // Creating the first admin is Step 1 of the guide, so it goes straight on to /setup (Step 2) rather than to / and the gate's
    // redirect. (A normal sign-in still lands at /; see the tests above.)
    expect(await screen.findByText('at /setup')).toBeInTheDocument();
  });

  test('★ the first password has a minimum length; signing in does not', async () => {
    // The floor belongs on the screen that CREATES a password. Putting it on the sign-in form would
    // lock out anyone whose existing password predates the rule, which is not a security improvement.
    const { user } = mount();
    await user.click(await screen.findByRole('button', { name: 'Get started' }));
    expect((await screen.findByLabelText('Password')).getAttribute('minlength')).toBe('8');
    expect(screen.getByLabelText('Password').getAttribute('autocomplete')).toBe('new-password');
  });
});

describe('★ the second-factor step', () => {
  const MFA_CHALLENGE = { mfaRequired: true, mfaToken: 'short-lived-abc123' };

  async function reachCodeStep(user) {
    await user.type(await screen.findByLabelText('Username'), 'nacho');
    await user.type(screen.getByLabelText('Password'), 'hunter22');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    return screen.findByLabelText('Verification code');
  }

  beforeEach(() => {
    mockStatus(false);
    postSpy = vi.spyOn(api, 'post').mockResolvedValue(MFA_CHALLENGE);
  });

  test('a challenge swaps the password form for the code form, and signs nobody in yet', async () => {
    const { user, auth } = mount();
    expect(await reachCodeStep(user)).toBeTruthy();
    expect(screen.queryByLabelText('Password'), 'the password form is gone, not merely hidden').toBeNull();
    expect(auth.login, 'a challenge is not a session').not.toHaveBeenCalled();
  });

  test('★★ the short-lived token is never put on the page', async () => {
    // It is a credential — a bearer for the second half of a login. It belongs in state and in the
    // request body, and nowhere a screenshot, a screen recording or a shoulder can reach.
    const { user } = mount();
    await reachCodeStep(user);
    expect(document.body.textContent).not.toContain('short-lived-abc123');
    expect(document.body.innerHTML).not.toContain('short-lived-abc123');
  });

  test('the code is sent with its token, trimmed', async () => {
    // Trimming matters more than it looks: a code pasted from an authenticator app very often arrives
    // with a trailing space, and an untrimmed one fails as "invalid code" — sending the person back
    // to re-read a code that was right.
    const { user } = mount();
    await reachCodeStep(user);
    postSpy.mockResolvedValue(SESSION);
    await user.type(screen.getByLabelText('Verification code'), ' 123456 ');
    await user.click(screen.getByRole('button', { name: 'Verify' }));

    await waitFor(() => expect(postSpy).toHaveBeenCalledWith('/auth/login/mfa', {
      mfaToken: 'short-lived-abc123', code: '123456',
    }));
  });

  test('it also waits for the session before navigating', async () => {
    const { user, auth } = mount();
    await reachCodeStep(user);
    postSpy.mockResolvedValue(SESSION);
    let finishLogin;
    auth.login.mockImplementation(() => new Promise((r) => { finishLogin = r; }));

    await user.type(screen.getByLabelText('Verification code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(auth.login).toHaveBeenCalled());
    expect(screen.getByText('at /login')).toBeTruthy();

    finishLogin();
    expect(await screen.findByText('at /')).toBeTruthy();
  });

  test('a wrong code is reported without losing the challenge', async () => {
    // Staying on the code step is the point: a wrong digit must not send you back to re-enter your
    // password, which would mean a fresh challenge and a fresh 30-second code.
    const { user } = mount();
    await reachCodeStep(user);
    postSpy.mockRejectedValue(new Error('Invalid code'));
    await user.type(screen.getByLabelText('Verification code'), '000000');
    await user.click(screen.getByRole('button', { name: 'Verify' }));

    expect(await screen.findByText('Invalid code')).toBeTruthy();
    expect(screen.getByLabelText('Verification code')).toBeTruthy();
  });

  test('it says backup codes work here too', async () => {
    // The only place this is said. Someone whose phone is lost is looking at this screen, and if it
    // only asks for "the code from your authenticator app" they have no reason to think the backup
    // codes they saved are accepted in the same box.
    const { user } = mount();
    await reachCodeStep(user);
    expect(screen.getByText(/backup codes instead/i)).toBeTruthy();
  });

  test('★ Back returns to the form and clears the typed password', async () => {
    // Not tidiness: backing out means starting the login over, and leaving the password populated
    // would leave a live credential sitting in a form on an unattended screen.
    const { user } = mount();
    await reachCodeStep(user);
    await user.click(screen.getByRole('button', { name: 'Back' }));

    const pw = await screen.findByLabelText('Password');
    expect(pw.value).toBe('');
    expect(screen.getByLabelText('Username').value, 'the username is kept — it is not a secret').toBe('nacho');
    expect(screen.queryByLabelText('Verification code')).toBeNull();
  });
});
