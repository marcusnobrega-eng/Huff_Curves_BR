/* Huff-BR introduction: one explanatory animation per step, drawn in SVG and driven by requestAnimationFrame.
   1 the mass curve is built while a time cursor sweeps the event
   2 an event is split into quarters, the quarter depths are summed and the class follows (cycles Q1 to Q4)
   3 gauges appear on the map, a cursor selects one and its card opens
   4 the median curve is sampled at equal time steps and each increment becomes a hyetograph bar
   With reduced motion, or window.__HUFF_GUIDE_FINAL, every step is drawn in its final state. */
(function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const Q = { 1: '#24557F', 2: '#45A29E', 3: '#DA8A2E', 4: '#A23B3B' };
  const INK = '#13283D';
  const MUTED = '#586B7E';
  const LINE = '#BCC8D4';
  const SOFT = '#D6DFE8';
  const EMBER = '#D2593A';   // ember accent
  const tr = (key, vars) => (window.t ? window.t(key, vars) : key);
  const loc = () => (window.HuffI18n ? window.HuffI18n.locale : undefined);

  // event profiles: fraction of the event depth in each of 12 equal time steps, one per class
  const PROFILES = {
    1: [0.16, 0.20, 0.14, 0.10, 0.08, 0.07, 0.06, 0.05, 0.05, 0.04, 0.03, 0.02],
    2: [0.04, 0.06, 0.09, 0.16, 0.18, 0.12, 0.08, 0.07, 0.06, 0.06, 0.05, 0.03],
    3: [0.03, 0.05, 0.06, 0.08, 0.07, 0.09, 0.15, 0.17, 0.12, 0.08, 0.06, 0.04],
    4: [0.03, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.10, 0.14, 0.17, 0.14],
  };
  const cumulative = (f) => f.reduce((acc, v) => { acc.push(acc[acc.length - 1] + v); return acc; }, [0]);
  const quarterSums = (f) => [0, 1, 2, 3].map((k) => f[3 * k] + f[3 * k + 1] + f[3 * k + 2]);

  const ease = {
    lin: (x) => x,
    out: (x) => 1 - Math.pow(1 - x, 3),
    inOut: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
    back: (x) => { const c1 = 1.70158; const c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); },
  };
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const lerp = (a, b, p) => a + (b - a) * p;

  function el(tag, attrs, parent) {
    const node = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach((k) => node.setAttribute(k, attrs[k]));
    if (parent) parent.appendChild(node);
    return node;
  }
  function text(parent, x, y, str, attrs) {
    const node = el('text', Object.assign({ x, y, class: 'hw-t' }, attrs || {}), parent);
    node.textContent = str;
    return node;
  }
  // "P / P" with a subscript T, as in the paper
  function ratioLabel(parent, x, y, attrs) {
    const node = el('text', Object.assign({ x, y, class: 'hw-t hw-muted' }, attrs || {}), parent);
    node.appendChild(document.createTextNode('P / P'));
    const sub = el('tspan', { 'baseline-shift': 'sub', 'font-size': '75%' }, node);
    sub.textContent = 'T';
    return node;
  }
  function polyPath(points) {
    return points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  }
  function smoothPath(points) {
    if (points.length < 3) return polyPath(points);
    let d = `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
    for (let i = 0; i < points.length - 1; i += 1) {
      const p0 = points[Math.max(0, i - 1)];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[Math.min(points.length - 1, i + 2)];
      const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
      const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += ` C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
    }
    return d;
  }

  // ── timeline runner: tasks are {at, dur, fn(p), ease}; loop restarts after `loop` ms ──
  let raf = null;
  let current = null;
  function finalOnly() {
    return window.__HUFF_GUIDE_FINAL || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function run(tasks, loop, onLoop) {
    stop();
    const total = tasks.reduce((m, task) => Math.max(m, task.at + task.dur), 0);
    if (finalOnly()) {
      tasks.forEach((task) => task.fn(1));
      return;
    }
    let start = performance.now();
    current = { tasks, total, loop };
    const tick = (now) => {
      const elapsed = now - start;
      tasks.forEach((task) => {
        const raw = (elapsed - task.at) / task.dur;
        if (raw < 0 && !task.started) return;
        task.started = true;
        if (task.done && raw >= 1) return;
        const p = clamp(raw);
        task.fn((task.ease || ease.out)(p));
        if (p >= 1) task.done = true;
      });
      if (elapsed >= total + (loop || 0)) {
        if (!loop) { raf = null; return; }
        if (onLoop) onLoop();
        tasks.forEach((task) => { task.started = false; task.done = false; });
        start = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }
  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    current = null;
  }

  // ── step 0: counters ──
  function playIntro() {
    const nodes = Array.from(document.querySelectorAll('#welcomeStep0 [data-count]'));
    const fmt = (v) => Math.round(v).toLocaleString(loc());
    run(nodes.map((node, i) => ({
      at: 250 + i * 160,
      dur: 1500,
      ease: ease.out,
      fn: (p) => { node.textContent = fmt(Number(node.dataset.count) * p); },
    })));
  }

  // ── step 1: mass curve built by a sweeping time cursor ──
  function playMassCurve(svg) {
    svg.setAttribute('viewBox', '0 0 440 238');
    svg.innerHTML = '';
    const x0 = 52; const w = 366;
    const hyetoBase = 84; const hyetoTop = 22;
    const cTop = 108; const cBase = 204;
    const f = PROFILES[1];
    const cum = cumulative(f);
    const xAt = (tau) => x0 + tau * w;
    const yC = (v) => cBase - v * (cBase - cTop);

    const defs = el('defs', {}, svg);
    const clip = el('clipPath', { id: 'g1clip' }, defs);
    const clipRect = el('rect', { x: x0 - 2, y: cTop - 12, width: 0, height: cBase - cTop + 24 }, clip);

    const frame = el('g', { opacity: 0 }, svg);
    el('line', { x1: x0, y1: hyetoBase, x2: x0 + w, y2: hyetoBase, class: 'hw-axis' }, frame);
    el('line', { x1: x0, y1: cBase, x2: x0 + w, y2: cBase, class: 'hw-axis' }, frame);
    el('line', { x1: x0, y1: cTop, x2: x0, y2: cBase, class: 'hw-axis' }, frame);
    el('line', { x1: x0, y1: cTop, x2: x0 + w, y2: cTop, stroke: LINE, 'stroke-dasharray': '2 4' }, frame);
    el('line', { x1: x0, y1: cBase, x2: x0 + w, y2: cTop, stroke: '#A3B0BD', 'stroke-dasharray': '2 4', 'stroke-width': 1.2 }, frame);
    text(frame, x0 - 8, cBase + 4, '0', { class: 'hw-t hw-muted hw-small', 'text-anchor': 'end' });
    text(frame, x0 - 8, cTop + 4, '1', { class: 'hw-t hw-muted hw-small', 'text-anchor': 'end' });
    [0, 0.25, 0.5, 0.75, 1].forEach((v) => text(frame, xAt(v), cBase + 16, v.toLocaleString(loc()), { class: 'hw-t hw-muted hw-small', 'text-anchor': 'middle' }));
    text(frame, x0 + w / 2, cBase + 32, tr('gTime'), { class: 'hw-t hw-muted', 'text-anchor': 'middle' });
    text(frame, x0 + 4, hyetoTop - 6, tr('gIncrement'), { class: 'hw-t hw-muted hw-small' });
    text(frame, x0 + 8, cTop + 14, tr('gCumulative'), { class: 'hw-t hw-muted hw-small' });

    const bw = w / 12;
    const bars = f.map((v, i) => el('rect', {
      x: x0 + i * bw + 2.5, width: bw - 5, y: hyetoBase, height: 0, rx: 3, fill: SOFT, class: 'g-bar',
    }, svg));
    const pts = cum.map((v, i) => [xAt(i / 12), yC(v)]);
    const curve = el('path', { d: smoothPath(pts), fill: 'none', stroke: Q[1], 'stroke-width': 3, 'stroke-linecap': 'round', 'clip-path': 'url(#g1clip)' }, svg);
    const area = el('path', { d: `${smoothPath(pts)} L${xAt(1)} ${cBase} L${x0} ${cBase} Z`, fill: Q[1], opacity: 0.08, 'clip-path': 'url(#g1clip)' }, svg);
    svg.insertBefore(area, curve);
    const cursor = el('line', { x1: x0, y1: hyetoTop - 2, x2: x0, y2: cBase, stroke: EMBER, 'stroke-width': 1.6, 'stroke-dasharray': '4 3', opacity: 0 }, svg);
    const dot = el('circle', { cx: x0, cy: cBase, r: 5, fill: Q[1], stroke: '#fff', 'stroke-width': 2, opacity: 0 }, svg);
    const readout = el('g', { opacity: 0 }, svg);
    const rBg = el('rect', { x: 0, y: 0, width: 132, height: 24, rx: 7, fill: '#fff', stroke: LINE }, readout);
    const rText = el('text', { x: 9, y: 16, class: 'hw-t hw-small hw-strong' }, readout);
    const tPart = el('tspan', {}, rText);
    const pPart = el('tspan', { dx: 6 }, rText);
    pPart.appendChild(document.createTextNode('P/P'));
    const sub = el('tspan', { 'baseline-shift': 'sub', 'font-size': '75%' }, pPart);
    sub.textContent = 'T';
    const pVal = el('tspan', {}, pPart);
    void rBg;

    const interp = (tau) => {
      const k = Math.min(11, Math.floor(tau * 12));
      const local = tau * 12 - k;
      return cum[k] + local * (cum[k + 1] - cum[k]);
    };
    const sweep = (p) => {
      const tau = p;
      const x = xAt(tau);
      clipRect.setAttribute('width', Math.max(0, x - x0 + 2));
      cursor.setAttribute('x1', x); cursor.setAttribute('x2', x);
      const v = interp(tau);
      dot.setAttribute('cx', x); dot.setAttribute('cy', yC(v));
      bars.forEach((bar, i) => bar.setAttribute('fill', tau >= (i + 0.35) / 12 ? Q[1] : SOFT));
      tPart.textContent = `t/T = ${tau.toLocaleString(loc(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      pVal.textContent = ` = ${v.toLocaleString(loc(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      const rx = Math.min(x0 + w - 136, Math.max(x0 + 4, x + 10));
      const ry = Math.max(cTop - 6, yC(v) - 34);
      readout.setAttribute('transform', `translate(${rx} ${ry})`);
    };

    run([
      { at: 0, dur: 400, fn: (p) => frame.setAttribute('opacity', p) },
      ...bars.map((bar, i) => ({
        at: 150 + i * 55,
        dur: 420,
        ease: ease.back,
        fn: (p) => { const h = f[i] * 320 * p; bar.setAttribute('y', hyetoBase - Math.max(0, h)); bar.setAttribute('height', Math.max(0, h)); },
      })),
      { at: 900, dur: 250, fn: (p) => { cursor.setAttribute('opacity', p); dot.setAttribute('opacity', p); readout.setAttribute('opacity', p); } },
      { at: 950, dur: 3200, ease: ease.inOut, fn: sweep },
      { at: 4200, dur: 400, fn: (p) => cursor.setAttribute('opacity', 1 - p) },
    ], 1800, () => sweep(0));
  }

  // ── step 2: quarters, quarter depths and the class, cycling Q1 to Q4 ──
  function playClasses(svg) {
    svg.setAttribute('viewBox', '0 0 440 240');
    svg.innerHTML = '';
    const x0 = 40; const w = 380; const base = 124; const top = 40;
    const qw = w / 4; const bw = w / 12;
    const frame = el('g', { opacity: 0 }, svg);
    el('line', { x1: x0, y1: base, x2: x0 + w, y2: base, class: 'hw-axis' }, frame);
    text(frame, x0, top - 22, tr('gEvent'), { class: 'hw-t hw-muted hw-small' });
    const highlight = el('rect', { x: x0, y: top - 10, width: qw, height: base - top + 10, rx: 10, fill: Q[1], opacity: 0 }, svg);
    svg.insertBefore(highlight, frame);
    const dividers = [1, 2, 3].map((k) => el('line', {
      x1: x0 + k * qw, y1: top - 8, x2: x0 + k * qw, y2: base, stroke: MUTED, 'stroke-width': 1.2, 'stroke-dasharray': '4 4', opacity: 0,
    }, svg));
    const bars = PROFILES[1].map((v, i) => el('rect', { x: x0 + i * bw + 3, width: bw - 6, y: base, height: 0, rx: 3, fill: SOFT }, svg));
    const sums = [0, 1, 2, 3].map((k) => text(svg, x0 + k * qw + qw / 2, top - 14, '', { class: 'hw-t hw-strong', 'text-anchor': 'middle', opacity: 0 }));
    const qNums = [0, 1, 2, 3].map((k) => text(svg, x0 + k * qw + qw / 2, base + 15, `${k + 1}`, { class: 'hw-t hw-muted hw-small', 'text-anchor': 'middle', opacity: 0 }));

    // lower row: the four class curves, the current one emphasised
    const minis = [1, 2, 3, 4].map((q, i) => {
      const gx = x0 + i * qw + 8; const gy = 150; const gw = qw - 16; const gh = 70;
      const g = el('g', { opacity: 0.3 }, svg);
      el('rect', { x: gx - 4, y: gy - 6, width: gw + 8, height: gh + 14, rx: 10, fill: '#fff', stroke: LINE }, g);
      el('line', { x1: gx + 6, y1: gy + gh - 4, x2: gx + gw - 4, y2: gy + gh - 4, class: 'hw-axis' }, g);
      const cum = cumulative(PROFILES[q]);
      const pts = cum.map((v, k) => [gx + 6 + (k / 12) * (gw - 10), gy + gh - 4 - v * (gh - 18)]);
      const path = el('path', { d: smoothPath(pts), fill: 'none', stroke: Q[q], 'stroke-width': 2.6, 'stroke-linecap': 'round', pathLength: 1, 'stroke-dasharray': 1, 'stroke-dashoffset': 0 }, g);
      text(g, gx + 2, gy + 10, `Q${q}`, { class: 'hw-class-title', fill: Q[q], 'font-size': 15 });
      return { g, path };
    });

    let cls = 1;
    const order = [1, 2, 3, 4];
    let from = PROFILES[1].map(() => 0);
    const heightOf = (v) => v * 360;
    const setBars = (profile, p, colourQuarter, q) => {
      bars.forEach((bar, i) => {
        const h = heightOf(lerp(from[i], profile[i], p));
        bar.setAttribute('y', base - h);
        bar.setAttribute('height', Math.max(0, h));
        const inQ = colourQuarter !== null && Math.floor(i / 3) === colourQuarter;
        bar.setAttribute('fill', inQ ? Q[q] : SOFT);
      });
    };

    const cycleTasks = () => {
      const q = cls;
      const profile = PROFILES[q];
      const s = quarterSums(profile);
      const wet = s.indexOf(Math.max(...s));
      return [
        { at: 0, dur: 520, ease: ease.inOut, fn: (p) => { setBars(profile, p, null, q); highlight.setAttribute('opacity', 0); sums.forEach((n) => n.setAttribute('opacity', 0)); qNums.forEach((n, k) => { n.textContent = `${k + 1}`; n.setAttribute('fill', MUTED); n.setAttribute('class', 'hw-t hw-muted hw-small'); }); } },
        ...dividers.map((d, k) => ({ at: 420 + k * 90, dur: 300, fn: (p) => d.setAttribute('opacity', p) })),
        { at: 420, dur: 300, fn: (p) => qNums.forEach((n) => n.setAttribute('opacity', p)) },
        ...sums.map((n, k) => ({
          at: 700 + k * 120,
          dur: 520,
          fn: (p) => { n.setAttribute('opacity', Math.min(1, p * 2)); n.textContent = `${Math.round(s[k] * 100 * p)}%`; n.setAttribute('fill', INK); },
        })),
        {
          at: 1350,
          dur: 420,
          ease: ease.out,
          fn: (p) => {
            setBars(profile, 1, wet, q);
            highlight.setAttribute('x', x0 + wet * qw);
            highlight.setAttribute('fill', Q[q]);
            highlight.setAttribute('opacity', 0.1 * p);
            sums[wet].setAttribute('fill', Q[q]);
            // the quarter number under the wettest quarter becomes the classification
            qNums.forEach((n, k) => {
              const on = k === wet;
              n.textContent = on ? `${tr('gLargest')} → Q${q}` : `${k + 1}`;
              n.setAttribute('class', on ? 'hw-t hw-small hw-strong' : 'hw-t hw-muted hw-small');
              n.setAttribute('fill', on ? Q[q] : MUTED);
              n.setAttribute('opacity', on ? p : 1);
            });
          },
        },
        {
          at: 1600,
          dur: 700,
          ease: ease.inOut,
          fn: (p) => {
            minis.forEach((m, i) => m.g.setAttribute('opacity', i === q - 1 ? lerp(0.3, 1, p) : 0.3));
            minis[q - 1].path.setAttribute('stroke-dashoffset', 1 - p);
          },
        },
        { at: 2400, dur: 1400, ease: ease.lin, fn: () => {} },
      ];
    };

    const intro = [
      { at: 0, dur: 300, fn: (p) => frame.setAttribute('opacity', p) },
      { at: 0, dur: 500, fn: (p) => minis.forEach((m) => m.g.setAttribute('opacity', 0.3 * p)) },
    ];
    if (finalOnly()) {
      intro.forEach((task) => task.fn(1));
      cycleTasks().forEach((task) => task.fn(1));
      return;
    }
    const next = () => {
      from = PROFILES[cls].slice();
      cls = order[(order.indexOf(cls) + 1) % order.length];
      minis.forEach((m) => m.g.setAttribute('opacity', 0.3));
      const tasks = cycleTasks();
      current.tasks.length = 0;
      tasks.forEach((task) => current.tasks.push(task));
    };
    run([...intro, ...cycleTasks().map((task) => Object.assign(task, { at: task.at + 200 }))], 1, next);
  }

  // ── step 3: gauges on the map, a cursor selects one, the card opens ──
  const BRAZIL = [[15.5,21.4],[17.0,21.9],[17.2,23.8],[18.7,23.8],[18.9,28.3],[20.6,28.4],[21.8,29.8],[22.2,32.0],[19.2,34.5],[23.0,36.0],[22.5,37.2],[24.1,34.4],[24.6,34.7],[23.5,36.0],[26.0,33.2],[26.8,30.4],[32.0,28.2],[33.4,24.9],[33.6,21.4],[36.5,18.1],[36.6,16.3],[32.8,13.5],[29.2,13.6],[29.0,12.3],[26.2,11.9],[24.9,11.0],[23.8,7.8],[22.8,9.6],[20.5,9.3],[18.3,10.4],[17.3,7.2],[15.1,8.5],[13.7,8.0],[14.8,9.6],[13.2,10.7],[11.7,9.5],[9.8,9.9],[9.7,14.5],[7.4,15.2],[6.6,17.1],[8.0,19.0],[9.3,18.5],[9.2,19.7],[13.2,18.7],[13.5,20.5],[15.4,21.3]];
  function inside(pt, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
      const [xi, yi] = poly[i]; const [xj, yj] = poly[j];
      if (((yi > pt[1]) !== (yj > pt[1])) && (pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi)) c = !c;
    }
    return c;
  }
  function seeded(seed) {
    let s = seed;
    return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  }
  function playGauges(svg) {
    svg.setAttribute('viewBox', '0 0 440 222');
    svg.innerHTML = '';
    const S = 5.0; const ox = 6; const oy = -20;
    const map = (p) => [ox + p[0] * S, oy + p[1] * S];
    const outline = el('path', { d: `${polyPath(BRAZIL.map(map))} Z`, fill: '#E4EBF2', stroke: '#9FB2C4', 'stroke-width': 1.3, 'stroke-linejoin': 'round', pathLength: 1, 'stroke-dasharray': 1, 'stroke-dashoffset': 1, 'fill-opacity': 0 }, svg);

    const rnd = seeded(41);
    const dots = [];
    while (dots.length < 64) {
      const p = [6 + rnd() * 31, 7 + rnd() * 30];
      if (!inside(p, BRAZIL)) continue;
      const r = rnd();
      const q = r < 0.88 ? 1 : r < 0.95 ? 2 : r < 0.985 ? 3 : 4;
      const [x, y] = map(p);
      dots.push({ x, y, q, r: 2.4 + rnd() * 3.2 });
    }
    const centre = map([24, 22]);
    dots.sort((a, b) => Math.hypot(a.x - centre[0], a.y - centre[1]) - Math.hypot(b.x - centre[0], b.y - centre[1]));
    const target = dots.reduce((best, d) => (Math.hypot(d.x - map([27, 26])[0], d.y - map([27, 26])[1]) < Math.hypot(best.x - map([27, 26])[0], best.y - map([27, 26])[1]) ? d : best), dots[0]);
    target.q = 1; target.r = 5.5;
    const nodes = dots.map((d) => el('circle', { cx: d.x, cy: d.y, r: 0, fill: Q[d.q], stroke: '#fff', 'stroke-width': 1 }, svg));

    const ring = el('circle', { cx: target.x, cy: target.y, r: 10, fill: 'none', stroke: EMBER, 'stroke-width': 2.4, opacity: 0 }, svg);
    const ripple = el('circle', { cx: target.x, cy: target.y, r: 4, fill: 'none', stroke: EMBER, 'stroke-width': 2, opacity: 0 }, svg);
    const pointer = el('path', { d: 'M0 0 L0 17 L4.6 12.8 L8 20 L11 18.6 L7.7 11.6 L13.5 11.4 Z', fill: INK, stroke: '#fff', 'stroke-width': 1.2, opacity: 0 }, svg);

    const card = el('g', { opacity: 0 }, svg);
    const cx = 248; const cy = 34; const cw = 182; const ch = 168;
    const connector = el('path', { d: `M${target.x + 10} ${target.y} C ${target.x + 60} ${target.y}, ${cx - 40} ${cy + 40}, ${cx} ${cy + 40}`, fill: 'none', stroke: EMBER, 'stroke-width': 1.5, 'stroke-dasharray': '4 4', opacity: 0 }, svg);
    el('rect', { x: cx, y: cy, width: cw, height: ch, rx: 14, fill: '#fff', stroke: LINE, filter: 'drop-shadow(0 6px 14px rgba(19,40,61,.12))' }, card);
    text(card, cx + 16, cy + 24, tr('gSelected'), { class: 'hw-t hw-muted hw-small' });
    const title = text(card, cx + 16, cy + 44, `${tr('gModal')} Q1`, { class: 'hw-t hw-strong' });
    void title;
    const shares = [0.41, 0.24, 0.21, 0.14];
    let acc = 0;
    const segs = shares.map((s, i) => {
      const seg = el('rect', { x: cx + 16 + acc * (cw - 32), y: cy + 56, width: 0, height: 12, fill: Q[i + 1], rx: i === 0 || i === 3 ? 3 : 0 }, card);
      seg.dataset.w = s * (cw - 32);
      acc += s;
      return seg;
    });
    const gx = cx + 22; const gy = cy + 84; const gw = cw - 40; const gh = 70;
    el('line', { x1: gx, y1: gy + gh, x2: gx + gw, y2: gy + gh, class: 'hw-axis' }, card);
    el('line', { x1: gx, y1: gy, x2: gx, y2: gy + gh, class: 'hw-axis' }, card);
    const cum = cumulative(PROFILES[1]);
    const upper = cum.map((v, k) => [gx + (k / 12) * gw, gy + gh - Math.min(1, v * 1.25 + 0.02 * (k > 0)) * gh]);
    const lower = cum.map((v, k) => [gx + (k / 12) * gw, gy + gh - Math.max(0, v * 0.7 - 0.02) * gh]);
    const band = el('path', { d: `${polyPath(upper)} ${polyPath(lower.slice().reverse()).replace('M', 'L')} Z`, fill: Q[1], opacity: 0 }, card);
    const med = el('path', { d: smoothPath(cum.map((v, k) => [gx + (k / 12) * gw, gy + gh - v * gh])), fill: 'none', stroke: Q[1], 'stroke-width': 2.6, pathLength: 1, 'stroke-dasharray': 1, 'stroke-dashoffset': 1 }, card);

    const start = [430, 214];
    const cp = [target.x + 120, target.y + 70];
    const bez = (p) => [
      (1 - p) * (1 - p) * start[0] + 2 * (1 - p) * p * cp[0] + p * p * (target.x + 3),
      (1 - p) * (1 - p) * start[1] + 2 * (1 - p) * p * cp[1] + p * p * (target.y + 3),
    ];

    run([
      { at: 0, dur: 900, ease: ease.inOut, fn: (p) => outline.setAttribute('stroke-dashoffset', 1 - p) },
      { at: 500, dur: 600, fn: (p) => outline.setAttribute('fill-opacity', p) },
      ...nodes.map((n, i) => ({ at: 600 + i * 16, dur: 380, ease: ease.back, fn: (p) => n.setAttribute('r', Math.max(0, dots[i].r * p)) })),
      { at: 1700, dur: 200, fn: (p) => pointer.setAttribute('opacity', p) },
      { at: 1700, dur: 900, ease: ease.inOut, fn: (p) => { const [x, y] = bez(p); pointer.setAttribute('transform', `translate(${x} ${y})`); } },
      { at: 2620, dur: 520, ease: ease.out, fn: (p) => { ripple.setAttribute('r', 4 + 16 * p); ripple.setAttribute('opacity', 1 - p); } },
      { at: 2640, dur: 420, ease: ease.back, fn: (p) => { ring.setAttribute('opacity', Math.min(1, p)); ring.setAttribute('r', 6 + 4 * p); } },
      { at: 2800, dur: 500, ease: ease.inOut, fn: (p) => { connector.setAttribute('opacity', p); pointer.setAttribute('opacity', 1 - p); } },
      { at: 2950, dur: 520, ease: ease.out, fn: (p) => { card.setAttribute('opacity', p); card.setAttribute('transform', `translate(${(1 - p) * 18} 0)`); } },
      ...segs.map((seg, i) => ({ at: 3300 + i * 120, dur: 420, ease: ease.out, fn: (p) => seg.setAttribute('width', Number(seg.dataset.w) * p) })),
      { at: 3700, dur: 500, fn: (p) => band.setAttribute('opacity', 0.14 * p) },
      { at: 3700, dur: 900, ease: ease.inOut, fn: (p) => med.setAttribute('stroke-dashoffset', 1 - p) },
      { at: 4700, dur: 1600, ease: ease.inOut, fn: (p) => { ring.setAttribute('r', 10 + 3 * Math.sin(p * Math.PI)); ring.setAttribute('stroke-width', 2.4 - Math.sin(p * Math.PI)); } },
    ], 2200, () => {
      pointer.setAttribute('opacity', 0); ring.setAttribute('opacity', 0); connector.setAttribute('opacity', 0); card.setAttribute('opacity', 0);
      nodes.forEach((n) => n.setAttribute('r', 0)); segs.forEach((s) => s.setAttribute('width', 0)); med.setAttribute('stroke-dashoffset', 1);
      outline.setAttribute('stroke-dashoffset', 1); outline.setAttribute('fill-opacity', 0); band.setAttribute('opacity', 0);
    });
  }

  // ── step 4: the median curve is sampled at equal steps and becomes a hyetograph ──
  function playHyetograph(svg) {
    svg.setAttribute('viewBox', '0 0 440 236');
    svg.innerHTML = '';
    const f = PROFILES[1];
    const cum = cumulative(f);
    // left: curve
    const lx = 36; const ly = 52; const lw = 160; const lh = 120;
    const frame = el('g', { opacity: 0 }, svg);
    el('line', { x1: lx, y1: ly + lh, x2: lx + lw, y2: ly + lh, class: 'hw-axis' }, frame);
    el('line', { x1: lx, y1: ly, x2: lx, y2: ly + lh, class: 'hw-axis' }, frame);
    text(frame, lx, ly + lh + 18, tr('gCurve'), { class: 'hw-t hw-muted hw-small' });
    ratioLabel(frame, lx - 6, ly - 8, { class: 'hw-t hw-muted hw-small' });
    const curvePts = cum.map((v, k) => [lx + (k / 12) * lw, ly + lh - v * lh]);
    const curve = el('path', { d: smoothPath(curvePts), fill: 'none', stroke: Q[1], 'stroke-width': 2.8, 'stroke-linecap': 'round', pathLength: 1, 'stroke-dasharray': 1, 'stroke-dashoffset': 1 }, svg);
    const samples = cum.slice(1).map((v, k) => el('line', {
      x1: lx + ((k + 1) / 12) * lw, x2: lx + ((k + 1) / 12) * lw, y1: ly + lh, y2: ly + lh, stroke: EMBER, 'stroke-width': 1.2, opacity: 0.9,
    }, svg));
    const marks = cum.slice(1).map((v, k) => el('circle', { cx: lx + ((k + 1) / 12) * lw, cy: ly + lh - v * lh, r: 0, fill: EMBER }, svg));
    // inputs
    const chipT = el('g', { opacity: 0 }, svg);
    el('rect', { x: lx, y: 8, width: 78, height: 26, rx: 13, class: 'hw-chip-bg' }, chipT);
    const tLabel = text(chipT, lx + 39, 25, 'T = 0 h', { class: 'hw-t hw-strong hw-small', 'text-anchor': 'middle' });
    const chipP = el('g', { opacity: 0 }, svg);
    el('rect', { x: lx + 86, y: 8, width: 96, height: 26, rx: 13, class: 'hw-chip-bg' }, chipP);
    const pLabel = el('text', { x: lx + 134, y: 25, class: 'hw-t hw-strong hw-small', 'text-anchor': 'middle' }, chipP);
    // arrow
    const arrow = el('path', { d: `M${lx + lw + 14} ${ly + lh / 2} H ${lx + lw + 38} m-7 -6 l7 6 -7 6`, fill: 'none', stroke: MUTED, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0 }, svg);
    // right: hyetograph
    const rx = 252; const ry = 52; const rw = 176; const rh = 120;
    const rframe = el('g', { opacity: 0 }, svg);
    el('line', { x1: rx, y1: ry + rh, x2: rx + rw, y2: ry + rh, class: 'hw-axis' }, rframe);
    el('line', { x1: rx, y1: ry, x2: rx, y2: ry + rh, class: 'hw-axis' }, rframe);
    text(rframe, rx, ry + rh + 18, tr('gHyeto'), { class: 'hw-t hw-muted hw-small' });
    text(rframe, rx - 6, ry - 8, 'mm', { class: 'hw-t hw-muted hw-small' });
    const bw = rw / 12;
    const bars = f.map((v, i) => el('rect', { x: rx + i * bw + 2, width: bw - 4, y: ry + rh, height: 0, rx: 2.5, fill: Q[1] }, svg));
    // exports
    const exports = ['CSV', 'PNG', 'Word'].map((label, i) => {
      const g = el('g', { opacity: 0 }, svg);
      const ex = rx + i * 60; const ey = ry + rh + 30;
      el('rect', { x: ex, y: ey, width: 54, height: 24, rx: 8, fill: '#fff', stroke: '#24557F', 'stroke-width': 1.4 }, g);
      el('path', { d: `M${ex + 9} ${ey + 12.5} l3 3 6 -7`, fill: 'none', stroke: '#45A29E', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
      text(g, ex + 34, ey + 16.5, label, { class: 'hw-t hw-strong hw-small', 'text-anchor': 'middle' });
      return g;
    });
    const setP = (v) => {
      pLabel.textContent = '';
      pLabel.appendChild(document.createTextNode('P'));
      const sub = el('tspan', { 'baseline-shift': 'sub', 'font-size': '75%' }, pLabel);
      sub.textContent = 'T';
      pLabel.appendChild(document.createTextNode(` = ${Math.round(v)} mm`));
    };
    setP(0);

    run([
      { at: 0, dur: 360, fn: (p) => { frame.setAttribute('opacity', p); rframe.setAttribute('opacity', p); } },
      { at: 100, dur: 360, ease: ease.back, fn: (p) => { chipT.setAttribute('opacity', Math.min(1, p)); chipT.setAttribute('transform', `translate(0 ${(1 - p) * 6})`); } },
      { at: 220, dur: 360, ease: ease.back, fn: (p) => { chipP.setAttribute('opacity', Math.min(1, p)); chipP.setAttribute('transform', `translate(0 ${(1 - p) * 6})`); } },
      { at: 200, dur: 900, ease: ease.out, fn: (p) => { tLabel.textContent = `T = ${Math.round(24 * p)} h`; setP(100 * p); } },
      { at: 400, dur: 900, ease: ease.inOut, fn: (p) => curve.setAttribute('stroke-dashoffset', 1 - p) },
      { at: 1300, dur: 300, fn: (p) => arrow.setAttribute('opacity', p) },
      ...samples.map((s, k) => ({
        at: 1400 + k * 170,
        dur: 260,
        ease: ease.out,
        fn: (p) => {
          s.setAttribute('y2', ly + lh - cum[k + 1] * lh * p);
          marks[k].setAttribute('r', 2.6 * p);
          const h = f[k] * 560 * p;
          bars[k].setAttribute('y', ry + rh - h);
          bars[k].setAttribute('height', h);
        },
      })),
      ...exports.map((g, i) => ({ at: 3600 + i * 130, dur: 420, ease: ease.back, fn: (p) => { g.setAttribute('opacity', Math.min(1, p)); g.setAttribute('transform', `translate(0 ${(1 - p) * 8})`); } })),
    ], 2400, () => {
      curve.setAttribute('stroke-dashoffset', 1);
      samples.forEach((s) => s.setAttribute('y2', ly + lh));
      marks.forEach((m) => m.setAttribute('r', 0));
      bars.forEach((b) => { b.setAttribute('y', ry + rh); b.setAttribute('height', 0); });
      exports.forEach((g) => g.setAttribute('opacity', 0));
      arrow.setAttribute('opacity', 0);
    });
  }

  function play(step) {
    stop();
    if (step === 0) playIntro();
    else if (step === 1) playMassCurve(document.getElementById('guideArt1'));
    else if (step === 2) playClasses(document.getElementById('guideArt2'));
    else if (step === 3) playGauges(document.getElementById('guideArt3'));
    else if (step === 4) playHyetograph(document.getElementById('guideArt4'));
  }

  window.HuffGuide = { play, stop };
})();
