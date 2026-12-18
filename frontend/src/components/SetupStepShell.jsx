import Logo from './Logo.jsx';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';

// Creating the account is Step 1 (owner, 2026-11-06: it felt like a detour before "step 1"), so the guide's own first step is
// Step 2. `review` closes the list but is never counted, so the counter reads "of 7" with six steps shown.
const STEPS = ['account', 'children', 'camera', 'monitor_test', 'caregivers', 'remote', 'review'];
// The two maps hold KEYS (tk), not sentences (#1282, phase 1b): they are module data, built once, and a translated sentence
// cannot live there because the language can change while the page is open. t() is called where they are shown, below.
// Both maps are private to this file (Setup.jsx passes a `step` and an optional `subtitle`, never reads them).
const TITLES = {
  welcome: tk('setup.title.welcome'),
  // `welcome` is the unnumbered start screen; `account` (FirstRun.jsx) is Step 1.
  account: tk('setup.title.account'),
  children: tk('setup.title.children'),
  camera: tk('setup.title.camera'),
  monitor_test: tk('setup.title.monitor_test'),
  caregivers: tk('setup.title.caregivers'),
  remote: tk('setup.title.remote'),
  review: tk('setup.title.review'),
};
const SUBTITLES = {
  welcome: tk('setup.subtitle.welcome'),
  account: tk('setup.subtitle.account'),
  children: tk('setup.subtitle.children'),
  camera: tk('setup.subtitle.camera'),
  monitor_test: tk('setup.subtitle.monitor_test'),
  caregivers: tk('setup.subtitle.caregivers'),
  remote: tk('setup.subtitle.remote'),
  review: tk('setup.subtitle.review'),
};

// What is translated here is the chrome (the step counter, Back, Save and exit, Try again) and the titles; the bodies of the
// signed-in setup guide (Setup.jsx and the cards it shows) moved onto t() in phase 2a. What stays English inside the guide is
// listed in docs/translating.md (the camera tile on the picture-check step, and text that came from the server). `error` and
// `primary.label` arrive here as finished text: Setup.jsx looks the words up at render before passing them.
export default function SetupStepShell({ step, error, busy, onBack, onExit, onRetry, primary, subtitle, children, terminal = false }) {
  const t = useT();
  const position = STEPS.indexOf(step) + 1;
  // The counter and progress bar belong to the counted steps; the review page and the welcome page have none.
  const counted = STEPS.includes(step) && step !== 'review';
  return (
    <main className={`app-main setup-main${terminal ? ' setup-main--terminal' : ''}`}>
      <div className="card setup-card">
        {!terminal && <>
          <div className="setup-head">
            <div className="setup-wordmark"><Logo size={32} />Nightlight</div>
            {counted && <span aria-label={t('setup.stepOf', { position, total: STEPS.length })}>{t('setup.stepOf', { position, total: STEPS.length })}</span>}
          </div>
          {counted && <div className="setup-progress" role="progressbar" aria-label={t('setup.stepOf', { position, total: STEPS.length })} aria-valuenow={position} aria-valuemin={1} aria-valuemax={STEPS.length}>
            {STEPS.map((item, index) => <span key={item} className={index < position - 1 ? 'is-complete' : index === position - 1 ? 'is-current' : ''} />)}
          </div>}
        </>}
        <div className="setup-intro"><h1>{TITLES[step] ? t(TITLES[step]) : ''}</h1><p>{subtitle || (SUBTITLES[step] ? t(SUBTITLES[step]) : '')}</p></div>
        {error && <div className="error-banner" role="alert">{error} {onRetry && <button className="btn btn-secondary" type="button" onClick={onRetry}>{t('setup.tryAgain')}</button>}</div>}
        <div className="setup-content">{children}</div>
        {(onBack || primary) && <div className="setup-actions">
          {onBack && <button className="btn btn-secondary" type="button" disabled={busy} onClick={onBack}>{t('setup.back')}</button>}
          {primary && <button className="btn btn-primary" type={primary.form ? 'submit' : 'button'} form={primary.form} disabled={busy || primary.disabled} onClick={primary.onClick}>{primary.label}</button>}
        </div>}
        {onExit && <button className="setup-exit" type="button" disabled={busy} onClick={onExit}>{t('setup.saveAndExit')}</button>}
      </div>
    </main>
  );
}
