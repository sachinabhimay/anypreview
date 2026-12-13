/** Rows and columns in editing mode (XE1): insert, delete, hide and unhide the selected ones, from the header menu or the keyboard. */
import { useCallback, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import type { Sheet } from '@anypreview/core';
import type { Axis, CellPosition, GridEdit, Lines } from './grid-types';
import { HeaderMenu, type StructureAction } from './HeaderMenu';
import type { GridSelection } from './selection';
import type { GridRefs } from './windowing';

export interface StructureMenu {
  /** Shortcuts act on columns when whole columns are selected, otherwise on the selected rows. */
  selectedAxis: Axis;
  run: (axis: Axis, action: StructureAction) => void;
  /** Open the menu under a cell (from the keyboard). */
  openAtCell: (at: CellPosition) => void;
  onHeaderContextMenu: (e: ReactMouseEvent, kind: Lines, index: number) => void;
  menu: ReactNode;
}

export function useStructureMenu({ sheet, edit, sel, refs }: { sheet: Sheet; edit: GridEdit | undefined; sel: GridSelection; refs: GridRefs }): StructureMenu {
  const [open, setOpen] = useState<{ axis: Axis; x: number; y: number }>();
  const { picked, first, last } = sel;
  const wholeRows = picked.c1 <= first.col && picked.c2 >= last.col;
  const wholeCols = picked.r1 <= first.row && picked.r2 >= last.row;
  const selectedAxis: Axis = wholeCols && !wholeRows ? 'col' : 'row';
  const linesOf = (axis: Axis): [number, number] => (axis === 'row' ? [picked.r1, picked.r2] : [picked.c1, picked.c2]);

  const run = (axis: Axis, action: StructureAction) => {
    if (!edit) return;
    const [a, b] = linesOf(axis);
    const count = b - a + 1;
    if (action === 'insertBefore') edit.structure('xlsx.insert', axis, a, count);
    else if (action === 'insertAfter') edit.structure('xlsx.insert', axis, b + 1, count);
    else edit.structure(`xlsx.${action}`, axis, a, count);
  };
  const someHidden = (axis: Axis) => {
    const [a, b] = linesOf(axis);
    for (const [i, info] of axis === 'row' ? sheet.rows : sheet.cols) if (info.hidden && i >= a && i <= b) return true;
    return false;
  };
  const tableRef = refs.table;
  const close = useCallback(
    (refocus: boolean) => {
      setOpen(undefined);
      if (refocus) tableRef.current?.focus({ preventScroll: true });
    },
    [tableRef],
  );

  let menu: ReactNode = null;
  if (open && edit) {
    const [a, b] = linesOf(open.axis);
    menu = <HeaderMenu axis={open.axis} x={open.x} y={open.y} count={b - a + 1} canUnhide={someHidden(open.axis)} onAction={(action) => run(open.axis, action)} onClose={close} />;
  }
  return {
    selectedAxis,
    run,
    openAtCell: ({ row, col }) => {
      const td = refs.scroll.current?.querySelector<HTMLElement>(`[data-cell="${row},${col}"]`);
      const box = (td ?? refs.table.current!).getBoundingClientRect();
      setOpen({ axis: selectedAxis, x: box.left, y: box.bottom });
    },
    onHeaderContextMenu: (e, kind, index) => {
      if (!edit) return;
      e.preventDefault();
      const axis: Axis = kind === 'cols' ? 'col' : 'row';
      const [a, b] = linesOf(axis);
      // A header outside the selected rows or columns selects its own first, as in Excel.
      if (!((axis === 'col' ? wholeCols : wholeRows) && index >= a && index <= b)) sel.selectLine(kind, index);
      setOpen({ axis, x: e.clientX, y: e.clientY });
    },
    menu,
  };
}
