/** The grid's keys: Excel's editing keys when the sheet can be edited, then moving and selecting. */
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { CellPosition, GridEdit } from './grid-types';
import type { GridSelection } from './selection';
import type { StructureMenu } from './structure-menu';

interface Grid {
  sel: GridSelection;
  edit: GridEdit | undefined;
  structure: StructureMenu;
  rightToLeft: boolean;
  /** The active cell moved to here from the keyboard. */
  onMoved: (at: CellPosition) => void;
}

const ARROWS: Record<string, [dr: number, dc: number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] };

/**
 * Typing replaces the cell, F2 or Enter edits it, Delete clears the selection, Backspace clears the
 * cell and types, Tab moves right. True when the key was one of these.
 */
function editingKey(e: ReactKeyboardEvent, mod: boolean, edit: GridEdit, { sel, structure }: Grid): boolean {
  const back = e.shiftKey ? -1 : 1;
  if (e.key === 'F2' || (e.key === 'Enter' && !e.shiftKey && !mod && edit.enterBehavior === 'edit')) edit.start('edit');
  else if (e.key === 'Enter') sel.move(sel.latest.current, back, 0);
  else if (e.key === 'Tab') sel.move(sel.latest.current, 0, back);
  else if (e.key === 'Delete') edit.clear([...(sel.more ?? []), sel.range]);
  // Excel's Ctrl+Shift+= (Ctrl++) inserts and Ctrl+- deletes the selected rows or columns.
  else if (mod && (e.key === '+' || (e.shiftKey && e.key === '='))) structure.run(structure.selectedAxis, 'insertBefore');
  else if (mod && !e.shiftKey && (e.key === '-' || e.key === 'Subtract')) structure.run(structure.selectedAxis, 'delete');
  else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) structure.openAtCell(sel.latest.current);
  else if (e.key === 'Backspace') edit.start('enter', '');
  else if (e.key.length === 1 && !mod) edit.start('enter', e.key);
  else return false;
  return true;
}

/** Arrows move (Ctrl/Cmd: to the edge of the filled cells; Shift: the range's corner), Ctrl/Cmd+A selects all. */
function movingKey(e: ReactKeyboardEvent, mod: boolean, { sel, rightToLeft, onMoved }: Grid): boolean {
  if (mod && e.key.toLowerCase() === 'a') {
    sel.selectAll();
    return true;
  }
  const arrow = ARROWS[e.key];
  if (!arrow) return false;
  const [dr, across] = arrow;
  const dc = rightToLeft && across ? -across : across;
  if (e.shiftKey) sel.extend(dr, dc, mod);
  else onMoved(sel.move(sel.latest.current, dr, dc, mod));
  return true;
}

export const gridKeyHandler = (grid: Grid) => (e: ReactKeyboardEvent<HTMLTableElement>) => {
  // The cell editor keeps its own keys (arrows move its caret in editing mode, Ctrl+A selects its text).
  if (e.defaultPrevented || e.target instanceof HTMLTextAreaElement || e.altKey) return;
  const mod = e.ctrlKey || e.metaKey;
  if ((grid.edit && e.target === e.currentTarget && editingKey(e, mod, grid.edit, grid)) || movingKey(e, mod, grid)) e.preventDefault();
};
