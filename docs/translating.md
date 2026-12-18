# Translating Nightlight

> **Groundwork only.** Nightlight shows English everywhere today, and there is no way to choose a language in the app
> yet. This page describes the pieces the translation work builds on. The steps for adding a language are marked as
> planned: they start working once the screens use the word files, in a later update.

The plan, step by step, is in [planning/translations-scope.md](../planning/translations-scope.md). The documentation
itself stays in English.

## The two language settings

Nightlight keeps a language for each person and one for the household. Neither has a control in the app yet; the server
stores them and sends them to the app, ready for the screens that will use them.

| Setting | Default | Values | Who changes it |
| --- | --- | --- | --- |
| **Your language** | Not chosen: you see the household language | any language on the list below, or not chosen | you, for your own account only |
| **Household language** | English (`en`) | any language on the list below | an admin |

How they differ, because that is the part that surprises people:

- **Your language can be cleared; the household language cannot.** Clearing yours means you follow the household again.
  The household always has one.
- **The household language is the one used before anyone signs in**, on the sign-in, invite and first-run screens,
  because nobody is known yet. Once the screens use it, a device will also remember the last language chosen on it for
  those screens, so a shared tablet shows the previous person's choice until someone signs in (planned).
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

This does not work yet: nothing on screen reads the word files until the next phase. When it does, adding a language
will be:

1. Copy `frontend/src/locales/en.json` to `frontend/src/locales/<code>.json` and translate the phrases. Keep every
   `{placeholder}` exactly as it is in English.
2. Add the language to **both** registry files, with `status: "partial"` until a native reader has checked every phrase.
3. Run the tests (see [development.md](development.md)).

Phrases that include a count list one version per plural form your language uses, by the names
`Intl.PluralRules` gives them: English has `one` and `other`, Polish `one`, `few`, `many` and `other`, Arabic six. A
missing phrase, or a missing plural form, shows in English rather than as a blank.
