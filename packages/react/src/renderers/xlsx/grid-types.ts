/** What the workbook view and the sheet grid share: the selection, resized lines, and editing. */
import type { CellRange } from '@anypreview/core';

export interface CellPosition {
  row: number;
  col: number;
}

export interface Selection extends CellPosition {
  /** The range's other corner when more than one cell is selected (`row`, `col` is the active cell). */
  end?: CellPosition;
  /** Earlier ranges of a multi-range selection (Ctrl/Cmd+click, or `A1,C3:D4` in the name box). */
  more?: CellRange[];
}

/** Columns or rows, as the sizes are kept. */
export type Lines = 'cols' | 'rows';

/** Column widths / row heights the viewer changed, by index (CSS px at 100%). */
export type SizeOverrides = Record<Lines, Record<number, number>>;

/** Sets one column's or row's size; `undefined` puts the file's own back. */
export type ResizeLine = (kind: Lines, index: number, size: number | undefined) => void;

/** The open cell editor: where, what is typed, and how arrows behave ("enter": commit and move). */
export interface CellEditor extends CellPosition {
  value: string;
  mode: 'enter' | 'edit';
  /** Typing in the cell, or in the formula bar. */
  where: 'cell' | 'bar';
}

export type Axis = 'row' | 'col';
export type StructureOpType = 'xlsx.insert' | 'xlsx.delete' | 'xlsx.hide' | 'xlsx.unhide';

/** What the grid needs for editing, from the workbook view. */
export interface GridEdit {
  editor?: CellEditor;
  enterBehavior: 'edit' | 'moveDown';
  start: (mode: CellEditor['mode'], initial?: string, at?: CellPosition) => void;
  change: (value: string) => void;
  toggleMode: () => void;
  commit: (move?: [number, number]) => void;
  cancel: () => void;
  clear: (ranges: CellRange[]) => void;
  /** Insert, delete, hide or show rows or columns (XE1). */
  structure: (type: StructureOpType, axis: Axis, at: number, count: number) => void;
}

/** What the workbook view can ask of the grid. */
export interface GridApi {
  move: (row: number, col: number, dr: number, dc: number) => void;
  focus: () => void;
}
