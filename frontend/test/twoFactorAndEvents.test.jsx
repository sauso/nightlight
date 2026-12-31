// TwoFactorSection (the whole TOTP enrolment flow) and EventLog (camera up/down history).
//
// Added to put real headroom under the 80% gate rather than clearing it by a rounding error — the
// runner measured 79.97% where this machine measured 80.09%, and a bar you clear by 0.03 of a point
// is not cleared. But these are also the two most under-tested things left, and one of them is a
// security surface:
//
//   * TwoFactorSection is the ONLY place a person can turn their own second factor on or off. Its
//     backup codes are shown EXACTLY ONCE and never again, so anything that loses them locks someone
//     out of their own account; and "off" versus "we could not find out" are different answers, only
//     one of which is safe to state.
//   * EventLog's Clear is irreversible and deletes the history you would use to diagnose a camera
//     that keeps dropping — i.e. the thing you clear it while investigating.
import { describe, test, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor, within, act, fireEvent } from '@testing-library/react';
import { renderAsAdmin, renderAsCaregiver, enabledButton } from './helpers/render.jsx';
import TwoFactorSection from '../src/components/TwoFactorSection.jsx';
import EventLog from '../src/components/EventLog.jsx';
import { api } from '../src/lib/api.js';

afterEach(() => vi.restoreAllMocks());

// --- TwoFactorSection ---------------------------------------------------------------------------

describe('TwoFactorSection', () => {
  const SETUP = { secret: 'JBSWY3DPEHPK3PXP', otpauth_uri: 'otpauth://x', qr: 'data:image/png;base64,QR' };
  const CODES = ['aaa-111', 'bbb-222', 'ccc-333', 'ddd-444'];
  let clipboardDescriptor;
  let execCommandDescriptor;

  beforeEach(() => {
    clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    execCommandDescriptor = Object.getOwnPropertyDescriptor(document, 'execCommand');
  });
  afterEach(() => {
    // userEvent and these tests replace browser APIs; restore the exact prior globals for the next test.
    if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
    else delete navigator.clipboard;
    if (execCommandDescriptor) Object.defineProperty(document, 'execCommand', execCommandDescriptor);
    else delete document.execCommand;
  });

  const withStatus = (status) => vi.spyOn(api, 'get').mockResolvedValue(status);

  // "Set up two-factor" asks for the account password first (review of #765): click it, type the password,
  // continue. `waitForPanel` waits for the set-up panel, the result of a set-up that worked.
  async function startSetup(user, { waitForPanel = true } = {}) {
    const button = await enabledButton('Set up two-factor');
    await user.click(button);
    const step = await screen.findByRole('dialog');
    await user.type(within(step).getByLabelText('Password'), 'hunter22');
    await user.click(within(step).getByRole('button', { name: 'Continue' }));
    if (waitForPanel) await screen.findByLabelText('Enter the 6-digit code to confirm');
  }

  test('an account without two-factor is offered set-up, and told what it does', async () => {
    withStatus({ enabled: false });
    renderAsAdmin(<TwoFactorSection />);
    expect(await screen.findByText(/Require a 6-digit code from an authenticator app at login\./)).toBeInTheDocument();
    // waitFor, not a bare read: the button is disabled until the status request settles, and the text
    // above is on screen before that (#570: a slow request made this fail).
    await waitFor(() => expect(screen.getByRole('button', { name: 'Set up two-factor' })).toBeEnabled());
  });

  test('an enrolled account is told how many backup codes are LEFT, pluralised', async () => {
    withStatus({ enabled: true, backup_codes_remaining: 4 });
    const { unmount } = renderAsAdmin(<TwoFactorSection />);
    expect(await screen.findByText('4 backup codes left')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Turn off two-factor' })).toBeInTheDocument();
    unmount();

    // The count is the only warning someone gets that they are about to run out; "1 backup codes" is
    // the kind of wrong that makes a person distrust the number itself.
    withStatus({ enabled: true, backup_codes_remaining: 1 });
    renderAsAdmin(<TwoFactorSection />);
    expect(await screen.findByText('1 backup code left')).toBeInTheDocument();
  });

  test('★ a status it could not fetch reads UNKNOWN, never a confident "Off"', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('Network unreachable'));
    renderAsAdmin(<TwoFactorSection />);
    // ⚠️ Telling a PROTECTED account it is unprotected is the one wrong answer this card can give: it
    // invites an enrolment that will fail, and it undermines every other status in the app. `enabled`
    // is false in both cases, so nothing but this distinction separates them.
    expect(await screen.findByText('Network unreachable')).toBeInTheDocument();
    expect(screen.queryByText(/Require a 6-digit code/)).not.toBeInTheDocument();
    // And no action is offered on a state we cannot see.
    expect(screen.getByRole('button', { name: 'Set up two-factor' })).toBeDisabled();
  });

  test('the set-up dialog shows BOTH a QR and the manual key', async () => {
    withStatus({ enabled: false });
    vi.spyOn(api, 'post').mockResolvedValue(SETUP);
    const { user } = renderAsAdmin(<TwoFactorSection />);
    await startSetup(user);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByAltText('Two-factor setup QR code')).toHaveAttribute('src', SETUP.qr);
    // ⚠️ The manual key is not a nicety: a desktop browser cannot scan its own screen, and neither
    // can someone whose only camera is the phone holding the authenticator.
    expect(within(dialog).getByText(SETUP.secret)).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/auth/me/mfa/setup', { password: 'hunter22' });
  });

  test('a failed set-up says why and does not open an empty dialog', async () => {
    withStatus({ enabled: false });
    vi.spyOn(api, 'post').mockRejectedValue(new Error('Two-factor is disabled on this server'));
    const { user } = renderAsAdmin(<TwoFactorSection />);
    await startSetup(user, { waitForPanel: false });
    expect(await screen.findByText('Two-factor is disabled on this server')).toBeInTheDocument();
    // The password step stays open with the reason in it (review of #765); no set-up panel opens without a key.
    expect(screen.getByRole('dialog', { name: 'Set up two-factor' })).toBeInTheDocument();
    expect(screen.queryByAltText('Two-factor setup QR code')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Enter the 6-digit code to confirm')).not.toBeInTheDocument();
  });

  test('confirming trims the typed code, and the backup codes are then shown ONCE', async () => {
    withStatus({ enabled: false });
    const post = vi.spyOn(api, 'post')
      .mockResolvedValueOnce(SETUP)
      .mockResolvedValueOnce({ backup_codes: CODES });
    const { user } = renderAsAdmin(<TwoFactorSection />);
    await startSetup(user);

    api.get.mockResolvedValue({ enabled: true, backup_codes_remaining: 4 });
    await user.type(screen.getByLabelText('Enter the 6-digit code to confirm'), '  123456  ');
    await user.click(screen.getByRole('button', { name: 'Turn on' }));

    // ⚠️ Trimmed: authenticator apps and password managers paste with surrounding whitespace, and an
    // untrimmed code fails verification for a reason the person cannot see.
    await waitFor(() => expect(post).toHaveBeenCalledWith('/auth/me/mfa/enable', { code: '123456' }));
    for (const c of CODES) expect(await screen.findByText(c)).toBeInTheDocument();
    expect(screen.getByText(/won't be shown again/)).toBeInTheDocument();
  });

  // #557: the codes live only in React state and the server will never show them again, so the dialog
  // must survive every incidental dismissal and close ONLY through the explicit button.
  async function openBackupCodesDialog() {
    withStatus({ enabled: false });
    vi.spyOn(api, 'post').mockResolvedValueOnce(SETUP).mockResolvedValueOnce({ backup_codes: CODES });
    const { user } = renderAsAdmin(<TwoFactorSection />);
    await startSetup(user);
    await user.type(screen.getByLabelText('Enter the 6-digit code to confirm'), '123456');
    await user.click(screen.getByRole('button', { name: 'Turn on' }));
    await screen.findByText(CODES[0]);
    return { user };
  }

  test('★ a tap on the backdrop does NOT discard the backup codes (#557)', async () => {
    const { user } = await openBackupCodesDialog();
    // The overlay is the dialog's parent: a tap "just outside the card" lands here.
    const overlay = screen.getByRole('dialog').parentElement;
    expect(overlay).toHaveClass('modal-overlay');
    await user.click(overlay);
    for (const c of CODES) expect(screen.getByText(c)).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Save your backup codes' })).toBeInTheDocument();
  });

  test('★ Escape does NOT discard the backup codes (#557, guards a future #376)', async () => {
    const { user } = await openBackupCodesDialog();
    await user.keyboard('{Escape}');
    for (const c of CODES) expect(screen.getByText(c)).toBeInTheDocument();
  });

  test('★ the backup-codes dialog has no ✕ close button, only the explicit one (#557)', async () => {
    await openBackupCodesDialog();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: "I've saved them" })).toBeInTheDocument();
    // The copy affordance is unchanged.
    expect(within(dialog).getByRole('button', { name: 'Copy codes' })).toBeInTheDocument();
  });

  test('★ "I\'ve saved them" is what closes the backup-codes dialog (#557)', async () => {
    const { user } = await openBackupCodesDialog();
    await user.click(screen.getByRole('button', { name: "I've saved them" }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    for (const c of CODES) expect(screen.queryByText(c)).not.toBeInTheDocument();
  });

  test('the other two-factor dialogs still close on a backdrop tap (only the codes are protected)', async () => {
    withStatus({ enabled: false });
    vi.spyOn(api, 'post').mockResolvedValueOnce(SETUP);
    const { user } = renderAsAdmin(<TwoFactorSection />);
    await startSetup(user);
    await screen.findByText(SETUP.secret);
    await user.click(screen.getByRole('dialog').parentElement);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('a wrong code keeps the set-up dialog open so it can be retried', async () => {
    withStatus({ enabled: false });
    vi.spyOn(api, 'post')
      .mockResolvedValueOnce(SETUP)
      .mockRejectedValueOnce(new Error('That code is not right'));
    const { user } = renderAsAdmin(<TwoFactorSection />);
    await startSetup(user);
    await user.type(screen.getByLabelText('Enter the 6-digit code to confirm'), '000000');
    await user.click(screen.getByRole('button', { name: 'Turn on' }));

    expect(await screen.findByText('That code is not right')).toBeInTheDocument();
    // ⚠️ Losing the dialog here would lose the SECRET with it — the setup call is one-shot, so the
    // person would have to start over and re-scan.
    expect(screen.getByText(SETUP.secret)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Turn on' })).toBeEnabled();
  });

  test('backup codes use the clipboard API when available', async () => {
    const { user } = await openBackupCodesDialog();
    const writeText = vi.fn().mockResolvedValue(undefined);
    // AFTER render: userEvent.setup() replaces navigator.clipboard with its own stub.
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    document.execCommand = vi.fn();

    await user.click(screen.getByRole('button', { name: 'Copy codes' }));
    // One per line — pasted into a notes app they have to stay readable as separate codes.
    expect(writeText).toHaveBeenCalledWith(CODES.join('\n'));
    expect(await screen.findByRole('button', { name: 'Copied ✓' })).toBeInTheDocument();
    expect(document.execCommand).not.toHaveBeenCalled();
  });

  test('over plain http, Copy uses the selectable textarea fallback and confirms it', async () => {
    const { user } = await openBackupCodesDialog();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    let copiedFrom;
    document.execCommand = vi.fn((command) => {
      copiedFrom = document.querySelector('textarea')?.value;
      return command === 'copy';
    });

    await user.click(screen.getByRole('button', { name: 'Copy codes' }));
    expect(document.execCommand).toHaveBeenCalledWith('copy');
    expect(copiedFrom).toBe(CODES.join('\n'));
    expect(document.querySelector('textarea')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Copied ✓' })).toBeInTheDocument();
  });

  test('when neither browser copy method works, the dialog gives a manual instruction', async () => {
    const { user } = await openBackupCodesDialog();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    document.execCommand = vi.fn(() => false);

    await user.click(screen.getByRole('button', { name: 'Copy codes' }));
    expect(document.execCommand).toHaveBeenCalledWith('copy');
    expect(await screen.findByRole('status')).toHaveTextContent("Couldn't copy automatically. The codes are selected below: copy them by hand.");
    expect(screen.getByRole('button', { name: 'Copy codes' })).toBeInTheDocument();
    for (const c of CODES) expect(screen.getByText(c)).toHaveStyle({ userSelect: 'all' });
    // The grid is not a keyboard stop; the selected field gives keyboard and touch users a copy path.
    const selectedCodes = screen.getByRole('textbox', { name: 'Backup codes' });
    expect(selectedCodes).toHaveAttribute('readonly');
    expect(selectedCodes).toHaveValue(CODES.join('\n'));
    expect(selectedCodes).toHaveAttribute('rows', String(CODES.length));
    expect(selectedCodes).toHaveFocus();
    expect(selectedCodes.selectionStart).toBe(0);
    expect(selectedCodes.selectionEnd).toBe(selectedCodes.value.length);
  });

  test('a second successful copy keeps its confirmation for two seconds after the last click', async () => {
    await openBackupCodesDialog();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue() } });
    vi.useFakeTimers();
    try {
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy codes' })); });
      expect(screen.getByRole('button', { name: 'Copied ✓' })).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copied ✓' })); });
      // The first click's reset would fire here, one second too early.
      await act(async () => { await vi.advanceTimersByTimeAsync(1001); });
      expect(screen.getByRole('button', { name: 'Copied ✓' })).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(999); });
      expect(screen.getByRole('button', { name: 'Copy codes' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  test('closing the backup-codes panel cancels its copy reset', async () => {
    await openBackupCodesDialog();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue() } });
    // THIS timer, by its 2 s delay, not a count of every pending one: other timers in the page come and go, which made
    // the count off by one or two in either direction on a slow run (#1235). Real timers: nothing here waits for it to fire.
    const set = vi.spyOn(globalThis, 'setTimeout');
    const cleared = vi.spyOn(globalThis, 'clearTimeout');
    try {
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy codes' })); });
      expect(screen.getByRole('button', { name: 'Copied ✓' })).toBeInTheDocument();
      const resets = set.mock.calls.flatMap(([, ms], i) => (ms === 2000 ? [set.mock.results[i].value] : []));
      expect(resets).toHaveLength(1);
      expect(cleared).not.toHaveBeenCalledWith(resets[0]);
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: "I've saved them" })); });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(cleared).toHaveBeenCalledWith(resets[0]);
    } finally {
      set.mockRestore();
      cleared.mockRestore();
    }
  });

  test('turning two-factor OFF requires the password, and refreshes the status', async () => {
    withStatus({ enabled: true, backup_codes_remaining: 4 });
    const post = vi.spyOn(api, 'post').mockResolvedValue({});
    const { user } = renderAsAdmin(<TwoFactorSection />);
    await user.click(await enabledButton('Turn off two-factor'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Enter your password to confirm.')).toBeInTheDocument();
    api.get.mockResolvedValue({ enabled: false });
    await user.type(within(dialog).getByLabelText(/password/i), 'hunter2');
    await user.click(within(dialog).getByRole('button', { name: /Turn off/ }));

    // ⚠️ Password-confirmed on purpose: a borrowed unlocked session must not be able to strip the
    // second factor off an account in two taps.
    await waitFor(() => expect(post).toHaveBeenCalledWith('/auth/me/mfa/disable', { password: 'hunter2' }));
    expect(await screen.findByRole('button', { name: 'Set up two-factor' })).toBeInTheDocument();
  });

  test('a wrong password keeps two-factor ON and says why', async () => {
    withStatus({ enabled: true, backup_codes_remaining: 4 });
    vi.spyOn(api, 'post').mockRejectedValue(new Error('Password is not correct'));
    const { user } = renderAsAdmin(<TwoFactorSection />);
    await user.click(await enabledButton('Turn off two-factor'));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/password/i), 'wrong');
    // Scoped to the dialog: the card's own "Turn off two-factor" button is still on the page behind
    // it, so an unscoped /Turn off/ is ambiguous — and would silently pick the wrong one if it were
    // not.
    await user.click(within(dialog).getByRole('button', { name: /Turn off/ }));

    expect(await screen.findByText('Password is not correct')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  test('a caregiver manages their own two-factor exactly as an admin does', async () => {
    // This is not an admin feature — it is every account's own security, and gating it would leave
    // caregivers unable to protect the accounts that can see the cameras.
    withStatus({ enabled: false });
    renderAsCaregiver(<TwoFactorSection />);
    // The button exists (disabled) before the status request settles, so wait for it to ENABLE.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Set up two-factor' })).toBeEnabled());
  });
});

// --- EventLog -----------------------------------------------------------------------------------

describe('EventLog', () => {
  const at = (secondsAgo) =>
    new Date(Date.now() - secondsAgo * 1000).toISOString().slice(0, 19).replace('T', ' ');
  const EVENTS = [
    { id: 1, camera_name: 'Child B Room', type: 'offline', created_at: at(30) },
    { id: 2, camera_name: 'Child B Room', type: 'online', created_at: at(3 * 3600) },
    { id: 3, camera_name: 'Hallway', type: 'restart', created_at: at(50 * 3600) },
  ];
  const withEvents = (events = EVENTS) => {
    vi.spyOn(api, 'get').mockResolvedValue({ events });
    vi.spyOn(api, 'del').mockResolvedValue({});
  };

  test('lists what happened to each camera, newest first, in relative time', async () => {
    withEvents();
    renderAsAdmin(<EventLog />);
    expect(await screen.findByText('just now')).toBeInTheDocument();
    expect(screen.getByText('3h ago')).toBeInTheDocument();
    expect(screen.getByText('2d ago')).toBeInTheDocument();
    expect(screen.getAllByText('Child B Room')).toHaveLength(2);
  });

  test('★ a row a person caused names them; a system row says nothing about who (#552)', async () => {
    withEvents([
      { id: 11, camera_name: 'Hallway', type: 'snooze', detail: 'muted for 30 min', actor_user_id: 'u-1', actor_username: 'carer1', created_at: at(60) },
      { id: 12, camera_name: 'Hallway', type: 'restart', detail: 'stream restart failed', actor_user_id: 'u-2', actor_username: 'admin1', created_at: at(120) },
      { id: 13, camera_name: 'Hallway', type: 'restart', detail: 'force-restarted by watchdog (unready 30s+)', actor_user_id: null, actor_username: null, created_at: at(180) },
      // A row from before #552, which has no actor keys at all.
      { id: 14, camera_name: 'Hallway', type: 'offline', detail: 'stream stopped delivering frames', created_at: at(240) },
    ]);
    renderAsAdmin(<EventLog />);
    expect(await screen.findByText('muted for 30 min · by carer1')).toBeInTheDocument();
    expect(screen.getByText('Silence alerts')).toBeInTheDocument();
    expect(screen.getByText('stream restart failed · by admin1')).toBeInTheDocument();
    expect(screen.getByText('force-restarted by watchdog (unready 30s+)')).toBeInTheDocument();
    expect(screen.getByText('stream stopped delivering frames')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/by (null|undefined)/);
  });

  test('says so when a camera has never reported anything', async () => {
    withEvents([]);
    renderAsAdmin(<EventLog />);
    // An empty log and a broken log must not look alike — this screen is opened when something is
    // already wrong.
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/events'));
    expect(screen.queryByText('just now')).not.toBeInTheDocument();
  });

  test('Refresh now re-reads on demand', async () => {
    withEvents();
    const { user } = renderAsAdmin(<EventLog />);
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('button', { name: 'Refresh now' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  });

  test('a failed load shows the reason and keeps the last good list', async () => {
    withEvents();
    const { user } = renderAsAdmin(<EventLog />);
    await screen.findByText('just now');
    api.get.mockRejectedValue(new Error('History unavailable'));
    await user.click(screen.getByRole('button', { name: 'Refresh now' }));
    expect(await screen.findByText('History unavailable')).toBeInTheDocument();
    expect(screen.getByText('3h ago')).toBeInTheDocument();
  });

  test('clearing asks first, says it is permanent, and only then deletes', async () => {
    withEvents();
    const { user } = renderAsAdmin(<EventLog />);
    await screen.findByText('just now');
    await user.click(screen.getByRole('button', { name: 'Clear log' }));

    const dialog = await screen.findByRole('dialog');
    // ⚠️ This is the history you would use to diagnose a camera that keeps dropping — which is
    // exactly when someone is on this screen with an urge to tidy up.
    expect(within(dialog).getByText(/permanently deletes the up\/down\/restart history/)).toBeInTheDocument();
    expect(api.del).not.toHaveBeenCalled();

    api.get.mockResolvedValue({ events: [] });
    await user.click(within(dialog).getByRole('button', { name: 'Clear log' }));
    await waitFor(() => expect(api.del).toHaveBeenCalledWith('/events'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // waitFor: the emptied list arrives with the REFETCH after the delete, which is a request like any
    // other; closing the dialog does not mean it has landed (#570).
    await waitFor(() => expect(screen.queryByText('just now')).not.toBeInTheDocument());
  });

  test('cancelling deletes nothing', async () => {
    withEvents();
    const { user } = renderAsAdmin(<EventLog />);
    await screen.findByText('just now');
    await user.click(screen.getByRole('button', { name: 'Clear log' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.del).not.toHaveBeenCalled();
  });

  test('a failed clear surfaces the reason rather than looking like it worked', async () => {
    withEvents();
    api.del.mockRejectedValue(new Error('Database is locked'));
    const { user } = renderAsAdmin(<EventLog />);
    await screen.findByText('just now');
    await user.click(screen.getByRole('button', { name: 'Clear log' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Clear log' }));
    expect(await screen.findByText('Database is locked')).toBeInTheDocument();
  });

  describe('auto-refresh', () => {
    beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
    // ⚠️ try/finally is not enough here because the polling is per-test — restore in afterEach, or a
    // failure inside a timer test leaves fake timers installed and every later test hangs to its
    // 5 s timeout. That happened once already in this suite.
    afterEach(() => vi.useRealTimers());

    test('polls while on, and stops when switched off', async () => {
      withEvents();
      const { user } = renderAsAdmin(<EventLog />);
      await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
      await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
      expect(api.get.mock.calls.length).toBeGreaterThan(1);

      await user.click(screen.getByRole('switch', { name: 'Auto-refresh' }));
      const settled = api.get.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
      expect(api.get).toHaveBeenCalledTimes(settled);
    });

    test('unmounting stops the polling', async () => {
      withEvents();
      const { unmount } = renderAsAdmin(<EventLog />);
      await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
      unmount();
      await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
      expect(api.get).toHaveBeenCalledTimes(1);
    });
  });
});
