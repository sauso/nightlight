import { useEffect, useRef, useState } from 'react';
import { useCameras } from '../lib/CamerasContext.jsx';
import { useDemoStatus } from '../lib/demoStatus.js';
import { useTailscale } from '../lib/useTailscale.js';
import { blockerKey, videoTestMessage } from '../lib/tailscaleCopy.js';
import { probeLowLatency } from '../lib/webrtcProbe.js';
import { copyText } from '../lib/copyText.js';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';
import { bold, boldParts } from '../lib/i18nParts.jsx';
import LoadFailed from './LoadFailed.jsx';
import Modal from './Modal.jsx';
import ModalActions from './ModalActions.jsx';
import QrCode from './QrCode.jsx';

const NETWORK_DOCS = 'https://github.com/sauso/nightlight/blob/main/docs/networking.md';

// Owner 2026-11-10: a long address wrapped mid-word. A <wbr> after each dot gives the browser somewhere sensible to break
// when it must (see .tailscale-address in index.css, which also shrinks the font so most names stay on one line). It adds no
// characters: textContent, select-and-copy and the Copy button's value are the address exactly as it was.
function breakAtDots(text) {
  return text.split('.').flatMap((part, i, all) => (i < all.length - 1 ? [part, '.', <wbr key={i} />] : [part]));
}
const NAME = /^[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// #1282 phase 2a. The Advanced card's four confirmations as DATA: keys (tk), looked up with t() where the dialog is drawn,
// so the table never holds a finished English sentence. An unknown value falls back to 'disable', as the nested ternaries
// it replaces did (their last branch was "Turn off Tailscale?").
const CONFIRM_WORDS = {
  reset: { title: tk('tailscale.confirm.reset.title'), body: tk('tailscale.confirm.reset.body'), action: tk('tailscale.confirm.reset.action') },
  logout: { title: tk('tailscale.confirm.logout.title'), body: tk('tailscale.confirm.logout.body'), action: tk('tailscale.confirm.logout.action') },
  'serve-disable': { title: tk('tailscale.confirm.serveDisable.title'), body: tk('tailscale.confirm.serveDisable.body'), action: tk('tailscale.confirm.serveDisable.action') },
  disable: { title: tk('tailscale.confirm.disable.title'), body: tk('tailscale.confirm.disable.body'), action: tk('tailscale.confirm.disable.action') },
};

// These values are shown as clickable destinations and as QR data. Never let an API error
// supply a script URL or an unvetted host to either route.
function httpsLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function secureAddress(name) {
  return typeof name === 'string' && /^(?:[a-z0-9-]+\.)+ts\.net$/.test(name)
    ? `https://${name}/` : null;
}

export default function TailscaleCard({ compact = false, publicHostSet = false, onReady }) {
  const t = useT();
  const { view, loading, error, busy, consentUrl, load, act, setEnabled, lostConnection } = useTailscale();
  const demo = useDemoStatus();
  const readOnly = demo !== null;
  const { cameras } = useCameras();
  const camera = cameras.find((item) => !item.disabled && item.status?.ready && item.mediamtx_path);
  const [name, setName] = useState('nightlight');
  const [confirm, setConfirm] = useState(null);
  const [probe, setProbe] = useState(null);
  const [testing, setTesting] = useState(false);
  const [copied, setCopied] = useState(null); // null | 'copied' | 'manual' (see lib/copyText.js)
  const probeRef = useRef(null);
  const previousState = useRef(null);
  const region = useRef(null);

  // MEASURED 2026-11-04: after a reset Tailscale named the new device `nightlight-staging-1` because the old entry still
  // existed, while the saved setting stayed `nightlight-staging`. Show the name the device really has once it has one.
  const currentName = view?.dns_name ? view.dns_name.split('.')[0] : view?.hostname;
  useEffect(() => { if (currentName) setName(currentName); }, [currentName]);
  // Codex review of #978 (verified): the sign-in link replaces the Sign in button inside the same state, so watching the
  // state alone dropped focus to <body>. The key changes whenever the card's primary control does.
  const focusKey = view ? `${view.state}|${view.login_url ? 'link' : ''}|${consentUrl ? 'consent' : ''}|${view.serve?.enabled ? 'https' : ''}` : null;
  useEffect(() => {
    if (!focusKey) return;
    // Polls change the card in place. Put keyboard focus on its new next step only when it changes.
    if (previousState.current && previousState.current !== focusKey) {
      region.current?.querySelector('[data-tailscale-primary]')?.focus({ preventScroll: true });
    }
    previousState.current = focusKey;
  }, [focusKey]);
  useEffect(() => () => probeRef.current?.abort(), []);
  // Owner testing 2026-11-05: the setup wizard kept offering "Maybe later" on a card that already showed the secure address,
  // because only this card knows the connection state. "Ready" means the thing the card promises exists: connected AND the
  // secure address is being served. Connected without the address is still an unfinished step, so it reports false.
  const ready = view?.state === 'connected' && Boolean(view.serve?.enabled);
  useEffect(() => { onReady?.(ready); }, [ready, onReady]);

  async function signIn() {
    if (!NAME.test(name)) return;
    if (name !== view.hostname && !await act('hostname', { hostname: name })) return;
    await act('sign-in');
  }

  async function rename(event) {
    event.preventDefault();
    if (!NAME.test(name) || name === currentName) return;
    const hadHttps = view.serve?.enabled;
    if (!await act('hostname', { hostname: name })) return;
    // Measured: Tailscale leaves Serve under the old DNS name after a rename.
    if (hadHttps) await act('serve-enable');
  }

  async function testVideo() {
    if (!camera || probeRef.current) return;
    const controller = new AbortController();
    probeRef.current = controller;
    setTesting(true);
    setProbe(null);
    const result = await probeLowLatency({ mediamtxPath: camera.mediamtx_path, signal: controller.signal });
    if (probeRef.current === controller) { setProbe(result); setTesting(false); probeRef.current = null; }
  }

  async function copyAddress(address) {
    setCopied(await copyText(address));
  }

  const address = secureAddress(view?.dns_name);
  const login = httpsLink(view?.login_url);
  const consent = httpsLink(consentUrl || view?.serve?.consent_url);
  const originIsTailnet = view?.dns_name && window.location.hostname === view.dns_name;
  // Owner's staging node, 2026-11-05: after deleting the device from the tailnet the card kept saying "Connected" (it never looked
  // again, and the server did not pass on `Self.Online`, which is the only field that flipped). The wording names no cause:
  // a lost internet connection, a Tailscale outage and a removed device all look the same from here. The remedy was verified by
  // the owner: Advanced -> Reset puts the card back to "Sign in with Tailscale". The address, Copy and Open stay, since people
  // on the home network can still use it.
  const connectedLine = lostConnection
    // The bold lead is a value inside ONE translated sentence (bold/boldParts), so a language can word and order the whole thing.
    ? <div className="form-warning" role="status">{boldParts(t('tailscale.lostConnection', { lead: bold(t('tailscale.lostConnectionLead')) }))}</div>
    : <p role="status">{t('tailscale.connected')}</p>;
  const disabled = busy || readOnly;
  const button = (label, onClick, primary = true, extraDisabled = false) =>
    <button type="button" className={`btn ${primary ? 'btn-primary' : 'btn-secondary'}`} data-tailscale-primary={primary ? '' : undefined}
      disabled={disabled || extraDisabled} onClick={onClick}>{label}</button>;

  let content;
  if (!view) {
    // `what` is a noun phrase inside LoadFailed's own English sentence ("Couldn't load {what}. Check your connection..."), and
    // LoadFailed is shared by a dozen screens that move in other phases. Translating only the noun would put a translated word in
    // an English sentence, so both stay English until LoadFailed itself moves (listed in docs/translating.md).
    content = loading ? <p>{t('tailscale.loading')}</p> : <LoadFailed what="Tailscale details" onRetry={readOnly ? undefined : load} />;
  } else if (!view.enabled || view.state === 'off') {
    content = <>
      <p role="status">{t('tailscale.pitch')}</p>
      <ul><li>{t('tailscale.bullet.noPortForwarding')}</li><li>{t('tailscale.bullet.installApp')}</li><li>{t('tailscale.bullet.homeWorks')}</li></ul>
      {publicHostSet && <p>{t('tailscale.ownDomain')}</p>}
      {view.blocker ? <><p>{t(blockerKey(view.blocker))}</p>{view.blocker === 'host_network' && <a href={NETWORK_DOCS} target="_blank" rel="noreferrer">{t('tailscale.howTo')}</a>}</>
        : button(t('tailscale.turnOn'), () => setEnabled(true))}
    </>;
  } else if (view.state === 'error') {
    content = <><p role="status">{t('tailscale.stopped')}</p>{button(t('tailscale.retry'), () => setEnabled(true))}</>;
  } else if (view.state === 'starting') {
    content = <><p role="status">{t('tailscale.starting')}</p>{button(t('tailscale.retry'), load)}</>;
  } else if (view.state === 'needs-sign-in') {
    content = <>
      <h3>{t('tailscale.signIn.heading')}</h3>
      {view.last_error === 'timeout' && <p role="status">{t('tailscale.signIn.expired')}</p>}
      {!login ? <>
        <div className="field"><label htmlFor="tailscale-name">{t('tailscale.deviceName')}</label><input id="tailscale-name" value={name} maxLength={63}
          pattern="[a-z][a-z0-9-]*[a-z0-9]|[a-z]" onChange={(event) => setName(event.target.value)} disabled={disabled} />
          <p className="tailscale-hint">{t('tailscale.deviceNameHint')}</p></div>
        {button(t('tailscale.signIn.button'), signIn, true, !NAME.test(name))}
      </> : <>
        <p>{t('tailscale.signIn.openLink')}</p>
        {readOnly ? <span className="btn btn-primary" aria-disabled="true">{t('tailscale.signIn.openSignIn')}</span>
          : <a className="btn btn-primary" data-tailscale-primary href={login} target="_blank" rel="noreferrer">{t('tailscale.signIn.openSignIn')}</a>}
        <QrCode value={login} label={t('tailscale.signIn.scan')} />
        <p role="status">{t('tailscale.signIn.waiting')}</p>
        {button(t('tailscale.cancel'), () => setEnabled(false), false)}
      </>}
    </>;
  } else if (view.state === 'connected' && !view.serve?.enabled) {
    content = <>
      {connectedLine}
      {consentUrl ? <>
        <p>{t('tailscale.consent.needed')}</p>
        {consent && (readOnly ? <span className="btn btn-secondary" aria-disabled="true">{t('tailscale.consent.open')}</span>
          : <a className="btn btn-secondary" href={consent} target="_blank" rel="noreferrer">{t('tailscale.consent.open')}</a>)}
        {button(t('tailscale.tryAgain'), () => act('serve-enable'))}
      </> : <>
        <p>{t('tailscale.secure.next')}</p>
        {button(t('tailscale.secure.turnOn'), () => act('serve-enable'))}
      </>}
    </>;
  } else if (view.state === 'connected') {
    content = <>
      {connectedLine}
      {/* #962: the exact test, not the server's guess: this page was opened on the device's own .ts.net name. The server's
          `client.via` cannot tell a tunnel peer from a same-host caller, so it only drives the softer advanced-card wording. */}
      {originIsTailnet && !lostConnection && <p role="status">{t('tailscale.viewingNow')}</p>}
      <h3>{t('tailscale.address.heading')}</h3>
      {address ? <>
        <p className="tailscale-address">{breakAtDots(address)}</p>
        <div className="tailscale-actions"><button className="btn btn-secondary" type="button" disabled={disabled} onClick={() => copyAddress(address)}>{t('tailscale.address.copy')}</button>
          {readOnly ? <span className="btn btn-primary" aria-disabled="true">{t('tailscale.address.open')}</span>
            : <a className={`btn ${view.video_address_pending ? 'btn-secondary' : 'btn-primary'}`} data-tailscale-primary={view.video_address_pending ? undefined : ''} href={address} target="_blank" rel="noreferrer">{t('tailscale.address.open')}</a>}</div>
        {copied === 'copied' && <p role="status">{t('tailscale.address.copied')}</p>}
        {copied === 'manual' && <p role="status">{t('tailscale.address.copyFailed')}</p>}
        <QrCode value={address} label={t('tailscale.address.scan')} />
      </> : <><p>{t('tailscale.address.waiting')}</p>{button(t('tailscale.retry'), load)}</>}
      <h3>{t('tailscale.addSomeone.heading')}</h3>
      <ol><li>{t('tailscale.addSomeone.step1')}</li><li>{t('tailscale.addSomeone.step2')}</li><li>{t('tailscale.addSomeone.step3')}</li></ol>
      <p>{t('tailscale.addSomeone.note')}</p>
      {/* Codex review of #978 (verified): pending=false is also what the server says before it has found the address, so it is not proof of ready. Claim nothing until there is an update to report. */}
      {view.video_address_pending && <p role="status">{t('tailscale.videoUpdating')}</p>}
      {view.video_address_pending && button(t('tailscale.applyNow'), () => act('apply-video-address'))}
      <h3>{t('tailscale.check.heading')}</h3>
      {!camera && <p>{t('tailscale.check.noCamera')}</p>}
      <button className="btn btn-secondary" type="button" disabled={disabled || testing || !camera} onClick={testVideo}>{testing ? t('tailscale.check.testing') : t('tailscale.check.test')}</button>
      {probe && <p role="status">{videoTestMessage(probe, originIsTailnet, t)}</p>}
    </>;
  }

  // The dialog's words: one entry of CONFIRM_WORDS (keys), looked up here at render.
  const words = confirm ? CONFIRM_WORDS[confirm] ?? CONFIRM_WORDS.disable : null;
  // `error` is the sentence useTailscale.js kept in state (its own words, English; see lib/tailscaleCopy.js errorMessage).
  return <section ref={region} className={compact ? 'tailscale-card tailscale-card--compact' : 'card tailscale-card'} aria-label={t('tailscale.title')}>
    {!compact && <div className="tailscale-card__heading"><h2 className="card-title">{t('tailscale.title')}</h2><span className="status-badge status-badge--highlight">{t('tailscale.recommended')}</span></div>}
    {compact && <span className="status-badge status-badge--highlight">{t('tailscale.recommended')}</span>}
    {error && view && !confirm && <div className="error-banner" role="alert">{error} {button(t('tailscale.retry'), load, false)}</div>}
    {content}
    {view && <details className="tailscale-advanced"><summary className="disclosure-row">{t('tailscale.advanced')}</summary>
      <form onSubmit={rename}><div className="field"><label htmlFor="tailscale-rename">{t('tailscale.rename.label')}</label>
        <input id="tailscale-rename" value={name} maxLength={63} onChange={(event) => setName(event.target.value)} disabled={disabled || !view.enabled} /></div>
        <button type="submit" className="btn btn-secondary" disabled={disabled || !view.enabled || !NAME.test(name) || name === currentName}>{t('tailscale.rename.save')}</button></form>
      <button type="button" className="btn btn-secondary" disabled={disabled || !view.serve?.enabled} onClick={() => setConfirm('serve-disable')}>{t('tailscale.turnOffSecure')}</button>
      <button type="button" className="btn btn-secondary" disabled={disabled || !view.enabled} onClick={() => setConfirm('logout')}>{t('tailscale.logOut')}</button>
      <button type="button" className="btn btn-danger" disabled={disabled} onClick={() => setConfirm('reset')}>{t('tailscale.resetIdentity')}</button>
      <button type="button" className="btn btn-danger" disabled={disabled || !view.enabled} onClick={() => setConfirm('disable')}>{t('tailscale.turnOff')}</button>
    </details>}
    {readOnly && <p>{t('tailscale.demoReadOnly')}</p>}
    {confirm && <Modal title={t(words.title)} error={error} onClose={() => setConfirm(null)}>
      <p>{t(words.body)}</p>
      {originIsTailnet && <p>{t('tailscale.confirm.viewingNote')}</p>}
      <ModalActions>
        <button className="btn btn-secondary" type="button" onClick={() => setConfirm(null)}>{t('tailscale.cancel')}</button>
        <button className="btn btn-danger" type="button" disabled={disabled} onClick={async () => { const done = confirm === 'disable' ? await setEnabled(false) : await act(confirm); if (done) setConfirm(null); }}>
          {t(words.action)}
        </button>
      </ModalActions>
    </Modal>}
  </section>;
}
