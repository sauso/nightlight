// api.js and a TV (#1237 phase 2; planning/tv-pairing-design.md §8): a 403 is not a sign-out, and a 401 on a TV goes to the pairing screen.
// Its own file because it re-imports api.js fresh for every test (vi.resetModules), which would hand the lazy pages in
// tvSession.test.jsx a second copy of the auth context.
// REAL: api.js against a stubbed fetch. NOT TESTED: the server's answers.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

afterEach(() => {
  vi.restoreAllMocks();
  window.location.hash = '';
});

describe('api.js: a 403 is not a sign-out, a 401 on a TV goes to the pairing screen', () => {
  let apiFresh;
  let tvMode;
  let tokens;
  function stubFetch(status, body) {
    globalThis.fetch = vi.fn(async () => ({ ok: status < 300, status, text: async () => JSON.stringify(body) }));
  }
  beforeEach(async () => {
    vi.resetModules();
    window.location.hash = '#/tv';
    apiFresh = await import('../../src/lib/api.js');
    tvMode = await import('../../src/lib/tvMode.js');
    tokens = apiFresh;
    tokens.setToken('tv-token');
  });

  test('★ 403 TV_SESSION_RESTRICTED keeps the token, does not move the page and tells nobody they were signed out', async () => {
    stubFetch(403, { error: 'This TV sign-in can only show the live cameras.', code: 'TV_SESSION_RESTRICTED' });
    const heard = vi.fn();
    apiFresh.onUnauthorized(heard);
    await expect(apiFresh.api.get('/children')).rejects.toMatchObject({ status: 403, data: { code: 'TV_SESSION_RESTRICTED' } });
    expect(tokens.getToken()).toBe('tv-token');
    expect(window.location.hash).toBe('#/tv');
    expect(heard).not.toHaveBeenCalled();
  });

  test('★ a 401 on a TV goes to /tv/pair', async () => {
    tvMode.markTvMode();
    stubFetch(401, { error: 'Unauthorized' });
    await expect(apiFresh.api.get('/cameras')).rejects.toMatchObject({ status: 401 });
    expect(window.location.hash).toBe('#/tv/pair');
    expect(tokens.getToken()).toBeNull();
  });

  test('★ a 401 on a phone or a browser still goes to /login', async () => {
    stubFetch(401, { error: 'Unauthorized' });
    await expect(apiFresh.api.get('/cameras')).rejects.toMatchObject({ status: 401 });
    expect(window.location.hash).toBe('#/login');
  });
});

