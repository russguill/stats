// Weekly and monthly challenges, and the achievements they earn.
//
// Each challenge is "reach at least N" of something over a week (Monday to Sunday)
// or a calendar month. Targets come from your own history: the twelve months before
// the challenge starts (right now, that's 2026). A weekly target sits at the 65th
// percentile of your past weeks, so it's a stretch you've already reached about one
// week in three. Monthly targets sit at the 60th percentile of past months.
//
// Challenges are saved when they're first picked, so a target never moves mid-week.
// Running is left out on purpose. Walking and strength training get a spot every week.

const DAY_MS = 86400000;
const SEVEN_HOURS = 7 * 3600;
const WALK_MIN_S = 20 * 60;
const LIFT_MIN_S = 10 * 60;
const HISTORY_DAYS = 365;
const PERCENTILE = { week: 0.65, month: 0.6 };
const MIN_HISTORY = { week: 4, month: 2 };

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const sum = (vals) => vals.filter(isNum).reduce((a, b) => a + b, 0);
const ceilTo = (v, step) => Math.ceil(v / step - 1e-9) * step;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const fmt = (v) => Math.round(v).toLocaleString('en-US');

// ---------- dates ----------

export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function mondayOf(date) {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((dow + 6) % 7));
}
export function monthStart(date) {
  return `${date.slice(0, 7)}-01`;
}
export function monthEnd(date) {
  const [y, m] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
function daysBetween(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);
}
function periodEnd(period, start) {
  return period === 'week' ? addDays(start, 6) : monthEnd(start);
}

// ---------- profile ----------

export function ageOn(birthdate, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthdate || '')) return null;
  const [by, bm, bd] = birthdate.split('-').map(Number);
  const [y, m, d] = date.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}
// Tanaka's formula, a common estimate of max heart rate from age.
export function maxHr(age) {
  return Math.round(208 - 0.7 * age);
}
// A typical walking stride is about 41.5% of height.
export function stepsPerMile(heightIn) {
  return 63360 / (heightIn * 0.415);
}

// ---------- activities ----------

export const isWalk = (a) => /walk|hik/i.test(String(a.type || ''));
export const isLift = (a) => /strength|weight|lift/i.test(String(a.type || ''));
const walks = (acts, minS = WALK_MIN_S) => acts.filter((a) => isWalk(a) && (a.duration_s || 0) >= minS);
const lifts = (acts) => acts.filter((a) => isLift(a) && (a.duration_s || 0) >= LIFT_MIN_S);

function percentile(values, p) {
  const v = values.filter(isNum).sort((a, b) => a - b);
  if (!v.length) return null;
  const i = (v.length - 1) * p;
  const lo = Math.floor(i);
  return v[lo] + (v[Math.min(lo + 1, v.length - 1)] - v[lo]) * (i - lo);
}

// ---------- the challenge kinds ----------
// measure(c) gets { days, acts, param, profile, start, end } for one period.
// param(h) picks a threshold from history h = { days, acts, profile, start }.

const plural = (n, one, many) => (n === 1 ? one : many);

export const KINDS = {
  foot_miles: {
    cat: 'steps', periods: ['week', 'month'], needs: ['height'],
    step: { week: 1, month: 5 }, min: { week: 10, month: 40 }, max: { week: 70, month: 280 },
    unit: 'mi', decimals: 1,
    measure: (c) => sum(c.days.map((d) => d.steps)) / stepsPerMile(c.profile.height_in),
    title: (t) => `Cover ${t} miles on foot`,
  },
  steps_total: {
    cat: 'steps', periods: ['week', 'month'], onlyWithout: 'height',
    step: { week: 5000, month: 20000 }, min: { week: 30000, month: 120000 }, max: { week: 150000, month: 600000 },
    unit: 'steps',
    measure: (c) => sum(c.days.map((d) => d.steps)),
    title: (t) => `${fmt(t)} steps`,
  },
  walks: {
    cat: 'walk', periods: ['week', 'month'],
    step: { week: 1, month: 1 }, min: { week: 2, month: 6 }, max: { week: 7, month: 28 },
    unit: 'walks',
    measure: (c) => walks(c.acts).length,
    title: (t) => `${t} ${plural(t, 'walk', 'walks')} of 20+ minutes`,
  },
  long_walk: {
    cat: 'walk', periods: ['week'],
    step: { week: 1 }, min: { week: 1 }, max: { week: 2 },
    unit: 'walks',
    eligible: (h) => walks(h.acts, 15 * 60).length >= 5,
    param: (h) => clamp(ceilTo(percentile(walks(h.acts, 15 * 60).map((a) => a.duration_s / 60), 0.75), 5), 30, 120),
    measure: (c) => walks(c.acts, c.param * 60).length,
    title: (t, p) => (t === 1 ? `A ${p}-minute walk` : `${t} walks of ${p}+ minutes`),
  },
  brisk_walks: {
    cat: 'heart', periods: ['week'], needs: ['birthdate'],
    step: { week: 1 }, min: { week: 1 }, max: { week: 5 },
    unit: 'walks',
    param: (h) => Math.round(0.6 * maxHr(ageOn(h.profile.birthdate, h.start))),
    eligible: (h, p) => walks(h.acts).filter((a) => a.avg_hr >= p).length >= 3,
    measure: (c) => walks(c.acts).filter((a) => isNum(a.avg_hr) && a.avg_hr >= c.param).length,
    title: (t, p) => `${t} brisk ${plural(t, 'walk', 'walks')} averaging ${p}+ bpm`,
  },
  lifts: {
    cat: 'lift', periods: ['week', 'month'],
    step: { week: 1, month: 1 }, min: { week: 2, month: 6 }, max: { week: 4, month: 16 },
    unit: 'sessions',
    measure: (c) => lifts(c.acts).length,
    title: (t) => `${t} strength ${plural(t, 'session', 'sessions')}`,
  },
  lift_minutes: {
    cat: 'lift', periods: ['week'],
    step: { week: 10 }, min: { week: 40 }, max: { week: 240 },
    unit: 'min',
    measure: (c) => sum(lifts(c.acts).map((a) => a.duration_s)) / 60,
    title: (t) => `${t} minutes of strength training`,
  },
  step_floor: {
    cat: 'steps', periods: ['week', 'month'],
    step: { week: 1, month: 1 }, min: { week: 4, month: 15 }, max: { week: 7, month: 31 },
    unit: 'days',
    param: (h) => ceilTo(percentile(h.days.map((d) => d.steps).filter((s) => s > 1000), 0.35) || 5000, 500),
    measure: (c) => c.days.filter((d) => d.steps >= c.param).length,
    title: (t, p) => `${fmt(p)}+ steps on ${t} days`,
  },
  big_day: {
    cat: 'steps', periods: ['week'],
    step: { week: 1 }, min: { week: 1 }, max: { week: 2 },
    unit: 'days',
    param: (h) => Math.round((percentile(h.days.map((d) => d.steps).filter((s) => s > 1000), 0.85) || 12000) / 500) * 500,
    measure: (c) => c.days.filter((d) => d.steps >= c.param).length,
    title: (t, p) => (t === 1 ? `One ${fmt(p)}-step day` : `${t} days of ${fmt(p)}+ steps`),
  },
  weekend_steps: {
    cat: 'steps', periods: ['week'],
    step: { week: 1000 }, min: { week: 8000 }, max: { week: 50000 },
    unit: 'steps',
    measure: (c) => sum(c.days.filter((d) => [0, 6].includes(new Date(`${d.date}T00:00:00Z`).getUTCDay())).map((d) => d.steps)),
    title: (t) => `${fmt(t)} steps over the weekend`,
  },
  sleep7: {
    cat: 'sleep', periods: ['week', 'month'],
    step: { week: 1, month: 1 }, min: { week: 2, month: 8 }, max: { week: 7, month: 28 },
    unit: 'nights',
    measure: (c) => c.days.filter((d) => d.sleep_seconds >= SEVEN_HOURS).length,
    title: (t) => `${t} ${plural(t, 'night', 'nights')} of 7+ hours of sleep`,
  },
  sleep_score: {
    cat: 'sleep', periods: ['week'], atEnd: true,
    step: { week: 1 }, min: { week: 60 }, max: { week: 90 },
    unit: 'avg',
    measure: (c) => {
      const s = c.days.map((d) => d.sleep_score).filter(isNum);
      return s.length ? sum(s) / s.length : 0;
    },
    title: (t) => `Average a sleep score of ${t}`,
  },
  intensity: {
    cat: 'effort', periods: ['week', 'month'],
    step: { week: 10, month: 30 }, min: { week: 60, month: 250 }, max: { week: 300, month: 1200 },
    unit: 'min',
    measure: (c) => sum(c.days.map((d) => d.intensity_min)),
    title: (t) => `${fmt(t)} intensity minutes`,
  },
  active_days: {
    cat: 'effort', periods: ['week'],
    step: { week: 1 }, min: { week: 2 }, max: { week: 7 },
    unit: 'days',
    measure: (c) => c.days.filter((d) => d.intensity_min >= 20).length,
    title: (t) => `20+ intensity minutes on ${t} days`,
  },
  calm_days: {
    cat: 'calm', periods: ['week'],
    step: { week: 1 }, min: { week: 3 }, max: { week: 7 },
    unit: 'days',
    param: (h) => Math.round(percentile(h.days.map((d) => d.stress_avg).filter((s) => s > 0), 0.4) || 30),
    measure: (c) => c.days.filter((d) => isNum(d.stress_avg) && d.stress_avg > 0 && d.stress_avg <= c.param).length,
    title: (t, p) => `${t} days with average stress at ${p} or lower`,
  },
};

// ---------- picking challenges ----------

// A small seeded random so a given week always shuffles the same way.
function seeded(str) {
  let h = 2166136261;
  for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(list, rand) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function available(kind, period, profile) {
  const k = KINDS[kind];
  if (!k.periods.includes(period)) return false;
  if (k.needs && k.needs.some((n) => !(n === 'height' ? isNum(profile.height_in) : profile.birthdate))) return false;
  if (k.onlyWithout === 'height' && isNum(profile.height_in)) return false;
  return true;
}

// Past periods of the same length, inside the year before `start`, with enough data to count.
function historyPeriods(period, start, byDate) {
  const out = [];
  const floor = addDays(start, -HISTORY_DAYS);
  if (period === 'week') {
    for (let s = addDays(start, -7); s >= floor; s = addDays(s, -7)) out.push([s, addDays(s, 6)]);
  } else {
    let s = monthStart(addDays(start, -1));
    while (s >= floor) {
      out.push([s, monthEnd(s)]);
      s = monthStart(addDays(s, -1));
    }
  }
  return out.filter(([a, b]) => {
    let have = 0;
    for (let d = a; d <= b; d = addDays(d, 1)) if (isNum(byDate[d]?.steps)) have++;
    return have >= (period === 'week' ? 5 : 20);
  });
}

function slice(days, acts, a, b) {
  return {
    days: days.filter((d) => d.date >= a && d.date <= b),
    acts: acts.filter((x) => x.date >= a && x.date <= b),
  };
}

/** Work out the target (and any threshold) for one kind, from history before `start`. */
export function planKind(kind, period, start, { days, acts, profile }) {
  const k = KINDS[kind];
  const hist = slice(days, acts, addDays(start, -HISTORY_DAYS), addDays(start, -1));
  const h = { ...hist, profile, start };
  const param = k.param ? k.param(h) : null;
  if (k.param && !isNum(param)) return null;
  if (k.eligible && !k.eligible(h, param)) return null;

  const byDate = Object.fromEntries(hist.days.map((d) => [d.date, d]));
  const periods = historyPeriods(period, start, byDate);
  const values = periods.map(([a, b]) => k.measure({ ...slice(hist.days, hist.acts, a, b), param, profile, start: a, end: b }));
  const end = periodEnd(period, start);
  const maxFor = period === 'month' && k.unit === 'days' ? Math.min(k.max.month, daysBetween(start, end) + 1) : k.max[period];

  let target;
  let why;
  if (values.length >= MIN_HISTORY[period]) {
    // Nothing to aim at if no past period got off zero (say, a threshold never reached).
    if (Math.max(...values) <= 0) return null;
    const raw = percentile(values, PERCENTILE[period]);
    target = clamp(ceilTo(Math.max(raw, k.step[period]), k.step[period]), k.min[period], maxFor);
    const hits = values.filter((v) => v >= target).length;
    const word = period === 'week' ? 'weeks' : 'months';
    why = hits
      ? `You reached this in ${hits} of ${values.length} ${word} over the last year.`
      : `A step up: your best ${period} over the last year came to ${round(Math.max(...values), k)}.`;
  } else {
    target = k.min[period];
    why = 'A starting point until there’s more history.';
  }
  if (kind === 'brisk_walks') {
    const age = ageOn(profile.birthdate, start);
    why += ` ${param} bpm is 60% of ${maxHr(age)}, an estimated max heart rate for age ${age}.`;
  }
  if (kind === 'foot_miles') {
    why += ` Miles come from your steps and a ${(profile.height_in * 0.415).toFixed(0)}-inch stride.`;
  }
  return { kind, cat: k.cat, period, start, end, param, target, title: k.title(target, param), why };
}

function round(v, k) {
  return k.decimals ? Number(v.toFixed(k.decimals)) : Math.round(v);
}

const WEEK_SLOTS = [
  ['walks', 'long_walk', 'brisk_walks'], // walking, every week
  ['lifts', 'lift_minutes'], // strength, every week
];
const WEEK_FLEX = ['foot_miles', 'steps_total', 'step_floor', 'big_day', 'weekend_steps', 'sleep7', 'sleep_score', 'intensity', 'active_days', 'calm_days'];
const MONTH_SLOTS = [['foot_miles', 'steps_total'], ['lifts']];
const MONTH_FLEX = ['walks', 'sleep7', 'intensity', 'step_floor'];

/**
 * Pick a period's challenges: one walking, one strength, and the rest from other
 * categories, avoiding last period's kinds where possible and any kind already chosen.
 */
export function pickChallenges(period, start, data, { lastKinds = [], existing = [], count } = {}) {
  const want = count ?? (period === 'week' ? 4 : 3);
  const rand = seeded(`${period}:${start}`);
  const taken = new Set(existing);
  const usedCats = new Set(existing.map((k) => KINDS[k]?.cat));
  const out = [];
  const tryKinds = (list) => {
    const fresh = shuffle(list.filter((k) => !lastKinds.includes(k)), rand);
    const stale = shuffle(list.filter((k) => lastKinds.includes(k)), rand);
    for (const kind of [...fresh, ...stale]) {
      if (taken.has(kind) || usedCats.has(KINDS[kind].cat) || !available(kind, period, data.profile)) continue;
      const plan = planKind(kind, period, start, data);
      if (!plan) continue;
      out.push(plan);
      taken.add(kind);
      usedCats.add(plan.cat);
      return true;
    }
    return false;
  };
  const slots = period === 'week' ? WEEK_SLOTS : MONTH_SLOTS;
  for (const slot of slots) {
    if (existing.length + out.length >= want) break;
    if (slot.some((k) => taken.has(k))) continue;
    tryKinds(slot);
  }
  const flex = period === 'week' ? WEEK_FLEX : MONTH_FLEX;
  while (existing.length + out.length < want && tryKinds(flex));
  return out;
}

/** How a saved challenge stands on `today`. */
export function evaluate(ch, { days, acts, profile }, today) {
  const k = KINDS[ch.kind];
  const to = ch.end < today ? ch.end : today;
  const value = k ? k.measure({ ...slice(days, acts, ch.start, to), param: ch.param, profile, start: ch.start, end: ch.end }) : 0;
  const ended = today > ch.end;
  let status = ch.status;
  let completed = ch.completed_on || null;
  if (status !== 'done') {
    if (value >= ch.target && (!k?.atEnd || ended)) {
      status = 'done';
      completed = ended ? ch.end : today;
    } else if (daysBetween(ch.end, today) > 2) {
      // Two days of grace, because Garmin fills in sleep and stress late.
      status = 'missed';
    } else {
      status = 'active';
    }
  }
  return { value: k ? round(value, k) : value, status, completed_on: completed };
}

export function describe(ch) {
  const k = KINDS[ch.kind] || {};
  return { unit: k.unit || '', decimals: k.decimals || 0, atEnd: !!k.atEnd };
}

// ---------- database ----------

export const CHALLENGE_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS challenges (
    id TEXT PRIMARY KEY, period TEXT, start TEXT, end TEXT, kind TEXT, cat TEXT,
    param REAL, target REAL, title TEXT, why TEXT, status TEXT, value REAL,
    completed_on TEXT, created_at TEXT)`,
  'CREATE INDEX IF NOT EXISTS challenges_start ON challenges(start)',
];

export async function readProfile(db) {
  const { results } = await db.prepare("SELECT k, v FROM state WHERE k IN ('profile_birthdate', 'profile_height_in')").all();
  const m = Object.fromEntries(results.map((r) => [r.k, r.v]));
  const height = Number(m.profile_height_in);
  return { birthdate: m.profile_birthdate || null, height_in: Number.isFinite(height) && height > 0 ? height : null };
}

async function loadData(db, today) {
  const from = addDays(today, -(HISTORY_DAYS + 40));
  const [{ results: days }, { results: acts }, profile] = await Promise.all([
    db.prepare('SELECT date, steps, intensity_min, sleep_seconds, sleep_score, stress_avg FROM days WHERE date >= ? ORDER BY date').bind(from).all(),
    db.prepare('SELECT date, type, duration_s, avg_hr FROM activities WHERE date >= ?').bind(from).all(),
    readProfile(db),
  ]);
  return { days, acts, profile };
}

function insertStmt(db, c, stamp) {
  return db.prepare(
    'INSERT OR IGNORE INTO challenges (id, period, start, end, kind, cat, param, target, title, why, status, value, completed_on, created_at) ' +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, NULL, ?)"
  ).bind(`${c.period}:${c.start}:${c.kind}`, c.period, c.start, c.end, c.kind, c.cat, c.param, c.target, c.title, c.why, stamp);
}

/**
 * Make sure this week and this month have challenges, then update progress on
 * everything recent. Called after each sync and when the page asks.
 */
export async function refreshChallenges(db, today, { regenerate = false } = {}) {
  const data = await loadData(db, today);
  if (!data.days.length) return;
  const stamp = new Date().toISOString();
  const week = mondayOf(today);
  const month = monthStart(today);

  if (regenerate) {
    await db.prepare("DELETE FROM challenges WHERE status = 'active' AND start IN (?, ?)").bind(week, month).run();
  }

  const since = [addDays(week, -7), monthStart(addDays(month, -1))].sort()[0];
  const { results: current } = await db.prepare('SELECT period, start, kind FROM challenges WHERE start >= ?').bind(since).all();
  const kindsFor = (period, start) => current.filter((r) => r.period === period && r.start === start).map((r) => r.kind);

  const stmts = [];
  const weekHave = kindsFor('week', week);
  if (weekHave.length < 4) {
    for (const c of pickChallenges('week', week, data, { lastKinds: kindsFor('week', addDays(week, -7)), existing: weekHave })) {
      stmts.push(insertStmt(db, c, stamp));
    }
  }
  const monthHave = kindsFor('month', month);
  const anyMonth = await db.prepare("SELECT 1 AS x FROM challenges WHERE period = 'month' LIMIT 1").first();
  // The very first monthly set waits for a fresh month if fewer than a week remains.
  const tooLate = !anyMonth && daysBetween(today, monthEnd(today)) < 6;
  if (monthHave.length < 3 && !tooLate) {
    const lastMonth = monthStart(addDays(month, -1));
    for (const c of pickChallenges('month', month, data, { lastKinds: kindsFor('month', lastMonth), existing: monthHave })) {
      stmts.push(insertStmt(db, c, stamp));
    }
  }
  if (stmts.length) await db.batch(stmts);

  // Update everything that could still change: anything not done that ended in the last two weeks.
  const { results: open } = await db.prepare(
    "SELECT * FROM challenges WHERE end >= ? AND (status = 'active' OR end >= ?)"
  ).bind(addDays(today, -14), addDays(today, -3)).all();
  const updates = [];
  for (const ch of open) {
    const r = evaluate(ch, data, today);
    if (r.value === ch.value && r.status === ch.status && r.completed_on === ch.completed_on) continue;
    updates.push(db.prepare('UPDATE challenges SET value = ?, status = ?, completed_on = ? WHERE id = ?')
      .bind(r.value, r.status, r.completed_on, ch.id));
  }
  if (updates.length) await db.batch(updates);
}
