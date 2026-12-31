import { createTranslator, ENGLISH, tk } from './i18n.js';

// A missing or unrecognised result says nothing about what was heard: analysis may be off or the clip absent.
// The words are keys (#1282, phase 2d-2) and the translator is an OPTIONAL second argument that answers English without one, so a
// caller with no translator (a test, or code outside the app's provider) still reads exactly what it read before. Every screen that
// shows a sound label passes its own `t` (the clip management page was the last, in phase 2e).
const english = createTranslator(ENGLISH);
const AUDIO_LABEL_TEXT = { cry: tk('audioLabel.cry'), cough: tk('audioLabel.cough'), voice: tk('audioLabel.voice') };

export function audioLabelText(label, t = english) {
  return Object.hasOwn(AUDIO_LABEL_TEXT, label) ? t(AUDIO_LABEL_TEXT[label]) : null;
}
