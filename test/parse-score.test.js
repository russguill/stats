import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDailySummaries, parseSleep, parseHrv, parseBodyBattery, parseStress, parseActivities, findRecords,
} from '../src/parse.js';
import { scoreDays, relative, activityLoad } from '../src/score.js';

test('daily summaries: flat shape', () => {
  const map = parseDailySummaries([
    { calendarDate: '2026-12-28', totalSteps: 9412, dailyStepGoal: 10000, activeKilocalories: 512,
      moderateIntensityMinutes: 20, vigorousIntensityMinutes: 10, intensityMinutesGoal: 150,
      restingHeartRate: 54, averageStressLevel: 28, bodyBatteryHighestValue: 94, bodyBatteryMostRecentValue: 72 },
  ]);
  assert.deepEqual(map['2026-12-28'], {
    steps: 9412, step_goal: 10000, intensity_min: 40, intensity_goal: 150, active_kcal: 512,
    resting_hr: 54, stress_avg: 28, bb_high: 94, bb_latest: 72,
  });
});

test('daily summaries: nested v2 shape inside a wrapper', () => {
  const map = parseDailySummaries({
    dailySummaries: [{
      calendarDate: '2026-12-27',
      steps: { totalSteps: 8000, dailyStepGoal: 9000 },
      intensityMinutes: { moderateMinutes: 30, vigorousMinutes: 0, weeklyGoal: 150 },
      bodyBattery: { highestValue: 88, mostRecentValue: 40 },
      stress: { averageStressLevel: 31 },
      heartRate: { restingHeartRate: 56 },
    }],
  });
  const d = map['2026-12-27'];
  assert.equal(d.steps, 8000);
  assert.equal(d.step_goal, 9000);
  assert.equal(d.intensity_min, 30);
  assert.equal(d.intensity_goal, 150);
  assert.equal(d.bb_high, 88);
  assert.equal(d.bb_latest, 40);
  assert.equal(d.stress_avg, 31);
  assert.equal(d.resting_hr, 56);
});

test('sleep score from nested sleepScores.overall.value', () => {
  const map = parseSleep([{ calendarDate: '2026-12-28', sleepTimeSeconds: 26520, sleepScores: { overall: { value: 81 } } }]);
  assert.equal(map['2026-12-28'].sleep_score, 81);
  assert.equal(map['2026-12-28'].sleep_seconds, 26520);
});

test('hrv summaries', () => {
  const map = parseHrv({ hrvSummaries: [{ calendarDate: '2026-12-28', lastNightAvg: 46, weeklyAvg: 44, status: 'BALANCED' }] });
  assert.deepEqual(map['2026-12-28'], { hrv_avg: 46, hrv_status: 'BALANCED' });
});

test('body battery array, both entry shapes', () => {
  const map = parseBodyBattery([
    { date: '2026-12-28', bodyBatteryValuesArray: [[1766900000000, 'MEASURED', 30, 1.0], [1766901000000, 'MEASURED', 94, 1.0], [1766902000000, 'MEASURED', 72, 1.0]] },
    { date: '2026-12-27', bodyBatteryValuesArray: [[1766800000000, 50], [1766801000000, 80]] },
  ]);
  assert.deepEqual(map['2026-12-28'], { bb_high: 94, bb_latest: 72 });
  assert.deepEqual(map['2026-12-27'], { bb_high: 80, bb_latest: 80 });
});

test('stress stats', () => {
  const map = parseStress([{ calendarDate: '2026-12-28', values: { overallStressLevel: 28 } }]);
  assert.equal(map['2026-12-28'].stress_avg, 28);
});

test('activities', () => {
  const acts = parseActivities([{ activityId: 1, activityName: 'Lincoln Running', startTimeLocal: '2026-12-28 07:01:00',
    duration: 2700, activityType: { typeKey: 'running' }, aerobicTrainingEffect: 3.1, averageHR: 148 }]);
  assert.equal(acts[0].date, '2026-12-28');
  assert.equal(acts[0].type, 'running');
  assert.equal(Math.round(activityLoad(acts[0])), 140);
});

test('findRecords ignores arrays without dates', () => {
  assert.deepEqual(findRecords({ meta: [1, 2], list: [{ calendarDate: '2026-01-01', x: 1 }] }), [{ calendarDate: '2026-01-01', x: 1 }]);
});

test('relative scoring', () => {
  assert.equal(relative(100, 100), 75);
  assert.equal(relative(125, 100), 100);
  assert.equal(relative(75, 100), 50);
  assert.equal(relative(50, 60, true), 95); // resting HR lower than baseline is good
  assert.equal(relative(null, 100), null);
});

test('scoreDays: sensible score and missing pillars rescale', () => {
  const days = [];
  for (let i = 1; i <= 20; i++) {
    days.push({ date: `2026-12-${String(i).padStart(2, '0')}`, steps: 8000, intensity_min: 20, active_kcal: 450,
      resting_hr: 55, stress_avg: 30, bb_high: 80, sleep_score: 80, hrv_status: 'BALANCED', workout_load: i % 3 ? 0 : 135 });
  }
  const out = scoreDays(days, { hasActivities: true });
  const last = out[out.length - 1];
  assert.ok(last.score >= 70 && last.score <= 85, `score ${last.score}`);

  const noWorkouts = scoreDays(days, { hasActivities: false });
  assert.equal(noWorkouts[5].pillars.workouts, null);
  assert.ok(noWorkouts[5].score > 0);

  const empty = scoreDays([{ date: '2026-12-01' }]);
  assert.equal(empty[0].score, null);
});

test('scoreDays: today is compared against a pro-rated baseline', () => {
  const days = [];
  for (let i = 1; i <= 10; i++) days.push({ date: `2026-12-${String(i).padStart(2, '0')}`, steps: 10000 });
  days.push({ date: '2026-12-11', steps: 5000 });
  const full = scoreDays(days, { hasActivities: false });
  const midday = scoreDays(days, { today: '2026-12-11', dayFraction: 0.5, hasActivities: false });
  assert.ok(midday[10].pillars.movement > full[10].pillars.movement);
  assert.equal(midday[10].pillars.movement, 75);
});

// Shapes taken from real Personal API responses (field names only, sample values).
test('real dailysummaries shape: data[] with movement, calories, heartRate blocks', () => {
  const map = parseDailySummaries({ data: [{
    calendarDate: '2026-12-26',
    movement: { steps: { goal: 7000, value: 9737 }, floorsAscended: { goal: 25, value: 32 } },
    calories: { burnedResting: 2411, burnedActive: 596, burnedTotal: 3007 },
    heartRate: { minValue: 62, maxValue: 116, restingValue: 66 },
    intensityMinutes: { goal: 150, moderate: 35, vigorous: 0 },
    stress: { avgLevel: 46, maxLevel: 99 },
    bodyBattery: { minValue: 5, maxValue: 35, latestValue: 5 },
  }] });
  assert.deepEqual(map['2026-12-26'], {
    steps: 9737, step_goal: 7000, intensity_min: 35, intensity_goal: 150, active_kcal: 596,
    resting_hr: 66, stress_avg: 46, bb_high: 35, bb_latest: 5,
  });
});

test('real activity shape: training effect comes from the label', () => {
  const [a] = parseActivities([{ activityId: 25513180494, startTimeLocal: '2026-12-26 10:32:18',
    duration: 287.66, activityType: { typeKey: 'treadmill_running' }, trainingEffectLabel: 'RECOVERY', averageHR: 104 }]);
  assert.equal(a.aerobic_te, 1.5);
});

test('workouts still score after weeks with none', () => {
  const days = [];
  for (let i = 1; i <= 25; i++) days.push({ date: `2026-12-${String(i).padStart(2, '0')}`, steps: 5000, workout_load: 0 });
  days.push({ date: '2026-12-26', steps: 9000, workout_load: 38 });
  const out = scoreDays(days, { hasActivities: true });
  assert.ok(out[25].pillars.workouts > 40, `workouts ${out[25].pillars.workouts}`);
  assert.equal(out[24].pillars.workouts, 0);
});

test('weight range: grams, latest weigh-in per day', async () => {
  const { parseWeight } = await import('../src/parse.js');
  const map = parseWeight({
    dailyWeightSummaries: [
      { summaryDate: '2026-12-26', numOfWeightEntries: 1,
        latestWeight: { calendarDate: '2026-12-26', weight: 85275.0, bmi: 26.94, bodyFat: 21.3 } },
      { summaryDate: '2026-12-20', latestWeight: { calendarDate: '2026-12-20', weight: 86.1 } },
    ],
    totalAverage: { weight: 85600 },
  });
  assert.deepEqual(map['2026-12-26'], { weight_g: 85275, body_fat: 21.3, bmi: 26.9 });
  assert.equal(map['2026-12-20'].weight_g, 86100);
});
