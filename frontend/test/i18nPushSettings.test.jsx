// #1282 phase 2f-3: the push notification settings (the hub and the Pushover, Firebase, Gotify and ntfy pages, plus the shared
// secret field they alone use) read the word files.
//
// Method: the REAL I18nProvider with a stub language in which every phrase is the English one behind a marker, plus the walker. An
// English phrase typed into the JSX (or a finished sentence kept in state and shown unresolved) is a text node without the marker
// and fails. The existing tests (settingsPush, pushSendTestUnsaved, settingsSecrets, settingsForms, settingsFormDrafts) separately
// pin the English behaviour, the request bodies and the secret handling; this file changes none of that and proves only words.
//
// What is NOT proved here (named so the next reader does not assume it): a real browser on a phone; the server's own error
// text and the notifications the server sends (phases 4 and 5); the Unsaved notice's own words (phase 2g, a shared part).
// There is no plural phrase in this scope, so no count-of-one case exists to test.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { renderAs, ADMIN } from './helpers/render.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { ENGLISH } from '../src/lib/i18n.js';
import { MARKED, markedWordsFor, unmarked, unmarkedAttributes } from './helpers/i18nWalk.jsx';
import { api } from '../src/lib/api.js';
import { UNSAVED_TEST_HINT } from '../src/lib/unsavedEdits.js';
import SettingsPush from '../src/pages/SettingsPush.jsx';
import SettingsPushFirebase from '../src/pages/SettingsPushFirebase.jsx';
import SettingsPushGotify from '../src/pages/SettingsPushGotify.jsx';
import SettingsPushNtfy from '../src/pages/SettingsPushNtfy.jsx';
import SettingsPushPushover from '../src/pages/SettingsPushPushover.jsx';
import SecretField from '../src/components/SecretField.jsx';

// `push.banner.*` belongs to the install/notification prompt of phase 2a, not to these pages.
const AREAS = /^(push\.(?!banner)|pushFirebase\.|pushGotify\.|pushNtfy\.|pushPushover\.|secretField\.)/;
const MARKS = /^(push\.|pushFirebase\.|pushGotify\.|pushNtfy\.|pushPushover\.|secretField\.|integrations\.|settings\.|nav\.)/;
const M = MARKED;
const words = markedWordsFor(MARKS);
const REGISTRY = [
  { code: 'en', name: 'English', status: 'complete', dir: 'ltr', pdf: true, maintainer: 'project' },
  { code: 'fr', name: 'Français', status: 'partial', dir: 'ltr', pdf: true, maintainer: 'test' },
];
const FR_ADMIN = { ...ADMIN, language: 'fr' };
const files = (data = words) => ({ '../locales/fr.json': async () => ({ default: data }) });
const wrapped = (ui, source = files()) => <I18nProvider registry={REGISTRY} files={source} browser={['en']} storage={{ getItem: () => null, setItem() {}, removeItem() {} }}>{ui}</I18nProvider>;
const open = (ui, options = {}, source) => renderAs(FR_ADMIN, wrapped(ui, source), { settings: { language: 'fr' }, ...options });
const ready = () => waitFor(() => expect(document.body.textContent).toContain(M));
const tick = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
const squash = (value) => String(value).replace(/\s+/g, ' ').trim();

// ---- the "every phrase was reached" record (copied from i18nRecordingSettings.test.jsx) ----
const seen = new Set();
let observer;
function record() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.textContent.trim()) seen.add(squash(node.textContent));
  for (const el of document.body.querySelectorAll('*')) {
    if (el.textContent.length < 4000) seen.add(squash(el.textContent));
    for (const name of ['aria-label', 'title', 'placeholder', 'alt']) if (el.hasAttribute(name)) seen.add(squash(el.getAttribute(name)));
  }
}
beforeEach(() => {
  let queued = false;
  observer = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; record(); });
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
});
afterEach(() => { record(); observer.disconnect(); vi.restoreAllMocks(); sessionStorage.clear(); });

// Data the walker may see unmarked: brand and product names, the example values the pages show as placeholders, the masked
// token previews from the fixtures, and the words of the shared "Unsaved changes" notice (phase 2g: it stays English for now).
const DATA = [
  'Pushover', 'Firebase', 'Gotify', 'ntfy', 'Nightlight', 'firebase-service-account.json', 'google-services.json', 'docs/notifications.md',
  'https://gotify.example.com', 'https://ntfy.sh', 'nightlight-alerts-x8k2', 'A…', 'tk_…', 'a1b2c3…', 'u1v2w3…',
  'A…z', 'tk_…9f2c', 'a1b…c3d', 'u1v…w3x', '●', 'Unsaved changes.', 'Unsaved changes restored.', 'Discard changes',
  'They are kept on this device only until you press Save.',
];
function leftovers(root, extra = []) {
  record();
  // A sentence with bold or code inside arrives as several text nodes; the walker accepts one whose element text is on this list,
  // so EVERY such sentence below is also pinned with an exact toContain (a typed English tail would change the element's text).
  const splitSentences = [...root.querySelectorAll('*')].filter((el) => el.querySelector(':scope > strong, :scope > code, :scope > em, :scope > a')).map((el) => el.textContent.trim());
  return [...new Set([...unmarked(root, [...DATA, ...extra], { splitSentences }), ...unmarkedAttributes(root, [...DATA, ...extra])])]
    .filter((value) => !/^aria-label: (Close|Back to )/.test(value));
}
function assertMarked(root = document.querySelector('.app-main'), extra = []) {
  expect(leftovers(root, extra)).toEqual([]);
  expect(root.textContent).not.toMatch(/\{[A-Za-z]+\}/);
}
function gated() {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  return { release, files: { '../locales/fr.json': async () => { await gate; return { default: words }; } } };
}
async function settle(gate) {
  await act(async () => { gate.release(); await tick(); });
  await ready();
}

// ---- fixtures ----
const gotify = (over = {}) => ({ enabled: true, configured: true, server_url: 'https://gotify.example.com', app_token_set: true, app_token_masked: 'A…z', priority: 5, ...over });
const ntfy = (over = {}) => ({ enabled: true, configured: true, server_url: 'https://ntfy.sh', topic: 'nursery-abc', token_set: true, token_masked: 'tk_…9f2c', username: 'me', password_set: true, ...over });
const pushover = (over = {}) => ({ enabled: true, configured: true, app_token_set: true, app_token_masked: 'a1b…c3d', user_key_set: true, user_key_masked: 'u1v…w3x', device: 'phone-a', ...over });
const GOTIFY_PAGE = { Page: SettingsPushGotify, url: '/gotify/config', cfg: gotify, test: '/gotify/test', loaded: 'https://gotify.example.com', success: 'Test sent — check Gotify.' };
const NTFY_PAGE = { Page: SettingsPushNtfy, url: '/ntfy/config', cfg: ntfy, test: '/ntfy/test', loaded: 'nursery-abc', success: 'Test sent — check your ntfy subscription.' };
const PUSHOVER_PAGE = { Page: SettingsPushPushover, url: '/pushover/config', cfg: pushover, test: '/pushover/test', loaded: 'phone-a', success: 'Test sent — check your device.' };
const PROVIDER_PAGES = [GOTIFY_PAGE, NTFY_PAGE, PUSHOVER_PAGE];

function provider(page, over = {}, { put, post } = {}) {
  vi.spyOn(api, 'get').mockImplementation(async (path) => { if (path === page.url) return page.cfg(over); throw new Error('unexpected ' + path); });
  vi.spyOn(api, 'put').mockImplementation(put || (async () => page.cfg(over)));
  vi.spyOn(api, 'post').mockImplementation(post || (async () => ({})));
}
const sendTest = () => screen.getByRole('button', { name: new RegExp(`${M}Send test with saved settings`) });
const saveButton = () => screen.getByRole('button', { name: new RegExp(`^${M}(Save changes|Working…|Saving…)$`) });

// ============================================================================================================== the hub
describe('#1282 phase 2f-3: ★ the hub', () => {
  const ALL = { pushover: { enabled: true, configured: true }, firebase: { enabled: false, configured: true }, gotify: { enabled: false, configured: false }, ntfy: undefined };

  test('title, back label, intro and every row description carry the marker; the intro is exactly the translated sentence', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ALL);
    open(<SettingsPush />);
    await ready();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(`${M}Push notifications`);
    expect(screen.getByTitle(`${M}Integrations`)).toBeInTheDocument();
    // Exact text: the two bold words are separate nodes, so only a whole-element assertion catches a typed English tail.
    expect(document.querySelector('.page-intro').textContent).toBe(`${M}Get alerted on your phone when a camera with motion or sound detection is triggered, even when the app is closed. Set up one or more providers below — an alert is sent to ${M}every one you enable. Detection and the in-app ${M}Recent alerts work with or without any of these.`);
    expect([...document.querySelectorAll('.page-intro strong')].map((el) => el.textContent)).toEqual([`${M}every`, `${M}Recent alerts`]);
    for (const text of ['Simple paid app; works on iOS. Snapshots included.', 'Direct to the Nightlight Android app via your own project.', 'Self-hosted push server. Text alerts.', 'ntfy.sh or self-hosted. Snapshots included.']) {
      expect(screen.getByText(`${M}${text}`)).toBeInTheDocument();
    }
    assertMarked(document.querySelector('.app-main'));
  });

  test('each of the four badge words is drawn from its own key on its own row, and none shows while the status is loading', async () => {
    let resolve;
    vi.spyOn(api, 'get').mockReturnValue(new Promise((r) => { resolve = r; }));
    const view = open(<SettingsPush />);
    await ready();
    expect(document.querySelectorAll('.status-badge')).toHaveLength(0);
    await act(async () => { resolve(ALL); });
    const row = (name) => within(screen.getByText(name).closest('.nav-row'));
    await waitFor(() => expect(row('Pushover').getByText(`${M}On`)).toBeInTheDocument());
    expect(row('Firebase').getByText(`${M}Off`)).toBeInTheDocument();
    expect(row('Gotify').getByText(`${M}Not set up`)).toBeInTheDocument();
    expect(row('ntfy').getByText(`${M}Status unavailable`)).toBeInTheDocument();
    assertMarked(document.querySelector('.card'));
    view.unmount();
  });

  test('a failed status request shows the translated "Status unavailable" on every row', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'));
    open(<SettingsPush />);
    await ready();
    await waitFor(() => expect(screen.getAllByText(`${M}Status unavailable`)).toHaveLength(4));
    assertMarked(document.querySelector('.card'));
  });

  test('the "Notifications" back label sent to the provider page in router state is built with t() at render, not held in a constant', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ALL);
    const Probe = () => <div data-testid="probe">{useLocation().state?.from?.label}</div>;
    const view = open(<Routes><Route path="/" element={<SettingsPush />} /><Route path="/settings/integrations/notifications/:p" element={<Probe />} /></Routes>);
    await ready();
    await view.user.click(screen.getByText('Gotify').closest('.nav-row'));
    expect(screen.getByTestId('probe').textContent).toBe(`${M}Notifications`);
  });

  test('a language that arrives after the badges were drawn re-translates them (no finished word is kept in state)', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ALL);
    const gate = gated();
    open(<SettingsPush />, {}, gate.files);
    await waitFor(() => expect(screen.getAllByText(/^(On|Off|Not set up|Status unavailable)$/)).toHaveLength(4));
    await settle(gate);
    expect(screen.getByText(`${M}On`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Status unavailable`)).toBeInTheDocument();
    expect(screen.queryByText('On')).toBeNull();
  });
});

// ========================================================================================================== Firebase
describe('#1282 phase 2f-3: ★ Firebase', () => {
  const status = (over = {}) => ({ push_enabled: false, configured: true, ...over });
  const fb = (state, { put } = {}) => {
    vi.spyOn(api, 'get').mockImplementation(async () => { if (state instanceof Error) throw state; return state; });
    vi.spyOn(api, 'put').mockImplementation(put || (async () => state));
  };

  test('header, intro with its three file names, switch, files-not-detected line and buttons', async () => {
    fb(status({ configured: false }));
    open(<SettingsPushFirebase />);
    await ready();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Firebase');
    expect(screen.getByTitle(`${M}Notifications`)).toBeInTheDocument();
    expect(document.querySelector('.page-intro').textContent).toBe(`${M}Delivers alerts straight to the Nightlight Android app via your own Firebase project — drop firebase-service-account.json and google-services.json into the data directory first; the next start moves them into its private folder (see docs/notifications.md). Android only.`);
    expect([...document.querySelectorAll('.page-intro strong')].map((el) => el.textContent)).toEqual(['firebase-service-account.json', 'google-services.json', 'docs/notifications.md']);
    expect(await screen.findByText(`${M}Firebase files aren't detected in the data directory yet — add them, then enable.`)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: `${M}Connection` })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: `${M}Enable Firebase notifications` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Save changes` })).toBeInTheDocument();
    assertMarked(document.querySelector('.app-main'));
  });

  test('configured files hide the not-detected line; saving shows the busy word, then the saved line', async () => {
    let finish;
    fb(status(), { put: () => new Promise((r) => { finish = r; }) });
    const view = open(<SettingsPushFirebase />);
    await ready();
    await waitFor(() => expect(screen.getByRole('switch')).toBeEnabled());
    expect(screen.queryByText(/detected in the data directory/)).toBeNull();
    await view.user.click(screen.getByRole('switch'));
    await view.user.click(screen.getByRole('button', { name: `${M}Save changes` }));
    expect(screen.getByRole('button', { name: `${M}Saving…` })).toBeDisabled();
    await act(async () => { finish(status({ push_enabled: true })); });
    expect(await screen.findByText(`${M}Saved ✓`)).toBeInTheDocument();
    expect(api.put).toHaveBeenCalledWith('/push/enable', { enabled: true });
    assertMarked(document.querySelector('.app-main'));
  });

  test('a load failure shows the server text as it came, and the page stays disabled; a failure with no message shows no banner', async () => {
    fb(new Error('Push is unreachable'));
    let view = open(<SettingsPushFirebase />);
    await ready();
    expect(await screen.findByText('Push is unreachable')).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeDisabled();
    expect(screen.getByRole('button', { name: `${M}Save changes` })).toBeDisabled();
    view.unmount();
    vi.restoreAllMocks();
    fb(new Error(''));
    view = open(<SettingsPushFirebase />);
    await ready();
    await tick();
    expect(document.querySelector('.error-banner')).toBeNull();
    view.unmount();
  });

  test('a refused save shows the server text as it came and the busy label goes back', async () => {
    fb(status(), { put: async () => { throw new Error('Firebase refused'); } });
    const view = open(<SettingsPushFirebase />);
    await ready();
    await waitFor(() => expect(screen.getByRole('switch')).toBeEnabled());
    await view.user.click(screen.getByRole('button', { name: `${M}Save changes` }));
    expect(await screen.findByText('Firebase refused')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Save changes` })).toBeEnabled();
  });

  test('the saved line, set before the language arrives, is words at render and re-translates', async () => {
    fb(status());
    const gate = gated();
    const view = open(<SettingsPushFirebase />, {}, gate.files);
    await waitFor(() => expect(screen.getByRole('switch')).toBeEnabled());
    await view.user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Saved ✓')).toBeInTheDocument();
    await settle(gate);
    expect(await screen.findByText(`${M}Saved ✓`)).toBeInTheDocument();
  });
});

// ================================================================================================ the three provider pages
describe('#1282 phase 2f-3: ★ Gotify, ntfy and Pushover', () => {
  test('Gotify: intro, labels, the saved-token line, priority help, buttons, and the example placeholders stay as typed', async () => {
    provider(GOTIFY_PAGE);
    open(<SettingsPushGotify />);
    await ready();
    await screen.findByDisplayValue('https://gotify.example.com');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Gotify');
    expect(screen.getByTitle(`${M}Notifications`)).toBeInTheDocument();
    expect(document.querySelector('.page-intro').textContent).toBe(`${M}Sends alerts to your self-hosted Gotify server. In Gotify, create an ${M}application and copy its token below. Text only (Gotify doesn't show images); tapping an alert opens the camera.`);
    expect([...document.querySelectorAll('.page-intro strong')].map((el) => el.textContent)).toEqual(['Gotify', `${M}application`]);
    expect(screen.getByRole('heading', { name: `${M}Connection` })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: `${M}Enable Gotify notifications` })).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Server URL`)).toHaveAttribute('placeholder', 'https://gotify.example.com');
    expect(screen.getByLabelText(`${M}Application token`)).toHaveAttribute('placeholder', `${M}Leave blank to keep current`);
    expect(screen.getByText(`${M}Higher shows more prominently and can bypass quiet settings in the Gotify app.`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Priority (0–10)`)).toHaveValue(5);
    const saved = screen.getByText(/Saved: /).closest('div');
    expect(saved.textContent).toBe(`${M}Saved: A…z — enter a new value to replace it.`);
    expect(saved.querySelector('code')).toHaveTextContent('A…z');
    expect(screen.getByRole('button', { name: `${M}Save changes` })).toBeInTheDocument();
    expect(sendTest()).toBeEnabled();
    assertMarked(document.querySelector('.app-main'));
  });

  test('Gotify with no saved token: the placeholder is the example value, there is no saved line, Send test is held back', async () => {
    provider(GOTIFY_PAGE, { app_token_set: false, configured: false, server_url: '' });
    open(<SettingsPushGotify />);
    await ready();
    await waitFor(() => expect(screen.getByLabelText(`${M}Server URL`)).toBeEnabled());
    expect(screen.getByLabelText(`${M}Application token`)).toHaveAttribute('placeholder', 'A…');
    expect(screen.queryByText(/Saved: /)).toBeNull();
    expect(sendTest()).toBeDisabled();
    assertMarked(document.querySelector('.app-main'));
  });

  test('ntfy: intro, labels, token hint, the saved line, username and the unchanged-password placeholder', async () => {
    provider(NTFY_PAGE, { token_set: false });
    open(<SettingsPushNtfy />);
    await ready();
    await screen.findByDisplayValue('nursery-abc');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('ntfy');
    expect(screen.getByTitle(`${M}Notifications`)).toBeInTheDocument();
    expect(document.querySelector('.page-intro').textContent).toBe(`${M}Sends alerts to an ntfy topic (ntfy.sh or your own server). Subscribe to the topic in the ntfy app or a browser; snapshots are attached inline. On a public server, pick a long, hard-to-guess topic name — anyone who knows it can read your alerts.`);
    expect(document.querySelector('.page-intro strong')).toHaveTextContent('ntfy');
    expect(screen.getByRole('switch', { name: `${M}Enable ntfy notifications` })).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Server URL`)).toHaveAttribute('placeholder', 'https://ntfy.sh');
    expect(screen.getByLabelText(`${M}Topic`)).toHaveAttribute('placeholder', 'nightlight-alerts-x8k2');
    expect(screen.getByLabelText(`${M}Access token (optional)`)).toHaveAttribute('placeholder', 'tk_…');
    expect(screen.getByText(`${M}For a protected topic — or use username/password below instead.`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Username (optional)`)).toHaveValue('me');
    expect(screen.getByLabelText(`${M}Password (optional)`)).toHaveAttribute('placeholder', `${M}•••••• (unchanged)`);
    assertMarked(document.querySelector('.app-main'));
  });

  test('ntfy with a saved token and no saved password: the saved line replaces the hint and the password placeholder is empty', async () => {
    provider(NTFY_PAGE, { password_set: false });
    open(<SettingsPushNtfy />);
    await ready();
    await screen.findByDisplayValue('nursery-abc');
    expect(screen.getByText(/Saved: /).closest('div').textContent).toBe(`${M}Saved: tk_…9f2c — enter a new value to replace it.`);
    expect(screen.queryByText(/For a protected topic/)).toBeNull();
    expect(screen.getByLabelText(`${M}Password (optional)`).getAttribute('placeholder')).toBe('');
    assertMarked(document.querySelector('.app-main'));
  });

  test('Pushover: intro with three bold parts, both secret fields, the device label with its optional word, placeholder and help', async () => {
    provider(PUSHOVER_PAGE, { user_key_set: false });
    open(<SettingsPushPushover />);
    await ready();
    await screen.findByDisplayValue('phone-a');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Pushover');
    expect(screen.getByTitle(`${M}Notifications`)).toBeInTheDocument();
    expect(document.querySelector('.page-intro').textContent).toBe(`${M}Install the Pushover app (iOS/Android), create a Pushover application to get an ${M}API token, and paste it below with your ${M}user or group key (a group key alerts multiple caregivers). Motion/sound alerts include a snapshot.`);
    expect([...document.querySelectorAll('.page-intro strong')].map((el) => el.textContent)).toEqual(['Pushover', `${M}API token`, `${M}user or group key`]);
    expect(screen.getByRole('switch', { name: `${M}Enable Pushover notifications` })).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Application API token`)).toHaveAttribute('placeholder', `${M}Leave blank to keep current`);
    expect(screen.getByLabelText(`${M}User or group key`)).toHaveAttribute('placeholder', 'u1v2w3…');
    const device = document.querySelector('label[for="po-device"]');
    expect(device.textContent).toBe(`${M}Device ${M}(optional)`);
    expect(device.querySelector('span')).toHaveTextContent(`${M}(optional)`);
    expect(document.getElementById('po-device')).toHaveAttribute('placeholder', `${M}Leave blank to alert all your devices`);
    expect(screen.getByText(`${M}Send alerts only to a specific Pushover device (its name as shown in the Pushover app). Leave blank to send to all of your devices. Separate multiple device names with commas.`)).toBeInTheDocument();
    assertMarked(document.querySelector('.app-main'));
  });

  test('Pushover with no saved application token shows its example placeholder', async () => {
    provider(PUSHOVER_PAGE, { app_token_set: false });
    open(<SettingsPushPushover />);
    await ready();
    await screen.findByDisplayValue('phone-a');
    expect(screen.getByLabelText(`${M}Application API token`)).toHaveAttribute('placeholder', 'a1b2c3…');
  });

  test.each(PROVIDER_PAGES)('$url: an unsaved edit shows the translated notice note and the Send test hint, and typing it back removes both', async (page) => {
    provider(page);
    const view = open(<page.Page />);
    await ready();
    await screen.findByDisplayValue(page.loaded);
    expect(document.querySelector('[role="status"]')).toBeNull();
    const field = page === PUSHOVER_PAGE ? document.getElementById('po-device') : page === NTFY_PAGE ? screen.getByLabelText(`${M}Topic`) : screen.getByLabelText(`${M}Server URL`);
    await view.user.type(field, 'x');
    const note = { [GOTIFY_PAGE.url]: 'The application token is not kept if this page reloads; enter it again.', [NTFY_PAGE.url]: 'The topic, access token and password are not kept if this page reloads; enter them again.', [PUSHOVER_PAGE.url]: 'The API token and user key are not kept if this page reloads; enter them again.' }[page.url];
    const notice = document.querySelector('[role="status"]');
    // The note ends the notice's text: an English tail typed after it (inside the shared notice's bold-bearing span, which the walker
    // does not read word by word) would not be at the end of the marked note, so this is an end check, not a "contains" one.
    expect(notice.querySelector('span').textContent.endsWith(` ${M}${note}`)).toBe(true);
    expect(notice.querySelector('span').textContent).toContain(`${M}${note}`);
    expect(document.querySelector('.camera-tile__sub[id$="-test-hint"]').textContent).toBe(`${M}Save your changes first — Send test uses the settings you last saved, not what is on screen.`);
    expect(sendTest()).toBeDisabled();
    assertMarked(document.querySelector('.app-main'));
    await view.user.type(field, '{Backspace}');
    expect(document.querySelector('[role="status"]')).toBeNull();
    expect(document.querySelector('.camera-tile__sub[id$="-test-hint"]')).toBeNull();
  });

  test.each(PROVIDER_PAGES)('$url: Save shows the busy word, then the saved line; the English busy and idle words never appear', async (page) => {
    let finish;
    provider(page, {}, { put: () => new Promise((r) => { finish = r; }) });
    const view = open(<page.Page />);
    await ready();
    await screen.findByDisplayValue(page.loaded);
    await view.user.click(saveButton());
    expect(screen.getByRole('button', { name: `${M}Working…` })).toBeDisabled();
    await act(async () => { finish(page.cfg()); });
    expect(await screen.findByText(`${M}Saved ✓`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Save changes` })).toBeEnabled();
    assertMarked(document.querySelector('.app-main'));
  });

  test.each(PROVIDER_PAGES)('$url: a refused save shows the server text as it came (not looked up as a key)', async (page) => {
    provider(page, {}, { put: async () => { throw new Error('Provider says no'); } });
    const view = open(<page.Page />);
    await ready();
    await screen.findByDisplayValue(page.loaded);
    await view.user.click(saveButton());
    expect(await screen.findByText('Provider says no')).toBeInTheDocument();
    expect(document.querySelector('.error-banner').textContent).toBe('Provider says no');
  });

  test.each(PROVIDER_PAGES)('$url: Send test success is the page\'s own translated line; a server failure is shown as it came; a failure with no message is an empty line', async (page) => {
    provider(page);
    const view = open(<page.Page />);
    await ready();
    await screen.findByDisplayValue(page.loaded);
    await view.user.click(sendTest());
    expect(await screen.findByText(`${M}${page.success}`)).toBeInTheDocument();
    assertMarked(document.querySelector('.app-main'));
    vi.mocked(api.post).mockRejectedValueOnce(new Error('Provider unreachable'));
    await view.user.click(sendTest());
    expect(await screen.findByText('Provider unreachable')).toBeInTheDocument();
    expect(screen.queryByText(`${M}${page.success}`)).toBeNull();
    vi.mocked(api.post).mockRejectedValueOnce(new Error(''));
    await view.user.click(sendTest());
    await waitFor(() => expect(screen.queryByText('Provider unreachable')).toBeNull());
    const line = [...document.querySelectorAll('.camera-tile__sub')].find((el) => el.style.marginTop === '8px');
    expect(line.textContent).toBe('');
  });

  test.each(PROVIDER_PAGES)('$url: a failed config load leaves the page usable and the fields translated', async (page) => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'));
    open(<page.Page />);
    await ready();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(document.querySelector('.error-banner')).toBeNull();
    expect(sendTest()).toBeDisabled();
    assertMarked(document.querySelector('.app-main'));
  });
});

// ===================================================================================== the shared secret field and hint
describe('#1282 phase 2f-3: the secret field and the shared hint', () => {
  const field = (props = {}) => <SecretField id="f" label="Label" value="" onChange={() => {}} isSet masked="tk_…9f2c" {...props} />;

  test('a stub that words both phrases DIFFERENTLY from English reaches the field: the placeholder, and the saved line with its masked value in <code>', async () => {
    const french = files({ 'secretField.keepCurrent': 'Laisser vide pour garder', 'secretField.saved': 'Enregistré : {masked} — saisissez une nouvelle valeur.' });
    open(field(), {}, french);
    await waitFor(() => expect(screen.getByLabelText('Label')).toHaveAttribute('placeholder', 'Laisser vide pour garder'));
    const line = document.querySelector('.camera-tile__sub');
    expect(line.textContent).toBe('Enregistré : tk_…9f2c — saisissez une nouvelle valeur.');
    expect(line.querySelector('code')).toHaveTextContent('tk_…9f2c');
  });

  // A guard, not a mutant-killer: bold() already turns a missing value into '' (stripMarker), so this stays green even with an extra
  // `?? ''`. It is kept because a future change to bold() or to this call would otherwise print a literal {masked} unnoticed.
  test('a missing preview never prints a literal {masked}', async () => {
    const view = open(field({ masked: undefined }));
    await ready();
    expect(document.querySelector('.camera-tile__sub').textContent).toBe(`${M}Saved:  — enter a new value to replace it.`);
    expect(document.body.textContent).not.toContain('{masked}');
    expect(document.querySelector('.camera-tile__sub code')).toBeInTheDocument();
    view.unmount();
    open(field({ masked: null }));
    await ready();
    expect(document.body.textContent).not.toContain('{masked}');
    expect(document.body.textContent).not.toContain('null');
  });

  test('a translation with no placeholder in the saved line draws plain text instead of nothing', async () => {
    open(field(), {}, files({ 'secretField.saved': 'Enregistré.' }));
    expect(await screen.findByText('Enregistré.')).toBeInTheDocument();
  });

  test('with no provider the field keeps its English words (every other caller of a shared component is unchanged)', () => {
    // Rendered through renderAs with no I18nProvider.
    renderAs(ADMIN, field());
    expect(screen.getByLabelText('Label')).toHaveAttribute('placeholder', 'Leave blank to keep current');
    expect(document.querySelector('.camera-tile__sub').textContent).toBe('Saved: tk_…9f2c — enter a new value to replace it.');
  });

  test('the hint a caller passes is drawn as given; the unset field shows its own placeholder', async () => {
    open(field({ isSet: false, hint: 'A hint', placeholder: 'ph' }));
    // This field draws no phrase of its own when unset (label, hint and placeholder come from the caller), so no marker appears.
    await screen.findByText('A hint');
    expect(screen.getByLabelText('Label')).toHaveAttribute('placeholder', 'ph');
    expect(screen.getByText('A hint')).toBeInTheDocument();
    expect(screen.queryByText(/Saved:/)).toBeNull();
  });

  test('the English constant the key replaced and the key say the same words (so the lib source cannot drift unnoticed)', () => {
    expect(ENGLISH['push.unsavedTestHint']).toBe(UNSAVED_TEST_HINT);
  });
});

// ============================================================================================ late language and fallback
describe('#1282 phase 2f-3: late words and fallback', () => {
  test.each(PROVIDER_PAGES)('$url: a Send test line set before the language arrives re-translates (the key is kept, not the sentence)', async (page) => {
    provider(page);
    const gate = gated();
    const view = open(<page.Page />, {}, gate.files);
    await screen.findByDisplayValue(page.loaded);
    await view.user.click(screen.getByRole('button', { name: 'Send test with saved settings' }));
    expect(await screen.findByText(page.success)).toBeInTheDocument();
    await settle(gate);
    expect(await screen.findByText(`${M}${page.success}`)).toBeInTheDocument();
    expect(screen.queryByText(page.success)).toBeNull();
  });

  test.each(PROVIDER_PAGES)('$url: the saved line set before the language arrives re-translates', async (page) => {
    provider(page);
    const gate = gated();
    const view = open(<page.Page />, {}, gate.files);
    await screen.findByDisplayValue(page.loaded);
    await view.user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Saved ✓')).toBeInTheDocument();
    await settle(gate);
    expect(await screen.findByText(`${M}Saved ✓`)).toBeInTheDocument();
  });

  test('an absent French phrase falls back to its English words and never shows a key name', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => (path === '/gotify/config' ? gotify() : {}));
    open(<SettingsPushGotify />, {}, files({ 'push.connection': 'Connexion' }));
    expect(await screen.findByRole('heading', { name: 'Connexion' })).toBeInTheDocument();
    expect(screen.getByText('Higher shows more prominently and can bypass quiet settings in the Gotify app.')).toBeInTheDocument();
    expect(document.querySelector('.page-intro').textContent).toBe("Sends alerts to your self-hosted Gotify server. In Gotify, create an application and copy its token below. Text only (Gotify doesn't show images); tapping an alert opens the camera.");
    expect(screen.getByText(/Saved: /).closest('div').textContent).toBe('Saved: A…z — enter a new value to replace it.');
    expect(document.body.textContent).not.toMatch(/\b(push|pushGotify|secretField)\.[a-zA-Z]+/);
  });

  test('with no provider at all every page still draws its English words', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => (path === '/notifications/status' ? { pushover: { enabled: true, configured: true } } : path === '/push/status' ? { push_enabled: false, configured: false } : gotify()));
    renderAs(ADMIN, <SettingsPush />);
    expect(await screen.findByText('On')).toBeInTheDocument();
    expect(screen.getAllByText('Status unavailable')).toHaveLength(3);
    renderAs(ADMIN, <SettingsPushFirebase />);
    expect(await screen.findByText("Firebase files aren't detected in the data directory yet — add them, then enable.")).toBeInTheDocument();
    // The three provider pages as well (round-1 review): each draws its English words with no provider around it.
    for (const page of PROVIDER_PAGES) {
      provider(page);
      renderAs(ADMIN, <page.Page />);
      expect(await screen.findByDisplayValue(page.loaded)).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: /^Save changes$/ }).length).toBeGreaterThan(0);
      vi.restoreAllMocks();
    }
  });
});

// ================================================================================================ every phrase was reached
// The last check follows the recording-settings test's marker and word-boundary pattern (copied, not loosened).
describe('#1282 phase 2f-3: ★ every phrase of these screens was reached by the tests above', () => {
  // A phrase no test can put on screen, with the reason. The test below fails if one is reached after all (so the list cannot rot).
  const UNREACHABLE = {};
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // The English phrase as a pattern: every {placeholder} is anything, the words around it must be on screen and MARKED; the phrase
  // must end at a word boundary; a value at the very start of a phrase is a short value with no marker in it.
  const pattern = (phrase) => new RegExp(`${escape(M)}${phrase.startsWith('{') ? '[^§]{1,40}?' : ''}${phrase.replace(/^\{[A-Za-z]+\}/, '').split(/\{[A-Za-z]+\}/).map(escape).join('[\\s\\S]*?')}(?![\\p{L}])`, 'u');
  const reached = (phrase) => { const re = pattern(squash(phrase)); return [...seen].some((text) => re.test(text)); };
  const forms = (value) => (typeof value === 'string' ? [value] : [value.one, value.other]);

  test('every key (and every form of any plural) is on a screen the walker looked at, under the marker', () => {
    if (seen.size === 0) return; // this test alone (a filtered run): nothing was rendered before it
    const missing = [];
    for (const [key, value] of Object.entries(ENGLISH)) {
      if (!AREAS.test(key)) continue;
      forms(value).forEach((phrase, index) => {
        if (!reached(phrase)) missing.push(`${key}${typeof value === 'string' ? '' : index === 0 ? ' (one)' : ' (other)'}`);
      });
    }
    const unexpected = missing.filter((entry) => !Object.keys(UNREACHABLE).some((key) => entry.startsWith(key)));
    expect(unexpected).toEqual([]);
    for (const key of Object.keys(UNREACHABLE)) expect(missing.some((entry) => entry.startsWith(key)), key).toBe(true);
  });
});
