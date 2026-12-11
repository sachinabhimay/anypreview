// Parsers for the Excel renderer: XLSX read sheet by sheet, ODS read whole.
import type { Sheet, Workbook } from '@anypreview/core';
import { parseOds } from '@anypreview/core/internal/odf/ods';
import { openXlsx, parseXlsx } from '@anypreview/core/internal/xlsx/parse';

export const sheetParsers = {
  xlsx: (bytes: Uint8Array) => parseXlsx(bytes),
  ods: (bytes: Uint8Array) => parseOds(bytes),
};

/** One sheet read from an open workbook, with the images its drawings use. */
export interface SheetResult {
  index: number;
  sheet: Sheet;
  media: Workbook['media'];
}

/** An open workbook: sheets are read one at a time, on request. */
export interface WorkbookReader {
  /** The workbook with placeholder sheets (`pending: true`) for those not read yet. */
  workbook: Workbook;
  /** The first visible sheet, read when the workbook was opened. */
  first?: SheetResult;
  readSheet(index: number): SheetResult;
}

/** Open a workbook for reading sheet by sheet. OpenDocument spreadsheets are read whole. */
export function openWorkbook(kind: 'xlsx' | 'ods', bytes: Uint8Array): WorkbookReader {
  if (kind === 'ods') {
    const workbook = parseOds(bytes);
    const readSheet = (index: number): SheetResult => {
      const sheet = workbook.sheets[index];
      if (!sheet) throw new RangeError(`This workbook has no sheet ${index}.`);
      return { index, sheet, media: new Map() };
    };
    return { workbook, readSheet };
  }
  const reader = openXlsx(bytes);
  const readSheet = (index: number): SheetResult => ({ index, ...reader.readSheet(index) });
  const visible = reader.workbook.sheets.findIndex((s) => s.state === 'visible');
  // Placeholders, copied before the first sheet is read into the workbook.
  const workbook: Workbook = { ...reader.workbook, sheets: [...reader.workbook.sheets], media: new Map() };
  return { workbook, first: visible >= 0 ? readSheet(visible) : undefined, readSheet };
}
