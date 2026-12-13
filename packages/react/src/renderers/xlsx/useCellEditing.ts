/** Editing a sheet's cells (E3): an edit layer over the sheet; a cell editor and the formula bar share one text. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Cell, CellRange, Sheet, Workbook } from '@anypreview/core';
import type { XlsxCellInput } from '@anypreview/core/edit';
import { forEachCellIn } from '@anypreview/core/internal/xlsx/aggregate';
import { cellAt } from '@anypreview/core/internal/xlsx/cells';
import type { RendererEditing } from '../../types';
import { inputText, type XlsxEditing } from './editing';
import type { Axis, CellEditor, GridApi, GridEdit, Selection, StructureOpType } from './grid-types';

interface Options {
  wb: Workbook;
  sheet: Sheet | undefined;
  /** The sheet's index. */
  active: number;
  xl: XlsxEditing | undefined;
  editing: RendererEditing | undefined;
  selection: Selection;
  cellView: (r: number, c: number) => Cell | undefined;
  /** Cells the edits touch, as [row, col] (they may not be in the file's cells). */
  editedPositions: ReadonlyArray<[number, number]>;
}

export function useCellEditing({ wb, sheet, active, xl, editing, selection, cellView, editedPositions }: Options) {
  // A change the editor refused (Excel's message), until the next change or dismissed.
  const [notice, setNotice] = useState<string>();
  const structure = useCallback(
    (type: StructureOpType, axis: Axis, at: number, count: number) => {
      if (!xl) return;
      try {
        xl.session.dispatch({ type, sheet: active, axis, at, count });
        setNotice(undefined);
      } catch (err) {
        if (!xl.isEditError(err)) throw err;
        setNotice(err.message);
      }
    },
    [xl, active],
  );
  const writable = !!xl && !!editing && editing.mode !== 'view' && !!xl.sheetPaths[active] && !!sheet && !sheet.pending && !sheet.isChartSheet;
  const [editor, setEditorState] = useState<CellEditor>();
  // Also a ref: closing the editor moves focus, and the blur that follows must not commit again.
  const open = useRef<CellEditor | undefined>(undefined);
  const setEditor = useCallback((next: CellEditor | undefined) => {
    open.current = next;
    setEditorState(next);
  }, []);
  const gridApi = useRef<GridApi>(null);
  const commit = useCallback(
    (move?: [number, number]) => {
      const { current } = open;
      if (!current || !xl || !sheet) return;
      setEditor(undefined);
      const { row, col, value } = current;
      const cell = cellView(row, col);
      if (value !== inputText(cell, wb)) {
        const style = cell?.style ?? cellAt(sheet.cells, row, col)?.style ?? 0;
        const input = xl.parse(value, { numFmt: wb.styles[style]?.numFmt, date1904: wb.date1904 });
        xl.session.dispatch({ type: 'xlsx.setCells', sheet: active, cells: [[row, col, input]] });
      }
      if (move) gridApi.current?.move(row, col, move[0], move[1]);
      gridApi.current?.focus();
    },
    [xl, sheet, cellView, wb, active, setEditor],
  );
  const cancel = useCallback(() => {
    setEditor(undefined);
    gridApi.current?.focus();
  }, [setEditor]);
  // Leaving Editing mode closes the editor, keeping what was typed.
  useEffect(() => {
    if (!writable) commit();
  }, [writable]); // eslint-disable-line react-hooks/exhaustive-deps
  // Another sheet: the open editor commits to the sheet it was on (this cleanup still has that one).
  useEffect(() => () => commit(), [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = (value: string) => open.current && setEditor({ ...open.current, value });
  const clear = (ranges: CellRange[]) => {
    // Only cells that exist are visited (the file's and edited ones), so whole columns are cheap.
    const seen = new Set<string>();
    const cells: Array<[number, number, XlsxCellInput]> = [];
    const add = (r: number, c: number) => {
      const k = `${r},${c}`;
      if (seen.has(k) || !cellView(r, c)?.text) return;
      seen.add(k);
      cells.push([r, c, { kind: 'blank' }]);
    };
    for (const g of ranges) {
      forEachCellIn(sheet!.cells, g, (_i, r, c) => add(r, c));
      for (const [r, c] of editedPositions) if (r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2) add(r, c);
    }
    if (cells.length) xl!.session.dispatch({ type: 'xlsx.setCells', sheet: active, cells });
  };
  const gridEdit: GridEdit | undefined = writable
    ? {
        editor,
        enterBehavior: editing.enterBehavior,
        start: (mode, initial, at) => {
          const { row, col } = at ?? selection;
          setEditor({ row, col, mode, where: 'cell', value: initial ?? inputText(cellView(row, col), wb) });
        },
        change,
        toggleMode: () => open.current && setEditor({ ...open.current, mode: open.current.mode === 'enter' ? 'edit' : 'enter' }),
        commit,
        cancel,
        clear,
        structure,
      }
    : undefined;

  /** Typing in the formula bar, over the active cell. */
  const inBar = (value: string): CellEditor => ({ row: selection.row, col: selection.col, mode: 'edit', where: 'bar', value });
  return {
    writable,
    editor,
    gridApi,
    gridEdit,
    notice,
    dismissNotice: () => setNotice(undefined),
    bar: {
      focus: () => !open.current && setEditor(inBar(inputText(cellView(selection.row, selection.col), wb))),
      change: (value: string) => setEditor(open.current ? { ...open.current, value } : inBar(value)),
      blur: () => open.current?.where === 'bar' && commit(),
      commit,
      cancel,
    },
  };
}

export type BarEditing = ReturnType<typeof useCellEditing>['bar'];
