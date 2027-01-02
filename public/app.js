// Dashboard: loads your days from /api/days and draws them as nixie tubes.
// Everything is built with DOM methods and textContent, never innerHTML.

(() => {
  'use strict';

  const PILLARS = [
    { key: 'movement', name: 'Movement', detail: 'steps, intensity, calories' },
    { key: 'workouts', name: 'Workouts', detail: '7-day load' },
    { key: 'recovery', name: 'Recovery', detail: 'sleep, HRV, resting HR' },
    { key: 'energy', name: 'Energy & stress', detail: 'Body Battery, stress' },
  ];

  const $ = (id) => document.getElementById(id);
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  let data = null;
  let range = 'today';
  let goals = null; // set up on load, from goals.js

  // ---------- helpers ----------

  const avg = (vals) => {
    const v = vals.filter(isNum);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  const sum = (vals) => vals.filter(isNum).reduce((a, b) => a + b, 0);
  const round = (v) => (isNum(v) ? Math.round(v) : null);
  const fmt = (v) => (isNum(v) ? Math.round(v).toLocaleString('en-US') : '--');

  function dateObj(s) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function shortDate(s) {
    return dateObj(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  function longDate(s) {
    return dateObj(s).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  }
  // Garmin weeks start on Monday.
  function weekStart(s) {
    const d = dateObj(s);
    const back = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - back);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // One nixie tube: all ten cathodes stacked behind the lit digit, the anode mesh in
  // front, then the glass tip, getter film, support wires, and pins.
  function tubes(container, text) {
    container.replaceChildren();
    for (const ch of String(text)) {
      const t = el('div', 'tube');
      t.setAttribute('aria-hidden', 'true');
      if (ch === '-') t.classList.add('off');
      t.append(el('span', 'pip'), el('span', 'film'), el('span', 'post l'), el('span', 'post r'));
      for (let d = 0; d < 10; d++) t.append(el('span', 'ghost', String(d)));
      const pins = el('span', 'pins');
      for (let i = 0; i < 5; i++) pins.append(el('i'));
      t.append(el('span', 'lit', ch === '-' ? '0' : ch), el('span', 'mesh'), pins);
      container.append(t);
    }
  }

  const sleepWord = (s) => (!isNum(s) ? '' : s >= 90 ? 'excellent' : s >= 80 ? 'good' : s >= 60 ? 'fair' : 'poor');
  const stressWord = (s) => (!isNum(s) ? '' : s <= 25 ? 'Low most of the day' : s <= 50 ? 'Medium' : 'High');
  const titleCase = (s) => (s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') : '');
  function hm(seconds) {
    if (!isNum(seconds)) return '';
    const h = Math.floor(seconds / 3600);
    const m = Math.round((seconds % 3600) / 60);
    return `${h} h ${m} m`;
  }

  // ---------- views ----------

  function periodDays() {
    const days = data.days;
    if (!days.length) return [];
    if (range === 'today') return [days[days.length - 1]];
    return days.slice(-Number(range));
  }

  function renderHeader(period) {
    const last = period[period.length - 1];
    if (range === 'today') $('heading').textContent = longDate(last.date);
    else $('heading').textContent = `${shortDate(period[0].date)} – ${shortDate(last.date)}`;
    $('pillars-title').textContent = range === 'today' ? 'What went into today’s score' : `Average over ${range} days`;
    for (const b of document.querySelectorAll('.range')) b.setAttribute('aria-pressed', String(b.dataset.range === range));
  }

  function renderScore(period) {
    const days = data.days;
    const score = round(avg(period.map((d) => d.score)));
    const box = $('score-tubes');
    tubes(box, isNum(score) ? String(score) : '--');
    box.setAttribute('aria-label', isNum(score) ? `Overall Activity score ${score} out of 100` : 'No score yet');

    const firstIdx = days.indexOf(period[0]);
    const before = days.slice(Math.max(0, firstIdx - 30), firstIdx).map((d) => d.score);
    const baseline = round(avg(before));
    const note = $('score-note');
    note.replaceChildren();
    if (!isNum(score)) {
      note.textContent = 'Waiting for data from Garmin';
    } else if (isNum(baseline) && before.filter(isNum).length >= 5) {
      const diff = score - baseline;
      const sign = diff > 0 ? '+' : diff < 0 ? '−' : '±';
      note.append('out of 100 · ', el('span', 'lit', `${sign}${Math.abs(diff)}`),
        ` vs your 30-day average of ${baseline}`);
    } else {
      note.textContent = 'out of 100';
    }
  }

  function renderPillars(period) {
    const wrap = $('pillars');
    wrap.replaceChildren();
    for (const p of PILLARS) {
      const value = round(avg(period.map((d) => d.pillars && d.pillars[p.key])));
      const weight = Math.round((data.weights[p.key] || 0) * 100);
      const row = el('div', 'pillar');
      const line = el('div', 'pillar-line');
      const name = el('span', 'pillar-name', p.name);
      name.append(el('span', 'muted', ` · ${p.detail}`));
      const val = el('span');
      val.append(el('span', 'lit', isNum(value) ? String(value) : '--'), el('span', 'muted', ` × ${weight}%`));
      line.append(name, val);
      const track = el('div', 'track');
      const fill = el('div', 'fill');
      fill.style.width = `${isNum(value) ? value : 0}%`;
      track.append(fill);
      row.append(line, track);
      wrap.append(row);
    }
  }

  function renderTrend() {
    const last30 = data.days.slice(-30);
    const box = $('trend');
    const tip = $('trend-tip');
    tip.hidden = true;
    box.replaceChildren(tip);
    const scores = last30.map((d) => d.score).filter(isNum);
    for (let i = 0; i < 30 - last30.length; i++) box.append(el('div', 'bar-tube'));
    last30.forEach((d, i) => {
      const tube = el('div', 'bar-tube');
      const bar = el('div', i === last30.length - 1 ? 'bar today' : 'bar');
      // Scale 30-100 to the full height so differences are easy to see.
      const h = isNum(d.score) ? Math.max(4, Math.min(100, ((d.score - 30) / 70) * 100)) : 0;
      bar.style.height = `${h}%`;
      const scoreText = isNum(d.score) ? String(d.score) : '--';
      tube.tabIndex = 0;
      tube.setAttribute('aria-label', `${longDate(d.date)}: ${isNum(d.score) ? `score ${d.score}` : 'no score'}`);
      const show = () => showTip(tube, bar, d.date, scoreText);
      tube.addEventListener('mouseenter', show);
      tube.addEventListener('focus', show);
      tube.addEventListener('click', show); // taps on a phone
      tube.addEventListener('mouseleave', hideTip);
      tube.addEventListener('blur', hideTip);
      tube.append(bar);
      box.append(tube);
    });
    const meta = $('trend-meta');
    meta.replaceChildren();
    if (scores.length) {
      const today = last30[last30.length - 1].score;
      meta.append(`High ${Math.max(...scores)} · Low ${Math.min(...scores)} · Latest `, el('span', 'lit', isNum(today) ? String(today) : '--'));
      box.setAttribute('aria-label', `Daily Overall Activity score for the last ${last30.length} days, from ${Math.min(...scores)} to ${Math.max(...scores)}`);
    }
    $('axis-start').textContent = last30.length ? shortDate(last30[0].date) : '';
    $('axis-mid').textContent = last30.length > 2 ? shortDate(last30[Math.floor(last30.length / 2)].date) : '';
  }

  // Floating readout above the hovered day's bar.
  function showTip(tube, bar, date, scoreText) {
    const box = $('trend');
    const tip = $('trend-tip');
    for (const t of box.querySelectorAll('.bar-tube.active')) t.classList.remove('active');
    tube.classList.add('active');
    $('tip-date').textContent = dateObj(date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    $('tip-score').textContent = scoreText;
    tip.hidden = false;
    const center = tube.offsetLeft + tube.offsetWidth / 2;
    const half = tip.offsetWidth / 2;
    const left = Math.max(half, Math.min(box.clientWidth - half, center));
    const top = Math.max(tip.offsetHeight, tube.offsetTop + bar.offsetTop - 10);
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }

  function hideTip() {
    $('trend-tip').hidden = true;
    for (const t of $('trend').querySelectorAll('.bar-tube.active')) t.classList.remove('active');
  }

  // `digits` pads the number with leading zeros, like a fixed bank of tubes.
  function tile(label, value, unit, note, digits) {
    const t = el('div', 'tile');
    t.append(el('p', 'label', label));
    const row = el('div', 'tile-value');
    const box = el('div', 'tubes tubes-sm');
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', `${label} ${value}`);
    let shown = value === '--' ? '--' : String(value).replace(/,/g, '');
    if (digits) shown = shown === '--' ? '-'.repeat(digits) : shown.padStart(digits, '0');
    tubes(box, shown);
    row.append(box, el('span', 'tile-unit', unit));
    t.append(row, el('p', 'tile-note', note));
    return t;
  }

  function renderTiles(period) {
    const days = data.days;
    const last = period[period.length - 1];
    const single = range === 'today';
    const a = (key) => (single ? last[key] : avg(period.map((d) => d[key])));
    const per = single ? 'today' : 'avg/day';

    // Today view: this week so far (Garmin weeks start Monday).
    // 7- and 30-day views: every day in the selected range.
    const ws = weekStart(last.date);
    const span = single ? days.filter((d) => d.date >= ws && d.date <= last.date) : period;
    const spanUnit = single ? 'this week' : `last ${range} days`;
    const weekIntensity = sum(span.map((d) => d.intensity_min));
    const intensityGoal = [...days].reverse().find((d) => isNum(d.intensity_goal))?.intensity_goal || 150;
    const weekWorkouts = sum(span.map((d) => d.workout_count));
    const weekWorkoutMin = Math.round(sum(span.map((d) => d.workout_seconds)) / 60);
    let intensityNote;
    if (range === '30') {
      intensityNote = `About ${Math.round((weekIntensity / period.length) * 7)} a week (goal ${intensityGoal})`;
    } else if (weekIntensity >= intensityGoal) {
      intensityNote = `Weekly goal of ${intensityGoal} met`;
    } else {
      intensityNote = `${intensityGoal - weekIntensity} to go for ${intensityGoal}`;
    }

    const prior = days.slice(Math.max(0, days.indexOf(period[0]) - 30), days.indexOf(period[0]));
    const rhr = round(a('resting_hr'));
    const rhrBase = round(avg(prior.map((d) => d.resting_hr)));
    let rhrNote = '';
    if (isNum(rhr) && isNum(rhrBase)) {
      const diff = rhr - rhrBase;
      rhrNote = diff === 0 ? 'Right at your average' : `${Math.abs(diff)} ${diff < 0 ? 'below' : 'above'} your average`;
    }

    const steps = round(a('steps'));
    const goal = single ? last.step_goal : round(avg(period.map((d) => d.step_goal)));
    const sleep = round(a('sleep_score'));
    const bbNow = single ? last.bb_latest ?? last.bb_high : round(a('bb_high'));
    const stress = round(a('stress_avg'));
    const hrv = round(a('hrv_avg'));

    const tiles = [
      tile('Steps', isNum(steps) ? fmt(steps) : '--', per,
        isNum(steps) && isNum(goal) && goal > 0 ? `${Math.round((steps / goal) * 100)}% of ${fmt(goal)} goal` : '', 5),
      tile('Intensity minutes', fmt(weekIntensity), spanUnit, intensityNote, 3),
      tile('Workouts', String(weekWorkouts), spanUnit,
        weekWorkouts ? `${weekWorkoutMin} min total` : `None logged ${spanUnit}`, 2),
      tile('Sleep score', isNum(sleep) ? String(sleep) : '--', sleepWord(sleep),
        single ? hm(last.sleep_seconds) : `${range}-day average`),
      tile('HRV', isNum(hrv) ? String(hrv) : '--', 'ms', single ? titleCase(last.hrv_status) : `${range}-day average`),
      tile('Resting heart rate', isNum(rhr) ? String(rhr) : '--', 'bpm', rhrNote),
      tile('Body Battery', isNum(bbNow) ? String(bbNow) : '--', single ? 'now' : 'avg high',
        single && isNum(last.bb_high) ? `High of ${last.bb_high} today` : ''),
      tile('Stress', isNum(stress) ? String(stress) : '--', 'avg', stressWord(stress)),
      weightTile(period, single),
    ];
    $('tiles').replaceChildren(...tiles);
  }

  // Weight: latest weigh-in (Today) or the average of weigh-ins in the range,
  // in pounds, with the change over the previous 30 days.
  const lb = (g) => g / 453.59237;
  function weightTile(period, single) {
    const days = data.days;
    const last = period[period.length - 1];
    const upTo = days.filter((d) => d.date <= last.date && isNum(d.weight_g));
    let value = null;
    let note = 'No weigh-ins yet';
    let latest = null;
    if (single) {
      latest = upTo[upTo.length - 1] || null;
      value = latest ? lb(latest.weight_g) : null;
    } else {
      const inRange = period.filter((d) => isNum(d.weight_g));
      value = inRange.length ? avg(inRange.map((d) => lb(d.weight_g))) : null;
      latest = inRange[inRange.length - 1] || null;
    }
    if (latest) {
      const parts = [`${lb(latest.weight_g).toFixed(1)} lb`];
      const monthAgo = dateKey(addDaysLocal(last.date, -30));
      const before = upTo.filter((d) => d.date <= monthAgo).pop() || upTo.find((d) => d.date < latest.date);
      if (before) {
        const diff = lb(latest.weight_g) - lb(before.weight_g);
        parts.push(`${diff > 0 ? '+' : diff < 0 ? '−' : '±'}${Math.abs(diff).toFixed(1)} since ${shortDate(before.date)}`);
      }
      if (single && latest.date !== last.date) parts.push(`weighed ${shortDate(latest.date)}`);
      if (isNum(latest.body_fat)) parts.push(`${latest.body_fat}% body fat`);
      note = parts.join(' · ');
    }
    return tile('Weight', isNum(value) ? String(Math.round(value)) : '--', single ? 'lb' : 'lb avg', note);
  }

  function addDaysLocal(s, n) {
    const d = dateObj(s);
    d.setDate(d.getDate() + n);
    return d;
  }
  function dateKey(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function renderFooter() {
    const parts = [];
    if (data.lastSync) {
      const t = new Date(data.lastSync).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      parts.push(`Garmin sync ${t}`);
    }
    if (data.backfill && !data.backfill.done && data.backfill.reachedBackTo) {
      parts.push(`Loading history (back to ${shortDate(data.backfill.reachedBackTo)})`);
    }
    $('sync').textContent = parts.join(' · ');
  }

  function showStatus(text) {
    const s = $('status');
    s.textContent = text || '';
    s.hidden = !text;
  }

  function render() {
    if (!data || !data.days.length) {
      $('heading').textContent = 'No data yet';
      showStatus('Nothing has come in from Garmin yet. The first sync runs at the top of the hour.');
      tubes($('score-tubes'), '--');
      renderFooter();
      return;
    }
    const period = periodDays();
    renderHeader(period);
    renderScore(period);
    renderPillars(period);
    renderTrend();
    renderTiles(period);
    renderFooter();
    if (goals) goals.render(data);
    if (data.errors && data.errors.length) {
      showStatus(`The last sync had trouble: ${data.errors.join('; ')}`);
    } else {
      showStatus('');
    }
  }

  // ---------- start ----------

  async function load() {
    try {
      const res = await fetch('/api/days?n=400', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (res.status === 403) {
        showStatus('You’re signed out. Reload the page to sign in again.');
        return;
      }
      if (!res.ok) throw new Error(`The server answered ${res.status}`);
      data = await res.json();
      render();
      document.dispatchEvent(new Event('stats:loaded'));
    } catch (err) {
      showStatus(`Couldn’t load your data. ${err.message}`);
    }
  }

  async function syncNow() {
    const btn = $('sync-btn');
    btn.disabled = true;
    btn.textContent = 'Syncing…';
    try {
      const res = await fetch('/api/sync', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'X-Stats-Request': '1' },
      });
      const result = await res.json().catch(() => ({}));
      if (res.status === 429) {
        showStatus(result.error || 'Synced a moment ago. Try again in a couple of minutes.');
      } else if (!res.ok) {
        showStatus(`Sync didn’t finish. ${result.error || `The server answered ${res.status}`}`);
      } else {
        await load();
        if (result.errors && result.errors.length) showStatus(`Synced with trouble: ${result.errors.join('; ')}`);
      }
    } catch (err) {
      showStatus(`Sync didn’t finish. ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sync now';
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (typeof window.StatsGoals === 'function') goals = window.StatsGoals({ el, tubes });
    $('sync-btn').addEventListener('click', syncNow);
    for (const b of document.querySelectorAll('.range')) {
      b.addEventListener('click', () => {
        range = b.dataset.range;
        render();
      });
    }
    load();
  });
})();
