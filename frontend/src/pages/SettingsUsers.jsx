import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, ChevronRight, ChevronDown } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/AuthContext.jsx';
import AppHeader from '../components/AppHeader.jsx';
import Avatar from '../components/Avatar.jsx';
import { useHomeTime } from '../lib/useHomeTime.js';
import SessionLines from '../components/SessionLines.jsx';
import Modal from '../components/Modal.jsx';
import ModalActions from '../components/ModalActions.jsx';
import { revokeNote } from '../lib/tvSessions.js';
import { useT } from '../lib/I18nContext.jsx';
import { agoShort } from '../lib/timeWords.js';

// Rounds DOWN (a session last seen 59 s ago is "just now", 119 s is "1m ago"); EventLog and RecentAlerts round to the nearest. The
// words are lib/timeWords.js.
function timeAgo(iso, t) {
  const seconds = Math.floor((Date.now() - new Date(iso + 'Z').getTime()) / 1000);
  if (seconds < 60) return agoShort(t, 'now');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return agoShort(t, 'm', minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return agoShort(t, 'h', hours);
  return agoShort(t, 'd', Math.floor(hours / 24));
}

// The small status pill on a row: a disabled account (#1233, below) or the caregiver invite feature (#1094), or null for an
// ordinary account. The invite's three states, from the
// fields GET /auth/users adds (all additive: a server older than this sends none of them and no pill shows):
//  - password_set === false with a live invite: "Invite pending" (they have a link and have not used it);
//  - password_set === false with invite_expires_at null: "No active invite". NOT "expired": null also means revoked or never made,
//    and the server cannot tell the screen which, so the wording claims only what is known (the account cannot sign in);
//  - invite_accepted_at set (the server sends it for 7 days after the invite was used): "Joined <date>".
// `=== false`, not falsy, so an account with no `password_set` key is not mistaken for a pending one.
// Colours are the existing status-badge modifiers (gold highlight, grey, green), which already have both themes.
//
// #1233: a disabled account shows "Disabled" INSTEAD of any invite pill. It is the thing an admin needs to know first, and the
// invite pill would mislead: a disabled account's invite does not work (the server sends invite_expires_at null), so a pending
// one would read "No active invite" although the invite is kept and works again once the account is enabled. Grey (`--off`), the
// neutral colour a disabled camera also gets: a choice an admin made, not a fault. `=== true`, so a server older than this
// feature (no `disabled` key) shows no pill for it.
function statusPill(u, formatDay, t) {
  if (u.disabled === true) return { text: t('users.disabled'), cls: 'status-badge--off' };
  if (u.password_set === false) {
    return u.invite_expires_at
      ? { text: t('users.invitePending'), cls: 'status-badge--highlight' }
      : { text: t('users.noActiveInvite'), cls: 'status-badge--off' };
  }
  if (u.invite_accepted_at) {
    // UTC text with no zone marker; the `T` and `Z` make it a real instant (Safari refuses a space before the Z).
    const when = new Date(`${u.invite_accepted_at.replace(' ', 'T')}Z`);
    const day = formatDay(when);
    return { text: day ? t('users.joinedOn', { day }) : t('users.joined'), cls: 'status-badge--ok' };
  }
  return null;
}

// Caregiver management list. Each account that has signed-in devices carries a down arrow that opens
// that account's active sessions underneath it (they used to be one separate card listing everyone's).
// Adding / editing a caregiver happens on its own routed screen (UserSettings.jsx) rather than a modal.
export default function SettingsUsers() {
  const t = useT();
  const { logout } = useAuth();
  const { day } = useHomeTime();
  const navigate = useNavigate();
  const [users, setUsers] = useState([]);
  const [allSessions, setAllSessions] = useState([]);
  const [error, setError] = useState('');
  // Which accounts have their session list open. Empty = everything collapsed, which is how the page
  // starts (the sessions are a look-up, not the point of the screen). Keyed by user id so a reload
  // after a sign-out keeps the panel the admin is working in open.
  const [expanded, setExpanded] = useState(() => new Set());
  const [pendingFocusUserId, setPendingFocusUserId] = useState(null);
  const rowOpenRefs = useRef(new Map());

  async function load() {
    try {
      // Both reads are issued together and both states are set together. Two sequential awaits rendered the
      // rows first WITHOUT their arrows and then shifted every row that has sessions when the second reply
      // arrived (a layout jump). #1093, Codex plan review 2026-11-17: joining by user id also keeps
      // a rename between these reads from detaching that account's sessions.
      const [nextUsers, nextSessions] = await Promise.all([
        api.get('/auth/users'),
        api.get('/auth/sessions/all'),
      ]);
      setUsers(nextUsers);
      setAllSessions(nextSessions);
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    }
  }

  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (pendingFocusUserId === null) return;
    // #1093, Codex plan review 2026-11-17: the deleted button (and sometimes its arrow) unmounts after reload.
    // Focus the same user's open control after render, then clear the key so a later sign-out can focus it again.
    rowOpenRefs.current.get(pendingFocusUserId)?.focus();
    setPendingFocusUserId(null);
  }, [pendingFocusUserId]);

  const displayName = (u) => [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username;

  function toggleSessions(id) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  // As on Account: ending a session also disconnects the TVs it connected (design §8). The note applies when the SAME account has a
  // TV in its list; only then is the extra step asked, so ending an ordinary session stays one tap.
  const [revoking, setRevoking] = useState(null); // { session, userId }
  function askToTerminate(s, userId, accountSessions) {
    if (revokeNote(s, accountSessions, t)) { setRevoking({ session: s, userId }); return; }
    terminateSession(s, userId);
  }

  async function terminateSession(s, userId) {
    try {
      await api.del(`/auth/sessions/${s.id}`);
      if (s.is_current) { logout(); return; }
      if (await load()) setPendingFocusUserId(userId);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <>
      <AppHeader title={t('users.title')} back={{ to: '/settings', label: t('users.settings') }} />
      <main className="app-main">
        {error && <div className="error-banner">{error}</div>}

        <div className="card tight">
          <h2 className="card-heading">{t('users.accounts')}</h2>
          {users.map((u) => {
            const open = () => navigate(`/settings/users/${u.id}`);
            // #1093, Codex plan review 2026-11-17: the stable owner id survives a rename between API reads.
            const sessions = allSessions.filter((s) => s.user_id === u.id);
            const isOpen = expanded.has(u.id);
            const panelId = `user-sessions-${u.id}`;
            const pill = statusPill(u, (d) => day(d, { month: 'short', day: 'numeric' }), t);
            return (
              <div className="user-row" key={u.id}>
                {/* The row is two SIBLING controls, not one button holding another: a button inside a role=button
                    is invalid nesting, and a tap on the arrow must not also open the account. */}
                <div className="user-row__line">
                  <div
                    className="user-row__open"
                    ref={(node) => { if (node) rowOpenRefs.current.set(u.id, node); else rowOpenRefs.current.delete(u.id); }}
                    role="button"
                    tabIndex={0}
                    onClick={open}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                      <Avatar name={displayName(u)} src={u.photo} size={50} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 500 }}>{displayName(u)}</div>
                        <div className="camera-tile__sub">{u.username} · {u.role === 'admin' ? t('users.role.admin') : u.role === 'caregiver' ? t('users.role.caregiver') : u.role}</div>
                        {pill && <span className={`status-badge status-badge--sm ${pill.cls}`} style={{ marginTop: 4 }}>{pill.text}</span>}
                      </div>
                    </div>
                    <ChevronRight size={18} style={{ opacity: 0.45, flexShrink: 0 }} aria-hidden="true" />
                  </div>
                  {/* No sessions, no toggle: an arrow that opens an empty panel would be a control with nothing behind it.
                      The name stays the same open or closed; aria-expanded carries the state. */}
                  {sessions.length > 0 && (
                    <button
                      type="button"
                      className="user-row__toggle"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      aria-label={t('users.showSessions', { name: displayName(u) ?? '', count: sessions.length })}
                      onClick={() => toggleSessions(u.id)}
                    >
                      <ChevronDown size={18} className="user-row__toggle-chev" aria-hidden="true" />
                    </button>
                  )}
                </div>
                {sessions.length > 0 && (
                  <div className="user-row__sessions" id={panelId} hidden={!isOpen}>
                    {sessions.map((s) => (
                      <div className="list-row" key={s.id}>
                        <div className="list-row__main">
                          <SessionLines session={s} activeText={t('users.activeWhen', { when: timeAgo(s.last_seen_at, t) })} />
                        </div>
                        <button type="button" className="icon-btn" onClick={() => askToTerminate(s, u.id, sessions)}>{s.kind === 'tv' ? t('users.disconnect') : t('users.signOut')}</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          <button type="button" className="btn btn-primary" onClick={() => navigate('/settings/users/new')} style={{ marginTop: 12 }}>
            <Plus size={16} aria-hidden="true" /> {t('users.addUser')}
          </button>
        </div>
      </main>
      {revoking && (
        <Modal title={t('users.revokeTitle')} onClose={() => setRevoking(null)}>
          {/* A session from an older server may have no device name; t() must not print {device}. */}
          <p>{t('users.revokeBody', { device: revoking.session.device ?? '', note: revokeNote(revoking.session, allSessions.filter((x) => x.user_id === revoking.userId), t) ?? '' })}</p>
          <ModalActions>
            <button className="btn btn-secondary" type="button" onClick={() => setRevoking(null)}>{t('users.cancel')}</button>
            <button className="btn btn-danger" type="button" onClick={() => { const { session, userId } = revoking; setRevoking(null); terminateSession(session, userId); }}>{t('users.signOut')}</button>
          </ModalActions>
        </Modal>
      )}
    </>
  );
}
