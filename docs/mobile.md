# Your home screen and the mobile apps

To put Nightlight on your phone, add the web app to your home screen or install a native app. The web app needs your server every time you open it; the native apps add background listening and system controls.

## Installing to your home screen

The app has a web app manifest and icons for a full-screen, native-app-like home-screen
experience — no browser address bar. **It has no service worker**, so this is an install
shortcut, not an offline mode: the app still needs to reach your server over the network every
time, same as opening it in a tab.

What you actually get depends on the platform and whether the site is served over **HTTPS**
(via the [reverse-proxy setup](remote-access.md#running-behind-a-reverse-proxy-eg-swag-on-unraid)) or plain `http://` on your LAN:

| Platform | Over HTTPS | Over plain `http://` |
|---|---|---|
| Android — Chrome / Samsung Internet | Installable PWA (full-screen, own icon, install prompt) | Usually a browser-badged **shortcut** that still opens inside the browser, not a true standalone install — Chromium's installability criteria require HTTPS (or `localhost`) |
| iOS — Safari | Add to Home Screen (full-screen, own icon) | Add to Home Screen works the same over plain HTTP — iOS doesn't gate it on HTTPS the way Chromium does |
| Desktop browser | Installable as a windowed app (Chrome/Edge) | Same shortcut limitation as Android Chrome |

- **Android, HTTPS**: browser menu → "Add to Home screen" / "Install app" (or the automatic
  install banner).
- **Android, plain HTTP**: same menu item still adds something to your home screen, but expect
  a shortcut that opens in the browser rather than a standalone window.
- **iOS**: Share button → "Add to Home Screen" — works the same either way.

If you want the full installed experience on Android specifically, the reverse-proxy/HTTPS
setup ([Running behind a reverse proxy](remote-access.md#running-behind-a-reverse-proxy-eg-swag-on-unraid)) is worth doing; otherwise the **native Android app** ([Mobile apps](#mobile-apps-android--ios)) gives you a true
standalone app without needing HTTPS at all.

**Zooming the page.** In a browser, including a home-screen install, you can pinch-zoom the page as on
any other site. In the [native apps](#mobile-apps-android--ios) page zoom stays **locked**, because in the Android app
double-tapping the picture-in-picture window used to zoom the whole app and leave it stuck until a
restart. Double-tap zoom on a camera's video is the app's own and works everywhere.

- **Android and desktop browsers:** pinch-zoom works again (it used to be blocked).
- **iPhone and iPad (Safari, or any other iOS browser):** unchanged. Pinch-zoom already worked there,
  because Safari ignores the zoom lock for pinching, and the page still does not jump in when you tap
  into a text field, because Nightlight keeps the one setting that stops Safari doing that. Expected
  from Safari's behaviour; not checked on a device.

While the page is zoomed in, dragging down on the live screen pans the page; the live screen's
pull-to-refresh works again once you zoom back out.

## Mobile apps (Android & iOS)

**Getting them:**

- **Android** — download the signed APK from the
  [nightlight-mobile Releases](https://github.com/sauso/nightlight-mobile/releases) page and
  sideload it (built and signed automatically in CI on each release).
- **iOS** — no App Store build yet; it's installed by sideloading (e.g. AltStore/Sideloadly
  with a free Apple ID). See the nightlight-mobile repo for the current status and steps.

Both apps are built entirely in GitHub Actions — see the nightlight-mobile repo for how,
and its own `CHANGELOG.md` for per-release notes.

Beyond the PWA, there are companion **native apps** in a separate repo,
[nightlight-mobile](https://github.com/sauso/nightlight-mobile). They're thin native
shells around this same web UI — the app loads the interface **live from your own server**
rather than bundling it, so any server update applies to the apps automatically with no
reinstall. On first launch you just enter your server's address (like the Home Assistant
app); a "Change server" menu item switches later.

What the native apps add over the browser/PWA:

- **Reliable background listening** — keep hearing a camera with the screen off or the app
  minimised. Android uses a foreground service (with a wake/wifi lock and a battery-
  optimisation exemption); iOS uses a background audio session. Plain in-browser background
  audio is unreliable by comparison. **On iOS this requires a camera in Low latency mode** —
  Compatibility (HLS) can't do reliable background audio on iOS (iOS runs its own native
  lock-screen session for it), so Background is only offered for Low-latency cameras there; see the
  Low latency / Compatibility notes in [Remote / internet access](remote-access.md#remote--internet-access-watching-from-outside-your-home-network) and [KNOWN-ISSUES.md](../KNOWN-ISSUES.md).
- **Pause/Resume from the system controls** — Android's notification and iOS's Now Playing
  (Control Center / lock screen), plus a Stop on Android.
- **Picture-in-Picture** — float a camera in a small always-on-top window while you use
  other apps (Android; the browser has its own PiP too).
- **Battery-friendly** — minimising the app disconnects streams unless a camera is in
  Background mode, so nothing keeps pulling video in the background.
- **Push notifications** — a phone alert when a camera sees motion, even with the app closed. Delivery
  through the Nightlight app itself (Firebase) is Android only for now; Pushover and ntfy
  alerts also reach an iPhone, through their own apps. See [Push notifications (motion alerts)](#push-notifications-motion-alerts).

### Push notifications (motion alerts)

Get a **phone notification** when a camera with motion detection sees movement — even when the app is
closed. It's off by default, and the in-app **Recent alerts** list — on each child's page, or the
combined view under **Settings → Logs** (admin only) — works with or without it. There are two
ways to set it up (pick one), both configured under **Settings → Integrations → Push notifications**:

**Pushover (recommended — simplest, and works on iOS).** A small notification service (the same one
Sonarr/Radarr use). No Firebase project, no Apple Developer account.

1. Install the **Pushover** app on your phone and note your **User Key** (or make a Delivery Group to
   alert several caregivers).
2. Create a Pushover application at [pushover.net/apps/build](https://pushover.net/apps/build) and copy
   its **API Token**.
3. In **Settings → Integrations → Push notifications → Pushover**, paste the token + your user/group key, **Enable**,
   **Save** (it verifies with Pushover), and **Send test**. Then enable **Motion detection** on a
   camera. Alerts arrive with a **snapshot** of what triggered them.

**Firebase / FCM (Android app only).** Delivers straight to the Nightlight Android app via your own
Firebase project: drop `google-services.json` + a `firebase-service-account.json` service-account key
into your data dir (e.g. `/mnt/user/appdata/nightlight`; the next start moves them into its owner-only
`private/` folder), then enable it under **Settings → Integrations → Push notifications**. Each phone opts in under
**Account → Notifications**.

Full walkthrough for both, with troubleshooting: **[docs/notifications.md](notifications.md)**.

### Tapping an alert from another server

If you run more than one Nightlight server (say, a test copy next to your main one), an alert or link can
come from a server other than the one the app is showing. The app asks before it switches, and it only
offers servers it already knows:

- **A server saved in the app** (one you've connected to before): the app asks **Switch server?** and
  shows that server's address. **Stay** is selected first and leaves you exactly where you were. **Switch**
  stops anything playing, including background listening, and opens that server. If the server doesn't
  answer, the app says so and stays where it is.
- **A server the app hasn't been connected to**: the app tells you, with the address, and changes nothing.
  There is no button to add it from there. If it's yours, add it yourself from **Settings → Change server**.
- **The server you're on**: it opens as before, with no question. That includes the address the server
  puts in its own alert links, so a phone that knows your server by its home address isn't asked about its
  internet address. That last check needs you to be signed in on the phone.

Good to know:

- **"Saved in the app" means every server this app has connected to**, not a list you approved one by one,
  and older versions of the app could add a server to it on their own. Look through it now and then:
  **Settings → Change server** opens the setup screen, which lists your saved servers; the ✕ next to one
  forgets it, and tapping your own server takes you back to it.
- **The Nightlight app's own alerts (Firebase) ask from this version of the server on.** Alerts from
  Pushover, ntfy and Gotify open the app through a link the Android app handles itself, so for those the
  question needs the next Android app release; until you update the app, those taps work as they did before.
- **A server you reach at two addresses (say, one at home and one over the internet):** an alert's link
  carries only the one address your server knows from the last admin phone. If you saved your other server
  under a different address than that, the app treats the link as a server it hasn't been connected to.
  Save the address the alert uses once (**Settings → Change server**) and either works.
- On iPhone the app never switches server from an alert, so there is nothing to ask.

### Finding your server, and when its address changes

Home routers sometimes hand your server a new address. The apps help with that on both Android and iPhone.

**Look for my Nightlight.** The setup screen can search your Wi-Fi and list the Nightlight servers it finds. Tap one to connect. It only finds home-network (private) addresses such as `192.168.1.20`, so it does not replace typing a secure `https` address. The iPhone asks for **Local Network** access the first time. If you said no, turn it on in the iPhone's **Settings → Nightlight**. Some networks stop devices seeing each other (guest Wi-Fi, "client isolation"); the search then finds nothing and you can still type the address.

**Your server moved.** If the address the app has saved stops answering while the phone is on Wi-Fi, the app looks for the same server on the network and asks **Your server has a new address**. It recognises your server by its server id (a random id your server makes once), not by its name or address. Switching asks you to sign in once at the new address. **Not now** keeps what you had and the app does not offer that address again for 7 days. The app checks at most once every 5 minutes while it is open. Nothing is saved without your tap. The app learns the id the first time it reaches your server after an update, so it needs no set-up.

**A different server at your saved address.** If another device takes over your server's old address (a router giving it out again, say), the app does not open it. It shows the setup screen and looks for your server straight away, even if it checked a few minutes ago. If the saved address simply does not answer and the app knows your server's id, the iPhone also shows the setup screen, not "Can't reach your server".

What this does not cover:

- **Your own domain is learned after sign-in, not found.** If your server sets `CUSTOM_URL`, the apps learn that address after you sign in and use it away from home, with a separate sign-in on it; **Look for my Nightlight** still lists only home-network addresses and does not work away from home. See [your own address](remote-access.md#the-phone-apps-and-your-own-address).
- **The server id is not a password.** Anyone on your network can read it. This protects you from a device that took the address by accident or a lookalike, not from someone deliberately copying your server. Typing your secure `https` address is still the stronger way to connect.
- **The app trusts a server the first time it learns the id.** A server it has not reached since the update is not protected until it has.
- **Only home-network addresses of the form `http://192.168.1.20:4000` are checked.** A saved name or `https` address is opened as before.
- **The check runs when the app builds its screen** (opening the app, a restart, a move between addresses), not on a later reload of the same address while the app stays open.
- **If your server's id changes** (a new database, or a restore without its data), the app will refuse it. On the setup screen, remove the saved server with the **✕** and add it again.

### Android TV

Watch your cameras on a TV with a remote: big live tiles, no menus, one button to listen to each camera. It is the same Android app as on your phone. It needs a version of the app that adds TV support; the [nightlight-mobile Releases](https://github.com/sauso/nightlight-mobile/releases) and its changelog say which one.

**Installing.** Sideload the Android APK onto the TV the same way as on a phone (for example with `adb install`, or a file-transfer app). The app then appears in the TV's apps row. On first launch enter your server's address. The TV then shows a code and a QR code. See "Signing the TV in" below.

**Signing the TV in.** Typing a password with a remote is awkward, so the TV signs in with a code that you approve on your phone or computer.

1. The TV shows a code such as `BCDF-GHJK`, a QR code and a countdown. The code lasts 10 minutes; when it runs out the TV shows a new one by itself.
2. On your phone, scan the QR code. It opens the **Connect a TV** page with the TV's code already in it. (Or open Nightlight at your usual address, go to **Settings, Connect a TV**, type the code shown on the TV and choose **Continue**.)
3. Check that the name and device shown are your TV, and that the code in the sentence matches the one on the screen. Choose **Approve**. The TV opens its cameras within a few seconds. Choose **Deny** if you do not recognise it.

Scanning never approves anything by itself: you always see the TV first and choose **Approve**. If your phone is not signed in at the address the QR opens, the page shows the normal sign-in form first, then the TV. A typo in the password keeps you on that page.

Which address the QR opens: your own domain when the server has [`CUSTOM_URL`](remote-access.md#custom_url--your-own-address-for-the-phone-apps) set, so the phone is not sent to a bare IP address; otherwise the address the TV itself uses. If the QR does not open on your phone (for example the phone is on mobile data and the TV uses a home-network address, or your own domain does not open from inside your home), type the code in **Settings, Connect a TV** at the address your phone already uses.

**Only approve a code you read on your own TV.** Because the QR carries the code, a link someone sends you can carry their code too. When the page was opened from a link or QR code it says so: "Only approve if you scanned it from your own TV's screen." Someone who gets you to approve their code gives them a view of your cameras (see "What the TV can do" below). Nightlight cannot tell you whether a request came from your home, so it never says "same network" as a reason to trust one.

If you would rather type, choose **Sign in with a password instead** on the TV's code screen. It also gives a watch-and-listen-only session, the same as approving by code. The password form is only on that screen: signing in through the ordinary sign-in page in a TV's browser gives a normal, full session.

If the TV says "Too many TVs are waiting to connect", wait a few minutes or use the password. This is a limit on how many TVs can be waiting at once on one address (3 per address and 20 in all).

**What you see.** The screen opens by itself when the app starts on a TV. The top shows the Nightlight logo and your app name, on a dark background: the TV screens are always dark, whatever the device's light or dark setting, because a TV has no way to change it. One camera is highlighted at a time with a thick border. Each tile shows the camera name, whether it is Live, Reconnecting or Offline, and a badge that says **Listening** or **Muted**. With one camera you get one big tile, two sit side by side, three or four make a grid of two by two, and from five up the page scrolls a row at a time, three tiles across.

| Remote key | What it does |
|---|---|
| Arrow keys | Move the highlight to the nearest tile in that direction. They stop at the edges and never wrap around. Up from the top row reaches **Reconnect**. |
| **OK** (Enter) | Turn the highlighted camera's sound on or off. Only that camera changes: any number of cameras can have sound at the same time. |
| **Play/Pause** | The same as OK. |
| **Hold OK** (about 0.6 seconds) or **Menu** | Open the highlighted camera full screen. Do the same again to close it. |
| **Back** | Closes full screen. From the tiles, Back leaves the app. |
| **Listen to all** / **Mute all** (top right, left of Reconnect) | **Listen to all** turns the sound on for every camera shown. When every camera shown is on, the button reads **Mute all** and turns them all off. With only some on, it reads **Listen to all**. Up from the top row reaches it; press OK or Enter on it. |
| **Reconnect** (top right) | Reconnects every camera and reads the camera list again. Use it after the network or a camera comes back. |

A one-line reminder of the keys sits under the tiles on your first launches. Move down to it and press OK to hide it; it stays hidden on that TV.

**What is not on the TV.** Live cameras only. There are no settings, sleep, history, alerts or recordings, no talking back through a camera, no Picture-in-Picture, no reordering and no zoom. Cameras appear in the order set on your server, and cameras an admin has turned off are not shown. The TV never changes your cameras, settings or data: it only watches. (Watching does open a live stream with the server for each tile and closes it again, as the phone does.) To change something, use the app on your phone or the website.

**Sound works differently from the phone app.**

| | Phone app | TV |
|---|---|---|
| At start | Each camera remembers its own sound setting | Always starts muted |
| How many cameras have sound | Any number | Any number, one camera at a time with OK, or all at once with **Listen to all** |
| Remembered | Yes, per camera | No: not saved on the TV and never sent to your server |
| Background listening | Yes (Android) | No. When the app is not on screen the streams are released, as on the phone when it is minimised |

It always starts muted on purpose: a baby monitor that suddenly plays sound when you open it is worse than a quiet one. A camera that disappears from the list (switched off or removed) is forgotten, so if it comes back it is muted again.

**Several rooms at once can be confusing and loud.** With more than one camera on, you hear every room mixed together and cannot tell which one a sound came from; the badges show which tiles are on. The volume is the TV's own, not Nightlight's. Full screen does not change any camera's sound: a camera you were listening to keeps playing behind a tile that is full screen. How many sound-and-video streams a TV can play at once has not been tested on a real TV; if the picture stutters with several cameras on, turn some off.

**What the TV can do.** A paired TV can watch and listen to the live cameras and nothing else: it cannot change anything, and it cannot read your children, sleep reports, recordings, clips, users or settings. It signs in as the person who approved it, but always with the caregiver's limits, even if an admin approved it. Any signed-in user, caregivers too, can connect a TV. Each person can have up to 5 TVs connected (or waiting) at a time.

**How long it lasts, and disconnecting it.** A TV stays signed in for the same time as any sign-in (`SESSION_TTL_DAYS`, 30 days by default; see [Adding caregivers](caregivers.md#session_ttl_days--how-long-a-sign-in-lasts)), then shows the code screen again. To disconnect one sooner, open **Settings, Account** and, under **Signed in on**, choose **Disconnect** on the TV's row (an admin can also do this under **Settings, Users**). The TV then returns to the code screen. Signing a TV out this way, or changing the password from another device, ends it too. Ending a phone's or browser's sign-in from that list **also disconnects any TV that sign-in connected**. The warning on the confirmation appears whenever the same account has a TV in the list, because the list does not say which sign-in connected which TV, so it can warn when nothing would be disconnected; plainly signing out of a phone with the **Sign out** button at the bottom of Account does not, so signing out your phone does not switch off the living-room TV.

**A TV you signed in with a password before this version** has a normal, full session. Disconnect it once from **Settings, Account, Signed in on** on your phone (it shows as an ordinary browser row, not a TV), then sign it in again on the TV's code screen.

**Known limits.**

- **Hardware differs, and this was not tested on every TV.** Android TV, Google TV and Fire TV devices have different remotes, different video decoders and different overscan (some TVs crop the edge of the picture; the screen keeps about 5% clear on every side). Whether every remote sends the keys in the table, how many streams a given TV can play at once, and whether the picture and sound recover after a camera or network drop were not checked on a real TV when this was written. If a tile stays black, choose **Reconnect**. If that does not help, please report what TV you have and what happened.
- **Many cameras scroll.** The layout is tuned for up to four cameras on one screen. Beyond that you scroll by row.
- **Screen sleep.** The TV screen asks the TV to stay awake while it is open (the same request the phone's live screen makes). Whether a TV honours it is not verified: some TVs and their built-in browsers ignore it, and their own screensaver or sleep timer then still applies. If yours blanks the picture, turn off the TV's sleep timer or screensaver for this app.
- **The pairing screen was not tried with a real TV remote when this was written.** Moving between the password form's fields with the arrow keys, the on-screen keyboard and the Back key were checked only in a desktop browser and in tests. If something does not work on your TV, please report what TV you have and what happened.
- **A TV that is not on your home network** needs `TRUST_PROXY` set on the server, or one internet visitor can keep every remote pairing slot busy. The pairing limits are kept in memory and start again when the server restarts. See [multi-factor sign-in](mfa.md) for how the sign-in limits work.

**Trying the screen on a computer.** Open `http://<your-server>:<port>/#/?tv=1` in a desktop browser and sign in: you get the same screen. The arrow keys, Enter (OK) and Escape (Back from full screen) work; hold Enter for full screen; the Menu key is the context-menu key if your keyboard has one. This is for looking at the layout; it does not show how your TV behaves.
