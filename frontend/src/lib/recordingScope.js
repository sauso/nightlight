// What a camera is set up to alert on and record, and whether it is ready to, as plain rows (#394).
//
// Two halves, kept apart on purpose because they answer different questions:
//   describeSetup  SET UP: read straight from the camera's own fields, the children list and the app
//                  settings. Nothing here asks the server anything.
//   describeReady  READY RIGHT NOW: the server's GET /cameras/:id/recording-readiness answer, because only the
//                  server knows whether a process is running. A camera whose setup says "on" can still
//                  have no buffer (#387 was exactly that), and that gap is what this panel exists to show.
//
// READ-ONLY. Nothing in this file writes, and the panel it feeds has no control. Where a row names the
// setting that changes it, it names the SCREEN (the words the screen uses), never a link or a switch.
//
// ⚠️ WORDING THAT MUST STAY TRUE. "A silenced camera, or one outside its schedule, saves no alert clip"
// is not a UI choice, it is how the server works: the schedule and the silence stop the alert itself, and
// a clip belongs to an alert (docs/recording.md, "Alert clips"). Do not soften it to "may": it is
// the sentence the issue asks to have beside the controls so that "stop the notifications" is not mistaken
// for "keep every alert clip".
import { formatInZone, resolveZone, TIME } from './homeTime.js';
import { createTranslator, ENGLISH, tk } from './i18n.js';

// Words (#1282, phase 2e): `recordingScope.*`. Both functions take the translator as an OPTIONAL LAST argument and answer English
// without one, so a caller that has not been given a translator reads exactly what it always read (the existing tests call them bare).
// The words are KEYS in the tables below (module-level data) and are looked up with t() when a row is built, on every render, so a
// language that arrives late reaches them. What stays English on purpose: the schedule's window and zone ("19:30–07:00 (UTC)") and the
// time a silence ends (formatted values: phase 3), a source or a status this build does not know (shown as the server sent it), and
// the camera name of whoever silenced it (data).
const english = createTranslator(ENGLISH);

const minToHHMM = (m) => `${String(Math.floor((m || 0) / 60)).padStart(2, '0')}:${String((m || 0) % 60).padStart(2, '0')}`;

// The motion sources, in the words the Motion screen uses. An unknown value (a source added by a newer
// server) is shown as it is rather than hidden or guessed at.
const SOURCE_TEXT = {
  framediff: tk('recordingScope.source.framediff'),
  onvif: tk('recordingScope.source.onvif'),
  mqtt: tk('recordingScope.source.mqtt'),
};

// `kids` is the children list the app already holds; `settings` the admin settings. A settings value that
// is absent is treated as the server's own default (all three of these default to ON), exactly as
// SettingsRecording does with `??`, so a screen that renders before settings arrive does not claim "off".
export function describeSetup({ cam, kids = [], settings = {}, now = Date.now(), display }, t = english) {
  const zone = resolveZone(settings.timezone);
  const kid = cam.child_id ? kids.find((k) => k.id === cam.child_id) : null;
  const wakeOn = settings.wake_clips_enabled ?? true;
  const manualOn = settings.ondemand_enabled ?? true;
  const snoozedUntil = cam.alerts_snoozed_until && cam.alerts_snoozed_until > now ? cam.alerts_snoozed_until : null;

  // Why a wake clip is NOT possible, as every reason that applies (not just the first): an admin who fixes
  // one should not be surprised by the next.
  const wakeWhy = [];
  if (!wakeOn) wakeWhy.push(t('recordingScope.wake.whyOff'));
  if (!cam.child_id) wakeWhy.push(t('recordingScope.wake.whyNoChild'));
  else if (kid && !kid.track_sleep) wakeWhy.push(t('recordingScope.wake.whyNoTracking'));

  // Each reason is a phrase of its own and the separator between them is one too ("; " in English), so a language words both.
  const wakeNote = () => t('recordingScope.wake.noteNot', { reasons: wakeWhy.join(t('recordingScope.reasonSeparator')) });
  const sourceValue = () => {
    if (Object.hasOwn(SOURCE_TEXT, cam.detect_source)) return t(SOURCE_TEXT[cam.detect_source]);
    return cam.detect_source ? String(cam.detect_source) : t('recordingScope.source.unknown');
  };
  const snoozeValue = () => {
    const time = formatInZone(new Date(snoozedUntil), zone, TIME, false, display);
    return cam.alerts_snoozed_by
      ? t('recordingScope.snooze.untilBy', { time, name: cam.alerts_snoozed_by })
      : t('recordingScope.snooze.until', { time });
  };

  return [
    {
      key: 'motion',
      label: t('recordingScope.motion.label'),
      value: cam.detect_motion_enabled ? sourceValue() : t('recordingScope.off'),
      on: !!cam.detect_motion_enabled,
    },
    { key: 'sound', label: t('recordingScope.sound.label'), value: cam.detect_sound_enabled ? t('recordingScope.on') : t('recordingScope.off'), on: !!cam.detect_sound_enabled },
    {
      key: 'schedule',
      // Not "Alert schedule": that is the Detection row's own label on the same page, and two
      // identical labels read as one control to a screen reader and to the tests that find it by text.
      label: t('recordingScope.schedule.label'),
      value: cam.detect_schedule_enabled && (cam.detect_start | 0) !== (cam.detect_end | 0)
        ? `${minToHHMM(cam.detect_start)}–${minToHHMM(cam.detect_end)} (${zone})`
        : t('recordingScope.schedule.always'),
      // Equal start and end is how the server reads "no window" (lib/detectSchedule.js): always on, never off.
      note: cam.detect_schedule_enabled ? t('recordingScope.schedule.note') : null,
    },
    {
      key: 'snooze',
      label: t('recordingScope.snooze.label'),
      value: snoozedUntil ? snoozeValue() : t('recordingScope.snooze.not'),
      on: !!snoozedUntil,
      note: t('recordingScope.snooze.note'),
    },
    {
      key: 'alertClips',
      label: t('recordingScope.alertClips.label'),
      value: cam.detect_record_clips ? t('recordingScope.yes') : t('recordingScope.no'),
      on: !!cam.detect_record_clips,
      note: cam.detect_record_clips
        ? t('recordingScope.alertClips.noteOn')
        : t('recordingScope.alertClips.noteOff'),
    },
    {
      key: 'wake',
      label: t('recordingScope.wake.label'),
      value: wakeWhy.length ? t('recordingScope.notEligible') : t('recordingScope.wake.eligible'),
      on: !wakeWhy.length,
      // Wake clips have their own trigger (the sleep tracker), so the silence and the schedule do not stop
      // them, and they send nothing.
      note: wakeWhy.length
        ? wakeNote()
        : t('recordingScope.wake.noteOk'),
    },
    {
      key: 'manual',
      label: t('recordingScope.manual.label'),
      value: manualOn ? t('recordingScope.on') : t('recordingScope.off'),
      on: !!manualOn,
      note: manualOn ? t('recordingScope.manual.noteOn') : t('recordingScope.manual.noteOff'),
    },
  ];
}

const DETECTOR_TEXT = {
  running: { state: 'ok', text: tk('recordingScope.status.running') },
  not_running: { state: 'bad', text: tk('recordingScope.status.notRunning') },
  camera_side: { state: 'off', text: tk('recordingScope.status.cameraSide') },
  off: { state: 'off', text: tk('recordingScope.off') },
};

// Why the buffer is not ready, in the words of the thing to do. 'not_running' is the residual: the server
// cannot tell "still starting" from "failed to start", so the text does not pretend to.
const BUFFER_TEXT = {
  ready: { state: 'ok', text: tk('recordingScope.status.ready'), note: null },
  not_running: {
    state: 'bad',
    text: tk('recordingScope.status.notRunning'),
    note: tk('recordingScope.buffer.notRunningNote'),
  },
  not_needed: {
    state: 'off',
    text: tk('recordingScope.status.notNeeded'),
    note: tk('recordingScope.buffer.notNeededNote'),
  },
  storage_unavailable: {
    state: 'bad',
    text: tk('recordingScope.status.storageUnavailable'),
    note: tk('recordingScope.buffer.storageNote'),
  },
  camera_disabled: { state: 'off', text: tk('recordingScope.status.cameraDisabled'), note: null },
};

// `setup` is describeSetup's rows (so the "ready" text can say WHY, using what the panel already shows);
// `readiness` is the server's answer, or null while it is loading or when it could not be fetched.
export function describeReady({ cam, setup, readiness }, t = english) {
  if (!readiness) return null;
  const on = (key) => !!setup.find((r) => r.key === key)?.on;
  // A table entry holds KEYS: its words are looked up here. A status this build does not know (a newer server) is shown as the server
  // sent it, never put through t() (own properties only, so "constructor" is unknown, not Object's own function).
  const worded = (entry) => ({ ...entry, text: t(entry.text), ...(entry.note ? { note: t(entry.note) } : {}) });
  const buffer = Object.hasOwn(BUFFER_TEXT, readiness.buffer) ? worded(BUFFER_TEXT[readiness.buffer]) : { state: 'off', text: String(readiness.buffer), note: null };
  const bufferReady = readiness.buffer === 'ready';
  const motion = Object.hasOwn(DETECTOR_TEXT, readiness.motion) ? worded(DETECTOR_TEXT[readiness.motion]) : { state: 'off', text: String(readiness.motion) };
  const sound = Object.hasOwn(DETECTOR_TEXT, readiness.sound) ? worded(DETECTOR_TEXT[readiness.sound]) : { state: 'off', text: String(readiness.sound) };

  // The three things that cut from the buffer, each judged against it: a setting that is "on" with no
  // buffer is the gap this panel is for, and is shown as a problem, not as "off".
  const disabled = readiness.buffer === 'camera_disabled';

  // "Alerts firing now" needs a reason when it is no. The server names it (`alert_pause_reason`, computed
  // in the same instant as `alerting_now`). The camera row this panel holds can be up to 15 s stale, so the
  // old inference from it (a silence still in the row, else "the schedule") is only the fallback for a
  // server that does not send the field, and it must never override a reason the server did send.
  const reason = readiness.alert_pause_reason;
  let alerting;
  if (!on('motion') && !on('sound')) alerting = { state: 'off', text: t('recordingScope.alerting.nothing'), note: t('recordingScope.alerting.nothingNote') };
  else if (disabled || reason === 'disabled') alerting = { state: 'off', text: t('recordingScope.status.cameraDisabled'), note: null };
  else if (readiness.alerting_now) alerting = { state: 'ok', text: t('recordingScope.yes'), note: null };
  else if (reason === 'silenced' || (reason !== 'schedule' && on('snooze'))) alerting = { state: 'off', text: t('recordingScope.alerting.silenced'), note: t('recordingScope.alerting.silencedNote') };
  else alerting = { state: 'off', text: t('recordingScope.alerting.outside'), note: t('recordingScope.alerting.outsideNote') };
  const clip = (wanted, ready, okText, offText) => {
    if (disabled) return { state: 'off', text: t('recordingScope.status.cameraDisabled') };
    if (!wanted) return { state: 'off', text: offText };
    return ready ? { state: 'ok', text: okText } : { state: 'bad', text: t('recordingScope.clip.waiting') };
  };

  return [
    { key: 'motion', label: t('recordingScope.ready.motion'), ...motion },
    { key: 'sound', label: t('recordingScope.ready.sound'), ...sound },
    { key: 'alerting', label: t('recordingScope.ready.alerting'), ...alerting },
    { key: 'buffer', label: t('recordingScope.ready.buffer'), ...buffer },
    {
      key: 'alertClips',
      label: t('recordingScope.ready.alertClips'),
      ...clip(!!cam.detect_record_clips, bufferReady, t('recordingScope.clip.willSave'), t('recordingScope.clip.notSaving')),
    },
    {
      key: 'wake',
      label: t('recordingScope.wake.label'),
      ...clip(on('wake'), readiness.wake_clip_ready, t('recordingScope.status.ready'), t('recordingScope.notEligible')),
    },
    {
      key: 'manual',
      label: t('recordingScope.manual.label'),
      ...clip(on('manual'), readiness.manual_recording_available, t('recordingScope.clip.available'), t('recordingScope.off')),
    },
  ];
}
