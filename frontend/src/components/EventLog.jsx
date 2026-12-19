import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useHomeTime } from '../lib/useHomeTime.js';
import Modal from './Modal.jsx';
import ModalActions from './ModalActions.jsx';
import SwitchRow from './SwitchRow.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { agoShort } from '../lib/timeWords.js';
import { tk, splitAround } from '../lib/i18n.js';
import { bold } from '../lib/i18nParts.jsx';

// Words (#1282, phase 2c): this log's own phrases read from the word files. LEFT ENGLISH: the row's detail and the camera's and person's names (data from the server),
// and a failed request's message (shown as it came, phase 4).

// Human-facing labels/colors for each event type the backend records (see
// lib/cameraEvents.js EVENT). Anything unrecognized falls back to a neutral style so a
// future event type never renders blank. The label is a KEY (tk), looked up where the row is drawn; a type this build does not
// know is shown as the server named it.
const TYPE_META = {
  offline: { labelKey: tk('eventLog.type.offline'), className: 'event-log__dot--offline' },
  online: { labelKey: tk('eventLog.type.online'), className: 'event-log__dot--online' },
  restart: { labelKey: tk('eventLog.type.restart'), className: 'event-log__dot--restart' },
  // A person silencing (or un-silencing) a camera's alerts from its tile (#552). ONE type covers both
  // directions and the detail says which ("muted for 30 min" / "un-muted"), so the label is the name of
  // the tile control both rows come from: "Alerts silenced" above an "un-muted" detail would contradict
  // itself.
  snooze: { labelKey: tk('eventLog.type.snooze'), className: 'event-log__dot--snooze' },
};

// "muted for 30 min · by carer" — WHO did it (#552), when a person did. No "by" for the system's own
// events (a watchdog restart, an outage), whose actor is null, nor for any row written before this existed.
// "by {user}" is a phrase of its own; the ' · ' between the server's detail and it is a separator, not a word.
function detailLine(ev, t) {
  return [ev.detail, ev.actor_username ? t('eventLog.by', { user: ev.actor_username }) : null].filter(Boolean).join(' · ');
}

// SQLite stores created_at as UTC ("YYYY-MM-DD HH:MM:SS", no zone) - parse it as UTC. The row shows an
// age; its tooltip shows the clock time in HOME time (settings.timezone), with a zone label when this
// device is elsewhere (#561).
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

export default function EventLog() {
  const t = useT();
  const home = useHomeTime();
  const [events, setEvents] = useState([]);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);

  async function load() {
    try {
      const { events: fresh } = await api.get('/events');
      setEvents(fresh);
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
      await api.del('/events');
      setConfirming(false);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setClearBusy(false);
    }
  }

  return (
    <div className="event-log">
      <div className="log-viewer__toolbar">
        <SwitchRow label={t('eventLog.autoRefresh')} checked={autoRefresh}
          onChange={(e) => setAutoRefresh(e.target.checked)} />
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="icon-btn" onClick={load}>{t('eventLog.refreshNow')}</button>
          <button type="button" className="icon-btn" onClick={() => setConfirming(true)}>{t('eventLog.clearLog')}</button>
        </div>
      </div>

      {confirming && (
        <Modal title={t('eventLog.clearTitle')} placement="top" onClose={() => (clearBusy ? null : setConfirming(false))}>
          <p style={{ marginTop: 0 }}>
            {t('eventLog.clearConfirm')}
          </p>
          <ModalActions>
            <button className="btn btn-secondary" type="button" onClick={() => setConfirming(false)} disabled={clearBusy}>
              {t('eventLog.cancel')}
            </button>
            <button className="btn btn-danger" type="button" onClick={doClear} disabled={clearBusy}>
              {clearBusy ? t('eventLog.clearing') : t('eventLog.clearLog')}
            </button>
          </ModalActions>
        </Modal>
      )}

      {error && <div className="error-banner">{error}</div>}

      {loaded && events.length === 0 && !error ? (
        <div className="event-log__empty">
          {t('eventLog.empty')}
        </div>
      ) : (
        <ul className="event-log__list">
          {events.map((ev) => {
            const meta = TYPE_META[ev.type] || { label: ev.type, className: '' };
            const typeWord = meta.labelKey ? t(meta.labelKey) : meta.label;
            const detail = detailLine(ev, t);
            const when = parseUtc(ev.created_at);
            return (
              <li key={ev.id} className="event-log__row">
                <span className={`event-log__dot ${meta.className}`} aria-hidden="true" />
                <div className="event-log__body">
                  <div className="event-log__line">
                    <span className="event-log__camera">{ev.camera_name}</span>
                    <span className="event-log__type">{typeWord}</span>
                  </div>
                  {detail && <div className="event-log__detail">{detail}</div>}
                </div>
                <time
                  className="event-log__time"
                  dateTime={when.toISOString()}
                  title={home.dateTime(when)}
                >
                  {relativeTime(when, t)}
                </time>
              </li>
            );
          })}
        </ul>
      )}

      <div className="camera-tile__sub" style={{ marginTop: 6 }}>
        {/* ONE sentence with the file name inside it, shown as code: the name is a value (bold() wraps it in the marker, splitAround
            cuts at it), so a language can put it anywhere. It is a file name, never translated. A translation that dropped it
            still shows the sentence. */}
        {splitAround(t('eventLog.footer', { file: bold('KNOWN-ISSUES.md') })).map((part, index) => (
          part.marked ? <code key={index}>{part.text}</code> : part.text
        ))}
      </div>
    </div>
  );
}
