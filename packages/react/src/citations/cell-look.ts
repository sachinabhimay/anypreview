/**
 * How a cited cell is drawn (C3, CIT-14, CIT-15): a tint over the cell and a line on each edge of
 * the cited range, as inset box shadows, so the grid's own borders, fills, selection frame and
 * overflowing text are left alone. Each grid marks its cells while rendering them, so rows and
 * columns that mount later (windowing) are drawn the same way. Bundled with the grid renderers.
 */
import type { CellShape, CitationCells } from './hosts';
import type { CitationCellRange, CitationResult } from './types';

const SHOWN = new Set(['found', 'approximate', 'ambiguous']);

/** The workbook index of the sheet shown as `page` (1-based, hidden sheets not counted). */
export function sheetOfPage(sheets: CitationCells['sheets'], page: number | undefined): number | undefined {
  return page ? sheets.flatMap((s, i) => (s.hidden ? [] : [i]))[page - 1] : undefined;
}

/** The cells to draw for the shown cell citations; `prev` when nothing changed (so the grid does not draw again). */
export function cellShapes(prev: readonly CellShape[], sheets: CitationCells['sheets'], results: readonly CitationResult[], active: string | undefined): readonly CellShape[] {
  const next: CellShape[] = [];
  for (const r of results) {
    if (!SHOWN.has(r.status)) continue;
    // A name over several sheets (C3D) draws its part on each.
    for (const part of r.sheets ?? [{ page: r.page, cells: r.cells }]) {
      const sheet = sheetOfPage(sheets, part.page);
      if (part.cells?.length && sheet !== undefined) next.push({ id: r.id, sheet, ranges: part.cells, active: r.id === active });
    }
  }
  return JSON.stringify(next) === JSON.stringify(prev) ? prev : next;
}

/** A cited range that crosses a row. */
export interface RowCitation {
  id: string;
  active: boolean;
  range: CitationCellRange;
}

/** The ranges of `shapes` on `sheet` that cross rows `r1`…`r2`. */
export function citationsInRows(shapes: readonly CellShape[], sheet: number, r1: number, r2 = r1): RowCitation[] {
  const out: RowCitation[] = [];
  for (const s of shapes) {
    if (s.sheet !== sheet) continue;
    for (const range of s.ranges) if (range.r1 <= r2 && range.r2 >= r1) out.push({ id: s.id, active: s.active, range });
  }
  return out;
}

export interface CellCitationLook {
  /** Ids of the citations on this cell, each URI-encoded, separated by spaces. */
  ids: string;
  active: boolean;
  className: string;
  boxShadow: string;
}

const LINE = ['rgba(36, 104, 230, 0.85)', 'rgb(20, 84, 210)'];
const WIDTH = [2, 3];
const TINT = ['rgba(56, 132, 255, 0.16)', 'rgba(56, 132, 255, 0.3)'];

/**
 * The look of the cell spanning `cell` (a merged cell spans several rows and columns), or undefined
 * when no citation covers it. `hiddenRow` / `hiddenCol` tell which rows and columns are not drawn, so
 * an edge is drawn on the first drawn row or column of a range. In right-to-left sheets the first
 * column is on the right.
 */
export function cellCitation(
  cites: readonly RowCitation[],
  cell: CitationCellRange,
  opts: { hiddenRow?: (r: number) => boolean; hiddenCol?: (c: number) => boolean; rtl?: boolean } = {},
): CellCitationLook | undefined {
  const hidden = (from: number, to: number, test?: (i: number) => boolean) => {
    if (from > to) return true;
    if (!test) return false;
    for (let i = to; i >= from; i--) if (!test(i)) return false;
    return true;
  };
  const ids: string[] = [];
  const edges: string[] = [];
  let active = false;
  for (const { id, active: on, range } of cites) {
    if (range.r1 > cell.r1 || range.r2 < cell.r2 || range.c1 > cell.c1 || range.c2 < cell.c2) continue;
    const k = on ? 1 : 0;
    active ||= on;
    const enc = encodeURIComponent(id);
    if (!ids.includes(enc)) ids.push(enc);
    const w = WIDTH[k]!;
    const line = LINE[k]!;
    const start = opts.rtl ? -w : w;
    if (hidden(range.r1, cell.r1 - 1, opts.hiddenRow)) edges.push(`inset 0 ${w}px 0 0 ${line}`);
    if (hidden(cell.r2 + 1, range.r2, opts.hiddenRow)) edges.push(`inset 0 -${w}px 0 0 ${line}`);
    if (hidden(range.c1, cell.c1 - 1, opts.hiddenCol)) edges.push(`inset ${start}px 0 0 0 ${line}`);
    if (hidden(cell.c2 + 1, range.c2, opts.hiddenCol)) edges.push(`inset ${-start}px 0 0 0 ${line}`);
  }
  if (!ids.length) return undefined;
  // Edges above the tint; a large inset spread fills the cell.
  edges.push(`inset 0 0 0 100vmax ${TINT[active ? 1 : 0]}`);
  return { ids: ids.join(' '), active, className: active ? 'dp-citation-cell dp-citation-cell--active' : 'dp-citation-cell', boxShadow: edges.join(', ') };
}

/** The box (client px) around the drawn cells of citation `id` under `root`, if any are drawn. */
export function citedCellsRect(root: Element | null | undefined, id: string): DOMRect | undefined {
  if (!root) return undefined;
  const enc = encodeURIComponent(id);
  let box: { l: number; t: number; r: number; b: number } | undefined;
  for (const el of root.querySelectorAll<HTMLElement>('[data-citation-cells]')) {
    if (!(el.dataset.citationCells ?? '').split(' ').includes(enc)) continue;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    box = box ? { l: Math.min(box.l, r.left), t: Math.min(box.t, r.top), r: Math.max(box.r, r.right), b: Math.max(box.b, r.bottom) } : { l: r.left, t: r.top, r: r.right, b: r.bottom };
  }
  return box && new DOMRect(box.l, box.t, box.r - box.l, box.b - box.t);
}
