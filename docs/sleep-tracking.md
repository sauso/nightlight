# Sleep tracking

Nightlight can estimate each child's overnight sleep from what their cameras already see and
hear — no wearables, no extra hardware. It's a **sleep-pattern guide, not a medical
measurement**, and (like everything here) never a safety device — see the [safety note in the README](../README.md).

This guide covers setup, the child card and the sleep detail page, how a night is estimated, how to correct it, and the known limits.

## Turn it on per child

The child settings form has a **Profile** card for their name, birthday, photo and colour (one of six, or **No colour**; it is a ring around the child's photo, and the colour of their initials when there is no photo; "No colour" leaves the photo plain), and a **Sleep** card for the controls below. An admin can remove a saved child with the red **Remove child** button at the bottom of the page; the confirmation says it permanently deletes everything for the child and lists the data. Caregivers cannot use that action.

Each child has a **Track sleep** toggle in their settings, with
their own **bedtime** and **wake time**. Turning tracking off stops it entirely. Only an
**admin** can turn tracking on or off, change those times or choose the camera the night is measured
from (a caregiver sees them, greyed out).
A child can have more than one camera; the night is measured from one of them (see
[One camera does the measuring](#one-camera-does-the-measuring)).

Under **Track sleep** there is also **Show sleep score** (on by default, admin only): off hides that child's [sleep score](#turning-the-score-off) and changes nothing else.

An admin can also switch on [Hold alerts until asleep](notifications.md#hold-alerts-until-asleep) under **Track sleep**. It is off by default. Motion and sound alerts are dropped until the watcher detects sleep. Outside the sleep window there is no sleep signal, so the hold has no time limit: an evening crying spell, or a daytime nap nobody logs, may be silent (while a [logged nap](#naps) is running, sound alerts come through). Inside the window, alerts can resume 45 minutes after the child is put to bed even if sleep is not detected, and by 2 hours 15 minutes after the window starts when no put-down is seen ([the full rules](notifications.md#hold-alerts-until-asleep)). These are design choices, not measured safety limits. A restart in the same window remembers detected sleep; a restart before detection starts the quiet count again, but not the 45 minutes. Held alerts are not sent later. Camera-offline alerts continue normally. This is not a safety device.

## What you see

### At a glance, and live

On the **Children** tab, each child card shows last night's total time asleep beneath the name and camera count. A finished night with a score also shows its ring and a word such as "Good" or "Early". While a night is running, the row says **Tonight so far** and shows the time asleep so far, without a score. The list reads each child's night once when opened; the child page below refreshes a running night every three minutes. With tracking off, no usable night or a failed read, the list card shows only the name and camera count. Turning off **Show sleep score** leaves the duration visible and hides the ring.

Each child's page summarises last night in one card — the time asleep, a one-line headline and the
night's [sleep score](#sleep-score) in a ring with its word ("Good"). The times, wake-ups and longest stretch are
on the sleep page, one tap away. While a night is in progress the card updates as **"Tonight · so far"**, so an
early-morning wake appears within a minute or two rather than only after the window closes.
Treat those live figures as provisional: a night in progress is judged only on what has
happened so far, so a bedtime can be revised later in the evening and the morning wake isn't
looked for at all until the night is complete. The settled numbers are the ones on the card the
following day.

- **"Last night" is always the last night that has finished.** The saved summary for a night is
  written by the nightly update, which runs every 30 minutes, so for up to half an hour after the
  window closes (and for as long as that update is refused or skipped, for example for a night you
  corrected in the morning review) there is no saved summary for it yet. The card, and the detail
  page it opens, then show last night **worked out fresh** instead of the night before; once the
  saved summary exists they show that, so the card keeps agreeing with the morning notification.
  Reading the card never saves anything. If the night was not watched enough to score it reads "no
  data" rather than falling back to an older night.

**Asleep waits for the bed to move, while a night is in progress.** A quiet empty room looks the same as a sleeping
child, so the card reads **Not asleep yet** until the bed has moved in at least 3 separate minutes since the room went quiet. That is usually within a quarter of an hour, but a very still child can be shown as asleep late,
sometimes by an hour or more (measured in one house). The finished night is not held back this way. A minute in which
the whole picture changed at once, such as a light being switched, does not count as the bed moving, here or when
Nightlight decides whether a put-down was real. Known limits: a real movement in that same minute is not counted either, and the live
card can still be wrong if the bed zone sees movement while nobody is in it (a pet, a fan, a parent making the bed).

**A long put-down after an empty hour starts the night.** Someone can visit the room, be recorded as putting your child
to bed, and leave the bed empty. So if the bed has hardly moved for an hour (no more than 2 minutes with any movement,
with the camera watching), and then moves in at least 10 of 15 minutes with a put-down recorded, nothing before that
counts as sleep. This applies to bursts starting up to 2 hours after the sleep window opens. On the evening itself the
earlier time can show until about 10 minutes into the put-down. Known limits: a child who lies completely still for an
hour and is then resettled at length is given the later time, and a short, quiet put-down does not count. The numbers
come from one house; correct a wrong night in the morning review.

A bed made before the sleep window opens can look the same. If nothing moves in the bed afterwards, the finished night
reads **No one in the bed**. A bed made *after* the window opens can still read as a night asleep on a camera that
barely registers movement in the bed.

**A late visit does not set the wake time.** If someone comes in after the sleep window has closed, switches a light
on and is recorded as "got out of bed", but the bed had last moved in a burst an hour or more earlier (no more than two
hours before the window closed) and lay quiet since (moving in no more than 3 separate minutes) with no crying detected, the wake is where that movement ended. Inside the window a long
quiet bed is read as a child sleeping still, and nothing changes. Known limits: with no light (broad daylight) the late
time stands, and a child who sleeps completely still past the window and is lifted then is given the earlier time. The
numbers come from one house; correct a wrong night in the morning review.

### In bed, then asleep

On a night where your child was put down a while before they fell asleep
(a bedtime story, a slow settle), the sleep page shows both: **In bed** is the
put-down the camera recorded, and **Asleep** is when the room went quiet. That's the same time the
app has always reported as bedtime. The extra time appears only when "in bed" is at least a minute
before "asleep", so most nights still show one time. If you corrected a night's asleep time, the
camera's "In bed" is hidden and only your time is shown: the recorded put-down belongs to the bedtime
you corrected, so it may not match yours. Correcting only the wake-up time keeps it. If you gave the
**In bed** time yourself in the morning review, yours is shown, beside your asleep time too. A night
saved before 0.35.0 has no "in bed" time on the sleep page until you recompute that night. Those
older rows lack saved settings, so [Update past nights](#updating-past-nights-admins) skips them. A night
you corrected in the morning review is locked against that until the correction is removed (or give
its **In bed** time yourself in the review). The detail page works the night out fresh each time, so
it shows the time straight away.

### "Up between": in the morning review, when the app has two answers

The app works out when a child got up in two ways: from movement alone, and from the camera seeing
them leave the bed. Usually they agree. When they differ by **10 minutes or more**, the morning review
asks **Up between 6:10 and 6:50. When did they get up?** instead of showing one time to confirm. The
10 minutes is the same tolerance the app counts as "right" when it checks a wake time against your
answers.

- **The question has three answers:** **Around 6:10**, **Around 6:50** and **Another time**. Each
  "Around" button records that exact time as your answer; **Another time** opens one empty time field.
  There is no "That's right", because a range cannot be right or wrong as a whole; you pick a time.
- **It is only offered for a finished night you have not answered.** Once you give the real time, the
  review and every other screen show your single time, and a night you marked "No one was in the bed"
  has no range. Nothing is saved for the range itself, and the wake time the app reports is the same
  one as before.
- **It is not on the child's card, the sleep page or the morning report.** Those still show one time.
  This was measured and decided: on 18 nights kept aside for the check, a range would have appeared on 5,
  and on 3 of the 9 nights where the app's single answer was right (33%, over the 25% limit set
  beforehand). A range on a night that was fine is noise, so it is only used where you are being asked
  anyway.

**Known limits.** This is a modest help, not a fix for late wake times. On the 26 nights the rule was
designed on, a range appeared on 7, and the true time lay inside it on 3 of the 5 late nights where it
appeared. On the 18 kept-aside nights it lay inside on 4 of the 5 where it appeared. On the nights that
matter most it often does not appear: a child who stays still has no movement-only estimate, so there is
only one time to show. When a night's two estimates fall either side of noon (possible if your sleep
window ends after midday), the screen asks the normal single-time question instead. All of this was measured on one house's two cameras, and the 10 minutes may suit
another room less well.

### The detail view

Tap the sleep summary for the **Timeline** card: a to-scale bar of
asleep / stirring / awake stretches on a real time axis. Nearby short stirs join visually on the bar;
the underlying times and counts stay separate, and the hover status follows the original segments.
While a night is still going, the bar runs from the start of the night to now
and its right-hand end reads **Now** with the time, not the morning end of the night (tonight's page refreshes every two minutes).
The legend lists only the states present that night. Directly under the Timeline card, a **Timelapse** card plays
**that night's** sped-up video, with its date and length. It sits on the night's own page, not on the child's page, and there is
one per night: step to another night to see that night's. A night without a timelapse (it was too short, the detector saw no one in
the bed, or timelapses are off) shows no card at all. An admin can delete a timelapse from its player; a caregiver can watch and
download it. See [Recording](recording.md) for how many are kept and when one is hidden. Below that, one card with two tabs, **Wake-ups** and
**Room activity**, shows each count and its own rows (with clips or saved frames where available).
The **Wake-ups** count is the same number as the **Wake-ups** figure in the night's summary (mid-night wake-ups only):
the morning wake is listed at the end as **Up for the day** with the time the child got up, and is not counted.
The **Coverage** figure appears only when part of the night was not watched, even by a single minute, and a partial night
is never shown as 100%: the figure is the covered share of the window rounded to the nearest whole percent, then held at
99% (719 of 720 minutes reads 99%, not 100%), here and under **Why this score**. The line is hidden for a fully covered night, so "no Coverage line" means
every minute was watched.
**Up for the day** shows the wake the app kept, and also a wake you gave in the review. It is left off only when the app
set an earlier exit aside as unusually early for this child and no one has confirmed the time (the sleep score calls such a
wake "not certain" too). The first and last hour labels and the markers at the ends of the bar stay inside the card.
There is a way to step back through
roughly the last month of nights: a strip of seven nights (each with its score and a small
colour bar; tap one to open it) that starts at the newest nights, and a calendar button. Pick an older night
and the strip slides to centre on it, so the nights either side are one tap away. The strip is a heat map of the
week, so seven bars sit side by side; the number is always printed too, and a night with no score
shows a dash. A new child sees only the nights that exist. If the strip cannot be loaded it is left out
and the page works without it. A thin line under the page's header takes the colour of the night on
screen (grey when there is no score, or for an early estimate), and the **⋯** button at the right of the
header holds the actions described below. Two moment markers sit on the bar — **got into bed** and
**got out of bed** — and they are deliberately the only two shown: they're the put-down and
the morning departure the night's times were actually derived from. A single camera can see
that something crossed the edge of the bed, but not *who*, so movement in between is reported
as exactly that and never attributed to a person. Where the camera saved a still frame near a
**Room activity** row, the row has a down arrow and opens to show it, so you can see what the
camera saw (older nights have none; see [Bed-transition frames](recording.md#bed-transition-frames-diagnostic-shown-only-in-a-nights-sleep-detail)). A stretch the camera has no data for at
all — a detector restart, a dead connection — shows as its own striped **"No data"** segment
rather than being folded into asleep or awake; it isn't counted toward the reported sleep
duration either, and a night with a long enough gap can come back with less sleep counted, or
occasionally no clear sleep detected, than the raw hours between bedtime and waking would
suggest. **A stretch with sound but no video counts as "No data" too:** a minute is only
counted as watched if the camera's video actually delivered a picture in it (at least one real
frame — any frame rate), and the sound of an unwatched minute is not used, because a bedroom
microphone hears the whole house. So if the video stalls over bedtime, the reported bedtime is
the first quiet minute after the video came back, and a cry during a stall is not shown as a
wake-up from the noise alone. A night more than half unwatched is "no data", and a night is only
ever reported as **"no one was in the bed"** when at least **90%** of it was watched (a fixed
first estimate, not a setting; on a night still in progress, 90% of the part so far), because
that answer also discards the night's timelapse. On a night **still in progress** it is
also never given **before half of the window has gone** (about 01:15 on a 19:30 to 07:00 window; a
fixed fraction, not a setting, 0.5): an hour after bedtime the test can pass for the wrong reason: when
the room reads as active from the moment the child settled, with no movement in the bed, the asleep
stretch is empty and there is nothing for the test to find, and the live "Tonight" card used to say
"No one in the bed" for a child who was in it. Until then the night reads as it otherwise would (awake
from when the child settled, in that case). Until then a bed that really is empty reads as not asleep yet, or as asleep once
something has moved in it (see "Asleep waits for the bed to move" above); the night is decided in full when its window
closes, and the nightly job, its report and the frame sweep only ever see closed nights. The live wake watcher still
starts watching for wakes from the time the card is holding back.
A closed night is judged exactly as before. The 0.5 is a judgment, checked against one house's
stored nights: on 60 nights on each of two databases (two children) the child first stirred a median of
about 104 minutes after the window opened and at the latest 190 and 257 minutes after it, so half the
window is conservative here; another house may differ. A
frozen picture still counts as watched — see
[KNOWN-ISSUES.md](../KNOWN-ISSUES.md), "Minutes with no video are unknown in the sleep numbers".

### Finished nights use the settings they were saved with

Each saved night records what it was worked out from: the camera, the timezone and the sleep window. If one of
those has changed since (the camera was turned off, moved to another child or is no longer the main camera, the
tiles were rearranged, or the window or timezone was changed), the detail page works a **finished** night out with
the settings it was saved with, so it uses the same settings as the child's card. A line above the night says so,
for example "Worked out with the settings this night was saved with (Bed cam, 19:30–07:00, Europe/London), using
today's detection rules". **Show with today's settings** (in the **⋯** menu at the top of the page; the line above the night says so) switches the
page to today's, and the same menu item switches back. The choice is for that night only and is not remembered: another night, a reload, or a Recompute save goes
back to the saved settings. Before, the page always used today's settings, so after such a change a finished night
could show different numbers from its card, or "no data". The morning review uses the same settings as this page
(see [A night whose settings have changed](#a-night-whose-settings-have-changed)).
On a night you corrected, **Show with today's settings** keeps your times and measures the night between them again from
today's camera and window, so the figures, the timeline and the score all describe the same camera. Nothing is saved: the
child's card, and this page once you switch back, keep the figures measured when you corrected it.
If switching views fails, the page keeps showing the previous night and shows an error. Choose the same item in the
**⋯** menu again to retry.

| The night | Settings the detail page uses |
|---|---|
| Finished (its saved window and today's window have both ended), saved settings differ from today's | the saved ones, with the line and the switch |
| Finished, saved settings the same as today's | today's (the same; no line) |
| Still in progress under today's sleep window, even if the saved night's window has ended (for example the wake time was moved later after it was saved) | today's, live, as on the child's card |
| The saved night's window has not ended yet | today's |
| Nothing saved yet, saved before nights recorded their settings, or a record that can't be read | today's |
| Sleep tracking is off | none: "Sleep tracking is off" (no line, no switch) |

The card and the page then share the **settings**, not necessarily every number. The page still works the night
out again from the recorded movement, with today's detection rules and whatever data is still kept, so:
- The **detection rules** are always today's. A night first worked out under earlier rules says so ("…so the
  numbers can differ from the child's card").
- Room temperature, the alert list and wake clips come from the child's cameras today. Movement outside the bed
  comes from the saved camera, like the sleep numbers.
- Times are shown in today's timezone (the one in Settings), even when the line names the timezone the night was
  saved in.

Known limits. For the first three, use **Show with today's settings**, or have an admin
[Recompute](#re-working-out-a-night-admins) the night with today's settings (which saves today's settings with it):
- A new install's timezone is **UTC** until you set yours. Nights saved before you set it keep the UTC window.
- Deleting a camera deletes its recorded movement too, so a night saved from it shows "The camera this night was
  measured from no longer exists…" where today's settings would show another camera's night.
- A night saved while **no camera was on** stays "no data" after a camera is assigned, even if today's settings
  could work it out.
- A night whose minute-by-minute data has **aged out** (kept 30 days) shows "no data" with either settings, while
  the card keeps its numbers. Nothing brings that data back. A night you corrected before then still shows its times and
  totals, with a line saying there is no timeline or wake-up list for it.
- "Finished" means both the saved night's own window and today's window have ended: last night uses its saved
  settings from then on, including the ~3 hours the nightly update may still re-save it. When that update re-saves
  it with today's settings, the page follows.

### Room temperature (optional)

If a camera reports temperature/humidity over **MQTT** (set
up under **Settings → Integrations → MQTT**, e.g. via Zigbee2MQTT — the readings also show on the camera
tile), or you point it at an **ESPHome** sensor instead (the camera's **Room climate** screen; a camera uses
one or the other, see [ESPHome](esphome.md#using-an-esphome-sensor-as-a-cameras-room-climate)), the sleep detail overlays the night's room temperature beneath the timeline, aligned to
the same time axis. A **"Sleep & room temperature"** card compares wake-ups per watched hour of the
sleep window on a child's warmer and cooler nights. It can suggest a pattern, not a cause. It reads
the child's 30 most recent tracked nights with a temperature and watched time (fixed, not a
setting). From the first such night until there are 5 it reads "Collecting nights" with the count
so far. From 5, a room whose temperature varied by less than 1°C across those nights is reported
as "barely changed": that says nothing about sleep, only that the room did not change enough to
compare. Otherwise the nights are split at the median temperature, and the card needs **at least
10 nights in each of the cooler group and the warmer group before it says anything about sleep**
(fixed, not a setting; the figure is a judgement, not a measurement, and counts nights only, so it
is the same in any home or climate). Nights at exactly the median temperature belong to neither
group, so the first comparison needs at least 21 nights (10 cooler, 10 warmer and one at the
median). Until both groups reach 10 the card reads "Not enough nights yet" with how many it has
of each, and shows no verdict and no averages. A warmer or cooler headline also needs the
correlation and the two groups shown to point in the same direction, and both the correlation and
the groups' direction must still hold when any one night is left out. If they do not, the card says
there is a hint but it is not reported as a pattern yet, without showing comparison averages. The
footer shows the number of tracked nights and how many are in each group. The "wake-ups avg"
columns put each group's average hourly rate
onto the same average watched night, so the two columns match what the headline compares. With
equal watched time every night, these are the ordinary wake-up averages. Known limits: the rate is
per watched hour of the configured window, not per hour slept; the card uses stored detector wake
totals rather than later time corrections (#755); and leaving out one night checks single-night
influence, not whether a pattern is causal. Each night's average temperature is rounded to
0.1°C, so in a very steady room where many nights share the median value (all of which join
neither group) one group can stay under 10, and the card keeps saying "Not enough nights yet",
for as long as the room stays that steady.

### Heart rate and breathing (optional)

If the child has an [ESPHome radar sensor](esphome.md) that reports a heart rate or a breathing rate, the sleep screens show them. A child without one sees none of this.

- **On the child's card:** one small line under the headline, such as "82 bpm avg" and "21/min avg", for a night that was scored. Each figure appears only when there is one. The averages cover the time between falling asleep and the morning wake (the whole night so far, while it is running).
- **On the sleep page:** two thin tracks, **Heart rate** and **Breathing**, under the room temperature track on the same time axis, with the average and the lowest to highest figure in the caption (such as "avg 82 bpm · 71–103"). The average is over the time asleep, from falling asleep to waking, even when that starts before or ends after the timeline shown, so the card and the sleep page give the same figure for a night. If the sensor has readings on the timeline but none between falling asleep and waking, the caption shows only the range ("71–103 bpm"), without an average. The tracks cover the whole timeline, so the time before falling asleep and after waking can be on the line but is not in the average. A track needs at least two readings, or it is left out. A **gap in the solid line is a gap in the data**: where the sensor gave no valid reading for about 10 minutes or more, the solid line stops and starts again. A thin **dashed line** joins the two sides so the track reads as one trace, and a small legend, "Estimated: no data was available", appears under the tracks when any dashed line is drawn. The dashed line is a straight join, not a measurement; nothing is drawn before the first reading or after the last.
- **When you hold or drag along the timeline** (a mouse hover on a computer), the bubble also shows the heart rate and breathing at that minute, when there is a reading within 5 minutes of it. The sensor's readings are grouped in 5-minute steps, and each step sits at the average time of the minutes it was measured in, so a reading is never shown before it was taken. Between readings further apart than that, it shows none.

Unlike the room temperature, these come from the sensor's minute readings and are not saved with the night, so a night older than the ESPHome readings retention (default **30 days**, setting `esphome_retention_days`, adjustable from 1 to 365 on the ESPHome settings screen) shows no heart rate or breathing, while the rest of its sleep summary stays. Reading a night never changes it: these figures are not used in the sleep times, the sleep score, the night summary or any notification. They are **sensor estimates from a radar, not for medical use**, and not a safety device. The heart rate in particular has not been validated against anything, and the sensor can read an adult or a pet at the bed as well as the child. [The ESPHome page](esphome.md#heart-rate-and-breathing-on-the-sleep-screens) lists the limits.

## How a night is estimated

### One camera does the measuring

If a child has several cameras, sleep is worked out from their
**main camera**, and an admin can choose which one it is: **Camera used for this child's sleep** in
the child's settings (shown once a child has two or more cameras).
- **Default: Automatic** — the first camera in the order the tiles are arranged on the live grid,
  skipping any that are turned off. This is how every child behaved before the setting existed, so
  nothing changes until an admin picks a camera. With Automatic, dragging the tiles can still change
  the main camera, so anyone may rearrange them but a **caregiver's** move that would change the
  camera a child's sleep or nightly timelapse comes from (for any child whose sleep tracking is on) is
  refused: the tiles go back, a message says why, and nothing is saved. On a child set to Automatic
  with two or more turned-on cameras, a caregiver therefore cannot put another of that child's turned-on
  cameras ahead of the one measuring now, and in a home with one child and two cameras, both theirs and
  both on, no tile can be moved at all, until an admin chooses a camera here (one that is turned on);
  after that the tiles can be rearranged freely. An admin's moves are never refused.
  - **Known limit: the check protects the cameras that are measuring a tracked child now.** A caregiver
    can freely place a camera that belongs to no child, one that is turned off, one of a child whose
    sleep tracking is off, or one that is not first. A later admin action (assigning a camera, turning
    one on or off, deleting one, setting a child back to Automatic, turning sleep tracking on) then
    picks the main camera from that order, exactly as it would from an order an admin had set.
- **Range: any camera assigned to that child**, including one that is turned off. A chosen camera
  that is turned off (or has been deleted) is skipped and Automatic is used until it is back on;
  turning it back on makes it the main camera again. Moving the chosen camera to another child, or
  unassigning it, resets the choice to Automatic.
- Only an **admin** can change it (a caregiver sees it, greyed out). The settings screen says which
  camera the night is being measured from right now.
- **What a change affects.** The camera is looked up each time a night is worked out, so a change
  applies to every night computed afterwards, not only future ones: tonight's figures, the **morning
  review** (always worked out fresh), last night's saved summary while it can still be updated (up to
  about three hours after the wake time), a review correction that saves the night first, and an
  admin's **Recompute**. Older saved summaries (the child's card) keep their saved numbers until an admin uses
  [Update past nights](#updating-past-nights-admins), which re-scores each eligible night with its own saved
  camera and settings. A finished night's **detail page** uses the camera it
  was saved with too, with a switch to today's (see [Finished nights use the settings they were saved
  with](#finished-nights-use-the-settings-they-were-saved-with)); a night saved before nights recorded
  their camera uses today's. An admin's Recompute can instead use the camera a night was saved with:
  see [Using the settings a night was saved with](#using-the-settings-a-night-was-saved-with).

The others carry on streaming, alerting and recording as normal; they just don't affect the numbers.
The nightly timelapse is taken from the same main camera.
This is deliberate: if every camera were combined, the *noisiest* one would decide the night — a
camera facing the doorway would push bedtime later and add wake-ups that never happened, with nothing
saying which camera was responsible. The night's detail view names the camera it measured from. Room
temperature and humidity are the exception and still come from every sensor in the room, because
those are averaged rather than combined.

### How it estimates

Across the night it builds a per-minute movement + sound timeline from
the child's main camera: falling still for a sustained stretch reads as falling asleep,
sustained movement or witnessed noise reads as an awakening (brief stirs don't count; a microphone that looks
faulty is handled separately, see [A microphone that looks faulty](#a-microphone-that-looks-faulty)). On a completed
night, a short recorded exit-and-return can also count as an awakening even when it's too brief
to show up as sustained movement on its own — as long as the bed is confirmed quiet in between
and later bed movement supports the return. This only applies to trips of one to twenty minutes,
with at least a minute of quiet bed time in between; it updates wake-ups, awake time, and the
longest sleep stretch, but live figures and wake-clip recording still use the plain movement rule
described earlier in this section. If you've painted
a **bed zone** on the camera — the same area that scopes motion alerts — it also tracks
movement **outside** the bed and lists it separately, which catches a morning wake where the
child has already left the bed. Draw the zone so it comfortably contains the child **including
where their head ends up** — a zone that cuts through a sleeping child makes their own rolling
over register as movement outside the bed, and can stop a real climb-out being recognised.
Only clearly-outside-the-bed movement is listed; faint changes (a shadow, the camera's
night-vision adjusting) are ignored rather than reported as someone in the room.

### Bedtime is a guide, not a boundary

Real bedtimes move night to night, and you shouldn't
have to edit the setting each evening. The bedtime that gets reported is the one the camera
actually saw — the **put-down**, and the child settling after it — whether that happens before
the window opens or an hour into it. If your child was already asleep **before** the window,
that sleep is counted and the night's timeline starts at the real bedtime rather than at the
setting. Either way it only happens when the camera saw the child actually **put into bed** —
a quiet room on its own is never read as a sleeping child, and neither is a *put-down* on its
own: the bed also has to go on showing signs of being occupied afterwards. A sleeping child is
never perfectly still for hours — they move a little, repeatedly — so a bed that stirs once and
then nothing is an empty one, and the bedtime it seemed to start is discarded. The same applies at the other end: a morning wake
is still found if it comes after the configured wake time.

After a put-down, a brief stir in the bed no longer restarts the 15-minute search for sleep.
Nightlight can bridge a stir of up to 2 minutes, with at most 3 bridged minutes in one
15-minute stretch. There must be a watched quiet minute on both sides of each stir, some
movement in the bed, and no crying label or movement outside the bed during it. A nearby
sound can be part of the same stir and uses the same limits. Bridged minutes do not count
as watched quiet minutes. The asleep time is the first watched quiet minute in the stretch.
This applies only after a recorded put-down; the search without one is unchanged.

For this put-down search, faint in-bed blips with a low mean level no longer make
the sound around them count as movement for onset, unless that sound is part of a wake.
Here faint means a bed movement peak above 0.01 and at most 0.1, with a mean level at
most 0.002 and no outside-bed movement. The bed movement itself still uses one of the
3 bridge minutes; sound cleared this way counts as watched quiet. Real movement or a
crying label within 2 minutes still witnesses sound, and an outside-bed reading is
never a faint blip. A candidate stretch containing cleared sound is rejected if it
overlaps any part of a qualifying wake, so settling is not relabelled as a wake.
These measured values come from two cameras in one house, without a natural dividing line:
movement levels are fractions of the painted zone, so zone size and camera distance
affect them. They have not been measured elsewhere.

For this sound-and-blip change, the whole-night comparison moved onset earlier on
3 of 196 staging nights and 3 of 194 production nights. In staging, the moves were
20:19 to 19:56 on 12 November, 20:09 to 20:01 on 20 November, and 21:13 to 20:34
on 21 November 2026. The reviewed 20 November night moved from 9 minutes late to
1 minute late. None moved later, changed status, or gained a wake; every unmoved
night had an identical result. Other differences can start from the new onset on,
including after the old onset.

The earlier short-stir bridge limits were set from one child's camera in one house and have not been measured
elsewhere. A child lying awake and still, moving in the bed only briefly while the room
is otherwise quiet, can be shown as asleep too early. On the two databases' changed
nights for that earlier bridge, onset moved 2 to 142 minutes earlier; the two owner-reviewed nights moved
124 and 151 minutes closer to the reported time. Another night changed from a broken
06:16 onset to 20:49. The put-down is the only bound. A noisy room whose only movement is faint
bed readings can still bridge. A bed zone over periodic movement from a fan, mobile, curtain or pet,
or a parent patting the child without enough movement outside the bed, can make it apply
too often. In one probe, movement about once every 5 minutes all night changed
`no_sleep` to an onset 2 minutes after the put-down and 673 minutes asleep.
In a separate murmuring-child probe, sound from 20:09 to 21:30 with faint movement
every 4, 5 or 8 minutes kept onset at 21:30 with the wake-overlap check. A fan,
mobile or pet with a low mean movement level that does not form a wake can still
make onset read too early.
[Correct a wrong asleep time in the morning review](#correcting-a-night).
If a cry label is added after the alert clip is analysed, a stir bridged live can
be withdrawn a minute or two later when that label arrives.
The pre-window guards only examine the time between the proposed onset and the window
start; when onset is after the window start, the 45-minute settle limit and the occupied-bed
check are the remaining protections. That occupied-bed check may initially accept a live
onset because its 150-minute observation period is unfinished, then withdraw it later.

Nights worked out before this change keep their saved figures until recomputed individually or with
[Update past nights](#updating-past-nights-admins). The sleep
detail page works a night out afresh, so it can differ from its saved card. For up to 28
days, the child's "usual" can mix nights worked out under both rules. A comparison may
then say "more sleep" or "more wakes" because of the rule change alone.

Only movement **before the next put-down** counts towards that occupied-bed check: a later bedtime
never vouches for an earlier one. So a *put-down* the camera got wrong an hour or two before the
real one, with the bed empty in between, is discarded rather than reported as the bedtime (it used
to be accepted on the real bedtime's movement, and could even end the night in the evening when a
parent then left the room). A *got into bed* with recorded quiet in the minute either side of it (at
most a lone minute of movement, such as a parent reaching in) is not treated as a new put-down for
this. "Quiet" there means the same as everywhere else in the timeline: no movement in the bed, no
movement elsewhere in the picture, and no noise. There is no setting for any of it. That older
check still asks for at least 3 minutes with movement in the bed, however slight, in the 2½ hours
after the child settles.
For a put-down whose settle is **more than 50 minutes before the window**, Nightlight also needs
about one minute with a small bed movement per 30 watched minutes through to the window start.
Only movement before the next **non-isolated logged put-down** counts as evidence: an isolated blip
with quiet recorded on either side does not cut it. The requirement still uses the whole watched
span to the window start, so a later put-down can remove evidence but never lower the requirement.
A minute without video does not raise that requirement, and movement elsewhere in the picture does
not cancel a bed movement. Within 50 minutes, the existing checks still apply. This extra check
stopped false early bedtimes on an empty-looking bed, including one live night that otherwise said a
child was asleep before they were put down. It does not catch every case: a put-down that an older
check rejects first can still leave the asleep time at the window start over an empty bed.

This is a cautious estimate from two cameras in one house, not a measurement of the confirmed real
early nights: their minute samples had already expired. The 50-minute margin rests on one confirmed
real early night. About 18-22% of 57 completed nights had fewer than three small bed movements in
their first 46 minutes. That figure is a proxy for quiet early sleepers, not this rule's rejection
rate; one reviewed night had none in 117 minutes. A child who truly falls
asleep more than 50 minutes early and lies very still may therefore be shown as falling asleep at
the window start, late by as much as the whole early span. This is most likely if the bed zone sees
only part of the child, or the window is set so late that every night counts as early. You can
[correct the asleep time in the morning review](#correcting-a-night). If your child is usually
asleep more than 50 minutes before the window opens, move the window start to their usual bedtime.

**Known limits** (details, and the nights they come from, in [KNOWN-ISSUES.md](../KNOWN-ISSUES.md)):

- A very still child whose bedtime is followed by a second *got into bed* that is not quiet either
  side (a parent at the bed for a couple of minutes, the same put-down logged twice, or a one-minute
  check with a noise from elsewhere in the house beside it) before the bed has shown 3 such minutes
  loses that bedtime: the in-bed and asleep times move later, to that second event or after it.
  There is no grace period: this holds a few minutes after the child settles as much as an hour.
- The other way round: the **real** put-down, if it happens to be logged with quiet either side (a
  quiet house, a put-down that pauses), is not treated as a new put-down either. A false earlier
  one can still be believed if it is within the 50-minute margin or has enough earlier bed movement.
- Where the false put-down is discarded but the real one settled after the window had already
  opened on a quiet evening, the **In bed** time can now show nothing on a night where it used to
  show the false put-down.
- The parent's approach in the minute or two before the real put-down still counts for a false
  earlier one under the older occupied-bed check. Within the 50-minute margin, a false put-down
  with exactly that much movement can still be believed.
- The older check needs the 2½ hours after a put-down to have been recorded. A put-down closer than that to
  the end of what has been recorded is believed without that check, but a far-early one still needs
  pre-window evidence. Within the 50-minute margin, a false put-down can show as tonight's bedtime
  for up to about 2½ hours after it while a night is in progress, and the figures worked out
  after that use the full rule. The same is true of a night that has ended, for a put-down within 2½
  hours of the end of its window: a false one over an empty bed there is kept as the bedtime, and a real
  one after it is not looked at.
- Not fixed by this: a nap the child was lifted out of without waking can still be taken as the
  start of the night, and on a quiet evening (no household noise to break the stillness) an empty
  bed can still be read as a child asleep from the moment the window opens, for example when a
  discarded false put-down came first. That is still later, and closer to the truth, than the false
  put-down it replaces.

### When sound counts as awake

A bedroom microphone hears the whole house. A brief sound-only minute counts as activity when
the room also moved within two minutes, or a saved alert clip from that camera was labelled
as crying within two minutes. After sleep begins, a stretch of **20 or more consecutive minutes**
of sound also counts as awake without nearby movement: a child may be awake but still or out of
view. That exception does not apply while Nightlight looks for sleep onset at bedtime. Previously,
later noise alone could count as awake even when it was brief. Movement still counts on its own.
A sound-only minute that stops counting is not stirring either: stirring remains a measure of
movement in the bed.

Nightlight analyses **alert clips only**, on the device. The per-camera **Save a clip when
triggered** option (`detect_record_clips`) is off by default. A cry without an alert clip, or
one the model misses, falls back to the movement rule. Labels live with alert history; after
an event is removed by retention, recomputing that older night can no longer use its cry label.
Turn off **Listen for crying, coughing and talking in alert clips** to ignore stored cry labels
as well as stop new analysis. Stored nights are not recomputed on upgrade unless an admin uses
[Update past nights](#updating-past-nights-admins), so expect a one-off
step in the sleep-score trend as newly worked-out nights use the changed rule.

### A microphone that looks faulty

Some camera microphones develop a fault: a short, loud click or bang every few seconds while the room
is silent. Every minute then looks noisy, and the night would be reported as hours awake while your
child lay still. So when a night is worked out, the sound of a minute is ignored when the minute was
loud only in **brief spikes** (most of the minute stayed quiet) and such minutes make up at least
**70%** of the watched minutes of an **8-hour** stretch. A crying episode, even one that comes and
goes, is normally far shorter than that; the fault this was built for ran all night.

- **Movement still counts** in those minutes, so a child who stirs or gets up is still seen.
- **A sound that lasts is not discounted as a microphone fault.** A stretch of 20 or more
  consecutive minutes also counts as awake after sleep begins, even without nearby movement
  or a cry-labelled alert clip.
- **Once the microphone is fixed or replaced**, its sound is considered again under the sound
  rule above.
- The night's detail page says so under the summary, for example *"The microphone looked faulty for
  9h 40m, so its sound was not counted as awake time. Movement still was."* The night's API answer
  carries the count as `sound_discounted_minutes`: the minutes between falling asleep and waking whose
  sound was ignored (0 on an ordinary night, `null` on a night with no sleep to count). On a night
  whose times you corrected in the review the count does not change: it stays the count for the
  stretch the detector worked out, not for your corrected times, so the line can mention a faulty
  stretch that lies outside the times shown.

There is no setting. The fixed numbers: a minute counts as spikes only when it rose more than 6 dB
over the room's usual level but its 75th-percentile loudness stayed within **4 dB** of it, and an
8-hour stretch is only judged when the camera watched at least **384** of its minutes (80%). They were
measured on one two-camera installation, on one faulty microphone and 30 days of ordinary nights: no
ordinary night came close (the worst reached 50%), and on the faulty night the guard removed nearly all
of the invented awake time.

Known limits:
- **Tonight's live figures** get no help until the night's timeline holds 8 hours. It starts 3 hours
  before the sleep window, so that is about 5 hours into the window (later if the camera was not
  recording in the evening). Until then a faulty microphone still reads as awake in "Tonight so far";
  the finished night is worked out with the guard.
- **A sleep window shorter than 2 hours never gets the guard**, even after it has ended: the night's
  timeline (3 hours before the window, the window, at most 3 hours after it) only reaches 8 hours when
  the window is at least 2 hours long. A 01:00-03:00 window is guarded; 01:00-02:59 never is.
- **Last night's figures can still change, either way, until about 3 hours after the window.** A minute
  whose reading has not been saved yet counts as unwatched, and when it arrives it can tip an 8-hour
  stretch over or under 70%, so between the nightly updates a night can gain or lose ignored minutes.
  The figures are fixed once that evidence is final.
- **A sleep window that includes the middle of the day** (a day sleeper, a nap window) can have
  ordinary daytime noise ignored: daytime noise can be spiky enough to look like a fault.
- **The numbers come from one installation.** A microphone that is faulty only some of the time (in fewer
  than about 70% of minutes) still adds wake-ups, and a home whose night-time noise is spikier than
  that installation's could have real sound ignored.
- **Just before and after a faulty stretch**, a brief sound without movement (a short call-out) can
  still be ignored, because an 8-hour stretch reaching into the fault still counts as faulty. That is
  for up to about 2½ hours (144 minutes) when the camera watched throughout. Minutes with no video
  don't count against the 8 hours, so if the camera also lost video for up to 96 of them (a reboot or a
  stall inside that stretch), it can reach up to about 3½ hours (212 minutes). A sound that lasts is
  never ignored.
- **A ticking clock, or any spiky noise that runs all night, is treated like a fault**, on purpose: it
  isn't your child.
- **Only the detail page shows the note.** The child's card and the morning sleep report show the
  saved summary, which has the corrected numbers but not the note.
- **A night is never reported as "no one was in the bed" when sound was discounted or an unwitnessed
  sound-only minute stopped counting**, because that answer
  also deletes the night's timelapse frames and the ignored minutes may have been the only sign of a very
  still child. A night watched for less than 90% of its window still reads "no data", as before, because
  that answer deletes nothing. The cost: an empty bed on a camera with a faulty microphone now usually
  reads as a night slept. Before, depending on when the fault started and how much was watched, such a
  night read "no one was in the bed", "no clear sleep" (the fault ran all evening) or "no data"; now a
  night watched for less than 90% reads "no data" and any other reads as the whole window asleep. If that
  happens, answer **No one was in the bed** in the night's review.
- **Sound alerts and wake clips are unchanged.** A faulty microphone can still set off sound alerts, and a
  wake clip can exist for noise the night's timeline no longer counts as a wake-up.

More detail, and why the numbers are what they are: [KNOWN-ISSUES.md](../KNOWN-ISSUES.md#a-faulty-microphone-a-click-every-few-seconds-is-ignored-in-the-sleep-numbers).

### Getting up for the day

The morning wake is the point the bed empties and stays empty, rather
than the last movement seen in it — otherwise a parent stripping the bed an hour later would be
reported as the child waking. A single stray minute of movement in an otherwise still bed (an adult
reaching in for a toy or a blanket) does not restart that count; several minutes together do, because
that is a person at the bed rather than a passing arm. The wake is only accepted where a recorded
**got out of bed** backs it up, so a quiet spell alone can never end the night early.

A *got out of bed* that comes after the morning's activity has started does not move the wake later
when the bed was strictly quiet for **20 minutes or more** in between: the child most likely left
during that quiet stretch, and the later exit is someone at the bed. The wake is then the start of the
activity. If a *got out of bed* at the start of that quiet stretch had been set aside as part of
climbing back into bed (next section), that one is the wake instead. Both rules, the nights they come
from and their limits are in [KNOWN-ISSUES.md](../KNOWN-ISSUES.md), "A morning wake that changed by
itself as the morning went on".

### A child who gets out and climbs straight back in has not got up

If a *got into bed* follows a
*got out of bed* shortly after, the night carries on rather than ending there — and so does a second
*got out of bed* logged within a minute of that return, because climbing back into a bed and leaving
it again inside a minute is one movement being read twice, not two trips. This matters most for a
very still sleeper: once they settle, their bed can look identical to an empty one for hours, so a
false exit shortly after bedtime would otherwise be reported as the end of the night.
That second *got out of bed* is only set aside when the bed then shows a **still sleeper**: at least 6
minutes of the slight movement a sleeping child makes (too small to count as the child moving) in the
2½ hours after the return. Bigger movement at the bed does not count, because after a child has
really got up that is a parent stripping the bed, tidying or reaching in: counting it once turned a
real early-morning wake into one more than two hours later.
The minute after that *got into bed* does not count as proof the child stayed:
it can be the child's climb out after a real exit. The skip follows the *got into bed* minute,
so if the exit lands in the next minute, that is the skipped minute. Later quiet, occupied minutes still count,
so a child who did return and settle can still have that short exit set aside.
Those minutes are only counted **until the child leaves the bed again**: up to the next *got out of
bed* that is not logged within a minute after a *got into bed* (judged by the times alone) and that
the child does not come straight back from (a *got into bed* within 20 minutes, with the bed then
occupied). After that the bed is empty or someone else is at it, so slight movement there says
nothing about whether the child stayed.
A qualifying short trip can still be counted as a wake-up within that same continuing night — see
[How it estimates](#how-it-estimates). It can miss a trip that's interrupted by a data gap or a stray reading,
and it cannot tell an adult's visit to the bed from the child's own trip out of it.
**Known limit:** a genuine departure less than a minute after a *got into bed* is read the same way
when the bed then shows a still sleeper (6 or more of those minutes), because the two are not
distinguishable from what the cameras record. Where that is the only *got out of bed* of the night it
is still used, so the night is not left with no wake time (unless it is far earlier than your child
usually gets up: see [the next section](#an-exit-far-earlier-than-usual-does-not-end-the-night)); where
a later one exists, the later one is reported instead, unless that later one is itself set aside
because the bed was strictly quiet for 20 minutes in between (previous section): then this one is used,
but only when it sits at the start of that quiet stretch and is not far earlier than your child usually
gets up. Otherwise the start of the activity is reported, as before.
A genuine departure followed only by a parent at the bed (bigger movement) is no longer set aside: it is found.
**Known limit:** a child who climbs back in and then lies stiller than that (fewer than 6 minutes of
slight movement in those 2½ hours), or a camera whose detection zone only ever registers bigger
movement, is treated as having left at that second *got out of bed*: the wake is reported too
**early**, not left blank (again unless it is far earlier than usual, next section). The 6 was
measured on two cameras in one house. The count alone cannot tell a still child from an empty bed
(see the next limit), and nothing checks the number against your camera; see KNOWN-ISSUES.
**Known limit:** a camera whose picture of an **empty** bed flickers with faint noise can look like a
still sleeper. On one night after a camera was replaced, the child had left and the empty bed still
showed 8-10 such minutes by later in the morning; all but 4 came after the child's next *got out of
bed*, so they no longer count and the real exit is the wake. The flicker can still set a real exit
aside when it reaches 6 minutes before the next *got out of bed*, when no later *got out of bed*
comes within the 2½ hours, or when a stray *got into bed* follows that next *got out of bed* within
20 minutes (the flicker also makes that return look real, so the count does not stop there). The
wake is then the real exit if nothing later qualifies, or if the later *got out of bed* is set aside
as described above; otherwise it is that later one. None of these is worse than before.
As the morning goes on, the answer can still change: when a later trip's return is only backed
up by the bed later on, that trip stops ending the count and the earlier exit can be set aside from
then.
**Known limit:** a *got out of bed* the camera logged by mistake in those 2½ hours (no *got into bed*
just before it and none soon after) also ends the count. A child who really did climb back in and
lies very still can then be reported up at the earlier *got out of bed*: too **early**, never blank.

### An exit far earlier than usual does not end the night

A sleeping child and an empty bed can look the same to the camera. So one false *got out of bed* in
the evening, followed by a child lying still, used to end the whole night there, and the card and the
morning notification could say "asleep 58 min" for a ten-hour night.

Now each possible wake is compared with **when this child usually gets up**: how long before the end
of the sleep window the wake times of their earlier saved nights were. A *got out of bed* much earlier
than that is not taken as the morning wake on its own.

- **Which nights:** the child's newest **14** saved nights that **have a wake time or a set-aside
  *got out of bed***, and **the same wake-time setting** (their window ended at the same time of day as
  tonight's). It needs at least **10**. A child with fewer is worked out exactly as before. That includes
  a new install, every child's first ten nights, and the nights after you change the child's wake time
  until ten nights at the new time have built up (going back to a wake time you used before counts the
  older nights again straight away). Nights saved as "no one in the bed" or "no data" are not counted at all.
- **How much earlier:** it takes the child's usual gap before the window ends (most of their nights,
  three in four, woke this close to the end or closer) and doubles it, but never uses less than
  **60 minutes**. A *got out of bed* further from the window's end than that is set aside. For a child
  who is usually up within 40 minutes of the window's end, the limit is 80 minutes.
- **It learns a new routine.** A night whose *got out of bed* was set aside still counts, with the
  time of that *got out of bed*, even if the night saved no wake time or a later one. So a child who
  has really started getting up earlier is set aside on about **4 nights** (up to 4 nights can show no
  wake time, or a late one), and from then on the limit has moved and the new time is taken. In a test
  of a child up about 75 minutes earlier than usual every day (105 minutes before the window ends
  instead of about 30), nights 1 to 4 were set aside and every night from the 5th was taken, also with
  the away nights in between saved as "no one in the bed".
- **These are fixed, not settings.** They were measured on two cameras in one house: the false exits
  were 3.2 to 17.5 times the child's usual gap, and every night a review confirmed was right was at most
  1.35 times it. A reasonable starting point for other homes, not a measurement of them.
- **What the night shows instead:** a later *got out of bed* can still be the wake, found the usual
  way. If there is none, the night keeps the wake worked out from movement alone, which is often none:
  the card and the detail page then say "still asleep at" the window's end, and the morning
  notification has no "up" time and ends with the sentence **The night may have ended earlier than this.**
  (only on a night where an exit was set aside; every other report reads as before, and the follow-up
  "Sleep report updated" carries the sentence too). Not right either, but closer than a night that ended in the evening:
  on the four measured nights, wake errors of 3 to 10 hours became a blank on one night and under
  2 hours on the other three. An improvement, not a fix, fitted to those four nights in one house.
- **For developers:** a night worked out fresh (`GET /api/children/:id/sleep/:date`, the Recompute
  preview and its save, and `/sleep/live` when it works last night out fresh) carries `wake_unconfirmed`:
  `null`, or `{ at, lead_min, threshold_min }` for the earliest *got out of bed* that was set aside where
  that changed the night (its time as recorded, how many minutes before the window's end it was, and the
  limit it went over). The saved night keeps only that time, in the column `sleep_nights.wake_unconfirmed_at`
  (`null` when nothing was set aside, and on nights saved before this). Because some readers return the
  whole saved row (`GET /api/children/:id/sleep`, `?stored=1`, and `/sleep/live` when it serves the saved
  last night), `wake_unconfirmed_at` appears in those answers as an **added** key: a fresh night carries
  `wake_unconfirmed`, a saved row carries `wake_unconfirmed_at`. Neither is shown on the page; the
  sleep-report notification reads `wake_unconfirmed` and adds the sentence above, with no time in it
  (a possible earlier exit is a guess, and a time in a notification reads as a fact).

**Known limits:**
- A child who **really is up for the day** that early, or who was **carried to a parent's bed**, in a
  room that goes quiet again afterwards, is treated the same way: the night reads as asleep until the
  window's end (or until a later *got out of bed*). Noise or movement in the room after the exit doesn't
  change that, because it is just as much a sign that the house is waking up. If it keeps happening, the
  rule learns it after about 4 nights (above); if it happens on **fewer than about 1 night in 4** (3 of
  any 14 or fewer), it stays the odd one out and is set aside **every time**. No such night is in the
  measured data. Correcting the night in the morning review fixes **that night only**: a correction is
  never read as history, so it does not teach the rule, and it locks the night.
- The other way round: when a real early *got out of bed* is set aside, a **later** one can become the
  wake (a parent handling the empty bed, or a false one), so the night is reported up hours late
  rather than blank.
- It relies on the saved nights **as they were saved**: whichever camera or rules produced them, and
  without your morning-review corrections. Nights saved with another wake time are left out. After you
  change the **timezone**, earlier nights are read in the new one: if their window end still shows the
  same time of day there (Melbourne to Sydney, both 07:00) they keep counting; if it shifts (Melbourne
  to Perth, where a Melbourne 07:00 reads 05:00) they are left out, and the rule is off until ten nights
  with the new time are saved. A clock change (daylight saving) does
  not: the comparison is on the local time. One exception: on the night a clock change makes the
  configured wake time not exist (a window ending 02:30 on the night the clocks go forward at 02:00
  ends at 03:30), that night has no matching history, so the rule is off for it, and that night is
  left out of later nights' history. A wake time in the repeated hour when the clocks go back matches as
  usual.
- False *got out of bed* events count too, whether they were saved as the wake (before this change) or
  set aside: **4 or more inside 14 nights** (3 when there are only 10 to 12 saved nights) make an early
  wake look usual and switch the rule off until they drop out of the last 14. Three inside 14 leave it
  on: in the house it was measured in, one child had three false exits in eight days (the fourth one
  measured was the other child's).
- Because a night's answer now depends on the nights before it, working out an earlier night again
  (or deleting one) can change a later night's answer, even though nothing about that later night
  changed.
- Nights already saved keep their figures until they are worked out again, including through
  [Update past nights](#updating-past-nights-admins), and a night whose wake time
  was already sent in a notification is never cleared back to "still asleep" (a Recompute of it is
  refused, as before).

### A radar sensor's opinion is stored, not used

If a child has an [ESPHome](esphome.md) radar sensor that reports a heart rate or a breathing rate, each
finished night also gets a **second wake time worked out with the sensor's help**: a *got out of bed*
followed by a person's heartbeat or breathing at the bed for most of the next 10 minutes is set aside, as
if the camera had imagined it. That time is **stored for comparison only**. The wake time you see, every
other figure, the morning notification and the alerts stay exactly as the camera works them out, with or
without a sensor. The reason: the sensor cannot tell a child from a parent standing at the bed, and that
case moved real wake times more than an hour later when it was tried. The night's API answers carry the
two added fields `wake_at_sensor` and `sensor_rejects` (empty without a sensor, when the sensor had no
readings around the night's possible wakes, and on a night whose wake you corrected). How it works, how to compare it with your morning reviews, and its limits:
[The sleep shadow](esphome.md#the-sleep-shadow-for-comparison-only).

### Two more facts are saved with each night

The minute-by-minute data behind a night is kept for 30 days, and the [sleep score](#sleep-score) looks
further back than that. So each night now also saves two things that can only be worked out from those
minutes. **Nothing on screen uses them yet.**

- **Stirring minutes** (`stir_minutes`): how many minutes of the sleep had movement **in the bed** without
  being part of a counted wake-up. A noise on its own does not count, and neither does movement elsewhere in
  the room: a bedroom microphone hears the whole house, and household noise should not read as a restless
  child. The first 30 minutes after falling asleep are left out as settling, and so are minutes the camera
  had no video for. This is narrower than the "stirring" stretches on the [detail view](#the-detail-view),
  which still show any brief movement or noise.
- **A small summary** (`summary_facts`): the room's lowest and highest temperature for the night (when there
  is a [sensor](#room-temperature-optional)), the start time and length of each counted wake-up, and how many
  of those wake-ups had movement outside the bed within 3 minutes of them.

Both appear in the night's API answers as added fields; `summary_facts` is a small piece of JSON text.

What to know:

- **Nights saved before this release do not have them**, and cannot be given them later once their minute
  data has gone. The fields are empty for those nights, which means "not known", not "no stirring".
- **A camera with no bed zone drawn treats its whole picture as the bed.** All the movement it sees then
  counts as stirring, including someone walking through the room. Draw the zone over the bed to avoid this.
  Nothing checks that a zone you drew actually sits on the bed. A zone that covers almost everything (less than one
  square of the Bed area grid left outside it) is treated the same way, because so little is left to compare with.
- The figures are comparable from night to night for one camera, not between rooms: how much movement counts
  was measured on two cameras in one house.
- A wake-up that runs past the end of the sleep window is only checked for room movement up to the end of
  the window.
- A night you marked [No one was in the bed](#no-one-was-in-the-bed-says-the-whole-night-was-wrong-not-just-a-time)
  shows no stirring minutes and no wake-ups in the summary; the temperature range stays. A night the app saw
  as an empty bed and you gave times to has none either, because nothing was measured.
- If you correct a night's times, both stay as the detector measured them, so the summary can list a
  wake-up outside the times you entered.

### When the motion camera samples

The movement timeline comes from a frame-by-frame motion leg that
reads the camera's low-resolution stream. When it runs depends on how the camera's motion is set up:

| Camera | When the leg runs |
|---|---|
| Frame-diff source with motion alerts on | around the clock (it is alerting anyway) |
| Motion alerts off, or motion from MQTT or ONVIF, on a camera assigned to a child who tracks sleep | only from **3 hours before the sleep window opens to 3 hours after it closes** |
| Not assigned to a child, or the child's sleep tracking is off | not at all (unless it alerts) |

The 3 + 3 hours are the same distance either side that the detector widens the window by (asleep times
are looked for from 3 hours before the window opens, wake-ups up to 3 hours after it closes). A camera
that stopped sampling sooner would never see a morning departure that comes after the window, and a
window that opens shortly after midnight (00:00 to 02:59) is sampled from the previous evening. The leg
starts and stops on the server's 5-minute check, so it begins up to 5 minutes after the 3-hour mark and
lingers 5 to 10 minutes after the closing one.
- **The cost:** about 3 hours more a day of one low-resolution video decode per such camera (15 hours a
  day becomes 18 for a 19:00-07:00 window). That is a relative figure; the extra CPU was not measured.
  A frame-diff camera with motion alerts on already runs all day and costs nothing extra.
- **What is not widened:** none of these is widened to 3 hours. The timelapse records only inside the
  sleep window itself. The live wake watcher (which also decides wake clips) uses the window plus about 5
  minutes either side, including a window that starts between 00:00 and 00:04, whose 5 minutes before
  midnight count too.
- **Known limits:** a departure later than 3 hours after the window closes is not seen by any camera, and
  for a camera of this kind the morning review has no recorded *got out / into bed* events after about
  3 hours past the window's end, because nothing past that point feeds the night's numbers.

## Sleep score

Each finished night gets a score from 0 to 100. It answers one question: how did this night compare with
this child's own recent nights?

The score is an estimate made from what the camera and microphone observed. It is not a medical
measurement, it says nothing about sleep stages, and it is no reason to worry on its own.

### Where you see it

- **On the child's card**, as a small ring beside last night's sleep, with the number in it. A night
  still in progress has no ring.
- **On the sleep detail page**, one night card under the date shows the time asleep, a ring, its word
  ("Great", "Good", "Fair", or "Early estimate"), a short blurb and **Why this score?**. The review
  action sits in the card too.
- **Why this score?** opens a sheet on a phone or a dialog on desktop. Each of the five parts has
  its measured value, a bar coloured for that part's own score, and a plain word. A part left out
  has a dashed empty bar and a reason. The sheet also lists the available night figures and says
  when a score was held down, may still change, is an early estimate, or has low confidence. For a night
  with no confirmed wake-up it says "still asleep at" the end of the window. The blurb does not repeat the
  time asleep that the card's heading shows.
- A night with no score shows **No score yet** and the reason. A night that is **still in progress** instead shows a dashed ring and
  "Score and night summary after 7:00 AM" (the end of the night window, in your timezone) on both the child's card and this page; a night
  with no data shows the same dashed ring above its explanation. The child's card does not show last night's review question or
  receipt while tonight is in progress: that question is about the last finished night.

The ring's arc is coloured by band: green for Great, teal for Good, amber for Fair, a soft rose for a score
with no band word (under 55), and a neutral grey ring on a dashed track for an early estimate. The colour
follows the band word the server sends, and it is never the only signal: the number and the word (or
"Early estimate") are always shown, and no text is set in a band colour. On the child's page the night card
also takes a faint tint of the same colour. The breakdown describes the night; it gives no advice and
names no cause.

### Turning the score off

Each child has a **Show sleep score** switch in their settings, under **Track sleep**. It is **on by
default**, for new children and for children who were already there before the score existed. Only an
admin can change it (a caregiver sees it greyed out).

Off hides the ring, the score button and the breakdown for that child, for everyone. Nothing else
changes: the night is still tracked and shown, the [Night summary](#night-summary) still appears (it
describes the night, it is not the score), the morning sleep report is still sent (it never contained
the score), and the child's "usual" keeps building, so turning the switch back on shows scores for past
nights too.

### What goes into it

Five things, each scored 0 to 100 and then combined by weight:

| Part | Weight | What is measured | Compared with |
| --- | --- | --- | --- |
| Duration | 35 | Minutes asleep | The child's usual. Full marks at or above it, half at 90 minutes under, none at 4 hours under. |
| Continuity | 30 | The share of the night spent asleep, the longest unbroken stretch, and the number of wake-ups | Fixed curves from 12 months of age. Under 12 months, or with no birthday entered, the child's usual. |
| Settling | 15 | Minutes from being put down to falling asleep | A fixed curve: up to 20 minutes is full marks, 45 is half, 90 is none. |
| Restlessness | 15 | [Stirring minutes](#two-more-facts-are-saved-with-each-night) per hour asleep | Only the amount above the child's usual counts (or above 2 minutes an hour, for a very still sleeper). |
| Consistency | 5 | The clock time they fell asleep and the time they got up | The child's usual times. Within 15 minutes counts as on time. |

A part that could not be measured is left out and the others keep their proportions. A night with no
detected put-down, for example, is simply not judged on settling.

**The weakest-link cap.** The score cannot be more than 40 points above the duration part, the continuity
part or the restlessness part. Without it, a night with long stretches awake could still read "Good"
because bedtime went well, and twenty unbroken minutes of sleep could read as a middling night.

**The words.** 85 and over is "Great", 70 to 84 is "Good", 55 to 69 is "Fair". Under 55 the number is
given with no word.

### What "usual" means

"Usual" is the middle value (the median) of the child's own saved nights before this one: the newest 14
from the last four weeks. A night counts only if sleep was detected, the camera watched at least 80% of
the sleep window, and it was measured by the same camera with the same sleep window as the night being
scored. Your [corrections](#correcting-a-night) are included.

Nothing is called usual until there are 7 nights to go on, and that is counted separately for each
figure. Seven nights of which two have a detected put-down give a usual duration but no usual settling
time yet.

### The early estimate

Until there are 7 nights, the score is an **early estimate**. Duration is then compared with a published
figure for the child's age instead of their own usual, and the score carries no word.

The age figures are from Iglowstein and colleagues, *Sleep duration from infancy to adolescence*
(Pediatrics, 2003). They are what parents reported as their child's usual time in bed at night, not
minutes asleep. So for an early estimate the night's whole span, from falling asleep to waking, is
compared with them. It is a rough guide for the first week, nothing more.

An early estimate needs the child's birthday (edit the child to add it), and the child must be at least
12 months old on that night.

### When there is no score

- The night is still in progress.
- No sleep was detected, there was too little data, or you said no one was in the bed. The same goes for
  a night whose corrected times leave no minutes asleep.
- The detector saw an empty bed and you typed in the times. The wake-ups of that night were never
  measured, so there is nothing to score.
- There are fewer than 7 nights to compare with and no birthday is entered.
- The child is under 12 months old and there are fewer than 7 nights to compare with.

### Provisional and low confidence

A night's figures keep being refined for 3 hours after the sleep window closes. A score worked out before
then is marked **provisional** and may still change. A saved night you have corrected is locked against
detector updates. Its score can still change once, when the nightly update measures an earlier correction
between your times (see [After you correct a night](#after-you-correct-a-night)).

A score is marked **low confidence** when the camera watched less than 80% of the sleep window, when more
than 15 minutes inside the sleep were not watched, or when the wake time is uncertain (no wake was
detected, or the detector [set aside an early exit](#an-exit-far-earlier-than-usual-does-not-end-the-night)).
A wake time you gave in the morning review counts as certain, also when you left it as it was. Unwatched
minutes are never counted as sleep, and with more than 15 of them the longest stretch is left out of the
score. Two kinds of corrected night are exceptions, and either can count minutes the cameras did not see
as sleep: a moved time the app could not measure (see [After you correct a night](#after-you-correct-a-night)),
whose asleep total is an estimate, and a "no one in the bed" night you gave both times, whose asleep total
is the time between your two times (it has no score; see
[Known limits, all documented rather than fixed](#known-limits-all-documented-rather-than-fixed)).

### After you correct a night

The score always uses the night as you see it, so a correction changes the score the next time it is
read, and changes what "usual" means for the nights after it.

When you move the time asleep or the time up on a night the app scored as slept, the app measures the night
again between your two times, as long as it still has that night's camera samples (about 30 days). The score
then uses the minutes asleep, awake and unwatched, the wake-ups and the longest stretch between your times.
If it cannot measure them (for example a correction made before this was added, whose samples are gone),
the night is scored as it was before: the wake-ups and minutes awake stay the app's own and may not fit
your times.

If you move the time asleep or the time up by **more than 15 minutes**, that night's restlessness and
longest stretch are left out of its score and out of the usual. A smaller adjustment keeps them. The
longest stretch is then never longer than the time asleep. The tolerance is fixed at 15 minutes for each
of the two times and is not a setting.

Settling follows what the page shows: if you changed the time asleep but not the put-down, the night is
not judged on settling.

### Known limits of the score

- A parent's visit can be counted as the child's wake-up.
- Sound from another room can be counted as a wake-up. A bedroom microphone hears the whole house.
- Scores are not comparable between children or between rooms. A camera's angle changes how much movement
  it sees.
- A night with no detected put-down is not judged on settling, so it can score higher than the same night
  with a slow, detected settle.
- After you correct a time, a saved measurement counts wake-ups and minutes awake inside your corrected span.
  Without one, both remain the detector's figures and may not match your corrected times.
- Nights saved before stirring minutes were stored have no restlessness figure and never will.
- Changing the camera a child's sleep is measured from, or the sleep window, starts "usual" again: about
  a week of early estimates.
- Physically moving or re-aiming the same camera does **not** start "usual" again. For up to four weeks
  the usual is partly from the old view.
- A sleep window that ends near midday can give a wrong usual clock time, because times are counted from
  noon.
- Nothing checks that the [zone you drew](#one-camera-does-the-measuring) sits on the bed.
- [Naps](#naps) are not scored.
- A night with no sleep detected has no score at all.
- Under 12 months, or with no birthday entered, continuity is compared with the child's own usual. Those
  curves have not been checked against any infant's nights.
- The age figures are parent-reported times in bed for Swiss children born between 1974 and 1993. They
  stand in only until the child has a usual of their own.
- Every weight and curve is a starting value, tuned on two cameras in one house. Expect them to change;
  when they do, past nights are rescored too, because the score is worked out when it is read and not
  saved.
- An early estimate judges duration on the whole time from falling asleep to waking, including minutes awake and
  minutes the camera missed. A broken or half-watched night can therefore get full marks for duration in the first week
  ([why](../KNOWN-ISSUES.md#an-early-sleep-score-gives-full-marks-for-duration-on-a-broken-night)).
- If the minute-by-minute data for a night has gone (it is kept 30 days), the detail view can no longer
  draw the night, and the score comes from the saved summary instead.

### For developers: the score in the API

`GET /api/children/:id/sleep/live`, `GET /api/children/:id/sleep?nights=N` and every read of
`GET /api/children/:id/sleep/:date` add one key, `score`, to each night they return (unless the child's
[Show sleep score](#turning-the-score-off) switch is off, see the end of this section). No existing key
changed. The score is worked out from the exact night object in the answer: with your correction laid over
it, or without it where the answer itself leaves it out (`?stored=1`, `raw=1`, and the reply to an admin's
`store=1`). Nothing is stored.

`score` is one of:

- **A score:** `{ score, band, version, provisional, low_confidence, low_confidence_reasons, capped_by,
  early_estimate, unwatched_minutes, components }`. `band` is `great`, `good`, `fair` or `null`.
  `capped_by` names the part that capped the score, or is `null`. `components` lists the five parts, each
  `{ key, score, weight, available, reason, value, usual }`; continuity and consistency also carry their
  `terms`, and duration says what it was compared with in `basis` (`asleep_vs_usual` or `span_vs_age`).
- **No score:** `{ score: null, reason, version }`, where `reason` is `in_progress`, `not_ok` (with the
  night's `status`), `promoted_from_empty`, `no_sleep_measured`, `no_duration_reference` or
  `under_12_months_no_baseline`.
- **`null`:** scoring failed. The night is returned as usual and one line is logged.

`version` is the formula's version (currently `2`). `/sleep/:date?stored=1` has it at `night.score`;
`night` is `null` there when no row is saved.

**When the child's Show sleep score switch is off** (`show_sleep_score` is `0` on the child), the three
routes return every night **without** the `score` key, and without `score_source`. The key is absent,
not `null`, so a client can tell "switched off" from "scoring failed". Every other key is unchanged. The
switch is `show_sleep_score` on `PUT /api/children/:id` and `POST /api/children` (`true`/`false`/`1`/`0`,
admin only, default on) and is returned on each child as `0` or `1`.

A night worked out fresh is scored with the settings it was worked out with: the saved ones for
`context=stored` and for a night `context=auto` replays, today's otherwise. So "Show with today's
settings" after a window change is compared with nights measured with today's window, which usually
means an early estimate.

When a read's fresh night is `no_data` but a saved `ok` row exists (the raw data has aged out, or the
camera is gone), `score` is the saved night's and the answer also carries `score_source: "stored"`. Every
other key is still the fresh `no_data` night; read `?stored=1` or the list for the saved figures.

## Weekly and monthly reports

A report sums up a child's sleep over one calendar week or one calendar month and sets it beside the week or
month before, so you can see whether sleep is getting better without reading night by night. Like the score,
it is an estimate from what the camera and microphone observed, not a medical measurement. Nothing is saved:
a report is worked out from the saved nights each time you open it, so an old month can be read as well as
this one.

### Where to find it

Open a child's page or the sleep page and choose **Weekly and monthly reports**; an admin and a caregiver both
see it. The page opens on the current week.

- **Week** and **Month** switch the length. The arrows step to the period before and after. The earlier arrow
  stops at the child's first saved night, and the later one stops at the period that is still running. The
  address keeps the choice, so a link, a bookmark and the browser's Back button all work.
- A period that is still running says **So far** and how many nights have finished and counted.
- Under the figures is a bar for every night. A night that did not count is an empty slot with a dashed mark,
  and a line under the chart says why; tap a bar to open that night. Beneath it, two small charts show the
  clock times they fell asleep and got up, one dot a night, with the typical time and about where half the
  nights fell.
- A figure that was usable on too few of the counted nights reads **Not measured on enough of these nights**,
  never a zero (see [Known limits of reports](#known-limits-of-reports)). With too few nights for any figure
  the page says **Not enough nights yet** and still shows the chart.
- With the child's [Show sleep score](#turning-the-score-off) switch off, the page has no score and no score
  colours; the bars are time asleep, and the extremes are the most and the least sleep.
- The page only reads. It sends nothing and changes nothing. **Download PDF** saves a copy of what you are
  looking at (see [Download as PDF](#download-as-pdf)).

### Download as PDF

**Download PDF**, to the right of the Week and Month buttons, saves the week or month on screen as a PDF you can
print or send to someone who looks after the child. An admin and a caregiver both have it. It is greyed out
while the report loads or if loading failed, and a child with no saved night has no report to save.

- **What is in it.** The same as the page: the child's name and the period, the "so far" line for a period still
  running, the typical figures with how each changed since the period before (in words, such as "up 8 points",
  so it still reads on a black-and-white print), the highest and lowest night, a bar for every night, the
  charts of when they fell asleep and got up, and the note when the camera or sleep window changed. Each night
  says its score band in words beside its bar, and a night that did not count is a dashed mark with its reason,
  never a bar. A month of 31 nights runs onto a second page. With the child's
  [Show sleep score](#turning-the-score-off) switch off there is no score anywhere in it. Every page says
  when the file was made (in your home timezone, Settings → General) and that Nightlight is not a safety device.
- **Branded with the Nightlight logo.** The first page opens with a dark band in the app's header colour: the
  Nightlight logo, the word Nightlight, the kind of report ("Weekly sleep report"), the child's name and the period
  in light text, and a thin periwinkle line under it. Every page's footer has a small logo and the word Nightlight
  before the date and the "not a safety device" line. Only this band and the line use colour. Everything below
  it is grey, as before, so a black-and-white print loses the colour and nothing else: each night still says its
  score band in words. The pages after the first have no band, only their short "continued" line. The logo is the
  app's own icon, loaded from the app's own address (`/icons/icon-512.png`, about 37 kB) when you press the button,
  and kept for the rest of the session. If it cannot be loaded (you are offline, the picture is missing or
  damaged), the PDF is still made, without the logo and without an error message: the words move to the left
  margin and nothing else changes.
- **Made on your device.** The PDF is built in your browser or the app from the report already on screen.
  Nothing is uploaded and the server is not asked for anything more. The PDF library is a small extra download
  (about 180 kB compressed) fetched the first time you press the button; the rest of the page never loads it.
- **The file name** is `nightlight-<name>-<week or month>-<first day>.pdf`, for example
  `nightlight-sam-week-2026-11-02.pdf`. The name part keeps only lower-case letters a to z and digits 0 to 9, with a
  hyphen in place of anything else ("Sam 2" becomes `sam-2`); accents are dropped ("Zoë" becomes `zoe`), and a
  name with no such letters or digits becomes `child`. The child's id is never in it.
- **Paper size** follows your browser's language and region: US Letter for the United States, Canada, Mexico and
  the Philippines, A4 everywhere else. Other countries that use Letter get A4, which prints fine on Letter
  paper.
- **Language.** The file is in the language the app is showing: its headings, sentences and the weekday and month
  names. A French app makes a French PDF. The 12 or 24 hour clock stays your browser's own, as on screen, and the
  paper size does not follow the language. A language whose letters the PDF's font cannot print gets an English PDF
  instead, English all the way through (the month names too, even on a browser set to another language), and the
  page says so under the button, beside the "Saved" message the phone app shows. That is a difference from the
  rest of the app, which follows your language wherever it can: it is the font, not the setting. Which languages
  are in which group is listed in [translating.md](translating.md#how-the-report-and-the-pdf-are-translated). The
  French is a machine draft that no native reader has checked.
- **Where it goes.** In a desktop or phone browser it is a normal download, so it lands where your browser puts
  downloads (or asks). In the Android app it is saved to the phone's Downloads folder, with the share sheet
  as the fallback. In the iOS app it opens the share sheet: choose **Save to Files**. An app older than this
  feature says to update it, because it cannot save files at all.
- **Only Western European letters print.** The PDF uses the built-in Helvetica font, so a child's name (or a
  date, if your language writes numbers in other digits) in Thai, Arabic, Chinese, Japanese, Korean, Cyrillic,
  Greek, an emoji and the like prints as `?`, in every language: a name is printed as you typed it. The page on
  screen is not affected. Adding a full font would make the file and the download much larger, so this is a
  known limit, and it is also why a language that needs such letters gets an English PDF (see Language above).
- **Longer languages still fit.** A sentence is wrapped to the page, a long heading is wrapped in its column, and
  the footer sentence ("Generated ... Nightlight is not a safety device.") moves to its own line above the
  rule when it would run into the page number: it is never cut. A "continued" line shortens the child's name
  first when it is too long. This is tested with made-up languages up to four times as long as English, not with a
  real German or Finnish PDF, so a language with very long words may still need a look.
- **Not yet checked everywhere.** The file is tested by reading it back, not in every PDF viewer, and it has not
  yet been tried in the Android and iOS apps' own viewers.

### What a report shows

- Each night of the period, or a gap with its reason.
- The typical night: the [sleep score](#sleep-score) (unless the child's
  [Show sleep score](#turning-the-score-off) switch is off), time asleep, wake-ups, the longest stretch, how
  long settling took, and the clock times they fell asleep and got up, with how much those times varied.
- The best and the worst night: by score, or by time asleep when the score is off. On a tie, the earlier night.
- How each figure changed since the period before: up, down, or about the same.

### What counts as a night

The report uses your nights as you see them, with your [corrections](#correcting-a-night). A night counts
when sleep was detected, the night is over, and the camera watched at least 80% of the sleep window. These
are the rules for the child's ["usual"](#what-usual-means), with one difference: the usual only uses nights
from the same camera and sleep window, while a report counts every night of the period (see
[Known limits of reports](#known-limits-of-reports)).

A night that does not count is shown as a gap, never as a zero:

| Gap | When |
| --- | --- |
| No data | Nothing was saved for that date, too little was seen, no sleep was detected, or the camera saw an empty bed and you typed in the times (the times are yours, but nothing about that night was measured). |
| Not watched enough | The camera watched less than 80% of the sleep window. |
| Empty bed | The camera saw an empty bed, or you said no one was in the bed. |
| In progress | The night has not finished. It counts once it is over. |

A counted night can still lack a figure, by the same rules as the usual. Time asleep is left out when no
wake-up was confirmed (the child may have been asleep when the window closed) or when more than 15 minutes of
the sleep were not watched. The time they got up is left out when it was not confirmed.

### Typical, not average

Each "typical" figure is the median, the middle night once the nights are put in order, so one unusual night
does not move it. A figure needs at least **3 nights**: with fewer it is not given, it is not compared, and
there is no best or worst night. The 3 is a judgement (a median of one or two nights is not a trend), not a
measurement, and not a setting.

How much the clock times varied is the spread of the middle half of the nights, in minutes.

### Weeks and months

A month runs from the 1st to its last day. A week is 7 days and starts on the first day of the week for your
browser's language and region (Monday in most places, Sunday or Saturday in some). A night belongs to the date
it started on, so the night from Sunday into Monday is in the week that ends on that Sunday.

The week or month that is still running is a report "so far". It covers the nights finished up to now, and its
change from the period before is shown once it has 3 counted nights.

### About the same

A change smaller than this is called about the same:

| Figure | About the same when it moved by less than |
| --- | --- |
| Score | 5 points |
| Time asleep | 15 minutes |
| Wake-ups | half a wake-up, so any change in the typical count shows |
| Longest stretch | 15 minutes |
| Settling | 5 minutes |
| Fell asleep, got up | 15 minutes |

These were chosen by judgement, not measured on anyone's nights, and they are not settings. They are amounts,
not percentages: a settling time of 20 minutes that changes by 4 reads as about the same, and so does one of
3 minutes that changes by 4.

### Known limits of reports

- The "about the same" thresholds are a judgement. In another house they may be too wide or too narrow.
- A change of the camera a child's sleep is measured from, or of the sleep window, can move the figures by
  itself: another camera sees a different amount of movement. When the counted nights of the two periods come
  from more than one camera or window, the report says that comparisons may be affected. It does not correct
  for it. Nights saved before the camera and window were recorded with each night count as unknown settings,
  so beside newer nights they also bring that note.
- Moving or re-aiming the **same** camera is not noticed, because the camera keeps its id. A month across
  such a move mixes two views of the bed, and the counted wake-ups can change a lot with the view. The week
  after a move can read as a change in wake-ups or sleep that is really the new view. This is the same limit
  as the score's usual.
- Nights saved by an older version of Nightlight carry no timezone, so their fell-asleep and got-up times are
  not worked out. An older week or month can show every night counted and still have no fell-asleep or
  got-up figure; the tile then reads **Not measured on enough of these nights**. Time asleep and wake-ups
  are not affected. The same words show when a figure was usable on too few of the counted nights, for
  example time asleep when most nights had no confirmed wake-up.
- A night with very little measured sleep still counts like any other night, as it does on the night card.
  This happens, for example, in the days around moving or reinstalling a camera, when only minutes were
  watched. Such a night can pull a week's typical fell-asleep or got-up time, and how much those vary, a long
  way. Correct it in the morning review ("No one was in the bed") and it drops out of the report.
- Wake-up counts depend heavily on the camera's angle. Compare a child with themselves, not with another child.
- A sleep window that ends near midday can give a wrong typical clock time, because times are counted from
  noon.
- Heart rate and breathing, room temperature and clips are not part of a report.
- The score is worked out when it is read, so a past report changes if you correct a night in it or the
  scoring is updated.

### For developers: the report in the API

`GET /api/children/:id/sleep/report?period=week|month&date=YYYY-MM-DD&week_start=1..7`. Read-only: nothing is
stored and no other answer changed. Any signed-in user, and an admin and a caregiver get the same answer.

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `period` | yes | `week` or `month` | none |
| `date` | no | a real calendar date from 2000 to 2100, any night date inside the wanted period | today, in the app timezone (Settings → General) |
| `week_start` | no | `1` (Monday) to `7` (Sunday), ISO numbering; ignored for a month | `1` |

`404` for an unknown child; `400` with a plain `error` for a missing or unknown `period`, a `date` that is not
a real date (`2026-02-31` is refused) or lies outside 2000 to 2100, or a `week_start` outside 1 to 7.

```json
{
  "period": { "kind": "week", "from": "2025-03-10", "to": "2025-03-16", "complete": true },
  "earliest_night_date": "2025-01-04",
  "nights": [
    { "date": "2025-03-10", "status_class": "counted", "score": 82, "asleep_minutes": 610, "wake_count": 2,
      "longest_stretch_minutes": 330, "onset_clock": 450, "wake_clock": 1110,
      "onset_at": "2025-03-10 08:30:00", "wake_at": "2025-03-10 19:30:00" },
    { "date": "2025-03-11", "status_class": "low_coverage" },
    { "date": "2025-03-12", "status_class": "counted", "score": 71, "asleep_minutes": 560, "wake_count": 4,
      "longest_stretch_minutes": 210, "onset_clock": 470, "wake_clock": 1100,
      "onset_at": "2025-03-12 08:50:00", "wake_at": "2025-03-12 19:20:00" },
    { "date": "2025-03-13", "status_class": "counted", "score": 79, "wake_count": 2,
      "longest_stretch_minutes": 300, "onset_clock": 455, "onset_at": "2025-03-13 08:35:00" },
    { "date": "2025-03-14", "status_class": "counted", "score": 88, "asleep_minutes": 640, "wake_count": 1,
      "longest_stretch_minutes": 400, "onset_clock": 445, "wake_clock": 1120,
      "onset_at": "2025-03-14 08:25:00", "wake_at": "2025-03-14 19:40:00" },
    { "date": "2025-03-15", "status_class": "no_data" },
    { "date": "2025-03-16", "status_class": "counted", "score": 80, "asleep_minutes": 600, "wake_count": 2,
      "longest_stretch_minutes": 320, "onset_clock": 455, "wake_clock": 1105,
      "onset_at": "2025-03-16 08:35:00", "wake_at": "2025-03-16 19:25:00" }
  ],
  "summary": {
    "nights_counted": 5, "nights_in_period": 7,
    "score": { "value": 80, "n": 5, "ready": true },
    "asleep_minutes": { "value": 605, "n": 4, "ready": true },
    "wake_count": { "value": 2, "n": 5, "ready": true },
    "longest_stretch_minutes": { "value": 320, "n": 5, "ready": true },
    "settle_minutes": { "value": null, "n": 2, "ready": false },
    "onset_clock": { "value": 455, "n": 5, "ready": true, "spread": 5 },
    "wake_clock": { "value": 1107.5, "n": 4, "ready": true, "spread": 8.75 },
    "best_night": { "date": "2025-03-14", "score": 88 },
    "worst_night": { "date": "2025-03-12", "score": 71 }
  },
  "previous": { "from": "2025-03-03", "to": "2025-03-09", "summary": { "...": "the same shape" } },
  "comparison": {
    "score": { "direction": "up", "delta": 6 },
    "asleep_minutes": { "direction": "steady", "delta": -5 },
    "wake_count": { "direction": "down", "delta": -1 },
    "longest_stretch_minutes": { "direction": "up", "delta": 20 },
    "settle_minutes": { "direction": "not_enough", "delta": null },
    "onset_clock": { "direction": "steady", "delta": 2.5 },
    "wake_clock": { "direction": "steady", "delta": -10 }
  },
  "notes": []
}
```

(The example's times are for an install in UTC+11; the numbers are made up, but they add up: the summary is
the medians of the nights above. The night of the 13th had no confirmed wake-up, so it has no time asleep and no
wake time; two nights had a detected put-down, too few for a typical settling time.)

- **`nights`**: the current period only, one entry per date, oldest first. `status_class` is `counted`,
  `no_data`, `low_coverage`, `empty_bed` or `in_progress`. A gap has only `date` and `status_class`. A counted
  night has each figure only when it is usable: `asleep_minutes` is the time asleep the usual uses (absent with
  no confirmed wake or more than 15 unwatched minutes), `longest_stretch_minutes` is absent when a correction
  moved a time by more than 15 minutes or more than 15 minutes went unwatched, the clock figures need the night's
  stored timezone, and `wake_at` and `wake_clock` need a confirmed wake. `onset_at` and `wake_at` are the
  corrected UTC times (`YYYY-MM-DD HH:MM:SS`), to print in the home timezone. A date after the last finished
  night is `no_data` when nothing is saved for it: the finished dates are normally the first
  `summary.nights_in_period` ones.
- **Clock figures** (`onset_clock`, `wake_clock`) are minutes after 12:00 noon on the local clock, in each
  night's own stored timezone: 450 is 19:30, 1110 is 06:30 the morning after. `spread` is the interquartile
  range in minutes, or `null` when the figure is not ready.
- **`summary`**: each figure is `{ value, n, ready }`, the median of `n` usable values; `ready` is `n >= 3`
  and `value` is `null` until then. `nights_counted` is the counted nights; `nights_in_period` the finished
  dates: those up to and including the last finished night by today's sleep window (all of them for a finished
  period), plus any later date whose saved night counts. That second part matters after the window's end is moved
  later: a night saved under the old window has ended and counts, while today's window says it is still running.
  So `nights_in_period` is never below `nights_counted`. `best_night` and `worst_night` are
  `{ date, score }`, or `{ date, asleep_minutes }` when the score is off, or `null` with fewer than 3 nights to
  rank.
- **`period.complete`** is `false` while the period's last night has not finished: the figures and the
  comparison are then "so far".
- **`previous`** is `null` when the previous period lies wholly before `earliest_night_date` (the child's
  oldest saved night, `null` when there is none).
- **`comparison`**: `{ direction, delta }` per figure. `direction` is `up`, `down`, `steady` or `not_enough`
  (either period's figure not ready, or no previous period). `delta` is this period's value minus the previous
  one, unrounded, or `null` for `not_enough`. Clock deltas go the shorter way round noon.
- **When the child's Show sleep score switch is off**, there is no `score` key anywhere: not in `summary`,
  `previous.summary`, `nights` or `comparison`.
- **`notes`** is a list of codes. Today the only one is `context_changed`: the counted nights of the two
  periods together were scored from more than one camera or sleep window (a night saved without that record
  counts as one more, "unknown"). More codes may be added; ignore one you do not know.

## Night summary

The child's card shows a one-line headline. The sleep page turns the night's observations into
two or three flowing sentences, joining related facts such as the longest stretch and settling time.
When those facts cannot be joined, it uses their individual sentences.

It describes what was measured and how that compares with this child's own recent nights. It does not say
why anything happened, gives no advice, and never mentions sleep stages. It is not written by an AI: the
sentences come from a fixed library of phrases, filled in with the night's own figures. Which phrase a
night gets is fixed by the child and the date, so the wording does not change each time you open the page.
Like the score, it is an estimate from what the camera and microphone observed, not a medical
measurement.

### Where you see it

- **On the sleep detail page**, the night card combines related facts into a short blurb beside
  the duration and score ring. With the child's [Show sleep score](#turning-the-score-off) switch
  off, the card still describes the night and its figures remain on the page.
- **On the child's card**, the headline on one line under the duration. On a narrow phone a long headline
  is cut short with "…" rather than wrapped. The sleep page does not repeat the headline: it has the blurb
  instead, and does not restate the time asleep that the card already shows.
- Times are shown in your home timezone and your device's 12 or 24 hour clock, and room temperatures in
  the unit chosen in Settings.

### The headline

One of four, taken from the same two parts of the score that are about waking and stirring (continuity
and restlessness), so it cannot disagree with the score:

- **Settled**: both parts are 80 or more and the score is in the top band ("Great").
- **Typical**: both parts are 65 or more and the score is "Good" or better.
- **Mixed**: everything in between, including a night with little waking but too little sleep.
- **Unsettled**: either part is under 50.

While the score is an [early estimate](#the-early-estimate) the overall score is not consulted: only the
two parts decide. A night that was not watched well enough to judge (under 80% of the sleep window, or
more than 15 minutes of the sleep unwatched) gets a plain line instead, "Sleep as measured overnight."
These cut-offs are starting values, set on two cameras in one house.

### What the observations can say

Each is chosen only when the figure behind it exists. At most four are shown: a comparison with the
child's usual that is not "about the same" comes first (the biggest difference first), then how much of
the night was not watched, then the plain facts.

- Total time asleep, and against the usual: more, less, or about the same (within the larger of 20
  minutes and 5% of the usual).
- Wake-ups, and against the usual (within one wake-up).
- The longest unbroken stretch, and against the usual (within five points of the night's span).
- Minutes from being put down to falling asleep.
- Wake-ups bunched together: at least three of them, and more than half of the night's, within 90
  minutes of the first.
- How many wake-ups had movement outside the bed around them. It says movement was seen, never who moved.
- The room's temperature range.
- How much of the sleep window the camera watched, when that was low.
- That there are not yet enough recent nights to say what is usual.
- That no sleep was detected, or that you said no one was in the bed.

### Nights with no score

- **A night in progress** shows a "so far" line and a few plain facts so far, never a verdict. See
  [While the night is in progress](#while-the-night-is-in-progress).
- **A night with no score for another reason** gets the plain headline and only measured facts, never a
  verdict.
- **Times you entered by hand** over a night the detector saw as empty: the summary says so and gives only
  the total and the two times. The wake-ups of that night were never measured, so it never says "settled"
  or "no wake-ups".

### While the night is in progress

Tonight's night carries two extra things, both only until the sleep window closes. There is still **no
score** and no judgement of the night: half a night says nothing about how it compared with the usual.

**Where the child is now.** One of four states, with the time it began:

- **Not asleep yet**: the camera has not seen the child settle (no time).
- **Asleep since** a time: the end of the latest wake-up, or the time the child fell asleep when there has
  been none.
- **Awake since** a time: the start of the current wake-up.
- **Unknown**: the answer is too old to call "now" (more than 6 minutes behind the clock), or the night
  has no camera data yet, or its wake-up list cannot be read (a night saved by an older version).

A wake-up counts only once it has lasted at least 5 active minutes, and the detector joins short quiet
gaps (up to 3 minutes) into one wake-up. So the state does not flip back to asleep the moment movement
stops: **a child stays "awake" until 4 minutes and 10 seconds after the last wake-up ended**, then reads asleep since the
end of it. The 10 seconds cover the short time after each minute while the camera's reading for it is still
being saved. The times are the detector's, not a clock on the child: "asleep since 8:05 PM" is when the
detector decided, as it does for the night's other times.

**Facts so far.** The night summary keeps its "so far" headline (for example "Sleep so far tonight, as measured.") and adds
up to four plain facts: time asleep so far, wake-ups so far, the longest unbroken stretch so far and, when there
is a put-down time, how long it took to fall asleep. They use the same figures as the night's other
numbers. There is **no comparison with the usual**, no "settled" or "restless" headline and no "not enough
nights" line. A night where the child has not fallen asleep yet has no facts.

Known limits:

- **A camera that has gone offline is not noticed.** The state is worked out from the last minutes the
  server has, and a silent camera looks like a child asleep. Check the live view if it matters.
- **Out of bed is not told apart from awake.** A child who has climbed out and is out of the camera's
  view reads as awake.
- **The state can be a few minutes behind.** The child's card re-reads about every 3 minutes, and a
  minute's reading is saved a few seconds after the minute ends.
- "No wake-ups so far" means none have been counted yet. The wake-up in progress is counted once it ends.
- The 4-minute-10-second and 6-minute figures are starting values, set from how the detector joins wake-ups and how
  often the page asks; nothing measured them across other homes.
- **What the app shows today.** The facts so far appear in the blurb of the night card on tonight's sleep page,
  with "Score and night summary after <time>" in place of the "No score yet" line. The child's card shows that same line instead of a headline. The where-the-child-is
  state (`live`) is in the API response only: no screen shows it yet, a later design change will.

### After you correct a night

Wake-ups outside the times you gave are left out before any wake-up observation is chosen. If you moved
the time asleep or the time up by **more than 15 minutes**, the summary does not mention wake-ups or the
longest stretch at all. It uses the score's 15-minute tolerance to decide, and keeps to it even when the
app measured the night between your times.

### Known limits

- Nights saved before 2026-11-11 have no list of wake-up times and no room temperature range, so the
  observations about bunched wake-ups, movement near wake-ups and temperature never appear for them.
  This cannot be filled in later: the minute-by-minute data is gone. See
  [Two more facts are saved with each night](#two-more-facts-are-saved-with-each-night).
- Everything the score's known limits say about wake-ups applies here too: a parent's visit or a sound
  from another room can be counted as a wake-up.
- The wording and the cut-offs have not been tuned beyond one house. Expect them to change.
- The weekly and monthly report, and its PDF, follow the app's language too (see [Download as PDF](#download-as-pdf)). The
  report's French is a machine draft as well, and describes what was measured and never advises.
- The summary's sentences follow the app's language (the headline, the lines under the score and the joined blurb on the sleep
  page). The only language other than English is a French machine draft that no native reader has checked, so expect stiff
  phrases. A language that lacks a sentence shows it in English. `°C`, `°F` and the percentage keep one shape in every
  language (French would write `20 °C` and `50 %`). How a language is added: [translating.md](translating.md#how-the-night-summary-is-translated).

### For developers: the summary in the API

The three sleep routes add one more key to each night, `summary`, beside `score`. No existing key changed.
Unlike `score`, it is present **whether or not** the child's Show sleep score switch is on; the switch
only omits `score` and `score_source`. It is worked out from the same night object as the score, so it
agrees with it.

```json
{
  "headline": { "key": "typical" },
  "observations": [
    { "key": "total_sleep_vs_usual", "params": { "minutes": 600, "usual_minutes": 640, "direction": "less" } },
    { "key": "wake_ups", "params": { "count": 3 } }
  ],
  "seed": "<child id>|2026-03-10"
}
```

The server sends keys and raw numbers, never wording. `minutes` and `count` are numbers; `*_at` are UTC times
as `YYYY-MM-DD HH:MM:SS`; `min_c` and `max_c` are degrees Celsius; `direction` is `more`, `less` or
`about_the_same`. The browser picks the sentence from `seed` and the key and formats the figures. A client
should skip any key it does not know. `headline.key` is `settled`, `typical`, `mixed`, `unsettled`,
`neutral_last_night` or `neutral_so_far`. Observation keys: `total_sleep`, `total_sleep_vs_usual`, `wake_ups`,
`wake_ups_vs_usual`, `longest_stretch`, `longest_stretch_vs_usual`, `settling_time`, `wake_clustering`,
`room_activity_near_wakes`, `temperature_range`, `reduced_coverage`, `building_baseline`, `no_sleep_detected`,
`times_entered_by_hand`, `sleep_span` and `nobody_in_bed`; for a night in progress also `total_sleep_so_far`
(`minutes`), `wake_ups_so_far` (`count`) and `longest_stretch_so_far` (`minutes`).

A night in progress also carries `live`, beside `score` and `summary` (every other night has `live: null`; no
existing key changed). Like `summary` it is present whether or not Show sleep score is on, and it is `null`
if working it out failed (one line is logged an hour):

```json
{ "state": "asleep", "since": "2026-03-11 01:06:00" }
```

`state` is `not_asleep_yet`, `asleep`, `awake` or `unknown`. `since` is a UTC time as
`YYYY-MM-DD HH:MM:SS`, like `onset_at`, or `null` for `not_asleep_yet` and `unknown`. A client should treat a
`state` it does not know as `unknown`.

`summary` is `null` when there is nothing to describe (tracking is off, or the night has no data) and when
building it failed; the night is then returned as usual and one line is logged.

## Naps

Nightlight can keep a record of naps you log yourself. It does not detect them, and no camera is needed.

Use the **Naps** card on the child's page:

- **Start nap** and **End nap** record the time you press them.
- **Ended earlier** ends a running nap at a time you give. If you press **End nap** more than 12 hours after the start, the card asks for the real end.
- **Add past nap** adds one that is already over.
- Tap a nap to change its times or delete it. For a running nap, **Edit** changes the start.

The card lists naps that started today or in the six days before; older naps are kept but not shown. Today's total counts finished naps that started today. The card checks for changes made by someone else once a minute.

- Anyone signed in can do all of this. A TV cannot see or change naps.
- A child can have one nap running at a time, and their naps cannot overlap. A nap lasts at most 12 hours and cannot be in the future.
- Times are in the app timezone (**Settings → General**). On the night the clocks go back, a time that happens twice means the earlier one. ([Corrected nights](#known-limits-all-documented-rather-than-fixed) differ: there it depends on the timezone.)
- Naps are kept until you delete them, and deleting a child deletes their naps.

**Naps and alerts.** While a nap is running, sound alerts come through [Hold alerts until asleep](notifications.md#hold-alerts-until-asleep), and motion alerts stay held. This stops at bedtime or after 6 hours, whichever comes first, in case nobody ended the nap. The 6 hours is a choice, not a measurement. The camera's alert schedule still applies, and sound detection has to be on. While a nap is running, the card warns you if the child has no camera, if sound detection or the camera is off, if alerts are silenced or outside their schedule, or if they may be held again. It goes by the settings: no warning does not mean the camera is working or that notifications reach your phone. This is not a safety device.

**Naps and nights.** A nap changes nothing about a night: not its times, its score, its summary or the reports.

### For developers: the nap API

All under `/api/children/:id/naps`, for any signed-in user.

| Request | What it does |
| --- | --- |
| `GET /` | `{ running, naps, soundAlerts, soundCanBeHeld }`: the running nap or `null`, the finished naps that started today or in the six days before, newest first, and whether a cry could alert |
| `POST /` | No body: start now. `start`: it started earlier. `start` and `end`: a nap that is over. Answers `201` |
| `POST /:napId/end` | End now, or at `end`. `409` if it has already ended |
| `PATCH /:napId` | Change `start`, `end` or both. A time you do not send is not changed |
| `DELETE /:napId` | Delete it. Answers `204` |

You send times as `YYYY-MM-DDTHH:MM` in the app timezone. A nap comes back as `{ id, started_at, ended_at }` in UTC (`YYYY-MM-DD HH:MM:SS`), with `ended_at` `null` while it runs. "Now" is the server's clock. An invalid time is a `400`; an overlap or a second running nap is a `409`.

`soundAlerts` describes the child's cameras by their settings, taking the best one: `on`, `silenced`, `outside_hours`, `off` (sound detection or the camera is off) or `no_camera`. It does not check that the detector is running, and it does not include **Hold alerts until asleep**. `soundCanBeHeld` covers that: it is `true` when a nap is running but no longer lets sound through the hold (6 hours or bedtime), for a child with **Hold alerts until asleep** and **Track sleep** on.

## Correcting a night

### Tell it when it got a night wrong

The morning after, the child's page asks one question, **Up at 6:37. Is that right?**, inside the
night card under the summary: when they got up.
- **That's right** records that time as your answer, in one tap, right there; the question then
  becomes a one-line receipt with a way to change it. On a night where the full screen would ask
  something else (the two-answers case below, a night already answered, or a time that has changed
  since the card was drawn), the button opens that screen instead of saving.
- **Not quite** opens the review screen on **When did they get up for the day?**: what the app had
  (**We had 6:20 am.**), the time itself between **-5m** and **+5m** buttons (each press moves it five
  minutes; it stops at midnight and at noon rather than wrapping or crossing into another day, because a time before
  12:00 is read as the morning after the night and a time from 12:00 on as the evening, and you can always type the
  time instead), any **out-of-bed** times the app logged within an hour of it as buttons you can tap
  instead (**6:20 am · out of bed**; at most four), **Add a note**, and **Save**. Nothing is saved until
  Save, and the field is the one called **Got up for the day**. (The screen's own **That's right** does
  the same as the card's.)
- A small **✕** on the question dismisses it for good, as before.
- On a night where the app has two different answers, the question is instead **Up between 6:10 and
  6:50. When did they get up?**, with **Around** each time and **Another time**
  (see ["Up between"](#up-between-in-the-morning-review-when-the-app-has-two-answers)).
- **Something else was off** (a row under the question) opens **Edit sleep times**, a sheet that holds
  **In bed**, **Fell asleep**, a note and **No one was in the bed**, for the rare night one of those is
  wrong. Each time says what the app had (**We had 7:10 pm.**) and is only recorded if you type in it;
  opening the sheet and leaving things alone records nothing, and **Save** stays off until you have
  typed something. **One thing is saved besides what you type:** **Save** in the sheet also saves the up time the
  page shows, exactly as the page's own **Save** and **That's right** do. On a night you have not answered yet
  that is the app's guess (or the time you stepped to), so saving there **confirms it**, and the sheet says so
  (**Saving also confirms the up time shown on the page.**). Where you already gave an answer, or the question is
  "Up between" and you have not picked a time, the sheet says only that a time you change is saved.
  **Closing the sheet (Escape, a tap outside it, the ✕) throws away what you typed in
  it**; nothing is saved by closing. If the row already holds an answer for either time it reads it out
  (**You said in bed 6:49 pm.**), so a saved answer is never hidden. If the app found no wake-up time
  for the night at all, there is nothing to confirm, so the screen opens straight onto the time field,
  and the row says to add when they went to bed and fell asleep (both are needed to make it a slept
  night).
- **The sheet's Save sends what the page's buttons always sent.** Saving a bedtime, fell-asleep time or
  note from the sheet also records the wake-up time the page shows (the app's guess, if you have not
  changed it), exactly as the bedtime fields did when they sat beside **That's right**. Nothing the
  server stores changed with the sheet.
- **Stepping or typing a wake-up time across or after noon follows the server's noon rule.** A bare
  time before 12:00 is the morning after the night, and from 12:00 it is the night's own day. A time
  that therefore lands on the wrong day (for example a wake that comes out before the asleep time) is
  refused with an ordering message, never stored as a wrong time. The -5m / +5m buttons never wrap
  past midnight.
- **No one was in the bed** is inside the sheet. It sends only that answer (and a note, if you typed
  one); any time typed on the page or in the sheet is dropped, never sent beside it. See
  ["No one was in the bed" says the whole night was wrong](#no-one-was-in-the-bed-says-the-whole-night-was-wrong-not-just-a-time).

The prompt appears once per night and goes for good once answered **or dismissed** (the **x** on the
card); nothing is asked about nights with no times to confirm. Either an admin or a caregiver can
answer, deliberately — the person who was in the room at 5am is the one who knows. Type times on your
own clock; they are recorded against the timezone in Settings, the same one the sleep card displays.
- **Confirming that a night was right is worth as much as correcting one** — it is what makes a
  future change to sleep detection provable rather than arguable. Confirming and correcting are
  separate buttons on purpose: the time we guessed is never one stray tap from being recorded as
  fact.
- **A save records only what you answered.** A wake-only answer stores your wake-up time and nothing
  else: not the app's asleep time, as if you had said it. The receipt reads back the same way
  (**You said up at 6:37.**).

#### What is no longer asked

Until this version the review also asked you to mark each recorded *got into / out of bed* event
right, wrong or "can't tell" against its still frame, to say what a wrong one really was, and to
pick a frame to take a time from. Nobody was answering that many questions each morning, so it is
gone from the screen: there is no event list, no photos, no **Quick check-in?** or **Still moving?**
card and no **Before bedtime** group. Answers already saved are kept, and so is everything behind
the screen (the events are still recorded, and the old way of saving still works for a page that
was open when the app updated). The screen also no longer shows **Answered by**; the app still
records who last answered a night.

#### In bed and asleep are two different answers

In the **Edit sleep times** sheet (the **Something else was off** row) you can give **In bed** (when they were put down) and
**Fell asleep**. On a night with a bedtime story they can be half an hour apart, and you can give
both. Both are optional, and each is recorded only if you type in it: the times the app guessed are
shown for you to edit, but they are never saved as yours unless you change them. "In bed" can't be
later than "Fell asleep"; the save is refused with a message if it is. If your review is left with
an in-bed time but no asleep time (you gave "In bed" on its own, or emptied "Fell asleep"), the
in-bed time is checked against the asleep time the app already has for the night instead, since
that is the one it will be shown next to. In the same way "Fell asleep" can't be later than "Got up
for the day", and an asleep time saved with no wake-up time is checked against the wake-up time the
app already has.

The check works the other way round too: **a wake-up time saved while your review has no asleep
time of its own is checked against the asleep time the app already has for the night.** This is the
check nearly every save meets now, because the screen asks only for the wake. Typing 18:37 for
06:37 is refused with a message instead of saving a night that ends before it began. A time typed
before 12:00 is read as the morning after, so a mistyped evening time is what it catches.

All of these allow one minute of slack (a time picked from a frame keeps its seconds, and a typed
time doesn't). They are checked against what you saved before as well as what you are saving now,
and a refused save stores nothing. They are checked only when a save gives or empties one of those
times: a note or a dismissal is never refused because the app's own night changed after you
answered.

#### The times wait for your timezone setting

Right after the page opens, the app may not have loaded the timezone set in Settings yet, and until
it has, the times on the page can be shown in the wrong zone (and saved that way). So the question,
**That's right**, **Not quite**, **Save** and the time fields stay greyed out (the question itself is
replaced by a line saying why) until it has loaded, usually a moment. **No one was in the bed**
doesn't involve a time and works straight away. If the setting can't be loaded at all, the line
becomes an error saying so and the times stay greyed out for that visit: reload the page. Every
time on this page, shown or typed, is in your **home** time (the timezone set in Settings), never
the time zone of the phone or browser you are using.

#### A night whose settings have changed

The review uses the same settings as the sleep detail page. For a finished night whose camera, timezone or
sleep window has changed since it was saved, the wake-up time it asks about (and the times under **Change
bedtime or fell-asleep time**) use the settings the night was saved with (see [Finished nights use the
settings they were saved with](#finished-nights-use-the-settings-they-were-saved-with)). So the time you
confirm is the one the child's card shows. Times are still shown, and typed, in today's timezone.
- If the settings for the night change while the review is open (someone edits the sleep window or the
  timezone, changes the camera, or the night is saved again), saving is refused: "The settings for this night
  changed while you were reviewing. Reload the page and check your times." Nothing is saved. **No one was in
  the bed** carries no time, so it is never refused for this. A review page that was open before this update
  isn't checked until it is reloaded.
- A night with no saved settings (not saved yet, or saved before nights recorded them) isn't checked this way
  either. If you change the sleep window or timezone, reload any review page that is already open.
- Times you type are read in the timezone set in Settings when you press save. A timezone change on a night
  already shown with its saved settings doesn't change those settings, so that save isn't refused, and times
  typed on a page opened before the change can land at the wrong hour. Reload the page after changing the
  timezone.

#### Your times become the ones shown

Once you correct a night, the sleep detail page shows *your* times, marked **You corrected this**. If you move
the asleep or wake-up time on a night the app scored as slept, the app measures the night between your times
while it still has the camera samples (about 30 days) and saves that measurement with your answer. The child's
card and the detail page then show the same two times and the same figures for minutes asleep, awake and
unknown, wake-ups, and longest stretch, also after the samples are gone. Minutes the cameras did not see
inside your times are unknown. If you give an asleep time earlier than the app's, any minute in between with
movement or sound counts as awake but never as a wake-up: the app did not look for wake-ups before its own
asleep time, so this is a judgement from the raw pre-onset timeline, not a measurement with the later
movement-or-cry witness rule. It is stricter than the rest of the night, where a
short stir still counts as asleep. If your wake-up time cuts a wake-up to under five minutes, those minutes
count as awake but not as a wake-up, like a stir. The exception is a wake-up the app counted itself (one that
began before its own wake-up time): it still counts when your time is the app's or later. Its morning
wake-up, which begins at that time, is not one of those. If neither sleep time moves from the app's saved
night, its figures stay the app's own. This is different from **Recompute this night**, which re-runs the
detector: correcting records what *you* know, recomputing re-asks the *app*.

Without that measurement (a correction made before this was added, whose samples are gone, or one the app
could not measure), the night reads as it did before: the asleep total is an estimate that can include
minutes the cameras did not see, the wake-ups and minutes awake stay the app's own and may not fit your
times, and the longest stretch is never longer than the asleep total. The child's card then reads the saved night and the detail page works it out fresh, as
for a night you have not corrected, so the two can differ a little.

The wake-up list and sleep bar use your times when that measurement is available. Wake-coloured segments
outside your corrected span are by design: the detector paints its morning run as a wake. On a night you have not
corrected, activity that starts after your child is up is drawn as awake. Room visits, alerts, bed
transitions and restlessness still describe what the detector saw. Alerts and automatic wake clips are fetched
only up to the detector's morning end, so a later time you enter may have none beside it.

- A corrected **In bed** only moves the "in bed" time. Saving the review records only the times you
  answered: a wake-only answer stores your wake-up time, and the asleep time stays the app's. Where a
  time you saved matches the saved detector night and you moved no other sleep time, its figures stay
  the detector's. When a measurement was saved for a moved sleep time, the card and detail page use it,
  even if a later fresh calculation happens to match the time you entered.
  When you give an in-bed
  time, the card and the detail page show it next to the asleep time even if you corrected that too
  (they hide the *detector's* put-down beside a corrected asleep time, because it may belong to the
  bedtime you overruled). Either way it only shows when it is at least a minute before "asleep".

### A night you have corrected is locked

Once any correction is saved (an in-bed, asleep or wake
time, "No one was in the bed", or a plain **That's right**), the night's saved summary is complete:
the nightly update stops refining it and **Recompute this night** refuses it (the dialog says the
night is locked). Dismissing the card is not a correction and locks nothing. A note isn't a correction
either, but the review always saves a wake-up time with it (see [Your times become the ones
shown](#your-times-become-the-ones-shown)), so **a note saved from the review does lock the night**.
Only a note sent on its own through the API, or an event answer sent that way, locks nothing. This is
the same for every child and every install.

| | Before you correct a night | After |
|---|---|---|
| Nightly update (the ~3 hours after the window closes) | keeps refining the saved summary | leaves it alone |
| **Recompute this night** (admins) | can re-save it | refused: "locked because you corrected it" |
| Follow-up "Sleep report updated" push | can be sent once, within about 3 hours of the window closing | not sent |
| Sleep detail page | worked out fresh each time (once finished, with the settings it was saved with) | still worked out fresh each time, with the settings it was saved with and your times laid over it |
| Editing or removing your correction | — | always allowed |

**Recompute this night** (admins only; in the **⋯** menu at the top of the sleep page) is on every night that was scored, including one that shows
**No one in the bed**, whether the detector scored it empty or you flagged it. It works the same way
there: the first press compares the saved summary with the current one and saves nothing, the second
saves. A flagged night is a corrected night, so it normally opens on "locked" until you remove the correction (once its saved summary is final, as described in [A night you have corrected is locked](#a-night-you-have-corrected-is-locked)). It is
not offered on nights with sleep tracking off. On a night that now shows no data or no clear sleep it is
offered only to re-score the night with the settings it was saved with, and only when those differ from
today's (see [Using the settings a night was saved with](#using-the-settings-a-night-was-saved-with)).

#### What gets locked is the night as it is when you save

If last night's saved summary was still
being refined (the first ~3 hours after the window closes), saving your correction first stores the
night freshly worked out at that moment, then locks it, so an early rough pass isn't what gets kept.
Any other night — an older one, or one whose summary had already settled — is locked as it is:
correcting it never re-scores it (only an admin's Recompute does that, and only on an unlocked
night). Later saves on a night that is already locked (changing your times, a note, an event
answer) never re-work it either.

#### Removing your last correction unlocks the night

While it is still "last night", the nightly
update then refines it once more if it had not finished doing so before you corrected it. Past the
~3 hours that pass only updates the saved summary: no "Sleep report updated" push goes out that late.

#### How to remove a correction (unlock a night)

Either:
  - an admin opens **Recompute this night** on the sleep detail page, which says the night is locked,
    and presses **Remove my correction** (it asks you to confirm first); or
  - for a night you marked "No one was in the bed", anyone opens the review (**Change what you told us
    about this night**) and presses **Someone was in the bed**.

  The review can still empty a time, for an admin or a caregiver: clear **Got up for the day** (and
  **Fell asleep** and **In bed** in the **Edit sleep times** sheet), then **Save**. A
  cleared time is removed; one you leave alone is kept. Emptying all three removes the correction.
  **Remove my correction** is the admin's other route, and a save sent straight to the API that
  empties all three times does the same.

  The button **removes** the times you entered (or your "No one was in the bed" answer); it does not
  hide them, and nothing brings them back. Your answers to the individual events (and their reasons)
  and your note are kept, and so is the night's saved summary: the button only unlocks the night, it
  does not recompute it. Press **Recompute this night** afterwards to see the app's own figures beside
  the saved ones, which may be wrong (that is why you corrected the night). To keep a correction after
  that, enter your times again, and the night locks again when you save them. The one side effect:
  removing a "No one was in the bed" answer counts as answering the review, so a dismissed prompt
  returns and the review no longer names who removed it (the app still records it).

#### Known limits, all documented rather than fixed

  - A night corrected early (say 07:15, when the window closed at 07:00) keeps any time you did
    *not* correct at the value it had then. A detected wake-up that would have settled from 06:50
    to 07:15 an hour later stays at 06:50. Correct that time too if it matters (a wake-only answer
    leaves the app's asleep time as it had it).
  - "Freshly worked out at that moment" is the moment you press save, not the moment you opened the
    page. A detected wake-up keeps moving until about 10:00 as the morning's activity is taken into
    account, so on a page left open for a while the saved night can differ a little from what the
    page showed you. That saved version is the one that locks. (What the page showed is still
    recorded with your answer.)
  - A night corrected before its first summary was saved (possible from the sleep detail page in
    the first half hour after the window closes), or while that summary was still "no data", locks
    at the first real summary the nightly update saves after your correction. That update still
    sends the usual first sleep report and makes the night's timelapse. (Saving the correction does
    not save that summary itself, on purpose: the nightly update's first pass is the one that sends
    the report and makes the timelapse.) If that first summary says "no one in the bed" where a later
    one would have found your child, the night is still not looked at again (it is locked). If your
    correction has both an asleep and a wake-up time, the card and the detail page show it as a slept
    night anyway (see the #355 point on correcting such a night in [Known limits, all documented rather than fixed](#known-limits-all-documented-rather-than-fixed)); with only one of
    them it stays "no one in the bed". Remove your correction (while it is still last night) to let the
    nightly update look again. The night's timelapse frames are kept until then (until the next
    night's window closes), so if that look finds your child, the night still gets its timelapse
    ([recording.md](recording.md#retention-and-what-deleting-removes)). In the same way, if that
    first summary has no wake-up time yet (the morning's departure was still being confirmed when it
    was saved), the night keeps showing no wake-up time until you add one to your review.
  - The sleep detail page always works the night out fresh and lays your times over it, so its
    total asleep and wake-ups can differ a little from the locked summary on the child's card. A night
    whose asleep or wake-up time you moved, and that the app measured between your times, is the
    exception: both pages show that saved measurement (see [Your times become the ones
    shown](#your-times-become-the-ones-shown)). Otherwise the difference holds even though a locked
    night is shown with the settings it was saved with (see [Finished nights
    use the settings they were saved with](#finished-nights-use-the-settings-they-were-saved-with)):
    the page sees the whole morning's data, which a night locked early did not.
  - The review page starts from the night worked out fresh when you open it (with the same settings as
    the detail page), while the child's card shows the night as it was saved. When those differ (a page
    left open while the detected wake-up moved on, or an older night saved by an earlier version of the
    detector), the
    wake-up time you save unchanged is the review page's, so the card shows that and
    recalculates its total to fit it, even if you only marked **In bed**. The sleep detail page,
    which works the night out fresh, may keep its own total instead, unless the app saved a
    measurement for that time: then both show it. Each screen's total always fits the times it shows;
    they just aren't always the same total.
  - **Correcting a night the app called "no one in the bed" makes it a slept night (#355).** Open the
    night on the sleep detail page and press **Was this night right?** (the morning card on the child's
    page never asks about such a night). Give both an asleep and a wake-up time and the night is shown
    as a normal night on the child's card, marked **You corrected this**, and on the sleep detail page,
    where the button then reads **Change what you told us about this night**. Your two times are taken
    as given: asleep = your wake-up minus your asleep time; wake-ups 0; awake 0; longest stretch =
    asleep. The app had measured no movement in the bed, which is what "no one in the bed" means, so 0
    wake-ups is what it saw, not a count of what happened. **Known limit:** minutes with no video are
    not subtracted on such a night, unlike on a night the app scored itself (next point), because the
    app found no sleep of its own to count them against, so it cannot tell whether a gap fell inside
    your times. If the cameras missed minutes inside the span you entered, they are counted as slept.
    The detail page has no minute-by-minute timeline or wake list for such a night (none was recorded).
    The saved summary is not rewritten: removing your correction brings back "no one in the bed"
    exactly. Compared with the other corrections:

    | | Night the app scored (slept) | Night the app called "no one in the bed" |
    |---|---|---|
    | Both times given | your times, total recalculated | becomes a slept night, with the figures described in the bullet above this table |
    | Only an asleep **or** only a wake-up time, or only **In bed** | your time laid over | stays "no one in the bed" (and locked); the night itself shows no times on the card or the detail page, and your time appears only in the "that's recorded" receipt and in the review |
    | Wake-up not after asleep | total floored at 0 | stays "no one in the bed" |
    | Night still in progress | your times laid over | stays as the cameras see it now |
    | **No one was in the bed** (your answer) | "no one in the bed" | "no one in the bed" (your answer always wins) |

    Only the child's card and the sleep detail page show such a night as slept: they lay your review over
    the night. Everything that reads the saved summary instead still sees "no one in the bed", because a
    correction never rewrites that summary (that is what lets removing it bring the night back, and why
    the lock works as before). So the morning report and push, which are built from the app's own
    summary, say "no one in the bed" for that night, even when you corrected it before they were sent;
    and the sleep ↔ temperature averages, which read only nights the app saved as slept, leave it out.
    That is deliberate (decided for #755), not an oversight. The averages compare room temperature with
    wake-ups, and a corrected "no one in the bed" night shows 0 wake-ups only because nothing was measured,
    not because none happened, so counting it would add an invented calm night. A report built over your own
    correction would also only repeat what you just typed.
    Only a "no one in the bed" night is promoted; "no data" and "no sleep" nights are not.
  - A moved time on a night the app scored as slept is measured between your times while the night's
    camera samples exist (about 30 days), when you save and again by the nightly update for corrections
    saved earlier. Once saved, that measurement keeps the same times and figures on the card and the
    detail page after the samples are gone. If the app cannot measure a correction, the night reads as
    it did before (see [Your times become the ones shown](#your-times-become-the-ones-shown)): wake-ups
    and minutes awake stay the app's own and may not match your times, the asleep total is an estimate
    that can include minutes the cameras did not see (the camera-outage limit in
    [KNOWN-ISSUES.md](../KNOWN-ISSUES.md)), the longest stretch is capped at that total, and the detail
    page shows the app's own wake list and bar.
  - Nights corrected **before 0.35.0** were locked, as they were last saved, from the moment that
    version was installed.
  - The sleep ↔ temperature averages read the detector's saved figures and never apply time
    corrections, locked or not (a night marked "No one was in the bed" is left out of them).
  - The app's own wake-up time, saved unchanged (**That's right**, or **Not quite** with the field
    left as the app had it), is saved as exactly the time the page showed, as long as it is
    a time the app could have worked out for that night. That means inside the child's sleep window
    widened the way the detector widens it: asleep times are looked for from 3 hours before the
    window opens, wake-ups up to 3 hours after it closes. The app's own times always are, unless the
    window was changed in Settings, or the app's timezone was, while the page was open. Any other time, including every **In
    bed** time, is dated by the clock alone: before 12:00 is the morning after the night's date, 12:00
    or later is the night's own evening. That is right for most nights, but not for a time that really
    belongs on the other side of that line: a wake-up you correct to after midday (a detected one can
    be, when the sleep window ends after 09:00), an asleep time you correct to before midnight on a
    window that opens just after midnight, or any time on a sleep window that crosses local midday
    (for example a night-shift family's 10:00 to 18:00). Typed, such a time lands on the wrong day,
    which shows up as "In bed can't be after Fell asleep" or "Fell asleep can't be after Got up for
    the day". That includes a time from an earlier save that the form shows again, because only the
    app's own times are matched. So once the app no longer has a night's after-midday wake-up itself,
    re-saving the review for that night saves it a day early, and is refused if the app has an asleep time
    for the night that the early wake-up now precedes (see [the wake-up time check](#time-validation-limits)). That is always
    the case on a night older than 30 days, whose minute-by-minute data is gone so the app has no times
    of its own for it, and on a newer night if the app's own wake-up has moved since you saved yours.
  - On the night the clocks go back, the hour that happens twice can't be told apart as an HH:MM. The
    app's own time in it, saved unchanged, keeps the occurrence the page showed. A time you type in
    that hour is read as whichever occurrence the timezone arithmetic lands on, which depends on the
    timezone: the second one at or east of UTC (Europe, Australia, New Zealand), the first one west of
    it (the Americas). Only a time inside that one hour, one night a year.
  - The checks against the times the app already has for the night (see [In bed and asleep are two
    different answers](#in-bed-and-asleep-are-two-different-answers)) use the night as it was saved when you press save. If last night's summary
    was still being refined, saving then stores it freshly worked out (see [What gets locked is the night as it is when you save](#what-gets-locked-is-the-night-as-it-is-when-you-save)), and in the rare
    case that moves the app's asleep time earlier than an in-bed time you gave without an asleep
    time (or its wake-up time earlier than an asleep time you gave without a wake-up time), the save
    still goes through, and the card then hides your in-bed time (or shows asleep after up). Giving
    both times avoids it.

##### Time validation limits

  - A wake-up time saved while your review has no asleep time is checked against the asleep time the
    app has stored for the night (see [In bed and asleep are two different answers](#in-bed-and-asleep-are-two-different-answers)).
    It is not checked when the app has no stored night yet, or a stored night with no asleep time:
    there is nothing to compare with, and a mistyped wake-up is saved. If last night's summary is
    still being refined when you save, the comparison uses the version stored before your save.
  - A save that empties just the wake-up time, beside an asleep time already in your review, is not
    checked against the app's wake-up time, so an asleep time after it can be left standing. The
    review screen can send that save (clear **Got up for the day** and **Save**).
  - Only just after updating to 0.35.0: a review page that was already open before the update has no **In
    bed** field. If it saves an asleep time earlier than an in-bed time someone else has since saved
    from an updated page, the save is refused ("In bed can't be after Fell asleep") and that old page
    has no way to show or change the in-bed time. Reload the page.

### The detector's own answer is kept underneath, not overwritten

That is deliberate — it is what a future improvement gets scored against. Nothing you enter here changes how sleep is detected.

### "No one was in the bed" says the whole night was wrong, not just a time

In the **Edit sleep times** sheet (opened from the **Something else was off** row under the question)
is a button, **No one was in the bed**, for the case those don't fit at all — a night the detector scored as sleep, or as a wake
or two, when nobody was actually there. It changes the child's card and the sleep detail page to say
"You said no one was in the bed", the same way a time correction already shows your own times
instead of the detector's, and it is per night and per child — there's no house- or timezone-specific
assumption in it. **Someone was in the bed** undoes it and brings the detector's own night back.
- **What does and doesn't come back.** Undoing restores the detector's answer, but **not** any time
  you had typed before you flagged the night — flagging clears those, and they are gone for good.
  If you undo without typing anything new, the morning card then shows neither "ask" nor "done" for
  that night: this is a known limit of the undo, not a bug, and the way past it is to type the real
  times in again.
- **Unlike a night the detector itself scores empty, nothing is deleted.** That night's timelapse and
  any recorded transition frames are kept exactly as they would be for any other night. The flag is
  reversible, and a tap on this screen should never destroy video that undoing the tap could not
  bring back.
- **Excluded from the sleep ↔ temperature averages** on the sleep detail page, so a night that never
  happened can't drag those numbers around. A push notification already sent before you flag the
  night cannot be recalled, but the automatic follow-up telling you when they got up is skipped once
  you have.

### The card confirms it

After you answer, the prompt becomes a short receipt showing what you
said, and only that: a wake-only answer reads **You said up at 6:37.**, not a bedtime you never
gave. An answer that includes more reads them in the order they happen (**You said in bed 6:49,
asleep 7:13, up at 6:37.**). Tapping the receipt lets you change your mind.

### Any night can be reviewed, not just last night

The sleep detail page has **Was this night
right?** for whichever night you are looking at — that is how you correct a night you already
answered, since the card only ever offers nights you haven't. It is on every finished night shown as
slept or as "no one in the bed" (the card never asks about a "no one in the bed" night, so this is the
way to correct one, #355); a night still in progress, and a "no data" or "no sleep" night, have no
such button. Saving from there keeps you on that
night and shows the receipt in place, so working back through a run of nights doesn't send you to
re-pick the date each time. It asks the same single question as the morning card. A night the app
called "no one in the bed" has no wake-up time to confirm, so its review opens on the time field
with **Something else was off** under it: give both times there to make it a slept night
(a wake-up on its own leaves it "no one in the bed", see the table under the #355 point in
[Known limits, all documented rather than fixed](#known-limits-all-documented-rather-than-fixed)).

### Reviews are kept forever

Unlike the sleep minute-data behind them (30 days) or the recorded
events (45 days), reviews are kept forever. They are a few hundred bytes a night, and their whole value is being comparable
years later. A recorded event you have **judged** is also kept past the usual 45 days, along with
its frame, so a labelled picture is never deleted on a timer.

## Re-working out a night (admins)

A night's summary is worked out the morning after, then kept until an admin updates it. If sleep detection
is improved later, an already-recorded night keeps showing
the old answer while the detail view, which works the night out fresh each time you open it (always with
today's detection rules), shows the new one. **Recompute this night** on the sleep detail page reconciles
them. It compares what is *saved* — the summary on the child's page — against what the recorded movement
now says with today's settings (even when the page is showing the night with the settings it was saved
with; tick the option below to use those instead), and shows
you exactly what would change (bedtime, wake time, how long they slept, how many wake-ups) *before*
anything is saved. You can cancel. Admins only. **A night someone has corrected in the morning review
is locked and is not recomputed** — the dialog says so, and the API answers `409` with
`reason: "reviewed"`. Remove the correction first if the night really should be re-scored: the dialog
has a **Remove my correction** button for it (see [How to remove a correction](#how-to-remove-a-correction-unlock-a-night)).
**It can never make a night worse:** the minute-by-minute data behind a night is only kept for 30
days — the same span the date picker offers — so the oldest night you can browse sits right on that
edge. If its data has aged out, the recompute is refused and the saved summary is left alone, rather
than being replaced with "no data". The same refusal protects a night saved before a detection change
that would now come out "no data" for another reason — for example most of it had sound but no video.
(With today's settings the page only offers Recompute on a night that still scores, so that refusal is only
seen through the API, or after choosing the saved settings below; its 409 says which reason applied —
`reason`, `status`, `coverage_minutes` — see [KNOWN-ISSUES.md](../KNOWN-ISSUES.md), "Minutes with no video
are unknown in the sleep numbers".)

### Using the settings a night was saved with

Each saved night records what it was worked out from: which camera (by its id), the timezone, the sleep
window actually used, and the version of the detection rules. If the camera, timezone or window has changed
since (the camera was turned off, moved to another child or is no longer the main camera, the tiles were
rearranged, or the window or timezone was changed), the Recompute dialog offers **Use the settings this night
was saved with**, and says what changed ("Saved with: … Now: …").

**Default: off, every time the dialog opens.** Left off, Recompute works the night out with today's settings,
exactly as before. Ticked, the dialog shows the night worked out with the camera, timezone and window it was
saved with, beside the saved summary, and **Save the new numbers** saves that. This is what makes a night
whose camera has since been turned off re-scorable at all: with today's settings it reads "no data", so on
such a night (and on one that now reads "no clear sleep") the dialog offers only this choice.

| | Today's settings (the default) | The settings the night was saved with |
|---|---|---|
| Camera, timezone and sleep window | today's | the ones saved with the night |
| Detection rules | today's | today's too: rules can't be replayed |
| Room temperature and the alert list | today's cameras | today's cameras |
| A night that now reads "no data" or "no clear sleep" | not offered | offered, when its saved settings differ from today's |
| A night saved before nights recorded their settings | — | shown greyed out: "This night was saved before the app recorded its settings." |
| A record that can't be read | — | greyed out: "The settings saved with this night can't be read." |
| The saved camera has since been deleted | — | nothing is saved; the dialog says the camera no longer exists |
| A night you have corrected (locked) | refused | refused |
| Turning a scored night into "no data" | refused | refused |

The option does not appear when the saved settings are the same as today's (there is nothing to choose), or
when nothing is saved for the night yet. Nights saved before this was recorded have no record and are not
filled in after the fact; an older night gets one the next time it is saved (for example by the morning
update while it is still last night, or by a Recompute).

Known limits:
- **Last night can be re-saved with today's settings.** For about 3 hours after its window closes, the nightly
  update keeps refining last night's saved summary, and it always uses today's settings. A save with the saved
  settings in that time can be replaced on its next pass (every 30 minutes). To keep it, save once the night has
  settled, about 3 hours after the window closes.
- After any save the detail page goes back to its default view, which shows the night with the settings it was
  just saved with (see [Finished nights use the settings they were saved
  with](#finished-nights-use-the-settings-they-were-saved-with)).
- A camera that moved to another child during the night or the 3 hours either side of it is replayed with what
  it saw in its new room. One that moved later is replayed correctly.
- Whether sleep tracking is on follows today's setting.

For developers (the API behind the dialog, the detail page and the morning review):
- `GET /api/children/:id/sleep/:date?context=auto|stored|current`: `current`, or no `context`, is today's
  settings, as before. `auto` (reads only; the detail page sends it) uses the night's saved settings when the night
  is finished (the saved row's `window_end` has passed, and the night is not in progress under today's window),
  its `scoring_context` can be read, sleep tracking is on
  and the saved camera, timezone or window differ from today's, and today's otherwise. `stored` always uses the
  night's saved `scoring_context`; anything else is a `400`. A night with no usable record (no saved row, `null`,
  or a record that can't be read) answers `400` with `reason: "no_stored_context"` for `stored`. Like any read,
  the answer has a parent's correction laid over it; add `raw=1` (only with `context`) for the detector's own
  answer, which is what a save stores. When saved settings are used (`stored`, or `auto` when it applies) the
  answer carries `scoring: { source, algo, current_algo, algo_differs, problem }`.
- With `auto`, `current` or no `context`, a night for which `auto` would use the saved settings also gets
  `scoring_view: { applied, stored, current, camera_names, algo_differs }`: `applied` is `stored` or `current`
  (which settings this answer used), `stored` and `current` are the two settings, `camera_names` their cameras'
  names now (`null` for a deleted one). Any other night has no `scoring_view` and is unchanged.
- Add `store=1` (admins only; for anyone else it stays a read) to save it. `auto` cannot be saved (`400`): a
  save names its settings, `stored` or `current` (or no `context`, today's). The saved record is the night's
  camera, timezone and window with today's rules version. Refusals, in this order: `reviewed` (a corrected,
  locked night), `stored_camera_missing` (`409`: the saved camera has been deleted; nothing is saved), then the
  usual `would_downgrade` and wake-time refusals. `expect_context=<the scoring_context string you read>` makes
  the save answer `409` with `reason: "context_changed"`, saving nothing, if the night was saved again in the
  meantime; the dialog always sends it.
- The morning review, `GET /api/children/:id/review/:date`, makes the same choice as `auto` and adds
  `settings: { key, tz }`: `key` is the night's `scoring_context` string when its saved settings are used, else
  `""`, and `tz` is the timezone its event list was built in. A `PUT` that sends `settings_key` answers `409` with
  `reason: "settings_changed"`, saving nothing, when the key no longer matches; without `settings_key` nothing is
  checked.
- `?stored=1` also returns `contexts: { stored_state, stored, current, differs, camera_names }`, where
  `stored_state` is `none` (no record), `unreadable` or `ok`, and `differs` counts the camera, timezone and
  window but not the rules version. Camera names are looked up when asked (`null` for one that no longer
  exists). More in [architecture.md](architecture.md), "Data layer".

## Updating past nights (admins)

After a sleep-scoring change, open **Settings → General → Update past nights** and press **Check what would change**.
The check shows each child's changed nights, unchanged nights and reasons for skips. It saves nothing.
The update requires that check first. Press **Update N nights** to apply the checked changes. If any candidate
night's result changes between the check and the update, nothing is applied; check again. Nothing runs automatically, and this action can be used again after
later scoring changes.

The action uses each night's saved camera, timezone and sleep window with today's scoring rules. It works
from oldest to newest because a later night's wake calculation can depend on earlier stored nights. It leaves
corrected or reviewed nights alone, including nights with only an answered or dismissed review. It also leaves
the nightly job's current night, nights without saved settings, nights with sleep tracking off, and nights
without all the minute or unprotected alert data needed for a faithful replay. Protected clips can outlive
ordinary alert history and do not satisfy that requirement. Minute data is normally kept 30 days.
Alert history is judged across all cameras: one ordinary alert from before the night, on any camera, shows that
nothing since has been removed, so a camera that never alerts is not skipped for it. After **Clear history**, earlier
nights stay skipped, because the alerts that could change them are gone.
The existing guards also leave a night alone if its saved camera is missing, the replay would lose its score
or a notified wake time, or a scored night would become empty. Room climate (including the stored climate
summary) and sensor evidence are kept from the original row; this action re-scores sleep, not the room's measurements.

**Undo these changes** asks for confirmation and makes one attempt on the latest update batch only. A night
saved again or reviewed since that update is left as it is, even if the later save or review is removed.
Notification history is kept. Each run has its own batch; older batches are not offered for undo.
The whole run across all children is one synchronous transaction. On 2026-11-24, it took about 0.2 s
for 200 stored nights with 16 changed on a production snapshot, and 0.05 s on a staging snapshot.

## Known limits

The limits are described beside the behaviour they affect:

- [Bedtime and put-downs](#bedtime-is-a-guide-not-a-boundary)
- [A microphone that looks faulty](#a-microphone-that-looks-faulty)
- [Getting up and returning to bed](#a-child-who-gets-out-and-climbs-straight-back-in-has-not-got-up)
- [An exit far earlier than usual](#an-exit-far-earlier-than-usual-does-not-end-the-night)
- [Stirring minutes and the saved summary](#two-more-facts-are-saved-with-each-night)
- [The sleep score](#known-limits-of-the-score)
- [Motion camera sampling](#when-the-motion-camera-samples)
- [Review corrections and locks](#known-limits-all-documented-rather-than-fixed)
- [The detail page and a night's saved settings](#finished-nights-use-the-settings-they-were-saved-with)
- [Recompute with a night's saved settings](#using-the-settings-a-night-was-saved-with)
- [Video gaps on the detail page](#the-detail-view)
- [Room temperature comparisons](#room-temperature-optional)
