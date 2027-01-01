import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useLater } from '../lib/useLater.js';
import AppHeader from '../components/AppHeader.jsx';
import Modal from '../components/Modal.jsx';
import ModalActions from '../components/ModalActions.jsx';
import Switch from '../components/Switch.jsx';
import { saveTextDownload } from '../lib/saveTextDownload.js';
import { UPDATE_APP_MESSAGE } from '../lib/saveBlobDownload.js';
import { useT } from '../lib/I18nContext.jsx';
import { useDisplay } from '../lib/useHomeTime.js';
import { formatDecimal, megabytesText } from '../lib/numberWords.js';
import { tk } from '../lib/i18n.js';
import { agoLong } from '../lib/timeWords.js';
import { bold, boldParts, markedParts, messageText, fromServer } from '../lib/i18nParts.jsx';
import EsphomeDiscovery from '../components/EsphomeDiscovery.jsx';
import MoreMenu from '../components/MoreMenu.jsx';
import BreathingDot from '../components/BreathingDot.jsx';
import { ChevronDown, ChevronRight, Download, Lock, LockOpen, Pencil, Plus, Trash2, Wifi } from 'lucide-react';
import {
  MAX_DEVICES, RETENTION_DEFAULT_DAYS, RETENTION_MAX_DAYS, RETENTION_MIN_DAYS, validRetention,
  stateBadge, stateDot, encryptionNote, relativeAge, exportRange, dayString, EXPORT_MAX_DAYS,
} from '../lib/esphomeUi.js';

// How often the device list (and an open entity list) is re-read. Status changes on the order of seconds to minutes,
// and every read costs the server a few small queries per device, so this is a judgment, not a measurement.
const POLL_MS = 10000;

// A read that repeats itself while the page is open (the device list, an open entity list).
//
// Single-flight, and stale replies are dropped: the default request timeout is 30 s and the interval is 10 s, so
// without this two reads can overlap, and an older answer arriving after a newer one would put old status back on
// screen, or bring back a device that had just been deleted (Codex plan review of this page). Each read takes a
// number; only the newest read's answer is used. A tick while a read is in flight does nothing, but a forced
// `reload` (after a save or a delete) starts at once and takes a new number, which is also what makes the read it
// overtook stale. A failed read keeps the last good data: `error` is set beside it, so the page never turns a hiccup
// into "no devices".
function usePolled(path) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const seq = useRef(0);
  const inFlight = useRef(false);
  const alive = useRef(true);

  const load = useCallback(async (force = false) => {
    if (inFlight.current && !force) return;
    const mine = ++seq.current;
    inFlight.current = true;
    try {
      const result = await api.get(path);
      if (!alive.current || mine !== seq.current) return;
      setData(result);
      setError('');
    } catch (err) {
      if (!alive.current || mine !== seq.current) return;
      setError(err.message ? fromServer(err.message) : { key: tk('esphome.loadFailed') });
    } finally {
      if (mine === seq.current) inFlight.current = false;
    }
  }, [path]);

  useEffect(() => {
    // Set again, not just initialised: StrictMode runs the cleanup and then the mount once in dev.
    alive.current = true;
    load();
    // A hidden tab is not looking at it; read again the moment it is shown.
    const tick = () => { if (document.visibilityState !== 'hidden') load(); };
    const id = setInterval(tick, POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive.current = false;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const reload = useCallback(() => load(true), [load]);
  return { data, error, setData, reload };
}

// An IPv6 address is shown and edited in brackets, the form the server's host check expects (routes/esphome.js).
const hostLabel = (host) => (String(host).includes(':') ? `[${host}]` : host);

// The file helper also serves the native app. Keep its existing three-argument contract and identify only its own
// fixed messages here, so a server refusal remains server text and a late language still reaches a saved result.
const DOWNLOAD_COPY = {
  'Saved to your Downloads folder.': tk('esphome.export.savedDownloads'),
  'Shared — pick "Save to Files" to keep a copy.': tk('esphome.export.shared'),
  "Couldn't save the file on this device.": tk('esphome.export.deviceFailed'),
  [UPDATE_APP_MESSAGE]: tk('esphome.export.updateApp'),
};

export default function SettingsEsphome() {
  const t = useT();
  const devices = usePolled('/esphome/devices');
  const [children, setChildren] = useState([]);
  const [childrenFailed, setChildrenFailed] = useState(false);
  const [dialog, setDialog] = useState(null); // { kind: 'form', device? } | { kind: 'delete', device } | { kind: 'export', device }
  const [saved, setSaved] = useState('');
  const [aboutOpen, setAboutOpen] = useState(false);
  const [cardVersion, setCardVersion] = useState({}); // device id -> how many times it was edited; part of its card's key
  const later = useLater();

  useEffect(() => {
    api.get('/children').then((r) => setChildren(Array.isArray(r) ? r : [])).catch(() => setChildrenFailed(true));
  }, []);

  const list = Array.isArray(devices.data) ? devices.data : null;
  const full = !!list && list.length >= MAX_DEVICES;
  const childName = (id) => (id ? (children.find((c) => c.id === id)?.name || t('esphome.aChild')) : t('esphome.noChild'));

  function flash(message) {
    setSaved(message);
    later(() => setSaved(''), 2500);
  }
  // `editedId` is the device that was edited (null for an add). Its card is rebuilt: a Test result describes the
  // address and key it ran against, and after an edit it would sit beside a status for something else (Codex review).
  function afterSave(editedId) {
    setDialog(null);
    if (editedId) setCardVersion((v) => ({ ...v, [editedId]: (v[editedId] || 0) + 1 }));
    devices.reload();
    flash(tk('esphome.saved'));
  }
  function afterDelete(id) {
    setDialog(null);
    // Gone from the screen at once. A read that was already in flight started before the delete and would put the
    // device back; the reload below takes a newer number, so that answer is dropped (tested).
    devices.setData((d) => (Array.isArray(d) ? d.filter((x) => x.id !== id) : d));
    devices.reload();
    flash(tk('esphome.deleted'));
  }

  return (
    <>
      <AppHeader title="ESPHome" back={{ to: '/settings/integrations', label: t('settings.hub.integrations.label') }} />
      <main className="app-main">
        {saved && <div className="saved-banner">{t(saved)}</div>}

        <div className="esp-about">
          <p>{t('esphome.intro')}</p>
          <button type="button" aria-expanded={aboutOpen} aria-controls="esp-about-detail"
            onClick={() => setAboutOpen((open) => !open)}>{t('esphome.about')} <ChevronDown size={16} aria-hidden="true" /></button>
          <div id="esp-about-detail" className="camera-tile__sub" hidden={!aboutOpen}>
            {markedParts(t('esphome.aboutDetail', { suffix: bold('.local') }), (value, key) => <code key={key}>{value}</code>)}
          </div>
        </div>

        <EsphomeDiscovery full={full} loading={list === null && !devices.error}
          onAddManually={() => { if (!full && (list || devices.error)) setDialog({ kind: 'form' }); }} onPick={(candidate) => {
            if (!full && (list || devices.error)) setDialog({ kind: 'form', prefill: { name: candidate.name, host: candidate.ip,
              port: candidate.port, encrypted: candidate.encrypted === true } });
          }} />

        {/* No "n of 8" counter (owner, 2026-11-15): it read as "2 of 8 devices found were added". The limit is still stated when it is reached (below). */}
        <h2 className="section-title">{t('esphome.yourDevices')}</h2>

        {list === null && !devices.error && <div className="camera-tile__sub" role="status">{t('esphome.loading')}</div>}
        {list === null && devices.error && (
          <div className="error-banner" role="alert">
            {messageText(t, devices.error)}{' '}
            <button type="button" className="btn btn-secondary btn-sm" style={{ width: 'auto' }} onClick={devices.reload}>{t('esphome.tryAgain')}</button>
          </div>
        )}
        {list && devices.error && (
          <div className="camera-tile__sub" role="status" style={{ marginBottom: 8 }}>
            {t('esphome.refreshFailed')}
          </div>
        )}
        {list && list.length === 0 && (
          <div className="card camera-tile__sub">{t('esphome.noDevices')}</div>
        )}
        {list && list.map((device) => (
          <DeviceCard key={device.id} version={cardVersion[device.id] || 0} device={device} childName={childName(device.child_id)}
            onEdit={() => setDialog({ kind: 'form', device })}
            onDelete={() => setDialog({ kind: 'delete', device })}
            onExport={() => setDialog({ kind: 'export', device })} />
        ))}

        {list && (
          <div className="esp-add">
            <button type="button" className="btn btn-secondary" disabled={full} onClick={() => setDialog({ kind: 'form' })}>
              <Plus size={18} aria-hidden="true" /> {t('esphome.addByIp')}
            </button>
            {!full && <div className="camera-tile__sub">{t('esphome.addHint')}</div>}
            {full && <div className="camera-tile__sub" style={{ marginTop: 6 }}>{t('esphome.limit', { count: MAX_DEVICES })}</div>}
          </div>
        )}

        <RetentionCard flash={flash} />

        {dialog?.kind === 'form' && (
          <DeviceFormModal device={dialog.device} prefill={dialog.prefill} childOptions={children} childrenFailed={childrenFailed}
            onClose={() => setDialog(null)} onSaved={afterSave} />
        )}
        {dialog?.kind === 'delete' && (
          <DeleteModal device={dialog.device} onClose={() => setDialog(null)} onDeleted={() => afterDelete(dialog.device.id)} />
        )}
        {dialog?.kind === 'export' && <ExportModal device={dialog.device} onClose={() => setDialog(null)} />}
      </main>
    </>
  );
}

function DeviceCard({ device, version, childName, onEdit, onDelete, onExport }) {
  const t = useT();
  const [entitiesOpen, setEntitiesOpen] = useState(false);
  const [test, setTest] = useState(null);
  // An edit changes the address or key that a Test result described, so the result is dropped when `version` changes. The
  // card is NOT remounted for it (it used to be, through its key): a remount destroys the ⋯ button that the Edit dialog
  // returns focus to, and focus fell to the top of the page after every save (found in the #1075 review).
  useEffect(() => { setTest(null); }, [version]);
  const badge = stateBadge(device, t);
  const dot = stateDot(device);
  const enc = encryptionNote(device, t);
  const status = device.status || {};
  const age = relativeAge(status.last_row_at, undefined, t);
  const showError = status.error && (status.state === 'failed' || status.state === 'disconnected');

  async function runTest() {
    setTest('running');
    try {
      setTest(await api.post('/esphome/test', { device_id: device.id }));
    } catch (err) {
      // The server's refusals (a test already running, a failed connection) carry their own fixed sentences.
      setTest({ ok: false, error: err.message });
    }
  }

  return (
    <div className="dev-card esphome-device">
      <div className="dev-card__main">
        <div className="dev-card__body">
          <div className="dev-card__state">
            {dot === 'off' ? <span className="dot--neutral" aria-hidden="true" /> : <BreathingDot status={dot} />}
            {badge.text}
          </div>
          <div className="dev-card__name">{device.name}</div>
          <div className="dev-card__line">{hostLabel(device.host)}:{device.port} · {childName}</div>
          <div className={`dev-card__encryption${enc.warn ? ' esphome-warn' : ''}`}>
            {enc.warn ? <LockOpen size={14} aria-hidden="true" /> : <Lock size={14} aria-hidden="true" />}{enc.text}
          </div>
          {showError && <div className="dev-card__error" role="status">{status.error}</div>}
          <div className="dev-card__line">{t('esphome.lastReading', { age: age || t('esphome.noneYet'), count: status.rows_last_hour ?? 0 })}</div>
          {test && <TestResult result={test} />}
        </div>
        <MoreMenu className="more-menu--card" label={t('esphome.moreFor', { name: device.name ?? '' })} menuLabel={t('esphome.actionsFor', { name: device.name ?? '' })}>
          <button type="button" role="menuitem" className="more-menu__item" onClick={onEdit}><Pencil size={16} aria-hidden="true" />{t('esphome.edit')}</button>
          <button type="button" role="menuitem" className="more-menu__item" onClick={runTest} disabled={test === 'running'}><Wifi size={16} aria-hidden="true" />{t('esphome.testConnection')}</button>
          <button type="button" role="menuitem" className="more-menu__item" onClick={onExport}><Download size={16} aria-hidden="true" />{t('esphome.downloadCsv')}</button>
          <div className="dev-card__menu-divider" />
          <button type="button" role="menuitem" className="more-menu__item dev-card__delete" onClick={onDelete}><Trash2 size={16} aria-hidden="true" />{t('esphome.deleteDevice')}</button>
        </MoreMenu>
      </div>
      <button type="button" className="dev-card__sensors" aria-expanded={entitiesOpen}
        onClick={() => setEntitiesOpen((o) => !o)}>{t('esphome.sensors')} <span>{status.entity_count ?? 0}</span><ChevronRight size={18} aria-hidden="true" /></button>
      {entitiesOpen && <Entities device={device} />}
    </div>
  );
}

function TestResult({ result }) {
  const t = useT();
  if (result === 'running') return <div className="camera-tile__sub" role="status" style={{ marginTop: 8 }}>{t('esphome.testingConnection')}</div>;
  // A server answer or a refusal arrives as a plain string (its own text); our own wording is a kept { key } or { text }.
  // An empty or missing message is "no message" either way, so the page's own phrase is shown, as `result.error || 'The test failed.'`
  // always did (a banner with nothing in it would be a regression).
  const shown = typeof result.error === 'string' ? result.error : messageText(t, result.error);
  if (!result.ok) return <div className="error-banner" role="status" style={{ marginTop: 8 }}>{shown || t('esphome.testFailed')}</div>;
  const n = Array.isArray(result.entities) ? result.entities.length : null;
  return (
    <div className={`camera-tile__sub${result.encrypted ? '' : ' esphome-warn'}`} role="status" style={{ marginTop: 8 }}>
      {result.encrypted
        ? (n !== null ? t('esphome.testEncryptedWithSensors', { count: n }) : t('esphome.testEncrypted'))
        : (n !== null ? t('esphome.testPlainWithSensors', { count: n }) : t('esphome.testPlain'))}
    </div>
  );
}

// What the server's category guess is called on screen. Anything else falls back to the entity's own name alone.
const CATEGORY_LABELS = {
  heart_rate: tk('esphome.category.heartRate'), respiratory_rate: tk('esphome.category.breathingRate'), target_number: tk('esphome.category.targets'), occupancy: tk('esphome.category.presence'),
  distance: tk('esphome.category.distance'), illuminance: tk('esphome.category.light'), temperature: tk('esphome.category.temperature'), humidity: tk('esphome.category.humidity'),
};
// #1390: heart and breathing rate are recognised by the sensor's name or ID only (backend lib/esphomeRoles.js), because
// ESPHome has no device class for them. A sensor in beats or breaths per minute that is used as neither gets told why,
// including one that another device class has claimed.
// One with another unit, or none, gets no hint: nothing says it measures either.
const VITAL_UNITS = ['bpm', 'brpm'];
const VITAL_CATEGORIES = ['heart_rate', 'respiratory_rate'];
const unrecognisedVital = (e) => !VITAL_CATEGORIES.includes(e.category) && VITAL_UNITS.includes(String(e.unit || '').trim().toLowerCase());

// "no update yet" is a phrase; "{n} s ago" and "{n} min ago" are worded by lib/timeWords.js (phase 3b).
function ageText(seconds, t) {
  if (seconds == null) return t('esphome.noUpdateYet');
  if (seconds < 60) return agoLong(t, 's', seconds);
  return agoLong(t, 'm', Math.floor(seconds / 60));
}
function valueText(entity, t, display) {
  const v = entity.value;
  if (v === null || v === undefined) return t('esphome.noReading');
  if (typeof v === 'boolean') return v ? t('esphome.on') : t('esphome.off');
  if (typeof v === 'number') return `${Number.isInteger(v) ? v : formatDecimal(v, 1, display)}${entity.unit ? ` ${entity.unit}` : ''}`;
  return String(v);
}

function Entities({ device }) {
  const t = useT();
  const display = useDisplay();
  const entities = usePolled(`/esphome/devices/${device.id}/entities`);
  if (entities.data === null) {
    return <div className="camera-tile__sub" role="status" style={{ marginTop: 8 }}>{messageText(t, entities.error) || t('esphome.loading')}</div>;
  }
  if (entities.data.length === 0) {
    return <div className="camera-tile__sub" style={{ marginTop: 8 }}>{t('esphome.noSensors')}</div>;
  }
  return (
    <ul className="esphome-entities">
      {entities.data.map((e) => (
        <li key={e.id}>
          <span className="esphome-entities__name">
            {e.name || e.object_id}
            {Object.hasOwn(CATEGORY_LABELS, e.category) ? <span className="camera-tile__sub"> · {t(CATEGORY_LABELS[e.category])}</span> : null}
          </span>
          <span className="camera-tile__sub">{valueText(e, t, display)} · {ageText(e.age_s, t)}</span>
          {unrecognisedVital(e) ? <span className="camera-tile__sub esphome-entities__hint">{t('esphome.vitalNameHint')}</span> : null}
        </li>
      ))}
    </ul>
  );
}

// Add or edit one device. The encryption key is the one secret here, so it lives ONLY in this component's state while
// the dialog is open: never in a stored draft (the MQTT page keeps its password out of browser storage the same way),
// never in a URL, never read back (the server returns `key_set`, not the key), and gone when the dialog closes.
function DeviceFormModal({ device, prefill, childOptions, childrenFailed, onClose, onSaved }) {
  const t = useT();
  const editing = !!device;
  const [name, setName] = useState(device?.name || prefill?.name || '');
  const [host, setHost] = useState(device ? hostLabel(device.host) : prefill?.host || '');
  const [port, setPort] = useState(device ? String(device.port) : prefill?.port !== 6053 && prefill?.port ? String(prefill.port) : '');
  const [key, setKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [childId, setChildId] = useState(device?.child_id || '');
  const [enabled, setEnabled] = useState(device ? device.enabled : true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState(null);
  // Set at once, not on the next render: two clicks in the same tick (before `busy` has disabled the button) must not
  // send two POSTs and make two devices (Codex review).
  const submitting = useRef(false);

  // The port is left out when blank, so the server uses 6053 (or keeps the saved one when editing).
  function portProblem() {
    if (port.trim() === '') return '';
    const n = Number(port);
    return Number.isInteger(n) && n >= 1 && n <= 65535 ? '' : { key: tk('esphome.portInvalid') };
  }
  function body() {
    const out = { host: host.trim() };
    if (port.trim() !== '') out.port = Number(port);
    if (key.trim()) out.key = key.trim();
    else if (editing && clearKey) out.clear_key = true;
    return out;
  }

  async function submit(e) {
    e.preventDefault();
    if (!name.trim()) return setError({ key: tk('esphome.nameRequired') });
    if (!host.trim()) return setError({ key: tk('esphome.hostRequired') });
    const problem = portProblem();
    if (problem) return setError(problem);
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const payload = { name: name.trim(), enabled, child_id: childId || null, ...body() };
      if (editing) await api.put(`/esphome/devices/${device.id}`, payload);
      else await api.post('/esphome/devices', payload);
      onSaved(editing ? device.id : null);
    } catch (err) {
      setError(fromServer(err.message));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function runTest() {
    const problem = host.trim() ? portProblem() : { key: tk('esphome.hostRequired') };
    if (problem) return setTest({ ok: false, error: problem });
    setTest('running');
    try {
      setTest(await api.post('/esphome/test', body()));
    } catch (err) {
      setTest({ ok: false, error: fromServer(err.message) });
    }
  }

  return (
    <Modal title={editing ? t('esphome.editDevice') : t('esphome.addDevice')} onClose={onClose} error={messageText(t, error)}>
      <form onSubmit={submit}>
        {prefill && <span className="esp-from-search"><Wifi size={12} aria-hidden="true" />{t('esphome.fromSearch')}</span>}
        <div className="field">
          <label htmlFor="esphome-name">{t('esphome.name')}</label>
          <input id="esphome-name" maxLength={100} placeholder={t('esphome.namePlaceholder')} data-autofocus
            value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="esphome-host">{t('esphome.ipAddress')}</label>
          <input id="esphome-host" placeholder={t('esphome.hostPlaceholder')} autoComplete="off" spellCheck={false}
            value={host} onChange={(e) => setHost(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="esphome-port">{t('esphome.port')}</label>
          <input id="esphome-port" type="number" min="1" max="65535" placeholder="6053"
            value={port} onChange={(e) => setPort(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="esphome-key">{t('esphome.encryptionKey')}</label>
          {prefill?.encrypted && <div className="esp-encryption-callout"><Lock size={16} aria-hidden="true" />{t('esphome.encryptionCallout')}</div>}
          <input id="esphome-key" type="password" autoComplete="off" spellCheck={false}
            placeholder={editing && device.key_set ? t('esphome.keepKey') : t('esphome.pasteKey')}
            value={key} onChange={(e) => setKey(e.target.value)} />
          <div className="camera-tile__sub" style={{ marginTop: 6 }}>
            {markedParts(t('esphome.keyHelp', { path: bold('api: encryption: key:') }), (value, key) => <code key={key}>{value}</code>)}
          </div>
        </div>
        {editing && device.key_set && (
          <label className="log-viewer__toggle" style={{ marginBottom: 12 }}>
            <input type="checkbox" checked={clearKey && !key.trim()} disabled={!!key.trim()}
              onChange={(e) => setClearKey(e.target.checked)} />
            {t('esphome.removeKey')}
          </label>
        )}
        <div className="field">
          <label htmlFor="esphome-child">{t('esphome.child')}</label>
          <select id="esphome-child" value={childId} onChange={(e) => setChildId(e.target.value)}>
            <option value="">{t('esphome.noChild')}</option>
            {childOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <div className="camera-tile__sub" style={{ marginTop: 6 }}>
            {childrenFailed ? t('esphome.childHelpFailed') : t('esphome.childHelp')}
          </div>
        </div>
        <label className="log-viewer__toggle" style={{ marginBottom: 12 }}>
          <Switch checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          {t('esphome.collect')}
        </label>
        {!editing && (
          <div style={{ marginBottom: 12 }}>
            <button type="button" className="btn btn-secondary btn-sm" style={{ width: 'auto' }}
              onClick={runTest} disabled={test === 'running'}>{t('esphome.testConnection')}</button>
            {test && <TestResult result={test} />}
          </div>
        )}
        <ModalActions>
          <button className="btn btn-secondary" type="button" onClick={onClose}>{t('esphome.cancel')}</button>
          <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? t('esphome.saving') : t('esphome.save')}</button>
        </ModalActions>
      </form>
    </Modal>
  );
}

function DeleteModal({ device, onClose, onDeleted }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function confirm() {
    setBusy(true);
    setError('');
    try {
      await api.del(`/esphome/devices/${device.id}`);
      onDeleted();
    } catch (err) {
      setError(fromServer(err.message));
      setBusy(false);
    }
  }
  return (
    <Modal title={t('esphome.deleteTitle')} placement="top" onClose={onClose} error={messageText(t, error)}>
      <p style={{ marginTop: 0 }}>
        {boldParts(t('esphome.deleteHelp', { name: device.name ?? '', warning: bold(t('esphome.deleteWarning')) }))}
      </p>
      <ModalActions>
        <button className="btn btn-secondary" type="button" data-autofocus onClick={onClose}>{t('esphome.cancel')}</button>
        <button className="btn btn-danger" type="button" disabled={busy} onClick={confirm}>
          {busy ? t('esphome.deleting') : t('esphome.deleteButton')}
        </button>
      </ModalActions>
    </Modal>
  );
}

// The export's size: "under 1 MB" is a phrase and the figure with its unit ("2.3 MB", French "2,3 Mo") is megabytesText (lib/numberWords.js).

// A CSV of one device's readings for up to 31 UTC days. The dates are UTC days on purpose (the file's own times are
// UTC, and nothing here may assume the timezone of whoever installed this); the last day is included. What the size
// guard does and why is in lib/esphomeUi.js.
function ExportModal({ device, onClose }) {
  const t = useT();
  const display = useDisplay();
  const [from, setFrom] = useState(dayString(Date.now() - 6 * 86400000)); // the last 7 days by default
  const [to, setTo] = useState(dayString(Date.now()));
  const [state, setState] = useState('idle'); // idle | busy | done
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const busyRef = useRef(false);
  const later = useLater();
  const range = exportRange(from, to, device.status?.entity_count, t);

  async function download() {
    if (busyRef.current) return; // a second tap while the file is being prepared
    if (!range.ok) { setError({ range: [from, to, device.status?.entity_count] }); return; }
    busyRef.current = true;
    setState('busy');
    setError('');
    let savingFile = false;
    try {
      const text = await api.getText(`/esphome/export?device=${device.id}&from=${range.from}&to=${range.to}`);
      savingFile = true;
      const result = await saveTextDownload(`esphome-${device.id}-${from}-to-${to}.csv`, text, 'text/csv');
      setMessage(Object.hasOwn(DOWNLOAD_COPY, result) ? { key: DOWNLOAD_COPY[result] } : fromServer(result));
      setState('done');
      // Stay disabled for a moment, so a slow save on a phone does not look like nothing happened.
      later(() => { setState('idle'); setMessage(''); busyRef.current = false; }, 4000);
    } catch (err) {
      setError(savingFile && Object.hasOwn(DOWNLOAD_COPY, err.message)
        ? { key: DOWNLOAD_COPY[err.message] }
        : err.message ? fromServer(err.message) : { key: tk('esphome.export.downloadFailed') });
      setState('idle');
      busyRef.current = false;
    }
  }

  return (
    <Modal title={t('esphome.export.title')} onClose={onClose} error={error?.range ? exportRange(...error.range, t).error : messageText(t, error)}>
      <div className="camera-tile__sub" style={{ marginBottom: 10 }}>
        {markedParts(t('esphome.export.help', { count: EXPORT_MAX_DAYS, column: bold('device') }), (value, key) => <code key={key}>{value}</code>)}
      </div>
      <div className="esphome-dates">
        <div className="field">
          <label htmlFor="esphome-from">{t('esphome.export.from')}</label>
          <input id="esphome-from" type="date" value={from} onChange={(e) => { setError(''); setFrom(e.target.value); }} />
        </div>
        <div className="field">
          <label htmlFor="esphome-to">{t('esphome.export.to')}</label>
          <input id="esphome-to" type="date" value={to} onChange={(e) => { setError(''); setTo(e.target.value); }} />
        </div>
      </div>
      {range.ok && (
        <div className="camera-tile__sub" style={{ marginBottom: 10 }}>
          {t('esphome.export.estimate', { count: range.days, size: megabytesText(range.bytes, t, display) })}
        </div>
      )}
      {!range.ok && <div className="camera-tile__sub" role="status" style={{ marginBottom: 10 }}>{range.error}</div>}
      {message && <div className="camera-tile__sub" role="status" style={{ marginBottom: 10 }}>{messageText(t, message)}</div>}
      <ModalActions>
        <button className="btn btn-secondary" type="button" onClick={onClose}>{t('esphome.close')}</button>
        <button className="btn btn-primary" type="button" data-autofocus
          disabled={state !== 'idle' || !range.ok} onClick={download}>
          {state === 'busy' ? t('esphome.export.preparing') : state === 'done' ? t('esphome.export.downloaded') : t('esphome.export.download')}
        </button>
      </ModalActions>
    </Modal>
  );
}

function RetentionCard({ flash }) {
  const t = useT();
  const [value, setValue] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get('/esphome/settings').then((r) => {
      setValue(String(r?.retention_days ?? RETENTION_DEFAULT_DAYS));
      setLoaded(true);
    }).catch(() => setLoadFailed(true));
  }, []);

  async function save(e) {
    e.preventDefault();
    if (!validRetention(value)) return setError({ key: tk('esphome.retention.invalid'), params: { min: RETENTION_MIN_DAYS, max: RETENTION_MAX_DAYS } });
    setBusy(true);
    setError('');
    try {
      await api.put('/esphome/settings', { retention_days: Number(value) });
      flash(tk('esphome.saved'));
    } catch (err) {
      setError(fromServer(err.message));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card esp-retention" onSubmit={save}>
      <h2 className="card-heading">{t('esphome.retention.heading')}</h2>
      <div className="camera-tile__sub" style={{ marginBottom: 10 }}>
        {t('esphome.retention.help')}
      </div>
      {loadFailed && <div className="error-banner" role="alert">{t('esphome.retention.loadFailed')}</div>}
      {error && <div className="error-banner" role="alert">{messageText(t, error)}</div>}
      <div className="field">
        <label htmlFor="esphome-retention">{t('esphome.retention.days', { min: RETENTION_MIN_DAYS, max: RETENTION_MAX_DAYS, default: RETENTION_DEFAULT_DAYS })}</label>
        <input id="esphome-retention" type="number" min={RETENTION_MIN_DAYS} max={RETENTION_MAX_DAYS} step="1"
          value={value} disabled={!loaded} onChange={(e) => setValue(e.target.value)} />
      </div>
      <button className="btn btn-primary" type="submit" disabled={!loaded || busy}>{busy ? t('esphome.saving') : t('esphome.save')}</button>
    </form>
  );
}
