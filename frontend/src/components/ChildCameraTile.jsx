import { Settings, Video } from 'lucide-react';
import { cameraState } from '../lib/cameraStatus.js';
import { useT } from '../lib/I18nContext.jsx';

// A child's camera on their page (UI refresh PR D, the approved design): a dark tile with a status chip and a "Watch live" button.
// It is NOT a live picture. The page opens often and a stream per child per visit is the wrong cost; the live picture is one
// tap away on the Live tab, which is what the button does.
//
// ★ A SLIM ROW, NOT A PICTURE AREA (owner, staging phone 2026-11-13). It used to be a 192px tile with a big empty bed icon where a
// picture would be. This tile never has a picture (nothing here fetches a snapshot or a stream), so that space was always empty
// and pushed everything below it down a screen. It is now one row: status dot and name with the detection line under it, then
// Watch live and the gear. If a preview image is ever added here, it belongs ABOVE this row at 16:9 and only when an image exists.
//
// It replaces the small CameraRow list (and its "Cameras · n" heading, the Online/Offline pill and the MOTION/SOUND/PTZ/TALK
// badges). The PTZ and TALK badges are on the Cameras tab, which is where a camera is looked after. Whether motion and sound
// detection are ON is kept here as one quiet line of words (below), for every role: a caregiver has no other place that says
// whether the camera is listening (the owner asked for it back, 2026-11-13).
//
// ★ STATUS IS NEVER JUST A COLOUR (#1077, Codex plan review 2026-11-17). The chip says Offline, Connecting,
// Status unknown or Disabled in words beside the dot. Online adds no visible word: the chip
// would otherwise read "Online" next to every camera forever, which is noise on the normal case. A screen reader still hears it
// (visually hidden text).
//
// (The detection line and the settings gear are explained where they are defined, below.)

// "Motion on · Sound on", or "Motion off" / "Sound off" for what is off. Words, never colour alone. It reads the same two camera
// fields the old MOTION/SOUND badges read (detect_motion_enabled, detect_sound_enabled; INTEGER NOT NULL DEFAULT 0, so every
// stored camera has both). The old badges appeared only when a feature was ON; an OFF feature is now said in words, as the owner
// asked. Two cases say nothing: a camera object carrying neither field (an unknown state is not "off"), and a DISABLED camera
// (nothing runs on it, so "Motion on" would be false; the chip already says "Disabled").
//
// Words (#1282, phase 2c): the line is built from the Cameras page's own four phrases ("Motion on", "Sound off", ...: same words,
// same meaning) joined by ONE phrase of ours, so a language can word each half and order the two. It was one English template with
// "on" and "off" cut in, which no language could reorder.
function detectionLine(cam, t) {
  if (cam.disabled) return null;
  if (cam.detect_motion_enabled === undefined && cam.detect_sound_enabled === undefined) return null;
  return t('childTile.detection', {
    motion: cam.detect_motion_enabled ? t('cameras.motionOn') : t('cameras.motionOff'),
    sound: cam.detect_sound_enabled ? t('cameras.soundOn') : t('cameras.soundOff'),
  });
}

// `onSettings` is passed only for an admin: camera settings are admin-only (the route is behind AdminProtected), and the old
// row was a button for an admin and a plain div for a caregiver for exactly that reason. The gear keeps that, so the design's
// tile does not take the admin's way into a camera's settings away; a caregiver sees no control that can only end in a redirect.
export default function ChildCameraTile({ cam, onWatch, onSettings }) {
  // #1077, Codex plan review 2026-11-17: use the Cameras tab's status so an unknown check never claims Offline.
  const t = useT();
  const { word, dot } = cameraState(cam, t);
  // The state is decided from the camera, never from the WORD: `word` is now in the person's language, so comparing it with
  // 'Disabled' or 'Online' would stop matching the day a language is added. cameraState answers dot 'neutral' only for a disabled
  // camera and dot 'live' only for an online one, so these two lines give the same classes as the word comparisons they replace.
  const status = dot === 'neutral' ? 'disabled' : dot === 'live' ? 'online' : dot;
  const detection = detectionLine(cam, t);
  return (
    <div className={`child-cam child-cam--${status}`}>
      <div className="child-cam__info">
        <span className="child-cam__chip">
          <span className="child-cam__dot" aria-hidden="true" />
          <span className="child-cam__name">{cam.name}</span>
          {/* The leading space is part of the visible-hidden text as it always was; the phrase itself carries none. */}
          {status === 'online' && <span className="child-cam__sr">{' '}{t('childTile.srOnline')}</span>}
          {status !== 'online' && <span className="child-cam__state">{t('childTile.state', { state: word })}</span>}
        </span>
        {detection && <span className="child-cam__detect">{detection}</span>}
      </div>
      {/* Not on a disabled camera: the Live tab hides disabled cameras (LiveMonitor filters them out), so the button would
          open a page that does not show this camera. The chip already says "Disabled". */}
      {status !== 'disabled' && (
        <button type="button" className="child-cam__watch" onClick={onWatch}>
          <Video size={16} aria-hidden="true" /> {t('childTile.watchLive')}
        </button>
      )}
      {onSettings && (
        // `?? ''`: the translator leaves a literal {name} when the value is missing (a camera always has a name; this is the guard).
        <button type="button" className="child-cam__settings" onClick={onSettings} aria-label={t('childTile.cameraSettingsFor', { name: cam.name ?? '' })}>
          <Settings size={18} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
