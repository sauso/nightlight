import { useNavigate } from 'react-router-dom';
import { Camera, Clapperboard, Film } from 'lucide-react';
import AppHeader from '../components/AppHeader.jsx';
import NavRow from '../components/NavRow.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';

// Words (#1282, phase 2b-2): `settingsCameraRecording.*` (the three rows) and `settingsCamera.*` (a row that is the name of the
// page it opens shares that page's own key). The rows hold KEYS and the page looks them up when it draws them.
const ITEMS = [
  { key: 'camera', to: '/settings/camera', Icon: Camera, labelKey: tk('settingsCamera.title'), descKey: tk('settingsCameraRecording.camera.desc') },
  { key: 'recording', to: '/settings/recording', Icon: Clapperboard, labelKey: tk('settingsCameraRecording.recording.label'), descKey: tk('settingsCameraRecording.recording.desc') },
  { key: 'clips', to: '/settings/clips', Icon: Film, labelKey: tk('settingsCameraRecording.clips.label'), descKey: tk('settingsCameraRecording.clips.desc') },
];

export default function SettingsCameraRecording() {
  const t = useT(); // first hook
  const navigate = useNavigate();
  // state.from returns a visit through this menu here; each page also has this as its fallback parent so direct links and
  // refreshes have the same back destination. Built here, not at module level: the label is a word, drawn in the language now
  // showing, and stored in router state as the word the person saw (BackLink's own wording is phase 2g).
  const BACK = { state: { from: { to: '/settings/camera-recording', label: t('settingsCamera.backLabel') } } };
  return (
    <>
      <AppHeader title={t('settings.hub.cameraRecording.label')} back={{ to: '/settings', label: t('settings.title') }} />
      <main className="app-main">
        <div className="page-intro">
          {t('settingsCameraRecording.intro')}
        </div>
        <div className="card" style={{ padding: 0 }}>
          {ITEMS.map(({ key, ...item }) => (
            <NavRow key={key} Icon={item.Icon} label={t(item.labelKey)} sub={t(item.descKey)}
              onClick={() => navigate(item.to, BACK)} />
          ))}
        </div>
      </main>
    </>
  );
}
