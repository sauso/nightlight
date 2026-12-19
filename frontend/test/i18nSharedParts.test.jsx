// #1282: shared chrome and About use the real provider with a marked second language.
// Exact assertions pin words beside markup, where the text-node walker alone cannot see a typed tail.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderAs, ADMIN } from './helpers/render.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { ENGLISH } from '../src/lib/i18n.js';
import { MARKED, markedWordsFor, unmarked, unmarkedAttributes } from './helpers/i18nWalk.jsx';
import { api, setToken } from '../src/lib/api.js';
import { setupApi } from '../src/lib/setupApi.js';
import * as nativeBridge from '../src/lib/nativeBridge.js';
import { resetDemoStatusForTests } from '../src/lib/demoStatus.js';
import Modal from '../src/components/Modal.jsx';
import LoadFailed from '../src/components/LoadFailed.jsx';
import BackLink from '../src/components/BackLink.jsx';
import UnsavedNotice from '../src/components/UnsavedNotice.jsx';
import NotFound from '../src/pages/NotFound.jsx';
import ErrorBoundary from '../src/components/ErrorBoundary.jsx';
import MediaPlayerModal from '../src/components/MediaPlayerModal.jsx';
import WakeClipPlayerModal from '../src/components/WakeClipPlayerModal.jsx';
import ImagePreviewModal from '../src/components/ImagePreviewModal.jsx';
import { ProtectButton, ProtectionNote } from '../src/components/ClipProtection.jsx';
import RemoveCameraDialog from '../src/components/RemoveCameraDialog.jsx';
import ServerCard from '../src/components/ServerCard.jsx';
import About from '../src/pages/About.jsx';
import DemoBanner from '../src/components/DemoBanner.jsx';
import ServerSwitchPrompt from '../src/components/ServerSwitchPrompt.jsx';
import { lazyPage } from '../src/lib/lazyPage.jsx';
import { SetupGate } from '../src/App.jsx';

const M = MARKED;
const words = markedWordsFor(/^(about|backLink|demoBanner|errorBoundary|lazyPage|loadFailed|mediaPlayer|modal|notFound|protection|removeCamera|serverCard|serverSwitch|unsaved|wakeClip|setupGate|nav|settings\.)/);
const registry = [
  { code: 'en', name: 'English', status: 'complete', dir: 'ltr', pdf: true, maintainer: 'project' },
  { code: 'fr', name: 'Français', status: 'partial', dir: 'ltr', pdf: true, maintainer: 'test' },
];
const storage = { getItem: () => null, setItem() {}, removeItem() {} };
const files = { '../locales/fr.json': async () => ({ default: words }) };
const wrap = (ui, source = files) => <I18nProvider registry={registry} files={source} browser={['en']} storage={storage}>{ui}</I18nProvider>;
const open = (ui, opts = {}, source = files) => renderAs({ ...ADMIN, language: 'fr' }, wrap(ui, source), { settings: { language: 'fr' }, ...opts });
const ready = (text) => waitFor(() => expect(document.body.textContent).toContain(text));
const clean = (root, data = [], splitSentences = []) => {
  expect([...unmarked(root, ['✕', ...data], { splitSentences }), ...unmarkedAttributes(root, data)]).toEqual([]);
  expect(root.textContent).not.toMatch(/\{[A-Za-z]+\}/);
};
const fill = (key, params = {}) => {
  const entry = ENGLISH[key];
  const phrase = typeof entry === 'string' ? entry : entry[params.count === 1 ? 'one' : 'other'];
  return M + phrase.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? ''));
};
const gate = () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  return { release, source: { '../locales/fr.json': async () => { await pending; return { default: words }; } } };
};

const AREAS = /^(about|backLink|demoBanner|errorBoundary|lazyPage|loadFailed|mediaPlayer|modal|notFound|protection|removeCamera|serverCard|serverSwitch|unsaved|wakeClip|setupGate)\./;
const squash = (value) => String(value).replace(/\s+/g, ' ').trim();
const seen = new Set();
let observer;
function record() {
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) if (node.textContent.trim()) seen.add(squash(node.textContent));
  for (const el of document.body.querySelectorAll('*')) {
    if (el.textContent.length < 4000) seen.add(squash(el.textContent));
    for (const name of ['aria-label', 'title', 'placeholder', 'alt']) if (el.hasAttribute(name)) seen.add(squash(el.getAttribute(name)));
  }
}
beforeEach(() => {
  observer = new MutationObserver(record);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
});
afterEach(() => {
  record();
  observer.disconnect();
  const prompt = nativeBridge.getServerSwitchPrompt();
  if (prompt) act(() => nativeBridge.dismissServerSwitchPrompt(prompt.id));
  delete window.Capacitor;
  setToken(null);
  resetDemoStatusForTests();
  vi.restoreAllMocks();
});

test('modal close, back label, unsaved states and not-found text are translated', async () => {
  const { rerenderWith } = open(<><BackLink fallback={{ to: '/', label: M + 'Live' }} /><UnsavedNotice onDiscard={() => {}} />
    <Modal title={M + 'Dialog'} onClose={() => {}}>body</Modal></>);
  await ready(fill('unsaved.changes'));
  expect(screen.getByRole('button', { name: fill('modal.close') })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: fill('backLink.backTo', { label: M + 'Live' }) })).toBeInTheDocument();
  clean(screen.getByRole('status'), ['●']);
  rerenderWith({ ui: wrap(<UnsavedNotice restored note={M + 'Extra note'} onDiscard={() => {}} />) });
  await ready(fill('unsaved.restored'));
  clean(screen.getByRole('status'), ['●']);
  rerenderWith({ ui: wrap(<NotFound />) });
  await ready(fill('notFound.title'));
  expect(screen.getByRole('heading', { name: fill('notFound.title') })).toBeInTheDocument();
  expect(within(document.querySelector('.app-main')).getByRole('button', { name: fill('notFound.goLive') })).toBeInTheDocument();
  clean(document.querySelector('.app-main'));
});

test('LoadFailed keeps caller nouns, translates keyed nouns, and renders an Error object safely', async () => {
  const { rerenderWith } = open(<LoadFailed what="clips" error={new Error('server refusal')} onRetry={() => {}} />);
  await ready(fill('loadFailed.load', { what: 'clips' }));
  expect(screen.getByText('server refusal')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: fill('loadFailed.retry') })).toBeInTheDocument();
  clean(screen.getByRole('alert'), ['server refusal', 'clips']);
  rerenderWith({ ui: wrap(<LoadFailed whatKey="about.links" stale onRetry={() => {}} />) });
  await ready(fill('loadFailed.refresh', { what: fill('about.links') }));
  clean(screen.getByRole('alert'));
  rerenderWith({ ui: wrap(<LoadFailed />) });
  await ready(fill('loadFailed.load', { what: '' }));
  clean(screen.getByRole('alert'));
});

test('a late language reaches a message kept after a failed clip action', async () => {
  const delayed = gate();
  const clip = { id: 1, child_name: 'a child', duration_s: 4, protected: false };
  vi.spyOn(api, 'put').mockRejectedValue(new Error(''));
  open(<WakeClipPlayerModal clip={clip} onClose={() => {}} />, {}, delayed.source);
  fireEvent.click(screen.getByRole('button', { name: 'Protect this clip' }));
  await screen.findByText('Couldn’t change protection. Try again.');
  await act(async () => { delayed.release(); });
  await ready(fill('wakeClip.protectionFailed'));
  expect(screen.getByText(fill('wakeClip.recordedDuration', { duration: '4s' }))).toBeInTheDocument();
});

test('media, picture and protection controls use words while source errors remain intact', async () => {
  vi.spyOn(api, 'url').mockImplementation((path) => path);
  const { rerenderWith } = open(<MediaPlayerModal title={M + 'Clip'} videoPath="/clip" onClose={() => {}} />);
  await ready(fill('mediaPlayer.download'));
  expect(screen.getByRole('button', { name: fill('mediaPlayer.download') })).toBeInTheDocument();
  rerenderWith({ ui: wrap(<><ImagePreviewModal title={M + 'Picture'} imagePath="/picture" onClose={() => {}} />
    <ProtectButton protected busy={false} onClick={() => {}} /><ProtectionNote protected error="server refusal" /></>) });
  await ready(fill('protection.note'));
  expect(screen.getByRole('button', { name: fill('protection.unprotect') })).toHaveAttribute('title', fill('protection.unprotect'));
  expect(screen.getByText('server refusal')).toBeInTheDocument();
  expect(document.querySelector('.image-preview')).toHaveAttribute('alt', '');
});

test('native media download reaches saving, saved and failed words', async () => {
  window.Capacitor = { isNativePlatform: () => true, Plugins: {} };
  vi.spyOn(api, 'url').mockImplementation((path) => path);
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, blob: async () => new Blob(['video']) });
  vi.spyOn(nativeBridge, 'saveBlobToDownloads').mockResolvedValue(true);
  const { rerenderWith } = open(<MediaPlayerModal title={M + 'Clip'} videoPath="/clip" onClose={() => {}} />);
  await ready(fill('mediaPlayer.download'));
  fireEvent.click(screen.getByRole('button', { name: fill('mediaPlayer.download') }));
  await ready(fill('mediaPlayer.saved'));
  rerenderWith({ ui: wrap(<MediaPlayerModal key="again" title={M + 'Clip'} videoPath="/clip" onClose={() => {}} />) });
  vi.mocked(globalThis.fetch).mockRejectedValue(new Error('network'));
  fireEvent.click(screen.getByRole('button', { name: fill('mediaPlayer.download') }));
  await ready(fill('mediaPlayer.saveFailed'));
});

test('remove-camera dialog keeps the warning whole around its bold parts', async () => {
  const { rerenderWith } = open(<RemoveCameraDialog camera={{ name: 'Camera A' }} onClose={() => {}} onConfirm={() => {}} />);
  await ready(fill('removeCamera.title'));
  const intro = fill('removeCamera.intro', { name: 'Camera A' });
  const warning = fill('removeCamera.warning', { question: fill('removeCamera.areYouSure') });
  expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === intro)).toBeInTheDocument();
  expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === warning)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: fill('removeCamera.remove') })).toBeInTheDocument();
  rerenderWith({ ui: wrap(<RemoveCameraDialog camera={{ name: 'Camera A' }} busy onClose={() => {}} onConfirm={() => {}} />) });
  expect(screen.getByRole('button', { name: fill('removeCamera.removing') })).toBeDisabled();
});

test('ServerCard reads the words after its request; absent state stays absent', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ mediaIsolation: 'off' });
  open(<ServerCard />);
  await ready(fill('serverCard.server'));
  expect(screen.getByText(fill('serverCard.off'))).toBeInTheDocument();
  expect(screen.getByRole('link', { name: fill('serverCard.whatThisMeans') })).toBeInTheDocument();
});

test('ServerCard also translates the on state', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ mediaIsolation: 'on' });
  open(<ServerCard />);
  await ready(fill('serverCard.on'));
});

test('DemoBanner covers active, singular countdown, ended and restart states', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ demo: { endsAt: new Date(Date.now() + 60000).toISOString(), lobbyUrl: 'https://example.test/start' } });
  const { unmount } = open(<DemoBanner />);
  await ready(fill('demoBanner.readOnly'));
  expect(screen.getByRole('complementary', { name: fill('demoBanner.status') })).toHaveTextContent(fill('demoBanner.endsIn', { count: 1 }));
  unmount();
  resetDemoStatusForTests();
  vi.spyOn(api, 'get').mockResolvedValue({ demo: { endsAt: new Date(Date.now() - 1000).toISOString(), lobbyUrl: 'https://example.test/start' } });
  open(<DemoBanner />);
  await ready(fill('demoBanner.endedWithRestart'));
  expect(screen.getByRole('link', { name: fill('demoBanner.startAgain') })).toHaveAttribute('href', 'https://example.test/start');
  expect(screen.getByRole('link', { name: fill('demoBanner.getNightlight') })).toBeInTheDocument();
});

test('ServerSwitchPrompt translates the refusal and a late switch failure', async () => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
  const ServerConfig = { list: vi.fn().mockResolvedValue({ servers: [], active: window.location.origin }),
    save: vi.fn().mockRejectedValue(new Error('offline')), restart: vi.fn(), takePending: vi.fn().mockResolvedValue({ server: null }) };
  window.Capacitor = { isNativePlatform: () => true, Plugins: { ServerConfig, BackgroundAudio: { stop: vi.fn() } } };
  const delayed = gate();
  open(<ServerSwitchPrompt />, {}, delayed.source);
  await act(async () => { await nativeBridge.requestServerSwitch('https://other.example'); });
  expect(screen.getByRole('dialog', { name: 'Server not saved in this app' })).toBeInTheDocument();
  await act(async () => { delayed.release(); });
  await ready(fill('serverSwitch.refusedTitle'));
  expect(screen.getByRole('button', { name: fill('serverSwitch.ok') })).toBeInTheDocument();
  ServerConfig.list.mockResolvedValue({ servers: ['https://other.example'], active: window.location.origin });
  await act(async () => { await nativeBridge.requestServerSwitch('https://other.example'); });
  const dialog = await screen.findByRole('dialog', { name: fill('serverSwitch.confirmTitle') });
  fireEvent.click(within(dialog).getByRole('button', { name: fill('serverSwitch.switch') }));
  await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent(fill('serverSwitch.failed')));
});

test('a failed server switch set before the language arrives translates after the gate', async () => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
  const ServerConfig = { list: vi.fn().mockResolvedValue({ servers: ['https://other.example'], active: window.location.origin }),
    save: vi.fn().mockRejectedValue(new Error('offline')), restart: vi.fn(), takePending: vi.fn().mockResolvedValue({ server: null }) };
  window.Capacitor = { isNativePlatform: () => true, Plugins: { ServerConfig, BackgroundAudio: { stop: vi.fn() } } };
  const delayed = gate();
  open(<ServerSwitchPrompt />, {}, delayed.source);
  await act(async () => { await nativeBridge.requestServerSwitch('https://other.example'); });
  const dialog = await screen.findByRole('dialog', { name: 'Switch server?' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Switch' }));
  await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent(ENGLISH['serverSwitch.failed']));
  await act(async () => { delayed.release(); });
  await ready(fill('serverSwitch.failed'));
});

test('lazyPage translates loading and fetch-failure fallback', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  let release;
  const Page = lazyPage(() => new Promise((_, reject) => { release = reject; }));
  open(<Page />);
  await ready(fill('lazyPage.loading'));
  await act(async () => { release(new TypeError('Failed to fetch dynamically imported module: /page')); });
  await ready(fill('lazyPage.loadFailed'));
  expect(screen.getByRole('button', { name: fill('lazyPage.reload') })).toBeInTheDocument();
});

test('About titles, links, address reasons, warning and safety copy are translated', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ version: '1.0', buildTime: '2026-01-01T00:00:00Z', mediaIsolation: 'off', mediaIsolationReason: 'fallback' });
  vi.spyOn(setupApi, 'read').mockResolvedValue({ status: 'not_started' });
  vi.spyOn(nativeBridge, 'getConnectionRoute').mockResolvedValue({ via: 'tailscale', kind: 'custom', tailscaleSaved: false, why: 'unreachable' });
  open(<About />);
  await ready(fill('about.title'));
  await ready(fill('about.tailscale.unreachableCustom'));
  expect(screen.getByRole('heading', { name: fill('about.title') })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: fill('about.safetyTitle') })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: fill('about.website') })).toBeInTheDocument();
  expect(screen.getByText(fill('about.version', { version: '1.0' }))).toBeInTheDocument();
  expect(screen.getByText(fill('about.isolationExplanation'))).toBeInTheDocument();
  clean(document.querySelector('.app-main'), ['Nightlight', '1.0', '●']);
});

test.each([
  ['server-none', 'about.tailscale.serverNone', 'local', 'about.usingLocal'],
  ['unknown', 'about.tailscale.unknown', 'tailscale', 'about.usingTailscale'],
  ['unreachable', 'about.tailscale.unreachable', 'saved', null],
  ['different', 'about.tailscale.different', 'saved', null],
  ['refused', 'about.tailscale.refused', 'saved', null],
])('About translates address outcome %s', async (why, key, via, badgeKey) => {
  vi.spyOn(api, 'get').mockResolvedValue({ version: '1.0' });
  vi.spyOn(setupApi, 'read').mockResolvedValue({ status: 'completed' });
  vi.spyOn(nativeBridge, 'getConnectionRoute').mockResolvedValue({ via, tailscaleSaved: false, why });
  open(<About />);
  await ready(fill(key));
  if (badgeKey) expect(screen.getByText(fill(badgeKey))).toBeInTheDocument();
});

test('About shows the saved-address fallback word', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ version: '1.0' });
  vi.spyOn(setupApi, 'read').mockResolvedValue({ status: 'completed' });
  vi.spyOn(nativeBridge, 'getConnectionRoute').mockResolvedValue({ via: 'saved', tailscaleSaved: true, address: null });
  open(<About />);
  await ready(fill('about.saved'));
});

test('the Tailscale-added server notice reads the word files', async () => {
  setToken('test-token');
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({ status: 200, ok: true, text: async () => JSON.stringify({ url: 'https://n.example.ts.net' }) });
  const ServerConfig = { list: vi.fn().mockResolvedValue({ servers: [], active: window.location.origin }),
    takePending: vi.fn().mockResolvedValue({ server: null }), addEndpoint: vi.fn().mockResolvedValue({ added: true }), removeEndpoint: vi.fn() };
  window.Capacitor = { isNativePlatform: () => true, Plugins: { ServerConfig } };
  open(<ServerSwitchPrompt />);
  await act(async () => { await nativeBridge.syncTailscaleEndpoint(); });
  await ready(fill('serverSwitch.awayTitle'));
  expect(screen.getByText(fill('serverSwitch.awayExplanation'))).toBeInTheDocument();
  expect(screen.getByText(fill('serverSwitch.tailscaleNeeded'))).toBeInTheDocument();
});

test('ErrorBoundary reads words inside its class fallback, with and without a provider', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const Crash = () => { throw new Error('diagnostic'); };
  open(<ErrorBoundary><Crash /></ErrorBoundary>);
  await ready(fill('errorBoundary.title'));
  expect(document.querySelector('.crash-screen__details pre').textContent).toContain('diagnostic');
  expect(screen.getByRole('button', { name: fill('errorBoundary.reload') })).toBeInTheDocument();
});

test('shared components still show English when mounted without a provider', () => {
  renderAs(ADMIN, <Modal title="Dialog" onClose={() => {}}>body</Modal>);
  expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
});

// Round-1 review (agy): the test name above promised ErrorBoundary and lazyPage with no provider, and nothing mounted them.
// App.jsx keeps ErrorBoundary OUTSIDE the language provider on purpose, so in production its fallback is always this English one.
test('ErrorBoundary and lazyPage fallbacks draw their English words with no provider around them', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const Crash = () => { throw new Error('diagnostic'); };
  const { unmount } = renderAs(ADMIN, <ErrorBoundary><Crash /></ErrorBoundary>);
  expect(screen.getByRole('heading', { name: ENGLISH['errorBoundary.title'] })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: ENGLISH['errorBoundary.reload'] })).toBeInTheDocument();
  expect(document.body.textContent).not.toContain(M);
  unmount();
  let release;
  const Page = lazyPage(() => new Promise((_, reject) => { release = reject; }));
  renderAs(ADMIN, <Page />);
  expect(await screen.findByText(ENGLISH['lazyPage.loading'])).toBeInTheDocument();
  await act(async () => { release(new TypeError('Failed to fetch dynamically imported module: /page')); });
  expect(await screen.findByText(ENGLISH['lazyPage.loadFailed'])).toBeInTheDocument();
});

// Round-1 review (agy): two states the reach check passed for the wrong reason (another phrase starts with the same words).
test('the demo banner without a restart link and a wake clip without a length use their own phrases', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ demo: { endsAt: new Date(Date.now() - 1000).toISOString() } });
  const banner = open(<DemoBanner />);
  await ready(fill('demoBanner.ended'));
  expect(screen.getByRole('complementary', { name: fill('demoBanner.status') }).textContent).toBe(`${fill('demoBanner.ended')}·${fill('demoBanner.getNightlight')}`);
  banner.unmount();
  open(<WakeClipPlayerModal clip={{ id: 2, child_name: 'a child', protected: false }} onClose={() => {}} />);
  await ready(fill('wakeClip.recordedAutomatically'));
  expect(document.body.textContent).not.toContain(fill('wakeClip.recordedDuration', { duration: '' }));
});

// Round-1 review (agy): a failed About read used to store the English word "unknown" in state (a finished word kept, not a flag).
test('About with a failed read shows the translated "unknown" version word, also when the language arrives late', async () => {
  vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'));
  vi.spyOn(setupApi, 'read').mockResolvedValue({ status: 'completed' });
  const delayed = gate();
  open(<About />, {}, delayed.source);
  await screen.findByText('Version unknown');
  await act(async () => { delayed.release(); });
  await ready(`${M}Version ${M}unknown`);
  expect(screen.getByText(`${fill('about.version', { version: fill('about.versionUnknown') })}`)).toBeInTheDocument();
});

// Round-1 review (agy): the setup banner is shared by every signed-in screen and had no words in the file.
test('the "setup is still open" banner reads the word files', async () => {
  vi.spyOn(setupApi, 'read').mockResolvedValue({ status: 'in_progress', rowVersion: 1 });
  vi.spyOn(api, 'get').mockResolvedValue({ demo: false });
  open(<SetupGate user={{ id: 1, role: 'admin' }}><div>content</div></SetupGate>);
  await ready(fill('setupGate.open'));
  expect(screen.getByRole('button', { name: fill('setupGate.finish') })).toBeInTheDocument();
  expect(document.querySelector('.setup-banner').textContent).toBe(`${fill('setupGate.open')} ${fill('setupGate.finish')}`);
});

test('every shared phrase reached by these scenarios starts with the stub marker and a word boundary', () => {
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const EMBEDDED = new Set(['about.versionUnknown']);
  // Anchored at both ends (round-1 review): a phrase counts as reached only when some text node, attribute or element holds EXACTLY
  // it, so another phrase that starts with the same words, or English typed after a translated phrase, no longer satisfies it.
  const pattern = (phrase) => new RegExp(`^${escape(M)}${phrase.startsWith('{') ? '[^§]{1,40}?' : ''}${phrase.replace(/^\{[A-Za-z]+\}/, '').split(/\{[A-Za-z]+\}/).map(escape).join('[\\s\\S]*?')}$`, 'u');
  const missing = [];
  for (const [key, value] of Object.entries(ENGLISH)) {
    if (!AREAS.test(key)) continue;
    for (const phrase of typeof value === 'string' ? [value] : Object.values(value)) {
      // A word that is only ever a parameter inside another phrase ("Version {version}" with the version word "unknown") is never
      // a line of its own; the About test above pins its exact place, so here it may sit anywhere in a line, still marker first.
      const re = EMBEDDED.has(key) ? new RegExp(`${escape(M)}${escape(squash(phrase))}$`, 'u') : pattern(squash(phrase));
      if (![...seen].some((line) => re.test(line))) missing.push(key);
    }
  }
  expect([...new Set(missing)]).toEqual([]);
});
