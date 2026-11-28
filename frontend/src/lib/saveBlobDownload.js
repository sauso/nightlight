import { isNativeApp, hasFileExport, saveBlobToDownloads } from './nativeBridge.js';

// Save a BINARY file (a PDF) the person can keep: a normal download in a browser, the phone's Downloads folder (or the share sheet)
// in the Android / iOS app. The binary sibling of saveTextDownload.js, which shares its two pieces with this file (the browser
// download and the "update the app" sentence) so neither is written twice.
//
// Returns a short message to show ('' for a browser download, which has its own download bar) and throws an Error whose message is
// fit to show when it cannot save.

// An old installed app (running this newer web UI, which loads live from the server) may predate the file-export plugins: say so
// plainly instead of a mystery "couldn't save". Shared with saveTextDownload.
export const UPDATE_APP_MESSAGE = 'This version of the app can’t export files. Update to the latest app version and try again.';

// A normal browser download: a Blob behind an object URL and a hidden anchor. The URL is revoked a second after the click (revoking
// at once can cancel the download in some browsers; never revoking would hold the whole file in memory until the tab closes).
export function browserDownload(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  try {
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
  } finally {
    // A click that throws (a locked-down browser) must not leave a hidden link in the page or the whole file held in memory.
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

// `data` is a Blob or the bytes of one (a Uint8Array, which is what the PDF writer returns).
export async function saveBlobDownload(filename, data, mimeType) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType });
  if (isNativeApp()) {
    if (!hasFileExport()) throw new Error(UPDATE_APP_MESSAGE);
    // saveBlobToDownloads tries the Downloads folder first and the share sheet second, and answers only "handled" or not, so the
    // message cannot say which one happened; it names both.
    // The share-sheet fallback is titled for the file, not for a clip (the bridge's default is the clip player's own wording).
    if (await saveBlobToDownloads(filename, blob, mimeType, 'Save or share report')) return 'Saved. Look in your Downloads folder, or in the share sheet if one opened.';
    throw new Error("Couldn't save the file on this device.");
  }
  browserDownload(filename, blob);
  return '';
}

// A name part that is safe in a file name on every system: lower-case ASCII letters and digits joined by single hyphens. Accents are
// dropped to their base letter ("Zoë" becomes "zoe"); a name with no Latin letter at all ("李") has nothing left and becomes 'child',
// so a file is never called "nightlight---week.pdf". Capped so a very long name does not make a path an app cannot save.
// ⚠️ It is built from the NAME only, never from the child's id: a file name travels (a download list, an email, a shared folder) and
// an id is an internal handle.
export function fileNameSlug(name) {
  const slug = String(name ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/g, '');
  return slug || 'child';
}

// nightlight-<name>-<week|month>-<first day of the period>.pdf, e.g. nightlight-sam-week-2026-11-02.pdf. The date is the period's
// first day, so two weeks of one child never share a name (a second download would otherwise become "(1)" and the two get mixed up).
export function reportPdfFileName({ childName, kind, from }) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(from)) ? String(from) : 'report';
  return `nightlight-${fileNameSlug(childName)}-${kind === 'month' ? 'month' : 'week'}-${date}.pdf`;
}
