import { isNativeApp, hasFileExport, saveToDownloads, saveTextFile } from './nativeBridge.js';
import { UPDATE_APP_MESSAGE, browserDownload } from './saveBlobDownload.js';

// Save text as a file the person can keep: a normal download in a browser, the phone's Downloads folder (or the
// share sheet) in the native app. Returns a short message to show ('' for a browser download) and throws an Error
// whose message is fit to show when it cannot.
//
// The same behaviour as DiagnosticsCard.download, which has its own copy: kept separate so that card's tests and
// review stay out of this change. A follow-up can make that card call this.
//
// The browser download and the "update the app" sentence live in saveBlobDownload.js (the binary sibling, used for the sleep
// report's PDF), so the two helpers cannot drift apart.
export async function saveTextDownload(filename, text, mimeType) {
  if (isNativeApp()) {
    // An old installed app (running this newer web UI) may predate the file-export plugins: say so plainly instead
    // of a mystery "couldn't save".
    if (!hasFileExport()) throw new Error(UPDATE_APP_MESSAGE);
    if (await saveToDownloads(filename, text, mimeType)) return 'Saved to your Downloads folder.';
    if (await saveTextFile(filename, text)) return 'Shared — pick "Save to Files" to keep a copy.';
    throw new Error("Couldn't save the file on this device.");
  }
  browserDownload(filename, new Blob([text], { type: mimeType }));
  return '';
}
