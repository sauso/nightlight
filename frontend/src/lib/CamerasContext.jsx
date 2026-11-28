import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { useAuth } from './AuthContext.jsx';

// Exported so tests can inject a value directly — chiefly to render a screen as an admin and
// again as a caregiver, since role gating is real in this UI and is where bugs hide.
export const CamerasContext = createContext(null);

// How many consecutive failed polls (15s apart) before we consider this a genuine
// outage rather than a one-off network blip - roughly 45s of being unreachable.
const OUTAGE_THRESHOLD = 3;

// How many consecutive not-ready polls (15s apart) before a camera's status dot
// switches from yellow ("down, but still retrying") to red ("down for a while") -
// roughly 30s, giving a normal quick reconnect a couple of chances first.
const NOT_READY_RED_THRESHOLD = 2;

export function CamerasProvider({ children }) {
  const [kids, setKids] = useState([]);
  const [cameras, setCameras] = useState([]);
  const [error, setError] = useState('');
  // True once a request has SUCCEEDED, and never reset: `kids`/`cameras` start as [] only so consumers can
  // map them, which made "not loaded yet" and "failed" look exactly like "none configured" (#375). A screen
  // reads (loaded, error, list length) through lib/loadState.js to tell the three apart. Additive: nothing
  // that already reads `kids`, `cameras`, `error` or `refresh` changes.
  const [loaded, setLoaded] = useState(false);
  const failureCountRef = useRef(0);
  const wasDownRef = useRef(false);
  const notReadyCountsRef = useRef(new Map()); // camera_id -> consecutive not-ready polls

  // How many load() calls are currently awaiting the server. The 15 s timer skips its tick while this
  // is above zero (issue #556): a stalled connection used to add two more pending requests on every
  // tick, with nothing ever cancelling them (90 s of a never-answering server = 14 requests started,
  // reproduced in vitest). The request timeout in api.js bounds how long a tick can stay "in flight",
  // so the poll resumes by itself once the stalled request gives up. Only the TIMER is guarded: a
  // manual `refresh()` (the detection queue awaits it after a save) must always run and return fresh
  // data, so it is never skipped.
  const inFlightRef = useRef(0);

  // A TV session (`kind: 'tv'`, from the signed-in user) may not read the children: the server answers GET /children with a 403
  // (planning/tv-pairing-design.md §6.4: a TV cannot read a child's name or birthday). The two reads below are in ONE
  // Promise.all, so that 403 would fail the whole load and the TV would never show a camera: this is not noise, it breaks the
  // screen. A TV does not use the children (TvMonitor reads only the camera list), so it never asks. `useAuth()` is null where
  // a test mounts this provider alone, and `kids` simply stays [] for a TV.
  // Read through a ref: load() is also called from the 15 s timer set up on the first render, which would keep the first
  // render's value for good.
  const isTvSession = useAuth()?.user?.kind === 'tv';
  const isTvSessionRef = useRef(isTvSession);
  isTvSessionRef.current = isTvSession;

  async function load() {
    inFlightRef.current += 1;
    try {
      const skipKids = isTvSessionRef.current;
      const [k, cams] = await Promise.all([skipKids ? null : api.get('/children'), api.get('/cameras')]);
      if (!skipKids) setKids(k);

      const counts = notReadyCountsRef.current;
      const camsWithLevel = cams.map((cam) => {
        if (cam.status?.ready) {
          counts.delete(cam.id);
          return { ...cam, statusLevel: 'live' };
        }
        if (cam.status?.unknown) {
          // MediaMTX's status call timed out: we do not know the camera is down, so never count toward the
          // red "offline" dot (that would claim an outage we have not seen) and restart the count so a real
          // outage afterwards is confirmed from scratch. Same amber "connecting" dot as a brief drop.
          counts.delete(cam.id);
          return { ...cam, statusLevel: 'connecting', statusUnknown: true };
        }
        const count = (counts.get(cam.id) || 0) + 1;
        counts.set(cam.id, count);
        return { ...cam, statusLevel: count > NOT_READY_RED_THRESHOLD ? 'offline' : 'connecting' };
      });
      setCameras(camsWithLevel);
      setLoaded(true);

      setError('');
      if (wasDownRef.current) {
        // The backend was unreachable for an extended stretch (e.g. a power outage)
        // and has just come back. A full reload re-establishes every camera
        // connection cleanly from scratch, rather than leaving things sitting on
        // whatever stale "connection lost" state they were in when it went down -
        // important for something like this that might be unattended overnight.
        window.location.reload();
        return;
      }
      failureCountRef.current = 0;
    } catch (err) {
      setError(err.message);
      failureCountRef.current += 1;
      if (failureCountRef.current >= OUTAGE_THRESHOLD) {
        wasDownRef.current = true;
      }
    } finally {
      inFlightRef.current -= 1;
    }
  }

  useEffect(() => {
    load();
    // refresh live/offline status periodically; skip a tick while the previous poll is unanswered.
    // A timed-out poll lands in load()'s catch like any other failure, so the outage counter (and the
    // reload-after-recovery logic) see a stalled server the same as one that refuses connections.
    const interval = setInterval(() => { if (inFlightRef.current === 0) load(); }, 15000);
    return () => clearInterval(interval);
  }, []);

  return (
    <CamerasContext.Provider value={{ kids, cameras, error, loaded, refresh: load }}>
      {children}
    </CamerasContext.Provider>
  );
}

export function useCameras() {
  return useContext(CamerasContext);
}
