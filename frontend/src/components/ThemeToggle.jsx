import { useSyncExternalStore } from 'react';
import { Moon, Sun } from 'lucide-react';
import { getResolvedTheme, setTheme, subscribeTheme } from '../lib/theme.js';
import { useT } from '../lib/I18nContext.jsx';

// Words (#1282, phase 2b-1): the toggle's label is the one phrase of the Live header that was still English (AppHeader moved in
// 1a; the toggle is shown only there, by LiveMonitor). Two whole phrases, one per direction, not "Switch to " + a word.
export default function ThemeToggle() {
  const t = useT();
  const resolved = useSyncExternalStore(subscribeTheme, getResolvedTheme);
  const next = resolved === 'dark' ? 'light' : 'dark';
  const label = next === 'light' ? t('theme.switchToLight') : t('theme.switchToDark');
  const Icon = next === 'light' ? Sun : Moon;

  return (
    <button
      type="button"
      className="app-header__theme"
      aria-label={label}
      title={label}
      onClick={() => setTheme(next)}
    >
      <Icon size={20} aria-hidden="true" />
    </button>
  );
}
