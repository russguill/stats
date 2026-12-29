// The Overall Activity score.
//
// Each pillar is scored 0-100 against your own baseline: the median of the
// 30 days before the day being scored. Matching your baseline scores 75,
// 25% above it scores 100, and 25% below it scores 50.
// Until there are 5 days of history, sensible defaults stand in for the baseline.

export const WEIGHTS = { movement: 0.3, workouts: 0.25, recovery: 0.3, energy: 0.15 };

const DEFAULTS = {
  steps: 7500,
  intensity_min: 20,
  active_kcal: 450,
  resting_hr: 60,
  stress_avg: 35,
  hrv_avg: 45,
  load7: 120,
};

// The lowest the workout baseline can go: about one easy 30-minute session a week.
// Without a floor, weeks of no workouts make the baseline zero, and then no workout
// could ever score.
const MIN_BASELINE = {
  load7: 45,
};

const HRV_STATUS = { BALANCED: 85, UNBALANCED: 60, LOW: 40, POOR: 25 };

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v) => Math.max(0, Math.min(100, Math.round(v)));

function median(values) {
  const v = values.filter(isNum).sort((a, b) => a - b);
  if (v.length < 5) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

// Score a value against a baseline. lowerIsBetter flips the ratio (resting HR, stress).
export function relative(value, baseline, lowerIsBetter = false) {
  if (!isNum(value) || !isNum(baseline) || baseline <= 0) return null;
  if (lowerIsBetter && value <= 0) return null;
  const ratio = lowerIsBetter ? baseline / value : value / baseline;
  return clamp(75 + (ratio - 1) * 100);
}

const avg = (values) => {
  const v = values.filter(isNum);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
};

// Training load for one activity: minutes x aerobic training effect (at least 1).
export function activityLoad(a) {
  const minutes = (a.duration_s || 0) / 60;
  const te = isNum(a.aerobic_te) ? a.aerobic_te : 2;
  return minutes * Math.max(te, 1);
}

/**
 * Score every day. `days` must be sorted oldest first.
 * `opts.today` and `opts.dayFraction` (0-1) let today's still-growing totals
 * (steps, intensity, calories) be compared against a pro-rated baseline.
 * `opts.hasActivities` says whether any workouts have ever been recorded;
 * without any, the Workouts pillar is left out instead of scoring zero.
 */
export function scoreDays(days, opts = {}) {
  const { today = null, dayFraction = 1, hasActivities = true } = opts;
  const load7s = [];
  const results = [];

  days.forEach((d, i) => {
    const prior = days.slice(Math.max(0, i - 30), i);
    const base = (key) => median(prior.map((p) => p[key])) ?? DEFAULTS[key];

    // Rolling 7-day workout load ending on this day.
    const load7 = days.slice(Math.max(0, i - 6), i + 1).reduce((s, p) => s + (p.workout_load || 0), 0);
    const load7Base = Math.max(median(load7s.slice(-30)) ?? DEFAULTS.load7, MIN_BASELINE.load7);
    load7s.push(load7);

    const share = d.date === today ? Math.max(0.2, Math.min(1, dayFraction)) : 1;

    const movement = avg([
      relative(d.steps, base('steps') * share),
      relative(d.intensity_min, base('intensity_min') * share),
      relative(d.active_kcal, base('active_kcal') * share),
    ]);

    const workouts = hasActivities ? relative(load7, load7Base) ?? 0 : null;

    const hrvScore = d.hrv_status && HRV_STATUS[String(d.hrv_status).toUpperCase()] !== undefined
      ? HRV_STATUS[String(d.hrv_status).toUpperCase()]
      : relative(d.hrv_avg, base('hrv_avg'));
    const recovery = avg([
      isNum(d.sleep_score) ? clamp(d.sleep_score) : null,
      hrvScore,
      relative(d.resting_hr, base('resting_hr'), true),
    ]);

    const energy = avg([
      isNum(d.bb_high) ? clamp(d.bb_high) : null,
      relative(d.stress_avg, base('stress_avg'), true),
    ]);

    const pillars = { movement, workouts, recovery, energy };
    let total = 0;
    let weight = 0;
    for (const [k, w] of Object.entries(WEIGHTS)) {
      if (isNum(pillars[k])) {
        total += pillars[k] * w;
        weight += w;
      }
    }
    // Weights are rescaled over the pillars that have data, so a missing sensor
    // reading doesn't drag the score down.
    // A day with no watch data at all gets no score, even if the workout window has data.
    const hasDayData = [movement, recovery, energy].some(isNum);
    const score = weight > 0 && hasDayData ? clamp(total / weight) : null;
    results.push({ date: d.date, pillars, score, load7 });
  });

  return results;
}
