/**
 * Word document model produced by `parseDocx`. All lengths are CSS pixels and font sizes points,
 * already resolved through styles, numbering and themes, so renderers only map them to CSS.
 */

export interface DocxDocument {
  sections: DocxSection[];
  /** Footnote / endnote bodies in reference order. */
  notes: DocxNote[];
  /** Embedded media by package path. */
  media: Map<string, { bytes: Uint8Array; mime: string }>;
  /** Default tab stop width (px). */
  defaultTabStop: number;
  /** Page background colour (w:background). */
  background?: string;
  /** Features present in the file that this version does not render. */
  unsupported: string[];
}

export interface PageSetup {
  width: number;
  height: number;
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
  /** Distance from the page edge to the header / footer. */
  headerDistance: number;
  footerDistance: number;
  columns: number;
}

export interface HeaderFooterSet {
  default?: Block[];
  first?: Block[];
  even?: Block[];
}

export interface DocxSection {
  page: PageSetup;
  blocks: Block[];
  headers: HeaderFooterSet;
  footers: HeaderFooterSet;
  /** Use the "first" header/footer on the section's first page. */
  titlePage: boolean;
  /** False for continuous section breaks. */
  startsNewPage: boolean;
}

export interface DocxNote {
  kind: 'footnote' | 'endnote';
  label: string;
  blocks: Block[];
}

export type Block = Paragraph | Table | PageBreak;

export interface PageBreak {
  type: 'pageBreak';
}

export interface BorderLine {
  /** CSS border style. */
  style: 'solid' | 'double' | 'dotted' | 'dashed' | 'none';
  width: number;
  color: string;
}

export interface Borders {
  top?: BorderLine;
  right?: BorderLine;
  bottom?: BorderLine;
  left?: BorderLine;
}

export type LineSpacing = { rule: 'auto'; multiple: number } | { rule: 'exact' | 'atLeast'; px: number };

export interface TabStopDef {
  /** Position in px from the left edge of the text column. */
  pos: number;
  align: 'left' | 'center' | 'right' | 'decimal' | 'bar';
  leader?: 'dot' | 'hyphen' | 'underscore' | 'middleDot' | 'heavy';
}

export interface ParagraphStyle {
  align?: 'left' | 'center' | 'right' | 'justify';
  indentLeft: number;
  indentRight: number;
  /** Positive = first-line indent, negative = hanging indent. */
  firstLine: number;
  spaceBefore: number;
  spaceAfter: number;
  line?: LineSpacing;
  shading?: string;
  borders?: Borders;
  rtl?: boolean;
  /** Custom tab stops, sorted by position. Default stops continue after the last one. */
  tabs?: TabStopDef[];
  /** Keep at least two lines together at page breaks (widow/orphan control). */
  widowControl: boolean;
  /** Keep the paragraph on one page. */
  keepLines?: boolean;
}

export interface RunStyle {
  fontFamily?: string;
  /** Points. */
  size?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: 'single' | 'double' | 'dotted' | 'dashed' | 'wavy' | 'thick';
  underlineColor?: string;
  strike?: boolean;
  doubleStrike?: boolean;
  color?: string;
  highlight?: string;
  shading?: string;
  vertAlign?: 'superscript' | 'subscript';
  caps?: boolean;
  smallCaps?: boolean;
  /** Letter spacing in px. */
  spacing?: number;
  hidden?: boolean;
}

export interface Paragraph {
  type: 'paragraph';
  styleId?: string;
  style: ParagraphStyle;
  /** Run properties of the paragraph mark: sets the height of empty paragraphs. */
  markStyle: RunStyle;
  inlines: Inline[];
  /** List number or bullet. */
  marker?: { text: string; style: RunStyle; suffix: 'tab' | 'space' | 'nothing' };
  headingLevel?: number;
  keepNext?: boolean;
  pageBreakBefore?: boolean;
  /** Bookmark names starting in this paragraph (link targets). */
  anchors?: string[];
}

export type Inline = TextInline | LineBreak | TabStop | ImageInline | LinkInline | NoteRef | FieldInline | Placeholder | TextBox | ChartInline;

export interface ChartInline extends Floating {
  type: 'chart';
  width: number;
  height: number;
  chart: import('../chart/types').ChartModel;
}

export interface TextInline {
  type: 'text';
  text: string;
  style: RunStyle;
}

export interface LineBreak {
  type: 'break';
}

export interface TabStop {
  type: 'tab';
  style: RunStyle;
}

export interface Floating {
  /** How the object sits in the text: inline, floated to a side, or on its own line. */
  wrap: 'inline' | 'left' | 'right' | 'block';
}

export interface ImageInline extends Floating {
  type: 'image';
  /** Package path of the image; look it up in `DocxDocument.media`. */
  src: string;
  width: number;
  height: number;
  alt?: string;
}

export interface LinkInline {
  type: 'link';
  /** External URL, or "#bookmark" for internal links. */
  href: string;
  children: Inline[];
}

export interface NoteRef {
  type: 'noteRef';
  kind: 'footnote' | 'endnote';
  label: string;
  style: RunStyle;
}

export interface FieldInline {
  type: 'field';
  field: 'page' | 'pages';
  style: RunStyle;
}

/** Something we can't draw yet (chart, SmartArt, EMF/WMF, OLE object): keeps the layout size. */
export interface Placeholder extends Floating {
  type: 'placeholder';
  label: string;
  width: number;
  height: number;
}

export interface TextBox extends Floating {
  type: 'textbox';
  width: number;
  height: number;
  blocks: Block[];
  fill?: string;
  border?: BorderLine;
}

export interface Table {
  type: 'table';
  /** Grid column widths (px). */
  columns: number[];
  align?: 'left' | 'center' | 'right';
  indent: number;
  rows: TableRow[];
}

export interface TableRow {
  height?: { px: number; rule: 'atLeast' | 'exact' };
  /** Repeat as a header row on each page. */
  header: boolean;
  cells: TableCell[];
}

export interface TableCell {
  colSpan: number;
  rowSpan: number;
  blocks: Block[];
  shading?: string;
  borders: Borders;
  vAlign: 'top' | 'middle' | 'bottom';
  padding: { top: number; right: number; bottom: number; left: number };
}
