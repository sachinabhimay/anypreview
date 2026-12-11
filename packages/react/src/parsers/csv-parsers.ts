// Parser for the CSV / TSV renderer.
import { parseCsv } from '@anypreview/core/internal/csv/parse';
import { decodeText } from '@anypreview/core/internal/text/decode';

export const csvParsers = {
  csv: (bytes: Uint8Array, args: { encoding?: string; delimiter?: string; maxRows?: number; sources?: boolean }) =>
    parseCsv(decodeText(bytes, args.encoding).text, { delimiter: args.delimiter, maxRows: args.maxRows, sources: args.sources }),
};
