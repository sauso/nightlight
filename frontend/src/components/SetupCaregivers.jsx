import { useEffect, useRef, useState } from 'react';
import { api, SLOW_REQUEST_TIMEOUT_MS } from '../lib/api.js';
import { fileToAvatarDataUrl } from '../lib/imageResize.js';
import { useDemoStatus } from '../lib/demoStatus.js';
import { holdReload } from '../lib/reloadGuard.js';
import AvatarEditor from './AvatarEditor.jsx';
import InvitePanel from './InvitePanel.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';
import { messageText, fromServer } from '../lib/i18nParts.jsx';

// Adds caregiver accounts from inside the setup guide (owner, 2026-11-05: "Add a caregiver account" used to jump to Settings,
// which broke the guide's feel). It is the same admin-only request Settings -> Users makes for a new account
// (POST /auth/users), so the server's checks are the ones that decide: an 8+ character password, a free username, a valid photo.
//
// What it deliberately does NOT do:
//  * keep the password anywhere after the request: it lives in this form's state only while it is being typed, is cleared the
//    moment the account is created, is never put in a message, and there is no draft (the guide has none, and a password must
//    never be stored);
//  * make an admin: the role is fixed to caregiver here, admin accounts stay in Settings;
//  * (#1094) offer a choice of how the caregiver gets a password: type one (the default), or "Send an invite", which shows the one-time
//    link and QR code (components/InvitePanel.jsx) for the caregiver to open and choose their own. The token lives in this component's
//    state only while the panel shows; there is no "Revoke" here (Settings -> Users has it), because the guide is for adding people;
//  * edit or delete: the list below is only "what you added just now"; Settings -> Users manages the rest.
const BLANK = { first_name: '', last_name: '', username: '', password: '', photo: null };
// The shortest password the server accepts (routes/auth.js). One number for the field's minLength, the check below and the words
// that name it ("At least {count} characters"), so they cannot drift apart. The 'Caregiver' fallback passed to AvatarEditor
// only feeds the avatar's initial letter (aria-hidden), so it is not a phrase and stays as it was.
const MIN_PASSWORD = 8;

export default function SetupCaregivers({ onAdded }) {
  const t = useT();
  const demo = useDemoStatus();
  const readOnly = demo !== null;
  const [form, setForm] = useState(BLANK);
  const [added, setAdded] = useState([]);
  const [busy, setBusy] = useState(false);
  // A message, not a sentence: { key, params } for our own words, { text } for the server's (see lib/i18nParts.jsx).
  const [error, setError] = useState('');
  // #1094: 'password' (type one) or 'invite' (send a link). The default keeps the guide exactly as it was for anyone who does not look.
  const [mode, setMode] = useState('password');
  const inviteMode = mode === 'invite';
  // The invite just made, while its panel is on screen: { token, expiresAt, firstName }.
  const [panel, setPanel] = useState(null);
  // The panel's token cannot be fetched again, so a background reload (App.jsx, after 15 s hidden: the admin leaves for a messaging
  // app to send the link) must not destroy it. Same hold as the two-factor set-up panel; released when the panel closes or the guide
  // is left.
  const panelOpen = !!panel;
  useEffect(() => (panelOpen ? holdReload() : undefined), [panelOpen]);

  // "Done" swaps the panel for the form, which would drop focus to <body>; put it on the form's first field instead (review of
  // #1096). Only after a panel has been closed: the first render, and a refused invite, must not steal focus.
  const firstField = useRef(null);
  const closedPanel = useRef(false);
  useEffect(() => {
    if (panelOpen) { closedPanel.current = true; return; }
    if (closedPanel.current) { closedPanel.current = false; firstField.current?.focus(); }
  }, [panelOpen]);

  const fullName = [form.first_name, form.last_name].map((part) => part.trim()).filter(Boolean).join(' ');
  const set = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));

  async function pickPhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    try {
      const photo = await fileToAvatarDataUrl(file);
      setForm((current) => ({ ...current, photo }));
    } catch (err) {
      setError(fromServer(err.message));
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (busy || readOnly) return;
    // The field's `minLength` stops a short password in a browser, but the check is repeated here so it never depends on the
    // browser's form validation; the server's message is the same words (routes/auth.js).
    if (!inviteMode && form.password.length < MIN_PASSWORD) { setError({ key: tk('setupCaregivers.passwordShort'), params: { count: MIN_PASSWORD } }); return; }
    setBusy(true);
    setError('');
    try {
      const body = {
        username: form.username.trim(),
        role: 'caregiver',
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
      };
      // An invite sends `invite: true` and NO password key (the server refuses both together).
      if (inviteMode) body.invite = true; else body.password = form.password;
      if (form.photo) body.photo = form.photo;
      const created = await api.post('/auth/users', body, { timeoutMs: SLOW_REQUEST_TIMEOUT_MS });
      const next = [...added, { id: created?.id ?? body.username, name: fullName || body.username }];
      setAdded(next);
      setForm(BLANK); // the password goes with everything else
      if (inviteMode) setPanel({ token: created.invite.token, expiresAt: created.invite.expires_at, firstName: body.first_name });
      onAdded?.(next.length);
    } catch (err) {
      setError(fromServer(err.message));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p>{t('setupCaregivers.intro')}</p>
      {added.length > 0 && (
        <ul className="setup-caregivers__added" aria-label={t('setupCaregivers.added')}>
          {added.map((person) => <li key={person.id}>{person.name} <span aria-hidden="true">✓</span></li>)}
        </ul>
      )}
      {panel && (
        <InvitePanel token={panel.token} expiresAt={panel.expiresAt} firstName={panel.firstName} onDone={() => setPanel(null)} />
      )}
      {!panel && <form className="setup-caregivers" onSubmit={submit}>
        {error && <div className="error-banner" role="alert">{messageText(t, error)}</div>}
        <div className="setup-caregivers__photo">
          <AvatarEditor name={fullName || 'Caregiver'} src={form.photo} size={64} onChange={pickPhoto} />
          {form.photo && <button type="button" className="icon-btn" onClick={() => setForm((current) => ({ ...current, photo: null }))}>{t('setupCaregivers.remove')}</button>}
        </div>
        <div className="onvif-box__row">
          <div className="field">
            <label htmlFor="sc-first">{t('setupCaregivers.firstName')}</label>
            <input id="sc-first" ref={firstField} value={form.first_name} onChange={set('first_name')} autoComplete="off" disabled={busy || readOnly} />
          </div>
          <div className="field">
            <label htmlFor="sc-last">{t('setupCaregivers.lastName')}</label>
            <input id="sc-last" value={form.last_name} onChange={set('last_name')} autoComplete="off" disabled={busy || readOnly} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="sc-username">{t('setupCaregivers.username')}</label>
          <input id="sc-username" value={form.username} onChange={set('username')} autoComplete="off" autoCapitalize="none" required disabled={busy || readOnly} />
        </div>
        <div className="field">
          <div className="seg-track" role="group" aria-label={t('setupCaregivers.howPassword')}>
            <button type="button" aria-pressed={!inviteMode} className={`seg-track__btn${!inviteMode ? ' seg-track__btn--active' : ''}`}
              onClick={() => setMode('password')} disabled={busy || readOnly}>{t('setupCaregivers.setPassword')}</button>
            <button type="button" aria-pressed={inviteMode} className={`seg-track__btn${inviteMode ? ' seg-track__btn--active' : ''}`}
              // The typed password is dropped: a hidden field must not keep a secret the person can no longer see.
              onClick={() => { setMode('invite'); setForm((current) => ({ ...current, password: '' })); }} disabled={busy || readOnly}>{t('setupCaregivers.sendInvite')}</button>
          </div>
          {inviteMode && <div className="camera-tile__sub" style={{ marginTop: 6 }}>{t('setupCaregivers.inviteHint')}</div>}
        </div>
        {!inviteMode && (
          <div className="field">
            <label htmlFor="sc-password">{t('setupCaregivers.password')}</label>
            <input id="sc-password" type="password" minLength={MIN_PASSWORD} value={form.password} onChange={set('password')} autoComplete="new-password" required disabled={busy || readOnly} />
            <div className="camera-tile__sub">{t('setupCaregivers.passwordHelp', { count: MIN_PASSWORD })}</div>
          </div>
        )}
        <button className="btn btn-secondary" type="submit" disabled={busy || readOnly}>
          {inviteMode
            ? (busy ? t('setupCaregivers.creating') : t('setupCaregivers.createInvite'))
            : (busy ? t('setupCaregivers.adding') : added.length ? t('setupCaregivers.addAnother') : t('setupCaregivers.add'))}
        </button>
        {readOnly && <p>{t('setupCaregivers.demoReadOnly')}</p>}
      </form>}
    </>
  );
}
