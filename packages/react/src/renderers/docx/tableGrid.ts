/**
 * Which cells a piece of a Word table draws, and where. Pure (no DOM), so it can be tested on its own.
 *
 * A table split across pages draws some of its rows on each page. A vertically merged cell that
 * spans the page break is drawn on both: its own row's piece holds the content, and the piece on
 * the next page continues the merge (empty, with the same shading and borders), as Word does. That
 * keeps every other cell of the continued rows in its own column.
 */
import type { Table as WordTable } from '@anypreview/core';

type TableCell = WordTable['rows'][number]['cells'][number];
type Table = { rows: Array<{ cells: TableCell[] }> };

/** One cell as drawn in a table piece. */
export interface DrawnCell {
  cell: TableCell;
  /** Grid column of the cell's left edge. */
  col: number;
  /** Rows of this piece the cell spans (from its first drawn row). */
  rowSpan: number;
  /** The cell starts on an earlier row that this piece doesn't draw: draw it empty. */
  continued: boolean;
}

interface Owner {
  cell: TableCell;
  row: number;
  col: number;
}

/** The cell covering each grid position, row by row (as an HTML table lays out rowspan and colspan). */
export function tableGrid(table: Table): Array<Array<Owner | undefined>> {
  const grid: Array<Array<Owner | undefined>> = table.rows.map(() => []);
  table.rows.forEach((row, r) => {
    let col = 0;
    for (const cell of row.cells) {
      while (grid[r]![col]) col++;
      const owner: Owner = { cell, row: r, col };
      const span = Math.max(1, cell.rowSpan);
      for (let dr = 0; dr < span && r + dr < table.rows.length; dr++)
        for (let dc = 0; dc < Math.max(1, cell.colSpan); dc++) grid[r + dr]![col + dc] = owner;
      col += Math.max(1, cell.colSpan);
    }
  });
  return grid;
}

/**
 * The cells to draw for the given rows, in drawing order (`rows` are table row indexes, e.g.
 * repeated header rows followed by this page's rows). A merged cell is cut where the run of drawn
 * rows it covers ends, and drawn again (continued) where it reappears.
 */
export function tablePiece(table: Table, rows: number[], grid = tableGrid(table)): DrawnCell[][] {
  return rows.map((r, p) => {
    const out: DrawnCell[] = [];
    const line = grid[r] ?? [];
    for (let c = 0; c < line.length; c++) {
      const o = line[c];
      // Gaps, and the inside of a horizontal merge.
      if (!o || o.col !== c) continue;
      // Already drawn from a row above in this piece.
      if (p > 0 && grid[rows[p - 1]!]?.[c] === o) continue;
      let span = 1;
      while (p + span < rows.length && grid[rows[p + span]!]?.[c] === o) span++;
      out.push({ cell: o.cell, col: c, rowSpan: span, continued: o.row !== r });
    }
    return out;
  });
}
