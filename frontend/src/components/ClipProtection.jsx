import { Lock, LockOpen } from 'lucide-react';
import { useT } from '../lib/I18nContext.jsx';

export function ProtectedBadge() {
  const t = useT();
  // The one word is the badge's text, its accessible name and its tooltip, as it was.
  const word = t('protected.badge');
  return <span className="clip-protected-badge" aria-label={word} title={word}><Lock size={12} aria-hidden="true" />{word}</span>;
}

export function ProtectionNote({ protected: isProtected, error }) {
  const t = useT();
  return <>
    {isProtected && <div className="clip-protection-note">{t('protection.note')}</div>}
    {error && <div className="error-banner" role="alert">{error}</div>}
  </>;
}

export function ProtectButton({ protected: isProtected, busy, onClick }) {
  const t = useT();
  const label = isProtected ? t('protection.unprotect') : t('protection.protect');
  const Icon = isProtected ? LockOpen : Lock;
  return <button type="button" className="icon-btn" aria-label={label} title={label}
    aria-pressed={!!isProtected} disabled={busy} onClick={onClick}><Icon size={17} aria-hidden="true" /></button>;
}
