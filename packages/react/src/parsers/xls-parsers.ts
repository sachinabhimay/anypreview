// The Excel 97–2003 parser: its own chunk, loaded only when an .xls opens.
import { openXls, parseXls } from '@anypreview/core/internal/xls/parse';
import type { Workbook } from '@anypreview/core';
import type { SheetResult, WorkbookReader } from './xlsx-parsers';

export const legacySheetParsers = {
  xls: (bytes: Uint8Array) => parseXls(bytes),
};

/** Open an .xls for reading sheet by sheet, as `openWorkbook` does for .xlsx. */
export function openXlsWorkbook(bytes: Uint8Array): WorkbookReader {
  const reader = openXls(bytes);
  const readSheet = (index: number): SheetResult => ({ index, ...reader.readSheet(index) });
  const visible = reader.workbook.sheets.findIndex((s) => s.state === 'visible');
  // Placeholders, copied before the first sheet is read into the workbook.
  const workbook: Workbook = { ...reader.workbook, sheets: [...reader.workbook.sheets], media: new Map() };
  return { workbook, first: visible >= 0 ? readSheet(visible) : undefined, readSheet };
}
