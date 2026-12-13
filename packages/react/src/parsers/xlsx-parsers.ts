// Parsers for the Excel renderer: XLSX read sheet by sheet, ODS read whole.
import { parseOds } from '@anypreview/core/internal/odf/ods';
import { openXlsx, parseXlsx } from '@anypreview/core/internal/xlsx/parse';
import { sheetBySheet, wholeWorkbook } from './workbook-reader';

export const sheetParsers = {
  xlsx: (bytes: Uint8Array) => parseXlsx(bytes),
  ods: (bytes: Uint8Array) => parseOds(bytes),
};

export const sheetOpeners = {
  xlsx: (bytes: Uint8Array) => sheetBySheet(openXlsx(bytes)),
  ods: (bytes: Uint8Array) => wholeWorkbook(parseOds(bytes)),
};
