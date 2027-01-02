# Adding caregivers

Add a login for someone you trust without giving them control over every setting. Once signed in
as admin, go to **Settings → Users** to create additional logins (e.g. for a partner or babysitter).
The **Users** page lists **Accounts**. **Add user** is at the bottom of the Accounts card; the form opens with a **Details** card and a back button labelled **Users**. The role choice still says **Caregiver**.

**Signing a device out.** Each account that is signed in somewhere has a down arrow at the right of its row. Tap it to see that account's active sessions: the device, "(this device)" on the one you are using, and when it was last active. **Sign out** ends that one session, so that phone or browser has to log in again. The sessions are closed until you open them, and an account with no sessions has no arrow. A TV shows with its name and "TV", where it was connected from and when, and has **Disconnect** instead of **Sign out** (see [Connect a TV](#connect-a-tv)). Signing out your own current device logs you out of this one. Tapping the account itself, not the arrow, opens its details.

To remove another account, open that user's page and choose the red **Remove user** button at the bottom. The confirmation explains that the person will be signed out everywhere. You cannot remove your own account.
To switch an account off for a while and keep it, see [Disable an account instead of removing it](#disable-an-account-instead-of-removing-it).

Instead of choosing a caregiver's password for them, an admin can send them a one-time link and let them choose
their own: see [Invite a caregiver with a link](#invite-a-caregiver-with-a-link).

The rule (owner decision, 2026-10-10): **a caregiver can watch and act in the moment, but cannot
destroy or reconfigure.**

## What caregivers and admins can do

| Capability | Caregiver | Admin |
|---|:---:|:---:|
| View live cameras; watch and download alert clips, recordings, wake clips and timelapses | Yes | Yes |
| Record, move a PTZ camera, talk through a camera | Yes | Yes |
| Restart, reboot, or snooze camera alerts (recorded with your username; see [Camera history](#camera-history-and-permissions)) | Yes | Yes |
| Reorder cameras on the live grid | Yes, except a move that would change which camera a child's sleep is measured from (the app refuses that one and says why; see [Rearranging the live grid](#rearranging-the-live-grid)) | Yes |
| Assign a camera to a child | No | Yes |
| Add / edit / enable / delete a camera | No | Yes |
| Change a child's name, birthday, colour and photo | Yes | Yes |
| Add a child; turn a child's sleep tracking on or off; change their bedtime and wake time; choose the camera their sleep is measured from | No | Yes |
| Answer the morning sleep review (the review shows who last answered it) | Yes | Yes |
| Log a child's [naps](sleep-tracking.md#naps), change them and delete them (no screen for it yet) | Yes | Yes |
| Delete an alert clip, a recording or a wake clip | No | Yes |
| See which clips are protected; protect or unprotect alert and wake clips | See only | Yes |
| Delete a timelapse (from that night's page) | No | Yes |
| Delete a child and everything recorded for them (nights, reviews, bed transitions, recordings, timelapses) | No | Yes |
| Change global settings (detection, notifications, providers, recording retention) | No | Yes |
| Manage caregiver/admin accounts and sessions | No | Yes |
| Connect a TV (sign in the Android TV app by approving its code) and disconnect their own TVs | Yes | Yes |

Deleting by hand is not the same as **retention**: the automatic sweep of old alert clips and wake clips
(Settings → Camera and recording → Recording, admin only to configure) runs on a timer on every install, whoever is signed in.

### Rearranging the live grid

Anyone signed in can drag the camera tiles, and the order is shared by everyone who views the grid. With a
keyboard, focus a tile's **Reorder** handle, press Space or Enter to pick it up, use the arrow keys to move
it, then press Space or Enter to place it (Escape cancels).

For a child whose sleep camera is on **Automatic** (the default, and every child set up before the setting
existed), the first camera that is turned on in that order is the one their sleep is measured from and
their nightly timelapse is taken from. So a **caregiver's** move that would change that camera, for any
child whose sleep tracking is on, is refused: the tiles go back to where they were, a message above the
grid says why, and nothing is saved.

**On a child set to Automatic with two or more turned-on cameras, a caregiver cannot put another of
that child's turned-on cameras ahead of the one measuring now** until an admin chooses a main camera for
the child (**Camera used for this child's sleep**, in the child's settings; it has to be a camera that is
turned on). In a home with one child and two cameras, both theirs and both on, that means no tile can be
moved at all until then. Once a main camera that is on is chosen, the tiles can be rearranged freely. An admin's
moves are never refused. Details, and what the check does not cover:
[One camera does the measuring](sleep-tracking.md#one-camera-does-the-measuring).

### Camera history and permissions

**Who did it is recorded.** Silencing a camera's alerts, un-silencing them, restarting its stream and
rebooting it each add a row to **Camera history** naming the account by its **username** (the login name
an admin sets, never the first name, which anyone can change on their own account); a restart or reboot
that failed is recorded too. While a camera is silenced, its tile shows who silenced it, to everyone. The
morning review shows who last answered it (see [the capability table](#what-caregivers-and-admins-can-do)). Details, including what happens when the history
cannot be written, are in [docs/camera-controls.md](camera-controls.md#silencing-a-cameras-alerts-and-who-did-what).
If a camera's alerts are kept silenced, on and off, for a long time (more than an hour by default, short gaps
between renewals included), the admins are sent one notification for it, which names no one; on Pushover, ntfy
and Gotify everyone on them gets it too. See [Long-silence alerts](camera-controls.md#long-silence-alerts).

On a caregiver's screen the admin-only controls are not shown (sleep tracking, the window, the sleep
camera and Show sleep score are shown, greyed out, with a note); the server refuses them too, so a page opened before an update that changed a
permission gets a refusal rather than a change.

The **Settings** hub itself is visible to caregivers too — its admin-only pages (general,
Camera and recording, integrations, users and logs) are simply hidden
for them rather than the whole screen being off-limits.

**Changing someone’s role takes effect immediately** — on their very next action, on every device
they’re signed in on. Demoting an admin to caregiver does *not* sign them out: they keep browsing as
a caregiver and simply lose the admin-only screens. Deleting an account, by contrast, ends its
sessions at once and signs that person out everywhere, and so does disabling it (below).

### Disable an account instead of removing it

If someone should not have access for a while (a relative for a few weeks, say), disable their account rather than
remove it. Open their page from **Settings → Users** and, in the **Account access** card, choose **Disable account**.
Removing an account is permanent; disabling keeps the account, its history (camera history, morning reviews) and its
settings, and **Enable account** in the same card switches it back on.

While an account is disabled:

- **It is signed out of every device at once.** Its next request shows the sign-in screen, and a live view that is
  playing stops within about 15 seconds.
- **It cannot sign in.** With the right password, the sign-in screen says "This account is disabled. Ask an admin." A
  wrong password gets the usual message, so the screen does not tell anyone who does not know the password that the
  account exists.
- **The Nightlight app on its devices stops getting alerts.** Pushover, ntfy and Gotify are not per account: everyone
  subscribed to the household's destination still gets those. If this person is subscribed, remove them there too.
- **Its invite link does not work**, for an account still waiting on its invite. The invite is kept: once the account
  is enabled again, the link works until its 7 days run out.
- **The accounts list shows Disabled** under the name, in place of any invite label.

Enabling the account does **not** sign its devices back in: the person signs in again on each one. Its two-factor and
its password stay as they were, and an admin setting a new password for it does not enable it. You cannot disable your
own account, or the last admin that can sign in (see [Keep an admin](#keep-an-admin-and-recover-access)). The public
demo refuses both actions.

**Going back to an older version.** A version of Nightlight from before this feature ignores the setting, so a disabled
account can sign in there. Its devices stay signed out until it does.

## Connect a TV

**Any signed-in user can connect a TV**, caregivers included: it is not an admin job. Scan the QR code on the TV with your phone, or go to **Settings → Connect a TV** and type the code the TV is showing. Check the name and device, and choose **Approve**. If the phone is not signed in at the address the QR opens, the page shows the normal sign-in form first, then the TV. The step-by-step is in [Android TV](mobile.md#android-tv).

What to know, because it differs from a normal sign-in:

- **The TV can only watch and listen to the cameras.** It signs in as the person who approved it, but with a caregiver's limits at most, even when an admin approved it. It cannot change anything or open children, sleep reports, recordings, clips, users or settings.
- **It outlives a plain sign-out of the phone that approved it.** Signing out of your phone with the **Sign out** button does not switch off the living-room TV. Ending that phone's sign-in from the list under **Settings → Account → Signed in on** (or an admin ending it under **Settings → Users**) **does** also disconnect the TVs it connected. The confirmation says "This also disconnects any TV it connected." It shows whenever you end any sign-in that is not a TV, and the same account has a TV in the list. The list does not say which sign-in connected which TV, so the warning **can be wrong**: the TV may have been connected from a different device, and then it stays connected.
- **A TV lasts as long as any sign-in** (`SESSION_TTL_DAYS`, below), then shows its code screen again.
- **Each person can have up to 5 TVs connected or waiting.** Past that, approving says so; disconnect one first.
- **To disconnect a TV:** under **Settings → Account → Signed in on**, find the row with the TV's name and "TV", and choose **Disconnect**. It shows where it was connected from and when. An admin sees every TV under **Settings → Users**. Disabling or removing an account, or changing its password from another device, disconnects its TVs too.
- **Only approve a code you read on your own TV.** The page shows the TV's name in quotes and its device next to it. A name is whatever the TV chose to call itself, so check the device and the code too.
- **A link can carry a code, and it is not proof.** The QR on the TV is a link with the code in it, so a link someone sends you can carry the code of their device. Opening it never connects anything: you still see the TV and must choose **Approve**, and the page says when you opened it from a link or QR code. Only approve one you scanned from your own TV's screen.

## Invite a caregiver with a link

Rather than choosing a password for someone and telling it to them, an admin can create the caregiver's account
without one and send them a link (or show it as a QR code). They open the link, choose their own password, and are
signed in. The link never contains a password.

**Making an invite (admin):**

1. Go to **Settings → Users → Add user**.
2. At the top of the form, choose **Send an invite** (the other choice, **Set a password**, is the usual way and is
   what the form opens on). The password box goes away and the role is fixed to **Caregiver** ("Invites are for
   caregivers").
3. Enter their first name, last name and username, and a photo if you like, then tap **Create and show invite**.
   The setup guide's **Add a caregiver** step has the same two choices.
4. The page shows a **QR code**, the **link** with a **Copy link** button, and when it runs out. Let them scan the
   code, or send the link to that person only. Tap **Done** when you have handed it over.

**The link and code are shown once, on this screen.** Nightlight keeps no copy it can show you again. The
automatic refresh that happens when the app has been in the background for a while is held off while the invite
shows (so switching to your messaging app to send it does not lose it), but if you reload or leave the page, you
cannot get the same link back. Make another one instead: open the account from **Settings → Users**, and in its **Invite**
card tap **Show a new invite**. The old link stops working the moment the new one is made. **Revoke invite**, in the
same card (and on the invite screen, though not in the setup guide), cancels the invite without making another; the account stays and still cannot
sign in until it has an invite or a password. The card only offers Revoke while there is a working invite, and its
password box stays available: setting a password makes the account a normal one and ends the invite.

**What the caregiver sees.** The link opens a page in their browser that says "Welcome, *first name*. Choose a
password to finish setting up your account.", shows their username, and asks for a password (at least 8
characters) twice. When they save, they are signed in. The link's address is replaced on the page at once, so it
does not stay in the browser's address bar or history. If that device is already signed in as someone else, the page
says so and asks: **Sign out** (then it carries on with the invite) or **Go to Nightlight** (nothing is replaced). If
the password is saved but signing in straight after fails (a network hiccup, say), the page says "Your password is
set. Sign in with your username and the password you just chose." with a link to the sign-in page; the link has been
used up, so there is no need to ask for another.

**How an invite works:**

- **Caregivers only.** An invite always makes a caregiver account. An admin account is created with a password.
- **Once, within 7 days.** The link works one time, for 7 days from when it was made (not configurable). After that,
  or once it has been used, it shows as no longer valid, and the person needs a new one.
- **Until it is used, the account cannot sign in at all**, and it cannot be made an admin. To make it an admin, set
  a password for it in the same change.
- **A new link, or none.** An admin can make a new link for an account that is still waiting (the old one stops
  working at once) or cancel the invite without making another. Setting a password for the account yourself also
  cancels it. Removing the account removes its invite.
- **Where the link leads.** It uses the address you are using when you make it, so it only works where that address
  works: a home-network address works only at home.
- **The phone app.** The link opens Nightlight in a browser. After choosing a password there, sign in to the
  Nightlight app with the username shown on that page and the new password.
- **The accounts list shows where each invite stands.** A small label under the name reads **Invite pending** (a
  working link exists), **No active invite** (the account is waiting but has no link that works: it was cancelled,
  ran out, or its password was set another way; make a new link or set its password yourself), and **Joined** with
  the date, for 7 days after an invite was used. An account with a password and no recent invite has no label. An
  account's own page shows the same state in its **Invite** card ("Waiting for *name* to choose a password" or "No
  usable invite"). Dates and times are in your home time zone, as everywhere else in Nightlight.
- **Nothing in the demo.** The public read-only demo refuses these actions like every other change.
- **"Just a moment. If you just chose a password, try signing in with it."** The page shows this when another
  request for the same link is still being processed (usually a second tap on the button). The password they chose
  has most likely worked: ask them to sign in with it.
- **"Too many attempts".** If the link's page says this, wait 15 minutes and open the link again. Each network
  address gets 100 failed tries at invite links per 15 minutes, and everyone who reaches Nightlight through the same
  reverse proxy, or through Tailscale, can share one address, so someone else's failed tries can use it up. Signing
  in is not affected.

**What a leaked link gives.** Anyone who has the link before it is used can choose the password and sign in as that
caregiver: watch and listen to the cameras and talk through them, record, change children's names and photos, answer
the morning review, and everything else in the caregiver column of [the table above](#what-caregivers-and-admins-can-do).
Never an admin, and never for more than 7 days or more than once. Send it only to the person it is for. If it went
somewhere else, cancel it (or make a new one) before they open it.

If the person tells you the link no longer works, first ask whether they have just chosen a password with it. If so,
ask them to sign in with that password: a second tap on the button, or a page that lost its answer, can make a link
that has just worked look used. If they never chose a password with it, someone else may have: remove that account.

### After restoring a backup, or going back to an older version

- **A restored backup can bring an invite back.** A backup taken while an invite was open still holds it open, so
  restoring that backup makes the link work again, even if it was used or cancelled since, until its 7 days run out.
  After a restore, look at your accounts and cancel any invite you do not expect.
- **An older version knows nothing about invites.** If you go back to an older version and set a password there for
  an account that was still waiting, then upgrade again, that account still counts as waiting and cannot sign in
  (and its link will not replace that password). Set its password again from the current version: that finishes the
  account and cancels the invite.

## `SESSION_TTL_DAYS` — how long a sign-in lasts

> **⚠️ A sign-in ends at the same time of day it began, and the app's push alerts stop with it, without
> warning.** The lifetime is counted from sign-in, not from the last use: a phone that signed in at 02:00
> is signed out at 02:00, `SESSION_TTL_DAYS` days later. From then until someone opens the app (which
> shows the sign-in screen), that phone gets no Nightlight push alerts, and a live view or background
> audio playing on it stops. Pushover, ntfy and Gotify are not affected. The session lists show when each
> device was last active, not when it will be signed out: if you rely on a phone's alerts, sign in on it
> again at a time that suits you before its lifetime runs out.

| Variable | Default | Range | What it does |
|---|---|---|---|
| `SESSION_TTL_DAYS` | `30` (blank = 30) | `7`-`30` whole days | How many days a sign-in lasts, counted from sign-in. Anything else is ignored with a warning in the log and 30 is used. |

- **It can only shorten.** 30 is the most, as before this setting existed; 7 is the least, because a shorter,
  silent end would stop alerts at the same hour every few nights.
- **Lowering it signs out every sign-in older than the new value at that device's next request**, push and
  live views included (they check the same rule). **Raising it does not lengthen sign-ins already made**: a
  sign-in's token carries the lifetime in force when it was issued, so one made at 7 still ends on its 7th
  day after you raise it to 30. A changed value needs a restart, and one other than 30 is logged at start.
- **There is no idle sign-out**: an unused device stays signed in until its lifetime ends.
- The sign-in token is kept in the browser's (or the Android app's) `localStorage`, and every sign-in can be
  ended from the server at once (sign out a device, remove an account, change a password). Since this
  setting, the 12-hour token in video and snapshot URLs also stops when its sign-in ends. What this means
  for security: [SECURITY.md](../SECURITY.md#how-long-a-sign-in-lasts-and-where-it-is-kept).

## Keep an admin and recover access

**There must always be at least one admin.** The only admin on an install can't be changed to
caregiver until another account is made an admin first, and no account can ever delete itself —
another admin has to remove it. Only an admin that can sign in counts: a disabled admin, or one still waiting on its
invite, is not a second admin, and no account can disable itself. Both are enforced by the server, not just hidden in the UI: the Role
field explains it up front when it applies, and a request that tries anyway gets a clear error rather
than a partial change. If an install somehow already has no admin (a database edited by hand, or
from before this was enforced), see **[docs/mfa.md](mfa.md)**'s recovery section for the console
command that fixes it — it's documented there alongside the equivalent two-factor recovery, not
because it's about two-factor, but because it's the same kind of last-resort console fix.

Any account can also turn on **two-factor authentication** for its own login — see
**[docs/mfa.md](mfa.md)** for enrolling, one-time backup codes, and how to recover if an
admin loses their authenticator.
