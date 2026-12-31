// THE WORDS THE WEB APP SPEAKS FOR THE PHONE APP, IN THE APP'S LANGUAGE (issue #1282, translations phase 8a).
//
// The English of these strings is frozen in phoneStringsEnglishFrozen.test.jsx. This file holds what changed: with a language on, the
// PDF save's note and failures, the share-sheet titles, the notification's "Multiple Cameras" and the lock screen's titles come out in
// that language. Run with the real French draft (a machine translation: these tests prove the words are USED, not that they read well).
//
// THE CLAIMS, each with the test that fails without it:
//   - SleepReport turns the three fixed sentences saveBlobDownload answers with into the language's words      "the report page, after a native save"
//   - any OTHER message, including one named like an object property, is shown exactly as it came              "an unknown message"
//   - saveBlobDownload words the share title in the language when handed a translator, and in English when not   "the share sheet title of a report"
//   - saveTextFile uses a title it is given                                                                      "the diagnostics share title"
//   - the label for several cameras can be set, ignores an empty or non-string value, updates a RUNNING
//     notification only when it changes and two or more cameras play, and goes back to English on unmount        "the notification label"
//   - the lock screen is titled in the language                                                                 "the lock-screen title"
//   - each CALLER (DiagnosticsCard, CameraReportButton, MediaPlayerModal) hands the French share title to the bridge   "from the real components"
//
// NOT HERE: the native side's own words (Kotlin / Swift, phases 8b and 8c), a real share sheet (a device).
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, renderHook, screen, waitFor } from '@testing-library/react';
import { Routes, Route } from 'react-router-dom';
import { renderAs, ADMIN } from './helpers/render.jsx';
import SleepReport from '../src/pages/SleepReport.jsx';
import DiagnosticsCard from '../src/components/DiagnosticsCard.jsx';
import CameraReportButton from '../src/components/CameraReportButton.jsx';
import MediaPlayerModal from '../src/components/MediaPlayerModal.jsx';
import { I18nProvider, useT } from '../src/lib/I18nContext.jsx';
import { api } from '../src/lib/api.js';
import { createTranslator } from '../src/lib/i18n.js';
import * as bridge from '../src/lib/nativeBridge.js';
import { reportPdfBytes } from '../src/lib/reportPdf.js';
import { saveBlobDownload, SAVED_MESSAGE, SAVE_FAILED_MESSAGE, UPDATE_APP_MESSAGE } from '../src/lib/saveBlobDownload.js';
import { useNowPlayingSession } from '../src/lib/useNowPlaying.js';
import FRENCH from '../src/locales/fr.json';
import { weekReport } from './helpers/reportFixtures.js';

// The page's call into the PDF is a spy (the bytes are made for real in reportPdf.test.js); the save is the REAL saveBlobDownload over a
// spied bridge, because the sentence it answers with is what the page maps.
// A whole-module stub, not importOriginal: this file never needs the real PDF writer, so it does not load pdf-lib at all.
vi.mock('../src/lib/reportPdf.js', () => ({ reportPdfBytes: vi.fn() }));

afterEach(() => { vi.restoreAllMocks(); vi.mocked(reportPdfBytes).mockReset(); delete window.Capacitor; });

const frT = createTranslator(FRENCH, { language: 'fr' });
const KID = { id: 'kid-1', name: 'Child B' };
const FR_ADMIN = { ...ADMIN, language: 'fr' };
const PAGE = <Routes><Route path="/children/:id/reports" element={<SleepReport />} /></Routes>;
const memoryStorage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const FILES = { '../locales/fr.json': async () => ({ default: FRENCH }) };
const FrenchProvider = ({ children }) => <I18nProvider files={FILES} storage={memoryStorage()} browser={['fr']}>{children}</I18nProvider>;

describe('the report page, after a native save', () => {
  // Opens the French week report, presses the PDF button with the shell answering as `shell` says, and returns once the save settled.
  async function saveWith(shell) {
    vi.spyOn(api, 'get').mockResolvedValue(weekReport());
    vi.mocked(reportPdfBytes).mockResolvedValue(new Uint8Array([37, 80, 68, 70]));
    vi.spyOn(bridge, 'isNativeApp').mockReturnValue(true);
    vi.spyOn(bridge, 'hasFileExport').mockReturnValue(shell.hasFileExport ?? true);
    const save = vi.spyOn(bridge, 'saveBlobToDownloads');
    if (shell.rejects) save.mockRejectedValue(new Error(shell.rejects)); else save.mockResolvedValue(shell.handled);
    const { user } = renderAs(FR_ADMIN, <FrenchProvider>{PAGE}</FrenchProvider>, { kids: [KID], route: '/children/kid-1/reports' });
    const button = await screen.findByRole('button', { name: 'Télécharger le PDF' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await waitFor(() => expect(button).toBeEnabled());
    return save;
  }

  test('★ a save that worked: the note is French, and it is not the English sentence', async () => {
    const save = await saveWith({ handled: true });
    expect(await screen.findByText(FRENCH['nativeApp.saved.downloadsOrShare'])).toBeTruthy();
    expect(screen.queryByText(SAVED_MESSAGE)).toBeNull();
    // The share title reached the shell in French too (the page hands saveBlobDownload its translator).
    expect(save.mock.calls[0][3]).toBe(FRENCH['nativeApp.shareTitle.report']);
  });

  test('★ a save the shell could not do: the failure is French', async () => {
    await saveWith({ handled: false });
    expect(await screen.findByText(FRENCH['nativeApp.saveFailed'])).toBeTruthy();
    expect(screen.queryByText(SAVE_FAILED_MESSAGE)).toBeNull();
  });

  test('★ an app without the file plugins: the "update the app" message is French', async () => {
    await saveWith({ hasFileExport: false });
    expect(await screen.findByText(FRENCH['nativeApp.updateApp'])).toBeTruthy();
    expect(screen.queryByText(UPDATE_APP_MESSAGE)).toBeNull();
  });

  test.each(['disk on fire', 'constructor', 'toString', '__proto__'])('★ an unknown message (%s) is shown exactly as it came, never mistaken for a known one', async (message) => {
    await saveWith({ rejects: message });
    expect(await screen.findByText(message)).toBeTruthy();
  });
});

describe('the share sheet title of a report', () => {
  beforeEach(() => {
    vi.spyOn(bridge, 'isNativeApp').mockReturnValue(true);
    vi.spyOn(bridge, 'hasFileExport').mockReturnValue(true);
  });

  test('★ handed a French translator, the shell gets the French title', async () => {
    const save = vi.spyOn(bridge, 'saveBlobToDownloads').mockResolvedValue(true);
    await saveBlobDownload('r.pdf', new Uint8Array([1]), 'application/pdf', frT);
    expect(save.mock.calls[0][3]).toBe('Enregistrer ou partager le rapport');
  });

  test('★ handed no translator, the English title (a caller that has none is unchanged)', async () => {
    const save = vi.spyOn(bridge, 'saveBlobToDownloads').mockResolvedValue(true);
    await saveBlobDownload('r.pdf', new Uint8Array([1]), 'application/pdf');
    expect(save.mock.calls[0][3]).toBe('Save or share report');
  });
});

describe('the diagnostics share title', () => {
  test('★ saveTextFile offers the sheet under the title it is given, and under the English one when given none', async () => {
    const Share = { share: vi.fn().mockResolvedValue({}) };
    const Filesystem = { writeFile: vi.fn().mockResolvedValue({}), getUri: vi.fn().mockResolvedValue({ uri: 'file:///x' }) };
    window.Capacitor = { isNativePlatform: () => true, Plugins: { Share, Filesystem } };
    await bridge.saveTextFile('d.txt', 'x', frT('nativeApp.shareTitle.diagnostics'));
    expect(Share.share).toHaveBeenLastCalledWith(expect.objectContaining({ dialogTitle: 'Enregistrer ou partager les diagnostics' }));
    await bridge.saveTextFile('d.txt', 'x');
    expect(Share.share).toHaveBeenLastCalledWith(expect.objectContaining({ dialogTitle: 'Save or share diagnostics' }));
  });
});

describe('the notification label', () => {
  let start;
  beforeEach(() => {
    start = vi.fn().mockResolvedValue({});
    window.Capacitor = { isNativePlatform: () => true, Plugins: { BackgroundAudio: { start, stop: vi.fn().mockResolvedValue({}) } } };
  });
  afterEach(() => {
    bridge.setBackgroundListening('a', 'x', false);
    bridge.setBackgroundListening('b', 'x', false);
    bridge.setMultipleCamerasLabel(bridge.DEFAULT_MULTIPLE_CAMERAS_LABEL);
  });
  const two = () => { bridge.setBackgroundListening('a', 'One', true); bridge.setBackgroundListening('b', 'Two', true); };

  test('★ a label that is set is the one sent for two cameras, and one camera still sends its own name', () => {
    bridge.setMultipleCamerasLabel('Plusieurs caméras');
    bridge.setBackgroundListening('a', 'One', true);
    expect(start).toHaveBeenLastCalledWith({ label: 'One' });
    bridge.setBackgroundListening('b', 'Two', true);
    expect(start).toHaveBeenLastCalledWith({ label: 'Plusieurs caméras' });
  });

  test.each([['an empty string', ''], ['undefined', undefined], ['null', null], ['a number', 42], ['an object', { a: 1 }]])('★ %s is ignored: the label stays', (_name, value) => {
    bridge.setMultipleCamerasLabel('Plusieurs caméras');
    expect(() => bridge.setMultipleCamerasLabel(value)).not.toThrow();
    two();
    expect(start).toHaveBeenLastCalledWith({ label: 'Plusieurs caméras' });
  });

  test('★ a change while two cameras play updates the running notification; the same label again, or one camera, does not', () => {
    two();
    start.mockClear();
    bridge.setMultipleCamerasLabel('Plusieurs caméras');
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenLastCalledWith({ label: 'Plusieurs caméras' });
    bridge.setMultipleCamerasLabel('Plusieurs caméras');
    expect(start).toHaveBeenCalledTimes(1);
    bridge.setBackgroundListening('b', 'Two', false);
    start.mockClear();
    bridge.setMultipleCamerasLabel('Varias cámaras');
    expect(start).not.toHaveBeenCalled();
  });

  test('★ a French provider sets the label, and unmounting puts the English back (and updates a running notification)', async () => {
    const Probe = () => <p>{useT()('nativeApp.multipleCameras')}</p>;
    const { unmount } = render(<FrenchProvider><Probe /></FrenchProvider>);
    await screen.findByText(FRENCH['nativeApp.multipleCameras']);
    two();
    // WAIT for the label, do not assert at once: the words being on screen does not mean the provider's passive effect has run yet
    // (it did on a dev machine and not on CI's slower runner, PR #1335). Two cameras are already playing, so the effect's change of
    // the label also updates the running notification, which is what this waits on.
    await waitFor(() => expect(start).toHaveBeenLastCalledWith({ label: FRENCH['nativeApp.multipleCameras'] }));
    start.mockClear();
    unmount();
    expect(start).toHaveBeenLastCalledWith({ label: 'Multiple Cameras' });
  });
});

describe('the lock-screen title', () => {
  let session;
  beforeEach(() => {
    session = { metadata: null, playbackState: 'none', setActionHandler: vi.fn() };
    Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true });
    globalThis.MediaMetadata = class { constructor(init) { Object.assign(this, init); } };
    window.Capacitor = { isNativePlatform: () => true, Plugins: { BackgroundAudio: { start: vi.fn().mockResolvedValue({}), stop: vi.fn().mockResolvedValue({}) } } };
  });
  afterEach(() => {
    bridge.setBackgroundListening('a', 'x', false);
    bridge.setBackgroundListening('b', 'x', false);
    delete navigator.mediaSession;
    delete globalThis.MediaMetadata;
  });
  const mount = (cameraName) => renderHook(() => useNowPlayingSession({ enabled: true, cameraName, mediaElRef: { current: null } }), { wrapper: FrenchProvider });

  test('★ a camera with no name reads "Caméra" once the language has loaded (it retitles, it does not stay English)', async () => {
    mount('');
    await waitFor(() => expect(session.metadata?.title).toBe(FRENCH['nativeApp.cameraFallback']));
  });

  test('★ two cameras read the French "several cameras" title', async () => {
    bridge.setBackgroundListening('a', 'One', true);
    bridge.setBackgroundListening('b', 'Two', true);
    mount('One');
    await waitFor(() => expect(session.metadata?.title).toBe(FRENCH['nativeApp.multipleCameras']));
  });

  test('a camera with a name keeps its name, and the artist stays the app', async () => {
    bridge.setBackgroundListening('a', 'Nursery', true);
    mount('Nursery');
    await waitFor(() => expect(session.metadata?.title).toBe('Nursery'));
    expect(session.metadata.artist).toBe('Nightlight');
  });
});

// THE CALLERS' WIRING: a share title that the bridge accepts is worth nothing if a caller forgets to hand it over. Each real component is
// clicked through under the French provider (native app mocked), and the French title must reach the bridge's save.
describe('the share sheet title, from the real components', () => {
  const asNativeShell = () => {
    vi.spyOn(bridge, 'isNativeApp').mockReturnValue(true);
    vi.spyOn(bridge, 'hasFileExport').mockReturnValue(true);
    // The Downloads folder is "unavailable", so the diagnostics-type saves fall through to the share sheet.
    vi.spyOn(bridge, 'saveToDownloads').mockResolvedValue(false);
    return vi.spyOn(bridge, 'saveTextFile').mockResolvedValue(true);
  };

  test('★ DiagnosticsCard hands saveTextFile the French diagnostics title', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ version: '1' });
    const saveText = asNativeShell();
    const { user } = renderAs(FR_ADMIN, <FrenchProvider><DiagnosticsCard title="x" /></FrenchProvider>);
    await user.click(await screen.findByRole('button', { name: FRENCH['diagnostics.download'] }));
    await waitFor(() => expect(saveText).toHaveBeenCalledTimes(1));
    expect(saveText.mock.calls[0][2]).toBe(FRENCH['nativeApp.shareTitle.diagnostics']);
  });

  test('★ CameraReportButton hands saveTextFile the French diagnostics title', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
    const saveText = asNativeShell();
    const { user } = renderAs(FR_ADMIN, <FrenchProvider><CameraReportButton payload={{ host: '192.168.1.2' }} /></FrenchProvider>);
    await user.click(await screen.findByRole('button', { name: FRENCH['cameraReport.generate'] }));
    await waitFor(() => expect(saveText).toHaveBeenCalledTimes(1));
    expect(saveText.mock.calls[0][2]).toBe(FRENCH['nativeApp.shareTitle.diagnostics']);
  });

  test('★ MediaPlayerModal hands saveBlobToDownloads the French clip title', async () => {
    vi.spyOn(bridge, 'isNativeApp').mockReturnValue(true);
    const saveBlob = vi.spyOn(bridge, 'saveBlobToDownloads').mockResolvedValue(true);
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, blob: () => Promise.resolve(new Blob(['x'])) });
    try {
      const { user } = renderAs(FR_ADMIN, (
        <FrenchProvider>
          <MediaPlayerModal title="t" videoPath="/c/clip" posterPath="/c/snap" filename="c.mp4" meta="m" onClose={() => {}} />
        </FrenchProvider>
      ));
      await user.click(await screen.findByRole('button', { name: FRENCH['mediaPlayer.download'] }));
      await waitFor(() => expect(saveBlob).toHaveBeenCalledTimes(1));
      expect(saveBlob.mock.calls[0][3]).toBe(FRENCH['nativeApp.shareTitle.clip']);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
