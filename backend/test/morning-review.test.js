// The morning review — recording what actually happened, from the person who was there.
//
// Why this exists at all: every sleep change so far has been judged against the owner's recollection
// the next morning ("around 6am"). That was fine while errors were measured in hours. It stopped being
// fine when they reached ~10 minutes, because the error became smaller than the measurement — and the
// same handful of nights was used to design a change AND to validate it, so nothing was ever held out.
//
// ⚠️ The subtle part is NOT the form. It is that `computed_*` is captured at the moment of judging.
// A completed night's computed wake genuinely moves through the morning (measured 2026-08-29: 05:51 at
// 08:16 and 08:31 at 09:50 — same night, same data, as ordinary daytime activity accumulates inside the
// analysis lookahead). A ground-truth row storing only the true time would silently re-score itself
// against a different answer later, and "were we right about this night" would change its own mind.

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, cleanupTempDataDirs, makeUser, makeSession, signToken, mountRouter, call } from './helpers/harness.js';

useTempDataDir();

const { default: db } = await import('../src/db.js');
const { computeAndStoreNight } = await import('../src/lib/sleepAnalysis.js');
const { pendingReview, getNightReview, saveNightReview, localHmToUtcSql, applyCorrection,
  reviewCardState, transitionInstant } = await import('../src/lib/sleepReviews.js');
const { recordBedTransition, setTransitionVerdict, getLingeringBedMotion, TRANSITION } = await import('../src/lib/bedTransitions.js');
const { lastCompletedNightDate } = await import('../src/lib/sleepAnalysis.js');
const { default: childrenRouter } = await import('../src/routes/children.js');

const CHILD = 'mr-child';
const CAM = 'mr-cam';
const DATE = '2026-07-01';
const TZ = 'Australia/Melbourne';
const TZ_OFF = 10 * 3600 * 1000;

const at = (h, m, dayShift = 0) => new Date(Date.UTC(2026, 6, 1 + dayShift, h, m) - TZ_OFF);
const sqlTime = (d) => d.toISOString().slice(0, 19).replace('T', ' ').replace(/:\d\d$/, ':00');
const exactSql = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

let server;
let token;

const insertSample = db.prepare(
  `INSERT INTO activity_samples (camera_id, bucket_start, motion_level, motion_peak, sound_level,
     sound_peak, motion_frames, sound_windows) VALUES (?, ?, ?, ?, 0, 0, 1, 0)`
);

// A night that scores `ok`: plainly occupied, settling until 19:40, up at 06:00.
function laySamples() {
  for (let t = at(18, 20); t < at(7, 0, 1); t = new Date(t.getTime() + 60000)) {
    const moving = (t >= at(19, 30) && t < at(19, 40)) || (t >= at(6, 0, 1) && t < at(6, 20, 1));
    insertSample.run(CAM, sqlTime(t), moving ? 0.4 : 0.004, moving ? 0.4 : 0.004);
  }
}

before(async () => {
  db.prepare(`INSERT INTO settings (id, timezone) VALUES ('app', ?)
              ON CONFLICT(id) DO UPDATE SET timezone = excluded.timezone`).run(TZ);
  const admin = makeUser(db, { id: 'u-a', username: 'admin', role: 'admin' });
  token = signToken({ sub: admin.id, sid: makeSession(db, admin.id), role: 'admin', username: 'admin' });
  server = await mountRouter('/api/children', childrenRouter);
});

beforeEach(() => {
  for (const t of ['sleep_reviews', 'sleep_nights', 'activity_samples', 'bed_transitions', 'cameras', 'children']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  db.prepare(`INSERT INTO children (id, name, track_sleep, sleep_window_start, sleep_window_end)
              VALUES (?, 'Review Kid', 1, '19:30', '07:00')`).run(CHILD);
  db.prepare(`INSERT INTO cameras (id, name, rtsp_url, child_id, mediamtx_path, sort_order, disabled)
              VALUES (?, 'Bed cam', 'rtsp://example/x', ?, 'p', 0, 0)`).run(CAM, CHILD);
});

after(async () => {
  await server?.close();
  db.close();
  cleanupTempDataDirs();
});

// --- what the review stores ---------------------------------------------------------------------

test("the app's answer is frozen as what was ON SCREEN, not recomputed at save time", async () => {
  // THE regression test for this feature, and it must go through the REAL path: GET fills the form,
  // the night drifts while the page is open, PUT saves. An earlier version called computeNight AGAIN
  // at save time and stored that, so a person confirming "yes, 19:40 was right" had the row record the
  // app as having said nothing at all — a confirmation silently becoming a disagreement, in the one
  // table meant to settle such questions. Saving directly through the lib does NOT catch this.
  laySamples();
  const shown = (await call(`${server.url}/api/children/${CHILD}/review/${DATE}`, { token })).body.computed;
  assert.ok(shown.onset_at, 'the app had an answer on screen');

  db.prepare('DELETE FROM activity_samples').run(); // the night moves while the page is open

  const res = await call(`${server.url}/api/children/${CHILD}/review/${DATE}`, {
    method: 'PUT',
    token,
    body: {
      true_onset_local: '19:40',
      computed_onset_at: shown.onset_at,
      computed_wake_at: shown.wake_at,
    },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.review.computed_onset_at, shown.onset_at, 'what was judged, not what is true now');
});

test('a completed review is not blanked by a later partial save', async () => {
  // The two-phones case this app is built for: a stale card on a second device sends {dismissed:true}
  // after a parent has carefully filled the form on the first. Only supplied fields may be written.
  laySamples();
  await call(`${server.url}/api/children/${CHILD}/review/${DATE}`, {
    method: 'PUT', token, body: { true_onset_local: '19:40', true_wake_local: '06:00', note: 'kept' },
  });
  await call(`${server.url}/api/children/${CHILD}/review/${DATE}`, {
    method: 'PUT', token, body: { dismissed: true },
  });
  const row = db.prepare('SELECT * FROM sleep_reviews WHERE child_id = ?').get(CHILD);
  assert.equal(row.note, 'kept', 'the note survives');
  assert.ok(row.true_onset_at, 'and so do the times');
  assert.equal(row.dismissed, 1, 'and the dismissal is actually recorded, not merely implied');
});

test('a second review of the same night replaces the first rather than duplicating it', () => {
  laySamples();
  saveNightReview(CHILD, DATE, { trueWakeAt: exactSql(at(6, 0, 1)), note: 'first' });
  saveNightReview(CHILD, DATE, { trueWakeAt: exactSql(at(5, 45, 1)), note: 'corrected' });
  const rows = db.prepare('SELECT * FROM sleep_reviews WHERE child_id = ?').all(CHILD);
  assert.equal(rows.length, 1, 'one row per child-night');
  assert.equal(rows[0].note, 'corrected');
  assert.equal(rows[0].true_wake_at, exactSql(at(5, 45, 1)));
});

test('a review can record the truth even when the app had no opinion', () => {
  // No samples at all, so the night is no_data. The person still knows what happened, and that is
  // exactly the night worth capturing — "we saw nothing; they slept 19:40 to 06:10" is the most
  // damning record available, and must not be refused for lack of a computed value to compare against.
  const saved = saveNightReview(CHILD, DATE, {
    trueOnsetAt: exactSql(at(19, 40)), trueWakeAt: exactSql(at(6, 10, 1)),
  });
  assert.equal(saved.computed_onset_at, null, 'the app had nothing to say, and that is recorded');
  assert.equal(saved.true_onset_at, exactSql(at(19, 40)));
});

// --- the card on the child's page ---------------------------------------------------------------

// The card asks about recent nights, so these fixtures store a row against the night the backlog
// actually covers rather than the fixed DATE the analysis tests use. Storing the row directly is the
// point: `pendingReview` reads the SAVED summary — the same thing the card shows — and must not depend
// on recomputing anything.
function storeNight(nightDate, status = 'ok') {
  db.prepare(
    `INSERT INTO sleep_nights
       (child_id, night_date, window_start, window_end, status, onset_at, wake_at, asleep_minutes)
     VALUES (?, ?, ?, ?, ?, '2026-08-29 09:33:00', '2026-08-29 19:48:00', 615)`
  ).run(CHILD, nightDate, `${nightDate} 09:30:00`, `${nightDate} 21:00:00`, status);
}

test('a scored, unreviewed night is offered for review', () => {
  const night = lastCompletedNightDate(CHILD);
  storeNight(night);
  recordBedTransition(CAM, TRANSITION.OUT_OF_BED, 0.4);
  const p = pendingReview(CHILD);
  assert.ok(p, 'there is a night to review');
  assert.equal(p.night_date, night);
});

test('the card only ever asks about LAST night, never an older one', () => {
  // An earlier version offered the most recent UNREVIEWED night within a week. Every answer or
  // dismissal then made the card jump further back, so it walked away through the week while the night
  // you actually wanted was no longer on offer — "the card I originally selected for 5.49 is now
  // gone". Older nights are reached from the sleep detail page instead, which can reach any of them.
  const anchor = lastCompletedNightDate(CHILD);
  const [y, m, d] = anchor.split('-').map(Number);
  const threeNightsAgo = new Date(Date.UTC(y, m - 1, d - 3)).toISOString().slice(0, 10);

  storeNight(threeNightsAgo);
  assert.equal(pendingReview(CHILD), null, 'an older unreviewed night is NOT offered');

  storeNight(anchor);
  assert.equal(pendingReview(CHILD).night_date, anchor, 'last night is');
});

test('answering last night does not make the card jump to an older one', () => {
  const anchor = lastCompletedNightDate(CHILD);
  const [y, m, d] = anchor.split('-').map(Number);
  storeNight(new Date(Date.UTC(y, m - 1, d - 2)).toISOString().slice(0, 10));
  storeNight(anchor);

  saveNightReview(CHILD, anchor, { trueWakeAt: exactSql(at(5, 29, 1)) });

  assert.equal(pendingReview(CHILD), null, 'nothing left to ask about');
  assert.equal(reviewCardState(CHILD).state, 'done', 'it shows the receipt for last night instead');
});

test('the most recent unreviewed night is the one offered', () => {
  const anchor = lastCompletedNightDate(CHILD);
  const [y, m, d] = anchor.split('-').map(Number);
  const older = new Date(Date.UTC(y, m - 1, d - 4)).toISOString().slice(0, 10);
  storeNight(older);
  storeNight(anchor);
  assert.equal(pendingReview(CHILD).night_date, anchor);
});

test('answering it stops the card coming back', () => {
  const night = lastCompletedNightDate(CHILD);
  storeNight(night);
  assert.ok(pendingReview(CHILD));
  saveNightReview(CHILD, night, { trueWakeAt: exactSql(at(6, 0, 1)) });
  assert.equal(pendingReview(CHILD), null);
});

test('dismissing it also stops the card coming back', () => {
  // Dismissal has to be as final as answering. A card that reappears after being dismissed teaches the
  // habit of ignoring it, and then the nights that DO matter get ignored too.
  const night = lastCompletedNightDate(CHILD);
  storeNight(night);
  saveNightReview(CHILD, night, { dismissed: true });
  assert.equal(pendingReview(CHILD), null);
});

test('a night with nothing to confirm is never offered', () => {
  // no_data and empty carry no times to be right or wrong about.
  for (const status of ['no_data', 'empty']) {
    db.prepare('DELETE FROM sleep_nights').run();
    storeNight(lastCompletedNightDate(CHILD), status);
    assert.equal(pendingReview(CHILD), null, `${status} must not be offered`);
  }
});

test('a child who is not sleep-tracked is never asked about', () => {
  storeNight(lastCompletedNightDate(CHILD));
  db.prepare('UPDATE children SET track_sleep = 0 WHERE id = ?').run(CHILD);
  assert.equal(pendingReview(CHILD), null);
});

// --- verdicts on individual transitions ----------------------------------------------------------

test('a judged transition survives the prune that removes its unjudged neighbours', () => {
  // The whole point of collecting labels: an unreviewed guess is disposable, a labelled frame is the
  // scarce thing. If the 45-day sweep took both, a month of careful reviewing would quietly evaporate.
  const judged = recordBedTransition(CAM, TRANSITION.OUT_OF_BED, 0.4);
  const unjudged = recordBedTransition(CAM, TRANSITION.INTO_BED, 0.4);
  db.prepare("UPDATE bed_transitions SET created_at = datetime('now','-90 days')").run();
  db.prepare("UPDATE bed_transitions SET verdict = 'correct' WHERE id = ?").run(judged);

  recordBedTransition(CAM, TRANSITION.OUT_OF_BED, 0.4); // any insert sweeps

  assert.ok(db.prepare('SELECT 1 FROM bed_transitions WHERE id = ?').get(judged), 'judged one kept');
  assert.equal(db.prepare('SELECT 1 FROM bed_transitions WHERE id = ?').get(unjudged), undefined, 'unjudged one swept');
});

test('the review lists the night’s transitions, each with its verdict and camera', () => {
  const id = recordBedTransition(CAM, TRANSITION.OUT_OF_BED, 0.4);
  db.prepare('UPDATE bed_transitions SET created_at = ?, verdict = ? WHERE id = ?')
    .run(exactSql(at(6, 0, 1)), 'wrong', id);
  const r = getNightReview(CHILD, DATE);
  assert.equal(r.transitions.length, 1);
  assert.equal(r.transitions[0].verdict, 'wrong');
  assert.equal(r.transitions[0].camera_name, 'Bed cam');
});


// --- lingering bed motion surfaced for owner verdicts (ROADMAP §1.2 item 3, Phase 2) ---------------

function layActiveMinutes(times, cameraId = CAM) {
  for (const time of times) insertSample.run(cameraId, exactSql(time), 0.4, 0.4);
}

test('lingering motion: four distinct active minutes with no return flag the exit', () => {
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(18, 0)));
  layActiveMinutes([at(18, 1), at(18, 4), at(18, 15), at(18, 59)]);
  const row = getNightReview(CHILD, DATE).transitions.find((t) => t.id === id);
  assert.equal(row.lingering_motion_minutes, 4);
  assert.equal(row.lingering_motion_gap_s, 60);
  assert.equal(row.quick_reversal_of, null);
});

test('lingering motion: a real return closes the evidence before four minutes accumulate', () => {
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(18, 0)));
  layTransition(TRANSITION.INTO_BED, exactSql(at(18, 4)));
  layActiveMinutes([at(18, 1), at(18, 2), at(18, 3), at(18, 4), at(18, 5)]);
  const rows = getNightReview(CHILD, DATE).transitions;
  assert.equal(rows.find((t) => t.id === id).lingering_motion_minutes, null);
  assert.ok(rows.every((t) => t.lingering_motion_gap_s === null));
});

test('lingering motion: fewer than four distinct active minutes do not flag', () => {
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(18, 0)));
  layActiveMinutes([at(18, 1), at(18, 2), at(18, 3), at(18, 3)]);
  const row = getNightReview(CHILD, DATE).transitions.find((t) => t.id === id);
  assert.equal(row.lingering_motion_minutes, null);
  assert.equal(row.lingering_motion_gap_s, null);
});

test('lingering motion: trailing lookahead includes evidence and a closing return after review noon', () => {
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(11, 58, 1)));
  layActiveMinutes([at(11, 59, 1), at(12, 0, 1), at(12, 1, 1), at(12, 2, 1), at(12, 4, 1)]);
  layTransition(TRANSITION.INTO_BED, exactSql(at(12, 3, 1)));
  const rows = getNightReview(CHILD, DATE).transitions;
  assert.deepEqual(rows.map((t) => t.id), [id], 'lookahead transitions are evidence, not review rows');
  assert.equal(rows[0].lingering_motion_minutes, 4, 'post-return motion is excluded');
  assert.equal(rows[0].lingering_motion_gap_s, 60);
});

test('lingering motion: leading lookback retains a pre-noon run anchor and its earlier evidence', () => {
  layTransition(TRANSITION.OUT_OF_BED, exactSql(at(11, 50)));
  layActiveMinutes([at(11, 51), at(11, 53), at(11, 55), at(11, 57)]);
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(12, 6)));
  const rows = getNightReview(CHILD, DATE).transitions;
  assert.deepEqual(rows.map((t) => t.id), [id]);
  assert.equal(rows[0].lingering_motion_minutes, 4);
  assert.equal(rows[0].lingering_motion_gap_s, 60);
});

test('lingering motion: getPriorTransitionType excludes a transition exactly AT the fetch boundary', () => {
  // Found by adversarial pre-merge review (a Claude subagent), 2026-09-14: `<` weakened to `<=`
  // survived every other test here because none placed a transition exactly on wideStart. A
  // genuine fresh run starting exactly there must not match itself as its own "prior" transition.
  layTransition(TRANSITION.OUT_OF_BED, exactSql(at(11, 0))); // exactly wideStart (startSql - 1h)
  layActiveMinutes([at(11, 1), at(11, 2), at(11, 3), at(11, 4)]);
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(12, 10))); // same-direction repeat, within the night
  const rows = getNightReview(CHILD, DATE).transitions;
  assert.deepEqual(rows.map((t) => t.id), [id]);
  assert.equal(rows[0].lingering_motion_minutes, 4, 'the 11:00 anchor must not be mistaken for its own prior transition');
});

test('lingering motion: the trailing lookahead is exactly one hour, not merely "some" lookahead', () => {
  // Found by adversarial pre-merge review (a Claude subagent), 2026-09-14: shrinking the widening
  // by 30 minutes survived every other test here, because the existing trailing-lookahead test only
  // placed evidence ~5 minutes past the boundary. Evidence near the full 60-minute edge discriminates.
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(11, 59, 1))); // one minute before next-day noon
  layActiveMinutes([at(12, 50, 1), at(12, 53, 1), at(12, 56, 1), at(12, 58, 1)]); // 51-59 min after the exit
  const rows = getNightReview(CHILD, DATE).transitions;
  assert.equal(rows.find((t) => t.id === id).lingering_motion_minutes, 4);
});

test('lingering motion: the leading lookback is exactly one hour too, not merely "some" lookback', () => {
  // Symmetric case the subagent flagged as likely but didn't separately verify. A run anchor 59
  // minutes before noon (just inside a full 1h widen) must still be found and evaluated; a shrunk
  // widen would exclude it from wideRows and, via getPriorTransitionType, wrongly suppress the
  // newer repeat that reports it as a boundary continuation.
  layTransition(TRANSITION.OUT_OF_BED, exactSql(at(11, 1))); // 59 minutes before noon
  layActiveMinutes([at(11, 2), at(11, 3), at(11, 4), at(11, 5)]);
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(12, 10))); // same-direction repeat, within the night
  const rows = getNightReview(CHILD, DATE).transitions;
  assert.equal(rows.find((t) => t.id === id).lingering_motion_minutes, 4);
});

test('lingering motion: a run continuing across the fetch boundary cannot fabricate a fresh flag', () => {
  // The plan-review counterexample: the true anchor is 10:00, outside the 11:00 fetch.
  // Its hour is quiet. Treating 18:00 as a new anchor would manufacture a false positive.
  layTransition(TRANSITION.OUT_OF_BED, exactSql(at(10, 0)));
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(18, 0)));
  layActiveMinutes([at(18, 1), at(18, 2), at(18, 3), at(18, 4)]);
  const row = getNightReview(CHILD, DATE).transitions.find((t) => t.id === id);
  assert.equal(row.lingering_motion_minutes, null);
  assert.equal(row.lingering_motion_gap_s, null);
  assert.deepEqual(getLingeringBedMotion(), [], 'the unbounded diagnostic agrees');
});

test('lingering motion: evidence before the displayed newest exit still populates that exit', () => {
  const oldest = layTransition(TRANSITION.OUT_OF_BED, exactSql(new Date(at(20, 0).getTime() + 30000)));
  layActiveMinutes([at(20, 1), at(20, 2), at(20, 3), at(20, 4)]);
  const newest = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(20, 6)));
  const rows = getNightReview(CHILD, DATE).transitions;
  assert.equal(rows.find((t) => t.id === oldest).lingering_motion_minutes, null);
  const flagged = rows.find((t) => t.id === newest);
  assert.equal(flagged.lingering_motion_minutes, 4);
  assert.equal(flagged.lingering_motion_gap_s, 30, 'gap starts at the oldest exit, not the displayed exit');
});

test('lingering motion: quick reversal and lingering flags coexist independently on one exit', () => {
  const ib = layTransition(TRANSITION.INTO_BED, exactSql(at(18, 0)));
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(new Date(at(18, 0).getTime() + 14000)));
  layActiveMinutes([at(18, 1), at(18, 2), at(18, 3), at(18, 4)]);
  const row = getNightReview(CHILD, DATE).transitions.find((t) => t.id === id);
  assert.equal(row.quick_reversal_of, ib);
  assert.equal(row.quick_reversal_gap_s, 14);
  assert.equal(row.lingering_motion_minutes, 4);
  assert.equal(row.lingering_motion_gap_s, 46);
});

test('lingering motion: PUT saves a flagged transition verdict through the existing scoped write path', async () => {
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(18, 0)));
  layActiveMinutes([at(18, 1), at(18, 2), at(18, 3), at(18, 4)]);
  const url = `${server.url}/api/children/${CHILD}/review/${DATE}`;
  const shown = await call(url, { token });
  assert.equal(shown.body.transitions.find((t) => t.id === id).lingering_motion_minutes, 4);
  const saved = await call(url, { method: 'PUT', token, body: { verdicts: { [id]: 'wrong' } } });
  assert.equal(saved.status, 200);
  assert.equal(db.prepare('SELECT verdict FROM bed_transitions WHERE id = ?').get(id).verdict, 'wrong');
});

// --- quick reversals surfaced for the owner to label (ROADMAP §1.2 item 3) ------------------------

test('an out_of_bed 14s after an into_bed is flagged with the into_bed it followed', () => {
  const ibId = recordBedTransition(CAM, TRANSITION.INTO_BED, 0.09);
  const oobId = recordBedTransition(CAM, TRANSITION.OUT_OF_BED, 0.025);
  const ibAt = at(19, 51, 0);
  db.prepare('UPDATE bed_transitions SET created_at = ? WHERE id = ?').run(exactSql(ibAt), ibId);
  db.prepare('UPDATE bed_transitions SET created_at = ? WHERE id = ?')
    .run(exactSql(new Date(ibAt.getTime() + 14000)), oobId);

  const r = getNightReview(CHILD, DATE);
  const ib = r.transitions.find((t) => t.id === ibId);
  const oob = r.transitions.find((t) => t.id === oobId);
  assert.equal(oob.quick_reversal_of, ibId, 'the exit names the entry it undid');
  assert.equal(oob.quick_reversal_gap_s, 14);
  assert.equal(ib.quick_reversal_of, null, 'only the trailing half is flagged, not the entry itself');
  assert.equal(ib.quick_reversal_gap_s, null);
});

test('a normal, well-separated into_bed/out_of_bed pair is not flagged', () => {
  const ibId = recordBedTransition(CAM, TRANSITION.INTO_BED, 0.3);
  const oobId = recordBedTransition(CAM, TRANSITION.OUT_OF_BED, 0.2);
  db.prepare('UPDATE bed_transitions SET created_at = ? WHERE id = ?').run(exactSql(at(19, 40)), ibId);
  db.prepare('UPDATE bed_transitions SET created_at = ? WHERE id = ?').run(exactSql(at(6, 0, 1)), oobId);

  const r = getNightReview(CHILD, DATE);
  assert.equal(r.transitions.find((t) => t.id === oobId).quick_reversal_of, null);
});

// --- over HTTP ------------------------------------------------------------------------------------

test('PUT stores the times and applies the verdicts together', async () => {
  laySamples();
  const id = recordBedTransition(CAM, TRANSITION.OUT_OF_BED, 0.4);
  db.prepare('UPDATE bed_transitions SET created_at = ? WHERE id = ?').run(exactSql(at(6, 0, 1)), id);

  const res = await call(`${server.url}/api/children/${CHILD}/review/${DATE}`, {
    method: 'PUT',
    token,
    body: { true_wake_local: '06:00', verdicts: { [id]: 'wrong' } },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.verdicts_applied, 1);
  assert.equal(res.body.review.true_wake_at, exactSql(at(6, 0, 1)), 'resolved in the app timezone');
  assert.equal(db.prepare('SELECT verdict FROM bed_transitions WHERE id = ?').get(id).verdict, 'wrong');
});

test('a bad verdict is refused as a batch, leaving nothing half-saved', async () => {
  // A partially-applied review is worse than a refused one: the person cannot tell which of their
  // answers landed, and these are the labels everything else gets measured against.
  laySamples();
  const good = recordBedTransition(CAM, TRANSITION.OUT_OF_BED, 0.4);
  const res = await call(`${server.url}/api/children/${CHILD}/review/${DATE}`, {
    method: 'PUT',
    token,
    body: { verdicts: { [good]: 'correct', 99: 'definitely-maybe' } },
  });
  assert.equal(res.status, 400, 'a 4xx — Cloudflare strips 5xx bodies and the reason would be lost');
  assert.equal(db.prepare('SELECT verdict FROM bed_transitions WHERE id = ?').get(good).verdict, null);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM sleep_reviews').get().c, 0, 'and nothing was stored');
});

test('a malformed time is refused rather than stored as garbage', async () => {
  // A garbled entry must not be quietly filed as "nothing recorded" — that would lose ground truth
  // while looking like a clean save.
  for (const bad of ['6am', '25:00', '6:0', '2026-07-02 06:00', 'yesterday']) {
    const res = await call(`${server.url}/api/children/${CHILD}/review/${DATE}`, {
      method: 'PUT',
      token,
      body: { true_wake_local: bad },
    });
    assert.equal(res.status, 400, `${bad} must be refused`);
  }
  assert.equal(db.prepare('SELECT COUNT(*) c FROM sleep_reviews').get().c, 0, 'and nothing was stored');
});

test('a wall-clock time is resolved against the app timezone, on the right side of midnight', async () => {
  // The night spans midnight: an evening hour belongs to the night's own date, a morning hour to the
  // day after. Melbourne is UTC+10 in July, so 19:33 local is 09:33 UTC on the night's date and 05:48
  // local is 19:48 UTC on that SAME date — the morning after, in local terms.
  const res = await call(`${server.url}/api/children/${CHILD}/review/${DATE}`, {
    method: 'PUT',
    token,
    body: { true_onset_local: '19:33', true_wake_local: '05:48' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.review.true_onset_at, '2026-07-01 09:33:00');
  assert.equal(res.body.review.true_wake_at, '2026-07-01 19:48:00');
});

test('a bad date is refused, and an unknown child 404s', async () => {
  for (const bad of ['not-a-date', '2026-7-1']) {
    const res = await call(`${server.url}/api/children/${CHILD}/review/${bad}`, { token });
    assert.equal(res.status, 400, `${bad} must be refused`);
  }
  const res = await call(`${server.url}/api/children/nobody/review/${DATE}`, { token });
  assert.equal(res.status, 404);
});

test('"nothing to review" is a 200, not a 404', async () => {
  // It is polled every time a child's page opens. A 404 for the ordinary case would light up the
  // browser console every morning and train everyone to ignore the real ones.
  const res = await call(`${server.url}/api/children/${CHILD}/review/pending`, { token });
  assert.equal(res.status, 200);
  assert.equal(res.body.state, 'none');
});

// --- the boundaries the rules are stated in terms of -----------------------------------------------

test('the review window follows the app timezone, not a hard-coded one', () => {
  // An earlier version anchored the window on a literal 04:00 UTC — midday only in Melbourne.
  // settings.timezone defaults to 'UTC', so on a default install that window ended before dawn and
  // EVERY morning transition was silently missing from the review: the exact events this screen exists
  // to collect, absent, with the screen looking like it was working on a quiet night.
  for (const [tz, offsetH] of [['Australia/Melbourne', 10], ['UTC', 0], ['America/New_York', -4]]) {
    db.prepare("UPDATE settings SET timezone = ? WHERE id = 'app'").run(tz);
    db.prepare('DELETE FROM bed_transitions').run();
    // A bedtime at 19:00 and a morning wake at 06:00, as they would be stored for a night of DATE in tz.
    const utcFor = (localH, dayShift) =>
      new Date(Date.UTC(2026, 6, 1 + dayShift, localH - offsetH, 0)).toISOString().slice(0, 19).replace('T', ' ');
    // Inserted directly, NOT via recordBedTransition: every insert sweeps rows older than 45 days, and
    // this fixture's night is months in the past, so the second call would prune the first row and the
    // test would "fail" for a reason that has nothing to do with timezones.
    //
    // Three events, and the third pins the START of the window as the other two pin the end: 08:00 on
    // the night's own date is the PREVIOUS night's morning, and must not appear. Without it, a window
    // whose start was hard-coded early still passed — it only over-collected, which is invisible when
    // every fixture event belongs to the night being asked about.
    const events = [
      [TRANSITION.OUT_OF_BED, utcFor(8, 0), false],  // yesterday morning — before this night begins
      [TRANSITION.INTO_BED, utcFor(19, 0), true],    // bedtime
      [TRANSITION.OUT_OF_BED, utcFor(6, 1), true],   // this morning's wake
    ];
    for (const [type, when] of events) {
      db.prepare('INSERT INTO bed_transitions (camera_id, type, peak, created_at) VALUES (?, ?, 0.4, ?)')
        .run(CAM, type, when);
    }
    const shown = getNightReview(CHILD, DATE).transitions.map((t) => t.created_at);
    for (const [, when, expected] of events) {
      assert.equal(shown.includes(when), expected,
        `${tz}: ${when} should ${expected ? '' : 'NOT '}be in the review`);
    }
  }
  db.prepare("UPDATE settings SET timezone = ? WHERE id = 'app'").run(TZ);
});

test('noon decides which calendar day a bare time belongs to', () => {
  // The night spans midnight, so 'HH:MM' alone is ambiguous. The rule is "at or after noon belongs to
  // the night's own date" — pinned ON the boundary, not comfortably either side of it. Melbourne is
  // UTC+10 in July.
  assert.equal(localHmToUtcSql(DATE, '12:00'), '2026-07-01 02:00:00', 'noon is the night itself');
  assert.equal(localHmToUtcSql(DATE, '11:59'), '2026-07-02 01:59:00', 'a minute earlier is the morning after');
  assert.equal(localHmToUtcSql(DATE, '00:00'), '2026-07-01 14:00:00', 'midnight is the morning after');
  assert.equal(localHmToUtcSql(DATE, '23:59'), '2026-07-01 13:59:00', 'just before midnight is the night itself');
});

// --- verdicts belong to a night, and to a child ----------------------------------------------------

test('a verdict cannot be stamped on another child event, or another night', async () => {
  // setTransitionVerdict updates by primary key alone, so the SCOPING is the protection. Without it any
  // authenticated caller could label another child's event from another month — and because a verdict
  // exempts a row from the 45-day prune, could pin arbitrary rows and their JPEGs on disk forever.
  db.prepare("INSERT INTO children (id, name, track_sleep, sleep_window_start, sleep_window_end)"
    + " VALUES ('other-kid', 'Other', 1, '19:30', '07:00')").run();
  db.prepare("INSERT INTO cameras (id, name, rtsp_url, child_id, mediamtx_path, sort_order, disabled)"
    + " VALUES ('other-cam', 'Other Cam', 'rtsp://x', 'other-kid', 'other-p', 0, 0)").run();
  const foreign = recordBedTransition('other-cam', TRANSITION.OUT_OF_BED, 0.4);
  db.prepare("UPDATE bed_transitions SET created_at = '2026-01-01 00:00:00' WHERE id = ?").run(foreign);

  const res = await call(server.url + '/api/children/' + CHILD + '/review/' + DATE, {
    method: 'PUT', token, body: { verdicts: { [foreign]: 'wrong' } },
  });

  assert.equal(res.status, 400);
  assert.equal(db.prepare('SELECT verdict FROM bed_transitions WHERE id = ?').get(foreign).verdict, null);
});

test('the lib refuses an invalid verdict on its own, not only via the route', () => {
  // Two layers, because these labels are what everything else gets measured against and the lib is
  // reachable from anywhere in the backend.
  const id = recordBedTransition(CAM, TRANSITION.OUT_OF_BED, 0.4);
  assert.equal(setTransitionVerdict(id, 'definitely-maybe'), false);
  assert.equal(setTransitionVerdict(id, 'correct'), true);
  assert.equal(setTransitionVerdict(id, null), true, 'and a verdict can be cleared again');
  assert.equal(db.prepare('SELECT verdict FROM bed_transitions WHERE id = ?').get(id).verdict, null);
});

// --- input that should be a 4xx, never a 5xx --------------------------------------------------------

test('junk in a field is refused, not turned into a 500 with the body stripped', async () => {
  // Cloudflare strips 5xx bodies, so an unbindable value reaching SQLite means the user sees nothing at
  // all. Every one of these has to be a readable 4xx.
  const cases = [
    { note: { a: 1 } },
    { note: 12345 },
    { computed_onset_at: 'yesterday' },
    { computed_wake_at: '2026-07-02T06:00:00Z' },
  ];
  for (const body of cases) {
    const res = await call(server.url + '/api/children/' + CHILD + '/review/' + DATE, { method: 'PUT', token, body });
    assert.equal(res.status, 400, JSON.stringify(body) + ' must be a 4xx');
  }
  assert.equal(db.prepare('SELECT COUNT(*) c FROM sleep_reviews').get().c, 0, 'and nothing was stored');
});

test('a bad date is refused on the PUT as well as the GET', async () => {
  // Without this the string becomes a night_date primary key and files ground truth under nonsense.
  const res = await call(server.url + '/api/children/' + CHILD + '/review/not-a-date', {
    method: 'PUT', token, body: { true_wake_local: '06:00' },
  });
  assert.equal(res.status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM sleep_reviews').get().c, 0);
});

test('#1382 a date that is not on the calendar is refused, never rolled into the next month', async () => {
  for (const bad of ['2026-02-31', '2026-13-01', '2026-02-29']) {
    const url = `${server.url}/api/children/${CHILD}`;
    const put = await call(`${url}/review/${bad}`, { method: 'PUT', token, body: { true_wake_local: '06:00' } });
    assert.equal(put.status, 400, `PUT review ${bad}`);
    assert.equal((await call(`${url}/review/${bad}`, { token })).status, 400, `GET review ${bad}`);
    assert.equal((await call(`${url}/sleep/${bad}`, { token })).status, 400, `GET sleep ${bad}`);
  }
  assert.equal(db.prepare('SELECT COUNT(*) c FROM sleep_reviews').get().c, 0);
  // Any real day is a day, whatever the year: the sleep report's own year limit (2000 to 2100) is not a rule about dates.
  for (const good of ['2101-01-01', '1999-12-31']) {
    const url = `${server.url}/api/children/${CHILD}`;
    assert.equal((await call(`${url}/review/${good}`, { token })).status, 200, `GET review ${good}`);
    assert.equal((await call(`${url}/sleep/${good}`, { token })).status, 200, `GET sleep ${good}`);
  }
  // A real leap day is a day.
  assert.equal((await call(`${server.url}/api/children/${CHILD}/review/2028-02-29`, { token })).status, 200);
});

// --- a correction is what gets SHOWN -----------------------------------------------------------------

test('a corrected night displays the corrected times, not the detector\'s', async () => {
  // The owner's first real use: they told the app when their child got up, the card kept showing the
  // old time, and they said "this is actually worse". Correcting a night and seeing nothing change
  // reads as the app having ignored you — and the corrected time IS the best information available.
  laySamples();
  computeAndStoreNight(CHILD, DATE);
  const before = db.prepare('SELECT * FROM sleep_nights WHERE child_id = ?').get(CHILD);

  await call(server.url + '/api/children/' + CHILD + '/review/' + DATE, {
    method: 'PUT', token, body: { true_wake_local: '05:29' },
  });

  const res = await call(server.url + '/api/children/' + CHILD + '/sleep?nights=1', { token });
  const shown = res.body.nights[0];
  assert.equal(shown.wake_at, '2026-07-01 19:29:00', 'the card shows what the person said');
  assert.equal(shown.corrected, true, 'and says so');
  assert.equal(shown.algo_wake_at, before.wake_at, 'the detector\'s own answer is kept alongside');
  assert.equal(
    db.prepare('SELECT wake_at FROM sleep_nights WHERE child_id = ?').get(CHILD).wake_at, before.wake_at,
    'the stored row is NOT overwritten — it is still what a future change gets scored against'
  );
});

test('asleep minutes are re-derived so the card cannot contradict itself', () => {
  // "Up at 05:29" above "slept 10h 15m" is visibly wrong to anyone reading it.
  const night = {
    night_date: DATE, onset_at: exactSql(at(19, 30)), wake_at: exactSql(at(7, 0, 1)),
    asleep_minutes: 690, awake_minutes: 0,
  };
  saveNightReview(CHILD, DATE, { trueWakeAt: exactSql(at(5, 29, 1)) });
  const out = applyCorrection(CHILD, night);
  assert.equal(out.asleep_minutes, 599, '19:30 to 05:29 is 9h59m');
});

test('★★ a corrected night does not re-count a camera outage as sleep (issue #442, adversarial review finding)', () => {
  // Found by adversarial review of #442's own fix: applyCorrection re-derives asleep_minutes as
  // `span - awake_minutes`, and a version that stops there silently re-manufactures sleep out of an
  // outage the moment a parent corrects ANY night that had one — reproducing the exact bug #442 fixed,
  // on every read of that night from then on.
  const night = {
    night_date: DATE, onset_at: exactSql(at(19, 30)), wake_at: exactSql(at(7, 0, 1)),
    asleep_minutes: 485, awake_minutes: 0, unknown_minutes: 200, // a real 200-minute outage this night
  };
  saveNightReview(CHILD, DATE, { trueWakeAt: exactSql(at(5, 29, 1)) }); // corrects wake to 05:29
  const out = applyCorrection(CHILD, night);
  // 19:30 to 05:29 is 599 minutes; the 200-minute outage must still not count as sleep after the
  // correction — only awake_minutes (0) and unknown_minutes (200) are subtracted from the span.
  assert.equal(out.asleep_minutes, 399, 'the outage must stay excluded after a correction, not silently readmitted');
});

test('a row computed before this fix (unknown_minutes is NULL) is treated as having no outage', () => {
  // Compatibility: a night computed before issue #442 shipped has no unknown_minutes column value.
  // `?? 0` is the best available answer, not a crash or a wrong-shaped subtraction — matches how
  // awake_minutes is already treated when absent.
  const night = {
    night_date: DATE, onset_at: exactSql(at(19, 30)), wake_at: exactSql(at(7, 0, 1)),
    asleep_minutes: 690, awake_minutes: 0, unknown_minutes: null,
  };
  saveNightReview(CHILD, DATE, { trueWakeAt: exactSql(at(5, 29, 1)) });
  const out = applyCorrection(CHILD, night);
  assert.equal(out.asleep_minutes, 599, 'unchanged from before this fix when there is no unknown_minutes to subtract');
});

test('a night nobody corrected is passed through untouched', () => {
  const night = { night_date: DATE, onset_at: 'x', wake_at: 'y', asleep_minutes: 1 };
  assert.deepEqual(applyCorrection(CHILD, night), night);
});

test('a dismissal is not a correction', () => {
  // Dismissing records "I do not want to answer", which must never become a claim about the night.
  const night = { night_date: DATE, onset_at: 'x', wake_at: 'y', asleep_minutes: 1 };
  saveNightReview(CHILD, DATE, { dismissed: true });
  assert.deepEqual(applyCorrection(CHILD, night), night);
});

// --- the card says what happened to your answer -----------------------------------------------------

test('the card confirms an answered night instead of vanishing', () => {
  // A prompt that simply disappears on save is indistinguishable from one that failed, which is
  // precisely how this first landed: "it then disappeared and the card didn't update".
  const night = lastCompletedNightDate(CHILD);
  storeNight(night);
  assert.equal(reviewCardState(CHILD).state, 'ask');

  saveNightReview(CHILD, night, { trueWakeAt: exactSql(at(5, 29, 1)) });

  const done = reviewCardState(CHILD);
  assert.equal(done.state, 'done');
  assert.equal(done.night_date, night);
  assert.equal(done.true_wake_at, exactSql(at(5, 29, 1)), 'and shows back what was recorded');
});

test('the response keeps the OLD shape as well as the new one', () => {
  // A running page is a deployed client you cannot update. This response used to be `{ pending }`;
  // adding `state` and dropping `pending` silently blanked the card on every page loaded before the
  // deploy — no error, nothing to click, the feature simply gone. That is exactly what happened, on a
  // phone left open on the child's screen. Add to a response shape; never take away.
  const night = lastCompletedNightDate(CHILD);
  storeNight(night);
  const asking = reviewCardState(CHILD);
  assert.equal(asking.state, 'ask');
  assert.equal(asking.pending?.night_date, night, 'an older client still finds `pending`');

  saveNightReview(CHILD, night, { trueWakeAt: exactSql(at(5, 29, 1)) });
  const done = reviewCardState(CHILD);
  assert.equal(done.state, 'done');
  assert.equal(done.pending, null, 'and correctly sees nothing to ask about');
});

test('a dismissed night stays quiet — no prompt and no receipt', () => {
  const night = lastCompletedNightDate(CHILD);
  storeNight(night);
  saveNightReview(CHILD, night, { dismissed: true });
  assert.equal(reviewCardState(CHILD).state, 'none');
});

// --- naming a frame as the moment ------------------------------------------------------------------

// Inserted directly: recordBedTransition sweeps rows older than 45 days on every insert, and this
// fixture's night is months in the past.
function layTransition(type, when) {
  return db.prepare('INSERT INTO bed_transitions (camera_id, type, peak, created_at) VALUES (?, ?, 0.4, ?)')
    .run(CAM, type, when).lastInsertRowid;
}

test('naming a frame records the moment to the SECOND, not to the typed minute', async () => {
  // The whole reason to point at a picture rather than type: the event carries an exact instant, and a
  // person types a rounded recollection. 05:52:37 is what happened; "05:52" is what anyone would type.
  laySamples();
  const id = layTransition(TRANSITION.OUT_OF_BED, '2026-07-01 19:52:37');

  const res = await call(server.url + '/api/children/' + CHILD + '/review/' + DATE, {
    method: 'PUT', token, body: { true_wake_transition_id: id, true_wake_local: '05:52' },
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.review.true_wake_at, '2026-07-01 19:52:37', 'the frame wins over the typed time');
  assert.equal(res.body.review.true_wake_transition_id, id, 'and WHICH frame is remembered');
});

test('a named frame is what the card then shows', () => {
  // End to end: pointing at a picture has to move the number on the child's page, or it is data entry
  // for its own sake.
  const id = layTransition(TRANSITION.OUT_OF_BED, '2026-07-01 19:52:37');
  saveNightReview(CHILD, DATE, { trueWakeAt: '2026-07-01 19:52:37', trueWakeTransitionId: id });
  const shown = applyCorrection(CHILD, {
    night_date: DATE, onset_at: exactSql(at(19, 30)), wake_at: exactSql(at(7, 0, 1)), asleep_minutes: 690, awake_minutes: 0,
  });
  assert.equal(shown.wake_at, '2026-07-01 19:52:37');
  assert.equal(shown.corrected, true);
});

test('a put-down frame sets the bedtime, not the wake', () => {
  const id = layTransition(TRANSITION.INTO_BED, '2026-07-01 09:31:12');
  const saved = saveNightReview(CHILD, DATE, { trueOnsetAt: '2026-07-01 09:31:12', trueOnsetTransitionId: id });
  assert.equal(saved.true_onset_at, '2026-07-01 09:31:12');
  assert.equal(saved.true_wake_at, null);
});

test('a frame from another night or another child is refused', async () => {
  // Same scoping as verdicts: an unchecked id would let a review claim another child's event as the
  // moment their child woke, in the table everything else gets measured against.
  db.prepare("INSERT INTO children (id, name, track_sleep, sleep_window_start, sleep_window_end)"
    + " VALUES ('other-kid', 'Other', 1, '19:30', '07:00')").run();
  db.prepare("INSERT INTO cameras (id, name, rtsp_url, child_id, mediamtx_path, sort_order, disabled)"
    + " VALUES ('other-cam', 'Other Cam', 'rtsp://x', 'other-kid', 'other-p', 0, 0)").run();
  const foreign = db.prepare('INSERT INTO bed_transitions (camera_id, type, peak, created_at) VALUES (?, ?, 0.4, ?)')
    .run('other-cam', TRANSITION.OUT_OF_BED, '2026-07-01 19:52:37').lastInsertRowid;

  for (const bad of [foreign, 999999, 0, -1, 'abc']) {
    const res = await call(server.url + '/api/children/' + CHILD + '/review/' + DATE, {
      method: 'PUT', token, body: { true_wake_transition_id: bad },
    });
    assert.equal(res.status, 400, bad + ' must be refused');
  }
  assert.equal(db.prepare('SELECT COUNT(*) c FROM sleep_reviews').get().c, 0, 'and nothing was stored');
});

// --- "in bed" beside "asleep" (issue #501, part A) -------------------------------------------------

test('★ a night with no times at all still stores — in_bed_at defaults on every early return (crash regression)', () => {
  // upsertNight binds @in_bed_at as a NAMED parameter, and better-sqlite3 throws "Missing named
  // parameter" when the key is absent. `off` and `no_data` return computeNight's `base` object early,
  // never reaching the `out` object the value is set on, so without the null default in `base` storing
  // either one crashed. Reproduced in plan review before a line was written; this is the test that
  // fails without that one line. Both statuses, because they leave through different early returns.
  assert.doesNotThrow(() => computeAndStoreNight(CHILD, DATE), 'no samples at all: no_data');
  let row = db.prepare('SELECT status, in_bed_at FROM sleep_nights WHERE child_id = ?').get(CHILD);
  assert.deepEqual({ ...row }, { status: 'no_data', in_bed_at: null });

  db.prepare('UPDATE children SET track_sleep = 0 WHERE id = ?').run(CHILD);
  assert.doesNotThrow(() => computeAndStoreNight(CHILD, DATE), 'tracking off');
  row = db.prepare('SELECT status, in_bed_at FROM sleep_nights WHERE child_id = ?').get(CHILD);
  assert.deepEqual({ ...row }, { status: 'off', in_bed_at: null });
});

test('in_bed_at round-trips: computed, stored, read back to the second, and handed to the review screen', async () => {
  // A story night: put down at 19:30:25, reading and settling until 19:40, asleep after. The two
  // headline times differ by ten minutes, which is the whole reason both are shown. The put-down's
  // SECONDS survive (19:30:25, not 19:30:00): it is the transition's own timestamp, not a minute index.
  laySamples();
  const putDown = exactSql(new Date(at(19, 30).getTime() + 25000));
  layTransition(TRANSITION.INTO_BED, putDown);

  const summary = computeAndStoreNight(CHILD, DATE);
  assert.equal(summary.status, 'ok');
  assert.equal(summary.in_bed_at, putDown);
  assert.ok(summary.onset_at > summary.in_bed_at, 'asleep comes after in bed on a story night');

  const row = db.prepare('SELECT in_bed_at, onset_at FROM sleep_nights WHERE child_id = ?').get(CHILD);
  assert.equal(row.in_bed_at, putDown, 'persisted unchanged');
  assert.equal(row.onset_at, summary.onset_at);

  // A recompute that no longer finds the put-down must CLEAR it, not keep the old value — the
  // ON CONFLICT update has to name the column, or a stale "in bed" outlives its evidence.
  db.prepare('DELETE FROM bed_transitions').run();
  computeAndStoreNight(CHILD, DATE);
  assert.equal(db.prepare('SELECT in_bed_at FROM sleep_nights WHERE child_id = ?').get(CHILD).in_bed_at, null);

  layTransition(TRANSITION.INTO_BED, putDown);
  assert.equal(getNightReview(CHILD, DATE).computed.in_bed_at, putDown, 'the review screen receives it');
  const res = await call(`${server.url}/api/children/${CHILD}/review/${DATE}`, { token });
  assert.equal(res.body.computed.in_bed_at, putDown, 'and so does the route');
});

// --- WHO it was, on a "No" (issue #501, part B1) --------------------------------------------------

const reviewUrl = () => `${server.url}/api/children/${CHILD}/review/${DATE}`;
const txRow = (id) => ({ ...db.prepare('SELECT verdict, wrong_reason FROM bed_transitions WHERE id = ?').get(id) });

test('a "No" and who it was save together, over the real route', async () => {
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(19, 50)));
  const res = await call(reviewUrl(), {
    method: 'PUT', token, body: { verdicts: { [id]: 'wrong' }, reasons: { [id]: 'adult' } },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.reasons_applied, 1);
  assert.deepEqual(txRow(id), { verdict: 'wrong', wrong_reason: 'adult' }, 'cross-checked on the raw row');
  const shown = (await call(reviewUrl(), { token })).body.transitions.find((t) => t.id === id);
  assert.equal(shown.wrong_reason, 'adult', 'and the review screen reads it back');
});

test('changing a "No" to "Yes" later clears who it was — even from a client that never sends reasons', async () => {
  // The stale-reason bug both plan reviewers found: 'adult' surviving beside 'correct' is a label
  // nobody gave. The second PUT is exactly what an already-open older tab sends: no `reasons` at all.
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(19, 50)));
  await call(reviewUrl(), { method: 'PUT', token, body: { verdicts: { [id]: 'wrong' }, reasons: { [id]: 'adult' } } });
  const res = await call(reviewUrl(), { method: 'PUT', token, body: { verdicts: { [id]: 'correct' } } });
  assert.equal(res.status, 200);
  assert.deepEqual(txRow(id), { verdict: 'correct', wrong_reason: null });
});

test('a reason for a transition that is not "No" after this save is DROPPED, and the rest of the save still lands', async () => {
  // The one deliberate asymmetry with the all-or-nothing verdict validation. Three rows, one per way a
  // reason can arrive without a matching 'wrong': verdicted something else in THIS save, verdicted
  // something else BEFORE this save and untouched now, and never verdicted at all. A fourth row is a
  // genuine "No" in the same payload, and must be stored — refusing the batch would have lost it.
  const nowCorrect = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(19, 50)));
  const wasUnclear = layTransition(TRANSITION.INTO_BED, exactSql(at(20, 10)));
  const neverJudged = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(21, 0)));
  const realNo = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(22, 0)));
  setTransitionVerdict(wasUnclear, 'unclear');

  const res = await call(reviewUrl(), {
    method: 'PUT', token,
    body: {
      verdicts: { [nowCorrect]: 'correct', [realNo]: 'wrong' },
      reasons: { [nowCorrect]: 'adult', [wasUnclear]: 'other', [neverJudged]: 'child_moved', [realNo]: 'child_moved' },
    },
  });
  assert.equal(res.status, 200, 'dropped, not refused');
  assert.equal(res.body.verdicts_applied, 2);
  assert.equal(res.body.reasons_applied, 1, 'only the genuine "No" took its reason');
  assert.deepEqual(txRow(nowCorrect), { verdict: 'correct', wrong_reason: null });
  assert.deepEqual(txRow(wasUnclear), { verdict: 'unclear', wrong_reason: null });
  assert.deepEqual(txRow(neverJudged), { verdict: null, wrong_reason: null });
  assert.deepEqual(txRow(realNo), { verdict: 'wrong', wrong_reason: 'child_moved' });
});

test('a reason for a STORED "No" untouched by this save is kept — the stored verdict counts', async () => {
  // The other half of "the verdict after this save": an id absent from `verdicts` keeps its stored one.
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(19, 50)));
  setTransitionVerdict(id, 'wrong');
  const res = await call(reviewUrl(), { method: 'PUT', token, body: { reasons: { [id]: 'other' } } });
  assert.equal(res.status, 200);
  assert.deepEqual(txRow(id), { verdict: 'wrong', wrong_reason: 'other' });
});

test('★ clearing a stored "No" with an explicit null is not read as "still No" (Object.hasOwn, never ??)', async () => {
  // `verdicts[id] ?? stored` would fall through the explicit null to the stored 'wrong' and keep a
  // reason for a verdict the person just took away. Planted exactly: stored 'wrong', no stored reason,
  // then a save clearing the verdict while (from a stale reason chip) still sending a reason.
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(19, 50)));
  setTransitionVerdict(id, 'wrong');
  const res = await call(reviewUrl(), {
    method: 'PUT', token, body: { verdicts: { [id]: null }, reasons: { [id]: 'adult' } },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.reasons_applied, 0);
  assert.deepEqual(txRow(id), { verdict: null, wrong_reason: null });
});

test('a reason can be taken back again with null, leaving the "No" itself alone', async () => {
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(19, 50)));
  await call(reviewUrl(), { method: 'PUT', token, body: { verdicts: { [id]: 'wrong' }, reasons: { [id]: 'adult' } } });
  await call(reviewUrl(), { method: 'PUT', token, body: { reasons: { [id]: null } } });
  assert.deepEqual(txRow(id), { verdict: 'wrong', wrong_reason: null });
});

test('an unknown reason, or one aimed at another night, refuses the WHOLE save like a bad verdict does', async () => {
  // Only the verdict-mismatch case is dropped; a malformed label is still a 4xx that stores nothing.
  db.prepare("INSERT INTO children (id, name, track_sleep, sleep_window_start, sleep_window_end)"
    + " VALUES ('other-kid', 'Other', 1, '19:30', '07:00')").run();
  db.prepare("INSERT INTO cameras (id, name, rtsp_url, child_id, mediamtx_path, sort_order, disabled)"
    + " VALUES ('other-cam', 'Other Cam', 'rtsp://x', 'other-kid', 'other-p', 0, 0)").run();
  const foreign = db.prepare('INSERT INTO bed_transitions (camera_id, type, peak, created_at, verdict) VALUES (?, ?, 0.4, ?, ?)')
    .run('other-cam', TRANSITION.OUT_OF_BED, exactSql(at(19, 50)), 'wrong').lastInsertRowid;
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(19, 50)));

  for (const reasons of [{ [id]: 'parent' }, { [id]: 'wrong' }, { [foreign]: 'adult' }]) {
    const res = await call(reviewUrl(), {
      method: 'PUT', token, body: { true_wake_local: '06:00', verdicts: { [id]: 'wrong' }, reasons },
    });
    assert.equal(res.status, 400, `${JSON.stringify(reasons)} must be refused`);
  }
  assert.deepEqual(txRow(id), { verdict: null, wrong_reason: null }, 'the verdict in the same save did not land either');
  assert.equal(txRow(foreign).wrong_reason, null, "another child's row is untouched");
  assert.equal(db.prepare('SELECT COUNT(*) c FROM sleep_reviews').get().c, 0, 'and nothing was stored');
});

test('transitionInstant tells "no frame named" apart from "not this night\'s frame"', () => {
  // null must not collapse into undefined: one means "they typed a time instead", the other is an
  // error the caller has to reject rather than store as no answer.
  const id = layTransition(TRANSITION.OUT_OF_BED, '2026-07-01 19:52:37');
  assert.equal(transitionInstant(CHILD, DATE, null), null);
  assert.equal(transitionInstant(CHILD, DATE, ''), null);
  assert.equal(transitionInstant(CHILD, DATE, id), '2026-07-01 19:52:37');
  assert.equal(transitionInstant(CHILD, DATE, id + 1000), undefined);
  assert.equal(transitionInstant(CHILD, DATE, 'nonsense'), undefined);
});

// --- WHO answered (#552, PR2 claim C7, review finding A5) -----------------------------------------------------
//
// "Answered by" is stamped only by a save that carries an answer (a time, the flag, a note, an event answer or
// reason). A dismissal and an empty save go through the SAME upsert, and must leave the stored name alone: two
// parents, one answers, the other dismisses the prompt on a second phone, and the review must still name the
// first. Three separate accounts, so each assertion can only pass for one of them. Named by username, never by
// first name (claim C6): parent B's first name is set to parent A's username to prove it.
makeUser(db, { id: 'u-parent-a', username: 'parent-a-login', role: 'caregiver' });
makeUser(db, { id: 'u-parent-b', username: 'parent-b-login', role: 'admin' });
makeUser(db, { id: 'u-parent-c', username: 'parent-c-login', role: 'caregiver' });
db.prepare("UPDATE users SET first_name = 'parent-a-login' WHERE id = 'u-parent-b'").run();
const whoToken = (id, username, role = 'caregiver') => signToken({ id, username, role, sid: makeSession(db, id) });
const tokenA = whoToken('u-parent-a', 'parent-a-login');
const tokenB = whoToken('u-parent-b', 'parent-b-login', 'admin');
const tokenC = whoToken('u-parent-c', 'parent-c-login');
const putAs = (tok, body) => call(reviewUrl(), { method: 'PUT', token: tok, body });
const answeredBy = () => {
  const r = db.prepare('SELECT answered_by_user_id AS id, answered_by_username AS name FROM sleep_reviews WHERE child_id = ? AND night_date = ?').get(CHILD, DATE);
  return r ? [r.id, r.name] : null;
};

test('★ C7: A answers with times, B dismisses: the review still says A', async () => {
  laySamples();
  const a = await putAs(tokenA, { true_onset_local: '19:40', true_wake_local: '06:00' });
  assert.equal(a.status, 200);
  assert.deepEqual(answeredBy(), ['u-parent-a', 'parent-a-login']);
  assert.equal(a.body.review.answered_by_username, 'parent-a-login', 'and the response carries it (the page reads it from GET)');
  const b = await putAs(tokenB, { dismissed: true });
  assert.equal(b.status, 200);
  assert.deepEqual(answeredBy(), ['u-parent-a', 'parent-a-login'], 'a dismissal never replaces who answered');
  assert.equal(db.prepare('SELECT dismissed FROM sleep_reviews WHERE child_id = ?').get(CHILD).dismissed, 1, 'though it was saved');
  // An empty save, and one that sends only explicit nulls (what a page sends for what it is not answering).
  await putAs(tokenB, {});
  await putAs(tokenB, { note: null, verdicts: {}, reasons: {} });
  assert.deepEqual(answeredBy(), ['u-parent-a', 'parent-a-login'], 'nor does an empty save');
  // And the GET the review page reads names A.
  const shown = await call(reviewUrl(), { token: tokenC });
  assert.equal(shown.body.review.answered_by_username, 'parent-a-login');
  // KNOWN LIMIT, documented in the README: a save that only EMPTIES fields is not an answer either (explicit
  // nulls are "not answering" throughout this route), so it keeps A's name although it cleared A's times.
  await putAs(tokenB, { true_onset_local: null, true_wake_local: null });
  const row = { ...db.prepare('SELECT true_onset_at, true_wake_at FROM sleep_reviews WHERE child_id = ?').get(CHILD) };
  assert.deepEqual(row, { true_onset_at: null, true_wake_at: null }, 'setup: the times were emptied');
  assert.deepEqual(answeredBy(), ['u-parent-a', 'parent-a-login']);
});

test('C7: B saves ONLY an event answer: now B (by username, not by the first name that copies A)', async () => {
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(6, 0, 1)));
  await putAs(tokenA, { true_wake_local: '06:00' });
  const res = await putAs(tokenB, { verdicts: { [id]: 'correct' } });
  assert.equal(res.status, 200);
  assert.deepEqual(answeredBy(), ['u-parent-b', 'parent-b-login']);
  assert.ok(!JSON.stringify(res.body).includes('"parent-a-login"'), 'B\'s first name (A\'s username) is not what was recorded');
});

test('C7: C saves ONLY a note: now C; a reason alone, and the flag either way, count too', async () => {
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(19, 50)));
  setTransitionVerdict(id, 'wrong');
  await putAs(tokenA, { true_wake_local: '06:00' });
  await putAs(tokenC, { note: 'woke at the thunderstorm' });
  assert.deepEqual(answeredBy(), ['u-parent-c', 'parent-c-login']);
  await putAs(tokenA, { reasons: { [id]: 'adult' } });
  assert.deepEqual(answeredBy(), ['u-parent-a', 'parent-a-login'], 'a reason is an event answer');
  await putAs(tokenB, { nobody_in_bed: true });
  assert.deepEqual(answeredBy(), ['u-parent-b', 'parent-b-login'], '"no one was in the bed"');
  await putAs(tokenC, { nobody_in_bed: false });
  assert.deepEqual(answeredBy(), ['u-parent-c', 'parent-c-login'], 'and its undo, "someone was in the bed"');
  await putAs(tokenA, { note: '   ' });
  assert.deepEqual(answeredBy(), ['u-parent-c', 'parent-c-login'], 'a note of only spaces is not an answer');
});

// Each kind of time on its OWN, so dropping any one of them from the route's rule fails a test (PR #663 review:
// removing `inBed != null` or `onset != null` survived, because every other test also sent a wake or a note).
test('C7: an in-bed time on its own is an answer', async () => {
  await putAs(tokenA, { note: 'first' });
  const res = await putAs(tokenB, { true_in_bed_local: '19:20' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(answeredBy(), ['u-parent-b', 'parent-b-login']);
});

test('C7: an asleep time on its own is an answer', async () => {
  await putAs(tokenA, { note: 'first' });
  const res = await putAs(tokenB, { true_onset_local: '19:40' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(answeredBy(), ['u-parent-b', 'parent-b-login']);
});

test('C7: an event-answer map that only CLEARS (every value null) is not an answer', async () => {
  // Null means "not answering" in this route, in the verdict and reason maps as everywhere else, so a save
  // that only takes a verdict back keeps the stored name (the same rule as an empty-only save; README).
  // PR #663 review: widening the check to "the map has any key" survived without this.
  const id = layTransition(TRANSITION.OUT_OF_BED, exactSql(at(19, 50)));
  setTransitionVerdict(id, 'wrong');
  await putAs(tokenA, { note: 'first' });
  const res = await putAs(tokenB, { verdicts: { [id]: null }, reasons: { [id]: null } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(txRow(id).verdict, null, 'setup: the clear itself was saved');
  assert.deepEqual(answeredBy(), ['u-parent-a', 'parent-a-login']);
});

test('C7: a frame named instead of a typed time is an answer', async () => {
  const id = layTransition(TRANSITION.OUT_OF_BED, '2026-07-01 19:52:37');
  await putAs(tokenA, { note: 'first' });
  await putAs(tokenB, { true_wake_transition_id: id });
  assert.deepEqual(answeredBy(), ['u-parent-b', 'parent-b-login']);
});

test('C7, the lib on its own: no options keep the stored name; an answer with no actor clears it rather than keep someone else\'s', () => {
  saveNightReview(CHILD, DATE, { note: 'one' }, { actor: { user_id: 'u-parent-a', username: 'parent-a-login' }, answered: true });
  assert.deepEqual(answeredBy(), ['u-parent-a', 'parent-a-login']);
  saveNightReview(CHILD, DATE, { note: 'two' });
  assert.deepEqual(answeredBy(), ['u-parent-a', 'parent-a-login'], 'a caller that says nothing about who never changes the name');
  saveNightReview(CHILD, DATE, { note: 'three' }, { answered: true });
  assert.deepEqual(answeredBy(), [null, null], 'an answer from nobody we know is not left under the previous person\'s name');
});

// --- #552 release review: no other person's ACCOUNT ID leaves the server ---------------------------------------
//
// The username is shown to every signed-in user by design (owner, 2026-10-10). The account id is not: no screen
// reads it, and the review routes are open to caregivers. HOSTILE FIXTURE: both accounts' ids ARE the marker,
// so every save stores the marker for real, and before each GET the marker is also written straight into every
// `*user_id` column of sleep_reviews, found by reading the schema (PRAGMA), so a future column naming an account
// is planted too and fails here until reviewForBrowser deals with it.
const ID_MARK = 'ZZ-ACCOUNT-ID-MARKER';
makeUser(db, { id: `${ID_MARK}-carer`, username: 'carer-552-login', role: 'caregiver' });
makeUser(db, { id: `${ID_MARK}-admin`, username: 'admin-552-login', role: 'admin' });
const ROLES = {
  caregiver: { username: 'carer-552-login', token: whoToken(`${ID_MARK}-carer`, 'carer-552-login') },
  admin: { username: 'admin-552-login', token: whoToken(`${ID_MARK}-admin`, 'admin-552-login', 'admin') },
};
const reviewIdColumns = () => db.prepare('PRAGMA table_info(sleep_reviews)').all().map((c) => c.name)
  .filter((n) => /user_?id$/i.test(n));
const plantIdMarker = () => {
  for (const col of reviewIdColumns()) db.prepare(`UPDATE sleep_reviews SET ${col} = ?`).run(`${ID_MARK}-${col}`);
};
// Every review response: 200, no marker anywhere in the body, no id key on the review, and the username still there.
const assertNoAccountId = (res, username, what) => {
  assert.equal(res.status, 200, `${what}: ${JSON.stringify(res.body).slice(0, 300)}`);
  assert.ok(!JSON.stringify(res.body).includes(ID_MARK), `${what}: an account id reached the browser`);
  for (const col of reviewIdColumns()) assert.ok(!Object.hasOwn(res.body.review, col), `${what}: the review still has the key ${col}`);
  assert.equal(res.body.review.answered_by_username, username, `${what}: the username is still sent`);
};

test('★ #552 no account id: the schema has exactly one account-id column on a review (a new one must be classified)', () => {
  assert.deepEqual(reviewIdColumns(), ['answered_by_user_id']);
});

for (const [role, me] of Object.entries(ROLES)) {
  const other = role === 'caregiver' ? ROLES.admin : ROLES.caregiver;
  test(`★ #552 no account id: as a ${role}, GET, a normal save, a dismissal and an empty save carry the username, never an account id`, async () => {
    laySamples();
    const before = await call(reviewUrl(), { token: me.token });
    assert.equal(before.status, 200);
    assert.equal(before.body.review, null, 'an unreviewed night still reads as no review (null, not an empty object)');

    // The OTHER person answers first, so every response below is about someone else's answer.
    const theirs = await putAs(other.token, { note: 'answered by the other person' });
    assertNoAccountId(theirs, other.username, 'their own save');
    assert.equal(answeredBy()[0], `${ID_MARK}-${role === 'caregiver' ? 'admin' : 'carer'}`, 'setup: the id IS stored');

    plantIdMarker();
    assertNoAccountId(await call(reviewUrl(), { token: me.token }), other.username, 'GET');
    plantIdMarker();
    assertNoAccountId(await putAs(me.token, { dismissed: true }), other.username, 'a dismissal (keeps their name)');
    plantIdMarker();
    assertNoAccountId(await putAs(me.token, {}), other.username, 'an empty save (keeps their name)');
    assertNoAccountId(await putAs(me.token, { true_onset_local: '19:40', true_wake_local: '06:00' }), me.username, 'a normal save');
    assert.ok(answeredBy()[0].startsWith(ID_MARK), 'setup: the saver\'s id is stored, only not sent');
  });
}

test('#552 no account id: the lib keeps the stored row whole; only what is SENT loses the id', () => {
  saveNightReview(CHILD, DATE, { note: 'kept' }, { actor: { user_id: `${ID_MARK}-x`, username: 'x-login' }, answered: true });
  assert.equal(db.prepare('SELECT answered_by_user_id AS id FROM sleep_reviews').get().id, `${ID_MARK}-x`);
  assert.equal(getNightReview(CHILD, DATE).review.answered_by_username, 'x-login');
  assert.ok(!Object.hasOwn(getNightReview(CHILD, DATE).review, 'answered_by_user_id'));
});
