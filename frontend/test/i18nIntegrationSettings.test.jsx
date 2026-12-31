// Phase 2f (#1282): the integrations hub, Logs page, log controls, diagnostics and sensor history.
// A marked French stub under the real provider makes an English phrase typed into these views visible.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { renderAs, ADMIN } from './helpers/render.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { ENGLISH } from '../src/lib/i18n.js';
import { MARKED, markedWordsFor, unmarked, unmarkedAttributes } from './helpers/i18nWalk.jsx';
import { api } from '../src/lib/api.js';
import * as nativeBridge from '../src/lib/nativeBridge.js';
import SettingsIntegrations from '../src/pages/SettingsIntegrations.jsx';
import SettingsLogs from '../src/pages/SettingsLogs.jsx';
import LogViewer from '../src/components/LogViewer.jsx';
import DiagnosticsCard from '../src/components/DiagnosticsCard.jsx';
import SensorHistoryCard from '../src/components/SensorHistoryCard.jsx';

// The hub navigates with the back label in router state: the spy lets a test read what label it stored.
const navigateSpy = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', async (importOriginal) => ({ ...(await importOriginal()), useNavigate: () => navigateSpy }));

// These neighbours have their own phases. The Logs page test exercises its own headings and
// the components this phase moves; the server card belongs to phase 2g.
vi.mock('../src/components/ServerCard.jsx', () => ({ default: () => null }));
vi.mock('../src/components/EventLog.jsx', () => ({ default: () => null }));
vi.mock('../src/components/RecentAlerts.jsx', () => ({ default: () => null }));

const REGISTRY = [
  { code: 'en', name: 'English', status: 'complete', dir: 'ltr', pdf: true, maintainer: 'project' },
  { code: 'fr', name: 'French', status: 'partial', dir: 'ltr', pdf: true, maintainer: 'test' },
];
const USER = { ...ADMIN, language: 'fr' };
const AREAS = /^(integrations|logs|diagnostics|sensorHistory)\./;
const ALL = /^(integrations|logs|diagnostics|sensorHistory|simulated|settings)\./;
const WORDS = markedWordsFor(ALL);
const files = (words = WORDS) => ({ '../locales/fr.json': async () => ({ default: words }) });
const storage = () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} });
const wrap = (ui, wordFiles = files()) => <I18nProvider registry={REGISTRY} files={wordFiles} storage={storage()} browser={['en']}>{ui}</I18nProvider>;
const mount = (ui, options = {}, wordFiles) => renderAs(USER, wrap(ui, wordFiles), options);
const ready = () => waitFor(() => expect(document.documentElement.lang).toBe('fr'));
const DATA = ['MQTT', 'ESPHome', 'WebRTC', 'HLS', 'Nightlight', 'docker logs', 'docker logs nightlight', 'Camera A', 'ERROR', '50%', '20,0°C', '21,0°C', '22,0°C', '21,0', '24h', '°C', '%', '✕'];
const seen = new Set();
const record = () => {
  for (const el of document.body.querySelectorAll('*')) {
    if (el.textContent.length < 3000) seen.add(el.textContent.replace(/\s+/g, ' ').trim());
    for (const name of ['aria-label', 'title', 'placeholder', 'alt']) if (el.hasAttribute(name)) seen.add(el.getAttribute(name));
  }
};
let watcher;
beforeEach(() => {
  watcher = new MutationObserver(record);
  watcher.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
});
function leftovers(root = document.body, extra = []) {
  const splitSentences = [...root.querySelectorAll('*')].filter((el) => el.querySelector(':scope > strong, :scope > code, :scope > a')).map((el) => el.textContent.trim());
  return [...unmarked(root, [...DATA, ...extra], { splitSentences }), ...unmarkedAttributes(root, [...DATA, ...extra])]
    .filter((word) => !/^aria-label: (Close|Back to )/.test(word) && !/^\d+(?:\.\d+)?(?:°C|%)?$/.test(word));
}
afterEach(() => { record(); watcher.disconnect(); vi.restoreAllMocks(); });

describe('phase 2f: phrases reach integrations and logs', () => {
  test('the integrations hub translates its descriptions and each connection badge', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => path === '/esphome/devices'
      ? [{ enabled: true, status: { state: 'connected' } }]
      : { enabled: true, connected: false });
    const view = mount(<SettingsIntegrations />);
    await ready();
    expect(screen.getByText(`${MARKED}Set up phone alerts for motion and sound detection`)).toBeInTheDocument();
    expect(within(screen.getByText('MQTT').closest('.nav-row')).getByText(`${MARKED}Disconnected`)).toBeInTheDocument();
    expect(within(screen.getByText('ESPHome').closest('.nav-row')).getByText(`${MARKED}Connected`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
    view.unmount();
    vi.restoreAllMocks();
    vi.spyOn(api, 'get').mockImplementation(async (path) => path === '/esphome/devices' ? [] : { enabled: false });
    mount(<SettingsIntegrations />);
    await ready();
    expect(screen.getAllByText(`${MARKED}Off`)).toHaveLength(2);
  });

  test('the other badge words: MQTT connected, ESPHome disconnected', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => path === '/esphome/devices'
      ? [{ enabled: true, status: { state: 'error' } }]
      : { enabled: true, connected: true });
    mount(<SettingsIntegrations />);
    await ready();
    expect(await within(screen.getByText('MQTT').closest('.nav-row')).findByText(`${MARKED}Connected`)).toBeInTheDocument();
    expect(await within(screen.getByText('ESPHome').closest('.nav-row')).findByText(`${MARKED}Disconnected`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });

  test('★ a row takes the person on with the hub\'s name as the back label, in the language now showing (not typed English)', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(null);
    const { user } = mount(<SettingsIntegrations />);
    await ready();
    await user.click(screen.getByText('MQTT').closest('.nav-row'));
    expect(navigateSpy).toHaveBeenCalledWith('/settings/integrations/mqtt', { state: { from: { to: '/settings/integrations', label: `${MARKED}Integrations` } } });
    navigateSpy.mockClear();
  });

  test('the Logs page and LogViewer translate the empty, filtered and clear states', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ lines: [] });
    vi.spyOn(api, 'del').mockResolvedValue({});
    const { user } = mount(<SettingsLogs />);
    await ready();
    expect(screen.getByText(`${MARKED}Report a problem`)).toBeInTheDocument();
    expect(screen.getByText(`${MARKED}Recent logs`)).toBeInTheDocument();
    expect(await screen.findByText(`${MARKED}No log activity yet since the app last started.`)).toBeInTheDocument();
    expect(document.querySelector('.log-viewer__box').nextElementSibling.textContent).toContain(`${MARKED}Shows recent activity in memory since the app last started - for anything older, use docker logs nightlight.`);
    expect(leftovers()).toEqual([]);
    await user.click(screen.getByRole('button', { name: `${MARKED}Clear log` }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain(`${MARKED}Clear the recent logs shown here? This empties the in-app buffer (it doesn't affect docker logs) and can't be undone.`);
    expect(leftovers()).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: `${MARKED}Cancel` }));
  });

  test('the filter count and the no-match line are whole translated phrases', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ lines: ['ERROR from Camera A', 'ready'] });
    const { user } = mount(<LogViewer />);
    await ready();
    await screen.findByText(/ERROR from Camera A/);
    await user.type(screen.getByPlaceholderText(`${MARKED}Filter logs, e.g. a camera name or ERROR`), 'missing');
    expect(screen.getByText(`${MARKED}0 of 2`)).toBeInTheDocument();
    expect(screen.getByText(`${MARKED}Nothing matches that filter.`)).toBeInTheDocument();
    expect(leftovers(document.body, ['ERROR from Camera A', 'ready'])).toEqual([]);
  });

  test('the clear button translates its busy label while the delete is pending', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ lines: [] });
    let finish;
    vi.spyOn(api, 'del').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const { user } = mount(<LogViewer />);
    await ready();
    await user.click(screen.getByRole('button', { name: `${MARKED}Clear log` }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: `${MARKED}Clear log` }));
    expect(screen.getByRole('button', { name: `${MARKED}Clearing…` })).toBeDisabled();
    await act(async () => { finish({}); });
  });

  test('diagnostics safety copy and a browser download are translated without changing the bundle', async () => {
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(false);
    vi.spyOn(api, 'get').mockResolvedValue({ version: 'test' });
    URL.createObjectURL = vi.fn(() => 'blob:diagnostics');
    URL.revokeObjectURL = vi.fn();
    const { user } = mount(<DiagnosticsCard title="Report a problem" />);
    await ready();
    const help = document.querySelector('.camera-tile__sub');
    expect(help.textContent).toContain(`${MARKED}${MARKED}No passwords or tokens are included, and children, cameras and user accounts appear as Child 1, Camera 1 and User 1, with birthdays left out.`);
    expect(help.textContent).toContain(`${MARKED}It ${MARKED}does still include your camera and MQTT addresses and topics, your timezone, and the time of each event, which shows when a child slept, so open the file and review it before sharing.`);
    expect(help.textContent).toContain(`${MARKED}${MARKED}Report it privately instead of a public issue.`);
    // leftovers() lists a line that holds bold, code or a link whole, so the three plain sentences around them are pinned here.
    expect(help.textContent).toContain(`${MARKED}Hit a bug?`);
    expect(help.textContent).toContain(`${MARKED}Download a diagnostics bundle and attach it to a GitHub issue`);
    expect(help.textContent).toContain(`${MARKED}Found something sensitive in it anyway, or have a security concern?`);
    await user.click(screen.getByRole('button', { name: `${MARKED}Download diagnostics` }));
    expect(await screen.findByRole('button', { name: `${MARKED}Downloaded ✓` })).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/diagnostics', expect.any(Object));
    expect(leftovers(document.body, ['Report a problem'])).toEqual([]);
  });

  test.each([
    [false, true, true, `${MARKED}This version of the app can’t export files. Update to the latest app version and try again.`],
    [true, true, true, `${MARKED}Saved to your Downloads folder.`],
    [true, false, true, `${MARKED}Shared — pick "Save to Files" to keep a copy.`],
    [true, false, false, `${MARKED}Couldn't save the file on this device.`],
  ])('native export with plugins %s, Downloads %s and share %s shows translated result', async (hasExport, downloads, share, expected) => {
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(true);
    vi.spyOn(nativeBridge, 'hasFileExport').mockReturnValue(hasExport);
    vi.spyOn(nativeBridge, 'saveToDownloads').mockResolvedValue(downloads);
    vi.spyOn(nativeBridge, 'saveTextFile').mockResolvedValue(share);
    vi.spyOn(api, 'get').mockResolvedValue({ version: 'test' });
    const { user } = mount(<DiagnosticsCard />);
    await ready();
    await user.click(screen.getByRole('button', { name: `${MARKED}Download diagnostics` }));
    expect(await screen.findByText(expected)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });

  test('diagnostics: the busy label while the bundle is built, and the server\'s own failure text shown as it came', async () => {
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(false);
    let fail;
    vi.spyOn(api, 'get').mockImplementation(() => new Promise((resolve, reject) => { fail = reject; }));
    const { user } = mount(<DiagnosticsCard />);
    await ready();
    await user.click(screen.getByRole('button', { name: `${MARKED}Download diagnostics` }));
    expect(screen.getByRole('button', { name: `${MARKED}Preparing…` })).toBeDisabled();
    await act(async () => { fail(new Error('the server said no')); });
    expect(await screen.findByText('the server said no')).toBeInTheDocument();
    expect(leftovers(document.body, ['the server said no'])).toEqual([]);
  });

  test('diagnostics: a failure with no message at all is the page\'s own phrase', async () => {
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(false);
    vi.spyOn(api, 'get').mockRejectedValue(new Error(''));
    const { user } = mount(<DiagnosticsCard />);
    await ready();
    await user.click(screen.getByRole('button', { name: `${MARKED}Download diagnostics` }));
    expect(await screen.findByText(`${MARKED}Failed to build diagnostics`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });

  test('the log viewer shows the server\'s own failure text as it came', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('log service unavailable'));
    mount(<LogViewer />);
    await ready();
    expect(await screen.findByText('log service unavailable')).toBeInTheDocument();
    expect(leftovers(document.body, ['log service unavailable'])).toEqual([]);
  });

  test('sensor history: the collecting line with a camera name in it, walked while it is on screen', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ readings: [] });
    mount(<SensorHistoryCard camera={{ id: 'cam', name: 'Camera A' }} />, { settings: { temp_unit: 'C' } });
    await ready();
    const line = await screen.findByText(/Collecting data/);
    expect(line.textContent).toContain(`${MARKED}Collecting data — temperature and humidity will chart here once a few readings come in from `);
    expect(line.textContent).toContain('Camera A');
    expect(leftovers()).toEqual([]);
  });

  test('sensor history translates both a missing and a populated series, with a missing name guarded', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ readings: [] });
    const first = mount(<SensorHistoryCard camera={{ id: 'cam' }} />, { settings: { temp_unit: 'C' } });
    await ready();
    const empty = await screen.findByText(/Collecting data/);
    expect(empty.textContent).toContain(`${MARKED}Collecting data — temperature and humidity will chart here once a few readings come in from .`);
    expect(empty.textContent).not.toContain('{camera}');
    first.unmount();
    vi.restoreAllMocks();
    vi.spyOn(api, 'get').mockResolvedValue({ readings: [{ temperature: 20, humidity: 50 }, { temperature: 21, humidity: 51 }] });
    mount(<SensorHistoryCard camera={{ id: 'cam', name: 'Camera A' }} />, { settings: { temp_unit: 'C' } });
    await ready();
    expect(await screen.findByText(`${MARKED}Temperature`)).toBeInTheDocument();
    expect(screen.getByText(`${MARKED}low 20,0°C`)).toBeInTheDocument();
    expect(screen.getByText(`${MARKED}high 21,0°C`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });
});

describe('phase 2f: fallback and late language', () => {
  test('a missing French phrase falls back to English', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ lines: [] });
    mount(<LogViewer />, {}, files({ 'logs.autoRefresh': `${MARKED}Auto-refresh` }));
    await ready();
    expect(screen.getByText('No log activity yet since the app last started.')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('logs.empty');
  });

  test('a diagnostics failure set before French loads changes language after the gate opens', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(false);
    vi.spyOn(api, 'get').mockRejectedValue(new Error(''));
    const { user } = mount(<DiagnosticsCard />, {}, { '../locales/fr.json': async () => { await gate; return { default: WORDS }; } });
    await user.click(screen.getByRole('button', { name: 'Download diagnostics' }));
    expect(await screen.findByText('Failed to build diagnostics')).toBeInTheDocument();
    await act(async () => { release(); await gate; });
    await ready();
    expect(await screen.findByText(`${MARKED}Failed to build diagnostics`)).toBeInTheDocument();
  });

  test.each([
    [false, true, true, 'This version of the app can’t export files. Update to the latest app version and try again.'],
    [true, true, true, 'Saved to your Downloads folder.'],
    [true, false, true, 'Shared — pick "Save to Files" to keep a copy.'],
    [true, false, false, "Couldn't save the file on this device."],
  ])('a native message held in state re-translates after the gate: plugins %s, Downloads %s, share %s', async (hasExport, downloads, share, message) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(true);
    vi.spyOn(nativeBridge, 'hasFileExport').mockReturnValue(hasExport);
    vi.spyOn(nativeBridge, 'saveToDownloads').mockResolvedValue(downloads);
    vi.spyOn(nativeBridge, 'saveTextFile').mockResolvedValue(share);
    vi.spyOn(api, 'get').mockResolvedValue({ version: 'test' });
    const { user } = mount(<DiagnosticsCard />, {}, { '../locales/fr.json': async () => { await gate; return { default: WORDS }; } });
    await user.click(screen.getByRole('button', { name: 'Download diagnostics' }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    await act(async () => { release(); await gate; });
    await ready();
    expect(await screen.findByText(`${MARKED}${message}`)).toBeInTheDocument();
  });
});

describe('phase 2f: every owned phrase is reached', () => {
  const escape = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // The phrase must be a MARKED one (the stub's marker first, so English typed into the JSX cannot stand in for it) and must END at a word
  // boundary ("does" is not "doesn't"); a value at its very start is a short value with no marker in it.
  const reached = (phrase) => {
    const pattern = new RegExp(`${escape(MARKED)}${phrase.startsWith('{') ? '[^§]{1,40}?' : ''}${phrase.replace(/^\{[A-Za-z]+\}/, '').split(/\{[A-Za-z]+\}/).map(escape).join('[\\s\\S]*?')}(?![\\p{L}'’])`, 'u');
    return [...seen].some((text) => pattern.test(text));
  };
  const UNREACHABLE = {};
  test('each phrase appeared in a state the walker inspected', () => {
    if (seen.size === 0) return; // A filtered run of this test has no preceding renders.
    const missing = Object.entries(ENGLISH).filter(([key]) => AREAS.test(key)).flatMap(([key, value]) =>
      (typeof value === 'string' ? [value] : [value.one, value.other]).filter((phrase) => !reached(phrase)).map(() => key));
    expect(missing.filter((key) => !Object.hasOwn(UNREACHABLE, key))).toEqual([]);
    for (const key of Object.keys(UNREACHABLE)) expect(missing).toContain(key);
  });
});
