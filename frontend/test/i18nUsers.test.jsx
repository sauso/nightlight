// #1282: the account screens use the real provider and a marked second language.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Routes, Route } from 'react-router-dom';
import { renderAs, ADMIN, CAREGIVER } from './helpers/render.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { ENGLISH } from '../src/lib/i18n.js';
import { MARKED, markedWordsFor, unmarked, unmarkedAttributes } from './helpers/i18nWalk.jsx';
import { api } from '../src/lib/api.js';
import SettingsUsers from '../src/pages/SettingsUsers.jsx';
import UserSettings from '../src/pages/UserSettings.jsx';
import * as imageResize from '../src/lib/imageResize.js';

// DATES STAY ENGLISH IN THIS FILE, ON PURPOSE (translations phase 3a). This file proves the WORDS come from the word files, using a
// stub language that is registered as 'fr'; since phase 3a a real 'fr' also prints French weekday and month names, which would turn every
// expected "7:30 pm" into a different string and say nothing about the words. Dates follow the language in i18nDates.test.jsx and
// displayLocale.test.js, so here the display is pinned to the English one, exactly what these screens printed before phase 3.
vi.mock('../src/lib/displayLocale.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, displayLocale: () => real.ENGLISH_DISPLAY };
});

const M = MARKED;
const words = markedWordsFor(/./);
const accountWords = markedWordsFor(/^(users|userSettings)\./);
const registry = [{ code: 'en', name: 'English', status: 'complete', dir: 'ltr' }, { code: 'fr', name: 'Français', status: 'partial', dir: 'ltr' }];
const storage = { getItem: () => null, setItem() {}, removeItem() {} };
const files = { '../locales/fr.json': async () => ({ default: words }) };
const wrap = (ui, source = files) => <I18nProvider registry={registry} files={source} browser={['en']} storage={storage}>{ui}</I18nProvider>;
const ready = (key) => waitFor(() => expect(document.body.textContent).toContain(M + ENGLISH[key]));
const text = (key, params = {}) => {
  const value = ENGLISH[key];
  const phrase = typeof value === 'string' ? value : value[params.count === 1 ? 'one' : 'other'];
  return M + phrase.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? ''));
};
const clean = (root = document.body, data = [], splitSentences = []) => {
  expect([...unmarked(root, ['✕', ...data], { splitSentences }), ...unmarkedAttributes(root, data)]).toEqual([]);
  expect(root.textContent).not.toMatch(/\{[A-Za-z]+\}/);
};
const baseUser = { id: 'u-care', username: 'care', role: 'caregiver', first_name: 'Care', last_name: 'Person', photo: null, password_set: true };
const session = { id: 's1', user_id: 'u-care', device: 'Tablet', kind: 'browser', last_seen_at: new Date().toISOString().replace('T', ' ').replace(/\.\d+Z$/, '') };
const deferred = () => { let release; const promise = new Promise((resolve) => { release = resolve; }); return { promise, release }; };
function mockApi(users = [baseUser], sessions = []) {
  vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(path === '/auth/sessions/all' ? sessions : users));
  vi.spyOn(api, 'post').mockResolvedValue({ id: 'new-id', invite: { token: 'fixture-token', expires_at: '2027-01-01' } });
  vi.spyOn(api, 'put').mockResolvedValue({ disabled: true });
  vi.spyOn(api, 'del').mockResolvedValue({});
}
const list = (who = ADMIN) => renderAs({ ...who, language: 'fr' }, wrap(<Routes><Route path="/settings/users" element={<SettingsUsers />} /></Routes>), { settings: { language: 'fr' }, route: '/settings/users' });
const form = (route = '/settings/users/new', who = ADMIN, source = files) => renderAs({ ...who, language: 'fr' }, wrap(<Routes><Route path="/settings/users/new" element={<UserSettings />} /><Route path="/settings/users/:id" element={<UserSettings />} /></Routes>, source), { settings: { language: 'fr' }, route });

const seen = new Set();
const squash = (value) => String(value).replace(/\s+/g, ' ').trim();
let observer;
function record() {
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) if (node.textContent.trim()) seen.add(squash(node.textContent));
  for (const el of document.body.querySelectorAll('*')) {
    if (el.textContent.length < 4000) seen.add(squash(el.textContent));
    for (const name of ['aria-label', 'title', 'placeholder', 'alt']) if (el.hasAttribute(name)) seen.add(squash(el.getAttribute(name)));
  }
}
beforeEach(() => {
  mockApi();
  observer = new MutationObserver(record);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
});
afterEach(() => { record(); observer.disconnect(); vi.restoreAllMocks(); });

test('Users list translates roles, invite and disabled states for both viewers', async () => {
  const users = [
    { ...baseUser, disabled: true },
    { ...baseUser, id: 'u-pending', username: 'pending', password_set: false, invite_expires_at: '2027-01-01' },
    { ...baseUser, id: 'u-revoked', username: 'revoked', password_set: false, invite_expires_at: null },
    { ...baseUser, id: 'u-joined', username: 'joined', invite_accepted_at: '2026-12-01 00:00:00' },
    { ...baseUser, id: 'u-joined-unknown', username: 'joined-unknown', invite_accepted_at: 'invalid' },
    { ...baseUser, id: 'u-admin', username: 'admin', role: 'admin' },
  ];
  for (const who of [ADMIN, CAREGIVER]) {
    mockApi(users);
    const view = list(who);
    await ready('users.accounts');
    expect(screen.getByRole('heading', { name: text('users.title') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: text('backLink.backTo', { label: text('users.settings') }) })).toBeInTheDocument();
    for (const key of ['users.disabled', 'users.invitePending', 'users.noActiveInvite', 'users.joinedOn', 'users.joined']) {
      expect(document.body.textContent).toContain(M + ENGLISH[key].split(' {')[0]);
    }
    // Exact text, not toContain: a typed English tail after the marked word must not pass.
    const subs = [...document.querySelectorAll('.camera-tile__sub')].map((el) => el.textContent);
    expect(subs).toContain('care · ' + text('users.role.caregiver'));
    expect(subs).toContain('admin · ' + text('users.role.admin'));
    const joinedDay = new Intl.DateTimeFormat([], { timeZone: 'Australia/Melbourne', month: 'short', day: 'numeric' }).format(new Date('2026-12-01T00:00:00Z'));
    expect(screen.getByText(text('users.joinedOn', { day: joinedDay }))).toBeInTheDocument();
    clean(document.querySelector('.app-main'), ['CP', 'Care Person', 'care', 'pending', 'revoked', 'joined', 'joined-unknown', 'admin', '·']);
    view.unmount();
  }
});

test('Users sessions and the TV revocation question translate as whole sentences', async () => {
  mockApi([baseUser], [session, { ...session, id: 'tv', kind: 'tv', device: 'TV' }]);
  const view = list();
  await ready('users.accounts');
  const toggle = screen.getByRole('button', { name: text('users.showSessions', { name: 'Care Person', count: 2 }) });
  await view.user.click(toggle);
  const activeLines = [...document.querySelectorAll('.user-row__sessions *')].map((el) => el.textContent);
  // The age inside it is a phrase of its own now (phase 3b: time.ago.now), so it is marked too.
  expect(activeLines).toContain(text('users.activeWhen', { when: text('time.ago.now') }));
  await view.user.click(screen.getByRole('button', { name: text('users.signOut') }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(text('users.revokeBody', { device: 'Tablet', note: text('users.revokeTvNote') }))).toBeInTheDocument();
  clean(dialog, ['Tablet']);
  await view.user.click(within(dialog).getByRole('button', { name: text('users.cancel') }));
  expect(screen.queryByRole('dialog')).toBeNull();
  clean(document.querySelector('.app-main'), ['CP', 'Care Person', 'care', '·', 'just now', 'Tablet', 'TV']);
});

test('the one-session label uses the marked singular and a missing device does not leak a placeholder', async () => {
  mockApi([baseUser], [session]);
  const one = list();
  await ready('users.accounts');
  expect(screen.getByRole('button', { name: text('users.showSessions', { name: 'Care Person', count: 1 }) })).toBeInTheDocument();
  one.unmount();
  mockApi([baseUser], [{ ...session, device: null }, { ...session, id: 'tv', kind: 'tv' }]);
  const view = list();
  await ready('users.accounts');
  const toggle = screen.getByRole('button', { name: text('users.showSessions', { name: 'Care Person', count: 2 }) });
  expect(toggle).toBeInTheDocument();
  await view.user.click(toggle);
  await view.user.click(screen.getByRole('button', { name: text('users.signOut') }));
  const dialog = screen.getByRole('dialog');
  expect(dialog.textContent).toContain(text('users.revokeBody', { device: '', note: text('users.revokeTvNote') }));
  clean(dialog);
});

test('new user form translates password and invite branches', async () => {
  const view = form();
  await ready('userSettings.details');
  expect(screen.getByRole('heading', { name: text('userSettings.addUser') })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: text('backLink.backTo', { label: text('userSettings.users') }) })).toBeInTheDocument();
  expect(screen.getByLabelText(text('userSettings.password'))).toBeRequired();
  expect(screen.getByRole('option', { name: text('userSettings.role.admin') })).toHaveValue('admin');
  clean(document.querySelector('.app-main'), ['C']);
  await view.user.click(screen.getByRole('button', { name: text('userSettings.sendInvite') }));
  expect(screen.getByText(text('userSettings.inviteExplanation'))).toBeInTheDocument();
  expect(screen.getByText(text('userSettings.inviteRoleNote'))).toBeInTheDocument();
  clean(document.querySelector('.app-main'), ['C']);
});

test('a missing translated key falls back to its English words', async () => {
  const partial = { ...words };
  delete partial['userSettings.details'];
  const source = { '../locales/fr.json': async () => ({ default: partial }) };
  form('/settings/users/new', ADMIN, source);
  await ready('userSettings.addUser');
  expect(screen.getByRole('heading', { name: ENGLISH['userSettings.details'] })).toBeInTheDocument();
});

test('existing account translates invite, two-factor, access and removal dialogs', async () => {
  mockApi([{ ...baseUser, password_set: false, invite_expires_at: '2027-01-01', mfa_enabled: true }]);
  const view = form('/settings/users/u-care');
  await ready('userSettings.details');
  expect(screen.getByText(text('userSettings.waitingForPassword', { name: 'Care' }))).toBeInTheDocument();
  expect(screen.getByText(text('userSettings.twoFactorNote'))).toBeInTheDocument();
  expect(screen.getByText(text('userSettings.enabledNote'))).toBeInTheDocument();
  clean(document.querySelector('.app-main'), ['CP', 'Care Person', 'care', 'C']);
  await view.user.click(screen.getByRole('button', { name: text('userSettings.resetTwoFactor') }));
  let dialog = screen.getByRole('dialog');
  expect(dialog.textContent).toContain(text('userSettings.resetTwoFactorBody', { name: 'Care Person' }));
  clean(dialog, ['Care Person'], [text('userSettings.resetTwoFactorBody', { name: 'Care Person' })]);
  await view.user.click(within(dialog).getByRole('button', { name: text('userSettings.cancel') }));
  await view.user.click(screen.getByRole('button', { name: text('userSettings.removeUser') }));
  dialog = screen.getByRole('dialog');
  expect(dialog.textContent).toContain(text('userSettings.removeBody', { name: 'Care Person' }));
  clean(dialog, ['Care Person'], [text('userSettings.removeBody', { name: 'Care Person' })]);
  await view.user.click(within(dialog).getByRole('button', { name: text('userSettings.cancel') }));
  await view.user.click(screen.getByRole('button', { name: text('userSettings.disableAccount') }));
  dialog = screen.getByRole('dialog');
  expect(dialog.textContent).toContain(text('userSettings.disableBody', { name: 'Care Person' }));
  expect(within(dialog).getByText(text('userSettings.sharedAlertsNote'))).toBeInTheDocument();
  clean(dialog, ['Care Person'], [text('userSettings.disableBody', { name: 'Care Person' })]);
  await view.user.click(within(dialog).getByRole('button', { name: text('userSettings.cancel') }));
});

test('disabled account translates enable path', async () => {
  mockApi([{ ...baseUser, disabled: true, password_set: false }]);
  const view = form('/settings/users/u-care', ADMIN);
  await ready('userSettings.disabledNote');
  expect(screen.getByText(text('userSettings.noUsableInvite'))).toBeInTheDocument();
  await view.user.click(screen.getByRole('button', { name: text('userSettings.enableAccount') }));
  const dialog = screen.getByRole('dialog');
  expect(dialog.textContent).toContain(text('userSettings.enableBody', { name: 'Care Person' }));
  clean(dialog, ['Care Person'], [text('userSettings.enableBody', { name: 'Care Person' })]);
});

test('a saved photo status re-translates after a late language load', async () => {
  const gate = deferred();
  const source = { '../locales/fr.json': async () => { await gate.promise; return { default: words }; } };
  mockApi([baseUser]);
  vi.spyOn(imageResize, 'fileToAvatarDataUrl').mockResolvedValue('data:image/png;base64,AA==');
  const save = deferred();
  api.put.mockReturnValueOnce(save.promise);
  form('/settings/users/u-care', ADMIN, source);
  await waitFor(() => expect(screen.getByText('Details')).toBeInTheDocument());
  fireEvent.change(screen.getByLabelText('Add photo'), { target: { files: [new File(['x'], 'photo.png', { type: 'image/png' })] } });
  await waitFor(() => expect(screen.getByText('Saving photo…')).toBeInTheDocument());
  await act(async () => { save.release({}); });
  await waitFor(() => expect(screen.getByText('Photo saved ✓')).toBeInTheDocument());
  // The status stays a flag; the file arriving after it is set changes the words.
  await act(async () => { gate.release(); });
  await ready('userSettings.photoSaved');
  const secondSave = deferred();
  api.put.mockReturnValueOnce(secondSave.promise);
  fireEvent.change(screen.getByLabelText(text('avatar.changePhoto')), { target: { files: [new File(['y'], 'another.png', { type: 'image/png' })] } });
  await ready('userSettings.savingPhoto');
  await act(async () => { secondSave.release({}); });
});

test('new account busy labels and password draft note read the word file', async () => {
  const view = form();
  await ready('userSettings.details');
  fireEvent.change(screen.getByLabelText(text('userSettings.password')), { target: { value: 'password-test-only' } });
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain(text('userSettings.passwordDraftNote')));
  const save = deferred();
  api.post.mockReturnValueOnce(save.promise);
  fireEvent.submit(document.querySelector('form'));
  await waitFor(() => expect(screen.getByRole('button', { name: text('userSettings.saving') })).toBeDisabled());
  await act(async () => { save.release({}); });
  view.unmount();
  const invite = form();
  await ready('userSettings.details');
  await invite.user.click(screen.getByRole('button', { name: text('userSettings.sendInvite') }));
  const create = deferred();
  api.post.mockReturnValueOnce(create.promise);
  fireEvent.submit(document.querySelector('form'));
  await waitFor(() => expect(screen.getByRole('button', { name: text('userSettings.creating') })).toBeDisabled());
  await act(async () => { create.release({ id: 'new-id', invite: { token: 'fixture-token', expires_at: '2027-01-01' } }); });
  expect(screen.getByRole('region', { name: text('invitePanel.label') })).toBeInTheDocument();
  clean(document.querySelector('.app-main'), ['http://localhost:3000/#/invite/fixture-token', 'localhost:3000']);
});

test('server errors stay as received while the surrounding page translates', async () => {
  api.get.mockRejectedValueOnce(new Error('server refusal'));
  list();
  await ready('users.accounts');
  await waitFor(() => expect(screen.getByText('server refusal')).toBeInTheDocument());
  clean(document.querySelector('.app-main'), ['server refusal']);
});

test('edit loading, only-admin rule and dialog busy labels translate', async () => {
  const load = deferred();
  api.get.mockReturnValueOnce(load.promise);
  const view = form('/settings/users/u-care');
  await ready('userSettings.loading');
  await act(async () => { load.release([{ ...baseUser, role: 'admin', mfa_enabled: true }]); });
  await ready('userSettings.onlyAdmin');
  const reset = deferred();
  api.del.mockReturnValueOnce(reset.promise);
  await view.user.click(screen.getByRole('button', { name: text('userSettings.resetTwoFactor') }));
  await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: text('userSettings.resetTwoFactor') }));
  await waitFor(() => expect(screen.getByRole('button', { name: text('userSettings.resetting') })).toBeDisabled());
  await act(async () => { reset.release({}); });
  const disable = deferred();
  api.put.mockReturnValueOnce(disable.promise);
  await view.user.click(screen.getByRole('button', { name: text('userSettings.disableAccount') }));
  await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: text('userSettings.disable') }));
  await waitFor(() => expect(screen.getByRole('button', { name: text('userSettings.disabling') })).toBeDisabled());
  await act(async () => { disable.release({ disabled: true }); });
  const enable = deferred();
  api.put.mockReturnValueOnce(enable.promise);
  await view.user.click(screen.getByRole('button', { name: text('userSettings.enableAccount') }));
  await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: text('userSettings.enable') }));
  await waitFor(() => expect(screen.getByRole('button', { name: text('userSettings.enabling') })).toBeDisabled());
  await act(async () => { enable.release({ disabled: false }); });
  const remove = deferred();
  api.del.mockReturnValueOnce(remove.promise);
  await view.user.click(screen.getByRole('button', { name: text('userSettings.removeUser') }));
  await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: text('userSettings.remove') }));
  await waitFor(() => expect(screen.getByRole('button', { name: text('userSettings.removing') })).toBeDisabled());
  await act(async () => { remove.release({}); });
});

test('an account with no name or username shows the marked fallback, and its photo button reads the word file', async () => {
  mockApi([{ ...baseUser, first_name: '', last_name: '', username: '', photo: 'data:image/png;base64,AA==' }]);
  const view = form('/settings/users/u-care');
  await ready('userSettings.details');
  const fallback = text('userSettings.role.caregiver');
  // Exact accessible names: the unmarked English 'Caregiver' / 'Remove' would fail both.
  expect(screen.getByRole('heading', { name: fallback })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: text('userSettings.removePhoto') })).toBeInTheDocument();
  await view.user.click(screen.getByRole('button', { name: text('userSettings.removeUser') }));
  expect(screen.getByRole('dialog').textContent).toContain(text('userSettings.removeBody', { name: fallback }));
});

test('every reached account phrase has an exact marked match', () => {
  const embedded = new Set(['users.revokeTvNote', 'users.role.admin', 'users.role.caregiver']);
  const missing = [];
  for (const [key, entry] of Object.entries(accountWords)) {
    if (embedded.has(key)) continue;
    const phrases = typeof entry === 'string' ? [entry] : Object.values(entry);
    for (const phrase of phrases) {
      const pattern = '^' + squash(phrase).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\w+\\\}/g, '.+?') + '$';
      if (![...seen].some((value) => new RegExp(pattern).test(value))) missing.push(key);
    }
  }
  expect(missing).toEqual([]);
});
