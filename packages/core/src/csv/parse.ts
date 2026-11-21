export interface CsvParseOptions {
  /** Field delimiter. Detected from the first lines when omitted. */
  delimiter?: string;
  /** Stop after this many rows (the rest is reported as truncated). */
  maxRows?: number;
}

export interface CsvParseResult {
  rows: string[][];
  delimiter: string;
  truncated: boolean;
  /** Width of the widest row. */
  columnCount: number;
}

export const CSV_DELIMITERS = [',', '\t', ';', '|'] as const;

/**
 * RFC 4180 parser: quoted fields, doubled quotes, delimiters and newlines inside quotes,
 * and CRLF / LF / CR line endings.
 */
export function parseCsv(text: string, options: CsvParseOptions = {}): CsvParseResult {
  const delimiter = options.delimiter ?? detectDelimiter(text);
  const maxRows = options.maxRows ?? Infinity;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldStart = true;
  let truncated = false;
  let columnCount = 0;

  const endRow = () => {
    row.push(field);
    rows.push(row);
    if (row.length > columnCount) columnCount = row.length;
    row = [];
    field = '';
    fieldStart = true;
  };

  let i = 0;
  const n = text.length;
  for (; i < n; i++) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"' && fieldStart) {
      inQuotes = true;
      fieldStart = false;
    } else if (c === delimiter) {
      row.push(field);
      field = '';
      fieldStart = true;
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
      if (rows.length >= maxRows) {
        truncated = i + 1 < n;
        break;
      }
    } else {
      field += c;
      fieldStart = false;
    }
  }
  // Last row without a trailing newline.
  if (!truncated && (field !== '' || row.length > 0)) endRow();

  return { rows, delimiter, truncated, columnCount };
}

/** Count fields per line for a candidate delimiter, honouring quotes. */
function fieldCounts(sample: string, delimiter: string, maxLines: number): number[] {
  const counts: number[] = [];
  let count = 1;
  let inQuotes = false;
  for (let i = 0; i < sample.length && counts.length < maxLines; i++) {
    const c = sample[i]!;
    if (c === '"') {
      if (inQuotes && sample[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
    } else if (!inQuotes && c === delimiter) {
      count++;
    } else if (!inQuotes && (c === '\n' || c === '\r')) {
      if (c === '\r' && sample[i + 1] === '\n') i++;
      counts.push(count);
      count = 1;
    }
  }
  if (counts.length < maxLines && count > 1) counts.push(count);
  return counts;
}

export interface DelimiterScore {
  delimiter: string;
  /** Most common field count per line. */
  fields: number;
  /** Share of sampled lines that have exactly `fields` fields. */
  consistency: number;
  lines: number;
}

/** Score each candidate delimiter by how consistently it splits the first lines. */
export function scoreDelimiters(text: string, maxLines = 30): DelimiterScore[] {
  const sample = text.slice(0, 64 * 1024);
  return CSV_DELIMITERS.map((delimiter) => {
    const counts = fieldCounts(sample, delimiter, maxLines);
    const freq = new Map<number, number>();
    for (const c of counts) freq.set(c, (freq.get(c) ?? 0) + 1);
    let fields = 1;
    let best = 0;
    for (const [c, f] of freq) if (f > best || (f === best && c > fields)) [fields, best] = [c, f];
    return { delimiter, fields, consistency: counts.length ? best / counts.length : 0, lines: counts.length };
  });
}

export function detectDelimiter(text: string): string {
  const scores = scoreDelimiters(text).filter((s) => s.fields > 1);
  if (!scores.length) return ',';
  scores.sort((a, b) => b.consistency - a.consistency || b.fields - a.fields);
  return scores[0]!.delimiter;
}
