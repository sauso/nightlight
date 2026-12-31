// #1282: the two TV screens and the phone approval page read whole phrases from the real language provider.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { Routes, Route } from 'react-router-dom';
import { renderAs, ADMIN } from './helpers/render.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { ENGLISH } from '../src/lib/i18n.js';
import { MARKED, markedWordsFor, unmarked, unmarkedAttributes } from './helpers/i18nWalk.jsx';
import { api } from '../src/lib/api.js';
import { resetTvModeForTests } from '../src/lib/tvMode.js';
import TvMonitor, { tvStatus } from '../src/pages/TvMonitor.jsx';
import TvPair from '../src/pages/TvPair.jsx';
import PairTv from '../src/pages/PairTv.jsx';

vi.mock('../src/components/WhepPlayer.jsx', () => ({ default: () => null }));
vi.mock('../src/components/HlsPlayer.jsx', () => ({ default: () => null }));

const M = MARKED;
const AREAS = /^(tvMonitor|tvPair|pairTv)\./;
const words = markedWordsFor(/^(tvMonitor|tvPair|pairTv|backLink)\./);
const registry = [
  { code: 'en', name: 'English', status: 'complete', dir: 'ltr', pdf: true, maintainer: 'project' },
  { code: 'fr', name: 'French', status: 'partial', dir: 'ltr', pdf: true, maintainer: 'test' },
];
const storage = { getItem: () => null, setItem() {}, removeItem() {} };
const files = { '../locales/fr.json': async () => ({ default: words }) };
const wrap = (ui, source = files) => <I18nProvider registry={registry} files={source} browser={['fr']} storage={storage}>{ui}</I18nProvider>;
const open = (ui, user = ADMIN, opts = {}, source = files) => renderAs(user ? { ...user, language: 'fr' } : null, wrap(ui, source), { settings: { language: 'fr' }, ...opts });
const fill = (key, params = {}) => M + ENGLISH[key].replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? ''));
const ready = (value) => waitFor(() => expect(document.body.textContent).toContain(value));
const clean = (root, data = [], splitSentences = []) => {
  expect([...unmarked(root, data, { splitSentences }), ...unmarkedAttributes(root, data)]).toEqual([]);
  expect(root.textContent).not.toMatch(/\{[A-Za-z]+\}/);
};
const gate = () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  return { release, source: { '../locales/fr.json': async () => { await pending; return { default: words }; } } };
};

const seen = new Set();
const squash = (value) => String(value).replace(/\s+/g, ' ').trim();
let observer;
function record() {
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) if (node.textContent.trim()) seen.add(squash(node.textContent));
  for (const el of document.body.querySelectorAll('*')) {
    if (el.textContent.length < 4000) seen.add(squash(el.textContent));
    for (const name of ['aria-label', 'title', 'placeholder', 'alt']) if (el.hasAttribute(name)) seen.add(squash(el.getAttribute(name)));
  }
}
beforeEach(() => { observer = new MutationObserver(record); observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true }); });
afterEach(() => { record(); observer.disconnect(); resetTvModeForTests(); vi.restoreAllMocks(); vi.useRealTimers(); });

test('monitor loading, failure, empty, stale and every tile state use the word file', async () => {
  const camera = { id: 'one', name: 'Camera A', mediamtx_path: 'a', statusLevel: 'live' };
  const view = open(<TvMonitor />, ADMIN, { camerasLoaded: false });
  await ready(fill('tvMonitor.loading'));
  clean(document.querySelector('.tv-screen'));
  view.rerenderWith({ camerasLoaded: false, error: 'server refusal' });
  await ready(fill('tvMonitor.loadFailed'));
  expect(screen.getByRole('alert').textContent).toBe(`${fill('tvMonitor.loadFailed')} server refusal ${fill('tvMonitor.checkConnection')}`);
  clean(document.querySelector('.tv-screen'), ['server refusal']);
  view.rerenderWith({ camerasLoaded: true, error: '', cameras: [] });
  await ready(fill('tvMonitor.noCameras'));
  clean(document.querySelector('.tv-screen'));
  view.rerenderWith({ cameras: [camera] });
  await ready(fill('tvMonitor.listenAll'));
  expect(screen.getByRole('button', { name: `Camera A, ${fill('tvMonitor.live')}` })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: fill('tvMonitor.listenAll') }));
  expect(screen.getByText(fill('tvMonitor.listening'))).toBeInTheDocument();
  expect(screen.getByRole('button', { name: fill('tvMonitor.muteAll') })).toBeInTheDocument();
  view.rerenderWith({ cameras: [{ ...camera, statusLevel: 'offline' }] });
  await ready(fill('tvMonitor.offline'));
  view.rerenderWith({ cameras: [{ ...camera, statusLevel: 'connecting' }] });
  await ready(fill('tvMonitor.reconnecting'));
  view.rerenderWith({ cameras: [{ ...camera, statusUnknown: true }] });
  await ready(fill('tvMonitor.statusUnknown'));
  view.rerenderWith({ error: 'server refusal' });
  await ready(fill('tvMonitor.refreshFailed'));
  clean(document.querySelector('.tv-screen'), ['Camera A', 'server refusal', `Camera A, ${fill('tvMonitor.statusUnknown')}`]);
  fireEvent.click(document.querySelector('.tv-hint'));
  expect(screen.queryByText(fill('tvMonitor.hintSound'))).not.toBeInTheDocument();
  expect(tvStatus({ statusLevel: 'live' }, (key) => fill(key)).word).toBe(fill('tvMonitor.live'));
});

test('TV pairing code, QR, busy and unreachable states use the word file', async () => {
  let start;
  vi.spyOn(api, 'post').mockImplementation((path) => path.endsWith('/start') ? new Promise((resolve) => { start = resolve; }) : Promise.resolve({ status: 'pending' }));
  const view = open(<TvPair />, null);
  await ready(fill('tvPair.gettingCode'));
  clean(document.querySelector('.tv-pair'), ['---- ----']);
  await act(async () => { start({ device_code: 'opaque', user_code: 'BCDF-GHJK', expires_in: 600, interval: 30 }); });
  await ready(fill('tvPair.waiting'));
  // The countdown ticks on a real timer: a slow machine may already read 9:59, so accept the first second too.
  expect(screen.getByText((text) => text === fill('tvPair.expiresIn', { time: '10:00' }) || text === fill('tvPair.expiresIn', { time: '9:59' }))).toBeInTheDocument();
  expect(screen.getByRole('img', { name: fill('tvPair.scanQr') })).toBeInTheDocument();
  clean(document.querySelector('.tv-pair'), ['BCDF-GHJK', 'B C D F   G H J K', '---- ----', 'Nightlight']);
  fireEvent.click(screen.getByRole('button', { name: fill('tvPair.usePassword') }));
  await ready(fill('tvPair.passwordLead'));
  clean(document.querySelector('.tv-pair'));
  fireEvent.click(screen.getByRole('button', { name: fill('tvPair.backToCode') }));
  view.unmount();

  vi.mocked(api.post).mockRejectedValue(Object.assign(new Error('busy'), { status: 429 }));
  open(<TvPair />, null);
  await ready(fill('tvPair.busy'));
  clean(document.querySelector('.tv-pair'), ['---- ----']);
});

test('TV password form, verification step and button states use the word file', async () => {
  vi.spyOn(api, 'post').mockImplementation((path) => {
    if (path.endsWith('/start')) return Promise.reject(new Error('offline'));
    if (path === '/auth/login') return Promise.resolve({ mfaRequired: true, mfaToken: 'opaque' });
    return Promise.resolve({ status: 'pending' });
  });
  open(<TvPair />, null);
  await ready(fill('tvPair.unreachable'));
  fireEvent.click(screen.getByRole('button', { name: fill('tvPair.usePassword') }));
  await ready(fill('tvPair.passwordLead'));
  fireEvent.change(screen.getByLabelText(fill('tvPair.username')), { target: { value: 'person' } });
  fireEvent.change(screen.getByLabelText(fill('tvPair.password')), { target: { value: 'password' } });
  fireEvent.click(screen.getByRole('button', { name: fill('tvPair.signIn') }));
  await ready(fill('tvPair.mfaLead'));
  clean(document.querySelector('.tv-pair'));
  expect(screen.getByRole('button', { name: fill('tvPair.verify') })).toBeInTheDocument();
  // The busy label: exact accessible name, so a typed "Checking…" (which equals the phone page's English) cannot pass.
  let finish;
  vi.mocked(api.post).mockImplementation((path) => path === '/auth/login/mfa' ? new Promise((resolve) => { finish = resolve; }) : Promise.resolve({ status: 'pending' }));
  fireEvent.change(screen.getByLabelText(fill('tvPair.verificationCode')), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: fill('tvPair.verify') }));
  await waitFor(() => expect(screen.getByRole('button', { name: fill('tvPair.checking') })).toBeDisabled());
  clean(document.querySelector('.tv-pair'), ['123456']);
  await act(async () => { finish({}); });
});

test('phone approval enter, review, refusal, approval and server text use the word file', async () => {
  const pending = { label: 'TV', device: 'Device', created_at: 'invalid' };
  vi.spyOn(api, 'post').mockImplementation((path) => path.endsWith('/pending') ? Promise.resolve(pending) : Promise.resolve({}));
  const view = open(<Routes><Route path="/pair" element={<PairTv />} /></Routes>, ADMIN, { route: '/pair' });
  await ready(fill('pairTv.instructions'));
  clean(document.querySelector('.app-main'), ['BCDF-GHJK']);
  fireEvent.change(screen.getByLabelText(fill('pairTv.codeLabel')), { target: { value: 'BCDF-GHJK' } });
  fireEvent.click(screen.getByRole('button', { name: fill('pairTv.continue') }));
  await ready(fill('pairTv.reviewTitle'));
  const warning = fill('pairTv.approveWarning', { code: 'BCDF-GHJK' });
  expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === warning)).toBeInTheDocument();
  clean(document.querySelector('.app-main'), ['“TV”', 'Device', 'BCDF-GHJK'], [warning]);
  fireEvent.click(screen.getByRole('button', { name: fill('pairTv.deny') }));
  await ready(fill('pairTv.refused'));
  clean(document.querySelector('.app-main'));
  fireEvent.click(screen.getByRole('button', { name: fill('pairTv.enterAnother') }));
  fireEvent.change(screen.getByLabelText(fill('pairTv.codeLabel')), { target: { value: 'BCDF-GHJK' } });
  fireEvent.click(screen.getByRole('button', { name: fill('pairTv.continue') }));
  await ready(fill('pairTv.reviewTitle'));
  fireEvent.click(screen.getByRole('button', { name: fill('pairTv.approve') }));
  await ready(fill('pairTv.done'));
  clean(document.querySelector('.app-main'));
  view.unmount();

  vi.mocked(api.post).mockRejectedValue(Object.assign(new Error('not found'), { status: 404 }));
  open(<Routes><Route path="/pair" element={<PairTv />} /></Routes>, ADMIN, { route: '/pair' });
  await ready(fill('pairTv.instructions'));
  fireEvent.change(screen.getByLabelText(fill('pairTv.codeLabel')), { target: { value: 'BCDF-GHJK' } });
  fireEvent.click(screen.getByRole('button', { name: fill('pairTv.continue') }));
  await ready(fill('pairTv.notWaiting'));
  clean(document.querySelector('.app-main'), ['BCDF-GHJK']);
});

test('answering a code that stopped waiting or that the server refuses shows the right words', async () => {
  const pending = { label: 'TV', device: 'Device', created_at: 'invalid' };
  const review = async (answerError) => {
    vi.spyOn(api, 'post').mockImplementation((path) => path.endsWith('/pending') ? Promise.resolve(pending) : Promise.reject(answerError));
    const view = open(<Routes><Route path="/pair" element={<PairTv />} /></Routes>, ADMIN, { route: '/pair' });
    await ready(fill('pairTv.instructions'));
    fireEvent.change(screen.getByLabelText(fill('pairTv.codeLabel')), { target: { value: 'BCDF-GHJK' } });
    fireEvent.click(screen.getByRole('button', { name: fill('pairTv.continue') }));
    await ready(fill('pairTv.reviewTitle'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: fill('pairTv.approve') })); });
    return view;
  };
  // 404 on Approve: the TV was answered elsewhere or expired. Exact text, so a typed English sentence cannot pass.
  const gone = await review(Object.assign(new Error('gone'), { status: 404 }));
  await waitFor(() => expect(screen.getByText(fill('pairTv.notWaiting'))).toBeInTheDocument());
  clean(document.querySelector('.app-main'), ['BCDF-GHJK']);
  gone.unmount();
  vi.restoreAllMocks();
  // Any other failure: the server's own words, as received (phase 4 gives errors codes).
  const refused = await review(new Error('server refusal'));
  await waitFor(() => expect(screen.getByText('server refusal')).toBeInTheDocument());
  expect(screen.queryByText(fill('pairTv.notWaiting'))).toBeNull();
  refused.unmount();
});

test('a phone-side limit notice set before the language arrives translates later', async () => {
  const delayed = gate();
  vi.spyOn(api, 'post').mockImplementation((path) => path.endsWith('/pending')
    ? Promise.resolve({ label: '', device: '', created_at: 'invalid' })
    : Promise.reject(Object.assign(new Error('limit'), { status: 409, data: { error: 'tv_limit' } })));
  open(<Routes><Route path="/pair" element={<PairTv />} /></Routes>, ADMIN, { route: '/pair' }, delayed.source);
  fireEvent.change(screen.getByLabelText('Code on the TV'), { target: { value: 'BCDF-GHJK' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByText('A TV wants to sign in');
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await screen.findByText(ENGLISH['pairTv.tvLimit']);
  await act(async () => { delayed.release(); });
  await ready(fill('pairTv.tvLimit'));
  expect(screen.getByText(fill('pairTv.unnamedTv'))).toBeInTheDocument();
});

test('a link warning appears only on a linked review and is translated', async () => {
  vi.spyOn(api, 'post').mockResolvedValue({ label: 'TV', device: 'Device', created_at: 'invalid' });
  open(<Routes><Route path="/pair" element={<PairTv />} /></Routes>, ADMIN, { route: '/pair?code=BCDF-GHJK' });
  await ready(fill('pairTv.fromLink'));
  expect(screen.getByTestId('pair-from-link').textContent).toBe(fill('pairTv.fromLink'));
});

test('a linked lookup shows its translated waiting line before the server answers', async () => {
  vi.spyOn(api, 'post').mockImplementation(() => new Promise(() => {}));
  open(<Routes><Route path="/pair" element={<PairTv />} /></Routes>, ADMIN, { route: '/pair?code=BCDF-GHJK' });
  await ready(fill('pairTv.lookingUp'));
  clean(document.querySelector('.app-main'));
});

test('the TV refusal notice uses the word file after a denied poll', async () => {
  vi.useFakeTimers();
  const delayed = gate();
  vi.spyOn(api, 'post').mockImplementation((path) => path.endsWith('/start')
    ? Promise.resolve({ device_code: 'opaque', user_code: 'BCDF-GHJK', expires_in: 600, interval: 1 })
    : Promise.resolve({ status: 'denied' }));
  open(<TvPair />, null, {}, delayed.source);
  await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
  expect(screen.getByText(ENGLISH['tvPair.denied'])).toBeInTheDocument();
  await act(async () => { delayed.release(); });
  expect(screen.getByText(fill('tvPair.denied'))).toBeInTheDocument();
  clean(document.querySelector('.tv-pair'), ['BCDF-GHJK', 'B C D F   G H J K', '---- ----', 'Nightlight']);
});

test('★ the request age on the review card is a marked phrase: "just now", and a counted one (phase 3b)', async () => {
  const sql = (ms) => new Date(Date.now() - ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, '');
  for (const [ms, expected] of [[5e3, M + 'requested just now'], [60e3, M + 'requested 1 minute ago'], [3 * 60e3, M + 'requested 3 minutes ago']]) {
    const pending = { label: 'TV', device: 'Device', created_at: sql(ms) };
    vi.spyOn(api, 'post').mockImplementation((path) => path.endsWith('/pending') ? Promise.resolve(pending) : Promise.resolve({}));
    const view = open(<Routes><Route path="/pair" element={<PairTv />} /></Routes>, ADMIN, { route: '/pair' });
    await ready(fill('pairTv.instructions'));
    fireEvent.change(screen.getByLabelText(fill('pairTv.codeLabel')), { target: { value: 'BCDF-GHJK' } });
    fireEvent.click(screen.getByRole('button', { name: fill('pairTv.continue') }));
    await ready(fill('pairTv.reviewTitle'));
    const lines = [...document.querySelectorAll('.camera-tile__sub')].map((el) => el.textContent);
    expect(lines).toContain(expected);
    view.unmount();
    vi.restoreAllMocks();
  }
});

test('every TV phrase is reached as a whole marked phrase', () => {
  const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = (phrase) => new RegExp(`^${escape(M)}${phrase.startsWith('{') ? '[^§]{1,40}?' : ''}${phrase.replace(/^\{[A-Za-z]+\}/, '').split(/\{[A-Za-z]+\}/).map(escape).join('[\\s\\S]*?')}$`, 'u');
  const missing = [];
  for (const [key, value] of Object.entries(ENGLISH)) {
    if (!AREAS.test(key)) continue;
    // A counted phrase is an object of forms (English: one, other); every form must be reached by some scenario above.
    const forms = typeof value === 'string' ? [value] : Object.values(value);
    if (!forms.every((form) => [...seen].some((line) => pattern(squash(form)).test(line)))) missing.push(key);
  }
  expect(missing).toEqual([]);
});
