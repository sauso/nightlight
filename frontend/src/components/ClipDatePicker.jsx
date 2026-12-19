import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useHomeTime } from '../lib/useHomeTime.js';
import { useT } from '../lib/I18nContext.jsx';
import { weekdayInitials } from '../lib/displayLocale.js';

// Words (#1282, phase 2e): `clipDatePicker.*`. What stays English on purpose, all of it date formatting (phase 3, and it can move which
// day a clip is filed under): the weekday initials above the grid (S M T W T F S, and a week that starts on Sunday), the month's
// name and year, and the day names inside each day's label.
//
// Popup calendar for filtering clips by day — multi-select. Only days that actually have clips are
// enabled (shown with a dot); tapping days toggles them in/out of the filter (the list shows clips
// from every selected day), and "Clear" resets to all. Works in stable HOME-zone day keys 'YYYY-MM-DD'
// (#561; the parent builds them with useHomeTime); the parent maps a key back to a display label.
//
// The calendar GRID is pure calendar arithmetic with no zone in it, so it is done in UTC (Date.UTC /
// getUTC*) rather than with local `new Date(y, m, d)`: the device zone can then neither shift a day nor
// hit a daylight-saving gap. The only zone-dependent thing here is "today" (which month to open on when
// nothing is selected and no clips exist), and that is the HOME zone's today.
// English keeps its fixed initials (so an English app on a French browser prints what it always printed); another language
// prints its own narrow weekday names, Sunday first like the grid below (see weekdayInitials).
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
// 'YYYY-MM-DD' -> { y, m } (m is 0-based, like Date).
const ymOf = (k) => { const [y, m] = String(k).split('-'); return { y: Number(y), m: Number(m) - 1 }; };
const monthNum = (k) => { const { y, m } = ymOf(k); return y * 12 + m; };

export default function ClipDatePicker({ selected, onToggle, onClear, availableDays, labelFor }) {
  const t = useT();
  const home = useHomeTime();
  const [open, setOpen] = useState(false);
  const [ym, setYm] = useState(() => ymOf(home.todayKey()));
  const ref = useRef(null);

  const bounds = useMemo(() => {
    const sorted = [...availableDays].sort();
    return { min: sorted[0], max: sorted[sorted.length - 1] };
  }, [availableDays]);

  // Jump the shown month to the latest selected day (or the most recent month with clips) when opening.
  function openPicker() {
    const sel = [...selected].sort();
    const base = sel[sel.length - 1] || bounds.max || home.todayKey();
    setYm(ymOf(base));
    setOpen(true);
  }

  // Close on outside click / Escape.
  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const cells = useMemo(() => {
    const startDow = new Date(Date.UTC(ym.y, ym.m, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(ym.y, ym.m + 1, 0)).getUTCDate();
    const arr = Array.from({ length: startDow }, () => null);
    for (let d = 1; d <= daysInMonth; d++) arr.push(d);
    while (arr.length % 7 !== 0) arr.push(null);
    return arr;
  }, [ym]);

  const cur = ym.y * 12 + ym.m;
  const canPrev = bounds.min ? cur > monthNum(bounds.min) : false;
  const canNext = bounds.max ? cur < monthNum(bounds.max) : false;
  const monthLabel = home.dayLabel(keyOf(ym.y, ym.m, 1), { month: 'long', year: 'numeric' });

  const triggerLabel =
    selected.size === 0 ? t('clipDatePicker.allDates')
      : selected.size === 1 ? (labelFor([...selected][0]) || [...selected][0])
        : t('clipDatePicker.days', { count: selected.size });

  return (
    <div className="clip-datepicker" ref={ref}>
      <button type="button" className="clip-datepicker__trigger" onClick={() => (open ? setOpen(false) : openPicker())} aria-haspopup="dialog" aria-expanded={open}>
        <CalendarDays size={16} aria-hidden="true" />
        <span>{triggerLabel}</span>
      </button>

      {open && (
        <div className="clip-cal" role="dialog" aria-label={t('clipDatePicker.dialog')}>
          <div className="clip-cal__head">
            <button type="button" className="clip-cal__nav" onClick={() => setYm((s) => { const d = new Date(s.y, s.m - 1, 1); return { y: d.getFullYear(), m: d.getMonth() }; })} disabled={!canPrev} aria-label={t('clipDatePicker.prevMonth')}>
              <ChevronLeft size={18} />
            </button>
            <div className="clip-cal__title">{monthLabel}</div>
            <button type="button" className="clip-cal__nav" onClick={() => setYm((s) => { const d = new Date(s.y, s.m + 1, 1); return { y: d.getFullYear(), m: d.getMonth() }; })} disabled={!canNext} aria-label={t('clipDatePicker.nextMonth')}>
              <ChevronRight size={18} />
            </button>
          </div>

          <div className="clip-cal__dow">
            {(typeof home.display.locale === 'string' ? weekdayInitials(home.display) : WEEKDAYS).map((w, i) => <span key={i}>{w}</span>)}
          </div>

          <div className="clip-cal__grid">
            {cells.map((d, i) => {
              if (d == null) return <span key={i} className="clip-cal__day is-blank" />;
              const k = keyOf(ym.y, ym.m, d);
              const has = availableDays.has(k);
              const isSel = selected.has(k);
              return (
                <button
                  key={i}
                  type="button"
                  className={`clip-cal__day${has ? ' has-clips' : ''}${isSel ? ' is-sel' : ''}`}
                  disabled={!has}
                  aria-pressed={has ? isSel : undefined}
                  onClick={() => onToggle(k)}
                  aria-label={has ? t('clipDatePicker.dayAvailable', { day: home.dayLabel(k) }) : undefined}
                >
                  {d}
                </button>
              );
            })}
          </div>

          <div className="clip-cal__foot">
            <button type="button" className="clip-cal__all" onClick={onClear} disabled={selected.size === 0}>
              {t('clipDatePicker.clear')}
            </button>
            <button type="button" className="clip-cal__done" onClick={() => setOpen(false)}>
              {t('clipDatePicker.done')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
