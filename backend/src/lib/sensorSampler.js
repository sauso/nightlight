import db from '../db.js';
import { logger } from './logger.js';
import { getReading } from './mqttClient.js';
import { usesApiClimate } from './nightlightCamera.js';
import { usesEsphomeClimate, esphomeClimateReading, climateOff } from './climateSource.js';

// Persists each camera's latest MQTT temperature/humidity reading over time so the app can chart
// trends (and, in Stage 2, correlate overnight warmth with wake-ups). MQTT readings are otherwise
// live-only (getReading in mqttClient keeps just the most recent value per topic in memory). This is
// the "sensor analytics" groundwork the sleep-tracking plan depends on.

const SAMPLE_INTERVAL_MS = 5 * 60 * 1000; // take a sample every 5 minutes
// Only record a reading the sensor actually published recently. getReading returns the last value it
// ever saw for a topic and holds it indefinitely, so a sensor that goes quiet would otherwise get its
// stale value re-recorded every tick — flat-lining the chart instead of showing a gap. 15 min covers
// missing a sample or two without treating a dead sensor as live.
const FRESH_MS = 15 * 60 * 1000;
const RETENTION_DAYS = 30;
const PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;

const insertReading = db.prepare(
  'INSERT INTO sensor_readings (camera_id, temperature, humidity) VALUES (?, ?, ?)'
);

// One pass: for every enabled camera with a temp/humidity topic, record a row if its latest reading
// is fresh and has at least one of temperature/humidity. Returns how many rows were written.
export function sampleSensorReadings(now = Date.now()) {
  let cams;
  try {
    // A camera with an ESPHome climate sensor chosen is selected even with no MQTT topic (it never needs one).
    cams = db
      .prepare(
        `SELECT id, mqtt_topic, sensor_source, sensor_groups, climate_esphome_temp, climate_esphome_humidity, climate_off FROM cameras
           WHERE ((mqtt_topic IS NOT NULL AND mqtt_topic != '')
                  OR climate_esphome_temp IS NOT NULL OR climate_esphome_humidity IS NOT NULL)
             AND (disabled IS NULL OR disabled = 0)`
      )
      .all();
  } catch {
    return 0;
  }
  let written = 0;
  for (const cam of cams) {
    // A Nightlight Camera whose own climate switch is on has ONE climate source, its API (lib/cameraSensors.js): this
    // camera is skipped whether or not the API answered just now, so a night never mixes two sources or counts a
    // five-minute slot twice. Switching the climate group off hands the camera back to MQTT.
    if (usesApiClimate(cam)) continue;
    // Room climate switched OFF for this camera (lib/climateSource.js): neither its MQTT topic nor an ESPHome sensor is read.
    if (climateOff(cam)) continue;
    // An ESPHome sensor chosen for this camera is its ONE source (lib/climateSource.js): the MQTT topic is not read
    // while it is set, even if the sensor is silent right now (a gap, never a blend of two sensors).
    if (usesEsphomeClimate(cam)) {
      const e = esphomeClimateReading(cam, now);
      if (e.temperature === null && e.humidity === null) continue;
      try {
        insertReading.run(cam.id, e.temperature, e.humidity);
        written++;
      } catch {
        /* a single bad insert shouldn't stop the rest */
      }
      continue;
    }
    if (!cam.mqtt_topic) continue;
    const r = getReading(cam.mqtt_topic);
    if (!r || now - (r.receivedAt || 0) > FRESH_MS) continue;
    const temperature = typeof r.temperature === 'number' ? r.temperature : null;
    const humidity = typeof r.humidity === 'number' ? r.humidity : null;
    if (temperature === null && humidity === null) continue;
    try {
      insertReading.run(cam.id, temperature, humidity);
      written++;
    } catch {
      /* a single bad insert shouldn't stop the rest */
    }
  }
  return written;
}

export function pruneSensorReadings() {
  try {
    const { changes } = db
      .prepare("DELETE FROM sensor_readings WHERE created_at < datetime('now', ?)")
      .run(`-${RETENTION_DAYS} days`);
    if (changes > 0) logger.info(`[sensors] Pruned ${changes} reading(s) older than ${RETENTION_DAYS} days.`);
  } catch {
    /* ignore */
  }
}

let sampleTimer = null;
let pruneTimer = null;

// Start the periodic sampler + a daily prune. Idempotent — safe to call once at startup.
export function startSensorSampler() {
  if (sampleTimer) return;
  sampleSensorReadings();
  pruneSensorReadings();
  sampleTimer = setInterval(sampleSensorReadings, SAMPLE_INTERVAL_MS);
  pruneTimer = setInterval(pruneSensorReadings, PRUNE_INTERVAL_MS);
  logger.info(
    `[sensors] Sampling temperature/humidity every ${SAMPLE_INTERVAL_MS / 60000} min, keeping ${RETENTION_DAYS} days.`
  );
}

// Stop both timers. Idempotent, and safe when it was never started.
//
// ⚠️ THIS EXISTS BECAUSE A START WITH NO STOP IS HOW ISSUE #278 HAPPENED (see #286). The activity
// tracker had exactly this shape and it cost the test suite: an interval nothing could clear meant
// `node --test` could never exit, which was papered over with `--test-force-exit`, and that flag then
// cancelled a third of the suite on a contended runner while reporting `fail 0`. Nothing calls
// `startSensorSampler()` in a test at all today, which is the only reason this module never did the
// same — an absence, not a safeguard.
//
// shutdown() in index.js calls this alongside the detectors and the activity tracker.
export function stopSensorSampler() {
  clearInterval(sampleTimer);
  clearInterval(pruneTimer);
  // Nulled, not merely cleared: `startSensorSampler` guards on `if (sampleTimer) return`, so a stale
  // handle here would make every later restart a silent no-op.
  sampleTimer = null;
  pruneTimer = null;
}
