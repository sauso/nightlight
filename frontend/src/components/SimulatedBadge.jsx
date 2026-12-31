import { useT } from '../lib/I18nContext.jsx';

// A Nightlight Camera running invented bench data says so; every place its readings appear shows this, so nobody mistakes
// them for a real room. Its readings are also kept out of every night's figures by the server.
// Its two phrases go through t() (#1282, phase 2b-2): `simulated.*`, one badge for every screen that shows it.
export default function SimulatedBadge({ className = '' }) {
  const t = useT();
  return (
    <span className={`simulated-badge ${className}`.trim()}
      title={t('simulated.title')}>
      {t('simulated.badge')}
    </span>
  );
}
