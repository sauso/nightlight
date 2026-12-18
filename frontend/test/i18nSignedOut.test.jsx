// The signed-out screens behind t() (issue #1282, translations phase 1b): sign-in, "can't reach the server", first-run setup and the
// caregiver invite page, plus the pieces they share (Change server, the photo picker's labels, the setup guide's chrome).
//
// THE ONE INVARIANT: an English install sees exactly what it saw before. That is NOT proved here: it is proved by the existing
// tests (login, firstRun, inviteScreens, setup*, aboutSetup, logo, tailnetHost, settingsRefetchOnLogin) running UNMODIFIED, and
// by i18nKeys.test.js (every key used exists, every key is used). This file proves the OTHER half: that a language other than
// English really reaches these screens, through the real provider, with nobody signed in.
//
// THE CLAIMS, each with the test that fails without it:
//   - nothing on these screens stays hard-coded: every visible text and every aria-label, in every state, reads from the words
//     (a stub language that marks every phrase; a string typed straight into JSX shows up unmarked)       "★ every phrase ..."
//   - a real stub French reaches each screen as a person would read it (sign-in and the code step, both unreachable hints,
//     the welcome and the account form, the invite in each phase)                                        "reads in French ..."
//   - a key the language lacks shows English, never the key or a blank                                       "a phrase the language does not have"
//   - the signed-out order is read by these screens: household only, browser beats household                "the signed-out order"
//   - our own invite messages (busy, limit) are words at the moment they are SHOWN, so a language that finishes loading after
//     the message was set still reaches them (the check runs once; a finished sentence in state would stay English)
//                                                                                                           "re-translates when the language arrives"
//   - splitAround: the bold wraps exactly the value, twice or never or unpaired degrades to plain text, never throws   "splitAround"
//   - the 8-character minimum picks its plural form, and English's one form reads correctly                  "the plural minimum"
//
// STUBBED, and why: only English is registered in production, so French exists here as a stub registry and stub word files
// passed to the provider (as in i18nContext.test.jsx). NOT TESTED: a real browser or device, the French draft itself (no fr.json
// ships), right-to-left layout, the server's own error text (it stays English until phase 4).
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, act, fireEvent } from '@testing-library/react';
import { Routes, Route } from 'react-router-dom';
import { renderAs, ADMIN } from './helpers/render.jsx';
import Login from '../src/pages/Login.jsx';
import AcceptInvite from '../src/pages/AcceptInvite.jsx';
import FirstRun from '../src/components/FirstRun.jsx';
import ServerUnreachable from '../src/components/ServerUnreachable.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { DEVICE_LANGUAGE_KEY, createTranslator, splitAround, stripMarker, MARKER, ENGLISH } from '../src/lib/i18n.js';
import { api } from '../src/lib/api.js';
import * as imageResize from '../src/lib/imageResize.js';
import { clearInviteToken } from '../src/lib/inviteToken.js';

const ENGLISH_ENTRY = { code: 'en', name: 'English', status: 'complete', dir: 'ltr', pdf: true, maintainer: 'project' };
const FRENCH_ENTRY = { code: 'fr', name: 'Français', status: 'partial', dir: 'ltr', pdf: true, maintainer: 'test' };
const REGISTRY = [ENGLISH_ENTRY, FRENCH_ENTRY];

// A stub French that translates SOME of the keys these screens use. Deliberately missing: 'login.backupCodeHint' and
// 'unreachable.trying', to prove the fallback to English.
const FRENCH = {
  'login.tagline': 'Connectez-vous pour veiller sur la chambre.',
  'login.username': "Nom d'utilisateur",
  'login.password': 'Mot de passe',
  'login.signIn': 'Se connecter',
  'login.mfaPrompt': 'Saisissez le code à 6 chiffres de votre application.',
  'login.verificationCode': 'Code de vérification',
  'login.verify': 'Vérifier',
  'login.back': 'Retour',
  'login.demoOpening': 'Ouverture de la démo en lecture seule…',
  'login.demoFailed': 'La démo en lecture seule n’a pas pu s’ouvrir.',
  'login.tryAgain': 'Réessayer',
  'unreachable.cantReach': 'Impossible de joindre {appName}. Nouvelle tentative…',
  'unreachable.hintTailscale': 'Vérifiez que Tailscale est activé (fr).',
  'unreachable.hintHome': 'Vérifiez que le serveur tourne et que vous êtes sur le réseau de la maison (fr).',
  'unreachable.tryAgain': 'Réessayer',
  'setup.title.welcome': 'Bienvenue dans Nightlight',
  'setup.subtitle.welcome': 'Votre babyphone, à votre façon.',
  'setup.title.account': 'Créez votre compte',
  'setup.stepOf': 'Étape {position} sur {total}',
  'setup.back': 'Retour',
  'firstRun.getStarted': 'Commencer',
  'firstRun.checklist.child': 'Ajouter votre enfant',
  'firstRun.firstName': 'Prénom',
  'firstRun.createAdmin': 'Créer le compte administrateur',
  'firstRun.passwordHelp': { one: 'Au moins {count} caractère.', many: 'Au moins {count} de caractères.', other: 'Au moins {count} caractères.' },
  'firstRun.passwordTooShort': { one: 'Le mot de passe doit avoir {count} caractère', many: 'Le mot de passe doit avoir {count} de caractères', other: 'Le mot de passe doit avoir au moins {count} caractères' },
  'invite.checking': 'Vérification de votre invitation…',
  'invite.invalid': 'Cette invitation n’est plus valable.',
  'invite.welcomeNamed': 'Bienvenue, {name}. Choisissez un mot de passe.',
  'invite.usernameLine': 'Votre identifiant : {username} (à retenir)',
  'invite.choosePassword': 'Choisissez un mot de passe',
  'invite.alreadySignedIn': 'Vous êtes déjà connecté en tant que {name}.',
  'invite.goToApp': 'Aller à Nightlight',
  'invite.limit': 'Trop de tentatives. Patientez quelques minutes.',
  'invite.busy': 'Un instant. Si vous venez de choisir un mot de passe, connectez-vous.',
  'invite.goToSignIn': 'Aller à la connexion',
};
const files = (words = FRENCH) => ({ '../locales/fr.json': async () => ({ default: words }) });

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); }, removeItem: (k) => { data.delete(k); } };
}

// The provider with the stubs, around a screen. Default: this device chose French, nobody is signed in.
function wrapped(ui, props = {}) {
  return (
    <I18nProvider registry={REGISTRY} files={files()} storage={memoryStorage({ [DEVICE_LANGUAGE_KEY]: 'fr' })} browser={['en']} {...props}>
      {ui}
    </I18nProvider>
  );
}

const refused = (status, message) => Object.assign(new Error(message), { status });
const TOKEN = 't0k3n-'.padEnd(43, 'Qz_x');

beforeEach(() => { clearInviteToken(); sessionStorage.clear(); localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); clearInviteToken(); sessionStorage.clear(); localStorage.clear(); delete window.Capacitor; });

function native() {
  window.Capacitor = { isNativePlatform: () => true, Plugins: { ServerConfig: { clear: vi.fn().mockResolvedValue(), restart: vi.fn().mockResolvedValue() } } };
}

// ---------------------------------------------------------------------------------------------
// "Every phrase": a language whose every phrase for these screens is the English one behind a marker. Anything that reaches the
// screen WITHOUT the marker did not come from the words: a string typed into JSX, a concatenated piece, a hard-coded label.
// The marker is also what makes a half-translated sentence ("Welcome, Robin." + a plain tail) show up.
const AREAS = /^(login|unreachable|firstRun|invite|setup|changeServer|avatar)\./;
const MARKED = '§ ';
const markedWords = Object.fromEntries(Object.entries(ENGLISH).filter(([key]) => AREAS.test(key)).map(([key, value]) => [
  key,
  typeof value === 'string'
    ? MARKED + value
    : { one: MARKED + value.one, many: MARKED + value.other, other: MARKED + value.other },
]));
// What is allowed to be unmarked: the app's own name (data from settings, and the wordmark: a brand), a person's name or
// username (data), the avatar's initial (the stand-in name 'You' only feeds aria-hidden initials, left alone on purpose), and
// text that came from the server (not translated until phase 4: its own tests say so).
const DATA = new Set(['Nightlight', 'robin', 'boom', 'Nacho', 'Y']);

function unmarked(container = document.body) {
  const found = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent.trim();
    if (text && !text.startsWith(MARKED.trim()) && !DATA.has(text)) found.push(text);
  }
  for (const el of container.querySelectorAll('[aria-label]')) {
    const label = el.getAttribute('aria-label');
    if (!label.startsWith(MARKED.trim()) && !DATA.has(label)) found.push(`aria-label: ${label}`);
  }
  return found;
}

const allWords = (ui, props = {}) => wrapped(ui, { files: files(markedWords), ...props });

describe('#1282 phase 1b: ★ every phrase on the signed-out screens comes from the words', () => {
  test('sign-in, the code step, and the demo cards', async () => {
    native();
    vi.spyOn(api, 'get').mockResolvedValue({ needsSetup: false });
    vi.spyOn(api, 'post').mockResolvedValue({ mfaRequired: true, mfaToken: 'm' });
    const { user } = renderAs(null, allWords(<Login />), { route: '/login' });
    await screen.findByText(`${MARKED}Sign in to watch over the nursery.`);
    expect(unmarked()).toEqual([]);
    expect(screen.getByRole('button', { name: `${MARKED}Change server` })).toBeInTheDocument();
    await user.type(screen.getByLabelText(`${MARKED}Username`), 'robin');
    await user.type(screen.getByLabelText(`${MARKED}Password`), 'secret-secret');
    await user.click(screen.getByRole('button', { name: `${MARKED}Sign in` }));
    await screen.findByText(`${MARKED}Enter the 6-digit code from your authenticator app.`);
    expect(unmarked()).toEqual([]);
    expect(screen.getByText(`${MARKED}Lost your authenticator? Enter one of your backup codes instead.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${MARKED}Verify` })).toBeInTheDocument();
  });

  test('"Please wait…", "Verifying…" and the demo failure line, which only show while busy or after a failure', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ needsSetup: false });
    let release;
    vi.spyOn(api, 'post').mockImplementation((path) => (path === '/auth/login'
      ? new Promise((resolve) => { release = () => resolve({ mfaRequired: true, mfaToken: 'm' }); })
      : new Promise(() => {})));
    const first = renderAs(null, allWords(<Login />), { route: '/login' });
    await first.user.type(await screen.findByLabelText(`${MARKED}Username`), 'robin');
    await first.user.type(screen.getByLabelText(`${MARKED}Password`), 'secret-secret');
    await first.user.click(screen.getByRole('button', { name: `${MARKED}Sign in` }));
    expect(await screen.findByRole('button', { name: `${MARKED}Please wait…` })).toBeInTheDocument();
    expect(unmarked()).toEqual([]);
    await act(async () => { release(); });
    // The code step's own busy label: the second request never answers.
    await first.user.type(await screen.findByLabelText(`${MARKED}Verification code`), '123456');
    await first.user.click(screen.getByRole('button', { name: `${MARKED}Verify` }));
    expect(await screen.findByRole('button', { name: `${MARKED}Verifying…` })).toBeInTheDocument();
    expect(unmarked()).toEqual([]);
    first.unmount();

    // The demo: opening while the guest sign-in is out, then the failure and its retry.
    vi.restoreAllMocks();
    vi.spyOn(api, 'get').mockResolvedValue({ demo: true });
    vi.spyOn(api, 'post').mockRejectedValue(new Error('boom'));
    renderAs(null, allWords(<Login />), { route: '/login' });
    await screen.findByText(`${MARKED}The read-only demo could not be opened.`);
    expect(screen.getByRole('button', { name: `${MARKED}Try again` })).toBeInTheDocument();
    expect(unmarked()).toEqual([]);
  });

  test('the demo\'s opening line (shown while the guest sign-in is out)', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ demo: true });
    vi.spyOn(api, 'post').mockImplementation(() => new Promise(() => {}));
    renderAs(null, allWords(<Login />), { route: '/login' });
    await screen.findByText(`${MARKED}Opening the read-only demo…`);
    expect(unmarked()).toEqual([]);
  });

  test('"Can\'t reach the server", both hints, and the button while it retries', async () => {
    native();
    const one = renderAs(null, allWords(<ServerUnreachable onRetry={() => {}} retrying={false} hostname="nursery.example.ts.net" />));
    expect(await screen.findByText(`${MARKED}Check that Tailscale is switched on for this device and that the server is running. This page retries by itself.`)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(`${MARKED}Can't reach Nightlight. Trying again…`);
    expect(unmarked()).toEqual([]);
    one.unmount();
    renderAs(null, allWords(<ServerUnreachable onRetry={() => {}} retrying hostname="192.168.1.20" />));
    expect(await screen.findByText(`${MARKED}Check that the server is running and this device is on the home network. This page retries by itself.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${MARKED}Trying…` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${MARKED}Change server` })).toBeInTheDocument();
    expect(unmarked()).toEqual([]);
  });

  test('first-run setup: the welcome screen, the account form, the photo labels, the short-password message', async () => {
    vi.spyOn(imageResize, 'fileToAvatarDataUrl').mockResolvedValue('data:image/png;base64,AAAA');
    vi.spyOn(api, 'post').mockResolvedValue({});
    const { user, container } = renderAs(null, allWords(<FirstRun />));
    expect(await screen.findByRole('heading', { name: `${MARKED}Welcome to Nightlight` })).toBeInTheDocument();
    expect(screen.getByText(`${MARKED}Your baby monitor, your way.`)).toBeInTheDocument();
    expect(unmarked()).toEqual([]);
    await user.click(screen.getByRole('button', { name: `${MARKED}Get started` }));
    await screen.findByLabelText(`${MARKED}First name`);
    expect(screen.getByText(`${MARKED}Step 1 of 7`)).toBeInTheDocument();
    expect(screen.getByText(`${MARKED}At least 8 characters.`)).toBeInTheDocument();
    expect(unmarked()).toEqual([]);
    // A photo: the Remove button and the "Change photo" label only exist once one is chosen.
    const file = new File(['x'], 'p.png', { type: 'image/png' });
    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } });
    expect(await screen.findByRole('button', { name: `${MARKED}Remove` })).toBeInTheDocument();
    expect(unmarked()).toEqual([]);
    // The client-side minimum (the form's own minLength is bypassed on purpose: the check is repeated in the code).
    await user.type(screen.getByLabelText(`${MARKED}Password`), 'short');
    fireEvent.submit(container.querySelector('#first-run-form'));
    expect(await screen.findByRole('alert')).toHaveTextContent(`${MARKED}Password must be at least 8 characters`);
    expect(unmarked()).toEqual([]);
  });

  test('the invite page, in every phase', async () => {
    const page = (user, route, opts = {}) => renderAs(user, allWords(
      <Routes><Route path="/invite/:token?" element={<AcceptInvite />} /><Route path="/login" element={<div>x</div>} /></Routes>,
    ), { route, ...opts });

    // checking
    vi.spyOn(api, 'post').mockImplementation(() => new Promise(() => {}));
    let view = page(null, `/invite/${TOKEN}`);
    await screen.findByText(`${MARKED}Checking your invite…`);
    expect(unmarked()).toEqual([]);
    view.unmount();

    // invalid (no token anywhere)
    clearInviteToken();
    view = page(null, '/invite');
    await screen.findByText(new RegExp(`^${MARKED}This invite isn.t valid any more`));
    expect(screen.getByRole('alert')).toHaveTextContent('This invite isn’t valid any more.');
    expect(unmarked()).toEqual([]);
    view.unmount();

    // failed: our own limit message, and a message that came from the server
    vi.restoreAllMocks();
    vi.spyOn(api, 'post').mockRejectedValue(refused(429, 'ignored'));
    view = page(null, `/invite/${TOKEN}`);
    await screen.findByText(`${MARKED}Too many attempts. Please wait a few minutes and try again.`);
    expect(unmarked()).toEqual([]);
    view.unmount();
    clearInviteToken();
    vi.restoreAllMocks();
    vi.spyOn(api, 'post').mockRejectedValue(refused(500, 'boom'));
    view = page(null, `/invite/${TOKEN}`);
    await screen.findByText('boom');
    expect(unmarked()).toEqual([]);
    view.unmount();

    // ready: welcome by name, the bold username, the password help, the short and mismatch messages, the busy label, our own
    // busy message with its link, then "signing you in".
    clearInviteToken();
    vi.restoreAllMocks();
    vi.spyOn(api, 'post').mockImplementation((path) => (path === '/auth/invite/check'
      ? Promise.resolve({ first_name: 'Robin', username: 'robin', app_name: 'Nightlight' })
      : Promise.reject(refused(409, 'ignored'))));
    view = page(null, `/invite/${TOKEN}`);
    await screen.findByText(`${MARKED}Welcome, Robin. Choose a password to finish setting up your account.`);
    expect(screen.getByText(`${MARKED}Your username is`, { exact: false })).toBeInTheDocument();
    expect(screen.getByText(`${MARKED}At least 8 characters.`)).toBeInTheDocument();
    await view.user.type(screen.getByLabelText(`${MARKED}Choose a password`), 'abc');
    expect(await screen.findByText(`${MARKED}Use at least 8 characters.`)).toBeInTheDocument();
    await view.user.clear(screen.getByLabelText(`${MARKED}Choose a password`));
    await view.user.type(screen.getByLabelText(`${MARKED}Choose a password`), 'long-enough-1');
    await view.user.type(screen.getByLabelText(`${MARKED}Confirm password`), 'different-1');
    expect(await screen.findByText(`${MARKED}The two passwords do not match.`)).toBeInTheDocument();
    expect(unmarked()).toEqual([]);
    await view.user.clear(screen.getByLabelText(`${MARKED}Confirm password`));
    await view.user.type(screen.getByLabelText(`${MARKED}Confirm password`), 'long-enough-1');
    await view.user.click(screen.getByRole('button', { name: `${MARKED}Set password and sign in` }));
    expect(await screen.findByText(new RegExp(`^${MARKED}Just a moment\\.`))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: `${MARKED}Go to sign in` })).toBeInTheDocument();
    expect(unmarked()).toEqual([]);
    view.unmount();

    // pending ("Please wait…"), signing in, and claimed (the password is set but the automatic sign-in failed)
    clearInviteToken();
    vi.restoreAllMocks();
    let answer;
    vi.spyOn(api, 'post').mockImplementation((path) => (path === '/auth/invite/check'
      ? Promise.resolve({ first_name: '', username: 'robin', app_name: 'Nightlight' })
      : new Promise((resolve) => { answer = resolve; })));
    view = page(null, `/invite/${TOKEN}`);
    await screen.findByText(`${MARKED}Welcome. Choose a password to finish setting up your account.`);
    await view.user.type(screen.getByLabelText(`${MARKED}Choose a password`), 'long-enough-1');
    await view.user.type(screen.getByLabelText(`${MARKED}Confirm password`), 'long-enough-1');
    await view.user.click(screen.getByRole('button', { name: `${MARKED}Set password and sign in` }));
    expect(await screen.findByRole('button', { name: `${MARKED}Please wait…` })).toBeInTheDocument();
    expect(unmarked()).toEqual([]);
    view.auth.login.mockReturnValue(new Promise(() => {}));
    await act(async () => { answer({ token: 'jwt', user: { id: 'u', username: 'robin' } }); });
    await screen.findByText(`${MARKED}Signing you in…`);
    expect(unmarked()).toEqual([]);
    view.unmount();

    clearInviteToken();
    vi.restoreAllMocks();
    vi.spyOn(api, 'post').mockImplementation((path) => (path === '/auth/invite/check'
      ? Promise.resolve({ first_name: 'Robin', username: 'robin', app_name: 'Nightlight' })
      : Promise.resolve({ token: 'jwt', user: { id: 'u', username: 'robin' } })));
    view = page(null, `/invite/${TOKEN}`);
    view.auth.login.mockRejectedValue(new Error('network'));
    await view.user.type(await screen.findByLabelText(`${MARKED}Choose a password`), 'long-enough-1');
    await view.user.type(screen.getByLabelText(`${MARKED}Confirm password`), 'long-enough-1');
    await view.user.click(screen.getByRole('button', { name: `${MARKED}Set password and sign in` }));
    await screen.findByText(`${MARKED}Your password is set. Sign in with your username and the password you just chose.`);
    expect(unmarked()).toEqual([]);
    view.unmount();

    // already signed in
    clearInviteToken();
    vi.restoreAllMocks();
    vi.spyOn(api, 'post').mockImplementation(() => new Promise(() => {}));
    page({ ...ADMIN, language: 'fr' }, `/invite/${TOKEN}`);
    await screen.findByText(`${MARKED}You are already signed in as Nacho. Opening an invite replaces nothing: sign out first if this link is for someone else.`);
    expect(screen.getByRole('button', { name: `${MARKED}Sign out` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${MARKED}Go to Nightlight` })).toBeInTheDocument();
    expect(unmarked()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 1b: a real stub French reads through the real provider, signed out', () => {
  test('reads in French on sign-in and on the code step; a phrase the language does not have shows English', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ needsSetup: false });
    vi.spyOn(api, 'post').mockResolvedValue({ mfaRequired: true, mfaToken: 'm' });
    const { user } = renderAs(null, wrapped(<Login />), { route: '/login' });
    expect(await screen.findByText('Connectez-vous pour veiller sur la chambre.')).toBeInTheDocument();
    await waitFor(() => expect(document.documentElement.lang).toBe('fr'));
    await user.type(screen.getByLabelText("Nom d'utilisateur"), 'robin');
    await user.type(screen.getByLabelText('Mot de passe'), 'secret-secret');
    await user.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByText('Saisissez le code à 6 chiffres de votre application.')).toBeInTheDocument();
    expect(screen.getByLabelText('Code de vérification')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Vérifier' })).toBeInTheDocument();
    // 'login.backupCodeHint' is not in the stub: English, not the key and not blank.
    expect(screen.getByText('Lost your authenticator? Enter one of your backup codes instead.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retour' }));
    expect(await screen.findByText('Connectez-vous pour veiller sur la chambre.')).toBeInTheDocument();
  });

  test('the demo\'s two cards', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ demo: true });
    vi.spyOn(api, 'post').mockRejectedValue(new Error('boom'));
    renderAs(null, wrapped(<Login />), { route: '/login' });
    expect(await screen.findByText('La démo en lecture seule n’a pas pu s’ouvrir.')).toBeInTheDocument();
    expect(screen.getByText('boom')).toBeInTheDocument(); // the server's own text is not translated
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
  });

  test('"Can\'t reach the server": the app name goes into the sentence, and each hint is chosen by the address', async () => {
    const one = renderAs(null, wrapped(<ServerUnreachable onRetry={() => {}} retrying={false} hostname="nursery.example.ts.net" />), { settings: { app_name: 'Baby Watch' } });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Impossible de joindre Baby Watch. Nouvelle tentative…'));
    expect(screen.getByText('Vérifiez que Tailscale est activé (fr).')).toBeInTheDocument();
    expect(screen.queryByText(/réseau de la maison/)).toBeNull();
    one.unmount();
    renderAs(null, wrapped(<ServerUnreachable onRetry={() => {}} retrying hostname="192.168.1.20" />));
    expect(await screen.findByText(/réseau de la maison \(fr\)/)).toBeInTheDocument();
    expect(screen.queryByText(/Tailscale/)).toBeNull();
    // 'unreachable.trying' is not in the stub: the retry button's busy label shows English.
    expect(screen.getByRole('button', { name: 'Trying…' })).toBeInTheDocument();
  });

  test('first-run: the welcome screen, then the account form with the plural minimum', async () => {
    const { user, container } = renderAs(null, wrapped(<FirstRun />));
    expect(await screen.findByRole('heading', { name: 'Bienvenue dans Nightlight' })).toBeInTheDocument();
    expect(screen.getByText('Votre babyphone, à votre façon.')).toBeInTheDocument();
    expect(screen.getByText('Ajouter votre enfant')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Commencer' }));
    expect(await screen.findByLabelText('Prénom')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Créez votre compte' })).toBeInTheDocument();
    expect(screen.getByText('Étape 1 sur 7')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-label', 'Étape 1 sur 7');
    expect(screen.getByRole('button', { name: 'Créer le compte administrateur' })).toBeInTheDocument();
    expect(screen.getByText('Au moins 8 caractères.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Password'), 'abc'); // 'firstRun.password' is not in the stub: English
    fireEvent.submit(container.querySelector('#first-run-form'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Le mot de passe doit avoir au moins 8 caractères');
  });

  test('the invite page: invalid, ready with the bold username, and already signed in', async () => {
    const page = (user, route) => renderAs(user, wrapped(
      <Routes><Route path="/invite/:token?" element={<AcceptInvite />} /></Routes>,
    ), { route });
    clearInviteToken();
    let view = page(null, '/invite');
    expect(await screen.findByRole('alert')).toHaveTextContent('Cette invitation n’est plus valable.');
    expect(screen.getByRole('link', { name: 'Aller à la connexion' })).toBeInTheDocument();
    view.unmount();

    vi.spyOn(api, 'post').mockResolvedValue({ first_name: 'Robin', username: 'robin', app_name: 'Nightlight' });
    view = page(null, `/invite/${TOKEN}`);
    expect(await screen.findByText('Bienvenue, Robin. Choisissez un mot de passe.')).toBeInTheDocument();
    // The translator's word order is kept, and the bold wraps exactly the username.
    const strong = screen.getByText('robin', { selector: 'strong' });
    expect(strong.parentElement).toHaveTextContent('Votre identifiant : robin (à retenir)');
    expect(strong.parentElement.querySelectorAll('strong')).toHaveLength(1);
    expect(screen.getByLabelText('Choisissez un mot de passe')).toBeInTheDocument();
    view.unmount();

    clearInviteToken();
    // Signed in, the person's own language applies (the device language is for the signed-out screens).
    page({ ...ADMIN, language: 'fr' }, `/invite/${TOKEN}`);
    expect(await screen.findByText('Vous êtes déjà connecté en tant que Nacho.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Aller à Nightlight' })).toBeInTheDocument();
  });

  test('a translation that drops {username} still shows the sentence, without bold, and nothing throws', async () => {
    const words = { ...FRENCH, 'invite.usernameLine': 'Votre identifiant vous a été donné' };
    vi.spyOn(api, 'post').mockResolvedValue({ first_name: 'Robin', username: 'robin', app_name: 'Nightlight' });
    const { container } = renderAs(null, wrapped(
      <Routes><Route path="/invite/:token?" element={<AcceptInvite />} /></Routes>, { files: files(words) },
    ), { route: `/invite/${TOKEN}` });
    expect(await screen.findByText('Votre identifiant vous a été donné')).toBeInTheDocument();
    expect(container.querySelector('strong')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 1b: the signed-out order has a visible reader', () => {
  const unreachable = (props, settings) => renderAs(null, wrapped(<ServerUnreachable onRetry={() => {}} retrying={false} hostname="192.168.1.20" />, props), { settings });

  test('★ no device choice and no browser language: the household\'s language (browser={[]}, never a stubbed navigator)', async () => {
    unreachable({ storage: memoryStorage(), browser: [] }, { language: 'fr' });
    expect(await screen.findByText(/Impossible de joindre/)).toBeInTheDocument();
  });

  test('★ the browser\'s language beats the household\'s', async () => {
    unreachable({ storage: memoryStorage(), browser: ['fr'] }, { language: 'en' });
    expect(await screen.findByText(/Impossible de joindre/)).toBeInTheDocument();
  });

  test('the household\'s English stays English when nothing else is chosen', async () => {
    unreachable({ storage: memoryStorage(), browser: [] }, { language: 'en' });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.getByRole('status')).toHaveTextContent("Can't reach Nightlight. Trying again…");
  });

  // Found in the review of PR #1303: ServerUnreachable passes `settings.app_name ?? ''`. Without the `?? ''` a server that sent no
  // app name would print the literal "{appName}" (the translator leaves an unknown placeholder as written), where the JSX it
  // replaced printed nothing. Nothing else covered that guard.
  test('a server that sent no app name never prints the placeholder itself', async () => {
    unreachable({ storage: memoryStorage(), browser: [] }, { language: 'en', app_name: undefined });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.getByRole('status')).not.toHaveTextContent('{appName}');
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 1b: our own invite messages re-translate when the language arrives', () => {
  // The invite check runs ONCE and a refused submit sets its message once; both can happen before a slow language file lands.
  // The stub file waits on `gate`, so the message is set first in English and the words arrive after.
  function gated() {
    let open;
    const gate = new Promise((resolve) => { open = resolve; });
    return { open, files: { '../locales/fr.json': async () => { await gate; return { default: FRENCH }; } } };
  }
  const page = (g) => renderAs(null, wrapped(
    <Routes><Route path="/invite/:token?" element={<AcceptInvite />} /></Routes>, { files: g.files },
  ), { route: `/invite/${TOKEN}` });

  test('★ the "too many attempts" line on the failed check', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(refused(429, 'ignored'));
    const g = gated();
    page(g);
    expect(await screen.findByText('Too many attempts. Please wait a few minutes and try again.')).toBeInTheDocument();
    await act(async () => { g.open(); });
    expect(await screen.findByText('Trop de tentatives. Patientez quelques minutes.')).toBeInTheDocument();
  });

  test('★ the "just a moment" line on a refused submit, with its link', async () => {
    vi.spyOn(api, 'post').mockImplementation((path) => (path === '/auth/invite/check'
      ? Promise.resolve({ first_name: 'Robin', username: 'robin', app_name: 'Nightlight' })
      : Promise.reject(refused(409, 'ignored'))));
    const g = gated();
    const { user } = page(g);
    await user.type(await screen.findByLabelText('Choose a password'), 'long-enough-1');
    await user.type(screen.getByLabelText('Confirm password'), 'long-enough-1');
    await user.click(screen.getByRole('button', { name: 'Set password and sign in' }));
    expect(await screen.findByText(/^Just a moment\./)).toBeInTheDocument();
    await act(async () => { g.open(); });
    expect(await screen.findByText(/^Un instant\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Aller à la connexion' })).toBeInTheDocument();
  });

  test('★ first-run\'s "password too short" line, set before the language arrived', async () => {
    const g = gated();
    const { user, container } = renderAs(null, wrapped(<FirstRun />, { files: g.files }));
    await user.click(await screen.findByRole('button', { name: 'Get started' }));
    await screen.findByLabelText('First name');
    fireEvent.submit(container.querySelector('#first-run-form'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Password must be at least 8 characters');
    await act(async () => { g.open(); });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Le mot de passe doit avoir au moins 8 caractères'));
  });

  test('text that came from the server is shown as it is, in any language', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(refused(500, 'The server said this'));
    const g = gated();
    page(g);
    expect(await screen.findByText('The server said this')).toBeInTheDocument();
    await act(async () => { g.open(); });
    await waitFor(() => expect(document.documentElement.lang).toBe('fr'));
    expect(screen.getByText('The server said this')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 1b: splitAround', () => {
  const wrap = (value) => `${MARKER}${value}${MARKER}`;

  test('one value: the middle is marked, exactly the value, wherever the translator put it', () => {
    expect(splitAround(`Your username is ${wrap('sam')}`)).toEqual([
      { text: 'Your username is ', marked: false }, { text: 'sam', marked: true }, { text: '', marked: false },
    ]);
    expect(splitAround(`${wrap('sam')} est votre identifiant`)).toEqual([
      { text: '', marked: false }, { text: 'sam', marked: true }, { text: ' est votre identifiant', marked: false },
    ]);
  });

  test('a value shown twice marks both, each between its own pair', () => {
    expect(splitAround(`${wrap('a')} and ${wrap('b')}`).filter((p) => p.marked).map((p) => p.text)).toEqual(['a', 'b']);
    expect(splitAround(`${wrap('a')} and ${wrap('b')}`).map((p) => p.text)).toEqual(['', 'a', ' and ', 'b', '']);
  });

  test('no marker (a translation that dropped {username}): the whole sentence, nothing marked, no throw', () => {
    expect(splitAround('Votre identifiant')).toEqual([{ text: 'Votre identifiant', marked: false }]);
    expect(splitAround('')).toEqual([{ text: '', marked: false }]);
    expect(splitAround(undefined)).toEqual([{ text: '', marked: false }]);
  });

  test('an unpaired marker: nothing is marked and the marker is not shown', () => {
    expect(splitAround(`Your username is ${MARKER}sam`)).toEqual([{ text: 'Your username is sam', marked: false }]);
    expect(splitAround(`${wrap('a')} ${MARKER}b`).some((p) => p.marked)).toBe(false);
  });

  test('a value that holds the marker itself cannot shift the cut (stripMarker)', () => {
    expect(stripMarker(`sa${MARKER}m`)).toBe('sam');
    expect(stripMarker(undefined)).toBe('');
    expect(splitAround(`Hi ${wrap(stripMarker(`sa${MARKER}m`))}`).filter((p) => p.marked).map((p) => p.text)).toEqual(['sam']);
  });

  test('the whole path: the translator\'s sentence, with the real interpolation, keeps `$` and braces in a value as typed', () => {
    const t = createTranslator({ 'k.line': 'Mon identifiant : {username}' }, { language: 'fr' });
    const parts = splitAround(t('k.line', { username: wrap('a$&{x}') }));
    expect(parts.filter((p) => p.marked).map((p) => p.text)).toEqual(['a$&{x}']);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 1b: the plural minimum', () => {
  test('English: the "other" form reads as it always did, and the "one" form reads correctly for a minimum of 1', () => {
    const t = createTranslator(ENGLISH);
    for (const key of ['firstRun.passwordHelp', 'invite.passwordHelp']) {
      expect(t(key, { count: 8 })).toBe('At least 8 characters.');
      expect(t(key, { count: 1 })).toBe('At least 1 character.');
    }
    expect(t('firstRun.passwordTooShort', { count: 8 })).toBe('Password must be at least 8 characters');
    expect(t('firstRun.passwordTooShort', { count: 1 })).toBe('Password must be at least 1 character');
    expect(t('invite.passwordShort', { count: 8 })).toBe('Use at least 8 characters.');
    expect(t('invite.passwordShort', { count: 1 })).toBe('Use at least 1 character.');
  });

  test('a stub French picks ITS forms for the same count (Intl.PluralRules), and falls back to English\'s form when it lacks one', () => {
    const t = createTranslator(FRENCH, { language: 'fr' });
    expect(t('firstRun.passwordHelp', { count: 8 })).toBe('Au moins 8 caractères.');
    expect(t('firstRun.passwordHelp', { count: 1 })).toBe('Au moins 1 caractère.');
    const noOther = createTranslator({ 'firstRun.passwordHelp': { one: 'Au moins {count} caractère.' } }, { language: 'fr' });
    expect(noOther('firstRun.passwordHelp', { count: 8 })).toBe('At least 8 characters.');
  });
});
