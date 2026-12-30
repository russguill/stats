// This week's and this month's challenges on the dashboard.
// The Worker picks them and tracks progress; this file only draws them.

(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function daysLeft(today, end) {
    const [y1, m1, d1] = today.split('-').map(Number);
    const [y2, m2, d2] = end.split('-').map(Number);
    return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
  }

  function statusText(ch, today) {
    if (ch.status === 'done') return 'Done';
    if (ch.status === 'missed') return 'Missed';
    const left = daysLeft(today, ch.end);
    if (left < 0) return 'Waiting on late data';
    if (ch.atEnd && ch.value >= ch.target) return 'On track · counts at the end';
    return left === 0 ? 'Last day' : `${left + 1} days left`;
  }

  function card(ch, today) {
    const M = window.StatsMedal;
    const c = el('article', `ccard${ch.status === 'done' ? ' ccard-done' : ''}`);
    const top = el('div', 'ctop');
    top.append(M.medal(ch, { size: 56, locked: ch.status !== 'done' }));
    const text = el('div', 'ctext');
    text.append(el('p', 'ctitle', ch.title), el('p', 'cwhy', ch.why));
    top.append(text);
    const track = el('div', 'track');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', ch.title);
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(Math.round(ch.pct * 100)));
    const fill = el('div', 'fill');
    fill.style.width = `${Math.round(ch.pct * 100)}%`;
    track.append(fill);
    const foot = el('div', 'cfoot');
    foot.append(el('span', 'soft small', M.progressText(ch)), el('span', ch.status === 'done' ? 'lit gstatus' : 'gstatus', statusText(ch, today)));
    c.append(top, track, foot);
    return c;
  }

  function draw(data) {
    const root = $('challenges');
    if (!root) return;
    root.replaceChildren();
    const M = window.StatsMedal;

    const head = el('div', 'gsection-head');
    const left = el('div', 'chead-left');
    left.append(el('h2', 'gh2', 'Challenges'), el('p', 'muted small', `${data.earned} medallion${data.earned === 1 ? '' : 's'} earned`));
    const link = el('a', 'sync', 'Achievements');
    link.href = '/achievements.html';
    head.append(left, link);
    root.append(head);

    if (!data.profileSet) {
      const p = el('p', 'status');
      p.append('Add your birthdate and height on the ');
      const a = el('a', 'inline-link', 'Achievements page');
      a.href = '/achievements.html#profile';
      p.append(a, ' to unlock miles and heart rate challenges.');
      root.append(p);
    }

    const week = el('section', 'card cblock');
    const wh = el('div', 'card-head');
    wh.append(el('p', 'label', 'This week'), el('p', 'muted small', M.rangeText({ period: 'week', start: data.week.start, end: data.week.end })));
    week.append(wh);
    if (data.week.items.length) {
      const grid = el('div', 'cgrid');
      for (const ch of data.week.items) grid.append(card(ch, data.today));
      week.append(grid);
    } else {
      week.append(el('p', 'muted small', 'This week’s challenges show up after the next sync.'));
    }
    root.append(week);

    const month = el('section', 'card cblock');
    const mh = el('div', 'card-head');
    mh.append(el('p', 'label', 'This month'), el('p', 'muted small', M.rangeText({ period: 'month', start: data.month.start })));
    month.append(mh);
    if (data.month.items.length) {
      const grid = el('div', 'cgrid');
      for (const ch of data.month.items) grid.append(card(ch, data.today));
      month.append(grid);
    } else {
      month.append(el('p', 'muted small', 'Monthly challenges start on the first of next month, so you get a full month at each one.'));
    }
    root.append(month);
  }

  async function load() {
    const root = $('challenges');
    if (!root || !window.StatsMedal) return;
    try {
      const res = await fetch('/api/challenges', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`The server answered ${res.status}`);
      draw(await res.json());
    } catch (err) {
      root.replaceChildren(el('p', 'status', `Couldn’t load challenges. ${err.message}`));
    }
  }

  // app.js fires this after each load, including after Sync now.
  document.addEventListener('stats:loaded', load);
})();
