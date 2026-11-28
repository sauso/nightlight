// The two real players, as a TV session uses them (#1237 phase 2, code review of PR #1243): every request they make must be one the
// server lets a TV session make (backend/src/middleware/auth.js tvAllowed). tvSession.test.jsx walks the whole app, but with the
// players stubbed, so it cannot see these.
//
// The allowed shapes are written out here, independently of the backend, from planning/tv-pairing-design.md §6.4:
//   POST   /live/<camera path>/whep        DELETE /live/<camera path>/whep/<id>        GET /hls/<camera path>-hls/<one file>
//   and the one lookup the WebRTC player makes first, GET /api/about (the STUN list), which the same table allows.
//
// REAL: TvMonitor with the real WhepPlayer (a stubbed RTCPeerConnection and a stubbed fetch, as whepPlayer.test.jsx does: jsdom has
// neither), and the real HlsPlayer (hls.js stubbed to record the address it is given).
// NOT TESTED: the HLS player's own segment and playlist requests (made by hls.js, which is stubbed: only the address handed to
// it is checked), a real WebRTC session, and the server's verdict.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { renderAsCaregiver } from './helpers/render.jsx';
import TvMonitor from '../src/pages/TvMonitor.jsx';
import HlsPlayer from '../src/components/HlsPlayer.jsx';
import { setToken } from '../src/lib/api.js';
import { resetIceServersCache } from '../src/lib/iceServers.js';

const h = vi.hoisted(() => ({ hlsSources: [] }));
vi.mock('hls.js', () => {
  class FakeHls {
    static Events = { MANIFEST_PARSED: 'manifest', ERROR: 'error' };
    static isSupported() { return true; }
    loadSource(url) { h.hlsSources.push(url); }
    attachMedia() {}
    on() {}
    destroy() {}
  }
  return { default: FakeHls };
});

// A camera path as this app really names them (lib/mediamtx.js toPathName: `cam_<id>`, lower case).
const CAMERA_PATH = 'cam_0a1b2c3d-4e5f-6a7b-8c9d-0e1f2a3b4c5d';

const TV_ALLOWED = [
  ['POST', /^\/live\/[a-z0-9_-]+\/whep$/],
  ['DELETE', /^\/live\/[a-z0-9_-]+\/whep\/[^/]+$/],
  ['GET', /^\/hls\/[a-z0-9_-]+-hls\/[A-Za-z0-9_.-]+$/],
  ['GET', /^\/api\/about$/],
];
const allowed = (method, url) => {
  const path = String(url).split('?')[0];
  return TV_ALLOWED.some(([m, pattern]) => m === method && pattern.test(path));
};

let peers;
let fetchMock;
class FakePeerConnection {
  constructor() { this.connectionState = 'new'; this.remoteDescription = null; peers.push(this); }
  addTransceiver() {}
  async createOffer() { return { type: 'offer', sdp: 'v=0 offer' }; }
  async setLocalDescription() {}
  async setRemoteDescription(desc) { this.remoteDescription = desc; }
  close() { this.connectionState = 'closed'; }
}
const headers = (location) => ({ get: (name) => (name.toLowerCase() === 'location' ? location : null) });

beforeEach(() => {
  peers = [];
  h.hlsSources.length = 0;
  fetchMock = vi.fn(async (url, init = {}) => {
    if (init.method === 'GET' && url === '/api/about') {
      return { ok: true, status: 200, headers: headers(null), text: async () => JSON.stringify({ stunServers: [] }) };
    }
    if (init.method === 'POST') {
      return { ok: true, status: 201, headers: headers(`/live/${CAMERA_PATH}/whep/session-1`), text: async () => 'v=0 answer' };
    }
    return { ok: true, status: 200, headers: headers(null), text: async () => '' };
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('RTCPeerConnection', FakePeerConnection);
  setToken('tv-session-token');
  resetIceServersCache();
});
afterEach(() => {
  vi.unstubAllGlobals();
  setToken(null);
});

describe('★ the players only ask for what a TV session may have', () => {
  test('the WebRTC player: a POST to its camera\'s WHEP path, then the DELETE of that session, and nothing else', async () => {
    const view = renderAsCaregiver(<TvMonitor />, {
      cameras: [{ id: 'c1', name: 'Nursery', mediamtx_path: CAMERA_PATH, status: { ready: true }, statusLevel: 'live' }],
    });
    await waitFor(() => expect(peers[0]?.remoteDescription).toBeTruthy());
    view.unmount();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    const requests = fetchMock.mock.calls.map(([url, init = {}]) => [init.method, url]);
    // Both halves of the session were made (a test that saw only the POST would say nothing about the DELETE's address).
    expect(requests).toContainEqual(['POST', `/live/${CAMERA_PATH}/whep`]);
    expect(requests).toContainEqual(['DELETE', `/live/${CAMERA_PATH}/whep/session-1`]);
    for (const [method, url] of requests) expect(allowed(method, url), `${method} ${url} is refused to a TV session`).toBe(true);
  });

  test('the HLS player is handed a playlist address inside /hls/<camera path>-hls/ and nothing else', async () => {
    // The path TvMonitor passes for its compat mode: the sibling AAC path (`<path>-hls`).
    render(<HlsPlayer mediamtxPath={`${CAMERA_PATH}-hls`} active muted />);
    await waitFor(() => expect(h.hlsSources.length).toBe(1));
    const url = h.hlsSources[0];
    expect(allowed('GET', url), `GET ${url} is refused to a TV session`).toBe(true);
    expect(url.startsWith(`/hls/${CAMERA_PATH}-hls/`)).toBe(true);
  });

  test('control: the matcher itself refuses what a TV must not reach (so the checks above can fail)', () => {
    expect(allowed('GET', '/api/children')).toBe(false);
    expect(allowed('GET', '/api/push/status')).toBe(false);
    expect(allowed('POST', '/live/cam_x/whep/extra/deeper')).toBe(false);
    expect(allowed('GET', `/hls/${CAMERA_PATH}/index.m3u8`)).toBe(false); // the plain path, not the -hls sibling
  });
});
