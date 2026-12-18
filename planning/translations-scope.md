# Translations: scope (issue #1282)

**Status: scoped, and all nine decisions below were taken on 2026-12-18 (the owner accepted every recommendation). Nothing is built, and phase 0 does not start until the owner says go.** Written 2026-12-18 from a read of `dev` at 5aa4a3a3 (0.53.1). Every number below was counted on that commit; the counts are rough where it says so. Reviewed by an independent Codex pass (`gpt-6-sol`) against the code; its findings are folded in (the week-start and push-fan-out points, the tier corrections, the registry checks, the settings table shape).

## What was asked

The issue (from an outside contributor who offers to write and maintain French) asks for: a language setting, one word file per language with English as the fallback, small PRs one area at a time, server-written text (alerts) in the household language, and guardrail tests like `nightSummaryPhrases.test.js`. The owner wants the scope widened in two ways: **a language per user**, and **a maintained list of the languages Nightlight offers**, so adding a language is a known, repeatable job and not a one-off.

## What the code looks like today (verified on `dev`)

| Fact | Where | Why it matters |
|---|---|---|
| About **21,500 lines of JSX in 85 components** (198 source files). A rough grep finds **380+ text nodes and 150 placeholder/title/aria-label/alt strings**, and that grep misses template strings and strings built in code, so the real count is higher. | `frontend/src` | This is the bulk of the work and the reason for area-by-area PRs. |
| **No per-user preference store.** `users` has columns for name, photo, MFA, `disabled`; each was added by an `ALTER TABLE`. Household settings are **one wide row** (`settings`, one column per setting) behind `PUT /api/settings` (admin only). `GET /api/settings` is `optionalAuth` but returns only an allow-list (`PUBLIC_FIELDS`), so a new column does not reach the sign-in screen until it is added there. | `db.js`, `routes/settings.js` | Both a per-user language and a household default are **schema changes** (a nullable `users.language`, a `settings.language` column), plus the public allow-list entry, the PUT handling, and the serialised user object at login and `/me`. |
| **Push alerts split in two.** Phone (FCM) tokens carry a `user_id` (`push_tokens.user_id`), and `activePushTokens()` already keeps only enabled users with a live session. But it returns only `token` and `base_url`, and `sendToAll()` sends **one title and body to every device**. Pushover, ntfy and Gotify are one shared recipient for the whole household. | `push.js`, `pushover.js`, `ntfy.js`, `gotify.js` | A per-user language works for FCM only, and needs the recipient query to return the user's language and the fan-out to build one message per language. The shared channels can use the household default and nothing else. This has to be stated, not discovered. |
| **Server text that a person reads:** `WORDING` in `detectionAlert.js` (2 phrases), `cameraStatusAlert.js`, `sleepReportAlert.js`, the test-notification routes (`routes/pushover.js`, `ntfy.js`, `gotify.js`), and **about 290 `{ error: '...' }` responses**. The UI shows `data.error` verbatim (`api.js`). | `backend/src` | Errors are the large, easy-to-forget part. Translating them on the server (by a header) would touch every route; mapping a stable `code` on the client touches only the errors a person actually sees. |
| **The night summary already separates facts from words**: the server sends keys and parameters, `nightSummaryPhrases.js` writes the sentences. It picks a variant with a seeded hash and chooses `zero` / `one` groups by English rules. | `nightSummary.js`, `nightSummaryPhrases.js` | The best-shaped part. Plurals need `Intl.PluralRules`. Its voice rules (descriptive only, no pronoun for the child, no advice, no sleep stages) must hold in every language, and a test cannot check them in a language its author cannot read. |
| **Dates and times are mostly locale-neutral already**: most calls use `Intl.DateTimeFormat([], ...)`, which follows the **browser's** language, not the app's. A few pin a locale (`greeting.js` and `homeTime.js` use `en-US` internally, `reviewConfirm.js` uses `en-GB`, `SleepDetail.jsx` uses `en-CA`). | `frontend/src/lib`, pages | With a language setting, the weekday and month names must follow it, or a French screen will show "Mon" and "Jan" whenever the browser is set to English. Each pinned locale has to be classified as "formats for display" (change it) or "formats for parsing" (leave it). **One browser-locale use is not display: `SleepReport.jsx` derives the week's first day from the browser (`localeWeekStart`) and sends it to the server as `week_start`, which decides which nights a weekly report includes** (a reported number). Same for the PDF's paper size and footer date, which use `navigator.language`. |
| **The PDF report is Helvetica only** and prints only Windows-1252 characters; anything else becomes `?`. That covers French, Spanish, German, Portuguese, Italian, Dutch and the Scandinavian languages. It does **not** cover Polish, Czech, Turkish, Greek, Cyrillic, Arabic, Hebrew or Chinese, Japanese, Korean. Embedding a font costs about a megabyte per script. | `reportPdf.js` | A language must say whether its PDF is supported. |
| **The backend image contains only `backend/src` and the built `frontend/dist`.** The server cannot import `frontend/src/locales`. | `Dockerfile` | The server needs its own word files and its own copy of the language list, and a test that the two lists agree. |
| `index.html` has `<html lang="en">`. The login and setup screens run before anyone is known. | `frontend/index.html`, `Login.jsx`, `Setup.jsx` | The signed-out language comes from the browser or the last choice on this device, then the household default. |
| **The mobile app has its own English**: `www/index.html` and `www/error.html` (bundled, shown before a server is chosen), and about 40 string lines in the Android code (counted by a rough grep; the Swift side was not counted), many pinned by tests on their exact wording. Separate repo. | `nightlight-mobile` | A later, separate phase; the web app's language cannot reach these screens. |

## Proposed design

**1. A registry of languages, one file the whole app reads.** `frontend/src/locales/languages.json`: for each language its code (`fr`), its own name (`Français`), `status` (`complete` or `partial`), `dir` (`ltr`; the field exists so a right-to-left language is a flagged decision, not a surprise), `pdf` (true if the report can print it), and a `maintainer` note. The picker is built from this list, so nothing is hard-coded in a menu. The server keeps a matching list in `backend/src/locales/languages.json`, and a test asserts the two files are **deeply equal** (every field, not just the codes). **Only codes in the registry are ever accepted or loaded, on every read as well as every write** (database, device storage, URL, browser language): that closes a path-selection hole in the dynamic `import()` of `locales/${code}.json` and an arbitrary-string hole in the new columns. An invalid stored value falls through to the next step of the order below, it never becomes an error.

**2. Which language a person sees, in order:** their own setting (`users.language`, null by default) → the household default (`settings.language`, default `en`) → English. Optional, off by default: **"Follow this device"** uses `navigator.language` if it is in the registry. Signed out (login, invite, setup), it is the device's last choice, then the browser language, then the household default (`GET /api/settings` is already public). Nothing changes for anyone who touches nothing, **and that includes formatting**: the app language chooses *words*, and weekday and month names; it never chooses the week's first day, the paper size or the clock form, which keep following the browser (the week's first day moves a reported number, see the table). So with no language set, a browser in another language still shows the same dates and week boundaries it does today. A browser tag such as `fr-CA` matches the registry code `fr` by dropping the region (a registry entry `fr-CA` would win over `fr`), the value is canonicalised before it is compared, and a language stored on the device is validated against the registry on every read. A shared device shows the previous person's language on its sign-in screen until someone signs in; that is stated in the docs, not prevented.

**3. The helper: in-house, about 100 lines, no dependency.** `t('key', { n })`, a missing key falls back to English, plurals through `Intl.PluralRules` for the active language (the phrase file declares the categories each language needs), only the active language is loaded (a code-split chunk), English is bundled. `react-i18next` is not needed for this scope: no ICU message format, no namespaces, no runtime language detection plugins. If a language ever needs more than `Intl.PluralRules` offers, revisit it then.

**4. Where the words live, and who sees what:**
- **Screens:** `frontend/src/locales/<code>.json`, flat keys named by area (`live.audio.mute`).
- **Errors:** the server adds a stable `code` next to the existing `error` text (some routes already return a `code` or `reason`; those meanings are kept, and a new code never reuses one). The client maps `code` to a translated message and **falls back to the English text it already receives**. Messages assembled from fields or from an underlying exception need structured parameters, not just a code. No route is forced to change at once: the errors a person meets (sign-in, save failures, camera setup) get codes first. This keeps old clients and old servers working (the existing rule: never break an open client).
- **Alerts and notification text:** `backend/src/locales/<code>.json`. FCM alerts use the **recipient's** language; Pushover, ntfy and Gotify use the household default. Stated in `docs/notifications.md` with the reason.
- **Night summary:** `nightSummaryPhrases` becomes one file per language with the same keys. A phrase is selected by `Intl.PluralRules(language)` category, which is a selector and not a grammar: a translator may restructure a whole sentence, a key with two counts is split into two keys, and a language that needs gender or case gets its own variants under the same key. Same voice rules in every language.
- **PDF:** a language with `pdf: false` shows the report in English (labels, dates and the footer in one consistent language, not a mixture) with a one-line note (decision 3 below); no font is embedded in this scope. The paper size and the first day of the week keep following the browser.

**5. Setting it.** Settings → Profile gets "Language" (own setting, plus "Follow this device"); Settings → General gets "Default language" for the household, admin only. Both lists come from the registry, each entry shown in its own language, with "(partial)" for a language below complete.

## Phases (each its own PR, in this order)

| # | What | Tier | Notes |
|---|---|---|---|
| 0 | Registry, helper, loader, the two settings (`users.language`, `settings.language`: two additive nullable/defaulted columns), the public allow-list entry, the self-service write path, the language in the `/me` and login payloads. **No visible change on screen, but a visible change in the API** | **T2**: a schema change (additive, so no rewrite of stored data), the validated-code surface, and a new write on `/me` | Tests: the two registry files deeply equal; an unknown code is rejected on write and ignored on read; the fallback chain; a missing key falls back to English; `fr-CA` resolves to `fr`; an old client that ignores the new field still works. |
| 1 | Shell: navigation, sign-in, setup, settings chrome, `<html lang>` | T1 | The signed-out path is the part to prove in a browser. |
| 2 | One area per PR: Live, Cameras, Children, Sleep (screens only), Settings, Caregivers | T1 each | Each PR moves its strings to `en.json` and adds nothing else. |
| 3 | Display locale: weekday and month names follow the app language; classify every pinned locale; **leave `week_start`, the paper size and the clock form on the browser** | T1 if it touches display only; **T2 the moment a week boundary or a report figure could move** | A French screen with English weekdays is the failure to test for; a report's nights must be identical before and after for the same browser. |
| 4 | Error codes, one area at a time | T1, **T2 for anything in `routes/auth.js` or the other auth/session routes** | Client falls back to the English `error` text. |
| 5 | Alerts and push text, per-recipient for FCM | **T2**: it changes `push.js` token selection and delivery fan-out | Test: two users, two languages, one alert, two titles; a user with no language gets the household default; the shared channels get one title. |
| 6 | Night summary phrases and plurals | T1, **owner review of the English voice rules applied to each language** | Needs a native reader. No stage names, no advice, no child pronoun, in every language. |
| 7 | PDF report labels, `pdf` flag | T1 | |
| 8 | Mobile: bundled pages and native prompts (`nightlight-mobile`) | T1 | A different repo and release. |

French can start at phase 1 as soon as phase 0 lands; the contributor's per-area PRs fit phase 2.

## Guardrails (tests)

The contributor's three, plus the ones this design adds. Each names what fails without it.
1. Every key used in code exists in `en.json` (the build-time check can scan `t('…')` calls); every key in `en.json` is used.
2. Every key in another language exists in `en.json`, with **exactly the same `{placeholders}`**.
3. Registry: the frontend and server lists agree; every `complete` language has every key; a `partial` language is allowed to lag.
4. **A missing key renders the English text, never the key name or an empty string** (a behavioural test with a stub language).
5. An unknown language code from the server, from storage or from the URL is ignored and English is used.
6. Plurals: for every key that takes a count, a language supplies **every category in `Intl.PluralRules(code).resolvedOptions().pluralCategories`**, and every count from 0 to 25 plus a few large ones selects a defined phrase (a count of 100000 must not fall off the end).
7. The voice test (no pronoun for the child, no sleep stage, no advice) runs per language against a **list that language's contributor supplies**; it cannot be written by someone who does not read the language, so the registry's `status` stays `partial` until a native reader has signed the list.
8. A rule for contributors in `CLAUDE.md` and `docs/development.md`: new user-facing text goes through `t()` into `en.json`. A test cannot reliably detect a hard-coded string in JSX, so this stays a review rule, not a lint (per the proportionate-testing rules).

## Documentation this needs

A `docs/translating.md` (how to add a language: copy `en.json`, add a registry line, what `status` means, how to test, who maintains it); the new settings in the settings docs with their **default and range** (language: `en`, any registry code; per-user: unset); `docs/notifications.md` stating which channels follow the household and which follow the recipient; `docs/sleep-tracking.md` (the PDF language limit); a CHANGELOG entry per user-visible phase.

## What it assumes about whoever installs it (building for someone else's house)

Language is never inferred from the timezone or a country. The default stays English, so an install that does not touch it is unchanged. The registry makes "which languages exist" a fact in one file, not folklore. Shared push channels follow the household, and that is a **documented limit**, not a silent one: a household whose two caregivers read different languages gets per-person wording on phone alerts only.

## Decisions (taken 2026-12-18: every recommendation below was accepted)

1. **Per user, household default, or both?** *Recommend both:* a per-user language with a household default behind it. The default also serves the shared push channels and the signed-out screens.
2. **Helper:** in-house, as above (*recommended*), or `react-i18next`.
3. **PDF in a language Helvetica cannot print:** (a) English report with a note, consistently English throughout (*recommended for now*), (b) embed a font (about 1 MB per script, a later decision), (c) block the language until (b). The registry's `pdf` flag keeps the choice per language.
9. **Formatting stays on the browser** (week start, paper size, clock form), and only words and weekday and month names follow the app language (*recommended*): it keeps every reported number identical for someone who adds a language. The alternative, one language for everything, would move report figures and is not recommended.
4. **Errors:** a `code` beside the English `error`, translated on the client (*recommended*), or translate on the server by language header (touches ~290 responses).
5. **Quality bar for listing a language:** `partial` is listed with a label from day one (*recommended*), or a language appears only when complete. And who maintains it: the contributor for French; any other language needs a named maintainer in the registry, or it is removed after a year without one.
6. **Machine translation:** accepted as a starting draft, never as `complete`, without a native reader (*recommended*), or not accepted at all.
7. **Which languages first after French:** only on request. A list of "common languages" is a list of what is *offered when someone volunteers*, not a promise to translate them: Nightlight has one maintainer and cannot read most of them.
8. **Mobile (phase 8) is separate** and can wait until the web app is in two languages.

## Not in scope

Right-to-left layout (the `dir` field exists so it is a deliberate step); the docs (they stay in English, as the issue says); translating camera or child names; a translation website or a crowdsourcing service; locale-specific units beyond what the existing `temp_unit` setting does.

