import { Garmin } from './garmin.js';
import { refreshChallenges, readProfile, ageOn, describe, mondayOf, monthStart } from './challenges.js';
import { isAllowed } from './access.js';
import { scoreDays, activityLoad, WEIGHTS } from './score.js';
import {
  ensureSchema, getState, setStateStmt, rawStmt, dayUpsertStmts, activityUpsertStmts, runBatches,
} from './db.js';
import {
  parseDailySummaries, parseSleep, parseHrv, parseActivities, parseWeight, keyPaths,
} from './parse.js';

// Four weeks of history per half-past run. 28 days fits every endpoint's range limit.
const BACKFILL_CHUNK_DAYS = 28;
// Each sync rescores only the last 45 days. Older scores stop changing once
// they fall out of every newer day's 30-day baseline window.
const RESCORE_DAYS = 45;
// Days of history loaded before a scored range: 30 for the baseline plus 7 for the
// rolling workout load, with a little room to spare.
const CONTEXT_DAYS = 40;
const BACKFILL_MAX_DAYS = 365;

// ---------- dates ----------

function localParts(tz) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t).value;
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')), minute: Number(get('minute')) };
}

function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------- sync ----------

// Garmin's daily summary already carries steps, intensity minutes, calories,
// resting heart rate, stress, and Body Battery, so the separate stress, Body Battery,
// and heart rate endpoints (whose minute-by-minute arrays are slow to read) are skipped.
async function fetchWindow(g, from, to, { keepRaw = false, activityLimit = 25 } = {}) {
  const map = {};
  const errors = [];
  const raw = [];
  let activities = [];

  const steps = [
    ['dailysummaries', () => g.dailySummaries(from, to), (j) => parseDailySummaries(j, map)],
    ['sleep', () => g.sleepSummaries(from, to), (j) => parseSleep(j, map)],
    ['hrv', () => g.hrv(from, to), (j) => parseHrv(j, map)],
    ['activities', () => g.activities(from, to, activityLimit), (j) => { activities = parseActivities(j); }],
    ['weight', () => g.weight(from, to), (j) => parseWeight(j, map)],
  ];

  // One request at a time keeps us well inside Garmin's rate limits.
  for (const [name, call, parse] of steps) {
    try {
      const json = await call();
      if (json != null) {
        parse(json);
        if (keepRaw) raw.push([name, keyPaths(json)]); // field names only, for /api/debug
      }
    } catch (err) {
      errors.push(`${name}: ${err.message}`);
      if (err.status === 401 || err.status === 403 || err.status === 0) break; // key problem: stop early
    }
  }
  return { map, activities, errors, raw };
}

async function save(db, dayMap, activities, extra = []) {
  await runBatches(db, [...dayUpsertStmts(db, dayMap), ...activityUpsertStmts(db, activities), ...extra]);
}

async function finish(db, g, errors, key = 'last_sync') {
  await db.batch([
    setStateStmt(db, key, new Date().toISOString()),
    setStateStmt(db, `${key}_errors`, JSON.stringify(errors)),
    setStateStmt(db, `${key}_calls`, g.calls),
  ]);
}

/**
 * The newest few days (Garmin fills in sleep and stress late). Runs at the top of
 * every hour and when you tap Sync now.
 */
export async function syncRecent(env, { keepRaw = false } = {}) {
  const db = env.DB;
  await ensureSchema(db);
  const g = new Garmin(env);
  const now = localParts(env.TIMEZONE);
  const today = now.date;

  const recent = await fetchWindow(g, addDays(today, -3), today, { keepRaw });
  await save(db, recent.map, recent.activities, recent.raw.map(([name, fields]) => rawStmt(db, name, fields)));

  // Weight was added after history loaded, so fetch all of it once.
  const historyStart = /^\d{4}-\d{2}-\d{2}$/.test(env.HISTORY_START || '') ? env.HISTORY_START : addDays(today, -BACKFILL_MAX_DAYS);
  if (!recent.errors.length && (await getState(db, 'weight_history_from')) !== historyStart) {
    try {
      const map = parseWeight(await g.weight(historyStart, addDays(today, -4)));
      await save(db, map, [], [setStateStmt(db, 'weight_history_from', historyStart)]);
    } catch (err) {
      recent.errors.push(`weight history: ${err.message}`);
    }
  }

  const hasActivities = !!(await db.prepare('SELECT 1 AS x FROM activities LIMIT 1').first());
  await rescoreRange(env, now, addDays(today, -(RESCORE_DAYS - 1)), today, hasActivities);
  try {
    await refreshChallenges(db, today);
  } catch (err) {
    recent.errors.push(`challenges: ${err.message}`);
  }
  await finish(db, g, recent.errors);
  return {
    ok: recent.errors.length === 0, errors: recent.errors,
    days: Object.keys(recent.map).length, activities: recent.activities.length, calls: g.calls,
  };
}

/**
 * One week of history, walking backward until a year is loaded. Runs at half past
 * every hour, in its own run, so neither job uses much CPU time.
 */
export async function syncBackfill(env, { force = false } = {}) {
  const db = env.DB;
  await ensureSchema(db);
  const g = new Garmin(env);
  const now = localParts(env.TIMEZONE);
  const today = now.date;
  const cursor = (await getState(db, 'backfill_to')) || addDays(today, -4);
  // Stop at HISTORY_START (a date in wrangler.jsonc), or a year back if it isn't set.
  // Moving HISTORY_START earlier picks up where the last load stopped.
  const start = /^\d{4}-\d{2}-\d{2}$/.test(env.HISTORY_START || '') ? env.HISTORY_START : addDays(today, -BACKFILL_MAX_DAYS);
  if (cursor < start && !force) {
    await db.batch([setStateStmt(db, 'backfill_done', '1')]);
    return { ok: true, skipped: `history already loaded back to ${start}` };
  }
  const earliest = addDays(cursor, -(BACKFILL_CHUNK_DAYS - 1));
  const from = earliest < start ? start : earliest;

  const chunk = await fetchWindow(g, from, cursor, { activityLimit: 100 });
  const state = [];
  if (!chunk.errors.length) {
    const reachedLimit = from <= start;
    const empty = false; // keep going to HISTORY_START even through gaps (watch off, travel)
    state.push(setStateStmt(db, 'backfill_to', addDays(from, -1)));
    state.push(setStateStmt(db, 'backfill_done', reachedLimit || empty ? '1' : '0'));
  }
  await save(db, chunk.map, chunk.activities, state);

  // Score the new days and the newer days whose baselines they feed into,
  // stopping where the hourly recent sync takes over.
  const hasActivities = !!(await db.prepare('SELECT 1 AS x FROM activities LIMIT 1').first());
  const recentStart = addDays(today, -(RESCORE_DAYS - 1));
  const to = addDays(cursor, CONTEXT_DAYS);
  await rescoreRange(env, now, from, to < recentStart ? to : addDays(recentStart, -1), hasActivities);
  await finish(db, g, chunk.errors, 'last_backfill');
  return { ok: chunk.errors.length === 0, errors: chunk.errors, from, to: cursor, calls: g.calls };
}

// Rescore the days from `from` to `to`, loading earlier days only as baseline context.
async function rescoreRange(env, now, from, to, hasActivities) {
  if (to < from) return;
  const db = env.DB;
  const start = addDays(from, -CONTEXT_DAYS);
  const [{ results: days }, { results: acts }] = await Promise.all([
    db.prepare('SELECT * FROM days WHERE date >= ? AND date <= ? ORDER BY date').bind(start, to).all(),
    db.prepare('SELECT date, duration_s, aerobic_te FROM activities WHERE date >= ? AND date <= ?').bind(start, to).all(),
  ]);
  if (!days.length) return;

  const perDay = {};
  for (const a of acts) {
    const d = (perDay[a.date] ||= { count: 0, seconds: 0, load: 0 });
    d.count++;
    d.seconds += a.duration_s || 0;
    d.load += activityLoad(a);
  }

  const before = days.map((d) => [d.workout_count, d.workout_seconds, d.workout_load, d.pillars, d.score].join('|'));
  for (const d of days) {
    const w = perDay[d.date];
    d.workout_count = w ? w.count : 0;
    d.workout_seconds = w ? Math.round(w.seconds) : 0;
    d.workout_load = w ? Math.round(w.load) : 0;
  }

  const scored = scoreDays(days, {
    today: now.date,
    dayFraction: (now.hour + now.minute / 60) / 24,
    hasActivities,
  });

  // Write only days inside the range whose numbers changed, to keep D1 writes low.
  const stamp = new Date().toISOString();
  const stmts = [];
  scored.forEach((s, i) => {
    const d = days[i];
    if (d.date < from) return;
    const pillars = JSON.stringify(s.pillars);
    const after = [d.workout_count, d.workout_seconds, d.workout_load, pillars, s.score].join('|');
    if (after === before[i]) return;
    stmts.push(
      db.prepare(
        'UPDATE days SET workout_count = ?, workout_seconds = ?, workout_load = ?, pillars = ?, score = ?, updated_at = ? WHERE date = ?'
      ).bind(d.workout_count, d.workout_seconds, d.workout_load, pillars, s.score, stamp, d.date)
    );
  });
  await runBatches(db, stmts, 100);
}

// ---------- HTTP ----------

const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'no-store',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS },
  });
}

async function apiDays(env, url) {
  await ensureSchema(env.DB);
  const n = Math.min(Math.max(Number(url.searchParams.get('n')) || 60, 1), 400);
  const { results } = await env.DB.prepare('SELECT * FROM days ORDER BY date DESC LIMIT ?').bind(n).all();
  const days = results.reverse().map((d) => ({ ...d, pillars: d.pillars ? JSON.parse(d.pillars) : null }));
  const [lastSync, lastErrors, backfillDone, backfillTo] = await Promise.all([
    getState(env.DB, 'last_sync'), getState(env.DB, 'last_sync_errors'),
    getState(env.DB, 'backfill_done'), getState(env.DB, 'backfill_to'),
  ]);
  return json({
    today: localParts(env.TIMEZONE).date,
    weights: WEIGHTS,
    lastSync,
    errors: lastErrors ? JSON.parse(lastErrors) : [],
    backfill: { done: backfillDone === '1', reachedBackTo: backfillTo },
    days,
  });
}

// ---------- goals ----------

const GOAL_KINDS = ['steps_avg', 'sleep_nights', 'workouts', 'intensity', 'step_goal_days', 'sleep_score'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

async function apiGoalsGet(env, url) {
  await ensureSchema(env.DB);
  const week = url.searchParams.get('week');
  if (!DATE_RE.test(week || '')) return json({ error: 'week must be YYYY-MM-DD' }, 400);
  const { results } = await env.DB.prepare(
    'SELECT week_start, kind, target, status FROM goals WHERE week_start IN (?, ?) ORDER BY week_start, kind'
  ).bind(week, addDays(week, -7)).all();
  return json({ goals: results });
}

async function apiGoalsPost(env, request) {
  await ensureSchema(env.DB);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Expected JSON' }, 400); }
  const { week_start: week, kind, status } = body || {};
  const target = Number(body && body.target);
  if (!DATE_RE.test(week || '') || !GOAL_KINDS.includes(kind) || !['accepted', 'skipped', 'cleared'].includes(status)) {
    return json({ error: 'Invalid goal' }, 400);
  }
  if (status === 'cleared') {
    await env.DB.prepare('DELETE FROM goals WHERE week_start = ? AND kind = ?').bind(week, kind).run();
    return json({ ok: true });
  }
  if (!Number.isFinite(target) || target <= 0 || target > 100000) return json({ error: 'Invalid target' }, 400);
  await env.DB.prepare(
    'INSERT INTO goals (week_start, kind, target, status, updated_at) VALUES (?, ?, ?, ?, ?) ' +
    'ON CONFLICT(week_start, kind) DO UPDATE SET target = excluded.target, status = excluded.status, updated_at = excluded.updated_at'
  ).bind(week, kind, target, status, new Date().toISOString()).run();
  return json({ ok: true });
}

// ---------- challenges, achievements, profile ----------

function challengeOut(ch) {
  const pct = ch.target > 0 ? Math.min(ch.value / ch.target, 1) : 0;
  return {
    id: ch.id, period: ch.period, start: ch.start, end: ch.end, kind: ch.kind, cat: ch.cat,
    target: ch.target, param: ch.param, title: ch.title, why: ch.why, status: ch.status,
    value: ch.value, completed_on: ch.completed_on, pct, ...describe(ch),
  };
}

async function apiChallenges(env) {
  await ensureSchema(env.DB);
  const today = localParts(env.TIMEZONE).date;
  await refreshChallenges(env.DB, today);
  const week = mondayOf(today);
  const month = monthStart(today);
  const [{ results }, earned, profile] = await Promise.all([
    env.DB.prepare('SELECT * FROM challenges WHERE start IN (?, ?) ORDER BY period DESC, created_at, id').bind(week, month).all(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM challenges WHERE status = 'done'").first(),
    readProfile(env.DB),
  ]);
  // Walking first, then strength, then the rest.
  const order = ['walk', 'heart', 'lift', 'steps', 'effort', 'sleep', 'calm'];
  const list = results.map(challengeOut).sort((a, b) => order.indexOf(a.cat) - order.indexOf(b.cat));
  return json({
    today,
    profileSet: !!(profile.birthdate && profile.height_in),
    earned: earned ? earned.n : 0,
    week: { start: week, end: addDays(week, 6), items: list.filter((c) => c.period === 'week') },
    month: { start: month, items: list.filter((c) => c.period === 'month') },
  });
}

async function apiAchievements(env) {
  await ensureSchema(env.DB);
  const today = localParts(env.TIMEZONE).date;
  const [{ results: done }, { results: open }, tally] = await Promise.all([
    env.DB.prepare("SELECT * FROM challenges WHERE status = 'done' ORDER BY completed_on DESC, period DESC, id").all(),
    env.DB.prepare("SELECT * FROM challenges WHERE status = 'active' AND end >= ? ORDER BY period DESC, created_at, id").bind(today).all(),
    env.DB.prepare("SELECT period, status, COUNT(*) AS n FROM challenges GROUP BY period, status").all(),
  ]);
  return json({ today, earned: done.map(challengeOut), open: open.map(challengeOut), tally: tally.results });
}

async function apiProfileGet(env) {
  await ensureSchema(env.DB);
  const p = await readProfile(env.DB);
  const today = localParts(env.TIMEZONE).date;
  return json({ ...p, age: p.birthdate ? ageOn(p.birthdate, today) : null });
}

async function apiProfilePost(env, request) {
  await ensureSchema(env.DB);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Expected JSON' }, 400); }
  const today = localParts(env.TIMEZONE).date;
  const birthdate = String((body && body.birthdate) || '');
  const height = Number(body && body.height_in);
  if (!DATE_RE.test(birthdate) || birthdate < '1900-01-01' || birthdate >= today || ageOn(birthdate, today) < 13) {
    return json({ error: 'Enter a birthdate as YYYY-MM-DD' }, 400);
  }
  if (!Number.isFinite(height) || height < 36 || height > 96) return json({ error: 'Height should be 36–96 inches' }, 400);
  const before = await readProfile(env.DB);
  await env.DB.batch([
    setStateStmt(env.DB, 'profile_birthdate', birthdate),
    setStateStmt(env.DB, 'profile_height_in', Math.round(height * 10) / 10),
  ]);
  const changed = before.birthdate !== birthdate || before.height_in !== Math.round(height * 10) / 10;
  // Re-pick this week's and month's unfinished challenges so they can use the new profile.
  if (changed) await refreshChallenges(env.DB, today, { regenerate: true });
  return json({ ok: true, age: ageOn(birthdate, today) });
}

async function apiDebug(env) {
  await ensureSchema(env.DB);
  const { results } = await env.DB.prepare('SELECT endpoint, fetched_at, body FROM raw ORDER BY endpoint').all();
  return json(results.map((r) => {
    let parsed = null;
    try { parsed = JSON.parse(r.body); } catch { /* trimmed or not JSON */ }
    // New rows already hold a list of field paths; older rows hold the whole response.
    const isList = Array.isArray(parsed) && parsed.every((x) => typeof x === 'string');
    return { endpoint: r.endpoint, fetched_at: r.fetched_at, fields: parsed ? (isList ? parsed : keyPaths(parsed)) : ['(not JSON)'] };
  }));
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    if (!(await isAllowed(request, env))) return json({ error: 'Not signed in' }, 403);

    try {
      if (url.pathname === '/api/days' && request.method === 'GET') return await apiDays(env, url);
      if (url.pathname === '/api/goals' && request.method === 'GET') return await apiGoalsGet(env, url);
      if (url.pathname === '/api/goals' && request.method === 'POST') {
        if (request.headers.get('x-stats-request') !== '1') return json({ error: 'Missing request header' }, 400);
        return await apiGoalsPost(env, request);
      }
      if (url.pathname === '/api/debug' && request.method === 'GET') return await apiDebug(env);
      if (url.pathname === '/api/challenges' && request.method === 'GET') return await apiChallenges(env);
      if (url.pathname === '/api/achievements' && request.method === 'GET') return await apiAchievements(env);
      if (url.pathname === '/api/profile' && request.method === 'GET') return await apiProfileGet(env);
      if (url.pathname === '/api/profile' && request.method === 'POST') {
        if (request.headers.get('x-stats-request') !== '1') return json({ error: 'Missing request header' }, 400);
        return await apiProfilePost(env, request);
      }
      if (url.pathname === '/api/sync' && request.method === 'POST') {
        // A custom header can't be sent from another site without permission,
        // so this stops other pages from triggering syncs.
        if (request.headers.get('x-stats-request') !== '1') return json({ error: 'Missing request header' }, 400);
        await ensureSchema(env.DB);
        const last = Number(await getState(env.DB, 'last_manual_sync')) || 0;
        if (Date.now() - last < 2 * 60 * 1000) {
          return json({ error: 'Synced a moment ago. Try again in a couple of minutes.' }, 429);
        }
        await env.DB.batch([setStateStmt(env.DB, 'last_manual_sync', Date.now())]);
        if (url.searchParams.get('backfill') === '1') return json(await syncBackfill(env, { force: true }));
        return json(await syncRecent(env, { keepRaw: true }));
      }
      return json({ error: 'Not found' }, 404);
    } catch (err) {
      console.error(err);
      return json({ error: 'Something went wrong', detail: String(err.message || err) }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    // Two schedules in wrangler.jsonc: ":00" pulls recent days, ":30" loads history.
    const backfill = event.cron === '30 * * * *';
    // Refresh the debug field list once a day, on the midnight run.
    const keepRaw = !backfill && localParts(env.TIMEZONE).hour === 0;
    const job = backfill ? syncBackfill(env) : syncRecent(env, { keepRaw });
    ctx.waitUntil(
      job.then(
        (r) => console.log(backfill ? 'backfill' : 'sync', JSON.stringify(r)),
        (err) => console.error('sync failed', err)
      )
    );
  },
};
