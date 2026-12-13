/** The grid's selection: where arrow keys lead, and selecting cells, rows and columns with the pointer. */
import { useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { CellRange, Sheet } from '@anypreview/core';
import { expandToMerges, rangeOf } from '@anypreview/core/internal/xlsx/clipboard';
import type { CellPosition, Lines, Selection } from './grid-types';
import type { Layout } from './layout';

export const isSingleCell = (g: CellRange) => g.r1 === g.r2 && g.c1 === g.c2;
const within = (g: CellRange, r: number, c: number) => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2;

/** The range a selection covers, widened to whole merged cells. */
export const selectedRange = (s: Selection, merges: CellRange[]): CellRange => expandToMerges(rangeOf(s, s.end ?? s), merges);

/**
 * Ctrl+Arrow, as in Excel: from a filled cell with a filled neighbour, go to the last filled cell
 * of that run; otherwise go to the next filled cell (or the edge of the grid if there is none).
 */
function edge(list: number[], from: number, dir: number, filled: (line: number) => boolean): number {
  let k = list.indexOf(from);
  const inside = (i: number) => i >= 0 && i < list.length;
  const full = (i: number) => filled(list[i]!);
  if (full(k) && inside(k + dir) && full(k + dir)) {
    while (inside(k + dir) && full(k + dir)) k += dir;
  } else {
    k += dir;
    while (inside(k) && !full(k)) k += dir;
    if (!inside(k)) k = dir > 0 ? list.length - 1 : 0;
  }
  return list[Math.min(Math.max(k, 0), list.length - 1)]!;
}

/** What moving around a sheet depends on. */
export interface Terrain {
  layout: Pick<Layout, 'rows' | 'cols'>;
  mergeAt: (r: number, c: number) => CellRange | undefined;
  filled: (r: number, c: number) => boolean;
}

/** One step from a cell through visible rows / columns (or to the edge of its run), leaving merged blocks by their far edge. */
export function step({ layout, mergeAt, filled }: Terrain, { row, col }: CellPosition, dr: number, dc: number, toEdge: boolean): CellPosition {
  const m = mergeAt(row, col);
  const along = (list: number[], at: number, dir: number, has: (line: number) => boolean) =>
    toEdge ? edge(list, at, dir, has) : list[Math.min(Math.max(list.indexOf(at) + dir, 0), list.length - 1)];
  if (dr) row = along(layout.rows, m ? (dr > 0 ? m.r2 : m.r1) : row, dr, (r) => filled(r, col)) ?? row;
  if (dc) col = along(layout.cols, m ? (dc > 0 ? m.c2 : m.c1) : col, dc, (c) => filled(row, c)) ?? col;
  return { row, col };
}

interface Options {
  sheet: Sheet;
  layout: Layout;
  selection: Selection;
  onSelect: (s: Selection) => void;
  filled: Terrain['filled'];
  /** Scroll a cell into view. */
  reveal: (at: CellPosition) => void;
  focusGrid: () => void;
}

export type GridSelection = ReturnType<typeof useGridSelection>;

export function useGridSelection({ sheet, layout, selection, onSelect, filled, reveal, focusGrid }: Options) {
  const range = useMemo(() => selectedRange(selection, sheet.merges), [selection, sheet.merges]);
  const { more } = selection;
  const multi = !isSingleCell(range) || !!more?.length;
  const dragging = useRef<'cells' | Lines | undefined>(undefined);
  // Latest selection, so fast key repeats and drags never act on a stale render.
  const latest = useRef(selection);
  latest.current = selection;
  const select = (s: Selection) => {
    latest.current = s;
    onSelect(s);
  };
  const first = { row: layout.rows[0] ?? 0, col: layout.cols[0] ?? 0 };
  const last = { row: layout.rows[layout.rows.length - 1] ?? 0, col: layout.cols[layout.cols.length - 1] ?? 0 };

  useEffect(() => {
    const up = () => (dragging.current = undefined);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, []);

  const mergeAt = (r: number, c: number) => sheet.merges.find((m) => within(m, r, c));
  /** The cell that is drawn for (r, c): a merged block's first one. */
  const anchorOf = (at: CellPosition): CellPosition => {
    const m = mergeAt(at.row, at.col);
    return m ? { row: m.r1, col: m.c1 } : { row: at.row, col: at.col };
  };
  const terrain: Terrain = { layout, mergeAt, filled };

  /** Move the active cell from `from`; returns where it went. */
  const move = (from: CellPosition, dr: number, dc: number, toEdge = false): CellPosition => {
    const next = step(terrain, from, dr, dc, toEdge);
    const at = anchorOf(next);
    select(at);
    reveal(next);
    return at;
  };
  /** Move the selection's far corner, keeping the active cell. */
  const extendTo = (end: CellPosition) => select({ ...latest.current, end });
  const extend = (dr: number, dc: number, toEdge: boolean) => {
    const next = step(terrain, latest.current.end ?? latest.current, dr, dc, toEdge);
    extendTo(next);
    reveal(next);
  };

  /** Whole rows or columns from a line to another. */
  const lineSelection = (kind: Lines, from: number, to: number): Selection =>
    kind === 'cols' ? { row: first.row, col: from, end: { row: last.row, col: to } } : { row: from, col: first.col, end: { row: to, col: last.col } };

  return {
    range,
    more,
    multi,
    /** The rows and columns picked, not widened to merged cells as the range outline is. */
    picked: rangeOf(selection, selection.end ?? selection),
    first,
    last,
    latest,
    dragging,
    anchorOf,
    inRange: (r: number, c: number) => multi && (within(range, r, c) || !!more?.some((g) => within(g, r, c))),
    move,
    extend,
    selectAll: () => select({ ...first, end: last }),
    selectLine: (kind: Lines, index: number) => select(lineSelection(kind, index, index)),
    onCellDown: (e: ReactPointerEvent<HTMLElement>, r: number, c: number) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('a[href]')) return;
      if (e.pointerType === 'mouse') e.preventDefault(); // no text selection while dragging a range
      focusGrid();
      const cur = latest.current;
      if (e.shiftKey) extendTo({ row: r, col: c });
      // Ctrl/Cmd+click starts another range and keeps the ones selected so far, as in Excel.
      else if (e.ctrlKey || e.metaKey) select({ row: r, col: c, more: [...(cur.more ?? []), selectedRange(cur, sheet.merges)] });
      else select({ row: r, col: c });
      if (e.pointerType === 'mouse') dragging.current = 'cells';
    },
    onCellEnter: (r: number, c: number) => {
      if (dragging.current === 'cells') extendTo({ row: r, col: c });
    },
    onHeaderDown: (e: ReactPointerEvent<HTMLElement>, kind: Lines, index: number) => {
      if (e.button !== 0) return;
      e.preventDefault();
      focusGrid();
      const anchor = kind === 'cols' ? latest.current.col : latest.current.row;
      select(lineSelection(kind, e.shiftKey ? anchor : index, index));
      if (e.pointerType === 'mouse') dragging.current = kind;
    },
    onHeaderEnter: (kind: Lines, index: number) => {
      if (dragging.current !== kind) return;
      const { row, col } = latest.current;
      select({ row, col, end: kind === 'cols' ? { row: last.row, col: index } : { row: index, col: last.col } });
    },
  };
}
