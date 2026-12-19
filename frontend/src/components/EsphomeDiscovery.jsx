import { Lock } from 'lucide-react';
import DiscoveryCard from './DiscoveryCard.jsx';
import { useT } from '../lib/I18nContext.jsx';

// Words (#1282, phase 2f-2): `esphomeDiscovery.*`. `noun` is the word "devices" in "Looking for devices", given to the card in
// its own right (the card otherwise cuts it out of the English results label, which cannot work in another language).
// The device name, ip:port, board and firmware version in each row are the device's own data, not words.
export default function EsphomeDiscovery({ onPick, onAddManually, full = false, loading = false }) {
  const t = useT(); // first hook
  return <DiscoveryCard scanPath="/esphome/discover" title={t('esphomeDiscovery.title')} subtitle={t('esphomeDiscovery.subtitle')}
    idleLabel={t('esphomeDiscovery.idleLabel')} help={t('esphomeDiscovery.help')} manualLabel={t('esphomeDiscovery.manualLabel')}
    onAddManually={onAddManually} full={full} loading={loading}
    limitNote={t('esphomeDiscovery.limitNote')}
    resultsLabel={t('esphomeDiscovery.resultsLabel')} noun={t('esphomeDiscovery.noun')} onPick={onPick}
    describe={(candidate) => ({
      name: candidate.name,
      line: `${candidate.ip}:${candidate.port}${candidate.board ? ` · ${candidate.board}` : ''}`,
      extra: candidate.version,
      chips: candidate.encrypted ? [{ text: t('esphomeDiscovery.encrypted'), icon: Lock }] : [],
      added: candidate.alreadyAdded === true,
    })} />;
}
