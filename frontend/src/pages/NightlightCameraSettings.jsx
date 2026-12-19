import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useCameras } from '../lib/CamerasContext.jsx';
import { useSettings } from '../lib/SettingsContext.jsx';
import AppHeader from '../components/AppHeader.jsx';
import SwitchRow from '../components/SwitchRow.jsx';
import SimulatedBadge from '../components/SimulatedBadge.jsx';
import NotFound from './NotFound.jsx';
import LoadFailed from '../components/LoadFailed.jsx';
import { loadState } from '../lib/loadState.js';
import { STATUS_KEYS } from '../lib/nightlightSensors.js';
import { useT } from '../lib/I18nContext.jsx';
import { useDisplay } from '../lib/useHomeTime.js';
import { formatDecimal } from '../lib/numberWords.js';
import { tk } from '../lib/i18n.js';

// Words (#1282, phase 2b-2): `nightlightCamera.*`. What stays English on purpose: the numbers and their units in "Right now"
// ("bpm", "per minute", "cm", "lux", the degree sign and unit letter; the temperature's decimal separator follows the language), the device id after the
// firmware, the "couldn't load" notice (LoadFailed, phase 2g) and the server's own message after "Not saved.".
//
// A Nightlight Camera's own sensors: whether Nightlight reads them, per group, and what they say right now. The switches
// decide only what NIGHTLIGHT polls, stores and shows: nothing is sent to the camera. Instant-save like the detection
// screens (no Save button): each switch is one request, sent in order, with the same "Saving… / Saved ✓" flag.
//
// The page asks the server every 5 s; the server asks the camera (its /health and, at most once a minute, its
// /capabilities) and joins what its poller already holds, so this does not multiply requests to the camera.
const POLL_MS = 5000;

// Data: each row names its phrases by KEY (tk), looked up with t() where the row is drawn.
const GROUP_ROWS = [
  { key: 'climate', fitted: 'environment', labelKey: tk('nightlightCamera.group.climate.label'), subKey: tk('nightlightCamera.group.climate.sub') },
  { key: 'radar', fitted: 'radar', labelKey: tk('nightlightCamera.group.radar.label'), subKey: tk('nightlightCamera.group.radar.sub') },
  { key: 'light', fitted: null, labelKey: tk('nightlightCamera.group.light.label'), subKey: tk('nightlightCamera.group.light.sub') },
  { key: 'pad', fitted: 'pressure', labelKey: tk('nightlightCamera.group.pad.label'), subKey: tk('nightlightCamera.group.pad.sub') },
];

// [id, name, value] per reading. The id is the React key (it was the English name; a translated name must never be a key). The NAME
// and the two-way words ("Someone is there") are translated; the value's number and unit are left exactly as they were (phase 3).
function readingLines(readings, tempUnit, t, display) {
  const r = readings || {};
  const num = (v) => Number.isFinite(v);
  const lines = [];
  if (num(r.temperature)) lines.push(['temperature', t('nightlightCamera.reading.temperature'), `${formatDecimal(tempUnit === 'F' ? (r.temperature * 9) / 5 + 32 : r.temperature, 1, display)}°${tempUnit}`]);
  if (num(r.humidity)) lines.push(['humidity', t('nightlightCamera.reading.humidity'), `${Math.round(r.humidity)}%`]);
  if (num(r.presence)) lines.push(['presence', t('nightlightCamera.reading.presence'), r.presence === 1 ? t('nightlightCamera.reading.someone') : t('nightlightCamera.reading.nobody')]);
  if (num(r.heart_rate)) lines.push(['heart_rate', t('nightlightCamera.reading.heartRate'), `${Math.round(r.heart_rate)} bpm`]);
  if (num(r.breathing_rate)) lines.push(['breathing_rate', t('nightlightCamera.reading.breathingRate'), `${Math.round(r.breathing_rate)} per minute`]);
  if (num(r.distance_cm)) lines.push(['distance', t('nightlightCamera.reading.distance'), `${Math.round(r.distance_cm)} cm`]);
  if (num(r.light_lux)) lines.push(['light', t('nightlightCamera.reading.light'), `${Math.round(r.light_lux)} lux`]);
  if (num(r.pad_occupied)) lines.push(['pad', t('nightlightCamera.reading.bedPad'), r.pad_occupied === 1 ? t('nightlightCamera.reading.occupied') : t('nightlightCamera.reading.empty')]);
  return lines;
}

export default function NightlightCameraSettings() {
  const t = useT(); // first hook, before every early return below
  const display = useDisplay();
  const { id } = useParams();
  const { cameras, loaded: camerasLoaded, error: camerasError, refresh } = useCameras();
  const { settings } = useSettings();
  const cam = cameras.find((c) => c.id === id);
  const [info, setInfo] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [save, setSave] = useState({ state: 'idle' });
  const chain = useRef(Promise.resolve());
  const alive = useRef(true);
  const pending = useRef(0);
  // Every load takes a number; a save takes one too. Only the NEWEST answer is applied, so a poll that was already out when a
  // switch was pressed (or an older poll that finishes after a newer one) can never put an old value back (code review).
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const next = await api.get(`/cameras/${id}/nightlight`);
      if (alive.current && mine === seq.current && pending.current === 0) { setInfo(next); setLoadError(null); }
    } catch (err) {
      if (alive.current && mine === seq.current) setLoadError(err);
    }
  }, [id]);

  useEffect(() => {
    alive.current = true;
    load();
    const timer = setInterval(load, POLL_MS);
    return () => { alive.current = false; clearInterval(timer); };
  }, [load]);

  // One request per change, in the order they were made (a later change must never be overtaken by an earlier one).
  function send(body, optimistic) {
    if (optimistic) setInfo((prev) => (prev ? optimistic(prev) : prev));
    seq.current++; // any poll already out is now older than this change
    pending.current++;
    setSave({ state: 'saving' });
    chain.current = chain.current.then(async () => {
      try {
        const r = await api.put(`/cameras/${id}/nightlight`, body);
        if (alive.current) setInfo((prev) => (prev ? { ...prev, enabled: r.enabled, groups: r.groups, status: r.status } : prev));
        if (alive.current) setSave({ state: 'saved' });
        refresh();
      } catch (err) {
        // The server's own text (English until phase 4), shown as it came after our "Not saved.". The state holds no sentence of ours.
        if (alive.current) setSave({ state: 'failed', message: err.message });
      } finally {
        pending.current--;
        if (pending.current === 0) load();
      }
    });
  }

  const back = { to: `/cameras/${id}`, label: t('cameraForm.title') }; // the camera screen's own name (the same word as its header)
  const missing = !cam ? loadState({ loaded: camerasLoaded, error: camerasError, count: 0 }) : null;
  if (missing === 'empty') return <NotFound />;
  if (missing === 'error') {
    return (<><AppHeader title={t('nightlightCamera.title')} back={back} /><main className="app-main"><LoadFailed what="this camera" error={camerasError} onRetry={refresh} /></main></>);
  }
  if (!cam || (!info && !loadError)) {
    return (<><AppHeader title={t('nightlightCamera.title')} back={back} /><main className="app-main"><div className="empty-state">{t('nightlightCamera.loading')}</div></main></>);
  }
  if (!info) {
    return (<><AppHeader title={t('nightlightCamera.title')} back={back} /><main className="app-main"><LoadFailed what="this camera's sensors" error={loadError} onRetry={load} /></main></>);
  }

  const caps = info.capabilities || null;
  const tempUnit = settings?.temp_unit || 'C';
  const lines = readingLines(info.readings, tempUnit, t, display);
  const status = info.status || (info.enabled ? 'connecting' : 'off');

  return (
    <>
      <AppHeader title={t('nightlightCamera.title')} back={back} />
      <main className="app-main">
        {save.state === 'failed' ? (
          // `?? ''`: err.message can be missing, and t() leaves a literal {message} for a missing value where the old JSX printed nothing.
          <div className="error-banner" role="alert">{t('nightlightCamera.notSaved', { message: save.message ?? '' })}</div>
        ) : (
          <div className="save-flag">{save.state === 'saving' ? t('nightlightCamera.saving') : save.state === 'saved' ? t('nightlightCamera.saved') : ''}</div>
        )}

        {loadError && (
          // A later refresh failed (the server, not the camera): the numbers below are the last good ones.
          <div className="error-banner" role="alert">{t('nightlightCamera.refreshFailed')}</div>
        )}

        {!info.detected && (
          <section className="card nlcam-card">
            <h2 className="card-heading">{t('nightlightCamera.notAnswering')}</h2>
            <p className="camera-tile__sub">
              {info.reason === 'address' ? t('nightlightCamera.reasonAddress') : t('nightlightCamera.reasonUnreachable')}
            </p>
            <button type="button" className="btn btn-sm" onClick={load}>{t('nightlightCamera.tryAgain')}</button>
          </section>
        )}

        {/* Stored sensors stay controllable while the camera does not answer: an owner must be able to switch polling OFF
            (or fix a group) even when the camera is unplugged. Only a camera that is neither on nor detected has nothing here. */}
        {(info.detected || info.enabled) && (
          <>
            <section className="card nlcam-card">
              <h2 className="card-heading">
                {t('nightlightCamera.sensors')} {info.simulated && <SimulatedBadge className="nlcam-card__badge" />}
              </h2>
              <p className="camera-tile__sub">
                {/* info.firmware is truthy in this branch, so the placeholder is never empty. */}
                {info.firmware ? t('nightlightCamera.firmware', { version: info.firmware }) : t('nightlightCamera.title')}
                {info.device_id ? ` · ${info.device_id}` : ''}
              </p>
              {info.enabled && (
                <p className={`nlcam-status nlcam-status--${status}`} role="status">
                  {/* A status this build does not know is shown as the server named it, as it always was. */}
                  {Object.hasOwn(STATUS_KEYS, status) ? t(STATUS_KEYS[status]) : status}
                  {status === 'login_failed' && <>
                    {' '}<button type="button" className="linkbtn" onClick={() => send({ retry: true })}>{t('nightlightCamera.retry')}</button>
                  </>}
                </p>
              )}
              {info.enabled && status === 'login_failed' && (
                <p className="camera-tile__sub">{t('nightlightCamera.loginFailedNote')}</p>
              )}
              <SwitchRow label={t('nightlightCamera.useSensors')} sub={t('nightlightCamera.useSensorsSub')}
                checked={!!info.enabled} onChange={(e) => send({ enabled: e.target.checked }, (p) => ({ ...p, enabled: e.target.checked }))} />
            </section>

            <section className="card nlcam-card" aria-label={t('nightlightCamera.whatToUse')}>
              <h2 className="card-heading">{t('nightlightCamera.whatToUse')}</h2>
              {GROUP_ROWS.filter((g) => !g.fitted || !caps || caps[g.fitted] !== false).map((g) => (
                <SwitchRow key={g.key} label={t(g.labelKey)} sub={t(g.subKey)} disabled={!info.enabled}
                  checked={!!info.groups?.[g.key]}
                  onChange={(e) => send({ groups: { [g.key]: e.target.checked } },
                    (p) => ({ ...p, groups: { ...p.groups, [g.key]: e.target.checked } }))} />
              ))}
              {info.groups?.climate && info.enabled && (
                <p className="camera-tile__sub">{t('nightlightCamera.climateNote')}</p>
              )}
            </section>

            {info.enabled && (
              <section className="card nlcam-card" aria-label={t('nightlightCamera.rightNow')}>
                <h2 className="card-heading">{t('nightlightCamera.rightNow')}</h2>
                {lines.length === 0 ? (
                  <p className="camera-tile__sub">{t('nightlightCamera.noReadings')}</p>
                ) : (
                  <dl className="nlcam-readings">
                    {lines.map(([lineId, name, value]) => (
                      <div key={lineId} className="nlcam-readings__row"><dt>{name}</dt><dd>{value}</dd></div>
                    ))}
                  </dl>
                )}
                <p className="camera-tile__sub">{t('nightlightCamera.estimates')}</p>
              </section>
            )}
          </>
        )}
      </main>
    </>
  );
}
