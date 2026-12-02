// A camera's room temperature and humidity can come from an ESPHome sensor instead of an MQTT topic.
//
// WHY (owner, 2026-12-02): an MQTT temperature sensor was unreliable and an ESPHome one in the same room was not. Until
// now ESPHome readings were only stored (as history) and nothing used them as room climate, so there was no way
// to use the better sensor on the night card, the chart or the warm/cool insight.
//
// HOW: this changes WHERE the numbers come from, not where they are kept. The sampler (lib/sensorSampler.js) writes the
// chosen sensor's value into sensor_readings under the camera's id, the table the night's climate average
// (sleepAnalysis.js nightClimate), the chart and the 30-day prune already read. Nothing downstream knows the source.
//
// ONE SOURCE PER CAMERA, NO FALLBACK (owner, 2026-12-02). Precedence: a Nightlight Camera whose climate switch is on
// (usesApiClimate), then an ESPHome sensor (this file), then the MQTT topic. A camera that uses ESPHome never also uses
// its MQTT topic, even while the ESPHome sensor is silent: a gap stays a gap, because a night that blends two sensors
// has an average nobody can interpret, and the sensor people switch to ESPHome to escape is the unreliable one.
//
// A KNOWN LIMIT, not a measurement: only temperature in °C or °F and humidity in % are read. ESPHome lets a sensor
// report another unit (K, for one); that is refused when the sensor is chosen rather than guessed at here.
import { getEsphomeLive } from './esphomeManager.js';
import { RANGES, usesApiClimate } from './nightlightCamera.js';

// How old an ESPHome value may be and still count as current. The same 15 minutes the MQTT sampler uses (sensorSampler.js
// FRESH_MS): an ESPHome sensor pushes on change and some report only every few minutes, so a tighter bound would turn a
// slow, healthy sensor into a gap. Chosen to match the MQTT rule so the two sources behave alike, not measured.
export const CLIMATE_ESPHOME_FRESH_MS = 15 * 60 * 1000;

// The device_class an ESPHome entity must carry to be offered. esphomeRoles.js guesses these two classes from the device
// class alone (never from the name), so this is the same recognition, and a sensor with no class set is not offered.
export const CLIMATE_CLASS = { temperature: 'temperature', humidity: 'humidity' };

// OFF: the owner can switch a camera's room climate off entirely, MQTT and ESPHome both (cameras.climate_off, db.js). The
// topic and the chosen sensors are kept, so switching back restores them. Not a source: it is the absence of one, and it
// does not apply to a Nightlight Camera whose own climate switch is on (that has its own screen and wins, as it always did).
export function climateOff(cam) {
  return cam?.climate_off === 1 && !usesApiClimate(cam);
}

// Both ids are plain integers or NULL (see the cameras.climate_esphome_* migration in db.js).
export function usesEsphomeClimate(cam) {
  return Number.isInteger(cam?.climate_esphome_temp) || Number.isInteger(cam?.climate_esphome_humidity);
}

// ESPHome writes "°C" or "°F"; some older configs write "ºC" (masculine ordinal) by mistake. Reading only the letters
// accepts both and nothing else ("K", "mV", "").
function temperatureUnit(unit) {
  const letters = String(unit ?? '').replace(/[^A-Za-z]/g, '').toUpperCase();
  return letters === 'C' || letters === 'F' ? letters : null;
}
const humidityUnitOk = (unit) => String(unit ?? '').trim() === '%';

// Whether a sensor with this class and unit can be a room-climate source at all. Used when it is chosen (so a sensor that
// could never be read is refused up front) and again at every sample (the entity's unit can change in the device's config).
export function climateEntityUsable(kind, deviceClass, unit) {
  if (deviceClass !== CLIMATE_CLASS[kind]) return false;
  return kind === 'temperature' ? temperatureUnit(unit) !== null : humidityUnitOk(unit);
}

// Celsius, rounded to 0.01 (a Fahrenheit sensor otherwise stores 20.555555555555557, which means nothing). Null when the
// unit is not one this reads or the result is not a plausible room temperature / humidity (the Nightlight Camera's limits:
// a sensor fault must not become a night's average).
export function normalise(kind, value, unit) {
  if (!Number.isFinite(value)) return null;
  let v = value;
  if (kind === 'temperature') {
    const u = temperatureUnit(unit);
    if (!u) return null;
    if (u === 'F') v = ((value - 32) * 5) / 9;
  } else if (!humidityUnitOk(unit)) {
    return null;
  }
  // The limits are checked on the value BEFORE rounding: rounding first accepted 85.004 °C as 85 and 100.004 % as 100,
  // values past the stated bounds (code review of #1259).
  const [lo, hi] = RANGES[kind];
  if (!(v >= lo && v <= hi)) return null;
  return Math.round(v * 100) / 100;
}

function one(kind, entityId, now, live) {
  if (!Number.isInteger(entityId)) return null;
  const l = live(entityId);
  // A value stamped in the future (a clock that stepped back) is not "fresh": it fails the same bound.
  if (!l || !(now - l.updatedAt >= 0 && now - l.updatedAt <= CLIMATE_ESPHOME_FRESH_MS)) return null;
  if (l.device_class !== CLIMATE_CLASS[kind]) return null;
  return normalise(kind, l.value, l.unit);
}

// What this camera's ESPHome sensors say right now, in °C and %. Each is null when that sensor is not chosen, not
// connected, has not reported, is stale, is not a usable unit or is outside the plausible range. `live` is a seam for tests.
export function esphomeClimateReading(cam, now = Date.now(), live = getEsphomeLive) {
  return {
    temperature: one('temperature', cam?.climate_esphome_temp, now, live),
    humidity: one('humidity', cam?.climate_esphome_humidity, now, live),
  };
}
