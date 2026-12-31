// How a signed-in TV appears in the sessions lists (Account "Signed in on", Settings → Users) and what revoking a session says
// about the TVs it connected. planning/tv-pairing-design.md §8. The server sends `kind`, `label` and `paired_from` on every
// session; a server older than that sends none, and every row is then an ordinary one.

import { createTranslator, ENGLISH } from './i18n.js';

export const isTvSession = (s) => s?.kind === 'tv';

// #1282 phase 2a: tvTitle and tvConnectedLine take the screen's translator as an optional last argument. Only SessionLines.jsx
// calls them, and it passes its own; called without one (a caller that has no provider) they answer in English, as before.
// revokeNote uses the caller's words when the Users screen provides them; other callers keep English.
const english = createTranslator(ENGLISH);

// The TV's own name for itself is untrusted text and is shown as text only (React escapes it). A TV that calls itself just "TV"
// (the TV app's own label, pages/TvPair.jsx) would read "TV (TV)", so it shows once.
export function tvTitle(s, t = english) {
  const label = typeof s?.label === 'string' ? s.label.trim() : '';
  return label && label.toLowerCase() !== 'tv' ? t('sessions.tvNamed', { label }) : t('sessions.tv');
}

// "Connected from <the phone or browser that approved it>, <when>". A TV signed in by password has no approving device
// (`paired_from` is null), and saying "connected from" nothing would be wrong: it says how it signed in instead. `when` is
// already formatted (home time zone; date wording is phase 3). Four whole sentences, not a sentence plus ", " + when, so a
// language orders them its own way.
export function tvConnectedLine(s, when, t = english) {
  const from = typeof s?.paired_from === 'string' ? s.paired_from.trim() : '';
  if (from) return when ? t('sessions.connectedFromAt', { from, when }) : t('sessions.connectedFrom', { from });
  return when ? t('sessions.signedInWithPasswordAt', { when }) : t('sessions.signedInWithPassword');
}

// The sentence on the confirmation for ending a session (design §8): revoking a session also disconnects the TVs it connected
// (the server cascades on a revoke, not on a plain sign-out).
//
// The list does NOT say which session connected which TV (the server keeps `paired_by_session` to itself: it is another session's
// id), so this cannot tell "this phone paired that TV" from "that TV was paired elsewhere". It says it whenever the same account
// has a TV in the list, which is when it can be true, and nothing when it cannot. A TV row itself never gets it (a TV pairs
// nothing). `siblings` is the list the row is in; for the admin's all-accounts list the caller passes one account's sessions.
export const REVOKE_TV_NOTE = 'This also disconnects any TV it connected.';
export function revokeNote(session, siblings, t = english) {
  if (!session || isTvSession(session)) return null;
  return (siblings || []).some(isTvSession) ? t('users.revokeTvNote') : null;
}
