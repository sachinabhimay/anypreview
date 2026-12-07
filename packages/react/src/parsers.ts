/**
 * The document parsers that run in the parse worker (or on the main thread for small files, or
 * where workers are unavailable). Shared by both sides so they always agree.
 */
import { decodeText, extractText, isRtf, openXlsx, parseCsv, parseJsonTree, parseDocx, parseOdp, parseOds, parseOdt, parsePptx, parseRtf, parseXlsx, type ExtractTextOptions, type Sheet, type Workbook } from '@anypreview/core';

export const PARSERS = {
  xlsx: (bytes: Uint8Array) => parseXlsx(bytes),
  ods: (bytes: Uint8Array) => parseOds(bytes),
  // RTF opens in the Word renderer, which asks for the 'docx' model: RTF bytes are read as RTF.
  docx: (bytes: Uint8Array, args?: { sources?: boolean }) => (isRtf(bytes) ? parseRtf(bytes) : parseDocx(bytes, { sources: args?.sources })),
  odt: (bytes: Uint8Array) => parseOdt(bytes),
  rtf: (bytes: Uint8Array) => parseRtf(bytes),
  pptx: (bytes: Uint8Array) => parsePptx(bytes),
  odp: (bytes: Uint8Array) => parseOdp(bytes),
  json: (bytes: Uint8Array, args: { encoding?: string }) => parseJsonTree(decodeText(bytes, args.encoding).text),
  csv: (bytes: Uint8Array, args: { encoding?: string; delimiter?: string; maxRows?: number; sources?: boolean }) =>
    parseCsv(decodeText(bytes, args.encoding).text, { delimiter: args.delimiter, maxRows: args.maxRows, sources: args.sources }),
  // Search text for extractText (formats core reads from the model).
  extract: (bytes: Uint8Array, args: ExtractTextOptions) => extractText(bytes, args),
};

export type ParseKind = keyof typeof PARSERS;
export type ParseArgs<K extends ParseKind> = Parameters<(typeof PARSERS)[K]>[1];
export type ParseResult<K extends ParseKind> = ReturnType<(typeof PARSERS)[K]>;

export interface ParseRequest {
  session?: undefined;
  id: number;
  kind: ParseKind;
  bytes: Uint8Array;
  args?: unknown;
}

export type ParseResponse = { id: number; model: unknown } | { id: number; error: { name: string; message: string } };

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

/** Messages for workbooks kept open in the worker. */
export type SessionRequest =
  | { id: number; session: 'open'; kind: 'xlsx' | 'ods'; bytes: Uint8Array }
  | { id: number; session: 'sheet'; handle: number; index: number }
  | { id: number; session: 'close'; handle: number };
