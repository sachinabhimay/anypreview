/**
 * The overlay layer for region and page citations (CIT-14): one SVG per drawn page, inside the
 * page's element, in fractions of the page (`viewBox="0 0 1 1"`). Being inside the page, it
 * follows zoom and scrolling without being placed again.
 */
import { turnPoints } from './region';
import type { RegionPages } from './region';
import type { Citation, CitationResult } from './types';

export const REGION_LAYER = 'dp-citation-regions';
const SVG = 'http://www.w3.org/2000/svg';

export interface RegionShape {
  id: string;
  /** 0-based page. */
  page: number;
  /** Flat fractions of the page as shown (before the viewer's rotation). */
  points: number[];
  /** `region`: a cited box or polygon; `page`: an outline of a cited page. */
  kind: 'region' | 'page';
  active: boolean;
}

/** Each viewer's layers, and the drawn shapes of each citation. */
const layers = new Map<string, Set<SVGSVGElement>>();
const drawn = new Map<string, Map<string, SVGElement[]>>();

function layerOf(el: HTMLElement, viewer: string): SVGSVGElement {
  for (const child of el.children) if (child instanceof SVGSVGElement && child.classList.contains(REGION_LAYER) && child.dataset.viewer === viewer) return child;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', REGION_LAYER);
  svg.setAttribute('viewBox', '0 0 1 1');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.dataset.viewer = viewer;
  el.appendChild(svg);
  return svg;
}

/**
 * Fill, stroke and stroke width of each kind of shape: inactive, then active. Every stroke is 3:1
 * or more against a white page (WCAG 1.4.11; pages stay white in the dark theme), C1C.
 */
type Look = [fill: string, stroke: string, width: string];
const LOOK: Record<RegionShape['kind'], [Look, Look]> = {
  region: [
    ['rgba(56,132,255,0.16)', 'rgba(36,104,230,0.85)', '1.5'],
    ['rgba(56,132,255,0.3)', 'rgb(20,84,210)', '3'],
  ],
  page: [
    ['none', 'rgba(36,104,230,0.85)', '2'],
    ['none', 'rgb(20,84,210)', '4'],
  ],
};

const fmt = (n: number) => String(Math.round(n * 1e6) / 1e6);

/** Draw a viewer's region and page citations; pages not drawn are skipped (drawn again when they mount). */
export function paintRegions(viewer: string, pages: RegionPages, shapes: RegionShape[], rotation: number) {
  const byPage = new Map<number, RegionShape[]>();
  for (const s of shapes) {
    const list = byPage.get(s.page) ?? [];
    list.push(s);
    byPage.set(s.page, list);
  }
  const used = new Set<SVGSVGElement>();
  const ids = new Map<string, SVGElement[]>();
  for (const [page, list] of byPage) {
    const el = pages.element(page);
    if (!el) continue;
    const svg = layerOf(el, viewer);
    used.add(svg);
    // Only the part of the element that is the page (C2B), else all of it (the stylesheet's 100%).
    // In percent of the element, so the layer follows zoom without being placed again.
    const area = pages.area?.(page, el);
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const ok = area && area.width > 0 && area.height > 0 && w > 0 && h > 0;
    svg.style.width = ok ? `${fmt((area.width / w) * 100)}%` : '';
    svg.style.height = ok ? `${fmt((area.height / h) * 100)}%` : '';
    // Page outlines first, then inactive regions, the active one on top.
    list.sort((a, b) => Number(a.kind === 'region') - Number(b.kind === 'region') || Number(a.active) - Number(b.active));
    const frag = document.createDocumentFragment();
    for (const s of list) {
      const poly = document.createElementNS(SVG, 'polygon');
      poly.setAttribute('points', turnPoints(s.points, rotation).map(fmt).join(' '));
      poly.setAttribute('class', `dp-citation-${s.kind}${s.active ? ` dp-citation-${s.kind}--active` : ''}`);
      poly.setAttribute('vector-effect', 'non-scaling-stroke');
      // The look, as presentation attributes: any CSS rule for these classes overrides them.
      const [fill, stroke, width] = LOOK[s.kind][s.active ? 1 : 0];
      poly.setAttribute('fill', fill);
      poly.setAttribute('stroke', stroke);
      poly.setAttribute('stroke-width', width);
      poly.setAttribute('data-citation', s.id);
      frag.appendChild(poly);
      const mine = ids.get(s.id) ?? [];
      mine.push(poly);
      ids.set(s.id, mine);
    }
    svg.replaceChildren(frag);
  }
  for (const old of layers.get(viewer) ?? []) if (!used.has(old)) old.remove();
  layers.set(viewer, used);
  drawn.set(viewer, ids);
}

/** A whole page, for outlining the pages of `pages` citations. */
const WHOLE_PAGE = [0, 0, 1, 0, 1, 1, 0, 1];
const SHOWN = new Set(['found', 'approximate', 'ambiguous']);

/** Draw a viewer's found region citations and the pages of its `pages` citations. */
export function paintCitationShapes(viewer: string, pages: RegionPages, list: Citation[], results: CitationResult[], active: string | undefined, rotation: number) {
  const shapes: RegionShape[] = [];
  list.forEach((c, i) => {
    const r = results[i];
    if (!r || !SHOWN.has(r.status) || !r.page) return;
    const isActive = r.id === active;
    if (r.region) shapes.push({ id: r.id, page: r.page - 1, points: r.region, kind: 'region', active: isActive });
    else if (c.target.type === 'pages' || c.target.type === 'slide')
      for (let p = r.page; p <= (r.pageEnd ?? r.page) && p <= pages.count; p++) shapes.push({ id: r.id, page: p - 1, points: WHOLE_PAGE, kind: 'page', active: isActive });
  });
  paintRegions(viewer, pages, shapes, rotation);
}

export function clearRegions(viewer: string) {
  for (const svg of layers.get(viewer) ?? []) svg.remove();
  layers.delete(viewer);
  drawn.delete(viewer);
}

/** The drawn shapes of a citation (connected to the document), if any. */
export function regionShapes(viewer: string, id: string): SVGElement[] {
  return (drawn.get(viewer)?.get(id) ?? []).filter((e) => e.isConnected);
}

/**
 * A drawn shape's box in client px, from its geometry (Firefox counts the non-scaling stroke in
 * `getBoundingClientRect`, scaled by the page, so that box is far too big).
 */
export function shapeRect(shape: SVGElement): DOMRect {
  const svg = (shape as SVGGraphicsElement).ownerSVGElement;
  const g = shape as SVGGraphicsElement;
  if (!svg || typeof g.getBBox !== 'function') return shape.getBoundingClientRect();
  const box = svg.getBoundingClientRect();
  const b = g.getBBox();
  return new DOMRect(box.left + b.x * box.width, box.top + b.y * box.height, b.width * box.width, b.height * box.height);
}

/** Scroll the scroller so the citation's first shape is in view. False when it is not drawn. */
export function revealRegion(viewer: string, id: string, scroller: Element, within?: Element | null): boolean {
  // Only a shape on the page as it is shown now: one drawn before the view changed (a slideshow
  // opened over the slide list) may still be in the page, behind it (C3G).
  const shape = regionShapes(viewer, id).find((e) => !within || within.contains(e));
  if (!shape) return false;
  const r = shapeRect(shape);
  const s = scroller.getBoundingClientRect();
  const margin = 40;
  if (r.top < s.top + margin || r.bottom > s.bottom - margin) scroller.scrollTop += r.height > s.height - 2 * margin ? r.top - s.top - margin : r.top - s.top - (s.height - r.height) / 3;
  if (r.left < s.left + 20 || r.right > s.right - 20) scroller.scrollLeft += r.width > s.width - 40 ? r.left - s.left - 20 : r.left - s.left - (s.width - r.width) / 3;
  return true;
}

/** Is the point (client coordinates) inside one of the citation's drawn shapes? */
export function regionHit(viewer: string, id: string, x: number, y: number): boolean {
  for (const shape of regionShapes(viewer, id)) {
    // Page outlines are not targets: a click anywhere on the page would hit them.
    if (!shape.classList.contains('dp-citation-region')) continue;
    const svg = shape.ownerSVGElement;
    if (!svg) continue;
    const box = svg.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    const u = (x - box.left) / box.width;
    const v = (y - box.top) / box.height;
    const pts = (shape.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number);
    if (inside(pts, u, v)) return true;
  }
  return false;
}

/** Even-odd point-in-polygon test. */
function inside(p: number[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const xi = p[i]!;
    const yi = p[i + 1]!;
    const xj = p[j]!;
    const yj = p[j + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
