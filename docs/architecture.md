# Architecture

A developer-facing description of how the pieces fit together. It used to live in `CLAUDE.md`, where it was
loaded on every change; it moved here because most changes touch none of it. `CLAUDE.md` keeps the
**invariants** that must not be broken and points here for the explanation. Update this file when you change
a subsystem it describes.

Alert clips are analysed on the device by Google's Apache-2.0 YAMNet model (an ONNX conversion
by andrelgomes). A single lazy Node worker runs `onnxruntime-web` on WASM; it uses about
250–315 MB while loaded and is released after 60 seconds idle. The pinned 16 MB model and
class map are fetched at image build time, and their licence is in `/usr/share/licenses/yamnet/`.
The final image size increase needs a Docker build measurement. arm64 speed and memory have
not been measured.

Sleep scoring rule version `7` adds the movement-or-cry witness throughout the measured span.
Stored nights keep their earlier rule version and are not recomputed on upgrade.

**Everything ships as one Docker image, one container** — no multi-container orchestration to
reason about. The container needs its own routable LAN IP so WebRTC has no NAT/ICE problems
(MediaMTX advertises that IP to browsers). There are two supported ways to give it one: **host
networking** (the README quick-start default — the container shares the host's IP), or an
**ipvlan network with a dedicated IP**. The Unraid prod + staging deployments both use the latter
(both on a custom network — see Branching and deploy pipeline in `CLAUDE.md`); the host-networking path is what an
out-of-the-box `docker run` uses.

## The video pipeline (the core thing to understand before touching camera code)

RTSP cannot be played directly in a browser, and many IP cameras send audio as G711 (a codec
HLS can't carry at all — WebRTC can). This drives a specific pipeline, in order:

1. **FFmpeg** (`backend/src/lib/transcoder.js`, one process per camera) pulls each camera's
   RTSP feed, copies video untouched, and produces **two audio tracks**: track 0 copied as-is
   (for WebRTC, which can't decode AAC), track 1 transcoded to AAC (for HLS, which can't carry
   the original codec). It publishes the result into MediaMTX via RTSP on `127.0.0.2:8554`.
2. **MediaMTX** (`backend/src/lib/mediamtxProcess.js`, spawned as a child process, config baked
   into the image at `mediamtx/mediamtx.yml`) re-publishes that stream as WebRTC (WHEP) and HLS.
   Each camera's path has no pull source configured — it's publisher-only; FFmpeg pushes into
   it rather than MediaMTX pulling the camera directly (`backend/src/lib/mediamtx.js`).
3. **Backend** (`backend/src/index.js`) reverse-proxies `/live` (WHEP) and `/hls` to MediaMTX's
   local ports, and serves the built frontend + REST API on the single public port (4000).
4. **Frontend** picks WebRTC (`WhepPlayer.jsx`, "Low latency") or HLS (`HlsPlayer.jsx`,
   "Compatibility") per camera tile, toggled by the user.

`GET /api/remote-access` (`backend/src/routes/remoteAccess.js`, `lib/remoteAccess.js`) reports the admin's configured network access and calling-device network; DNS checks only configured `PUBLIC_HOST` names.

`GET` and `PUT /api/remote-access/tailscale` are admin-only status and enable-setting routes. The `PUT` serialises requests, checks live admin access again when each request begins, and stores intent only after the supervisor starts. After the server listens and `markBootComplete()` runs, `bootTailscale()` checks the network and starts the supervisor only when intent is enabled. The detector and supervisor recheck conditions on every launch.

`POST /api/remote-access/tailscale/actions` accepts a fixed action name for sign-in, hostname, HTTPS Serve, logout, node reset or `apply-video-address`. It rechecks the live admin session when a queued action begins; daemon enable preconditions do not apply to `apply-video-address`. `tailscaleCli.js` owns the fixed CLI arguments, private socket, output and time bounds, URL validation and one-at-a-time mutation guard. Both status readers use `status --json --peers=false` so the peer map cannot consume the 16 KB output budget. It waits up to 3 seconds for the LocalAPI socket at the start of each CLI call (so a status read can wait that long, twice, if the socket never appears), on top of the verb timeout: the real daemon creates the socket about 300 ms after spawn (measured 2026-11-03). Status exposes only vetted tailnet IPv4 addresses, a DNS name, `video_address_pending` and safe codes; login and HTTPS consent links remain admin-only. Reset stops the daemon and removes only `private/tailscale` before starting a fresh node. The image bundles Tailscale 1.104.5 in userspace mode. HTTPS Serve answered 200 with a valid certificate without an approval link on a tailnet that already had HTTPS enabled (measured 2026-11-04). Renaming the node changed its address immediately but left the Serve entry under the old name, so enable HTTPS again after a rename. Low latency viewing over the tailnet worked from a phone on cellular with the router's UDP forward closed, on one staging install and one phone: the MediaMTX log showed the remote candidate as `127.0.0.1`, which is how tailnet forwarding presents (measured 2026-11-04). Long sessions, relayed-only (DERP) paths and other devices are not yet tested. This is not a released feature.

`videoAddressSync.js` polls every 15 seconds. It keeps the last vetted address during a CLI error or `Starting`, clears it on logout, reset, `NeedsLogin` or daemon shutdown, and marks pending only when that tailnet address is absent from MediaMTX's last advertised hosts. The first address applies immediately; later changes wait for zero WebRTC sessions (an API error counts as busy). `apply-video-address` bypasses that viewer gate. A full-list `PATCH /v3/config/global/patch` reloads only MediaMTX's API and WebRTC servers while preserving the process and camera paths (measured with MediaMTX 1.21.3). A failed patch retries from 30 seconds up to 10 minutes; neither the poll nor backoff is configurable. The tailnet candidate uses the existing UDP port and needs no router forward. An operator bind through `MTX_WEBRTCLOCALUDPADDRESS` to a specific host, as on the hosted demo, leaves no listener on `127.0.0.1` for userspace forwarding, so that candidate cannot work there. The sync stops before shutdown awaits other services.

## Child process environment (`backend/src/lib/childEnv.js`, #553)

Camera streams are untrusted input, and ffmpeg/ffprobe parse whatever a (possibly compromised) camera
sends. So **no child is handed the backend's environment**. Every ffmpeg, ffprobe and MediaMTX process is
started through `spawnChild()`, which builds the environment from an allowlist; `JWT_SECRET`,
`FIREBASE_CREDENTIALS`, `DATA_DIR`, `PUBLIC_HOST` and everything else the operator set are not passed to a
child. This narrows what a child *inherits*; it does not stop a child reading the backend's own environment
(see "What this does not do" below).

| Variable | ffmpeg / ffprobe | MediaMTX | Why |
|---|---|---|---|
| `PATH` | yes | yes | finds the binary and what it execs |
| `TZ` | yes | yes | segment file names and log times use the container's zone (the app's own times follow Settings → General) |
| `LANG`, `LC_ALL` | yes | yes | locale only |
| `MTX_*` (operator's own) | **no** | yes | MediaMTX's documented override mechanism, e.g. `MTX_WEBRTCLOCALUDPADDRESS` |
| `MTX_WEBRTCADDITIONALHOSTS` | no | yes | computed by `mediamtxProcess.js` at every launch from `PUBLIC_HOST` and the detected host IPs; it replaces an inherited value whenever that list is non-empty |
| `MTX_WEBRTCLOCALUDPADDRESS` | no | yes | the operator's own value when they set one: it wins, and `WEBRTC_UDP_PORT` is then ignored with a warning; otherwise `:<port>` from a valid `WEBRTC_UDP_PORT`; otherwise unset, so MediaMTX keeps `:8189` from `mediamtx.yml` |
| `HOME`, `LIBVA_*`, `NVIDIA_*`, `HTTP(S)_PROXY`, `LD_LIBRARY_PATH`, `RTSP_*` | no | no | nothing in the app documents or sets them (ffmpeg runs with software decoding; cameras are reached directly on the LAN; `RTSP_*` is MediaMTX's legacy override prefix, which it still reads: use the `MTX_*` spelling) |

| Process | User and privileges | Environment |
|---|---|---|
| `tailscaled` | app uid, capabilities and extra groups dropped | same `PATH`, `TZ`, `LANG`, `LC_ALL` allowlist; no `MTX_*`, `PORT` or `HOME` |
| `tailscale` CLI | app uid, capabilities and extra groups dropped | same allowlist; it needs the private daemon socket and receives no application secrets |

A name that is unset in the backend stays unset in the child. A caller-supplied `env` option is ignored.

`tailscaled` is network-facing. Its app uid lets it read the database and `.jwt_secret`, so its state in `private/tailscale` must be app-owned and mode 0700; a share that ignores chmod prevents it from starting. Its state files are mode 0600. Its LocalAPI socket is mode 0666 inside a 0700 runtime directory (measured 2026-11-03). It opens separate automatic IPv4 and IPv6 wildcard UDP ports. Logged out, it opens only UDP; connected, it also opens one TCP listener on a random wildcard port. A LAN connect scan of ports 1024-65535 found only port 4000 open (measured 2026-11-04). The network check ignores the daemon-owned TCP socket by inode and still counts every other qualifying TCP listener; if its fd directory cannot be read, none is exempted. Its output goes only to the console after redaction. It uses `--no-logs-no-support`, which prevents upload to Tailscale's log service. The image contains root-owned 0755 `tailscale` and `tailscaled` binaries and the upstream licence notices in `/usr/share/licenses/tailscale/`. The two binaries add about 78 MB on disk for amd64 (44 MB + 34 MB) and about 73 MB for arm64 (41 MB + 32 MB), and about 41 MB and 38 MB to the download (the sizes of the vendor tarballs; measured 2026-11-04). Maintainers watch Tailscale security bulletins; a version and digest update requires a reviewed PR. Weekly image rebuilds retain the pinned version.

**To add a variable:** add the name to `ALLOWED_NAMES` in `childEnv.js` with a comment saying which setup
needs it, add a row to the table above, and update `backend/test/child-env.test.js` (it pins the list on
purpose). For a per-launch computed value (MediaMTX's) pass it as `extra` instead. **To add a new spawn
site:** call `spawnChild()` for media processes, or `spawnAsApp()` only for the tunnel daemon and bounded CLI runner; never `child_process` directly. The source test in `child-env.test.js` fails
on any other import of it under `backend/src`.

**What the allowlist does not do:**

- **It is not a sandbox.** It narrows what a child *inherits*: what a bug that discloses the child's own
  memory or environment (in a demuxer, a crash report or log output) could expose, and what a command run by a
  MediaMTX hook inherits from MediaMTX. Taken alone it does not stop a child reading the backend's own
  environment through the process table (`/proc` on Linux), `JWT_SECRET` included, or the files on disk.
- **The separation that does is [media isolation](#media-isolation-the-layout-and-the-fence-553-phases-2b-and-4-on-by-default)**
  (#553), which is **on by default**: the children run as a second operating-system user (uid 1700, no
  capabilities), so a child a camera took over cannot read the database, `.jwt_secret` or the app's
  `/proc/<pid>/environ`. (An earlier version of this page said a separate user was considered and not done; the
  owner reversed that on 2026-10-25.) With isolation **off** (`NIGHTLIGHT_MEDIA_ISOLATION=0`, or a host where it
  cannot start) the children run as the backend's user and everything in the first bullet applies in full.
  The limits of isolation are listed at the end of that section.

Keep cameras on their own VLAN, as [docs/cameras.md](cameras.md) advises.

## ONVIF, PTZ, and camera credentials (`backend/src/lib/onvif.js`, `rtspProbe.js`)

Cameras are added/edited by **components** (IP / port / path / username / password), not a
raw RTSP URL. The route layer (`routes/cameras.js`) assembles those into the stored
`rtsp_url` that the transcoder uses, and splits an existing `rtsp_url` back into fields for
the edit form. **The password is never returned to the client** — GET responses carry the
address in fields plus a credential-free display URL and a `rtsp_has_password` flag; on edit,
a blank password means "keep the existing one." Keep that invariant.

- **`lib/onvif.js`** — `onvif@0.8.1` client, deliberately resilient to minimal ONVIF servers
  (the sonoff-hack Sonoff faults on `GetCapabilities`/`GetServices`): it tries the normal
  connect, then falls back to hitting the media service directly at known paths, and
  reconstructs the RTSP URL from the connect host + user's creds + the discovered path (never
  the host/creds the camera returns — often empty/bogus). `probeOnvifCamera()` powers
  add-by-IP (`POST /api/cameras/onvif-probe`) and also reports two-way-audio (`getAudioOutput-
  Configurations`) and PTZ capability. **Discovery is add-by-IP, not multicast** — WS-Discovery
  doesn't cross VLANs.
- **PTZ** — `ptzNudge()` does start → hold `PTZ_NUDGE_MS` → stop in one call, so each press
  moves a fixed distance regardless of tap/network timing (`POST /api/cameras/:id/ptz/nudge`;
  the tile sends one per tap and repeats while held). ONVIF creds for control are the same
  single credential set stored with the camera; capability/creds/profile-token are captured
  at add time (`ptz_supported`, `onvif_*` columns) so control reconnects without re-querying.
- **`lib/rtspProbe.js`** — `validateRtspStream()` (ffprobe over TCP) runs on add/edit so a
  camera that can't be reached (bad creds/path/IP) isn't silently saved; the UI can override
  with `force` for a camera that's just momentarily offline.
- **MQTT broker finder** (`lib/mqttDiscovery.js`, routes in `routes/settings.js`) — ONE admin-pressed search on the same
  `createScanManager` / `useDiscoveryScan` / `DiscoveryCard` machinery as the two above: `POST /api/settings/mqtt/discover`
  (results at `GET .../discover/:scanId`) runs `discoverMqttBrokers({ mode: 'auto' })`, which browses `_home-assistant._tcp`
  for 5 s and probes 1883 and 8883 on the machines that answered, and ONLY IF that finds no broker probes 1883 and 8883
  across this server's own /24 (at most two networks, 48 checks at once, skipping machines already checked). It was two
  buttons and two routes in #1261; the owner found that unclear (2026-12-03). Usually under about 16 s; the scan manager stops every search at 30 s and keeps what it found. A probe is one connection and one MQTT CONNECT with no user name, password or will;
  only a CONNACK counts as a broker. Targets are literal private IPv4 addresses from an mDNS record or the server's own
  interfaces, never from a request, never public / loopback / 169.254. A hit only fills the settings form. The results are LAN
  addresses, so the GET is on the demo guard's `DISCOVERY_GET_BLOCKLIST` and the POST is refused by its mutation allowlist.
- **ESPHome device discovery** (`lib/esphomeDiscovery.js`, #1071) — browses `_esphomelib._tcp` over mDNS for up to
  30 seconds and only suggests private IPv4 addresses to admins; it never connects to or adds a device. It reuses
  `createScanManager` from `cameraDiscovery.js` through its own instance, so a camera search and a device search can
  run side by side (`POST /api/esphome/discover`, `GET /api/esphome/discover/:scanId`).
- **Room climate sources** (`lib/climateSource.js`, `lib/sensorSampler.js`) — a camera's temperature and humidity have
  three possible sources, in this order: a Nightlight Camera's own API (`usesApiClimate`), an ESPHome sensor
  (`cameras.climate_esphome_temp` / `climate_esphome_humidity`, ids of `esphome_entities` rows), then its MQTT topic.
  All three write the same `sensor_readings` table, one row per camera every 5 minutes, which is the only thing
  `sleepAnalysis.js` `nightClimate`, the chart and the tile history read; nothing downstream knows the source. The
  sampler gives a camera exactly one source and never falls back (a silent ESPHome sensor is a gap, not an MQTT
  reading). The ESPHome value is the live in-memory one (`getEsphomeLive`, `esphomeManager.js`), not the per-minute
  `esphome_readings`, and is accepted for 15 minutes. The pointers are plain integers, not foreign keys, and are
  never cleared when a sensor is deleted: `esphome_entities.id` is AUTOINCREMENT, so a stale pointer can only ever mean
  "that sensor, not reporting". `GET`/`PUT /api/cameras/:id/climate` (admin) list the sensors on offer and set the choice.

## Self-healing / reconciliation (`backend/src/index.js`)

MediaMTX only learns about a camera when it's added/edited through the API, or via periodic
reconciliation. Three independent mechanisms keep the pipeline alive without manual restarts:
- `reconcileCameraPaths()` runs at startup and every 5 minutes: re-creates any MediaMTX path
  that's missing/misconfigured and restarts any camera whose transcoder isn't running. It only
  *writes* to MediaMTX when something is actually wrong, since every write forces a path reload
  that disconnects the current publisher. What it does for one camera is in `lib/cameraReconcile.js`, which reads the
  camera's row again before every start or stop, so a camera disabled or edited during the pass is not started from
  the old row (#1400).
- The same pass decides each camera's pixel-diff motion leg through `reconcileMotionLeg()`
  (`lib/motionDetector.js`; it lives there, not inline, because `index.js` spawns MediaMTX at import so
  no test can import it). A frame-diff camera with alerts on runs around the clock; an *activity-only*
  camera (alerts off, or MQTT/ONVIF motion, assigned to a child) runs only while `childSamplingActiveNow`
  (`lib/sleepAnalysis.js`) is open: `ONSET_LOOKBEHIND_MS` before the child's window to `WAKE_LOOKAHEAD_MS`
  (+ the 5-minute reconcile margin) after it, the inference's own span, so the morning departure is
  observed (#353). The lead and tail are absolute milliseconds, so a DST night gives 3 real hours.
- A watchdog (15s interval) tracks how long each camera's MediaMTX path has been "not ready"
  and force-restarts that camera's transcoder past a 30s threshold — a second, independent
  layer of defense beyond FFmpeg's own stream error handling.
- A MediaMTX that stays alive but stops answering its API is restarted too, after 3 minutes of silence
  (`lib/mediamtxApiWatchdog.js`, #479: a probe every 30 s, a doubling backoff of 3, 6, 12, 24, then 30
  minutes, back to 3 after 5 minutes of answers; local MediaMTX only; Camera history gets one row per
  enabled camera, and the camera paths are reconciled as soon as the new MediaMTX is up).
- FFmpeg and MediaMTX processes both auto-restart on unexpected exit (`transcoder.js`,
  `mediamtxProcess.js`), and `transcoder.js` also watches for a specific known bad-camera
  symptom ("DTS discontinuity" with a jump over 480000 ticks; smaller start-up jitter is only logged, and a line it
  cannot parse still restarts) and proactively restarts rather than let a session run poisoned.

**One start at a time per camera (#478).** The reconcile pass, the camera watchdog, the audio watchdog
and the camera routes (add, an edit with a new address, enable, **Restart stream**, a failed delete putting
the camera back) all start a camera's transcoder through `startTranscoder` (`lib/transcoder.js`), and so
does the optional sub-stream, under its own key. Starts for one camera run one after another, each with its
own arguments: two that overlapped used to both launch FFmpeg and leave one running unseen (two publishers on
one path knock each other off it). Different cameras never wait for each other. What differs from the
neighbouring mechanisms:
- A request identical to one still **waiting** its turn (same address, path and name, no stop in between)
  shares it, so pressing **Restart stream** repeatedly queues one restart, not one per press. It never joins
  the start already running, nor merges different addresses: an edit with a new address gets a start of its
  own with that address. The narrow stale-row limit (#780) is at the end of this list.
- A stop (switching the camera off, deleting it, shutting down) reaches a start that is queued or part-way
  through: it launches nothing and finishes quietly, logging `start abandoned …` at INFO. The stop itself
  never waits in the queue, which keeps shutdown inside its 9 s bound; shutdown does wait for a stop that is
  already in progress, in parallel with the others. The other way round, a start waits for a stop of the same
  camera that is still in progress, for at most that stop's 3 s fallback: until the old process exits, or until
  SIGKILL is sent to one that ignored SIGTERM. After the SIGKILL the old process is gone within a moment, not
  instantly, so the new FFmpeg can start while it is still exiting; a process that survives SIGKILL (stuck in
  the kernel) is not waited for at all. Deliberately: waiting on, or giving up the start for, a process that
  cannot be killed would leave the camera down for good.
- While a start is queued or running, the camera counts as running for the reconcile pass, which therefore
  does not queue another one behind it.
- Known cost: a request now waits for every start ahead of it to finish. Each start is bounded (the old
  process's stop 3 s, the audio probe 9 s, the MediaMTX checks 5 s and 10 s: about 27 s at the very worst),
  so an edit with a new address that arrives while one other start of the same camera is running, with
  MediaMTX timing out throughout, can take about 70 s before it answers (its own checks included; worked out
  from those bounds, not measured), under Cloudflare's 100 s proxy limit. With more starts ahead of it (a
  watchdog's and the reconcile pass's at once) it can take longer than that.
- An edit with a new address first registers the MediaMTX path, then saves the camera row, then queues
  the transcoder start (#780). An ONVIF backchannel re-probe usually finishes in under 1 s, but a hanging
  camera can delay that restart by about 25 s. A failed path registration still answers 502 without saving,
  and a failed save, including a stale child assignment that answers 409, does not start the transcoder with
  the new address. Registering the MediaMTX path can still briefly interrupt its publisher. A camera disabled
  or deleted during the probe cannot be started by the edit after it resumes. If the transcoder start rejects,
  the route answers 500 after saving the whole edited row. It skips the subsequent sub-stream, detector and
  clip-ring steps and `subscribeAllCameraTopics`; a changed MQTT topic is not subscribed until the MQTT
  client reconnects. Reconcile and the watchdogs can restart the camera from the saved row because
  `isRunning` is false after a rejected start.
- During that probe, a second camera save can finish first (#787). The waiting save now preserves each
  column it did not change from the latest row; its own changed columns win, including a changed address
  or talk/ONVIF credentials. A sub-stream path entered against an unchanged main address follows a newer
  main address. Deletion during the probe or transcoder start answers 404. A request re-sending a column's
  old value cannot be distinguished from leaving it untouched, so it preserves a newer value in that column.
  Credential pairs can still be mixed across overlapping saves: when one save leaves a password blank,
  its talk or ONVIF username can come from one save and the password from the other because the merge is per column.
- Known limit (#780): the transcoder never reads the database. A watchdog or reconcile pass that fetched
  the old camera row before the edit's write can queue its stale-address start after the edit's start;
  it then runs last. The window is the other reader's own wait after fetching the row, not just the time
  between the edit's write and queue: the camera watchdog can await MediaMTX status for up to 5 s, and
  the audio watchdog can await that status plus a 6 s audio-flow probe. Reconcile reads all camera rows
  before looping, though its `isRunning` check usually prevents a duplicate start. This window remains
  open for several seconds in a stalled case (not measured). Fully closing it would require the transcoder
  to re-read the address when its queued start runs; that is outside this fix.

When editing this area, preserve the "only write when actually broken" invariant — an
unconditional reconcile-on-every-tick would cause constant disconnects.

**Reading readiness without reconciling (`backend/src/lib/recordingReadiness.js`, #394).** The camera
settings page's read-only "Recording and alerts" panel asks `GET /api/cameras/:id/recording-readiness`
(admin only) whether the ring buffer, the detectors and the alert window are up *right now*. The route
only reads: it asks `clipCapture`, `motionDetector`, `onvifMotion`, `soundDetector` and `detectSchedule`
for their own answers and never starts, stops or reconciles anything, so it cannot cause the path
reloads the invariant above is about. It returns booleans and fixed words only. `alerting_now` is false
for a silenced camera, one outside its schedule, and a disabled one (which runs no detector);
`alert_pause_reason` is `null` while alerts fire, else `"silenced"`, `"schedule"` or `"disabled"`
(checked in that order of precedence: disabled, silenced, schedule), computed from the same instant as
`alerting_now`. It is an added field: `alerting_now` is unchanged in meaning for existing clients, and the
panel falls back to guessing the reason from the camera row only if the field is absent. Its one restated
condition, manual recording availability, mirrors `can_record` in `routes/cameras.js`, and
`recording-readiness.test.js` fails if the two disagree.

**Live alert hold (`backend/src/lib/alertHold.js`).** Motion and sound detectors, MQTT motion and ONVIF motion call `shouldHold` after
schedule and cooldown checks. With Track sleep and Hold alerts until asleep on, alerts are dropped outside
the sleep window because the watcher cannot detect sleep there; no cap clock starts. Inside the window,
alerts may pass even without detected sleep 45 minutes after the put-down (with none, 45 minutes after 90
minutes past the window start). The put-down is one rule, `backend/src/lib/putDown.js`, shared with the wake
watcher: the latest `into_bed` from the child's sleep camera from 60 minutes before the window start to 90
after it, else the first one up to 3 hours after. It is read from the database, not held in memory. The sleep
camera can detect sleep from two consecutive live onset results at least a minute apart, or 15 observed quiet
minutes; where it has a usable bed zone, neither counts before the put-down (with none seen, quiet counts from
2 hours after the start), and a result saved without a put-down is dropped when the first one arrives. Only
that camera's result releases the hold; other cameras still arm for their own wake clips. Detected sleep allows alerts immediately, including after a restart in the same window: the watcher saves each camera's asleep result with its child and window start. A restart before sleep is detected does not restart the countdown. A withdrawn onset does not restore the hold. A running nap (`lib/naps.js`, #1412) lets alerts
through the hold for sound only: `soundDetector.js` passes `'sound'` to `shouldHold` and the motion callers pass nothing. It
stops counting after 6 hours, or once a sleep window has started since the nap did (`sleepWindowStartedSince`). The hold does not affect the
`alerting_now` readiness field or camera-offline, long-silence and sleep-report alerts.

## Auth (`backend/src/middleware/auth.js`, `backend/src/routes/auth.js`)

JWT-based, but a valid JWT alone isn't sufficient — every request also checks a `sessions` row
in SQLite still exists (`backend/src/db.js`). This is what makes "sign out this device",
"delete this caregiver" and "disable this account" take effect immediately rather than waiting for token expiry. The same lookup
checks the session's age: a session lasts `SESSION_TTL_DAYS` (default 30, range 7-30) from sign-in,
judged by `sessions.created_at`, not by the token's `exp`, so lowering the setting ends older sessions at
their next request even though their tokens say 30 days (#562). One helper, `sessionAgeCondition` in
`middleware/auth.js`, supplies that condition to every place that asks: the request check (and so media
tokens and the talk socket's `verifyToken`), push recipients (`lib/push.js`), the WebRTC live-view sweep
(`isLiveSessionId`), the daily purge (`purgeExpiredSessions`) and the two session lists. Two auth
middlewares exist: `requireAuth` (Bearer header) and `requireAuthQueryOrHeader` (also accepts
`?token=`, needed because Safari's native `<video>` fetches HLS segments itself with no way to
attach headers). Roles are `admin` / `caregiver`; `requireAdmin` gates account/settings management.
A session also has a **kind** (`sessions.kind`, #1237): `user` for every ordinary sign-in, or `tv` for a TV's
view-only session, whose effective role is always `caregiver` and which may reach only a short allowlist (see
"TV sessions" below).
`cameras.js` and `children.js` gate the whole router with `router.use(requireAuth)`, which covers only
the routes registered *after* it: cameras.js's four media routes sit above that line on purpose, so
moving a route across it changes who can reach it.

**Password hashing runs off the main loop (#548).** Every bcrypt hash and compare on a request path goes
through `lib/passwordHash.js`, which runs the same `bcryptjs` (cost 10, so existing hashes still verify)
in one persistent worker thread. bcryptjs's own async API does not help: it yields only after 100 ms of
work and a cost-10 compare takes about 82 ms, so `bcrypt.compare` blocked the event loop exactly as
`compareSync` did. Because a handler now yields mid-request, each place that reads a row, awaits, then
writes uses a compare-and-swap or re-checks after the await (login re-reads the whole row, so a reset
password or a just-enabled second factor decides; password change, backup codes; `/setup`;
`/me/mfa/enable`, whose write is bound to MFA still being off AND to the secret its code was checked
against). Every signed-in route that awaits bcrypt and then writes re-checks its own session first
(`signInEnded`: the middleware's `isLiveSessionId` rule) and answers 401 if it ended meanwhile; the two
admin routes that hash (`POST /users`, `PUT /users/:id`) also re-read the caller's live role
(`adminRightsEnded`) and answer 403 if they were demoted meanwhile, so an in-flight request cannot undo a
demotion (#261).
`/me/mfa/enable` also allows one request per user at a time, refused before any hashing, because each
one costs ten hashes in the shared worker. The worker module keeps each worker's pending jobs separately,
so a crashed worker rejects only its own jobs. A password that is not valid text (an unpaired UTF-16
surrogate, which a JSON body can carry as `\ud800`) never reaches the worker: bcryptjs's own text conversion
fails slowly on one. `lib/passwordHash.js` answers a compare `false` (so `/login` and the confirmation routes
answer and count it as a wrong password) and rejects a hash with a 400 `UnusablePasswordError`; the routes
that set a password (`/setup`, `POST`/`PUT /users`, `/me/password`, `/invite/redeem`) check first and answer
`400 { "error": "That password contains characters that cannot be used", "code": "auth.password_unusable" }` before any other work. An emoji is
a well-formed pair and is accepted as before. The TOTP replay check (`users.mfa_last_step`, nullable) is
a single `UPDATE ... WHERE mfa_last_step IS NULL OR mfa_last_step < ?` whose row count is the verdict. The
per-user MFA limiter sits beside the per-source ones in `routes/auth.js` and is keyed on a *verified* MFA
token; the admin MFA reset also empties it. User-facing rules:
[mfa.md](mfa.md#replayed-codes-and-limits-on-guessing-550).
`/me/mfa/enable` (confirming a set-up) has limits of its own, counting wrong codes only (the handler marks a
wrong code in `res.locals.mfaWrongCode`, and the limiter's `requestWasSuccessful` reads it): an in-memory count
per user and pending secret (keyed by a sha256 prefix of the secret, never the secret) cancels the pending set-up
at the 10th wrong code, with no await between the count and the cancel (the count is dropped only after the
cancel's write succeeded); and `mfaEnableUserLimiter`, after `requireAuth` and keyed on the session's user,
allows 30 wrong codes per 15 minutes. The 10 bounds guesses per key, the 30 across keys (a set-up started again
gets a new key and a new 10). No per-source limiter is on that route. `resetMfaEnableLimit` empties both: both
password-change paths, removing the account and the admin MFA reset (through `resetMfaUserLimit`) call it. It
leaves the sign-in second step's per-user bucket alone, so a password change never gives out fresh second-step
guesses. User-facing rules: [mfa.md](mfa.md#confirming-a-set-up-has-limits-of-its-own).

**Every route's gate is pinned** by `backend/test/route-permissions.test.js` (issue #563). It enumerates
the real route table (index.js's registrations read from its source, and every mounted router's actual
`router.stack`), classifies each route as public / optional / media / signed-in / signed-in+admin, and
compares that with a hand-written table (`backend/test/helpers/routeGates.js`, shared with the TV session's route
walk since #1237) in both directions. It then checks over real HTTP that anonymous
callers get 401, an admin's media-scoped token gets 401 on every session route, and a caregiver gets 403
on every admin route. Adding a route, or adding, removing or reordering a `requireAuth`/`requireAdmin`,
fails that test until the table is edited on purpose, which puts every permission change in a diff a
reviewer reads. The split between the roles follows one rule (owner decision 2026-10-10, #538, #542,
#552): a caregiver can watch and act in the moment, but cannot destroy or reconfigure; every route a
caregiver can still reach says why on its line of the table. Role checks made *inside* a handler
(deleting another user's session, the admin-only fields of `GET /api/settings`, and `PUT
/api/children/:id`, where a caregiver may change a child's name, birthday, colour and photo but not
`track_sleep`, the sleep window or, since #655, the primary camera `primary_camera_id`) are not gates: their own test files cover them
(`children-role-fields.test.js` for the last).

**Stored secrets are never returned, including ESPHome encryption keys, and that is pinned too** (#563's second half),
by `backend/test/secrets-never-returned.test.js`. It finds every column whose *name* marks a credential
(password, secret, token, key, hash, backup code) by reading the schema, so a column added later is covered
without editing the test, and plants a marker in each one. It then asks **every GET route in the app** (the
same enumeration as above) as an anonymous visitor, a caregiver and an admin, and fails if any part of a
marker comes back. The routes that save an integration secret (MQTT, ntfy, Pushover, Gotify) are also
checked for "a blank field keeps the stored secret". The account routes (login, the second factor, MFA
enrolment, user management) are checked against a real account for a password hash, TOTP secret or
backup-code hash in their answers. Masked previews must be exactly `lib/secretMask.js`'s
shape: four characters and six dots, and a secret of eight characters or fewer is masked completely.
Credentials embedded in a URL column (a camera's RTSP or snapshot URL) are not found by a column name; the
camera-specific exposure tests cover those. The validation behind the settings, photo, snooze and MFA-enrolment
routes (documented ranges, `#RRGGBB` colours, known timezones, the 12-hour snooze cap, no second enrolment
while MFA is on) is pinned in `backend/test/input-validation.test.js`.

A child's **colour** must be `#RRGGBB`, or the empty string for "no colour" (optional since 2026-11-15: `''` stores `''` on POST and
clears the colour on PUT; absent or `null` still means the default on POST and "keep" on PUT, and `''` needs no migration because the column is
`NOT NULL` and `''` satisfies it), and **birthday** a real `YYYY-MM-DD` date (blank still means default /
clear), and an avatar **photo** (child or user) must be a base64 `data:image/jpeg`, `png` or `webp` URL of at
most 90 KB (#555). The photo cap is 90 KB, not the 700 KB it once said, because `express.json()` refuses a body
over its 100 KB default first. For colour, birthday and photo, a value identical to the one stored is accepted
unchecked, so a record saved before the rule can still be edited
(`children-field-validation.test.js`, `input-validation.test.js`).

The JWT signing secret is auto-generated and persisted to `DATA_DIR/private/.jwt_secret` if
`JWT_SECRET` isn't set — deliberately avoiding a hardcoded fallback, since this image is
publicly distributed and a baked-in secret would be a shared key across every install. A secret that
cannot be saved is logged as an error (every restart would otherwise sign everyone out, silently).


**Client startup (#382).** The SPA decides "signed in" from `/auth/me` and "which form" from `/auth/status`.
Only a **401** from `/auth/me` means signed out. A network failure, a timeout or a 5xx (or a proxy's 502 while
the backend restarts) leaves the stored token alone and shows `ServerUnreachable` ("Can't reach Nightlight")
instead, retried by `lib/useAutoRetry.js` (5 s, 10 s, 20 s, then every 30 s) and by a **Try again** button. A
failed `/auth/status` does the same on the sign-in screen: it no longer guesses "established install" and shows
the sign-in form. The demo's tokenless path and the native app's (same web code, same stored token) are unchanged.
Once someone is signed in, a failed `refresh()` (Account and UserSettings call it after a save) sets the same flag
but keeps the user, so the app stays on screen: `Shell` shows `ServerUnreachable` only while nobody is signed in.
**Sign out** and a 401 on any request clear the flag and cancel the pending retry, and a failed `/auth/me` that
lands after the sign-in has ended (no stored token any more) is ignored, so neither leaves a signed-out device on
"Can't reach Nightlight". On the sign-in screen, once a status check has started the demo's guest sign-in no later
check runs, so a retry timer that comes due in the same moment cannot open a second guest session.

### Caregiver invites (#1094)

An admin can create a caregiver account without a password and get a one-time link instead; the person opens it and
chooses their own password. User-facing rules: [caregivers.md](caregivers.md#invite-a-caregiver-with-a-link).

**Data.** `users.password_set` (INTEGER, default 1; added by a guarded `ALTER`, so every existing account is 1) is 0
for an account still waiting on its invite; its `password_hash` is then a cost-10 bcrypt hash of 32 random bytes
nobody knows (never empty). `user_invites` holds one row per invite: `token_hash` (sha256 hex of the token, UNIQUE;
the token itself is never stored), `placeholder_hash` (the account's `password_hash` when the invite was made),
`created_by`, and `created_at` / `expires_at` / `used_at` as UTC `YYYY-MM-DD HH:MM:SS` text like the session times.
Rows cascade with their account and are purged daily once used or expired more than 30 days ago
(`purgeOldInvites`, `middleware/auth.js`, scheduled beside `purgeExpiredSessions`).

**Token.** `crypto.randomBytes(32)` in base64url (43 characters). A 256-bit random token needs no slow hash: lookup is
by `sha256` equality. It is answered once, in the create (or re-issue) response, and is in no list, GET or log line.
The public routes take it in the request body, never a query string. The link the web app will build (planned, the
next update) carries it in the URL fragment, which a browser never sends to a server.

**Routes** (all in `routes/auth.js`, because the redeem needs the module-private `createSession` and `sign`):

| Route | Gate | Request | Answer |
|---|---|---|---|
| `POST /api/auth/users` | admin | `{ username, first_name?, last_name?, photo?, role?: 'caregiver', invite: true }` (no password) | `201`, the usual user object plus `invite: { token, expires_at }` |
| `POST /api/auth/users/:id/invite` | admin | none | `201 { invite: { token, expires_at } }`; every unused invite of the account is deleted first |
| `DELETE /api/auth/users/:id/invite` | admin | none | `200 { ok: true, revoked: <n> }`; the account stays pending |
| `POST /api/auth/invite/check` | public | `{ token }` | `200 { first_name, username, app_name }` |
| `POST /api/auth/invite/redeem` | public | `{ token, password }` | `200 { token, user }`, exactly like `/login`; `409 { "error": "invite_in_progress" }` while another redeem of the same token is hashing |

Every token that cannot be used (unknown, expired, used, revoked, malformed, or the account is no longer a pending
caregiver holding its placeholder) gets the same `404 { "error": "invite_invalid" }` from both public routes, after the
same work. `invite` must be the boolean `true` (anything else takes the password path); `invite` with a password, or
with a role other than `caregiver`, is a `400`. Re-issue answers `400` unless the account is a pending caregiver.
`GET /api/auth/users` adds three keys to each account (added keys only): `password_set` (boolean),
`invite_expires_at` (the expiry of an invite the link can still use, by exactly the rule `/invite/check` applies, or
null when there is none: never made, expired, cancelled, used, or the account's hash was replaced behind it; a screen
words a pending account with null as "no active invite", not "expired") and `invite_accepted_at` (when an invite was
used, for 7 days after, else null).

**Redeem.** The cheap checks first (token shape, a live invite, the account still a pending caregiver whose hash is
still the invite's placeholder), then the 8-character rule and the not-valid-text rule (a `400`, see "Password
hashing" above), then bcrypt. Two bounds keep the one shared bcrypt worker free for sign-ins: one redeem per token at a
time and at most 4 invite hashes in flight across all tokens (the rest get the limiters' `429`); both are released
when the hash fails too. A second redeem of the same token while the first is hashing gets `409 invite_in_progress`,
not the 404: only a holder of a live token reaches it, so it reveals nothing `/invite/check` does not. **Contract for
the screens:** disable the button while a redeem is in flight, and treat a `409` as "wait a moment, then try signing in
with the password you chose". After the hash, the clock is read again and ONE transaction claims the
invite (`used_at IS NULL AND expires_at > now`) and sets the password (`password_set = 0 AND role = 'caregiver' AND
password_hash = <placeholder>`); either compare-and-swap missing throws, so the claim rolls back and answers the 404.
The same transaction deletes the account's other unused invites, sessions and push registrations. After it commits,
the account's password throttle and two-factor confirmation budget are emptied, and a session is made.

**A pending account never authenticates.** `/login` treats it as a wrong password (the same compare, message and
throttle count), `/login/mfa` refuses it, and the session check every request passes through joins on
`users.password_set = 1`, so a session or token from before cannot be used either. `PUT /users/:id` refuses
`role: 'admin'` for it unless the same request sets a password; an admin setting its password sets `password_set = 1`
and deletes its unused invites. `keepingAnAdmin` counts only admins with `password_set = 1` (and, since #1233, not
disabled), and `scripts/promote-admin.js` refuses a pending account. Nor does a disabled account ever authenticate: see
"Disabled accounts" below; a disabled account's invite gets the same 404 as any unusable link.

**Limits on the public routes.** One `express-rate-limit` instance shared by check and redeem, its own (not the
per-client budget `/login` shares), counting failures only (`skipSuccessfulRequests`): 100 per 15 minutes per source
address. Junk tokens cost one sha256 and one indexed lookup each and never reach bcrypt. Known limit: behind one proxy
address (or Tailscale), 100 bad tokens, which anyone can send without holding a link, make the two invite routes
answer 429 to everyone behind it for the rest of the 15-minute window (sign-in is not affected); a caregiver who sees
"too many attempts" waits 15 minutes ([caregivers.md](caregivers.md#invite-a-caregiver-with-a-link) says so). Demo mode blocks all five routes (they are unlisted mutations). Tests: `auth-invite.test.js`.

### Disabled accounts (#1233)

An admin can switch an account off without removing it, and back on. User-facing rules:
[caregivers.md](caregivers.md#disable-an-account-instead-of-removing-it).

**Data.** `users.disabled` (INTEGER NOT NULL, default 0; added by a guarded `ALTER` beside `password_set`, so every
existing account is enabled and an upgrade changes nothing). 1 = disabled. Nothing else is stored: no "disabled by" or
"since", and the camera history is not extended. An older build ignores the column, so going back to one lets a disabled
account sign in again.

| Route | Gate | Request | Answer |
|---|---|---|---|
| `PUT /api/auth/users/:id/disabled` | admin | `{ disabled: true \| false }` (the boolean only, else `400`) | `200`, the usual user object plus `disabled`; `400` for your own account (disabling only), `404` unknown id, `409` for the last enabled admin |

Disabling sets the flag and, in the same transaction, deletes the account's `push_tokens` (by session and by `user_id`)
and then its `sessions`, inside `keepingAnAdmin`. The `409` cannot be reached today (the caller is an enabled admin and
not the target), the same defence in depth as `DELETE /users/:id`. Enabling clears the flag only: no session comes back.
Idempotent both ways. `GET /api/auth/users` adds `disabled` (boolean) to each account; `toPublicUser` is unchanged, so
`/me`, `/login` and every other user object keep their shape, and a screen reads a missing key as enabled.

**A disabled account never authenticates.** The session check every request, media token, talk socket and Tailscale
route passes through (`sessionWithUser`) joins on `users.disabled = 0`, and so does `isLiveSessionId` (the 15 s WebRTC
sweep, and `signInEnded`), so a session that outlived the delete is still refused and its live views are closed.
`/login` compares the password exactly as for any account (same `DUMMY_HASH` cost, same throttle count); only after it
verifies, and reading the row again after the compare's await, a disabled account gets `403 { error: "This account is
disabled. Ask an admin.", code: "ACCOUNT_DISABLED" }`. A wrong password gets the generic `401`, like an unknown name. 403,
not 401, because the web app and the Android app treat any 401 as "signed out". `/login/mfa` answers a disabled account
with the same `401 Invalid verification token` as a missing one, both before the code check and again straight before
the session is created (the backup-code compare yields). The invite rule `USABLE_INVITE` (shared by `/invite/check`,
`/invite/redeem` and the Users list) and the redeem's account compare-and-swap both require `disabled = 0`. Push:
`activePushTokens` and the admin-device fallback of `getPublicBaseUrl` take enabled accounts only. Household-wide
providers (Pushover, ntfy, Gotify) have no per-account recipient and are not affected.

**Known limits** (as for revoking a session or removing an account): the WebRTC owner map is in memory, so a live view
that MediaMTX kept across a backend restart has no recorded owner and is not closed by the sweep; and work admitted
before the disable (a request already past its auth check) can still finish. Demo mode blocks the route (an unlisted
mutation). Tests: `account-disable.test.js`, plus the `#1233` cases in `auth-middleware.test.js`, `talk-socket.test.js`,
`push.test.js` and `push-public-url.test.js`.

### TV sessions (#1237)

A TV (the Android TV screen, `/tv`) signs in with a **view-only** session: it can watch and listen to the cameras and
do nothing else. Two routes create one: the pairing by code ("TV pairing" below) and a password sign-in that asks for
it (`tv: true` on `/login`). Design: `planning/tv-pairing-design.md`. User-facing rules:
[SECURITY.md, "Pairing a TV"](../SECURITY.md#pairing-a-tv).

**Data.** `sessions` gains four columns in one guarded `ALTER` group (`db.js`): `kind` (TEXT NOT NULL, default
`'user'`, so every existing session is an ordinary one), `label` (what the TV called itself), `paired_by_session` (the
id of the session that approved it; no foreign key, see "Revoking" below) and `paired_from` (the approving device, as
`describeDevice` text). `createSession(userId, userAgent, { kind, label, pairedBySession, pairedFrom })` refuses any
kind but `user` and `tv`; every existing caller passes two arguments and gets an ordinary session.

**Effective role.** `sessionWithUser` reads the kind and `CASE WHEN s.kind = 'tv' THEN 'caregiver' ELSE u.role END`, so
a TV is a caregiver everywhere a session is read (`requireAuth`, `requireAuthQueryOrHeader`, `verifyToken` and with it
`optionalAuth` and the Tailscale re-checks), whatever its account's role. `req.user.kind` carries the kind.
`GET /api/auth/me` answers with the session's effective role (the same as before for an ordinary session) and adds
`kind: 'tv'` for a TV; an ordinary session's answer keeps its exact shape.

**The allowlist** (`tvAllowed`, `middleware/auth.js`). Once the session is found, `requireAuth` and
`requireAuthQueryOrHeader` answer a TV `403 { "error": "...", "code": "TV_SESSION_RESTRICTED" }` for everything except:

| Method and path | What the TV screen uses it for |
|---|---|
| `GET /api/auth/me`, `POST /api/auth/media-token`, `POST /api/auth/logout` | its sign-in, the media token, signing out |
| `GET /api/about`, `GET /api/settings` | the STUN servers, the app name |
| `GET /api/cameras` | the tiles and their status |
| `POST /live/<camera path>/whep`, `DELETE /live/<camera path>/whep/<id>` | WebRTC viewing |
| `GET /hls/<camera path>-hls/<one file>` (and `HEAD`) | the HLS fallback, with the media token |

The method and the path are compared exactly. The path is the part of `req.originalUrl` before `?`, not
`req.baseUrl + req.path`, which gives `/api/cameras/` on a router-root route. A path that is not plain is refused before
any compare: an empty segment (a doubled or trailing slash), a `.` or `..` segment, or any character outside letters,
digits, `_`, `.` and `-` (so any percent-encoding and any backslash). Express would route `/API/cameras` or
`/api/cameras/` to the list, and the TV is refused those too. 403, not 401, because the web app treats any 401 as
"signed out". `optionalAuth` has no allowlist (a TV is a signed-in caregiver there), and public routes read no session.

**Talk-back.** `verifyToken(token, { purpose: 'media' })` returns null for a TV session, so the `/api/talk` handshake
and its 15-second re-check both refuse a TV's media token. A TV's media token reaches HLS and nothing else: the
snapshot, clip, timelapse and recording routes sit behind `requireAuthQueryOrHeader` and are not on the list.

**Smaller answers.** For a TV, `GET /api/cameras` returns only `id`, `name`, `mediamtx_path`, `disabled` and `status`
(`ready`, plus `unknown: true` when MediaMTX did not answer in time), built field by field: the caregiver shape also
carries the camera's LAN address, bed zone, assigned child, MQTT readings and who muted it. `GET /api/about` returns
only `stunServers`. `GET /api/settings` returns the caregiver's public fields (eight since #1282 added `language`).

**Revoking.** `DELETE /api/auth/sessions/:id` also deletes, in the same transaction, the sessions of the same account
whose `paired_by_session` is that id (and their push registrations). A plain `POST /logout` does not: signing a phone
out must not switch the TV off, which is why `paired_by_session` has no `ON DELETE CASCADE`. The other paths that end
sessions (a password change or reset, disabling or removing the account, redeeming an invite) already end TV sessions
with the rest and are unchanged. Both session lists add `kind`, `label` and `paired_from` to every row (null for an
ordinary session); `paired_by_session` is not sent.

**Known limit.** An older version ignores `kind`, so going back to one would turn a TV session into an ordinary
session with its account's real role (SECURITY.md says to sign every TV out first). Tests:
`tv-session.test.js` (every pinned route walked as a TV over the real routers, a hand-made TV and one minted by a real
pairing, `tvAllowed` table-driven, the `/live` and `/hls` shapes, the projections against hostile values in every other
column, the revoke cascade), plus the `#1237` cases in `talk-socket.test.js` and `alert-hold-migration.test.js`.

### TV pairing (#1237)

The device-code flow of RFC 8628: the TV starts a pairing and shows a short code, a signed-in person types the code (or
scans the TV's QR, which carries it) and approves it, and the TV, polling, collects a TV session. All in `routes/auth.js` (the pairing section at the end: it
needs the module-private `createSession` and `sign`, as the invite redeem does); the pure parts (codes, the label) are
`lib/tvPairing.js`. Screens: `pages/TvPair.jsx` (`/tv/pair`, the TV) and `pages/PairTv.jsx` (`/pair`, the approval page); on a TV session the web app
makes no children, push or remote-access request (`CamerasContext.jsx`, `App.jsx`) and a 401 goes to `/tv/pair`, not `/login`
(`lib/tvMode.js`, `lib/api.js`, `Protected`). User-facing rules: [SECURITY.md](../SECURITY.md#pairing-a-tv).

**The QR link (owner's decision, 2026-11-29; design §14).** The TV's QR is `<address>/#/pair?code=BCDF-GHJK`, built by
`lib/pairLink.js` `pairingLink`: `<address>` is the start answer's `connect_url` when it is exactly an https origin
(`safeConnectUrl`), else the TV's own `window.location.origin`. The approval page reads `code` from the hash's query
(`useSearchParams`) or, on a cold start, from `captureLinkCodeFromLocation` (called in `main.jsx` before React, because a stale
sign-in's 401 from AuthProvider's first check would rewrite the address first). Only the TV's shape is accepted (`linkUserCode`: 8
symbols of the alphabet, an optional dash; the alphabet is a copy of the server's, compared by `pairLink.test.jsx`); the code is
taken out of the address at once and kept in the page's state, which looks it up with `/device/pending` (the typed path's call) and
**never** calls `/device/approve` without the button. Signed out, the page renders `Login` with `stayHere` (no `navigate('/')`
after any sign-in), and `signedOutPath()` keeps a 401 on `#/pair` there (a wrong password is a 401), so the code survives signing
in; a signed-out TV is sent to `/tv/pair` instead.

**Data.** `tv_pairings`, one row per pairing (`CREATE TABLE IF NOT EXISTS` in `db.js`): `device_hash` (sha256 hex of
the TV's `device_code`, UNIQUE; the code itself is never stored), `user_code` (upper case, no dash, UNIQUE), `label`,
`client_bucket`, `device` (`describeDevice` of the TV's user agent), `last_poll_at` (epoch ms), `created_at` /
`expires_at` / `approved_at` / `denied_at` (UTC text from the JavaScript clock), `user_id` (the approver, `ON DELETE
CASCADE`), `approved_by_session` (no foreign key) and `approved_from`. No `claimed_at`: the claim deletes the row.

**Codes.** `device_code`: 32 random bytes, base64url (43 characters), the TV's secret, sent only in POST bodies.
`user_code`: 8 symbols of `BCDFGHJKMNPQRSTVWXYZ` (no vowels, digits or `L`) from `crypto.randomInt`, shown `BCDF-GHJK`,
accepted in any case with or without spaces (`\s`) and dash punctuation (`\p{Pd}`), and only when what is left is 8 ASCII
letters before it is upper-cased (so the long s and the `st`/`ff` ligatures, which upper-case into ASCII letters, are
refused); a code another row holds is drawn again. A pairing lives 10 minutes. The label is plain text: whitespace
becomes a space; control characters (`\p{Cc}`), lone surrogates, every format character (`\p{Cf}`: the bidirectional
controls, zero-width spaces, the word joiner, tag characters) except the zero-width joiner U+200D, and the Hangul
fillers U+115F, U+1160, U+3164 and U+FFA0 are removed; it is clamped to 40 code points, and a label with nothing visible
left is null.

| Route | Gate | Request | Answer |
|---|---|---|---|
| `POST /api/auth/device/start` | public | `{ label? }` | `{ device_code, user_code, expires_in: 600, interval: 3, connect_url }`; `connect_url` is `customUrl()` (`CUSTOM_URL` as `lib/customUrl.js` accepts it, an https origin) or `null`, never the raw value and never a Tailscale name (added 2026-11-29 for the TV's QR; an older TV ignores it); `400` for a label that is not text; `429 { "error": "pair_busy" }` when nothing can be evicted |
| `POST /api/auth/device/poll` | public | `{ device_code }` | always `200`: `{ status: "pending" \| "slow_down" \| "denied" \| "expired" }`, or `{ status: "approved", token, user }` (the `/login` shape, `role: "caregiver"`, `kind: "tv"`); only the limiter answers `429` |
| `POST /api/auth/device/pending` | signed in | `{ user_code }` | `{ label, device, created_at }` |
| `POST /api/auth/device/approve` | signed in | `{ user_code }` | `{ ok: true }`; `409 { "error": "tv_limit" }` when the account's live TV sessions plus its other approvals not yet collected reach 5 (the pairing stays pending) |
| `POST /api/auth/device/deny` | signed in | `{ user_code }` | `{ ok: true }` |

The three signed-in routes answer every code that names nothing they can act on (unknown, malformed, expired, approved,
denied, collected) with one `404 { "error": "pair_invalid" }`. A TV session is refused all three by the allowlist.

**The state machine.** Each transition is one guarded statement whose row count is the verdict: approve and deny
`UPDATE ... WHERE user_code = ? AND approved_at IS NULL AND denied_at IS NULL AND expires_at > now`, the claim `DELETE
... WHERE device_hash = ? AND approved_at IS NOT NULL AND denied_at IS NULL AND expires_at > now`. "Now" is
`utcText(Date.now())`, read inside each transaction, never SQLite's `datetime('now')`. The poll tries the claim first,
so the DELETE is the only check of whether a pairing can be collected; then, inside the same synchronous transaction:
`isLiveSessionId(approved_by_session)` (the session exists, is within its lifetime, its account is not disabled) and the
approver's `password_set = 1`, the cap of 5 live TV sessions, and `createSession(..., { kind: 'tv', label,
pairedBySession, pairedFrom })`. A refusal there rolls everything back and then, in a separate committed write, marks
the row `denied_at`, so the TV is told `denied` at once. Because the claim re-checks the approving session, anything
that ends it first (its sign-out, a revoke, disabling or removing the account, a password change or reset from another
session) cancels the approval with no hook in those paths; a password change made from the approving session keeps it,
so its approval survives. Disabling also deletes the account's pairings, in its transaction. `slow_down` answers a poll of
a pending pairing under 2 s after its previous one (`last_poll_at`, in the row; a clock moved back does not count as too
fast); an approved pairing is collected at the first poll.

**Caps** (live = not expired, not denied). Every start first deletes the expired and denied rows (a daily
`purgeTvPairings` in `index.js` is the backstop), then: a bucket (`clientBucketKey`) at 3 live rows evicts its own oldest
unapproved row; otherwise a table at 20 live rows evicts the oldest unapproved row of the bucket with the most live rows;
with nothing unapproved to evict, `429 pair_busy`. An approved row that is not yet collected is never evicted, and the
approve's cap of 5 counts such rows, so one account cannot approve its way into every slot. Known limit: when every
bucket holds one row, "the fullest bucket" is all of them, so the oldest row goes, which can be the owner's pending TV;
someone with about 20 buckets (addresses with `TRUST_PROXY` set, IPv6 grouped by /56, LAN devices, tailnet account
slots) can keep doing that. The TV's password sign-in is the fallback.

**Limits.** Their own `express-rate-limit` instances and `MemoryStore`s, none shared with `/login`: start 30 per 15
minutes per socket address (`clientKey`, as `inviteLimiter`); poll 600 per 10 minutes per socket address; pending,
approve and deny one budget of 20 wrong codes (`404`s) per 15 minutes per user, after `requireAuth`. In memory, and
shared by everyone behind a reverse proxy without `TRUST_PROXY` ([mfa.md](mfa.md#signing-in-a-tv-1237)).

**A TV's password sign-in.** `POST /login` with `{ tv: true, label? }` (the boolean only; anything else is a `400`
before the password compare) makes the session `kind: 'tv'` and answers like the poll. With two-factor on, the flag and
the label ride in the signed MFA token, and `/login/mfa` reads them from there, never from its own body. It counts
toward the cap of 5 a pairing meets, but is never refused by it (the cap bounds what a borrowed session can leave
behind; a password holder could sign in an ordinary session instead). Demo mode blocks all five pairing routes (unlisted mutations; `/login` stays allowed). Audit log lines
(`[tv-pair]`): at approve, at a claim, at a refused claim and at a deny; never the `device_code` or a token. Tests:
`tv-pairing.test.js`, plus the `#1237` cases in `tv-session.test.js`, `secrets-never-returned.test.js` (a marker in
`device_hash`) and `demoMode.test.js`.

## Data layer (`backend/src/db.js`)

better-sqlite3, WAL mode, `DATA_DIR/private/babymonitor.db` (default `/app/data/private/`; the top-level
`DATA_DIR/babymonitor.db` on an install the start-up move has not reached: see "Where the data lives" below). Schema is created with
`CREATE TABLE IF NOT EXISTS`, and columns added after initial release are migrated by hand at
the bottom of `db.js` (`PRAGMA table_info` + conditional `ALTER TABLE`) — there is no migration
framework. Follow this same pattern for new columns: check `table_info`, `ALTER TABLE` if
missing, keep it idempotent.

**`lib/sleepRewrite.js` updates stored nights on an admin request.** It replays eligible nights in date
order inside an immediate SQLite transaction. A preview uses the same write path and rolls the transaction
back, so its result cannot drift from the apply path. Apply requires a check first (400 `preview_required`).
The preview hash covers every candidate night's outcome, including unchanged and skipped nights, and rejects
an apply if any outcome has moved. `sleep_night_rewrites` stores full before and after rows for changed nights,
with one batch id per run. Undo makes one attempt on the latest batch and records nights it leaves in
`undo_skip_reason`. It compares the entire current row with the after row, except notification ledger fields,
before restoring the before row. A minute-level `computed_at` alone would miss a second save in the same minute.

**`sleep_nights.scoring_context` records what produced a stored night** (#361, design in
`planning/361-scoring-context.md`). A stored night used to keep the answer (times, minutes, status) but not the
question, so any later re-score silently used today's camera and settings. Every store (`computeAndStoreNight`,
through `upsertNight`, in the same statement as the numbers, including the re-stores of a provisional night)
now writes a small JSON string: `v` (the JSON's own version, `1`), `camera_id` (the id of the camera the night
was scored from, `null` when none was enabled; never its name, address or credentials), `tz` (the app timezone
used, or `UTC` when none is set), `window` (`start`/`end` as `HH:MM`, the window actually used, so a malformed
saved time is stored as the `19:00` it scored with) and `algo` (`SCORING_ALGO` in `lib/sleepAnalysis.js`). It is
written for every status, `off` and `no_data` included. Its readers are the admin Recompute's stored-settings
option, the sleep detail page's `context=auto` and the morning review (all below); otherwise it is one more key, a string, on the
endpoints that return the raw stored row
(`GET /api/children/:id/sleep`, `GET /api/children/:id/sleep/:date?stored=1`, and `GET
/api/children/:id/sleep/live` when it serves last night's saved row). Nights stored before the column existed read `NULL` ("unknown provenance"): there is no automatic
backfill, and a legacy row stays `NULL` until it is next successfully re-stored (the nightly job, or a review
save, re-storing a provisional last night; or an admin Recompute). A final row is never re-stored by the nightly job, so its context, like its
numbers, stays as written. **`SCORING_ALGO` is bumped by hand**, in the same commit as any change to a threshold
or rule that changes what `computeNight` returns for the same inputs (not for refactors, and not the app
version). Known limit: nothing enforces the bump; the golden test in `backend/test/scoring-context.test.js`
fails when `computeNight`'s output for its one fixture night moves, which is a reminder, not a guarantee.

**`computeNight` can re-score a night with a stored context** (#361 step 2; tests in
`backend/test/scoring-context-replay.test.js`). `computeNight(childId, nightDate, { context })` takes a context, and
`parseScoringContext` makes one from a stored `scoring_context` (string or object): it returns `null`, and never
throws, for anything the writer could not have produced (a `v` other than `1`, a missing or extra key, a camera id
that is not a string or `null`, an empty or over-long `algo`, a timezone `Intl` refuses, a window part that is not
digits, a colon and digits; a stored `25:00` is accepted, because a night really was scored with it). With a context,
the timezone, the window and the scored camera come from it: the camera is looked up by id whichever child owns it
now and whether or not it is enabled; `camera_id: null` stays `no_data`; a camera that no longer exists is `no_data`
with `scoring.problem: 'camera_deleted'`, never a fallback to today's main camera. The result then gains `scoring:
{ source: 'stored', algo, current_algo, algo_differs, problem }`; without a context it is exactly what it was, with
no `scoring` key (golden test). `currentScoringContext(childId)` is the one definition of today's settings, and the
stored JSON is built from it, byte for byte what step 1 wrote. What a context does **not** replay: the rules (one
implementation runs, today's; `algo_differs` marks a night saved under other rules), tracking on/off (`off` still
comes first), room climate and the alert list (today's cameras), who owned the camera when (samples are read by
camera id and time, so a camera moved to another child inside the span a night reads, window start - 3 h to window
end + 3 h, replays with that child's activity), and the child's EARLIER stored nights. Since #700 (`SCORING_ALGO`
'2') the departure scan's lead test reads those live: the newest 14 `sleep_nights` rows with an earlier `night_date`,
`status = 'ok'`, a departure candidate (`COALESCE(wake_unconfirmed_at, wake_at)` not NULL; so `empty`/`no_data` rows
never count), and a `window_end` that shows the same local HH:MM (in the night's timezone) as this night's. Never the
night's own row or a later one. So back-filling, recomputing or deleting an earlier night can change a later night's
replay while its samples, transitions and context are identical. Its finding is the additive result key
`wake_unconfirmed` (`{ at, lead_min, threshold_min }`); only `at` is stored, as the nullable
`sleep_nights.wake_unconfirmed_at` (a guarded `ALTER TABLE`, NULL on older rows, written by `upsertNight`), which is
that night's departure candidate in later nights' history: a skipped night still teaches the rule. The column is an
added key on the endpoints that return the raw stored row (above).

**The faulty-microphone guard** (#904, `SCORING_ALGO` '3'; the rule in `backend/src/lib/micGuard.js`, tests in
`backend/test/micGuard.test.js` and `backend/test/sleep-faulty-mic.test.js`). Before anything is classified,
`computeNight` decides which minutes' sound to ignore: a watched minute whose `sound_peak` is over `SOUND_ACTIVE` while
its `sound_p75` is at or under 4 dB is spike-only, and every spike-only minute inside an 8-hour window of elapsed
minutes (at least 384 watched, at least 70% of those spike-only) is discounted. The main loop's `heard` (the onset
view), `isActiveRow` (so `state`, the wake runs and the metrics) and the metrics extension all read that one array. It
covers window start - 3 h to the departure scan's evidence cutoff (window end + up to 3 h, never past now), read
before the main loop, so post-window minutes can decide whether in-window ones are discounted: the one exception to
"status is decided from window-bounded data" (and, until the evidence is final, a minute whose row arrives late can
move a provisional night's discount either way). A night with a discounted minute in its span is never `empty`: only
the `empty` return is skipped (it falls through to `ok`), while the coverage `no_data` inside the same empty-bed test
fires as before. The
additive result key `sound_discounted_minutes` (the discounted minutes in the span the detector measured, which a
parent's time correction does not change: `applyCorrection` keeps the detector's count; an integer on `ok`,
`null` on every other status, nulled by "no one was in the bed") is not stored: there is no column.

**The morning veto's hand-back** (#618, a sibling of its §2; `SCORING_ALGO` '4'; tests in
`backend/test/sleepAnalysis.test.js` under "#618"). The departure scan keeps, per gap, every exit the settling-tail
guard set aside within 5 minutes of the gap's start (`settlingSkips`; the single `settlingFallback` is unchanged).
When the #509 veto then discards the adopted exit, it hands back the one of those whose gap starts inside the quiet
stretch it found (smallest distance to the gap start, not far earlier than usual per #700) instead of falling back to
the movement-only wake; the wake, the metrics span, the timeline marker and the child-out interval move with it, and
`wake_at_shadow` still keeps the discarded exit. No result key is added. The stored scoring-context rules version
becomes `'4'` (so re-storing even an unchanged night writes `4`, and an older stored night is marked as first
worked out under earlier rules where the saved settings differ); only nights where the veto fires can change
their numbers.

**The settling-tail witness stops at the next departure** (#914; `SCORING_ALGO` '5'; tests in
`backend/test/sleepAnalysis.test.js` under "#914"). The settling-tail guard's still-sleeper count
(`bedQuietlyOccupiedFrom(from, until)`) now stops before the minute of the first later `out_of_bed` that is a departure
(`departureCutIdx`: strictly later than the exit being judged, not itself a settling tail by the time rule
`isSettlingPair` alone, and not reversed by `reversedBy`, the scan's own reversal guard, now a function). A later tail
whose own witness fails is taken by the scan but never cuts. With no such exit the count is exactly as before. No threshold or result key changes; only a night with a
skipped settling tail and a later departure inside the 150-minute window can change, and its wake, metrics, marker,
`wake_unconfirmed` and child-out interval move together. The stored scoring-context rules version becomes `'5'`.

**The ESPHome sensor shadow** (#917, follow-up to #506; `SCORING_ALGO` '6'; tests in
`backend/test/sleep-sensor-shadow.test.js`). `computeNight` is now a thin wrapper: it reads the clock once, runs the
night (`computeNightPass`, the old body) and then, for a completed night whose pass reached the analysis, asks
`lib/sleepSensor.js` for the child's per-minute "a person's vital signs at the bed" values over the pass's own minute
origin and evidence cutoff. `sensorMinutesFor` is the ONLY sleep-side reader of the `esphome_*` tables and only
SELECTs (`esphome-boundaries.test.js` pins both). Entities are taken by `child_id` in every epoch (retired ones too),
roles by `guessEsphomeCategory` (now `lib/esphomeRoles.js`, re-exported by the manager), vital signs and distance
paired per device. When the child has heart-rate or breathing-rate rows, ONE second pass of the same night runs with
the same clock and `context` and no timeline, in which the departure scan also sets aside an exit with valid vital
signs in at least 6 of the 10 minutes after it, through the settling-tail guard's own branch (fallback, `settlingSkips`
for the #618 hand-back, smaller `dt`); `departureCutIdx` and `detectMidnightEpisodes` ignore it. The real result keeps
every key it had (except `scoring.current_algo` in a stored-context replay, '5' to '6') and gains two (null by
default, in `base`): `wake_at_sensor` (the second pass's `wake_at` when it scored `ok`) and `sensor_rejects` (distinct
CANDIDATE exits, within 5 minutes of a gap's start, that the rule alone set aside), stored by `upsertNight` as nullable
`sleep_nights` columns (guarded `ALTER`s, NULL on older rows). Both are written only when at least one candidate's ten
minutes held a known sensor minute (`sensorWindowReadable`), so a sensor that was off at the exits stores NULL rather
than "agreed". Only heart-rate, breathing-rate and distance rows are queried. Nothing reads the two for a wake,
figure, push or alert; `applyCorrection` nulls them on a night whose wake a parent changed, and so does "no one was in
the bed" (the raw stored row, `?stored=1`, `raw=1` and the store reply keep them). A failing read or second pass leaves
both null and logs a fixed sentence; #700's history-read counter is restored after the shadow. The rules version becomes
`'6'` because the returned object changed, although no reported number moved (A/B on both databases).

**Two stored facts per night, read by nothing yet** (sleep score plan, phase 1a; tests in
`backend/test/sleep-night-facts.test.js`). The per-minute samples are pruned after 30 days, so what a later score and
night summary need from them is counted in `computeNight` and stored by `upsertNight` in two nullable `sleep_nights`
columns (guarded `ALTER`s, NULL on older rows, no backfill). `stir_minutes`: minutes of `[onset, sleepEnd)` with an
in-bed peak over `MOTION_ACTIVE` that are not in a counted wake and are at least `POST_ONSET_SOUND_WITNESS_MIN` after
onset; sound-only and outside-the-bed-only minutes are excluded on purpose (the detail view's `stir` segment
also excludes unwitnessed sound), and a camera with no bed zone counts all movement (its whole frame is the in-bed channel).
`summary_facts`: versioned JSON text, the same string on a fresh compute and on the stored row (read it with
`parseSummaryFacts`): `{ v: 1, climate: { temp_min, temp_max }, sleep: { wakes: [{ start_at, minutes }],
room_activity_wakes } }`. `wakes` are the runs `accumulateMetrics` counted, so `wakes.length === wake_count` (the
detail view's `wakes` adds a morning row and is not what is stored); `room_activity_wakes` counts those with an
`outAt` minute within `ROOM_ACTIVITY_WAKE_MARGIN_MIN` (3, the detail page's alert margin). `stir_minutes` is set on
an `ok` night only; `summary_facts` on `ok` and on detector-`empty` nights (`sleep: null` there), null otherwise.
`asNobodyInBed` nulls `stir_minutes` and the `sleep` part and keeps `climate`; a time correction leaves both as
measured. Unlike #700, #904 and #917, the rules version is NOT bumped for these keys: no rule changed and no existing
key moved (golden figures captured on the previous source, in the same test file), and a bump would only mark every
earlier night as scored by other rules.

**The sleep score: the maths, and the routes that return it** (sleep score plan, phases 1b and 1c,
`planning/sleep-score-plan.md`; tests in `backend/test/sleep-score.test.js`, `backend/test/sleep-baseline.test.js` and
`backend/test/sleep-score-routes.test.js`). The score is computed on read and never stored. Phase 2 shows it: `components/ScoreRing.jsx` (a decorative inline SVG; the
control around it carries the accessible text), on the child's card (`SleepSummaryCard.jsx`) and in
`components/SleepScoreCard.jsx` on the sleep detail page, whose button opens the breakdown in a `Modal`; every word is in
`frontend/src/lib/sleepScoreText.js`, which falls back to a neutral line for a reason or component key it does not know.
The per-child switch `children.show_sleep_score` (default 1, admin-only in `PUT /api/children/:id`) is read inside
`attachScore` itself, so no route can forget it: while it is 0 the night is returned with no `score` and no
`score_source` key (absent, not null).
`lib/sleepScoreAttach.js` (`attachScore(child, night, { context, storedNight, nowMs })`) is the one caller of the maths:
`/sleep/live`, `/sleep?nights=N` and every answer of `/sleep/:date` that is a night pass the exact night object they
return (after `applyCorrection`, or without it for `?stored=1`, `raw=1` and the store reply) and get it back with an
added `score` key: `scoreNight`'s result, its `{ score: null, reason, version }` form, or `null` if scoring threw (caught,
one fixed log line an hour at most, the route still answers). The context a fresh compute is scored with is the one it
ran with: the route's parsed saved context for `context=stored`, `scoring_view.stored` when `computeNightForDisplay`
replayed it (`applied === 'stored'`), `currentScoringContext` otherwise; a stored row uses its own `scoring_context`.
When a read's fresh night is `no_data` and a saved `ok` row exists, the score is the saved row's and
`score_source: 'stored'` is added. Normally no other key of the fresh night changes. For a corrected night
with a valid #355 span snapshot, a detail read whose fresh compute is not a scored `ok` night with a
`span_basis` (`no_data`, or `empty` even when the parent's two times would promote it) serves the corrected
saved row with the snapshot's times and five measured figures, without manufacturing a timeline. On every
read with a valid snapshot, `applyCorrection` takes `onset_at`/`wake_at` from the snapshot and
`algo_onset_at`/`algo_wake_at` from the stored row, so the score and the page's in-bed rule (both compare the
two) give the card and the detail page the same answer. A night in progress or not `ok` skips the
baseline read. `applyCorrection` adds `wake_given: true` when the review carries a wake time (#1041), which is how a
wake the parent saved unchanged counts as confirmed.
**The night summary** (sleep score plan, phase 3; tests in `backend/test/night-summary.test.js`,
`backend/test/sleep-score-routes.test.js` and `frontend/test/nightSummaryPhrases.test.jsx`). The same `attachScore` adds a
`summary` key beside `score`: `{ headline: { key }, observations: [{ key, params }], seed }` from
`lib/nightSummary.js` (`selectSummary(night, score, { childId, input })`, pure, no wording at all). The score is now worked
out even when the child's switch hides it (that costs the baseline read the switch used to save), because the headline
class (settled, typical, mixed, unsettled) is derived from the score's continuity and restlessness parts; the switch
omits only `score` and `score_source`, never `summary`. Selecting the summary has its own try/catch and log line:
a failure gives `summary: null` and leaves the score and the route alone. It reads the same `toScoringInput` result the
score used (so the correction rules are the score's: wakes outside a corrected span are filtered, and a time moved by
more than `correction_span_tolerance_minutes` drops the wake-up and longest-stretch observations) and the stored
`summary_facts`, which older nights lack. `lib/nightSummaryKeys.js` (no imports) is the one table of headline keys and
each observation's params; the phrase library `frontend/src/lib/nightSummaryPhrases.js` is tested against it, so a key
added on one side only fails a test. The library picks a variant with `hash(seed + key)`, skips unknown keys and
formats times with `lib/homeTime.js`; it is in the browser so retuned wording needs no server release. The words themselves are
the `summary.*` phrases in the word files (lists of variants; the library keeps only the shape and the formatting), so a language
is a file, not code: see "How the night summary is translated" in [translating.md](translating.md).
`components/SleepScoreCard.jsx` is the sleep page's night card (ring, duration, a blurb from `nightBlurbText`, the
"Why this score?" sheet and the review row; a card without a blurb when there is no `summary`),
and `SleepSummaryCard.jsx` shows the headline on one line.
`lib/sleepScore.js` holds `lib/sleepScore.js` holds `SCORE_VERSION`, the one frozen `SCORE_CONFIG` (weights, curve anchors, the cap
margin, band edges, thresholds: change any and bump the version), `toScoringInput(night, { context, nowMs })` and the
pure `scoreNight(night, baseline, ageMonths)`. `toScoringInput` turns a stored row or a fresh `computeNight` result
(either with the correction overlay) into one shape and decides per metric whether the figure is usable: settling
follows `frontend/src/lib/inBed.js`; a span whose asleep or wake time a correction moved by more than
`correction_span_tolerance_minutes` (15; the larger of the two moves, and a time the detector did not have counts as
moved) drops the longest stretch and the stir rate; more than 15
unwatched minutes drops the longest stretch; a night with no confirmed wake or more than 15 unwatched minutes is kept
out of the usual duration. A fresh compute carries no timezone or window, so its caller passes the context it ran with;
without one the night matches no baseline. `lib/sleepBaseline.js` (`sleepBaseline(childId, night)`) reads the child's
stored nights strictly before the night, within 28 days, lays `applyCorrection` over each, builds each through the SAME
`toScoringInput`, keeps the newest 14 that are `ok`, not promoted from `empty`, at least 80% watched and scored from the
same camera id and window (`scoring_context`; NULL does not qualify), and returns a median and a count per metric,
`ready` at 7 usable values of that metric. Clock times are wall-clock minutes since noon in each night's own stored
zone. Known limits: a physical camera move keeps the camera id, so it does not restart the baseline; the age fallback
(`AGE_NIGHT_SLEEP_HOURS`, Iglowstein et al. 2003, Table 1) is parent-reported time in bed, not minutes asleep, so it is
compared with the night's span from falling asleep to waking and is used only until the usual duration is ready
(`early_estimate`, no band word; the duration component says which with `basis`); the weakest-link cap covers
duration, continuity and restlessness; consistency measures the shorter way round the clock, but a usual clock time is
a plain median, so a window that ends near noon can read wrong; the continuity curves for children under
12 months, or with no birthday, are relative to the child's usual and were not tuned on any infant.
`scripts/sleep-score-evidence.mjs` scores every stored night of a snapshot copy (tests in
`backend/test/sleep-score-evidence.test.js`).

**The weekly and monthly report** (#1236; tests in `backend/test/sleep-report.test.js`; user docs and the full answer
shape in `docs/sleep-tracking.md`, "Weekly and monthly reports"). `lib/sleepReport.js` (`buildSleepReport(child, { kind,
date, weekStart, nowMs })`) is a pure read with no schema of its own: one `night_date BETWEEN` query over `sleep_nights`
covering the previous period's first date to the current period's last, `applyCorrections` over the rows, then
`toScoringInput` per night and `attachScore` for each counted night's score, all on one `nowMs`. A night counts by
`nightQualifies` (exported from `lib/sleepBaseline.js`: the baseline's per-night rules, `ok`, over, not promoted from
`empty`, at least `min_coverage` watched), WITHOUT the baseline's same-camera-and-window clause; instead the answer's
`notes` gets `context_changed` when the counted nights of both periods come from more than one (camera, window). Every
figure is a `median` (also from the baseline) and is `ready` at `REPORT_CONFIG.min_values` (3) usable values; the
`steady` floors in `REPORT_CONFIG` are judgement, not measurement. Period bounds are date-part arithmetic in UTC
(`shiftDate`); the default date is `localDateStr` in `settings.timezone`; `complete` and `nights_in_period` read `lastCompletedNightDate`
(today's window), and a date whose saved night counts is finished too (it counted by its OWN saved window), so a window
end moved later cannot leave `nights_in_period` below `nights_counted`. The
child's `show_sleep_score` is read inside the module: while it is 0, `attachScore` is not called and no `score` key
appears anywhere in the answer.

| Route | Gate | Request | Answer |
|---|---|---|---|
| `GET /api/children/:id/sleep/report` | signed in (admin or caregiver) | `period=week\|month`, optional `date=YYYY-MM-DD` (a real date from 2000 to 2100; default today in the app timezone), optional `week_start=1..7` (ISO, default 1) | `200 { period, earliest_night_date, nights, summary, previous, comparison, notes }`; `404` unknown child; `400` bad `period`, `date` or `week_start` |

**The admin Recompute is one caller** (#361 step 3; tests in `backend/test/recompute-stored-context.test.js`, the
dialog in `frontend/src/components/RecomputeNight.jsx`). `GET /api/children/:id/sleep/:date?context=stored` reads the
row's `scoring_context` and parses it (no row, `NULL` or unparseable: `400` with `reason: 'no_stored_context'`, never a
silent fall back to today's settings); `context=current` or no `context` is today's settings; `context=auto` is the
detail page's (next paragraph); any other value is a `400` before anything is computed. A read passes the context to `computeNight` and lays a correction over the
answer as usual, unless `raw=1`. With `store=1` (admin), `computeAndStoreNight(childId, date, { allowDowngrade: false,
context })` stores it, and `scoringContextFor` writes the replayed camera, timezone and window with the CURRENT
`SCORING_ALGO` (the numbers came from today's rules). Refusals, in order: `reviewed` (locked), `stored_camera_missing`
(a replay whose camera was deleted is never stored, whatever `allowDowngrade` says), `would_downgrade`,
`would_blank_notified_wake`; before any of them the route answers `409 context_changed` when `expect_context` is not the
row's current string (the dialog echoes what it was shown, so a re-save from another phone cannot be overwritten with
numbers nobody previewed). `?stored=1` adds `contexts` (`scoringContextChoice`: `stored_state`, both contexts, `differs`
on camera, timezone or effective window, live camera names). The detail page and the morning review (below) also pass
one; every other caller (the nightly job, the review's store-first, `/sleep/live`, the demo seed) passes none, so the
nightly job re-stores a provisional last night with today's settings: a stated limit, pinned by a test.

**The sleep detail page shows a finished night with its saved settings** (#361 step 4a; tests in
`backend/test/display-stored-context.test.js`, the page in `frontend/src/pages/SleepDetail.jsx`, its URL builder in
`frontend/src/lib/nightView.js`). `computeNightForDisplay(childId, nightDate, { includeTimeline, mode })` in
`lib/sleepAnalysis.js` is the one place that decides. In mode `'auto'` it replays the saved row's context iff the child
tracks sleep, a row exists, the WALL CLOCK has reached that row's own `window_end`, the night is not in progress
under today's window (`currentNightDate`: a window end moved later after the save keeps it live, as the card and
`/sleep/live` show it), the context parses and `scoringContextChoice(...).differs`; otherwise it is the plain
`computeNight`. It does not use the job's "final" test
(the row's own `computed_at` past the evidence horizon, #351) on purpose: a night locked by a correction before the
horizon, and a row whose later passes are refused (`would_downgrade`, the #361 case of a camera turned off after the
first pass), are never written again after the horizon, so that test would show them with today's settings for ever
while the card shows the saved row. Whenever the replay would apply, the answer gains `scoring_view: { applied, stored,
current, camera_names, algo_differs }` in mode `'auto'` (`applied: 'stored'`) AND in mode `'current'` (`applied:
'current'`); otherwise there is no new key. Route: `context=auto` (reads only; an admin `store=1` with it is a `400`, a
caregiver's `store=1` is a read and honours it) calls mode `'auto'`; `context=current` and no `context` call mode
`'current'`, so a page from before this change (which sends no `context`) is unchanged except for that added key;
`context=stored` is the forced replay above, without `scoring_view`. The page sends `context=auto`, keeps the person's
switch to today's (`'current'`) for that child and night only, and the Recompute dialog, when the page shows the saved
settings, reads its own today's baseline (`?context=current&raw=1`).

**The morning review uses the same settings as the detail page** (#361 step 4b; tests in
`backend/test/review-stored-context.test.js`). `displayContextFor(childId, nightDate)` in `lib/sleepAnalysis.js`
returns the detail page's decision (the same rules as `computeNightForDisplay`'s mode `'auto'`, no rule of its own)
as `{ context, key }`, or `null` for today's settings. `lib/sleepReviews.js` uses that one answer for everything
the review reads: `getNightReview`'s `computed` (a replay with the context), and `transitionsFor`, which is the
saved zone's noon to noon over the child's enabled cameras plus the saved camera ONLY while its `child_id` is still
this child (a camera moved to another child, or deleted, contributes nothing: its events are not this child's to
show or label). That one list is what the page shows, what a save's frame ids and verdicts are checked against, and
the card's count. The route passes the context to `reportableSpanMs(childId, date, context)`, so an echoed time is
trusted in the span it was computed in. `GET /review/:date` adds `settings: { key, tz }` (`key` the exact
`scoring_context` string when the saved settings are used, else `''`); a `PUT` carrying `settings_key` answers
`409 settings_changed`, before anything is written, when the key it would compute now differs, and one without it
(a page from before) is not checked. Typed times keep today's zone (`localHmToUtcSql`), the zone the page shows.
Not covered by the key: a night with no usable saved context, whose key is `''` before and after a settings change.

**Naps** (#1412) are in `naps`, one row each, written only by `routes/naps.js`. Times are UTC with seconds (not
`toSqlUtc`, which floors to the minute), `ended_at` is NULL while the nap runs, and a partial unique index allows one
running nap per child. No night, score or report reads the table; only the live alert hold does.

**A child's manual recordings** are listed by `GET /api/recordings/child/:childId` (#1112). It returns a plain array, with an optional `limit` (1–200, default 50) and paired `before_created_at` and `before_id` query values for older pages. Rows are ordered by `created_at DESC, id DESC`; the last row's values form the next cursor, even if that row is later deleted.

**`activity_samples` holds a second, slow room level** (#1394, `lib/sleepSoundLevel.js`) beside the figures measured
against the alert baseline. **Nothing reads it yet**, except the tracker working out the next minute's floor. All four
columns are NULL on older rows and in a minute without sound:

| Column | Meaning | Also NULL when |
|---|---|---|
| `sound_db_floor` | The room's level in dBFS: the 25th percentile of the last 60 minutes' `sound_db_p10` | fewer than 15 usable minutes, or under 12 minutes of audible sound, in that hour |
| `sound_db_p10` | The minute's 10th percentile level in dBFS | under 150 audible windows (30 s) |
| `sound_db_hist` | Audible windows per 1 dB step; read it with `decodeLevels` | no audible window |
| `sound_silent_windows` | Digitally silent windows; 0 means none | |

A clock set back can store a minute twice. To work out a stored floor again, use `EVIDENCE_SQL` with the row's own id:
only rows **written before it** count, as when it was stored, and at most 240 of them.

**Deleting a child or a camera is `lib/entityPurge.js`** (#540, #554), and it deletes everything that belongs to
it. `detection_events.protected` and `recordings.protected` are 0/1 clip flags. The protected-list and
admin toggle routes are `GET /api/cameras/clips/protected`, `PUT /api/cameras/alerts/:id/protected` and
`PUT /api/recordings/:id/protected`.
Most of the history tables have **no foreign key** to `children` / `cameras` (deliberately: `bed_transitions`,
`activity_samples`, `detection_events`, `camera_events`, `sensor_readings`, `sleep_nights`, `sleep_reviews`,
`sleep_night_rewrites`), so
the database will not cascade for you. **A new table or column that names a child or camera (`child_id`,
`camera_id`) must be added to `entityPurge.js`**, or `backend/test/entity-purge.test.js` fails: it finds every such
column with `PRAGMA`, fills a row and real files in each, deletes over HTTP and checks nothing is left. The order is
the contract: per file-bearing row, file first and then the row (autocommit, not one transaction, because a rollback
would restore rows whose files were already unlinked); rows with no file go in one transaction, the entity's own row
last, so a failed delete leaves the entity in place to retry. Every stored path is resolved against its real parent
directory and skipped unless it is a regular file inside `CLIPS_DIR`. The whole-folder sweeps (`<cameraId>/`,
`.ring/<cameraId>/`, `timelapse/<childId>/`, `.timelapse-frames/<childId>/`) run only for a UUID-shaped id (the
only kind the app mints; an id like `timelapse` would otherwise name a shared folder), and refuse the whole delete,
before anything is removed, if a parent folder resolves outside the real `CLIPS_DIR` (the camera route runs this
check, `preflightCameraPurge`, before it stops the camera; a purge that still fails part-way restarts it at once). A failed delete answers
**409** with the reason (never 5xx: Cloudflare strips 5xx bodies), and so does a delete while one of the cameras
is recording on demand. A writer that finishes after the delete (a bed-transition frame, an alert photo or clip,
a recording or wake clip) checks that its `UPDATE` still found the row, and deletes the file it wrote if not.

## API errors (`backend/src/lib/asyncHandler.js`, `backend/src/middleware/errorHandler.js`)

Every API error is JSON in the same shape the routes already use, `{ "error": "<message>" }`, and a
request never goes unanswered. Express 4 ignored the promise an `async` handler returns (Express 5, which
Nightlight now runs, forwards a rejection itself), so **every `async` route handler is still wrapped in
`asyncHandler(...)`**: a rejection (or a throw before the handler's
own `try/catch`) is passed to `next(err)` and ends at `errorHandler`, which is mounted **last** in
`index.js` (after every router and the SPA fallback; Express only delivers an error to handlers
registered after it). `backend/test/async-errors.test.js` walks every router's real stack and fails for an
`async` function registered without the wrapper, so a new route cannot bring the hang back. A handler
that returns a promise without being `async` is not seen by that guard; write route handlers as `async`
and wrap them.

The status follows one rule, because Cloudflare (and some other proxies) replace a 5xx body with their own
page and only a 4xx message reaches the person:

- **4xx: the request was wrong and the person can fix it; the message is readable.** Validate and answer
  a 4xx *before* any write (`PUT /api/cameras/:id` answers 400 `Child not found` for a deleted child,
  like `/assign`). The safety nets behind that: a SQLite foreign-key failure (typically a stale tab
  saving a reference to something another tab deleted) is a 409; an error that carries its own 4xx
  `status`/`statusCode` keeps it (malformed JSON is 400, an oversized body 413, a missing file from
  `res.sendFile` 404) and its message is shown only when the error is marked `expose: true` (the
  `http-errors` / body-parser / `send` convention), capped at 200 characters; otherwise a generic message
  for that status is used. Two exceptions: a **401** on a thrown error is never honoured (the web UI signs
  the user out on any 401, and a library error can carry its upstream's status), so 401 comes only from
  `middleware/auth.js` and the pre-sign-in `/login` steps; and a **403** is honoured only when the error is
  `expose: true`, which is what `res.sendFile` throws for a denied dotfile or a `..` path (a bare
  `{ status: 403 }` from some other library stays a 500). For the reason behind the first exception, a wrong
  *confirmation* password on a signed-in route (`PUT /auth/me/password`, `POST /auth/me/mfa/disable`) answers
  **400**, never 401: the sign-in is still valid, only the typed password is wrong (#697).
- **5xx: a server bug.** The response is `500` with a generic message. The real error (message and stack)
  is written to the log with the method and path (never the query string, which can hold a media token) and
  is never sent to the client, because a SQLite message names tables and columns and a stack names source
  files. Errors that already carry a 4xx status are the opposite: **not logged** at all, since anyone,
  signed in or not, can cause them (a malformed `%` escape in a URL, a missing file) and they would fill the
  1000-line in-app log with caller-chosen text.
- If the response has already started streaming when the error happens, Express's default handler closes
  the connection so the client sees a failure rather than a truncated body that looks complete. If the
  reply already finished, the error is only logged.

**Log lines are single lines (`lib/logger.js`, #539).** Every line passes one choke point, which first
redacts credentials and then escapes line breaks and control characters, so a camera name containing a
newline cannot forge a second timestamped line in `docker logs`, the in-app log viewer or the diagnostics
bundle. The escapes are visible text, not removals:

| Character | Written as |
|---|---|
| LF, CR | `\n`, `\r` |
| other C0 controls (including ESC), DEL, the C1 block | `\xNN` (for example ESC is `\x1b`) |
| U+2028, U+2029 (Unicode line / paragraph separators) | `\u2028`, `\u2029` |
| tab, zero-width and other format characters (U+200B, U+FEFF, the soft hyphen, the bidirectional controls), and everything else | unchanged |

This also applies to the stack of a 5xx error and to multi-line child-process output: a stack is now one
log line with `\n` where the breaks were, so it reads on a single (long) line in the viewer. A literal
backslash is not doubled, so a typed `\n` looks the same as an escaped newline; that cannot forge a line.
There is no length cap in the logger (child-process lines are capped upstream).

The diagnostics bundle's name replacement (`lib/identityRedaction.js`) reads these escaped lines, so it knows
the escapes without restating them: it calls the logger's own `neutraliseControlChars` on every UTF-16 code
unit once, searches for each name's escaped spelling as well as the name as typed, and treats an escape as a
word boundary. A name that contains a line break (`Name\nTwo`) or follows one (a multi-line error, a stack) is
therefore still replaced and still caught by the bundle's privacy check, and a change to the escaping here
needs no edit there (#539, found in review).

**Example of "4xx before any write": the morning review's frame ids** (`PUT /api/children/:id/review/:date`,
#522). `true_onset_transition_id`, `true_wake_transition_id` and `true_in_bed_transition_id` each name one
recorded *got into / out of bed* event of that child and that night.

| Sent as | Means |
|---|---|
| key not sent | keep the stored frame (an older page never sends the newer keys) |
| `null` or `""` | no frame; clears a stored one (`""` has meant this since #571). Sent even without its time field, it also clears that moment's stored time (`true_wake_transition_id: null` alone clears the stored wake time; likewise onset and in bed) |
| a positive whole number up to 2^53 - 1, or a string of ASCII digits without a leading zero (`42`, `"42"`) | that event; it must be one of this night's, and the in-bed one a *got into bed* event |
| anything else (`true`, `[42]`, `"0x2a"`, `"42e0"`, `" 42 "`, `"42.0"`, `"042"`, `0`, `-1`, `1.5`, `{}`) | **400**, the key's usual message (`<key> is not an event of this night`, or `... is not a got-into-bed event of this night` for the in-bed one), before anything in the request is written, verdicts included |

One parser, `parseTransitionId` in `lib/sleepReviews.js`, reads the id for both the check and what is stored,
so the two cannot disagree (they did on `""` before #571). Before #522 the shapes in the last row that
`Number()` reads as a real id (`[42]`, `"0x2a"`, `" 42 "` and the like) were accepted and saved as that id.
Pinned by `backend/test/review-in-bed-and-lock.test.js`.

## Runtime identity (`backend/entrypoint.sh`, `Dockerfile`)

Container starts as root, remaps a pre-baked user to `PUID`/`PGID` (default 99/100, Unraid's
"nobody"/"users" convention) via `usermod`/`groupmod`, `chown`s the data dir, then execs the
app via `su-exec` — the app process itself never runs as root. `tini` is PID 1 to reap zombies
from the MediaMTX + per-camera-FFmpeg child process tree and forward signals correctly.

That is the start with [media isolation](#media-isolation-the-layout-and-the-fence-553-phases-2b-and-4-on-by-default)
OFF. Isolation is on by default, and then the entrypoint dry-runs the whole chain and, if it passes, starts the app
through `setpriv` instead of `su-exec`: still as `PUID:PGID`, but with `CAP_SETUID`, `CAP_SETGID` and `CAP_KILL`
kept as ambient capabilities and `no-new-privileges`, so it can start every ffmpeg, ffprobe and MediaMTX as the
media user (uid:gid 1700:1700, no capabilities) and signal them. The app is still never root at start, but unlike the
`su-exec` start it **can become root** (or any uid) while it runs; see the limits at the end of the isolation
section. If the dry run fails the start is the `su-exec` one above, with one warning and `MEDIA_ISOLATION=off`;
the container never refuses to start because of it.

`PUID=0` is accepted but logs a warning (`[entrypoint] warning: PUID=0 runs the app as root`) and starts anyway;
refusing it, or substituting the default, is not done (#555, `entrypoint-puid-root.test.js`).

Before the `mkdir`/`chown` it sets the **umask** from `UMASK` (default `077`, validated, #549), so
the data dir, the database (SQLite gives `-wal`/`-shm` the database file's own mode), snapshots,
clips and everything FFmpeg/MediaMTX write are owner-only: a umask is inherited through `su-exec`
and every fork. Missing PARENTS of a non-default `DATA_DIR` are created under `022` (they are
root-owned and `chown` does not reach them, so `0700` would lock the app out). At `077` only, it
then strips group/other bits from existing entries
(`find "$DATA_DIR" ! -type l -perm /077 -exec chmod go-rwx {} +`, every start, never fatal; no
trailing slash, so it starts at the same root `chown -R` does and a symlinked `DATA_DIR` is left
alone, as `chown -R` leaves it) and logs one `[entrypoint] umask …` line with the count it found;
the app logs `[data-dir] app umask …` once it is up (`lib/dataDirModes.js`). User-facing rules and limits: `docs/operations.md`, "Who can read the
data directory". Tests: `entrypoint-umask.test.js` (Linux only) and
`scripts/entrypoint-umask.mutants.sh`, both run in CI.

### Where the data lives: `DATA_DIR/private/` (#553 phase 2a)

The database (with `-wal`/`-shm`), `.jwt_secret`, the two Firebase files, the two snapshot folders and online
backups live in `DATA_DIR/private/`, always `0700` and owned by `PUID:PGID` (explicit chmod: the umask never decides
it). Why: media isolation (on by default) opens `DATA_DIR` to a media group so that FFmpeg can run as a separate user, and a folder only
the app can enter protects even a file inside it whose own mode is too open.

- **`lib/dataPaths.js` owns every one of these paths, and only RESOLVES** (lstat and a folder listing, never a
  write): the database is `private/babymonitor.db` if it exists, else the top-level one if THAT exists (an install the
  move has not reached; a second, empty database is never created next to real data), else `private/` for a fresh
  install. A secret file is looked up `private/` first; the Firebase files too, falling back to the top level where
  the admin drops them (re-resolved on every call in `lib/push.js`, so a dropped file works without a restart); a
  snapshot folder follows its database's place. `db.js`, `middleware/auth.js`, `lib/push.js`,
  `lib/detectionEvents.js`, `lib/bedTransitions.js`, `lib/demoSeed.js`, `lib/dataDirModes.js` and the console
  scripts (`src/scripts/consoleDb.js`: resolve, `fileMustExist`, never create) all go through it. The writers that
  can make `private/` (`db.js` on a fresh install, `auth.js` before a new secret, the move tool) use its one
  `ensurePrivateDir`.
- **The app never moves anything.** The one-way move is `src/scripts/migrate-private-layout.js`, which
  `entrypoint.sh` runs on every start in the FOREGROUND, as the app user (`su-exec`), after its ownership and mode
  steps and before either `exec` of the app (so nothing else has the database open). Independent passes, each
  deciding from lstat: the database (open with `fileMustExist`, `PRAGMA journal_mode=DELETE`, which fails while
  another connection holds it, then `BEGIN EXCLUSIVE` held until after the rename, then require that no
  `-wal`/`-shm`/`-journal` is beside it, set aside any companion already in `private/` with no private database (it
  would be replayed over the one moving in), then ONE rename of the `.db`; a 30 s budget applies before the rename
  only), `.jwt_secret` (only without `JWT_SECRET`), the Firebase files (only when their `FIREBASE_*` variable is
  unset), the snapshot folders (only once the database is in `private/`; an empty private one is removed first), and
  leftovers (`backup-*.db`, companions with no database). A symbolic link is never moved. `private/` always wins: a
  top-level copy is moved into `private/legacy-<date>-<time>/` as a unit (the `.db` first, then its companions and its
  snapshot folders into the same folder; an orphaned companion joins the newest such folder whose database lacks it),
  never deleted or merged. Exit codes 0 / 10 (something left at the top level) / 11 (something set aside) become one
  `[entrypoint] private layout:` line; no exit code stops the container. Two containers on one data directory are not
  supported.
- **The entrypoint's preflight** (guarded under `set -e`): creates `private/`, gives it to `PUID:PGID` only when it is
  not theirs, chmods it `700` every start, and re-owns by name the top-level items the move takes when one has the
  wrong owner (never the clip tree, #567; skipped when the full walk ran). The ownership sentinels and the modes line
  cover both layouts.
- **About and the diagnostics bundle** add `dataLayout` (as opened) and `layoutConflict` (any `private/legacy-*`, or
  two databases). Tests: `data-paths.test.js`, `migrate-private-layout.test.js` (real better-sqlite3, temp dirs),
  `console-scripts-layout.test.js`, `entrypoint-private-layout.test.js` (stubs, also on BusyBox) and
  `entrypoint-private-layout-real.test.js`; the real-image upgrade from the last release, the rollback and the
  two-copies case are `e2e/private-layout.sh` (the `private-layout` job in `e2e.yml`).

### Media isolation: the layout and the fence (#553 phases 2b and 4; on by default)

**State today.** Isolation is **asked for at every start** (since phase 4) unless `NIGHTLIGHT_MEDIA_ISOLATION` is `0`,
`off` or `false` (any capitals); it is read only by `entrypoint.sh`. Asking is not getting: the entrypoint, as root,
dry-runs the chain and, if anything fails (PUID 0, PUID/PGID 1700, a leftover at the top level, a missing capability, a
share that ignores `chmod`, rootless Docker), starts the old way with `MEDIA_ISOLATION=off` and one warning. When it
passes, ffmpeg, ffprobe and MediaMTX run as uid:gid 1700:1700 through `media-exec.sh`, and `MEDIA_ISOLATION=on`. The
statements elsewhere on this page that the children run as the same user describe the OFF state. Going from ON back to
OFF re-owns the media-written files once (#871). User-facing summary: [operations.md](operations.md#media-isolation).

**Roles of the capabilities with isolation on.** The app keeps `CAP_SETUID` and `CAP_SETGID` (to start each child as the
media user through `setpriv`) and `CAP_KILL` (to signal children that are now another uid), as ambient capabilities.
`CHOWN`, `DAC_OVERRIDE` and `FOWNER` stay root's, for the start-up script only. Every child gets none, and
`no-new-privileges` is set on the app and on every child; the bounding set is never trimmed (that needs `CAP_SETPCAP`,
which the six-capability hardening does not grant).

**What it does not stop (state these plainly wherever isolation is described):**

- **The app is not confined.** It holds `SETUID`/`SETGID`/`KILL`, so a compromised app can become uid 0 inside the
  container, and, if the data share is not mounted `nosuid`, create setuid files there. The target is the
  camera-facing programs, not the app.
- **One uid for all media processes.** A taken-over ffmpeg can signal or `ptrace` the others (MediaMTX, other
  cameras' ffmpeg); there is no per-camera separation.
- **MediaMTX's API on `127.0.0.2:9997` and its RTSP port `127.0.0.2:8554` have no password.** A taken-over media process
  can add, change or remove stream paths and read or publish a camera's stream. It cannot learn a camera's address or
  password from them: MediaMTX is never given one (every path is registered as publisher-only and FFmpeg pulls the
  camera itself; `backend/test/mediamtx-never-given-credentials.test.js` pins that, and it was read back from a real
  MediaMTX). A password on the API would not close this while the media programs share one user, because a process of
  that user can already signal or `ptrace` MediaMTX, and MediaMTX needs the check material in a file it can read.
- **Camera passwords are on ffmpeg's command line** (`/proc/<pid>/cmdline`), readable by anything in the container, and
  they are in that ffmpeg's memory. Whether another media process can read that memory depends on the host kernel: with
  Yama's `ptrace_scope` at 1 or higher (the default on many Linux distributions) it cannot (measured: `/proc/<pid>/mem`
  of a sibling answered `EACCES`), so only the command line leaks; on a kernel without Yama, such as Unraid's
  (`/proc/sys/kernel/yama/ptrace_scope` does not exist there), the kernel rules for processes of one user allow the read
  (not tried on that host). So moving the password off the command line (#883: FFmpeg can take its input from a list on
  stdin, tried) would not close the exposure on such a host, and is not done. The real fix would be a separate user for
  each camera's ffmpeg, a large change that is not planned.
- **Some hosts cannot do it** (rootless Docker/Podman, SMB/ACL shares that ignore `chmod`, NFS `root_squash`, PUID/PGID
  1700, missing capabilities) and run with isolation off and a warning.
- **The camera VLAN advice stands**: isolation limits what a bad stream can reach; it does not make an exposed camera safe.

**The rule:** a folder the app writes into is never one the media user can write into, and the media user can never rename
a folder the app trusts. `src/lib/mediaLayout.js` makes the folders (`ensureClipsFolder`, lazily, by the code that needs
them, each with an `fchmod`/`fchown` on a descriptor opened `O_NOFOLLOW|O_DIRECTORY`, because existing folders are `0700`):

| Kind | Where | Owner:group, mode |
| --- | --- | --- |
| traverse | `CLIPS_DIR`, `.ring`, `timelapse`, `.concat`, `.timelapse-frames` and the folders below the last two | app:media, `0750` |
| leaf (the only media-writable places) | `.ring/<camera>`, `<camera>`, `timelapse/<child>` | app:media, `1770` (sticky) |
| input files | concat lists, timelapse frames (`writeInputFile`, `O_EXCL`, group set on the descriptor before any content) | app:media, `0640` |
| app-only | `CLIPS_DIR/.app` (the writability probe), `private/` | app, `0700` |

No setgid bit anywhere (the Unraid kernel drops it without `CAP_FSETID`, measured; the share does not inherit a group
either): the media process has group 1700 as its primary group, so its files get it without inheritance, and the app sets
the group of everything it makes. The sticky bit stops the media user deleting or replacing the app's files in a leaf; a leaf is
app-owned so the app can always remove what is in it. Files that existed before stay app-owned `0600`.

**Every read, serve and delete of a media-written file goes through `src/lib/mediaFiles.js`.** It opens with
`O_NOFOLLOW|O_NONBLOCK`, `fstat`s the descriptor and requires a regular file with `nlink === 1` (hard-link defence:
`fs.protected_hardlinks` is 0 on the owner's host, measured), and checks that the real path of the file's parent is the
expected folder. `serveMediaFile` serves from that descriptor (Range, 206/416, 304, HEAD, ETag/Last-Modified as
`res.sendFile` did; the tests compare the two request by request), never reopening by path. `unlinkMediaFile` is a flat
`unlink`; `removeLeafDir` sweeps a leaf one name at a time and never recurses; `safeSegmentNames` accepts only
`seg-YYYYMMDD-HHMMSS.mkv`, because a segment list becomes a concat list read with `-safe 0` where a newline in a name
adds directives. `statMediaFile` is an `lstat`, so a link's target is never counted. `test/media-files-fence.test.js` reads the
source and fails if a `sendFile`/`download` or a path-based read, stat or delete appears in a file that handles the clips
folder without a `fence-ok`/`app-only` comment saying why.

**What the entrypoint adds (ON path only; the OFF path is the old one):** it refuses isolation while the database, a backup,
a snapshot folder, `.jwt_secret` (unless `JWT_SECRET`) or a Firebase file (unless named by its env var) is still at the
top level; sets the data directory to group 1700 / `0710` and the clips folder (and the folders above it inside the data
directory; only the top of an external mount, never a walk, #567) to `0750`, refusing a folder another uid owns; confines
the tighten walk to `private/` and the top-level files while isolation is asked for (and runs the full walk after all if
it ends off); and runs the dry run, folders included, in the BACKGROUND with a 30 s deadline (`BusyBox timeout` around
`$(...)` cannot stop a probe stuck on a stalled mount). `media-probe.sh` is the probe: it builds a probe folder with
every kind of folder above in each real mount and lets the media user try to misuse each.

Tests: `media-files.test.js`, `media-layout.test.js`, `media-files-fence.test.js`, `entrypoint-media-isolation.test.js`
(stubs, also on BusyBox), `entrypoint-media-isolation-real.test.js` (root, real `setpriv`, wrong layouts the probe must
refuse), the shell mutants in `scripts/entrypoint-umask.mutants.sh`, and `e2e/media-isolation.sh` (the image, as uid 1700).
Not covered: a real timelapse assembly (needs a child, a sleep window and a night of frames).

## Frontend structure (`frontend/src/`)

React + react-router, no Redux/state library — three context providers (`AuthContext`,
`SettingsContext`, `CamerasContext` in `lib/`) cover global state. `LiveMonitor.jsx` is the
main dashboard; `pages/` holds the four management screens (Children, Cameras, Account,
Settings). The Settings **hub itself is reachable by caregivers** — its route carries no admin
guard (`App.jsx`) — but it's role-aware internally: admin-only rows are hidden for a caregiver,
and every Settings *sub*-route (general, camera-recording, camera, recording, mqtt, push providers, users, logs,
clips) is individually `AdminProtected`. `lib/api.js` is a thin fetch wrapper that attaches the
JWT and redirects to `#/login` on a 401. Every request also carries a timeout (30 s by default, so a
stalled connection fails with a "took too long to respond" error instead of hanging); a call the server
is allowed to run long (camera probes and saves, recomputing a night, photo uploads, stopping a recording, diagnostics, the clip list and bulk delete) passes
`{ timeoutMs: SLOW_REQUEST_TIMEOUT_MS }` (90 s) as its last argument.

**What is in the first download, and what is fetched later (#386).** The entry chunk used to carry every
screen plus hls.js (about 560 kB of its 1,098 kB). Screens are now split by route with `lazyPage()`
(`lib/lazyPage.jsx`), and hls.js is imported only when `HlsPlayer` actually needs it:

| | Loaded with the first page | Fetched on first use |
|---|---|---|
| Screens | Sign-in, the live monitor, the nav bar, the Children, Cameras, Settings hub and Account roots, "Page not found" | Child detail, sleep detail, night review, child settings, camera settings, detection settings, every Settings sub-page, clips, About |
| hls.js | Never | Only by a camera in **Compatibility (HLS)** mode on a browser without native HLS. The default WebRTC view and Safari/iOS (native HLS) never download it |
| pdf-lib | Never | Only by the first press of **Download PDF** on the weekly and monthly report page (`lib/reportPdf.js`, a dynamic `import()`). It writes the PDF in the browser; nothing is sent to the server (the one request is a same-origin `fetch` of `/icons/icon-512.png` for the logo, allowed by `default-src 'self'`; if it fails the PDF is made without it), and it needs no `unsafe-eval`, so the CSP is unchanged |

While a screen's chunk loads, its slot shows "Loading…" with the nav bar and live monitor still on screen. If the
fetch fails (the phone is offline), the slot shows "Couldn't load this screen" with a **Reload** button that
reloads the page; it does not blank the page. It reloads rather than importing again because a browser remembers a
module URL that failed once for the life of the page, so a second import replays the first failure. Only
chunk-fetch failures (recognised by the browsers' "failed to fetch dynamically imported module" messages) are caught
there: a screen whose code loads but throws when it starts, and any other render error
still reach the app-level crash page. A Compatibility (HLS) tile whose hls.js fetch fails shows the same kind of
message with a **Reload** button and stops retrying on its own, for the same reason. If the chunk is an old one that
a new deploy has replaced, the reload is what fixes it too (the app also reloads itself after being backgrounded for
15 s).

**Unsaved form edits survive the background reload (#377).** `App.jsx` reloads the page after 15 s in the
background to repair stale media connections, and that empties React state. The child form, the camera form
Settings → Camera and recording → Recording, Settings → General, Settings → Integrations → MQTT, the Gotify, ntfy and Pushover pages and the caregiver form therefore store what is different from the saved values in `sessionStorage`
(`lib/formDraft.js`, kept in step by `lib/useFormDraft.js`) and restore it on mount. Rules that must hold:
**no secret is ever written** (each form passes an allow-list of fields, credential-named keys are dropped
even if allowed, a value that is a URL with credentials in it is dropped whatever its key, and a camera
password is lost on reload by design); a draft is **per signed-in user**, expires
after 6 hours, and is removed by a successful save, an explicit discard, removing the thing, and sign-out
(an expired sign-in keeps it, so signing back in resumes). "Unsaved" is always derived (form versus last
saved), never a flag set by `onChange`. Forms with an explicit Save show `components/UnsavedNotice.jsx`.
The forms not yet covered are listed in `docs/design-language.md` (§6, Forms with a Save button).

## Languages (#1282, groundwork only)

`backend/src/lib/languages.js`, `frontend/src/lib/i18n.js` and `frontend/src/lib/I18nContext.jsx`: phases 0 to 1b of the
translation work (`planning/translations-scope.md`). **Nothing on screen changes yet**: only English is listed, so the two
pickers stay hidden and every screen shows English. What exists is the list of languages, the rule that reads a language
value, two settings and the API fields that carry them, a provider that picks the language and loads its words, and
`t()` on the navigation bar, the Settings menu and the screens before sign-in (sign-in, first-run, the invite page, "can't
reach the server"). The guide for translators is [translating.md](translating.md).

**The registry.** `backend/src/locales/languages.json` and `frontend/src/locales/languages.json`, one entry per language:
`code`, `name` (in its own language), `status` (`complete` or `partial`), `dir` (`ltr` or `rtl`), `pdf` (boolean) and
`maintainer`. Two copies because the image ships only `backend/src` and the built frontend, so neither side can read the
other's. `backend/test/language-registry.test.js` fails unless they are deeply equal, every code is canonical and unique,
English is listed and `complete`, and every listed language has `frontend/src/locales/<code>.json`. Phase 0 lists English
only; French arrives with its word file.

**The rule** (`knownLanguage`, the same in both files; `frontend/test/i18n.test.js` runs both copies on one table of
inputs): a string only, trimmed, at most 64 characters, canonicalised with `Intl.getCanonicalLocales` (a malformed tag is
unknown, never an error), then an exact registry match, then one subtag fewer at a time, so `fr-CA` finds `fr` and a
listed `fr-CA` would win. It runs on every write (anything else is refused) and on every read (anything else falls
through to the next step), so a column or a device can never make the app use a code it has no words for.

| | A person's language (`users.language`) | The household language (`settings.language`) |
|---|---|---|
| Column | `TEXT`, nullable, no default | `TEXT NOT NULL DEFAULT 'en'` |
| Default | `null`: not chosen, so the person follows the household | `en` |
| Values | a registry code, or `null` | a registry code (it cannot be cleared) |
| Written by | the person, `PUT /api/auth/me` `{ language }`: absent keeps it, `null` or `''` clears it, a code is stored as the registry's own spelling (`en-GB` stores `en`); anything else, a non-string included, is `400 { "error": "That language is not available", "code": "settings.language_unavailable" }` and nothing in the request is saved. No route sets another person's language | an admin, `PUT /api/settings` `{ language }`: absent keeps it, a code is stored as the registry's spelling; anything else (`null` and `''` too) is the same `400` and nothing is saved |
| Read by | every user object (`/me`, `/login`, `/login/mfa`, the invite redeem, the Users list, a TV's `/me`) as `language`; `null` when unset **or not in the registry** | `GET /api/settings`, to anyone, signed in or not (it is in `PUBLIC_FIELDS`, for the signed-out screens), and the diagnostics bundle, as `language`; `en` when the stored value is not in the registry |

The order the screens use (`resolveLanguage` in `lib/i18n.js`, read by the provider in `lib/I18nContext.jsx`): signed in, the person's language, then the
household's, then English; signed out, this device's last choice (`localStorage` key `nightlight_language`, checked on
every read), then the browser's languages in order, then the household's, then English. A language is never inferred from
a timezone or a country. The server's `resolveLanguage` (person, household, English) is for the per-recipient alert text of
a later phase; nothing calls it yet.

**The word files.** `frontend/src/locales/<code>.json`, flat keys. English (`en.json`) is bundled;
every other file is a lazy chunk from `import.meta.glob`, a map fixed at build time, and `loadMessages` looks a code up in
it only after the registry has accepted it, so no path is ever built from input. A missing phrase, an empty one or a
missing plural category falls back to English, and a key in no file shows as the key itself.

**Upgrade and downgrade.** Additive: existing accounts get `NULL` (not chosen) and the household reads `en`, which is what
every install already shows. An older build ignores both columns and an older client ignores both fields. Demo mode
blocks `PUT /api/auth/me` (an unlisted mutation), and the demo reseed sets the household language back to `en`. Tests:
`language-registry.test.js`, `language-setting.test.js` (the routes, hostile stored values, the migration) and
`frontend/test/i18n.test.js`.

## CSP is enforced — keep it that way

`backend/src/index.js` serves an **enforcing** Content-Security-Policy via helmet (it was
deliberately disabled until 2026-08-24, when it was rolled out report-only across every feature
first, then switched to enforcing). The policy, and every other option index.js passes to helmet,
is built by `backend/src/lib/cspDirectives.js` (#562): index.js cannot be imported by a test, so the
policy lives where `csp-directives.test.js` can serve it and read the header back. The directives
are tuned to this app and the reasoning is in the comment at the top of that file — read it before
changing anything there. Two things that bite: hls.js needs `worker-src blob:` + `media-src blob:`,
and WebRTC's STUN servers are gated by `connect-src`, one entry per server in the `STUN_SERVERS` setting
(`lib/stunServers.js`, #558: the same parse also feeds MediaMTX's config and `GET /api/about` for the browser). Never add `unsafe-inline`/`unsafe-eval` to
`script-src`; theming is safe because it uses CSSOM `setProperty`, which CSP doesn't police.
Violations are logged to the container log via `POST /api/csp-report` (at most 10 a minute), so
check there if a new dependency breaks.

**Cloudflare Web Analytics is opt-in** (#562). Until then `script-src` and `connect-src` allowed
Cloudflare's beacon origins on every install; now they are added only when the operator turns it on:

| `CLOUDFLARE_ANALYTICS` | Allows Cloudflare's Web Analytics beacon (`script-src https://static.cloudflareinsights.com`, `connect-src https://cloudflareinsights.com`). |
|---|---|
| Default | Off: blank or unset. The policy is the one above with neither origin. |
| On | `1`, `true`, `yes` or `on`, trimmed and in any case. The header is then exactly what every install served before #562, and one `[http]` line at start says so. |
| Off | Blank, `0`, `false`, `no`, `off`. |
| Anything else | Off, with one warning in the log at start (a typo fails closed: the beacon stays blocked). |

With it off, a site served through Cloudflare's proxy with Web Analytics on still has the beacon
`<script>` injected into every page by Cloudflare; the browser refuses it, and each refusal arrives
as a `[csp-report]` log line (at most 10 a minute). Either set the variable, or, if the analytics are not wanted, turn off
Web Analytics' automatic setup (the injection) for that site in the Cloudflare dashboard. Not checked
against a real Cloudflare-fronted install.
