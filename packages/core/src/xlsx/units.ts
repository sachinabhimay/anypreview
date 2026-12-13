/** Excel's sizes → CSS pixels, shared by the .xlsx, .xls and .ods readers. */
import type { FontStyle } from './types';

export const ptToPx = (pt: number) => Math.round((pt * 4) / 3);

/** Approximate maximum digit width (px) of the workbook's default font. */
export const maxDigitWidth = (font: FontStyle) => Math.max(5, Math.round(font.size * 0.64));

/** Excel column width (characters) → CSS pixels, per ECMA-376 §18.3.1.13 (.xls widths are the same unit). */
export const widthToPx = (chars: number, mdw: number) => Math.trunc(((256 * chars + Math.trunc(128 / mdw)) / 256) * mdw);

/** A default column width given as whole characters (`baseColWidth`) → CSS pixels, padding and gridline included. */
export const baseWidthToPx = (chars: number, mdw: number) => chars * mdw + 2 * Math.ceil(mdw / 4) + 1 + 4;
