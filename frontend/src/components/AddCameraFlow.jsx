import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronRight } from 'lucide-react';
import { api, SLOW_REQUEST_TIMEOUT_MS } from '../lib/api.js';
import { useCameras } from '../lib/CamerasContext.jsx';
import { probeCamera, buildCameraPayload } from '../lib/cameraConnect.js';
import CameraDiscovery from './CameraDiscovery.jsx';
import CameraForm from './CameraForm.jsx';
import SwitchRow from './SwitchRow.jsx';
import SimulatedBadge from './SimulatedBadge.jsx';
import { useT } from '../lib/I18nContext.jsx';

// #1282 phase 2a: this file's own words go through t(). What stays English here, on purpose: everything the server or the probe says
// (err.message), shown as it arrived. (CameraDiscovery, CameraForm and SimulatedBadge were English here until phase 2b-2.)

// Adding a camera, as separate cards (#950): the search, one card per camera it found, then, for the one the
// person picks, a card that asks only for the camera's login, and last a card for adding by hand. Used by the
// setup wizard and by Settings > Cameras > Add camera, so both behave the same.
//
// Why only the login: a found camera's address is already known, and the ONVIF probe returns its port and stream
// paths, so asking for host, port and path (the full form) made people re-type what the app had just learned.
//
// NOTHING typed on the connect card is stored: no draft, no localStorage, no sessionStorage. The password lives
// in this component's state until the request is sent (the full form keeps the same rule, see DRAFT_FIELDS in
// CameraForm.jsx).
// Messages that mean the CAMERA REFUSED THE LOGIN (see friendlyAuthError and the stream-URI fault in
// backend/src/lib/onvif.js): typing the stream details by hand would not help, and retrying risks a lockout. The
// 'No ONVIF media profiles found ... Check the IP, port, and ONVIF username/password' message is deliberately NOT
// here: it also covers a camera without ONVIF, which the manual route does solve.
const LOGIN_PROBLEM = /incorrect|rejected|locked|lock the camera|wrong attempts|not ?authori[sz]ed|unauthori[sz]ed|requires authori[sz]ation|authentication|auth failed/i;

export default function AddCameraFlow({ initialChildId = '', onCreated, autoStart = false }) {
  const t = useT();
  const [selected, setSelected] = useState(null);
  const [manualOpen, setManualOpen] = useState(false);
  // What "Advanced settings" hands to the manual card's full form: the address, the name and the typed username.
  // One object per click, so the form (which applies a prefill once per object) takes it again if it is clicked twice.
  const [prefill, setPrefill] = useState(null);
  const [manualVersion, setManualVersion] = useState(0);
  const manualRef = useRef(null);

  function openAdvanced(values) {
    setPrefill(values);
    // Start the full form fresh: a previously opened manual form may hold a password that belongs to
    // a different camera. The selected card deliberately hands over only its username (#950).
    setManualVersion((version) => version + 1);
    setSelected(null);
    setManualOpen(true);
  }
  // The manual card sits below the list, so on a phone it can be off screen when Advanced opens it.
  useEffect(() => {
    if (prefill) manualRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [prefill]);

  return (
    <CameraDiscovery autoStart={autoStart} selectedId={selected?.id ?? null} onPick={setSelected}
      onAddManually={() => setManualOpen(true)}>
      {selected && <ConnectCard key={selected.id} candidate={selected} initialChildId={initialChildId}
        onCreated={onCreated} onAdvanced={openAdvanced} />}
      <section className="camera-manual" ref={manualRef}>
        <button type="button" className="camera-manual__trigger" aria-expanded={manualOpen} onClick={() => setManualOpen((open) => !open)}>
          <span className="camera-manual__text">
            <strong>{t('addCamera.manualTitle')}</strong>
            <span>{t('addCamera.manualSub')}</span>
          </span>
          <span className="camera-manual__side">
            <ChevronRight size={18} className={manualOpen ? 'is-open' : ''} aria-hidden="true" />
          </span>
        </button>
        {manualOpen && <div className="camera-manual__form">
          {/* requireChild follows initialChildId: the wizard hands one over and needs the camera assigned to it;
              on the Add camera screen a camera has always been allowed to start unassigned. */}
          <CameraForm key={manualVersion} embedded initialChildId={initialChildId} requireChild={!!initialChildId}
            onCreated={onCreated} prefill={prefill} />
        </div>}
      </section>
    </CameraDiscovery>
  );
}

function ConnectCard({ candidate, initialChildId, onCreated, onAdvanced }) {
  const t = useT();
  const { kids, refresh } = useCameras();
  const [name, setName] = useState(candidate.name);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [chosenChild, setChosenChild] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmMsg, setConfirmMsg] = useState('');
  const [canEnterDetails, setCanEnterDetails] = useState(false);
  // The probe's answer, kept so "Save anyway" does not log in to the camera a second time. Cleared when the
  // login changes, because the answer belongs to the login that produced it.
  const probed = useRef(null);
  // A Nightlight Camera is offered its sensors once, between the probe and the save: `offer` is what the card shows,
  // `offerSeen` makes the next press of Add camera save (using the cached probe) instead of asking again.
  const [offer, setOffer] = useState(null);
  const [useSensors, setUseSensors] = useState(true);
  const offerSeen = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // One child: assigned silently. Several: the person chooses, unless the wizard already named one.
  const askChild = !initialChildId && kids.length > 1;
  const childId = initialChildId || (kids.length === 1 ? kids[0].id : chosenChild);

  function loginChanged(setter) {
    return (event) => {
      setter(event.target.value); probed.current = null; setConfirmMsg(''); setError(''); setCanEnterDetails(false);
      offerSeen.current = false; setOffer(null); setUseSensors(true); // a new login is a new offer, on by default
    };
  }

  async function submit(force = false) {
    setBusy(true); setError(''); setConfirmMsg(''); setCanEnterDetails(false);
    try {
      if (!probed.current) {
        // The server's own message is shown as it is: it already tells a wrong login from a locked camera, and
        // it warns that repeated wrong logins can lock the camera. This is never retried automatically.
        probed.current = await probeCamera({ host: candidate.ip, username, password });
        // The person left while the camera was answering: do not go on to save something they walked away from.
        if (!mounted.current) return;
      }
      // A Nightlight Camera: stop once, show the offer, and let the next press of Add camera save. Any other camera never
      // reaches this branch (its probe answer carries no `nightlight`), so its flow is exactly what it was.
      if (probed.current.nightlight && !offerSeen.current) {
        offerSeen.current = true;
        setOffer(probed.current.nightlight);
        return;
      }
      const { fields, extra } = probed.current;
      const form = {
        name: name.trim(),
        rtsp_host: fields.rtsp_host,
        rtsp_port: String(fields.rtsp_port || candidate.rtspPort || 554),
        rtsp_path: fields.rtsp_path,
        sub_rtsp_path: fields.sub_rtsp_path,
        rtsp_username: username,
        rtsp_password: password,
        child_id: childId,
      };
      const saved = await api.post('/cameras', buildCameraPayload(form, extra, { force }), { timeoutMs: SLOW_REQUEST_TIMEOUT_MS });
      // The camera is added either way; switching its sensors on is a second request the server decides on (it asks the
      // camera itself). If it fails, the camera's own Sensors screen can switch them on, so the add is not undone.
      if (offer && useSensors && saved?.id) {
        try { await api.put(`/cameras/${saved.id}/nightlight`, { enabled: true }, { timeoutMs: SLOW_REQUEST_TIMEOUT_MS }); } catch { /* switch on later */ }
      }
      await refresh();
      if (mounted.current) onCreated?.(saved);
    } catch (err) {
      if (!mounted.current) return;
      // A refused stream test is a question, not a failure: the camera may just be switched off right now.
      if (err.data?.needsConfirm) setConfirmMsg(err.message);
      else {
        setError(err.message);
        // The probe route returns plain messages for both login rejection and unavailable ONVIF. Its
        // login messages explicitly warn about lockouts; only an unavailable probe offers manual details.
        setCanEnterDetails(!LOGIN_PROBLEM.test(err.message));
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  const advanced = () => onAdvanced({ host: candidate.ip, port: candidate.rtspPort, name: name.trim() || candidate.name, username });

  return (
    <form className="card camera-connect" aria-label={t('addCamera.connect', { name: candidate.name })}
      onSubmit={(event) => { event.preventDefault(); submit(false); }}>
      <h2 className="camera-connect__title">{t('addCamera.connect', { name: candidate.name })}</h2>
      <p className="camera-connect__address">{candidate.ip}</p>
      <div className="field">
        <label htmlFor="connect-name">{t('addCamera.name')}</label>
        <input id="connect-name" value={name} onChange={(event) => setName(event.target.value)} required disabled={busy} />
      </div>
      <div className="camera-connect__credentials">
        <div className="field">
          <label htmlFor="connect-user">{t('addCamera.username')}</label>
          <input id="connect-user" value={username} onChange={loginChanged(setUsername)} disabled={busy}
            autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        </div>
        <div className="field">
          <label htmlFor="connect-pass">{t('addCamera.password')}</label>
          <input id="connect-pass" type="password" value={password} onChange={loginChanged(setPassword)} disabled={busy}
            autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        </div>
      </div>
      {askChild && <div className="field">
        <label htmlFor="connect-child">{t('addCamera.child')}</label>
        <select id="connect-child" value={chosenChild} onChange={(event) => setChosenChild(event.target.value)} disabled={busy}>
          <option value="">{t('addCamera.unassigned')}</option>
          {kids.map((child) => <option key={child.id} value={child.id}>{child.name}</option>)}
        </select>
      </div>}
      {offer && (
        <div className="camera-connect__nightlight" role="group" aria-label={t('addCamera.nightlightDetected')}>
          <p className="camera-connect__nightlight-title">
            {t('addCamera.nightlightDetected')} {offer.simulated && <SimulatedBadge />}
          </p>
          <SwitchRow label={t('addCamera.useSensors')} checked={useSensors} disabled={busy}
            sub={t('addCamera.useSensorsSub')}
            onChange={(event) => setUseSensors(event.target.checked)} />
        </div>
      )}
      {error && <div className="camera-connect__error" role="alert">
        <AlertTriangle size={17} aria-hidden="true" />
        <div>{error}
          {canEnterDetails && <div><button type="button" className="linkbtn" onClick={advanced}>{t('addCamera.enterDetails')}</button></div>}
        </div>
      </div>}
      {confirmMsg && <div className="camera-connect__confirm" role="alert">
        <AlertTriangle size={17} aria-hidden="true" />
        <div><div>{confirmMsg}</div>
          <div className="camera-tile__sub">{t('addCamera.confirmHint')}</div>
        </div>
      </div>}
      <div className="camera-connect__actions">
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? t('addCamera.adding') : t('addCamera.add')}</button>
        {confirmMsg && <button className="btn" type="button" disabled={busy} onClick={() => submit(true)}>{t('addCamera.saveAnyway')}</button>}
        <button className="linkbtn camera-connect__advanced" type="button" onClick={advanced}>{t('addCamera.advanced')}</button>
      </div>
    </form>
  );
}
