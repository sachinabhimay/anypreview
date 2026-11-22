import type { GeometryPath } from '../pptx/types';

/**
 * More DrawingML preset shapes (ECMA-376 presetShapeDefinitions): arrows, callouts, flowchart
 * symbols, stars, banners, brackets, maths signs and others. Adjust values default as in the spec
 * and are in 1/100000 units; geometry follows the spec's shapes closely but is drawn directly.
 */

type Adj = (name: string, def: number) => number;
type Preset = (w: number, h: number, a: Adj) => GeometryPath[];

const f = (n: number) => Math.round(n * 100) / 100;
const P = (x: number, y: number) => `${f(x)} ${f(y)}`;
const fill = (d: string): GeometryPath => ({ d, fill: true, stroke: true });
const line = (d: string): GeometryPath => ({ d, fill: false, stroke: true });
const fillOnly = (d: string): GeometryPath => ({ d, fill: true, stroke: false });
const poly = (pts: Array<[number, number]>) => `M${pts.map(([x, y]) => P(x, y)).join(' L')} Z`;
const ellipse = (cx: number, cy: number, rx: number, ry: number) =>
  `M${P(cx - rx, cy)} A${f(rx)} ${f(ry)} 0 1 0 ${P(cx + rx, cy)} A${f(rx)} ${f(ry)} 0 1 0 ${P(cx - rx, cy)} Z`;
const rect = (x: number, y: number, w: number, h: number) => poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
const pct = (v: number) => v / 100000;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const deg = (v: number) => ((v / 60000) * Math.PI) / 180;

function starPath(w: number, h: number, n: number, inner: number, rot = -Math.PI / 2): string {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < n * 2; i++) {
    const t = rot + (i * Math.PI) / n;
    const r = i % 2 ? inner : 1;
    pts.push([w / 2 + (Math.cos(t) * w * r) / 2, h / 2 + (Math.sin(t) * h * r) / 2]);
  }
  return poly(pts);
}

/** Point on an ellipse inscribed in w×h at angle t (radians, clockwise from 3 o'clock). */
const onEllipse = (w: number, h: number, t: number, sx = 1, sy = 1): [number, number] => [w / 2 + (Math.cos(t) * w * sx) / 2, h / 2 + (Math.sin(t) * h * sy) / 2];

/** Scalloped outline: arcs bulging outward between points on an ellipse. */
function cloudPath(w: number, h: number, bumps = 11): string {
  const pts = Array.from({ length: bumps }, (_, i) => onEllipse(w, h, -Math.PI / 2 + (i * 2 * Math.PI) / bumps, 0.82, 0.78));
  let d = `M${P(...pts[0]!)}`;
  for (let i = 0; i < bumps; i++) {
    const p = pts[(i + 1) % bumps]!;
    const q = pts[i]!;
    const r = Math.hypot(p[0] - q[0], p[1] - q[1]) * 0.62;
    d += ` A${f(r)} ${f(r)} 0 0 1 ${P(...p)}`;
  }
  return `${d} Z`;
}

/** Arrowhead polygon pointing right; used to compose the multi-headed arrows. */
function arrowPoly(w: number, h: number, a: Adj): Array<[number, number]> {
  const t = (h * a('adj1', 50000)) / 200000;
  const x = w - Math.min(w, h) * pct(a('adj2', 50000));
  return [[0, h / 2 - t], [x, h / 2 - t], [x, 0], [w, h / 2], [x, h], [x, h / 2 + t], [0, h / 2 + t]];
}

/** Rectangle callout with a leader line through the adjust points (callout1–3 families). */
function calloutLines(w: number, h: number, a: Adj, n: 1 | 2 | 3, opts: { border: boolean; accent: boolean }): GeometryPath[] {
  const defaults: number[][] = [
    [18750, -8333, 112500, -38333],
    [18750, -8333, 18750, -16667, 112500, -46667],
    [18750, -8333, 18750, -16667, 100000, -16667, 112963, -8333],
  ];
  const vals = defaults[n - 1]!.map((d, i) => a(`adj${i + 1}`, d));
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < vals.length; i += 2) pts.push([w * pct(vals[i + 1]!), h * pct(vals[i]!)]);
  const out: GeometryPath[] = [opts.border ? fill(rect(0, 0, w, h)) : fillOnly(rect(0, 0, w, h))];
  if (opts.accent) out.push(line(`M${P(pts[0]![0], 0)} L${P(pts[0]![0], h)}`));
  out.push(line(`M${pts.map(([x, y]) => P(x, y)).join(' L')}`));
  return out;
}

/** A "plus" made of a rectangle cross of arm thickness t (fraction of ss). */
const crossPoly = (w: number, h: number, t: number): Array<[number, number]> => {
  const x1 = (w - t) / 2;
  const y1 = (h - t) / 2;
  return [[x1, 0], [x1 + t, 0], [x1 + t, y1], [w, y1], [w, y1 + t], [x1 + t, y1 + t], [x1 + t, h], [x1, h], [x1, y1 + t], [0, y1 + t], [0, y1], [x1, y1]];
};

function gear(w: number, h: number, teeth: number, toothH: number, toothW: number): string {
  const pts: Array<[number, number]> = [];
  const rO = 0.5;
  const rI = 0.5 - toothH;
  const step = (2 * Math.PI) / teeth;
  for (let i = 0; i < teeth; i++) {
    const c = -Math.PI / 2 + i * step;
    const half = (step * toothW) / 2;
    for (const [t, r] of [[c - step / 2 + half * 0.2, rI], [c - half, rI], [c - half * 0.7, rO], [c + half * 0.7, rO], [c + half, rI]] as const) {
      pts.push([w / 2 + Math.cos(t) * w * r, h / 2 + Math.sin(t) * h * r]);
    }
  }
  return poly(pts);
}

/** Thick arc band between two radii (block arc / circular arrow body). */
function bandPath(w: number, h: number, st: number, sw: number, thick: number): string {
  const n = Math.max(8, Math.ceil(Math.abs(sw) / (Math.PI / 24)));
  const outer: Array<[number, number]> = [];
  const inner: Array<[number, number]> = [];
  const k = 1 - (2 * thick) / (Math.min(w, h) || 1);
  for (let i = 0; i <= n; i++) {
    const t = st + (sw * i) / n;
    outer.push(onEllipse(w, h, t));
    inner.push(onEllipse(w, h, t, k, k));
  }
  return poly([...outer, ...inner.reverse()]);
}

export const MORE_PRESETS: Record<string, Preset> = {
  // ---------- basic shapes ----------
  lineInv: (w, h) => [line(`M0 ${f(h)} L${f(w)} 0`)],
  plaque: (w, h, a) => {
    const r = Math.min(w, h) * pct(a('adj', 16667));
    return [fill(`M${P(r, 0)} L${P(w - r, 0)} A${f(r)} ${f(r)} 0 0 0 ${P(w, r)} L${P(w, h - r)} A${f(r)} ${f(r)} 0 0 0 ${P(w - r, h)} L${P(r, h)} A${f(r)} ${f(r)} 0 0 0 ${P(0, h - r)} L${P(0, r)} A${f(r)} ${f(r)} 0 0 0 ${P(r, 0)} Z`)];
  },
  bevel: (w, h, a) => {
    const x = Math.min(w, h) * pct(a('adj', 12500));
    return [fill(rect(0, 0, w, h)), line(`M0 0 L${P(x, x)} M${P(w, 0)} L${P(w - x, x)} M${P(w, h)} L${P(w - x, h - x)} M${P(0, h)} L${P(x, h - x)}`), line(rect(x, x, w - 2 * x, h - 2 * x))];
  },
  foldedCorner: (w, h, a) => {
    const x = Math.min(w, h) * pct(a('adj', 16667));
    return [fill(poly([[0, 0], [w, 0], [w, h - x], [w - x, h], [0, h]])), fill(`M${P(w - x, h)} L${P(w - x * 0.8, h - x * 0.8)} L${P(w, h - x)} Z`)];
  },
  halfFrame: (w, h, a) => {
    const t1 = Math.min(w, h) * pct(a('adj1', 33333));
    const t2 = Math.min(w, h) * pct(a('adj2', 33333));
    return [fill(poly([[0, 0], [w, 0], [w - (w * t1) / (h || 1), t1], [t2, t1], [t2, h - (h * t2) / (w || 1)], [0, h]]))];
  },
  corner: (w, h, a) => {
    const t1 = Math.min(w, h) * pct(a('adj1', 50000));
    const t2 = Math.min(w, h) * pct(a('adj2', 50000));
    return [fill(poly([[0, 0], [t2, 0], [t2, h - t1], [w, h - t1], [w, h], [0, h]]))];
  },
  diagStripe: (w, h, a) => {
    const k = pct(a('adj', 50000));
    return [fill(poly([[0, h * k], [w * k, 0], [w, 0], [0, h]]))];
  },
  chord: (w, h, a) => {
    const st = deg(a('adj1', 2700000));
    let sw = deg(a('adj2', 16200000)) - st;
    if (sw <= 0) sw += Math.PI * 2;
    const [x1, y1] = onEllipse(w, h, st);
    const [x2, y2] = onEllipse(w, h, st + sw);
    return [fill(`M${P(x1, y1)} A${f(w / 2)} ${f(h / 2)} 0 ${sw > Math.PI ? 1 : 0} 1 ${P(x2, y2)} Z`)];
  },
  blockArc: (w, h, a) => {
    const st = deg(a('adj1', 10800000));
    let sw = deg(a('adj2', 0)) - st;
    if (sw <= 0) sw += Math.PI * 2;
    return [fill(bandPath(w, h, st, sw, Math.min(w, h) * pct(a('adj3', 25000))))];
  },
  noSmoking: (w, h, a) => {
    const t = Math.min(w, h) * pct(a('adj', 18750));
    const k = 1 - (2 * t) / (Math.min(w, h) || 1);
    const bar = Math.PI / 4;
    const p = (ang: number, r: number): [number, number] => onEllipse(w, h, ang, r, r);
    const off = Math.asin(Math.min(0.99, t / (Math.min(w, h) || 1)));
    return [
      fill(`${ellipse(w / 2, h / 2, w / 2, h / 2)} ${ellipse(w / 2, h / 2, (w * k) / 2, (h * k) / 2)}`),
      fill(poly([p(bar + Math.PI + off, k), p(bar + Math.PI - off, k), p(bar + off, k), p(bar - off, k)])),
    ];
  },
  smileyFace: (w, h, a) => {
    const s = pct(a('adj', 4653));
    const eye = (cx: number) => ellipse(cx, h * 0.38, w * 0.06, h * 0.06);
    const y = h * 0.72;
    return [fill(ellipse(w / 2, h / 2, w / 2, h / 2)), fill(`${eye(w * 0.34)} ${eye(w * 0.66)}`), line(`M${P(w * 0.25, y - h * s)} Q${P(w / 2, y + h * s * 3)} ${P(w * 0.75, y - h * s)}`)];
  },
  sun: (w, h, a) => {
    // Disc radius shrinks as the adjust grows; eight triangular rays reach the edge.
    const r = 0.5 - pct(a('adj', 25000));
    const base = Math.min(0.95, r + 0.1) * 2;
    const rays: string[] = [];
    for (let i = 0; i < 8; i++) {
      const t = (i * Math.PI) / 4;
      rays.push(poly([onEllipse(w, h, t - 0.16, base, base), onEllipse(w, h, t), onEllipse(w, h, t + 0.16, base, base)]));
    }
    return [fill(ellipse(w / 2, h / 2, w * r, h * r)), fill(rays.join(' '))];
  },
  moon: (w, h, a) => {
    const k = pct(a('adj', 50000));
    return [fill(`M${P(w, 0)} A${f(w)} ${f(h / 2)} 0 0 0 ${P(w, h)} A${f(w * (1 - k))} ${f(h / 2)} 0 0 1 ${P(w, 0)} Z`)];
  },
  lightningBolt: (w, h) => {
    const pts: Array<[number, number]> = [[8472, 0], [12860, 6080], [11050, 6797], [16577, 12007], [14767, 12877], [21600, 21600], [10012, 14915], [12222, 13987], [5022, 9705], [7602, 8382], [0, 3890]];
    return [fill(poly(pts.map(([x, y]) => [(x * w) / 21600, (y * h) / 21600])))];
  },
  cloud: (w, h) => [fill(cloudPath(w, h))],
  funnel: (w, h) => [fill(`M0 ${f(h * 0.1)} A${f(w / 2)} ${f(h * 0.1)} 0 0 1 ${P(w, h * 0.1)} L${P(w * 0.58, h)} L${P(w * 0.42, h)} Z`), line(ellipse(w / 2, h * 0.1, w * 0.47, h * 0.07))],
  pieWedge: (w, h) => [fill(`M0 ${f(h)} A${f(w)} ${f(h)} 0 0 1 ${P(w, 0)} L${P(w, h)} Z`)],
  round2DiagRect: (w, h, a) => {
    const r1 = Math.min(w, h) * pct(a('adj1', 16667));
    const r2 = Math.min(w, h) * pct(a('adj2', 0));
    return [fill(`M${P(r1, 0)} L${P(w - r2, 0)} A${f(r2)} ${f(r2)} 0 0 1 ${P(w, r2)} L${P(w, h - r1)} A${f(r1)} ${f(r1)} 0 0 1 ${P(w - r1, h)} L${P(r2, h)} A${f(r2)} ${f(r2)} 0 0 1 ${P(0, h - r2)} L${P(0, r1)} A${f(r1)} ${f(r1)} 0 0 1 ${P(r1, 0)} Z`)];
  },
  snip2DiagRect: (w, h, a) => {
    const s1 = Math.min(w, h) * pct(a('adj1', 0));
    const s2 = Math.min(w, h) * pct(a('adj2', 16667));
    return [fill(poly([[s1, 0], [w - s2, 0], [w, s2], [w, h - s1], [w - s1, h], [s2, h], [0, h - s2], [0, s1]]))];
  },
  snipRoundRect: (w, h, a) => {
    const r = Math.min(w, h) * pct(a('adj1', 16667));
    const s = Math.min(w, h) * pct(a('adj2', 16667));
    return [fill(`M${P(r, 0)} L${P(w - s, 0)} L${P(w, s)} L${P(w, h)} L0 ${f(h)} L0 ${f(r)} A${f(r)} ${f(r)} 0 0 1 ${P(r, 0)} Z`)];
  },

  // ---------- stars and seals ----------
  star7: (w, h, a) => [fill(starPath(w, h, 7, pct(a('adj', 34601)) * 2))],
  star16: (w, h, a) => [fill(starPath(w, h, 16, pct(a('adj', 37500)) * 2))],
  star24: (w, h, a) => [fill(starPath(w, h, 24, pct(a('adj', 37500)) * 2))],
  star32: (w, h, a) => [fill(starPath(w, h, 32, pct(a('adj', 37500)) * 2))],
  irregularSeal1: (w, h) => {
    const pts: Array<[number, number]> = [[10800, 5800], [14522, 0], [14155, 5325], [18380, 4457], [16702, 7315], [21097, 8137], [17607, 10475], [21600, 13290], [16837, 12942], [18145, 18095], [14020, 14457], [13247, 19737], [10532, 14935], [8485, 21600], [7715, 15627], [4762, 17617], [5667, 13937], [135, 14587], [3722, 11775], [0, 8615], [4627, 7617], [370, 2295], [7312, 6320], [8352, 2295]];
    return [fill(poly(pts.map(([x, y]) => [(x * w) / 21600, (y * h) / 21600])))];
  },
  irregularSeal2: (w, h) => {
    const pts: Array<[number, number]> = [[11462, 4342], [14790, 0], [14525, 5777], [18007, 3172], [16380, 6532], [21600, 6645], [16985, 9402], [18270, 11290], [16380, 12310], [18877, 15632], [14640, 14350], [14942, 17370], [12180, 15935], [11612, 18842], [9872, 17370], [8700, 19712], [7527, 18125], [4917, 21600], [4805, 18240], [1285, 17825], [3330, 15370], [0, 12877], [3935, 11592], [1172, 8270], [5372, 7817], [4502, 3625], [8550, 6382], [9722, 1887]];
    return [fill(poly(pts.map(([x, y]) => [(x * w) / 21600, (y * h) / 21600])))];
  },

  // ---------- arrows ----------
  stripedRightArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const t = (h * a('adj1', 50000)) / 200000;
    const x = w - ss * pct(a('adj2', 50000));
    const x4 = (ss * 5) / 32;
    return [
      fill(poly([[x4, h / 2 - t], [x, h / 2 - t], [x, 0], [w, h / 2], [x, h], [x, h / 2 + t], [x4, h / 2 + t]])),
      fill(rect(0, h / 2 - t, ss / 32, t * 2)),
      fill(rect(ss / 16, h / 2 - t, ss / 16, t * 2)),
    ];
  },
  notchedRightArrow: (w, h, a) => {
    const pts = arrowPoly(w, h, a);
    const t = (h * a('adj1', 50000)) / 200000;
    const notch = (Math.min(w, h) * pct(a('adj2', 50000)) * (h / 2 - t)) / (h / 2 || 1);
    return [fill(poly([...pts, [notch, h / 2]]))];
  },
  leftRightUpArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const t = (ss * pct(a('adj1', 25000))) / 2;
    const hw = ss * pct(a('adj2', 25000));
    const hl = ss * pct(a('adj3', 25000));
    const base = h - hw;
    return [fill(poly([[0, base], [hl, base - hw], [hl, base - t], [w / 2 - t, base - t], [w / 2 - t, hl], [w / 2 - hw, hl], [w / 2, 0], [w / 2 + hw, hl], [w / 2 + t, hl], [w / 2 + t, base - t], [w - hl, base - t], [w - hl, base - hw], [w, base], [w - hl, h], [w - hl, base + t], [hl, base + t], [hl, h]]))];
  },
  quadArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const t = (ss * pct(a('adj1', 22500))) / 2;
    const hw = ss * pct(a('adj2', 22500));
    const hl = ss * pct(a('adj3', 22500));
    const cx = w / 2;
    const cy = h / 2;
    return [fill(poly([[0, cy], [hl, cy - hw], [hl, cy - t], [cx - t, cy - t], [cx - t, hl], [cx - hw, hl], [cx, 0], [cx + hw, hl], [cx + t, hl], [cx + t, cy - t], [w - hl, cy - t], [w - hl, cy - hw], [w, cy], [w - hl, cy + hw], [w - hl, cy + t], [cx + t, cy + t], [cx + t, h - hl], [cx + hw, h - hl], [cx, h], [cx - hw, h - hl], [cx - t, h - hl], [cx - t, cy + t], [hl, cy + t], [hl, cy + hw]]))];
  },
  bentArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const t = ss * pct(a('adj1', 25000));
    const hw = ss * pct(a('adj2', 25000));
    const hl = ss * pct(a('adj3', 25000));
    const r = ss * pct(a('adj4', 43750));
    const yc = hw;
    const top = yc - t / 2;
    const ri = Math.max(0, r - t);
    return [fill(`M0 ${f(h)} L0 ${f(top + r)} A${f(r)} ${f(r)} 0 0 1 ${P(r, top)} L${P(w - hl, top)} L${P(w - hl, 0)} L${P(w, yc)} L${P(w - hl, yc * 2)} L${P(w - hl, top + t)} L${P(t + ri, top + t)} A${f(ri)} ${f(ri)} 0 0 0 ${P(t, top + t + ri)} L${P(t, h)} Z`)];
  },
  uturnArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const t = ss * pct(a('adj1', 25000));
    const hw = ss * pct(a('adj2', 25000));
    const hl = ss * pct(a('adj3', 25000));
    const yEnd = h * pct(a('adj5', 75000));
    // Up the left shaft, over a half circle, down the right shaft to a downward head.
    const R = (w - hw + t / 2) / 2;
    const Ri = Math.max(0, R - t);
    const xc = 2 * R - t / 2;
    const yh = Math.max(R, yEnd - hl);
    return [fill(`M0 ${f(h)} L0 ${f(R)} A${f(R)} ${f(R)} 0 0 1 ${P(2 * R, R)} L${P(2 * R, yh)} L${P(xc + hw, yh)} L${P(xc, yEnd)} L${P(xc - hw, yh)} L${P(2 * R - t, yh)} L${P(2 * R - t, R)} A${f(Ri)} ${f(Ri)} 0 0 0 ${P(t, R)} L${P(t, h)} Z`)];
  },
  bentUpArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const t = ss * pct(a('adj1', 25000));
    const hw = ss * pct(a('adj2', 25000));
    const hl = ss * pct(a('adj3', 25000));
    const xc = w - hw;
    return [fill(poly([[0, h - t], [xc - t / 2, h - t], [xc - t / 2, hl], [xc - hw, hl], [xc, 0], [w, hl], [xc + t / 2, hl], [xc + t / 2, h], [0, h]]))];
  },
  leftUpArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const t = ss * pct(a('adj1', 25000));
    const hw = ss * pct(a('adj2', 25000));
    const hl = ss * pct(a('adj3', 25000));
    const xc = w - hw;
    const yc = h - hw;
    return [fill(poly([[0, yc], [hl, yc - hw], [hl, yc - t / 2], [xc - t / 2, yc - t / 2], [xc - t / 2, hl], [xc - hw, hl], [xc, 0], [w, hl], [xc + t / 2, hl], [xc + t / 2, yc + t / 2], [hl, yc + t / 2], [hl, h]]))];
  },
  curvedRightArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const t = ss * pct(a('adj1', 25000));
    const hw = ss * pct(a('adj2', 50000)) / 2;
    const hl = ss * pct(a('adj3', 25000));
    const yTip = h - hw;
    return [fill(`M0 ${f(t)} C0 ${f(h * 0.45)} ${P(w * 0.45, yTip - t / 2)} ${P(w - hl, yTip - t / 2)} L${P(w - hl, yTip - hw)} L${P(w, yTip)} L${P(w - hl, h)} L${P(w - hl, yTip + t / 2)} C${P(w * 0.35, yTip + t / 2)} 0 ${f(h * 0.55)} 0 ${f(t)} Z`), line(`M0 ${f(t)} C0 ${f(-t * 0.5)} ${P(w * 0.6, 0)} ${P(w - hl, t)}`)];
  },
  curvedLeftArrow: (w, h, a) => mirrorX(MORE_PRESETS.curvedRightArrow!(w, h, a), w),
  curvedDownArrow: (w, h, a) => swapXY(MORE_PRESETS.curvedRightArrow!(h, w, a)),
  curvedUpArrow: (w, h, a) => mirrorY(swapXY(MORE_PRESETS.curvedRightArrow!(h, w, a)), h),
  circularArrow: (w, h, a) => {
    const ss = Math.min(w, h) || 1;
    const t = ss * pct(a('adj1', 12500));
    const st = deg(a('adj4', 10800000));
    const en = deg(a('adj3', 20457681));
    let sw = en - st;
    if (sw <= 0) sw += Math.PI * 2;
    const head = ss * pct(a('adj5', 12500)) + t;
    const tip = onEllipse(w, h, en + 0.12, 1 - t / ss, 1 - t / ss);
    const o = onEllipse(w, h, en, 1 + (head - t) / ss, 1 + (head - t) / ss);
    const i = onEllipse(w, h, en, 1 - (2 * t + (head - t)) / ss, 1 - (2 * t + (head - t)) / ss);
    return [fill(bandPath(w, h, st, sw, t)), fill(poly([o, tip, i]))];
  },
  leftRightArrowCallout: (w, h) => [fill(poly([[0, h / 2], [w * 0.15, h * 0.2], [w * 0.15, h * 0.35], [w * 0.25, h * 0.35], [w * 0.25, 0], [w * 0.75, 0], [w * 0.75, h * 0.35], [w * 0.85, h * 0.35], [w * 0.85, h * 0.2], [w, h / 2], [w * 0.85, h * 0.8], [w * 0.85, h * 0.65], [w * 0.75, h * 0.65], [w * 0.75, h], [w * 0.25, h], [w * 0.25, h * 0.65], [w * 0.15, h * 0.65], [w * 0.15, h * 0.8]]))],
  rightArrowCallout: (w, h, a) => {
    const body = w * pct(a('adj4', 64977));
    const t = (Math.min(w, h) * pct(a('adj1', 25000))) / 2;
    const hw = Math.min(w, h) * pct(a('adj2', 25000));
    const hl = Math.min(w, h) * pct(a('adj3', 25000));
    return [fill(poly([[0, 0], [body, 0], [body, h / 2 - t], [w - hl, h / 2 - t], [w - hl, h / 2 - hw], [w, h / 2], [w - hl, h / 2 + hw], [w - hl, h / 2 + t], [body, h / 2 + t], [body, h], [0, h]]))];
  },
  leftArrowCallout: (w, h, a) => mirrorX(MORE_PRESETS.rightArrowCallout!(w, h, a), w),
  downArrowCallout: (w, h, a) => swapXY(MORE_PRESETS.rightArrowCallout!(h, w, a)),
  upArrowCallout: (w, h, a) => mirrorY(swapXY(MORE_PRESETS.rightArrowCallout!(h, w, a)), h),
  swooshArrow: (w, h) => [fill(`M0 ${f(h)} Q${P(w * 0.3, h * 0.3)} ${P(w * 0.82, h * 0.18)} L${P(w * 0.8, 0)} L${P(w, h * 0.27)} L${P(w * 0.84, h * 0.5)} L${P(w * 0.83, h * 0.32)} Q${P(w * 0.35, h * 0.45)} 0 ${f(h)} Z`)],

  // ---------- flowchart ----------
  flowChartMultidocument: (w, h) => {
    const d = (x: number, y: number, ww: number, hh: number) => `M${P(x, y)} L${P(x + ww, y)} L${P(x + ww, y + hh * 0.82)} C${P(x + ww * 0.75, y + hh * 0.72)} ${P(x + ww * 0.25, y + hh * 1.02)} ${P(x, y + hh * 0.9)} Z`;
    return [fill(d(w * 0.1, 0, w * 0.9, h * 0.8)), fill(d(w * 0.05, h * 0.07, w * 0.9, h * 0.8)), fill(d(0, h * 0.14, w * 0.9, h * 0.86))];
  },
  flowChartInternalStorage: (w, h) => [fill(rect(0, 0, w, h)), line(`M${P(w * 0.1, 0)} L${P(w * 0.1, h)} M0 ${f(h * 0.1)} L${P(w, h * 0.1)}`)],
  flowChartPunchedCard: (w, h) => [fill(poly([[w * 0.2, 0], [w, 0], [w, h], [0, h], [0, h * 0.2]]))],
  flowChartPunchedTape: (w, h) => [fill(`M0 ${f(h * 0.1)} Q${P(w / 4, h * 0.3)} ${P(w / 2, h * 0.1)} T${P(w, h * 0.1)} L${P(w, h * 0.9)} Q${P(w * 0.75, h * 0.7)} ${P(w / 2, h * 0.9)} T0 ${f(h * 0.9)} Z`)],
  flowChartSummingJunction: (w, h) => {
    const k = Math.SQRT1_2 / 2;
    return [fill(ellipse(w / 2, h / 2, w / 2, h / 2)), line(`M${P(w / 2 - w * k, h / 2 - h * k)} L${P(w / 2 + w * k, h / 2 + h * k)} M${P(w / 2 + w * k, h / 2 - h * k)} L${P(w / 2 - w * k, h / 2 + h * k)}`)];
  },
  flowChartOr: (w, h) => [fill(ellipse(w / 2, h / 2, w / 2, h / 2)), line(`M${P(w / 2, 0)} L${P(w / 2, h)} M0 ${f(h / 2)} L${P(w, h / 2)}`)],
  flowChartCollate: (w, h) => [fill(`M0 0 L${P(w, 0)} L0 ${f(h)} L${P(w, h)} Z`)],
  flowChartSort: (w, h) => [fill(poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]])), line(`M0 ${f(h / 2)} L${P(w, h / 2)}`)],
  flowChartExtract: (w, h) => [fill(poly([[w / 2, 0], [w, h], [0, h]]))],
  flowChartMerge: (w, h) => [fill(poly([[0, 0], [w, 0], [w / 2, h]]))],
  flowChartOnlineStorage: (w, h) => [fill(`M${P(w / 6, 0)} L${P(w, 0)} A${f(w / 6)} ${f(h / 2)} 0 0 0 ${P(w, h)} L${P(w / 6, h)} A${f(w / 6)} ${f(h / 2)} 0 0 1 ${P(w / 6, 0)} Z`)],
  flowChartDelay: (w, h) => [fill(`M0 0 L${P(w / 2, 0)} A${f(w / 2)} ${f(h / 2)} 0 0 1 ${P(w / 2, h)} L0 ${f(h)} Z`)],
  flowChartMagneticTape: (w, h) => [fill(`M${P(w / 2, h)} A${f(w / 2)} ${f(h / 2)} 0 1 1 ${P(w * 0.85, h * 0.85)} L${P(w, h * 0.85)} L${P(w, h)} Z`)],
  flowChartMagneticDisk: (w, h) => [fill(`M0 ${f(h / 6)} A${f(w / 2)} ${f(h / 6)} 0 0 1 ${P(w, h / 6)} L${P(w, (h * 5) / 6)} A${f(w / 2)} ${f(h / 6)} 0 0 1 0 ${f((h * 5) / 6)} Z`), line(`M0 ${f(h / 6)} A${f(w / 2)} ${f(h / 6)} 0 0 0 ${P(w, h / 6)}`)],
  flowChartMagneticDrum: (w, h) => [fill(`M${P(w / 6, 0)} L${P((w * 5) / 6, 0)} A${f(w / 6)} ${f(h / 2)} 0 0 1 ${P((w * 5) / 6, h)} L${P(w / 6, h)} A${f(w / 6)} ${f(h / 2)} 0 0 1 ${P(w / 6, 0)} Z`), line(`M${P((w * 5) / 6, 0)} A${f(w / 6)} ${f(h / 2)} 0 0 0 ${P((w * 5) / 6, h)}`)],
  flowChartDisplay: (w, h) => [fill(`M0 ${f(h / 2)} L${P(w / 6, 0)} L${P((w * 5) / 6, 0)} A${f(w / 6)} ${f(h / 2)} 0 0 1 ${P((w * 5) / 6, h)} L${P(w / 6, h)} Z`)],
  flowChartOffpageConnector: (w, h) => [fill(poly([[0, 0], [w, 0], [w, h * 0.8], [w / 2, h], [0, h * 0.8]]))],
  flowChartManualOperation: (w, h) => [fill(poly([[0, 0], [w, 0], [w * 0.8, h], [w * 0.2, h]]))],
  flowChartOfflineStorage: (w, h) => [fill(poly([[0, 0], [w, 0], [w / 2, h]])), line(`M${P(w * 0.4, h * 0.8)} L${P(w * 0.6, h * 0.8)}`)],

  // ---------- callouts ----------
  cloudCallout: (w, h, a) => {
    const tx = w / 2 + w * pct(a('adj1', -20833));
    const ty = h / 2 + h * pct(a('adj2', 62500));
    const bubbles = [0.15, 0.35, 0.6].map((k, i) => {
      const x = tx + (w / 2 - tx) * k;
      const y = ty + (h / 2 - ty) * k;
      const r = Math.min(w, h) * (0.025 + i * 0.025);
      return ellipse(x, y, r, r);
    });
    return [fill(cloudPath(w, h)), fill(bubbles.join(' '))];
  },
  callout1: (w, h, a) => calloutLines(w, h, a, 1, { border: false, accent: false }),
  callout2: (w, h, a) => calloutLines(w, h, a, 2, { border: false, accent: false }),
  callout3: (w, h, a) => calloutLines(w, h, a, 3, { border: false, accent: false }),
  borderCallout1: (w, h, a) => calloutLines(w, h, a, 1, { border: true, accent: false }),
  borderCallout2: (w, h, a) => calloutLines(w, h, a, 2, { border: true, accent: false }),
  borderCallout3: (w, h, a) => calloutLines(w, h, a, 3, { border: true, accent: false }),
  accentCallout1: (w, h, a) => calloutLines(w, h, a, 1, { border: false, accent: true }),
  accentCallout2: (w, h, a) => calloutLines(w, h, a, 2, { border: false, accent: true }),
  accentCallout3: (w, h, a) => calloutLines(w, h, a, 3, { border: false, accent: true }),
  accentBorderCallout1: (w, h, a) => calloutLines(w, h, a, 1, { border: true, accent: true }),
  accentBorderCallout2: (w, h, a) => calloutLines(w, h, a, 2, { border: true, accent: true }),
  accentBorderCallout3: (w, h, a) => calloutLines(w, h, a, 3, { border: true, accent: true }),

  // ---------- banners and scrolls ----------
  wave: (w, h, a) => {
    const amp = h * pct(a('adj1', 12500));
    const shift = w * pct(a('adj2', 0));
    return [fill(`M${P(shift > 0 ? shift : 0, amp)} C${P(w / 3, -amp)} ${P((w * 2) / 3, amp * 3)} ${P(w + Math.min(0, shift), amp)} L${P(w - Math.max(0, shift), h - amp)} C${P((w * 2) / 3, h + amp)} ${P(w / 3, h - amp * 3)} ${P(-Math.min(0, shift), h - amp)} Z`)];
  },
  doubleWave: (w, h, a) => {
    const amp = h * pct(a('adj1', 6250));
    return [fill(`M0 ${f(amp)} C${P(w / 6, -amp)} ${P(w / 3, amp * 3)} ${P(w / 2, amp)} S${P((w * 5) / 6, -amp)} ${P(w, amp)} L${P(w, h - amp)} C${P((w * 5) / 6, h + amp)} ${P((w * 2) / 3, h - amp * 3)} ${P(w / 2, h - amp)} S${P(w / 6, h + amp)} 0 ${f(h - amp)} Z`)];
  },
  ribbon2: (w, h, a) => {
    const tail = w * pct(a('adj2', 50000)) / 2;
    const t = h * pct(a('adj1', 16667));
    const x1 = w / 2 - tail;
    const x2 = w / 2 + tail;
    return [fill(poly([[0, t], [w / 8, t], [w / 8, 0], [w * 7 / 8, 0], [w * 7 / 8, t], [w, t], [w * 0.88, (h + t) / 2], [w, h], [x2, h], [x2, h - t], [x1, h - t], [x1, h], [0, h], [w * 0.12, (h + t) / 2]])), fill(poly([[x1, 0], [x2, 0], [x2, h - t], [x1, h - t]]))];
  },
  ribbon: (w, h, a) => mirrorY(MORE_PRESETS.ribbon2!(w, h, a), h),
  ellipseRibbon2: (w, h, a) => MORE_PRESETS.ribbon2!(w, h, a),
  ellipseRibbon: (w, h, a) => MORE_PRESETS.ribbon!(w, h, a),
  verticalScroll: (w, h, a) => {
    const s = Math.min(w, h) * pct(a('adj', 12500));
    return [fill(`M${P(s, s)} L${P(s, h - s / 2)} A${f(s / 2)} ${f(s / 2)} 0 0 0 ${P(s * 2, h - s / 2)} L${P(w - s, h - s)} L${P(w - s, s / 2)} A${f(s / 2)} ${f(s / 2)} 0 0 0 ${P(w - s * 2, s / 2)} Z`), fill(ellipse(s * 1.5, s / 2 + s / 2, s / 2, s / 2)), fill(ellipse(w - s * 1.5, h - s, s / 2, s / 2))];
  },
  horizontalScroll: (w, h, a) => swapXY(MORE_PRESETS.verticalScroll!(h, w, a)),

  // ---------- brackets ----------
  leftBrace: (w, h, a) => {
    const r = Math.min(w, h) * pct(a('adj1', 8333));
    const y = h * pct(a('adj2', 50000));
    return [line(`M${P(w, 0)} Q${P(w / 2, 0)} ${P(w / 2, r)} L${P(w / 2, y - r)} Q${P(w / 2, y)} 0 ${f(y)} Q${P(w / 2, y)} ${P(w / 2, y + r)} L${P(w / 2, h - r)} Q${P(w / 2, h)} ${P(w, h)}`)];
  },
  rightBrace: (w, h, a) => mirrorX(MORE_PRESETS.leftBrace!(w, h, a), w),
  bracketPair: (w, h, a) => {
    const r = Math.min(w, h) * pct(a('adj', 16667));
    return [fillOnly(rect(0, 0, w, h)), line(`M${P(r, h)} A${f(r)} ${f(r)} 0 0 1 0 ${f(h - r)} L0 ${f(r)} A${f(r)} ${f(r)} 0 0 1 ${P(r, 0)} M${P(w - r, 0)} A${f(r)} ${f(r)} 0 0 1 ${P(w, r)} L${P(w, h - r)} A${f(r)} ${f(r)} 0 0 1 ${P(w - r, h)}`)];
  },
  bracePair: (w, h, a) => {
    const r = Math.min(w, h) * pct(a('adj', 8333));
    const left = `M${P(r * 2, h)} Q${P(r, h)} ${P(r, h - r)} L${P(r, h / 2 + r)} Q${P(r, h / 2)} 0 ${f(h / 2)} Q${P(r, h / 2)} ${P(r, h / 2 - r)} L${P(r, r)} Q${P(r, 0)} ${P(r * 2, 0)}`;
    const right = `M${P(w - r * 2, 0)} Q${P(w - r, 0)} ${P(w - r, r)} L${P(w - r, h / 2 - r)} Q${P(w - r, h / 2)} ${P(w, h / 2)} Q${P(w - r, h / 2)} ${P(w - r, h / 2 + r)} L${P(w - r, h - r)} Q${P(w - r, h)} ${P(w - r * 2, h)}`;
    return [fillOnly(rect(0, 0, w, h)), line(`${left} ${right}`)];
  },

  // ---------- maths ----------
  mathPlus: (w, h, a) => {
    const t = Math.min(w, h) * pct(a('adj1', 23520));
    const m = 0.12;
    const inner = crossPoly(w * (1 - 2 * m), h * (1 - 2 * m), t).map(([x, y]) => [x + w * m, y + h * m] as [number, number]);
    return [fill(poly(inner))];
  },
  mathMinus: (w, h, a) => {
    const t = h * pct(a('adj1', 23520));
    return [fill(rect(w * 0.12, h / 2 - t / 2, w * 0.76, t))];
  },
  mathMultiply: (w, h, a) => {
    const t = Math.min(w, h) * pct(a('adj1', 23520));
    const s = Math.min(w, h) * 0.75;
    const pts = crossPoly(s, s, t).map(([x, y]) => {
      const dx = x - s / 2;
      const dy = y - s / 2;
      return [w / 2 + (dx - dy) * Math.SQRT1_2, h / 2 + (dx + dy) * Math.SQRT1_2] as [number, number];
    });
    return [fill(poly(pts))];
  },
  mathDivide: (w, h, a) => {
    const t = h * pct(a('adj1', 23520));
    const r = t * 0.9;
    return [fill(`${rect(w * 0.12, h / 2 - t / 2, w * 0.76, t)} ${ellipse(w / 2, h / 2 - t * 1.6, r, r)} ${ellipse(w / 2, h / 2 + t * 1.6, r, r)}`)];
  },
  mathEqual: (w, h, a) => {
    const t = h * pct(a('adj1', 23520));
    const gap = h * pct(a('adj2', 11760));
    return [fill(`${rect(w * 0.12, h / 2 - gap / 2 - t, w * 0.76, t)} ${rect(w * 0.12, h / 2 + gap / 2, w * 0.76, t)}`)];
  },
  mathNotEqual: (w, h, a) => {
    const t = h * pct(a('adj1', 23520));
    const gap = h * pct(a('adj3', 11760));
    const slash = poly([[w * 0.6, h * 0.08], [w * 0.68, h * 0.12], [w * 0.4, h * 0.92], [w * 0.32, h * 0.88]]);
    return [fill(`${rect(w * 0.12, h / 2 - gap / 2 - t, w * 0.76, t)} ${rect(w * 0.12, h / 2 + gap / 2, w * 0.76, t)} ${slash}`)];
  },

  nonIsoscelesTrapezoid: (w, h, a) => {
    const ss = Math.min(w, h);
    const x1 = ss * pct(a('adj1', 25000));
    const x2 = ss * pct(a('adj2', 25000));
    return [fill(poly([[x1, 0], [w - x2, 0], [w, h], [0, h]]))];
  },
  upDownArrowCallout: (w, h, a) => swapXY(MORE_PRESETS.leftRightArrowCallout!(h, w, a)),
  quadArrowCallout: (w, h, a) => [...MORE_PRESETS.quadArrow!(w, h, a), fill(rect(w * 0.3, h * 0.3, w * 0.4, h * 0.4))],
  leftCircularArrow: (w, h, a) => mirrorX(MORE_PRESETS.circularArrow!(w, h, a), w),
  leftRightCircularArrow: (w, h, a) => {
    const right = MORE_PRESETS.circularArrow!(w, h, a);
    const left = mirrorX(right, w);
    return [right[0]!, right[1]!, left[1]!];
  },
  leftRightRibbon: (w, h) => [fill(poly([[0, h * 0.62], [w * 0.18, h * 0.25], [w * 0.18, h * 0.4], [w * 0.82, h * 0.4], [w * 0.82, h * 0.05], [w, h * 0.38], [w * 0.82, h * 0.75], [w * 0.82, h * 0.6], [w * 0.18, h * 0.6], [w * 0.18, h]]))],

  // ---------- other ----------
  gear6: (w, h, a) => [fill(gear(w, h, 6, pct(a('adj1', 15000)) / 1.2, 0.55))],
  gear9: (w, h, a) => [fill(gear(w, h, 9, pct(a('adj1', 10000)) / 1.2, 0.5))],
  cornerTabs: (w, h) => {
    const s = Math.min(w, h) * 0.1;
    return [fill(`${poly([[0, 0], [s, 0], [0, s]])} ${poly([[w, 0], [w, s], [w - s, 0]])} ${poly([[w, h], [w - s, h], [w, h - s]])} ${poly([[0, h], [0, h - s], [s, h]])}`)];
  },
  squareTabs: (w, h) => {
    const s = Math.min(w, h) * 0.1;
    return [fill(`${rect(0, 0, s, s)} ${rect(w - s, 0, s, s)} ${rect(w - s, h - s, s, s)} ${rect(0, h - s, s, s)}`)];
  },
  plaqueTabs: (w, h) => {
    const s = Math.min(w, h) * 0.1;
    return [fill(`M0 0 L${P(s, 0)} A${f(s)} ${f(s)} 0 0 1 0 ${f(s)} Z M${P(w, 0)} L${P(w, s)} A${f(s)} ${f(s)} 0 0 1 ${P(w - s, 0)} Z M${P(w, h)} L${P(w - s, h)} A${f(s)} ${f(s)} 0 0 1 ${P(w, h - s)} Z M0 ${f(h)} L0 ${f(h - s)} A${f(s)} ${f(s)} 0 0 1 ${P(s, h)} Z`)];
  },
  chartPlus: (w, h) => [fillOnly(rect(0, 0, w, h)), line(`M${P(w / 2, 0)} L${P(w / 2, h)} M0 ${f(h / 2)} L${P(w, h / 2)}`)],
  chartX: (w, h) => [fillOnly(rect(0, 0, w, h)), line(`M0 0 L${P(w, h)} M${P(w, 0)} L0 ${f(h)}`)],
  chartStar: (w, h) => [fillOnly(rect(0, 0, w, h)), line(`M0 0 L${P(w, h)} M${P(w, 0)} L0 ${f(h)} M${P(w / 2, 0)} L${P(w / 2, h)}`)],
  bentConnector4: (w, h, a) => {
    const x = w * pct(a('adj1', 50000));
    const y = h * pct(a('adj2', 50000));
    return [line(`M0 0 L${P(x, 0)} L${P(x, y)} L${P(w, y)} L${P(w, h)}`)];
  },
  bentConnector5: (w, h, a) => {
    const x1 = w * pct(a('adj1', 50000));
    const y = h * pct(a('adj2', 50000));
    const x2 = w * pct(a('adj3', 50000));
    return [line(`M0 0 L${P(x1, 0)} L${P(x1, y)} L${P(x2, y)} L${P(x2, h)} L${P(w, h)}`)];
  },
  curvedConnector2: (w, h) => [line(`M0 0 C${P(w / 2, 0)} ${P(w, h / 2)} ${P(w, h)}`)],
  curvedConnector4: (w, h, a) => {
    const x = w * pct(a('adj1', 50000));
    const y = h * pct(a('adj2', 50000));
    return [line(`M0 0 C${P(x / 2, 0)} ${P(x, y / 2)} ${P(x, y)} S${P(clamp(x + (w - x) / 2, 0, w), h)} ${P(w, h)}`)];
  },
  curvedConnector5: (w, h, a) => MORE_PRESETS.curvedConnector4!(w, h, a),
  actionButtonBlank: (w, h) => [fill(rect(0, 0, w, h)), line(rect(w * 0.06, h * 0.06, w * 0.88, h * 0.88))],
  actionButtonHome: (w, h) => [fill(rect(0, 0, w, h)), fill(poly([[w / 2, h * 0.25], [w * 0.75, h * 0.5], [w * 0.68, h * 0.5], [w * 0.68, h * 0.75], [w * 0.32, h * 0.75], [w * 0.32, h * 0.5], [w * 0.25, h * 0.5]]))],
  actionButtonForwardNext: (w, h) => [fill(rect(0, 0, w, h)), fill(poly([[w * 0.3, h * 0.25], [w * 0.75, h / 2], [w * 0.3, h * 0.75]]))],
  actionButtonBackPrevious: (w, h) => [fill(rect(0, 0, w, h)), fill(poly([[w * 0.7, h * 0.25], [w * 0.25, h / 2], [w * 0.7, h * 0.75]]))],
  actionButtonBeginning: (w, h) => [fill(rect(0, 0, w, h)), fill(`${poly([[w * 0.72, h * 0.25], [w * 0.32, h / 2], [w * 0.72, h * 0.75]])} ${rect(w * 0.25, h * 0.25, w * 0.05, h * 0.5)}`)],
  actionButtonEnd: (w, h) => [fill(rect(0, 0, w, h)), fill(`${poly([[w * 0.28, h * 0.25], [w * 0.68, h / 2], [w * 0.28, h * 0.75]])} ${rect(w * 0.7, h * 0.25, w * 0.05, h * 0.5)}`)],
  actionButtonReturn: (w, h) => [fill(rect(0, 0, w, h)), line(`M${P(w * 0.7, h * 0.3)} L${P(w * 0.7, h * 0.6)} A${f(w * 0.12)} ${f(h * 0.12)} 0 0 1 ${P(w * 0.46, h * 0.6)} L${P(w * 0.46, h * 0.35)}`), fill(poly([[w * 0.36, h * 0.38], [w * 0.46, h * 0.25], [w * 0.56, h * 0.38]]))],
  actionButtonHelp: (w, h) => [fill(rect(0, 0, w, h)), line(`M${P(w * 0.4, h * 0.35)} A${f(w * 0.1)} ${f(h * 0.1)} 0 1 1 ${P(w / 2, h * 0.5)} L${P(w / 2, h * 0.6)}`), fill(ellipse(w / 2, h * 0.72, w * 0.03, h * 0.03))],
  actionButtonInformation: (w, h) => [fill(rect(0, 0, w, h)), line(ellipse(w / 2, h / 2, w * 0.3, h * 0.3)), fill(`${ellipse(w / 2, h * 0.36, w * 0.035, h * 0.035)} ${rect(w * 0.47, h * 0.45, w * 0.06, h * 0.25)}`)],
  actionButtonDocument: (w, h) => [fill(rect(0, 0, w, h)), line(poly([[w * 0.32, h * 0.22], [w * 0.58, h * 0.22], [w * 0.68, h * 0.32], [w * 0.68, h * 0.78], [w * 0.32, h * 0.78]]))],
  actionButtonSound: (w, h) => [fill(rect(0, 0, w, h)), fill(poly([[w * 0.25, h * 0.4], [w * 0.38, h * 0.4], [w * 0.55, h * 0.25], [w * 0.55, h * 0.75], [w * 0.38, h * 0.6], [w * 0.25, h * 0.6]])), line(`M${P(w * 0.62, h * 0.4)} L${P(w * 0.75, h * 0.32)} M${P(w * 0.62, h / 2)} L${P(w * 0.77, h / 2)} M${P(w * 0.62, h * 0.6)} L${P(w * 0.75, h * 0.68)}`)],
  actionButtonMovie: (w, h) => [fill(rect(0, 0, w, h)), fill(`${rect(w * 0.22, h * 0.35, w * 0.4, h * 0.3)} ${poly([[w * 0.62, h * 0.45], [w * 0.78, h * 0.35], [w * 0.78, h * 0.65], [w * 0.62, h * 0.55]])}`)],
};

// ---------- transforms used to derive mirrored / rotated variants ----------

function mapPath(d: string, fn: (x: number, y: number) => [number, number], swap = false): string {
  // Paths here use M/L/C/Q/S/T/A/Z with absolute coordinates; arcs swap radii when axes swap and
  // flip their sweep flag when the mapping mirrors.
  const tokens = d.match(/[MLCQSTAZ]|-?\d*\.?\d+(?:e-?\d+)?/gi) ?? [];
  let out = '';
  let i = 0;
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const cmd = tokens[i++]!;
    if (cmd === 'Z') {
      out += ' Z';
      continue;
    }
    if (cmd === 'A') {
      const rx = num();
      const ry = num();
      const rot = num();
      const large = num();
      const sweep = num();
      const [x, y] = fn(num(), num());
      const mirrored = fn(1, 0)[0] - fn(0, 0)[0] < 0 !== (fn(0, 1)[1] - fn(0, 0)[1] < 0) || swap;
      out += ` A${f(swap ? ry : rx)} ${f(swap ? rx : ry)} ${rot} ${large} ${mirrored ? 1 - sweep : sweep} ${P(x, y)}`;
      continue;
    }
    const count = cmd === 'C' ? 3 : cmd === 'Q' || cmd === 'S' ? 2 : 1;
    const pts: string[] = [];
    for (let k = 0; k < count; k++) pts.push(P(...fn(num(), num())));
    out += ` ${cmd}${pts.join(' ')}`;
  }
  return out.trim();
}

function mirrorX(paths: GeometryPath[], w: number): GeometryPath[] {
  return paths.map((p) => ({ ...p, d: mapPath(p.d, (x, y) => [w - x, y]) }));
}

function mirrorY(paths: GeometryPath[], h: number): GeometryPath[] {
  return paths.map((p) => ({ ...p, d: mapPath(p.d, (x, y) => [x, h - y]) }));
}

function swapXY(paths: GeometryPath[]): GeometryPath[] {
  return paths.map((p) => ({ ...p, d: mapPath(p.d, (x, y) => [y, x], true) }));
}
