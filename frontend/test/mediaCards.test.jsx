// The shared media chrome — Modal, MediaPlayerModal, ClipPlayerModal — plus RecordingsCard and
// ClipDatePicker. All were at 0–54%.
//
// What matters here:
//   1. MediaPlayerModal IS SHARED by the alert clip player, the recordings card and the nightly
//      timelapse, on purpose, so all three look and behave identically. That makes every one of its
//      branches a THREE-PLACE bug when it is wrong.
//   2. THE DOWNLOAD PATH FORKS ON THE SHELL. In the Android/iOS WebView a browser-style `<a download>`
//      silently does NOTHING, so the native path fetches the bytes and hands them to a plugin. "Silently
//      does nothing" is exactly the failure a test has to pin, because it looks fine in a browser.
//   3. FILENAMES ARE SANITISED. A camera called "Child B's Room / cot" would otherwise produce a path,
//      not a filename.
//   4. DELETING A CLIP DELETES THE VIDEO, NOT THE ALERT — and deleting a RECORDING is permanent,
//      because recordings have no automatic retention. The two confirmations say different things
//      for that reason, and swapping them would be a quietly serious mistake. Both deletes are
//      admin-only since #538/#552: a caregiver gets no delete control, and a 403 shows the server's
//      reason rather than "try again".
//   5. ClipDatePicker only enables days that HAVE clips, and its month arrows stop at the data.
import { describe, test, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor, within, render, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderAsAdmin, renderAsCaregiver } from './helpers/render.jsx';
import { nameStartsWithPrinted, accessibleName } from './helpers/accessibleName.js';
import Modal from '../src/components/Modal.jsx';
import MediaPlayerModal from '../src/components/MediaPlayerModal.jsx';
import ClipPlayerModal from '../src/components/ClipPlayerModal.jsx';
import RecordingsCard from '../src/components/RecordingsCard.jsx';
import ClipDatePicker from '../src/components/ClipDatePicker.jsx';
import { api } from '../src/lib/api.js';
import * as nativeBridge from '../src/lib/nativeBridge.js';

afterEach(() => vi.restoreAllMocks());

// --- Modal --------------------------------------------------------------------------------------

describe('Modal', () => {
  test('announces itself as a dialog labelled by its visible heading', () => {
    render(<Modal title="Remove camera" onClose={() => {}}><p>body</p></Modal>);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    // aria-labelledby points at the heading already on screen rather than duplicating the text,
    // which is what stops the announced name drifting away from the visible one.
    expect(dialog).toHaveAccessibleName('Remove camera');
  });

  test('clicking the backdrop closes, clicking the card does NOT', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { container } = render(<Modal title="T" onClose={onClose}><p>body</p></Modal>);
    await user.click(screen.getByText('body'));
    expect(onClose).not.toHaveBeenCalled(); // the card stops propagation
    await user.click(container.querySelector('.modal-overlay'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('the ✕ button closes', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Modal title="T" onClose={onClose}><p>body</p></Modal>);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('placement and wide are classes, not inline styles', () => {
    const { container, unmount } = render(<Modal title="T" placement="top" onClose={() => {}} />);
    expect(container.querySelector('.modal-overlay')).toHaveClass('modal-overlay--top');
    expect(container.querySelector('.modal-overlay')).not.toHaveClass('modal-overlay--wide');
    unmount();
    // ⚠️ These MUST stay classes: a media query cannot reach an inline style, and inline styles beat
    // stylesheet rules — so a desktop rule expressed inline would silently lose.
    const w = render(<Modal title="T" wide onClose={() => {}} />);
    expect(w.container.querySelector('.modal-overlay')).toHaveClass('modal-overlay--wide');
  });

  test('a headerAction is rendered beside the close button', () => {
    render(<Modal title="T" onClose={() => {}} headerAction={<button>Delete</button>} />);
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  describe('the on-screen keyboard', () => {
    let listeners;
    beforeEach(() => {
      listeners = {};
      window.visualViewport = {
        height: 500,
        offsetTop: 0,
        addEventListener: (e, fn) => { listeners[e] = fn; },
        removeEventListener: (e) => { delete listeners[e]; },
      };
    });
    afterEach(() => { delete window.visualViewport; });

    test('sizes the overlay to the visual viewport, and follows it when the keyboard opens', () => {
      const { container } = render(<Modal title="T" onClose={() => {}} />);
      const overlay = container.querySelector('.modal-overlay');
      expect(overlay.style.height).toBe('500px');

      window.visualViewport.height = 260;
      window.visualViewport.offsetTop = 40;
      listeners.resize();
      // ⚠️ Without this the focused field on a tall form disappears under the keyboard — the field
      // the user is typing into is the one they cannot see.
      expect(overlay.style.height).toBe('260px');
      expect(overlay.style.top).toBe('40px');
    });

    test('detaches its listeners on unmount', () => {
      const { unmount } = render(<Modal title="T" onClose={() => {}} />);
      expect(Object.keys(listeners).sort()).toEqual(['resize', 'scroll']);
      unmount();
      expect(Object.keys(listeners)).toHaveLength(0);
    });
  });
});

// --- MediaPlayerModal ---------------------------------------------------------------------------

describe('MediaPlayerModal', () => {
  const base = {
    title: 'Child B Room · Motion',
    videoPath: '/cameras/alerts/ev-1/clip',
    posterPath: '/cameras/alerts/ev-1/snapshot',
    filename: 'Child B Room-ev-1.mp4',
    meta: '2 Sep, 10:00 · 12s',
    onClose: () => {},
  };

  beforeEach(() => {
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}?token=abc`);
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(false);
  });

  test('resolves both media paths through api.url so the media token is attached', () => {
    const { container } = render(<MediaPlayerModal {...base} />);
    const video = container.querySelector('video');
    // ⚠️ A bare <video>/<img> cannot send an Authorization header, which is why these go through
    // api.url() and pick up a short-lived token in the query string instead.
    expect(video).toHaveAttribute('src', 'http://host/cameras/alerts/ev-1/clip?token=abc');
    expect(video).toHaveAttribute('poster', 'http://host/cameras/alerts/ev-1/snapshot?token=abc');
    expect(screen.getByText('2 Sep, 10:00 · 12s')).toBeInTheDocument();
  });

  test('omits the poster attribute entirely when there is no snapshot', () => {
    const { container } = render(<MediaPlayerModal {...base} posterPath={null} />);
    expect(container.querySelector('video')).not.toHaveAttribute('poster');
  });

  test('omits the meta line when there is nothing to say', () => {
    const { container } = render(<MediaPlayerModal {...base} meta={null} />);
    expect(container.querySelector('.clip-player__meta')).toBeNull();
  });

  test('a footer REPLACES the download button rather than sitting beside it', () => {
    render(<MediaPlayerModal {...base} footer={<div>confirm delete</div>} />);
    expect(screen.getByText('confirm delete')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument();
  });

  test('in a browser it downloads with a plain anchor', async () => {
    const user = userEvent.setup();
    const clicks = [];
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      const el = realCreate(tag);
      if (tag === 'a') el.click = () => clicks.push({ href: el.href, download: el.download });
      return el;
    });
    render(<MediaPlayerModal {...base} />);
    await user.click(screen.getByRole('button', { name: 'Download' }));
    expect(clicks).toHaveLength(1);
    expect(clicks[0].href).toContain('/cameras/alerts/ev-1/clip');
  });

  test('the filename is sanitised to something a filesystem will accept', async () => {
    const user = userEvent.setup();
    const clicks = [];
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      const el = realCreate(tag);
      if (tag === 'a') el.click = () => clicks.push(el.download);
      return el;
    });
    render(<MediaPlayerModal {...base} filename="Child B's Room / cot: 2am.mp4" />);
    await user.click(screen.getByRole('button', { name: 'Download' }));
    // Slashes make it a path, colons are illegal on Windows, and apostrophes break shell quoting.
    expect(clicks[0]).toBe('Child_B_s_Room_cot_2am.mp4');
    expect(clicks[0]).not.toMatch(/[/:'\s]/);
  });

  test('falls back to a default name when the caller supplies none', async () => {
    const user = userEvent.setup();
    const clicks = [];
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      const el = realCreate(tag);
      if (tag === 'a') el.click = () => clicks.push(el.download);
      return el;
    });
    render(<MediaPlayerModal {...base} filename={undefined} />);
    await user.click(screen.getByRole('button', { name: 'Download' }));
    expect(clicks[0]).toBe('video.mp4');
  });

  describe('in the native shell', () => {
    beforeEach(() => {
      vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(true);
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });
    afterEach(() => vi.useRealTimers());

    test('fetches the bytes and hands them to the native downloader', async () => {
      const user = userEvent.setup();
      const blob = new Blob(['x'], { type: 'video/mp4' });
      global.fetch = vi.fn().mockResolvedValue({ ok: true, blob: () => Promise.resolve(blob) });
      const save = vi.spyOn(nativeBridge, 'saveBlobToDownloads').mockResolvedValue(true);

      render(<MediaPlayerModal {...base} />);
      await user.click(screen.getByRole('button', { name: 'Download' }));
      // ⚠️ THE REASON THIS FORK EXISTS: in a WebView `<a download>` silently does nothing at all —
      // no error, no file. It looks perfect in a browser and is completely broken in the app.
      await waitFor(() => expect(save).toHaveBeenCalledWith('Child_B_Room-ev-1.mp4', blob, 'video/mp4', 'Save or share clip')); // the share-sheet title, from the word files (phase 8a)
      expect(await screen.findByRole('button', { name: 'Saved to Downloads ✓' })).toBeInTheDocument();
    });

    test('reports a refusal, and an HTTP failure, as a retryable error', async () => {
      const user = userEvent.setup();
      global.fetch = vi.fn().mockResolvedValue({ ok: true, blob: () => Promise.resolve(new Blob()) });
      vi.spyOn(nativeBridge, 'saveBlobToDownloads').mockResolvedValue(false);
      const { unmount } = render(<MediaPlayerModal {...base} />);
      await user.click(screen.getByRole('button', { name: 'Download' }));
      expect(await screen.findByRole('button', { name: 'Couldn’t save — try again' })).toBeInTheDocument();
      unmount();

      global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404 });
      render(<MediaPlayerModal {...base} />);
      await user.click(screen.getByRole('button', { name: 'Download' }));
      expect(await screen.findByRole('button', { name: 'Couldn’t save — try again' })).toBeInTheDocument();
    });

    test('the button returns to Download after three seconds', async () => {
      const user = userEvent.setup();
      global.fetch = vi.fn().mockResolvedValue({ ok: true, blob: () => Promise.resolve(new Blob()) });
      vi.spyOn(nativeBridge, 'saveBlobToDownloads').mockResolvedValue(true);
      render(<MediaPlayerModal {...base} />);
      await user.click(screen.getByRole('button', { name: 'Download' }));
      await screen.findByRole('button', { name: 'Saved to Downloads ✓' });
      await vi.advanceTimersByTimeAsync(3000);
      expect(await screen.findByRole('button', { name: 'Download' })).toBeInTheDocument();
    });
  });
});

// --- ClipPlayerModal ----------------------------------------------------------------------------

describe('ClipPlayerModal', () => {
  const EV = {
    id: 'ev-1',
    camera_name: 'Child B Room',
    type: 'motion',
    snapshot: 1,
    created_at: '2026-09-02 10:00:00',
    clip_duration_s: 12,
  };

  beforeEach(() => {
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(false);
    vi.spyOn(api, 'del').mockResolvedValue({});
  });

  test('titles itself with the camera and a friendly event type', () => {
    render(<ClipPlayerModal ev={EV} onClose={() => {}} />);
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Child B Room · Motion');
  });

  test('an unknown event type falls back to the raw value rather than blank', () => {
    render(<ClipPlayerModal ev={{ ...EV, type: 'doorbell' }} onClose={() => {}} />);
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Child B Room · doorbell');
  });

  test('the delete action appears ONLY when the caller passes onDeleted', () => {
    const { unmount } = render(<ClipPlayerModal ev={EV} onClose={() => {}} />);
    // ⚠️ Read-only contexts (the sleep timeline) show clips that belong to the alert feed; a delete
    // button there tears data out from under a different screen.
    expect(screen.queryByRole('button', { name: 'Delete clip' })).not.toBeInTheDocument();
    unmount();
    render(<ClipPlayerModal ev={EV} onClose={() => {}} onDeleted={() => {}} />);
    expect(screen.getByRole('button', { name: 'Delete clip' })).toBeInTheDocument();
  });

  test('deleting confirms IN-APP, says the alert survives, and calls the clip-only route', async () => {
    const user = userEvent.setup();
    const onDeleted = vi.fn();
    const onClose = vi.fn();
    render(<ClipPlayerModal ev={EV} onClose={onClose} onDeleted={onDeleted} />);

    await user.click(screen.getByRole('button', { name: 'Delete clip' }));
    // The wording is the contract: this removes the video only. A confirmation that implied the
    // alert went too would be a lie about what the button does.
    expect(screen.getByText('Delete this clip? The alert stays.')).toBeInTheDocument();
    expect(api.del).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(api.del).toHaveBeenCalledWith('/cameras/alerts/ev-1/clip'));
    // waitFor: the callbacks run when the DELETE resolves, which is after it was called (#570).
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
  });

  test('cancelling the delete returns to the player without a request', async () => {
    const user = userEvent.setup();
    render(<ClipPlayerModal ev={EV} onClose={() => {}} onDeleted={() => {}} />);
    await user.click(screen.getByRole('button', { name: 'Delete clip' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(api.del).not.toHaveBeenCalled();
  });

  test('a failed delete keeps the confirmation open with a retry', async () => {
    const user = userEvent.setup();
    api.del.mockRejectedValue(new Error('gone'));
    const onDeleted = vi.fn();
    render(<ClipPlayerModal ev={EV} onClose={() => {}} onDeleted={onDeleted} />);
    await user.click(screen.getByRole('button', { name: 'Delete clip' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Couldn’t delete — try again.')).toBeInTheDocument();
    // The caller must NOT be told to refresh — nothing was deleted.
    expect(onDeleted).not.toHaveBeenCalled();
  });

  test('★ a 403 shows the SERVER\'S reason, not "try again" (#538)', async () => {
    // Deleting a clip is admin-only. A page that still offers the button (an admin since demoted, or the
    // read-only demo) gets a 403 whose message says why; "try again" would be untrue, since retrying
    // cannot succeed. lib/api.js puts the server's `error` on err.message and the code on err.status.
    const user = userEvent.setup();
    api.del.mockRejectedValue(Object.assign(new Error('Admin access required'), { status: 403 }));
    const onDeleted = vi.fn();
    render(<ClipPlayerModal ev={EV} onClose={() => {}} onDeleted={onDeleted} />);
    await user.click(screen.getByRole('button', { name: 'Delete clip' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Admin access required')).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t delete — try again.')).not.toBeInTheDocument();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  test('a clip with no duration and no snapshot still renders', () => {
    const { container } = render(
      <ClipPlayerModal ev={{ ...EV, snapshot: null, clip_duration_s: null }} onClose={() => {}} />
    );
    expect(container.querySelector('video')).not.toHaveAttribute('poster');
    expect(screen.queryByText(/· 12s/)).not.toBeInTheDocument();
  });
});

// --- RecordingsCard -----------------------------------------------------------------------------
// Drawn like the Recent alerts card (owner, 2026-11-15): a titled card, one button row per recording, the newest three shown and a
// "See all recordings" row for the rest. It reuses AlertList's classes, so these tests look for those.

describe('RecordingsCard', () => {
  const ROWS = [
    { id: 'r-1', camera_name: 'Child B Room', started_at: '2026-09-02 10:00:00', duration_s: 30 },
    { id: 'r-2', camera_name: null, started_at: '2026-09-01 20:15:00', duration_s: null },
  ];
  // Five ready recordings, newest first as the server answers, for the "newest three, then the rest" tests.
  const FIVE = [
    { id: 'r-a', camera_name: 'Cam A', started_at: '2026-09-02 10:00:00', duration_s: 30 },
    { id: 'r-b', camera_name: 'Cam B', started_at: '2026-09-02 09:00:00', duration_s: 20 },
    { id: 'r-c', camera_name: 'Cam C', started_at: '2026-09-01 20:15:00', duration_s: 10 },
    { id: 'r-d', camera_name: 'Cam D', started_at: '2026-08-31 20:15:00', duration_s: 10 },
    { id: 'r-e', camera_name: 'Cam E', started_at: '2026-08-30 20:15:00', duration_s: 10 },
  ];
  const rowsOf = (container) => [...container.querySelectorAll('.alert-item--btn')];
  const PAGE = Array.from({ length: 50 }, (_, n) => ({
    // Numeric ids, like the real rows: the cursor URL asserted below must be one the route would accept (before_id is a decimal).
    id: 50 - n, status: 'ready', camera_name: `Camera ${50 - n}`,
    started_at: '2026-09-02 10:00:00', created_at: '2026-09-02 10:00:00',
  }));
  const OLDER_URL = '/recordings/child/kid-1?before_created_at=2026-09-02%2010%3A00%3A00&before_id=1';

  beforeEach(() => {
    vi.spyOn(api, 'url').mockImplementation((p) => `http://host${p}`);
    vi.spyOn(nativeBridge, 'isNativeApp').mockReturnValue(false);
    vi.spyOn(api, 'del').mockResolvedValue({});
    // Only Date is faked (timers stay real so waitFor and userEvent work). A row shows the time alone for TODAY and the day for an
    // earlier one, so "now" is pinned a day after the fixtures below; without it they would change shape as the real clock moves.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-03T00:00:00Z'));
  });
  afterEach(() => { vi.useRealTimers(); });

  test('renders NOTHING at all until a recording exists', async () => {
    vi.spyOn(api, 'get').mockResolvedValue([]);
    const { container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/recordings/child/kid-1'));
    // An empty "Recordings" card on every child page for everyone who has never pressed Record is
    // clutter that has to be explained; absent is the right answer.
    expect(container.querySelector('.card')).toBeNull();
  });

  test('a failed or malformed load stays silent rather than showing a broken card', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ not: 'an array' });
    const { container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(container.querySelector('.card')).toBeNull();
  });

  // ★ The point of the change: the recordings are on screen at once, in the same card as the alerts, not behind a row to open.
  // (Since #1112 a first page is at most 50 rows and older ones load on request; this fixture is a short page, so all of it shows.)
  test('★ it is an alerts-style card: a titled list with every recording visible at once, newest first', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ROWS);
    const { container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    const card = container.querySelector('.alert-list');
    expect(card).not.toBeNull();
    expect(card.querySelector('.alert-list__title')).toHaveTextContent('Recordings');
    // The title text is a leaf <span>, as in the alerts card, so the docs-screenshot run can find it by its text.
    expect([...card.querySelectorAll('.alert-list__title span')].some((s) => s.children.length === 0 && s.textContent === 'Recordings')).toBe(true);
    // Newest first, in the order the server sent them; the older one has no camera name.
    expect(rowsOf(container).map((r) => r.querySelector('.alert-item__nametext').textContent)).toEqual(['Child B Room', 'Camera']);
    // The old disclosure row and thumbnail strip are gone.
    expect(container.querySelector('.recordings-row')).toBeNull();
    expect(container.querySelector('.rec-strip')).toBeNull();
    // Nothing to expand with two recordings, so no button for it.
    expect(screen.queryByRole('button', { name: 'See all recordings' })).not.toBeInTheDocument();
  });

  test('a row has the thumbnail with a play badge, the camera, the time and the duration, and a chevron', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ROWS);
    const { container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    const row = rowsOf(container)[0];
    expect(row.querySelector('img.alert-item__thumb')).toHaveAttribute('src', 'http://host/recordings/r-1/thumb');
    expect(row.querySelector('.alert-item__play')).not.toBeNull();
    expect(row.querySelector('.alert-item__chev')).not.toBeNull();
    // An earlier day than "now" carries its day, as the alerts do; the duration follows the time.
    expect(row.querySelector('.alert-item__meta').textContent).toMatch(/^Wed, 2 Sept, \d{1,2}:\d{2} [ap]m( [A-Z+\-0-9]+)? · 30s$/);
    // ...and the one with no duration prints none (no dangling separator).
    expect(rowsOf(container)[1].querySelector('.alert-item__meta').textContent).toMatch(/^[A-Z][a-z]{2}, \d{1,2} Sept, \d{1,2}:\d{2} [ap]m( [A-Z+\-0-9]+)?$/);
    // The tooltip keeps the full home-time date.
    expect(row.getAttribute('title')).toContain('Wed, 2 Sept');
  });

  test('★ the accessible name starts with the printed camera name and carries the time and duration', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ROWS);
    const { container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    const row = rowsOf(container)[0];
    expect(row).toHaveAccessibleName(/^Child B Room, Wed, 2 Sept, \d{1,2}:\d{2} [ap]m( [A-Z+\-0-9]+)? · 30s$/);
    // ★ Label in name (WCAG 2.5.3): the name opens with the first printed line, so a voice-control user saying what they see
    // ("Child B Room") matches it. A name that opened with a verb ("Play recording from ...") would fail this.
    expect(nameStartsWithPrinted(row, row.querySelector('.alert-item__nametext').textContent)).toBe(true);
    expect(accessibleName(row)).toContain(row.querySelector('.alert-item__meta').textContent);
  });

  test('a recording from today shows the time alone, an earlier day carries its day', async () => {
    vi.spyOn(api, 'get').mockResolvedValue([
      { id: 'r-today', camera_name: 'Cam', started_at: '2026-09-03 00:00:00', duration_s: 5 },
      { id: 'r-old', camera_name: 'Cam', started_at: '2026-09-02 23:00:00', duration_s: 5 },
    ]);
    const { container } = renderAsAdmin(<RecordingsCard childId="kid-1" />, { settings: { timezone: 'UTC' } });
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    const [today, old] = rowsOf(container).map((r) => r.querySelector('.alert-item__time').textContent);
    expect(today).toMatch(/^12:00 am/);
    expect(today).not.toMatch(/Thu/);
    expect(old).toMatch(/^Wed, 2 Sept, 11:00 pm/);
  });

  // ★ The Recent alerts card's rule: only the newest THREE, then a button for the rest.
  test('★ shows the newest three; "See all recordings" shows the rest and "Show fewer" folds back', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(FIVE);
    const { container, user } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(3));
    expect(rowsOf(container).map((r) => r.querySelector('.alert-item__nametext').textContent)).toEqual(['Cam A', 'Cam B', 'Cam C']);

    const more = screen.getByRole('button', { name: 'See all recordings' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(rowsOf(container)).toHaveLength(5);
    expect(rowsOf(container).map((r) => r.querySelector('.alert-item__nametext').textContent)).toEqual(['Cam A', 'Cam B', 'Cam C', 'Cam D', 'Cam E']);
    const fewer = screen.getByRole('button', { name: 'Show fewer' });
    expect(fewer).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('button', { name: 'See all recordings' })).not.toBeInTheDocument();

    await user.click(fewer);
    expect(rowsOf(container)).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'See all recordings' })).toBeInTheDocument();
    // Nothing new is requested to expand: the one list is the whole answer.
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  test('exactly three recordings are all shown and there is no button to expand', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(FIVE.slice(0, 3));
    const { container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(3));
    expect(container.querySelector('.alert-list__more')).toBeNull();
  });

  test('a full page exposes the last-row cursor and appends older rows only once', async () => {
    const get = vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(path === OLDER_URL
      ? [PAGE[49], { ...PAGE[49], id: 900, camera_name: 'Older camera' }, { ...PAGE[49], id: 900 }] : PAGE));
    const { user, container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(3));
    await user.click(screen.getByRole('button', { name: 'See all recordings' }));
    expect(rowsOf(container)).toHaveLength(50);
    await user.click(screen.getByRole('button', { name: 'Show older recordings' }));
    await waitFor(() => expect(rowsOf(container)).toHaveLength(51));
    expect(get).toHaveBeenCalledWith(OLDER_URL);
    expect(screen.queryByRole('button', { name: 'Show older recordings' })).not.toBeInTheDocument();
    expect(rowsOf(container).at(-1)).toHaveTextContent('Older camera');
  });

  test('a short first page has no older-page button', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(FIVE);
    const { user, container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(3));
    await user.click(screen.getByRole('button', { name: 'See all recordings' }));
    expect(screen.queryByRole('button', { name: 'Show older recordings' })).not.toBeInTheDocument();
  });

  test('a failed older page keeps loaded rows and offers retry', async () => {
    vi.spyOn(api, 'get').mockImplementation((path) => path === OLDER_URL ? Promise.reject(new Error('offline')) : Promise.resolve(PAGE));
    const { user, container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(3));
    await user.click(screen.getByRole('button', { name: 'See all recordings' }));
    await user.click(screen.getByRole('button', { name: 'Show older recordings' }));
    expect(await screen.findByText('Couldn’t load older recordings — try again.')).toBeInTheDocument();
    expect(rowsOf(container)).toHaveLength(50);
    expect(screen.getByRole('button', { name: 'Show older recordings' })).toBeEnabled();
  });

  test('deleting after paging removes locally without refetching page one', async () => {
    const get = vi.spyOn(api, 'get').mockImplementation((path) => Promise.resolve(path === OLDER_URL
      ? [{ ...PAGE[49], id: 900, camera_name: 'Older camera' }] : PAGE));
    const { user, container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(3));
    await user.click(screen.getByRole('button', { name: 'See all recordings' }));
    await user.click(screen.getByRole('button', { name: 'Show older recordings' }));
    await waitFor(() => expect(rowsOf(container)).toHaveLength(51));
    await user.click(rowsOf(container).at(-1));
    await user.click(await screen.findByRole('button', { name: 'Delete recording' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(rowsOf(container)).toHaveLength(50));
    expect(api.del).toHaveBeenCalledWith('/recordings/900');
    expect(get).toHaveBeenCalledTimes(2);
  });

  test('the card and older-page control survive deleting down to three and zero rows', async () => {
    const failedPage = PAGE.map((row) => ({ ...row, status: 'failed' }));
    const get = vi.spyOn(api, 'get').mockResolvedValue(failedPage);
    const { user, container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(3));
    await user.click(screen.getByRole('button', { name: 'See all recordings' }));
    for (let remaining = 50; remaining > 0; remaining--) {
      fireEvent.click(rowsOf(container)[0]);
      fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
      await waitFor(() => expect(rowsOf(container)).toHaveLength(remaining - 1));
      if (remaining === 4) expect(screen.getByRole('button', { name: 'Show older recordings' })).toBeInTheDocument();
    }
    expect(container.querySelector('.card')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Show older recordings' })).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(1);
  }, 30000);

  test('a late older page is dropped after refresh, and a second click cannot start a second request', async () => {
    let resolveOlder;
    const older = new Promise((resolve) => { resolveOlder = resolve; });
    let firstLoads = 0;
    const get = vi.spyOn(api, 'get').mockImplementation((path) => {
      if (path === OLDER_URL) return older;
      firstLoads++;
      return Promise.resolve(firstLoads === 1 ? PAGE : FIVE);
    });
    const { user, container, rerenderWith } = renderAsAdmin(<RecordingsCard childId="kid-1" refreshNonce={0} />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(3));
    await user.click(screen.getByRole('button', { name: 'See all recordings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show older recordings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Loading older recordings…' }));
    expect(get).toHaveBeenCalledTimes(2);
    rerenderWith({ ui: <RecordingsCard childId="kid-1" refreshNonce={1} /> });
    await waitFor(() => expect(rowsOf(container)).toHaveLength(3));
    resolveOlder([{ ...PAGE[49], id: 'stale', camera_name: 'Stale camera' }]);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
    await Promise.resolve();
    await user.click(screen.getByRole('button', { name: 'See all recordings' }));
    expect(rowsOf(container)).toHaveLength(5);
    expect(container.textContent).not.toContain('Stale camera');
    expect(screen.queryByRole('button', { name: 'Show older recordings' })).not.toBeInTheDocument();
  });

  test('a late older page is dropped after the child changes or the card unmounts', async () => {
    const pending = [];
    vi.spyOn(api, 'get').mockImplementation((path) => path.includes('?before_created_at=')
      ? new Promise((resolve) => pending.push(resolve))
      : Promise.resolve(path.endsWith('/kid-1') ? PAGE : FIVE));
    const { user, container, rerenderWith, unmount } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(3));
    await user.click(screen.getByRole('button', { name: 'See all recordings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show older recordings' }));
    rerenderWith({ ui: <RecordingsCard childId="kid-2" /> });
    await waitFor(() => expect(rowsOf(container)).toHaveLength(3));
    pending.shift()([{ ...PAGE[49], id: 'stale', camera_name: 'Stale camera' }]);
    await Promise.resolve();
    await user.click(screen.getByRole('button', { name: 'See all recordings' }));
    expect(rowsOf(container)).toHaveLength(5);
    expect(container.textContent).not.toContain('Stale camera');
    rerenderWith({ ui: <RecordingsCard childId="kid-1" /> });
    await waitFor(() => expect(rowsOf(container)).toHaveLength(3));
    await user.click(screen.getByRole('button', { name: 'See all recordings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show older recordings' }));
    unmount();
    pending.shift()([{ ...PAGE[49], id: 'stale', camera_name: 'Stale camera' }]);
    await Promise.resolve();
  });

  test('the zone is shown on the time for a viewer in another zone, and not for one at home', async () => {
    // The suite's device zone is Pacific/Auckland (vite.config.js), so a Melbourne home zone is "away" and an Auckland one is "at home".
    vi.spyOn(api, 'get').mockResolvedValue(ROWS);
    const away = renderAsAdmin(<RecordingsCard childId="kid-1" />, { settings: { timezone: 'Australia/Melbourne' } });
    await waitFor(() => expect(rowsOf(away.container)).toHaveLength(2));
    const awayTime = rowsOf(away.container)[0].querySelector('.alert-item__time').textContent;
    expect(awayTime).toMatch(/^Wed, 2 Sept, \d{1,2}:\d{2} [ap]m [A-Z+\-0-9]{3,}$/);
    away.unmount();

    const home = renderAsAdmin(<RecordingsCard childId="kid-1" />, { settings: { timezone: 'Pacific/Auckland' } });
    await waitFor(() => expect(rowsOf(home.container)).toHaveLength(2));
    expect(rowsOf(home.container)[0].querySelector('.alert-item__time').textContent).toMatch(/^Wed, 2 Sept, \d{1,2}:\d{2} [ap]m$/);
    home.unmount();
  });

  // --- failed recordings (issue #276) ---
  // The API now returns 'failed' rows as well as 'ready' ones. Before this, a recording that could not
  // be saved was filtered out server-side and the user saw NOTHING — no error, no entry, no way to tell
  // it apart from the app having ignored the Record press. These cases pin the two halves: it is shown,
  // and it is shown as un-playable.
  const FAILED_ROWS = [
    { id: 'r-ok', status: 'ready', camera_name: 'Child B Room', started_at: '2026-09-02 10:00:00', duration_s: 30 },
    { id: 'r-bad', status: 'failed', camera_name: 'Child A Room', started_at: '2026-09-02 09:00:00', duration_s: 12 },
  ];
  const failedRow = (container) => rowsOf(container).find((r) => r.querySelector('.alert-item__thumb--failed'));

  test('a FAILED recording appears in the list instead of vanishing, and says so', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(FAILED_ROWS);
    const { container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    const failed = failedRow(container);
    expect(failed).toBeTruthy();
    // The problem is the first line; the camera moves to the second line, beside the time.
    expect(failed.querySelector('.alert-item__nametext').textContent).toBe('Couldn’t be saved');
    expect(failed.querySelector('.alert-item__meta').textContent).toMatch(/^Child A Room · Wed, 2 Sept, \d{1,2}:\d{2} [ap]m/);
    // It keeps its place in the order the server sent (it is not moved to the top or the bottom).
    expect(rowsOf(container).indexOf(failed)).toBe(1);
    // ★ Label in name (WCAG 2.5.3): the name opens with the printed "Couldn’t be saved" and still carries the camera and the time.
    expect(nameStartsWithPrinted(failed, 'Couldn’t be saved')).toBe(true);
    expect(accessibleName(failed)).toMatch(/^Couldn’t be saved, Child A Room · Wed, 2 Sept, \d{1,2}:\d{2} [ap]m/);
  });

  test('it never requests media it cannot have — no thumbnail, no play badge', async () => {
    // Not cosmetic. The server refuses to serve a non-ready row, so an <img> pointed at its thumb
    // renders a broken-image glyph, and a play badge invites a click that can only fail.
    vi.spyOn(api, 'get').mockResolvedValue(FAILED_ROWS);
    const { container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    const failed = failedRow(container);
    expect(failed.querySelector('img')).toBeNull();
    expect(failed.querySelector('.alert-item__play')).toBeNull();
    // ...while the ready one still has both, so this is not passing because the list is empty.
    const ok = rowsOf(container).find((r) => r !== failed);
    expect(ok.querySelector('img')).not.toBeNull();
    expect(ok.querySelector('.alert-item__play')).not.toBeNull();
    // Both rows are buttons with a chevron: a failed one opens the explanation.
    expect(failed.querySelector('.alert-item__chev')).not.toBeNull();
  });

  test('opening it explains what happened rather than launching a player', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(FAILED_ROWS);
    const { user, container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    await user.click(failedRow(container));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName('Recording couldn’t be saved');
    // The distinguishing assertion: MediaPlayerModal renders a <video>. This must not.
    expect(dialog.querySelector('video')).toBeNull();
    expect(dialog.textContent).toContain('Child A Room');
  });

  test('a failed recording can still be removed, so failures do not pile up forever', async () => {
    // Recordings have NO automatic retention, so anything that can appear on this card has to be
    // removable from it or it stays there for the life of the install.
    vi.spyOn(api, 'get').mockResolvedValue(FAILED_ROWS);
    const { user, container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    await user.click(failedRow(container));
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(api.del).toHaveBeenCalledWith('/recordings/r-bad'));
  });

  test('a failed row beyond the newest three is reachable through "See all recordings"', async () => {
    vi.spyOn(api, 'get').mockResolvedValue([
      ...FIVE.slice(0, 3),
      { id: 'r-bad', status: 'failed', camera_name: 'Cam F', started_at: '2026-08-29 09:00:00' },
    ]);
    const { user, container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(3));
    expect(failedRow(container)).toBeUndefined();
    await user.click(screen.getByRole('button', { name: 'See all recordings' }));
    expect(failedRow(container)).toBeTruthy();
  });

  test('reloads when the parent bumps the refresh nonce', async () => {
    // Answer by URL and by how many times the recordings list was asked for, not with queued values (#736): a
    // `mockResolvedValueOnce` queue is spent by WHICHEVER request comes first and in the order requests happen to be
    // made, which is what timed out in the 10 ms CI job (the third row never came, or a surplus request found the
    // queue empty). The first list has 2 rows; any later one has 3, so the third row can only come from a request made
    // AFTER the parent bumped the nonce, however many extra requests there are.
    let listRequests = 0;
    vi.spyOn(api, 'get').mockImplementation((url) => {
      if (!String(url).startsWith('/recordings/child/kid-1')) return Promise.resolve(ROWS);
      listRequests += 1;
      return Promise.resolve(listRequests === 1 ? ROWS : [...ROWS, { ...ROWS[0], id: 'r-3' }]);
    });
    const { rerenderWith, container } = renderAsAdmin(<RecordingsCard childId="kid-1" refreshNonce={0} />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    rerenderWith({ ui: <RecordingsCard childId="kid-1" refreshNonce={1} /> });
    // The tile's Record button finishes on a different screen, so the only way this card learns a
    // new recording exists is the parent nudging it.
    await waitFor(() => expect(rowsOf(container)).toHaveLength(3));
    expect(listRequests).toBeGreaterThanOrEqual(2);
  });

  test('opening a recording plays it, and a nameless camera does not render "null"', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ROWS);
    const { user, container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    await user.click(rowsOf(container)[1]);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.getAttribute('aria-labelledby')).toBeTruthy();
    expect(within(dialog).queryByText(/null/)).not.toBeInTheDocument();
    expect(dialog.textContent).toContain('Recording ·');
  });

  test('deleting a recording says it is PERMANENT — recordings have no retention', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ROWS);
    const { user, container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    await user.click(rowsOf(container)[0]);
    await user.click(await screen.findByRole('button', { name: 'Delete recording' }));

    // ⚠️ Deliberately DIFFERENT wording from the clip player's "the alert stays": alert clips are
    // pruned automatically, recordings are not, so deleting one here is the only way to reclaim the
    // space and there is nothing left behind.
    expect(screen.getByText('Delete this recording? This can’t be undone.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(api.del).toHaveBeenCalledWith('/recordings/r-1'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // #1112, Codex plan review 2026-11-16: local removal keeps any older pages already loaded.
    await waitFor(() => expect(rowsOf(container)).toHaveLength(1));
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  test('a failed delete keeps the player open with a retry', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ROWS);
    api.del.mockRejectedValue(new Error('busy'));
    const { user, container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    await user.click(rowsOf(container)[0]);
    await user.click(await screen.findByRole('button', { name: 'Delete recording' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Couldn’t delete — try again.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  test('an unparseable timestamp draws the row without a time rather than "Invalid Date" or a crash', async () => {
    vi.spyOn(api, 'get').mockResolvedValue([{ id: 'r-9', camera_name: 'Cam', started_at: 'not a date', duration_s: 7 }]);
    const { container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(1));
    const row = rowsOf(container)[0];
    expect(row.querySelector('.alert-item__nametext').textContent).toBe('Cam');
    expect(row.querySelector('time')).toBeNull();
    // The duration still prints, with no dangling separator in front of it.
    expect(row.querySelector('.alert-item__meta').textContent).toBe('7s');
    expect(container.textContent).not.toContain('Invalid Date');
  });

  // --- who can delete (#552; owner decision 2026-10-10) ---
  // Deleting a recording is admin-only on the server. A caregiver still watches and downloads; the
  // delete and Remove controls are simply not there for them, and a failed entry says who can clear it.

  test('★ a caregiver can play and download a recording but gets no delete action', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ROWS);
    const { user, container } = renderAsCaregiver(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    await user.click(rowsOf(container)[0]);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelector('video')).not.toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Delete recording' })).not.toBeInTheDocument();
    expect(api.del).not.toHaveBeenCalled();
  });

  test('★ a caregiver opening a failed entry is told an admin can remove it, with no Remove button', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(FAILED_ROWS);
    const { user, container } = renderAsCaregiver(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    await user.click(failedRow(container));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('An admin can remove it from this list.');
    expect(within(dialog).queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    // Still closable: the footer's own Close is there beside the ✕ (two buttons share the name).
    expect(within(dialog).getAllByRole('button', { name: 'Close' })).toHaveLength(2);
  });

  test('an admin opening a failed entry gets Remove and no "an admin can" line', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(FAILED_ROWS);
    const { user, container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    await user.click(failedRow(container));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).not.toContain('An admin can remove it');
    expect(within(dialog).getByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  test('★ a 403 on delete shows the server\'s reason instead of "try again"', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ROWS);
    api.del.mockRejectedValue(Object.assign(new Error('Admin access required'), { status: 403 }));
    const { user, container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    await user.click(rowsOf(container)[0]);
    await user.click(await screen.findByRole('button', { name: 'Delete recording' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Admin access required')).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t delete — try again.')).not.toBeInTheDocument();
  });

  test('a 403 removing a failed entry shows the server\'s reason too', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(FAILED_ROWS);
    api.del.mockRejectedValue(Object.assign(new Error('Admin access required'), { status: 403 }));
    const { user, container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    await user.click(failedRow(container));
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Admin access required')).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t remove it — try again.')).not.toBeInTheDocument();
  });

  test('any other failure removing a failed entry keeps its own retry wording', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(FAILED_ROWS);
    api.del.mockRejectedValue(Object.assign(new Error('Request failed (502)'), { status: 502 }));
    const { user, container } = renderAsAdmin(<RecordingsCard childId="kid-1" />);
    await waitFor(() => expect(rowsOf(container)).toHaveLength(2));
    await user.click(failedRow(container));
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Couldn’t remove it — try again.')).toBeInTheDocument();
  });
});

// --- ClipDatePicker -----------------------------------------------------------------------------

describe('ClipDatePicker', () => {
  const DAYS = new Set(['2026-08-30', '2026-09-01', '2026-09-02']);
  const labelFor = (k) => `on ${k}`;

  const setup = (selected = new Set(), over = {}) => {
    const onToggle = vi.fn();
    const onClear = vi.fn();
    const r = render(
      <ClipDatePicker
        selected={selected}
        onToggle={onToggle}
        onClear={onClear}
        availableDays={DAYS}
        labelFor={labelFor}
        {...over}
      />
    );
    return { ...r, onToggle, onClear, user: userEvent.setup() };
  };

  test('the trigger says All dates, the day itself, or a count', () => {
    const a = setup();
    expect(screen.getByRole('button', { name: /All dates/ })).toBeInTheDocument();
    a.unmount();
    const b = setup(new Set(['2026-09-01']));
    expect(screen.getByRole('button', { name: /on 2026-09-01/ })).toBeInTheDocument();
    b.unmount();
    setup(new Set(['2026-09-01', '2026-09-02']));
    expect(screen.getByRole('button', { name: /2 days/ })).toBeInTheDocument();
  });

  test('falls back to the raw key when the parent has no label for it', () => {
    setup(new Set(['2026-09-01']), { labelFor: () => null });
    expect(screen.getByRole('button', { name: /2026-09-01/ })).toBeInTheDocument();
  });

  test('opens onto the month of the latest SELECTED day, not today', async () => {
    const { user } = setup(new Set(['2026-08-30']));
    await user.click(screen.getByRole('button', { name: /on 2026-08-30/ }));
    expect(screen.getByText('August 2026')).toBeInTheDocument();
  });

  test('with nothing selected it opens onto the most recent month that HAS clips', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: /All dates/ }));
    expect(screen.getByText('September 2026')).toBeInTheDocument();
  });

  test('only days with clips are tappable, and the rest are disabled', async () => {
    const { user, container } = setup();
    await user.click(screen.getByRole('button', { name: /All dates/ }));
    // button.clip-cal__day, not .clip-cal__day: the leading/trailing padding cells are SPANs with
    // the same class and no disabled property, so they slip through a naive !b.disabled filter.
    const enabled = [...container.querySelectorAll('button.clip-cal__day')].filter((b) => !b.disabled);
    // Two of the three available days fall in September; the third is in August.
    expect(enabled.map((b) => b.textContent)).toEqual(['1', '2']);
    expect(enabled[0]).toHaveClass('has-clips');
  });

  test('tapping an available day toggles it through the parent', async () => {
    const { user, onToggle } = setup();
    await user.click(screen.getByRole('button', { name: /All dates/ }));
    // Two days in this month have clips, so this must be getAll — getBy would fail on ambiguity,
    // and a fixture with only one available day could not tell a per-day handler from a shared one.
    const days = screen.getAllByRole('button', { name: /clips available/ });
    expect(days).toHaveLength(2);
    await user.click(days[0]);
    expect(onToggle).toHaveBeenCalledWith('2026-09-01');
  });

  test('a selected day is marked pressed, so the state is not colour-only', async () => {
    const { user, container } = setup(new Set(['2026-09-02']));
    await user.click(screen.getByRole('button', { name: /on 2026-09-02/ }));
    const day2 = [...container.querySelectorAll('.clip-cal__day')].find((b) => b.textContent === '2');
    expect(day2).toHaveAttribute('aria-pressed', 'true');
    expect(day2).toHaveClass('is-sel');
  });

  test('the month arrows stop at the first and last month that have clips', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: /All dates/ }));
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled(); // September is the last
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(screen.getByText('August 2026')).toBeInTheDocument();
    // ⚠️ Paging past the data is a dead end that looks like a bug: an empty calendar with no clue
    // which way is back.
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next month' })).toBeEnabled();
  });

  test('both arrows are disabled when there are no clips at all', async () => {
    const { user } = setup(new Set(), { availableDays: new Set() });
    await user.click(screen.getByRole('button', { name: /All dates/ }));
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
  });

  test('Clear is dead until something is selected, then clears', async () => {
    const a = setup();
    await a.user.click(screen.getByRole('button', { name: /All dates/ }));
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();
    a.unmount();

    const b = setup(new Set(['2026-09-01']));
    await b.user.click(screen.getByRole('button', { name: /on 2026-09-01/ }));
    await b.user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(b.onClear).toHaveBeenCalled();
  });

  test('closes on Done, on Escape, and on an outside click', async () => {
    const { user } = setup();
    const open = () => user.click(screen.getByRole('button', { name: /All dates/ }));

    await open();
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await open();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await open();
    await user.click(document.body);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('the trigger itself toggles the calendar shut again', async () => {
    const { user } = setup();
    const trigger = screen.getByRole('button', { name: /All dates/ });
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  test('the grid is padded to whole weeks so the columns line up', async () => {
    const { user, container } = setup();
    await user.click(screen.getByRole('button', { name: /All dates/ }));
    expect(container.querySelectorAll('.clip-cal__day').length % 7).toBe(0);
    expect(container.querySelectorAll('.clip-cal__dow span')).toHaveLength(7);
  });
});
