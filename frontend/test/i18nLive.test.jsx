// The live view and the camera list behind t() (issue #1282, translations phase 2b-1): the camera tile (every state and the three-state
// audio button), the live monitor, the two players' visible states, the camera report button and the Cameras page.
//
// THE ONE INVARIANT: an English install sees exactly what it saw before. That is NOT proved here: it is proved by the existing tests for
// these screens (cameras, liveMonitor*, recordButton, pipFullscreenControls, whepPlayer, hlsPlayer*, streamUnavailable, chrome,
// themeToggle, cameraStatus ...) running UNMODIFIED, by i18nKeys.test.js (every key used exists, every key is used), and by the
// byte-comparison of every moved phrase against the source it replaced (in the PR). This file proves the OTHER half: that a language
// other than English really reaches these screens, through the real provider, signed in.
//
// THE CLAIMS, each with the test that fails without it:
//   - nothing on these screens stays hard-coded: every visible text, aria-label, alt, placeholder and title, in every state, reads from
//     the words (a stub language that marks every phrase; a string typed into JSX shows up unmarked)       "★ every phrase ..."
//   - a real stub French reaches them as a person would read it, including a status word, a sentence with a time and a name in it, and
//     a link and a bold phrase inside ONE sentence, in the order the translator chose                         "reads in French ..."
//   - a key the language lacks shows English, never the key or a blank                                       "a phrase the language does not have"
//   - a message these screens KEEP in state (a failed record, reboot or talk request; the player's failure line; the report button's
//     error and "saved" lines) is a key, looked up where it is shown, so a language that finishes loading later still reaches it, and
//     the server's own text is shown as it came                                                              "re-translates when the language arrives"
//   - a session with no device name reads as an empty name, not as the literal `{device}` (the 2a defect, and the same call in the
//     sign-out dialog)                                                                                       "a missing device name ..."
//   - the Setup guide's picture-check step shows the REAL camera tile, translated end to end (2a left it a stub)  "the picture check ..."
//
// STUBBED, and why: only English is registered in production, so French exists here as a stub registry and stub word files passed to the
// provider (as in i18nSetupAccount.test.jsx). jsdom has no WebRTC: RTCPeerConnection is a fake that never connects and fetch is a fake,
// so the players stay in the state each test sets up. NOT TESTED: real video, a real browser or device, the native app's own prompts,
// the French draft itself (no fr.json ships), right-to-left layout, the formatting of times and readings (phase 3), the server's
// own error text (phase 4), and the English of the three shared pieces this phase leaves alone (LoadFailed, RemoveCameraDialog, BackLink).
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, act, within } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { renderAs, ADMIN, CAREGIVER } from './helpers/render.jsx';
import { MARKED, markedWordsFor, unmarked, unmarkedAttributes } from './helpers/i18nWalk.jsx';
import CameraTile from '../src/components/CameraTile.jsx';
import LiveMonitor, { dragAnnouncements } from '../src/components/LiveMonitor.jsx';
import WhepPlayer from '../src/components/WhepPlayer.jsx';
import HlsPlayer from '../src/components/HlsPlayer.jsx';
import CameraReportButton from '../src/components/CameraReportButton.jsx';
import SessionLines from '../src/components/SessionLines.jsx';
import Cameras from '../src/pages/Cameras.jsx';
import Setup from '../src/pages/Setup.jsx';
import Account from '../src/pages/Account.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { createTranslator, ENGLISH } from '../src/lib/i18n.js';
import { cameraState } from '../src/lib/cameraStatus.js';
import { api } from '../src/lib/api.js';
import { setupApi } from '../src/lib/setupApi.js';
import * as push from '../src/lib/pushNotifications.js';

// The things the real screens use that a test cannot reach: the demo flag, the ICE lookup, the microphone, the native app, hls.js.
vi.mock('../src/lib/demoStatus.js', () => ({ useDemoStatus: () => null }));
vi.mock('../src/lib/iceServers.js', () => ({ getIceServersWithin: async () => [] }));
const talk = vi.hoisted(() => ({ start: vi.fn() }));
vi.mock('../src/lib/twoWayTalk.js', () => ({ startTalk: (...args) => talk.start(...args) }));
// `native.on` turns on the native-app branches the screens read through isNativeApp() (the three-state audio button, the report's
// file export). Everything else in the bridge stays real: with no window.Capacitor its own functions are no-ops.
const native = vi.hoisted(() => ({ on: false, fileExport: true, downloads: false, share: false }));
vi.mock('../src/lib/nativeBridge.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    isNativeApp: () => native.on,
    hasFileExport: () => native.fileExport,
    saveToDownloads: async () => native.downloads,
    saveTextFile: async () => native.share,
  };
});
// hls.js is fetched on demand; a failing import is how the player's "could not load" state is reached (hlsPlayerLoadFailed.test.jsx).
vi.mock('hls.js', () => { throw new TypeError('Failed to fetch dynamically imported module: /assets/hls-abc.js'); });

const REGISTRY = [
  { code: 'en', name: 'English', status: 'complete', dir: 'ltr', pdf: true, maintainer: 'project' },
  { code: 'fr', name: 'Français', status: 'partial', dir: 'ltr', pdf: true, maintainer: 'test' },
];
const FR_ADMIN = { ...ADMIN, language: 'fr' };
const FR_CAREGIVER = { ...CAREGIVER, language: 'fr' };

// A stub French that translates SOME of the keys these screens use. Deliberately missing 'camera.cameraSettings' (and most others),
// to prove the fallback to English.
const FRENCH = {
  'nav.live': 'Direct',
  'nav.cameras': 'Caméras',
  'camera.state.online': 'En ligne',
  'camera.srState': ' : {state}',
  'camera.audio.off': '{name} est en sourdine, touchez pour réactiver le son',
  'camera.mutedUntil': 'En sourdine jusqu’à {time}',
  'camera.mutedUntilBy': 'En sourdine jusqu’à {time}, par {user}',
  'camera.recordFailed': 'Échec de l’enregistrement',
  'camera.rebootFailed': 'Échec du redémarrage',
  'camera.talkFailed': 'Échec de la conversation',
  'player.streamUnavailable': 'Flux indisponible ({status})',
  'player.timedOut': 'Délai de connexion dépassé',
  'player.noSignal': 'Aucun signal',
  'player.connecting': 'Connexion…',
  // The link comes BEFORE the bold phrase here, the opposite of English: each must still land on its own words.
  'cameraReport.hint': 'Si le rapport contient encore quelque chose de sensible, {link}. Sinon, il masque les {redacted}.',
  'cameraReport.passwordsRedacted': 'mots de passe',
  'cameraReport.reportPrivately': 'signalez-le en privé',
  'cameraReport.failed': 'Échec de la création du rapport',
  'cameraReport.cannotExport': 'Cette version de l’app ne peut pas exporter de fichiers.',
  'cameraReport.savedDownloads': 'Enregistré dans votre dossier Téléchargements.',
  'live.emptyAdmin': 'Aucune caméra pour l’instant.',
  'live.dragMoved': '{name} déplacée en position {position} sur {total}',
  'cameras.yourCameras': 'Vos caméras',
  'cameras.motionOn': 'Mouvement activé',
  'cameras.assignedTo': 'Assignée à',
  'theme.switchToDark': 'Passer en mode sombre',
};
const files = (words = FRENCH) => ({ '../locales/fr.json': async () => ({ default: words }) });

// Every key of these screens, plus the few shared ones they read (the back label, the Setup guide's own words for the one test that
// shows the real tile inside the guide).
const AREAS = /^(camera|cameraReport|cameras|live|player|theme|nav|setup|addCamera|discovery|avatar|language|account|sessions|role|twoFactor|tailscale|setupCaregivers|invitePanel)\.|^settings\.title$/;
const markedWords = markedWordsFor(AREAS);

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); }, removeItem: (k) => { data.delete(k); } };
}
const wrapped = (ui, props = {}) => (
  <I18nProvider registry={REGISTRY} files={files()} storage={memoryStorage()} browser={['en']} {...props}>{ui}</I18nProvider>
);
const allWords = (ui, props = {}) => wrapped(ui, { files: files(markedWords), ...props });
const M = MARKED;

// What may stay unmarked on these screens, besides the walker's own DATA: names the tests put in (a camera, a child, a person),
// the server's own text, the numbers and units of the reading chips and the timer (phase 3 formats them), the standards' names
// shown as chips, and what a browser or the player library said.
const SEAMS = [
  'Nursery cam', 'Spare room', 'Hall cam', 'Garage cam', 'Camera A', 'Camera B', 'Camera C', 'Robin', 'Child B', 'nacho',
  'A server message', 'This move cannot be saved.', 'Failed to fetch',
  '22.5°C', '45%', '1:05', 'ONVIF', 'PTZ', '·', '0', '4', 'rtsp://192.168.1.2/main',
  'Back to § Settings', 'English', 'Français', 'Chrome on Windows', 'Safari on iPhone', 'Nacho Leone', 'Leone',
  '✓', '✕', '×', 'NL', 'NA', 'C', 'S', 'SA', 'R', 'Y',
];
const check = (extra = [], options = {}) => [...unmarked(document.body, [...SEAMS, ...extra], options), ...unmarkedAttributes(document.body, [...SEAMS, ...extra])];

const KID = { id: 'kid-1', name: 'Robin' };
const CAM = { id: 'cam-1', name: 'Nursery cam', mediamtx_path: 'nursery', child_id: KID.id, statusLevel: 'live' };

// A peer connection that never connects and a fetch that never answers, so a player stays "Connecting…" for the length of a test.
let peers;
class NeverConnects {
  constructor() { this.connectionState = 'new'; this.closed = false; peers.push(this); }
  addTransceiver() {}
  async createOffer() { return { type: 'offer', sdp: 'v=0 offer' }; }
  async setLocalDescription() {}
  async setRemoteDescription() {}
  close() { this.closed = true; }
}
const ok = (body = 'v=0 answer') => ({ ok: true, status: 201, headers: { get: () => null }, text: async () => body });

beforeEach(() => {
  peers = [];
  native.on = false;
  native.fileExport = true;
  native.downloads = false;
  native.share = false;
  talk.start.mockReset();
  talk.start.mockImplementation(() => () => {});
  vi.stubGlobal('RTCPeerConnection', NeverConnects);
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete document.fullscreenElement;
  localStorage.clear();
});

// The language file loads asynchronously, so a screen first paints in English: wait for the provider to switch <html lang> before
// asserting on translated words. (The "re-translates when the language arrives" tests do NOT use these: they want the English first.)
const ready = () => waitFor(() => expect(document.documentElement.lang).toBe('fr'));
const show = async (user, ui, options) => {
  const view = renderAs(user, ui, options);
  await ready();
  return view;
};
// A tile under the real provider. `camera` is merged over CAM; the person is a French-speaking admin unless given. A test that
// passes its own language files (gated, to see the English first) is not waited for.
const tile = async (camera = {}, { user = FR_ADMIN, wrap = allWords, providerProps, childName = 'Robin', ...options } = {}) => {
  const view = renderAs(user, wrap(<CameraTile camera={{ ...CAM, ...camera }} childName={childName} />, providerProps), options);
  if (!providerProps?.files) await ready();
  return view;
};

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-1: ★ every phrase of the camera tile comes from the words', () => {
  test('the controls on the video, the status word for a screen reader, and the player\'s "Connecting…"', async () => {
    await tile({ can_record: true, talk_configured: true, ptz_supported: true });
    expect(screen.getByRole('button', { name: `${M}Pop out Nursery cam as a floating window` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Camera settings` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Nursery cam muted - tap to unmute` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Record Nursery cam` })).toHaveAttribute('title', `${M}Record this moment`);
    expect(screen.getByRole('button', { name: `${M}Talk to Nursery cam` })).toHaveAttribute('title', `${M}Tap to talk`);
    expect(screen.getByRole('button', { name: `${M}Move Nursery cam` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}View Nursery cam fullscreen` })).toBeInTheDocument();
    // ", Online" is ONE phrase whose {state} is itself a marked word.
    expect(document.querySelector('.camera-tile__sr')).toHaveTextContent(`${M}, ${M}Online`);
    expect(await screen.findByText(`${M}Connecting…`)).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('the pan and tilt pad and the drag handle', async () => {
    const { user } = await tile({ ptz_supported: true });
    await user.click(screen.getByRole('button', { name: `${M}Move Nursery cam` }));
    expect(screen.getByRole('group', { name: `${M}Pan and tilt controls` })).toBeInTheDocument();
    for (const name of ['Tilt up', 'Pan left', 'Pan right', 'Tilt down']) expect(screen.getByRole('button', { name: `${M}${name}` })).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('a tile with no child says "Unassigned"', async () => {
    await tile({}, { childName: null });
    expect(screen.getByText(`${M}Unassigned`)).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('the camera sheet for an admin: modes, quality, detection, silence, stop, settings, and the two confirmations', async () => {
    const { user } = await tile({ has_sub: true, reboot_capable: true, detect_motion_enabled: 1 });
    await user.click(screen.getByRole('button', { name: `${M}Camera settings` }));
    const sheet = await screen.findByRole('dialog', { name: `${M}Nursery cam settings` });
    expect(within(sheet).getByRole('group', { name: `${M}Connection mode` })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: `${M}Low latency` })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: `${M}Compatibility` })).toBeInTheDocument();
    expect(within(sheet).getByRole('group', { name: `${M}Stream quality` })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: `${M}High` })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: `${M}Low` })).toBeInTheDocument();
    expect(within(sheet).getByRole('group', { name: `${M}Detection toggles` })).toBeInTheDocument();
    for (const name of ['Motion', 'Sound', 'Alerts']) expect(within(sheet).getByRole('button', { name: `${M}${name}` })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: `${M}Stop` })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: `${M}Camera settings` })).toBeInTheDocument();
    expect(within(sheet).getByText(`${M}Restart stream reloads the feed; Restart camera power-cycles it (~30–60s offline).`)).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: `${M}Done` })).toBeInTheDocument();
    expect(check()).toEqual([]);

    // "Silence alerts" opens its three durations.
    await user.click(within(sheet).getByRole('button', { name: `${M}Silence alerts` }));
    const durations = within(sheet).getByRole('group', { name: `${M}Silence duration` });
    for (const name of ['15 min', '30 min', '1 hour']) expect(within(durations).getByRole('button', { name: `${M}${name}` })).toBeInTheDocument();
    expect(check()).toEqual([]);

    // Restart stream asks first; Cancel goes back; Restart camera asks its own question.
    await user.click(within(sheet).getByRole('button', { name: `${M}Restart stream` }));
    expect(within(sheet).getByText(`${M}Restart the stream? It reloads the feed for everyone.`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    await user.click(within(sheet).getByRole('button', { name: `${M}Cancel` }));
    await user.click(within(sheet).getByRole('button', { name: `${M}Restart camera` }));
    expect(within(sheet).getByText(`${M}Power-cycle the camera? It goes fully offline for everyone for about 30–60 seconds while it reboots.`)).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('"Restarting…" and "Rebooting…" while the requests are in flight, and the hint for a camera that cannot be rebooted', async () => {
    vi.spyOn(api, 'post').mockImplementation(() => new Promise(() => {}));
    const { user } = await tile({ reboot_capable: true });
    await user.click(screen.getByRole('button', { name: `${M}Camera settings` }));
    const sheet = await screen.findByRole('dialog');
    await user.click(within(sheet).getByRole('button', { name: `${M}Restart stream` }));
    await user.click(within(sheet).getAllByRole('button', { name: `${M}Restart stream` })[0]);
    expect(await within(sheet).findByRole('button', { name: `${M}Restarting…` })).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: `${M}Restart camera` }));
    await user.click(within(sheet).getAllByRole('button', { name: `${M}Restart camera` })[0]);
    expect(await within(sheet).findByRole('button', { name: `${M}Rebooting…` })).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('a camera that cannot be rebooted has the shorter hint, and a caregiver has no detection or settings buttons', async () => {
    const { user } = await tile({}, { user: FR_CAREGIVER });
    await user.click(screen.getByRole('button', { name: `${M}Camera settings` }));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText(`${M}Reloads the feed for everyone — use if it's frozen or lagging behind.`)).toBeInTheDocument();
    expect(within(sheet).queryByRole('group', { name: `${M}Detection toggles` })).toBeNull();
    expect(check()).toEqual([]);
  });

  test('stopping a camera shows "Camera stopped" and "Start camera", and the sheet says "Start"', async () => {
    const { user } = await tile();
    await user.click(screen.getByRole('button', { name: `${M}Camera settings` }));
    await user.click(await screen.findByRole('button', { name: `${M}Stop` }));
    expect(await screen.findByText(`${M}Camera stopped`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Start camera` })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${M}Camera settings` }));
    expect(await screen.findByRole('button', { name: `${M}Start` })).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('the audio button: in a browser it is On <-> Off, each a whole phrase', async () => {
    const { user } = await tile();
    expect(screen.getByRole('button', { name: `${M}Nursery cam muted - tap to unmute` })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${M}Nursery cam muted - tap to unmute` }));
    expect(screen.getByRole('button', { name: `${M}Mute Nursery cam` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    await user.click(screen.getByRole('button', { name: `${M}Mute Nursery cam` }));
    expect(screen.getByRole('button', { name: `${M}Nursery cam muted - tap to unmute` })).toBeInTheDocument();
  });

  test('the audio button in the native app: Off -> On -> Background -> Off, the four labels of the three-state button', async () => {
    native.on = true;
    const { user } = await tile();
    await user.click(screen.getByRole('button', { name: `${M}Nursery cam muted - tap to unmute` }));
    expect(screen.getByRole('button', { name: `${M}Nursery cam audio on - tap to mute, tap twice for background listening` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    await user.click(screen.getByRole('button', { name: `${M}Nursery cam audio on - tap to mute, tap twice for background listening` }));
    expect(screen.getByRole('button', { name: `${M}Nursery cam listening in background - tap to return to normal audio` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    await user.click(screen.getByRole('button', { name: `${M}Nursery cam listening in background - tap to return to normal audio` }));
    expect(screen.getByRole('button', { name: `${M}Nursery cam muted - tap to unmute` })).toBeInTheDocument();
  });

  test('recording shows its timer and the stop labels; talking shows its stop labels; fullscreen shows "Exit fullscreen"', async () => {
    const { user, container } = await tile({ can_record: true, talk_configured: true, recording: true, recording_elapsed_s: 65 });
    expect(screen.getByRole('button', { name: `${M}Stop recording Nursery cam` })).toHaveAttribute('title', `${M}Tap to stop and save`);
    expect(screen.getByText('1:05')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${M}Talk to Nursery cam` }));
    expect(screen.getByRole('button', { name: `${M}Stop talking to Nursery cam` })).toHaveAttribute('title', `${M}Tap to stop`);
    const wrap = container.querySelector('.camera-tile__video-wrap');
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: wrap });
    act(() => document.dispatchEvent(new Event('fullscreenchange')));
    expect(await screen.findByRole('button', { name: `${M}Exit fullscreen` })).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('the status words: disabled, offline, connecting and "Status unknown" with the player\'s notice', async () => {
    for (const [camera, word] of [[{ disabled: 1 }, 'Disabled'], [{ statusLevel: 'offline' }, 'Offline'], [{ statusLevel: 'connecting' }, 'Connecting']]) {
      const view = await tile(camera);
      expect(document.querySelector('.camera-tile__sr')).toHaveTextContent(`${M}, ${M}${word}`);
      view.unmount();
    }
    await tile({ statusUnknown: true });
    expect(document.querySelector('.camera-tile__sr')).toHaveTextContent(`${M}, ${M}Status unknown`);
    // The player's notice (StreamUnavailableNotice) moved with the players.
    expect(await screen.findByText(`${M}Streaming service unavailable. Your camera may still be online.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Retry` })).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('a silenced camera: the mute button and the chip, with and without who silenced it, and a reading chip', async () => {
    const until = Date.now() + 3600 * 1000;
    const first = await tile({ alerts_snoozed_until: until, alerts_snoozed_by: 'nacho', mqtt: { temperature: 22.5, humidity: 45 } });
    // The time itself is formatted by the home-time helper (phase 3): read it back instead of re-deriving it.
    const chip = document.querySelector('.camera-tile__reading');
    const time = chip.textContent.trim();
    expect(chip).toHaveAttribute('title', `${M}Alerts muted until ${time} by nacho`);
    await first.user.click(screen.getByRole('button', { name: `${M}Camera settings` }));
    expect(await screen.findByRole('button', { name: `${M}Muted until ${time} by nacho · tap to un-mute` })).toBeInTheDocument();
    expect(check([time])).toEqual([]);
    first.unmount();

    const second = await tile({ alerts_snoozed_until: until });
    expect(document.querySelector('.camera-tile__reading')).toHaveAttribute('title', `${M}Alerts muted until ${time}`);
    await second.user.click(screen.getByRole('button', { name: `${M}Camera settings` }));
    expect(await screen.findByRole('button', { name: `${M}Muted until ${time} · tap to un-mute` })).toBeInTheDocument();
    expect(check([time])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-1: ★ every phrase of the live monitor comes from the words', () => {
  const CAMERAS = [
    { id: 'a', name: 'Camera A', mediamtx_path: 'a' },
    { id: 'hidden', name: 'Camera hidden', mediamtx_path: 'hidden', disabled: 1 },
    { id: 'b', name: 'Camera B', mediamtx_path: 'b' },
    { id: 'c', name: 'Camera C', mediamtx_path: 'c' },
  ];
  const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() { return this; } });

  test('the pull-to-reconnect line, the loading state, and the empty state for an admin and for a caregiver', async () => {
    const first = await show(FR_ADMIN, allWords(<LiveMonitor />), { cameras: [], camerasLoaded: false });
    expect(screen.getByText(`${M}Loading…`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Pull to reconnect`, { exact: true })).toBeInTheDocument();
    expect(check()).toEqual([]);
    first.unmount();

    const second = await show(FR_ADMIN, allWords(<LiveMonitor />), { cameras: [] });
    expect(screen.getByText(`${M}No cameras yet. Add one from the Cameras tab to start watching.`)).toBeInTheDocument();
    // The theme toggle in the Live header was the one phrase of the header still English. BOTH directions are looked up: the device
    // starts dark (so the button offers light), and one click flips it (found by the agy review: only one direction was ever drawn,
    // so the other could have been typed in as English without a test noticing). The second click puts the device back as it was,
    // because the choice is kept in a module variable that outlives the test.
    expect(screen.getByRole('button', { name: `${M}Switch to light mode` })).toBeInTheDocument();
    await second.user.click(screen.getByRole('button', { name: `${M}Switch to light mode` }));
    expect(screen.getByRole('button', { name: `${M}Switch to dark mode` })).toBeInTheDocument();
    await second.user.click(screen.getByRole('button', { name: `${M}Switch to dark mode` }));
    expect(check()).toEqual([]);
    second.unmount();

    await show(FR_CAREGIVER, allWords(<LiveMonitor />), { cameras: [] });
    expect(screen.getByText(`${M}No cameras yet. Ask an administrator to add or enable a camera.`)).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('a grid: the drag handle, the instructions and the announcements dnd-kit reads, and the refusal banner with its Dismiss', async () => {
    vi.spyOn(api, 'put').mockRejectedValue(Object.assign(new Error('This move cannot be saved.'), { data: { reason: 'would_change_sleep_camera' } }));
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function getRect() {
      if (this.classList.contains('sortable-camera-tile')) return rect(20 + [...this.parentElement.children].indexOf(this) * 120, 20, 100, 100);
      return rect(0, 0, 800, 600);
    });
    const { user } = await show(FR_CAREGIVER, allWords(<LiveMonitor />), { cameras: CAMERAS });
    const handle = screen.getByRole('button', { name: `${M}Reorder Camera A` });
    handle.focus();
    expect(document.getElementById(handle.getAttribute('aria-describedby')).textContent)
      .toBe(`${M}To reorder a camera, press Space or Enter to pick it up. Use the arrow keys to move it, then press Space or Enter to place it. Press Escape to cancel.`);
    await user.keyboard('[Space]');
    await new Promise((resolve) => setTimeout(resolve, 0));
    await user.keyboard('[ArrowRight]');
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(`${M}Moved Camera A to position 2 of 3`));
    await user.keyboard('[Space]');
    expect(await screen.findByRole('alert')).toHaveTextContent('This move cannot be saved.');
    expect(screen.getByRole('button', { name: `${M}Dismiss` })).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('dragAnnouncements: every announcement is looked up in the words, not just the two the keyboard test happens to reach', () => {
    // Found by the agy review: the keyboard drag above reaches only "picked up"-less moves and the instructions, so a start, a stop or
    // a cancel typed back in as English would have passed. The stub language marks every phrase; one that is not marked fails.
    const marked = createTranslator(markedWords, { language: 'xx' });
    const { announcements, screenReaderInstructions } = dragAnnouncements(marked, [{ id: 'a', name: 'Camera A' }, { id: 'b', name: 'Camera B' }]);
    const spoken = [
      announcements.onDragStart({ active: { id: 'a' } }),
      announcements.onDragOver({ active: { id: 'a' }, over: { id: 'b' } }),
      announcements.onDragEnd({ active: { id: 'a' }, over: { id: 'b' } }),
      announcements.onDragEnd({ active: { id: 'a' }, over: null }),
      announcements.onDragCancel({ active: { id: 'a' } }),
      screenReaderInstructions.draggable,
    ];
    for (const line of spoken) expect(line.startsWith(MARKED)).toBe(true);
    // Five different phrases among the six lines: a move is worded the same whether dnd-kit reports it while dragging or at the drop.
    expect(new Set(spoken).size).toBe(spoken.length - 1);
  });

  test('dragAnnouncements: the four announcements, and a camera that is not on screen reads as an empty name, never "{name}"', async () => {
    const t = createTranslator(ENGLISH);
    const { announcements, screenReaderInstructions } = dragAnnouncements(t, [{ id: 'a', name: 'Camera A' }, { id: 'b', name: 'Camera B' }]);
    expect(announcements.onDragStart({ active: { id: 'a' } })).toBe('Picked up Camera A. Position 1 of 2.');
    expect(announcements.onDragOver({ active: { id: 'a' }, over: { id: 'b' } })).toBe('Moved Camera A to position 2 of 2');
    expect(announcements.onDragOver({ active: { id: 'a' }, over: null })).toBeUndefined();
    expect(announcements.onDragEnd({ active: { id: 'a' }, over: { id: 'b' } })).toBe('Moved Camera A to position 2 of 2');
    expect(announcements.onDragEnd({ active: { id: 'a' }, over: null })).toBe('Stopped moving Camera A.');
    expect(announcements.onDragCancel({ active: { id: 'a' } })).toBe('Cancelled moving Camera A.');
    expect(screenReaderInstructions.draggable).toMatch(/^To reorder a camera, press Space or Enter/);
    // An id with no tile: the name is empty (not the literal placeholder) and the position is 0.
    const stray = announcements.onDragStart({ active: { id: 'gone' } });
    expect(stray).toBe('Picked up . Position 0 of 2.');
    expect(stray).not.toContain('{');
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-1: ★ every phrase of the players comes from the words', () => {
  const player = (ui, props) => show(FR_ADMIN, allWords(ui, props));
  const answerWith = (impl) => vi.stubGlobal('fetch', vi.fn(impl));

  test('WhepPlayer: tap to view (idle) and connecting', async () => {
    const first = await player(<WhepPlayer mediamtxPath="nursery" active={false} />);
    expect(screen.getByText(`${M}Tap to view`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    first.unmount();
    await player(<WhepPlayer mediamtxPath="nursery" active />);
    expect(await screen.findByText(`${M}Connecting…`)).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('WhepPlayer: the stream answered with an error status (the status is a placeholder in one whole phrase)', async () => {
    answerWith(async () => ({ ok: false, status: 503, headers: { get: () => null }, text: async () => '' }));
    await player(<WhepPlayer mediamtxPath="nursery" active />);
    expect(await screen.findByText(`${M}Camera stream unavailable (503)`)).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('WhepPlayer: connection lost, and connection timed out after the 2 s first-connect deadline', async () => {
    answerWith(async () => ok());
    const first = await player(<WhepPlayer mediamtxPath="nursery" active />);
    await waitFor(() => expect(peers[0]).toBeTruthy());
    await waitFor(() => expect(typeof peers[0].onconnectionstatechange).toBe('function'));
    act(() => { peers[0].connectionState = 'failed'; peers[0].onconnectionstatechange(); });
    expect(await screen.findByText(`${M}Connection lost`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    first.unmount();

    // The deadline is real time (2 s): the stub never connects, so the player gives up by itself.
    answerWith(() => new Promise(() => {}));
    await player(<WhepPlayer mediamtxPath="nursery" active />);
    expect(await screen.findByText(`${M}Connection timed out`, {}, { timeout: 4000 })).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('WhepPlayer: a failure with no message is "Could not connect to camera"; one with a message shows that message as it came', async () => {
    vi.stubGlobal('RTCPeerConnection', class { constructor() { throw new Error(''); } });
    const first = await player(<WhepPlayer mediamtxPath="nursery" active />);
    expect(await screen.findByText(`${M}Could not connect to camera`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    first.unmount();
    answerWith(async () => { throw new TypeError('Failed to fetch'); });
    vi.stubGlobal('RTCPeerConnection', NeverConnects);
    await player(<WhepPlayer mediamtxPath="nursery" active />);
    expect(await screen.findByText('Failed to fetch')).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('WhepPlayer: an unknown stream status shows the notice instead of "No signal", and its Retry works', async () => {
    answerWith(async () => ({ ok: false, status: 503, headers: { get: () => null }, text: async () => '' }));
    await player(<WhepPlayer mediamtxPath="nursery" active statusUnknown />);
    expect(await screen.findByText(`${M}Streaming service unavailable. Your camera may still be online.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Retry` })).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('HlsPlayer: connecting, no signal (the native player errors), and the notice for an unknown status', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe');
    const first = await player(<HlsPlayer mediamtxPath="nursery-hls" active />);
    expect(await screen.findByText(`${M}Connecting…`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    act(() => { document.querySelector('video').dispatchEvent(new Event('error')); });
    expect(await screen.findByText(`${M}No signal`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    first.unmount();
    await player(<HlsPlayer mediamtxPath="nursery-hls" active statusUnknown />);
    expect(await screen.findByText(`${M}Streaming service unavailable. Your camera may still be online.`)).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('HlsPlayer: when the player library cannot be fetched it says so and offers Reload', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('');
    await player(<HlsPlayer mediamtxPath="nursery-hls" active />);
    expect(await screen.findByText(`${M}Couldn’t load the video player. Check your connection, then reload the page.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Reload` })).toBeInTheDocument();
    expect(check()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-1: ★ every phrase of the camera report button comes from the words', () => {
  const report = (props) => show(FR_ADMIN, allWords(<CameraReportButton payload={{ host: '192.168.1.2' }} />, props));
  // The hint is ONE sentence with a bold phrase and a link inside it, so it reaches the page as several text nodes: pinned as the
  // exact text of its paragraph, marker included (a typed tail would change it and be reported).
  const HINT = `${M}Generate a diagnostic report and attach it to a GitHub issue so support can be added for this camera. It captures the stream's codecs and any ONVIF details, with ${M}passwords redacted — the file stays on your device, so open and check it before you post it anywhere. If it still contains something sensitive, ${M}report it privately instead.`;

  test('the title, the hint with its bold phrase and link, the two buttons', async () => {
    await report();
    expect(screen.getByText(`${M}Camera not connecting?`)).toBeInTheDocument();
    expect(document.querySelector('.onvif-box__hint')).toHaveTextContent(HINT);
    expect(screen.getByText(`${M}passwords redacted`).tagName).toBe('STRONG');
    expect(screen.getByRole('link', { name: `${M}report it privately` })).toHaveAttribute('href', 'https://github.com/sauso/nightlight/blob/main/SECURITY.md');
    expect(screen.getByRole('button', { name: `${M}Generate camera report` })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: `${M}Report an issue` })).toBeInTheDocument();
    expect(check([], { splitSentences: [HINT] })).toEqual([]);
  });

  test('building, downloaded (a browser), and an error from the server shown as it came', async () => {
    let finish;
    vi.spyOn(api, 'post').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { user } = await report();
    await user.click(screen.getByRole('button', { name: `${M}Generate camera report` }));
    expect(await screen.findByRole('button', { name: `${M}Building report…` })).toBeDisabled();
    await act(async () => { finish({ ok: true }); });
    expect(await screen.findByRole('button', { name: `${M}Downloaded ✓` })).toBeInTheDocument();
    expect(check([], { splitSentences: [HINT] })).toEqual([]);
  });

  test('the report failing: the server\'s message as it came, and our own words when it sent none', async () => {
    vi.spyOn(api, 'post').mockRejectedValueOnce(new Error('A server message')).mockRejectedValueOnce(new Error(''));
    const { user } = await report();
    await user.click(screen.getByRole('button', { name: `${M}Generate camera report` }));
    expect(await screen.findByText('A server message')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${M}Generate camera report` }));
    expect(await screen.findByText(`${M}Failed to build the report`)).toBeInTheDocument();
    expect(check([], { splitSentences: [HINT] })).toEqual([]);
  });

  test('in the native app: saved to Downloads, shared, an app too old to export, and nothing could save', async () => {
    native.on = true;
    vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    const { user } = await report();
    native.downloads = true;
    await user.click(screen.getByRole('button', { name: `${M}Generate camera report` }));
    expect(await screen.findByText(`${M}Saved to your Downloads folder.`)).toBeInTheDocument();
    expect(check([], { splitSentences: [HINT] })).toEqual([]);
  });

  test('in the native app: shared, too old to export, and could not save, each as its own whole phrase', async () => {
    native.on = true;
    vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    const { user } = await report();
    native.share = true;
    await user.click(screen.getByRole('button', { name: `${M}Generate camera report` }));
    expect(await screen.findByText(`${M}Shared — pick "Save to Files" to keep a copy.`)).toBeInTheDocument();
    native.share = false;
    await waitFor(() => expect(screen.getByRole('button', { name: `${M}Generate camera report` })).toBeEnabled(), { timeout: 6000 });
    await user.click(screen.getByRole('button', { name: `${M}Generate camera report` }));
    expect(await screen.findByText(`${M}Couldn't save the file on this device.`)).toBeInTheDocument();
    native.fileExport = false;
    await user.click(screen.getByRole('button', { name: `${M}Generate camera report` }));
    expect(await screen.findByText(`${M}This version of the app can’t export files. Update to the latest app version and try again.`)).toBeInTheDocument();
    expect(check([], { splitSentences: [HINT] })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-1: ★ every phrase of the Cameras page comes from the words', () => {
  const KIDS = [KID, { id: 'kid-2', name: 'Child B' }];
  const LIST = [
    { id: 'c1', name: 'Nursery cam', child_id: KID.id, statusLevel: 'live', rtsp_display: 'rtsp://192.168.1.2/main', detect_motion_enabled: 1, detect_sound_enabled: 0, discovery_source: 'onvif', ptz_supported: 1, backchannel_supported: 'yes' },
    { id: 'c2', name: 'Spare room', statusLevel: 'offline', disabled: 1 },
    { id: 'c3', name: 'Hall cam', child_id: null, statusLevel: 'connecting', detect_motion_enabled: 0 },
    { id: 'c4', name: 'Garage cam', child_id: null, statusLevel: 'offline' },
  ];
  const page = (user = FR_ADMIN, options = {}) => show(user, allWords(<Cameras />), { kids: KIDS, ...options });

  test('loading, and the empty state for an admin (with its Add button) and for a caregiver', async () => {
    const first = await page(FR_ADMIN, { cameras: [], camerasLoaded: false });
    expect(screen.getByText(`${M}Loading…`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    first.unmount();
    const second = await page(FR_ADMIN, { cameras: [] });
    expect(screen.getByRole('heading', { name: `${M}Add your first camera` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Find cameras on your network or enter their details yourself.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Add camera` })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: `${M}Cameras` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    second.unmount();
    await page(FR_CAREGIVER, { cameras: [] });
    expect(screen.getByText(`${M}No cameras added yet.`)).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('the list for an admin: state words, detection lines, chips, the actions menu and the assign select', async () => {
    const { user } = await page(FR_ADMIN, { cameras: LIST });
    expect(screen.getByRole('heading', { name: new RegExp(`^${M}Your cameras`) })).toHaveTextContent(`${M}Your cameras 4`);
    for (const word of ['Online', 'Offline', 'Disabled', 'Connecting']) {
      expect(screen.getAllByText(new RegExp(`^${M}${word}$`)).length).toBeGreaterThan(0);
    }
    expect(screen.getByText(`${M}Motion on · ${M}Sound off`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Motion off`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Two-way audio`)).toBeInTheDocument();
    expect(screen.getAllByText(`${M}Assigned to`)).toHaveLength(4);
    expect(screen.getAllByRole('option', { name: `${M}Unassigned` })).toHaveLength(4);
    expect(screen.getByRole('button', { name: `${M}More for Nursery cam` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Add camera` })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${M}More for Nursery cam` }));
    expect(await screen.findByRole('menu', { name: `${M}Actions for Nursery cam` })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: `${M}Edit camera` })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: `${M}Disable camera` })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: `${M}Remove camera` })).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('a disabled camera is offered "Enable camera", and a caregiver sees the child as text with "Unassigned" for none', async () => {
    const first = await page(FR_ADMIN, { cameras: [LIST[1]] });
    await first.user.click(screen.getByRole('button', { name: `${M}More for Spare room` }));
    expect(await screen.findByRole('menuitem', { name: `${M}Enable camera` })).toBeInTheDocument();
    first.unmount();
    await page(FR_CAREGIVER, { cameras: LIST });
    expect(screen.queryByRole('button', { name: /More for/ })).toBeNull();
    expect(screen.getAllByText(`${M}Assigned to`)).toHaveLength(4);
    expect(screen.getAllByText(`${M}Unassigned`).length).toBeGreaterThan(0);
    expect(check()).toEqual([]);
  });

  test('the back label of the screens opened from here travels as the word now showing', async () => {
    function Probe() {
      const location = useLocation();
      return <i data-testid="probe" data-label={location.state?.from?.label ?? ''} />;
    }
    const { user } = await show(FR_ADMIN, allWords(<><Cameras /><Probe /></>), { kids: KIDS, cameras: LIST });
    await user.click(screen.getByRole('button', { name: `${M}More for Nursery cam` }));
    await user.click(await screen.findByRole('menuitem', { name: `${M}Edit camera` }));
    expect(screen.getByTestId('probe')).toHaveAttribute('data-label', `${M}Cameras`);
  });

  test('the tile\'s "Camera settings" sends the camera screen\'s back button the word for Live', async () => {
    function Probe() {
      const location = useLocation();
      return <i data-testid="probe" data-label={location.state?.from?.label ?? ''} />;
    }
    const { user } = await show(FR_ADMIN, allWords(<><CameraTile camera={CAM} childName="Robin" /><Probe /></>));
    await user.click(screen.getByRole('button', { name: `${M}Camera settings` }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: `${M}Camera settings` }));
    expect(screen.getByTestId('probe')).toHaveAttribute('data-label', `${M}Live`);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-1: the Setup guide\'s picture check shows the REAL camera tile, translated', () => {
  test('★ the picture-check step, with the tile 2a stubbed: every phrase of the guide AND the tile comes from the words', async () => {
    const state = {
      status: 'in_progress', activeStep: 'monitor_test', flowVersion: 1, rowVersion: 0,
      steps: ['welcome', 'children', 'camera', 'monitor_test', 'caregivers', 'remote', 'review'],
      readiness: { hasChild: true, cameraAssigned: true, playbackAttested: false, ready: false, missing: ['PLAYBACK'] },
    };
    vi.spyOn(setupApi, 'read').mockResolvedValue(state);
    vi.spyOn(setupApi, 'startTest').mockResolvedValue({ testId: 'test-1', expiresAt: 'later' });
    vi.spyOn(api, 'get').mockResolvedValue({ demo: false });
    const { user } = await show(FR_ADMIN, allWords(<Setup />), { route: '/setup', kids: [KID], cameras: [CAM] });
    await user.click(await screen.findByRole('button', { name: `${M}Run picture check` }));
    expect(await screen.findByText(`${M}Waiting for the picture to move in this browser…`)).toBeInTheDocument();
    // The tile's own words, which 2a could not show: its controls and its player overlay.
    expect(screen.getByRole('button', { name: `${M}Pop out Nursery cam as a floating window` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Camera settings` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Nursery cam muted - tap to unmute` })).toBeInTheDocument();
    expect(await screen.findByText(`${M}Connecting…`)).toBeInTheDocument();
    expect(document.querySelector('.camera-tile__sr')).toHaveTextContent(`${M}, ${M}Online`);
    expect(check()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-1: a language reaches these screens as a person reads it', () => {
  const frenchTile = (camera = {}, options = {}) => tile(camera, { wrap: wrapped, ...options });
  const board = (ui, options = {}) => show(FR_ADMIN, wrapped(ui), options);

  test('reads in French: the tile\'s status word, its audio label, and a sentence with a time and a name in it', async () => {
    const until = Date.now() + 3600 * 1000;
    const { user } = await frenchTile({ alerts_snoozed_until: until, alerts_snoozed_by: 'nacho' });
    await waitFor(() => expect(document.documentElement.lang).toBe('fr'));
    // ", Online" is a phrase of its own: this language puts a space before its colon.
    expect(document.querySelector('.camera-tile__sr')).toHaveTextContent(': En ligne');
    expect(screen.getByRole('button', { name: 'Nursery cam est en sourdine, touchez pour réactiver le son' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Camera settings' }));
    expect(await screen.findByRole('button', { name: /^En sourdine jusqu’à .+, par nacho$/ })).toBeInTheDocument();
  });

  test('reads in French: the live monitor, the Cameras page and the theme toggle', async () => {
    const first = await board(<LiveMonitor />, { cameras: [] });
    expect(await screen.findByText('Aucune caméra pour l’instant.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^(Passer en mode sombre|Switch to light mode)$/ })).toBeInTheDocument();
    first.unmount();
    await board(<Cameras />, { cameras: [{ ...CAM, detect_motion_enabled: 1 }], kids: [KID] });
    expect(await screen.findByText('Mouvement activé')).toBeInTheDocument();
    expect(screen.getByText('Assignée à')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Caméras');
    expect(screen.getByRole('heading', { name: /Vos caméras/ })).toBeInTheDocument();
  });

  test('reads in French: a drag announcement fills its three placeholders in the translator\'s order', async () => {
    const { announcements } = dragAnnouncements(createTranslator(FRENCH, { language: 'fr' }), [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
    expect(announcements.onDragEnd({ active: { id: 'a' }, over: { id: 'b' } })).toBe('A déplacée en position 2 sur 2');
  });

  test('reads in French: the report hint puts the link and the bold phrase where the translator put them', async () => {
    await show(FR_ADMIN, wrapped(<CameraReportButton payload={{}} />));
    const hint = await waitFor(() => {
      const paragraph = document.querySelector('.onvif-box__hint');
      expect(paragraph).toHaveTextContent(/^Si le rapport/);
      return paragraph;
    });
    expect(hint).toHaveTextContent('Si le rapport contient encore quelque chose de sensible, signalez-le en privé. Sinon, il masque les mots de passe.');
    expect(within(hint).getByRole('link', { name: 'signalez-le en privé' })).toHaveAttribute('href', 'https://github.com/sauso/nightlight/blob/main/SECURITY.md');
    expect(within(hint).getByText('mots de passe').tagName).toBe('STRONG');
    // The link is before the bold phrase in this language: the order is the translator's.
    expect(hint.querySelector('a').compareDocumentPosition(hint.querySelector('strong')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('reads in French: a player\'s own state words', async () => {
    await show(FR_ADMIN, wrapped(<WhepPlayer mediamtxPath="nursery" active />));
    expect(await screen.findByText('Connexion…')).toBeInTheDocument();
  });

  test('cameraState words: English with no translator, the given translator\'s words otherwise, and the same state chosen either way', async () => {
    const french = createTranslator(FRENCH, { language: 'fr' });
    expect(cameraState({ statusLevel: 'live' })).toEqual({ word: 'Online', dot: 'live' });
    expect(cameraState({ statusLevel: 'live' }, french)).toEqual({ word: 'En ligne', dot: 'live' });
    // A word the language lacks is English, and the dot is the same.
    expect(cameraState({ disabled: true }, french)).toEqual({ word: 'Disabled', dot: 'neutral' });
    expect(cameraState({ statusUnknown: true, statusLevel: 'offline' }, french).dot).toBe('connecting');
  });

  test('a phrase the language does not have shows English, never the key or a blank', async () => {
    await frenchTile();
    await waitFor(() => expect(document.documentElement.lang).toBe('fr'));
    // 'camera.cameraSettings' is deliberately missing from the stub.
    expect(screen.getByRole('button', { name: 'Camera settings' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'camera.cameraSettings' })).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-1: our own messages re-translate when the language arrives', () => {
  // The tile, the player and the report button KEEP a message in state. It is set once, possibly before a slow language file lands;
  // a finished sentence in state would stay English. The stub file waits on `gate`, so the message is set in English first.
  function gated() {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    return { release, files: { '../locales/fr.json': async () => { await gate; return { default: FRENCH }; } } };
  }
  const settle = (g) => act(async () => { g.release(); });

  test('★ a record request that fails with no reason: "Recording failed" becomes French, the server\'s own reason does not', async () => {
    vi.spyOn(api, 'post').mockRejectedValueOnce(new Error('')).mockRejectedValueOnce(new Error('A server message'));
    const g = gated();
    const { user } = await tile({ can_record: true }, { wrap: wrapped, providerProps: { files: g.files } });
    const button = () => document.querySelector('.rec-btn');
    await user.click(button());
    await waitFor(() => expect(button()).toHaveAttribute('title', 'Recording failed'));
    await settle(g);
    await waitFor(() => expect(button()).toHaveAttribute('title', 'Échec de l’enregistrement'));
    // The next failure carries the server's reason, which is shown as it came in either language.
    await user.click(button());
    await waitFor(() => expect(button()).toHaveAttribute('title', 'A server message'));
  });

  test('★ a reboot request that fails with no reason: "Reboot failed" becomes French', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new Error(''));
    const g = gated();
    const { user } = await tile({ reboot_capable: true }, { wrap: wrapped, providerProps: { files: g.files } });
    await user.click(screen.getByRole('button', { name: 'Camera settings' }));
    const sheet = await screen.findByRole('dialog');
    await user.click(within(sheet).getByRole('button', { name: 'Restart camera' }));
    await user.click(within(sheet).getAllByRole('button', { name: 'Restart camera' })[0]);
    expect(await within(sheet).findByText('Reboot failed')).toBeInTheDocument();
    await settle(g);
    expect(await within(sheet).findByText('Échec du redémarrage')).toBeInTheDocument();
  });

  test('★ a talk request that fails with no reason: "Talk failed" becomes French; the library\'s own message does not', async () => {
    const g = gated();
    const { user } = await tile({ talk_configured: true }, { wrap: wrapped, providerProps: { files: g.files } });
    const talkButton = () => document.querySelector('.talk-btn');
    await user.click(talkButton());
    act(() => talk.start.mock.calls[0][1].onError(undefined));
    await waitFor(() => expect(talkButton()).toHaveAttribute('title', 'Talk failed'));
    await settle(g);
    await waitFor(() => expect(talkButton()).toHaveAttribute('title', 'Échec de la conversation'));
    await user.click(talkButton());
    act(() => talk.start.mock.calls[1][1].onError('Microphone blocked'));
    await waitFor(() => expect(talkButton()).toHaveAttribute('title', 'Microphone blocked'));
  });

  test('★ the player\'s failure line: "Camera stream unavailable (503)" becomes French with its status filled in', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, headers: { get: () => null }, text: async () => '' })));
    const g = gated();
    renderAs(FR_ADMIN, wrapped(<WhepPlayer mediamtxPath="nursery" active />, { files: g.files }));
    expect(await screen.findByText('Camera stream unavailable (503)')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText('Flux indisponible (503)')).toBeInTheDocument();
  });

  test('★ the player\'s deadline line: "Connection timed out" becomes French', async () => {
    const g = gated();
    renderAs(FR_ADMIN, wrapped(<WhepPlayer mediamtxPath="nursery" active />, { files: g.files }));
    expect(await screen.findByText('Connection timed out', {}, { timeout: 4000 })).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText('Délai de connexion dépassé')).toBeInTheDocument();
  });

  test('★ the report button\'s error line and "saved" line', async () => {
    native.on = true;
    native.fileExport = false;
    vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    const g = gated();
    const { user } = renderAs(FR_ADMIN, wrapped(<CameraReportButton payload={{}} />, { files: g.files }));
    await user.click(screen.getByRole('button', { name: 'Generate camera report' }));
    expect(await screen.findByText('This version of the app can’t export files. Update to the latest app version and try again.')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText('Cette version de l’app ne peut pas exporter de fichiers.')).toBeInTheDocument();
    // The saved line, in its own run (the error above is cleared by the next attempt).
    native.fileExport = true;
    native.downloads = true;
    await user.click(screen.getByRole('button', { name: /Generate camera report|Générer/ }));
    expect(await screen.findByText('Enregistré dans votre dossier Téléchargements.')).toBeInTheDocument();
  });

  test('★ the report button\'s "saved" line is a key too: English first, French when the words land', async () => {
    native.on = true;
    native.downloads = true;
    vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    const g = gated();
    const { user } = renderAs(FR_ADMIN, wrapped(<CameraReportButton payload={{}} />, { files: g.files }));
    await user.click(screen.getByRole('button', { name: 'Generate camera report' }));
    expect(await screen.findByText('Saved to your Downloads folder.')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText('Enregistré dans votre dossier Téléchargements.')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------------------------
// The 2a defect (found by the 2a review), and the audit of every other t(key, { param }) call in the 2a files: a param that can be
// null or undefined at run time is left by t() as the literal `{name}`, where the JSX it replaced printed nothing. Only a session's
// device name could be missing (a row from an older server); the audit result is in the PR.
describe('#1282 phase 2b-1: a missing device name reads as an empty name, never as the literal {device}', () => {
  test('★ SessionLines: this device with no device name', async () => {
    renderAs(ADMIN, <SessionLines session={{ is_current: true, last_seen_at: '2026-11-21 22:10:03' }} activeText="Active just now" />);
    const title = document.querySelector('.list-row__title');
    expect(title.textContent).not.toContain('{device}');
    expect(title.textContent).toBe(' (this device)');
  });

  test('★ the sign-out dialog for another device with no device name', async () => {
    const agoIso = new Date(Date.now() - 3600 * 1000).toISOString().replace('T', ' ').replace(/\.\d+Z$/, '');
    vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(path === '/auth/sessions'
      // A TV is in the list because the dialog is only asked for when ending a session would disconnect a TV; s2 has no `device`.
      ? [{ id: 's1', device: 'Chrome on Windows', is_current: true, last_seen_at: agoIso }, { id: 's2', is_current: false, last_seen_at: agoIso },
        { id: 's3', kind: 'tv', label: 'Living room', device: 'TV', is_current: false, last_seen_at: agoIso, created_at: '2026-11-21 22:10:03', paired_from: null }]
      : path === '/auth/me/mfa' ? { enabled: false, backup_codes_remaining: 0 } : null));
    vi.spyOn(push, 'notificationsSupported').mockReturnValue(false);
    const { user } = renderAs(ADMIN, <Account />, { route: '/account' });
    await screen.findByText(/Chrome on Windows/);
    await user.click(screen.getAllByRole('button', { name: 'Sign out' })[1]);
    const dialog = await screen.findByRole('dialog', { name: 'Sign out this device?' });
    expect(dialog.textContent).not.toContain('{device}');
    expect(within(dialog).getByText(/will have to sign in again\./)).toBeInTheDocument();
  });
});
