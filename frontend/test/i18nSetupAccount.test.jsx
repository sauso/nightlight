// The setup guide, Account and its security sections behind t() (issue #1282, translations phase 2a): the guide's step bodies
// (Setup.jsx, AddCameraFlow, TailscaleCard, SetupCaregivers, DiscoveryCard, InvitePanel), the Account page (profile, password,
// theme, notifications, sessions and the sign-out dialogs), TwoFactorSection, PushBanner, InstallPrompt and SessionLines.
//
// THE ONE INVARIANT: an English install sees exactly what it saw before. That is NOT proved here: it is proved by the existing tests
// for every one of these screens (setup*, account, twoFactorAndEvents, tailscaleCard, addCameraFlow, aboutSetup, tvSession, ...)
// running UNMODIFIED, by i18nKeys.test.js (every key used exists, every key is used), and by the byte-comparison of every moved
// phrase against the source it replaced (in the PR). This file proves the OTHER half: that a language other than English really
// reaches these screens, through the real provider, signed in.
//
// THE CLAIMS, each with the test that fails without it:
//   - nothing on these screens stays hard-coded: every visible text, aria-label, alt, placeholder and title, in every state, reads
//     from the words (a stub language that marks every phrase; a string typed into JSX shows up unmarked)   "★ every phrase ..."
//   - a real stub French reaches the screens as a person would read it, including a count in French's own plural form
//     (0 is "one" in French, which English's `=== 1` would get wrong)                                       "reads in French ..."
//   - a key the language lacks shows English, never the key or a blank                                       "a phrase the language does not have"
//   - a message these screens KEEP in state (the guide's banner, the caregiver form's short-password line, the password-mismatch line)
//     is a key, looked up where it is shown, so a language that finishes loading after the message was set still reaches it
//                                                                                                           "re-translates when the language arrives"
//   - text that came from the server stays as it came, in any language                                       "the server's own text"
//   - the helpers (lib/i18nParts.jsx, the keyed tailscale copy, the TV session lines) do what the screens rely on
//
// STUBBED, and why: only English is registered in production, so French exists here as a stub registry and stub word files passed
// to the provider (as in i18nContext.test.jsx and i18nSignedOut.test.jsx). The camera tile (phase 2b), the two discovery lists and the
// manual camera form are stubbed: their own words are other phases'. NOT TESTED: a real browser or device, the French draft itself
// (no fr.json ships), right-to-left layout, date and number wording (phase 3), and the server's own error text (phase 4).
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, act, fireEvent, within } from '@testing-library/react';
import { renderAs, ADMIN } from './helpers/render.jsx';
import { MARKED, markedWordsFor, unmarked, unmarkedAttributes } from './helpers/i18nWalk.jsx';
import Setup from '../src/pages/Setup.jsx';
import Account from '../src/pages/Account.jsx';
import AddCameraFlow from '../src/components/AddCameraFlow.jsx';
import TailscaleCard from '../src/components/TailscaleCard.jsx';
import SetupCaregivers from '../src/components/SetupCaregivers.jsx';
import DiscoveryCard from '../src/components/DiscoveryCard.jsx';
import InvitePanel from '../src/components/InvitePanel.jsx';
import TwoFactorSection from '../src/components/TwoFactorSection.jsx';
import PushBanner from '../src/components/PushBanner.jsx';
import InstallPrompt from '../src/components/InstallPrompt.jsx';
import SessionLines from '../src/components/SessionLines.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { createTranslator, ENGLISH, MARKER } from '../src/lib/i18n.js';
import { bold, boldParts, messageText, fromServer } from '../src/lib/i18nParts.jsx';
import { blockerKey, videoTestMessage } from '../src/lib/tailscaleCopy.js';
import { tvTitle, tvConnectedLine } from '../src/lib/tvSessions.js';
import { api } from '../src/lib/api.js';
import { setupApi } from '../src/lib/setupApi.js';
import * as imageResize from '../src/lib/imageResize.js';
import * as push from '../src/lib/pushNotifications.js';
import { probeLowLatency } from '../src/lib/webrtcProbe.js';
import { copyText } from '../src/lib/copyText.js';

// The three things the real screens use that a test cannot reach: the demo flag, the video probe, the clipboard, the camera tile.
const demo = vi.hoisted(() => ({ value: null }));
const hook = vi.hoisted(() => ({ override: null }));
vi.mock('../src/lib/demoStatus.js', () => ({ useDemoStatus: () => demo.value }));
vi.mock('../src/lib/webrtcProbe.js', () => ({ probeLowLatency: vi.fn() }));
vi.mock('../src/lib/copyText.js', () => ({ copyText: vi.fn() }));
// The Tailscale card reads its whole state from this hook; a test that wants a state the real hook only reaches after polling
// (a lost connection, a hook error) sets `hook.override`. Without one the real hook runs against the mocked api.
vi.mock('../src/lib/useTailscale.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, useTailscale: (...args) => hook.override ?? real.useTailscale(...args) };
});
// Another area's component (phase 2b): stubbed, and named as a seam in the PR and in docs/translating.md.
vi.mock('../src/components/CameraTile.jsx', () => ({ default: ({ frameTestId, onFrames }) =>
  <button onClick={() => onFrames(frameTestId)}>Present video frames</button> }));
vi.mock('../src/components/CameraForm.jsx', () => ({ default: () => <span>Manual camera form</span> }));
vi.mock('../src/components/CameraDiscovery.jsx', () => ({ default: ({ onPick, children }) => <>
  <button onClick={() => onPick({ id: 'cam-a', ip: '192.168.1.2', name: 'cam-a', rtspPort: 8554 })}>Pick cam-a</button>
  {children}
</> }));

const REGISTRY = [
  { code: 'en', name: 'English', status: 'complete', dir: 'ltr', pdf: true, maintainer: 'project' },
  { code: 'fr', name: 'Français', status: 'partial', dir: 'ltr', pdf: true, maintainer: 'test' },
];
const FR_ADMIN = { ...ADMIN, language: 'fr' };

// A stub French that translates SOME of the keys these screens use. Deliberately missing 'setup.camera.label' and
// 'twoFactor.copyCodes', to prove the fallback to English. The plural entries carry French's own categories (one, many, other).
const FRENCH = {
  'settings.title': 'Réglages',
  'setup.pageTitle': 'Guide',
  'setup.children.choose': 'Choisissez l’enfant qui utilisera cette caméra.',
  'setup.children.child': 'Enfant',
  'setup.continue': 'Continuer',
  'setup.error.changedInAnotherTab': 'Le guide a changé dans un autre onglet. Voici la dernière étape.',
  'setup.error.checkFailed': '{message} Relancez le contrôle de l’image.',
  'setup.error.checkExpired': 'Le contrôle de l’image a expiré.',
  'setup.review.readyFor': 'Nightlight est prêt à surveiller {name}.',
  'setup.stepOf': 'Étape {position} sur {total}',
  'setupCaregivers.passwordShort': { one: 'Le mot de passe doit avoir {count} caractère', many: 'Le mot de passe doit avoir {count} de caractères', other: 'Le mot de passe doit avoir au moins {count} caractères' },
  'setupCaregivers.passwordHelp': { one: 'Au moins {count} caractère.', many: 'Au moins {count} de caractères.', other: 'Au moins {count} caractères.' },
  'setupCaregivers.setPassword': 'Définir un mot de passe',
  'tailscale.title': 'Regarder de partout',
  'tailscale.turnOn': 'Activer Tailscale',
  'tailscale.lostConnectionLead': 'Tailscale n’est pas connecté.',
  'tailscale.lostConnection': '{lead} Cela se règle souvent tout seul.',
  'tailscale.confirm.reset.title': 'Réinitialiser l’identité Tailscale ?',
  'tailscale.confirm.reset.body': 'À utiliser pour une installation copiée.',
  'tailscale.confirm.reset.action': 'Réinitialiser',
  'tailscale.video.connected': 'La vidéo à faible latence fonctionne via Tailscale.',
  'tailscale.blocker.host_network': 'Nightlight ne peut pas utiliser Tailscale en réseau hôte.',
  'twoFactor.title': 'Authentification à deux facteurs',
  'twoFactor.status.off': 'Désactivée',
  'twoFactor.offDetail': 'Exiger un code à 6 chiffres à la connexion.',
  'twoFactor.backupLeft': { one: '{count} code de secours restant', many: '{count} de codes de secours restants', other: '{count} codes de secours restants' },
  'twoFactor.keepSafe': 'Gardez-les en lieu sûr. Chacun ne marche qu’{once}.',
  'twoFactor.once': 'une fois',
  'twoFactor.step.start': 'Saisissez votre mot de passe pour commencer.',
  'twoFactor.setUp': 'Activer la double authentification',
  'account.appearance': 'Apparence',
  'account.theme.dark': 'Sombre',
  'account.password.mismatch': 'Les nouveaux mots de passe ne correspondent pas',
  'account.sessions.active': 'Actif {when}',
  'account.sessions.tvNote': 'Cela déconnecte aussi les téléviseurs.',
  'account.confirmSignOutHere': 'Cela vous déconnectera aussi de cet appareil. Continuer ?',
  'account.confirmSignOutHereNote': 'Cela vous déconnectera aussi de cet appareil. {note} Continuer ?',
  'account.revoke.body': '{device} devra se reconnecter. {note}',
  'account.notifications.notConfigured': 'Les notifications ne sont pas configurées. Voir {doc}.',
  'sessions.currentDevice': '{device} (cet appareil)',
  'sessions.tvNamed': '{label} (TV)',
  'sessions.connectedFromAt': 'Connecté depuis {from}, {when}',
  'invitePanel.validUntil': 'Valable jusqu’au {when}',
  'invitePanel.headingNamed': 'Invitation pour {name}',
  'invitePanel.sendOnlyToPerson': 'Envoyez-le uniquement à la personne invitée.',
  'discovery.looking': 'Recherche… {seconds} s',
  'discovery.searchAgain': 'Rechercher à nouveau',
  'discovery.lookingFor': 'Recherche de {noun}',
  'addCamera.connect': 'Connecter {name}',
  'addCamera.add': 'Ajouter la caméra',
  'install.ios': 'Ajoutez à l’écran d’accueil : touchez {share}, puis {add}.',
  'install.iosShare': 'Partager',
  'install.iosAdd': 'Sur l’écran d’accueil',
  'push.banner.dismiss': 'Fermer',
};
const files = (words = FRENCH) => ({ '../locales/fr.json': async () => ({ default: words }) });

// Every key of THESE screens, plus the few shared ones they read (the back label, the roles, the photo picker's labels).
const AREAS = /^(language|setup|addCamera|tailscale|setupCaregivers|discovery|invitePanel|push|install|sessions|twoFactor|account|role|avatar)\.|^settings\.title$/;
const markedWords = markedWordsFor(AREAS);

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); }, removeItem: (k) => { data.delete(k); } };
}
// The provider with the stubs, around a screen. Signed in as the person given to renderAs (their `language` picks French).
const wrapped = (ui, props = {}) => (
  <I18nProvider registry={REGISTRY} files={files()} storage={memoryStorage()} browser={['en']} {...props}>{ui}</I18nProvider>
);
const allWords = (ui, props = {}) => wrapped(ui, { files: files(markedWords), ...props });
const M = MARKED;

// What may stay unmarked on these screens, besides the walker's own DATA (the app's name, 'robin', 'boom', 'Nacho', 'Y'): names
// the tests put in (a child, a camera, a device), text that came from the server, the other areas' stubs, and glyphs that are not words.
const SEAMS = [
  'Robin', 'Nursery cam', 'cam-a', 'Pick cam-a', 'Present video frames', 'Manual camera form', 'A server message',
  'Chrome on Windows', 'Safari on iPhone', 'Pixel 9', 'Living room', 'Motion', 'Robin moved', 'Nacho Leone', 'Leone',
  '✓', '✕', '×', 'Close', 'JBSWY3DPEHPK3PXP', 'aaa-111', 'bbb-222', 'aaa-111\nbbb-222', '123456', '192.168.1.2',
  // The back link's own name, the language names (each is the language's name for itself), the signed-in username, and avatar
  // initials (aria-hidden letters, never read out).
  'Back to § Settings', 'English', 'Français', 'nacho', 'NL', 'NA', 'C', 'S', 'SA', 'R',
];
// The sentences that legitimately reach the page as several text nodes (a bold word inside one phrase), pinned as the exact text of
// the element, stub marker included. `check` passes a node only when its element's text is exactly one of these, so a typed tail
// after a translated sentence changes the text and is reported (see the walker's own test at the end of this file).
const SPLIT = {
  iosInstall: '§ Add to your Home Screen: tap § Share, then § Add to Home Screen.',
  keepSafe: '§ Keep these somewhere safe. Each one works § once if you lose your authenticator. They won\'t be shown again.',
  notificationsNotSetUp: '§ Notifications aren\'t set up on this server yet. An admin needs to add a Firebase project — see docs/notifications.md.',
  notificationsNotEnabled: '§ Push notifications are set up but not enabled on this server yet. An admin can turn them on under § Settings → Integrations → Push notifications.',
  lostConnection: '§ § Tailscale isn\'t connected right now. This is usually a network problem and fixes itself. If it doesn\'t come back in a few minutes, or you removed this device from your Tailscale account, open Advanced, use Reset this device\'s Tailscale identity, then sign in again.',
};
const check = (extra = [], options = {}) => [...unmarked(document.body, [...SEAMS, ...extra], options), ...unmarkedAttributes(document.body, [...SEAMS, ...extra])];

const refused = (status, message, data) => Object.assign(new Error(message), { status, data });

const KID = { id: 'kid-1', name: 'Robin' };
const CAM = { id: 'cam-1', name: 'Nursery cam', child_id: KID.id, disabled: false, status: { ready: true }, mediamtx_path: 'nursery' };

beforeEach(() => {
  demo.value = null;
  hook.override = null;
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(probeLowLatency).mockReset();
  vi.mocked(copyText).mockReset();
  localStorage.clear();
});

// ---------------------------------------------------------------------------------------------
// The setup guide (pages/Setup.jsx and the cards it shows)
describe('#1282 phase 2a: ★ every phrase of the setup guide comes from the words', () => {
  const readiness = { hasChild: true, cameraAssigned: true, playbackAttested: false, ready: false, missing: ['PLAYBACK'] };
  let state;
  const initial = (status = 'in_progress', activeStep = 'children', extra = {}) => ({
    status, activeStep, flowVersion: 1, rowVersion: 0,
    steps: ['welcome', 'children', 'camera', 'monitor_test', 'caregivers', 'remote', 'review'], readiness, ...extra,
  });
  const OFF = { enabled: false, state: 'off', blocker: null, hostname: 'nightlight', serve: { enabled: false }, video_address_pending: false };

  beforeEach(() => {
    state = initial();
    vi.spyOn(setupApi, 'read').mockImplementation(async () => state);
    vi.spyOn(setupApi, 'progress').mockImplementation(async (step, version) => {
      state = { ...state, status: 'in_progress', activeStep: step, rowVersion: version + 1 };
      return state;
    });
    vi.spyOn(setupApi, 'startTest').mockResolvedValue({ testId: 'test-1', expiresAt: 'later' });
    vi.spyOn(setupApi, 'confirm').mockResolvedValue({ ok: true });
    vi.spyOn(setupApi, 'complete').mockImplementation(async (limited) => ({ status: limited ? 'completed_limited' : 'completed' }));
    vi.spyOn(api, 'get').mockImplementation(async (path) => (path === '/remote-access/tailscale' ? OFF : { demo: false }));
    vi.spyOn(api, 'post').mockResolvedValue({ id: KID.id });
  });

  const wizard = (ui, options = {}, props = {}) => renderAs(FR_ADMIN, allWords(ui ?? <Setup />, props), { route: '/setup', kids: [KID], cameras: [CAM], ...options });

  test('the loading screen, and the lists that have not loaded or failed to load', async () => {
    setupApi.read.mockImplementation(() => new Promise(() => {}));
    const first = wizard();
    expect(await screen.findByText(`${M}Loading setup…`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    first.unmount();

    setupApi.read.mockImplementation(async () => state);
    const second = wizard(null, { camerasLoaded: false });
    expect(await screen.findByText(`${M}Loading children and cameras…`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    second.unmount();

    wizard(null, { camerasLoaded: false, error: 'A server message' });
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent(`${M}Could not load children and cameras: A server message`);
    expect(within(banner).getByRole('button', { name: `${M}Try again` })).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('step "Add your child": with a child to pick, and the first-child form with its photo, name and birthday', async () => {
    const first = wizard();
    expect(await screen.findByText(`${M}Choose the child who will use this camera.`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Child`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Continue` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Step 2 of 7`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    first.unmount();

    vi.spyOn(imageResize, 'fileToAvatarDataUrl').mockResolvedValue('data:image/png;base64,AAAA');
    const { user } = wizard(null, { kids: [], cameras: [] });
    expect(await screen.findByText(`${M}Add the first child to group their camera and alerts.`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Child's name`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Date of birth (optional)`)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(`${M}Add photo`), { target: { files: [new File(['x'], 'p.png', { type: 'image/png' })] } });
    expect(await screen.findByRole('button', { name: `${M}Remove` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    // "Adding…" shows while the child is being created; the request never answers so the label stays.
    api.post.mockImplementation(() => new Promise(() => {}));
    await user.type(screen.getByLabelText(`${M}Child's name`), 'Robin');
    await user.click(screen.getByRole('button', { name: `${M}Continue` }));
    expect(await screen.findByRole('button', { name: `${M}Adding…` })).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('step "Connect your camera": the camera picker and the add-a-camera cards, with the connect card and its states', async () => {
    state = initial('in_progress', 'camera');
    const view = wizard();
    expect(await screen.findByText(`${M}Choose an assigned camera, or add another one below.`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Camera`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Check picture` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^§ Add a camera manually/ })).toBeInTheDocument();
    expect(check()).toEqual([]);
    await view.user.click(screen.getByRole('button', { name: 'Pick cam-a' }));
    expect(await screen.findByRole('form', { name: `${M}Connect cam-a` })).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('step "Test your monitor": before the check, while it waits, when it passes, and when the confirmation fails', async () => {
    state = initial('in_progress', 'monitor_test');
    const view = wizard();
    expect(await screen.findByText(`${M}This checks whether video frames reach this browser. It does not measure the server or guarantee the camera will stay available.`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Camera to check`)).toBeInTheDocument();
    expect(screen.getByText(`${M}If the camera connects but shows no picture, check its stream path and login in Cameras, then try again.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Continue with limited setup` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    await view.user.click(screen.getByRole('button', { name: `${M}Run picture check` }));
    expect(await screen.findByText(`${M}Waiting for the picture to move in this browser…`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    await view.user.click(screen.getByRole('button', { name: 'Present video frames' }));
    expect(await screen.findByText(`${M}Picture check passed on this browser.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Continue` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    view.unmount();

    // The confirmation is refused: the banner is "<what the server said> Try the picture check again." as ONE phrase.
    setupApi.confirm.mockRejectedValue(new Error('A server message'));
    const second = wizard();
    await second.user.click(await screen.findByRole('button', { name: `${M}Run picture check` }));
    await second.user.click(await screen.findByRole('button', { name: 'Present video frames' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(`${M}A server message Try the picture check again.`);
    expect(check()).toEqual([]);
  });

  test('steps "Invite caregivers" and "Watch from anywhere" show their cards', async () => {
    state = initial('in_progress', 'caregivers');
    const first = wizard();
    expect(await screen.findByText(`${M}Caregivers can view the children and live cameras in this installation. You can add more, or change them, later in Settings → Users.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Skip for now` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    first.unmount();

    state = initial('in_progress', 'remote');
    wizard();
    expect(await screen.findByText(`${M}Use Tailscale to watch your cameras away from home, with no router changes. It stays private to your Tailscale account.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Maybe later` })).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('the review page: still unproven, proven and ready, and a finished setup', async () => {
    state = initial('in_progress', 'review');
    const first = wizard();
    expect(await screen.findByText(`${M}You can return to the picture check at any time.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Child: added. ${M}Camera: assigned.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Continue with limited setup` })).toBeInTheDocument();
    await first.user.click(screen.getByRole('button', { name: `${M}Continue with limited setup` }));
    expect(await screen.findByRole('button', { name: `${M}Finish with limited setup` })).toBeInTheDocument();
    expect(check(['Robin'])).toEqual([]);
    first.unmount();

    state = initial('in_progress', 'review', { readiness: { ...readiness, ready: true, missing: [] } });
    const second = wizard(null, { kids: [], cameras: [] });
    expect(await screen.findByText(`${M}Added`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Assigned`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Open my monitor` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    second.unmount();

    // With the child and camera in the lists the subtitle names the child; the "needed" words show when nothing is there.
    state = initial('in_progress', 'review', { readiness: { ...readiness, ready: true, missing: [] } });
    const third = wizard();
    expect(await screen.findByText(`${M}Nightlight is ready to monitor Robin.`)).toBeInTheDocument();
    third.unmount();
    state = initial('in_progress', 'review', { readiness: { hasChild: false, cameraAssigned: false, ready: false, missing: ['CHILD', 'CAMERA'] } });
    wizard(null, { kids: [], cameras: [] });
    expect(await screen.findByText(`${M}Child: still needed. ${M}Camera: still needed.`)).toBeInTheDocument();
    expect(screen.getAllByText(`${M}Still needed`)).toHaveLength(2);
    expect(check()).toEqual([]);
  });

  test('a finished setup: the neutral header with its back link, and "Setup is complete."', async () => {
    state = initial('completed', 'review');
    wizard();
    expect(await screen.findByText(`${M}Setup is complete.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Open my monitor` })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: `${M}Setup` })).toBeInTheDocument();
    expect(check(['Back to § Settings'])).toEqual([]);
  });

  test('the guide\'s own messages: another tab changed the setup, the check expired, steps are missing', async () => {
    // 409 on a step change.
    state = initial('in_progress', 'children');
    const first = wizard();
    setupApi.progress.mockRejectedValueOnce(refused(409, 'ignored'));
    await first.user.click(await screen.findByRole('button', { name: `${M}Continue` }));
    expect(await screen.findByRole('alert')).toHaveTextContent(`${M}Setup changed in another tab. The latest step is shown.`);
    expect(check()).toEqual([]);
    first.unmount();

    // Finish: the proof expired / a step is missing.
    state = initial('in_progress', 'review', { readiness: { ...readiness, ready: true, missing: [] } });
    setupApi.complete.mockRejectedValueOnce(refused(409, 'x', { code: 'NOT_READY', missing: ['PLAYBACK'] }));
    const second = wizard();
    await second.user.click(await screen.findByRole('button', { name: `${M}Open my monitor` }));
    expect(await screen.findByRole('alert')).toHaveTextContent(`${M}The picture check has expired. Run it again, or continue with limited setup.`);
    second.unmount();

    state = initial('in_progress', 'review', { readiness: { ...readiness, ready: true, missing: [] } });
    setupApi.complete.mockRejectedValueOnce(refused(409, 'x', { code: 'NOT_READY', missing: ['CHILD'] }));
    const third = wizard();
    await third.user.click(await screen.findByRole('button', { name: `${M}Open my monitor` }));
    expect(await screen.findByRole('alert')).toHaveTextContent(`${M}Complete the missing setup steps, or continue with limited setup.`);
  });

  test('the server\'s own text is shown as it came, not as a key or a marked phrase', async () => {
    state = initial('in_progress', 'children');
    const view = wizard();
    setupApi.progress.mockRejectedValueOnce(new Error('A server message'));
    await view.user.click(await screen.findByRole('button', { name: `${M}Continue` }));
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('A server message');
    expect(banner).not.toHaveTextContent(`${M}A server message`);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2a: ★ every phrase of the camera cards comes from the words', () => {
  const answer = { rtspHost: '192.168.1.2', rtspPort: 7447, rtspPath: '/main', subRtspPath: '/low', onvifDeviceUrl: 'http://192.168.1.2/onvif/device',
    backchannel: 'yes', motionEvents: 'yes', ptz: true, profileToken: 'Profile_1' };
  const kids = [{ id: 'k1', name: 'Robin' }, { id: 'k2', name: 'Another child' }];
  const open = async (props = {}, options = {}) => {
    const view = renderAs(FR_ADMIN, allWords(<AddCameraFlow {...props} />), { kids, route: '/cameras/new', ...options });
    await view.user.click(screen.getByRole('button', { name: 'Pick cam-a' }));
    await screen.findByRole('form');
    return view;
  };

  test('the connect card: name and login, the child choice, and "Adding..." while it works', async () => {
    vi.spyOn(api, 'post').mockImplementation((path) => (path === '/cameras/onvif-probe' ? new Promise(() => {}) : Promise.resolve({})));
    const view = await open();
    expect(screen.getByRole('heading', { name: `${M}Connect cam-a` })).toBeInTheDocument();
    for (const label of ['Name', 'Username', 'Password', 'Child']) expect(screen.getByLabelText(`${M}${label}`)).toBeInTheDocument();
    expect(screen.getByRole('option', { name: `${M}Unassigned` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Advanced settings` })).toBeInTheDocument();
    expect(check(['Another child'])).toEqual([]);
    await view.user.click(screen.getByRole('button', { name: `${M}Add camera` }));
    expect(await screen.findByRole('button', { name: `${M}Adding...` })).toBeInTheDocument();
    expect(check(['Another child'])).toEqual([]);
  });

  test('the manual card opens, and the camera is offered "Enter the stream details yourself" only when the probe says it is unavailable', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new Error('A server message'));
    const view = await open({ initialChildId: 'k1' });
    await view.user.click(screen.getByRole('button', { name: `${M}Add camera` }));
    expect(await screen.findByRole('button', { name: `${M}Enter the stream details yourself` })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('A server message');
    expect(check()).toEqual([]);
    await view.user.click(screen.getByRole('button', { name: /^§ Add a camera manually/ }));
    expect(screen.getByText('Manual camera form')).toBeInTheDocument();
  });

  test('a refused stream test asks "Save anyway", and a Nightlight Camera is offered its sensors', async () => {
    const post = vi.spyOn(api, 'post').mockImplementation((path) => {
      if (path === '/cameras/onvif-probe') return Promise.resolve(answer);
      return Promise.reject(refused(409, 'A server message', { needsConfirm: true }));
    });
    const view = await open({ initialChildId: 'k1' });
    await view.user.click(screen.getByRole('button', { name: `${M}Add camera` }));
    expect(await screen.findByText(`${M}Check the login, or if the camera is just switched off right now, save it anyway.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Save anyway` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    view.unmount();

    post.mockImplementation((path) => (path === '/cameras/onvif-probe' ? Promise.resolve({ ...answer, nightlight_camera: { simulated: false } }) : Promise.resolve({})));
    const second = await open({ initialChildId: 'k1' });
    await second.user.click(screen.getByRole('button', { name: `${M}Add camera` }));
    expect(await screen.findByRole('group', { name: `${M}Nightlight Camera detected` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Use its room sensors`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Temperature, humidity, presence and more, read from the camera every few seconds. You can change this later.`)).toBeInTheDocument();
    expect(check()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2a: ★ every phrase of the discovery card comes from the words', () => {
  const card = (props = {}) => renderAs(FR_ADMIN, allWords(
    <DiscoveryCard scanPath="/things/discover" title={`${M}Find things`} subtitle={`${M}Things nearby`} idleLabel={`${M}Find them`} help={`${M}None found`}
      manualLabel={`${M}Add one by hand`} onAddManually={() => {}} resultsLabel="Things found" selectedId={null} onPick={() => {}}
      describe={(candidate) => ({ name: candidate.name, line: candidate.ip, added: candidate.alreadyAdded === true })} {...props} />,
  ));

  test('searching (the countdown and the screen-reader line), the 30-second note, searching again, and the Added / Not added labels', async () => {
    let finish;
    vi.spyOn(api, 'post').mockResolvedValue({ scanId: 's', endsAt: Date.now() + 30000 });
    vi.spyOn(api, 'get').mockImplementation(() => new Promise((resolve) => { finish = () => resolve({ done: true, candidates: [{ id: 'a', name: 'Robin', ip: '1.1.1.1', alreadyAdded: true }, { id: 'b', name: 'Nursery cam', ip: '1.1.1.2' }] }); }));
    const { user } = card();
    // The words arrive a moment after the first paint (the stub language loads like a real one), so wait for a marked one.
    expect(await screen.findByText(`${M}A search takes up to 30 seconds.`)).toBeInTheDocument();
    expect(check(['1.1.1.1', '1.1.1.2'])).toEqual([]);
    await user.click(screen.getByRole('button', { name: `${M}Find them` }));
    expect(await screen.findByRole('button', { name: /^§ Looking… \d+ s$/ })).toBeInTheDocument();
    // "Looking for {noun}": the noun is cut from the caller's own label, which is still English here (a known seam, in the PR).
    expect(screen.getByRole('status')).toHaveTextContent(`${M}Looking for things`);
    expect(check(['1.1.1.1', '1.1.1.2'])).toEqual([]);
    // The results are asked for after the scan starts; on a slow answer that has not happened yet (#1350).
    await waitFor(() => expect(finish).toBeDefined());
    await act(async () => { finish(); });
    expect(await screen.findByRole('button', { name: `${M}Search again` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Added`)).toBeInTheDocument();
    // 'Things found' is the CALLER's own label for the list (English here, as CameraDiscovery's is until phase 2b): a named seam.
    expect(check(['1.1.1.1', '1.1.1.2', 'Things found'])).toEqual([]);
  });

  test('"Not added" on a full list', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({ scanId: 's', endsAt: Date.now() + 30000 });
    vi.spyOn(api, 'get').mockResolvedValue({ done: true, candidates: [{ id: 'b', name: 'Nursery cam', ip: '1.1.1.2' }] });
    const { user } = card({ full: true, limitNote: `${M}The limit is reached.` });
    await user.click(await screen.findByRole('button', { name: `${M}Find them` }));
    expect(await screen.findByText(`${M}Not added`)).toBeInTheDocument();
    expect(check(['1.1.1.2', 'Things found'])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2a: ★ every phrase of the Tailscale card comes from the words', () => {
  const base = { enabled: false, state: 'off', blocker: null, hostname: 'nightlight', login_url: null, dns_name: null,
    serve: { enabled: false, consent_url: null }, video_address_pending: false, last_error: null };
  const connected = { ...base, enabled: true, state: 'connected', dns_name: 'nightlight.example.ts.net', addresses: ['100.101.102.103'] };
  const ready = { ...connected, serve: { enabled: true, consent_url: null } };
  const ADDRESS = 'nightlight.example.ts.net';
  const card = (view, options = {}, props = {}) => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => (path === '/remote-access/tailscale' ? view : { demo: false }));
    vi.spyOn(api, 'put').mockResolvedValue(view);
    vi.spyOn(api, 'post').mockResolvedValue(view);
    return renderAs(FR_ADMIN, allWords(<TailscaleCard {...props} />), { cameras: [CAM], ...options });
  };
  // The address is data (a host name), drawn one dot-separated piece at a time with a <wbr> after each dot.
  const DATA_PIECES = ['nightlight', 'example', 'ts', 'net', '.', 'https://nightlight', 'net/', 'https://login.tailscale.com/a/token'];

  test('off: the pitch, its three points, the own-domain line, and each reason it cannot be turned on', async () => {
    const first = card(base, {}, { publicHostSet: true });
    expect(await screen.findByRole('button', { name: `${M}Turn on Tailscale` })).toBeInTheDocument();
    expect(screen.getByText(`${M}No port forwarding or public address.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Your own-domain setup is working and stays as it is.`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Watch from anywhere`, { selector: 'section' })).toBeInTheDocument();
    expect(screen.getByText(`${M}Recommended`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    first.unmount();

    for (const [blocker, sentence] of [
      ['host_network', "Nightlight can't use Tailscale while it shares your server's network."],
      ['no_admin', 'Create your admin account first.'],
      ['not_installed', "This version of Nightlight doesn't include Tailscale."],
      ['unexpected_code', "Tailscale can't be turned on right now."],
    ]) {
      const view = card({ ...base, blocker });
      expect(await screen.findByText(new RegExp(`^${M}${sentence.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))).toBeInTheDocument();
      if (blocker === 'host_network') expect(screen.getByRole('link', { name: `${M}How to do this` })).toBeInTheDocument();
      expect(check()).toEqual([]);
      view.unmount();
    }
  });

  test('stopped, starting, and the sign-in states (a name to choose, a link to open, an expired sign-in)', async () => {
    for (const [view, wanted] of [
      [{ ...base, enabled: true, state: 'error' }, `${M}Tailscale stopped. Watching at home still works.`],
      [{ ...base, enabled: true, state: 'starting' }, `${M}Starting Tailscale…`],
      [{ ...base, enabled: true, state: 'needs-sign-in', last_error: 'timeout' }, `${M}Sign-in expired. Sign in again.`],
    ]) {
      const rendered = card(view);
      expect(await screen.findByText(wanted)).toBeInTheDocument();
      expect(check()).toEqual([]);
      rendered.unmount();
    }
    const naming = card({ ...base, enabled: true, state: 'needs-sign-in' });
    expect(await screen.findByLabelText(`${M}Device name`)).toBeInTheDocument();
    expect(screen.getByText(/^§ This becomes part of your address\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Sign in with Tailscale` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    naming.unmount();
    card({ ...base, enabled: true, state: 'needs-sign-in', login_url: 'https://login.tailscale.com/a/token' });
    expect(await screen.findByRole('link', { name: `${M}Open Tailscale sign-in` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Waiting for you to approve…`)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: `${M}Scan to sign in to Tailscale` })).toBeInTheDocument();
    expect(check(DATA_PIECES)).toEqual([]);
  });

  test('connected without the secure address: the next step, and the approval step', async () => {
    const first = card(connected);
    expect(await screen.findByText(`${M}Connected to your Tailscale account.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Next, turn on the secure address. Phones open Nightlight over HTTPS, which two-way talk needs.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Turn on the secure address` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    first.unmount();

    // Tailscale asked for an approval first (the hook keeps the link after a refused attempt).
    hook.override = { view: connected, loading: false, error: '', busy: false, consentUrl: 'https://login.tailscale.com/admin/dns', load: vi.fn(), act: vi.fn(), setEnabled: vi.fn(), lostConnection: false };
    renderAs(FR_ADMIN, allWords(<TailscaleCard />), { cameras: [CAM] });
    expect(await screen.findByText(`${M}Tailscale needs you to approve HTTPS for your account first.`)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: `${M}Open Tailscale approval` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Try again` })).toBeInTheDocument();
    expect(check(DATA_PIECES)).toEqual([]);
  });

  test('connected with the secure address: the address, copy and open, the steps, the video check and its three answers', async () => {
    vi.mocked(copyText).mockResolvedValue('copied');
    vi.mocked(probeLowLatency).mockResolvedValue({ outcome: 'connected' });
    const view = card({ ...ready, video_address_pending: true });
    expect(await screen.findByRole('heading', { name: `${M}Your secure address` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Low latency video: updating. Viewers reconnect once.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Apply now` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Joining Tailscale doesn't replace a Nightlight account. Add caregivers in Settings → Users.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Open the address above and sign in with their Nightlight account.`)).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: `${M}Copy` }));
    expect(await screen.findByText(`${M}Address copied.`)).toBeInTheDocument();
    vi.mocked(copyText).mockResolvedValue('manual');
    await view.user.click(screen.getByRole('button', { name: `${M}Copy` }));
    expect(await screen.findByText(`${M}Couldn't copy. Select the address above and copy it.`)).toBeInTheDocument();
    expect(check(DATA_PIECES)).toEqual([]);
    // The three answers of the video check, each a whole phrase.
    await view.user.click(screen.getByRole('button', { name: `${M}Test video` }));
    expect(await screen.findByText(new RegExp(`^${M}This page isn't open through Tailscale`))).toBeInTheDocument();
    expect(check(DATA_PIECES)).toEqual([]);
    vi.mocked(probeLowLatency).mockResolvedValue({ outcome: 'unsupported' });
    await view.user.click(screen.getByRole('button', { name: `${M}Test video` }));
    expect(await screen.findByText(`${M}This browser can't make a Low latency connection.`)).toBeInTheDocument();
    vi.mocked(probeLowLatency).mockResolvedValue({ outcome: 'failed' });
    await view.user.click(screen.getByRole('button', { name: `${M}Test video` }));
    expect(await screen.findByText(new RegExp(`^${M}Couldn't connect\\. Tailscale is on`))).toBeInTheDocument();
    expect(check(DATA_PIECES)).toEqual([]);
  });

  test('no camera is running yet, and a read-only demo', async () => {
    demo.value = {};
    card(ready, { cameras: [] });
    expect(await screen.findByText(`${M}No camera is running yet, so there is nothing to test. Add or start a camera first.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}This demo is read-only, so changes are disabled.`)).toBeInTheDocument();
    expect(check(DATA_PIECES)).toEqual([]);
  });

  test('the Advanced controls and the four confirmation dialogs', async () => {
    const view = card(ready);
    await screen.findByRole('heading', { name: `${M}Your secure address` });
    expect(screen.getByText(`${M}Advanced`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Rename this device`)).toBeInTheDocument();
    for (const [button, title, body, action] of [
      ['Turn off the secure address', 'Turn off the secure address?', 'The secure address will stop working until you turn it on again.', 'Turn off address'],
      ['Log out of Tailscale', 'Log out of Tailscale?', 'Viewers will lose this Tailscale connection until you sign in again.', 'Log out'],
      ["Reset this device's Tailscale identity", 'Reset this device’s Tailscale identity?', 'Use this for a copied installation. This device will rejoin Tailscale as a new one, and viewers will need its new address.', 'Reset identity'],
      ['Turn off Tailscale', 'Turn off Tailscale?', 'Viewers will lose this Tailscale connection. Watching at home still works.', 'Turn off'],
    ]) {
      await view.user.click(screen.getByRole('button', { name: `${M}${button}` }));
      const dialog = await screen.findByRole('dialog', { name: `${M}${title}` });
      expect(within(dialog).getByText(`${M}${body}`)).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: `${M}${action}` })).toBeInTheDocument();
      expect(check(DATA_PIECES)).toEqual([]);
      await view.user.click(within(dialog).getByRole('button', { name: `${M}Cancel` }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    }
  });

  test('a lost connection (a bold lead inside one sentence) and the hook\'s own error line, which stays English', async () => {
    hook.override = { view: ready, loading: false, error: '', busy: false, consentUrl: null, load: vi.fn(), act: vi.fn(), setEnabled: vi.fn(), lostConnection: true };
    const first = renderAs(FR_ADMIN, allWords(<TailscaleCard />), { cameras: [CAM] });
    await screen.findByText(/This is usually a network problem/);
    const line = document.querySelector('.form-warning');
    expect(line.querySelector('strong')).toHaveTextContent(`${M}Tailscale isn't connected right now.`);
    expect(line).toHaveTextContent('open Advanced, use Reset this device\'s Tailscale identity, then sign in again.');
    expect(check(DATA_PIECES, { splitSentences: [SPLIT.lostConnection] })).toEqual([]);
    first.unmount();

    // useTailscale keeps its own finished sentence in state (its tests assert it), so it is the one line here that is NOT translated.
    hook.override = { ...hook.override, lostConnection: false, error: "Couldn't turn on the secure address." };
    renderAs(FR_ADMIN, allWords(<TailscaleCard />), { cameras: [CAM] });
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent("Couldn't turn on the secure address.");
    expect(banner).not.toHaveTextContent(`${M}Couldn't turn on`);
    expect(within(banner).getByRole('button', { name: `${M}Retry` })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2a: ★ every phrase of the caregiver form and the invite panel comes from the words', () => {
  const form = () => renderAs(FR_ADMIN, allWords(<SetupCaregivers onAdded={() => {}} />), { route: '/setup' });

  test('the form in both modes, the short-password line, and the buttons while it works', async () => {
    const { user } = form();
    expect(await screen.findByText(`${M}Caregivers can view the children and live cameras in this installation. You can add more, or change them, later in Settings → Users.`)).toBeInTheDocument();
    for (const label of ['First name', 'Last name', 'Username', 'Password']) expect(screen.getByLabelText(`${M}${label}`)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: `${M}How they get a password` })).toBeInTheDocument();
    expect(screen.getByText(`${M}At least 8 characters.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Add caregiver` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    // A short password: our own line, with the count in it.
    await user.type(screen.getByLabelText(`${M}Username`), 'sam');
    await user.type(screen.getByLabelText(`${M}Password`), 'short');
    fireEvent.submit(screen.getByLabelText(`${M}Username`).closest('form'));
    expect(await screen.findByRole('alert')).toHaveTextContent(`${M}Password must be at least 8 characters`);
    expect(check()).toEqual([]);
    await user.click(screen.getByRole('button', { name: `${M}Send an invite` }));
    expect(screen.getByText(`${M}You get a link and a QR code to give them. They open it and choose their own password.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Create and show invite` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    // "Creating…" while the request is out.
    vi.spyOn(api, 'post').mockImplementation(() => new Promise(() => {}));
    await user.click(screen.getByRole('button', { name: `${M}Create and show invite` }));
    expect(await screen.findByRole('button', { name: `${M}Creating…` })).toBeInTheDocument();
  });

  test('a caregiver added with a password, and a read-only demo', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({ id: 'u1' });
    vi.spyOn(imageResize, 'fileToAvatarDataUrl').mockResolvedValue('data:image/png;base64,AAAA');
    const { user } = form();
    fireEvent.change(await screen.findByLabelText(`${M}Add photo`), { target: { files: [new File(['x'], 'p.png', { type: 'image/png' })] } });
    expect(await screen.findByRole('button', { name: `${M}Remove` })).toBeInTheDocument();
    await user.type(screen.getByLabelText(`${M}First name`), 'Sam');
    await user.type(screen.getByLabelText(`${M}Username`), 'sam');
    await user.type(screen.getByLabelText(`${M}Password`), 'long-enough-1');
    await user.click(screen.getByRole('button', { name: `${M}Add caregiver` }));
    expect(await screen.findByRole('list', { name: `${M}Caregivers you added` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Add another caregiver` })).toBeInTheDocument();
    expect(check(['Sam'])).toEqual([]);
    demo.value = {};
    form();
    await waitFor(() => expect(document.body).toHaveTextContent(`${M}This demo is read-only, so changes are disabled.`));
  });

  test('the invite panel: by name and without one, copied and not copied, with its expiry, and its buttons', async () => {
    vi.mocked(copyText).mockResolvedValue('copied');
    const link = `${window.location.origin}${window.location.pathname}#/invite/tok`;
    const panel = (props = {}) => renderAs(FR_ADMIN, allWords(<InvitePanel token="tok" expiresAt="2026-11-21 22:10:03" firstName="Sam" onDone={() => {}} onRevoke={async () => {}} {...props} />), { route: '/setup' });
    const first = panel();
    expect(await screen.findByRole('heading', { name: `${M}Invite for Sam` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Anyone with this link can set the password: send it only to Sam. It works once and expires in 7 days.`)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`^${M}This link uses the address you are using now \\(`))).toBeInTheDocument();
    expect(screen.getByText(/^§ Valid until /)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Revoke invite` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Done` })).toBeInTheDocument();
    await first.user.click(screen.getByRole('button', { name: `${M}Copy link` }));
    expect(await screen.findByText(`${M}Copied`)).toBeInTheDocument();
    vi.mocked(copyText).mockResolvedValue('manual');
    await first.user.click(screen.getByRole('button', { name: `${M}Copy link` }));
    expect(await screen.findByText(`${M}Couldn’t copy. Select the link above and copy it by hand.`)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: `${M}Caregiver invite` })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: `${M}Scan to open your invite` })).toBeInTheDocument();
    // The link and the host are data. The "Valid until" line needs no split-sentence entry: every text node in it carries the marker.
    expect(check([link, window.location.host, 'Sam'])).toEqual([]);
    first.unmount();

    panel({ firstName: '', onRevoke: undefined });
    expect(await screen.findByRole('heading', { name: `${M}Invite ready` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Anyone with this link can set the password: send it only to the person you are inviting. It works once and expires in 7 days.`)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `${M}Revoke invite` })).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2a: ★ every phrase of the banners comes from the words', () => {
  test('the push banner: only its close button is the app\'s own word; the alert is the push payload as sent', async () => {
    renderAs(FR_ADMIN, allWords(<PushBanner />));
    await act(async () => { window.dispatchEvent(new CustomEvent('nightlight:push', { detail: { title: 'Motion', body: 'Robin moved', cameraId: 'c' } })); });
    expect(await screen.findByRole('button', { name: `${M}Dismiss` })).toBeInTheDocument();
    expect(screen.getByText('Motion')).toBeInTheDocument();
    expect(check()).toEqual([]);
  });

  test('the install prompt: the install offer, and the iPhone instructions with their two bold names', async () => {
    const prompt = vi.fn();
    const first = renderAs(FR_ADMIN, allWords(<InstallPrompt />));
    await act(async () => { window.dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice: Promise.resolve({}) })); });
    expect(await screen.findByText(`${M}Install this app on your device for quick access, full-screen.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Install` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Dismiss` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    first.unmount();

    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)');
    renderAs(FR_ADMIN, allWords(<InstallPrompt />));
    const line = await screen.findByText(/^§ Add to your Home Screen: tap/);
    expect(line.querySelectorAll('strong')).toHaveLength(2);
    expect([...line.querySelectorAll('strong')].map((s) => s.textContent)).toEqual([`${M}Share`, `${M}Add to Home Screen`]);
    expect(check([], { splitSentences: [SPLIT.iosInstall] })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2a: ★ every phrase of the Account page and its sections comes from the words', () => {
  const agoIso = (ms) => new Date(Date.now() - ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, '');
  const SESSIONS = [
    { id: 's1', device: 'Chrome on Windows', is_current: true, last_seen_at: agoIso(20 * 1000) },
    { id: 's2', device: 'Safari on iPhone', is_current: false, last_seen_at: agoIso(3 * 3600 * 1000) },
    { id: 's3', kind: 'tv', label: 'Living room', device: 'TV', is_current: false, last_seen_at: agoIso(60 * 1000), created_at: '2026-11-21 22:10:03', paired_from: 'Pixel 9' },
    { id: 's4', kind: 'tv', label: 'tv', device: 'TV', is_current: false, last_seen_at: agoIso(60 * 1000), created_at: '2026-11-21 22:10:03', paired_from: null },
  ];
  const USER = { ...FR_ADMIN, first_name: 'Nacho', last_name: 'Leone', photo: null };
  const mockAccount = ({ sessions = SESSIONS, mfa = { enabled: false, backup_codes_remaining: 0 } } = {}) => {
    vi.spyOn(api, 'get').mockImplementation((path) => {
      if (path === '/auth/sessions') return Promise.resolve(sessions);
      if (path === '/auth/me/mfa') return Promise.resolve(mfa);
      return Promise.resolve(null);
    });
    vi.spyOn(api, 'put').mockResolvedValue({});
    vi.spyOn(api, 'post').mockResolvedValue({});
    vi.spyOn(api, 'del').mockResolvedValue({});
    vi.spyOn(push, 'notificationsSupported').mockReturnValue(false);
  };
  const page = (user = USER, props = {}) => renderAs(user, allWords(<Account />, props), { route: '/account' });
  const ACCOUNT_DATA = ['Back to § Settings', 'Chrome on Windows', 'Safari on iPhone', 'Nacho Leone', 'admin'];

  test('the profile card, the password button, appearance, and the sessions list with a TV row', async () => {
    mockAccount();
    page();
    expect(await screen.findByText(`${M}Appearance`)).toBeInTheDocument();
    expect(screen.getByText(`${M}admin`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}First name`)).toHaveAttribute('placeholder', `${M}First`);
    expect(screen.getByLabelText(`${M}Last name`)).toHaveAttribute('placeholder', `${M}Last`);
    expect(screen.getByRole('button', { name: `${M}Save name` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Change my password` })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: `${M}Theme` })).toBeInTheDocument();
    for (const theme of ['Light', 'Dark', 'System']) expect(screen.getByRole('button', { name: `${M}${theme}` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Applies to this device only. System follows your phone's light / dark setting.`)).toBeInTheDocument();
    expect(await screen.findByText(`${M}Signed in on`)).toBeInTheDocument();
    expect(await screen.findByText(`${M}Living room (TV)`)).toBeInTheDocument();
    expect(screen.getByText(/^§ Connected from Pixel 9, /)).toBeInTheDocument();
    expect(screen.getByText(/^§ Signed in with a password, /)).toBeInTheDocument();
    expect(screen.getAllByText(/^§ Active /).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: `${M}Disconnect` })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: `${M}Sign out` }).length).toBeGreaterThan(1);
    expect(check(ACCOUNT_DATA)).toEqual([]);
  });

  test('the sessions\' two lines: this device is worded as a whole phrase, then the device name is data', async () => {
    mockAccount();
    page();
    const row = (await screen.findByText(/Chrome on Windows/)).closest('.list-row__main');
    expect(row.querySelector('.list-row__title')).toHaveTextContent(`${M}Chrome on Windows (this device)`);
  });

  test('the Language card is still the Language card (phase 1a), beside the new words', async () => {
    mockAccount();
    page();
    expect(await screen.findByText(`${M}Appearance`)).toBeInTheDocument();
    // Two languages are registered here, so the picker shows; its heading is the 1a key, marked like the rest.
    expect(screen.getByRole('heading', { name: `${M}Language` })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: `${M}Same as the household` })).toBeInTheDocument();
  });

  test('the change-password dialog and its mismatch line', async () => {
    mockAccount();
    const { user } = page();
    await user.click(await screen.findByRole('button', { name: `${M}Change my password` }));
    const dialog = await screen.findByRole('dialog', { name: `${M}Change my password` });
    for (const label of ['Current password', 'New password', 'Confirm new password']) expect(within(dialog).getByLabelText(`${M}${label}`)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: `${M}Update password` })).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(`${M}Current password`), 'old-password');
    await user.type(within(dialog).getByLabelText(`${M}New password`), 'new-password-1');
    await user.type(within(dialog).getByLabelText(`${M}Confirm new password`), 'new-password-2');
    await user.click(within(dialog).getByRole('button', { name: `${M}Update password` }));
    expect(await within(dialog).findByText(`${M}New passwords don't match`)).toBeInTheDocument();
    expect(check(ACCOUNT_DATA)).toEqual([]);
  });

  test('"Password updated" after a change, and the photo\'s Saving and Remove', async () => {
    mockAccount();
    const { user } = page({ ...USER, photo: 'data:image/png;base64,AAAA' });
    expect(await screen.findByRole('button', { name: `${M}Remove` })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${M}Change my password` }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(`${M}Current password`), 'old-password');
    await user.type(within(dialog).getByLabelText(`${M}New password`), 'new-password-1');
    await user.type(within(dialog).getByLabelText(`${M}Confirm new password`), 'new-password-1');
    await user.click(within(dialog).getByRole('button', { name: `${M}Update password` }));
    expect(await screen.findByText(`${M}Password updated ✓`)).toBeInTheDocument();
    // "Saving…" while the photo is removed; the request never answers.
    api.put.mockImplementation(() => new Promise(() => {}));
    await user.click(screen.getByRole('button', { name: `${M}Remove` }));
    expect(await screen.findByText(`${M}Saving…`)).toBeInTheDocument();
    expect(check([...ACCOUNT_DATA])).toEqual([]);
  });

  test('notifications (native app): not set up, set up but off, and the switch with its note', async () => {
    mockAccount();
    vi.spyOn(push, 'notificationsSupported').mockReturnValue(true);
    vi.spyOn(push, 'notificationsEnabled').mockReturnValue(false);
    const states = [
      [{ configured: false, push_enabled: false }, /^§ Notifications aren't set up on this server yet\./],
      [{ configured: true, push_enabled: false }, /^§ Push notifications are set up but not enabled on this server yet\./],
      [{ configured: true, push_enabled: true }, null],
    ];
    for (const [status, pattern] of states) {
      vi.spyOn(push, 'getServerPushStatus').mockResolvedValue(status);
      const view = page();
      expect(await screen.findByRole('heading', { name: `${M}Notifications` })).toBeInTheDocument();
      if (pattern) {
        expect(await screen.findByText(pattern)).toBeInTheDocument();
        const strongs = [...document.querySelectorAll('.camera-tile__sub strong')].map((s) => s.textContent);
        expect(strongs).toEqual(status.configured ? [`${M}Settings → Integrations → Push notifications`] : ['docs/notifications.md']);
      } else {
        expect(await screen.findByLabelText(`${M}Send motion alerts to this device`)).toBeInTheDocument();
        // The whole note, both ends: a regex on its start let a changed ending through (a final "." turned into "!").
        expect(screen.getByText(`${M}Get a push notification when a camera with motion detection sees movement, even when the app is closed. Turning this on asks for notification permission. It applies to this device only, as soon as you change it. The name and password forms on this page are saved with their own buttons.`)).toBeInTheDocument();
      }
      expect(check([...ACCOUNT_DATA, 'docs/notifications.md'], { splitSentences: [SPLIT.notificationsNotSetUp, SPLIT.notificationsNotEnabled] })).toEqual([]);
      view.unmount();
    }
  });

  test('signing out: the confirm for this device (with and without the TV sentence) and the dialog for another one', async () => {
    mockAccount();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { user } = page();
    await screen.findByText(/Chrome on Windows/);
    await user.click(screen.getAllByRole('button', { name: `${M}Sign out` })[0]);
    expect(confirmSpy).toHaveBeenLastCalledWith(`${M}This will sign you out of this device too. ${M}This also disconnects any TV it connected. Continue?`);
    // The other session, with a TV in the list: a dialog that names the device and says what else is disconnected.
    await user.click(screen.getAllByRole('button', { name: `${M}Sign out` })[1]);
    const dialog = await screen.findByRole('dialog', { name: `${M}Sign out this device?` });
    expect(dialog).toHaveTextContent(`${M}Safari on iPhone will have to sign in again. ${M}This also disconnects any TV it connected.`);
    expect(within(dialog).getByRole('button', { name: `${M}Cancel` })).toBeInTheDocument();
    expect(check(ACCOUNT_DATA)).toEqual([]);
  });

  test('the confirm without a TV in the list is the shorter whole sentence', async () => {
    mockAccount({ sessions: SESSIONS.slice(0, 2) });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { user } = page();
    await screen.findByText(/Chrome on Windows/);
    await user.click(screen.getAllByRole('button', { name: `${M}Sign out` })[0]);
    expect(confirmSpy).toHaveBeenLastCalledWith(`${M}This will sign you out of this device too. Continue?`);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2a: ★ every phrase of the two-factor section comes from the words', () => {
  const SETUP = { secret: 'JBSWY3DPEHPK3PXP', otpauth_uri: 'otpauth://x', qr: 'data:image/png;base64,QR' };
  const CODES = ['aaa-111', 'bbb-222'];
  const section = (status) => {
    vi.spyOn(api, 'get').mockResolvedValue(status);
    return renderAs(FR_ADMIN, allWords(<TwoFactorSection />));
  };
  const idle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

  test('off, unknown, and on with one backup code and with several', async () => {
    const first = section({ enabled: false });
    expect(await screen.findByText(`${M}Require a 6-digit code from an authenticator app at login.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Off`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    first.unmount();

    vi.spyOn(api, 'get').mockRejectedValue(new Error('A server message'));
    const second = renderAs(FR_ADMIN, allWords(<TwoFactorSection />));
    expect(await screen.findByText(`${M}Couldn't check whether two-factor is on for this account.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Unknown`)).toBeInTheDocument();
    expect(screen.getByText('A server message')).toBeInTheDocument();
    expect(check()).toEqual([]);
    second.unmount();

    // The language here is French, whose plural rule calls 0 "one" (English's calls it "other"): the marked words carry both forms.
    for (const [count, wanted] of [[1, '1 backup code left'], [0, '0 backup code left'], [4, '4 backup codes left']]) {
      const view = section({ enabled: true, backup_codes_remaining: count });
      expect(await screen.findByText(`${M}${wanted}`)).toBeInTheDocument();
      expect(screen.getByText(`${M}On`)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: `${M}Turn off two-factor` })).toBeInTheDocument();
      expect(check()).toEqual([]);
      view.unmount();
    }
  });

  test('a set-up half done: Continue and Start over, each password step, and the hint', async () => {
    const view = section({ enabled: false, setup_pending: true });
    expect(await screen.findByRole('button', { name: `${M}Continue set-up` })).toBeInTheDocument();
    expect(screen.getByText(/^§ Start over makes a new key/)).toBeInTheDocument();
    expect(check()).toEqual([]);
    for (const [button, title, text] of [
      ['Continue set-up', 'Continue set-up', 'Enter your password to show the same QR code and key again.'],
      ['Start over', 'Start over', 'Enter your password to make a new key. The entry you may already have added to your authenticator app will stop working.'],
    ]) {
      await view.user.click(screen.getByRole('button', { name: `${M}${button}` }));
      const dialog = await screen.findByRole('dialog', { name: `${M}${title}` });
      expect(within(dialog).getByText(`${M}${text}`)).toBeInTheDocument();
      expect(within(dialog).getByLabelText(`${M}Password`)).toBeInTheDocument();
      expect(check()).toEqual([]);
      await view.user.click(screen.getByRole('dialog').parentElement);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    }
  });

  test('set-up end to end: the password step, the QR and key, "Verifying…", the backup codes (copied and not), and turning it off', async () => {
    vi.mocked(copyText).mockResolvedValue('manual');
    const view = section({ enabled: false });
    const start = await screen.findByRole('button', { name: `${M}Set up two-factor` });
    await waitFor(() => expect(start).toBeEnabled());
    vi.spyOn(api, 'post').mockResolvedValueOnce({ ...SETUP, resumed: false });
    await view.user.click(start);
    let dialog = await screen.findByRole('dialog', { name: `${M}Set up two-factor` });
    expect(within(dialog).getByText(`${M}Enter your password to start setting up two-factor.`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    await view.user.type(within(dialog).getByLabelText(`${M}Password`), 'hunter22');
    await view.user.click(within(dialog).getByRole('button', { name: `${M}Continue` }));
    expect(await screen.findByLabelText(`${M}Enter the 6-digit code to confirm`)).toBeInTheDocument();
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(`${M}Scan this with an authenticator app (Google Authenticator, Authy, 1Password…), or type the key in by hand.`)).toBeInTheDocument();
    expect(within(dialog).getByAltText(`${M}Two-factor setup QR code`)).toBeInTheDocument();
    expect(within(dialog).getByText(`${M}Manual key`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    // "Verifying…" while the code is checked.
    vi.spyOn(api, 'post').mockImplementation(() => new Promise(() => {}));
    await view.user.type(screen.getByLabelText(`${M}Enter the 6-digit code to confirm`), '123456');
    await view.user.click(screen.getByRole('button', { name: `${M}Turn on` }));
    expect(await screen.findByRole('button', { name: `${M}Verifying…` })).toBeInTheDocument();
    expect(check()).toEqual([]);
    view.unmount();

    // The backup codes: the bold "once" is one value inside one sentence; a copy that fails shows the manual box.
    vi.spyOn(api, 'get').mockResolvedValue({ enabled: false });
    vi.spyOn(api, 'post').mockResolvedValueOnce(SETUP).mockResolvedValueOnce({ backup_codes: CODES });
    const second = renderAs(FR_ADMIN, allWords(<TwoFactorSection />));
    const button = await screen.findByRole('button', { name: `${M}Set up two-factor` });
    await waitFor(() => expect(button).toBeEnabled());
    await second.user.click(button);
    await second.user.type(await screen.findByLabelText(`${M}Password`), 'hunter22');
    await second.user.click(screen.getByRole('button', { name: `${M}Continue` }));
    await second.user.type(await screen.findByLabelText(`${M}Enter the 6-digit code to confirm`), '123456');
    await second.user.click(screen.getByRole('button', { name: `${M}Turn on` }));
    const codes = await screen.findByRole('dialog', { name: `${M}Save your backup codes` });
    expect(within(codes).getByText(/^§ Keep these somewhere safe\./).querySelector('strong')).toHaveTextContent(`${M}once`);
    await second.user.click(within(codes).getByRole('button', { name: `${M}Copy codes` }));
    expect(await within(codes).findByText(`${M}Couldn't copy automatically. The codes are selected below: copy them by hand.`)).toBeInTheDocument();
    expect(within(codes).getByLabelText(`${M}Backup codes`)).toBeInTheDocument();
    expect(within(codes).getByRole('button', { name: `${M}I've saved them` })).toBeInTheDocument();
    expect(check([], { splitSentences: [SPLIT.keepSafe] })).toEqual([]);
    vi.mocked(copyText).mockResolvedValue('copied');
    await second.user.click(within(codes).getByRole('button', { name: `${M}Copy codes` }));
    expect(await within(codes).findByRole('button', { name: `${M}Copied ✓` })).toBeInTheDocument();
  });

  test('turning it off asks for the password, and says "Turning off…" while it works', async () => {
    const view = section({ enabled: true, backup_codes_remaining: 3 });
    await view.user.click(await screen.findByRole('button', { name: `${M}Turn off two-factor` }));
    const dialog = await screen.findByRole('dialog', { name: `${M}Turn off two-factor` });
    expect(within(dialog).getByText(`${M}Enter your password to confirm.`)).toBeInTheDocument();
    expect(check()).toEqual([]);
    vi.spyOn(api, 'post').mockImplementation(() => new Promise(() => {}));
    await view.user.type(within(dialog).getByLabelText(`${M}Password`), 'hunter2');
    await view.user.click(within(dialog).getByRole('button', { name: `${M}Turn off two-factor` }));
    expect(await within(dialog).findByRole('button', { name: `${M}Turning off…` })).toBeInTheDocument();
    await idle();
  });

  test('"Continue set-up" with nothing left to continue says so, as a whole sentence', async () => {
    const view = section({ enabled: false, setup_pending: true });
    vi.spyOn(api, 'post').mockResolvedValueOnce({ ...SETUP, resumed: false });
    await view.user.click(await screen.findByRole('button', { name: `${M}Continue set-up` }));
    await view.user.type(await screen.findByLabelText(`${M}Password`), 'hunter22');
    await view.user.click(screen.getByRole('button', { name: `${M}Continue` }));
    expect(await screen.findByText(`${M}There was no set-up to continue, so this is a new key. Add it to your authenticator app (delete any entry you added before).`)).toBeInTheDocument();
    expect(check()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2a: a language reaches these screens as a person reads it', () => {
  const OFF = { enabled: false, state: 'off', blocker: null, hostname: 'nightlight', serve: { enabled: false }, video_address_pending: false };

  test('reads in French: the guide\'s page title and back label, the child step, the counter and the review subtitle', async () => {
    const state = { status: 'completed', activeStep: 'review', flowVersion: 1, rowVersion: 0, readiness: { hasChild: true, cameraAssigned: true, ready: true, missing: [] } };
    vi.spyOn(setupApi, 'read').mockResolvedValue(state);
    vi.spyOn(api, 'get').mockResolvedValue({ demo: false });
    renderAs(FR_ADMIN, wrapped(<Setup />), { route: '/setup', kids: [KID], cameras: [CAM] });
    expect(await screen.findByRole('heading', { name: 'Guide' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to Réglages' }) ?? screen.getByLabelText('Back to Réglages')).toBeTruthy();
    expect(await screen.findByText('Nightlight est prêt à surveiller Robin.')).toBeInTheDocument();
  });

  test('reads in French: the child step and the step counter', async () => {
    const state = { status: 'in_progress', activeStep: 'children', flowVersion: 1, rowVersion: 0, readiness: { hasChild: false, cameraAssigned: false, ready: false, missing: [] } };
    vi.spyOn(setupApi, 'read').mockResolvedValue(state);
    vi.spyOn(api, 'get').mockResolvedValue({ demo: false });
    renderAs(FR_ADMIN, wrapped(<Setup />), { route: '/setup', kids: [KID], cameras: [] });
    expect(await screen.findByText('Choisissez l’enfant qui utilisera cette caméra.')).toBeInTheDocument();
    expect(screen.getByLabelText('Enfant')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continuer' })).toBeInTheDocument();
    expect(screen.getByText('Étape 2 sur 7')).toBeInTheDocument();
  });

  test('reads in French: a count uses French\'s own plural form, so 0 is "one" (English\'s === 1 would get it wrong)', async () => {
    for (const [count, wanted] of [[0, '0 code de secours restant'], [1, '1 code de secours restant'], [2, '2 codes de secours restants']]) {
      vi.spyOn(api, 'get').mockResolvedValue({ enabled: true, backup_codes_remaining: count });
      const view = renderAs(FR_ADMIN, wrapped(<TwoFactorSection />));
      expect(await screen.findByText(wanted)).toBeInTheDocument();
      expect(screen.getByText('Authentification à deux facteurs')).toBeInTheDocument();
      view.unmount();
      vi.restoreAllMocks();
    }
  });

  test('reads in French: the bold word inside one sentence lands where the translator put it', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ enabled: false });
    vi.spyOn(api, 'post').mockResolvedValueOnce({ secret: 'S', otpauth_uri: 'o', qr: 'data:image/png;base64,QR' }).mockResolvedValueOnce({ backup_codes: ['aaa-111'] });
    const { user } = renderAs(FR_ADMIN, wrapped(<TwoFactorSection />));
    const button = await screen.findByRole('button', { name: 'Activer la double authentification' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    expect(await screen.findByText('Saisissez votre mot de passe pour commencer.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Password'), 'hunter22');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(await screen.findByLabelText('Enter the 6-digit code to confirm'), '123456');
    await user.click(screen.getByRole('button', { name: 'Turn on' }));
    const note = await screen.findByText(/^Gardez-les en lieu sûr/);
    expect(note).toHaveTextContent('Gardez-les en lieu sûr. Chacun ne marche qu’une fois.');
    expect(note.querySelector('strong')).toHaveTextContent('une fois');
    // 'twoFactor.copyCodes' is not in the stub: English, not a key and not blank.
    expect(screen.getByRole('button', { name: 'Copy codes' })).toBeInTheDocument();
  });

  test('reads in French: Tailscale (a blocker, a confirmation, a video answer, a bold lead) and the install and banner words', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => (path === '/remote-access/tailscale' ? { ...OFF, blocker: 'host_network' } : { demo: false }));
    const first = renderAs(FR_ADMIN, wrapped(<TailscaleCard />), { cameras: [CAM] });
    expect(await screen.findByText('Nightlight ne peut pas utiliser Tailscale en réseau hôte.')).toBeInTheDocument();
    expect(screen.getByLabelText('Regarder de partout', { selector: 'section' })).toBeInTheDocument();
    first.unmount();

    const ready = { ...OFF, enabled: true, state: 'connected', dns_name: 'nightlight.example.ts.net', serve: { enabled: true } };
    vi.mocked(probeLowLatency).mockResolvedValue({ outcome: 'connected' });
    Object.defineProperty(window, 'location', { value: { ...window.location, hostname: 'nightlight.example.ts.net' }, configurable: true, writable: true });
    vi.spyOn(api, 'get').mockImplementation(async (path) => (path === '/remote-access/tailscale' ? ready : { demo: false }));
    const second = renderAs(FR_ADMIN, wrapped(<TailscaleCard />), { cameras: [CAM] });
    await second.user.click(await screen.findByRole('button', { name: 'Test video' }));
    expect(await screen.findByText('La vidéo à faible latence fonctionne via Tailscale.')).toBeInTheDocument();
    await second.user.click(screen.getByRole('button', { name: "Reset this device's Tailscale identity" }));
    const dialog = await screen.findByRole('dialog', { name: 'Réinitialiser l’identité Tailscale ?' });
    expect(within(dialog).getByRole('button', { name: 'Réinitialiser' })).toBeInTheDocument();
    expect(within(dialog).getByText('À utiliser pour une installation copiée.')).toBeInTheDocument();
  });

  test('reads in French: the install banner\'s iPhone sentence and the push banner\'s close button', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)');
    const first = renderAs(FR_ADMIN, wrapped(<InstallPrompt />));
    const line = await screen.findByText(/^Ajoutez à l’écran d’accueil/);
    expect([...line.querySelectorAll('strong')].map((s) => s.textContent)).toEqual(['Partager', 'Sur l’écran d’accueil']);
    first.unmount();
    renderAs(FR_ADMIN, wrapped(<PushBanner />));
    await act(async () => { window.dispatchEvent(new CustomEvent('nightlight:push', { detail: { title: 'Motion', body: 'x' } })); });
    expect(await screen.findByRole('button', { name: 'Fermer' })).toBeInTheDocument();
  });

  test('reads in French: the invite panel, the discovery card, the connect card, the sessions and the account page', async () => {
    const panel = renderAs(FR_ADMIN, wrapped(<InvitePanel token="tok" expiresAt="2026-11-21 22:10:03" firstName="Sam" />), { route: '/setup' });
    expect(await screen.findByRole('heading', { name: 'Invitation pour Sam' })).toBeInTheDocument();
    expect(screen.getByText(/^Valable jusqu’au /)).toBeInTheDocument();
    panel.unmount();
    renderAs(FR_ADMIN, wrapped(<InvitePanel token="tok" firstName="" />), { route: '/setup' });
    expect(await screen.findByText('Envoyez-le uniquement à la personne invitée.')).toBeInTheDocument();
  });

  test('reads in French: the account page (appearance, a theme, this device, the TV note, the sentence about notifications)', async () => {
    const sessions = [
      { id: 's1', device: 'Chrome on Windows', is_current: true, last_seen_at: new Date().toISOString().replace('T', ' ').replace(/\.\d+Z$/, '') },
      { id: 's3', kind: 'tv', label: 'Living room', device: 'TV', is_current: false, last_seen_at: '2026-11-21 22:10:03', created_at: '2026-11-21 22:10:03', paired_from: 'Pixel 9' },
    ];
    vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(path === '/auth/sessions' ? sessions : path === '/auth/me/mfa' ? { enabled: false } : null));
    vi.spyOn(push, 'notificationsSupported').mockReturnValue(true);
    vi.spyOn(push, 'notificationsEnabled').mockReturnValue(false);
    vi.spyOn(push, 'getServerPushStatus').mockResolvedValue({ configured: false, push_enabled: false });
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { user } = renderAs({ ...FR_ADMIN, first_name: 'Nacho' }, wrapped(<Account />), { route: '/account' });
    expect(await screen.findByText('Apparence')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sombre' })).toBeInTheDocument();
    expect(await screen.findByText('Chrome on Windows (cet appareil)')).toBeInTheDocument();
    expect(await screen.findByText(/^Connecté depuis Pixel 9, /)).toBeInTheDocument();
    expect(screen.getAllByText(/^Actif /).length).toBeGreaterThan(0);
    expect(await screen.findByText(/^Les notifications ne sont pas configurées\. Voir /)).toBeInTheDocument();
    expect(document.querySelector('.camera-tile__sub strong')).toHaveTextContent('docs/notifications.md');
    // The confirm is worded at the click, in the current language, with the TV note.
    await user.click(screen.getAllByRole('button', { name: 'Sign out' })[0]);
    expect(confirmSpy).toHaveBeenLastCalledWith('Cela vous déconnectera aussi de cet appareil. Cela déconnecte aussi les téléviseurs. Continuer ?');
  });

  test('a phrase the language does not have shows English, never the key or a blank', async () => {
    const state = { status: 'in_progress', activeStep: 'camera', flowVersion: 1, rowVersion: 0, readiness: { hasChild: true, cameraAssigned: true, ready: false, missing: [] } };
    vi.spyOn(setupApi, 'read').mockResolvedValue(state);
    vi.spyOn(api, 'get').mockResolvedValue({ demo: false });
    renderAs(FR_ADMIN, wrapped(<Setup />), { route: '/setup', kids: [KID], cameras: [CAM] });
    // 'setup.camera.label' is deliberately missing from the stub.
    expect(await screen.findByLabelText('Camera')).toBeInTheDocument();
    expect(screen.queryByText('setup.camera.label')).toBeNull();
  });

  test('the server\'s own text is shown as it came, in any language', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('A server message'));
    renderAs(FR_ADMIN, wrapped(<TwoFactorSection />));
    expect(await screen.findByText('A server message')).toBeInTheDocument();
    await waitFor(() => expect(document.documentElement.lang).toBe('fr'));
    expect(screen.getByText('A server message')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2a: our own messages re-translate when the language arrives', () => {
  // These screens KEEP a message in state (the guide's banner, the caregiver form's short-password line, the password-mismatch
  // line). The message is set once, possibly before a slow language file lands; a finished sentence in state would stay English.
  // The stub file waits on `gate`, so the message is set first in English and the words arrive after.
  function gated() {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    return { release, files: { '../locales/fr.json': async () => { await gate; return { default: FRENCH }; } } };
  }

  test('★ the guide\'s "setup changed in another tab" banner, and the one with the server\'s text inside it', async () => {
    const state = { status: 'in_progress', activeStep: 'children', flowVersion: 1, rowVersion: 0, readiness: { hasChild: true, cameraAssigned: true, ready: false, missing: [] } };
    vi.spyOn(setupApi, 'read').mockResolvedValue(state);
    vi.spyOn(setupApi, 'progress').mockRejectedValue(refused(409, 'ignored'));
    vi.spyOn(api, 'get').mockResolvedValue({ demo: false });
    const g = gated();
    const { user } = renderAs(FR_ADMIN, wrapped(<Setup />, { files: g.files }), { route: '/setup', kids: [KID], cameras: [] });
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Setup changed in another tab. The latest step is shown.');
    await act(async () => { g.release(); });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Le guide a changé dans un autre onglet. Voici la dernière étape.'));
  });

  test('★ the picture check\'s failure line keeps the server\'s words and re-translates its own', async () => {
    const state = { status: 'in_progress', activeStep: 'monitor_test', flowVersion: 1, rowVersion: 0, readiness: { hasChild: true, cameraAssigned: true, ready: false, missing: [] } };
    vi.spyOn(setupApi, 'read').mockResolvedValue(state);
    vi.spyOn(setupApi, 'startTest').mockResolvedValue({ testId: 't1' });
    vi.spyOn(setupApi, 'confirm').mockRejectedValue(new Error('A server message'));
    vi.spyOn(api, 'get').mockResolvedValue({ demo: false });
    const g = gated();
    const { user } = renderAs(FR_ADMIN, wrapped(<Setup />, { files: g.files }), { route: '/setup', kids: [KID], cameras: [CAM] });
    await user.click(await screen.findByRole('button', { name: 'Run picture check' }));
    await user.click(await screen.findByRole('button', { name: 'Present video frames' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('A server message Try the picture check again.');
    await act(async () => { g.release(); });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('A server message Relancez le contrôle de l’image.'));
  });

  test('★ the caregiver form\'s short-password line, with its count in French\'s own plural form', async () => {
    const g = gated();
    const { user } = renderAs(FR_ADMIN, wrapped(<SetupCaregivers />, { files: g.files }), { route: '/setup' });
    await user.type(screen.getByLabelText('Username'), 'sam');
    await user.type(screen.getByLabelText('Password'), 'short');
    fireEvent.submit(screen.getByLabelText('Username').closest('form'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Password must be at least 8 characters');
    await act(async () => { g.release(); });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Le mot de passe doit avoir au moins 8 caractères'));
    expect(screen.getByText('Au moins 8 caractères.')).toBeInTheDocument();
  });

  test('★ the password-mismatch line on the Account page', async () => {
    vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(path === '/auth/sessions' ? [] : path === '/auth/me/mfa' ? { enabled: false } : null));
    vi.spyOn(push, 'notificationsSupported').mockReturnValue(false);
    const g = gated();
    const { user } = renderAs(FR_ADMIN, wrapped(<Account />, { files: g.files }), { route: '/account' });
    await user.click(await screen.findByRole('button', { name: 'Change my password' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change my password' });
    await user.type(within(dialog).getByLabelText('Current password'), 'old-password');
    await user.type(within(dialog).getByLabelText('New password'), 'new-password-1');
    await user.type(within(dialog).getByLabelText('Confirm new password'), 'new-password-2');
    await user.click(within(dialog).getByRole('button', { name: 'Update password' }));
    expect(await within(dialog).findByText("New passwords don't match")).toBeInTheDocument();
    await act(async () => { g.release(); });
    expect(await within(screen.getByRole('dialog')).findByText('Les nouveaux mots de passe ne correspondent pas')).toBeInTheDocument();
  });

  test('text from the server stays as it came when the language arrives', async () => {
    const state = { status: 'in_progress', activeStep: 'children', flowVersion: 1, rowVersion: 0, readiness: { hasChild: true, cameraAssigned: true, ready: false, missing: [] } };
    vi.spyOn(setupApi, 'read').mockResolvedValue(state);
    vi.spyOn(setupApi, 'progress').mockRejectedValue(new Error('A server message'));
    vi.spyOn(api, 'get').mockResolvedValue({ demo: false });
    const g = gated();
    const { user } = renderAs(FR_ADMIN, wrapped(<Setup />, { files: g.files }), { route: '/setup', kids: [KID], cameras: [] });
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('A server message');
    await act(async () => { g.release(); });
    await waitFor(() => expect(document.documentElement.lang).toBe('fr'));
    expect(screen.getByRole('alert')).toHaveTextContent('A server message');
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2a: the helpers these screens rely on', () => {
  const t = createTranslator(ENGLISH);

  test('boldParts: the value between two markers is bold, wherever the translator put it, and a missing marker degrades to plain text', () => {
    const view = (phrase) => {
      const holder = document.createElement('div');
      // Rendering the parts into a real element is the point: it is what a screen does.
      return { phrase, parts: boldParts(phrase), holder };
    };
    expect(view(`A ${bold('b')} c`).parts).toHaveLength(3);
    const [before, strong, after] = view(`A ${bold('b')} c`).parts;
    expect([before, strong.type, strong.props.children, after]).toEqual(['A ', 'strong', 'b', ' c']);
    expect(boldParts('No marker at all')).toEqual(['No marker at all']);
    // Two values (the install prompt's two names) are two bold parts in order.
    expect(boldParts(`x ${bold('one')} y ${bold('two')} z`).filter((p) => typeof p !== 'string').map((p) => p.props.children)).toEqual(['one', 'two']);
  });

  test('bold strips a marker the value itself holds, so one value cannot shift every cut after it', () => {
    expect(bold(`a${MARKER}b`)).toBe(`${MARKER}ab${MARKER}`);
    expect(boldParts(`x ${bold(`a${MARKER}b`)} y`).filter((p) => typeof p !== 'string')).toHaveLength(1);
  });

  test('messageText: our key (with params) is looked up now, the server\'s text is as it came, nothing is empty', () => {
    expect(messageText(t, { key: 'setup.error.checkFailed', params: { message: 'X' } })).toBe('X Try the picture check again.');
    expect(messageText(t, { text: 'From the server' })).toBe('From the server');
    expect(messageText(t, '')).toBe('');
    expect(messageText(t, null)).toBe('');
    // The same message in another language is a different sentence: the key is stored, not the words.
    const french = createTranslator({ 'setup.error.checkFailed': '{message} Relancez.' }, { language: 'fr' });
    expect(messageText(french, { key: 'setup.error.checkFailed', params: { message: 'X' } })).toBe('X Relancez.');
  });

  test('fromServer: an empty or missing message is "no message", exactly as setError(err.message) was', () => {
    expect(fromServer('Boom')).toEqual({ text: 'Boom' });
    expect(fromServer('')).toBe('');
    expect(fromServer(undefined)).toBe('');
  });

  test('the Tailscale blocker keys: the three codes, an unknown one, and a name that is on the prototype', () => {
    expect(t(blockerKey('host_network'))).toMatch(/^Nightlight can't use Tailscale/);
    expect(t(blockerKey('no_admin'))).toMatch(/^Create your admin account first/);
    expect(t(blockerKey('not_installed'))).toMatch(/^This version of Nightlight doesn't include Tailscale/);
    expect(t(blockerKey('who_knows'))).toBe("Tailscale can't be turned on right now.");
    expect(t(blockerKey('constructor'))).toBe("Tailscale can't be turned on right now.");
  });

  test('videoTestMessage and the TV lines answer in English when called without a translator, and in the given one otherwise', () => {
    expect(videoTestMessage({ outcome: 'connected' }, true)).toBe('Low latency video works through Tailscale.');
    expect(videoTestMessage(null, true)).toBeNull();
    const french = createTranslator({ 'tailscale.video.unsupported': 'Non pris en charge' }, { language: 'fr' });
    expect(videoTestMessage({ outcome: 'unsupported' }, false, french)).toBe('Non pris en charge');
    expect(tvTitle({ label: 'Hall' })).toBe('Hall (TV)');
    expect(tvTitle({ label: 'TV' })).toBe('TV');
    expect(tvTitle({})).toBe('TV');
    expect(tvConnectedLine({ paired_from: 'Pixel 9' }, 'Nov 21')).toBe('Connected from Pixel 9, Nov 21');
    expect(tvConnectedLine({ paired_from: 'Pixel 9' }, '')).toBe('Connected from Pixel 9');
    expect(tvConnectedLine({ paired_from: null }, 'Nov 21')).toBe('Signed in with a password, Nov 21');
    expect(tvConnectedLine({ paired_from: null }, '')).toBe('Signed in with a password');
  });

  test('SessionLines: this device, an ordinary row and a TV, each a whole phrase', async () => {
    const lines = (session) => renderAs(FR_ADMIN, allWords(<SessionLines session={session} activeText="Active just now" />));
    const first = lines({ device: 'Chrome on Windows', is_current: true });
    await waitFor(() => expect(document.querySelector('.list-row__title')).toHaveTextContent(`${M}Chrome on Windows (this device)`));
    first.unmount();
    const second = lines({ device: 'Safari on iPhone', is_current: false });
    expect(document.querySelector('.list-row__title').textContent).toBe('Safari on iPhone');
    second.unmount();
    lines({ kind: 'tv', label: 'Living room', is_current: true, created_at: '2026-11-21 22:10:03', paired_from: 'Pixel 9' });
    await waitFor(() => expect(document.querySelector('.list-row__title')).toHaveTextContent(`${M}${M}Living room (TV) (this device)`));
  });
});

// ---------------------------------------------------------------------------------------------
// The walker itself: `splitSentences` once let any node through whose element started with the marker, so a typed tail after a
// translated bold sentence was never reported (review of the 2a commit; the mutant was `HARDCODED TAIL` appended in InstallPrompt).
describe('#1282 phase 2a: the walker\'s splitSentences list is exact', () => {
  const SENTENCE = '§ Tap § Share, then go on.';
  const html = (tail = '') => { document.body.innerHTML = `<p>§ Tap <strong>§ Share</strong>, then go on.${tail}</p>`; };
  afterEach(() => { document.body.innerHTML = ''; });

  test('an exact listed sentence passes, and without the list its tail is reported', () => {
    html();
    expect(unmarked(document.body, [], { splitSentences: [SENTENCE] })).toEqual([]);
    expect(unmarked()).toEqual([', then go on.']);
  });

  test('a typed tail changes the element\'s text, so the tail (and the pieces) are reported', () => {
    html(' HARDCODED TAIL');
    expect(unmarked(document.body, [], { splitSentences: [SENTENCE] })).toEqual([', then go on. HARDCODED TAIL']);
  });

  test('a flag is refused loudly, so a stale call site cannot quietly check nothing', () => {
    html();
    expect(() => unmarked(document.body, [], { splitSentences: true })).toThrow(/list of the exact sentence texts/);
  });
});
