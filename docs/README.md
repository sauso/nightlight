# Nightlight documentation

New here? Start with the [main README](../README.md), then choose the guide that matches what you're trying to do.

## Get Nightlight running

- [Installation](installation.md) — Unraid, Docker, Compose, storage and first setup
- [Home Assistant](home-assistant.md) — run Nightlight as an experimental Home Assistant OS app: how to add it, and its limits
- [What you need, and what has been tested](requirements.md) — hosts, what each camera starts, disk, browsers and apps, and what has not been measured
- [How it works](how-it-works.md) — FFmpeg, MediaMTX, the backend and the app, and how video reaches your browser
- [Cameras and caregivers](cameras.md) — add cameras and share access
- [Adding caregivers](caregivers.md) — use Settings → Users to add logins (by password or a one-time invite link), see what caregivers and admins can do, and how long a sign-in lasts (`SESSION_TTL_DAYS`)
- [Networking and remote access](networking.md) — LAN options, WebRTC, STUN, HTTPS and privacy
- [Watch from anywhere](remote-access.md) — Tailscale, SWAG, `TRUST_PROXY`, `STUN_SERVERS`, `CLOUDFLARE_ANALYTICS`, Settings → Remote access, watching away from home
- [Troubleshooting](troubleshooting.md) — common problems and first checks
- [Known issues](../KNOWN-ISSUES.md) — documented limitations and workarounds

## Everyday features

The Live page header button flips between light and dark. On every other page, change the theme
under Account → Appearance, where System follows your device again.
On About, **Got an idea?** opens a GitHub issue; you need a GitHub account. The idea form appears
after the next release to `main`; until then, the link opens a plain new issue.

- [Visual walkthrough](#visual-walkthrough) — setup, live view, sleep, alerts, notifications and a caregiver's view
- [Camera controls](camera-controls.md) — PTZ, offline and long-silence alerts under Settings → Camera and recording
- [Sleep tracking](sleep-tracking.md) — how nights are estimated, corrected and reviewed, and its known limits
- [Recording](recording.md) — clips, wake events, manual recordings and retention
- [Your home screen and the mobile apps](mobile.md) — install as an app, Android and iOS, push on the apps
- [Push notifications](notifications.md) — supported providers and event delivery
- [MQTT](mqtt.md) — broker setup and sensor data
- [ESPHome data collection](esphome.md) — direct device connection, raw minute readings and retention
- [Multi-factor authentication](mfa.md) — enrollment and recovery

## Run and develop

- [Operations](operations.md) — backup, restore, permissions, upgrades and rollback
- [Architecture](architecture.md) — implementation details
- [Building and testing](development.md) — local development and tests
- [Environment reference](readme-reference.md) — development-only audio model override
- [Design language](design-language.md) — UI conventions
- [Mutation testing](mutation-testing.md) — contributor test reference
- [Translating Nightlight](translating.md) — the list of languages and the two language settings (groundwork only: no language picker yet)
- [Demo mode](demo-mode.md) — public read-only demo deployments
- [Security reporting](../SECURITY.md) — report vulnerabilities privately

## Visual walkthrough

A short tour of Nightlight with a made-up household: two children, Avery and Riley, one camera each, and two weeks of invented nights. Nothing here is real footage or real data. The children's photos and the sleeping-child video are sample material made for these pictures, and the sleep, alerts and recordings are generated, so none of it was recorded in a real home. Notifications show as "Not set up" because that is how a fresh install looks. The images may lag behind the latest screens.

### 1. Create the admin account

The first time you open Nightlight, a welcome screen lists the setup steps. The first step creates the admin account, shown here as step 1 of 7. This is the only time you see these screens.

![First-run setup on a phone](screenshots/setup-mobile.png)

### 2. Watch live

The Live tab shows every enabled camera, with its status, name, assigned child and available room readings under the picture. The gear opens its controls; Camera settings in that sheet is for admins. On a wide screen the navigation moves from the bottom of the screen to a side bar on the left. The video in these images is a short looped sample clip, standing in for a camera's live view.

![Live view on a phone](screenshots/live-mobile.png)

![Live view on desktop](screenshots/live-desktop.png)

### 3. A child's overview

Each child has a page showing last night's sleep with its score and a one-line summary, a prompt to check the wake time, the camera, recent alerts and recordings (the newest three of each, with a button for the rest), and a link to the weekly and monthly reports. Each night's own page also has that night's timelapse under its timeline. See [Sleep tracking](sleep-tracking.md) for how nights are estimated and what the limits are.

![A child's overview on a phone](screenshots/child-mobile.png)

![A child's overview on desktop](screenshots/child-desktop.png)

### 4. Last night in detail

Tap the summary card to open the night. The strip at the top moves between nights; below it are the score, a short written summary, **Why this score?** and the timeline with each wake-up. The numbers are an estimate from movement and sound, not a medical measurement.

![A night's detail on a phone](screenshots/sleep-mobile.png)

**Why this score?** opens the five parts of the score, each shown next to the child's usual. Under the timeline are that night's timelapse and the wake-ups.

![The five parts of a sleep score on a phone](screenshots/sleep-score-mobile.png)

![A night's wake-ups and timelapse on a phone](screenshots/sleep-wakeups-mobile.png)

On a computer the same page keeps the strip of nights, the score and the timeline in one column beside the sidebar.

![A night's detail on desktop](screenshots/sleep-desktop.png)

### 5. Check the estimate

The morning check asks one question: is the wake time right? Choose **That's right**, or **Not quite** and enter the right time. Changing the bedtime, or saying no one was in the bed, is below it.

![The morning check on a phone](screenshots/review-mobile.png)

### 6. Recent alerts

Motion and sound alerts are listed on the child's page, each with a snapshot from the camera. Here the snapshots are a frame of the sample clip.

![Recent alerts on a phone](screenshots/alerts-mobile.png)

### 7. Add a camera

**Find cameras on my network** searches in the navy card and lists cameras it finds. A saved camera reads **Added**. When none are found, **Add a camera manually** opens the same manual row below; enter its address and stream details, or use **Fetch from ONVIF** to fill them in. The stream path sits under **Advanced**, which opens by itself while it is empty. This form holds example values and was not saved. See [Cameras and caregivers](cameras.md).

![Add camera on a phone](screenshots/add-camera-mobile.png)

The Motion, Sound and Alert schedule screens use matching cards for their switches and settings.
Sound keeps its first detector limit in view and folds longer explanations behind two buttons.
See [Detection settings](notifications.md#detection-settings-on-a-camera). These screenshots have not been updated for that layout.

### 8. Set up notifications

Settings → Integrations → Push notifications lists the providers. An alert goes to every provider you turn on. See [Push notifications](notifications.md).

![Push notification providers on a phone](screenshots/notifications-mobile.png)

### 9. What a caregiver sees

A caregiver can watch and check on the children, but the camera, user and notification settings are for admins. A caregiver's Settings page shows only their own account, Connect a TV and About. See [Adding caregivers](caregivers.md) for the full list.

![A caregiver's Settings page on a phone](screenshots/caregiver-settings-mobile.png)

To refresh these images, see [the e2e guide](../e2e/README.md#refreshing-the-documentation-screenshots).
