/**
 * The document parsers that run in the parse worker (or on the main thread for small files, or
 * where workers are unavailable). Shared by both sides so they always agree.
 */
import { decodeText, parseCsv, parseDocx, parseOdp, parseOds, parseOdt, parsePptx, parseXlsx } from '@openpreview/core';

export const PARSERS = {
  xlsx: (bytes: Uint8Array) => parseXlsx(bytes),
  ods: (bytes: Uint8Array) => parseOds(bytes),
  docx: (bytes: Uint8Array) => parseDocx(bytes),
  odt: (bytes: Uint8Array) => parseOdt(bytes),
  pptx: (bytes: Uint8Array) => parsePptx(bytes),
  odp: (bytes: Uint8Array) => parseOdp(bytes),
  csv: (bytes: Uint8Array, args: { encoding?: string; delimiter?: string; maxRows?: number }) => parseCsv(decodeText(bytes, args.encoding).text, { delimiter: args.delimiter, maxRows: args.maxRows }),
};

export type ParseKind = keyof typeof PARSERS;
export type ParseArgs<K extends ParseKind> = Parameters<(typeof PARSERS)[K]>[1];
export type ParseResult<K extends ParseKind> = ReturnType<(typeof PARSERS)[K]>;

export interface ParseRequest {
  id: number;
  kind: ParseKind;
  bytes: Uint8Array;
  args?: unknown;
}

export type ParseResponse = { id: number; model: unknown } | { id: number; error: { name: string; message: string } };
