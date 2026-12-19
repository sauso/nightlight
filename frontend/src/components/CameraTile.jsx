import { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, Settings, PictureInPicture2, Volume2, VolumeX, Radio, GripVertical, Move, ChevronUp, ChevronDown, ChevronLeft, ChevronRight, Mic, Thermometer, Droplet, Zap, AudioLines, Bell, Square, Play, RotateCcw, Power, BellOff } from 'lucide-react';
import { usesCameraClimate, climateOff } from '../lib/nightlightSensors.js';
import { useNavigate } from 'react-router-dom';
import { api, SLOW_REQUEST_TIMEOUT_MS } from '../lib/api.js';
import { startTalk } from '../lib/twoWayTalk.js';
import { useSettings } from '../lib/SettingsContext.jsx';
import { useHomeTime } from '../lib/useHomeTime.js';
import { useAuth } from '../lib/AuthContext.jsx';
import { useCameras } from '../lib/CamerasContext.jsx';
import { isNativeApp, isIOS, isSoftReload, setBackgroundListening, onBackgroundStopped, enterNativePip, hasNativePip, setNativeImmersive, subscribeBackgroundPaused, isBackgroundPaused, setBackgroundPaused, setPipAutoEnteredFullscreen } from '../lib/nativeBridge.js';
import { queuePatch, minToHHMM } from '../lib/detectionSaves.js';
import { useLater } from '../lib/useLater.js';
import WhepPlayer from './WhepPlayer.jsx';
import HlsPlayer from './HlsPlayer.jsx';
import BreathingDot from './BreathingDot.jsx';
import { cameraState } from '../lib/cameraStatus.js';
import RecordIcon from './icons/RecordIcon.jsx';
import ModalActions from './ModalActions.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { formatDecimal } from '../lib/numberWords.js';
import { ENGLISH_DISPLAY } from '../lib/displayLocale.js';
import { tk } from '../lib/i18n.js';
import { messageText, fromServer } from '../lib/i18nParts.jsx';

// WORDS (#1282, translations phase 2b-1). Every phrase on the tile goes through t() (keys `camera.*`); which phrase shows is chosen
// by exactly the logic it was before. What stays as it arrived: the server's own message when a record, reboot or talk request
// fails (`{ text }`, English until phase 4), the units of the reading chips (their decimal separator follows the language) and the elapsed timer, and the
// time the mute ends (home-time formatting, phase 3), which a sentence takes as a {time} placeholder. A failure message this tile
// KEEPS in state (recError, rebootMsg, talkError) is a { key } or { text } and is resolved where it is drawn, so a language that
// finishes loading after the failure still reaches it (lib/i18nParts.jsx, messageText).

// The tile's quick motion/sound/schedule toggles write to the same /detection endpoint the full
// DetectionSettings screens do, and since #444 both go through the same per-camera save queue
// (detectionSaves.js) — so a toggle here and an in-progress edit on the settings screen for the same
// camera can never both be in flight at once, and neither can silently drop the other's change.
// `togglePatch` only builds the PATCH (just the flag/fields this toggle changes); the queue is what
// turns it into a request. start/end are given as HH:MM strings, like DetectionSettings' own form
// state, because that's the shape the queue's shared field-conversion table (toPartialPayload)
// expects — not the raw stored minutes.
// The helpers below are exported for tests. The tile itself cannot be rendered in jsdom — it mounts
// live WebRTC/HLS players — but these carry real logic and are worth pinning.
export function togglePatch(cam, kind) {
  if (kind === 'motion') return { motion_enabled: !cam.detect_motion_enabled };
  if (kind === 'sound') return { sound_enabled: !cam.detect_sound_enabled };
  // Schedule: if it's never had a real window (start === end), enabling it seeds the same
  // overnight default the full settings screen uses, so it doesn't come on as an empty window.
  const enabling = !cam.detect_schedule_enabled;
  const noWindow = (cam.detect_start ?? 0) === (cam.detect_end ?? 0);
  return enabling && noWindow
    ? { schedule_enabled: true, start: minToHHMM(1200), end: minToHHMM(420) }
    : { schedule_enabled: enabling };
}

// Room temperature / humidity from MQTT, one entry per available reading, each with its own
// icon (thermometer / droplet) so the two values read at a glance instead of running together
// as a "22.5°C · 45%" string.
export function readingParts(mqtt, tempUnit, display = ENGLISH_DISPLAY) {
  if (!mqtt) return [];
  const parts = [];
  // Number.isFinite, not `typeof === 'number'`: NaN and ±Infinity are both numbers by typeof, and a
  // malformed MQTT payload parsed with Number() yields NaN readily. That put the literal text
  // "NaN°C" on the tile — a reading that is missing must render as nothing, not as a broken number.
  if (Number.isFinite(mqtt.temperature)) {
    const value = tempUnit === 'F' ? (mqtt.temperature * 9) / 5 + 32 : mqtt.temperature;
    parts.push({ key: 'temp', Icon: Thermometer, text: `${formatDecimal(value, 1, display)}°${tempUnit}` });
  }
  if (Number.isFinite(mqtt.humidity)) {
    parts.push({ key: 'humidity', Icon: Droplet, text: `${Math.round(mqtt.humidity)}%` });
  }
  return parts;
}

// The chips on a tile. A Nightlight Camera whose own sensors are on shows ITS temperature and humidity when its climate
// switch is on (the server then ignores that camera's MQTT readings, so MQTT's chips would be stale or wrong), each hidden
// unless the server said the reading was ok and fresh (liveSensors in the backend returns only those). The radar's
// presence, heart rate and breathing rate are deliberately NOT on the tile (owner, 2026-11-20: five chips made it a tall
// stack, and a heart-rate number on a glance-at-it tile is an unvalidated estimate): they are on the camera's Sensors
// screen and, for a night, on the sleep card and timeline. Any other camera: exactly readingParts(mqtt).
// A camera whose room climate is set to an ESPHome sensor shows THAT sensor's reading (`climate_esphome`, in °C and %,
// null for a part that is not reporting right now) and never its MQTT topic's: the server reads one source per camera,
// so showing MQTT's chips here would put a number on the tile that is not the one the night uses. The server leaves the key
// off whenever a Nightlight Camera's own climate wins, so it needs no second check here.
export function cameraReadingParts(camera, tempUnit, display = ENGLISH_DISPLAY) {
  // Room climate switched off for this camera: no chips at all (the server also sends no MQTT reading for it).
  if (climateOff(camera)) return [];
  const room = camera?.climate_esphome ?? camera?.mqtt;
  const live = camera?.nightlight_sensors;
  if (!live || camera?.sensor_source !== 'nightlight-api') return readingParts(room, tempUnit, display);
  const m = live.metrics || {};
  return usesCameraClimate(camera)
    ? readingParts({ temperature: m.temperature, humidity: m.humidity }, tempUnit, display)
    : readingParts(room, tempUnit, display);
}

// MM:SS for the running recording timer.
export function fmtElapsed(sec) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// The status dot, shown on the video (next to the mic button, top-left) and in the camera sheet. It is decorative to
// assistive tech (aria-hidden): the same state is always spelled out as a word (visually hidden after the name in the
// strip, printed in the sheet), so the dot is never the only carrier. The wrapper is a fixed 14px box so the neutral
// dot (8px, no ring) and the breathing dot (14px) occupy the same footprint. The dot components themselves are
// unchanged. `className` adds the on-video placement classes; the sheet passes none.
function TileStatusDot({ dot, className = '' }) {
  return (
    <span className={`camera-tile__dot${className ? ` ${className}` : ''}`} aria-hidden="true">
      {dot === 'neutral' ? <span className="dot--neutral" /> : <BreathingDot status={dot} />}
    </span>
  );
}

export default function CameraTile({ camera, childName, dragHandleProps, refreshNonce = 0, onRecordingSaved, frameTestId, onFrames }) {
  const t = useT(); // first hook, as everywhere on t()
  const { settings } = useSettings();
  const { user } = useAuth();
  const { refresh: refreshCameras } = useCameras();
  const isAdmin = user?.role === 'admin';
  const navigate = useNavigate();
  // The record-error, restarting and rebooting messages blank themselves after a delay; `later` cancels them if the tile
  // goes away first (#855). The talk and single-tap timers below keep their own refs.
  const later = useLater();
  // Per-device, not synced through the backend - deliberately so a phone sitting next
  // to you can stay muted while a tablet mounted in the nursery stays unmuted, rather
  // than muting on one device silently muting it everywhere.
  const muteKey = `nightlight_muted_${camera.id}`;
  // Per-device "stop playback" for this tile - tears the stream down entirely on this device
  // to save bandwidth/data when you only care about some cameras, without affecting the
  // server-side stream or any other viewer. Persisted per-camera like mute, so a stopped
  // camera stays stopped across reloads until you start it again here.
  const stopKey = `nightlight_stopped_${camera.id}`;
  const [stopped, setStoppedState] = useState(() => {
    try {
      return localStorage.getItem(stopKey) === 'true';
    } catch {
      return false;
    }
  });
  function setStopped(value) {
    setStoppedState(value);
    try {
      localStorage.setItem(stopKey, value ? 'true' : 'false');
    } catch {
      // Private browsing / storage disabled - still works for this session.
    }
  }

  // Audio is a three-way state in the native Android app, two-way on the web:
  //   'on'  - audio plays while the app is open (the old unmuted state)
  //   'off' - muted (the old muted state)
  //   'bg'  - audio plays AND a native foreground service keeps it alive with the
  //           screen off / app minimised (native app only)
  // Tapping the speaker cycles Off -> On -> Background -> Off in the app, and just
  // On <-> Off in a browser where background mode doesn't exist.
  const [audioState, setAudioState] = useState(() => {
    try {
      const stored = localStorage.getItem(muteKey);
      if (stored === 'true') return 'off'; // legacy boolean values from the old
      if (stored === 'false') return 'on'; // two-state mute
      if (stored === 'on' || stored === 'off') return stored;
      // A stored 'bg' restores as 'bg' across our own background-triggered
      // reload (isSoftReload) - the foreground service kept running the whole
      // time, so JS state should catch back up to match it. Only on a genuine
      // fresh app launch does it collapse to 'on': starting a foreground
      // service silently on launch would be surprising - background mode is
      // something you switch on for tonight, not a persistent default.
      if (stored === 'bg') return isSoftReload ? 'bg' : 'on';
      // Nothing saved = a brand-new visitor on this device. Default to muted: it means
      // audio autoplays cleanly with no browser "tap for sound" gesture prompt, and it's
      // the polite default (no unexpected sound on first open). Returning visitors keep
      // whatever they last chose, via the branches above.
      return 'off';
    } catch {
      return 'off';
    }
  });
  const muted = audioState === 'off';

  // 'on' mode should only actually produce audio while the app is genuinely
  // open and in front - not when it's minimized or the screen is off. Without
  // this, closing the app while in plain 'on' mode would leave audio playing
  // for however long Android takes to suspend a backgrounded WebView, which is
  // both surprising and wasteful. 'bg' mode is deliberately exempt: staying
  // alive while backgrounded is the entire point of it, backed by the native
  // foreground service. The Page Visibility API works here without any native
  // code - Capacitor's WebView fires it correctly when the app is minimized.
  const [pageVisible, setPageVisible] = useState(() => !document.hidden);
  useEffect(() => {
    function handleVisibilityChange() {
      setPageVisible(!document.hidden);
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);
  // Background-audio pause (from the Android notification's Pause button or iOS's Now
  // Playing controls) mutes every Background-mode tile app-wide. Kept separate from the
  // per-tile mute so resuming restores exactly the previous state.
  const [bgPaused, setBgPaused] = useState(isBackgroundPaused);
  useEffect(() => subscribeBackgroundPaused(setBgPaused), []);

  // Two-way audio (push-to-talk). While talking we duck THIS camera's incoming audio - the camera
  // is half-duplex (walkie-talkie), and leaving its mic live would feed its own speaker back as echo.
  const [talking, setTalking] = useState(false);
  const talkStopRef = useRef(null);
  const talkTimeoutRef = useRef(null);
  const [talkError, setTalkError] = useState(''); // a message: { key } or { text } (see the note at the top), '' = none

  // On-demand recording. The server owns the recording state (so a reload, or a second device, sees a
  // capture that's still running); `camera.recording` / `elapsed_s` come back on the camera row, and we
  // tick the displayed time locally between refreshes rather than polling the server every second.
  const [recording, setRecording] = useState(!!camera.recording);
  const [recElapsed, setRecElapsed] = useState(camera.recording_elapsed_s || 0);
  const [recBusy, setRecBusy] = useState(false);
  const [recError, setRecError] = useState('');

  useEffect(() => {
    setRecording(!!camera.recording);
    setRecElapsed(camera.recording_elapsed_s || 0);
  }, [camera.recording, camera.recording_elapsed_s]);

  useEffect(() => {
    if (!recording) return;
    const tick = setInterval(() => setRecElapsed((s) => s + 1), 1000); // not `t`: that is the translator
    return () => clearInterval(tick);
  }, [recording]);

  async function toggleRecord() {
    setRecError('');
    setRecBusy(true);
    try {
      if (recording) {
        setRecording(false); // stop feels instant; the server is still cutting the clip
        // Slow-allowed (#556): the server answers only once ffmpeg has cut the whole recording into a clip.
        await api.post(`/cameras/${camera.id}/record/stop`, {}, { timeoutMs: SLOW_REQUEST_TIMEOUT_MS });
        refreshCameras?.(); // pick up the server's authoritative state
        onRecordingSaved?.(); // let a recordings list know there's a new one
      } else {
        const st = await api.post(`/cameras/${camera.id}/record/start`, {});
        setRecording(!!st.recording);
        setRecElapsed(st.elapsed_s || 0);
      }
    } catch (err) {
      // The server refuses with a clear reason (feature off, camera not buffering, disk full).
      // The server's reason as it came, or our own words when it sent none (a key, so a late language reaches it).
      setRecError(fromServer(err.message) || { key: tk('camera.recordFailed') });
      setRecording(false);
      later(() => setRecError(''), 4000);
    } finally {
      setRecBusy(false);
    }
  }
  // Tap-to-talk (toggle), not hold: tap once to go live, tap again to stop. A safety cap auto-stops
  // it so a forgotten "on" can't leave the mic live indefinitely (the reason the old design held).
  const TALK_MAX_MS = 2 * 60 * 1000;
  function startTalking() {
    if (talkStopRef.current) return;
    setTalkError('');
    setTalking(true);
    talkStopRef.current = startTalk(camera.id, {
      // `msg` is lib/twoWayTalk.js's own English sentence (a lib helper: listed in docs/translating.md, English until phase 4).
      onError: (msg) => { setTalkError(fromServer(msg) || { key: tk('camera.talkFailed') }); stopTalking(); },
    });
    clearTimeout(talkTimeoutRef.current);
    talkTimeoutRef.current = setTimeout(stopTalking, TALK_MAX_MS);
  }
  function stopTalking() {
    clearTimeout(talkTimeoutRef.current);
    setTalking(false);
    try { talkStopRef.current?.(); } catch { /* ignore */ }
    talkStopRef.current = null;
  }
  function toggleTalk(e) {
    e.preventDefault();
    e.stopPropagation();
    if (talkStopRef.current) stopTalking();
    else startTalking();
  }
  // Tear down talk if the tile unmounts, and stop the live mic if the app is backgrounded.
  useEffect(() => () => { clearTimeout(talkTimeoutRef.current); try { talkStopRef.current?.(); } catch { /* ignore */ } }, []);
  useEffect(() => {
    if (talking && !pageVisible) stopTalking();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [talking, pageVisible]);

  const effectiveMuted =
    talking || muted || (audioState === 'on' && !pageVisible) || (audioState === 'bg' && bgPaused);

  // When the app is minimized and this camera isn't in Background mode, tear the stream
  // connection down entirely (WhepPlayer/HlsPlayer both fully disconnect when active is
  // false) rather than merely muting it - otherwise it keeps pulling video/audio over the
  // network in the background, the real battery and data drain. It reconnects on return.
  // Background mode is deliberately exempt: keeping the connection alive with the screen
  // off is its entire purpose (backed by the native foreground service). A tile the user has
  // explicitly stopped stays torn down no matter what - that's the whole point of stopping it.
  const streamActive = !stopped && (pageVisible || audioState === 'bg');

  const [mode, setMode] = useState('live'); // 'live' (WebRTC) | 'compat' (HLS)

  // Stream quality: 'high' (the main stream) | 'low' (the camera's lower-res sub-stream, if it has
  // one - camera.has_sub). Per-device, like mute: a phone on mobile data and a wall tablet on wifi
  // want different answers. Selecting Low points the player at the `<path>-sub` MediaMTX path.
  const qualityKey = `nightlight_quality_${camera.id}`;
  const [quality, setQualityState] = useState(() => {
    try {
      return localStorage.getItem(qualityKey) === 'low' ? 'low' : 'high';
    } catch {
      return 'high';
    }
  });
  function setQuality(q) {
    setQualityState(q);
    try { localStorage.setItem(qualityKey, q); } catch { /* ignore */ }
  }
  const effectivePath =
    quality === 'low' && camera.has_sub ? `${camera.mediamtx_path}-sub` : camera.mediamtx_path;
  // Background audio needs the native app, and on iOS it's Low-latency-only. Compatibility (HLS)
  // background audio on iOS was tried and dropped: iOS runs the native HLS stream's own lock-screen
  // session and won't reliably let us show the camera name/artwork, catch the lock-screen pause, or
  // control several cameras together - it was inconsistent and caused more problems than it solved
  // (see KNOWN-ISSUES.md). Android is unaffected (its foreground service keeps the <video> alive),
  // so only iOS + Compatibility is excluded.
  const canBackgroundAudio = isNativeApp() && !(isIOS() && mode === 'compat');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [detBusy, setDetBusy] = useState(false); // guards the quick motion/sound toggles
  const [restarting, setRestarting] = useState(false); // "Restart stream" in flight
  const [rebooting, setRebooting] = useState(false); // "Restart camera" (ONVIF reboot) in flight
  const [confirmAction, setConfirmAction] = useState(null); // null | 'restart' | 'reboot' — inline confirm
  const [rebootMsg, setRebootMsg] = useState(''); // transient message ({ key } or { text }) if a reboot request is rejected

  // Force a fresh server-side restart of this camera's stream — clears a feed that's drifted behind live
  // or wedged. The players reconnect on their own once the transcoder relaunches (~5s). Both this and the
  // camera reboot below take the feed down for everyone, so each is behind an inline confirm.
  async function restartStreamNow() {
    setConfirmAction(null);
    if (restarting) return;
    setRestarting(true);
    try { await api.post(`/cameras/${camera.id}/restart`, {}); } catch { /* ignore — best effort */ }
    later(() => setRestarting(false), 5000);
  }
  // Power-cycle the whole camera over ONVIF (only offered when camera.reboot_capable). Heavier than a
  // stream restart — the camera is fully offline ~30-60s — but it recovers a wedged on-camera encoder.
  async function rebootCameraNow() {
    setConfirmAction(null);
    if (rebooting) return;
    setRebooting(true);
    setRebootMsg('');
    try {
      await api.post(`/cameras/${camera.id}/reboot`, {});
    } catch (e) {
      setRebootMsg(fromServer(e?.message) || { key: tk('camera.rebootFailed') });
      later(() => setRebootMsg(''), 5000);
    }
    // Keep the button disabled while the camera is away and reconnecting.
    later(() => setRebooting(false), 45000);
  }

  // Quick-silence: temporarily mute ALL of this camera's alerts (for when you're still up as the alert
  // schedule kicks in). minutes = 0 clears an active mute. Any signed-in user (like Restart).
  const [snoozeBusy, setSnoozeBusy] = useState(false);
  const [showSilenceMenu, setShowSilenceMenu] = useState(false); // "Silence alerts" → pick a duration
  const snoozedUntil = camera.alerts_snoozed_until && camera.alerts_snoozed_until > Date.now()
    ? camera.alerts_snoozed_until : null;
  // The mute's end time sits next to quiet hours, which are edited and applied in HOME time, so it is
  // shown in home time too (with a zone label when this device is elsewhere) — #561.
  const home = useHomeTime();
  const snoozeLabel = snoozedUntil ? home.time(new Date(snoozedUntil)) : null;
  // WHO silenced it (#552): their username, so everyone looking at this tile can see who to ask. Only while
  // the silence lasts (the server also nulls it after expiry), and nothing at all when the server sent
  // none: a silence set before this existed, or by an older server.
  const snoozedBy = snoozedUntil && camera.alerts_snoozed_by ? camera.alerts_snoozed_by : null;
  // "<time> by <who>" is no longer built here: the two sentences that carry it (the mute button and the chip's tooltip) each
  // have a "with who" and a "without who" phrase, so a language orders time and name its own way. `snoozeLabel` (the formatted
  // time, phase 3) goes in as {time}; `snoozedBy` is set whenever the "with who" phrase is the one chosen, so {user} is never empty.
  const mutedUntil = () => (snoozedBy
    ? t('camera.mutedUntilBy', { time: snoozeLabel, user: snoozedBy })
    : t('camera.mutedUntil', { time: snoozeLabel }));
  const alertsMutedUntil = () => (snoozedBy
    ? t('camera.alertsMutedUntilBy', { time: snoozeLabel, user: snoozedBy })
    : t('camera.alertsMutedUntil', { time: snoozeLabel }));
  async function snoozeAlerts(minutes) {
    if (snoozeBusy) return;
    setShowSilenceMenu(false);
    setSnoozeBusy(true);
    try {
      await api.post(`/cameras/${camera.id}/snooze`, { minutes });
      await refreshCameras();
    } catch { /* best effort — next refresh reflects real state */ }
    finally { setSnoozeBusy(false); }
  }

  function closeMenu() {
    setModeMenuOpen(false);
    setSheetDragY(0);
    setConfirmAction(null); // don't leave a pending restart/reboot confirm showing on reopen
    setRebootMsg('');
  }

  // Swipe-down-to-dismiss for the cog bottom sheet (mobile). Only starts a drag when the sheet is
  // scrolled to the top and the finger moves down, so it never fights the sheet's own scrolling or
  // the buttons/toggles inside it. Past a threshold on release, the sheet closes; otherwise it snaps
  // back. Follows the finger 1:1 while dragging.
  const sheetRef = useRef(null);
  const sheetDragRef = useRef(null); // { y, atTop } | null
  const [sheetDragY, setSheetDragY] = useState(0);
  function onSheetTouchStart(e) {
    sheetDragRef.current = { y: e.touches[0].clientY, atTop: (sheetRef.current?.scrollTop ?? 0) <= 0 };
  }
  function onSheetTouchMove(e) {
    const start = sheetDragRef.current;
    if (!start || !start.atTop) return;
    const dy = e.touches[0].clientY - start.y;
    setSheetDragY(dy > 0 ? dy : 0);
  }
  function onSheetTouchEnd() {
    if (sheetDragY > 90) { closeMenu(); return; }
    setSheetDragY(0);
    sheetDragRef.current = null;
  }

  // Quick-toggle motion / sound / schedule from the tile (admin only) without opening full settings.
  // Routed through the shared save queue with `immediate: true` (no debounce — a deliberate tap
  // should not wait), `kind: null` (this isn't one of the three routed screens, so there is nothing
  // for CameraSettings' failure banner to link to), so it's serialized against any in-flight write
  // from the full settings screen for the same camera (issue #444, §1b).
  async function toggleDetection(kind) {
    if (detBusy) return;
    setDetBusy(true);
    const patch = togglePatch(camera, kind);
    try {
      // `send` is a plain function with no per-caller side effects (issue #444 fix 1, adversarial
      // review round). The old code built its OWN Promise around `send` and resolved/rejected it
      // from inside there — but the queue entry has exactly one `send` slot, so the moment a SECOND
      // caller queued a patch for the same camera (the settings page mid-edit, another tap here),
      // that overwrote `send` before THIS call's request had even gone out, and this promise then
      // never settled — `detBusy` got stuck true and every detection button on the tile stayed
      // disabled. `queuePatch` now tracks each call's own revision and returns its own promise,
      // settled once a send carrying that revision resolves — see detectionSaves.js.
      //
      // Awaiting it (not just the PUT) also means `detBusy` only clears after `refreshCameras` (the
      // `onSaved` below) has actually landed (issue #444 fix 3) — otherwise a fast second tap could
      // read the still-stale `camera.detect_*` prop and re-send an already-current target state,
      // restarting the detector again for nothing.
      await queuePatch(camera.id, patch, {
        kind: null,
        immediate: true,
        send: (payload) => api.put(`/cameras/${camera.id}/detection`, payload),
        onSaved: refreshCameras,
      });
    } catch {
      // Leave the switch as-is on failure; the next refresh reflects the real state. The tile's own
      // failure feedback is a pre-existing gap (issue #444 only serializes its writes) — a failed
      // tile write does now show on the camera settings page's banner (CameraSettings.jsx).
    } finally {
      setDetBusy(false);
    }
  }
  // "Camera settings" from the gear sheet (admin only) → that camera's routed settings screen.
  // `from` makes its back button return to Live, where the gear sheet was opened.
  function openCameraSettings() {
    closeMenu();
    // The back button's label travels in router state, so it is looked up here, at click time, in the language now showing.
    navigate(`/cameras/${camera.id}`, { state: { from: { to: '/', label: t('nav.live') } } });
  }
  const manualModeRef = useRef(false);
  const videoWrapRef = useRef(null);

  // Double-tap to zoom in centered on the tap point; while zoomed, a single tap
  // re-centers the view on the new point (a way to "walk" the zoom around the frame
  // without zooming out first), and a double-tap resets back to normal size. Refs
  // (not just state) track the current values so the tap-timing logic always reads
  // what's actually true right now, not a stale value captured when the timer/handler
  // was first created.
  const [zoomed, setZoomedState] = useState(false);
  const [zoomOrigin, setZoomOrigin] = useState({ x: 50, y: 50 });
  const zoomedRef = useRef(false);
  const lastTapRef = useRef(0);
  const singleTapTimeoutRef = useRef(null);
  const DOUBLE_TAP_WINDOW_MS = 300;

  function setZoomed(value) {
    zoomedRef.current = value;
    setZoomedState(value);
  }

  // Track fullscreen state for this specific tile, and release the landscape lock on
  // exit so the rest of the app goes back to normal portrait behavior rather than
  // staying stuck sideways.
  useEffect(() => {
    let tileWasFullscreen = false;
    function handleFullscreenChange() {
      const tileIsFullscreen = document.fullscreenElement === videoWrapRef.current;
      setIsFullscreen(tileIsFullscreen);
      // Only this tile owns its native bar state. Another tile's fullscreen event
      // must not issue a competing call; leaving fullscreen restores the bars.
      if (tileIsFullscreen || (tileWasFullscreen && !document.fullscreenElement)) {
        void setNativeImmersive(tileIsFullscreen);
      }
      tileWasFullscreen = tileIsFullscreen;
      if (!document.fullscreenElement) {
        screen.orientation?.unlock?.();
      }
    }
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      // Unmount can skip fullscreenchange (for example, a camera is disabled mid-view).
      if (tileWasFullscreen) void setNativeImmersive(false);
    };
  }, []);

  // Keep the native foreground service in sync with this tile's state. The bridge
  // reference-counts across tiles, so several cameras can share one service and the
  // notification retitles itself as cameras join and leave.
  useEffect(() => {
    if (!isNativeApp()) return undefined;
    // A stopped tile releases its claim on the background service too - no point keeping a
    // foreground-audio notification alive for a camera whose stream we've torn down.
    setBackgroundListening(camera.id, camera.name, audioState === 'bg' && !stopped);
    return undefined;
  }, [audioState, camera.id, camera.name, stopped]);

  // If the person taps "Stop" on the Android notification, every tile in background
  // mode drops back to plain On. Also make sure an unmounting tile releases its
  // claim on the service rather than leaving it running forever.
  useEffect(() => {
    if (!isNativeApp()) return undefined;
    const unsubscribe = onBackgroundStopped(() => {
      setAudioState((s) => (s === 'bg' ? 'on' : s));
    });
    return () => {
      unsubscribe();
      setBackgroundListening(camera.id, camera.name, false);
    };
  }, [camera.id, camera.name]);

  function handleFirstConnectFailed() {
    // Only auto-switch if the person hasn't already made their own choice - e.g. if
    // they deliberately picked Low Latency mode again after an earlier auto-switch,
    // don't immediately override that choice too.
    if (!manualModeRef.current) setMode('compat');
  }

  function selectMode(newMode) {
    manualModeRef.current = true;
    setMode(newMode);
    // Sheet stays open so connection mode, quality and detection can all be tweaked before Done.
  }

  async function toggleFullscreen() {
    const wrap = videoWrapRef.current;
    if (!wrap) return;

    // Already fullscreen - this tap means "shrink back down."
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
      return;
    }

    // Can't be in PiP and fullscreen at once - cleanly exit PiP first rather than
    // letting the browser handle both transitions at the same time, which is what
    // was causing a blank/white result.
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture().catch(() => {});
    }

    // iOS Safari: no standard Fullscreen API for arbitrary elements, but video
    // elements have their own native fullscreen mode which rotates to landscape
    // automatically for video content - no separate orientation lock needed or possible.
    const videoEl = wrap.querySelector('video');
    if (videoEl?.webkitEnterFullscreen) {
      videoEl.webkitEnterFullscreen();
      return;
    }

    if (wrap.requestFullscreen) {
      wrap.requestFullscreen()
        .then(() => screen.orientation?.lock?.('landscape').catch(() => {}))
        .catch(() => {});
    }
  }

  async function enterPip() {
    const wrap = videoWrapRef.current;

    // Native Android: Activity PiP floats the whole app *window*, so PiP-ing from the grid
    // floats the entire UI and you can barely see the video. To float just the video, we
    // first fullscreen this tile - the video then fills the window - and only then enter
    // PiP, so the floating window shows the video alone. hasNativePip() is Android-only
    // (the Pip plugin isn't registered in the iOS shell), so iOS falls through to the web
    // path below. No native change needed: the native side floats whatever's on screen.
    if (isNativeApp() && hasNativePip()) {
      const alreadyFullscreen = document.fullscreenElement === wrap;
      let enteredFullscreenForPip = false;
      if (wrap && !alreadyFullscreen && wrap.requestFullscreen) {
        try {
          await wrap.requestFullscreen();
          enteredFullscreenForPip = true;
          screen.orientation?.lock?.('landscape').catch(() => {});
          // Let the WebView actually paint the fullscreen view before the PiP snapshot,
          // otherwise the float can capture the pre-fullscreen (whole-app) frame.
          await new Promise((resolve) => setTimeout(resolve, 250));
        } catch {
          // Fullscreen refused - fall through to a plain whole-window PiP rather than fail.
        }
      }
      // Record whether *we* entered fullscreen just for PiP, so leaving PiP can put the
      // user back where they were (dashboard) rather than stranding them in fullscreen.
      // If they were already fullscreen, leave that flag off so they stay there on return.
      setPipAutoEnteredFullscreen(enteredFullscreenForPip);
      if (await enterNativePip()) return;
      // Native PiP unexpectedly didn't start - undo any fullscreen we entered and clear.
      setPipAutoEnteredFullscreen(false);
      if (enteredFullscreenForPip && document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      return;
    }

    // Web / iOS path: element-level PiP on the <video> itself.
    const videoEl = wrap?.querySelector('video');
    if (!videoEl || !document.pictureInPictureEnabled || videoEl.disablePictureInPicture) return;

    // Can't be fullscreen and in PiP at once - cleanly exit fullscreen first and give
    // the browser a brief moment to settle before requesting PiP. Requesting both at
    // once left the page on a blank/white screen instead of a clean transition.
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 150));
    }

    videoEl.requestPictureInPicture().catch(() => {});
  }

  function cycleAudio() {
    // Tapping the speaker is an explicit "I want to control audio now", so clear any lingering
    // background-pause (from the lock-screen / notification Pause). Otherwise a stale pause
    // would keep Background mode silent even after toggling to it, until an app restart.
    setBackgroundPaused(false);
    setAudioState((current) => {
      let next;
      if (canBackgroundAudio) {
        next = current === 'off' ? 'on' : current === 'on' ? 'bg' : 'off';
      } else {
        next = current === 'off' ? 'on' : 'off';
      }
      try {
        localStorage.setItem(muteKey, next);
      } catch {
        // Private browsing / storage disabled - the state still works for this
        // session, it just won't be remembered next time.
      }
      return next;
    });
  }

  // If Background audio isn't available for this camera's current mode (iOS + Compatibility) but
  // the tile is somehow in it - e.g. it was listening in Background on Low latency and the user
  // switched it to Compatibility - drop back to plain On, so we don't claim a background session
  // iOS will just suspend.
  useEffect(() => {
    if (audioState === 'bg' && !canBackgroundAudio) {
      setAudioState('on');
      try {
        localStorage.setItem(muteKey, 'on');
      } catch {
        // ignore
      }
    }
  }, [canBackgroundAudio, audioState, muteKey]);

  // The three-state audio button's label. Which of the four is chosen is the same logic as before; only the words moved.
  const audioLabel =
    audioState === 'off'
      ? t('camera.audio.off', { name: camera.name })
      : audioState === 'bg'
        ? t('camera.audio.background', { name: camera.name })
        : canBackgroundAudio
          ? t('camera.audio.onBackground', { name: camera.name })
          : t('camera.audio.on', { name: camera.name });

  // Clean up any pending single-tap timer if the tile unmounts mid-wait.
  useEffect(() => () => clearTimeout(singleTapTimeoutRef.current), []);

  function handleVideoTap(e) {
    // Only the video area itself should trigger zoom gestures - taps on the overlay
    // buttons (mute, fullscreen, PiP, settings) shouldn't also register as a tap here.
    if (e.target.closest('button')) return;

    const rect = videoWrapRef.current.getBoundingClientRect();
    const point = {
      x: ((e.clientX - rect.left) / rect.width) * 100,
      y: ((e.clientY - rect.top) / rect.height) * 100,
    };

    const now = Date.now();
    const isDoubleTap = now - lastTapRef.current < DOUBLE_TAP_WINDOW_MS;
    lastTapRef.current = now;

    if (isDoubleTap) {
      clearTimeout(singleTapTimeoutRef.current);
      if (zoomedRef.current) {
        setZoomed(false); // double-tap while zoomed -> reset to normal size
      } else {
        setZoomOrigin(point);
        setZoomed(true); // double-tap at normal size -> zoom in centered here
      }
      return;
    }

    // Wait briefly to see if a second tap follows before treating this as a
    // deliberate single tap (which only does something while already zoomed).
    singleTapTimeoutRef.current = setTimeout(() => {
      if (zoomedRef.current) {
        setZoomOrigin(point); // single tap while zoomed -> re-center the view here
      }
    }, DOUBLE_TAP_WINDOW_MS);
  }

  // --- PTZ (pan/tilt) control, for ONVIF cameras that report support ---
  const [ptzOpen, setPtzOpen] = useState(false);
  const ptzHoldingRef = useRef(false);
  // Move velocity per nudge (ONVIF x/y are -1..1). Kept modest because some cameras
  // (notably Sonoff-hack / onvif_simple_server) answer ContinuousMove slowly and moving for a
  // variable 0.4-2.3s regardless of our hold time — a lower speed keeps that variable-length
  // move to a smaller, less jarring angle (distance = speed x time). A "real" ONVIF PTZ camera
  // responds in tens of ms and is unaffected either way.
  const PTZ_SPEED = 0.25;

  // Each press sends fixed-duration "nudges" (the server starts, holds, and stops the move),
  // so a tap always travels a consistent amount regardless of how briefly it was pressed or
  // of network timing. A quick tap completes exactly one nudge (the loop only re-checks the
  // hold flag after the in-flight nudge resolves); holding repeats nudges for continued
  // movement. No stranded moves - each nudge self-stops.
  async function ptzHoldLoop(pan, tilt) {
    if (ptzHoldingRef.current) return; // already running for this press
    ptzHoldingRef.current = true;
    while (ptzHoldingRef.current) {
      try {
        await api.post(`/cameras/${camera.id}/ptz/nudge`, { pan, tilt });
      } catch {
        break; // stop repeating if a nudge fails
      }
    }
  }
  function ptzEndHold() {
    ptzHoldingRef.current = false;
  }
  function ptzHold(pan, tilt) {
    return {
      onPointerDown: (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        ptzHoldLoop(pan, tilt);
      },
      onPointerUp: ptzEndHold,
      onPointerCancel: ptzEndHold,
      onPointerLeave: ptzEndHold,
    };
  }
  // Stop any active hold-loop if the tile unmounts mid-press.
  useEffect(() => () => { ptzHoldingRef.current = false; }, []);
  const tileState = cameraState(camera, t);

  return (
    <div className="camera-tile">
      <div className="camera-tile__video-wrap" ref={videoWrapRef} onClick={handleVideoTap}>
        <div
          className="camera-tile__zoom-layer"
          style={
            zoomed
              ? { transform: 'scale(2.5)', transformOrigin: `${zoomOrigin.x}% ${zoomOrigin.y}%` }
              : undefined
          }
        >
          {/* refreshNonce is part of the key: a pull-to-refresh bumps it, which remounts
              the player, tearing down and rebuilding the stream connection from scratch.
              This is the in-app equivalent of restarting the app to clear a WebRTC
              connection that's wedged "connected" but no longer delivering frames - and
              it works inside the native WebView, where a browser refresh gesture doesn't
              exist. Keyed here rather than on the tile so mute/zoom/mode state survives. */}
          {mode === 'live' ? (
            <WhepPlayer
              key={`live-${refreshNonce}`}
              mediamtxPath={effectivePath}
              active={streamActive}
              muted={effectiveMuted}
              onFirstConnectFailed={handleFirstConnectFailed}
              cameraName={camera.name}
              isBackgroundAudio={audioState === 'bg'}
              statusUnknown={!!camera.statusUnknown}
              frameTestId={frameTestId}
              onFrames={onFrames}
            />
          ) : (
            <HlsPlayer
              key={`compat-${refreshNonce}`}
              /* Compatibility (HLS) reads the sibling AAC path — MediaMTX's MPEG-TS HLS can't carry the
                 camera's own audio (e.g. Opus) that the main path uses for WebRTC. See transcoder.js. */
              mediamtxPath={`${effectivePath}-hls`}
              active={streamActive}
              muted={effectiveMuted}
              statusUnknown={!!camera.statusUnknown}
              frameTestId={frameTestId}
              onFrames={onFrames}
            />
          )}
        </div>

        <button
          className="pip-btn"
          onClick={enterPip}
          aria-label={t('camera.popOut', { name: camera.name })}
        >
          <PictureInPicture2 size={16} />
        </button>

        <button
          className="settings-btn"
          onClick={() => setModeMenuOpen((o) => !o)}
          aria-label={t('camera.cameraSettings')}
          aria-expanded={modeMenuOpen}
        >
          <Settings size={16} />
        </button>

        {modeMenuOpen && (
          <>
            <div className="tile-menu-backdrop" onClick={closeMenu} />
            <div
              className="tile-menu"
              role="dialog"
              aria-label={t('camera.settingsOf', { name: camera.name })}
              ref={sheetRef}
              onTouchStart={onSheetTouchStart}
              onTouchMove={onSheetTouchMove}
              onTouchEnd={onSheetTouchEnd}
              style={sheetDragY ? { transform: `translateY(${sheetDragY}px)`, transition: 'none' } : undefined}
            >
              <div className="tile-menu__grabber" aria-hidden="true" />
              <div className="tile-menu__title">{camera.name}</div>
              {/* The status word is no longer printed in the tile strip (the dot is on the video and the word is
                  visually hidden), so the sheet is where a sighted user can always read it: colour must never be
                  the only signal. Same dot and word as the strip, from the same cameraState(). */}
              <div className="tile-menu__state">
                <TileStatusDot dot={tileState.dot} />
                <span>{tileState.word}</span>
              </div>

              <div className="tile-menu__label">{t('camera.connectionMode')}</div>
              <div className="seg-track" role="group" aria-label={t('camera.connectionMode')} style={{ marginBottom: 12 }}>
                <button
                  type="button"
                  className={`seg-track__btn${mode === 'live' ? ' seg-track__btn--active' : ''}`}
                  aria-pressed={mode === 'live'}
                  onClick={() => selectMode('live')}
                >
                  {t('camera.lowLatency')}
                </button>
                <button
                  type="button"
                  className={`seg-track__btn${mode === 'compat' ? ' seg-track__btn--active' : ''}`}
                  aria-pressed={mode === 'compat'}
                  onClick={() => selectMode('compat')}
                >
                  {t('camera.compatibility')}
                </button>
              </div>

              {camera.has_sub && (
                <>
                  <div className="tile-menu__label">{t('camera.quality.label')}</div>
                  <div className="seg-track" role="group" aria-label={t('camera.quality.stream')} style={{ marginBottom: 12 }}>
                    <button
                      type="button"
                      className={`seg-track__btn${quality === 'high' ? ' seg-track__btn--active' : ''}`}
                      aria-pressed={quality === 'high'}
                      onClick={() => setQuality('high')}
                    >
                      {t('camera.quality.high')}
                    </button>
                    <button
                      type="button"
                      className={`seg-track__btn${quality === 'low' ? ' seg-track__btn--active' : ''}`}
                      aria-pressed={quality === 'low'}
                      onClick={() => setQuality('low')}
                    >
                      {t('camera.quality.low')}
                    </button>
                  </div>
                </>
              )}

              {isAdmin && (
                <>
                  <div className="tile-menu__label">{t('camera.detection')}</div>
                  <div className="detect-toggles" role="group" aria-label={t('camera.detectionToggles')}>
                    <button
                      type="button"
                      className={`detect-toggle${camera.detect_motion_enabled ? ' detect-toggle--on' : ''}`}
                      disabled={detBusy}
                      aria-pressed={!!camera.detect_motion_enabled}
                      onClick={() => toggleDetection('motion')}
                    >
                      <Zap size={20} aria-hidden="true" />
                      <span>{t('camera.motion')}</span>
                    </button>
                    <button
                      type="button"
                      className={`detect-toggle${camera.detect_sound_enabled ? ' detect-toggle--on' : ''}`}
                      disabled={detBusy}
                      aria-pressed={!!camera.detect_sound_enabled}
                      onClick={() => toggleDetection('sound')}
                    >
                      <AudioLines size={20} aria-hidden="true" />
                      <span>{t('camera.sound')}</span>
                    </button>
                    <button
                      type="button"
                      className={`detect-toggle${camera.detect_schedule_enabled ? ' detect-toggle--on' : ''}`}
                      disabled={detBusy}
                      aria-pressed={!!camera.detect_schedule_enabled}
                      onClick={() => toggleDetection('schedule')}
                    >
                      <Bell size={20} aria-hidden="true" />
                      <span>{t('camera.alerts')}</span>
                    </button>
                  </div>
                </>
              )}

              {/* Quick-silence: temporarily mute this camera's alerts, e.g. when you're still up at bedtime. */}
              <div className="tile-menu__label">{t('camera.silenceAlerts')}</div>
              <div className="silence-block">
                {snoozedUntil ? (
                  <button
                    type="button"
                    className="btn btn-secondary silence-btn silence-btn--muted"
                    disabled={snoozeBusy}
                    onClick={() => snoozeAlerts(0)}
                  >
                    <BellOff size={16} aria-hidden="true" />
                    {mutedUntil()}
                  </button>
                ) : showSilenceMenu ? (
                  <div className="silence-menu" role="group" aria-label={t('camera.silence.duration')}>
                    <button type="button" className="btn btn-sm btn-secondary" disabled={snoozeBusy}
                      onClick={() => snoozeAlerts(15)}>{t('camera.silence.min15')}</button>
                    <button type="button" className="btn btn-sm btn-secondary" disabled={snoozeBusy}
                      onClick={() => snoozeAlerts(30)}>{t('camera.silence.min30')}</button>
                    <button type="button" className="btn btn-sm btn-secondary" disabled={snoozeBusy}
                      onClick={() => snoozeAlerts(60)}>{t('camera.silence.hour1')}</button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary silence-btn"
                    disabled={snoozeBusy}
                    onClick={() => setShowSilenceMenu(true)}
                  >
                    <BellOff size={16} aria-hidden="true" />
                    {t('camera.silenceAlerts')}
                  </button>
                )}
              </div>

              <div className="tile-menu__actions">
                <button
                  type="button"
                  className="tile-menu__action tile-menu__action--stop"
                  onClick={() => { setStopped(!stopped); closeMenu(); }}
                >
                  {stopped ? <Play size={18} aria-hidden="true" /> : <Square size={18} aria-hidden="true" />}
                  {stopped ? t('camera.start') : t('camera.stop')}
                </button>
                {isAdmin && (
                  <button type="button" className="tile-menu__action" onClick={openCameraSettings}>
                    <Settings size={18} aria-hidden="true" />
                    {t('camera.cameraSettings')}
                  </button>
                )}
              </div>

              {confirmAction ? (
                <div style={{ marginBottom: 8 }}>
                  <div className="camera-tile__sub" style={{ margin: '0 2px 8px', textAlign: 'center' }}>
                    {confirmAction === 'reboot' ? t('camera.confirmReboot') : t('camera.confirmRestart')}
                  </div>
                  <ModalActions>
                    <button type="button" className="btn btn-secondary" onClick={() => setConfirmAction(null)}>
                      {t('camera.cancel')}
                    </button>
                    <button type="button" className="btn btn-danger"
                      onClick={confirmAction === 'reboot' ? rebootCameraNow : restartStreamNow}>
                      {confirmAction === 'reboot' ? t('camera.restartCamera') : t('camera.restartStream')}
                    </button>
                  </ModalActions>
                </div>
              ) : (
                <>
                  <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                    <button type="button" className="btn btn-secondary" style={{ flex: 1 }}
                      onClick={() => setConfirmAction('restart')} disabled={restarting}>
                      <RotateCcw size={16} />
                      {restarting ? t('camera.restarting') : t('camera.restartStream')}
                    </button>
                    {camera.reboot_capable && (
                      <button type="button" className="btn btn-secondary" style={{ flex: 1 }}
                        onClick={() => setConfirmAction('reboot')} disabled={rebooting}>
                        <Power size={16} />
                        {rebooting ? t('camera.rebooting') : t('camera.restartCamera')}
                      </button>
                    )}
                  </div>
                  <div className="camera-tile__sub" style={{ margin: '-2px 2px 8px', textAlign: 'center' }}>
                    {camera.reboot_capable ? t('camera.hintReboot') : t('camera.hintRestart')}
                  </div>
                  {rebootMsg && (
                    <div className="camera-tile__sub" style={{ margin: '-4px 2px 8px', textAlign: 'center', color: 'var(--offline)' }}>
                      {messageText(t, rebootMsg)}
                    </div>
                  )}
                </>
              )}

              <button className="tile-menu__done" onClick={closeMenu}>{t('camera.done')}</button>
            </div>
          </>
        )}

        {/* PTZ control - only for cameras that reported pan/tilt support over ONVIF. */}
        {camera.ptz_supported ? (
          <button
            className="ptz-btn"
            onClick={() => setPtzOpen((o) => !o)}
            aria-label={t('camera.move', { name: camera.name })}
            aria-expanded={ptzOpen}
          >
            <Move size={16} />
          </button>
        ) : null}

        {ptzOpen && (
          <>
            <div
              className="ptz-backdrop"
              onClick={() => {
                ptzEndHold();
                setPtzOpen(false);
              }}
            />
            <div className="ptz-pad" role="group" aria-label={t('camera.panTilt')}>
              <button className="ptz-arrow" aria-label={t('camera.tiltUp')} {...ptzHold(0, PTZ_SPEED)}>
                <ChevronUp size={24} />
              </button>
              <div className="ptz-pad__mid">
                <button className="ptz-arrow" aria-label={t('camera.panLeft')} {...ptzHold(-PTZ_SPEED, 0)}>
                  <ChevronLeft size={24} />
                </button>
                <button className="ptz-arrow" aria-label={t('camera.panRight')} {...ptzHold(PTZ_SPEED, 0)}>
                  <ChevronRight size={24} />
                </button>
              </div>
              <button className="ptz-arrow" aria-label={t('camera.tiltDown')} {...ptzHold(0, -PTZ_SPEED)}>
                <ChevronDown size={24} />
              </button>
            </div>
          </>
        )}

        <button
          className={`mute-btn${audioState === 'bg' ? ' mute-btn--bg' : ''}`}
          onClick={cycleAudio}
          aria-label={audioLabel}
        >
          {audioState === 'off' ? (
            <VolumeX size={16} />
          ) : audioState === 'bg' ? (
            <Radio size={16} />
          ) : (
            <Volume2 size={16} />
          )}
        </button>
        {/* Tap-to-talk (toggle): only for cameras an admin has set up two-way audio on. Tap to go
            live (button turns red + pulses), tap again to stop; auto-stops after a couple of minutes. */}
        {camera.talk_configured && (
          <button
            className={`talk-btn${talking ? ' talk-btn--active' : ''}`}
            onClick={toggleTalk}
            aria-label={talking ? t('camera.talkStop', { name: camera.name }) : t('camera.talk', { name: camera.name })}
            aria-pressed={talking}
            title={messageText(t, talkError) || (talking ? t('camera.talkStopHint') : t('camera.talkHint'))}
          >
            <Mic size={16} />
          </button>
        )}
        {/* The status dot lives on the video, top-left, vertically centred on the 30px control row (owner, 2026-11-15:
            it read oddly next to the child's name). With a mic button it sits just right of it (--after-mic); with
            none it takes the corner. Not interactive (pointer-events:none in CSS), so it never swallows a tap meant
            for the video or a button. Same dot and states as the camera sheet, from the same cameraState(). */}
        <TileStatusDot
          dot={tileState.dot}
          className={`camera-tile__video-dot${camera.talk_configured ? ' camera-tile__video-dot--after-mic' : ''}`}
        />
        {/* On-demand recording. Because the server is always buffering, this also captures the
            seconds BEFORE the tap — so you can hit it just after the moment. Recording shows a
            pulsing red dot and the elapsed time; it auto-stops at the configured cap. */}
        {camera.can_record && (
          <button
            className={`rec-btn${recording ? ' rec-btn--active' : ''}`}
            onClick={toggleRecord}
            aria-label={recording ? t('camera.recordStop', { name: camera.name }) : t('camera.record', { name: camera.name })}
            aria-pressed={recording}
            disabled={recBusy}
            title={messageText(t, recError) || (recording ? t('camera.recordStopHint') : t('camera.recordHint'))}
          >
            {/* Idle = ring with a centre dot (#680): the old solid disc was a lot of white on a bedside
                screen at night. Recording keeps the solid disc inside the red chip, so the state change
                (disc + timer + pulse) stays unmistakable. Same 16px footprint, so the tap target is
                unchanged. */}
            {/* The same ring-and-dot in both states (#680): the owner saw the solid disc swell into a big round
                circle the moment recording started and wanted the icon to stay the same. Recording is
                signalled by the red chip and the timer, not by a different shape. */}
            <RecordIcon size={16} />
            {recording && <span className="rec-btn__time">{fmtElapsed(recElapsed)}</span>}
          </button>
        )}
        <button
          className="fullscreen-btn"
          onClick={toggleFullscreen}
          aria-label={isFullscreen ? t('camera.exitFullscreen') : t('camera.viewFullscreen', { name: camera.name })}
        >
          {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>

        {/* Covers the whole tile when stopped - the stream is torn down (see streamActive),
            so this replaces the players' own idle overlay with a clear "you stopped this"
            message and a one-tap way to bring it back. */}
        {stopped && (
          <div className="camera-tile__stopped">
            <span>{t('camera.cameraStopped')}</span>
            <button className="btn btn-sm" onClick={() => setStopped(false)}>
              {t('camera.startCamera')}
            </button>
          </div>
        )}
      </div>
      <div className="camera-tile__meta">
        <div className="camera-tile__meta-left">
          {dragHandleProps && (
            <button className="drag-handle" {...dragHandleProps} aria-label={t('camera.reorder', { name: camera.name })}>
              <GripVertical size={16} />
            </button>
          )}
          <div className="camera-tile__identity">
            {/* The name, then the child. The status dot is no longer here (it moved onto the video, next to the mic).
                The word ("Online", "Offline", ...) is not printed here either: it follows the name as visually
                hidden text so a screen reader still reads "Camera, Online", and the camera's sheet prints it for
                everyone else (owner decision, Live card option C). */}
            <div className="camera-tile__title">
              <div className="camera-tile__name">{camera.name}</div>
              {/* ", Online" as ONE phrase: a language may punctuate the pause its own way. */}
              <span className="camera-tile__sr">{t('camera.srState', { state: tileState.word })}</span>
            </div>
            <div className="camera-tile__sub">{childName || t('camera.unassigned')}</div>
          </div>
        </div>
        {/* Every camera's chips stack in the same right-hand column, a Nightlight Camera's too (owner screenshot
            2026-11-20: its side-by-side chips did not match the others). */}
        <div className="status-row">
          {snoozedUntil && (
            <span className="camera-tile__reading" title={alertsMutedUntil()}>
              <BellOff size={16} className="camera-tile__reading-icon" aria-hidden="true" />
              {snoozeLabel}
            </span>
          )}
          {cameraReadingParts(camera, settings.temp_unit, home.display).map(({ key, Icon, text, title }) => (
            <span key={key} className="camera-tile__reading" title={title}>
              <Icon size={16} className="camera-tile__reading-icon" aria-hidden="true" />
              {text}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
