import { useEffect, useRef, useState } from 'react';
import { getToken } from '../lib/api.js';
import { resolveWhepResource } from '../lib/whep.js';
import { getIceServersWithin } from '../lib/iceServers.js';
import StreamUnavailableNotice from './StreamUnavailableNotice.jsx';
import { useVideoFrameProgress } from '../lib/useVideoFrameProgress.js';
import { useNowPlayingSession, NOW_PLAYING_ARTWORK } from '../lib/useNowPlaying.js';
import { useT } from '../lib/I18nContext.jsx';
import { tk } from '../lib/i18n.js';
import { messageText, fromServer } from '../lib/i18nParts.jsx';

// Re-exported for backwards compatibility with any importer that reached for it here; the
// definition now lives with the shared media-session hook, since both players use it.
export { NOW_PLAYING_ARTWORK };

// The backend proxies WHEP straight through to MediaMTX under /live (see backend/src/index.js),
// so this always uses the same origin/protocol the page was loaded with — no separate port,
// and no mixed-content issues when this is served over HTTPS behind a reverse proxy.
function whepUrl(mediamtxPath) {
  return `/live/${mediamtxPath}/whep`;
}

// Matches .camera-tile__video-wrap's background. A blank <video> with no poster is what
// makes some WebViews draw their own default "start playback" icon over it - supplying
// any poster, even a flat color, is the one fix that's reliably honored everywhere.
const BLANK_POSTER =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1' height='1'%3E%3Crect width='1' height='1' fill='%230a0d1c'/%3E%3C/svg%3E";

// How long a connection attempt waits for the ICE-server lookup (lib/iceServers.js) before going ahead with no
// STUN. Half of the 2s first-connection deadline, so the lookup can use at most half the budget (#701 review).
const ICE_LOOKUP_BUDGET_MS = 1000;

// Ends a WHEP viewing session on the server. A courtesy (MediaMTX frees the session on its own once the peer is
// gone), so a failure is swallowed.
function deleteWhepSession(resourceUrl) {
  fetch(resourceUrl, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${getToken()}` },
    // WHY no redirects (#562, found in code review with a stub server): a same-origin 307/308 answer
    // to this DELETE is followed with the method AND the Authorization header kept (the Fetch spec
    // keeps a DELETE's method on a 301/302 as well; not tried), so checking the first address
    // (resolveWhepResource) would not bound where the token ends up: a redirect to an /api
    // route would replay the DELETE there. Refusing to follow costs nothing: the DELETE is
    // a courtesy and its failure is already swallowed by the catch below.
    // The POST is deliberately left on the default (follow): it goes to the fixed address this
    // file builds, not one a response named, and a legitimate reverse proxy may redirect it (to
    // https, say); refusing there could break the live view for that install.
    redirect: 'error',
  }).catch(() => {});
}

export default function WhepPlayer({
  mediamtxPath,
  active,
  muted = false,
  onFirstConnectFailed,
  cameraName,
  isBackgroundAudio = false,
  statusUnknown = false,
  frameTestId,
  onFrames,
}) {
  const t = useT(); // first hook (#1282, phase 2b-1)
  const videoRef = useRef(null);
  // Audio lives on its own <audio> element, separate from <video> - Chrome treats
  // background video very restrictively (it can throttle/pause it freely), but treats
  // background audio much more like a music player: given real leeway to keep playing
  // regardless of screen state. Splitting them means losing the video in the
  // background costs nothing (we don't need to see it) while sound keeps flowing
  // independently, the same way Spotify's web player does.
  const audioRef = useRef(null);
  const pcRef = useRef(null);
  const everConnectedRef = useRef(false);
  const [state, setState] = useState('idle'); // idle | connecting | live | error
  // The overlay's failure line, KEPT in state, so it is a message ({ key, params } for our own words, { text } for what a failed
  // request or the browser said) and is turned into a sentence where it is drawn: a language that finishes loading while the
  // overlay is up still reaches it (lib/i18nParts.jsx, messageText). '' = none, and the overlay then says "No signal".
  const [errorMsg, setErrorMsg] = useState('');
  const [needsGesture, setNeedsGesture] = useState(false);
  const [reconnectKey, setReconnectKey] = useState(0);
  useVideoFrameProgress(videoRef, active && state === 'live', frameTestId, onFrames, `${mediamtxPath}:${reconnectKey}`);

  // Keep the <audio> element's muted flag in sync with the mute toggle, and retry
  // playback (e.g. after the user unmutes) since some browsers pause on unmute otherwise.
  useEffect(() => {
    if (!audioRef.current) return;
    audioRef.current.muted = muted;
    audioRef.current
      .play()
      .then(() => setNeedsGesture(false))
      .catch(() => setNeedsGesture(true));
  }, [muted]);

  // When the browser blocks unmuted autoplay (no user gesture yet on this page load),
  // don't show a "Tap for sound" prompt - just silently retry playback on the first
  // interaction anywhere on the page. So an unmuted stream starts the moment the person
  // clicks/taps anything, with no extra affordance to dismiss. (A brand-new visitor
  // defaults to muted - see CameraTile - so they never hit this; it only matters for a
  // returning visitor whose saved state was unmuted.)
  useEffect(() => {
    if (!needsGesture || muted) return undefined;
    const resume = () => {
      audioRef.current
        ?.play()
        .then(() => setNeedsGesture(false))
        .catch(() => {});
    };
    document.addEventListener('pointerdown', resume);
    return () => document.removeEventListener('pointerdown', resume);
  }, [needsGesture, muted]);

  // Mobile browsers can drop WebRTC connections when backgrounded for a while - but
  // often they don't, especially for audio, which is why Android shows a media
  // notification and keeps playing sound while backgrounded. Only reconnect if the
  // connection is actually dead when we come back; forcing a reconnect unconditionally
  // would interrupt a stream that was working fine and defeat that background audio.
  useEffect(() => {
    function handleVisibility() {
      if (document.visibilityState !== 'visible') return;
      const cs = pcRef.current?.connectionState;
      if (cs && cs !== 'connected' && cs !== 'connecting' && cs !== 'new') {
        setReconnectKey((k) => k + 1);
      }
    }
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // Automatically retry while sitting in an error state - the visibility-based
  // reconnect above only helps if the tab was backgrounded and came back. If the
  // camera drops and recovers while you're actively watching (tab stays foregrounded
  // the whole time), nothing would otherwise ever retry, leaving it stuck until a
  // manual reload even after the camera is available again.
  useEffect(() => {
    if (state !== 'error') return;
    const timer = setTimeout(() => setReconnectKey((k) => k + 1), 5000);
    return () => clearTimeout(timer);
  }, [state]);

  // Own the system media session (Now Playing / lock screen) ONLY while this camera is the
  // active Background-audio one and actually streaming - so the lock-screen controls show the
  // correct camera (previously every camera set the single global session on connect, so the
  // last one to connect/reconnect won, showing the wrong camera). Shared with HlsPlayer so
  // Compatibility mode's iOS background audio shows the same name/artwork/controls.
  useNowPlayingSession({
    enabled: isBackgroundAudio && state === 'live',
    cameraName,
    mediaElRef: audioRef,
  });

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let firstConnectTimeoutId = null;
    // This run's own session address (#694). It used to live in a ref shared by every run of this effect, and the
    // POST stored into it BEFORE the `cancelled` check: a slow POST from a torn-down run A could resolve after
    // run B had stored its own address and overwrite it, so B's cleanup DELETEd A's session and B's stayed open
    // until MediaMTX noticed the viewer had gone. A local cannot be reached by another run, so a late answer can
    // only ever affect the run that sent it.
    let resourceUrl = null;

    async function connect() {
      setState('connecting');
      setErrorMsg('');
      try {
        // STUN helps both sides discover a reachable address when connecting over the internet and is
        // not used for same-network viewing. Which servers (possibly none) is the server's STUN_SERVERS
        // setting, not a constant here: see lib/iceServers.js (#558).
        let pc = null;

        // Browsers' own native ICE-failure detection is very conservative (often 15s+)
        // before declaring a connection failed. Rather than wait on that, treat a first
        // connection attempt that hasn't succeeded within 2s as failed ourselves - real
        // same-LAN connections settle in well under a second, so this is still generous.
        // WHY this starts BEFORE the ICE-server lookup below (#701 review): the lookup is an HTTP
        // request that may never answer (a hung /api/about); with the timer armed after it, the
        // deadline that makes CameraTile fall back to Compatibility mode would slip from 2s to the
        // API client's 30s timeout. `pc?.` because the connection may not exist yet when it fires.
        if (!everConnectedRef.current) {
          firstConnectTimeoutId = setTimeout(() => {
            if (!cancelled && pc?.connectionState !== 'connected') {
              setState('error');
              setErrorMsg({ key: tk('player.timedOut') });
              onFirstConnectFailed?.();
            }
          }, 2000);
        }

        // Bounded to 1s so a slow lookup cannot eat the 2s budget above: past that it falls back to
        // no STUN for this attempt (same-network viewing does not need it; the next retry asks again).
        const iceServers = await getIceServersWithin(ICE_LOOKUP_BUDGET_MS);
        if (cancelled) return;
        pc = new RTCPeerConnection({ iceServers });
        pcRef.current = pc;
        pc.addTransceiver('video', { direction: 'recvonly' });
        pc.addTransceiver('audio', { direction: 'recvonly' });

        // Each track arrives as its own ontrack event (one for video, one for audio),
        // since they were requested as separate transceivers above - route each to its
        // own dedicated element rather than one combined stream on a single <video>.
        pc.ontrack = (event) => {
          if (event.track.kind === 'video' && videoRef.current) {
            videoRef.current.srcObject = new MediaStream([event.track]);
            videoRef.current.muted = true; // video element never carries sound now
            videoRef.current.play().catch(() => {});
          }
          if (event.track.kind === 'audio' && audioRef.current) {
            audioRef.current.srcObject = new MediaStream([event.track]);
            audioRef.current.muted = muted;
            // Browsers may block unmuted autoplay until the user has interacted with
            // the page — if so, fall back to a "tap for sound" prompt rather than
            // failing silently.
            audioRef.current
              .play()
              .then(() => setNeedsGesture(false))
              .catch(() => setNeedsGesture(true));
          }
        };
        // 'disconnected' is a deliberately transient WebRTC state (brief ICE
        // connectivity check failures - a WiFi hiccup, a NAT rebind, etc.) that often
        // self-recovers within a second or two on its own; it's distinct from 'failed',
        // which means ICE has actually given up. Treating them the same (tearing down
        // and rebuilding the whole connection immediately) was very likely the cause of
        // frequent drop-and-reconnect cycling - give 'disconnected' a grace period to
        // recover on its own before treating it as a real failure.
        let disconnectedGraceTimeoutId = null;
        pc.onconnectionstatechange = () => {
          if (cancelled) return;
          if (pc.connectionState === 'connected') {
            clearTimeout(disconnectedGraceTimeoutId);
            disconnectedGraceTimeoutId = null;
            setState('live');
            everConnectedRef.current = true;
            clearTimeout(firstConnectTimeoutId);
            // The system media session (Now Playing / lock screen) is owned only by the
            // Background-mode camera - see the dedicated effect below. Setting it here, for
            // every camera on connect, is what made Now Playing show the wrong camera.
          }
          if (['failed', 'closed'].includes(pc.connectionState)) {
            clearTimeout(disconnectedGraceTimeoutId);
            disconnectedGraceTimeoutId = null;
            setState('error');
            setErrorMsg({ key: tk('player.lost') });
            if (!everConnectedRef.current) onFirstConnectFailed?.();
          }
          if (pc.connectionState === 'disconnected' && !disconnectedGraceTimeoutId) {
            disconnectedGraceTimeoutId = setTimeout(() => {
              if (cancelled) return;
              disconnectedGraceTimeoutId = null;
              // Still disconnected 4s later - this one isn't self-recovering, treat it
              // as a real failure now. Only treat this as "WebRTC doesn't work here"
              // (triggering an automatic mode switch upstream) the first time - a later
              // disconnect on a previously-working stream is more likely a transient
              // blip, and will simply retry as WebRTC rather than abandoning it.
              if (pc.connectionState === 'disconnected') {
                setState('error');
                setErrorMsg({ key: tk('player.lost') });
                if (!everConnectedRef.current) onFirstConnectFailed?.();
              }
            }, 4000);
          }
        };

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        const res = await fetch(whepUrl(mediamtxPath), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/sdp',
            Authorization: `Bearer ${getToken()}`,
          },
          body: offer.sdp,
        });
        // `streamStatus` lets the catch below word this as our own phrase (with the HTTP status as {status}) instead of showing
        // the Error's English message; the message itself stays for anything that logs it.
        if (!res.ok) throw Object.assign(new Error(`Camera stream unavailable (${res.status})`), { streamStatus: res.status });
        // WHY the Location header is not used as it comes (#562). The cleanup below sends `DELETE <this
        // address>` with the person's full session token in `Authorization`. The header has passed through
        // everything between the browser and MediaMTX (the backend's keepUnderPrefix hook, its proxy
        // library, any reverse proxy in front), so a bug or a rewrite there would decide where the token
        // goes. resolveWhepResource (lib/whep.js) keeps it only if it is exactly this POST's path plus one
        // session segment, on this page's origin, and hands back a PATH; anything else stores null.
        //  * It is the PATH rule, not the origin rule, that keeps a `//host` form off the wire: a same-origin
        //    address whose path normalises to `//evil.example/x` passes an origin check, and
        //    `fetch('//evil.example/x')` would go to that other host.
        //  * In a normal install the CSP (`connect-src 'self'`, backend/src/index.js) already blocks a
        //    cross-origin fetch, so that case needs a proxy that also strips the CSP. The realistic remainder
        //    is a same-origin address on a different path, e.g. a DELETE to an /api route with an admin's token.
        //  * Cost of a refusal: no DELETE. The peer connection is closed first (cleanup below), so the DELETE
        //    is only a courtesy that lets MediaMTX free the session at once; without it the session lasts
        //    until MediaMTX notices the peer has gone. How long that is has NOT been measured. In a correct
        //    deployment (a Location of /live/<camera>/whep/<id>) the DELETE is still sent, unchanged.
        resourceUrl = resolveWhepResource(
          res.headers.get('Location'),
          whepUrl(mediamtxPath),
          window.location.origin,
        );
        // WHY a late answer DELETEs at once (#694): this run's cleanup already ran (and found nothing stored, so
        // sent no DELETE), and it will never run again, so the session MediaMTX just created for this answer has
        // no other chance of being ended. Nothing is stored for any later run to trip over. A refused Location
        // (null) sends nothing, as in the normal path.
        if (cancelled) {
          if (resourceUrl) deleteWhepSession(resourceUrl);
          return;
        }
        const answerSdp = await res.text();
        await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
      } catch (err) {
        if (!cancelled) {
          setState('error');
          setErrorMsg(
            err.streamStatus != null
              ? { key: tk('player.streamUnavailable'), params: { status: err.streamStatus } }
              : fromServer(err.message) || { key: tk('player.couldNotConnect') },
          );
          if (!everConnectedRef.current) onFirstConnectFailed?.();
        }
      }
    }

    connect();

    return () => {
      cancelled = true;
      clearTimeout(firstConnectTimeoutId);
      if (pcRef.current) {
        pcRef.current.close();
        pcRef.current = null;
      }
      if (resourceUrl) {
        deleteWhepSession(resourceUrl);
        resourceUrl = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediamtxPath, active, reconnectKey]);

  return (
    <div className="whep-player">
      {/* poster + opacity:0 until live - the Android app's WebView draws its own default
          "start playback" icon over a blank/sourceless <video>, showing through the
          "Connecting…" overlay below. Belt-and-suspenders against whichever mechanism
          is actually responsible on that WebView. */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        poster={BLANK_POSTER}
        className="whep-video"
        style={{ opacity: state === 'live' ? 1 : 0 }}
      />
      <audio ref={audioRef} autoPlay />
      {state !== 'live' && (
        <div className={`whep-overlay whep-overlay--${state}${statusUnknown && state !== 'idle' ? ' whep-overlay--unknown' : ''}`}>
          {/* statusUnknown (#505): the server could not tell us the stream's state, so "No signal" would
              blame the camera. Only while the video is NOT playing: if it plays, the camera is fine and
              nothing covers it. A stopped tile (idle) keeps "Tap to view". */}
          {statusUnknown && state !== 'idle' ? (
            <StreamUnavailableNotice onRetry={() => setReconnectKey((k) => k + 1)} />
          ) : (
            <>
              {state === 'connecting' && <span>{t('player.connecting')}</span>}
              {/* Every path into 'error' sets a message today; "No signal" is what the line said when there was none, kept so it still does. */}
              {state === 'error' && <span>{messageText(t, errorMsg) || t('player.noSignal')}</span>}
              {state === 'idle' && <span>{t('player.tapToView')}</span>}
            </>
          )}
        </div>
      )}
    </div>
  );
}
