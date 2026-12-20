// Translations phase 4 (issue #1282): a server error is shown in the app's language (lib/errorText.js, wired in api.js and I18nContext.jsx).
//
// THE CLAIMS, each held by a test below that fails without it:
//   - an answer with a code the language has a phrase for reads in that language, with the answer's params ("the real provider",
//     "the phrase with params");
//   - `key` wins over `code` (a legacy code several messages share) ("key wins");
//   - EVERYTHING else reads as the server's own text, untouched: English, an answer with no code (an older server or a route not
//     converted yet), a code the language has no phrase for, an unknown code, a hostile body, and no provider at all ("falls back");
//   - the translator is handed over when a language loads and taken away when the provider goes ("cleans up");
//   - the demo-mode refusal shows the browser's own calm copy, ahead of any lookup: since phase 4e in the app's language
//     (`demo.readOnlyCalm`), still recognised by the server's English `error` (so an older server, with no code, gets it too), and
//     the English copy for English, no provider or a language without the phrase ("the demo-mode refusal"; demoMode.test.jsx pins
//     the English text).
// NOT TESTED: every screen that shows `err.message` (about 145): they are not edited, and one rendered path proves the seam.
import { describe, test, expect, vi, afterEach } from 'vitest';
import { waitFor, screen, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import { renderAs, ADMIN } from './helpers/render.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { DEVICE_LANGUAGE_KEY } from '../src/lib/i18n.js';
import { api } from '../src/lib/api.js';
import { setErrorLanguage, serverErrorText, demoReadOnlyText } from '../src/lib/errorText.js';
import FR from '../src/locales/fr.json';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; setErrorLanguage(null, null); vi.restoreAllMocks(); });

const NB = ' ';
const answerWith = (status, body) => {
  globalThis.fetch = vi.fn(async () => ({ ok: false, status, text: async () => JSON.stringify(body) }));
};

function provider(language) {
  const data = new Map(language ? [[DEVICE_LANGUAGE_KEY, language]] : []);
  const storage = { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
  return ({ children }) => <I18nProvider storage={storage} browser={[language || 'en-US']}>{children}</I18nProvider>;
}

// A button that makes the request and shows what the Error said.
function Probe() {
  const [shown, setShown] = useState('');
  return (
    <div>
      <button type="button" onClick={() => api.put('/x', {}).then(() => setShown('ok'), (e) => setShown(`${e.status}|${e.message}`))}>go</button>
      <output>{shown}</output>
    </div>
  );
}

async function ask(language, status, body) {
  const Wrapper = provider(language);
  const view = renderAs({ ...ADMIN, language }, <Wrapper><Probe /></Wrapper>, { settings: { language } });
  if (language && language !== 'en') await waitFor(() => expect(document.documentElement.lang).toBe(language));
  answerWith(status, body);
  fireEvent.click(screen.getByText('go'));
  const out = await waitFor(() => { const t = view.container.querySelector('output').textContent; expect(t).not.toBe(''); return t; });
  view.unmount();
  return out;
}

describe('#1282 phase 4: server errors in the app language', () => {
  test('★ under the real French provider: a known code reads in French, and `key` wins over a shared legacy code', async () => {
    expect(await ask('fr', 409, { error: 'Setup changed. Reload and try again.', code: 'STALE_VERSION' }))
      .toBe('409|La configuration a changé. Rechargez la page et réessayez.');
    // INVALID_CAMERA alone means "Choisissez une caméra valide."; the route's own message names its entry in `key`.
    expect(await ask('fr', 400, { error: 'A camera id is required.', code: 'INVALID_CAMERA', key: 'setup.camera_id_required' }))
      .toBe('400|Un identifiant de caméra est requis.');
    expect(await ask('fr', 400, { error: 'Choose a valid camera.', code: 'INVALID_CAMERA' }))
      .toBe('400|Choisissez une caméra valide.');
    // The server's own generic answers (the most common failure of every screen).
    expect(await ask('fr', 500, { error: 'Something went wrong on the server. Check the Nightlight logs for details.', code: 'server.error' }))
      .toBe(`500|${FR['error.server.error']}`);
    expect(FR['error.server.error']).not.toMatch(/Something went wrong/);
    expect(FR['error.DEMO_READ_ONLY']).toContain(`seule${NB}:`);
  });

  test('★ falls back to the server\'s own text: English, no code, a code with no phrase, an unknown code, and no provider', async () => {
    const stale = { error: 'Setup changed. Reload and try again.', code: 'STALE_VERSION' };
    expect(await ask('en', 409, stale)).toBe('409|Setup changed. Reload and try again.');
    expect(await ask('fr', 409, { error: 'Something only the server says.' })).toBe('409|Something only the server says.');
    expect(await ask('fr', 409, { error: 'A newer server message.', code: 'brand.new_code' })).toBe('409|A newer server message.');
    expect(await ask('fr', 400, { error: 'Odd.', code: 'constructor' })).toBe('400|Odd.');
    expect(await ask('fr', 400, { error: 'Odd.', code: 42, key: ['not', 'a', 'string'] })).toBe('400|Odd.');
    // No provider: nothing was ever handed over.
    setErrorLanguage(null, null);
    answerWith(409, stale);
    const bare = await api.put('/x', {}).catch((e) => e);
    expect(bare.message).toBe('Setup changed. Reload and try again.');
    // An answer with neither error nor code keeps the status text it always had.
    answerWith(418, {});
    expect((await api.put('/x', {}).catch((e) => e)).message).toBe('Request failed (418)');
  });

  test('★ phase 4c: a re-score refusal reads in French with its numbers, and a plural picks its own entry', () => {
    setErrorLanguage('fr', FR);
    const many = serverErrorText({ code: 'sleep.rescore_too_little_watched_other', params: { minutes: 90, min: 50, empty: 90 } });
    expect(many).toContain('pendant 90 minutes');
    expect(many).not.toMatch(/\{\w+\}/);
    expect(serverErrorText({ code: 'sleep.rescore_too_little_watched_one', params: { minutes: 1, min: 50, empty: 90 } })).toContain('pendant 1 minute ');
    // A verdict refusal names the event it refused.
    expect(serverErrorText({ code: 'sleep.transition_not_in_night', params: { id: '42' } })).toContain('42');
  });

  test('★ the phrase with params, and a translator that was given none of an answer\'s words', () => {
    setErrorLanguage('fr', { 'error.x.long': 'Trop long (au plus {max} caractères).', 'error.x.plain': 'Simple.' });
    expect(serverErrorText({ code: 'x.long', params: { max: 120 } })).toBe('Trop long (au plus 120 caractères).');
    // A params value that is not an object is ignored, not thrown on.
    expect(serverErrorText({ code: 'x.plain', params: 'oops' })).toBe('Simple.');
    expect(serverErrorText({ code: 'x.plain', params: ['a'] })).toBe('Simple.');
    // The language has no phrase: null (the caller shows the server's text), never the English file's copy and never the key.
    expect(serverErrorText({ code: 'x.absent' })).toBeNull();
    expect(serverErrorText(null)).toBeNull();
    expect(serverErrorText('text')).toBeNull();
    expect(serverErrorText([])).toBeNull();
    expect(serverErrorText({ code: '' })).toBeNull();
  });

  test('★ a phrase that asks for a value the answer did not send falls back to the server\'s text, never a literal {max}', () => {
    setErrorLanguage('fr', { 'error.x.long': 'Trop long (au plus {max} caractères).', 'error.x.two': '{a} puis {b}.' });
    expect(serverErrorText({ code: 'x.long' })).toBeNull(); // an older server sent no params
    expect(serverErrorText({ code: 'x.long', params: { limit: 120 } })).toBeNull(); // a renamed param
    expect(serverErrorText({ code: 'x.long', params: { max: null } })).toBeNull(); // NaN or Infinity, which JSON turns into null
    expect(serverErrorText({ code: 'x.two', params: { a: 'un' } })).toBeNull(); // one of two
    expect(serverErrorText({ code: 'x.two', params: { a: 'un', b: 'deux' } })).toBe('un puis deux.');
    // A value that itself holds braces is a value, not an unfilled placeholder.
    expect(serverErrorText({ code: 'x.long', params: { max: '{x}' } })).toBe('Trop long (au plus {x} caractères).');
    // A zero is a value.
    expect(serverErrorText({ code: 'x.long', params: { max: 0 } })).toBe('Trop long (au plus 0 caractères).');
  });

  test('★ English, or no words, hands nothing over', () => {
    // A language already set is REPLACED by English, not kept (a person who switches back from French reads the server's text again).
    setErrorLanguage('fr', { 'error.x.plain': 'Simple.' });
    expect(serverErrorText({ code: 'x.plain' })).toBe('Simple.');
    setErrorLanguage('en', { 'error.x.plain': 'Simple.' });
    expect(serverErrorText({ code: 'x.plain' })).toBeNull();
    setErrorLanguage('fr', { 'error.x.plain': 'Simple.' });
    setErrorLanguage('fr', null);
    expect(serverErrorText({ code: 'x.plain' })).toBeNull();
    setErrorLanguage('en', { 'error.x.plain': 'Simple.' });
    expect(serverErrorText({ code: 'x.plain' })).toBeNull();
    setErrorLanguage('fr', null);
    expect(serverErrorText({ code: 'x.plain' })).toBeNull();
    setErrorLanguage('fr', { 'error.x.plain': 'Simple.' });
    expect(serverErrorText({ code: 'x.plain' })).toBe('Simple.');
    setErrorLanguage(null, null);
    expect(serverErrorText({ code: 'x.plain' })).toBeNull();
  });

  test('★ cleans up: the provider hands over French when it loads and takes it away when it unmounts', async () => {
    const Wrapper = provider('fr');
    const view = renderAs({ ...ADMIN, language: 'fr' }, <Wrapper><Probe /></Wrapper>, { settings: { language: 'fr' } });
    await waitFor(() => expect(serverErrorText({ code: 'STALE_VERSION' })).toBe(FR['error.STALE_VERSION']));
    view.unmount();
    expect(serverErrorText({ code: 'STALE_VERSION' })).toBeNull();
  });

  test('★ phase 4e: the demo-mode refusal shows its calm copy in French under the French provider, whether or not the server sent the code', async () => {
    const english = 'This is a read-only public demo - that action is disabled here.';
    expect(FR['demo.readOnlyCalm']).toBeTruthy();
    expect(FR['demo.readOnlyCalm']).not.toMatch(/read-only/);
    expect(await ask('fr', 403, { error: english, code: 'DEMO_READ_ONLY' })).toBe(`403|${FR['demo.readOnlyCalm']}`);
    // An older server sends no code: the refusal is recognised by its English `error`, as before, and still gets the calm copy.
    expect(await ask('fr', 403, { error: english })).toBe(`403|${FR['demo.readOnlyCalm']}`);
    // Not the server's own phrase for the code (that is the alarming "read-only public demo" sentence).
    expect(FR['demo.readOnlyCalm']).not.toBe(FR['error.DEMO_READ_ONLY']);
  });

  test('★ phase 4e: the demo-mode refusal keeps its English calm copy in English, with no provider, and in a language without the phrase', async () => {
    const calm = '403|This demo is read-only, so changes are disabled. You can still explore the sample data.';
    const body = { error: 'This is a read-only public demo - that action is disabled here.', code: 'DEMO_READ_ONLY' };
    expect(await ask('en', 403, body)).toBe(calm);
    setErrorLanguage(null, null);
    expect(demoReadOnlyText()).toBeNull();
    answerWith(403, body);
    expect(`403|${(await api.put('/x', {}).catch((e) => e)).message}`).toBe(calm);
    // A language whose file has no such phrase (a partial one): the English copy, never the key's name.
    setErrorLanguage('fr', { 'error.DEMO_READ_ONLY': 'Démo.' });
    expect(demoReadOnlyText()).toBeNull();
    answerWith(403, body);
    expect(`403|${(await api.put('/x', {}).catch((e) => e)).message}`).toBe(calm);
    // Another 403 is not the demo's: its own text (or phrase) is shown.
    answerWith(403, { error: 'Admin access required', code: 'auth.admin_required' });
    expect((await api.put('/x', {}).catch((e) => e)).message).toBe('Admin access required');
  });
});
