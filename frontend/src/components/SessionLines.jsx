import { useHomeTime } from '../lib/useHomeTime.js';
import { isTvSession, tvTitle, tvConnectedLine } from '../lib/tvSessions.js';

// The two text lines of a row in a sessions list: what it is, and when it was last active. An ordinary session shows its browser
// string (as it always did); a TV shows its label and "TV", and where it was connected from (planning/tv-pairing-design.md §8).
// Both are text only: a TV chose its own label, so it must never be read as markup.
//
// `activeText` is the page's own "Active 3h ago" wording, passed in so the two pages keep the one phrasing they already had.
const WHEN = Object.freeze({ day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export default function SessionLines({ session, activeText }) {
  const { dateTime } = useHomeTime();
  if (!isTvSession(session)) {
    return (
      <>
        <div className="list-row__title">{session.device}{session.is_current ? ' (this device)' : ''}</div>
        <div className="camera-tile__sub">{activeText}</div>
      </>
    );
  }
  // `created_at` is UTC text with no zone marker (the same reading as the sessions' `last_seen_at`): append the Z, in the house's
  // time zone like every other time in the app.
  const created = new Date(`${String(session.created_at).replace(' ', 'T')}Z`);
  const when = Number.isFinite(created.getTime()) ? dateTime(created, WHEN) : '';
  return (
    <>
      <div className="list-row__title">{tvTitle(session)}{session.is_current ? ' (this device)' : ''}</div>
      <div className="camera-tile__sub">{tvConnectedLine(session, when)}</div>
      <div className="camera-tile__sub">{activeText}</div>
    </>
  );
}
