/**
 * Where a PDF page's text lines start, from pdf.js's text items (C5C): how far down the page each
 * line's top is, without drawing the page. Citations use it to order text on pages that are not
 * drawn against regions on them. Loaded on demand (only viewers with citations ask for it).
 *
 * Kept compact: one entry per line (a run of items whose tops agree), not per item and not full
 * boxes. Each entry is two numbers in one `Uint32Array`: the offset in the page's search text
 * (`pageSearchText`) where the line starts, and its top in 1/65535 of the page.
 */
import type { TextContent, TextItem } from "pdfjs-dist/types/src/display/api";

/** pdf.js's text layer places a span this far above the baseline, in font heights, when the font gives no ascent. */
const ASCENT = 0.8;
/** Items whose tops differ by less than this (fraction of the page) are on one line. */
const SAME_LINE = 0.004;
const SCALE = 65535;

/**
 * Line starts of a page's text: `[offset, top, offset, top, …]`, offsets ascending. `view` is the
 * page's box in user space `[x0, y0, x1, y1]`; `rotate` its /Rotate. Tops are fractions of the page
 * as laid out (after /Rotate, before the viewer's rotation), the frame regions are resolved in.
 */
export function lineTops(
  content: TextContent,
  view: readonly number[],
  rotate: number,
): Uint32Array {
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = view;
  const w = x1 - x0;
  const h = y1 - y0;
  const out: number[] = [];
  if (!(w > 0) || !(h > 0)) return new Uint32Array(0);
  let offset = 0;
  let last = -1;
  for (const it of content.items) {
    if (!("str" in it)) continue;
    const item = it as TextItem;
    const at = offset;
    offset += item.str.length + (item.hasEOL ? 1 : 0);
    if (!item.str.trim()) continue;
    const top = itemTop(
      item,
      content.styles[item.fontName],
      x0,
      y1,
      w,
      h,
      rotate,
    );
    if (top === undefined) continue;
    if (last >= 0 && Math.abs(top - last) < SAME_LINE) {
      // Same line: its top is the highest item's.
      if (top < last) out[out.length - 1] = Math.round((last = top) * SCALE);
      continue;
    }
    out.push(at, Math.round(top * SCALE));
    last = top;
  }
  return Uint32Array.from(out);
}

/** The top of an item's box as the text layer draws it, as a fraction of the page (clamped to 0–1). */
function itemTop(
  item: TextItem,
  style: { ascent?: number; descent?: number } | undefined,
  x0: number,
  y1: number,
  w: number,
  h: number,
  rotate: number,
): number | undefined {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = item.transform as number[];
  const along = Math.hypot(a, b);
  const height = Math.hypot(c, d);
  if (!(height > 0)) return undefined;
  const ascent = style?.ascent || (style?.descent ? 1 + style.descent : ASCENT);
  // The box's corners in user space: baseline origin, up by the ascent, down by the rest, along by the width.
  const ux = c * ascent;
  const uy = d * ascent;
  const dx = -c * (1 - ascent);
  const dy = -d * (1 - ascent);
  const wx = along > 0 ? (a / along) * item.width : 0;
  const wy = along > 0 ? (b / along) * item.width : 0;
  let top = Infinity;
  for (const [x, y] of [
    [e + ux, f + uy],
    [e + ux + wx, f + uy + wy],
    [e + dx, f + dy],
    [e + dx + wx, f + dy + wy],
  ] as const) {
    const t = turned((x - x0) / w, (y1 - y) / h, rotate);
    if (t < top) top = t;
  }
  return Number.isFinite(top) ? Math.min(1, Math.max(0, top)) : undefined;
}

/** How far down the page a point (fractions, top-left origin, before /Rotate) is once the page is turned clockwise by `rotate`. */
function turned(x: number, y: number, rotate: number): number {
  const q = (((Math.round(rotate / 90) % 4) + 4) % 4) as 0 | 1 | 2 | 3;
  return [y, x, 1 - y, 1 - x][q]!;
}

/** The top (0–1) of the line holding `offset` in the page's text, or undefined when the page has no lines. */
export function topAt(tops: Uint32Array, offset: number): number | undefined {
  const n = tops.length >> 1;
  if (!n) return undefined;
  // Last line starting at or before `offset` (the first when it comes before them all).
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tops[mid * 2]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return tops[lo * 2 + 1]! / SCALE;
}
