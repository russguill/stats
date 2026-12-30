// Medallions for challenges, drawn as SVG so they stay sharp at any size.
// Weekly medals have a plain rim; monthly medals have a notched rim.
// Shared by the dashboard (challenges.js) and the achievements page.

(() => {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';

  function node(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
    if (parent) parent.append(n);
    return n;
  }

  // Icons on a 24-unit grid, drawn with strokes.
  const ICONS = {
    walk: [
      ['circle', { cx: 13, cy: 4, r: 2 }],
      ['path', { d: 'M12 7.5 10 14l3 2.5-1 5.5M11.5 9.5l3.5 3 3 .5M10 14l-3.5 2.5' }],
    ],
    heart: [
      ['path', { d: 'M12 20C5 15 2.5 11.5 4 8s6-4 8-.5c2-3.5 6.5-3 8 .5s-1 7-8 12Z' }],
      ['path', { d: 'M5 12h4l1.5-2.5 2 5L14 12h5' }],
    ],
    lift: [
      ['path', { d: 'M3.5 9.5v5M6.5 7v10M17.5 7v10M20.5 9.5v5M6.5 12h11' }],
    ],
    steps: [
      ['ellipse', { cx: 8.5, cy: 8, rx: 2.6, ry: 4 }],
      ['path', { d: 'M7 14.5h3' }],
      ['ellipse', { cx: 15.5, cy: 12, rx: 2.6, ry: 4 }],
      ['path', { d: 'M14 18.5h3' }],
    ],
    sleep: [
      ['path', { d: 'M15.5 4A8 8 0 1 0 20 15.5 6.5 6.5 0 0 1 15.5 4Z' }],
      ['path', { d: 'M18 4.5v3M16.5 6h3' }],
    ],
    effort: [
      ['path', { d: 'M13 2.5 5.5 13.5h6l-1 8 8-11h-6Z' }],
    ],
    calm: [
      ['path', { d: 'M3 9c3-3 6 3 9 0s6 3 9 0M3 15c3-3 6 3 9 0s6 3 9 0' }],
    ],
  };

  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  function stamp(ch) {
    const [y, m, d] = ch.start.split('-').map(Number);
    return ch.period === 'month' ? `${MONTHS[m - 1]} ’${String(y).slice(2)}` : `${MONTHS[m - 1]} ${d}`;
  }

  /** Build one medallion. opts: { size, locked } */
  function medal(ch, opts = {}) {
    const size = opts.size || 120;
    const locked = !!opts.locked;
    const monthly = ch.period === 'month';
    const svg = node('svg', {
      viewBox: '0 0 120 150', width: size, height: Math.round(size * 1.25),
      class: `medal ${monthly ? 'medal-month' : 'medal-week'}${locked ? ' medal-locked' : ''}`,
      role: 'img', 'aria-label': `${locked ? 'Not yet earned' : 'Medallion'}: ${ch.title}`,
    });

    // Ribbon
    node('path', { class: 'm-ribbon', d: 'M30 0h22l14 52H44Z' }, svg);
    node('path', { class: 'm-ribbon m-ribbon-b', d: 'M68 0h22L76 52H54Z' }, svg);
    node('path', { class: 'm-ribbon-line', d: 'M41 0l12.5 46M79 0 66.5 46' }, svg);

    const cx = 60;
    const cy = 98;
    // Rim: notched for monthly medals.
    if (monthly) {
      const pts = [];
      for (let i = 0; i < 48; i++) {
        const r = i % 2 ? 44 : 49;
        const a = (Math.PI * 2 * i) / 48;
        pts.push(`${(cx + r * Math.sin(a)).toFixed(1)},${(cy - r * Math.cos(a)).toFixed(1)}`);
      }
      node('polygon', { class: 'm-rim', points: pts.join(' ') }, svg);
    } else {
      node('circle', { class: 'm-rim', cx, cy, r: 46 }, svg);
    }
    node('circle', { class: 'm-face', cx, cy, r: 40 }, svg);
    node('circle', { class: 'm-ring', cx, cy, r: 34 }, svg);
    if (monthly) node('circle', { class: 'm-ring m-ring-thin', cx, cy, r: 30.5 }, svg);

    const g = node('g', { class: 'm-icon', transform: `translate(${cx - 15} ${cy - 25}) scale(1.25)` }, svg);
    for (const [tag, attrs] of ICONS[ch.cat] || ICONS.steps) node(tag, attrs, g);

    const t = node('text', { class: 'm-stamp', x: cx, y: cy + 20, 'text-anchor': 'middle' }, svg);
    t.textContent = stamp(ch);
    return svg;
  }

  // ---------- shared text helpers ----------

  function dateObj(s) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function short(s) {
    return dateObj(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  function rangeText(ch) {
    if (ch.period === 'month') return dateObj(ch.start).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    return `${short(ch.start)} – ${short(ch.end)}, ${ch.end.slice(0, 4)}`;
  }
  function num(v, decimals) {
    return Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: decimals || 0, minimumFractionDigits: 0 });
  }
  function progressText(ch) {
    return `${num(ch.value, ch.decimals)} / ${num(ch.target)} ${ch.unit}`.trim();
  }

  window.StatsMedal = { medal, rangeText, progressText, short, dateObj };
})();
