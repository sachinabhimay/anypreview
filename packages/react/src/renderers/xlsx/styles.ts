/** CSS for spreadsheet cells: fonts, borders and alignment from Excel's cell styles. */
import type { CSSProperties } from 'react';
import type { BorderEdge, Cell, CellStyle, FontStyle } from '@anypreview/core';
import { fontFamily } from '../../fonts';

export function fontCss(font: Partial<FontStyle>): CSSProperties {
  const css: CSSProperties = {};
  if (font.name) css.fontFamily = fontFamily(font.name);
  if (font.size) css.fontSize = `${font.size}pt`;
  if (font.bold !== undefined) css.fontWeight = font.bold ? 700 : 400;
  if (font.italic !== undefined) css.fontStyle = font.italic ? 'italic' : 'normal';
  const deco = [font.underline && font.underline !== 'none' ? 'underline' : '', font.strike ? 'line-through' : ''].filter(Boolean).join(' ');
  if (deco) css.textDecoration = deco;
  if (font.underline === 'double') css.textDecorationStyle = 'double';
  if (font.color) css.color = font.color;
  if (font.vertAlign) {
    css.verticalAlign = font.vertAlign === 'superscript' ? 'super' : 'sub';
    css.fontSize = `${(font.size ?? 11) * 0.7}pt`;
  }
  return css;
}

const BORDER_CSS: Record<BorderEdge['style'], string> = {
  thin: '1px solid',
  hair: '1px dotted',
  medium: '2px solid',
  thick: '3px solid',
  double: '3px double',
  dashed: '1px dashed',
  dotted: '1px dotted',
  mediumDashed: '2px dashed',
  dashDot: '1px dashed',
  mediumDashDot: '2px dashed',
  dashDotDot: '1px dotted',
  mediumDashDotDot: '2px dotted',
  slantDashDot: '2px dashed',
};

export const edgeCss = (e: BorderEdge) => `${BORDER_CSS[e.style]} ${e.color}`;

/** Where two cells share an edge and both define a border, the heavier one is drawn (as Excel does). */
const BORDER_WEIGHT: Record<BorderEdge['style'], number> = {
  hair: 1, dotted: 2, dashDotDot: 3, dashDot: 4, dashed: 5, thin: 6,
  mediumDashDotDot: 7, slantDashDot: 8, mediumDashDot: 9, mediumDashed: 10, medium: 11, thick: 12, double: 13,
};

export function heavier(a: BorderEdge | undefined, b: BorderEdge | undefined): BorderEdge | undefined {
  if (!a) return b;
  if (!b) return a;
  return BORDER_WEIGHT[b.style] > BORDER_WEIGHT[a.style] ? b : a;
}

export function horizontalAlign(style: CellStyle, cell: Cell | undefined): CSSProperties['textAlign'] {
  switch (style.align.horizontal) {
    case 'left':
    case 'fill':
      return 'left';
    case 'center':
    // Center Across Selection is centred across its run by the overflow box (overflow.ts); a
    // cell that can't overflow (a number, say) is centred in its own cell.
    case 'centerContinuous':
    case 'distributed':
      return 'center';
    case 'right':
      return 'right';
    case 'justify':
      return 'justify';
    default:
      // "General": numbers and dates right, booleans and errors centred, text left.
      if (!cell) return 'left';
      if (cell.type === 'number' || cell.type === 'date') return 'right';
      if (cell.type === 'boolean' || cell.type === 'error') return 'center';
      return 'left';
  }
}

/** Static part of a style, shared by every cell using it. */
export function baseCss(style: CellStyle): CSSProperties {
  const css: CSSProperties = { ...fontCss(style.font) };
  if (style.fill?.gradient) css.backgroundImage = style.fill.gradient;
  else if (style.fill?.color) css.backgroundColor = style.fill.color;
  css.verticalAlign = style.align.vertical === 'top' ? 'top' : style.align.vertical === 'center' ? 'middle' : 'bottom';
  css.whiteSpace = style.align.wrap ? 'pre-wrap' : 'pre';
  if (style.align.wrap) css.overflowWrap = 'anywhere';
  if (style.align.indent) {
    const pad = 2 + style.align.indent * 9;
    if (style.align.horizontal === 'right') css.paddingRight = pad;
    else css.paddingLeft = pad;
  }
  return css;
}
