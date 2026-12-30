import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pickChallenges, planKind, evaluate, ageOn, maxHr, stepsPerMile, mondayOf, monthEnd, KINDS,
} from '../src/challenges.js';

// A year of made-up days: steps wander around 8,000, walks most days, lifting twice a week.
function sampleYear(end = '2026-12-27') {
  const days = [];
  const acts = [];
  let r = 7;
  const rand = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 361; i++) {
    const d = new Date(Date.parse(`${end}T00:00:00Z`) - i * 86400000).toISOString().slice(0, 10);
    days.push({ date: d, steps: Math.round(5000 + rand() * 7000), intensity_min: Math.round(rand() * 45),
      sleep_seconds: Math.round(5.5 * 3600 + rand() * 3 * 3600), sleep_score: Math.round(60 + rand() * 30),
      stress_avg: Math.round(20 + rand() * 25) });
    if (rand() < 0.6) acts.push({ date: d, type: 'walking', duration_s: 900 + rand() * 2700, avg_hr: Math.round(90 + rand() * 25) });
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (dow === 2 || dow === 5) acts.push({ date: d, type: 'strength_training', duration_s: 1500 + rand() * 1500, avg_hr: 95 });
    if (rand() < 0.05) acts.push({ date: d, type: 'running', duration_s: 1800, avg_hr: 140 });
  }
  return { days: days.reverse(), acts };
}
// Made-up profile for tests.
const profile = { birthdate: '1980-06-15', height_in: 68 };

test('profile math', () => {
  assert.equal(ageOn('1980-06-15', '2026-12-30'), 46);
  assert.equal(ageOn('1980-06-15', '2027-06-14'), 46);
  assert.equal(ageOn('1980-06-15', '2027-06-15'), 47);
  assert.equal(maxHr(46), 176);
  assert.equal(Math.round(stepsPerMile(68)), 2245);
  assert.equal(mondayOf('2026-12-30'), '2026-12-28');
  assert.equal(monthEnd('2027-02-10'), '2027-02-28');
});

test('a week always has a walking and a strength challenge, plus two others, no repeats of category', () => {
  const data = { ...sampleYear(), profile };
  for (const start of ['2026-12-28', '2027-01-04', '2027-01-11']) {
    const picks = pickChallenges('week', start, data);
    assert.equal(picks.length, 4);
    const cats = picks.map((p) => p.cat);
    assert.ok(cats.some((c) => c === 'walk' || c === 'heart'), `walking in ${cats}`);
    assert.ok(cats.includes('lift'));
    assert.equal(new Set(cats).size, 4);
    for (const p of picks) assert.ok(p.target >= KINDS[p.kind].min.week && p.target <= KINDS[p.kind].max.week);
    assert.ok(!picks.some((p) => /run/.test(p.title.toLowerCase())));
  }
});

test('next week avoids last week’s kinds', () => {
  const data = { ...sampleYear(), profile };
  const a = pickChallenges('week', '2026-12-28', data).map((p) => p.kind);
  const b = pickChallenges('week', '2027-01-04', data, { lastKinds: a }).map((p) => p.kind);
  assert.equal(b.filter((k) => a.includes(k)).length, 0, `${a} / ${b}`);
});

test('targets come from the percentile of past weeks', () => {
  const data = { ...sampleYear(), profile };
  const lifts = planKind('lifts', 'week', '2026-12-28', data);
  assert.equal(lifts.target, 2); // two lifts every week in the sample
  assert.match(lifts.why, /weeks over the last year/);
  const miles = planKind('foot_miles', 'week', '2026-12-28', data);
  // ~8,500 steps a day × 7 ÷ 2,245 ≈ 26.5 miles; the 65th percentile sits a little above.
  assert.ok(miles.target >= 24 && miles.target <= 31, String(miles.target));
  const brisk = planKind('brisk_walks', 'week', '2026-12-28', data);
  assert.equal(brisk.param, 106); // 60% of 176
  assert.match(brisk.why, /age 46/);
});

test('without a profile, miles and heart rate challenges sit out', () => {
  const data = { ...sampleYear(), profile: { birthdate: null, height_in: null } };
  const picks = pickChallenges('week', '2026-12-28', data, { count: 4 });
  assert.ok(!picks.some((p) => p.kind === 'foot_miles' || p.kind === 'brisk_walks'));
  const m = pickChallenges('month', '2027-01-01', data);
  assert.ok(m.some((p) => p.kind === 'steps_total'));
});

test('monthly set: miles, strength, and one more', () => {
  const data = { ...sampleYear(), profile };
  const m = pickChallenges('month', '2027-01-01', data);
  assert.equal(m.length, 3);
  assert.equal(m[0].kind, 'foot_miles');
  assert.equal(m[1].kind, 'lifts');
  assert.equal(m[0].end, '2027-01-31');
});

test('evaluate: done when reached, averages wait for the end, missed after grace', () => {
  const days = [
    { date: '2027-01-04', steps: 9000, sleep_score: 80 },
    { date: '2027-01-05', steps: 9000, sleep_score: 85 },
  ];
  const acts = [{ date: '2027-01-04', type: 'strength_training', duration_s: 1800 }, { date: '2027-01-05', type: 'strength_training', duration_s: 1800 }];
  const base = { period: 'week', start: '2027-01-04', end: '2027-01-10', status: 'active' };
  const lifts = evaluate({ ...base, kind: 'lifts', target: 2 }, { days, acts, profile }, '2027-01-05');
  assert.deepEqual(lifts, { value: 2, status: 'done', completed_on: '2027-01-05' });
  const sleep = evaluate({ ...base, kind: 'sleep_score', target: 80 }, { days, acts, profile }, '2027-01-06');
  assert.equal(sleep.status, 'active');
  assert.equal(evaluate({ ...base, kind: 'sleep_score', target: 80 }, { days, acts, profile }, '2027-01-11').status, 'done');
  assert.equal(evaluate({ ...base, kind: 'lifts', target: 3 }, { days, acts, profile }, '2027-01-12').status, 'active');
  assert.equal(evaluate({ ...base, kind: 'lifts', target: 3 }, { days, acts, profile }, '2027-01-13').status, 'missed');
  // Done stays done.
  assert.equal(evaluate({ ...base, kind: 'lifts', target: 3, status: 'done', completed_on: '2027-01-09' }, { days, acts, profile }, '2027-01-20').status, 'done');
});
