import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, Link } from 'react-router-dom';
import { api, SLOW_REQUEST_TIMEOUT_MS } from '../lib/api.js';
import { useCameras } from '../lib/CamerasContext.jsx';
import { useAuth } from '../lib/AuthContext.jsx';
import AppHeader from '../components/AppHeader.jsx';
import ModalActions from '../components/ModalActions.jsx';
import { Ban, Check } from 'lucide-react';
import AvatarEditor from '../components/AvatarEditor.jsx';
import Modal from '../components/Modal.jsx';
import SwitchRow from '../components/SwitchRow.jsx';
import UnsavedNotice from '../components/UnsavedNotice.jsx';
import { loadDraft, clearDraft } from '../lib/formDraft.js';
import { useDraftKey, useFormDraft } from '../lib/useFormDraft.js';
import { fileToAvatarDataUrl } from '../lib/imageResize.js';
import { CHILD_COLORS, childColorId } from '../lib/childColors.js';
import { useT } from '../lib/I18nContext.jsx';
import { tk, splitAround } from '../lib/i18n.js';
import { bold, boldParts } from '../lib/i18nParts.jsx';

// Words (#1282, phase 2c): every phrase on this screen reads from the word files. LEFT ENGLISH, each for a reason that belongs to
// another phase or to a shared piece: the "unsaved changes" notice (UnsavedNotice, shared with the other forms), the Remove dialog's
// close button (Modal, shared: phase 2g), the letter drawn in the avatar of a child with no name yet ('Child': hidden from screen
// readers), a failed save's message (the server's, or the photo reader's own in lib/imageResize.js: phase 4), and the sentence's
// example "8h12, 2 wakes, up 06:47", which describes the server's notification text (phase 5).

// The six colour names are DATA in lib/childColors.js (also read by Setup), so the screen keeps a map from the colour's id to the key
// of its name and looks it up where the swatch is drawn. A colour this build has no key for falls back to the name in the data.
const COLOUR_NAME_KEYS = {
  yellow: tk('childSettings.colour.yellow'),
  green: tk('childSettings.colour.green'),
  blue: tk('childSettings.colour.blue'),
  pink: tk('childSettings.colour.pink'),
  orange: tk('childSettings.colour.orange'),
  violet: tk('childSettings.colour.violet'),
};

// The colour a new child starts with, and what a child whose record carries no colour field at all is shown as. The STORED
// value stays the picker's own hex (lib/childColors.js): the server and the database are unchanged; only how it is drawn became
// theme-aware. A child can also have NO colour, stored as '' (owner, 2026-11-15, "No colour" in the picker): '' is a real value
// here and must never be replaced by this default, on load or when a draft is restored.
const DEFAULT_COLOR = CHILD_COLORS[0].stored;

// Add / edit a child on its own routed screen, reached from the Children tab (or a child's detail
// via its avatar). Both roles can open it, but what a caregiver may do here is narrower (owner decision
// 2026-10-10, #542: a caregiver can watch and act in the moment, but not destroy or reconfigure):
//   - name, birthday, colour and photo: both roles;
//   - Track sleep, the bedtime window and the sleep camera (#655): shown to a caregiver but disabled, and
//     left OUT of a caregiver's save, because the server refuses the whole request if a caregiver's save
//     would change them (routes/children.js); sending the unchanged values would pass, but leaving them out
//     means a stale form can never be the reason a caregiver's rename is refused;
//   - adding and removing a child: admin only (the server refuses both).
const CAREGIVER_FIELDS = ['name', 'birthday', 'color', 'photo'];

// What survives a reload as a draft (#377). Everything the form edits EXCEPT `photo`: a photo is saved the
// moment it is picked on an existing child (persistPhoto), and as a data: URL it is too big to be worth
// keeping in storage for the new-child case. A photo chosen for a not-yet-created child is lost on reload.
// No secret fields exist on this form; the allow-list is still explicit so a future one is not stored by default.
const DRAFT_FIELDS = ['name', 'birthday', 'color', 'track_sleep', 'sleep_window_start', 'sleep_window_end', 'primary_camera_id', 'sleep_report_enabled', 'sleep_report_show_name', 'hold_alerts_until_asleep', 'show_sleep_score'];

const NEW_CHILD = {
  name: '', birthday: '', color: DEFAULT_COLOR, photo: null,
  track_sleep: true, sleep_window_start: '19:00', sleep_window_end: '07:00', primary_camera_id: '',
  // Both on, as the server defaults them (#397, #398): the nightly report is sent, and it names the child.
  sleep_report_enabled: true, sleep_report_show_name: true, hold_alerts_until_asleep: false,
  // On, as the server defaults it (sleep score plan, phase 2).
  show_sleep_score: true,
};

export default function ChildSettings() {
  const t = useT();
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const location = useLocation();
  const { kids, cameras, refresh } = useCameras();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const kid = isNew ? null : kids.find((k) => k.id === id);

  // Unsaved edits survive the background reload and a trip to another screen (#377, formDraft.js).
  const draftKey = useDraftKey(isNew ? 'child:new' : `child:${id}`);
  // `primary_camera_id` '' = automatic, and '' is what the server stores as NULL (#655).
  // A new child's form starts from any draft; an existing child's is restored once the child has loaded.
  const [restoredDraft] = useState(() => (isNew ? loadDraft(draftKey, DRAFT_FIELDS) : null));
  const [form, setForm] = useState(() => ({ ...NEW_CHILD, ...restoredDraft }));
  // The form as last loaded or saved: what "unsaved" is measured against. Typing never touches it.
  const [baseline, setBaseline] = useState(NEW_CHILD);
  const [restored, setRestored] = useState(!!restoredDraft);
  const [formReady, setFormReady] = useState(isNew);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);
  const [removeBusy, setRemoveBusy] = useState(false);
  // The Remove dialog's own failure, rendered inside it (#378): `error` is a banner in <main>, which sits
  // under the modal overlay, so a refused remove used to look like the button did nothing.
  const [removeError, setRemoveError] = useState('');
  const [photoStatus, setPhotoStatus] = useState(''); // '' | 'saving' | 'saved'
  const initedRef = useRef(false);
  const photoTimerRef = useRef(null); // the "Photo saved" tick's 2 s timer (#855), cancelled on unmount
  const mountedRef = useRef(true); // false once the page is gone: a save still in flight must not start the timer then
  useEffect(() => {
    mountedRef.current = true; // set again, not just initialised: StrictMode runs cleanup and mount once in dev
    return () => { mountedRef.current = false; clearTimeout(photoTimerRef.current); };
  }, []);

  // The fallback label is looked up at render, not stored. A label that ARRIVES in router state (`location.state.from`, set by the
  // screen that linked here) is that screen's own finished text; nothing links here with one today (the child page and the Children
  // tab go without state), so this fallback is what a person sees.
  const back = location.state?.from || { to: '/children', label: t('nav.children') };

  useEffect(() => {
    if (isNew || initedRef.current || !kid) return;
    initedRef.current = true;
    const loaded = {
      name: kid.name, birthday: kid.birthday || '', color: typeof kid.color === 'string' ? kid.color : DEFAULT_COLOR, photo: kid.photo || null,
      track_sleep: kid.track_sleep == null ? true : !!kid.track_sleep,
      sleep_window_start: kid.sleep_window_start || '19:00',
      sleep_window_end: kid.sleep_window_end || '07:00',
      primary_camera_id: kid.primary_camera_id || '',
      // `!= 0`, not truthiness: a server older than these columns sends neither, and that means on.
      sleep_report_enabled: kid.sleep_report_enabled !== 0 && kid.sleep_report_enabled !== false,
      sleep_report_show_name: kid.sleep_report_show_name !== 0 && kid.sleep_report_show_name !== false,
      hold_alerts_until_asleep: kid.hold_alerts_until_asleep === 1 || kid.hold_alerts_until_asleep === true,
      // `!== 0` like the report switches: a server from before the column sends nothing, and that means on.
      show_sleep_score: kid.show_sleep_score !== 0 && kid.show_sleep_score !== false,
    };
    const draft = loadDraft(draftKey, DRAFT_FIELDS);
    setBaseline(loaded);
    setForm({ ...loaded, ...draft });
    setRestored(!!draft);
    setFormReady(true);
  }, [kid, isNew, draftKey]);

  const unsaved = useFormDraft({ key: draftKey, allow: DRAFT_FIELDS, form, baseline, ready: formReady });

  // Back to what is stored. useFormDraft sees form == baseline and removes the stored draft.
  function discardDraft() {
    setForm(baseline);
    setRestored(false);
  }

  // True when the colour is drawn as none (see the picker's comment): '' or any value that is not a hex we map.
  const noColour = childColorId(form.color) === null;

  // The sleep camera picker (#655). Its options are EVERY camera assigned to this child, in tile order
  // (GET /cameras order), turned-off ones included and marked, because an admin may choose a camera that is
  // off for now: the choice takes effect once it is back on. Shown only when there is a choice to make (two
  // or more cameras) or a choice was made, so a one-camera child gets no control that does nothing.
  const assignedCams = isNew ? [] : (cameras || []).filter((c) => c.child_id === id);
  const storedPrimary = kid?.primary_camera_id || '';
  // A stored primary that is no longer among the options (deleted, or moved to another child by something
  // other than this app's own routes, which clear it) is still offered, as "(unavailable)", so the select
  // shows what is stored and an admin's save sends it back unchanged. Without it the select would show
  // "Automatic" and a plain rename would silently clear the stored choice.
  const missingPrimary = form.primary_camera_id && !assignedCams.some((c) => c.id === form.primary_camera_id)
    ? form.primary_camera_id : '';
  const showCameraPicker = !isNew && (assignedCams.length >= 2 || !!storedPrimary);

  // Persist just the photo immediately for an existing child (no Save press needed). On a new child
  // there's no record yet, so it rides along when the form is first saved.
  //
  // The request carries ONLY `photo` (#384). It used to also send the form's name, birthday and colour,
  // which committed whatever the person had typed there but not yet saved, behind their back, and the
  // screen still counted those edits as unsaved. The route keeps every field it is not sent
  // (routes/children.js: name/color fall back to the stored value, birthday and the sleep fields to
  // `existing` when undefined), so a partial body is complete as far as the server is concerned. And this
  // function never touches `form` beyond what the caller already set (photo), so the other edits stay in
  // the form, still unsaved, for the Save changes button.
  async function persistPhoto(photo) {
    if (isNew) return;
    setPhotoStatus('saving');
    try {
      await api.put(`/children/${id}`, { photo }, { timeoutMs: SLOW_REQUEST_TIMEOUT_MS });
      await refresh();
      setPhotoStatus('saved');
      // #855: the timer id is kept so the page can cancel it. Left running, it fired after the page was gone (and,
      // in the test run that showed it, after jsdom was torn down: "window is not defined", an unhandled error that
      // failed CI although every test passed). A second save inside the 2 s restarts it instead of letting the
      // first timer blank the second tick early. And no timer at all if the page closed while the save was still
      // in flight: the unmount cleanup has already run, so nothing would ever cancel this one (Codex review of #858).
      if (!mountedRef.current) return;
      clearTimeout(photoTimerRef.current);
      photoTimerRef.current = setTimeout(() => setPhotoStatus(''), 2000);
    } catch (err) {
      setError(err.message);
      setPhotoStatus('');
    }
  }

  async function onPhoto(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      setForm((f) => ({ ...f, photo: dataUrl }));
      await persistPhoto(dataUrl);
    } catch (err) {
      setError(err.message);
    }
  }

  function removePhoto() {
    setForm((f) => ({ ...f, photo: null }));
    persistPhoto(null);
  }

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (isNew) await api.post('/children', form);
      else await api.put(`/children/${id}`, isAdmin ? form : Object.fromEntries(CAREGIVER_FIELDS.map((k) => [k, form[k]])));
      // Saved: the form now equals what is stored, so the draft is stale. Moving the baseline is what clears it
      // (useFormDraft derives the draft from form-versus-baseline); it is set BEFORE the awaits below so the
      // render that clears the draft happens before navigate() unmounts this screen.
      setBaseline(form);
      await refresh();
      navigate(back.to);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmRemove() {
    setRemoveBusy(true);
    setError('');
    setRemoveError('');
    try {
      await api.del(`/children/${id}`);
      clearDraft(draftKey); // a removed child's half-typed edits must not outlive it
      await refresh();
      navigate(back.to);
    } catch (err) {
      // Dialog stays open, button re-enabled: the person can read why and retry or cancel.
      setRemoveError(err.message);
      setRemoveBusy(false);
    }
  }

  return (
    <>
      <AppHeader title={isNew ? t('childSettings.addChild') : (kid?.name || t('childSettings.childTitle'))} back={back} />
      <main className="app-main">
        {isNew && !isAdmin ? (
          // No form at all: the server refuses a caregiver's add, so a form here would only let someone
          // type a child in and then be told no.
          <div className="empty-state">{t('childSettings.adminOnlyAdd')}</div>
        ) : !isNew && !kid ? (
          <div className="empty-state">{t('childSettings.loading')}</div>
        ) : (
          <form onSubmit={save}>
            {error && <div className="error-banner">{error}</div>}
            {unsaved && <UnsavedNotice restored={restored} onDiscard={discardDraft} />}

            <div className="card">
              <h2 className="card-heading">{t('childSettings.profile')}</h2>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, marginBottom: 18 }}>
                <AvatarEditor name={form.name || 'Child'} src={form.photo} color={form.color} size={88} onChange={onPhoto} />
                {form.photo && (
                  <button type="button" className="icon-btn" onClick={removePhoto}>
                    {t('childSettings.removePhoto')}
                  </button>
                )}
                {photoStatus && (
                  <div className="camera-tile__sub" style={{ color: 'var(--accent-text)' }}>
                    {photoStatus === 'saving' ? t('childSettings.photoSaving') : t('childSettings.photoSaved')}
                  </div>
                )}
              </div>

              <div className="field">
                <label htmlFor="child-name">{t('childSettings.name')}</label>
                <input id="child-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required placeholder={t('childSettings.namePlaceholder')} />
              </div>

              <div className="field">
                <label htmlFor="child-bday">{t('childSettings.birthday')}</label>
                <input id="child-bday" type="date" value={form.birthday} onChange={(e) => setForm({ ...form, birthday: e.target.value })} />
              </div>

              <div className="field">
                <label id="child-colour-label">{t('childSettings.colour')}</label>
                {/* The swatches show the same theme-aware shades the avatar and the cards are drawn in. The one marked is the
                    one the stored colour MEANS (childColorId: a legacy or custom hex marks its nearest swatch), and merely
                    opening and saving never rewrites `form.color`: it only changes when a swatch is pressed, and then to
                    that swatch's own stored hex. Each is a 44px button named by its hue; the selected one also carries a
                    check and a heavier outline, so the colour is never the only signal. The first button, "No colour", stores ''
                    (the child then has a plain photo and the brand-colour initials disc); it is marked by a slashed circle,
                    not by colour, and the slashed circle stays in BOTH states (chosen or not) so the mark that says "none" is
                    never hidden: the choice is shown by the same heavier outline the swatches use, with no check.
                    It is pressed whenever no swatch is (`childColorId` is null): that is '' AND a stored value that is not a
                    hex we map (a legacy row), which is drawn as no colour everywhere, so the picker must say so too. The stored
                    value is still not rewritten until a button is pressed. */}
                <div role="group" aria-labelledby="child-colour-label" style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  <button type="button" aria-label={t('childSettings.noColour')} aria-pressed={noColour}
                    onClick={() => setForm({ ...form, color: '' })}
                    style={{
                      width: 44, height: 44, padding: 0, background: 'none', border: 'none', cursor: 'pointer',
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                    <span aria-hidden="true" style={{
                      width: 34, height: 34, borderRadius: '50%', boxSizing: 'border-box', border: '2px solid var(--text-secondary)',
                      color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      boxShadow: noColour ? '0 0 0 2px var(--bg-elevated), 0 0 0 4px var(--text-primary)' : 'none',
                    }}>
                      <Ban size={18} strokeWidth={2.5} />
                    </span>
                  </button>
                  {CHILD_COLORS.map((c) => {
                    const selected = childColorId(form.color) === c.id;
                    return (
                      <button key={c.id} type="button" aria-label={COLOUR_NAME_KEYS[c.id] ? t(COLOUR_NAME_KEYS[c.id]) : c.name} aria-pressed={selected}
                        onClick={() => setForm({ ...form, color: c.stored })}
                        style={{
                          width: 44, height: 44, padding: 0, background: 'none', border: 'none', cursor: 'pointer',
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        }}>
                        <span aria-hidden="true" style={{
                          width: 34, height: 34, borderRadius: '50%', background: `var(--child-${c.id})`, color: `var(--child-${c.id}-on)`,
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                          boxShadow: selected ? '0 0 0 2px var(--bg-elevated), 0 0 0 4px var(--text-primary)' : 'none',
                        }}>
                          {selected && <Check size={18} strokeWidth={3} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="camera-tile__sub" style={{ marginTop: 6 }}>
                  {t('childSettings.colourHelp')}
                </div>
              </div>
            </div>
            {/* UI consistency (PR-C): who the child is (Profile) apart from how their nights are tracked (Sleep), each a titled
                card like the settings screens elsewhere. "Profile" and "Sleep" are new words; no field moved between them and
                nothing about saving changed (still one form, one Save). */}
            <div className="card">
              <h2 className="card-heading">{t('childSettings.sleep')}</h2>
              <div className="field">
                <SwitchRow label={t('childSettings.trackSleep')} checked={form.track_sleep} disabled={!isAdmin}
                  onChange={(e) => setForm({ ...form, track_sleep: e.target.checked })} />
                {!isAdmin && (
                  <div className="camera-tile__sub" style={{ marginTop: 6 }}>
                    {t('childSettings.trackSleepAdminOnly')}
                  </div>
                )}
                <div className="camera-tile__sub" style={{ marginTop: 6 }}>
                  {/* ONE sentence per role. The admin's has the link to the recording settings INSIDE it (the link text is a phrase
                      of its own, wrapped in the marker and cut out again), so a language can word the sentence around it; the
                      caregiver's has no link. A translation that dropped the link still shows the sentence. */}
                  {isAdmin
                    ? splitAround(t('childSettings.trackSleepHelpAdmin', { link: bold(t('childSettings.recordingLink')) })).map((part, index) => (
                      part.marked ? <Link key={index} to="/settings/recording">{part.text}</Link> : part.text
                    ))
                    : t('childSettings.trackSleepHelpCaregiver')}
                </div>
                {form.track_sleep && (
                  <>
                    <div style={{ marginTop: 12 }}>
                      <SwitchRow label={t('childSettings.holdAlerts')} checked={form.hold_alerts_until_asleep} disabled={!isAdmin}
                        onChange={(e) => setForm({ ...form, hold_alerts_until_asleep: e.target.checked })} />
                      <div className="camera-tile__sub" style={{ marginTop: 6 }}>
                        {/* The caregiver's note is part of the SAME phrase (a second sentence in its own key), not a string joined on. */}
                        {isAdmin ? t('childSettings.holdAlertsHelp') : t('childSettings.holdAlertsHelpCaregiver')}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
                      <div style={{ flex: 1 }}>
                        <label htmlFor="child-bed">{t('childSettings.bedtime')}</label>
                        <input id="child-bed" type="time" value={form.sleep_window_start} disabled={!isAdmin}
                          onChange={(e) => setForm({ ...form, sleep_window_start: e.target.value })} />
                      </div>
                      <div style={{ flex: 1 }}>
                        <label htmlFor="child-wake">{t('childSettings.wakeTime')}</label>
                        <input id="child-wake" type="time" value={form.sleep_window_end} disabled={!isAdmin}
                          onChange={(e) => setForm({ ...form, sleep_window_end: e.target.value })} />
                      </div>
                    </div>
                    <div className="camera-tile__sub" style={{ marginTop: 6 }}>
                      {t('childSettings.windowHelp')}
                    </div>
                    {showCameraPicker && (
                      <div style={{ marginTop: 12 }}>
                        <label htmlFor="child-sleep-camera">{t('childSettings.sleepCamera')}</label>
                        <select id="child-sleep-camera" value={form.primary_camera_id} disabled={!isAdmin}
                          onChange={(e) => setForm({ ...form, primary_camera_id: e.target.value })}>
                          <option value="">{t('childSettings.cameraAutomatic')}</option>
                          {assignedCams.map((c) => (
                            <option key={c.id} value={c.id}>{c.disabled ? t('childSettings.cameraOff', { name: c.name ?? '' }) : c.name}</option>
                          ))}
                          {missingPrimary && (
                            <option value={missingPrimary}>
                              {t('childSettings.cameraUnavailable', { name: (cameras || []).find((c) => c.id === missingPrimary)?.name || t('childSettings.removedCamera') })}
                            </option>
                          )}
                        </select>
                        {/* What the SERVER says the night is measured from now (child.primary_camera, resolved by
                            the same function scoring uses), never re-derived here: the stored choice can be turned
                            off or gone, and then the automatic rule applies. */}
                        <div className="camera-tile__sub" style={{ marginTop: 6 }}>
                          {kid?.primary_camera ? (
                            // The camera's name is bold INSIDE the sentence (bold/boldParts); bold() reads a missing name as empty.
                            <>{boldParts(t('childSettings.measuredFrom', { name: bold(kid.primary_camera.name) }))}</>
                          ) : (
                            <>{t('childSettings.measuredNone')}</>
                          )}
                          {/* Each of these is a whole sentence of its own; the single spaces between them are separators, as they
                              were in the English text. */}
                          {storedPrimary && kid?.primary_camera?.id !== storedPrimary && (
                            <>{' '}{t('childSettings.measuredChosenOff')}</>
                          )}
                          {/* Same facts as README "What a change affects". NOT "saved summaries keep their numbers":
                              last night's summary is re-scored for ~3h after the wake time, and a review correction
                              or an admin's Recompute re-scores a night (#655 review). */}
                          {' '}{t('childSettings.cameraChange')}
                        </div>
                      </div>
                    )}
                    {/* The sleep score (sleep score plan, phase 2). Per child and admin-only like its neighbours. It
                        only hides the score: while it is off the server leaves the score out of this child's nights,
                        and the nights themselves, the report and the baseline are untouched. */}
                    <div style={{ marginTop: 16 }}>
                      <SwitchRow label={t('childSettings.showScore')} checked={form.show_sleep_score} disabled={!isAdmin}
                        onChange={(e) => setForm({ ...form, show_sleep_score: e.target.checked })} />
                      <div className="camera-tile__sub" style={{ marginTop: 6 }}>
                        {isAdmin ? t('childSettings.showScoreHelp') : t('childSettings.showScoreHelpCaregiver')}
                      </div>
                    </div>
                    {/* The nightly report (#397, #398). Both are admin-only like the rest of this block, and both are
                        per child: what leaves the house is decided for each child on their own. The second switch is
                        meaningless while the first is off, so it is disabled then rather than hidden. */}
                    <div style={{ marginTop: 16 }}>
                      <SwitchRow label={t('childSettings.sendReport')} checked={form.sleep_report_enabled} disabled={!isAdmin}
                        onChange={(e) => setForm({ ...form, sleep_report_enabled: e.target.checked })} />
                      <div className="camera-tile__sub" style={{ marginTop: 6 }}>
                        {t('childSettings.sendReportHelp')}
                      </div>
                      <SwitchRow label={t('childSettings.reportName')} checked={form.sleep_report_show_name}
                        disabled={!isAdmin || !form.sleep_report_enabled}
                        onChange={(e) => setForm({ ...form, sleep_report_show_name: e.target.checked })} />
                      <div className="camera-tile__sub" style={{ marginTop: 6 }}>
                        {t('childSettings.reportNameHelp')}
                      </div>
                      {!isAdmin && (
                        <div className="camera-tile__sub" style={{ marginTop: 6 }}>
                          {t('childSettings.reportAdminOnly')}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="form-actions">
              <button className="btn btn-primary" type="submit" disabled={busy}>
                {busy ? t('childSettings.saving') : isNew ? t('childSettings.addChild') : t('childSettings.saveChanges')}
              </button>
            </div>

            {/* Remove child is a visible red button at the bottom, like Remove user: PR #1088 moved it into a header "⋯"
                menu and the owner could not find it. Remove camera stays in its menu. Three gates, all required:
                  - !isNew: a new child has nothing to remove.
                  - isAdmin: the server refuses a caregiver's DELETE; the button is not offered either.
                  - kid: the record has loaded. The form only exists once it has, so an admin cannot confirm and send a
                    DELETE for a child the page has not shown yet (PR #1088 review; kept explicit so moving the button
                    cannot drop the gate). */}
            {!isNew && isAdmin && kid && (
              <div className="form-actions" style={{ marginTop: 10 }}>
                <button className="btn btn-danger" type="button" onClick={() => { setRemoveError(''); setRemoving(true); }}>
                  {t('childSettings.removeChild')}
                </button>
              </div>
            )}
          </form>
        )}
      </main>

      {removing && (
        <Modal title={t('childSettings.removeChild')} placement="top" error={removeError} onClose={() => (removeBusy ? null : setRemoving(false))}>
          {/* #540: removing a child deletes EVERYTHING recorded for them, files included. The list is the
              contract with lib/entityPurge.js: if the server starts deleting (or keeping) something else,
              change both. "Are you sure?" is a sentence in the dialog, not a browser confirm(). */}
          <p style={{ marginTop: 0 }}>
            {/* Two whole sentences, the first one bold; the space between them is a separator, as it was. `kid?.name ?? ''`: the
                translator leaves a literal {name} when the value is missing, and the old text printed nothing there. */}
            <strong>{t('childSettings.remove.warning', { name: kid?.name ?? '' })}</strong>{' '}{t('childSettings.remove.includes')}
          </p>
          <ul style={{ margin: '0 0 12px', paddingLeft: 20 }}>
            <li>{t('childSettings.remove.nights')}</li>
            <li>{t('childSettings.remove.transitions')}</li>
            <li>{t('childSettings.remove.activity')}</li>
            <li>{t('childSettings.remove.recordings')}</li>
            <li>{t('childSettings.remove.sensors')}</li>
            <li>{t('childSettings.remove.profile')}</li>
          </ul>
          {/* #719 review: "everything for this child" must be true, and alerts are the camera's, not the child's
              (lib/entityPurge.js keeps them), so the dialog says so. */}
          <p>
            {t('childSettings.remove.kept')}{' '}<strong>{t('childSettings.remove.sure')}</strong>
          </p>
          <ModalActions>
            <button className="btn btn-secondary" type="button" onClick={() => setRemoving(false)} disabled={removeBusy}>{t('childSettings.cancel')}</button>
            <button className="btn btn-danger" type="button" onClick={confirmRemove} disabled={removeBusy}>
              {removeBusy ? t('childSettings.removing') : t('childSettings.remove.confirm')}
            </button>
          </ModalActions>
        </Modal>
      )}
    </>
  );
}
