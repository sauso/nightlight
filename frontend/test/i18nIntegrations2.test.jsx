// #1282 phase 2f-2: the four connection and climate settings screens use the real provider.
// The stub marks every moved phrase. Existing screen tests separately pin English behavior and request bodies.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderAs, ADMIN } from './helpers/render.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { ENGLISH, createTranslator } from '../src/lib/i18n.js';
import { MARKED, markedWordsFor, unmarked, unmarkedAttributes } from './helpers/i18nWalk.jsx';
import { api } from '../src/lib/api.js';
import SettingsEsphome from '../src/pages/SettingsEsphome.jsx';
import SettingsMqtt from '../src/pages/SettingsMqtt.jsx';
import RoomClimateSettings from '../src/pages/RoomClimateSettings.jsx';
import SettingsRemoteAccess from '../src/pages/SettingsRemoteAccess.jsx';
import { buildChecklist, hostSentence } from '../src/lib/remoteChecklist.js';
import { encryptionNote, exportRange, stateBadge } from '../src/lib/esphomeUi.js';
import { probeLowLatency } from '../src/lib/webrtcProbe.js';
import { saveTextDownload } from '../src/lib/saveTextDownload.js';
import { UPDATE_APP_MESSAGE } from '../src/lib/saveBlobDownload.js';

vi.mock('../src/components/EsphomeDiscovery.jsx', () => ({ default: ({ onPick }) => <button type="button" onClick={() => onPick({ name: 'Device A', ip: '10.0.0.5', port: 6053, encrypted: true })}>discover candidate</button> }));
vi.mock('../src/components/MqttDiscovery.jsx', () => ({ default: ({ onPick }) => <button type="button" onClick={() => onPick({ id: 'broker', ip: '10.0.0.5', port: 8883, tls: true, needsLogin: true, open: true })}>pick broker</button> }));
vi.mock('../src/components/TailscaleCard.jsx', () => ({ default: () => null }));
vi.mock('../src/lib/saveTextDownload.js', () => ({ saveTextDownload: vi.fn(async () => '') }));
vi.mock('../src/lib/webrtcProbe.js', () => ({ probeLowLatency: vi.fn() }));

const AREAS = /^(esphome|mqtt|roomClimate|remoteAccess)\./;
const MARKS = /^(esphome|mqtt|roomClimate|remoteAccess|integrations|settings\.)/;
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
  let queued = false;
  observer = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; record(); });
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
});
afterEach(() => { record(); observer.disconnect(); vi.restoreAllMocks(); });

const DATA = ['✕', 'pick broker', 'Nightlight', 'ESPHome', 'MQTT', 'Tailscale', 'VPN', 'STUN', 'STUN:', 'no update yet', '10.0.0.5', 'Device A', 'Child A', '203.0.113.7', 'example.org', 'loopback', '°C', '°F', '%', 'temperature', 'humidity', 'api: encryption: key:', '.local', 'device', '-----BEGIN CERTIFICATE-----\n…\n-----END CERTIFICATE-----', 'e.g. 192.168.1.60', 'e.g. 192.168.1.50', '1883', '6053', 'e.g. zigbee2mqtt/nursery-sensor'];
const valueOnly = (value) => /^[\d\s.:·%°CFMB-]+$/.test(value);
function leftovers(root, extra = []) {
  record();
  const splitSentences = [...root.querySelectorAll('*')].filter((el) => el.querySelector(':scope > strong, :scope > code, :scope > em, :scope > a')).map((el) => el.textContent.trim());
  return [...new Set([...unmarked(root, [...DATA, ...extra], { splitSentences }), ...unmarkedAttributes(root, [...DATA, ...extra])])]
    .filter((value) => !valueOnly(value) && !/^aria-label: (Close|Back to )/.test(value) && !/^title: (Integrations|Settings)$/.test(value));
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

const espDevice = (over = {}) => ({
  id: 1, name: 'Device A', host: '10.0.0.5', port: 6053, child_id: null, enabled: true, key_set: true,
  status: { state: 'connected', encrypted: true, error: null, entity_count: 1, rows_last_hour: 1, last_row_at: new Date(Date.now() - 120000).toISOString(), ...over.status },
  ...over,
});
function espApi({ devices = [espDevice()], entities = [], children = [], settings = { retention_days: 30 }, failList = false, failChildren = false } = {}) {
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/esphome/devices') { if (failList) throw new Error(''); return devices; }
    if (path === '/children') { if (failChildren) throw new Error(''); return children; }
    if (path === '/esphome/settings') return settings;
    if (String(path).endsWith('/entities')) return entities;
    return null;
  });
  vi.spyOn(api, 'post').mockResolvedValue({ ok: true, encrypted: true, entities: [{}] });
  vi.spyOn(api, 'put').mockResolvedValue({});
  vi.spyOn(api, 'del').mockResolvedValue({});
  vi.spyOn(api, 'getText').mockResolvedValue('minute_utc\n');
}
const climate = (over = {}) => ({
  temperature_entity: null, humidity_entity: null, mqtt_topic: 'zigbee/room', has_mqtt_topic: true, off: false,
  candidates: { temperature: [{ id: 7, name: 'Room temp', device: 'Device A', value: 22, unit: '°C' }], humidity: [{ id: 8, name: 'Humidity', device: 'Device A', value: 45, unit: '%' }] },
  status: { temperature: null, humidity: null }, now: { temperature: null, humidity: null }, overridden_by_nightlight_camera: false,
  ...over,
});
const climatePage = <Routes><Route path="/cameras/:id/climate" element={<RoomClimateSettings />} /></Routes>;
const camera = { id: 'cam-1', name: 'Camera A', status: { ready: true }, mediamtx_path: 'camera' };
const remote = (over = {}) => ({
  app_port: 4000, webrtc_udp_port: 8189, public_host_set: true,
  public_hosts: [{ host: 'example.org', kind: 'name', addresses: ['203.0.113.7'], error: null, behind_cloudflare: false }],
  advertised_hosts: ['203.0.113.7'], trust_proxy: 'loopback', stun: { enabled: true }, client: { network: 'remote' }, ...over,
});

describe('#1282 phase 2f-2: ★ marked words reach each screen', () => {
  test('ESPHome: about help, empty, loading and failed list', async () => {
    espApi({ devices: [] });
    let view = open(<SettingsEsphome />);
    await ready();
    await screen.findByText(`${M}No devices yet. Search above, or add one by IP address.`);
    fireEvent.click(screen.getByRole('button', { name: `${M}About this data` }));
    const about = document.querySelector('#esp-about-detail');
    expect(about.textContent).toContain(`${M}Connects straight to an ESPHome device`);
    expect(about.querySelector('code')).toHaveTextContent('.local');
    assertMarked(document.querySelector('.esp-about'), ['.local']);
    view.unmount();
    vi.restoreAllMocks();
    espApi({ failList: true, devices: [] });
    view = open(<SettingsEsphome />);
    await screen.findByRole('alert');
    expect(screen.getByRole('alert')).toHaveTextContent(`${M}Could not load.`);
    await view.user.click(screen.getByRole('button', { name: `${M}Try again` }));
  });

  test('ESPHome: every status, sensor row and the add, edit, delete and export dialogs', async () => {
    espApi({ entities: [{ id: 1, name: 'Heart', category: 'heart_rate', value: 70, age_s: 20 }, { id: 2, name: 'Breath', category: 'respiratory_rate', value: null, age_s: null }] });
    const view = open(<SettingsEsphome />);
    await ready();
    await screen.findByText('Device A');
    expect(document.querySelector('.dev-card__state')).toHaveTextContent(`${M}Connected`);
    expect(document.querySelector('.dev-card__encryption')).toHaveTextContent(`${M}Encrypted`);
    await view.user.click(screen.getByRole('button', { name: /Sensors/ }));
    await screen.findByText('Heart');
    expect(document.querySelector('.esphome-entities')).toHaveTextContent(`${M}Heart rate`);
    expect(document.querySelector('.esphome-entities')).toHaveTextContent(`${M}no reading yet`);
    fireEvent.click(screen.getByRole('button', { name: `${M}More for Device A` }));
    await view.user.click(screen.getByRole('menuitem', { name: `${M}Test connection` }));
    expect(await screen.findByRole('status')).toHaveTextContent(`${M}Connected and encrypted`);
    fireEvent.click(screen.getByRole('button', { name: `${M}More for Device A` }));
    await view.user.click(screen.getByRole('menuitem', { name: `${M}Edit` }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(`${M}Found in the device’s YAML under`);
    expect(dialog.querySelector('code')).toHaveTextContent('api: encryption: key:');
    assertMarked(dialog, ['Device A', 'api: encryption: key:']);
    await view.user.click(within(dialog).getByRole('button', { name: `${M}Cancel` }));
    fireEvent.click(screen.getByRole('button', { name: `${M}More for Device A` }));
    await view.user.click(screen.getByRole('menuitem', { name: `${M}Delete device` }));
    expect(screen.getByRole('dialog')).toHaveTextContent(`${M}This stops collecting from`);
    expect(screen.getByRole('dialog').querySelector('strong')).toHaveTextContent(`${M}deletes all the readings stored for it`);
    await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: `${M}Cancel` }));
    fireEvent.click(screen.getByRole('button', { name: `${M}More for Device A` }));
    await view.user.click(screen.getByRole('menuitem', { name: `${M}Download CSV` }));
    expect(screen.getByRole('dialog')).toHaveTextContent(`${M}A CSV file of this device’s readings`);
    expect(screen.getByRole('dialog').querySelector('code')).toHaveTextContent('device');
  });

  test('MQTT: off and connected status, TLS help, discovery hints and a saved message', async () => {
    vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(path.endsWith('/status') ? { enabled: false, connected: false } : { mqtt_enabled: false, mqtt_host: '', mqtt_tls: false }));
    vi.spyOn(api, 'put').mockResolvedValue({});
    const view = open(<SettingsMqtt />);
    await ready();
    await tick();
    await view.user.click(screen.getByRole('button', { name: 'pick broker' }));
    const picked = document.querySelector('.page-intro[role="status"]');
    expect(picked).toHaveTextContent(`${M}Filled in from your search`);
    expect(picked).toHaveTextContent(`${M}This broker needs a username and password.`);
    await view.user.click(screen.getByRole('switch', { name: `${M}Use TLS (mqtts://)` }));
    await view.user.click(screen.getByRole('switch', { name: `${M}Use TLS (mqtts://)` }));
    expect(document.querySelector('#mqtt-tls-ca-help')).toHaveTextContent(`${M}Only needed when your broker uses a certificate`);
    expect(screen.getByRole('switch', { name: `${M}Verify the broker's certificate` })).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: `${M}Save changes` }));
    expect(await screen.findByText(`${M}Saved ✓`)).toBeInTheDocument();
    assertMarked(document.querySelector('.card'), ['10.0.0.5']);
  });

  test('Room climate: MQTT, ESPHome, Off, sensor rows, empty, error and saved states', async () => {
    let state = climate();
    vi.spyOn(api, 'get').mockImplementation(async () => state);
    vi.spyOn(api, 'put').mockImplementation(async (_path, body) => { state = { ...state, ...body }; return {}; });
    const view = open(climatePage, { route: '/cameras/cam-1/climate', cameras: [camera] });
    await ready();
    const source = await screen.findByLabelText(`${M}Source`);
    expect(screen.getByRole('region', { name: `${M}Where the room climate comes from` })).toHaveTextContent(`${M}The room temperature and humidity shown`);
    expect(document.querySelector('.room-climate__topic')).toHaveTextContent(`${M}A JSON payload with numeric`);
    expect(document.querySelector('.room-climate__topic').querySelectorAll('code')).toHaveLength(2);
    await view.user.selectOptions(source, 'esphome');
    expect(screen.getByLabelText(`${M}Temperature sensor`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Humidity sensor (optional)`)).toBeInTheDocument();
    await view.user.selectOptions(screen.getByLabelText(`${M}Temperature sensor`), '7');
    await waitFor(() => expect(screen.getByText(`${M}Saved ✓`)).toBeInTheDocument());
    await view.user.selectOptions(source, 'off');
    expect(document.querySelector('.room-climate__note')).toHaveTextContent(`${M}Nothing is read or stored`);
    assertMarked(document.querySelector('section.card'), ['Room temp', 'Device A', 'Humidity']);
  });

  test('Remote access: setup, checklist and shared helper words use the stub translator', async () => {
    vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(path === '/remote-access' ? remote() : {}));
    const view = open(<SettingsRemoteAccess />, { cameras: [camera] });
    await ready();
    fireEvent.click(await screen.findByText(`${M}Use your own domain or port forward (advanced)`));
    const advanced = document.querySelector('.remote-advanced');
    expect(advanced).toHaveTextContent(`${M}Where you're connecting from`);
    expect(advanced).toHaveTextContent(`${M}You're outside your home on plain http. Use HTTPS.`);
    expect(advanced.querySelector('strong')).toHaveTextContent(`${M}App port:`);
    expect(advanced).toHaveTextContent(`${M}A STUN server can see the public IP`);
    expect(advanced.querySelector('p.about-card__text:has(a[href*="stun_servers"])')).toHaveTextContent(`${M}A STUN server can see the public IP of anyone who watches live video from outside; you can turn it off (${M}docs).`);
    expect(advanced.querySelectorAll('a').length).toBeGreaterThan(0);
    assertMarked(advanced, ['http://localhost:3000', 'http://localhost', 'http://localhost:5173', '203.0.113.7', 'example.org', 'loopback']);
    expect(buildChecklist({ setup: remote(), network: 'remote', via: null, result: null, protocol: 'https:' }, createTranslator({ 'remoteAccess.check.https': 'En français sur HTTPS.' })).find((row) => row.id === 'https').text).toBe('En français sur HTTPS.');
    expect(hostSentence({ host: 'example.org', kind: 'name', addresses: ['203.0.113.7'] }, createTranslator({ 'remoteAccess.host.resolves': 'Adresse {host} = {addresses}.' }))).toBe('Adresse example.org = 203.0.113.7.');
    expect(encryptionNote(espDevice(), createTranslator({ 'esphome.encrypted': 'Chiffré' })).text).toBe('Chiffré');
    expect(stateBadge(espDevice(), createTranslator({ 'integrations.connected': 'Connecté' })).text).toBe('Connecté');
    expect(exportRange('', '', 1, createTranslator({ 'esphome.export.chooseDates': 'Choisissez deux dates.' })).error).toBe('Choisissez deux dates.');
    view.unmount();
  });
});

describe('#1282 phase 2f-2: the other visible states', () => {
  test('ESPHome status and discovery rows, including the absent reading and all guessed categories', async () => {
    const categories = ['target_number', 'occupancy', 'distance', 'illuminance', 'temperature', 'humidity'];
    const entities = categories.map((category, index) => ({ id: index + 1, name: `Sensor ${index + 1}`, category, value: index % 2 ? true : false, age_s: null }));
    for (const status of [
      { state: 'connecting', encrypted: false },
      { state: 'disconnected', encrypted: false, error: 'server said no' },
      { state: 'failed', encrypted: false },
      { state: undefined, encrypted: false },
    ]) {
      espApi({ devices: [espDevice({ status: { ...espDevice().status, ...status }, key_set: false, child_id: 'missing' })], entities, children: [] });
      const view = open(<SettingsEsphome />);
      await ready();
      await screen.findByText('Device A');
      fireEvent.click(screen.getByRole('button', { name: /Sensors/ }));
      await screen.findByText('Sensor 1');
      expect(document.querySelector('.esphome-entities')).toHaveTextContent(`${M}Targets`);
      expect(document.querySelector('.esphome-entities')).toHaveTextContent(`${M}Presence`);
      expect(document.querySelector('.esphome-entities')).toHaveTextContent(`${M}Distance`);
      expect(document.querySelector('.esphome-entities')).toHaveTextContent(`${M}Light`);
      expect(document.querySelector('.dev-card__encryption')).toHaveTextContent(`${M}No encryption key`);
      assertMarked(document.querySelector('.dev-card'), ['Device A', '10.0.0.5', 'server said no', ...entities.map((_, index) => `Sensor ${index + 1}`)]);
      record(); view.unmount(); vi.restoreAllMocks();
    }
    espApi({ devices: [espDevice({ enabled: false, status: { ...espDevice().status, state: 'disabled' } })], entities: [] });
    const off = open(<SettingsEsphome />);
    await screen.findByText('Device A');
    expect(document.querySelector('.dev-card__state')).toHaveTextContent(`${M}Off`);
    fireEvent.click(screen.getByRole('button', { name: /Sensors/ }));
    await screen.findByText(`${M}No sensors found yet. They appear once the device connects.`);
    off.unmount();
  });

  test('ESPHome validation, failed connection, deletion, export limits and retention error', async () => {
    espApi({ devices: [espDevice({ status: { ...espDevice().status, encrypted: false } })], failChildren: true });
    vi.spyOn(api, 'post').mockResolvedValue({ ok: false, error: 'server refused' });
    const view = open(<SettingsEsphome />);
    await ready();
    await screen.findByText('Device A');
    expect(document.querySelector('.dev-card__encryption')).toHaveTextContent(`${M}Not encrypted:`);
    fireEvent.click(screen.getByRole('button', { name: `${M}More for Device A` }));
    await view.user.click(screen.getByRole('menuitem', { name: `${M}Test connection` }));
    await screen.findByText('server refused');
    fireEvent.click(screen.getByRole('button', { name: `${M}More for Device A` }));
    await view.user.click(screen.getByRole('menuitem', { name: `${M}Delete device` }));
    const deleted = screen.getByRole('dialog');
    await view.user.click(within(deleted).getByRole('button', { name: `${M}Delete device and readings` }));
    await screen.findByText(`${M}Device deleted`);
    await view.user.click(screen.getByRole('button', { name: `${M}Add by IP address` }));
    const form = screen.getByRole('dialog');
    expect(form).toHaveTextContent(`${M}Children could not be loaded`);
    await view.user.click(within(form).getByRole('button', { name: `${M}Test connection` }));
    expect(form).toHaveTextContent(`${M}Enter the device's IP address.`);
    await view.user.type(within(form).getByLabelText(`${M}Name`), 'Device B');
    await view.user.click(within(form).getByRole('button', { name: `${M}Save` }));
    expect(form).toHaveTextContent(`${M}Enter the device's IP address.`);
    await view.user.type(within(form).getByLabelText(`${M}IP address`), '10.0.0.6');
    await view.user.type(within(form).getByLabelText(`${M}Port`), '99999');
    fireEvent.submit(form.querySelector('form'));
    expect(form).toHaveTextContent(`${M}The port must be a whole number`);
    const keep = screen.getByLabelText(/Days to keep/);
    await view.user.clear(keep);
    await view.user.type(keep, '0');
    fireEvent.submit(document.querySelector('.esp-retention'));
    expect(document.body).toHaveTextContent(`${M}Enter a whole number of days from 1 to 365.`);
  });

  test('ESPHome discovered form, missing values, test outcomes, export and read errors', async () => {
    espApi({ devices: [espDevice({ status: { ...espDevice().status, last_row_at: null, rows_last_hour: 0, entity_count: null } })], settings: null });
    const view = open(<SettingsEsphome />);
    await ready();
    await screen.findByText('Device A');
    expect(document.querySelector('.dev-card')).toHaveTextContent(`${M}none yet`);
    fireEvent.click(screen.getByRole('button', { name: `${M}More for Device A` }));
    await view.user.click(screen.getByRole('menuitem', { name: `${M}Test connection` }));
    expect(await screen.findByRole('status')).toHaveTextContent(`${M}Connected and encrypted · 1 sensor found.`);
    await view.user.click(screen.getByRole('button', { name: 'discover candidate' }));
    const form = screen.getByRole('dialog');
    expect(form).toHaveTextContent(`${M}From your search`);
    expect(form).toHaveTextContent(`${M}This device says it uses encryption`);
    await view.user.click(within(form).getByRole('button', { name: `${M}Cancel` }));
    fireEvent.click(screen.getByRole('button', { name: `${M}More for Device A` }));
    await view.user.click(screen.getByRole('menuitem', { name: `${M}Download CSV` }));
    const exportBox = screen.getByRole('dialog');
    fireEvent.change(within(exportBox).getByLabelText(`${M}From (UTC day)`), { target: { value: within(exportBox).getByLabelText(`${M}To (UTC day, included)`).value } });
    expect(exportBox).toHaveTextContent(`${M}1 day, roughly`);
    await view.user.clear(within(exportBox).getByLabelText(`${M}From (UTC day)`));
    expect(exportBox).toHaveTextContent(`${M}Choose a start and an end date.`);
    await view.user.click(within(exportBox).getByRole('button', { name: `${M}Close` }));
    record(); view.unmount(); vi.restoreAllMocks();
    espApi({ devices: [espDevice()], settings: null });
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/esphome/settings') throw new Error('offline');
      if (path === '/esphome/devices') return [espDevice()];
      if (path === '/children') return [];
      return [];
    });
    open(<SettingsEsphome />);
    await screen.findByText(`${M}Could not load this setting.`);
  });

  test('ESPHome test result sentences with and without sensor counts', async () => {
    for (const result of [
      { ok: true, encrypted: true },
      { ok: true, encrypted: true, entities: [{}, {}] },
      { ok: true, encrypted: false },
      { ok: true, encrypted: false, entities: [{}] },
      { ok: true, encrypted: false, entities: [{}, {}] },
      { ok: false },
    ]) {
      espApi();
      vi.spyOn(api, 'post').mockResolvedValue(result);
      const view = open(<SettingsEsphome />);
      await ready();
      await screen.findByText('Device A');
      fireEvent.click(screen.getByRole('button', { name: `${M}More for Device A` }));
      await view.user.click(screen.getByRole('menuitem', { name: `${M}Test connection` }));
      await waitFor(() => expect(document.querySelector('.dev-card [role="status"]')).not.toBeNull());
      expect(document.querySelector('.dev-card [role="status"]')).toHaveTextContent(M);
      record(); view.unmount(); vi.restoreAllMocks();
    }
  });

  test('ESPHome export date and size guards, download success and failure', async () => {
    for (const entityCount of [1, 100, 200]) {
      espApi({ devices: [espDevice({ status: { ...espDevice().status, entity_count: entityCount } })] });
      const view = open(<SettingsEsphome />);
      await ready();
      await screen.findByText('Device A');
      fireEvent.click(screen.getByRole('button', { name: `${M}More for Device A` }));
      await view.user.click(screen.getByRole('menuitem', { name: `${M}Download CSV` }));
      const box = screen.getByRole('dialog');
      const from = within(box).getByLabelText(`${M}From (UTC day)`);
      const to = within(box).getByLabelText(`${M}To (UTC day, included)`);
      if (entityCount === 1) {
        fireEvent.change(from, { target: { value: '2099-01-01' } });
        expect(box).toHaveTextContent(`${M}The end date is before the start date.`);
        record();
        fireEvent.change(from, { target: { value: '2020-01-01' } });
        expect(box).toHaveTextContent(`${M}Choose no more than 31 days.`);
        record();
        fireEvent.change(from, { target: { value: to.value } });
        await view.user.click(within(box).getByRole('button', { name: `${M}Download` }));
        expect(await within(box).findByRole('button', { name: `${M}Downloaded ✓` })).toBeInTheDocument();
      } else {
        expect(box).toHaveTextContent(`${M}This device has ${entityCount} entities`);
      }
      record(); view.unmount(); vi.restoreAllMocks();
    }
    espApi();
    vi.spyOn(api, 'getText').mockRejectedValue(new Error(''));
    const view = open(<SettingsEsphome />);
    await ready();
    await screen.findByText('Device A');
    fireEvent.click(screen.getByRole('button', { name: `${M}More for Device A` }));
    await view.user.click(screen.getByRole('menuitem', { name: `${M}Download CSV` }));
    await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: `${M}Download` }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(`${M}Could not download the file.`);
  });

  test('ESPHome native file results and errors translate while the file helper keeps its contract', async () => {
    for (const result of ['Saved to your Downloads folder.', 'Shared — pick "Save to Files" to keep a copy.']) {
      espApi();
      vi.mocked(saveTextDownload).mockResolvedValueOnce(result);
      const view = open(<SettingsEsphome />);
      await ready();
      await screen.findByText('Device A');
      fireEvent.click(screen.getByRole('button', { name: `${M}More for Device A` }));
      await view.user.click(screen.getByRole('menuitem', { name: `${M}Download CSV` }));
      await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: `${M}Download` }));
      expect(await screen.findByRole('dialog')).toHaveTextContent(`${M}${result}`);
      record(); view.unmount(); vi.restoreAllMocks();
    }
    for (const result of [UPDATE_APP_MESSAGE, "Couldn't save the file on this device."]) {
      espApi();
      vi.mocked(saveTextDownload).mockRejectedValueOnce(new Error(result));
      const view = open(<SettingsEsphome />);
      await ready();
      await screen.findByText('Device A');
      fireEvent.click(screen.getByRole('button', { name: `${M}More for Device A` }));
      await view.user.click(screen.getByRole('menuitem', { name: `${M}Download CSV` }));
      await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: `${M}Download` }));
      expect(await screen.findByRole('dialog')).toHaveTextContent(`${M}${result}`);
      record(); view.unmount(); vi.restoreAllMocks();
    }
  });

  test('ESPHome refresh keeps the last status and tells the reader', async () => {
    let reads = 0;
    espApi();
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (path === '/esphome/devices') { reads++; if (reads > 1) throw new Error('offline'); return [espDevice()]; }
      if (path === '/esphome/settings') return { retention_days: 30 };
      if (path === '/children') return [];
      return [];
    });
    const view = open(<SettingsEsphome />);
    await ready();
    await screen.findByText('Device A');
    await view.user.click(screen.getByRole('button', { name: `${M}Add by IP address` }));
    const form = screen.getByRole('dialog');
    await view.user.type(within(form).getByLabelText(`${M}Name`), 'Device B');
    await view.user.type(within(form).getByLabelText(`${M}IP address`), '10.0.0.6');
    await view.user.click(within(form).getByRole('button', { name: `${M}Save` }));
    expect(await screen.findByText(`${M}Could not refresh just now. Showing the last status received.`)).toBeInTheDocument();
  });

  test('ESPHome device cap uses its count phrase', async () => {
    espApi({ devices: Array.from({ length: 8 }, (_, index) => espDevice({ id: index + 1, name: `Device ${index + 1}` })) });
    open(<SettingsEsphome />);
    await ready();
    expect(await screen.findByText(`${M}You have reached the limit of 8 devices.`)).toBeInTheDocument();
  });

  test('MQTT connection off, connected, TLS connected and failed messages', async () => {
    for (const status of [
      { enabled: true, connected: false, error: 'server refused' },
      { enabled: true, connected: true, tls: false },
      { enabled: true, connected: true, tls: true },
    ]) {
      vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(path.endsWith('/status') ? status : { mqtt_enabled: true, mqtt_host: '10.0.0.5', mqtt_password_set: true }));
      const view = open(<SettingsMqtt />);
      await ready();
      await waitFor(() => expect(screen.getByLabelText(`${M}Broker host`)).toHaveValue('10.0.0.5'));
      expect(screen.getByPlaceholderText(`${M}Leave blank to keep current password`)).toBeInTheDocument();
      if (status.error) expect(document.body).toHaveTextContent(`${M}Not connected: server refused`);
      else expect(document.body).toHaveTextContent(status.tls ? `${M}Connected over TLS.` : `${M}Connected.`);
      record(); view.unmount(); vi.restoreAllMocks();
    }
  });

  test('Room climate missing sensors, waiting and reporting rows, override, no topic, and a refused save', async () => {
    for (const info of [
      climate({ temperature_entity: null, status: { temperature: 'waiting', humidity: 'missing' }, candidates: { temperature: [], humidity: [] }, overridden_by_nightlight_camera: true, has_mqtt_topic: false }),
      climate({ temperature_entity: 7, humidity_entity: 8, status: { temperature: 'ok', humidity: 'ok' }, now: { temperature: 22, humidity: 45 } }),
    ]) {
      vi.spyOn(api, 'get').mockResolvedValue(info);
      vi.spyOn(api, 'put').mockRejectedValue(new Error('server refused'));
      const view = open(climatePage, { route: '/cameras/cam-1/climate', cameras: [camera] });
      await ready();
      await screen.findByLabelText(`${M}Source`);
      if (!info.temperature_entity) await view.user.selectOptions(screen.getByLabelText(`${M}Source`), 'esphome');
      if (!info.candidates.temperature.length) {
        expect(document.body).toHaveTextContent(`${M}No ESPHome ${M}temperature sensors found.`);
        expect(document.body).toHaveTextContent(`${M}Not reporting right now.`);
        expect(document.body).toHaveTextContent(`${M}No ESPHome device reports this sensor any more.`);
        expect(document.body).toHaveTextContent(`${M}This camera’s own sensors are on`);
      } else {
        expect(document.body).toHaveTextContent(`${M}Reporting now: 22.0°C`);
      }
      await view.user.selectOptions(screen.getByLabelText(`${M}Source`), 'off');
      expect(await screen.findByRole('alert')).toHaveTextContent(`${M}Not saved. server refused`);
      record(); view.unmount(); vi.restoreAllMocks();
    }
  });

  test('Room climate missing choice and a failed refresh, plus the shared load notice', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue(climate({ temperature_entity: 77, candidates: { temperature: [], humidity: [] } }));
    vi.spyOn(api, 'put').mockResolvedValue({});
    let view = open(climatePage, { route: '/cameras/cam-1/climate', cameras: [camera] });
    await ready();
    expect(await screen.findByText(`${M}Sensor no longer reported`)).toBeInTheDocument();
    get.mockRejectedValue('offline');
    await view.user.selectOptions(screen.getByLabelText(`${M}Source`), 'off');
    expect(await screen.findByRole('alert')).toHaveTextContent(`${M}Couldn’t refresh this page. What is shown may be out of date.`);
    record(); view.unmount(); vi.restoreAllMocks();
    vi.spyOn(api, 'get').mockRejectedValue('offline');
    view = open(climatePage, { route: '/cameras/cam-1/climate', cameras: [camera] });
    await ready();
    expect(await screen.findByRole('alert')).toHaveTextContent(`${M}this camera's room climate`);
    record(); view.unmount(); vi.restoreAllMocks();
    vi.spyOn(api, 'get').mockResolvedValue(climate());
    view = open(climatePage, { route: '/cameras/cam-1/climate', cameras: [], camerasLoaded: false, error: 'offline' });
    expect(await screen.findByRole('alert')).toHaveTextContent(`${M}this camera`);
    record(); view.unmount();
  });

  test('Remote checklist variations, host results, network guidance and test outcomes', async () => {
    const cases = [
      [remote({ client: { network: 'home' }, public_host_set: false, public_hosts: [], stun: { enabled: false } }), null, null],
      [remote({ client: { network: 'vpn' } }), null, null],
      [remote({ client: { network: 'unknown' } }), null, null],
      [remote({ client: { network: 'vpn', via: 'tailscale' } }), null, null],
      [remote({ client: { network: 'unknown', via: 'proxy' }, public_hosts: [{ host: 'example.org', kind: 'name', addresses: [], error: 'not_found' }] }), null, null],
      [remote({ client: { network: 'remote' }, public_hosts: [{ host: 'example.org', kind: 'ip', addresses: ['203.0.113.7'], error: null, behind_cloudflare: true }] }), { outcome: 'unsupported' }, null],
      [remote({ public_hosts: [{ host: 'example.org', kind: 'name', addresses: [], error: null, behind_cloudflare: null }] }), null, null],
      [remote({ public_hosts: [{ host: 'example.org', kind: 'name', addresses: [], error: 'timeout' }] }), null, null],
      [remote({ public_hosts: [{ host: 'example.org', kind: 'name', addresses: [], error: 'failed' }] }), null, null],
      [remote({ public_host_count: 2, public_hosts: [{ host: 'example.org', kind: 'name', addresses: [], error: null }] }), null, null],
      [remote({ public_host_count: 3, public_hosts: [{ host: 'example.org', kind: 'name', addresses: [], error: null }, { host: 'second.example', kind: 'name', addresses: [], error: null }] }), null, null],
      [remote({ public_hosts: [{ host: 'example.org', kind: 'name', addresses: ['203.0.113.7'], error: null, behind_cloudflare: false }, { host: 'second.example', kind: 'name', addresses: ['203.0.113.8'], error: null, behind_cloudflare: false }] }), null, null],
      [remote(), { outcome: 'connected', protocol: 'udp' }, null],
      [remote(), { outcome: 'connected' }, null],
      [remote(), { outcome: 'connected', protocol: 'tcp' }, null],
      [remote(), { outcome: 'failed' }, null],
      [remote({ client: { network: 'home' } }), { outcome: 'failed' }, null],
      [remote({ client: { network: 'home' } }), { outcome: 'connected', protocol: 'udp' }, null],
      [remote({ client: { network: 'remote', via: 'tailscale' } }), { outcome: 'connected', protocol: 'udp' }, null],
    ];
    for (const [setup, result] of cases) {
      vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(path === '/remote-access' ? setup : {}));
      vi.mocked(probeLowLatency).mockResolvedValue(result);
      const view = open(<SettingsRemoteAccess />, { cameras: [camera] });
      await ready();
      fireEvent.click(await screen.findByText(`${M}Use your own domain or port forward (advanced)`));
      if (result) {
        await view.user.click(screen.getByRole('button', { name: `${M}Test from this device` }));
        await waitFor(() => expect(document.querySelector('[role="status"]')).not.toBeNull());
      }
      expect(document.querySelector('.remote-advanced')).toHaveTextContent(M);
      record(); view.unmount(); vi.restoreAllMocks();
    }
  });

  test('Remote access without a camera translates its test guidance', async () => {
    vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(path === '/remote-access' ? remote() : {}));
    open(<SettingsRemoteAccess />, { cameras: [] });
    await ready();
    fireEvent.click(await screen.findByText(`${M}Use your own domain or port forward (advanced)`));
    expect(document.querySelector('.remote-advanced')).toHaveTextContent(`${M}No camera is running yet`);
    expect(document.querySelector('.remote-advanced')).toHaveTextContent(`${M}Start a camera, then run the test below`);
  });
});

describe('#1282 phase 2f-2: late words and fallback', () => {
  test('ESPHome validation set before the language arrives re-translates', async () => {
    espApi({ devices: [] });
    const gate = gated();
    const view = open(<SettingsEsphome />, {}, gate.files);
    await screen.findByText('No devices yet. Search above, or add one by IP address.');
    await view.user.click(screen.getAllByRole('button', { name: 'Add by IP address' })[0]);
    await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Give the device a name.');
    await settle(gate);
    expect(screen.getByRole('dialog')).toHaveTextContent(`${M}Give the device a name.`);
  });

  test('Remote access load error set before the language arrives re-translates', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'));
    const gate = gated();
    open(<SettingsRemoteAccess />, {}, gate.files);
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load remote access details.");
    await settle(gate);
    expect(screen.getByRole('alert')).toHaveTextContent(`${M}Couldn't load remote access details.`);
  });

  test('ESPHome saved notice and retention validation set before the language arrives re-translate', async () => {
    espApi({ devices: [] });
    const gate = gated();
    const view = open(<SettingsEsphome />, {}, gate.files);
    await screen.findByText('No devices yet. Search above, or add one by IP address.');
    const keep = screen.getByLabelText(/Days to keep/);
    await view.user.clear(keep);
    await view.user.type(keep, '0');
    fireEvent.submit(document.querySelector('.esp-retention'));
    expect(document.body).toHaveTextContent('Enter a whole number of days from 1 to 365.');
    await settle(gate);
    expect(document.body).toHaveTextContent(`${M}Enter a whole number of days from 1 to 365.`);
    view.unmount(); vi.restoreAllMocks();
    espApi({ devices: [] });
    const next = gated();
    const saved = open(<SettingsEsphome />, {}, next.files);
    await screen.findByText('No devices yet. Search above, or add one by IP address.');
    await saved.user.click(screen.getByRole('button', { name: 'Add by IP address' }));
    const box = screen.getByRole('dialog');
    await saved.user.type(within(box).getByLabelText('Name'), 'Device B');
    await saved.user.type(within(box).getByLabelText('IP address'), '10.0.0.6');
    await saved.user.click(within(box).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved ✓')).toBeInTheDocument();
    await settle(next);
    expect(await screen.findByText(`${M}Saved ✓`)).toBeInTheDocument();
  });

  test('a native file message set before the language arrives re-translates', async () => {
    espApi();
    vi.mocked(saveTextDownload).mockResolvedValueOnce('Saved to your Downloads folder.');
    const gate = gated();
    const view = open(<SettingsEsphome />, {}, gate.files);
    await screen.findByText('Device A');
    fireEvent.click(screen.getByRole('button', { name: 'More for Device A' }));
    await view.user.click(screen.getByRole('menuitem', { name: 'Download CSV' }));
    await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Download' }));
    expect(await screen.findByText('Saved to your Downloads folder.')).toBeInTheDocument();
    await settle(gate);
    expect(await screen.findByText(`${M}Saved to your Downloads folder.`)).toBeInTheDocument();
  });

  test('an absent remote port never leaves a literal placeholder in the failed-test message', async () => {
    vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(path === '/remote-access' ? remote({ webrtc_udp_port: null }) : {}));
    vi.mocked(probeLowLatency).mockResolvedValue({ outcome: 'failed' });
    const view = open(<SettingsRemoteAccess />, { cameras: [camera] });
    await ready();
    fireEvent.click(await screen.findByText(`${M}Use your own domain or port forward (advanced)`));
    await view.user.click(screen.getByRole('button', { name: `${M}Test from this device` }));
    expect(await screen.findByRole('status')).toHaveTextContent(`${M}Couldn't connect from outside. Check the UDP forward (port ) and PUBLIC_HOST.`);
    expect(document.body.textContent).not.toContain('{port}');
  });

  test('an absent stub phrase falls back to its English words', async () => {
    espApi({ devices: [] });
    open(<SettingsEsphome />, {}, files({ 'esphome.yourDevices': 'Vos appareils' }));
    await screen.findByText('Vos appareils');
    expect(screen.getByText('No devices yet. Search above, or add one by IP address.')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('esphome.noDevices');
  });
});

// The last check follows the recording-settings test's marker and word-boundary pattern.
describe('#1282 phase 2f-2: ★ every phrase was reached', () => {
  const UNREACHABLE = {
    'esphome.export.help (one)': 'the export limit is the constant EXPORT_MAX_DAYS (31); this form never describes a maximum of one day',
    'esphome.export.tooManyDays (one)': 'the range guard compares against the constant EXPORT_MAX_DAYS (31), so a one-day maximum cannot be shown',
    'esphome.limit (one)': 'the server and page device cap is the constant MAX_DEVICES (8), so this page never draws a one-device limit',
    'remoteAccess.check.https': 'jsdom serves this test at plain http; the HTTPS branch is checked through the differently worded helper translator test',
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
