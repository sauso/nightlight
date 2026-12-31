// What the screens need to know about a Nightlight Camera's own sensors (the server half is
// backend/src/lib/nightlightCamera.js and cameraSensors.js; the plan and limits are in docs/cameras.md).

import { tk } from './i18n.js';

export const SENSOR_SOURCE = 'nightlight-api';
export const SENSOR_GROUPS = ['climate', 'radar', 'light', 'pad'];

// The per-group switches as the server stores them (JSON text on the camera row, NULL = all on). Anything that does not
// parse, or a key that is not a boolean, keeps the default "on": the same rule the server applies.
export function parseSensorGroups(text) {
  const groups = Object.fromEntries(SENSOR_GROUPS.map((g) => [g, true]));
  if (typeof text !== 'string' || !text) return groups;
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') for (const g of SENSOR_GROUPS) if (typeof parsed[g] === 'boolean') groups[g] = parsed[g];
  } catch { /* keep the defaults */ }
  return groups;
}

// True when this camera's room temperature and humidity come from the camera itself (the server then ignores its MQTT
// readings), so the tile and the chart show the camera's, not MQTT's.
export function usesCameraClimate(camera) {
  return camera?.sensor_source === SENSOR_SOURCE && parseSensorGroups(camera.sensor_groups).climate;
}

// True when this camera's room climate is switched OFF (MQTT and ESPHome both: the Room climate screen). A Nightlight Camera
// whose own climate switch is on ignores it, as on the server (backend/src/lib/climateSource.js climateOff).
export function climateOff(camera) {
  return camera?.climate_off === 1 && !usesCameraClimate(camera);
}

// True when an ESPHome sensor is chosen as this camera's room temperature or humidity (the server then ignores its MQTT
// topic, backend/src/lib/climateSource.js). The two ids are plain camera columns the camera list already carries. A
// Nightlight Camera with its own climate switch on wins over both, as on the server.
export function usesEsphomeClimate(camera) {
  return !usesCameraClimate(camera)
    && (Number.isInteger(camera?.climate_esphome_temp) || Number.isInteger(camera?.climate_esphome_humidity));
}

// The words for a poll status the server reports (cameraSensors.js liveSensors), as KEYS (#1282, phase 2b-2): the Sensors screen
// looks the phrase up with t() where it draws it. It was STATUS_TEXT, a map of finished English words; that screen is its only
// reader, so it became keys here rather than a second table.
export const STATUS_KEYS = {
  ok: tk('nightlightCamera.status.ok'),
  connecting: tk('nightlightCamera.status.connecting'),
  offline: tk('nightlightCamera.status.offline'),
  login_failed: tk('nightlightCamera.status.loginFailed'),
  wrong_device: tk('nightlightCamera.status.wrongDevice'),
  off: tk('nightlightCamera.status.off'),
};
