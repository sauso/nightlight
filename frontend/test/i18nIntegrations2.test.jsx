// #1282 phase 2f-2: the ESPHome, MQTT, room climate and remote access screens (and the two discovery cards on them) use the real
// provider with a stub language that puts a marker in front of every phrase, and every state of every screen is walked.
//
// What each part proves:
//   - `assertMarked()` walks the WHOLE page (app header, dialogs, banners, placeholders, aria-labels) in every state: any text
//     node or attribute that reaches the screen without the marker was typed into the source, not read from the word files.
//   - A sentence with bold, code, em or a link inside it reaches the page as several text nodes, and only the first carries the
//     marker. The walker is told the EXACT full text of each such sentence (`pin()`): a typed English tail changes the text, no longer
//     matches, and is reported. The walker is never given a blanket "skip anything with markup in it".
//   - The kept-message tests open the gate AFTER the message was set, so a language that finishes loading late still reaches it.
//   - Each shared helper that gained a `t` is called with a stub that words the phrase differently from English.
//   - The final check proves every phrase of these screens was actually reached (marker first, word boundary after).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderAs, ADMIN } from './helpers/render.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { ENGLISH, MARKER, createTranslator } from '../src/lib/i18n.js';
import { MARKED, markedWordsFor, unmarked, unmarkedAttributes } from './helpers/i18nWalk.jsx';
import { api } from '../src/lib/api.js';
import { draftKey, saveDraft } from '../src/lib/formDraft.js';
import SettingsEsphome from '../src/pages/SettingsEsphome.jsx';
import SettingsMqtt from '../src/pages/SettingsMqtt.jsx';
import RoomClimateSettings from '../src/pages/RoomClimateSettings.jsx';
import SettingsRemoteAccess from '../src/pages/SettingsRemoteAccess.jsx';
import { buildChecklist, hostSentence } from '../src/lib/remoteChecklist.js';
import { encryptionNote, exportRange, stateBadge } from '../src/lib/esphomeUi.js';
import { probeLowLatency } from '../src/lib/webrtcProbe.js';
import { saveTextDownload } from '../src/lib/saveTextDownload.js';
import { UPDATE_APP_MESSAGE } from '../src/lib/saveBlobDownload.js';

// The Tailscale card is a shared card that moved in an earlier phase and has its own tests; it makes its own requests.
vi.mock('../src/components/TailscaleCard.jsx', () => ({ default: () => null }));
vi.mock('../src/lib/saveTextDownload.js', () => ({ saveTextDownload: vi.fn(async () => '') }));
vi.mock('../src/lib/webrtcProbe.js', () => ({ probeLowLatency: vi.fn() }));

const AREAS = /^(esphome|esphomeDiscovery|mqtt|mqttDiscovery|roomClimate|remoteAccess)\./;
// Everything a walked page may read: these screens' own words plus the shared words the page shell and the discovery card use.
const MARKS = /^(esphome|mqtt|roomClimate|remoteAccess|integrations|settings\.|discovery\.|nav\.|moreMenu\.)/;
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

// An English phrase as the stub shows it: the marker, then the phrase with each {param} filled in. `form` picks a plural form.
const fill = (key, params = {}, form = 'other') => {
  const value = ENGLISH[key];
  if (value === undefined) throw new Error(`no such key: ${key}`);
  const phrase = typeof value === 'string' ? value : value[form];
  return M + phrase.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? ''));
};
// The exact full text of a sentence that has markup inside it; the walker accepts an element only when its text is one of these.
const PINNED = new Set();
const pin = (text) => { PINNED.add(squash(text)); return squash(text); };
const textOf = (el) => squash(el.textContent);
// The sentences with markup inside them whose text does not depend on the fixture: pinned for every test, so the walker accepts
// exactly this text and nothing else (a typed English tail changes the text and is reported). The hidden "about" help is in the page
// even while it is closed, and the key help sits in every device form.
pin(fill('esphome.aboutDetail', { suffix: '.local' }));
pin(fill('esphome.keyHelp', { path: 'api: encryption: key:' }));
pin(fill('esphome.export.help', { count: 31, column: 'device' }));
pin(fill('roomClimate.topicHelp', { temperature: 'temperature', humidity: 'humidity' }));
pin(fill('esphome.deleteHelp', { name: 'Device A', warning: fill('esphome.deleteWarning') }));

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
  vi.mocked(saveTextDownload).mockReset().mockResolvedValue('');
  vi.mocked(probeLowLatency).mockReset();
  sessionStorage.clear();
  let queued = false;
  observer = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; record(); });
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
});
afterEach(() => { record(); observer.disconnect(); vi.restoreAllMocks(); });

// Data, not words: brand and protocol names, the example values the fixtures hold, what a device or a server supplied, and the
// words of the shared parts that move in phase 2g (the unsaved-changes notice; the dialog close button and the back link's
// aria-label are matched by pattern below). A phrase of these screens never belongs here: that is what the marker proves.
const DATA = ['Nightlight', 'ESPHome', 'MQTT', 'Tailscale', 'VPN', '10.0.0.5', '10.0.0.9', '10.0.0.6', 'Device A', 'Device B', 'Device Z',
  'Child A', '✕', '203.0.113.7', '203.0.113.8', 'example.org', 'second.example', 'loopback', '°C', '°F', '%', 'temperature', 'humidity',
  'api: encryption: key:', '.local', 'device', '-----BEGIN CERTIFICATE-----\n…\n-----END CERTIFICATE-----', '1883', '6053', '●',
  // The unsaved-changes notice is a shared part (phase 2g); only the `note` we pass it is ours.
  'Unsaved changes.', 'Unsaved changes restored.', 'They are kept on this device only until you press Save.', 'Discard changes'];
const valueOnly = (value) => /^[\d\s.:·%°CFMB-]+$/.test(value);
function leftovers(root, extra = []) {
  record();
  const splitSentences = [...root.querySelectorAll('*')].filter((el) => PINNED.has(textOf(el))).map((el) => el.textContent.trim());
  return [...new Set([...unmarked(root, [...DATA, ...extra], { splitSentences }), ...unmarkedAttributes(root, [...DATA, ...extra])])]
    .filter((value) => !valueOnly(value) && !/^aria-label: (Close|Back to )/.test(value));
}
function assertMarked(root = document.body, extra = []) {
  expect(leftovers(root, extra)).toEqual([]);
  expect(root.textContent).not.toMatch(/\{[A-Za-z]+\}/);
  expect(root.textContent).not.toContain(MARKER);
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
const never = () => new Promise(() => {});

// ---- ESPHome fixtures ----
const FOUND = { esphome: [], mqtt: [] };
const espDevice = (over = {}) => ({
  id: 1, name: 'Device A', host: '10.0.0.5', port: 6053, child_id: null, enabled: true, key_set: true,
  status: { state: 'connected', encrypted: true, error: null, entity_count: 1, rows_last_hour: 1, last_row_at: new Date(Date.now() - 120000).toISOString(), ...over.status },
  ...over,
});
const scanStart = { scanId: 's1', endsAt: Date.now() + 30000 };
function espApi({ devices = [espDevice()], entities = [], children = [], settings = { retention_days: 30 }, failList = false, failChildren = false,
  failSettings = false, pendingList = false, testReply = { ok: true, encrypted: true, entities: [{}] }, post = null } = {}) {
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/esphome/devices') { if (pendingList) return never(); if (failList) throw failList === true ? new Error('') : failList; return devices; }
    if (path === '/children') { if (failChildren) throw new Error(''); return children; }
    if (path === '/esphome/settings') { if (failSettings) throw new Error(''); return settings; }
    if (String(path).startsWith('/esphome/discover/')) return { done: true, candidates: FOUND.esphome };
    if (String(path).endsWith('/entities')) return entities;
    return null;
  });
  vi.spyOn(api, 'post').mockImplementation(async (path, body) => {
    if (path === '/esphome/discover') return scanStart;
    if (path === '/esphome/test') { if (typeof testReply === 'function') return testReply(body); if (testReply instanceof Error) throw testReply; return testReply; }
    if (post) return post(path, body);
    return {};
  });
  vi.spyOn(api, 'put').mockResolvedValue({});
  vi.spyOn(api, 'del').mockResolvedValue({});
  vi.spyOn(api, 'getText').mockResolvedValue('minute_utc\n');
}
const cardMenu = async (view, name) => {
  fireEvent.click(screen.getByRole('button', { name: `${M}More for Device A` }));
  await view.user.click(screen.getByRole('menuitem', { name: `${M}${name}` }));
};
async function showEsphome(options, source) {
  espApi(options);
  const view = open(<SettingsEsphome />, {}, source);
  await ready();
  if (!options?.pendingList && !options?.failList) await screen.findByText(options?.devices?.length === 0 ? fill('esphome.noDevices') : (options?.devices?.[0]?.name ?? 'Device A'));
  return view;
}
async function openAddForm(view) {
  await view.user.click(screen.getByRole('button', { name: fill('esphome.addByIp').trim() }));
  return screen.getByRole('dialog');
}

// ---- room climate and remote access fixtures ----
const climate = (over = {}) => ({
  temperature_entity: null, humidity_entity: null, mqtt_topic: 'zigbee/room', has_mqtt_topic: true, off: false,
  candidates: { temperature: [{ id: 7, name: 'Room temp', device: 'Device A', value: 22, unit: '°C' }], humidity: [{ id: 8, name: 'Humidity', device: 'Device A', value: 45, unit: '%' }] },
  status: { temperature: null, humidity: null }, now: { temperature: null, humidity: null }, overridden_by_nightlight_camera: false,
  ...over,
});
const climatePage = <Routes><Route path="/cameras/:id/climate" element={<RoomClimateSettings />} /></Routes>;
const camera = { id: 'cam-1', name: 'Camera A', status: { ready: true }, mediamtx_path: 'camera' };
const openClimate = (options = {}, source) => open(climatePage, { route: '/cameras/cam-1/climate', cameras: [camera], ...options }, source);
const remote = (over = {}) => ({
  app_port: 4000, webrtc_udp_port: 8189, public_host_set: true,
  public_hosts: [{ host: 'example.org', kind: 'name', addresses: ['203.0.113.7'], error: null, behind_cloudflare: false }],
  advertised_hosts: ['203.0.113.7'], trust_proxy: 'loopback', stun: { enabled: true }, client: { network: 'remote' }, ...over,
});
const ORIGIN = window.location.origin;
// The remote access page's sentences with a link or bold word inside them, as the stub shows them for this setup. The walker
// accepts exactly these texts (see `pin`), so a typed tail after a link, or a link in the wrong place, is reported.
function pinRemote(setup) {
  const docs = fill('remoteAccess.docs');
  pin(fill('remoteAccess.appPort', { label: fill('remoteAccess.appPortLabel'), port: setup.app_port }));
  pin(fill('remoteAccess.udpPort', { label: fill('remoteAccess.udpPortLabel'), port: setup.webrtc_udp_port }));
  pin(`${fill('remoteAccess.trustedProxies')} ${fill('remoteAccess.trustedProxyLine', { proxy: setup.trust_proxy, loopback: setup.trust_proxy === 'loopback' ? ` ${fill('remoteAccess.loopback')}` : '', docs })}`);
  pin(fill('remoteAccess.stunNotice', { docs }));
  pin(fill('remoteAccess.viaProxy', { docs }));
  pin(fill('remoteAccess.keepPortPrivate', { guide: fill('remoteAccess.setupGuide') }));
}
async function showRemote({ setup = remote(), result = null, cameras = [camera], gateFiles } = {}) {
  pinRemote(setup);
  vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(path === '/remote-access' ? setup : {}));
  vi.mocked(probeLowLatency).mockResolvedValue(result);
  const view = open(<SettingsRemoteAccess />, { cameras }, gateFiles);
  await ready();
  fireEvent.click(await screen.findByText(fill('remoteAccess.advanced')));
  if (result) {
    await view.user.click(screen.getByRole('button', { name: fill('remoteAccess.testButton') }));
    await waitFor(() => expect(document.querySelector('[role="status"]')).not.toBeNull());
  }
  return view;
}

describe('#1282 phase 2f-2: ★ ESPHome page, every state', () => {
  test('list states: loading, empty, a failed read with and without a message, and a refresh that failed', async () => {
    let view = await showEsphome({ pendingList: true });
    expect(screen.getByRole('status')).toHaveTextContent(fill('esphome.loading'));
    assertMarked();
    view.unmount();
    vi.restoreAllMocks();

    view = await showEsphome({ devices: [] });
    expect(document.querySelector('.card.camera-tile__sub')).toHaveTextContent(fill('esphome.noDevices'));
    expect(screen.getByRole('heading', { name: fill('esphome.yourDevices') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: new RegExp(fill('esphome.about')) })).toBeInTheDocument();
    assertMarked();
    view.unmount();
    vi.restoreAllMocks();

    // A read that failed with the server's own words shows them as they came; with none, the page's own phrase.
    view = await showEsphome({ failList: new Error('the server said no') });
    await screen.findByRole('alert');
    expect(screen.getByRole('alert')).toHaveTextContent('the server said no');
    expect(screen.getByRole('button', { name: fill('esphome.tryAgain') })).toBeInTheDocument();
    assertMarked(document.body, ['the server said no']);
    view.unmount();
    vi.restoreAllMocks();

    view = await showEsphome({ failList: true });
    await screen.findByRole('alert');
    expect(screen.getByRole('alert')).toHaveTextContent(fill('esphome.loadFailed'));
    assertMarked();
    await view.user.click(screen.getByRole('button', { name: fill('esphome.tryAgain') }));
    view.unmount();
    vi.restoreAllMocks();

    let reads = 0;
    espApi();
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/esphome/devices') { reads++; if (reads > 1) throw new Error('offline'); return [espDevice()]; }
      if (path === '/esphome/settings') return { retention_days: 30 };
      return [];
    });
    open(<SettingsEsphome />);
    await ready();
    await screen.findByText('Device A');
    await act(async () => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); await tick(); });
    expect(await screen.findByText(fill('esphome.refreshFailed'))).toBeInTheDocument();
    assertMarked(document.body, ['offline']);
  });

  test('the intro, the "about this data" help and the device limit', async () => {
    const view = await showEsphome({ devices: [] });
    expect(document.querySelector('.esp-about p')).toHaveTextContent(fill('esphome.intro'));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(fill('esphome.about')) }));
    const about = document.querySelector('#esp-about-detail');
    expect(textOf(about)).toBe(pin(fill('esphome.aboutDetail', { suffix: '.local' })));
    expect(about.querySelector('code')).toHaveTextContent('.local');
    assertMarked();
    view.unmount();
    vi.restoreAllMocks();

    const eight = Array.from({ length: 8 }, (_, index) => espDevice({ id: index + 1, name: `Device ${index + 1}` }));
    await showEsphome({ devices: eight });
    expect(screen.getByText(fill('esphome.limit', { count: 8 }))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: fill('esphome.addByIp').trim() })).toBeDisabled();
    // The discovery card says the same limit in its own words.
    expect(screen.getByText(fill('esphomeDiscovery.limitNote'))).toBeInTheDocument();
    assertMarked(document.body, eight.map((d) => d.name));
  });

  test('a device card in every connection state, with its encryption line, error and child', async () => {
    const states = [
      [{ state: 'connecting', encrypted: false }, { key_set: false }, 'esphome.state.connecting', 'esphome.noKey'],
      [{ state: 'disconnected', encrypted: false, error: 'server said no' }, { key_set: true }, 'integrations.disconnected', 'esphome.keySet'],
      [{ state: 'failed', encrypted: false, error: 'wrong key' }, { key_set: true }, 'esphome.state.failed', 'esphome.keySet'],
      [{ state: 'connected', encrypted: false }, { key_set: false }, 'integrations.connected', 'esphome.notEncrypted'],
      [{ state: 'connected', encrypted: true }, { key_set: true }, 'integrations.connected', 'esphome.encrypted'],
      [{ state: undefined, encrypted: false }, { key_set: false }, 'esphome.state.unknown', 'esphome.noKey'],
      [{ state: 'disabled', encrypted: false }, { enabled: false, key_set: false }, 'integrations.off', 'esphome.noKey'],
    ];
    for (const [status, over, badge, note] of states) {
      const device = espDevice({ ...over, child_id: over.enabled === false ? null : 'k1', status: { ...espDevice().status, ...status } });
      const view = await showEsphome({ devices: [device], children: [{ id: 'k1', name: 'Child A' }] });
      expect(document.querySelector('.dev-card__state')).toHaveTextContent(fill(badge));
      expect(document.querySelector('.dev-card__encryption')).toHaveTextContent(fill(note));
      expect(document.querySelector('.dev-card__line')).toHaveTextContent(over.enabled === false ? fill('esphome.noChild') : 'Child A');
      assertMarked(document.body, ['server said no', 'wrong key']);
      view.unmount();
      vi.restoreAllMocks();
    }
    // A child that was deleted shows the page's own phrase for it.
    await showEsphome({ devices: [espDevice({ child_id: 'gone' })], children: [] });
    expect(document.querySelector('.dev-card__line')).toHaveTextContent(fill('esphome.aChild'));
    assertMarked();
  });

  test('the last-reading line: both counts, no reading yet, and the sensor count', async () => {
    const view = await showEsphome({ devices: [espDevice({ status: { ...espDevice().status, last_row_at: null, rows_last_hour: 0, entity_count: null } })] });
    expect(screen.getByText(fill('esphome.lastReading', { age: fill('esphome.noneYet'), count: 0 }))).toBeInTheDocument();
    assertMarked();
    view.unmount();
    vi.restoreAllMocks();
    await showEsphome({ devices: [espDevice({ status: { ...espDevice().status, rows_last_hour: 1 } })] });
    expect(document.querySelector('.dev-card')).toHaveTextContent(`${fill('esphome.lastReading', { age: '2 min ago', count: 1 }, 'one')}`);
    assertMarked();
  });

  test('the sensor list: values, units, on and off, every category, no reading and no update', async () => {
    const categories = ['heart_rate', 'respiratory_rate', 'target_number', 'occupancy', 'distance', 'illuminance', 'temperature', 'humidity', 'something_new'];
    const entities = categories.map((category, index) => ({ id: index + 1, name: `Sensor ${index + 1}`, category, value: [70, 14.25, null, true, false, 'idle', 21, 44, 3][index], unit: index === 0 || index === 2 ? 'bpm' : '', age_s: [20, 120, null, 5, 59, 60, 1, 2, 3][index] }));
    const view = await showEsphome({ entities });
    await view.user.click(screen.getByRole('button', { name: new RegExp(fill('esphome.sensors')) }));
    await screen.findByText('Sensor 1');
    const list = document.querySelector('.esphome-entities');
    // #1390: the third sensor reports in bpm without being a vital sign, so its note shows.
    expect(list).toHaveTextContent(fill('esphome.vitalNameHint'));
    for (const key of ['heartRate', 'breathingRate', 'targets', 'presence', 'distance', 'light', 'temperature', 'humidity']) expect(list).toHaveTextContent(fill(`esphome.category.${key}`));
    expect(list).toHaveTextContent(fill('esphome.noReading'));
    expect(list).toHaveTextContent(fill('esphome.noUpdateYet'));
    expect(list).toHaveTextContent(fill('esphome.on'));
    expect(list).toHaveTextContent(fill('esphome.off'));
    expect(list.textContent).not.toContain(`${M}something_new`); // a category the page does not know is not shown at all
    assertMarked(document.body, [...entities.map((e) => e.name), 'idle', '70 bpm', '14,3', '20 s ago', '2 min ago', '1 min ago', '5 s ago', '59 s ago', '1 s ago', '2 s ago', '3 s ago']);
    view.unmount();
    vi.restoreAllMocks();

    const none = await showEsphome({ entities: [] });
    await none.user.click(screen.getByRole('button', { name: new RegExp(fill('esphome.sensors')) }));
    expect(await screen.findByText(fill('esphome.noSensors'))).toBeInTheDocument();
    assertMarked();
    none.unmount();
    vi.restoreAllMocks();

    // The list that has not loaded: the page's own "Loading…", and the server's words when it failed with some.
    espApi();
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (String(path).endsWith('/entities')) return never();
      if (path === '/esphome/devices') return [espDevice()];
      return [];
    });
    const loading = open(<SettingsEsphome />);
    await ready();
    await screen.findByText('Device A');
    await loading.user.click(screen.getByRole('button', { name: new RegExp(fill('esphome.sensors')) }));
    expect(screen.getAllByRole('status').some((el) => el.textContent === fill('esphome.loading'))).toBe(true);
    assertMarked();
  });

  test('Test connection on a card: running, every outcome, and a failure with no words of its own', async () => {
    const outcomes = [
      [{ ok: true, encrypted: true }, fill('esphome.testEncrypted')],
      [{ ok: true, encrypted: true, entities: [{}] }, fill('esphome.testEncryptedWithSensors', { count: 1 }, 'one')],
      [{ ok: true, encrypted: true, entities: [{}, {}] }, fill('esphome.testEncryptedWithSensors', { count: 2 })],
      [{ ok: true, encrypted: false }, fill('esphome.testPlain')],
      [{ ok: true, encrypted: false, entities: [{}] }, fill('esphome.testPlainWithSensors', { count: 1 }, 'one')],
      [{ ok: true, encrypted: false, entities: [{}, {}, {}] }, fill('esphome.testPlainWithSensors', { count: 3 })],
      [{ ok: false, error: 'server refused' }, 'server refused'],
      // An empty or missing error is "no message": the page's own phrase, as `result.error || 'The test failed.'` always was.
      [{ ok: false, error: '' }, fill('esphome.testFailed')],
      [{ ok: false }, fill('esphome.testFailed')],
      [new Error(''), fill('esphome.testFailed')],
      [new Error('connection refused'), 'connection refused'],
    ];
    for (const [reply, shown] of outcomes) {
      const view = await showEsphome({ testReply: reply });
      await cardMenu(view, 'Test connection');
      await waitFor(() => expect(document.querySelector('.dev-card .error-banner, .dev-card [role="status"].camera-tile__sub')).not.toBeNull());
      const result = document.querySelector('.dev-card__body > [role="status"]');
      expect(textOf(result)).toBe(shown);
      assertMarked(document.body, ['server refused', 'connection refused']);
      view.unmount();
      vi.restoreAllMocks();
    }
    const view = await showEsphome({ testReply: () => never() });
    await cardMenu(view, 'Test connection');
    expect(await screen.findByText(fill('esphome.testingConnection'))).toBeInTheDocument();
    assertMarked();
  });

  test('the add form: every field, its validation messages, a busy save and the server\'s refusal', async () => {
    const view = await showEsphome({ devices: [], children: [{ id: 'k1', name: 'Child A' }] });
    const form = await openAddForm(view);
    expect(within(form).getByRole('heading', { name: fill('esphome.addDevice') })).toBeInTheDocument();
    for (const key of ['esphome.name', 'esphome.ipAddress', 'esphome.port', 'esphome.encryptionKey', 'esphome.child']) expect(within(form).getByLabelText(fill(key))).toBeInTheDocument();
    expect(within(form).getByPlaceholderText(fill('esphome.namePlaceholder'))).toBeInTheDocument();
    expect(within(form).getByPlaceholderText(fill('esphome.hostPlaceholder'))).toBeInTheDocument();
    expect(within(form).getByPlaceholderText(fill('esphome.pasteKey'))).toBeInTheDocument();
    expect(form).toHaveTextContent(fill('esphome.childHelp'));
    expect(textOf(form.querySelector('.field:has(#esphome-key) .camera-tile__sub'))).toBe(pin(fill('esphome.keyHelp', { path: 'api: encryption: key:' })));
    assertMarked();

    // Each validation message, in the order the form checks them.
    fireEvent.submit(form.querySelector('form'));
    expect(form).toHaveTextContent(fill('esphome.nameRequired'));
    assertMarked();
    await view.user.type(within(form).getByLabelText(fill('esphome.name')), 'Device B');
    fireEvent.submit(form.querySelector('form'));
    expect(form).toHaveTextContent(fill('esphome.hostRequired'));
    assertMarked(document.body, ['Device B']);
    await view.user.type(within(form).getByLabelText(fill('esphome.ipAddress')), '10.0.0.6');
    await view.user.type(within(form).getByLabelText(fill('esphome.port')), '99999');
    fireEvent.submit(form.querySelector('form'));
    expect(form).toHaveTextContent(fill('esphome.portInvalid'));
    assertMarked(document.body, ['Device B', '10.0.0.6']);
    await view.user.clear(within(form).getByLabelText(fill('esphome.port')));

    // The server's refusal is shown as it came; a refusal with no words falls back to nothing (no banner), as before.
    api.post.mockImplementation(async (path) => { if (path === '/esphome/devices') throw new Error('that address is taken'); return scanStart; });
    await view.user.click(within(form).getByRole('button', { name: fill('esphome.save') }));
    await within(form).findByText('that address is taken');
    assertMarked(document.body, ['Device B', '10.0.0.6', 'that address is taken']);

    // A save in flight.
    api.post.mockImplementation(async (path) => { if (path === '/esphome/devices') return never(); return scanStart; });
    await view.user.click(within(form).getByRole('button', { name: fill('esphome.save') }));
    expect(await within(form).findByRole('button', { name: fill('esphome.saving') })).toBeDisabled();
    assertMarked(document.body, ['Device B', '10.0.0.6']);
  });

  test('the form\'s own Test connection: no host, a bad port, running, and every result', async () => {
    const view = await showEsphome({ devices: [], failChildren: true });
    const form = await openAddForm(view);
    expect(form).toHaveTextContent(fill('esphome.childHelpFailed')); // the children list could not be read
    await view.user.click(within(form).getByRole('button', { name: fill('esphome.testConnection') }));
    expect(form).toHaveTextContent(fill('esphome.hostRequired'));
    assertMarked();
    await view.user.type(within(form).getByLabelText(fill('esphome.ipAddress')), '10.0.0.6');
    await view.user.type(within(form).getByLabelText(fill('esphome.port')), '70000');
    await view.user.click(within(form).getByRole('button', { name: fill('esphome.testConnection') }));
    expect(form).toHaveTextContent(fill('esphome.portInvalid'));
    assertMarked(document.body, ['10.0.0.6']);
    await view.user.clear(within(form).getByLabelText(fill('esphome.port')));
    const replies = [
      [{ ok: true, encrypted: true, entities: [{}, {}] }, fill('esphome.testEncryptedWithSensors', { count: 2 })],
      [{ ok: true, encrypted: false }, fill('esphome.testPlain')],
      [{ ok: false, error: 'server refused' }, 'server refused'],
      [{ ok: false, error: '' }, fill('esphome.testFailed')],
      [new Error(''), fill('esphome.testFailed')], // a refusal with no words: the page's own phrase, never an empty banner
      [new Error('timed out'), 'timed out'],
    ];
    for (const [reply, shown] of replies) {
      api.post.mockImplementation(async (path) => { if (path === '/esphome/test') { if (reply instanceof Error) throw reply; return reply; } return scanStart; });
      await view.user.click(within(form).getByRole('button', { name: fill('esphome.testConnection') }));
      await waitFor(() => expect(textOf(form.querySelector('[role="status"].error-banner, [role="status"].camera-tile__sub[style*="margin-top: 8px"]'))).toBe(shown));
      assertMarked(document.body, ['10.0.0.6', 'server refused', 'timed out']);
    }
    api.post.mockImplementation(async (path) => (path === '/esphome/test' ? never() : scanStart));
    await view.user.click(within(form).getByRole('button', { name: fill('esphome.testConnection') }));
    expect(await within(form).findByText(fill('esphome.testingConnection'))).toBeInTheDocument();
    assertMarked(document.body, ['10.0.0.6']);
  });

  test('an empty test error is the page\'s own phrase, never an empty banner (the regression)', async () => {
    // Fails on code that renders `typeof error === 'string' ? error : ...` without the fallback: '' is a string.
    const view = await showEsphome({ testReply: { ok: false, error: '' } });
    await cardMenu(view, 'Test connection');
    await waitFor(() => expect(document.querySelector('.dev-card__body .error-banner')).not.toBeNull());
    expect(textOf(document.querySelector('.dev-card__body .error-banner'))).toBe(fill('esphome.testFailed'));
  });

  test('the edit form: a stored key, the remove-key box, a prefilled device from the search, and children that did not load', async () => {
    const view = await showEsphome({ children: [{ id: 'k1', name: 'Child A' }] });
    await cardMenu(view, 'Edit');
    const edit = screen.getByRole('dialog');
    expect(within(edit).getByRole('heading', { name: fill('esphome.editDevice') })).toBeInTheDocument();
    expect(within(edit).getByPlaceholderText(fill('esphome.keepKey'))).toBeInTheDocument();
    expect(within(edit).getByLabelText(fill('esphome.removeKey'))).toBeInTheDocument();
    expect(within(edit).getByText(fill('esphome.collect'))).toBeInTheDocument();
    expect(within(edit).queryByRole('button', { name: fill('esphome.testConnection') })).toBeNull(); // an edit has no Test button
    assertMarked(document.body, ['Child A']);
    await view.user.click(within(edit).getByRole('button', { name: fill('esphome.cancel') }));
    view.unmount();
    vi.restoreAllMocks();

    // A device the search found: the form says so, and warns when the device advertises encryption.
    FOUND.esphome = [{ id: 'c1', name: 'Device Z', ip: '10.0.0.9', port: 6053, board: 'esp32', encrypted: true }];
    const found = await showEsphome({ devices: [], failChildren: true });
    await found.user.click(screen.getByRole('button', { name: fill('esphomeDiscovery.idleLabel') }));
    await found.user.click(await screen.findByRole('button', { name: /Device Z/ }));
    const prefilled = screen.getByRole('dialog');
    expect(prefilled).toHaveTextContent(fill('esphome.fromSearch'));
    expect(prefilled).toHaveTextContent(fill('esphome.encryptionCallout'));
    expect(prefilled).toHaveTextContent(fill('esphome.childHelpFailed'));
    assertMarked(document.body, ['Device Z', '10.0.0.9', 'esp32', '10.0.0.9:6053 · esp32']);
    FOUND.esphome = [];
  });

  test('delete: the question, a busy button, the server\'s refusal and the saved notice', async () => {
    const view = await showEsphome();
    await cardMenu(view, 'Delete device');
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: fill('esphome.deleteTitle') })).toBeInTheDocument();
    expect(textOf(dialog.querySelector('p'))).toBe(pin(fill('esphome.deleteHelp', { name: 'Device A', warning: fill('esphome.deleteWarning') })));
    expect(dialog.querySelector('strong')).toHaveTextContent(fill('esphome.deleteWarning'));
    assertMarked();
    api.del.mockRejectedValueOnce(new Error('cannot delete right now'));
    await view.user.click(within(dialog).getByRole('button', { name: fill('esphome.deleteButton') }));
    await within(dialog).findByText('cannot delete right now');
    assertMarked(document.body, ['cannot delete right now']);
    api.del.mockImplementationOnce(never);
    await view.user.click(within(dialog).getByRole('button', { name: fill('esphome.deleteButton') }));
    expect(await within(dialog).findByRole('button', { name: fill('esphome.deleting') })).toBeDisabled();
    assertMarked();
    view.unmount();
    vi.restoreAllMocks();

    const done = await showEsphome();
    await cardMenu(done, 'Delete device');
    await done.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: fill('esphome.deleteButton') }));
    expect(await screen.findByText(fill('esphome.deleted'))).toBeInTheDocument();
    assertMarked();
  });

  test('export: the help, the estimate, the range errors, a busy and a finished download, and the failures', async () => {
    const view = await showEsphome({ devices: [espDevice({ status: { ...espDevice().status, entity_count: 7 } })] });
    await cardMenu(view, 'Download CSV');
    const box = screen.getByRole('dialog');
    expect(within(box).getByRole('heading', { name: fill('esphome.export.title') })).toBeInTheDocument();
    expect(textOf(box.querySelector('.camera-tile__sub'))).toBe(pin(fill('esphome.export.help', { count: 31, column: 'device' })));
    expect(box.querySelector('.camera-tile__sub code')).toHaveTextContent('device');
    expect(within(box).getByLabelText(fill('esphome.export.from'))).toBeInTheDocument();
    expect(within(box).getByLabelText(fill('esphome.export.to'))).toBeInTheDocument();
    // 7 sensors for 7 days is a few MB: the size is a phrase (size.mb) with the language's decimal separator.
    expect(box).toHaveTextContent(/§ 7 days, roughly [\d,.]+ MB\./);
    assertMarked(document.body, ['7 days']);

    const from = within(box).getByLabelText(fill('esphome.export.from'));
    const to = within(box).getByLabelText(fill('esphome.export.to'));
    fireEvent.change(from, { target: { value: to.value } });
    expect(box).toHaveTextContent(fill('esphome.export.estimate', { count: 1, size: fill('esphome.export.underOneMb') }, 'one').replace(/\.$/, ''));
    assertMarked();
    fireEvent.change(from, { target: { value: '2099-01-01' } });
    expect(box).toHaveTextContent(fill('esphome.export.endBeforeStart'));
    assertMarked();
    fireEvent.change(from, { target: { value: '2020-01-01' } });
    expect(box).toHaveTextContent(fill('esphome.export.tooManyDays', { count: 31 }));
    assertMarked();
    fireEvent.change(from, { target: { value: '' } });
    expect(box).toHaveTextContent(fill('esphome.export.chooseDates'));
    assertMarked();
    fireEvent.change(from, { target: { value: to.value } });

    // A save in flight, then the finished one.
    vi.mocked(saveTextDownload).mockImplementationOnce(never);
    await view.user.click(within(box).getByRole('button', { name: fill('esphome.export.download') }));
    expect(await within(box).findByRole('button', { name: fill('esphome.export.preparing') })).toBeDisabled();
    assertMarked();
    view.unmount();
    vi.restoreAllMocks();

    for (const [saved, key] of [['Saved to your Downloads folder.', 'esphome.export.savedDownloads'], ['Shared — pick "Save to Files" to keep a copy.', 'esphome.export.shared'], ['A message only a newer app sends.', null]]) {
      const next = await showEsphome();
      vi.mocked(saveTextDownload).mockResolvedValueOnce(saved);
      await cardMenu(next, 'Download CSV');
      await next.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: fill('esphome.export.download') }));
      expect(await within(screen.getByRole('dialog')).findByRole('button', { name: fill('esphome.export.downloaded') })).toBeDisabled();
      expect(screen.getByRole('dialog')).toHaveTextContent(key ? fill(key) : saved); // a text this page does not know is the helper's own: shown as it came
      assertMarked(document.body, key ? [] : [saved]);
      next.unmount();
      vi.restoreAllMocks();
    }
    for (const [error, shown] of [
      [new Error(UPDATE_APP_MESSAGE), fill('esphome.export.updateApp')],
      [new Error("Couldn't save the file on this device."), fill('esphome.export.deviceFailed')],
      [new Error('the share sheet was closed'), 'the share sheet was closed'],
    ]) {
      const next = await showEsphome();
      vi.mocked(saveTextDownload).mockRejectedValueOnce(error);
      await cardMenu(next, 'Download CSV');
      await next.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: fill('esphome.export.download') }));
      // The dialog is already there: wait for the words the failure puts in it (#1350).
      await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent(shown));
      assertMarked(document.body, ['the share sheet was closed']);
      next.unmount();
      vi.restoreAllMocks();
    }
    // The fetch itself failing with no words.
    espApi();
    vi.spyOn(api, 'getText').mockRejectedValue(new Error(''));
    const last = open(<SettingsEsphome />);
    await ready();
    await screen.findByText('Device A');
    await cardMenu(last, 'Download CSV');
    await last.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: fill('esphome.export.download') }));
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent(fill('esphome.export.downloadFailed')));
    assertMarked();
  });

  test('the size guard words: a device with many sensors', async () => {
    for (const entityCount of [100, 200]) {
      const view = await showEsphome({ devices: [espDevice({ status: { ...espDevice().status, entity_count: entityCount } })] });
      await cardMenu(view, 'Download CSV');
      const box = screen.getByRole('dialog');
      expect(box.textContent).toMatch(new RegExp(`${M}This device has ${entityCount} entities, so 7 days could be too large to open here\\. Try up to \\d+ days?, or use the API for a longer range\\.`));
      assertMarked(document.body, ['7 days']);
      view.unmount();
      vi.restoreAllMocks();
    }
  });

  test('the retention card: loaded, a bad number, a busy save, a refusal, and a setting that did not load', async () => {
    const view = await showEsphome({ devices: [] });
    const card = document.querySelector('.esp-retention');
    expect(within(card).getByRole('heading', { name: fill('esphome.retention.heading') })).toBeInTheDocument();
    expect(card).toHaveTextContent(fill('esphome.retention.help'));
    const days = within(card).getByLabelText(fill('esphome.retention.days', { min: 1, max: 365, default: 30 }));
    await waitFor(() => expect(days).not.toBeDisabled());
    assertMarked();
    await view.user.clear(days);
    await view.user.type(days, '0');
    fireEvent.submit(card);
    expect(card).toHaveTextContent(fill('esphome.retention.invalid', { min: 1, max: 365 }));
    assertMarked();
    await view.user.clear(days);
    await view.user.type(days, '14');
    api.put.mockRejectedValueOnce(new Error('the disk is full'));
    fireEvent.submit(card);
    await within(card).findByText('the disk is full');
    assertMarked(document.body, ['the disk is full']);
    api.put.mockImplementationOnce(never);
    fireEvent.submit(card);
    expect(await within(card).findByRole('button', { name: fill('esphome.saving') })).toBeDisabled();
    view.unmount();
    vi.restoreAllMocks();

    const failed = await showEsphome({ devices: [], failSettings: true });
    await screen.findByText(fill('esphome.retention.loadFailed'));
    expect(screen.getByLabelText(fill('esphome.retention.days', { min: 1, max: 365, default: 30 }))).toBeDisabled();
    assertMarked();
    failed.unmount();
    vi.restoreAllMocks();

    const saved = await showEsphome({ devices: [] });
    await waitFor(() => expect(screen.getByLabelText(/Days to keep/)).not.toBeDisabled());
    await saved.user.click(screen.getByRole('button', { name: fill('esphome.save') }));
    expect(await screen.findByText(fill('esphome.saved'))).toBeInTheDocument();
    assertMarked();
  });

  test('ESPHome discovery card, for real: idle, found, added, limit, nothing found and a refused search', async () => {
    FOUND.esphome = [
      { id: 'c1', name: 'Device Z', ip: '10.0.0.9', port: 6053, board: 'esp32', version: '2025.1', encrypted: true },
      { id: 'c2', name: 'Device A', ip: '10.0.0.5', port: 6053, alreadyAdded: true, encrypted: false },
    ];
    const view = await showEsphome({ devices: [] });
    const card = screen.getByRole('region', { name: fill('esphomeDiscovery.title') });
    expect(within(card).getByRole('heading', { name: fill('esphomeDiscovery.title') })).toBeInTheDocument();
    expect(card).toHaveTextContent(fill('esphomeDiscovery.subtitle'));
    assertMarked();
    await view.user.click(within(card).getByRole('button', { name: fill('esphomeDiscovery.idleLabel') }));
    const results = await within(card).findByRole('list', { name: fill('esphomeDiscovery.resultsLabel') });
    expect(results).toHaveTextContent(fill('esphomeDiscovery.encrypted'));
    expect(results).toHaveTextContent(fill('discovery.added'));
    assertMarked(document.body, ['Device Z', '10.0.0.9:6053 · esp32', '2025.1', '10.0.0.5:6053']);
    view.unmount();
    vi.restoreAllMocks();

    // At the limit the rows stay visible and unpickable, and the card says why.
    const eight = Array.from({ length: 8 }, (_, index) => espDevice({ id: index + 1, name: `Device ${index + 1}` }));
    const full = await showEsphome({ devices: eight });
    await full.user.click(screen.getByRole('button', { name: fill('esphomeDiscovery.idleLabel') }));
    await screen.findByRole('list', { name: fill('esphomeDiscovery.resultsLabel') });
    expect(screen.getByRole('list', { name: fill('esphomeDiscovery.resultsLabel') })).toHaveTextContent(fill('discovery.notAdded'));
    expect(screen.getByText(fill('esphomeDiscovery.limitNote'))).toBeInTheDocument();
    assertMarked(document.body, [...eight.map((d) => d.name), 'Device Z', '10.0.0.9:6053 · esp32', '2025.1', '10.0.0.5:6053']);
    full.unmount();
    vi.restoreAllMocks();

    // Nothing found: the help paragraph and the manual add, which opens the form.
    FOUND.esphome = [];
    const none = await showEsphome({ devices: [] });
    await none.user.click(screen.getByRole('button', { name: fill('esphomeDiscovery.idleLabel') }));
    expect(await screen.findByText(fill('esphomeDiscovery.help'))).toBeInTheDocument();
    assertMarked();
    expect(document.querySelector('.find-card__manual')).toHaveTextContent(fill('esphomeDiscovery.manualLabel'));
    await none.user.click(document.querySelector('.find-card__manual'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await none.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: fill('esphome.cancel') }));
    none.unmount();
    vi.restoreAllMocks();

    // A refused search shows the server's own words (phase 4) with the card's own "Search again".
    espApi({ devices: [] });
    api.post.mockRejectedValue(new Error('Too many device searches. Try again in a minute.'));
    const refused = open(<SettingsEsphome />);
    await ready();
    await refused.user.click(await screen.findByRole('button', { name: fill('esphomeDiscovery.idleLabel') }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many device searches. Try again in a minute.');
    expect(screen.getByRole('button', { name: fill('discovery.searchAgain') })).toBeInTheDocument();
    assertMarked(document.body, ['Too many device searches. Try again in a minute.']);
  });

  test('the discovery card says what it is looking for with its own noun, not one cut out of the label', async () => {
    // A language whose noun is not the label with " found" removed: the card must use the noun it was given.
    const french = {
      ...words,
      'esphomeDiscovery.noun': 'appareils',
      'esphomeDiscovery.resultsLabel': 'Appareils trouvés',
      'discovery.lookingFor': 'Recherche de {noun}',
    };
    espApi({ devices: [] });
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/esphome/devices') return [];
      if (String(path).startsWith('/esphome/discover/')) return { done: false, candidates: [] };
      return { retention_days: 30 };
    });
    const view = open(<SettingsEsphome />, {}, files(french));
    await ready();
    await view.user.click(await screen.findByRole('button', { name: fill('esphomeDiscovery.idleLabel') }));
    expect(await screen.findByText('Recherche de appareils')).toBeInTheDocument();
  });
});

describe('#1282 phase 2f-2: ★ MQTT page, every state', () => {
  const mqttApi = ({ config = { mqtt_enabled: false, mqtt_host: '', mqtt_tls: false }, status = { enabled: false, connected: false }, put = {} } = {}) => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (String(path).startsWith('/settings/mqtt/discover/')) return { done: true, candidates: FOUND.mqtt };
      return String(path).endsWith('/status') ? status : config;
    });
    vi.spyOn(api, 'post').mockResolvedValue(scanStart);
    vi.spyOn(api, 'put').mockImplementation(async () => { if (put instanceof Error) throw put; return put; });
  };
  const showMqtt = async (options, source) => {
    mqttApi(options);
    const view = open(<SettingsMqtt />, {}, source);
    await ready();
    await tick();
    return view;
  };

  test('the page: intro, broker form, placeholders and every field label', async () => {
    await showMqtt();
    expect(document.querySelector('.page-intro')).toHaveTextContent(fill('mqtt.intro'));
    expect(screen.getByRole('heading', { name: fill('mqtt.broker') })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: fill('mqtt.enable') })).toBeInTheDocument();
    expect(screen.getByLabelText(fill('mqtt.host'))).toHaveAttribute('placeholder', fill('mqtt.hostPlaceholder'));
    for (const key of ['mqtt.port', 'mqtt.username', 'mqtt.password']) expect(screen.getByLabelText(fill(key))).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: fill('mqtt.useTls') })).toBeInTheDocument();
    expect(document.body).toHaveTextContent(fill('mqtt.tlsHelp'));
    expect(screen.getByRole('button', { name: fill('mqtt.saveChanges') })).toBeInTheDocument();
    assertMarked();
  });

  test('TLS on: the verify switch, the certificate box and its help, a refusal beside the box, and a stored password', async () => {
    const view = await showMqtt({ config: { mqtt_enabled: true, mqtt_host: '10.0.0.5', mqtt_tls: true, mqtt_password_set: true }, status: { enabled: true, connected: true, tls: true } });
    await waitFor(() => expect(screen.getByLabelText(fill('mqtt.host'))).toHaveValue('10.0.0.5'));
    expect(screen.getByPlaceholderText(fill('mqtt.keepPassword'))).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: fill('mqtt.verifyCertificate') })).toBeInTheDocument();
    expect(document.body).toHaveTextContent(fill('mqtt.verifyHelp'));
    expect(screen.getByLabelText(fill('mqtt.caCertificate'))).toBeInTheDocument();
    expect(document.querySelector('#mqtt-tls-ca-help')).toHaveTextContent(fill('mqtt.caHelp'));
    expect(document.body).toHaveTextContent(fill('mqtt.connectedTls'));
    assertMarked();
    const error = Object.assign(new Error('That is not a certificate.'), { data: { field: 'mqtt_tls_ca' } });
    api.put.mockRejectedValueOnce(error);
    await view.user.click(screen.getByRole('button', { name: fill('mqtt.saveChanges') }));
    await within(document.querySelector('.field:has(#mqtt-tls-ca)')).findByText('That is not a certificate.');
    assertMarked(document.body, ['That is not a certificate.']);
  });

  test('every connection line, the saved banner, a busy save and a refused save', async () => {
    for (const [status, shown] of [
      [{ enabled: true, connected: false, error: 'connection refused' }, fill('mqtt.notConnected', { reason: 'connection refused' })],
      [{ enabled: true, connected: true, tls: false }, fill('mqtt.connected')],
      [{ enabled: true, connected: true, tls: true }, fill('mqtt.connectedTls')],
    ]) {
      const view = await showMqtt({ config: { mqtt_enabled: true, mqtt_host: '10.0.0.5' }, status });
      expect(document.body).toHaveTextContent(shown);
      assertMarked(document.body, ['connection refused']);
      view.unmount();
      vi.restoreAllMocks();
    }
    const view = await showMqtt();
    await view.user.click(screen.getByRole('button', { name: fill('mqtt.saveChanges') }));
    expect(await screen.findByText(fill('mqtt.saved'))).toBeInTheDocument();
    assertMarked();
    api.put.mockRejectedValueOnce(new Error('the broker address is not valid'));
    await view.user.click(screen.getByRole('button', { name: fill('mqtt.saveChanges') }));
    expect(await screen.findByText('the broker address is not valid')).toBeInTheDocument();
    assertMarked(document.body, ['the broker address is not valid']);
    api.put.mockImplementationOnce(never);
    await view.user.click(screen.getByRole('button', { name: fill('mqtt.saveChanges') }));
    expect(await screen.findByRole('button', { name: fill('mqtt.saving') })).toBeDisabled();
    assertMarked();
  });

  test('unsaved changes: the notice with our note, and the one for a draft that came back', async () => {
    const view = await showMqtt();
    await view.user.type(screen.getByLabelText(fill('mqtt.host')), '10.0.0.6');
    const notice = await screen.findByText('Unsaved changes.');
    expect(notice.closest('[role="status"]')).toHaveTextContent(fill('mqtt.draftNotice'));
    assertMarked(document.body, ['10.0.0.6']);
    view.unmount();
    vi.restoreAllMocks();
    saveDraft(draftKey(FR_ADMIN.id, 'settings:mqtt'), { mqtt_host: '10.0.0.6' }, ['mqtt_host']);
    await showMqtt();
    expect(await screen.findByText('Unsaved changes restored.')).toBeInTheDocument();
    expect(screen.getByText('Unsaved changes restored.').closest('[role="status"]')).toHaveTextContent(fill('mqtt.draftNotice'));
    assertMarked(document.body, ['10.0.0.6']);
  });

  test('the broker search, for real: found, and each hint after a pick, with exactly one space between sentences', async () => {
    FOUND.mqtt = [
      { id: 'b1', name: 'Broker One', ip: '10.0.0.5', port: 1883, tls: false },
      { id: 'b2', name: 'Broker Two', ip: '10.0.0.9', port: 8883, tls: true, needsLogin: true, open: false },
      { id: 'b3', name: 'Broker Three', ip: '10.0.0.6', port: 1883, tls: false, open: true, alreadySet: false },
      { id: 'b4', name: 'Broker Four', ip: '203.0.113.7', port: 8883, tls: true, needsLogin: true, open: true },
      { id: 'b5', name: 'Broker Five', ip: '203.0.113.8', port: 1883, tls: false, alreadySet: true },
    ];
    const view = await showMqtt();
    const card = screen.getByRole('region', { name: fill('mqttDiscovery.title') });
    expect(card).toHaveTextContent(fill('mqttDiscovery.subtitle'));
    assertMarked();
    await view.user.click(within(card).getByRole('button', { name: fill('mqttDiscovery.idleLabel') }));
    const list = await within(card).findByRole('list', { name: fill('mqttDiscovery.resultsLabel') });
    expect(list).toHaveTextContent(fill('mqttDiscovery.needsLogin'));
    expect(list).toHaveTextContent(fill('mqttDiscovery.noLogin'));
    expect(list).toHaveTextContent(fill('discovery.added'));
    const names = ['Broker One', 'Broker Two', 'Broker Three', 'Broker Four', 'Broker Five'];
    const data = [...names, '10.0.0.5:1883', '10.0.0.9:8883 · TLS', '10.0.0.6:1883', '203.0.113.7:8883 · TLS', '203.0.113.8:1883', '10.0.0.9', '10.0.0.6', '203.0.113.7', '203.0.113.8'];
    assertMarked(document.body, data);

    const hint = () => document.querySelector('.page-intro[role="status"]');
    const pick = async (name) => { await view.user.click(within(list).getByRole('button', { name: new RegExp(name) })); return hint(); };
    expect(textOf(await pick('Broker One'))).toBe(pin(fill('mqtt.picked', { host: '10.0.0.5', port: 1883 })));
    expect(textOf(await pick('Broker Two'))).toBe(pin(`${fill('mqtt.pickedTls', { host: '10.0.0.9', port: 8883 })} ${fill('mqtt.pickedLogin')} ${fill('mqtt.pickedCertificate')}`));
    expect(textOf(await pick('Broker Three'))).toBe(pin(`${fill('mqtt.picked', { host: '10.0.0.6', port: 1883 })} ${fill('mqtt.pickedOpen')}`));
    expect(textOf(await pick('Broker Four'))).toBe(pin(`${fill('mqtt.pickedTls', { host: '203.0.113.7', port: 8883 })} ${fill('mqtt.pickedLogin')} ${fill('mqtt.pickedOpen')} ${fill('mqtt.pickedCertificate')}`));
    assertMarked(document.body, data);
    // The hint goes when the host box no longer holds what was picked.
    await view.user.type(screen.getByLabelText(fill('mqtt.host')), 'x');
    expect(hint()).toBeNull();
    FOUND.mqtt = [];
  });

  test('the broker search with nothing found shows its help, and the noun it is given', async () => {
    FOUND.mqtt = [];
    const french = { ...words, 'mqttDiscovery.noun': 'courtiers', 'mqttDiscovery.resultsLabel': 'Courtiers trouvés', 'discovery.lookingFor': 'Recherche de {noun}' };
    const view = await showMqtt({}, files(french));
    await view.user.click(screen.getByRole('button', { name: fill('mqttDiscovery.idleLabel') }));
    expect(await screen.findByText(fill('mqttDiscovery.help'))).toBeInTheDocument();
    view.unmount();
    vi.restoreAllMocks();
    const searching = await showMqtt({}, files(french));
    api.get.mockImplementation(async (path) => (String(path).startsWith('/settings/mqtt/discover/') ? { done: false, candidates: [] } : { mqtt_enabled: false }));
    await searching.user.click(screen.getByRole('button', { name: fill('mqttDiscovery.idleLabel') }));
    expect(await screen.findByText('Recherche de courtiers')).toBeInTheDocument();
  });
});

describe('#1282 phase 2f-2: ★ room climate page, every state', () => {
  test('the MQTT topic mode: the help with its two code words, the placeholder, and a save', async () => {
    let state = climate();
    vi.spyOn(api, 'get').mockImplementation(async () => state);
    vi.spyOn(api, 'put').mockImplementation(async (_path, body) => { state = { ...state, ...body }; return {}; });
    const view = openClimate();
    await ready();
    const source = await screen.findByLabelText(fill('roomClimate.source'));
    expect(screen.getByRole('region', { name: fill('roomClimate.sourceAria') })).toHaveTextContent(fill('roomClimate.sourceHelp'));
    expect(screen.getByRole('heading', { name: fill('roomClimate.sourceHeading') })).toBeInTheDocument();
    expect(screen.getByLabelText(fill('roomClimate.topicLabel'))).toHaveAttribute('placeholder', fill('roomClimate.topicPlaceholder'));
    const help = document.querySelector('.room-climate__topic .room-climate__note');
    expect(textOf(help)).toBe(pin(fill('roomClimate.topicHelp', { temperature: 'temperature', humidity: 'humidity' })));
    expect(help.querySelectorAll('code')).toHaveLength(2);
    expect(within(source).getByRole('option', { name: fill('roomClimate.mqttTopic') })).toBeInTheDocument();
    expect(within(source).getByRole('option', { name: fill('roomClimate.esphomeSensors') })).toBeInTheDocument();
    expect(within(source).getByRole('option', { name: fill('roomClimate.off') })).toBeInTheDocument();
    assertMarked(document.body, ['zigbee/room']);
    await view.user.type(screen.getByLabelText(fill('roomClimate.topicLabel')), 'x');
    await view.user.click(screen.getByRole('button', { name: fill('roomClimate.saveTopic') }));
    expect(await screen.findByText(fill('roomClimate.saved'))).toBeInTheDocument();
    assertMarked(document.body, ['zigbee/roomx', 'zigbee/room']);
    view.unmount();
    vi.restoreAllMocks();

    // A camera with no topic says so in the choice itself.
    vi.spyOn(api, 'get').mockResolvedValue(climate({ has_mqtt_topic: false, mqtt_topic: null }));
    openClimate();
    await ready();
    expect(await screen.findByRole('option', { name: fill('roomClimate.mqttTopicNone') })).toBeInTheDocument();
    assertMarked();
  });

  test('the ESPHome mode: both pickers, every sensor status, a vanished choice, the Nightlight Camera override', async () => {
    const cases = [
      climate({ temperature_entity: 7, humidity_entity: 8, status: { temperature: 'ok', humidity: 'ok' }, now: { temperature: 22, humidity: 45 } }),
      climate({ temperature_entity: 7, humidity_entity: 8, status: { temperature: 'waiting', humidity: 'missing' }, overridden_by_nightlight_camera: true }),
      climate({ temperature_entity: 77, humidity_entity: 88, status: { temperature: 'missing', humidity: 'waiting' } }),
    ];
    for (const info of cases) {
      vi.spyOn(api, 'get').mockResolvedValue(info);
      const view = openClimate();
      await ready();
      await screen.findByLabelText(fill('roomClimate.temperatureSensor'));
      expect(screen.getByLabelText(fill('roomClimate.humiditySensor'))).toBeInTheDocument();
      const [temp, hum] = info.status.temperature === 'ok' ? [fill('roomClimate.reporting', { reading: '22,0°C' }), fill('roomClimate.reporting', { reading: '45%' })]
        : [info.status.temperature === 'waiting' ? fill('roomClimate.waiting') : fill('roomClimate.missing'), info.status.humidity === 'waiting' ? fill('roomClimate.waiting') : fill('roomClimate.missing')];
      expect(document.body).toHaveTextContent(temp);
      expect(document.body).toHaveTextContent(hum);
      expect(document.body).toHaveTextContent(fill('roomClimate.sensorWarning'));
      if (info.overridden_by_nightlight_camera) expect(document.body).toHaveTextContent(fill('roomClimate.overridden'));
      if (info.temperature_entity === 77) expect(screen.getAllByRole('option', { name: fill('roomClimate.gone') })).toHaveLength(2);
      else expect(screen.getByRole('option', { name: /Room temp · Device A \(22 °C\)/ })).toBeInTheDocument();
      assertMarked(document.body, ['Room temp · Device A (22 °C)', 'Humidity · Device A (45 %)']);
      view.unmount();
      vi.restoreAllMocks();
    }
    // The choices a person can make when nothing is chosen yet, and a sensor with no name of its own.
    vi.spyOn(api, 'get').mockResolvedValue(climate({ temperature_entity: 7, candidates: { temperature: [{ id: 7, name: '', device: 'Device A', value: 22.4, unit: '°C' }], humidity: [] } }));
    openClimate();
    await ready();
    expect(await screen.findByRole('option', { name: fill('roomClimate.chooseSensor') })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: fill('roomClimate.none') })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: new RegExp(`${fill('roomClimate.sensor')} · Device A`) })).toBeInTheDocument();
    assertMarked(document.body, []);
  });

  test('no sensors found: the device class the YAML needs stays the English word, in both languages\' words', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(climate({ candidates: { temperature: [], humidity: [] }, has_mqtt_topic: false }));
    const view = openClimate();
    await ready();
    await view.user.selectOptions(await screen.findByLabelText(fill('roomClimate.source')), 'esphome');
    const notes = await screen.findAllByText(new RegExp(`${M}No ESPHome`));
    expect(notes).toHaveLength(2);
    expect(textOf(notes[0])).toBe(fill('roomClimate.noSensors', { kind: fill('roomClimate.temperature'), deviceClass: 'temperature', unit: fill('roomClimate.temperatureUnits') }));
    expect(textOf(notes[1])).toBe(fill('roomClimate.noSensors', { kind: fill('roomClimate.humidity'), deviceClass: 'humidity', unit: '%' }));
    assertMarked();
    view.unmount();
    vi.restoreAllMocks();

    // A language that words the sensor kind differently: only `{kind}` follows it; ESPHome's own YAML word does not.
    const french = {
      ...words,
      'roomClimate.temperature': 'température', 'roomClimate.humidity': 'humidité', 'roomClimate.temperatureUnits': '°C ou °F',
      'roomClimate.noSensors': 'Aucun capteur {kind}. Classe {deviceClass}. Unité {unit}.',
    };
    vi.spyOn(api, 'get').mockResolvedValue(climate({ candidates: { temperature: [], humidity: [] } }));
    const next = openClimate({}, files(french));
    await ready();
    await next.user.selectOptions(await screen.findByLabelText(fill('roomClimate.source')), 'esphome');
    expect(await screen.findByText('Aucun capteur température. Classe temperature. Unité °C ou °F.')).toBeInTheDocument();
    expect(screen.getByText('Aucun capteur humidité. Classe humidity. Unité %.')).toBeInTheDocument();
  });

  test('the Off mode, the save states and the refresh failure', async () => {
    let state = climate({ off: true });
    vi.spyOn(api, 'get').mockImplementation(async () => state);
    vi.spyOn(api, 'put').mockImplementation(async (_path, body) => { state = { ...state, ...body }; return {}; });
    const view = openClimate();
    await ready();
    await screen.findByLabelText(fill('roomClimate.source'));
    expect(document.body).toHaveTextContent(fill('roomClimate.offHelp'));
    assertMarked();
    // Busy, then saved.
    api.put.mockImplementationOnce(never);
    await view.user.selectOptions(screen.getByLabelText(fill('roomClimate.source')), 'mqtt');
    expect(await screen.findByText(fill('roomClimate.saving'))).toBeInTheDocument();
    assertMarked();
    view.unmount();
    vi.restoreAllMocks();

    // A refused save shows the server's words with our lead-in; with no words, only the lead-in.
    for (const [error, shown] of [[new Error('server refused'), fill('roomClimate.notSaved', { reason: 'server refused' })], [new Error(''), fill('roomClimate.notSaved')]]) {
      vi.spyOn(api, 'get').mockResolvedValue(climate());
      vi.spyOn(api, 'put').mockRejectedValue(error);
      const next = openClimate();
      await ready();
      await next.user.selectOptions(await screen.findByLabelText(fill('roomClimate.source')), 'off');
      expect((await screen.findByRole('alert')).textContent.trim()).toBe(shown.trim());
      assertMarked(document.body, ['server refused']);
      next.unmount();
      vi.restoreAllMocks();
    }
    // A read that fails after the page was showing keeps it, and says so.
    const get = vi.spyOn(api, 'get').mockResolvedValue(climate());
    vi.spyOn(api, 'put').mockResolvedValue({});
    const last = openClimate();
    await ready();
    await screen.findByLabelText(fill('roomClimate.source'));
    get.mockRejectedValue('offline');
    await last.user.selectOptions(screen.getByLabelText(fill('roomClimate.source')), 'off');
    expect(await screen.findByRole('alert')).toHaveTextContent(fill('roomClimate.refreshFailed'));
    assertMarked();
  });

  test('loading, and the shared "couldn\'t load" notice, which keeps its English noun with its English sentence', async () => {
    vi.spyOn(api, 'get').mockImplementation(() => never());
    let view = openClimate();
    await ready();
    expect(await screen.findByText(fill('roomClimate.loading'))).toBeInTheDocument();
    assertMarked();
    view.unmount();
    vi.restoreAllMocks();
    // LoadFailed is a shared part (phase 2g): the whole line stays English, noun included, so it is never half translated.
    // Rejected with a plain string, as the page's own earlier test did: an Error object here is drawn as a React child by the shared
    // LoadFailed (a pre-existing fault in the page, outside this change: see the report).
    vi.spyOn(api, 'get').mockRejectedValue('offline');
    view = openClimate();
    await ready();
    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent("Couldn’t load this camera's room climate");
    expect(notice.textContent).not.toContain(M);
    // The page's own header is not a shared part: its title is translated even while the notice under it stays English.
    expect(document.querySelector('header')).toHaveTextContent(fill('roomClimate.title'));
    view.unmount();
    vi.restoreAllMocks();
    vi.spyOn(api, 'get').mockResolvedValue(climate());
    open(climatePage, { route: '/cameras/cam-1/climate', cameras: [], camerasLoaded: false, error: 'offline' });
    await ready();
    const camerasNotice = await screen.findByRole('alert');
    expect(camerasNotice).toHaveTextContent("Couldn’t load this camera");
    expect(camerasNotice.textContent).not.toContain(M);
    expect(document.querySelector('header')).toHaveTextContent(fill('roomClimate.title'));
  });
});

describe('#1282 phase 2f-2: ★ remote access page, every state', () => {
  // Each state of the page: the network guidance, the 5 checklist rows, the test outcome. `texts` are phrases that must be shown.
  const hostsOk = [{ host: 'example.org', kind: 'name', addresses: ['203.0.113.7'], error: null, behind_cloudflare: false }];
  const CASES = [
    ['home, nothing set, STUN off', { setup: remote({ client: { network: 'home' }, public_host_set: false, public_hosts: [], stun: { enabled: false } }), cameras: [] },
      ['remoteAccess.network.home', 'remoteAccess.check.noPublicHost', 'remoteAccess.check.setPublicHost', 'remoteAccess.check.httpHome', 'remoteAccess.check.startThenTest', 'remoteAccess.noCamera', 'remoteAccess.notSet']],
    ['a VPN', { setup: remote({ client: { network: 'vpn' } }) }, ['remoteAccess.network.vpn', 'remoteAccess.check.runTest', 'remoteAccess.check.httpHome']],
    ['unknown network', { setup: remote({ client: { network: 'unknown' } }) }, ['remoteAccess.network.unknown']],
    ['over Tailscale', { setup: remote({ client: { network: 'vpn', via: 'tailscale' } }) }, ['remoteAccess.viaTailscale']],
    ['an untrusted proxy and a name that is not found', { setup: remote({ client: { network: 'unknown', via: 'proxy' }, public_hosts: [{ host: 'example.org', kind: 'name', addresses: [], error: 'not_found' }] }) },
      ['remoteAccess.check.untrustedProxy', 'remoteAccess.docs']],
    ['a Cloudflare proxy, a host that is an IP, and an unsupported browser', { setup: remote({ public_hosts: [{ host: 'example.org', kind: 'ip', addresses: ['203.0.113.7'], error: null, behind_cloudflare: true }] }), result: { outcome: 'unsupported' } },
      ['remoteAccess.check.cloudflareProxy', 'remoteAccess.test.unsupported']],
    ['a host with no addresses', { setup: remote({ public_hosts: [{ host: 'example.org', kind: 'name', addresses: [], error: null, behind_cloudflare: null }] }) }, ['remoteAccess.host.noAddresses', 'remoteAccess.check.cloudflareUnknown']],
    ['a lookup that timed out', { setup: remote({ public_hosts: [{ host: 'example.org', kind: 'name', addresses: [], error: 'timeout' }] }) }, ['remoteAccess.host.error', 'remoteAccess.dns.timeout']],
    ['a lookup that failed', { setup: remote({ public_hosts: [{ host: 'example.org', kind: 'name', addresses: [], error: 'failed' }] }) }, ['remoteAccess.host.error', 'remoteAccess.dns.failed']],
    ['a lookup error the page does not know', { setup: remote({ public_hosts: [{ host: 'example.org', kind: 'name', addresses: [], error: 'something_new' }] }) }, ['remoteAccess.host.error', 'remoteAccess.dns.failed']],
    ['two hosts, only one checked', { setup: remote({ public_host_count: 2, public_hosts: hostsOk }) }, ['remoteAccess.check.hostsCapped']],
    ['three hosts, two checked', { setup: remote({ public_host_count: 3, public_hosts: [...hostsOk, { host: 'second.example', kind: 'name', addresses: ['203.0.113.8'], error: null, behind_cloudflare: false }] }) }, ['remoteAccess.check.hostsCapped']],
    ['two hosts that both resolve', { setup: remote({ public_hosts: [...hostsOk, { host: 'second.example', kind: 'name', addresses: ['203.0.113.8'], error: null, behind_cloudflare: false }] }) }, ['remoteAccess.check.hostsResolve', 'remoteAccess.check.cloudflareClear']],
    ['one host that resolves', { setup: remote() }, ['remoteAccess.check.hostResolves', 'remoteAccess.check.cloudflareClear', 'remoteAccess.check.noUntrustedProxy']],
    ['a test that connected over UDP from outside', { result: { outcome: 'connected', protocol: 'udp' } }, ['remoteAccess.test.remoteWorks', 'remoteAccess.check.udpWorks']],
    ['a test that connected but did not say how', { result: { outcome: 'connected' } }, ['remoteAccess.test.notUdp', 'remoteAccess.check.udpUnknown']],
    ['a test that connected over TCP', { result: { outcome: 'connected', protocol: 'tcp' } }, ['remoteAccess.test.notUdp', 'remoteAccess.check.udpFailed']],
    ['a test that failed from outside', { result: { outcome: 'failed' } }, ['remoteAccess.test.failedRemote', 'remoteAccess.setupGuide', 'remoteAccess.check.udpFailed']],
    ['a test that failed at home', { setup: remote({ client: { network: 'home' } }), result: { outcome: 'failed' } }, ['remoteAccess.test.failed']],
    ['a test that connected at home', { setup: remote({ client: { network: 'home' } }), result: { outcome: 'connected', protocol: 'udp' } }, ['remoteAccess.test.notRemote']],
    // Round-2 review: no advertised address ("None") was never rendered, and the Tailscale / timeout failure branches of testMessage never ran.
    ['no advertised address', { setup: remote({ advertised_hosts: [] }) }, ['remoteAccess.none']],
    ['a test that failed over Tailscale', { setup: remote({ client: { network: 'remote', via: 'tailscale' } }), result: { outcome: 'failed' } }, ['remoteAccess.test.failed']],
    ['a test that timed out from outside', { result: { outcome: 'timeout' } }, ['remoteAccess.test.failedRemote', 'remoteAccess.setupGuide']],
    ['a test over Tailscale', { setup: remote({ client: { network: 'remote', via: 'tailscale' } }), result: { outcome: 'connected', protocol: 'udp' } }, ['remoteAccess.test.tailscaleWorks']],
  ];
  test.each(CASES)('%s', async (_name, options, keys) => {
    await showRemote(options);
    const advanced = document.querySelector('.remote-advanced');
    // The keys' phrases may hold {params}: compare against the page with each param part cut out.
    for (const key of keys) {
      const phrase = ENGLISH[key];
      const first = (typeof phrase === 'string' ? phrase : phrase.other).split(/\{\w+\}/).filter((part) => part.trim()).sort((a, b) => b.length - a.length)[0];
      expect(advanced.textContent, key).toContain(first.trim());
      expect(advanced.textContent, key).toContain(M);
    }
    assertMarked(document.body, [ORIGIN, '203.0.113.7', 'example.org']);
  });

  test('the whole page text, pinned: network sentence, ports, hosts, the proxy line with its docs link and the STUN notice', async () => {
    await showRemote({ setup: remote({ client: { network: 'unknown', via: 'proxy' } }) });
    const advanced = document.querySelector('.remote-advanced');
    const paragraphs = [...advanced.querySelectorAll('p.about-card__text')];
    const byText = (start) => paragraphs.find((p) => p.textContent.startsWith(start));
    expect(textOf(byText(`${M}Nightlight received`))).toBe(pin(fill('remoteAccess.viaProxy', { docs: fill('remoteAccess.docs') })));
    expect(byText(`${M}Nightlight received`).querySelector('a')).toHaveTextContent(fill('remoteAccess.docs'));
    expect(textOf(byText(fill('remoteAccess.openedAt')))).toBe(`${fill('remoteAccess.openedAt')}${ORIGIN}`);
    expect(textOf(byText(`${M}${M}App port:`))).toBe(pin(fill('remoteAccess.appPort', { label: fill('remoteAccess.appPortLabel'), port: 4000 })));
    expect(textOf(byText(`${M}${M}UDP video port:`))).toBe(pin(fill('remoteAccess.udpPort', { label: fill('remoteAccess.udpPortLabel'), port: 8189 })));
    const proxy = byText(fill('remoteAccess.trustedProxies'));
    expect(textOf(proxy)).toBe(pin(`${fill('remoteAccess.trustedProxies')} ${fill('remoteAccess.trustedProxyLine', { proxy: 'loopback', loopback: ` ${fill('remoteAccess.loopback')}`, docs: fill('remoteAccess.docs') })}`));
    expect(proxy.querySelector('strong')).toHaveTextContent(fill('remoteAccess.trustedProxies'));
    expect(proxy.querySelector('a')).toHaveTextContent(fill('remoteAccess.docs'));
    expect(textOf(byText(fill('remoteAccess.advertisedAddresses')))).toBe(`${fill('remoteAccess.advertisedAddresses')} 203.0.113.7`);
    expect(textOf(byText(fill('remoteAccess.stunLabel')))).toBe(`${fill('remoteAccess.stunLabel')} ${fill('remoteAccess.on')}`);
    expect(textOf(byText(`${M}A STUN server`))).toBe(pin(fill('remoteAccess.stunNotice', { docs: fill('remoteAccess.docs') })));
    expect(byText(`${M}A STUN server`).querySelector('a')).toHaveAttribute('href', expect.stringContaining('stun_servers'));
    expect(textOf(byText(`${M}Keep the raw app port`))).toBe(pin(fill('remoteAccess.keepPortPrivate', { guide: fill('remoteAccess.setupGuide') })));
    expect(textOf(byText(fill('remoteAccess.compatibility')))).toBe(fill('remoteAccess.compatibility'));
    expect(advanced).toHaveTextContent(fill('remoteAccess.publicHosts'));
    expect(advanced).toHaveTextContent(fill('remoteAccess.yourSetup'));
    expect(advanced).toHaveTextContent(fill('remoteAccess.checklist'));
    expect(advanced).toHaveTextContent(fill('remoteAccess.testTitle'));
    expect(advanced).toHaveTextContent(fill('remoteAccess.testNotice'));
    // Each checklist row: a status badge, its label in bold with a colon, and its sentence.
    const rows = [...advanced.querySelectorAll('#remote-checklist-title ~ ul li, section:has(#remote-checklist-title) ul li')];
    expect(rows).toHaveLength(5);
    for (const [index, key] of ['https', 'publicHost', 'cloudflare', 'udp', 'proxy'].entries()) expect(rows[index].querySelector('strong').textContent).toBe(fill(`remoteAccess.label.${key}`));
    for (const key of ['remoteAccess.badge.ok', 'remoteAccess.badge.check', 'remoteAccess.badge.unchecked']) expect(advanced).toHaveTextContent(fill(key));
    assertMarked(document.body, [ORIGIN, '4000', '8189', '203.0.113.7', 'example.org', 'loopback']);
  });

  test('the badge words for where the person is, and the hosts line when nothing is set', async () => {
    for (const [network, via, word] of [['home', null, fill('remoteAccess.home')], ['remote', null, fill('remoteAccess.outsideHome')], ['unknown', null, fill('remoteAccess.unknown')], ['vpn', null, 'VPN'], ['vpn', 'tailscale', 'Tailscale']]) {
      const view = await showRemote({ setup: remote({ client: { network, via: via ?? undefined } }) });
      expect(document.querySelector('.about-card__heading .status-badge')).toHaveTextContent(word);
      assertMarked(document.body, [ORIGIN, '203.0.113.7', 'example.org']);
      view.unmount();
      vi.restoreAllMocks();
    }
  });

  test('loading, a load that failed with its retry, no camera, a busy test, and the Tailscale card staying out of it', async () => {
    vi.spyOn(api, 'get').mockImplementation(() => never());
    let view = open(<SettingsRemoteAccess />, { cameras: [camera] });
    await ready();
    expect(await screen.findByText(fill('remoteAccess.loading'))).toBeInTheDocument();
    assertMarked();
    view.unmount();
    vi.restoreAllMocks();

    vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'));
    view = open(<SettingsRemoteAccess />, { cameras: [camera] });
    await ready();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(fill('remoteAccess.loadFailed'));
    expect(within(alert).getByRole('button', { name: fill('remoteAccess.retry') })).toBeInTheDocument();
    assertMarked();
    view.unmount();
    vi.restoreAllMocks();

    view = await showRemote({ cameras: [] });
    expect(screen.getByRole('button', { name: fill('remoteAccess.testButton') })).toBeDisabled();
    expect(document.body).toHaveTextContent(fill('remoteAccess.noCamera'));
    assertMarked(document.body, [ORIGIN, '203.0.113.7', 'example.org']);
    view.unmount();
    vi.restoreAllMocks();

    vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(path === '/remote-access' ? remote() : {}));
    vi.mocked(probeLowLatency).mockImplementation(() => never());
    const busy = open(<SettingsRemoteAccess />, { cameras: [camera] });
    await ready();
    fireEvent.click(await screen.findByText(fill('remoteAccess.advanced')));
    await busy.user.click(screen.getByRole('button', { name: fill('remoteAccess.testButton') }));
    expect(await screen.findByRole('button', { name: fill('remoteAccess.testing') })).toBeDisabled();
    assertMarked(document.body, [ORIGIN, '203.0.113.7', 'example.org']);
  });

  test('a docs link and a bold label keep their part when a translation puts the words in another order', async () => {
    const reordered = { ...words, 'remoteAccess.trustedProxyLine': '({docs}){loopback}{proxy}', 'remoteAccess.viaProxy': '({docs}) Une adresse transmise.' };
    await showRemote({ setup: remote({ client: { network: 'unknown', via: 'proxy' } }), gateFiles: files(reordered) });
    const advanced = document.querySelector('.remote-advanced');
    const line = [...advanced.querySelectorAll('p.about-card__text')].find((p) => p.textContent.includes('TRUST_PROXY'));
    expect(line.querySelector('strong')).toHaveTextContent(fill('remoteAccess.trustedProxies'));
    expect(line.querySelector('a')).toHaveTextContent(fill('remoteAccess.docs'));
    expect(line.querySelector('a').getAttribute('href')).toContain('trust_proxy');
    expect(line.querySelectorAll('strong')).toHaveLength(1);
    expect(line.querySelectorAll('a')).toHaveLength(1);
    // The loopback note keeps its own space whatever the phrase around it says.
    expect(line.textContent).toContain(`(${fill('remoteAccess.docs')}) ${fill('remoteAccess.loopback')}`);
  });
});

describe('#1282 phase 2f-2: late words, the shared helpers and the fallback', () => {
  test('a validation message set before the language arrives re-translates', async () => {
    espApi({ devices: [] });
    const gate = gated();
    const view = open(<SettingsEsphome />, {}, gate.files);
    await screen.findByText('No devices yet. Search above, or add one by IP address.');
    await view.user.click(screen.getAllByRole('button', { name: 'Add by IP address' })[0]);
    await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Give the device a name.');
    await settle(gate);
    expect(screen.getByRole('dialog')).toHaveTextContent(fill('esphome.nameRequired'));
  });

  test('the form\'s test result (a kept key) re-translates', async () => {
    espApi({ devices: [] });
    const gate = gated();
    const view = open(<SettingsEsphome />, {}, gate.files);
    await screen.findByText('No devices yet. Search above, or add one by IP address.');
    await view.user.click(screen.getAllByRole('button', { name: 'Add by IP address' })[0]);
    await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Test connection' }));
    expect(screen.getByRole('dialog')).toHaveTextContent("Enter the device's IP address.");
    await settle(gate);
    expect(screen.getByRole('dialog')).toHaveTextContent(fill('esphome.hostRequired'));
  });

  test('a list read that failed with no words re-translates', async () => {
    espApi({ failList: true });
    const gate = gated();
    open(<SettingsEsphome />, {}, gate.files);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load.');
    await settle(gate);
    expect(screen.getByRole('alert')).toHaveTextContent(fill('esphome.loadFailed'));
  });

  test('the retention message, the saved notice, the delete notice and a native file message re-translate', async () => {
    espApi({ devices: [] });
    let gate = gated();
    let view = open(<SettingsEsphome />, {}, gate.files);
    await screen.findByText('No devices yet. Search above, or add one by IP address.');
    const keep = await waitFor(() => { const el = screen.getByLabelText(/Days to keep/); expect(el).not.toBeDisabled(); return el; });
    await view.user.clear(keep);
    await view.user.type(keep, '0');
    fireEvent.submit(document.querySelector('.esp-retention'));
    expect(document.body).toHaveTextContent('Enter a whole number of days from 1 to 365.');
    await settle(gate);
    expect(document.body).toHaveTextContent(fill('esphome.retention.invalid', { min: 1, max: 365 }));
    view.unmount();
    vi.restoreAllMocks();

    espApi({ devices: [] });
    gate = gated();
    view = open(<SettingsEsphome />, {}, gate.files);
    await screen.findByText('No devices yet. Search above, or add one by IP address.');
    await view.user.click(screen.getByRole('button', { name: 'Add by IP address' }));
    const box = screen.getByRole('dialog');
    await view.user.type(within(box).getByLabelText('Name'), 'Device B');
    await view.user.type(within(box).getByLabelText('IP address'), '10.0.0.6');
    await view.user.click(within(box).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved ✓')).toBeInTheDocument();
    await settle(gate);
    expect(await screen.findByText(fill('esphome.saved'))).toBeInTheDocument();
    view.unmount();
    vi.restoreAllMocks();

    espApi();
    gate = gated();
    view = open(<SettingsEsphome />, {}, gate.files);
    await screen.findByText('Device A');
    fireEvent.click(screen.getByRole('button', { name: 'More for Device A' }));
    await view.user.click(screen.getByRole('menuitem', { name: 'Delete device' }));
    await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete device and readings' }));
    expect(await screen.findByText('Device deleted')).toBeInTheDocument();
    await settle(gate);
    expect(await screen.findByText(fill('esphome.deleted'))).toBeInTheDocument();
    view.unmount();
    vi.restoreAllMocks();

    espApi();
    vi.mocked(saveTextDownload).mockResolvedValueOnce('Saved to your Downloads folder.');
    gate = gated();
    view = open(<SettingsEsphome />, {}, gate.files);
    await screen.findByText('Device A');
    fireEvent.click(screen.getByRole('button', { name: 'More for Device A' }));
    await view.user.click(screen.getByRole('menuitem', { name: 'Download CSV' }));
    await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Download' }));
    expect(await screen.findByText('Saved to your Downloads folder.')).toBeInTheDocument();
    await settle(gate);
    expect(await screen.findByText(fill('esphome.export.savedDownloads'))).toBeInTheDocument();
  });

  test('a sensor-list read that failed with no words re-translates, and an entity read that failed with words shows them', async () => {
    espApi();
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (String(path).endsWith('/entities')) throw new Error('');
      if (path === '/esphome/devices') return [espDevice()];
      return [];
    });
    const gate = gated();
    const view = open(<SettingsEsphome />, {}, gate.files);
    await screen.findByText('Device A');
    await view.user.click(screen.getByRole('button', { name: /Sensors/ }));
    expect(await screen.findByText('Could not load.')).toBeInTheDocument();
    await settle(gate);
    expect(screen.getAllByText(fill('esphome.loadFailed')).length).toBeGreaterThan(0);
  });

  // Round-2 review: the title above promised this and nothing ran it. The server's own words are shown as they came (phase 4 gives
  // errors codes), not replaced by the page's phrase and not marked.
  test('an entity read that failed with the server\'s own words shows them as they came', async () => {
    espApi();
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (String(path).endsWith('/entities')) throw new Error('Device unreachable');
      if (path === '/esphome/devices') return [espDevice()];
      return [];
    });
    const view = open(<SettingsEsphome />);
    await ready();
    await screen.findByText('Device A');
    await view.user.click(screen.getByRole('button', { name: new RegExp(fill('esphome.sensors')) }));
    const line = await screen.findByText('Device unreachable');
    expect(line.textContent).toBe('Device unreachable');
    expect(document.body.textContent).not.toContain(fill('esphome.loadFailed'));
  });

  test('the remote access load error, set before the language arrives, re-translates', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'));
    const gate = gated();
    open(<SettingsRemoteAccess />, {}, gate.files);
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load remote access details.");
    await settle(gate);
    expect(screen.getByRole('alert')).toHaveTextContent(fill('remoteAccess.loadFailed'));
  });

  test('absent values never leave a literal placeholder', async () => {
    await showRemote({ setup: remote({ webrtc_udp_port: null, app_port: null, trust_proxy: null }), result: { outcome: 'failed' } });
    expect(document.body).toHaveTextContent(fill('remoteAccess.test.failedRemote', { port: '' }));
    expect(document.body.textContent).not.toMatch(/\{[A-Za-z]+\}/);
    assertMarked(document.body, [ORIGIN, '203.0.113.7', 'example.org']);
  });

  test('an absent phrase falls back to its English words, in the new components too', async () => {
    espApi({ devices: [] });
    open(<SettingsEsphome />, {}, files({ 'esphome.yourDevices': 'Vos appareils' }));
    await screen.findByText('Vos appareils');
    expect(screen.getByText('No devices yet. Search above, or add one by IP address.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Find devices on my network' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/(esphome|esphomeDiscovery)\.\w+/);
  });

  test('shared helpers that took a `t` use it: a stub that words each phrase differently from English', async () => {
    const french = createTranslator({
      'remoteAccess.check.https': 'En français sur HTTPS.', 'remoteAccess.host.resolves': 'Adresse {host} = {addresses}.',
      'esphome.encrypted': 'Chiffré', 'integrations.connected': 'Connecté', 'esphome.export.chooseDates': 'Choisissez deux dates.',
      'esphome.noKey': 'Pas de clé', 'esphome.keySet': 'Clé définie',
    });
    expect(buildChecklist({ setup: remote(), network: 'remote', via: null, result: null, protocol: 'https:' }, french).find((row) => row.id === 'https').text).toBe('En français sur HTTPS.');
    expect(hostSentence({ host: 'example.org', kind: 'name', addresses: ['203.0.113.7'] }, french)).toBe('Adresse example.org = 203.0.113.7.');
    expect(encryptionNote(espDevice(), french).text).toBe('Chiffré');
    expect(encryptionNote(espDevice({ key_set: false, status: { state: 'failed' } }), french).text).toBe('Pas de clé');
    expect(stateBadge(espDevice(), french).text).toBe('Connecté');
    expect(exportRange('', '', 1, french).error).toBe('Choisissez deux dates.');
  });

  test('no marker or placeholder leaks into the English a person with no language file sees', async () => {
    espApi({ devices: [] });
    renderAs(ADMIN, <I18nProvider>{<SettingsEsphome />}</I18nProvider>);
    await screen.findByText('No devices yet. Search above, or add one by IP address.');
    expect(document.body.textContent).not.toContain(M);
    expect(screen.getByRole('button', { name: 'Find devices on my network' })).toBeInTheDocument();
    expect(screen.getByText('Find devices')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\{[A-Za-z]+\}/);
  });
});

// The last check follows the recording-settings test's marker and word-boundary pattern.
describe('#1282 phase 2f-2: ★ every phrase was reached', () => {
  const UNREACHABLE = {
    'esphome.export.help (one)': 'the export limit is the constant EXPORT_MAX_DAYS (31); this form never describes a maximum of one day',
    'esphome.export.tooManyDays (one)': 'the range guard compares against the constant EXPORT_MAX_DAYS (31), so a one-day maximum cannot be shown',
    'esphome.limit (one)': 'the server and page device cap is the constant MAX_DEVICES (8), so this page never draws a one-device limit',
    'remoteAccess.check.https': 'jsdom serves every test over plain http and window.location cannot be replaced, so the HTTPS branch is only checked through the differently worded helper test',
  };
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = (phrase) => new RegExp(`${escape(M)}${phrase.startsWith('{') ? '[^§]{1,40}?' : ''}${phrase.replace(/^\{[A-Za-z]+\}/, '').split(/\{[A-Za-z]+\}/).map(escape).join('[\\s\\S]*?')}(?![\\p{L}])`, 'u');
  const reached = (phrase) => { const re = pattern(squash(phrase)); return [...seen].some((value) => re.test(value)); };
  const forms = (value) => typeof value === 'string' ? [value] : [value.one, value.other];
  test('every key and both forms of every plural have been seen under the marker', () => {
    if (seen.size === 0) return;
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
