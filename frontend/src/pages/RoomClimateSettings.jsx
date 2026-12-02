import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useCameras } from '../lib/CamerasContext.jsx';
import { useSettings } from '../lib/SettingsContext.jsx';
import AppHeader from '../components/AppHeader.jsx';
import NotFound from './NotFound.jsx';
import LoadFailed from '../components/LoadFailed.jsx';
import { loadState } from '../lib/loadState.js';

// Where one camera's room temperature and humidity come from: its MQTT topic (the default) or ESPHome sensors. One source
// per camera, no fallback: an ESPHome camera never also reads its MQTT topic, so a silent sensor leaves a gap in the chart
// and the night rather than quietly switching to the other sensor (server side: backend/src/lib/climateSource.js).
// Instant-save like the Nightlight Camera screen (no Save button): each change is one request, sent in order. Choosing
// "MQTT topic" clears both ESPHome sensors on the server; the topic itself was never removed.
const STATUS_WORDS = {
  waiting: 'Not reporting right now. Nothing is stored until it does; Nightlight does not switch to the MQTT topic.',
  missing: 'No ESPHome device reports this sensor any more. Pick another, or switch back to the MQTT topic.',
};

function reading(kind, value, tempUnit) {
  if (!Number.isFinite(value)) return null;
  if (kind === 'humidity') return `${Math.round(value)}%`;
  return `${(tempUnit === 'F' ? (value * 9) / 5 + 32 : value).toFixed(1)}°${tempUnit}`;
}

const optionText = (e) => `${e.name || 'Sensor'} · ${e.device}${Number.isFinite(e.value) ? ` (${e.value} ${e.unit})` : ''}`;

export default function RoomClimateSettings() {
  const { id } = useParams();
  const { cameras, loaded: camerasLoaded, error: camerasError, refresh } = useCameras();
  const { settings } = useSettings();
  const cam = cameras.find((c) => c.id === id);
  const [info, setInfo] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [save, setSave] = useState({ state: 'idle' });
  // 'mqtt' or 'esphome'. Starts from what is stored; choosing ESPHome shows the pickers and stores nothing until a sensor is chosen.
  const [mode, setMode] = useState(null);
  // What is typed in the MQTT topic box; null = untouched, so the box shows the stored topic. Cleared once a save is accepted.
  const [topic, setTopic] = useState(null);
  const chain = useRef(Promise.resolve());
  const alive = useRef(true);
  // The source as the person last chose it, readable at once (state is only readable after the next render, and a quick
  // second choice must see the first) and how many saves are queued or running.
  const modeRef = useRef(null);
  const pending = useRef(0);
  const applyMode = (value) => { modeRef.current = value; setMode(value); };

  const load = useCallback(async () => {
    try {
      const next = await api.get(`/cameras/${id}/climate`);
      if (!alive.current) return;
      setInfo(next);
      setLoadError(null);
      // The server is the truth: a sensor still chosen means ESPHome, whatever the select was last set to. Without this a
      // refused switch back to MQTT left the select on "MQTT topic" while the camera was still reading ESPHome (code
      // review of #1259). With nothing chosen the person's own pick stands (ESPHome shown with its pickers still empty),
      // except "Off": that is stored, so a refused switch to Off falls back to MQTT instead of showing Off while it is on.
      // Only when no LATER save is queued: an answer that predates the person's second choice must not undo it (review of #1260).
      if (pending.current <= 1) {
        const m = modeRef.current;
        applyMode(next.off ? 'off'
          : (next.temperature_entity != null || next.humidity_entity != null) ? 'esphome'
            : (m === 'off' ? 'mqtt' : (m ?? 'mqtt')));
      }
    } catch (err) {
      if (alive.current) setLoadError(err);
    }
  }, [id]);

  useEffect(() => {
    alive.current = true;
    load();
    return () => { alive.current = false; };
  }, [load]);

  // One request per change, in the order made. `onSaved` runs only when the server accepted it, AFTER the screen has
  // reloaded, so a typed value is not swapped for the old stored one for a moment in between.
  function send(body, onSaved) {
    setSave({ state: 'saving' });
    pending.current++;
    chain.current = chain.current.then(async () => {
      let accepted = false;
      try {
        await api.put(`/cameras/${id}/climate`, body);
        accepted = true;
        if (alive.current) setSave({ state: 'saved' });
        refresh();
      } catch (err) {
        if (alive.current) setSave({ state: 'failed', message: err.message });
      } finally {
        if (alive.current) await load();
        pending.current--;
        if (accepted && alive.current) onSaved?.();
      }
    });
  }

  const back = { to: `/cameras/${id}`, label: 'Camera' };
  const missing = !cam ? loadState({ loaded: camerasLoaded, error: camerasError, count: 0 }) : null;
  if (missing === 'empty') return <NotFound />;
  if (missing === 'error') {
    return (<><AppHeader title="Room climate" back={back} /><main className="app-main"><LoadFailed what="this camera" error={camerasError} onRetry={refresh} /></main></>);
  }
  if (!cam || (!info && !loadError)) {
    return (<><AppHeader title="Room climate" back={back} /><main className="app-main"><div className="empty-state">Loading…</div></main></>);
  }
  if (!info) {
    return (<><AppHeader title="Room climate" back={back} /><main className="app-main"><LoadFailed what="this camera's room climate" error={loadError} onRetry={load} /></main></>);
  }

  const tempUnit = settings?.temp_unit || 'C';
  const shownTopic = topic ?? info.mqtt_topic ?? '';
  const topicDirty = topic !== null && topic.trim() !== (info.mqtt_topic ?? '');
  const picker = (kind, label, chosen, optional) => {
    const list = info.candidates[kind] || [];
    const gone = chosen != null && !list.some((e) => e.id === chosen);
    const status = info.status?.[kind];
    return (
      <div className="field">
        <label htmlFor={`rc-${kind}`}>{label}</label>
        <select id={`rc-${kind}`} value={chosen == null ? '' : String(chosen)}
          onChange={(e) => send({ [`${kind}_entity`]: e.target.value === '' ? null : Number(e.target.value) })}>
          <option value="">{optional ? 'None' : 'Choose a sensor'}</option>
          {gone && <option value={String(chosen)}>Sensor no longer reported</option>}
          {list.map((e) => <option key={e.id} value={String(e.id)}>{optionText(e)}</option>)}
        </select>
        {status === 'ok' && <p className="camera-tile__sub room-climate__note" role="status">Reporting now: {reading(kind, info.now?.[kind], tempUnit)}</p>}
        {(status === 'waiting' || status === 'missing') && <p className="camera-tile__sub room-climate__note" role="status">{STATUS_WORDS[status]}</p>}
        {list.length === 0 && !gone && (
          <p className="camera-tile__sub room-climate__note">
            No ESPHome {kind} sensors found. Add the device in Settings, Integrations, ESPHome. The sensor needs its
            device class set to {kind} in the device&rsquo;s own configuration, and a unit of {kind === 'temperature' ? '°C or °F' : '%'}.
          </p>
        )}
      </div>
    );
  };

  return (
    <>
      <AppHeader title="Room climate" back={back} />
      <main className="app-main">
        {save.state === 'failed' ? (
          <div className="error-banner" role="alert">Not saved. {save.message}</div>
        ) : (
          <div className="save-flag">{save.state === 'saving' ? 'Saving…' : save.state === 'saved' ? 'Saved ✓' : ''}</div>
        )}
        {loadError && <div className="error-banner" role="alert">Couldn&rsquo;t refresh this page. What is shown may be out of date.</div>}

        <section className="card" aria-label="Where the room climate comes from">
          <h2 className="card-heading">Where it comes from</h2>
          <p className="camera-tile__sub">
            The room temperature and humidity shown for this camera, charted, and averaged into each night. A camera uses one
            source: choosing ESPHome sensors replaces its MQTT topic for both readings, and if a sensor goes quiet there is a gap,
            not a switch back.
          </p>
          {info.overridden_by_nightlight_camera && (
            <p className="camera-tile__sub" role="status">
              This camera&rsquo;s own sensors are on and supply its room climate. This choice takes effect once you switch that off
              on the camera&rsquo;s Sensors screen.
            </p>
          )}
          <div className="field">
            <label htmlFor="rc-source">Source</label>
            <select id="rc-source" value={mode} onChange={(e) => {
              const next = e.target.value;
              const prev = modeRef.current;
              const hasSensors = info.temperature_entity != null || info.humidity_entity != null;
              applyMode(next);
              // Off and MQTT always send: they are idempotent, and deciding from `info` (the last answer, which can predate the
              // choice just before this one) lost a quick Off-then-MQTT (review of #1260). Off keeps the topic and the sensors;
              // MQTT clears the sensors and ends Off; ESPHome ends Off only when the person came from Off with sensors already
              // chosen. With none chosen it waits: picking one turns Off off on the server.
              if (next === 'off') send({ off: true });
              else if (next === 'mqtt') send({ off: false, temperature_entity: null, humidity_entity: null });
              else if (prev === 'off' && hasSensors) send({ off: false });
            }}>
              <option value="mqtt">MQTT topic{info.has_mqtt_topic ? '' : ' (none set)'}</option>
              <option value="esphome">ESPHome sensors</option>
              <option value="off">Off</option>
            </select>
            {mode === 'off' && (
              <p className="camera-tile__sub room-climate__note">
                Nothing is read or stored for this camera&rsquo;s room climate, and no temperature or humidity is shown for it.
                Your MQTT topic and ESPHome sensors are kept for when you switch it back on.
              </p>
            )}
          </div>
          {mode === 'mqtt' && (
            // Saved with its own button, not on every keystroke: a half-typed topic must never be subscribed to.
            // A save that finishes while the person has typed more must not wipe the newer text: the draft is cleared only if it
            // is still exactly what was sent (review of #1260).
            <form className="field room-climate__topic" onSubmit={(e) => {
              e.preventDefault();
              const sent = shownTopic;
              if (topicDirty) send({ mqtt_topic: sent.trim() }, () => setTopic((current) => (current === sent ? null : current)));
            }}>
              <label htmlFor="rc-topic">MQTT topic for temperature and humidity</label>
              <input id="rc-topic" value={shownTopic} onChange={(e) => setTopic(e.target.value)}
                placeholder="e.g. zigbee2mqtt/nursery-sensor" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
              <p className="camera-tile__sub room-climate__note">
                A JSON payload with numeric <code>temperature</code> and/or <code>humidity</code>. Leave it empty if this camera
                has no sensor. See Settings, Integrations, MQTT for the broker.
              </p>
              <button className="btn btn-sm" type="submit" disabled={!topicDirty}>Save topic</button>
            </form>
          )}
          {mode === 'esphome' && (
            <>
              {picker('temperature', 'Temperature sensor', info.temperature_entity, false)}
              {picker('humidity', 'Humidity sensor (optional)', info.humidity_entity, true)}
              <p className="camera-tile__sub">
                Sensor estimates, not for medical use. Nightlight is not a safety device. A sensor that reports an
                implausible value (below -40 or above 85 °C, outside 0 to 100 %) is ignored.
              </p>
            </>
          )}
        </section>
      </main>
    </>
  );
}
