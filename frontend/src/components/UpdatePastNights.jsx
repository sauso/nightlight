import { useEffect, useState } from 'react';
import { useAuth } from '../lib/AuthContext.jsx';
import { api, SLOW_REQUEST_TIMEOUT_MS } from '../lib/api.js';
import { useHomeTime } from '../lib/useHomeTime.js';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';
import { durationText } from '../lib/timeWords.js';
import { fromServer, messageText } from '../lib/i18nParts.jsx';
import Modal from './Modal.jsx';
import ModalActions from './ModalActions.jsx';

// Words (#1282, phase 2d-2): every phrase of this card and its two dialogs reads from the word files (`updatePast.*`). A message held
// in state is a KEY (or `{ text }` for what the server said, English until phase 4), resolved where it is drawn, so a language that
// arrives while the dialog is open still reaches it. LEFT ENGLISH on purpose: every count's digits (formatting: phase 3c), a child's name (data), and a skip reason this build does not know (the
// server's own key, shown as it came).
const reasons = {
  tracking_off: tk('updatePast.reason.trackingOff'),
  no_saved_settings: tk('updatePast.reason.noSavedSettings'),
  has_review: tk('updatePast.reason.hasReview'),
  owned_by_nightly_job: tk('updatePast.reason.ownedByNightlyJob'),
  partial_data: tk('updatePast.reason.partialData'),
  reviewed: tk('updatePast.reason.reviewed'),
  stored_camera_missing: tk('updatePast.reason.storedCameraMissing'),
  would_downgrade: tk('updatePast.reason.wouldDowngrade'),
  would_blank_notified_wake: tk('updatePast.reason.wouldBlankNotifiedWake'),
  would_become_empty: tk('updatePast.reason.wouldBecomeEmpty'),
  error: tk('updatePast.reason.error'),
};

function fmtDur(min, t) {
  if (min == null) return '—';
  return durationText(t, min);
}
// One night's figures as one phrase; each figure is already formatted (a duration, a count, a time), so the phrase only orders them.
function summary(row, fmtTime, t) {
  return t('updatePast.summary', { asleep: fmtDur(row.asleep_minutes, t), wakes: row.wake_count ?? '—', onset: fmtTime(row.onset_at), wake: fmtTime(row.wake_at) });
}

export default function UpdatePastNights() {
  const t = useT();
  const { user } = useAuth();
  const homeTime = useHomeTime();
  const fmtTime = (utc) => utc ? homeTime.time(new Date(`${utc.replace(' ', 'T')}Z`)) : '—';
  const [latest, setLatest] = useState(null);
  const [report, setReport] = useState(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // A message is a key ({ key }) or the server's text ({ text }), never a finished sentence: see messageText.
  const [error, setError] = useState('');
  // What the undo did, as the two numbers (nights restored, nights left as they are), not as a sentence: the words are put
  // together where they are drawn.
  const [notice, setNotice] = useState(null);
  const [done, setDone] = useState(false);
  const [confirmUndo, setConfirmUndo] = useState(false);

  useEffect(() => {
    if (user?.role !== 'admin') return;
    let alive = true;
    api.get('/settings/sleep-rewrite').then((data) => { if (alive) setLatest(data); }).catch(() => {});
    return () => { alive = false; };
  }, [user?.role]);

  if (user?.role !== 'admin') return null;

  async function check() {
    setBusy(true);
    setError('');
    setNotice(null);
    setReport(null);
    setDone(false);
    setOpen(true);
    try {
      setReport(await api.post('/settings/sleep-rewrite', { apply: false }, { timeoutMs: SLOW_REQUEST_TIMEOUT_MS }));
    } catch (e) { setError(fromServer(e.message)); }
    finally { setBusy(false); }
  }

  async function update() {
    setBusy(true);
    setError('');
    try {
      const result = await api.post('/settings/sleep-rewrite', { apply: true, expect: report.preview },
        { timeoutMs: SLOW_REQUEST_TIMEOUT_MS });
      setReport(result);
      setLatest(await api.get('/settings/sleep-rewrite'));
      setDone(true);
    } catch (e) {
      // The server names this refusal by `reason` (the message itself is translated now, so its English words cannot be matched); the
      // message match stays for a server that has not been updated yet.
      const changed = e.data?.reason === 'changed_since_preview' || e.message.includes('changed since');
      setError(changed ? { key: tk('updatePast.error.changed') } : fromServer(e.message));
      setReport(null);
    } finally { setBusy(false); }
  }

  async function undo() {
    setBusy(true);
    setError('');
    try {
      const result = await api.post('/settings/sleep-rewrite/undo', { batch_id: latest.batch_id },
        { timeoutMs: SLOW_REQUEST_TIMEOUT_MS });
      setLatest(await api.get('/settings/sleep-rewrite'));
      setReport(null);
      setDone(false);
      setOpen(true);
      const left = Object.values(result.skipped).reduce((sum, count) => sum + count, 0);
      setNotice({ restored: result.restored, left });
    } catch (e) { setOpen(true); setError(fromServer(e.message)); }
    finally { setConfirmUndo(false); setBusy(false); }
  }

  // "N nights were left as they are." as ONE plural phrase (the count is inside the sentence, so a language can inflect both).
  const leftAsIs = (count) => t('updatePast.leftAsIs', { count });

  return <>
    <section className="card">
      <h2 className="card-heading">{t('updatePast.title')}</h2>
      {/* The same description style and stacked full-width buttons as the cards beside it (Automatic clips, Wake clips):
          a bare <p> read as body text at twice the size, and the buttons had no gap between them (2026-11-24). */}
      <div className="camera-tile__sub" style={{ marginBottom: 12 }}>
        {t('updatePast.intro')}
      </div>
      <div className="form-actions" style={{ marginTop: 0 }}>
        <button type="button" className="btn btn-secondary" onClick={check} disabled={busy}>{t('updatePast.check')}</button>
        {latest?.undoable && <button type="button" className="btn btn-secondary" onClick={() => setConfirmUndo(true)} disabled={busy}>{t('updatePast.undoThese')}</button>}
      </div>
      {latest && !latest.undoable && (
        <div className="camera-tile__sub" role="status" style={{ marginTop: 12 }}>
          {t('updatePast.cannotUndo')}{latest.left ? ` ${leftAsIs(latest.left)}` : ''}
        </div>
      )}
    </section>
    {open && <Modal title={t('updatePast.title')} onClose={() => setOpen(false)} error={messageText(t, error)}>
      {notice && <p role="status">{t('updatePast.restored', { count: notice.restored ?? 0 })}{notice.left ? ` ${leftAsIs(notice.left)}` : ''}</p>}
      <p>{t('updatePast.neverTouched')}</p>
      {busy && <p>{t('updatePast.checking')}</p>}
      {report && <>
        <p>{done ? t('updatePast.updated', { count: report.changed ?? 0 }) : t('updatePast.wouldChange', { count: report.changed ?? 0 })}</p>
        {report.children.map((child) => <div key={child.child_id}>
          <h3>{child.name}</h3>
          {child.changed.map((night) => <p key={night.night_date}>
            {t(night.figures_changed ? tk('updatePast.night.figures') : tk('updatePast.night.facts'), {
              day: homeTime.dayLabel(night.night_date), before: summary(night.before, fmtTime, t), after: summary(night.after, fmtTime, t),
            })}
          </p>)}
          {/* `?? ''` on the two counts: a number the server did not send reads as nothing (as the bare placeholder always did), not as a literal {number}. */}
          <p>{t('updatePast.unchanged', { number: child.unchanged ?? '' })}</p>
          {Object.entries(child.skipped).map(([reason, skipped]) => <p key={reason}>{t('updatePast.skipped', { reason: Object.hasOwn(reasons, reason) ? t(reasons[reason]) : reason, number: skipped ?? '' })}</p>)}
        </div>)}
        {!done && <ModalActions><button type="button" className="btn btn-primary" onClick={update} disabled={busy || !report.changed}>
          {t('updatePast.update', { count: report.changed ?? 0 })}
        </button></ModalActions>}
      </>}
    </Modal>}
    {confirmUndo && <Modal title={t('updatePast.undoTitle')} onClose={() => setConfirmUndo(false)}>
      <p>{t('updatePast.undoBody')}</p>
      <ModalActions>
        <button type="button" className="btn btn-secondary" onClick={() => setConfirmUndo(false)} disabled={busy}>{t('updatePast.cancel')}</button>
        <button type="button" className="btn btn-danger" onClick={undo} disabled={busy}>{t('updatePast.undo')}</button>
      </ModalActions>
    </Modal>}
  </>;
}
