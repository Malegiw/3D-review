// Plot plan figure: the project's own plot plan objects drawn as an isometric line drawing, to scale, that answers
// the pointer. After Hairline by Lucas Marques (MIT License, Copyright (c) 2026 Lucas Marques): its rules are kept here
// in plain JS — hit areas test the rest pose, motion spreads out by distance, lifts are clamped, the bright stroke is
// the only highlight, plates are opaque and painted back to front, the loop sleeps when settled or offscreen, a
// discrete choice eases (700 ms on .32,.72,0,1), solids are a silhouette plus one dim crease, and there are no words
// inside the drawing: names go to the title-block read-out in the corner.
import { CATS } from '../core/domain.js';

const NS = 'http://www.w3.org/2000/svg';
const C30 = Math.cos(Math.PI / 6), S30 = 0.5;
const P = (x, y, z = 0) => [(x - y) * C30, (x + y) * S30 - z];
const el = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); return e; };
const f1 = (n) => (Math.round(n * 10) / 10).toString();
const poly = (pts) => pts.map((p) => `${f1(p[0])},${f1(p[1])}`).join(' ');
const pathOpen = (pts) => `M${pts.map((p) => `${f1(p[0])} ${f1(p[1])}`).join('L')}`;
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- one loop for every figure: runs only while something moves and the figure is on screen ----------
const live = new Set();
let raf = 0;
function wake() { if (!raf) raf = requestAnimationFrame(frame); }
function frame(now) {
  raf = 0;
  let busy = false;
  for (const f of live) {
    if (!f.wrap.isConnected) { live.delete(f); io?.unobserve(f.wrap); continue; }
    if (f.visible && f.tick(now)) busy = true;
  }
  if (busy) raf = requestAnimationFrame(frame);
}
const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((es) => { for (const e of es) { const f = e.target._fig; if (f) { f.visible = e.isIntersecting; if (f.visible) wake(); } } }) : null;

// discrete choice: long ease-out (Hairline clock 1)
const EASE = (t) => { const x = 1 - t; return 1 - x * x * x * (1 - 0.28 * t); };
const DUR = 700;

// ---------- geometry ----------
function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
function inside(pt, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi || 1e-9) + xi) c = !c;
  }
  return c;
}
// round the corners of a footprint (Hairline rule 09): four steps per corner
function fillet(ring, r) {
  if (ring.length < 3 || ring.length > 12 || r <= 0) return ring;
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[(i - 1 + ring.length) % ring.length], b = ring[i], c = ring[(i + 1) % ring.length];
    const la = Math.hypot(a[0] - b[0], a[1] - b[1]), lc = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const k = Math.min(r, la * 0.3, lc * 0.3);
    if (k < 1e-3) { out.push(b); continue; }
    const p0 = [b[0] + ((a[0] - b[0]) / la) * k, b[1] + ((a[1] - b[1]) / la) * k];
    const p1 = [b[0] + ((c[0] - b[0]) / lc) * k, b[1] + ((c[1] - b[1]) / lc) * k];
    for (let s = 0; s <= 4; s++) { const t = s / 4, u = 1 - t; out.push([u * u * p0[0] + 2 * u * t * b[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * b[1] + t * t * p1[1]]); }
  }
  return out;
}
const circle = (cx, cy, r, n = 28) => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; });

/** Plot plan objects → parts in metres (x east, y south, z up). */
function partsOf(plan) {
  const s = plan.scale || 0.1764;
  const out = [];
  for (const o of plan.objects || []) {
    const sh = o.shape;
    if (!sh) continue;
    const cat = CATS[o.cat] || CATS.existing;
    let ring = null, open = null;
    if (sh.kind === 'circle') ring = circle(sh.cx * s, sh.cy * s, sh.r * s);
    else if (sh.kind === 'line') open = (sh.pts || []).map(([x, y]) => [x * s, y * s]);
    else if (sh.pts?.length >= 3) ring = sh.pts.map(([x, y]) => [x * s, y * s]);
    if (!ring && !(open && open.length > 1)) continue;
    const pts = ring || open;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const w = x1 - x0, d = y1 - y0;
    let h = Number.isFinite(o.h) ? o.h : cat.h;
    if (cat.kind === 'hvessel' && !h) h = Math.min(w, d);
    const kind = open ? 'line' : cat.kind === 'wall' ? 'wall' : cat.kind === 'pit' ? 'pit' : cat.kind === 'rack' ? 'rack' : 'solid';
    if (ring && sh.kind !== 'circle') ring = fillet(ring, Math.min(0.8, Math.min(w, d) * 0.12));
    out.push({ id: o.id, tag: o.tag || '', label: cat.label, cat: o.cat, kind, ring, open, z0: o.elev || 0, h: Math.max(0, h || 0), cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w, d });
  }
  return out;
}

// silhouette and crease of an extruded ring (prism): hull of the base and top rings; the crease is the run of top
// edges that are not on the silhouette
function prism(ring, z0, z1) {
  const base = ring.map(([x, y]) => P(x, y, z0)), top = ring.map(([x, y]) => P(x, y, z1));
  const hl = hull(base.concat(top));
  const onHull = new Set(hl.map((p) => `${f1(p[0])},${f1(p[1])}`));
  const crease = [];
  let run = [];
  for (let i = 0; i <= top.length; i++) {
    const a = top[i % top.length], b = top[(i + 1) % top.length];
    const edgeIn = !(onHull.has(`${f1(a[0])},${f1(a[1])}`) && onHull.has(`${f1(b[0])},${f1(b[1])}`));
    if (edgeIn && i < top.length) { if (!run.length) run.push(a); run.push(b); } else if (run.length) { crease.push(run); run = []; }
  }
  if (run.length) crease.push(run);
  return { sil: hl, crease, base };
}

/**
 * @param {object|null} plan  a plot plan record ({ objects, scale }); null draws the empty pad
 * @param {{ code?: string, readout?: boolean, interactive?: boolean, label?: string }} o
 */
export function planFigure(plan, { readout = true, interactive = true, label } = {}) {
  const wrap = document.createElement('span');
  wrap.className = 'fig';
  const parts = plan ? partsOf(plan) : [];
  const svg = el('svg', { role: 'img', 'aria-label': label || (parts.length ? `Plot plan, ${parts.length} objects` : 'Empty plot plan') });
  wrap.append(svg);
  const read = readout ? document.createElement('span') : null;
  if (read) { read.className = 'fig-read tblock no-i18n'; read.setAttribute('aria-hidden', 'true'); wrap.append(read); }

  if (!parts.length) { read?.remove(); return emptyPad(wrap, svg); }

  // site extent → ground plate a little larger than the objects
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, hMax = 0;
  for (const p of parts) for (const [x, y] of p.ring || p.open) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  for (const p of parts) hMax = Math.max(hMax, p.z0 + p.h);
  const ext = Math.max(x1 - x0, y1 - y0, 1);
  const m = ext * 0.06;
  const lift = Math.min(ext * 0.05, Math.max(2, hMax * 0.6)); // clamped reach (rule 03)
  const T = Math.max(0.3, ext * 0.006); // plate thickness
  const ground = fillet([[x0 - m, y0 - m], [x1 + m, y0 - m], [x1 + m, y1 + m], [x0 - m, y1 + m]], m * 0.5);
  const gp = prism(ground, -T, 0);

  // frame: fit the most extreme pose (everything lifted) so nothing leaves the frame
  const all = gp.sil.slice();
  for (const p of parts) for (const [x, y] of p.ring || p.open) all.push(P(x, y, p.z0 + p.h + lift));
  let vx0 = Infinity, vy0 = Infinity, vx1 = -Infinity, vy1 = -Infinity;
  for (const [x, y] of all) { vx0 = Math.min(vx0, x); vy0 = Math.min(vy0, y); vx1 = Math.max(vx1, x); vy1 = Math.max(vy1, y); }
  const pad = (vx1 - vx0) * 0.06;
  svg.setAttribute('viewBox', `${f1(vx0 - pad)} ${f1(vy0 - pad)} ${f1(vx1 - vx0 + pad * 2)} ${f1(vy1 - vy0 + pad * 2)}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');

  // ground plate first
  svg.append(el('polygon', { class: 'ground', points: poly(gp.sil) }));
  if (gp.crease.length) svg.append(el('path', { class: 'crease', d: gp.crease.map(pathOpen).join('') }));

  // parts back to front (rule 06)
  parts.sort((a, b) => (a.cx + a.cy) - (b.cx + b.cy) || a.z0 + a.h - (b.z0 + b.h));
  for (const p of parts) {
    const g = el('g');
    const guide = el('path', { class: 'guide', opacity: '0' }); // footprint on the ground, shown while lifted
    if (p.ring) guide.setAttribute('d', `${pathOpen(p.ring.map(([x, y]) => P(x, y, 0)))}Z`);
    else guide.setAttribute('d', pathOpen(p.open.map(([x, y]) => P(x, y, 0))));
    svg.append(guide);
    let sil;
    if (p.kind === 'line') {
      sil = el('path', { class: 'sil flat', d: pathOpen(p.open.map(([x, y]) => P(x, y, p.z0 + Math.max(p.h, 0.3)))) });
      g.append(sil);
    } else if (p.kind === 'wall' || p.kind === 'pit') {
      const zt = p.kind === 'pit' ? 0 : p.z0 + p.h;
      g.append(el('path', { class: 'crease', d: `${pathOpen(p.ring.map(([x, y]) => P(x, y, p.kind === 'pit' ? -Math.min(p.h, 1.5) : p.z0)))}Z` }));
      sil = el('path', { class: 'sil flat', d: `${pathOpen(p.ring.map(([x, y]) => P(x, y, zt)))}Z` });
      g.append(sil);
    } else {
      const zb = p.kind === 'rack' ? p.z0 + Math.max(0, p.h - Math.max(0.6, T)) : p.z0;
      const pr = prism(p.ring, zb, p.z0 + Math.max(p.h, 0.05));
      sil = el('polygon', { class: 'sil', points: poly(pr.sil) });
      g.append(sil);
      if (pr.crease.length) g.append(el('path', { class: 'crease', d: pr.crease.map(pathOpen).join('') }));
      if (p.kind === 'rack') guide.setAttribute('opacity', '1');
    }
    svg.append(g);
    // rest pose in screen space, for hit tests that never move (rule 01)
    const restPts = (p.ring || p.open).flatMap(([x, y]) => [P(x, y, p.z0), P(x, y, p.z0 + p.h)]);
    const wallLike = p.kind === 'wall';
    p.hit = p.ring && !wallLike ? hull(restPts) : null;
    p.hitArea = p.hit ? Math.abs(p.hit.reduce((a, q, i) => { const r = p.hit[(i + 1) % p.hit.length]; return a + q[0] * r[1] - r[0] * q[1]; }, 0) / 2) : 0;
    p.hitLine = p.open ? p.open.map(([x, y]) => P(x, y, p.z0 + 0.3)) : wallLike ? p.ring.concat([p.ring[0]]).map(([x, y]) => P(x, y, p.z0 + p.h)) : null;
    Object.assign(p, { g, sil, guide, y: 0, from: 0, to: 0, t0: 0, delay: 0, rack: p.kind === 'rack' });
  }

  // one bright mark at rest: the tallest object is where the eye starts (rule 05)
  const restMark = parts.reduce((a, b) => (b.z0 + b.h > a.z0 + a.h ? b : a), parts[0]);
  let chosen = null;
  const code = plan.scaleNote || (plan.scale ? `1:${Math.round(plan.scale / 0.000352778)}` : '');
  const say = (p) => {
    if (!read) return;
    if (!p) { read.replaceChildren(cell(`${parts.length} obj`), cell(code, 'tk')); return; }
    const size = p.kind === 'line' ? `${f1(Math.hypot(p.w, p.d))} m` : p.h ? `${f1(p.h)} m` : `${f1(p.w)}×${f1(p.d)} m`;
    read.replaceChildren(cell(p.tag || p.label.split(' ')[0], 'on'), cell(size));
  };
  const paint = () => {
    for (const p of parts) p.sil.classList.toggle('hi', chosen ? p === chosen : p === restMark);
    say(chosen);
  };
  paint();

  if (!interactive) return wrap;

  const fig = { visible: !io, tick, wrap };
  wrap._fig = fig;
  function choose(p, now = performance.now()) {
    if (p === chosen) return;
    chosen = p;
    paint();
    const step = 40, cell = ext / 8;
    for (const q of parts) {
      const dist = p ? Math.hypot(q.cx - p.cx, q.cy - p.cy) : 0;
      const target = !p ? 0 : q === p ? lift : 0;
      q.from = q.y; q.to = target; q.t0 = now;
      q.delay = p ? Math.min(6, Math.round(dist / cell)) * step : 0; // stagger by distance (rule 02)
      if (reduce()) { q.y = target; q.from = target; }
    }
    if (reduce()) { for (const q of parts) draw(q); return; }
    wake();
  }
  function draw(q) {
    if (q.drawn === q.y) return; // skip frames where nothing changed (rule 07)
    q.drawn = q.y;
    q.g.setAttribute('transform', q.y ? `translate(0 ${f1(-q.y)})` : '');
    if (!q.rack) q.guide.setAttribute('opacity', q.y > 0.01 ? String(Math.min(1, q.y / lift)) : '0');
  }
  function tick(now) {
    let moving = false;
    for (const q of parts) {
      const t = (now - q.t0 - q.delay) / DUR;
      if (t < 0) { moving = true; continue; }
      const k = Math.min(1, t);
      q.y = q.from + (q.to - q.from) * EASE(k);
      draw(q);
      if (k < 1) moving = true;
    }
    return moving;
  }
  // which part is under the pointer, tested against the rest pose, frontmost wins
  const toView = (e) => {
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const v = pt.matrixTransform(ctm.inverse());
    return [v.x, v.y];
  };
  // the most specific part wins: a line under the pointer, else the smallest solid that contains it
  const pick = (v) => {
    let best = null, bestA = Infinity;
    for (const p of parts) {
      if (p.hitLine) { for (let j = 1; j < p.hitLine.length; j++) if (segDist(v, p.hitLine[j - 1], p.hitLine[j]) < ext * 0.012) return p; }
      else if (p.hit && p.hitArea < bestA && inside(v, p.hit)) { best = p; bestA = p.hitArea; }
    }
    return best;
  };
  wrap.addEventListener('pointermove', (e) => { if (e.pointerType === 'touch') return; const v = toView(e); if (v) choose(pick(v)); });
  wrap.addEventListener('pointerleave', () => choose(null));
  live.add(fig);
  io?.observe(wrap);
  return wrap;
}

function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
function cell(text, cls) { const s = document.createElement('span'); if (cls) s.className = cls; s.textContent = text; return s; }

// the empty state: a pad waiting for its plot plan, a bund outline drawn as a guide, one survey stake marked bright
function emptyPad(wrap, svg) {
  const W = 40, D = 28, T = 0.8;
  const pad = fillet([[0, 0], [W, 0], [W, D], [0, D]], 2.4);
  const gp = prism(pad, -T, 0);
  const bund = fillet([[6, 5], [W - 6, 5], [W - 6, D - 5], [6, D - 5]], 1.2);
  const stakes = [[3, 3], [W - 3, 3], [W - 3, D - 3], [3, D - 3]];
  const all = gp.sil.concat(stakes.map(([x, y]) => P(x, y, 3)));
  let vx0 = Infinity, vy0 = Infinity, vx1 = -Infinity, vy1 = -Infinity;
  for (const [x, y] of all) { vx0 = Math.min(vx0, x); vy0 = Math.min(vy0, y); vx1 = Math.max(vx1, x); vy1 = Math.max(vy1, y); }
  const m = (vx1 - vx0) * 0.08;
  svg.setAttribute('viewBox', `${f1(vx0 - m)} ${f1(vy0 - m)} ${f1(vx1 - vx0 + m * 2)} ${f1(vy1 - vy0 + m * 2)}`);
  svg.append(el('polygon', { class: 'ground', points: poly(gp.sil) }));
  if (gp.crease.length) svg.append(el('path', { class: 'crease', d: gp.crease.map(pathOpen).join('') }));
  svg.append(el('path', { class: 'guide', d: `${pathOpen(bund.map(([x, y]) => P(x, y, 0)))}Z` }));
  stakes.forEach(([x, y], i) => {
    const r = fillet([[x - 0.35, y - 0.35], [x + 0.35, y - 0.35], [x + 0.35, y + 0.35], [x - 0.35, y + 0.35]], 0.1);
    const pr = prism(r, 0, 2.4);
    svg.append(el('polygon', { class: `sil ${i === 2 ? 'hi' : ''}`, points: poly(pr.sil) }));
  });
  return wrap;
}
