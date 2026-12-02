import { AlertTriangle, Lock, Server } from 'lucide-react';
import DiscoveryCard from './DiscoveryCard.jsx';

// Find my MQTT broker (backend/src/lib/mqttDiscovery.js). Two separate searches, because the second is a port scan of this
// server's own network and the person should press it knowingly: it can look odd to a network monitor.
const HELP_HOME_ASSISTANT = 'No broker found. This looks for Home Assistant on your network, then checks the machine it is on. It only works when Nightlight is on the same network segment (the default Docker bridge cannot see the LAN), and when Home Assistant’s MQTT broker is on that machine. You can search your whole network below, or type the broker in yourself.';
const HELP_NETWORK = 'No broker found on this server’s own network. The search only reaches the network this server is on, and a broker on another network or a Docker bridge cannot be seen. You can type the broker in yourself.';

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
  return <>
    <DiscoveryCard scanPath="/settings/mqtt/discover" title="Find my broker"
      subtitle="Looks for Home Assistant, then checks that machine for an MQTT broker"
      idleLabel="Find my broker" help={HELP_HOME_ASSISTANT} resultsLabel="Brokers found"
      ResultIcon={Server} selectedId={selectedId} onPick={onPick} describe={describe} />
    <DiscoveryCard scanPath="/settings/mqtt/discover-network" title="Search my network"
      subtitle="Checks ports 1883 and 8883 on every address of this server's own network, and nothing else"
      idleLabel="Search my network" help={HELP_NETWORK} resultsLabel="Network brokers found"
      ResultIcon={Server} selectedId={selectedId} onPick={onPick} describe={describe} />
  </>;
}
