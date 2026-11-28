// lib/saveBlobDownload.js: save a BINARY file (the sleep report's PDF) in a browser (a normal download) or in the native app (Downloads
// folder, then the share sheet), with a message fit to show when it cannot; and the file name the report gets (issue #1236).
// saveTextDownload's own tests (saveTextDownload.test.js) still pass unchanged against the pieces it now shares with this file.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import * as bridge from '../src/lib/nativeBridge.js';
import { UPDATE_APP_MESSAGE, fileNameSlug, reportPdfFileName, saveBlobDownload } from '../src/lib/saveBlobDownload.js';

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff, 0x80]); // "%PDF-" then bytes that are not valid UTF-8

describe('in a browser', () => {
  beforeEach(() => {
    vi.spyOn(bridge, 'isNativeApp').mockReturnValue(false);
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  });

  test('★ it makes an object URL for the bytes, clicks a hidden link with the file name, removes it, and revokes the URL a second later', async () => {
    vi.useFakeTimers();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() { this.dataset.clicked = this.download; });
    const seen = [];
    const original = document.body.appendChild.bind(document.body);
    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => { seen.push({ href: node.href, download: node.download }); return original(node); });
    expect(await saveBlobDownload('nightlight-sam-week-2026-11-02.pdf', PDF_BYTES, 'application/pdf')).toBe('');
    expect(click).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([{ href: 'blob:x', download: 'nightlight-sam-week-2026-11-02.pdf' }]);
    expect(document.querySelector('a[download]'), 'the link is removed again').toBeNull();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');
  });

  test('★ the blob holds the exact bytes, untouched (not text-encoded), under the given type', async () => {
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await saveBlobDownload('f.pdf', PDF_BYTES, 'application/pdf');
    const blob = URL.createObjectURL.mock.calls[0][0];
    expect(blob.type).toBe('application/pdf');
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([...PDF_BYTES]);
  });

  test('★ a click that throws still removes the link and still revokes the object URL, and the error reaches the caller', async () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => { throw new Error('blocked'); });
    await expect(saveBlobDownload('f.pdf', PDF_BYTES, 'application/pdf')).rejects.toThrow('blocked');
    expect(document.querySelector('a[download]'), 'the link is removed').toBeNull();
    vi.advanceTimersByTime(1000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');
  });

  test('a Blob is passed through as it is', async () => {
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const blob = new Blob([PDF_BYTES], { type: 'application/pdf' });
    await saveBlobDownload('f.pdf', blob, 'application/pdf');
    expect(URL.createObjectURL.mock.calls[0][0]).toBe(blob);
  });
});

describe('in the native app', () => {
  beforeEach(() => vi.spyOn(bridge, 'isNativeApp').mockReturnValue(true));

  test('★ it hands the bytes and the application/pdf type to the shell\'s save, and says where to look', async () => {
    vi.spyOn(bridge, 'hasFileExport').mockReturnValue(true);
    const save = vi.spyOn(bridge, 'saveBlobToDownloads').mockResolvedValue(true);
    const message = await saveBlobDownload('r.pdf', PDF_BYTES, 'application/pdf');
    expect(message).toMatch(/Downloads folder/);
    expect(save).toHaveBeenCalledTimes(1);
    const [filename, blob, mime, shareTitle] = save.mock.calls[0];
    expect(filename).toBe('r.pdf');
    expect(mime).toBe('application/pdf');
    expect(shareTitle).toBe('Save or share report');
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([...PDF_BYTES]);
  });

  test('★ an app build without the file plugins gets the "update the app" explanation, and nothing is attempted', async () => {
    vi.spyOn(bridge, 'hasFileExport').mockReturnValue(false);
    const save = vi.spyOn(bridge, 'saveBlobToDownloads');
    await expect(saveBlobDownload('r.pdf', PDF_BYTES, 'application/pdf')).rejects.toThrow(/Update to the latest app version/);
    expect(UPDATE_APP_MESSAGE).toMatch(/Update to the latest app version/);
    expect(save).not.toHaveBeenCalled();
  });

  test('a save the shell could not do says so plainly', async () => {
    vi.spyOn(bridge, 'hasFileExport').mockReturnValue(true);
    vi.spyOn(bridge, 'saveBlobToDownloads').mockResolvedValue(false);
    await expect(saveBlobDownload('r.pdf', PDF_BYTES, 'application/pdf')).rejects.toThrow(/Couldn't save the file on this device/);
  });

  test('it does not also start a browser download (it cannot work in the shell, and would do nothing)', async () => {
    vi.spyOn(bridge, 'hasFileExport').mockReturnValue(true);
    vi.spyOn(bridge, 'saveBlobToDownloads').mockResolvedValue(true);
    URL.createObjectURL = vi.fn();
    await saveBlobDownload('r.pdf', PDF_BYTES, 'application/pdf');
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});

// The share sheet is the fallback when the phone has no Download plugin. Driven through the REAL bridge (a fake Capacitor on window),
// because the title is chosen inside it.
describe('the share sheet title', () => {
  const fakeShell = () => {
    const Share = { share: vi.fn().mockResolvedValue({}) };
    const Filesystem = { writeFile: vi.fn().mockResolvedValue({}), getUri: vi.fn().mockResolvedValue({ uri: 'file:///x.pdf' }) };
    window.Capacitor = { isNativePlatform: () => true, Plugins: { Share, Filesystem } };
    return Share;
  };
  afterEach(() => { delete window.Capacitor; });

  test('★ a PDF is offered as "Save or share report", not as a clip', async () => {
    const Share = fakeShell();
    expect(await saveBlobDownload('r.pdf', PDF_BYTES, 'application/pdf')).toMatch(/share sheet/);
    expect(Share.share).toHaveBeenCalledWith(expect.objectContaining({ title: 'r.pdf', dialogTitle: 'Save or share report' }));
  });

  test('the clip player\'s own call, with no title given, keeps its wording', async () => {
    const Share = fakeShell();
    expect(await bridge.saveBlobToDownloads('c.mp4', new Blob(['x']), 'video/mp4')).toBe(true);
    expect(Share.share).toHaveBeenCalledWith(expect.objectContaining({ dialogTitle: 'Save or share clip' }));
  });
});

describe('the file name', () => {
  test('★ nightlight-<name>-<week|month>-<first day>.pdf', () => {
    expect(reportPdfFileName({ childName: 'Sam', kind: 'week', from: '2026-11-02' })).toBe('nightlight-sam-week-2026-11-02.pdf');
    expect(reportPdfFileName({ childName: 'Sam', kind: 'month', from: '2026-10-01' })).toBe('nightlight-sam-month-2026-10-01.pdf');
  });

  test('★ the name is lower-case ASCII: accents lose their mark, spaces and punctuation become single hyphens', () => {
    expect(fileNameSlug('Zoë')).toBe('zoe');
    expect(fileNameSlug('Mary-Ann  O\'Neil')).toBe('mary-ann-o-neil');
    expect(fileNameSlug('  SAM  ')).toBe('sam');
    expect(fileNameSlug('a/b\\c:d*e?"f<g>h|i')).toBe('a-b-c-d-e-f-g-h-i');
  });

  test('★ a name with no Latin letter, or none at all, is "child", never an empty or all-hyphen name', () => {
    for (const name of ['李小龍', 'สมชาย', '😴', '---', '', '   ', null, undefined]) expect(fileNameSlug(name)).toBe('child');
    expect(reportPdfFileName({ childName: '李小龍', kind: 'week', from: '2026-11-02' })).toBe('nightlight-child-week-2026-11-02.pdf');
  });

  test('a very long name is cut, without a trailing hyphen', () => {
    const slug = fileNameSlug(`${'a'.repeat(29)} b${'c'.repeat(40)}`);
    expect(slug.length).toBeLessThanOrEqual(30);
    expect(slug.endsWith('-')).toBe(false);
  });

  test('★ the child\'s id is not an input at all: only the name decides, so no id can reach a file name', () => {
    expect(reportPdfFileName({ childName: 'Sam', id: 'kid-1', childId: 'kid-1', kind: 'week', from: '2026-11-02' })).not.toMatch(/kid-1/);
    expect(reportPdfFileName.length).toBe(1);
  });

  test('a start date that is not a date does not put its text in the name', () => {
    expect(reportPdfFileName({ childName: 'Sam', kind: 'week', from: '../../etc' })).toBe('nightlight-sam-week-report.pdf');
  });

  test('anything but "month" is a week, so a bad kind cannot invent a name', () => {
    expect(reportPdfFileName({ childName: 'Sam', kind: 'year', from: '2026-11-02' })).toBe('nightlight-sam-week-2026-11-02.pdf');
  });
});
