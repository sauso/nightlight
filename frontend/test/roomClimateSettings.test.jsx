// A camera's room climate from an ESPHome sensor instead of its MQTT topic: the Room climate screen, the tile chips and
// the child page's chart filter. The server half (what is stored, one source per camera, units, ranges) is tested in
// backend/test/esphome-climate-source.test.js and cameras-climate-routes.test.js; here the server's answers are fixtures.
import { beforeEach, afterEach, expect, test, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderAsAdmin } from './helpers/render.jsx';
import RoomClimateSettings from '../src/pages/RoomClimateSettings.jsx';
import { cameraReadingParts } from '../src/components/CameraTile.jsx';
import { usesEsphomeClimate, climateOff } from '../src/lib/nightlightSensors.js';
import { api } from '../src/lib/api.js';

vi.mock('../src/lib/api.js', async (original) => {
  const module = await original();
  return { ...module, api: { ...module.api, get: vi.fn(), put: vi.fn() } };
});

const CAMERA = { id: 'cam-1', name: 'Bed', mqtt_topic: 'zigbee/room', climate_esphome_temp: null, climate_esphome_humidity: null };
const answer = (over = {}) => ({
  temperature_entity: null, humidity_entity: null,
  candidates: {
    temperature: [{ id: 7, name: 'Room temp', device: 'Nursery node', unit: '°C', value: 21.5 }, { id: 8, name: 'Other temp', device: 'Hall node', unit: '°F', value: null }],
    humidity: [{ id: 9, name: 'Room humidity', device: 'Nursery node', unit: '%', value: 48 }],
  },
  now: { temperature: null, humidity: null }, status: { temperature: null, humidity: null },
  overridden_by_nightlight_camera: false, has_mqtt_topic: true, mqtt_topic: 'zigbee/room', ...over,
});
let state;

beforeEach(() => {
  vi.clearAllMocks();
  state = answer();
  api.get.mockImplementation((path) => (path === '/cameras/cam-1/climate' ? Promise.resolve(state) : Promise.reject(new Error(`GET ${path}`))));
  api.put.mockImplementation((path, body) => {
    state = { ...state, ...body };
    return Promise.resolve({});
  });
});
afterEach(() => vi.restoreAllMocks());

const open = (cameras = [CAMERA], settings = { temp_unit: 'C' }) => renderAsAdmin(
  <Routes><Route path="/cameras/:id/climate" element={<RoomClimateSettings />} /></Routes>,
  { cameras, route: '/cameras/cam-1/climate', settings },
);

test('a camera on MQTT shows the MQTT source and no ESPHome pickers, and choosing ESPHome saves nothing by itself', async () => {
  const { user } = open();
  const source = await screen.findByLabelText('Source');
  expect(source).toHaveValue('mqtt');
  expect(screen.queryByLabelText('Temperature sensor')).toBeNull();
  await user.selectOptions(source, 'esphome');
  expect(await screen.findByLabelText('Temperature sensor')).toBeInTheDocument();
  expect(screen.getByLabelText('Humidity sensor (optional)')).toBeInTheDocument();
  expect(api.put).not.toHaveBeenCalled();
});

test('the MQTT topic box shows only while MQTT is the source, with the stored topic', async () => {
  const { user } = open();
  expect(await screen.findByLabelText('MQTT topic for temperature and humidity')).toHaveValue('zigbee/room');
  await user.selectOptions(screen.getByLabelText('Source'), 'esphome');
  expect(screen.queryByLabelText('MQTT topic for temperature and humidity')).toBeNull();
  await user.selectOptions(screen.getByLabelText('Source'), 'mqtt');
  expect(await screen.findByLabelText('MQTT topic for temperature and humidity')).toHaveValue('zigbee/room');
});

test('Save topic is off until the topic changes, sends the trimmed topic alone, and turns off again once saved', async () => {
  const { user } = open();
  const box = await screen.findByLabelText('MQTT topic for temperature and humidity');
  const save = screen.getByRole('button', { name: 'Save topic' });
  expect(save).toBeDisabled();
  await user.clear(box);
  await user.type(box, '  zigbee/nursery  ');
  expect(save).toBeEnabled();
  await user.click(save);
  await waitFor(() => expect(api.put).toHaveBeenCalledWith('/cameras/cam-1/climate', { mqtt_topic: 'zigbee/nursery' }));
  expect(api.put).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save topic' })).toBeDisabled());
  expect(screen.getByLabelText('MQTT topic for temperature and humidity')).toHaveValue('zigbee/nursery');
  // Putting it back to what is stored is not a change.
  await user.type(screen.getByLabelText('MQTT topic for temperature and humidity'), 'x');
  expect(screen.getByRole('button', { name: 'Save topic' })).toBeEnabled();
  await user.type(screen.getByLabelText('MQTT topic for temperature and humidity'), '{Backspace}');
  expect(screen.getByRole('button', { name: 'Save topic' })).toBeDisabled();
});

test('a refused topic save is shown and keeps what was typed', async () => {
  api.put.mockRejectedValue(new Error('The MQTT topic is too long.'));
  const { user } = open();
  const box = await screen.findByLabelText('MQTT topic for temperature and humidity');
  await user.clear(box);
  await user.type(box, 'a/b');
  await user.click(screen.getByRole('button', { name: 'Save topic' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Not saved. The MQTT topic is too long.');
  expect(screen.getByLabelText('MQTT topic for temperature and humidity')).toHaveValue('a/b');
  expect(screen.getByRole('button', { name: 'Save topic' })).toBeEnabled();
});

test('picking a sensor saves just that reading; a camera already on ESPHome opens on it', async () => {
  const { user } = open();
  await user.selectOptions(await screen.findByLabelText('Source'), 'esphome');
  await user.selectOptions(await screen.findByLabelText('Temperature sensor'), '7');
  await waitFor(() => expect(api.put).toHaveBeenCalledWith('/cameras/cam-1/climate', { temperature_entity: 7 }));
  expect(api.put).toHaveBeenCalledTimes(1);
  await user.selectOptions(screen.getByLabelText('Humidity sensor (optional)'), '9');
  await waitFor(() => expect(api.put).toHaveBeenLastCalledWith('/cameras/cam-1/climate', { humidity_entity: 9 }));
  expect(await screen.findByLabelText('Temperature sensor')).toHaveValue('7');
});

test('opening a camera that already uses ESPHome starts on ESPHome with its sensors selected', async () => {
  state = answer({ temperature_entity: 7, humidity_entity: 9, status: { temperature: 'ok', humidity: 'ok' }, now: { temperature: 21.5, humidity: 48 } });
  open();
  expect(await screen.findByLabelText('Source')).toHaveValue('esphome');
  expect(screen.getByLabelText('Temperature sensor')).toHaveValue('7');
  expect(screen.getByLabelText('Humidity sensor (optional)')).toHaveValue('9');
  expect(screen.getByText('Reporting now: 21.5°C')).toBeInTheDocument();
  expect(screen.getByText('Reporting now: 48%')).toBeInTheDocument();
});

test('the temperature shows in the unit the person chose', async () => {
  state = answer({ temperature_entity: 7, status: { temperature: 'ok', humidity: null }, now: { temperature: 20, humidity: null } });
  open([CAMERA], { temp_unit: 'F' });
  expect(await screen.findByText('Reporting now: 68.0°F')).toBeInTheDocument();
});

test('switching back to MQTT clears both ESPHome sensors in one request, and does nothing when none was chosen', async () => {
  state = answer({ temperature_entity: 7, humidity_entity: 9 });
  const { user } = open();
  await user.selectOptions(await screen.findByLabelText('Source'), 'mqtt');
  // `off: false` rides along: choosing MQTT also ends Off, in the same one request.
  await waitFor(() => expect(api.put).toHaveBeenCalledWith('/cameras/cam-1/climate', { off: false, temperature_entity: null, humidity_entity: null }));
  expect(screen.queryByLabelText('Temperature sensor')).toBeNull();
});

test('a refused switch back to MQTT leaves the screen on ESPHome, because the camera still reads ESPHome', async () => {
  state = answer({ temperature_entity: 7 });
  api.put.mockRejectedValue(new Error('Could not save.'));
  const { user } = open();
  await user.selectOptions(await screen.findByLabelText('Source'), 'mqtt');
  expect(await screen.findByRole('alert')).toHaveTextContent('Not saved.');
  await waitFor(() => expect(screen.getByLabelText('Source')).toHaveValue('esphome'));
  expect(screen.getByLabelText('Temperature sensor')).toHaveValue('7');
});

test('a silent sensor and a vanished one are each explained, and neither says it switched to MQTT', async () => {
  state = answer({ temperature_entity: 8, humidity_entity: 99, status: { temperature: 'waiting', humidity: 'missing' } });
  open();
  expect(await screen.findByText(/Not reporting right now\. Nothing is stored until it does; Nightlight does not switch to the MQTT topic\./)).toBeInTheDocument();
  expect(screen.getByText(/No ESPHome device reports this sensor any more/)).toBeInTheDocument();
  // The vanished sensor stays selectable as what it is, so the select does not silently show "None".
  expect(screen.getByLabelText('Humidity sensor (optional)')).toHaveValue('99');
  expect(within(screen.getByLabelText('Humidity sensor (optional)')).getByRole('option', { name: 'Sensor no longer reported' })).toBeInTheDocument();
});

test('with no usable ESPHome sensor the screen says what a sensor needs; a Nightlight Camera override is stated', async () => {
  state = answer({ candidates: { temperature: [], humidity: [] }, temperature_entity: null, overridden_by_nightlight_camera: true });
  const { user } = open();
  await user.selectOptions(await screen.findByLabelText('Source'), 'esphome');
  expect(await screen.findByText(/No ESPHome temperature sensors found/)).toBeInTheDocument();
  expect(screen.getByText(/device class set to temperature/)).toBeInTheDocument();
  expect(screen.getByText(/This camera.s own sensors are on and supply its room climate/)).toBeInTheDocument();
});

test('a refused save is shown, not swallowed', async () => {
  api.put.mockRejectedValue(new Error('That sensor is not a temperature sensor.'));
  const { user } = open();
  await user.selectOptions(await screen.findByLabelText('Source'), 'esphome');
  await user.selectOptions(await screen.findByLabelText('Temperature sensor'), '7');
  expect(await screen.findByRole('alert')).toHaveTextContent('Not saved. That sensor is not a temperature sensor.');
});

// --- the tile chips ---------------------------------------------------------------------------------------------------

test('an ESPHome camera shows ITS reading on the tile and never the MQTT topics, even for a part that is not reporting', () => {
  const mqtt = { temperature: 30, humidity: 70 };
  const parts = (cam, unit = 'C') => cameraReadingParts(cam, unit).map((p) => p.text);
  expect(parts({ mqtt, climate_esphome: { temperature: 21.11, humidity: 48 } })).toEqual(['21.1°C', '48%']);
  expect(parts({ mqtt, climate_esphome: { temperature: 21.11, humidity: 48 } }, 'F')).toEqual(['70.0°F', '48%']);
  expect(parts({ mqtt, climate_esphome: { temperature: null, humidity: 48 } })).toEqual(['48%']);
  expect(parts({ mqtt, climate_esphome: { temperature: null, humidity: null } })).toEqual([]);
  expect(parts({ mqtt })).toEqual(['30.0°C', '70%']); // no ESPHome sensor: exactly as before
});

test('usesEsphomeClimate: a chosen sensor counts, none does not, and a Nightlight Camera whose climate is on wins', () => {
  expect(usesEsphomeClimate({ climate_esphome_temp: 7 })).toBe(true);
  expect(usesEsphomeClimate({ climate_esphome_humidity: 9 })).toBe(true);
  expect(usesEsphomeClimate({ climate_esphome_temp: null, climate_esphome_humidity: null })).toBe(false);
  expect(usesEsphomeClimate({ mqtt_topic: 'x' })).toBe(false);
  expect(usesEsphomeClimate({ climate_esphome_temp: 7, sensor_source: 'nightlight-api', sensor_groups: null })).toBe(false);
  expect(usesEsphomeClimate({ climate_esphome_temp: 7, sensor_source: 'nightlight-api', sensor_groups: '{"climate":false}' })).toBe(true);
});

// --- Off ---------------------------------------------------------------------------------------------------------------

test('Off is a third source: choosing it saves off alone, hides the topic and the pickers, and says what is kept', async () => {
  const { user } = open();
  await user.selectOptions(await screen.findByLabelText('Source'), 'off');
  await waitFor(() => expect(api.put).toHaveBeenCalledWith('/cameras/cam-1/climate', { off: true }));
  expect(api.put).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText('MQTT topic for temperature and humidity')).toBeNull();
  expect(screen.queryByLabelText('Temperature sensor')).toBeNull();
  expect(await screen.findByText(/Nothing is read or stored for this camera.s room climate/)).toBeInTheDocument();
  expect(screen.getByText(/Your MQTT topic and ESPHome sensors are kept/)).toBeInTheDocument();
});

test('a camera that is Off opens on Off', async () => {
  state = answer({ off: true, temperature_entity: 7 });
  open();
  expect(await screen.findByLabelText('Source')).toHaveValue('off');
  expect(screen.queryByLabelText('Temperature sensor')).toBeNull();
});

test('leaving Off: to MQTT ends Off and clears the sensors, to ESPHome with sensors kept ends Off, to ESPHome with none sends nothing', async () => {
  state = answer({ off: true, temperature_entity: 7 });
  const { user } = open();
  await user.selectOptions(await screen.findByLabelText('Source'), 'esphome');
  await waitFor(() => expect(api.put).toHaveBeenCalledWith('/cameras/cam-1/climate', { off: false }));
  expect(await screen.findByLabelText('Temperature sensor')).toHaveValue('7');
  await user.selectOptions(screen.getByLabelText('Source'), 'off');
  await user.selectOptions(screen.getByLabelText('Source'), 'mqtt');
  await waitFor(() => expect(api.put).toHaveBeenLastCalledWith('/cameras/cam-1/climate', { off: false, temperature_entity: null, humidity_entity: null }));
});

test('Off with no sensor chosen: picking ESPHome waits, and the first sensor picked is what turns it back on', async () => {
  state = answer({ off: true });
  const { user } = open();
  await user.selectOptions(await screen.findByLabelText('Source'), 'esphome');
  expect(api.put).not.toHaveBeenCalled();
  await user.selectOptions(await screen.findByLabelText('Temperature sensor'), '7');
  await waitFor(() => expect(api.put).toHaveBeenCalledWith('/cameras/cam-1/climate', { temperature_entity: 7 }));
});

test('a refused switch to Off puts the select back on the source the camera really has', async () => {
  api.put.mockRejectedValue(new Error('Could not save.'));
  const { user } = open();
  await user.selectOptions(await screen.findByLabelText('Source'), 'off');
  expect(await screen.findByRole('alert')).toHaveTextContent('Not saved.');
  await waitFor(() => expect(screen.getByLabelText('Source')).toHaveValue('mqtt'));
});

test('an Off camera has no chips on its tile, and no chart on the child page; Off does not apply to a Nightlight Camera whose climate is on', () => {
  const parts = (cam) => cameraReadingParts(cam, 'C').map((p) => p.text);
  expect(parts({ climate_off: 1, mqtt: { temperature: 30, humidity: 70 } })).toEqual([]);
  expect(parts({ climate_off: 1, climate_esphome: { temperature: 21, humidity: 48 } })).toEqual([]);
  expect(parts({ climate_off: 0, mqtt: { temperature: 30, humidity: 70 } })).toEqual(['30.0°C', '70%']);
  expect(climateOff({ climate_off: 1 })).toBe(true);
  expect(climateOff({ climate_off: 0 })).toBe(false);
  expect(climateOff({ climate_off: 1, sensor_source: 'nightlight-api', sensor_groups: null })).toBe(false);
  expect(parts({ climate_off: 1, sensor_source: 'nightlight-api', sensor_groups: null, nightlight_sensors: { metrics: { temperature: 22 } } })).toEqual(['22.0°C']);
});

// --- quick successive changes (code review of #1260) ---------------------------------------------------------------------

test('a second choice made while the first is still saving is not lost', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  api.put.mockImplementationOnce(async (path, body) => { await gate; state = { ...state, ...body }; return {}; });
  const { user } = open();
  const source = await screen.findByLabelText('Source');
  await user.selectOptions(source, 'off');
  await user.selectOptions(source, 'mqtt');
  release();
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
  expect(api.put).toHaveBeenLastCalledWith('/cameras/cam-1/climate', { off: false, temperature_entity: null, humidity_entity: null });
  await waitFor(() => expect(screen.getByLabelText('Source')).toHaveValue('mqtt'));
  expect(state.off).toBe(false);
});

test('typing more while a topic save is running keeps the newer text and leaves Save topic on for it', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  api.put.mockImplementationOnce(async (path, body) => { await gate; state = { ...state, ...body }; return {}; });
  const { user } = open();
  const box = await screen.findByLabelText('MQTT topic for temperature and humidity');
  await user.clear(box);
  await user.type(box, 'first/topic');
  await user.click(screen.getByRole('button', { name: 'Save topic' }));
  await user.type(box, '/second');
  release();
  await waitFor(() => expect(state.mqtt_topic).toBe('first/topic'));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save topic' })).toBeEnabled());
  expect(screen.getByLabelText('MQTT topic for temperature and humidity')).toHaveValue('first/topic/second');
});
