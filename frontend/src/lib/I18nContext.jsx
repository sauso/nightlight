import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { setErrorLanguage } from './errorText.js';
import { setMultipleCamerasLabel, DEFAULT_MULTIPLE_CAMERAS_LABEL } from './nativeBridge.js';
import { useAuth } from './AuthContext.jsx';
import { useSettings } from './SettingsContext.jsx';
import {
  REGISTRY, DEFAULT_LANGUAGE, ENGLISH, WORD_FILES,
  knownLanguage, resolveLanguage, getDeviceLanguage, setDeviceLanguage, loadMessages, createTranslator,
} from './i18n.js';

// Translations phase 1a (issue #1282; design in planning/translations-scope.md): the provider that decides which language
// the app is in, loads its words, and hands every screen a t() through useT().
//
// WHAT IT MUST NEVER DO: blank the app. It is mounted above every route (App.jsx), so a throw here, or an await that
// never returns, would take the sign-in screen with it. Hence:
//   - ENGLISH IS NEVER LOADED. It is bundled (i18n.js imports it), so for English the words are in hand on the very first
//     render, with no effect, no request and no state change in between: an English install behaves exactly as it did
//     before this file existed (the one invariant of this phase).
//   - A language that is slow, missing or failing to load keeps the previous words on screen (English at start). loadMessages
//     never rejects and answers English for anything it cannot load; the .catch below is only a seatbelt.
//   - useAuth() and useSettings() may answer null (tests render without them, and so can a future shell): both are
//     read as `|| {}`.
//
// TWO CONTEXTS, NOT ONE. Everything that renders text reads t (TranslatorContext); only the two pickers need the list of
// languages, what the person chose and the save function (LanguageContext). One context holding both would re-render every
// translated component whenever the picker's data changed. Both values are memoised, and the provider is rendered with its
// `children` prop unchanged, so an AuthProvider/SettingsProvider re-render (they publish a new object each time) does not
// re-render the app below it.

const ENGLISH_VIEW = { language: DEFAULT_LANGUAGE, messages: ENGLISH };
// ONE module-level translator for "no provider". useT() with no provider (every existing test that renders a screen alone,
// and nothing else) returns this same function every call, never a new one, so it cannot cause a re-render either.
const ENGLISH_T = createTranslator(ENGLISH, { language: DEFAULT_LANGUAGE });

const TranslatorContext = createContext(ENGLISH_T);

// With no provider the list is English only, whatever the real registry holds: there is no one to save a choice, so a picker
// built on this list has nothing to offer and renders nothing (the existing tests render screens alone and must see no picker).
const NO_PROVIDER = {
  language: DEFAULT_LANGUAGE,
  languages: REGISTRY.filter((e) => e.code === DEFAULT_LANGUAGE),
  chosen: null,
  setLanguage: () => Promise.reject(new Error('The language cannot be changed here')),
};
const LanguageContext = createContext(NO_PROVIDER);

// `registry`, `files`, `storage` and `browser` are for the tests (a stub registry and stub word files): they
// default to the real ones, so App.jsx passes nothing.
export function I18nProvider({ children, registry = REGISTRY, files = WORD_FILES, storage, browser }) {
  const { user, refresh } = useAuth() || {};
  const { settings } = useSettings() || {};

  // This device's last choice, for the signed-out screens. State, not a read on every render: setLanguage changes it, and
  // the resolution below must see the change (a localStorage read on every render would not re-render anything).
  const [device, setDevice] = useState(() => getDeviceLanguage({ storage, registry }));

  // The language the person has JUST saved for themselves, until the auth context catches up. The server answers a save with
  // the whole user, but AuthContext exposes no way to publish it and its refresh() swallows a failed read (Account, Users and
  // this all call it): trusting refresh() alone could leave the picker, and the words, on the OLD choice next to a "saved".
  // Keyed by user id so a different person signing in never inherits it; cleared as soon as the auth user's own language
  // changes (a refresh that worked, or a sign-out), because from then on the server's word is the better one.
  const [justSaved, setJustSaved] = useState(null); // { userId, language } | null
  useEffect(() => { setJustSaved(null); }, [user?.id, user?.language]);
  const chosen = justSaved && justSaved.userId === user?.id ? justSaved.language : (user?.language ?? null);

  const signedIn = !!user;
  // Scope §2: the order differs by state. Signed in: the person's own, then the household's. Signed out: this device's last
  // choice, then the browser's languages, then the household's. resolveLanguage picks the order from `signedIn`, so the
  // signed-out path can never read the (signed-in) person's setting: `user` is not even looked at when `signedIn` is false.
  const browsers = browser ?? (typeof navigator === 'undefined' ? undefined : (navigator.languages?.length ? navigator.languages : navigator.language));
  const target = resolveLanguage({ signedIn, user: chosen, household: settings?.language, device, browser: browsers }, registry);

  // ONE state value holds the language AND its words, so the two can never disagree (English words under a French plural
  // rule, or the reverse). Only ever set from loadMessages' answer, which names the language the words are really in.
  const [loaded, setLoaded] = useState(ENGLISH_VIEW);
  // The view on screen. English is derived at render, not taken from `loaded`, so choosing English never waits on an effect:
  // there is no frame in which the previous language's words show under an English choice. Any other language shows what
  // has been loaded so far: the previous words until the new file arrives.
  const view = target === DEFAULT_LANGUAGE ? ENGLISH_VIEW : loaded;

  // Which load is current. A slow answer for a language the person has since left must not overwrite a newer one (as
  // SettingsContext's reqSeq does). Also bumped on unmount, so a late answer lands nowhere.
  const loadSeq = useRef(0);
  useEffect(() => {
    const mine = ++loadSeq.current;
    if (target === DEFAULT_LANGUAGE) {
      setLoaded(ENGLISH_VIEW); // a later switch away from English must not start from a stale language's words
      return () => { loadSeq.current += 1; };
    }
    loadMessages(target, { registry, files })
      .then((result) => { if (mine === loadSeq.current) setLoaded(result); })
      .catch(() => {});
    return () => { loadSeq.current += 1; };
  }, [target, registry, files]);

  // <html lang> and dir follow the language actually SHOWN (not the one asked for: a failed load keeps English words, and
  // a page that says lang="fr" over English text reads wrongly to a screen reader and to the browser's translate offer).
  // Remembered and restored on unmount, so a test (or anything that unmounts the app) does not leave lang="fr" behind.
  useEffect(() => {
    const root = document.documentElement;
    const before = { lang: root.getAttribute('lang'), dir: root.getAttribute('dir') };
    return () => {
      for (const [name, value] of Object.entries(before)) {
        if (value === null) root.removeAttribute(name); else root.setAttribute(name, value);
      }
    };
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    const entry = registry.find((e) => e.code === view.language);
    root.setAttribute('lang', view.language);
    // Right-to-left layout is not supported yet (a registry entry that says `rtl` is a deliberate decision, see
    // docs/translating.md); the attribute is still set truthfully so the day it is, nothing here changes.
    root.setAttribute('dir', entry?.dir === 'rtl' ? 'rtl' : 'ltr');
  }, [view.language, registry]);

  const t = useMemo(() => createTranslator(view.messages, { language: view.language }), [view]);
  // The language server errors are shown in (lib/errorText.js): api.js is not a component, so it is handed the language and its words here.
  useEffect(() => {
    setErrorLanguage(view.language, view.messages);
    return () => setErrorLanguage(null, null);
  }, [view]);
  // The phone app's notification title for "several cameras" is the one native text the web sends, so it follows the app language
  // (nativeBridge.js, #1282 phase 8a). The cleanup puts the English back, so an unmount (or a test) never leaves a language behind.
  // setMultipleCamerasLabel cannot throw and ignores an empty word, so this can never blank the app.
  useEffect(() => {
    setMultipleCamerasLabel(t('nativeApp.multipleCameras'));
    return () => setMultipleCamerasLabel(DEFAULT_MULTIPLE_CAMERAS_LABEL);
  }, [t]);

  // Latest refresh without making setLanguage depend on it: AuthProvider builds a new refresh function every render, and a
  // setLanguage that changed with it would change the language context's value on every auth re-render.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const userId = user?.id;

  // Save THIS person's own language (null = follow the household). Order matters:
  //   1. the PUT. If it fails nothing else happens: no words change, no device choice is stored, and the error reaches the
  //      caller (the picker shows it). The resolved language only moves after the server has agreed.
  //   2. the server's own answer is what we keep (it stores the registry's spelling of the code, and may answer null),
  //   3. the device remembers it for the signed-out screens (null forgets it: someone who follows the household has no
  //      personal choice to keep),
  //   4. a best-effort refresh so the rest of the app sees the new user.
  const setLanguage = useCallback(async (code) => {
    const me = await api.put('/auth/me', { language: code });
    const saved = knownLanguage(me?.language, registry);
    setJustSaved({ userId, language: saved });
    setDevice(setDeviceLanguage(saved, { storage, registry }));
    try { await refreshRef.current?.(); } catch { /* the save already happened; the words follow justSaved */ }
    return saved;
  }, [userId, registry, storage]);

  const languageValue = useMemo(
    () => ({ language: view.language, languages: registry, chosen, setLanguage }),
    [view.language, registry, chosen, setLanguage],
  );

  return (
    <TranslatorContext.Provider value={t}>
      <LanguageContext.Provider value={languageValue}>{children}</LanguageContext.Provider>
    </TranslatorContext.Provider>
  );
}

// t(key, params) for the language on screen. With no provider: English (see ENGLISH_T).
export function useT() {
  return useContext(TranslatorContext);
}

// For the two language pickers: { language (on screen), languages (the registry), chosen (this person's own, or null),
// setLanguage(code | null) }. With no provider the list is English only, so a picker built on it renders nothing.
export function useLanguage() {
  return useContext(LanguageContext);
}

// A registry entry as a picker shows it: its own name, plus "(partial)" while the language is not `complete` (so a person
// is told before choosing it that some of the app will still be in English).
export function languageLabel(entry, t) {
  return entry.status === 'complete' ? entry.name : t('language.partial', { name: entry.name });
}
