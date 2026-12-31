import { useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { api } from '../lib/api.js';
import Modal from './Modal.jsx';
import ModalActions from './ModalActions.jsx';
import { holdReload } from '../lib/reloadGuard.js';
import { isNativeApp } from '../lib/nativeBridge.js';
import { copyText } from '../lib/copyText.js';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';
import { bold, boldParts } from '../lib/i18nParts.jsx';

// A touch device, where the authenticator is likely on the same phone and a QR code cannot be scanned from
// the screen it is on. Guarded because jsdom (and old browsers) have no matchMedia.
const isTouchDevice = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

// The password step in front of each set-up entry point (review of #765): its title, and what the step leads to. KEYS (tk), looked
// up with t() where the dialog is drawn (#1282, phase 2a): this table is built once, so it must not hold a finished sentence.
// Each title is the same words as the button that opens the step, so it shares that button's key.
const PASSWORD_STEP = {
  start: { title: tk('twoFactor.setUp'), text: tk('twoFactor.step.start') },
  resume: { title: tk('twoFactor.continueSetup'), text: tk('twoFactor.step.resume') },
  restart: { title: tk('twoFactor.startOver'), text: tk('twoFactor.step.restart') },
};

// Account → Two-factor authentication. Self-service TOTP: set up (QR + manual key → confirm a code →
// one-time backup codes), and turn off (password-confirmed). Works everywhere (no secure-context
// requirement), unlike the passkeys planned for a later phase.
//
// Words (#1282, phase 2a): everything this section says itself goes through t(). What stays as it arrived: `error`, which is always
// the server's own message (a wrong password, a bad code), shown as it came until phase 4.
export default function TwoFactorSection() {
  const t = useT();
  const [status, setStatus] = useState(null); // { enabled, backup_codes_remaining } | null
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [setup, setSetup] = useState(null); // { secret, otpauth_uri, qr, resumed?, notContinued } while enrolling
  const [code, setCode] = useState('');
  const [backupCodes, setBackupCodes] = useState(null); // shown once after enabling
  const [copied, setCopied] = useState(null); // null | 'copied' | 'manual' (see lib/copyText.js)
  const copyResetTimer = useRef(null);
  const copyAttempt = useRef(0);

  // A later click restarts this tick, and closing the one-time panel must cancel its timer and any copy in flight.
  useEffect(() => () => {
    copyAttempt.current += 1;
    clearTimeout(copyResetTimer.current);
    copyResetTimer.current = null;
  }, [backupCodes]);

  const [disabling, setDisabling] = useState(false);
  // Which set-up the password step is for: 'start' | 'resume' | 'restart' | null. Every set-up call needs the
  // account password (review of #765): otherwise a borrowed signed-in device could read the key the owner is
  // setting up, or plant one it knows for the owner to confirm. One small step serves all three entry points.
  // Shares `password` with the turn-off dialog; the two are never open together (one needs two-factor on, the
  // other off).
  const [passwordStep, setPasswordStep] = useState(null);
  const [password, setPassword] = useState('');

  async function loadStatus() {
    try {
      setStatus(await api.get('/auth/me/mfa'));
    } catch (err) {
      setError(err.message);
    }
  }
  useEffect(() => { loadStatus(); }, []);

  // While the set-up panel is open the page must not reload itself after a spell in the background (#765):
  // on a phone the person leaves for the authenticator app and comes back, and a reload would lose the
  // secret, the QR and the typed code. The cleanup releases it on confirm, cancel or leaving the page.
  const setupOpen = !!setup;
  useEffect(() => (setupOpen ? holdReload() : undefined), [setupOpen]);

  // Always opens with an EMPTY field: a password typed and then abandoned (the dialog closed) must not be waiting
  // pre-filled for whoever opens the step next, on a shared or borrowed device.
  function openPasswordStep(kind) {
    setPassword(''); setError(''); setPasswordStep(kind);
  }

  // Sends the set-up with the typed password. `restart` replaces any pending key; without it the server hands
  // back the pending one, or makes a first one (#765). A failure (a wrong password included) keeps the password
  // step open with the message in it, so the password can be retyped.
  async function confirmPasswordStep(e) {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      const body = passwordStep === 'restart' ? { restart: true, password } : { password };
      const res = await api.post('/auth/me/mfa/setup', body);
      // "Continue set-up" chosen, but nothing was pending any more (an admin reset or a password change on
      // another device discarded it), so the server made a NEW key: `resumed` is absent. Say so in the panel,
      // or the person enters the code from the entry they already have, which can never match (review of #765).
      setSetup({ ...res, notContinued: passwordStep === 'resume' && res.resumed !== true });
      setCode('');
      setPasswordStep(null); setPassword('');
      setStatus((st) => (st ? { ...st, setup_pending: true } : st));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmEnable(e) {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      const res = await api.post('/auth/me/mfa/enable', { code: code.trim() });
      setSetup(null);
      setBackupCodes(res.backup_codes);
      setCopied(null);
      await loadStatus();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmDisable(e) {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      await api.post('/auth/me/mfa/disable', { password });
      setDisabling(false); setPassword('');
      await loadStatus();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function copyCodes() {
    // LAN http has no clipboard API; the shared helper tries a selectable textarea, then reports failure.
    clearTimeout(copyResetTimer.current);
    copyResetTimer.current = null;
    const attempt = ++copyAttempt.current;
    const result = await copyText(backupCodes.join('\n'));
    if (attempt !== copyAttempt.current) return;
    setCopied(result);
    if (result === 'copied') copyResetTimer.current = setTimeout(() => {
      copyResetTimer.current = null;
      setCopied((current) => current === 'copied' ? null : current);
    }, 2000);
  }

  const enabled = !!status?.enabled;
  // ⚠️ "not on" and "we could not find out" are different, and only one of them is safe to assert.
  // `enabled` is false in both cases, so without this the card said a confident **Off** — and
  // "Require a 6-digit code…" underneath it — to someone whose account may well have two-factor ON.
  // Telling a protected account it is unprotected is the one wrong answer this card can give: it
  // invites an enrolment that will fail, and it undermines trust in every other status in the app.
  // Unknown is shown as unknown. The set-up button is already `disabled={busy || !status}`, so no
  // action is offered on a state we cannot see — this only stops the CLAIM being made.
  const unknown = !status && !!error;

  return (
    <>
      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-title">{t('twoFactor.title')}</div>
        {error && !setup && !disabling && !passwordStep && <div className="error-banner" style={{ marginBottom: 10 }}>{error}</div>}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <ShieldCheck size={22} color={enabled ? 'var(--live)' : 'var(--text-secondary)'} aria-hidden="true" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{unknown ? t('twoFactor.status.unknown') : enabled ? t('twoFactor.status.on') : t('twoFactor.status.off')}</div>
            <div className="camera-tile__sub">
              {unknown
                ? t('twoFactor.unknownDetail')
                : enabled
                ? t('twoFactor.backupLeft', { count: status.backup_codes_remaining })
                : t('twoFactor.offDetail')}
            </div>
          </div>
        </div>
        <div style={{ marginTop: 12 }}>
          {enabled ? (
            <button className="btn btn-danger" onClick={() => { setPassword(''); setError(''); setDisabling(true); }}>
              {t('twoFactor.turnOff')}
            </button>
          ) : status?.setup_pending ? (
            <>
              <button className="btn btn-primary" onClick={() => openPasswordStep('resume')} disabled={busy}>
                {t('twoFactor.continueSetup')}
              </button>
              <button className="btn btn-secondary" onClick={() => openPasswordStep('restart')} disabled={busy} style={{ marginTop: 8 }}>
                {t('twoFactor.startOver')}
              </button>
              <div className="camera-tile__sub" style={{ marginTop: 6 }}>
                {t('twoFactor.startOverHint')}
              </div>
            </>
          ) : (
            <button className="btn btn-primary" onClick={() => openPasswordStep('start')} disabled={busy || !status}>
              {t('twoFactor.setUp')}
            </button>
          )}
        </div>
      </div>

      {setup && (
        <Modal title={t('twoFactor.setUp')} onClose={() => (busy ? null : setSetup(null))}>
          {error && <div className="error-banner" style={{ marginBottom: 10 }}>{error}</div>}
          {setup.notContinued && (
            <div className="form-warning" role="status">
              {t('twoFactor.noSetupToContinue')}
            </div>
          )}
          <div className="camera-tile__sub" style={{ marginBottom: 10 }}>
            {t('twoFactor.scanHelp')}
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
            <img src={setup.qr} alt={t('twoFactor.qrAlt')} width={200} height={200} style={{ borderRadius: 8, background: '#fff' }} />
          </div>
          {isTouchDevice() && !isNativeApp() && (
            // Not in the native app: a WebView navigating to an unknown scheme can replace the app with an
            // error page. On a phone the QR cannot be scanned from its own screen; this hands the key over.
            <div style={{ textAlign: 'center', marginBottom: 12 }}>
              <a href={setup.otpauth_uri}>{t('twoFactor.openInApp')}</a>
            </div>
          )}
          <div className="field">
            <label>{t('twoFactor.manualKey')}</label>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 13, wordBreak: 'break-all', background: 'var(--bg-elevated-2)', padding: '8px 10px', borderRadius: 8 }}>
              {setup.secret}
            </div>
          </div>
          <form onSubmit={confirmEnable}>
            <div className="field">
              <label htmlFor="mfa-confirm">{t('twoFactor.confirmCode')}</label>
              <input id="mfa-confirm" value={code} onChange={(e) => setCode(e.target.value)}
                inputMode="numeric" autoComplete="one-time-code" placeholder="123456" required />
            </div>
            <ModalActions>
              <button className="btn btn-primary" type="submit" disabled={busy}>
                {busy ? t('twoFactor.verifying') : t('twoFactor.turnOn')}
              </button>
            </ModalActions>
          </form>
        </Modal>
      )}

      {backupCodes && (
        // dismissible={false}: these codes exist only in this component's state and the server will never
        // show them again, so a stray tap outside the card (easy on a phone) must not discard them (#557).
        // The only way out is the explicit button below; onClose is still wired for it and for the type.
        <Modal title={t('twoFactor.saveCodes')} dismissible={false} onClose={() => setBackupCodes(null)}>
          <div className="camera-tile__sub" style={{ marginBottom: 10 }}>
            {boldParts(t('twoFactor.keepSafe', { once: bold(t('twoFactor.once')) }))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontFamily: 'var(--font-mono)', fontSize: 14, marginBottom: 12 }}>
            {backupCodes.map((c) => (
              <div key={c} style={{ background: 'var(--bg-elevated-2)', padding: '8px 10px', borderRadius: 8, textAlign: 'center', userSelect: 'all' }}>{c}</div>
            ))}
          </div>
          {/* Keep the live region mounted so a failed copy is announced when its text changes. */}
          <p role="status" aria-live="polite" style={{ margin: 0 }}>
            {copied === 'manual' ? t('twoFactor.copyFailed') : ''}
          </p>
          {copied === 'manual' && (
            <div className="field" style={{ marginTop: 10 }}>
              <label htmlFor="mfa-backup-codes-manual">{t('twoFactor.backupCodes')}</label>
              <textarea id="mfa-backup-codes-manual" readOnly rows={backupCodes.length} spellCheck={false}
                value={backupCodes.join('\n')} autoFocus
                // The grid is not focusable; selecting this field gives keyboard and touch users a manual copy path.
                onFocus={(e) => e.target.select()}
                style={{ boxSizing: 'border-box', width: '100%', fontFamily: 'var(--font-mono)', fontSize: 14,
                  background: 'var(--field-bg)', color: 'var(--text-primary)', border: '1px solid var(--border)',
                  borderRadius: 10, padding: '11px 12px' }} />
            </div>
          )}
          <ModalActions>
            <button className="btn btn-secondary" onClick={copyCodes}>
              {copied === 'copied' ? t('twoFactor.copied') : t('twoFactor.copyCodes')}
            </button>
            <button className="btn btn-primary" onClick={() => setBackupCodes(null)}>{t('twoFactor.savedThem')}</button>
          </ModalActions>
        </Modal>
      )}

      {passwordStep && (
        // The same pattern as the turn-off dialog below: password field, the server's message inside the dialog,
        // and a wrong password keeps the dialog open so it can be retyped.
        <Modal title={t(PASSWORD_STEP[passwordStep].title)} onClose={() => (busy ? null : setPasswordStep(null))}>
          <form onSubmit={confirmPasswordStep}>
            {error && <div className="error-banner" style={{ marginBottom: 10 }}>{error}</div>}
            <div className="camera-tile__sub" style={{ marginBottom: 10 }}>{t(PASSWORD_STEP[passwordStep].text)}</div>
            <div className="field">
              <label htmlFor="mfa-setup-pass">{t('twoFactor.password')}</label>
              <input id="mfa-setup-pass" type="password" value={password}
                onChange={(e) => setPassword(e.target.value)} required autoFocus />
            </div>
            <ModalActions>
              <button className="btn btn-primary" type="submit" disabled={busy}>
                {busy ? t('twoFactor.pleaseWait') : t('twoFactor.continue')}
              </button>
            </ModalActions>
          </form>
        </Modal>
      )}

      {disabling && (
        <Modal title={t('twoFactor.turnOff')} onClose={() => (busy ? null : setDisabling(false))}>
          <form onSubmit={confirmDisable}>
            {error && <div className="error-banner" style={{ marginBottom: 10 }}>{error}</div>}
            <div className="camera-tile__sub" style={{ marginBottom: 10 }}>{t('twoFactor.confirmPassword')}</div>
            <div className="field">
              <label htmlFor="mfa-disable-pass">{t('twoFactor.password')}</label>
              <input id="mfa-disable-pass" type="password" value={password}
                onChange={(e) => setPassword(e.target.value)} required autoFocus />
            </div>
            <ModalActions>
              <button className="btn btn-danger" type="submit" disabled={busy}>
                {busy ? t('twoFactor.turningOff') : t('twoFactor.turnOff')}
              </button>
            </ModalActions>
          </form>
        </Modal>
      )}
    </>
  );
}
