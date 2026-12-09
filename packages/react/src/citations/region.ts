/**
 * Region citations (CIT-12): a box or polygon on a page, in fractions, points, pixels or inches,
 * turned into fractions of the page as it is drawn. Pure functions, no DOM.
 *
 * Coordinate systems:
 * - **The page as shown**: after the PDF's own `/Rotate`, before the viewer's rotation, measured
 *   from its top-left corner with y down. Fractions, and lengths with `origin: 'top-left'`, are on
 *   this page. With `origin: 'bottom-left'`, y is measured up from its bottom edge instead.
 * - **PDF user space**: lengths on a PDF page with `origin: 'bottom-left'` (the default for `pt`
 *   on PDF) are PDF coordinates as PDF tools report them: the page before `/Rotate`, y up, measured
 *   from the user-space origin (so a CropBox that does not start at 0,0 is allowed for).
 *
 * Units: `pt` is a PDF user-space unit (1/72 in, times the page's UserUnit, which is nearly always
 * 1); `in` and `px` are physical (1 in = 72 pt = 96 px). On pictures, `px` are the picture's pixels,
 * and an inch is the picture's own resolution (its DPI, when the file records one) or 96 px (C2B).
 */
import type { CitationResult, RegionTarget } from './types';

/** A page's size and coordinate system, as the renderer reports it. */
export interface RegionGeometry {
  /** The page as shown (after a PDF's `/Rotate`), in `unit`. */
  width: number;
  height: number;
  /** `pt` for PDF, Word and PowerPoint pages; `px` for pictures. */
  unit: 'pt' | 'px';
  /** PDF pages: the visible box in user space (`[x0, y0, x1, y1]`, the CropBox), `/Rotate` and UserUnit. */
  pdf?: { view: [number, number, number, number]; rotate: number; userUnit: number };
  /** Pictures: pixels per inch across and down, as the file records them (as shown, after any turn). */
  dpi?: { x: number; y: number };
}

/** The pages a renderer can draw region citations on (`RendererInfo.regionPages`). */
export interface RegionPages {
  count: number;
  /** A page's geometry (0-based page). */
  geometry: (page: number) => RegionGeometry | undefined | Promise<RegionGeometry | undefined>;
  /**
   * The page's element (0-based), if it is in the DOM. Its box is the page as drawn: after the
   * viewer's rotation, which the viewer applies to the shapes.
   */
  element: (page: number) => HTMLElement | null;
  /**
   * The part of the element that is the page, from its top-left corner, in the element's own CSS px
   * (before any transform), when that is not the whole element: a PDF page smaller than the page
   * box's minimum size, or a Word page that grew past its set height. The overlay covers this part.
   */
  area?: (page: number, el: HTMLElement) => { width: number; height: number } | undefined;
  /** Bring a page (0-based) into view so it gets drawn. */
  reveal: (page: number) => void;
}

/** 0, 90, 180 or 270. */
export function quarterTurns(deg: number): 0 | 90 | 180 | 270 {
  const r = ((Math.round((Number.isFinite(deg) ? deg : 0) / 90) % 4) + 4) % 4;
  return (r * 90) as 0 | 90 | 180 | 270;
}

/** A point in fractions of a page, after turning the page clockwise by `deg`. */
export function turn(x: number, y: number, deg: number): [number, number] {
  switch (quarterTurns(deg)) {
    case 90:
      return [1 - y, x];
    case 180:
      return [1 - x, 1 - y];
    case 270:
      return [y, 1 - x];
    default:
      return [x, y];
  }
}

/** Every point of a flat `[x1, y1, x2, y2, …]` list turned clockwise by `deg`. */
export function turnPoints(points: number[], deg: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) out.push(...turn(points[i]!, points[i + 1]!, deg));
  return out;
}

/** How many of the page's own units one unit of `units` is, across and down. */
function unitScale(units: RegionTarget['units'], g: RegionGeometry): [number, number] | undefined {
  const uu = g.pdf?.userUnit && g.pdf.userUnit > 0 ? g.pdf.userUnit : 1;
  if (g.unit === 'pt') {
    if (units === 'pt') return [1, 1];
    if (units === 'in') return [72 / uu, 72 / uu];
    if (units === 'px') return [72 / 96 / uu, 72 / 96 / uu];
    return undefined;
  }
  if (units === 'px') return [1, 1];
  const dx = g.dpi && g.dpi.x > 0 && Number.isFinite(g.dpi.x) ? g.dpi.x : 96;
  const dy = g.dpi && g.dpi.y > 0 && Number.isFinite(g.dpi.y) ? g.dpi.y : 96;
  if (units === 'in') return [dx, dy];
  if (units === 'pt') return [dx / 72, dy / 72];
  return undefined;
}

/** The target's corners (a box's four, or the polygon's), as a flat list. */
function corners(t: RegionTarget): number[] | undefined {
  if (t.box !== undefined) {
    if (!Array.isArray(t.box) || t.box.length !== 4) return undefined;
    const [x, y, w, h] = t.box;
    if (!(w > 0) || !(h > 0)) return undefined;
    return [x, y, x + w, y, x + w, y + h, x, y + h];
  }
  if (Array.isArray(t.polygon) && t.polygon.length >= 6 && t.polygon.length % 2 === 0) return [...t.polygon];
  return undefined;
}

/**
 * The target's shape in fractions of the page as shown (top-left origin, y down), not yet clipped
 * to the page. Undefined when the numbers are not usable (NaN, Infinity, no box or polygon, an
 * empty box, unknown units).
 */
export function regionToFractions(t: RegionTarget, g: RegionGeometry): number[] | undefined {
  const pts = corners(t);
  if (!pts || !pts.every((n) => typeof n === 'number' && Number.isFinite(n))) return undefined;
  if (!(g.width > 0) || !(g.height > 0)) return undefined;
  const units = t.units;
  const origin = t.origin ?? (g.pdf && units === 'pt' ? 'bottom-left' : 'top-left');
  const out: number[] = [];
  if (units === 'fraction') {
    for (let i = 0; i < pts.length; i += 2) out.push(pts[i]!, origin === 'bottom-left' ? 1 - pts[i + 1]! : pts[i + 1]!);
    return out;
  }
  const k = unitScale(units, g);
  if (k === undefined) return undefined;
  const [kx, ky] = k;
  if (g.pdf && origin === 'bottom-left') {
    // PDF user space: before /Rotate, y up, from the user-space origin.
    const [x0, y0, x1, y1] = g.pdf.view;
    const w = x1 - x0;
    const h = y1 - y0;
    if (!(w > 0) || !(h > 0)) return undefined;
    for (let i = 0; i < pts.length; i += 2) out.push(...turn((pts[i]! * kx - x0) / w, (y1 - pts[i + 1]! * ky) / h, g.pdf.rotate));
    return out;
  }
  for (let i = 0; i < pts.length; i += 2) {
    const x = (pts[i]! * kx) / g.width;
    const y = (pts[i + 1]! * ky) / g.height;
    out.push(x, origin === 'bottom-left' ? 1 - y : y);
  }
  return out;
}

/** Twice the signed area of a flat polygon. */
function area2(p: number[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    a += p[i]! * p[j + 1]! - p[j]! * p[i + 1]!;
  }
  return a;
}

/** The polygon clipped to the unit square (Sutherland–Hodgman); empty when nothing is left. */
export function clipToPage(points: number[]): number[] {
  type P = [number, number];
  let poly: P[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) poly.push([points[i]!, points[i + 1]!]);
  const edges: Array<[inside: (p: P) => boolean, cut: (a: P, b: P) => P]> = [
    [(p) => p[0] >= 0, (a, b) => [0, a[1] + ((b[1] - a[1]) * (0 - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= 1, (a, b) => [1, a[1] + ((b[1] - a[1]) * (1 - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= 0, (a, b) => [a[0] + ((b[0] - a[0]) * (0 - a[1])) / (b[1] - a[1]), 0]],
    [(p) => p[1] <= 1, (a, b) => [a[0] + ((b[0] - a[0]) * (1 - a[1])) / (b[1] - a[1]), 1]],
  ];
  for (const [inside, cut] of edges) {
    const input = poly;
    poly = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i]!;
      const prev = input[(i + input.length - 1) % input.length]!;
      if (inside(cur)) {
        if (!inside(prev)) poly.push(cut(prev, cur));
        poly.push(cur);
      } else if (inside(prev)) poly.push(cut(prev, cur));
    }
    if (!poly.length) return [];
  }
  const flat = poly.flat();
  return Math.abs(area2(flat)) > 1e-9 ? flat : [];
}

/** Resolve a region citation against the renderer's pages (§6: page out of range, off the page, bad numbers). */
export async function resolveRegion(id: string, t: RegionTarget, pages: RegionPages | undefined): Promise<CitationResult> {
  if (!pages) return { id, status: 'unsupported', reason: 'target' };
  if (!Number.isInteger(t.page) || t.page < 1 || t.page > pages.count) return { id, status: 'not-found', reason: 'out-of-range' };
  const g = await pages.geometry(t.page - 1);
  if (!g) return { id, status: 'not-found', reason: 'out-of-range' };
  const shape = regionToFractions(t, g);
  if (!shape) return { id, status: 'not-found', reason: 'invalid' };
  const region = clipToPage(shape);
  if (!region.length) return { id, status: 'not-found', reason: 'out-of-range', page: t.page };
  return { id, status: 'found', page: t.page, pageEnd: t.page, region };
}
