# Changelog

All notable changes to Nightlight (server + web app) are documented here.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning
follows [Semantic Versioning](https://semver.org/). While on 0.x: minor bumps for new
features, patch bumps for fixes. History before 0.1.0 exists only as git history —
0.1.0 is the first tracked release, not the first release.

## [Unreleased]

### Added
- **You can log a child's naps (#1412).** A new **Naps** card on the child's page starts and ends a nap, adds a past one, and changes or deletes one, for any signed-in user. It shows the last 7 days and today's total. While a nap is running, sound alerts come through **Hold alerts until asleep**; motion alerts stay held, and the camera's alert schedule still applies. A nap nobody ended stops doing this at bedtime, or after 6 hours. The card says so when cry alerts are off, silenced, outside their schedule or may be held again. Naps do not change sleep nights, scores or reports.

### Changed
- The Docker Hub page is now the same as the README on GitHub, and is updated when a release changes it. The old page was out of date.
- **The ESPHome sensor list now says when a sensor is not used as heart or breathing rate (#1390).** Those two are recognised by the sensor's name or ID only ("heart rate", "respiratory rate"). A sensor measured in `bpm` or `brpm` that is used as neither now says what to call it. Which sensors are used is unchanged.

### Fixed
- Accented letters in ntfy notification titles arrived garbled, as did the text of a notification with a snapshot. They now arrive as written, and so do emoji, other scripts and the dash in titles such as "Nursery — motion", which used to be dropped. A very old self-hosted ntfy server would show encoded text instead (#1332).
- Saving your own profile with a first or last name that is not text is now refused with a clear message, instead of a server error (#1301).
- Switching a camera off or removing it at the moment the app was restarting its stream could leave the app pulling video from it until the next restart of the container. The stream now stays off, and a camera switched off at that moment no longer sends an offline alert (#1409).
- One camera that could not be set up at startup or during the five-minute check no longer stops the cameras after it in the list from being checked.

## [0.54.1] - 2027-01-01

### Changed
- **A quiet, empty room no longer counts as a sleeping child (#1393).** Where the sleep camera has a bed zone, the app now waits until it has seen your child put to bed before it can call them asleep, so **Hold alerts until asleep** is no longer released just because the room was quiet. If no put-down is seen, quiet starts counting 2 hours after the sleep window starts. A first put-down up to 3 hours after the start holds alerts again, and only the child's sleep camera can now end the hold. Wake clips also start later on a night where the put-down was missed.
- **Hold alerts until asleep now counts its 45 minutes from when your child is put to bed.** Before, it counted from the first held alert, so a noise in an empty room around bedtime could use it up, and the put-down itself then alerted. If no put-down is seen, alerts come through by 2 hours 15 minutes after the sleep window starts.
- **The app now records a second, slower room sound level for sleep tracking (#1394).** It ignores the sound alert settings. Nothing uses it yet: alerts, sleep figures and screens are unchanged. It stores loudness counts per minute, never audio, for 30 days, and adds about 3 MB per camera to the database.

### Fixed
- A night when nobody slept in the bed no longer reads as a full night asleep because someone made the bed shortly before the sleep window opened (#1359).
- Someone leaving the room before your child was put down is no longer taken for the morning wake, which showed a wake time before the bedtime and 0 minutes asleep (#1356).
- A child who keeps turning over in the morning is no longer given an earlier wake time when someone comes in and lifts them after the sleep window has closed (#1358).
- On the night the clocks go forward, a bedtime or wake time that falls in the skipped hour now moves forward in every timezone. West of UTC it moved back, so a short sleep window could end before it started (#1360).
- The sleep timeline no longer draws a wake-up after your child is already up for the day (#1364).
- The morning sleep report is no longer skipped when an admin recomputes the night just after the sleep window closes, and a night first reported as "no sleep data" or "no one in the bed" now gets a "Sleep report updated" once it can be scored, even if the wake time is still unknown (#1363).
- A camera moved to another child during the night no longer carries the first child's asleep state with it (#1366).
- The live night state no longer reports "not asleep yet" for an empty bed or a child without sleep tracking (#1367).
- The live night state no longer flips from awake to asleep and back for a few seconds in the middle of one wake-up. It now says asleep 4 minutes and 10 seconds after a wake-up ends, 10 seconds later than before (#1368).
- Saving a camera's detection settings twice in quick succession no longer leaves a second video or audio process running, which doubled alerts and bed exits. Switching a camera off or deleting it during a save no longer leaves sound detection running (#1365).
- When the server's clock is set back, two unrelated movements are no longer recorded as your child getting out of or into bed, and real ones are no longer missed until the clock catches up (#1369).
- When the server's clock is set back, sound alerts no longer go silent until the clock catches up (#1370).
- Sound detection with a **Sound confirm** time of less than 4 seconds no longer fails to learn the room's level when a camera sends its audio in bursts, which meant no sound alerts at all (#1371).
- ONVIF motion now works on cameras that use their own address for events. They passed the setup check and then never sent an alert (#1372).
- MQTT motion: a **Motion value** such as `ON` no longer matches letters inside another word (`motion_off`), a status or battery reading no longer counts as motion, and `zone_0_motion` is no longer read as "off". A **Motion value** now has to start a word: if yours relied on a match inside a longer one (`motion` in `VIDEOMOTION`), alerts stop until you enter the whole word. A message the broker had kept (retained) no longer alerts each time Nightlight reconnects (#1373).
- A bed zone that covers almost the whole picture no longer produces false bed exits from the few pixels left outside it (#1374).
- A camera that is away for a few minutes no longer has its sound detection stopped with "does this camera have a microphone?", and the room's learned sound level is kept (#1375).
- **Update past nights** no longer skips every night of a camera that has never sent an alert (#1376).
- The night summary no longer contradicts the wake-up count after you correct a night by a few minutes (#1377).
- **Show with today's settings** on a night you corrected now measures the night between your times from today's camera, instead of showing the saved camera's figures over today's timeline (#1378).
- An old night you corrected no longer shows an empty timeline and "No wake-ups counted" under a wake-up count. It says there is no timeline for that night (#1379).
- A time you corrected is no longer explained as coming from bed entry and exit detection (#1380).
- For developers: the night's `wake_at_sensor` field no longer appears beside a corrected wake time, or disappears without one, when the night is worked out again (#1381).
- The longest stretch can no longer be longer than the time asleep on a corrected night that is in progress again, and a date that does not exist (31 February) is refused instead of being read as a day in the next month (#1382).
- **Why this score** no longer shows "Coverage 100%" for a night with missed minutes, and times on the child's page and the sleep night page name the home timezone when your device is in another one (#1384).
- ONVIF motion alerts come back by themselves after a camera restarts or drops off the network. Before, some failures stopped them until the server was restarted or the camera was saved again. They can take a few minutes to return, up to about 10 after a long outage (#1399).
- A camera you switch off, delete or edit while the server's 5-minute check is running is no longer started again, or started with its old address (#1400).

### Security
- Updated the bundled `glob` package (through `rimraf` 6.1.7) to clear two Dependabot alerts. The app does not use the affected search options.

## [0.54.0] - 2026-12-31

### Added

- **Groundwork for choosing a language (#1282).** The server now keeps a language for each person (not chosen by default, so you follow the household's) and one for the household (English by default), and sends them to the app: `language` on your account (`/api/auth/me` and the sign-in answer) and on `GET /api/settings`, which answers it without a sign-in for the sign-in screen. Only a language on Nightlight's list is accepted (English and French) and anything else is refused; a stored value that is not on the list is read as "not chosen", or English for the household. Existing accounts and the household are unchanged by the upgrade, and an older version ignores both settings. See [translating.md](docs/translating.md).

- **The app can now show its words in another language once one is added, and has the two pickers for it (#1282).** The navigation bar and the Settings menu now read their words from a language file instead of having them typed in, and the page's `lang` follows the language shown. Which language is used: signed in, your own, then the household's, then English; signed out, the one last chosen on this device, then your browser's, then the household's, then English. A language that is not on Nightlight's list is skipped, and anything that cannot be loaded leaves English on screen. **Settings → Account → Language** (yours, with "Same as the household" to follow the household) and, for an admin, **Settings → General → Default language** each save as soon as you change them; General's is not part of that page's **Save changes**. Both stay hidden while only one language is on the list; French is on it from this version (see the next entry). The screens you see before signing in now read their words from the language file too: sign-in and its code step, the first-run welcome and account form, the caregiver invite page, and "can't reach the server". Signed out, they use the language last chosen on this device, then your browser's, then the household's. Choosing "Same as the household" on the Account page makes the device forget the language it remembered. The setup guide (every step, including the Tailscale card, the caregiver form and invite, the install and notification prompts) and the Account page (profile, password, theme, notifications, sign-in sessions and two-step sign-in) read the language file too. The Live page (the camera tiles and their menu, the audio button, the video players' messages, the pull-to-reconnect line and the drag-to-reorder announcements), the Cameras page and the "Camera not connecting?" report box read the language file too, and so does the camera tile in the setup guide's picture check. The camera settings screens read the language file too: the camera form (with Advanced and the sign-in checks), the bed area picker, the Nightlight Camera sensors screen, Camera controls, the Camera and recording menu, and the camera discovery list and manual form inside "Add a camera". The Children tab and a child's page (their camera tile, recent alerts and the morning question), a child's settings (add and edit), and the two logs under Settings (camera history and recent alerts) read the language file too. The sleep detail page (the night's summary, the timeline with its legend and hover bubble, the temperature and heart rate / breathing tracks, the Wake-ups and Room activity tabs, and the temperature insight card) and the "Thanks, that's recorded" receipt read the language file too. The one change in English is a count of exactly one on that page, which now reads "1 tracked night" and "1 minute covered" where it read "1 tracked nights" and "1 minutes covered", and "over this 1 night" where it read "over these 1 nights" (a verdict the server only gives from five nights on, so it cannot show in practice). The rest of the sleep screens read the language file too: the sleep card on a child's page and the score on a Children card, the score card and its breakdown, the night strip, the weekly and monthly report with its charts, the "Was this night right?" review, "Recompute this night" and its dialog, "Update past nights", the report link and the "Protected" badge on a clip, along with what a sound was heard as ("Crying") on an alert and on the sleep detail page. They read the same in English as before. The recording and clip screens read the language file too: General settings, Recording settings (the storage card and the "Delete saved clips?" question), the Motion detection, Sound detection and Alert schedule screens, Clip management with its date filter, the Recordings and Timelapse cards, the "Delete clip" and "Delete recording" questions, and a camera's "Recording and alerts" panel. They read the same in English as before, with one exception: on the clip management page, an alert clip or a protected clip whose camera has no name no longer reads "from null" in its play button. The clip and picture viewers' own buttons stay in English for now. The Integrations hub, the Logs page and its log and diagnostics cards, and the room climate history card read the language file too. MQTT and ESPHome settings (with their "Find devices" and "Find my broker" search cards), a camera's Room climate settings, and Remote access also read the language file; the English words are unchanged except for a test finding one sensor, which now says "1 sensor found" instead of "1 sensors found" (with or without encryption). The one-device limit and one-day maximum forms also use the singular, but their actual limits are 8 devices and 31 days. The push notification settings read the language file too: the hub with its On, Off, Not set up and Status unavailable badges, and the Pushover, Firebase, Gotify and ntfy pages, including their help text, the "Send test" line and the "Saved: ..." line under a stored token or key. They read the same in English as before. The About page and shared notices, dialog close and removal controls, media controls, protection buttons and note, demo banner, server card, server-switch prompts and the "Setup is still open" bar now read the language file too. The "Something went wrong" crash screen stays English on purpose: it sits outside the language machinery so a failure in that machinery can still show it. A missing label in a back link, load notice or wake-up clip title no longer prints "undefined". Caller-supplied nouns in load notices, dates and times, and error messages from the server stay in English for now; the notifications themselves now follow the language (see the French entry below). See [translating.md](docs/translating.md).

  The Users list and each user's settings page now read the language file too, including role names, invite and password guidance, session controls, and account access and removal questions. The TV monitor, the pairing screen on the TV and the phone approval page now read the language file too, including their status words, instructions and controls. Date and relative-time wording and server error messages stay in English for now.

- **French (machine-translated draft) can now be chosen (#1282).** **Settings → Account → Language** and, for an admin, **Settings → General → Default language** now offer "Français (partial)". Pick it and the screens the language file covers read in French; the rest stays English: the mobile app's own pages. The night summary's sentences (the headline on a child's card, and the lines under the score and the blurb on the sleep page) read in French too: each is one of two to four wordings, picked from the child and the date so a night always reads the same, and a wake-up count follows French's own plural rule ("un réveil", "3 réveils"). They keep the English voice rules in every language (descriptive only, no pronoun for the child, no advice or verdict, a headline under 40 characters), checked by a list of banned words per language that a native reader has still to sign. A language that lacks a sentence shows it in English, and in English every sentence reads word for word as before. `°C`, `°F` and the percentage keep one shape in every language (French would write `20 °C` and `50 %`). Notifications follow the language too: the app's own push alerts are written in each person's language (their own, then the household's, then English, read at every send), and Pushover, ntfy and Gotify, which have one shared recipient, use the household's, as do their **Send test** messages. In English every notification reads word for word as before. Camera and child names, the sleep report's clock time (24-hour) and the server's log lines are the same in every language; whether ntfy shows French accents correctly depends on your ntfy server and has not been tested. See [notifications.md](docs/notifications.md#the-language-of-a-notification). Server error messages are translated, the sign-in, account, invite and session ones included (a wrong password, a taken username, "Not authenticated"), and so is the read-only demo's "changes are disabled" note; what a camera or an outside service says stays as it said it, and the few answers that stay English on purpose are listed in [translating.md](docs/translating.md). The French was produced by machine from a style guide and checked by tests for the placeholders and plural forms, not by a person who reads French, so expect stiff or wrong phrases; the language stays marked "partial" until a native reader has been through it. Choose "Same as the household" to go back. Weekday and month names and the date order follow the language everywhere on screen and in the PDF; the 12 or 24 hour clock and the first day of the week in the weekly report stay on your browser's setting, so choosing a language never moves a report's week. Ages ("3m ago"), durations ("7h 12m") and clip lengths ("42s") read in the language too ("il y a 3 min", "7 h 12 min", "42 s"), and so do file sizes and decimal numbers ("1,20 Go", "21,5°C"; the digits are the ones English shows, only the decimal separator and the size unit change); English is unchanged. Server refusals now carry a `code` next to the English `error` text (the text and the status are unchanged), and the browser shows the matching phrase in the chosen language, falling back to the server's English when there is none; see "How a server message is translated" in `docs/translating.md`. The weekly and monthly sleep report and its PDF read in French too: the figures and notes under the tiles, the change lines ("en hausse de 8 points", "15 minutes plus tard"), the charts' names for each night, the line about nights that did not count and, in the PDF, its headings, footer and page numbers, with a half wake-up counted in French's own plural form ("1,5 réveil"). The PDF is made in the language the app is showing only when the language's registry entry says its font can print it (`pdf`, true for French); otherwise it is made in English, all the way through, and the report page says so in the app's language beside the phone app's own "Saved" message. A language longer than English still fits: a footer sentence that would run into the page number moves above the rule, and a long column heading or "continued" line wraps or shortens the name instead of running off the page. The "not a safety device" and "not a medical measurement" lines are kept in every language. In English the report and its PDF read, and lay out, exactly as before, and a night whose status this version does not know is now counted in "Not counted" (it was left out when its name matched a built-in word such as "constructor"). See "How the report and the PDF are translated" in `docs/translating.md`. In the phone app, the few texts the web part sends to it now follow the app's language too: the note after saving the PDF ("Saved. Look in your Downloads folder…") and its failure messages, the share-sheet titles ("Save or share report", "Save or share clip", "Save or share diagnostics"), the notification's "Multiple Cameras" and the lock screen's "Camera" and "Multiple Cameras". The phone app's own dialogs, notification text and permission prompts follow the phone's language and are not translated yet; the ESPHome export's share-sheet title stays English. In English everything reads as before.

### Fixed

- **Tonight's card no longer says a child is asleep in an empty bed (#1341).** A visit to the room before bedtime, followed
  by quiet, could read as sleep. While a night is in progress the card now says **Not asleep yet** until the bed has moved in
  at least 3 separate minutes, so a very still child can show as asleep late. A light being switched on or off no longer
  counts as someone moving in the bed.
- **Going into the room long after your child is up no longer sets the morning wake time (#670).** If the bed has been
  still for an hour or more and a light then comes on with a "got out of bed" after the sleep window has closed, the wake
  time is when the movement stopped.
- **A visit to the room before bedtime no longer sets the time your child fell asleep, once you really put them to bed
  (#1343).** When the bed has been still for an hour and then you settle your child for a while, the night starts after
  that. The evening card can show the earlier time until you have been settling them for about 10 minutes.

### Security

- Updated two bundled libraries with published advisories: `minimatch` (a pattern that could use excessive CPU) and
  `@grpc/grpc-js` (error messages passed to the client). Both arrive through other dependencies.

## [0.53.1] - 2026-12-18

### Security

- **A library the server depends on, `semver`, is updated from 7.8.5 to 7.8.6.** The new version fixes a regular-expression slowdown (ReDoS) in how it reads version ranges (GitHub Dependabot alert 31, medium). It is a dependency of another library, so only the lock file changes. Nothing to configure and no behaviour change.

## [0.53.0] - 2026-12-16

### Added

- **Find my MQTT broker.** On **Settings → Integrations → MQTT**, one **Find my broker** button looks for your broker. It first listens for Home Assistant announcing itself (about 5 seconds) and checks ports 1883 and 8883 on the machine that answered, since that is where most Home Assistant users run their broker. Only if that finds no broker does it check the same two ports on every address of this server's own network (at most a /24, two networks); the card says so before you press it, because that is a port scan and can look odd to a network monitor. Picking a result only fills in the host, port and TLS; nothing is saved until you press Save, and Nightlight never tries a username or password (the result says whether the broker needs one, or allows anyone on your network to publish). Admins only, 5 searches a minute, refused in demo mode. Only private home-network addresses are ever checked, never one you typed, and in Docker's default bridge mode the search can only see the container's own network. See [mqtt.md](docs/mqtt.md#finding-your-broker).

- **A camera's room temperature and humidity can now come from an ESPHome sensor instead of its MQTT topic.** On a camera's settings page, **Room climate** opens a screen where an admin picks the source: the MQTT topic (the default, so every existing camera is unchanged) or ESPHome sensors, a temperature sensor and an optional humidity sensor chosen from the ones your ESPHome devices already report. A camera uses **one** source: while ESPHome is chosen its MQTT topic is not read at all, even if the ESPHome sensor goes quiet, so a night's average never blends two sensors and a gap stays a gap. A Nightlight Camera whose own room-climate switch is on still wins over both. The sensor's value is stored every 5 minutes in the same place MQTT readings go, so the tile, the child page chart, the night's average and the "Sleep & room temperature" card all follow it; nights already stored keep the numbers they had. Only a sensor with device class `temperature` or `humidity` and a unit of °C or °F (temperature) or % (humidity) is offered, a value older than 15 minutes is not used, and a reading outside -40 to 85 °C or 0 to 100 % is ignored. A third choice, **Off**, switches a camera's room climate off completely (nothing read, stored or shown for it); the topic and sensors are kept for when you switch it back on, and choosing an ESPHome sensor turns Off off. See [esphome.md](docs/esphome.md#using-an-esphome-sensor-as-a-cameras-room-climate).

### Changed

- **A saved camera's MQTT topic moved from Advanced to its Room climate screen.** With **MQTT topic** chosen as the source, the box shows right there, with a **Save topic** button, so the topic and the choice of ESPHome sensors sit together. The camera form's Advanced section no longer has the box for a saved camera (a new camera still has it on the add form). Nothing about how the topic is read changes, and saving it there does not restart the camera's detectors the way saving the camera form does. The notes under the Room climate pickers also have a little more room above them.

### Fixed

- **A child who is in bed is no longer shown as "No one in the bed" early in the evening.** The empty-bed test was measured on whole nights, and an hour into a night it can pass for the wrong reason: when the room reads as active from the moment the child settled (with no movement in the bed) there is nothing left for it to find. An open night is now called empty only once **half of its window** has gone (about 01:15 on a 19:30 to 07:00 window; a fixed fraction, not a setting), and reads as it otherwise would until then (awake from when the child settled, in that case). A closed night is judged exactly as before, and the nightly job, its report and the frame sweep only ever see closed nights. The live wake watcher reads an open night's onset to start watching for wakes; for such a child that onset is now there in the first half of the window, as it already was for every other night. The cost: a bed that really is empty shows as awake or asleep on the live card for the first half of the window. See [sleep-tracking.md](docs/sleep-tracking.md).

## [0.52.0] - 2026-12-01

### Added

- **`/api/health` now includes your own address when you have set `CUSTOM_URL` (#1237).** The phone app's "Look for my Nightlight" search can then show `home.example.com` on its card instead of an IP address, which not everyone recognises. The new `address` key is there only when `CUSTOM_URL` is set to a valid address (default unset, so nothing changes); with none, or an invalid one, the reply is exactly as before. It is your public address, the same one every alert link carries, and it is visible without signing in like the app name. A Tailscale name is never put in it. The app only shows the name: it still connects to the home address it found, and older apps ignore the key. See [remote-access.md](docs/remote-access.md#custom_url--your-own-address-for-the-phone-apps).

- **An admin can disable an account and enable it again later, instead of removing it (#1233).** On the person's page in Settings → Users, the new **Account access** card has **Disable account** (and **Enable account**); the accounts list shows **Disabled**. A disabled account is signed out of every device at once (a live view stops within about 15 seconds), cannot sign in, and its invite link stops working, while the account, its history and its settings are kept. With the right password the sign-in screen says "This account is disabled. Ask an admin."; a wrong password gets the usual message. The Nightlight app on its devices stops getting alerts, but Pushover, ntfy and Gotify are shared by the household and are not affected. Enabling it brings no sign-in back: the person signs in again. You cannot disable your own account or the last admin that can sign in. A version from before this one ignores the setting.

- **Weekly and monthly sleep reports (#1236).** A new **Weekly and monthly reports** page shows how a child slept over a week or a month, with a Week | Month switch, arrows to step back and forward, a tile for each typical figure (with how it changed since the period before, in words and an arrow), the best and lowest night, a bar for every night and a chart of the times they fell asleep and got up. It is linked from the child's page and from the sleep page, and an admin and a caregiver can both open it. A night that did not count is an empty slot with its reason, never a bar of zero; a figure without enough nights says so; a week or month still running reads "so far". It only reads: nothing is saved or sent. The data behind it: `GET /api/children/:id/sleep/report?period=week|month` sums up a child's nights over a calendar week or month and compares them with the period before: a typical score (hidden when the child's Show sleep score switch is off), time asleep, wake-ups, longest stretch, settling time, and the times they fell asleep and got up, each a median that needs at least 3 nights, plus the best and worst night. It uses your corrections, and a night that is still running, not watched enough, empty or without data is a gap, never a zero. A change smaller than a fixed amount (for example 15 minutes of sleep, 5 score points) reads as about the same; those amounts are a judgement, not a measurement. A week starts on the day the browser's region uses. The report notes when a camera or sleep-window change may affect the comparison. Nothing is stored and no setting is added; any signed-in user can read it. See "Weekly and monthly reports" in `docs/sleep-tracking.md`.

- **A TV screen for the Android app (#1237, web half).** A new page at `/tv` for a TV remote: big live camera tiles, one highlighted at a time, the arrow keys to move, **OK** to turn the highlighted camera's sound on or off, **hold OK** or **Menu** for full screen, and a **Reconnect** button at the top right. Each tile shows the camera's name, Live / Reconnecting / Offline, and a Listening or Muted badge in words. It is read-only (live cameras only: no settings, sleep, history, alerts, talking back or reordering), always starts muted, and never saves or sends which camera you were listening to. Any signed-in user can open it. The Android app opens it by itself on a television once a version of the app that reports "this is a TV" is installed; until then, and in any browser, add `?tv=1` to the address (`#/?tv=1`) to see it. Back leaves full screen first and then the app. Nothing changes on a phone or a desktop. Sign-in on the TV is the normal username and password for now; signing in with a code from your phone is planned. Not tried on a real TV or remote yet. See `docs/mobile.md`, "Android TV".

- **Download a weekly or monthly sleep report as a PDF (#1236).** A new **Download PDF** button on the report page saves the week or month on screen as a PDF to print or share: the child's name and period, the typical figures with how each changed in words, the highest and lowest night, a bar for every night with its score band in words (a night that did not count is a dashed mark with its reason, never a bar), and the fell-asleep and got-up charts, readable on a black-and-white print. A month runs onto a second page, and a child with Show sleep score off gets no score in it. It is made on your device from the report already on screen; nothing is uploaded, and the PDF library (pdf-lib, about 180 kB compressed) is fetched only when you first press the button. The file is called `nightlight-<name>-<week or month>-<first day>.pdf` (the name in plain letters, `child` if it has none; never the child's id). The paper is US Letter for the United States, Canada, Mexico and the Philippines and A4 elsewhere, by your browser's language. An admin and a caregiver both have it. In the Android and iOS app it saves to Downloads or opens the share sheet (an app too old to save files says to update). Limit: it uses the built-in Helvetica font, so a name in Thai, Arabic, Chinese, Cyrillic or an emoji prints as `?`. Tested by reading the file back, not yet tried in the phone apps' own viewers. See "Download as PDF" in `docs/sleep-tracking.md`.

- **The sleep report PDF carries the Nightlight logo (#1236).** Page 1 now opens with a dark header band in the app's colour holding the logo, the word Nightlight, the kind of report, the child's name and the period, and a thin periwinkle line under it; every page's footer has a small logo and "Nightlight" before the date and the "not a safety device" line. Only the band and that line are coloured: the rest of the report is the same grey as before, so a black-and-white print still reads (each night still says its band in words). The logo is the app's own icon, fetched from the app's own address when you press **Download PDF** and kept for the session; if it cannot be loaded (offline, missing or damaged) the PDF is still made, without the logo and without an error. Pages after the first have no band. See "Download as PDF" in `docs/sleep-tracking.md`.

- **Groundwork for signing in a TV with a code from your phone (#1237).** The server now has a view-only kind of sign-in for a TV: it can watch and listen to the live cameras and nothing else (no settings, children, sleep, recordings, clips, snapshots, accounts or talking back), it counts as a caregiver whichever account approved it, and it is told fewer details about each camera. Revoking, in the session list, the sign-in that approved a TV also signs that TV out; a plain sign-out of it does not. The pairing below is what creates one. The session lists' data now also says each sign-in's kind. See `docs/architecture.md`, "TV sessions".

- **Signing in a TV with a code from your phone: the server side (#1237).** A TV can now start a pairing (`POST /api/auth/device/start`) and get a code such as `BCDF-GHJK`; someone signed in on their phone or computer types that code and approves (or refuses) it; the TV, asking every few seconds, then gets a view-only TV sign-in as that person. The code works once, for 10 minutes, and only a signed-in person's Approve connects a TV (the TV's QR code carries the code: see "Changed" below). When the TV collects its sign-in the approval is checked again, so if the approving sign-in has ended since (signed out, revoked, a password change from another device) or the account was disabled, the TV is refused. An account can have at most 5 TVs, counting the ones it has approved that have not connected yet. A password sign-in can also ask for a TV sign-in (`tv: true`), with two-factor as usual. Pairing has its own limits (30 starts per 15 minutes and 600 checks per 10 minutes per address, 20 wrong codes per 15 minutes per account, at most 3 waiting pairings per address and 20 in all); they are in memory, and **a TV that pairs from outside your home network needs `TRUST_PROXY`**. Each approval and each TV that signs in is written to the server log. There is **no screen for it yet**: the TV's pairing screen, the approval page and the Settings card come in the next update, so today nothing changes for anyone using the app. The known limits (approving a code you did not see on your own TV, a TV that outlives the sign-in that connected it) are in `SECURITY.md`, "Pairing a TV"; the routes in `docs/architecture.md`, "TV pairing".

- **Sign in a TV by approving a code on your phone: the screens (#1237).** The Android TV app now opens on a pairing screen (`/tv/pair`) when nobody is signed in: a large code such as `BCDF-GHJK`, a QR code and a countdown. On your phone or computer go to **Settings → Connect a TV** (any signed-in user, caregivers too), type the code, check the TV's name (shown in quotes) and device, and choose **Approve** or **Deny**. Scanning the QR opens that page with the code already in it (see "Changed" below). The TV only watches and listens (it makes no request for children, notifications or remote-access addresses), a code runs out after 10 minutes and the TV then shows a new one by itself, and **Sign in with a password instead** on the TV's screen gives the same watch-and-listen-only session (also through the two-factor step). A TV's own sign-in now goes to the pairing screen, not the password page, when it runs out or is disconnected. In **Settings → Account** (and **Settings → Users** for an admin) a TV row shows its name, "TV" and where it was connected from, with **Disconnect**; ending a phone's or browser's sign-in from that list says "This also disconnects any TV it connected" when a TV is listed. Up to 5 TVs per person. **A TV that you signed in by password before this version has a normal, full sign-in: disconnect it once under Settings → Account → Signed in on, then sign it in again on the pairing screen.** Docs: [Android TV](docs/mobile.md#android-tv) and [Connect a TV](docs/caregivers.md#connect-a-tv). Not tried with a real TV remote yet.

### Changed

- **The TV's QR code now carries its code, and a phone that is not signed in gets a sign-in form (#1237).** Before, the QR only opened **Connect a TV** and you typed the code; a phone signed in at a different address than the TV's then had nothing to do. Now scanning it opens the page with the TV's code in it and shows the TV straight away; you still check its name and device and choose **Approve**: **opening a link never connects a TV by itself.** When the page was opened from a link or QR code it adds "You opened this from a link or QR code. Only approve if you scanned it from your own TV's screen." A phone that is not signed in at that address gets the normal sign-in form (two-factor too) and then the TV; a wrong password keeps you on the page. Only a code in the TV's own shape is read, and it leaves the address bar at once. The QR opens your own domain when `CUSTOM_URL` is set, so a phone is not sent to a bare IP address, and the address the TV uses otherwise; the pairing start answer (`POST /api/auth/device/start`, no sign-in needed) now includes it as `connect_url` (or `null`; never a Tailscale name), and the TV uses it only if it is an `https://` address with nothing after it. Typing the code still works. **The trade-off:** a link someone sends you can now carry their device's code, and one tap on Approve connects it (view-only); only approve a code you scanned from your own TV's screen. Not tried yet with a phone's camera app on the real QR. See [Android TV](docs/mobile.md#android-tv) and `SECURITY.md`, "Pairing a TV".

- **The TV screens look like Nightlight (#1237).** The camera screen and the sign-in screen now carry the Nightlight logo and the app name (the name you set in Settings), on a dark indigo background that fades to navy, with a thin accent line on each camera tile. The sign-in screen has a large logo above the code, and the loading, "couldn't load" and "no cameras yet" screens show the logo above their message. **The TV screens are always dark now, whatever the device's light or dark setting**: a TV has no way to switch it, and a bright screen in a dark room is not calm. Only the look changes: the buttons, the keys, the focus ring, the camera sizes and the QR code (still black on white, so phones can read it) are as before. Checked in a 1920 by 1080 desktop browser, not on a real TV. See `docs/design-language.md`, "TV screen".

- **The TV screen can listen to several cameras at once, and has a Listen to all button (#1237).** Before, pressing **OK** on a camera made it the only one with sound and muted the rest. Now **OK** (and Play/Pause) turns the sound on or off for the highlighted camera only, so any number can be on together. A new **Listen to all** button in the top bar, left of **Reconnect**, turns on every camera shown; when all are on it reads **Mute all** and turns them all off. The key hint now says "OK: sound on/off". The TV still always starts muted and saves nothing; a camera that disappears from the list and comes back is muted again. Full screen does not change any camera's sound. Several rooms' sound at once can be confusing and loud, and how many streams a TV can play at once has not been tried on a real TV. See `docs/mobile.md`, "Android TV".

- **Docs: the media isolation limits now say that on host networking, other containers and local users on the server can reach MediaMTX's password-free ports.** This is how it already behaved; it was not written down. No setting or behaviour changes.

- **The web app now runs on React 19 (19.3.1), up from 18.3.1 (#634).** No screen or setting changes. An audit found no removed or changed React feature in use, and no app source file needed to change. Six tests were fixed because they read a result the instant the page appeared, before React 19's later effect flush had produced it; they now wait for it. Automated tests cannot show these, so they are checked by hand on staging before a release: live video (WebRTC and HLS), picture-in-picture, background audio in the Android app, drag reorder, the crash screen and the stale-page retry.

## [0.51.1] - 2026-11-25

### Changed

- **Docs: the camera guide now recommends the top-down view at about 45 degrees (#644), and the radar sleep shadow is recorded as not promoted (#917).** `docs/cameras.md` says the view is the best-tested position (one household, both cameras moved together with a camera model change, so it is not a measured comparison) and that any position still works. `docs/esphome.md` ("Not promoted") says the radar-based wake did not meet its own bar on real nights and nothing is planned to act on it; the stored comparison values stay. Also the routine `react-router-dom` patch update (7.18.6).

### Fixed

- **A username or name that is not text is refused with a readable error, instead of a 500 or a wrong account (#1224).** Setting up the first admin, adding a user and editing a user now answer `400` with "username must be text." (or `first_name`, `last_name`) before the password is hashed. Before, editing a user with a numeric username answered 500, and the first-run setup and Add user quietly accepted a numeric username and stored it as a number (a username `42` came back as `42.0`). Names may still be left out or `null`.

## [0.51.0] - 2026-11-24

### Added

- **Update past nights (admins, Settings → General).** After a sleep-scoring change, saved nights keep their old numbers on the child's card and in the "usual" averages until each is recomputed by hand. This re-scores every eligible saved night in one go, with the settings each night was saved with: **Check what would change** shows exactly what would move (nothing is written), then **Update** applies exactly that (if anything changed since the check, it asks you to check again), and the latest update can be undone once: a night saved again or reviewed since is left as it is. It runs only when pressed and can be run again after any later scoring change. It never touches a night you corrected or answered in the morning review, a night the nightly job still owns, or a night whose minute data is partly or wholly gone, and it never re-sources a night's room climate or sensor readings. No notification is sent for an updated night.

### Changed

- **Routine dependency updates, no behaviour change intended.** Backend: `better-sqlite3` 13.0.3 → 13.2.0 (the database library: SQLite 3.53.4 → 3.54.1, and a fix for a musl detection call that could hang; recomputing every stored night on both the production and staging databases gave identical results), `express-rate-limit` 8.7.4 → 8.7.5, `onnxruntime-web` 1.22.0 → 1.31.1 (the runtime behind the Crying, Coughing and Talking badges on alert clips: the real model gave the same scores as before to within float rounding on test clips, loads in the same worker, and the image grows by about 4 MB). Web app: `lucide-react` 1.75.0 → 1.77.0 (icons). Test tooling (not part of the image): `vitest` and `@vitest/coverage-v8` 5.1.0 → 5.1.1, `@testing-library/user-event` 14.6.10 → 14.6.13, `@testing-library/jest-dom` 7.0.1 → 8.0.0 (a major version that only drops support for vitest older than 5, which this project already left).
- Node 26 is now the supported Node version for running and testing Nightlight: `.nvmrc`, `engines` in both `package.json` files (`>=26`), every CI workflow and the CI containers that test the entrypoint all use 26, matching the Docker image that has run it since 0.50.0. The pin test now requires all of them to agree, with no exception. The weekly "next Node major" preview workflow is retired (Node 27 has no release to preview yet). Nothing changes for a running install (#751).

## [0.50.0] - 2026-11-24

### Added

- A Nightlight Camera added by IP address is recognised: Nightlight can read its room temperature and humidity, radar presence, heart and breathing rate, ambient light and bed pad every 5 seconds, using the camera's own login, with a switch per group under the camera's settings. Temperature and humidity join the existing history; readings the camera marks as simulated are labelled and never used for a night's figures; heart and breathing rate also appear on the night card and timeline, as display only.
- A Nightlight Camera's heart rate and breathing rate now appear on the sleep card and the night's timeline as sensor estimates, like an ESPHome sensor's (display only: never part of the sleep figures, score or summary). The camera tile now shows only its temperature and humidity, stacked in the same column as every other camera's readings.
- Find cameras now also finds Nightlight Cameras (the nightlight-cam project) from their `_nightlight-cam._tcp` mDNS announcement and badges them **Nightlight**, next to the existing ONVIF badge. Across VLANs it needs the router to relay mDNS; add by IP otherwise.
- The image is now also published to GitHub's container registry as `ghcr.io/sauso/nightlight`, with the same tags and digests as Docker Hub (`sauso/nightlight`, still the primary) from the first mirrored publish. Release `0.49.0` and `latest` were copied by hand. Weekly rebuilt `:latest` and `:dev` are copied too once this workflow reaches `main`. Nightlight is also available as an experimental Home Assistant OS app, from its own repository (`docs/home-assistant.md`).
- Offline alert-clip analysis adds Crying, Coughing or Talking badges to sound alerts (including those listed under a night's wake-ups) and clips, with a switch in Recording settings (default on, 0 or 1). Older alerts have no badge. The image grows by about 35 MB (a 16 MB model plus about 15 MB of runtime) and the server uses about 250-315 MB more memory while a clip is analysed, released a minute later; the new runtime is not measured on arm64; coughing and talking labels are best-effort (#1159).

### Changed

- The README has a **Sleep scoring and night analysis** section, and the visual walkthrough shows the sleep page's **Why this score?** sheet, its wake-ups and timelapse, and the sleep page on a computer. Documentation only; nothing in the app changes.
- On a night's sleep page, where the heart-rate or breathing sensor gave no reading for more than 10 minutes, the track now joins the two sides with a dashed line and a legend, "Estimated: no data was available", instead of leaving a blank. The solid line still shows real readings only; nothing is drawn before the first or after the last reading.
- Brief sound with no nearby movement no longer counts as awake once a child is asleep unless an alert clip was labelled as crying. Sound lasting 20 or more consecutive minutes still counts as awake, even without movement; the bedtime search for sleep onset continues to ignore it. Stored nights are not recomputed, so expect a step in the sleep-score trend (#1159).

- Session lists now include each session's `user_id`, and the Users screen matches sessions to accounts by that id (#1093).
- The Sleep & room temperature card now compares wake-ups per watched hour, shows the cooler and warmer night counts, and withholds a directional pattern if the shown averages are equal or leaving out one night weakens the correlation or reverses the groups' direction (#365). It still uses stored detector wake totals; a pattern does not establish a cause.
- The Docker image now runs Node 26 (it follows the `node:26-alpine` tag) instead of Node 24. It ran on the staging server for a week (16 to 23 November 2026) with no restarts, crashes or abnormal stops, including about fifteen redeploys. Node 24 stays supported in CI and `.nvmrc` for now (#751).
- **Routine dependency updates, no behaviour change intended.** Backend: `ws` 8.22.2 → 8.23.0 (the WebSocket library behind two-way talk), `onvif` 0.8.3 → 0.8.5 (camera discovery and motion events), `firebase-admin` 14.5.0 → 14.5.1 (push alerts), `express-rate-limit` 8.7.3 → 8.7.4, `http-proxy-middleware` 4.2.1 → 4.2.2 (stricter checks on a form body and a WebSocket upgrade passing through the proxy). Web app: `lucide-react` 1.70.0 → 1.73.0 (icons). Build and test tooling (not part of the image): `vite` 8.3.6 → 8.3.8, `@vitejs/plugin-react` 6.2.1 → 6.3.0, `@testing-library/user-event` 14.6.8 → 14.6.10, `@playwright/test` 1.65.0 → 1.65.1 together with the end-to-end Playwright image tag.

### Fixed

- Hold alerts until asleep now holds the first alert of each night when the sleep window is almost or exactly 24 hours long; changing the window's start time or the timezone during a night also starts the hold again (#922).

- On the one night where this was measured, a child's real morning exit is no longer set aside because its first climb-out minute counted as staying in bed; a later exit, such as a parent's visit hours later, had become the wake on the night's detail page (#936). The fresh wake changes from 09:03 to 06:22. Replayed over every night with minute readings, 62 on each database: only the measured night changed. Stored nights are not recomputed, so a saved card can still differ from a fresh detail page.
- Status badges (Connected, Disconnected, Off, On and the like) are readable in the night theme: their text was white on a pale green, pink or lilac fill (1.6 to 2.0:1 contrast), and is now dark there (9 to 11:1). The day theme is unchanged (#1189).
- After a put-down, faint in-bed blips with a low mean level no longer make the sound around them count as movement for onset, unless that sound is part of a wake (#1186 follow-up). On the whole-night comparison, 3 of 196 staging and 3 of 194 production nights moved earlier: the largest move was 39 minutes. None moved later, changed status, or gained a wake; every unmoved night was identical. The reviewed 20 November night improved from 9 minutes late to 1 minute late. A child still awake and murmuring with small movements stayed late in the 4-, 5- and 8-minute blip probes, but a fan, mobile or pet with low mean movement that does not form a wake can still make onset read early. **In bed** can land on a visitor's `into_bed`: on the measured night it changed from blank to the time a pet or visitor climbed in, 16 minutes after the real put-down, because the episode walk stops at a 16-minute gap. Check the morning review.
- A child who settles restlessly can now get wake clips sooner, and held alerts resume sooner (#1186 follow-up). Replaying stored minutes, 55 more staging wakes and 49 more production wakes had a clip; extra clips not near a wake rose by 53 and 47. A withdrawn asleep time does not disarm the watcher for that window.
- A child put down and then stirring briefly in bed no longer shows as "not asleep yet" for hours; the asleep time can follow the put-down within about 10 minutes. If an earlier bridged settle fails a sleep check, a later ordinary settle is still tried. A child lying quietly awake can still appear asleep early, so check the morning review.
- A camera on Wi-Fi was restarted every few seconds as "corrupt timestamp", so its live view never settled: FFmpeg prints a timestamp-jump line while it probes a new connection, and packets arriving in a clump at that moment set it off. The restart now needs a large jump (more than 480000 ticks of the stream clock, 10 seconds for 48 kHz audio); small start-up jitter is only logged.
- Find cameras now asks for cameras again during the 30-second search (at about 1, 3, 7, 15 and 25 seconds) instead of once, so a camera whose first mDNS answer was lost, such as a Nightlight Camera on Wi-Fi, no longer waits for the next search to appear.
- Creating the first admin, creating an account and changing an account's password now answer 400 (not 500) when the password is not text.
- Sign-in, two-factor and password-confirmation fields now accept only text; a field of another type is treated as a wrong value, like a missing one.
- Changing a password now returns a validation error for malformed password fields instead of a server error (#1093).
- Sleep timeline labels now start at the first interior hour on live nights; hover details stay inside the bar, account names wrap on narrow screens, child camera status dots align with the first line, older browsers keep colour fallbacks, and invite errors are announced (#1093).
- Two copies of the server starting together on a fresh data folder no longer fail with a false "symbolic link" error (#1073).
- The child page camera row now says "Status unknown" or "Connecting" instead of "Offline" when a camera is not known to be down (#1077), and focus returns to the user's row after signing out a session (#1093).
- The Recordings card now reaches manual recordings older than the newest 50 with **Show older recordings** (#1112). Deleting one keeps the older rows already loaded.
- ESPHome: a device that drops its connection while the app is waiting for an answer now shows "The device did not respond in time." again, instead of the generic "Could not talk to the device." (the library update in 0.49.0 started naming that case differently, #1116).

## [0.49.0] - 2026-11-16

### Added

- A weekly report-only scan of the published `:dev` and `:latest` images lists high and critical vulnerabilities for human review. It starts running weekly once the workflow reaches `main`.

### Changed

- Docker publishes from `main` and `v*` tags now wait for a passing `main` push test run of the same commit; a failed run blocks the publish. Dev pushes remain ungated, and the weekly rebuild remains separate.
- GitHub workflow actions are pinned to commit SHAs; Dependabot keeps their pins current. Dependabot leaves React and React DOM major upgrades for the planned React 19 migration (#634); Dependabot reads this setting from `main`, so it applies after the next release.
- The recording setting now explains that Recent alerts keeps at most 30 days and 2,000 unprotected entries, with older alerts and their clips and pictures removed as new alerts are recorded (#933).
- The nightly timelapse now shows on each night's own page, in a card directly under the Timeline, instead of on the child's page (it shows that night's timelapse only, with no strip of other nights; a night without one shows no card). On the child's page, **Recordings** is now a list like **Recent alerts**: the newest three recordings with a thumbnail, the camera and the time, and a **See all recordings** button for the rest, instead of one row you had to open first. Nothing changes on the server or in how many timelapses and recordings are kept.
- Child settings: **Remove child** is a red button at the bottom of the page again (it had moved into the ⋯ menu), and its confirmation says plainly that it permanently deletes everything for the child. The confirmation's list now also names the child's ESPHome sensor readings (heart rate and so on), which were already deleted with the child.
- **Routine dependency updates, no behaviour change intended.** Backend: `esphome-client` 2.0.0 → 2.1.0 (the ESPHome device library: a dropped connection now ends a wait with its own error type, and large device entity lists register fully before they are reported), `ws` 8.22.1 → 8.22.2, and `fast-xml-parser` 5.11.1 → 5.12.1 (a library the push-alert dependency `firebase-admin` pulls in indirectly through Google Cloud Storage, which Nightlight does not use; it clears a low-severity Dependabot alert). Web app: `react-router-dom` 7.18.4 → 7.18.5. Build and test tooling (not part of the image): `vitest` and `@vitest/coverage-v8` 5.0.5 → 5.1.0, and `@playwright/test` 1.64.1 → 1.65.0 together with the end-to-end Playwright image tag.

### Fixed

- When you move the asleep or wake-up time of a night the app scored, its wake-ups, minutes awake and unknown, longest stretch and sleep bar now follow your times instead of the app's. The night is measured between your times when you save (and by the nightly update for corrections saved earlier, while the camera samples remain, about 30 days), so the child's card and the sleep detail page show the same times and figures. A correction that cannot be measured reads as before, except that its longest stretch is never longer than its time asleep; its card and detail page can then differ, as for a night you have not corrected. Wake-coloured parts of the bar outside your times are by design: the app paints its own morning wake that way. On the sleep detail page, a measured longest stretch of 0 now shows 0m instead of a dash (#355).
- Hold alerts until asleep now remembers when a child has settled through a server restart in the same sleep window, so motion and sound alerts and wake-clip recording can resume at once (#1037).
- Clearing alert history now also deletes the clips and pictures of cleared alerts; protected alerts and their media are kept (#934).
- **Copy codes** now works when Nightlight is opened over plain http. If it can't copy the backup codes, the dialog selects them so you can copy them by hand.
- The public demo no longer shows a **Setup status and picture check** row in Settings → About as if setup were half done: the demo's sample household is now marked as fully set up.

## [0.48.0] - 2026-11-15

### Added

- Children list sleep: each child's card on the Children tab now shows last night's total sleep and the sleep score ring, or "Tonight so far" while the night is running. A missing night leaves the card as before; the list reads once when opened.

- #1071 Admins can find ESPHome devices announced on their network and pick one to fill its name, IP address and port in the add form. The child and any encryption key still need to be entered. Searches may find nothing on Docker's default bridge or across a VLAN without an mDNS relay. The Logs screen also gets an **ESPHome** filter chip.
- Nightlight now saves two more facts about each night: how many minutes the child stirred in the bed, and a small summary of when each wake-up was and the room's temperature range. They are kept so that a later sleep score can use them after the minute-by-minute data (kept 30 days) is gone. Nothing visible changes yet. Nights stored before this release do not have them. A camera with no bed zone drawn counts all the movement it sees as stirring. See [Two more facts are saved with each night](docs/sleep-tracking.md#two-more-facts-are-saved-with-each-night).
- **Each night now has a sleep score, shown on the child's card and the sleep page.** A ring beside last night's sleep shows a number from 0 to 100: how the night compared with this child's own recent nights. The sleep detail page shows the ring in its night card, with a word for the score ("Great", "Good", "Fair", or "Early estimate" for the first week) and **Why this score?**, which opens a breakdown of the five parts (duration, continuity, settling, restlessness, consistency) with what was measured, the child's usual, and the reason for any part that was left out. It also says when the score may still change this morning and when it is low confidence. A night with no score says "No score yet" and why. A new per-child switch, **Show sleep score** (child settings, under Track sleep; **on by default**; admin only), hides the ring and the breakdown for that child; while it is off the API leaves `score` out of that child's nights. The score is an estimate from movement and sound, not a medical measurement, and gives no advice. The documentation screenshots are not updated yet. See [Sleep score](docs/sleep-tracking.md#sleep-score).
- The arithmetic behind the sleep score (shown on screen by the entry above; the API returns it, see the next entry). It compares a night with the child's own recent nights (the last 14 within four weeks, at least 7 before anything is called usual), and for a child with no history yet it uses published night-sleep figures by age (Iglowstein et al., Pediatrics 2003). Those figures are parent-reported time in bed, so until the child has a usual of their own the night's whole span from falling asleep to waking is compared with them, not the minutes asleep; such a score is marked as an early estimate. Every curve is a starting value tuned on two cameras in one house. A new script, `scripts/sleep-score-evidence.mjs`, scores every stored night of a database copy for tuning.
- **The sleep score is returned by the API.** Every night from `/api/children/:id/sleep/live`, `/sleep?nights=N` and `/sleep/:date` carries a new `score` key, worked out when the night is read from the figures in that same answer (your corrections included) and never stored. No existing key changed. A night in progress, a night with no sleep detected, and a child with fewer than 7 comparable nights and no birthday get a reason instead of a number. Two rules were settled with it: a wake time you confirmed in the morning review counts as certain even when you left it as the detector had it (#1041), and correcting the time asleep or the time up drops that night's restlessness and longest-stretch figures from its score only when the time moved by more than 15 minutes (before, any change did). The score is an estimate from camera and audio observation, not a medical measurement. What it measures, what "usual" means and its known limits: [Sleep score](docs/sleep-tracking.md#sleep-score).

- **A short "Night summary" in plain words, above the sleep score.** The sleep page's score card is now a **Night summary** card: a headline such as "A fairly steady night overall." and two to four observations, for example total sleep against the child's usual, the number of wake-ups, the longest unbroken stretch, wake-ups bunched together, or a note that part of the night was not watched. The child's card shows the headline on one line under the duration. It describes what was measured and gives no causes or advice; the sentences come from a fixed library of phrases, not from an AI, and times and room temperatures follow your timezone, clock and temperature unit. It **still shows when a child's Show sleep score switch is off** (only the ring and the breakdown go). A night with no score, a night in progress, and times you entered by hand get plain wording and only measured facts, never a verdict. The API adds a `summary` key next to `score` on the three sleep routes (no existing key changed). Nights saved before this release lack the wake-up times and room temperature range, so those observations do not appear for them. See [Night summary](docs/sleep-tracking.md#night-summary).
- **Tonight's night now says where the child is, and gives a few facts so far.** While a night is in progress, `/api/children/:id/sleep/live` and `/sleep/:date` return a new `live` key (`asleep`, `awake`, `not_asleep_yet` or `unknown`, with the time it began), and the night summary lists time asleep so far, wake-ups so far (counted ones only) and the longest stretch so far. The facts so far show under the Night summary on tonight's sleep page; the child's card still shows only its headline, and `live` is in the response only, a later design change will display it. A child counts as awake until 4 minutes after the last wake-up ended, so the state does not flip back and forth, and the answer is `unknown` when it is more than 6 minutes old. There is still no score and no comparison with the usual, and `live` shows even when Show sleep score is off. Every other night has `live: null`; no existing key changed. A camera that has gone offline is not noticed, and out of bed is not told apart from awake. See [While the night is in progress](docs/sleep-tracking.md#while-the-night-is-in-progress).

- **Caregiver invites, server side (#1094).** An admin can create a caregiver's account without a password and get a one-time link instead; the caregiver opens it, chooses their own password and is signed in. The link holds a random token, never a password, and works once, for 7 days. Invites make caregiver accounts only, and an account still waiting on its invite cannot sign in by any route and cannot be made an admin until it has a password. An admin can make a new link (the old one stops working) or cancel it, and setting the account's password also cancels it. The screens for this are the next entry; underneath they use the API (`POST /api/auth/users` with `invite: true`, and four new routes), and `GET /api/auth/users` adds `password_set`, `invite_expires_at` and `invite_accepted_at` to each account (no existing key changed). Known limits: anyone who sees the link before it is used can claim the account; restoring a backup can make a used or cancelled link work again until its 7 days are up; an older version that sets a password for a waiting account leaves it waiting here (set the password again). See [Invite a caregiver with a link](docs/caregivers.md#invite-a-caregiver-with-a-link).
- **Caregiver invites, the screens (#1094).** In **Settings → Users → Add user** (and the setup guide's caregiver step) a new choice, **Send an invite** next to **Set a password**, creates a caregiver without a password and shows a QR code and a link with **Copy link**, when it runs out, and **Done**. An account that has not chosen a password has an **Invite** card on its page ("Waiting for *name* to choose a password" or "No usable invite") with **Show a new invite** and **Revoke invite**, and the Users list labels it **Invite pending** or **No active invite** (and **Joined** and a date for 7 days after an invite is used). The caregiver opens the link on a new public page, sees their username, chooses a password twice and is signed in; a device that is already signed in is asked first and never replaced. The link and code are shown once and kept only on that screen: leaving the page loses them, and **Show a new invite** makes another. The link uses the address the admin is using, so it only works where that address works. On the caregiver's device the token leaves the address bar and history at once. No new setting. Known limits: a device holding an old, rejected sign-in for this server can be sent to the sign-in page by that check before the invite page opens (tap the link again); the screens were tested in a simulated browser, not yet on a phone. See [Invite a caregiver with a link](docs/caregivers.md#invite-a-caregiver-with-a-link).

- **Heart rate and breathing on the sleep screens.** For a child with an ESPHome radar sensor that reports them, the child's sleep card shows the night's average heart rate and breathing rate, and the sleep page adds two thin **Heart rate** and **Breathing** tracks under the timeline. Holding or dragging along the timeline also shows both at that minute. The line breaks where the sensor gave no reading for about 10 minutes, and a track needs two readings to appear. This is display only: nothing is saved, and no sleep time, score or notification uses it. `GET /api/children/:id/sleep/live` and `/sleep/:date` return a new `vitals` key for such children (the 5-minute `series` only with `detail=1`); a child without such a sensor gets no new key. Limits: they are sensor estimates, not for medical use, and the heart rate has not been validated; the figures are read from the minute readings, so a night older than the ESPHome retention (default 30 days) shows none. See [Sleep tracking](docs/sleep-tracking.md#heart-rate-and-breathing-optional).

### Changed

- **A child's colour now rings their photo, it is optional, and the colours are easier to see.** The colour chosen in a child's settings is a ring around their photo (on the Children tab, at the top of their page and in their settings), not around the card. Choose **No colour** in the child's settings and the photo is plain; a child with no photo shows their initials on the colour as before. The six colours keep their hues but are now deeper in the light theme and lighter in the dark theme, so the ring and the initials on it are always clear; a child already saved with a colour keeps it (nothing is rewritten, and an unusual or older colour shows as the nearest of the six, the pale gold the server used to default to as yellow). In child settings each colour is now a named button (Yellow, Green and so on) with a tick on the chosen one. The small camera badge is gone from the child's own page (the avatar still opens the photo, or settings if there is none), and the photo badge on the edit screens (child, your account, a caregiver, setup) is now the round camera disc instead of the square one with the gold border.
- ESPHome screen: the **Your devices** heading no longer shows a count such as "2 of 8", which read as devices found against devices added. The limit of eight devices is still stated when you reach it.
- UI consistency (PR-C): **Remove child** (the child page) is now in the ⋯ menu at the top of the page, like Remove camera, instead of a red button under Save. **Remove user** (the page used to say "Remove caregiver") stays a red button at the bottom of the user page, because it was hard to find in a menu; the confirmation dialogs say the same things (the user one is now titled "Remove user"). Every dialog now has the same button row: Cancel and the action side by side at equal width (a dialog with one action gets one full-width button). The child form is two titled cards, **Profile** and **Sleep**. On Settings → Logs the card titles match the other settings screens, and the filter chips, search box, auto-refresh switches and Refresh now / Clear log buttons are 44px targets. The Wake-ups / Room activity tabs on a night look like the other segmented controls (they are still tabs for keyboard and screen-reader users). About's links and the Setup status row use the same rows as Settings, the setup finish screen lists Child and Camera as two rows in one card, the first-run steps are plain bullets, and the Asleep stat of a night in progress reads "7:13 PM, ongoing" instead of repeating "asleep".
- **Users: each account's active sessions are now under that account, behind a down arrow.** The separate **Active sessions** card is gone. An account that is signed in somewhere has an arrow at the right of its row; tapping it opens that account's sessions (device, "this device", when last active, and **Sign out**, which works as before). They start closed, and an account with no sessions has no arrow. The **PTZ step size** heading on Camera controls now looks like the other card headings (it was drawn as a small grey caption). Nothing the server accepts or returns changed.
- Sleep detail, night in progress: the timeline's right-hand label now reads "Now, 8:31 pm" instead of the window's end (7:00 am), which the bar never reached. Hours are labelled every hour while the night is short, and the hour that sits on either end of the bar is not printed twice. Finished nights look the same as before.
- UI consistency (PR-B): Settings screens now have consistent card titles, switch rows and intro text above cards. Send test sits below Save, theme and temperature unit share a segmented control, and settings and integration destinations share one row style. User management is now Users, with Add user on the accounts card.
- #1076 On the Motion and Sound detection screens, the **Save a clip when triggered** row no longer has a box drawn round it inside the Recording card (an older rule outranked the new one).
- UI consistency (PR-A): Settings menu titles now use sentence case, camera and notification pages have shorter back labels, and standard buttons and text fields have 44px tap targets. Buttons styled as links no longer show an underline. The General row now names the app name, timezone and temperature unit; text on Children, first-run screens, Remote access and sleep timeline ticks is slightly larger.
- #1076 The Camera and Recording menu now uses the same icon rows as other camera settings. Camera controls has clearer card titles and one full-width Save button. On Live, the camera sheet has inset Connection mode and Quality choices plus larger Stop and Camera settings rows (how the card itself shows status is in the next entry). The controls and what they save are unchanged. The documentation screenshots have not been regenerated.
- #1076 Live camera cards now show the camera name on one line, with the child (or **Unassigned**) under it, instead of a separate status line above the name, and the status is a dot (where the dot sits is in the next entry). The word (Online, Connecting, Offline, Status unknown or Disabled) is no longer printed on the card; a screen reader still reads it after the name, and the camera's gear sheet now prints it under the camera name next to the same dot. Controls, readings and drag handle are as before. The documentation screenshots have not been regenerated.
- Live camera cards: the status dot moved from beside the camera name onto the video, next to the mic button (or in the corner when the camera has no mic button). The colours and the word in the camera's sheet are unchanged, and the camera name and child now start at the left edge of the strip. The dot is hidden in Picture-in-Picture like the other buttons on the picture, and while a tile is stopped on this device. The documentation screenshots have not been regenerated.
- #1076 Motion, Sound and Alert schedule settings now share a switch-first card layout. Sound keeps its first detector limit visible and folds the other four behind **Show the other four**; the longer timing note sits behind **More about timing**. All fields and automatic saving work as before. The documentation screenshots have not been regenerated.

- #1076 The Cameras tab now shows camera cards with status words, supported feature chips, an Assigned to row and a per-camera ⋯ menu for Edit, Enable/Disable and Remove. The single **Add camera** button and navy **Add your first camera** card lead to a shared search card; saved search results read **Added**, and an empty search offers a manual-add row. The list's Remove dialog now gives the complete warning about deleted recordings, alerts, history and photos. ESPHome keeps its search and device behavior with the shared card styling. The documentation screenshots have not been regenerated.
- #1076 On Edit camera, the read-only **Recording and alerts** summary moved from under Detection into **Advanced** (closed until you open it, so the readiness check is only asked for then). Nothing in it changed.
- #1076 Edit camera (and the manual add form) is now in groups: **Camera**, **Assigned to**, **Detection**, and a collapsed **Advanced** row. Advanced holds the stream path, the low-quality stream path, the two-way audio login and the MQTT topic; it stays closed for a saved camera and opens by itself when you add a camera with no stream path yet, when a save or an ONVIF fetch fails (the message names no field), and when a restored unsaved draft has a value in it. **Remove camera** moved from a red button under **Save changes** into the **⋯** menu at the top of the page (admins only); it opens the same full warning as the Cameras list. Two labels got shorter, with the same meaning: **Assign to child (optional)** is now **Child (optional)**, and **Fetch port, path & capabilities from ONVIF** is now **Fetch from ONVIF**. The Motion, Sound and Alert schedule rows now read as one button each, and show their current setting. No field, saved value or request changed. The documentation screenshots have not been regenerated.
- #1074 On the ESPHome settings screen, device search now comes first, above saved devices. Each saved device's Edit, Test connection, Download CSV and Delete device buttons are in its ⋯ menu, and the manual add button now says **Add by IP address**. Search still needs the devices on the same network segment; Docker's default bridge or a different VLAN may need network changes to find them.
- **Review-screen, sleep-page and phone-layout fixes from the reviews of the recent UI refresh.** The **Edit sleep times** sheet now says what its Save does: it also saves (confirms) the up time shown on the page, as the page's own Save always did, so it says "Saving also confirms the up time shown on the page" while that time is still the app's guess (nothing it sends changed). The **-5m / +5m** stepper now also stops at 11:59 and 12:00 instead of crossing noon, because a time before 12:00 is read as the morning after the night and from 12:00 on as the evening, so a step across noon silently moved the wake by a day (typing a time across noon still works). Every dialog's ✕ close button is now 44px (it was a few pixels). On the sleep page, the **Out of bed** rows on the Room activity tab and the "Movement outside the bed" caption stay on one line at 320px (the chip reads "Out" on a narrow phone and is still announced as "Out of bed"), the **What is this?** button only names the explanation while it is open, the tab control's ids are unique per instance, and a wake you gave in the review shows as **Up for the day** even when the app had set an earlier exit aside (it was hidden). On the child page, an away-from-home viewer's zone suffix on the Recordings row ("GMT+11") drops under the time at 320px instead of being cut off. The sleep page's **⋯** menu, the clip calendar and the desktop sidebar no longer fill a hovered item near-black in the dark theme (hover tints are the light state tint, pointer-only; the selected calendar day keeps its colour under the pointer). Every other hover fill (the camera tile's menu items and the child card's settings button) is now pointer-only too, so none stays painted on a phone after a tap; the few hover rules that only change a border or text colour are unchanged. The tab control's selected state was checked against 3:1: the indicator clears it, the pill fill alone does not (documented). Nothing the server accepts, stores or returns changed. See [the design language](docs/design-language.md#states-without-a-score-ring-nightpendingringjsx-and-the-review-rows) and [the review flow](docs/sleep-tracking.md).
- **Voice control and screen readers now match what a button shows, and the Android app no longer flashes a grey box when you tap.** A button's spoken name now starts with the text printed on it: the Recordings row and thumbnails ("Sun 7:00 pm, then the camera and the full date"), the Timelapse picture and its day tiles, the sleep page's seven-night strip ("Sat 14 82"), and the child's night card on the child's page ("Last night 7h 12m asleep, then where it goes"). Previously the name began with a verb or the camera, so saying what you could see did not select it. In the app, the grey tap highlight is switched off for buttons, links, switches and the other controls. In its place, every enabled button darkens a little while pressed (standard buttons such as Save and Cancel a touch less), and the review stepper, its logged-time chips, the "Something else was off" row and the night strip show a light tint while pressed. Tapping a camera's picture or a clip row's text, which are not buttons, shows no press effect at all. Nothing else changes on screen.
- **The review screen's "Not quite" step has a -5m / +5m stepper, and the bedtime fields moved into an "Edit sleep times" sheet.** Tapping **Not quite** now asks "When did <child> get up for the day?" with "We had 6:20 am." under it, the time between **-5m** and **+5m** buttons (each press moves it five minutes and stops at 00:00 or 23:59 instead of wrapping into another day; typing the time still works and is sent as typed), the out-of-bed times the app logged within an hour of it as tappable chips (at most four; tapping one sets the time and records which logged event it was), **Add a note** and Save. "Up between A and B" keeps its three buttons, now 44px tall. The row under the question is now one row, **Something else was off**, which opens an **Edit sleep times** sheet with In bed, Fell asleep (each with "We had ..."), the note, Save and **No one was in the bed** (it was a separate row before). Closing the sheet with Escape, a tap outside it or the close button throws away what you typed in it. Saving from the sheet sends the same answer the page's buttons always did (including the wake-up time the page shows). The design's "What was off?" chips are not built: the app has no field to store a reason. Nothing the server accepts or stores changed. See [the review flow](docs/sleep-tracking.md) and [the design language](docs/design-language.md#states-without-a-score-ring-nightpendingringjsx-and-the-review-rows).
- **The sleep page timeline and event lists are calmer.** Nearby short stirs join on the drawn bar, while the original minutes, hover times and reported counts stay as measured. The legend shows only states present that night. Wake-ups and room activity share one card with tabs, each keeping its own rows, clips and empty message. The Wake-ups count matches the summary's wake-up figure, and the morning wake is listed as "Up for the day" rather than counted. Coverage appears in the summary only when partial (even one minute missing). The first and last hour labels and the room-activity and bed markers at the ends of the bar no longer poke outside the card. A small stir is still shown as a short dash, so a very busy night can retain some marks.
- **The sleep page now puts the night's score, time asleep, short summary and review action in one card.** "Why this score?" opens a phone sheet or desktop dialog with five factor bars in each factor's own band colour, a word and measured value beside each, reasons for factors not counted, available night figures and notes that apply. Nights without a score keep their figures on the page. The score and review rules have not changed; older nights may lack some figures.
- **The child's alerts and Recordings cards are easier to use in the dark theme.** Tapping See all alerts or opening Recordings no longer leaves a near-black button bar. Recordings now appear as scrolling pictures with short times on the image (a weekday for the last week, the date for anything older) instead of dark tiles with captions underneath; the Recordings row uses the same short time, and the full date and time remain available to screen readers and in the tooltip. Alert rows and camera buttons no longer keep a hover fill after touch, and Timelapse pictures show a keyboard focus ring and no longer have a dark outline round each unselected picture. Playback and who can delete a recording are unchanged.
- **New colours for the sleep timeline and the score bands, on the same navy and lavender look.** The page, cards, text, borders, the navy header and the child's navy night card are unchanged. The sleep timeline gets a deeper blue for asleep, amber for the wake-up time and teal for room activity, and a thin line between asleep and its neighbours; the amber wake-up durations and the teal room-activity text use deeper shades by day so they stay readable. Five score-band colours (great, good, fair, low and the early-estimate grey) are defined for the score colours that follow, each in a day and a night shade (the score ring uses them, see the next entry). No layout or wording changes. A few neighbouring timeline colours are close in brightness (for example the wake-up amber against asleep at night); they are always told apart by order and label too, and the design notes list them.
- **The sleep score ring is now coloured by how the night went.** Great is green, Good teal, Fair amber and a score under 55 a soft rose; an early estimate (the child has no usual of their own yet) is a neutral grey ring on a dashed track, so it reads as provisional. Only the ring's arc is coloured: the number and the band word beside it are unchanged, so colour is never the only signal. The colour follows the band word the server sends, so it always agrees with it. On the child's page the night card also takes a faint tint of the same colour behind the sleep summary. Nothing else changes: the score, its wording and the breakdown sheet are as before, and the ring does not animate.
- **The sleep timeline is easier to read without relying on colour.** On the sleep page, stirring is now a short, half-height block with a small gap on each side, and "Awake" rises a little above the bar (with gaps beside it at night), so the states differ by shape as well as colour; the thin white lines by day are gone. Room-activity markers sit higher and a shade darker teal, so they stay visible on the lavender bar by day; stirring is a slightly different blue in each theme; the legend swatches match the new shapes. The score ring's groove is wider (the early estimate keeps its dashed track). Wording, numbers and layout are otherwise unchanged. By day the amber "Awake" is still pale against a white card (about 2:1) by design, since a darker amber would look like the Fair score colour to a colour-blind reader. The design notes name every neighbouring pair that is still close in brightness.
- **The child's page card is simpler, and the morning question moved into it.** The card now shows a small avatar with a camera badge, the name and age, and a settings gear; then "Last night", the time asleep, one ring with its word under the number ("82 / Good", "Early" for an early estimate) and one headline line. The time range, wake-up count, longest stretch, "In bed" line, bullet list, estimate note and "You corrected this" label are gone from this card (they are all on the sleep page). "Tap to add birthday & photo" is gone: the avatar sets the photo and the gear opens child settings, and a quiet "Add a birthday in settings to see a score sooner" shows only when a missing birthday is why a night has no score. The "Was last night right?" card is now the question "Up at 6:20 AM. Is that right?" inside this card, with **That's right**, which saves in one tap, and **Not quite**, which opens the same review screen as before (the review route is unchanged). A night with two different wake-up estimates, one already answered, or a changed time opens the review screen instead of saving. The ✕ to dismiss it stays. The documentation screenshots are not refreshed yet.
- **The rest of the child's page is tidier: one camera tile, the timelapse, three recent alerts, and a Recordings row.** Below the night card the page now shows one large camera tile for each of the child's cameras (a status chip, the bed picture, a quiet line saying whether motion and sound detection are on or off (for everyone, caregivers included; left out on a disabled camera) and **Watch live**, which opens the Live tab; it is not a live picture, so opening the page starts no video; the "Cameras · n" heading and the Online/Offline pill and the PTZ/TALK badges are gone from this page (the Cameras tab keeps its ONVIF, PTZ and Two-way Audio badges); **Watch live** is not offered on a disabled camera). Next the **Timelapse** keeps its one player and shows recent nights as small thumbnails labelled by weekday. **Recent alerts** shows the newest three, each with the kind and the clock time in your home timezone (it used to say "3h ago"; an earlier day adds its date), and a **See all alerts** row that shows the rest of the newest 20 in place (it appears only when there are more than three). An alert with a recorded clip is now one tap target across the whole row, not just its thumbnail; an alert without one is no longer a tappable-looking row. **Recordings** is one row with the time of the newest recording; tap it to open the thumbnails (older recordings stay reachable). On a screen 1024px wide or more the page is two columns. What each row opens, who can delete a clip, timelapse or recording, and which cards stay hidden when they are empty are unchanged. An admin still reaches a camera's settings from a gear on the tile; a caregiver does not see it, as before.
- **The top of the sleep page has a new frame.** The page now opens on "Night of Mon, Nov 9" with a calendar button, and a strip of seven nights under it: weekday, date, score and a small colour bar for each, with the selected night outlined. Tap a night to open it. The strip starts at the newest nights; pick an older night with the calendar and the strip slides to centre on it, so the nights either side are one tap away (the previous and next arrows are gone). A night with no score shows a dash, and an early estimate shows its number with a grey bar. A thin line under the header takes the colour of the night on screen. **Recompute this night** (admins) and **Show with today's settings** moved into a new **⋯** menu at the right of the header, with the same behaviour and wording as before; a viewer who has neither sees no **⋯** button, and a failed Recompute read is now reported on the page. The strip is a week of coloured bars side by side, so it is easy to compare nights by eye; it adds no comparison wording and always prints the number as well. If the strip cannot be loaded the page works without it. No server change: the strip reads the existing `/sleep?nights=30` scores once per child. See [The detail view](docs/sleep-tracking.md#the-detail-view).
- **Two medium dependency alerts cleared, no behaviour change.** `glob` 10.5.0 → 14.0.4 and `minimatch` 9.0.9 → 11.0.5 (Dependabot alerts for an abort-signal bypass in `glob` and a slow-pattern denial of service in `minimatch`). They came in through `rimraf` 5, which two of the Google libraries behind push notifications list as a dependency but never call; `rimraf` is now version 6 through a `package.json` override (comment there says when to remove it). A new test keeps both libraries above their fixed versions.
- **Web framework update, no behaviour change intended.** `express` 4.22.3 → 5.3.0, the framework every request goes through (the web app, the API, login, media files). A side-by-side run of both versions over about 12,000 requests (every route, three sign-in levels, ten body shapes, odd paths, query strings, forwarded-address settings, error answers) found the same answers except the cases below. Nightlight keeps its Express 4 behaviour where Express 5 differs and it matters: a request without a body still reaches a route as an empty object, the web app is still served for any address that is not `/api/...`, and if the port cannot be bound at start-up the server still stops and restarts (Express 5 would have reported it as "listening" with nothing listening). Accepted differences: an unreadable `Range` header on a camera snapshot, the web app or a clip is now ignored and the whole file is sent (it used to be a 416 error, and it was never sent by a browser), a double slash right after `/api/<area>` (`/api/auth//me`) is now "not found", brackets in a query string (`?hours[]=2`) are no longer read as a list so the route's default applies, and files in a `.well-known` folder under the web app would no longer be served (none exist).
- **Live-video proxy library update, no behaviour change intended.** `http-proxy-middleware` 3.0.7 → 4.2.1, which carries Low latency (WebRTC signalling) and Compatibility (HLS) video from MediaMTX to the browser and now uses a different engine underneath. A side-by-side run of the old and new versions against a stand-in video server gave the same status, headers and bodies for 28 request shapes (playlists, 5 MiB segments with ranges, session create/update/delete, redirects, an upstream that is down, a viewer that leaves mid-stream); the differences are connection handling and a few malformed-path spellings the app never sends. The new version would have reused connections to the video server, which can occasionally fail a request when the video server closes an idle one, so Nightlight keeps one connection per request as before. New tests pin the signalling path and that choice.
- **Two-factor library update, no behaviour change intended.** `otplib` 13.5.0 → 13.6.0 (with its crypto helpers `@noble/hashes` and `@scure/base` 2.3.0 → 2.4.0), which generates and checks the six-digit sign-in codes. A side-by-side run of the old and new libraries gave identical results for 444 cases (valid and expired codes across the whole drift window, wrong-length and non-digit codes, 80-bit and shorter secrets, the enrolment link for awkward user and app names, new secret shape), and the new tests check codes against RFC 6238 computed without the library.
- **Routine dependency updates, no behaviour change intended.** Backend: `express-rate-limit` 8.7.2 → 8.7.3 (async rate-limit handler errors are now forwarded). Web app: `lucide-react` 1.66.0 → 1.70.0 (icons). Build and test tooling (not part of the image): `vite` 8.3.5 → 8.3.6, `@vitejs/plugin-react` 6.1.2 → 6.2.1, and the `docker/login-action` CI step 4.7.0 → 4.8.0.
- **The "no score yet" states and the review screen are restyled, and the child page's headline no longer gets cut off.** While tonight's sleep is still being tracked, the child page's card and the sleep page's night card show a dashed moon ring and "Score and night summary after 7:00 AM" (the end of the sleep window, in your timezone) where they said "No score yet" or showed a headline; the facts so far are unchanged. A night with no data gets the same dashed ring above its explanation. A child whose **Show sleep score** switch is off sees none of this, because no score will ever appear. On the review screen, "Change bedtime or fell-asleep time" and "No one was in the bed" are now two full-width 44px rows in a card of their own, and the sentence above each time field has room beneath it; what they save is unchanged. On a narrow phone the child page's headline ("Steady, with some waking or stirring.") now wraps onto a second line instead of ending in "...", "6h 13m asleep so far" no longer leaves one word alone on a line, and the review rows no longer stay tinted after a tap. **Owner feedback from a phone, same change:** the sleep page's estimate line is no longer clipped by the bottom bar (the page now leaves room for the device's bottom inset); the child page's camera is a slim row (name, "Motion on · Sound on", Watch live, settings) instead of a tall empty tile; "Room climate", "Timeline" and "Sleep & room temperature" have the same icon-and-bold heading as the other cards; the child page no longer shows last night's "Thanks, that's recorded" receipt (or its question) under "Tonight · so far", because those belong to the finished night the card shows; and on the Room activity tab every row is one line (a small dot instead of a repeated "Movement outside the bed" chip, which is still its name for a screen reader; "Out of bed" keeps its chip), the long explanation is behind a **What is this?** button, and the tab control no longer has a near-black inactive segment. The design's "What was off?" chips and the "Go to last night" button on an empty night do not exist in the app and are not added here (the -5m / +5m stepper and the "Edit sleep times" sheet came with the next review change). See [States without a score ring](docs/design-language.md#states-without-a-score-ring-nightpendingringjsx-and-the-review-rows).

### Fixed

- **A false put-down far before the sleep window no longer claims a child was asleep over an empty-looking bed.** When the child seems to settle more than 50 minutes before the window, the watched bed must show small movements before the next non-isolated logged put-down; the required number of movements is based on watched time through the window start. This corrects a live night that wrongly showed sleep from 17:03. A very still child who really sleeps that early can instead be shown as falling asleep at the window start; the morning review can correct it. The rule was tuned on two cameras in one house, and confirmed real early nights could not be replayed because their minute samples had expired.
- Sleep detail: after you correct a night, the night card no longer shows two divider lines (with an empty gap between them) above the "Thanks, that's recorded" row; it shows one.
- **A password that is not valid text is refused at once instead of failing slowly (found in the review of #1094).** A password holding a lone half of a two-part character (an unpaired UTF-16 surrogate, which no keyboard or password manager produces) used to end, after a delay, in a server error. Choosing one (first set-up, adding a user, changing a password, an invite link) now answers "That password contains characters that cannot be used", and signing in with one is treated as a wrong password. Emoji and other ordinary characters work as before.

## [0.47.0] - 2026-11-10

### Added

- Phone apps can learn an optional `CUSTOM_URL` after sign-in and use it for alerts and remote access. It needs your own working DNS and HTTPS proxy; a wrong address breaks alert links. The apps sign in separately on that domain. Older apps continue using Tailscale. The address must be a DNS name over HTTPS (IP addresses and numeric spellings of one, such as `127.1`, are refused).
- Settings → Remote Access now shows the address you opened, the trusted proxy setting, and a live setup checklist for HTTPS, video host DNS, Cloudflare proxy addresses, a this-device UDP test, and untrusted forwarded addresses. The checklist cannot inspect your router or prove a forward from home; DNS and proxy checks can be misled by cached answers or headers.

### Changed

- **Routine dependency updates, no behaviour change intended.** Backend: `ws` 8.22.0 → 8.22.1 (the WebSocket library behind two-way talk), `express-rate-limit` 8.7.1 → 8.7.2. Web app: `hls.js` 1.7.3 → 1.7.4 (Compatibility video), `lucide-react` 1.59.0 → 1.66.0 (icons). Build and test tooling (not part of the image): `vite` 8.3.4 → 8.3.5, `@vitejs/plugin-react` 6.1.1 → 6.1.2, `@testing-library/user-event` 14.6.7 → 14.6.8, and the `docker/login-action` CI step 4.6.0 → 4.7.0.
- #962 Settings → Remote Access now says so when a connection looks like it came through Tailscale (a best reading, not proof) and explains that the router port-forward test does not apply, and the Tailscale card confirms when you opened Nightlight on its own secure address. The `TRUST_PROXY` advice appears only when Nightlight sees a forwarded address it does not trust; older servers give a neutral Unknown message.
- The browser tab icon is now the website's rounded Nightlight icon (transparent rounded corners) instead of an opaque square.
- The four cards under Settings → Remote Access → "Use your own domain or port forward (advanced)" now look like the Tailscale card and Settings → About: a bold 16px title over 14px text, instead of a small grey title over larger text.
- #961 Sign-in limits for each account now use a person's Tailscale identity while the tunnel is attached and Tailscale supplies one. The tunnel still has a shared request limit. Tagged devices fall back to a shared account allowance, and two people can rarely share one of 64 identity buckets. A process on the server can forge an identity header, but the shared limit and separate account and MFA guess limits still apply.

## [0.46.0] - 2026-11-10

### Added

- In the Android app, you now sign in **once** for both of your server's addresses. The app keeps your sign-in, encrypted with a key that stays in the phone's secure keystore, and hands it to the server's Tailscale address (and only that address) the first time you open it there. Signing out, or a sign-in the server refuses, removes the saved copy; a wrong password never does. The app's saved copy is not part of Android's backup or a phone transfer. Needs the Android app release that goes with it; the web app is unchanged. (The iPhone app got the same in its own release, see the iPhone entries below.) See [docs/remote-access.md](docs/remote-access.md#the-phone-apps-and-the-tailscale-address) for what it does not cover.
- In the Android app, **Settings → About** now shows which address you are **using** (the saved address or the Tailscale address) and whether your secure **Tailscale address** is saved for use away from home, so you can see what the app is using. Nothing is shown in a browser or in an app without the Tailscale feature.
- The Android app now also learns the server's Tailscale address and uses it when your home address does not answer. After you sign in, the app asks the server for its secure Tailscale address and keeps it (a short message says so the first time); at start it opens the secure Tailscale address first and the address it was set up with if that does not answer. A link or alert that names either of the server's two addresses is recognised as the server you are already using, instead of asking whether to switch. Needs the Android app release that goes with it; the web app is unchanged. (The iPhone app got the same address in its own release, next entry.) See [docs/remote-access.md](docs/remote-access.md#the-phone-apps-and-the-tailscale-address).
- The iPhone app now learns the server's Tailscale address too, and uses it when your home address does not answer. It learns it after you sign in (a short message says so the first time), opens the secure Tailscale address first at start and the address it was set up with if that does not answer. **Settings → Change server** keeps the Tailscale address, so away from home you can reconnect through it, and saved servers show their name with the address underneath. The iPhone app also keeps one sign-in for both addresses (in the iPhone's Keychain, never synced through iCloud) and moves between the addresses by itself when the network changes, as the Android app does. Needs the iPhone app release that goes with it; the web app is unchanged. See [docs/remote-access.md](docs/remote-access.md#the-phone-apps-and-the-tailscale-address).
- Any signed-in user can read the server's Tailscale address (`GET /api/remote-access/tailscale/address`: `{ "url": "https://<name>.ts.net" }`, or `{ "url": null }` when Tailscale is off or has no private HTTPS address, or a 409 when it is not known right now). The phone apps use it to learn the secure address; nothing in the web app uses it.

- #977 Settings → Remote Access and the setup guide now lead with a Tailscale option for private viewing away from home, including sign-in, a secure address, viewer steps, a video check and identity controls. The existing own-domain and port-forward guidance remains under Advanced.

- #974 Tailscale sign-in now adds its vetted tailnet address to the Low latency video candidates without restarting camera streams. The first addition briefly reconnects Low latency viewers; later address changes wait for viewers to leave, with an admin Apply now action. Checked once on a staging install: Low latency played on a phone over cellular through the tailnet with the router forward closed; long sessions and relayed-only paths are untested.

- #971 Bundled Tailscale 1.104.5 binaries for the guarded remote-access API, with a fixed download digest for each image architecture. The network check now ignores the connected daemon's own TCP listener by socket ownership while still blocking on other listeners.

- #945 Admins can search for nearby Thingino and ONVIF cameras in setup or Add camera. Each result has its own card; pick one and enter its login while Nightlight finds the stream settings. Cameras already saved appear as greyed **Already added** cards. Searches use LAN multicast and may miss cameras across VLANs, on Docker's default bridge, or cameras that do not advertise; a separate manual card remains available.

- #941 First-run setup guide for admins on fresh installations: add a child and assigned camera, check that video frames reach the browser, or finish with limited setup and return later from Settings → Setup & diagnostics. Save and exit resumes at the saved step without redirecting again. A confirmed picture check lasts ten minutes from confirmation and must be repeated after a server restart. Upgraded and restored installs, even those without an admin account yet, are marked as already set up and are not redirected.

- #937 The server announces itself on the local network (mDNS, `_nightlight._tcp`) so a phone can find it without typing an address (the Android and iPhone apps' **Look for my Nightlight** and "Your server has a new address" use it). It is on by default; set `MDNS_ANNOUNCE=false` to turn it off. It does not work from Docker's default bridge network, or across VLANs without a router that passes mDNS. `/api/health` now also returns a random server id and the app name, both visible without signing in. See [Finding your server automatically](docs/networking.md#finding-your-server-automatically).

- #932 Admins can protect alert and wake clips so automatic cleanup keeps them. Protected clips sit outside the storage cap and can fill the disk; removing a camera or child still deletes their clips. Timelapses and Record-button recordings cannot be protected yet.

- Settings → Remote Access shows how this device connects, the server's setup, and a Low latency video test. A successful test only proves the UDP forward when run from outside the home network.

- A light/dark button at the far right of the Live page header switches the theme on this device. On other pages, use Account → Appearance, where System follows the device again.
- About now has a **Got an idea?** link to suggest an enhancement on GitHub. A GitHub account is needed; the idea form appears after the next release to `main`.

### Changed

- With **Hold alerts until asleep** on, a child's motion and sound alerts are now held outside the sleep window too. The 45-minute limit applies only inside the window; outside it, alerts remain held until sleep is detected.

- **Settings → About is tidier.** The header card now holds only the app name, version, build and tagline. In the Android app, which address you are connected through and whether the Tailscale address is saved have their own **Connection** card below it. The line "Media isolation: on / off" is gone from About: it means nothing to a caregiver, and admins now find it under **Settings → Logs → Server**. The warning an admin gets when isolation could not start is unchanged and still at the top of About. The **Links** list now starts with the Nightlight website, which was missing.
- **In the Android app, About now shows the Tailscale address itself, and says why none is saved.** The **Connection** card's **Tailscale address** row shows the address (for example `name.tailnet.ts.net`) instead of only "Saved", and when none is saved a line underneath gives the reason: the server isn't offering one (an admin can turn it on in **Settings → Remote Access**), the server couldn't say just now, the phone couldn't reach the address (turn Tailscale on in the phone and restart the app), or it belongs to a different server. The reason is from the app's last check in this session, so it is blank until that check has run. The address is on screen, so a screenshot of About shows your tailnet name. The card is laid out like **Settings → Remote Access**: a title with a badge saying which address you are using, then your secure address in the same bold style, with a muted line under it only when none is saved (the reason), so a long address wraps inside the card instead of breaking mid-word. The **Links**, **Support the project** and **Not a safety device** cards on the same page now use the same title and text style, so the page looks consistent. The badge reads **Using local address** or **Using Tailscale**, and the sub-heading above the address is in the body font. Works with the app you already have installed; nothing changes on the server.
- Alert links no longer take a Tailscale address (a `.ts.net` name, an address from 100.64.0.0 to 100.127.255.255, or one in Tailscale's IPv6 range) as the household's address, whichever admin phone reports it. Until now an admin phone reaching Nightlight over Tailscale would have pointed everyone's alert links at that address. If the only admin phone uses the Tailscale address, alert links open the app in place without naming the server.
- On a child's settings, on your Account and when an admin edits a caregiver, the avatar itself is now the photo control: a round photo (or initials) with a small camera badge, and tapping it opens the file picker. Tapping draws no extra box around the badge; keyboard focus shows one ring around the avatar. This replaces the separate **Add photo** / **Change photo** buttons; **Remove** stays under the avatar. Saving is unchanged: an existing child's or your own photo still saves as soon as it is chosen, and a new child's photo is kept until the first save.
- The setup guide's **Add your child** step has the same round avatar, so the first child can have a photo from the start (it is saved together with the child; a colour can be chosen later in the child's settings).
- The setup guide's **Invite caregivers** step now adds caregiver accounts in the guide itself instead of jumping to Settings: names, username, password and an optional photo, then **Add another caregiver** or **Continue**. It only creates caregivers; editing and removing stay in Settings → Caregivers.
- A fresh installation now opens on the **Welcome to Nightlight** screen with the steps, and only then asks you to create the first admin account. That account form looks like the setup guide's caregiver form and has an optional photo (saved once you are signed in; if saving it fails you are signed in anyway and can add it under Account). The setup guide itself now starts at **Add your child**: the Welcome step and its photo control moved before the account. Creating the account is **Step 1 of 7** (the Welcome screen is not numbered), so **Add your child** is Step 2, and creating the account takes you straight on to it. The photo sits in the middle of that form and of the guide's **Invite caregivers** form. On a phone, the Welcome, account and guide screens have a navy band under the status bar (it was the page colour, which hid the status-bar icons on a light page); it takes no space on a computer.
- The app's main colour is now periwinkle instead of violet: `#5663D6` in light mode, with white text on buttons, and the lighter `#8995FF` in dark mode, with dark text on buttons. The logo's crescent is `#5663D6`. Small linked text in light mode is a slightly deeper periwinkle so it stays readable on tinted surfaces. A warm gold, peri's opposite, marks a few small highlights: the current step of the setup guide, the "Recommended" badge on the Tailscale card and the camera badge on avatars. The page and card backgrounds keep their lavender tint. The home-screen, browser-tab, iOS and lock-screen icons are re-made in the new colour; the Android/iOS launcher icons and the website still show the old logo for now.
- New logo: a periwinkle crescent (`#778FFD`, lighter than the app's button colour) with a sleeping baby. The header shows it as it is, at the same size; the setup guide, About, the sign-in screen and the "Can't reach Nightlight" screen show it on the header colour in the same rounded square (the setup guide's was square). The home-screen, browser-tab, iOS and lock-screen icons are re-made from it. An already-installed home-screen icon changes only when the phone refreshes it or the app is reinstalled, and the phone apps' launcher icons and the website still show the old logo for now.
- About no longer shows **Setup status and picture check** once setup is fully complete. It stays while setup is unfinished, after a limited setup, and on an installation upgraded from before the setup guide.
- While the setup guide is open, the bottom bar (the side menu on a wide screen) is hidden, so a new admin goes through the guide or chooses Save and exit first. The navigation returns on Save and exit or when setup finishes. The guide also no longer scrolls behind the phone's status bar.
- The Tailscale card's text now follows one size scale, with the title larger than the headings and address beneath it. Its video button is renamed from "Check it works" to "Test video".
- When Nightlight can't be reached at its Tailscale address (`.ts.net` or a `100.64.0.0/10` address), the "Can't reach Nightlight" screen suggests checking that Tailscale is switched on instead of the home network. Opened at any other address, the text is unchanged.

- #969 Ahead of planned remote access, admins can start Tailscale sign-in, choose a neutral machine name, manage private HTTPS Serve, log out and reset a copied node identity through bounded CLI actions.

- #967 Ahead of planned remote access, Nightlight stores a guarded Tailscale enable setting and checks network mode before starting a tunnel daemon.

- #965 Ahead of remote access, Nightlight now has a guarded tunnel daemon supervisor. The Tailscale card in **Settings → Remote Access** starts it.

- #963 Ahead of planned remote access, Nightlight refuses first-admin setup through an attached tunnel daemon, and the Tailscale support that follows will require an admin account before it can turn on.

- #959 Ahead of planned remote access, Nightlight now ignores forwarded client addresses from loopback while a tunnel daemon is attached, so tailnet peers cannot choose a different per-address login bucket.

- #944 The setup guide now walks through adding a child, connecting a camera, checking the picture, and optional caregiver and remote access steps. The Settings setup link disappears after full completion; admins can still open picture checks from About. Remote access still needs network setup.

- #943 Nightlight now uses one violet brand colour, a lavender day palette, an indigo night palette, a new moon logo, and locally hosted Inter and Nunito fonts. The Live header still switches day and night.

- Camera controls, Recording and Clip management now sit under one Settings entry, Camera and Recording. Nothing was removed; the pages and their addresses are unchanged.

- #952 Ahead of planned remote access, MediaMTX's internal ports now listen on 127.0.0.2 instead of 127.0.0.1, and its RTSP UDP media ports are closed. If you use `docker exec` to script against ports 9997 or 8554, or set `MEDIAMTX_API` to a local URL, use 127.0.0.2. The app port and WebRTC media port are unchanged.

### Removed

- #943 Settings → General no longer offers theme presets, font choices or colour pickers. Older clients may still send those settings, but this web UI ignores the saved appearance values.

### Fixed

- **Settings → Remote Access:** your secure address now stays on one line on a typical phone. The text shrinks a little on narrow screens (never below 12 px), and a name that is still too long wraps at a dot instead of in the middle of a word. Copy and Open are unchanged.
- The sign-in page no longer capitalises the first letter of your username on iPhone and iPad. It also turns off auto-correct and spell-check for that field, like the other username fields.
- In the Android app, the **Away from home** message (the app has learned your server's Tailscale address) no longer comes back every time you switch server: it is shown once for each address the app is used at. Messages that open by themselves (this one, and "Server not saved in this app") no longer draw a focus ring around their OK button; the ring still appears when you reach a button with the keyboard. Every sheet that slides up from the bottom (all dialogs on a phone) now has more room under its last button, so it no longer looks jammed against the bottom of the screen.
- The setup guide's step bar now stays on one line with seven steps (the last segment had wrapped onto a second line), and the photo on the account and caregiver forms has more space above the name fields.
- In a sub-page's header the bottom of the "g" in the back label (for example "Settings") is no longer cut off.
- On a phone, a Motion / Sound / Alerts toggle on a camera's menu (and a filter chip in the log viewer) that you had just tapped showed its label in the wrong colour on the filled button (white in dark mode, navy in light mode) until you tapped somewhere else. A lit toggle now keeps its own colours.
- The Tailscale card no longer keeps saying **Connected** after the device is removed from your Tailscale account. An open card now checks again about every 30 seconds, and if Tailscale cannot be reached for two checks in a row it says **Tailscale isn't connected right now** and how to rejoin (Advanced, Reset this device's Tailscale identity, then sign in again). A lost internet connection looks the same, so the message does not name a cause.
- The "Advanced settings" link when connecting a camera is smaller, in line with the buttons beside it.
- "You corrected this" on the sleep card is now readable: light text on the card's dark background, in both light and dark mode.
- The background-audio icon on a camera tile is the same light violet in light mode as in dark mode. It was a dark violet that was hard to see over the picture.
- On the Android and iOS apps, the sign-in screen and the "Can't reach Nightlight" screen now have a **Change server** button, so a server you can't sign in to no longer traps you there. A browser shows nothing, as it has no saved server.
- The Tailscale card's **Copy** button now works when Nightlight is open over plain http on your home network. If the browser refuses to copy, the card says to select the address and copy it yourself.
- The header is the same height on the Live page and on sub-pages. On a phone it was a few pixels taller on Live.
- The setup guide's remote access step now says "Continue" once Tailscale is connected and its secure address is on, instead of "Maybe later". Before then, or without Tailscale, it still says "Maybe later".
- On the Android app, the "Setup is still open" banner no longer sits under the status bar.
- The "Setup is still open" banner now sits below the page header instead of above it, so the header's status-bar space is no longer left as an empty band under the banner. The setup guide, which has no header, now leaves room for the status bar on a phone and lines up with the sidebar on a wide screen.

- #932 Protected clips with missing video files can be unprotected and removed. The clip player shows Delete when its caller offers it, and Sleep Detail keeps protection badges in step with changes.

- The Recordings icon now lines up with its heading on a child's page.

- Long back-button names now end with an ellipsis so page titles stay on one line. The Timelapse, Recordings and Room climate headings have a little more space below them.

- The Record button and other video controls no longer cover the camera in Picture-in-Picture. Fullscreen camera controls stay clear of the status and gesture bars in the Android app with the matching app update; older app builds still show the bars.

### Security

- Two third-party libraries are updated to their fixed versions: `follow-redirects` 1.16.2 (GitHub flagged 1.16.0 and 1.16.1: a custom credential header could be forwarded to another site on a redirect) and `qs` 6.16.2 (building a query string with comma-joined arrays could throw an uncaught error). Nightlight's own code does not reach either flaw: its proxies to the camera server on the same machine do not turn on redirect following, and it never calls the affected `qs` function. No settings change; the update is in the next image.

## [0.45.1] - 2026-11-03

### Security

- #952 Turned off an unused listener in the bundled media server (MoQ, ports 8892 and 8893) that Nightlight never needed. Update to this version and restart the container. If you publish those ports or run on your own LAN address (host networking, ipvlan or macvlan), check that they no longer answer.

## [0.45.0] - 2026-11-01

### Added

- **Hold motion and sound alerts until asleep (#919).** An admin can turn this on per child under Track sleep; it is off by default. During the sleep window, alerts are dropped until the watcher sees about 15 quiet minutes or 45 minutes pass after the first held alert. Held alerts are not sent later; camera-offline alerts continue. The 45 minutes is a design choice, not measured. A server restart can allow another 45 minutes of holding. See [Notifications](docs/notifications.md#hold-alerts-until-asleep).

- **A faulty microphone no longer turns a still night into hours awake (#904).** Some camera microphones develop
  a fault that makes a short, loud click every few seconds in a silent room, and sleep tracking read every one of
  those minutes as awake. Now, when a night is worked out, the sound of a minute that was loud only in brief spikes
  is ignored when such minutes make up at least 70% of the watched minutes of an 8-hour stretch (fixed numbers, not
  settings). Movement still counts, and a cry or noise that lasts is never ignored. The night's sleep detail page
  then says *"The microphone looked faulty for 9h 40m, so its sound was not counted as awake time"*, and the night's
  API answer gains a `sound_discounted_minutes` field (0 on an ordinary night). A night with ignored sound is never
  reported as "no one was in the bed" (that answer also deletes the night's frames; "no data" for a night watched
  too little is unchanged), so an empty bed on a camera with a faulty microphone now usually reads as a night slept.
  Limits: tonight's live figures get no help until about 5 hours into the window, and a sleep window shorter than
  2 hours never does; last night's figures can still change either way until about 3 hours after the window; a
  sleep window that includes the middle of the day can have daytime noise ignored; the
  child's card and the morning report don't show the note; sound alerts and wake clips are unchanged; and the
  numbers were measured on one two-camera installation, on one faulty microphone. The sleep scoring version moves to `3`. See
  [docs/sleep-tracking.md](docs/sleep-tracking.md#a-microphone-that-looks-faulty).

- **See the frame the camera saved at a bed transition, from the sleep page (#907).** A **Room activity** row on a night's sleep detail now has a down arrow, like a wake-up row, when a saved frame is within a minute of it; open the row to see the frame under it, with its time and whether the camera decided your child got into or out of bed, and tap the picture to enlarge it. A row with no frame is a plain line, and a row near two frames lists two. This is for checking a time the page calls "out of bed" against what the camera actually saw. The frames were already being saved (45 days, or kept once judged) and have been shown nowhere since the morning review became wake-only. They stay behind sign-in as before and are never in a notification, email or export; a night older than the retention has no arrow. A frame that falls between rows can't be opened from this page, and a row near a frame shows it even when the frame belongs to a different event. The sleep detail response gains a `transition_frames` list (`[{ id, type, at }]`, only on `detail=1`/`debug=1` reads); nothing existing changes and no sleep number moves. See [Bed-transition frames](docs/recording.md#bed-transition-frames-diagnostic-shown-only-in-a-nights-sleep-detail).

- **Copy and paste a bed zone (#905).** On a camera's Motion screen, **Copy / paste zone** shows the painted zone as text you can keep as a backup or paste on another camera. Pasting snaps the shape to the painted squares, saves straight away and asks first if a zone is already painted. Text that is not a zone (not valid, outside the frame, an empty list, too long) is refused with a reason and nothing changes. A zone is a share of the picture, so on a camera with a different view it lands in the same place of a different picture; the screen asks you to check it. Where the browser blocks copying (an install on plain `http`), the text is still there to select and copy by hand. There is no undo. See [Cameras](docs/cameras.md).

- **ESPHome Native API collection (#506).** Admins add direct device connections in **Settings → Integrations → ESPHome** (its logo and a connection badge are in the Integrations list). Each device shows its connection state, whether the connection is encrypted and when its last reading was stored; a device can be tested, its sensors and latest values listed, its readings kept for 1–365 days, and a CSV of its per-minute raw readings downloaded for up to 31 UTC days (the screen refuses a range it estimates at over about 25 MB; the API has no such limit). The encryption key is never shown again or kept in the browser. The readings are kept separately from sleep tracking, default to 30 days of retention (range 1–365), and are not shown to caregivers; sleep tracking uses them only for the comparison wake time below. See [ESPHome data collection](docs/esphome.md).

- **An ESPHome radar sensor's opinion of the morning wake is stored beside each night, for comparison only (#917).** For a child whose ESPHome sensor reports a heart rate or a breathing rate, each finished night also gets the wake time sleep tracking would have reported if it set aside a camera *got out of bed* followed by a person's heartbeat or breathing at the bed in at least 6 of the next 10 minutes (within 1 m; fixed numbers, not settings). It changes nothing shown: the wake time, every other figure, the morning notification and alerts stay the camera's. The saved night and its API answers gain `wake_at_sensor` and `sensor_rejects`, the possible wakes the sensor alone set aside (`null` without such a sensor, when it had no readings in the minutes after the night's possible wakes, on nights saved before this, and on a night whose wake time you corrected or marked "no one was in the bed"; the saved row and the admin's raw views keep them). It is only stored because the sensor cannot tell a child from a parent at the bed: in a test on six recorded mornings, a parent's readings shortly after the real wake moved it 56 to 91 minutes later on four. Measured on one house (three reviewed nights, two sensors). The sleep scoring version moves to `6` although no reported number changed. See [The sleep shadow](docs/esphome.md#the-sleep-shadow-for-comparison-only).

- **The morning review asks "Up between 6:10 and 6:50" when the app has two different answers for when a child got
  up.** The app works the wake-up time out two ways (from movement alone, and from the camera seeing them leave the
  bed). When the two differ by 10 minutes or more, the review reads **Up between 6:10 and 6:50. When did they get
  up?** with **Around 6:10**, **Around 6:50** and **Another time**. Each "Around" button records that exact time as
  your answer, and there is no "That's right" because a range cannot be confirmed as a whole. A night you already
  answered shows your single time. The wake time the app reports and every stored number are unchanged; the review
  response just gains an extra `wake_range` field (`null` when there is no range). **It is deliberately not on the
  child's card, the sleep page or the morning report**: on 18 nights kept aside for the check, a range would have
  appeared on 3 of the 9 nights where the single time was right (33%, over the 25% limit set beforehand), so there it
  would mostly be noise. It is a modest help even in the review: on the 26 design nights it appeared on 7, with the
  true time inside it on 3 of the 5 late nights where it appeared (4 of 5 on the kept-aside nights), and a child who
  stays still has no movement-only estimate, so the worst nights still show one time. Measured on one house. See
  [docs/sleep-tracking.md](docs/sleep-tracking.md#up-between-in-the-morning-review-when-the-app-has-two-answers).

### Changed

- **"Whole frame" asks before it clears a painted bed zone (#906).** The zone saves as you paint, so one stray tap on **Whole frame** used to wipe it and restart the camera's detector with no way back. It now asks first (Cancel is the default; Escape or tapping outside also cancels and changes nothing). With nothing painted the button is still disabled, as before.

- **Settings → Integrations now holds Push notifications and MQTT**, previously two separate rows on Settings. Old links and bookmarks still work through redirects. How either integration works has not changed.

- **The documentation walkthrough shows the current app (#405).** The six screenshots from August showed setup and
  chrome only. The walkthrough in `docs/README.md` now follows a made-up household through first-run setup, the live
  view, a child's overview, a night in detail, the morning check, recent alerts, adding a camera, notification
  providers and a caregiver's Settings page, and the front-page README shows three of them. They come from the real
  image running the demo household, refreshed by `sh e2e/walkthrough/run.sh` (see `e2e/README.md`); the video is a
  synthetic picture and says so.

- **The sleep report says when the night may have ended earlier than it shows (#700).** When the app sets aside a
  *got out of bed* because it is far earlier than this child usually gets up (v0.44.2), the night can report no "up"
  time, or one later than the real wake. The report notification, and its "Sleep report updated" follow-up, now end
  with **The night may have ended earlier than this.** on exactly those nights; every other report reads as before.
  The sentence has no time in it, because a possible earlier exit is a guess. It is about 2% of nights on the owner's
  two databases (3 of 144, all already known to be wrong), and a genuine early wake that was set aside by mistake
  gets the sentence too. Not shown on the child's card or the night's page. See
  [docs/notifications.md](docs/notifications.md) and [docs/sleep-tracking.md](docs/sleep-tracking.md#an-exit-far-earlier-than-usual-does-not-end-the-night).
- **The morning review asks one question: when they got up.** The screen behind "Was last night right?" used to ask
  for three times and then for a verdict on every recorded bed event, with photos, a "What was it?" follow-up and a
  "Before bedtime" group, and it was skipped most mornings. It now reads **Up at 6:37. Is that right?** with **That's
  right** (two taps from the child's page) and **Not quite**, which shows one time field. **No one was in the bed** is a
  small link underneath, and **Change bedtime or fell-asleep time** is a collapsed section for the rare night one of those
  is wrong (it opens by itself when the app found no wake-up time, so such a night can still be given both times).
  Differences to know about: the event list, photos, per-event answers, **Quick check-in?**, **Still moving?** and
  **Before bedtime** are gone from this screen, and so is the **Answered by** line (the app still records who answered).
  Answers already saved are kept. A save now records only what you answered, so a wake-only answer no longer also stores
  the app's guessed asleep time as yours, and the receipt reads back only that (**You said up at 6:37.**). You can still
  clear a time on the review (clear the field and **Save**) to remove it, as before. The server also now refuses a wake-up time saved on its own that is earlier than the night's stored asleep time (it
  used to save a night that ended before it began). See [docs/sleep-tracking.md](docs/sleep-tracking.md#correcting-a-night).

### Fixed

- **A sleep window that opens just after midnight now gets its 5 minutes of lead before midnight (#602).** For a
  window starting between 00:00 and 00:04, the live wake watcher and the hold-alerts-until-asleep setting treated
  23:55 to 23:59 as outside the window, because only today's and yesterday's night were tried. They now try
  tomorrow's night as well, so those minutes count like the 5 minutes before any other window. Only a window
  opening 00:00 to 00:04 is affected (the timelapse still records only inside the window itself), and no sleep
  figure changes. The note about this gap is removed from the sleep-tracking and notification guides and from
  KNOWN-ISSUES. Known limit: a sleep window of almost 24 hours (under 10 minutes between its end and the next
  start) now never closes that gate between nights, as a 24-hour window already did (#922).

- **A real morning exit is no longer set aside because the empty bed afterwards read faint noise (#914).** A *got
  out of bed* logged within a minute after a *got into bed* is set aside as part of climbing back into bed when the
  bed then shows a still sleeper: 6 minutes of slight movement in the next 2½ hours. An empty bed can show that
  slight movement too (camera noise), so a child who had really got up could be reported up at a later *got out of
  bed*: on the night this came from, production read 06:58 for a child up at 06:02. Those minutes now count only
  until the child's next *got out of bed* (one not logged within a minute after a *got into bed*, and that the
  child does not come straight back from), because after that the bed is empty or someone else is at it. The 6 and the
  2½ hours are unchanged and no number was added. Replayed over every night still on record (both databases, eight
  clocks each, with and without the "far earlier than usual" rule), two nights change: that production night
  (06:58 to 06:02), and the staging night behind #618, whose wake stays 06:29 and is now found directly. Limits: a
  *got out of bed* the camera logs by mistake inside those 2½ hours now ends the count, so a child who really did
  climb back in and lies very still can be reported up too early (never blank); noise that reaches 6 minutes before
  the next *got out of bed*, a morning with no later one, or a stray *got into bed* soon after that next one still
  sets a real exit aside as before, and the answer can still change as the morning goes on; the mid-night
  version of this check is unchanged; measured on two cameras in one house. A night already saved keeps its wake
  until it is worked out again. The sleep scoring version moves to `5`. See [KNOWN-ISSUES.md](KNOWN-ISSUES.md) ("A
  wake reported too early after a child climbed back into bed") and
  [docs/sleep-tracking.md](docs/sleep-tracking.md#a-child-who-gets-out-and-climbs-straight-back-in-has-not-got-up).

- **A morning wake no longer slips back to the start of the morning's activity when the real exit had been set
  aside (#618).** A later *got out of bed* is not taken as the wake when the bed was strictly quiet for 20 minutes
  or more before it (#509), and the wake then falls back to the start of the morning's activity. When that quiet
  stretch began at a *got out of bed* the app had set aside as part of climbing back into bed (one logged within a
  minute after a *got into bed*), the wake now goes back to that earlier *got out of bed* instead. On the night this
  came from, a child up at 06:29 read 06:29 at first and 06:13 from about 07:18 on; it now reads 06:29 throughout.
  Only a night where both rules apply can change (one night on the owner's two databases); its sleep totals, the
  "got out of bed" marker and the child-out time move with the wake, and the morning review can then ask **Up
  between …**. Limits: a stray *got into bed* and *got out of bed* while the child stayed in bed is handed back
  too; on one rare shape the wake can still move later as the morning goes on; it rests on one night in one house,
  with no new number. A night already saved keeps its wake until it is worked out again. The sleep scoring version
  moves to `4`. See [KNOWN-ISSUES.md](KNOWN-ISSUES.md) ("A morning wake that changed by itself as the morning went
  on").

### Security

- **Saving a very long notification server address no longer freezes the server for seconds (CodeQL alerts #12 and #13).**
  The ntfy and Gotify settings (and the stored push server addresses) removed trailing slashes with a pattern that
  gets slow on a long run of slashes: about 6 seconds for 100,000 of them, during which nothing else was served. It is
  now a plain loop (about 0.06 milliseconds for the same input) with the same result for every address. Only an
  administrator can send that field. The end-to-end test summary also escapes a backslash in a test title (alert #15,
  test tooling only). Also dismissed on the security tab, after re-reading the code, as test-only or false positives:
  12 "missing rate limiting" alerts on test servers and 2 "command injection" alerts on the media-process spawn
  (a fixed program with an argument list, no shell).

## [0.44.2] - 2026-10-27

### Changed

- **Corrected the media-isolation limits about MediaMTX's API (#553 follow-up).** The docs said a taken-over media
  program could read your cameras' addresses and passwords from MediaMTX's control API. It cannot: Nightlight never gives
  MediaMTX a camera address or password (every stream path is registered publisher-only, and FFmpeg connects to the
  camera itself). What a taken-over media program can do through the loopback API and RTSP port, which have no password,
  is change or remove stream paths and read or publish a camera's stream. The passwords visible on FFmpeg's command line
  are unchanged and still documented. No behaviour changes; a new test now fails if a camera address or password is ever
  sent to MediaMTX. See [docs/operations.md](docs/operations.md#media-isolation).
- **Documented why camera passwords on FFmpeg's command line are not hidden (#883).** On a host kernel without Yama's
  `ptrace_scope` (Unraid's, for one) a taken-over media program can read another camera's FFmpeg memory anyway, so moving
  the password off the command line would not close the exposure; only a separate user per camera would, and that is not
  planned. On a kernel with `ptrace_scope` 1 or higher only the command line leaks. No behaviour changes.
  See [docs/operations.md](docs/operations.md#media-isolation).

### Fixed

- **A false "got out of bed" far earlier than the child usually gets up is no longer taken as the wake on its own
  (#700).** A sleeping child and an empty bed can look the same to the camera, so one false exit in the evening
  followed by a still child could end a ten-hour night after an hour, and the morning notification said so ("asleep
  58 min"). Such an exit (more than twice the child's usual time before the window ends, never less than an hour) is
  now set aside, and a later one can still be the wake. With none, the night keeps the wake worked out from movement,
  which can be none at all: the night may then show "still asleep" and the notification no "up" time. Limits, all
  in the guide: it needs 10 earlier saved nights with the same wake-time setting (a new install, a child's first ten
  nights, the ten after a wake-time change, and the ten after a timezone change that moves the local wake time are
  unchanged). A child who really is up that early, or was
  carried to a parent's bed, is set aside the same way: a new routine is learnt after about 4 nights of it (each set
  aside night still counts, with its early time), during which up to 4 nights can show no wake time or a late one,
  but an early wake on fewer than about 1 night in 4 is set aside every time. 4 or more false exits inside 14 nights
  switch the rule off until they age out. A night's answer now depends on the nights saved before it. An improvement,
  not a fix, fitted to four nights in one house: their wake errors of -450, -197, -215 and -580 minutes became a
  blank, +90, -1 and +96. Nights already saved keep their figures (a wake time already notified is never cleared).
  Saved nights gain a `wake_unconfirmed_at` column (empty on older nights; an added key wherever the API returns a
  saved row), a night worked out fresh gains `wake_unconfirmed`, and the detection-rules version is now `2`. See
  [docs/sleep-tracking.md](docs/sleep-tracking.md#an-exit-far-earlier-than-usual-does-not-end-the-night).
- **The weekly image rebuild now keeps the `org.opencontainers.image.revision` label (#864).** `:latest` and `:dev`
  lost it every Monday, so `docker inspect` printed nothing after a rebuild. Rebuilt images now carry the revision
  (the commit that was rebuilt), created-time and source labels, like a normal publish. Settings → About was never
  affected. `:latest` keeps its label through a rebuild once a release contains this and the Monday after it has run; see
  [docs/operations.md](docs/operations.md#the-weekly-rebuild).

- **A recording that is still being saved when the container stops or updates is no longer lost by chance (#867).**
  When you stop or update the container while a recording is being saved, Nightlight now waits **up to 20 seconds**
  for the clip (it used to give up after 6 seconds, which was shorter than the save usually takes on a NAS, so the
  clip was kept or lost depending on timing). The 20 seconds fits inside the 30-second stop timeout the Compose file,
  the Unraid template and the quick-start command already set (worst case for the whole stop is about 23 seconds). The
  limit is fixed, so a larger stop timeout does not extend it: a recording that takes longer than 20 seconds to save
  (a long recording with a large pre-roll on a slow CPU) is still marked **failed** the next time Nightlight starts.

### Security

- **Updated `body-parser` to 1.20.9 (GHSA-27r3-jxmh-p828, high).** `body-parser` is the part of Express that reads
  request bodies. In 1.20.8 and earlier, one request whose body was compressed and followed by extra bytes could crash
  the application (a denial of service), per the advisory. Nightlight reads request bodies before it checks who is
  asking, so this applied to any request that reached the server, signed in or not; it matters most on an install that
  is reachable from outside your home network. Nothing else changes.

## [0.44.1] - 2026-10-26

### Changed

- **Settings → About now warns admins when media isolation could not start (#553).** If your host cannot support
  isolation, Nightlight still starts the old way, but the About page used to show only the quiet line "Media
  isolation: off". Admins now see a warning that FFmpeg and MediaMTX are running without the extra protection, with the
  cause and a link to [docs/operations.md](docs/operations.md#media-isolation). The same warning appears when `PUID` or
  `PGID` is `1700` (the media user's own id), with what to change. Turning it off yourself
  (`NIGHTLIGHT_MEDIA_ISOLATION=0`) or running with `PUID=0` still shows only the quiet line. The page and
  `GET /api/about` (which every signed-in user can read) show one of a fixed set of sentences, never a file or folder
  name from your host; the full reason stays in the container log. `GET /api/about` gains `mediaIsolationReason` and
  `mediaIsolationDetail`; nothing existing changes.

## [0.44.0] - 2026-10-26

### Added

- **Optional container hardening, documented and tested (#553).** You can now run the container with only the six
  Linux capabilities it needs (`--cap-drop=ALL` plus CHOWN, DAC_OVERRIDE, FOWNER, KILL, SETUID and SETGID) and
  `no-new-privileges`. Nothing changes unless you add it: the Compose file has the lines commented out, and the Unraid
  template is unchanged. A new CI job starts the image that way and checks that it streams, stops cleanly and starts
  again on the same data, and that leaving out KILL, DAC_OVERRIDE or FOWNER fails the way the docs describe. It is
  tested on bridge networking; it has also been tried by hand on one Unraid install, with host networking and with a
  dedicated LAN address, which is not an automated check. On its own it does not separate FFmpeg from
  the database (media isolation, further down, does that). See [docs/operations.md](docs/operations.md#hardening-the-container-optional), including the exact
  Unraid **Extra Parameters** (keep the existing log and stop-timeout flags) and how to check it worked.

### Changed

- **The database and the app's secrets now live in a private folder in the data directory, moved there for you at
  the first start (#553).** `babymonitor.db` (with its `-wal`/`-shm`), `.jwt_secret`, the Firebase files, the alert
  and bed-change pictures and online backups move into `DATA_DIR/private/`, which is always `700` and owned by
  `PUID:PGID`, whatever `UMASK` says. It is the groundwork for running FFmpeg as a separate user later. The move
  runs before the app starts and says so in one `[entrypoint] private layout:` log line; nothing is deleted or
  written over, a symbolic link is left where it is, and a database that cannot be moved safely stays where it is
  (the line is then a warning saying why). Sign-ins, passwords and settings carry over. Before you upgrade:
  - ⚠️ **It is one way.** An older version on the moved data directory starts empty and asks for first-run setup;
    [Rolling back](docs/operations.md#6-rolling-back) has the commands to move the files back first.
  - ⚠️ **A scheduled backup that runs the old `docker exec … node -e` command stops working** after the move (it
    fails and writes nothing). Use `docker exec nightlight node src/scripts/backup-db.js`, which writes the copy into
    `private/`.
  - ⚠️ **`UMASK=022` no longer lets another user read the database or the secrets.** Run such a backup job as root.
  - A restore goes into `private/`. A database restored to the top level of a moved install is set aside in
    `private/legacy-<date>-<time>/`, not used ([Two copies of the database](docs/operations.md#two-copies-of-the-database)).
    A `-wal` or pictures left in `private/` by a database deleted from there are set aside before another moves in.
  - Two containers on one data directory are not supported.
  - Firebase files are still dropped at the top level, and moved at the next start; to replace them later, replace
    them inside `private/`.
  `GET /api/about` and the diagnostics bundle report the layout and any set-aside copy (`dataLayout`,
  `layoutConflict`). Also corrected in the docs: the Firebase credentials are files, not stored in the database, and
  the data volume holds no MediaMTX configuration or logs. See [The private folder](docs/operations.md#the-private-folder).
- **Password guesses are now limited per account, whatever address a request claims (#553).** Sign-in and the three
  "enter your current password" steps (change password, set up two-factor, turn two-factor off) already had
  per-address limits, which a program that can reach Nightlight on `127.0.0.1` could get around by naming a new
  address in every request. After **30** wrong passwords on an account, each further guess has to wait **1 minute**,
  doubling to a maximum of **15 minutes**; a correct password resets it, every 15 minutes without a wrong one forgives one (so a guesser gets 30 and then one guess per 15 minutes, however they pace themselves), and
  changing the password empties it at once. One device mistyping stops at the existing 20-per-15-minutes limit
  first, so an ordinary mistyped password does not get there. The trade-off, stated in
  [docs/mfa.md](docs/mfa.md#password-guesses-553): someone who can reach your sign-in page can slow that account's
  own sign-in, though never guess faster; the ways out are waiting, changing the password, or restarting the
  container. The counts are in memory. No setting.
- **An alert or link from another server now asks before the app switches, and only offers servers the app
  already knows (#559).** Tapping an alert that names a different server used to switch the Android app to it
  straight away. Now a server saved in the app gets a **Switch server?** question (with **Stay** selected
  first), and a server the app has never connected to is refused with an explanation and nothing changes; add
  it from **Settings → Change server** if it is yours. An alert from the server you are on, including the
  address it uses in its own links, opens as before. This covers the app's own (Firebase) alerts from this
  version of the server on; Pushover, ntfy and Gotify alert links also need the next Android app release.
  GET `/api/about` now also reports `publicBaseUrl`, the address the server puts in its alert links (or
  `null`). See [docs/mobile.md](docs/mobile.md#tapping-an-alert-from-another-server).
- **The weekly image rebuild now tests the rebuilt image before `:latest` or `:dev` moves to it (#566).** Every
  Monday those two tags are rebuilt with fresh base images to pick up security fixes, and until now the rebuild
  replaced them straight away, untested. Now each image is built once, started with a synthetic camera that has to
  deliver live video and AAC audio (on arm64 it only has to start), and only then is the tag pointed at that same
  image. If a check fails, the tag keeps the image it had. Release tags (`vX.Y.Z`) are still never rebuilt. See
  [docs/operations.md](docs/operations.md#the-weekly-rebuild).
- **Groundwork for running FFmpeg and MediaMTX as a separate user (#553, first step).** This is the machinery; the last entry
  in this list turns it on. The image now contains util-linux's `setpriv` and a second user for the media processes (`nlmedia`, uid and
  gid 1700, used only inside the container), and the start-up script can test whether that separation would work on
  your system and fall back to the usual start if not. Two things you might notice: GET `/api/about` now also
  reports `mediaIsolation` (`"on"` or `"off"`), and if FFmpeg or MediaMTX cannot be run at all (exit status 126 or
  127) the app now retries with a growing pause, up to a minute, and logs it once and then every tenth time, instead
  of restarting every few seconds with a line each time; this covers the stream, the recording ring and the motion
  and sound detectors, and such a failure no longer counts towards "does this camera have a microphone?". A signal
  the app could not deliver to one of these processes is no longer mistaken for a process that failed to start,
  which could start a second MediaMTX beside the running one.
- **Running FFmpeg and MediaMTX as a separate user now works end to end (#553, second step).**
  With isolation on, recordings, clips, thumbnails and the ring buffer are written by the media user into
  folders only it can write in, and the app reads, serves and deletes what it wrote more carefully: it opens a file
  without following a link, refuses one with a second name (a hard link to the database would otherwise pass), serves
  from the file it checked, deletes one file at a time, and ignores any ring file that is not named like its own
  segments. A clip request returns what it always did (status, headers, seeking). The start-up script prepares the
  folders (data directory `710`, clips folder `750`, both in the media group), and keeps isolation off, with one
  warning, if the database, a backup, a snapshot folder, `.jwt_secret` or a Firebase file is still at the top level of
  the data directory, if a folder it would open to the media group belongs to another user, or if a trial of the folders
  (run in the background, 30 seconds at most) fails. Whether it is on by default is the next entry. Either way, one thing
  differs from before: the temporary
  file the clips-folder check writes (`.write-test`) now lives in `clips/.app/`, and the concat lists FFmpeg cuts from
  moved from the ring folder to `clips/.concat/`; existing clips and files are left as they are. If a start ends with
  isolation off after an earlier one had it on, the data directory and clips folder are given back to `PUID:PGID` once
  so clips made in between stay playable. See
  [Media isolation](docs/operations.md#media-isolation).
- **FFmpeg, ffprobe and MediaMTX now run as a separate user by default (#553).** They parse whatever a camera sends,
  so a camera that has been taken over could, until now, make them read the database and every stored secret. At
  every start the container now tries to run them as a separate, unprivileged user (uid `1700`) that cannot open the
  database, `.jwt_secret` or the app's environment. If your host cannot do that (rootless Docker or Podman, a share
  that ignores `chmod`, NFS with `root_squash`, `PUID` or `PGID` set to `1700`, `PUID=0`, a missing capability), the
  container still starts the old way and logs one `media isolation is off` warning; it never refuses to start.
  **Settings → About** shows "Media isolation: on" or "off". To turn it off, set `NIGHTLIGHT_MEDIA_ISOLATION=0` (or
  `off`, `false`) and re-create the container; default: not set, which means on; no other value turns it off, and the
  setting is read only at start. What changes for you: **recordings, clips and timelapses made from now on are owned
  by user `1700` (mode `660`), so a backup job or SMB user that is not root can no longer read the new ones from the
  folder**; the ones that already exist stay exactly as they are, and going back to off is automatic (the files are
  handed back to `PUID`:`PGID` once at that start). What it does **not** stop, stated in
  [Media isolation](docs/operations.md#media-isolation): the app itself can still become root inside the container
  (and create setuid files on a share not mounted `nosuid`); all the media programs share one user, so one that is
  taken over can interfere with the others; MediaMTX's local API has no password and lists the cameras' credentials;
  and camera passwords are on FFmpeg's command line. Keep cameras on their own network. A rare FFmpeg error that
  happens to exit with status 126 or 127 within five seconds can be mistaken for "could not run" and retried more
  slowly (up to a minute) with one extra log line. Not tested by the project: playback on every phone and browser,
  rootless Docker, rootless Podman, NFS, a real Unraid kernel in CI.

### Fixed

- **The "Photo saved" tick no longer leaves a timer running after you leave the page (#855).** On a child's page and on
  Account, saving a photo shows a tick for two seconds; its timer kept running if you left the page first. You would
  not have seen it, but it could raise a stray error, and it made one automated check fail at random. The timer is now
  cancelled when the page closes, and is not started at all if the photo finishes saving after you have left.
- **The other "Saved ✓" and "Copied" ticks, and the camera restart and reboot messages, no longer leave a timer running
  after you leave the page (#855).** The same flaw as the photo tick was in the settings screens (General, Camera,
  Recording, MQTT and the push services), Account's name and password ticks, the two-factor "Copied" tick, the
  download tick in the video player, the camera report button and the camera tile (recording error, restarting,
  rebooting). Nothing you would have seen; it could raise a stray error and make an automated check fail at random.
- **The pull-to-refresh spinner on the live view no longer leaves a timer running when the live view is torn down (#855).**
  After a pull-down refresh the spinner is held for a moment before it resets; that timer is now cancelled when the live
  view is removed from the page (for example on signing out), and is not started if the refresh finishes after that.
  While the live view stays on the page the spinner resets as before, even if you move to another screen.
  Each of those timers is now cancelled when you leave the screen.

## [0.43.0] - 2026-10-24

### Added

- **A MediaMTX that is still running but has stopped answering is now restarted (#479).** Nightlight asks MediaMTX's API one question every 30 seconds; when nothing has answered for 3 minutes in a row it stops the MediaMTX process and starts a fresh one, as it already did after a crash. Before, a deadlocked MediaMTX stayed that way until you restarted the container: only a `[guard:mediamtx-api]` log line and, if enabled, the camera-offline notification told you. All cameras drop together and come back by themselves, usually within a minute or so (not measured); each enabled camera gets a "Video server (MediaMTX) restarted" row in Camera history, and the camera paths are re-created a few seconds after the new MediaMTX starts. If it stays silent the next restart waits 6, then 12, 24 and 30 minutes, and the wait returns to 3 minutes after 5 minutes of answers. A slow MediaMTX that answers inside 5 seconds, or one that refuses connections, is never restarted by this, and an API on another machine is not watched. Known limits: the 3 minutes, the 30 seconds and the backoff are unmeasured guesses (no wedge has been seen in production); a restart also interrupts a recording being cut at that moment. See "Cameras show connecting/offline and the log has `[guard:mediamtx-api]` lines" in [KNOWN-ISSUES.md](KNOWN-ISSUES.md).

### Changed

- **The detector and recording screens now say what they really do (#374, part of #394).** The Sound screen explains that
  a confirm of 0 still needs about 0.6 seconds of sound and that the detector spends its first 5 seconds or so learning
  the room's usual noise; a camera using ONVIF or MQTT motion is told that confirm and sensitivity do not apply to it.
  The Schedule, **Save a clip when triggered** and **Settings → Recording** screens say that a silenced camera or the
  alert schedule stops the alert and its clip too, and Recording points to **Cameras → edit → Recording and alerts**.
  The settings table in [docs/notifications.md](docs/notifications.md) now states that the form's upper limits
  (confirm 30 s, cooldown 3600 s) are only a suggestion: the server enforces just the lower ends. Nothing about how
  alerts, clips or limits behave changes; the editable per-camera scope in #394 is still not built.
- **Account now says its notifications switch applies at once (#384).** In the app, the "Send motion alerts to this device" switch is a setting for the device and takes effect when you change it, while the name and password forms on the same page wait for their own buttons. The page now says so, and the design guide names this as a declared exception to "a Save-button page does not mix". No behaviour changed.

### Fixed

- **A night first scored "no one in the bed" and then found to have your child in it now still gets its timelapse (#419).** The nightly update keeps re-checking a night for about 3 hours after its sleep window closes, but it deleted the night's timelapse frames the first time it said "no one in the bed", so a later check that found your child had nothing left to make the video from. The frames of a "no one in the bed" night are now deleted only once that answer is final, about 3 hours after the window closes; until then they use disk space (one night's frames per child). A night the update could not take its last look at (one you corrected, or one whose update failed) keeps them until the next night's window closes, so taking a correction back can still bring the timelapse back. A night you mark "No one was in the bed" yourself still deletes nothing. The first start after updating deletes any such frames left behind earlier, all at once. Known limits: if a night's video was already made and a later check then says "no one in the bed", the video stays on disk but is no longer listed (#850, next entry); frames of a night scored as no data or no clear sleep are not deleted by this change (they go once the night is about 32 days old, #851). See "Retention, and what deleting removes" in [docs/recording.md](docs/recording.md). Found in review; no real night is known to have hit it.
- **A night that is later re-checked as "no one in the bed" no longer shows its timelapse (#850).** The nightly update
  re-checks a night for about 3 hours after its sleep window closes. If the first check found your child (so the video
  was made) and a later one, after a camera, bed-area or window change, said "no one in the bed", the child's page kept
  showing a memory of a night recorded as empty. That timelapse is now left out of the list while the night's stored
  answer is "no one in the bed". **It is hidden, not deleted:** an admin's **Recompute** can change a night's answer
  at any time, so if it comes back as "child in bed" the timelapse reappears. The video file stays on disk until it
  ages out (each child keeps their 30 newest); while it is hidden it has no Delete button. Only the detector's answer counts: a night you
  mark "No one was in the bed" yourself keeps its timelapse, as before. See "Retention, and what deleting removes" in
  [docs/recording.md](docs/recording.md). Found in review of #419; no real night is known to have hit it.
- **A night's memories timelapse that failed to assemble is now tried again (#450).** Before, one failed encode (a busy disk, an encoder error, a restart in the middle, or a first try right after a start, before clip storage was ready) left that night without a video for good, even though its frames were still on disk. Every 30 minutes the nightly job now looks for a night that is scored as someone sleeping in the bed, has at least 30 kept frames and no video, and assembles it, newest first and one at a time, at most 3 times per night each time Nightlight starts (an unmeasured guess; a restart or an update gives a night three more). Two assemblies of the same night can no longer run at once. A night that fails all 3 keeps its frames, and the log says `giving up on` and where they are. Known limits: those frames stay until the night is about 32 days old (#851, next entry), and there is no retry button. See "A night with frames but no video is tried again" in [docs/recording.md](docs/recording.md).
- **Timelapse frames no longer stay on disk for ever (#851, and the frames half of #846).** The stills Nightlight takes every 2 minutes during a sleep window (about 30 MB a night) were deleted only when the night's timelapse was made, or when the night was scored "no one in the bed". The frames of a night scored as no data or no clear sleep, of a night never scored (sleep tracking off, say), and of a night whose timelapse failed every try stayed until the child was removed, and every restart gave a failed night three more tries. Now any frame folder whose night is about 32 days old is deleted, whatever happened to the night. The age is counted on the UTC calendar, so the exact hour depends on your timezone, but it is never earlier than 32 days after the night's date. Why 32: after 30 days the night's activity history is deleted, so no later Recompute could make a timelapse from those frames; the extra days are a safety margin. After updating, frames already that old are deleted oldest first, at most 20 folders every 30 minutes. A frame folder that cannot be deleted (a permissions problem, say) is now logged as a warning and tried again on the next pass, instead of being logged as discarded. Known limits: a night first scored more than 32 days after it ended (a server that was off for a month) can no longer get a timelapse; a clock set far into the future deletes every frame folder; a partial video left by a failed timelapse still stays until the child is removed; the retry's count of tries still starts again on every restart (#846 stays open for that). See "Retention, and what deleting removes" in [docs/recording.md](docs/recording.md).
- **Switching a camera off no longer lets a sub-stream start that was already under way run a Low-quality stream for the disabled camera, and an address saved while a camera is being switched on is no longer lost (#806).** Two overlaps between turning a camera on or off and saving an edit are closed. The Low-stream path check is now part of the start, so switching the camera off cancels it; switching off records "off" before it stops anything, so an edit that reads the camera mid-stop sees it; and switching on re-reads the camera after its starts and applies a main or Low-stream address saved meanwhile. Known limits (see "A camera turned off and on again in quick succession" in [KNOWN-ISSUES.md](KNOWN-ISSUES.md)): an on and an off sent together end in whichever finishes last; a delete or a manual restart racing a switch-off can still start a stream that stays on until the camera is switched off again; detection settings saved during a switch-on are picked up at the five-minute check. A rejected Low-stream path write now leaves the Low stream down until its watchdog restarts it, where it used to leave the old one running.
- **Settings → Recording → Storage no longer counts wake clips twice or shows "0 used" beside saved recordings (#392).** The card now lists Alert clips, Manual recordings and Wake clips as separate lines, with a total of exactly those three, and says that the Storage cap and Keep clips for limits apply to alert clips only. If the figures cannot be loaded it says so and offers Retry instead of hiding the card. The server adds a `manualRecordings` figure to `GET /api/settings/clip-storage`; the existing fields are unchanged. Known limit: the total does not include timelapses, pictures or the live recording buffer.
- **A camera that was silent when its child's sleep window closed no longer carries "asleep" into the next evening (#589).** The wake-clip watcher used to be disarmed only by a reading from outside the window, so a camera unplugged or offline from before the window closed until the next evening could record that evening's settling as a wake clip (a wasted clip, never an alert). The one-minute sweep now disarms a camera that is no longer in its window, turned off, or whose child stopped tracking sleep. Known limit: that happens up to about 6 minutes after the window closes (its 5-minute margin plus one sweep), and a silence inside the window still leaves the watcher armed, on purpose, so a wake after a reconnect is recorded. See "An armed watcher stays armed through a silence" in [KNOWN-ISSUES.md](KNOWN-ISSUES.md).
- **A camera that lists a profile without video no longer loses its Low-quality stream option (#824).** When a separate video profile is available, Nightlight now uses it for that option. Found in tests; not seen on a real camera.

## [0.42.1] - 2026-10-21

### Changed

- **Recording setup now calls out the external folder's write permission (#567).** The folder must be writable by the app's PUID/PGID or clip recording is disabled; the setup notes link to the fix.

### Fixed

- **The sleep detail settings switch can retry a failed view change, and keeps keyboard focus when a saved camera is gone (#813).** If the new view cannot load, the previous night remains visible and pressing the same settings button retries. Switching away from a deleted camera no longer replaces the focused button.
- **Startup failures are caught from the first background task (#555 item 7).** Nightlight now installs its crash backstop before starting MediaMTX and other background jobs. A failure before the web server listens still stops startup so Docker can restart the container; after it listens, the backstop logs an unexpected background failure and keeps the monitor running.
- **A camera removed or turned off while its new address is being checked no longer gets a stream path registered by the pending save (#793 item 2).** Removing it now returns "Camera not found" from that save; turning it off still saves the new address for the next time it is turned on. Known limit: a narrow window remains (milliseconds, not measured): a remove or turn-off that has already taken the stream path down but not yet recorded the change at the moment the address check finishes, or that starts while MediaMTX is answering the path update, can still race with that update.
- **Camera tiles can be reordered with a keyboard (#381).** Focus a tile's Reorder handle, press Space or Enter, use the arrow keys to move it, and press Space or Enter to place it. Escape cancels. A screen reader is given the camera's name and its position among the tiles shown. A move refused by the server still puts the tiles back and shows why. Checked in automated tests, not yet with a real screen reader or browser.
- **A detector stop that is refused no longer delays the next real restart (#585).** When the detector watchdog asks to stop a stalled motion or sound detector and the stop is refused (the detector is already being stopped, is on its way back to the Low stream, or there is nothing to signal), that try no longer counts as an attempt. Before, each refusal doubled the wait before the next try, up to 30 minutes before the first real restart, and on a motion detector the try after a refusal also asked for a stream restart (which briefly interrupts live view when the detector reads the main stream) although no detector had been restarted. A refusal now waits a shorter backoff of its own (1, 2 and 4 minutes, then every 5) and never asks for a stream restart by itself; a crash loop after a refusal is still escalated to a stream restart. Known limit: on a motion detector that has already had an attempt, the stream restart is asked for in the same step as the stop, so a refusal there still counts as an attempt, as before. See "A detector was restarted" in [KNOWN-ISSUES.md](KNOWN-ISSUES.md).

## [0.42.0] - 2026-10-21

### Added

- **Recompute can use the settings a night was saved with (#361).** When a night's camera, timezone or sleep window has changed since it was saved (for example its camera was turned off, moved to another child or is no longer the main camera), an admin's **Recompute this night** now offers **Use the settings this night was saved with**, and says what changed. It is off each time the dialog opens, so by default Recompute works the night out with today's settings, as before. Ticked, the dialog previews the night worked out with the saved camera, timezone and window (still with today's detection rules) beside the saved summary, and saves that. It is also offered on a night that now reads "no data" or "no clear sleep", where it is the only choice (before, Recompute did not appear on those nights at all). A night saved before nights recorded their settings shows the option greyed out with the reason; a night whose saved camera has been deleted cannot be re-scored this way and nothing is saved. Known limit: for about 3 hours after its window closes the nightly update re-saves last night with today's settings, which can replace such a save. API: `context=stored|current` and `raw=1` on `GET /api/children/:id/sleep/:date` (also with `store=1`), `expect_context`, the new reasons `no_stored_context` (400), `stored_camera_missing` and `context_changed` (409), and `contexts` on `?stored=1`; nothing changes for a request without them. See "Using the settings a night was saved with" in [docs/sleep-tracking.md](docs/sleep-tracking.md#using-the-settings-a-night-was-saved-with).

### Changed

- **The morning review uses the same settings as the sleep detail page (#361).** For a finished night whose camera, timezone or sleep window has changed since it was saved, "Was this night right?" worked the night out with today's settings, so it could start from other times than the detail page and the child's card, and its recorded events came from today's cameras and today's timezone. It now uses the settings the night was saved with, as the detail page does: the times, the recorded events (noon to noon in the saved timezone, including the saved camera's even if it has since been turned off) and the **Before bedtime** group. A camera that has since moved to another child, or been deleted, shows no events. If the night's settings change while the review is open, saving is refused with a message to reload, and nothing is saved ("No one was in the bed" is not affected); a review page opened before this update, and a night saved before nights recorded their settings, are not checked this way. Times are still shown and typed in today's timezone. API: an added `settings: { key, tz }` on `GET /api/children/:id/review/:date`, and `settings_key` on the `PUT` (`409` with `reason: "settings_changed"`). See "A night whose settings have changed" in [docs/sleep-tracking.md](docs/sleep-tracking.md#a-night-whose-settings-have-changed).
- **The sleep detail page shows a finished night with the settings it was saved with (#361).** It used to work every night out with today's camera, timezone and sleep window, so after a camera was turned off, moved to another child or replaced as the main camera, the tiles were rearranged, or the window or timezone was changed, a finished night's page could show other numbers than the child's card, or "no data". Now a finished night whose saved settings differ from today's is worked out with the saved ones, a line above it says so ("Worked out with the settings this night was saved with (…), using today's detection rules"), and **Show with today's settings** switches that night to today's and back (not remembered: another night, a reload or a Recompute save goes back). A night still in progress under today's sleep window (even when the window it was saved with has already ended), a night saved before nights recorded their settings, and a night whose saved settings match today's are shown exactly as before, and sleep tracking turned off shows no line. Still today's either way: the detection rules (a night first worked out under earlier rules says its numbers can differ from the card), room temperature, alerts and wake clips. Known limits: a night saved before you set your timezone keeps the UTC window, a night from a deleted camera shows that the camera no longer exists, and a night saved with no camera on stays "no data" (for these, **Show with today's settings**, or a Recompute with today's settings); a night whose data has aged out shows "no data" either way. The Recompute dialog still compares against today's settings when the page shows the saved ones, and after a save the page shows the numbers just saved. API: `context=auto` on `GET /api/children/:id/sleep/:date` (reads only; `400` with `store=1` for an admin), and an added `scoring_view` key on such a night's answer; a request without `context` is unchanged otherwise. See "Finished nights use the settings they were saved with" in [docs/sleep-tracking.md](docs/sleep-tracking.md#finished-nights-use-the-settings-they-were-saved-with).
- **Each stored night now records which camera, timezone, window and scoring version produced it (#361, first step).** A saved night kept its times and minutes but not what they were worked out from, so a later recompute silently used today's camera and settings. Every save of a night now also writes a small `scoring_context` record: the id of the camera it was scored from (never its name, address or password), the timezone, the sleep window actually used, and a scoring-rules version. By itself it changes no number and nothing on screen; the API's saved-night answers (`GET /api/children/:id/sleep`, `GET /api/children/:id/sleep/:date?stored=1`, and `/sleep/live` when it shows last night's saved row) gain one string field, `scoring_context`. Nights saved before this have none (`null`): there is no automatic backfill, and a legacy row stays NULL until it is next successfully re-stored (for example by the morning update while it is still last night, or an admin Recompute). Its first use is the Recompute option listed under Added. The second step is groundwork: the sleep calculation can now be handed a stored record and work the night out with the camera, timezone and window it names (still with today's detection rules), and only that Recompute option calls it that way. See `docs/architecture.md`, "Data layer".
- **Caregivers can rearrange the camera tiles on the live grid again, except a move that would change which camera a child's sleep is measured from (#675).** Since 0.36.0 only an admin could drag the tiles, because the tile order also decides which camera a child set to **Automatic** (the default) is measured from and which camera their nightly timelapse uses. Now anyone signed in can drag them, and a caregiver's move is refused only when it would change that camera for a child whose sleep tracking is on: the tiles go back to where they were, a message above the grid says why, and nothing is saved. **On a child set to Automatic with two or more turned-on cameras, a caregiver cannot put another of that child's turned-on cameras ahead of the one measuring now, until an admin picks a main camera for them** (**Camera used for this child's sleep**, in the child's settings; it has to be a camera that is turned on); in a home with one child and two cameras, both theirs and both on, that means no tile can be moved at all until then. Once a main camera that is on is picked, the tiles can be rearranged freely. An admin's moves are never refused. Each caregiver reorder, saved or refused, adds one line to the server log naming the account and child by id, not by name. A reorder request that lists more cameras than exist is now refused for everyone (this also catches a page that has not yet noticed a camera was deleted; its next refresh, within about 15 seconds, puts it right). Known limits: a caregiver can freely place a camera that is not measuring a tracked child right now (one that belongs to no child, is turned off, belongs to a child whose tracking is off, or is not first), and a later admin action (assigning, turning on or off, or deleting a camera, setting a child back to Automatic, turning tracking on) then picks from that order; and a move that fails for any other reason (no connection, a server error) is still not reported on screen, and the grid returns to the saved order within about 15 seconds. See [docs/caregivers.md](docs/caregivers.md#rearranging-the-live-grid) and "One camera does the measuring" in [docs/sleep-tracking.md](docs/sleep-tracking.md#one-camera-does-the-measuring).

### Fixed

- **More settings pages keep what you typed when the app reloads or you leave and come back (#377).** The child form, the camera form and Recording already did; now Settings → General and MQTT, the Gotify, ntfy and Pushover notification pages, and the add/edit caregiver screen do too. After the app comes back from the background (it reloads itself after 15 seconds away) or after a visit to another screen, your edits are back with an "Unsaved changes restored" line and a **Discard changes** button. The draft is kept on that device only, for 6 hours, and is removed by a successful Save, Discard, signing out or closing the tab. **Passwords, tokens and keys are never kept**, so type them again. Three things are also deliberately not kept: the ntfy topic (it is what keeps a public alert feed private), the MQTT certificate text, and any address that has a username and password written into it. The General page also no longer loses edits when the app refreshes its settings in the background while you are typing (it used to overwrite them). Not covered, and still lose edits on a reload: the Firebase page, the Account name form and the detection settings (which save themselves). Leaving a form with a prompt to discard changes is not part of this change (#377 stays open for it).
- **The page behind an open dialog no longer scrolls (#376).** With a dialog open (Remove camera, the two-factor steps, a clip player), scrolling or swiping outside it used to move the page underneath, which on a phone could carry the dialog's own content out of view. The page now stays where it is while any dialog is open, including one opened on top of another and one that replaces the last, and is released when the last one closes. On a desktop browser the page keeps its width (the space of the vanished scrollbar is held). Checked only in the automated tests, which cover when the page is locked, not the scrolling itself; an iPhone's Safari can still bounce the page slightly behind a dialog. This was the last open item of #376 (focus handling shipped in 0.41.0).
- **A camera disabled while its settings were being saved no longer gets its low-quality stream started.** Saving a camera that uses ONVIF can wait up to about 25 seconds while the camera is probed. If someone disabled the camera in that window, the save still started its low-quality stream, because it checked whether the camera was disabled before the wait. It now checks after the save, so a disabled camera stays fully stopped (and a camera whose enabling finished in that window gets the saved low-quality stream applied).
- **Four statements in the documentation were checked against the code and corrected.** The remote-access page said a TURN relay would not change the media path and that both viewing modes work once the proxy and `PUBLIC_HOST` are set up; it now says Nightlight does not support TURN, that the one UDP port forward is required for Low latency in this setup, and that Compatibility needs only the proxy. The mobile page now says only delivery through the Nightlight app (Firebase) is Android-only, while Pushover and ntfy alerts also reach an iPhone. The sleep-tracking page now names the release (0.35.0) behind its "before this version" notes. Documentation only.

## [0.41.3] - 2026-10-20

### Changed

- **The README is now a short introduction, and the documentation is easier to find.** The old README is split into guides under `docs/` with nothing removed: installation (with the full quick-start notes), cameras (managing cameras, where to put them), networking (networking modes), troubleshooting, development, how it works, caregivers and `SESSION_TTL_DAYS`, the home screen and mobile apps, logs and timezones (in `docs/operations.md`), sleep tracking and its known limits, and the reverse proxy and remote-access settings (`TRUST_PROXY`, `STUN_SERVERS`, `CLOUDFLARE_ANALYTICS`). The installation, networking and cameras guides were then edited into single, shorter pages, keeping every default, number and warning. There is a documentation hub (`docs/README.md`) and a page on how we write docs (`docs/writing-guidelines.md`). Links elsewhere point at the new homes. No setting or behaviour changed.

### Fixed

- **More reliable tests for recording refreshes, unavailable streams, unsaved drafts and the trusted-proxy default (#736 #737 #738 #753).** The MediaMTX config renderer now keeps the input file's line ending, which matters when running from a Windows checkout (#740); the Docker image is unchanged. The slow-request recording test (#736) was intermittent in CI and still failed there after a first rewrite; it now answers by URL and request count and passes at 0, 10 and 40 ms locally. The future-clock test job also failed on the remove-a-child and remove-a-camera tests, because they stored the text 'now' as a time and the clock-shifting tool rewrote it; they now store a real timestamp. Both are test-only changes.
- **A slow camera edit no longer undoes another saved camera change (#787).** If an ONVIF check is still running while another edit changes the address or another field, the waiting save now keeps those newer values while saving its own changes, including a changed or removed sub-stream path when the waiting form re-sends the old path. A camera deleted during the check or stream restart now answers “Camera not found” instead of a server error. Known limits: if a request sends a field's old value again, it is treated as unchanged and keeps a newer value saved meanwhile; because the merge is per column, talk or ONVIF username and password can come from different overlapping saves when one save leaves a password blank. A field this request actually changes wins when its save finishes.
- **A stuck nightly timelapse no longer waits forever (#781).** If assembly stops making progress for 2 minutes plus 1 second per 2 MB written, Nightlight stops it, marks the night failed and keeps its sampled frames and any partial video on disk; nothing sweeps them, so repeated failures use space until the child is removed. A thumbnail that hangs is given up on after 2 minutes; the video stays ready without one. The limits are unmeasured guesses, recorded for calibration in a `[timelapse] assemble` log line. A slow assembly that keeps progressing is allowed to finish. There is no automatic retry or retry button for a failed night, and a process that keeps reporting progress forever is not stopped by this rule. See `docs/recording.md`.

## [0.41.2] - 2026-10-19

### Fixed

- **After turning on two-factor, keyboard focus no longer drops to the top of the page (#768).** Closing the backup-codes dialog now puts focus back on the Two-factor card (on its **Turn off two-factor** button), instead of leaving it on nothing so the next Tab starts from the top of the page. The same goes for any dialog that is opened from inside another one that closes as it opens: focus goes back to whatever opened the first dialog, and if that button has since been replaced, to the first control in the place where it was. Nothing changes for a dialog opened and closed on its own, or one whose opener is still on the page. Known limit: if nothing from where the dialog was opened is left on the page, focus is still left to the browser. This is keyboard and screen-reader behaviour only; it has been checked in tests, not with a real screen reader.
- **A clip whose cutting gets stuck is now given up on instead of being waited for forever (#773).** Every clip (an on-demand recording, a detection clip, a wake clip) is cut by an FFmpeg process that Nightlight waited for with no time limit. One that never finished kept that camera's buffer from discarding anything newer than the clip's start (so it grew, by about 10 MB a minute at 1.4 Mbit/s), kept a buffer nobody wanted any more running, took one of the two clip-cutting slots, turned every later detection on that camera into "already capturing" with no clip of its own, and left the **Stop** button waiting. Nightlight now stops a cut once its progress (frames, time and bytes written) has not moved for **2 minutes plus 1 second for every 2 MB it has already written** (a little over 2 minutes for a detection or wake clip at 1.4 Mbit/s, about 8 minutes 40 seconds for a 10-minute recording from a 4K camera), and gives the two quick steps after it (reading the finished clip, taking its thumbnail) **2 minutes** each. A cut that keeps making progress is never stopped, however slow. The clip is then marked failed and the camera's buffer goes back to discarding old footage. Also fixed: a cut that failed left its half-written video on disk, a cut whose last step failed left the whole video and thumbnail, and a thumbnail that failed part-way could be kept as the clip's picture; all three are now deleted, and nothing else in the folder is touched. And a clip that was cut correctly could be marked failed when the step that reads it back ended before all of its answer had been read (found by review, not seen reported); Nightlight now waits for the whole answer. No setting. Known limits: the numbers are generous guesses, not timed on any server; a cut that keeps reporting progress and never ends is never stopped; how FFmpeg reports progress has changed between FFmpeg versions, and the image installs whichever version its base image ships. One log line per cut, beginning `[clip] cut`, records how long it took and the longest it went without progress, so the numbers can be checked. See `docs/recording.md`, "A clip whose cutting gets stuck is given up on".
- **Two restarts of one camera at the same moment can no longer leave a second, hidden FFmpeg running (#478).** The watchdogs, the 5-minute check, **Restart stream**, switching a camera on and an edit with a new address all restart a camera's stream, and two of them overlapping could both launch FFmpeg: the second replaced the first in Nightlight's bookkeeping while the first kept running unseen, and two publishers on one stream knock each other off it. Found by reading the code; it was never seen happening. A camera's restarts now run one after another, each with its own settings (an edit with a new address is never merged into another restart, see the narrower stale-row limit under #780 below), while different cameras still never wait for each other. Pressing **Restart stream** repeatedly queues one restart, not one per press. Switching a camera off, deleting it or stopping Nightlight while its stream is starting now also stops that start (it used to finish and leave the switched-off camera streaming), and logs `start abandoned …` at INFO. A start that follows a stop of the same camera (switching it off and straight back on) waits for the old FFmpeg to exit, for at most 3 s, after which the old one is force-killed; it is then gone within a moment, not instantly, and one that cannot be killed at all is not waited for. Stopping Nightlight also waits for such a stop. No setting. Known cost: an edit with a new address that arrives while the same camera is already restarting waits for that restart first; with MediaMTX not answering at all this can take about 70 s before the page answers. Known limit, narrowed by #780: a restart that read the old row before the edit saved it can still queue after the edit and run last with the old address until another restart. Also fixed: the audio-codec check run before each start now gives up at its 9 s limit even if the check's own process never ends. See `docs/architecture.md`, "One start at a time per camera".
- **Changing a camera address now saves it before restarting its stream (#780).** A watchdog or manual restart that reads the camera after the save now sees the new address. If the save fails after the stream address was checked, including a stale child assignment answered with 409, the running stream stays on its old address; previously it could switch to the new address while the old address stayed saved. The preliminary MediaMTX path update can still briefly interrupt the publisher even if a later 409 stops the save. A MediaMTX path update that fails still answers 502 and saves nothing. A camera switched off or deleted during the ONVIF re-probe is not restarted by that edit. The probe usually finishes in under 1 s, but a hanging camera can delay the restart by about 25 s. If starting the transcoder rejects, the request answers 500 after saving the whole edited row and skips the sub-stream, detector, clip-ring and MQTT subscription steps; a changed MQTT topic is not subscribed until the MQTT client reconnects. Reconcile and the watchdogs can retry the stream from the saved row. A disabled camera still only saves the address, and an unchanged address still does not restart. No setting. Known limit: a watchdog or reconcile pass that read the old row before the save can still queue its start after the edit and leave the old address running. The window is that reader's own wait: MediaMTX status can take 5 s, and the audio watchdog can also spend 6 s probing audio; it remains open for several seconds in a stalled case (not measured). Fully closing it needs the transcoder to re-read the address when its queued start runs. See `docs/architecture.md`, One start at a time per camera.
- **A stray `%` in a camera's alert image login no longer drops detection alerts (#743).** Malformed escapes in a snapshot URL's user name or password are used as typed, and an unexpected snapshot failure falls back to the stream frame so the alert can still send. The same rule keeps malformed escapes from hiding RTSP login fields or disabling two-way audio. Known limit: percent-encode special characters that would otherwise change the URL's structure; Digest authentication for HTTP snapshots is still unsupported.
- **The first camera tile on a slow link now more reliably gets the configured STUN list (#739).** The browser starts fetching the list at sign-in, so a tile opened after the answer arrives uses it without a second request. If a tile appears before the answer arrives and its 1-second lookup expires, that attempt still connects with no STUN (host candidates only); it never substitutes Google's server for a missing answer.

### Security

- **The two-factor confirmation counter no longer keys on a hash of the pending secret (#777).** Behaviour is unchanged (10 wrong codes against one set-up cancel it; a continued set-up keeps its count; a start over begins again at 0; see `docs/mfa.md`). The count is kept in memory next to the pending secret itself, which the account row and every request already held, instead of next to a short SHA-256 of it, which code scanning reported as password hashing. No setting.

## [0.41.1] - 2026-10-19

### Fixed

- **Saving a camera, a rename included, no longer empties its recording buffer (#490).** Every camera save stopped and restarted the camera's rolling buffer, which deleted the footage in it and dropped what was holding it: an on-demand recording in progress lost its clip, a detection clip or a wake clip being cut could fail, and the next clip had no pre-roll. A save now leaves a running buffer as it is (resized to the current settings), starts it if the camera should be buffering and is not, and, when the save makes it unneeded (for example the camera is unassigned from its child), stops it only once nothing on that camera is still using it, the same rule a Recording-settings save already follows. An address change still restarts the camera's stream, which can leave a short gap in the buffer, but no longer empties it. No setting. Given up: any camera save also restarted a buffer that had stalled; switching the camera off and on, or restarting Nightlight, still does. See `docs/recording.md`, "Changing these settings does not restart buffering".
- **A wake clip that is still being cut keeps its footage when the wake-up's tracking ends first (#471).** The clip's footage was kept only by the wake-up's own hold on the buffer, which went as soon as the wake-up ended for any reason: a quiet gap, the sleep window closing, sleep tracking switched off, the camera unassigned, or the server's clock jumping (backwards, or far forward, when a new wake-up took over the hold). That mattered only while the clip was still being cut, a few seconds for a short clip and longer for a long one on a slow server (not measured); the buffer could then discard the footage and the clip failed. Each clip being cut now holds its footage itself until it is saved or fails, whatever happened to the wake-up meanwhile. Known limit, shared by every kind of clip: cutting has no time limit, so a clip-cutting FFmpeg process that never finishes keeps that camera's buffer from discarding anything newer than that clip's start, and keeps an unneeded buffer running, until it ends, the camera is switched off or removed, or Nightlight restarts (`docs/recording.md`).

### Security

- **Rate-limiting the two-factor confirmation route.** Confirming a new two-factor set-up (**Turn on**, `POST /api/auth/me/mfa/enable`) takes a signed-in session but not the password, so it now limits wrong codes, like the other confirmation routes; a device without the password gets at most 10 guesses at any one key. **10 wrong codes against one pending set-up cancel it** (HTTP 400 "Too many wrong codes, so this set-up was cancelled…"; **Continue set-up** or **Start over**, both of which ask for the password, then make a new key), and an account allows **30 wrong codes per 15 minutes** from any number of addresses (HTTP 429 after that, even for the right code), which bounds the guesses across set-ups started again. Changing the password (yourself, or by an admin) empties that count at once; it does not touch the sign-in second step's limit. Only wrong codes count: a correct code, "Start setup first." and "Two-factor is already on." spend nothing, and continuing a set-up (the same key) does not start the count again. Unlike set-up, turning two-factor off and changing the password, this route has no per-address limit, and its per-account count is separate from the sign-in second step's. Both numbers are fixed (no settings) and are judgements, not measurements. Known limits: a device signed in to the account without the password can still cancel a pending set-up each time it is started again, and across those start-overs use up the 30, after which the right code is refused for the rest of the 15 minutes (nothing else is blocked). Change the password, then set up again; signing that device out alone does not empty the count. 30 confirmations in progress at the same moment can briefly refuse a right code that arrives among them. The counts are in memory, so a restart resets them, and an admin two-factor reset empties them. See `docs/mfa.md`.

## [0.41.0] - 2026-10-18

### Added

- **The MQTT connection can now use TLS (`mqtts://`) (#537).** Until now Nightlight always connected to the broker in plain text, so the username, password and every reading crossed your network readable. **Settings → MQTT** has a new **Use TLS** switch, an optional **CA certificate** box (PEM text: the certificate of the authority that signed the broker's certificate, or, for a self-signed broker only, the broker's own certificate) and **Verify the broker's certificate**, which is on by default. TLS is off by default, so an upgrade keeps connecting exactly as before, and a save that does not mention the two switches keeps them as stored. A certificate that is not trusted, has expired, or does not match the host is no longer a silent red badge: the page says why under the form (new `error`, `error_code` and `tls` fields on `GET /api/settings/mqtt/status`, which only add to what it returned), including when the CA you added did not sign the broker's certificate, and when a CA certificate or broker host already stored cannot be used. Text that is not a certificate, and above all a private key, is refused with a message next to the box; the CA text is sent only while **Use TLS** is on (the box is hidden otherwise, and a save then keeps the stored certificate); the certificate text is never logged, and the password is handled as before. A failed TLS attempt is logged once (it was logged twice). Also fixed: a refused broker host no longer repeats what was typed in the message or the log, so a pasted `mqtt://user:password@broker` does not send the password back; the message names the first character that is not allowed instead. Not changed: who may publish to a topic is still the broker's access rules. Verified against local test servers, not against a real broker such as Mosquitto.
- **Changing "Keep clips for" or "Storage cap" now asks first when the save would delete saved clips (#395).** Until now pressing Save deleted every alert clip outside the new limits straight away, with nothing on screen saying so. The Recording settings now check what the save would delete, using the same queries the cleanup itself uses, and show a **Delete saved clips?** box with how many clips will go, about how much space they use and the date of the oldest; nothing is saved until you press **Save and delete clips**. The question depends on what would be deleted, not on the direction of the change: raising one limit can still delete clips when storage is already over the other, and a change that deletes nothing saves as before. With clip storage unavailable the box says nothing is deleted until it returns, with no count; if the check fails you are still asked, without a number. The two fields now accept whole numbers only (no `1e2`, no decimals) within their range and refuse anything else on the page, and a save sends a limit only if you changed it, so a settings page left open in an old tab can no longer re-send a stale limit and trigger a cleanup. Wake clips are not part of this: their retention is applied by its own schedule. New admin-only read `GET /api/settings/clip-retention-preview` (counts, bytes and one date; it changes no clips or settings).
- **Each child now has two sleep report switches: send the nightly report or not, and show the child's name or say "a child" (#397, #398).** Until now every tracked child's nightly sleep report went to every notification service that was turned on, with the child's name in the title and the text, and nothing in the app could change that. On the child's page, under **Track sleep**, an admin can now switch **Send this child's sleep report** off, or keep it and switch **Show this child's name in the report** off, in which case the title reads "Sleep report — a child" and the text starts "A child:" on Firebase push, Pushover, ntfy and Gotify alike. Both are on by default, so an upgrade changes nothing; caregivers see them greyed out. A child whose report is off is also no longer marked as already told, so switching it back on does not make its next message read "updated"; it does not send the night that was skipped either (the next night's report is the first to go out). `GET /api/children`, `POST /api/children` and `PUT /api/children/:id` gain `sleep_report_enabled` and `sleep_report_show_name` (0/1; only `true`, `false`, `1` or `0` are accepted, anything else is a 400); changing them is admin-only. The name switch is greyed out on the page while the report is off, but the API accepts either combination. A hidden name is left out of notifications, not out of the server's own log: a few error lines still name the child. The old global `sleep_report_alert_enabled` setting, which no screen ever showed, is no longer read; its value is copied into each existing child once. Downgrading to an older version brings back the old behaviour: every child's report is sent again, with the name.

### Changed

- **Routine dependency updates, no behaviour change intended.** Backend: `express-rate-limit` 8.7.0 → 8.7.1, `uuid` 14.0.2 → 14.0.3. Web app: `react-router-dom` 7.18.3 → 7.18.4, `lucide-react` 1.47.0 → 1.56.0. Test and CI tooling (not part of the image): `vitest` 5.0.2 → 5.0.4, `jsdom` 30.1.1 → 30.1.2, `@playwright/test` 1.63.0 → 1.64.0, and the mutation workflow's `actions/upload-artifact` v4 → v7 and `actions/download-artifact` v4 → v8. `express` 5 and `react-dom` 19 are deliberately not part of this.
- **Developer tooling and CI (not part of the image): the backend suite now runs once in CI, 35 low-value mutation entries are pruned, and three implementation-detail tests are replaced (#754).** The `unit` job runs `npm run test:core` (the whole suite with the same 95/90/80 coverage thresholds and include list) and the separate `core-coverage` job is gone; the BusyBox entrypoint steps are unchanged. The mutation catalogue no longer has to stay above a minimum size and the pruned entries are listed in `docs/mutation-testing.md`. The CSS-text tests for touch targets and review-field spacing are replaced by rendered measurements in `e2e/playwright`, the documentation test now checks the derived threshold and the headings rather than whole sentences, and `planning/deploy-runbook.md` §1.6 adds a real-device check for releases that touch streaming.
- **Developer tooling (not part of the image): `scripts/use-node.sh` puts the Node major from `.nvmrc` on PATH in a sandbox that came with an older Node (#751).** The cloud builders ship Node 22, where the backend suite fails in ways that look unrelated to a change; `nightlight/CLAUDE.md` now tells a session to source the script first. It uses nvm, fnm or volta if present, otherwise downloads the release from nodejs.org and checks its SHA-256. Not yet run on a Linux sandbox.
- **The "Sleep & room temperature" card no longer gives a verdict until the cooler and the warmer group each have at least 10 nights (#365).** The nights are split at the median temperature, and a group could be a single night: four nights at 20°C and one at 22°C with more wake-ups was reported as "warmer nights tend to mean more wake-ups". Until both groups have 10 the card now says "Not enough nights yet" with how many it has of each, and shows no verdict and no cooler/warmer averages. The 10 is fixed (no setting, range not applicable) and is a judgement, not a measurement; it counts nights only, so it is not tied to any home, climate or timezone. Nights at exactly the median temperature are in neither group, so the least that can qualify is 21 tracked nights; on the 30-night look-back, a child with fewer than about 21 nights with a temperature will see this message. The look-back is fixed: the card always reads the child's 30 most recent tracked nights with a temperature, and there is no setting for it. Once both groups reach 10 the verdict, correlation and averages are computed exactly as before. The insights response gains `min_group_nights` and a new `verdict` value, `not_enough_nights`; nothing is removed, and the correlation and group figures are still returned. A room whose temperature varies by less than 1°C across those nights still reports "barely changed", not "not enough nights": that says nothing about sleep, only that the room did not change enough to compare, and a room that steady leaves one or both groups short or empty. Known limit: each night's average temperature is rounded to 0.1°C and every night equal to the median joins neither group, so in a very steady room where many nights share the median value one group can stay under 10, and the card keeps saying "Not enough nights yet", for as long as the room stays that steady. Known limit of the update itself: a page opened before the update and still open after it does not know `not_enough_nights`, so until it reloads it shows "No clear link" and, when both groups have nights, their averages, as it always did (never the withheld verdict); the app reloads itself when it comes back after more than 15 seconds in the background, unless background audio in the mobile app kept it running. Known limit, unchanged by this: the card still uses the detector's stored figures, not corrected ones, and does not adjust for the length of each night; the other points in the issue are not part of this change.
- **Correcting a night the app called "no one in the bed" now turns it into a slept night (#355).** Until now such a night stayed "no one in the bed" whatever times you gave it, and the sleep detail page offered **Was this night right?** on it only once it was already corrected, while the morning card never asks about it, so there was no way into its review from the app. The detail page now has that button on every finished "no one in the bed" night, and with both an asleep and a wake-up time given, the child's card (marked **You corrected this**) and the sleep detail page show it as a normal night: asleep is your span as you gave it, wake-ups 0, awake 0, longest stretch equal to the asleep total, and no minute-by-minute timeline (none was recorded). Known limit: minutes with no video are not subtracted on such a night (the app found no sleep of its own to count them against), so if the cameras missed minutes inside the span you entered, they are counted as slept; on a night the app scored itself they are still subtracted. Only a correction of an "empty" night changes; nights the app scores itself are computed exactly as before; answering **No one was in the bed** still wins and stays unscored; a one-sided or In-bed-only correction (the night still shows no times, and is still locked), a wake-up not after the asleep time, a night still in progress, and "no data" and "no sleep" nights stay as they were; a corrected night is still locked and never re-scored. Only the card and the detail page change: the saved summary is not rewritten (so removing your correction brings back "no one in the bed"), and everything built from it does not include the correction: the morning report and push still say "no one in the bed", even when you corrected the night before they were sent, and the sleep ↔ temperature averages leave the night out. No setting. See [the README](README.md).

### Fixed

- **Setting up two-factor on a phone no longer breaks when you come back from the authenticator app (#765).** The page reloaded itself on return and set-up started again with a new key, so the entry you had just added never matched. Now the page does not reload while the set-up dialog is open, and after a reload the card offers **Continue set-up** (the same QR and key; the response adds `resumed: true`; the status response adds `setup_pending`, never the key; if the set-up was discarded meanwhile, the panel says it is showing a new key) and **Start over** (a new key, `restart: true`). **Every set-up now asks for your account password first: Set up two-factor, Continue set-up and Start over.** Otherwise any device signed in to the account, such as a borrowed phone, could read a pending key, or plant one it knows for your next Continue to show, and later make valid codes. A wrong password answers 400 `Password is incorrect` beside the field without signing you out, and set-up counts against the same limit as changing your password or turning two-factor off. Behaviour change for API clients: `POST /api/auth/me/mfa/setup` now needs `password` in the body, and without it answers 400 where it used to start a set-up. Changing your password, or an admin setting a new one, now discards an unfinished set-up (never two-factor that is on), and a set-up left unfinished by a version before 0.26.0 is replaced by a new, stronger key rather than continued. If the set-up changes on another device while it is being prepared (including a second set-up started at the same moment), you get an error instead of a key that no longer works, and a key that is already on is never replaced. On a touch screen in the browser, **Open in your authenticator app** opens the key directly; it is not shown in the app. The console reset script's `--all` now also clears an unfinished set-up. Unchanged: confirming still needs a code for the stored key, and two-factor that is already on cannot be set up again. Known limit: not tried on a real phone with a real authenticator; a pending key has no expiry. See `docs/mfa.md`.
- **Typing the wrong current password when changing your password, or the wrong password when turning off two-factor, no longer signs you out (#697).** The server answered 401, which the web app reads as "this sign-in is over", so a typo cleared your session and showed the sign-in form. It now answers 400 with the same message, shown next to the field, and you stay signed in. Only the status code changed; the response body, rate limits and sessions are as before.
- **Signing in no longer freezes the whole server for a moment (#548).** Checking a password blocked the server for about 80 ms (a second or more for a backup code), during which camera and sound detection, live video and every other request waited, and anyone able to send sign-in attempts could keep it busy. Passwords are now checked in a separate worker thread; the hashes, the cost setting, the "Incorrect username or password" and "Incorrect code" texts, the status codes and the response bodies are unchanged, apart from the overlapping requests described below. (bcryptjs's own async calls were tried first and do not help: they only yield after 100 ms of work.) Because a request can now be overtaken while its password is being checked, the routes re-check what changed meanwhile: a sign-in decides from the account as it is when the check finishes (a password reset, or two-factor switched on, during the check is honoured); a password change, turning two-factor on or off, or an admin creating or editing an account answers 401 and changes nothing if that device was signed out during the check; turning two-factor on fails with "Start setup first." if a new set-up replaced the secret during it, and a second simultaneous attempt is refused at once with the usual "Two-factor is already on."; an admin who is demoted while their own create or edit of an account is being checked gets 403 and changes nothing; and a password change that loses to a simultaneous one from the same device answers 400 "Current password is incorrect", the same as a wrong password, without signing you out (from another device the winner signs the loser's session out, so the loser gets the usual 401).
- **Removing a child or a camera now deletes everything that belongs to it, and the Remove dialog says so (#540, #554).** Removing a child used to delete only their nights, recordings and timelapses, and removing a camera deleted only the camera, so bed transitions (and their snapshot photos, which a judged transition keeps forever), sleep reviews with their notes, activity history, alert clips and snapshots, camera events and sensor readings stayed on disk and in the database, and the snapshots stayed fetchable by id. Now a child's removal also deletes its reviews, the bed transitions and activity history recorded by its cameras (the cameras themselves stay, unassigned, and keep their alert clips and photos), and a camera's removal deletes its bed transitions, activity history, alerts with clips and snapshots, recordings, event log, sensor readings, clip folder and segment ring; the nights it recorded keep their saved summary, review notes and timelapse but lose their detail and review photos. Files are deleted before the rows that name them; a file that cannot be deleted stops the removal with the reason shown in the dialog (the server answers 409 with it), and the child or camera stays so you can retry. Removing is refused while one of the cameras is recording on demand ("stop the recording first"), and a clip or photo still being saved when its child or camera is removed deletes its own file when it finishes. Only files inside the data and clips folders are ever touched: if a folder inside the clips folder is a link to somewhere else, the removal is refused instead. Behaviour change: a camera's event log and temperature history no longer survive its removal, and a camera moved between children shares one history, so removing its current child clears it all (see `docs/recording.md`, "Removing a child or a camera").
- **An address for a camera or a detection screen that does not exist now says "Page not found" instead of showing a blank or endlessly loading page (#379).** `/cameras/<id>/<anything but motion, sound or schedule>` used to open an empty settings screen, and `/cameras/<unknown id>` (with or without a screen name) stayed on "Loading…" for ever. Both now show the same **Page not found** screen as any other bad address, with its **Go to Live** button. This is decided only after the camera list has loaded: while it is still loading the page says "Loading…", and if the list could not be loaded it says so with **Retry** instead of claiming the camera is missing.
- **After "Save anyway" adds a camera, its page no longer says "Couldn't reach the camera stream" (#496).** The page is the same one before and after the camera exists, so the warning from the first attempt stayed on screen, with **Retry save** where **Save changes** belongs, straight after a successful save. A successful save now clears it. Nothing changes when you edit an existing camera.
- **Dialogs now work from the keyboard and with a screen reader (#376).** Opening a dialog moves focus into it, Tab and Shift+Tab stay inside it, Escape closes it (except the one-time backup-codes dialog, which has no way out but its own button), the page behind it is switched off for the keyboard and screen readers while it is open, and closing it puts focus back on the button that opened it. The Live view that stays loaded behind other screens is also switched off for the keyboard and screen readers while you are elsewhere, so Tab no longer lands on buttons you cannot see; its video and background audio are unaffected. Nothing looks different. Not done: stopping the page behind a dialog from scrolling.

### Security

- **`proxy-addr` updated 2.0.7 → 2.0.8 (GHSA-jqcg-44mw-7w3h).** Not listed in `backend/package.json`; `express`'s own `~2.0.7` range admits the patch, so only the lockfile changes. One behaviour change for `TRUST_PROXY`: an IPv6 range is now compared with IPv4 peers only if it is an IPv4-mapped range of /96 or longer (such as `::ffff:a00:0/104`), which behaves like the IPv4 range it maps. Any other IPv6 range, such as `::/1`, no longer matches IPv4 peers, and a mapped-form range shorter than /96 (such as `::ffff:0:0/80`) now matches no peer. IPv4 ranges, the named ranges, hop counts and `true`/`false` are unchanged (README, `TRUST_PROXY`).
- **`@fastify/busboy` updated 3.2.0 → 3.2.3 (GHSA-xjh9-v7x6-24jw, GHSA-x8mw-p69m-v3mx, GHSA-gxm5-99cw-xjw9).** The multipart parser used by `firebase-admin`, whose `^3.0.0` range admits the patch; lockfile only.
- **`ip-address` updated 10.5.0 → 10.7.4 (GHSA-rpw4-54j3-4h4q, GHSA-2vr4-cq9g-pvrc, GHSA-j6r3-76f7-8jcv, GHSA-h3mg-xc3c-68pw).** The address parser used by `express-rate-limit` (`^10.2.0`) and by `socks` via `mqtt` (`^10.1.1`); both ranges admit the minor bump, so lockfile only.
- **Not fixed: `http-proxy-middleware` (GHSA-vfj7-8cjw-p6xm, via `micromatch` and `braces`).** No `braces` release carries the fix, and `http-proxy-middleware` 4.x depends on the same `micromatch`, so a major bump would not clear it.
- **ffmpeg, ffprobe and MediaMTX no longer inherit the server's environment (#553, part a).** A camera is untrusted input and these programs parse what it sends; they used to inherit everything the server was started with, including `JWT_SECRET` when you set it as an environment variable. Each now gets only `PATH`, `TZ`, `LANG` and `LC_ALL`, plus, for MediaMTX only, your own `MTX_*` overrides (`MTX_WEBRTCLOCALUDPADDRESS` and the like still work). `HOME`, `LIBVA_*`/`NVIDIA_*`, `HTTP_PROXY`/`HTTPS_PROXY`, `LD_LIBRARY_PATH` and MediaMTX's legacy `RTSP_*` overrides are no longer passed on; Nightlight documents none of them (MediaMTX still reads `RTSP_*`: use the `MTX_*` spelling), but if you added one yourself for hardware decoding, a proxy or a MediaMTX setting, it will stop having an effect (not tested on real hardware). **Not done:** the programs still run as the same user as the server, so one that a camera managed to take over could still read the server's own environment through the process table, and the database on disk. This narrows what they inherit; it is not a sandbox (part b of the issue, a separate user, was decided against). See [Child process environment](docs/architecture.md#child-process-environment-backendsrclibchildenvjs-553).
- **A two-factor code can no longer be used twice, and failed second-step attempts now add up per account (#550).** An authenticator code stayed valid for 60-90 seconds and could be used any number of times in that window; each code now works **once** for an account, and a repeat is refused with the same "Incorrect code" as a wrong one (a new nullable `mfa_last_step` column, added automatically; existing accounts are unaffected and the first code after upgrading works as usual). The second-step limit was per source address only; there is now also a limit per account of **30 failed attempts per 15 minutes** across all addresses, alongside the unchanged 20 per source and account and 100 per source. Only failures count, and only for a sign-in token the server issued, so a successful sign-in never spends it and a forged token cannot. That leaves a guesser with many addresses about 0.009% odds per 15 minutes, about 0.86% a day. **Known limit:** someone who holds the password can use up that budget from many addresses and block the second step, and can repeat it every 15 minutes for as long as they keep at it; changing the password ends it. An admin two-factor reset or a restart empties the budget at once (the console reset script cannot: it is a separate process), but against someone who has the password, reset two-factor only together with a password change, and change the password first: on its own a reset turns two-factor off and lets them sign in with the password alone. Not done: backup codes themselves are unchanged (still 8 hex characters, consumed on use; they now share the new per-account limit), and there are no passkeys in the app to touch. See [Replayed codes, and limits on guessing](docs/mfa.md#replayed-codes-and-limits-on-guessing-550).

## [0.40.0] - 2026-10-17

### Added

- **The full mutation catalogue now runs in CI, in 16 parallel shards, every week and on demand (never on a pull request).** `scripts/mutate.mjs` has a new `--shard=<i>/<n>` option (round-robin, applied after `--only`, and `--list` now honours both), and a new workflow, `.github/workflows/mutation.yml`, runs the shards, uploads each log and ends with a job that prints every surviving mutant and fails if one survived unexpectedly, a shard aborted or one never reported. It needs no secrets and can only read the repository. Contributor tooling only: nothing changes in the app. See [docs/mutation-testing.md](docs/mutation-testing.md) for how to run it and read the result; the first full run on GitHub's runners had not happened when this was written.
- **The Sound detection screen now shows whether sound readings are coming in, how loud the room has been, and what the detector deliberately cannot do (#371).** Under **Sensitivity** a new **Calibration** box says **Listening. Sound readings are coming in** once readings have been stored (and, if they have, the average and peak sound over the last 5 minutes in dB above the room's own level, next to the alert line for the current sensitivity), or **No sound readings yet** if none has arrived in the last 10 minutes (still learning for the first 5 seconds after a start or a change, no microphone, or the detector not running; it cannot tell which). It does not claim the room's level has been learned: a muted microphone stores zero-level readings without ever being calibrated, and shows as listening with levels of zero. It refreshes every 30 seconds. At the bottom, **What this detector can and can't do** lists the limits already documented in [docs/notifications.md](docs/notifications.md): it measures loudness and cannot tell crying from speech or a television, a room that is loud when the detector starts sets the starting level high, a steady noise is absorbed after about 45 seconds (about 5 minutes for a moderate one), sustained noise can be absorbed during the cooldown with no follow-up alert, and the learned level can restart from scratch. Nothing about detection, alerting or sleep tracking changed, there are no new settings, and no new server route: it reads the per-minute history the server already serves. The live ambient level itself is not shown, because no route serves it.
- **A camera's settings page now has a read-only "Recording and alerts" panel that shows what the camera is set up to alert on and record, and whether it is ready right now (#394).** *Set up* lists the motion source, sound alerts, the alert schedule with the app's timezone, any silence, whether alerts save a clip, whether wake clips are possible (the global option, a child assigned, and sleep tracking on) and whether the Record button is on. *Ready right now* lists whether each detector is running, whether alerts are firing, and whether the recording buffer is actually up; a feature that is switched on but has no buffer shows as "Waiting on the buffer" instead of looking fine. It changes no behaviour and adds no setting: a silence or the schedule still stops the alert and its clip, and the panel says so beside the rows. Admin only, like the page. New read-only route `GET /api/cameras/:id/recording-readiness` (admin only; booleans and fixed words only). Known limit: MQTT motion is decided by the camera, so its row says "Reported by the camera" rather than running or not.
- **A `STUN_SERVERS` setting decides which STUN servers Low latency (WebRTC) contacts (#558).** Until now Google's public STUN server was fixed in three places (the browser, the bundled MediaMTX and the security policy), so every live view told Google the viewer's public IP and when it connected, with no way to stop it. `STUN_SERVERS` takes a comma-separated list of `stun:host[:port]` URLs; **unset keeps Google's server exactly as before**, a **blank value uses no STUN server at all** (nothing then contacts Google), and an entry that is not a `stun:` URL is ignored with one warning (if none is valid, STUN is off). One setting now drives all three places. Watching on your home network never needs STUN; a viewer outside it, behind NAT, may. The README's "no cloud" note now says this accurately. `GET /api/about` gained a `stunServers` field, which the live view reads before it connects; if that does not answer within 1 second, that attempt connects with no STUN (never with Google's server) and the next attempt asks again. The Unraid template gained a **STUN Servers** field.
- **The image reports its own health, starts faster with a large data directory, and a few packaging gaps are closed (#567).** The image has a Docker `HEALTHCHECK` (`GET /api/health`, 2 minute start period), which only marks the container healthy or unhealthy and restarts nothing; the start-up script no longer re-owns the whole data directory on every start, only when the directory, the database or `.jwt_secret` has the wrong owner, which makes starts with many gigabytes of clips much faster (a wrong owner deeper in the tree is no longer repaired at start: see docs/operations.md); the Unraid template gained the missing **Trusted Proxy** (`TRUST_PROXY`) field; and a stray empty `package-lock.json` at the repository root was removed.

### Changed

- **Developer tooling (tests only, not part of the image): tests that could not fail now assert what happened, and the push providers, the detection alert and the camera snapshot fetch have tests of their own (#564).** The kick-a-revoked-live-view tests, the recordings media-route tests, the lone-surrogate redaction test, the unparseable-sleep-window test and the clip-sweep "nothing to do" test passed against a broken or deleted implementation; each now fails on it. Gotify, Pushover, the shared detection alert (`fireDetectionAlert`), `fetchHttpSnapshot` and `onvifMotionWanted` had no test file; they are now asserted on what was sent, against local servers and one intercepted host. Seventeen mutants for them are in the catalogue. No behaviour change. Not done, and why: see the pull request.
- **Developer tooling (tests only, not part of the image): checks that could be deleted without a test failing now have tests that fail (post-merge review of #701 and #702).** The STUN setting's and the photo type's "must start with" rules (with the start dropped, a STUN value could smuggle a new key into the media server's config, and an SVG carrying a PNG prefix later in its text was accepted as a photo), the camera snapshot timer covering a body that arrives one byte at a time, an edit of an enabled camera keeping its ONVIF motion cooldown, the birthday shape check (`+010000-01` passes JavaScript's date round trip), and the live view not remembering an `/about` answer that has no STUN list. Each has a mutant in `scripts/mutants.json`. No behaviour change.
- **The app now downloads much less before it shows the live view (#386).** The first download was one 1,098 kB file (333 kB compressed); screens you open less often (sleep detail, night review, every Settings sub-page, clips, About) and the video library used by Compatibility (HLS) mode are now fetched when first needed. The first download is about 332 kB (107 kB compressed). Nothing looks or behaves differently, except that a screen may show "Loading…" for a moment the first time it is opened. If the phone is offline when it is opened, the screen says it could not be loaded and offers a Reload button (a browser remembers a file that failed to download until the page is reloaded, so trying again without reloading cannot work), instead of going blank. A Compatibility (HLS) camera that cannot download its video library says so with the same Reload button instead of retrying silently. Measured as file sizes only, not load time on a device.

### Fixed

- **A camera tile no longer says the camera is offline when Nightlight's own streaming service did not answer (#505, #480).** When the status check timed out, the tile showed "No signal" and, after about 30 seconds, a red dot, as if the camera had failed. It now shows "Streaming service unavailable. Your camera may still be online." with an icon and a Retry button, and the dot stays amber. A camera that really is offline looks as it did before.
- **A camera that reconnects while its live view is still starting can no longer leave a stale viewing session open (#694).** In the Low latency (WebRTC) view, a slow answer from a connection attempt that had already been abandoned (a reconnect, a camera switch or closing the view) could arrive after the next attempt had connected and overwrite the address of its session, so closing the view ended the abandoned session and left the live one open on the media server until it noticed the viewer had gone. Each attempt now keeps its own session address, and an answer that arrives after its attempt was abandoned ends that session straight away (the only chance it will get) and touches nothing else. Same site-only address check and no-redirect rules as before (#562). Not checked against a real media server; the tests use a stubbed connection and a hand-timed answer.
- **Documentation: which motion settings apply to which motion source (#374), and why a wake clip and a timeline wake can disagree (#358).** An MQTT or ONVIF camera uses only the alert schedule and the motion cooldown (not the frame-difference confirm rule); a Sound confirm of 0 still averages about 0.6 s on top of the roughly 5 s initial calibration; and wake clips are best-effort capture candidates, not a one-to-one copy of the sleep timeline. No behaviour changes.
- **Developer tooling (not part of the image): the exit-cleanly test no longer fails under heavy load (#666).** `suite-exits-cleanly.test.js` timed each probe process from the moment it was spawned, so a loaded machine failed a probe for being slow to start; the clock now starts when the probe says it has finished (32 copies pinned to one core: 2 of 32 runs passed before, 32 of 32 after).
- **Developer tooling: running the tests on Node 22 now says why it fails (#565).** The tests need Node 24 because Node 22 ignores the `exports` option of `mock.module`; `node-version-pin.test.js` now says so in one line instead of 16 unrelated-looking failures, and the README has a "Running the tests" note.
- **Developer tooling: the admin-gate mutation catalogue covers every admin route (#563).** Twenty-four more `requireAdmin` removals are in `scripts/mutants.json`, so all 43 admin gates have a mutant. No change to the app.
- **A failed load no longer looks like "nothing here yet" on the Children, Cameras, Live, child, Sleep and Clip screens (#375).** During an outage the Children tab showed "Cannot reach Nightlight" and, under it, "No children yet" with an **Add child** button; a failed sleep request read "No sleep data for this night — it predates tracking", a failed alerts request read "No alerts yet", and a failed clips request read "0 clips" and "No clips yet". Each of these screens now tells loading, failed and genuinely empty apart: loading says "Loading…"; a failed first load says what could not be loaded, why, and offers **Retry** (reachable by keyboard), with no empty message and no **Add child** / **Add camera**; a refresh that fails after a good load keeps the last list and says it could not be refreshed; the empty message appears only after the server answered with nothing. A child's page opened for a child that does not exist now says it cannot find them, instead of "Loading…" forever. Nothing is shown as a pop-up. Not done in this change: showing when the data was last updated, the same treatment on Logs, Camera events, Recent alerts, the Night review and the child page's sleep, timelapse, recordings and sensor cards, and the settings screens (the notification status badges already say "Status unavailable", #385). See [Design language](docs/design-language.md#loading-failed-and-empty-are-three-different-screens-375).
- **"Recompute this night" can now be reached on a night that shows "No one in the bed" (#521).** Both a night the detector scored empty and a night flagged "no one was in the bed" returned before the button was drawn, so an admin who had tuned a threshold had to un-flag the night, recompute and re-flag it. The same button now appears there, for admins only. It works exactly as on any other night: the first press only compares the saved summary with the current one, the second press saves, a night you corrected is still refused as locked, and a night that was scored can still not be turned into one that is not. On a flagged night the note under the button now says your answer is kept (it used to talk about "times", which a flagged night does not have). Nights with no data, no clear sleep or tracking off do not get the button.
- **Unsaved edits to a child, a camera or the Recording settings now survive the app reloading itself (#377).** The app reloads when you return after more than 15 seconds away (on purpose, to repair video), which emptied any form you were half way through; going to another screen and back did the same. What you typed is now kept in that browser tab for 6 hours and put back, with an **Unsaved changes restored** line and a **Discard changes** button; saving, discarding, removing the child or camera, closing the tab or signing out clears it. **Passwords are never kept**, so after a reload the camera password has to be typed again. Known gap: the other settings forms (General, MQTT, the push providers, Users, Account) still lose unsaved edits on a reload, and there is no "discard changes?" prompt on Back, swipe-back or the bottom bar yet.
- **On Settings → Recording, all the switches now wait for Save changes (#391).** *Show a Record button on each camera* used to write the moment you flipped it while *Record wake-ups without alerting* waited for **Save changes**; both now wait, one **Save changes** applies the whole page, and an **Unsaved changes** line shows while anything differs from what is stored.
- **A server that cannot be reached no longer shows the sign-in form; you see "Can't reach Nightlight" and it retries (#382).** When the app opened and the server did not answer (a network failure, a timeout, or a server error such as a proxy's 502 while the container restarts), it treated that as "not signed in" and put a password form in front of you, or on a fresh install guessed "sign in" instead of "create the first admin". It now says it can't reach the server, keeps your sign-in, tries again after 5 seconds, then 10, 20 and every 30 seconds, and has a **Try again** button. The sign-in form appears only when the server actually answers that you are signed out, and the setup form only when it says setup is needed. The read-only demo is unchanged. Not done in this change (the issue stays open for them): a branded loading view in place of the blank first moment, a "your session expired" message on the sign-in form, and returning to the page you were on after signing in.
- **Changing a child's photo no longer also saves a name, birthday or colour you had typed but not saved (#384).** The photo saves at once, but that save also sent the name, birthday and colour in the form, committing edits you had not confirmed. It now sends only the photo; the other edits stay in the form, still unsaved, and **Save changes** commits them as before. The wider question in the issue (should the photo wait for **Save changes** too, and should the screen show a saved/unsaved indicator) is an owner decision and is not changed here.
- **Signing out, or being signed out, now always shows the sign-in screen at once, and the demo opens only one guest session (follow-up to #382).** Three gaps in the new "Can't reach Nightlight" screen: pressing **Sign out** soon after a save that hit a server hiccup showed "Can't reach Nightlight" for 5 to 30 seconds instead of the sign-in screen; a sign-in that ended while the app was checking it could show the same screen instead of the sign-in form; and on the public demo, a **Try again** that succeeded in the same moment as the automatic retry could open two guest sessions. Each now behaves as intended. Known limits, unchanged here: the "Can't reach Nightlight" screen has no way to sign out or switch user while the server is down, and the sign-in screen shows it whenever the server's sign-in status check fails.
- **Hardening: the camera snapshot fetch is size-capped and no longer follows redirects (#536).** The alert image URL's response is read as a stream and abandoned past **5 MB** (a larger one, or one that declares a larger length, falls back to a stream frame as if the camera had no snapshot URL), and a redirect is **not followed**: an address that redirects (for example `http://` to `https://`) no longer works as an alert image URL, so enter the final address ([docs](docs/notifications.md#alert-image-url-optional)). A refused response also has its connection closed at once, so a camera that keeps its body open cannot leave a connection streaming. Not part of this change: an image content-type check on snapshots.
- **Hardening: a child's colour, birthday and photo type are checked, and a few smaller items (#555).** *Children:* a colour must be `#RRGGBB` and a birthday a real `YYYY-MM-DD` date (blank still means default / clear); a photo must be JPEG, PNG or WebP, so an SVG or GIF is refused (the app itself always sends JPEG); and the photo size limit is now **90 KB**, the real limit, instead of a 700 KB figure that the 100 KB request limit made unreachable. A value already stored is accepted when re-sent unchanged, so an old record can still be edited. *Gotify:* the application token is sent in an `X-Gotify-Key` header instead of the URL's query string, where proxies and server logs record it. *Container:* `PUID=0` (running the app as root) now logs a warning at start; it is still allowed. *Cleanup:* deleting a camera also forgets its ONVIF and MQTT motion cooldown stamps.
- **Hardening: the build and CI (#566).** Published images carry an SBOM and provenance attestation, the CI workflows get a read-only token, and Dependabot now watches the Dockerfile's base images. Not part of this change: the startup order of background jobs, pinning base images by digest, or gating the image publish on the tests.
- **A Gotify or ntfy token that cannot be sent is no longer written out in full to the log and the Send test result (post-merge review of #702).** Since the Gotify token moved into a header, a saved token containing a line break, a NUL or a character outside Latin-1 made every send fail with an error that quoted the whole token, into `docker logs`, the in-app log, the diagnostics bundle and the 400 answer of **Send test** (the settings screen itself only ever showed it masked); ntfy's access token, also sent in a header, had the same exposure. Such a failure now reads "the request could not be built" and quotes nothing, and Gotify and ntfy cut their own credentials out of any error before it is logged or shown. **A refusal from a Gotify or ntfy server is no longer quoted raw** either: Send test and the log show `HTTP <status>` with its standard name plus only the reply's own short JSON message fields (`error`, `errorDescription`, `message`, `detail`, `title`, and ntfy's `code` and `http`, each cut to 200 characters), so a plain-text or HTML error page is now reported as its status alone; a message field that repeats eight or more characters of the credential is shown as withheld. A server or proxy that echoed the request could otherwise hand the token back in an encoding no filter recognises. Short secrets (under eight characters) and the plain ntfy password (only its encoded form is ever sent) are no longer cut out of ordinary words. Saving a Gotify token now accepts only letters, digits, `.`, `-` and `_` (the characters Gotify builds its tokens from), refuses anything else with a message that does not repeat it, and answers a non-text token with a 400 instead of a 500; a blank still keeps the saved token. See [docs/notifications.md](docs/notifications.md#option-d-gotify).
- **The container no longer re-owns the whole data directory on every start when `PUID` or `PGID` is written with leading zeros, and the per-file ownership check is now tested where it runs (post-merge review of #701).** `PUID=099` (uid 99) never matched the `99` the file system reports, so the slow full walk the #567 change was meant to skip happened on every start; the ids are now compared as numbers. The check of the database, its `-wal`/`-shm` files and `.jwt_secret` had only been tested as root, which CI never was; CI now runs those tests as root inside the image's own base (BusyBox) and fails if any is skipped, and new cases cover the same rule as any user. A symlinked data directory or database is not followed by the start-up ownership fix (now stated in [docs/operations.md](docs/operations.md#4-restoring)).
- **A camera name (or any other typed text) containing a line break can no longer forge a log line (#539).** The logger now writes line breaks and other control characters as visible escapes (`\n`, `\r`, `\x1b`, `\u2028`) in `docker logs`, the in-app log viewer and the diagnostics bundle, so a name like "Nursery, new line, a fake `[INFO]` line" stays one line. Ordinary lines, timestamps, levels and the `[obs]` line format are unchanged. Known side effect: an error stack in the log is now one long line with `\n` where its breaks were, and tab is left as is. The diagnostics bundle still replaces names in these lines: a child, camera or account name that contains a line break or another control character is found in its escaped form (`Name\nTwo`), and a name that comes right after an escaped line break (in a multi-line error or a stack) is still found, so neither reaches the bundle; zero-width and other non-control characters (emoji, accents, CJK) are written unchanged.

## [0.39.0] - 2026-10-13

### Fixed

- **When removing a camera, child or caregiver fails, or resetting someone's two-factor fails, the reason now appears inside the dialog instead of behind it (#378).** The message used to be put in the page's error banner, which sits underneath the dark overlay, so pressing **Remove** looked as if nothing had happened. It now shows at the top of the dialog, which stays open with its button usable so you can read it and try again or cancel; the message is cleared when you retry and when the dialog is opened again. Errors from things that are not in a dialog (such as assigning a camera) still use the page banner. Not done in this change: a "Retry removal" label and moving keyboard focus to the message (the issue stays open for those).
- **Saving or removing a camera now returns you to where you opened it from, instead of always the Children tab (#383).** The camera's header link already said "Back to Cameras" (or to the child you came from), but saving or removing went to a retired `/family` address that redirects to Children. Both now go to the same place the link names; opened from a link with no origin (a bookmark, a refresh) the fallback is the Cameras tab.
- **A caregiver with no cameras on the live screen is no longer told to add one (#380).** The empty screen said "Add one from the Cameras tab" to everyone, but only an admin can add or enable a camera. A caregiver now reads "No cameras yet. Ask an administrator to add or enable a camera."; an admin's wording is unchanged.
- **"Send test" on the Pushover, Gotify and ntfy pages no longer tests settings you are not looking at (#396).** It always tests what was last saved, but stayed available while you had typed a new value, so "Test sent" could describe the old settings. It is now greyed out, with a hint to save first, while any field has been changed (or a secret typed) and not saved, and is labelled "Send test with saved settings". Typing a value back to what it was, or emptying the secret box, makes it available again; a save that fails leaves it greyed out. Firebase has no test button.
- **A camera that keeps dropping and reconnecting in Safari or on iOS no longer piles up listeners in the page (#560).** The live player's native-HLS path added a fresh pair of event listeners on every reconnect (every five seconds while the camera was down) and never removed them, so a long session on a flaky camera made each stream event run its handler once per past reconnect. They are now removed each time the player reconnects.
- **An address that matches no screen now shows a "Page not found" page, with a "Go to Live" button, instead of the app around a blank page (#379).** Known gap, unchanged: a camera address with an unknown last part (`/cameras/<id>/<something>`) still opens that camera's detection screen, not this page. Telling a missing child or camera from one that is still loading is not part of this change (#375).
- **The MQTT broker port field now enforces 1 to 65535 in the form itself, and the live grid no longer saves a reorder twice (#562).** The port box accepted any number and the server refused it only after Save; blank still means the default (1883). Separately, dropping a tile saved the new order from inside a state update, so a development build (which runs those twice on purpose) sent the request twice on every drop after the first; it is now sent once per drop. The other items in that issue are not part of this change.
- **The push notifications page now says which providers are not set up, and when it could not find out (#385).** A provider with nothing saved used to show no badge at all, the same as when the status request had failed. Each row now reads **On**, **Off** (saved and switched off), **Not set up** (nothing saved) or **Status unavailable** (the page could not ask); no badge only while the answer is still loading.
- **Tapping the small controls on a camera tile is easier (#381).** The mute, talk, record, picture-in-picture, PTZ, settings and fullscreen buttons and the drag handle are now tappable over 44 pixels instead of 30 and 24, without drawing any larger. To keep the larger areas from overlapping, the record, picture-in-picture and PTZ buttons moved 6 pixels further from the edge. Each camera's "Assigned to" label is now tied to its own dropdown, so a screen reader announces it. Not done: reordering from the keyboard, and moving tile actions into a menu.
- **The documentation now says what it left out: which alerts save a clip, what each notification sends, and what Nightlight trusts (#394, #398, #405, #408, #537, #553, #558, #567, #358).** Documentation and one code comment only, no behaviour change. A camera that is silenced, or outside its alert schedule, raises no alert and so saves no clip (recording, notifications and camera-controls pages). The notifications page has a table of every notification, its default, what turns it on and what each provider receives, including that the sleep report carries a child's name in its title and text and has no setting to switch it off. The README now says that the Low latency (WebRTC) live view uses Google's public STUN server and that there is no setting to turn that off, that capacity has not been measured and that only desktop Chromium is covered by the automated tests, and that cameras are trusted input to be kept on their own VLAN; it also stops promising a sign-in screen in the walkthrough and that the screenshots update themselves (they are committed by hand). The MQTT page says a motion alert from the MQTT source is only as trustworthy as the broker's access rules. The recording page says the `/recordings` folder must be writable by `PUID:PGID` and what happens when it is not. The comment at the top of the wake watcher no longer says a wake clip exists "exactly when" the timeline shows a wake: the two rules share their thresholds, not their inputs. These issues stay open for their other points.
- **The diagnostics bundle no longer carries a child's name or birthday, nor the names of your cameras and accounts (#547, #562).** The bundle (Settings → Logs → Download diagnostics) is made to be attached to a public GitHub issue, and said only that it held no passwords or tokens. It held each child's name and birthday, and, because log lines mention cameras and children by name, the same names again throughout the log section; a camera is very often named after a child. Now each child is `Child 1`, `Child 2` … (in the order they were added), each camera `Camera 1`, `Camera 2` … (in the order of the live grid), each account `User 1` … (in the order they were created), in every place the name appears: the lists, the camera and alert history, the log lines, an address path. The same alias is used throughout one bundle, so `Camera 2` can still be followed from the camera list into the history and the logs; a child and a camera with the same name show as `Child 1 / Camera 1`. Birthdays are left out (`birthday` is always `null`), and an app name you changed is shown as `(customised)`. A camera or account that has since been removed or renamed is still replaced (`Camera (removed) 1`, `User (former) 1`). Every key is still there, and the camera's login name, host addresses, MQTT topics, timezone and event times are kept, because a connection or bedtime bug is diagnosed from them (they also show when a child slept: the card and `SECURITY.md` now say so). The finished bundle is checked, like the credentials are: if a name is still in it, the download is refused with a "privacy check" error and nothing is sent. **Limits:** a name shorter than 3 characters is replaced in the lists but not searched for inside log text; a name you have since changed that survives only in the in-memory log is not found (Clear log, or a restart, empties it); a name that is also an ordinary word (a child called "Max") is replaced wherever that word appears in the log text, while the timezone, version and system sections are never rewritten. See [SECURITY.md](SECURITY.md#what-the-diagnostics-bundle-replaces-and-what-it-keeps-547).
- **Removing a correction can no longer be undone on screen by a slow page load, and the docs now say when the evening put-down check can be skipped (#679).** Arriving on a night's page from a save, then pressing Recompute and "Remove my correction" before the page had finished reading the saved review, could leave the "Thanks — that's recorded" card up quoting the times just removed; an older answer is now ignored once the correction is removed. The README and KNOWN-ISSUES also said the check that a put-down is followed by movement in the bed is skipped only for a night still in progress. It is skipped for any put-down within 2½ hours of the end of the timeline, so a finished night's false put-down near the end of its window is still believed. That is documentation only: the behaviour is unchanged.
- **The database, `.jwt_secret`, snapshots and clips are no longer readable by every account on the host (#549).** They were created `644` in `755` folders, and the database keeps every stored secret (camera passwords, notification tokens, MFA secrets) in plaintext. The container now sets a file-creation mask before the app starts, from a new **`UMASK`** setting: default `077` (owner only: files `600`, folders `700`, owned by `PUID`), range 3 or 4 octal digits with an owner digit of `0` (`000`-`077`); blank means the default, and anything else is ignored with a warning in the log. **The first start after upgrading also tightens everything already in the data directory**, and every start re-checks it (so a restore, or Unraid's New Permissions tool, heals), but only at `077`: at any other value existing files are left alone. The app, FFmpeg, MediaMTX and anything running as root are unaffected; a backup job or another container reading the folder as a different user loses access, and a named SMB user may lose access (not verified). **If something else reads your data directory, set `UMASK=022` before upgrading**: after one start at `077` it only affects new files (loosen the old ones with `chmod -R go+rX`). Both the start-up script and the app log a line with the mask and the database's mode; the start-up line also counts the entries it found with group/other access. The online-backup recipe in `docs/operations.md` now makes its copy owner-only too. Details and known limits (default ACLs, a filesystem that ignores `chmod` such as a Docker Desktop for Windows bind mount, a symlinked `DATA_DIR`, an external `CLIPS_DIR`): [Who can read the data directory](docs/operations.md#who-can-read-the-data-directory).
- **Saving a morning review with a malformed event id is now refused with a clear error before anything is saved (#522).** The three ids a review can send for the moments it points at (`true_onset_transition_id`, `true_wake_transition_id`, `true_in_bed_transition_id`) are now read by one strict check, used both to validate the id and to store it. An id is a positive whole number or a string of digits without a leading zero (`42` or `"42"`); not sending the key keeps the stored one, and `null` or `""` means "no event". Anything else (for example `true`, `[42]`, `"0x2a"`, `" 42 "`, `"42.0"` or `"042"`) is now a 400 with the usual "is not an event of this night" message, and nothing in that request is written, event answers included; until now several of those shapes were quietly read as the event `42` and saved. The case the issue reported (an empty id beside "No one was in the bed" failing after the event answers had been saved) was already fixed by #571, and that request still saves exactly as it did. The review page itself only ever sends numbers, so it is unaffected. No setting. See "API errors" in [docs/architecture.md](docs/architecture.md#api-errors-backendsrclibasynchandlerjs-backendsrcmiddlewareerrorhandlerjs).
- **The live view now sends its "end this session" request, which carries your login token, only to the camera's own session address on this site (#562).** When a Low latency (WebRTC) view closes, the app ends the viewing session by sending a DELETE, with your login token, to the address the server named when the session started (its `Location` header). That address was used exactly as it came back, so a reverse proxy, or a bug in the server's own proxy, that rewrote it would have decided where your token went. The DELETE is now sent only when that address is on the page's own site and is exactly the camera's `/live/<camera>/whep/<session>` path; anything else (another site, another path on this site such as an `/api` route, any `%` escape in the session part) is skipped. The DELETE also no longer follows a redirect: a redirect answer would have replayed it, token included, at the new address; now that request simply fails, which costs nothing. The request that starts a view is unchanged. In a normal install the page's security policy already stops a request to another site, so the realistic risk was another path on this one. Nothing changes in a correct deployment: the server already rewrites the address to that path and the DELETE is sent as before; the guard only matters if something between the browser and the media server rewrites the session address. When it is skipped, the connection is still closed first, but the media server keeps the session until it notices the viewer has gone; how long that takes has not been measured. The other items in that issue are not part of this change.
- **A sign-in now ends at the same moment everywhere, and how long it lasts can be shortened with a new `SESSION_TTL_DAYS` setting (#562).** A sign-in lasted 30 days, but each part of the app judged that on its own: the API by the sign-in token's expiry, the app's push alerts and the Low latency live view by the sign-in's age, and the 12-hour token in video, snapshot, clip and talk URLs could keep working for up to 12 hours after the sign-in had ended. Every path now checks one rule, the time since sign-in, so they all stop together. New **`SESSION_TTL_DAYS`**: how many days a sign-in lasts, default `30` (blank means 30), range `7`-`30` whole days; anything else is ignored with a warning in the log and 30 is used, and a value other than 30 is logged at start. **The lifetime is counted from sign-in, not from the last use: a phone is signed out at the same time of day it signed in, that many days later, and from then gets no push alerts from the Nightlight app, and a live view or background audio playing on it stops, until someone opens the app and signs in again.** Pushover, ntfy and Gotify are not affected, and there is still no idle sign-out. **Lowering the setting signs out every sign-in older than the new value at that device's next request**; raising it does not lengthen sign-ins already made (each token carries the lifetime in force when it was issued, so one made at 7 still ends on its 7th day), and it cannot be set above 30. The session lists (Account, and Settings → Caregivers) no longer show a sign-in past its lifetime, and the daily clean-up now deletes it (and its push registration) instead of waiting for it to sit unused for 31 days. At the default, three things change: the media token now stops when its sign-in ends, up to 12 hours sooner than before, so a Compatibility-mode view, a clip or a talk session open in the last hours of a 30-day sign-in stops with it; a sign-in past its 30 days is no longer listed as a signed-in device (it used to stay in the lists until it had sat unused for 31 days); and the daily clean-up removes it and its push registration sooner. The sign-in token stays in the browser's `localStorage`; `SECURITY.md` now says what that means, what ends a sign-in from the server, and why the range stops at 7. Known limits: a sign-in can end up to a second before its token's own expiry; the app does not show when a device will be signed out. See [How long a sign-in lasts](SECURITY.md#how-long-a-sign-in-lasts-and-where-it-is-kept).
- **When a sign-in ends while the app is open, the sign-in screen now appears at once, instead of a screen where nothing loads (#562).** A request refused because the sign-in had ended (signed out from another device, the account removed, or its lifetime over) cleared the stored sign-in, but the app still thought someone was signed in, so it stayed where it was with every request failing and no sign-in form until the page was reloaded; a tablet left on the live view never reloads on its own. It now drops the signed-in user and shows the sign-in form straight away, and signing in again in that same page registers the Android app for push alerts again (without a reset it would have stayed bound to the ended sign-in, with no alerts, until the app was relaunched). A request that had already timed out still cannot sign anyone out when its late answer arrives. Known problem, not changed here: a wrong current password when changing your password, or a wrong password when turning off two-factor, is answered the same way and signs that device out; it now lands on the sign-in form instead of a live view that no longer loads.
- **You can pinch-zoom the page in an Android or desktop browser again; the native apps stay locked (#562, bullet 3).** The page told every browser `maximum-scale=1, user-scalable=no`, which stopped anyone zooming in to read small text, to prevent a bug only the native app has: double-tapping its picture-in-picture window zoomed the whole app and left it stuck until a restart. The app now removes both settings when it starts in an Android or desktop browser (a home-screen install included), and leaves them in place in the Android and iOS apps. On an iPhone or iPad (Safari or any other iOS browser) nothing you can see changes: pinch-zoom already worked there, because Safari ignores the lock for pinching, and the app keeps `maximum-scale=1` there (removing only `user-scalable=no`) so the page still does not jump in when you tap into a text field. The rest of the viewport (`width`, `initial-scale`, `viewport-fit=cover`) is unchanged, and so is double-tap zoom on a camera's video, which is the app's own. An iPad that reports itself as a Mac (iPadOS 13 and later) is recognised by its touch screen. While a browser is zoomed in, dragging down on the live screen pans the page instead of starting pull-to-refresh, which works again once you zoom back out. Settings separated by spaces rather than commas (`width=device-width maximum-scale=1`), which browsers also accept, are recognised too. Not checked on a real phone, an iPad or in the Android WebView: the tests prove which settings the page ends up with, not how a browser responds to them. The other items in that issue are not part of this change.
- **Cloudflare Web Analytics is no longer allowed on every install: it is a setting now, off by default (#562, bullet 6).** The security policy (Content-Security-Policy) let every install load Cloudflare's analytics script and send it data, a choice made for one Cloudflare-fronted deployment that every other install inherited. The two Cloudflare addresses are now in the policy only when the new **`CLOUDFLARE_ANALYTICS`** setting is on: `1`, `true`, `yes` or `on` (any case, spaces ignored). Blank (the default), `0`, `false`, `no` or `off` keep it off, and any other value also keeps it off and logs one warning at start. With it on, the policy is exactly what it was before. **If you use Cloudflare Web Analytics, set `CLOUDFLARE_ANALYTICS=1` when you upgrade**, or the beacon is blocked: the browser console shows a policy violation and the container log shows `[csp-report]` lines (at most 10 a minute). If you do not use Cloudflare Web Analytics, leave it blank: nothing changes. If you do not want the analytics but Cloudflare still injects the beacon, turn off Web Analytics' automatic setup for the site in the Cloudflare dashboard instead. The Unraid template has a new **Cloudflare Web Analytics** field (advanced, blank by default), but an existing container does not pick up template changes: add the variable to it yourself. The rest of the policy is unchanged; it is now built in one place (`backend/src/lib/cspDirectives.js`) whose served header the tests read back. Not checked against a real Cloudflare-fronted install. Not done: a setting for any other analytics provider.

## [0.38.0] - 2026-10-12

### Added

- **Developer tooling (not part of the image): a sleep accuracy scoreboard, `node scripts/scoreboard.mjs <snapshot.db>`.** It recomputes every reviewed night of a database snapshot with the backend's own `computeNight` and scores it against the morning review: the share of nights within 10 minutes (in-bed), 15 (onset) and 10 (wake), median and mean error, wakes left blank and wakes off by more than an hour, per child ("child 1", "child 2" by creation order, no names) and overall, in two sets: "fitted-to" (reviewed at or before `--unseen-after`, default 2026-10-11) and "unseen". Only "unseen" measures progress, and it is small, so every row prints its number of nights. It works on a temporary copy and never writes to the snapshot, and it refuses to write its output inside the repository (the ledger it feeds is kept outside); `--backend=<dir>` scores another checkout's backend on the same snapshot for an old-versus-new comparison. Dismissed reviews, "nobody in the bed" reviews, reviews with no true time and nights older than the 30-day activity retention (which cannot be recomputed) are counted, not scored, so the scoreboard covers roughly the last month of reviews. No behaviour changed. See [Scoring a sleep change](planning/sleep-marker-review-runbook.md#6-scoring-a-sleep-change-against-the-reviews-the-accuracy-scoreboard).

### Changed

- **The Record button on a camera tile is now a ring with a dot in the middle, instead of a solid white disc, idle and while recording (#680).** A solid white disc is a lot of light on a bedside screen at night; the ring is the usual "record" symbol and lights far less of the tile. Nothing else about the button changed: it is the same size and place, still white with the soft dark glow, the same label and tap, and when you press it, it turns into the red chip with the elapsed time and the pulse, exactly as before, with the same ring-and-dot icon inside (it no longer swells into a big solid circle). There is no setting. See [docs/design-language.md](docs/design-language.md#41-ui-icons--lucide-react).

### Fixed

- **The child's "Last night" card, and the sleep detail it opens, no longer show the night before last in the minutes after a night ends (#683).** The card took the newest saved summary, and a night's summary is only saved by the nightly update, which runs every 30 minutes (and is skipped or refused for some nights, for example one you corrected). Until then the card read "Last night" over the night before, and the detail page opened on that night too, so you had to press "next night". Now, when no summary is saved yet for the night that just ended, the card shows that night worked out fresh (nothing is saved by looking), with any correction you made laid over it; once the summary is saved, the card shows that, as before. A night too little watched to score reads "no data" rather than an older night.
- **A night you corrected can now be unlocked from the Recompute dialog, and the morning review's field spacing is fixed.** The dialog for a corrected (locked) night said "Removing your correction unlocks it" but had nothing to remove it with: the review form always starts with the app's own asleep and wake-up times filled in, so a person who cleared only the in-bed time stayed locked and nothing said why. The locked dialog now has **Remove my correction**, with a confirmation that says what it does: it removes (not hides) the times you entered, or your "No one was in the bed" answer, so the night can be recomputed; your answers to the events and your note are kept, the night's saved summary is not touched until you save a recompute, and you need to enter your times again to keep a correction afterwards (a corrected night locks again when saved). Admins only, because the dialog is admin-only; it saves through the existing review route, so no new permission and no new setting. Known limit: removing a "No one was in the bed" answer counts as answering the review, so a dismissed morning prompt returns and the review names the person who removed it. Also: on the "Was this right?" screen the **No one was in the bed** button no longer sits flush against the note field, and the time fields' labels are spaced like every other form's. See "How to remove a correction" under [Sleep tracking](README.md#sleep-tracking).
- **A false put-down shortly before the real bedtime is no longer reported as the bedtime, and no longer ends the night in the evening (#669).** A put-down is only believed when the bed then looks occupied (at least 3 minutes with movement in the bed in the 2½ hours after the child settles), and that window used to reach forward into the real bedtime, whose movement then vouched for a false put-down over an empty bed an hour or two earlier. On one night (staging, both children) in-bed was reported 100 and 37 minutes early, and one child's night ended at 20:06 when a parent left the room ("21 minutes asleep", pushed the next morning). The count now stops at the next *got into bed* after the child settles, unless that event has recorded quiet in the minute either side of it (at most a lone minute of movement, such as an adult reaching in; quiet means no movement anywhere in the picture and no noise, so a household noise beside it counts against it). No setting and no number changed (3 minutes, 2½ hours). Known limits: a very still child whose bedtime is followed by a parent at the bed for a couple of minutes (or a duplicate put-down, or a one-minute check beside a noise) before the bed shows 3 such minutes loses that bedtime and the in-bed and asleep times move later; a real put-down that happens to be logged with quiet either side does not stop the count, so a false earlier one is still believed as before; **In bed** can now be blank on a night where it showed the false put-down; the real put-down's approach still counts for a false earlier one (one production night stays 43 minutes early); a night in progress can show a false put-down as tonight's bedtime for up to 2½ hours; a nap the child was lifted out of without waking, and a quiet evening over an empty bed, are not fixed. Saved nights keep their old figures until recomputed. Measured on two cameras in one house. See "Bedtime is a guide, not a boundary" under [Sleep tracking](README.md#sleep-tracking) and [KNOWN-ISSUES.md](KNOWN-ISSUES.md).

## [0.37.0] - 2026-10-11

### Added

- **The app now records who silenced, restarted or rebooted a camera, and who answered a morning review (#552, #542).** A silenced camera's tile shows who silenced it ("Muted until 9:30 PM by …"), to everyone, until the silence ends. Camera history (Settings → Logs, admin only) names the person for each silence, un-mute, stream restart and camera reboot, including a restart or reboot that failed. The morning review shows who last answered it ("Answered by …"); dismissing the prompt does not change the name. People are named by their username, which only an admin can set, never by their first name, which anyone can change on their own account; the other person's account id is stored with the name but never sent to the browser (only admin-only Camera history carries it). If a silence's history row cannot be written, the silence is not applied at all: nothing happens, the tile does not change, and the camera keeps alerting; a restart or reboot still happens without its row. Un-muting a camera that is not muted changes nothing and adds no row, so it cannot crowd other cameras out of the shared history. The diagnostics bundle keeps only "person" or "system" for each history row, never the username; after a downgrade to an older version, that version's bundle does include the usernames recorded here (for up to 30 days, or until Camera history is cleared). Rows and reviews from before this update show no name. See [docs/camera-controls.md](docs/camera-controls.md#silencing-a-cameras-alerts-and-who-did-what).
- **Admins are told when a camera's alerts stay silenced for a long time (#552).** When one camera's alerts are kept silenced, on and off, for more than an hour (silences set within 30 minutes of the previous one ending count as one, and those short gaps count toward the time, so renewing from the tile adds up; un-muting and silencing again does not reset it), the admins get one notification for that silence, sent at the moment a silence takes it past the threshold: "Alerts silenced on <camera>", with how long, as a duration. It names no one on any channel (Pushover, ntfy and Gotify are outside services); the camera's tile and Camera history show who set each silence. New settings under Settings › Camera controls › Long silence alerts: on by default, threshold 60 minutes, range 1-719 (a whole number; anything else is refused, not rounded). The Nightlight app's own push (Firebase) goes only to admins' devices, not to the person who set the silence (if that person is the only admin, nobody gets it there); Pushover, ntfy and Gotify cannot address one person, so everyone who receives those gets it, caregivers and the person who set the silence included. The 30-minute window is a starting guess, not a measurement: silences renewed after longer breaks are counted separately and, if each is at or under the threshold, never notify. A silence is still only applied together with its record (if that record cannot be written, nothing changes); a notification that fails to send never undoes a silence. See [docs/camera-controls.md](docs/camera-controls.md#long-silence-alerts).
- **An admin can choose which camera a child's sleep is measured from, so rearranging the live grid no longer has to change it (#655).** New setting in a child's settings, **Camera used for this child's sleep**, shown once the child has two or more cameras. Default **Automatic**: the first camera that is turned on, in the live grid's order, exactly as before, so no install changes until an admin picks one. Range: any camera assigned to that child; a chosen camera that is turned off or deleted is skipped (Automatic is used, and the settings screen says which camera is measuring now) and turning it back on makes it the main camera again; moving the chosen camera to another child, or unassigning it, resets the choice to Automatic. The nightly timelapse follows the same camera. Only an admin can change it (a caregiver sees it greyed out). A change applies to every night worked out afterwards, not only new ones: a night's detail page, the morning review, tonight's figures, last night's summary while it can still update (up to about three hours after the wake time), and an admin's Recompute; older saved summaries are not recomputed, so after a change a past night's detail page can differ from its card. Rearranging the tiles stays admin-only, because a child on Automatic is still measured from the first camera. The diagnostics bundle includes each child's choice. See "One camera does the measuring" under [Sleep tracking](README.md#sleep-tracking).

### Changed

- **Times in the app are now shown in your home time (Settings → General timezone, default `UTC`) everywhere, with a zone label when your device is in a different zone (#561).** Alerts, camera history, the clip player, Clip Management, Recordings and the "silenced until" time on a camera tile used to follow the phone or browser's own zone, while the sleep reports and the alert schedule already followed the app's, so the two disagreed whenever a phone was away from home. Now an alert at "7:00 pm" is the same moment on every device, and when the device's zone differs from home a short label follows the time ("7:00 pm GMT-7"); a household that never travels sees no change and no label. Clip Management now groups clips under, and filters by, their home-time day (it used the device's day, so one clip could sit under different days for two people), and the date picker's "today" is home's today. Ages ("3h ago"), the sleep screens and the build date under About are unchanged. A time shows in `UTC` for a moment after the page opens, until the timezone setting has loaded. See [Times and your timezone](README.md#times-and-your-timezone).

### Fixed

- **A server error while saving no longer leaves the web app waiting forever (#544).** An error in one of the server's `async` handlers (22 of them: most camera routes, the Pushover, ntfy, Gotify and push settings, the diagnostics download and two-factor setup) was never answered: the page's spinner never stopped, and behind Cloudflare you eventually saw a blank 524. Reproduced by saving a camera in one tab after deleting its child in another, by saving a Pushover token that was not text, and by adding a camera whose name was not text. Now every such request gets a JSON answer: saving a camera for a child that no longer exists says "Child not found" (400, nothing is written; adding a camera does the same, before anything is registered), a non-text Pushover app token, user key or device says which field must be text (400), and a non-text camera name says "Name is required" (400). Anything the server did not anticipate is a generic 500 ("Something went wrong on the server. Check the Nightlight logs for details."), and the real error and its stack go to the log only, never to the page. A database foreign-key failure that slips past a check is a readable 409 instead of a 500, because Cloudflare replaces a 5xx body with its own page. One visible difference: a malformed or oversized request body (and any error thrown outside an `async` handler) used to get Express's HTML error page with the same status; it now gets JSON `{ "error": ... }` with that same status. The rule is written down in `docs/architecture.md`, and a test fails for any `async` route added without the wrapper.
- **Developer tooling (the mutation script, not part of the image): a flag it does not know no longer starts the full battery (#654).** `node scripts/mutate.mjs --help` used to be read as "run everything", and a run killed that way once left a mutant in a real source file. The command line is now checked before anything is read or written: `--help` / `-h` prints the usage and exits 0, and an unknown flag, a typo, a value-less `--only` or `--timeout`, or a stray word exits 2 naming the argument and printing the usage. Every documented flag (`--full`, `--only=`, `--timeout=`, `--list`, `--check`) works as before.
- **One account can no longer register an unlimited number of push devices, or a token of any length (#546, second half).** Registering a device now refuses a token longer than 4096 characters with a plain 400 (`token is too long (at most 4096 characters)`; real Firebase tokens are roughly 150-200 characters), and an account holds at most 25 registered devices. A new device registering at that limit is accepted and the account's oldest registration is dropped to make room (it is not refused, so a working phone never loses its alerts; a phone whose registration was dropped is registered again the next time its app is opened while signed in), and opening the app on an already-registered device never counts as a new one. The limit is per account, so another account's devices are never touched, and it is enforced when a device registers: an account that already had more than 25 keeps them until one of its devices next registers. Both numbers are generous guesses, not measured on any household. This completes #546.
- **Opening a camera's still frame many times at once now starts one capture per camera instead of one per request (#552).** The picture behind the Bed area editor can be asked for by anyone signed in, and each request used to start its own grab (an HTTP fetch from the camera, then possibly an ffmpeg of up to 8 seconds). Requests for the same camera that arrive while a grab is under way now wait for it and get the same picture (or the same "couldn't grab a frame"), so on a slow camera the second person waits for the first person's grab; a Refresh pressed mid-grab shows that grab's picture. A grab ends only when its ffmpeg has actually exited, not merely when it was told to stop, so a killed grab that is still exiting cannot be doubled up. Each camera has its own grab and no overall limit is added. Known limit: an ffmpeg that never exits after being killed keeps that camera's frame unavailable until the app restarts (logged once; see [KNOWN-ISSUES.md](KNOWN-ISSUES.md)). Also fixed on the way: a frame grab whose ffmpeg could not be started at all now gives up with no frame, as every caller expects, instead of failing with an error. Alert images, bed exit and entry frames and timelapse frames are grabbed as before. See [docs/notifications.md](docs/notifications.md#the-picture-behind-the-bed-area-editor).

## [0.36.0] - 2026-10-10

### Added

- **Docs: a "Where to put the camera" section in the README (#644, docs half).** It suggests a top-down view at about 45 degrees with the whole bed and the room entry in frame, says plainly that any position still works (just less reliably), and lists what to avoid (a flashing or flickering light in view of the bed, a bed zone that overlaps where a parent stands, a very small bed in the frame). It also says that moving a camera means repainting the bed zone and that nights before and after a move are not directly comparable. These are suggestions from one household's testing, not a measured result; the placement trial from the issue is still to do.

### Changed

- **Caregiver accounts can watch and act in the moment, but no longer delete or reconfigure (#538, #542, #552).** Deleting an alert clip, a recording or a wake clip, adding a child, turning a child's sleep tracking on or off, changing their bedtime window, assigning a camera to a child and rearranging the camera order (which also decides which camera a child's sleep is measured from, the timelapse camera and the review's camera list) now need an admin. A caregiver can still view and download every clip, recording and timelapse, change a child's name, birthday, colour and photo, answer the morning review, record, move the camera, and silence, restart or reboot a camera; on their screens the admin-only controls are hidden (sleep tracking and the window are shown greyed out). A page opened before this update keeps the old controls until it is reloaded: there a delete says "Couldn't delete — try again" (or "Couldn't remove it") and nothing is deleted, a dragged camera goes back to its place on the next refresh (within about 15 seconds), and adding a child, a child save that changes tracking or the window, or a camera assignment says an admin is needed and saves nothing.

### Fixed

- **A stalled connection no longer leaves the web app hanging forever (#556).** Every request now has a timeout (30 seconds; 90 seconds for the few calls the server is allowed to run long: camera probes, saving a camera, recomputing a night, photo uploads, stopping a recording, the diagnostics download, the clip list and bulk clip delete). A request that gets no answer fails with "The server took too long to respond. Check your connection and try again." instead of sitting pending, so Save buttons stop spinning, a stuck detection save no longer blocks every later save for that camera (Retry works), and the camera-status poll skips its 15-second tick while the previous poll is still unanswered instead of stacking two more requests each time. A timed-out poll counts as a failed poll for the existing outage detection. Other background refreshes (event log, logs, alerts, sleep pages) are bounded by the timeout but do not yet skip a tick while one is pending.
- **MQTT broker host: a typo that Nightlight accepted but the MQTT library read as a different host is now refused when you press Save (#641).** A host with a line break or other invisible character inside it, or with `;`, `'` or `%20` (for example `broker%20x` with port 8883), passed the check, was stored as typed, and then connected to something else (`broker` on port 1883, say). The host now has to be letters, digits, `.`, `-` and `_` (an internationalised name still works, sent as its ASCII form) or a bracketed IPv6 address, after surrounding spaces are removed; the error message names the host with any invisible character spelled out. Every host that worked before (underscore, dash, bracketed IPv6, mixed case, punycode, trailing dot) is still accepted. Tests only (#643): the port-only save over a bad stored host, a stored port of 0 meaning 1883, the client being cleared after a failed connect, and the ntfy report body being sent byte for byte are now pinned.
- **Developer tooling (tests only, not part of the image): the "return from the main stream to the sub stream" test file no longer fails at random on a busy machine (#650).** It failed in roughly half of the runs made on a loaded 4-core machine (14 of 30 runs under coverage with the CPU saturated), which could turn the core coverage check red for no reason. Three timing assumptions were removed from the tests, with no production code and no assertion changed: a case that queued a script of sub-stream answers now waits until every answer has been taken and decided on, instead of sleeping for the number of check intervals it expected (a slow answer makes the next check a skipped one, so the old sleep ended with the script half-eaten and the next script's answers were added to the leftovers); the case that pins the 600 ms gap between two returns now moves a frozen clock by hand instead of timing the gap with a stopwatch that started late; and the quiet-gate edge case no longer computes its boundary as `start + 400`, which in floating point reads back a hair short of 400 ms whenever the sum crosses a power of two (it did that about 51 seconds into a full run), so the gate stayed shut. A new case reproduces that last one deterministically.
- **The two-factor backup codes can no longer be lost to a stray tap (#557).** They are shown once and never again, but the dialog closed on a tap outside the card (easy to do on a phone), discarding them and leaving two-factor on with no way back in if the authenticator was lost. That dialog now has no ✕ and ignores a tap outside it (and Escape, should dialogs ever learn to close on it); the only way out is **I've saved them**. The shared `Modal` gained an opt-in `dismissible={false}` for this; every other dialog is unchanged.
- **Developer tooling (the mutation script, not part of the image): the recovery after a killed run no longer
  overwrites a later edit, and a control mutant can no longer be silently ignored (#642).** The restore journal
  now records a hash of the mutant it wrote; the next run restores a file only if it still holds exactly that
  mutant (or is already the original), and otherwise stops with a message naming the file and leaves it and the
  journal alone, where it used to write the saved original over whatever the file held and report success. A
  journal written by an older version has no hash, so it restores only a file that is exactly a mutant the
  current catalogue makes of the saved original, and says so. The "no longer leaves a mutant in the source" claim
  of the previous entry holds only once the script runs again after a hard kill, because nothing else reads the
  journal. Separately, one control mutant was spelled `"control"`, a value the script did not recognise, so
  killing it did not void the run; it now reads `"survives"`, and a catalogue entry whose `expect` is not
  `killed`, `survives` or `equivalent` fails `--check` (and therefore CI) and stops a run before it starts.
- **Push alerts no longer stop for everyone once 501 or more devices are registered (#546).** Firebase accepts at most 500 messages per request and the server used to send one request for every device, so past 500 the whole send failed and no device got an alert (and dead tokens were never pruned). The server now sends in batches of up to 500, one after another; a failing batch is logged (`[push] send failed for batch N/M`) and the rest are still sent, and the `[push] alert sent to X/Y device(s)` line counts every batch. Still open: nothing yet limits how many tokens one account can register (the other half of #546).
- **A `CLIPS_DIR` with a trailing slash (e.g. `/recordings/`) or a relative path no longer breaks clips (#545).**
  Clips, recordings and timelapses were still written, but never played back (404) and never deleted, while
  retention reported success: the files stayed on disk and the disk filled up unnoticed. `CLIPS_DIR` is now
  normalised once where it is read (trailing separators removed, a relative path resolved against the working
  directory, a blank or whitespace-only value treated as unset), so playback, deletion and the path-containment
  checks all agree. The path-traversal protection is unchanged. A clip folder already affected needs nothing
  but a restart: files written earlier are served and cleaned up normally from then on.
- **The morning review (the "Was this right?" screen) now says so when the app's timezone setting could not be loaded, instead of waiting for ever (#512).** Its times are always home time, the timezone set in Settings, never the phone's or the browser's. The buttons that send a time (**That's right**, **Not quite…**, the time fields and the frame buttons) already stayed greyed out until that setting arrived, so a time could no longer be saved in the wrong zone; if the setting failed to load, though, the page said "Waiting…" for the whole visit. It now shows an error saying the setting could not be loaded and to reload the page, and the event answers and **No one was in the bed** still work. Tests only for the rest of #512: the issue's two repro rows (a frame button tapped before the setting arrives) are now replayed through the real settings provider with a request that resolves late or fails, asserting on the exact body sent to the server.

## [0.35.1] - 2026-10-10

### Changed

- Dependency maintenance: **ws 8.21.3 → 8.22.0** (the WebSocket library behind two-way talk), and the build/test
  tooling **vite 8.2.2 → 8.3.4**, **vitest and @vitest/coverage-v8 5.0.1 → 5.0.2**, **jsdom 30.0.1 → 30.1.1**. No
  behaviour change intended: ws 8.22.0 adds a `protocols` option and stops a `close()` call with invalid
  arguments from leaving a socket half-closed, neither of which Nightlight relies on, and a new backend test now
  loads the real ws library (nothing did before). The vite advisories fixed in 8.3.3 concern the Vite dev server
  only, which is not part of the deployed image.

### Fixed
- **A night's morning wake changes by itself less often as the morning goes on (not never).** When a child's
  real exit left no "got out of bed" and a parent then handled the bed, the wake read the start of the activity until
  the last logged exit had 20 quiet minutes, then moved to that exit (2026-10-05: 06:25 became 07:51). A
  confirmed exit later than the start of the activity is now set aside when the bed was **strictly quiet for 20
  minutes or more** in between (one minute of movement or of no reading breaks the stretch), and the wake stays
  at the start of the activity; the set-aside exit is still kept as the night's shadow wake. Nothing changes
  for an exit earlier than the activity, a child already quiet at the window end, a night still in progress or
  a night the bed barely moved. Replayed over 60 nights, the share whose wake still moved by more than 15
  minutes with the clock fell from 12 to 5 on staging and from 17 to 10 on production. **Calibrated on two
  children in one house with no untouched validation set; a night that is already final (about 3 hours after
  its window closed) or corrected is not recomputed on its own.** Not fixed: the 2026-09-16 shape (no
  20-minute quiet stretch before the later exit), a wake that still moves because the empty-bed scan switches
  to a different exit as the morning goes on, a child who got out, came back and left again later (reported
  at the first exit), and a bed zone or camera that reads a stirring child as quiet (reported early).
  KNOWN-ISSUES.md ("A morning wake that changed by itself as the morning went on") has the evidence and the
  limits (#509).
- **ntfy alerts no longer stop for a camera or child whose name contains a line break.** A stray newline
  pasted into a name made every ntfy alert for it fail silently as "send failed (network)" while the other
  channels still worked. In the title (and in the message when a snapshot is attached, because it then travels
  in a header too) a line break or other control character is now sent as a space. The message body keeps its line breaks, so the multi-line
  nightly sleep report is unchanged (#551).
- **Saving a child with a name that is not text returns a readable error instead of a failure.** Creating or
  editing a child through the API with a number, list or object as the name answered with a server error whose
  message Cloudflare strips; it is now a 400 "Name must be text". Leaving the name out of an edit, or sending
  it blank, behaves as before (#541).
- **A mistyped MQTT port can no longer lock you out of Nightlight.** Saving a port outside 1-65535 (for example
  `188333`, one digit too many) stored it, failed with a server error, and then made the container exit on
  **every** start, so the Settings screen that could fix it was unreachable; the only cure was editing the
  database by hand. The port must now be a whole number from 1 to 65535 (blank still means 1883) and the host a
  plain hostname or address, and a bad value is refused when you press Save with the reason, **before anything is
  stored**. A bad value that is already stored (from an older version) no longer stops Nightlight starting: it logs
  `[mqtt] Not connecting: <reason>`, leaves MQTT off and keeps running, so you can correct it in Settings → MQTT
  (#543).
- **Developer tooling: a killed mutation run no longer leaves a mutant in the source, and a drifted catalogue is caught
  in CI.** `node scripts/mutate.mjs` now writes a restore journal (`scripts/.mutate-restore.json`, git-ignored) before
  it mutates a file; Ctrl-C, SIGTERM and SIGHUP restore the file and stop the whole test process tree, and the next
  run restores from the journal after a hard kill (Windows cannot catch SIGTERM, so there the journal is the only
  protection) (#599). A mutant that runs no test now aborts the run instead of being printed as SURVIVED, and a
  new CI test checks that every catalogue anchor still occurs once and every `namePattern` still selects a test
  (#604, #575). A catalogue entry may be written with LF or CRLF line endings whichever the checkout uses (#597).
  Not a product change: nothing in the app or its data is affected.
- **Developer tooling: the mutation script can score frontend mutants again.** vitest 5 no longer prints its JSON
  report to stdout, so `node scripts/mutate.mjs` read nothing and all 103 frontend mutants ended ERROR whatever the
  mutation did. The script now has vitest write the report to a fresh file in the OS temp directory
  (`--outputFile`), reads it back, and deletes it; a missing or malformed report is still ERROR, never a verdict
  (#520, #503). Not a product change: nothing in the app or its data is affected.
- **Developer tooling: the test suites can now be run as if it were next month, and a dozen front-end tests that raced
  a slow request were fixed.** `cd backend && npm run test:future` (and `NIGHTLIGHT_CLOCK_SHIFT_DAYS=365 npm test`
  in `frontend/`) moves `new Date()`, `Date.now()` and SQLite's `datetime('now')` forward by a number of days or to an
  ISO instant, and `NIGHTLIGHT_CLOCK_TZ` changes the zone, to find fixtures with a shelf life before the calendar
  does (the #534 shape); a new weekly CI job, `future-clock.yml`, runs both suites at +30 and +365 days. No test
  was found failing under any shifted clock (month ends, a leap day, four DST changeovers; details in the PR). The
  audit's finding was the other kind of time-dependence: `NIGHTLIGHT_TEST_LATENCY_MS=10 npm test` makes mocked
  requests take 10 ms, which failed 11 tests that read a control before its data arrived or clicked a button that was
  still disabled; they now wait for the value or for the button to enable. Not a product change (#570).

## [0.35.0] - 2026-10-06

### Added
- **The log now says when a hole in a camera's readings sends the wake watcher's settling back to zero.**
  Wake clips are only recorded once the watcher has seen 15 consecutive quiet minutes, and one missing minute
  restarts that count, so a camera that drops a minute more often than about every 15 minutes never starts
  watching and records no wake clips; until now that was silent, and looked the same in the log as a child who
  never settled. A restart that cost real progress now logs `[wake] "<camera>" settling restarted: readings N
  min apart after M quiet minute(s)`, **at most once per camera per 15 minutes of the camera's own minute
  labels**: restarts held back by that limit are counted onto the next line (`; K more since the last such
  line, the longest after M quiet minute(s)`), and one still pending when the camera starts watching or its
  window closes is not printed.
  Nothing else changes: **when the watcher starts watching is exactly what it was**, no setting was added, and
  a forward jump of the server's clock writes the same line as a dropout. Read it in KNOWN-ISSUES.md ("A wake
  recording does not bridge a gap in the readings"); restart lines repeating with no `settled` line after them
  are the evidence for whether the 15-consecutive-minutes rule is too strict (#590).
- **A "WebRTC UDP Port" setting, so a second instance no longer needs a hand-typed MediaMTX override.**
  Running staging beside production on one server needs each instance on its own WebRTC UDP port, which
  meant adding `MTX_WEBRTCLOCALUDPADDRESS=:8190` yourself: a leading colon nothing explained, and in
  Unraid's "Add Variable" dialog the name went in the wrong box, so MediaMTX silently stayed on `8189` and
  remote Low latency never connected. Set `WEBRTC_UDP_PORT` (the **WebRTC UDP Port** field in the Unraid
  template, `.env.example` and `docker-compose.yml`) to a bare number: **1-65535, no colon, blank =
  `8189`**; the colon is added for you and a pasted `:8190` is accepted. An invalid value is ignored with
  a warning in the log and `8189` is used, rather than being handed to MediaMTX, which would exit and
  restart forever. The raw `MTX_WEBRTCLOCALUDPADDRESS` override still works (for a bind address a bare port
  cannot express) and **wins** if both are set, and `docker-compose.yml` now forwards it. The README and
  the Unraid **Public Host** description now also say that `PUBLIC_HOST` must be a DNS-only name or an IP,
  never a Cloudflare-proxied one: the proxy carries neither UDP nor port `8189`. Existing installs are
  unchanged. The Unraid template only updates for new installs; on an existing container, add the
  variable by hand (Key `WEBRTC_UDP_PORT`).
- **The morning review now records "In bed" separately from "Fell asleep".** On a bedtime-story night a
  child can be put down half an hour before they fall asleep, and the review had no way to say both: its
  only frame button, **Put down here**, set the *asleep* time, so marking the put-down overwrote an asleep
  time the detector had right (found correcting a real night: put down 18:49, asleep 19:13, and the card
  ended up saying asleep 18:49). A recorded *got into bed* event now has two buttons: **Put down here**
  fills a new **In bed** time and never touches the asleep time, and **Asleep here** fills "Fell asleep". A
  short line above the event list says which is which. A corrected in-bed time moves only the "in bed"
  time. The asleep and wake-up times the form saves alongside it (as your confirmation) no longer
  recalculate the total asleep on a screen that was already showing those times; a screen recalculates
  only where a saved time differs from its own, which is normally a time you changed (the README explains
  when the review page and the child's card start from different versions of the night, and what that
  does). Tapping a picked frame's button a second time now undoes the pick and puts the field back as it
  was, for all three buttons (it
  used to leave the frame's time in the field and save it). The card, detail page and receipt ("You said in bed 6:49, asleep 7:13 to 6:37") show your in-bed
  time next to your asleep time. "In bed" can't be saved later than "Fell asleep" (a picked frame may be
  up to a minute after a typed asleep time), or, when the review is left with no asleep time (none given,
  or "Fell asleep" emptied), later than the asleep time the night already has; "Fell asleep" can't be
  later than "Got up for the day" either, or, when you give no wake-up time, later than the wake-up time
  the night already has. Each is checked against what was saved before as well as what is being saved, a
  refused save stores nothing, event answers included, and a later note, event answer or dismissal is
  never refused because the night changed after you answered. Reviews saved before this are kept as they
  were: none is reinterpreted as an in-bed time. Nothing here assumes a particular house, child or
  timezone. Details in the README's morning-review section.
- **The morning review can now say "No one was in the bed" for the whole night**, not just correct a
  time. Previously the only option was to type times, so a night the detector scored as hours of sleep
  in an empty bed could only be saved with nothing in it. The new option sits next to the usual times on
  the review screen ("Was this right?") and, once saved, changes the child's card and the sleep detail
  page to say "You said no one was in the bed" instead of the detector's night — the same way a corrected
  night already shows your own times instead of the detector's. It is reversible ("Someone was in the
  bed" undoes it), and per-night: it never assumes a particular child, camera or timezone.
  - The detector's own answer for that night is kept, never overwritten — a future improvement still has
    it to compare against, and un-flagging restores it exactly. What is **not** restored is any time you
    had typed before flagging the night: the flag clears them, so after an undo you may need to re-enter
    them, and until you do, the morning card shows neither "ask" nor "done" for that night (a stated
    limit, not a bug).
  - The night's timelapse and any recorded transition frames are **kept**, unlike a night the detector
    itself scores empty (which discards its frames) — the flag is reversible and a tap here should never
    destroy video that undoing it could not bring back.
  - Excluded from the sleep ↔ temperature insight averages, and its automatic "up at such-and-such" push
    is skipped — a push already sent cannot be recalled, but no further one goes out for a flagged night.

### Changed
- **Neutral example text in two form fields.** The child form's name field now suggests "Alex", and the camera
  form's MQTT topic example reads "zigbee2mqtt/Child B Room Temp"; both used to show a real person's first name
  as the example. Placeholder text only: nothing is saved or behaves differently. The add-camera screenshots
  under `docs/screenshots/` were repainted to match.

### Fixed
- **Wake clips no longer count minutes whose video nobody saw** (issue #588). When a camera's video stalls
  while its microphone keeps working, the live wake watcher read each minute of sound as a watched minute: a
  quiet one counted toward the 15 quiet minutes it needs before it starts watching, and a loud one counted as
  activity, so a noise during a stall could complete a wake that the sleep timeline (which has called those
  minutes unknown since #508) does not show. Now such a minute, on a camera that has delivered video since the
  server started, is a minute the watcher did not see, exactly as on the timeline: no progress toward starting
  to watch, not activity even when loud, and a pause inside a wake like any other. A wake in progress still
  ends at the 4th minute without activity, the same minute 4 quiet minutes would end it, and the log then says
  `run ended (video not observed; readings N min apart)`; if the server's clock steps back during a stall, the
  first stalled minute that shows the step ends the run (`run ended (the clock went back)`), as a minute that
  was read always did. A camera with no video at all keeps using its sound, as before. In about 30 days of
  stored minutes from two cameras in one house (measured 2026-10-05) there were 263 such minutes in one
  database (97 of them loud enough to count as activity) and 807 in the other (251 loud). Known limits, in
  KNOWN-ISSUES: a camera already stalled when the
  server starts counts as having no video until its first frame; a minute made only of repeated frames still
  counts as watched live (no such minute in the stored data); a child crying through a stall is not recorded
  as a wake; the bed in/out rules are unchanged. Details in `docs/recording.md`. Nothing here assumes a
  particular house, child or timezone.
- **A parent at the bed after a child got up no longer moves the morning wake hours later** (issue #598). A
  *got out of bed* logged within a minute of a *got into bed* is set aside as the same climb-back-in read
  twice, but only if the bed then shows the child is really back. That proof was any 3 minutes of movement
  in the 2½ hours after the return, and a parent stripping or tidying the empty bed provides plenty: on a
  real night a stray *got into bed* 51 seconds before a child's real 07:12 exit, plus a parent at the bed an
  hour later, set the real exit aside, and the stored wake moved to the next exit, 09:27, once that one was
  confirmed. The proof is now **6 minutes of slight movement** (the level a still sleeper produces, below
  what counts as the child moving) in those 2½ hours; bigger movement no longer counts. Measured on every
  stored night of two cameras in one house: the exits wrongly set aside had 0-3 such minutes, the ones a
  review confirmed were rightly set aside 10 or more, and any threshold from 4 to 10 gives the same results
  there. On the measured nights, every night that changed moved earlier (in principle a night can also move
  later: a real exit that used to be set aside is now found), and its wake count and sleep totals change
  with it. Known limits, in the README and KNOWN-ISSUES: a child who climbs back in and lies stiller than
  that, or really gets up again within about two hours, or a camera that only registers bigger movement,
  gets a wake that is too early (never a missing one); a camera whose EMPTY bed reads faint noise at that
  level is not helped by this (and is no worse than before); one production night moved 46 minutes earlier
  with no way yet to tell which time is right; and a too-early wake with no stray *got into bed* is not
  fixed by this. The same check before a mid-night trip, and the check on a return straight after a *got
  out of bed*, are deliberately unchanged. Saved nights keep their old answer until an admin uses
  **Recompute this night**.
- **A wake clip now starts at the wake's first moving or noisy frame, not up to a minute after it** (issue
  #412). Since #447 the clip began 3 seconds before the END of the wake's first active minute, so it started
  up to 57 seconds (about 27 on average) after the first frame and could miss the opening it exists to show
  (#447's entry said "starting them at the first moving frame is #412": that is now done). The clip now opens about 2 to 3
  seconds before the first frame that was over the same motion or sound threshold that makes a minute active,
  or at the oldest footage the recording buffer still holds, if that is later: a continuous buffer of about 70
  seconds or more reaches the first frame, a shallower one starts the clip up to about a minute minus its depth
  after the first frame (roughly 22 seconds with a 38 second buffer, 37 with a 23 second one; derived, about 4
  seconds either way). A clip is not anchored earlier than the footage the buffer really holds (that would leave
  nothing to cut and fail it); where the buffer has a gap so that no footage at all falls in the clip's window, the old start
  (the end of the first active minute) is used, as before. The log says when the buffer cost the opening: `[wake]
  "<camera>" the buffer reaches back only to N s after the first movement: the clip starts there`. The clip's
  recorded start is the clip's planned first frame (3 seconds before the first moving or noisy one; with an almost empty buffer, up to 3 seconds before the first footage it holds), so it can be a few seconds before the wake's minute on the
  timeline; the review page still pairs them. Which minutes count as a wake, what is recorded and what the
  sleep numbers read are unchanged. Details in `docs/recording.md` and KNOWN-ISSUES ("Where a wake clip
  starts"). Nothing here assumes a particular house, child or timezone.
- **A camera with motion alerts off (or MQTT/ONVIF motion) now keeps sampling until 3 hours after the
  sleep window closes, so the morning wake can be found** (issue #353). Its motion leg runs only to feed
  sleep tracking, and it used to stop 5 minutes after the window ends, although the sleep numbers look for
  the morning departure up to 3 hours after it: that departure was never observed, so such a night had no
  wake time. A bedtime shortly after midnight (a window opening 00:00 to 02:59) is now also sampled from 3
  hours before it, which is the previous evening; before, that lookbehind was missed. The 3 + 3 hours are
  the sleep detector's own, and are real hours across a daylight-saving change. The cost is about 3 more
  hours a day of one low-resolution video decode for such a camera (15 hours a day becomes 18 for a
  19:00-07:00 window; CPU not measured). A frame-diff camera with motion alerts on already samples around
  the clock and is unchanged, and so are the timelapse, wake clips and the wake watcher. The morning
  review for such a camera still has no events past about 3 hours after the window's end. Details in the
  README ("When the motion camera samples") and KNOWN-ISSUES. Nothing assumes a particular house or
  timezone.
- **A garbled ffmpeg log line no longer leaves the sound `[obs]` measurement blind for hours** (issue #573).
  The `[obs]` line's sound side could suddenly read `observed=0 unknown=4500 side=unavailable` and stay that
  way until the camera reconnected or rebooted, while the sound detector itself kept working (`[sound]`
  level lines printed, alerts fired, stored `sound_windows` stayed at about 300 a minute). The cause was one
  timestamp line in ffmpeg's output with another message glued onto its end (the muxer's `Application
  provided invalid, non monotonically increasing dts`): the parser threw the whole line away although the
  part it needs was intact, and one lost line blinds the rest of that ffmpeg run. It happened about once per
  camera per day on a two-camera install and was seen on a production install. Such a line is now
  recovered (sound only), and the glued message is still logged exactly as before. Nothing the detector
  decides or stores changes: nothing reads the sound side of `[obs]` yet, so this only fixes what the
  line says. A timestamp line that is truly lost still blinds the rest of its ffmpeg run, as designed, but
  now logs one warning when the run goes blind, at most once per camera per 15 minutes (`[obs] "<camera>"
  sound gen=N timestamp sequence broke (<why>) …`), so a blind measurement can be told from a dead microphone. Motion timestamp
  lines are not changed. See KNOWN-ISSUES, "The `[obs]` line".
- **Motion sensitivity no longer changes which bed exits and entries are recorded** (issue #368). The
  sensitivity slider set one threshold that the motion alert and the out-of-bed / into-bed detection
  both used, so tuning how many notifications you wanted also changed the stored `out_of_bed` and
  `into_bed` rows that sleep analysis reads as bedtime and wake evidence, and a camera that only feeds
  sleep tracking (MQTT or ONVIF motion, or motion detection off) used a sensitivity whose slider the screen
  does not show. The alert keeps the slider exactly as before; exits and entries now use a **fixed 1.19% of
  the zone**, which is the value the slider gives at 90. **Differs from the neighbours:** the detector's
  return to the Low stream (#500) waits until the room has been quiet by both definitions on a camera that
  alerts (the alert's and the exit rules'), and by the fixed one alone on a camera that does not; a camera
  with no bed zone that alerts keeps only the alert's definition. At the default sensitivity (50) "quiet"
  now means under 1.19% in both channels instead of under 5.15%, so a picture with 1.19-5.15% noise (a fan,
  a curtain, infrared noise) keeps the detector on the main stream for as long as that noise lasts (the
  return has no forced timeout). **What you may notice:** if your
  sensitivity was not 90, the exits and entries recorded from now on can change, in either
  direction: below 90 (the default is 50, 5.15%) the threshold goes down, so movements the old threshold
  ignored now count, which can add exits and entries and can also cancel a pending exit (a movement of 1-5%
  of the zone, such as a child settling, now cancels it), so the totals can move in either direction; above
  90 it goes up. Whether that is better for your reported sleep is not known. 1.19% was calibrated in one house, is not derived from your room, and
  there is no setting for it; a noisy room can no longer be quieted for sleep tracking by lowering the
  sensitivity, so redraw the detection zone. Stored rows and sleep nights already computed are not
  rewritten. See KNOWN-ISSUES.md and the motion sensitivity row of docs/notifications.md.
- **A motion alert can no longer fire sooner than the Motion cooldown after the last one just because the
  detector restarted** (issue #454). The time of the last frame-diff motion alert lived inside one run of the
  detector's ffmpeg, so every relaunch (a camera reconnect or "stream ended", a transport restart, the detector
  watchdog's kill, the return to the Low stream) started a cooldown from zero, and sustained motion could alert
  again straight away. It is now kept per camera for as long as the server runs, so those relaunches, and the
  detector being started again by a detection-settings save, any camera edit (a rename too), assigning the
  camera or switching it off and on, all keep it. **Differs from the neighbours:** it is **lost when the server
  itself restarts** (nothing is stored; a container that restarts nightly can alert once more per camera per
  restart, only if motion is sustained within the cooldown of the last alert); the **sound** cooldown was
  already kept across an ffmpeg relaunch and is not changed here; MQTT and ONVIF motion keep their own
  cooldowns; and the bed-exit/entry rules (their 2-minute pause and a pending exit) still start afresh on a
  relaunch. **What you may notice:** after changing a motion setting, the next alert is no longer immediate,
  so to retest wait out the cooldown (60 s by default; 1 s minimum, the form allows up to 3600 s) or set a
  short one. A one-way backward step of the server's clock now silences the frame-diff alert for at most one
  cooldown (it used to be the step plus a cooldown); a step back followed by a correction forward can let one
  alert through inside the cooldown, and a clock that jumps by hours between frames can alert repeatedly (a known
  limit, not what time sync does); the other cooldowns are unchanged. A deleted camera's time is
  forgotten with it. No number or threshold was added or changed. In 30 days of one house's saved data no
  two motion alerts were closer than the cooldown and no relaunch followed an alert within 60 s, so no stored
  alert or sleep number changes. An ffmpeg exit and any restart of the detector by a settings save or camera
  edit re-armed the cooldown at any setting; the watchdog kill and the return to the Low stream only mattered
  with a cooldown above about 70 s and 95 s.
  Details and limits: [KNOWN-ISSUES.md](KNOWN-ISSUES.md), "What a restart keeps", and
  [docs/notifications.md](docs/notifications.md).
- **Wake clips no longer treat a gap in the camera's readings as part of one wake** (issue #448). The live
  wake watcher counted readings instead of minutes, so five active minutes spread over about forty minutes of
  mostly missing readings were recorded as one wake, while the sleep timeline (which counts minutes) showed none.
  A wake now bridges at most 3 minutes with no active reading, whether the camera reported them quiet or
  reported nothing, the same rule and the same constant as the nightly job, so two qualifying bursts of
  activity either side of an outage are two wakes and two clips. The watcher also starts watching only after
  15 *consecutive* quiet minutes that were actually reported (a missing minute restarts the count), where
  before 14 quiet minutes, a long outage and one more counted as 15. This is deliberately stricter than the
  sleep timeline's own "settled" rule: the cost is that a camera that drops a minute more often than about every
  15 minutes never starts watching and records no wake clips. On the saved 30 days of two cameras in one house,
  replaying the old and the new rule, the start of watching differed on exactly one night in four camera-months
  (8 minutes later), so a night is rarely delayed; unknown on other installs. An already-watching watcher is
  not stopped by a gap. A server clock that steps backwards by more than about 2 minutes (smaller steps were
  already absorbed) now ends the run in progress, and restarts the count toward watching if the watcher was
  still settling, instead of silently mixing the repeated minutes in; a repeated minute is counted once. The
  wake clip's ring hold is still released when a run ends, and a late clip-cut can no longer release the hold
  of a newer wake. A wake that starts after a gap has its clip anchored at its own first minute. The 3, 5 and
  15 are the same numbers as before: the nightly job's own constants, shared with the live watcher (a retune
  moves both), tuned on nights from two cameras in one house and not validated elsewhere. No stored sleep
  number changes: only the wake clips can differ (fewer for sparse activity, more where one run used to span
  an outage). Known limits are in
  [KNOWN-ISSUES.md](KNOWN-ISSUES.md), "A wake recording does not bridge a gap in the readings".
- **Camera history no longer shows a detector restart that did not happen** (issue #578). When a detector
  stopped receiving video or audio, the detector watchdog wrote "detector restarted by the detector watchdog"
  (and a `[WARN]` log line) *before* asking for the stop, and never checked whether the stop was refused (for
  example because the motion detector was already on its way back from the main stream to the Low one). Now the
  row and the `[WARN]` line follow the answer and name only what happened. A refused stop writes no row and one
  `[INFO]` line containing `lever refused` (and the likely reasons); if a stream restart was requested in the same step, the row says only
  that. A refused stop still counts as an attempt, so it still advances the backoff (1, 2, 4 ... 30 minutes)
  and, for motion, the second attempt still asks for the stream restart (stated in KNOWN-ISSUES.md as a limit).
  The row wording `no data through N restart(s)` is now `N attempt(s)` for the same reason. The sound detector
  is covered the same way. Nothing here assumes a particular camera, child or timezone.
- **A motion alert or a bed exit/entry is no longer confirmed across a gap in the camera's video** (issue #452).
  Both used to count *time elapsed* rather than video received: motion that was active, then silent for 20 seconds,
  then active again was alerted on at once as "sustained", and a single quiet frame arriving after a long hole
  confirmed a bed exit or entry as if its 6 quiet seconds had been watched. Now a frame that reaches Nightlight
  after a gap (longer than 1.5 s, or 5 times the camera's own frame interval if that is larger, learnt only
  once 9 intervals are held so a lone stall right after a start cannot widen it) restarts the count: a motion
  alert needs its *Motion confirm* time of frames received after
  the gap, and a pending exit or entry needs its full 6 seconds of received quiet. A pending exit or entry is
  restarted, not cancelled, so a real exit during an outage is still recorded, just later; activity on the
  first frame after the gap still cancels it, as before. A restart is logged (`motion run restarted` /
  `confirmation restarted`, with the length of the gap), only when something was actually waiting.
  *Motion confirm* 0 still alerts on the first frame. **Differs from the neighbours:** candidate opening, the
  bed/outside links, the alert cooldown, sound alerts, stored counts and peaks are unchanged, and a stored
  `out_of_bed`/`into_bed` after a gap is stamped later, with a `peak` and `out_frames` that can differ. The
  numbers (1.5 s, factor 5, 16 intervals, 9 held) are chosen, not measured. A camera that keeps stalling confirms
  more slowly (expected wait, in seconds of received video, about 7 s for the 6 s exit with 3.3 gaps a minute,
  38 s at 30 a minute, 400 s at 60 a minute, assuming random gaps of 2-3 s; in wall time roughly 8 s, 75-90 s and
  1100-1400 s), and gaps more frequent than once per 6 s of received video starve a pending exit: there is no
  cap on restarts (a follow-up decision). A healthy camera at its normal rate never prints the restart lines. A
  cold camera that delivers every 2 s restarts a pending exit or a motion run about 9 times before its bound has
  learnt: a candidate pending in the first ~18 s after a detector (re)launch confirms at about launch + 24 s, and
  sustained motion alerts at about 24 s instead of 6 s (up to ~18 s later than before; a warm camera is
  unchanged, intermittent motion is unaffected). After a slow phase the bound also stays wide until 8 fast
  frames have arrived, so a stall shorter than 5 times the old interval in that window is not seen. Per
  candidate a confirmation is never earlier than before (per stored row it can differ). A stall ffmpeg fills with
  repeats as it happens is not caught. Details and limits: [KNOWN-ISSUES.md](KNOWN-ISSUES.md), "A motion alert or a bed
  exit/entry is not confirmed across a gap in the video".
- **Motion detection now goes back to the Low stream after an outage, instead of staying on the main stream
  until it next restarted** (issue #500). A motion detector waits up to 45 seconds for the camera's Low
  (sub) stream, then settles for the main stream. After any outage longer than that (a scheduled camera
  reboot, a Wi-Fi drop, a server restart) both streams return within about a second of each other and the
  main one is usually first, so the detector stayed on it, which could be a day or more, and nothing said so.
  Every motion threshold was measured on the Low stream, and the main one costs more CPU. A detector that
  fell back now says so in the log (`reading the MAIN stream`) and, once the Low stream has been ready on 3
  checks 20 seconds apart **and** neither the bed nor the area outside it has moved for 90 seconds, relaunches
  itself onto the Low stream (`returning the motion detector from main to sub`), at most once per 10 minutes.
  The switch is an ordinary detector relaunch: about 5 seconds with no motion samples, the bed-transition
  rules (a half-seen exit or entry, and the 2-minute pause after a logged one) start afresh, while the motion
  alert cooldown (issue #454) and the belief about whether the child is in bed are kept.
  The 90-second quiet period is derived from the bed-exit rules so a switch cannot lose an exit. The numbers
  are fixed, not settings, and were chosen rather than measured. A camera with no Low stream, and the sound
  detector, are unchanged. See KNOWN-ISSUES for the limits.
- **A muted or silent microphone is now recorded as a quiet room instead of as missing sound, and silence
  between separate noises no longer adds them up into a sound alert** (issue #453). When a microphone
  delivers digital silence (every audio sample exactly zero: a muted or gated microphone, or a codec that
  encodes silence that way), each 200 ms window of it was thrown away as if nothing had been heard. So the
  sleep timeline stored no sound for those minutes; a sound detector reconnecting during the silence could be
  stopped as "does this camera have a microphone?"; and the silence between separate noises was skipped, so a
  few short noises seconds apart could average out as one long loud sound and send an alert that the same
  noises in an ordinary quiet room would not. A silent window now counts as heard and quiet, exactly like a
  reading at the room's own learned ambient level: it is stored as 0 over ambient and included in the
  minute's sound average and spread, it dilutes the alert's average over the **Sound confirm** time (4 s by
  default, 0–30 s) like any quiet moment, and it never counts toward "no microphone". A minute of nothing but silence now writes a per-minute row (sound 0)
  even with no movement, where before it wrote none; a stream that delivers no audio at all still stores
  nothing, so the two stay distinguishable. The `[sound]` level line keeps printing for a silent microphone
  (`peak=?`). Sleep numbers are unchanged (a minute only counts as noisy above 6 dB over ambient, and a minute
  without video is not used); the live wake check now hears a silent minute as a quiet one, as it already did
  a quiet room. No setting or threshold changed. Known limits (silence cannot teach the app a room's ambient
  level, and short bursts of sound between silences may never teach it one; silence never lowers the level,
  though a long loud sound can still be absorbed into it just after the sound stops; and stored per-minute
  sound averages from before and after this change are not comparable): [KNOWN-ISSUES.md](KNOWN-ISSUES.md),
  "A muted or digitally silent microphone is recorded as a quiet room".
- **A detected wake-up after midday, or asleep time before midnight, is saved on the right day in the
  morning review.** A time in the review is dated by the clock: before 12:00 is the morning after the
  night's date, 12:00 or later the night's own evening. But the app's own times can fall on the other side
  of that line: a wake-up after midday when the sleep window ends after 09:00 (a wake-up is looked for up
  to 3 hours past the window's end), or an asleep time before midnight when the window opens just after
  it (an asleep time is looked for from 3 hours before the window opens). **That's right**, or saving the
  form with that time left as it was, then put it a day off, so the corrected night ended before it began.
  Now a time saved exactly as the app showed it is saved as that exact time, as long as it is one the app
  could have worked out for that night (inside the child's sleep window widened by those 3 hours each
  side); anything else is dated by the clock as before, so a time sent from outside the app can at most be
  moved to another day inside that same span, never to an arbitrary one. The same goes for the hour that happens twice on the night the clocks go back:
  the app's own time in it keeps the occurrence the page showed, instead of whichever one the timezone
  arithmetic picked (the second at or east of UTC, the first west of it), which could be an hour off. A
  time you type yourself is still dated by the clock (a known limit in the README). Any timezone, any
  install.
- **A night you have corrected is no longer recalculated afterwards.** After a parent corrected a wake
  time, the nightly update kept re-saving the night for up to about 3 hours after its window closed and
  never looked at the correction, so the corrected night's total asleep and wake-ups could change hours
  later (seen when a bed was changed after the corrected wake-up). Now any correction in the morning review
  (an in-bed, asleep or wake time, "No one was in the bed", or a plain **That's right**) **locks** the
  night's saved summary: the nightly update leaves it alone and **Recompute this night** refuses it
  (`409`, `reason: "reviewed"`; the dialog says the night is locked). So an early rough pass is not what
  gets locked, saving a correction on last night while it is still being refined first saves it freshly
  worked out at that moment; any older or already-settled night is locked as it is and never re-scored by
  a correction. Editing or removing the correction always works, and removing the last one unlocks the
  night. Answering only per-event questions or dismissing the card locks nothing. A note saved from the
  review form does lock the night, because the form always saves the asleep and wake-up times it shows
  with it, as a confirmation; only a note sent on its own through the API doesn't. The automatic "Sleep
  report updated" push is now skipped after any correction, not only after "No one was in the bed", and it
  no longer goes out late: nothing is pushed more than about 3 hours (at most one 30-minute check past
  them) after the window closed. Before, removing a correction hours later, or a server that had been off
  across the morning, could send "Sleep report updated" for a night the parent had been looking at all
  morning; now that pass only updates the saved summary. Known limits (the locked night is the one worked
  out when you press save, an uncorrected time freezes at its value then, a night corrected before its
  first summary keeps that summary's missing wake-up until you add one, the sleep detail page still works
  the night out fresh, the review page and the card can start from different versions of the night,
  nights corrected before this update are locked as last saved, an old open page can be refused a save
  until reloaded, the repeated hour on the night the clocks go back) are in the README; the notification
  change is in [docs/notifications.md](docs/notifications.md).
- **The morning review no longer saves times in the wrong timezone when used the moment it opens.** Until
  the app has loaded the timezone set in Settings (usually a moment after the page opens, or never that
  visit if loading it fails) it shows times in UTC. Tapping a frame button or typing in that moment kept
  "Fell asleep" and "Got up for the day" in UTC even after the real timezone arrived, and saving then
  stored them: on a Sydney night of 7:13 pm to 6:37 am, 09:13 and 20:37, a wake-up before the asleep time.
  **That's right** sent the UTC times straight away. Now the time controls stay greyed out, with a line
  saying why, until the timezone has loaded; event answers and "No one was in the bed" carry no time and
  work at once. Any timezone, any install.
- **The audio-liveness check no longer reads a failed run as "no audio"** (issue #515). The check that
  decides whether a camera's audio is really flowing counted its probe's output before the output had
  finished arriving, and read a probe that failed to run as "confirmed no audio"; two of those in a row
  restart the camera's transcoder. It now waits for the probe to finish before counting, and a failed run is
  "could not tell", which resets the count. This is a correctness fix for a rare case: the probe reads the
  local MediaMTX and only runs on a stream that was just reported ready, so a failure needs the stream to drop
  in between. A real audio stall, where the stream stays up but carries no audio packets for 6 seconds, is
  caught exactly as before. One visible side effect: when a camera's sound detector has gone quiet and that
  same check keeps failing, the detector watchdog can now restart the sound detector on its usual backoff
  (it appears in the camera's history), where before it left the case to the audio watchdog.
- **A motion or sound detector that stops receiving anything is now restarted, instead of staying silent
  for hours.** A detector's ffmpeg could stay alive and connected while getting no frames at all, and
  nothing noticed: on one install a motion detector got nothing for 4h45 and 8h43 in the same month, both
  times ended only by the camera's daily reboot, and the night's sleep timeline had a hole in it (issue
  #369). A new detector watchdog checks every 15 seconds whether each running detector has written
  anything in the last minute (a still, silent room still counts as writing, so a quiet night never
  triggers it). A dark detector is restarted. If a MOTION detector goes dark again, the Low sub-stream it
  reads is restarted too, or the main stream when it reads that, which briefly interrupts live view (a
  sound detector is only ever restarted itself: its stream is the audio watchdog's job). Attempts back
  off from 1 to 30 minutes. A new detector gets 90 seconds to start delivering. Each restart is one row
  in **Camera history** saying "detector", plus one log line that records where the stream stopped. None
  of it is configurable. The minutes before a restart are still lost from that night's sleep data (issue
  #508). A restart no longer resets the motion alert cooldown either (issue #454, above).
  Details, defaults and limits: [KNOWN-ISSUES.md](KNOWN-ISSUES.md), "A detector was restarted".
- **The sleep timeline no longer counts the pictures ffmpeg repeats during a camera stall as watched
  time.** When a camera stalls, or runs slower than 5 frames a second, the motion detector's ffmpeg
  repeats the last picture to keep five a second going, and each repeat read as a perfectly still room. A
  3-second stall made about 15 of them. The `[obs]` measurement added in 0.34.0 can prove which frames were
  repeats, and those frames are now left out of each minute's stored frame count and average movement
  (`motion_frames`, `motion_level`, `motion_out_level`), so a minute's average can only go up. The peaks,
  which every sleep threshold reads, and motion alerts, in/out-of-bed detection and the sleep numbers are
  all unchanged (issue #493, narrowed: bed transitions and alerts are left to #452). No screen shows these
  three numbers yet; this is groundwork for later sleep-analysis work. Only proven repeats are left out,
  never frames `[obs]` reports as `unknown`, so when its timestamps are unavailable nothing changes. Repeats
  judged after their minute was stored stay counted; since #447 (next entry) that happens only on a camera
  that keeps stalling. Details and limits: [KNOWN-ISSUES.md](KNOWN-ISSUES.md), "A stalled camera's repeated
  pictures are left out of the per-minute motion count".
- **Each minute of the sleep timeline now holds the samples that arrived in that minute.** The per-minute
  motion and sound rows (`activity_samples`) were labelled with the minute a once-a-minute timer fired in,
  and that timer's second depended on when Nightlight started, so a row labelled 19:01 held 19:00:35 to
  19:01:35 on one boot and 19:00:10 to 19:01:10 on the next (issue #447). A row now holds exactly what
  arrived in its UTC minute, and is stored 7 seconds after that minute ends. That wait also lets the stall
  repeats of a minute's last seconds be left out in time: none of a steady camera's stay counted now, where
  about 1 in 12 did. The live wake check hears each minute within a second of its end instead of up to a
  minute later. Each row moves by less than a minute, but on a borderline night a computed bedtime or wake
  time can move by more; nights already stored are not recomputed. Wake clips still start just before the
  end of the wake's first active minute, which keeps them inside the recording ring on every clip setting
  (starting them at the first moving frame is #412). A restart still loses only the minute being received,
  as before: a minute still waiting its 7 seconds is stored on the way out. A new `[activity]` log line
  reports repeats judged too late and clock steps.
  Details and limits (clock steps, stalling cameras, what a restart loses): [KNOWN-ISSUES.md](KNOWN-ISSUES.md),
  "The sleep timeline's minutes are the minutes the samples arrived in".
- **Minutes where the camera's video stalled but its sound kept running are now "no data" in the sleep
  numbers, instead of counted as quiet sleep.** When the motion detector stopped receiving video, the sound
  detector kept writing a row every minute, and every one of those minutes counted as watched and still:
  on one install two stalls (522 and 284 minutes) reported full coverage and hours of sleep nobody saw
  (issue #508; on that install's real nights the change touches only the part of a stall inside the 19:00
  to 07:00 window). A minute now counts as watched only
  if the motion detector analysed at least one real frame in it, whatever the camera's frame rate; a
  minute with no video is treated exactly like a minute with no data at all, and its sound is not used
  (a bedroom mic hears the whole house). What changes on a night with a stall: lower coverage, more
  unknown minutes and less sleep counted; the timeline shows the stall as "No data"; a cry during the
  stall is no longer shown as a wake-up from the noise alone; if the stall covers bedtime, the reported
  bedtime moves to the first quiet minute after the video came back; a night more than half unwatched is
  "no data". **"No one was in the bed" now needs at least 90% of the window watched** (below that the
  night is "no data"), because that answer also discards the night's timelapse frames; this also applies
  to nights with ordinary gaps in the data. The 90% is a first estimate, not a measured value. Nights
  already stored change only when recomputed, and **Recompute** still never turns a scored night into
  "no data": a night stored before this update whose video stalled for most of it keeps its old numbers.
  That refusal is only reachable through the API (the page offers Recompute only on a night that still
  scores); its 409 now says which reason applied instead of always claiming the data aged out, and adds
  `reason`, `status` and `coverage_minutes`. Known limits (a
  frozen picture still reads as a still room; the live wake watcher and bed-transition rules do not use
  this yet): [KNOWN-ISSUES.md](KNOWN-ISSUES.md), "Minutes with no video are unknown in the sleep numbers".

## [0.34.0] - 2026-09-28

### Added
- **A night's sleep now shows when your child went into bed as well as when they fell asleep, and the
  "Was this right?" screen can record who it really was when you answer "No".** On a night with a
  bedtime story or a slow settle, the sleep card and the night's sleep page now show two times, such
  as "In bed 19:47 · Asleep 20:04". "In bed" is the moment they were put down, and "Asleep" is the
  same time the app has always shown, when the room went quiet. The extra time appears only when
  "In bed" is at least a minute before "Asleep". On other nights, and on any night where you corrected
  the bedtime, the card shows just the one time as before, because the recorded put-down may no longer
  match the time you gave.
  - On the review screen, answering "No" to an event in the full list now offers an optional
    follow-up: **Me or another adult**, **They moved in bed**, or **Someone walking by / nothing**.
    This lets later detection work tell a parent leaving the room apart from a child moving, which a
    plain "No" can't. Changing the answer away from "No" clears the follow-up. The "Quick check-in?"
    and "Still moving?" cards don't ask it, because their own buttons already say what happened, and
    neither does the full list for those same events. "That was me" is saved as "Me or another adult"
    automatically.
  - Events recorded before **16:00** (in the app's timezone) on the night's date are now grouped at
    the top of the full list as **Before bedtime (N)**, collapsed. A button there,
    **None of these were a bedtime event**, marks all of them "No" in one tap. The button works only
    after you have opened the group once, so a real nap in there can't be marked "No" unseen. It skips
    any event you have already answered, and any event with its own "Quick check-in?" or "Still
    moving?" card. You can still change any single answer in the group before saving, for example to
    mark a real nap as "Yes". The 16:00 cutoff is a first guess, not a measured value. A night with no bedtime
    information at all shows the list ungrouped, as before.
- **The server log now says, every 15 minutes, what the motion and sound detectors actually observed.**
  Each camera gets an `[obs]` line per detector: how many samples were genuine new pictures or sound, how
  many were repeats ffmpeg made up while a camera stalled, gaps and restarts in what arrived, and how much
  of the time was covered. Where the evidence cannot tell, for example a timestamp line lost beside a
  run of identical pictures, the sample is counted as `unknown` rather than guessed, and every list the
  measurement keeps has a size limit, so a broken stream cannot grow memory. This is a measurement only
  (issue #373): motion and sound alerts, the sleep timeline and every stored number are unchanged, and
  nothing reads the new information yet. The
  detectors' ffmpeg now prints its own per-frame timestamps, which costs about 30-40 parsed and discarded
  log lines a second per camera and 1-2% more ffmpeg CPU. ffmpeg errors are logged exactly as before,
  except that a burst of identical errors is collapsed into one line with a repeat count, and a flood of
  unrecognised output is capped with a one-line summary. Every field is explained in
  [KNOWN-ISSUES.md](KNOWN-ISSUES.md) under "The `[obs]` line".

## [0.33.2] - 2026-09-25

### Changed
- **Library updates.** The Compatibility video player's streaming library (hls.js) is now 1.7.3, the
  ONVIF camera library (used for camera-reported motion and pan/tilt) is now 0.8.3, and the icon set
  (lucide-react) is now 1.47.0. The only visible difference is a slightly redrawn door icon next to
  "Room activity" and "Movement-only estimate" on a night's sleep page.

### Security
- **The MQTT library is updated to fix six advisories in which a malicious or misbehaving MQTT broker
  could crash the app using it or break its connection.** Nightlight uses MQTT for room temperature
  and humidity sensors and for motion reported by the camera itself. The library (mqtt.js) is now
  5.16.0, up from 5.15.2. In the older versions, the broker, or anyone able to tamper with the
  unencrypted `mqtt://` connection to it, could send replies that crash the process, disable the MQTT
  connection for good, confuse it about which topics it is subscribed to, or make it use ever more
  memory. This only matters if you have MQTT turned on.
  No exploit path against Nightlight itself was demonstrated. Upstream details are in the
  [mqtt.js 5.16.0 release notes](https://github.com/mqttjs/MQTT.js/releases/tag/v5.16.0).

## [0.33.1] - 2026-09-24

### Fixed
- **A streaming server that stopped answering could freeze the camera list for five minutes and pile up
  camera restarts.** Nightlight asks its built-in streaming server (MediaMTX) whether each camera is
  delivering video, and those requests had no time limit of their own. If the server accepted a
  request and never replied, the camera list waited up to five minutes, and the camera watchdog
  started a fresh check every 15 seconds on top of the stuck ones. When the server woke up, the
  pending checks all resumed at once and could restart the same camera several times over. Every
  request now gives up after 5 seconds and counts as "unknown". The camera list answers within those
  5 seconds (a camera whose status didn't come back just shows as not ready), and each camera has at
  most one check pending at a time. A camera whose previous check is still running is skipped, not
  queued. An unknown answer never triggers a restart, a Camera history entry or a rewrite of the
  streaming server's configuration, since those could drop a stream that was fine. The camera-offline
  notification still counts that time, so a stuck streaming server still reaches you if you turned the
  alert on. Up to four cameras are now checked at once instead of one after another, and a camera's
  main stream and its Low-quality sub-stream are checked separately, so a slow restart of one never
  holds up the other. See
  [KNOWN-ISSUES.md](KNOWN-ISSUES.md) for what the new `[guard:mediamtx-api]` log line means.
- **Flipping the on-demand recording switch on the Recording settings page could silently discard any
  other unsaved edit on that page.** That switch applies immediately (by design — it's the one control
  on the page that doesn't wait for Save), and refreshing the page's settings afterward was replacing
  the *entire* form with the server's values, wiping out an in-progress edit to the pre-roll,
  retention, or wake-clip fields even though none of them were touched by the toggle. Unsaved edits on
  that page now survive a toggle (and any other settings refresh) until you actually save them
  yourself — including a field that was temporarily hidden by the toggle itself. The switch is also now
  briefly disabled while its own request is in flight, so a second click can't race the first — and
  **Save changes** and the switch now briefly disable *each other* while either request is in flight,
  closing a narrower version of the same race between an overlapping Save and toggle.
- **A camera outage during the night could be silently counted and displayed as sleep.** Sleep
  analysis already tracked, per minute, whether a camera actually recorded anything — but immediately
  discarded that distinction, so a stretch with no data at all (a detector restart, a dead camera) was
  treated exactly like a stretch confirmed quiet. A long enough outage could seed the night's onset
  from inside itself, inflate the reported asleep duration, extend the longest unbroken stretch shown,
  and display as an "asleep" segment on the sleep bar — while the detailed per-minute timeline for the
  same minutes correctly called it a gap, so the two views of one night could visibly disagree. Missing
  minutes are now their own state throughout: they can't start or extend a confirmed-quiet run, don't
  count toward the reported asleep time, and show as a distinct "no data" segment (striped, so it can't
  be mistaken for the existing before/after-sleep shading) matching the detailed timeline, with a
  legend entry on any night that has one. A scattered handful of missed minutes — a merely flaky
  connection rather than an outage — no longer blocks bedtime detection either: only a long, confirmed
  gap can, never a single missed sample. Internally, a new `unknown_minutes` figure (alongside the
  existing asleep/awake counts) records how many minutes of the night simply weren't observed and is
  stored with the rest of a night's numbers — not yet shown as its own figure anywhere, but needed so
  that manually correcting a night's onset or wake time can't silently re-count an outage as sleep by
  recomputing the duration from scratch.
- **An unrelated detection edit could silently narrow an all-day alert schedule to 20:00–07:00.**
  The detection-settings screen showed a suggested overnight window for a camera whose schedule was
  stored as all-day (equal start/end), but that suggestion was being treated as the real value on
  every subsequent save — so changing sound sensitivity or a motion setting, with the schedule
  screen never opened, would quietly stop daytime alerts. The suggestion is now display-only until
  the user actually acts on it — editing a time field, or turning "Only alert during set hours" on
  for a camera that never had a real window — rather than being adopted silently by an unrelated
  save. Also fixed: `PUT /api/cameras/:id/detection` no longer forces motion detection off when a
  request omits `motion_enabled` — every other field on this route already preserved an omitted
  value, and this was the one exception.
- **Starting an on-demand recording on a camera while a previous one was still being saved could lose
  the beginning of either recording.** This happens whenever two overlapping recordings occur on the
  same camera — another device starting one, or pressing Record again right after Stop, while the
  first is still being written to a video. Each on-demand recording now protects its own footage until
  its video is saved, instead of sharing one protection slot that the newer recording could silently
  shorten or the older one could clear out from under it.
- **Editing recording settings could destroy footage that was actively being captured.** Changing the
  clip pre/post-roll, or switching on-demand recording or wake clips on or off, stopped and restarted
  buffering on every recording-enabled camera — which deleted the camera's whole rolling buffer and
  dropped every in-progress protection on it. That could wipe out a recording in progress, a wake-clip
  capture, or a detection clip mid-extraction, usually without anyone being told: the recording was
  later saved as far too short, or as failed. A settings change now resizes each camera's buffer in
  place instead of restarting it, and if a camera no longer needs to buffer at all, stopping it is
  delayed until nothing is still capturing from it. Also fixed: an on-demand recording could report the
  wrong length if its pre-roll setting was changed while it was still running — a recording now always
  reports the length it actually captured, not whatever the setting happens to be when it's stopped.
- **The sole administrator could change their own account to caregiver, leaving an install with no one
  who could manage accounts or settings and no way back in** — first-run setup only runs once, before
  any account exists. Changing the last admin to caregiver, or removing the last admin, is now refused
  with a clear message; the Caregivers screen also explains this up front on the only admin's account,
  before a request is even sent. Installs that already lost their last admin this way have a new
  console recovery command — see [docs/mfa.md](docs/mfa.md)'s Recovery section.
- **A detection setting (motion, sound or the alert schedule) could be silently lost, shown as saved
  when it wasn't, or overwritten by a slower earlier save landing after a faster later one.** The
  screen's autosave had no lifecycle of its own: tapping Back right after a change cancelled the save
  outright, a save that failed reset to the same "nothing to see" status as one that hadn't started,
  and nothing stopped two writes for the same camera being in flight at once. Saving is now a queue
  that outlives the screen — a change you make and immediately navigate away from still saves, a
  failure shows a persistent **Not saved** with a **Retry** (also surfaced on the camera's own
  settings page if you've already gone Back), and at most one save per camera is ever in flight, so
  the most recent change always wins regardless of network timing. The camera tile's quick motion/
  sound/schedule toggles go through the same queue, so a toggle there and an edit on the settings
  screen for the same camera can no longer race each other. Each save now sends only the field(s)
  that changed, rather than the whole detection form, which is also what makes a toggle and an edit
  safe to interleave.

### Security
- Updated backend dependencies for #455: Express 4.22.3 resolves to `qs` 6.16.0; Firebase Admin
  14.5.0 and a scoped gaxios 6 override remove every `uuid` below 11.1.1 from the lockfile.
  No exploit path was demonstrated. The E2E stack now uses Playwright 1.63.0, and Dependabot
  watches its manifest; a test requires the browser image tag to match its package pin.

## [0.33.0] - 2026-09-22

### Added
- The public demo now signs visitors into one fixed read-only admin guest automatically (with password
  login structurally disabled), applies its active-guest cap when admitting new guest sessions, limits
  per-IP traffic, and reports its deadline, readiness, capacity and optional lobby URL through
  `/api/auth/status`. Idle sessions stop counting after two minutes but remain valid and count again
  when used, so the admission cap can be briefly exceeded. It keeps looped camera motion out of seeded
  sleep history, including sessions that cross a sleep-window boundary, and shows a persistent
  countdown with clear read-only feedback, a configurable **start again** link, and a retry after a
  failed automatic sign-in. This is only for hosting a public demo and does nothing on a normal
  install; the settings, seed script and readiness contract are documented in
  [docs/demo-mode.md](docs/demo-mode.md).

## [0.32.0] - 2026-09-21

### Added
- A `DEMO_MODE` environment flag for the backend: when set, every write action except logging
  in and out is blocked (including one GET-triggered write and the talk-back WebSocket), and
  the raw log viewer, diagnostics bundle, and session lists are hidden — the backend half of
  the public read-only demo instance.

### Changed
- Nightlight is now on the Unraid Community Applications store — the README's "Running on Unraid"
  section leads with searching the Apps tab instead of the manual template-install steps, which are
  now offered as an alternative rather than the only path.

### Security
- **A caregiver's phone can no longer change the address that Pushover, ntfy and Gotify alert links
  open.** That address is one shared setting for the whole household, so it is now learned only from
  an administrator's Android phone, and only if it is a plain `http://` or `https://` address (an
  optional port is fine; a path, a query, a login or another kind of link is ignored).
  Caregivers' phones still receive alerts exactly as before, and each phone's own Firebase alert still
  opens the address that phone uses. If those links ever opened the wrong address and you use the
  Android app's notifications, open the app on an administrator's phone with notifications on and it
  is replaced automatically; installs without the Android app's notifications never learn an address,
  as before. See "Where tapping an alert opens" in `docs/notifications.md`.
- **An extra field in the request could reset the guess limit protecting a single account's two-factor
  code, and a signed-in user's own password and MFA-disable changes.** Adding or changing that field
  can no longer open a fresh limit. The broader per-source limit was never affected.
- **Camera viewing access can no longer be used to take over another camera's live feed.** The
  endpoint a signed-in caregiver's browser uses to watch a camera accepted a wider range of
  requests than viewing actually needs — including ones that could interrupt or replace the video
  another caregiver was already watching. It's now restricted to exactly the requests real
  viewing requires; nothing else gets through.
- **Signing a device out, an admin ending a specific device's session remotely, or resetting a
  password now also stops that device from receiving further push notifications and snapshot
  links** — previously a revoked device could keep receiving them until its session naturally
  expired. (Removing a caregiver's account entirely already stopped this, since 0.31.0.) Devices
  already registered before this update will receive push notifications again automatically the
  next time their app is opened while signed in.
- **Revoking a session — signing a device out remotely, or removing a caregiver's account — now
  also closes any camera view that device already had open**, within a few seconds. Previously an
  already-open view kept playing until the tab or app was closed by hand.
- **A child's nightly timelapse could still include images from a camera you'd disabled.** Camera
  selection for the nightly timelapse now only considers cameras that are actually enabled, and
  re-checks that right before saving each image — disabling a camera, reassigning it to a
  different child, or deleting it mid-capture can no longer produce a stray frame.
- **Camera credentials are now scrubbed from raw FFmpeg and MediaMTX output before it reaches
  container logs, the in-app log viewer, or a diagnostics bundle.** URL passwords and query values
  are redacted, and exported camera paths omit query strings and fragments. If you shared logs from
  an older version and they included a credential-bearing camera URL, rotate that camera credential.

## [0.31.0] - 2026-09-19

### Added
- The morning review now also asks about an out-of-bed event where the bed also showed movement in
  several separate minutes with no return logged ("Still moving?"), separately from the collapsed full
  list — never duplicating the existing quick check-in prompt when both apply to the same event.
- A `SECURITY.md` security policy (supported versions, private reporting via GitHub Security
  Advisories, safe diagnostic-bundle handling, and credential-rotation steps), a bug-report issue
  template, and a link to report privately from the diagnostics bundle and camera report screens
  when a redacted file still contains something sensitive.
- The morning review now asks about a bed entry immediately followed by an exit ("Got into bed at
  7:51pm, then got out of bed again 14s later — what actually happened?"), separately from the
  collapsed full event list — measurement points to this being mostly a parent's presence read as a
  child's exit, and the question was previously easy to miss inside a long list of events.
- A bed-transition snapshot in the morning review ("Quick check-in?" and "Check the recorded events")
  can now be tapped to open it full-size in a pop-up, the same way a recorded clip opens — some frames
  are too small or too dim to judge at thumbnail size, and the verdicts recorded there are only as
  good as whether the photo could actually be read.
- A diagnostic `[coactive]` log line, purely observational: fires when a camera's bed-zone and
  outside-zone motion channels are both active in the same frame, a shape today's exit/entry detector
  can't classify at all (see `planning/reviews/simultaneous-activity-gap-plan-2026-09-18.md`). Never
  writes to `bed_transitions` and never changes any reported sleep number — exists only to gather real
  data for a future fix.
- A sleep report notification is now followed up once, and only once, if the wake time was unknown
  when the report first went out and a later recompute (within about 3 hours of the window closing)
  works it out — the correction replaces the original in the notification tray rather than arriving as
  a second, contradictory message. Does not re-notify for a wake time that shifts after already being
  reported, and does not follow up at all if the wake time never resolves in that window.

### Changed
- Three diagnostic sound statistics (p75, p90 and standard deviation) are now recorded per minute — instrumentation only, with no change to any reported sleep number.
- The still frame shown for each recorded bed-transition event (in "Quick check-in?" and "Check the
  recorded events") is bigger — 160×120 (120×90 on narrow phones), up from 96×72 — easier to actually
  make out what's in it.
- Bed transitions now record additional outside-motion evidence (peak and how long it lasted) alongside
  each recorded exit or entry, for future tuning of the detector — nothing reads these values yet, and
  no detection behavior changes.
- The detector now logs when a recorded bed exit or entry contradicts what it already believed about
  occupancy (e.g. a second "out of bed" with no "into bed" in between) — diagnostic only, for future
  tuning; every transition is still recorded exactly as before.
- The detector now logs when the bed becomes active with no bed-entry link found (the same case the
  exit side has always logged for a bed becoming active with no exit link) — diagnostic only, no
  detection behavior changes.
- Added a query to find a bed entry immediately followed by an exit on the same camera (a shape that
  measurement points to being mostly a parent's presence, not a child getting straight back up) — not
  called from anywhere yet; groundwork for reviewing or scoring against it later.
- Added a query to find sustained (4+ distinct minutes) bed-zone motion after an out_of_bed while the
  classifier still believes the bed is empty (no bed entry recorded on the same camera before the
  motion starts) — generalizes the bed-entry-immediately-followed-by-an-exit check above from that
  one narrow shape to every recorded bed exit still within activity_samples' retention window. Not
  called from anywhere yet; same groundwork purpose as the query above, now applied to the full
  population instead of just quick reversals.

### Fixed
- **The admin "Recompute this night" control could report success while saving nothing.** If a night
  already had a wake time a parent was notified about, and the recompute would have cleared it back to
  unknown, the write was correctly refused — but the API still returned success, so the dialog closed
  and the sleep detail page repainted with numbers that were never actually stored. Now returns the same
  kind of readable error the existing "data has aged out" refusal already uses, and nothing changes on
  screen until something actually changed in the database.
- **A real out-of-bed episode could report zero wake-ups.** Wake-count only ever read per-minute
  activity, so a child who climbed out, was put back, and lay still afterward was structurally
  incapable of reaching the five-active-minute threshold — a real, alerted departure and return
  reported "0 wakes, 0 awake minutes." A short exit-and-return (1-20 minutes) now counts as an
  awakening when the recorded transitions corroborate it and the bed is confirmed quiet in between,
  independent of the activity threshold. This can extend or merge existing wake runs (awake time can
  increase while the wake count doesn't, or two runs can merge into one). Known limits: it cannot
  tell an adult's visit to the bed from the child's own trip out of it, and a spurious reading can
  still suppress or shorten a real episode — both are the same kind of limit this classifier already
  has elsewhere. `USE_TRANSITION_WAKE_EPISODES` in `sleepAnalysis.js` reverts it independently of
  `USE_TRANSITION_TIMES`.
- **Wake clips can be turned on without ever producing one.** "Record wake-ups without alerting" only
  ever started buffering if detection clips or on-demand recording were also on for that camera — so a
  household that wanted silent wake clips *and nothing else* got a setting that looked accepted and
  produced nothing, every night, with no error anywhere. The recording page's three sections are
  presented as independent choices; now they are. Turning wake clips on or off — per child's sleep
  tracking, the global switch in Settings → Recording, or assigning/unassigning a camera to a child —
  arms or disarms the buffer immediately.
- **A camera unassigned from a child, or a child deleted, could leave its recording buffer running
  forever.** The periodic reconciliation that keeps every camera's buffer in sync only ever started one
  that should be running; nothing had ever told it to stop one that shouldn't be. Wake clips made this
  reachable for the first time — a camera's buffer can now stop being wanted at a moment nothing else
  catches — so unassigning a camera, or deleting the child it was assigned to, could leave an ffmpeg
  process quietly running (and its clip buffer quietly using disk) with no way back short of an unrelated
  settings change or a restart. Both the immediate case (unassigning/deleting) and the general safety net
  (the periodic check now stops a buffer that's no longer wanted, not just starts one that is) are fixed.
- **Bedtime reported a minute late on roughly half of all nights.** A bed transition recorded at, say,
  19:38:31 was rounded up to 19:39 instead of being read as the 19:38 event it actually was — every
  *other* minute-index calculation in the app already floors a real-second timestamp; this one place
  rounded instead. The error only ever pushed the time later, never earlier, so onset was late (and the
  night's total sleep a minute short) on nights where the transition happened to land in the second half
  of a minute — roughly half of them.
- **A morning sleep report could stay wrong forever if it was generated too soon.** The report is
  written as soon as a child's tracking window closes, but confirming exactly when they got up can take
  a couple of hours of real, quiet time to be sure of — and the very first report used to freeze
  permanently at whatever partial answer was available in that first minute, even once the true
  wake-up time became obvious from later, quieter data. Wake time and total sleep now keep updating for
  a few hours after the window closes and settle for good only once there has been enough real time to
  be certain; whether the bed was slept in at all is decided immediately and never changes retroactively
  — only the wake time and duration can still refine.
- **A motion or sound alert at the exact moment your child woke up for the day had nowhere to appear.**
  The Wake-ups list only ever held the awakenings that happened *during* the night — the final wake, the
  one that ends it, was reported only as a time in the summary line above, with no row of its own for an
  alert to attach to. For a child whose waking is itself a morning event rather than a mid-night stir,
  this could mean the busiest, most alert-worthy moment of the night was the one thing missing from the
  list. The morning wake now gets its own row alongside the others.

### Security
- **A talk-back call now ends promptly if your access is removed while it's open.** Two-way audio only
  ever checked who you were at the moment the call connected — after that, an already-open call kept
  forwarding your voice to the camera's room regardless of what happened to your account afterward. A
  call now re-checks that access every 15 seconds for as long as it stays open, so signing someone out,
  removing them as a caregiver, or a call simply running past its normal time limit now ends the call
  itself, not just what a *new* call would be allowed to do.
- **Removing a caregiver now also removes their push notifications.** Deleting an account only ever
  removed the account itself — the device's notification subscription kept receiving alerts
  indefinitely, including the camera-snapshot images sent with image notifications. Deleting a
  caregiver now removes their subscription too, notifications are filtered against active accounts as
  a second layer of protection, and any subscription orphaned by this before today is cleaned up
  automatically on the next update.

## [0.30.1] - 2026-09-10

### Fixed
- **A stir in the night is no longer mistaken for the morning.** If a child shifted enough to register
  as getting out of bed and was back down a minute later, and then slept very still, the bed looked
  empty and the night was reported as ending there — sometimes two and a half hours early. Getting back
  into bed now cancels the exit, which is what it always meant. Measured over ten nights of recorded
  ground truth: the wake time is right within five minutes on 15 nights out of 20, up from 12, and the
  average error is less than half what it was.
- **...and neither is the second half of that same stir.** The fix above cancelled the exit, but a
  *got out of bed* logged again within a minute of the child climbing back in was still treated as a
  fresh departure — so a night could still end at the stir, three minutes later than before. The night
  of 2026-09-09 was reported as a child up for the day at **8:41pm** with 1h15m of sleep (**8:44pm**
  and 1h18m once the fix above landed), when he had simply got out and climbed straight back into bed.
  A *got out of bed* within a minute of getting in is now read as the tail of that one movement, and
  that night reads **9h51m**. Scored across 44 child-nights of recorded ground truth (every reviewed
  night, on both installations): 311 minutes of wake error removed, 82 added.
  **Known limit:** a real departure less than a minute after getting into bed is read the same way,
  because the two look identical in what the cameras record. Where it is the only *got out of bed* of
  the night it is still used — a night is never left with no wake time at all — but where a later one
  exists, the later one is reported instead.
- **Saving a night's correction now returns you to that night, and confirms it there.** Correcting a
  run of older nights meant going back into Sleep and re-picking the date after every save. You now
  land on the night you just corrected, with the same *"Thanks — that's recorded"* receipt reading your
  times back, so the next night is one tap away.
- **Hardened wake-clip capture against a full or busy disk.** The capture is meant to swallow its own
  failures — it runs on a timer behind the wake detector — but a failure in the few steps before the
  recording started could escape that. **Nothing was affected in practice**, because the one thing
  that calls it already guarded against this; the risk was to whatever called it next. A wake clip
  that fails partway through is now also marked failed rather than left showing as in progress.

### Security
- **The camera report no longer contains your camera's password.** When a camera failed to connect,
  the diagnostic report offered on the **Add camera** screen embedded the RTSP password inside
  FFmpeg's error text — while the app told you the file contained no password and pre-filled a
  GitHub issue saying so on your behalf. Passwords are now replaced with `***` everywhere in the
  report, and the wording no longer promises more than it delivers. If you have already attached a
  camera report to a public issue, treat that camera's password as disclosed and change it.
  (GHSA-wcgj-6p3c-vr9h)
- **Passwords are now stripped from the server log too, and so from the support bundle.** If you
  pasted a full `rtsp://user:password@camera/path` address into the camera form — which is a natural
  thing to do when a camera won't connect — that password was written to the log, and the support
  bundle republishes recent log lines while telling you it contains no passwords. Log lines are now
  redacted as they are written, whatever produced them. If you have already shared a support bundle
  taken after entering a camera address that way, change that camera's password.

## [0.30.0] - 2026-09-09

### Added
- **Tell Nightlight when it got a night wrong.** The morning after, a child's page asks **Was last night
  right?** — confirm the sleep and wake times with one tap, or correct them; and mark each recorded *got
  into / out of bed* event right, wrong or "can't tell" against the still frame it was decided from.
  - **Point at the picture instead of typing a time.** Each recorded event offers **Put down here**
    / **Up for the day here** — tap the frame showing the real moment and the time comes from it,
    exact to the second. Which frame you picked is remembered, not just the time it produced.
    This is deliberately separate from marking an event *correct*: an exit can be real and still
    not be the end of the night.
  - **Your times become the ones shown.** Once you correct a night, the child's card, the sleep history
    and the detail page all show *your* times, marked **You corrected this**, with total sleep
    recalculated to match. This is different from **Recompute this night**, which re-runs the detector:
    correcting records what *you* know, recomputing re-asks the *app*.
  - **The detector's own answer is kept underneath, not overwritten** — it is what a future improvement
    gets scored against. Nothing you enter changes how sleep is detected.
  - **Confirming that a night was right matters as much as correcting one**, and the two are separate
    buttons on purpose: times Nightlight guessed are never one stray tap from being recorded as fact.
  - The prompt shows once per night and becomes a short receipt once answered, which you can tap to
    change your mind. Dismissing it stops it coming back for that night.
  - **The card is always about last night** — it asks if you haven't answered, shows what you said if
    you have, and stays quiet if you dismissed it. **Any other night is reviewed from the sleep
    detail page**, which has **Was this night right?** for whichever night you are looking at — that
    is also how you change a night you already answered.
  - **Recompute says when it won't help.** On a night you have corrected, the times shown are yours,
    so recomputing re-runs the detector underneath without changing what you see — the sleep detail
    page now says so rather than leaving the button looking broken.
  - **The event list stays out of the way** until you ask for it — a night carries twenty to thirty-five
    recorded in-and-out-of-bed events, and the two times are the point.
  - Reviews are kept forever, and an event you have judged keeps its frame past the usual 45 days.
  - See **README → Sleep tracking**.

- **The alert schedule is documented** — its default, that the window is shared by motion and sound,
  that overnight windows work, and that it uses the app timezone (which is **UTC** until you set it).
  With the contrast that catches people out: it silences *alerts* only — **sleep tracking keeps
  recording through the quiet hours**, unlike turning a detector off. Also documents Pushover's
  **Device** field (where a blank value *clears* rather than keeps) and Gotify's **Priority** default.

- **Camera detection settings are documented** — motion and sound sensitivity, confirm and
  cooldown, each with its default and its range, plus what sound sensitivity means in dB over a
  room’s own ambient level. Includes a **known limitation**: a constant noise source such as a
  white-noise machine or fan can, at certain sensitivity settings, be counted as continuous noise
  and inflate the reported awake time — with how to recognise it in the log and what to do about
  it. Sleep and wake *times* are unaffected; only the awake/asleep totals are.

### Changed

- Dependency maintenance: **express-rate-limit 8.6.2 → 8.7.0**, **lucide-react 1.33.0 → 1.37.0**,
  **react-router-dom 7.18.2 → 7.18.3**, and the build/test tooling **@vitejs/plugin-react 6.0.5 → 6.1.1**
  and **@testing-library/react 16.3.2 → 16.3.3**. No behaviour change: none of the icons Nightlight uses
  were among those redrawn in lucide 1.37, and nothing here alters a setting, a screen or an API.

### Fixed

- **A camera whose video process failed to start could take the whole app down with it.** If starting
  FFmpeg or MediaMTX failed — a broken install, a missing codec binary, a bad moment during a restart —
  and Nightlight then stopped that camera within the next few milliseconds, it would signal *every*
  process it owns instead of the one that failed, shutting itself and all streaming down. Recovery was
  a container restart, and the trigger was timing, so it looked like the app crashing at random. Most
  likely during shutdown, during a camera edit, or on an install where recording was never going to
  work in the first place. Fixes #297.

- **Shutdown also stops the wake watcher now.** Like the sampler below, it had a stop that nothing
  called. No day-to-day change.

- **One more background job now stops on shutdown: the timelapse frame sampler.** It was missed by the
  sweep below because that sweep looked for the standard timer call and this job uses Nightlight's own
  wrapper around it, so the check skipped the file entirely. The check now knows about the wrapper.
  Nothing changes in day-to-day use — the sampler could not hold the app open, but shutdown is now
  explicit about it rather than relying on the process being killed.

- **The test suite could not tell working recording code from broken recording code.** Deliberately
  breaking the clip-retention sweep — the job that stops recordings filling the disk — left every test
  passing, as did removing the guard that stops a stored path reaching outside the recordings folder,
  and several of the rules that decide when a wake is a wake. None of that was a bug in Nightlight; it
  was a gap in what the tests could detect, so a real fault in any of it would have shipped unnoticed.
  Recording, clip storage, the ring buffer and the recordings API are now covered, four tests that
  could never have failed were rewritten, and the checks are re-run automatically against deliberately
  broken copies of the code to prove they still catch it. No behaviour change.

- **Shutdown now stops every background job, not just some of them.** The nightly sleep computation,
  the temperature/humidity sampler and the recording-retention sweep each started a repeating timer
  that nothing could switch off, so shutdown relied on the process being killed to take them down.
  They now stop explicitly, alongside the detectors. Nothing changes in day-to-day use — this closes
  the gap that caused the test-suite problem below, so it cannot come back through another job.

- **The activity tracker started two timers that nothing could stop.** `node --test` could therefore
  never exit on its own, and the whole suite ran under `--test-force-exit` to compensate. Shutdown had
  the same gap — it stops every detector and transcoder but never these timers, and only the hard
  `process.exit(0)` on the next line hid it. The tracker now has a matching stop, which shutdown calls,
  and the flag is gone. No change to how Nightlight itself behaves.
  - ⚠️ An earlier version of this entry also credited that change with fixing the intermittently red
    CI runs. **That was wrong**, and is corrected here rather than quietly dropped: those runs were
    the GitHub-hosted runner being killed mid-job, which still happens and is tracked in issue #278.
    CI now tells the two apart — a run whose log carries the runner's shutdown marker *and* reports no
    failing test anywhere is retried automatically once and labelled as an infrastructure failure. A run
    reporting **any** failing test is left alone, as is one whose logs cannot be read or whose summary
    is missing: it only retries what it can positively show was not a test failure.

- **Deleting a child left its recordings and timelapses on disk forever.** Their database rows kept
  pointing at a child that no longer existed, so nothing listed them and nothing ever cleaned them up —
  up to 30 timelapse videos per child, plus every manual recording. Manual recordings are the worse
  half: they have **no automatic retention by design**, so deleting the child removed the only way left
  to reclaim that space. ⚠️ **Deleting a child now deletes its recordings and timelapses too**, files
  included — **and their wake clips too**, which live alongside recordings. That is a deliberate choice
  — the alternative was keeping them in a "no child" bucket — so if you want to keep a child's videos,
  save them before removing the child. Frames already collected for tonight's not-yet-finished
  timelapse go as well. Alert clips are unaffected: those hang off the camera, not the child, and are
  swept by the normal retention rules. See [docs/recording.md](docs/recording.md).
  ⚠️ **Deleting a child is now admin-only**, like deleting a camera or a user. It was previously
  available to any signed-in account, which mattered much less when it only unassigned a camera.

- **A notification server that stopped answering could hang the Test button for five minutes.**
  Nightlight now gives any provider — Pushover, ntfy or Gotify — **10 seconds** to accept a message,
  then gives up and says so. The case that bites is a self-hosted ntfy or Gotify that accepts the
  connection and never replies, which is exactly how a half-up server fails; previously there was no
  limit at all beyond a five-minute network default, so **Send test** simply spun with no feedback.
  Real alerts were never blocked by this — they're sent in the background — but each stuck one held
  its snapshot image in memory for those five minutes, so a camera flapping during a network problem
  could pile them up. An alert that can't be delivered in ten seconds is now dropped with a line in
  the log: this is a doorbell, not a mail server, and a motion alert that arrives minutes late is
  worse than none. See [docs/notifications.md](docs/notifications.md).

- **Pressing Record during a wake could destroy the wake clip.** Automatic wake clips and manual
  recordings both protect the recent buffer from being cleaned up, but they shared a single slot with
  no notion of who had claimed it. So a parent watching a wake on their phone and pressing Record
  replaced the wake clip's protection, and when that manual recording finished it released protection
  the wake clip still needed — losing its opening, or the clip entirely. Exactly the moment the
  feature exists to capture. Each now holds its own claim, and the buffer is kept back as far as the
  earliest of them needs.

- **A recording in progress when Nightlight restarted was lost, and never appeared or explained
  itself.** A clip is assembled from the buffer after you press stop, and shutdown did not wait for
  that step — so a restart during it lost the recording, and left it stuck half-finished forever.
  Because the list showed finished recordings only, it simply never appeared.
  - Shutdown now waits up to **6 seconds** for an in-flight recording to finish. A long recording can
    still be cut short — that is a fixed, bounded wait, not a promise, and **allowing your container
    longer to stop does not extend it**.
  - **Nightlight now tells Docker it needs those seconds**, in every supplied way of creating the
    container: the Compose file, the Unraid template, and the `docker run` examples. Without that,
    Docker decides how long to wait and recent versions no longer promise the familiar 10 seconds —
    measured as low as 4, which is short enough to lose the recording anyway. ⚠️ **An existing
    install does not pick this up on its own**: add `--stop-timeout 30` to your `docker run`,
    `stop_grace_period: 30s` under the service in Compose, or `--stop-timeout 30` to the Unraid
    template's **Extra Parameters** field. Nothing else misbehaves without it. See
    [README → Quick start](README.md#quick-start).
  - Any recording left unfinished by a restart, a crash or a power cut is now marked failed on the
    next start rather than sitting in limbo — whether it was still capturing or already being
    assembled.
  - **And a recording that couldn't be saved now says so, instead of never appearing.** However a
    recording fails — an offline camera with nothing in its buffer, a clip that couldn't be assembled,
    or a restart part-way — it shows in the **Recordings** card as *Couldn't be saved*. Tap it for what
    happened and to remove it. Previously the list showed finished recordings only, so a failure was
    silent and indistinguishable from the Record button having been ignored. There is nothing to play,
    so these have no thumbnail and no play button, and unlike alert or wake clips they are not tidied
    up for you — recordings have no automatic retention, so a failed one stays until you remove it.
    See [docs/recording.md](docs/recording.md).

- **A background check that failed could shut Nightlight down.** The 15-second camera watchdog, the
  30-second audio check, the 5-minute reconcile and the timelapse sampler each ran unprotected, so an
  error inside one of them exited the whole app — an outage on a monitor that is normally left
  unattended overnight. The two ways it could happen: the low-resolution stream failing to register
  with the streaming server while that server is restarting, and the database being momentarily locked
  when a check reads its camera list.
  - A failure in one of those jobs is now written to the log as `[guard:…] background task failed
    (continuing)` and skipped; the job runs again on its next tick.
  - A failure while checking one camera no longer skips the cameras after it in the same pass.
  - A repeating failure is now reported once a minute rather than every tick, so it cannot scroll the
    rest of the log out of view.
  - Once running, Nightlight survives unexpected errors elsewhere rather than exiting — but a failure
    while it is still *starting* now exits properly, so your container restarts instead of sitting
    there looking healthy with nothing serving. See [KNOWN-ISSUES.md](KNOWN-ISSUES.md) for what these
    log lines mean and when to worry about them.

- **A missing video component could crash Nightlight instead of disabling one camera.** Nightlight runs
  a helper program (FFmpeg) per camera, and the streaming server (MediaMTX) alongside it. If one of
  those could not be started at all — missing from the image after a bad update, wrong permissions, or
  the system briefly out of file handles — the failure was unhandled and took the whole app down rather
  than affecting one camera. It then happened again on every restart, so the app looked broken with
  nothing explaining why.
  - Each of those launches now reports the real reason in the log ("could not start ffmpeg: ENOENT")
    and carries on. A camera whose helper could not start is shown as not running and is retried by the
    regular five-minute check; the rest of the app, including your other cameras, keeps working.
  - Event recording recovers too. A camera whose recording buffer could not start is now correctly
    reported as not recording, so the five-minute check restarts it — previously it would have been
    treated as healthy forever, and pressing **Record** would have appeared to work and then produced
    no clip.
  - Shutting down while a helper was in the act of failing to start could itself crash the app. Fixed.
  - If MediaMTX itself cannot start, Nightlight keeps retrying (nothing else would bring it back) but
    now says so once and then roughly once a minute, instead of once every three seconds — at that rate
    it filled the whole in-app log within the hour and pushed out the very messages explaining the
    fault.

- **An interrupted update could leave Nightlight unable to start again.** When a new version adds
  fields to the database it applies them in groups, and each change used to be saved on its own. If the
  container was stopped, ran out of memory, or lost power *during* that step — a window of
  milliseconds, on the first start after an update — a group could be left half applied. There was no
  way back from it: depending on which group, Nightlight would either fail to start on every attempt
  afterwards, or start normally and then report a missing field the first time you used that feature.
  Recovering meant editing the database by hand.
  - The whole step is now applied as one unit. A start either brings the database fully up to date or
    leaves it exactly as it was and tries again next time, so an interruption costs you a restart
    rather than the install.
  - **No action needed, and nothing changes on a normal update.** This only affects what happens if a
    start is interrupted at that exact moment.

- **Deleting or turning off a camera could leave it running in the background.** If you removed a
  camera, or switched it off, during the few seconds after its video connection had dropped and before
  Nightlight retried it, the retry went ahead anyway — and then kept retrying every five seconds for as
  long as the container ran. The camera showed as stopped the whole time, so nothing reported it and
  nothing cleaned it up; it simply used CPU in the background, and for a camera assigned to a child it
  also kept writing movement data outside the sleep window.
  - Most likely to bite on a camera that was **already dropping in and out**, which is exactly the one
    you would be turning off. Restarting the container cleared it.
  - Stopping a camera now cancels a pending retry as well as the running connection, in all three
    places that retry: the video stream, motion detection and sound detection.

- **The MQTT settings page could go blank instead of loading.** If the server answered with an empty
  or unreadable body — a proxy that strips it, a truncated response — the page crashed to the
  "Something went wrong" screen rather than simply showing empty fields. It now opens normally and
  you can fill it in.
- **A white-noise machine could make a whole night read as "awake".** Each room's ambient sound level
  is learned continuously, but a noise that started up mid-night and settled between *half* and *all*
  of the alert margin above that level was neither absorbed into it nor tracked by it — so the ambient
  level froze for as long as the source ran, and every minute afterwards was measured against a floor
  from before the noise existed. On one install it held at exactly the same value for **7.9 unbroken
  hours**, marked 66% of the night's minutes as active with no motion at all, and reported a
  seven-hour awake span that never happened — every night, because a machine switched on at bedtime is
  exactly the kind of sudden change that triggered it. A steady noise in that range is now learned
  after five minutes. Sleep and wake *times* were not affected by this; only awake/asleep totals were.
  See **docs/notifications.md → Sound sensitivity also changes sleep tracking** for what this trades
  away and how to read the level line. The old workaround — raising that camera's sound sensitivity to
  90 or above — is no longer needed.
- **A camera's learned ambient level is no longer thrown away when its audio reader restarts.** It was
  re-learned from a single 0.2-second sample, so a restart that happened during a cry set the room's
  "normal" to the cry, and the reader restarts a few seconds after any stream hiccup. It now keeps
  what it has learned across restarts, and a first-time reading is taken from five seconds of audio.
  Time spent off the stream no longer counts as time spent listening either: a restart takes a few
  seconds and can wait up to 45 more for the camera's stream to come back, and that silence used to
  be treated as though the room had been making the same noise throughout — enough, on its own, to
  push a cry that stopped during the outage into the room's "normal" level for about a minute.
- **Two-factor could tell you it was off when it simply couldn't check.** If the account screen failed
  to reach the server, the two-factor card read a confident **Off** — to an account that may well have
  had it on. It now says **Unknown** and explains why, rather than claiming an account is unprotected
  on no evidence.

- **The detection sensitivity sliders had no name a screen reader could read.** The label beside them
  was not attached to the control, so both announced only "slider, 50" with nothing to say what they
  adjusted.
- **Pop-up dialogs were not announced as dialogs.** Every modal in the app — including the ones that
  confirm a deletion or ask for your password — was read by assistive technology as just another part
  of the page behind it. They are now proper dialogs, labelled by their own heading.

- **Gotify settings could silently discard what you typed.** The **Server URL** and **Priority** boxes
  accepted input before the saved config had finished loading, and the arriving config then replaced
  it — your text vanished with nothing on screen to explain why. Both now wait for the load, like the
  other fields on that page always did.
- **The Firebase page went blank-and-dead with no explanation** when it couldn't reach the server to
  ask whether push was set up: every control stayed greyed out and nothing said why. It now shows the
  reason. The controls deliberately stay disabled — with the status unknown, the page will not guess
  and tell you your Firebase files are missing when they may be perfectly fine.

- **The Record button never appeared on a fresh install.** Recording on demand reaches *backward* in
  time, so it needs the camera to already be buffering — and the button hides itself when it isn't.
  Buffering was being started only for cameras that had **detection clips** switched on, which is off
  by default and lives on a different screen, so a newly added camera never buffered and the button
  never showed. Adding a camera didn't start it at all, and a restart took it away again. Every camera
  now buffers whenever **Show a Record button on each camera** is on, as the setting has always
  claimed. (Invisible to anyone who had also turned on detection clips, which armed the buffer for the
  other reason.)
- **Turning a camera back on only restarted its video.** Re-enabling a camera brought the stream back
  but left motion detection, camera-reported (ONVIF) motion, sound detection and clip buffering
  stopped, because each of them checks whether the camera is disabled and was being asked before the
  camera had been marked enabled. They came back on their own within five minutes, when the periodic
  reconcile noticed — but nothing appeared to be wrong in the meantime, so a camera that had just been
  switched on silently missed anything that happened in those minutes.
- **Saving General settings could undo a Recording setting you had just changed.** The General screen
  was still writing back the three on-demand recording settings — the Record button switch, its
  capture-before and its auto-stop — even though those moved to their own **Recording** screen and are
  no longer shown on General. If one of them changed after General was opened (from another device, or
  another tab), saving General silently put the old value back, with nothing shown to either person.
  General now saves only the settings it actually shows.
- **A camera tile could show “NaN°C” instead of a temperature.** A malformed MQTT sensor
  payload parses to `NaN`, which counts as a number, so it was rendered rather than skipped. A
  reading that cannot be read now shows nothing at all, which is what a missing reading looked
  like everywhere else.
- **The “impossible transitions” diagnostic could hide one child entirely.** The report of
  contradictory bed events (the same type twice in a row) was ordered by camera before being
  trimmed to its row limit, so once one camera had filled that limit the other camera’s events
  were dropped wholesale instead of the oldest events being dropped. It is now newest-first
  across all cameras. Detection itself is unchanged — this affected only the diagnostic report.

### Security
- **One person mistyping their password could lock everyone out of signing in.** Behind a reverse
  proxy — the setup the README documents — every remote visitor looked like the *same* client, so all
  of them shared a single allowance of 20 login attempts per 15 minutes. Twenty failures from anywhere
  locked out the whole household for a quarter of an hour, and it made the protection weaker than it
  looked, because an attacker and your family were spending the same budget. Attempts are now counted
  **per account as well as per source**, so a failing login can only ever affect that one account.
  Nothing to configure. If you do run a reverse proxy you can now also set **`TRUST_PROXY`** to its
  address so per-source limits see real visitors — ⚠️ only ever set it to an address you control, as a
  wrong value lets anyone bypass the limit entirely. A value Nightlight can’t make sense of is ignored
  with a warning rather than stopping the app. See the README’s reverse-proxy section.
  **First-run setup no longer spends the login allowance** either, and **the second step of two-factor
  sign-in is limited per account as well** — previously twenty bad attempts from one place could block
  everyone else's 2FA for fifteen minutes.

- **Demoting an admin now takes effect immediately.** Changing someone from admin to caregiver only
  applied the next time they signed in — until then their existing session kept every admin power,
  for up to 30 days, including the ability to make themselves an admin again. Nothing on screen said
  so. Roles are now read fresh on every request, so a change applies to that person’s very next
  action, on every device they are signed in on. They stay signed in as a caregiver rather than being
  logged out. Deleting an account likewise ends its sessions at once.

- **The alert-image password is no longer sent back to the browser.** If your camera's snapshot URL
  carried a username and password, the whole URL — password included — was returned to any signed-in
  admin and sat in the settings page. Every other camera password is already handled the other way:
  stored, never returned, with the field left blank. This one now matches. **You will see the password
  box empty with *(saved)* beside it** — leave it blank to keep what is stored, or type a new one to
  replace it. ⚠️ **Point the URL at a different host and the saved password is dropped**, so one
  camera's credential can never be sent somewhere you have just retyped; you will be asked for it
  again. Nothing to do unless you change a snapshot URL. See
  [docs/notifications.md](docs/notifications.md).

- **Notification credentials were readable without signing in.** The settings endpoint is deliberately
  reachable before you log in, because the login screen needs the app name, colours and font. It
  filtered its response by *excluding* the MQTT broker fields — correct when it was written, but the
  ntfy, Gotify and Pushover integrations later added their own token columns alongside them, and those
  were served to anyone who could reach the app. Affected: the Pushover application token and user key,
  the ntfy access token and password, and the Gotify application token.
  - It now returns an explicit **list of what is allowed out**, rather than a list of what is held
    back, so a credential added in future is private by default instead of public by default.
  - Signing in as an admin returns the extra settings the admin pages need, exactly as before —
    **no setting has moved or disappeared from any screen.** Provider tokens are still shown only on
    their own settings pages, still masked.
  - **If your Nightlight has ever been reachable from outside your home network, rotate those tokens.**
    Instances only reachable on your own LAN were exposed only to devices already on that network.

- **Camera passwords could reach a caregiver account.** Assigning a camera to a child is meant to be
  everyday caregiving, so that action is open to caregivers as well as admins — but it was the one
  camera action that replied with the camera's full database record instead of the filtered version
  every other camera screen uses. That record includes the stream address with the password embedded
  in it, and the ONVIF and two-way-audio logins. On most cameras the ONVIF login is the camera's own
  administrator account, so this reached past Nightlight to the camera itself.
  - It now replies through the same filter as everywhere else. Admins still get what the camera edit
    form needs — the address in separate fields, and whether a stream password is set rather than the
    password itself. **Nothing changes on screen for anyone.** (One exception, unchanged by this and
    the same on every other camera screen: if you put a username and password into the **Snapshot
    URL** field, admins do get that field back verbatim, because the edit box has to show what you
    typed. Caregivers never see it.)
  - **Only relevant if you have caregiver accounts.** If you do, and you would rather not rely on
    those people having ignored it, change the camera's password in the camera's own settings and
    then update it in Nightlight.

## [0.29.0] - 2026-08-30

### Added
- **A still frame is now saved whenever your child gets into or out of bed.** Sleep tracking works this
  out from movement, and it gets it wrong often enough to matter — across 238 recorded transitions, 147
  of them were physically impossible on sequence alone (two “got into bed” in a row, or two “got out of
  bed”, with nothing in between). Until now there was no way to see what the camera was actually
  looking at when it decided. These frames are never shown in the app and never notify you; they are
  kept for 45 days alongside the transitions themselves and deleted with them, and cost roughly 5 MB a
  night. See **docs/recording.md** for where they live and how to remove them.

### Fixed
- **A morning wake could be reported up to an hour late when a parent handled the bed afterwards.**
  Getting up for the day is detected as the bed emptying and staying empty, but a single stray minute of
  movement — an adult reaching in — split that stretch into pieces too short to count, so the real
  departure was never considered and the wake landed on whatever happened next. Observed on 2026-08-29:
  a child up at 06:00 reported as waking at 06:47. Isolated minutes no longer break the stretch, and the
  whole of it is now examined rather than only where it starts.
  A follow-up review found the same rule could also be satisfied by the very last minute of the
  night's data, one minute short of the evidence it needed; that is now closed too.

## [0.28.1] - 2026-08-29

### Fixed
- **"Recompute this night" always said there was nothing to change.** It compared the sleep detail page
  against itself. That page already works the night out fresh every time you open it, so both halves of
  the comparison were the same calculation and could never differ — while the summary on the child's
  page, which is the saved copy and the only thing a recompute can actually change, stayed wrong. It now
  compares against what is saved, which is what it should have done from the start. A night that has
  never been saved offers to record it.

## [0.28.0] - 2026-08-29

### Added
- **"Recompute this night" on the sleep detail page (admins).** A night's summary is worked out once and
  then kept, so when sleep detection improves, an already-recorded night keeps showing the old answer
  while the detail view — which works the night out fresh every time you open it — shows the new one.
  The card and the page then disagree and never catch up. This reconciles them, one night at a time. It
  shows exactly what would change before anything is saved, so you can see the improvement rather than
  take it on trust, and you can cancel. **It can never make a night worse:** the minute-by-minute data is
  kept for 30 days, which is also how far the date picker goes back, so the oldest night you can browse
  is sitting on that edge — if its data has aged out the recompute is refused and the saved summary is
  left exactly as it was.

### Changed
- **Ages now include the months past two years.** A child shown as "3 years" could be anywhere across a
  twelve-month span over which their sleep changes completely; they now read as "3 years 2 months". A
  whole number of years still reads plainly as "3 years", and under two years is unchanged ("18 months").
- **Sleep is now measured from one camera per child, not all of them.** If a child has more than one
  camera, their **main camera** — the first in the order you've arranged them, skipping any turned off —
  is the one the night is worked out from, and the night's detail view names it. Previously every camera
  was combined, and a minute counted as activity if *any* of them saw something, which meant the noisiest
  camera decided the night: one facing a doorway, or with a wider bed zone, would push bedtime later and
  add wake-ups nobody had, with nothing saying which camera was responsible. Secondary cameras are
  unaffected in every other way — they keep streaming, alerting and recording. Room temperature and
  humidity still read every sensor in the room, since those are averaged rather than combined. This also
  fixes a camera you'd **turned off** still contributing its old readings to the analysis.

## [0.27.1] - 2026-08-29

### Fixed
- **The empty-bed bedtime fix from 0.27.0 didn't work on production.** The check asked whether the bed's
  *strongest* movement after a put-down cleared a threshold — and a single flicker, a shadow or the
  camera's night vision adjusting, was enough to clear it on its own. On the night it was written for it
  still reported a bedtime of 16:56 instead of 19:51. It now asks how *often* the bed moved rather than
  how hard: an empty room produces the odd blip, a child in a bed keeps moving. Rechecked against every
  night on both the production and staging databases, this corrects that one night and changes nothing
  else.

## [0.27.0] - 2026-08-29

### Added
- **A wake-up is now recorded, without sending an alert.** More than half of the wake-ups on the sleep
  timeline never raised an alert — over the last 18 nights, 54 of 101 — so there was nothing to look at
  in the morning to explain them. That isn't an alerting fault: an alert deliberately waits for a couple
  of seconds of sustained noise or movement before disturbing anyone, while sleep tracking counts a
  minute the moment it sees a flicker. When a wake-up starts, the app now saves a short clip of it and
  stays quiet — no push, nothing on your phone. Open the night's detail and a wake-up with a clip can be
  expanded to play it. A brief stir is still ignored, and nothing is recorded until your child is
  actually asleep, so settling at bedtime is never captured. Under **Settings → Recording** you can
  turn it off, change the clip length, and set how long the clips are kept (30 seconds and 14 days by
  default); the Storage readout there now shows what they're using.

### Fixed
- **The live "tonight so far" view would have disappeared for an hour after the clocks change.** On the
  night the clocks go forward, the app worked out "yesterday" by subtracting 24 hours — but that night
  is only 23 hours long, so between midnight and 1am it skipped a day entirely and could no longer find
  the night in progress. For that hour the sleep card would have shown nothing at all. It now counts
  days on the calendar instead of by the clock, and the same fix covers the night the clocks go back,
  where a day was counted twice. In Australia this would first have shown up on 5 October 2026.
- **An empty bed could be reported as a very early bedtime.** If the camera briefly mistook something
  for your child being put into bed — on one measured night a stray reading in the late afternoon, undone
  again 23 seconds later — and the room then sat empty until the real bedtime, that empty stretch was
  reported as sleep. One child's bedtime came out as 16:56 when he actually went down at 19:51, nearly
  three hours early, and the evening was credited with wake-ups nobody had. An empty room defeated every
  check at once, because an empty room is quiet, never wakes, and is still being watched. Sleep tracking
  now asks for positive evidence instead: after a put-down the bed has to go on showing signs of being
  occupied, because a sleeping child is never perfectly still for hours while an empty bed is. Replayed
  over every night on record, this changed that one night and nothing else.
- **Bedtime was reported late on a noisy evening.** Sleep tracking already knew to ignore household
  noise when nothing was moving in your child's room — a sibling being settled next door, a TV — but
  only for a child who was asleep *before* their bedtime setting. For every ordinary bedtime, where
  they go down after the window opens, the rule never ran and the reported bedtime waited for the house
  to fall quiet. On one measured night that put one child's bedtime 39 minutes late and the other's 15
  minutes late; both now land within a few minutes of when they actually went down. The bedtime you see
  is the put-down the camera saw and the settle that followed it, wherever it falls relative to the
  setting.
- **Noise in the house just after bedtime was counted as your child's first wake-up.** With bedtimes
  now landing correctly, the same noise that used to delay bedtime instead reappeared moments later as
  an awakening — one child was shown waking for 10 minutes having not stirred once. For the first half
  hour after your child falls asleep, a noisy minute only counts if their room also moved. After that,
  and for the rest of the night, a cry with no movement counts as a wake-up as before.
- **A child who climbed out of bed by themselves wasn't detected.** "Got out of bed" was only
  recognised when the movement in the bed and the movement beside it were near-simultaneous — which is
  what an adult lifting a child out looks like. A child getting out unaided shakes the bed, stands
  still for a few seconds, and only then moves across the room, and nothing in between joined the two
  up. The result was worse than a missing marker: with no departure to confirm it, the morning wake-up
  was reported hours late (one measured night, up at 5:52am, reported as 7:14am). A slower, larger
  movement away from the bed now counts, while faint ones still don't.
- **Faint changes outside the bed were reported as movement in the room.** A shadow or the camera's
  night-vision adjusting could read as someone beside the bed, so nights where nobody entered the room
  still listed several visits. The threshold for the area outside the bed is now set well clear of
  those readings and comfortably below a real one.
- **The "got into bed" marker could point at the wrong moment, or be missing entirely.** On a night
  with several attempts at settling, it landed on the last re-settle rather than when bedtime began;
  it now marks the start of that settling. Separately, on a night where the bedtime put-down wasn't
  recognised at all, a re-settle in the small hours could be adopted as the night's bedtime and shorten
  the reported sleep by hours — a put-down long after the room went quiet is no longer treated as the
  one that started the night.

## [0.26.1] - 2026-08-27

### Fixed
- **A night could be reported as "slept 0 minutes" when a parent left the room at bedtime.** With your
  child's real bedtime now detected (0.26.0), the search for the morning "got out of bed" could latch
  onto the parent walking away from the bed moments *before* the child fell asleep, and report that as
  the morning wake-up — so one night came back as waking at 7:20pm having slept nothing at all. A
  departure that happens before your child fell asleep is no longer treated as one. Only nights on a
  camera that sees very little movement in the bed were affected, and only from 0.26.0.

## [0.26.0] - 2026-08-27

### Added
- **Nights when nobody slept in the bed are now reported as exactly that.** Previously an empty bed
  produced a flawless night's sleep — one night with a child away was reported as 11 hours 6 minutes
  asleep with no wake-ups, because an empty room is quiet and quiet is what the app reads as sleep.
  Such a night now says **"No one in the bed"**, which is deliberately a different message from "no
  data": the cameras were watching all night, there simply wasn't anyone there. The nightly report says
  it too, instead of inventing a night's sleep.
- **Admins can delete a timelapse.** Open it and use the bin icon in the corner of the player, the same
  way an alert clip is removed. It asks first — unlike a clip, a timelapse can't be rebuilt, because the
  frames it was made from are deleted once it's assembled.

### Changed
- **Videos play in a proper window on a desktop browser.** The player was sized for a phone, so on a
  large screen a clip or timelapse played in a small panel at the bottom with most of the screen unused.
  On a desktop-sized window it is now a centred dialog that uses the space. On a phone it is unchanged.
- **Wake-up and bedtime now come from watching your child leave and enter the bed**, rather than from
  movement and sound alone. The app could already detect the moment a child got out of bed, but only
  showed it as a secondary note while the headline time came from the older method — so a night could
  say "woke 6:38am" with "got out of bed 5:09am" written underneath it. The bed-based time is now the
  one you see, and the night's length is measured to it: a morning that was recorded as 10h46m of sleep
  is correctly 9h17m once it stops counting the 89 minutes after your child had already got up.
  Where nothing confirms a bed exit, the old method is still used exactly as before, so no night gets a
  worse answer than it used to. The detail page keeps showing what movement and sound alone would have
  said, for comparison.
- **One word for where your child sleeps: "bed".** The app had been using *crib*, *cot* and *bed*
  interchangeably, and worst of all the sleep timeline labelled the same moment two different ways —
  a marker saying "Out of bed" sat next to one saying "Child out of crib". Everything now says **bed**,
  which is also what the app has always called it internally. The sleep timeline also now distinguishes
  a **moment** from a **stretch of time**: "Got out of bed" is when it happened, "Out of bed" is how long
  it lasted.
- **The night timeline only claims what it can actually tell.** It used to mark every crossing of the
  bed's edge the cameras thought they saw, and to label movement away from the bed as "Someone in the
  room". Neither survived contact with a real night: a child rolling over reads as an arrival, so one
  night showed four "got into bed" markers with no "got out of bed" between any of them — impossible —
  plus three visits from someone who was never there, and four and a half hours of a child asleep in
  bed labelled as out of it. One camera can see that something crossed the edge of the bed, but not
  *who*. The bar now shows just two markers — the put-down that started the night and the morning
  departure, which are the two the reported times are actually derived from — and anything else is
  reported as **movement outside the bed**, which is what was measured.
- **Your child's real bedtime is used, even when it isn't the bedtime you configured.** Bedtimes move
  night to night and nobody wants to edit a setting each evening, so the configured bedtime is now
  treated as a guide. A child put down before the window opened has that sleep counted, and the night's
  timeline is drawn over the sleep that actually happened rather than over the setting — previously
  everything before the window edge was silently cut off, so a child who went to bed at 7:11pm against a
  7:30pm setting showed neither his bedtime nor the parent leaving the room, though both had been
  detected correctly. Sleep before the window still only counts when the camera saw the child put into
  bed and they stayed asleep into the window.
- **Noise from elsewhere in the house no longer delays your child's bedtime.** A bedroom microphone
  hears the whole house, and bedtime is its loudest hour. One child, asleep and motionless from 6:50pm,
  was recorded as awake until 7:50pm — of the minutes holding it back, most were simultaneously loud in
  his brother's room next door while his own bed never moved. Once the camera has seen a child put into
  bed, a noisy minute counts as awake only if that room also *moved* around the same time; on the night
  above the two children's bedtimes now land within a minute of what their parents recorded. This
  applies only to working out when sleep began — a cry with no movement still counts as a wake-up.

### Fixed
- **No timelapse is made for a night nobody slept there.** A night with an empty bed was still producing
  a "memory" of an empty room, and leaving it on the child's page. Those nights are now skipped and their
  frames discarded.
- **Bedtime no longer has to match the schedule.** Children don't go to bed at a fixed time — a tired
  one can be asleep well before their sleep window opens. Sleep that started early was previously
  clipped to the start of the window, so an early night was recorded as shorter than it really was.
  Sleep is now measured from when your child actually went down. It only counts when the cameras saw
  them being *put* into bed and they stayed asleep into the window, so a quiet empty room can't be
  mistaken for an early bedtime, and an afternoon nap they woke up from can't be mistaken for the
  start of the night.
- **The morning wake-up time is more reliable.** The check that decides which quiet stretch is the
  real "up for the day" was sitting right on the boundary of normal behaviour: on one night a true
  05:09 wake-up was identified with **zero** margin, where a single extra minute of a parent tidying
  the bed afterwards would have reported the wake-up roughly two hours late. The margin is now
  comfortable. Verified against every night on record — no night's reported wake-up changed.

## [0.25.2] - 2026-08-25

### Changed
- **Two-factor keys are now twice as strong.** The library behind the 6-digit codes was updated, and
  new two-factor setups get a 160-bit key instead of 80-bit — matching the current standard
  recommendation. **If you already use two-factor, nothing changes and nothing breaks**: your existing
  setup keeps working and your authenticator app needs no attention. To move to the stronger key, turn
  two-factor off and back on whenever it suits you. See `docs/mfa.md`.

## [0.25.1] - 2026-08-25

### Changed
- **The crib area is now painted, not boxed.** Setting the crib area used to mean dragging rectangles over
  the camera view, which never fit a cot the camera looks down on at an angle — you either clipped the end
  of the cot or swept in a slab of floor. The picker now lays a grid over the still and you just **drag
  across the squares that cover the cot**, the way you'd colour them in; drag back over them to rub out.
  It shows how much of the view you've covered as you go, and existing crib areas carry over automatically.

## [0.25.0] - 2026-08-25

### Added
- **Recording now has its own Settings screen.** Settings → **Recording** replaces the recording block that
  was buried in General, and separates the two things that were previously tangled together: **Automatic
  clips** (captured when a detection fires, and aged out by retention) and **On-demand recording** (captured
  because you pressed Record, and kept until you delete it). The storage readout now also shows how much
  space your own recordings are using, which it previously left out entirely.
- **Record a moment yourself.** Each camera now has a **Record** button that captures a clip on the spot —
  and because the server is always keeping a short rolling buffer, it also saves the **30 seconds before
  you pressed**, so you can catch something just *after* it happens. Press again to stop (or let it stop
  itself at the time limit), and the clip appears under **Recordings** on that child's page, where it can
  be played, downloaded or deleted. Unlike alert clips, recordings are **never** removed automatically —
  they stay until you delete them. Settings → General lets you change how far back Record reaches, the
  automatic stop time, or turn the whole feature (and its buffering) off.
- **Download a night’s timelapse.** Opening a timelapse now uses the same player as an alert clip,
  including a **Download** button — so a night you want to keep can be saved to your phone'''s Downloads
  (or shared) just like a recorded clip. The timelapse player also now shows the night and its length
  underneath, matching the clip player.

### Fixed
- **More accurate refined wake-up times.** The refined ("out of bed") wake-up time shown on a night's
  sleep detail now has to be backed by an actual out-of-bed event, instead of being inferred from a quiet
  crib alone. A quiet stretch on its own could be a child who is simply still, so the old rule could pick
  a wake-up up to 40 minutes early — or, when a crib kept registering movement after the child had been
  carried out, up to an hour late. When no departure is detected, the night keeps its standard wake-up
  time rather than showing a refined one that might be wrong. Checked against a real night: both children
  now match what actually happened, or fall back cleanly.
- **Re-probing a camera over ONVIF no longer hangs on some Hikvision cameras.** After probing, the app
  live-tests whether the camera can play talk-back over its stream. On certain Hikvision cameras that
  advertise an audio output but don't actually support the ONVIF/RTSP backchannel, that test could get
  stuck waiting on a reply the camera never sends, leaving the probe spinning forever. RTSP handshake
  requests now time out cleanly, so the probe always finishes and reports its result — and because the
  app no longer waits for a disconnect acknowledgement the camera was never going to send, re-probing
  one of these cameras is about five seconds faster.

### Security
- **A Content-Security-Policy is now enforced.** The app serves a strict CSP that only allows scripts,
  styles, images, media and connections from itself (plus the video stream's STUN server and, by choice,
  Cloudflare's analytics beacon). This is defense-in-depth: if a bug or a future dependency ever tried to
  inject a rogue script, the browser blocks it. Rolled out in report-only mode first and validated against
  every feature (both stream modes, snapshots, clips, timelapses, two-way audio, theming) before enforcing.
- **Video/image URLs no longer carry your full login token.** The stream (HLS), snapshot, clip,
  timelapse, and talk-back URLs the browser loads directly used to include your 30-day session token
  as a `?token=` query parameter — and query strings can end up in reverse-proxy/CDN access logs,
  browser history, and referrer headers, so a leaked URL meant full account access. These URLs now
  use a separate **short-lived, video-only token** (12-hour lifetime, tied to your session so signing
  out revokes it) that can only fetch media — it can't touch the rest of the app. Live/background audio
  (WebRTC) authenticates once at connect and isn't affected; only Compatibility (HLS) streams carry the
  token, and they reconnect automatically if it ever expires mid-view. No visible change in use; the app
  fetches and refreshes the media token automatically.

## [0.24.1] - 2026-08-24

### Fixed
- **Two-way audio no longer looks like it "won't save" on cameras that don't need a talk login.** Cameras
  that play talk-back over their own stream (Thingino/Sonoff and most ONVIF cameras) use the stream
  credentials — they need no separate login. The camera settings form was still showing a Talk
  username/password box for them and then discarding whatever was entered, so the fields came back blank
  every time. Those cameras now show *"no separate login needed — talk-back is enabled automatically"*
  instead; only cameras that genuinely need a web login (Hikvision ISAPI) show the credential form, and
  the ONVIF probe now live-verifies which kind a camera is. As part of this, editing an unrelated setting
  on a stream-backchannel camera no longer silently turns its two-way audio off.

## [0.24.0] - 2026-08-24

### Added
- **Nightly sleep timelapse ("memories").** While a child's sleep window is open, Nightlight now samples a
  still from their camera every couple of minutes and, once the window closes, assembles the night into a
  short (~30-second) timelapse. A **Timelapse** card on the child's detail page plays the most recent night,
  with a strip of earlier nights to look back through. Frames come from the same local snapshot the alert
  image uses (no extra load on the camera), the keepsakes live alongside recordings on disk, and each child
  keeps their most recent 30 nights.
- **Sleep timeline now tells "child out of the crib" apart from "someone in the room."** Room-activity
  events on the Sleep detail view are labelled and coloured by which they are — movement while the child is
  out of the crib (between a detected exit and the next return) vs. movement while the child is still in the
  crib (a parent in the room) — instead of lumping both as generic outside-crib activity.
- **Out-of-bed / into-bed detection now feeds sleep times (experimental).** The frame-diff detector's
  crib entry/exit events are now persisted, and the nightly sleep computation uses them to derive a
  *refined* sleep onset and morning wake-up: onset waits until the child is actually placed in the crib
  (an empty, quiet crib no longer reads as sleep), and the morning wake is taken from the child actually
  getting out of bed — even when that happens a little after the sleep window closes. These refined times
  are computed alongside the existing movement-based estimate and shown on the Sleep detail view (with
  ▼ into-bed / ▲ out-of-bed markers on the night timeline) for validation; the headline figures still use
  the movement &amp; sound estimate for now.

### Changed
- **Simpler camera menu.** The detection quick-toggles for **Motion**, **Sound** and **Alerts** are now three
  compact icon buttons on a single row (tap each to turn it on/off), replacing the stacked switch rows.
  **Silence alerts** is now one button that reveals **15 min / 30 min / 1 hour** options when tapped (was a
  row of 30 min / 1 hour / 2 hours); while muted it becomes a one-tap un-mute.

### Fixed
- **Camera readings stay visible on a phone in landscape.** In landscape the top bar, bottom nav, and a full
  16:9 camera tile used to overflow the short screen, hiding each camera's temperature/humidity readings below
  the video. The header and nav are now slimmer and the video is capped in landscape so the whole tile — video
  plus readings — fits on screen.
- **Two-way audio no longer silently downgrades on ONVIF cameras.** For a camera that supports the ONVIF/RTSP
  audio backchannel (Thingino/Sonoff and most ONVIF cams), talk-back always uses the backchannel with the
  camera's stream credentials — a value left in the two-way-audio username field can no longer force the
  Hikvision ISAPI backend and quietly break talk on a plain edit. Applies on both add and edit.

## [0.23.0] - 2026-08-22

### Added
- **Quickly silence a camera's alerts.** The camera menu now has a **Silence alerts** section with
  30-minute / 1-hour / 2-hour buttons that temporarily mute *all* of that camera's alerts (motion, sound,
  ONVIF, MQTT) — handy when you're still up as the overnight alert schedule kicks in. While muted, the tile
  shows a small bell-off marker with the un-mute time, and the menu offers a one-tap **Un-mute**.
- **Get notified when the nightly sleep report is ready.** When a child's sleep window closes and their
  night is computed, Nightlight now sends a push (across whichever notification channels you have set up)
  with a one-line summary — time asleep, wake-ups, and wake-up time. On by default; only fires for a
  just-closed night, so restarts don't re-notify.

### Changed
- **Smaller, leaner Docker image.** The build now compiles/install backend dependencies in a separate
  stage, so the C/C++ compiler toolchain (gcc/g++/make) and python3 that only node-gyp needs at build
  time — plus the npm/node-gyp caches — no longer ship in the runtime image. This trims roughly a third
  off the image size and removes those build-only packages (and their scanner findings) from what runs
  in production. No runtime behaviour change.

## [0.22.0] - 2026-08-19

### Added
- **Restart the camera itself, not just the stream.** For cameras that support it over ONVIF, the camera
  menu now shows a **Restart camera** button beside **Restart stream** — it power-cycles the camera (useful
  when the picture is stuck in a way a stream restart can't fix), and appears only on cameras that can be
  rebooted this way.

### Changed
- **Restart stream now asks first.** Both **Restart stream** and **Restart camera** confirm before running,
  since each briefly takes the feed down for everyone.

### Security
- **Removed the unused `npm` from the runtime image.** The published Docker image no longer ships the
  base image's bundled npm (used only at build time), which clears the HIGH/CRITICAL scanner findings that
  came from npm's own bundled dependencies (they were never reachable at runtime — the app runs `node`,
  not npm).

## [0.21.0] - 2026-08-19

### Added
- **Watch a wake-up's clip right from the sleep breakdown.** In a child's sleep detail, each wake-up is now
  collapsed by default with a chip showing how many alerts fired; tap to expand it and see those alerts — and
  where a clip was recorded, play it inline (and download it) without leaving the page.
- **Pushover: choose a target device.** Pushover settings now have an optional **Device** field, so you can
  send alerts to just one device (or a comma-separated list). Leave it blank to alert all your devices as
  before; a bad device name is caught when you enable it.
- **Hover the sleep timeline for details.** On a child's night timeline, moving over the bar now shows a
  little bubble with the exact time, the sleep status at that moment (asleep / stirring / awake), and the
  room temperature then if a sensor was present. Works on touch too (drag along the bar).

### Changed
- **Tidier Account and Caregivers screens.** On your Account, **Change my password** now sits with your name
  and photo, **Notifications** moved up above **Signed in on**, and **Appearance**, **Two-factor
  authentication**, **Signed in on**, and **Notifications** each have their heading inside their own tile.
  On a caregiver's screen the identity fields are grouped under a **Caregiver details** tile, **Save changes**
  moved below the two-factor tile, and the photo and reset/remove actions are colour-coded (periwinkle for
  "Change photo", red for the destructive ones). Session rows no longer wrap the **Sign out** button onto a
  second line.

### Fixed
- **Quieter logs.** Benign, high-frequency FFmpeg timestamp warnings (and a burst of repeated "path not ready"
  messages while a camera briefly reconnects) no longer flood the logs, making the entries that actually matter
  much easier to read.

## [0.20.0] - 2026-08-18

### Added
- **"Restart stream" button on each camera.** In a camera's menu you can now force a fresh restart of its
  stream — handy if a feed has frozen or drifted behind live. It reloads the feed for everyone and the view
  reconnects at the live edge within a few seconds.
- **Wake-ups now show what the cameras flagged.** In a child's sleep detail, each wake-up in the breakdown
  now lists the motion/sound alerts that fired during that time (with the time, camera, and detail), so you
  can see what was happening when they woke.

### Changed
- **Consistent section headings across the app.** Card and section titles now share one style — matching
  the "Room climate" card — so headings read the same on every screen. On a child's page, **Cameras** and
  **Recent alerts** are now titles inside their cards; the sleep detail sections and all Settings headings
  match too. Settings sections are now grouped in tiles with the heading inside — **General** (theme
  presets, font, colours, temperature unit), **Camera controls**, **User management**, **Clip management**,
  **Logs**, and **About**. The **General** page's first tile is now headed **General Settings**.
- **"Change my password" stands out.** On the Account screen it's now a filled periwinkle button instead of
  a plain outline, so it's easier to spot.
- **The connection-mode toggle now reads "Low latency"** (was just "Low"), so it pairs clearly with
  "Compatibility".

### Fixed
- **A wedged "Low" (sub) stream now self-heals.** The low-resolution stream has its own background feed,
  and it could get stuck (running but no longer delivering video — e.g. after a camera drop/reconnect or a
  codec change) with nothing to recover it, so switching to **Low** quality showed no video until the whole
  app restarted. The watchdog now watches the low stream too and restarts it automatically, the same way it
  already does for the main stream.
- **Cameras that send Opus audio now work in Compatibility mode too.** Opus gives noticeably clearer audio
  on Low latency (WebRTC), but Compatibility (HLS) can't carry it, which was breaking that mode. Nightlight
  now serves Compatibility from a separate AAC audio feed while Low latency keeps the crisp Opus — so both
  modes work, whatever audio codec the camera uses (Opus, G711, or AAC).
- **A disabled camera no longer spams the logs.** Disabled cameras have no stream path, so the app no longer
  asks MediaMTX about them on every camera-list refresh — which had been logging a steady stream of
  "path not found" errors.

## [0.19.0] - 2026-08-18

### Added
- **Per-child sleep tracking with its own bedtime & wake time.** Each child now has a **Track sleep**
  toggle in their settings; turn it on and set that child's **bedtime** and **wake time**, and their sleep
  is estimated over exactly that overnight window. Turning it off stops the tracking (and the background
  work) for that child and hides their sleep card. This replaces the single app-wide window — each child
  can now have their own schedule. Existing children keep tracking on with the previous 19:00–07:00
  window. A child can still have more than one camera; their movement/sound is combined across all of them.
- **Sleep detail view with a night timeline.** Tapping a child's "last night" sleep summary now opens a
  full breakdown: a to-scale timeline of the night showing asleep vs awake stretches, each wake-up marked
  against a real time axis, plus a list of every awakening with its time and length. A date picker lets
  you step back through previous nights (about 30 days of history — the period the per-minute activity
  data is kept, which is lightweight to store). The timeline also distinguishes light **stirring** from a
  full **awake** stretch.
- **Room activity (movement outside the crib).** For a camera with a crib zone set, Nightlight now also
  tracks movement *outside* the crib — a parent coming in, or the child climbing out of bed — as a
  separate signal from stirring in the crib. These show on the sleep timeline as distinct "in the room"
  markers with a list of when they happened, and they help catch a morning wake where the child got out
  of bed (previously invisible, since in-crib motion sees nothing once they leave the cot). Wake detection
  also now bridges short quiet gaps, so intermittent fussing reads as one awakening rather than several
  missed stirs. (Outside-crib tracking starts collecting from this release; it doesn't backfill past
  nights. Motion *alerts* are unchanged — still scoped to the crib zone.)
- **Live "tonight so far" sleep.** The summary and detail no longer wait for the window to close in the
  morning: while a night is in progress the child's tile shows **"Tonight · so far"** and updates as the
  night goes, so an early-morning wake shows within a minute or two instead of only after the 7am window
  close. The detail timeline marks "as of now" and refreshes live; the final stored summary is still
  written when the window closes.
- **Room temperature on the sleep timeline, and a temperature-vs-sleep insight.** For a child whose
  camera has an MQTT temperature/humidity sensor, the sleep detail view now draws the night's room
  temperature as a line beneath the sleep timeline (on the same time axis, so you can see how warm the
  room was around a wake-up), with the night's average and range. Once there are a handful of tracked
  nights, a **"Sleep & room temperature"** card compares wake-ups on the child's warmer vs cooler nights
  and calls out whether warmer nights tend to mean more waking — a pattern guide, not a cause. Builds on
  the temperature/humidity history that was already being recorded; correlation strengthens as more nights
  are tracked.

### Changed
- **Sleep tracking now only runs during each child's window.** The background movement sampler for sleep
  tracking used to run around the clock; it now starts at each child's bedtime and stops after their wake
  time, so it isn't using camera-decode CPU all day for no benefit. No change to what's recorded overnight,
  and motion/sound *alerts* are unaffected — they still run whenever they're configured to.

## [0.18.0] - 2026-08-18

### Added
- **Camera-native motion over ONVIF.** Motion detection has a third source (Camera → Motion detection),
  alongside Nightlight's own frame-diff and "Camera via MQTT": **Camera via ONVIF**, where the camera
  reports motion over its ONVIF Event service and Nightlight subscribes directly — no MQTT broker
  required, and almost no server CPU. The option appears only for cameras that actually advertise a
  motion event topic (detected during the ONVIF probe); existing ONVIF cameras can enable it by
  re-running the ONVIF probe from the edit screen. Sleep tracking is unaffected — a child's camera still
  keeps its own in-app movement timeline regardless of which source fires alerts. The log viewer
  (Settings → Logs) gains an **ONVIF motion** filter chip for watching this source.

### Changed
- **Lower Compatibility-mode latency.** HLS segments are now 1s (was 2s), so Compatibility (HLS) mode
  runs closer to live on cameras with a short keyframe interval. For the lowest lag, set the camera's
  keyframe interval / GOP to about 1 second (≈ its frame rate) — Nightlight can't make a segment shorter
  than the camera's keyframe spacing.
- **The crib area can be more than one box.** The crib-zone picker (Camera → Motion detection) now
  supports **multiple rectangles**, so a crib on a diagonal (or an awkward corner) can be covered by a
  few boxes instead of one loose one — motion detection and sleep tracking count movement inside any of
  them. Tap a box to move or resize it, "Remove box" deletes the selected one, "Whole frame" clears all.
  Existing single-box zones keep working. (Also: the picker's buttons no longer wrap onto two lines.)

### Fixed
- **Talk-back now picks — and self-corrects — the right protocol.** Two-way audio has two backends
  (Hikvision ISAPI over HTTP, and the ONVIF/RTSP audio backchannel used by Thingino/Sonoff and most
  ONVIF cams). Previously the backend was chosen once and never revisited, so a camera that was
  re-pointed at a different device, or added before the ONVIF backchannel existed, could keep talking
  the wrong protocol — you'd press talk and nothing came out of the speaker. Now, whenever a camera is
  added or its ONVIF details are re-fetched, Nightlight actively verifies which protocol the camera
  really answers and stores that one, correcting a stale/mismatched backend. Re-fetch ONVIF on an
  affected camera's edit screen to fix it. (A genuine Hikvision won't answer the backchannel and stays
  on ISAPI.)

### Security
- **Hardened alert snapshot/clip serving against path traversal.** The routes that serve an alert's
  snapshot and recorded clip now hand `res.sendFile` a jailed `root` so Express itself rejects any
  attempt to escape the snapshot/clip directory, in addition to the existing integer-id and
  under-directory validation. No exploitable path existed (the flag from a security scan was a false
  positive), but the extra layer makes containment enforced by Express and clears the finding.
- **Removed string interpolation from SQL statements.** The retention-prune queries (activity samples,
  sensor readings) and the MFA-reset console script no longer build their SQL by interpolating values
  into the query text — the queries are now fully static with values bound as parameters. The
  interpolated pieces were all hardcoded constants (retention days) or fixed literals (never user
  input), so no SQL injection was possible; this removes the pattern a security scan flagged.
- **Guarded clip-recording file paths against traversal.** The clip recorder now validates the camera
  id and clip basename are safe single path segments before they're used to build ring/clip directory
  and file names. Both are always server-generated (a camera UUID and an integer event id), so no
  traversal was reachable; the guard fails closed against any future caller passing an unchecked value.

## [0.17.0] - 2026-08-17

### Added
- **Two-way audio now works on ONVIF cameras (not just Hikvision).** Talk-back previously only supported
  Hikvision's ISAPI protocol; cameras that do two-way audio over the ONVIF/RTSP audio backchannel (e.g.
  Thingino/Sonoff) silently did nothing. Nightlight now speaks the RTSP backchannel too — added ONVIF
  cameras that report an audio backchannel get talk-back automatically, reusing the stream credentials
  (no separate login). Existing ONVIF cameras can enable it by re-running the ONVIF probe from the edit
  screen.
- **Sleep tracking (estimated).** Each child's page now shows a **"last night" sleep summary** — time
  asleep, when they fell asleep and woke, number of wake-ups, and longest unbroken stretch — inferred
  from overnight movement and sound (no wearable, nothing to start; it's a sleep-*pattern* estimate,
  not a medical measurement). Works from any camera assigned to the child that runs motion or sound
  detection; the nightly window is set under Settings. Paired with a new **crib-area picker** on a
  camera's Motion detection screen: draw a box over the live view to focus motion detection and sleep
  tracking on the crib, so a fan or someone walking past isn't counted.
- **Room climate history.** For a camera with an MQTT temperature/humidity topic, Nightlight now keeps
  a rolling history of its readings (sampled every few minutes) and shows a **last-24h temperature &
  humidity chart** on that child's page. Previously these readings were live-only. This is the first
  piece of the upcoming sleep-tracking feature — the same overnight history it will build on — and is
  useful on its own for spotting a room getting too warm or dry.

## [0.16.0] - 2026-08-17

### Added
- **Offline-camera alerts.** Settings → Camera controls can now send a push notification when a camera
  stops delivering video for longer than a threshold you set (in minutes), and another when it comes
  back online. Off by default. Uses whatever push channels you already have set up (Firebase, Pushover,
  ntfy, Gotify) — handy for catching a camera that's quietly dropped off, like an MQTT camera that
  stops reporting.
- **"Camera not connecting?" diagnostic report.** When adding a camera fails (the ONVIF fetch or the
  stream check can't connect), the Add camera screen now offers to generate a redacted report — the
  stream's codecs (via ffprobe), any ONVIF details, and the address (no password) — to download and
  attach to a GitHub issue, so support can be added for that camera. Nothing is uploaded; the file
  stays on your device to review first.
- **Quick filters in the log viewer.** Settings → Logs now has one-tap chips (Errors, Warnings, Motion,
  Sound, MQTT, WebRTC, HLS, Recording) to narrow the log to one subsystem, on top of the existing
  free-text filter.
- **MQTT motion is now logged.** The server logs each inbound message on a camera's motion topic and how
  it was read (motion / no motion / skipped for cooldown or quiet hours), plus a one-off note the first
  time a topic delivers — so a camera that silently stops reporting motion (or a mistyped topic) shows
  up in the logs instead of just going quiet.
- **Clip management date filter is now a popup calendar.** Settings → Clip management — the day filter is
  a calendar; days that have clips are marked with a dot, and you can tap one or several days to filter
  to just those (Clear resets to all).

### Changed
- **Camera controls now have their own Settings page.** PTZ step size (previously under General) moved
  to **Settings → Camera controls**, alongside the new offline alerts.
- **Sign out removed from the Settings list** — it already lives on the Account page (tap your name at
  the top of Settings), so it was showing in two places.
- **Push notification secrets are now masked.** Settings → Push notifications (Pushover, Gotify, ntfy)
  no longer show your saved API tokens/keys in full — just a short masked preview (e.g. `a1b2••••••`)
  so you can tell which one is set. Leave a field blank to keep the current secret; type a new value
  only to replace it. The full tokens are no longer sent back to the browser at all.
- **Bigger camera tiles on tablet and desktop.** The camera grid now uses the full width of larger
  screens instead of a narrow centred column with wide empty margins, and tiles stretch to fill their
  row — so there's far less wasted space and each camera is shown larger. Phone layout is unchanged.
- **Desktop gets a left sidebar.** On wide screens the bottom tab bar becomes a vertical navigation
  rail down the left (with the app name at the top) — a more natural desktop layout than a stretched
  mobile bar. Phone and tablet keep the familiar bottom tabs.

### Fixed
- **Cameras that send AAC audio now work in Compatibility mode (and have Low-latency audio).** A camera
  whose stream carries AAC audio (e.g. some Thingino builds) previously broke Compatibility (HLS) mode
  entirely — MediaMTX's HLS muxer rejects two AAC audio tracks — and had no sound in Low-latency
  (WebRTC can't carry AAC). Nightlight now detects an AAC source and builds the WebRTC audio track as
  G711, so HLS gets a single valid audio track (video + sound in Compatibility) and Low-latency has
  sound too. G711-audio cameras are unchanged.
- **Clearer camera-report error when a camera can't be reached.** An unreachable camera in the "Camera
  not connecting?" report now reads "Timed out — no response from the camera (wrong IP/port, offline,
  or blocked by a firewall)" instead of the meaningless "ffprobe exited null".
- **Helpful message when an out-of-date mobile app can't export a file.** Downloading the diagnostics
  bundle or a camera report from an old installed app (one built before the file-export support was
  added) now says "Update to the latest app version and try again" instead of "Couldn't save the file
  on this device".

## [0.15.1] - 2026-08-16

### Changed
- Dependency and toolchain maintenance: **better-sqlite3 11 → 13** (a ground-up N-API rewrite), plus
  lucide-react, vite, hls.js, express-rate-limit, @vitejs/plugin-react, ws, and CI action updates.
- The container's Node runtime is no longer pinned to 24.18.1. better-sqlite3 13's rewrite resolves the
  shutdown crash that forced the pin, so the image now tracks the Node 24 line (`node:24-alpine`).

### Security
- Patched dependency security advisories surfaced by `npm audit`. **react-router → 7.18.2** clears a
  client-side CSRF advisory (specific to server/RSC routing, which Nightlight's client-only routing
  doesn't use — patched regardless). **ip-address → 10.5.0** clears SSRF/address-parsing advisories;
  it's pulled in transitively by the login rate-limiter and the MQTT client.

## [0.15.0] - 2026-08-14

### Added
- **Event recording — short video clips of detections.** Turn on “Save a clip when triggered” under a
  camera’s Motion or Sound settings and Nightlight keeps a rolling buffer of that camera, so each
  alert gets a short video (the pre-roll before the trigger through the post-roll after) attached to
  it. Alerts with a clip show a play button on their thumbnail; tapping opens the clip in a player
  (with a download button). Clip length is set globally under Settings → General → Recording
  (pre-roll and post-roll) and clips come out exactly that length. Off by default and opt-in per
  camera, so a camera only uses disk when you ask it to. Clips are captured with no extra load on the
  camera (they come off the stream Nightlight already pulls) and are stored on the server alongside
  the alert history. In the mobile app, **Download clip** saves the video into your phone's Downloads
  folder (the same native path the diagnostics bundle uses), since the in-app WebView can't do a
  browser download.
- **Recording retention & storage controls.** Under Settings → General → Recording you can set how
  long to keep clips (days) and a total storage cap (GB) — oldest clips are deleted first once either
  limit is passed (0 turns a limit off), while the alert and its snapshot are kept. The section also
  shows how much space clips are using and where they're saved. By default clips live under your data
  directory; set a `/recordings` mount + `CLIPS_DIR` to store them on a separate disk (e.g. an Unraid
  array) — see [docs/recording.md](docs/recording.md). Nightlight refuses to write clips to an unmapped
  container path (they'd be lost on recreate), and skips recording if the disk is nearly full.
- **Manage recorded clips.** The clip player has a delete button (with an “are you sure?” confirm) to
  remove a single clip — the alert and its snapshot stay. And **Settings → Clip management** (admin)
  lists every clip, lets you filter by date, and bulk-select clips to delete in one go.

### Changed
- **The Children tab looks nicer.** Each child now has their own card instead of a plain list row
  (a clean white card in light mode, the darker hero style in dark mode), and the avatar on a child's
  page is larger and easier to see. Tapping that photo opens it full-size.

### Fixed
- **Compatibility-mode (HLS) audio is no longer choppy.** For cameras that send jittery audio
  timestamps (e.g. the Sonoff), the fix that kept HLS from dropping to "No signal" was itself
  dropping/inserting audio samples, so the sound stuttered constantly. The audio timeline is now
  rebuilt from the sample count instead, which stays perfectly in order for the player **without**
  discarding samples — so Compatibility mode sounds clean. Low-latency (WebRTC) audio was never
  affected. (On a badly glitching camera, audio may now drift slightly out of lip-sync rather than
  stutter — a deliberate trade.)

## [0.14.0] - 2026-08-14

### Added
- **Two-factor authentication (TOTP).** Optional, per-account: Settings → Account → Two-factor sets it
  up from an authenticator app (QR or manual key) and issues 10 one-time backup codes. Login then asks
  for the 6-digit code after the password. Recovery is covered by backup codes, an admin "Reset
  two-factor" action on a caregiver, and a console failsafe (`src/scripts/reset-mfa.js`) for a locked-out
  admin — see `docs/mfa.md`. Works over LAN http, remote HTTPS, and in the app (no secure-context needed).
- **ntfy and Gotify notifications.** Push notifications is now a hub (a row per provider, like the
  Settings screen) covering **Pushover, Firebase, Gotify, and ntfy** — enable any combination and an
  alert goes to all of them. ntfy (ntfy.sh or self-hosted) carries the snapshot inline and works on
  iOS; Gotify is self-hosted, text-only. Each provider has its own config page with a Send-test button.
  See `docs/notifications.md`.
- **Avatar photos for children, caregivers and your own account.** Add a photo (child → avatar →
  Add photo; a caregiver's settings; Settings → Account). It's resized in your browser and saves
  immediately; the coloured initials remain the fallback everywhere an avatar shows.
- **Download a diagnostics bundle for bug reports** (Settings → Logs → "Report a problem", admin
  only). One click saves a redacted JSON snapshot — version/build, host + runtime info, camera &
  detection settings, live stream/MQTT/push status, and recent detection + camera-history events +
  server logs — to attach to a GitHub issue. Secrets (all passwords/tokens, credential-bearing URLs)
  are reduced to "is it set?" booleans, never their values, so it's safe to share. In the Android app
  it saves straight to the phone's Downloads folder (falling back to the share sheet on older devices),
  since the WebView can't do a browser-style download.
- **Per-camera settings, and Motion / Sound / Schedule, are now their own screens.** Editing or adding
  a camera opens a full page (reached from the tile's gear → "Camera settings"), and detection is split
  into separate Motion, Sound and Schedule screens instead of one long form. Changes apply immediately
  (no Save button) — toggles are switches, and the alert snapshot URL lives with the motion settings.
- **Edit your own name.** Settings → Account now lets any user set their First / Last name (the login
  username stays admin-managed).

### Changed
- **Child-centred navigation — four bottom tabs: Live · Children · Cameras · Settings.** Children is
  its own tab that opens each child's page (their cameras, their alerts, and — soon — their sleep
  summary); tap a child's avatar to edit them. Cameras is its own tab with richer rows (live thumbnail
  + Online/Offline pill and capability badges). Caregiver management moved into Settings (admin).
  Sub-pages have a labelled back button that returns you to where you came from.
- **New light visual theme, now the default.** A lighter, calmer look: periwinkle for interactive
  elements (tabs, switches, sliders), your accent colour (gold by default) for primary buttons and the
  camera glow, and a navy top bar. Dark and System remain under Settings → Account → Appearance (the
  choice is per-device).
- **Detection alerts now show snapshots and are visible to any signed-in user.** Each detection's image
  is captured on every alert (not just when push is enabled), saved one file per alert, shown as a
  thumbnail, and pruned with the alert history (kept up to 30 days).
- **Room temperature & humidity show with thermometer / droplet icons, larger and bolder** (~20%), so
  the two readings read at a glance instead of running together in one line.
- **The camera tile's gear opens a bottom sheet** (grabber, grouped rows, Done) with quick controls:
  Connection mode (Low / Compatibility) and Quality (High / Low) as segmented buttons, admin quick
  Motion / Sound / Alert-schedule toggles (each with its icon), a Stop / Start camera button, and a
  Camera settings shortcut. Swipe the sheet down to dismiss it on touch devices.
- **Settings that apply the moment you flip them now use a pill toggle switch** instead of a checkbox,
  so the control's shape tells you whether a change is instant or only takes effect when you press Save.
- **Account, About, Change server and Sign out moved into the Settings tab** (the header hamburger menu
  is gone); the app version shows on the About row, and the MQTT row shows its live connection status
  as a coloured badge for admins — green Connected, red Disconnected, grey Off.
- **Back navigation:** a swipe from the left half of the screen, and the Android hardware Back / edge
  back-gesture (via the app's new `@capacitor/app` plugin), both step back one screen instead of
  exiting. Not active on the Live dashboard, where the tiles own their own gestures.

### Fixed
- **PTZ no longer dims the video or eats arrow taps.** The pan/tilt pad now has its own transparent
  layer instead of reusing the gear sheet's dimmed backdrop, which sat over the arrows — so the D-pad
  works again.
- **Settings sub-pages put their back button in the nav bar** like every other page, instead of a stray
  link below it.
- **Opening a camera, child or caregiver form no longer pops up the keyboard** automatically.
- **Light-mode polish:** form fields are now white (not pale lavender); the MQTT icon is cropped and
  aligned to match the other icons, and its description covers both room sensor readings and
  camera-side motion detection; list / menu labels (Pushover, Firebase, children, cameras…) are larger
  and easier to read; and the ONVIF "Fetch" / "Verify login" buttons are a filled periwinkle (matching
  an active toggle) so they read clearly.

## [0.13.0] - 2026-08-10

### Added
- **Adjustable PTZ step size** (Settings → General → Camera controls). Sets how far a camera moves
  per tap of the pan/tilt D-pad, for cameras using precise RelativeMove positioning. Defaults to 12
  (suits the common Sonoff pan/tilt cams); tune to taste.

### Fixed
- **PTZ steps are consistent on cameras with erratic ONVIF timing.** Cheap pan/tilt cams (Sonoff/
  thingino) answer the ONVIF *ContinuousMove* call with wildly variable latency (0.3–2.2 s) and move
  the whole time, so a fixed "start → hold 200 ms → stop" nudge travelled a different distance every
  press — the camera felt like it ran on unpredictably. Nightlight now uses ONVIF **RelativeMove**
  (the camera moves a fixed distance and stops itself — no timing race) on cameras that support it,
  falling back to the old continuous-move nudge on those that don't. Support is detected once per
  camera and cached.

## [0.12.0] - 2026-08-10

### Added
- **Sound detection (crying / loud noise).** A new per-camera **Sound detection** toggle listens to
  the camera's audio and alerts when sound stays **above the room's ambient level** for a set time.
  It **learns the ambient continuously** — a white-noise machine or fan (even switched on hours after
  boot) is absorbed into the baseline, so only a sustained rise above it (like crying) triggers.
  Per-camera **sensitivity / confirm / cooldown**, shares the same quiet-hours schedule as motion,
  same Recent-alerts + Firebase/Pushover push (with snapshot). Needs a camera with a microphone;
  off by default. (Cry-*classification* is a possible later add-on if loudness proves too noisy.)
- **MQTT motion source — let the camera detect motion.** Each camera now has a **Detection source**:
  *Nightlight (frame difference)* — the existing, works-on-any-camera default — or **Camera via
  MQTT**, where the camera detects motion on its own hardware (thingino, sonoff-hack, etc.) and
  publishes it; Nightlight just consumes the event. That uses **~no server CPU** for that camera and
  is usually more accurate. Set the camera's **motion topic** (and, only if needed, a payload value —
  it auto-recognises `ON`/`true`/`1`/`motion`/`{"motion":true}` and similar). Same downstream as
  frame-diff: Recent-alerts entry + Firebase/Pushover push, same per-camera cooldown and quiet-hours.
- **Optional camera snapshot URL.** If a camera exposes an HTTP snapshot endpoint, set it and alert
  images are grabbed from it — instant and clearer than pulling a frame from the stream (no keyframe
  wait). Basic-auth in the URL is supported; blank falls back to the stream grab. Works for both
  detection sources.
- **Alerts open the server that sent them (multi-server deep links).** If you use the app against
  more than one Nightlight server (e.g. production and a staging box), tapping an alert now opens the
  **server the alert came from** instead of whichever server the app happened to be showing. Each
  server learns its own public address automatically (zero-config, from the app on registration) and
  stamps it onto its alerts — Pushover via the deep link, Firebase via the notification payload. If a
  server hasn't learned its address yet, alerts open in place as before. (Needs app **v0.7.0+** for
  the switch to take effect.)

### Fixed
- **Motion-alert snapshots grab more reliably.** The one-shot frame grab has to wait for the
  camera's next keyframe, so on cameras with a long keyframe interval it occasionally hit the 5s
  timeout and the alert (both channels) went out text-only. Startup buffering is trimmed and the
  timeout raised to 8s so almost all grabs land; a rare miss still falls back to text cleanly.

## [0.11.0] - 2026-08-09

### Added
- **In-app banner for push alerts while the app is open.** Android doesn't show a system-tray
  notification for a Firebase push that arrives while the app is in the foreground, so those alerts
  were previously invisible until you backgrounded the app. A motion alert now shows a tappable
  in-app banner (tap → nursery) when it arrives with the app open. (Pushover already shows its own,
  as a separate app.)
- **Firebase motion alerts now include the snapshot too** (previously Pushover-only). FCM can't
  carry image bytes, so the triggering frame is served from a short-lived, unguessable URL that the
  phone fetches — built on the address each device reaches the server through (works on the LAN or
  remotely). The URL holds a single frame for a few minutes, then expires. The frame is captured
  once and shared by both channels.

## [0.10.0] - 2026-08-09

### Added
- **Per-camera alert schedule ("only alert during set hours").** In a camera's Motion detection
  settings you can now restrict alerts to a time window — e.g. 20:00 to 07:00 (overnight windows
  work). Outside the window, motion is ignored completely: **no push and no in-app Recent-alerts
  entry**. Uses the app timezone from Settings; off by default (alert 24/7).
- **Pushover notifications** as an alternative to Firebase — much simpler to set up and it **works on
  iOS** (the recipient installs the Pushover app; no Firebase project, no Apple Developer account).
  Configure an application token + user/group key in **Settings → Push notifications**; it validates
  with Pushover on save and has a **Send test** button. Motion alerts include a **snapshot** of the
  frame that triggered them and a deep link to open the Nightlight app. Firebase remains available.

### Fixed
- **PTZ now works on cameras whose ONVIF user is password-protected.** PTZ commands skip the ONVIF
  connect handshake (to tolerate minimal cameras), which also skipped the WS-Security clock sync — so
  authenticated moves carried a stale ~1970 timestamp that cameras enforcing auth rejected. PTZ now
  seeds the clock (from the camera's own time, falling back to the server's) before each move.
- **PTZ nudges are steadier and no longer "run away" past a tap.** Each nudge's Stop was best-effort
  with no retry, so a single dropped/rejected Stop let the move coast to its ~3s failsafe; the Stop is
  now retried and logged and the failsafe shortened. Nudge speed was also lowered so cameras with slow,
  variable ONVIF response (e.g. Sonoff-hack) travel a smaller, more consistent amount per tap. PTZ now
  logs a per-nudge line (velocity, timing, Stop result) for troubleshooting.

## [0.9.0] - 2026-08-04

### Added
- **A dedicated "Enable push notifications" switch in Settings → Notifications**, separate from motion
  detection. Turning it on **validates your Firebase files are present and valid** and refuses (with a
  message naming what's missing) otherwise, so push can't be left half-configured. Motion detection
  and the in-app **Recent alerts** list are unaffected — they work with or without push.
- **A "Clear log" button on each list under Settings → Logs** (Recent alerts, Camera history, and
  Recent logs), each behind an in-app "are you sure?" confirmation. Clearing the logs buffer doesn't
  affect `docker logs`.

### Changed
- **Settings is now split into focused sub-pages** instead of one long scroll: a hub lists **General**
  (app name, timezone, theme, font, colours, temperature unit), **MQTT**, **Push notifications**,
  **User management**, and **Logs** (recent alerts, camera history, server logs). **Caregiver accounts
  and "all active sessions" moved out of Account into Settings → User management**; Account keeps your
  own profile, password, this-device sessions, and per-device notification toggle.
- **Push is now off until an admin enables it** (above), rather than sending as soon as the Firebase
  files exist. Enabling also initializes Firebase on the spot, so dropping the files in no longer
  needs a container restart.

### Fixed
- **Motion detection can now be set when *adding* a camera**, not only when editing — the Add camera
  form gained the same Motion detection section, applied as soon as the camera is created.

## [0.8.0] - 2026-08-04

### Added
- **Motion detection (per camera).** Turn it on for a camera in Cameras → edit and Nightlight
  watches its video server-side for movement, logging an alert (Settings → **Recent alerts**) when
  motion is sustained past a confirmation delay — at most once per cooldown. Tunable **sensitivity**,
  **confirm** delay, and **cooldown** per camera. It samples the low-quality sub-stream when there is
  one (so it's cheap), and is off by default. Currently watches the whole frame — a crib-zone picker
  is a planned follow-up.
- **Push notifications for detection alerts (Android).** When a camera with motion detection sees
  movement, the server sends a push notification to the app, so you're alerted even when it's closed.
  Self-hosted-friendly: each install uses its **own Firebase project** — drop your Firebase
  **service-account** key and **google-services.json** into `DATA_DIR` (absent = push simply disabled;
  the in-app **Recent alerts** list works regardless), and the app initializes Firebase at runtime
  from your server (the released APK is generic — nothing baked in). Opt in per device under
  **Account → Notifications**. Full setup in `docs/notifications.md`. iOS waits on APNs (deferred).

## [0.7.1] - 2026-08-03

### Changed
- **The audio-liveness watchdog now recovers stalled audio in ~30–60s instead of 2–4 minutes.**
  It checks every 30 seconds (was every 2 minutes); it still requires two consecutive stalled
  checks before restarting a camera, so brief blips are ignored. The check is cheap on a healthy
  camera (it returns in well under a second), so the faster cadence adds negligible load — a
  genuinely stalled camera is just healed much sooner. A chronically flaky camera will restart
  more often as a result; the real fix for that is the camera itself.

## [0.7.0] - 2026-08-03

### Added
- **Choose stream quality per camera (High/Low).** If a camera exposes a lower-resolution
  sub-stream, add its path in Cameras → edit ("Low-quality stream path", e.g. `/Streaming/Channels/102`
  on Hikvision) and each tile gains a High/Low choice in its settings menu. Low is a fallback for
  slow or congested connections; the tier comes straight from the camera's second stream, so there's
  no extra video transcoding on the server. The choice is per-device (like mute). *(The sub-stream
  currently runs continuously alongside the main one; an on-demand version is a planned follow-up.)*
- **Two-way audio (talk-back).** Cameras that support it now show a **talk** button — tap to start
  talking through the camera's speaker (the button turns red and pulses while live), tap again to
  stop (and it auto-stops after a couple of minutes as a safety net). Your voice is captured, encoded
  to G.711, and streamed to the camera, and the camera's own audio is ducked while you talk (it's
  half-duplex). Set it up per camera in Cameras → edit by entering the camera's
  **web login** (for Hikvision, the User Management account — separate from the ONVIF user). Only the
  Hikvision ISAPI backend is implemented so far.

## [0.6.3] - 2026-08-02

### Removed
- **iOS Compatibility-mode background audio is no longer supported** (it was added in 0.6.2). On iOS
  a Compatibility (HLS) stream is a native media item that iOS controls itself — it inconsistently
  showed the camera name/artwork, wouldn't reliably route the lock-screen Pause, and got confused
  with several cameras or when switching modes. It caused more problems than it solved, so it's been
  removed along with its server-side audio-only sidecar stream. **Background listening on iOS now
  requires Low latency**, which works reliably (its WebRTC audio isn't a native media item, so
  Nightlight fully owns the lock-screen name, artwork, and controls). The Background option is
  hidden for a camera set to Compatibility on iOS. Android is unaffected — both modes still do
  background audio there via the foreground service. See KNOWN-ISSUES.md.

### Fixed
- **Pull-to-refresh no longer restarts the cameras server-side.** The server-side reconnect added in
  0.6.2 restarted the transcoders for *every* device, so a refresh on one phone interrupted the
  stream on every other viewer. Pull-to-refresh is back to a local, client-only reconnect; a genuine
  upstream wedge is handled by the server's own audio-liveness watchdog.
- **Stopping the cameras now clears the Now Playing tile immediately.** Previously it could leave a
  stale, paused lock-screen tile behind whose Play button did nothing.

## [0.6.2] - 2026-08-01

### Added
- **Self-healing for stalled camera audio.** A new watchdog periodically checks that each camera's
  audio is actually *flowing* (not just that the track is declared) and force-restarts a camera
  whose audio has stalled while video kept going — a state the existing frame/ready watchdog can't
  see (the stream still reads "ready"), and the reason sound would work in VLC but not the app until
  a manual restart. Confirmed over two consecutive checks so a blip never triggers a needless restart.
- **Pull-to-refresh now reconnects the cameras server-side**, not just the client. Previously a
  refresh only rebuilt the phone's connection, which couldn't fix a stream wedged upstream; now it
  also restarts the transcoders, so pulling to refresh clears that class of problem.
- **Compatibility (HLS) mode can now sustain background audio on iOS too** — previously only Low
  latency (WebRTC) could, because iOS suspends the video element HLS plays through. The transcoder
  now also publishes an audio-only stream that iOS keeps alive in the background. (Audio smoothness
  in Compatibility mode depends on the camera's keyframe cadence; Low latency stays the smoothest.)

### Changed
- The lock-screen / Now Playing artwork is now a clean full-frame image, with no white or coloured
  border at any size.

### Fixed
- Low-latency (WebRTC) audio/video could silently stop reaching clients after a container
  restart or deploy: MediaMTX's WebRTC address auto-detection sometimes ran before host
  networking was ready and advertised only `127.0.0.1` (unreachable by any client) for the whole
  session — while every camera still showed healthy, because nothing in the stream health touches
  the WebRTC ICE candidate. The app now detects the host's own routable IP and passes it to
  MediaMTX explicitly (alongside any `PUBLIC_HOST`), and waits briefly for the network at startup,
  so a reachable WebRTC address is always advertised.

## [0.6.1] - 2026-07-31

### Fixed
- Switching servers ("Change server" in the native app) now immediately stops all camera
  audio/video and the background-audio service before restarting, instead of leaving the old
  server's sound playing after the switch and stacking a second audio session when you returned.
- The app is no longer pinch/double-tap **page-zoomable** (it's a fixed-layout app, not a
  scrollable document). This fixes an Android bug where double-tapping the Picture-in-Picture
  window zoomed the entire UI and left it stuck zoomed until an app restart. (A camera tile's
  own double-tap-to-zoom is a separate JS/CSS transform and still works.)
- The lock-screen / Now Playing title (and the Android background-listening notification) shows
  the **camera's name** when you're listening to one camera, or **"Multiple Cameras"** when
  several are in Background mode — updating live as cameras join or leave. Pausing/resuming from
  the lock screen now pauses/resumes **all** the background cameras together, not just one.
- On the mobile lock screen / Now Playing, a Background-audio camera now shows its **name and
  app artwork** (instead of just "Nightlight" with a blank tile), and its **Pause/Play controls
  work** — Pause genuinely pauses and Play resumes, instead of dropping the session (which showed
  another app's "now playing" and couldn't be resumed from the lock screen). Background audio on
  iOS runs through **Low latency** mode, which keeps playing with the screen off; Compatibility
  (HLS) is a foreground option there, since iOS suspends its video element in the background.
- Fixed Background-mode audio staying silent after a lock-screen/notification Pause until a full
  app restart: tapping a tile's audio button now clears a lingering background-pause.
- On iOS, a camera in **Compatibility** mode no longer offers the Background-audio state (its
  speaker toggle is just mute/unmute) — since iOS can't sustain HLS audio in the background,
  offering it there was misleading. Switching a camera to Compatibility while it's listening in
  Background drops it back to plain On.
- A failed ONVIF fetch caused by a wrong/missing ONVIF username or password now says so
  explicitly ("The ONVIF username or password appears to be incorrect… repeated wrong attempts
  can temporarily lock the camera"), instead of a vague "no media profiles found" — and a
  camera that has already locked itself out reports that clearly too. This stops the blind
  retrying that triggers the lockout in the first place.
- Errors while adding/editing a camera (a failed ONVIF fetch, or a save that couldn't reach
  the camera) now appear **inside the add-camera dialog** instead of in the page banner hidden
  behind it, so you can actually see what went wrong.
- A failed ONVIF fetch now returns a normal 4xx (not a 5xx), so a reverse proxy (e.g.
  Cloudflare) passes the real error message through instead of swallowing it and showing a
  bare "Request failed (502)". Also capped the probe at 18s so a truly unresponsive camera
  still fails with a clear message rather than hanging.

## [0.6.0] - 2026-07-28

### Added
- **Stop/Start a camera's playback per device**, from the tile's ⚙ menu. Stopping tears that
  camera's stream down on this device only (showing a "Camera stopped" message) so you can kill
  the ones you don't need and save bandwidth — handy on cellular — without affecting the
  server-side stream or other viewers. The choice is remembered per camera on that device.
- **Enable/Disable a camera** from the Cameras screen, alongside Edit and Remove. Disabling
  turns the whole stream off server-side (stops its transcoder and drops its MediaMTX path, so
  it consumes no camera/network/server resources) and hides it from the live grid, without
  deleting the camera or its history. Re-enable to bring it back.
- The Cameras screen now shows three capability flags — **ONVIF**, **PTZ**, and **Two-way
  Audio** — on every camera (green = yes, red = no), for consistency, rather than only on
  ONVIF-added ones.

### Changed
- The Cameras screen cards were reorganised so the Edit/Remove/Enable actions line up with the
  camera name at the top of the card instead of floating against the middle of the details.

### Fixed
- Disabling or removing a camera in the native app no longer crashes the whole UI. Tearing down
  a tile's native background-audio listener assumed Capacitor's `addListener` returned a promise;
  on versions where it returns the handle directly this threw `.then is not a function` during
  the tile's unmount. Listener teardown now handles both shapes.
- An unexpected UI error no longer blanks the whole app to a white screen that needs a restart
  to recover — a top-level error boundary now catches it and offers a Reload button (showing the
  underlying error for diagnosis) while keeping the app running.
- The lock-screen / Now Playing controls (mobile) now show the camera that's actually in
  Background mode, instead of whichever camera connected most recently. Ownership of the
  system media session is now held only by the Background-audio camera rather than clobbered
  by every camera on connect.

## [0.5.2] - 2026-07-27

### Added
- The About page now shows **build provenance** for the running instance — branch, short
  commit, and build date. Lets you confirm exactly which code a server is running (e.g. that
  a dev push actually reached staging, or which commit is in production) without relying on
  the version number, which only changes at release.

### Fixed
- The add/edit/remove dialog title no longer detaches and floats at the top of the screen
  when the dialog's content is scrolled (a regression from the 0.5.1 keyboard fix); the
  header now scrolls with the content as normal.

## [0.5.1] - 2026-07-27

### Fixed
- Add/edit dialogs no longer get pushed up under the status bar/notch when the on-screen
  keyboard opens on mobile, hiding the field you're typing in. The dialog now sizes itself to
  the space above the keyboard and scrolls internally (so the focused field stays visible),
  its top stays clear of the safe area, and the title/close row stays pinned at the top.

## [0.5.0] - 2026-07-27

### Added
- **ONVIF auto-fill when adding a camera.** Enter the camera's IP and ONVIF username/password
  in the Add-camera form and Nightlight connects over ONVIF to fetch the RTSP URL and detected
  codec/resolution automatically, instead of hand-typing the RTSP path. Resilient to minimal
  ONVIF servers (falls back to the media service directly when a camera faults on the usual
  capability calls) and reconstructs the RTSP URL from the camera's IP + your credentials
  rather than trusting the (often wrong) host/creds the camera returns. Manual RTSP entry
  stays available. This is Phase 1 of planned ONVIF support (discovery-by-IP; multicast scan
  intentionally skipped as it can't cross VLANs). See `planning/onvif-and-two-way-audio-scope.md`.
- **Two-way-audio capability detection.** Adding a camera via ONVIF now also checks whether it
  exposes an audio output (the two-way-audio backchannel) and shows a badge in the Cameras
  list ("Two-way audio" / "No two-way audio"). Informational for now — groundwork for actual
  push-to-talk later, which will only ever be offered on cameras that report support. (Phase 2
  of the ONVIF plan.)
- **Pan/tilt control (PTZ).** Cameras that report PTZ over ONVIF get a move button on their
  camera tile; tapping it opens a D-pad. Each press moves a fixed, consistent amount — the
  server starts, briefly holds, then stops the move ("nudge"), so distance doesn't depend on
  how long you tapped or on network timing. Holding an arrow repeats the nudge for continued
  movement, and every move self-stops (with a server-side timeout backstop), so it can't run
  away past the limit. Only shown on PTZ-capable cameras. See `planning/ptz-control-scope.md`.
- **PTZ and Two-way Audio badges** in the Cameras list for ONVIF-added cameras — green when
  supported, red when not. (Manual cameras show neither, since their capabilities aren't
  probed.)
- **Stream validation on save.** Adding or changing a camera's address now tests the RTSP
  stream first (over TCP, briefly) and reports failures like wrong credentials or an
  unreachable path up front, instead of silently saving a dead camera. If it can't reach the
  camera (e.g. it's momentarily offline) it offers "save anyway."

### Changed
- **Camera credentials are entered as separate fields, not inside the RTSP URL.** The
  add/edit camera form takes IP address, port, stream path, username, and password as
  distinct fields, and the app assembles the `rtsp://` URL server-side. The password is never
  sent back to the browser or shown in a URL: the Cameras list shows a credential-free
  address, and when editing, the password field is blank and left blank means "keep the
  existing password." Fixes credentials being visible in plain text on the camera screen.
- **ONVIF auto-fill simplified** to a single "Fetch" button that uses the IP you've already
  entered — no separate ONVIF login fields. Credentials are optional for the fetch (most
  cameras answer unauthenticated); you enter the camera login once, in the shared username/
  password fields.

## [0.4.9] - 2026-07-27

### Changed
- A brand-new visitor on a device now starts **muted** rather than unmuted. Muted audio
  autoplays cleanly (no browser gesture needed), and it's the politer default. Returning
  visitors are unaffected — each camera still remembers whatever you last set it to.

### Removed
- The "🔈 Tap for sound" prompt. When a browser blocks unmuted autoplay (no interaction yet
  on the page), the stream now just resumes silently on your first click/tap anywhere
  instead of showing a prompt to dismiss. Combined with the muted default above, most opens
  never hit the block at all.

## [0.4.8] - 2026-07-27

### Changed
- Softened the camera tile corners a little less aggressively (16px → 10px radius).

### Fixed
- Camera tiles are now 16:9 (were 16:10), matching the native aspect ratio of virtually all
  IP cameras. The taller tile made `object-fit: cover` crop the left/right edges, which was
  hiding the camera's own on-screen timestamp; at 16:9 the full frame shows.

## [0.4.7] - 2026-07-27

### Changed
- Leaving Picture-in-Picture now returns you to where you were, not always to fullscreen.
  If you opened PiP from the dashboard, expanding it back drops out of the fullscreen it
  used internally and returns to the dashboard; if you were already fullscreen on a camera,
  it stays fullscreen. (Uses the native PiP-mode signal from nightlight-mobile 0.4.1.)
- Restyled the on-video overlay controls (mute / settings / PiP / fullscreen): dropped the
  grey box, and the icons are now larger and white with a soft black glow, so they read
  cleanly over any footage without a heavy chrome background. Background-listening keeps an
  accent tint to stay distinguishable.

## [0.4.6] - 2026-07-27

### Added
- Background audio can now be **paused and resumed** from the system media controls -
  Android's notification (a Pause/Resume button next to Stop) and iOS's Now Playing
  controls (Control Center / lock screen). Pausing mutes the stream rather than
  disconnecting it, so resuming is instant and stays at the live edge. Both routes share
  one app-wide pause, so it stays consistent. (Android notification button needs
  nightlight-mobile 0.4.1; iOS is frontend-only via the Web Media Session API.)

### Fixed
- In the Android app, the on-video overlay buttons (mute / settings / fullscreen) are now
  hidden while a camera is floating in Picture-in-Picture, where they only obscured the
  small window. Driven by the native PiP-mode signal (nightlight-mobile 0.4.1).

## [0.4.5] - 2026-07-27

### Changed
- Minimizing the app now fully disconnects each camera stream unless it's in Background
  mode, instead of just muting it. Previously a backgrounded app in On/Off audio mode kept
  the WebRTC/HLS connection open — still pulling video and audio over the network and
  decoding it — until the OS eventually froze the WebView, a needless battery and data
  drain. The stream now tears down immediately on minimize (and reconnects on return).
  Background mode is deliberately exempt: keeping the connection alive with the screen off
  is its whole point. Affects both mobile apps.

## [0.4.4] - 2026-07-27

### Fixed
- Picture-in-Picture in the Android app now floats just the camera video instead of the
  whole app UI. Because Android's Activity PiP can only float the entire window, the PiP
  button now fullscreens the tile first (so the window *is* just the video) and then enters
  PiP. Auto-PiP-on-leave is likewise now gated on a camera being fullscreen — pressing Home
  from the grid just backgrounds normally (audio continues via the foreground service),
  while pressing Home from a fullscreen camera floats that camera. Frontend-only; works with
  the existing 0.4.0 APK. (Browser and iOS behavior unchanged — they use the web `<video>`
  PiP API, which already floats a single video.)

## [0.4.3] - 2026-07-27

### Fixed
- Camera timestamp glitches are now corrected at the source: FFmpeg replaces each incoming
  packet's timestamp with the server's arrival time (`-use_wallclock_as_timestamps 1`)
  rather than trusting the camera's own clock. Some cameras (e.g. the Sonoff GK-200MP2-B)
  send jittery/backward audio timestamps and occasional corrupt video timestamps; fixing
  them at the input covers *every* downstream track at once, including the WebRTC copy
  tracks that the HLS-only audio resampler (0.4.1) couldn't reach — so Low latency mode's
  audio flapping is addressed too, not just Compatibility mode. Trade-off: timing is now
  arrival-based, so A/V lip-sync may drift slightly; acceptable for a live monitor.

## [0.4.2] - 2026-07-27

### Fixed
- The camera tile's Picture-in-Picture button now works in the Android app. Android's
  WebView doesn't support the web `<video>` PiP API (which is why the button did nothing
  there, while working in a browser), so it now routes through the native shell's Activity
  PiP instead. Also auto-enters PiP when you leave the app while watching. Pairs with
  nightlight-mobile 0.4.0 — needs that APK; on older APKs it harmlessly falls back to the
  old behavior. (Android floats the whole app window, not a single tile — an OS
  limitation.)

## [0.4.1] - 2026-07-27

### Fixed
- Compatibility (HLS) mode no longer shows "No signal" when a camera sends jittery or
  briefly-backward audio timestamps. The AAC audio track now runs through an async
  resampler (`aresample=async=1`) that rebuilds a continuous, monotonic timeline, so the
  camera's audio-clock glitches (logged as "Queue input is backward in time") can't stall
  the HLS muxer. Root cause is camera-side (see `KNOWN-ISSUES.md`); this keeps
  Compatibility mode playable through it. Low latency (WebRTC) was unaffected either way.

## [0.4.0] - 2026-07-24

### Added
- **Pull-to-refresh** on the camera dashboard: pull down to rebuild every camera's stream
  connection without restarting the app. This is the fix for a camera that shows
  disconnected on one device and won't come back on its own - a WebRTC connection that's
  wedged "connected" but no longer delivering frames. Crucially it works inside the native
  mobile apps too, where the browser's own pull-to-refresh gesture doesn't exist (so the
  previous "just pull to refresh" advice couldn't actually be followed there). The
  browser's native page-reload pull is suppressed so it can't fire underneath it.

### Changed
- Troubleshooting docs, the Camera history panel, and `KNOWN-ISSUES.md` now point to
  pull-to-refresh (which works everywhere) rather than "close and reopen the app".

## [0.3.0] - 2026-07-24

### Added
- **Camera history** panel in Settings (admin): a persistent, at-a-glance log of camera
  drop-outs, recoveries, and transcoder restarts, so "was that the camera, the server, or
  just my phone?" can be answered from the app instead of by reading `docker logs`. A real
  outage shows up here (every device saw it); a camera stuck on only one phone with nothing
  in the history is that phone's WebRTC connection - reopen the app. Kept for up to 30 days
  and hard-capped so it can't grow the data volume unbounded.
- `KNOWN-ISSUES.md`, a catalogue of understood quirks (camera-firmware glitches, the
  wedged-WebRTC-on-one-device case, the 30s watchdog recovery window, DTS log noise) with
  what each means and whether it needs any action. Linked from the README's Troubleshooting
  section, which also gained a note about the reopen-the-app fix for a stuck camera tile.

## [0.2.5] - 2026-07-24

### Fixed
- The "Add to Home Screen" install banner no longer appears inside the native
  mobile app (it's only meaningful in a browser; the native WebView doesn't
  report standalone display mode, so it was slipping through).

## [0.2.4] - 2026-07-24

### Changed
- The About page's mobile-app GitHub link now points to `sauso/nightlight-mobile`
  (the companion repo was renamed from `nightlight-android` ahead of iOS support).

## [0.2.3] - 2026-07-24

### Security
- Upgraded react-router 6 → 7, clearing a moderate advisory (GHSA-337j-9hxr-rhxg,
  an SSR-only issue that this client-only SPA was never exposed to). No API
  changes were needed - the app uses only React Router's library-mode surface,
  which is unchanged in v7.

## [0.2.2] - 2026-07-24

### Fixed
- A camera glitch could leave two FFmpeg processes fighting over the same
  MediaMTX path indefinitely - MediaMTX lets a new publisher override the
  current one, so each process kicked the other off and restarted, flapping the
  stream every ~10 seconds (observed: 901 restarts over 2.5 hours overnight).
  A crashed process now only restarts itself if it still owns the camera, and
  re-checks ownership when its 5-second restart timer fires.

## [0.2.1] - 2026-07-23

### Added
- "Not a safety device" notice in the README and on the About page: Nightlight is
  not a medical device and never a substitute for adult supervision.

## [0.2.0] - 2026-07-23

### Added
- MQTT can now be switched off in Settings without losing the saved broker
  config - previously the only "off" was clearing the host, and a temporarily
  stopped broker meant endless reconnect attempts in the logs.
- Text filter on the log viewer (case-insensitive, with a match count) - much
  easier to find specific events on a phone.
- About page in the menu: app version, GitHub / changelog / issue links, and a
  way to support the project.

## [0.1.0] - 2026-07-23

### Added
- "Change server" menu item in the hamburger menu, shown only inside the Android app —
  clears the saved server address and returns the native shell to its setup screen
  (pairs with nightlight-android 0.1.0).

### Fixed
- White bar below the bottom navigation on iOS, revealed by Safari's elastic
  overscroll (the page background now extends behind the document).
- Gray placeholder play icon showing on camera tiles before a stream connects in the
  Android app (the WebView's default poster-less video affordance; suppressed with a
  blank poster).
- Returning to the Android app after long background listening no longer forces a full
  reload — the reload-on-return recovery is skipped when the native foreground service
  was holding the connection alive the whole time, so the stream continues unbroken.

### Security
- Camera edit/delete now require the admin role (previously any caregiver could
  repoint a camera's RTSP URL or delete cameras); the RTSP URL, which usually embeds
  the camera's own credentials, is no longer returned to non-admin accounts.
- Changing a password (self-service or admin reset) now signs out the user's other
  devices instead of leaving those sessions valid for up to 30 days.
- Failed logins take constant time whether or not the username exists, so response
  timing no longer confirms valid usernames.
- Express now runs in production mode in the image — error responses no longer include
  stack traces revealing server file paths.
- Correct client IPs behind the reverse proxy (`trust proxy` set to loopback), making
  the login rate limiter count attempts per real client instead of per proxy.
- Sessions idle past the token's own 30-day lifetime are purged daily.
- Docker builds install from committed lockfiles (`npm ci`) for a reproducible,
  auditable dependency tree; vite upgraded 5 → 8 (clears dev-server advisories); both
  packages audit clean.
[Unreleased]: https://github.com/sauso/nightlight/compare/v0.11.0...HEAD
[0.11.0]: https://github.com/sauso/nightlight/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/sauso/nightlight/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/sauso/nightlight/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/sauso/nightlight/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/sauso/nightlight/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/sauso/nightlight/compare/v0.6.3...v0.7.0
[0.6.3]: https://github.com/sauso/nightlight/compare/v0.6.2...v0.6.3
[0.6.2]: https://github.com/sauso/nightlight/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/sauso/nightlight/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/sauso/nightlight/compare/v0.5.2...v0.6.0
[0.5.2]: https://github.com/sauso/nightlight/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/sauso/nightlight/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/sauso/nightlight/compare/v0.4.9...v0.5.0
[0.4.9]: https://github.com/sauso/nightlight/compare/v0.4.8...v0.4.9
[0.4.8]: https://github.com/sauso/nightlight/compare/v0.4.7...v0.4.8
[0.4.7]: https://github.com/sauso/nightlight/compare/v0.4.6...v0.4.7
[0.4.6]: https://github.com/sauso/nightlight/compare/v0.4.5...v0.4.6
[0.4.5]: https://github.com/sauso/nightlight/compare/v0.4.4...v0.4.5
[0.4.4]: https://github.com/sauso/nightlight/compare/v0.4.3...v0.4.4
[0.4.3]: https://github.com/sauso/nightlight/compare/v0.4.2...v0.4.3
[0.4.2]: https://github.com/sauso/nightlight/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/sauso/nightlight/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/sauso/nightlight/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/sauso/nightlight/compare/v0.2.5...v0.3.0
[0.2.5]: https://github.com/sauso/nightlight/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/sauso/nightlight/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/sauso/nightlight/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/sauso/nightlight/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/sauso/nightlight/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/sauso/nightlight/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/sauso/nightlight/releases/tag/v0.1.0
