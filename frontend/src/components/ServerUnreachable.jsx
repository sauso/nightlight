import { useSettings } from '../lib/SettingsContext.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { isTailnetHost } from '../lib/tailnetHost.js';
import ChangeServerLink from './ChangeServerLink.jsx';
import Logo from './Logo.jsx';

// Shown instead of the sign-in form when startup cannot reach the server (#382). Sign-in is only right
// when the server ANSWERED and said this device is not signed in (a 401): showing the form to someone
// whose server is merely down invites a password retype that cannot work and reads as "my login broke".
// Retrying itself is the caller's (useAutoRetry plus this button); this is only the calm face of it.
// `hostname` is a prop only so a test can say which address the page was opened at (jsdom will not let a test change
// window.location); every real caller leaves it out.
//
// Words (#1282, phase 1b). KNOWN LIMIT: this screen exists because the server did not answer, and a language other than
// English is a word file fetched FROM that server (lib/i18n.js, loadMessages). On a cold start with no answer yet, nothing
// but English is in hand, so it reads English; once a language has loaded on this device (a visit that reached the server),
// the words are already in memory for the rest of the session. The two hints are two WHOLE sentences, not a shared sentence
// with a swapped clause, so a translator can word each in full.
export default function ServerUnreachable({ onRetry, retrying, hostname = window.location.hostname }) {
  const t = useT(); // first hook: nothing above it can return early
  const { settings } = useSettings();
  return (
    <div className="auth-screen">
      <div className="auth-card">
        <Logo size={84} glow className="auth-icon" />
        <h1>{settings.app_name}</h1>
        <p className="tagline" role="status">
          {/* `?? ''`: JSX prints nothing for a missing name, but a missing t() parameter is left as "{appName}" on screen. */}
          {t('unreachable.cantReach', { appName: settings.app_name ?? '' })}
        </p>
        <p className="camera-tile__sub" style={{ textAlign: 'center' }}>
          {isTailnetHost(hostname) ? t('unreachable.hintTailscale') : t('unreachable.hintHome')}
        </p>
        <button className="btn btn-primary" type="button" onClick={onRetry} disabled={retrying}>
          {retrying ? t('unreachable.trying') : t('unreachable.tryAgain')}
        </button>
        <ChangeServerLink />
      </div>
    </div>
  );
}
