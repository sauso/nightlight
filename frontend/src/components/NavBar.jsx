import { Link, useLocation } from 'react-router-dom';
import { Video, Baby, Cctv, Settings } from 'lucide-react';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';

// Four primary destinations, child-centred. Children, Cameras and Settings are hubs, so each stays
// highlighted while you're on any sub-page it owns (`match` prefix). Live matches "/" exactly.
// The labels are KEYS (tk marks them for the key guard test, test/i18nKeys.test.js, without translating them here: this
// list is built once, at import, before any language is known); render() looks them up with t().
const TABS = [
  { to: '/', Icon: Video, labelKey: tk('nav.live'), match: ['/'], exact: true },
  { to: '/children', Icon: Baby, labelKey: tk('nav.children'), match: ['/children'] },
  { to: '/cameras', Icon: Cctv, labelKey: tk('nav.cameras'), match: ['/cameras'] },
  { to: '/settings', Icon: Settings, labelKey: tk('nav.settings'), match: ['/settings', '/account', '/about'] },
];

function isActive(pathname, tab) {
  return tab.match.some((p) =>
    tab.exact ? pathname === p : pathname === p || pathname.startsWith(p + '/')
  );
}

// Same component renders as a bottom tab bar on phone/tablet and a left sidebar rail on desktop
// (≥1200px) — see .bottom-nav in index.css. On desktop the rail sits below the app header (no
// separate brand — the header already shows the logo + app name).
export default function NavBar() {
  const { pathname } = useLocation();
  const t = useT();
  return (
    <nav className="bottom-nav">
      {TABS.map(({ to, Icon, labelKey, ...tab }) => (
        <Link key={to} to={to} className={isActive(pathname, { to, ...tab }) ? 'active' : ''}>
          <Icon size={20} strokeWidth={2} className="bottom-nav__icon" aria-hidden="true" />
          {t(labelKey)}
        </Link>
      ))}
    </nav>
  );
}
