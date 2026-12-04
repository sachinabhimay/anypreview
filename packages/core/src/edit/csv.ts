/**
 * CSV and TSV editing (E2): operations on rows and cells, and a writer that changes only what was
 * edited (ADR-0004). Untouched rows, and the line breaks between them, are copied from the original
 * text; edited and new rows are written in the file's own style (delimiter, quoting, line ending),
 * and the result is encoded back to the file's encoding, with its byte-order mark if it had one.
 */
import { parseCsv, type CsvParseResult, type CsvSource } from '../csv/parse';
import { decodeText, readBom, type TextEncodingName } from '../text/decode';
import { encodeText } from '../text/encode';
import type { BaseOp, FormatDriver } from './session';

export interface CsvModel {
  /** Rows of cells (the header row too, when the file has one). Rows are shared until edited. */
  readonly rows: readonly (readonly string[])[];
  /** For each row, the original row it came from, or -1 for a new row. */
  readonly origin: readonly number[];
}

export type CsvOp =
  | (BaseOp & { type: 'csv.setCells'; cells: Array<[row: number, col: number, value: string]>; /** Row lengths to restore (undo of a cell past a row's end). */ lengths?: Array<[row: number, length: number]> })
  | (BaseOp & { type: 'csv.insertRows'; at: number; rows: string[][]; origin?: number[] })
  | (BaseOp & { type: 'csv.deleteRows'; at: number; count: number })
  /** `values` (undo of a delete): what each row had there, `null` for a row that did not reach it. */
  | (BaseOp & { type: 'csv.insertColumns'; at: number; count: number; values?: Array<string[] | null> })
  | (BaseOp & { type: 'csv.deleteColumns'; at: number; count: number });

export interface CsvFile {
  model: CsvModel;
  driver: FormatDriver<CsvModel, CsvOp>;
}

/** Fields the writer must quote: the delimiter, quotes, line breaks, or spaces at either end. */
const needsQuotes = (v: string, delimiter: string) => v.includes(delimiter) || /["\r\n]/.test(v) || /^\s|\s$/.test(v);

/**
 * Open a CSV/TSV file for editing. `encoding` and `delimiter` are those the viewer read it with;
 * the whole file must be read (no row limit).
 */
export function openCsv(bytes: Uint8Array, options: { encoding?: string; delimiter?: string } = {}): CsvFile {
  const { text, encoding } = decodeText(bytes, options.encoding);
  return csvFromParsed(bytes, parseCsv(text, { delimiter: options.delimiter, sources: true }), encoding);
}

/**
 * Open a CSV/TSV file for editing from a parse made earlier with `sources: true` (e.g. in a
 * worker), with the encoding it was decoded with. Refuses a truncated parse.
 */
export function csvFromParsed(bytes: Uint8Array, parsed: CsvParseResult, encoding?: string): CsvFile {
  if (!parsed.source) throw new Error('The CSV was parsed without `sources: true`.');
  if (parsed.truncated) throw new Error('Only part of this file was read, so it cannot be edited.');
  const enc = (encoding as TextEncodingName | undefined) ?? decodeText(bytes.subarray(0, 64 * 1024)).encoding;
  const model: CsvModel = { rows: parsed.rows, origin: parsed.rows.map((_, i) => i) };
  const bom = readBom(bytes);
  // The text is decoded again only when saving (it is the same text the parse read).
  let text: string | undefined;
  const getText = () => (text ??= decodeText(bytes, enc).text);
  return { model, driver: csvDriver(getText, model.rows, parsed.source, parsed.delimiter, enc, bom && bom.encoding === enc ? bytes.subarray(0, bom.length) : undefined) };
}

function csvDriver(getText: () => string, original: CsvModel['rows'], source: CsvSource, delimiter: string, encoding: TextEncodingName, bom: Uint8Array | undefined): FormatDriver<CsvModel, CsvOp> {
  const quoteAll = source.quoting === 'all';
  const field = (v: string) => (quoteAll || needsQuotes(v, delimiter) ? `"${v.replaceAll('"', '""')}"` : v);
  const sameRow = (a: readonly string[], b: readonly string[]) => a === b || (a.length === b.length && a.every((v, i) => v === b[i]));

  return {
    format: 'csv',
    apply(model, op) {
      switch (op.type) {
        case 'csv.setCells': {
          const rows = model.rows.slice();
          const copied = new Set<number>();
          const previous: Array<[number, number, string]> = [];
          const lengths: Array<[number, number]> = [];
          for (const [r, c, value] of op.cells) {
            if (r < 0 || r >= rows.length || c < 0) throw new RangeError(`No cell at row ${r + 1}, column ${c + 1}.`);
            if (!copied.has(r)) {
              copied.add(r);
              rows[r] = rows[r]!.slice();
              lengths.push([r, rows[r]!.length]);
            }
            const row = rows[r] as string[];
            previous.push([r, c, row[c] ?? '']);
            while (row.length <= c) row.push('');
            row[c] = value;
          }
          // Restore lengths given by an undo (a row padded to reach a cell goes back to its length).
          for (const [r, length] of op.lengths ?? []) (rows[r] as string[]).length = length;
          return { model: { rows, origin: model.origin }, inverse: { type: 'csv.setCells', cells: previous.reverse(), lengths } };
        }
        case 'csv.insertRows': {
          if (op.at < 0 || op.at > model.rows.length) throw new RangeError(`Cannot insert rows at ${op.at + 1}.`);
          const rows = model.rows.slice();
          const origin = model.origin.slice();
          rows.splice(op.at, 0, ...op.rows);
          origin.splice(op.at, 0, ...(op.origin ?? op.rows.map(() => -1)));
          return { model: { rows, origin }, inverse: { type: 'csv.deleteRows', at: op.at, count: op.rows.length } };
        }
        case 'csv.deleteRows': {
          if (op.at < 0 || op.count < 1 || op.at + op.count > model.rows.length) throw new RangeError(`Cannot delete rows ${op.at + 1}–${op.at + op.count}.`);
          const rows = model.rows.slice();
          const origin = model.origin.slice();
          const removed = rows.splice(op.at, op.count) as string[][];
          const removedOrigin = origin.splice(op.at, op.count);
          return { model: { rows, origin }, inverse: { type: 'csv.insertRows', at: op.at, rows: removed, origin: removedOrigin } };
        }
        case 'csv.insertColumns': {
          if (op.at < 0 || op.count < 1) throw new RangeError(`Cannot insert columns at ${op.at + 1}.`);
          const rows = model.rows.map((row, r) => {
            const values = op.values ? op.values[r] : new Array<string>(op.count).fill('');
            if (!values || (op.at > row.length && !op.values)) return row;
            const next = row.slice();
            while (next.length < op.at) next.push('');
            next.splice(op.at, 0, ...values);
            return next;
          });
          return { model: { rows, origin: model.origin }, inverse: { type: 'csv.deleteColumns', at: op.at, count: op.count } };
        }
        case 'csv.deleteColumns': {
          if (op.at < 0 || op.count < 1) throw new RangeError(`Cannot delete columns at ${op.at + 1}.`);
          // Exactly what each row loses, so undo gives every row back its own length.
          const values: Array<string[] | null> = [];
          const rows = model.rows.map((row) => {
            values.push(row.length > op.at ? row.slice(op.at, op.at + op.count) : null);
            if (row.length <= op.at) return row;
            const next = row.slice();
            next.splice(op.at, op.count);
            return next;
          });
          return { model: { rows, origin: model.origin }, inverse: { type: 'csv.insertColumns', at: op.at, count: op.count, values } };
        }
      }
    },
    serialize(_original, model) {
      const { rowStarts, rowEnds, lineEnding, trailingNewline } = source;
      const text = getText();
      const last = original.length - 1;
      let out = '';
      model.rows.forEach((row, i) => {
        const o = model.origin[i]!;
        const kept = o >= 0 && sameRow(row, original[o]!);
        if (i === 0 && o === 0) out += text.slice(0, rowStarts[0]);
        out += kept ? text.slice(rowStarts[o], rowEnds[o]) : row.map(field).join(delimiter);
        const next = model.origin[i + 1];
        if (i < model.rows.length - 1) out += o >= 0 && next === o + 1 ? text.slice(rowEnds[o], rowStarts[o + 1]) : lineEnding;
        // After the last row: the original tail when it is the original last row, else the file's habit.
        else out += o === last ? text.slice(rowEnds[o]) : trailingNewline ? lineEnding : '';
      });
      const body = encodeText(out, encoding);
      if (!bom) return body;
      const withBom = new Uint8Array(bom.length + body.length);
      withBom.set(bom);
      withBom.set(body, bom.length);
      return withBom;
    },
    groupKey: (op) => (op.type === 'csv.setCells' && op.cells.length === 1 ? `cell:${op.cells[0]![0]}:${op.cells[0]![1]}` : undefined),
  };
}
