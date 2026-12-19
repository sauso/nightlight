import AppHeader from '../components/AppHeader.jsx';
import LogViewer from '../components/LogViewer.jsx';
import EventLog from '../components/EventLog.jsx';
import RecentAlerts from '../components/RecentAlerts.jsx';
import DiagnosticsCard from '../components/DiagnosticsCard.jsx';
import ServerCard from '../components/ServerCard.jsx';
import { useT } from '../lib/I18nContext.jsx';

export default function SettingsLogs() {
  const t = useT();
  return (
    <>
      <AppHeader title={t('settings.hub.logs.label')} back={{ to: '/settings', label: t('settings.title') }} />
      <main className="app-main">

        <ServerCard />

        <DiagnosticsCard title={t('logs.reportProblem')} />

        <div className="card">
          <h2 className="card-heading">{t('logs.recentAlerts')}</h2>
          <RecentAlerts />
        </div>

        <div className="card">
          <h2 className="card-heading">{t('logs.cameraHistory')}</h2>
          <EventLog />
        </div>

        <div className="card">
          <h2 className="card-heading">{t('logs.recentLogs')}</h2>
          <LogViewer />
        </div>
      </main>
    </>
  );
}
