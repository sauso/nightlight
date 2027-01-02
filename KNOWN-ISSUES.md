# Known issues

Quirks that are understood and diagnosed, so nobody has to reverse-engineer them from
the logs twice. Each entry says what you'll see, why it happens, and what (if anything)
to do about it. Confirmed bugs with a fix pending live at the bottom.

> Reminder: Nightlight is **not a safety device** (see the README). None of the
> behaviours below should ever be relied on for safety-critical monitoring.

## A camera is offline on one phone but fine everywhere else

**What you see:** Open the app after it's been backgrounded/asleep and one camera tile
sits disconnected for more than a few seconds and won't recover on its own. Other
devices show the same camera streaming fine.

**Why:** The live video is WebRTC. A peer connection can get "wedged" when the phone
sleeps, changes networks, or hands off between Wi-Fi and cellular — the connection is
dead but the browser doesn't always tear it down and re-negotiate automatically. The
server and camera are healthy; only that one client's connection is stuck.

**What to do:** **Pull down** on the camera dashboard to reconnect — this works in the
browser *and* in the mobile apps, and rebuilds the stream connections without a full app
restart. (Closing and reopening the app also works, but you shouldn't need to.)

**Telling this apart from a real outage:** If a camera is genuinely down, *every* device
sees it offline, and the **Camera history** panel (Settings → admin) records an
`offline` event. A wedged-client problem shows nothing in that history because, from the
server's point of view, nothing happened. A planned self-healing reconnect on the client
is on the backlog but deliberately not built yet — it's easy to get wrong (false
reconnects, reconnect storms, dropping background audio mid-renegotiation) for a problem
a manual restart already fixes.

## A camera drops out for a few seconds and comes back on its own

**What you see:** A brief blip — a camera goes unready for a few seconds, then recovers
without anyone doing anything. In **Camera history** it shows as a `restart` (often
"corrupt timestamp" or "stream ended"), sometimes with no visible interruption at all.

**Why:** Some IP cameras occasionally glitch their RTSP feed — a corrupted timestamp
(non-monotonic DTS) or a dropped connection (RTSP "end of file"). This is the **camera's
firmware**, not Nightlight. FFmpeg detects the bad stream and Nightlight restarts that
camera's transcoder, which is the few-second blip. The "corrupt timestamp" restart needs a real jump (more than 480000 ticks of the stream's clock, about 10 seconds for 48 kHz audio): the small timing jitter FFmpeg reports in the first seconds of a connection, which a camera on Wi-Fi shows often, no longer restarts anything.

**What to do:** Nothing — it's self-healing by design. If one specific camera does this
constantly, it's worth power-cycling that camera or checking its firmware; the app can
recover from it but can't stop the camera from doing it.

## A camera stays unready for ~30 seconds before recovering

**What you see:** A longer outage — up to about half a minute — before a camera comes
back, shown in **Camera history** as a `restart` with reason "watchdog".

**Why:** Beyond FFmpeg's own error handling, a watchdog independently checks whether each
camera is actually delivering frames and force-restarts one that's been stuck "not ready"
for over 30 seconds. The 30s threshold is deliberate: too aggressive and it would restart
cameras on momentary blips that would have self-healed faster on their own. So the
worst-case automatic recovery for a truly stuck stream is roughly 30s + a few seconds to
reconnect.

**What to do:** Nothing. If you don't want to wait out the ~30s, restarting the stream
(reopen the app, or toggle the camera's Low latency/Compatibility switch) forces it
sooner.

## Background listening on iOS requires Low latency (Compatibility isn't supported there)

**What you see:** On iPhone/iPad, the **Background** listening option is only offered for a camera
in **Low latency** mode. If a camera is set to **Compatibility**, it can't be put into Background
mode on iOS — switch it to Low latency to listen with the screen off. (On Android both modes still
do background audio.)

**Why:** This was tried and deliberately removed. Low latency's audio is WebRTC, which iOS does *not*
treat as a system media item, so Nightlight fully owns the lock screen there — the correct camera
name, the artwork, Pause/Play, and "Multiple Cameras" all work. Compatibility is HLS, and on iOS an
HLS stream *is* a native media item that iOS runs its own lock-screen session for. That session
ignored the name/artwork we set (falling back to the app name), didn't reliably route the
lock-screen Pause to our code (so pausing one camera left the others playing), and got confused with
several cameras or when switching modes. We shipped it briefly (0.6.2) and it was inconsistent enough
to cause more problems than it solved, so background audio on iOS is now Low-latency-only. There is
no reliable way to control an iOS native-HLS lock-screen session from the web layer, which is why we
don't support it rather than ship something flaky.

**What to do:** Use **Low latency** for any camera you want to listen to in the background on iOS.
Compatibility is still available for live viewing; it just can't run in the background there. Android
is unaffected — its foreground background-listening service keeps the process alive, so both modes
sustain background audio.

## Non-monotonic DTS spam in the logs

**What you see:** `docker logs` filling with `Non-monotonic DTS; previous: … current: …`
lines for a camera.

**Why:** Same camera-firmware timestamp glitch as above, at its most minor — FFmpeg is
correcting the timestamps in place and the stream keeps working. It's noisy but harmless.

**What to do:** Ignore it. It's log noise, not an error. (Docker's log rotation, set up in
the README, keeps it from filling the disk.)

## A camera set to AAC audio has no sound, or won't play in Compatibility mode

**What you see:** On a camera configured to stream **AAC** audio, Compatibility (HLS) mode may not play
at all, Low latency may have no sound, and the camera can flap (repeated ~30s "watchdog" restarts).
This shows up on open-firmware cameras (**Thingino / sonoff-hack**) where you can pick the audio codec.

**Why:** Two things. (1) Some camera firmwares advertise AAC but don't actually deliver it under a
sustained pull — they send no audio packets and unstable video, which stalls the stream into the
watchdog loop. (2) Nightlight emits two audio tracks (one for WebRTC/Low-latency, one for HLS); when
the source is *already* AAC, both tracks are AAC and MediaMTX's HLS muxer rejects more than one audio
track (`the MPEG-TS variant of HLS supports a single audio track only`). Nightlight now handles (2)
automatically — for an AAC source it builds the Low-latency track as G711 so HLS gets a single valid
track — but it can't fix (1), a camera that simply won't stream AAC.

**What to do:** **If the camera supports it, set its audio codec to G711 (a-law / "G711A").** G711 is
Nightlight's native path: it streams reliably and gives sound in both Low latency and Compatibility.
This is how the Sonoff/Thingino cameras are happiest — flip AAC → G711A in the camera's web UI.

## A `[guard:…]` error in the log, and Nightlight keeps running

**What you see:** a line like
`[guard:camera-watchdog:Nursery] background task failed (continuing): TypeError: fetch failed …`,
followed by the app carrying on normally.

**Why:** background jobs — the 15-second camera watchdog, the 30-second audio check, the 5-minute
reconcile, the timelapse sampler — are wrapped so that a failure in one of them is reported and
skipped instead of taking the whole app down. The commonest cause is the streaming server (MediaMTX)
being briefly unavailable, which is also exactly what makes a camera look unready in the first place,
so the two tend to appear together. In both watchdogs each camera's check runs independently (up to
four cameras at once), and a camera's main stream and its Low-quality sub-stream are checked
separately, so one camera's failure or stall doesn't hold up the others, nor one stream the other.
A check whose previous run is still going when the next tick comes round is skipped, not queued
behind it. With more than four cameras, if four checks are stuck at once the rest wait for one of
them to finish, which every check does within a bounded time. A check that has been running for over
two minutes is reported as `[guard:camera-watchdog:stale:<name>]` (or `camera-watchdog:sub:stale:`,
`audio-watchdog:stale:`), which shouldn't happen and is worth reading if it does.

**What to do:** if it appears once or twice around a camera restart, ignore it — the next tick
(15-30 seconds later) retries on its own. If the *same* guard line repeats steadily for many minutes,
something is genuinely stuck: check the log above it for what that camera or the streaming server was
doing, and restart the container if cameras are not recovering.

> Nightlight deliberately keeps running after an unexpected error rather than exiting, because it is
> normally left unattended overnight — a monitor that is degraded is more useful at 3am than one that
> has quit. The trade-off is that these lines are worth reading rather than assuming the app is fine
> just because it is still up.

## Cameras show connecting/offline and the log has `[guard:mediamtx-api]` lines

**What you see:** camera tiles go to "connecting" and then "offline", and the log shows a line like
`[guard:mediamtx-api] background task failed (continuing): MediamtxTimeoutError: MediaMTX API did not
answer GET /v3/paths/get/cam_… within 5s`, about once a minute however many cameras are affected.
There is **no** camera restart and **nothing** in Camera history for the first few minutes. If you turned
on camera-offline alerts, you still get the "No video from … for N+ minutes" notification after N minutes.
If the streaming server stays silent, Nightlight restarts it itself (below).

**Why:** Nightlight asks the streaming server (MediaMTX) whether each camera is delivering video
through MediaMTX's local API, and every one of those requests has a fixed **5-second** deadline. It
isn't configurable: in the published image MediaMTX runs inside the same container and answers in
milliseconds, so 5 seconds without an answer means it is stuck, not slow. When it doesn't answer,
Nightlight treats the camera's state as **unknown**, and the two automatic behaviours treat unknown
differently on purpose:

| | Needs | While the API isn't answering |
|---|---|---|
| Watchdog restart | 30s of *confirmed* not-ready (audio: 2 *confirmed* stalls in a row) | No restart, no history event. The unknown also resets the 30s, so a restart needs 30 fresh seconds of confirmed not-ready once it answers again. |
| Camera-offline notification | N minutes from the first check that couldn't *confirm* the camera was up (only a confirmed "up" stops the clock) | An unanswered check counts as one that couldn't confirm it, so the clock starts or keeps running and the notification fires as usual. |

Restarting a camera can't fix a streaming server that isn't answering, and might drop a stream that
was actually fine. A parent still needs to hear that video has stopped, though. For the same reason,
while the API isn't answering Nightlight **won't rewrite MediaMTX's path configuration**. The
5-minute reconcile skips the write and asks again next time, because a write reloads the path and
could disconnect a stream that was still working.

**What to do:** check the streaming server from inside the container (the same check as in the
the [troubleshooting guide](docs/troubleshooting.md)):
```bash
docker exec nightlight wget -qO- http://127.0.0.2:9997/v3/paths/list
```
If that hangs too, MediaMTX is wedged. Since issue #479 Nightlight restarts it for you: every 30 seconds
it asks MediaMTX's API one question, and when **nothing** has answered for **3 minutes in a row** it stops
the MediaMTX process and starts a fresh one, the same as after a crash. All your cameras drop together and
come back by themselves, usually within a minute or so (not measured; the stream paths are re-created a few
seconds after the new MediaMTX starts, without waiting for the 5-minute check). The log says `[mediamtx] API unanswered for N min: restarting the MediaMTX process`, and each camera
that was on gets a **restart** row in Camera history reading "Video server (MediaMTX) restarted". If it
stays silent after a restart, the next one waits **6 minutes**, then 12, 24 and 30, and the wait goes back
to 3 minutes only after the API has answered for 5 minutes straight. You can still restart the container
yourself at any time.

- **A timeout alone never restarts anything.** Only the API staying silent for 3 minutes does (the check is one
  request for the list of streams, so a fault that leaves that request answering is not detected); a MediaMTX
  that is slow but answers inside the 5-second limit is never restarted, and neither is one that refuses
  connections (that is a crash, which was already restarted).
- **The 3 minutes, the 30 seconds and the backoff are unmeasured guesses.** No wedge has been seen in
  production, so there was nothing to calibrate on. A busy host where MediaMTX takes more than 5 seconds to
  answer every call for 3 minutes would be restarted too.
- **A restart interrupts everything MediaMTX carries**, including a recording being cut from its streams. It
  only happens when the API has been silent for minutes, when those streams were already not working.
- **Only a MediaMTX on the same machine is watched.** If `MEDIAMTX_API` points at another host, Nightlight
  does not restart its own MediaMTX because of a silent remote one.

If the check above answers, the stall was temporary: everything recovers on its own at the next check, and
nothing needs restarting.

## Video comes back before Record does, after a restart

**What you see:** a camera's picture returns a minute or so after a restart or a glitch, but pressing
**Record** still says *"This camera isn't buffering yet — it may be offline."* for a few minutes more.

**Why:** two different mechanisms heal them. The live stream is watched every 15 seconds and restarted
quickly; the recording buffer is restored by a housekeeping pass that runs every 5 minutes. So there is
a window where the picture is healthy and there is nothing yet to cut a clip from. Measured on a test
container: picture back after ~60 seconds, recording available on the next 5-minute pass.

**What to do:** wait for the next few minutes and try again. Nothing is wrong, and no action is needed.

---

## An interrupted recording shows as failed rather than disappearing

**What you see:** an entry reading *Couldn't be saved* in the Recordings card, for a recording that was
in progress when Nightlight restarted (a deploy, a reboot, a power cut).

**Why:** a clip is assembled from the buffer *after* you press stop, and a restart during that step
loses it. Nightlight now marks such a recording as failed when it next starts, rather than leaving it
stuck half-finished forever. It tries to finish the clip first, but only for up to 20 seconds — a fixed
limit that allowing your container longer to stop does **not** extend — so a long recording may still
be lost. (Versions before this fix waited only 6 seconds, shorter than assembling a clip usually takes on a
NAS, so a recording in progress at a stop was often lost.)

**What to do:** re-record if you still need it, then tap the entry and choose **Remove** to clear it —
recordings have no automatic retention, so it stays until you do. *(Older versions hid these
entirely: the recording simply never appeared, with nothing explaining why. If you are on an older
version, a recording that vanished after a restart was almost certainly this.)*

⚠️ **Check your container actually grants that time**, especially on an install created before this
was added. Nightlight needs a few seconds to stop cleanly and it declares that as `--stop-timeout 30` /
`stop_grace_period: 30s`; **Docker's own default is not a reliable substitute** — recent versions
document none, and it has been measured killing the container after about 4 seconds — enough to lose
the recording it was in the middle of saving. Verify with `docker inspect -f '{{.Config.StopTimeout}}' nightlight`:
`30` is right; `<nil>` means nothing is set and Docker will decide for you. See
[Quick start](README.md#quick-start) for where to add it.

---

## The `[obs]` line: what the motion and sound detectors actually observed

**What you see:** every 15 minutes, one line per camera and detector (motion, sound), for example

```
[obs] "Nursery Cam" motion gen=3 path=cam_…-sub samples=4500 real=4497 fpsClone=1 cfrDup=0 cfrDrop=0 runsCapped=0 unknown=2 ambiguous=0 reordered=0 gaps=0/0.0s restarts=1/64.2s cover=99.9%/99.9% age p50/p99=335/378ms compressed=0 clamps=0 uncertain=0 wallSteps=0 side=ok warn=0 late=0
[obs] "Nursery Cam" sound gen=2 path=cam_… samples=4500 observed=4500 silent=0 unknown=0 gaps=0/0.0s delayed=1 restarts=0/0.0s cover=99.9%/99.9% age p50/p99=210/260ms compressed=0 clamps=0 uncertain=0 wallSteps=0 side=ok warn=0 late=0
```

and, occasionally, `[obs] … WALL-STEP +900ms (host clock stepped; not a gap)` or
`[obs] … side-channel unavailable (no tap records) …`, or, on a sound detector, a warning (once per camera
per 15-minute period at most) such as `[obs] "Nursery Cam" sound gen=2 timestamp sequence broke (a record
failed to parse): the rest of this ffmpeg run's windows are reported UNKNOWN. This is the timestamp
measurement only; …` (see "A sound line that reads `side=unavailable` does not, by itself, mean the sampler is dead", below).

**Why:** the detectors read a tiny copy of each camera's stream and judge movement and noise from it.
That copy is not a perfect record of time: when a camera stalls, ffmpeg repeats the last picture to keep
five frames a second going, and Node can receive a burst of samples late. Since issue #373, each detector
also reads ffmpeg's own per-frame timestamps and works out, for every sample, how it was produced and
when it was really observed. **One thing uses it so far:** since issue #493, a motion frame it *proves*
was a repeat is left out of the sleep timeline's per-minute frame count and average movement (see the next
section). Motion and sound decisions, alerts, bed transitions, the sleep numbers and every stored peak are
exactly as before. Later changes (listed in the roadmap) will each switch one more feature over to it, with
their own before/after comparison.

| Field | Meaning |
|---|---|
| `gen` / `path` | The detector's current ffmpeg run (a counter that only goes up while the app runs) and the stream it reads (`-sub` = the low-resolution stream). |
| `samples` | Motion frames or sound windows (0.2 s each) finalised in the last 15 minutes. |
| `real` | Motion: a genuinely new picture from the camera. |
| `fpsClone` | Motion: ffmpeg repeated an older picture because nothing new arrived in time (a camera stall). These still reach the motion detector, which sees them as "no movement". Since #493 they are left out of the stored per-minute frame count and averages (next section). |
| `cfrDup` / `cfrDrop` | Motion: a picture the output stage wrote twice / skipped. Inside a run of identical pictures only the net count is known. Nothing is counted across a lost timestamp line, or for a run counted in `runsCapped`: there the true count is unknown. |
| `runsCapped` | Motion: runs of identical pictures closed early because more than 64 were open at once, which only happens while pictures are not being matched to their timestamp lines. Their duplicates/drops are left out of `cfrDup`/`cfrDrop` rather than guessed. Normally 0. |
| `observed` / `silent` | Sound: windows placed on the audio's own clock; `silent` of them were digital silence (sampled, but with no loudness to analyse). Since issue #453 those windows are still recorded in the per-minute sound history, as quiet (0 over ambient): see "A muted or digitally silent microphone is recorded as a quiet room". Do not compare `silent` with a minute's sound-window count: `silent` counts windows the audio clock could place in the 15-minute period (it is 0 whenever that clock is unavailable), the history counts every window by the minute it arrived in. |
| `unknown` | Samples the evidence cannot place. This is a normal answer, not an error: it means a timestamp record was lost, the stream ended, or the order is in doubt. A lost timestamp line right before or after a run of identical pictures makes the whole run `unknown`: which picture is which can no longer be told. |
| `ambiguous` / `reordered` | The two commonest reasons for `unknown` on motion: a run of distinct frames that scaled to the same picture (about 1 in 9,000 measured), and input timestamps that went backwards. |
| `gaps` | Count / total time of real gaps in what arrived: motion input more than 0.4 s apart (more at a slow frame rate), sound that stayed more than 0.5 s behind its own clock for over a second. A sound gap cannot tell lost audio from audio held back and never caught up, so it is reported as a gap in *observation*, never as "audio lost". |
| `delayed` | Sound: a clump that fell behind by more than 0.25 s and then caught up. Shows how close this camera's network comes to the gap threshold. |
| `restarts` | Count / time between one ffmpeg run's last sample and the next run's first. The cameras here reboot daily, which reads as one ~64 s restart. |
| `cover` | Sampler / analysis coverage of the period: how much of the time was actually observed / actually analysed. |
| `age p50/p99` | How long after being observed a sample reached the detector. About 330 ms is normal for motion (ffmpeg holds each frame until the next arrives). |
| `compressed` / `clamps` / `uncertain` | Timestamps that had to be squeezed to stay in order: after a backlog longer than an hour, after an out-of-order stamp, or after the host clock went backwards. A non-zero `clamps` is worth reporting. |
| `wallSteps` | Times the host clock jumped (NTP). Logged as `WALL-STEP`, never as a gap. UTC for a sample never goes backwards within one run. |
| `side` | Whether the timestamp evidence could place **any** sample in **this** 15-minute period. It is judged afresh every period, so it goes back to `ok` as soon as samples are placed again. `ok`: at least one sample was placed. `unavailable`: every sample was `unknown`. That happens when ffmpeg's timestamp lines stopped arriving or parsing (for example after an ffmpeg upgrade changes their format), or arrive but cannot be used (for example without the line that gives their time base). It also happens on sound once one timestamp line is truly lost (since issue #573 a *torn* sound timestamp line, one with another message glued onto its unused tail, is recovered and no longer does this), because every later window of that ffmpeg run is `unknown`, and on motion when every picture was identical, as from a frozen camera (then `ambiguous` equals `unknown`). `pending`: no sample was finalised this period (`samples=0`), so there is nothing to judge. A *partial* loss leaves `side=ok` and shows in `unknown`. When a run's timestamp lines are unusable from its very start, a one-off `side-channel unavailable` line also says which of the first two causes it is. A failure later in a run shows only here. Detection carries on untouched; the samples are just `unknown`. |
| `warn` / `late` | Internal errors the observation code caught (should be 0), and data from an ffmpeg run that had already ended (dropped, never mixed into the next run). `warn` stays 0 on a stream that has stopped being usable: nothing threw, so that shows in `side`, not here. |

**A sound line that reads `side=unavailable` does not, by itself, mean the sampler is dead.** A period such as
`observed=0 unknown=4500 side=unavailable cover=0.0%/0.0%` means the timestamp *measurement* is blind. The
loudness readings the sound detector decides from come from the audio itself, a separate path, so the
`[sound] "<camera>" ambient=…` lines keep printing and alerts keep firing. To check, look at the stored
history: `activity_samples.sound_windows` is about 300 per minute (one 200 ms window each) while the
detector is sampling. It happens when one sound timestamp record is truly lost: the clock cannot know how
many samples that record held, does not guess, and reports every later window of that ffmpeg run as
`unknown`. When a run goes blind the warning line above says so and why (`a record failed to parse`,
`n jumped A -> B` or `the first record was n=N`), once when the run goes blind (and at most once per camera
per 15-minute period): it is not repeated in later periods of the same run, so for a run that has been blind
for hours look for it in the container log (`docker logs`), not only in the app's recent-lines view.
**What to do:** nothing. The measurement comes back by itself at the next ffmpeg restart (a reconnect, or a
camera's daily reboot); nothing is restarted for it, because that would cost seconds of real detection to
repair a measurement no decision reads yet. Include the warning line when reporting a sound problem. The
one exception: if EVERY sound run reports `side=unavailable` from its first period, together with the
one-off `side-channel unavailable (no tap records)` line, the timestamp lines have stopped parsing (for
example after an ffmpeg upgrade). That is worth reporting, with those lines.
*History, stated plainly:* before issue #573 the usual cause was a torn record. ffmpeg prints one timestamp
record in several pieces, and another message (the muxer's `Application provided invalid, non monotonically
increasing dts`) can land between them, which the parser then counted as a lost record. On a two-camera
staging install that happened about once per camera per day, and it was also seen on a production install,
for hours at a time. No stored number was affected: nothing reads the sound side of `[obs]` yet, so it
only changed this display. Since #573 a torn record whose first half is intact is recovered (the
message is still logged exactly as before), and the warning is how a genuine loss is told apart from a
dead sampler.

**Differs from the detectors' other log lines:** the `[sound]` level line and the `[oob]`/`[intobed]` lines
describe decisions; `[obs]` describes the input those decisions were made from. The two can disagree —
for example a motion minute full of `fpsClone` samples was "quiet" to the detector because nobody
observed it.

**Limits, stated rather than hidden:**
- **Absolute capture lag is unmeasurable.** The server stamps each frame when it *arrives*, so a delay
  inside the camera looks like a gap followed by a clump, not like late frames.
- **Every threshold was measured on one house**: two Thingino cameras (10 fps sub stream, 15 fps main,
  G711 audio), a fake camera and four measurement runs. A camera or network that jitters more will show
  more `delayed`, `unknown` and `gaps`; AAC audio was only tested with synthetic files. A lost stretch of
  sound shorter than 0.5 s is absorbed rather than reported.
- **Only a torn *sound* timestamp line is recovered (issue #573).** A torn *motion* timestamp line is still
  treated as lost, as before: the motion clock handles that locally (a few samples `unknown`, 174 of 6.17
  million on the two staging cameras measured) and recovering it would change which frames the clone filter
  labels, which is a separate change. The sound recovery relies on ffmpeg printing a record's timestamp
  fields in one piece: that is read from ffmpeg 8.1.2's source and matches all 18 torn records found in the
  saved staging and production logs, but it has not been tested against a real ffmpeg run. A different
  ffmpeg that splits them differently would show as the one-off `side-channel unavailable (no tap records)`
  line (if no record ever parses) or as the warning above (if a later record opens a hole), not as a wrong
  timestamp.
- **A long camera stall keeps its evidence.** ffmpeg writes each picture only once the next one exists,
  so the picture before a stall reaches the detector a whole stall later. Its timestamp line is kept
  until then, however long the stall, and dropped 30 s after the next line has arrived.
- **Everything the observation code keeps is capped**, so a broken stream cannot grow memory: 4,000 input
  and 4,000 output timestamp lines, 256 spans of possibly-lost input frames, 256 out-of-order spans, 256
  sound gaps not yet settled, 10,000 coverage intervals, 8,192 entries per running minimum. In normal
  operation none comes near its cap. The one known way to reach them is a frozen picture: every frame
  identical, as from an encoder stuck on one image, while pictures are not being matched to their
  timestamp lines. Then about 13 minutes of lines are held at 5 fps, and older samples become `unknown`.
  Hitting a cap can only turn an answer into `unknown`, never into a wrong one. On sound, windows older
  than the 256 most recent gaps read `unknown` once that list is full, which only happens when the
  detector's audio output stalls while the timestamp lines keep coming.
- **Timing is exact to within stated bounds, not perfectly.** The 60-second minimum that sound gaps are
  measured against is exact at up to ~136 timestamp lines a second (real cameras send 25-50). The one-hour
  minimum that anchors all times is capped at 8,192 entries. Under a smooth, steady rise of more than
  8,192 entries in an hour, such as a backlog growing for an hour at 10+ lines a second, it can read low
  by the rise between two merged entries, so times come out slightly early, never later than the sample
  arrived. Coverage joins intervals less than a millionth of a millisecond apart, so it can over-state
  the truth by at most that much per join: invisible at the 0.1% printed.
- **A detector process that never finishes** (no known way: Node always reports it) holds back every
  restart that followed it, as unresolved, until it does. The restarts that observed something are all
  kept. Past 16, restarts that failed at once are dropped, and only their exit reason is lost.
- **Cost per camera**: each detector's ffmpeg now prints its timestamps, ~30 lines a second for a 10 fps
  sub stream and ~40 for 15 fps (about 70 for a 30 fps camera with no sub stream), all parsed and
  dropped. The ffmpeg side costs 1-2% more CPU.
- **ffmpeg errors are still logged exactly as before**, with one addition: a burst of identical errors
  is collapsed into `Last message repeated N times` by Nightlight itself, and if ffmpeg's output ever
  floods (more than 50 unrecognised lines at once, then 10 a second), the excess is summarised as
  `[obs] N ffmpeg stderr line(s) not shown (rate limit); last: …`.

**What to do:** nothing — it is diagnostic. If a camera's line shows a steady non-zero `unknown`, `clamps`
or `warn`, or `side=unavailable`, include the line when reporting a detection problem. For a sound line
reading `side=unavailable`, also include the `timestamp sequence broke` warning, and see the paragraph above
before concluding the microphone stopped.

## A stalled camera's repeated pictures are left out of the per-minute motion count

**What you see:** nothing in the app. For each camera and minute, the sleep timeline (`activity_samples`,
also returned by `GET /api/cameras/:id/activity-history`) stores how many motion frames were analysed
(`motion_frames`) and the average movement in and outside the bed (`motion_level`, `motion_out_level`).
Since issue #493, those three leave out every frame the `[obs]` measurement above *proved* was a repeat: an
`fpsClone`, or a `cfrDup` it could label one by one. No screen shows these three numbers directly. Since
issue #508 the sleep numbers read `motion_frames` to decide whether a minute was watched at all (see "Minutes
with no video are unknown in the sleep numbers").

**Why:** when a camera stalls, ffmpeg keeps five frames a second going by repeating the last picture, and
the motion detector reads each repeat as a perfectly still room. A 3-second stall makes about 15 of them. A
camera that is slower than 5 fps makes some every second (2 in every 5 frames at 3 fps). Counting them made
a minute look more closely watched, and stiller on average, than it really was. Leaving a repeat out can
only raise a minute's average, never lower it, because a repeat's movement is always exactly zero.

**Differs from the neighbouring numbers** — this is the part that is easy to get wrong:

| Stored or decided | Proven repeats |
|---|---|
| `motion_frames`, `motion_level`, `motion_out_level` | Left out |
| `motion_peak`, `motion_out_peak` (what every sleep threshold reads) | Unchanged. A peak is the minute's largest movement, and a repeat never moves anything |
| Whether a minute is stored at all, and the live wake check | Unchanged: every analysed frame still counts, as before |
| Motion alerts, in/out-of-bed transitions | Not corrected by `[obs]`: decided the moment a frame arrives, before it can judge it. A stall's repeats are not what stops them, a **gap in the arriving frames** is (issue #452, next section) |

A minute in which *every* analysed frame was a proven repeat is still stored: `motion_frames` 0 and an
empty `motion_level`, beside a `motion_peak` of 0, exactly as it was stored before. Since issue #508 the sleep
numbers treat such a minute as **unwatched** (unknown), not as a still room.

**Limits, stated rather than hidden:**
- **Only proven repeats are left out, never `unknown` frames.** A genuinely still room, or one lost
  timestamp line, can make a *real* frame `unknown` as well. So when the timestamps are unavailable
  (`side=unavailable` on the `[obs]` line), nothing is left out and the numbers are what they were before
  #493.
- **A camera that keeps stalling can still leave some repeats counted.** `[obs]` judges a frame about 5
  seconds after it arrives, but only once more video has arrived after it. Since issue #447 each minute is
  stored 7 seconds after it ends (next section), so on a camera that keeps delivering video every repeat is
  judged in time: none of a steady 3 fps camera's repeats stay counted, where 8.3% (the ones in a minute's
  last 5 seconds) did before #447. A camera that stalls, sends a second or two of video and then stalls
  again is judged only when its video comes back: in the tested case (a 3-second stall, 1.5 seconds of video,
  a 20-second stall) the first stall's 15 repeats were judged 21 seconds late, after their minute was stored.
  Those stay counted, and the `[activity]` log line counts them (next section). A stored minute is never
  corrected afterwards.
- **A frame that registered any movement is never left out**, whatever `[obs]` says about it. A true repeat
  never registers movement, so this only guards against a wrong verdict.

**What to do:** nothing.

## A motion alert or a bed exit/entry is not confirmed across a gap in the video (`confirmation restarted` in the log)

**What you see:** usually nothing. In the log, only when something was waiting to be confirmed and the camera's
video stopped arriving for a moment, one of

```
[INFO] [oob] "Nursery Cam" confirmation restarted — no frames for 3060ms (needs 6000ms of received quiet from here)
[INFO] [intobed] "Nursery Cam" confirmation restarted — no frames for 3060ms (needs 6000ms of received quiet from here)
[INFO] [detect] "Nursery Cam" motion run restarted — no frames for 3060ms
```

(`system clock stepped back 500ms` replaces `no frames for …` if the server's clock was set back.) A healthy
camera at its normal rate never prints them; a cold slow camera prints a few `motion run restarted` lines while
its window warms up (see "What counts as a gap").

**Why:** a motion alert (the *Motion confirm* setting) and a bed exit/entry (6 seconds of quiet) used to measure
the *time elapsed* since they began, not how much video had actually arrived in it. A motion run that was
active, then silent for 20 seconds, then active again was alerted on at once as "sustained", and a single quiet
frame arriving after a long hole confirmed a bed exit as if 6 quiet seconds had been watched (issue #452).
Both now count **video that arrived**: a frame that reaches Nightlight after a gap restarts the count, and a
confirmation then needs its full time of frames received *after* the gap.

**Differs from the neighbouring numbers** — the part that is easy to get wrong:

| Stored or decided | After a gap in the video |
|---|---|
| A motion alert (*Motion confirm*) | The run restarts at the first frame after the gap. `Motion confirm` 0 still alerts on that frame (0 s is a legal setting: there is nothing to confirm) |
| A pending bed exit or entry | The 6 s of quiet restarts at the first frame after the gap. It is **not cancelled** (a real exit whose outside motion ended during the outage must still be recorded) and the quiet seen **before** the gap is **not** carried over |
| A pending exit or entry that sees *activity* on the first frame after the gap | Cancelled, as before: activity needs no continuity |
| Opening a bed exit/entry candidate, and how far back the bed/outside links reach | Unchanged: a gap does not stop a candidate opening, nor shorten the 8 s / 60 s links (see limits) |
| The alert cooldown | Unchanged: real time, not video |
| `activity_samples` counts and peaks | Unchanged |
| A stored `out_of_bed` / `into_bed` row | Its time is the moment it was **confirmed**, so after a gap it is later than before. Its `peak`, `out_peak` and `out_frames` can differ, because a restarted wait collects more evidence. The sleep numbers do not read those three fields. A candidate never confirms earlier than it would have before this change, but that holds **per candidate**, not per stored row: a delayed confirmation can escape the wall-clock cooldown that would have suppressed the next one, so a second stored exit can land earlier than before (2 of 12,000 simulated gappy comparisons; the new rule never confirmed more transitions than the old one) |

**What counts as a gap:** the time between two consecutive frames' arrival is longer than the larger of 1.5 s
(the same grace that already says a motion run has not ended) and 5 times the camera's typical frame interval.
The typical interval is read from the camera's last 16 intervals longer than 50 ms (frames delivered together
are one arrival and are not intervals), **but only once at least 9 of them are held**: until then the 1.5 s floor
alone counts, and from then on it is the 9th longest of the held intervals (with all 16 held, their median).
So fewer than 9 long intervals can never widen the bound. That is deliberate: right after a start-up one stall
would otherwise be the whole window, and widen the bound for the very next frame (found in code review: frames
at 0 s, 20 s and 50 s let a single quiet frame after a 30 s outage confirm a bed exit, and a motion run active
at 0.2 s, 2.2 s and 9.2 s alerted). At 5 frames a second the bound is the 1.5 s floor. A camera slower than
about 0.67 frames a second delivers its frames in bursts further apart than that, so the bound widens with it
(10 s at 0.5 frames a second) instead of treating every burst as a gap and never confirming anything.
**The cost of a cold slow camera:** until 9 of its slow intervals are held every burst is a gap. After each
detector (re)launch, a **cold** camera that delivers every 2 s (or in clumps with one receipt time per 2 s)
therefore restarts a pending bed exit or entry about 9 times: a candidate pending in the first ~18 s after the
launch confirms at about **launch + 24 s** whatever its own open time (opening at 4 s: 20 s later, 7 restarts;
at 6 s: 18 s, 6; at 10 s: 14 s, 4; at 16 s: 8 s, 1; at 20 s or later: the usual 6 s, none). The motion alert
pays the same: with sustained motion the first alert comes at about launch + 24 s with 9 `motion run restarted`
lines, up to ~18 s later than before this change (a **warm** camera, one whose window already holds 9 slow
intervals, alerts at 6 s exactly as before; intermittent motion that did not alert before still does not).
Once the window has learned the camera it behaves as before. These figures are from simulations with realistic
clumps, reasoned and not measured on a real camera. A camera that slows down mid-stream is treated as gappy
for about 9 of its slow intervals in the same way, until the window has caught up.

**The mirror image, after a slow phase:** the window needs 9 of its last 16 intervals to be long, so after a
slow phase (9 or more recorded long intervals of S) the bound stays at about 5 x S until 8 fast frames have
arrived once the camera speeds up (about 1.6 s at 5 frames a second). A stall of up to 5 x S arriving inside that
window is **not** seen as a gap, and a quiet frame after it can confirm (verified: 13 intervals of 5 s, 3 fast
frames, then a 20 s stall passes unseen; after 8 fast frames it is a gap; pinned by a test so a change is deliberate). Shortening this would re-open the
starvation of a slow camera, so it is left as an owner design call; reasoned, not measured. It applies equally to
the motion alert, which uses the same helper.

**Limits, stated rather than hidden:**
- **The numbers were chosen, not measured.** 1.5 s, the factor 5, the 16-interval window and the 50 ms minimum
  are reasoned, not fitted: no record of the real distribution of arrival gaps existed when they were set (the
  `[obs]` line measures the camera's timestamps, not when frames reach Nightlight). For another install they are a
  hypothesis. The only evidence is one house's saved staging logs: 428 of about 455 motion periods had no gap over
  0.5 s, and the bad ones had 7 to 49 gaps per 15 minutes averaging 0.6 to 2.1 s (two mornings, one camera, the
  wake window), so the rule **will fire in production exactly when exits are pending**.
- **It makes confirmation slower on a gappy camera. On a badly gappy one a pending exit or entry can fail to
  confirm for a long time.** Gaps that recur more often than once per about 6 s of received video mean the
  pending candidate rarely gets its full 6 s of quiet, and **no cap on restarts exists** (a design decision,
  filed as a follow-up issue). If gaps of 2 to 3 s arrive at random (a Poisson process) at a rate of L per second
  of received video, the expected wait is (e^(6L) − 1) / L **seconds of received video**: about 7 s at 3.3 gaps
  a minute (the evidence above), about 38 s at 30 gaps a minute and about 400 s at 60 gaps a minute. In wall
  time, which also contains the gaps, a simulation gives about 8 s, roughly 75-90 s and roughly 1100-1400 s (the
  60-a-minute figure only makes sense per minute of received video). A 30 s *Motion confirm* (the setting's
  maximum) waits about 76 s of received video on a camera with 3.3 gaps a minute. A stored exit or entry after a
  gap is stamped later.
- **A cold slow camera is slower to alert, and to confirm an exit or entry, after each (re)launch.** On a camera
  delivering every 2 s (or in clumps with one receipt time per 2 s) with *sustained* motion, the first alert
  came about 6 s after the launch before this change and now comes at about 24 s, after 9 `motion run
  restarted` lines (verified by running old and new code in review round 2). A camera whose window has already
  learned its cadence behaves exactly as before (6 s), and intermittent motion that did not alert before still
  does not alert. See "The cost of a cold slow camera" above. This is a regression for that case, accepted
  because the alternative (a bound that widens after the first slow interval) lets one stall confirm anything.
- **A stall that ffmpeg fills with repeats as it happens is not caught.** The rule looks at when frames
  arrive. When the camera stalls, ffmpeg normally holds back and then releases a clump of repeats at once (a gap,
  caught); a stall filled continuously keeps frames arriving and passes. Gating confirmations on the `[obs]`
  proven repeats would catch it, but its verdicts land about 5 s after a frame, inside the 6 s window, and the
  clock is documented as possibly absent: a separate follow-up.
- **Opening a candidate across a gap is kept on purpose.** A real exit during an outage is the case worth
  keeping, and the issue's criteria are about confirmation. It is **not** conservative: a change that built up
  during the stall can open an exit candidate, which 6 s of received quiet then confirms.
- **A clump after a stall drains quickly only because the detector watchdog caps a stall at about 75 s** (60 s
  of silence plus a 15 s check, roughly 375 repeats; see "A detector was restarted" below, issue #369).
- **Sound alerts are not covered.** The sound analyser already drops its window on a gap longer than its own
  confirm window (and never less than 4 s, the default), so a shorter hole can still be bridged. Unchanged.
- **Returning to the Low stream (see "Motion detection reads the Low stream" below) can still lose a pending exit** on a main stream
  that keeps stalling: its quiet period assumes an exit confirms 6 s after it opens, which a restart now
  lengthens. Suspected, not measured; refusing the switch while a candidate is pending is a follow-up.
- **The wake watcher (#448) had the same "active, outage, active" shape; it is fixed separately.** See "A wake
  recording does not bridge a long gap in the readings" below.
- A backward clock step of S seconds still suppresses an ONVIF or MQTT motion alert for up to S plus the cooldown
  (pre-existing, filed separately, #582). Bed exits and entries and sound alerts no longer wait for it: their stored
  times move back with the clock (#1369, #1370). The **frame-diff** motion alert is different since #454: after a
  one-way backward step its cooldown is clamped to the new time, so it is silent for at most one cooldown, not S
  plus the cooldown. It has its own limit ("What a restart keeps", below).

**What to do:** nothing. To see how often it fires, count the `restarted` lines per night.

## The sleep timeline's minutes are the minutes the samples arrived in

**What you see:** usually nothing. The sleep timeline (`activity_samples`, also returned by
`GET /api/cameras/:id/activity-history`) stores one row per camera per minute of motion and sound. Since
issue #447 a row labelled 19:01 holds exactly what that camera's motion and sound detectors received from
19:01:00 to 19:01:59, and it is stored about 7 seconds after 19:02:00. The labels are UTC minutes, like every
other time in the database, whatever timezone the app is set to. In the log, at most once per camera every
15 minutes and only when there is something to count, a line like

```
[INFO] [activity] cam_…: 3 clone verdict(s) arrived after their minute was stored (left counted), 0 sample(s) moved to the next minute after a small clock step
```

and, only if the server's clock jumps, a `[WARN] [activity] …` line saying so.

**Why:** before #447 the rows were written by a timer that fired once a minute, counted from whenever
Nightlight started, and each row was labelled with the minute the timer fired in. That second-within-the-
minute changed on every restart, so a row labelled 19:01 held 19:00:35 to 19:01:35 on one boot and 19:00:10
to 19:01:10 on the next, and a late timer blended a longer stretch into one row. Now each sample is filed by
when its video or audio reached Nightlight, read once per chunk, so a frame's in-bed and out-of-bed readings,
and all the sound readings from one chunk, always land in the same minute.

**Differs from before** — the part that is easy to get wrong:

| | Since #447 | Before |
|---|---|---|
| A row's minute (`bucket_start`) | The UTC minute its samples arrived in | The minute a timer fired in, 0-60 s after the samples, different after every restart |
| When the row is stored | 7 s after the minute ends: the `[obs]` measurement needs 5 s to judge a minute's last frames, plus 2 s of margin | Once a minute, at the timer |
| When the live wake check hears a minute | Within 1 s of the minute ending | 0-60 s after it |
| Where a wake clip starts | 3 s before the wake's first moving or noisy frame, or at the oldest footage the buffer still holds if that is later (#412; between #447 and #412 it was 3 s before the END of the first active minute, up to 57 s after the first frame) | 3 s before the old row label: a restart-dependent point inside that minute |
| Thresholds, peaks, what counts as active | Unchanged | |

**Where a wake clip starts, and why it can start late (#447, resolved by #412).** The recording ring a clip is
cut from is only as deep as the clip settings make it: 63 seconds with on-demand Record on, 38 with it off,
23 at the smallest clip settings (clip pre-roll and post-roll, and on-demand pre-roll, size it). #447 anchored
the clip at the END of the wake's first active minute so the ring still held the hold point, which made every
clip start up to 57 seconds (about 27 on average) after the first moving or noisy frame. #412 anchors the clip
at that first frame instead (the first frame over the same motion or sound threshold that makes a minute
active; the clip opens 3 s before it) and clamps the anchor to the oldest footage the buffer actually holds,
read from its files, because a clip that opens before the buffer's oldest footage has nothing to cut and
fails. So the clip starts at the first moving or noisy frame (3 s before it), or at the oldest footage the
buffer still holds if that is later.

- **How late, by buffer depth.** A continuous buffer of about 70 seconds or more reaches the first frame. With
  less, the clip starts up to roughly a minute minus the buffer depth after it: about 22 seconds after the first
  frame with a 38 second buffer, about 37 with a 23 second one (the same figure the log line below prints, on the
  day). As an example, a 63 second buffer (on-demand Record on) is nearly exact. If the buffer has a gap so
  that NO footage at all falls in the clip's window (the motion check can read a different stream from the one
  that is buffered), the clip falls back to the old start, the end of the first active minute; footage that
  resumes later inside the window keeps the early start, and the cut then begins where the footage does.
  Changing the wake clips' "Clip length" setting while a wake is still being detected can, on such a buffer, leave the early start
  with an empty window and fail that one clip. These are
  derived, not measured, and approximate to about 4 seconds (a 2 second segment plus the 2 second tick that
  prunes the buffer). When the buffer cost the opening, the log says so once per wake: `[wake] "<camera>" the
  buffer reaches back only to N s after the first movement: the clip starts there`. A deeper buffer for wake
  clips is not built; this line is how to tell whether anyone needs one.
- **The clip's start time can precede the wake's minute.** A clip's recorded start is its planned first frame,
  3 s before the first active frame (with an almost empty buffer, whose oldest footage is less than 3 s
  before the end of the minute, the cut begins at that footage and the recorded start is up to 3 s earlier
  than it), so for a movement in the first seconds of a minute it can be a few
  seconds before the wake's minute on the timeline. The review page still pairs the clip with its wake (it
  matches within 3 minutes).
- **Measured once, on a synthetic stream only.** How a frame's arrival time at the detector lines up with the
  footage in the buffer was measured on a scripted 15 fps test stream with a 2 second keyframe interval (a
  white box flickering from a known instant, three wakes started at different seconds of the minute, real
  ffmpeg, the real app): the first flickering frame was 1.7, 1.9 and 2.1 seconds into the clip, against the 3
  seconds intended, so about 1 to 1.3 seconds of the 3 second lead-in is lost and the clip still opens before
  the first frame. The 3 second lead was kept. A real camera's encoder and network delay differ and were not
  measured. **Unverified:** that a camera with a keyframe interval over 2 seconds starts its buffer segments no
  later than 2 seconds apart.
- **A payload without the first-frame information** (nothing sends one today) keeps the old anchor, the end
  of the minute; its buffer hold now reaches back 7 seconds before it instead of 15, the same margin the cut
  itself reads.

**Sleep numbers can move on a borderline night.** Each row moves by less than a minute, but the sleep rules
have sharp edges (15 quiet minutes to fall asleep, 20 minutes away from the bed to be up for the morning), so
the same movement cut into minutes differently can move a computed bedtime or wake time by much more than a
minute on a night that was already borderline. Nights already stored keep the times computed before the
update, and a night recomputed later reads whatever rows it has: rows written before the update keep their
old labels until the 30-day retention removes them.

**Limits, stated rather than hidden:**
- **A restart loses the minute being received**, up to 60 seconds, as before. A minute that had ended and was
  waiting its 7 seconds is now stored on the way out instead of being lost with it.
- **The server's clock stepping back.** After a small step back (an NTP correction, a resumed virtual
  machine), samples that would fall in a minute already handed on go into the minute still being received
  instead, and the `[activity]` line counts them as moved. That minute then holds everything received until
  the clock reaches its end. "Small" means a step of at most 2 minutes plus however far into the current
  minute it happens (so 2 to 3 minutes), and one row then holds at most about 4 minutes of samples (measured:
  3.9 minutes at worst, across steps of 5 seconds to 5 minutes made at every point in a minute). A bigger
  step is not lumped: it is taken as given, the minutes the clock passes through again are stored a second
  time (two rows for the same camera and minute, which the sleep analysis merges), and a warning is logged,
  either `the wall clock went back …` or, for a step of roughly 2 to 3 minutes, `activity was filed under
  minutes ahead of the clock …`. While the server keeps running, a second row for a minute is written only
  after one of those two warnings (a clock that went back while Nightlight was restarting leaves no warning,
  as before). A minute already handed to the wake check is never added to afterwards: if the clock walks back
  into it, it is stored as it stood and the repeat gets a row of its own, which the wake check hears too.
- **The server's clock jumping ahead and back.** Minutes read while the clock was ahead are stored under
  those future labels. They are written as soon as the clock comes back, not an hour later.
- **Measured on one house.** The 7-second wait fits cameras whose low-resolution stream runs at 10 to 15
  frames a second, because `[obs]` judges a frame once the next one arrives. A much slower camera, or one that
  keeps stalling, will show late clone verdicts on the `[activity]` line (previous section). The wake-clip
  anchor fits the ring depths above.
- **A minute is when the data arrived, not when the camera captured it.** The two are normally a fraction of
  a second apart, but a stalled camera delivers a burst late. Filing by capture time is deferred (issue #447,
  Stage B).

**What to do:** nothing. If one camera's `[activity]` line reports late clone verdicts every 15 minutes, its
stream keeps stalling: check the same camera's `[obs]` line.

## Minutes with no video are unknown in the sleep numbers

**What you see:** on a night where the camera's video stalled but its sound kept running, the sleep detail
shows the stall as a striped **"No data"** stretch, the night's coverage is lower, and the sleep counted is
less than the hours between bedtime and waking. A night that is mostly stalled reads "no data".

**Why:** the motion and sound detectors are separate processes. When the motion detector stops receiving
video (issue #369), the sound detector keeps writing a row for every minute. Before issue #508 every such
row counted as a watched, quiet minute: on staging, stalls of 522 minutes (ending 2026-09-17 10:00) and 284 (ending 2026-09-27 10:00) reported
full coverage and zero unknown minutes. Measured by replaying every stored staging night with the old and the
new code (2026-09-30): 88 of 90 nights are identical, and the two that change are exactly the two stalls, by
the part inside the 19:00-07:00 window (342 and 104 minutes; the second changes only `coverage_minutes`,
because that stall lies after the analysed sleep span). Production was not measured. Now a minute
counts as watched only if the motion detector analysed at least one real frame in it (`motion_frames > 0`;
since #493 that count leaves out ffmpeg's proven repeated frames, so a minute of nothing but repeats is
unwatched too). An unwatched minute is handled exactly like a minute with no row at all (issue #442).

**Differs from the neighbouring rules** — the part that is easy to get wrong:

| | Minute with video (1 frame or more) | Minute with no video (0 frames) |
|---|---|---|
| Coverage, and the "no data" line (half the window) | Counts | Does not count |
| Asleep / awake / longest stretch | Counted normally | Unknown: not asleep, not awake, breaks the stretch |
| Its sound (a cry, household noise) | Used as before | **Not used**, even a loud minute |
| Its movement readings | Used as before | Not used (a stalled minute's readings are empty or repeats) |
| Bedtime search | Normal | Cannot be the bedtime; a stall over bedtime moves bedtime to the first quiet minute after the video returns |
| "No one was in the bed" | Needs at least **90%** of the window watched (default 0.9, `EMPTY_MIN_COVERAGE_FRAC`; a constant, not a setting; any value above the 0.5 "no data" line and up to 1 is coherent). Window minutes only, never the 3 hours before it; on a night still in progress, 90% of the part elapsed so far, the same basis as the "no data" line | Counts against that 90%; below it the night is "no data" |
| Live wake watcher (wake clips), since issue #588 | Read normally | A minute it did not see: no progress toward starting to watch, not activity even when loud, and bridged inside a wake like any minute without activity (at most 3 in a row). Only on a camera that has delivered video since the server started; a camera with no video at all keeps its sound (next section, and the limits below) |

**Why sound is not used in an unwatched minute:** a bedroom microphone hears the whole house, and a
noise nobody saw cannot be told apart from a sibling next door. The cost, stated: a child crying through a
video stall is not shown as awake from the noise alone. Sound **alerts** are a separate path and still fire.

**Why "no one was in the bed" needs 90%:** that answer sends the "no one was in the bed" report and
**deletes the night's timelapse frames** (once the answer is final, about 3 hours after the window closes,
#419). Before #508 a night watched for exactly half the window, quiet in
that half, could read empty. 90% is a first estimate chosen so the ~1-minute daily camera reboot and
scattered dropped minutes can never block a genuinely empty night, while missing more than about an hour of
a 12-hour window does. It was not measured against stored nights when chosen. On a night still in progress
("Tonight") it applies to the part of the window elapsed so far, so the live card can say "no one in the
bed" early in the evening; that is only a display. The report comes only from the nightly job, which only
ever scores a night whose window has closed, against the whole window, and the frames are deleted only for a
saved "no one was in the bed" night whose answer is final, never for a night still in progress.

**Live "asleep" waits for the bed to move (#1341).** A night in progress reads "not asleep yet" until the bed has
moved in 3 separate minutes since onset. On about 60 nights in each of two databases from one house, the third
movement came a median 8 to 13 minutes after onset, 55 to 63 minutes at the 90th percentile and 178 at worst. A
minute in which both the bed zone and the rest of the picture changed by 90% or more (a light) is not counted.

**A room visit taken for the put-down (#1343).** A later put-down replaces it only when it is a long one (the bed moving
in 10 of 15 minutes), follows an hour in which the bed moved in 2 minutes or fewer, and starts no later than 2 hours
after the window opens. A finished night that has no quiet stretch after such a put-down keeps the earlier answer. A short quiet put-down after a visit still leaves the visit's time as the start, and a very still
sleeper resettled at length in the early evening is given the later time. The morning review corrects both. Measured on
two cameras in one house. A night with such a put-down is never read as "no one was in the bed", with one exception
(#1359): when it began before the window opened and no 150-minute stretch afterwards has 3 minutes of movement in the
bed, it was an adult making the bed. A child lying almost motionless all night, put down before the window, can read as
"no one was in the bed". A bed made after the window opened, with only faint movement, still reads as a
night asleep.

**A check on a sleeping child taken for the put-down (#1357).** If the real put-down was missed and someone checks on the
child within 45 minutes of the room going quiet, that check can be logged as the put-down. The night then starts at the
next quiet quarter of an hour, hours later if the child stays restless, with no in-bed time. This is kept: a child put
down in a room that was already quiet, who then takes hours to settle, looks the same, and an earlier start would count
an empty bed as sleep. The morning review corrects it.

**The morning report around the half hour after the window closes (#1363).** A night saved by hand (Recompute) in that
half hour still gets its report, but not if the server is also down until the half hour has passed. Switching a child's
report on within that half hour can send the night that just ended.

**A late visit taken for the morning exit (#670).** Moved back only when all hold: the logged exit is after the window
end, a light came on with it, the bed's last burst of movement was 60 minutes or more before it and within 2 hours of
the window end, and the bed was quiet between (at most 3 moving minutes, #1358) with no cry detected. A late wake inside the window is not covered. A still child lifted after
the window with a light switched on is given the earlier time. Measured on two cameras in one house.

**Nights already stored** change only when recomputed (the nightly job's own passes in the ~3 hours after
the window closes, or **Recompute this night**). Recompute never turns a scored night into "no data", so a
night stored before this update whose video stalled for most of it keeps its old numbers. With today's
settings the refusal is **API-only**: on a night that now reads "no data" or "no clear sleep" the Sleep detail
page offers Recompute only to re-score it with the settings it was saved with (when those differ from today's),
never a save with today's settings. A save with the saved settings can still meet this refusal, and the dialog
then shows its message. From the API (`GET /api/children/:id/sleep/:date?store=1`, admin),
the 409 no longer claims the data aged out when it did not: it adds `reason` (`aged_out` when nothing is
left to read; `too_little_watched` when the video was seen for too few minutes to score the night, or to
call it empty, and says how many; `no_longer_scored` when the night was watched but now reads, for example,
"no clear sleep"), `status` (what the recompute came out as) and `coverage_minutes`. `error` keeps its
closing sentence.

**Limits, stated rather than hidden:**
- **A frozen picture is still a watched, still room.** A camera whose encoder wedges keeps delivering many
  real, identical frames: frames above zero, no movement. Neither this rule nor any frame-count threshold
  can catch it.
- **Only zero frames counts as unwatched.** A minute with a handful of frames is watched, because a peak is
  the minute's largest movement and a few real frames still see real movement, and because the daily camera
  reboot leaves short runs of sparse minutes (measured on staging over 30 days: 36 runs, all a single minute,
  30 of them starting at the 10:00 reboot, so they fall outside a night's window; issue #508 said 21, which did
  not hold; the number on another install is unknown) that must not lose coverage.
  Whether sparse minutes mislead is not measured yet.
- **A minute is decided as a whole, from the in-bed frame count.** In a rare case a minute can store zero
  in-bed frames (every frame proven a repeat) while its movement *outside* the bed was real (the two are
  corrected separately, issue #493). That out-of-bed movement is then discarded with the rest of the minute.
  It needs the observation clock to call every frame of the minute a repeat while the picture outside the bed
  changed, which a true repeat cannot do, so it would take a clock misclassification. Measured on staging
  (2026-09-30): 0 such rows, but only about 14 hours of data exist since #493's clone correction reached it, so
  this is "not seen yet", not "cannot happen". If it ever shows up, a minute with any non-zero motion peak
  should count as watched (a repeat's change is exactly 0, so a non-zero peak proves a real frame).
- **Applied to the live wake watcher since issue #588. The bed in/out detector needs no change (#613).** The
  live watcher that records wake clips now treats a minute with sound but no video, on a camera that had
  delivered video, as a minute it did not see (next section). The bed in/out detector reads frames, not minutes:
  during a stall it gets nothing, so it can neither record nor confirm a move, and a move pending before the
  stall needs 6 seconds of frames received after it (#452). Its limit: movement during the stall cannot cancel
  that pending move (#452's deliberate "reset, not cancel"). Checked on 2026-11-22 over about ten weeks of both
  databases: no stored move sat inside a stalled minute and none was confirmed across one. The nightly rules
  that read these moves already treat a stalled minute as unknown (#508). The live watcher decides each minute
  when it ends, from the frames the motion detector *received*, so it differs from this rule in two shapes. A
  minute whose every frame is later proven a repeat (stored with 0 frames, so unwatched here) still counts as
  watched live: measured on 2026-10-05 over every stored minute of two cameras in one house, there is no such
  minute (0 of 87,271 rows on the production database, 0 of 86,227 on the staging one), so that shape is left to
  this nightly rule and is not handled live. And a camera that has delivered no video since the server started
  (for example one with no video feed at all) keeps its sound in the live watcher, while this rule counts its
  minutes as unwatched.
- **A parent's corrected night.** When a parent moves the asleep or wake-up time of a night the app
  scored, the app measures the night between the parent's times while its camera samples still exist
  (about 30 days): when the review is saved, and in the nightly update for corrections saved earlier.
  Minutes outside the measured range, or in a video gap, are unknown, and the child's card and the
  sleep detail page show the same saved times and figures, also after the samples expire. A correction
  the app cannot measure (one saved before this change whose samples are gone, or one it could not
  rebuild) keeps the earlier behaviour: the night's stored unknown minutes are subtracted from the
  corrected span as one total, so the asleep figure is an estimate that can count unwatched minutes as
  sleep or leave out some sleep; wake-ups and minutes awake stay the detector's and may not match the
  corrected times; and the longest stretch is capped at the asleep total. The card then reads the stored
  night and the detail page a fresh calculation, as for an uncorrected night, so the two can differ.
  Wake-coloured segments outside the corrected span are by design: the detector paints its morning run
  as a wake.

**What to do:** nothing. If a night shows a long "No data" stretch while the camera was plainly on, check
the Camera history for a `[detector-watchdog]` restart (next section) around that time.

## A wake recording does not bridge a long gap in the readings

**What you see:** wake clips (docs/recording.md, "Wake clips") are recorded by the live wake watcher, which only
records and never alerts. Three things about when it decides:

- **Two qualifying bursts of activity (each at least 5 active minutes once short gaps are bridged) with a
  hole in the camera's readings longer than 3 minutes between them are two wakes, and two clips.** Two single
  active minutes with a hole between them are no wake at all. A "hole" is a minute the watcher did not see:
  one for which the camera reported nothing at all (the video or sound feed was down; no motion frame and no
  sound window arrived), or, since issue #588, one with sound but no video on a camera that had delivered video
  since the server started (its video stalled while its microphone kept working).
  Before issue #448 the watcher counted readings, not minutes, so five active minutes spread over about forty
  minutes of mostly missing readings could be recorded as one wake,
  while the sleep timeline (which has always counted minutes) showed no wake at all.
- **The child's sleep camera starts watching when the current night's onset appears on two consecutive
  minute computes, or after 15 observed quiet minutes.** Other cameras assigned to the child still
  need 15 observed quiet minutes. A hole restarts the quiet count and breaks the onset streak.
- **A video stall is a hole even while the sound keeps arriving (issue #588).** Before #588 the watcher read
  such a minute as watched: a quiet one counted toward the 15 minutes, so the watcher could start watching a
  child nobody could see, and a loud one counted as activity, so a noise during a stall could complete a wake
  that the sleep timeline (which has called these minutes unknown since issue #508) does not show. Now such a
  minute is no progress toward starting to watch, is not activity even when loud, and inside a wake is a gap
  like any other: up to 3 in a row are bridged, and a run in progress ends at the 4th minute without activity,
  the same minute 4 quiet minutes would end it (not later, when the video comes back).

**The rule, in one place:** a run of active minutes bridges at most `WAKE_GAP_MIN` = **3** minutes with no
active reading, whether those minutes were read as quiet or not read at all, and is a wake once it holds
`WAKE_ACTIVE_MIN` = **5** active minutes. A gap of 4 or more minutes ends the run; the next active minute
starts a new one. This is the sleep timeline's own rule (`markWakeRuns`), read from the same constants, so the
clips and the timeline agree on where a wake is. An armed watcher is **not** disarmed by a hole: only the
progress toward arming restarts, so a wake that follows a camera reconnect is still recorded.

**Differs from the neighbouring rule** — the part that is easy to get wrong:

| | Sleep timeline (nightly job) | Live wake watcher |
|---|---|---|
| A minute with no reading in a wake | Not active; bridged up to 3 in a row | The same |
| A minute with sound but no video (a video stall) | Unknown: not active, its sound not used even when loud; bridged up to 3 in a row | The same since issue #588 (a hole; before #588 it was read as watched). Only on a camera that has delivered video since the server started |
| Deciding the child has settled | 15-minute window with no active minute and at least 8 minutes actually read quiet | Sleep camera: two consecutive live onset results, at least a minute apart, or 15 observed quiet minutes. Other cameras: 15 observed quiet minutes. A missing minute or video stall breaks progress |
| Settled, then a hole | n/a | Stays watching |

The quiet fallback remains useful when the live onset is absent or its compute fails. The watcher
stays armed for the rest of the window even if an onset is withdrawn. With **Hold alerts until asleep**
on, that leaves the hold released, allowing alerts through. A wrong live onset can arm early: the
live calculation's occupancy check (`bedOccupiedAfter`, #669) fails open while its 150-minute
horizon runs past now. Since #1393 a camera with a bed zone waits for a put-down first; a false put-down,
or a camera with no usable bed zone, still lets a quiet empty room arm it. Its microphone discount (#904) does not apply until 480 timeline minutes
have accumulated. Only the sleep camera's result releases
the hold; a child with more than one camera was not measured.

Replaying the real watcher code over stored minute rows from 60 staging and 62 production
child-nights, the sleep camera armed on all 60 and all 62 (previously 51 and 53). The arm was
16 minutes after today's onset at the median (previously 36), and 24 minutes at the 90th
percentile (previously 333 staging and 173 production). Four nights per database took over
30 minutes (previously 28 and 29): three onsets predated the window, and one was visible
only in hindsight. No live-onset arm preceded the owner's onset. Wakes with a clip rose from
330 to 385 staging and 341 to 390 production; clips not near a wake rose by 53 and 47.
Wakes starting before the arm or on a never-armed night fell from 171 to 9 and 159 to 9;
3 and 4 counted wakes were already underway when the watcher armed, so their opening was missed.
The replay used today's settings for every night, one camera per child, minute-end clip
anchors and no simulated restarts. Live clips can start about 57 seconds earlier. The data
contained one cry event. A compute took 2 ms median, 8 ms at the 95th percentile and about
250 ms at worst on a development PC; server hardware was not measured.

**The numbers were tuned on two cameras in one house and not validated anywhere else.** 3, 5 and 15 are the
nightly job's own constants (`sleepAnalysis.js`), shared by reference with the live watcher, so a retune of
one moves both. They are constants, not settings, so there is no default to change or range to set.

**Known limits:**

- **A video stall is recognised only on a camera that has delivered video since the server started**
  (issue #588). The watcher learns that a camera has video from its first frame, and nothing in the settings
  says a camera is audio-only. So a camera already stalled when the server starts is read like a camera with
  no video at all (its sound counts, quiet minutes help it start watching) until its first frame arrives; and a
  camera whose motion detector is stopped on purpose while its sound detector keeps running reads as stalled
  for as long as that lasts. Inside a tracked child's sleep window the motion detector runs for the whole
  window, so that takes a settings change in the middle of the night. A narrower case of the same limit: if the
  server's clock steps back to before the camera's first frame since the server started, the minutes it re-lives
  before that time are not recognised as a stall while the camera stays stalled (once any frame arrives after the
  step, the minutes after it are). That can only happen within about the depth of the step after the server
  starts: a step back of one hour, say, in the server's first hour.
- **How often a stall with live sound happened, before #588 changed it**: over every stored minute of the two
  cameras of one house (measured 2026-10-05; about 30 days, inside the sleep window or not), minutes with sound
  but no video on a camera that had had video before: 263 in the production database, all on one camera (97 of
  them louder than 6 dB over ambient, the threshold that makes a minute active, on 2 calendar days in UTC), and
  807 in the staging one (806 on one camera, 251 of them loud, on 2 days, and 1 on the other). The watcher read
  each as watched: a quiet one counted toward the 15 minutes, a loud one as activity. That count reads the stored
  rows, not what the watcher saw live, though both decide from the same input: a stored minute has no movement
  reading exactly when no frame at all arrived in it, which is what the watcher checks. They can differ in two
  ways. "Had video before" in the count looks back over all stored days, while the watcher forgets at every
  server restart, so a stall that was already going on when the server restarted (a deploy, for example) is in
  the count but not flagged live until the camera's first frame. And a minute of nothing but repeated frames is
  unwatched in the stored rows but watched live (next point; none measured). Unknown on any other install.
- **A minute made only of repeated frames still counts as watched live.** When a camera stalls, ffmpeg fills
  the gap by repeating the last real frame, and the sleep timeline leaves out frames that are later proven to be
  repeats (a minute of nothing but repeats is unwatched there). The live watcher decides when the minute ends,
  before those proofs arrive, and counts every frame it received, so such a minute is watched for it, and so is
  a minute whose video returned only in its last seconds (the sleep timeline agrees on that one). Measured
  2026-10-05 over every stored minute of the two cameras: no minute of nothing but repeats (0 of 87,271 rows and
  0 of 86,227). Unknown elsewhere; the sleep timeline is unaffected either way.
- **A frozen picture is still watched.** A camera whose encoder wedges keeps sending real, identical frames, so
  neither the watcher nor the sleep timeline can tell it from a still room (the same limit as in "Minutes with
  no video are unknown in the sleep numbers").
- **A child crying through a video stall is not recorded as a wake**, the same as on the sleep timeline: a
  bedroom microphone hears the whole house, so a noise nobody saw is not taken as the child. Sound **alerts** are
  a separate path and still fire.
- **The bed in/out detector is not changed by #588 and needs no change**: it reads frames, not minutes, so a
  stall gives it nothing to read (#613; the measurement is in the entry under "Applied to the live wake watcher
  since issue #588").
- **A backward clock step of more than about 2 minutes ends the run in progress.** Smaller steps (every
  ordinary clock correction) are absorbed before they reach the watcher and change nothing. A watcher still
  settling also restarts its count; one that is already armed stays armed. The sleep timeline merges the
  repeated minutes; the watcher does not, so it can lose at most the one run (and a clip) that a step of the
  server's clock interrupted. Since issue #588 the step also ends the run when the first minute that shows it is
  a minute with sound but no video (a stall), with the same log line (`run ended (the clock went back)`); the
  settling count is restarted by the next minute that was actually read, as before.
- **An armed watcher stays armed through a silence inside the sleep window, but not past its close.** A camera that
  sends nothing for a while mid-night keeps its armed state, so a wake after it reconnects is still recorded. A camera
  that sends nothing when the window closes is disarmed by the one-minute sweep, up to about 6 minutes after the close
  (the window's 5-minute margin plus one sweep), so the next evening's settling is not recorded as a wake (issue #589;
  before it, only a reading outside the window disarmed the watcher, and a camera silent for the whole day never
  sent one).
- **The 20-minute sweep is only a backstop for runs.** (It also disarms a silent camera at its window's close, above.) A camera that goes silent in the middle of a run keeps its ring
  hold until the sweep ends the run, up to about 20 minutes after its last active minute. A run that keeps
  receiving readings is ended by the rule above, not by the sweep. Since issue #588 that includes a camera whose
  video stalled while its sound kept arriving: each such minute still applies the rule, so the run and its ring
  hold end at the 4th minute without activity, exactly when 4 quiet minutes would have ended them, not when the
  video returns or the sweep runs; and if the server's clock steps back during the stall, at the first such
  minute that shows the step (the sweep could not: after a backward step the run's last active minute lies in
  the future of the clock).

**What to do:** nothing. In the log, `[wake] "<camera>" settled — watching for wakes` marks the start of
watching. After a restart in the same sleep window, `[wake] resumed asleep latch` means the camera was already
settled; it need not meet either arming rule again. No `settled` line all night can mean the camera never met
an arming rule, that it resumed a saved asleep result, or that the watcher was still armed from the previous
night (it settles only once, so it logs nothing the second time).
To narrow down a quiet-rule delay, look for the line a hole writes while the watcher is still settling:
`[wake] "<camera>" settling restarted: readings N min apart after M quiet minute(s)`. N is the distance in minutes
between the two OBSERVED readings around the hole (a minute with sound but no video is not an observed reading, so
the minutes of a video stall are part of N) and M is how many quiet minutes it threw away (a forward jump of the
server's clock looks the same as a dropout, so the line says "readings apart", not "outage"). It is written only when
the hole cost real progress and the minute after it was quiet: a hole followed by an active minute, and a
backward clock step with progress, also send the count back to zero, but silently (a hole before any quiet
minute has nothing to lose). It never changes when the watcher starts watching; it only reports. **It differs
from the `settled` line, which is written once when the watcher starts watching: this one can repeat while
settling is failing**, at most once per camera per 15 minutes of the camera's own minute labels, so a forward
jump or a backward step of the server's clock can put two lines closer together in real time (a backward step
lets one more through, unless its label equals the last line's exactly, which is held back). Restarts held
back by that limit are counted onto the next line (`; K more since the last such line, the longest after M
quiet minute(s)`), but a count still pending when the camera starts watching, or when its sleep window closes, is
never printed. How to read a night: restart lines repeating about every 15 minutes with no `settled` line
after them mean holes keep sending that camera's count back to zero. Read the M values, not only whether lines
appear: M close to 15 means one missing minute each time was all that stood between the camera and the
quiet fallback; the sleep camera may still arm from a persistent live onset. A camera that drops
about one minute in every 15 may never start watching under the quiet rule, including a
secondary camera. Small M values say little
on their own, because a restless
child with active minutes in between would not have settled with every hole filled either. No restart line
and no `settled` line means the child never met either arming rule, the watcher resumed a saved asleep result,
the watcher was still armed from the night before, or only the silent cases above applied. A
run dropped at a gap logs `run ended (readings N min apart)` when that run had taken a ring hold (N is the
distance between the two readings, which is also what a forward jump of the server's clock looks like); a run
ended by a video stall logs `run ended (video not observed; readings N min apart)` instead (since issue #588; N is
the distance in minutes between the last observed reading and the stalled minute that ended the run; it says what
is known and no more, because a forward jump of the server's clock looks the same as a stall that long); a run
that already captured a clip logs nothing when it ends, and neither does a run that never took a ring hold.

## A muted or digitally silent microphone is recorded as a quiet room

**What you see:** for a camera whose microphone delivers *digital silence* (every audio sample exactly zero),
the per-minute sound history (`activity_samples`) shows those minutes as quiet, 0 dB over ambient, instead of
having no sound at all, and the `[sound]` level line keeps printing every 15 seconds with `peak=?dB` (and
`ambient=?dB` until the camera has learned the room's level from real sound: see the first limit below).
Silence on its own never sets off a sound alert.

**Why:** each 200 ms window of audio is turned into a loudness level. A window of exact zeros has no
loudness at all (minus infinity in dB), and until issue #453 the sound detector threw such a window away as
if nothing had arrived. That made a muted or gated microphone look like no microphone: those minutes stored
no sound, a detector reconnecting during the silence could be stopped as "does this camera have a
microphone?", and, worst, the silence between separate noises was skipped, so a few short noises seconds
apart averaged out as one long loud sound and could send an alert (measured in a replay: a sound every 2
seconds with silence between alerted after ~32 seconds; the same sounds with ordinary quiet between them never
did). Now a silent window counts as **heard, and exactly at the room's learned ambient level**: the same as a
moment of perfect quiet. No setting or threshold was added or changed.

**Differs from the neighbouring cases** — the part that is easy to get wrong:

| | Digital silence (every sample 0) | A quiet room (real, faint sound) | No audio arriving at all |
|---|---|---|---|
| Per-minute history | Sound 0, every window counted; a row is written even with no movement | A small excursion around 0, every window counted | Nothing from sound (no row unless there was movement) |
| Alerts | Never on its own (it counts as quiet in the alert's average over the **Sound confirm** time: 4 s by default, 0–30 s) | When a noise rises past the margin | Never |
| Changes the room's ambient level | **No**: silence never lowers it and never teaches it a level (one bounded exception: a long loud sound that ends just before the 45-second rule can still be absorbed a moment into the silence, below) | Yes, continuously | No |
| A quick reconnect ("does this camera have a microphone?") | Not counted | Not counted | Counted when the camera's stream was up; three in a row stop sound detection. A camera that is away is waited for instead |
| Sleep numbers | Quiet, like a quiet room | Quiet unless a noise passes 6 dB over ambient | Decided by the video alone |

In every column a minute with no video is unknown in the sleep numbers, whatever its sound (previous
section).

**Limits, stated rather than hidden:**
- **Silence cannot teach the app the room's ambient level, and can stop it learning one.** The level is
  learned from 25 windows (about 5 seconds) of real sound, taken as their median. A detector that has only
  ever heard silence has nothing to measure against, so its first 25 real windows become the ambient level:
  if that first sound is a sustained cry (a microphone un-muted into a crying room), the cry *is* the
  ambient and that first cry is not alerted. And while no level has been learned, a silence longer than the
  **Sound confirm** time (4 s by default; never less than 4 s, whatever the setting) is treated like a break in the
  stream and starts the learning over, so real sound that only ever comes in bursts shorter than ~5 seconds,
  with longer silences between, may never teach it a level at all: measured in a replay, a cold start
  followed by 9 minutes of 4-second bursts at -30 dBFS with 5 seconds of silence between learned nothing and
  sent no alert. Until a level exists, the loud windows are not stored (there is nothing to measure them
  against) and the silent ones are stored as 0, so those minutes read as quiet ("heard, nothing above
  ambient") although they held loud sound. No sleep number or alert moves because of it (a minute counts as
  noisy only above 6 dB over ambient), and the same stream never taught a level before this change either
  (its silences were breaks in the stream then too); what is new is that its silent windows are stored.
  Storing 0 for silence before any level exists, rather than nothing, is the current design. Fixing the
  learning would mean guessing a floor level, which was rejected: a guessed floor makes every ordinary
  household noise after a silent spell read as loud.
- **Silence never lowers the ambient level.** A silent window counts as a moment exactly at the ambient, so
  the ordinary ~20-second tracking moves the level by exactly nothing on it; only real, quieter sound lowers
  it. Sounds heard between stretches of silence can therefore only raise it: each sound under half the
  margin closes about 1% of the gap to its own level, as any reading does, and nothing pulls it back down in
  between. Measured in a replay: a sound 8 dB over the ambient every 2 seconds, with silence between, for 10
  minutes, moved the ambient from -60 to -52.4 dBFS.
- **A long loud sound can still be absorbed just after it stops.** A sound that stays over the alert margin
  for 45 seconds is folded into the ambient level (the 45-second rule, docs/notifications.md). For a moment
  after a loud sound stops, the alert's average over the Sound confirm time still holds it, so if the sound
  had been over the margin for almost 45 seconds when the silence began, the 45 seconds complete during the
  silence and the sound is absorbed then, raising the ambient to its level: a later cry no louder than it is
  not alerted. Measured in a replay: a sound 30 dB over the ambient for 46 seconds, then silence, was
  absorbed 0.6 seconds into the silence, and a cry 20 dB over the old ambient 10 seconds later sent no
  alert; before this change it did (the silence was a break in the stream, which dropped the loud run). Only
  a sound whose time over the margin ended within about 2 seconds of the 45 is affected (a sound 30 dB over;
  under half a second for one 15 dB over).
- **A sound in the "5 minutes" band can be kept from ever being learned.** A steady sound between half and
  all of the margin is learned after 5 minutes. If silent windows interrupt it and every one of them is
  followed at once by a louder window, each silence that pulls the average under half the margin restarts the
  5 minutes (exactly as a moment at the ambient would), so the sound may never be learned and keeps being
  measured against the old level; before this change the silence was invisible and the sound was learned.
  Seen only in a constructed replay (8.6 minutes, never learned): it needs that exact pattern, every time,
  for 5 minutes.
- **While no ambient level has been learned yet** (normally about the first 5 seconds after a start; see the
  first point), an audible window records nothing, but a silent one records 0.
- **Stored minutes before and after this change differ.** Before it, a minute of silence stored no sound
  (NULL) and a minute with some silence averaged only its audible windows; from the first release after
  0.34.0 a silent window is stored as 0 and included in the minute's sound average, `sound_p75`, `sound_p90`
  and `sound_sd`. Nights already stored are not changed. Anything that compares those columns across time
  (the planned sound-statistics work, ROADMAP §1.4 Phase 2) must not mix rows from before and after that
  release for a camera that delivers silence.
- **The new slow room level (#1394) leaves silence out.** It is recorded for later use and nothing reads it yet. A
  silent window is counted in `sound_silent_windows` instead, so an hour of a muted microphone has no slow level
  (NULL) rather than a wrong one.
- **How often it happens depends on the camera.** On the install it was developed on, G711 A-law audio was
  never digitally silent in about 1.5 million windows (A-law cannot decode to exact zero), so there it
  changes nothing. Muted or gated microphones, and codecs that encode silence as zeros, can. The `[obs]` line's
  `silent=` count shows whether a camera does.

**What to do:** nothing. If a camera's history shows long stretches of exactly 0 sound and its level line
says `peak=?dB`, its microphone is delivering silence: check whether it is muted in the camera's own settings.

## A faulty microphone (a click every few seconds) is ignored in the sleep numbers

**What you see:** a night's sleep detail page says *"The microphone looked faulty for 9h 40m, so its sound was
not counted as awake time. Movement still was."*, and the night shows the child asleep through that stretch
unless the camera saw movement. The night's API answer carries the count as `sound_discounted_minutes`.

**Why:** some camera microphones develop a fault that makes a short, loud spike every few seconds in a silent
room. A minute's loudness for sleep tracking is its loudest moment, so one spike makes the whole minute noisy,
and the night was reported as hours awake for a child lying still. Seen for real on 2026-10-29 (issue #904): a
camera's per-minute loudness went from a median of about 1.5 dB over the room's usual level to 10-20 dB, with every
minute over the line for 9 hours, and the night read "awake from 19:34". Now, when a night is worked out, a minute that rose more than 6 dB over the
room's usual level but whose 75th-percentile loudness stayed within **4 dB** of it is "spikes only", and the
sound of every such minute inside an **8-hour** stretch is ignored when spikes-only minutes are at least **70%**
of the stretch's watched minutes and the camera watched at least **384** of its minutes. Nothing is a setting.

**Differs from the neighbouring cases** — the part that is easy to get wrong:

| | A faulty microphone (spikes in most minutes for hours) | A real cry or noise | A muted or silent microphone (previous section) |
|---|---|---|---|
| Sleep numbers | Its sound is ignored; movement still counts | Counts as awake, also during a fault, when it fills more than a quarter of a minute | Quiet |
| Sound alerts | Unchanged: can still alert | Alerts as before | Never on its own |
| Wake clips | Unchanged | As before | As before |
| Shown on the sleep detail page | One line under the summary | Nothing new | Nothing new |

**Where the numbers came from, and what they assume:** measured on one two-camera installation, over 124
camera-nights (30 days, on copies of that installation's production and staging databases), on **one** faulty microphone. The worst
ordinary night reached 50% (household noise, 82 spike-only minutes in a row while the child slept), the next
worst 39%, and the faulty night's weakest 8-hour stretch 89%. The 8 hours are almost six times the longest
spike-only run any ordinary night had, and six times the longest cluster of real, alerted sound on record (74
minutes). On the
faulty night it removed 96-98% of the invented awake time. That margin rests on one fault and one outlier night,
so it is a first estimate for every other home.

**Limits, stated rather than hidden:**
- **Tonight's live figures get no help for the first hours.** A night's timeline starts 3 hours before the sleep
  window, and no 8-hour stretch can be judged until 8 hours of it exist: about 5 hours into the window (later if
  the camera was not recording in the evening). Until then "Tonight so far" still reads a faulty microphone as
  awake. The finished night, the stored summary and the morning report use the guard.
- **A sleep window shorter than 2 hours never gets the guard**, even long after it ended. Its timeline is the 3
  hours before the window, the window, and at most the 3 hours after it, so it reaches the 8 hours a stretch needs
  only when the window is at least 2 hours long (480 - 180 - 180 = 120 minutes): 01:00-03:00 is guarded, 01:00-02:59
  never is.
- **Last night's figures can still change, either way, until about 3 hours after its window.** A minute whose row
  has not been written yet (the minute in progress, for one) counts as unwatched, and when it arrives it can tip an
  8-hour stretch over or under the 70%. So a provisional night can gain or lose ignored minutes between the nightly
  update's passes and, rarely, a night that was kept `ok` only by the rule below can later become "no one was in the
  bed". The figures are fixed once the evidence is final.
- **A sleep window that includes the middle of the day** can have ordinary daytime noise ignored: measured on
  the same cameras, ordinary days reached 85-91% in some 8-hour stretches.
- **A microphone that is faulty only part of the time** (spikes in fewer than about 70% of minutes) is not caught
  and still adds wake-ups, and a home whose night-time noise is spikier could have real sound ignored.
- **Just before and after a faulty stretch**, a brief sound with no movement, such as a short call-out, can still be
  ignored: an 8-hour stretch reaching into the fault still qualifies. The bound is on *watched* minutes. A
  qualifying stretch needs at least 269 spike-only minutes (70% of at least 384 watched), so with no gap in watching at
  most 144 quiet minutes (30% of 8 hours) fit between the fault and the sound, about 2½ hours. Minutes with no video
  do not count against a stretch, so it can also hold up to 96 of them: with 115 quiet and 96 unwatched minutes
  in between, a sound 212 minutes (about 3½ hours) after the fault's last minute is still ignored. A sound that
  lasts (a raised 75th percentile) is never ignored, at any distance.
- **A parent's corrected times do not change the count.** `sound_discounted_minutes` stays the detector's own, over
  the span it worked out, so on a night corrected to times that lie outside the faulty stretch the sleep page's
  "microphone looked faulty" line can still appear.
- **A ticking clock, or any spiky noise that runs all night, is treated as a fault** on purpose.
- **Never "no one was in the bed" when sound was ignored.** That answer also deletes the night's timelapse frames,
  and on a still child in a bed zone that barely registers movement the ignored minutes may have been the only
  awake time. "We could not see" (a night watched for less than 90% of its window, "no data") is still given as
  before, because it deletes nothing. The cost: an **empty** bed on a camera with a faulty microphone now usually
  reads as a night slept. Before this change such a night read "no one was in the bed" (a fault that started during
  the night and ran to the morning), "no clear sleep" (a fault that ran all evening, so the child seemed never to
  settle) or "no data" (too little watched), depending on when the fault started and how much was watched. Now a
  night watched for less than 90% reads "no data" (also where it used to read "no clear sleep"), and every other one
  reads as slept for the whole window. Answer **No one was in the bed** in the review.
- **Only the sleep detail page shows the note.** The child's card, the stored-night list and the morning report
  have the corrected numbers but not the note (it is not stored).
- **Sound alerts and wake clips are unchanged.** The faulty camera in the incident still sent sound alerts, and a
  wake clip can exist for noise that the night's timeline no longer counts as a wake-up. (On that night the live
  wake watcher never armed, so it made no clips; that is not guaranteed for every fault.)
- **Nights already stored keep their numbers** until they are worked out again (the nightly job re-saves only
  last night, for about 3 hours after the window; an admin can Recompute). The detail page works a night out
  fresh, so it shows the guarded numbers at once, also on a night a parent has corrected.

**What to do:** replace or repair the camera's microphone. Until then, the camera's movement still tracks the night.

## A detector was restarted: `[detector-watchdog]` in the log and in Camera history

**What you see:** a `restart` in **Settings → Logs → Camera history** reading *motion detector getting no
frames (no data for 75s) - motion detector restarted by the detector watchdog* (or the same for *sound … no
audio data*), and in the log one line like

```
[WARN] [detector-watchdog] "Nursery Cam" motion on cam_…-sub: no data for 75s; path ready, 2 reader(s), tracks H264+Opus; probe: video packets arriving (packets, not frames); input tap: last record 74s ago; attempt 1; lever: detector
```

followed by `[INFO] [detect:…] stopped by the detector watchdog (no frames), restarting in 5s`. If it happens
again soon after, a later line says `lever: detector + sub publisher` (or `main publisher`), and the camera
watchdog logs `restarting its sub-stream (Low) at the detector watchdog's request`.

**A row and a `[WARN]` line are written only for what actually happened.** The watchdog asks for the
detector to be stopped, and the request can be refused: the detector is already being stopped, is on its way
back from the main stream to the Low one (#500), or had nothing to signal. Then the history shows **no
restart**, and the log has one line at `[INFO]` instead of `[WARN]`:

```
[INFO] [detector-watchdog] "Nursery Cam" motion on cam_…-sub: no data for 75s; path ready, 2 reader(s), tracks H264+Opus; probe: video packets arriving (packets, not frames); input tap: last record 74s ago; refused 1 in a row (not counted as an attempt); lever refused: the detector was already being stopped, returning to the sub stream, or nothing could be signalled
```

It has the same diagnosis as the `[WARN]` one. The log does not say which of the reasons applied. A refusal
is not counted as an attempt (issue #585): the line counts the refusals in a row instead, and the next try
waits a shorter backoff of its own (point 3 below). On a motion detector that has already had an attempt,
the stream restart is requested in the same step as the stop; then the row says only that (*sub-stream (Low)
restart requested*, never *detector restarted*), the one `[WARN]` line ends `lever: sub publisher; detector
kill refused`, and the step counts as an attempt because something was done. Before issue #578 a refused kill
was recorded as a restart anyway. If the detector's stop request raised an
error (a bug, not a refusal), the `[INFO]` line says `lever threw` instead (in the mixed case above, the
`[WARN]` line ends `detector kill threw`), and the error is reported separately under
`[guard:detector-watchdog:…]` as before.

**Why:** each camera's motion and sound detectors are small ffmpeg processes reading the camera's stream.
One can stay alive and connected while receiving nothing at all. That happened on a real install for 4h45
and 8h43 in one month, silently, until the camera's daily reboot: the stream looked ready, audio kept
flowing, and nothing else was watching the detector itself (issue #369). The detector watchdog checks every
15 seconds whether each running detector's ffmpeg has written anything in the last minute. **It watches
bytes, not movement or sound**: a still, silent room still delivers frames and (silent) audio samples, so a
quiet night never trips it. When one has gone dark, it:

1. restarts **the detector** (it relaunches 5 s later, re-choosing the Low stream if that is available);
2. **motion only:** if that detector goes dark again, also asks the camera watchdog to restart **the stream
   it reads**: the Low sub-stream, or the main stream when the detector reads that (a camera with no
   sub-stream, or a detector that fell back to the main stream). **A main-stream restart briefly interrupts
   live view.** A sound detector is only ever restarted itself: its stream's audio is the audio watchdog's.
   The request is only acted on if the camera is still enabled, detection is still on, the stream is ready
   and the detector is still getting nothing, and it expires after 60 seconds. It is also dropped if the
   detector relaunched onto the other stream before the camera watchdog's next 15-second check reached it; if
   that stream fails too, the request for it comes at the next backoff step in point 3 (2 minutes after a
   second attempt, doubling to 30), not when the dropped one would have expired;
3. backs off between attempts: 1, 2, 4, 8, 16, then every 30 minutes, until the detector has been healthy
   for 5 unbroken minutes. A stop request that is refused, with nothing else done in that step, is not an
   attempt (issue #585): it does not move this backoff on, and it does not count towards the stream restart
   in point 2. While the refusals continue, the next try comes 1, 2 and 4 minutes later, then every 5
   minutes; the first attempt that does something (or raises an error) ends that run.

For a **sound** detector, the watchdog first checks whether audio is arriving on the stream. "No audio on the
stream" leaves the case to the audio watchdog. An inconclusive check (it could not run, or it failed; a failed
run counted as "no audio" before issue #515) is acted on at the second consecutive check, after which the
usual backoff above applies, so a check that keeps failing can cost a sound-detector restart at 1, 2, 4, 8 and
16 minutes and then every 30. The check reads the local MediaMTX and only runs on a stream just reported ready,
so it fails only when the stream drops in between; whether ffprobe exits non-zero when a session drops after
setup, rather than exiting 0 with no packets, has not been verified.

A detector that has not been started yet, is waiting for its stream to come up, or is between relaunches
is left alone, and a new one gets 90 seconds to deliver its first frame. A stream that is not ready (the
camera rebooting, MediaMTX down) is the camera watchdog's job, not this one's.

| Setting (fixed, not configurable) | Default | What it means |
|---|---|---|
| Check interval | 15 s | How often each detector is looked at. |
| Stale after | 60 s | No output for longer than this = dark. A healthy detector writes ~5 times a second. |
| Startup grace | 90 s | How long a new detector gets for its first output. |
| Backoff | 1 min doubling, capped at 30 min | Between two attempts on the same detector. An attempt is a step that restarted the detector, asked for a stream restart, or whose stop request raised an error, so not every attempt has a Camera history row. |
| Retry after a refused stop | 1 min doubling, capped at 5 min | A refusal is not counted as an attempt; it does not advance the backoff above or ask for a stream restart (one exception: limits, below). Counted by refusals in a row; the next attempt ends the run. |
| Recovered after | 5 min | Unbroken health that forgets the attempt count and the refusals. |
| Crash-loop escalation | 3 min | Stream restart asked for when two or more relaunched detectors in a row delivered nothing, with no healthy moment since the last action (the relaunch keeps dying before anyone can judge it). |
| Request expiry | 60 s | A stream-restart request not acted on by then is dropped. |
| Worst case to recover | ~90-105 s | From the last frame to fresh frames, for a stuck detector on the Low stream. Up to ~150 s if it was on the main stream, because a relaunched motion detector waits up to 45 s for the Low stream first. A stuck restream takes ~5-6 minutes (detector first, then the stream). |

**Differs from the neighbouring watchdogs**, which are easy to confuse with it in Camera history: the
**camera watchdog** restarts a stream MediaMTX reports as *not ready* for 30 s; the **audio watchdog**
restarts a camera whose *main stream's audio* stopped for two checks; the **detector watchdog** restarts a
*detector* that stopped receiving while its stream looks fine. Only the detector watchdog's rows say
"detector".

**What a restart resets:** on motion, a motion run that was building up to an alert, and a pending bed-exit
or bed-entry candidate (with the 2-minute pause after a logged exit or entry, so a restart can record a second
exit or entry within 2 minutes of one just logged: a duplicate, not a lost one). The motion detector's belief
about whether the child is in bed, the sound detector's learned ambient level and cooldown, and the motion
alert cooldown (below) are kept. A restarted motion detector also returns to the Low stream if it had fallen
back to the main one after a blip; since #500 a detector on the main stream goes back by itself when the Low
stream is up and the room is quiet (the next section), so this no longer depends on a restart.

**What a restart keeps: the motion alert cooldown (issue #454).** Before #454 every relaunch of the motion
detector started its alert cooldown from zero, so sustained motion could alert again sooner than **Motion
cooldown** after the previous alert. Now the time of the last motion alert is kept per camera, and a motion
alert cannot fire sooner than **Motion cooldown** after it, whatever happened to the detector in between:
- **Kept through:** a camera reconnect or "stream ended", a transport restart, the detector watchdog's kill,
  the return to the Low stream (next section), and the detector being started again by a detection-settings
  save, any camera edit (a rename too), assigning or unassigning the camera, or switching it off and on.
- **Lost when the server (the container) restarts.** Nothing is stored. For a container that restarts every
  night the cost is at most one extra motion alert per camera per restart, and only if motion is sustained
  within **Motion cooldown** of the last alert before it.
- **Which causes mattered at which cooldown.** An ffmpeg exit (a reconnect, "stream ended") and the detector being
  started again (a settings save, a camera edit, assigning, an enable/disable) re-armed the cooldown at **any**
  setting, the default 60 s included. The detector watchdog waits for 60 s of silence before it restarts
  anything, and the return to the Low stream waits for 90 s of quiet, so those two only mattered with a longer
  cooldown (above about 70 s and 95 s). Across 30 days of one house's saved data
  no motion alert pair was closer than the cooldown and no relaunch fell within 60 s after an alert: this is a
  correctness fix, and no stored alert, sleep number or detection event changes because of it.
- **Changing the setting:** the last alert's time is compared with the *current* **Motion cooldown**, so
  lowering it applies from the next frame and raising it extends the wait. **To test motion alerts right after
  changing motion settings, wait out the cooldown (60 s by default) or set a short one**: a settings save no
  longer re-arms an alert (it did, before).
- **An alert that was silenced** (outside the alert schedule, or by snoozing the camera) does not start a
  cooldown, so one can fire as soon as the schedule opens or the snooze ends (unchanged).
- **Hold alerts until asleep (#919, #1037, #922):** held live motion and sound alerts are dropped, not queued, and the hold does not stamp their cooldown. Outside the sleep window the watcher cannot detect sleep, so the hold has no time limit: an evening crying spell or daytime nap can be silent. While a logged nap is running, sound alerts come through, for at most 6 hours and not past bedtime, and only from cameras assigned to that child (#1412). After sleep is detected, a restart in the same window resumes the saved asleep result; before detection, a restart resets the quiet count; the 45-minute countdown is worked out from the recorded put-down, so it does not restart. A saved result for a camera reassigned to another child is discarded at restart. Each night starts unarmed even when the window remains open between nights. Changing the window's start time or the timezone also resets the watcher at once, so held alerts are dropped until it re-arms or the countdown runs out; changing only its end does not (the key is the start time). `alerting_now` still reports true during a hold because it only reads snooze and the Alert schedule. The 45-minute countdown from the put-down, and the range a put-down is looked for in (60 minutes before the window start to 90 after, or the first one up to 3 hours after when none came earlier), are design choices made on one household, not measured. A missed put-down holds alerts until 2 hours 15 minutes after the window starts; a second bedtime attempt more than 90 minutes after the start is not held again; a restart during the put-down can miss it; moving the window start during the evening can leave the put-down outside the range and hold longer; a false put-down inside the range moves the countdown, so an early false one can run out before the child is really put to bed, and that put-down can then alert. With no usable bed zone on the sleep camera a quiet empty room can count as asleep. Put-downs are recorded per camera, so a camera moved from one child to another in the evening carries an earlier put-down with it. Inside the window, a child who cries without settling can be alerted only after it. This is not a safety device. Demo sample events bypass the live alert path.
- **A backward step of the server's clock** (a time-sync correction) silences the frame-diff alert for at most
  one cooldown, counted from the first video frame analysed after the step (at 5 frames a second that is
  immediate; if frames stop for ten minutes after the step it starts at the next frame). The ONVIF and MQTT
  motion alerts still wait the step plus a cooldown (see the gap section above, #582).
  **Known limit:** this is only for a ONE-WAY step. If the clock steps back and is later corrected *forward*,
  the stored time stays at the stepped-back value and the first motion after the correction can alert once
  inside the cooldown; a clock that jumps by hours between consecutive frames can alert repeatedly. Real
  time-sync corrections do not behave like that, so it was left. A monotonic companion time would fix it; not
  done (#582).
- **The sound cooldown is not the same.** It already survived an ffmpeg relaunch (it lives in the sound
  analyser), and still starts again when the sound detector is started afresh by a settings save, a camera edit
  or an enable/disable; the motion cooldown now survives those too. The **ONVIF** and **MQTT** motion sources
  keep their own cooldowns, unchanged.
- **Deleting a camera forgets its cooldown.** A frame still arriving from the stopped detector in that instant
  can store one stray time for the deleted camera (a number, nothing else); not guarded.

**Limits, stated rather than hidden:**
- **A refused stop request is not an attempt, with one exception (issues #578, #585).** The attempt is
  counted before the stop request is made, so that a request that errors or hangs can never cause a retry
  without backoff. Once the request has been refused, with nothing else done in that step, the count is
  taken back and the refusal waits its own backoff (1, 2, 4, then every 5 minutes). A refusal that never
  clears on a sound detector, or on a motion detector before its first counted attempt (for example one stuck
  on its way back to the Low stream), therefore costs at most about 288 `[INFO]` lines a day (the attempt
  backoff's 30-minute cap gives 48), and once the cause clears the first real restart comes within about 5
  minutes and one 15-second check. **The exception:** on a motion detector that has already had an attempt,
  the stream restart is asked for in the same step and *before* the stop request, so that a stop request that
  errors cannot swallow it. A refusal there is part of a step that did something, so it counts as an attempt
  and the backoff doubles exactly as it did before #585; on a camera whose detector reads the main stream that
  restart briefly interrupts live view. This is also what happens to a motion detector that survives being
  killed: its first stop worked, so it stays on the attempt backoff, with up to 48 `[WARN]` lines, Camera
  history rows and stream restarts a day, as before. A refusal before the first attempt, and any refusal on a
  sound detector, is not counted. A **sound** detector's refused stop writes no Camera history row (before
  #578 it wrote a false one), so a sound detector that is repeatedly refused leaves only the `[INFO]` lines.
  A crash loop that follows a refused stop is one step behind on the attempt backoff, because the refusal did
  not count: its first stream-restart request comes at the same time as before (about 270 s after the last
  frame), but the later ones come at about 465, 660, 900 and 1380 s instead of 465, 705 and 1185 s. Both reach
  the same 30-minute cap, and on a detector reading the main stream each request briefly interrupts live view.
  The 5-minute cap was chosen, not measured: no install has been seen with a refusal that lasts.
- **The minutes before the restart are still lost.** Since issue #508 the sleep numbers report those dark
  minutes as unknown ("No data") rather than as quiet sleep (previous section), so a restart shortens a hole
  in the night; it does not fill it.
- **The numbers were chosen, not measured on many rooms.** A camera that delivers less than about one frame
  a minute would be restarted at the backoff cadence (no supported camera does). Nothing assumes a frame
  rate or 300 frames a minute.
- **Sound needs audio on the stream to be restarted.** Before restarting a sound detector, the watchdog
  checks the main stream for audio. A camera that sends no audio at all in a quiet room (G.711 voice
  activity detection, Opus DTX) is left alone, which is right for it. If the check itself fails twice in a
  row the detector is restarted anyway, so a broken check cannot switch this recovery off. A DTX camera that
  sends occasional comfort-noise packets can still pass the check: at most one pointless restart per 30
  minutes.
- **A detector that delivers a little in every minute but never five healthy minutes in a row** keeps its
  attempt count, so it settles at one restart every 30 minutes (one Camera history row each, out of 2,000
  shared by all cameras) instead of churning.
- **The stream check in the log line is a diagnosis, never a decision.** "Video packets arriving" means
  packets reached the stream, not that the detector could decode them, and "no video" cannot be proven by a
  short probe. Nothing is skipped or done because of what it says.
- **A stream restart that is already running when a camera is disabled can still finish**: the same, older
  limit as every other automatic restart (the camera watchdogs, reconcile and the camera settings routes do
  not yet take turns). The detector watchdog never STARTS one after a camera is disabled, detection is
  switched off or a sleep-sampling window closes: all three drop its requests.

**What to do:** nothing, it is self-healing. If one camera shows these rows regularly, include the
`[detector-watchdog]` lines when reporting it (both `[WARN]` and `[INFO]` ones: a camera with `lever refused`
lines and no rows is being refused, not left alone, and Camera history will not show it): the `path`, `probe` and `input tap` fields say where the
stream stopped (the detector's side, or the stream it reads), which nothing could tell before.

---

## Motion detection reads the Low stream, and goes back to it after an outage (`reading the MAIN stream` in the log)

**What you see:** two lines in the log, minutes apart, after a camera has been off for a while (its scheduled
reboot, a Wi-Fi drop, a server restart):

```
[WARN] [detect:cam_…] "Nursery Cam": sub stream cam_…-sub not ready, reading the MAIN stream (more CPU; the motion thresholds were calibrated on the sub); will return to the sub once it is ready
[INFO] [detect:cam_…] "Nursery Cam": sub stream cam_…-sub ready again (3 checks, quiet 95s), returning the motion detector from main to sub (a relaunch: ~5s gap; the bed-transition state resets, the alert cooldown carries over)
```

**Which stream motion detection reads:** the camera's **Low (sub) stream** when it has one and it is up,
because it is far cheaper to decode and it is the stream every motion threshold in Nightlight was measured
on. A camera with no Low stream always reads the main stream, and none of this applies to it. The **sound**
detector always reads the main stream (that is where the audio is).

**What happens when the Low stream is not up:** a motion detector that (re)starts waits up to 45 seconds for
the Low stream, then settles for the main one. The streams of a camera that was off for longer than that come
back within about a second of each other, and the main one is usually first, so this is a race that happens
after any outage longer than 45 seconds, on any install. Before this was fixed (#500) the detector then
stayed on the main stream until its ffmpeg next exited, which could be a day or more, and nothing said so. Main is a different
measurement (a different frame rate, encoder and noise; 15 fps against 10 fps on the cameras the numbers were
calibrated on) and costs more CPU.

**Now:** a detector on the main stream checks the Low stream every 20 seconds, and **switches back when**

| Condition (fixed, not configurable) | Value | Why |
|---|---|---|
| The Low stream was ready on 3 checks in a row | 3 x 20 s | A stream that is up for a moment, or the second it lags the main one after a reboot, must not trigger a relaunch. A check that could not be answered (MediaMTX timed out) counts as not ready. |
| The room has been quiet | 90 s | See the limit below: derived from the bed-exit rules, not typed. |
| At most one switch per | 10 min | A Low stream that keeps dropping must not cost a relaunch every time it comes back. |

The switch is a **normal detector relaunch** (the same one a dropped stream causes): about 5 seconds with no
motion samples, which the sleep numbers show as "No data" for those minutes like any other gap. The bed
transition rules start afresh (a half-seen bed exit or entry is forgotten, and so are "when the bed last
moved" and the 2-minute pause after a logged exit or entry, so an exit or entry that happens within 2
minutes of one logged just before the switch can be recorded where an uninterrupted detector would have
suppressed it). The motion **alert cooldown is kept** (issue #454): a switch does not let a motion alert fire
sooner than the cooldown after the last one, which it did before. The detector's belief about whether the
child is in bed is kept. The relaunch follows the same stop rules as any other: switching detection off, or disabling or
deleting the camera, cancels it.

**Limits, stated rather than hidden:**
- **The room must go quiet first.** The switch waits until neither the bed nor the area outside it has moved
  for 90 seconds (a quiet period longer than the 60 s the exit rules look back for a bed that has just moved,
  plus the 6 s they need to confirm an exit, plus a margin), so a relaunch cannot lose a bed exit. A room
  that never goes quiet (a child playing, a TV in shot) stays on the main stream, as it did before.
- **A half-seen bed exit is not carried over if the camera stops sending frames.** An exit is confirmed by
  the next quiet frame, so a detector that receives nothing for 90 seconds could be switched with one still
  open. A detector that receives nothing is restarted by the detector watchdog (previous section) after 60
  seconds anyway, which discards the same state; this has not been measured on a real stall.
- **The numbers were chosen, not measured.** 20 s, 3 checks and 10 minutes were picked from one house's 64
  second daily camera reboot; for another install they are a hypothesis. None of them is a detection
  threshold, and none changes a number computed on a given stream.
- **Readiness is sampled, not watched.** A Low stream that drops and returns between two checks still counts
  as ready.
- **A switch can land back on the main stream.** If the Low stream drops again in the 5 seconds before the
  relaunch, the detector waits up to 45 s for it again and may settle for the main stream, then tries again
  at least 10 minutes after the last switch. Worst case, a flapping Low stream costs one gap of up to about
  50 seconds per 10 minutes.
- **The 10-minute limit is per start.** Saving the camera's settings, or the 5-minute check finding a
  detector in its relaunch gap, starts the detector afresh and forgets when it last switched.
- **Which stream each minute used is not stored.** The log is the only record; the sleep numbers do not
  say which stream a night's motion came from.

**What to do:** nothing, it is self-healing. If a camera keeps showing the first line and never the second,
its Low stream is not coming back: check the camera's Low-quality stream path in **Cameras → edit**.

---

## Bed exits and entries use one fixed threshold, calibrated in one house (the motion sensitivity slider no longer moves them)

**What you see:** nothing in the log or the screen. The effect is in the sleep numbers: after upgrading to
the version that fixed #368, the number of recorded "out of bed" and "into bed" events on a camera can
change, if its **Motion sensitivity** was not 90.

**Why:** the frame-by-frame motion leg decides "did the bed move" and "did the area outside it move" by
comparing the changed fraction of the picture with a threshold. Until #368 that was the same number the
motion **alert** used, so turning the sensitivity slider (to get more or fewer notifications) also changed
which exits and entries were stored, and a camera that only feeds sleep tracking (MQTT or ONVIF motion, or
motion detection switched off) used a sensitivity whose slider the screen does not even show. Now the alert
keeps the slider and exits and entries use a **fixed 1.19% of the zone** (the value the slider gives at 90).
Sleep analysis reads those rows as the authoritative bedtime and wake evidence, so they must not move when
someone retunes notifications.

**What it changes, stated rather than guessed:**
- **1.19% is calibrated in one house.** Every rule the exits and entries follow (the link windows, the
  6 s confirmations, the 2 minute pause) was calibrated with the threshold at that value (by the setting the
  cameras were on; the setting's history is not stored), on two cameras. The
  saved settings of all the cameras in that house are sensitivity 90, and none of its 4295 stored
  rows has a peak below it, which is consistent with, but does not prove, that they always were. It is not
  derived from your room, and nothing checks it against your camera.
- **Below 90 (the default is 50, 5.15%) the threshold goes down:** movements the old threshold ignored now
  count, which can add exits and entries and can also cancel a pending exit (a movement of 1-5% of the zone,
  such as a child settling, now cancels it, as it does in the calibrated house). The totals can move in
  either direction (a pending exit that used to confirm can now be cancelled, and open an entry instead). **Whether that
  makes your reported sleep better or worse is not known:** nobody has measured an install at the default.
  Even in the calibrated house most of the transitions a person reviewed were judged wrong (sleep analysis
  reduces their effect by grouping them into episodes and checking occupancy), so a different threshold is
  not a step away from a known-good one.
- **Above 90 (up to 100, 0.2%) the threshold goes up**, and transitions can change in either direction
  (for example, a false exit that is recorded holds off a real one for the 2 minute pause).
- **Stored transition history is not rewritten.** Already computed sleep nights can be re-scored with
  [Update past nights](docs/sleep-tracking.md#updating-past-nights-admins) when the saved settings and minute data remain.
- **A noisy room can no longer be quieted for sleep tracking by lowering the sensitivity.** A fan, a
  curtain or infrared noise in the picture used to be tamed that way. Now only the detection zone helps
  (**Cameras → edit → detection zone**), and 1.19% of a small outside area is only a handful of pixels, so
  a zone that leaves little outside the bed gives little protection.
- **The relaunch quiet gate follows both numbers.** The wait before a detector returns to the Low stream
  (previous section) counts movement as the exit rules do, and, on a camera that alerts, also as the alert
  does. At the default sensitivity (50) "quiet" now means under 1.19% in both channels instead of under
  5.15%, so a picture with 1.19-5.15% noise (a fan, a curtain, infrared noise) keeps the detector on the main
  stream for as long as that noise lasts (the return has no forced timeout). A camera with no bed zone that
  alerts keeps only the alert's definition.
- **The alert itself is unchanged:** it fires exactly as before at every sensitivity.

**What to do:** if exits and entries look wrong on a camera, check the detection zone first (draw it over a
real picture and look at what it covers). There is no setting for this threshold. Making it per-room, derived
from the room or exposed, needs real frames to evaluate and is a separate piece of work.

---

## A camera with motion alerts off (or MQTT/ONVIF motion) samples for 3 hours past the sleep window, and no further

**What you see:** nothing on screen. In the sleep numbers, a child whose camera has motion alerts off, or
takes its motion from MQTT or ONVIF, now gets a morning wake found up to 3 hours after the window closes
(before issue #353 its sampling stopped 5 minutes after the window, so the morning departure was never
seen). The server's CPU shows one more low-resolution video decode for 3 hours more each day on that
camera.

**Why:** the motion leg of such a camera runs only to feed sleep tracking, and only while the sleep
window, widened by 3 hours before it and 3 hours after it, is open. That 3 + 3 hours is the sleep
detector's own span (the lookbehind for an early bedtime and the lookahead for a late wake), not a number
chosen for this: the morning departure is searched for, and the night's saved summary is refined, up to
3 hours after the window closes, and nothing past that point can change the night.

**What it changes, stated rather than guessed:**
- **A departure later than 3 hours after the window closes is not seen by any camera.** That is the
  detector's existing limit, not new. Lengthening it is a separate decision that would move numbers on
  every install.
- **The morning review has no *got out / into bed* events past about 3 hours after the window's end for
  such a camera.** The review looks from local noon to noon (plus an hour of lingering-movement evidence
  either side), and the sampling stops before the end of that range. It does not change the night's wake
  time, which is capped at the same 3 hours. A frame-diff camera with motion alerts on samples around the clock and does not
  have this gap.
- **The extra CPU is a relative figure, not measured.** 3 more hours a day (15 hours becomes 18 for a
  19:00-07:00 window) of one ffmpeg reading the low-resolution stream at 5 frames a second. Frame-diff
  cameras with motion alerts on already run all day.
- **The leg starts up to 5 minutes after the 3-hour lead edge** (there is no slack on the start edge; the
  server checks every 5 minutes) and lingers 5 to 10 minutes after the closing edge, so the last minute is
  written.
- **Calibrated in one house.** The 3 hours are the detector's, which were measured on two cameras in one
  house. A child who stays in bed more than 3 hours after the window closes is not measured on any install.
- **The timelapse, wake watcher and wake clips are not widened to 3 hours.** The timelapse records only
  inside the sleep window itself; the live wake watcher (which also decides wake clips) uses the window plus
  5 minutes either side (also for a window that opens between 00:00 and 00:04: its 5-minute lead before
  midnight was missing until #602). A sleep window that leaves under 10 minutes between its end and the next
  start (nearly 24 hours long) never lets that gate close. The watcher still starts each night unarmed
  when the window key changes, including with a true 24-hour window (#922).

**What to do:** nothing. There is no setting for this span. The only ways to avoid the extra decode are to
switch the child's sleep tracking off or to unassign the camera from the child. Turning motion alerts on
does not avoid it: only a frame-diff camera with alerts on runs all day (more decoding, not less), and a
camera with MQTT or ONVIF motion stays activity-only with alerts on, so the span stays.

---

## A wake reported too early after a child climbed back into bed (a very still sleeper, or a camera that sees only big movement)

**What you see:** a wake time earlier than the child really got up, at a *got out of bed* that came
within a minute of a *got into bed*. After upgrading to the version that fixed #598, some past nights' wake
times, wake counts and sleep totals also come out differently when they are worked out again.

**Why:** the bed classifier often logs one climb back into bed as *got out → got into → got out*. The last
marker, seconds after the return, is the same movement read twice, so sleep analysis sets it aside, but only
when something shows the child really is back in the bed. Until #598 that was any 3 minutes of movement in
the bed in the 2½ hours after the return. Now it is **6 minutes of slight movement**: a reading at or above
0.0005 and not above 0.01 (the level at which a minute counts as the child moving), which is what a still
sleeper produces. Bigger movement no longer counts. After a child has got up for the day it is usually a
parent at the bed (stripping it, tidying, reaching in), and counting it let a parent's visit an hour after a
real 07:12 exit set that exit aside, so the night reported 09:27 instead.

Since #914 those minutes are counted only **until the child leaves the bed again**: up to the next *got
out of bed* that is not logged within a minute after a *got into bed* (judged by the times alone, whatever
the bed shows afterwards) and not followed within 20 minutes by a *got into bed* the bed backs up. A minute
after that cannot show the child came back and stayed: by then the bed is empty or someone else is at it.
The minute after the *got into bed* is now excluded too: on 20 November 2026, the first of six
quiet, occupied witness minutes was the child's climb out after the real 06:22 exit. Counting it set that exit
aside and let a later 09:03 exit become the wake on a fresh detail page. The night card still said 06:22
because its stored row was written before that later exit existed. This change covers that shape; stored
nights are not automatically recomputed. An admin can use [Update past nights](docs/sleep-tracking.md#updating-past-nights-admins)
to re-score eligible saved nights. A still sleeper's later quiet, occupied minutes still count, but a still
sleeper can lose one quiet, occupied witness minute. The skip is anchored to the *got into bed* minute,
not the exit: the pair is at most 60 seconds apart, so an exit in the next minute has its own minute
skipped and a later climb-out minute can still count. The measured night's witness falls from six to five,
one quiet, occupied minute short of setting the exit aside again. Of 23 settling pairs with a quiet
minute at +1 or +2 in the replay, 22 were real mid-night stays; the excluded minute is a known cost
for such stays. Replayed over every night with minute readings, 62 on each database: only the measured
night changed.

**What it changes, stated rather than guessed:**
- **6 is measured on two cameras in one house.** Over every stored night of both children there (two
  databases, 200 nights, 2026-10-05), the second exits that really were the wake had 0-3 such minutes in the
  2½ hours and the ones a review confirmed were not had 10 or more. Any threshold from 4 to 10 gave identical
  results there; 6 sits in the middle. Scaling every reading by a third to three times (a tighter or looser
  detection zone) kept those groups at 5 or fewer and 7 or more, so the zone's size matters only a little.
  Nothing checks the number against your camera. The one-minute exclusion was measured on two cameras
  in one house, not elsewhere. Levels are fractions of the painted zone: a noisier room or a larger zone
  can change which minutes read as quiet and occupied. **That split did not hold** (#914): on 2026-10-30 (one child,
  staging, the day after that bed's camera was replaced) the *got out of bed* that was set aside was the real
  wake, and the bed showed 5 such minutes just after the window, 8 an hour later and 10 by nearly two hours,
  every one after the child had left: an empty bed reading faint noise (see "The opposite camera" below). The
  other child's real exit that morning on production was set aside at 6. Replayed over every stored night
  still on record (39 snapshots, 172 child-nights, eight clocks each), no threshold separates the two, so 6 is
  unchanged and the count stops at the next departure instead. On the replayed nights, with that rule, no exit
  known to be the real wake is set aside, none known to be rightly set aside is lost, and no answer changed as
  the morning went on; only those two 2026-10-30 nights change (production 06:58 to 06:02, the right time; on
  staging the wake stays 06:29, now found directly). An answer can still change with the clock: a later trip
  whose return the bed only backs up later in the morning stops ending the count then, and from that moment the
  earlier exit can be set aside (a constructed morning read 06:29 at 07:20 and 07:40 at 08:30).
- **A very still sleeper loses the benefit.** A child who climbs back in and then lies so still that the bed
  shows fewer than 6 such minutes in 2½ hours is treated as having left at that last marker: the wake is too
  early. In that house, a 2½-hour stretch of real sleep showed fewer than 6 in about 1-5% of stretches,
  depending on the child.
- **A child who climbs back in and then really gets up within about two hours** has not had time to show 6:
  the wake lands on the *got out of bed* seconds after the return, not on the later real exit, which the old
  rule did find. On the night this rule was built for, the sixth slight movement came 133 minutes after the
  return.
- **A camera that only ever sees big movement** (its bed readings are either over 0.01 or close to zero,
  for example a zone that does not cover where the child lies) never shows a still sleeper, so this rule
  never sets a marker aside there: the same early wake. Draw the zone over a real picture of the child
  asleep and look at what it covers.
- **It never leaves a night without a wake.** If no later *got out of bed* backs up a departure, the marker
  that was set aside is still used, as before. Since #618 it is also used when the later one is then discarded
  because the bed was strictly quiet for 20 minutes in between (see "A morning wake that changed by itself"
  below). The result is a wrong time at worst, never "still asleep".
  One exception since #700: a marker far earlier than the child usually gets up is not handed back either, so
  such a night can read "still asleep" (docs/sleep-tracking.md, "An exit far earlier than usual does not end the
  night", which also says when that rule is off).
- **Possible regression, unconfirmed:** on one production night (2026-09-05) the wake moved 46 minutes
  earlier, 07:20 to 06:34. The later time had been accepted in the morning review rather than corrected, and
  the bed then shows no slight movement at all for 45 minutes, which fits an empty bed as well as a very
  still sleeper, so which is right is not known.
- **The opposite camera: an empty bed that reads faint noise.** If the camera's picture of an EMPTY bed
  flickers between 0.0005 and 0.01 (infrared noise, a moving shadow), the empty bed looks like a still
  sleeper. **Seen on 2026-10-30** (one child, staging, a camera fitted the day before): from half an hour after
  the wake that empty bed read like a still sleeper on 4.0% of its quiet minutes that morning, against 0.6% over
  the 19 nights before; production, watching the same camera with its own detector, read 5.0% that morning and
  4.0% over its 20 nights before (a median night 0%: a few noisy nights). Whether the new camera is noisier is
  **not proven** (two nights), and the other child's camera, not replaced, shows the same thing, before that
  date too. Since #914 only the noise before the child's next *got out of bed* counts, which was 4 minutes that
  morning, so that night's real exit is found. The minute after a return no longer counts either.
  **What remains:** noise that reaches 6 minutes after that exclusion and before
  the next *got out of bed*, or a morning with no later *got out of bed* in the 2½ hours, still sets a real exit
  aside, exactly as before #914. So does a later real *got out of bed* followed within 20 minutes by a stray
  *got into bed*: the noise also supplies the 3 minutes of movement that make that return look real, the later
  exit counts as reversed and does not end the count (a constructed copy of the 2026-10-30 morning with a stray
  *got into bed* at 07:00 reads 07:40, not 06:29). The wake is then a later *got out of bed* (more than 2½ hours
  later, in the second case), or this one handed back when nothing later qualifies. None of the three is worse
  than before #914.
- **A false *got out of bed* inside the 2½ hours ends the count early** (#914). If the classifier logs a *got
  out of bed* that never happened, with no *got into bed* a minute before it and none it is undone by, a child
  who really did climb back in and lies very still loses the minutes after it, and the wake can land on the
  earlier marker: too early, never blank. Put into a copy of the 2026-09-09 night (the one this rule was built
  for), such a marker moved the wake from 05:17 to 20:44 with the "far earlier than usual" rule off; with it on,
  that rule refused the 20:44 exit and the night kept 05:17 (saving 20:44 as the night's unconfirmed early exit,
  which that rule's history then reads). A false *got out of bed* the child is logged coming straight back from,
  or one logged within a minute after a *got into bed*, does not end the count.
- **Wake times can move either way, and wake counts and asleep/awake minutes move with them.** On the
  measured nights every night that changed moved earlier, and the stretch after the new wake stopped counting
  as sleep (on production nights the wake count went from 8 to 5, 6 to 4 and 3 to 1). That is not a rule: a
  night can also move later, when a real exit the old rule set aside is now found and the old answer was an
  earlier one (for example an evening marker handed back because the real morning exit had been set aside too).
- **Not fixed: an early wake with no stray marker at all.** If the child stirs, only a *got out of bed* is
  logged and the bed then reads empty because the child lies still, the night still ends at that stir. Telling
  that apart needs a way to tell an adult's movement from a child's, which the detector does not have.
  Partly addressed by #700: for a child with at least 10 saved nights with the same wake-time setting, a stir
  far earlier than the child usually gets up no longer ends the night on its own, unless such stirs are no longer
  unusual for the child: 4 or more inside its last 14 nights switch that rule off until they age out
  (docs/sleep-tracking.md, "An exit far earlier than usual does not end the night"). A stir closer to the usual
  time still does.
- **The same check before a mid-night trip is unchanged.** A *got out of bed* within a minute of a *got into
  bed* is also set aside when counting short trips out of bed during the night, and there any 3 minutes of
  movement still count. It probably has the same weakness (a missed trip, not a wrong morning); that is to be
  measured before it is changed. Nor does the other morning check change: a *got into bed* within 20 minutes
  after a *got out of bed* still cancels that exit on any 3 minutes of movement, because "came back and
  stayed" is a different question and #598 did not measure it.
- **Saved nights keep their old answer** on the child's page; the detail view works a night out afresh, so
  for the nights this changes the two can differ until an admin uses **Recompute this night** (docs/sleep-tracking.md,
  "Re-working out a night").

**What to do:** nothing, there is no setting for this. If a reported wake looks too early on a night like
this, correct it in the morning review ("Was last night right?"): that is what the threshold was checked
against.

---

## A morning wake that changed by itself as the morning went on (#509)

**What you saw:** a night's wake time that read one thing early in the morning and a different, later one
an hour or so after. The change came at a fixed moment, about 20 minutes after the last "got out of bed"
the bed classifier logged, not because anything new happened in the room.

**Why:** the wake is "the start of the last stretch of activity" (movement in the bed or out of it, or
sound) unless a *got out of bed* confirms an empty-bed stretch of 20 minutes or more, in which case that exit
is the wake. A child's real exit often leaves no *got out of bed* (movement in the bed zone and outside it at
the same moment), and the exits that are logged later belong to a parent handling the bed. Once the last of
those had 20 quiet minutes after it, it confirmed a gap and replaced the earlier wake. The two nights this
was built around, one child, both on staging and production: 2026-10-05 (true exit 06:19-06:20, shown as
06:25 until about 08:11 and then 07:51) and 2026-09-27 (true 05:49, shown as 05:49 and then, once the later
exit had its 20 quiet minutes, 07:22 on staging and 07:36 on production). It is not only those two: replaying
the 60 nights on record at eight clocks from 10 minutes to 5 hours after the window, the rule changes the
wake on 10 nights on staging and 9 on production, for both children, and several of those also moved with
the clock before.

**What it does now:** a confirmed exit that comes **later** than the start of the last stretch of activity is
set aside when the bed read **strictly quiet for 20 minutes or more** in between and the bed was then not
quiet for **at most 20 minutes** before that exit's own gap began. "Strictly quiet" means every one of those
minutes was observed and under the movement threshold: **a single minute of movement, or a single minute with
no reading, breaks the stretch** (unlike the empty-bed scan, which bridges one isolated minute: this rule
removes an exit, so it asks for stricter evidence). The wake is then the start of the activity; the exit that
was set aside is still stored in the night's shadow wake. **One exception (#618):** if that quiet stretch starts
where an earlier *got out of bed* had been set aside as the tail of a climb back into bed (one logged within a
minute after a *got into bed*, see the entry above), that earlier *got out of bed* is the wake instead. It had only
been set aside in favour of the later exit, which this rule has just discarded. Nothing is set aside on a night
where no run of activity reaches the end of the window (a child already quiet then keeps the exit), on a night still in
progress, when the exit is earlier than the start of the activity, or on a night the bed barely moved
(peak under 0.1: those are the empty-bed check's, and discarding the exit there would turn a real wake into
"nobody slept here").

**Limits, stated rather than hidden:**
- **Calibrated in one house.** The rule was chosen and checked on the same 60 nights of two cameras in two
  rooms, with the owner's corrections on staging as the only truth, and **there is no untouched validation
  set**: the next real mornings are the first out-of-sample test. Staging and production watch the same two
  rooms, so agreement between them is a consistency check, not independent evidence.
- **A microphone that hears the whole house (sound is not per room, and rooms are adjacent) makes the wake
  EARLY**: the "activity" can start with noise from elsewhere, and the later, correct exit is then set
  aside; the wake lands on that first activity, never on no wake at all. A child who fusses, falls back
  asleep for 20 minutes or more and is carried out later is reported at the fuss. So is a child who got out
  of bed, was logged back in (a *got into bed*) and left again later: the scan's own check would refuse the
  first absence because the child came back, but this rule does not look for the return, and that was not
  measured, so it was not guessed at (#618). **Sensitivity matters the same way:** a bed zone that is large, or a
  camera that reads a child stirring in bed as under the movement threshold, produces strictly quiet
  stretches while the child is still there. The one night on record that is exactly this pattern (2026-10-03,
  one child, production: the bed read 0.002 to 0.0098 against a threshold of 0.01 while the child was in it,
  and the real exit was at 07:16) keeps its correct exit only because three isolated minutes in the
  stretch read 0.014 to 0.029. The opposite fault, a bed zone painted so that it never reads quiet while the
  child is away, leaves the rule with nothing to act on: the later exit stands, exactly as before this
  change.
- **Not fixed by this:** a night where the right time is the early one but the bed shows no strictly quiet
  stretch of 20 minutes between it and the later exit (2026-09-16, one child: 06:15 was right, the exit at
  06:46 stands); a stray early exit that a later night's evidence corrects (#610); a night with no confirmed
  exit yet, which still shows no wake until 20 quiet minutes have passed.
- **Nights already stored are mostly not recomputed.** The nightly job keeps re-working a night out until
  its evidence is final (about 3 hours after the window closes), so a night still in that period picks the
  new rule up; after that a stored night keeps the wake it was saved with, and a night a parent has
  corrected is locked from the start. The new rule applies to nights worked out after the update and to a
  recompute. A night that has been worked out again reads the wake from the evidence it has *now*: rows
  older than the 30-day retention are gone.
- **The rule makes the wake clock-independent for one selected exit, not for the whole scan.** The empty-bed
  scan itself can switch to a different gap as the morning goes on (a gap is dropped once more than 20
  minutes of bed activity follow it, and the count grows with the clock), and the rule then judges the new
  gap. The switch is inherited and not fixed, **and the rule does not leave it as it was**: where the scan
  moved from an early exit to a later one, the rule can turn that into the start of the activity and then the
  later exit's own time (a larger move, in the other direction; #618). Replayed over the 60 nights, the share whose
  wake still moved by more than 15 minutes with the clock fell from 12 to 5 on staging and from 17 to 10 on
  production; it did not fall to none, and nights that gain a wake only later (none at first) are counted
  separately and unchanged. Examples on production: 2026-10-01 (one child: 06:09, then 06:55, then 06:09
  again) and 2026-09-19 (the other: 06:34, then 05:49). This shape is still open (#618).
- **The exception (#618) rests on one night.** 2026-10-30, one child, staging: the child got up at 06:29 (the
  owner saw it), a *got into bed* was logged 51 seconds before the *got out of bed*, and the empty bed then read
  faint noise that the climb-back-in check took for a still sleeper (see the entry above; before #914). The night read 06:29
  until about 07:18, when a later *got out of bed* (06:57, the child back in the room) had its 20 quiet minutes,
  and 06:13, the start of the activity, after it. With the exception it reads 06:29 throughout. Replayed on both
  databases (every night still on record, eight clocks), it is the only night the exception changes. No number
  was added or tuned. What it costs, stated rather than hidden:
  - **It can expire.** The scan drops a quiet gap once more than 20 bed-active minutes follow it (a parent at the
    bed later in the morning, the same thing the second shape of #618 describes). No exit is then recorded for
    that gap, and the wake falls back to the start of the activity, as it did before. Seen on a constructed night
    (the early stretch is exactly 20 minutes, eight restless minutes follow, a parent at the bed 07:30-07:42): the
    wake reads 06:29 at 07:38 and the start of the activity by 10:00, where before #618 it read the start of the
    activity from 07:38 on. It is not worse than before at any clock.
  - **A false pair is handed back too.** If the child never left (a stray *got into bed* and *got out of bed*
    while they moved, then lay still), that *got out of bed* becomes the wake where the start of the activity
    may have been the better answer. The bed's readings cannot tell a still child from an empty bed with faint
    noise. The climb-back-in check already hands such an exit back whenever no later one qualifies, so this
    only extends it to a later exit this rule discards.
  - **It can make the wake move later with the clock** on one shape: when the bed was also strictly quiet for
    20 minutes between the start of the activity and that earlier *got out of bed*. Early in the morning the
    wake then reads the start of the activity, and once the later exit qualifies it reads the earlier *got out
    of bed* (it is not checked against this rule a second time). The wake is never later than the exit that was
    discarded, and never more than 5 minutes before the start of the activity (a *got out of bed* can be logged
    up to 5 minutes before the empty stretch it starts, as any morning exit can).
  - **One minute of movement in the bed more than about 5 minutes after that *got out of bed*** starts the quiet
    stretch too late to count as its gap, and the wake falls back to the start of the activity, as before.
  - **It does not fix the climb-back-in check itself**, which read an empty bed as a still sleeper that night.
    It only limits what that costs when this rule runs. A night with no later exit, or one this rule leaves
    alone, is unchanged. (#914 has since changed that check: on that night only 4 of the noisy minutes came
    before the 06:57 *got out of bed*, so the 06:29 exit is no longer set aside and this exception is not
    needed there. It still applies where the empty bed reaches 6 such minutes after the first
    post-return minute and before the later exit.)
- **Where it shows:** the "Woke <earlier time> <later time>" comparison on a night's detail page appears
  only when the two differ, so it disappears on a night where the exit was set aside; the "got out of bed"
  marker is not drawn for it; the child counts as out of the bed from the start of the activity, so a parent
  at the bed afterwards is drawn as the child being out rather than someone in the room; and the morning
  row of the detail page ends at the window end, so an alert or a wake clip between the window end and the
  exit that was set aside is no longer listed there. On a night where the exception hands an earlier exit back,
  the comparison shows the start of the activity and that exit, the marker is drawn at that exit, the child
  counts as out of the bed from it, and the morning review asks **Up between …** when the two are 10 minutes or
  more apart.
- **The window end matters.** The start of the activity can never be later than the window end, and an exit
  is looked for up to 3 hours past it, so the same night can read differently under a 07:00 and a 07:30
  window.

## Short in-bed stirs after a put-down, and missing wake clips

The 2026-11-06 and 2026-11-20 pattern, where a child was put down and then briefly stirred
in the bed but Nightlight said they had not fallen asleep for hours, is fixed for that
shape. The nightly sleep calculation now accepts short, bed-only stirs inside its
15-minute onset search. Faint in-bed blips with a low mean level no longer make the
sound around them count as movement for onset, unless that sound is part of a wake.
The bed movement still uses the bridge allowance, while cleared sound counts as
watched quiet. A child lying awake and murmuring with small movements can still
read as asleep earlier; the put-down is the only bound, and the morning review can
correct the time. The onset search rejects a stretch with cleared sound if it
overlaps any part of a wake. In a murmuring-child probe, sound from 20:09 to 21:30
and faint movement every 4, 5 or 8 minutes kept onset at 21:30. A fan, mobile or
pet with a low mean movement level that does not form a wake can still make onset
read early. The new sound-and-blip rule moved onset earlier on 3/196 staging nights:
20:19 to 19:56 on 12 November, 20:09 to 20:01 on 20 November, and 21:13 to 20:34
on 21 November 2026. It moved 3/194 production nights. None moved later, changed
status, or gained a wake; every unmoved night was identical. The reviewed 20 November
night improved from 9 minutes late to 1 minute late.

For the earlier short-stir bridge, the pre-window guards only inspect the span from onset to the window start. After the
window starts, only the 45-minute settle limit and the occupied-bed check protect it.
On its two databases' changed nights, onset moved 2 to 142 minutes earlier; the two
owner-reviewed nights moved 124 and 151 minutes closer to the reported time. A
separate night changed from a broken 06:16 onset to 20:49. A bed zone that moves
about every 5 minutes all night (a fan, mobile, curtain or pet) can now read as
asleep from the put-down: one probe changed from `no_sleep` to onset 2 minutes
after put-down and 673 asleep minutes. Morning review can correct it.

**Still open:** a one-minute outside-bed reading just above the movement threshold
can appear as an out-of-bed marker without an alert or image. A bed exit needs sustained
movement, so the marker alone does not create an exit. A measured production night on
2026-10-30 had a lone 0.033 reading at the owner's onset; such readings can be real.
The outside-bed rule is left unchanged, and the morning review can correct the time.

**Still open:** **In bed** can land on a visitor's `into_bed` even when the real
put-down was earlier. On the measured sound-and-blip night it changed from blank
to the time a pet or visitor climbed in, 16 minutes after the put-down. The put-down episode
walk stops at a 16-minute gap, leaving that visitor marker as its start. Morning
review can correct it.

**Still open:** **In bed** can be exactly 45 minutes before onset when a put-down
episode started earlier. The 45-minute filter checks each marker before the code
walks back to the episode's first marker. Seen on 2026-11-08 (onset 19:40,
In bed 18:55; markers actually began 18:47), and on prod 2026-11-19 and
2026-10-31. Morning review can correct the in-bed time.

**Still open:** a cry label is written after the alert clip is classified. A
stir bridged while the night is live can be withdrawn a minute or two later when
the label arrives, changing the displayed onset.

**The wake-watcher gap is closed for the sleep camera:** it can now arm from two
consecutive live onset results instead of waiting for 15 quiet minutes. Other cameras
still use the quiet rule. A withdrawn onset does not disarm a watcher, and live onset
can still be wrong; see the wake-recording limits above. The alert hold is off by default
and its inside-window limit remains 45 minutes.
For up to 28 days, "usual" can also mix nights saved under the earlier and newer
onset rules; a comparison can change because of the rule alone.

## A bedtime around a second put-down: a false early one discarded, a real one sometimes lost (#669)

**What you see:** after the update, some nights' **In bed** and **asleep** times are later than they were.
Usually that is a false put-down before the real bedtime being discarded. Occasionally it is a real bedtime
being lost: the asleep time then lands later and the in-bed time on a parent's check of the bed. On some
nights **In bed** now shows nothing where it used to show the false put-down. And on a few nights an in-bed
time well before the child was put down is still reported.

**Why:** a put-down is only believed when the bed then looks occupied: at least 3 minutes with movement in
the bed, however slight (a reading at or above 0.0005), in the 2½ hours after the child settles. Those 2½
hours used to reach forward into the next put-down, so on a night with a false put-down over an empty bed an
hour or two before the real bedtime, the real bedtime's movement vouched for the false one. On 2026-10-10
(staging, both children, corrected by the owner against the timelapse) the stored in-bed times were 100 and
37 minutes early, and one child's night ended at 20:06, when a parent left the room, with 21 minutes asleep,
which was then pushed as the night's report. Since #669 the count stops at the next *got into bed* after the
child settles. A *got into bed* whose neighbouring minutes were both recorded and quiet (one minute of
movement on its own: an adult reaching in) does not stop it. "Quiet" is the sleep timeline's own meaning of
the word, not "the bed did not move": a minute is not quiet if anything moved in the bed, anything moved
elsewhere in the picture (outside the bed zone), or the microphone heard a noise. None of the numbers
changed in #669 (3 minutes, 2½ hours, 0.0005), and there is no setting.

The newer far-early rule adds a separate check after those guards. If a child seems to settle more
than 50 minutes before the configured window, at least one watched minute in 30 must show even a
small bed movement (0.0005 or more). The requirement uses all watched minutes from the settle to
the window start. Evidence stops at the next **non-isolated logged put-down**; a logged blip with
quiet recorded on both sides does not cut it. This cut can remove evidence but never reduce the
requirement. Unwatched minutes do not raise it. Movement elsewhere in the picture does not cancel
a bed reading. This closes
the "exactly 3" escape for far-early onsets: movement in the real put-down's lead-in or after the
window cannot by itself rescue a false earlier one. Within the 50-minute margin, the old limit
remains. The later onset pass skips a far-early put-down only when this new evidence check rejects it.
If an older check rejects it first, the later pass may still place the asleep time at the window start
over an empty bed, with **In bed** blank.

The margin comes from 62 owner-corrected nights in one house: confirmed real early onsets were at
most 50 minutes before the window, while four known false ones were 52, 83, 84 and 117 minutes
early. The 50-minute edge rests on one real night. The evidence rate scales the older 5-9 bed
movements per 150 minutes at its low end; it could not be replayed on the confirmed real early
nights because their minute samples had expired. On 57 completed staging nights, about 18-22%
had fewer than three occupied minutes in their first 46 minutes, and one reviewed night had none
in 117. A very still real early sleeper beyond the margin can therefore be rejected and shown
as asleep only from the window start, late by up to the whole early span. A bed zone seeing only
part of a child, or a window set too late so that every night counts as early, is most affected.
The morning correction flow fixes a late time. This was tuned on two cameras in one house and
has not been measured across other homes.

**What it changes, stated rather than guessed:**
- **Measured on two cameras in one house.** Replaying every stored night on both databases with the cut
  (before the one-minute exception was added): the count fell below 3 for 6 of 51 accepted early put-downs on
  staging and 3 of 52 on production; no in-bed or asleep time moved earlier and no night changed status. Of
  the nights the owner had reviewed, three got much closer to the owner's times (errors of 43, 67 and 127
  minutes became 8, 7 and 5), one got 7 minutes worse, and one got 29 minutes worse (2026-09-20, below),
  which is why the one-minute exception exists. In principle a night can still change status (the "nobody
  was in the bed" verdict depends on the asleep time), and the morning wake can move either way when the
  asleep time moves, because the wake search starts there.
- **A very still child, then a second put-down that is not quiet either side.** If a parent is at the bed
  for a couple of minutes shortly after a real bedtime (or the classifier logs the same put-down twice during
  a stir), and the child lies so still that the bed shows fewer than 3 such minutes before it, the real
  bedtime is discarded: the asleep time falls back to the first long quiet stretch after the window opens, or
  to the second event's own settle, and the in-bed time moves to that second event. On the replay a *got into
  bed* followed an accepted settle within 30 minutes on 5 of 51 staging and 2 of 52 production nights. The
  night that shaped the exception (staging, 2026-09-20, one child) settled about 19:04 and had a one-minute
  parent check at 19:32; without the exception the asleep time moved from 19:04 to 19:33. There is no grace
  period: a duplicate logged a few minutes after the settle cuts just the same.
- **Because quiet includes sound, a household noise next to a one-minute check makes it cut.** Tested on
  the 2026-09-20 shape with a noise from elsewhere in the house (another child's bedtime, a door) added in the
  minute before the check (a constructed case, not a recorded night): the check is no longer alone in a quiet
  stretch, it cuts, and the asleep time moves from 19:04 to 19:33 again. A bedroom microphone hears the whole house, so this is likelier in a noisy home; a
  duplicate logged during a stretch of household noise cuts the same way.
- **A real put-down logged with quiet either side is exempt too.** The exception looks only at the minute either side of the *got into bed*, not at the
  put-down around it. In a quiet house, a real put-down whose movement pauses for a minute at the moment the
  classifier logs it is treated like a parent's glance: it does not stop the count, and a false put-down an
  hour or two before it may still be accepted on its movement if it has enough evidence before the window.
- **In bed can now be blank where it used to show the false put-down.** When the false put-down is discarded
  but the real one settled after the first long quiet stretch after the window opened (a quiet evening over
  the empty bed), the night falls back to that quiet stretch, and no put-down lies close enough before it to
  be drawn as the in-bed time. Before this change the same night showed the false put-down there.
- **The real bedtime's approach still counts for a false earlier one.** The minute or two before the real
  put-down is logged (a parent carrying the child in) is inside the count. On production, 2026-09-17, one
  child: a false 18:48 put-down reaches exactly 3 that way and stays the bedtime, 43 minutes early (staging
  got that night right, because it logged two more *got into bed* that cut earlier). Trimming the approach
  was tried and rejected: it also zeroes a child who is still stirring when the next put-down is logged.
- **Any put-down whose 2½ hours run past the end of the timeline, in progress or not.** The older count is only
  cut once 2½ hours after the settle have been recorded; before that, "not enough of the night yet to
  judge" accepts the put-down, as it always did. The new check still requires evidence when the settle
  is more than 50 minutes before the window. Within that margin, a night in progress can show live
  figures with a false put-down as the bedtime until about 2½ hours after it; figures worked out
  later, and the stored night, use the full rule. **A finished night is not exempt:** a false put-down
  within 2½ hours of the end of the night's window is accepted the same way, and so the real put-down
  after it is never considered. For example a false 05:15 put-down over an empty bed, a real one at 06:00
  and a window ending at 07:00 give a night that is not in progress with 05:15 as the bedtime and as
  In bed. This is how the code behaved before #669 too, so it is a limit that stays, not a new one; it
  needs a false put-down in the last 2½ hours of the window, which the usual evening bedtime is not.
- **Not fixed:** a nap the child was lifted out of without waking (nothing between the nap and bedtime shows
  they woke), and a quiet evening with nothing to break the stillness over the empty bed, which can still be
  read as a child asleep from the window's opening. A camera outage between a false put-down and the next
  put-down still makes the older guard accept it; within the 50-minute margin that can still be the onset.
- **Follow-up:** a far-early put-down rejected by the older occupancy check, or an earlier nap put-down,
  can still hold the onset at the window start in a quiet house. Only a put-down rejected by the newer
  evidence check is skipped in the later onset pass.
- **Saved nights may keep their old answer** on the child's page. A saved night self-updates for up to three
  hours after its window closes; older rows wait for an admin to use **Recompute this night**. The detail
  view can work a night out afresh, so it can differ from the saved card until then.

**What to do:** nothing, there is no setting for this. If a bedtime looks wrong, correct it in the morning
review ("Was last night right?"): the reviewed nights are what this change was checked against.

## An ESPHome radar sensor does not correct a wrong wake time; its answer is only stored (#917)

**What you see:** nothing changes. A child with an ESPHome sensor that reports a heart rate or a breathing rate
gets two extra fields on each finished night, `wake_at_sensor` and `sensor_rejects`, in the saved row and the API
answers. The wake time shown, the other figures, the morning notification and the alerts ignore them.

**Why it only shadows:** the rule sets a camera *got out of bed* aside when the sensor measured a person in at
least 6 of the 10 minutes after it ([docs/esphome.md](docs/esphome.md#the-sleep-shadow-for-comparison-only)).
**The sensor cannot tell a child from an adult.** In a test on six recorded mornings, a parent's readings were put
at the bed for six minutes starting two to four minutes after the real wake (constructed, not a recorded event). On
four of them the shadow wake moved 56, 83, 88 and 91 minutes later; on the other two it did not change (the exit
was not the one the scan used, or nothing later qualified). The 1 m distance limit does not help:
after most real wakes the distance read a steady 57-75 cm over the empty bed. So it would make some nights worse in
exactly the case a parent cares about, and it is kept as evidence until enough reviewed nights show otherwise.

**What else is known about it:**
- **One house:** two children, one sensor each, three reviewed nights. It would have fixed two wake times there
  (they had been 25 and 38 minutes early), both for the same child and sensor, and made none worse. The other sensor read
  only zeros for stretches of 12 to over 200 minutes while the child was in bed; such a sensor sets nothing aside,
  which is the safe direction but says nothing.
- **It behaves like the existing "climbed straight back in" check, on purpose:** an exit it sets aside is used after
  all when nothing later qualifies, so the shadow time can read the real wake early in the morning and a later
  *got out of bed* (the child back in the room) once that one has 20 quiet minutes after it. Those behaviours were
  measured, not redesigned, and are pinned by tests.
- **It is the readings at the time of saving:** a night is saved again for about 3 hours after its window, and
  readings that arrive within that time are picked up. A night already final, or locked by a morning-review
  correction, keeps what it had. The raw readings are deleted after the ESPHome retention (30 days by default); the
  saved value stays, while a fresh look at that night (the detail page) no longer has one.
- **A corrected wake shows it empty.** A night whose wake time you corrected, or marked "no one was in the bed",
  shows both fields as `null` (correcting only the in-bed or asleep time leaves them); the saved row keeps them for
  the comparison, and so do the admin views of the detector's own answer (`?stored=1`, a `raw=1` preview, the reply
  to a Recompute save).
- **Empty means "the sensor could not say", not "no sensor" alone.** Both fields stay `null` when the sensor had no
  reading in the 10 minutes after any exit that could have been the wake (it was off, or disconnected, at those
  times), so a sensor on only in the evening is not counted as agreeing. A sensor reading only zeros does fill them
  in, but can never set an exit aside. `sensor_rejects` counts only the possible wakes the sensor alone set aside.
- **Sensor names and update rates matter:** only sensors named "heart rate", "respiratory rate", "respiration rate"
  or "breath rate" are used, and a sensor that reports less than a few times a minute never counts.

**What to do:** nothing. To help decide whether it should ever act, review your mornings ("Was last night right?")
and compare the three answers with the query in [docs/esphome.md](docs/esphome.md#the-sleep-shadow-for-comparison-only).

## The Bed area editor's picture says it couldn't grab a frame, and keeps saying so (`[snapshot] still frame` in the log)

**What you see:** On one camera's **Bed area** editor, *Couldn't grab a frame* every time, including after
**Try again** or **Refresh frame**, while the camera streams normally. The log has one line like
`[snapshot] still frame for "<camera>": the last ffmpeg grab was stopped but has not exited yet ...`.

**Why:** Requests for a camera's still frame share one grab at a time (#552; see
[The picture behind the Bed area editor](docs/notifications.md#the-picture-behind-the-bed-area-editor)), and
a grab counts as finished only once its ffmpeg has **exited**, not when it was told to stop. The ffmpeg part
of a grab is killed after 8 seconds (with an **Alert image URL** set, it comes after up to 5 seconds of trying
that address, so one grab can last about 13 seconds), and a killed ffmpeg normally exits within moments; until
it does, requests get the killed grab's answer (no frame) rather than starting a second ffmpeg beside it. If it never exits (a process
stuck inside the operating system, which a kill cannot end; not seen so far), that camera's frame stays
unavailable. The log line is written once per stuck grab, the first time a request is turned away by it. A
line followed by a working frame a moment later was only the normal short wait for the exit.

**What to do:** Restart the container. Alert images, the bed exit and entry frames and timelapse frames do not
go through this shared grab, so it does not hold them up, and other cameras' frames are not affected.

## After upgrading, a backup job or another container can no longer read the data directory

**What you see:** Something other than Nightlight that used to read the data directory (a backup or `rsync`
running as a non-root user, another container mounting the same folder with a different `PUID`) now gets
*permission denied*. A named Unraid user browsing the share over SMB may lose access too (not verified). The
log has a line like
`[entrypoint] umask 077; existing entries with group/other access found: 1234; modes: private=700 private/babymonitor.db=600 ...`
on the first start after the upgrade.

**Why:** On purpose (#549). The database keeps every stored secret in plaintext, so by default the container
makes everything in the data directory owner-only (`PUID`, files `600`, folders `700`), and each start takes
group/other access off anything that still has it. Before, it was readable by every account on the host.
The app itself, and anything running as root, are not affected.

**What to do:** Set `UMASK=022` and loosen the existing files once by hand, as root on the host:
`chmod -R go+rX <your data directory>`. Both are needed: `UMASK=022` only affects new files, and nothing
loosens the old ones automatically. Better still, give the other reader the same `PUID`, or run it as root,
and keep the default. See
[Who can read the data directory](docs/operations.md#who-can-read-the-data-directory).

⚠️ **This no longer reaches the database or the secrets (#553).** They are in the data directory's `private/`
folder, which is always `700` whatever `UMASK` says, so another user can read the clips this way but not the
database. A backup job that needs the database has to run as root, or copy the file
`docker exec nightlight node src/scripts/backup-db.js` writes
([Backing up](docs/operations.md#3-backing-up)).

## New recordings belong to user 1700, and the log says "media isolation is off" on some hosts

**What you see:** After upgrading, recordings, clips and timelapses made from then on are owned by uid `1700`
(group `1700`, mode `660`) instead of `PUID`, and a non-root backup job or an SMB user cannot read the new ones
from the folder. Or, on some hosts, the start-up log has
`[entrypoint] warning: media isolation is off: <reason>` and **Settings → Logs → Server** (admins) says "Media isolation: Off"; when the host could not provide it, admins also get a warning at the top of **Settings → About**.

**Why:** On purpose (#553). FFmpeg, ffprobe and MediaMTX parse whatever a camera sends, so they now run as a
separate, unprivileged user and cannot read the database or the secrets. The warning means the container could not
set that up on your host (rootless Docker or Podman, a share that ignores `chmod`, NFS `root_squash`,
`PUID`/`PGID` `1700`, `PUID=0`, a missing capability) and started the old way instead; it never refuses to start.
Files that already existed keep their owner.

**What to do:** Nothing for the warning if you accept the old behaviour; the reason is in the line. To read new
recordings as a non-root user, give that user group `1700`, or run the reader as root. To turn isolation off,
set `NIGHTLIGHT_MEDIA_ISOLATION=0` and re-create the container; the files are handed back to `PUID`:`PGID`
once. Limits that remain either way (the app is not confined, MediaMTX's local API has no password, camera
passwords are in FFmpeg's command line): [Media isolation](docs/operations.md#media-isolation).

## The start-up log warns that something is still at the top of the data directory

**What you see:** `[entrypoint] warning: private layout: something is still at the top of /app/data this start
…` in `docker logs`, on every start, with `[private-layout]` lines just before it naming the file and the reason.

**Why:** Since #553 the database and secrets move into the data directory's `private/` folder, and the move
leaves a file where it is rather than risk it: a **symbolic link** (moving it could break it); a database that
**another process has open** (another container on the same data directory, or a program outside the container),
so it cannot be merged and moved safely; a move between **two filesystems** (`private/` mounted separately, or a
link to another disk), which a rename cannot do; or database checks that took longer than **30 seconds** (a slow
network share). Nothing is lost: the app uses the file where it is, and every start tries again.

**What to do:** Read the `[private-layout]` lines. For a link, put the real file or folder in its place if you want
it protected by `private/`. For another process, stop it, then restart Nightlight. For two filesystems, keep
`private/` on the same filesystem as the rest of the data directory. See
[The private folder](docs/operations.md#the-private-folder).

## The start-up log says a copy was set aside in `private/legacy-…`

**What you see:** `[entrypoint] warning: private layout: a copy at the top of /app/data was set aside in
/app/data/private/legacy-*/ …` once, and a `private/legacy-<date>-<time>/` folder in the data directory.

**Why:** `private/` already had that file (the database, `.jwt_secret`, a Firebase file, a backup, or pictures),
and the top level had another copy: a backup restored to the old place, an older version started on the data
directory, or a new Firebase file dropped at the top level. The copy in `private/` is always the one used; the
other is kept, never deleted, and never merged.

**What to do:** Decide which one you want, as described in
[Two copies of the database](docs/operations.md#two-copies-of-the-database). To replace Firebase files, put the new
ones in `private/`.

## A camera turned off and on again in quick succession, or edited while it is being turned on or off, can briefly run the wrong thing

**What you see:** You turn a camera off and straight back on (or change its settings while the switch is still
working), and the camera runs with a setting it had a moment ago, or a stream that should be off is on. Nothing in
the log is wrong.

**Why:** Turning a camera on or off, and saving an edit, are separate requests that can overlap. Since issue #806
a sub-stream start is cancelled by a switch-off that arrives while it is starting, an address saved while a switch-on
is starting is applied when that switch-on finishes, and a switch-off records "off" before it begins stopping
things. Three overlaps are left as they were:
- An "on" and an "off" sent together end in whichever finishes last.
- A delete or a manual restart that races a switch-off can still start a stream for the camera that stays on until
  you switch the camera off again (the five-minute check skips cameras that are off).
- A switch-on starts motion, sound and recording from the camera's settings as they were when it began, so a
  detection setting saved during those few seconds is picked up at the next five-minute check.

**What to do:** For a stream still running after you switched a camera off, switch it off again. For a setting that
did not take, wait five minutes or save it again.

## The `[entrypoint]` line reports the same number of entries "with group/other access found" on every start

**What you see:** At the default `UMASK=077`, every start logs the same non-zero count, e.g.
`[entrypoint] umask 077; existing entries with group/other access found: 57; modes: private=755 private/babymonitor.db=644 ...`,
and the modes it lists stay `644` (or `777`) instead of becoming `600`.

**Why:** The data directory is on a filesystem that ignores `chmod`: a Docker Desktop for Windows bind mount
(which is what the Compose default `./data` is there), or a CIFS/NTFS mount with a fixed `file_mode`. The
start-up pass finds the same entries each time and cannot change them. The count is what it *found*; a
change that fails with an error is logged as a separate warning.

**What to do:** Nothing in Nightlight can change this. On such a filesystem the protection is its own access
control (the Windows folder's permissions, the share's mount options), so set that up instead. See
[Who can read the data directory](docs/operations.md#who-can-read-the-data-directory).

## An early sleep score gives full marks for duration on a broken night

**What you see:** In a child's first week, a night with hours awake, or hours the camera did not see, can show a full
duration score. The part's figure is the whole time from falling asleep to waking, not the time asleep.

**Why:** Until there are 7 nights to go on, duration is compared with a published figure for the child's age, and that
figure is time in **bed**, as parents reported it. Comparing it with minutes asleep scored ordinary nights close to zero,
so the whole span is used on purpose. Minutes awake still pull the score down through the continuity part, which caps the
total, and a night with missed minutes is marked low confidence. The score is also labelled an early estimate and gets no word.

**What to do:** Nothing. Once there are 7 usable nights to compare with, duration is minutes asleep against your child's own
usual. See
[The early estimate](docs/sleep-tracking.md#the-early-estimate).

## Confirmed bugs (fix pending)

### Compatibility (HLS) mode doesn't play when the app is served over plain HTTP

**What you see:** A camera set to **Compatibility** never shows video (the tile sits on
"Connecting…" then "No signal") when you're reaching Nightlight over an **`http://`** URL —
typically a LAN address like `http://<server-lan-ip>` with no reverse proxy / TLS in front.
**Low latency** (WebRTC) mode on the same camera works fine, and Compatibility works fine once
the app is served over **HTTPS**.

**Why:** MediaMTX's HLS server does a cookie-based check on the playlist request and sets that
cookie with the `Secure` attribute. Browsers refuse to store a `Secure` cookie on an insecure
(`http://`) origin, so the check never completes and every HLS request fails. WebRTC doesn't use
that cookie, so Low latency is unaffected. This surfaced while building the end-to-end tests,
where the same thing broke in-browser HLS until the test stack was served over TLS.

**What to do:** Use **Low latency** on a plain-HTTP LAN setup, or put the app behind HTTPS (a
reverse proxy such as SWAG — see "Running behind a reverse proxy" in [docs/remote-access.md](docs/remote-access.md)), after
which Compatibility works. A proper fix (e.g. having the app strip `Secure` from that cookie when
it's serving over HTTP) is not yet implemented.
