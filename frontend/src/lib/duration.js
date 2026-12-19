import { durationText } from './timeWords.js';

// Children list sleep: use the detail card's existing duration wording on both cards.
// `t` is the caller's translator (English without one): "7h 12m" in English, "7 h 12 min" in French (lib/timeWords.js).
export function fmtDur(min, t) {
  if (min == null) return '';
  return durationText(t, min);
}
