import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowRight, ArrowUp, ChevronLeft, ChevronRight, Download, Minus, Moon } from 'lucide-react';
import { api } from '../lib/api.js';
import { useCameras } from '../lib/CamerasContext.jsx';
import { useDisplay, useHomeTime } from '../lib/useHomeTime.js';
import AppHeader from '../components/AppHeader.jsx';
import LoadFailed from '../components/LoadFailed.jsx';
import NavRow from '../components/NavRow.jsx';
import { DriftCard, NightBars } from '../components/ReportCharts.jsx';
import { bandOfValue, bandWord } from '../lib/sleepScoreText.js';
import { useLanguage, useT } from '../lib/I18nContext.jsx';
import { ENGLISH, createTranslator, tk } from '../lib/i18n.js';
import { fromServer, messageText } from '../lib/i18nParts.jsx';
import { formatDayKey } from '../lib/homeTime.js';
import { reportPdfFileName, saveBlobDownload, SAVED_MESSAGE, SAVE_FAILED_MESSAGE, UPDATE_APP_MESSAGE } from '../lib/saveBlobDownload.js';
import {
  comparedWithText, contextChangedText, estimateNoteText, extremeRows, insufficientText, isReportShape, notReadyWords,
  canGoNext, canGoPrevious, changeText, chartModel, gapSummary, localeWeekStart, nextPeriodDate, periodTitle, periodWord,
  previousPeriodDate, readReportParams, reportApiPath, reportFigures, reportQuery, soFarText, spreadText, typicalText,
} from '../lib/reportFormat.js';

// The weekly and monthly sleep report (issue #1236): how a child slept over a calendar week or month, beside the period before
// it. READ-ONLY: the one request is GET /api/children/:id/sleep/report (any signed-in user, an admin and a caregiver alike).
// What counts as a night, the medians and the comparison are the SERVER's (backend/src/lib/sleepReport.js, described in
// docs/sleep-tracking.md "Weekly and monthly reports"); this page draws the answer and words it (lib/reportFormat.js). It
// invents no figure and repeats no rule of the server's, so the 3-night minimum, the "steady" floors and the 80% coverage are
// read as `ready`, `direction` and `status_class`, never restated.
//
// THE ADDRESS IS THE STATE. `?period=week|month&date=YYYY-MM-DD` in the hash route (`#/children/3/reports?period=month&date=
// 2026-10-01`), so a link works and the browser's Back button steps through the periods you looked at. No `date` means today,
// and TODAY IS THE SERVER'S: it works it out in the app's timezone, so this page never guesses it from the device clock or from
// a settings value that may not have loaded yet (docs/design-language.md, "Times are home time"). The arrows take their target
// from the answer's own bounds (the day before `from`, the day after `to`), so the week and month arithmetic is done once, on
// the server.
//
// DOWNLOAD PDF. The button on the right of the controls row saves the period CURRENTLY SHOWN as a PDF, made on this device from the
// answer already on screen: nothing more is requested and nothing is sent anywhere. The sentences and figures in it come from the
// same helpers as this page (lib/reportFormat.js), laid out by lib/reportLayout.js and drawn by lib/reportPdf.js. THE PDF LIBRARY IS
// IMPORTED ON THE FIRST CLICK, never with this page (see downloadPdf): most visits to this page never download one.

// Words (#1282, phase 2d-2 and 7): this page's own phrases (the controls, the headings, the empty and failed states, the chart hint) read
// from the word files (`sleepReport.*`), and so do the sentences lib/reportFormat.js builds and the PDF report shares (`report.*`): the
// period's title ("Nov 2 – 8"), each tile's label and unit and its change line, the "so far" / "context changed" / "not enough nights"
// notes, the sentence under the tiles, the line about nights that did not count, the best and worst night rows and the estimate note.
// A message held in state is a KEY or `{ text }`, resolved where it is drawn. Dates, durations and figures are formatting (phase 3).
// The note and the failures the phone app returns after saving the PDF (lib/saveBlobDownload.js, native) are three fixed English sentences;
// SAVE_COPY below recognises them and holds a word-file key instead (phase 8a). Any other text (a browser's '', an unknown error) is shown as it came.
const KIND_BUTTONS = [{ kind: 'week', labelKey: tk('sleepReport.kind.week') }, { kind: 'month', labelKey: tk('sleepReport.kind.month') }];

const TREND_ICON = { up: ArrowUp, down: ArrowDown, steady: ArrowRight, none: Minus };

// Shown when making the PDF itself fails (a chunk that did not load, an odd report). A failure to SAVE brings its own plain-language
// message (an app too old to export files, no room on the device), so the two are told apart. A KEY (never the sentence): it is held
// in state until the person leaves the period, and a language that arrives meanwhile must reach it.
const MAKE_FAILED = { key: tk('sleepReport.pdf.makeFailed') };
// Shown beside a successful save when the PDF was made in English because the app's language is not one the PDF font can print (the
// registry's `pdf: false`, docs/translating.md). A KEY, for the same reason as MAKE_FAILED, and in the APP's language: the person reads
// this note in the language they chose, and the file is in English.
const ENGLISH_ONLY = { key: tk('sleepReport.pdf.englishOnly') };
// saveBlobDownload is not given the app's language for its messages: it answers with three fixed English sentences, which are a contract
// with its callers (SettingsEsphome keeps the same kind of table). A sentence in this table becomes a KEY (held in state until the person
// leaves the period, so a language that arrives meanwhile reaches it); anything else is shown as it came. Read with Object.hasOwn so a
// message such as 'constructor' or 'toString' is not mistaken for a sentence.
const SAVE_COPY = {
  [SAVED_MESSAGE]: tk('nativeApp.saved.downloadsOrShare'),
  [SAVE_FAILED_MESSAGE]: tk('nativeApp.saveFailed'),
  [UPDATE_APP_MESSAGE]: tk('nativeApp.updateApp'),
};
const saveMessage = (text) => (typeof text === 'string' && Object.hasOwn(SAVE_COPY, text) ? { key: SAVE_COPY[text] } : fromServer(text));
// The words and dates of an English PDF, for a language the PDF cannot print. Built once: a translator holds no state.
const ENGLISH_T = createTranslator(ENGLISH);

export default function SleepReport() {
  const t = useT();
  // Which language the app is in, and the registry it came from (the provider's own list), for the PDF's `pdf` flag (see downloadPdf).
  const { language, languages } = useLanguage();
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { kids } = useCameras();
  const kid = kids.find((k) => k.id === id);
  const { zone, display } = useHomeTime();
  const { kind, date } = readReportParams(searchParams);
  // The viewer's own first day of the week, once per mount (the locale does not change under an open page).
  const weekStart = useMemo(() => localeWeekStart(), []);
  const [retry, setRetry] = useState(0);
  // The answer, KEPT WITH THE REQUEST IT WAS FOR (`key`). The page draws it only while its key is the current request's, so
  // a period that is still loading never wears the previous period's figures under its own title.
  const [view, setView] = useState({ key: null });
  const key = `${id}|${kind}|${date ?? ''}|${weekStart}|${retry}`;

  useEffect(() => {
    // ⚠️ A SUPERSEDED REQUEST MUST NOT OVERWRITE THE NEWER ANSWER. Week / Month and a Retry can start a second request while the
    // first is still out, and the first can come back SECOND (a slow week, a fast month). Cleanup flips `alive`, so the late
    // answer of the old request is dropped whichever way it settles, and the abort frees its connection. Without the flag
    // the week would land after the month and the page would show a week under the Month button.
    let alive = true;
    const controller = new AbortController();
    api.get(reportApiPath(id, { kind, date, weekStart }), { signal: controller.signal })
      .then((r) => {
        if (!alive) return;
        setView(isReportShape(r) ? { key, report: r } : { key, error: { key: tk('sleepReport.error.unreadable') } });
      })
      .catch((err) => { if (alive) setView({ key, error: fromServer(err?.message) || { key: tk('sleepReport.error.request') } }); });
    return () => { alive = false; controller.abort(); };
    // `key` is built from exactly these values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, kind, date, weekStart, retry]);

  const current = view.key === key ? view : null;
  const report = current?.report ?? null;
  const loading = !current;
  const empty = Boolean(report) && report.earliest_night_date == null;

  // The PDF button. `busy` while it is being made and saved, `error` the sentence to show when it failed, `note` the quiet line a
  // phone needs because a save there has no download bar ("Saved to your Downloads folder."; a browser says nothing, see
  // saveBlobDownload), and `also` the line that says the file is in English although the app is not (see downloadPdf). `note` and `also`
  // are two lines of one status paragraph: each arrives with the save and neither replaces the other. A MOUNTED FLAG: the PDF takes a
  // moment on first use (the library is fetched) and the person can leave the page meanwhile, and a state update on a page that has
  // gone would be a leak, not a message anyone could read.
  const [pdf, setPdf] = useState({ busy: false, error: '', note: '', also: '' });
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // The period on screen NOW, for a download that finishes later (see `finish`).
  const keyRef = useRef(key);
  useEffect(() => { keyRef.current = key; }, [key]);
  // A message belongs to the period it was about: moving to another period (or a retry) clears it. Not while a PDF is being made.
  useEffect(() => { setPdf((p) => (p.busy || (!p.error && !p.note && !p.also) ? p : { busy: false, error: '', note: '', also: '' })); }, [key]);

  async function downloadPdf() {
    // Captured now: the person may step to another period while the file is being made, and the file must be the one they asked for.
    const shown = report;
    if (!shown || pdf.busy) return;
    const shownKind = kind;
    const startedFor = key;
    // WHICH LANGUAGE THE PDF IS IN (translations phase 7). The registry says whether the PDF font can print the app's language: `pdf: true`
    // and the file is made with the words and dates this page is showing; `pdf: false`, or a language the registry does not list (a stale
    // code: never guess), and it is made in English throughout, with a note after the save. A MIXTURE is the failure this avoids: a French
    // heading over English sentences, or French month names in a file that says it is English.
    const inAppLanguage = languages.find((e) => e.code === language)?.pdf === true;
    // `{ ...display, locale: 'en' }` and NOT ENGLISH_DISPLAY: ENGLISH_DISPLAY's locale is `[]`, "the browser's own", so a French browser
    // would still print French month and weekday names in an "English" file. Spreading `display` keeps the person's own 12 or 24 hour
    // clock (the clock form stays on the browser, docs/translating.md); only the language of the NAMES is forced. The paper size is not
    // part of this: it stays on `locale: navigator.language`.
    const pdfWords = inAppLanguage ? { t, display } : { t: ENGLISH_T, display: { ...display, locale: 'en' } };
    // A RESULT BELONGS TO THE PERIOD IT STARTED FOR. A save in the phone app can finish after the person has moved to another period;
    // its "Saved" line or its error would then sit under a period it is not about. It is dropped quietly instead (the file was still
    // saved, which is what the person asked for).
    const finish = (result) => {
      if (!mounted.current) return;
      setPdf(keyRef.current === startedFor ? result : { busy: false, error: '', note: '', also: '' });
    };
    setPdf({ busy: true, error: '', note: '', also: '' });
    let bytes;
    try {
      // ⚠️ DYNAMIC IMPORT, NOT A STATIC ONE. pdf-lib is about 430 kB (about 180 kB gzipped, measured on the build) and only a person pressing this button
      // needs it; a static import would put it in this page's chunk and every visit would pay for it (the same reason hls.js is
      // imported only by the player that needs it, docs/architecture.md "What is in the first download").
      const { reportPdfBytes } = await import('../lib/reportPdf.js');
      bytes = await reportPdfBytes(shown, { childName: kid?.name, kind: shownKind, locale: navigator.language, now: new Date(), timeZone: zone, ...pdfWords });
    } catch {
      finish({ busy: false, error: MAKE_FAILED, note: '', also: '' });
      return;
    }
    try {
      const note = await saveBlobDownload(reportPdfFileName({ childName: kid?.name, kind: shownKind, from: shown.period.from }), bytes, 'application/pdf', t);
      // The note is the phone app's own English sentence (lib/saveBlobDownload.js: native), turned into a key by saveMessage when it is one
      // of the known three. The English-only line (`also`) is shown only after a SAVE that worked, and beside the note, never instead of it.
      finish({ busy: false, error: '', note: saveMessage(note), also: inAppLanguage ? '' : ENGLISH_ONLY });
    } catch (err) {
      finish({ busy: false, error: saveMessage(err?.message) || { key: tk('sleepReport.pdf.saveFailed') }, note: '', also: '' });
    }
  }

  const go = (next) => setSearchParams(next);
  const pickKind = (next) => { if (next !== kind) go(reportQuery(next, date)); };

  const back = { to: `/children/${id}`, label: kid?.name || t('sleepReport.child') };
  const prevOk = Boolean(report) && !empty && canGoPrevious(report);
  const nextOk = Boolean(report) && !empty && canGoNext(report);
  const word = periodWord(kind);

  return (
    <>
      <AppHeader title={t('sleepReport.title')} back={back} />
      <main className="app-main report-page">
        {!empty && (
          <div className="report-controls">
            <div className="report-controls__row">
              <div className="seg-track report-seg" role="group" aria-label={t('sleepReport.length')}>
                {KIND_BUTTONS.map((b) => (
                  <button key={b.kind} type="button" className={`seg-track__btn${kind === b.kind ? ' seg-track__btn--active' : ''}`}
                    aria-pressed={kind === b.kind} onClick={() => pickKind(b.kind)}>{t(b.labelKey)}</button>
                ))}
              </div>
              {/* Disabled until there is a report on screen to save: while loading and after a failed request there is none. (A child with no
                  saved night at all has no controls row, so no button either.) */}
              <div className="report-controls__actions">
                <button type="button" className="btn btn-secondary" disabled={!report || pdf.busy} onClick={downloadPdf}>
                  <Download size={16} aria-hidden="true" /> {pdf.busy ? t('sleepReport.preparing') : t('sleepReport.download')}
                </button>
              </div>
            </div>
            {pdf.error && <p className="report-note" role="alert">{messageText(t, pdf.error)}</p>}
            {(pdf.note || pdf.also) && (
              <p className="report-note" role="status">
                {[pdf.note, pdf.also].filter(Boolean).map((message, i) => (
                  <Fragment key={i}>{i > 0 && <br />}{messageText(t, message)}</Fragment>
                ))}
              </p>
            )}
            <div className="report-nav">
              <button type="button" className="report-nav__btn" aria-label={word === 'month' ? t('sleepReport.prev.month') : t('sleepReport.prev.week')} disabled={!prevOk}
                onClick={() => go(reportQuery(kind, previousPeriodDate(report.period)))}>
                <ChevronLeft size={20} aria-hidden="true" />
              </button>
              <h2 className="report-nav__title" aria-live="polite">
                {report ? periodTitle(kind, report.period.from, report.period.to, display, t) : (loading ? t('sleepReport.loading') : '')}
              </h2>
              <button type="button" className="report-nav__btn" aria-label={word === 'month' ? t('sleepReport.next.month') : t('sleepReport.next.week')} disabled={!nextOk}
                onClick={() => go(reportQuery(kind, nextPeriodDate(report.period)))}>
                <ChevronRight size={20} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Loading, failed and empty are three different screens (docs/design-language.md, #375): none of them stands in for another. */}
        {loading && <div className="card"><div className="empty-state" role="status">{t('sleepReport.loadingReport')}</div></div>}
        {current?.error && <LoadFailed whatKey={tk('sleepReport.thisReport')} error={messageText(t, current.error)} onRetry={() => setRetry((n) => n + 1)} />}
        {empty && <EmptyReport />}
        {report && !empty && <ReportBody report={report} kind={kind} childId={id} />}
      </main>
    </>
  );
}

// The child has no saved night at all (the server's `earliest_night_date` is null), which is not a failed request and not a
// quiet week: nothing has been recorded yet, so there is nothing to step through.
function EmptyReport() {
  const t = useT();
  return (
    <div className="card">
      <div className="empty-state">
        <strong>{t('sleepReport.noNights')}</strong>
        <p>{t('sleepReport.noNightsBody')}</p>
      </div>
    </div>
  );
}

function ReportBody({ report, kind, childId }) {
  const t = useT();
  const display = useDisplay();
  const { summary, nights } = report;
  // `t` is in the dependencies: the slots hold words (a gap's reason, a stub's), and a language that finishes loading after the first
  // render must reach them.
  const model = useMemo(() => chartModel(report, t), [report, t]);
  const gaps = gapSummary(model.slots, t);
  // The figures, the "not enough nights" test and the sentences are worked out in lib/reportFormat.js, shared with the PDF
  // (lib/reportLayout.js), so the two cannot word the same report differently.
  const figures = reportFigures(report);
  const { tiles, insufficient, counted } = figures;
  const soFar = soFarText(report, kind, figures, t);

  return (
    <>
      {soFar && <p className="report-note" role="status">{soFar}</p>}
      {figures.contextChanged && <p className="report-note">{contextChangedText(kind, t)}</p>}

      {insufficient ? <Insufficient text={insufficientText(kind, figures, t)} /> : (
        <>
          <section aria-labelledby="report-typical-h">
            <h2 className="section-title" id="report-typical-h">{t('sleepReport.typical')}</h2>
            <dl className="report-tiles">
              {tiles.map((tile) => <Tile key={tile.spec.key} spec={tile.spec} figure={tile.figure} comparison={tile.comparison} counted={counted} />)}
            </dl>
            <p className="report-hint">{comparedWithText(report, kind, display, t)}</p>
          </section>
          <Extremes summary={summary} childId={childId} />
        </>
      )}

      <section className="card report-card" aria-labelledby="report-nights-h">
        <h2 className="card-heading" id="report-nights-h">{t('sleepReport.nightByNight')}</h2>
        <p className="report-hint">
          {model.mode === 'score' ? t('sleepReport.barHint.score') : t('sleepReport.barHint.time')}
          {' '}{t('sleepReport.tapHint')}
        </p>
        <NightBars childId={childId} kind={kind} slots={model.slots} />
        {gaps && <p className="report-hint report-hint--after">{gaps}</p>}
      </section>

      <DriftCard nights={nights} summary={summary} />

      <div className="report-est">
        <Moon size={13} aria-hidden="true" /> {estimateNoteText(t)}
      </div>
    </>
  );
}

function Insufficient({ text }) {
  const t = useT();
  return (
    <div className="card report-insufficient" role="status">
      <h2 className="card-heading">{t('sleepReport.notEnough')}</h2>
      <p>{text}</p>
    </div>
  );
}

// One figure: the typical value in tabular numbers, then the change against the previous period as an arrow AND words. A figure
// the server calls not ready says why in words (notReadyWords), never a dash or a zero.
function Tile({ spec, figure, comparison, counted }) {
  const t = useT();
  const display = useDisplay();
  const text = figure?.ready ? typicalText(spec.key, figure.value, display, t) : null;
  if (text === null) {
    return (
      <div className="report-tile">
        <dt className="report-tile__label">{t(spec.labelKey)}</dt>
        <dd className="report-tile__value report-tile__value--none">{notReadyWords(figure, counted, t)}</dd>
      </div>
    );
  }
  const change = changeText(spec.change, comparison, t, display);
  const Arrow = TREND_ICON[change.trend] || Minus;
  const isScore = spec.key === 'score';
  const band = isScore ? bandOfValue(figure.value) : null;
  const wordForBand = band ? bandWord({ band }, t) : null;
  const spread = spec.change === 'clock' ? spreadText(figure.spread, t) : null;
  return (
    <div className="report-tile">
      <dt className="report-tile__label">{t(spec.labelKey)}</dt>
      <dd className="report-tile__value">
        {band && <span className={`report-tile__mark report-tile__mark--${band}`} aria-hidden="true" />}
        <span className="report-tile__num">{text}</span>
        {spec.unitKey && <span className="report-tile__unit">{t(spec.unitKey)}</span>}
        {wordForBand && <span className="report-tile__unit">{wordForBand}</span>}
      </dd>
      {spread && <dd className="report-tile__sub">{spread}</dd>}
      <dd className={`report-tile__change report-tile__change--${change.trend}`}>
        <Arrow size={14} aria-hidden="true" /> <span>{change.text}</span>
      </dd>
    </div>
  );
}

// The two ends of the period, each a link to that night. Hidden when the server sends neither (fewer nights than it will rank).
// Which rows and what they say is extremeRows (lib/reportFormat.js), shared with the PDF.
function Extremes({ summary, childId }) {
  const t = useT();
  const display = useDisplay();
  const rows = extremeRows(summary, t);
  if (!rows.length) return null;
  return (
    <div className="card report-links">
      {rows.map(({ night, label, value }) => (
        <NavRow key={label} to={`/children/${childId}/sleep?date=${night.date}`} Icon={Moon} label={label}
          sub={formatDayKey(night.date, { weekday: 'short', day: 'numeric', month: 'short' }, display)} value={value} />
      ))}
    </div>
  );
}
