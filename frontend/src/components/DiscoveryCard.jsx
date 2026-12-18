import { Check, ChevronRight, Cpu, Wifi } from 'lucide-react';
// "Cameras found" -> "cameras": the noun for the one-time screen-reader announcement ("Looking for cameras").
const nounOf = (label) => label.replace(/ found$/i, '').toLowerCase();
import useDiscoveryScan from '../lib/useDiscoveryScan.js';
import { useT } from '../lib/I18nContext.jsx';

// #1076: one scan surface keeps camera and ESPHome states and keyboard semantics in step.
//
// #1282 phase 2a: the card's OWN words (Search again, the countdown, the "up to 30 seconds" note, Added / Not added) go through
// t(). The words its callers pass in as props (title, subtitle, idleLabel, help, manualLabel, limitNote, resultsLabel and what
// `describe` returns) are the callers' own, and stay English until their phase (cameras: 2b; ESPHome: 2f). Known seam: the
// screen-reader line "Looking for {noun}" cuts its noun from `resultsLabel` ("Cameras found" -> "cameras"), which only works while
// that label is English and ends in " found"; the caller's phase gives it a real `searchingFor`-style prop. Until then another
// language reads that one line with the label as given.
// Phase 2b-2 (#1282): `noun` is that prop. A caller that has translated its label passes the noun in its own words ("cameras"),
// and the cut from `resultsLabel` is only the fallback for a caller that has not (the ESPHome and MQTT lists, phase 2f).
export default function DiscoveryCard({ scanPath, autoStart = false, title, subtitle, idleLabel,
  help, manualLabel, onAddManually, loading = false, full = false, limitNote,
  resultsLabel, noun, describe, selectedId, onPick, ResultIcon = Cpu, children }) {
  const t = useT();
  const { scan, error, seconds, start } = useDiscoveryScan(scanPath, autoStart);
  const candidates = scan?.candidates || [];
  const searching = !!scan && !scan.done && !error;
  return <>
    <section className="night find-card" aria-label={title}>
      <div className="find-card__head">
        <span className="find-card__icon"><Wifi size={20} aria-hidden="true" /></span>
        <div><h2>{title}</h2><p>{subtitle}</p></div>
      </div>
      <button type="button" className="find-card__action" onClick={start} disabled={searching}>
        {searching ? <><span className="find-card__busy-dot" aria-hidden="true" />{t('discovery.looking', { seconds })}</>
          : scan?.done || error ? t('discovery.searchAgain') : idleLabel}
      </button>
      {/* Announce the start once; the visible countdown should not interrupt speech every second. */}
      {searching && <span className="find-card__sr" role="status">{t('discovery.lookingFor', { noun: noun ?? nounOf(resultsLabel) })}</span>}
      {searching && <div className="find-card__progress" aria-hidden="true"><span style={{ width: `${Math.max(0, (30 - seconds) / 30) * 100}%` }} /></div>}
      {!scan && !error && <p className="find-card__note">{t('discovery.note')}</p>}
      {error && <p className="find-card__error" role="alert">{error}</p>}
      {scan?.done && candidates.length === 0 && !error && <>
        <p className="find-card__note">{help}</p>
        {!full && onAddManually && <button type="button" className="find-card__manual"
          aria-disabled={loading || undefined} onClick={() => { if (!loading) onAddManually(); }}>{manualLabel}</button>}
      </>}
      {full && <p className="find-card__note">{limitNote}</p>}
      {candidates.length > 0 && <ul className="find-card__results" aria-label={resultsLabel}>
        {candidates.map((candidate) => {
          const { name, line, extra, chips = [], added } = describe(candidate);
          const unavailable = added || full || loading;
          const selected = !unavailable && candidate.id === selectedId;
          return <li key={candidate.id}>
            <button type="button" className={`find-card__result${selected ? ' find-card__result--selected' : ''}`}
              aria-disabled={unavailable || undefined} aria-pressed={selectedId == null || unavailable ? undefined : selected}
              onClick={() => { if (!unavailable) onPick(candidate); }}>
              <span className="find-card__tile"><ResultIcon size={16} aria-hidden="true" /></span>
              <span className="find-card__result-text">
                <strong>{name}</strong><span>{line}</span>
                {extra && <span title={extra}>{extra}</span>}
              </span>
              <span className="find-card__side">
                {chips.map((chip) => <span className="find-card__chip" key={chip.text}>{chip.icon && <chip.icon size={12} aria-hidden="true" />}{chip.text}</span>)}
                {added ? <span className="find-card__availability"><Check size={16} aria-hidden="true" />{t('discovery.added')}</span>
                  : full ? <span className="find-card__availability">{t('discovery.notAdded')}</span>
                    : !loading && <ChevronRight size={18} aria-hidden="true" />}
              </span>
            </button>
          </li>;
        })}
      </ul>}
    </section>
    {children}
  </>;
}
