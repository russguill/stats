-- Reference copy of the schema. The Worker also creates these tables itself
-- on its first run (see src/db.js), so you don't need to apply this by hand.

CREATE TABLE IF NOT EXISTS days (
  date TEXT PRIMARY KEY,          -- YYYY-MM-DD, your local calendar day
  steps INTEGER,
  step_goal INTEGER,
  intensity_min INTEGER,          -- moderate + 2 x vigorous, Garmin's way of counting
  intensity_goal INTEGER,         -- weekly goal
  active_kcal INTEGER,
  resting_hr INTEGER,
  stress_avg INTEGER,
  bb_high INTEGER,                -- highest Body Battery of the day
  bb_latest INTEGER,
  sleep_score INTEGER,
  sleep_seconds INTEGER,
  hrv_avg INTEGER,                -- last night's average, ms
  hrv_status TEXT,
  workout_count INTEGER,
  workout_seconds INTEGER,
  workout_load REAL,              -- minutes x training effect, summed
  pillars TEXT,                   -- JSON: movement, workouts, recovery, energy
  score INTEGER,                  -- Overall Activity, 0-100
  updated_at TEXT,
  weight_g REAL,                  -- latest weigh-in of the day, grams
  body_fat REAL,                  -- percent
  bmi REAL
);

CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  date TEXT,
  name TEXT,
  type TEXT,
  duration_s REAL,
  aerobic_te REAL,
  anaerobic_te REAL,
  avg_hr REAL
);
CREATE INDEX IF NOT EXISTS activities_date ON activities(date);

CREATE TABLE IF NOT EXISTS raw (
  endpoint TEXT PRIMARY KEY,      -- latest response per endpoint, for debugging field names
  fetched_at TEXT,
  body TEXT
);

CREATE TABLE IF NOT EXISTS state (
  k TEXT PRIMARY KEY,
  v TEXT
);

CREATE TABLE IF NOT EXISTS goals (
  week_start TEXT,                -- Monday, YYYY-MM-DD
  kind TEXT,                      -- steps_avg, sleep_nights, workouts, intensity, step_goal_days, sleep_score
  target REAL,
  status TEXT,                    -- accepted or skipped
  updated_at TEXT,
  PRIMARY KEY (week_start, kind)
);
