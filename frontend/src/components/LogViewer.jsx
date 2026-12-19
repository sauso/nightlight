import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import Modal from './Modal.jsx';
import SwitchRow from './SwitchRow.jsx';
import ModalActions from './ModalActions.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';
import { bold, markedParts } from '../lib/i18nParts.jsx';

// Quick-filter chips: each just sets the existing text filter to a substring that matches the log tag
// for that subsystem, so they need no new API surface and compose with the free-text box. Kept to the
// tags people actually reach for when something's off (a camera stream, an alert channel, MQTT).
const LOG_FILTERS = [
  { labelKey: tk('logs.filter.errors'), q: 'error' },
  { labelKey: tk('logs.filter.warnings'), q: 'warn' },
  { labelKey: tk('logs.filter.motion'), q: 'motion' },
  { labelKey: tk('logs.filter.onvifMotion'), q: 'onvif-motion' },
  { labelKey: tk('logs.filter.sound'), q: 'sound' },
  // These are protocol and product names, not translated filter words.
  { label: 'MQTT', q: 'mqtt' },
  { label: 'ESPHome', q: 'esphome' },
  { label: 'WebRTC', q: 'webrtc' },
  { label: 'HLS', q: 'hls' },
  { labelKey: tk('logs.filter.recording'), q: 'clip' },
];

export default function LogViewer() {
  const t = useT();
  const [lines, setLines] = useState([]);
  const [error, setError] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [filter, setFilter] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const boxRef = useRef(null);

  async function load() {
    try {
      const { lines: fresh } = await api.get('/logs');
      setLines(fresh);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    load();
    if (!autoRefresh) return;
    const interval = setInterval(load, 5000);
    return () => clearInterval(interval);
  }, [autoRefresh]);

  async function doClear() {
    setClearBusy(true);
    try {
      await api.del('/logs');
      setConfirming(false);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setClearBusy(false);
    }
  }

  // Case-insensitive substring match, applied client-side so it works on the
  // already-loaded buffer without any new API surface.
  const query = filter.trim().toLowerCase();
  const visibleLines = query ? lines.filter((l) => l.toLowerCase().includes(query)) : lines;

  useEffect(() => {
    if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [visibleLines.length]);

  return (
    <div className="log-viewer">
      <div className="log-viewer__toolbar">
        <SwitchRow label={t('logs.autoRefresh')} checked={autoRefresh}
          onChange={(e) => setAutoRefresh(e.target.checked)} />
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="icon-btn" onClick={load}>{t('logs.refreshNow')}</button>
          <button type="button" className="icon-btn" onClick={() => setConfirming(true)}>{t('logs.clearLog')}</button>
        </div>
      </div>

      {confirming && (
        <Modal title={t('logs.clearTitle')} placement="top" onClose={() => (clearBusy ? null : setConfirming(false))}>
          <p style={{ marginTop: 0 }}>
            {markedParts(t('logs.clearConfirm', { command: bold('docker logs') }), (value, key) => <code key={key}>{value}</code>)}
          </p>
          <ModalActions>
            <button className="btn btn-secondary" type="button" onClick={() => setConfirming(false)} disabled={clearBusy}>
              {t('logs.cancel')}
            </button>
            <button className="btn btn-danger" type="button" onClick={doClear} disabled={clearBusy}>
              {clearBusy ? t('logs.clearing') : t('logs.clearLog')}
            </button>
          </ModalActions>
        </Modal>
      )}
      <div className="log-viewer__chips">
        {LOG_FILTERS.map((f) => (
          <button
            key={f.q}
            type="button"
            className={`log-chip${query === f.q ? ' log-chip--active' : ''}`}
            onClick={() => setFilter(query === f.q ? '' : f.q)}
          >
            {f.labelKey ? t(f.labelKey) : f.label}
          </button>
        ))}
      </div>
      <div className="log-viewer__filter-row">
        <input
          type="search"
          className="log-viewer__filter"
          placeholder={t('logs.filterPlaceholder')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {query && (
          <span className="camera-tile__sub log-viewer__filter-count">
            {t('logs.filterCount', { visible: visibleLines.length, total: lines.length })}
          </span>
        )}
      </div>
      {error && <div className="error-banner">{error}</div>}
      <pre className="log-viewer__box" ref={boxRef}>
        {lines.length === 0
          ? t('logs.empty')
          : visibleLines.length === 0
            ? t('logs.noMatches')
            : visibleLines.join('\n')}
      </pre>
      <div className="camera-tile__sub" style={{ marginTop: 6 }}>
        {markedParts(t('logs.older', { command: bold('docker logs nightlight') }), (value, key) => <code key={key}>{value}</code>)}
      </div>
    </div>
  );
}
