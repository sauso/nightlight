// The recording, detection and clip screens behind t() (issue #1282, translations phase 2e): General settings, Recording settings (the
// storage card and the "delete saved clips?" dialog included), the detection settings (motion, sound, alert schedule), Clip management,
// the recordings card, the timelapse card, the date filter, the clip player's delete and protect words, the "Recording and alerts"
// panel, and the words behind that panel (lib/recordingScope.js).
//
// THE ONE INVARIANT: an English install sees exactly what it saw before. That is NOT proved here: it is proved by the existing tests for
// these screens (settingsGeneral, settingsRecording, detectionSettings, soundCalibration, recordingScope, logsAndClips, mediaCards,
// protectClips, ...) running UNMODIFIED, by i18nKeys.test.js, and by the byte-comparison of every moved phrase against the source it
// replaced (in the PR). This file proves the OTHER half: that a language other than English really reaches these screens, through the
// real provider, signed in.
//
// THE CLAIMS, each with the test that fails without it:
//   - nothing these screens own stays hard-coded: every visible text, aria-label, title, placeholder and alt in every state reads from the
//     words (a stub language marks every phrase; a string typed into JSX shows up unmarked)               "★ every phrase ..."
//   - EVERY phrase of these screens was actually reached by those tests, both halves of every two-way phrase and both forms of every plural
//     (a state the tests never render proves nothing about it)                                              "★ every phrase was reached"
//   - a phrase that holds another phrase (the bold figures, the code and the em inside a sentence) is cut where the translator put it
//                                                                                                           "reads in French ..."
//   - a message the screen KEEPS in state is a key (or the server's text), so a language that arrives while it is on screen reaches it
//                                                                                                           "re-translates when the language arrives"
//   - a missing value reads as nothing, never as a literal {placeholder} or "null", and a count of exactly one is the singular
//                                                                                                           "a missing value ..."
//   - the shared helper (lib/recordingScope.js) answers English without a translator and the language's words with one, and a caller that
//     forgets to hand it the translator is caught (the stub words the phrases differently from English)  "the recording scope words ..."
//   - a key the language lacks shows English, never the key or a blank                                       "a phrase the language does not have"
//
// STUBBED, and why: only English is registered in production, so French exists here as a stub registry and stub word files passed to the
// provider (as in i18nLive.test.jsx). LEFT ENGLISH ON PURPOSE and not looked at by the walker (docs/translating.md): the camera's own
// recording, MQTT, ESPHome and push settings and the logs (phase 2f); the shared Modal's close button, the load-failed notice, the
// unsaved-changes notice, the two media players and the protect button and note (phase 2g); the server's own text (phase 4); and every
// date, time, number, size, duration and unit (phase 3). NOT TESTED: a real browser or device, the French draft itself (no fr.json ships),
// and right-to-left layout.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, act, within, fireEvent } from '@testing-library/react';
import { renderAs, ADMIN } from './helpers/render.jsx';
import { MARKED, markedWordsFor, unmarked, unmarkedAttributes } from './helpers/i18nWalk.jsx';
import SettingsGeneral from '../src/pages/SettingsGeneral.jsx';
import SettingsRecording from '../src/pages/SettingsRecording.jsx';
import { Routes, Route } from 'react-router-dom';
import DetectionSettings from '../src/pages/DetectionSettings.jsx';
import { __resetForTests } from '../src/lib/detectionSaves.js';
import ClipDatePicker from '../src/components/ClipDatePicker.jsx';
import ClipManagement from '../src/pages/ClipManagement.jsx';
import RecordingsCard from '../src/components/RecordingsCard.jsx';
import TimelapseCard from '../src/components/TimelapseCard.jsx';
import ClipPlayerModal, { deleteFailureText } from '../src/components/ClipPlayerModal.jsx';
import { describeSetup, describeReady } from '../src/lib/recordingScope.js';
import RecordingScopePanel from '../src/components/RecordingScopePanel.jsx';
import { I18nProvider } from '../src/lib/I18nContext.jsx';
import { createTranslator, ENGLISH } from '../src/lib/i18n.js';
import { api } from '../src/lib/api.js';

// DATES STAY ENGLISH IN THIS FILE, ON PURPOSE (translations phase 3a). This file proves the WORDS come from the word files, using a
// stub language that is registered as 'fr'; since phase 3a a real 'fr' also prints French weekday and month names, which would turn every
// expected "7:30 pm" into a different string and say nothing about the words. Dates follow the language in i18nDates.test.jsx and
// displayLocale.test.js, so here the display is pinned to the English one, exactly what these screens printed before phase 3.
vi.mock('../src/lib/displayLocale.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, displayLocale: () => real.ENGLISH_DISPLAY };
});

const REGISTRY = [
  { code: 'en', name: 'English', status: 'complete', dir: 'ltr', pdf: true, maintainer: 'project' },
  { code: 'fr', name: 'Français', status: 'partial', dir: 'ltr', pdf: true, maintainer: 'test' },
];
const FR_ADMIN = { ...ADMIN, language: 'fr' };
const M = MARKED;

// A stub French that translates SOME of the keys these screens use, deliberately missing most of them (to prove the fallback to
// English). Plurals follow French: 0 and 1 are "one". The sentences put the values where French would.
const FRENCH = {
  'settingsGeneral.heading': 'Réglages généraux',
  'settingsGeneral.timezone': 'Fuseau horaire',
  'settingsGeneral.saveChanges': 'Enregistrer',
  'settingsRecording.title': 'Enregistrement',
  'settingsRecording.storage.alertClipsCounted': { one: 'Clips d’alerte : {size} · {count} clip', many: 'Clips d’alerte : {size} · {count} clips', other: 'Clips d’alerte : {size} · {count} clips' },
  'settingsRecording.storage.savingTo': 'Enregistré dans {path}',
  'settingsRecording.ondemand.help': 'Appuyer sur Enregistrer garde aussi les secondes {before} votre appui.',
  'settingsRecording.ondemand.beforeWord': 'avant',
  'settingsRecording.delete.summary': 'Enregistrer supprime {clips} (environ {size}) tout de suite.',
  'settingsRecording.delete.clips': { one: '{count} clip d’alerte', many: '{count} clips d’alerte', other: '{count} clips d’alerte' },
  'settingsRecording.error.couldNotSave': 'Enregistrement impossible',
  'settingsRecording.error.keepDays': 'Le nombre de jours doit être un entier',
  'detection.title.motion': 'Détection de mouvement',
  'detection.calibration.levels': 'Sur les {minutes} dernières minutes le son a atteint en moyenne {avg} le niveau de la pièce, avec un pic {peak}.',
  'detection.calibration.dbAbove': '{db} dB au-dessus',
  'clipManagement.title': 'Gestion des clips',
  'clipManagement.count': { one: '{count} clip', many: '{count} clips', other: '{count} clips' },
  'clipManagement.skippedProtected': { one: '{count} clip protégé a été gardé', many: '{count} clips protégés ont été gardés', other: '{count} clips protégés ont été gardés' },
  'clipManagement.error.load': 'Chargement impossible',
  'clipManagement.error.delete': 'Suppression impossible',
  'clipManagement.playClip': 'Lire le clip de {camera}',
  'clipDatePicker.days': { one: '{count} jour', many: '{count} jours', other: '{count} jours' },
  'clipDatePicker.dayAvailable': '{day} : clips disponibles',
  'recordings.title': 'Enregistrements',
  'recordings.error.older': 'Impossible de charger les enregistrements plus anciens.',
  'recordings.error.delete': 'Suppression impossible.',
  'timelapse.title': 'Accéléré',
  'timelapse.play': '{meta}, lire l’accéléré',
  'clipPlayer.error.delete': 'Suppression impossible.',
  'clipPlayer.error.protect': 'Changement impossible.',
  'scopePanel.title': 'Enregistrement et alertes',
  'recordingScope.on': 'Activé',
  'recordingScope.off': 'Désactivé',
  'recordingScope.source.mqtt': 'Les événements de la caméra (MQTT)',
  'recordingScope.status.ready': 'Prêt',
  'recordingScope.wake.noteNot': 'Non éligible : {reasons}.',
  'recordingScope.reasonSeparator': ' ; ',
  'recordingScope.snooze.untilBy': 'Jusqu’à {time} par {name}',
};
const files = (words = FRENCH) => ({ '../locales/fr.json': async () => ({ default: words }) });

// Every key of the screens this change moved (what the "every phrase was reached" test checks) ...
const AREAS = /^(settingsGeneral|settingsRecording|detection|clipManagement|clip|clipPlayer|clipDatePicker|recordings|timelapse|scopePanel|recordingScope)\./;
// ... and the neighbours that appear inside those screens and are ALSO words (reused phrases, and the pieces earlier phases moved), so a
// string typed into one of these screens still stands out and a reused phrase is not reported as a leftover.
const MARKS = new RegExp(`${AREAS.source}|^(updatePast|audioLabel|protected)\\.|^settings\\.(hub|general\\.language)\\.|^settings\\.title$|^childSettings\\.trackSleep$|^settingsCamera\\.backLabel$|^language\\.partial$|^(cribZone|nav)\\.`);
const markedWords = markedWordsFor(AREAS);
const allMarked = markedWordsFor(MARKS);

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); }, removeItem: (k) => { data.delete(k); } };
}
const wrapped = (ui, props = {}) => (
  <I18nProvider registry={REGISTRY} files={files()} storage={memoryStorage()} browser={['en']} {...props}>{ui}</I18nProvider>
);
const allWords = (ui, props = {}) => wrapped(ui, { files: files(allMarked), ...props });

// ---------------------------------------------------------------------------------------------- what was on screen, for the coverage test
// Every text and attribute the walker looked at, from every state of every test below: the last test checks that each phrase of these
// areas (each plural form) is in it. It is the proof that a state was RENDERED, not just that the code for it exists.
const seen = new Set();
const squash = (text) => String(text).replace(/\s+/g, ' ').trim();
function record() {
  for (const el of document.body.querySelectorAll('*')) {
    if (el.textContent.length < 3000) seen.add(squash(el.textContent));
    for (const name of ['aria-label', 'title', 'placeholder', 'alt']) if (el.hasAttribute(name)) seen.add(squash(el.getAttribute(name)));
  }
}
// EVERY change of the page is recorded (once per batch of changes), so a state a test looks at and then unmounts, or one that is on screen
// for a moment (a "Saving…" label), is in the set.
let watcher = null;
beforeEach(() => {
  let queued = false;
  watcher = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; record(); });
  });
  watcher.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
});
afterEach(() => { record(); watcher?.disconnect(); });

// What may stay unmarked: a FORMATTED VALUE holds no word (a size, a clock time, a duration, a number, a unit), so a text made only of
// those is not a phrase (all phase 3, left exactly as they were). Names that came from data are listed by hand.
const VALUE = /\d+:\d\d\s?[ap]m|\d+h|\d+m|\d+s|\d+(?:\.\d+)?|\b[KMG]B\b|bpm|dB|\/min|°[CF]|\b[ap]m\b|(?<=\d)[ap]\b/gi;
const valueOnly = (text) => text.replace(VALUE, '').replace(/[\s–—·%,.:/→-]/g, '') === '';
const DATA = ['✕', 'English','Child A', 'Bed cam', 'Door cam', 'Nightlight', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'UTC', 'Australia/Melbourne'];
// The shared parts' own words, English until 2g (docs/translating.md), not this change's: the Modal's close button, the unsaved-changes
// notice, the load-failed notice and the media players' buttons.
// The timezone names in General settings' picker are data (IANA names).
const IANA = /^[A-Za-z_]+\/[\w+\-/]+$/;
const CHROME = /^aria-label: (Close|Back to .*)$/;
// Everything in `root` that is not a marked phrase, a formatted value or a name. `extra` is data the test knows is on screen.
function leftovers(root = document.body, extra = [], options = {}) {
  const data = [...DATA, ...extra];
  record();
  // A sentence with bold (or code, or em) in it reaches the page as several text nodes and only the first carries the marker, so each
  // element that holds one is listed whole (i18nWalk's splitSentences). The tests that have one ALSO assert its exact text.
  const bolded = [...root.querySelectorAll('*')].filter((el) => el.querySelector(':scope > strong, :scope > code, :scope > em')).map((el) => el.textContent.trim());
  const found = [...unmarked(root, data, { splitSentences: bolded, ...options }), ...unmarkedAttributes(root, data)];
  return [...new Set(found)].filter((text) => !valueOnly(text) && !CHROME.test(text) && !IANA.test(text) && !FORMATTED_DATES.test(text.replace(/^(aria-label|title): /, '')));
}

// The words have arrived once something on screen carries the marker (a text, or an aria-label for the pieces that draw no text).
const ready = () => waitFor(() => expect(document.body.textContent.includes(M.trim()) || document.querySelector('[aria-label^="' + M.trim() + '"]') !== null).toBe(true));
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
// A late language: the stub file waits on a gate. The tests below put their message on screen BEFORE they release it.
function gated(words = allMarked) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  return { release, files: { '../locales/fr.json': async () => { await gate; return { default: words }; } } };
}
const settle = (g) => act(async () => { g.release(); await new Promise((r) => setTimeout(r, 30)); });

afterEach(() => { vi.restoreAllMocks(); });

// ================================================================================================================ General settings
describe('#1282 phase 2e: ★ every phrase of General settings comes from the words', () => {
  const view = async (props = {}, options = {}) => {
    vi.spyOn(api, 'put').mockResolvedValue({});
    const rendered = renderAs(FR_ADMIN, allWords(<SettingsGeneral />, props), { settings: { language: 'fr' }, ...options });
    await ready();
    await flush();
    return rendered;
  };

  test('the page: its title and back link (the Settings hub\'s own phrases), the three cards, the language card and Save', async () => {
    await view();
    expect(screen.getByRole('heading', { name: `${M}General settings` })).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}App name`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Timezone`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Use this device's timezone` })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: `${M}Temperature unit` })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: `${M}Temperature unit` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Save changes` })).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });

  test('saving: "Saving…" while the request is out, then "Saved ✓"', async () => {
    let finish;
    const { user } = await view();
    api.put.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await user.click(screen.getByRole('button', { name: `${M}Save changes` }));
    expect(await screen.findByRole('button', { name: `${M}Saving…` })).toBeDisabled();
    await act(async () => { finish({}); });
    expect(await screen.findByText(`${M}Saved ✓`)).toBeInTheDocument();
    expect(leftovers()).toEqual([]);
  });

  test('a save the server refused shows the server\'s own words as they came, a language save that failed likewise', async () => {
    const { user } = await view();
    api.put.mockRejectedValueOnce(new Error('Timezone is not valid'));
    await user.click(screen.getByRole('button', { name: `${M}Save changes` }));
    expect(await screen.findByText('Timezone is not valid')).toBeInTheDocument();
    expect(leftovers(document.body, ['Timezone is not valid'])).toEqual([]);
    api.put.mockRejectedValueOnce(new Error('Language is not offered'));
    await user.selectOptions(screen.getByRole('combobox', { name: `${M}Default language` }), 'en');
    expect(await screen.findByText('Language is not offered')).toBeInTheDocument();
    expect(leftovers(document.body, ['Timezone is not valid', 'Language is not offered'])).toEqual([]);
  });

  test('a failure with no words at all shows no banner (an empty one would be a visible change)', async () => {
    const { user, container } = await view();
    api.put.mockRejectedValueOnce(new Error(''));
    await user.click(screen.getByRole('button', { name: `${M}Save changes` }));
    await flush();
    expect(container.querySelector('.error-banner')).toBeNull();
  });
});

// ================================================================================================================ Recording settings
const GB = 1024 ** 3;
const MB = 1024 ** 2;
const FULL_SETTINGS = {
  clip_pre_roll_s: 5, clip_post_roll_s: 15, clip_retention_days: 14, clip_retention_max_gb: 5, wake_clips_enabled: true, wake_clip_seconds: 30,
  wake_clip_retention_days: 14, ondemand_enabled: true, ondemand_pre_roll_s: 30, ondemand_max_duration_s: 120, language: 'fr',
};
const PREVIEW_NONE = { storageReady: true, count: 0, bytes: 0, oldestAt: null, byAge: { count: 0, bytes: 0 }, bySize: { count: 0, bytes: 0 } };
const PREVIEW_SOME = { storageReady: true, count: 3, bytes: 3 * GB, oldestAt: '2026-09-01 08:30:00', byAge: { count: 3, bytes: 3 * GB }, bySize: { count: 0, bytes: 0 } };
const STORAGE = {
  ok: true, path: '/data/clips', usedBytes: 1.5 * GB, clipCount: 4, manualRecordings: { count: 2, bytes: 200 * MB }, wakeClips: { count: 3, bytes: 50 * MB },
  protectedAlertClips: 1, protectedAlertBytes: 10 * MB, protectedWakeClips: 1, protectedWakeBytes: 5 * MB, freeBytes: 10 * GB,
};

describe('#1282 phase 2e: ★ every phrase of Recording settings comes from the words', () => {
  // `routes`: the answer to each of the two reads the page makes (the storage readout and the dry run of a retention change).
  async function recording({ storage = STORAGE, preview = PREVIEW_NONE, settings = FULL_SETTINGS, wrap = allWords } = {}) {
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (String(path).includes('clip-retention-preview')) {
        if (preview instanceof Error) throw preview;
        return preview;
      }
      if (storage instanceof Error) throw storage;
      return storage;
    });
    vi.spyOn(api, 'put').mockResolvedValue({});
    const rendered = renderAs(FR_ADMIN, wrap(<SettingsRecording />), { settings });
    await ready();
    await flush();
    return rendered;
  }
  const lower = async (user, value = '7') => {
    const field = screen.getByLabelText(`${M}Keep clips for (days)`);
    await user.clear(field);
    await user.type(field, value);
    await user.click(screen.getByRole('button', { name: `${M}Save changes` }));
  };

  test('the page: the title and back link, the three cards and Save, every field and its help, with every switch on', async () => {
    await recording();
    expect(screen.getByRole('heading', { name: `${M}Recording` })).toBeInTheDocument();
    for (const label of ['Pre-roll (seconds)', 'Post-roll (seconds)', 'Keep clips for (days)', 'Storage cap (GB)', 'Clip length (seconds)',
      'Keep wake clips for (days)', 'Capture before (seconds)', 'Auto-stop after (seconds)']) {
      expect(screen.getByLabelText(`${M}${label}`)).toBeInTheDocument();
    }
    expect(screen.getByText(`${M}Listen for crying, coughing and talking in alert clips`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Record wake-ups without alerting`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Show a Record button on each camera`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Save changes` })).toBeInTheDocument();
    expect(leftovers(document.body, ['/data/clips'])).toEqual([]);
  });

  test('★ a sentence with a bold clause in it is cut where the translator put the clause (the retention help, the wake clip scope, the on-demand help)', async () => {
    const { container } = await recording();
    const own = [...container.querySelectorAll('strong')].find((el) => el.textContent === `${M}This does not apply to your own recordings below`);
    expect(own).toBeTruthy();
    expect(own.parentElement.textContent).toContain(`${M}Oldest clips are deleted once either limit is passed`);
    const scope = [...container.querySelectorAll('strong')].find((el) => el.textContent === `${M}Track sleep`);
    expect(scope).toBeTruthy();
    // The words around the bold name are the language's too (leftovers() lists a sentence that holds bold whole, so only this pins them).
    expect(scope.parentElement.textContent).toContain(`${M}Only for children with ${M}Track sleep on, and only once your child is asleep`);
    expect(scope.parentElement.textContent).toContain(`Longer clips use proportionally more disk (0 days keeps them forever).`);
    // The word "before" sits in an <em> inside its sentence, as it always did.
    const before = container.querySelector('em');
    expect(before.textContent).toBe(`${M}before`);
    expect(before.parentElement.textContent).toContain(`${M}Pressing Record also saves the seconds `);
  });

  test('wake clips and on-demand recording switched off: only their switch and its one line stay', async () => {
    await recording({ settings: { ...FULL_SETTINGS, wake_clips_enabled: false, ondemand_enabled: false } });
    expect(screen.queryByLabelText(`${M}Clip length (seconds)`)).toBeNull();
    expect(screen.queryByLabelText(`${M}Capture before (seconds)`)).toBeNull();
    expect(screen.getByText(`${M}Save a short clip when your child wakes, and send nothing.`)).toBeInTheDocument();
    expect(leftovers(document.body, ['/data/clips'])).toEqual([]);
  });

  test('★ the storage card, every line: counts, protected clips, free space, and the path as code inside its sentence', async () => {
    const { container } = await recording();
    const text = container.querySelector('.storage-readout').textContent;
    expect(text).toContain(`${M}Alert clips: 1.50 GB · 4 clips`);
    expect(text).toContain(`${M}Manual recordings: 200 MB · 2 recordings`);
    expect(text).toContain(`${M}Wake clips: 50 MB · 3 clips (of which 1 protected)`);
    expect(text).toContain(`${M}Protected: 2 clips, 15 MB (not counted toward the cap)`);
    expect(text).toContain(`${M}Total of the three: 1.74 GB · 10.00 GB free`);
    expect(container.querySelector('.storage-readout code').textContent).toBe('/data/clips');
    expect(text).toContain(`${M}Saving to /data/clips`);
    expect(leftovers(document.body, ['/data/clips'])).toEqual([]);
  });

  test('the storage card, the other way of every two-way line (no count of alert clips, no protected wake clips, no free space, a path that is not mounted)', async () => {
    const { container } = await recording({
      storage: { ...STORAGE, ok: false, clipCount: undefined, protectedWakeClips: 0, protectedAlertClips: 0, protectedAlertBytes: 0, protectedWakeBytes: 0, freeBytes: undefined },
    });
    const text = container.querySelector('.storage-readout').textContent;
    expect(text).toContain(`${M}Alert clips: 1.50 GB`);
    expect(text).not.toContain('Protected:');
    expect(text).toContain(`${M}Wake clips: 50 MB · 3 clips`);
    expect(text).toContain(`${M}Total of the three: 1.74 GB`);
    expect(text).toContain(`${M}Saving to /data/clips — ⚠ not a mapped volume; recording is disabled until this path is mounted`);
    expect(leftovers(document.body, ['/data/clips'])).toEqual([]);
  });

  test('★ a count of exactly one is the singular in every line of the card, and the singular dialog line', async () => {
    const { container } = await recording({
      storage: { ...STORAGE, clipCount: 1, manualRecordings: { count: 1, bytes: MB }, wakeClips: { count: 1, bytes: MB }, protectedAlertClips: 0, protectedAlertBytes: 0, protectedWakeClips: 1, freeBytes: undefined },
    });
    const text = container.querySelector('.storage-readout').textContent;
    expect(text).toContain(`${M}Alert clips: 1.50 GB · 1 clip`);
    expect(text).not.toMatch(/· 1 clips/);
    expect(text).toContain(`${M}Manual recordings: 1 MB · 1 recording`);
    expect(text).not.toMatch(/1 recordings/);
    expect(text).toContain(`${M}Wake clips: 1 MB · 1 clip (of which 1 protected)`);
    expect(text).toContain(`${M}Protected: 1 clip, 5 MB`);
    expect(text).not.toMatch(/1 clips/);
  });

  test('a count that is missing reads as 0, not as a literal {placeholder}', async () => {
    const { container } = await recording({ storage: { ok: true, path: '/data/clips', usedBytes: 0, manualRecordings: {}, wakeClips: {} } });
    const text = container.querySelector('.storage-readout').textContent;
    // French's own rule: 0 takes the singular ("0 recording"), so the page is asked for the count it would read, not for English's plural.
    expect(text).toMatch(/§ Manual recordings: [^·]*· 0 recording/);
    expect(text).toMatch(/§ Wake clips: [^·]*· 0 clip/);
    expect(text).not.toMatch(/\{[A-Za-z]+\}|undefined|NaN/);
  });

  test('a path that is missing reads as nothing, as the old <code> did', async () => {
    const { container } = await recording({ storage: { ...STORAGE, path: undefined } });
    expect(container.querySelector('.storage-readout code').textContent).toBe('');
    expect(container.querySelector('.storage-readout').textContent).not.toMatch(/undefined|null/);
  });

  test('storage that cannot be read: the card says so and offers Retry', async () => {
    const { user } = await recording({ storage: new Error('down') });
    expect(screen.getByText(`${M}Storage details unavailable.`)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${M}Retry` }));
    expect(leftovers()).toEqual([]);
  });

  test('saving and saved: the one button carries both words', async () => {
    let finish;
    const { user } = await recording();
    api.put.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await user.click(screen.getByRole('button', { name: `${M}Save changes` }));
    expect(await screen.findByRole('button', { name: `${M}Saving…` })).toBeDisabled();
    await act(async () => { finish({}); });
    await waitFor(() => expect(screen.getByText(`${M}Saved ✓`, { selector: '.saved-banner' })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: `${M}Saved ✓` })).toBeInTheDocument();
    expect(leftovers(document.body, ['/data/clips'])).toEqual([]);
  });

  test('★ a limit out of range is refused with the page\'s own sentence, for each of the two limits', async () => {
    await recording();
    // fireEvent, not typing: submitting the form directly skips the browser's own min/max check, which is what the page's sentence is for.
    const field = screen.getByLabelText(`${M}Keep clips for (days)`);
    fireEvent.change(field, { target: { value: '999' } });
    fireEvent.submit(field.closest('form'));
    expect(await screen.findByText(`${M}Keep clips for must be a whole number between 0 and 365 days (0 = no day limit)`)).toBeInTheDocument();
    fireEvent.change(field, { target: { value: '14' } });
    const cap = screen.getByLabelText(`${M}Storage cap (GB)`);
    fireEvent.change(cap, { target: { value: '5000' } });
    fireEvent.submit(field.closest('form'));
    expect(await screen.findByText(`${M}Storage cap must be a whole number between 0 and 2000 GB (0 = no size limit)`)).toBeInTheDocument();
    expect(api.put).not.toHaveBeenCalled();
  });

  test('★ a save that failed: the server\'s own words, or the page\'s own sentence when it said nothing', async () => {
    const { user } = await recording();
    api.put.mockRejectedValueOnce(new Error('Retention is locked'));
    await user.click(screen.getByRole('button', { name: `${M}Save changes` }));
    expect(await screen.findByText('Retention is locked')).toBeInTheDocument();
    api.put.mockRejectedValueOnce(new Error(''));
    await user.click(screen.getByRole('button', { name: `${M}Save changes` }));
    expect(await screen.findByText(`${M}Could not save`)).toBeInTheDocument();
    expect(screen.queryByText('Retention is locked')).toBeNull();
  });

  test('★ the "delete saved clips?" dialog: the summary with the day of the oldest, the help and both buttons', async () => {
    const { user } = await recording({ preview: PREVIEW_SOME });
    await lower(user);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: `${M}Delete saved clips?` })).toBeInTheDocument();
    expect(dialog.textContent).toContain(`${M}Saving these limits deletes ${M}`);
    expect(dialog.textContent).toMatch(/3 alert clips/);
    expect(dialog.textContent).toMatch(/about\s*3\.00 GB/);
    expect(dialog.textContent).toMatch(/the oldest is from/);
    expect(within(dialog).getByRole('button', { name: `${M}Cancel` })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: `${M}Save and delete clips` })).toBeInTheDocument();
    expect(within(dialog).getByText(`${M}The alerts and their pictures stay; only the video goes. Deleted clips can't be got back.`)).toBeInTheDocument();
    expect(leftovers(dialog)).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: `${M}Cancel` }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('the dialog without a day for the oldest clip, and with exactly one clip (the singular)', async () => {
    const { user } = await recording({ preview: { ...PREVIEW_SOME, count: 1, bytes: 5 * MB, oldestAt: null } });
    await lower(user);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toMatch(/Saving these limits deletes\s*§ 1 alert clip\s*\(about/);
    expect(dialog.textContent).not.toMatch(/the oldest is from/);
    expect(dialog.textContent).not.toMatch(/1 alert clips/);
    expect(leftovers(dialog)).toEqual([]);
  });

  test('the dialog when the check could not be made, and when clip storage is down', async () => {
    const first = await recording({ preview: new Error('x') });
    await lower(first.user);
    expect(await screen.findByText(`${M}We couldn't check how many clips these limits would delete. Saving a changed limit deletes the clips outside it straight away.`)).toBeInTheDocument();
    first.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    const second = await recording({ preview: { ...PREVIEW_NONE, storageReady: false } });
    await lower(second.user);
    expect(await screen.findByText(`${M}Clip storage isn't available right now, so nothing is deleted until it is. Once it is back, clips outside these limits are deleted.`)).toBeInTheDocument();
    expect(leftovers(screen.getByRole('dialog'))).toEqual([]);
  });

  test('"Saving…" on the dialog\'s own button while the save is out', async () => {
    let finish;
    const { user } = await recording({ preview: PREVIEW_SOME });
    await lower(user);
    const dialog = await screen.findByRole('dialog');
    api.put.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await user.click(within(dialog).getByRole('button', { name: `${M}Save and delete clips` }));
    expect(await within(dialog).findByRole('button', { name: `${M}Saving…` })).toBeDisabled();
    await act(async () => { finish({}); });
  });

  test('a save that failed inside the dialog is shown inside it: the server\'s words, or the page\'s own sentence', async () => {
    const { user } = await recording({ preview: PREVIEW_SOME });
    await lower(user);
    const dialog = await screen.findByRole('dialog');
    api.put.mockRejectedValueOnce(new Error('Disk is read-only'));
    await user.click(within(dialog).getByRole('button', { name: `${M}Save and delete clips` }));
    expect(await within(dialog).findByText('Disk is read-only')).toBeInTheDocument();
    api.put.mockRejectedValueOnce(new Error(''));
    await user.click(within(dialog).getByRole('button', { name: `${M}Save and delete clips` }));
    expect(await within(dialog).findByText(`${M}Could not save`)).toBeInTheDocument();
  });
});

// ================================================================================================================ Detection settings
const NOW = Date.parse('2026-10-14T12:00:00Z');
// A history row `minsAgo` minutes before NOW, in the 'YYYY-MM-DD HH:MM:SS' UTC shape the API returns.
const historyRow = (minsAgo, over = {}) => ({
  t: new Date(NOW - minsAgo * 60000).toISOString().slice(0, 19).replace('T', ' '),
  sound_level: 3.2, sound_peak: 9.4, sound_windows: 300, ...over,
});
const CAM = {
  id: 'cam-1', name: 'Nursery', detect_motion_enabled: 1, detect_sensitivity: 88, detect_cooldown_s: 45, detect_confirm_s: 7,
  detect_schedule_enabled: 1, detect_start: 1140, detect_end: 400, detect_source: 'framediff', detect_zone: [],
  motion_mqtt_topic: 'cam/motion', motion_mqtt_value: 'ON', snapshot_url: '', detect_sound_enabled: 1, sound_sensitivity: 50,
  sound_confirm_s: 6, sound_cooldown_s: 200, detect_record_clips: 1, onvif_motion_capable: 0,
};
// What on these screens is data or a value, not a phrase: the camera's name, the placeholder that is a web address, the example topic.
const CAM_DATA = ['Nursery', 'http://camera/snapshot.jpg', '19:00', '06:40'];

describe('#1282 phase 2e: ★ every phrase of the detection settings comes from the words', () => {
  const route = (kind, cam = CAM) => `/cameras/${cam.id}/${kind}`;
  async function screenFor(kind, cam = CAM, options = {}) {
    vi.spyOn(api, 'put').mockResolvedValue({});
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      if (String(path).includes('activity-history')) {
        if (options.history instanceof Error) throw options.history;
        return { hours: 1, samples: options.history ?? [] };
      }
      return {};
    });
    const rendered = renderAs(FR_ADMIN, allWords(<Routes><Route path="/cameras/:id/:kind" element={<DetectionSettings />} /></Routes>),
      { cameras: [cam], route: route(kind, cam), settings: { language: 'fr' }, ...options.render });
    await ready();
    await flush();
    return rendered;
  }
  beforeEach(() => { __resetForTests(); vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); });

  test('the motion screen on Nightlight\'s own source: the title, the source, the slider, the timing, the alert image, the bed area, recording', async () => {
    await screenFor('motion');
    expect(screen.getByRole('heading', { name: `${M}Motion detection` })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: `${M}Detection source` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Nightlight watches the stream and diffs frames. Works on any camera; uses some server CPU.`)).toBeInTheDocument();
    // The slider's label is ONE phrase around the name and the number.
    expect(screen.getByText(`${M}${M}Sensitivity: 88`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Less sensitive`)).toBeInTheDocument();
    expect(screen.getByText(`${M}More sensitive`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Confirm (seconds)`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Cooldown (seconds)`)).toBeInTheDocument();
    expect(screen.getByText(/^§ Movement must persist for the confirm delay/)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Alert image URL (optional)`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Alert image password (optional)`)).toHaveAttribute('placeholder', `${M}Only if the endpoint needs one`);
    expect(screen.getByText(/^§ If the snapshot endpoint needs a username and password/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: `${M}Bed area` })).toBeInTheDocument();
    expect(screen.getByText(/^§ Limit motion detection — and sleep tracking — to the bed/)).toBeInTheDocument();
    expect(screen.getByText(`${M}Save a clip when triggered`)).toBeInTheDocument();
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
  });

  test('a saved password: the label, the placeholder and the help each say so', async () => {
    await screenFor('motion', { ...CAM, snapshot_has_password: 1 });
    expect(screen.getByLabelText(`${M}Alert image password (saved)`)).toHaveAttribute('placeholder', `${M}Leave blank to keep the saved password`);
    expect(screen.getByText(/^§ A password is saved for this endpoint\./)).toBeInTheDocument();
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
  });

  test('the camera\'s own motion over MQTT: the topic and value fields with their placeholders and help, the other timing and bed help', async () => {
    await screenFor('motion', { ...CAM, detect_source: 'mqtt' });
    expect(screen.getByRole('button', { name: `${M}Camera via MQTT` })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/^§ The camera detects motion itself and publishes it over MQTT/)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}Motion MQTT topic`)).toHaveAttribute('placeholder', `${M}e.g. thingino/livingroom/motion`);
    expect(screen.getByLabelText(`${M}Motion value (optional)`)).toHaveAttribute('placeholder', `${M}auto: ON / true / {"motion":true}`);
    expect(screen.getByText(`${M}Leave blank to auto-recognise ON / true / 1 / "motion" / {"motion":true}.`)).toBeInTheDocument();
    expect(screen.getByText(/^§ Cooldown is the minimum gap between alerts/)).toBeInTheDocument();
    expect(screen.getByText(/^§ For sleep tracking: limit the movement signal to the bed/)).toBeInTheDocument();
    expect(screen.queryByText(`${M}${M}Sensitivity: 88`)).toBeNull();
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
  });

  test('the camera\'s own motion over ONVIF: the third source button and its help (a camera that advertises it, and one stuck on it)', async () => {
    const first = await screenFor('motion', { ...CAM, onvif_motion_capable: 1 });
    expect(screen.getByRole('button', { name: `${M}Camera via ONVIF` })).toHaveAttribute('aria-pressed', 'false');
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
    first.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    await screenFor('motion', { ...CAM, detect_source: 'onvif' });
    expect(screen.getByRole('button', { name: `${M}Camera via ONVIF` })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/^§ The camera detects motion itself and reports it over ONVIF/)).toBeInTheDocument();
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
  });

  test('motion off: the one line that says how to turn it on', async () => {
    await screenFor('motion', { ...CAM, detect_motion_enabled: 0 });
    expect(screen.getByText(`${M}Turn on to configure how motion is detected and when it alerts.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Off by default — watches this camera's video for movement.`)).toBeInTheDocument();
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
  });

  test('the sound screen: the title, the help with its bold clause, the slider, the timing and its disclosure, the calibration title', async () => {
    const { container, user } = await screenFor('sound', CAM, { history: [historyRow(1)] });
    expect(screen.getByRole('heading', { name: `${M}Sound detection` })).toBeInTheDocument();
    const ambient = [...container.querySelectorAll('strong')].find((el) => el.textContent === `${M}above the room's ambient level`);
    expect(ambient).toBeTruthy();
    expect(ambient.parentElement.textContent).toMatch(/^§ Alerts when sound stays /);
    expect(screen.getByText(`${M}${M}Sensitivity: 50`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Needs loud noise`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Triggers easily`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Needs a camera with a microphone.`)).toBeInTheDocument();
    expect(screen.getByText(/^§ Sound must persist for the confirm delay/)).toBeInTheDocument();
    expect(screen.queryByText(/^§ Longer than motion by default/)).toBeNull();
    await user.click(screen.getByRole('button', { name: `${M}More about timing` }));
    expect(screen.getByText(/^§ Longer than motion by default/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: `${M}Calibration` })).toBeInTheDocument();
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
  });

  test('★ the calibration box in every state: checking, a failure, no readings, listening with no figure, and listening with the levels', async () => {
    // Checking: the request has not answered.
    vi.spyOn(api, 'get').mockReturnValue(new Promise(() => {}));
    vi.spyOn(api, 'put').mockResolvedValue({});
    const first = renderAs(FR_ADMIN, allWords(<Routes><Route path="/cameras/:id/:kind" element={<DetectionSettings />} /></Routes>),
      { cameras: [CAM], route: route('sound'), settings: { language: 'fr' } });
    await ready();
    expect(await screen.findByText(`${M}Checking…`)).toBeInTheDocument();
    first.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    // A failure.
    const failed = await screenFor('sound', CAM, { history: new Error('x') });
    expect(await screen.findByText(`${M}Couldn’t read the recent sound levels. The detector itself is not affected.`)).toBeInTheDocument();
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
    failed.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    // No readings at all.
    const none = await screenFor('sound', CAM, { history: [] });
    expect(screen.getByText(`${M}No sound readings yet.`)).toBeInTheDocument();
    expect(screen.getByText(/^§ After the detector starts, or after you change a setting here/)).toBeInTheDocument();
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
    none.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    // Listening but quiet for five minutes: no figure.
    const quiet = await screenFor('sound', CAM, { history: [historyRow(7)] });
    expect(screen.getByText(`${M}Listening.`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Sound readings are coming in.`, { exact: false })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/the sound averaged/);
    quiet.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    // Listening, with the levels in one sentence and three bold figures.
    const { container } = await screenFor('sound', CAM, { history: [historyRow(1)] });
    const status = container.querySelector('[role="status"]');
    expect(status.textContent).toContain(`${M}Over the last 5 minutes the sound averaged ${M}3.2 dB above`);
    expect([...status.querySelectorAll('strong')].map((el) => el.textContent)).toEqual([`${M}Listening.`, `${M}3.2 dB above`, `${M}9.4 dB above`, '11 dB']);
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
  });

  test('the limits card: the first limit, then the other four on demand, with this camera\'s own cooldown in the sentence', async () => {
    const { user } = await screenFor('sound', CAM, { history: [] });
    expect(screen.getByRole('heading', { name: `${M}What this detector can and can’t do` })).toBeInTheDocument();
    expect(screen.getByText(`${M}It measures loudness, not crying.`)).toBeInTheDocument();
    expect(screen.queryByText(`${M}It learns the room’s level at the start.`)).toBeNull();
    await user.click(screen.getByRole('button', { name: `${M}Show the other four` }));
    for (const lead of ['It learns the room’s level at the start.', 'A steady noise stops alerting.', 'Sustained noise may not alert again.', 'The level can be relearned.']) {
      expect(screen.getByText(`${M}${lead}`)).toBeInTheDocument();
    }
    expect(screen.getByText(`${M}After an alert there is a 200-second wait`, { exact: false })).toBeInTheDocument();
    // Each limit is a bold lead and a body, and leftovers() lists a line that holds bold whole: the body of every one is asserted as a
    // marked phrase here, so a body typed back into the JSX as English fails.
    for (const body of ['It can’t tell a cry from speech', 'That takes about 5 seconds of listening.', 'A sound that stays well above the alert level',
      'After an alert there is a 200-second wait', 'If the detector restarts, for example when the camera reconnects']) {
      expect(document.body.textContent, body).toContain(`${M}${body}`);
    }
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
  });

  test('★ a cooldown that is blank while being typed reads as nothing, never "undefined" or a literal {seconds}', async () => {
    const { user } = await screenFor('sound', CAM, { history: [] });
    await user.click(screen.getByRole('button', { name: `${M}Show the other four` }));
    fireEvent.change(screen.getByLabelText(`${M}Cooldown (seconds)`), { target: { value: '' } });
    const item = screen.getByText(`${M}Sustained noise may not alert again.`).closest('li');
    expect(item.textContent).toContain(`${M}After an alert there is a -second wait`);
    expect(item.textContent).not.toMatch(/undefined|null|NaN|\{seconds\}/);
  });

  test('sound off: the one line that says how to turn it on, and neither the calibration nor the limits', async () => {
    await screenFor('sound', { ...CAM, detect_sound_enabled: 0 });
    expect(screen.getByText(`${M}Turn on to alert when sound stays above the room's ambient level.`)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: `${M}Calibration` })).toBeNull();
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
  });

  test('the schedule screen: the switch, the window and its help; and off, "Alerting 24/7."', async () => {
    const first = await screenFor('schedule');
    expect(screen.getByRole('heading', { name: `${M}Alert schedule` })).toBeInTheDocument();
    expect(screen.getByText(`${M}Only alert during set hours`)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: `${M}Active hours` })).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}From`)).toBeInTheDocument();
    expect(screen.getByLabelText(`${M}To`)).toBeInTheDocument();
    expect(screen.getByText(/^§ Overnight windows work\./)).toBeInTheDocument();
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
    first.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    await screenFor('schedule', { ...CAM, detect_schedule_enabled: 0 });
    expect(screen.getByText(`${M}Alerting 24/7.`)).toBeInTheDocument();
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
  });

  test('the camera list has not arrived: "Loading…" under the title, in the words', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({});
    renderAs(FR_ADMIN, allWords(<Routes><Route path="/cameras/:id/:kind" element={<DetectionSettings />} /></Routes>),
      { cameras: [], camerasLoaded: false, route: route('motion'), settings: { language: 'fr' } });
    await ready();
    expect(screen.getByText(`${M}Loading…`)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: `${M}Motion detection` })).toBeInTheDocument();
  });
});

// The save flag needs the real debounce (700 ms), so it runs on real timers.
describe('#1282 phase 2e: ★ the detection save flag: Saving…, Saved ✓, and a failure with its retry', () => {
  beforeEach(() => { __resetForTests(); });
  const SETTLE = { timeout: 4000 };
  const mount = () => {
    vi.spyOn(api, 'get').mockResolvedValue({ hours: 1, samples: [] });
    return renderAs(FR_ADMIN, allWords(<Routes><Route path="/cameras/:id/:kind" element={<DetectionSettings />} /></Routes>),
      { cameras: [CAM], route: '/cameras/cam-1/motion', settings: { language: 'fr' } });
  };

  test('a change shows Saving… while the write is out, then Saved ✓', async () => {
    let finish;
    vi.spyOn(api, 'put').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    mount();
    await ready();
    fireEvent.change(screen.getByLabelText(`${M}Confirm (seconds)`), { target: { value: '9' } });
    expect(await screen.findByText(`${M}Saving…`, {}, SETTLE)).toBeInTheDocument();
    // The flag reads "Saving…" from the moment the change is queued; the write itself goes out after the 700 ms debounce.
    await waitFor(() => expect(typeof finish).toBe('function'), SETTLE);
    expect(screen.getByText(`${M}Saving…`)).toBeInTheDocument();
    await act(async () => { finish({}); });
    expect(await screen.findByText(`${M}Saved ✓`, {}, SETTLE)).toBeInTheDocument();
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
  });

  test('a write that failed: "Not saved." and Retry, which saves it', async () => {
    vi.spyOn(api, 'put').mockRejectedValueOnce(new Error('camera is offline')).mockResolvedValue({});
    const { user } = mount();
    await ready();
    fireEvent.change(screen.getByLabelText(`${M}Confirm (seconds)`), { target: { value: '9' } });
    expect(await screen.findByText(`${M}Not saved.`, {}, SETTLE)).toBeInTheDocument();
    expect(leftovers(document.body, CAM_DATA)).toEqual([]);
    await user.click(screen.getByRole('button', { name: `${M}Retry` }));
    expect(await screen.findByText(`${M}Saved ✓`, {}, SETTLE)).toBeInTheDocument();
  });
});

// ================================================================================================================ the date filter
const HOUR = 3600 * 1000;
const agoSql = (ms) => new Date(Date.now() - ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, '');
// What the date filter and the day headings print is a formatted date (phase 3): the month and year of the calendar, the weekday
// initials, and the day labels the home time formats ("Today", "Yesterday", a weekday and a date).
const FORMATTED_DATES = /^(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}$|^(Today|Yesterday)$|^[A-Z][a-z]{2},? \d{1,2} [A-Za-z]{3,5}(,? \d{1,2}:\d{2} [ap]m [A-Z]{3,5})?( \d{4})?$|^(\d{1,2}\/\d{1,2}\/\d{4}, )?\d{1,2}:\d{2}(:\d{2})? [ap]m [A-Z]{3,5}$/;
const WEEKDAY_INITIALS = ['S', 'M', 'T', 'W', 'F'];

describe('#1282 phase 2e: ★ every phrase of the date filter comes from the words', () => {
  const DAYS = new Set(['2026-09-03', '2026-09-20', '2026-10-05']);
  async function picker(selected = new Set()) {
    const onToggle = vi.fn();
    const onClear = vi.fn();
    const rendered = renderAs(FR_ADMIN, allWords(<ClipDatePicker selected={selected} onToggle={onToggle} onClear={onClear} availableDays={DAYS} labelFor={(k) => k} />),
      { settings: { language: 'fr' } });
    await waitFor(() => expect(document.documentElement.lang).toBe('fr'));
    await flush();
    return { ...rendered, onToggle, onClear };
  }

  test('closed: "All dates", one day by its own label, and a count of days (the plural, with one of its forms for a count of two)', async () => {
    const first = await picker();
    expect(screen.getByRole('button', { name: `${M}All dates` })).toBeInTheDocument();
    first.unmount();
    const second = await picker(new Set(['2026-09-03']));
    expect(screen.getByRole('button', { name: '2026-09-03' })).toBeInTheDocument();
    second.unmount();
    await picker(new Set(['2026-09-03', '2026-09-20']));
    expect(screen.getByRole('button', { name: `${M}2 days` })).toBeInTheDocument();
  });

  test('open: the dialog\'s name, the month arrows, the day names for the days that have clips, Clear and Done', async () => {
    const { user, onToggle, onClear } = await picker(new Set(['2026-09-03']));
    await user.click(screen.getByRole('button', { name: '2026-09-03' }));
    const dialog = screen.getByRole('dialog', { name: `${M}Filter clips by date` });
    expect(within(dialog).getByRole('button', { name: `${M}Previous month` })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: `${M}Next month` })).toBeInTheDocument();
    // A day with clips is named by a phrase around the day's label; a day without clips has no name of its own.
    const day = within(dialog).getAllByRole('button', { name: new RegExp(`^${M}.* — clips available$`) })[0];
    await user.click(day);
    expect(onToggle).toHaveBeenCalledWith('2026-09-03');
    await user.click(within(dialog).getByRole('button', { name: `${M}Clear` }));
    expect(onClear).toHaveBeenCalled();
    expect(leftovers(dialog, WEEKDAY_INITIALS)).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: `${M}Done` }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

// ================================================================================================================ Clip management
const WAKE = { id: 'w1', camera_name: 'Door cam', child_name: 'Child A', started_at: agoSql(30 * HOUR), created_at: agoSql(30 * HOUR), duration_s: 30, bytes: 2 * 1024 * 1024, protected: 1 };
const CLIPS = [
  { id: 'c1', type: 'motion', camera_name: 'Bed cam', created_at: agoSql(2 * HOUR), clip_bytes: 5 * 1024 * 1024, clip_duration_s: 12, snapshot: 1 },
  { id: 'c2', type: 'sound', camera_name: 'Bed cam', created_at: agoSql(3 * HOUR), clip_bytes: 3 * 1024 * 1024, audio_label: 'cry' },
  { id: 'c3', type: 'motion', camera_name: 'Door cam', created_at: agoSql(50 * HOUR), clip_bytes: 2 * 1024 * 1024 },
  { id: 'c4', type: 'motion', camera_name: 'Door cam', created_at: agoSql(51 * HOUR), clip_bytes: 1024 * 1024, protected: 1 },
];
const PROTECTED = { alerts: [{ ...CLIPS[3], snapshot: 1 }, { ...CLIPS[1], id: 'c5', protected: 1, audio_label: 'cough', clip_bytes: 0 }], wake: [WAKE] };

describe('#1282 phase 2e: ★ every phrase of Clip management comes from the words', () => {
  // `lists` answers each read the page makes; `post` answers the delete.
  async function clips({ list = CLIPS, protectedList = PROTECTED, post = { deleted: 2 }, wrap = allWords, who = FR_ADMIN } = {}) {
    vi.spyOn(api, 'get').mockImplementation(async (path) => {
      const answer = path === '/cameras/clips/protected' ? protectedList : list;
      if (answer instanceof Error) throw answer;
      return answer;
    });
    const postSpy = vi.spyOn(api, 'post').mockImplementation(async () => { if (post instanceof Error) throw post; return post; });
    const rendered = renderAs(who, wrap(<ClipManagement />), { settings: { language: 'fr' }, route: '/settings/clips' });
    await ready();
    await flush();
    return { ...rendered, postSpy };
  }
  const NAMES = ['Bed cam', 'Door cam', 'Child A', '· Child A'];
  const left = (extra = []) => leftovers(document.body, [...NAMES, ...WEEKDAY_INITIALS, ...extra]);

  test('loading: "Loading…" where the count will be', async () => {
    vi.spyOn(api, 'get').mockReturnValue(new Promise(() => {}));
    renderAs(FR_ADMIN, allWords(<ClipManagement />), { settings: { language: 'fr' }, route: '/settings/clips' });
    await ready();
    expect(await screen.findByText(`${M}Loading…`)).toBeInTheDocument();
  });

  test('the page: its title and back link, the count with the size, the date filter, "Select all", every row\'s name and kind, and the protected section', async () => {
    await clips();
    expect(screen.getByRole('heading', { name: `${M}Clip management` })).toBeInTheDocument();
    expect(screen.getByText(/^§ 4 clips · /)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}All dates` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Select all` })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: `${M}Protected` })).toBeInTheDocument();
    // A row, with the kind word, the sound's label and the "Play" name built around the camera.
    expect(screen.getAllByRole('button', { name: `${M}Play clip from Bed cam` }).length).toBe(2);
    expect(screen.getAllByText(/^§ Motion · /).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^§ Sound · /).length).toBeGreaterThan(0);
    expect(screen.getByText(`${M}Crying`)).toBeInTheDocument();
    // The protected section: the three ways to play, and the wake clip's own name.
    expect(screen.getByRole('button', { name: `${M}Play protected alert clip from Door cam` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Play protected wake-up clip from Door cam` })).toBeInTheDocument();
    expect(screen.getByText(/§ Wake-up clip/)).toBeInTheDocument();
    // A protected row cannot be selected, and says why.
    expect(screen.getAllByRole('checkbox', { name: `${M}Select clip` }).find((box) => box.disabled)).toHaveAttribute('title', `${M}Unprotect to select`);
    expect(left()).toEqual([]);
  });

  test('a total that is not known shows the count alone, and one clip is the singular', async () => {
    const first = await clips({ list: [{ ...CLIPS[0], clip_bytes: 0 }, { ...CLIPS[2], clip_bytes: 0 }], protectedList: { alerts: [], wake: [] } });
    expect(screen.getByText(`${M}2 clips`)).toBeInTheDocument();
    first.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    const second = await clips({ list: [{ ...CLIPS[0], clip_bytes: 0 }], protectedList: { alerts: [], wake: [] } });
    expect(screen.getByText(`${M}1 clip`)).toBeInTheDocument();
    second.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    await clips({ list: [CLIPS[0]], protectedList: { alerts: [], wake: [] } });
    expect(screen.getByText(/^§ 1 clip · 5 MB/)).toBeInTheDocument();
    expect(left()).toEqual([]);
  });

  test('★ the plural header in French\'s own form: no clips, and a size, both read as one', async () => {
    await clips({ list: [{ ...CLIPS[0], clip_bytes: 0 }], protectedList: { alerts: [], wake: [] }, wrap: (ui) => wrapped(ui, { files: files({ ...allMarked, 'clipManagement.count': { one: '{count} clip (fr)', many: '{count} clips (fr)', other: '{count} clips (fr)' } }) }) });
    expect(screen.getByText(`1 clip (fr)`)).toBeInTheDocument();
  });

  test('nothing yet: the empty state names the setting that records clips', async () => {
    await clips({ list: [], protectedList: { alerts: [], wake: [] } });
    expect(screen.getByText(`${M}No clips yet. Turn on “Save a clip when triggered” for a camera (under its Motion/Sound settings).`)).toBeInTheDocument();
    expect(left()).toEqual([]);
  });

  test('★ selecting: the count of what is selected (both forms), the one button, Clear selection, and Select all shown while a day is filtered', async () => {
    const { user } = await clips();
    const boxes = () => screen.getAllByRole('checkbox', { name: `${M}Select clip` }).filter((box) => !box.disabled);
    await user.click(boxes()[0]);
    expect(screen.getByText(`${M}1 selected`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Delete` })).toBeInTheDocument();
    await user.click(boxes()[1]);
    expect(screen.getByText(`${M}2 selected`)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${M}Select all` }));
    expect(screen.getByRole('button', { name: `${M}Clear selection` })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `${M}Clear selection` }));
    expect(screen.queryByText(/§ \d selected/)).toBeNull();
    // A filtered day: "Select all shown", and the trigger holds the day's own label.
    await user.click(screen.getByRole('button', { name: `${M}All dates` }));
    const dialog = screen.getByRole('dialog', { name: `${M}Filter clips by date` });
    await user.click(within(dialog).getAllByRole('button', { name: new RegExp(`^${M}.* — clips available$`) })[0]);
    expect(screen.getByRole('button', { name: `${M}Select all shown` })).toBeInTheDocument();
    expect(left()).toEqual([]);
  });

  test('★ the confirm dialog: the sentence with the count in bold (both forms), Cancel, the delete button with the count, and "Deleting…" while it is out', async () => {
    let finish;
    const { user, postSpy } = await clips({ protectedList: { alerts: [], wake: [] } });
    const boxes = () => screen.getAllByRole('checkbox', { name: `${M}Select clip` }).filter((box) => !box.disabled);
    await user.click(boxes()[0]);
    await user.click(screen.getByRole('button', { name: `${M}Delete` }));
    let dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: `${M}Delete clips` })).toBeInTheDocument();
    expect(dialog.textContent).toMatch(/^§ Delete §?\s*1 clip\?|Delete \s*§ 1 clip/);
    expect(dialog.querySelector('strong').textContent).toBe(`${M}1 clip`);
    expect(within(dialog).getByRole('button', { name: `${M}Delete 1` })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: `${M}Cancel` }));
    await user.click(boxes()[1]);
    await user.click(screen.getByRole('button', { name: `${M}Delete` }));
    dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('strong').textContent).toBe(`${M}2 clips`);
    postSpy.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await user.click(within(dialog).getByRole('button', { name: `${M}Delete 2` }));
    expect(await within(dialog).findByRole('button', { name: `${M}Deleting…` })).toBeDisabled();
    expect(leftovers(dialog)).toEqual([]);
    await act(async () => { finish({ deleted: 2 }); });
  });

  test('a delete that skipped protected clips says so, in both forms', async () => {
    const first = await clips({ post: { deleted: 1, skipped_protected: 1 } });
    await first.user.click(screen.getAllByRole('checkbox', { name: `${M}Select clip` }).find((box) => !box.disabled));
    await first.user.click(screen.getByRole('button', { name: `${M}Delete` }));
    await first.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: `${M}Delete 1` }));
    expect(await screen.findByText(`${M}1 protected clip was kept`)).toBeInTheDocument();
    first.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    const second = await clips({ post: { deleted: 1, skipped_protected: 3 } });
    await second.user.click(screen.getAllByRole('checkbox', { name: `${M}Select clip` }).find((box) => !box.disabled));
    await second.user.click(screen.getByRole('button', { name: `${M}Delete` }));
    await second.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: `${M}Delete 1` }));
    expect(await screen.findByText(`${M}3 protected clips were kept`)).toBeInTheDocument();
  });

  test('★ a list that could not be loaded: the server\'s words as they came, or the page\'s own sentence (the notice around it is the shared part, English until 2g)', async () => {
    const first = await clips({ list: new Error('Clip storage is unavailable'), protectedList: { alerts: [], wake: [] } });
    expect(await screen.findByText('Clip storage is unavailable')).toBeInTheDocument();
    first.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    await clips({ list: new Error(''), protectedList: { alerts: [], wake: [] } });
    expect(await screen.findByText(`${M}Failed to load clips`)).toBeInTheDocument();
  });

  test('★ a delete that failed: the server\'s words, or the page\'s own sentence', async () => {
    const first = await clips({ post: new Error('Disk is read-only') });
    const open = async (view) => {
      await view.user.click(screen.getAllByRole('checkbox', { name: `${M}Select clip` }).find((box) => !box.disabled));
      await view.user.click(screen.getByRole('button', { name: `${M}Delete` }));
      await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: `${M}Delete 1` }));
    };
    await open(first);
    expect(await screen.findByText('Disk is read-only')).toBeInTheDocument();
    first.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    const second = await clips({ post: new Error('') });
    await open(second);
    expect(await screen.findByText(`${M}Failed to delete clips`)).toBeInTheDocument();
  });

  test('★ the protected list could not be loaded: a phrase around the reason (the server\'s, or the page\'s own)', async () => {
    const first = await clips({ protectedList: new Error('Not allowed') });
    expect(await screen.findByText(`${M}Couldn’t load protected clips: Not allowed`)).toBeInTheDocument();
    first.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    await clips({ protectedList: new Error('') });
    expect(await screen.findByText(`${M}Couldn’t load protected clips: ${M}Couldn’t load protected clips.`)).toBeInTheDocument();
  });

  test('a camera with no name reads as nothing in the play buttons, never "null"', async () => {
    await clips({ list: [{ ...CLIPS[0], camera_name: null }], protectedList: { alerts: [{ ...CLIPS[3], camera_name: null }], wake: [{ ...WAKE, camera_name: null }] } });
    expect(screen.getByRole('button', { name: `${M}Play clip from` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Play protected alert clip from` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Play protected wake-up clip from` })).toBeInTheDocument();
    expect(document.body.innerHTML).not.toMatch(/from null/);
  });

  test('a clip of a kind this build does not know shows the kind as it came (never a blank or a key)', async () => {
    await clips({ list: [{ ...CLIPS[0], type: 'doorbell' }], protectedList: { alerts: [{ ...CLIPS[3], type: 'toString' }], wake: [] } });
    expect(screen.getByText(/^doorbell · /)).toBeInTheDocument();
    expect(document.body.textContent).toContain('toString');
    expect(document.body.textContent).not.toMatch(/clip\.type|function/);
  });
});

// ================================================================================================================ the recordings card
const CAREGIVER = { id: 'u-care', username: 'nanny', role: 'caregiver', first_name: 'Nanny', language: 'fr' };
const REC_NAMES = ['Child B Room', 'Child A Room', 'Child B Room ·', 'Child A Room ·', 'Cam A', 'Cam B', 'Cam C'];
const RECORDINGS = [
  { id: 'r-1', status: 'ready', camera_name: 'Child B Room', started_at: '2026-09-02 10:00:00', duration_s: 30, created_at: '2026-09-02 10:00:00' },
  { id: 'r-2', status: 'ready', camera_name: null, started_at: '2026-09-01 20:15:00', duration_s: null, created_at: '2026-09-01 20:15:00' },
  { id: 'r-3', status: 'failed', camera_name: 'Child A Room', started_at: '2026-09-02 09:00:00', duration_s: 12, created_at: '2026-09-02 09:00:00' },
  { id: 'r-4', status: 'ready', camera_name: 'Cam A', started_at: '2026-08-31 20:15:00', duration_s: 10, created_at: '2026-08-31 20:15:00' },
];
const PAGE = Array.from({ length: 50 }, (_, n) => ({
  id: 50 - n, status: 'ready', camera_name: `Cam ${50 - n}`, started_at: '2026-09-02 10:00:00', created_at: '2026-09-02 10:00:00',
}));
const OLDER_URL = '/recordings/child/kid-1?before_created_at=2026-09-02%2010%3A00%3A00&before_id=1';

describe('#1282 phase 2e: ★ every phrase of the recordings card comes from the words', () => {
  beforeEach(() => {
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
    // Only Date is faked: a row shows the time alone for TODAY and the day for an earlier one, so "now" is pinned.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-03T00:00:00Z'));
  });
  afterEach(() => { vi.useRealTimers(); });

  async function card({ rows = RECORDINGS, who = FR_ADMIN, wrap = allWords } = {}) {
    vi.spyOn(api, 'get').mockImplementation(async (path) => (typeof rows === 'function' ? rows(path) : rows));
    const rendered = renderAs(who, wrap(<RecordingsCard childId="kid-1" />), { settings: { language: 'fr' } });
    await ready();
    await flush();
    return rendered;
  }
  // A row's name and tooltip are built from the camera (data) and a formatted time (phase 3), so they are data here.
  const rowAttrs = () => [...document.querySelectorAll('.alert-item--btn')].flatMap((el) => [el.getAttribute('aria-label'), el.getAttribute('title')]);
  const left = (root = document.body) => leftovers(root, [...REC_NAMES, ...rowAttrs()]);

  test('the card: its title, the camera when a row has none, a failed row\'s own name, and the way to see all of them', async () => {
    const { container } = await card();
    expect(screen.getByText(`${M}Recordings`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Couldn’t be saved`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Camera`)).toBeInTheDocument();
    expect(container.querySelectorAll('.alert-item--btn')).toHaveLength(3);
    expect(screen.getByRole('button', { name: `${M}See all recordings` })).toHaveAttribute('aria-expanded', 'false');
    expect(left()).toEqual([]);
  });

  test('"See all recordings" and "Show fewer"', async () => {
    const { user, container } = await card();
    await user.click(screen.getByRole('button', { name: `${M}See all recordings` }));
    expect(container.querySelectorAll('.alert-item--btn')).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: `${M}Show fewer` }));
    expect(container.querySelectorAll('.alert-item--btn')).toHaveLength(3);
  });

  test('the older recordings: the button, "Loading older recordings…" while it is out, and a failure as the page\'s own sentence', async () => {
    let finish;
    const { user } = await card({ rows: (path) => (path === OLDER_URL ? new Promise((resolve) => { finish = resolve; }) : PAGE) });
    await user.click(screen.getByRole('button', { name: `${M}See all recordings` }));
    await user.click(screen.getByRole('button', { name: `${M}Show older recordings` }));
    expect(await screen.findByRole('button', { name: `${M}Loading older recordings…` })).toBeDisabled();
    await act(async () => { finish([]); });
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    const second = await card({ rows: (path) => { if (path === OLDER_URL) throw new Error('offline'); return PAGE; } });
    await second.user.click(screen.getByRole('button', { name: `${M}See all recordings` }));
    await second.user.click(screen.getByRole('button', { name: `${M}Show older recordings` }));
    expect(await screen.findByText(`${M}Couldn’t load older recordings — try again.`)).toBeInTheDocument();
  });

  test('★ a failed recording opened by an admin: the title, the camera and when, the text, Close and Remove; and "Removing…" while it goes', async () => {
    let finish;
    const { user, container } = await card();
    vi.spyOn(api, 'del').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await user.click(container.querySelector('.alert-item__thumb--failed').closest('button'));
    const dialog = await screen.findByRole('dialog', { name: `${M}Recording couldn’t be saved` });
    expect(within(dialog).getByText(/^§ Nightlight started this recording but couldn’t finish saving it\./)).toBeInTheDocument();
    expect(within(dialog).getByText(/Child A Room · /)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: `${M}Close` })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: `${M}Remove` }));
    expect(await within(dialog).findByRole('button', { name: `${M}Removing…` })).toBeDisabled();
    expect(left(dialog)).toEqual([]);
    await act(async () => { finish({}); });
  });

  test('a failed recording opened by a caregiver: the other whole text, and no Remove; a row with no camera says "This camera"', async () => {
    const { user, container } = await card({ who: CAREGIVER, rows: [{ ...RECORDINGS[2], camera_name: null }] });
    await user.click(container.querySelector('.alert-item--btn'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/^§ Nightlight started this recording but couldn’t finish saving it\./)).toBeInTheDocument();
    expect(dialog.textContent).toMatch(/administrator|admin/i);
    expect(dialog.textContent).not.toBe(ENGLISH['recordings.failedText']);
    expect(within(dialog).queryByRole('button', { name: `${M}Remove` })).toBeNull();
    expect(within(dialog).getByText(/^§ This camera · /)).toBeInTheDocument();
    expect(left(dialog)).toEqual([]);
  });

  test('★ removing a failed recording that was refused: the server\'s words for a 403 or 409, the page\'s own sentence for anything else', async () => {
    const { user, container } = await card({ rows: [RECORDINGS[2]] });
    const del = vi.spyOn(api, 'del').mockRejectedValueOnce(Object.assign(new Error('Only an admin can remove this'), { status: 403 }));
    await user.click(container.querySelector('.alert-item--btn'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: `${M}Remove` }));
    expect(await within(dialog).findByText('Only an admin can remove this')).toBeInTheDocument();
    del.mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 500 }));
    await user.click(within(dialog).getByRole('button', { name: `${M}Remove` }));
    expect(await within(dialog).findByText(`${M}Couldn’t remove it — try again.`)).toBeInTheDocument();
    expect(within(dialog).queryByText('boom')).toBeNull();
  });

  test('★ a ready recording\'s player: the title with "Recording" for a row with no camera, or the camera, the delete button, the question, Cancel, Delete, "Deleting…" and a failure', async () => {
    let finish;
    const { user, container } = await card({ rows: [RECORDINGS[1], RECORDINGS[0]] });
    await user.click(container.querySelectorAll('.alert-item--btn')[0]);
    let dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName(new RegExp('^' + M + 'Recording · '));
    await user.click(within(dialog).getByRole('button', { name: `${M}Delete recording` }));
    expect(within(dialog).getByText(`${M}Delete this recording? This can’t be undone.`)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: `${M}Cancel` })).toBeInTheDocument();
    vi.spyOn(api, 'del').mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await user.click(within(dialog).getByRole('button', { name: `${M}Delete` }));
    expect(await within(dialog).findByRole('button', { name: `${M}Deleting…` })).toBeDisabled();
    await act(async () => { finish({}); });
    // A failure, the page's own sentence, on the row that has a camera (its name is data).
    await user.click(container.querySelector('.alert-item--btn'));
    dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName(/^Child B Room · /);
    api.del.mockRejectedValueOnce(Object.assign(new Error('no'), { status: 500 }));
    await user.click(within(dialog).getByRole('button', { name: `${M}Delete recording` }));
    await user.click(within(dialog).getByRole('button', { name: `${M}Delete` }));
    expect(await within(dialog).findByText(`${M}Couldn’t delete — try again.`)).toBeInTheDocument();
  });

  test('a caregiver sees the player without the delete button', async () => {
    const { user, container } = await card({ who: CAREGIVER, rows: [RECORDINGS[0]] });
    await user.click(container.querySelector('.alert-item--btn'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: `${M}Delete recording` })).toBeNull();
  });
});

// ================================================================================================================ the timelapse card
describe('#1282 phase 2e: ★ every phrase of the timelapse card comes from the words', () => {
  const ROW = { id: 't-1', night_date: '2026-09-01', duration_s: 42 };
  async function lapse({ who = FR_ADMIN, rows = [ROW] } = {}) {
    vi.spyOn(api, 'get').mockResolvedValue(rows);
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
    const rendered = renderAs(who, allWords(<TimelapseCard childId="kid-1" nightDate="2026-09-01" />), { settings: { language: 'fr' } });
    await waitFor(() => expect(document.documentElement.lang).toBe('fr'));
    await flush();
    return rendered;
  }

  test('the card: its title and the play button\'s name, which opens with what is printed on it', async () => {
    const { container } = await lapse();
    expect(screen.getByText(`${M}Timelapse`)).toBeInTheDocument();
    const play = container.querySelector('.timelapse-hero');
    const printed = container.querySelector('.timelapse-hero__meta').textContent;
    expect(play.getAttribute('aria-label')).toBe(`${M}${printed}, play timelapse`);
    expect(leftovers(document.body, [printed])).toEqual([]);
  });

  test('the player: its title, the delete button, the question, Cancel, Delete, "Deleting…", and a failure', async () => {
    let finish;
    const { user } = await lapse();
    await user.click(screen.getByRole('button', { name: new RegExp(`^${M}.*, play timelapse$`) }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName(new RegExp(`^${M}Timelapse · `));
    await user.click(within(dialog).getByRole('button', { name: `${M}Delete timelapse` }));
    expect(within(dialog).getByText(`${M}Delete this timelapse? It can’t be rebuilt — the frames it was made from are gone.`)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: `${M}Cancel` })).toBeInTheDocument();
    vi.spyOn(api, 'del').mockRejectedValueOnce(new Error('x')).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await user.click(within(dialog).getByRole('button', { name: `${M}Delete` }));
    expect(await within(dialog).findByText(`${M}Couldn’t delete — try again.`)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: `${M}Delete` }));
    expect(await within(dialog).findByRole('button', { name: `${M}Deleting…` })).toBeDisabled();
    await act(async () => { finish({}); });
  });

  test('a caregiver has no delete button; a night with no timelapse draws nothing', async () => {
    const { user } = await lapse({ who: CAREGIVER });
    await user.click(screen.getByRole('button', { name: new RegExp(`^${M}.*, play timelapse$`) }));
    expect(within(await screen.findByRole('dialog')).queryByRole('button', { name: `${M}Delete timelapse` })).toBeNull();
  });

  test('a night with no timelapse draws nothing at all', async () => {
    const { container } = await lapse({ rows: [{ ...ROW, night_date: '2026-08-01' }] });
    expect(container.querySelector('.timelapse-card')).toBeNull();
  });
});

// ================================================================================================================ the clip player's own words
const EV = { id: 'a1', type: 'motion', camera_name: 'Bed cam', created_at: '2026-09-02 10:00:00', clip_bytes: 1024 * 1024, clip_duration_s: 12, snapshot: 1, protected: 0 };

describe('#1282 phase 2e: ★ every phrase the clip player owns comes from the words', () => {
  async function player({ ev = EV, who = FR_ADMIN, deletable = true } = {}) {
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
    const rendered = renderAs(who, allWords(<ClipPlayerModal ev={ev} onClose={vi.fn()} onDeleted={deletable ? vi.fn() : undefined} onProtectedChange={vi.fn()} />),
      { settings: { language: 'fr' } });
    await waitFor(() => expect(document.documentElement.lang).toBe('fr'));
    await flush();
    return rendered;
  }

  test('the title names the kind of clip in the words (and a kind this build does not know as it came)', async () => {
    const first = await player();
    expect(screen.getByRole('dialog')).toHaveAccessibleName(`Bed cam · ${M}Motion`);
    first.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    await player({ ev: { ...EV, type: 'doorbell' } });
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Bed cam · doorbell');
  });

  test('★ the delete button and its name, the question, Cancel, Delete, "Deleting…" and a failure (the page\'s own sentence, or the server\'s for a 403)', async () => {
    let finish;
    const { user } = await player();
    const trash = screen.getByRole('button', { name: `${M}Delete clip` });
    expect(trash).toHaveAttribute('title', `${M}Delete clip`);
    await user.click(trash);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(`${M}Delete this clip? The alert stays.`)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: `${M}Cancel` })).toBeInTheDocument();
    vi.spyOn(api, 'del').mockRejectedValueOnce(new Error('boom'))
      .mockRejectedValueOnce(Object.assign(new Error('Not yours to delete'), { status: 403 }))
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await user.click(within(dialog).getByRole('button', { name: `${M}Delete` }));
    expect(await within(dialog).findByText(`${M}Couldn’t delete — try again.`)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: `${M}Delete` }));
    expect(await within(dialog).findByText('Not yours to delete')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: `${M}Delete` }));
    expect(await within(dialog).findByRole('button', { name: `${M}Deleting…` })).toBeDisabled();
    await act(async () => { finish({}); });
  });

  test('a protected clip cannot be deleted, and the button says why', async () => {
    await player({ ev: { ...EV, protected: 1 } });
    expect(screen.getByRole('button', { name: `${M}Delete clip` })).toBeDisabled();
    expect(screen.getByRole('button', { name: `${M}Delete clip` })).toHaveAttribute('title', `${M}Unprotect to delete`);
  });

  test('★ changing protection that failed: the server\'s words, or the player\'s own sentence', async () => {
    const { user } = await player();
    const put = vi.spyOn(api, 'put').mockRejectedValueOnce(new Error('This clip file is gone.')).mockRejectedValueOnce(new Error(''));
    await user.click(screen.getByRole('button', { name: 'Protect this clip' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This clip file is gone.');
    await user.click(screen.getByRole('button', { name: 'Protect this clip' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(`${M}Couldn’t change protection. Try again.`));
    expect(put).toHaveBeenCalledTimes(2);
  });

  test('a delete that raced with a protection shows the server\'s sentence, as it came', async () => {
    const { user } = await player();
    vi.spyOn(api, 'del').mockRejectedValueOnce(Object.assign(new Error('This clip is protected. Unprotect it first.'), { status: 409 }));
    await user.click(screen.getByRole('button', { name: `${M}Delete clip` }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: `${M}Delete` }));
    expect(await screen.findByText('This clip is protected. Unprotect it first.')).toBeInTheDocument();
  });
});

// ================================================================================================================ the "Recording and alerts" panel
const SCOPE_NOW = 1_800_000_000_000;
const SCOPE_CAM = {
  id: 'cam-1', name: 'Bed cam', child_id: 'kid-1', detect_motion_enabled: 1, detect_source: 'framediff', detect_sound_enabled: 0,
  detect_schedule_enabled: 0, detect_start: 0, detect_end: 0, detect_record_clips: 0, alerts_snoozed_until: null,
};
const SCOPE_KIDS = [{ id: 'kid-1', name: 'Child A', track_sleep: 1 }, { id: 'kid-2', name: 'Child B', track_sleep: 0 }];
const SCOPE_READY = {
  buffer: 'ready', storage_ready: true, wake_clip_ready: true, manual_recording_available: true, motion: 'running', sound: 'off', alerting_now: true,
};

describe('#1282 phase 2e: ★ every phrase of the "Recording and alerts" panel comes from the words', () => {
  async function panel({ cam = SCOPE_CAM, readiness = SCOPE_READY, settings = {}, kids = SCOPE_KIDS } = {}) {
    vi.spyOn(api, 'get').mockImplementation(async () => { if (readiness instanceof Error) throw readiness; return readiness; });
    const rendered = renderAs(FR_ADMIN, allWords(<RecordingScopePanel cam={cam} />), { kids, settings: { timezone: 'UTC', language: 'fr', ...settings } });
    await ready();
    await flush();
    return rendered;
  }
  const NAMES_ON_PANEL = ['future-source', 'strange', 'Child A', 'Child B', 'Bed cam', '20:00–07:00 (Pacific/Auckland)'];
  const left = () => leftovers(document.body, NAMES_ON_PANEL);
  const next = (view) => { view.unmount(); document.body.innerHTML = ''; vi.restoreAllMocks(); };

  test('the panel: its title, both group headings, every setup row and every ready row, with the check button', async () => {
    await panel();
    expect(screen.getByText(`${M}Recording and alerts`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Set up`)).toBeInTheDocument();
    expect(screen.getByText(`${M}Ready right now`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${M}Check again` })).toBeEnabled();
    expect(left()).toEqual([]);
  });

  test('still checking: the status line and the button both say so', async () => {
    vi.spyOn(api, 'get').mockReturnValue(new Promise(() => {}));
    renderAs(FR_ADMIN, allWords(<RecordingScopePanel cam={SCOPE_CAM} />), { kids: SCOPE_KIDS, settings: { timezone: 'UTC', language: 'fr' } });
    await ready();
    expect(screen.getByRole('status')).toHaveTextContent(`${M}Checking…`);
    expect(screen.getByRole('button', { name: `${M}Checking…` })).toBeDisabled();
  });

  test('a check that failed says so, in an alert, and Check again is offered', async () => {
    await panel({ readiness: new Error('x') });
    expect(screen.getByRole('alert')).toHaveTextContent(`${M}Couldn’t check whether this camera is ready right now.`);
    expect(screen.getByRole('button', { name: `${M}Check again` })).toBeEnabled();
    expect(left()).toEqual([]);
  });

  test.each([
    ['onvif', 'The camera’s own motion events (ONVIF)'],
    ['mqtt', 'The camera’s own motion events (MQTT)'],
    ['framediff', 'Nightlight compares frames'],
    ['future-source', 'future-source'],
    [null, 'Unknown source'],
  ])('★ the motion source %s reads in the words (an unknown one as it came, none as "Unknown source")', async (source, shown) => {
    await panel({ cam: { ...SCOPE_CAM, detect_source: source } });
    const value = screen.getByText(`${M}Motion alerts`).closest('li');
    expect(value.querySelector('.scope-row__value').textContent).toBe(shown === 'future-source' ? shown : `${M}${shown}`);
    expect(left()).toEqual([]);
  });

  test('★ the setup rows in their other state: everything off, a schedule with its window and note, a silence by someone, alert clips on, manual recording off', async () => {
    await panel({
      cam: { ...SCOPE_CAM, detect_motion_enabled: 0, detect_sound_enabled: 1, detect_schedule_enabled: 1, detect_start: 1200, detect_end: 420,
        alerts_snoozed_until: Date.now() + 3600000, alerts_snoozed_by: 'Child A', detect_record_clips: 1 },
      settings: { timezone: 'Pacific/Auckland', ondemand_enabled: 0 },
    });
    const values = Object.fromEntries([...document.querySelectorAll('#scope-setup + ul li')].map((li) => [li.querySelector('.det-row__label').textContent, li.querySelector('.scope-row__value').textContent]));
    expect(values[`${M}Motion alerts`]).toBe(`${M}Off`);
    expect(values[`${M}Sound alerts`]).toBe(`${M}On`);
    expect(values[`${M}Schedule and timezone`]).toBe('20:00–07:00 (Pacific/Auckland)');
    expect(values[`${M}Silence`]).toMatch(/^§ Until .+ by Child A$/);
    expect(values[`${M}Alerts save a clip`]).toBe(`${M}Yes`);
    expect(values[`${M}Manual recording`]).toBe(`${M}Off`);
    expect(screen.getByText(`${M}Judged in the app’s timezone, not this device’s.`)).toBeInTheDocument();
    expect(left()).toEqual([]);
  });

  test('a silence with no name on it reads "Until …" alone', async () => {
    await panel({ cam: { ...SCOPE_CAM, alerts_snoozed_until: Date.now() + 3600000, alerts_snoozed_by: null } });
    expect(screen.getByText(/^§ Until [^b]+$/)).toBeInTheDocument();
  });

  test('★ wake clips that are not eligible: each reason is its own phrase, joined by the separator that is a phrase too', async () => {
    const first = await panel({ cam: { ...SCOPE_CAM, child_id: null }, settings: { wake_clips_enabled: 0 } });
    expect(screen.getByText(/^§ Not eligible: § “Record wake-ups without alerting” is off in Settings → Camera and recording → Recording§ ; § no child is assigned to this camera\.$|^§ Not eligible: .*; .*\.$/)).toBeInTheDocument();
    expect(left()).toEqual([]);
    next(first);
    const second = await panel({ cam: { ...SCOPE_CAM, child_id: 'kid-2' } });
    expect(screen.getByText(/^§ Not eligible: .*sleep tracking is off for the assigned child\.$/)).toBeInTheDocument();
    next(second);
    await panel();
    expect(screen.getByText(/^§ Triggered by the sleep tracker, not by an alert/)).toBeInTheDocument();
  });

  test.each([
    ['not_running', 'Not running', /§ It should be running but is not\./],
    ['not_needed', 'Not needed', /§ Nothing is set up to record from this camera/],
    ['storage_unavailable', 'Storage unavailable', /§ The clips folder is not usable/],
    ['camera_disabled', 'Camera disabled', null],
  ])('★ the recording buffer %s: its word and its note (an answer this build does not know shows as it came)', async (buffer, text, note) => {
    await panel({ readiness: { ...SCOPE_READY, buffer } });
    const row = screen.getByText(`${M}Recording buffer`).closest('li');
    expect(row.querySelector('.status-badge').textContent).toBe(`${M}${text}`);
    if (note) expect(row.textContent).toMatch(note);
    expect(left()).toEqual([]);
  });

  test('★ the detectors and the alerting row in every state, and the clip rows waiting on the buffer', async () => {
    const first = await panel({
      cam: { ...SCOPE_CAM, detect_sound_enabled: 1, detect_record_clips: 1 },
      readiness: { ...SCOPE_READY, buffer: 'not_running', motion: 'not_running', sound: 'camera_side', alerting_now: false, alert_pause_reason: 'schedule', wake_clip_ready: false, manual_recording_available: false },
    });
    const badge = (label) => screen.getByText(`${M}${label}`).closest('li').querySelector('.status-badge').textContent;
    expect(badge('Motion detector')).toBe(`${M}Not running`);
    expect(badge('Sound detector')).toBe(`${M}Reported by the camera`);
    expect(badge('Alerts firing now')).toBe(`${M}Outside the schedule`);
    expect(badge('Alert clips')).toBe(`${M}Waiting on the buffer`);
    expect(left()).toEqual([]);
    next(first);
    const second = await panel({ readiness: { ...SCOPE_READY, motion: 'off', alerting_now: false, alert_pause_reason: 'silenced' } });
    expect(badge('Motion detector')).toBe(`${M}Off`);
    expect(badge('Alerts firing now')).toBe(`${M}Silenced`);
    expect(badge('Alert clips')).toBe(`${M}Not saving`);
    next(second);
    const third = await panel({ cam: { ...SCOPE_CAM, detect_motion_enabled: 0 } });
    expect(badge('Alerts firing now')).toBe(`${M}Nothing to alert on`);
    next(third);
    const fourth = await panel({ cam: { ...SCOPE_CAM, detect_record_clips: 1 }, readiness: { ...SCOPE_READY, motion: 'strange', sound: 'strange' } });
    expect(badge('Alert clips')).toBe(`${M}Will be saved`);
    expect(badge('Motion detector')).toBe('strange');
    expect(badge('Alerts firing now')).toBe(`${M}Yes`);
    next(fourth);
    await panel({ readiness: { ...SCOPE_READY, buffer: 'camera_disabled', alerting_now: false, alert_pause_reason: 'disabled' } });
    expect(badge('Alerts firing now')).toBe(`${M}Camera disabled`);
    expect(badge('Alert clips')).toBe(`${M}Camera disabled`);
  });

  test('the wake and manual rows when they are ready, and when they are not eligible or switched off', async () => {
    const first = await panel();
    const badge = (label) => screen.getAllByText(`${M}${label}`).map((el) => el.closest('li')).find((li) => li.querySelector('.status-badge')).querySelector('.status-badge').textContent;
    expect(badge('Wake clips')).toBe(`${M}Ready`);
    expect(badge('Manual recording')).toBe(`${M}Available`);
    next(first);
    await panel({ cam: { ...SCOPE_CAM, child_id: null }, settings: { ondemand_enabled: 0 } });
    expect(badge('Wake clips')).toBe(`${M}Not eligible`);
    expect(badge('Manual recording')).toBe(`${M}Off`);
  });
});

// ================================================================================================================ the shared helpers
describe('#1282 phase 2e: the recording scope words answer English without a translator and the language\'s words with one', () => {
  // A stub that words EVERY phrase differently from English (wrapped in « »), so a caller that forgets to hand over its translator is
  // caught: its rows would read as English, which is not what this translator says. Two phrases carry their own shape.
  const STUB_WORDS = Object.fromEntries(Object.entries(ENGLISH).filter(([key]) => key.startsWith('recordingScope.')).map(([key, value]) => [key, `«${value}»`]));
  STUB_WORDS['recordingScope.reasonSeparator'] = ' | ';
  STUB_WORDS['recordingScope.wake.noteNot'] = 'NOT[{reasons}]';
  STUB_WORDS['recordingScope.snooze.untilBy'] = 'BY[{name}] AT[{time}]';
  const stub = createTranslator(STUB_WORDS);
  const english = createTranslator(ENGLISH);
  const ARGS = { cam: SCOPE_CAM, kids: SCOPE_KIDS, settings: { timezone: 'UTC' }, now: SCOPE_NOW };
  const wordsOf = (rows) => rows.flatMap((row) => [row.label, row.value, row.text, row.note]).filter(Boolean);

  test('without a translator: the English the panel always showed (a translator that is English gives the same rows)', () => {
    const bare = describeSetup(ARGS);
    expect(bare).toEqual(describeSetup(ARGS, english));
    expect(bare.map((row) => row.label)).toEqual(['Motion alerts', 'Sound alerts', 'Schedule and timezone', 'Silence', 'Alerts save a clip', 'Wake clips', 'Manual recording']);
    expect(bare[0].value).toBe('Nightlight compares frames');
    const setup = describeSetup(ARGS);
    expect(describeReady({ cam: SCOPE_CAM, setup, readiness: SCOPE_READY })).toEqual(describeReady({ cam: SCOPE_CAM, setup, readiness: SCOPE_READY }, english));
    expect(describeReady({ cam: SCOPE_CAM, setup, readiness: SCOPE_READY })[3]).toMatchObject({ label: 'Recording buffer', text: 'Ready' });
  });

  test('★ with a translator every row is in ITS words, whichever way the row goes (so a caller that forgets to pass it is caught)', () => {
    const everyRow = [
      describeSetup(ARGS, stub),
      describeSetup({ ...ARGS, cam: { ...SCOPE_CAM, detect_motion_enabled: 0, detect_sound_enabled: 1, detect_schedule_enabled: 1, detect_start: 1200, detect_end: 420, detect_record_clips: 1, alerts_snoozed_until: SCOPE_NOW + 1000 } }, stub),
      describeSetup({ ...ARGS, cam: { ...SCOPE_CAM, child_id: null }, settings: { timezone: 'UTC', wake_clips_enabled: 0, ondemand_enabled: 0 } }, stub),
    ].flat();
    const raw = wordsOf(everyRow).filter((text) => !text.startsWith('«') && !text.startsWith('NOT[') && !text.startsWith('BY['));
    // What stays as it came: the schedule's window and zone (formatting, phase 3).
    expect(raw).toEqual(['20:00–07:00 (UTC)']);
    const setup = describeSetup({ ...ARGS, cam: { ...SCOPE_CAM, detect_sound_enabled: 1, detect_record_clips: 1 } }, stub);
    const readinesses = [
      SCOPE_READY,
      { ...SCOPE_READY, buffer: 'not_running', motion: 'not_running', sound: 'camera_side', alerting_now: false, alert_pause_reason: 'schedule', wake_clip_ready: false, manual_recording_available: false },
      { ...SCOPE_READY, buffer: 'not_needed', motion: 'off', alerting_now: false, alert_pause_reason: 'silenced' },
      { ...SCOPE_READY, buffer: 'storage_unavailable' },
      { ...SCOPE_READY, buffer: 'camera_disabled', alerting_now: false, alert_pause_reason: 'disabled' },
    ];
    const rows = readinesses.flatMap((readiness) => describeReady({ cam: { ...SCOPE_CAM, detect_record_clips: 1 }, setup, readiness }, stub));
    expect(wordsOf(rows).filter((text) => !text.startsWith('«'))).toEqual([]);
    // And none of those is the English a forgetful caller would show.
    expect(wordsOf(rows)).not.toContain('Ready');
    expect(wordsOf(rows)).not.toContain('Recording buffer');
  });

  test('★ the reasons wake clips are not eligible are joined by the language\'s own separator, inside its own sentence', () => {
    const rows = describeSetup({ ...ARGS, cam: { ...SCOPE_CAM, child_id: null }, settings: { timezone: 'UTC', wake_clips_enabled: 0 } }, stub);
    const wake = rows.find((row) => row.key === 'wake');
    expect(wake.note).toBe('NOT[«“Record wake-ups without alerting” is off in Settings → Camera and recording → Recording» | «no child is assigned to this camera»]');
    expect(wake.value).toBe('«Not eligible»');
  });

  test('the silence names who set it in the language\'s own order, and one with no name has its own phrase', () => {
    const named = describeSetup({ ...ARGS, cam: { ...SCOPE_CAM, alerts_snoozed_until: SCOPE_NOW + 3600000, alerts_snoozed_by: 'Child A' } }, stub).find((row) => row.key === 'snooze');
    expect(named.value).toMatch(/^BY\[Child A\] AT\[.+\]$/);
    const anonymous = describeSetup({ ...ARGS, cam: { ...SCOPE_CAM, alerts_snoozed_until: SCOPE_NOW + 3600000 } }, stub).find((row) => row.key === 'snooze');
    expect(anonymous.value).toMatch(/^«Until .+»$/);
  });

  test('★ an answer this build does not know, or one Object has of its own, shows as it came (never Object\'s own function)', () => {
    const setup = describeSetup({ ...ARGS, cam: { ...SCOPE_CAM, detect_source: 'constructor' } }, stub);
    expect(setup[0].value).toBe('constructor');
    const rows = describeReady({ cam: SCOPE_CAM, setup, readiness: { ...SCOPE_READY, buffer: 'toString', motion: '__proto__', sound: 'hasOwnProperty' } }, stub);
    expect(rows.find((row) => row.key === 'buffer').text).toBe('toString');
    expect(rows.find((row) => row.key === 'motion').text).toBe('__proto__');
    expect(rows.find((row) => row.key === 'sound').text).toBe('hasOwnProperty');
  });

  test('no readiness answer yet: nothing to draw', () => {
    expect(describeReady({ cam: SCOPE_CAM, setup: describeSetup(ARGS), readiness: null })).toBeNull();
  });
});

describe('#1282 phase 2e: deleteFailureText keeps the server\'s sentence for a refusal and the page\'s own phrase for anything else', () => {
  test('a 403 or 409 with a sentence: the sentence as it came; without one, or any other failure: the key it was given', () => {
    expect(deleteFailureText(Object.assign(new Error('Not yours'), { status: 403 }), 'k.fallback')).toEqual({ text: 'Not yours' });
    expect(deleteFailureText(Object.assign(new Error('Protected'), { status: 409 }), 'k.fallback')).toEqual({ text: 'Protected' });
    expect(deleteFailureText(Object.assign(new Error(''), { status: 403 }), 'k.fallback')).toEqual({ key: 'k.fallback' });
    expect(deleteFailureText(Object.assign(new Error('boom'), { status: 500 }), 'k.fallback')).toEqual({ key: 'k.fallback' });
    expect(deleteFailureText(undefined, 'k.fallback')).toEqual({ key: 'k.fallback' });
    expect(deleteFailureText(null, 'k.fallback')).toEqual({ key: 'k.fallback' });
  });
});

// ================================================================================================================ composed phrases and French
describe('#1282 phase 2e: ★ composed phrases have their inner phrases translated, and French reads the way a person would', () => {
  test('the storage card in French: a count in French\'s own form (0 and 1 are "one"), the path as code where the translator put it', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ ok: true, path: '/data/clips', usedBytes: GB, clipCount: 0, manualRecordings: { count: 0, bytes: 0 }, wakeClips: { count: 0, bytes: 0 } });
    const { container } = renderAs(FR_ADMIN, wrapped(<SettingsRecording />), { settings: FULL_SETTINGS });
    await waitFor(() => expect(container.querySelector('.storage-readout')).not.toBeNull());
    await waitFor(() => expect(container.querySelector('.storage-readout').textContent).toContain('Clips d’alerte : 1.00 GB · 0 clip'));
    expect(container.querySelector('.storage-readout div').textContent).toBe('Clips d’alerte : 1.00 GB · 0 clip');
    expect(container.querySelector('.storage-readout code').textContent).toBe('/data/clips');
    expect(container.querySelector('.storage-readout').textContent).toContain('Enregistré dans /data/clips');
    // The on-demand help: the word "avant" is in an <em> inside the translator's sentence.
    expect(container.querySelector('em').textContent).toBe('avant');
    expect(container.querySelector('em').parentElement.textContent).toBe('Appuyer sur Enregistrer garde aussi les secondes avant votre appui.');
  });

  test('the delete dialog in French: the sentence the translator wrote, with the count of clips in its own form, both in bold', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => (String(path).includes('clip-retention-preview') ? { ...PREVIEW_SOME, count: 1, oldestAt: null } : {}));
    vi.spyOn(api, 'put').mockResolvedValue({});
    const { user } = renderAs(FR_ADMIN, wrapped(<SettingsRecording />), { settings: FULL_SETTINGS });
    const field = await screen.findByLabelText('Keep clips for (days)');
    await user.clear(field);
    await user.type(field, '7');
    await user.click(screen.getByRole('button', { name: /Enregistrer|Save changes/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Enregistrer supprime 1 clip d’alerte (environ 3.00 GB) tout de suite.');
    expect([...dialog.querySelectorAll('strong')].map((el) => el.textContent)).toEqual(['1 clip d’alerte', '3.00 GB']);
  });

  test('the calibration sentence in French: the two figures where the translator put them, each around its own inner phrase', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    vi.spyOn(api, 'put').mockResolvedValue({});
    vi.spyOn(api, 'get').mockResolvedValue({ hours: 1, samples: [historyRow(1)] });
    __resetForTests();
    const { container } = renderAs(FR_ADMIN, wrapped(<Routes><Route path="/cameras/:id/:kind" element={<DetectionSettings />} /></Routes>),
      { cameras: [CAM], route: '/cameras/cam-1/sound', settings: { language: 'fr' } });
    await waitFor(() => expect(container.querySelector('[role="status"]').textContent).toContain('Sur les 5 dernières minutes'));
    const status = container.querySelector('[role="status"]');
    expect(status.textContent).toContain('le son a atteint en moyenne 3.2 dB au-dessus le niveau de la pièce, avec un pic 9.4 dB au-dessus.');
    expect([...status.querySelectorAll('strong')].map((el) => el.textContent).slice(1)).toEqual(['3.2 dB au-dessus', '9.4 dB au-dessus']);
    vi.useRealTimers();
  });

  test('Clip management in French: the title, the count, a skipped note in French\'s many/other form, the camera in the play button', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => (path === '/cameras/clips/protected' ? { alerts: [], wake: [] } : [CLIPS[0], CLIPS[2]]));
    vi.spyOn(api, 'post').mockResolvedValue({ deleted: 1, skipped_protected: 3 });
    const { user } = renderAs(FR_ADMIN, wrapped(<ClipManagement />), { settings: { language: 'fr' }, route: '/settings/clips' });
    expect(await screen.findByRole('heading', { name: 'Gestion des clips' })).toBeInTheDocument();
    expect(await screen.findByText(/^2 clips · /)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Lire le clip de / }).length).toBe(2);
    await user.click(screen.getAllByRole('checkbox')[0]);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete 1' }));
    expect(await screen.findByText('3 clips protégés ont été gardés')).toBeInTheDocument();
  });

  test('the date filter in French: the days count and a day\'s own name', async () => {
    const { user } = renderAs(FR_ADMIN, wrapped(<ClipDatePicker selected={new Set(['2026-09-03', '2026-09-20'])} onToggle={() => {}} onClear={() => {}} availableDays={new Set(['2026-09-03', '2026-09-20'])} labelFor={(k) => k} />),
      { settings: { language: 'fr' } });
    expect(await screen.findByRole('button', { name: '2 jours' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '2 jours' }));
    expect(screen.getAllByRole('button', { name: /: clips disponibles$/ }).length).toBeGreaterThan(0);
  });

  test('the recordings and timelapse cards in French', async () => {
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
    vi.spyOn(api, 'get').mockResolvedValue([{ id: 't-1', night_date: '2026-09-01', duration_s: 42 }]);
    const first = renderAs(FR_ADMIN, wrapped(<TimelapseCard childId="kid-1" nightDate="2026-09-01" />), { settings: { language: 'fr' } });
    expect(await screen.findByText('Accéléré')).toBeInTheDocument();
    expect(first.container.querySelector('.timelapse-hero').getAttribute('aria-label')).toMatch(/, lire l’accéléré$/);
    first.unmount();
    // The Recordings card reads the same stub: its title is the language's (the failure lines of this card are in the late-language tests).
    vi.spyOn(api, 'get').mockResolvedValue(RECORDINGS);
    renderAs(FR_ADMIN, wrapped(<RecordingsCard childId="kid-1" />), { settings: { language: 'fr' } });
    expect(await screen.findByText('Enregistrements')).toBeInTheDocument();
  });

  test('the panel in French: a few rows in the translator\'s words, and the rest in English where the language has nothing yet', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ ...SCOPE_READY });
    renderAs(FR_ADMIN, wrapped(<RecordingScopePanel cam={{ ...SCOPE_CAM, detect_source: 'mqtt' }} />), { kids: SCOPE_KIDS, settings: { timezone: 'UTC', language: 'fr' } });
    expect(await screen.findByText('Enregistrement et alertes')).toBeInTheDocument();
    expect(screen.getByText('Les événements de la caméra (MQTT)')).toBeInTheDocument();
    // Readiness is fetched after the panel draws, and reads "Checking…" until it answers (#1350).
    expect((await screen.findAllByText('Prêt')).length).toBeGreaterThan(0);
    expect(screen.getByText('Set up')).toBeInTheDocument();
  });

  test('a silence with its name in the language\'s order', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ ...SCOPE_READY });
    renderAs(FR_ADMIN, wrapped(<RecordingScopePanel cam={{ ...SCOPE_CAM, alerts_snoozed_until: Date.now() + 3600000, alerts_snoozed_by: 'Child A' }} />), { kids: SCOPE_KIDS, settings: { timezone: 'UTC', language: 'fr' } });
    expect(await screen.findByText(/^Jusqu’à .+ par Child A$/)).toBeInTheDocument();
  });

  test('wake clips that are not eligible, in French: the reasons are joined by the language\'s separator', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ ...SCOPE_READY });
    renderAs(FR_ADMIN, wrapped(<RecordingScopePanel cam={{ ...SCOPE_CAM, child_id: null }} />), { kids: SCOPE_KIDS, settings: { timezone: 'UTC', language: 'fr', wake_clips_enabled: 0 } });
    expect(await screen.findByText(/^Non éligible : .* ; no child is assigned to this camera\.$|^Non éligible : .*Record wake-ups without alerting.* ; .*\.$/)).toBeInTheDocument();
  });

  test('Recording settings and General settings in French: a title, a heading and Save', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({});
    vi.spyOn(api, 'put').mockResolvedValue({});
    const first = renderAs(FR_ADMIN, wrapped(<SettingsGeneral />), { settings: { language: 'fr' } });
    expect(await screen.findByRole('heading', { name: 'Réglages généraux' })).toBeInTheDocument();
    expect(screen.getByLabelText('Fuseau horaire')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeInTheDocument();
    first.unmount();
    renderAs(FR_ADMIN, wrapped(<SettingsRecording />), { settings: FULL_SETTINGS });
    expect(await screen.findByRole('heading', { name: 'Enregistrement' })).toBeInTheDocument();
  });

  test('a range error in French', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({});
    renderAs(FR_ADMIN, wrapped(<SettingsRecording />), { settings: FULL_SETTINGS });
    const field = await screen.findByLabelText('Keep clips for (days)');
    fireEvent.change(field, { target: { value: '999' } });
    fireEvent.submit(field.closest('form'));
    expect(await screen.findByText('Le nombre de jours doit être un entier')).toBeInTheDocument();
  });
});

// ================================================================================================================ a phrase the language lacks
describe('#1282 phase 2e: a phrase the language does not have shows English, never the key or a blank', () => {
  test('the screens with a stub that has a handful of phrases', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (path) => (path === '/cameras/clips/protected' ? { alerts: [], wake: [] } : CLIPS.slice(0, 2)));
    vi.spyOn(api, 'put').mockResolvedValue({});
    vi.spyOn(api, 'post').mockResolvedValue({});
    const first = renderAs(FR_ADMIN, wrapped(<ClipManagement />), { settings: { language: 'fr' }, route: '/settings/clips' });
    await waitFor(() => expect(document.documentElement.lang).toBe('fr'));
    await flush();
    const KEYS = /\b(settingsGeneral|settingsRecording|detection|clipManagement|clip|clipPlayer|clipDatePicker|recordings|timelapse|scopePanel|recordingScope)\.[A-Za-z.]+/;
    expect(document.body.textContent).not.toMatch(KEYS);
    expect(document.body.textContent).not.toMatch(/\{[A-Za-z]+\}/);
    expect(screen.getByRole('button', { name: 'Select all' })).toBeInTheDocument();
    first.unmount();
    vi.restoreAllMocks();
    vi.spyOn(api, 'get').mockResolvedValue({});
    renderAs(FR_ADMIN, wrapped(<SettingsRecording />), { settings: FULL_SETTINGS });
    await screen.findByRole('heading', { name: 'Enregistrement' });
    expect(document.body.textContent).not.toMatch(KEYS);
    expect(document.body.textContent).not.toMatch(/\{[A-Za-z]+\}/);
    expect(screen.getByLabelText('Pre-roll (seconds)')).toBeInTheDocument();
  });
});

// ================================================================================================================ re-translates when the language arrives
describe('#1282 phase 2e: ★ a message the screen keeps re-translates when the language arrives (the message is set BEFORE the gate opens)', () => {
  test('Recording settings: a save that failed with no words (a key), in the page and in the dialog', async () => {
    const g = gated();
    vi.spyOn(api, 'get').mockResolvedValue({});
    vi.spyOn(api, 'put').mockRejectedValue(new Error(''));
    const first = renderAs(FR_ADMIN, wrapped(<SettingsRecording />, { files: g.files }), { settings: FULL_SETTINGS });
    await first.user.click(await screen.findByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Could not save')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText(`${M}Could not save`)).toBeInTheDocument();
    first.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    // In the dialog.
    const g2 = gated();
    vi.spyOn(api, 'get').mockImplementation(async (path) => (String(path).includes('clip-retention-preview') ? PREVIEW_SOME : {}));
    vi.spyOn(api, 'put').mockRejectedValue(new Error(''));
    const second = renderAs(FR_ADMIN, wrapped(<SettingsRecording />, { files: g2.files }), { settings: FULL_SETTINGS });
    const field = await screen.findByLabelText('Keep clips for (days)');
    await second.user.clear(field);
    await second.user.type(field, '7');
    await second.user.click(screen.getByRole('button', { name: 'Save changes' }));
    const dialog = await screen.findByRole('dialog');
    await second.user.click(within(dialog).getByRole('button', { name: 'Save and delete clips' }));
    expect(await within(dialog).findByText('Could not save')).toBeInTheDocument();
    await settle(g2);
    expect(await within(dialog).findByText(`${M}Could not save`)).toBeInTheDocument();
  });

  test('Recording settings: a limit out of range (a key)', async () => {
    const g = gated();
    vi.spyOn(api, 'get').mockResolvedValue({});
    renderAs(FR_ADMIN, wrapped(<SettingsRecording />, { files: g.files }), { settings: FULL_SETTINGS });
    const field = await screen.findByLabelText('Keep clips for (days)');
    fireEvent.change(field, { target: { value: '999' } });
    fireEvent.submit(field.closest('form'));
    expect(await screen.findByText('Keep clips for must be a whole number between 0 and 365 days (0 = no day limit)')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText(`${M}Keep clips for must be a whole number between 0 and 365 days (0 = no day limit)`)).toBeInTheDocument();
  });

  test('General settings: the server\'s own text stays as it came when the language arrives, and the words around it change', async () => {
    const g = gated();
    vi.spyOn(api, 'put').mockRejectedValue(new Error('Timezone is not valid'));
    const { user } = renderAs(FR_ADMIN, wrapped(<SettingsGeneral />, { files: g.files }), { settings: { language: 'fr' } });
    await user.click(await screen.findByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Timezone is not valid')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByRole('button', { name: `${M}Save changes` })).toBeInTheDocument();
    expect(screen.getByText('Timezone is not valid')).toBeInTheDocument();
  });

  test('Clip management: a list that failed (a key), a delete that failed (a key), a protected list that failed (a key inside a phrase), a skipped note (a key with a count)', async () => {
    const mount = (files, get, post) => {
      vi.spyOn(api, 'get').mockImplementation(get);
      vi.spyOn(api, 'post').mockImplementation(post);
      return renderAs(FR_ADMIN, wrapped(<ClipManagement />, { files }), { settings: { language: 'fr' }, route: '/settings/clips' });
    };
    const done = (view) => { view.unmount(); document.body.innerHTML = ''; vi.restoreAllMocks(); };
    // The list.
    let g = gated();
    let view = mount(g.files, async () => { throw new Error(''); }, async () => ({}));
    expect(await screen.findByText('Failed to load clips')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText(`${M}Failed to load clips`)).toBeInTheDocument();
    done(view);
    // The protected list, with the reason a phrase around the key.
    g = gated();
    view = mount(g.files, async (path) => { if (path === '/cameras/clips/protected') throw new Error(''); return [CLIPS[0]]; }, async () => ({}));
    expect(await screen.findByText('Couldn’t load protected clips: Couldn’t load protected clips.')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText(`${M}Couldn’t load protected clips: ${M}Couldn’t load protected clips.`)).toBeInTheDocument();
    done(view);
    // The delete.
    g = gated();
    view = mount(g.files, async (path) => (path === '/cameras/clips/protected' ? { alerts: [], wake: [] } : [CLIPS[0]]), async () => { throw new Error(''); });
    const remove = async () => {
      await view.user.click(await screen.findByRole('checkbox', { name: 'Select clip' }));
      await view.user.click(screen.getByRole('button', { name: 'Delete' }));
      await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete 1' }));
    };
    await remove();
    expect(await screen.findByText('Failed to delete clips')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText(`${M}Failed to delete clips`)).toBeInTheDocument();
    done(view);
    // The skipped note (a count in a key).
    g = gated();
    view = mount(g.files, async (path) => (path === '/cameras/clips/protected' ? { alerts: [], wake: [] } : [CLIPS[0]]), async () => ({ deleted: 1, skipped_protected: 2 }));
    await remove();
    expect(await screen.findByText('2 protected clips were kept')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText(`${M}2 protected clips were kept`)).toBeInTheDocument();
  });

  test('the recordings card: older recordings that failed to load (a key), a delete that failed (a key)', async () => {
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
    let g = gated();
    vi.spyOn(api, 'get').mockImplementation(async (path) => { if (path === OLDER_URL) throw new Error('offline'); return PAGE; });
    let view = renderAs(FR_ADMIN, wrapped(<RecordingsCard childId="kid-1" />, { files: g.files }), { settings: { language: 'fr' } });
    await view.user.click(await screen.findByRole('button', { name: 'See all recordings' }));
    await view.user.click(screen.getByRole('button', { name: 'Show older recordings' }));
    expect(await screen.findByText('Couldn’t load older recordings — try again.')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText(`${M}Couldn’t load older recordings — try again.`)).toBeInTheDocument();
    view.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
    g = gated();
    vi.spyOn(api, 'get').mockResolvedValue([RECORDINGS[0]]);
    vi.spyOn(api, 'del').mockRejectedValue(Object.assign(new Error('x'), { status: 500 }));
    view = renderAs(FR_ADMIN, wrapped(<RecordingsCard childId="kid-1" />, { files: g.files }), { settings: { language: 'fr' } });
    await view.user.click(await screen.findByRole('button', { name: /Child B Room/ }));
    const dialog = await screen.findByRole('dialog');
    await view.user.click(within(dialog).getByRole('button', { name: 'Delete recording' }));
    await view.user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await within(dialog).findByText('Couldn’t delete — try again.')).toBeInTheDocument();
    await settle(g);
    expect(await within(dialog).findByText(`${M}Couldn’t delete — try again.`)).toBeInTheDocument();
  });

  test('the clip player: a delete that failed (a key), a change of protection that failed (a key)', async () => {
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
    let g = gated();
    vi.spyOn(api, 'del').mockRejectedValue(new Error('x'));
    let view = renderAs(FR_ADMIN, wrapped(<ClipPlayerModal ev={EV} onClose={vi.fn()} onDeleted={vi.fn()} />, { files: g.files }), { settings: { language: 'fr' } });
    await view.user.click(screen.getByRole('button', { name: 'Delete clip' }));
    await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Couldn’t delete — try again.')).toBeInTheDocument();
    await settle(g);
    expect(await screen.findByText(`${M}Couldn’t delete — try again.`)).toBeInTheDocument();
    view.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
    g = gated();
    vi.spyOn(api, 'put').mockRejectedValue(new Error(''));
    view = renderAs(FR_ADMIN, wrapped(<ClipPlayerModal ev={EV} onClose={vi.fn()} />, { files: g.files }), { settings: { language: 'fr' } });
    await view.user.click(screen.getByRole('button', { name: 'Protect this clip' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t change protection. Try again.');
    await settle(g);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(`${M}Couldn’t change protection. Try again.`));
  });
});

// ====== APPEND ABOVE THIS LINE ======

// ================================================================================================================ every phrase was reached
describe('#1282 phase 2e: ★ every phrase of these screens was reached by the tests above', () => {
  // A phrase no test can put on screen, with the reason. Each is a branch the data cannot reach from this component, and the test below
  // fails if one of these is reached after all (so the list cannot rot).
  const UNREACHABLE = {
    'clipDatePicker.days (one)': 'one selected day shows that day\'s own label (labelFor), so the count phrase is only drawn for two or more: the "one" form is for a language whose rule puts 2 there',
  };
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // The English phrase as a pattern: every {placeholder} is anything (a value), the words around it must be on screen.
  // The phrase must END at a word boundary ("{count} day" is not "2 days": the 'one' form of a plural must be on a screen itself) and
  // must be a MARKED phrase (it starts with the stub's marker), so English typed into the JSX cannot stand in for a phrase.
  // A value at the very start of a phrase ("{count} day", "{meta}, play timelapse") is a short value with no marker in it, not any text,
  // or "§ Keep clips for … no day limit" would count as the phrase "1 day".
  const pattern = (phrase) => new RegExp(`${escape(M)}${phrase.startsWith('{') ? '[^§]{1,40}?' : ''}${phrase.replace(/^\{[A-Za-z]+\}/, '').split(/\{[A-Za-z]+\}/).map(escape).join('[\\s\\S]*?')}(?![\\p{L}])`, 'u');
  const reached = (phrase) => { const re = pattern(squash(phrase)); return [...seen].some((text) => re.test(text)); };
  const forms = (value) => (typeof value === 'string' ? [value] : [value.one, value.other]);

  test('both halves of every two-way phrase, and both forms of every plural, are on a screen the walker looked at', () => {
    if (seen.size === 0) return; // this test alone (a filtered run): nothing was rendered before it
    const missing = [];
    for (const [key, value] of Object.entries(ENGLISH)) {
      if (!AREAS.test(key)) continue;
      forms(value).forEach((phrase, index) => {
        if (!reached(phrase)) missing.push(`${key}${typeof value === 'string' ? '' : index === 0 ? ' (one)' : ' (other)'}`);
      });
    }
    const unexpected = missing.filter((entry) => !Object.keys(UNREACHABLE).some((key) => entry.startsWith(key)));
    expect(unexpected).toEqual([]);
    // Nothing on the list is stale: every entry really is unreached.
    for (const key of Object.keys(UNREACHABLE)) expect(missing.some((entry) => entry.startsWith(key)), key).toBe(true);
  });
});
