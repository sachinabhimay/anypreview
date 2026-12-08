import { attr, boolAttr, element, elements, numAttr, type XmlElement } from '../xml/parse';
import { resolveColor, type ColorContext } from './colors';
import { builtinFormat } from './numfmt';
import { readTableStyles } from './tables';
import type { BorderEdge, BorderStyle, CellStyle, DiffStyle, Fill, FontStyle, TableStyleElements } from './types';

export const FALLBACK_FONT: FontStyle = {
  name: 'Calibri',
  size: 11,
  bold: false,
  italic: false,
  underline: 'none',
  strike: false,
};

/** On/off font flags like <b/> or <b val="0"/>. */
function flag(el: XmlElement | undefined, local: string): boolean | undefined {
  const child = element(el, local);
  if (!child) return undefined;
  return boolAttr(child, 'val', true);
}

/** Parse a <font> or a rich-text <rPr>. Only properties present in the XML are returned. */
export function readFont(el: XmlElement | undefined, ctx: ColorContext): Partial<FontStyle> {
  if (!el) return {};
  const out: Partial<FontStyle> = {};
  const name = attr(element(el, 'name') ?? element(el, 'rFont'), 'val');
  if (name) out.name = name;
  const size = numAttr(element(el, 'sz'), 'val');
  if (size) out.size = size;
  const b = flag(el, 'b');
  if (b !== undefined) out.bold = b;
  const i = flag(el, 'i');
  if (i !== undefined) out.italic = i;
  const s = flag(el, 'strike');
  if (s !== undefined) out.strike = s;
  const u = element(el, 'u');
  if (u) {
    const v = attr(u, 'val') ?? 'single';
    out.underline = v === 'none' ? 'none' : v.startsWith('double') ? 'double' : 'single';
  }
  const color = resolveColor(element(el, 'color'), ctx);
  if (color) out.color = color;
  const va = attr(element(el, 'vertAlign'), 'val');
  if (va === 'superscript' || va === 'subscript') out.vertAlign = va;
  return out;
}

function readFill(el: XmlElement | undefined, ctx: ColorContext): Fill | undefined {
  if (!el) return undefined;
  const pattern = element(el, 'patternFill');
  if (pattern) {
    const type = attr(pattern, 'patternType') ?? (element(pattern, 'fgColor') ? 'solid' : 'none');
    if (type === 'none') return undefined;
    const fg = resolveColor(element(pattern, 'fgColor'), ctx);
    const bg = resolveColor(element(pattern, 'bgColor'), ctx);
    if (type === 'solid') return fg ? { color: fg } : undefined;
    const color = fg ?? bg;
    return color ? { color, pattern: type } : undefined;
  }
  const gradient = element(el, 'gradientFill');
  if (gradient) {
    const stops = elements(gradient, 'stop')
      .map((s) => ({ pos: Number(attr(s, 'position') ?? 0), color: resolveColor(element(s, 'color'), ctx) }))
      .filter((s): s is { pos: number; color: string } => !!s.color);
    if (!stops.length) return undefined;
    const list = stops.map((s) => `${s.color} ${Math.round(s.pos * 100)}%`).join(', ');
    const css =
      attr(gradient, 'type') === 'path'
        ? `radial-gradient(circle, ${list})`
        : `linear-gradient(${(numAttr(gradient, 'degree') ?? 0) + 90}deg, ${list})`;
    return { gradient: css, color: stops[0]!.color };
  }
  return undefined;
}

const BORDER_STYLES = new Set<BorderStyle>([
  'thin', 'medium', 'thick', 'dashed', 'dotted', 'double', 'hair', 'mediumDashed',
  'dashDot', 'mediumDashDot', 'dashDotDot', 'mediumDashDotDot', 'slantDashDot',
]);

function readEdge(el: XmlElement | undefined, ctx: ColorContext): BorderEdge | undefined {
  const style = attr(el, 'style') as BorderStyle | undefined;
  if (!style || !BORDER_STYLES.has(style)) return undefined;
  return { style, color: resolveColor(element(el, 'color'), ctx) ?? '#000000' };
}

function readBorder(el: XmlElement | undefined, ctx: ColorContext): CellStyle['border'] {
  if (!el) return {};
  return {
    top: readEdge(element(el, 'top'), ctx),
    right: readEdge(element(el, 'right') ?? element(el, 'end'), ctx),
    bottom: readEdge(element(el, 'bottom'), ctx),
    left: readEdge(element(el, 'left') ?? element(el, 'start'), ctx),
  };
}

/** A conditional-formatting <dxf>. Solid fills there put the colour in bgColor, not fgColor. */
function readDxf(el: XmlElement, numFmts: Map<number, string>, ctx: ColorContext): DiffStyle {
  const out: DiffStyle = {};
  const font = readFont(element(el, 'font'), ctx);
  if (Object.keys(font).length) out.font = font;
  const pattern = element(element(el, 'fill'), 'patternFill');
  if (pattern) {
    const type = attr(pattern, 'patternType') ?? 'solid';
    const color = resolveColor(element(pattern, 'bgColor'), ctx) ?? resolveColor(element(pattern, 'fgColor'), ctx);
    if (type !== 'none' && color) out.fill = { color };
  } else {
    const fill = readFill(element(el, 'fill'), ctx);
    if (fill) out.fill = fill;
  }
  const border = readBorder(element(el, 'border'), ctx);
  if (border.top || border.right || border.bottom || border.left) out.border = border;
  const nf = element(el, 'numFmt');
  if (nf) {
    const id = numAttr(nf, 'numFmtId') ?? 0;
    out.numFmt = attr(nf, 'formatCode') ?? numFmts.get(id) ?? builtinFormat(id);
  }
  return out;
}

export interface StyleSheet {
  styles: CellStyle[];
  dxfs: DiffStyle[];
  defaultFont: FontStyle;
  /** Custom table styles, by name. */
  tableStyles: Map<string, TableStyleElements>;
  /** Shared by rich-text parsing. */
  ctx: ColorContext;
}

/** Turn styles.xml into one fully-resolved CellStyle per cellXfs entry. */
export function readStyles(doc: XmlElement | undefined, ctx: ColorContext): StyleSheet {
  const numFmts = new Map<number, string>();
  for (const nf of elements(element(doc, 'numFmts'), 'numFmt')) {
    const id = numAttr(nf, 'numFmtId');
    const code = attr(nf, 'formatCode');
    if (id !== undefined && code !== undefined) numFmts.set(id, code);
  }
  const fontEls = elements(element(doc, 'fonts'), 'font');
  const baseFont: FontStyle = { ...FALLBACK_FONT, ...readFont(fontEls[0], ctx) };
  const fonts = fontEls.map((f) => ({ ...FALLBACK_FONT, ...readFont(f, ctx) }) as FontStyle);
  const fills = elements(element(doc, 'fills'), 'fill').map((f) => readFill(f, ctx));
  const borders = elements(element(doc, 'borders'), 'border').map((b) => readBorder(b, ctx));

  const xfs = elements(element(doc, 'cellXfs'), 'xf');
  const styles: CellStyle[] = xfs.map((xf) => {
    const fmtId = numAttr(xf, 'numFmtId') ?? 0;
    const al = element(xf, 'alignment');
    return {
      font: fonts[numAttr(xf, 'fontId') ?? 0] ?? baseFont,
      fill: fills[numAttr(xf, 'fillId') ?? 0],
      border: borders[numAttr(xf, 'borderId') ?? 0] ?? {},
      numFmt: numFmts.get(fmtId) ?? builtinFormat(fmtId),
      align: {
        horizontal: attr(al, 'horizontal') as CellStyle['align']['horizontal'],
        vertical: attr(al, 'vertical') as CellStyle['align']['vertical'],
        wrap: boolAttr(al, 'wrapText'),
        indent: numAttr(al, 'indent') ?? 0,
        rotation: numAttr(al, 'textRotation') ?? 0,
        shrink: boolAttr(al, 'shrinkToFit'),
      },
    };
  });
  if (!styles.length) {
    styles.push({ font: baseFont, border: {}, numFmt: 'General', align: { wrap: false, indent: 0, rotation: 0, shrink: false } });
  }
  const dxfEls = elements(element(doc, 'dxfs'), 'dxf');
  const dxfs = dxfEls.map((d) => readDxf(d, numFmts, ctx));
  const tableStyles = readTableStyles(doc, dxfs, dxfEls, ctx);
  return { styles, dxfs, defaultFont: baseFont, tableStyles, ctx };
}
