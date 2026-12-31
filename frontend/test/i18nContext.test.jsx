// The provider that mounts the words layer (src/lib/I18nContext.jsx), issue #1282, translations phase 1a: which language the
// app is in, the words on the first screens, <html lang>, and the two language pickers.
//
// THE ONE INVARIANT: an English user sees exactly what they saw before this existed. The existing NavBar, Settings,
// MoreMenu, AppHeader and appShell tests run UNMODIFIED and render without a provider; the first describe below pins the
// strings themselves, so a typo in en.json shows up as a failing test here and not only as a different screen.
//
// THE CLAIMS, each with the test that fails without it (mutants: scripts/mutants.json, labels "#1282 provider ..."):
//   - no provider: English, one shared translator, nothing re-renders                           "with no provider"
//   - signed in: the person's language beats the household's; an unlisted value falls through   "signed in"
//   - signed out: this device beats the browser beats the household, and never the person's     "signed out"
//   - the words really change through the real provider, a key the stub lacks shows English, a
//     file that fails to load leaves English on screen, a slow load cannot overwrite a newer one "the words"
//   - <html lang> and dir follow the language SHOWN, return to English on sign-out, and are put back on unmount  "html lang"
//   - the two pickers: hidden with one language; the person's saves first and only then changes
//     anything; the household's sends only { language } and is admin-only                        "the pickers"
//
// STUBBED, and why: the real French file is a machine draft that changes, so French, German and a right-to-left stub exist
// here as a stub registry and stub word files passed to the provider. NOT TESTED: a real browser (nothing visible changes in this phase),
// right-to-left layout (only the attribute is checked); the real French file is checked by i18nKeys.test.js.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, act } from '@testing-library/react';
import { renderAs, renderAsAdmin, renderAsCaregiver, ADMIN } from './helpers/render.jsx';
import NavBar from '../src/components/NavBar.jsx';
import Settings from '../src/pages/Settings.jsx';
import Account from '../src/pages/Account.jsx';
import SettingsGeneral from '../src/pages/SettingsGeneral.jsx';
import { I18nProvider, useT, useLanguage } from '../src/lib/I18nContext.jsx';
import { DEVICE_LANGUAGE_KEY } from '../src/lib/i18n.js';
import { api } from '../src/lib/api.js';
import { setupApi } from '../src/lib/setupApi.js';

const ENGLISH_ENTRY = { code: 'en', name: 'English', status: 'complete', dir: 'ltr', pdf: true, maintainer: 'project' };
const FRENCH_ENTRY = { code: 'fr', name: 'Français', status: 'partial', dir: 'ltr', pdf: true, maintainer: 'test' };
const GERMAN_ENTRY = { code: 'de', name: 'Deutsch', status: 'partial', dir: 'ltr', pdf: true, maintainer: 'test' };
const ARABIC_ENTRY = { code: 'ar', name: 'العربية', status: 'partial', dir: 'rtl', pdf: false, maintainer: 'test' };
const REGISTRY = [ENGLISH_ENTRY, FRENCH_ENTRY, GERMAN_ENTRY, ARABIC_ENTRY];

// A stub French that translates SOME keys. 'nav.cameras' is deliberately missing, to prove the fallback to English.
const FRENCH = {
  'nav.live': 'En direct',
  'nav.children': 'Enfants',
  'nav.settings': 'Réglages',
  'settings.title': 'Réglages',
  'settings.hub.accountSub': '{role} · Compte',
  'role.admin': 'administrateur',
  'settings.hub.general.label': 'Général',
};
const GERMAN = { 'nav.live': 'Live (de)', 'nav.children': 'Kinder' };
const ARABIC = { 'nav.live': 'مباشر' };
const WORD_FILES = {
  '../locales/fr.json': async () => ({ default: FRENCH }),
  '../locales/de.json': async () => ({ default: GERMAN }),
  '../locales/ar.json': async () => ({ default: ARABIC }),
};

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
    data,
  };
}

// The provider with the stubs, around a screen.
function wrapped(ui, props = {}) {
  return (
    <I18nProvider registry={REGISTRY} files={WORD_FILES} storage={memoryStorage()} browser={['en']} {...props}>
      {ui}
    </I18nProvider>
  );
}

// Shows what the provider resolved.
function Probe() {
  const { language, chosen } = useLanguage();
  const t = useT();
  return <div><span data-testid="lang">{language}</span><span data-testid="chosen">{String(chosen)}</span><span data-testid="live">{t('nav.live')}</span></div>;
}

const lang = () => screen.getByTestId('lang').textContent;
const root = document.documentElement;

beforeEach(() => root.setAttribute('lang', 'en'));
afterEach(() => { vi.restoreAllMocks(); root.setAttribute('lang', 'en'); root.removeAttribute('dir'); });

function mockHubApi() {
  vi.spyOn(api, 'get').mockImplementation((path) => (String(path).includes('/about') ? Promise.resolve({ version: '1.2.3' }) : Promise.resolve(null)));
  vi.spyOn(setupApi, 'read').mockResolvedValue({ status: 'completed' });
}

describe('#1282 with no provider (every existing screen test renders this way)', () => {
  test('the navigation bar reads exactly as it always has', () => {
    renderAsAdmin(<NavBar />);
    expect([...document.querySelectorAll('.bottom-nav a')].map((a) => a.textContent)).toEqual(['Live', 'Children', 'Cameras', 'Settings']);
  });

  test('the Settings hub reads exactly as it always has, for an admin', async () => {
    mockHubApi();
    renderAsAdmin(<Settings />);
    await screen.findByText('1.2.3'); // the version arrives from /about; the setup row is shown only for an unfinished setup, absent here
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    // The middle dot in "admin · Account" is part of the string: byte-identical.
    expect(screen.getByText('admin · Account')).toBeInTheDocument();
    expect(screen.getByText('Connect a TV')).toBeInTheDocument();
    expect(screen.getByText('Sign in the Nightlight TV app by entering the code on the TV')).toBeInTheDocument();
    for (const [label, description] of [
      ['General', 'App name, timezone and temperature unit'],
      ['Camera and recording', 'Camera controls, recording settings and clip management'],
      ['Users', 'Manage logins and active sessions'],
      ['Integrations', 'Notifications and MQTT'],
      ['Remote access', 'Check how you reach Nightlight from outside your home'],
      ['Logs', 'Camera history and server logs'],
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
      expect(screen.getByText(description)).toBeInTheDocument();
    }
    expect(screen.getByText('About')).toBeInTheDocument();
    expect(screen.getByText('Version, links, disclaimer')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go to Live' })).toBeInTheDocument();
  });

  test('a caregiver sees the caregiver wording, and a role that is neither is shown as it is', async () => {
    mockHubApi();
    const { unmount } = renderAsCaregiver(<Settings />);
    expect(screen.getByText('caregiver · Account')).toBeInTheDocument();
    unmount();
    renderAs({ ...ADMIN, role: 'owner' }, <Settings />);
    expect(screen.getByText('owner · Account')).toBeInTheDocument();
  });

  test('every component gets the SAME translator, so nothing re-renders for it', () => {
    const seen = [];
    function Collect() { seen.push(useT()); return null; }
    renderAsAdmin(<><Collect /><Collect /></>);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(seen[1]);
    expect(seen[0]('nav.live')).toBe('Live');
    // A key nobody wrote shows its name, never a blank.
    expect(seen[0]('no.such.key')).toBe('no.such.key');
  });
});

describe('#1282 signed in: the person beats the household beats English', () => {
  const as = (userLanguage, householdLanguage) => renderAs(
    { ...ADMIN, language: userLanguage }, wrapped(<Probe />), { settings: { language: householdLanguage } },
  );

  test('★ #1282 provider order: the person\'s own language beats the household\'s', async () => {
    as('fr', 'en');
    await waitFor(() => expect(lang()).toBe('fr'));
  });

  test('★ #1282 provider order: the person\'s English beats a French household', async () => {
    as('en', 'fr');
    // Nothing to wait for to prove an ABSENCE: give the (wrongly started) French load a chance to land.
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(lang()).toBe('en');
  });

  test('no choice of their own: the household\'s language', async () => {
    as(null, 'fr');
    await waitFor(() => expect(lang()).toBe('fr'));
  });

  test('a value that is not listed, at either step, falls through to the next', async () => {
    const first = as('xx', 'fr');
    await waitFor(() => expect(lang()).toBe('fr'));
    first.unmount(); // unmounted properly: a provider left mounted would also own <html lang>
    as('xx', 'yy');
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(lang()).toBe('en');
  });
});

describe('#1282 signed out: this device, then the browser, then the household', () => {
  const out = ({ device, browser = ['en'], household = 'en' } = {}) => renderAs(
    null, wrapped(<Probe />, { storage: memoryStorage(device ? { [DEVICE_LANGUAGE_KEY]: device } : {}), browser }), { settings: { language: household } },
  );

  test('★ #1282 signed-out path: the browser\'s language beats the household\'s (it is not the signed-in order)', async () => {
    out({ browser: ['fr-CA', 'en'], household: 'en' });
    await waitFor(() => expect(lang()).toBe('fr'));
  });

  test('this device\'s last choice beats the browser', async () => {
    out({ device: 'de', browser: ['fr'] });
    await waitFor(() => expect(lang()).toBe('de'));
  });

  test('nothing on the device or in the browser that is listed: the household\'s', async () => {
    out({ browser: ['xx'], household: 'fr' });
    await waitFor(() => expect(lang()).toBe('fr'));
  });

  test('★ #1282 signed-out path: a device value that is not on the list is ignored', async () => {
    out({ device: 'zz', browser: ['fr'] });
    await waitFor(() => expect(lang()).toBe('fr'));
  });
});

describe('#1282 the words', () => {
  test('★ #1282 a stub French renders French through the real provider; a key it lacks shows English', async () => {
    renderAs({ ...ADMIN, language: 'fr' }, wrapped(<NavBar />));
    await screen.findByText('En direct');
    expect([...document.querySelectorAll('.bottom-nav a')].map((a) => a.textContent)).toEqual(['En direct', 'Enfants', 'Cameras', 'Réglages']);
  });

  test('the Settings hub in French: the role has its own word and the placeholder is filled', async () => {
    mockHubApi();
    renderAs({ ...ADMIN, language: 'fr' }, wrapped(<Settings />));
    await screen.findByText('administrateur · Compte');
    expect(screen.getByRole('heading', { name: 'Réglages' })).toBeInTheDocument();
    expect(screen.getByText('Général')).toBeInTheDocument();
    // Not translated in the stub: English, not the key and not blank.
    expect(screen.getByText('Manage logins and active sessions')).toBeInTheDocument();
  });

  test('★ #1282 English fallback: a language whose file fails to load leaves English on screen, without throwing', async () => {
    const files = { '../locales/fr.json': () => Promise.reject(new Error('chunk gone')) };
    renderAs({ ...ADMIN, language: 'fr' }, wrapped(<><Probe /><NavBar /></>, { files }));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(lang()).toBe('en'); // the language actually SHOWN, not the one asked for
    expect(screen.getByText('Live', { selector: 'a' })).toBeInTheDocument();
    expect(root.getAttribute('lang')).toBe('en');
  });

  test('a slow load for a language the person has left cannot overwrite the newer one', async () => {
    let releaseFrench;
    const files = {
      '../locales/fr.json': () => new Promise((resolve) => { releaseFrench = () => resolve({ default: FRENCH }); }),
      '../locales/de.json': async () => ({ default: GERMAN }),
    };
    const { rerenderWith } = renderAs({ ...ADMIN, language: 'fr' }, wrapped(<Probe />, { files }));
    rerenderWith({ user: { ...ADMIN, language: 'de' } });
    await waitFor(() => expect(lang()).toBe('de'));
    await act(async () => { releaseFrench(); await new Promise((r) => setTimeout(r, 20)); });
    expect(lang()).toBe('de');
    expect(screen.getByTestId('live').textContent).toBe('Live (de)');
  });

  test('re-rendering the auth and settings contexts does not change the translator or the language list', async () => {
    const seen = [];
    function Collect() { seen.push([useT(), useLanguage()]); return null; }
    const { rerenderWith } = renderAs({ ...ADMIN, language: 'fr' }, wrapped(<Collect />));
    await waitFor(() => expect(seen.at(-1)[1].language).toBe('fr'));
    const [t0, l0] = seen.at(-1);
    const rendersBefore = seen.length;
    // A new context object with the same user and settings: what AuthProvider and SettingsProvider do on every update.
    rerenderWith({ user: { ...ADMIN, language: 'fr' } });
    expect(seen.length).toBe(rendersBefore); // children prop unchanged and values memoised: Collect did not render again
    expect(seen.at(-1)[0]).toBe(t0);
    expect(seen.at(-1)[1]).toBe(l0);
  });
});

describe('#1282 <html lang> and dir', () => {
  test('★ #1282 html lang: the attribute follows the language shown, and returns to English on sign-out', async () => {
    const { rerenderWith } = renderAs({ ...ADMIN, language: 'fr' }, wrapped(<Probe />));
    await waitFor(() => expect(root.getAttribute('lang')).toBe('fr'));
    expect(root.getAttribute('dir')).toBe('ltr');
    rerenderWith({ user: null });
    expect(root.getAttribute('lang')).toBe('en'); // English is derived at render: no frame of French after sign-out
  });

  test('a right-to-left language sets dir="rtl"; going back sets ltr', async () => {
    const { rerenderWith } = renderAs({ ...ADMIN, language: 'ar' }, wrapped(<Probe />));
    await waitFor(() => expect(root.getAttribute('dir')).toBe('rtl'));
    rerenderWith({ user: { ...ADMIN, language: 'en' } });
    expect(root.getAttribute('dir')).toBe('ltr');
  });

  test('unmounting puts the page\'s own lang back (a test must not leak lang="fr")', async () => {
    const { unmount } = renderAs({ ...ADMIN, language: 'fr' }, wrapped(<Probe />));
    await waitFor(() => expect(root.getAttribute('lang')).toBe('fr'));
    unmount();
    expect(root.getAttribute('lang')).toBe('en');
    expect(root.hasAttribute('dir')).toBe(false);
  });
});

describe('#1282 the pickers', () => {
  function mockAccountApi(putImpl) {
    vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(path === '/auth/sessions' ? [] : (path === '/auth/me/mfa' ? { enabled: false, backup_codes_remaining: 0 } : null)));
    return vi.spyOn(api, 'put').mockImplementation(putImpl ?? (async (path, body) => ({ ...ADMIN, language: body.language ?? null })));
  }
  const accountPicker = () => screen.queryByRole('combobox', { name: 'Language' });

  test('★ #1282 pickers: hidden while the registry lists one language (nothing to choose, nothing visible changes)', async () => {
    mockAccountApi();
    const first = renderAs(ADMIN, <I18nProvider registry={[ENGLISH_ENTRY]} storage={memoryStorage()}><Account /></I18nProvider>, { route: '/account' });
    await screen.findByText('Appearance');
    expect(accountPicker()).toBeNull();
    // And with no provider at all.
    first.unmount();
    renderAs(ADMIN, <Account />, { route: '/account' });
    await screen.findByText('Appearance');
    expect(accountPicker()).toBeNull();
  });

  test('with two languages the Account picker lists "Same as the household" and the languages in their own names', async () => {
    mockAccountApi();
    renderAs(ADMIN, wrapped(<Account />), { route: '/account' });
    const select = await screen.findByRole('combobox', { name: 'Language' });
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
      ['', 'Same as the household'], ['en', 'English'], ['fr', 'Français (partial)'], ['de', 'Deutsch (partial)'], ['ar', 'العربية (partial)'],
    ]);
    expect(select.value).toBe('');
  });

  test('★ #1282 picker save: it sends the code, refreshes, remembers it on this device, and only then does the language change', async () => {
    const put = mockAccountApi();
    const storage = memoryStorage();
    const { user, auth } = renderAs(ADMIN, wrapped(<><Account /><Probe /></>, { storage }), { route: '/account' });
    const select = await screen.findByRole('combobox', { name: 'Language' });
    await user.selectOptions(select, 'fr');
    await waitFor(() => expect(lang()).toBe('fr'));
    expect(put).toHaveBeenCalledWith('/auth/me', { language: 'fr' });
    expect(auth.refresh).toHaveBeenCalled();
    expect(storage.data.get(DEVICE_LANGUAGE_KEY)).toBe('fr');
    expect(screen.getByRole('combobox', { name: 'Language' }).value).toBe('fr');
    expect(root.getAttribute('lang')).toBe('fr');
  });

  test('"Same as the household" sends null, forgets this device\'s choice and goes back to the household\'s language', async () => {
    const put = mockAccountApi();
    const storage = memoryStorage({ [DEVICE_LANGUAGE_KEY]: 'fr' });
    const { user } = renderAs({ ...ADMIN, language: 'fr' }, wrapped(<><Account /><Probe /></>, { storage }), { route: '/account', settings: { language: 'en' } });
    const select = await screen.findByRole('combobox', { name: 'Language' });
    await waitFor(() => expect(select.value).toBe('fr'));
    await user.selectOptions(select, '');
    await waitFor(() => expect(put).toHaveBeenCalledWith('/auth/me', { language: null }));
    await waitFor(() => expect(lang()).toBe('en'));
    expect(storage.data.has(DEVICE_LANGUAGE_KEY)).toBe(false);
  });

  test('★ #1282 picker failure: the error is shown and the old language, the device and the page are untouched', async () => {
    mockAccountApi(() => Promise.reject(new Error('That language is not available')));
    const storage = memoryStorage();
    const { user, auth } = renderAs(ADMIN, wrapped(<><Account /><Probe /></>, { storage }), { route: '/account' });
    const select = await screen.findByRole('combobox', { name: 'Language' });
    await user.selectOptions(select, 'fr');
    expect(await screen.findByText('That language is not available')).toBeInTheDocument();
    expect(lang()).toBe('en');
    expect(screen.getByRole('combobox', { name: 'Language' }).value).toBe('');
    expect(storage.data.has(DEVICE_LANGUAGE_KEY)).toBe(false);
    expect(auth.refresh).not.toHaveBeenCalled();
    expect(root.getAttribute('lang')).toBe('en');
  });

  test('a refresh that fails after a successful save does not undo it', async () => {
    mockAccountApi();
    const { user, auth } = renderAs(ADMIN, wrapped(<><Account /><Probe /></>), { route: '/account' });
    auth.refresh.mockRejectedValue(new Error('offline'));
    const select = await screen.findByRole('combobox', { name: 'Language' });
    await user.selectOptions(select, 'fr');
    await waitFor(() => expect(lang()).toBe('fr'));
    expect(screen.queryByText('offline')).toBeNull();
  });

  describe('the household\'s default language (General)', () => {
    const householdPicker = () => screen.queryByRole('combobox', { name: 'Default language' });
    beforeEach(() => { vi.spyOn(api, 'get').mockResolvedValue(null); });

    test('shown to an admin with two languages, hidden with one, hidden for a caregiver', async () => {
      vi.spyOn(api, 'put').mockResolvedValue({});
      const { unmount } = renderAsAdmin(wrapped(<SettingsGeneral />));
      await screen.findByLabelText('App name');
      expect(householdPicker()).not.toBeNull();
      unmount();
      const noProvider = renderAsAdmin(<SettingsGeneral />);
      await screen.findByLabelText('App name');
      expect(householdPicker()).toBeNull();
      noProvider.unmount();
      renderAsCaregiver(wrapped(<SettingsGeneral />));
      await screen.findByLabelText('App name');
      expect(householdPicker()).toBeNull();
    });

    test('★ #1282 household picker: it saves at once with { language } ONLY and is not part of the settings draft', async () => {
      const put = vi.spyOn(api, 'put').mockImplementation(async (path, body) => ({ app_name: 'Nightlight', timezone: 'UTC', temp_unit: 'C', ...body }));
      const { user, settingsValue } = renderAsAdmin(wrapped(<SettingsGeneral />), { settings: { language: 'en', timezone: 'UTC' } });
      await user.selectOptions(await screen.findByRole('combobox', { name: 'Default language' }), 'fr');
      await waitFor(() => expect(put).toHaveBeenCalled());
      expect(put.mock.calls[0]).toEqual(['/settings', { language: 'fr' }]);
      expect(settingsValue.commit).toHaveBeenCalledWith(expect.objectContaining({ language: 'fr' }));
      // No unsaved-changes notice: the picker is not a draft field.
      expect(screen.queryByText(/unsaved/i)).toBeNull();
      // Save changes still sends exactly the three general fields, never the language.
      await user.click(screen.getByRole('button', { name: /Save changes/ }));
      await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
      expect(Object.keys(put.mock.calls[1][1]).sort()).toEqual(['app_name', 'temp_unit', 'timezone']);
    });

    test('a failed save shows the error and the picker keeps the old language', async () => {
      vi.spyOn(api, 'put').mockRejectedValue(new Error('That language is not available'));
      const { user } = renderAsAdmin(wrapped(<SettingsGeneral />), { settings: { language: 'en' } });
      const select = await screen.findByRole('combobox', { name: 'Default language' });
      await user.selectOptions(select, 'fr');
      expect(await screen.findByText('That language is not available')).toBeInTheDocument();
      expect(householdPicker().value).toBe('en');
    });
  });
});
