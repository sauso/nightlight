import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useCameras } from '../lib/CamerasContext.jsx';
import { probeLowLatency } from '../lib/webrtcProbe.js';
import { buildChecklist, hostSentence } from '../lib/remoteChecklist.js';
import AppHeader from '../components/AppHeader.jsx';
import TailscaleCard from '../components/TailscaleCard.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';
import { bold, markedParts, messageText } from '../lib/i18nParts.jsx';

const DOCS = 'https://github.com/sauso/nightlight/blob/main/docs/remote-access.md';
const TRUST_PROXY_DOCS = `${DOCS}#trust_proxy--telling-nightlight-your-real-client-addresses`;
const STUN_DOCS = `${DOCS}#stun_servers--which-stun-servers-low-latency-webrtc-uses`;

// #962: network stays unknown for tunnel peers and untrusted proxies. The separate via field
// explains which guidance applies without guessing whether the viewer is at home.
const NETWORK = {
  home: tk('remoteAccess.network.home'),
  vpn: tk('remoteAccess.network.vpn'),
  remote: tk('remoteAccess.network.remote'),
  unknown: tk('remoteAccess.network.unknown'),
};
const CHECKLIST_LABELS = {
  https: tk('remoteAccess.label.https'), public_host: tk('remoteAccess.label.publicHost'),
  cloudflare: tk('remoteAccess.label.cloudflare'), udp: tk('remoteAccess.label.udp'), proxy: tk('remoteAccess.label.proxy'),
};
const CHECKLIST_BADGES = { ok: [tk('remoteAccess.badge.ok'), 'status-badge--ok'], check: [tk('remoteAccess.badge.check'), 'status-badge--bad'], unchecked: [tk('remoteAccess.badge.unchecked'), 'status-badge--off'] };

function DocsLink({ href = DOCS, children }) {
  return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
}

function testMessage(network, via, result, port) {
  if (!result) return null;
  if (result.outcome === 'unsupported') return { key: tk('remoteAccess.test.unsupported') };
  if (result.outcome === 'connected') {
    if (via === 'tailscale') return { key: tk('remoteAccess.test.tailscaleWorks') };
    if (network === 'remote') {
      return result.protocol?.toLowerCase() === 'udp'
        ? { key: tk('remoteAccess.test.remoteWorks') }
        : { key: tk('remoteAccess.test.notUdp') };
    }
    return { key: tk('remoteAccess.test.notRemote') };
  }
  if (via === 'tailscale') return { key: tk('remoteAccess.test.failed') };
  return network === 'remote'
    ? { key: tk('remoteAccess.test.failedRemote'), params: { port: port ?? '' } }
    : { key: tk('remoteAccess.test.failed') };
}

export default function SettingsRemoteAccess() {
  const t = useT();
  const { cameras } = useCameras();
  const camera = cameras.find((item) => !item.disabled && item.status?.ready && item.mediamtx_path);
  const [setup, setSetup] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const active = useRef(null);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try { setSetup(await api.get('/remote-access')); }
    catch { setError(tk('remoteAccess.loadFailed')); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; active.current?.abort(); };
  }, [load]);

  async function runTest() {
    if (active.current || !camera || !setup) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setResult(null);
    // No automatic or external reachability check: this is the viewer's normal WHEP connection (#558).
    const next = await probeLowLatency({ mediamtxPath: camera.mediamtx_path, signal: controller.signal });
    if (mounted.current) { setResult(next); setBusy(false); }
    if (active.current === controller) active.current = null;
  }

  const network = setup?.client?.network || 'unknown';
  const via = setup?.client?.via ?? null;
  const message = testMessage(network, via, result, setup?.webrtc_udp_port);
  const checklist = buildChecklist({ setup, network, via, result, protocol: window.location.protocol, canTest: Boolean(camera) }, t);

  return <>
    <AppHeader title={t('remoteAccess.title')} back={{ to: '/settings', label: t('settings.title') }} />
    <main className="app-main">
      <TailscaleCard publicHostSet={Boolean(setup?.public_host_set)} />
      {loading && !setup && <p>{t('remoteAccess.loading')}</p>}
      {error && <div className="error-banner" role="alert">{t(error)} <button type="button" className="btn btn-secondary" onClick={load}>{t('remoteAccess.retry')}</button></div>}
      {setup && <>
        <details className="remote-advanced"><summary className="disclosure-row">{t('remoteAccess.advanced')}</summary>
        <section className="card about-card" aria-labelledby="remote-network-title">
          <div className="about-card__heading">
            <h2 id="remote-network-title" className="card-heading">{t('remoteAccess.where')}</h2>
            <span className={`status-badge ${via === 'tailscale' ? 'status-badge--ok' : 'status-badge--off'}`}>{via === 'tailscale' ? 'Tailscale' : network === 'vpn' ? 'VPN' : network === 'home' ? t('remoteAccess.home') : network === 'remote' ? t('remoteAccess.outsideHome') : t('remoteAccess.unknown')}</span>
          </div>
          <p className="about-card__text">{via === 'tailscale' ? t('remoteAccess.viaTailscale')
            : via === 'proxy' ? markedParts(t('remoteAccess.viaProxy', { docs: bold(t('remoteAccess.docs')) }), (value, key) => <DocsLink key={key} href={TRUST_PROXY_DOCS}>{value}</DocsLink>)
              : t(Object.hasOwn(NETWORK, network) ? NETWORK[network] : NETWORK.unknown)}</p>
          <p className="about-card__text">{t('remoteAccess.openedAt')}<br /><span className="tailscale-address">{window.location.origin}</span></p>
        </section>
        <section className="card about-card" aria-labelledby="remote-setup-title">
          <div className="about-card__heading"><h2 id="remote-setup-title" className="card-heading">{t('remoteAccess.yourSetup')}</h2></div>
          <p className="about-card__text">{markedParts(t('remoteAccess.appPort', { label: bold(t('remoteAccess.appPortLabel')), port: setup.app_port ?? '' }), (value, key) => <strong key={key}>{value}</strong>)}</p>
          <p className="about-card__text">{markedParts(t('remoteAccess.udpPort', { label: bold(t('remoteAccess.udpPortLabel')), port: setup.webrtc_udp_port ?? '' }), (value, key) => <strong key={key}>{value}</strong>)}</p>
          <div><strong>{t('remoteAccess.publicHosts')}</strong>
            {!setup.public_host_set ? <p className="about-card__text">{t('remoteAccess.notSet')}</p> :
              <ul>{setup.public_hosts.map((entry) => <li key={entry.host}>{hostSentence(entry, t)}</li>)}</ul>}
          </div>
          <p className="about-card__text"><strong>{t('remoteAccess.advertisedAddresses')}</strong> {setup.advertised_hosts.join(', ') || t('remoteAccess.none')}</p>
          {/* The bold label sits outside the sentence, like "Advertised addresses:" above, so the one marked part inside is the docs
              link whatever order a translation puts the words in (it used to be told apart from the label by its position). The
              space before the loopback note is drawn here so a translation cannot lose it. */}
          <p className="about-card__text"><strong>{t('remoteAccess.trustedProxies')}</strong> {markedParts(t('remoteAccess.trustedProxyLine', { proxy: setup.trust_proxy ?? '', loopback: setup.trust_proxy === 'loopback' ? ` ${t('remoteAccess.loopback')}` : '', docs: bold(t('remoteAccess.docs')) }), (value, key) => <DocsLink key={key} href={TRUST_PROXY_DOCS}>{value}</DocsLink>)}</p>
          <p className="about-card__text"><strong>{t('remoteAccess.stunLabel')}</strong> {setup.stun.enabled ? t('remoteAccess.on') : t('remoteAccess.off')}</p>
          {setup.stun.enabled && <p className="about-card__text">{markedParts(t('remoteAccess.stunNotice', { docs: bold(t('remoteAccess.docs')) }), (value, key) => <DocsLink key={key} href={STUN_DOCS}>{value}</DocsLink>)}</p>}
        </section>
        <section className="card about-card" aria-labelledby="remote-checklist-title">
          <div className="about-card__heading"><h2 id="remote-checklist-title" className="card-heading">{t('remoteAccess.checklist')}</h2></div>
          <ul>
            {checklist.map((row) => <li key={row.id}>
              <span className={`status-badge status-badge--sm ${CHECKLIST_BADGES[row.status][1]}`}>{t(CHECKLIST_BADGES[row.status][0])}</span>{' '}
              <strong>{t(CHECKLIST_LABELS[row.id])}:</strong> {row.text}
            </li>)}
          </ul>
          <p className="about-card__text">{t('remoteAccess.compatibility')}</p>
          <p className="about-card__text">{markedParts(t('remoteAccess.keepPortPrivate', { guide: bold(t('remoteAccess.setupGuide')) }), (value, key) => <DocsLink key={key}>{value}</DocsLink>)}</p>
        </section>
        <section className="card about-card" aria-labelledby="remote-test-title">
          <div className="about-card__heading"><h2 id="remote-test-title" className="card-heading">{t('remoteAccess.testTitle')}</h2></div>
          {!camera && <p className="about-card__text">{t('remoteAccess.noCamera')}</p>}
          <button type="button" className="btn btn-primary" disabled={!camera || busy} onClick={runTest}>{busy ? t('remoteAccess.testing') : t('remoteAccess.testButton')}</button>
          <p className="about-card__text">{t('remoteAccess.testNotice')}</p>
          {message && <p className="about-card__text" role="status">{messageText(t, message)} {network === 'remote' && (result.outcome === 'failed' || result.outcome === 'timeout') && <DocsLink>{t('remoteAccess.setupGuide')}</DocsLink>}</p>}
        </section>
        </details>
      </>}
    </main>
  </>;
}
