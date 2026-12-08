/** Which rows and columns a sheet shows, and how merged cells span them. */
import type { Sheet } from '@anypreview/core';

/** Excel's limits: rows and columns beyond these are never laid out. */
const MAX_ROWS = 1_048_576;

const MAX_COLS = 16_384;

export const HEADER_HEIGHT = 20;

export interface Layout {
  rows: number[];
  cols: number[];
  truncatedRows: boolean;
  truncatedCols: boolean;
  /** "r,c" of the top-left cell → spans in visible rows/cols. */
  spans: Map<string, { rowSpan: number; colSpan: number; r2: number; c2: number }>;
  covered: Set<string>;
}

/**
 * `reach`: a cell the reader went to (name box, Go To) beyond the used range; the grid then reaches
 * past it, so it can be drawn and scrolled to.
 */
export function computeLayout(sheet: Sheet, reach?: { row: number; col: number }): Layout {
  // Show the used range plus some empty grid, like Excel does.
  const wantCols = Math.min(MAX_COLS, Math.max(sheet.colCount + 3, 12, (reach?.col ?? 0) + 4));
  const allCols: number[] = [];
  for (let c = 0; c < wantCols; c++) if (!sheet.cols.get(c)?.hidden) allCols.push(c);
  const wantRows = Math.min(MAX_ROWS, Math.max(sheet.rowCount + 10, 40, (reach?.row ?? 0) + 11));
  const rows: number[] = [];
  for (let r = 0; r < wantRows; r++) if (!sheet.rows.get(r)?.hidden) rows.push(r);

  const spans: Layout['spans'] = new Map();
  const covered = new Set<string>();
  // First index in a sorted list at or after `v` (layouts can have a million rows).
  const lowerBound = (list: number[], v: number) => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]! < v) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const between = (list: number[], a: number, b: number) => {
    const out: number[] = [];
    for (let i = lowerBound(list, a); i < list.length && list[i]! <= b; i++) out.push(list[i]!);
    return out;
  };
  for (const m of sheet.merges) {
    // Span counts only visible rows/columns; anchor at the first visible cell of the range.
    const vr = between(rows, m.r1, m.r2);
    const vc = between(allCols, m.c1, m.c2);
    if (!vr.length || !vc.length) continue;
    const anchor = `${vr[0]},${vc[0]}`;
    spans.set(anchor, { rowSpan: vr.length, colSpan: vc.length, r2: m.r2, c2: m.c2 });
    for (const r of vr) for (const c of vc) if (`${r},${c}` !== anchor) covered.add(`${r},${c}`);
  }
  return {
    rows,
    cols: allCols,
    truncatedRows: rows.length < sheet.rowCount - [...sheet.rows.values()].filter((r) => r.hidden).length,
    truncatedCols: sheet.colCount > MAX_COLS,
    spans,
    covered,
  };
}
