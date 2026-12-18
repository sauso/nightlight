import { createTranslator, ENGLISH } from './i18n.js';

// #1282 phase 2b-1: the five status words come from the words files. `t` is the screen's translator, passed by the screens
// that are on t() (CameraTile, the Cameras page). Without one the words are English, as before: ChildCameraTile (phase 2c) still
// calls this with one argument and keeps showing English until its own phase, and cameraStatus.test.js asserts the English words.
// Which word is chosen is the same logic as before (disabled, then unknown, then the level); only the words moved.
const english = createTranslator(ENGLISH);

// #1076: a timed-out status check is unknown, so it keeps the connecting tempo instead of claiming a fault.
export function cameraState(cam, t = english) {
  if (cam.disabled) return { word: t('camera.state.disabled'), dot: 'neutral' };
  if (cam.statusUnknown) return { word: t('camera.state.unknown'), dot: 'connecting' };
  if (cam.statusLevel === 'live') return { word: t('camera.state.online'), dot: 'live' };
  if (cam.statusLevel === 'offline') return { word: t('camera.state.offline'), dot: 'offline' };
  return { word: t('camera.state.connecting'), dot: 'connecting' };
}
