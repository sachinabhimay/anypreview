/**
 * Status-bar figures for a selection (Excel's Average, Count, Numerical Count, Min, Max and Sum).
 * Computed over the packed cells only: a whole-column selection visits the cells the sheet has,
 * not a million empty rows.
 */
import { CELL_TYPES, cellIndex, type CellStore } from './cells';
import type { Cell, MergeRange } from './types';

export interface SelectionStats {
  /** Cells that hold something: numbers, dates, text, booleans, errors (Excel's Count). */
  count: number;
  /** Cells that hold numbers or dates (Excel's Numerical Count). Text and booleans are not numbers. */
  numericCount: number;
  sum: number;
  /** Undefined when no cell holds a number. */
  average?: number;
  min?: number;
  max?: number;
  /** Some cell holds an error value. Excel then shows only Count. */
  hasError: boolean;
  /** Style of the first numeric cell; Sum, Average, Min and Max are shown in its number format. */
  style?: number;
}

/** Optional edit layer: the shown cell at a position, and positions of cells the store lacks. */
export interface StatsView {
  cell: (row: number, col: number) => Cell | undefined;
  /** Cells added by edits (positions not in the store). Only those inside the ranges count. */
  extra?: Iterable<readonly [number, number]>;
}

const NUMBER = CELL_TYPES.indexOf('number');
const DATE = CELL_TYPES.indexOf('date');
const STRING = CELL_TYPES.indexOf('string');
const ERROR = CELL_TYPES.indexOf('error');

/** First index in a[lo..hi) whose value is ≥ v. */
function lowerBound(a: Uint32Array, v: number, lo: number, hi: number): number {
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (a[mid]! < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Visit the store index of every cell inside `range`, row by row. */
export function forEachCellIn(store: CellStore, range: MergeRange, visit: (index: number, row: number, col: number) => void): void {
  const nRows = store.rows.length;
  for (let ri = lowerBound(store.rows, range.r1, 0, nRows); ri < nRows; ri++) {
    const row = store.rows[ri]!;
    if (row > range.r2) break;
    const end = store.rowStart[ri + 1]!;
    for (let i = lowerBound(store.cols, range.c1, store.rowStart[ri]!, end); i < end; i++) {
      const col = store.cols[i]!;
      if (col > range.c2) break;
      visit(i, row, col);
    }
  }
}

/**
 * Figures for the cells in `ranges`. Overlapping ranges count their shared cells once per range, as
 * Excel's status bar does. With a `view`, cells are read through it (edits, recomputed formulas).
 */
export function selectionStats(store: CellStore, ranges: readonly MergeRange[], view?: StatsView): SelectionStats {
  const stats: SelectionStats = { count: 0, numericCount: 0, sum: 0, hasError: false };
  let min = Infinity;
  let max = -Infinity;
  const addNumber = (n: number, style: number) => {
    stats.numericCount++;
    stats.sum += n;
    if (n < min) min = n;
    if (n > max) max = n;
    if (stats.style === undefined) stats.style = style;
  };
  const addCell = (cell: Cell | undefined) => {
    if (!cell) return;
    if (cell.type === 'string' && cell.text === '' && cell.formula === undefined) return;
    stats.count++;
    if (cell.type === 'error') stats.hasError = true;
    else if ((cell.type === 'number' || cell.type === 'date') && typeof cell.value === 'number') addNumber(cell.value, cell.style);
  };
  for (const range of ranges) {
    if (view) {
      forEachCellIn(store, range, (_i, r, c) => addCell(view.cell(r, c)));
      if (view.extra) {
        for (const [r, c] of view.extra) {
          if (r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2 && cellIndex(store, r, c) < 0) addCell(view.cell(r, c));
        }
      }
      continue;
    }
    // Straight from the typed arrays: no Cell objects on the hot path.
    forEachCellIn(store, range, (i) => {
      const type = store.type[i]!;
      if (type === STRING && store.text[i] === '' && store.formula?.[i] === undefined) return;
      stats.count++;
      if (type === ERROR) stats.hasError = true;
      else if (type === NUMBER || type === DATE) addNumber(store.num[i]!, store.style[i]!);
    });
  }
  if (stats.numericCount) {
    stats.average = stats.sum / stats.numericCount;
    stats.min = min;
    stats.max = max;
  }
  return stats;
}
