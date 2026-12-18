import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { setupApi } from '../lib/setupApi.js';
import { useSetupChrome } from '../lib/useSetupChrome.js';
import { fileToAvatarDataUrl } from '../lib/imageResize.js';
import { useCameras } from '../lib/CamerasContext.jsx';
import AddCameraFlow from '../components/AddCameraFlow.jsx';
import CameraTile from '../components/CameraTile.jsx';
import SetupStepShell from '../components/SetupStepShell.jsx';
import AppHeader from '../components/AppHeader.jsx';
import TailscaleCard from '../components/TailscaleCard.jsx';
import SetupCaregivers from '../components/SetupCaregivers.jsx';
import AvatarEditor from '../components/AvatarEditor.jsx';
import { CHILD_COLORS } from '../lib/childColors.js';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';
import { messageText, fromServer } from '../lib/i18nParts.jsx';

// The guide starts at "Add your child". The Welcome screen, with the steps, now comes BEFORE the first admin account is created
// (FirstRun.jsx, owner 2026-11-06), so it is not a step here. The server still stores `welcome` as the first activeStep of a new
// installation (its contract is unchanged), which is shown as the first step.
const STEPS = ['children', 'camera', 'monitor_test', 'caregivers', 'remote', 'review'];
const terminal = (status) => ['legacy_completed', 'completed_limited', 'completed'].includes(status);
const normalChrome = (status) => ['legacy_completed', 'completed'].includes(status);
const publish = (state) => window.dispatchEvent(new CustomEvent('setup-state-changed', { detail: state }));

export default function Setup() {
  const t = useT(); // first hook: the early returns below must not change which hooks run
  const navigate = useNavigate();
  const { kids, cameras, loaded: camerasLoaded, error: camerasError, refresh } = useCameras();
  const [setup, setSetup] = useState(null);
  const [step, setStep] = useState('children');
  // What the banner says, as a MESSAGE and not a finished sentence (#1282, phase 2a): { key, params } for this page's own words,
  // { text } for what the server or an error object said, '' for none. The words are looked up where the banner is drawn
  // (messageText below), so a language that finishes loading after the message was set still reaches it. Writing
  // setError('a sentence') here would freeze the sentence in the language of that moment.
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [childName, setChildName] = useState('');
  // Held here until the child is created: the first child does not exist yet, so there is nothing to PUT a photo to. It travels
  // in the same POST /children (which accepts `photo`), so a photo can never be saved for a child that failed to be created.
  const [childPhoto, setChildPhoto] = useState(null);
  const [birthday, setBirthday] = useState('');
  const [selectedChild, setSelectedChild] = useState('');
  const [selectedCamera, setSelectedCamera] = useState('');
  const [testId, setTestId] = useState(null);
  const [verified, setVerified] = useState(false);
  const [limited, setLimited] = useState(false);
  const [testing, setTesting] = useState(false);
  // The Tailscale card reports when its secure address is live; only then is the step done (see TailscaleCard `ready`).
  const [remoteReady, setRemoteReady] = useState(false);
  // How many caregivers the guide's own form has created in this visit; the step's footer says Continue once there is one.
  const [caregiversAdded, setCaregiversAdded] = useState(0);
  const mounted = useRef(false);
  const stepRef = useRef(step);
  const testRef = useRef(null);
  stepRef.current = step;

  const load = useCallback(async () => {
    setError('');
    try {
      let current = await setupApi.read();
      if (current.status === 'not_started') {
        current = await setupApi.progress('welcome', current.rowVersion);
        publish(current);
      }
      if (!mounted.current) return;
      setSetup(current);
      const next = terminal(current.status) ? 'review' : current.activeStep;
      // `welcome` (a new installation's stored first step) and anything unknown open on the first real step.
      setStep(STEPS.includes(next) ? next : 'children');
    } catch (err) {
      if (mounted.current) setError(fromServer(err.message));
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    load();
    return () => { mounted.current = false; testRef.current = null; };
  }, [load]);

  // Owner testing 2026-11-05: while the guide is still running the bottom bar / sidebar is hidden, so a new admin goes through
  // it (or Saves and exits) first. The navigation lives outside this page (Shell in App.jsx), so the page signals it with a class
  // on <html>, the way modals use `modal-scroll-locked`; index.css does the hiding. `normalChrome` stays the one answer to "is the
  // guide still running": the finished view has the real header and keeps the navigation.
  const wizardActive = Boolean(setup) && !normalChrome(setup.status);
  useSetupChrome(wizardActive);

  useEffect(() => {
    if (kids.length) setSelectedChild((current) => kids.some((child) => child.id === current) ? current : kids[0].id);
    const available = cameras.filter((camera) => camera.child_id && !camera.disabled);
    if (available.length) setSelectedCamera((current) => available.some((camera) => camera.id === current) ? current : available[0].id);
  }, [kids, cameras]);

  async function move(next) {
    testRef.current = null;
    setTestId(null);
    setError('');
    if (terminal(setup.status)) { setStep(next); return true; }
    setBusy(true);
    try {
      const updated = await setupApi.progress(next, setup.rowVersion);
      setSetup(updated);
      setStep(next);
      publish(updated);
      return true;
    } catch (err) {
      if (err.status === 409) {
        await load();
        setError({ key: tk('setup.error.changedInAnotherTab') });
      } else setError(fromServer(err.message));
      return false;
    } finally { setBusy(false); }
  }

  async function saveAndExit() {
    if (terminal(setup.status)) { navigate('/'); return; }
    // WHY: even an unchanged step is saved with a row version before leaving.
    if (await move(step)) navigate('/');
  }

  async function addChild(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const child = await api.post('/children', { name: childName.trim(), ...(birthday ? { birthday } : {}), ...(childPhoto ? { photo: childPhoto } : {}) });
      setSelectedChild(child.id);
      await refresh();
      await move('camera');
    } catch (err) { setError(fromServer(err.message)); }
    finally { setBusy(false); }
  }

  async function pickChildPhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    try { setChildPhoto(await fileToAvatarDataUrl(file)); } catch (err) { setError(fromServer(err.message)); }
  }

  async function addedCamera(camera) {
    setSelectedCamera(camera.id);
    await move('monitor_test');
  }

  async function startTest() {
    setBusy(true); setError(''); setVerified(false); setTesting(false);
    testRef.current = null;
    setTestId(null);
    try {
      const result = await setupApi.startTest(selectedCamera);
      if (!mounted.current || stepRef.current !== 'monitor_test') return;
      testRef.current = result.testId;
      setTestId(result.testId);
    } catch (err) { setError(fromServer(err.message)); }
    finally { setBusy(false); }
  }

  async function onFrames(id) {
    if (!mounted.current || stepRef.current !== 'monitor_test' || testRef.current !== id || testing) return;
    testRef.current = null; // one confirm, even if both player modes report frames
    setTesting(true);
    try {
      await setupApi.confirm(id, selectedCamera);
      if (!mounted.current || stepRef.current !== 'monitor_test') return;
      setVerified(true);
      setLimited(false);
      setTestId(null);
    } catch (err) { if (mounted.current) setError({ key: tk('setup.error.checkFailed'), params: { message: err.message } }); }
    finally { if (mounted.current) setTesting(false); }
  }

  async function finish() {
    setBusy(true); setError('');
    try {
      const result = await setupApi.complete(limited);
      publish(result);
      navigate('/');
    } catch (err) {
      if (err.status === 409) await load();
      if (err.status === 409 && err.data?.code === 'NOT_READY' && err.data.missing?.includes('PLAYBACK')) {
        // WHY: proof lives in server memory and may expire while this review page stays open.
        setVerified(false);
        setLimited(false);
        setError({ key: tk('setup.error.checkExpired') });
      } else setError(err.data?.missing?.length ? { key: tk('setup.error.missingSteps') } : fromServer(err.message));
    } finally { setBusy(false); }
  }

  // WHY: until the status is known we cannot tell a finished setup (app chrome) from a wizard in progress.
  // The neutral header keeps a way back to Settings if the read hangs or fails (found in the #947 review).
  const errorText = messageText(t, error);
  if (!setup) return <>
    <AppHeader title={t('setup.pageTitle')} back={{ to: '/settings', label: t('settings.title') }} />
    <SetupStepShell step="review" terminal error={errorText} onRetry={load}>{!error && t('setup.loading')}</SetupStepShell>
  </>;
  // WHY: the provider fetches children and cameras beside setup. An empty list before
  // that fetch settles is not evidence that the household has no children or cameras.
  if (!camerasLoaded || camerasError) return <>
    {normalChrome(setup.status) && <AppHeader title={t('setup.pageTitle')} back={{ to: '/settings', label: t('settings.title') }} />}
    <SetupStepShell step={normalChrome(setup.status) ? 'review' : step} terminal={normalChrome(setup.status)} onExit={normalChrome(setup.status) ? null : saveAndExit}>
      {camerasError ? <div className="error-banner" role="alert">{t('setup.camerasLoadFailed', { error: camerasError })} <button className="btn" type="button" onClick={refresh}>{t('setup.tryAgain')}</button></div> : t('setup.loadingChildrenCameras')}
    </SetupStepShell>
  </>;
  const assigned = cameras.filter((camera) => camera.child_id && !camera.disabled);
  const camera = assigned.find((item) => item.id === selectedCamera);
  const reviewOnly = setup.status === 'legacy_completed' || setup.status === 'completed';
  // No Back on the first step (there is nothing before it any more), nor on the review page of a finished or limited setup.
  const back = (step === 'children' && !terminal(setup.status)) || (step === 'review' && terminal(setup.status))
    ? null : () => move(terminal(setup.status) ? 'review' : STEPS[STEPS.indexOf(step) - 1]);
  const canFinishFull = verified || setup.readiness.ready;
  const reviewChild = kids.find((item) => item.id === selectedChild);
  // The button labels are looked up here, at render, so a language that arrives late reaches them (SetupStepShell draws `label` as given).
  const primary = step === 'children' ? kids.length
      ? { label: t('setup.continue'), disabled: !selectedChild, onClick: () => move('camera') }
      : { label: busy ? t('setup.adding') : t('setup.continue'), disabled: !childName.trim(), form: 'setup-child-form' }
    : step === 'camera' && assigned.length ? { label: t('setup.checkPicture'), disabled: !selectedCamera, onClick: () => move('monitor_test') }
    : step === 'monitor_test' && verified ? { label: t('setup.continue'), onClick: () => move(terminal(setup.status) ? 'review' : 'caregivers') }
    : step === 'caregivers' ? { label: caregiversAdded ? t('setup.continue') : t('setup.skipForNow'), onClick: () => move('remote') }
    : step === 'remote' ? { label: remoteReady ? t('setup.continue') : t('setup.maybeLater'), onClick: () => move('review') }
    : step === 'review' && setup.status === 'completed'
      ? { label: t('setup.openMonitor'), onClick: () => navigate('/') }
      : step === 'review' && canFinishFull
      ? { label: t('setup.openMonitor'), onClick: finish }
      : step === 'review' && !canFinishFull && limited && !reviewOnly && setup.status !== 'completed_limited'
        ? { label: t('setup.finishLimited'), onClick: finish }
        : null;

  return (
    <>
    {normalChrome(setup.status) && <AppHeader title={t('setup.pageTitle')} back={{ to: '/settings', label: t('settings.title') }} />}
    <SetupStepShell step={step} error={errorText} busy={busy} onBack={back} onExit={normalChrome(setup.status) ? null : saveAndExit} onRetry={load} primary={primary} terminal={normalChrome(setup.status)} subtitle={step === 'review' && canFinishFull && reviewChild ? t('setup.review.readyFor', { name: reviewChild.name }) : undefined}>
      {step === 'children' && <>
        {kids.length > 0 && <>
          <p>{t('setup.children.choose')}</p>
          <div className="field"><label htmlFor="setup-child">{t('setup.children.child')}</label>
            <select id="setup-child" value={selectedChild} onChange={(event) => setSelectedChild(event.target.value)}>
              {kids.map((child) => <option key={child.id} value={child.id}>{child.name}</option>)}
            </select></div>
        </>}
        {kids.length === 0 && <form id="setup-child-form" onSubmit={addChild}>
          <p>{t('setup.children.addFirst')}</p>
          <div className="setup-caregivers__photo">
            {/* The disc previews the colour the child really gets. The wizard sends no colour, so the server default is stored
                (`#F5D9A8`, which childColorId maps to yellow); the new-child form's default is the same yellow, so the preview
                matches rather than showing the brand accent. Display only: the POST body below stays without a colour. */}
            {/* The 'Child' fallback only feeds the avatar's initial (a decorative, aria-hidden letter), so it is left as it was:
                it is not a phrase anyone reads. Same for 'Caregiver' in SetupCaregivers. */}
            <AvatarEditor name={childName.trim() || 'Child'} src={childPhoto} color={CHILD_COLORS[0].stored} size={64} onChange={pickChildPhoto} />
            {childPhoto && <button type="button" className="icon-btn" onClick={() => setChildPhoto(null)}>{t('setup.remove')}</button>}
          </div>
          <div className="field"><label htmlFor="setup-child-name">{t('setup.children.name')}</label>
            <input id="setup-child-name" required value={childName} onChange={(event) => setChildName(event.target.value)} /></div>
          <div className="field"><label htmlFor="setup-child-birthday">{t('setup.children.birthday')}</label>
            <input id="setup-child-birthday" type="date" value={birthday} onChange={(event) => setBirthday(event.target.value)} /></div>
        </form>}
      </>}
      {step === 'camera' && <>
        {assigned.length > 0 && <>
          <p>{t('setup.camera.choose')}</p>
          <div className="field"><label htmlFor="setup-camera">{t('setup.camera.label')}</label>
            <select id="setup-camera" value={selectedCamera} onChange={(event) => setSelectedCamera(event.target.value)}>
              {assigned.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></div>
        </>}
        <AddCameraFlow autoStart initialChildId={selectedChild || kids[0]?.id} onCreated={addedCamera} />
      </>}
      {step === 'monitor_test' && <>
        <p>{t('setup.test.intro')}</p>
        <div className="field"><label htmlFor="setup-test-camera">{t('setup.test.cameraToCheck')}</label>
          <select id="setup-test-camera" value={selectedCamera} onChange={(event) => { testRef.current = null; setTestId(null); setSelectedCamera(event.target.value); }}>
            {assigned.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></div>
        <button className="btn btn-primary" type="button" disabled={busy || !camera} onClick={startTest}>{t('setup.runPictureCheck')}</button>
        {/* The CameraTile is another area's component (phase 2b): its own words stay English until then. */}
        {testId && camera && <div className="setup-player"><CameraTile key={camera.id} camera={camera} frameTestId={testId} onFrames={onFrames} /></div>}
        {testId && !verified && <p role="status">{t('setup.test.waiting')}</p>}
        {verified && <p role="status">{t('setup.test.passed')}</p>}
        {!verified && <>
          <p>{t('setup.test.noPicture')}</p>
          <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => { setLimited(true); move(terminal(setup.status) ? 'review' : 'caregivers'); }}>{t('setup.continueLimited')}</button>
        </>}
      </>}
      {step === 'caregivers' && <>
        <SetupCaregivers onAdded={setCaregiversAdded} />
      </>}
      {step === 'remote' && <>
        <TailscaleCard compact onReady={setRemoteReady} />
      </>}
      {step === 'review' && <>
        <p>{verified ? t('setup.review.pictureMoved') : t('setup.review.returnToCheck')}</p>
        {/* A label and a value (the label is a word, not half a sentence), so each is its own phrase. */}
        <div className="card setup-summary"><div>{t('setup.children.child')} <strong>{reviewChild?.name || (setup.readiness.hasChild ? t('setup.review.added') : t('setup.review.stillNeeded'))}</strong></div>
          <div>{t('setup.camera.label')} <strong>{camera?.name || (setup.readiness.cameraAssigned ? t('setup.review.assigned') : t('setup.review.stillNeeded'))}</strong></div></div>
        {setup.status === 'completed' && <p>{t('setup.review.complete')}</p>}
        {setup.status !== 'completed' && <>
          {/* Two whole sentences, one per fact, never "Child: " + a state word + ". " (a language may order or inflect them differently). */}
          <p>{setup.readiness.hasChild ? t('setup.review.childAdded') : t('setup.review.childNeeded')} {setup.readiness.cameraAssigned ? t('setup.review.cameraAssigned') : t('setup.review.cameraNeeded')}</p>
          {!canFinishFull && !limited && !reviewOnly && setup.status !== 'completed_limited' &&
            <button className="btn btn-secondary" type="button" onClick={() => setLimited(true)}>{t('setup.continueLimited')}</button>}
        </>}
        <button className="btn btn-secondary" type="button" onClick={() => move('monitor_test')}>{t('setup.runPictureCheck')}</button>
      </>}
    </SetupStepShell>
    </>
  );
}
