/**
 * A sheet's cells in columns of typed arrays, ordered by row then column. Compared with a Map of
 * Maps of cell objects this holds a 100,000-row sheet in a fraction of the memory, and copies from
 * the parse worker to the page several times faster (typed arrays are copied as one block).
 * Plain data, so it survives structured clone; read it with `cellAt`.
 */
import type { Cell, CellType, TextRun } from './types';

export interface CellStore {
  /** Rows that have cells, ascending. */
  rows: Uint32Array;
  /** Cells of `rows[i]` are at indexes rowStart[i] … rowStart[i + 1] - 1. */
  rowStart: Uint32Array;
  /** Column of each cell, ascending within its row. */
  cols: Uint32Array;
  style: Uint32Array;
  /** Index into CELL_TYPES. */
  type: Uint8Array;
  /** Numbers and dates (Excel serials); booleans as 0 / 1. */
  num: Float64Array;
  /** Shown text of each cell. */
  text: string[];
  /** Rarer fields, one slot per cell, present only when some cell has one. */
  raw?: Array<string | undefined>;
  formula?: Array<string | undefined>;
  runs?: Array<TextRun[] | undefined>;
  link?: Array<string | undefined>;
  formatColor?: Array<string | undefined>;
}

export const CELL_TYPES: readonly CellType[] = ['number', 'string', 'boolean', 'error', 'date'];

export function emptyCells(): CellStore {
  return { rows: new Uint32Array(0), rowStart: new Uint32Array(1), cols: new Uint32Array(0), style: new Uint32Array(0), type: new Uint8Array(0), num: new Float64Array(0), text: [] };
}

/** Pack cells built as row → column → cell. */
export function packCells(byRow: Map<number, Map<number, Cell>>): CellStore {
  const rowKeys = [...byRow.keys()].sort((a, b) => a - b);
  let n = 0;
  for (const r of rowKeys) n += byRow.get(r)!.size;
  const store: CellStore = {
    rows: new Uint32Array(rowKeys.length),
    rowStart: new Uint32Array(rowKeys.length + 1),
    cols: new Uint32Array(n),
    style: new Uint32Array(n),
    type: new Uint8Array(n),
    num: new Float64Array(n),
    text: new Array<string>(n),
  };
  const slot = <K extends 'raw' | 'formula' | 'runs' | 'link' | 'formatColor'>(key: K, i: number, v: NonNullable<CellStore[K]>[number]) => {
    if (v === undefined) return;
    const arr = (store[key] ??= new Array(n) as NonNullable<CellStore[K]>);
    arr[i] = v;
  };
  let i = 0;
  rowKeys.forEach((r, ri) => {
    store.rows[ri] = r;
    store.rowStart[ri] = i;
    const row = byRow.get(r)!;
    const colKeys = [...row.keys()];
    // Cells are normally added left to right; sort only when they were not.
    if (colKeys.some((c, k) => k > 0 && c < colKeys[k - 1]!)) colKeys.sort((a, b) => a - b);
    for (const c of colKeys) {
      const cell = row.get(c)!;
      store.cols[i] = c;
      store.style[i] = cell.style;
      store.type[i] = Math.max(0, CELL_TYPES.indexOf(cell.type));
      store.text[i] = cell.text;
      if (typeof cell.value === 'number') store.num[i] = cell.value;
      else if (typeof cell.value === 'boolean') store.num[i] = cell.value ? 1 : 0;
      else if (cell.value !== cell.text) slot('raw', i, cell.value);
      slot('formula', i, cell.formula);
      slot('runs', i, cell.runs);
      slot('link', i, cell.link);
      slot('formatColor', i, cell.formatColor);
      i++;
    }
  });
  store.rowStart[rowKeys.length] = i;
  return store;
}

/** Index of `value` in the ascending range a[lo..hi), or -1. */
function find(a: Uint32Array, value: number, lo: number, hi: number): number {
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const v = a[mid]!;
    if (v === value) return mid;
    if (v < value) lo = mid + 1;
    else hi = mid;
  }
  return -1;
}

/** Position of the cell at row `r`, column `c` in the store's arrays, or -1. */
export function cellIndex(store: CellStore, r: number, c: number): number {
  const ri = find(store.rows, r, 0, store.rows.length);
  if (ri < 0) return -1;
  return find(store.cols, c, store.rowStart[ri]!, store.rowStart[ri + 1]!);
}

/** The cell at the store's index `i` as a Cell object. */
export function cellOf(store: CellStore, i: number): Cell {
  const type = CELL_TYPES[store.type[i]!]!;
  const text = store.text[i]!;
  const value = type === 'number' || type === 'date' ? store.num[i]! : type === 'boolean' ? store.num[i] !== 0 : (store.raw?.[i] ?? text);
  const cell: Cell = { type, value, text, style: store.style[i]! };
  const formula = store.formula?.[i];
  if (formula !== undefined) cell.formula = formula;
  const runs = store.runs?.[i];
  if (runs) cell.runs = runs;
  const link = store.link?.[i];
  if (link !== undefined) cell.link = link;
  const formatColor = store.formatColor?.[i];
  if (formatColor !== undefined) cell.formatColor = formatColor;
  return cell;
}

/** The cell at row `r`, column `c` (0-based), if it has one. */
export function cellAt(store: CellStore, r: number, c: number): Cell | undefined {
  const i = cellIndex(store, r, c);
  return i < 0 ? undefined : cellOf(store, i);
}

/** Shown text at row `r`, column `c`, without building a Cell. */
export function textAt(store: CellStore, r: number, c: number): string | undefined {
  const i = cellIndex(store, r, c);
  return i < 0 ? undefined : store.text[i];
}

export function cellCount(store: CellStore): number {
  return store.cols.length;
}

/** Every cell, by row then column. */
export function* allCells(store: CellStore): Generator<[row: number, col: number, cell: Cell]> {
  for (let ri = 0; ri < store.rows.length; ri++) {
    for (let i = store.rowStart[ri]!; i < store.rowStart[ri + 1]!; i++) yield [store.rows[ri]!, store.cols[i]!, cellOf(store, i)];
  }
}
