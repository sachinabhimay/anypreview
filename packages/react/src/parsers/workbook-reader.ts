// A workbook opened for reading one sheet at a time: what every spreadsheet format hands the grid.
import type { Sheet, Workbook } from '@anypreview/core';
import type { SheetReader } from '@anypreview/core/internal/xlsx/sheet';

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

export type WorkbookOpener = (bytes: Uint8Array) => WorkbookReader;

/** For formats read sheet by sheet: the first visible sheet comes with the workbook. */
export function sheetBySheet(reader: SheetReader): WorkbookReader {
  const readSheet = (index: number): SheetResult => ({ index, ...reader.readSheet(index) });
  const visible = reader.workbook.sheets.findIndex((s) => s.state === 'visible');
  // Placeholders, copied before the first sheet is read into the workbook.
  const workbook: Workbook = { ...reader.workbook, sheets: [...reader.workbook.sheets], media: new Map() };
  return { workbook, first: visible >= 0 ? readSheet(visible) : undefined, readSheet };
}

/** For formats read whole: every sheet is there already. */
export function wholeWorkbook(workbook: Workbook): WorkbookReader {
  const readSheet = (index: number): SheetResult => {
    const sheet = workbook.sheets[index];
    if (!sheet) throw new RangeError(`This workbook has no sheet ${index}.`);
    return { index, sheet, media: new Map() };
  };
  return { workbook, readSheet };
}
