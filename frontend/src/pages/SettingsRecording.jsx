import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useLater } from '../lib/useLater.js';
import { useSettings } from '../lib/SettingsContext.jsx';
import { useSettingsDraft } from '../lib/useSettingsDraft.js';
import AppHeader from '../components/AppHeader.jsx';
import SwitchRow from '../components/SwitchRow.jsx';
import UnsavedNotice from '../components/UnsavedNotice.jsx';
import Modal from '../components/Modal.jsx';
import ModalActions from '../components/ModalActions.jsx';
import { useHomeTime, useDisplay } from '../lib/useHomeTime.js';
import { bytesText } from '../lib/numberWords.js';
import { loadDraft } from '../lib/formDraft.js';
import { useDraftKey, useFormDraft } from '../lib/useFormDraft.js';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';
import { bold, boldParts, markedParts, fromServer, messageText } from '../lib/i18nParts.jsx';

// Words (#1282, phase 2e): `settingsRecording.*`. What stays English on purpose: the day the oldest clip is from (home.day: a date, phase 3), "UnsavedNotice" and the dialog's own
// close button (shared parts: phase 2g), and what the server said when a save failed (err.message, shown as it came: phase 4).
// A message kept in state (the page's error, the dialog's) holds a KEY or { text }, resolved where it is drawn (messageText), so a
// language that arrives while it is on screen reaches it.

// Recording settings — split into the app's two genuinely different kinds of recording:
//   * Automatic clips: captured for you when a detection fires, and aged out by retention.
//   * On-demand recordings: captured because you pressed Record, and kept until you delete them.
// They share the same underlying buffer but answer to different settings and different rules, so
// mixing them into one block (as they were when this lived under General) read as one confusing
// feature with two pre-rolls.

// Not a number reads "—"; a tiny size reads "0 KB" here (the clip list says "1 KB"), as it always has.
function fmtBytes(b, t, display) {
  return bytesText(b, t, display) || '—';
}

// #392: the Storage card. Three MUTUALLY EXCLUSIVE categories and a total made of exactly those three. The old readout
// printed "recordings" (which already contained the wake clips) and then "wake clips" again, and a "used" headline that
// was alert clips only, so it read 0 beside non-zero recordings. Manual recordings come from the server's own subtotal;
// a server that predates it (an older image behind a newer UI) is derived as all-recordings minus wake clips, the same
// split. The Storage cap and Keep-clips-for limits delete ALERT clips only, hence the closing sentence.
function StorageCard({ storage }) {
  const t = useT();
  const display = useDisplay();
  const sizeOf = (b) => fmtBytes(b, t, display);
  const wake = storage.wakeClips || { count: 0, bytes: 0 };
  const protectedCount = (storage.protectedAlertClips || 0) + (storage.protectedWakeClips || 0);
  const protectedBytes = (storage.protectedAlertBytes || 0) + (storage.protectedWakeBytes || 0);
  // Never negative: an old server that answered without recordingBytes must read as "none", not as minus the wake bytes.
  const manual = storage.manualRecordings
    || { count: Math.max(0, (storage.recordingCount || 0) - (wake.count || 0)), bytes: Math.max(0, (storage.recordingBytes || 0) - (wake.bytes || 0)) };
  const alertKnown = typeof storage.usedBytes === 'number' && isFinite(storage.usedBytes);
  // usedBytes now counts only unprotected alert clips: exactly the population governed by the cap (#932).
  const total = alertKnown ? storage.usedBytes + (manual.bytes || 0) + (wake.bytes || 0) : null;
  return (
    <div className="card">
      <h2 className="card-heading">{t('settingsRecording.storage.heading')}</h2>
      {/* Each line is ONE whole sentence per variant (a count and a size are values inside it, the size in bold), never a lead plus
          a tail joined in code: a language may order the pieces differently. The sizes are formatted by fmtBytes (lib/numberWords.js). */}
      <div className="storage-readout">
        <div>{typeof storage.clipCount === 'number'
          ? boldParts(t('settingsRecording.storage.alertClipsCounted', { size: bold(sizeOf(storage.usedBytes)), count: storage.clipCount }))
          : boldParts(t('settingsRecording.storage.alertClips', { size: bold(sizeOf(storage.usedBytes)) }))}</div>
        <div>{boldParts(t('settingsRecording.storage.manualRecordings', { size: bold(sizeOf(manual.bytes)), count: manual.count || 0 }))}</div>
        <div>{storage.protectedWakeClips > 0
          ? boldParts(t('settingsRecording.storage.wakeClipsProtected', { size: bold(sizeOf(wake.bytes)), count: wake.count || 0, protected: storage.protectedWakeClips }))
          : boldParts(t('settingsRecording.storage.wakeClips', { size: bold(sizeOf(wake.bytes)), count: wake.count || 0 }))}</div>
        {protectedCount > 0 && <div>{boldParts(t('settingsRecording.storage.protected', { size: bold(sizeOf(protectedBytes)), count: protectedCount }))}</div>}
        <div>{typeof storage.freeBytes === 'number' && isFinite(storage.freeBytes)
          ? boldParts(t('settingsRecording.storage.totalFree', { size: bold(sizeOf(total)), free: sizeOf(storage.freeBytes) }))
          : boldParts(t('settingsRecording.storage.total', { size: bold(sizeOf(total)) }))}</div>
        <div className="camera-tile__sub">
          {t('settingsRecording.storage.help')}
        </div>
        <div className="camera-tile__sub" style={{ wordBreak: 'break-all' }}>
          {/* The path is a value shown as code, cut out of the sentence by the marker (a translator can move it). A path that is
              missing reads as nothing, as the old <code>{storage.path}</code> did. */}
          {markedParts(
            storage.ok
              ? t('settingsRecording.storage.savingTo', { path: bold(storage.path ?? '') })
              : t('settingsRecording.storage.savingToUnmapped', { path: bold(storage.path ?? '') }),
            (text, index) => <code key={index}>{text}</code>,
          )}
        </div>
      </div>
    </div>
  );
}

// ONE save model for the whole page (#391): every control here, switches included, is a draft until
// "Save changes" is pressed, and an "Unsaved changes" notice says so while any of them differs from what is
// stored. The "Show a Record button" switch used to write the moment it was flipped while the wake-clip
// switch beside it waited for Save, so two identical-looking pills committed differently and someone who
// turned wake-ups off and left the page could believe recording had stopped. Nothing here claims a feature
// is off until the save that turned it off has succeeded.
//
// Every field this page edits, with the default the screen SHOWS when nothing is stored. Booleans are
// normalised (the database hands back 1/0, the switch hands back true/false) so toggling a switch twice
// reads as "no change" rather than as 1 -> true. The same list is what a reload-surviving draft may store
// (#377): all numbers and booleans, no secrets on this page.
const DRAFT_FIELDS = [
  'clip_pre_roll_s', 'clip_post_roll_s', 'clip_retention_days', 'clip_retention_max_gb',
  'wake_clips_enabled', 'wake_clip_seconds', 'wake_clip_retention_days', 'classify_alert_audio',
  'ondemand_enabled', 'ondemand_pre_roll_s', 'ondemand_max_duration_s',
];

function valuesOf(src) {
  return {
    clip_pre_roll_s: src.clip_pre_roll_s ?? 5,
    clip_post_roll_s: src.clip_post_roll_s ?? 15,
    clip_retention_days: src.clip_retention_days ?? 14,
    clip_retention_max_gb: src.clip_retention_max_gb ?? 5,
    wake_clips_enabled: !!(src.wake_clips_enabled ?? true),
    wake_clip_seconds: src.wake_clip_seconds ?? 30,
    wake_clip_retention_days: src.wake_clip_retention_days ?? 14,
    classify_alert_audio: Number(!!(src.classify_alert_audio ?? 1)),
    ondemand_enabled: !!(src.ondemand_enabled ?? true),
    ondemand_pre_roll_s: src.ondemand_pre_roll_s ?? 30,
    ondemand_max_duration_s: src.ondemand_max_duration_s ?? 120,
  };
}

// A retention field as a whole number in 0..max, or null. Plain digits only, and the SAME ranges routes/settings.js
// enforces (days 0-365, cap 0-2000 GB). WHY a strict test rather than Number(): the server stores these with
// parseInt, which reads "1e2" as 1 where Number() reads it as 100. A screen that judged "1e2" as 100 days would
// have skipped the question while the server kept 1 day and the sweep deleted nearly everything (#395 review).
// Anything this refuses is not sent at all, so the client and the server can never read one field two ways.
function wholeLimit(v, max) {
  const s = String(v ?? '').trim();
  return /^\d{1,6}$/.test(s) && Number(s) <= max ? Number(s) : null;
}

export default function SettingsRecording() {
  const t = useT();
  const { settings, refresh, commit, loaded } = useSettings();
  const home = useHomeTime();
  // Server settings vs. this screen's own unsaved edits, kept separate (#449) — see
  // useSettingsDraft.js for why a derived `form` replaced the old setForm(settings) sync effect.
  const draftKey = useDraftKey('settings:recording');
  // Read once on mount: edits typed before a background reload, or before a visit to another screen.
  const [restoredDraft] = useState(() => loadDraft(draftKey, DRAFT_FIELDS));
  const { form, setField, markSaved, discard } = useSettingsDraft(settings, restoredDraft || {});
  const [restored, setRestored] = useState(!!restoredDraft);
  const [storage, setStorage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const later = useLater(); // blanks the "Saved" tick; cancelled when the page goes away (#855)
  const [error, setError] = useState('');
  // The "this will delete clips" confirmation (#395): null when closed, else { preview, payload } where preview is
  // the server's dry run (or null when it could not be fetched) and payload is the EXACT set of values that was
  // previewed. Confirm saves that snapshot, never the live form, so the clips the person was told about are the
  // clips the save acts on even if the form changed while the check or the dialog was open. Its own error, not
  // the page's: a failure of what the dialog's button did belongs inside the dialog (design-language.md, Modal).
  const [deletePrompt, setDeletePrompt] = useState(null);
  const [confirmError, setConfirmError] = useState('');

  // #392: a failed request used to vanish silently (the card was simply absent). The flag is cleared by the next success,
  // and the card shows the last good readout whenever there is one, so a failed refresh after a save never replaces
  // numbers with an error.
  const [storageFailed, setStorageFailed] = useState(false);
  const loadStorage = () => api.get('/settings/clip-storage')
    .then((s) => { setStorage(s); setStorageFailed(false); })
    .catch(() => setStorageFailed(true));
  useEffect(() => { loadStorage(); }, []);

  const shown = valuesOf(form);
  const stored = valuesOf(settings);
  // True while anything on screen differs from what is stored. Derived, so putting a value back clears it.
  //
  // `ready` waits for the server's settings. Until then `settings` is the provider's placeholder, and a
  // draft value that happens to equal a placeholder default would read as "no change" and be cleared from
  // storage, one reload from lost. After a background reload that window is real: the settings request is
  // still in flight when this screen first renders.
  const unsaved = useFormDraft({ key: draftKey, allow: DRAFT_FIELDS, form: shown, baseline: stored, ready: loaded !== false });

  // Back to what is stored: with no drafts, form == stored and useFormDraft removes the stored draft.
  function discardChanges() {
    discard();
    setRestored(false);
  }

  // Save is a two-step when it would delete video. Changing "Keep clips for" or "Storage cap" runs the retention
  // sweep the moment the save lands (routes/settings.js, only when a limit changed), and the sweep enforces BOTH
  // limits: even RAISING one limit deletes clips if storage is already over the other (#395 review). So the
  // decision is not the direction of the change but the answer to "what would this save delete?": whenever a
  // limit differs from what is stored we ask the server's dry run (GET /settings/clip-retention-preview, the same
  // queries the sweep uses) and show the dialog if it reports anything. If the dry run cannot be fetched we ask
  // anyway rather than delete without a word.
  async function save(e) {
    e.preventDefault();
    if (busy) return;
    setError('');
    // Snapshot once, now: the preview, the dialog and the PUT all use these values and no others.
    const payload = { ...shown };
    const days = wholeLimit(payload.clip_retention_days, 365);
    const maxGb = wholeLimit(payload.clip_retention_max_gb, 2000);
    // Same wording as the server's own 400s. Refused here so a value the server would read differently from this
    // screen (see wholeLimit) is never sent.
    // (Held as keys, not sentences: see the note at the top of the file.)
    if (days === null) {
      setError({ key: tk('settingsRecording.error.keepDays') });
      return undefined;
    }
    if (maxGb === null) {
      setError({ key: tk('settingsRecording.error.storageCap') });
      return undefined;
    }
    // Send a limit ONLY if the person changed it from the loaded value, and let the server keep the other one. The
    // server decides whether to sweep by comparing the payload with its CURRENT values, but this screen compares
    // with the values it LOADED: in a page left open while another tab changed the cap, re-sending the stale cap
    // on an unrelated save (say pre-roll) would skip the question here and still sweep there (#395 review).
    // Omitted means "keep" on the server (an absent field is left alone), so nothing else needs both.
    const daysChanged = days !== stored.clip_retention_days;
    const gbChanged = maxGb !== stored.clip_retention_max_gb;
    if (!daysChanged) delete payload.clip_retention_days;
    if (!gbChanged) delete payload.clip_retention_max_gb;
    if (daysChanged || gbChanged) {
      setBusy(true);
      let preview = null;
      try {
        // Same rule for the dry run: only the changed limits are named, the server combines them with its own.
        const q = [daysChanged && `days=${days}`, gbChanged && `max_gb=${maxGb}`].filter(Boolean).join('&');
        const r = await api.get(`/settings/clip-retention-preview?${q}`);
        preview = r && Number.isInteger(r.count) ? r : null;
      } catch {
        preview = null;
      }
      setBusy(false);
      // Nothing to delete AND storage is up: a plain save. With storage down the sweep does nothing now but runs
      // when it returns, and the preview cannot say what it will find, so that case is always explained.
      if (preview && preview.count === 0 && preview.storageReady !== false) return doSave(payload);
      setConfirmError('');
      setDeletePrompt({ preview, payload });
      return undefined;
    }
    return doSave(payload);
  }

  // `payload` is passed in rather than read from the form: from the dialog it is the snapshot that was previewed.
  // The values as SHOWN, defaults included (valuesOf), so what is saved is what the person was looking at.
  // This includes ondemand_enabled (#391): it used to commit on its own, by a separate PUT, the moment
  // the switch moved. One request, one outcome, one error message for the whole page.
  async function doSave(payload) {
    setBusy(true);
    setError('');
    try {
      const response = await api.put('/settings', payload);
      if (response && typeof response === 'object') {
        // Commit this write's own response instead of a second refresh() that
        // could fail silently and leave a stale value ready to be re-saved over the real one (#449
        // Codex F1). markSaved runs only once the committed base actually reflects what was sent, so
        // a saved draft can drop cleanly rather than possibly re-appearing dirty against a base that
        // hasn't caught up yet.
        commit(response);
        markSaved(payload);
      } else {
        // Defensive fallback: the route always answers with the settings object. Drafts stay dirty: nothing has confirmed the save
        // actually landed, so this must not look like a successful save cleared them.
        await refresh();
      }
      loadStorage();
      setDeletePrompt(null);
      setSaved(true);
      later(() => setSaved(false), 2500);
    } catch (err) {
      // From the confirmation dialog the failure is shown inside it; otherwise on the page.
      // The server's reason as it came (phase 4), or our own sentence as a key when it said nothing.
      const failure = fromServer(err.message) || { key: tk('settingsRecording.error.couldNotSave') };
      if (deletePrompt) setConfirmError(failure);
      else setError(failure);
    } finally {
      setBusy(false);
    }
  }

  // What the screen shows, drafts included. Deliberately `??` inside valuesOf, not `||`: zero is meaningful here.
  const ondemandOn = shown.ondemand_enabled;
  const wakeClipsOn = shown.wake_clips_enabled;

  return (
    <>
      <AppHeader title={t('settingsRecording.title')} back={{ to: '/settings/camera-recording', label: t('settingsCamera.backLabel') }} />
      <main className="app-main">
        {error && <div className="error-banner">{messageText(t, error)}</div>}
        {saved && <div className="saved-banner">{t('settingsRecording.saved')}</div>}
        {unsaved && <UnsavedNotice restored={restored} onDiscard={discardChanges} />}

        <form onSubmit={save}>
          {/* --- Automatic clips (detection-triggered) --- */}
          <div className="card">
            <h2 className="card-heading">{t('settingsRecording.auto.heading')}</h2>
            <div className="camera-tile__sub" style={{ marginBottom: 12 }}>
              {t('settingsRecording.auto.intro')}
            </div>
            <div className="field-row">
              <div className="field">
                <label htmlFor="clip-pre">{t('settingsRecording.auto.preRoll')}</label>
                <input id="clip-pre" type="number" min="0" max="30"
                  value={form.clip_pre_roll_s ?? 5}
                  onChange={(e) => setField('clip_pre_roll_s', e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="clip-post">{t('settingsRecording.auto.postRoll')}</label>
                <input id="clip-post" type="number" min="5" max="120"
                  value={form.clip_post_roll_s ?? 15}
                  onChange={(e) => setField('clip_post_roll_s', e.target.value)} />
              </div>
            </div>
            <div className="camera-tile__sub" style={{ marginTop: 10 }}>
              {t('settingsRecording.auto.rollHelp')}
            </div>

            <div className="field-row" style={{ marginTop: 16 }}>
              <div className="field">
                <label htmlFor="clip-days">{t('settingsRecording.auto.keepDays')}</label>
                {/* Locked while the dry run is out or the confirmation is open: the values previewed are the values
                    saved (#395 review), so they must not move underneath the dialog. */}
                <input id="clip-days" type="number" min="0" max="365" disabled={busy || !!deletePrompt}
                  value={form.clip_retention_days ?? 14}
                  onChange={(e) => setField('clip_retention_days', e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="clip-gb">{t('settingsRecording.auto.storageCap')}</label>
                <input id="clip-gb" type="number" min="0" max="2000" disabled={busy || !!deletePrompt}
                  value={form.clip_retention_max_gb ?? 5}
                  onChange={(e) => setField('clip_retention_max_gb', e.target.value)} />
              </div>
            </div>
            <div className="camera-tile__sub" style={{ marginTop: 10 }}>
              {/* ONE sentence group with the bold clause inside it (a phrase of its own, wrapped in the marker and cut out again), so a
                  language can word the sentence around it. */}
              {boldParts(t('settingsRecording.auto.retentionHelp', { ownRecordings: bold(t('settingsRecording.auto.retentionOwnRecordings')) }))}
            </div>
            <SwitchRow label={t('settingsRecording.auto.classifyLabel')}
              checked={!!shown.classify_alert_audio} disabled={busy}
              onChange={(e) => setField('classify_alert_audio', Number(e.target.checked))}>
              {t('settingsRecording.auto.classifyHelp')}
            </SwitchRow>
          </div>

          {/* --- Wake clips (sleep-tracker triggered, deliberately silent) --- */}
          <div className="card">
            <h2 className="card-heading">{t('settingsRecording.wake.heading')}</h2>
            <SwitchRow label={t('settingsRecording.wake.label')} sub={t('settingsRecording.wake.sub')}
              checked={wakeClipsOn} disabled={busy}
              onChange={(e) => setField('wake_clips_enabled', e.target.checked)} />

            {wakeClipsOn && (
              <>
                <div className="field-row" style={{ marginTop: 16 }}>
                  <div className="field">
                    <label htmlFor="wake-secs">{t('settingsRecording.wake.clipLength')}</label>
                    <input id="wake-secs" type="number" min="5" max="120"
                      value={form.wake_clip_seconds ?? 30}
                      onChange={(e) => setField('wake_clip_seconds', e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="wake-days">{t('settingsRecording.wake.keepDays')}</label>
                    <input id="wake-days" type="number" min="0" max="365"
                      value={form.wake_clip_retention_days ?? 14}
                      onChange={(e) => setField('wake_clip_retention_days', e.target.value)} />
                  </div>
                </div>
                <div className="camera-tile__sub" style={{ marginTop: 10 }}>
                  {t('settingsRecording.wake.help')}
                </div>
                <div className="camera-tile__sub" style={{ marginTop: 8 }}>
                  {/* The name of the child setting is a phrase of its own (the same words as the setting's label), in bold. */}
                  {boldParts(t('settingsRecording.wake.scope', { trackSleep: bold(t('childSettings.trackSleep')) }))}
                </div>
              </>
            )}
          </div>

          {/* --- On-demand (the Record button) --- */}
          <div className="card">
            <h2 className="card-heading">{t('settingsRecording.ondemand.heading')}</h2>
            <SwitchRow label={t('settingsRecording.ondemand.label')} sub={t('settingsRecording.ondemand.sub')}
              checked={ondemandOn} disabled={busy}
              onChange={(e) => setField('ondemand_enabled', e.target.checked)} />

            {ondemandOn && (
              <>
                <div className="field-row" style={{ marginTop: 16 }}>
                  <div className="field">
                    <label htmlFor="ond-pre">{t('settingsRecording.ondemand.captureBefore')}</label>
                    <input id="ond-pre" type="number" min="0" max="60"
                      value={form.ondemand_pre_roll_s ?? 30}
                      onChange={(e) => setField('ondemand_pre_roll_s', e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="ond-max">{t('settingsRecording.ondemand.autoStop')}</label>
                    <input id="ond-max" type="number" min="5" max="600"
                      value={form.ondemand_max_duration_s ?? 120}
                      onChange={(e) => setField('ondemand_max_duration_s', e.target.value)} />
                  </div>
                </div>
                <div className="camera-tile__sub" style={{ marginTop: 10 }}>
                  {markedParts(t('settingsRecording.ondemand.help', { before: bold(t('settingsRecording.ondemand.beforeWord')) }),
                    (text, index) => <em key={index}>{text}</em>)}
                </div>
              </>
            )}
          </div>

          {storage && <StorageCard storage={storage} />}
          {!storage && storageFailed && (
            <div className="card">
              <h2 className="card-heading">{t('settingsRecording.storage.heading')}</h2>
              <div className="storage-readout">
                <div>{t('settingsRecording.storage.unavailable')}</div>
                <button type="button" className="btn btn-secondary" style={{ marginTop: 8 }} onClick={loadStorage}>
                  {t('settingsRecording.storage.retry')}
                </button>
              </div>
            </div>
          )}

          <div className="form-actions">
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? t('settingsRecording.saving') : saved ? t('settingsRecording.saved') : t('settingsRecording.saveChanges')}
            </button>
          </div>
        </form>
        {deletePrompt && (
          <Modal title={t('settingsRecording.delete.title')} onClose={() => setDeletePrompt(null)} error={messageText(t, confirmError)}>
            <DeleteSummary preview={deletePrompt.preview} home={home} />
            <div className="camera-tile__sub" style={{ margin: '8px 0 12px' }}>
              {t('settingsRecording.delete.help')}
            </div>
            <ModalActions>
              <button type="button" className="btn btn-secondary" onClick={() => setDeletePrompt(null)} disabled={busy}>
                {t('settingsRecording.delete.cancel')}
              </button>
              <button type="button" className="btn btn-danger" onClick={() => doSave(deletePrompt.payload)} disabled={busy}>
                {busy ? t('settingsRecording.saving') : t('settingsRecording.delete.confirm')}
              </button>
            </ModalActions>
          </Modal>
        )}
      </main>
    </>
  );
}

// What the dry run says will go. The clip count is as of now; the size is "about" because new clips can arrive
// before Save and each size is the one recorded when the clip was cut. With no preview (the request failed) it says
// so instead of guessing a number.
function DeleteSummary({ preview, home }) {
  const t = useT();
  if (!preview) {
    return (
      <p style={{ marginTop: 0 }}>
        {t('settingsRecording.delete.noPreview')}
      </p>
    );
  }
  // Storage down: the real sweep returns before selecting anything, so there is no count to give, and giving one
  // would contradict "nothing is deleted". The clips outside the limits go on the first sweep after it returns.
  if (preview.storageReady === false) {
    return (
      <p style={{ marginTop: 0 }}>
        {t('settingsRecording.delete.storageDown')}
      </p>
    );
  }
  const oldest = preview.oldestAt ? home.day(new Date(`${preview.oldestAt.replace(' ', 'T')}Z`)) : null;
  // ONE sentence per variant (with and without the oldest clip's day). The count and the size are values in bold; the count's own
  // noun is a plural phrase (inside the bold), and the day is a formatted date (phase 3) taken as a value.
  const values = { clips: bold(t('settingsRecording.delete.clips', { count: preview.count })), size: bold(fmtBytes(preview.bytes, t, home.display)) };
  return (
    <>
      <p style={{ marginTop: 0 }}>
        {boldParts(oldest
          ? t('settingsRecording.delete.summaryOldest', { ...values, oldest })
          : t('settingsRecording.delete.summary', values))}
      </p>
    </>
  );
}
