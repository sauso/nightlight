import { AlertTriangle, Lock, Server } from 'lucide-react';
import DiscoveryCard from './DiscoveryCard.jsx';
import { useT } from '../lib/I18nContext.jsx';

// Find my MQTT broker (backend/src/lib/mqttDiscovery.js). ONE button: it looks for Home Assistant first and, only if that finds
// no broker, checks this server's own network. It was two buttons (#1261) and the owner found that unclear (2026-12-03). The
// network check can look odd to a network monitor, so the card says it will happen BEFORE the button is pressed.
//
// Words (#1282, phase 2f-2): `mqttDiscovery.*`. `noun` is the word "brokers" in "Looking for brokers", given to the card in its
// own right. "TLS" and the broker's name and ip:port are protocol names and the broker's own data, not words.
export default function MqttDiscovery({ onPick, selectedId }) {
  const t = useT(); // first hook
  const describe = (candidate) => ({
    name: candidate.name,
    line: `${candidate.ip}:${candidate.port}${candidate.tls ? ' · TLS' : ''}`,
    chips: [
      ...(candidate.needsLogin ? [{ text: t('mqttDiscovery.needsLogin'), icon: Lock }] : []),
      ...(candidate.open ? [{ text: t('mqttDiscovery.noLogin'), icon: AlertTriangle }] : []),
    ],
    added: candidate.alreadySet === true,
  });
  return (
    <DiscoveryCard scanPath="/settings/mqtt/discover" title={t('mqttDiscovery.title')}
      subtitle={t('mqttDiscovery.subtitle')}
      idleLabel={t('mqttDiscovery.idleLabel')} help={t('mqttDiscovery.help')} resultsLabel={t('mqttDiscovery.resultsLabel')}
      noun={t('mqttDiscovery.noun')}
      ResultIcon={Server} selectedId={selectedId} onPick={onPick} describe={describe} />
  );
}
