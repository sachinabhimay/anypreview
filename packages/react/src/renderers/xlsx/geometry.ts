/** Where a sheet's rows and columns are: their sizes (with the viewer's own), edges and frozen offsets, in CSS px at 100%. */
import type { Sheet } from '@anypreview/core';
import type { SizeOverrides } from './grid-types';
import { HEADER_HEIGHT, type Layout } from './layout';

export interface GridGeometry {
  colWidth: (c: number) => number;
  rowHeight: (r: number) => number;
  rowHeaderWidth: number;
  /** Width of the whole grid, row headers included. */
  totalWidth: number;
  /** Top of each visible row (by its place in the layout) from the top of the grid; one more entry than rows. */
  rowTops: Float64Array;
  /** Left of each visible column from the first column's left edge; one more entry than columns. */
  colLefts: Float64Array;
  /** Visible frozen columns. */
  frozenCols: number;
  /** Sticky offsets of the frozen rows and columns, by sheet index. */
  stickyTop: Map<number, number>;
  stickyLeft: Map<number, number>;
  lastFrozenRow: number | undefined;
  lastFrozenCol: number | undefined;
}

export function gridGeometry(sheet: Sheet, layout: Layout, sizes: SizeOverrides | undefined): GridGeometry {
  const colWidth = (c: number) => sizes?.cols[c] ?? sheet.cols.get(c)?.width ?? sheet.defaultColWidth;
  const rowHeight = (r: number) => sizes?.rows[r] ?? sheet.rows.get(r)?.height ?? sheet.defaultRowHeight;
  const { rows, cols } = layout;
  const rowHeaderWidth = Math.max(36, String((rows[rows.length - 1] ?? 0) + 1).length * 8 + 14);

  const rowTops = new Float64Array(rows.length + 1);
  rowTops[0] = HEADER_HEIGHT;
  rows.forEach((r, i) => (rowTops[i + 1] = rowTops[i]! + rowHeight(r)));
  const colLefts = new Float64Array(cols.length + 1);
  cols.forEach((c, i) => (colLefts[i + 1] = colLefts[i]! + colWidth(c)));

  const stickyTop = new Map<number, number>();
  for (let i = 0; i < rows.length && rows[i]! < sheet.frozenRows; i++) stickyTop.set(rows[i]!, rowTops[i]!);
  const stickyLeft = new Map<number, number>();
  for (let i = 0; i < cols.length && cols[i]! < sheet.frozenCols; i++) stickyLeft.set(cols[i]!, rowHeaderWidth + colLefts[i]!);

  return {
    colWidth,
    rowHeight,
    rowHeaderWidth,
    totalWidth: rowHeaderWidth + colLefts[cols.length]!,
    rowTops,
    colLefts,
    frozenCols: stickyLeft.size,
    stickyTop,
    stickyLeft,
    lastFrozenRow: [...stickyTop.keys()].pop(),
    lastFrozenCol: [...stickyLeft.keys()].pop(),
  };
}
