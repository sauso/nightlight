import { Lock, LockOpen } from 'lucide-react';
import { useT } from '../lib/I18nContext.jsx';

// Phase 2d-2 (#1282): only the BADGE reads from the word files (`protected.badge`), because it is drawn on the sleep, alert and clip
// screens alike. LEFT ENGLISH on purpose: the note and the protect button below are used only by the two clip viewers
// (ClipPlayerModal, WakeClipPlayerModal: phase 2g), which move them with the rest of their chrome.
export const PROTECTED_NOTE = 'Protected: kept until you unprotect it. Unprotecting a clip older than your Keep clips for setting lets the next cleanup remove it.';

export function ProtectedBadge() {
  const t = useT();
  // The one word is the badge's text, its accessible name and its tooltip, as it was.
  const word = t('protected.badge');
  return <span className="clip-protected-badge" aria-label={word} title={word}><Lock size={12} aria-hidden="true" />{word}</span>;
}

export function ProtectionNote({ protected: isProtected, error }) {
  return <>
    {isProtected && <div className="clip-protection-note">{PROTECTED_NOTE}</div>}
    {error && <div className="error-banner" role="alert">{error}</div>}
  </>;
}

export function ProtectButton({ protected: isProtected, busy, onClick }) {
  const label = isProtected ? 'Unprotect this clip' : 'Protect this clip';
  const Icon = isProtected ? LockOpen : Lock;
  return <button type="button" className="icon-btn" aria-label={label} title={label}
    aria-pressed={!!isProtected} disabled={busy} onClick={onClick}><Icon size={17} aria-hidden="true" /></button>;
}
