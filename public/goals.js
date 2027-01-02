// Goals & Insights. Everything here is worked out in the browser from the days
// the dashboard already loaded, so it adds no work for the Worker. Only accepting,
// adjusting, or skipping a goal sends a small save to /api/goals.
//
// app.js calls window.StatsGoals(helpers) once, then .render(data) after each load.

(() => {
  'use strict';

  const SEVEN_HOURS = 7 * 3600;
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const avg = (vals) => {
    const v = vals.filter(isNum);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  const sum = (vals) => vals.filter(isNum).reduce((a, b) => a + b, 0);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const fmt = (v) => Math.round(v).toLocaleString('en-US');
  const signed = (v, digits = 0) => {
    const r = Number(v.toFixed(digits));
    return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r).toFixed(digits)}`;
  };

  function addDays(s, n) {
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + n));
    return dt.toISOString().slice(0, 10);
  }
  function mondayOf(s) {
    const [y, m, d] = s.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return addDays(s, -((dow + 6) % 7));
  }
  function shortDate(s) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  // ---------- goal kinds ----------
  // Each kind knows how to suggest a target from the four weeks before this one,
  // and how to measure progress during a week.

  const KINDS = {
    steps_avg: {
      title: (t) => `Average ${fmt(t)} steps a day`,
      suggest(prior) {
        const base = avg(prior.map((d) => d.steps));
        if (!isNum(base)) return null;
        const target = Math.max(3000, Math.ceil((base * 1.15) / 500) * 500);
        return { target, why: `You’ve averaged ${fmt(base)} over the last four weeks. This is about ${Math.round((target / base - 1) * 100)}% more.` };
      },
      progress(week, ctx) {
        const done = week.filter((d) => d.date < ctx.today && isNum(d.steps));
        const counted = done.length ? done : week.filter((d) => isNum(d.steps));
        const now = avg(counted.map((d) => d.steps)) || 0;
        const left = 7 - done.length;
        const need = left > 0 ? (ctx.target * 7 - sum(done.map((d) => d.steps))) / left : null;
        return {
          now, tubes: String(Math.round(now / 1000)), goalTubes: String(Math.round(ctx.target / 1000)), unit: 'k',
          pct: now / ctx.target, met: done.length === 7 ? now >= ctx.target : null,
          note: done.length
            ? `${fmt(now)} a day so far.${need && need > 0 ? ` About ${fmt(need)} a day for the rest of the week gets you there.` : ''}`
            : 'Counts each finished day. Today joins the average tomorrow.',
          paceOk: !need || need <= ctx.target * 1.1,
        };
      },
    },
    sleep_nights: {
      title: (t) => `${t} nights of 7+ hours`,
      suggest(prior) {
        const nights = prior.filter((d) => isNum(d.sleep_seconds));
        if (nights.length < 7) return null;
        const hit = nights.filter((d) => d.sleep_seconds >= SEVEN_HOURS).length;
        const target = clamp(Math.round(hit / 4) + 1, 2, 7);
        return { target, why: `You slept 7+ hours on ${hit} of the last ${nights.length} nights.` };
      },
      progress(week, ctx) {
        const nights = week.filter((d) => isNum(d.sleep_seconds));
        const now = nights.filter((d) => d.sleep_seconds >= SEVEN_HOURS).length;
        const left = 7 - nights.length;
        const last = nights[nights.length - 1];
        return {
          now, tubes: String(now), goalTubes: String(ctx.target), unit: '',
          pct: now / ctx.target, met: now >= ctx.target ? true : left <= 0 ? false : null,
          note: last ? `Last night: ${Math.floor(last.sleep_seconds / 3600)} h ${Math.round((last.sleep_seconds % 3600) / 60)} m.` : '',
          paceOk: now + left >= ctx.target, leftText: `${left} night${left === 1 ? '' : 's'} left`,
        };
      },
    },
    workouts: {
      title: (t) => (t === 1 ? 'One workout' : `${t} workouts`),
      suggest(prior) {
        if (!prior.length) return null;
        const per = sum(prior.map((d) => d.workout_count)) / 4;
        const target = clamp(Math.round(per) + 1, 1, 6);
        return { target, why: `You’ve averaged ${per.toFixed(1)} workouts a week over the last four weeks.` };
      },
      progress(week, ctx) {
        const now = sum(week.map((d) => d.workout_count));
        const mins = Math.round(sum(week.map((d) => d.workout_seconds)) / 60);
        return {
          now, tubes: String(now), goalTubes: String(ctx.target), unit: '',
          pct: now / ctx.target, met: now >= ctx.target ? true : ctx.daysLeft <= 0 ? false : null,
          note: now ? `${mins} min so far.` : 'None logged yet this week.',
          paceOk: ctx.target - now <= ctx.daysLeft, leftText: `${ctx.daysLeft} day${ctx.daysLeft === 1 ? '' : 's'} left`,
        };
      },
    },
    intensity: {
      title: (t) => `${fmt(t)} intensity minutes`,
      suggest(prior, all) {
        if (!prior.length) return null;
        const per = sum(prior.map((d) => d.intensity_min)) / 4;
        const garmin = [...all].reverse().find((d) => isNum(d.intensity_goal))?.intensity_goal || 150;
        const target = per >= garmin ? garmin : Math.max(30, Math.min(garmin, Math.ceil((per * 1.25) / 10) * 10));
        return { target, why: `You’ve averaged ${fmt(per)} a week. Garmin’s weekly goal for you is ${garmin}.` };
      },
      progress(week, ctx) {
        const now = sum(week.map((d) => d.intensity_min));
        return {
          now, tubes: String(now), goalTubes: String(ctx.target), unit: '',
          pct: now / ctx.target, met: now >= ctx.target ? true : ctx.daysLeft <= 0 ? false : null,
          note: now >= ctx.target ? 'Weekly goal met.' : `${fmt(ctx.target - now)} to go.`,
          paceOk: now >= ctx.target * ((7 - ctx.daysLeft) / 7) * 0.9, leftText: `${ctx.daysLeft} day${ctx.daysLeft === 1 ? '' : 's'} left`,
        };
      },
    },
    step_goal_days: {
      title: (t) => `Hit your step goal ${t} day${t === 1 ? '' : 's'}`,
      suggest(prior) {
        const days = prior.filter((d) => isNum(d.steps) && isNum(d.step_goal));
        if (days.length < 7) return null;
        const hit = days.filter((d) => d.steps >= d.step_goal).length;
        const target = clamp(Math.round(hit / 4) + 1, 1, 7);
        return { target, why: `You hit Garmin’s step goal on ${hit} of the last ${days.length} days.` };
      },
      progress(week, ctx) {
        const now = week.filter((d) => isNum(d.steps) && isNum(d.step_goal) && d.steps >= d.step_goal).length;
        return {
          now, tubes: String(now), goalTubes: String(ctx.target), unit: '',
          pct: now / ctx.target, met: now >= ctx.target ? true : ctx.daysLeft <= 0 ? false : null,
          note: 'Garmin’s daily step goal, which adjusts as you go.',
          paceOk: ctx.target - now <= ctx.daysLeft + 1, leftText: `${ctx.daysLeft} day${ctx.daysLeft === 1 ? '' : 's'} left`,
        };
      },
    },
    sleep_score: {
      title: (t) => `Average sleep score of ${t}`,
      suggest(prior) {
        const base = avg(prior.map((d) => d.sleep_score));
        if (!isNum(base)) return null;
        const target = Math.min(90, Math.round(base) + 5);
        return { target, why: `Your sleep score has averaged ${Math.round(base)} over the last four weeks.` };
      },
      progress(week, ctx) {
        const scores = week.map((d) => d.sleep_score).filter(isNum);
        const now = avg(scores) || 0;
        return {
          now, tubes: String(Math.round(now)), goalTubes: String(ctx.target), unit: '',
          pct: now / ctx.target, met: scores.length >= 7 ? now >= ctx.target : null,
          note: scores.length ? `${scores.length} night${scores.length === 1 ? '' : 's'} so far.` : 'No nights yet this week.',
          paceOk: now >= ctx.target - 3,
        };
      },
    },
  };

  const ORDER = ['steps_avg', 'sleep_nights', 'workouts', 'intensity', 'step_goal_days', 'sleep_score'];

  // ---------- insights ----------

  function strength(n) {
    return n >= 15 ? 3 : n >= 8 ? 2 : n >= 5 ? 1 : 0;
  }
  const STRENGTH_WORD = { 1: 'Early hunch', 2: 'Moderate', 3: 'Strong' };

  // Compare the mean of `value` between two groups of days.
  function split(pairs, test, value) {
    const a = pairs.filter((p) => test(p) && isNum(value(p))).map(value);
    const b = pairs.filter((p) => !test(p) && isNum(value(p))).map(value);
    if (a.length < 5 || b.length < 5) return null;
    return { diff: avg(a) - avg(b), n: Math.min(a.length, b.length), na: a.length, nb: b.length };
  }

  function computeInsights(days) {
    const out = [];
    const byDate = Object.fromEntries(days.map((d) => [d.date, d]));
    // Sleep is filed under the day you wake up, so "that night" is the next day's record.
    const pairs = days.map((d) => ({ d, next: byDate[addDays(d.date, 1)] })).filter((p) => p.next);
    const nextSleep = (p) => p.next.sleep_score;

    const stepsSorted = days.map((d) => d.steps).filter(isNum).sort((a, b) => a - b);
    let line = 8000;
    if (stepsSorted.filter((s) => s >= line).length < 5 && stepsSorted.length) {
      line = Math.round(stepsSorted[Math.floor(stepsSorted.length / 2)] / 500) * 500;
    }
    const s1 = split(pairs, (p) => p.d.steps >= line, nextSleep);
    if (s1 && Math.abs(s1.diff) >= 3) {
      out.push({ big: signed(s1.diff), unit: 'sleep score', n: s1.n, basis: `${s1.na} of ${s1.na + s1.nb} days`,
        text: `Your sleep score averages ${Math.abs(Math.round(s1.diff))} points ${s1.diff > 0 ? 'higher' : 'lower'} after days you walk ${fmt(line)}+ steps.` });
    }

    const s2 = split(pairs, (p) => (p.d.workout_count || 0) > 0, nextSleep);
    if (s2 && Math.abs(s2.diff) >= 3) {
      out.push({ big: signed(s2.diff), unit: 'sleep score', n: s2.n, basis: `${s2.na} workout days`,
        text: `On nights after a workout, your sleep score averages ${Math.abs(Math.round(s2.diff))} points ${s2.diff > 0 ? 'higher' : 'lower'}.` });
    }

    const s3 = split(days.map((d) => ({ d })), (p) => p.d.sleep_seconds >= SEVEN_HOURS, (p) => p.d.bb_high);
    if (s3 && Math.abs(s3.diff) >= 5) {
      out.push({ big: signed(s3.diff), unit: 'Body Battery', n: s3.n, basis: `${s3.na} nights of 7+ hours`,
        text: `After a 7-hour night, your Body Battery peaks about ${Math.abs(Math.round(s3.diff))} points ${s3.diff > 0 ? 'higher' : 'lower'} that day.` });
    }

    const s4 = split(pairs, (p) => p.d.stress_avg >= 40, nextSleep);
    if (s4 && Math.abs(s4.diff) >= 3) {
      out.push({ big: signed(s4.diff), unit: 'sleep score', n: s4.n, basis: `${s4.na} high-stress days`,
        text: `After a high-stress day (average 40+), your sleep score averages ${Math.abs(Math.round(s4.diff))} points ${s4.diff > 0 ? 'higher' : 'lower'}.` });
    }

    // Two-week trends: the last 14 days against the 14 before.
    const recent = days.slice(-14);
    const before = days.slice(-28, -14);
    const trend = (key) => {
      const a = recent.map((d) => d[key]).filter(isNum);
      const b = before.map((d) => d[key]).filter(isNum);
      if (a.length < 5 || b.length < 5) return null;
      return { diff: avg(a) - avg(b), base: avg(b), n: Math.min(a.length, b.length) };
    };
    const rhr = trend('resting_hr');
    if (rhr && Math.abs(rhr.diff) >= 1.5) {
      out.push({ big: signed(rhr.diff), unit: 'bpm', n: rhr.n, basis: '14-day trend',
        text: `Your resting heart rate has ${rhr.diff > 0 ? 'crept up' : 'come down'} ${Math.abs(Math.round(rhr.diff))} bpm over the last two weeks.` });
    }
    const steps = trend('steps');
    if (steps && steps.base > 0 && Math.abs(steps.diff / steps.base) >= 0.1) {
      const pct = (steps.diff / steps.base) * 100;
      out.push({ big: `${signed(pct)}%`, unit: 'steps', n: steps.n, basis: '14-day trend',
        text: `You’re averaging ${Math.abs(Math.round(pct))}% ${pct > 0 ? 'more' : 'fewer'} steps than the two weeks before.` });
    }

    const weighIns = days.filter((d) => isNum(d.weight_g));
    if (weighIns.length >= 3) {
      const last = weighIns[weighIns.length - 1];
      const ref = weighIns.filter((d) => d.date <= addDays(last.date, -28)).pop() || weighIns[0];
      const diff = (last.weight_g - ref.weight_g) / 453.59237;
      if (ref !== last && Math.abs(diff) >= 1) {
        out.push({ big: signed(diff, 1), unit: 'lb', n: weighIns.length >= 8 ? 15 : weighIns.length >= 5 ? 8 : 5,
          basis: `${weighIns.length} weigh-ins`,
          text: `Your weight is ${diff > 0 ? 'up' : 'down'} ${Math.abs(diff).toFixed(1)} lb since ${shortDate(ref.date)}.` });
      }
    }

    return out
      .map((i) => ({ ...i, level: strength(i.n) }))
      .filter((i) => i.level > 0)
      .sort((a, b) => b.level - a.level)
      .slice(0, 4);
  }

  // ---------- rendering ----------

  window.StatsGoals = function setup(h) {
    const { el, tubes } = h;
    const state = { goals: [], refresh: 0, adjusting: null, data: null, loaded: false, error: '' };

    async function loadGoals(week) {
      try {
        const res = await fetch(`/api/goals?week=${week}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(`The server answered ${res.status}`);
        state.goals = (await res.json()).goals || [];
        state.error = '';
      } catch (err) {
        state.error = `Couldn’t load goals. ${err.message}`;
      }
      state.loaded = true;
    }

    async function save(week, kind, target, status) {
      const res = await fetch('/api/goals', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Stats-Request': '1' },
        body: JSON.stringify({ week_start: week, kind, target, status }),
      });
      if (!res.ok) throw new Error(`The server answered ${res.status}`);
      state.goals = state.goals.filter((g) => !(g.week_start === week && g.kind === kind));
      if (status !== 'cleared') state.goals.push({ week_start: week, kind, target, status });
    }

    function button(label, cls, onClick, aria) {
      const b = el('button', `gbtn ${cls || ''}`.trim(), label);
      b.type = 'button';
      if (aria) b.setAttribute('aria-label', aria);
      b.addEventListener('click', onClick);
      return b;
    }

    function act(fn) {
      return async () => {
        try {
          await fn();
          state.adjusting = null;
          draw();
        } catch (err) {
          state.error = `Couldn’t save that goal. ${err.message}`;
          draw();
        }
      };
    }

    function suggestionCard(week, s) {
      const card = el('div', 'gcard');
      card.append(el('p', 'gtitle', KINDS[s.kind].title(s.target)), el('p', 'gwhy', s.why));
      const row = el('div', 'gbtns');
      if (state.adjusting === s.kind) {
        const id = `adjust-${s.kind}`;
        const label = el('label', 'sr-only', `New target for ${KINDS[s.kind].title(s.target)}`);
        label.htmlFor = id;
        const input = el('input', 'ginput');
        input.id = id;
        input.type = 'number';
        input.min = '1';
        input.inputMode = 'numeric';
        input.value = String(s.target);
        row.append(label, input,
          button('Save', 'primary', act(() => {
            const v = Math.round(Number(input.value));
            if (!Number.isFinite(v) || v <= 0) throw new Error('Enter a number above zero.');
            return save(week, s.kind, v, 'accepted');
          })),
          button('Cancel', '', () => { state.adjusting = null; draw(); }));
        setTimeout(() => input.focus(), 0);
      } else {
        row.append(
          button('Accept', 'primary', act(() => save(week, s.kind, s.target, 'accepted'))),
          button('Adjust', '', () => { state.adjusting = s.kind; draw(); }),
          button('Skip', 'quiet', act(() => save(week, s.kind, s.target, 'skipped'))),
        );
      }
      card.append(row);
      return card;
    }

    function goalRow(g, week, ctxBase) {
      const kind = KINDS[g.kind];
      const p = kind.progress(week, { ...ctxBase, target: g.target });
      const row = el('div', 'grow');
      const nums = el('div', 'gnums');
      nums.setAttribute('role', 'img');
      nums.setAttribute('aria-label', `${kind.title(g.target)}: ${Math.round(p.now)} so far`);
      const a = el('div', 'tubes tubes-sm');
      tubes(a, p.tubes);
      const b = el('div', 'tubes tubes-sm dim');
      tubes(b, p.goalTubes);
      nums.append(a, el('span', 'gslash', '/'), b, el('span', 'gunit', p.unit));
      const body = el('div', 'gbody');
      const head = el('div', 'ghead');
      let status;
      if (p.met === true) status = 'Goal met';
      else if (p.met === false) status = 'Week’s over';
      else status = p.leftText || (p.paceOk ? 'On pace' : 'Behind pace');
      const name = el('span', 'gname', kind.title(g.target));
      const right = el('span', p.met ? 'lit gstatus' : 'gstatus', status);
      head.append(name, right);
      const track = el('div', 'track');
      const fill = el('div', 'fill');
      fill.style.width = `${Math.round(clamp(p.pct, 0, 1) * 100)}%`;
      track.append(fill);
      const foot = el('div', 'gfoot');
      foot.append(el('p', 'gnote', p.note), button('Remove', 'link', act(() => save(ctxBase.week, g.kind, g.target, 'cleared')), `Remove goal: ${kind.title(g.target)}`));
      body.append(head, track, foot);
      row.append(nums, body);
      return row;
    }

    function draw() {
      const data = state.data;
      const root = document.getElementById('goals');
      if (!root || !data || !data.days.length) return;
      root.replaceChildren();
      const today = data.today;
      const week = mondayOf(today);
      const lastWeek = addDays(week, -7);
      const days = data.days;
      const weekDays = days.filter((d) => d.date >= week && d.date <= addDays(week, 6));
      const prior = days.filter((d) => d.date >= addDays(week, -28) && d.date < week);
      const daysLeft = 6 - Math.round((Date.parse(today) - Date.parse(week)) / 86400000);
      const ctxBase = { today, daysLeft, week };

      const head = el('div', 'gsection-head');
      head.append(el('h2', 'gh2', 'Goals & Insights'), el('p', 'muted small', `Week of ${shortDate(week)} – ${shortDate(addDays(week, 6))}`));
      root.append(head);
      if (state.error) root.append(el('p', 'status', state.error));

      const mine = state.goals.filter((g) => g.week_start === week);
      const accepted = mine.filter((g) => g.status === 'accepted');
      const decided = new Set(mine.map((g) => g.kind));

      // Suggestions: show until three goals are accepted.
      if (accepted.length < 3) {
        const pool = ORDER.filter((k) => !decided.has(k))
          .map((k) => ({ kind: k, ...(KINDS[k].suggest(prior, days) || {}) }))
          .filter((s) => isNum(s.target));
        const want = 3 - accepted.length;
        const start = pool.length ? (state.refresh * want) % pool.length : 0;
        const shown = [];
        for (let i = 0; i < Math.min(want, pool.length); i++) shown.push(pool[(start + i) % pool.length]);
        if (shown.length) {
          const box = el('section', 'gsuggest');
          const top = el('div', 'gsuggest-head');
          const right = el('div', 'gsuggest-right');
          right.append(el('p', 'muted small', 'Based on your last four weeks'));
          if (pool.length > want) {
            right.append(button('Refresh', '', () => { state.refresh++; state.adjusting = null; draw(); }, 'Show different suggestions'));
          }
          top.append(el('p', 'label lit-label', accepted.length ? 'Pick another goal' : 'New goals for this week'), right);
          const grid = el('div', 'ggrid');
          for (const s of shown) grid.append(suggestionCard(week, s));
          box.append(top, grid);
          root.append(box);
        }
      }

      if (accepted.length) {
        const card = el('section', 'card gweek');
        const top = el('div', 'card-head');
        top.append(el('p', 'label', 'This week’s goals'), el('p', 'muted small', `Day ${7 - daysLeft} of 7`));
        card.append(top);
        for (const g of ORDER.map((k) => accepted.find((a) => a.kind === k)).filter(Boolean)) card.append(goalRow(g, weekDays, ctxBase));
        root.append(card);
      }

      const insights = computeInsights(days);
      const ihead = el('div', 'card-head');
      const first = days.find((d) => isNum(d.score)) || days[0];
      ihead.append(el('p', 'label', 'What your data is saying'), el('p', 'muted small', `Based on ${shortDate(first.date)} – ${shortDate(today)} · ${days.length} days`));
      root.append(ihead);
      if (insights.length) {
        const grid = el('div', 'igrid');
        for (const i of insights) {
          const c = el('div', 'icard');
          const big = el('div', 'ibig');
          big.append(el('span', 'lit inum', i.big), el('span', 'muted small', i.unit));
          const foot = el('div', 'ifoot');
          const dots = el('div', 'idots');
          dots.setAttribute('role', 'img');
          dots.setAttribute('aria-label', `${STRENGTH_WORD[i.level]} pattern`);
          for (let k = 0; k < 3; k++) dots.append(el('span', k < i.level ? 'dot on' : 'dot'));
          dots.append(el('span', 'small soft', STRENGTH_WORD[i.level]));
          foot.append(dots, el('span', 'muted small', i.basis));
          c.append(big, el('p', 'itext', i.text), foot);
          grid.append(c);
        }
        root.append(grid);
      } else {
        root.append(el('p', 'muted small', 'No clear patterns yet. Insights appear once one holds across enough days.'));
      }

      // Last week's recap, if there were goals.
      const prev = state.goals.filter((g) => g.week_start === lastWeek && g.status === 'accepted');
      if (prev.length) {
        const prevDays = days.filter((d) => d.date >= lastWeek && d.date < week);
        const results = prev.map((g) => {
          const p = KINDS[g.kind].progress(prevDays, { today, daysLeft: 0, week: lastWeek, target: g.target });
          return { g, met: p.now >= g.target };
        });
        const met = results.filter((r) => r.met).length;
        const recap = el('section', 'grecap');
        const left = el('div', 'grecap-text');
        left.append(el('p', 'label', `Last week · ${shortDate(lastWeek)} – ${shortDate(addDays(lastWeek, 6))}`),
          el('p', 'soft small', results.map((r) => `${r.met ? '✓' : '·'} ${KINDS[r.g.kind].title(r.g.target)}`).join('   ')));
        const right = el('div', 'grecap-num');
        right.append(el('span', 'lit inum', String(met)), el('span', 'muted small', `of ${prev.length} goals met`));
        recap.append(left, right);
        root.append(recap);
      }

      root.append(el('p', 'muted small gfoot-note', 'Insights only appear once a pattern holds across enough days. Three lit dots means it has held for most of your history. One means it’s an early hunch worth watching.'));
    }

    return {
      async render(data) {
        state.data = data;
        if (!state.loaded && data && data.today) await loadGoals(mondayOf(data.today));
        draw();
      },
      async reload(data) {
        state.data = data;
        if (data && data.today) await loadGoals(mondayOf(data.today));
        draw();
      },
    };
  };
})();
