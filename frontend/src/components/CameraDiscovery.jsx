import { Video } from 'lucide-react';
import DiscoveryCard from './DiscoveryCard.jsx';
import { useT } from '../lib/I18nContext.jsx';

// Words (#1282, phase 2b-2): `cameraDiscovery.*`. The three chips ("Nightlight", "Thingino", "ONVIF") are product and protocol
// names, not words, and stay as they are. `noun` is the word "cameras" in "Looking for cameras", given to the card in its own
// right (it used to be cut out of the English results label, which cannot work in another language).
export default function CameraDiscovery({ onPick, autoStart = false, selectedId = null, onAddManually, children = null }) {
  const t = useT(); // first hook
  return <DiscoveryCard scanPath="/cameras/discover" autoStart={autoStart} title={t('cameraDiscovery.title')}
    subtitle={t('cameraDiscovery.subtitle')} idleLabel={t('cameraDiscovery.idleLabel')} help={t('cameraDiscovery.help')}
    manualLabel={t('cameraDiscovery.manualLabel')} onAddManually={onAddManually}
    resultsLabel={t('cameraDiscovery.resultsLabel')} noun={t('cameraDiscovery.noun')} ResultIcon={Video} selectedId={selectedId} onPick={onPick}
    describe={(candidate) => ({
      name: candidate.name,
      line: candidate.ip,
      extra: candidate.product,
      // A saved camera shows only "Added", as before; the card itself draws whatever chips it is given (a saved ESPHome
      // device keeps its "Encryption advertised" chip: found in the #1078 review).
      chips: candidate.alreadyAdded === true ? [] : [
        // 'nightlight' is a Nightlight Camera's own announcement; it keeps the ONVIF chip too (true, and how it is added).
        ...(candidate.sources?.includes('nightlight') ? [{ text: 'Nightlight' }] : []),
        ...(candidate.sources?.includes('mdns') ? [{ text: 'Thingino' }] : []),
        ...(candidate.sources?.includes('onvif') ? [{ text: 'ONVIF' }] : []),
      ],
      added: candidate.alreadyAdded === true,
    })}>{children}</DiscoveryCard>;
}
