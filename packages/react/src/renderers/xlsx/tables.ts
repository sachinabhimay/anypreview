/**
 * Cell styles with Excel tables' table styles laid underneath (XL-8). A cell inside a styled table
 * gets a style of its own, made from its cell style over what the table style gives that cell; such
 * styles are made on first use and numbered after the workbook's, so the grid can treat them like
 * any other style index.
 */
import type { CSSProperties } from 'react';
import type { Cell, CellStyle, FontStyle, Sheet, TableCellFormat, Workbook } from '@anypreview/core';
import { tableAt, tableCellFormat } from '@anypreview/core/internal/xlsx/tables';
import { fontString } from './cellFit';
import { baseCss } from './styles';

const FONT_KEYS = ['bold', 'italic', 'underline', 'strike', 'color'] as const;

/**
 * A cell style over a table style's format, as Excel layers them: formatting set on the cell wins.
 * A font property counts as set when it differs from the workbook's default font, a fill or a
 * border edge when the cell has one.
 */
export function layerTableFormat(style: CellStyle, format: TableCellFormat, defaultFont: FontStyle): CellStyle {
  const font: FontStyle = { ...style.font };
  for (const k of FONT_KEYS) {
    const v = format.font?.[k];
    if (v !== undefined && style.font[k] === defaultFont[k]) (font as unknown as Record<string, unknown>)[k] = v;
  }
  const own = style.border;
  return {
    ...style,
    font,
    fill: style.fill ?? format.fill,
    border: {
      top: own.top ?? format.border.top,
      right: own.right ?? format.border.right,
      bottom: own.bottom ?? format.border.bottom,
      left: own.left ?? format.border.left,
    },
  };
}

/** Style indexes for a sheet's cells, with table styles applied. */
export class SheetStyles {
  /** The workbook's styles, then the table-layered ones made so far. */
  readonly styles: CellStyle[];
  /** CSS for each style in `styles`. */
  readonly css: CSSProperties[];
  /** Canvas font string for each style in `styles`. */
  readonly fonts: string[];
  readonly #wb: Workbook;
  readonly #sheet: Sheet;
  readonly #made = new Map<string, number>();
  readonly #formatIds = new Map<TableCellFormat, number>();

  constructor(wb: Workbook, sheet: Sheet) {
    this.#wb = wb;
    this.#sheet = sheet;
    this.styles = [...wb.styles];
    this.css = this.styles.map(baseCss);
    this.fonts = this.styles.map((st) => fontString(st.font));
  }

  /** The style index of cell (r, c): its own, else its row's, else its column's, under any table style. */
  of(r: number, c: number, cell: Cell | undefined): number {
    const sheet = this.#sheet;
    const base = cell?.style ?? sheet.rows.get(r)?.style ?? sheet.cols.get(c)?.style ?? 0;
    if (!sheet.tables.length) return base;
    const table = tableAt(sheet.tables, r, c);
    const format = table && tableCellFormat(table, r, c);
    if (!format) return base;
    // Formats are shared by many cells (see tableCellFormat), so they number well as keys.
    let fid = this.#formatIds.get(format);
    if (fid === undefined) this.#formatIds.set(format, (fid = this.#formatIds.size));
    const key = `${base}:${fid}`;
    let i = this.#made.get(key);
    if (i === undefined) {
      const style = layerTableFormat(this.#wb.styles[base] ?? this.#wb.styles[0]!, format, this.#wb.defaultFont);
      i = this.styles.push(style) - 1;
      this.css.push(baseCss(style));
      this.fonts.push(fontString(style.font));
      this.#made.set(key, i);
    }
    return i;
  }

  /** True where a table header cell shows a filter button (drawn only: view-only, XL-9). */
  filterButton(r: number, c: number): boolean {
    const table = this.#sheet.tables.length ? tableAt(this.#sheet.tables, r, c) : undefined;
    if (!table?.autoFilter || r !== table.ref.r1) return false;
    return !table.hiddenButtons.includes(c - table.ref.c1);
  }
}
