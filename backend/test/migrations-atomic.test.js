// A migration that fails partway must leave the schema exactly as it was, not half-applied.
//
// The migrations at the bottom of db.js are groups of ALTER TABLE statements behind a single
// sentinel-column check. Every db.exec used to autocommit on its own, so an interruption — power loss,
// an OOM kill, a `docker stop` landing mid-upgrade — could leave a group half applied permanently:
//
//   • Sentinel added LAST (the activity_samples group): the next boot re-runs the first ALTER and
//     throws `duplicate column name` AT MODULE LOAD, before the server starts, on every restart. The
//     install is bricked and needs manual sqlite3 surgery.
//   • Sentinel added FIRST (ntfy and about a dozen others): the guard is true forever, the remaining
//     columns never arrive, db.js loads "fine", and it surfaces later as `no such column`.
//
// See issue #258. The fix wraps the whole schema section in one transaction, so a boot either brings
// the schema fully up to date or leaves it untouched and retries next time.
//
// ⚠️ WHAT THIS TEST CAN AND CANNOT SHOW. The fix PREVENTS a torn schema; it does not REPAIR one that
// already exists. So a test that hand-builds a torn database and expects db.js to heal it would fail
// with the fix in place and prove nothing. What is testable is the thing that actually changed: make a
// migration fail partway and check whether the statements that ran BEFORE the failure survived.
//
// db.js is a singleton that runs its schema work once at import, so each scenario runs in a CHILD
// PROCESS against its own DATA_DIR — re-importing in this process would be a no-op.
import { test, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';

// A URL, not a path: import() on Windows rejects a bare drive-letter path.
const DB_JS_URL = new URL('../src/db.js', import.meta.url).href;

const dirs = [];
function freshDir() {
  const d = mkdtempSync(join(tmpdir(), 'nl-mig-'));
  dirs.push(d);
  return d;
}

after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// #553 phase 2a: db.js on a fresh data directory creates its database in private/.
const dbFile = (dir) => join(dir, 'private', 'babymonitor.db');

// Import db.js in a child process with DATA_DIR pointed at `dir`. Returns the exit status and stderr,
// so a scenario can assert that a boot failed as well as what it left behind.
function bootDbJs(dir) {
  const script = join(dir, 'boot.mjs');
  writeFileSync(script, `import(${JSON.stringify(DB_JS_URL)}).then(() => process.exit(0));\n`);
  const r = spawnSync(process.execPath, [script], {
    env: { ...process.env, DATA_DIR: dir },
    encoding: 'utf8',
  });
  return { status: r.status, stderr: r.stderr || '' };
}

const columnsOf = (dir, table) => {
  const db = new Database(dbFile(dir));
  try {
    return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  } finally {
    db.close();
  }
};

describe('sound percentile diagnostic migration', () => {
  test('upgrades an old activity table, leaves historical values NULL, and is idempotent', () => {
    const dir = freshDir();
    assert.equal(bootDbJs(dir).status, 0);
    const full = columnsOf(dir, 'activity_samples');
    // The last four are #1394's slow room level, its own group with its own sentinel.
    const diagnostics = ['sound_p75', 'sound_p90', 'sound_sd', 'sound_db_floor', 'sound_db_p10', 'sound_db_hist', 'sound_silent_windows'];
    const types = { sound_db_hist: 'BLOB', sound_silent_windows: 'INTEGER' };
    {
      const db = new Database(dbFile(dir));
      try {
        // Rewind the actual table, rather than booting today's schema twice and calling it an upgrade.
        // Remove the older motion group's last-added sentinel AND its companion so it can rerun too.
        for (const col of [...diagnostics, 'motion_out_peak', 'motion_out_level']) {
          db.exec(`ALTER TABLE activity_samples DROP COLUMN ${col}`);
        }
        db.exec("INSERT INTO cameras (id, name, rtsp_url, mediamtx_path) VALUES ('old-cam', 'Old', 'rtsp://example/stream', 'old')");
        db.exec(`INSERT INTO activity_samples (camera_id, bucket_start, sound_level, sound_peak, sound_windows)
                 VALUES ('old-cam', '2026-09-01 00:00:00', 3, 8, 300)`);
      } finally {
        db.close();
      }
    }
    const old = columnsOf(dir, 'activity_samples');
    for (const col of [...diagnostics, 'motion_out_peak']) assert.ok(!old.includes(col));

    for (let bootNumber = 1; bootNumber <= 2; bootNumber++) {
      const boot = bootDbJs(dir);
      assert.equal(boot.status, 0, `upgrade/reboot ${bootNumber}: ${boot.stderr}`);
      assert.deepEqual(columnsOf(dir, 'activity_samples').sort(), [...full].sort());
      const db = new Database(dbFile(dir));
      try {
        // Derived from the schema diff, not the hand-typed `diagnostics` list above — a future
        // column added to this same migration group is checked automatically, the PRAGMA tripwire
        // this repo's own CLAUDE.md asks for (a hand-written list can't catch what it never named).
        const info = db.prepare('PRAGMA table_info(activity_samples)').all();
        const companionGroup = ['motion_out_level', 'motion_out_peak'];
        const thisGroupsColumns = full.filter((c) => !old.includes(c) && !companionGroup.includes(c));
        assert.deepEqual([...thisGroupsColumns].sort(), [...diagnostics].sort());
        for (const col of thisGroupsColumns) {
          const definition = info.find((c) => c.name === col);
          assert.equal(definition.type, types[col] ?? 'REAL', col);
          assert.equal(definition.notnull, 0);
          assert.equal(definition.dflt_value, null);
        }
        assert.deepEqual(db.prepare(`SELECT sound_level, sound_peak, sound_windows, ${diagnostics.join(', ')}
                                    FROM activity_samples WHERE camera_id = 'old-cam'`).get(), {
          sound_level: 3, sound_peak: 8, sound_windows: 300,
          ...Object.fromEntries(diagnostics.map((c) => [c, null])),
        });
      } finally {
        db.close();
      }
    }
  });
});

describe('issue #501 columns: sleep_nights.in_bed_at and bed_transitions.wrong_reason', () => {
  // Each is in BOTH the literal CREATE TABLE (fresh installs) and a guarded ALTER (upgrades). A fresh
  // boot cannot tell the two apart — the ALTER would quietly cover a missing CREATE — so this rewinds a
  // real database to before the columns existed and proves the ALTER path brings them back, with old
  // rows NULL rather than invented, and that a second boot is a clean no-op.
  test('an existing install gains both columns on upgrade, nullable, and a reboot changes nothing', () => {
    const dir = freshDir();
    assert.equal(bootDbJs(dir).status, 0);
    const full = { sleep_nights: columnsOf(dir, 'sleep_nights'), bed_transitions: columnsOf(dir, 'bed_transitions') };
    assert.ok(full.sleep_nights.includes('in_bed_at'), 'a fresh install has in_bed_at');
    assert.ok(full.bed_transitions.includes('wrong_reason'), 'a fresh install has wrong_reason');
    {
      const db = new Database(dbFile(dir));
      try {
        db.exec('ALTER TABLE sleep_nights DROP COLUMN in_bed_at');
        db.exec('ALTER TABLE bed_transitions DROP COLUMN wrong_reason');
        db.exec(`INSERT INTO sleep_nights (child_id, night_date, window_start, window_end, status, onset_at)
                 VALUES ('old-kid', '2026-09-01', '2026-09-01 09:30:00', '2026-09-01 21:00:00', 'ok', '2026-09-01 09:40:00')`);
        db.exec(`INSERT INTO bed_transitions (camera_id, type, created_at, verdict)
                 VALUES ('old-cam', 'out_of_bed', '2026-09-01 10:00:00', 'wrong')`);
      } finally {
        db.close();
      }
    }
    assert.ok(!columnsOf(dir, 'sleep_nights').includes('in_bed_at'), 'setup: rewound');
    assert.ok(!columnsOf(dir, 'bed_transitions').includes('wrong_reason'), 'setup: rewound');

    for (let bootNumber = 1; bootNumber <= 2; bootNumber++) {
      const boot = bootDbJs(dir);
      assert.equal(boot.status, 0, `upgrade/reboot ${bootNumber}: ${boot.stderr}`);
      for (const table of ['sleep_nights', 'bed_transitions']) {
        assert.deepEqual(columnsOf(dir, table).sort(), [...full[table]].sort(), `${table} after boot ${bootNumber}`);
      }
      const db = new Database(dbFile(dir));
      try {
        for (const [table, col] of [['sleep_nights', 'in_bed_at'], ['bed_transitions', 'wrong_reason']]) {
          const def = db.prepare(`PRAGMA table_info(${table})`).all().find((c) => c.name === col);
          assert.equal(def.type, 'TEXT');
          assert.equal(def.notnull, 0, `${col} must be nullable — "unknown" is a real answer`);
          assert.equal(def.dflt_value, null);
        }
        assert.equal(db.prepare("SELECT in_bed_at FROM sleep_nights WHERE child_id = 'old-kid'").get().in_bed_at, null);
        assert.equal(db.prepare("SELECT wrong_reason FROM bed_transitions WHERE camera_id = 'old-cam'").get().wrong_reason, null);
      } finally {
        db.close();
      }
    }
  });
});

describe('#361 sleep_nights.scoring_context', () => {
  // Same shape as the #501 test above, for the same reason: the column is in the literal CREATE TABLE (fresh
  // installs) AND a guarded ALTER (upgrades), and a fresh boot cannot tell them apart. Rewinding a real
  // database proves the ALTER path, that a night stored before the upgrade reads NULL ("unknown provenance",
  // never invented: nothing recorded which camera scored it) and that a second boot changes nothing.
  test('an existing install gains the column on upgrade, TEXT, nullable, no default, old rows NULL', () => {
    const dir = freshDir();
    assert.equal(bootDbJs(dir).status, 0);
    const full = columnsOf(dir, 'sleep_nights');
    assert.ok(full.includes('scoring_context'), 'a fresh install has scoring_context');
    {
      const db = new Database(dbFile(dir));
      try {
        db.exec('ALTER TABLE sleep_nights DROP COLUMN scoring_context');
        db.exec(`INSERT INTO sleep_nights (child_id, night_date, window_start, window_end, status, asleep_minutes)
                 VALUES ('old-kid', '2026-09-01', '2026-09-01 09:30:00', '2026-09-01 21:00:00', 'ok', 600)`);
      } finally {
        db.close();
      }
    }
    assert.ok(!columnsOf(dir, 'sleep_nights').includes('scoring_context'), 'setup: rewound');

    for (let bootNumber = 1; bootNumber <= 2; bootNumber++) {
      const boot = bootDbJs(dir);
      assert.equal(boot.status, 0, `upgrade/reboot ${bootNumber}: ${boot.stderr}`);
      assert.deepEqual(columnsOf(dir, 'sleep_nights').sort(), [...full].sort(), `sleep_nights after boot ${bootNumber}`);
      const db = new Database(dbFile(dir));
      try {
        const def = db.prepare('PRAGMA table_info(sleep_nights)').all().find((c) => c.name === 'scoring_context');
        assert.equal(def.type, 'TEXT');
        assert.equal(def.notnull, 0, 'nullable: NULL is the honest answer for every night stored before this column');
        assert.equal(def.dflt_value, null, 'no default: a default would invent a context for old rows');
        const old = db.prepare("SELECT scoring_context, asleep_minutes FROM sleep_nights WHERE child_id = 'old-kid'").get();
        assert.equal(old.scoring_context, null, 'no backfill');
        assert.equal(old.asleep_minutes, 600, 'and the old night is otherwise untouched');
      } finally {
        db.close();
      }
    }
  });
});

describe('#700 sleep_nights.wake_unconfirmed_at', () => {
  // The same shape as the #361 test above: the column is in the literal CREATE TABLE (fresh installs) AND a guarded
  // ALTER (upgrades). Rewinding a real database proves the ALTER path, that a night stored before the upgrade reads
  // NULL (never flagged: whether an old night would have been depends on the history it had then, so nothing is
  // backfilled) and that a second boot changes nothing. NULL is what the lead test's history reads as "use wake_at".
  test('an existing install gains the column on upgrade, TEXT, nullable, no default, old rows NULL, twice harmless', () => {
    const dir = freshDir();
    assert.equal(bootDbJs(dir).status, 0);
    const full = columnsOf(dir, 'sleep_nights');
    assert.ok(full.includes('wake_unconfirmed_at'), 'a fresh install has wake_unconfirmed_at');
    {
      const db = new Database(dbFile(dir));
      try {
        db.exec('ALTER TABLE sleep_nights DROP COLUMN wake_unconfirmed_at');
        db.exec(`INSERT INTO sleep_nights (child_id, night_date, window_start, window_end, status, wake_at, asleep_minutes)
                 VALUES ('old-kid', '2026-09-01', '2026-09-01 09:30:00', '2026-09-01 21:00:00', 'ok', '2026-09-01 10:30:00', 50)`);
      } finally {
        db.close();
      }
    }
    assert.ok(!columnsOf(dir, 'sleep_nights').includes('wake_unconfirmed_at'), 'setup: rewound');

    for (let bootNumber = 1; bootNumber <= 2; bootNumber++) {
      const boot = bootDbJs(dir);
      assert.equal(boot.status, 0, `upgrade/reboot ${bootNumber}: ${boot.stderr}`);
      assert.deepEqual(columnsOf(dir, 'sleep_nights').sort(), [...full].sort(), `sleep_nights after boot ${bootNumber}`);
      const db = new Database(dbFile(dir));
      try {
        const def = db.prepare('PRAGMA table_info(sleep_nights)').all().find((c) => c.name === 'wake_unconfirmed_at');
        assert.equal(def.type, 'TEXT');
        assert.equal(def.notnull, 0, 'nullable: NULL is "not flagged", the honest answer for every older night');
        assert.equal(def.dflt_value, null, 'no default: a default would flag old nights');
        const old = db.prepare("SELECT wake_unconfirmed_at, wake_at, asleep_minutes FROM sleep_nights WHERE child_id = 'old-kid'").get();
        assert.equal(old.wake_unconfirmed_at, null, 'no backfill');
        assert.equal(old.wake_at, '2026-09-01 10:30:00', 'and the old night is otherwise untouched');
        assert.equal(old.asleep_minutes, 50);
      } finally {
        db.close();
      }
    }
  });
});

describe('sleep_nights.stir_minutes and sleep_nights.summary_facts (the stored night facts)', () => {
  // The #917 shape below, for the two columns the sleep score plan's phase 1a adds: each has its OWN guard (db.js), so
  // an install with one and not the other gains the missing one alone. NULL is "not known" for every night stored
  // before the columns: nothing is backfilled (the per-minute samples behind an old night may be gone), and a default
  // of 0 would claim a night with no stirring that nobody measured.
  const COLS = { stir_minutes: 'INTEGER', summary_facts: 'TEXT' };
  for (const drop of [['stir_minutes', 'summary_facts'], ['stir_minutes'], ['summary_facts']]) {
    test(`an install without ${drop.join(' and ')} gains ${drop.length > 1 ? 'them' : 'it'} on upgrade; nullable, no default, old rows NULL, twice harmless`, () => {
      const dir = freshDir();
      assert.equal(bootDbJs(dir).status, 0);
      const full = columnsOf(dir, 'sleep_nights');
      for (const c of Object.keys(COLS)) assert.ok(full.includes(c), `a fresh install has ${c}`);
      {
        const db = new Database(dbFile(dir));
        try {
          for (const c of drop) db.exec(`ALTER TABLE sleep_nights DROP COLUMN ${c}`);
          db.exec(`INSERT INTO sleep_nights (child_id, night_date, window_start, window_end, status, wake_count, asleep_minutes)
                   VALUES ('old-kid', '2026-09-01', '2026-09-01 09:30:00', '2026-09-01 21:00:00', 'ok', 2, 50)`);
        } finally {
          db.close();
        }
      }
      for (const c of drop) assert.ok(!columnsOf(dir, 'sleep_nights').includes(c), `setup: ${c} rewound`);

      for (let bootNumber = 1; bootNumber <= 2; bootNumber++) {
        const boot = bootDbJs(dir);
        assert.equal(boot.status, 0, `upgrade/reboot ${bootNumber}: ${boot.stderr}`);
        assert.deepEqual(columnsOf(dir, 'sleep_nights').sort(), [...full].sort(), `sleep_nights after boot ${bootNumber}`);
        const db = new Database(dbFile(dir));
        try {
          for (const [c, type] of Object.entries(COLS)) {
            const def = db.prepare('PRAGMA table_info(sleep_nights)').all().find((x) => x.name === c);
            assert.equal(def.type, type, c);
            assert.equal(def.notnull, 0, `${c}: nullable, NULL is "not known"`);
            assert.equal(def.dflt_value, null, `${c}: no default, a default would invent facts for old nights`);
          }
          const old = db.prepare("SELECT stir_minutes, summary_facts, wake_count, asleep_minutes FROM sleep_nights WHERE child_id = 'old-kid'").get();
          assert.deepEqual(old, { stir_minutes: null, summary_facts: null, wake_count: 2, asleep_minutes: 50 },
            'no backfill, and the old night is otherwise untouched');
        } finally {
          db.close();
        }
      }
    });
  }
});

describe('#917 sleep_nights.wake_at_sensor and sleep_nights.sensor_rejects', () => {
  // The same shape as the #700 test above, with one thing more: each column has its OWN guard (db.js), so an install
  // that has one of them and not the other (a boot interrupted between two releases' ALTERs would be the way) gains the
  // missing one alone. Proved by rewinding both, and then each one by itself. NULL is "no sensor data when stored", the
  // honest answer for every night stored before the columns: nothing is backfilled.
  const COLS = { wake_at_sensor: 'TEXT', sensor_rejects: 'INTEGER' };
  for (const drop of [['wake_at_sensor', 'sensor_rejects'], ['wake_at_sensor'], ['sensor_rejects']]) {
    test(`an install without ${drop.join(' and ')} gains ${drop.length > 1 ? 'them' : 'it'} on upgrade; nullable, no default, old rows NULL, twice harmless`, () => {
      const dir = freshDir();
      assert.equal(bootDbJs(dir).status, 0);
      const full = columnsOf(dir, 'sleep_nights');
      for (const c of Object.keys(COLS)) assert.ok(full.includes(c), `a fresh install has ${c}`);
      {
        const db = new Database(dbFile(dir));
        try {
          for (const c of drop) db.exec(`ALTER TABLE sleep_nights DROP COLUMN ${c}`);
          db.exec(`INSERT INTO sleep_nights (child_id, night_date, window_start, window_end, status, wake_at, asleep_minutes)
                   VALUES ('old-kid', '2026-09-01', '2026-09-01 09:30:00', '2026-09-01 21:00:00', 'ok', '2026-09-01 10:30:00', 50)`);
        } finally {
          db.close();
        }
      }
      for (const c of drop) assert.ok(!columnsOf(dir, 'sleep_nights').includes(c), `setup: ${c} rewound`);

      for (let bootNumber = 1; bootNumber <= 2; bootNumber++) {
        const boot = bootDbJs(dir);
        assert.equal(boot.status, 0, `upgrade/reboot ${bootNumber}: ${boot.stderr}`);
        assert.deepEqual(columnsOf(dir, 'sleep_nights').sort(), [...full].sort(), `sleep_nights after boot ${bootNumber}`);
        const db = new Database(dbFile(dir));
        try {
          for (const [c, type] of Object.entries(COLS)) {
            const def = db.prepare('PRAGMA table_info(sleep_nights)').all().find((x) => x.name === c);
            assert.equal(def.type, type, c);
            assert.equal(def.notnull, 0, `${c}: nullable, NULL is "no sensor data"`);
            assert.equal(def.dflt_value, null, `${c}: no default, a default would invent a shadow for old nights`);
          }
          const old = db.prepare("SELECT wake_at_sensor, sensor_rejects, wake_at, asleep_minutes FROM sleep_nights WHERE child_id = 'old-kid'").get();
          assert.deepEqual(old, { wake_at_sensor: null, sensor_rejects: null, wake_at: '2026-09-01 10:30:00', asleep_minutes: 50 },
            'no backfill, and the old night is otherwise untouched');
        } finally {
          db.close();
        }
      }
    });
  }
});

describe('naps (#1412)', () => {
  test('a database from before the table gains it, and later boots keep the naps', () => {
    const dir = freshDir();
    assert.equal(bootDbJs(dir).status, 0);
    const full = columnsOf(dir, 'naps');
    const inDb = (fn) => { const db = new Database(dbFile(dir)); try { return fn(db); } finally { db.close(); } };
    inDb((db) => { db.exec('DROP TABLE naps'); db.exec("INSERT INTO children (id, name) VALUES ('kid', 'A child')"); });
    assert.deepEqual(columnsOf(dir, 'naps'), [], 'setup: an install from before the table');
    assert.equal(bootDbJs(dir).status, 0);
    assert.deepEqual(columnsOf(dir, 'naps'), full);
    inDb((db) => db.exec("INSERT INTO naps (id, child_id, started_at) VALUES ('n', 'kid', '2026-07-15 01:00:00')"));
    assert.equal(bootDbJs(dir).status, 0);
    inDb((db) => {
      assert.equal(db.prepare('SELECT started_at FROM naps').get().started_at, '2026-07-15 01:00:00');
      assert.throws(() => db.exec("INSERT INTO naps (id, child_id, started_at) VALUES ('n2', 'kid', '2026-07-15 02:00:00')"), /UNIQUE/, 'the one-running-nap index came with the upgrade');
    });
  });
});

describe('sleep_reviews.nobody_in_bed ("no one was in the bed")', () => {
  // Plan review R6. The loop beside this migration adds its columns as a bare INTEGER, which leaves every
  // EXISTING review NULL — a third state that `nobody_in_bed = 1` / `= 0` in SQL silently fails to match.
  // This rewinds a real database to before the column, with a review that already exists, and proves
  // the upgrade leaves that review as 0 ("not said") with the column NOT NULL DEFAULT 0, not NULL.
  test('an existing review gains the column as 0, NOT NULL DEFAULT 0, and a reboot changes nothing', () => {
    const dir = freshDir();
    assert.equal(bootDbJs(dir).status, 0);
    const full = columnsOf(dir, 'sleep_reviews');
    assert.ok(full.includes('nobody_in_bed'), 'a fresh install has it');
    {
      const db = new Database(dbFile(dir));
      try {
        db.exec('ALTER TABLE sleep_reviews DROP COLUMN nobody_in_bed');
        db.exec(`INSERT INTO sleep_reviews (child_id, night_date, true_wake_at, dismissed)
                 VALUES ('old-kid', '2026-09-01', '2026-09-01 20:00:00', 0)`);
      } finally {
        db.close();
      }
    }
    assert.ok(!columnsOf(dir, 'sleep_reviews').includes('nobody_in_bed'), 'setup: rewound');

    for (let bootNumber = 1; bootNumber <= 2; bootNumber++) {
      const boot = bootDbJs(dir);
      assert.equal(boot.status, 0, `upgrade/reboot ${bootNumber}: ${boot.stderr}`);
      assert.deepEqual(columnsOf(dir, 'sleep_reviews').sort(), [...full].sort(), `after boot ${bootNumber}`);
      const db = new Database(dbFile(dir));
      try {
        const def = db.prepare('PRAGMA table_info(sleep_reviews)').all().find((c) => c.name === 'nobody_in_bed');
        assert.equal(def.type, 'INTEGER');
        assert.equal(def.notnull, 1, 'NOT NULL: there is no third "never asked" state');
        assert.equal(def.dflt_value, '0');
        const old = db.prepare("SELECT nobody_in_bed, true_wake_at FROM sleep_reviews WHERE child_id = 'old-kid'").get();
        assert.equal(old.nobody_in_bed, 0, 'the review that existed before the upgrade reads "not said", not NULL');
        assert.equal(old.true_wake_at, '2026-09-01 20:00:00', 'and keeps its answer');
      } finally {
        db.close();
      }
    }
  });
});

describe('sleep_reviews.true_in_bed_at and true_in_bed_transition_id (in bed separate from asleep)', () => {
  // Added 2026-09-30. Each is in the literal CREATE TABLE (fresh installs) AND a guarded ALTER (upgrades),
  // so this rewinds a real database to before them, with a review that already exists, and proves the
  // upgrade path: the TEXT timestamp gets its OWN ALTER (the loop beside it emits INTEGER, plan review R5),
  // both come back nullable with no default, the old review reads NULL for both (no review before this
  // ever recorded a put-down, and none may be invented), and a second boot changes nothing.
  test('an existing review gains both columns, typed and nullable, and a reboot changes nothing', () => {
    const dir = freshDir();
    assert.equal(bootDbJs(dir).status, 0);
    const full = columnsOf(dir, 'sleep_reviews');
    assert.ok(full.includes('true_in_bed_at') && full.includes('true_in_bed_transition_id'), 'a fresh install has both');
    {
      const db = new Database(dbFile(dir));
      try {
        db.exec('ALTER TABLE sleep_reviews DROP COLUMN true_in_bed_at');
        db.exec('ALTER TABLE sleep_reviews DROP COLUMN true_in_bed_transition_id');
        db.exec(`INSERT INTO sleep_reviews (child_id, night_date, true_onset_at, true_onset_transition_id)
                 VALUES ('old-kid', '2026-09-29', '2026-09-29 08:49:00', 41)`);
      } finally {
        db.close();
      }
    }
    const rewound = columnsOf(dir, 'sleep_reviews');
    assert.ok(!rewound.includes('true_in_bed_at') && !rewound.includes('true_in_bed_transition_id'), 'setup: rewound');

    for (let bootNumber = 1; bootNumber <= 2; bootNumber++) {
      const boot = bootDbJs(dir);
      assert.equal(boot.status, 0, `upgrade/reboot ${bootNumber}: ${boot.stderr}`);
      assert.deepEqual(columnsOf(dir, 'sleep_reviews').sort(), [...full].sort(), `after boot ${bootNumber}`);
      const db = new Database(dbFile(dir));
      try {
        const info = db.prepare('PRAGMA table_info(sleep_reviews)').all();
        for (const [col, type] of [['true_in_bed_at', 'TEXT'], ['true_in_bed_transition_id', 'INTEGER']]) {
          const def = info.find((c) => c.name === col);
          assert.equal(def.type, type, `${col} is ${type}`);
          assert.equal(def.notnull, 0, `${col} must be nullable: "not said" is the answer for every old review`);
          assert.equal(def.dflt_value, null);
        }
        const old = db.prepare("SELECT * FROM sleep_reviews WHERE child_id = 'old-kid'").get();
        assert.equal(old.true_in_bed_at, null, 'an old onset is NOT reinterpreted as a put-down');
        assert.equal(old.true_in_bed_transition_id, null);
        assert.equal(old.true_onset_at, '2026-09-29 08:49:00', 'and the old answer is kept exactly');
        assert.equal(old.true_onset_transition_id, 41);
      } finally {
        db.close();
      }
    }
  });
});

describe('a migration group that fails partway', () => {
  test('leaves none of its columns behind', () => {
    const dir = freshDir();

    // 1. A normal, fully-migrated install.
    assert.equal(bootDbJs(dir).status, 0, 'baseline boot should succeed');
    assert.ok(columnsOf(dir, 'settings').includes('ntfy_enabled'), 'baseline should have the ntfy group');

    // 2. Rewind to before the ntfy migration, then plant a collision: put ONE of the group's later
    //    columns back by hand. This is what an interrupted upgrade leaves behind, and it is also the
    //    cleanest way to make the group fail at a known point — the guard keys on `ntfy_enabled`, which
    //    is absent, so the group runs, adds `ntfy_enabled`, then hits `ntfy_server_url` and throws.
    {
      const db = new Database(dbFile(dir));
      for (const col of ['ntfy_enabled', 'ntfy_server_url', 'ntfy_topic', 'ntfy_token', 'ntfy_username', 'ntfy_password']) {
        db.exec(`ALTER TABLE settings DROP COLUMN ${col}`);
      }
      db.exec("ALTER TABLE settings ADD COLUMN ntfy_server_url TEXT NOT NULL DEFAULT 'https://ntfy.sh'");
      db.close();
    }

    const before = columnsOf(dir, 'settings');
    assert.ok(!before.includes('ntfy_enabled'), 'setup: the sentinel must be absent so the group runs');
    assert.ok(before.includes('ntfy_server_url'), 'setup: the collision column must be present');

    // 3. Boot again. The group runs and throws partway, so the boot must fail — that part is true with
    //    or without the fix, and is only a precondition.
    const boot = bootDbJs(dir);
    assert.notEqual(boot.status, 0, 'the boot should have failed on the duplicate column');
    assert.match(boot.stderr, /duplicate column name/i, `unexpected failure: ${boot.stderr.slice(0, 300)}`);

    // 4. THE ASSERTION THAT DISCRIMINATES. `ntfy_enabled` was added successfully before the throw.
    //    Without the transaction it autocommits and survives — and because the guard keys on it, the
    //    group is now skipped forever and the remaining columns never arrive: silently, permanently
    //    broken. With the transaction the whole attempt rolls back, so the schema is exactly as it was
    //    and a later boot can complete it once the collision is resolved.
    const after_ = columnsOf(dir, 'settings');
    assert.ok(
      !after_.includes('ntfy_enabled'),
      'a failed migration left its sentinel column committed — the group will now be skipped forever'
    );
    assert.deepEqual(
      after_, before,
      'a failed migration changed the schema; it must leave it exactly as it was'
    );
  });

  test('a normal boot is unaffected, and is still idempotent', () => {
    // The control. If the transaction ever broke ordinary startup, or stopped the schema being applied
    // at all, the case above would pass for the wrong reason.
    const dir = freshDir();
    assert.equal(bootDbJs(dir).status, 0);
    const first = columnsOf(dir, 'settings');
    assert.ok(first.includes('ntfy_enabled') && first.includes('ntfy_password'));

    assert.equal(bootDbJs(dir).status, 0, 'a second boot must be a clean no-op');
    assert.deepEqual(columnsOf(dir, 'settings'), first, 'a second boot changed the schema');
  });

  test('an old database is still upgraded in full', () => {
    // Same shape as a real upgrade: drop a whole group cleanly (no collision) and boot. Everything
    // should come back. This is what proves the transaction commits rather than silently rolling back.
    const dir = freshDir();
    assert.equal(bootDbJs(dir).status, 0);
    const full = columnsOf(dir, 'settings');

    {
      const db = new Database(dbFile(dir));
      for (const col of ['ntfy_enabled', 'ntfy_server_url', 'ntfy_topic', 'ntfy_token', 'ntfy_username', 'ntfy_password']) {
        db.exec(`ALTER TABLE settings DROP COLUMN ${col}`);
      }
      db.close();
    }
    assert.ok(!columnsOf(dir, 'settings').includes('ntfy_enabled'), 'setup: group removed');

    assert.equal(bootDbJs(dir).status, 0, 'upgrading an old database should succeed');
    // Sorted: SQLite appends re-added columns at the end, so the ORDER differs from a database that
    // never lost them. Only the set matters — nothing reads settings positionally.
    assert.deepEqual(
      columnsOf(dir, 'settings').sort(), [...full].sort(),
      'the upgrade did not restore every column'
    );
  });
});
