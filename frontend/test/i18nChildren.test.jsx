// The children and alert screens behind t() (issue #1282, translations phase 2c): the Children tab and its cards, a child's page, a child's
// settings (add and edit), the child's camera tile, the "Recent alerts" list, the two logs under Settings (camera history and recent
// alerts) and the morning question on the night card.
//
// THE ONE INVARIANT: an English install sees exactly what it saw before. That is NOT proved here: it is proved by the existing tests for
// these screens (children, childCards, childListCard, childSettings, MorningReview, loadStates, nightStates, logsAndClips, protectClips,
// twoFactorAndEvents, smallComponents, cameraStatus ...) running UNMODIFIED, by i18nKeys.test.js, and by the byte-comparison of every moved
// phrase against the source it replaced (in the PR). This file proves the OTHER half: that a language other than English really reaches
// these screens, through the real provider, signed in.
//
// THE CLAIMS, each with the test that fails without it:
//   - nothing on these screens stays hard-coded: every visible text, aria-label, alt, placeholder and title, in every state, reads from the
//     words (a stub language that marks every phrase; a string typed into JSX shows up unmarked)             "★ every phrase ..."
//   - a real stub French reaches them as a person would read it: a plural count, a sentence with a link or a bold phrase or a code name in
//     the order the translator chose, and words joined by a phrase of ours                                      "reads in French ..."
//   - a key the language lacks shows English, never the key or a blank                                          "a phrase the language does not have"
//   - a message these screens KEEP in state (the log's "cleared" note, the morning question's failure line, the photo status) is a key,
//     looked up where it is shown, so a language that finishes loading later still reaches it; the server's own text is shown as it came
//                                                                                                              "re-translates when the language arrives"
//   - a value that can be missing never prints a literal `{name}`: a child, a camera or a camera's name that is absent reads as empty
//                                                                                                              "a missing name ..."
//   - the camera tile decides its state from the camera, not from the word, so it still works in another language   "the camera tile ..."
//
// STUBBED, and why: only English is registered in production, so French exists here as a stub registry and stub word files passed to the
// provider (as in i18nLive.test.jsx). The night card, the recordings card, the sensor history and the report link are other phases' and are
// one-line stubs here.
// NOT TESTED: a real browser or device, the French draft itself (no fr.json ships), right-to-left layout, the formatting of ages, durations,
// clock times and "3m ago" (phase 3), and the English of the shared pieces this phase leaves alone (LoadFailed, BackLink's "Back to",
// Modal's close button, UnsavedNotice, the "Protected" badge, what a sound was heard as, the sleep words and the receipt).
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, act, within } from '@testing-library/react';
import { Routes, Route } from 'react-router-dom';
import { renderAs, ADMIN, CAREGIVER } from './helpers/render.jsx';
import { MARKED, markedWordsFor, unmarked, unmarkedAttributes } from './helpers/i18nWalk.jsx';
import Children from '../src/pages/Children.jsx';
import ChildDetail from '../src/pages/ChildDetail.jsx';
import ChildSettings from '../src/pages/ChildSettings.jsx';
import ChildCameraTile from '../src/components/ChildCameraTile.jsx';
import AlertList from '../src/components/AlertList.jsx';
import RecentAlerts from '../src/components/RecentAlerts.jsx';
import EventLog from '../src/components/EventLog.jsx';
import MorningReviewCard from '../src/components/MorningReviewCard.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { api } from '../src/lib/api.js';
import { ageLabel } from '../src/lib/age.js';

// The other phases' cards on the child's page: stubs, so this file is about the words of THIS phase.
vi.mock('../src/components/SleepSummaryCard.jsx', () => ({ default: () => <span>Sleep card stub</span> }));
vi.mock('../src/components/RecordingsCard.jsx', () => ({ default: () => <span>Recordings card stub</span> }));
vi.mock('../src/components/SensorHistoryCard.jsx', () => ({ default: () => <span>Sensor card stub</span> }));
vi.mock('../src/components/ReportLink.jsx', () => ({ default: () => <span>Report link stub</span> }));

const REGISTRY = [
  { code: 'en', name: 'English', status: 'complete', dir: 'ltr', pdf: true, maintainer: 'project' },
  { code: 'fr', name: 'Français', status: 'partial', dir: 'ltr', pdf: true, maintainer: 'test' },
];
const FR_ADMIN = { ...ADMIN, language: 'fr' };
const FR_CAREGIVER = { ...CAREGIVER, language: 'fr' };

// A stub French that translates SOME of the keys these screens use. Deliberately missing 'childSettings.saveChanges' (and most others), to
// prove the fallback to English. The sentences with a link, a bold name or a code name put it somewhere other than English does; the
// plural has French's own three forms (French counts 0 and 1 as "one"); the two joined phrases come in the other order.
const FRENCH = {
  'nav.children': 'Enfants',
  'childList.cameras': { one: '{count} caméra', many: '{count} de caméras', other: '{count} caméras' },
  'childList.metaWithAge': '{age} · {cameras}',
  'childTile.detection': '{sound} / {motion}',
  'cameras.motionOn': 'Mouvement actif',
  'cameras.soundOff': 'Son coupé',
  'childTile.watchLive': 'Regarder en direct',
  'childSettings.measuredFrom': 'La caméra mesurée est {name}.',
  'childSettings.trackSleepHelpAdmin': 'Estime le sommeil de cet enfant. Durée et conservation : voir {link}.',
  'childSettings.recordingLink': 'Réglages › Caméra et enregistrement › Enregistrement',
  'childSettings.remove.warning': 'Tout ce qui concerne {name} sera supprimé définitivement.',
  'childSettings.remove.includes': 'Cela comprend :',
  'childSettings.remove.sure': 'Êtes-vous sûr ?',
  'childSettings.cameraOff': '{name} (éteinte)',
  'childSettings.photoSaved': 'Photo enregistrée ✓',
  'childSettings.colour.green': 'Vert',
  'eventLog.footer': 'Historique des caméras. Voir {file} pour en savoir plus.',
  'eventLog.by': 'par {user}',
  'eventLog.type.snooze': 'Alertes coupées',
  'alerts.type.motion': 'Mouvement',
  'alerts.playClip': 'Lire l’extrait de {camera}',
  'alerts.seeAll': 'Voir toutes les alertes',
  'recentAlerts.cleared': 'Alertes récentes effacées. Les alertes protégées sont conservées.',
  'morningReview.question': 'Réveil à {time}. C’est bien ça ?',
  'morningReview.couldNotSave': 'Enregistrement impossible',
};
const files = (words = FRENCH) => ({ '../locales/fr.json': async () => ({ default: words }) });

// Every key of these screens, plus the shared ones they read: the navigation labels, the camera words the tile and the Cameras page share,
// and the photo picker's two labels.
const AREAS = /^(childDetail|childSettings|childList|childTile|children|alerts|eventLog|recentAlerts|morningReview|nav|cameras|camera|avatar|naps)\./;
const markedWords = markedWordsFor(AREAS);

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); }, removeItem: (k) => { data.delete(k); } };
}
const wrapped = (ui, props = {}) => (
  <I18nProvider registry={REGISTRY} files={files()} storage={memoryStorage()} browser={['en']} {...props}>{ui}</I18nProvider>
);
const allWords = (ui, props = {}) => wrapped(ui, { files: files(markedWords), ...props });
const M = MARKED;

// What may stay unmarked on these screens, besides the walker's own DATA: the names the tests put in, initials of those names, what a
// camera or a child carries as data, the formatted pieces phase 3 owns (age, duration, score word) and the shared pieces this phase
// leaves alone (BackLink's "Back to", the modal's close button, the "unsaved changes" line, the "couldn't load" notice, the badge).
const SEAMS = [
  'Child A', 'Child B', 'CA', 'CB', 'C', 'Nursery', 'Hall', 'Room', 'Nacho', 'N',
  'Sleep card stub', 'Recordings card stub', 'Sensor card stub', 'Report link stub',
  'A server message', 'Another server message', 'boom', 'Request failed',
  'Close', '✕', 'Back to § Children', 'Back to Child B',
  'Couldn’t load this child.', 'Couldn’t load alerts.', 'Couldn’t refresh alerts. Showing what we had.', 'Couldn’t load children.',
  'Couldn’t refresh children. Showing what we had.', 'Check your connection, then try again.', 'Retry',
  'Unsaved changes.', 'Unsaved changes restored.', 'They are kept on this device only until you press Save.', 'Discard changes', '●',
  'Protected', 'Crying', 'Good', 'Great', 'Fair', '82', '60', '·',
];
// The times beside an alert and a log row are formatted by the home-time helpers and "3m ago" by the log (phase 3): read them off the page.
const timesOnPage = () => [...document.querySelectorAll('time')].flatMap((el) => [el.textContent.trim(), el.getAttribute('title')]).filter(Boolean);
const check = (extra = [], options = {}) => {
  const data = [...SEAMS, ...timesOnPage(), ...extra];
  return [...unmarked(document.body, data, options), ...unmarkedAttributes(document.body, data)];
};

const KID = {
  id: 'kid-1', name: 'Child B', birthday: null, color: '#7FBFA3', photo: null, track_sleep: 1,
  sleep_window_start: '19:00', sleep_window_end: '07:00', primary_camera_id: null,
};
const KID_2 = { id: 'kid-2', name: 'Child A', birthday: null, color: '#f4c56a', photo: null };
const CAM_ON = { id: 'cam-1', name: 'Nursery', child_id: 'kid-1', statusLevel: 'live', detect_motion_enabled: 1, detect_sound_enabled: 0 };
const CAM_OFFLINE = { id: 'cam-2', name: 'Hall', child_id: 'kid-1', statusLevel: 'offline', detect_motion_enabled: 0, detect_sound_enabled: 1 };

// A path-aware GET: each card of the screens gets a harmless answer, and a test overrides the one it drives.
function mockGet(routes = {}) {
  return vi.spyOn(api, 'get').mockImplementation((path) => {
    for (const [part, value] of Object.entries(routes)) {
      if (String(path).includes(part)) return typeof value === 'function' ? value(path) : Promise.resolve(value);
    }
    return Promise.resolve(null);
  });
}

beforeEach(() => {
  mockGet();
  vi.spyOn(api, 'put').mockResolvedValue({});
  vi.spyOn(api, 'post').mockResolvedValue({});
  vi.spyOn(api, 'del').mockResolvedValue({});
  vi.spyOn(api, 'url').mockReturnValue('http://host/snapshot');
});
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); sessionStorage.clear(); });

// The language file loads asynchronously, so a screen first paints in English: wait for the provider to switch <html lang> before asserting
// on translated words. (The "re-translates when the language arrives" tests do NOT use these: they want the English first.)
const ready = () => waitFor(() => expect(document.documentElement.lang).toBe('fr'));
const show = async (ui, options, who = FR_ADMIN) => {
  const view = renderAs(who, ui, options);
  await ready();
  return view;
};

const childRoutes = (
  <Routes>
    <Route path="/" element={<Children />} />
    <Route path="/children/new" element={<ChildSettings />} />
    <Route path="/children/:id/edit" element={<ChildSettings />} />
    <Route path="/children/:id" element={<ChildDetail />} />
    <Route path="*" element={<div>elsewhere</div>} />
  </Routes>
);
const at = (route, extra = {}) => ({ route, kids: [KID, KID_2], cameras: [CAM_ON, CAM_OFFLINE], ...extra });

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2c: ★ every phrase of the Children tab comes from the words', () => {
  test('the cards: the camera count as a plural, the age beside it, last night and the early-estimate word, and the spoken name of the card', async () => {
    const born = '2020-01-01';
    mockGet({
      '/children/kid-1/sleep/live': { scope: 'last', night: { status: 'ok', asleep_minutes: 432, score: { score: 82, band: 'good', early_estimate: false } } },
      '/children/kid-2/sleep/live': { scope: 'last', night: { status: 'ok', asleep_minutes: 300, score: { score: 60, band: null, early_estimate: true } } },
    });
    await show(allWords(childRoutes), at('/', { kids: [{ ...KID, birthday: born }, KID_2] }));
    expect(await screen.findByText(`${M}7h 12m asleep`)).toBeInTheDocument();
    const cards = document.querySelectorAll('.child-card');
    // "{count} cameras" is a plural phrase and the age joins it through a phrase of its own.
    // (both marks: the plural phrase is marked, and so is the phrase that joins it to the age)
    expect(cards[0].querySelector('.child-card__meta')).toHaveTextContent(`${M}${M}2 cameras · ${ageLabel(born)}`);
    expect(cards[0].querySelector('.child-card__sleep-caption')).toHaveTextContent(`${M}Last night`);
    // The spoken name is ONE phrase: the child, the meta, the caption and the duration, then the score as the sleep words say it.
    expect(cards[0].getAttribute('aria-label')).toMatch(new RegExp(`^${M}Child B, ${M}${M}2 cameras · ${ageLabel(born)}, ${M}Last night ${M}7h 12m asleep, Sleep score 82, Good`));
    expect(await screen.findByText(`${M}Early`)).toBeInTheDocument();
    expect(check([ageLabel(born)]).join(' | ')).toBe('');
  });

  test('a night in progress says "Tonight so far", and a card with no night keeps no sleep row', async () => {
    mockGet({ '/children/kid-1/sleep/live': { scope: 'tonight', night: { status: 'ok', asleep_minutes: 267 } } });
    await show(allWords(childRoutes), at('/'));
    expect(await screen.findByText(`${M}Tonight so far`)).toBeInTheDocument();
    expect(await screen.findByText(`${M}4h 27m asleep`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('the title, "Add child" for an admin, and the empty states for an admin and for a caregiver', async () => {
    await show(allWords(childRoutes), at('/', { kids: [], cameras: [] }));
    expect(screen.getByRole('heading', { name: `${M}Children` })).toBeInTheDocument();
    expect(screen.getByText(`${M}No children yet. Add one to start grouping cameras.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Add child` })).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
    document.body.innerHTML = '';
    await show(allWords(childRoutes), at('/', { kids: [], cameras: [] }), FR_CAREGIVER);
    expect(screen.getByText(`${M}No children yet. An admin can add one.`)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `${M}Add child` })).toBeNull();
    expect(check().join(' | ')).toBe('');
  });

  test('still loading: the "Loading…" line; a failed load: the shared notice (English until its phase), never our empty copy', async () => {
    await show(allWords(childRoutes), at('/', { kids: [], cameras: [], camerasLoaded: false }));
    expect(screen.getByText(`${M}Loading…`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
    document.body.innerHTML = '';
    await show(allWords(childRoutes), at('/', { kids: [], cameras: [], camerasLoaded: false, error: 'A server message' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load children.');
    expect(screen.queryByText(`${M}No children yet. Add one to start grouping cameras.`)).toBeNull();
    expect(check().join(' | ')).toBe('');
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2c: ★ every phrase of the child\'s camera tile comes from the words', () => {
  const tile = (cam, props = {}) => show(allWords(<ChildCameraTile cam={cam} onWatch={() => {}} {...props} />));

  test('an online camera: no visible state word, a screen reader hears "(online)", and the detection line is two phrases joined by ours', async () => {
    await tile(CAM_ON, { onSettings: () => {} });
    expect(document.querySelector('.child-cam__sr')).toHaveTextContent(`${M}(online)`);
    expect(document.querySelector('.child-cam__state')).toBeNull();
    expect(document.querySelector('.child-cam__detect')).toHaveTextContent(`${M}${M}Motion on · ${M}Sound off`);
    expect(screen.getByRole('button', { name: `${M}Watch live` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Camera settings for Nursery` })).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test.each([
    ['an offline camera', { statusLevel: 'offline' }, 'Offline', 'offline'],
    ['a camera still connecting', { statusLevel: 'connecting' }, 'Connecting', 'connecting'],
    ['a camera whose check timed out', { statusUnknown: true }, 'Status unknown', 'connecting'],
  ])('%s: the state word beside the dot, in words', async (_name, patch, word, cls) => {
    await tile({ ...CAM_ON, ...patch });
    expect(document.querySelector('.child-cam__state')).toHaveTextContent(`${M}· ${M}${word}`);
    expect(document.querySelector('.child-cam')).toHaveClass(`child-cam--${cls}`);
    expect(document.querySelector('.child-cam__sr')).toBeNull();
    expect(screen.getByRole('button', { name: `${M}Watch live` })).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('★ a disabled camera is still "disabled" in another language: no Watch live, no detection line, and its class', async () => {
    // The tile used to compare the WORD with 'Disabled'. In French the word is "Désactivée", so that comparison would have stopped matching.
    await tile({ ...CAM_ON, disabled: 1 }, { onSettings: () => {} });
    expect(document.querySelector('.child-cam')).toHaveClass('child-cam--disabled');
    expect(document.querySelector('.child-cam__state')).toHaveTextContent(`${M}· ${M}Disabled`);
    expect(screen.queryByRole('button', { name: `${M}Watch live` })).toBeNull();
    expect(document.querySelector('.child-cam__detect')).toBeNull();
    expect(check().join(' | ')).toBe('');
  });

  test('the other two halves of the detection line ("Motion off", "Sound on") are looked up too', async () => {
    // Found by the agy review: only motion-on / sound-off was ever drawn, so the other two phrases could be typed back in as English
    // inside the marked outer phrase without any test noticing.
    await tile({ ...CAM_ON, detect_motion_enabled: 0, detect_sound_enabled: 1 });
    expect(document.querySelector('.child-cam__detect')).toHaveTextContent(`${M}${M}Motion off · ${M}Sound on`);
    expect(check().join(' | ')).toBe('');
  });

  test('a camera that carries neither detection field says nothing about detection', async () => {
    await tile({ id: 'c', name: 'Nursery', statusLevel: 'live' });
    expect(document.querySelector('.child-cam__detect')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2c: ★ every phrase of a child\'s page comes from the words', () => {
  const alertsFor = (...cameraIds) => cameraIds.map((cameraId, i) => ({
    id: `ev-${i}`, camera_id: cameraId, camera_name: 'Nursery', type: i === 1 ? 'sound' : 'motion', created_at: '2026-08-30 09:00:00', clip_status: i === 0 ? 'ready' : null,
  }));

  test('a child with cameras and alerts: the names of the controls, the alert list under its translated title, and the back link', async () => {
    mockGet({ '/cameras/alerts': alertsFor('cam-1', 'cam-1', 'cam-1', 'cam-1') });
    await show(allWords(childRoutes), at('/children/kid-1'));
    expect(screen.getByRole('button', { name: 'Back to § Children' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Add a photo for Child B` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Settings for Child B` })).toBeInTheDocument();
    expect(await screen.findByText(`${M}Recent alerts`)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: `${M}Play clip from Nursery` })).toBeInTheDocument();
    // Four alerts, three shown: the row that expands the rest.
    await act(async () => {});
    expect(screen.getByRole('button', { name: `${M}See all alerts` })).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('the photo opens in a dialog whose picture is named by the child; the button then says "View ... photo"', async () => {
    const { user } = await show(allWords(childRoutes), at('/children/kid-1', { kids: [{ ...KID, photo: 'data:image/png;base64,AAA' }, KID_2] }));
    await user.click(screen.getByRole('button', { name: `${M}View Child B's photo` }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  // #1412: the card with everything on it, then its two dialogs.
  test('the naps card: a running nap, the warning, the list, the form and the delete question', async () => {
    mockGet({ '/naps': {
      running: { id: 'r', started_at: '2026-07-15 03:05:00', ended_at: null }, soundAlerts: 'off',
      naps: [{ id: 'n', started_at: '2026-07-14 03:05:00', ended_at: '2026-07-14 04:05:00' }],
    } });
    const { user } = await show(allWords(childRoutes), at('/children/kid-1'));
    const row = await screen.findByRole('button', { name: /Edit nap$/ });
    // A row is two phrases built only of values (times, a day, a length), so all that can be checked is that each came marked.
    const values = [...row.querySelectorAll('.alert-item__name, .alert-item__meta')].map((el) => el.textContent);
    for (const text of values) expect(text.startsWith(M)).toBe(true);
    expect(check(values).join(' | ')).toBe('');
    await user.click(row);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(check(values).join(' | ')).toBe('');
    await user.click(screen.getByRole('button', { name: `${M}Delete nap` }));
    expect(check(values).join(' | ')).toBe('');
  });

  test('the cameras line: an admin is told to assign one, a caregiver is told who can', async () => {
    await show(allWords(childRoutes), at('/children/kid-2'));
    expect(screen.getByText(`${M}No cameras assigned yet — assign one from the Cameras tab.`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
    document.body.innerHTML = '';
    await show(allWords(childRoutes), at('/children/kid-2'), FR_CAREGIVER);
    expect(screen.getByText(`${M}No cameras assigned yet — an admin can assign one from the Cameras tab.`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('the alerts card in each state: loading, none yet (named by the child), and a failed request (the shared notice, English)', async () => {
    mockGet({ '/cameras/alerts': () => new Promise(() => {}) });
    await show(allWords(childRoutes), at('/children/kid-1'));
    expect(await screen.findByText(`${M}Loading…`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
    document.body.innerHTML = '';
    mockGet({ '/cameras/alerts': [] });
    await show(allWords(childRoutes), at('/children/kid-1'));
    expect(await screen.findByText(`${M}No alerts for Child B yet.`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
    document.body.innerHTML = '';
    mockGet({ '/cameras/alerts': () => Promise.reject(new Error('A server message')) });
    await show(allWords(childRoutes), at('/children/kid-1'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load alerts.');
    expect(check().join(' | ')).toBe('');
  });

  test('a child the list does not hold: still loading, not found, and a failed load', async () => {
    await show(allWords(childRoutes), at('/children/zzz', { kids: [], cameras: [], camerasLoaded: false }));
    expect(screen.getByRole('heading', { name: `${M}Child` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Loading…`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to § Children' })).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
    document.body.innerHTML = '';
    await show(allWords(childRoutes), at('/children/zzz', { kids: [], cameras: [] }));
    expect(screen.getByText(`${M}We couldn’t find this child. Go back to Children and pick one from the list.`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
    document.body.innerHTML = '';
    await show(allWords(childRoutes), at('/children/zzz', { kids: [], cameras: [], camerasLoaded: false, error: 'boom' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load this child.');
    expect(check().join(' | ')).toBe('');
  });

  test('the gear on a camera is offered to an admin only, and is named by the camera', async () => {
    await show(allWords(childRoutes), at('/children/kid-1'));
    expect(screen.getAllByRole('button', { name: `${M}Camera settings for Nursery` })).toHaveLength(1);
    document.body.innerHTML = '';
    await show(allWords(childRoutes), at('/children/kid-1'), FR_CAREGIVER);
    expect(screen.queryByRole('button', { name: /Camera settings for/ })).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2c: ★ every phrase of the alert list comes from the words', () => {
  const EV = { id: 'e1', camera_id: 'cam-1', camera_name: 'Nursery', type: 'motion', created_at: '2026-08-30 09:00:00', clip_status: null, snapshot: 0 };
  const list = (alerts, props = {}) => show(allWords(<AlertList alerts={alerts} title="Recent alerts" {...props} />));

  test('a motion row, a sound row, a kind this build does not know (shown as the server named it) and a clip that is still recording', async () => {
    await list([
      EV,
      { ...EV, id: 'e2', type: 'sound', audio_label: 'cry' },
      { ...EV, id: 'e3', type: 'doorbell' },
      { ...EV, id: 'e4', clip_status: 'pending' },
    ], { title: `${M}Recent alerts` });
    expect(screen.getAllByText(`${M}Motion`).length).toBe(2);
    expect(screen.getByText(`${M}Sound`)).toBeInTheDocument();
    expect(screen.getByText('doorbell')).toBeInTheDocument();
    expect(document.querySelector('.rec-badge')).toHaveAttribute('title', `${M}Recording clip…`);
    expect(document.querySelector('.rec-badge')).toHaveTextContent(`${M}REC`);
    expect(check(['doorbell']).join(' | ')).toBe('');
  });

  test('a row with a clip is a button named by the camera; "See all alerts" and "Show fewer" swap', async () => {
    const { user } = await list([{ ...EV, clip_status: 'ready' }, { ...EV, id: 'e2' }, { ...EV, id: 'e3' }], { title: `${M}Recent alerts`, previewCount: 2 });
    expect(screen.getByRole('button', { name: `${M}Play clip from Nursery` })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${M}See all alerts` }));
    expect(screen.getByRole('button', { name: `${M}Show fewer` })).toHaveAttribute('aria-expanded', 'true');
    expect(check().join(' | ')).toBe('');
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2c: ★ every phrase of the two logs comes from the words', () => {
  // The footer is ONE sentence with the file name inside it as code, so it reaches the page as three text nodes: pinned to its exact text.
  const LOG_FOOTER = `${M}Camera up/down and restart history, and who silenced, restarted or rebooted a camera (kept for up to 30 days). A drop that shows here was real - every device saw it. A camera that looks stuck on only one phone, with nothing here, is usually that phone's connection - pull down on the dashboard to reconnect. See KNOWN-ISSUES.md for more.`;
  const EVENT = { id: 'v1', camera_name: 'Nursery', type: 'offline', created_at: '2026-08-30 09:00:00', detail: null, actor_username: null };

  test('camera history: the four kinds, a person named on the row, the empty state, the footer with its file name, and the clear dialog', async () => {
    mockGet({ '/events': { events: [
      EVENT,
      { ...EVENT, id: 'v2', type: 'online' },
      { ...EVENT, id: 'v3', type: 'restart' },
      { ...EVENT, id: 'v4', type: 'snooze', detail: 'muted for 30 min', actor_username: 'carer' },
      { ...EVENT, id: 'v5', type: 'something-new' },
    ] } });
    const { user } = await show(allWords(<EventLog />));
    expect(await screen.findByText(`${M}Offline`)).toBeInTheDocument();
    for (const word of ['Back online', 'Restarted', 'Silence alerts']) expect(screen.getByText(`${M}${word}`)).toBeInTheDocument();
    expect(screen.getByText('something-new')).toBeInTheDocument();
    expect(screen.getByText(`muted for 30 min · ${M}by carer`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Auto-refresh`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Refresh now` })).toBeInTheDocument();
    expect(document.querySelector('.event-log > .camera-tile__sub code')).toHaveTextContent('KNOWN-ISSUES.md');
    expect(check(['something-new', `muted for 30 min · ${M}by carer`, 'KNOWN-ISSUES.md'], { splitSentences: [LOG_FOOTER] }).join(' | ')).toBe('');
    await user.click(screen.getByRole('button', { name: `${M}Clear log` }));
    const dialog = screen.getByRole('dialog', { name: `${M}Clear camera history` });
    expect(within(dialog).getByText(`${M}Clear all camera history? This permanently deletes the up/down/restart history, including who silenced, restarted or rebooted a camera, and can't be undone.`)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: `${M}Cancel` })).toBeInTheDocument();
    expect(check(['something-new', `muted for 30 min · ${M}by carer`, 'KNOWN-ISSUES.md'], { splitSentences: [LOG_FOOTER] }).join(' | ')).toBe('');
  });

  test('camera history: nothing recorded yet, and a clear that is under way', async () => {
    mockGet({ '/events': { events: [] } });
    vi.spyOn(api, 'del').mockImplementation(() => new Promise(() => {}));
    const { user } = await show(allWords(<EventLog />));
    expect(await screen.findByText(`${M}No camera events recorded yet. Drop-outs, recoveries, restarts and silenced alerts will show up here as they happen.`)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${M}Clear log` }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: `${M}Clear log` }));
    expect(await screen.findByRole('button', { name: `${M}Clearing…` })).toBeDisabled();
    expect(check(['KNOWN-ISSUES.md'], { splitSentences: [LOG_FOOTER] }).join(' | ')).toBe('');
  });

  test('recent alerts: a motion and a sound row, the empty state, the footer, the clear dialog and the note after clearing', async () => {
    mockGet({ '/cameras/alerts': [
      { id: 'a1', camera_name: 'Nursery', type: 'motion', created_at: '2026-08-30 09:00:00', detail: 'for 8 s', protected: 0 },
      { id: 'a2', camera_name: 'Nursery', type: 'sound', created_at: '2026-08-30 09:00:00', audio_label: 'cry', protected: 1 },
      { id: 'a3', camera_name: 'Nursery', type: 'odd', created_at: '2026-08-30 09:00:00' },
    ] });
    const { user } = await show(allWords(<RecentAlerts />));
    expect(await screen.findByText(`${M}Motion`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Sound`)).toBeInTheDocument();
    expect(screen.getByText('odd')).toBeInTheDocument();
    expect(screen.getByText(`${M}Movement detected on your cameras (kept for up to 30 days unless protected). Enable and tune motion detection per camera in Cameras → edit.`)).toBeInTheDocument();
    expect(check(['odd', 'for 8 s']).join(' | ')).toBe('');
    await user.click(screen.getByRole('button', { name: `${M}Clear log` }));
    expect(screen.getByRole('dialog', { name: `${M}Clear recent alerts` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Clear all recent alerts? This permanently deletes unprotected alert history, including its clips and pictures, and can't be undone. Protected alerts are kept.`)).toBeInTheDocument();
    mockGet({ '/cameras/alerts': [] });
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: `${M}Clear log` }));
    expect(await screen.findByRole('status')).toHaveTextContent(`${M}Recent alerts cleared. Protected alerts are kept.`);
    expect(screen.getByText(`${M}No alerts yet. When a camera with motion detection enabled sees sustained movement, it shows up here.`)).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('recent alerts: a clear that is under way says "Clearing…" in words', async () => {
    // Found by the agy review: this branch of the clear button was never drawn (EventLog's twin was).
    mockGet({ '/cameras/alerts': [] });
    vi.spyOn(api, 'del').mockImplementation(() => new Promise(() => {}));
    const { user } = await show(allWords(<RecentAlerts />));
    await user.click(await screen.findByRole('button', { name: `${M}Clear log` }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: `${M}Clear log` }));
    expect(await screen.findByRole('button', { name: `${M}Clearing…` })).toBeDisabled();
    expect(check().join(' | ')).toBe('');
  });

  test('a failed clear: the server\'s text stays as it came and the note is not shown beside it', async () => {
    mockGet({ '/cameras/alerts': [] });
    vi.spyOn(api, 'del').mockRejectedValue(new Error('A server message'));
    const { user } = await show(allWords(<RecentAlerts />));
    await user.click(await screen.findByRole('button', { name: `${M}Clear log` }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: `${M}Clear log` }));
    expect(await screen.findByText('A server message')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2c: ★ every phrase of the morning question comes from the words', () => {
  const PENDING = { state: 'ask', night_date: '2026-08-29', onset_at: '2026-08-29 09:33:00', wake_at: '2026-08-29 19:48:00' };
  const fmtTime = () => '5:48 am';
  const card = (props = {}) => show(allWords(<MorningReviewCard childId="kid-1" fmtTime={fmtTime} {...props} />));

  test('the question with its time inside it, the two answers, and the name of the dismiss button', async () => {
    mockGet({ '/review/pending': PENDING });
    await card();
    expect(await screen.findByText(`${M}Up at 5:48 am. Is that right?`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}That’s right` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Not quite` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Dismiss` })).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
  });

  test('a night with no wake time asks to check the times; the answer that is being saved says "Saving…"', async () => {
    mockGet({ '/review/pending': { ...PENDING, wake_at: null } });
    await card();
    expect(await screen.findByText(`${M}Was last night right? Tap to check the times.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Check the times` })).toBeInTheDocument();
    expect(check().join(' | ')).toBe('');
    document.body.innerHTML = '';
    mockGet({ '/review/pending': PENDING, '/review/2026-08-29': () => new Promise(() => {}) });
    const { user } = await card();
    await user.click(await screen.findByRole('button', { name: `${M}That’s right` }));
    expect(await screen.findByRole('button', { name: `${M}Saving…` })).toBeDisabled();
    expect(check().join(' | ')).toBe('');
  });

  test('a failed save: our own line when the request gave no reason, the server\'s text when it did', async () => {
    mockGet({ '/review/pending': PENDING, '/review/2026-08-29': () => Promise.reject(new Error('')) });
    const { user } = await card();
    await user.click(await screen.findByRole('button', { name: `${M}That’s right` }));
    expect(await screen.findByRole('alert')).toHaveTextContent(`${M}Could not save`);
    expect(check().join(' | ')).toBe('');
    mockGet({ '/review/pending': PENDING, '/review/2026-08-29': () => Promise.reject(new Error('A server message')) });
    await user.click(screen.getByRole('button', { name: `${M}That’s right` }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('A server message'));
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2c: ★ every phrase of a child\'s settings comes from the words', () => {
  // Two sentences reach the page as several text nodes: the admin's help line has the link INSIDE it, and "Currently measured from <name>."
  // has the camera's name in bold (data, so unmarked). Each is pinned to the exact text of the element that holds it, so a typed tail would
  // still be reported (the next test proves that).
  const CHANGE = `${M}A change applies whenever a night is next worked out. A night's detail page always uses the new camera. A saved summary stays as saved, except that last night's can still be updated for a few hours after the wake time, and a review correction or a Recompute works a night out again.`;
  const SENTENCES = {
    splitSentences: [
      `${M}Estimate this child's nightly sleep from their cameras' movement & sound. Wake-ups are also recorded (without alerting you) — length and retention are under ${M}Settings › Camera and recording › Recording.`,
      `${M}Currently measured from Nursery. ${CHANGE}`,
    ],
  };
  const PRIMARY = { id: 'cam-1', name: 'Nursery' };
  const EDIT_KID = { ...KID, primary_camera_id: 'cam-1', primary_camera: PRIMARY };
  const edit = (who = FR_ADMIN, kid = EDIT_KID, cameras = [CAM_ON, { ...CAM_OFFLINE, disabled: 1 }]) => show(
    allWords(childRoutes), { route: `/children/${kid.id}/edit`, kids: [kid], cameras }, who);

  test('an admin editing a child: the two cards, every label and hint, the six colour names and the camera picker', async () => {
    await edit();
    expect(screen.getByRole('heading', { name: `${M}Profile` })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: `${M}Sleep` })).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Name`)).toHaveAttribute('placeholder', `${M}e.g. Alex`);
    expect(screen.getByLabelText(`${M}Birthday (optional)`)).toBeInTheDocument();
    const colours = within(screen.getByRole('group', { name: `${M}Colour` }));
    for (const name of ['No colour', 'Yellow', 'Green', 'Blue', 'Pink', 'Orange', 'Violet']) expect(colours.getByRole('button', { name: `${M}${name}` })).toBeInTheDocument();
    expect(screen.getByText(`${M}The ring around this child's photo, and the colour of their initials when no photo is set. "No colour" leaves the photo plain.`)).toBeInTheDocument();
    for (const name of ['Track sleep', 'Hold alerts until asleep', 'Show sleep score', "Send this child's sleep report", "Show this child's name in the report"]) {
      expect(screen.getByRole('switch', { name: `${M}${name}` })).toBeInTheDocument();
    }
    expect(screen.getByLabelText(`${M}Bedtime`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Wake time`)).toBeInTheDocument();
    // The camera picker: automatic, a camera that is turned off (named inside ONE phrase), and the camera the server says is measured.
    expect(screen.getByRole('option', { name: `${M}Automatic (first enabled camera in tile order)` })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: `${M}Hall (turned off)` })).toBeInTheDocument();
    // The camera's name sits in bold INSIDE the sentence, the link inside the other one.
    const strong = screen.getAllByText('Nursery').find((el) => el.tagName === 'STRONG');
    expect(strong.parentElement).toHaveTextContent(`${M}Currently measured from Nursery.`);
    expect(screen.getByRole('button', { name: `${M}Save changes` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Remove child` })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: `${M}Settings › Camera and recording › Recording` })).toHaveAttribute('href', '/settings/recording');
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('a typed tail after the sentence with the link would be reported (the walker pins each split sentence to its exact text)', async () => {
    await edit();
    const sentence = screen.getByRole('link', { name: `${M}Settings › Camera and recording › Recording` }).parentElement;
    sentence.append(' HARDCODED TAIL');
    expect(check([], SENTENCES)).toContain('.');
  });

  test('a caregiver: the admin-only notes are phrases of their own (the help sentence has no link), and nothing offers Remove', async () => {
    await edit(FR_CAREGIVER);
    expect(screen.getByText(`${M}Only an admin can change sleep tracking, the bedtime window and the sleep camera.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Estimate this child's nightly sleep from their cameras' movement & sound. Wake-ups are also recorded (without alerting you) — an admin can change their length and retention.`)).toBeInTheDocument();
    expect(screen.getByText(/^§ Hold this child's motion and sound alerts until sleep is detected\..* Off by default\. Only an admin can change this setting\.$/)).toBeInTheDocument();
    expect(screen.getByText(/^§ A score from 0 to 100 for each night.* On by default\. Only an admin can change this setting\.$/)).toBeInTheDocument();
    expect(screen.getByText(`${M}Only an admin can change what the sleep report sends.`)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `${M}Remove child` })).toBeNull();
    expect(screen.queryByRole('link', { name: /Camera and recording/ })).toBeNull();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('the notes under the sleep camera: no camera is on, the chosen one is off, and a stored camera that is gone', async () => {
    await edit(FR_ADMIN, { ...KID, primary_camera_id: 'gone', primary_camera: null }, [CAM_ON, CAM_OFFLINE]);
    // All of these sit in one element beside each other, so they are matched by where they start.
    const notes = document.querySelector('#child-sleep-camera').parentElement.querySelector('.camera-tile__sub');
    expect(notes.textContent).toContain(`${M}No camera of this child is turned on, so nothing is measured right now.`);
    expect(notes.textContent).toContain(`${M}The chosen camera is turned off or no longer assigned, so the automatic choice is used until it is back.`);
    // A stored camera that is no longer among the options is still offered, named by the phrase for a camera that was removed.
    expect(screen.getByRole('option', { name: `${M}${M}A removed camera (unavailable)` })).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('adding a child: an admin gets the form titled "Add child"; a caregiver is told only an admin can', async () => {
    await show(allWords(childRoutes), { route: '/children/new', kids: [], cameras: [] });
    expect(screen.getByRole('heading', { name: `${M}Add child` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Add child` })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `${M}Remove child` })).toBeNull();
    expect(check([], SENTENCES).join(' | ')).toBe('');
    document.body.innerHTML = '';
    await show(allWords(childRoutes), { route: '/children/new', kids: [], cameras: [] }, FR_CAREGIVER);
    expect(screen.getByText(`${M}Only an admin can add a child. Ask an admin to add them.`)).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('a child still loading', async () => {
    await show(allWords(childRoutes), { route: '/children/kid-1/edit', kids: [], cameras: [] });
    expect(screen.getByText(`${M}Loading…`)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: `${M}Child` })).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('saving: the busy button says "Saving…"', async () => {
    vi.spyOn(api, 'put').mockImplementation(() => new Promise(() => {}));
    const { user } = await edit();
    await user.click(screen.getByRole('button', { name: `${M}Save changes` }));
    expect(await screen.findByRole('button', { name: `${M}Saving…` })).toBeDisabled();
  });

  test('a photo: "Remove" under it, "Saving photo…" while the request runs and "Photo saved ✓" after', async () => {
    let finish;
    vi.spyOn(api, 'put').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const { user } = await edit(FR_ADMIN, { ...EDIT_KID, photo: 'data:image/png;base64,AAA' });
    await user.click(screen.getByRole('button', { name: `${M}Remove` }));
    expect(await screen.findByText(`${M}Saving photo…`)).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
    await act(async () => { finish({}); });
    expect(await screen.findByText(`${M}Photo saved ✓`)).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('the Remove dialog: the warning is bold and names the child, the six things deleted, what is kept, "Are you sure?" and the buttons', async () => {
    const { user } = await edit();
    await user.click(screen.getByRole('button', { name: `${M}Remove child` }));
    const dialog = screen.getByRole('dialog', { name: `${M}Remove child` });
    expect(within(dialog).getByText(`${M}This will permanently delete everything for Child B.`).tagName).toBe('STRONG');
    for (const item of [
      'sleep nights and morning reviews, with their notes', 'bed transitions and their snapshot photos', 'the activity history their cameras recorded',
      'recordings, wake clips and timelapses, including the video files', 'heart rate and other readings from their ESPHome sensors', 'their profile, photo and sleep settings',
    ]) expect(within(dialog).getByText(`${M}${item}`)).toBeInTheDocument();
    expect(within(dialog).getByText(`${M}Are you sure?`).tagName).toBe('STRONG');
    expect(within(dialog).getByRole('button', { name: `${M}Cancel` })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: `${M}Remove` })).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });

  test('removing: "Removing…" while it runs, and the server\'s own refusal inside the dialog', async () => {
    let fail;
    vi.spyOn(api, 'del').mockImplementation(() => new Promise((resolve, reject) => { fail = reject; }));
    const { user } = await edit();
    await user.click(screen.getByRole('button', { name: `${M}Remove child` }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: `${M}Remove` }));
    expect(await screen.findByRole('button', { name: `${M}Removing…` })).toBeDisabled();
    await act(async () => { fail(new Error('A server message')); });
    expect(await screen.findByText('A server message')).toBeInTheDocument();
    expect(check([], SENTENCES).join(' | ')).toBe('');
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2c: the stub French reaches these screens as a person would read it', () => {
  test('★ reads in French: the plural count, the joined age in the translator\'s order, and French\'s "one" for zero cameras', async () => {
    const born = '2020-01-01';
    await show(wrapped(childRoutes), at('/', { kids: [{ ...KID, birthday: born }, KID_2], cameras: [CAM_ON, CAM_OFFLINE] }));
    const metas = [...document.querySelectorAll('.child-card__meta')].map((el) => el.textContent);
    // Child B: two cameras ("other"), the age FIRST as the French phrase orders it. Child A: none, which French counts as "one".
    expect(metas[0]).toBe(`${ageLabel(born)} · 2 caméras`);
    expect(metas[1]).toBe('0 caméra');
    expect(screen.getByRole('heading', { name: 'Enfants' })).toBeInTheDocument();
  });

  test('★ reads in French: the tile joins its two detection phrases in the translator\'s order, each in its own words', async () => {
    await show(wrapped(<ChildCameraTile cam={CAM_ON} onWatch={() => {}} />));
    // 'cameras.soundOff' and 'cameras.motionOn' are French here; the join puts sound first. Nothing else in the line is English.
    expect(document.querySelector('.child-cam__detect')).toHaveTextContent('Son coupé / Mouvement actif');
    expect(screen.getByRole('button', { name: 'Regarder en direct' })).toBeInTheDocument();
  });

  test('★ reads in French: a link and a bold name inside a sentence, wherever the translator put them', async () => {
    await show(wrapped(childRoutes), { route: '/children/kid-1/edit', kids: [{ ...KID, primary_camera_id: 'cam-1', primary_camera: { id: 'cam-1', name: 'Nursery' } }], cameras: [CAM_ON] });
    const link = screen.getByRole('link', { name: 'Réglages › Caméra et enregistrement › Enregistrement' });
    expect(link).toHaveAttribute('href', '/settings/recording');
    expect(link.parentElement).toHaveTextContent('Estime le sommeil de cet enfant. Durée et conservation : voir Réglages › Caméra et enregistrement › Enregistrement.');
    const strong = screen.getAllByText('Nursery').find((el) => el.tagName === 'STRONG');
    expect(strong.parentElement).toHaveTextContent('La caméra mesurée est Nursery.');
  });

  test('★ reads in French: the Remove dialog\'s bold warning and its two whole sentences', async () => {
    const { user } = await show(wrapped(childRoutes), { route: '/children/kid-1/edit', kids: [KID], cameras: [] });
    // 'childSettings.removeChild' is not among the stub's French words: the button reads English.
    await user.click(screen.getByRole('button', { name: 'Remove child' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Tout ce qui concerne Child B sera supprimé définitivement.').tagName).toBe('STRONG');
    expect(within(dialog).getByText('Êtes-vous sûr ?').tagName).toBe('STRONG');
    expect(within(dialog).getByText('Cela comprend :')).toBeInTheDocument();
  });

  test('★ reads in French: a camera that is turned off is named inside ONE phrase, and a colour has its own name', async () => {
    await show(wrapped(childRoutes), { route: '/children/kid-1/edit', kids: [{ ...KID, primary_camera_id: 'cam-2' }], cameras: [CAM_ON, { ...CAM_OFFLINE, disabled: 1 }] });
    expect(screen.getByRole('option', { name: 'Hall (éteinte)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Vert' })).toBeInTheDocument();
    // A colour the stub has no name for shows the English one, never a key.
    expect(screen.getByRole('button', { name: 'Blue' })).toBeInTheDocument();
  });

  test('★ reads in French: the log\'s footer has the file name inside it as code, and a row names its person in French', async () => {
    mockGet({ '/events': { events: [{ id: 'v4', camera_name: 'Nursery', type: 'snooze', created_at: '2026-08-30 09:00:00', detail: 'muted', actor_username: 'carer' }] } });
    await show(wrapped(<EventLog />));
    expect(await screen.findByText('Alertes coupées')).toBeInTheDocument();
    expect(screen.getByText('muted · par carer')).toBeInTheDocument();
    const code = document.querySelector('.event-log > .camera-tile__sub code');
    expect(code).toHaveTextContent('KNOWN-ISSUES.md');
    expect(code.parentElement).toHaveTextContent('Historique des caméras. Voir KNOWN-ISSUES.md pour en savoir plus.');
  });

  test('★ reads in French: the alert kind, the clip row\'s name and the expander', async () => {
    const ev = { id: 'e1', camera_id: 'c', camera_name: 'Nursery', type: 'motion', created_at: '2026-08-30 09:00:00', clip_status: 'ready' };
    await show(wrapped(<AlertList alerts={[ev, { ...ev, id: 'e2', clip_status: null }]} previewCount={1} />));
    expect(screen.getByText('Mouvement')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lire l’extrait de Nursery' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Voir toutes les alertes' })).toBeInTheDocument();
  });

  test('★ reads in French: the morning question puts its time inside the translated sentence', async () => {
    mockGet({ '/review/pending': { state: 'ask', night_date: '2026-08-29', wake_at: '2026-08-29 19:48:00' } });
    await show(wrapped(<MorningReviewCard childId="kid-1" fmtTime={() => '5:48 am'} />));
    expect(await screen.findByText('Réveil à 5:48 am. C’est bien ça ?')).toBeInTheDocument();
  });

  test('a phrase the language does not have shows English, never the key or a blank', async () => {
    await show(wrapped(childRoutes), { route: '/children/kid-1/edit', kids: [KID], cameras: [] });
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument();
    expect(screen.queryByText('childSettings.saveChanges')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\b(childSettings|childDetail|eventLog|recentAlerts|alerts|morningReview|childTile|childList|children)\.[a-zA-Z.]+/);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2c: our own messages re-translate when the language arrives', () => {
  // These screens KEEP a message in state: the log's "cleared" note, the morning question's failure line, and the photo's status. It is
  // set once, possibly before a slow language file lands; a finished sentence in state would stay English. The stub file waits on `gate`,
  // so the message is set in English first, and the message is set BEFORE the gate is released (2b-2's review found tests that set it after).
  function gated() {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    return { release, files: { '../locales/fr.json': async () => { await gate; return { default: FRENCH }; } } };
  }
  const settle = (g) => act(async () => { g.release(); });
  const later = (ui, g, options, who = FR_ADMIN) => renderAs(who, wrapped(ui, { files: g.files }), options);

  test('★ the recent-alerts note after a clear: English first, French when the words land', async () => {
    mockGet({ '/cameras/alerts': [] });
    const g = gated();
    const { user } = later(<RecentAlerts />, g);
    await user.click(await screen.findByRole('button', { name: 'Clear log' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Clear log' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Recent alerts cleared. Protected alerts are kept.');
    await settle(g);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Alertes récentes effacées. Les alertes protégées sont conservées.'));
  });

  test('★ the morning question\'s own failure line becomes French; a reason the request gave does not', async () => {
    mockGet({ '/review/pending': { state: 'ask', night_date: '2026-08-29', wake_at: '2026-08-29 19:48:00' }, '/review/2026-08-29': () => Promise.reject(new Error('')) });
    const g = gated();
    const { user } = later(<MorningReviewCard childId="kid-1" fmtTime={() => '5:48 am'} />, g);
    await user.click(await screen.findByRole('button', { name: 'That’s right' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
    await settle(g);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Enregistrement impossible'));
    mockGet({ '/review/pending': { state: 'ask', night_date: '2026-08-29', wake_at: '2026-08-29 19:48:00' }, '/review/2026-08-29': () => Promise.reject(new Error('A server message')) });
    await user.click(screen.getByRole('button', { name: 'That’s right' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('A server message'));
  });

  test('★ the photo status "Photo saved ✓" is kept as a state word, so it follows the language', async () => {
    let finish;
    vi.spyOn(api, 'put').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const g = gated();
    const { user } = later(childRoutes, g, { route: '/children/kid-1/edit', kids: [{ ...KID, photo: 'data:image/png;base64,AAA' }], cameras: [] });
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    await act(async () => { finish({}); });
    expect(await screen.findByText('Photo saved ✓')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText('Photo enregistrée ✓')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2c: a missing name never prints a literal {name}', () => {
  // The translator leaves `{name}` in the text when the value is null or undefined; the old template literals printed "undefined" or
  // nothing. Every phrase below takes a value an API field can lack, so each is passed `?? ''`. English, no provider: the guard is the same.
  test('★ a child with no name: the card, the page\'s buttons and "no alerts for ..." say nothing in its place', async () => {
    mockGet({ '/children/kid-x/sleep/live': { scope: 'last', night: { status: 'ok', asleep_minutes: 300 } }, '/cameras/alerts': [] });
    const nameless = { id: 'kid-x', birthday: null, color: '#7FBFA3', photo: null };
    renderAs(ADMIN, childRoutes, { route: '/', kids: [nameless], cameras: [] });
    await screen.findByText('5h 0m asleep');
    expect(document.querySelector('.child-card').getAttribute('aria-label')).not.toMatch(/[{}]/);
    document.body.innerHTML = '';
    renderAs(ADMIN, childRoutes, { route: '/children/kid-x', kids: [nameless], cameras: [] });
    await screen.findByText(/No alerts for/);
    for (const label of [...document.querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label'))) expect(label).not.toMatch(/[{}]/);
    expect(document.body.textContent).not.toMatch(/[{}]/);
    // With a photo the button is "View ...'s photo" instead of "Add a photo for ...".
    document.body.innerHTML = '';
    renderAs(ADMIN, childRoutes, { route: '/children/kid-x', kids: [{ ...nameless, photo: 'data:image/png;base64,AAA' }], cameras: [] });
    await screen.findByText(/No alerts for/);
    expect(screen.getByRole('button', { name: /^View .*photo$/ }).getAttribute('aria-label')).not.toMatch(/[{}]/);
  });

  test('★ a child with no name in the Remove dialog', async () => {
    const nameless = { id: 'kid-x', birthday: null, color: '#7FBFA3', photo: null, track_sleep: 1 };
    const { user } = renderAs(ADMIN, childRoutes, { route: '/children/kid-x/edit', kids: [nameless], cameras: [] });
    await user.click(await screen.findByRole('button', { name: 'Remove child' }));
    expect(screen.getByRole('dialog').textContent).not.toMatch(/[{}]/);
  });

  test('★ a camera with no name: the tile\'s gear, a turned-off camera in the sleep camera picker, and an alert\'s "Play clip from ..."', async () => {
    renderAs(ADMIN, <ChildCameraTile cam={{ id: 'c', statusLevel: 'live' }} onWatch={() => {}} onSettings={() => {}} />);
    expect(screen.getByRole('button', { name: /Camera settings for/ }).getAttribute('aria-label')).not.toMatch(/[{}]/);
    document.body.innerHTML = '';
    renderAs(ADMIN, <AlertList alerts={[{ id: 'e', camera_id: 'c', type: 'motion', created_at: '2026-08-30 09:00:00', clip_status: 'ready' }]} />);
    expect(screen.getByRole('button', { name: /Play clip from/ }).getAttribute('aria-label')).not.toMatch(/[{}]/);
    document.body.innerHTML = '';
    renderAs(ADMIN, childRoutes, { route: '/children/kid-1/edit', kids: [KID], cameras: [{ id: 'cam-1', child_id: 'kid-1', disabled: 1 }, { id: 'cam-2', child_id: 'kid-1' }] });
    const option = await screen.findByRole('option', { name: /\(turned off\)/ });
    expect(option.textContent).not.toMatch(/[{}]/);
  });
});

// ---------------------------------------------------------------------------------------------
describe('#1282 phase 2c: the English each moved phrase must still give', () => {
  // Every phrase that used to be assembled in code (a plural, a joined line, a name inside a sentence) gives the same English it gave.
  // The existing tests pin most of it; these are the ones assembled from several keys.
  test('the English of the composed lines is what the code used to build', async () => {
    mockGet({ '/children/kid-1/sleep/live': { scope: 'last', night: { status: 'ok', asleep_minutes: 432, score: { score: 82, band: 'good' } } } });
    renderAs(ADMIN, childRoutes, { route: '/', kids: [{ ...KID, birthday: '2020-01-01' }, KID_2], cameras: [CAM_ON, CAM_OFFLINE, { ...CAM_ON, id: 'c3', child_id: 'kid-2' }] });
    await screen.findByText('7h 12m asleep');
    const metas = [...document.querySelectorAll('.child-card__meta')].map((el) => el.textContent);
    expect(metas).toEqual([`2 cameras · ${ageLabel('2020-01-01')}`, '1 camera']);
  });

  test('the detection line, and the state words on a tile', () => {
    renderAs(ADMIN, <ChildCameraTile cam={{ ...CAM_ON, statusLevel: 'offline', detect_motion_enabled: 0, detect_sound_enabled: 1 }} onWatch={() => {}} />);
    expect(document.querySelector('.child-cam__detect')).toHaveTextContent('Motion off · Sound on');
    expect(document.querySelector('.child-cam__state')).toHaveTextContent('· Offline');
  });
});
