import { attr, element, elements, localName, numAttr, type XmlElement } from '../xml/parse';
import type { GeometryPath } from '../pptx/types';
import { MORE_PRESETS } from './presets-more';

/**
 * DrawingML shape geometry → SVG path data in the shape's own box.
 * Preset shapes are generated from their ECMA-376 definitions (common ones by hand);
 * custom geometry is evaluated with the spec's guide formula language.
 */

const f = (n: number) => Math.round(n * 100) / 100;
const P = (x: number, y: number) => `${f(x)} ${f(y)}`;
const filled = (d: string): GeometryPath => ({ d, fill: true, stroke: true });
const strokeOnly = (d: string): GeometryPath => ({ d, fill: false, stroke: true });

function poly(points: Array<[number, number]>): string {
  return `M${points.map(([x, y]) => P(x, y)).join(' L')} Z`;
}

function ellipse(cx: number, cy: number, rx: number, ry: number): string {
  return `M${P(cx - rx, cy)} A${f(rx)} ${f(ry)} 0 1 0 ${P(cx + rx, cy)} A${f(rx)} ${f(ry)} 0 1 0 ${P(cx - rx, cy)} Z`;
}

function roundRect(w: number, h: number, r: number): string {
  const rr = Math.min(r, w / 2, h / 2);
  return `M${P(rr, 0)} L${P(w - rr, 0)} A${f(rr)} ${f(rr)} 0 0 1 ${P(w, rr)} L${P(w, h - rr)} A${f(rr)} ${f(rr)} 0 0 1 ${P(w - rr, h)} L${P(rr, h)} A${f(rr)} ${f(rr)} 0 0 1 ${P(0, h - rr)} L${P(0, rr)} A${f(rr)} ${f(rr)} 0 0 1 ${P(rr, 0)} Z`;
}

function star(w: number, h: number, points: number, innerRatio: number): string {
  const cx = w / 2;
  const cy = h / 2;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    const r = i % 2 === 0 ? 1 : innerRatio;
    pts.push([cx + Math.cos(a) * cx * r, cy + Math.sin(a) * cy * r]);
  }
  return poly(pts);
}

function regularPolygon(w: number, h: number, n: number, rotate = -Math.PI / 2): string {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const a = rotate + (i * 2 * Math.PI) / n;
    pts.push([w / 2 + (Math.cos(a) * w) / 2, h / 2 + (Math.sin(a) * h) / 2]);
  }
  return poly(pts);
}

type Preset = (w: number, h: number, adj: (name: string, def: number) => number) => GeometryPath[];

/** Preset geometries. Adjust values are in 1/100000 units as in the spec. */
const PRESETS: Record<string, Preset> = {
  rect: (w, h) => [filled(poly([[0, 0], [w, 0], [w, h], [0, h]]))],
  roundRect: (w, h, a) => [filled(roundRect(w, h, (Math.min(w, h) * a('adj', 16667)) / 100000))],
  ellipse: (w, h) => [filled(ellipse(w / 2, h / 2, w / 2, h / 2))],
  triangle: (w, h, a) => [filled(poly([[(w * a('adj', 50000)) / 100000, 0], [w, h], [0, h]]))],
  rtTriangle: (w, h) => [filled(poly([[0, 0], [w, h], [0, h]]))],
  diamond: (w, h) => [filled(poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]))],
  parallelogram: (w, h, a) => {
    const x = (Math.min(w, h) * a('adj', 25000)) / 100000;
    return [filled(poly([[x, 0], [w, 0], [w - x, h], [0, h]]))];
  },
  trapezoid: (w, h, a) => {
    const x = (Math.min(w, h) * a('adj', 25000)) / 100000;
    return [filled(poly([[x, 0], [w - x, 0], [w, h], [0, h]]))];
  },
  pentagon: (w, h) => [filled(regularPolygon(w, h, 5))],
  hexagon: (w, h, a) => {
    const x = (Math.min(w, h) * a('adj', 25000)) / 100000;
    return [filled(poly([[x, 0], [w - x, 0], [w, h / 2], [w - x, h], [x, h], [0, h / 2]]))];
  },
  heptagon: (w, h) => [filled(regularPolygon(w, h, 7))],
  octagon: (w, h, a) => {
    const x = (Math.min(w, h) * a('adj', 29289)) / 100000;
    return [filled(poly([[x, 0], [w - x, 0], [w, x], [w, h - x], [w - x, h], [x, h], [0, h - x], [0, x]]))];
  },
  decagon: (w, h) => [filled(regularPolygon(w, h, 10, 0))],
  dodecagon: (w, h) => [filled(regularPolygon(w, h, 12, 0))],
  homePlate: (w, h, a) => {
    const x = w - (Math.min(w, h) * a('adj', 50000)) / 100000;
    return [filled(poly([[0, 0], [x, 0], [w, h / 2], [x, h], [0, h]]))];
  },
  chevron: (w, h, a) => {
    const x = (Math.min(w, h) * a('adj', 50000)) / 100000;
    return [filled(poly([[0, 0], [w - x, 0], [w, h / 2], [w - x, h], [0, h], [x, h / 2]]))];
  },
  rightArrow: (w, h, a) => {
    const t = (h * a('adj1', 50000)) / 200000;
    const x = w - (Math.min(w, h) * a('adj2', 50000)) / 100000;
    return [filled(poly([[0, h / 2 - t], [x, h / 2 - t], [x, 0], [w, h / 2], [x, h], [x, h / 2 + t], [0, h / 2 + t]]))];
  },
  leftArrow: (w, h, a) => {
    const t = (h * a('adj1', 50000)) / 200000;
    const x = (Math.min(w, h) * a('adj2', 50000)) / 100000;
    return [filled(poly([[w, h / 2 - t], [x, h / 2 - t], [x, 0], [0, h / 2], [x, h], [x, h / 2 + t], [w, h / 2 + t]]))];
  },
  upArrow: (w, h, a) => {
    const t = (w * a('adj1', 50000)) / 200000;
    const y = (Math.min(w, h) * a('adj2', 50000)) / 100000;
    return [filled(poly([[w / 2 - t, h], [w / 2 - t, y], [0, y], [w / 2, 0], [w, y], [w / 2 + t, y], [w / 2 + t, h]]))];
  },
  downArrow: (w, h, a) => {
    const t = (w * a('adj1', 50000)) / 200000;
    const y = h - (Math.min(w, h) * a('adj2', 50000)) / 100000;
    return [filled(poly([[w / 2 - t, 0], [w / 2 - t, y], [0, y], [w / 2, h], [w, y], [w / 2 + t, y], [w / 2 + t, 0]]))];
  },
  leftRightArrow: (w, h, a) => {
    const t = (h * a('adj1', 50000)) / 200000;
    const x = (Math.min(w, h) * a('adj2', 50000)) / 100000;
    return [filled(poly([[0, h / 2], [x, 0], [x, h / 2 - t], [w - x, h / 2 - t], [w - x, 0], [w, h / 2], [w - x, h], [w - x, h / 2 + t], [x, h / 2 + t], [x, h]]))];
  },
  upDownArrow: (w, h, a) => {
    const t = (w * a('adj1', 50000)) / 200000;
    const y = (Math.min(w, h) * a('adj2', 50000)) / 100000;
    return [filled(poly([[w / 2, 0], [w, y], [w / 2 + t, y], [w / 2 + t, h - y], [w, h - y], [w / 2, h], [0, h - y], [w / 2 - t, h - y], [w / 2 - t, y], [0, y]]))];
  },
  star4: (w, h, a) => [filled(star(w, h, 4, a('adj', 12500) / 50000))],
  star5: (w, h, a) => [filled(star(w, h, 5, a('adj', 19098) / 50000))],
  star6: (w, h, a) => [filled(star(w, h, 6, a('adj', 28868) / 50000))],
  star8: (w, h, a) => [filled(star(w, h, 8, a('adj', 38250) / 50000))],
  star10: (w, h, a) => [filled(star(w, h, 10, a('adj', 42533) / 50000))],
  star12: (w, h, a) => [filled(star(w, h, 12, a('adj', 37500) / 50000))],
  plus: (w, h, a) => {
    const x = (Math.min(w, h) * a('adj', 25000)) / 100000;
    return [filled(poly([[x, 0], [w - x, 0], [w - x, x], [w, x], [w, h - x], [w - x, h - x], [w - x, h], [x, h], [x, h - x], [0, h - x], [0, x], [x, x]]))];
  },
  donut: (w, h, a) => {
    const d = (Math.min(w, h) * a('adj', 25000)) / 100000;
    return [filled(`${ellipse(w / 2, h / 2, w / 2, h / 2)} ${ellipse(w / 2, h / 2, w / 2 - d, h / 2 - d)}`)];
  },
  frame: (w, h, a) => {
    const d = (Math.min(w, h) * a('adj1', 12500)) / 100000;
    return [filled(`${poly([[0, 0], [w, 0], [w, h], [0, h]])} ${poly([[d, d], [d, h - d], [w - d, h - d], [w - d, d]])}`)];
  },
  can: (w, h, a) => {
    const ry = (Math.min(w, h) * a('adj', 25000)) / 200000;
    const rx = w / 2;
    return [
      filled(`M0 ${f(ry)} A${f(rx)} ${f(ry)} 0 0 0 ${P(w, ry)} L${P(w, h - ry)} A${f(rx)} ${f(ry)} 0 0 1 ${P(0, h - ry)} Z`),
      filled(ellipse(w / 2, ry, rx, ry)),
    ];
  },
  cube: (w, h, a) => {
    const d = (Math.min(w, h) * a('adj', 25000)) / 100000;
    return [
      filled(poly([[0, d], [w - d, d], [w - d, h], [0, h]])),
      filled(poly([[0, d], [d, 0], [w, 0], [w - d, d]])),
      filled(poly([[w - d, d], [w, 0], [w, h - d], [w - d, h]])),
    ];
  },
  snip1Rect: (w, h, a) => {
    const d = (Math.min(w, h) * a('adj', 16667)) / 100000;
    return [filled(poly([[0, 0], [w - d, 0], [w, d], [w, h], [0, h]]))];
  },
  snip2SameRect: (w, h, a) => {
    const d = (Math.min(w, h) * a('adj1', 16667)) / 100000;
    return [filled(poly([[d, 0], [w - d, 0], [w, d], [w, h], [0, h], [0, d]]))];
  },
  round1Rect: (w, h, a) => {
    const r = (Math.min(w, h) * a('adj', 16667)) / 100000;
    return [filled(`M0 0 L${P(w - r, 0)} A${f(r)} ${f(r)} 0 0 1 ${P(w, r)} L${P(w, h)} L0 ${f(h)} Z`)];
  },
  round2SameRect: (w, h, a) => {
    const r = (Math.min(w, h) * a('adj1', 16667)) / 100000;
    return [filled(`M${P(r, 0)} L${P(w - r, 0)} A${f(r)} ${f(r)} 0 0 1 ${P(w, r)} L${P(w, h)} L0 ${f(h)} L0 ${f(r)} A${f(r)} ${f(r)} 0 0 1 ${P(r, 0)} Z`)];
  },
  flowChartProcess: (w, h) => PRESETS.rect!(w, h, () => 0),
  flowChartAlternateProcess: (w, h) => [filled(roundRect(w, h, Math.min(w, h) / 6))],
  flowChartDecision: (w, h) => PRESETS.diamond!(w, h, () => 0),
  flowChartTerminator: (w, h) => [filled(roundRect(w, h, Math.min(w, h) / 2))],
  flowChartConnector: (w, h) => PRESETS.ellipse!(w, h, () => 0),
  flowChartInputOutput: (w, h) => [filled(poly([[w / 5, 0], [w, 0], [(w * 4) / 5, h], [0, h]]))],
  flowChartPredefinedProcess: (w, h) => [filled(poly([[0, 0], [w, 0], [w, h], [0, h]])), strokeOnly(`M${P(w / 8, 0)} L${P(w / 8, h)} M${P((w * 7) / 8, 0)} L${P((w * 7) / 8, h)}`)],
  flowChartDocument: (w, h) => [filled(`M0 0 L${P(w, 0)} L${P(w, h * 0.83)} C${P(w * 0.75, h * 0.7)} ${P(w * 0.5, h * 1.08)} ${P(0, h * 0.93)} Z`)],
  flowChartManualInput: (w, h) => [filled(poly([[0, h / 5], [w, 0], [w, h], [0, h]]))],
  flowChartPreparation: (w, h) => [filled(poly([[w / 5, 0], [(w * 4) / 5, 0], [w, h / 2], [(w * 4) / 5, h], [w / 5, h], [0, h / 2]]))],
  wedgeRectCallout: (w, h, a) => {
    const tx = w / 2 + (w * a('adj1', -20833)) / 100000;
    const ty = h / 2 + (h * a('adj2', 62500)) / 100000;
    // Tail leaves from the bottom edge between 1/6 and 1/3 of the width (simplified).
    const x1 = w * (tx < w / 2 ? 1 / 6 : 7 / 12);
    const x2 = w * (tx < w / 2 ? 1 / 3 : 3 / 4);
    return [filled(poly([[0, 0], [w, 0], [w, h], [x2, h], [tx, ty], [x1, h], [0, h]]))];
  },
  wedgeRoundRectCallout: (w, h, a) => {
    const tx = w / 2 + (w * a('adj1', -20833)) / 100000;
    const ty = h / 2 + (h * a('adj2', 62500)) / 100000;
    const r = Math.min(w, h) / 6;
    const x1 = w * (tx < w / 2 ? 1 / 6 : 7 / 12);
    const x2 = w * (tx < w / 2 ? 1 / 3 : 3 / 4);
    return [filled(`M${P(r, 0)} L${P(w - r, 0)} A${f(r)} ${f(r)} 0 0 1 ${P(w, r)} L${P(w, h - r)} A${f(r)} ${f(r)} 0 0 1 ${P(w - r, h)} L${P(x2, h)} L${P(tx, ty)} L${P(x1, h)} L${P(r, h)} A${f(r)} ${f(r)} 0 0 1 ${P(0, h - r)} L0 ${f(r)} A${f(r)} ${f(r)} 0 0 1 ${P(r, 0)} Z`)];
  },
  wedgeEllipseCallout: (w, h, a) => {
    const tx = w / 2 + (w * a('adj1', -20833)) / 100000;
    const ty = h / 2 + (h * a('adj2', 62500)) / 100000;
    const ang = Math.atan2(ty - h / 2, tx - w / 2);
    const p1: [number, number] = [w / 2 + (Math.cos(ang - 0.25) * w) / 2, h / 2 + (Math.sin(ang - 0.25) * h) / 2];
    const p2: [number, number] = [w / 2 + (Math.cos(ang + 0.25) * w) / 2, h / 2 + (Math.sin(ang + 0.25) * h) / 2];
    return [filled(`M${P(...p2)} A${f(w / 2)} ${f(h / 2)} 0 1 1 ${P(...p1)} L${P(tx, ty)} Z`)];
  },
  line: (w, h) => [strokeOnly(`M0 0 L${P(w, h)}`)],
  straightConnector1: (w, h) => [strokeOnly(`M0 0 L${P(w, h)}`)],
  bentConnector2: (w, h) => [strokeOnly(`M0 0 L${P(w, 0)} L${P(w, h)}`)],
  bentConnector3: (w, h, a) => {
    const x = (w * a('adj1', 50000)) / 100000;
    return [strokeOnly(`M0 0 L${P(x, 0)} L${P(x, h)} L${P(w, h)}`)];
  },
  curvedConnector3: (w, h, a) => {
    const x = (w * a('adj1', 50000)) / 100000;
    return [strokeOnly(`M0 0 C${P(x / 2, 0)} ${P(x, h / 4)} ${P(x, h / 2)} C${P(x, (h * 3) / 4)} ${P((x + w) / 2, h)} ${P(w, h)}`)];
  },
  arc: (w, h, a) => {
    const st = (a('adj1', 16200000) / 60000) * (Math.PI / 180);
    const en = (a('adj2', 0) / 60000) * (Math.PI / 180);
    let sweep = en - st;
    if (sweep <= 0) sweep += Math.PI * 2;
    const p = (t: number): [number, number] => [w / 2 + (Math.cos(t) * w) / 2, h / 2 + (Math.sin(t) * h) / 2];
    return [strokeOnly(`M${P(...p(st))} A${f(w / 2)} ${f(h / 2)} 0 ${sweep > Math.PI ? 1 : 0} 1 ${P(...p(st + sweep))}`)];
  },
  pie: (w, h, a) => {
    const st = (a('adj1', 0) / 60000) * (Math.PI / 180);
    const en = (a('adj2', 16200000) / 60000) * (Math.PI / 180);
    let sweep = en - st;
    if (sweep <= 0) sweep += Math.PI * 2;
    const p = (t: number): [number, number] => [w / 2 + (Math.cos(t) * w) / 2, h / 2 + (Math.sin(t) * h) / 2];
    return [filled(`M${P(w / 2, h / 2)} L${P(...p(st))} A${f(w / 2)} ${f(h / 2)} 0 ${sweep > Math.PI ? 1 : 0} 1 ${P(...p(st + sweep))} Z`)];
  },
  teardrop: (w, h) => [filled(`M0 ${f(h / 2)} A${f(w / 2)} ${f(h / 2)} 0 0 1 ${P(w / 2, 0)} L${P(w, 0)} L${P(w, h / 2)} A${f(w / 2)} ${f(h / 2)} 0 0 1 ${P(0, h / 2)} Z`)],
  heart: (w, h) => [filled(`M${P(w / 2, h / 4)} C${P(w / 2, 0)} ${P(0, 0)} ${P(0, h / 3)} C${P(0, (h * 2) / 3)} ${P(w / 2, (h * 5) / 6)} ${P(w / 2, h)} C${P(w / 2, (h * 5) / 6)} ${P(w, (h * 2) / 3)} ${P(w, h / 3)} C${P(w, 0)} ${P(w / 2, 0)} ${P(w / 2, h / 4)} Z`)],
  leftBracket: (w, h) => [strokeOnly(`M${P(w, 0)} A${f(w)} ${f(Math.min(w, h / 2))} 0 0 0 0 ${f(Math.min(w, h / 2))} L0 ${f(h - Math.min(w, h / 2))} A${f(w)} ${f(Math.min(w, h / 2))} 0 0 0 ${P(w, h)}`)],
  rightBracket: (w, h) => [strokeOnly(`M0 0 A${f(w)} ${f(Math.min(w, h / 2))} 0 0 1 ${P(w, Math.min(w, h / 2))} L${P(w, h - Math.min(w, h / 2))} A${f(w)} ${f(Math.min(w, h / 2))} 0 0 1 0 ${f(h)}`)],
};

export function presetNames(): string[] {
  return [...Object.keys(PRESETS), ...Object.keys(MORE_PRESETS)];
}

/** Adjust values from a:avLst (`<a:gd name="adj" fmla="val 50000"/>`). */
function readAdjustments(avLst: XmlElement | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const gd of elements(avLst, 'gd')) {
    const m = /^val\s+(-?\d+)/.exec(attr(gd, 'fmla') ?? '');
    if (m) out[attr(gd, 'name') ?? ''] = Number(m[1]);
  }
  return out;
}

export function presetGeometry(name: string, w: number, h: number, avLst?: XmlElement): GeometryPath[] | undefined {
  const preset = PRESETS[name] ?? MORE_PRESETS[name];
  if (!preset) return undefined;
  const adj = readAdjustments(avLst);
  return preset(w, h, (n, def) => adj[n] ?? (n === 'adj1' ? adj.adj : undefined) ?? def);
}

// ---------- custom geometry ----------

/** Evaluate DrawingML guide formulas (ECMA-376 §20.1.9.11). Angles are in 60000ths of a degree. */
function makeGuides(w: number, h: number) {
  const ss = Math.min(w, h);
  const ls = Math.max(w, h);
  const vars: Record<string, number> = {
    w, h, ss, ls, l: 0, t: 0, r: w, b: h, hc: w / 2, vc: h / 2,
    wd2: w / 2, wd3: w / 3, wd4: w / 4, wd5: w / 5, wd6: w / 6, wd8: w / 8, wd10: w / 10, wd12: w / 12, wd32: w / 32,
    hd2: h / 2, hd3: h / 3, hd4: h / 4, hd5: h / 5, hd6: h / 6, hd8: h / 8, hd10: h / 10, hd12: h / 12, hd32: h / 32,
    ssd2: ss / 2, ssd4: ss / 4, ssd6: ss / 6, ssd8: ss / 8, ssd16: ss / 16, ssd32: ss / 32,
    cd2: 10800000, cd4: 5400000, cd8: 2700000, '3cd4': 16200000, '3cd8': 8100000, '5cd8': 13500000, '7cd8': 18900000,
  };
  const rad = (a: number) => (a / 60000) * (Math.PI / 180);
  const val = (tok: string) => (tok in vars ? vars[tok]! : Number(tok) || 0);
  const evalFormula = (fmla: string): number => {
    const [op, ...args] = fmla.trim().split(/\s+/);
    const [x = 0, y = 0, z = 0] = args.map(val);
    switch (op) {
      case 'val': return x;
      case '*/': return z ? (x * y) / z : 0;
      case '+-': return x + y - z;
      case '+/': return z ? (x + y) / z : 0;
      case '?:': return x > 0 ? y : z;
      case 'abs': return Math.abs(x);
      case 'at2': return (Math.atan2(y, x) * 180 / Math.PI) * 60000;
      case 'cat2': return x * Math.cos(Math.atan2(z, y));
      case 'sat2': return x * Math.sin(Math.atan2(z, y));
      case 'cos': return x * Math.cos(rad(y));
      case 'sin': return x * Math.sin(rad(y));
      case 'tan': return x * Math.tan(rad(y));
      case 'max': return Math.max(x, y);
      case 'min': return Math.min(x, y);
      case 'mod': return Math.sqrt(x * x + y * y + z * z);
      case 'pin': return y < x ? x : y > z ? z : y;
      case 'sqrt': return Math.sqrt(Math.max(0, x));
      default: return 0;
    }
  };
  return { vars, val, evalFormula, rad };
}

/** Convert a:custGeom into SVG paths scaled to the shape box. */
export function customGeometry(custGeom: XmlElement, w: number, h: number): GeometryPath[] {
  const g = makeGuides(w, h);
  for (const list of ['avLst', 'gdLst']) {
    for (const gd of elements(element(custGeom, list), 'gd')) g.vars[attr(gd, 'name') ?? ''] = g.evalFormula(attr(gd, 'fmla') ?? 'val 0');
  }
  const out: GeometryPath[] = [];
  for (const path of elements(element(custGeom, 'pathLst'), 'path')) {
    const pw = numAttr(path, 'w');
    const ph = numAttr(path, 'h');
    // Path coordinates may use their own space (w/h attributes) or the shape's.
    const sx = pw ? w / pw : 1;
    const sy = ph ? h / ph : 1;
    const pt = (el: XmlElement | undefined): [number, number] => [g.val(attr(el, 'x') ?? '0') * sx, g.val(attr(el, 'y') ?? '0') * sy];
    let d = '';
    let cur: [number, number] = [0, 0];
    for (const cmd of elements(path)) {
      const pts = elements(cmd, 'pt');
      switch (localName(cmd.name)) {
        case 'moveTo':
          cur = pt(pts[0]);
          d += `M${P(...cur)} `;
          break;
        case 'lnTo':
          cur = pt(pts[0]);
          d += `L${P(...cur)} `;
          break;
        case 'cubicBezTo': {
          const [a, b, c] = pts.map(pt) as [[number, number], [number, number], [number, number]];
          d += `C${P(...a)} ${P(...b)} ${P(...c)} `;
          cur = c;
          break;
        }
        case 'quadBezTo': {
          const [a, b] = pts.map(pt) as [[number, number], [number, number]];
          d += `Q${P(...a)} ${P(...b)} `;
          cur = b;
          break;
        }
        case 'arcTo': {
          const wR = g.val(attr(cmd, 'wR') ?? '0') * sx;
          const hR = g.val(attr(cmd, 'hR') ?? '0') * sy;
          const st = g.rad(g.val(attr(cmd, 'stAng') ?? '0'));
          const sw = g.rad(g.val(attr(cmd, 'swAng') ?? '0'));
          const cx = cur[0] - wR * Math.cos(st);
          const cy = cur[1] - hR * Math.sin(st);
          const end: [number, number] = [cx + wR * Math.cos(st + sw), cy + hR * Math.sin(st + sw)];
          d += `A${f(wR)} ${f(hR)} 0 ${Math.abs(sw) > Math.PI ? 1 : 0} ${sw > 0 ? 1 : 0} ${P(...end)} `;
          cur = end;
          break;
        }
        case 'close':
          d += 'Z ';
          break;
        default:
          break;
      }
    }
    if (d) out.push({ d: d.trim(), fill: attr(path, 'fill') !== 'none', stroke: attr(path, 'stroke') !== '0' && attr(path, 'stroke') !== 'false' });
  }
  return out;
}
