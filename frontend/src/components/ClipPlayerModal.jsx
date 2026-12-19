import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { useHomeTime } from '../lib/useHomeTime.js';
import MediaPlayerModal from './MediaPlayerModal.jsx';
import ModalActions from './ModalActions.jsx';
import { useAuth } from '../lib/AuthContext.jsx';
import { ProtectButton, ProtectedBadge, ProtectionNote } from './ClipProtection.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { secondsText } from '../lib/timeWords.js';
import { tk } from '../lib/i18n.js';
import { fromServer, messageText } from '../lib/i18nParts.jsx';

// Words (#1282, phase 2e): `clipPlayer.*` (the delete controls and their failures) and `clip.type.*` (the type in the title). What
// stays English on purpose: MediaPlayerModal's own buttons, ProtectButton and ProtectionNote's line (shared parts: phase 2g), the
// camera's name. (The date, time and length beside the title follow the language since phases 3a and 3b.) The two failures are kept in state as a KEY or { text }
// (the server's reason), resolved where they are drawn, so a language that arrives late reaches them.
//
// The in-app clip player: a detection event's recorded clip, with download and (optional) delete.
// Extracted from AlertList so the Recent-activity feed, each child's detail screen, AND the sleep
// wake↔alert correlation all open the exact same player. The player chrome itself lives in
// MediaPlayerModal, shared with the nightly timelapse. `ev` is a detection event row (id, camera_name,
// type, snapshot, created_at, clip_duration_s). Pass onDeleted to enable the delete action (the caller
// refreshes its own data); omit it for contexts like the sleep view, where the clips belong
// to the alert feed and shouldn't be torn out from under a sleep timeline. The protect control is
// admin-only even where deletion is unavailable (#932).
// Keys, because this is module-level data; a type this build does not know is shown as it came.
const TYPE_LABEL = { motion: tk('clip.type.motion'), sound: tk('clip.type.sound') };
const parseUtc = (s) => new Date(String(s).replace(' ', 'T') + 'Z');

// The message for a failed delete, as a KEY or { text } (a message kept in state, not a finished sentence). A 403 or 409 carries the
// server's own reason (permission, read-only demo, or a clip protected by another admin) and retrying cannot change it, so show that
// reason as it came. Any other failure may be transient, so it keeps the retry wording: `fallbackKey` is that wording's key (the
// caller's own, because the failed-recording dialog words a retry differently from the player). Shared with RecordingsCard, whose
// deletes fail the same way. It used to take and return a finished English sentence.
export function deleteFailureText(err, fallbackKey) {
  return (err?.status === 403 || err?.status === 409) && err.message ? { text: err.message } : { key: fallbackKey };
}

export default function ClipPlayerModal({ ev, onClose, onDeleted, onProtectedChange }) {
  const t = useT();
  const [del, setDel] = useState(''); // '' | 'confirm' | 'deleting' | 'error'
  const [delError, setDelError] = useState('');
  const [isProtected, setProtected] = useState(!!ev.protected);
  const [protectBusy, setProtectBusy] = useState(false);
  const [protectError, setProtectError] = useState('');
  const { user } = useAuth() || {};
  const isAdmin = user?.role === 'admin';
  // When the clip was captured, in HOME time (zone label when this device is elsewhere) — #561.
  const home = useHomeTime();

  function close() {
    setDel('');
    onClose?.();
  }

  // Delete the open clip (video only — the alert + snapshot stay). In-app confirm, never a browser one.
  async function deleteClipNow() {
    if (isProtected) return;
    setDel('deleting');
    try {
      await api.del(`/cameras/alerts/${ev.id}/clip`);
      close();
      onDeleted?.();
    } catch (err) {
      if (err?.status === 409) {
        // Another admin protected the clip after this player opened. Adopt the server's state so
        // the still-open confirmation cannot offer another destructive attempt (#932).
        setProtected(true);
        setProtectError(fromServer(err.message));
        setDel('');
        onProtectedChange?.(ev.id, true);
        return;
      }
      setDelError(deleteFailureText(err, tk('clipPlayer.error.delete')));
      setDel('error');
    }
  }

  async function toggleProtection() {
    if (protectBusy || !isAdmin) return;
    setProtectBusy(true);
    setProtectError('');
    try {
      const next = !isProtected;
      await api.put(`/cameras/alerts/${ev.id}/protected`, { protected: next });
      setProtected(next);
      setDel('');
      onProtectedChange?.(ev.id, next);
    } catch (err) {
      setProtectError(fromServer(err?.message) || { key: tk('clipPlayer.error.protect') });
    } finally {
      setProtectBusy(false);
    }
  }

  const confirming = del === 'confirm' || del === 'deleting' || del === 'error';

  return (
    <MediaPlayerModal
      title={`${ev.camera_name} · ${Object.hasOwn(TYPE_LABEL, ev.type) ? t(TYPE_LABEL[ev.type]) : ev.type}`}
      videoPath={`/cameras/alerts/${ev.id}/clip`}
      posterPath={ev.snapshot ? `/cameras/alerts/${ev.id}/snapshot` : null}
      filename={`${ev.camera_name}-${ev.id}.mp4`}
      meta={<>{home.dateTime(parseUtc(ev.created_at))}{ev.clip_duration_s ? ` · ${secondsText(t, ev.clip_duration_s)}` : ''}{!isAdmin && isProtected && <> · <ProtectedBadge /></>}</>}
      afterMeta={<ProtectionNote protected={isProtected} error={messageText(t, protectError)} />}
      onClose={close}
      headerAction={
        (isAdmin || onDeleted) ? <span className="clip-player__actions">
          {isAdmin && <ProtectButton protected={isProtected} busy={protectBusy} onClick={toggleProtection} />}
          {onDeleted && <button type="button" className="icon-btn icon-btn--danger" aria-label={t('clipPlayer.delete')}
            title={isProtected ? t('clipPlayer.unprotectToDelete') : t('clipPlayer.delete')}
            onClick={() => setDel('confirm')} disabled={isProtected || del === 'deleting'}>
            <Trash2 size={17} aria-hidden="true" />
          </button>}
        </span> : null
      }
      footer={
        confirming ? (
          <div className="clip-confirm">
            <span>{del === 'error' ? messageText(t, delError) : t('clipPlayer.confirm')}</span>
            <ModalActions>
              <button type="button" className="btn btn-secondary" onClick={() => setDel('')} disabled={del === 'deleting'}>{t('clipPlayer.cancel')}</button>
              <button type="button" className="btn btn-danger" onClick={deleteClipNow} disabled={isProtected || del === 'deleting'}>
                {del === 'deleting' ? t('clipPlayer.deleting') : t('clipPlayer.deleteButton')}
              </button>
            </ModalActions>
          </div>
        ) : null
      }
    />
  );
}
