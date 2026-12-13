// The Excel 97–2003 parser: its own chunk, loaded only when an .xls opens.
import { openXls, parseXls } from '@anypreview/core/internal/xls/parse';
import { sheetBySheet } from './workbook-reader';

export const legacySheetParsers = {
  xls: (bytes: Uint8Array) => parseXls(bytes),
};

export const legacySheetOpeners = {
  xls: (bytes: Uint8Array) => sheetBySheet(openXls(bytes)),
};
