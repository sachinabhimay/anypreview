/**
 * A GDI device context that draws to SVG. EMF and WMF records are replayed against it: it tracks
 * the mapping from logical to device coordinates (window/viewport, map mode, world transform),
 * selected pens, brushes and fonts, the current path and clipping, and emits SVG elements in device
 * pixels.
 */
import { decodeDib, type DecodedDib } from './dib';
import { escapeHtml } from '../util/html';

export type Pt = [number, number];

export interface Pen {
  kind: 'pen';
  style: number;
  /** Logical width; 0 means one device pixel. */
  width: number;
  color: string;
  dashes?: number[];
}

export interface Brush {
  kind: 'brush';
  /** 0 solid, 1 null, 2 hatched, 3 pattern / DIB. */
  style: number;
  color: string;
  hatch: number;
  image?: DecodedDib;
}

export interface Font {
  kind: 'font';
  height: number;
  escapement: number;
  weight: number;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  charset: number;
  face: string;
}

export interface Region {
  kind: 'region';
  /** Rectangles in device units for EMF, logical for WMF. */
  rects: Array<[number, number, number, number]>;
}

export type GdiObject = Pen | Brush | Font | Region | { kind: 'other' };

/** 2D affine transform [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f. */
type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

interface State {
  pen: Pen;
  brush: Brush;
  font: Font;
  textColor: string;
  bkColor: string;
  bkMode: number;
  textAlign: number;
  polyFill: number;
  mapMode: number;
  windowOrg: Pt;
  windowExt: Pt;
  viewportOrg: Pt;
  viewportExt: Pt;
  world: Matrix;
  cur: Pt;
  arcClockwise: boolean;
  /** Clip layers (each an SVG clipPath id); drawing is clipped by all of them. */
  clip: string[];
}

export const BLACK = '#000000';
const DEFAULT_PEN: Pen = { kind: 'pen', style: 0, width: 0, color: BLACK };
const DEFAULT_BRUSH: Brush = { kind: 'brush', style: 0, color: '#ffffff', hatch: 0 };
const DEFAULT_FONT: Font = { kind: 'font', height: -16, escapement: 0, weight: 400, italic: false, underline: false, strike: false, charset: 0, face: 'Arial' };

/** Stock objects (index | 0x80000000 in EMF). */
export function stockObject(i: number): GdiObject | undefined {
  const grey = ['#ffffff', '#c0c0c0', '#808080', '#404040', '#000000'];
  if (i <= 4) return { kind: 'brush', style: 0, color: grey[i]!, hatch: 0 };
  if (i === 5) return { kind: 'brush', style: 1, color: BLACK, hatch: 0 };
  if (i === 6) return { kind: 'pen', style: 0, width: 0, color: '#ffffff' };
  if (i === 7) return { ...DEFAULT_PEN };
  if (i === 8) return { kind: 'pen', style: 5, width: 0, color: BLACK };
  if (i >= 10 && i <= 17) return { ...DEFAULT_FONT, face: i === 10 || i === 11 ? 'Courier New' : 'Arial' };
  if (i === 18) return { ...DEFAULT_BRUSH };
  if (i === 19) return { ...DEFAULT_PEN };
  return undefined;
}

export const colorRef = (v: DataView, o: number) =>
  `#${[v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;

const esc = escapeHtml;
const num = (n: number) => (Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '0');

/** Windows charset → TextDecoder label for 8-bit text. */
export function charsetLabel(charset: number): string {
  const map: Record<number, string> = {
    128: 'shift_jis', 129: 'euc-kr', 134: 'gbk', 136: 'big5', 161: 'windows-1253', 162: 'windows-1254', 163: 'windows-1258',
    177: 'windows-1255', 178: 'windows-1256', 186: 'windows-1257', 204: 'windows-1251', 222: 'windows-874', 238: 'windows-1250', 77: 'macintosh',
  };
  return map[charset] ?? 'windows-1252';
}

/** Adobe Symbol encoding (Symbol, Euclid Symbol, MT Symbol) → Unicode, from 0x20. */
const SYMBOL_CHARS =
  ' !∀#∃%&∋()∗+,−./0123456789:;<=>?≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_‾αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼';
const SYMBOL_HIGH =
  '€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…⏐⎯↵ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊〈®©™∑⎛⎜⎝⎡⎢⎣⎧⎨⎩⎪ 〉∫⌠⎮⌡⎞⎟⎠⎤⎥⎦⎫⎬⎭';

/** Text in a Symbol-encoded font → the Unicode characters it shows. */
export function symbolToUnicode(text: string): string {
  let out = '';
  for (const ch of text) {
    let c = ch.charCodeAt(0);
    if (c >= 0xf000 && c <= 0xf0ff) c -= 0xf000;
    if (c >= 0x20 && c < 0x7f) out += SYMBOL_CHARS[c - 0x20] ?? ch;
    else if (c >= 0xa0 && c <= 0xfe) out += [...SYMBOL_HIGH][c - 0xa0] ?? ch;
    else out += ch;
  }
  return out;
}

/** Symbol-encoded fonts: by charset, or by name (Equation Editor saves Euclid Symbol with the default charset). */
const isSymbolFont = (f: Font) => (f.charset === 2 && !/wingdings|webdings|segoe/i.test(f.face)) || /^(euclid symbol|symbol|mt symbol|symbol mt)$/i.test(f.face.trim());

const GENERIC_FONTS: Record<string, string> = {
  'times new roman': 'serif', times: 'serif', georgia: 'serif', cambria: 'serif', garamond: 'serif',
  'courier new': 'monospace', courier: 'monospace', consolas: 'monospace', 'lucida console': 'monospace',
};

export class SvgDevice {
  private readonly defs: string[] = [];
  /** Body elements grouped by the clip state they were drawn with. */
  private readonly segments: Array<{ clip: string[]; items: string[] }> = [];
  private ids = 0;
  private readonly stack: State[] = [];
  private pathParts: string[] | undefined;
  /** Device pixels per millimetre (for metric map modes). */
  pxPerMm = 96 / 25.4;
  s: State = {
    pen: { ...DEFAULT_PEN },
    brush: { ...DEFAULT_BRUSH },
    font: { ...DEFAULT_FONT },
    textColor: BLACK,
    bkColor: '#ffffff',
    bkMode: 2,
    textAlign: 0,
    polyFill: 1,
    mapMode: 1,
    windowOrg: [0, 0],
    windowExt: [1, 1],
    viewportOrg: [0, 0],
    viewportExt: [1, 1],
    world: [...IDENTITY],
    cur: [0, 0],
    arcClockwise: false,
    clip: [],
  };
  /** WMF has no device: logical units map straight to the output, rescaled if the window changes. */
  wmfBase?: { org: Pt; ext: Pt };
  /** Guard against runaway files. */
  private elements = 0;

  /** Nothing was drawn (e.g. an EMF+ file whose drawing is all in GDI+ records). */
  get empty() {
    return this.elements === 0;
  }

  private id(prefix: string) {
    return `${prefix}${++this.ids}`;
  }

  // ---------- coordinate mapping ----------

  /** Logical → device transform for the current state. */
  matrix(): Matrix {
    const s = this.s;
    let sx: number;
    let sy: number;
    if (this.wmfBase) {
      sx = s.windowExt[0] ? this.wmfBase.ext[0] / s.windowExt[0] : 1;
      sy = s.windowExt[1] ? this.wmfBase.ext[1] / s.windowExt[1] : 1;
      return multiply(s.world, [sx, 0, 0, sy, this.wmfBase.org[0] - s.windowOrg[0] * sx, this.wmfBase.org[1] - s.windowOrg[1] * sy]);
    }
    switch (s.mapMode) {
      case 2: // MM_LOMETRIC 0.1 mm
        sx = this.pxPerMm / 10;
        sy = -sx;
        break;
      case 3: // MM_HIMETRIC 0.01 mm
        sx = this.pxPerMm / 100;
        sy = -sx;
        break;
      case 4: // MM_LOENGLISH 0.01 in
        sx = (this.pxPerMm * 25.4) / 100;
        sy = -sx;
        break;
      case 5: // MM_HIENGLISH 0.001 in
        sx = (this.pxPerMm * 25.4) / 1000;
        sy = -sx;
        break;
      case 6: // MM_TWIPS
        sx = (this.pxPerMm * 25.4) / 1440;
        sy = -sx;
        break;
      case 7: // MM_ISOTROPIC: same scale on both axes
      case 8: {
        // MM_ANISOTROPIC
        sx = s.windowExt[0] ? s.viewportExt[0] / s.windowExt[0] : 1;
        sy = s.windowExt[1] ? s.viewportExt[1] / s.windowExt[1] : 1;
        if (s.mapMode === 7) {
          const k = Math.min(Math.abs(sx), Math.abs(sy));
          sx = Math.sign(sx || 1) * k;
          sy = Math.sign(sy || 1) * k;
        }
        break;
      }
      default:
        sx = 1;
        sy = 1;
    }
    const page: Matrix = [sx, 0, 0, sy, s.viewportOrg[0] - s.windowOrg[0] * sx, s.viewportOrg[1] - s.windowOrg[1] * sy];
    return multiply(s.world, page);
  }

  map(p: Pt, m = this.matrix()): Pt {
    return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
  }

  /** Average length scale of the transform (for pen widths, font sizes). */
  scale(m = this.matrix()): number {
    return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  }

  flipped(m = this.matrix()) {
    return m[0] * m[3] - m[1] * m[2] < 0;
  }

  // ---------- state ----------

  save() {
    this.stack.push({ ...this.s, clip: [...this.s.clip], world: [...this.s.world] as Matrix });
    if (this.stack.length > 1000) this.stack.shift();
  }

  restore(n = -1) {
    const target = n < 0 ? this.stack.length + n : n - 1;
    if (target < 0 || target >= this.stack.length) return;
    this.s = this.stack[target]!;
    this.stack.length = target;
  }

  setWorld(m: Matrix) {
    this.s.world = m;
  }

  modifyWorld(m: Matrix, mode: number) {
    if (mode === 1) this.s.world = [...IDENTITY];
    else if (mode === 2) this.s.world = multiply(m, this.s.world);
    else if (mode === 3) this.s.world = multiply(this.s.world, m);
    else if (mode === 4) this.s.world = m;
  }

  // ---------- paths ----------

  beginPath() {
    this.pathParts = [];
  }

  endPath() {
    // The path stays available for fill/stroke/clip until the next BEGINPATH.
  }

  private takePath(): string | undefined {
    const d = this.pathParts?.join(' ');
    this.pathParts = undefined;
    return d;
  }

  get inPath() {
    return this.pathParts !== undefined;
  }

  closeFigure() {
    this.pathParts?.push('Z');
  }

  fillPath(fill: boolean, stroke: boolean) {
    const d = this.takePath();
    if (d) this.draw(d, fill, stroke);
  }

  clipPath(mode: number) {
    const d = this.takePath();
    if (!d) return;
    this.addClip(d, mode, this.s.polyFill === 1 ? 'evenodd' : 'nonzero');
  }

  /** Add a figure: to the open path, or draw it now. */
  figure(d: string, fill: boolean, stroke = true) {
    if (this.pathParts) this.pathParts.push(d);
    else this.draw(d, fill, stroke);
  }

  // ---------- shapes (logical coordinates) ----------

  poly(points: Pt[], closed: boolean, fill: boolean) {
    if (points.length < 2) return;
    const m = this.matrix();
    const d = points.map((p, i) => `${i ? 'L' : 'M'}${this.pt(p, m)}`).join(' ') + (closed ? ' Z' : '');
    this.figure(d, fill && closed);
  }

  polyPoly(polys: Pt[][], closed: boolean) {
    const m = this.matrix();
    const d = polys
      .filter((p) => p.length >= 2)
      .map((pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${this.pt(p, m)}`).join(' ') + (closed ? ' Z' : ''))
      .join(' ');
    if (d) this.figure(d, closed);
  }

  /** Bézier chain: start point then groups of three. `fromCurrent` uses the current position. */
  bezier(points: Pt[], fromCurrent: boolean) {
    const m = this.matrix();
    const pts = fromCurrent ? [this.s.cur, ...points] : points;
    if (pts.length < 4) return;
    let d = `M${this.pt(pts[0]!, m)}`;
    for (let i = 1; i + 2 < pts.length; i += 3) d += ` C${this.pt(pts[i]!, m)} ${this.pt(pts[i + 1]!, m)} ${this.pt(pts[i + 2]!, m)}`;
    this.s.cur = pts[pts.length - 1]!;
    if (this.pathParts) this.pathParts.push(fromCurrent && this.pathParts.length ? d.replace(/^M[^ ]+ /, '') : d);
    else this.draw(d, false, true);
  }

  lineTo(p: Pt) {
    const m = this.matrix();
    if (this.pathParts) this.pathParts.push(`${this.pathParts.length ? '' : `M${this.pt(this.s.cur, m)} `}L${this.pt(p, m)}`);
    else this.draw(`M${this.pt(this.s.cur, m)} L${this.pt(p, m)}`, false, true);
    this.s.cur = p;
  }

  moveTo(p: Pt) {
    this.s.cur = p;
    if (this.pathParts) this.pathParts.push(`M${this.pt(p)}`);
  }

  polylineTo(points: Pt[]) {
    if (!points.length) return;
    const m = this.matrix();
    const d = points.map((p) => `L${this.pt(p, m)}`).join(' ');
    if (this.pathParts) this.pathParts.push(`${this.pathParts.length ? '' : `M${this.pt(this.s.cur, m)} `}${d}`);
    else this.draw(`M${this.pt(this.s.cur, m)} ${d}`, false, true);
    this.s.cur = points[points.length - 1]!;
  }

  rect(l: number, t: number, r: number, b: number) {
    this.poly([[l, t], [r, t], [r, b], [l, b]], true, true);
  }

  /** Points along an ellipse arc in logical space, mapped to device. */
  private arcPoints(l: number, t: number, r: number, b: number, a0: number, sweep: number): Pt[] {
    const cx = (l + r) / 2;
    const cy = (t + b) / 2;
    const rx = Math.abs(r - l) / 2;
    const ry = Math.abs(b - t) / 2;
    const n = Math.max(8, Math.ceil(Math.abs(sweep) / (Math.PI / 36)));
    const out: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const a = a0 + (sweep * i) / n;
      out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
    }
    return out;
  }

  ellipse(l: number, t: number, r: number, b: number) {
    const pts = this.arcPoints(l, t, r, b, 0, Math.PI * 2);
    this.poly(pts.slice(0, -1), true, true);
  }

  roundRect(l: number, t: number, r: number, b: number, w: number, h: number) {
    const [x0, x1] = [Math.min(l, r), Math.max(l, r)];
    const [y0, y1] = [Math.min(t, b), Math.max(t, b)];
    const rw = Math.min(Math.abs(w), x1 - x0);
    const rh = Math.min(Math.abs(h), y1 - y0);
    const q = Math.PI / 2;
    const pts = [
      ...this.arcPoints(x1 - rw, y0, x1, y0 + rh, -q, q),
      ...this.arcPoints(x1 - rw, y1 - rh, x1, y1, 0, q),
      ...this.arcPoints(x0, y1 - rh, x0 + rw, y1, q, q),
      ...this.arcPoints(x0, y0, x0 + rw, y0 + rh, Math.PI, q),
    ];
    this.poly(pts, true, true);
  }

  /** ARC / CHORD / PIE / ARCTO: box plus radial start and end points. */
  arc(kind: 'arc' | 'chord' | 'pie' | 'arcto', l: number, t: number, r: number, b: number, start: Pt, end: Pt) {
    const cx = (l + r) / 2;
    const cy = (t + b) / 2;
    const rx = Math.abs(r - l) / 2 || 1;
    const ry = Math.abs(b - t) / 2 || 1;
    const a0 = Math.atan2((start[1] - cy) / ry, (start[0] - cx) / rx);
    let a1 = Math.atan2((end[1] - cy) / ry, (end[0] - cx) / rx);
    // GDI draws counter-clockwise as seen on the page unless told otherwise. With y pointing
    // down that is decreasing angle; a flipped mapping (y up) reverses it.
    const decreasing = this.s.arcClockwise === this.flipped();
    if (decreasing) {
      while (a1 >= a0) a1 -= Math.PI * 2;
    } else {
      while (a1 <= a0) a1 += Math.PI * 2;
    }
    const pts = this.arcPoints(l, t, r, b, a0, a1 - a0);
    if (kind === 'arcto') {
      this.lineTo(pts[0]!);
      this.polylineTo(pts.slice(1));
      return;
    }
    if (kind === 'arc') this.poly(pts, false, false);
    else if (kind === 'chord') this.poly(pts, true, true);
    else this.poly([[cx, cy], ...pts], true, true);
  }

  // ---------- clipping ----------

  /** mode: 1 AND (intersect), 4 DIFF, 5 COPY (replace). */
  addClip(d: string, mode: number, rule: 'evenodd' | 'nonzero' = 'nonzero') {
    if (mode === 5) this.s.clip = [];
    const id = this.id('c');
    if (mode === 4) {
      // Everything except the shape: a huge rectangle with the shape cut out.
      this.defs.push(`<clipPath id="${id}"><path clip-rule="evenodd" d="M-1e6 -1e6 H1e6 V1e6 H-1e6 Z ${d}"/></clipPath>`);
    } else this.defs.push(`<clipPath id="${id}"><path clip-rule="${rule}" d="${d}"/></clipPath>`);
    this.s.clip = [...this.s.clip, id];
  }

  clearClip() {
    this.s.clip = [];
  }

  /** Device-space rectangles → path data. */
  rectsPath(rects: Array<[number, number, number, number]>): string {
    return rects.map(([l, t, r, b]) => `M${num(l)} ${num(t)} H${num(r)} V${num(b)} H${num(l)} Z`).join(' ');
  }

  logicalRectPath(l: number, t: number, r: number, b: number): string {
    const m = this.matrix();
    return `M${this.pt([l, t], m)} L${this.pt([r, t], m)} L${this.pt([r, b], m)} L${this.pt([l, b], m)} Z`;
  }

  // ---------- painting ----------

  pt(p: Pt, m = this.matrix()): string {
    const [x, y] = this.map(p, m);
    return `${num(x)} ${num(y)}`;
  }

  private push(el: string) {
    if (++this.elements > 200_000) return;
    const last = this.segments[this.segments.length - 1];
    const clip = this.s.clip;
    if (last && last.clip.length === clip.length && last.clip.every((c, i) => c === clip[i])) last.items.push(el);
    else this.segments.push({ clip: [...clip], items: [el] });
  }

  fillPaint(brush = this.s.brush): string | undefined {
    if (brush.style === 1) return undefined;
    if (brush.style === 2) return `url(#${this.hatch(brush)})`;
    if (brush.style === 3 && brush.image) return `url(#${this.patternImage(brush.image)})`;
    return brush.color;
  }

  private hatch(brush: Brush): string {
    const id = this.id('h');
    const lines = ['M0 4 H8', 'M4 0 V8', 'M0 0 L8 8', 'M8 0 L0 8', 'M0 4 H8 M4 0 V8', 'M0 0 L8 8 M8 0 L0 8'][brush.hatch] ?? 'M0 4 H8';
    const bg = this.s.bkMode === 2 ? `<rect width="8" height="8" fill="${this.s.bkColor}"/>` : '';
    this.defs.push(`<pattern id="${id}" width="8" height="8" patternUnits="userSpaceOnUse">${bg}<path d="${lines}" stroke="${brush.color}" stroke-width="1"/></pattern>`);
    return id;
  }

  private patternImage(img: DecodedDib): string {
    const id = this.id('p');
    this.defs.push(`<pattern id="${id}" width="${img.width}" height="${img.height}" patternUnits="userSpaceOnUse"><image href="${img.url}" width="${img.width}" height="${img.height}"/></pattern>`);
    return id;
  }

  strokeAttrs(pen = this.s.pen, m = this.matrix()): string | undefined {
    if ((pen.style & 0x0f) === 5) return undefined;
    const geometric = (pen.style & 0x10000) !== 0;
    const w = pen.width ? Math.max(pen.width * this.scale(m), 0.5) : 1;
    const caps = ['round', 'square', 'butt'][(pen.style >> 8) & 0x0f] ?? 'round';
    const joins = ['round', 'bevel', 'miter'][(pen.style >> 12) & 0x0f] ?? 'round';
    const base = pen.style & 0x0f;
    const unit = Math.max(w, 1);
    const dash =
      pen.dashes?.length ? pen.dashes.map((d) => d * this.scale(m))
      : base === 1 ? [unit * 3, unit]
      : base === 2 ? [unit, unit]
      : base === 3 ? [unit * 3, unit, unit, unit]
      : base === 4 ? [unit * 3, unit, unit, unit, unit, unit]
      : undefined;
    let out = ` stroke="${pen.color}" stroke-width="${num(w)}"`;
    if (geometric || pen.width) out += ` stroke-linecap="${caps}" stroke-linejoin="${joins}"`;
    else out += ' stroke-linecap="round" stroke-linejoin="round"';
    if (dash) out += ` stroke-dasharray="${dash.map(num).join(' ')}"`;
    return out;
  }

  draw(d: string, fill: boolean, stroke: boolean) {
    const fp = fill ? this.fillPaint() : undefined;
    const st = stroke ? this.strokeAttrs() : undefined;
    if (!fp && !st) return;
    const rule = this.s.polyFill === 1 ? ' fill-rule="evenodd"' : '';
    this.push(`<path d="${d}" fill="${fp ?? 'none'}"${fp ? rule : ''}${st ?? ''}/>`);
  }

  /** Fill device-space path data with a given paint (regions, gradients, patblt). */
  fillDevice(d: string, paint: string | undefined) {
    if (paint) this.push(`<path d="${d}" fill="${paint}"/>`);
  }

  linearGradient(stops: string[], horizontal: boolean, from: Pt, to: Pt): string {
    const id = this.id('g');
    const [x1, y1] = from;
    const [x2, y2] = horizontal ? [to[0], from[1]] : [from[0], to[1]];
    this.defs.push(
      `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${num(x1)}" y1="${num(y1)}" x2="${num(x2)}" y2="${num(y2)}">${stops.map((c, i) => `<stop offset="${i}" stop-color="${c}"/>`).join('')}</linearGradient>`,
    );
    return `url(#${id})`;
  }

  /** Place a bitmap in the logical rectangle (x, y, w, h); `src` crops it. */
  image(img: DecodedDib, x: number, y: number, w: number, h: number, src?: [number, number, number, number], opacity = 1) {
    if (this.pathParts) return;
    const m = this.matrix();
    const [x0, y0] = this.map([x, y], m);
    const [x1, y1] = this.map([x + w, y + h], m);
    const left = Math.min(x0, x1);
    const top = Math.min(y0, y1);
    const width = Math.abs(x1 - x0);
    const height = Math.abs(y1 - y0);
    if (!width || !height) return;
    // Mirrored placement (negative extent) flips the bitmap.
    const flipX = x1 < x0;
    const flipY = y1 < y0;
    const [sx, sy, sw, sh] = src && src[2] > 0 && src[3] > 0 ? src : [0, 0, img.width, img.height];
    const transform = flipX || flipY ? ` transform="translate(${num(flipX ? left * 2 + width : 0)} ${num(flipY ? top * 2 + height : 0)}) scale(${flipX ? -1 : 1} ${flipY ? -1 : 1})"` : '';
    const op = opacity < 1 ? ` opacity="${num(opacity)}"` : '';
    this.push(
      `<svg x="${num(left)}" y="${num(top)}" width="${num(width)}" height="${num(height)}" viewBox="${num(sx)} ${num(sy)} ${num(sw)} ${num(sh)}" preserveAspectRatio="none" overflow="hidden"${transform}${op}><image href="${img.url}" width="${img.width}" height="${img.height}"/></svg>`,
    );
  }

  dib(info: Uint8Array, bits?: Uint8Array): DecodedDib | undefined {
    try {
      return decodeDib(info, bits, { monoColors: [hexRgb(this.s.textColor), hexRgb(this.s.bkColor)] });
    } catch {
      return undefined;
    }
  }

  /**
   * Text at a logical reference point. `dx` are per-character advances in logical units.
   * `opaqueRect` (logical) is filled with the background colour first (ETO_OPAQUE).
   */
  text(text: string, ref: Pt, dx?: number[], opaqueRect?: [number, number, number, number]) {
    if (this.pathParts) return;
    const m = this.matrix();
    // TA_UPDATECP: draw at the current position and move it past the text.
    if (this.s.textAlign & 1) {
      ref = this.s.cur;
      const advance = dx?.length ? dx.reduce((a, b) => a + b, 0) : text.length * Math.abs(this.s.font.height || 16) * 0.5;
      this.s.cur = [ref[0] + advance, ref[1]];
    }
    if (opaqueRect) {
      const [l, t, r, b] = opaqueRect;
      if (r > l && b > t) this.fillDevice(this.logicalRectPath(l, t, r, b), this.s.bkColor);
    }
    const f = this.s.font;
    const symbol = isSymbolFont(f);
    // oxlint-disable-next-line no-control-regex -- control characters are what this removes
    const clean = (symbol ? symbolToUnicode(text) : text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
    if (!clean.trim()) return;
    const scale = Math.abs(m[3]) || this.scale(m);
    // Negative height = character height (em); positive = cell height (includes internal leading).
    const size = Math.max(1, Math.abs(f.height || 16) * scale * (f.height > 0 ? 0.85 : 1));
    const [x, y] = this.map(ref, m);
    const align = this.s.textAlign;
    const hAlign = align & 6; // TA_CENTER 6, TA_RIGHT 2, TA_LEFT 0
    const vAlign = align & 24; // TA_BASELINE 24, TA_BOTTOM 8, TA_TOP 0
    // Rotation: font escapement plus any rotation in the transform.
    const worldAngle = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
    const angle = -f.escapement / 10 + (this.flipped(m) ? -worldAngle : worldAngle);
    let positions: number[] | undefined;
    let width: number | undefined;
    if (dx && dx.length >= clean.length && dx.length > 1) {
      const k = Math.hypot(m[0], m[1]);
      positions = [];
      let acc = 0;
      for (let i = 0; i < clean.length; i++) {
        positions.push(acc);
        acc += (dx[i] ?? 0) * k;
      }
      width = acc;
    }
    let shiftX = 0;
    if (width !== undefined) shiftX = hAlign === 6 ? -width / 2 : hAlign === 2 ? -width : 0;
    const anchor = width !== undefined ? 'start' : hAlign === 6 ? 'middle' : hAlign === 2 ? 'end' : 'start';
    const dy = vAlign === 24 ? 0 : vAlign === 8 ? -size * 0.21 : size * 0.89;
    // Symbol-encoded text is now Unicode, so any serif font with maths glyphs will do.
    const family = symbol ? "'Cambria Math', 'STIX Two Math', 'Times New Roman', serif" : f.face ? `'${f.face.replace(/'/g, '')}', ${GENERIC_FONTS[f.face.toLowerCase()] ?? 'sans-serif'}` : 'sans-serif';
    const deco = [f.underline && 'underline', f.strike && 'line-through'].filter(Boolean).join(' ');
    const xs = positions ? positions.map((p) => num(x + shiftX + p)).join(' ') : num(x);
    const attrs =
      ` x="${xs}" y="${num(y + dy)}" font-family="${esc(family)}" font-size="${num(size)}" fill="${this.s.textColor}"` +
      (f.weight >= 600 ? ' font-weight="bold"' : '') +
      (f.italic ? ' font-style="italic"' : '') +
      (deco ? ` text-decoration="${deco}"` : '') +
      (anchor !== 'start' ? ` text-anchor="${anchor}"` : '') +
      (Math.abs(angle) > 0.01 ? ` transform="rotate(${num(angle)} ${num(x)} ${num(y)})"` : '');
    if (this.s.bkMode === 2 && !opaqueRect && width !== undefined) {
      const top = y + dy - size * 0.89;
      this.push(`<rect x="${num(x + shiftX)}" y="${num(top)}" width="${num(width)}" height="${num(size * 1.1)}" fill="${this.s.bkColor}"${Math.abs(angle) > 0.01 ? ` transform="rotate(${num(angle)} ${num(x)} ${num(y)})"` : ''}/>`);
    }
    this.push(`<text xml:space="preserve"${attrs}>${esc(clean)}</text>`);
  }

  /** Final SVG document. `box` is the device-space area to show; width/height the CSS size. */
  toSvg(box: [number, number, number, number], width: number, height: number): string {
    const body = this.segments
      .map(({ clip, items }) => {
        let s = items.join('');
        for (let i = clip.length - 1; i >= 0; i--) s = `<g clip-path="url(#${clip[i]})">${s}</g>`;
        return s;
      })
      .join('');
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${num(width)}" height="${num(height)}" viewBox="${box.map(num).join(' ')}" preserveAspectRatio="none">` +
      (this.defs.length ? `<defs>${this.defs.join('')}</defs>` : '') +
      body +
      '</svg>'
    );
  }
}

function hexRgb(c: string): number[] {
  return [1, 3, 5].map((i) => Number.parseInt(c.slice(i, i + 2), 16));
}
