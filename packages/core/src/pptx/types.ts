/**
 * Presentation model produced by `parsePptx`. Positions and sizes are CSS pixels in slide
 * coordinates; text sizes are points. Layout / master / theme inheritance is already resolved.
 */

export interface Presentation {
  /** Slide size in px. */
  width: number;
  height: number;
  slides: Slide[];
  /** Embedded media by package path. */
  media: Map<string, { bytes: Uint8Array; mime: string }>;
  unsupported: string[];
}

export interface Slide {
  number: number;
  hidden: boolean;
  background?: ShapeFill;
  /** Master and layout decorations first, then the slide's own content, in drawing order. */
  elements: SlideElement[];
  notes?: string;
  /** Text of the slide's title placeholder, if it has one. */
  title?: string;
  /** How the slide enters in a slideshow. */
  transition?: SlideTransition;
}

export interface SlideTransition {
  /** fade, push, wipe, cover, pull, split, zoom, cut, … (the transition element's name). */
  type: string;
  /** l / r / u / d (and lu, rd, … for some types), or in / out for split and zoom. */
  dir?: string;
  durationMs: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Clockwise degrees. */
  rotation: number;
  flipH: boolean;
  flipV: boolean;
  /**
   * The shape's id on its slide (`cNvPr id` in PowerPoint, `draw:id` / `xml:id` in ODP), as text.
   * A SmartArt diagram's drawn shapes use their `modelId`, e.g. `{6A0C…}`.
   */
  shapeId?: string;
  /** The shape's name (`cNvPr name`, e.g. "Title 1"; `draw:name` in ODP). */
  shapeName?: string;
  /** Drawn from the slide's master or layout, not the slide itself. */
  inherited?: boolean;
}

export type SlideElement = ShapeElement | PictureElement | TableElement | GroupElement | PlaceholderElement | ChartElement;

export interface ChartElement extends Box {
  type: 'chart';
  chart: import('../chart/types').ChartModel;
}

export interface GradientStop {
  /** 0..1 */
  pos: number;
  color: string;
}

export type ShapeFill =
  | { type: 'none' }
  | { type: 'solid'; color: string }
  | { type: 'gradient'; stops: GradientStop[]; /** CSS degrees */ angle: number; radial: boolean }
  | { type: 'image'; src: string; /** stretch or tile */ mode: 'stretch' | 'tile' };

export interface LineEnd {
  type: 'triangle' | 'stealth' | 'diamond' | 'oval' | 'arrow';
  size: number;
}

export interface Line {
  color: string;
  width: number;
  dash?: number[];
  cap?: 'round' | 'square' | 'butt';
  head?: LineEnd;
  tail?: LineEnd;
}

export interface Shadow {
  color: string;
  blur: number;
  dx: number;
  dy: number;
}

export interface ShapeElement extends Box {
  type: 'shape';
  name?: string;
  /** SVG path data in the shape's own box (0..w, 0..h). Several sub-paths are allowed. */
  path: GeometryPath[];
  fill: ShapeFill;
  line?: Line;
  shadow?: Shadow;
  text?: TextBody;
  /** Hyperlink on the whole shape. */
  link?: string;
}

export interface GeometryPath {
  d: string;
  /** Whether this sub-path is filled / stroked (custom geometry can turn either off). */
  fill: boolean;
  stroke: boolean;
}

export interface PictureElement extends Box {
  type: 'picture';
  src: string;
  alt?: string;
  /** Fractions of the image cropped from each side. */
  crop: { l: number; t: number; r: number; b: number };
  line?: Line;
  /** Clip outline for non-rectangular picture frames. */
  path?: GeometryPath[];
  /** A video or sound played from this picture (the picture is its poster / icon). */
  media?: { kind: 'video' | 'audio'; src?: string; url?: string; mime?: string };
}

export interface TableCellBorder {
  color: string;
  width: number;
}

export interface SlideTableCell {
  text: TextBody;
  fill?: ShapeFill;
  borders: { l?: TableCellBorder; r?: TableCellBorder; t?: TableCellBorder; b?: TableCellBorder };
  colSpan: number;
  rowSpan: number;
}

export interface TableElement extends Box {
  type: 'table';
  columns: number[];
  rows: Array<{ height: number; cells: Array<SlideTableCell | null> }>;
}

export interface GroupElement extends Box {
  type: 'group';
  children: SlideElement[];
}

/** Chart, SmartArt, OLE or media we can't draw yet; keeps its place on the slide. */
export interface PlaceholderElement extends Box {
  type: 'placeholder';
  label: string;
}

export interface TextBody {
  insets: { l: number; t: number; r: number; b: number };
  anchor: 'top' | 'middle' | 'bottom';
  /** Centre the text block horizontally (anchorCtr). */
  anchorCenter: boolean;
  wrap: boolean;
  vertical?: 'vert' | 'vert270' | 'stacked';
  /** Shrink-on-overflow scale from normAutofit (1 = none). */
  fontScale: number;
  /** Line spacing reduction from normAutofit (0..1). */
  lineReduction: number;
  columns: number;
  paragraphs: TextParagraph[];
}

export interface BulletDef {
  text: string;
  font?: string;
  color?: string;
  /** Relative to the first run's size. */
  sizePct?: number;
}

export interface TextParagraph {
  align: 'left' | 'center' | 'right' | 'justify';
  level: number;
  /** Left margin and first-line indent in px (indent is negative for hanging bullets). */
  marginLeft: number;
  indent: number;
  spaceBefore: number;
  spaceAfter: number;
  /** Line spacing as a multiple of single spacing, or exact points. */
  lineSpacing?: { pct: number } | { pt: number };
  bullet?: BulletDef;
  runs: SlideTextRun[];
  /** Font size of the paragraph end mark (height of empty paragraphs). */
  endSize: number;
  rtl?: boolean;
}

export interface TextRunStyle {
  size: number;
  font?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  highlight?: string;
  /** Superscript / subscript offset in percent. */
  baseline?: number;
  caps?: 'all' | 'small';
  spacing?: number;
}

export interface SlideTextRun extends TextRunStyle {
  text: string;
  link?: string;
  /** Line break run (a:br). */
  isBreak?: boolean;
}
