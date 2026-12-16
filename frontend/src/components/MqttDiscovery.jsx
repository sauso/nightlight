import { AlertTriangle, Lock, Server } from 'lucide-react';
import DiscoveryCard from './DiscoveryCard.jsx';

// Find my MQTT broker (backend/src/lib/mqttDiscovery.js). ONE button: it looks for Home Assistant first and, only if that finds
// no broker, checks this server's own network. It was two buttons (#1261) and the owner found that unclear (2026-12-03). The
// network check can look odd to a network monitor, so the card says it will happen BEFORE the button is pressed.
const HELP = 'No broker found. The search only reaches the network this server is on, so a broker on another network, or behind the default Docker bridge, cannot be seen. You can type the broker in yourself.';

const describe = (candidate) => ({
  name: candidate.name,
  line: `${candidate.ip}:${candidate.port}${candidate.tls ? ' · TLS' : ''}`,
  chips: [
    ...(candidate.needsLogin ? [{ text: 'Needs a login', icon: Lock }] : []),
    ...(candidate.open ? [{ text: 'No login required', icon: AlertTriangle }] : []),
  ],
  added: candidate.alreadySet === true,
});

export default function MqttDiscovery({ onPick, selectedId }) {
  return (
    <DiscoveryCard scanPath="/settings/mqtt/discover" title="Find my broker"
      subtitle="Looks for Home Assistant first. If that finds no broker, it checks ports 1883 and 8883 on every address of this server's own network, and nothing else"
      idleLabel="Find my broker" help={HELP} resultsLabel="Brokers found"
      ResultIcon={Server} selectedId={selectedId} onPick={onPick} describe={describe} />
  );
}
