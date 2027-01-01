import onvifPkg from 'onvif';
import { logger } from './logger.js';

// ONVIF client used to auto-fill a camera's RTSP URL (and detected codec/resolution) from
// its IP + ONVIF credentials, instead of hand-typing the RTSP path. Deliberately resilient
// to minimal/non-compliant ONVIF servers: the sonoff-hack Sonoff (onvif_simple_server), for
// example, faults on GetCapabilities/GetServices during the library's normal connect, and
// returns host-less stream URIs with bogus embedded credentials. So we:
//   1. try the standard connect, but
//   2. on failure, talk to the media service directly at known paths, and
//   3. rebuild the RTSP URL from the trustworthy part (the path) plus the host we connected
//      to and the credentials the user supplied - never the host/creds the camera returns.
// The optional discovery list now uses multicast (#945). It may miss cameras across VLANs;
// this credentialed add-by-IP path stays available over a routed network.

const { Cam } = onvifPkg;

const DEFAULT_ONVIF_PORT = 80;
const DEFAULT_RTSP_PORT = 554;
const REQUEST_TIMEOUT_MS = 8000;
// Media-service paths to try when the ONVIF server is too minimal to advertise its own
// endpoints via GetCapabilities. /onvif/media_service covers onvif_simple_server (Sonoff).
const MEDIA_PATH_FALLBACKS = ['/onvif/media_service', '/onvif/media'];
const DEVICE_PATH = '/onvif/device_service';
const PTZ_PATH = '/onvif/ptz_service';
// Event service path for the pull-point subscription. Minimal servers (onvif_simple_server /
// Thingino) don't advertise it via GetCapabilities, so we inject a known path; the device_service
// endpoint is a fallback since some cameras route every ONVIF service through the one URL.
const EVENTS_PATH_FALLBACKS = ['/onvif/events_service', DEVICE_PATH];
// How long to leave a camera that did not answer before asking for its event path again (#1372). Chosen, not measured:
// a camera reboot takes about a minute.
const EVENTS_RETRY_MS = 60_000;
// How long a subscription may go without one successful pull before it is thrown away and made again (#1399). A pull asks
// the camera to answer within 60 s even when nothing moved and the library gives up on it at 80 s, so 3 minutes is two
// missed pulls and more. The wait doubles up to the longer figure while nothing succeeds. A refused login waits an hour,
// because cameras that lock an account do it after a handful of refusals (often 5 to 7 within half an hour, and one
// attempt makes up to three): a wrong password must not lock out the video stream's login too. All three are chosen,
// not measured.
// A dropped client's subscription is not waited for: nothing reads or renews it, so the camera expires it by itself.
const EVENTS_SILENCE_MS = 3 * 60_000;
const EVENTS_SILENCE_MAX_MS = 10 * 60_000;
const EVENTS_REFUSED_MS = 60 * 60_000;
// Camera auto-stops a continuous move after this long even if the Stop command is lost
// (dropped release, network blip) - the runaway-pan failsafe. Kept deliberately short: on a
// camera that honours this timeout, a completely-lost Stop caps the overrun here instead of
// letting the move run for seconds. The explicit Stop (see reliableStop) is still the primary
// mechanism; this only bounds the worst case when every Stop attempt is dropped/rejected.
const PTZ_MOVE_TIMEOUT_MS = 1500;
// A single "nudge" = a fixed-duration move. Distance is set by this server-side hold time,
// NOT by how long the user held the button or by network timing, so every press travels the
// same amount (see ptzNudge). Tune here if steps feel too big/small.
const PTZ_NUDGE_MS = 200;

// Default fixed-distance step for ONVIF RelativeMove (the preferred nudge path when the camera
// supports it). The camera moves this much in its own relative-translation units and stops itself,
// so there's no hold/Stop timing — every press travels the same amount regardless of the camera's
// ContinuousMove latency. 12 suits the Sonoff pan/tilt cams; the admin can override it globally
// (settings.ptz_step, passed in as `step`). Units are camera-space-specific, not a normalised -1..1.
const PTZ_RELATIVE_STEP = 12;
const PTZ_RELATIVE_ZOOM_STEP = 12;

function clampVelocity(n) {
  const v = Number(n) || 0;
  return Math.max(-1, Math.min(1, v));
}

// What cameras say when they refuse a login, or refuse every login for a while. Both take a lower-cased message.
const saysLocked = (msg) => msg.includes('locked') || (msg.includes('try') && msg.includes('minute'));
const saysBadLogin = (msg) =>
  ['not authorized', 'notauthorized', 'unauthorized', 'requires authorization', 'authentication failed', 'auth failed'].some((s) => msg.includes(s));

// Map an ONVIF SOAP fault to a clear, user-facing reason when it's specifically an auth
// problem - so the add-camera dialog can say "wrong username/password" instead of a vague
// "no profiles found". This matters because repeatedly retrying wrong ONVIF credentials is
// exactly what makes many cameras lock themselves out for ~30 minutes. Returns null for
// anything that isn't recognisably an auth/lockout fault (so those keep their normal message,
// and a minimal server that merely faults on GetCapabilities still falls through to the
// direct-media-service path rather than being mislabelled as an auth failure).
function friendlyAuthError(err) {
  const msg = (err?.message || '').toLowerCase();
  if (!msg) return null;
  // The camera has locked out logins after too many bad attempts (fault wording varies).
  if (saysLocked(msg)) {
    return 'This camera has temporarily locked out logins after too many failed attempts. ' +
      'Wait a few minutes, then try again with the correct ONVIF username and password.';
  }
  // Wrong or missing credentials (explicit auth faults).
  if (saysBadLogin(msg)) {
    return 'The ONVIF username or password appears to be incorrect. Double-check them before ' +
      'retrying — repeated wrong attempts can temporarily lock the camera out.';
  }
  // Some cameras don't return a clean auth fault for bad/blank credentials - instead the
  // library can't parse the (challenge) response and reports a generic "Wrong ONVIF SOAP
  // response". In the add-by-IP flow the overwhelmingly common cause is exactly that, so hint
  // at credentials while hedging (it can also be a wrong ONVIF port or a non-ONVIF device).
  if (msg.includes('wrong onvif soap response') || msg.includes('invalid soap')) {
    return 'The camera rejected the ONVIF request — most often the ONVIF username or password ' +
      'is wrong (repeated wrong attempts can lock the camera out). If they are definitely ' +
      'correct, check the ONVIF port.';
  }
  return null;
}

function connectStandard(opts) {
  return new Promise((resolve, reject) => {
    const cam = new Cam(opts, (err) => (err ? reject(err) : resolve(cam)));
  });
}

function pcall(cam, method, arg) {
  return new Promise((resolve, reject) => {
    const cb = (err, data) => (err ? reject(err) : resolve(data));
    arg === undefined ? cam[method](cb) : cam[method](arg, cb);
  });
}

// Exported for tests to pin both ONVIF profile token shapes used by the probe.
export function profileToken(p) {
  return p?.token || p?.$?.token || p?.$?.Token || null;
}

// Two-way-audio (ONVIF backchannel) support = does the device expose an audio *output*?
// A populated GetAudioOutputConfigurations list => yes; an empty list, or an explicit
// "AudioOutputNotSupported"/"not supported" fault (what the Sonoff returns) => no; any other
// error/timeout => unknown (don't claim either way). Returns 'yes' | 'no' | 'unknown'.
// Exported for tests to pin the probe's three backchannel verdicts.
export function classifyBackchannel(err, configs) {
  if (!err) return configs && configs.length > 0 ? 'yes' : 'no';
  const msg = (err.message || '').toLowerCase();
  if (msg.includes('not supported') || msg.includes('audiooutputnotsupported')) return 'no';
  return 'unknown';
}

// Highest-resolution profile is normally the "main" stream.
// Exported for tests to pin which profile becomes the main stream.
export function pickBestProfile(profiles) {
  return [...profiles].sort((a, b) => {
    const ar = a?.videoEncoderConfiguration?.resolution || {};
    const br = b?.videoEncoderConfiguration?.resolution || {};
    return (br.width || 0) * (br.height || 0) - (ar.width || 0) * (ar.height || 0);
  })[0];
}

// Lowest-resolution profile other than the main - the optional "Low quality" sub-stream. Returns
// null when the camera only exposes one profile.
// Exported for tests to pin the optional low-quality stream selection.
export function pickSubProfile(profiles, best) {
  const bestToken = profileToken(best);
  // #824, found by the #826 table test: a metadata-only profile has no video, so its stream
  // address cannot be used for the Low-quality feed.
  const others = profiles.filter((p) =>
    profileToken(p) !== bestToken && typeof p?.videoEncoderConfiguration === 'object' && p.videoEncoderConfiguration !== null
  );
  if (others.length === 0) return null;
  return others.sort((a, b) => {
    const ar = a?.videoEncoderConfiguration?.resolution || {};
    const br = b?.videoEncoderConfiguration?.resolution || {};
    return (ar.width || 0) * (ar.height || 0) - (br.width || 0) * (br.height || 0);
  })[0];
}

// The path (and any port) from getStreamUri is trustworthy; the host and embedded
// credentials are not (see header) - so we return the path/port as address components and
// pair them with the host we connected to. The app assembles these with the user's
// credentials into the final rtsp:// URL server-side (see routes/cameras.js), so the
// password never lands in a URL field in the UI.
// Exported for tests to pin the address components stored after a probe.
export function rtspPartsFromStreamUri({ streamUri, host }) {
  let path = '/';
  let port = DEFAULT_RTSP_PORT;
  const m = /^rtsps?:\/\/([^/]*)(\/.*)?$/i.exec((streamUri || '').trim());
  if (m) {
    if (m[2]) path = m[2];
    // A host-less URI ("rtsp://user:pass@/path") leaves the authority empty or just creds.
    const authority = m[1] || '';
    const hostPart = authority.includes('@') ? authority.split('@').pop() : authority;
    const portMatch = /:(\d+)$/.exec(hostPart);
    if (portMatch) port = portMatch[1];
  }
  return { host, port: String(port), path };
}

/**
 * Probe a camera over ONVIF and return a ready-to-use RTSP URL plus detected media info.
 * Read-only - does not create or modify anything. Throws with a user-facing message on
 * failure (bad host/creds, not an ONVIF camera, timeout).
 */
export async function probeOnvifCamera({ host, port, username, password }) {
  if (!host || !host.trim()) throw new Error('Camera IP address is required');
  const cleanHost = host.trim();
  const onvifPort = Number(port) || DEFAULT_ONVIF_PORT;
  const opts = {
    hostname: cleanHost,
    port: onvifPort,
    username: username || undefined,
    password: password || undefined,
    timeout: REQUEST_TIMEOUT_MS,
  };

  let cam;
  let profiles = [];
  let connectErr = null;
  try {
    cam = await connectStandard(opts);
    profiles = await pcall(cam, 'getProfiles').catch(() => []);
  } catch (err) {
    // Minimal servers fault on GetCapabilities/GetServices during connect - fall through
    // to the direct-media-service path below with an unconnected client. Keep the error
    // though: if it was actually an auth/lockout fault, that's the real reason and we want
    // to report it clearly rather than the generic "no profiles" message.
    connectErr = err;
    logger.info(`[onvif] standard connect failed for ${cleanHost} (${err.message}); trying media service directly`);
    cam = new Cam({ ...opts, autoconnect: false });
    cam.media2Support = false;
  }

  if (profiles.length === 0) {
    let lastErr = connectErr;
    for (const mpath of MEDIA_PATH_FALLBACKS) {
      cam.uri = { ...(cam.uri || {}), media: { path: mpath }, device: { path: DEVICE_PATH } };
      try {
        profiles = await pcall(cam, 'getProfiles');
        if (profiles.length > 0) break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (profiles.length === 0) {
      // Prefer a specific "bad credentials"/"locked out" message when the fault says so -
      // that's what stops the user retrying blindly and re-locking the camera.
      const authMsg = friendlyAuthError(connectErr) || friendlyAuthError(lastErr);
      if (authMsg) throw new Error(authMsg);
      throw new Error(
        `No ONVIF media profiles found at ${cleanHost}:${onvifPort}` +
          (lastErr ? ` (${lastErr.message})` : '') +
          '. Check the IP, port, and ONVIF username/password.'
      );
    }
  }

  const best = pickBestProfile(profiles);
  const stream = await pcall(cam, 'getStreamUri', {
    protocol: 'RTSP',
    profileToken: profileToken(best),
  }).catch((e) => {
    throw new Error(`Connected over ONVIF but could not get the stream URL: ${e.message}`);
  });

  const rtspParts = rtspPartsFromStreamUri({ streamUri: stream?.uri || '', host: cleanHost });

  // Also grab the lowest-res sub-stream's path (if the camera has one), to pre-fill the "Low
  // quality" option in the add/edit form. Best-effort - never fails the probe.
  let subRtspPath = null;
  const sub = pickSubProfile(profiles, best);
  if (sub) {
    const subStream = await pcall(cam, 'getStreamUri', { protocol: 'RTSP', profileToken: profileToken(sub) }).catch(() => null);
    if (subStream?.uri) {
      const subParts = rtspPartsFromStreamUri({ streamUri: subStream.uri, host: cleanHost });
      // Only useful if it's actually a different path from the main stream.
      if (subParts.path && subParts.path !== rtspParts.path) subRtspPath = subParts.path;
    }
  }

  // Phase 2: record whether the camera exposes an audio output (two-way-audio backchannel),
  // while we're already connected. Read-only, best-effort - never fails the probe.
  const backchannel = await new Promise((resolve) => {
    try {
      cam.getAudioOutputConfigurations((e, configs) => resolve(classifyBackchannel(e, configs)));
    } catch {
      resolve('unknown');
    }
  });

  // Motion-over-ONVIF capability: does the camera expose a motion event topic? Best-effort — a
  // camera can stream/PTZ over ONVIF yet have no Event service, in which case the ONVIF motion
  // source would just sit idle, so we only offer it when a motion topic is actually advertised.
  // Seed the WS-Security clock first (GetEventProperties is authenticated; the minimal-server
  // fallback skipped connect()'s clock sync). Tries known event paths. Never fails the probe.
  const motionEvents = await detectMotionEvents(cam);

  const info = await pcall(cam, 'getDeviceInformation').catch(() => null);
  const vid = best?.videoEncoderConfiguration || {};
  // Hikvision's ONVIF stream URIs carry a `?transportmode=…&profile=Profile_N` query that its own
  // web/RTSP account rejects (401) - the clean /Streaming/Channels/NNN path is what works. Strip it
  // for Hikvision so the pre-filled paths just work. Left intact for other brands (e.g. Dahua needs
  // its ?channel=…&subtype=… query).
  const isHik = /hikvision/i.test(info?.manufacturer || '');
  const cleanPath = (p) => (isHik && p ? p.split('?')[0] : p);
  return {
    // Address components for the add-camera form; the app pairs these with the entered
    // credentials to build the RTSP URL server-side.
    rtspHost: rtspParts.host,
    rtspPort: rtspParts.port,
    rtspPath: cleanPath(rtspParts.path),
    subRtspPath: cleanPath(subRtspPath), // lowest-res sub-stream path for "Low quality", or null

    suggestedName: info ? [info.manufacturer, info.model].filter(Boolean).join(' ').trim() || null : null,
    video: {
      codec: vid.encoding || null,
      width: vid.resolution?.width || null,
      height: vid.resolution?.height || null,
    },
    backchannel, // 'yes' | 'no' | 'unknown' — two-way-audio capability
    motionEvents, // 'yes' | 'no' | 'unknown' — motion-over-ONVIF (Event service) capability
    // PTZ support: the media profile carries a PTZConfiguration when the camera is
    // pan/tilt/zoom-capable. profileToken is stored so later PTZ commands don't have to
    // re-fetch profiles on every move.
    ptz: !!best?.PTZConfiguration,
    profileToken: profileToken(best),
    onvifDeviceUrl: `http://${cleanHost}:${onvifPort}${DEVICE_PATH}`,
  };
}

// Unconnected Cam with service paths pre-injected, for control ops (PTZ) against minimal
// ONVIF servers - skips the capability discovery those servers fault on. No network here;
// the actual SOAP call happens in the command below. Auth uses local time (no getSystem-
// DateAndTime sync needed) - proven to work against the Sonoff, whose clock tracks NTP.
function makeControlCam({ host, port, username, password }) {
  const cam = new Cam({
    hostname: host,
    port: Number(port) || DEFAULT_ONVIF_PORT,
    username: username || undefined,
    password: password || undefined,
    timeout: REQUEST_TIMEOUT_MS,
    autoconnect: false,
  });
  cam.media2Support = false;
  cam.uri = { media: { path: MEDIA_PATH_FALLBACKS[0] }, ptz: { path: PTZ_PATH }, device: { path: DEVICE_PATH } };
  return cam;
}

// Seed the WS-Security clock before an AUTHENTICATED PTZ command. We deliberately skip the ONVIF
// connect() handshake (the Sonoff faults on GetCapabilities), but that also skips the lib's clock
// sync — leaving `timeShift` unset, so _passwordDigest emits a ~1970 "Created" timestamp (epoch +
// process uptime). A camera that enforces auth rejects that stale timestamp, so PTZ fails whenever
// the ONVIF user has a password (an unauthenticated camera never sees a digest, so it's unaffected).
// Fix: ask the camera its own time via the unauthenticated GetSystemDateAndTime (also corrects a
// camera whose clock is skewed from ours); if it doesn't answer (minimal servers), fall back to our
// wall clock so the timestamp is at least "now". Best-effort and never throws.
function ensureAuthClock(cam) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      // The lib only sets timeShift if unset; seed from our wall clock when the camera didn't answer.
      if (!cam.timeShift) cam.timeShift = Date.now() - process.uptime() * 1000;
      resolve();
    };
    try {
      cam.getSystemDateAndTime(() => done());
    } catch {
      done();
    }
    setTimeout(done, REQUEST_TIMEOUT_MS); // guard against a hung callback
  });
}

// Point the client at one event-service path and ask it for its topics (GetEventProperties). `verdict` is
// classifyMotionEvents'; `answered` is false only when nothing came back at all (see noAnswer); `refused` is true when
// the camera refused the login. Never throws.
function askEventsPath(cam, path) {
  cam.uri = { ...(cam.uri || {}), events: { path } };
  return new Promise((resolve) => {
    // The first call to settle wins, so the timer below is a no-op once the camera has answered.
    const done = (verdict, answered, refused = false) => resolve({ verdict, answered, refused });
    try {
      cam.getEventProperties((e, _props, xml) => done(classifyMotionEvents(e, xml), !noAnswer(e), loginRefused(e, xml)));
    } catch { done('unknown', true); }
    setTimeout(() => done('unknown', false), REQUEST_TIMEOUT_MS);
  });
}

// Did this error mean the camera was not there (refused, unreachable, timed out), as against answering with a fault?
// A socket error carries a `code`; the onvif library's own timeout is a plain Error with this fixed message.
function noAnswer(err) {
  return !!err && (!!err.code || err.message === 'Network timeout');
}

// Did the camera refuse the user name and password? Only its own words for that count, in the message or in the fault's
// code (some cameras say it only there). friendlyAuthError also takes an unreadable answer for one, which is right as a
// hint to a person but not here: a web page on one path is the reason to try the next.
function loginRefused(err, xml) {
  if (!err) return false;
  const msg = (err.message || '').toLowerCase();
  return saysLocked(msg) || saysBadLogin(msg) || /:NotAuthorized\b/i.test(String(xml || ''));
}

// Which event-service path to subscribe on (#1372). The setup check below tries the path the camera advertises and
// two known ones, but the subscription always used the first known one, so a camera with its own path passed setup
// and then never sent anything. That known path is still asked FIRST: a camera that works on it keeps using it, and
// is not sent the GetCapabilities call that minimal servers fault on.
// Returns { path, answered }: path null = no path names a motion topic; answered false = the camera is not there.
// Some cameras answer neither question and still take a subscription, so that is tried before calling one absent.
// A refused login ends the search: every question carries the credentials, and cameras lock out after a few failures. The
// subscription is still tried once, as it always was, and its error is what gets logged.
async function findEventsPath(cam) {
  await ensureAuthClock(cam);
  const first = await askEventsPath(cam, EVENTS_PATH_FALLBACKS[0]);
  if (first.verdict === 'yes') return { path: EVENTS_PATH_FALLBACKS[0], answered: true };
  if (first.refused) return { path: null, answered: true };
  let answered = first.answered;
  let refused = false;
  const discovered = await new Promise((resolve) => {
    try {
      cam.getCapabilities((e, _caps, xml) => {
        if (!noAnswer(e)) answered = true;
        refused = loginRefused(e, xml);
        resolve(e ? null : cam.capabilities?.events?.XAddr && cam.uri?.events?.path);
      });
    } catch { resolve(null); }
    setTimeout(() => resolve(null), REQUEST_TIMEOUT_MS);
  });
  const rest = new Set([discovered, ...EVENTS_PATH_FALLBACKS.slice(1)].filter((p) => p && p !== EVENTS_PATH_FALLBACKS[0]));
  for (const path of rest) {
    if (refused) break;
    const r = await askEventsPath(cam, path);
    if (r.verdict === 'yes') return { path, answered: true };
    answered ||= r.answered;
    refused = r.refused;
  }
  return { path: null, answered: answered || (await answersSubscription(cam)) };
}

// Ask for a subscription on the usual path: did the camera answer? One it grants is kept on `cam`, and the library
// pulls from it when the 'event' listener is added.
function answersSubscription(cam) {
  cam.uri = { ...(cam.uri || {}), events: { path: EVENTS_PATH_FALLBACKS[0] } };
  return new Promise((resolve) => {
    try {
      cam.createPullPointSubscription((e) => resolve(!noAnswer(e)));
    } catch { resolve(false); }
    setTimeout(() => resolve(false), REQUEST_TIMEOUT_MS);
  });
}

// Does the camera advertise a motion event topic? Seeds the auth clock, then calls
// GetEventProperties across the known event-service paths and scans the returned TopicSet for a
// motion topic. Returns 'yes' | 'no' | 'unknown'. Best-effort — never throws.
async function detectMotionEvents(cam) {
  await ensureAuthClock(cam);
  let sawResponse = false;
  // Prefer the events path the camera advertised via GetCapabilities (well-behaved cameras), then
  // fall back to the known paths for minimal servers that don't advertise one.
  const discovered = cam.uri?.events?.path;
  const paths = [...new Set([discovered, ...EVENTS_PATH_FALLBACKS].filter(Boolean))];
  for (const path of paths) {
    const { verdict } = await askEventsPath(cam, path);
    if (verdict === 'yes') return 'yes';
    if (verdict === 'no') sawResponse = true; // valid TopicSet but no motion topic — try the next path anyway
  }
  return sawResponse ? 'no' : 'unknown';
}

// Classify a GetEventProperties response: 'yes' if its TopicSet names a motion topic, 'no' if we
// got a valid TopicSet without one, 'unknown' if the call errored / didn't respond.
// Exported for tests to pin motion capability verdicts from event properties.
export function classifyMotionEvents(err, xml) {
  if (err || !xml) return 'unknown';
  const s = String(xml);
  // Motion topic names as they appear in the TopicSet across brands: tns1:VideoSource/MotionAlarm,
  // tns1:RuleEngine/CellMotionDetector/Motion, tt:MotionDetector, etc.
  if (/MotionAlarm|CellMotionDetector|MotionDetector|<[^>]*Motion[\s/>]/i.test(s)) return 'yes';
  if (/GetEventPropertiesResponse|TopicSet/i.test(s)) return 'no';
  return 'unknown';
}

// Pull a motion signal out of an ONVIF NotificationMessage (as linerased by the onvif lib). Returns
// { topic, state } where state is true (motion), false (clear), or null (motion topic but the
// boolean couldn't be read), or null if this isn't a motion topic at all (e.g. tampering/analytics).
// Exported for tests to pin motion and clear notifications from camera messages.
export function extractMotion(message) {
  const topic = (message?.topic?._ ?? message?.topic ?? '').toString();
  if (!/MotionAlarm|CellMotionDetector|(^|[:/])Motion([/]|$)|IsMotion/i.test(topic)) return null;
  // Data lives under message.message (WS-Notification) → .data.simpleItem, with attributes on `$`.
  const src = message?.message?.message ?? message?.message ?? {};
  let items = src?.data?.simpleItem ?? src?.Data?.SimpleItem ?? src?.data?.SimpleItem;
  if (items == null) return { topic, state: null };
  if (!Array.isArray(items)) items = [items];
  for (const it of items) {
    const a = it?.$ ?? it ?? {};
    const name = (a.Name ?? a.name ?? '').toString();
    if (!/motion|state/i.test(name)) continue;
    const v = String(a.Value ?? a.value ?? '').toLowerCase();
    return { topic, state: v === 'true' || v === '1' };
  }
  return { topic, state: null };
}

// Look at every answer `cam` gets to `method`, before the caller of that method does. The library runs its event loop by
// itself and only reports motion and errors, so this is the one way to see that a quiet camera is still answering.
function tapAnswers(cam, method, seen) {
  const original = cam[method];
  cam[method] = function tapped(...args) {
    const callback = args.pop();
    return original.call(this, ...args, function answered(...answer) {
      seen(...answer);
      callback.apply(this, answer);
    });
  };
}

// Subscribe to a camera's ONVIF motion events via a pull-point subscription. Returns a handle with
// stop(). onMotion is called on a motion edge (true or indeterminate; a `false`/clear is dropped),
// onLog per parsed motion message, onError on the first subscription/pull error of an outage. All onvif-lib specifics
// (auth-clock seeding, finding the events path, the auto-managed pull loop) live here; callers deal
// only in these callbacks. The high-level emitter starts pulling on the first 'event' listener and
// stops (unsubscribing) when the last one is removed.
//
// A camera that does not answer at all (off, or still booting after a power cut) is asked again every `retryMs`,
// because which path it uses cannot be known until it answers (#1372). One that answers but names no motion topic is
// subscribed on the usual path, as before: some cameras fault on the question and still send events.
//
// THE WATCHDOG (#1399). The library's event loop ends for good when asking for a new subscription fails with anything but
// four socket errors: a SOAP fault, a "Network timeout" or EHOSTUNREACH stopped motion alerts until the server was
// restarted. There are other silent ends (a reply with a field missing, one that never finishes), so this does not look at
// how it ended: no successful pull for `silenceMs` means the client is dropped and everything is done again on a new one,
// because a camera that rebooted may have a new clock and the login is signed with it.
export function subscribeMotionEvents({ host, port, username, password, onMotion, onLog, onError, retryMs = EVENTS_RETRY_MS, silenceMs = EVENTS_SILENCE_MS, maxSilenceMs = EVENTS_SILENCE_MAX_MS, refusedMs = EVENTS_REFUSED_MS }) {
  let current = null; // the client in use; answers to an older one no longer count
  let stopped = false;
  let timer = null; // the next thing to do: ask an absent camera again, or give up on a silent subscription
  let wait = silenceMs;
  let told = false; // one warning per outage, not one per try
  let toldRefused = false;
  const tell = (e) => {
    if (stopped || told) return;
    told = true;
    onError?.(e);
  };
  const next = (fn, ms) => {
    clearTimeout(timer);
    if (stopped) return;
    timer = setTimeout(fn, ms);
    timer.unref?.(); // never the reason the process stays up
  };
  // Without listeners the library ends its loop by itself, whatever request is still open, and gives back a subscription
  // that request may yet bring.
  const drop = (cam) => {
    try { cam.removeAllListeners('event'); } catch { /* ignore */ }
    try { cam.removeAllListeners('eventsError'); } catch { /* ignore */ }
    try { cam.unsubscribe(() => {}); } catch { /* ignore */ }
  };
  const watch = () => next(() => {
    tell(new Error('the camera stopped answering for motion events; subscribing again until it does'));
    wait = Math.min(wait * 2, maxSilenceMs);
    drop(current);
    start();
  }, wait);
  function start() {
    begin().catch((e) => {
      tell(e);
      next(start, retryMs);
    });
  }
  async function begin() {
    const cam = makeControlCam({ host, port, username, password });
    current = cam;
    let pulled = false;
    tapAnswers(cam, 'pullMessages', (e, data) => {
      if (stopped || cam !== current || e || !data) return;
      pulled = true;
      wait = silenceMs;
      told = false;
      toldRefused = false;
      watch();
    });
    // A refused login waits much longer, at once. Only on a client that never worked: a camera that rebooted refuses
    // the old client because its clock changed, and the new one's fresh clock puts that right.
    tapAnswers(cam, 'createPullPointSubscription', (e, _data, xml) => {
      if (stopped || cam !== current || pulled || !loginRefused(e, xml)) return;
      // Said even after another warning of the same outage: "did not answer" at boot would hide the wrong password.
      if (!toldRefused) told = false;
      toldRefused = true;
      wait = refusedMs;
      watch();
    });
    const { path, answered } = await findEventsPath(cam);
    if (stopped || cam !== current) {
      drop(cam); // the search may have just made a subscription
      return;
    }
    if (!answered) {
      tell(new Error('the camera did not answer; trying again until it does'));
      next(start, retryMs);
      return;
    }
    watch();
    cam.uri = { ...(cam.uri || {}), events: { path: path ?? EVENTS_PATH_FALLBACKS[0] } };
    cam.on('eventsError', tell);
    cam.on('event', (message) => {
      if (stopped) return;
      const m = extractMotion(message);
      if (!m) return; // not a motion topic
      onLog?.(m.topic, m.state);
      if (m.state !== false) onMotion?.(m); // true or indeterminate → motion; false → clear (drop)
    });
  }
  start();
  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      drop(current);
    },
  };
}

// Send a Stop, retrying briefly. A single dropped or auth-rejected Stop otherwise lets the
// move run all the way to the PTZ_MOVE_TIMEOUT_MS failsafe — which the user sees as the camera
// "running away" past the intended nudge. On a password-protected camera the very first Stop
// after a move can be the one the camera rejects (stale WS-Security digest / timing), so a
// couple of quick retries makes the stop reliable. Returns true once the camera acknowledges a
// Stop; logs (but never throws) if every attempt failed, so a genuinely unstoppable camera is
// visible in the logs rather than silently relying on the failsafe.
async function reliableStop(cam, profileToken, { attempts = 3, label = 'ptz' } = {}) {
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    lastErr = await new Promise((resolve) => {
      cam.stop({ profileToken, panTilt: true, zoom: true }, (err) => resolve(err || null));
    });
    if (!lastErr) return { ok: true, tries: i + 1 };
    await new Promise((r) => setTimeout(r, 120));
  }
  logger.info(
    `[ptz] Stop not acknowledged after ${attempts} attempts (${label}): ` +
      `${lastErr?.message || 'unknown error'}. Falling back to the ${PTZ_MOVE_TIMEOUT_MS}ms move failsafe.`
  );
  return { ok: false, tries: attempts, error: lastErr?.message || 'unknown error' };
}

/**
 * Continuous PTZ move at the given velocities (each -1..1). The camera auto-stops after
 * PTZ_MOVE_TIMEOUT_MS as a failsafe; the client should still send ptzStop on release.
 */
export async function ptzContinuousMove({ host, port, username, password, profileToken, pan = 0, tilt = 0, zoom = 0 }) {
  const cam = makeControlCam({ host, port, username, password });
  await ensureAuthClock(cam);
  return new Promise((resolve, reject) => {
    cam.continuousMove(
      {
        x: clampVelocity(pan),
        y: clampVelocity(tilt),
        zoom: clampVelocity(zoom),
        profileToken,
        timeout: PTZ_MOVE_TIMEOUT_MS,
      },
      (err) => (err ? reject(err) : resolve())
    );
  });
}

/** Stop any ongoing PTZ movement. */
export async function ptzStop({ host, port, username, password, profileToken }) {
  const cam = makeControlCam({ host, port, username, password });
  await ensureAuthClock(cam);
  const stop = await reliableStop(cam, profileToken, { label: 'ptzStop' });
  logger.info(`[ptz] ptzStop stop=${stop.ok ? `ok(tries=${stop.tries})` : 'FAILED'}`);
}

/**
 * A single fixed-distance nudge: start moving, hold for a set time, then stop. Because the
 * duration is a server-side constant, every press travels the same amount regardless of how
 * briefly the button was tapped or of network latency - which is what makes the D-pad feel
 * consistent. The continuousMove still carries its own auto-stop timeout, so even if the
 * stop below is lost the camera won't run away. Uses ONE control cam (clock synced once) for
 * both the move and the stop.
 */
export async function ptzNudge({ host, port, username, password, profileToken, pan = 0, tilt = 0, zoom = 0 }) {
  const cam = makeControlCam({ host, port, username, password });
  const t0 = Date.now();
  await ensureAuthClock(cam);
  const tMove = Date.now();
  await new Promise((resolve, reject) => {
    cam.continuousMove(
      { x: clampVelocity(pan), y: clampVelocity(tilt), zoom: clampVelocity(zoom), profileToken, timeout: PTZ_MOVE_TIMEOUT_MS },
      (err) => (err ? reject(err) : resolve())
    );
  });
  const tMoved = Date.now();
  await new Promise((r) => setTimeout(r, PTZ_NUDGE_MS));
  // Reliable stop (retries) so a single dropped/rejected Stop doesn't let the nudge run to the
  // move failsafe; the continuousMove auto-stop timeout remains the ultimate backstop.
  const stop = await reliableStop(cam, profileToken, { label: 'ptzNudge' });
  // Per-nudge diagnostics: shows the request arrived, the requested velocity, how long the auth
  // clock + move calls took, and whether the Stop was acknowledged (and after how many tries).
  logger.info(
    `[ptz] nudge x=${clampVelocity(pan)} y=${clampVelocity(tilt)} z=${clampVelocity(zoom)} ` +
      `clockMs=${tMove - t0} moveMs=${tMoved - tMove} hold=${PTZ_NUDGE_MS}ms ` +
      `stop=${stop.ok ? `ok(tries=${stop.tries})` : `FAILED(${stop.error})`}`
  );
}

// Does this camera advertise ONVIF RelativeMove (a relative pan/tilt or zoom translation space)?
// Asked once via GetNodes and cached by the caller (see the /ptz/nudge route). Best-effort: any
// failure (minimal server, no PTZ node, auth) resolves false so we simply keep using the continuous
// nudge. Never throws.
export async function probePtzRelativeSupport({ host, port, username, password }) {
  const cam = makeControlCam({ host, port, username, password });
  await ensureAuthClock(cam);
  const nodes = await new Promise((resolve) => {
    try {
      cam.getNodes((err, data) => resolve(err ? null : data));
    } catch {
      resolve(null);
    }
  });
  if (!nodes) return false;
  return Object.values(nodes).some((n) => {
    const sp = n?.supportedPTZSpaces || {};
    return !!sp.relativePanTiltTranslationSpace || !!sp.relativeZoomTranslationSpace;
  });
}

/**
 * One fixed-distance PTZ step via ONVIF RelativeMove. The camera itself moves PTZ_RELATIVE_STEP in
 * the requested direction(s) and stops — no server-side hold or Stop, so unlike ptzNudge the travel
 * is unaffected by the camera's (often wildly variable) ContinuousMove latency. Direction only is
 * taken from pan/tilt/zoom (sign); magnitude is the fixed step. Throws on error so the caller can
 * fall back to ptzNudge.
 */
/**
 * Reboot the camera over ONVIF (Device Management SystemReboot). A full power-cycle of the camera —
 * heavier than restarting our own transcoder, and it takes the feed offline for ~30-60s while the
 * camera comes back — but it recovers states a stream restart can't (e.g. a wedged on-camera video
 * encoder). Authenticated, so we seed the WS-Security clock first, same as the PTZ commands.
 * NOTE: the onvif lib routes SystemReboot to its "deviceIO" service slot; point that at the standard
 * device_service endpoint, which is where minimal servers (onvif_simple_server / Thingino) actually
 * serve SystemReboot. Throws with the camera's fault message on failure.
 */
export async function rebootCamera({ host, port, username, password }) {
  const cam = makeControlCam({ host, port, username, password });
  cam.uri = { ...(cam.uri || {}), deviceIO: { path: DEVICE_PATH } };
  await ensureAuthClock(cam);
  if (typeof cam.systemReboot !== 'function') throw new Error('ONVIF client has no SystemReboot support');
  const message = await new Promise((resolve, reject) => {
    cam.systemReboot((err, res) => (err ? reject(err) : resolve(res)));
  });
  logger.info(`[onvif] SystemReboot sent to ${host} — ${message || 'accepted'}`);
  return { message: message || null };
}

export async function ptzRelativeStep({ host, port, username, password, profileToken, pan = 0, tilt = 0, zoom = 0, step, zoomStep }) {
  const cam = makeControlCam({ host, port, username, password });
  await ensureAuthClock(cam);
  const s = Number(step) > 0 ? Number(step) : PTZ_RELATIVE_STEP;
  const zs = Number(zoomStep) > 0 ? Number(zoomStep) : (Number(step) > 0 ? Number(step) : PTZ_RELATIVE_ZOOM_STEP);
  const x = pan ? Math.sign(pan) * s : 0;
  const y = tilt ? Math.sign(tilt) * s : 0;
  const z = zoom ? Math.sign(zoom) * zs : 0;
  const t0 = Date.now();
  await new Promise((resolve, reject) => {
    cam.relativeMove({ x, y, zoom: z, profileToken }, (err) => (err ? reject(err) : resolve()));
  });
  logger.info(`[ptz] relStep x=${x} y=${y} z=${z} ms=${Date.now() - t0}`);
}
