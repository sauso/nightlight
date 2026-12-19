import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { api } from '../lib/api.js';
import AppHeader from '../components/AppHeader.jsx';
import MqttIcon from '../components/icons/MqttIcon.jsx';
import EsphomeIcon from '../components/icons/EsphomeIcon.jsx';
import { hubBadge } from '../lib/esphomeUi.js';
import NavRow from '../components/NavRow.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';

const ITEMS = [
  { key: 'notifications', to: '/settings/integrations/notifications', Icon: Bell, labelKey: tk('integrations.push'), descKey: tk('integrations.pushDesc') },
  { key: 'mqtt', to: '/settings/integrations/mqtt', Icon: MqttIcon, label: 'MQTT', descKey: tk('integrations.mqttDesc') },
  { key: 'esphome', to: '/settings/integrations/esphome', Icon: EsphomeIcon, label: 'ESPHome', descKey: tk('integrations.esphomeDesc') },
];
// hubBadge is shared with the ESPHome settings page; translate its known words here while keeping
// an unknown status from a newer server visible as the helper returned it.
const BADGE_KEYS = {
  Connected: tk('integrations.connected'),
  Disconnected: tk('integrations.disconnected'),
  Off: tk('integrations.off'),
};

export default function SettingsIntegrations() {
  const t = useT();
  const navigate = useNavigate();
  // state.from returns a visit through this hub to the sub-pages' back link. Built here, not at module level: the label is a word, drawn in
  // the language now showing and stored in router state as the word the person saw (BackLink's own "Back to" is phase 2g), as Settings does.
  const BACK = { state: { from: { to: '/settings/integrations', label: t('settings.hub.integrations.label') } } };
  const [mqtt, setMqtt] = useState(null);
  const [esphome, setEsphome] = useState(null);

  // The links remain available if a status request fails; no badge means its state is unknown.
  useEffect(() => { api.get('/settings/mqtt/status').then(setMqtt).catch(() => {}); }, []);
  useEffect(() => { api.get('/esphome/devices').then(setEsphome).catch(() => {}); }, []);
  const rawEsphomeBadge = hubBadge(esphome);
  const esphomeBadge = rawEsphomeBadge && { ...rawEsphomeBadge, text: Object.hasOwn(BADGE_KEYS, rawEsphomeBadge.text) ? t(BADGE_KEYS[rawEsphomeBadge.text]) : rawEsphomeBadge.text };
  const mqttBadge = mqtt
    ? (mqtt.connected
        ? { text: t('integrations.connected'), cls: 'status-badge--ok' }
        : mqtt.enabled
          ? { text: t('integrations.disconnected'), cls: 'status-badge--bad' }
          : { text: t('integrations.off'), cls: 'status-badge--off' })
    : null;

  return (
    <>
      <AppHeader title={t('settings.hub.integrations.label')} back={{ to: '/settings', label: t('settings.title') }} />
      <main className="app-main">
        <div className="page-intro">
          {t('integrations.intro')}
        </div>
        <div className="card" style={{ padding: 0 }}>
          {ITEMS.map(({ key, ...item }) => (
            <NavRow key={key} Icon={item.Icon} label={item.labelKey ? t(item.labelKey) : item.label} sub={t(item.descKey)}
              badge={key === 'mqtt' ? mqttBadge : key === 'esphome' ? esphomeBadge : null}
              onClick={() => navigate(item.to, BACK)} />
          ))}
        </div>
      </main>
    </>
  );
}
