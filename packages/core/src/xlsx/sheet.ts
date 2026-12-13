/** What every spreadsheet reader (.xlsx, .xls, .ods) does the same: the blank sheet, and reading sheets on demand. */
import { emptyCells } from './cells';
import type { FontStyle, Sheet, Workbook } from './types';
import { maxDigitWidth, ptToPx, widthToPx } from './units';

/** A sheet with nothing in it, at Excel's default sizes for the workbook's default font. */
export function emptySheet(name: string, state: Sheet['state'], font: FontStyle, unsupported: string[] = []): Sheet {
  return {
    name,
    state,
    cells: emptyCells(),
    rowCount: 0,
    colCount: 0,
    rows: new Map(),
    cols: new Map(),
    merges: [],
    frozenRows: 0,
    frozenCols: 0,
    showGridLines: true,
    defaultColWidth: widthToPx(8.43, maxDigitWidth(font)),
    defaultRowHeight: ptToPx(15),
    rightToLeft: false,
    unsupported,
    drawings: [],
    isChartSheet: false,
    comments: [],
    conditionalFormats: [],
    conditional: new Map(),
    tables: [],
  };
}

/** A sheet as read, with the pictures its drawings use. */
export interface SheetContent {
  sheet: Sheet;
  media: Workbook['media'];
}

/** An open workbook whose sheets are read one at a time. */
export interface SheetReader {
  /** The workbook, with placeholder sheets (`pending: true`) for those not read yet. */
  workbook: Workbook;
  /** Read a sheet (once; later calls return the same one) and put it, and its pictures, in the workbook. */
  readSheet(index: number): SheetContent;
}

/** A reader over `workbook` that reads sheet `index` with `read` the first time it is asked for. */
export function sheetReader(workbook: Workbook, read: (index: number) => SheetContent): SheetReader {
  const done = new Map<number, SheetContent>();
  return {
    workbook,
    readSheet(index) {
      const hit = done.get(index);
      if (hit) return hit;
      if (!workbook.sheets[index]) throw new RangeError(`This workbook has no sheet ${index}.`);
      const result = read(index);
      for (const [path, picture] of result.media) workbook.media.set(path, picture);
      workbook.sheets[index] = result.sheet;
      done.set(index, result);
      return result;
    },
  };
}

/** Every sheet of an open workbook, read now. */
export function readAllSheets(reader: SheetReader): Workbook {
  reader.workbook.sheets.forEach((_, i) => reader.readSheet(i));
  return reader.workbook;
}
