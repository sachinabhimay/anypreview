import type { CitationTarget, QuoteTarget, RegionTarget } from '../types';
import { isFiniteNumber, isIndex, isObject, polygonBox, str } from './common';
import { cellsToFragment, CSV_FRAGMENT, fragmentToCells } from './csv-fragment';
export { CSV_FRAGMENT };

/**
 * Converters between citation targets and W3C Web Annotation selectors
 * (https://www.w3.org/TR/annotation-model/#selectors), for apps that store citations as annotations.
 *
 * | Target | Selector |
 * | --- | --- |
 * | `quote` | `TextQuoteSelector`; with a page hint, inside a PDF `FragmentSelector` (`page=2`), or a `RangeSelector` of two for a page range |
 * | `chars` | `TextPositionSelector` |
 * | `pages` | `FragmentSelector` `page=2` (RFC 3778), or a `RangeSelector` from one page to another |
 * | `region` | `FragmentSelector` `page=2` refined by a media fragment `xywh=percent:…` (fractions) or `xywh=pixel:…` (px); `page=2&viewrect=…` (pt and in) |
 * | `region` polygon | `FragmentSelector` `page=2` refined by an `SvgSelector` with a `<polygon>` (fractions: `viewBox="0 0 1 1"`; px: the picture's pixels); in pt and in, its bounding `viewrect` |
 * | `cells` on sheet 1 | `FragmentSelector` for CSV (RFC 7111): `cell=2,2-9,4`, `row=3-5`, `col=2` |
 *
 * A `chars` target's `quote` is left out (one selector says one thing); `fromW3C` reads a list
 * holding a `TextPositionSelector` and a `TextQuoteSelector` back as offsets with their quote.
 *
 * `cells` targets on other sheets, by defined name or with mixed kinds of area, and `slide`
 * targets have no selector. Selectors measure from the top left: a region measured from the
 * bottom left converts when it is in fractions, or when `pageHeight` gives the page's height in
 * the region's units (for PDF user space, the top of the CropBox). Otherwise `toW3C` returns
 * undefined.
 */

// Identifiers (W3C Web Annotation `conformsTo`), compared as strings and never fetched: they must stay http.
export const PDF_FRAGMENT = 'http://tools.ietf.org/rfc/rfc3778'; // NOSONAR typescript:S5332
export const MEDIA_FRAGMENT = 'http://www.w3.org/TR/media-frags/'; // NOSONAR typescript:S5332

export interface TextQuoteSelector { type: 'TextQuoteSelector'; exact: string; prefix?: string; suffix?: string; refinedBy?: W3CSelector }
export interface TextPositionSelector { type: 'TextPositionSelector'; start: number; end: number; refinedBy?: W3CSelector }
export interface FragmentSelector { type: 'FragmentSelector'; value: string; conformsTo?: string; refinedBy?: W3CSelector }
export interface RangeSelector { type: 'RangeSelector'; startSelector: W3CSelector; endSelector: W3CSelector; refinedBy?: W3CSelector }
export interface SvgSelector { type: 'SvgSelector'; value: string; refinedBy?: W3CSelector }
export type W3CSelector = TextQuoteSelector | TextPositionSelector | FragmentSelector | RangeSelector | SvgSelector;

export interface ToW3COptions {
  /**
   * The page's height in the region's units, for a region measured from the bottom left in pt, in
   * or px (y is turned into a distance from the top). For PDF user space, the top of the CropBox.
   */
  pageHeight?: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

const pageFragment = (page: number, refinedBy?: W3CSelector): FragmentSelector =>
  refinedBy ? { type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: `page=${page}`, refinedBy } : { type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: `page=${page}` };

/** A number without float noise (0.1 * 100 is 10, not 10.000000000000002). */
const num = (n: number) => String(Math.round(n * 1e4) / 1e4);

/** The selector for a target, or undefined when no selector can say it. */
export function toW3C(target: CitationTarget, options: ToW3COptions = {}): W3CSelector | undefined {
  switch (target.type) {
    case 'quote': {
      const q: TextQuoteSelector = { type: 'TextQuoteSelector', exact: target.quote };
      if (target.prefix) q.prefix = target.prefix;
      if (target.suffix) q.suffix = target.suffix;
      if (!isIndex(target.page) || target.page < 1) return q;
      if (isIndex(target.pageEnd) && target.pageEnd > target.page) return { type: 'RangeSelector', startSelector: pageFragment(target.page), endSelector: pageFragment(target.pageEnd), refinedBy: q };
      return pageFragment(target.page, q);
    }
    case 'chars':
      return { type: 'TextPositionSelector', start: target.start, end: target.end };
    case 'pages':
      if (target.to !== undefined && target.to > target.from) return { type: 'RangeSelector', startSelector: pageFragment(target.from), endSelector: pageFragment(target.to) };
      return pageFragment(target.from);
    case 'region':
      return regionSelector(target, options);
    case 'cells': {
      const value = cellsToFragment(target);
      return value ? { type: 'FragmentSelector', conformsTo: CSV_FRAGMENT, value } : undefined;
    }
    default:
      return undefined;
  }
}

/** The region's corners (a box's four, or the polygon's), measured from the top left. */
function topLeftPoints(t: RegionTarget, pageHeight: number | undefined): number[] | undefined {
  let pts: number[] | undefined;
  if (t.box !== undefined) {
    if (!Array.isArray(t.box) || t.box.length !== 4) return undefined;
    const [x, y, w, h] = t.box;
    pts = [x, y, x + w, y, x + w, y + h, x, y + h];
  } else if (Array.isArray(t.polygon) && t.polygon.length >= 6 && t.polygon.length % 2 === 0) pts = [...t.polygon];
  if (!pts || !pts.every(isFiniteNumber)) return undefined;
  if (t.origin !== 'bottom-left') return pts;
  const top = t.units === 'fraction' ? 1 : pageHeight;
  if (!isFiniteNumber(top) || !(top > 0)) return undefined;
  return pts.map((v, i) => (i % 2 ? top - v : v));
}

function svgPolygon(points: number[], fractions: boolean): SvgSelector {
  const list: string[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) list.push(`${num(points[i]!)},${num(points[i + 1]!)}`);
  const view = fractions ? ' viewBox="0 0 1 1" preserveAspectRatio="none"' : '';
  return { type: 'SvgSelector', value: `<svg xmlns="${SVG_NS}"${view}><polygon points="${list.join(' ')}"/></svg>` };
}

function regionSelector(t: RegionTarget, { pageHeight }: ToW3COptions): W3CSelector | undefined {
  if (!isIndex(t.page) || t.page < 1) return undefined;
  const pts = topLeftPoints(t, pageHeight);
  if (!pts) return undefined;
  // A polygon keeps its shape where SVG can say its units: fractions and pixels.
  if (t.box === undefined && (t.units === 'fraction' || t.units === 'px')) return pageFragment(t.page, svgPolygon(pts, t.units === 'fraction'));
  const [x, y, w, h] = polygonBox(pts);
  switch (t.units) {
    case 'fraction':
      return pageFragment(t.page, { type: 'FragmentSelector', conformsTo: MEDIA_FRAGMENT, value: `xywh=percent:${[x, y, w, h].map((n) => num(n * 100)).join(',')}` });
    case 'px':
      return pageFragment(t.page, { type: 'FragmentSelector', conformsTo: MEDIA_FRAGMENT, value: `xywh=pixel:${[x, y, w, h].map(num).join(',')}` });
    case 'pt':
    case 'in': {
      const k = t.units === 'in' ? 72 : 1;
      return { type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: `page=${t.page}&viewrect=${[x, y, w, h].map((n) => num(n * k)).join(',')}` };
    }
    default:
      return undefined;
  }
}

/** An attribute's value in a start tag (`name="…"` or `name='…'`), read without a regex. */
function attr(tag: string, name: string): string | undefined {
  const lower = tag.toLowerCase();
  for (let at = lower.indexOf(name); at >= 0; at = lower.indexOf(name, at + 1)) {
    const before = lower[at - 1];
    if (before !== undefined && !/\s/.test(before)) continue;
    let i = at + name.length;
    while (/\s/.test(lower[i] ?? '')) i++;
    if (lower[i] !== '=') continue;
    i++;
    while (/\s/.test(lower[i] ?? '')) i++;
    const quote = tag[i];
    if (quote !== '"' && quote !== "'") continue;
    const end = tag.indexOf(quote, i + 1);
    return end < 0 ? undefined : tag.slice(i + 1, end);
  }
  return undefined;
}

/** The first `<polygon>` of an SVG selector, in fractions (`viewBox="0 0 1 1"`) or pixels. */
function svgRegion(value: string): { polygon: number[]; units: 'fraction' | 'px' } | undefined {
  if (value.length > 100_000) return undefined;
  const svgAt = value.toLowerCase().indexOf('<svg');
  const polyAt = value.toLowerCase().indexOf('<polygon');
  if (svgAt < 0 || polyAt < 0) return undefined;
  const svgTag = value.slice(svgAt, value.indexOf('>', svgAt) + 1 || undefined);
  const polyTag = value.slice(polyAt, value.indexOf('>', polyAt) + 1 || undefined);
  const raw = attr(polyTag, 'points')?.trim();
  if (!raw) return undefined;
  const polygon = raw.split(/[\s,]+/).map(Number);
  if (polygon.length < 6 || polygon.length % 2 || !polygon.every(Number.isFinite)) return undefined;
  const view = attr(svgTag, 'viewbox')?.trim().split(/[\s,]+/).map(Number);
  return { polygon, units: view && view.join(' ') === '0 0 1 1' ? 'fraction' : 'px' };
}

// ---------------------------------------------------------------------------------------------

/** A PDF fragment's parameters (`page=2&viewrect=…`), or undefined when it isn't one. */
function pdfParams(s: Record<string, unknown>): { page?: number; viewrect?: number[] } | undefined {
  const value = str(s.value)?.replace(/^#/, '');
  if (!value || (s.conformsTo !== PDF_FRAGMENT && !/(^|&)(page|viewrect)=/.test(value))) return undefined;
  const params = new Map(value.split('&').map((kv) => kv.split('=') as [string, string | undefined]));
  const out: { page?: number; viewrect?: number[] } = {};
  const page = Number(params.get('page'));
  if (Number.isInteger(page) && page >= 1) out.page = page;
  const rect = params.get('viewrect')?.split(',').map(Number);
  if (rect && rect.length === 4 && rect.every(Number.isFinite)) out.viewrect = rect;
  return out.page !== undefined || out.viewrect ? out : undefined;
}

/** A media fragment's `xywh` as a region box and units, or undefined when it isn't one. */
function xywh(s: Record<string, unknown>): { box: [number, number, number, number]; units: 'fraction' | 'px' } | undefined {
  const m = /(?:^|&)xywh=(pixel:|percent:)?([^&]+)/.exec(str(s.value)?.replace(/^#/, '') ?? '');
  if (!m) return undefined;
  const n = m[2]!.split(',').map(Number);
  if (n.length !== 4 || !n.every((v) => Number.isFinite(v) && v >= 0)) return undefined;
  const percent = m[1] === 'percent:';
  const box = (percent ? n.map((v) => v / 100) : n) as [number, number, number, number];
  return { box, units: percent ? 'fraction' : 'px' };
}

function quoteFrom(s: Record<string, unknown>): QuoteTarget | undefined {
  const exact = str(s.exact);
  if (!exact) return undefined;
  const q: QuoteTarget = { type: 'quote', quote: exact };
  const prefix = str(s.prefix), suffix = str(s.suffix);
  if (prefix) q.prefix = prefix;
  if (suffix) q.suffix = suffix;
  return q;
}

/** A selector's page, when it is a PDF page fragment. */
const pageOf = (s: unknown) => (isObject(s) && s.type === 'FragmentSelector' ? pdfParams(s)?.page : undefined);

/**
 * The target for a selector, or undefined when it can't be shown. A list is read as alternatives
 * (as an annotation's `selector` array is): the first one that converts wins, except that a position
 * and a quote together become offsets with that quote.
 */
export function fromW3C(selector: unknown): CitationTarget | undefined {
  if (Array.isArray(selector)) {
    const position = selector.find((s) => isObject(s) && s.type === 'TextPositionSelector');
    const quote = selector.find((s) => isObject(s) && s.type === 'TextQuoteSelector');
    const chars = position && quote ? fromW3C(position) : undefined;
    const text = isObject(quote) ? str(quote.exact) : undefined;
    if (chars?.type === 'chars' && text) return { ...chars, quote: text };
    for (const s of selector) {
      const t = fromW3C(s);
      if (t) return t;
    }
    return undefined;
  }
  if (!isObject(selector)) return undefined;
  const refined = isObject(selector.refinedBy) ? selector.refinedBy : undefined;
  switch (selector.type) {
    case 'TextQuoteSelector':
      return quoteFrom(selector);
    case 'TextPositionSelector': {
      const { start, end } = selector;
      return isIndex(start) && isIndex(end) && end > start ? { type: 'chars', start, end } : undefined;
    }
    case 'FragmentSelector': {
      const value = str(selector.value);
      if (value && (selector.conformsTo === CSV_FRAGMENT || /^#?(row|col|cell)=/.test(value))) return fragmentToCells(value);
      const pdf = pdfParams(selector);
      const media = pdf ? undefined : xywh(selector);
      if (media) return { type: 'region', page: 1, ...media, origin: 'top-left' };
      if (!pdf) return undefined;
      const page = pdf.page ?? 1;
      if (pdf.viewrect) return { type: 'region', page, box: pdf.viewrect as [number, number, number, number], units: 'pt', origin: 'top-left' };
      if (refined) {
        const inner = fromW3C(refined);
        if (inner?.type === 'quote') return { ...inner, page };
        if (inner?.type === 'region') return { ...inner, page };
        if (inner) return inner;
      }
      return pdf.page !== undefined ? { type: 'pages', from: page } : undefined;
    }
    case 'SvgSelector': {
      const value = str(selector.value);
      const svg = value ? svgRegion(value) : undefined;
      return svg ? { type: 'region', page: 1, ...svg, origin: 'top-left' } : undefined;
    }
    case 'RangeSelector': {
      const a = selector.startSelector, b = selector.endSelector;
      if (isObject(a) && isObject(b) && a.type === 'TextPositionSelector' && b.type === 'TextPositionSelector') {
        const start = a.start, end = b.end;
        return isIndex(start) && isIndex(end) && end > start ? { type: 'chars', start, end } : undefined;
      }
      const from = pageOf(a), to = pageOf(b);
      if (from === undefined || to === undefined || to < from) return undefined;
      const inner = refined ? fromW3C(refined) : undefined;
      if (inner?.type === 'quote') return to > from ? { ...inner, page: from, pageEnd: to } : { ...inner, page: from };
      return to > from ? { type: 'pages', from, to } : { type: 'pages', from };
    }
    default:
      return undefined;
  }
}
