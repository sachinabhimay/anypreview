// Parser for the CSV / TSV renderer.
import { decodeText, parseCsv } from '@anypreview/core';

export const csvParsers = {
  csv: (bytes: Uint8Array, args: { encoding?: string; delimiter?: string; maxRows?: number; sources?: boolean }) =>
    parseCsv(decodeText(bytes, args.encoding).text, { delimiter: args.delimiter, maxRows: args.maxRows, sources: args.sources }),
};
