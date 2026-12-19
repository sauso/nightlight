import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw } from 'lucide-react';
import { api, SLOW_REQUEST_TIMEOUT_MS } from '../lib/api.js';
import { useAuth } from '../lib/AuthContext.jsx';
import { nightDetailPath, settingsParts } from '../lib/nightView.js';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';
import { durationText } from '../lib/timeWords.js';
import { bold, boldParts, fromServer, messageText } from '../lib/i18nParts.jsx';
import Modal from './Modal.jsx';
import ModalActions from './ModalActions.jsx';

// Words (#1282, phase 2d-2): every phrase of the menu item, the note and the dialog reads from the word files (`recompute.*`). What
// the component keeps in state is a KEY (`{ key, params }`) or the server's text (`{ text }`, English until phase 4), resolved where it
// is drawn, so a language that arrives while the dialog is open still reaches it. The two sentences that name the review button quote
// its words by taking `reviewNight.changeTold` as a placeholder, so the sentence and the button can never disagree. LEFT ENGLISH on
// purpose: the counts in the table (formatting, phase 3c; the clock times and durations follow the language) and the camera names and
// window and zone the settings line quotes (data).

// Durations read as "9h 01m" here, matching the summary card this dialog is comparing against.
function fmtDur(min, t) {
  if (min == null) return null;
  return durationText(t, min);
}

// A night today's settings cannot score (PR 3, plan R1): its dialog offers only the stored-settings re-score.
const unscoredNight = (n) => n?.status === 'no_data' || n?.status === 'no_sleep';

// For example "Saved with: Bed cam, 19:30–07:00, Europe/London. Now: Door cam, 19:30–07:00, Europe/London."
// Only what differs is emphasised: the reader's question is "what changed since this night was saved?".
function SettingsCompare({ contexts }) {
  const t = useT();
  const was = settingsParts(contexts.stored, contexts.camera_names?.stored, t);
  const now = settingsParts(contexts.current, contexts.camera_names?.current, t);
  const differs = {
    camera: contexts.stored.camera_id !== contexts.current.camera_id,
    window: was.window !== now.window,
    tz: was.tz !== now.tz,
  };
  // ONE sentence with the six values in it; the ones that differ are wrapped for bold (bold/boldParts) so the translator may order
  // the sentence as the language needs and the emphasis still lands on exactly those values. `?? ''`: a missing zone reads as nothing.
  const show = (parts, key) => (differs[key] ? bold(parts[key] ?? '') : (parts[key] ?? ''));
  return (
    <>
      {boldParts(t('recompute.compare', {
        wasCamera: show(was, 'camera'), wasWindow: show(was, 'window'), wasTz: show(was, 'tz'),
        nowCamera: show(now, 'camera'), nowWindow: show(now, 'window'), nowTz: show(now, 'tz'),
      }))}
    </>
  );
}

// Admin-only "Recompute this night".
//
// Why it exists: a stored night is written once, the morning after, and never revisited, so after any
// change to the sleep logic the child's "last night" CARD keeps showing the old answer while the sleep
// detail page — which recomputes on every view — shows the new one. They disagree and never converge.
// On 2026-08-29 the stored row said a child fell asleep at 16:56 while the detail page correctly said
// 20:15, and the only way to reconcile it was pasting a fetch into a browser console.
//
// ⚠️ THE BASELINE IS THE STORED ROW, AND THAT IS THE WHOLE POINT. The first cut of this compared the
// page's `night` — which is ALREADY a fresh recompute — against another fresh recompute, so the two
// sides were the same computation and the dialog always reported "exactly the same numbers" while the
// card stayed wrong. `?stored=1` fetches what is actually saved. If this ever regresses to comparing
// against the page's night, the feature silently does nothing.
//
// It shows BEFORE -> AFTER rather than just asking "are you sure?". The comparison is the point: it
// turns an irreversible write into something you can read and judge first, and it is how an improvement
// to the sleep algorithm becomes visible instead of theoretical. The write itself refuses to downgrade
// a scored night (see computeAndStoreNight), so the worst case here is "nothing changed".
//
// ⚠️ A NIGHT A PARENT CORRECTED IS LOCKED (2026-09-30, the owner's rule: once corrected, a night is
// complete and nothing re-scores it). The server refuses the write, and `?stored=1` says so up front as
// `locked`, so the dialog opens on "this night is locked" instead of offering numbers that could never
// be saved. It keys on the server's `locked`, deliberately NOT on `night.corrected` (plan review R8): a
// corrected night whose saved row is missing or unscored is not locked, and this button is its only fix.
//
// ⚠️ THE LOCKED DIALOG USED TO SAY "Removing your correction unlocks it" WITH NOTHING TO REMOVE IT WITH
// (owner, staging, 2026-10). The review screen seeds its asleep and wake inputs with the detector's value, so
// a person who cleared only the in-bed time stayed locked (true_onset_at and true_wake_at still set) and
// nothing said why. "Remove my correction" is that missing control. It is a plain save of the EXISTING review
// route, deliberately and only with the three times, their three frame ids and (only when the stored review
// says no one was in the bed) the flag. See `removeCorrection` for exactly what is and is not sent.
//
// ⚠️ #361 PR 3: A THIRD BASELINE, "the settings this night was saved with". The "before" column is still the
// saved row; what changes is the "after". By default it is the PAGE's night, worked out with TODAY's camera,
// timezone and window (with a parent's correction laid over it, as the page shows it), exactly as before (since
// PR 4a only while the page itself shows today's settings: see the ⚠️ below). Ticking
// "Use the settings this night was saved with" swaps it for a PREVIEW from `?context=stored&raw=1`: the night
// worked out with the camera, timezone and window it was saved with (today's detection rules either way), WITHOUT
// the correction overlay, because a store writes the detector's answer and the dialog must show what Save will
// write. Comparing the saved row with the page's night while saving the replay would preview one thing and write
// another. The choice arrives with `?stored=1` (`contexts`), so opening the dialog costs no extra request.
//   - The box starts UNTICKED every time the dialog opens, and an unticked save sends exactly today's URL (no
//     `context` at all): the owner chose today's settings as the default (2026-10-20, #361 Q4).
//   - It is offered only when the saved settings are usable AND differ from today's (camera, timezone or
//     window). A night saved before the app recorded its settings, or whose record can't be read, shows the
//     box disabled with the reason, so the option is not silently missing; identical settings show nothing.
//   - Save sends `expect_context` (the exact record the dialog was shown): another phone that re-saves the night
//     in between makes the server answer 409 rather than store numbers nobody previewed (plan R2).
//   - On a night today's settings cannot score (`no_data`, `no_sleep`) this control used to be absent, so the
//     night the feature exists for (a camera turned off since) could not reach it (plan R1). There it renders
//     ONLY after its own `?stored=1` finds usable, differing saved settings on an unlocked night (otherwise the
//     page looks exactly as before), and the dialog offers only the stored-settings path: a save with today's
//     settings could at best store "no data" again (over a scored row it is refused, `would_downgrade`), and
//     comparing the saved row with "no data" means nothing.
//
// ⚠️ #361 PR 4a: THE PAGE'S NIGHT IS NO LONGER ALWAYS TODAY'S SETTINGS. A finished night whose saved settings differ
// from today's is shown WITH the saved ones (the server says so in `night.scoring_view`). The unticked "after" column
// still has to mean "today's settings", so whenever `scoring_view` is present the dialog fetches its own TODAY'S
// preview (`?context=current&raw=1`) when it opens, and uses THAT as the unticked baseline, and to decide whether
// today's settings can score the night at all (the no_data / no_sleep restriction above), never the page's night
// (plan R4, both plan reviewers: a stored view `ok` over a today's `no_data` would otherwise offer a Save that is
// certain to be refused with the false "aged out"; a stored view `no_data` over a today's `ok` would say "today's
// settings find no data"). With no `scoring_view` the page's night is today's settings, the baseline as before.
//   - After ANY save the page goes back to its default view (`onSettingsViewChange('auto')`) and is re-read in it:
//     the row just written is now what the card shows, and the default view shows exactly that row's settings (a
//     stored-settings save keeps the saved settings, which still differ, so they are replayed; a today's-settings
//     save writes today's, so there is nothing to replay). PR 3's line "this page still works the night out with
//     today's settings" is gone with the premise that made it true.
//   - "Remove my correction" re-reads the page in the view it is ALREADY in (`settingsView`): removing a correction
//     changes no settings, so it must not flip what the page is showing.
//
// ⚠️ UI refresh PR E: THE CONTROL LIVES IN THE SLEEP PAGE'S "⋯" MENU, NOT IN THE NIGHT CARD. This component is mounted ONCE
// by the page (not inside each night state's card, as it was) and keeps owning everything it owned: the visibility rules,
// the reads, the dialog. Two props tie it to the menu:
//   - `menuSlot`: the DOM element inside the open menu where the "Recompute this night" item goes (null while the menu is
//     closed). The item is PORTALED there, so the dialog's state survives the menu closing (a menu that unmounts its
//     contents must not take a half-finished recompute with it).
//   - `onAvailable(bool)`: whether this control would be offered at all. The page shows no "⋯" button for a viewer with
//     nothing in the menu, and only this component knows (it is admin-only and, on a night today's settings cannot score,
//     depends on its own read). It reports false again on unmount, so a night that goes away takes the item with it.
// The read-failure message is NOT in the menu: the menu closes on selection, so a message there would be gone before it
// could be read. It stays in the page, where this component is mounted.
export default function RecomputeNight({ childId, date, night, fmtTime, onRecomputed, onCorrectionRemoved,
  settingsView = 'auto', onSettingsViewChange, menuSlot = null, onAvailable }) {
  const t = useT();
  const { user } = useAuth();
  const [stored, setStored] = useState(undefined); // the saved row: undefined = not looked yet, null = none
  const [locked, setLocked] = useState(false);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false); // the "Remove my correction" confirm step, in the modal
  const [busy, setBusy] = useState(false);
  // A message is a key ({ key, params }) or the server's text ({ text }), never a finished sentence: see messageText.
  const [error, setError] = useState(null);
  // #361 PR 3 (see the header): the two contexts from `?stored=1` (null = an older server sent none), the box,
  // the stored-settings preview, and (no_data/no_sleep nights only) whether this control is offered at all.
  const [contexts, setContexts] = useState(null);
  const [useStoredSettings, setUseStoredSettings] = useState(false);
  const [preview, setPreview] = useState(null);
  const [offered, setOffered] = useState(false);
  // #361 PR 4a (plan R4): today's-settings preview, fetched when the dialog opens on a page that is showing a night
  // with its saved settings (`night.scoring_view`). null otherwise.
  const [todayPreview, setTodayPreview] = useState(null);

  const isAdmin = user?.role === 'admin';
  // From the PAGE's night: whether the control is offered at all, and its layout (see the R1 effect below).
  const unscored = unscoredNight(night);
  const inProgress = !!night?.in_progress;
  // Plan R4: the page's night is today's settings only when the server did not say otherwise.
  const pageShowsSaved = !!night?.scoring_view;
  // Today's preview, read raw (`raw=1`): what a today's-settings save would store. Fetched only while unlocked.
  const readTodayPreview = () => api.get(`/children/${childId}/sleep/${date}?context=current&raw=1`, { timeoutMs: SLOW_REQUEST_TIMEOUT_MS });
  // Plan R1: one read, admin only, and only on a night today's settings cannot score. Any failure, or an answer
  // without usable differing settings, leaves the control hidden: the page then looks exactly as before.
  useEffect(() => {
    setOffered(false);
    if (!isAdmin || !unscored || inProgress || !childId || !date) return undefined;
    let alive = true;
    api.get(`/children/${childId}/sleep/${date}?stored=1`)
      .then((r) => {
        if (alive) setOffered(r?.locked !== true && r?.contexts?.stored_state === 'ok' && r?.contexts?.differs === true);
      })
      .catch(() => { /* not offered */ });
    return () => { alive = false; };
  }, [isAdmin, unscored, inProgress, childId, date]);

  // The one definition of "this control is offered", used for the early return below AND reported to the menu.
  const available = isAdmin && !!childId && !!date && !night?.in_progress && !(unscored && !offered);
  useEffect(() => {
    onAvailable?.(available);
    return () => onAvailable?.(false);
  }, [available, onAvailable]);

  if (!available) return null;

  const closeDialog = () => {
    setOpen(false);
    setConfirming(false);
  };

  // Clears the person's correction so the night can be recomputed, and keeps everything else they said.
  //
  // ⚠️ WHAT IS SENT IS THE WHOLE POINT. The review route reads `undefined` (key omitted) as "keep what is
  // stored" and `null` as "clear it" (sleepReviews.previewNightReview, `pick`), so this body names ONLY the
  // six time fields, each null. No verdicts, reasons, note or computed_* are sent, so the person's answers
  // about the events, their note and what the app showed them at the time all survive. Sending them "to be
  // safe" would re-save them as this person's answer, and a note re-sent from a stale page would overwrite
  // a newer one.
  //
  // The flag is the one exception, and it is conditional: "no one was in the bed" and the times are mutually
  // exclusive on the server, and with the times all null a stored flag would simply stay set (the night
  // would still be locked). `nobody_in_bed: false` is sent ONLY when the stored review has it, because
  // sending it also counts as an answer on the server (it resets a dismissal and puts the sender's name on
  // the review), which clearing three times does not. The stored review is read fresh here, not taken from
  // the page's night: that one is overlaid and goes stale on a second phone.
  const removeCorrection = async () => {
    setBusy(true);
    setError(null);
    try {
      const review = await api.get(`/children/${childId}/review/${date}`);
      const body = {
        true_onset_local: null,
        true_wake_local: null,
        true_in_bed_local: null,
        true_onset_transition_id: null,
        true_wake_transition_id: null,
        true_in_bed_transition_id: null,
      };
      // Strictly `=== 1`: the same reading as the server's saidNobody, so a value it would not treat as the
      // flag does not make this send an answer it did not need to.
      if (review?.review?.nobody_in_bed === 1) body.nobody_in_bed = false;
      await api.put(`/children/${childId}/review/${date}`, body);
    } catch (e) {
      // Nothing was removed: the dialog stays locked and says why.
      setError(fromServer(e?.message) || { key: tk('recompute.error.removeFailed') });
      setBusy(false);
      return;
    }
    // The save is done, so anything on the page that quotes the correction is stale from here on, whether
    // or not the refresh below works. The detail page's "Thanks — that's recorded" receipt is the one:
    // arriving from a save and pressing Recompute is the natural route to this dialog, and the receipt
    // would go on telling the person the times they have just removed were recorded.
    onCorrectionRemoved?.();
    try {
      // Re-read the saved row so the dialog moves from "locked" to the ordinary before/after preview. The
      // server's `locked` is the authority again, not an assumption that the save worked: a second phone
      // that corrected the night in between would leave it locked, and the dialog must say so.
      const r = await api.get(`/children/${childId}/sleep/${date}?stored=1`);
      // Unlocked now, the dialog shows the before/after comparison, so it needs today's baseline (plan R4).
      const todayRead = pageShowsSaved && r?.locked !== true ? await readTodayPreview() : null;
      setStored(r?.night ?? null);
      setLocked(r?.locked === true);
      setContexts(r?.contexts ?? null);
      setTodayPreview(todayRead ?? null);
      setConfirming(false);
      // The normal (overlaid) read, as `save` does: the page then shows the detector's own night, in the view it
      // was already in (see the header: removing a correction changes no settings).
      const overlaid = await api.get(nightDetailPath(childId, date, settingsView));
      onRecomputed?.(overlaid);
    } catch (e) {
      // The removal HAPPENED (the PUT above succeeded), so this must not read as a failed removal.
      // Two whole sentences: with the failure's own words (the server's or the browser's, English until phase 4) and without any.
      setError(e?.message
        ? { key: tk('recompute.error.removedNoRefresh'), params: { reason: e.message } }
        : { key: tk('recompute.error.removedNoRefreshNetwork') });
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  // Today's settings for this night, as the dialog compares them (plan R4): the page's night, unless the page is
  // showing the saved settings, in which case the dialog's own today's preview. `todayUnscored` is the PR 3
  // no_data / no_sleep restriction, judged on THAT, never on the page's night.
  const today = pageShowsSaved ? todayPreview : night;
  const todayUnscored = unscoredNight(today);
  // What the "after" column is (the third baseline, see the header): the stored-settings preview while the box is
  // ticked, else today's settings. No table while a preview is loading or names a camera that is gone. (An
  // unscored night's today's-settings side shows its explanation instead of the table, and `canSave` refuses it.)
  const afterNight = useStoredSettings ? preview : today;
  const previewGone = useStoredSettings && preview?.scoring?.problem === 'camera_deleted';
  const showTable = !!afterNight && !previewGone;
  const rows = open && stored && showTable ? [
    [t('recompute.row.fellAsleep'), fmtTime(stored.onset_at), fmtTime(afterNight.onset_at)],
    [t('recompute.row.woke'), fmtTime(stored.wake_at), fmtTime(afterNight.wake_at)],
    [t('recompute.row.asleep'), fmtDur(stored.asleep_minutes, t), fmtDur(afterNight.asleep_minutes, t)],
    [t('recompute.row.awake'), fmtDur(stored.awake_minutes, t), fmtDur(afterNight.awake_minutes, t)],
    [t('recompute.row.wakeUps'), String(stored.wake_count ?? 0), String(afterNight.wake_count ?? 0)],
  ] : [];
  const changed = !locked && rows.some(([, before, after]) => before !== after);
  const nothingSaved = !locked && open && stored === null;
  // The settings choice, on an unlocked night with a saved row. 'offer': usable saved settings that differ from
  // today's. 'none' (a legacy row: no record) and 'unreadable': shown disabled, with the reason. Identical
  // settings, or no `contexts` from the server: no choice at all.
  let choice = null;
  if (!locked && stored && contexts) {
    if (contexts.stored_state === 'ok' && contexts.differs) choice = 'offer';
    else if (contexts.stored_state === 'none' || contexts.stored_state === 'unreadable') choice = contexts.stored_state;
  }
  // Unscored nights offer ONLY the stored-settings save (plan R1): unticked, their saved row against today's "no
  // data" would read as a change, and a "Save this night" for a row that vanished since the offer would store
  // today's "no data". A preview whose camera is gone builds no table, so `changed` is already false there.
  const canSave = !locked && !(todayUnscored && !useStoredSettings) && (changed || nothingSaved);

  // Ticking fetches the stored-settings preview; unticking goes back to today's settings (`today` above).
  // The box is disabled while a request runs, so two previews cannot race.
  const chooseStored = async (checked) => {
    setError(null);
    setPreview(null);
    setUseStoredSettings(checked);
    if (!checked) return;
    setBusy(true);
    try {
      // `raw=1`: no correction overlay, so this is what a store would write (see the header).
      const r = await api.get(`/children/${childId}/sleep/${date}?context=stored&raw=1`, { timeoutMs: SLOW_REQUEST_TIMEOUT_MS });
      setPreview(r ?? null);
    } catch (e) {
      // A 400 `no_stored_context` means the server no longer has usable settings for this night (another phone
      // changed it after this dialog opened): say so in the server's words and go back to today's settings.
      setUseStoredSettings(false);
      setError(fromServer(e?.message) || { key: tk('recompute.error.storedFailed') });
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    const withStored = useStoredSettings;
    // Ticked: the stored settings, bound to the exact record this dialog was shown (`expect_context`, plan R2).
    // Unticked: NOTHING is added, so the request is byte-for-byte the one this dialog always sent.
    const storedSettings = withStored
      ? `&context=stored&expect_context=${encodeURIComponent(stored?.scoring_context ?? '')}`
      : '';
    try {
      // ⚠️ `?store=1` is RAW BY DESIGN (see the route's own comment in children.js): it reports what the
      // detector just saved to sleep_nights, not what the page should show. A parent's correction — a
      // typed time, or "no one was in the bed" — lives in sleep_reviews and is laid over every NORMAL
      // read of a night. Passing the store response straight to `onRecomputed` used to repaint the
      // screen with the detector's raw answer the instant you recomputed, silently undoing whatever
      // correction was showing a moment before — true for a time correction already, and it would have
      // been just as true for the new flag if this had not been fixed (plan review R3). Re-fetching the
      // normal route after the write is what keeps the overlay in force.
      // #361 PR 4a (plan R4): the re-read is the page's DEFAULT view whichever settings were saved, and the page is
      // told to go back to it, so what it shows is the row just written (see the header).
      await api.get(`/children/${childId}/sleep/${date}?store=1&detail=1${storedSettings}`, { timeoutMs: SLOW_REQUEST_TIMEOUT_MS });
      const overlaid = await api.get(nightDetailPath(childId, date, 'auto'));
      onSettingsViewChange?.('auto');
      onRecomputed?.(overlaid);
      setOpen(false);
      setStored(undefined); // force a fresh look next time
    } catch (e) {
      if (e?.data?.reason === 'no_stored_context') {
        setUseStoredSettings(false);
        setPreview(null);
      }
      setError(fromServer(e?.message) || { key: tk('recompute.error.saveFailed') });
    } finally {
      setBusy(false);
    }
  };

  // The menu item (and the note that explains it on a corrected night). Rendered into `menuSlot`, see the header.
  const trigger = (
    <>
      <button
        type="button"
        role="menuitem"
        className="more-menu__item"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const r = await api.get(`/children/${childId}/sleep/${date}?stored=1`);
            // Plan R4: on a page showing the saved settings, today's baseline comes from its own read. Not on a
            // locked night (no comparison is shown there).
            const todayRead = pageShowsSaved && r?.locked !== true ? await readTodayPreview() : null;
            setStored(r?.night ?? null);
            // Strictly `true`: a server from before this field sends nothing, which must read as unlocked.
            setLocked(r?.locked === true);
            setContexts(r?.contexts ?? null);
            setTodayPreview(todayRead ?? null);
            // Every opening starts on today's settings (#361 Q4): the choice is never remembered.
            setUseStoredSettings(false);
            setPreview(null);
            setConfirming(false);
            setOpen(true);
          } catch (e) {
            setError(fromServer(e?.message) || { key: tk('recompute.error.readFailed') });
          } finally {
            setBusy(false);
          }
        }}
      >
        <RefreshCw size={16} aria-hidden="true" /> {t('recompute.menuItem')}
      </button>
      {/* A corrected night shows the person's times, not ours, so the button can look broken: the owner
          pressed it expecting a wrong time to be replaced, and nothing visible happened. Say where the
          times come from and where to change them. It used to add that recomputing "will not change what
          is shown", which read as harmless; since the lock a corrected night is usually not recomputed at
          all, and the dialog says so when it is locked. This line only makes claims true of every
          corrected night: recomputing never replaces a person's own times. */}
      {night?.corrected && (
        <div className="sleep-detail__recompute-note">
          {/* #521: Recompute is now reachable on a night flagged "no one was in the bed", where there are no
              times to speak of; "these times" would be false there. */}
          {boldParts(t(night.nobody_in_bed ? tk('recompute.note.nobody') : tk('recompute.note.times'), { action: bold(t('reviewNight.changeTold')) }))}
        </div>
      )}
    </>
  );

  return (
    <>
      {menuSlot && createPortal(trigger, menuSlot)}
      {/* The read-failure message, where the page can show it after the menu has closed (see the header). */}
      {error && !open && <div className="sleep-detail__recompute-error" role="alert">{messageText(t, error)}</div>}
      {open && (
        <Modal title={t('recompute.title')} onClose={() => !busy && closeDialog()}>
          {locked && confirming ? (
            // The confirm step lives INSIDE this modal (never window.confirm). It says what the button does
            // and, as important, what it does not: the event answers and the note stay. It must also say that
            // the times are REMOVED rather than hidden (nothing brings them back; "enter them again" is the
            // only way to a correction after this), that the recompute is the app's own estimate and may be
            // wrong (the very thing the person overruled), and that saving a correction locks the night
            // again. Owner's wording requirement for this step.
            <>
              <p style={{ marginTop: 0 }}>
                {t('recompute.confirm.removes')}
              </p>
              <p>
                {t('recompute.confirm.estimate')}
              </p>
            </>
          ) : locked ? (
            <p style={{ marginTop: 0 }}>
              {boldParts(t('recompute.locked', { action: bold(t('reviewNight.changeTold')) }))}
            </p>
          ) : nothingSaved && todayUnscored ? (
            // The offer was made from a saved row that has gone since (another phone, a removed child): there are
            // no saved settings left to use, and today's give this night nothing to save.
            <p style={{ marginTop: 0 }}>
              {t('recompute.nothingSavedGone')}
            </p>
          ) : nothingSaved ? (
            <p style={{ marginTop: 0 }}>
              {t('recompute.nothingSaved')}
            </p>
          ) : (
            <>
              {/* #361 PR 3: the settings choice (see the header). A real checkbox in a label, so it is
                  reachable by keyboard and named for a screen reader; disabled, with the reason beside it, when
                  this night has no usable record of its settings. */}
              {choice && (
                <div className="recompute-choice">
                  <label className="recompute-choice__option">
                    <input type="checkbox" checked={useStoredSettings} disabled={choice !== 'offer' || busy}
                      onChange={(e) => chooseStored(e.target.checked)} />
                    {t('recompute.useSaved')}
                  </label>
                  {choice === 'offer' ? (
                    <>
                      <div className="recompute-choice__help"><SettingsCompare contexts={contexts} /></div>
                      <div className="recompute-choice__help">{t('recompute.sameRules')}</div>
                    </>
                  ) : (
                    <div className="recompute-choice__help">
                      {choice === 'none'
                        ? t('recompute.savedBefore')
                        : t('recompute.unreadable')}
                    </div>
                  )}
                </div>
              )}
              {useStoredSettings && !preview ? (
                busy && <p style={{ marginTop: 0 }}>{t('recompute.working')}</p>
              ) : previewGone ? (
                <p style={{ marginTop: 0 }}>
                  {t('recompute.cameraGone')}
                </p>
              ) : todayUnscored && !useStoredSettings ? (
                // Plan R1: today's settings give this night nothing to compare (plan R4: judged on today's
                // settings themselves, which the page may not be showing).
                <p style={{ marginTop: 0 }}>
                  {t(today?.status === 'no_sleep' ? tk('recompute.todayNoSleep') : tk('recompute.todayNoData'))}
                </p>
              ) : changed ? (
                <>
                  <p style={{ marginTop: 0 }}>
                    {t('recompute.changed')}
                  </p>
                  <div className="recompute-diff">
                    {rows.map(([label, before, after]) => (
                      <div key={label} className={`recompute-diff__row${before === after ? '' : ' is-changed'}`}>
                        <span className="recompute-diff__label">{label}</span>
                        <span className="recompute-diff__was">{before || '—'}</span>
                        <span className="recompute-diff__arrow" aria-hidden="true">→</span>
                        <span className="recompute-diff__now">{after || '—'}</span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p style={{ marginTop: 0 }}>
                  {t('recompute.matches')}
                </p>
              )}
            </>
          )}
          {error && <div className="sleep-detail__recompute-error">{messageText(t, error)}</div>}
          <ModalActions>
            {locked && confirming ? (
              <>
                <button type="button" className="btn btn-secondary" onClick={() => { setConfirming(false); setError(null); }} disabled={busy}>
                  {t('recompute.keep')}
                </button>
                <button type="button" className="btn btn-danger" onClick={removeCorrection} disabled={busy}>
                  {busy ? t('recompute.removing') : t('recompute.remove')}
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-secondary" onClick={closeDialog} disabled={busy}>
                {canSave ? t('recompute.cancel') : t('recompute.close')}
              </button>
            )}
            {locked && !confirming && (
              <button type="button" className="btn btn-secondary" onClick={() => { setError(null); setConfirming(true); }} disabled={busy}>
                {t('recompute.remove')}
              </button>
            )}
            {canSave && (
              <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
                {busy ? t('recompute.saving') : nothingSaved ? t('recompute.saveNight') : t('recompute.saveNumbers')}
              </button>
            )}
          </ModalActions>
        </Modal>
      )}
    </>
  );
}
