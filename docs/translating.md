# Translating Nightlight

> **Groundwork only.** Nightlight shows English everywhere today. The app can now look up its words in a language file
> (the navigation bar and the Settings menu already do), and there are two language pickers, but both stay hidden while
> English is the only language on the list, so nothing looks different yet. The steps for adding a language are marked as
> planned: they start working once more screens use the word files, in later updates.

The plan, step by step, is in [planning/translations-scope.md](../planning/translations-scope.md). The documentation
itself stays in English.

## The two language settings

Nightlight keeps a language for each person and one for the household. The server stores them and sends them to the
app. Each has a picker in the app, shown only when the list below has more than one language:

- **Settings → Account → Language** is yours. Its first choice, "Same as the household", clears your own and follows
  the household again. It saves as soon as you change it, and the language is remembered on this device for the
  sign-in screen. If the save fails you see the error and nothing changes.
- **Settings → General → Default language** is the household's, for admins only. It also saves as soon as you change
  it. It is not part of that page's **Save changes** button: the other settings still wait for the button, this one
  does not.

| Setting | Default | Values | Who changes it |
| --- | --- | --- | --- |
| **Your language** | Not chosen: you see the household language | any language on the list below, or not chosen | you, for your own account only |
| **Household language** | English (`en`) | any language on the list below | an admin |

How they differ, because that is the part that surprises people:

- **Your language can be cleared; the household language cannot.** Clearing yours means you follow the household again.
  The household always has one.
- **The household language is the one used before anyone signs in**, on the sign-in, invite and first-run screens,
  because nobody is known yet. A device also remembers the last language chosen on it for those screens, so a shared
  tablet shows the previous person's choice until someone signs in. The sign-in, invite and first-run screens do not use
  the word files yet (planned), so for now nothing on screen reads that remembered choice.
  Signed out, the order is this device's last choice, then the browser's languages, then the household's; signed in, it
  is your own, then the household's. A language that is not on the list is skipped at every step.
- **Notifications sent to the whole household** (Pushover, ntfy and Gotify have one shared recipient) will use the
  household language; the Nightlight app's own push alerts will use each person's (planned).

Only a language on the list is ever accepted. Anything else is refused, and a stored value that is not on the list (for
example after going back to an older version and forward again) is read as "not chosen", or as English for the
household, never as an error. A language is never guessed from your timezone or country. Upgrading changes nothing: every
existing account starts as "not chosen" and the household as English, which is what you see today. An older version
ignores both settings.

For API clients, the fields and the exact rules are in [architecture.md](architecture.md#languages-1282-groundwork-only).

## The list of languages

The list lives in two files that must match exactly: `backend/src/locales/languages.json` (for the server) and
`frontend/src/locales/languages.json` (for the app). The server cannot read the app's files once the image is built,
which is why there are two. A test fails if they differ in any way, or if a listed language has no word file.

Today it lists English only. French is next, from a contributor who reads and maintains it.

| Field | What it means |
| --- | --- |
| `code` | The language code, such as `fr`, or `fr-CA` for a regional variant. A browser set to a region that is not listed gets the language without the region (`fr-CA` gets `fr`). |
| `name` | The language's name in its own language (`Français`), as the picker will show it. |
| `status` | `complete`: every phrase is translated and checked by someone who reads the language. `partial`: listed with "(partial)" beside its name, and anything not yet translated shows in English. Machine translation is fine as a first draft, but a language stays `partial` until a native reader has checked it. |
| `dir` | `ltr` (left to right) or `rtl` (right to left). Right-to-left layout is not supported yet, so listing an `rtl` language is a deliberate decision, not something to discover later. |
| `pdf` | Whether the weekly and monthly PDF report can print the language. The report's font covers Western European languages (French, Spanish, German, Portuguese, Italian, Dutch, the Scandinavian languages) but not, for example, Polish, Greek, Cyrillic, Arabic or Chinese. A language with `false` will get its PDF report in English, with a note (planned). |
| `maintainer` | Who keeps the language up to date. A language without a named maintainer for a year is removed from the list. |

## Adding a language (planned)

This does not work end to end yet: only the navigation bar and the Settings menu read the word files so far, and no
language file ships. Once more screens do, adding a language will be:

1. Copy `frontend/src/locales/en.json` to `frontend/src/locales/<code>.json` and translate the phrases. Keep every
   `{placeholder}` exactly as it is in English.
2. Add the language to **both** registry files, with `status: "partial"` until a native reader has checked every phrase.
3. Run the tests (see [development.md](development.md)).

Phrases that include a count list one version per plural form your language uses, by the names
`Intl.PluralRules` gives them: English has `one` and `other`, Polish `one`, `few`, `many` and `other`, Arabic six. A
missing phrase, or a missing plural form, shows in English rather than as a blank.

The tests that guard a language file (`frontend/test/i18nKeys.test.js`) also fail when a translation has a key English
does not, loses or invents a `{placeholder}`, or lacks a plural form its language needs; a language marked `complete`
must also have every key. A `partial` one may leave keys out.

## Adding a string

For contributors changing the app, not translators. New text a person reads in the web app goes into
`frontend/src/locales/en.json` and is shown with `t()`; it is not typed into the screen.

1. Add the English phrase to `frontend/src/locales/en.json` under a flat, dotted key named by area and meaning:
   `settings.hub.general.label`, `nav.live`. Keep the keys in alphabetical order.
2. In the component, `const t = useT();` (from `lib/I18nContext.jsx`) and write `t('settings.hub.general.label')`.
   A screen rendered with no provider (most tests) shows English.
3. A value that varies goes in a `{placeholder}`: `"{role} · Account"` with `t('settings.hub.accountSub', { role })`.
   Never join pieces of a sentence in code; a language may need a different order.
4. A count uses plural forms: the phrase is an object, `{ "one": "{count} night", "other": "{count} nights" }`, and
   the call passes `count`.
5. A label that sits in a list of data (a tab bar, a row list) stores its key with `tk('nav.live')` and is looked up
   with `t(item.labelKey)` where it is drawn. `tk` does nothing at run time; it lets the key test see the key. Do not
   build a key from other text (`` t(`nav.${name}`) ``): the test cannot see it and refuses it.
6. Run the frontend tests. `i18nKeys.test.js` fails on a key that is used but not in `en.json`, one that is in
   `en.json` but unused, and a computed key.

Not covered by a test: a string typed straight into the screen. Reviewers look for those. Date and time wording,
weekday and month names, and messages from the server are later phases and are not translated yet.
