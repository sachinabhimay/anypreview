/**
 * Rows and cells of a worksheet's <sheetData>, found with their positions in the XML, so edits can
 * rewrite just those spans and copy everything else as it is.
 */
import { parseCellRef } from '../xlsx/address';

const ATTR_R = /\br="([A-Z]+)?(\d+)?"/;
const ATTR_S = /\bs="(\d+)"/;

export interface Span {
  start: number;
  end: number;
}
export interface CellSpan extends Span {
  col: number;
  style?: string;
}
export interface RowSpan extends Span {
  row: number;
  /** Where the row's content starts and ends (equal for a self-closing row). */
  inner: Span;
  open: string;
  selfClosing: boolean;
}

/** Rows of a <sheetData> body, with their positions (row numbers 0-based; implicit ones counted). */
export function scanRows(body: string, prefix: string): RowSpan[] {
  const rows: RowSpan[] = [];
  const re = new RegExp(`<${prefix}row(?=[\\s/>])([^<>]*?)(/?)>`, 'g');
  const close = `</${prefix}row>`;
  let next = 0;
  for (let m = re.exec(body); m; m = re.exec(body)) {
    const r = /\br="(\d+)"/.exec(m[1]!);
    const row = r ? Number(r[1]) - 1 : next;
    next = row + 1;
    if (m[2] === '/') {
      rows.push({ row, start: m.index, end: re.lastIndex, inner: { start: re.lastIndex, end: re.lastIndex }, open: m[0], selfClosing: true });
      continue;
    }
    const end = body.indexOf(close, re.lastIndex);
    if (end < 0) throw new Error('Damaged worksheet: a row is not closed.');
    rows.push({ row, start: m.index, end: end + close.length, inner: { start: re.lastIndex, end }, open: m[0], selfClosing: false });
    re.lastIndex = end + close.length;
  }
  return rows;
}

/** Cells of a row's content, with their positions (columns 0-based; implicit ones counted). */
export function scanCells(content: string, prefix: string): CellSpan[] {
  const cells: CellSpan[] = [];
  const re = new RegExp(`<${prefix}c(?=[\\s/>])([^<>]*?)(/?)>`, 'g');
  const close = `</${prefix}c>`;
  let next = 0;
  for (let m = re.exec(content); m; m = re.exec(content)) {
    const ref = ATTR_R.exec(m[1]!);
    const col = ref?.[1] ? parseCellRef(`${ref[1]}1`)!.col : next;
    next = col + 1;
    const style = ATTR_S.exec(m[1]!)?.[1];
    if (m[2] === '/') {
      cells.push({ col, style, start: m.index, end: re.lastIndex });
      continue;
    }
    const end = content.indexOf(close, re.lastIndex);
    if (end < 0) throw new Error('Damaged worksheet: a cell is not closed.');
    cells.push({ col, style, start: m.index, end: end + close.length });
    re.lastIndex = end + close.length;
  }
  return cells;
}

/** A worksheet split around its <sheetData> body (a self-closing <sheetData/> is opened). */
export function splitSheetData(xml: string): { head: string; body: string; tail: string; prefix: string } {
  // The tag's end is found with indexOf: a lazy `[^>]*?>` in the regex rescans to the end of the
  // file from every <sheetData that has no '>', which is quadratic on a crafted worksheet.
  const name = /<((?:[\w.-]+:)?)sheetData(?=[\s/>])/.exec(xml);
  const close = name ? xml.indexOf('>', name.index + name[0].length) : -1;
  if (!name || close < 0) throw new Error('Damaged worksheet: no <sheetData>.');
  const prefix = name[1]!;
  const after = close + 1;
  if (xml[close - 1] === '/') return { head: `${xml.slice(0, close - 1).trimEnd()}>`, body: '', tail: `</${prefix}sheetData>${xml.slice(after)}`, prefix };
  const end = xml.indexOf(`</${prefix}sheetData>`, after);
  if (end < 0) throw new Error('Damaged worksheet: <sheetData> is not closed.');
  return { head: xml.slice(0, after), body: xml.slice(after, end), tail: xml.slice(end), prefix };
}
