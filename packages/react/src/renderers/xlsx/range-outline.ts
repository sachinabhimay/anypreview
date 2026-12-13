/** The outline around a selected range, and copying it. */
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { CellRange, CellStyle, Sheet } from '@anypreview/core';
import { copyRange } from '@anypreview/core/internal/xlsx/clipboard';
import type { Layout } from './layout';
import type { CellScene } from './scene';
import type { GridSelection } from './selection';
import type { GridRefs, GridWindow } from './windowing';

/** The outline's box, measured from the range's corner cells after every layout. */
export function useRangeOutline({ layout, sel, win, refs }: { layout: Layout; sel: GridSelection; win: GridWindow; refs: GridRefs }): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    const canvas = refs.canvas.current;
    if (!box || !canvas) return;
    const { range } = sel;
    const corner = (row: number, col: number) => {
      const at = sel.anchorOf({ row, col });
      return canvas.querySelector<HTMLElement>(`td[data-cell="${at.row},${at.col}"]`);
    };
    // Nearest visible rows / columns inside the range (hidden ones have no cells).
    const rows = sel.multi ? layout.rows.filter((x) => x >= range.r1 && x <= range.r2) : [];
    const cols = sel.multi ? layout.cols.filter((x, i) => x >= range.c1 && x <= range.c2 && win.columnShown(i)) : [];
    const a = rows.length && cols.length ? corner(rows[0]!, cols[0]!) : null;
    const b = rows.length && cols.length ? corner(rows[rows.length - 1]!, cols[cols.length - 1]!) : null;
    if (!a || !b) {
      box.hidden = true;
      return;
    }
    const scale = win.screenScale();
    const host = canvas.getBoundingClientRect();
    const ra = a.getBoundingClientRect();
    const rb = b.getBoundingClientRect();
    const left = Math.min(ra.left, rb.left);
    const right = Math.max(ra.right, rb.right);
    box.hidden = false;
    box.style.left = `${(left - host.left) / scale}px`;
    box.style.top = `${(ra.top - host.top) / scale}px`;
    box.style.width = `${(right - left) / scale}px`;
    box.style.height = `${(rb.bottom - ra.top) / scale}px`;
  });
  return ref;
}

/** Copy the selected range (Ctrl/Cmd+C or the browser's Copy) as TSV plus an HTML table, with the edits made to it. */
export function useCopyRange(scroll: GridRefs['scroll'], sheet: Sheet, styles: CellStyle[], range: CellRange, cellView: CellScene['cellView']): void {
  useEffect(() => {
    const onCopy = (e: ClipboardEvent) => {
      const host = scroll.current;
      if (!host || !host.contains(document.activeElement)) return;
      // Text the user selected in the page (e.g. inside a comment card) copies as usual.
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString()) return;
      const { text, html } = copyRange(sheet, styles, range, cellView);
      e.clipboardData?.setData('text/plain', text);
      e.clipboardData?.setData('text/html', html);
      e.preventDefault();
    };
    document.addEventListener('copy', onCopy);
    return () => document.removeEventListener('copy', onCopy);
  }, [scroll, sheet, styles, range, cellView]);
}
