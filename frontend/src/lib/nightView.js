import { createTranslator, ENGLISH } from './i18n.js';

const english = createTranslator(ENGLISH);

// A local calendar date ('YYYY-MM-DD') n days later (or earlier). Pure date arithmetic in UTC, so no timezone or DST can
// move it: the dates on the sleep screens are already the app timezone's calendar dates, as strings.
export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

// Which settings the sleep detail page works a night out with (#361 PR 4a), and how a set of settings is named.
//
// A finished night whose saved settings (camera, timezone, sleep window) differ from today's is shown WITH the
// saved ones by default, so the page agrees with the child's card; the page can switch to today's and back. The
// server makes that decision (sleepAnalysis.js computeNightForDisplay), from the `context` the page sends:
//   - 'auto':    what the page sends by default. The server replays the saved settings when that applies and
//                otherwise uses today's. Only ever sent on a READ: a save with it is refused (400).
//   - 'current': today's settings, the "Show with today's settings" switch, and what the Recompute dialog compares
//                against when the page is showing the saved settings.
//
// ⚠️ ONE builder for the page's night URL, used by the page's own fetch (and its 2-minute refresh) and by the
// Recompute dialog's re-reads, so no re-read can quietly drop the view the page is in (plan R5).
export function nightDetailPath(childId, date, view = 'auto') {
  return `/children/${childId}/sleep/${date}?detail=1&context=${view === 'current' ? 'current' : 'auto'}`;
}

// The parts of one scoring context, as the page and the Recompute dialog name them: the camera (by its LIVE name
// from the server; the context itself holds only the id), the window as saved, and the timezone. A context with
// no camera means none was turned on; a named one with no name is a camera that has since been deleted.
//
// The two phrases for a context without a usable camera take the translator as an OPTIONAL last argument and answer English without
// one (#1282, phase 2d-2); the window ("19:30–07:00") and the timezone are data and formatting, left as they were (phase 3).
export function settingsParts(ctx, cameraName, t = english) {
  let camera = cameraName;
  if (ctx.camera_id == null) camera = t('nightView.noCamera');
  else if (!cameraName) camera = t('nightView.cameraGone');
  return { camera, window: `${ctx.window.start}–${ctx.window.end}`, tz: ctx.tz };
}

// "Bed cam, 19:30–07:00, Australia/Melbourne": one context as a single phrase. The three parts are joined by a phrase of their
// own, so a language that lists them differently can say so.
export function describeSettings(ctx, cameraName, t = english) {
  const p = settingsParts(ctx, cameraName, t);
  return t('nightView.describe', { camera: p.camera ?? '', window: p.window, tz: p.tz ?? '' });
}
