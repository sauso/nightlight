// The camera settings screens behind t() (issue #1282, translations phase 2b-2): the camera form (add and edit), the bed-area picker,
// the Nightlight Camera sensors screen, Camera controls and the "Camera and recording" menu, the camera search card's own words and
// the Simulated badge.
//
// THE ONE INVARIANT: an English install sees exactly what it saw before. That is NOT proved here: it is proved by the existing tests for
// these screens (cameraSettings, cribZonePicker, nightlightCameraUi, settingsCameraRecording, cameras, cameraDiscovery, formDrafts,
// recordingScope, addCameraFlow ...) running UNMODIFIED, by i18nKeys.test.js, and by the byte-comparison of every moved phrase against
// the source it replaced (in the PR). This file proves the OTHER half: that a language other than English really reaches these screens,
// through the real provider, signed in.
//
// THE CLAIMS, each with the test that fails without it:
//   - nothing on these screens stays hard-coded: every visible text, aria-label, alt, placeholder and title, in every state, reads from
//     the words (a stub language that marks every phrase; a string typed into JSX shows up unmarked)        "★ every phrase ..."
//   - a real stub French reaches them as a person would read it, including a bold phrase inside a sentence in the order the translator
//     chose, a number and a server message inside a sentence, and a noun the search card needs         "reads in French ..."
//   - a key the language lacks shows English, never the key or a blank                                         "a phrase the language does not have"
//   - a message these screens KEEP in state (the form's own two errors, the talk-login result, the bed-area refusal and the copy note)
//     is a key, looked up where it is shown, so a language that finishes loading later still reaches it; the server's own text is shown
//     as it came                                                                                             "re-translates when the language arrives"
//   - the form's "do not open Advanced for our own two messages" rule still holds in another language (it compares the message, not
//     its words)                                                                                             "the open-on-error rule ..."
//   - a server error with no message reads as an empty message, not as the literal `{message}`              "a failed save with no message ..."
//   - the helpers (parseZoneText's refusals, STATUS_KEYS, the search card's `noun`) do what the screens rely on
//
// STUBBED, and why: only English is registered in production, so French exists here as a stub registry and stub word files passed to the
// provider (as in i18nLive.test.jsx). RecordingScopePanel (phase 2e) is a one-line stub and the stream-probe summary is a fixed answer.
// NOT TESTED: a real browser or device, the canvas the bed-area picker draws on (jsdom has no layout), the French draft itself (no fr.json
// ships), right-to-left layout, the formatting of numbers, units and times (phase 3), the server's own error text (phase 4), and the
// English of the shared pieces this phase leaves alone (LoadFailed, RemoveCameraDialog, BackLink, UnsavedNotice, Modal's close button).
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, act, fireEvent, within } from '@testing-library/react';
import { Routes, Route, useLocation } from 'react-router-dom';
import { renderAs, ADMIN } from './helpers/render.jsx';
import { MARKED, markedWordsFor, unmarked, unmarkedAttributes } from './helpers/i18nWalk.jsx';
import CameraForm from '../src/components/CameraForm.jsx';
import CameraSettings from '../src/pages/CameraSettings.jsx';
import CribZonePicker, { parseZoneText, rectsToCells, cellsToRects, COLS, ROWS } from '../src/components/CribZonePicker.jsx';
import NightlightCameraSettings from '../src/pages/NightlightCameraSettings.jsx';
import SettingsCamera from '../src/pages/SettingsCamera.jsx';
import SettingsCameraRecording from '../src/pages/SettingsCameraRecording.jsx';
import CameraDiscovery from '../src/components/CameraDiscovery.jsx';
import DiscoveryCard from '../src/components/DiscoveryCard.jsx';
import SimulatedBadge from '../src/components/SimulatedBadge.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { createTranslator, ENGLISH } from '../src/lib/i18n.js';
import { STATUS_KEYS } from '../src/lib/nightlightSensors.js';
import { api } from '../src/lib/api.js';
import { draftKey, saveDraft } from '../src/lib/formDraft.js';

// The things these screens use that a test cannot reach. The failing detection write is a state of the shared save queue; the scope
// panel is another phase's.
const detection = vi.hoisted(() => ({ override: null, retry: vi.fn() }));
vi.mock('../src/lib/detectionSaves.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, useDetectionSave: (...args) => detection.override ?? real.useDetectionSave(...args), retry: (...args) => detection.retry(...args) };
});
vi.mock('../src/components/RecordingScopePanel.jsx', () => ({ default: () => <span>Recording scope stub</span> }));

const REGISTRY = [
  { code: 'en', name: 'English', status: 'complete', dir: 'ltr', pdf: true, maintainer: 'project' },
  { code: 'fr', name: 'Français', status: 'partial', dir: 'ltr', pdf: true, maintainer: 'test' },
];
const FR_ADMIN = { ...ADMIN, language: 'fr' };

// A stub French that translates SOME of the keys these screens use. Deliberately missing 'cameraForm.saveAnyway' (and most others), to
// prove the fallback to English. The two bold sentences put the bold phrase FIRST, the opposite of English.
const FRENCH = {
  'nav.cameras': 'Caméras',
  'settings.title': 'Réglages',
  'cameraForm.title': 'Caméra',
  'cameraForm.name': 'Nom',
  'cameraForm.error.ipFirst': 'Saisissez d’abord l’adresse IP de la caméra',
  'cameraForm.error.childFirst': 'Associez cette caméra à un enfant avant de continuer.',
  'cameraForm.error.talkUsernameFirst': 'Saisissez d’abord l’identifiant audio',
  'cameraForm.talkWorks': 'L’identifiant audio fonctionne',
  'cameraForm.talkWorksCodec': 'L’identifiant audio fonctionne — {codec}',
  'cameraForm.streamUnreachable': 'Flux injoignable : {message}',
  'cameraForm.talkOverStream': '{noLogin} : cette caméra envoie la voix par son flux, le bouton est activé tout seul.',
  'cameraForm.noSeparateLogin': 'Aucun identifiant séparé',
  'cameraForm.talkNeedsLogin': 'Le bouton demande {webLogin} de la caméra.',
  'cameraForm.webLogin': 'l’identifiant web',
  'cameraForm.openMotion': 'Ouvrir la détection de mouvement',
  'cameraForm.detectionNotSaved': 'Votre dernier changement de détection n’a pas été enregistré.',
  'cribZone.hintPainted': 'Couvre {percent} % de l’image.',
  'cribZone.refuse.tooLong': 'Ce texte est trop long pour être une zone.',
  'cribZone.refuse.tooMany': 'Plus de {max} formes.',
  'cribZone.copied': 'Copié.',
  'cribZone.copyYourself': 'Sélectionnez le texte et copiez-le vous-même.',
  'cribZone.wholeFrame': 'Image entière',
  'nightlightCamera.notSaved': 'Non enregistré. {message}',
  'nightlightCamera.status.ok': 'Connecté',
  'nightlightCamera.reading.heartRate': 'Rythme cardiaque',
  'nightlightCamera.firmware': 'Micrologiciel {version}',
  'settingsCamera.title': 'Contrôles de la caméra',
  'settingsCamera.backLabel': 'Réglages caméra',
  'settingsCamera.saved': 'Enregistré ✓',
  'settingsCameraRecording.recording.label': 'Enregistrement',
  'settings.hub.cameraRecording.label': 'Caméra et enregistrement',
  'cameraDiscovery.title': 'Trouver des caméras',
  'cameraDiscovery.noun': 'caméras',
  'discovery.lookingFor': 'Recherche de {noun}',
  'simulated.badge': 'Capteurs simulés',
};
const files = (words = FRENCH) => ({ '../locales/fr.json': async () => ({ default: words }) });

// Every key of these screens, plus the shared ones they read: the navigation labels, the camera report box and the search card's own words.
const AREAS = /^(cameraForm|cribZone|nightlightCamera|settingsCamera|settingsCameraRecording|cameraDiscovery|simulated|cameraReport|discovery|addCamera|nav|settings)\./;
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

// What may stay unmarked on these screens, besides the walker's own DATA: names the tests put in, the values a camera, a stream or a
// reading carries (an address, a path, a time, a number with its unit: phase 3 formats them), the names of protocols and products, the
// server's own text, and the shared pieces this phase leaves alone (BackLink's "Back to", the modal's close button, the "unsaved changes"
// line, the "couldn't load" notice: all English until their phase).
const SEAMS = [
  'Nursery', 'Child A', 'Child B', 'viewer', 'admin', 'Nacho Leone', 'Leone', 'NL', 'NA', 'N',
  '192.168.1.50', '554', '/stream1', '/stream2', '/Streaming/Channels/101', '/Streaming/Channels/102',
  '[{"x":0.2,"y":0.3,"w":0.4,"h":0.5}]', '20:00–07:00', 'MQTT', 'ESPHome', '· nl-abc',
  '22,5°C', '45%', '61 bpm', '14 per minute', '120 cm', '300 lux',
  'A server message', 'Another server message', 'boom', '[{"x":0,"y":0,"w":0.25,"h":0.5}]','Found stream — H.264 1920×1080 · two-way audio · PTZ. Port & path filled in.',
  'Recording scope stub', 'Close', '✕', 'Back to § Cameras', 'Back to § Camera', 'Back to § Settings', 'Back to § Camera settings',
  'Unsaved changes.', 'Unsaved changes restored.', 'They are kept on this device only until you press Save.', 'Discard changes', '●',
  'Couldn’t load this camera.', 'Check your connection, then try again.', 'Retry', 'Couldn’t load this camera’s sensors.', 'Couldn’t load this camera\'s sensors.',
  'ONVIF', 'PTZ', 'Thingino', '·',
];
const check = (extra = [], options = {}) => [...unmarked(document.body, [...SEAMS, ...extra], options), ...unmarkedAttributes(document.body, [...SEAMS, ...extra])];

const KIDS = [{ id: 'kid-1', name: 'Child B' }, { id: 'kid-2', name: 'Child A' }];
// A saved camera with everything the form can show: a detection row of each kind, a climate source, a Nightlight Camera, a talk login.
const CAM = {
  id: 'cam-1', name: 'Nursery', rtsp_host: '192.168.1.50', rtsp_port: '554', rtsp_path: '/stream1', rtsp_username: 'viewer', rtsp_has_password: true,
  sub_rtsp_path: '/stream2', child_id: 'kid-1', mqtt_topic: 'room/temp', talk_username: 'admin', talk_has_password: true,
  backchannel_supported: 'no', talk_backend: 'hikvision-isapi', detect_motion_enabled: 1, detect_sound_enabled: 0, detect_schedule_enabled: 1,
  detect_start: 1200, detect_end: 420, nlcam_device_id: 'nl-1', sensor_source: 'nightlight-api',
};

let putSpy;
let postSpy;
let getSpy;
beforeEach(() => {
  detection.override = null;
  detection.retry.mockReset();
  sessionStorage.clear();
  localStorage.clear();
  putSpy = vi.spyOn(api, 'put').mockResolvedValue({});
  postSpy = vi.spyOn(api, 'post').mockResolvedValue({});
  getSpy = vi.spyOn(api, 'get').mockResolvedValue({ detected: false });
});
afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

// The language file loads asynchronously, so a screen first paints in English: wait for the provider to switch <html lang> before
// asserting on translated words. (The "re-translates when the language arrives" tests do NOT use these: they want the English first.)
const ready = () => waitFor(() => expect(document.documentElement.lang).toBe('fr'));
const show = async (ui, options) => {
  const view = renderAs(FR_ADMIN, ui, options);
  await ready();
  return view;
};

// The camera screen on its real routes, as App.jsx has them.
const formRoutes = (extra = null) => (
  <>
    {extra}
    <Routes>
      <Route path="/cameras/new" element={<CameraSettings />} />
      <Route path="/cameras/:id" element={<CameraForm />} />
      <Route path="/setup" element={<CameraForm embedded requireChild />} />
      <Route path="*" element={<div>elsewhere</div>} />
    </Routes>
  </>
);
function Probe() {
  const location = useLocation();
  return <i data-testid="probe" data-path={location.pathname} data-label={location.state?.from?.label ?? ''} />;
}
const editForm = (cam = CAM, options = {}) => show(allWords(formRoutes()), { cameras: [cam], kids: KIDS, route: `/cameras/${cam.id}`, ...options });
const openAdvanced = (user) => user.click(screen.getByRole('button', { name: new RegExp(`^${M}Advanced`) }));

// The exact text of the two sentences that carry a bold phrase (the walker pins a sentence that reaches the page as several text nodes
// to its exact full text, so a typed tail would be reported).
const TALK_OVER_STREAM = `${M}This camera plays talk-back over its own stream audio, so it needs ${M}no separate login — the hold-to-talk button is enabled automatically using the stream credentials above.`;
const TALK_NEEDS_LOGIN = `${M}This camera needs its ${M}web login to enable the hold-to-talk button — for Hikvision that's the User Management account (separate from the ONVIF user). Leave the username blank to turn it off.`;
const REPORT_HINT = `${M}Generate a diagnostic report and attach it to a GitHub issue so support can be added for this camera. It captures the stream's codecs and any ONVIF details, with ${M}passwords redacted — the file stays on your device, so open and check it before you post it anywhere. If it still contains something sensitive, ${M}report it privately instead.`;
const SENTENCES = { splitSentences: [TALK_OVER_STREAM, TALK_NEEDS_LOGIN, REPORT_HINT] };

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-2: ★ every phrase of the camera form comes from the words', () => {
  test('a saved camera: the sections, the rows, the header menu and the field labels', async () => {
    const { user } = await editForm();
    expect(screen.getByRole('heading', { name: `${M}Nursery`.replace(M, '') })).toBeInTheDocument();
    for (const name of ['Name', 'Camera IP address', 'RTSP port', 'Username', 'Password', 'Child (optional)']) {
      expect(screen.getByLabelText(`${M}${name}`)).toBeInTheDocument();
    }
    // The stored password is never shown: the placeholder says so, and it is a word.
    expect(screen.getByLabelText(`${M}Password`)).toHaveAttribute('placeholder', `${M}•••••• (unchanged)`);
    expect(screen.getByRole('button', { name: `${M}Fetch from ONVIF` })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: `${M}Unassigned` })).toBeInTheDocument();
    for (const name of ['Detection', 'Room climate', 'Nightlight Camera', 'Assigned to']) expect(screen.getByText(`${M}${name}`)).toBeInTheDocument();
    // Each row names the CURRENT setting as a word: On / Off, and "Always" when the schedule is not limited.
    expect(screen.getByRole('button', { name: new RegExp(`^${M}Motion detection .*${M}On`) })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: new RegExp(`^${M}Sound detection .*${M}Off`) })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: new RegExp(`^${M}Alert schedule .*20:00–07:00`) })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: new RegExp(`^${M}Temperature and humidity ${M}From MQTT or an ESPHome sensor MQTT`) })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: new RegExp(`^${M}Sensors ${M}Room temperature, radar, light and bed pad ${M}On`) })).toBeInTheDocument();
    expect(screen.getByText(`${M}Stream paths, two-way audio, MQTT topic, recording and alerts`)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${M}More options for this camera` }));
    expect(await screen.findByRole('menu', { name: `${M}Camera` })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: `${M}Remove camera` })).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('the other values of the rows: schedule always, climate off / ESPHome / not set, Nightlight Camera off', async () => {
    const cases = [
      [{ detect_schedule_enabled: 0, climate_off: 1, sensor_source: null }, ['Always', 'Off']],
      [{ climate_esphome_temp: 3, mqtt_topic: '' }, ['ESPHome']],
      [{ mqtt_topic: '' }, ['Not set']],
    ];
    for (const [patch, words] of cases) {
      const view = await editForm({ ...CAM, ...patch });
      for (const word of words) expect(screen.getAllByText(word === 'ESPHome' ? 'ESPHome' : `${M}${word}`).length).toBeGreaterThan(0);
      expect(check([], SENTENCES).join(' | ')).toBe('');
      view.unmount();
    }
  });

  test('a camera with no name yet, still loading, shows the screen\'s own title and "Loading…"', async () => {
    await show(allWords(formRoutes()), { cameras: [], camerasLoaded: false, kids: KIDS, route: '/cameras/cam-1' });
    expect(screen.getByRole('heading', { name: `${M}Camera` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Loading…`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('the camera could not be loaded: the header is ours, the notice is the shared one (English until its phase)', async () => {
    await show(allWords(formRoutes()), { cameras: [], camerasLoaded: false, error: 'boom', kids: KIDS, route: '/cameras/cam-1' });
    expect(screen.getByRole('heading', { name: `${M}Camera` })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load this camera.');
    expect(check().join(' | ')).toBe('');
  });

  test('Advanced for a camera that talks over its stream: every label, hint and the sentence with a bold phrase', async () => {
    const { user } = await editForm({ ...CAM, backchannel_supported: 'yes', talk_backend: 'onvif-backchannel' });
    await openAdvanced(user);
    expect(screen.getByLabelText(`${M}Stream path`)).toBeInTheDocument();
    expect(screen.getByText(`${M}The main (high-quality) stream path. Filled in by the ONVIF fetch, or enter it manually.`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Low-quality stream path (optional)`)).toBeInTheDocument();
    expect(screen.getByText(`${M}A second, lower-resolution stream that adds a "Low" quality option on the tile — it reuses the address and login above.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Two-way audio (talk-back)`)).toBeInTheDocument();
    expect(screen.getByText(`${M}no separate login`).tagName).toBe('STRONG');
    expect(screen.queryByLabelText(`${M}Talk username`)).toBeNull();
    // A SAVED camera's MQTT topic is not on this form (it is on the Room climate screen), and its scope panel is.
    expect(screen.queryByLabelText(`${M}MQTT topic for temp/humidity (optional)`)).toBeNull();
    expect(screen.getByText('Recording scope stub')).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('Advanced for a camera that needs a web login: its labels, the placeholder, the sentence with a bold phrase, Verify login', async () => {
    const { user } = await editForm();
    await openAdvanced(user);
    expect(screen.getByText(`${M}web login`).tagName).toBe('STRONG');
    expect(screen.getByLabelText(`${M}Talk username`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Talk password`)).toHaveAttribute('placeholder', `${M}•••••• (unchanged)`);
    expect(screen.getByRole('button', { name: `${M}Verify login` })).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('the Verify login results: busy, works with and without a codec, and each message the form raises itself', async () => {
    const { user } = await editForm();
    await openAdvanced(user);
    // Busy: a request that never answers.
    postSpy.mockImplementation(() => new Promise(() => {}));
    await user.click(screen.getByRole('button', { name: `${M}Verify login` }));
    expect(await screen.findByRole('button', { name: `${M}Verifying…` })).toBeDisabled();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('the Verify login results: a codec inside the sentence, no codec, the server\'s own text, and the two things to fill in first', async () => {
    const { user } = await editForm();
    await openAdvanced(user);
    postSpy.mockResolvedValueOnce({ codec: 'pcmu' }).mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('A server message'));
    await user.click(screen.getByRole('button', { name: `${M}Verify login` }));
    expect(await screen.findByText(`${M}Talk login works — pcmu`)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${M}Verify login` }));
    expect(await screen.findByText(`${M}Talk login works`)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${M}Verify login` }));
    expect(await screen.findByText('A server message')).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
    await user.clear(screen.getByLabelText(`${M}Talk username`));
    await user.click(screen.getByRole('button', { name: `${M}Verify login` }));
    expect(await screen.findByText(`${M}Enter the talk username first`)).toBeInTheDocument();
    await user.clear(screen.getByLabelText(`${M}Camera IP address`));
    await user.click(screen.getByRole('button', { name: `${M}Verify login` }));
    expect(await screen.findByText(`${M}Enter the camera IP first`)).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('Fetch from ONVIF: busy, the probe\'s one-line result (English until it is split), and the server\'s own error', async () => {
    const { user } = await editForm();
    let finish;
    postSpy.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await user.click(screen.getByRole('button', { name: `${M}Fetch from ONVIF` }));
    expect(await screen.findByRole('button', { name: `${M}Fetching…` })).toBeDisabled();
    await act(async () => { finish({ rtspHost: '192.168.1.50', rtspPort: '554', rtspPath: '/stream1', backchannel: 'yes', backchannelVerified: true, ptz: true, video: { codec: 'H.264', width: 1920, height: 1080 } }); });
    expect(await screen.findByText('Found stream — H.264 1920×1080 · two-way audio · PTZ. Port & path filled in.')).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
    postSpy.mockRejectedValueOnce(new Error('A server message'));
    await user.click(screen.getByRole('button', { name: `${M}Fetch from ONVIF` }));
    expect(await screen.findByText('A server message')).toBeInTheDocument();
    // A failure offers the diagnostic report (translated in phase 2b-1): the hint is ONE sentence with a bold phrase and a link.
    expect(screen.getByRole('button', { name: `${M}Generate camera report` })).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('saving: the busy button reads "Saving…"', async () => {
    const { user } = await editForm();
    // Never resolves: a save that finishes would navigate away, and this test only wants the busy state.
    putSpy.mockImplementationOnce(() => new Promise(() => {}));
    await user.click(screen.getByRole('button', { name: `${M}Save changes` }));
    expect(await screen.findByRole('button', { name: `${M}Saving…` })).toBeDisabled();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('saving: the stream test\'s refusal with "Retry save" and "Save anyway", and a plain failure', async () => {
    const { user } = await editForm();
    putSpy.mockRejectedValueOnce(Object.assign(new Error('A server message'), { data: { needsConfirm: true } }));
    await user.click(screen.getByRole('button', { name: `${M}Save changes` }));
    // The server's own text sits inside our one sentence, so it is checked as the sentence the page shows.
    expect(await screen.findByText(`${M}Couldn't reach the camera stream: A server message`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Check the IP, path, and login — or if the camera's just offline right now, save it anyway.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Retry save` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Save anyway` })).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');

    // A refusal that is not the stream test's: the server's own text in the banner, shown as it came (the old warning stays, as it always did).
    putSpy.mockRejectedValueOnce(new Error('Another server message'));
    await user.click(screen.getByRole('button', { name: `${M}Save anyway` }));
    expect(await screen.findByText('Another server message')).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('the detection write that failed: the banner, a link for each screen, Retry, and no link for a kind it does not know', async () => {
    const retry = vi.fn();
    detection.retry.mockImplementation(retry);
    for (const [kind, link] of [['motion', 'Open Motion detection'], ['sound', 'Open Sound detection'], ['schedule', 'Open Alert schedule']]) {
      detection.override = { state: 'failed', kind };
      const view = await editForm();
      expect(screen.getByText(`${M}Your last detection change for this camera wasn't saved.`)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: `${M}${link}` })).toHaveAttribute('href', `/cameras/cam-1/${kind}`);
      expect(screen.getByRole('button', { name: `${M}Retry` })).toBeInTheDocument();
      expect(check([], SENTENCES).join(' | ')).toBe('');
      view.unmount();
    }
    detection.override = { state: 'failed', kind: 'something-else' };
    const { user } = await editForm();
    expect(screen.queryByRole('link', { name: /^§ Open/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: `${M}Retry` }));
    expect(retry).toHaveBeenCalledWith('cam-1');
  });

  test('a restored draft says passwords are not kept, in our words next to the shared notice', async () => {
    saveDraft(draftKey('u-admin', 'camera:cam-1'), { name: 'Renamed in a draft' }, ['name']);
    await editForm();
    // The note shares its element with the shared notice's text nodes, so match on our words only.
    expect(screen.getByText(/§ Passwords are never kept on the device, so type them again\./)).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('a new camera, embedded in the setup guide: the MQTT topic field, the "Add camera" button, and the message when no child is chosen', async () => {
    const { user } = await show(allWords(formRoutes()), { kids: KIDS, route: '/setup' });
    expect(screen.getByLabelText(`${M}MQTT topic for temp/humidity (optional)`)).toHaveAttribute('placeholder', `${M}e.g. zigbee2mqtt/Child B Room Temp`);
    expect(screen.getByLabelText(`${M}Name`)).toHaveAttribute('placeholder', `${M}e.g. Nursery cam`);
    // A new camera has none of the saved-camera sections.
    expect(screen.queryByText(`${M}Detection`)).toBeNull();
    await user.type(screen.getByLabelText(`${M}Name`), 'Spare room');
    await user.type(screen.getByLabelText(`${M}Camera IP address`), '192.0.2.1');
    await user.click(screen.getByRole('button', { name: `${M}Add camera` }));
    expect(await screen.findByText(`${M}Assign this camera to a child before continuing setup.`)).toBeInTheDocument();
    expect(check(['Spare room', '192.0.2.1'], SENTENCES).join(' | ')).toBe('');
  });

  test('"Enter the camera IP first" when fetching with no address', async () => {
    const { user } = await show(allWords(formRoutes()), { kids: KIDS, route: '/setup' });
    await user.click(screen.getByRole('button', { name: `${M}Fetch from ONVIF` }));
    expect(await screen.findByText(`${M}Enter the camera IP first`)).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('the Add camera page: its title, its back link and the search card, whose own phrases are now words too', async () => {
    getSpy.mockResolvedValue({ done: false, candidates: [], endsAt: Date.now() + 30000 });
    postSpy.mockResolvedValue({ scanId: '12345678-1234-1234-1234-123456789abc', endsAt: Date.now() + 30000 });
    const { user } = await show(allWords(formRoutes()), { kids: KIDS, route: '/cameras/new' });
    expect(screen.getByRole('heading', { name: `${M}Add camera` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to § Cameras' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: `${M}Find cameras` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Cameras on your network`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
    await user.click(screen.getByRole('button', { name: `${M}Find cameras on my network` }));
    // "Looking for {noun}": the noun is a word of its own now, not cut out of the label.
    expect(await screen.findByRole('status')).toHaveTextContent(`${M}Looking for ${M}cameras`);
    expect(check().join(' | ')).toBe('');
  });

  test('nothing found: the help text, the manual action and the search card\'s own "Search again"', async () => {
    getSpy.mockResolvedValue({ done: true, candidates: [], endsAt: Date.now() });
    postSpy.mockResolvedValue({ scanId: '12345678-1234-1234-1234-123456789abc', endsAt: Date.now() });
    const { user } = await show(allWords(formRoutes()), { kids: KIDS, route: '/cameras/new' });
    await user.click(screen.getByRole('button', { name: `${M}Find cameras on my network` }));
    expect(await screen.findByText(new RegExp(`^${M}No cameras found\\. Discovery needs Nightlight`))).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: `${M}Add a camera manually` }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: `${M}Search again` })).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('found cameras: the list label and the chips (Nightlight, Thingino and ONVIF are names, not words)', async () => {
    const found = { id: 'one', ip: '192.168.1.2', name: 'Hall cam', sources: ['nightlight', 'mdns', 'onvif'], product: 'Thingino' };
    getSpy.mockResolvedValue({ done: true, candidates: [found, { ...found, id: 'two', name: 'Old cam', alreadyAdded: true }], endsAt: Date.now() });
    postSpy.mockResolvedValue({ scanId: '12345678-1234-1234-1234-123456789abc', endsAt: Date.now() });
    const { user } = await show(allWords(formRoutes()), { kids: KIDS, route: '/cameras/new' });
    await user.click(screen.getByRole('button', { name: `${M}Find cameras on my network` }));
    expect(await screen.findByRole('list', { name: `${M}Cameras found` })).toBeInTheDocument();
    expect(screen.getByText('ONVIF')).toBeInTheDocument();
    expect(check(['Hall cam', 'Old cam', '192.168.1.2', 'Nightlight', 'Thingino', 'ONVIF']).join(' | ')).toBe('');
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-2: ★ every phrase of the bed-area picker comes from the words', () => {
  const ZONE = [{ x: 0, y: 0, w: 0.25, h: 0.5 }];
  const picker = async (props = {}) => {
    vi.spyOn(api, 'url').mockReturnValue('http://host/snap');
    return show(allWords(<CribZonePicker cameraId="cam-a" zone={null} onChange={vi.fn()} {...props} />));
  };
  const frameLoaded = () => fireEvent.load(document.querySelector('.crib__img'));
  const openPaste = (user) => user.click(screen.getByRole('button', { name: `${M}Copy / paste zone` }));
  const pasteBox = () => screen.getByLabelText(`${M}Paste a bed area`);
  const type = (text) => fireEvent.change(pasteBox(), { target: { value: text } });

  test('the frame loading, the frame that would not load with its "Try again", the picture\'s alt and the three buttons', async () => {
    await picker();
    expect(screen.getByText(`${M}Grabbing a frame…`)).toBeInTheDocument();
    expect(screen.getByAltText(`${M}Camera view`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Drag across the squares covering the bed to paint the bed area. Drag back over them to rub out.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Refresh frame` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Copy / paste zone` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Whole frame` })).toBeDisabled();
    expect(check().join(' | ')).toBe('');
    fireEvent.error(document.querySelector('.crib__img'));
    expect(await screen.findByRole('button', { name: `${M}Try again` })).toBeInTheDocument();
    expect(document.querySelector('.crib__msg')).toHaveTextContent(`${M}Couldn’t grab a frame. ${M}Try again`);
    expect(check([], { splitSentences: [`${M}Couldn’t grab a frame. ${M}Try again`] }).join(' | ')).toBe('');
  });

  test('a painted zone: the coverage sentence with its percentage, and the "pasted" variant a sentence of its own', async () => {
    const { user } = await picker({ zone: ZONE });
    frameLoaded();
    expect(screen.getByText(`${M}Covering 13% of the view. Drag over painted squares to rub them out.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Whole frame` })).toBeEnabled();
    expect(check().join(' | ')).toBe('');
    await openPaste(user);
    type('[{"x":0.5,"y":0.5,"w":0.25,"h":0.25}]');
    await user.click(screen.getByRole('button', { name: `${M}Apply` }));
    // Over a painted zone it asks first.
    expect(screen.getByRole('dialog', { name: `${M}Replace the bed area?` })).toBeInTheDocument();
    expect(screen.getByText(`${M}This replaces the painted area with the pasted one and saves straight away.`)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: `${M}Cancel` }).length).toBeGreaterThan(0);
    expect(check(['[{"x":0.5,"y":0.5,"w":0.25,"h":0.25}]']).join(' | ')).toBe('');
    await user.click(screen.getByRole('button', { name: `${M}Replace` }));
    expect(screen.getByText(`${M}Pasted zone applied. Check it covers the bed. Covering 7% of the view. Drag over painted squares to rub them out.`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('"Whole frame" asks first: the title, the sentence and the two buttons', async () => {
    const { user } = await picker({ zone: ZONE });
    await user.click(screen.getByRole('button', { name: `${M}Whole frame` }));
    expect(screen.getByRole('dialog', { name: `${M}Use the whole frame?` })).toBeInTheDocument();
    expect(screen.getByText(`${M}The painted area will be cleared and the camera will watch the whole frame. This is saved straight away.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Use whole frame` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Cancel` })).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('the copy and paste dialog: its labels, its note, the box that says nothing is painted, and Copy', async () => {
    const { user } = await picker();
    await openPaste(user);
    expect(screen.getByRole('dialog', { name: `${M}Copy or paste the bed area` })).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}This camera’s bed area`)).toHaveValue(`${M}(whole frame, nothing painted)`);
    expect(screen.getByRole('button', { name: `${M}Copy` })).toBeDisabled();
    expect(screen.getByText(`${M}A bed area is a share of the picture, not a position on the bed. Pasted onto a camera with a different view, it lands in the same place of a different picture, so check it over the live frame afterwards.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Apply` })).toBeDisabled();
    expect(check().join(' | ')).toBe('');
  });

  test('the note after Copy: copied through the clipboard, and the way to do it by hand when nothing can copy', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue() } });
    const { user } = await picker({ zone: ZONE });
    await openPaste(user);
    await user.click(screen.getByRole('button', { name: `${M}Copy` }));
    expect(await screen.findByRole('status')).toHaveTextContent(`${M}Copied.`);
    expect(check().join(' | ')).toBe('');
    // No clipboard, and no execCommand in jsdom: the last way is to say how to do it by hand.
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    await user.click(screen.getByRole('button', { name: `${M}Copy` }));
    expect(await screen.findByText(`${M}Select the text and copy it yourself.`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test.each([
    ['text too long', 'x'.repeat(100001), 'That text is too long to be a bed area.'],
    ['not JSON', 'hello', 'That does not look like a bed area. Paste the text exactly as Copy gave it.'],
    ['an empty list', '[]', 'An empty list would mean the whole frame. Use the Whole frame button instead.'],
    ['too many shapes', `[${Array(COLS * ROWS + 1).fill('{"x":0,"y":0,"w":0.1,"h":0.1}').join(',')}]`, 'That has more than 576 shapes, which is more than the grid can hold.'],
    ['a missing number', '[{"x":0,"y":0,"w":0.5}]', 'Every shape needs numbers for x, y, w and h.'],
    ['a zero size', '[{"x":0,"y":0,"w":0,"h":0.5}]', 'Every shape needs a width and height above 0.'],
    ['outside the frame', '[{"x":0.6,"y":0,"w":0.5,"h":0.5}]', 'Every shape must sit inside the frame, with numbers between 0 and 1.'],
    ['no square of the grid', '[{"x":0.001,"y":0.001,"w":0.01,"h":0.01}]', 'That area covers no squares of the grid.'],
  ])('every refusal is worded from the words: %s', async (_name, text, english) => {
    const { user } = await picker({ zone: ZONE });
    await openPaste(user);
    type(text);
    await user.click(screen.getByRole('button', { name: `${M}Apply` }));
    expect(await screen.findByRole('alert')).toHaveTextContent(`${M}${english}`);
    // The text typed into the box is the person's own paste, not ours.
    expect(check([text]).join(' | ')).toBe('');
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-2: ★ every phrase of the Nightlight Camera sensors screen comes from the words', () => {
  const INFO = {
    detected: true, enabled: true, status: 'ok', firmware: '1.4.2', device_id: 'nl-abc', simulated: true, capabilities: null,
    groups: { climate: true, radar: true, light: true, pad: true },
    readings: { temperature: 22.5, humidity: 45, presence: 1, heart_rate: 61.2, breathing_rate: 14, distance_cm: 120, light_lux: 300, pad_occupied: 1 },
  };
  const sensors = (info = INFO, options = {}) => {
    getSpy.mockImplementation((path) => Promise.resolve(String(path).endsWith('/nightlight') ? info : {}));
    return show(allWords(<Routes><Route path="/cameras/:id/nightlight" element={<NightlightCameraSettings />} /></Routes>),
      { cameras: [CAM], kids: KIDS, route: '/cameras/cam-1/nightlight', ...options });
  };

  test('the screen with every reading: the heading, the badge, the firmware line, the status, the switches and "Right now"', async () => {
    await sensors();
    expect(await screen.findByRole('heading', { name: `${M}Nightlight Camera` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to § Camera' })).toBeInTheDocument();
    expect(screen.getByText(`${M}Simulated sensors`)).toHaveAttribute('title', expect.stringMatching(/^§ This camera is sending invented readings/));
    // The line also holds the version number as its own text node, so match on our words.
    expect(screen.getByText(/§ Firmware 1\.4\.2/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(`${M}Connected`);
    expect(screen.getByRole('switch', { name: `${M}Use this camera's sensors` })).toBeChecked();
    for (const name of ['Room temperature and humidity', 'Radar', 'Ambient light', 'Bed pad']) expect(screen.getByRole('switch', { name: `${M}${name}` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Joins the room climate on the charts and in each night.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}While room temperature and humidity are on, this camera’s MQTT readings are ignored.`)).toBeInTheDocument();
    const region = screen.getByRole('region', { name: `${M}Right now` });
    for (const [name, value] of [['Temperature', '22,5°C'], ['Humidity', '45%'], ['Presence', `${M}Someone is there`], ['Heart rate', '61 bpm'], ['Breathing rate', '14 per minute'],
      ['Distance', '120 cm'], ['Light', '300 lux'], ['Bed pad', `${M}Occupied`]]) {
      expect(within(region).getByText(`${M}${name}`).nextSibling).toHaveTextContent(value);
    }
    expect(screen.getByText(`${M}Sensor estimates, not for medical use. Nightlight is not a safety device.`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('the other readings: nobody there, an empty bed pad, and no readings yet', async () => {
    const first = await sensors({ ...INFO, readings: { presence: 0, pad_occupied: 0 } });
    expect(await screen.findByText(`${M}Nobody there`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Empty`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
    first.unmount();
    await sensors({ ...INFO, readings: {} });
    expect(await screen.findByText(`${M}No readings yet.`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test.each([
    ['ok', 'Connected'], ['connecting', 'Connecting…'], ['offline', 'Camera not answering'], ['login_failed', 'Sensor login failed'],
    ['wrong_device', 'A different device answers at this address'], ['off', 'Off'],
  ])('the status word for "%s"', async (status, word) => {
    await sensors({ ...INFO, status });
    expect(await screen.findByRole('status')).toHaveTextContent(`${M}${word}`);
    if (status === 'login_failed') {
      expect(screen.getByRole('button', { name: `${M}Retry` })).toBeInTheDocument();
      expect(screen.getByText(`${M}The camera did not accept its stored login. Fix the password in the camera’s settings and Nightlight picks it up by itself, or press Retry.`)).toBeInTheDocument();
    }
    expect(check().join(' | ')).toBe('');
  });

  test('a status this build does not know is shown as the server named it', async () => {
    await sensors({ ...INFO, status: 'brand_new_status' });
    expect(await screen.findByRole('status')).toHaveTextContent('brand_new_status');
  });

  test('a camera that does not answer: both reasons, and "Try again"; the sensors switched off hide the readings', async () => {
    const first = await sensors({ detected: false, enabled: false, reason: 'address' });
    expect(await screen.findByRole('heading', { name: `${M}Not answering as a Nightlight Camera` })).toBeInTheDocument();
    expect(screen.getByText(`${M}This camera was added by a name, not an IP address. Nightlight only reads sensors from a camera added by its IP address on your network.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Try again` })).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
    first.unmount();
    await sensors({ detected: false, enabled: false });
    expect(await screen.findByText(`${M}Nightlight could not reach this camera’s sensors. Check that it is on and on the same network as Nightlight, then try again.`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('a sensors reading the camera is not fitted with has no switch; with no firmware the line says what the camera is', async () => {
    await sensors({ ...INFO, firmware: null, simulated: false, capabilities: { environment: false, radar: false, pressure: false } });
    expect(await screen.findByText(/^§ Nightlight Camera/, { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: `${M}Radar` })).toBeNull();
    expect(screen.getByRole('switch', { name: `${M}Ambient light` })).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('loading: "Loading…" under the translated heading', async () => {
    getSpy.mockImplementation(() => new Promise(() => {}));
    const first = await show(allWords(<Routes><Route path="/cameras/:id/nightlight" element={<NightlightCameraSettings />} /></Routes>),
      { cameras: [CAM], kids: KIDS, route: '/cameras/cam-1/nightlight' });
    expect(screen.getByText(`${M}Loading…`)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: `${M}Nightlight Camera` })).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
    first.unmount();
    // The "could not be read" notice is the shared LoadFailed, English until its own phase, so it has no words of ours to check here.
    // (Not tested through a rejected read either: that path hands LoadFailed an Error object as its text, which React refuses to render.
    // That is how the screen behaved before this phase; it is reported, not fixed, here.)
  });

  test('saving, saved, a failed save with the server\'s text, and a refresh that failed after a good load', async () => {
    const { user } = await sensors();
    await screen.findByRole('switch', { name: `${M}Use this camera's sensors` });
    let finish;
    putSpy.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await user.click(screen.getByRole('switch', { name: `${M}Radar` }));
    expect(await screen.findByText(`${M}Saving…`)).toBeInTheDocument();
    await act(async () => { finish({ enabled: true, groups: INFO.groups, status: 'ok' }); });
    expect(await screen.findByText(`${M}Saved ✓`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
    putSpy.mockRejectedValueOnce(new Error('boom'));
    await user.click(screen.getByRole('switch', { name: `${M}Radar` }));
    expect(await screen.findByRole('alert')).toHaveTextContent(`${M}Not saved. boom`);
    expect(check().join(' | ')).toBe('');
  });

  test('a refresh that fails after a good load says the numbers may be out of date', async () => {
    const { user } = await sensors();
    await screen.findByRole('status');
    // sensors() set the good read; from here on every read fails.
    getSpy.mockRejectedValue(new Error('boom'));
    // Pressing Try again on a screen that already has its data is not offered; a switch press re-reads, and that read fails.
    await user.click(screen.getByRole('switch', { name: `${M}Radar` }));
    expect(await screen.findByText(`${M}Couldn’t refresh this camera’s status. What is shown may be out of date.`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('★ a failed save with no message reads as an empty message, never as the literal {message}', async () => {
    const { user } = await sensors();
    await screen.findByRole('switch', { name: `${M}Radar` });
    // Not an Error: nothing has a .message. t() leaves a placeholder with no value as written; the old JSX printed nothing there.
    putSpy.mockRejectedValueOnce({});
    await user.click(screen.getByRole('switch', { name: `${M}Radar` }));
    const banner = await screen.findByRole('alert');
    expect(banner.textContent).not.toContain('{message}');
    expect(banner).toHaveTextContent(`${M}Not saved.`);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-2: ★ every phrase of Camera controls and the Camera and recording menu comes from the words', () => {
  const SETTINGS = { ptz_step: 12, camera_offline_alert_enabled: 1, camera_offline_alert_minutes: 5, snooze_alert_enabled: 1, snooze_alert_minutes: 60 };
  const controls = (options = {}) => show(allWords(<SettingsCamera />), { settings: SETTINGS, route: '/settings/camera', ...options });

  test('Camera controls: the title, the back link, every label and note, and the Save button', async () => {
    await controls();
    expect(screen.getByRole('heading', { name: `${M}Camera controls` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to § Camera settings' })).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}PTZ step size`)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`^${M}How far a camera moves per tap`))).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: `${M}Notify when a camera goes offline` })).toBeChecked();
    expect(screen.getByText(new RegExp(`^${M}Send a push notification if a camera stops delivering video`))).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Offline for longer than (minutes)`)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: `${M}Notify admins when a camera's alerts stay silenced for a long time` })).toBeChecked();
    expect(screen.getByText(new RegExp(`^${M}Anyone signed in can silence a camera's alerts`))).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Silenced for longer than (minutes)`)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`^${M}Silences set within 30 minutes`))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Save changes` })).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('saving, the "Saved" line, and a failure shown as the server worded it', async () => {
    const { user } = await controls();
    let finish;
    putSpy.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await user.click(screen.getByRole('button', { name: `${M}Save changes` }));
    expect(await screen.findByRole('button', { name: `${M}Saving…` })).toBeDisabled();
    await act(async () => { finish({}); });
    expect(await screen.findByText(`${M}Saved ✓`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
    putSpy.mockRejectedValueOnce(new Error('A server message'));
    await user.click(screen.getByRole('button', { name: `${M}Save changes` }));
    expect(await screen.findByText('A server message')).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('the menu: the title, the intro, three rows with their own words, and the label the next screen\'s back link reads', async () => {
    const { user } = await show(allWords(<><SettingsCameraRecording /><Probe /></>), { route: '/settings/camera-recording' });
    expect(screen.getByRole('heading', { name: `${M}Camera and recording` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Manage camera controls, recording settings and saved clips.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Camera controls ${M}PTZ step size and offline-camera alerts` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Recording ${M}Automatic clips, on-demand recording, retention and storage` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Clip management ${M}Browse recorded clips by date; bulk-delete` })).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
    await user.click(screen.getByRole('button', { name: new RegExp(`^${M}Recording `) }));
    // The word is stored in router state as the person saw it (the next screen's back link shows it).
    expect(screen.getByTestId('probe')).toHaveAttribute('data-label', `${M}Camera settings`);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-2: the Simulated badge and the search card\'s noun', () => {
  test('★ the badge\'s words and its tooltip come from the words (it is shown on four other screens)', async () => {
    await show(allWords(<SimulatedBadge />));
    expect(screen.getByText(`${M}Simulated sensors`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('with no provider the badge is English, exactly as before', () => {
    renderAs(ADMIN, <SimulatedBadge />);
    expect(screen.getByText('Simulated sensors')).toHaveAttribute('title', expect.stringMatching(/^This camera is sending invented readings \(test data\)\./));
  });

  test('DiscoveryCard: a caller that passes `noun` gets it in "Looking for ..."; one that does not still gets the cut from its label', async () => {
    const scan = () => { getSpy.mockResolvedValue({ done: false, candidates: [], endsAt: Date.now() + 30000 }); postSpy.mockResolvedValue({ scanId: '12345678-1234-1234-1234-123456789abc', endsAt: Date.now() + 30000 }); };
    scan();
    const card = (props) => <DiscoveryCard scanPath="/x/discover" title="Things" subtitle="s" idleLabel="Find things" help="h" manualLabel="m" resultsLabel="Things found" describe={() => ({})} onPick={() => {}} {...props} />;
    const first = renderAs(ADMIN, card({ noun: 'gadgets' }));
    await first.user.click(screen.getByRole('button', { name: 'Find things' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Looking for gadgets');
    first.unmount();
    const second = renderAs(ADMIN, card({}));
    await second.user.click(screen.getByRole('button', { name: 'Find things' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Looking for things');
  });

  test('CameraDiscovery gives the card its own noun, so another language reads "Recherche de caméras", not a cut of the label', async () => {
    getSpy.mockResolvedValue({ done: false, candidates: [], endsAt: Date.now() + 30000 });
    postSpy.mockResolvedValue({ scanId: '12345678-1234-1234-1234-123456789abc', endsAt: Date.now() + 30000 });
    const { user } = await show(wrapped(<CameraDiscovery onPick={() => {}} />));
    // The label itself is not translated in this stub (the key is missing), so the cut from it would have said "cameras".
    await user.click(screen.getByRole('button', { name: 'Find cameras on my network' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Recherche de caméras');
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-2: a language reaches these screens as a person reads it', () => {
  test('reads in French: the form\'s title, a label, a sentence with a server message in it, and a message from the form itself', async () => {
    putSpy.mockRejectedValueOnce(Object.assign(new Error('délai dépassé'), { data: { needsConfirm: true } }));
    const { user } = await show(wrapped(formRoutes()), { cameras: [CAM], kids: KIDS, route: '/cameras/cam-1' });
    expect(screen.getByLabelText('Nom')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Flux injoignable : délai dépassé')).toBeInTheDocument();
    // A key the language lacks shows English, not the key and not a blank.
    expect(screen.getByRole('button', { name: 'Save anyway' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'cameraForm.saveAnyway' })).toBeNull();
  });

  test('reads in French: the bold phrase leads the sentence, as the translator put it, and still lands on its own words', async () => {
    const { user } = await show(wrapped(formRoutes()), { cameras: [{ ...CAM, backchannel_supported: 'yes', talk_backend: 'onvif-backchannel' }], kids: KIDS, route: '/cameras/cam-1' });
    await user.click(screen.getByRole('button', { name: /^Advanced/ }));
    const paragraph = screen.getByText('Aucun identifiant séparé').closest('p');
    expect(paragraph).toHaveTextContent('Aucun identifiant séparé : cette caméra envoie la voix par son flux, le bouton est activé tout seul.');
    expect(paragraph.firstChild.tagName).toBe('STRONG');
  });

  test('reads in French: the web-login sentence puts its bold phrase in the middle', async () => {
    const { user } = await show(wrapped(formRoutes()), { cameras: [CAM], kids: KIDS, route: '/cameras/cam-1' });
    await user.click(screen.getByRole('button', { name: /^Advanced/ }));
    const bold = screen.getByText('l’identifiant web');
    expect(bold.tagName).toBe('STRONG');
    expect(bold.closest('p')).toHaveTextContent('Le bouton demande l’identifiant web de la caméra.');
  });

  test('reads in French: the detection banner and its link', async () => {
    detection.override = { state: 'failed', kind: 'motion' };
    await show(wrapped(formRoutes()), { cameras: [CAM], kids: KIDS, route: '/cameras/cam-1' });
    expect(screen.getByText(/^Votre dernier changement de détection/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ouvrir la détection de mouvement' })).toBeInTheDocument();
  });

  test('reads in French: the bed area\'s coverage sentence, a refusal with a number in it, and the label of its button', async () => {
    vi.spyOn(api, 'url').mockReturnValue('http://host/snap');
    const { user } = await show(wrapped(<CribZonePicker cameraId="cam-a" zone={[{ x: 0, y: 0, w: 0.25, h: 0.5 }]} onChange={() => {}} />));
    fireEvent.load(document.querySelector('.crib__img'));
    expect(screen.getByText('Couvre 13 % de l’image.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Image entière' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy / paste zone' }));
    fireEvent.change(screen.getByLabelText('Paste a bed area'), { target: { value: `[${Array(COLS * ROWS + 1).fill('{"x":0,"y":0,"w":0.1,"h":0.1}').join(',')}]` } });
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Plus de 576 formes.');
  });

  test('reads in French: the sensors screen\'s status, a reading\'s name and the firmware sentence', async () => {
    getSpy.mockImplementation((path) => Promise.resolve(String(path).endsWith('/nightlight')
      ? { detected: true, enabled: true, status: 'ok', firmware: '1.4.2', readings: { heart_rate: 61 }, groups: {} } : {}));
    await show(wrapped(<Routes><Route path="/cameras/:id/nightlight" element={<NightlightCameraSettings />} /></Routes>), { cameras: [CAM], route: '/cameras/cam-1/nightlight' });
    expect(await screen.findByText('Connecté')).toBeInTheDocument();
    expect(screen.getByText('Rythme cardiaque')).toBeInTheDocument();
    expect(screen.getByText('Micrologiciel 1.4.2')).toBeInTheDocument();
  });

  test('reads in French: Camera controls and the menu', async () => {
    const first = await show(wrapped(<SettingsCamera />), { settings: {}, route: '/settings/camera' });
    expect(screen.getByRole('heading', { name: 'Contrôles de la caméra' })).toBeInTheDocument();
    first.unmount();
    await show(wrapped(<SettingsCameraRecording />), { route: '/settings/camera-recording' });
    expect(screen.getByRole('heading', { name: 'Caméra et enregistrement' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to Réglages' })).toBeInTheDocument();
    expect(screen.getByText('Enregistrement')).toBeInTheDocument();
  });

  test('reads in French: the badge', async () => {
    await show(wrapped(<SimulatedBadge />));
    expect(screen.getByText('Capteurs simulés')).toBeInTheDocument();
  });

  test('the back label the form stores in router state is the word now showing, in either language', async () => {
    const { user } = await show(wrapped(formRoutes(<Probe />)), { cameras: [CAM], kids: KIDS, route: '/cameras/cam-1' });
    await user.click(screen.getByRole('button', { name: /^Motion detection/ }));
    expect(screen.getByTestId('probe')).toHaveAttribute('data-label', 'Caméra');
  });

  test('the Add camera page stores its default back label the same way when it hands over to the new camera', async () => {
    postSpy.mockResolvedValue({ id: 'cam-new' });
    const { user } = await show(wrapped(formRoutes(<Probe />)), { kids: KIDS, route: '/cameras/new' });
    await user.click(screen.getByRole('button', { name: /Add a camera manually/ }));
    await user.type(screen.getByLabelText('Nom'), 'Spare room');
    await user.type(screen.getByLabelText('Camera IP address'), '192.0.2.1');
    await user.click(screen.getByRole('button', { name: 'Add camera' }));
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveAttribute('data-path', '/cameras/cam-new'));
    expect(screen.getByTestId('probe')).toHaveAttribute('data-label', 'Caméras');
  });

  test('a phrase the language does not have shows English, never the key or a blank', async () => {
    await show(wrapped(formRoutes()), { cameras: [CAM], kids: KIDS, route: '/cameras/cam-1' });
    // 'cameraForm.username' is deliberately missing from the stub.
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
    expect(screen.queryByLabelText('cameraForm.username')).toBeNull();
  });

  test('the open-on-error rule still skips our own two messages in another language (it compares the message, not its words)', async () => {
    const { user } = await show(wrapped(formRoutes()), { kids: KIDS, route: '/setup' });
    // A new form opens Advanced; the person closes it, then asks for something that fails with the form's own message.
    const advanced = screen.getByRole('button', { name: /^Advanced/ });
    expect(advanced).toHaveAttribute('aria-expanded', 'true');
    await user.click(advanced);
    await user.click(screen.getByRole('button', { name: 'Fetch from ONVIF' }));
    expect(await screen.findByText('Saisissez d’abord l’adresse IP de la caméra')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Advanced/ })).toHaveAttribute('aria-expanded', 'false');
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-2: our own messages re-translate when the language arrives', () => {
  // The form and the picker KEEP a message in state. It is set once, possibly before a slow language file lands; a finished sentence in
  // state would stay English. The stub file waits on `gate`, so the message is set in English first.
  function gated() {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    return { release, files: { '../locales/fr.json': async () => { await gate; return { default: FRENCH }; } } };
  }
  const settle = (g) => act(async () => { g.release(); });
  const later = (ui, g, options) => renderAs(FR_ADMIN, wrapped(ui, { files: g.files }), options);

  test('★ "Enter the camera IP first" (fetching with no address) becomes French', async () => {
    const g = gated();
    const { user } = later(formRoutes(), g, { kids: KIDS, route: '/setup' });
    await user.click(screen.getByRole('button', { name: 'Fetch from ONVIF' }));
    expect(await screen.findByText('Enter the camera IP first')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText('Saisissez d’abord l’adresse IP de la caméra')).toBeInTheDocument();
  });

  test('★ "Assign this camera to a child ..." becomes French', async () => {
    const g = gated();
    const { user } = later(formRoutes(), g, { kids: KIDS, route: '/setup' });
    await user.type(screen.getByLabelText('Name'), 'Spare room');
    await user.type(screen.getByLabelText('Camera IP address'), '192.0.2.1');
    await user.click(screen.getByRole('button', { name: 'Add camera' }));
    expect(await screen.findByText('Assign this camera to a child before continuing setup.')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText('Associez cette caméra à un enfant avant de continuer.')).toBeInTheDocument();
  });

  test('★ the talk login result, "works" with its codec and "enter the username first", become French; the server\'s own text does not', async () => {
    const g = gated();
    postSpy.mockResolvedValueOnce({ codec: 'pcmu' }).mockRejectedValueOnce(new Error('A server message'));
    const { user } = later(formRoutes(), g, { cameras: [CAM], kids: KIDS, route: '/cameras/cam-1' });
    await user.click(screen.getByRole('button', { name: /^Advanced/ }));
    await user.click(screen.getByRole('button', { name: 'Verify login' }));
    expect(await screen.findByText('Talk login works — pcmu')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText('L’identifiant audio fonctionne — pcmu')).toBeInTheDocument();
    // The server's reason is shown as it came, in either language.
    await user.click(screen.getByRole('button', { name: 'Verify login' }));
    expect(await screen.findByText('A server message')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Talk username'));
    await user.click(screen.getByRole('button', { name: 'Verify login' }));
    expect(await screen.findByText('Saisissez d’abord l’identifiant audio')).toBeInTheDocument();
  });

  test('★ the bed-area refusal and the copy note become French', async () => {
    vi.spyOn(api, 'url').mockReturnValue('http://host/snap');
    const g = gated();
    const { user } = later(<CribZonePicker cameraId="cam-a" zone={null} onChange={() => {}} />, g);
    await user.click(screen.getByRole('button', { name: 'Copy / paste zone' }));
    fireEvent.change(screen.getByLabelText('Paste a bed area'), { target: { value: `[${Array(COLS * ROWS + 1).fill('{"x":0,"y":0,"w":0.1,"h":0.1}').join(',')}]` } });
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That has more than 576 shapes, which is more than the grid can hold.');
    await settle(g);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Plus de 576 formes.'));
  });

  test('★ the copy note: "Select the text and copy it yourself." set in English becomes French', async () => {
    vi.spyOn(api, 'url').mockReturnValue('http://host/snap');
    const g = gated();
    const { user } = later(<CribZonePicker cameraId="cam-a" zone={[{ x: 0, y: 0, w: 0.25, h: 0.5 }]} onChange={() => {}} />, g);
    // After later(): userEvent.setup() installs its own clipboard stub, so removing it has to come second.
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    await user.click(screen.getByRole('button', { name: 'Copy / paste zone' }));
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    expect(await screen.findByText('Select the text and copy it yourself.')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText('Sélectionnez le texte et copiez-le vous-même.')).toBeInTheDocument();
  });

  // The next three were found by the agy review of this PR: the talk-username message was only ever set AFTER the language had
  // arrived, the "Copied." note was never set before it, and the second of the form's own open-on-error exemptions was not driven.
  test('★ "Enter the talk username first", set in English, becomes French', async () => {
    const g = gated();
    const { user } = later(formRoutes(), g, { cameras: [CAM], kids: KIDS, route: '/cameras/cam-1' });
    await user.click(screen.getByRole('button', { name: /^Advanced/ }));
    await user.clear(screen.getByLabelText('Talk username'));
    await user.click(screen.getByRole('button', { name: 'Verify login' }));
    expect(await screen.findByText('Enter the talk username first')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText('Saisissez d’abord l’identifiant audio')).toBeInTheDocument();
  });

  test('★ the copy note "Copied." set in English becomes French', async () => {
    vi.spyOn(api, 'url').mockReturnValue('http://host/snap');
    const g = gated();
    const { user } = later(<CribZonePicker cameraId="cam-a" zone={[{ x: 0, y: 0, w: 0.25, h: 0.5 }]} onChange={() => {}} />, g);
    await user.click(screen.getByRole('button', { name: 'Copy / paste zone' }));
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    expect(await screen.findByText('Copied.')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText('Copié.')).toBeInTheDocument();
  });

  test('the open-on-error rule also skips the "assign this camera to a child" message in another language', async () => {
    const { user } = await show(wrapped(formRoutes()), { kids: KIDS, route: '/setup' });
    const advanced = screen.getByRole('button', { name: /^Advanced/ });
    await user.click(advanced);
    await user.type(screen.getByLabelText('Nom'), 'Spare room'); // 'cameraForm.name' is one of the stub's French words
    await user.type(screen.getByLabelText('Camera IP address'), '192.0.2.1');
    await user.click(screen.getByRole('button', { name: 'Add camera' }));
    expect(await screen.findByText('Associez cette caméra à un enfant avant de continuer.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Advanced/ })).toHaveAttribute('aria-expanded', 'false');
  });

  test('a failed save on the sensors screen: our "Not saved." follows the language, the server\'s text stays', async () => {
    getSpy.mockImplementation((path) => Promise.resolve(String(path).endsWith('/nightlight')
      ? { detected: true, enabled: true, status: 'ok', groups: { climate: true, radar: true, light: true, pad: true } } : {}));
    putSpy.mockRejectedValueOnce(new Error('boom'));
    const g = gated();
    const { user } = later(<Routes><Route path="/cameras/:id/nightlight" element={<NightlightCameraSettings />} /></Routes>, g,
      { cameras: [CAM], route: '/cameras/cam-1/nightlight' });
    await user.click(await screen.findByRole('switch', { name: 'Radar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved. boom');
    await settle(g);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Non enregistré. boom'));
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2b-2: the helpers these screens rely on', () => {
  const english = createTranslator(ENGLISH);

  test('★ parseZoneText: a refusal carries a KEY and its params, and `reason` is still the English sentence from the same phrase', () => {
    const cases = [
      ['x'.repeat(100001), 'cribZone.refuse.tooLong', undefined],
      ['hello', 'cribZone.refuse.notBedArea', undefined],
      ['5', 'cribZone.refuse.notBedArea', undefined],
      ['[]', 'cribZone.refuse.empty', undefined],
      [`[${Array(COLS * ROWS + 1).fill('{"x":0,"y":0,"w":0.1,"h":0.1}').join(',')}]`, 'cribZone.refuse.tooMany', { max: COLS * ROWS }],
      ['[{"x":0,"y":0,"w":0.5}]', 'cribZone.refuse.needNumbers', undefined],
      ['[{"x":0,"y":0,"w":0,"h":0.5}]', 'cribZone.refuse.needSize', undefined],
      ['[{"x":0.6,"y":0,"w":0.5,"h":0.5}]', 'cribZone.refuse.outside', undefined],
      ['[{"x":0.001,"y":0.001,"w":0.01,"h":0.01}]', 'cribZone.refuse.noSquares', undefined],
    ];
    for (const [text, key, params] of cases) {
      const res = parseZoneText(text);
      expect(res.ok, key).toBe(false);
      expect(res.key).toBe(key);
      expect(res.params).toEqual(params);
      expect(res.reason).toBe(english(key, params));
      expect(Object.hasOwn(ENGLISH, key)).toBe(true);
    }
    // A zone that is accepted has no reason and no key.
    const good = parseZoneText('[{"x":0,"y":0,"w":0.25,"h":0.5}]');
    expect(good.ok).toBe(true);
    expect(good.rects).toEqual(cellsToRects(rectsToCells([{ x: 0, y: 0, w: 0.25, h: 0.5 }])));
  });

  test('STATUS_KEYS: every status the server reports has a key, and the phrase behind it is the word the screen used to show', () => {
    expect(Object.fromEntries(Object.entries(STATUS_KEYS).map(([status, key]) => [status, english(key)]))).toEqual({
      ok: 'Connected', connecting: 'Connecting…', offline: 'Camera not answering', login_failed: 'Sensor login failed',
      wrong_device: 'A different device answers at this address', off: 'Off',
    });
  });
});
