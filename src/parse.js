// Turns Garmin responses into one flat record per day.
//
// Garmin's docs name the endpoints but don't fully spell out every response shape,
// so each value is looked up by several likely names. The newest raw response per
// endpoint is saved too (see /api/debug) so field names can be tuned against your data.

const DATE_KEYS = ['calendarDate', 'summaryDate', 'date', 'day'];
const MAX_DEPTH = 6;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function dateOf(rec) {
  if (!isObj(rec)) return null;
  for (const k of DATE_KEYS) {
    const v = rec[k];
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  }
  return null;
}

// Find the list of per-day records, wherever it sits in the response.
export function findRecords(json) {
  if (Array.isArray(json)) {
    if (json.some((r) => dateOf(r))) return json.filter((r) => dateOf(r));
    for (const item of json) {
      const found = findRecords(item);
      if (found.length) return found;
    }
    return [];
  }
  if (isObj(json)) {
    if (dateOf(json) && !Object.values(json).some((v) => Array.isArray(v) && v.some(dateOf))) return [json];
    for (const v of Object.values(json)) {
      if (Array.isArray(v) || isObj(v)) {
        const found = findRecords(v);
        if (found.length) return found;
      }
    }
  }
  return [];
}

// Depth-first search for the first value under any of the given key names.
function deep(obj, names, test, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > MAX_DEPTH) return undefined;
  const lower = names.map((n) => n.toLowerCase());
  if (isObj(obj)) {
    for (const [k, v] of Object.entries(obj)) {
      if (lower.includes(k.toLowerCase())) {
        if (test(v)) return v;
        // A key like "sleepScore" may hold { value: 81 }.
        if (isObj(v) && test(v.value)) return v.value;
      }
    }
  }
  for (const v of Array.isArray(obj) ? obj : Object.values(obj)) {
    if (v && typeof v === 'object') {
      const found = deep(v, names, test, depth + 1);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

const num = (obj, names) => deep(obj, names, isNum);
const str = (obj, names) => deep(obj, names, (v) => typeof v === 'string' && v.length > 0);

// The first nested object whose key matches a pattern, e.g. a "bodyBattery" block.
function sub(obj, pattern, depth = 0) {
  if (!isObj(obj) || depth > MAX_DEPTH) return null;
  for (const [k, v] of Object.entries(obj)) {
    if (pattern.test(k) && isObj(v)) return v;
  }
  for (const v of Object.values(obj)) {
    const found = isObj(v) ? sub(v, pattern, depth + 1) : null;
    if (found) return found;
  }
  return null;
}

const round = (v) => (isNum(v) ? Math.round(v) : undefined);

function put(map, date, fields) {
  if (!date) return;
  const day = (map[date] ||= {});
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null) day[k] = v;
}

export function parseDailySummaries(json, map = {}) {
  for (const rec of findRecords(json)) {
    const steps = sub(rec, /^steps/i) || rec;
    const intensity = sub(rec, /intensity/i) || rec;
    const bb = sub(rec, /bodybattery/i) || rec;
    const stress = sub(rec, /^stress/i) || rec;
    const hr = sub(rec, /heartrate/i) || rec;

    const moderate = num(intensity, ['moderateIntensityMinutes', 'moderateMinutes', 'moderate', 'moderateValue']);
    const vigorous = num(intensity, ['vigorousIntensityMinutes', 'vigorousMinutes', 'vigorous', 'vigorousValue']);
    let intensityMin;
    if (isNum(moderate) || isNum(vigorous)) intensityMin = (moderate || 0) + 2 * (vigorous || 0);
    else intensityMin = num(intensity, ['totalIntensityMinutes', 'intensityMinutes']);

    put(map, dateOf(rec), {
      steps: round(num(rec, ['totalSteps']) ?? num(steps, ['totalSteps', 'total', 'value', 'steps'])),
      step_goal: round(num(rec, ['dailyStepGoal', 'stepGoal', 'totalStepGoal']) ?? num(steps, ['dailyStepGoal', 'goal'])),
      intensity_min: round(intensityMin),
      intensity_goal: round(num(intensity, ['intensityMinutesGoal', 'weeklyIntensityMinutesGoal', 'weeklyGoal', 'goal'])),
      active_kcal: round(num(rec, ['activeKilocalories', 'activeCalories', 'burnedActive'])),
      resting_hr: round(num(rec, ['restingHeartRate']) ?? num(hr, ['restingHeartRate', 'restingValue', 'resting'])),
      stress_avg: round(num(rec, ['averageStressLevel', 'avgStressLevel']) ??
        num(stress, ['averageStressLevel', 'avgStressLevel', 'overallStressLevel', 'avgLevel', 'averageStress', 'average', 'avg'])),
      bb_high: round(num(rec, ['bodyBatteryHighestValue']) ?? num(bb, ['bodyBatteryHighestValue', 'highestValue', 'highest', 'max', 'maxValue'])),
      bb_latest: round(num(rec, ['bodyBatteryMostRecentValue']) ?? num(bb, ['bodyBatteryMostRecentValue', 'mostRecentValue', 'mostRecent', 'latestValue', 'endOfDayValue'])),
    });
  }
  return map;
}

export function parseSleep(json, map = {}) {
  for (const rec of findRecords(json)) {
    const scores = sub(rec, /sleepscore/i);
    let score = num(rec, ['overallSleepScore', 'sleepScore', 'overallScore']);
    if (!isNum(score) && scores) {
      const overall = sub(scores, /^overall$/i);
      score = num(overall || scores, ['value', 'overall', 'score', 'overallScore']);
    }
    put(map, dateOf(rec), {
      sleep_score: round(score),
      sleep_seconds: round(num(rec, ['sleepTimeSeconds', 'totalSleepSeconds', 'sleepTime', 'durationInSeconds'])),
    });
  }
  return map;
}

export function parseHrv(json, map = {}) {
  for (const rec of findRecords(json)) {
    put(map, dateOf(rec), {
      hrv_avg: round(num(rec, ['lastNightAvg', 'lastNightAverage', 'nightlyAvg', 'avgHrv', 'hrvValue'])),
      hrv_status: str(rec, ['status', 'hrvStatus']),
    });
  }
  return map;
}

export function parseStress(json, map = {}) {
  for (const rec of findRecords(json)) {
    put(map, dateOf(rec), {
      stress_avg: round(num(rec, ['overallStressLevel', 'averageStressLevel', 'avgStressLevel', 'averageStress', 'avg'])),
    });
  }
  return map;
}

// Weigh-ins. Garmin's docs say kilograms, but the live API sends grams,
// so anything under 1,000 is treated as kilograms and converted.
export function parseWeight(json, map = {}) {
  for (const rec of findRecords(json)) {
    const latest = sub(rec, /^latestWeight$/i) || rec;
    let w = num(latest, ['weight']);
    if (isNum(w) && w < 1000) w *= 1000;
    const fat = num(latest, ['bodyFat']);
    const bmi = num(latest, ['bmi']);
    put(map, dateOf(rec) || dateOf(latest), {
      weight_g: isNum(w) && w > 0 ? Math.round(w) : undefined,
      body_fat: isNum(fat) && fat > 0 ? Math.round(fat * 10) / 10 : undefined,
      bmi: isNum(bmi) && bmi > 0 ? Math.round(bmi * 10) / 10 : undefined,
    });
  }
  return map;
}

// Body Battery levels come as [timestamp, level] or [timestamp, "MEASURED", level, version].
function batteryLevel(entry) {
  if (isNum(entry)) return entry >= 0 && entry <= 100 ? entry : undefined;
  if (!Array.isArray(entry)) return undefined;
  const nums = entry.filter((n) => isNum(n) && n >= 0 && n <= 100);
  return nums.length ? nums[0] : undefined;
}

export function parseBodyBattery(json, map = {}) {
  for (const rec of findRecords(json)) {
    const arr = rec.bodyBatteryValuesArray || rec.bodyBatteryValues || rec.values;
    let high, latest;
    if (Array.isArray(arr)) {
      const levels = arr.map(batteryLevel).filter(isNum);
      if (levels.length) {
        high = Math.max(...levels);
        latest = levels[levels.length - 1];
      }
    }
    put(map, dateOf(rec), {
      bb_high: round(high ?? num(rec, ['bodyBatteryHighestValue', 'highestValue', 'highest', 'max'])),
      bb_latest: round(latest ?? num(rec, ['bodyBatteryMostRecentValue', 'mostRecentValue', 'endOfDayValue'])),
    });
  }
  return map;
}

export function parseHeartRate(json, date, map = {}) {
  if (!json) return map;
  put(map, dateOf(json) || date, {
    resting_hr: round(num(json, ['restingHeartRate', 'restingHeartRateValue'])),
  });
  return map;
}

// The Personal API sends a training effect label instead of the 0-5 number.
// These are the midpoints of Garmin's ranges for each label.
const TE_BY_LABEL = {
  RECOVERY: 1.5, BASE: 2.5, AEROBIC_BASE: 2.5, TEMPO: 3.3, LACTATE_THRESHOLD: 3.8, THRESHOLD: 3.8,
  VO2MAX: 4.2, ANAEROBIC_CAPACITY: 4.2, ANAEROBIC: 4.2, SPRINT: 4.2,
};

function trainingEffect(a) {
  if (isNum(a.aerobicTrainingEffect)) return a.aerobicTrainingEffect;
  const label = String(a.trainingEffectLabel || '').toUpperCase();
  return TE_BY_LABEL[label] ?? null;
}

export function parseActivities(json) {
  const list = Array.isArray(json) ? json : (json && (json.activityList || json.activities)) || [];
  const out = [];
  for (const a of list) {
    if (!isObj(a) || a.activityId == null) continue;
    const start = a.startTimeLocal || a.startTimeGMT || '';
    const date = typeof start === 'string' ? start.slice(0, 10) : null;
    if (!date) continue;
    out.push({
      id: String(a.activityId),
      date,
      name: a.activityName || null,
      type: (a.activityType && (a.activityType.typeKey || a.activityType.typeId)) || null,
      duration_s: isNum(a.duration) ? a.duration : isNum(a.movingDuration) ? a.movingDuration : 0,
      aerobic_te: trainingEffect(a),
      anaerobic_te: isNum(a.anaerobicTrainingEffect) ? a.anaerobicTrainingEffect : null,
      avg_hr: isNum(a.averageHR) ? a.averageHR : null,
    });
  }
  return out;
}

// A short list of field paths in a response, for the debug view.
export function keyPaths(json, limit = 150) {
  const out = [];
  const walk = (v, path, depth) => {
    if (out.length >= limit || depth > MAX_DEPTH) return;
    if (Array.isArray(v)) {
      if (v.length) walk(v[0], `${path}[0]`, depth + 1);
    } else if (isObj(v)) {
      for (const [k, child] of Object.entries(v)) walk(child, path ? `${path}.${k}` : k, depth + 1);
    } else {
      out.push(`${path}: ${typeof v === 'string' ? JSON.stringify(v.slice(0, 40)) : v}`);
    }
  };
  walk(json, '', 0);
  return out;
}
