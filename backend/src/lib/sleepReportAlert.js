import db from '../db.js';
import { logger } from './logger.js';
import { sendToEach, pushEnabled, getPublicBaseUrl } from './push.js';
import { pushoverEnabled, sendPushover } from './pushover.js';
import { ntfyEnabled, sendNtfy } from './ntfy.js';
import { gotifyEnabled, sendGotify } from './gotify.js';
import { alertTranslator, householdTranslator } from './alertText.js';

// Push notification fired once when a child's nightly sleep report is computed (the sleep window has
// closed and runNightlySleepJob has stored the row). Same multi-provider fan-out as cameraStatusAlert.js.
// Freshness is gated by the caller (only fires for a night whose window just closed, so a mid-day
// container restart re-computing an old night does NOT re-notify).

function appTz() {
  try {
    return db.prepare('SELECT timezone FROM settings WHERE id = ?').get('app')?.timezone || 'UTC';
  } catch {
    return 'UTC';
  }
}

// UTC 'YYYY-MM-DD HH:MM:SS' -> local 'HH:MM' in the app timezone. The same 24-hour form in every language (#1282
// phase 5): the language chooses the words around a time, never the clock form or the timezone (docs/notifications.md).
function localHm(sqlUtc, tz) {
  if (!sqlUtc) return null;
  try {
    return new Date(sqlUtc.replace(' ', 'T') + 'Z').toLocaleTimeString('en-GB', {
      timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
  } catch {
    return null;
  }
}

// "8h12" in English: the shape is a phrase (`alert.sleep.hours_minutes`) so a language may write "8 h 12"; the
// minutes are always two digits. An unknown figure is "?" in every language.
function fmtDur(min, t) {
  if (min == null) return '?';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return t('alert.sleep.hours_minutes', { hours: h, minutes: String(m).padStart(2, '0') });
}

// What a report calls a child whose name is not to leave the house (#398): a MARKER that takes the name's place, not
// a word. Every language words it itself ("A child" at the start of a line, "a child" in the title, from the word
// files), and the real name is gone before anything is worded, so no language, no provider and no log line can carry
// it (#1282 phase 5; plan review: the marker REPLACES the name, never travels beside it). A Symbol, so no child's real
// name can ever be mistaken for it. Deliberately the same for every such child: two of them in one combined message
// read as two identical labels, in the order the nightly job found them, which is the price of not naming either.
const HIDDEN_NAME = Symbol('a child whose name is hidden');

// Before phase 5 the hidden name was the plain string "A child", and the title lowercased ANY name equal to it, so a
// child actually named "A child", with the name shown, was titled "Sleep report — a child". Kept, in every language,
// only so the English stays byte-for-byte what it was (review round 1; alert-english-frozen.test.js pins it). It
// touches no other name, and the line itself still shows the name as typed.
const LOWERCASED_IN_TITLE = 'A child';

// The two per-child choices (#397, #398). A child that no longer exists has neither (nothing is sent for it).
const prefsStmt = db.prepare('SELECT sleep_report_enabled, sleep_report_show_name FROM children WHERE id = ?');
export function sleepReportPrefs(childId) {
  const r = childId == null ? null : prefsStmt.get(childId);
  // `!== 0`, not truthiness: only a stored 0 turns a switch off, so a NULL or an unexpected value keeps the
  // behaviour every install had before these existed (report sent, name shown).
  return r ? { enabled: r.sleep_report_enabled !== 0, showName: r.sleep_report_show_name !== 0 } : { enabled: false, showName: false };
}

// Drops the children whose report is off, and replaces the name of those whose name is hidden, BEFORE anything is
// worded or sent. Every provider receives the title and text built from what this returns, so a name removed here
// cannot reappear in any of them (push, Pushover, ntfy, Gotify). The log line is built from the same text.
function applyPrefs(reports) {
  const out = [];
  for (const r of reports) {
    const { enabled, showName } = sleepReportPrefs(r.childId);
    if (enabled) out.push({ ...r, name: showName ? r.name : HIDDEN_NAME });
  }
  return out;
}

// The name as a line or a title shows it: the child's own name, or the language's words for a hidden one. `key` is
// `alert.sleep.hidden_name` (the start of a line, "A child") or `alert.sleep.hidden_name_title` (inside the title,
// "a child").
const shownName = (t, name, key) => (name === HIDDEN_NAME ? t(key) : name);
const titleName = (t, name) => (name === LOWERCASED_IN_TITLE ? name.toLowerCase() : shownName(t, name, 'alert.sleep.hidden_name_title'));

// Build the one-line summary for a single child's night, in `t`'s language.
function lineFor(t, name, summary, tz) {
  const who = shownName(t, name, 'alert.sleep.hidden_name');
  // An empty bed is a real observation, not missing data — say so, rather than lumping it in with
  // "no sleep data" (which reads as a broken camera) or inventing a night's sleep for it.
  if (summary?.status === 'empty') return t('alert.sleep.line_empty', { name: who });
  if (!summary || summary.status !== 'ok') return t('alert.sleep.line_no_data', { name: who });
  const wake = localHm(summary.wake_at, tz);
  // The wake count picks the plural form ("1 wake", "2 wakes"); a night with no "up" time yet has its own phrase, so a
  // language words the whole line rather than having pieces joined in code.
  const values = { name: who, duration: fmtDur(summary.asleep_minutes, t), count: summary.wake_count };
  const line = wake ? t('alert.sleep.line_ok', { ...values, time: wake }) : t('alert.sleep.line_ok_no_wake_time', values);
  // #700: the app set aside an earlier "got out of bed" because it was far earlier than this child usually gets up
  // (`wake_unconfirmed`, only on a night the rule CHANGED). The figures above are then the app's best guess after
  // setting that exit aside, and a night that report calls short or shows with no "up" time may in fact have ended
  // earlier, so the push says so instead of presenting them as settled. Said in a sentence of its own, appended,
  // so every unflagged line (the overwhelming majority: 3 of 144 stored nights on the owner's two databases, all of
  // them nights known to be wrong) is byte-for-byte what it was. The follow-up "Sleep report updated" push reuses
  // this function, so it carries the same sentence. Wording chosen by the owner, 2026-10-27. The sentence has no
  // time in it on purpose: a possible earlier exit is a guess, and a time in a push reads as a fact. The phrase wraps
  // the whole line (`{line}. The night ...`), so a language chooses the punctuation between them.
  return summary.wake_unconfirmed ? t('alert.sleep.caveat', { line }) : line;
}

function link() {
  const server = getPublicBaseUrl();
  return server ? `nightlight://sleep?server=${encodeURIComponent(server)}` : 'nightlight://sleep';
}

// ROADMAP §1.6: the sleep report is ON by default (per child since #397; it was one global switch before) even when nothing is actually
// configured to deliver it (push needs a mounted FCM credential; Pushover/ntfy/Gotify default off) — a
// caller that only checks the toggle would treat "nothing was sent" the same as "a report went out",
// which matters once a night's notify-history is tracked. Checked here, next to the *Enabled() checks
// it mirrors, rather than reimplemented at each call site.
export function sleepAlertChannelsConfigured() {
  return pushEnabled() || pushoverEnabled() || ntfyEnabled() || gotifyEnabled();
}

// A tag lets a LATER notification (e.g. a §1.6 follow-up) replace an earlier one in the tray instead of
// sitting alongside it as a second, contradictory message — push.js threads this into BOTH Android's
// notification.tag and APNs' apns-collapse-id. Only meaningful for a single child's report — there's no
// coherent way to tag one combined multi-child message — and both childId and nightDate must be
// present: a missing field would otherwise produce a literal `sleep_report_undefined_undefined` tag,
// which is worse than no tag (it would collapse UNRELATED children/nights onto each other). Pushover/
// ntfy/Gotify have no equivalent parameter to receive this.
function reportTag(reports) {
  if (reports.length !== 1) return null;
  const { childId, nightDate } = reports[0];
  return childId != null && nightDate ? `sleep_report_${childId}_${nightDate}` : null;
}

// `compose` (#1282 phase 5) is `(t) => ({ title, body })`: the app's own push words it per device, in each person's
// language (lib/push.js); Pushover, ntfy and Gotify, one shared destination each, get it once in the household
// language. The tag is the same whatever the language, so a follow-up still replaces its original.
function fanOut(compose, type, tag) {
  const url = link();
  if (pushEnabled()) {
    sendToEach(compose, { type }, null, tag ? { tag } : undefined).catch(() => {});
  }
  const ht = householdTranslator();
  const { title, body } = compose(ht);
  if (pushoverEnabled()) {
    sendPushover({ title, message: body, url, urlTitle: ht('alert.common.link_title') })
      .catch((e) => logger.error(`[pushover] sleep report alert failed: ${e.message}`));
  }
  if (ntfyEnabled()) {
    sendNtfy({ title, message: body, click: url, priority: 3 })
      .catch((e) => logger.error(`[ntfy] sleep report alert failed: ${e.message}`));
  }
  if (gotifyEnabled()) {
    sendGotify({ title, message: body, click: url })
      .catch((e) => logger.error(`[gotify] sleep report alert failed: ${e.message}`));
  }
}

// The report's words in `t`'s language: a one-child title naming that child (or the hidden-name words), the
// several-children title otherwise, and one line per child. Built from the children applyPrefs kept, so a child whose
// report is off is in no language's text, and a hidden name is only ever the marker.
function composeReport(reports, tz, titles) {
  return (t) => ({
    title: reports.length === 1
      ? t(titles.single, { name: titleName(t, reports[0].name) })
      : t(titles.multiple),
    body: reports.map((r) => lineFor(t, r.name, r.summary, tz)).join('\n'),
  });
}

// The server's own log line, in English (plan review L7: log lines are for whoever runs the server).
function logReport(compose) {
  const { title, body } = compose(alertTranslator('en'));
  logger.info(`[sleep-alert] ${title}: ${body.replace(/\n/g, ' | ')}`);
}

// reports: [{ name, summary, childId, nightDate }] — one entry per freshly-computed child this run.
export function notifySleepReports(all) {
  const reports = applyPrefs(all || []);
  if (reports.length === 0) return;
  const compose = composeReport(reports, appTz(), { single: 'alert.sleep.title_single', multiple: 'alert.sleep.title_multiple' });
  logReport(compose);
  fanOut(compose, 'sleep_report', reportTag(reports));
}

// ROADMAP §1.6: a LATER recompute resolved a wake time that was still unknown when the parent was first
// told. Capped by the caller (runNightlySleepJob — notified_wake_at's own nullness is the one-shot cap,
// no separate counter), and time-limited by it too: nothing is queued later than one job tick past the
// night's evidence horizon (FOLLOWUP_FRESH_MS, fix round 2, 2026-09-30), and nothing for a night a parent
// has corrected. This function fires unconditionally for whatever it's given, same fire-and-forget
// contract as notifySleepReports. Reuses lineFor() as-is: the null->real transition already changes the
// rendered string shape correctly (the "up HH:MM" clause appears), which is exactly what needs conveying.
export function notifySleepReportUpdates(all) {
  const reports = applyPrefs(all || []);
  if (reports.length === 0) return;
  const compose = composeReport(reports, appTz(), { single: 'alert.sleep.updated_title_single', multiple: 'alert.sleep.updated_title_multiple' });
  logReport(compose);
  fanOut(compose, 'sleep_report_update', reportTag(reports));
}
