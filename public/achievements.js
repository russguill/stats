// The achievements page: earned medallions, open challenges, and the profile form.

(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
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
  function showStatus(text) {
    const s = $('status');
    s.textContent = text;
    s.hidden = !text;
  }

  function medalCard(ch, locked) {
    const M = window.StatsMedal;
    const c = el('figure', `mcard${locked ? ' mcard-locked' : ''}`);
    c.append(M.medal(ch, { size: 120, locked }));
    const cap = el('figcaption', 'mcap');
    cap.append(el('p', 'mtitle', ch.title), el('p', 'muted small', M.rangeText(ch)));
    if (locked) {
      cap.append(el('p', 'soft small', `${M.progressText(ch)} · ${Math.round(ch.pct * 100)}%`));
    } else {
      cap.append(el('p', 'lit small', `Earned ${M.short(ch.completed_on)}`));
    }
    c.append(cap);
    return c;
  }

  function draw(data) {
    const M = window.StatsMedal;
    const count = (period, status) => data.tally.filter((t) => (!period || t.period === period) && t.status === status).reduce((a, t) => a + t.n, 0);
    const pad = (n) => String(n).padStart(2, '0');
    tubes($('count-all'), pad(count(null, 'done')));
    tubes($('count-week'), pad(count('week', 'done')));
    tubes($('count-month'), pad(count('month', 'done')));
    for (const period of ['week', 'month']) {
      const done = count(period, 'done');
      const closed = done + count(period, 'missed');
      $(`rate-${period}`).textContent = closed ? `${done} of ${closed} finished` : '';
    }

    const open = $('open');
    open.replaceChildren();
    if (data.open.length) {
      for (const ch of data.open) open.append(medalCard(ch, true));
    } else {
      open.append(el('p', 'muted small', 'Everything open is done. New challenges arrive Monday and on the first of the month.'));
    }

    const earned = $('earned');
    earned.replaceChildren();
    if (!data.earned.length) {
      const c = el('section', 'card');
      c.append(el('p', 'label', 'Earned'), el('p', 'muted small', 'Your first medallion shows up here when you finish a challenge.'));
      earned.append(c);
      return;
    }
    // Group by the month each medal was earned.
    const groups = new Map();
    for (const ch of data.earned) {
      const key = ch.completed_on.slice(0, 7);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(ch);
    }
    for (const [key, list] of groups) {
      const c = el('section', 'card');
      const head = el('div', 'card-head');
      head.append(el('p', 'label', M.dateObj(`${key}-01`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })),
        el('p', 'muted small', `${list.length} earned`));
      const grid = el('div', 'mgrid');
      for (const ch of list) grid.append(medalCard(ch, false));
      c.append(head, grid);
      earned.append(c);
    }
  }

  async function getJSON(url) {
    const res = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (res.status === 403) throw new Error('You’re signed out. Reload the page to sign in again.');
    if (!res.ok) throw new Error(`The server answered ${res.status}`);
    return res.json();
  }

  async function loadAll() {
    try {
      const [ach, profile] = await Promise.all([getJSON('/api/achievements'), getJSON('/api/profile')]);
      draw(ach);
      fillProfile(profile);
      showStatus('');
    } catch (err) {
      showStatus(`Couldn’t load achievements. ${err.message}`);
    }
  }

  function fillProfile(p) {
    if (p.birthdate) $('p-birth').value = p.birthdate;
    if (p.height_in) {
      $('p-ft').value = String(Math.floor(p.height_in / 12));
      $('p-in').value = String(Math.round(p.height_in % 12));
    }
    $('profile-summary').textContent = p.birthdate && p.height_in
      ? `Age ${p.age} · ${Math.floor(p.height_in / 12)}′${Math.round(p.height_in % 12)}″`
      : 'Not set yet';
  }

  async function saveProfile(e) {
    e.preventDefault();
    const msg = $('profile-msg');
    const ft = Number($('p-ft').value);
    const inch = Number($('p-in').value || 0);
    const birthdate = $('p-birth').value;
    if (!birthdate || !Number.isFinite(ft) || ft < 3) {
      msg.textContent = 'Enter your birthdate and height.';
      return;
    }
    msg.textContent = 'Saving…';
    try {
      const res = await fetch('/api/profile', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Stats-Request': '1' },
        body: JSON.stringify({ birthdate, height_in: ft * 12 + inch }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `The server answered ${res.status}`);
      msg.textContent = 'Saved. Unfinished challenges for this week and month were re-picked to use it.';
      await loadAll();
    } catch (err) {
      msg.textContent = `Couldn’t save. ${err.message}`;
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('profile-form').addEventListener('submit', saveProfile);
    loadAll();
  });
})();
