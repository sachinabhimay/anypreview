/**
 * Where text sits on a laid-out Word page without drawing it (C5C): long documents draw only the
 * pages near the view, and citations order text on the others against regions by how far down the
 * page it starts. Read from the page model and the measured heights: each placed piece's place in
 * its column, then the paragraph line (from the measured line cuts) or table row the text is on.
 * Loaded on demand (only viewers with citations ask for it); each page is worked out once.
 */
import type { DocxDocument, DocxTextMap } from "@anypreview/core";
import type { Measurements, PageItem, PageModel } from "./paginate";
import type { EdgeOffset } from "./flow";
import { itemSpan } from "./flow";

/** One placed piece of a block, or a footnote, on a page: its text in the flow and its place (px from the page's top). */
interface Piece {
  start: number;
  end: number;
  y: number;
  h: number;
  item?: PageItem;
}

export interface DocxLayout {
  doc: DocxDocument;
  pages: PageModel[];
  m: Measurements;
  map: DocxTextMap;
  edge: EdgeOffset;
}

const cache = new WeakMap<PageModel[], Map<number, Piece[]>>();

function rowHeights(m: Measurements, item: PageItem): number[] {
  return m.rows.get(`${item.section}:${item.block}`) ?? [];
}

/** Header rows drawn again at the top of a table piece, before its own rows. */
function headerRows(l: DocxLayout, item: PageItem): number[] {
  if (!item.repeatHeader) return [];
  const block = l.doc.sections[item.section]?.blocks[item.block];
  return block?.type === "table"
    ? block.rows.flatMap((r, i) => (r.header && i < item.rows![0] ? [i] : []))
    : [];
}

function itemHeight(l: DocxLayout, item: PageItem): number {
  if (item.rows) {
    const h = rowHeights(l.m, item);
    let sum = 0;
    for (const i of headerRows(l, item)) sum += h[i] ?? 0;
    for (let i = item.rows[0]; i < item.rows[1]; i++) sum += h[i] ?? 0;
    return sum;
  }
  if (item.clip) return item.clip[1] - item.clip[0];
  return l.m.blocks[item.section]?.[item.block] ?? 0;
}

/** The pieces of a page, top to bottom within each column. */
function pieces(l: DocxLayout, page: number): Piece[] {
  let byPage = cache.get(l.pages);
  if (!byPage) cache.set(l.pages, (byPage = new Map()));
  const known = byPage.get(page);
  if (known) return known;
  const model = l.pages[page]!;
  const out: Piece[] = [];
  let regionTop = 0;
  for (const region of model.regions) {
    for (const column of region.columns) {
      let y = regionTop;
      for (const item of column) {
        const h = itemHeight(l, item);
        const span = itemSpan(l.map, item, l.edge);
        if (span) out.push({ start: span.start, end: span.end, y, h, item });
        y += h;
      }
    }
    regionTop += Math.max(0, ...region.heights);
  }
  // Footnotes sit at the bottom of the page's content, above the bottom margin (the separator above them).
  const s = l.doc.sections[model.section]?.page;
  if (s && model.footnotes.length) {
    const heights = model.footnotes.map((label) => l.m.notes.get(label) ?? 0);
    let y =
      s.height -
      s.marginTop -
      s.marginBottom -
      heights.reduce((a, b) => a + b, 0);
    model.footnotes.forEach((label, i) => {
      const span = l.map.footnotes.get(label);
      if (span && span.end > span.start)
        out.push({ start: span.start, end: span.end, y, h: heights[i]! });
      y += heights[i]!;
    });
  }
  byPage.set(page, out);
  return out;
}

/** Where in a piece (px from its top) the text at `offset` starts: its table row, or its paragraph line. */
function inPiece(l: DocxLayout, p: Piece, offset: number): number {
  const item = p.item;
  if (!item) return 0;
  const block = l.map.blocks[item.section]?.[item.block];
  if (!block) return 0;
  if (item.rows && block.rows) {
    const h = rowHeights(l.m, item);
    let y = 0;
    for (const i of headerRows(l, item)) y += h[i] ?? 0;
    for (let i = item.rows[0]; i < item.rows[1]; i++) {
      const row = block.rows[i];
      if (row && offset < row.end) break;
      y += h[i] ?? 0;
    }
    return Math.min(y, p.h);
  }
  const length = block.end - block.start;
  const cuts = l.m.cuts.get(`${item.section}:${item.block}`) ?? [];
  if (!length || !cuts.length) return 0;
  // Characters spread over the paragraph's lines about evenly: the line it is on, then that line's top.
  const line = Math.min(
    cuts.length,
    Math.floor(((offset - block.start) / length) * (cuts.length + 1)),
  );
  const top = line ? cuts[line - 1]! : 0;
  const from = item.clip?.[0] ?? 0;
  return Math.min(Math.max(0, top - from), p.h);
}

/**
 * How far down page `page` (0-based) the text at flow `offset` starts: 0 (top) to 1 (bottom) of
 * the page. Undefined when the page does not show that text (endnotes, text not placed).
 */
export function pageTop(
  l: DocxLayout,
  page: number,
  offset: number,
): number | undefined {
  const model = l.pages[page];
  const s = model && l.doc.sections[model.section]?.page;
  if (!model || !s || !(s.height > 0)) return undefined;
  const p = pieces(l, page).find((q) => offset >= q.start && offset < q.end);
  if (!p) return undefined;
  const y = s.marginTop + p.y + inPiece(l, p, offset);
  return Math.min(1, Math.max(0, y / s.height));
}
