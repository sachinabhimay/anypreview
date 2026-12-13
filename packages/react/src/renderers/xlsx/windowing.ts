/**
 * Large sheets: only the rows and columns near the view are mounted. Rows come in blocks of about
 * a hundred, the others placeholders of the right height; columns in one window around the view,
 * with a spacer column for each run of unmounted ones.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Sheet } from '@anypreview/core';
import { useBlockHeights, useNearBlockState } from '../../virtual';
import type { GridGeometry } from './geometry';
import { blocksIn, columnsWindow, HEADER_HEIGHT, mergedColumns, rowBlocks, type Layout } from './layout';

/** Sheets with more visible rows than this mount groups of rows only near the view. */
const VIRTUAL_MIN_ROWS = 2000;
/** Sheets with more (unfrozen) columns than this mount only the columns near the view. */
const VIRTUAL_MIN_COLS = 64;

export interface GridRefs {
  scroll: RefObject<HTMLDivElement | null>;
  canvas: RefObject<HTMLDivElement | null>;
  table: RefObject<HTMLTableElement | null>;
}

export type GridWindow = ReturnType<typeof useGridWindow>;

export function useGridWindow({ sheet, layout, geometry, zoom, refs }: { sheet: Sheet; layout: Layout; geometry: GridGeometry; zoom: number; refs: GridRefs }) {
  const { rowTops, colLefts, rowHeaderWidth, frozenCols } = geometry;

  /** Screen px per sheet px (CSS zoom on the canvas). */
  const screenScale = () => {
    const el = refs.canvas.current;
    return el && el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : zoom;
  };

  // ---------- rows ----------
  const rowsVirtual = layout.rows.length > VIRTUAL_MIN_ROWS;
  const blocks = useMemo(() => (rowsVirtual ? rowBlocks(layout, sheet.frozenRows) : []), [rowsVirtual, layout, sheet.frozenRows]);
  const [nearBlocks, setNearBlocks] = useNearBlockState(refs.table, blocks.length, '100%', 1);
  const blockEstimate = useCallback((b: number) => rowTops[blocks[b]![1]]! - rowTops[blocks[b]![0]]!, [rowTops, blocks]);
  const { height: blockHeight, measure: measureBlock } = useBlockHeights(blockEstimate);
  /** Frozen rows stick to the top, so their block stays mounted; without them it windows like the rest. */
  const blockMounted = (i: number) => (i === 0 && sheet.frozenRows > 0) || nearBlocks.has(i);

  // ---------- columns: frozen ones always, the others in a window; indexes are into layout.cols ----------
  const colIndex = useMemo(() => new Map(layout.cols.map((c, i) => [c, i])), [layout]);
  const mergeCols = useMemo(() => mergedColumns(layout, colIndex), [layout, colIndex]);
  const colsVirtual = layout.cols.length - frozenCols > VIRTUAL_MIN_COLS && !mergeCols.some(([a, b]) => a < frozenCols && b >= frozenCols);
  const windowFor = useCallback((lo: number, hi: number) => columnsWindow(colLefts, frozenCols, mergeCols, lo, hi), [colLefts, frozenCols, mergeCols]);
  const [colWin, setColWin] = useState<[number, number]>();
  const win: [number, number] = !colsVirtual ? [frozenCols, layout.cols.length] : (colWin ?? windowFor(0, 2000));
  const leftGap = colsVirtual ? colLefts[win[0]]! - colLefts[frozenCols]! : 0;
  const rightGap = colsVirtual ? colLefts[layout.cols.length]! - colLefts[win[1]]! : 0;
  /** One entry per mounted column (frozen, then the window), with the spacers in between. */
  const slots = <T,>(fn: (c: number, ci: number) => T, gap: (side: 'l' | 'r', width: number) => T): T[] => {
    const out: T[] = [];
    for (let i = 0; i < frozenCols; i++) out.push(fn(layout.cols[i]!, i));
    if (leftGap > 0) out.push(gap('l', leftGap));
    for (let i = win[0]; i < win[1]; i++) out.push(fn(layout.cols[i]!, i));
    if (rightGap > 0) out.push(gap('r', rightGap));
    return out;
  };
  /** The column window for the scroll position now: the view and one view's width on each side. */
  const colWindowNow = (el: HTMLElement) => {
    const scale = screenScale();
    const x = Math.abs(el.scrollLeft) / scale - rowHeaderWidth;
    const view = el.clientWidth / scale;
    const next = windowFor(x - view, x + 2 * view);
    setColWin((cur) => (cur && cur[0] === next[0] && cur[1] === next[1] ? cur : next));
  };
  useLayoutEffect(() => {
    const el = refs.scroll.current;
    if (!colsVirtual || !el) return;
    const update = () => colWindowNow(el);
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
    // screenScale reads the DOM each call; it is a new function every render on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colsVirtual, windowFor, rowHeaderWidth, zoom]);

  // ---------- scrolling ----------
  const scrollToRow = (r: number) => {
    const el = refs.scroll.current;
    const i = layout.rows.indexOf(r);
    if (!el || i < 0) return;
    const scale = screenScale();
    const top = rowTops[i]! * scale;
    const bottom = rowTops[i + 1]! * scale;
    const fi = layout.rows.findIndex((x) => x >= sheet.frozenRows);
    const frozen = (rowTops[Math.max(0, fi)] ?? HEADER_HEIGHT) * scale;
    if (top < el.scrollTop + frozen) el.scrollTop = top - frozen;
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight + 4;
  };
  const scrollToCol = (c: number) => {
    const el = refs.scroll.current;
    const i = colIndex.get(c);
    if (!el || i === undefined || i < frozenCols) return;
    const scale = screenScale();
    const fixed = (rowHeaderWidth + colLefts[frozenCols]!) * scale;
    const left = (rowHeaderWidth + colLefts[i]!) * scale;
    const right = (rowHeaderWidth + colLefts[i + 1]!) * scale;
    const cur = Math.abs(el.scrollLeft);
    let next = cur;
    if (left < cur + fixed) next = left - fixed;
    else if (right > cur + el.clientWidth) next = right - el.clientWidth + 4;
    if (next !== cur) el.scrollLeft = sheet.rightToLeft ? -next : next;
  };
  // Callbacks kept for longer than a render (search results) scroll by the sizes of the moment.
  const latest = useRef({ scrollToRow, scrollToCol });
  latest.current = { scrollToRow, scrollToCol };
  /** Scroll so a row or column is in view even if it is not mounted (it mounts on arrival). */
  const scrollTo = useMemo(() => ({ row: (r: number) => latest.current.scrollToRow(r), col: (c: number) => latest.current.scrollToCol(c) }), []);

  /**
   * Mount what the scroll position now shows: the column window the scroll event would set, and
   * just the row blocks in view. The row observer adds the blocks around them after they are drawn.
   */
  const mountView = () => {
    const el = refs.scroll.current;
    if (!el) return;
    if (colsVirtual) colWindowNow(el);
    if (rowsVirtual) {
      const scale = screenScale();
      const y = el.scrollTop / scale;
      const starts = [...blocks.map(([a]) => a), layout.rows.length];
      setNearBlocks(new Set(blocksIn(rowTops, starts, y, y + el.clientHeight / scale)));
    }
  };

  return {
    rowsVirtual,
    blocks,
    blockMounted,
    blockHeight,
    measureBlock,
    colsVirtual,
    /** The window of unfrozen columns, as [first, end) indexes into layout.cols. */
    columns: win,
    columnShown: (i: number) => i < frozenCols || (i >= win[0] && i < win[1]),
    slots,
    /** Cells in a row: the header, the mounted columns and the spacers. */
    cellsInRow: 1 + frozenCols + (win[1] - win[0]) + (leftGap > 0 ? 1 : 0) + (rightGap > 0 ? 1 : 0),
    scrollTo,
    mountView,
    screenScale,
  };
}
