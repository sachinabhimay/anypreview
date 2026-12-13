/** Dragging a column's or row's edge, and fitting one to its content with a double-click. */
import { useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { Sheet } from '@anypreview/core';
import type { Messages } from '../../messages';
import { CELL_CHROME, measureText } from './cellFit';
import type { GridGeometry } from './geometry';
import type { Lines, ResizeLine } from './grid-types';
import type { GridRefs } from './windowing';

/** Smallest size a drag can give a column / row, so its edge stays reachable. */
const MIN_SIZE: Record<Lines, number> = { cols: 4, rows: 4 };

interface Options {
  sheet: Sheet;
  geometry: GridGeometry;
  refs: GridRefs;
  screenScale: () => number;
  onResize: ResizeLine;
  m: Messages;
}

export function useLineResize({ sheet, geometry, refs, screenScale, onResize, m }: Options) {
  /** The label that follows the edge while it is dragged. */
  const guideRef = useRef<HTMLDivElement>(null);

  // The DOM is updated directly while dragging (re-rendering every cell per pointer move is too
  // slow); the size is committed on release.
  const start = (e: ReactPointerEvent<HTMLElement>, kind: Lines, index: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    const table = refs.table.current;
    const canvas = refs.canvas.current;
    if (!table || !canvas) return;
    handle.setPointerCapture(e.pointerId);
    const scale = screenScale();
    const horizontal = kind === 'cols';
    const dir = horizontal && sheet.rightToLeft ? -1 : 1;
    const before = horizontal ? geometry.colWidth(index) : geometry.rowHeight(index);
    const origin = horizontal ? e.clientX : e.clientY;
    const line = table.querySelector<HTMLElement>(horizontal ? `col[data-col="${index}"]` : `tr[data-row="${index}"]`);
    const guide = guideRef.current;
    let size = before;
    const apply = () => {
      if (line && horizontal) {
        line.style.width = `${size}px`;
        const w = `${geometry.totalWidth - before + size}px`;
        table.style.width = w;
        canvas.style.width = w;
      } else if (line) line.style.height = `${size}px`;
      if (guide) {
        guide.hidden = false;
        guide.textContent = horizontal ? m.resizeWidth(Math.round(size)) : m.resizeHeight(Math.round(size));
        const scroller = refs.scroll.current!;
        const rect = handle.getBoundingClientRect();
        const host = scroller.getBoundingClientRect();
        guide.style.left = `${rect.left - host.left + scroller.scrollLeft + 8}px`;
        guide.style.top = `${rect.top - host.top + scroller.scrollTop + 8}px`;
      }
    };
    const move = (ev: PointerEvent) => {
      const delta = ((horizontal ? ev.clientX : ev.clientY) - origin) / scale;
      size = Math.max(MIN_SIZE[kind], Math.round(before + dir * delta));
      apply();
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      if (guide) guide.hidden = true;
      if (size !== before) onResize(kind, index, size);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  /** Fit the column / row to its widest / tallest content, as Excel does. */
  const autoFit = (kind: Lines, index: number) => {
    const table = refs.table.current;
    if (!table) return;
    const scale = screenScale();
    const horizontal = kind === 'cols';
    const cells = horizontal
      ? [...table.querySelectorAll<HTMLTableCellElement>(`td[data-cell$=",${index}"]`)].filter((td) => td.colSpan === 1)
      : [...table.querySelectorAll<HTMLTableCellElement>(`tr[data-row="${index}"] > td`)].filter((td) => td.rowSpan === 1);
    let max = 0;
    const range = document.createRange();
    for (const td of cells) {
      // Measure the real value, not the "###" shown when it didn't fit.
      const full = td.dataset.full;
      if (horizontal && full !== undefined) {
        max = Math.max(max, measureText(full, getComputedStyle(td).font));
        continue;
      }
      if (!td.textContent) continue;
      range.selectNodeContents(td);
      const r = range.getBoundingClientRect();
      max = Math.max(max, (horizontal ? r.width : r.height) / scale);
    }
    if (horizontal) onResize('cols', index, max ? Math.ceil(max + CELL_CHROME + 2) : sheet.defaultColWidth);
    else onResize('rows', index, max ? Math.ceil(max + 4) : sheet.defaultRowHeight);
  };

  return { guideRef, start, autoFit };
}
