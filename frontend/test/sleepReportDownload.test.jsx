// The Download PDF button on the weekly and monthly sleep report page (pages/SleepReport.jsx, issue #1236). The PDF itself is tested in
// reportLayout.test.js (what is on it) and reportPdf.test.js (the bytes), and the save in saveBlobDownload.test.js; here both are
// replaced by spies, so these tests are about the BUTTON: when it works, what it asks for, what it says, which period it saves.
//
// WHAT THIS PROTECTS: a button that downloads the wrong period (the one the person left, not the one on screen), one that is live while
// there is nothing to save, a failure that is silent or shown in a browser popup, and pdf-lib creeping into the page's own download.
import { describe, test, expect, vi, afterEach } from 'vitest';
import { screen, waitFor, act } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { Routes, Route } from 'react-router-dom';
import { renderAs, forEachRole, ADMIN, CAREGIVER } from './helpers/render.jsx';
import SleepReport from '../src/pages/SleepReport.jsx';
import { api } from '../src/lib/api.js';
import { reportPdfBytes } from '../src/lib/reportPdf.js';
import { saveBlobDownload } from '../src/lib/saveBlobDownload.js';
import { monthReport, weekReport } from './helpers/reportFixtures.js';

vi.mock('../src/lib/reportPdf.js', () => ({ reportPdfBytes: vi.fn() }));
// The real file-name function stays (the name is part of what is tested); only the save is a spy.
vi.mock('../src/lib/saveBlobDownload.js', async (importOriginal) => ({ ...(await importOriginal()), saveBlobDownload: vi.fn() }));

const KID = { id: 'kid-1', name: 'Child B' };
const BYTES = new Uint8Array([37, 80, 68, 70]);

afterEach(() => { vi.restoreAllMocks(); vi.mocked(reportPdfBytes).mockReset(); vi.mocked(saveBlobDownload).mockReset(); });

const page = <Routes><Route path="/children/:id/reports" element={<SleepReport />} /></Routes>;
const mount = (who = ADMIN, query = '') => renderAs(who, page, { kids: [KID], route: `/children/kid-1/reports${query}` });
const serve = (answer = (path) => (path.includes('period=month') ? monthReport() : weekReport())) => (
  vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(answer(String(path))))
);
const deferred = () => {
  let resolve; let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
const button = () => screen.getByRole('button', { name: /Download PDF|Preparing/ });
const ready = async () => { await screen.findByText('A typical night'); await waitFor(() => expect(button()).toBeEnabled()); };

describe('when the button works', () => {
  test('★ loading: the button is there and disabled, and a click asks for nothing', async () => {
    vi.spyOn(api, 'get').mockReturnValue(new Promise(() => {}));
    const { user } = mount();
    expect(button()).toBeDisabled();
    await user.click(button());
    expect(reportPdfBytes).not.toHaveBeenCalled();
  });

  test('★ failed: the button is disabled, with the failure screen and not the report', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('Request failed'));
    mount();
    await screen.findByText(/Request failed/);
    expect(button()).toBeDisabled();
  });

  test('★ empty (a child with no saved night): there is no Download button at all, because there is nothing to save', async () => {
    serve(() => weekReport({ earliest_night_date: null, nights: [] }));
    mount();
    await screen.findByText('No nights yet');
    expect(screen.queryByRole('button', { name: /Download PDF|Preparing/ })).toBeNull();
  });

  test('★ it is enabled once a report is on screen, for an admin and for a caregiver', async () => {
    serve();
    await forEachRole(async (_name, who) => {
      const { unmount } = mount(who);
      await ready();
      unmount();
    });
  });
});

describe('pressing it', () => {
  test('★ it says "Preparing…" and cannot be pressed again while the file is made, then saves the PDF under the period\'s name and goes quiet', async () => {
    serve();
    const made = deferred();
    vi.mocked(reportPdfBytes).mockReturnValue(made.promise);
    vi.mocked(saveBlobDownload).mockResolvedValue('');
    const { user } = mount();
    await ready();
    await user.click(button());
    expect(button()).toHaveTextContent('Preparing…');
    expect(button()).toBeDisabled();
    expect(saveBlobDownload).not.toHaveBeenCalled();
    await act(async () => { made.resolve(BYTES); });
    await waitFor(() => expect(saveBlobDownload).toHaveBeenCalledTimes(1));
    expect(saveBlobDownload).toHaveBeenCalledWith('nightlight-child-b-week-2026-11-02.pdf', BYTES, 'application/pdf', expect.any(Function)); // the 4th is the page's translator, for the share-sheet title (phase 8a)
    await waitFor(() => expect(button()).toHaveTextContent('Download PDF'));
    expect(button()).toBeEnabled();
    // Success is quiet in a browser: no message, no alert.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/Downloads folder/)).toBeNull();
  });

  test('★ it makes the file from the report on screen, with the child\'s name, the length, the viewer\'s locale and the HOUSEHOLD\'s timezone', async () => {
    serve();
    vi.mocked(reportPdfBytes).mockResolvedValue(BYTES);
    vi.mocked(saveBlobDownload).mockResolvedValue('');
    const { user } = mount();
    await ready();
    await user.click(button());
    await waitFor(() => expect(reportPdfBytes).toHaveBeenCalledTimes(1));
    const [report, options] = vi.mocked(reportPdfBytes).mock.calls[0];
    expect(report.period).toMatchObject({ kind: 'week', from: '2026-11-02' });
    expect(options.childName).toBe('Child B');
    expect(options.kind).toBe('week');
    expect(options.locale).toBe(navigator.language);
    expect(options.timeZone).toBe('Australia/Melbourne'); // the render helper's configured zone, not the device's and not a literal
    expect(options.now).toBeInstanceOf(Date);
  });

  test('★ it works for a caregiver as it does for an admin', async () => {
    serve();
    vi.mocked(reportPdfBytes).mockResolvedValue(BYTES);
    vi.mocked(saveBlobDownload).mockResolvedValue('');
    const { user } = mount(CAREGIVER);
    await ready();
    await user.click(button());
    await waitFor(() => expect(saveBlobDownload).toHaveBeenCalled());
  });

  test('★ it saves the period CURRENTLY SHOWN: switch to Month, then download, and the name says month and the month\'s report is what was made', async () => {
    const get = serve();
    vi.mocked(reportPdfBytes).mockResolvedValue(BYTES);
    vi.mocked(saveBlobDownload).mockResolvedValue('');
    const { user } = mount();
    await ready();
    await user.click(screen.getByRole('button', { name: 'Month' }));
    await screen.findByRole('heading', { name: 'October 2026' });
    await waitFor(() => expect(button()).toBeEnabled());
    await user.click(button());
    await waitFor(() => expect(saveBlobDownload).toHaveBeenCalled());
    expect(vi.mocked(saveBlobDownload).mock.calls[0][0]).toBe('nightlight-child-b-month-2026-10-01.pdf');
    expect(vi.mocked(reportPdfBytes).mock.calls[0][0].period.kind).toBe('month');
    expect(vi.mocked(reportPdfBytes).mock.calls[0][1].kind).toBe('month');
    expect(get).toHaveBeenCalled();
  });

  test('★ stepping to another period while the file is being made does not change which file is saved', async () => {
    serve();
    const made = deferred();
    vi.mocked(reportPdfBytes).mockReturnValue(made.promise);
    vi.mocked(saveBlobDownload).mockResolvedValue('');
    const { user } = mount();
    await ready();
    await user.click(button());
    await user.click(screen.getByRole('button', { name: 'Month' }));
    await act(async () => { made.resolve(BYTES); });
    await waitFor(() => expect(saveBlobDownload).toHaveBeenCalled());
    expect(vi.mocked(saveBlobDownload).mock.calls[0][0]).toBe('nightlight-child-b-week-2026-11-02.pdf');
  });

  test('it asks the server for nothing more: the PDF is made from the answer already on screen, and nothing is sent', async () => {
    const get = serve();
    const post = vi.spyOn(api, 'post');
    vi.mocked(reportPdfBytes).mockResolvedValue(BYTES);
    vi.mocked(saveBlobDownload).mockResolvedValue('');
    const { user } = mount();
    await ready();
    const before = get.mock.calls.length;
    await user.click(button());
    await waitFor(() => expect(saveBlobDownload).toHaveBeenCalled());
    expect(get.mock.calls.length).toBe(before);
    expect(post).not.toHaveBeenCalled();
  });
});

describe('when it fails', () => {
  test('★ a failure to make the file is an inline message, not a browser popup, and the button is usable again', async () => {
    serve();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    vi.mocked(reportPdfBytes).mockRejectedValue(new Error('chunk failed'));
    const { user } = mount();
    await ready();
    await user.click(button());
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t make the PDF. Try again.');
    expect(saveBlobDownload).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
    expect(button()).toBeEnabled();
    expect(button()).toHaveTextContent('Download PDF');
  });

  test('★ a failure to save shows the save\'s own plain-language message (an app too old to export files)', async () => {
    serve();
    vi.mocked(reportPdfBytes).mockResolvedValue(BYTES);
    vi.mocked(saveBlobDownload).mockRejectedValue(new Error('This version of the app can’t export files. Update to the latest app version and try again.'));
    const { user } = mount();
    await ready();
    await user.click(button());
    expect(await screen.findByRole('alert')).toHaveTextContent('Update to the latest app version');
    expect(button()).toBeEnabled();
  });

  test('a second try after a failure works and clears the message', async () => {
    serve();
    vi.mocked(reportPdfBytes).mockRejectedValueOnce(new Error('x')).mockResolvedValue(BYTES);
    vi.mocked(saveBlobDownload).mockResolvedValue('');
    const { user } = mount();
    await ready();
    await user.click(button());
    await screen.findByRole('alert');
    await user.click(button());
    await waitFor(() => expect(saveBlobDownload).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  test('the message belongs to its period: moving to another one clears it', async () => {
    serve();
    vi.mocked(reportPdfBytes).mockRejectedValue(new Error('x'));
    const { user } = mount();
    await ready();
    await user.click(button());
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Month' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

describe('in the phone app', () => {
  test('★ a save that answers with a message (the shell has no download bar) shows it as a quiet status line; a browser\'s empty answer shows none', async () => {
    serve();
    vi.mocked(reportPdfBytes).mockResolvedValue(BYTES);
    vi.mocked(saveBlobDownload).mockResolvedValue('Saved. Look in your Downloads folder, or in the share sheet if one opened.');
    const { user } = mount();
    await ready();
    await user.click(button());
    expect(await screen.findByText(/Look in your Downloads folder/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test.each([
    ['a "Saved" line', (d) => d.resolve('Saved. Look in your Downloads folder, or in the share sheet if one opened.')],
    ['a save error', (d) => d.reject(new Error('Couldn’t save the file on this device.'))],
  ])('★ %s that arrives after the person moved to another period is dropped, not shown under that period', async (_what, settle) => {
    serve();
    const saving = deferred();
    vi.mocked(reportPdfBytes).mockResolvedValue(BYTES);
    vi.mocked(saveBlobDownload).mockReturnValue(saving.promise);
    const { user } = mount();
    await ready();
    await user.click(button());
    await waitFor(() => expect(saveBlobDownload).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('button', { name: 'Month' }));
    await screen.findByRole('heading', { name: 'October 2026' });
    await act(async () => { settle(saving); });
    // The button is free again, and nothing about the week's save is on the month.
    await waitFor(() => expect(button()).toHaveTextContent('Download PDF'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/Downloads folder|Couldn’t save/)).toBeNull();
  });

  test('the same result, with the person still on that period, IS shown (so the test above is not passing on a result that never shows)', async () => {
    serve();
    const saving = deferred();
    vi.mocked(reportPdfBytes).mockResolvedValue(BYTES);
    vi.mocked(saveBlobDownload).mockReturnValue(saving.promise);
    const { user } = mount();
    await ready();
    await user.click(button());
    await waitFor(() => expect(saveBlobDownload).toHaveBeenCalledTimes(1));
    await act(async () => { saving.reject(new Error('Couldn’t save the file on this device.')); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save the file on this device.');
  });
});

// pdf-lib is about 400 kB. It must not be in the page's own download: it is fetched by the first press of the button and by nothing
// else. A source scan, written on the import statements' tokens and not on one exact spelling, because the real proof (the build's chunk
// list) cannot run in a unit test; the build output was also checked by hand (see the PR).
describe('pdf-lib is loaded on first use only', () => {
  const srcDir = path.resolve(__dirname, '../src');
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const files = walk(srcDir).filter((f) => /\.(js|jsx)$/.test(f));
  // Static imports and re-exports only: `import x from '...'`, `import '...'`, `export ... from '...'`. A call import('...') is not one.
  const staticTargets = (text) => [...text.matchAll(/^\s*(?:import|export)\b[^'"();]*?['"]([^'"]+)['"]/gm)].map((m) => m[1]);

  test('★ only reportPdf.js imports pdf-lib', () => {
    const importers = files.filter((f) => staticTargets(fs.readFileSync(f, 'utf8')).some((t) => t === 'pdf-lib' || t.startsWith('pdf-lib/')));
    expect(importers.map((f) => path.basename(f))).toEqual(['reportPdf.js']);
  });

  test('★ nothing imports reportPdf.js statically, and the report page imports it with a call', () => {
    const importers = files.filter((f) => staticTargets(fs.readFileSync(f, 'utf8')).some((t) => /reportPdf(\.js)?$/.test(t)));
    expect(importers).toEqual([]);
    const pageSource = fs.readFileSync(path.join(srcDir, 'pages/SleepReport.jsx'), 'utf8');
    expect(pageSource).toMatch(/await\s+import\(\s*['"][^'"]*reportPdf(\.js)?['"]\s*\)/);
  });

  test('the layout the PDF is built on does not import pdf-lib either, so it stays testable without it', () => {
    const layout = fs.readFileSync(path.join(srcDir, 'lib/reportLayout.js'), 'utf8');
    expect(staticTargets(layout).some((t) => t.includes('pdf-lib'))).toBe(false);
  });
});
