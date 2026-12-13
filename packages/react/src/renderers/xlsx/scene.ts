import type { Cell, Sheet, SheetComment } from '@anypreview/core';
import type { Messages } from '../../messages';
import type { GridGeometry } from './geometry';
import type { GridEdit, Selection } from './grid-types';
import type { Layout } from './layout';
import type { OverflowModel } from './overflow';
import type { GridSelection } from './selection';
import type { SheetStyles } from './tables';

/** What every cell of a render is drawn from. */
export interface CellScene {
  sheet: Sheet;
  layout: Layout;
  geometry: GridGeometry;
  styler: SheetStyles;
  cellView: (r: number, c: number) => Cell | undefined;
  overflow: OverflowModel;
  comments: Map<string, SheetComment>;
  selection: Selection;
  sel: GridSelection;
  edit: GridEdit | undefined;
  cellId: (r: number, c: number) => string;
  onLink: (href: string) => void;
  /** The pointer is over a cell with a comment, or left it. */
  onHoverComment: (key: string | undefined) => void;
  /** A cell was pressed: its comment, if it has one, stays shown. */
  onPinComment: (key: string | undefined) => void;
  m: Messages;
}
