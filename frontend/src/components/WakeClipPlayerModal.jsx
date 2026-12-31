import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/AuthContext.jsx';
import MediaPlayerModal from './MediaPlayerModal.jsx';
import { ProtectButton, ProtectedBadge, ProtectionNote } from './ClipProtection.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { secondsText } from '../lib/timeWords.js';
import { tk } from '../lib/i18n.js';
import { messageText, fromServer } from '../lib/i18nParts.jsx';

export default function WakeClipPlayerModal({ clip, title, onClose, onProtectedChange }) {
  const t = useT();
  const { user } = useAuth() || {};
  const isAdmin = user?.role === 'admin';
  const [isProtected, setProtected] = useState(!!clip.protected);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function toggleProtection() {
    if (busy || !isAdmin) return;
    setBusy(true);
    setError('');
    try {
      const next = !isProtected;
      await api.put(`/recordings/${clip.id}/protected`, { protected: next });
      setProtected(next);
      onProtectedChange?.(clip.id, next);
    } catch (err) {
      setError(err?.message ? fromServer(err.message) : { key: tk('wakeClip.protectionFailed') });
    } finally {
      setBusy(false);
    }
  }

  return <MediaPlayerModal
    title={title || t('wakeClip.title', { name: clip.child_name || clip.camera_name || '' })}
    videoPath={`/recordings/${clip.id}/video`}
    posterPath={`/recordings/${clip.id}/thumb`}
    filename={`wake-${clip.id}.mp4`}
    meta={<>{clip.duration_s ? t('wakeClip.recordedDuration', { duration: secondsText(t, clip.duration_s) }) : t('wakeClip.recordedAutomatically')}{!isAdmin && isProtected && <> · <ProtectedBadge /></>}</>}
    afterMeta={<ProtectionNote protected={isProtected} error={messageText(t, error)} />}
    headerAction={isAdmin ? <span className="clip-player__actions"><ProtectButton protected={isProtected} busy={busy} onClick={toggleProtection} /></span> : null}
    onClose={onClose}
  />;
}
