import { createTranslator, tk, ENGLISH } from './i18n.js';

// #1282 phase 2a. blockerCopy and videoTestMessage's words moved into locales/en.json; this file holds KEYS (tk), and
// TailscaleCard looks them up with its own t() where they are drawn. Only TailscaleCard reads either, so nothing else changes.
// errorMessage below is NOT moved: useTailscale.js keeps its result in state as a finished sentence and the hook's existing
// tests assert that sentence, so it stays English until the hook stores a code instead (a later change; listed in docs/translating.md).
export const blockerCopy = {
  host_network: tk('tailscale.blocker.host_network'),
  no_admin: tk('tailscale.blocker.no_admin'),
  not_installed: tk('tailscale.blocker.not_installed'),
};

// The KEY of the sentence for a blocker code (an unknown code gets the generic one), for t(). Own properties only: a code is
// server data, and 'constructor' must not find a prototype function.
export function blockerKey(code) {
  return Object.hasOwn(blockerCopy, code) ? blockerCopy[code] : tk('tailscale.blocker.default');
}

export function errorMessage(code, action) {
  if (code === 'busy') return 'Tailscale is finishing another step. Try again in a moment.';
  if (code === 'consent_required') return 'Tailscale needs you to approve HTTPS for your account first.';
  if (code === 'video_address_not_applied') return "Couldn't update the video address. Try again.";
  if (code === 'daemon_not_ready' || code === 'timeout') return 'Tailscale stopped. Watching at home still works.';
  if (action === 'sign-in') return 'Sign-in expired. Sign in again.';
  if (action === 'serve-enable') return "Couldn't turn on the secure address.";
  return "Couldn't save that. Try again.";
}

// `t` is the screen's translator. Without one the sentences are English: the unit test calls this with two arguments, and a
// screen with no provider reads English the same way.
const english = createTranslator(ENGLISH);
export function videoTestMessage(result, onTailnetOrigin, t = english) {
  if (!result) return null;
  if (result.outcome === 'connected') return onTailnetOrigin
    ? t('tailscale.video.connected')
    : t('tailscale.video.notViaTailscale');
  if (result.outcome === 'unsupported') return t('tailscale.video.unsupported');
  return t('tailscale.video.failed');
}
