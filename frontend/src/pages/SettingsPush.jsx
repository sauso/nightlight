import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import AppHeader from '../components/AppHeader.jsx';
import PushoverIcon from '../components/icons/PushoverIcon.jsx';
import FirebaseIcon from '../components/icons/FirebaseIcon.jsx';
import GotifyIcon from '../components/icons/GotifyIcon.jsx';
import NtfyIcon from '../components/icons/NtfyIcon.jsx';
import NavRow from '../components/NavRow.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';
import { bold, boldParts } from '../lib/i18nParts.jsx';

// Push notifications is now a hub, like the top-level Settings screen: one row per provider, each
// drilling into its own config page. An alert fires to every provider that's enabled. State comes
// from /notifications/status so each row can show On / Off / Not set up at a glance (see badgeFor).
//
// Translations (#1282, phase 2f-3): provider names are brands (data, never translated); the one-line descriptions are keys
// resolved at render (descKey), and so are the badge words (badgeFor returns a key). The "Notifications" label the provider
// pages read from router state is built INSIDE the component (a label put in navigate() state is a finished sentence stored
// and read later by BackLink, so it must be in the language the person has now, not the one the module loaded in).

const PROVIDERS = [
  { key: 'pushover', to: '/settings/integrations/notifications/pushover', Icon: PushoverIcon, label: 'Pushover', descKey: tk('push.desc.pushover') },
  { key: 'firebase', to: '/settings/integrations/notifications/firebase', Icon: FirebaseIcon, label: 'Firebase', descKey: tk('push.desc.firebase') },
  { key: 'gotify', to: '/settings/integrations/notifications/gotify', Icon: GotifyIcon, label: 'Gotify', descKey: tk('push.desc.gotify') },
  { key: 'ntfy', to: '/settings/integrations/notifications/ntfy', Icon: NtfyIcon, label: 'ntfy', descKey: tk('push.desc.ntfy') },
];

// Four answers, and no row is ever blank once the status request has settled (#385). It used to return
// null for "never set up" AND, because the request's failure was swallowed, for "could not ask", so a hub
// where nothing was configured looked identical to a hub that failed to load.
//   On              enabled (checked first: if the server ever says enabled+unconfigured, On is the truth,
//                   the server decides whether it delivers).
//   Off             credentials are saved and someone switched it off.
//   Not set up      nothing saved. A different WORD from Off on purpose: "Off" reads as "was on, turned
//                   off", which this provider never was.
//   Status unavailable  the request failed, or the server did not mention this provider: we were not
//                   told, so the row must not claim either way.
// The badge holds a KEY (resolved with t() where it is drawn), never the finished word: this object is a module constant.
const UNAVAILABLE = { key: tk('push.badge.unavailable'), cls: 'status-badge--off' };
function badgeFor(s) {
  if (!s) return UNAVAILABLE;
  if (s.enabled) return { key: tk('push.badge.on'), cls: 'status-badge--ok' };
  if (s.configured) return { key: tk('push.badge.off'), cls: 'status-badge--off' };
  return { key: tk('push.badge.notSetUp'), cls: 'status-badge--off' };
}

export default function SettingsPush() {
  const t = useT();
  const navigate = useNavigate();
  const [status, setStatus] = useState(null);
  const [statusFailed, setStatusFailed] = useState(false);

  // The hub stays usable if this fails (the rows are static and each page loads its own config); the
  // failure only changes what the badges say. No badge at all only while the request is in flight.
  useEffect(() => { api.get('/notifications/status').then(setStatus).catch(() => setStatusFailed(true)); }, []);
  const badgeOf = (key) => {
    const badge = statusFailed ? UNAVAILABLE : status ? badgeFor(status[key]) : null;
    return badge && { text: t(badge.key), cls: badge.cls };
  };
  const BACK = { state: { from: { to: '/settings/integrations/notifications', label: t('push.backNotifications') } } };

  return (
    <>
      <AppHeader title={t('integrations.push')} back={{ to: '/settings/integrations', label: t('settings.hub.integrations.label') }} />
      <main className="app-main">
        <div className="page-intro">
          {boldParts(t('push.intro', { every: bold(t('push.introEvery')), recent: bold(t('push.introRecent')) }))}
        </div>
        <div className="card" style={{ padding: 0 }}>
          {PROVIDERS.map((p) => (
            <NavRow key={p.key} Icon={p.Icon} label={p.label} sub={t(p.descKey)} badge={badgeOf(p.key)} onClick={() => navigate(p.to, BACK)} />
          ))}
        </div>
      </main>
    </>
  );
}
