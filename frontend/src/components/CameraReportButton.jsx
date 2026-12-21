import { useRef, useState } from 'react';
import { FileText, ExternalLink } from 'lucide-react';
import { api, SLOW_REQUEST_TIMEOUT_MS } from '../lib/api.js';
import { useLater } from '../lib/useLater.js';
import { isNativeApp, hasFileExport, saveToDownloads, saveTextFile } from '../lib/nativeBridge.js';
import { useT } from '../lib/I18nContext.jsx';
import { tk, splitAround } from '../lib/i18n.js';
import { bold, messageText, fromServer } from '../lib/i18nParts.jsx';

// Words (#1282, phase 2b-1): `cameraReport.*`. The two failures this component throws ITSELF and catches a few lines later are
// carried as a key on the Error (`keyed`), not as an English sentence, and what is KEPT in state (the error line, the "saved"
// line) is a { key } or { text } message resolved where it is drawn, so a language that arrives late still reaches it.
// What stays English on purpose: the prefilled GitHub issue below (the project's maintainers read it, whatever language the
// person using the app has), and a server or browser error message, shown as it came (phase 4).
// `noteKey`, not `key`: an Error from the request code could carry any property, and only ours may be taken for a phrase.
const keyed = (key) => Object.assign(new Error(key), { noteKey: key });

// Where to send an unsupported-camera report. Title/body prefilled so the attachment + the one thing
// we always need (make/model) aren't forgotten.
const ISSUE_URL =
  'https://github.com/sauso/nightlight/issues/new?title=' +
  encodeURIComponent('Add support for camera: <make / model>') +
  '&body=' +
  encodeURIComponent(
    '**Camera make / model:**\n\n\n**What happens when you try to add it?**\n\n\n' +
    '---\n_Please attach the camera report downloaded from the Add camera screen (drag the .json ' +
    'onto this box). It has the stream codecs + ONVIF details, with passwords redacted — please ' +
    'open it and check before posting._\n'
  );

// Shown on the add/edit-camera screen when a probe or stream check fails. Builds a redacted
// diagnostic report for the entered camera (POST /cameras/probe-report) and saves it as a file the
// user can attach to a GitHub issue so support can be added. Nothing is uploaded from here — the file
// stays on their device (same review-before-sharing model as the diagnostics bundle).
export default function CameraReportButton({ payload }) {
  const t = useT(); // first hook
  const [state, setState] = useState('idle'); // 'idle' | 'busy' | 'done'
  const [error, setError] = useState(''); // a message ({ key } or { text }), '' = none
  const [savedMsg, setSavedMsg] = useState(''); // a message ({ key }), '' = none
  const busyRef = useRef(false);
  const later = useLater(); // the idle reset after a report; cancelled if the button goes away first (#855)

  async function build() {
    if (busyRef.current) return;
    busyRef.current = true;
    setState('busy');
    setError('');
    try {
      const report = await api.post('/cameras/probe-report', payload, { timeoutMs: SLOW_REQUEST_TIMEOUT_MS });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const filename = `nightlight-camera-report-${stamp}.json`;
      const text = JSON.stringify(report, null, 2);
      let msg = '';
      if (isNativeApp()) {
        if (!hasFileExport()) {
          throw keyed(tk('cameraReport.cannotExport'));
        }
        if (await saveToDownloads(filename, text, 'application/json')) {
          msg = { key: tk('cameraReport.savedDownloads') };
        } else if (await saveTextFile(filename, text, t('nativeApp.shareTitle.diagnostics'))) {
          msg = { key: tk('cameraReport.shared') };
        } else {
          throw keyed(tk('cameraReport.saveFailed'));
        }
      } else {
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
      setSavedMsg(msg);
      setState('done');
      later(() => { setState('idle'); setSavedMsg(''); busyRef.current = false; }, 4000);
    } catch (err) {
      // Our own two thrown failures carry a key; anything else is the server's or the browser's message, shown as it came.
      setError(err.noteKey ? { key: err.noteKey } : fromServer(err.message) || { key: tk('cameraReport.failed') });
      setState('idle');
      busyRef.current = false;
    }
  }

  const label = state === 'busy' ? t('cameraReport.building') : state === 'done' ? t('cameraReport.downloaded') : t('cameraReport.generate');

  // The hint is ONE sentence with a bold phrase and a link inside it, so a language can word and order all of it. The two parts
  // that are marked are told apart by their own text (each is a phrase of its own), not by position: a language may put the link
  // before the bold words. A translation that dropped one of them still shows the sentence, without that part.
  const redacted = t('cameraReport.passwordsRedacted');
  const privately = t('cameraReport.reportPrivately');
  const hint = splitAround(t('cameraReport.hint', { redacted: bold(redacted), link: bold(privately) })).map((part, index) => {
    if (!part.marked) return part.text;
    if (part.text === privately) {
      return <a key={index} href="https://github.com/sauso/nightlight/blob/main/SECURITY.md" target="_blank" rel="noreferrer">{part.text}</a>;
    }
    return <strong key={index}>{part.text}</strong>;
  });

  return (
    <div className="onvif-box" style={{ marginTop: 12 }}>
      <div className="onvif-box__title">{t('cameraReport.title')}</div>
      <p className="onvif-box__hint">{hint}</p>
      {error && <div className="onvif-box__err">{messageText(t, error)}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
        <button type="button" className="btn btn-peri" onClick={build} disabled={state !== 'idle'}>
          <FileText size={16} aria-hidden="true" />
          {label}
        </button>
        <a className="btn btn-secondary" href={ISSUE_URL} target="_blank" rel="noreferrer">
          <ExternalLink size={16} aria-hidden="true" />
          {t('cameraReport.reportIssue')}
        </a>
      </div>
      {savedMsg && <div className="onvif-box__ok" style={{ marginTop: 8 }}>{messageText(t, savedMsg)}</div>}
    </div>
  );
}
