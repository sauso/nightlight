# Push notifications (motion alerts)

Nightlight can send a **push notification to your phone** when a camera with motion detection sees
movement — so you're alerted even when the app is closed. This is **optional** and **off by
default**. Everything else (including the in-app **Recent alerts** list — on each child's page, or
the combined view under **Settings → Logs** for admins) works without it.

There are **several providers** — set up one or more; an alert is sent to **every** provider you
enable, all managed under **Settings → Integrations → Push notifications** (a row per provider):

- **Pushover (simplest, works on iOS)** — a small paid third-party app. No Firebase project, no Apple
  Developer account. See **[Option A: Pushover](#option-a-pushover)**.
- **Firebase / FCM (Android app only)** — delivers straight to the Nightlight Android app using your
  own Firebase project. See **[Option B: Firebase](#option-b-firebase)**.
- **ntfy (self-hostable, free, works on iOS/Android)** — a simple pub/sub notification server
  ([ntfy.sh](https://ntfy.sh) or your own). Snapshots included. See **[Option C: ntfy](#option-c-ntfy)**.
- **Gotify (self-hosted)** — a lightweight self-hosted push server. Text alerts. See
  **[Option D: Gotify](#option-d-gotify)**.

Each row on **Settings → Integrations → Push notifications** carries a badge, so you can see at a glance which are live:

| Badge | Means |
|---|---|
| **On** | Enabled. Alerts are sent to it. |
| **Off** | Credentials are saved, and someone switched it off. |
| **Not set up** | Nothing has been saved for it yet. This is a different word from **Off** on purpose: it was never on. |
| **Status unavailable** | The page could not ask the server (or the server did not mention that provider), so it makes no claim either way. Reload; the rows still open. |

There is no badge for the moment between opening the page and the answer arriving.

Each provider page starts with an introduction above its **Connection** card. Its enable switch and fields are saved with **Save changes** at the bottom. Where **Send test with saved settings** is offered, it sits below Save and stays unavailable until the saved configuration is ready.

---

## What gets sent, and what each provider receives

Motion and sound alerts are the main use, but they are not the only thing sent. Every kind below
except the test message goes to **every provider you have enabled**, and there is no per-provider
choice of kind: a provider gets all of them or none. What can be switched off separately is in the
*Default* and *Needs* columns.

| Notification | Default | Needs | Goes to |
|---|---|---|---|
| **Motion alert** | **Off.** Motion detection is off on a new camera | Motion detection on for that camera. Not sent while the camera is [silenced](camera-controls.md#silencing-a-cameras-alerts-and-who-did-what), outside its [Alert schedule](#alert-schedule-quiet-hours), or under [Hold alerts until asleep](#hold-alerts-until-asleep), including outside the sleep window when that setting is on | Every enabled provider; with Firebase, every device that is registered and signed in, caregivers included |
| **Sound alert** | **Off.** Sound detection is off on a new camera | Sound detection on for that camera. Same silence, schedule and hold rules as motion alerts | The same |
| **Camera offline**, and **back online** | **Off** | **Settings → Camera and recording → Camera controls → Notify when a camera goes offline** (default threshold 5 minutes, 1–1440); "back online" is sent only after an offline notification was. See [Camera controls](camera-controls.md#camera-offline-alerts) | The same |
| **Long silence** (a camera's alerts kept silenced) | **On**, 60 minutes (1–719) | **Settings → Camera and recording → Camera controls → Notify admins when a camera's alerts stay silenced for a long time**. See [Camera controls](camera-controls.md#long-silence-alerts) | Meant for admins: on Firebase only admins' devices, and not the person who set the silence; Pushover, ntfy and Gotify cannot address one person, so everyone on them gets it |
| **Sleep report** (and one **Sleep report updated** follow-up) | **On for every child**, with the child's name shown. Two switches per child (admin only, on the child's page), see below | A child with **Track sleep** on, **Send this child's sleep report** on, and at least one provider enabled. See [Sleep report notifications](#sleep-report-notifications) | The same as motion alerts |
| **Test message** | Only when you press **Send test** (Pushover, ntfy and Gotify; Firebase has no test button) | That provider's settings **saved**: the test uses what was last saved, not what is typed on screen, so **Send test** (labelled "Send test with saved settings") is greyed out, with a hint, while a field or secret has been changed and not yet saved. Save first, then test | That one provider |

What each message says, in English (for other languages see
[The language of a notification](#the-language-of-a-notification)). Names are the names as you typed them:

| Notification | Title | Text | Image |
|---|---|---|---|
| **Motion alert** | `<camera name>` on Firebase; `<camera name> — motion` on Pushover, ntfy and Gotify | `Motion detected` | A snapshot when one could be grabbed (Pushover, ntfy and Firebase, on a phone that has registered its address; Gotify is text only). Tapping opens that camera |
| **Sound alert** | `<camera name>` on Firebase; `<camera name> — sound` on the others | `Sound detected` | The same |
| **Camera offline** | `<camera name> — offline` | `No video from "<camera name>" for 5+ minutes.` | None |
| **Back online** | `<camera name> — back online` | `"<camera name>" is back online after about 7 minutes offline.` | None |
| **Long silence** | `Alerts silenced on <camera name>` | `Alerts from "<camera name>" have been silenced on and off for 2 h 5 min. Camera history shows who set each silence.` No username | None |
| **Sleep report** | `Sleep report — <child's name>` for one child; `Sleep reports ready` when several close in the same check. With **Show this child's name in the report** off: `Sleep report — a child` | One line per child: `<child's name>: asleep 8h12, 2 wakes, up 06:47`, or `<child's name>: no one in the bed`, or `<child's name>: no sleep data`. With the name hidden the line starts `A child:` instead. On the rare night the app set aside an earlier *got out of bed* as far too early for this child, the line ends `. The night may have ended earlier than this.` (see [How the app decides](sleep-tracking.md#an-exit-far-earlier-than-usual-does-not-end-the-night)). Tapping opens the sleep page | None |
| **Sleep report updated** | `Sleep report updated — <child's name>` (or `Sleep reports updated`); `Sleep report updated — a child` with the name hidden | The same lines, now with the wake time | None |
| **Test message** | `Nightlight` | `Test notification — … is working.` | None |

Each message also carries a tap link that opens the app (`nightlight://camera/<id>` or
`nightlight://sleep`). Once the server has learned its own address from an admin's phone (see
[Where tapping an alert opens](#where-tapping-an-alert-opens-nothing-to-configure)), the link includes
that address, so it passes through the provider too.

⚠️ **By default the child's name is in the title of the sleep report, and in its text.** A camera's name is in
every motion, sound, offline and long-silence notification, and there is no setting to leave it out. A
child's name is sent exactly as typed (it is whatever you put in the child's Name field, so a nickname
works), to every provider you enabled, and it passes through that provider's service: Google's Firebase
Cloud Messaging, Pushover, ntfy.sh unless you run your own server, or your own Gotify. **Per child, an
admin can switch the sleep report off, or keep it and leave the name out** (next section). With ntfy on
the public ntfy.sh, anyone who knows your topic can read all of this (see [Option C](#option-c-ntfy)).

### The language of a notification

Notifications are written in the language chosen in the app (see
[the two language settings](translating.md#the-two-language-settings)), so a household that picked French gets French
alerts. Who reads which language depends on the provider:

| Provider | Language | Why |
|---|---|---|
| **Firebase** (the Nightlight app's own alerts) | Each person's: their own **Settings → Account → Language**, or the household's when they have not chosen one, or English. Two people can get the same alert in two languages | Each phone is registered to the person signed in on it, so the server knows who will read it |
| **Pushover, ntfy and Gotify** | The household's (**Settings → General → Default language**), for everyone on them | They have one shared recipient, so the server cannot tell who will read it |
| **Send test** | The household's, whoever presses it | It goes through that shared provider |

- **The language is read each time a notification is sent**, so a change applies from the next alert. Nothing needs
  a restart.
- **Known limit: a household with more than one language.** On Pushover, ntfy and Gotify everyone reads the
  household language, including someone who chose another one for themselves. Only the app's own (Firebase) alerts
  are worded per person.
- **What is the same in every language:** camera and child names (as you typed them), the app's name, the times in a
  sleep report (`06:47`: 24-hour, in the app timezone), and the server's log lines, which are for whoever runs the
  server. One exception in the log: when Pushover, ntfy or Gotify refuses a camera offline, back online or
  long-silence notification, the error line quotes that notification's title, which is in the household language.
  On Android, the notification category the app creates (**Camera alerts**, in the phone's notification
  settings) is English, and so are the words its in-app banner falls back to if an alert ever arrives with no text
  ("Camera alert", "Motion detected").
- **French is a machine-translated draft**, like the rest of the French app. A phrase a language does not have yet is
  sent in English. If a message cannot be worded in someone's language, it reaches them in English; if even that
  fails, it reads `Nightlight` / `Alert`. A notification is never blank.
- **Known limit: a very long name.** If a camera or child name makes a phone alert's title longer than 250
  characters, or its text longer than 1000, or the whole message too big for Firebase (about 3800 bytes; letters
  with accents and other non-English characters take up to 3 bytes each), that phone gets the English instead, or
  `Nightlight` / `Alert` if the English is too big as well. When Firebase refuses a message, Nightlight takes it as
  a sign of a dead phone and removes that phone's registration, so it sends the shorter version rather than risk
  that. Pushover, ntfy and Gotify get the full text.

---

## Option A: Pushover

[Pushover](https://pushover.net) delivers notifications to its own app on **iOS, Android, and
desktop** (a one-time ~US$5 per platform, with a 30-day free trial). Your server just makes one HTTPS
call to Pushover — nothing to bake into an app.

1. On your phone, install the **Pushover** app and sign in. Note your **User Key** (on the main
   screen). For alerting several caregivers, create a **Delivery Group** instead and use its group key.
2. At [pushover.net/apps/build](https://pushover.net/apps/build), create an application (name it
   "Nightlight"). Copy its **API Token/Key**.
3. In Nightlight, go to **Settings → Integrations → Push notifications → Pushover**: paste the **application API
   token** and your **user/group key**, tick **Enable Pushover notifications**, and **Save** (it
   verifies the tokens with Pushover). Use **Send test** to confirm it reaches your phone.
   **Device** (optional, default blank) narrows alerts to one Pushover device — its name as shown in
   the Pushover app, or several separated by commas. ⚠️ Unlike the token and key beside it, **leaving
   Device blank does not keep the saved value — it clears it**, which is how you go back to alerting
   all of your devices. (Blank means "keep" only for the secrets, because the server never sends those
   back for you to see.)
4. Enable **Motion detection** on a camera (**Cameras → edit**, or on Add). Motion alerts arrive in
   the Pushover app with a **snapshot** of what triggered them, and tapping one deep-links back into
   the Nightlight app.

> **Privacy note.** Only a short *"motion on \<camera\>"* message plus a small snapshot image pass
> through Pushover — **never your live video or audio**, which stay on your own server. That is the
> motion alert; the other notifications pass through it too, and the sleep report carries a child's
> name (see [what each provider receives](#what-gets-sent-and-what-each-provider-receives)).

---

## Option B: Firebase

Because Nightlight is **self-hosted**, this route goes through **your own Firebase project**, not a
shared Nightlight cloud. The app you install is generic — it reads its Firebase config from *your*
server at runtime. Setting it up is a one-time job.

> **Privacy note.** Push delivery requires a cloud relay (Google's Firebase Cloud Messaging on
> Android — there's no way for an app to be woken while closed without the OS's push service). Only a
> small *"motion detected on \<camera\>"* message passes through it — **never your video or audio**,
> which stay entirely on your own server. The other notifications pass through it too, and the sleep
> report carries a child's name (see
> [what each provider receives](#what-gets-sent-and-what-each-provider-receives)).
>
> **Android only** for now (iOS needs Apple's APNs, which is on the roadmap).

## What you'll set up

Two files from a Firebase project you create, dropped into Nightlight's data directory:

| File | What it's for | Where it comes from |
|---|---|---|
| `firebase-service-account.json` | Lets the **server send** notifications | Firebase → Project settings → Service accounts |
| `google-services.json` | Lets the **app connect** to your project | Firebase → the Android app you add |

You drop both at the top of the data directory (the same volume as your database, e.g.
`/mnt/user/appdata/nightlight` — mounted at `/app/data` in the container). The next start moves them
into the data directory's owner-only `private/` folder, next to the database, and makes the key `600`
([The private folder](operations.md#the-private-folder)); they are read from either place, `private/`
first. Paths can be overridden with the `FIREBASE_CREDENTIALS` and `FIREBASE_CLIENT_CONFIG`
environment variables; a file named that way is read where it is and never moved.

**Replacing them later** (a new key, another Firebase project): replace the files **in `private/`**,
then restart. A new file dropped at the top level while `private/` still has one is not used: the next
start sets it aside in `private/legacy-<date>-<time>/` and keeps the one in `private/`
([Two copies](operations.md#two-copies-of-the-database)).

## Step by step

### 1. Create a Firebase project
- Go to **console.firebase.google.com** → **Add project**. Name it anything (e.g. "Nightlight").
- Google Analytics is not needed — you can turn it off.

### 2. Add an Android app to the project
- In the project, **Add app** → **Android**.
- **Android package name** must be exactly **`com.sauso.nightlight`**.
- SHA-1 is **not** required for notifications — skip it.
- **Register app**, then **download `google-services.json`**.

### 3. Get the server credential
- Firebase → **Project settings** (gear icon) → **Service accounts** tab → **Generate new private
  key**. This downloads a JSON file — this one is a **secret**, keep it safe.

### 4. Put both files on your server
Copy them into your Nightlight data directory, named exactly:

```
<data dir>/firebase-service-account.json   # the service-account key from step 3
<data dir>/google-services.json            # the file from step 2
```

(If they are already in `<data dir>/private/` from an earlier set-up, replace them there instead.)

Then **restart the container** so the server picks up the credential:

```bash
docker restart nightlight
```

On restart the logs should show `[push] Firebase initialized (project <your-project-id>)`. If you
see `no Firebase credentials … push notifications disabled`, the service-account file isn't where the
server expects it.

### 5. Enable push on the server (admin, one-time)
- In the web app, go to **Settings → Integrations → Push notifications → Firebase** and turn on
  **"Enable Firebase notifications."**
- Saving **validates both files above are present and valid** — if one is missing it tells you
  exactly which, and nothing is enabled. This is a deliberate server-level switch: motion detection
  and the in-app **Recent alerts** list work regardless; only phone notifications wait on this.

### 6. Turn it on for your device (each phone)
- Install/update the **Nightlight Android app** (the standard release APK — no per-user build needed).
- Open it, sign in, then go to **Account → Notifications** and enable **"Send motion alerts to this
  device."** Allow the notification permission when asked. (Each device opts in separately.)
- If that section says *"Notifications aren't set up on this server,"* your `google-services.json`
  isn't being read — re-check step 4. If it says *"set up but not enabled,"* do step 5.

### 7. Enable motion detection on a camera
- **Cameras → edit** a camera → **Motion detection** → **Enable**. Tune sensitivity/cooldown to taste.
- Move in front of that camera — you should get a notification, and it also appears in that
  child's **Recent alerts** card (or the combined view under **Settings → Logs** for admins).

## Option C: ntfy

[ntfy](https://ntfy.sh) is a simple pub/sub notification service. You publish to a **topic** and
subscribe to it in the ntfy app (iOS/Android) or a browser. Use the free hosted **ntfy.sh** or run
your own server (e.g. on the same NAS).

1. Pick a **topic** name. On the public ntfy.sh, **anyone who knows the topic can read your alerts**,
   so choose a long, hard-to-guess name (e.g. `nightlight-alerts-3f9a2c`). On your own server you can
   also require auth.
2. Subscribe to that topic in the **ntfy** app (or `https://ntfy.sh/<topic>` in a browser).
3. In Nightlight: **Settings → Integrations → Push notifications → ntfy**. Set the **Server URL** (`https://ntfy.sh`
   or your own), the **Topic**, and — if your server requires it — an **access token** *or*
   **username/password**. Tick **Enable**, **Save**, and **Send test**.

Motion/sound alerts arrive with the **snapshot attached inline**, and tapping one deep-links into the
Nightlight app. Only the short message + snapshot pass through ntfy — never your live video/audio. The
other notifications pass through it too, including the sleep report with a child's name (see
[what each provider receives](#what-gets-sent-and-what-each-provider-receives)).

ntfy carries the alert's **title** (and, when a snapshot is attached, the whole message too) in an HTTP header,
which cannot hold a line break or any other control character, so Nightlight sends a line break in a camera or child
name, or in a message that travels as a header, as a **space**. Accents, emoji and other scripts arrive whole: a header
with anything beyond plain ASCII is sent in the encoded form ntfy reads (`=?UTF-8?B?…?=`). A self-hosted ntfy server
too old to decode it would show that encoded text instead, so update it if you see that.

A message **without** a snapshot travels as the body instead. The multi-line nightly sleep report keeps its line
breaks, but characters outside Latin-1 (an emoji, for example) are still dropped from that text. Accented letters
such as `é` are Latin-1 and are kept.

The **access token** travels in a header too. If the saved one contains a character a header cannot carry (a
line break or another control character pasted into the middle of it, say), every ntfy send fails and
**Send test** reports that the request could not be sent: "the request could not be built" for a line break or
a NUL, plain "fetch failed" for the other control characters. Neither quotes the token, and the log does not
either. Re-enter the token to fix it.

**What Send test (and the log) shows when ntfy or Gotify refuses a message.** `HTTP <status>` with its standard
name (`HTTP 401 Unauthorized`), followed by the server's own short message fields if its reply is JSON:
`error`, `errorDescription`, `message`, `detail` and `title` (each cut to 200 characters), plus `code` and `http`
for ntfy. Nothing else from the reply is ever shown or logged, not a link, not an HTML error page, not any
other field: a server or proxy that echoes the request back could otherwise hand your token or password back in
the reply. A message field that repeats eight or more characters of your token (or, with a user name and
password, of the encoded pair that is actually sent) is shown as `[withheld: it repeats part of a saved
credential]`.

## Option D: Gotify

[Gotify](https://gotify.net) is a lightweight **self-hosted** push server with its own Android app.

1. Run a Gotify server and open its web UI. Under **Apps**, create an **application** (name it
   "Nightlight") and copy its **application token**.
2. Install the **Gotify** Android app and point it at your server (or use the web UI).
3. In Nightlight: **Settings → Integrations → Push notifications → Gotify**. Set the **Server URL**, paste the
   **application token**, optionally adjust **Priority** (0–10, default **5**), tick **Enable**,
   **Save**, and **Send test**. Higher priorities show more prominently in the Gotify app and can
   bypass its quiet settings; **0 still delivers**, just quietly — it is a valid choice here, not
   "unset". Out-of-range values are clamped to 0–10 by the server.

   The **application token** may contain only letters (`A–Z`, `a–z`), digits, `.`, `-` and `_`,
   which are the characters Gotify builds its tokens from. A token with any other character (a
   space or line break pasted in the middle, an accented letter) is refused when you save, with a
   message that does not repeat it; spaces and line breaks around it are simply removed. Leaving the
   field blank keeps the saved token. The token is sent in the `X-Gotify-Key` header, never in the
   address, and it is never written to the log or shown in a Test result: a token saved by an older
   version that cannot be sent makes **Send test** report that the request could not be sent ("the
   request could not be built", or plain "fetch failed" for some control characters) without quoting
   it. Re-enter the token from Gotify's **Apps** page to fix that. When Gotify refuses a message,
   Send test shows the status and Gotify's own `error` / `errorDescription` words only, as described
   for ntfy above.

Gotify alerts are **text only** (no image — Gotify has no native attachments); tapping one opens the
camera. Only the short message passes through your Gotify server; the other notifications do too,
including the sleep report with a child's name (see
[what each provider receives](#what-gets-sent-and-what-each-provider-receives)).

## Where tapping an alert opens (nothing to configure)

Tapping an alert can open the app on *this* server even if the app was last showing a different one (say
a staging copy). The app asks before it switches, and only offers a server already saved in it (for the
app's own alerts today; for Pushover, ntfy and Gotify links, once the Android app is updated); see
[Tapping an alert from another server](mobile.md#tapping-an-alert-from-another-server). How the alert
knows which server it came from depends on the channel:

- **Firebase (the Android app's own notifications).** Each phone's alert carries the address *that
  phone* uses to reach the server, taken from its own registration — so a phone on your home network
  and a phone over the internet each open the address they actually use. It does not depend on any
  other phone.
- **Pushover, ntfy and Gotify.** These go to apps Nightlight doesn't control, so one address is
  stamped into the tap link for everyone. The server **learns it from an administrator's Android
  phone**: the address that phone reaches the server through, sent when the Nightlight app registers
  for notifications (each time the app is opened while signed in, with notifications turned on for that
  phone).

About that one shared address:

- **Only an admin's phone can set it.** A caregiver's phone still registers, still receives alerts and
  still gets its own Firebase pictures and links, but it never changes the address the shared links
  point at. That is deliberate: the address is one setting for the whole household, so it is treated
  like any other server setting that only an admin can change.
- **What counts as an address.** A plain `http://` or `https://` address with an optional port — the
  same thing your browser shows before the first `/` — such as `https://nightlight.example.com` or
  `http://192.168.1.20:8080`. Anything else (another scheme, a login name or password, a path, a
  `?query` or `#fragment`, or spaces or unusual characters inside it) is ignored. The phone still
  registers and still receives its alerts; it just contributes no address. Only the *shape* is
  checked — the server cannot know whether an address is actually reachable from outside, or that it
  is a real hostname.
- **Known limits.**
  - In normal use only the Nightlight **Android app** supplies an address, and it only registers when
    push notifications are set up (Option B) and switched on for that phone. A server that sends
    alerts through Pushover, ntfy or Gotify **without** the Android app's notifications therefore
    doesn't learn one: its tap links carry no server address and simply open in whichever server the
    app is showing. That only matters if you run more than one server. (This is how the app behaves,
    not something the server enforces: an admin's own request to the registration endpoint would set
    it too.)
  - If two admins' phones use different addresses (one on your home network, one over the internet),
    the most recently registered one wins. Open the app on the phone you want to decide it.
  - There is no field for this in Settings. To change it, open the Android app on an admin's phone at
    the new address, signed in with notifications on; the next registration replaces the old one.
    Nothing can *clear* it.

## Detection settings on a camera

**Cameras → edit** a camera. Motion and sound are independent detectors — either can be enabled
without the other, and each has its own sensitivity, confirmation delay and cooldown.

Each of the three screens starts with its on/off switch. When on, Motion shows **Detection source**,
**Timing**, **Alert image**, **Bed area**, then **Recording**. Sound shows **Sensitivity**,
**Calibration**, **Timing**, **Recording**, then **What this detector can and can't do**.
Alert schedule shows **Active hours** with the **From** and **To** fields. When off, each screen
shows its short explanation in place of the settings cards. The source buttons for Motion select
Nightlight, MQTT or, where supported, ONVIF; choosing MQTT shows its topic and value fields.

The camera's page also carries a read-only **Recording and alerts** summary of what the camera alerts on,
whether alerts save a clip, and whether it is ready right now; see
[the panel](recording.md#the-recording-and-alerts-panel-per-camera-read-only).

### Changes save automatically

The Motion, Sound and Alert schedule screens have no Save button — every change (a slider, a switch,
a typed number) saves itself about a second after you stop moving it, and applies immediately: the
camera's detector restarts to match.

On Sound, the first limit, **It measures loudness, not crying**, stays visible. **Show the other four**
opens the remaining limits. The first Timing sentence stays visible, while **More about timing**
opens its longer explanation. These rows only reveal text; they do not change detection settings.

A small flag above the settings says **Saving…**, then **Saved ✓**. Leaving the screen right away —
tapping Back the instant you make a change — still saves it; you don't need to wait for the flag.

If a save can't reach the server, the flag is replaced by **Not saved**, with a **Retry** button.
Unlike the flag, this doesn't clear itself — it stays until Retry succeeds, and your change is not
lost or overwritten in the meantime, on this screen or (if you've already gone Back) on the camera's
own settings page, which shows the same message. The quick motion/sound/schedule toggles on a camera
tile in **Live** save the same way, through the same in-progress check, so a toggle there and an edit
on this screen for the same camera can't overwrite each other.

**Known limits:** this only protects against navigating within the app. Closing the browser tab, or
reloading the page, within that first second or two can still lose a change that hadn't saved yet —
and a failed-save warning is only kept for the current browser session, so reloading after a failure
forgets it too (though the setting itself never silently reverts; whatever was last successfully
saved is what the camera is still using).

| Setting | Default | Range | What it does |
|---|---|---|---|
| **Motion sensitivity** | 50 | 1–100 | How much of the detection zone must change between frames for a **motion alert**. Higher = more sensitive: roughly **10% of the zone at 1, 5.15% at 50, 1.19% at 90, 0.2% at 100**. It changes **alerts only** (on a camera that alerts and has fallen back to the main stream it can also change how soon the detector returns to the Low stream, see [KNOWN-ISSUES.md](../KNOWN-ISSUES.md)). It does not change sleep tracking, nor the out-of-bed / into-bed detection, which use a fixed 1.19% threshold whatever this is set to (see [Bed exits and entries use a fixed threshold](#bed-exits-and-entries-use-a-fixed-threshold)). |
| **Motion confirm** | 3 s | 0–30 s (the range the form suggests; the server enforces only the lower end: a negative or non-number becomes 0, and a larger number is kept, rounded to a whole second) | Motion must persist this long before alerting, counted in video that actually arrived: if the camera's video stops for more than about 1.5 s mid-run (a stall, a reboot, a Wi-Fi drop; a camera slower than about 0.67 frames a second learns a wider limit after about 9 frames, and until then every frame restarts the count, so its first alert after a restart of the detector comes later, at about 24 s), the count restarts at the next frame, so a stall can make an alert later, never earlier than it would have come. 0 alerts on the first frame, including the first one after such a gap. See [KNOWN-ISSUES.md](../KNOWN-ISSUES.md). |
| **Motion cooldown** | 60 s | 1–3600 s (the form's limit; the server raises values below 1 to 1, and turns 0 or a non-number into the 60 s default) | Minimum gap between motion alerts from this camera. **It survives the detector restarting**: a camera reconnect, the detector watchdog, the return to the Low stream, a rename, or saving any camera setting do not start it over, so motion cannot alert again sooner than this after the last alert (before issue #454 a detector restart did). Two things to know. To test alerts right after changing a motion setting, wait out the cooldown (or set a short one): saving a setting no longer lets the next alert fire at once. And it is **lost when the server itself restarts** (nothing is stored), so a container that restarts nightly can alert once more per camera per restart. A one-way backward step of the server's clock silences it for at most one cooldown (a step back that is later corrected forward can let one alert through inside it). The sound cooldown below is separate; MQTT and ONVIF motion alerts keep their own. See [KNOWN-ISSUES.md](../KNOWN-ISSUES.md). |
| **Sound sensitivity** | 50 | 1–100 | How far above the room's own ambient level a noise must rise. Higher = smaller margin = easier to trigger: roughly **+18 dB at 1, +11 dB at 50, +4 dB at 100**. |
| **Sound confirm** | 4 s | 0–30 s (the range the form suggests; the server enforces only the lower end, as for Motion confirm) | Loudness must stay above that margin, *on average*, for this long — so a pulsing cry still counts while a single bang does not. |
| **Sound cooldown** | 120 s | 1–3600 s (the range the form suggests; the server raises values below 1 to 1, turns 0 or a non-number into the 120 s default, and keeps a larger number, rounded to a whole second) | Minimum gap between sound alerts from this camera. |

**What these settings do for each motion source.** A camera whose motion source is **MQTT** or **ONVIF**
accepts the motion events the camera itself reports, and applies only the app's alert schedule and the
**Motion cooldown**; it does not use the frame-difference **Motion confirm** rule (or sensitivity), which
belong to the video-comparison source. A **Sound confirm** of 0 still averages over a minimum of about
three analysis windows (about 0.6 s), in addition to the detector's initial calibration of the room's
ambient level (about 5 s after it starts), so it is never a literal first-window trigger.

**ONVIF motion after an outage.** When the camera has not answered for 3 minutes, Nightlight connects to its
events again, then keeps trying at growing intervals of up to 10 minutes. So motion alerts can take a few minutes to come
back, up to about 10 after a long outage. If the camera refuses the login, it is tried only once an hour, so a wrong
password does not lock the camera's account. While this goes on, the camera's status still shows the motion source
as running. Saving the camera's settings tries again at once.

### Alert image URL (optional)

If your camera exposes an HTTP snapshot endpoint, put it here and alert images are grabbed from it
instead of from a stream frame — faster and clearer. It applies to **both motion and sound** alerts.
Leave it blank to use a stream frame.

| Setting | Default | What it does |
|---|---|---|
| **Alert image URL** | blank | e.g. `http://192.168.1.50/snapshot.jpg`. If the endpoint needs a username, include it: `http://admin@192.168.1.50/snapshot.jpg`. |
| **Alert image password** | blank | Only if the endpoint needs one. Blank means *keep whatever is already saved*. |

Special characters in the user name or password should be percent-encoded (for example, `%40` for `@`); a stray `%` is now used as typed instead of dropping alerts (#743).
If either field contains a malformed percent-escape anywhere, the whole field is used exactly as typed, including any valid escapes in that field; encode every special character or none.

Two limits protect the server from a misbehaving camera (#536). **Redirects are not followed**: if the
address answers with a redirect (for example `http://` to `https://`), the image is not used and the alert
falls back to a stream frame, so enter the final address. **The image may be at most 5 MB**; a larger one is
abandoned part-way through and the alert falls back to a stream frame too. A normal camera JPEG is well
under that (typically 0.1–2 MB; not measured on every model). Either case is a line in the log
starting `[snapshot]`.

**The password is stored but never shown again.** Like the camera's RTSP and two-way-audio passwords,
it is never sent back to the browser — the field stays blank and the label says *(saved)* when one is
stored. Type a new one to replace it; leave it blank to keep it.

⚠️ **Changing the address to a different host drops the saved password.** If you edit the URL so it
points at a different scheme, host, port, username or path, the stored password is *not* carried over
and you will need to enter it again. That is deliberate: it stops one camera's credential being sent
to a machine you just typed the name of.

### The picture behind the Bed area editor

The **Bed area** editor on the same screen paints the zone over a still frame from the camera. It
comes from the **Alert image URL** above when one is set (and answers), otherwise from one frame of
the camera's stream, which can take up to about 8 seconds on a camera with a long keyframe interval.
With an Alert image URL set, one grab can therefore last about 13 seconds: up to 5 seconds trying
the address, then up to 8 seconds from the stream. **Refresh frame** asks for a new one.

**One grab per camera at a time.** When several requests for the same camera's frame arrive while a
grab is under way (two people opening the editor, **Refresh frame** pressed repeatedly, a page
reloaded), they share that one grab: each later request waits for it and gets the same picture, or
the same *Couldn't grab a frame*. On a slow camera, the second person therefore waits for the first
person's grab instead of starting another one, and a **Refresh frame** pressed mid-grab shows that
grab's picture (press it again once it has loaded for a newer one). The next request after a grab has
finished starts a fresh one, including after a failed grab. Each camera has its own grab, so one
camera never shows another's picture. This is only this editor's frame: alert images, the bed exit
and entry frames, and timelapse frames are grabbed separately and are not affected. There is no
overall limit beyond one per camera: with several cameras, each can be grabbing at the same time.
Known limit: if a stream grab that was stopped for taking too long never exits, that camera's frame
stays unavailable until the app restarts; see [KNOWN-ISSUES.md](../KNOWN-ISSUES.md).

### Hold alerts until asleep

On a child's settings page, an admin can turn on **Hold alerts until asleep** while **Track sleep** is on. It is off by default. Motion and sound alerts from that child's cameras are dropped until the watcher detects that the child is asleep. Outside the sleep window, the watcher cannot detect sleep, so those alerts stay held without a time limit. An evening crying spell, or a daytime nap nobody logs, can therefore be silent.

**During a nap you have logged**, sound alerts come through and motion alerts stay held. This lasts while the [nap](sleep-tracking.md#naps) is running, for at most 6 hours, and ends about five minutes before the child's next sleep window starts, so a nap nobody ended does not cancel the evening's hold. It applies to the cameras assigned to that child: in a shared room, a camera assigned to another child still holds its alerts. The **Alert schedule** and a silenced camera still stop sound alerts during a nap.

**Which camera and which put-down.** Only the child's [sleep camera](sleep-tracking.md#one-camera-does-the-measuring) decides that the child is asleep. The night's *put-down* is the time that camera saw someone being put into the bed: the latest one from 60 minutes before the window starts to 90 minutes after it, or, if there was none, the first one up to 3 hours after the start.

**Inside the window** (including about five minutes on each side):

| | What happens |
|---|---|
| A put-down is seen | Only quiet that follows it counts towards asleep: 15 observed quiet minutes, or two calculations in a row (at least a minute apart) of a sleep start at or after it. If sleep is not detected, alerts are allowed 45 minutes after the put-down |
| No put-down is seen (yet) | A quiet, empty room does not count. Quiet starts counting 2 hours after the window starts, and alerts are allowed 2 hours 15 minutes after the start at the latest |
| The first put-down comes late (1.5 to 3 hours after the start) | Alerts are held again, even if they had started coming through |
| The sleep camera has no usable bed zone | It cannot see a put-down, so 15 observed quiet minutes or the live sleep start count from the window start, and alerts are allowed 45 minutes after 90 minutes past the start at the latest. **A quiet empty room can release the hold.** Paint a bed zone to avoid that |

Limits: a false put-down early in the evening can use up the 45 minutes, so the real one can then alert; a noise made while putting the child down, before the put-down is recorded, can alert; a second bedtime attempt more than 90 minutes after the start does not hold alerts again; a restart during the put-down can miss it; and moving the start of the window during the evening can hold alerts for longer. The times are design choices made on one household's cameras, not measured safe durations. Once the watcher arms, a later withdrawal of the onset does not restore the hold for that window. Held alerts are never sent later and make no alert clip or in-app event. A held cry is dropped before it gets a detection event row, so the onset calculation cannot use its cry label; a cry with sound and no movement can end the hold early. Camera-offline, long-silence and sleep-report alerts are never held. **This is not a safety device.**

The hold allows alerts when tracking is off or the check fails. Each night starts unarmed, even when the sleep window stays open almost or exactly 24 hours: alerts are held again until the watcher detects sleep or that night's 45 minutes run out. The window key changes when the night changes: at the next night's five-minute lead edge for a window that crosses midnight, or at local midnight for a window such as 00:02–23:56. With a 07:00–07:00 window, alerts are held again from about 06:55; when the new night's onset is visible, two minute calculations can re-arm the watcher by about 07:01, while the quiet fallback takes 15 observed quiet minutes. A restart inside the same window remembers an asleep result, so alerts can pass at once. A restart before sleep is detected loses the quiet count but not the countdown, which is worked out from the recorded put-down; held alerts are dropped, not queued. A saved result is discarded if the camera belongs to a different child, tracking is off, or the camera is disabled. Changing the sleep window's start time or the timezone during the night resets the watcher at once, so the hold starts again and held alerts are dropped; changing only the end time does not. For tracked children whose hold is off, the same reset delays wake clips until the watcher arms again; clips record only after arming. The recording-status field `alerting_now` still reports only the Alert schedule and silence state. Demo sample events are unaffected; the hold applies only to live alerts.

### Alert schedule (quiet hours)

**Cameras → edit a camera → Alert schedule.** Off by default, which means the camera alerts 24/7.
Turn on **Only alert during set hours** and set a **From** and **To** time.

| Setting | Default | What it does |
|---|---|---|
| **Only alert during set hours** | Off (alerting 24/7) | Restricts alerts to the window below. |
| **From / To** | 20:00 – 07:00 offered on a camera that has never had a schedule | The window during which alerts are allowed. |

- **Overnight windows work.** From 20:00 to 07:00 is one window that crosses midnight, not an empty one.
- **The window is shared by motion and sound** — there is not one schedule each.
- **Times are in the app timezone** (**Settings → General**), not the browser's or the camera's. On a
  fresh install that timezone is **UTC** until you set it, so set it before relying on a schedule. The
  times the app *shows* (alert and history lists, clips, recordings, the time a camera's alerts are
  silenced until) are in that same zone, with a zone label added only when the device you are looking
  at is in a different one; see [Times and your timezone](operations.md#times-and-your-timezone).
- ⚠️ **It suppresses alerts, not detection.** Outside the window there is no push *and* no in-app
  alert, but the camera is still watched: **sleep tracking keeps recording normally**, so a night is
  unaffected by the schedule. This is the opposite of turning motion or sound detection off, which
  does stop the signal sleep tracking uses.
- **No alert means no alert clip.** A clip is cut only when an alert fires (see
  [Recording](recording.md#automatic-clips-detection-triggered)), so a camera saves no clip for what
  happens outside its window, even with **Save a clip when triggered** on. The same holds while the
  camera is silenced from its tile.
- A window whose From and To are the same time is treated as **always on**, not "never".

Sound is measured **relative to each room's own ambient level**, which the app learns continuously —
not as an absolute loudness. A room next to a busy road and a silent room both settle at "0 over
ambient", so the same sensitivity means the same thing in both.

### The Sound detection screen shows its calibration and its limits

With sound detection on, **Sound detection** (the camera's settings, no Save button) carries two things
that have no setting of their own, so there is nothing to turn on, nothing to configure and no default to
change:

| Shown | What it says | Where the figure comes from |
|---|---|---|
| **Calibration**: *Listening* | Sound readings are coming in (the detector has stored some in the last **10 minutes**); this does not claim the room's level has been learned. With it: the average and the peak sound over the last **5 minutes**, as **dB above the room's own level** (never absolute loudness), and the alert line at the current sensitivity (about +18 dB at 1, +11 at 50, +4 at 100). | The per-minute history the server already serves (`GET /cameras/:id/activity-history`). Refreshed every **30 seconds** while the screen is open. |
| **Calibration**: *No sound readings yet* | Nothing stored in the last 10 minutes. That is the first ~5 seconds after the detector starts or after you change a setting here (it listens that long to learn the room's level), a camera with no microphone, or a detector that is not running. The screen cannot tell these apart. | The same history, empty. |
| **What this detector can and can't do** | The limits in the rest of this page, in plain words: loudness only (no telling a cry from speech or a television), a loud room at start-up sets the starting level high, a steady noise is absorbed after about **45 seconds** (a moderate one after about **5 minutes**), sustained noise can be absorbed during the cooldown with no separate follow-up alert, and the learned level can restart after a detector restart. The cooldown shown is this camera's own. | Fixed text; only the cooldown is read from the camera. |

Two things this does **not** show: the ambient level itself (it lives in the detector's memory and no route
serves it; the container log prints it every 15 seconds, see below), and an exact "calibrated" flag. *Listening*
means readings are being stored, which only starts once the detector has its first level, with one exception: a
muted microphone (digital silence) is stored as quiet before it has any level, so it reads *Listening* too, with
levels of zero, and it is not calibrated. For that reason the box says only that readings are coming in and never
that the room's level has been learned. The boundaries are inclusive: a reading exactly 10 minutes old still counts
as *Listening*, one exactly 5 minutes old is still in the average, and a reading dated in the future is ignored.
The figures are from the last whole minutes, so the minute in progress is not in them.

### Bed exits and entries use a fixed threshold

Sleep tracking reads two kinds of event from the frame-by-frame motion leg: a child leaving the bed
("out of bed") and being put into it ("into bed"). Both are decided by the same test the motion alert
uses, "did enough of the area change between two frames", but with a **fixed threshold of 1.19% of the
area (the bed zone, and separately the area outside it)** instead of the motion sensitivity slider.
**Motion sensitivity therefore changes alerts only**; it no longer moves the stored exits and entries
(before issue #368 it did, and the slider is not even shown on a camera that only feeds sleep tracking,
for example one using MQTT or ONVIF motion or with motion detection switched off).

⚠️ **Known limit: 1.19% is calibrated in one house.** It is the value the sensitivity slider gave at 90,
which is what every transition rule (the link windows, the confirmation times, the two-minute pause) was
calibrated at (the saved settings say so; the history of the setting is not stored). It is not derived
from your room and nothing checks it against your camera. If your
motion sensitivity was **not** 90, expect your recorded exits and entries to **change after upgrading,
in either direction**: below 90 the threshold goes down, so movements the old threshold ignored now count,
which can add exits and entries and can also cancel a pending exit (a movement of 1–5% of the zone, such
as a child settling, now cancels it, the way it does in the calibrated house); the totals can move in
either direction. Above 90 the threshold goes up. Whether that is better for your sleep numbers is **not
known**. Stored history is not
rewritten. A noisy room (a fan, a curtain, infrared noise) can no longer be quieted for sleep tracking by
lowering the motion sensitivity: redraw the detection zone instead. See [KNOWN-ISSUES.md](../KNOWN-ISSUES.md).

### ⚠️ Sound sensitivity also changes sleep tracking

This is the one that surprises people, because motion sensitivity does **not** change sleep tracking
(the out-of-bed / into-bed threshold above is fixed): it only affects alerts. Sound sensitivity affects
**both**. The same margin that decides when to notify you
also decides when a *steady* background noise gets absorbed into the room's ambient level, and sleep
tracking counts a minute as "awake" partly from sound.

**A separate level for sleep is being recorded, but not used yet.** Each minute, the app also stores a slower room
level that ignores the alert settings. It changes no alert and no sleep figure today. It is there so that real nights
can be compared before sleep tracking switches to it. Cameras with sound alerts off record nothing.

**What is kept.** For each minute, the app stores how many moments were at each loudness. No audio is kept, and speech
cannot be rebuilt from it. It does show when a room was noisy or quiet, minute by minute. It is deleted after 30 days,
or when you delete the camera or its child, but a [backup](operations.md#3-backing-up) made before then still holds it.

**How long a steady noise takes to be learned.** A source that starts up mid-night — a white-noise
machine switched on at bedtime, a fan, an air purifier, a heater — is folded into the room's ambient
level, after which it stops both alerting and counting toward "awake". How long that takes depends on
how loud it is relative to the margin:

| The source sits… | Absorbed after | Why |
| --- | --- | --- |
| **above** the full margin | 45 seconds | It is alerting, so it is dealt with quickly. |
| **between half and all** of the margin | 5 minutes | Deliberately slower: this band is also where a moderate cry sits, and a cry must not be able to quietly raise its own baseline and silence itself. |
| **below** half the margin | continuously | Ordinary tracking, roughly a 20-second time constant. |

**The trade this makes.** A moderate cry — loud enough to sit in that middle band, not loud enough to
alert — that runs for more than five minutes is treated as ambient too, so its recorded loudness fades
toward zero. That is a real loss of signal and it is a deliberate choice: the alternative, which
shipped until the fix noted below, was a room whose ambient level could get stuck permanently.

> **The middle row of that table used to be a one-way trap** (fixed 2026-09-02 — see the CHANGELOG
> entry *"A white-noise machine could make a whole night read as awake"*). A noise landing in that band
> was neither absorbed nor tracked, and the ambient level froze *for as long as the source ran*.
> Measured on a real install (2026-08-31), a white-noise machine roughly 9 dB over ambient at sound
> sensitivity 49 held one camera's ambient at exactly `-63.5 dB` for **7.9 unbroken hours**, marked
> **66% of the night's minutes as active with no motion at all**, and produced a seven-hour "awake"
> span that never happened. It re-armed every night. Sleep and wake *times* were unaffected — only the
> awake/asleep totals. The old workaround (raising sound sensitivity to 90+) is no longer needed; if
> you applied it, you can put that camera back to whatever suits its alerting.

**How to tell what your ambient level is doing.** The container log prints a level line every 15
seconds per camera:

```
[sound] "Nursery" ambient=-63.5dB peak=-55.2dB maxAvgOver=+7.8 (fires at +11)
```

A healthy `ambient=` drifts by a few tenths of a dB continuously, and settles onto a steady source
within the times in the table above. If it sits at *exactly* the same value for hours while
`maxAvgOver` stays between half and all of the "fires at" figure, you are running a version from
before that fix.

**A muted microphone still prints this line, and differs in two ways.** A microphone that delivers
*digital silence* (every audio sample exactly zero: muted, gated, or a codec that encodes silence that way)
gives `peak=?dB` whenever every window since the last line was silent, and `ambient=?dB` until it has
learned the room's level from about 5 seconds of real sound in a row (bursts of sound shorter than that,
separated by silences longer than the **Sound confirm** time (or 4 seconds, if that is longer), may never teach it one). Silence is treated as
a moment exactly at the room's ambient level: on its own it never alerts, it is recorded as quiet (0 over
ambient) in the sleep data, and it breaks up separate noises rather than letting them add up to an alert.
Unlike real quiet, it cannot lower the ambient level, so `ambient=` normally holds still through a silent
stretch; that is expected, not the freeze described above. The one exception: a loud sound that had been
over the margin for almost the 45 seconds of the table above when the silence began can still be absorbed a
moment into the silence, raising `ambient=`. Limits are in [KNOWN-ISSUES.md](../KNOWN-ISSUES.md), "A muted or
digitally silent microphone is recorded as a quiet room".

This line reports what the sound detector *decided from*; a separate `[obs]` line every 15 minutes reports
what it actually *received*: how much of the time was covered, gaps and restarts, and sound that arrived
late and caught up. It changes nothing about alerts. Every field is explained in
[KNOWN-ISSUES.md](../KNOWN-ISSUES.md) under "The `[obs]` line".

**Still true regardless of version:** sleep tracking scores each minute on that minute's *loudest*
window, so a room with a lot of variation — a white-noise machine close to the microphone is the usual
cause — reads as noisier than its average suggests, and can still overstate awake time even with a
perfectly tracking ambient level. Moving the camera further from the noise source is the reliable
remedy.

## Sleep report notifications

Separate from the motion/sound alerts above: once a tracked child's sleep window closes for the night,
a one-line summary ("asleep 8h12, 2 wakes, up 06:47") is sent through every provider enabled above,
using the same 10-second-timeout fan-out.

**Two switches, per child** (child's page under **Track sleep**; admin only, a caregiver sees them
greyed out; the same switches apply to the "Sleep report updated" follow-up):

| Switch | Default | When it is off |
|---|---|---|
| **Send this child's sleep report** | **On** | That child's report and follow-up are not sent at all. The night is still worked out and shown in the app |
| **Show this child's name in the report** | **On** | The title says `Sleep report — a child` and the line starts `A child:`; the name is in no field of what leaves the server, on any provider. On the child's page this switch is greyed out while the report is off, because it changes nothing then; that is the page only: the API (`PUT /api/children/:id`) accepts either value in any combination, and the stored choice applies again once the report is back on |

Both are decided for each child on their own: with several children in one combined message, the child
whose report is off is left out, and each remaining line is named or not by its own child's choice. If
that leaves one child, it is an ordinary one-child message (`Sleep report — <name>`), and its follow-up
replaces it in the tray. Two children who both hide their names appear as two lines that start
`A child:`, in no particular order. Hiding the name only changes the words: the message still goes
through the provider's service, and a tap link in it opens your Nightlight. **Upgrading changes
nothing**: every existing child starts with both on (if the old, never-exposed global switch had been
turned off in the database by hand, each existing child starts with the report off instead, and a child
added later starts on). These switches cover the nightly sleep report only; motion, sound, offline and
long-silence notifications are not affected, and nothing here is sent over MQTT (Nightlight does not
publish to MQTT).

What these switches do **not** do, which is easy to get wrong:

- **Switching a report back on does not send the night you missed.** A night's report goes out once,
  when that night is first worked out, shortly after its window closes. If the report was off at that
  moment, nothing is sent for that night, not even if you switch it on again later that morning; the
  next night's report is the first you get. (A child whose report was off is not recorded as told, so
  that next report is an ordinary one, not "updated".)
- **A hidden name is hidden from notifications, not from the server's own log.** The report's log line
  says "a child" too, but a few error lines (a night that failed to compute, a bookkeeping write that
  failed) name the child. The log stays on your server unless you send it somewhere else yourself.
- **A downgrade forgets them.** A version older than these switches reads only the old global switch
  (on, unless it was turned off in the database by hand) and ignores the per-child ones, so after a
  downgrade every tracked child's report is sent again, with the child's name. The per-child choices
  stay in the database and apply again when you upgrade.

**The report can arrive before the night's full story is known — and if the wake time was unknown at
that point, you get one follow-up.** Working out exactly when a child got up can take up to a few hours
of real, quiet time to confirm. If a later recompute — within about 3 hours of the window closing — works
out a wake time that was unknown when the report first went out, a second notification arrives, titled
"Sleep report updated," with the corrected line. When the original report was for a single child, this
**replaces** it in the notification tray (Android and iOS both) rather than sitting alongside it as a
second, contradictory message. **Tracking more than one child, whose windows happen to close in the same
~30-minute tick, is the one case this doesn't reach**: the original arrives as one combined "Sleep
reports ready" message covering all of them, which has nothing for a later single-child follow-up to
replace — so on a night that plays out that way, the correction lands as an additional message rather
than a replacement. (A child whose report is switched off does not count: see the switches above.) This only ever fills in a
wake time that was missing; it does not re-send if a wake time that was already reported later shifts by
some amount — the original stands, since a later recompute is not always a more accurate one. **At most
one follow-up with a wake time per child per night** — if the wake time still hasn't settled after that, only the *stored*
report (the child's sleep card and detail page) keeps catching up, not another push. And if the wake time
never resolves at all within that window, there is no follow-up to send — the original
report, with no wake time listed, is what you get.

**A night first reported as "no sleep data" or "no one in the bed" can be corrected too.** If it turns out to have
been a night's sleep within those same 3 hours or so, you get a "Sleep report updated" with the figures, even if the
wake time isn't known yet. If the wake time then becomes known, that sends its own update.

**Correcting a night stops its follow-up.** Once you have corrected a night in the morning review (for
that child and that night) — typed or picked an in-bed, asleep or wake time, confirmed it with **That's
right**, or said "No one was in the bed" — Nightlight will not send a "Sleep report updated" telling you
when the cameras think they got up. You have already said what happened, so the detector's wake time is
not pushed over your answer. Until 2026-09-30 only "No one was in the bed" did this; a typed wake time
could still be followed by the detector's own. Answering only the per-event questions or dismissing the
card is not a correction and changes nothing here. A note on its own isn't one either, but the review
form always saves the asleep and wake-up times it shows along with your note (as your confirmation of
them), so **a note saved from the review form counts as a correction** and stops the follow-up. Only a
note sent on its own through the API doesn't.

What it will **not** do is take back the report that already went out: a delivered notification can't be
recalled, so that one still describes the night as the cameras read it. The same applies if you correct
the night *before* the first report is sent (possible in the first half-hour or so after the window
closes, from the sleep detail page): the first report still goes out as usual and describes the cameras'
version. Remove your correction within about 3 hours of the window closing and the follow-up can still
arrive (once a wake time is known), because the app is showing the cameras' version of the night again.
After those 3 hours (at most one 30-minute check past them), nothing more is sent either way. That holds
even when the app has a reason to update the night later: remove your correction hours afterwards (say
at 1 pm, for a window that closed at 7 am), or have the server off across the morning, and the saved
summary still catches up on its next check, but no "Sleep report updated" goes out for it. (Before
2026-09-30 either could send one hours late.)

| | First "Sleep report" | "Sleep report updated" follow-up |
|---|---|---|
| Night not corrected | sent when the window closes | sent once if the wake time was unknown and becomes known within about 3 hours, and once if a night reported as no data or an empty bed turns out to be a night's sleep |
| Night corrected after the first report | already sent, not recalled | not sent |
| Night corrected before the first report | still sent, with the cameras' figures | not sent |
| Correction removed after those ~3 hours | already sent | not sent (the saved summary still updates) |

A corrected night is also **locked** ([sleep tracking](sleep-tracking.md#a-night-you-have-corrected-is-locked)): its saved summary
stops being refined, which is the other half of why no later wake time is pushed.

## Long-silence notifications (admins)

Separate again: when a camera's alerts are kept silenced, on and off, for longer than the admins allow (on by
default, 60 minutes, under **Settings → Camera and recording → Camera controls → Notify admins when a camera's alerts stay silenced for a long time**), one notification goes out for
that silence. It says how long, never who: no username goes to any provider. Unlike everything above, it is
meant for the **admins**, not the person who silenced the camera, and only the Nightlight app's own push
(Firebase) can do that: Pushover, ntfy and Gotify cannot address one person, so everyone on them receives it
too. What counts as one silence, who receives it on each channel, and the known limits are in
[camera-controls.md](camera-controls.md#long-silence-alerts).

## Troubleshooting

- **"Send test with saved settings" is greyed out.** Either the provider is not **configured** yet
  (save its details first), or you have changed something on the page and not saved it. Send test
  asks the server to use the settings it has **saved**; it cannot see what is typed on screen, so it
  waits rather than report on settings you are not looking at. Press **Save changes**, then test. If
  you type a value back to what it was, or empty a secret box you typed in, it becomes available again
  without saving. A save that fails (the message appears at the top) leaves it greyed out, because
  nothing was saved.
- **"Send test" says it timed out after 10s.** Nightlight gives any notification provider **10
  seconds** to accept a message before giving up, and reports it rather than waiting. The usual cause
  is a self-hosted **ntfy** or **Gotify** server that is half up — accepting the connection but never
  answering — so check the server is actually serving, and that the Server URL includes the right
  scheme and port. This applies to real alerts too: an alert that can't be delivered in ten seconds is
  dropped with a line in the log, not queued. Nightlight is a doorbell, not a mail server — a motion
  alert that arrives minutes late is worse than none. *(Before this limit existed, a half-up server
  left the Test button spinning for five minutes with no feedback.)*
- **Server log says Firebase initialized, but no notification arrives.** Make sure the phone opted in
  (Account → Notifications) and granted the OS notification permission, that the camera has motion
  detection on, and that the app has been opened at least once since enabling (so it registered its
  device token).
- **Push alerts stopped after updating to 0.32.0.** A phone that registered before that update is
  tied to no sign-in session yet, so the server skips it until the app is **opened once while signed
  in**, which re-registers it automatically. Pushover, ntfy and Gotify alerts are not affected. The
  same applies to any phone you sign out of and back into: alerts resume once it has registered again.
- **"Notifications aren't set up on this server."** The app can reach the server but
  `google-services.json` isn't present/valid in the data dir (at its top level or in `private/`). It must
  be the file from *your* Firebase Android app (package `com.sauso.nightlight`).
- **Dead devices.** If you uninstall the app or clear its data, its token goes stale; the server
  prunes tokens that Firebase reports as unregistered automatically.
- **Many devices.** Firebase accepts at most **500** messages per request, so the server sends an
  alert in batches of up to 500 devices, one batch after another, and any number of registered
  devices works. If one batch fails (for example a network error to Firebase) the server logs
  `[push] send failed for batch N/M` and still sends the remaining batches; the `[push] alert sent
  to X/Y device(s)` line counts every batch. Devices in a failed batch miss that one alert and are
  **not** removed (only tokens Firebase reports as dead are). Before this was fixed (issue #546), 501 or more registered
  devices made every Firebase alert fail.
- **Limits on registering a device (issue #546).** Each signed-in account can have at most **25**
  devices registered (default and fixed, not a setting). When an account registers a 26th, the server
  does **not** refuse it: it quietly drops that account's **oldest** registration (least recently
  opened) and keeps the new one, so a phone that just registered always works; a phone whose
  registration was dropped gets alerts again the next time its app is opened while signed in. The limit
  is enforced when a device registers, not at upgrade: an account that already had more than 25 devices
  registered before this limit existed keeps them all until one of its devices next registers, which then
  trims it down to the 25 most recently opened. Opening
  the app again on a device that is already registered never counts as a new device. The limit is per
  account, so one account's devices never push another's out. A device token longer than **4096**
  characters is refused (`token is too long (at most 4096 characters)`); real Firebase tokens are
  roughly 150-200 characters. Both numbers are generous guesses, not measured on any particular
  household. Unlike the batching above, this is a per-account limit: the total across all accounts is
  still unlimited (the server batches those).
