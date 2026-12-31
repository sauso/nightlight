import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useHomeTime } from '../lib/useHomeTime.js';
import Modal from './Modal.jsx';
import ModalActions from './ModalActions.jsx';
import SwitchRow from './SwitchRow.jsx';
import { ProtectedBadge } from './ClipProtection.jsx';
import { audioLabelText } from '../lib/audioLabel.js';
import { useT } from '../lib/I18nContext.jsx';
import { agoShort } from '../lib/timeWords.js';
import { tk } from '../lib/i18n.js';
import { messageText } from '../lib/i18nParts.jsx';

// Words (#1282, phase 2c): this log's own phrases read from the word files. LEFT ENGLISH: the alert's detail and the camera's name (data), the page's heading and the
// modal's close button (shared pieces), and a failed request's message, which is shown as it came (phase 4). The "Protected" badge
// (ClipProtection.jsx) and what a sound was heard as (lib/audioLabel.js, given this `t`) read from the word files since phase 2d-2.

// Detection alerts (motion now, sound later) — see backend lib/detectionEvents.js ALERT. The label is a KEY (tk), looked up where the
// row is drawn; a type this build does not know is shown as the server named it.
const TYPE_META = {
  motion: { labelKey: tk('recentAlerts.type.motion'), className: 'event-log__dot--motion' },
  sound: { labelKey: tk('recentAlerts.type.sound'), className: 'event-log__dot--sound' },
};

// SQLite stores created_at as UTC — parse as UTC. The row shows an age; its tooltip shows the clock
// time in HOME time (settings.timezone), with a zone label when this device is elsewhere (#561).
function parseUtc(s) {
  return new Date(s.replace(' ', 'T') + 'Z');
}

// The arithmetic (round to the nearest minute, hour and day) is this file's own; the WORDS are lib/timeWords.js.
function relativeTime(date, t) {
  const secs = Math.round((Date.now() - date.getTime()) / 1000);
  if (secs < 60) return agoShort(t, 'now');
  const mins = Math.round(secs / 60);
  if (mins < 60) return agoShort(t, 'm', mins);
  const hours = Math.round(mins / 60);
  if (hours < 24) return agoShort(t, 'h', hours);
  const days = Math.round(hours / 24);
  return agoShort(t, 'd', days);
}

export default function RecentAlerts() {
  const t = useT();
  const home = useHomeTime();
  const [alerts, setAlerts] = useState([]);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [clearNote, setClearNote] = useState('');

  async function load() {
    try {
      // /cameras/alerts returns the array directly (unlike /events, which wraps it).
      const fresh = await api.get('/cameras/alerts');
      setAlerts(Array.isArray(fresh) ? fresh : []);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoaded(true);
    }
  }

  useEffect(() => {
    load();
    if (!autoRefresh) return;
    const interval = setInterval(load, 10000);
    return () => clearInterval(interval);
  }, [autoRefresh]);

  async function doClear() {
    setClearBusy(true);
    try {
      await api.del('/cameras/alerts');
      setConfirming(false);
      await load();
      // A KEY, not the sentence: this note stays on screen after the request, so a language file that finishes loading later must
      // still reach it (messageText looks it up where it is drawn).
      setClearNote({ key: tk('recentAlerts.cleared') });
    } catch (err) {
      setError(err.message);
    } finally {
      setClearBusy(false);
    }
  }

  return (
    <div className="event-log">
      <div className="log-viewer__toolbar">
        <SwitchRow label={t('recentAlerts.autoRefresh')} checked={autoRefresh}
          onChange={(e) => setAutoRefresh(e.target.checked)} />
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="icon-btn" onClick={load}>{t('recentAlerts.refreshNow')}</button>
          <button type="button" className="icon-btn" onClick={() => setConfirming(true)}>{t('recentAlerts.clearLog')}</button>
        </div>
      </div>

      {confirming && (
        <Modal title={t('recentAlerts.clearTitle')} placement="top" onClose={() => (clearBusy ? null : setConfirming(false))}>
          <p style={{ marginTop: 0 }}>
            {t('recentAlerts.clearConfirm')}
          </p>
          <ModalActions>
            <button className="btn btn-secondary" type="button" onClick={() => setConfirming(false)} disabled={clearBusy}>
              {t('recentAlerts.cancel')}
            </button>
            <button className="btn btn-danger" type="button" onClick={doClear} disabled={clearBusy}>
              {clearBusy ? t('recentAlerts.clearing') : t('recentAlerts.clearLog')}
            </button>
          </ModalActions>
        </Modal>
      )}

      {error && <div className="error-banner">{error}</div>}
      {clearNote && !error && <div className="camera-tile__sub" role="status">{messageText(t, clearNote)}</div>}

      {loaded && alerts.length === 0 && !error ? (
        <div className="event-log__empty">
          {t('recentAlerts.empty')}
        </div>
      ) : (
        <ul className="event-log__list">
          {alerts.map((ev) => {
            const meta = TYPE_META[ev.type] || { label: ev.type, className: '' };
            const typeWord = meta.labelKey ? t(meta.labelKey) : meta.label;
            const when = parseUtc(ev.created_at);
            const audioLabel = ev.type === 'sound' ? audioLabelText(ev.audio_label, t) : null;
            return (
              <li key={ev.id} className="event-log__row">
                <span className={`event-log__dot ${meta.className}`} aria-hidden="true" />
                <div className="event-log__body">
                  <div className="event-log__line">
                    <span className="event-log__camera">{ev.camera_name}</span>
                    <span className="event-log__type">{typeWord}</span>
                    {audioLabel && <span className="clip-protected-badge">{audioLabel}</span>}
                    {!!ev.protected && <ProtectedBadge />}
                  </div>
                  {ev.detail && <div className="event-log__detail">{ev.detail}</div>}
                </div>
                <time className="event-log__time" dateTime={when.toISOString()} title={home.dateTime(when)}>
                  {relativeTime(when, t)}
                </time>
              </li>
            );
          })}
        </ul>
      )}

      <div className="camera-tile__sub" style={{ marginTop: 6 }}>
        {t('recentAlerts.footer')}
      </div>
    </div>
  );
}
