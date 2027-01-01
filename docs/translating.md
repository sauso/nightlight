# Translating Nightlight

> **French is a machine-translated draft; the rest is groundwork.** Nightlight shows English unless someone picks French. The app looks up its words in a language file
> (the navigation bar, the Settings menu, the screens you see before signing in, the setup guide, the Account page, the
> live view, the camera list, the camera settings screens, the Children tab and a child's page, a child's settings,
> the two logs under Settings, the sleep detail page, the rest of the sleep screens, General settings, Recording settings,
> the Motion, Sound and Alert schedule settings, Clip management, the recordings and timelapse cards, the Integrations hub,
> the Logs page and its log and diagnostics cards, the room climate history card, MQTT and ESPHome settings,
> a camera's Room climate settings, Remote access, the push notification settings, the Users list and each user's settings,
> the About page, the TV monitor and pairing pages, and the shared notices
> and dialogs already do). There are two language pickers (**Settings → Account → Language** for you, **Settings →
> General → Default language** for an admin); they show once the list holds more than one language, which it now does.
> French (`fr`) is listed as `partial`: a machine translation of those screens that no native reader has checked yet, so
> expect stiff or wrong phrases, and report them. Weekday and month names and the date order follow the language. Ages ("3m ago"), durations
> ("7h 12m") and clip lengths ("42s") follow the language too. File sizes ("1,20 Go") and decimal numbers ("21,5°C") follow it as well, with the unit symbols (°C, %, bpm) unchanged. Server error messages are translated too, sign-in and account ones included, apart from a few listed under "How a server message is translated". Notifications follow the
> language as well (see "How notification text is translated"), and so do the night summary's sentences (the headline on a
> child's card and the lines under the score; see "How the night summary is translated"). So do the weekly and monthly sleep
> report and its PDF, in a language the PDF's font can print (see "How the report and the PDF are translated").

The plan, step by step, is in [planning/translations-scope.md](../planning/translations-scope.md). The documentation
itself stays in English.

## The two language settings

Nightlight keeps a language for each person and one for the household. The server stores them and sends them to the
app. Each has a picker in the app, shown only when the list below has more than one language:

- **Settings → Account → Language** is yours. Its first choice, "Same as the household", clears your own and follows
  the household again. It saves as soon as you change it, and the language is remembered on this device for the
  sign-in screen. If the save fails you see the error and nothing changes. Choosing "Same as the household" makes this
  device **forget** the language it remembered: you have just said you have no language of your own, and a kept one would
  keep showing the sign-in screen in a language you opted out of.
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
  tablet shows the previous person's choice until someone signs in. The sign-in, invite, first-run and "can't reach the
  server" screens read the word files, so they follow that order (below); until a second language is on the list they
  all show English.
  Signed out, the order is this device's last choice, then the browser's languages, then the household's; signed in, it
  is your own, then the household's. A language that is not on the list is skipped at every step.
  One consequence to know: on the signed-out screens an English browser beats a household default of another language,
  because the browser's list is read first and `en-US` is a language on the list. The household default shows there only
  on a browser whose languages are not on the list. Once someone signs in, the household default applies as above.
- **Notifications sent to the whole household** (Pushover, ntfy and Gotify have one shared recipient) use the
  household language; the Nightlight app's own push alerts use each person's. See "How notification text is
  translated".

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

Today it lists English and French. French is a machine-translated draft (`partial`) until a contributor who reads
French has checked every phrase; its `maintainer` field names that contributor.

| Field | What it means |
| --- | --- |
| `code` | The language code, such as `fr`, or `fr-CA` for a regional variant. A browser set to a region that is not listed gets the language without the region (`fr-CA` gets `fr`). |
| `name` | The language's name in its own language (`Français`), as the picker will show it. |
| `status` | `complete`: every phrase is translated and checked by someone who reads the language. `partial`: listed with "(partial)" beside its name, and anything not yet translated shows in English. Machine translation is fine as a first draft, but a language stays `partial` until a native reader has checked it. |
| `dir` | `ltr` (left to right) or `rtl` (right to left). Right-to-left layout is not supported yet, so listing an `rtl` language is a deliberate decision, not something to discover later. |
| `pdf` | Whether the weekly and monthly PDF report can print the language. The report's font covers Western European languages (French, Spanish, German, Portuguese, Italian, Dutch, the Scandinavian languages) but not, for example, Polish, Greek, Cyrillic, Arabic or Chinese. A language with `false` gets its PDF report in English, all the way through, with a note beside the save message (see "How the report and the PDF are translated"). Leaving the field out counts as `false`. Mark a language `true` only if the guard test passes for it. |
| `maintainer` | Who keeps the language up to date. A language without a named maintainer for a year is removed from the list. |

## How dates and times are written

The app's language chooses the **words and the order** of a date: weekday and month names ("lundi 5 janvier") and where the day,
month and year go. In English nothing changes: the browser's own language still decides, exactly as before.

| | Follows | Why |
| --- | --- | --- |
| Weekday and month names, date order | The app's language. If the browser lists a variant of the same language (`fr-CA` for `fr`), that variant's conventions are used | A French screen with English weekdays is wrong. |
| 12-hour or 24-hour clock | **The browser** | A French app on an English browser keeps "3:12 PM"; this is the person's own device setting, not a language one. |
| First day of the week (the weekly report) | **The browser** | A reported figure depends on it, so choosing a language never moves a week boundary. |
| Ages ("3m ago"), durations ("7h 12m"), clip lengths ("42s") | The app's language, as words (`time.*` in the word files; `lib/timeWords.js`) | French reads "il y a 3 min", "7 h 12 min", "42 s". English is unchanged, and each screen keeps its own rounding: only the words moved. |
| Decimal numbers ("21.5°C"), file sizes ("1.20 GB") | The app's language: the decimal separator, and the unit word for a size (`size.*`; `lib/numberWords.js`) | French reads "21,5°C", "1,20 Go", "5 Mo", "12 Ko". The digits are the ones English prints (a figure is rounded the same way in every language, so a language never moves a reported number); only the separator changes. The unit symbols °C, %, bpm and dB are the same in every language. |
| Time zone | The household's timezone setting | Unchanged. |
| The PDF report | The app's language when the registry says its `pdf` flag is `true`, otherwise English throughout | The same weekday and month names as the screen. The clock and the paper size stay on the browser; the footer's date is in the household's timezone. See "How the report and the PDF are translated". |

## What the screens before sign-in do not translate yet

These screens (sign-in and its code step, the first-run setup, the caregiver invite page and "can't reach the server")
read the word files. Some text on or around them stays English for now, and none of it is a surprise to the code:

- **"Can't reach the server" stays English on a cold start.** A language other than English is a word file fetched from
  the server, and this screen is shown because the server did not answer. It reads the translation only if the language
  has loaded on this device already (in the same visit, or because the browser kept the file from an earlier one, which
  it may but need not). A device that has never loaded the language shows English there, and nothing retries: the page stays English for that visit, so the sign-in form that appears once the server is back is English too, until the page is reloaded.
- **Server error messages are translated here too**: a wrong password, a wrong code, a taken username, "Not
  authenticated", a password that is too short. A dead or already used invite link and a TV code that is no longer
  waiting are shown in the page's own translated words, as before. A photo that cannot be read is worded by the app
  itself (`frontend/src/lib/imageResize.js`, `frontend/src/lib/api.js`) and stays English. See "How a server message is
  translated", below.
- **The TV monitor, the pairing screen on the TV and the phone approval page** read the word files, including the TV password form. The phone approval page embeds the translated sign-in form.
  The approval card's "requested N minutes ago" line is translated; the TV code countdown keeps its MM:SS timer formatting.
- **The crash screen ("Something went wrong") stays English on purpose.** `ErrorBoundary` sits outside the language
  provider in `App.jsx`, so that a failure in the provider itself can still show an error screen; it has words in the
  file for the day that changes, but nothing reads a language there. The server-switch prompt used to sit outside
  the provider too and now sits inside it, beside the app, so its words follow the language.
- **The photo picker's two labels ("Add photo", "Change photo") are translated everywhere it is used**, including on
  Account, the child's and users' settings and the setup guide.

## What the setup guide and the Account page do not translate yet

The setup guide (every step, its buttons and its messages) and **Settings → Account** (profile, password, theme,
notifications, sign-in sessions and two-step sign-in) read the word files. Their short list of exceptions, all English
for now:

- **The camera discovery list and the manual camera form** (the screens inside "Add a camera") are translated now (see
  the camera settings screens, below), apart from the one-line summary of what the camera answered to a lookup, which
  the app builds in English from what the camera reported (it moves with the code that does the lookup, later). The picture-check step is translated end to end, including the camera tile it shows (see
  the live view, below).
- **The shared "couldn't load" notice, back link and dialog close button** read the word files. A screen still passes
  its own noun (such as "clips") as written until that caller gives the notice a translated noun key.
- **Error text** worded by the server is translated where the server sends a `code` for it (see "How a server message is
  translated"); every other server message, and the app's own "the server took too long" / "the request was aborted"
  messages, is shown as it arrives, in English. Tailscale's own error line (from the Tailscale card's data hook) stays
  English: the card shows its own copy for each `code` (`frontend/src/lib/tailscaleCopy.js`) and never the server's message.
- **Dates and ages follow the language** (see "How dates and times are written", below): the "active 5 minutes ago"
  wording on a session, the dates on an invite and the time a TV was last seen. Decimal numbers and sizes follow it too.
- **A letter shown in a round avatar**, when a child or person has no name yet, is a decorative fallback hidden from
  screen readers.

## What the live view and the camera list do not translate yet

The Live page (the camera tiles, the three-state audio button, the camera sheet, the pull-to-reconnect line, the
drag-to-reorder announcements and the empty states), the two video players' own words, the **Cameras** page and the
"Camera not connecting?" report box read the word files. What stays English for now:

- **The back button's "Back to" wording** reads the word files, using the label the page passes it. The tile on a
  child's page is translated (see the children and alert screens, below).
- **The camera settings screens are translated**: the camera form (including Advanced and the sign-in checks), the bed
  area picker and its paste box, the Nightlight Camera sensors screen, Camera controls, the Camera and recording menu,
  and the camera discovery list. The detection settings (Motion detection, Sound detection, Alert schedule) and the
  recording scope panel are translated too (see the recording, detection and clip screens, below). What stays English on
  them: the one-line summary of what a camera answered to a lookup, and the product names
  on them ("MQTT", "ESPHome", "Thingino"). Examples in an empty field (an address, a path) are examples, not words.
- **The shared "couldn't load" notice and Remove camera dialog** read the word files. The noun a caller passes to the
  notice can still be English (see above).
- **Messages from the server, the browser or the microphone code:** why a recording, a reboot or a talk request was refused
  is translated when the server sends a `code` (see "How a server message is translated"); what the stream request answered
  when it failed, and the two-way talk errors, are shown as they arrive.
- **The note on a GitHub issue the report box opens** is English on purpose: the project's maintainers read it, whatever
  language the person reporting speaks.
- **The names of two standards** ("ONVIF", "PTZ") on a camera card, like the app's own name, are not translated.
- **Units are left as they are**: the "°C", "°F" and "%" on a tile's temperature and humidity chips, and the recording timer. The temperature's
  decimal separator follows the language ("21,5°C"). The time a silence ends follows the language. A sentence around one takes it as a value.
- **A few texts the web part sends to the phone app follow the app's language:** the note after saving a PDF report and its
  failure messages, the share-sheet titles for a report, a clip and the diagnostics, the notification's "Multiple Cameras"
  and the lock screen's "Camera" and "Multiple Cameras" (`nativeApp.*` in the word files). **The phone app's own texts**
  (its dialogs, the rest of the background-audio notification and the permission prompts) are worded by the phone app,
  follow the **phone's** language, and arrive with the phone-app parts of this work. Two more stay English on purpose: the
  share-sheet title of the ESPHome readings export, and the messages the phone app returns to the web part when a call
  fails, which the web part matches by their English text.

## What the children and alert screens do not translate yet

The **Children** tab and its cards, a **child's page** (the child's camera tile, the Recent alerts card and the
morning question on the night card), a **child's settings** (add and edit, including the Remove child dialog) and the
two logs under **Settings** (camera history and recent alerts) read the word files. What stays English for now:

- **Parts shared with other screens** (the "couldn't load" notice, back button, dialog close button and "unsaved changes"
  line) read the word files. The sleep card on a child's page, the score words on a Children card
  ("Good", "Great"), the spoken score ("82, Good"), the "Protected" badge on an alert and what a sound was heard as
  ("Crying") read the word files.
- **A child's age** ("5 months") is left as it is for now. Durations ("7h 12m" / "7 h 12 min"), the "3m ago" in the logs
  and the clock time beside an alert follow the language. A sentence around one takes it as a value.
- **Text that comes from the server**: an alert's own detail line, and why a save or a clear was refused (also the two-word
  "Request failed" a child's page shows when a request fails with no message at all: it sits inside the shared "couldn't
  load" notice and stays English until error text is moved). The example
  in the sleep report hint ("asleep 8h12, 2 wakes, up 06:47") is translated, and follows the wording of the
  notification the server sends in that language (`backend/src/locales/`).
- **A letter in a round avatar** for a child with no name yet stays the English fallback; it is hidden from screen
  readers. A child's name is the name you typed, never translated.

## What the recording, detection and clip screens do not translate yet

**Settings → General**, **Settings → Camera and recording → Recording** (the storage card and the "Delete saved clips?"
dialog included), the **Motion detection**, **Sound detection** and **Alert schedule** screens, **Clip management**, the
**Recordings** and **Timelapse** cards, the date filter on the clip list, the "Delete clip" and "Delete recording"
questions, and a camera's **Recording and alerts** panel read the word files. What stays English for now:

- **The notifications themselves are translated by the server** (see "How notification text is translated"). The push
  settings pages (the hub with its On, Off, Not set up and Status unavailable badges, and the Pushover, Firebase, Gotify
  and ntfy pages, including the field help, the "Send test" line and the secret fields' "Saved: ..." line) read the word
  files. The app's fallback banner words ("Camera alert", "Motion detected") and its Android channel name stay
  English. Provider names, example values (`https://ntfy.sh`, a topic like `nightlight-alerts-x8k2`) and file names
  (`google-services.json`) are shown as typed. The Integrations hub, MQTT and ESPHome settings, a camera's Room
  climate settings, Remote access, the Logs page and its log and diagnostics cards, and the room climate history card
  already read the word files. The server card on Logs reads the word files too. ESPHome discovery,
  MQTT discovery and the Tailscale card already read the word files; Tailscale's data hook still supplies English errors.
- **Parts shared with other screens**: the "couldn't load" notice and its Retry, the dialog's close button, the "unsaved
  changes" notice, the clip and recording players' buttons, and the protection buttons and note read the word files.
  The noun in a load notice may still be passed in English by its caller.
- **Messages from the server:** why a save or a delete was refused (including a protected clip) is translated when the
  server sends a `code` (see "How a server message is translated"); text from an outside service is shown as it came. When
  a request fails and the server said nothing, the sentence shown is the app's own and is translated.
- **Units are left as they are**: "dB", "°C" and "°F". The sizes in the storage card and the clip list ("1.20 GB", French "1,20 Go") and the
  decimal figures follow the language. The clip lengths ("12s" / "12 s"), the day of the oldest clip in the delete question,
  the clip times, the weekday initials and the month name on the date filter follow the language. The schedule window's
  timezone is a name, shown as it is. A sentence around one takes it as a value.
- **Names that are not words**: the "Nightlight" choice under Detection source (the app's own name), the web address
  shown as an example in the alert image field, the timezone names in the General settings list, and the name of a
  camera or child.
- **Connection and sensor values** stay as supplied: ESPHome, MQTT, Tailscale, Home Assistant, ports, hosts, topics,
  certificate text, commands, example addresses and sensor units. Relative ages ("2 min ago", "less than a minute
  ago") and dates follow the language; sensor readings keep the sensor's own unit with the language's decimal separator, and the CSV size reads "5,3 Mo" in French; the phrases around them ("no update yet", "under 1 MB", "e.g. 192.168.1.60") are translated. The device
  class in the "No ESPHome sensors found" line (`temperature` or `humidity`) is what ESPHome's own configuration must
  say, so it stays English in every language, while the word for the kind of sensor beside it is translated. Server
  refusal text is translated when it has a `code`, and shown as supplied when it came from the device or service. The room climate page's "Couldn't load this camera" notice has a translated
  sentence but still gets the English noun "this camera" from its caller.

## What the sleep detail page does not translate yet

The sleep detail page (the night's summary, the timeline and its legend, the hover bubble, the room temperature and
heart rate / breathing tracks, the Wake-ups and Room activity tabs, the temperature insight card and the "Thanks, that's
recorded" receipt) reads the word files. So do the other sleep screens: the score card and its breakdown, the night
strip, the weekly and monthly report with its charts, the "Was this night right?" review button, "Recompute this night"
and its dialog, "Update past nights", the report link and the "Protected" badge on a clip. What stays English for now:

- **The night summary's sentences are translated** (the headline and the short lines under the score), see "How the night
  summary is translated". The timelapse card on the night page is translated.
- **The weekly and monthly report and its PDF are translated** (the figures and notes under the tiles, the slot names in
  the charts, the PDF's headings and footer), see "How the report and the PDF are translated". The note shown after
  saving the PDF in the phone app ("Saved. Look in your Downloads folder...") follows the app's language too.
- **The clip and picture viewers' buttons**, the "couldn't load this night" notice, the back button, the dialog's close
  button and the "unsaved changes" line read the word files. The load notice's noun "this night" is still English from
  its caller. Their titles on this page ("Wake-up", "Bed transition") are translated. The protect and unprotect buttons
  and the line that explains protection read the word files. The label a sound clip carries ("Crying", "Coughing", "Talking") is translated
  on this page and on the clip management page.
- **Units are left as they are**: "bpm" and "/min", the temperature units and the dash between two
  times. The decimal figures (the temperature, the restlessness figure) use the language's separator. The clock times, the durations ("7h 12m" / "7 h 12 min"), the clip lengths
  ("30s") and the weekday and month names in the report follow the language. A sentence around one takes it as a value. The timezone and the window in "Bed cam, 19:30–07:00,
  Australia/Melbourne" are values in the same way; the sentence that joins them, and the words for a camera that is
  switched off or gone, are translated.
- **Messages from the server** are translated when they have a `code`, and are otherwise shown as they arrive; the two-word "Request failed" the sleep detail page
  shows when a request fails with no message at all: it sits inside the shared "couldn't load" notice and stays English.
  (The weekly and monthly report's own "Request failed" is translated.)

## How a server message is translated

The server keeps writing its message in English. What changed (phase 4 of #1282) is that a refusal now also says *which*
message it is, so the browser can show the same message in the person's language:

```json
{ "error": "Setup changed. Reload and try again.", "code": "STALE_VERSION" }
```

- **The catalogue** is `backend/src/lib/errorCatalogue.js`: one entry per message, `code` to English text, with `{name}`
  where a value goes. A route answers with `sendError(res, status, code, { params })` (`backend/src/lib/apiError.js`).
  It throws when the code is not in the catalogue or a `{name}` has no value, so a typo fails a test and never reaches
  a person. The `error` text is the catalogue's English with the values filled in, byte for byte what the route sent
  before, so nothing that reads `error` changes.
- **The browser** looks for `error.<code>` in the active language's word file (`lib/errorText.js`, called from
  `lib/api.js`, so every screen that shows `err.message` is covered without being edited). If the phrase is there it is used,
  with the answer's `params`. If it is not (English, a language without that phrase, an answer with no `code`, a code the
  browser does not know, such as one from a newer server), the person sees the server's own English text. A message is
  never blank.
- **When two messages share one code** (the first-run setup keeps the codes it has always sent, such as `INVALID_CAMERA`)
  the answer also has a `key` naming the exact message, and the browser reads `key` before `code`. Existing codes keep
  their meaning; a client that reads `code` is not affected.
- **Quoted screen labels follow the screen.** A refusal that names a button or a field ("In bed", "Fell asleep") quotes it
  the way the language file words that screen, so the French message says "Endormissement", not a translation of its own.
  A re-score refusal's reason (`reason` / `coverage_minutes` beside `code`) is unchanged and is still the field to
  read from code; the `code` picks the sentence.
- **Text the server did not write stays English.** A message that wraps another error (for example "Couldn't reach the
  camera: {detail}") translates its own words and leaves the wrapped tail as it arrived. The words of an outside service
  (what Pushover, ntfy or Gotify answered, what a camera said, an MQTT broker's own error) are sent as they came, with no
  `code`; only the sentence we add around them, or the fallback we use when the service said nothing, is translated.
- **Tailscale answers keep their old `code`.** The Tailscale card has always read `code` (`busy`, `stop_uncertain`,
  `video_address_not_applied` ...), so those answers send the same `code` and add a `key` that names the exact message
  to translate. A "Settings -> Update past nights" refusal keeps its `reason` the same way; the screen branches on `reason`,
  never on the words, so the message can be translated. Text that a library produces
  (a body that is too large to parse, a malformed request) is sent with no `code` and stays English. The browser's own
  "took too long" and "aborted" messages, and the read-only demo's calm copy (a phrase of its own, `demo.readOnlyCalm`),
  are not part of the catalogue.
- **One message, one code, on the sign-in routes.** An unknown username and a wrong password get the same message, so
  they get the same `code` too: a code that differed would tell someone guessing which usernames exist. The same goes
  for every way a session can be over ("Invalid or expired session"), for the refusals of a two-step sign-in token, and
  for every "too many attempts" limit (`code: "RATE_LIMITED"`, with the message in `key`, as the first-run setup's
  limits send it). `ACCOUNT_DISABLED` and `TV_SESSION_RESTRICTED` keep the codes the screens already read, with no `key`.
- **What stays English on purpose:**
  - **Five machine answers** whose `error` is a word the page reads, not a sentence: `invite_invalid`,
    `invite_in_progress`, `pair_invalid`, `pair_busy` and `tv_limit`. The invite and TV pairing pages show their own
    translated words for them. They carry no `code`, so a page that is already open, from an older version, keeps working.
  - **A library's own message**, sent through the server's generic error handler with no `code` (see above).
  - **An outside service's words**, and the `{detail}` tail of a message that wraps another error (see above).
- **Adding a message:** put it in `ERRORS` (English, with `{name}` placeholders), add the same key as `error.<code>`
  to `en.json` (identical text) and a phrase to `fr.json` and any other language. `backend/test/error-catalogue.test.js`
  fails if `en.json` and the catalogue differ in either direction; `i18nKeys.test.js` holds `fr.json` to the same
  placeholders. An `error.*` key is looked up by code at run time, so the "unused key" check skips them and the
  catalogue test holds them instead.
- **A value in a phrase must reach the browser intact.** A param is a string or a finite number (the server refuses
  `NaN`, `Infinity` and a `Date`, which JSON would change). If an answer does not send a value the phrase asks for (an
  older server, a renamed param), the browser shows the server's English instead of a phrase with a literal `{max}` in it.
- **What a camera said stays what it said.** Where a camera, ffprobe or MediaMTX supplied the words ("Login failed (401)",
  an ONVIF fault, the reason a camera could not be deleted), they are shown as they arrived, in English: with no `code` when
  they are the whole message, or inside a translated sentence as `{detail}` / `{reason}`. Only the sentence around them, and
  the fallback used when the camera said nothing, are translated. The names in the "this move would change the sleep
  camera of ..." refusal are joined with the English word "and". The reasons "Start recording" gives (the feature is off,
  the camera is disabled, the camera is not buffering yet, the disk is full) are catalogue entries too (`recording.*`).
- **Converted so far:** the server's own generic answers (an unexpected failure, and a record that was deleted in
  another tab), the first-run setup, the camera routes (`routes/cameras.js`: add, edit, remove, reorder, clips,
  snapshots, the camera search, PTZ and reboot, the climate sensors, two-way talk), the child routes
  (`routes/children.js`: add, edit, remove, the sleep review and its corrections, re-score, the sleep report, the photo
  check in `lib/photo.js`), Settings (`routes/settings.js`: appearance, recording and clip limits, alert thresholds,
  MQTT, the broker search, "Update past nights"), recordings and timelapses, ESPHome, the notification services (push,
  Pushover, ntfy, Gotify), the diagnostics download, Tailscale and remote access, the media 404 and an unknown
  `/api/...` address, and the sign-in, account, invite and session routes (`routes/auth.js`, `middleware/auth.js`, the
  read-only demo and video-only guards). An oversized request body is not among them: the body parser answers it with
  the library's own English.
- **The read-only demo's refusal has a phrase (`error.DEMO_READ_ONLY`) that the app does not show**: `api.js` shows its
  own calmer sentence instead, ahead of the lookup, and that sentence is translated (`demo.readOnlyCalm`). It still
  recognises the refusal by its English text, which every server version sends (only a newer one adds the `code`).

## How notification text is translated

The server words its notifications (motion and sound alerts, camera offline and back online, long silence, the sleep
report and its follow-up, and the providers' **Send test** messages) from its own word files,
`backend/src/locales/<code>.json`. They are separate from the app's because the server cannot read the app's files once
the image is built. Who gets which language (each person on the app's own alerts, the household on Pushover, ntfy and
Gotify) is described in [notifications.md](notifications.md#the-language-of-a-notification).

- **The keys are `alert.*`**, flat and in alphabetical order, as in the app's files. `en.json` is the reference: every
  other file uses its keys and nothing else.
- **Keep every `{placeholder}`** as it is in English (`{camera}`, `{name}`, `{count}`, `{length}` ...). The value is put
  in as it is: a camera called `Cam {1}` stays `Cam {1}`. The tests refuse a phrase that loses a placeholder or adds
  one English does not have; if one gets through anyway, a phrase that asks for a value the server does not give is
  not used, and the English phrase is sent instead.
- **A count has one phrase per plural form**, by the names `Intl.PluralRules` gives your language, chosen on `{count}`.
  French has `one`, `many` and `other`. A missing form falls back to English.
- **Phrases about a child do not agree with a gender.** The app does not store one, so write them so they read for any
  child (French `sommeil 8 h 12`, not `endormi` or `endormie`; `Un enfant` for a hidden name).
- **A phrase that can reach ntfy must be Latin-1.** Nightlight drops anything outside Latin-1 from the text of an
  ntfy message that has no snapshot (titles are sent whole; the same rule is kept for them so there is one rule), so `l’alerte` would arrive as `lalerte` and `œ` would vanish. Use the ASCII apostrophe `'`, `oe` and
  three dots `...`. Accented letters (é, è, à, ç) and « » are Latin-1 and fine. The dash `—` is allowed only where the
  English phrase for that key has one. Three phrases never go to ntfy and are free
  of the rule: the Pushover and Gotify test messages, and Pushover's link title (`alert.common.link_title`).
- **The clock time** in a sleep report (`06:47`) is written the same way in every language: 24-hour, in the app
  timezone. The duration (`8h12`, French `8 h 12`) and its words come from the file.
- **What happens when a phrase is missing:** the English phrase is used. When a whole message cannot be built in a
  language, it is sent in English, and if even English fails, as `Nightlight` / `Alert`, so a notification is never
  blank. A language on the list with no file in `backend/src/locales/` sends English; a `complete` language must have
  one.
- **The server's log lines stay English**; they are for whoever runs the server. The one exception: when Pushover,
  ntfy or Gotify refuses a camera offline, back online or long-silence notification, the error line quotes its title,
  in the household language.
- **A phone alert must fit Firebase's size limit.** A phrase that makes a title longer than 250 characters, a text
  longer than 1000, or the whole message larger than about 3800 bytes (an accented letter is 2 bytes, many other
  characters 3) is not used on a phone, which gets the English instead. Keep phrases about as long as the English.
- **Testing:** `backend/test/alert-text.test.js` checks the word file of every listed language: the keys, the
  placeholders, the plural forms, the alphabetical order and the Latin-1 rule, and that the code names every key in
  `en.json` and no key outside it. `backend/test/alert-english-frozen.test.js` holds the English text word for word.

## How the night summary is translated

The sentences under a child's sleep score are not typed into the screen. The server sends *which facts* to say (a key such as
`wake_ups` and its numbers); the app turns them into one sentence from the word file. They are the `summary.*` phrases in
`frontend/src/locales/<code>.json`, and `en.json` is the reference.

- **A phrase is a list of variants, not one sentence.** Each key has two to four wordings per group, and the app picks one
  from the child and the date, so the same night always reads the same and different nights do not all read alike. Write
  each variant as a full sentence on its own; **do not reorder or merge them** (a different number of variants in your language
  is fine: the pick is per language).
- **The keys.** `summary.headline.<name>` (the one line on the child's card), `summary.<key>.<group>` (a line under the
  score) and `summary.blurb.<name>` (the joined sentences on the sleep page). The groups are `all` for a plain sentence;
  `more`, `less` and `about_the_same` for a comparison with the child's usual; `range` and `single` for the room
  temperature (`single` when both ends round to the same degree); `with_unwatched` and `without_unwatched` for the camera
  coverage line; and `none` and `count` for the number of wake-ups (see below). The app tests refuse a key or group that is
  not in this list, and a language may leave a whole key out (it then shows in English) but not half of one.
- **Keep the placeholders.** Each variant must contain every `{placeholder}` that all the English variants of that group
  contain (`{minutes}`, `{usual_minutes}`, `{count}` ...) and none English does not have. The tests check this per variant.
- **The wake-up count has two groups.** `none` is the night with no wake-ups, its own sentence ("No wake-ups were
  counted overnight."), not a plural form. `count` is one or more, and is a **plural object of lists**,
  `{ "one": [...], "other": [...] }`, with the plural forms your language needs (French `one`, `many`, `other`; the
  `many` list is the same as `other`). A count that is not a whole number of one or more (the server never sends one) reads
  as the plural sentence in every language. The English `one` sentences have no number in them ("One wake-up was counted"),
  so a `one` variant may not carry `{count}`.
- **A `{count}` next to a noun is only safe where the server guarantees a plural.** `wake_clustering` (always two or more
  wake-ups) and `room_activity_near_wakes` (its noun follows `{wakes}`, always two or more) put the number beside the noun in
  English. For any key where the count can be one, use the `count` group instead.
- **A comparison puts the number last** ("...than usual: 3"), so no wording needs "1 wake-ups".
- **The voice is the same in every language.** Descriptive only: what was measured and how it compares with this child's own
  recent nights. Calm, short, past tense, one sentence ending in a full stop, under 120 characters, no `!`, no emoji. **No
  pronoun for the child and no name** (it is "this child", never "he", "she", "they" or their French equivalents), no
  advice, no cause, no verdict (safe, healthy, good, bad), no sleep stage, no person (parent, mum, dad), and the bed is the
  bed, never a crib or a cot. Where a language needs a gender to agree with, write the sentence so it does not (French
  `{minutes} de sommeil`, not `endormi`).
- **A headline is under 40 characters.** The child's card has one line, and beside the score ring on a 375 px phone about 35
  characters fit before it is cut with an ellipsis.
- **Each language has a list of banned words**, `frontend/test/voice/<code>.json`:
  `{ "banned": [...], "reviewedBy": null }`. The test refuses any variant that contains one (whole word, any case; `’` and
  `'` are the same; a space in a term matches any whitespace) and a language that has summary phrases but no list. The
  list is what a **native reader signs**: `reviewedBy` stays `null` until someone has read both the list and the sentences,
  and the registry may not call a language `complete` while it is. It is a net with holes: it cannot tell whether a sentence
  reads well.
- **The French is a machine draft**, registered `partial`, with `reviewedBy: null`. The clock times and the durations
  (`10 h 0 min`) follow the language, as everywhere else.
- **Known limits.** `°C` / `°F` and `N%` keep one shape in every language (French would write `20 °C` and `50 %`), and the
  digits are Latin. A language whose grammar needs more than variants under one key (a case or a gender that changes the
  words around a number) is not covered. A language that has some of the keys shows the rest in English, and a
  duration inside such an English sentence is still written in the language's own form.
- **Testing:** `frontend/test/nightSummaryWords.test.jsx` holds each language's file to this shape (and the key set to the
  server's key table), `frontend/test/nightSummaryVoice.test.jsx` holds the voice, and
  `frontend/test/nightSummaryEnglishFrozen.test.jsx` holds the English word for word against two fixtures written before
  the words moved (so a reworded English sentence fails there).

## How the report and the PDF are translated

The weekly and monthly sleep report (the page, its charts and the PDF you can save from it) is worded in the word files.
The page's own phrases (the controls, the headings, the empty and failed states) are `sleepReport.*` and `reportCharts.*`.
The sentences the page and the PDF **share** are `report.*`: the figures' names and units, each change line ("up 8 points",
"15 minutes later"), the "so far", "not enough nights" and "camera changed" notes, the slot names in the charts, the "Not
counted" line, the best and worst night rows, and the estimate note. The PDF's own headings, column heads, footer, page
numbers and "(continued)" line are `report.pdf.*`. `en.json` is the reference, and the English is held word for word by
`frontend/test/reportEnglishFrozen.test.jsx`.

- **Which language the PDF is in is the registry's `pdf` flag.** With `pdf: true` the file is made in the app's language,
  with its weekday and month names. With `pdf: false` (or a language the registry does not list, or a registry with no
  `pdf` field) it is made in English **throughout**, month and weekday names included even if the browser is set to
  another language, and the page adds a note, in the app's language, beside the phone app's own save message: "The PDF is
  in English, because its font cannot print this language" (`sleepReport.pdf.englishOnly`). The note is not shown when
  the save failed. A mixture, such as a French heading over English sentences, is the failure this avoids.
- **The phone app's save note and failures are in the app's language** (`nativeApp.saved.downloadsOrShare`,
  `nativeApp.saveFailed`, `nativeApp.updateApp`), and so is the share-sheet title if the phone offers one. The save
  function itself still answers in English; the page recognises those three sentences and shows the words instead.
  Any other message is shown as it arrived.
- **What stays the browser's, not the language's:** the 12 or 24 hour clock (as on screen), the paper size (US Letter for
  the browser regions listed in `lib/reportLayout.js`, else A4) and the first day of the week. The footer's date is in the
  household's timezone.
- **Marking a language `pdf: true` is a promise the tests check.** The PDF uses the built-in Helvetica font, which prints only
  the Windows-1252 ("WinAnsi") characters, so French, Spanish, German, Portuguese, Italian and Dutch qualify and Polish
  (for example "ł"), Greek, Cyrillic, Arabic and Chinese do not. `frontend/test/reportPdfLanguage.test.jsx` loads every
  language the registry marks `true`, passes every `report.*` phrase and every page of every report case through the PDF's
  character filter and fails if any character would print as `?`. A no-break space (U+00A0) is fine; the narrow no-break
  space (U+202F) some browsers print before "PM" is turned into a plain space by the file, but do not type it in a phrase.
  A child's name is data and prints as typed: letters Helvetica cannot spell print as `?` in any language.
- **Every phrase has a plural form for the number the code gives it.** A count of wake-ups can be a half, so it is passed
  twice: `{count}` is the number (it picks the form: French reads 1.5 as `one`, English as `other`) and `{n}` is the same
  number as text with the language's decimal mark ("1,5 réveil"). Write both forms with the placeholders English has. The
  French needs a `many` form too (for a million or more: "{count} de minutes").
- **The "Not counted" line counts the same in every language.** A night is "not recorded yet" because the report says so
  (a flag on the slot), never because its words equal the English ones, so a translation cannot change a count.
- **The voice is the same as everywhere else.** Descriptive only, about what was measured. No advice, no cause, no sleep
  stage, no pronoun for the child and no name in a phrase ("il", "elle", "son", "sa", "ses" and the like), and the bed is
  "lit". The two warnings are kept in every language: "not a safety device" (every page's footer) and "not a medical
  measurement" (the estimate note). The tests check the French phrases for the pronouns, the sleep-stage and advice words.
- **Longer languages still fit.** The PDF measures its text with the real font. A sentence wraps; a column heading wraps in
  its column; a footer sentence that would run into the page number moves to its own line above the rule and the page's body
  stops short of it; the "(continued)" line shortens the child's name first. `reportPdfLanguage.test.jsx` builds every
  report case in made-up languages from 1 to 4 times as long as English and fails if text passes the right margin, the
  footer's parts overlap or the body reaches the footer. It does not look at a real PDF viewer.
- **Known limits.** The French is a machine draft with no native reader. There is no right-to-left PDF (no such language is
  registered). The report's digits are Latin. The phrases a translator is most likely to want to read twice are "Pas mesuré sur
  assez de ces nuits", "la moitié des nuits à environ N minutes près", "Temps d’endormissement" and the column head "Mesure".

## Adding a language

This works for the screens below and nothing else yet. French (`frontend/src/locales/fr.json`) is the worked example: a machine
draft, checked by the tests like any other language. Only the navigation bar, the Settings menu, the screens before sign-in, the setup
guide, the Account page, the live view with the camera list, the camera settings screens, the children and alert
screens, the sleep screens, the recording, detection and clip screens, the Integrations hub, the Logs page and its log
and diagnostics cards, the room climate history card, MQTT and ESPHome settings, a camera's Room climate settings,
Remote access, the push notification settings, the Users list and each user's settings, the About page, the TV monitor and pairing pages, and shared notices,
dialogs and media controls read the word files so far. Server error messages are translated through the `error.*`
phrases (with the few exceptions under "How a server message is translated"), and notification text through the
server's own word files (see "How notification text is translated"), and the night summary's sentences through the
`summary.*` phrases (see "How the night summary is translated"), and the weekly and monthly report and its PDF through the
`report.*` phrases (see "How the report and the PDF are translated"). The few texts the web part sends to the phone app follow the app's language (`nativeApp.*`); the phone app's own prompts follow the phone's language and are not translated yet. A shared load notice may include an English noun supplied by its caller.
Adding a language is:

1. Copy `frontend/src/locales/en.json` to `frontend/src/locales/<code>.json` and translate the phrases. Keep every
   `{placeholder}` exactly as it is in English.
2. For the notifications, copy `backend/src/locales/en.json` to `backend/src/locales/<code>.json` the same way (the
   rules are under "How notification text is translated"). A `partial` language may leave it out, and its
   notifications are then sent in English.
3. Add the language to **both** registry files, with `status: "partial"` until a native reader has checked every phrase.
4. Run the tests (see [development.md](development.md)).

Phrases that include a count list one version per plural form your language uses, by the names
`Intl.PluralRules` gives them: English has `one` and `other`, Polish `one`, `few`, `many` and `other`, Arabic six. A
missing phrase, or a missing plural form, shows in English rather than as a blank.

The tests that guard a language file (`frontend/test/i18nKeys.test.js`) also fail when a translation has a key English
does not, loses or invents a `{placeholder}`, or lacks a plural form its language needs; a language marked `complete`
must also have every key. A `partial` one may leave keys out. The night summary's `summary.*` phrases are lists of variants
and are held by their own tests instead (see "How the night summary is translated"), which also need a
`frontend/test/voice/<code>.json` for the language.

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
6. A message you keep in state (an error, a status) holds its key, or `{ text }` for text that came from the server,
   and calls `t()` where it is shown. A finished sentence in state stays in the language of the moment it was set, and
   a word file that finishes loading later never reaches it. `messageText(t, message)` in `lib/i18nParts.jsx` turns
   either shape into the text, and `fromServer(text)` wraps server text.
7. Markup inside a sentence ("Your username is **sam**") is not put in the phrase. Wrap the value in `MARKER` on both
   sides, call `t()` with that, and cut the result with `splitAround` (both in `lib/i18n.js`); the bold lands on exactly
   the value wherever a translator puts it. `AcceptInvite.jsx` does this for the username; `bold()` and `boldParts()`
   in `lib/i18nParts.jsx` do the wrapping and the cutting.
8. Run the frontend tests. `i18nKeys.test.js` fails on a key that is used but not in `en.json`, one that is in
   `en.json` but unused, and a computed key.

A second test, `noTypedEnglish.test.js`, fails when a word is typed straight into a screen: text between JSX tags, a
string child (`{'Save'}`, either side of `cond ? 'a' : 'b'`, a template or a `+` sentence), or an `aria-label`,
`title`, `placeholder`, `alt`, `what`, or one of our own components' word props (`label`, `sub`, `hint`, `note`). The message names the file and line. Move the phrase to `en.json` and
read it with `t()`. A few things are English on purpose: a product or protocol name (Tailscale, MQTT), a unit symbol
(°C, %, bpm: the same symbol in every language), an example value in a placeholder (a URL, a sample code), and the noun a shared load
notice is given (`what="this camera"`). Those are listed in `ALLOWED` in that test, each with its reason, matched by
file and exact text; an entry that no longer matches anything fails too, so the list cannot rot. Never add an entry
to get past the test for a sentence: translate it.

Not covered by a test: English built in a plain helper and passed in as a variable, words kept in a data array and
drawn later, and a native `confirm()`. Reviewers look for those. A message from the server is translated only if it has a catalogue code (see "How a server message is translated"). Write
an age, a duration or a number of seconds through `lib/timeWords.js` (the `time.*` words), a decimal through `formatDecimal` and a file size through
`bytesText` (`lib/numberWords.js`, the `size.*` words), never as a typed string or a bare `toFixed`.
