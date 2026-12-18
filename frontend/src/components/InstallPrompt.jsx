import { useEffect, useState } from 'react';
import { isNativeApp } from '../lib/nativeBridge.js';
import { useDemoStatus } from '../lib/demoStatus.js';
import { useT } from '../lib/I18nContext.jsx';
import { bold, boldParts } from '../lib/i18nParts.jsx';

const DISMISS_KEY = 'nightlight_install_dismissed';

function isStandalone() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function isIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;
}

export default function InstallPrompt() {
  const t = useT(); // first hook: the early returns below must not change which hooks run
  const demo = useDemoStatus();
  const [deferredEvent, setDeferredEvent] = useState(null);
  const [showIOSInstructions, setShowIOSInstructions] = useState(false);
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) === '1');

  useEffect(() => {
    // Never inside the native Capacitor app - you're already "installed" there, and
    // Capacitor's WebView doesn't report display-mode: standalone, so isStandalone()
    // wouldn't catch it.
    // ⚠️ Deliberately does NOT wait for the demo status. The browser fires `beforeinstallprompt` once per
    // page load and may do so before /auth/status has answered; a listener attached only after the
    // status resolves could miss it and silently remove the install prompt from every normal install.
    // So listen exactly as before and gate only what is RENDERED. In the demo this also means the event
    // is still intercepted (preventDefault), which suppresses the browser's own install mini-bar.
    if (isNativeApp() || isStandalone() || dismissed) return;

    function handleBeforeInstall(e) {
      e.preventDefault();
      setDeferredEvent(e);
    }
    function handleInstalled() {
      setDeferredEvent(null);
      dismiss();
    }
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);

    // Chrome/Android fire beforeinstallprompt themselves. iOS Safari never does —
    // there's no programmatic install API there, so show static instructions instead.
    if (isIOS()) setShowIOSInstructions(true);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, [dismissed]);

  function dismiss() {
    localStorage.setItem(DISMISS_KEY, '1');
    setDismissed(true);
  }

  async function handleInstallClick() {
    if (!deferredEvent) return;
    deferredEvent.prompt();
    await deferredEvent.userChoice;
    setDeferredEvent(null);
    dismiss();
  }

  if (demo !== null || isNativeApp() || dismissed || isStandalone()) return null;
  if (!deferredEvent && !showIOSInstructions) return null;

  return (
    <div className="install-banner">
      {deferredEvent ? (
        <>
          <span>{t('install.prompt')}</span>
          <button className="install-banner__btn" onClick={handleInstallClick}>{t('install.install')}</button>
        </>
      ) : (
        // The two bold names are values inside ONE sentence (boldParts): "Share" and "Add to Home Screen" are iOS's own labels, so
        // each language writes them as its Safari does.
        <span>
          {boldParts(t('install.ios', { share: bold(t('install.iosShare')), add: bold(t('install.iosAdd')) }))}
        </span>
      )}
      <button className="install-banner__close" onClick={dismiss} aria-label={t('install.dismiss')}>✕</button>
    </div>
  );
}
