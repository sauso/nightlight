import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  SlidersHorizontal, Plug, Globe, ScrollText, Users, Video,
  Info, Server, ListChecks, Tv,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/AuthContext.jsx';
import { isNativeApp, changeServer } from '../lib/nativeBridge.js';
import AppHeader from '../components/AppHeader.jsx';
import Avatar from '../components/Avatar.jsx';
import useSetupStatus from '../lib/useSetupStatus.js';
import NavRow from '../components/NavRow.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';

// Settings is a hub. Account sits at the top in its own card (like the mockup); system config
// (General / Camera and recording / Users / Integrations / Remote access / Logs) is admin-only; About + Change server share the
// last card. Sign out lives on the Account page, not here. Rows that stay under Settings pass
// state.from so their back button returns here (built inside the component: its label is translated).
// The pages BEHIND these rows (Account, General, ...) still show their own back label in English until phase 2
// moves them onto t(); only this hub's own words are translated in phase 1a.

// `fallback` is the already-translated word for "no name and no username" (the caller has t).
function displayName(u, fallback) {
  const name = [u?.first_name, u?.last_name].filter(Boolean).join(' ').trim();
  return name || u?.username || fallback;
}

// The two roles the app has, written out (not built with a template) so the key guard sees both keys. Any other value
// (or none) is shown as it is, exactly as the line did before it was translated.
function roleWord(role, t) {
  if (role === 'admin') return t('role.admin');
  if (role === 'caregiver') return t('role.caregiver');
  return String(role);
}

// Label and description are KEYS (tk), looked up with t() where the row is drawn: the list is built once at import,
// before a language is known.
const ADMIN_ITEMS = [
  { key: 'setup', to: '/setup', Icon: ListChecks, labelKey: tk('settings.hub.setup.label'), descKey: tk('settings.hub.setup.description') },
  { key: 'general', to: '/settings/general', Icon: SlidersHorizontal, labelKey: tk('settings.hub.general.label'), descKey: tk('settings.hub.general.description') },
  { key: 'camera-recording', to: '/settings/camera-recording', Icon: Video, labelKey: tk('settings.hub.cameraRecording.label'), descKey: tk('settings.hub.cameraRecording.description') },
  { key: 'caregivers', to: '/settings/users', Icon: Users, labelKey: tk('settings.hub.users.label'), descKey: tk('settings.hub.users.description') },
  { key: 'integrations', to: '/settings/integrations', Icon: Plug, labelKey: tk('settings.hub.integrations.label'), descKey: tk('settings.hub.integrations.description') },
  { key: 'remote-access', to: '/settings/remote-access', Icon: Globe, labelKey: tk('settings.hub.remoteAccess.label'), descKey: tk('settings.hub.remoteAccess.description') },
  { key: 'logs', to: '/settings/logs', Icon: ScrollText, labelKey: tk('settings.hub.logs.label'), descKey: tk('settings.hub.logs.description') },
];

export default function Settings() {
  const navigate = useNavigate();
  const t = useT();
  const { user } = useAuth();
  const BACK = { state: { from: { to: '/settings', label: t('settings.title') } } };
  const isAdmin = user?.role === 'admin';
  const setupStatus = useSetupStatus(isAdmin);
  const [version, setVersion] = useState(null);

  useEffect(() => {
    api.get('/about').then((info) => setVersion(info?.version)).catch(() => {});
  }, []);

  return (
    <>
      <AppHeader title={t('settings.title')} />
      <main className="app-main">
        {/* Account — top of the list, in its own card. */}
        <div className="card">
          <NavRow leading={<Avatar name={displayName(user, t('settings.hub.you'))} src={user?.photo} size={50} />}
            label={displayName(user, t('settings.hub.you'))} sub={t('settings.hub.accountSub', { role: roleWord(user?.role, t) })}
            onClick={() => navigate('/account', BACK)} />
          {/* #1237: for EVERY signed-in user, not an admin item: a caregiver can sign in the living-room TV too (design §12.1). It sits
              with Account because what it makes (the TV's sign-in) is listed and ended there. */}
          <NavRow Icon={Tv} label={t('settings.hub.connectTv.label')} sub={t('settings.hub.connectTv.description')}
            onClick={() => navigate('/pair', BACK)} />
        </div>

        {isAdmin && (
          <div className="card">
            {ADMIN_ITEMS.filter((it) => it.key !== 'setup' || ['not_started', 'in_progress', 'completed_limited'].includes(setupStatus)).map((it) => (
              <NavRow
                key={it.key}
                Icon={it.Icon} label={t(it.labelKey)} sub={t(it.descKey)}
                onClick={() => navigate(it.to, BACK)}
              />
            ))}
          </div>
        )}

        <div className="card">
          <NavRow
            Icon={Info}
            label={t('settings.hub.about.label')}
            sub={t('settings.hub.about.description')}
            value={version}
            onClick={() => navigate('/about', BACK)}
          />
          {isNativeApp() && (
            <NavRow Icon={Server} label={t('settings.hub.changeServer.label')} onClick={changeServer} />
          )}
        </div>
      </main>
    </>
  );
}
