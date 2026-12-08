/**
 * Excel tables (ListObjects): reading `xl/tables/tableN.xml`, custom table styles from styles.xml,
 * the built-in table styles (generated from the theme colours), and the format a table style gives
 * each of its cells.
 */
import { attr, boolAttr, element, elements, numAttr, type XmlElement } from '../xml/parse';
import { applyTint, resolveColor, type ColorContext } from './colors';
import type {
  BorderEdge,
  BorderStyle,
  DiffStyle,
  MergeRange,
  SheetTable,
  TableStyleElement,
  TableStyleElementType,
  TableStyleElements,
} from './types';

/** Table style elements, lowest precedence first: later ones win where they overlap. */
export const TABLE_STYLE_ELEMENTS: readonly TableStyleElementType[] = [
  'wholeTable',
  'firstColumnStripe',
  'secondColumnStripe',
  'firstRowStripe',
  'secondRowStripe',
  'lastColumn',
  'firstColumn',
  'headerRow',
  'totalRow',
  'firstHeaderCell',
  'lastHeaderCell',
  'firstTotalCell',
  'lastTotalCell',
];
const ELEMENT_TYPES = new Set<string>(TABLE_STYLE_ELEMENTS);

// ---------------------------------------------------------------------------------------------
// Built-in styles
//
// Excel's 60 built-in table styles come in nine families of one look each. A family is drawn in a
// neutral variant (text colour dk1 on lt1) and in each of the six accents, so a style is its
// family's recipe applied to one colour. The recipes below follow the published definitions
// (ECMA-376 Part 1, presetTableStyles.xml); colours are theme indexes plus the tints Excel stores.

/** A theme colour with a tint, resolved against the workbook's theme. */
interface Tone {
  theme: number;
  tint?: number;
}

// The tints Excel writes for its built-in styles (its 0..1 scale, quantised to 1/65535).
const LIGHTER_80 = 0.79998168889431442;
const LIGHTER_60 = 0.59999389629810485;
const LIGHTER_40 = 0.39997558519241921;
const LIGHTER_25 = 0.249977111117893;
const LIGHTER_15 = 0.14999847407452621;
const LIGHTER_45 = 0.44999542222357858;
const DARKER_15 = -0.14999847407452621;
const DARKER_25 = -0.249977111117893;
const DARKER_35 = -0.34998626667073579;
const DARKER_50 = -0.499984740745262;

// Theme indexes in Excel's order: lt1, dk1, lt2, dk2, accent1..6.
const LT1 = 0;
const DK1 = 1;
const ACCENT1 = 4;

/** Colours one variant of a family is drawn with. */
interface Palette {
  /** True for the neutral (black and grey) variant. */
  neutral: boolean;
  /** The main colour: the accent, or dk1. */
  main: Tone;
  /** Pale tint for fills and stripes: accent 80% lighter, or lt1 15% darker. */
  pale: Tone;
  /** Stronger tint: accent 60% lighter, or lt1 35% darker. */
  soft: Tone;
  /** Light lines: accent 40% lighter, or dk1. */
  line: Tone;
}

function palette(accent: number | undefined): Palette {
  if (accent === undefined) {
    return {
      neutral: true,
      main: { theme: DK1 },
      pale: { theme: LT1, tint: DARKER_15 },
      soft: { theme: LT1, tint: DARKER_35 },
      line: { theme: DK1 },
    };
  }
  return {
    neutral: false,
    main: { theme: accent },
    pale: { theme: accent, tint: LIGHTER_80 },
    soft: { theme: accent, tint: LIGHTER_60 },
    line: { theme: accent, tint: LIGHTER_40 },
  };
}

/** An element before its colours are resolved. */
interface Recipe {
  bold?: boolean;
  color?: Tone;
  fill?: Tone;
  border?: Partial<Record<'top' | 'right' | 'bottom' | 'left' | 'horizontal' | 'vertical', [BorderStyle, Tone]>>;
}
type Recipes = Partial<Record<TableStyleElementType, Recipe>>;

const WHITE: Tone = { theme: LT1 };
const BLACK: Tone = { theme: DK1 };
const box = (style: BorderStyle, tone: Tone) => ({
  top: [style, tone] as [BorderStyle, Tone],
  right: [style, tone] as [BorderStyle, Tone],
  bottom: [style, tone] as [BorderStyle, Tone],
  left: [style, tone] as [BorderStyle, Tone],
});
const stripes = (fill: Tone): Recipes => ({ firstRowStripe: { fill }, firstColumnStripe: { fill } });
const boldColumns = (color: Tone): Recipes => ({ firstColumn: { bold: true, color }, lastColumn: { bold: true, color } });

/** Light 1–7: accent-coloured text, lines above and below the table and under the header. */
function light1(p: Palette): Recipes {
  const text = p.neutral ? BLACK : { ...p.main, tint: DARKER_25 };
  return {
    wholeTable: { color: text, border: { top: ['thin', p.main], bottom: ['thin', p.main] } },
    headerRow: { bold: true, color: text, border: { bottom: ['thin', p.main] } },
    totalRow: { bold: true, color: text, border: { top: ['thin', p.main] } },
    ...boldColumns(text),
    ...stripes(p.pale),
  };
}

/** Light 8–14: filled header, outlined table, stripes drawn as lines. */
function light8(p: Palette): Recipes {
  return {
    wholeTable: { color: BLACK, border: box('thin', p.main) },
    headerRow: { bold: true, color: WHITE, fill: p.main },
    totalRow: { bold: true, color: BLACK, border: { top: ['double', p.main] } },
    ...boldColumns(BLACK),
    firstRowStripe: { border: { top: ['thin', p.main] } },
    secondRowStripe: { border: { top: ['thin', p.main] } },
    firstColumnStripe: { border: { left: ['thin', p.main] } },
    secondColumnStripe: { border: { left: ['thin', p.main] } },
  };
}

/** Light 15–21: full grid in the accent, pale stripes. */
function light15(p: Palette): Recipes {
  return {
    wholeTable: { color: BLACK, border: { ...box('thin', p.main), horizontal: ['thin', p.main], vertical: ['thin', p.main] } },
    headerRow: { bold: true, color: BLACK, border: { bottom: ['medium', p.main] } },
    totalRow: { bold: true, color: BLACK, border: { top: ['double', p.main] } },
    ...boldColumns(BLACK),
    ...stripes(p.pale),
  };
}

/** Medium 1–7 (Medium2 is Excel's default): filled header, light row lines, pale stripes. */
function medium1(p: Palette): Recipes {
  return {
    wholeTable: { color: BLACK, border: { ...box('thin', p.line), horizontal: ['thin', p.line] } },
    headerRow: { bold: true, color: WHITE, fill: p.main },
    totalRow: { bold: true, color: BLACK, border: { top: ['double', p.main] } },
    ...boldColumns(BLACK),
    ...stripes(p.pale),
  };
}

/** Medium 8–14: pale body with white grid lines; header, totals and first/last columns filled. */
function medium8(p: Palette): Recipes {
  const strong: Recipe = { bold: true, color: WHITE, fill: p.main };
  return {
    wholeTable: { color: BLACK, fill: p.pale, border: { horizontal: ['thin', WHITE], vertical: ['thin', WHITE] } },
    headerRow: { ...strong, border: { bottom: ['thick', WHITE] } },
    totalRow: { ...strong, border: { top: ['thick', WHITE] } },
    firstColumn: strong,
    lastColumn: strong,
    ...stripes(p.soft),
  };
}

/** Medium 15–21: heavy rules above and below, filled header, grey stripes (the neutral one adds a grid). */
function medium15(p: Palette): Recipes {
  const strong: Recipe = { bold: true, color: WHITE, fill: p.main };
  const border: Recipe['border'] = { top: ['medium', BLACK], bottom: ['medium', BLACK] };
  if (p.neutral) Object.assign(border, { left: ['thin', BLACK], right: ['thin', BLACK], horizontal: ['thin', BLACK], vertical: ['thin', BLACK] });
  return {
    wholeTable: { color: BLACK, border },
    headerRow: { ...strong, border: { bottom: ['medium', BLACK] } },
    totalRow: { border: { top: ['double', BLACK] } },
    firstColumn: strong,
    lastColumn: strong,
    ...stripes({ theme: LT1, tint: DARKER_15 }),
  };
}

/** Medium 22–28: pale body with a light grid, bold header, stronger stripes. */
function medium22(p: Palette): Recipes {
  return {
    wholeTable: { color: BLACK, fill: p.pale, border: { ...box('thin', p.line), horizontal: ['thin', p.line], vertical: ['thin', p.line] } },
    headerRow: { bold: true, color: BLACK },
    totalRow: { bold: true, color: BLACK, border: { top: ['medium', p.main] } },
    ...boldColumns(BLACK),
    ...stripes(p.soft),
  };
}

/** Dark 1–7: dark body, black header, darker totals and first/last columns, white text. */
function dark1(p: Palette): Recipes {
  const body = p.neutral ? { theme: DK1, tint: LIGHTER_45 } : p.main;
  const shade = p.neutral ? { theme: DK1, tint: LIGHTER_25 } : { ...p.main, tint: DARKER_25 };
  const total = p.neutral ? { theme: DK1, tint: LIGHTER_15 } : { ...p.main, tint: DARKER_50 };
  return {
    wholeTable: { color: WHITE, fill: body },
    headerRow: { bold: true, color: WHITE, fill: BLACK, border: { bottom: ['medium', WHITE] } },
    totalRow: { bold: true, color: WHITE, fill: total, border: { top: ['medium', WHITE] } },
    firstColumn: { bold: true, color: WHITE, fill: shade, border: { right: ['medium', WHITE] } },
    lastColumn: { bold: true, color: WHITE, fill: shade, border: { left: ['medium', WHITE] } },
    ...stripes(shade),
  };
}

/** Dark 8–11: pale body with its stripes in one colour, header filled in a second. */
function dark8(body: Palette, header: Tone): Recipes {
  return {
    wholeTable: { fill: body.pale },
    headerRow: { color: WHITE, fill: header },
    totalRow: { bold: true, color: BLACK, border: { top: ['double', BLACK] } },
    ...boldColumns(BLACK),
    ...stripes(body.soft),
  };
}

/** Accent theme index for variant `v` of a seven-style family (0 neutral, 1..6 accents). */
const variant = (v: number) => palette(v === 0 ? undefined : ACCENT1 + v - 1);

function builtinRecipes(name: string): Recipes | undefined {
  const m = /^TableStyle(Light|Medium|Dark)(\d{1,2})$/.exec(name);
  if (!m) return undefined;
  const n = Number(m[2]);
  const family = (first: number, recipe: (p: Palette) => Recipes) => recipe(variant(n - first));
  if (m[1] === 'Light') {
    if (n >= 1 && n <= 7) return family(1, light1);
    if (n >= 8 && n <= 14) return family(8, light8);
    if (n >= 15 && n <= 21) return family(15, light15);
  } else if (m[1] === 'Medium') {
    if (n >= 1 && n <= 7) return family(1, medium1);
    if (n >= 8 && n <= 14) return family(8, medium8);
    if (n >= 15 && n <= 21) return family(15, medium15);
    if (n >= 22 && n <= 28) return family(22, medium22);
  } else {
    if (n >= 1 && n <= 7) return family(1, dark1);
    // Dark 8: neutral body, black header. Dark 9–11: accent pairs (1, 2), (3, 4), (5, 6).
    if (n === 8) return dark8(palette(undefined), BLACK);
    if (n >= 9 && n <= 11) {
      const first = ACCENT1 + (n - 9) * 2;
      return dark8(palette(first), { theme: first + 1 });
    }
  }
  return undefined;
}

function tone(t: Tone, theme: string[]): string {
  const hex = theme[t.theme] ?? '000000';
  return `#${applyTint(hex.toUpperCase(), t.tint ?? 0).toLowerCase()}`;
}

/** Elements of a built-in table style (`TableStyleMedium2`…) in the given theme colours, or undefined. */
export function builtinTableStyle(name: string, theme: string[]): TableStyleElements | undefined {
  const recipes = builtinRecipes(name);
  if (!recipes) return undefined;
  const out: TableStyleElements = {};
  for (const [type, r] of Object.entries(recipes) as Array<[TableStyleElementType, Recipe]>) {
    const el: TableStyleElement = {};
    if (r.bold !== undefined || r.color) {
      el.font = {};
      if (r.bold) el.font.bold = true;
      if (r.color) el.font.color = tone(r.color, theme);
    }
    if (r.fill) el.fill = { color: tone(r.fill, theme) };
    if (r.border) {
      el.border = {};
      for (const [side, [style, t]] of Object.entries(r.border) as Array<[keyof NonNullable<Recipe['border']>, [BorderStyle, Tone]]>) {
        el.border[side] = { style, color: tone(t, theme) };
      }
    }
    out[type] = el;
  }
  return out;
}

/** Names of all built-in table styles. */
export const BUILTIN_TABLE_STYLES: readonly string[] = [
  ...Array.from({ length: 21 }, (_, i) => `TableStyleLight${i + 1}`),
  ...Array.from({ length: 28 }, (_, i) => `TableStyleMedium${i + 1}`),
  ...Array.from({ length: 11 }, (_, i) => `TableStyleDark${i + 1}`),
];

// ---------------------------------------------------------------------------------------------
// Custom styles and table parts

const BORDER_STYLES = new Set<string>([
  'thin', 'medium', 'thick', 'dashed', 'dotted', 'double', 'hair', 'mediumDashed',
  'dashDot', 'mediumDashDot', 'dashDotDot', 'mediumDashDotDot', 'slantDashDot',
]);

function edge(el: XmlElement | undefined, ctx: ColorContext): BorderEdge | undefined {
  const style = attr(el, 'style');
  if (!style || !BORDER_STYLES.has(style)) return undefined;
  return { style: style as BorderStyle, color: resolveColor(element(el, 'color'), ctx) ?? '#000000' };
}

/**
 * Read `<tableStyles>` from styles.xml. Each element points at a `<dxf>`: `dxfs` are those already
 * read (font and fill); the inside borders (horizontal, vertical) are read here from `dxfEls`.
 */
export function readTableStyles(
  doc: XmlElement | undefined,
  dxfs: DiffStyle[],
  dxfEls: XmlElement[],
  ctx: ColorContext,
): Map<string, TableStyleElements> {
  const out = new Map<string, TableStyleElements>();
  for (const ts of elements(element(doc, 'tableStyles'), 'tableStyle')) {
    const name = attr(ts, 'name');
    // A style made only for PivotTables (table="0") isn't offered for tables.
    if (!name || attr(ts, 'table') === '0') continue;
    const els: TableStyleElements = {};
    for (const e of elements(ts, 'tableStyleElement')) {
      const type = attr(e, 'type');
      const id = numAttr(e, 'dxfId');
      if (!type || !ELEMENT_TYPES.has(type)) continue;
      const dxf = id !== undefined ? dxfs[id] : undefined;
      const el: TableStyleElement = {};
      if (dxf?.font) el.font = dxf.font;
      if (dxf?.fill) el.fill = dxf.fill;
      const borderEl = id !== undefined ? element(dxfEls[id], 'border') : undefined;
      if (borderEl) {
        const b: NonNullable<TableStyleElement['border']> = {
          ...dxf?.border,
          horizontal: edge(element(borderEl, 'horizontal'), ctx),
          vertical: edge(element(borderEl, 'vertical'), ctx),
        };
        if (Object.values(b).some(Boolean)) el.border = b;
      }
      const size = numAttr(e, 'size');
      if (size && size > 1) el.size = Math.min(size, 9);
      els[type as TableStyleElementType] = el;
    }
    out.set(name, els);
  }
  return out;
}

/** Read one `<table>` part. `parseRange` turns "A1:D9" into a range. */
export function readTable(
  doc: XmlElement | undefined,
  parseRange: (ref: string) => MergeRange | undefined,
  customStyles: Map<string, TableStyleElements>,
  theme: string[],
): SheetTable | undefined {
  if (!doc) return undefined;
  const ref = parseRange(attr(doc, 'ref') ?? '');
  if (!ref) return undefined;
  const rows = ref.r2 - ref.r1 + 1;
  const headerRowCount = Math.min(numAttr(doc, 'headerRowCount') ?? 1, 1, rows);
  const totalsRowCount = Math.min(numAttr(doc, 'totalsRowCount') ?? 0, 1, rows - headerRowCount);
  const af = element(doc, 'autoFilter');
  const table: SheetTable = {
    name: attr(doc, 'name') ?? '',
    displayName: attr(doc, 'displayName') ?? attr(doc, 'name') ?? '',
    ref,
    headerRowCount,
    totalsRowCount,
    columns: elements(element(doc, 'tableColumns'), 'tableColumn').map((c) => ({ name: attr(c, 'name') ?? '' })),
    autoFilter: !!af && headerRowCount > 0,
    hiddenButtons: elements(af, 'filterColumn')
      .filter((f) => boolAttr(f, 'hiddenButton') || !boolAttr(f, 'showButton', true))
      .map((f) => numAttr(f, 'colId') ?? -1)
      .filter((i) => i >= 0),
  };
  const info = element(doc, 'tableStyleInfo');
  const name = attr(info, 'name');
  if (info && name) {
    table.style = {
      name,
      showFirstColumn: boolAttr(info, 'showFirstColumn'),
      showLastColumn: boolAttr(info, 'showLastColumn'),
      showRowStripes: boolAttr(info, 'showRowStripes'),
      showColumnStripes: boolAttr(info, 'showColumnStripes'),
      elements: customStyles.get(name) ?? builtinTableStyle(name, theme),
    };
  }
  return table;
}

// ---------------------------------------------------------------------------------------------
// Per-cell format

/** What a table style gives one cell: font, fill and the cell's four borders. */
export interface TableCellFormat {
  font?: DiffStyle['font'];
  fill?: DiffStyle['fill'];
  border: { top?: BorderEdge; right?: BorderEdge; bottom?: BorderEdge; left?: BorderEdge };
}

/** A region of the table an element covers, as the cell sees it: which of its edges are outer. */
interface Place {
  top: boolean;
  bottom: boolean;
  left: boolean;
  right: boolean;
}

/** Position of an index in alternating stripes of `a` then `b`: stripe 1 or 2, and its edges. */
function stripe(i: number, last: number, a: number, b: number): { n: 1 | 2; start: boolean; end: boolean } {
  const m = i % (a + b);
  const n = m < a ? 1 : 2;
  const start = m === 0 || m === a;
  const end = m === a - 1 || m === a + b - 1 || i === last;
  return { n, start, end };
}

const formatCache = new WeakMap<SheetTable, Map<string, TableCellFormat | undefined>>();

/**
 * The format the table's style gives cell (r, c), or undefined when the table has no style or the
 * cell is outside it. Elements are laid lowest precedence first; an element's outer borders go on
 * the edges of its region, and its inside borders (horizontal, vertical) between its cells.
 */
export function tableCellFormat(table: SheetTable, r: number, c: number): TableCellFormat | undefined {
  const style = table.style;
  const els = style?.elements;
  const { ref } = table;
  if (!style || !els || r < ref.r1 || r > ref.r2 || c < ref.c1 || c > ref.c2) return undefined;

  const bodyTop = ref.r1 + table.headerRowCount;
  const bodyBottom = ref.r2 - table.totalsRowCount;
  const header = r < bodyTop;
  const total = r > bodyBottom;
  const body = !header && !total;
  const rowStripe = body && style.showRowStripes
    ? stripe(r - bodyTop, bodyBottom - bodyTop, els.firstRowStripe?.size ?? 1, els.secondRowStripe?.size ?? 1)
    : undefined;
  const colStripe = body && style.showColumnStripes
    ? stripe(c - ref.c1, ref.c2 - ref.c1, els.firstColumnStripe?.size ?? 1, els.secondColumnStripe?.size ?? 1)
    : undefined;
  const first = style.showFirstColumn && c === ref.c1;
  const last = style.showLastColumn && c === ref.c2;

  // Everything below depends only on these, so tables with many rows share a few formats.
  const key = [
    header ? 'h' : total ? 't' : 'b',
    r === ref.r1, r === ref.r2, r === bodyTop, r === bodyBottom,
    c === ref.c1, c === ref.c2,
    rowStripe ? `${rowStripe.n}${rowStripe.start}${rowStripe.end}` : '',
    colStripe ? `${colStripe.n}${colStripe.start}${colStripe.end}` : '',
  ].join();
  let cache = formatCache.get(table);
  if (!cache) formatCache.set(table, (cache = new Map()));
  if (cache.has(key)) return cache.get(key);

  const tableCols = { left: c === ref.c1, right: c === ref.c2 };
  const applies: Array<[TableStyleElementType, Place]> = [
    ['wholeTable', { top: r === ref.r1, bottom: r === ref.r2, ...tableCols }],
  ];
  const bodyRows = { top: r === bodyTop, bottom: r === bodyBottom };
  if (colStripe) {
    const p = { ...bodyRows, left: colStripe.start, right: colStripe.end };
    applies.push([colStripe.n === 1 ? 'firstColumnStripe' : 'secondColumnStripe', p]);
  }
  if (rowStripe) {
    const p = { top: rowStripe.start, bottom: rowStripe.end, ...tableCols };
    applies.push([rowStripe.n === 1 ? 'firstRowStripe' : 'secondRowStripe', p]);
  }
  const wholeColumn = { top: r === ref.r1, bottom: r === ref.r2, left: true, right: true };
  if (last) applies.push(['lastColumn', wholeColumn]);
  if (first) applies.push(['firstColumn', wholeColumn]);
  if (header) applies.push(['headerRow', { top: r === ref.r1, bottom: r === bodyTop - 1, ...tableCols }]);
  if (total) applies.push(['totalRow', { top: r === bodyBottom + 1, bottom: r === ref.r2, ...tableCols }]);
  const corner = { top: true, bottom: true, left: true, right: true };
  if (header && first) applies.push(['firstHeaderCell', corner]);
  if (header && last) applies.push(['lastHeaderCell', corner]);
  if (total && first) applies.push(['firstTotalCell', corner]);
  if (total && last) applies.push(['lastTotalCell', corner]);

  const out: TableCellFormat = { border: {} };
  let any = false;
  for (const [type, place] of applies) {
    const el = els[type];
    if (!el) continue;
    any = true;
    if (el.font) out.font = { ...out.font, ...el.font };
    if (el.fill) out.fill = el.fill;
    const b = el.border;
    if (!b) continue;
    const top = place.top ? b.top : b.horizontal;
    const bottom = place.bottom ? b.bottom : b.horizontal;
    const left = place.left ? b.left : b.vertical;
    const right = place.right ? b.right : b.vertical;
    if (top) out.border.top = top;
    if (bottom) out.border.bottom = bottom;
    if (left) out.border.left = left;
    if (right) out.border.right = right;
  }
  const result = any ? out : undefined;
  cache.set(key, result);
  return result;
}

/** The table that cell (r, c) belongs to, if any. */
export function tableAt(tables: SheetTable[], r: number, c: number): SheetTable | undefined {
  for (const t of tables) if (r >= t.ref.r1 && r <= t.ref.r2 && c >= t.ref.c1 && c <= t.ref.c2) return t;
  return undefined;
}
