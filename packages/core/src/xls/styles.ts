/** Fonts, colours and cell formats (FONT, PALETTE, XF records) → the workbook model's styles. */
import { builtinFormat } from '../xlsx/numfmt';
import type { BorderEdge, BorderStyle, CellStyle, Fill, FontStyle } from '../xlsx/types';
import { need, readString, u16, u32 } from './biff';
import type { Globals } from './globals';

export const FALLBACK_FONT: FontStyle = { name: 'Arial', size: 10, bold: false, italic: false, underline: 'none', strike: false };

const BORDERS: Array<BorderStyle | undefined> = [
  undefined,
  'thin',
  'medium',
  'dashed',
  'dotted',
  'thick',
  'double',
  'hair',
  'mediumDashed',
  'dashDot',
  'mediumDashDot',
  'dashDotDot',
  'mediumDashDotDot',
  'slantDashDot',
];
const PATTERNS = [
  'none',
  'solid',
  'mediumGray',
  'darkGray',
  'lightGray',
  'darkHorizontal',
  'darkVertical',
  'darkDown',
  'darkUp',
  'darkGrid',
  'darkTrellis',
  'lightHorizontal',
  'lightVertical',
  'lightDown',
  'lightUp',
  'lightGrid',
  'lightTrellis',
  'gray125',
  'gray0625',
];
const H_ALIGN: Array<CellStyle['align']['horizontal']> = [undefined, 'left', 'center', 'right', 'fill', 'justify', 'centerContinuous', 'distributed'];
const V_ALIGN: Array<CellStyle['align']['vertical']> = ['top', 'center', undefined, 'justify', 'distributed'];

/** BIFF8 font index: index 4 is never written, so indexes above it are one off. */
export const fontAt = (fonts: readonly FontStyle[], ifnt: number): FontStyle | undefined => fonts[ifnt >= 4 ? ifnt - 1 : ifnt];

/** An indexed colour as #rrggbb; system and automatic colours (64 and up) are undefined. */
export function icvColor(palette: string[], icv: number): string | undefined {
  const hex = icv < 64 ? palette[icv] : undefined;
  return hex ? `#${hex.toLowerCase()}` : undefined;
}

export function readFont(d: Uint8Array, palette: string[]): FontStyle {
  need(d, 16);
  const grbit = u16(d, 2);
  const uls = d[10]!;
  const sss = u16(d, 8);
  const font: FontStyle = {
    name: readString(d, 14, false).text || FALLBACK_FONT.name,
    size: u16(d, 0) / 20 || FALLBACK_FONT.size,
    bold: u16(d, 6) >= 600,
    italic: (grbit & 0x02) !== 0,
    underline: uls === 0 ? 'none' : uls === 2 || uls === 0x22 ? 'double' : 'single',
    strike: (grbit & 0x08) !== 0,
  };
  const color = icvColor(palette, u16(d, 4));
  if (color) font.color = color;
  if (sss === 1) font.vertAlign = 'superscript';
  else if (sss === 2) font.vertAlign = 'subscript';
  return font;
}

/** An XF record (MS-XLS 2.4.353) → a resolved cell style. Cell XFs carry their full formatting. */
export function readXf(d: Uint8Array, g: Pick<Globals, 'palette' | 'formats'>, fonts: FontStyle[]): CellStyle {
  need(d, 20);
  const ifmt = u16(d, 2);
  const align = d[6]!;
  const indent = d[8]!;
  const b1 = u32(d, 10);
  const b2 = u32(d, 14);
  const fill = u16(d, 18);
  const edge = (style: number, icv: number): BorderEdge | undefined => {
    const s = BORDERS[style];
    return s ? { style: s, color: icvColor(g.palette, icv) ?? '#000000' } : undefined;
  };
  const style: CellStyle = {
    font: fontAt(fonts, u16(d, 0)) ?? fonts[0] ?? FALLBACK_FONT,
    border: {
      left: edge(b1 & 0xf, (b1 >>> 16) & 0x7f),
      right: edge((b1 >>> 4) & 0xf, (b1 >>> 23) & 0x7f),
      top: edge((b1 >>> 8) & 0xf, b2 & 0x7f),
      bottom: edge((b1 >>> 12) & 0xf, (b2 >>> 7) & 0x7f),
    },
    numFmt: g.formats.get(ifmt) ?? builtinFormat(ifmt),
    align: {
      horizontal: H_ALIGN[align & 7],
      vertical: V_ALIGN[(align >>> 4) & 7],
      wrap: (align & 0x08) !== 0,
      indent: indent & 0x0f,
      rotation: d[7]!,
      shrink: (indent & 0x10) !== 0,
    },
  };
  const pattern = (b2 >>> 26) & 0x3f;
  if (pattern > 0) {
    const fore = icvColor(g.palette, fill & 0x7f);
    const back = icvColor(g.palette, (fill >>> 7) & 0x7f);
    const f: Fill | undefined = pattern === 1 ? (fore ? { color: fore } : undefined) : (fore ?? back) ? { color: (fore ?? back)!, pattern: PATTERNS[pattern] ?? 'solid' } : undefined;
    if (f) style.fill = f;
  }
  return style;
}

/** Shows something in an empty cell: a fill or a border (a blank cell with only a font shows nothing). */
export const visible = (s: CellStyle | undefined) => !!s && !!(s.fill || s.border.top || s.border.right || s.border.bottom || s.border.left);

/** The style of a cell whose own format cannot be read. */
export function plainStyle(font: FontStyle): CellStyle {
  return { font, border: {}, numFmt: 'General', align: { wrap: false, indent: 0, rotation: 0, shrink: false } };
}
