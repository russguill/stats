// D1 helpers. The schema is created on first use so nothing has to be applied by hand.

import { CHALLENGE_SCHEMA } from './challenges.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS days (
    date TEXT PRIMARY KEY, steps INTEGER, step_goal INTEGER, intensity_min INTEGER,
    intensity_goal INTEGER, active_kcal INTEGER, resting_hr INTEGER, stress_avg INTEGER,
    bb_high INTEGER, bb_latest INTEGER, sleep_score INTEGER, sleep_seconds INTEGER,
    hrv_avg INTEGER, hrv_status TEXT, workout_count INTEGER, workout_seconds INTEGER,
    workout_load REAL, pillars TEXT, score INTEGER, updated_at TEXT,
    weight_g REAL, body_fat REAL, bmi REAL)`,
  `CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY, date TEXT, name TEXT, type TEXT, duration_s REAL,
    aerobic_te REAL, anaerobic_te REAL, avg_hr REAL)`,
  `CREATE INDEX IF NOT EXISTS activities_date ON activities(date)`,
  `CREATE TABLE IF NOT EXISTS raw (endpoint TEXT PRIMARY KEY, fetched_at TEXT, body TEXT)`,
  `CREATE TABLE IF NOT EXISTS state (k TEXT PRIMARY KEY, v TEXT)`,
  `CREATE TABLE IF NOT EXISTS goals (
    week_start TEXT, kind TEXT, target REAL, status TEXT, updated_at TEXT,
    PRIMARY KEY (week_start, kind))`,
  ...CHALLENGE_SCHEMA,
];

export const DAY_FIELDS = [
  'steps', 'step_goal', 'intensity_min', 'intensity_goal', 'active_kcal', 'resting_hr',
  'stress_avg', 'bb_high', 'bb_latest', 'sleep_score', 'sleep_seconds', 'hrv_avg', 'hrv_status',
  'weight_g', 'body_fat', 'bmi',
];

// Columns added after the first version. Existing databases get them on the next run.
const ADDED_COLUMNS = ['weight_g REAL', 'body_fat REAL', 'bmi REAL'];

let schemaReady = false;

export async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  const { results } = await db.prepare('PRAGMA table_info(days)').all();
  const have = new Set(results.map((c) => c.name));
  for (const col of ADDED_COLUMNS) {
    if (!have.has(col.split(' ')[0])) await db.prepare(`ALTER TABLE days ADD COLUMN ${col}`).run();
  }
  schemaReady = true;
}

export async function getState(db, k) {
  const row = await db.prepare('SELECT v FROM state WHERE k = ?').bind(k).first();
  return row ? row.v : null;
}

export function setStateStmt(db, k, v) {
  return db.prepare('INSERT INTO state (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v')
    .bind(k, v == null ? null : String(v));
}

export function rawStmt(db, endpoint, body) {
  // Keep only the newest response per endpoint, trimmed so the table stays small.
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return db.prepare(
    'INSERT INTO raw (endpoint, fetched_at, body) VALUES (?, ?, ?) ' +
    'ON CONFLICT(endpoint) DO UPDATE SET fetched_at = excluded.fetched_at, body = excluded.body'
  ).bind(endpoint, new Date().toISOString(), text.slice(0, 200000));
}

// Upsert only the fields we actually found, so a missing value from one endpoint
// never wipes out a value another endpoint already filled in.
export function dayUpsertStmts(db, dayMap) {
  const stmts = [];
  for (const [date, fields] of Object.entries(dayMap)) {
    const keys = DAY_FIELDS.filter((k) => fields[k] !== undefined && fields[k] !== null);
    if (!keys.length) continue;
    const cols = ['date', ...keys];
    const sql =
      `INSERT INTO days (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ` +
      `ON CONFLICT(date) DO UPDATE SET ${keys.map((k) => `${k} = excluded.${k}`).join(', ')}`;
    stmts.push(db.prepare(sql).bind(date, ...keys.map((k) => fields[k])));
  }
  return stmts;
}

export function activityUpsertStmts(db, activities) {
  return activities.map((a) =>
    db.prepare(
      'INSERT INTO activities (id, date, name, type, duration_s, aerobic_te, anaerobic_te, avg_hr) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET date = excluded.date, ' +
      'name = excluded.name, type = excluded.type, duration_s = excluded.duration_s, ' +
      'aerobic_te = excluded.aerobic_te, anaerobic_te = excluded.anaerobic_te, avg_hr = excluded.avg_hr'
    ).bind(a.id, a.date, a.name, a.type, a.duration_s, a.aerobic_te, a.anaerobic_te, a.avg_hr)
  );
}

// D1 limits how many statements go in one batch, so send large sets in pieces.
export async function runBatches(db, stmts, size = 50) {
  for (let i = 0; i < stmts.length; i += size) {
    await db.batch(stmts.slice(i, i + size));
  }
}
