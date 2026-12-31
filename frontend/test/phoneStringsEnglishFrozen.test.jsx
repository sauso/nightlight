// THE ENGLISH OF THE STRINGS THE WEB APP HANDS TO THE PHONE APP, FROZEN (issue #1282, translations phase 8a).
//
// Phase 8a moves a few English sentences that the web code sends to, or shows for, the native shell (the share-sheet titles, the save
// notes of the PDF report, the notification label "Multiple Cameras", the lock screen's title) into the word files. English must come
// out byte for byte what it did, so this file was written against the code BEFORE that change and passes on it; the commit that moves
// the words must not edit an expectation here. (Same shape as reportEnglishFrozen.test.jsx.)
//
// What each test fails on: a reworded sentence, a title that changed, "Multiple Cameras" shown for one camera or a name for two.
// NOT HERE: the French words (phoneStringsWords.test.jsx), the native side (Kotlin / Swift, a later phase).
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import * as bridge from '../src/lib/nativeBridge.js';
import { UPDATE_APP_MESSAGE, saveBlobDownload } from '../src/lib/saveBlobDownload.js';
import { useNowPlayingSession } from '../src/lib/useNowPlaying.js';

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

afterEach(() => { vi.restoreAllMocks(); delete window.Capacitor; });

describe('saveBlobDownload, in the native app', () => {
  beforeEach(() => vi.spyOn(bridge, 'isNativeApp').mockReturnValue(true));

  test('★ a save the shell handled returns the exact note, and the share sheet is titled "Save or share report"', async () => {
    vi.spyOn(bridge, 'hasFileExport').mockReturnValue(true);
    const save = vi.spyOn(bridge, 'saveBlobToDownloads').mockResolvedValue(true);
    expect(await saveBlobDownload('r.pdf', PDF_BYTES, 'application/pdf'))
      .toBe('Saved. Look in your Downloads folder, or in the share sheet if one opened.');
    expect(save.mock.calls[0][3]).toBe('Save or share report');
  });

  test('★ a save the shell could not do throws the exact sentence', async () => {
    vi.spyOn(bridge, 'hasFileExport').mockReturnValue(true);
    vi.spyOn(bridge, 'saveBlobToDownloads').mockResolvedValue(false);
    await expect(saveBlobDownload('r.pdf', PDF_BYTES, 'application/pdf')).rejects.toThrow(new Error("Couldn't save the file on this device."));
  });

  test('★ an app without the file plugins throws the exact "update the app" sentence', async () => {
    vi.spyOn(bridge, 'hasFileExport').mockReturnValue(false);
    await expect(saveBlobDownload('r.pdf', PDF_BYTES, 'application/pdf')).rejects.toThrow(new Error(UPDATE_APP_MESSAGE));
    expect(UPDATE_APP_MESSAGE).toBe('This version of the app can’t export files. Update to the latest app version and try again.');
  });
});

describe('the share sheet titles the bridge itself chooses', () => {
  const fakeShell = () => {
    const Share = { share: vi.fn().mockResolvedValue({}) };
    const Filesystem = { writeFile: vi.fn().mockResolvedValue({}), getUri: vi.fn().mockResolvedValue({ uri: 'file:///x' }) };
    window.Capacitor = { isNativePlatform: () => true, Plugins: { Share, Filesystem } };
    return Share;
  };

  test('★ a clip saved with no title given is offered as "Save or share clip"', async () => {
    const Share = fakeShell();
    expect(await bridge.saveBlobToDownloads('c.mp4', new Blob(['x']), 'video/mp4')).toBe(true);
    expect(Share.share).toHaveBeenCalledWith(expect.objectContaining({ dialogTitle: 'Save or share clip' }));
  });

  test('★ a text file saved with no title given is offered as "Save or share diagnostics"', async () => {
    const Share = fakeShell();
    expect(await bridge.saveTextFile('d.txt', 'hello')).toBe(true);
    expect(Share.share).toHaveBeenCalledWith(expect.objectContaining({ dialogTitle: 'Save or share diagnostics' }));
  });
});

// The label the native notification is started with: the camera's name for one camera, "Multiple Cameras" for several. The bridge keeps
// its set of cameras at module level, so every test takes its cameras out again.
describe('the notification label sent to the native service', () => {
  let start;
  beforeEach(() => {
    start = vi.fn().mockResolvedValue({});
    window.Capacitor = { isNativePlatform: () => true, Plugins: { BackgroundAudio: { start, stop: vi.fn().mockResolvedValue({}) } } };
  });
  afterEach(() => { bridge.setBackgroundListening('a', 'x', false); bridge.setBackgroundListening('b', 'x', false); });

  test('★ one camera: its name', () => {
    bridge.setBackgroundListening('a', 'Nursery', true);
    expect(start).toHaveBeenLastCalledWith({ label: 'Nursery' });
  });

  test('★ two cameras: "Multiple Cameras"', () => {
    bridge.setBackgroundListening('a', 'Nursery', true);
    bridge.setBackgroundListening('b', 'Hallway', true);
    expect(start).toHaveBeenLastCalledWith({ label: 'Multiple Cameras' });
  });
});

// The lock screen's title, from a fake Media Session.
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
  const titleFor = (cameraName) => {
    const { unmount } = renderHook(() => useNowPlayingSession({ enabled: true, cameraName, mediaElRef: { current: null } }));
    const title = session.metadata?.title;
    unmount();
    return title;
  };

  test('★ one camera: its name, and the artist is the app', () => {
    bridge.setBackgroundListening('a', 'Nursery', true);
    expect(titleFor('Nursery')).toBe('Nursery');
    expect(session.metadata.artist).toBe('Nightlight');
  });

  test('★ a camera with no name: "Camera"', () => {
    expect(titleFor('')).toBe('Camera');
  });

  test('★ two or more cameras: "Multiple Cameras"', () => {
    bridge.setBackgroundListening('a', 'Nursery', true);
    bridge.setBackgroundListening('b', 'Hallway', true);
    expect(titleFor('Nursery')).toBe('Multiple Cameras');
  });
});
