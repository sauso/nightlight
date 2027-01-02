import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { BellOff, ChevronRight, CloudSun } from 'lucide-react';
import { api } from '../lib/api.js';
import { SettingsContext } from '../lib/SettingsContext.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { useHomeTime } from '../lib/useHomeTime.js';
import { tk } from '../lib/i18n.js';
import { fromServer, messageText } from '../lib/i18nParts.jsx';
import { loadState } from '../lib/loadState.js';
import { toLocalHhmm } from '../lib/reviewConfirm.js';
import { durationText } from '../lib/timeWords.js';
import LoadFailed from './LoadFailed.jsx';
import Modal from './Modal.jsx';
import ModalActions from './ModalActions.jsx';

// Naps a person logs by hand (#1412), on the child's page. Anyone signed in may use all of it; the rules (no overlap, at
// most 12 hours, not in the future) are the server's, backend/src/lib/naps.js, and its refusals are shown as they come.
//
// The page keys this card by child, so an answer that arrives late for one child lands on a card that is gone.
//
// Times are typed and sent as wall-clock text in the HOME timezone ('YYYY-MM-DDTHH:MM', exactly what a datetime-local
// input holds) and the server converts them: the phone's own zone is never used. Until the real timezone has arrived the
// card shows no time at all, because SettingsContext starts with a placeholder 'UTC' that looks like a real one.

const PREVIEW_COUNT = 3;
// Another person can start or end the nap, and a running nap can stop letting cry alerts through (bedtime, 6 hours).
const POLL_MS = 60_000;
// Start and End are the same spot on the screen: without a pause, the second tap of a double tap on Start would end the nap.
const DOUBLE_TAP_MS = 600;
const DAY = { weekday: 'short', day: 'numeric', month: 'short' };

// Why no cry alert can arrive, by the server's `soundAlerts`. 'on' has none, and a state this version does not know says nothing.
const NO_ALERT = {
  off: tk('naps.noAlert.off'),
  no_camera: tk('naps.noAlert.noCamera'),
  outside_hours: tk('naps.noAlert.outsideHours'),
  silenced: tk('naps.noAlert.silenced'),
};

const instant = (utc) => new Date(`${utc.replace(' ', 'T')}Z`);
// Counted between the minutes on screen, so "1:05 pm – 2:10 pm" is always 1h 5m whatever the seconds were.
const napMinutes = (nap) => Math.floor(instant(nap.ended_at) / 60_000) - Math.floor(instant(nap.started_at) / 60_000);
const codeOf = (err) => err?.data?.code;

export default function NapCard({ childId }) {
  const t = useT();
  const home = useHomeTime();
  const settings = useContext(SettingsContext);
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [message, setMessage] = useState(''); // why the last Start or End did nothing
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(null); // { kind: 'add' | 'end' | 'edit' | 'delete', nap, tooLong }
  const [dialogError, setDialogError] = useState('');
  const [showAll, setShowAll] = useState(false);
  const url = `/children/${childId}/naps`;

  // The newest request wins: a poll sent before a tap must not put the old state back after it.
  const latest = useRef(0);
  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const got = await api.get(url);
      if (mine !== latest.current) return;
      setData({ ...got, running: got?.running ?? null, naps: Array.isArray(got?.naps) ? got.naps : [] });
      setLoadError(null);
    } catch (err) {
      if (mine === latest.current) setLoadError(err);
    }
  }, [url]);

  useEffect(() => { load(); }, [load]);
  // Restarted by each new message, so a message stays up for one whole interval.
  useEffect(() => {
    const poll = setInterval(() => { setMessage(''); load(); }, POLL_MS);
    return () => clearInterval(poll);
  }, [load, message]);

  const running = data?.running ?? null;
  const naps = data?.naps ?? [];

  // Start and End. Refused or not, the card is read again: the usual refusal is that another person got there first.
  async function press(request) {
    setBusy(true);
    setMessage('');
    const pause = new Promise((resolve) => { setTimeout(resolve, DOUBLE_TAP_MS); });
    try {
      await request();
    } catch (err) {
      // Nobody ended it, and "now" is too late to be true: ask when it really ended.
      if (codeOf(err) === 'nap.too_long' && running) {
        setBusy(false);
        open({ kind: 'end', nap: running, tooLong: true });
        return;
      }
      setMessage(fromServer(err.message));
    }
    await Promise.all([load(), pause]);
    setBusy(false);
  }

  async function submit(request) {
    setBusy(true);
    setDialogError('');
    try {
      await request();
      setDialog(null);
    } catch (err) {
      const gone = err.status === 404;
      if (gone || codeOf(err) === 'nap.already_ended') {
        // Someone else deleted or ended this nap, so there is nothing left to do in the dialog. A nap that is gone when
        // you delete it is what you asked for.
        setDialog(null);
        if (!(gone && dialog.kind === 'delete')) setMessage(fromServer(err.message));
      } else setDialogError(err.message);
    }
    await load();
    setBusy(false);
  }

  function open(next) {
    setDialogError('');
    setDialog(next);
  }
  const close = () => { if (!busy) setDialog(null); };
  const save = (times) => submit(() => {
    if (dialog.kind === 'add') return api.post(url, times);
    // Not PATCH: ending a nap someone else has just ended must be refused, not move their time.
    if (dialog.kind === 'end') return api.post(`${url}/${dialog.nap.id}/end`, times);
    return api.patch(`${url}/${dialog.nap.id}`, times);
  });

  const zoneReady = settings?.loaded === true;
  const zoneFailed = Boolean(settings) && !settings.loaded && !settings.loading;
  const state = loadState({ loaded: data !== null, error: loadError, count: naps.length + (running ? 1 : 0) });
  const shownState = zoneFailed ? 'error' : !zoneReady ? 'loading' : state;
  const retry = () => { if (!zoneReady) settings?.refresh(); load(); };

  // Today is the time alone, an earlier day carries its day, as on the cards beside this one.
  const dayOf = (d) => (home.dayKey(d) === home.todayKey() ? t('naps.today') : home.day(d, DAY));
  const sinceText = (d) => (home.dayKey(d) === home.todayKey() ? home.time(d) : `${home.day(d, DAY)}, ${home.time(d)}`);

  function renderBody() {
    const today = naps.filter((nap) => home.dayKey(instant(nap.started_at)) === home.todayKey());
    const shown = showAll ? naps : naps.slice(0, PREVIEW_COUNT);
    const canHold = data.soundAlerts === 'on' && data.soundCanBeHeld === true;
    const warning = NO_ALERT[data.soundAlerts] ?? (canHold ? tk('naps.canBeHeld') : null);
    return (
      <>
        <div className="alert-list__body nap-card__body">
          {running && <p className="nap-card__since">{t('naps.since', { time: sinceText(instant(running.started_at)) })}</p>}
          {running && warning && (
            <p className="nap-card__warning"><BellOff size={16} aria-hidden="true" /><span>{t(warning)}</span></p>
          )}
          {running ? (
            <>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => press(() => api.post(`${url}/${running.id}/end`))}>{t('naps.end')}</button>
              <div className="nap-card__actions">
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => open({ kind: 'end', nap: running })}>{t('naps.endedEarlier')}</button>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => open({ kind: 'edit', nap: running })}>{t('naps.edit')}</button>
              </div>
            </>
          ) : (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => press(() => api.post(url))}>{t('naps.start')}</button>
          )}
          {naps.length === 0 && <p className="nap-card__note">{t('naps.none')}</p>}
          {today.length > 0 && (
            <p className="nap-card__note">{t('naps.todayTotal', { duration: durationText(t, today.reduce((sum, nap) => sum + napMinutes(nap), 0)) })}</p>
          )}
        </div>
        {shown.map((nap) => {
          const start = instant(nap.started_at);
          const range = t('naps.range', { start: home.time(start), end: home.time(instant(nap.ended_at)) });
          const meta = t('naps.meta', { day: dayOf(start), duration: durationText(t, napMinutes(nap)) });
          return (
            <button key={nap.id} type="button" className="alert-item alert-item--btn" disabled={busy}
              aria-label={t('naps.editRow', { range, meta })} onClick={() => open({ kind: 'edit', nap })}>
              <span className="alert-item__body">
                <span className="alert-item__name">{range}</span>
                <span className="alert-item__meta">{meta}</span>
              </span>
              <ChevronRight size={18} className="alert-item__chev" aria-hidden="true" />
            </button>
          );
        })}
        {naps.length > PREVIEW_COUNT && (
          <button type="button" className="alert-list__more" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
            {showAll ? t('naps.showFewer') : t('naps.showAll')}
          </button>
        )}
        <button type="button" className="alert-list__more" disabled={busy} onClick={() => open({ kind: 'add' })}>{t('naps.addPast')}</button>
      </>
    );
  }

  const failed = (stale) => <LoadFailed whatKey={tk('naps.noun')} error={loadError} onRetry={retry} stale={stale} />;
  return (
    <>
      <div className="card alert-list nap-card">
        <div className="card-title alert-list__title"><CloudSun size={16} aria-hidden="true" /><span>{t('naps.title')}</span></div>
        {(message || shownState === 'stale') && (
          <div className="nap-card__banner">
            {shownState === 'stale' && failed(true)}
            {message && <div className="error-banner" role="alert">{messageText(t, message)}</div>}
          </div>
        )}
        {shownState === 'loading' && <div className="alert-list__body camera-tile__sub">{t('childDetail.loading')}</div>}
        {shownState === 'error' && <div className="alert-list__body">{failed(false)}</div>}
        {['ready', 'stale', 'empty'].includes(shownState) && renderBody()}
      </div>

      {dialog?.kind === 'delete' && (
        <Modal title={t('naps.delete.title')} error={dialogError} onClose={close}>
          <p>{t('naps.delete.text')}</p>
          <ModalActions>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{t('naps.cancel')}</button>
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => submit(() => api.del(`${url}/${dialog.nap.id}`))}>{t('naps.delete.button')}</button>
          </ModalActions>
        </Modal>
      )}
      {dialog && dialog.kind !== 'delete' && (
        <NapForm key={`${dialog.kind}-${dialog.nap?.id}`} {...dialog} home={home} busy={busy} error={dialogError} sinceText={sinceText}
          onClose={close} onSave={save} onDelete={() => open({ kind: 'delete', nap: dialog.nap })} />
      )}
    </>
  );
}

const TITLES = { add: tk('naps.addPast'), end: tk('naps.endTitle'), edit: tk('naps.editTitle') };

// One form for the three ways to give a time. It asks for: both times (a past nap), the end (a nap that ended earlier), the
// start (editing a running nap, which is ended with End), or both (editing a finished one).
function NapForm({ kind, nap, tooLong = false, home, busy, error, sinceText, onClose, onSave, onDelete }) {
  const t = useT();
  const [initial] = useState(() => {
    const wall = (utc) => `${home.dayKey(instant(utc))}T${toLocalHhmm(utc, home.zone)}`;
    if (kind === 'add') return { start: '', end: '' };
    // The start is a safe thing to prefill the end with: the right day, and never a valid end if it is left as it is.
    if (kind === 'end') return { end: wall(nap.started_at) };
    return nap.ended_at ? { start: wall(nap.started_at), end: wall(nap.ended_at) } : { start: wall(nap.started_at) };
  });
  const [typed, setTyped] = useState(initial);
  // ⚠️ ONLY WHAT WAS CHANGED IS SENT. When the clocks go back an hour happens twice, and its typed form means the earlier one:
  // sending back a time nobody touched could move it an hour. It also leaves alone a time another person has just corrected.
  const changed = Object.fromEntries(Object.entries(typed).filter(([field, value]) => value !== initial[field]));
  const canSave = !busy && Object.values(typed).every(Boolean) && Object.keys(changed).length > 0;

  const field = (name, label) => name in typed && (
    <div className="field nap-form__field">
      <label htmlFor={`nap-${name}`}>{label}</label>
      <input id={`nap-${name}`} type="datetime-local" value={typed[name]} disabled={busy}
        onChange={(e) => setTyped((now) => ({ ...now, [name]: e.target.value }))} />
    </div>
  );
  return (
    <Modal title={t(TITLES[kind])} error={error} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (canSave) onSave(changed); }}>
        {kind === 'end' && (
          <p className="nap-card__note">{t(tooLong ? tk('naps.endTooLong') : tk('naps.endNote'), { time: sinceText(instant(nap.started_at)) })}</p>
        )}
        {field('start', t('naps.field.start'))}
        {field('end', t('naps.field.end'))}
        {home.differs && <p className="nap-card__note">{t('naps.zoneNote', { zone: home.zone })}</p>}
        {kind === 'add' && <p className="nap-card__note">{t('naps.addNote')}</p>}
        <ModalActions>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>{t('naps.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={!canSave}>{t('naps.save')}</button>
        </ModalActions>
        {kind === 'edit' && (
          <button type="button" className="btn btn-danger nap-form__delete" disabled={busy} onClick={onDelete}>{t('naps.delete.open')}</button>
        )}
      </form>
    </Modal>
  );
}
