import { useEffect, useRef, useState } from 'react';
import { Sun, Moon, Monitor } from 'lucide-react';
import { api, SLOW_REQUEST_TIMEOUT_MS } from '../lib/api.js';
import { useAuth } from '../lib/AuthContext.jsx';
import { getTheme, setTheme, subscribeTheme } from '../lib/theme.js';
import Modal from '../components/Modal.jsx';
import ModalActions from '../components/ModalActions.jsx';
import AppHeader from '../components/AppHeader.jsx';
import SwitchRow from '../components/SwitchRow.jsx';
import AvatarEditor from '../components/AvatarEditor.jsx';
import TwoFactorSection from '../components/TwoFactorSection.jsx';
import { fileToAvatarDataUrl } from '../lib/imageResize.js';
import { useLater } from '../lib/useLater.js';
import SessionLines from '../components/SessionLines.jsx';
import { revokeNote } from '../lib/tvSessions.js';
import { useT, useLanguage, languageLabel } from '../lib/I18nContext.jsx';

const THEME_OPTIONS = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
];
import {
  notificationsSupported,
  notificationsEnabled,
  enableNotifications,
  disableNotifications,
  getServerPushStatus,
} from '../lib/pushNotifications.js';

const BLANK_PASSWORD_FORM = { current_password: '', new_password: '', confirm_password: '' };

function timeAgo(iso) {
  const seconds = Math.floor((Date.now() - new Date(iso + 'Z').getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function Account() {
  const { user, logout, refresh } = useAuth();
  const [sessions, setSessions] = useState([]);
  const [error, setError] = useState('');
  const [photoStatus, setPhotoStatus] = useState(''); // '' | 'saving' | 'saved'
  const [theme, setThemeState] = useState(getTheme());
  useEffect(() => subscribeTheme(() => setThemeState(getTheme())), []);
  const later = useLater(); // the name and password "saved" ticks: cancelled when the page goes away (#855)
  const photoTimerRef = useRef(null); // the "Photo saved" tick's 2 s timer (#855), cancelled on unmount
  const mountedRef = useRef(true); // false once the page is gone: a save still in flight must not start the timer then
  useEffect(() => {
    mountedRef.current = true; // set again, not just initialised: StrictMode runs cleanup and mount once in dev
    return () => { mountedRef.current = false; clearTimeout(photoTimerRef.current); };
  }, []);

  async function savePhoto(photo) {
    setError('');
    setPhotoStatus('saving');
    try {
      await api.put('/auth/me', { photo }, { timeoutMs: SLOW_REQUEST_TIMEOUT_MS });
      await refresh();
      setPhotoStatus('saved');
      // #855: same as ChildSettings. Keep the timer id so leaving the page cancels it, and a second save inside the
      // 2 s restarts it rather than being blanked early by the first. No timer if the page closed while the save was
      // in flight (the unmount cleanup has already run; Codex review of #858).
      if (!mountedRef.current) return;
      clearTimeout(photoTimerRef.current);
      photoTimerRef.current = setTimeout(() => setPhotoStatus(''), 2000);
    } catch (err) {
      setError(err.message);
      setPhotoStatus('');
    }
  }
  async function onPhoto(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      await savePhoto(dataUrl);
    } catch (err) {
      setError(err.message);
    }
  }

  function chooseTheme(value) {
    setThemeState(value);
    setTheme(value); // per-device; applies immediately (see lib/theme.js)
  }

  // #1282, phase 1a. ONLY the Language card below is translated on this page; the rest of Account moves onto t() in phase 2.
  // It saves the moment it is changed (like the theme, unlike the name and password forms), through the provider's
  // setLanguage, which owns the order: save first, and only after the server agrees do the words, the device's remembered
  // choice and the auth user change. A failed save therefore leaves the picker and the words on the old language and shows
  // the error here. '' is "Same as the household" and is sent as null (the server clears the person's own choice).
  const t = useT();
  const { languages, chosen, setLanguage } = useLanguage();
  const [languageBusy, setLanguageBusy] = useState(false);
  async function chooseLanguage(value) {
    setError('');
    setLanguageBusy(true);
    try {
      await setLanguage(value || null);
    } catch (err) {
      setError(err.message);
    } finally {
      if (mountedRef.current) setLanguageBusy(false);
    }
  }

  // Display name (first/last) — self-service; the username/login id stays admin-managed.
  const [nameForm, setNameForm] = useState({ first_name: '', last_name: '' });
  const [nameBusy, setNameBusy] = useState(false);
  const [nameSaved, setNameSaved] = useState(false);
  useEffect(() => {
    setNameForm({ first_name: user?.first_name || '', last_name: user?.last_name || '' });
  }, [user?.first_name, user?.last_name]);

  async function saveName(e) {
    e.preventDefault();
    setNameBusy(true);
    setError('');
    try {
      await api.put('/auth/me', { first_name: nameForm.first_name, last_name: nameForm.last_name });
      await refresh();
      setNameSaved(true);
      later(() => setNameSaved(false), 2000);
    } catch (err) {
      setError(err.message);
    } finally {
      setNameBusy(false);
    }
  }
  const [busy, setBusy] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordForm, setPasswordForm] = useState(BLANK_PASSWORD_FORM);
  const [passwordError, setPasswordError] = useState('');
  const [passwordSaved, setPasswordSaved] = useState(false);
  // Notifications (per-device, native app only).
  const [notifEnabled, setNotifEnabled] = useState(notificationsEnabled());
  const [serverPush, setServerPush] = useState(null); // { configured, push_enabled } | null (loading)
  const [notifBusy, setNotifBusy] = useState(false);

  useEffect(() => {
    if (notificationsSupported()) getServerPushStatus().then(setServerPush);
  }, []);

  async function toggleNotifications(on) {
    setNotifBusy(true);
    try {
      if (on) await enableNotifications();
      else await disableNotifications();
      setNotifEnabled(notificationsEnabled());
    } finally {
      setNotifBusy(false);
    }
  }

  async function load() {
    try {
      setSessions(await api.get('/auth/sessions'));
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, [user]);

  function displayName(u) {
    const name = [u.first_name, u.last_name].filter(Boolean).join(' ');
    return name || u.username;
  }

  async function changeOwnPassword(e) {
    e.preventDefault();
    setPasswordError('');
    if (passwordForm.new_password !== passwordForm.confirm_password) {
      setPasswordError("New passwords don't match");
      return;
    }
    setBusy(true);
    try {
      await api.put('/auth/me/password', {
        current_password: passwordForm.current_password,
        new_password: passwordForm.new_password,
      });
      setChangingPassword(false);
      setPasswordForm(BLANK_PASSWORD_FORM);
      setPasswordSaved(true);
      later(() => setPasswordSaved(false), 2500);
    } catch (err) {
      setPasswordError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Ending a session also disconnects the TVs it connected (the server cascades on a revoke, design §8), so the person is told
  // before it happens. Not for a plain "Sign out" at the bottom of the page, which ends nothing but this device's sign-in.
  // The current session keeps its browser confirm() (its own test pins it) with the sentence added; any other session asks in a
  // dialog, but only when the sentence applies (a TV is in the list): without one, ending another device stays one tap, as it was.
  const [revoking, setRevoking] = useState(null);
  function askToTerminate(s) {
    if (!s.is_current && revokeNote(s, sessions)) { setRevoking(s); return; }
    terminateSession(s);
  }

  async function terminateSession(s) {
    if (s.is_current) {
      const note = revokeNote(s, sessions);
      if (!confirm(`This will sign you out of this device too.${note ? ` ${note}` : ''} Continue?`)) return;
    }
    try {
      await api.del(`/auth/sessions/${s.id}`);
      if (s.is_current) {
        logout();
        return;
      }
      await load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <>
      <AppHeader title={displayName(user || {})} back={{ to: '/settings', label: 'Settings' }} />
      <main className="app-main">
        {error && <div className="error-banner">{error}</div>}

        <div className="card">
          <form onSubmit={saveName}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 14 }}>
              <AvatarEditor name={[nameForm.first_name, nameForm.last_name].filter(Boolean).join(' ') || user?.username} src={user?.photo} size={64} onChange={onPhoto} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{user?.username}</div>
                <div className="camera-tile__sub" style={{ textTransform: 'capitalize' }}>{user?.role}</div>
                {(photoStatus || user?.photo) && (
                  <div style={{ display: 'flex', gap: 12, marginTop: 4 }}>
                    {photoStatus && (
                      <span className="camera-tile__sub" style={{ color: 'var(--accent-text)' }}>
                        {photoStatus === 'saving' ? 'Saving…' : 'Saved ✓'}
                      </span>
                    )}
                    {user?.photo && (
                      <button type="button" className="icon-btn" style={{ padding: 0 }} onClick={() => savePhoto(null)}>Remove</button>
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="onvif-box__row">
              <div className="field" style={{ marginBottom: 10 }}>
                <label htmlFor="first-name">First name</label>
                <input id="first-name" value={nameForm.first_name}
                  onChange={(e) => setNameForm({ ...nameForm, first_name: e.target.value })} placeholder="First" />
              </div>
              <div className="field" style={{ marginBottom: 10 }}>
                <label htmlFor="last-name">Last name</label>
                <input id="last-name" value={nameForm.last_name}
                  onChange={(e) => setNameForm({ ...nameForm, last_name: e.target.value })} placeholder="Last" />
              </div>
            </div>
            <button className="btn btn-secondary" type="submit" disabled={nameBusy}>
              {nameBusy ? 'Saving…' : nameSaved ? 'Saved ✓' : 'Save name'}
            </button>
          </form>
          {/* Change-password lives in the identity card, right under Save name — same tile as the rest
              of "who I am". type="button" so it opens the modal without submitting the name form. */}
          {passwordSaved && <div className="saved-banner" style={{ marginTop: 12 }}>Password updated ✓</div>}
          <button
            type="button"
            className="btn btn-peri"
            style={{ marginTop: 12 }}
            onClick={() => { setPasswordForm(BLANK_PASSWORD_FORM); setPasswordError(''); setChangingPassword(true); }}
          >
            Change my password
          </button>
        </div>

        <div className="card" style={{ marginBottom: 14 }}>
          <h2 className="card-heading">Appearance</h2>
          <div className="seg-track" role="group" aria-label="Theme">
            {THEME_OPTIONS.map(({ value, label, Icon }) => (
              <button
                key={value}
                type="button"
                className={`seg-track__btn${theme === value ? ' seg-track__btn--active' : ''}`}
                aria-pressed={theme === value}
                onClick={() => chooseTheme(value)}
              >
                <Icon size={18} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
          <div className="camera-tile__sub" style={{ marginTop: 8 }}>
            Applies to this device only. System follows your phone's light / dark setting.
          </div>
        </div>

        {/* Hidden while the registry lists ONE language: there is nothing to choose, and this release must change nothing a
            person can see until a second language is added to the list (docs/translating.md). */}
        {languages.length > 1 && (
          <div className="card" style={{ marginBottom: 14 }}>
            <h2 className="card-heading">{t('account.language.heading')}</h2>
            <div className="field" style={{ marginBottom: 0 }}>
              <select
                aria-label={t('account.language.heading')}
                value={chosen ?? ''}
                disabled={languageBusy}
                onChange={(e) => chooseLanguage(e.target.value)}
              >
                <option value="">{t('account.language.sameAsHousehold')}</option>
                {languages.map((entry) => (
                  <option key={entry.code} value={entry.code}>{languageLabel(entry, t)}</option>
                ))}
              </select>
            </div>
            <div className="camera-tile__sub" style={{ marginTop: 8 }}>
              {t('account.language.help')}
            </div>
          </div>
        )}

        <TwoFactorSection />

        {notificationsSupported() && (
          <>
            <div className="card" style={{ marginBottom: 14 }}>
              <h2 className="card-heading">Notifications</h2>
              {serverPush && !serverPush.configured ? (
                <div className="camera-tile__sub" style={{ padding: 12 }}>
                  Notifications aren't set up on this server yet. An admin needs to add a Firebase
                  project — see <strong>docs/notifications.md</strong>.
                </div>
              ) : serverPush && !serverPush.push_enabled ? (
                <div className="camera-tile__sub" style={{ padding: 12 }}>
                  Push notifications are set up but not enabled on this server yet. An admin can turn
                  them on under <strong>Settings → Integrations → Push notifications</strong>.
                </div>
              ) : (
                <>
                  <SwitchRow label="Send motion alerts to this device" checked={notifEnabled}
                    disabled={notifBusy || !serverPush}
                    onChange={(e) => toggleNotifications(e.target.checked)} />
                  <div className="camera-tile__sub" style={{ padding: '0 12px 12px' }}>
                    Get a push notification when a camera with motion detection sees movement, even
                    when the app is closed. Turning this on asks for notification permission.
                    {/* #384: this switch applies at once; the name and password forms on this page wait for their own Save. */}
                    {' '}It applies to this device only, as soon as you change it. The name and password
                    forms on this page are saved with their own buttons.
                  </div>
                </>
              )}
            </div>
          </>
        )}

        <div className="card" style={{ marginBottom: 14 }}>
          <h2 className="card-heading">Signed in on</h2>
          {sessions.map((s) => (
            <div className="list-row" key={s.id}>
              <div className="list-row__main">
                <SessionLines session={s} activeText={`Active ${timeAgo(s.last_seen_at)}`} />
              </div>
              <button className="icon-btn" onClick={() => askToTerminate(s)}>
                {s.kind === 'tv' ? 'Disconnect' : 'Sign out'}
              </button>
            </div>
          ))}
        </div>

        <button className="btn btn-danger" onClick={logout}>Sign out</button>
      </main>

      {revoking && (
        <Modal title="Sign out this device?" onClose={() => setRevoking(null)}>
          <p>{revoking.device} will have to sign in again. {revokeNote(revoking, sessions)}</p>
          <ModalActions>
            <button className="btn btn-secondary" type="button" onClick={() => setRevoking(null)}>Cancel</button>
            <button className="btn btn-danger" type="button" onClick={() => { const s = revoking; setRevoking(null); terminateSession(s); }}>Sign out</button>
          </ModalActions>
        </Modal>
      )}

      {changingPassword && (
        <Modal title="Change my password" onClose={() => setChangingPassword(false)}>
          <form onSubmit={changeOwnPassword}>
            {passwordError && <div className="error-banner">{passwordError}</div>}
            <div className="field">
              <label htmlFor="current-password">Current password</label>
              <input
                id="current-password"
                type="password"
                value={passwordForm.current_password}
                onChange={(e) => setPasswordForm({ ...passwordForm, current_password: e.target.value })}
                required
                autoFocus
              />
            </div>
            <div className="field">
              <label htmlFor="new-own-password">New password</label>
              <input
                id="new-own-password"
                type="password"
                minLength={8}
                value={passwordForm.new_password}
                onChange={(e) => setPasswordForm({ ...passwordForm, new_password: e.target.value })}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="confirm-own-password">Confirm new password</label>
              <input
                id="confirm-own-password"
                type="password"
                minLength={8}
                value={passwordForm.confirm_password}
                onChange={(e) => setPasswordForm({ ...passwordForm, confirm_password: e.target.value })}
                required
              />
            </div>
            <ModalActions>
              <button className="btn btn-primary" type="submit" disabled={busy}>
                {busy ? 'Saving…' : 'Update password'}
              </button>
            </ModalActions>
          </form>
        </Modal>
      )}
    </>
  );
}
