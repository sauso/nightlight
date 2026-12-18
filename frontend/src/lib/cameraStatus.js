import { createTranslator, ENGLISH } from './i18n.js';

// #1282 phase 2b-1: the five status words come from the words files. `t` is the screen's translator, passed by the screens
// that are on t() (CameraTile, the Cameras page, and since phase 2c ChildCameraTile). Without one the words are English, as before:
// cameraStatus.test.js asserts the English words. Which word is chosen is the same logic as before (disabled, then unknown, then
// the level); only the words moved. Callers must decide what a camera IS from `dot` (or the camera), never by comparing `word`,
// which is in the person's language.
const english = createTranslator(ENGLISH);

// #1076: a timed-out status check is unknown, so it keeps the connecting tempo instead of claiming a fault.
export function cameraState(cam, t = english) {
  if (cam.disabled) return { word: t('camera.state.disabled'), dot: 'neutral' };
  if (cam.statusUnknown) return { word: t('camera.state.unknown'), dot: 'connecting' };
  if (cam.statusLevel === 'live') return { word: t('camera.state.online'), dot: 'live' };
  if (cam.statusLevel === 'offline') return { word: t('camera.state.offline'), dot: 'offline' };
  return { word: t('camera.state.connecting'), dot: 'connecting' };
}
