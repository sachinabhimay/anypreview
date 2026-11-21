/**
 * Spreadsheet model produced by `parseXlsx`. Plain data (Maps, arrays, strings, numbers), so it can
 * be built in a Web Worker and posted to the main thread with structured clone.
 */

export interface Workbook {
  sheets: Sheet[];
  /** Images used by sheet drawings, by package path. */
  media: Map<string, { bytes: Uint8Array; mime: string }>;
  /** Resolved cell styles; `Cell.style` indexes into this. */
  styles: CellStyle[];
  date1904: boolean;
  /** Font of the Normal style, used for empty cells and default sizes. */
  defaultFont: FontStyle;
}

export interface Sheet {
  name: string;
  state: 'visible' | 'hidden' | 'veryHidden';
  /** Row index → column index → cell (both 0-based). */
  cells: Map<number, Map<number, Cell>>;
  /** Number of rows / columns in the used range (0-based exclusive bounds). */
  rowCount: number;
  colCount: number;
  rows: Map<number, RowInfo>;
  cols: Map<number, ColInfo>;
  merges: MergeRange[];
  /** Rows / columns frozen at the top / left. */
  frozenRows: number;
  frozenCols: number;
  showGridLines: boolean;
  /** Default sizes in CSS pixels. */
  defaultColWidth: number;
  defaultRowHeight: number;
  tabColor?: string;
  /** Rendered right-to-left (Arabic, Hebrew sheets). */
  rightToLeft: boolean;
  /** Things in the sheet this version does not render yet (charts, images, comments...). */
  unsupported: string[];
  /** Charts and pictures floating over the grid. */
  drawings: SheetDrawing[];
  /** A chart sheet: a tab that holds only a chart (in `drawings`). */
  isChartSheet: boolean;
}

/** Cell-relative position: column/row index plus an offset in px inside that cell. */
export interface CellAnchor {
  col: number;
  row: number;
  colOff: number;
  rowOff: number;
}

export interface SheetDrawing {
  /** twoCell: from + to; oneCell: from + size; absolute: position + size (px). */
  from?: CellAnchor;
  to?: CellAnchor;
  size?: { w: number; h: number };
  pos?: { x: number; y: number };
  kind: 'chart' | 'image' | 'placeholder';
  chart?: import('../chart/types').ChartModel;
  /** Package path of the image; look it up in Workbook.media. */
  src?: string;
  name?: string;
}

export interface RowInfo {
  /** CSS pixels. */
  height?: number;
  hidden?: boolean;
  /** Row-level style for cells without their own. */
  style?: number;
}

export interface ColInfo {
  /** CSS pixels. */
  width?: number;
  hidden?: boolean;
  style?: number;
}

export interface MergeRange {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export type CellType = 'number' | 'string' | 'boolean' | 'error' | 'date';

export interface Cell {
  type: CellType;
  /** Raw value: number for numbers/dates (Excel serial), string, boolean or error code like "#N/A". */
  value: number | string | boolean;
  /** Value formatted with the cell's number format, as Excel would display it. */
  text: string;
  /** Colour from the number format (e.g. [Red] for negatives). */
  formatColor?: string;
  style: number;
  formula?: string;
  /** Rich text runs for strings with mixed formatting. */
  runs?: TextRun[];
  /** Hyperlink target (URL, or "#Sheet2!A1" for internal links). */
  link?: string;
}

export interface TextRun {
  text: string;
  font?: Partial<FontStyle>;
}

export interface FontStyle {
  name: string;
  size: number; // points
  bold: boolean;
  italic: boolean;
  underline: 'none' | 'single' | 'double';
  strike: boolean;
  color?: string;
  vertAlign?: 'superscript' | 'subscript';
}

export type BorderStyle =
  | 'thin'
  | 'medium'
  | 'thick'
  | 'dashed'
  | 'dotted'
  | 'double'
  | 'hair'
  | 'mediumDashed'
  | 'dashDot'
  | 'mediumDashDot'
  | 'dashDotDot'
  | 'mediumDashDotDot'
  | 'slantDashDot';

export interface BorderEdge {
  style: BorderStyle;
  color: string;
}

export interface Fill {
  /** Solid background colour. */
  color?: string;
  /** CSS gradient for gradient fills. */
  gradient?: string;
  /** Non-solid pattern name, approximated as a blend. */
  pattern?: string;
}

export interface CellStyle {
  font: FontStyle;
  fill?: Fill;
  border: { top?: BorderEdge; right?: BorderEdge; bottom?: BorderEdge; left?: BorderEdge };
  numFmt: string;
  align: {
    horizontal?: 'general' | 'left' | 'center' | 'right' | 'fill' | 'justify' | 'centerContinuous' | 'distributed';
    vertical?: 'top' | 'center' | 'bottom' | 'justify' | 'distributed';
    wrap: boolean;
    indent: number;
    /** Degrees; 255 means vertical stacked text. */
    rotation: number;
    shrink: boolean;
  };
}
