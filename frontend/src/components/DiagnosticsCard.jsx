import { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink } from 'lucide-react';
import { api, SLOW_REQUEST_TIMEOUT_MS } from '../lib/api.js';
import { isNativeApp, hasFileExport, saveToDownloads, saveTextFile } from '../lib/nativeBridge.js';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';
import { bold, boldParts, markedParts } from '../lib/i18nParts.jsx';

// Where self-hosters file bugs. Prefilled with the bundle reminder so the attachment isn't forgotten.
const ISSUE_URL =
  'https://github.com/sauso/nightlight/issues/new?body=' +
  encodeURIComponent(
    '**What happened?**\n\n\n**What did you expect?**\n\n\n**Steps to reproduce**\n\n\n' +
    '---\n_Please attach the diagnostics bundle downloaded from Settings → Logs (drag the .json onto this box)._\n'
  );

// One-click "support bundle" for logging a defect. Pulls the redacted diagnostics JSON from the
// server and saves it as a file the user can attach to a GitHub issue. Nothing is uploaded from
// here — the download stays on their device so they can review it before sharing.
export default function DiagnosticsCard({ title }) {
  const t = useT();
  // idle → building the bundle → 'done' (held briefly so it can't be re-tapped while the phone is
  // still saving/opening the file — the flash-and-retry that produced several downloads before).
  const [state, setState] = useState('idle'); // 'idle' | 'busy' | 'done'
  const [error, setError] = useState('');
  const [savedMsg, setSavedMsg] = useState('');
  const busyRef = useRef(false); // hard guard against double-submits regardless of render timing
  const doneTimer = useRef(null);

  useEffect(() => () => clearTimeout(doneTimer.current), []);

  async function download() {
    if (busyRef.current) return; // already preparing — ignore extra taps
    busyRef.current = true;
    setState('busy');
    setError('');
    try {
      // Slow-allowed (#556): the route queries MediaMTX once per camera and bundles recent logs.
      const bundle = await api.get('/diagnostics', { timeoutMs: SLOW_REQUEST_TIMEOUT_MS });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const filename = `nightlight-diagnostics-${stamp}.json`;
      const text = JSON.stringify(bundle, null, 2);
      let msg = '';
      if (isNativeApp()) {
        // Keep our own outcomes as keys until render: a language file can arrive while the result is shown.
        // An old installed app (running this newer web UI) may predate the file-export plugins — say
        // so plainly instead of a mystery "couldn't save".
        if (!hasFileExport()) {
          throw { key: tk('diagnostics.error.exportUnavailable') };
        }
        // Native app: save straight into the phone's Downloads folder so it's easy to attach to a
        // GitHub issue. If that fails (e.g. older Android), fall back to the OS share sheet.
        if (await saveToDownloads(filename, text, 'application/json')) {
          msg = { key: tk('diagnostics.savedDownloads') };
        } else if (await saveTextFile(filename, text, t('nativeApp.shareTitle.diagnostics'))) {
          msg = { key: tk('diagnostics.shared') };
        } else {
          throw { key: tk('diagnostics.error.saveDevice') };
        }
      } else {
        // Browser: a normal blob download.
        const blob = new Blob([text], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      // Stay disabled and show a confirmation for a few seconds, so a slow save on mobile doesn't
      // look like nothing happened and invite repeat taps.
      setSavedMsg(msg);
      setState('done');
      doneTimer.current = setTimeout(() => { setState('idle'); setSavedMsg(''); busyRef.current = false; }, 4000);
    } catch (err) {
      setError(err?.key ? err : err?.message ? { text: err.message } : { key: tk('diagnostics.error.build') });
      setState('idle');
      busyRef.current = false;
    }
  }

  const label = state === 'busy' ? t('diagnostics.preparing') : state === 'done' ? t('diagnostics.downloaded') : t('diagnostics.download');

  return (
    <div className="card">
      {title && <h2 className="card-heading">{title}</h2>}
      <div className="camera-tile__sub" style={{ marginBottom: 12 }}>
        {t('diagnostics.bugQuestion')}{' '}
        {t('diagnostics.bundleHelp')}{' '}
        {boldParts(t('diagnostics.redaction', { noSecrets: bold(t('diagnostics.noSecrets')) }))}{' '}
        {boldParts(t('diagnostics.sensitiveContents', { does: bold(t('diagnostics.does')) }))}{' '}
        {t('diagnostics.securityQuestion')}{' '}
        {markedParts(t('diagnostics.privateReport', { link: bold(t('diagnostics.privateLink')) }), (value, key) => (
          <a key={key} href="https://github.com/sauso/nightlight/blob/main/SECURITY.md" target="_blank" rel="noreferrer">{value}</a>
        ))}
      </div>
      {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error.key ? t(error.key) : error.text}</div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <button className="btn btn-primary" onClick={download} disabled={state !== 'idle'}>
          <Download size={16} aria-hidden="true" />
          {label}
        </button>
        <a className="btn btn-secondary" href={ISSUE_URL} target="_blank" rel="noreferrer">
          <ExternalLink size={16} aria-hidden="true" />
          {t('diagnostics.reportIssue')}
        </a>
      </div>
      {savedMsg && (
        <div className="camera-tile__sub" style={{ marginTop: 10, color: 'var(--live)' }}>{t(savedMsg.key)}</div>
      )}
    </div>
  );
}
