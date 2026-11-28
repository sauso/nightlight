// The page that approves a TV (src/pages/PairTv.jsx, route /pair), #1237 phase 2. Design: planning/tv-pairing-design.md §2, §3 row 1, §9.
//
// REAL: the page and the router, as an admin AND a caregiver (any signed-in user may approve: design §12.1). STUBBED: api.post.
// NOT TESTED: a phone scanning the real QR; the server's own answers (backend tests cover them).
import { describe, test, expect, vi, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { Routes, Route } from 'react-router-dom';
import { renderAs, forEachRole, ADMIN, CAREGIVER } from './helpers/render.jsx';
import PairTv, { displayCode, requestedAgo } from '../src/pages/PairTv.jsx';
import { api } from '../src/lib/api.js';

const httpError = (status, data) => Object.assign(new Error(data?.error || `Request failed (${status})`), { status, data });
const naive = (ms) => new Date(Date.now() - ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, '');

let posts;
function mockApi({ pending = { label: 'Living room', device: 'Chrome on Android', created_at: naive(3 * 60000) }, approve = {}, deny = {} } = {}) {
  posts = [];
  vi.spyOn(api, 'post').mockImplementation(async (path, body) => {
    posts.push([path, body]);
    const answer = { '/auth/device/pending': pending, '/auth/device/approve': approve, '/auth/device/deny': deny }[path] ?? {};
    if (answer instanceof Error) throw answer;
    return Object.keys(answer).length || path.endsWith('pending') ? answer : { ok: true };
  });
}

const mount = (user, route = '/pair') => renderAs(user, (
  <Routes>
    <Route path="/pair" element={<PairTv />} />
    <Route path="/tv" element={<div data-testid="tv-screen" />} />
    <Route path="*" element={<div />} />
  </Routes>
), { route });

afterEach(() => vi.restoreAllMocks());

async function typeCode(view, text) {
  await view.user.type(await screen.findByLabelText('Code on the TV'), text);
  await view.user.click(screen.getByRole('button', { name: 'Continue' }));
}

describe('the code box', () => {
  test('★ never pre-fills the code from the address (query or path), as admin and caregiver', async () => {
    mockApi();
    await forEachRole(async (_name, who) => {
      const view = mount(who, '/pair?code=BCDF-GHJK&user_code=BCDFGHJK');
      const box = await screen.findByLabelText('Code on the TV');
      expect(box.value).toBe('');
      expect(document.body.textContent).not.toContain('BCDF-GHJK');
      view.unmount();
    });
    // and nothing was asked of the server without a typed code
    expect(posts).toEqual([]);
  });

  // The code is NEVER taken from the address, whatever the parameter is called and wherever it sits (design §3 row 1b): the TV's QR
  // carries none, so anything there came from somebody else. The names are the ones a "helpful" pre-fill would most likely read
  // (code review of PR #1243). A router location carries both the query string and a hash fragment, so both are tried, and each
  // is also written to the real window address in case the page reads that instead.
  test.each(['c', 'code', 'user_code'])('★ ignores a code given as ?%s= or #%s= (and in a query inside the hash)', async (name) => {
    mockApi();
    const routes = [
      `/pair?${name}=BCDFGHJK`,
      `/pair#${name}=BCDFGHJK`,
      `/pair#/?${name}=BCDFGHJK`,
      `/pair?${name}=BCDFGHJK&${name}=bcdf-ghjk#${name}=BCDFGHJK`,
    ];
    for (const route of routes) {
      window.history.replaceState(null, '', `/?${name}=BCDFGHJK#${name}=BCDFGHJK`);
      const view = mount(CAREGIVER, route);
      const box = await screen.findByLabelText('Code on the TV');
      expect(box.value, route).toBe('');
      expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
      expect(document.body.textContent).not.toContain('BCDFGHJK');
      view.unmount();
    }
    window.history.replaceState(null, '', '/');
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
    mockApi({ pending: { label: '\u202eLiving\u0007 <b>room</b>\u2066', device: 'Mac\u200f OS\u0000', created_at: naive(0) } });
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

describe('who sees what', () => {
  test('★ signed out: instructions and NO sign-in form', async () => {
    mockApi();
    mount(null);
    expect(await screen.findByText('Open Nightlight at your usual address, sign in, then go to Settings, Connect a TV.')).toBeTruthy();
    expect(document.querySelector('input')).toBeNull();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
    expect(screen.queryByLabelText('Code on the TV')).toBeNull();
    expect(posts).toEqual([]);
  });

  test('★ a TV session is sent to its own screen and nothing is asked', async () => {
    mockApi();
    mount({ ...CAREGIVER, kind: 'tv' });
    expect(await screen.findByTestId('tv-screen')).toBeTruthy();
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
