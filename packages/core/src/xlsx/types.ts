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
  /** Differential formats applied by conditional formatting; `CfRule.dxf` indexes into this. */
  dxfs: DiffStyle[];
  /** Custom table styles from styles.xml (`<tableStyles>`), by name. Built-in ones are generated per table. */
  tableStyles: Map<string, TableStyleElements>;
  /** Names from `<definedNames>` in workbook.xml, workbook and sheet scope, in file order. */
  definedNames: DefinedName[];
}

/** A range of cells on one sheet of the workbook. */
export interface SheetArea {
  /** Index into `Workbook.sheets`. */
  sheet: number;
  range: MergeRange;
}

/** A name from `<definedNames>`. */
export interface DefinedName {
  /** As written in the file, e.g. `Totals` or `_xlnm.Print_Area`. */
  name: string;
  /** The definition without a leading `=`, e.g. `Sheet1!$B$2:$B$5` or `0.07`. */
  formula: string;
  /** Index into `Workbook.sheets` for a sheet-scoped (local) name; undefined for a workbook name. */
  scope?: number;
  hidden: boolean;
  comment?: string;
  /**
   * The cells the name refers to when its definition is one or more plain references; empty for
   * constants, formulas (OFFSET, INDIRECT …), `#REF!` and references to other workbooks.
   */
  areas: SheetArea[];
}

/** The parts of a table a table style formats. `TABLE_STYLE_ELEMENTS` lists them in precedence order. */
export type TableStyleElementType =
  | 'wholeTable'
  | 'firstColumnStripe'
  | 'secondColumnStripe'
  | 'firstRowStripe'
  | 'secondRowStripe'
  | 'lastColumn'
  | 'firstColumn'
  | 'headerRow'
  | 'totalRow'
  | 'firstHeaderCell'
  | 'lastHeaderCell'
  | 'firstTotalCell'
  | 'lastTotalCell';

/** One element of a table style: a differential format over a region, plus inside borders. */
export interface TableStyleElement {
  font?: Partial<FontStyle>;
  fill?: Fill;
  /** Outline of the region (top, right, bottom, left) and its inside lines (horizontal, vertical). */
  border?: CellStyle['border'] & { horizontal?: BorderEdge; vertical?: BorderEdge };
  /** Rows (or columns) in one stripe; 1 unless set. */
  size?: number;
}

export type TableStyleElements = Partial<Record<TableStyleElementType, TableStyleElement>>;

/** A table (ListObject) on a sheet, from `xl/tables/tableN.xml`. */
export interface SheetTable {
  name: string;
  displayName: string;
  /** The whole table, header and totals included. */
  ref: MergeRange;
  /** Header rows at the top of `ref` (0 or 1). */
  headerRowCount: number;
  /** Totals rows at the bottom of `ref` (0 or 1). */
  totalsRowCount: number;
  columns: Array<{ name: string }>;
  /** The table has an AutoFilter: its header cells show filter buttons. */
  autoFilter: boolean;
  /** Table column indexes (0-based, from the table's first column) whose filter button is hidden. */
  hiddenButtons: number[];
  style?: {
    name: string;
    showFirstColumn: boolean;
    showLastColumn: boolean;
    showRowStripes: boolean;
    showColumnStripes: boolean;
    /** The style's elements with colours resolved; undefined for an unknown style name. */
    elements?: TableStyleElements;
  };
}

/** A partial style laid over a cell's own (conditional formatting). */
export interface DiffStyle {
  font?: Partial<FontStyle>;
  fill?: Fill;
  border?: CellStyle['border'];
  numFmt?: string;
}

export interface Sheet {
  name: string;
  state: 'visible' | 'hidden' | 'veryHidden';
  /** The cells, packed; read one with `cellAt(sheet.cells, row, col)` (both 0-based). */
  cells: import('./cells').CellStore;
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
  /** Notes and threaded comments, in reading order. */
  comments: SheetComment[];
  /** Not read yet: a placeholder from `openXlsx` until `readSheet` reads this sheet. */
  pending?: boolean;
  /** Conditional formatting rules, as written in the file. */
  conditionalFormats: ConditionalFormat[];
  /** Per-cell outcome of the rules (row → column → result), computed once at parse time. */
  conditional: Map<number, Map<number, CfResult>>;
  /** Tables (ListObjects), drawn with their table styles. */
  tables: SheetTable[];
}

export interface SheetComment {
  row: number;
  col: number;
  /** A legacy note has one entry; a threaded comment has the opening comment and its replies. */
  thread: CommentEntry[];
  threaded: boolean;
}

export interface CommentEntry {
  author?: string;
  text: string;
  runs?: TextRun[];
  /** ISO date-time, for threaded comments. */
  date?: string;
}

export interface ConditionalFormat {
  ranges: MergeRange[];
  rules: CfRule[];
}

/** A threshold for colour scales, data bars and icon sets. */
export interface Cfvo {
  type: 'min' | 'max' | 'num' | 'percent' | 'percentile' | 'formula' | 'autoMin' | 'autoMax';
  value?: string;
  /** Icon sets: the value must be >= the threshold (true) or > it (false). */
  gte: boolean;
}

export interface CfRule {
  type: string;
  priority: number;
  stopIfTrue: boolean;
  dxf?: number;
  operator?: string;
  formulas: string[];
  text?: string;
  rank?: number;
  percent?: boolean;
  bottom?: boolean;
  aboveAverage?: boolean;
  equalAverage?: boolean;
  stdDev?: number;
  timePeriod?: string;
  colorScale?: { cfvo: Cfvo[]; colors: string[] };
  dataBar?: {
    cfvo: Cfvo[];
    color: string;
    negativeColor?: string;
    borderColor?: string;
    gradient: boolean;
    showValue: boolean;
    minLength: number;
    maxLength: number;
  };
  iconSet?: { set: string; cfvo: Cfvo[]; reverse: boolean; showValue: boolean };
}

/** What conditional formatting does to one cell. */
export interface CfResult {
  style?: DiffStyle;
  /** Background from a colour scale. */
  scaleColor?: string;
  /** Bar from `start` to `end` as fractions of the cell width (start > 0 when there are negatives). */
  dataBar?: { start: number; end: number; color: string; gradient: boolean; borderColor?: string; negative: boolean };
  icon?: { set: string; index: number };
  /** False when the data bar / icon set hides the value. */
  showValue?: boolean;
  /** Text re-formatted with the rule's number format, and that format's colour. */
  text?: string;
  textColor?: string;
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
  kind: 'chart' | 'image' | 'placeholder' | 'shapes';
  /** Shapes / text boxes / groups, positioned inside `frame` (their own coordinates, px). */
  elements?: import('../pptx/types').SlideElement[];
  frame?: { x: number; y: number; w: number; h: number };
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
