// Find my MQTT broker on Settings → Integrations → MQTT (components/MqttDiscovery.jsx). The server half (what is probed, which
// addresses, never a credential) is tested in backend/test/mqtt-discovery.test.js; here the server's answers are fixtures.
// What must hold: one search button (it falls back to a port scan of the server's own network, and the card says so before it is pressed);
// a pick only FILLS the form (host, port, TLS) and saves nothing; the hint says whether a login is needed or the broker is
// open; the saved broker is not offered as new; the hint goes when the host box no longer holds what was picked.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderAsAdmin } from './helpers/render.jsx';
import SettingsMqtt from '../src/pages/SettingsMqtt.jsx';
import { api } from '../src/lib/api.js';

const CONFIG = {
  mqtt_enabled: false, mqtt_host: '', mqtt_port: '', mqtt_username: '', mqtt_password_set: false,
  mqtt_tls: false, mqtt_tls_ca: '', mqtt_tls_verify: true,
};
const base = { ip: '192.168.1.10', port: 1883, tls: false, via: 'home-assistant', needsLogin: true, open: false, alreadySet: false };
const login = { ...base, id: 'login', name: 'MQTT broker on your Home Assistant machine (192.168.1.10)' };
const secure = { ...base, id: 'secure', port: 8883, tls: true, name: 'MQTT broker on your Home Assistant machine (192.168.1.10)' };
const open = { ...base, id: 'open', ip: '192.168.1.40', via: 'network', needsLogin: false, open: true, name: 'MQTT broker at 192.168.1.40' };
const saved = { ...base, id: 'saved', ip: '192.168.1.50', alreadySet: true, name: 'MQTT broker at 192.168.1.50' };

let putSpy;
let postSpy;
let results;
beforeEach(() => {
  localStorage.clear();
  results = [login, secure];
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    const p = String(path);
    if (p.includes('/mqtt/status')) return { enabled: false, connected: false, tls: false, error: null };
    if (p.startsWith('/settings/mqtt/discover')) return { done: true, candidates: results, sourceErrors: [], endsAt: Date.now() + 1000 };
    return CONFIG;
  });
  postSpy = vi.spyOn(api, 'post').mockResolvedValue({ scanId: 'scan-1', endsAt: Date.now() + 30000 });
  putSpy = vi.spyOn(api, 'put').mockResolvedValue({});
});
afterEach(() => vi.restoreAllMocks());

const hostBox = () => screen.getByLabelText('Broker host');
const portBox = () => screen.getByLabelText('Broker port');
const tlsSwitch = () => screen.getByRole('switch', { name: /Use TLS/ });

describe('one search', () => {
  test('★ there is ONE button, it starts the one search on the one path, and nothing starts by itself', async () => {
    const { user } = renderAsAdmin(<SettingsMqtt />);
    await screen.findByRole('button', { name: 'Find my broker' });
    expect(postSpy).not.toHaveBeenCalled();
    // The owner found two buttons unclear (2026-12-03): a second search button must not come back.
    expect(screen.queryByRole('button', { name: 'Search my network' })).toBeNull();
    expect(screen.getAllByRole('button', { name: /Find my broker|Search my network/ })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Find my broker' }));
    await waitFor(() => expect(postSpy).toHaveBeenCalledWith('/settings/mqtt/discover', {}, expect.anything()));
    expect(postSpy).toHaveBeenCalledTimes(1);
  });

  test('the card says BEFORE it is pressed that it falls back to checking the network, and an empty answer explains the limits', async () => {
    results = [];
    const { user } = renderAsAdmin(<SettingsMqtt />);
    expect(await screen.findByText(/Looks for Home Assistant first\. If that finds no broker, it checks ports 1883 and 8883 on every address of this server's own network, and nothing else/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Find my broker' }));
    expect(await screen.findByText(/only reaches the network this server is on/)).toBeInTheDocument();
  });
});

describe('picking a result', () => {
  test('★ fills host, port and TLS and saves NOTHING', async () => {
    const { user } = renderAsAdmin(<SettingsMqtt />);
    await user.click(await screen.findByRole('button', { name: 'Find my broker' }));
    const rows = await screen.findAllByRole('button', { name: /MQTT broker on your Home Assistant machine/ });
    await user.click(rows[1]); // the TLS one
    expect(hostBox()).toHaveValue('192.168.1.10');
    expect(portBox()).toHaveValue(8883);
    expect(tlsSwitch()).toBeChecked();
    expect(putSpy).not.toHaveBeenCalled();
    await user.click(rows[0]);
    expect(portBox()).toHaveValue(1883);
    expect(tlsSwitch()).not.toBeChecked();
    expect(putSpy).not.toHaveBeenCalled();
  });

  test('a broker that needs a login says so, names the Home Assistant user, and warns about a certificate when TLS', async () => {
    const { user } = renderAsAdmin(<SettingsMqtt />);
    await user.click(await screen.findByRole('button', { name: 'Find my broker' }));
    const rows = await screen.findAllByRole('button', { name: /MQTT broker on your Home Assistant machine/ });
    await user.click(rows[1]);
    const hint = (await screen.findByText(/Filled in from your search/)).closest('[role="status"]');
    expect(hint).toHaveTextContent('Filled in from your search: 192.168.1.10:8883 with TLS. Nothing is saved until you press Save.');
    expect(hint).toHaveTextContent('needs a username and password');
    expect(hint).toHaveTextContent('use a Home Assistant user');
    expect(hint).toHaveTextContent('if it is self-signed');
  });

  test('a broker with no login warns that anyone on the network can publish', async () => {
    results = [open];
    const { user } = renderAsAdmin(<SettingsMqtt />);
    await user.click(await screen.findByRole('button', { name: 'Find my broker' }));
    await user.click(await screen.findByRole('button', { name: /MQTT broker at 192.168.1.40/ }));
    const hint = (await screen.findByText(/Filled in from your search/)).closest('[role="status"]');
    expect(hint).toHaveTextContent('no login at all, so anyone on your network can publish');
    expect(hint).not.toHaveTextContent('needs a username');
    expect(hostBox()).toHaveValue('192.168.1.40');
  });

  test('the hint goes as soon as the host box no longer holds what was picked', async () => {
    const { user } = renderAsAdmin(<SettingsMqtt />);
    await user.click(await screen.findByRole('button', { name: 'Find my broker' }));
    await user.click((await screen.findAllByRole('button', { name: /MQTT broker on your Home Assistant machine/ }))[0]);
    expect(await screen.findByText(/Filled in from your search/)).toBeInTheDocument();
    await user.type(hostBox(), 'x');
    expect(screen.queryByText(/Filled in from your search/)).toBeNull();
  });

  test('the hint also goes when the port or the TLS box is changed after the pick (it describes what was filled in)', async () => {
    const { user } = renderAsAdmin(<SettingsMqtt />);
    await user.click(await screen.findByRole('button', { name: 'Find my broker' }));
    await user.click((await screen.findAllByRole('button', { name: /MQTT broker on your Home Assistant machine/ }))[0]);
    expect(await screen.findByText(/Filled in from your search: 192.168.1.10:1883/)).toBeInTheDocument();
    await user.type(portBox(), '4');
    expect(screen.queryByText(/Filled in from your search/)).toBeNull();
    await user.clear(portBox());
    await user.type(portBox(), '1883');
    expect(await screen.findByText(/Filled in from your search: 192.168.1.10:1883/)).toBeInTheDocument();
    await user.click(tlsSwitch());
    expect(screen.queryByText(/Filled in from your search/)).toBeNull();
  });

  test('the broker already saved is shown as added and cannot be picked', async () => {
    results = [saved];
    const { user } = renderAsAdmin(<SettingsMqtt />);
    await user.click(await screen.findByRole('button', { name: 'Find my broker' }));
    const row = await screen.findByRole('button', { name: /MQTT broker at 192.168.1.50/ });
    expect(row).toHaveAttribute('aria-disabled', 'true');
    expect(row).toHaveTextContent('Added');
    await user.click(row);
    expect(hostBox()).toHaveValue('');
  });

  test('Save after a pick sends the picked host, port and TLS, and a new password is still typed by the person', async () => {
    const { user } = renderAsAdmin(<SettingsMqtt />);
    await user.click(await screen.findByRole('button', { name: 'Find my broker' }));
    await user.click((await screen.findAllByRole('button', { name: /MQTT broker on your Home Assistant machine/ }))[1]);
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(putSpy).toHaveBeenCalled());
    expect(putSpy.mock.calls[0][1]).toMatchObject({ mqtt_host: '192.168.1.10', mqtt_port: '8883', mqtt_tls: true });
    expect(putSpy.mock.calls[0][1]).not.toHaveProperty('mqtt_password');
  });
});
