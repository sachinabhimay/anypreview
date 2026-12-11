/**
 * Every document parser, for the parse worker. The worker is one file (bundlers split workers
 * badly), so it holds them all; it is only started for large files. The main thread loads each
 * renderer's parsers on their own (see parser-loaders.ts), so a renderer's chunk carries only the
 * parsers it uses. Import values from here only in the worker; elsewhere use `import type`.
 */
import { csvParsers } from './parsers/csv-parsers';
import { jsonParsers } from './parsers/json-parsers';
import { sheetParsers } from './parsers/xlsx-parsers';
import { slideParsers } from './parsers/pptx-parsers';
import { legacySlideParsers } from './parsers/ppt-parsers';
import { wordParsers } from './parsers/docx-parsers';
import { docParsers } from './parsers/doc-parsers';
import { extractParsers } from './parsers/extract-parsers';

export { openWorkbook } from './parsers/xlsx-parsers';
export type { SheetResult, WorkbookReader } from './parsers/xlsx-parsers';

export const PARSERS = { ...sheetParsers, ...wordParsers, ...docParsers, ...slideParsers, ...legacySlideParsers, ...jsonParsers, ...csvParsers, ...extractParsers };

export type Parsers = typeof PARSERS;
export type ParseKind = keyof Parsers;
export type ParseArgs<K extends ParseKind> = Parameters<Parsers[K]>[1];
export type ParseResult<K extends ParseKind> = ReturnType<Parsers[K]>;

export interface ParseRequest {
  session?: undefined;
  id: number;
  kind: ParseKind;
  bytes: Uint8Array;
  args?: unknown;
}

export type ParseResponse = { id: number; model: unknown } | { id: number; error: { name: string; message: string } };

/** Messages for workbooks kept open in the worker. */
export type SessionRequest =
  | { id: number; session: 'open'; kind: 'xlsx' | 'ods'; bytes: Uint8Array }
  | { id: number; session: 'sheet'; handle: number; index: number }
  | { id: number; session: 'close'; handle: number };
