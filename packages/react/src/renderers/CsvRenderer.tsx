import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CsvParseResult } from '@openpreview/core';
import type { RendererProps } from '../types';
import { useI18n } from '../messages';
import { useBlockHeights, useNearBlocks } from '../virtual';
import { useParsed } from '../parse';

/** Rows shown at most (parsing more than a million rows needs the streaming parser still to come). */
const MAX_ROWS = 1_000_000;

const DELIMITERS = [',', '\t', ';', '|'] as const;

export function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** Above this many rows the table is windowed: groups of rows mount only near the view. */
const VIRTUAL_MIN_ROWS = 1000;
const BLOCK_ROWS = 200;
/** Row height before a block has been measured (13px text, 6px padding, border). */
const ROW_PX = 29;
const FONT = "13px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

/** Column widths for the windowed table, from the header and a sample of rows (so they never jump). */
function columnWidths(header: string[] | undefined, rows: string[][], cols: number): number[] {
  const ctx = document.createElement('canvas').getContext('2d');
  const widths = new Array<number>(cols).fill(48);
  if (!ctx) return widths.map(() => 140);
  const fit = (text: string, font: string, c: number) => {
    ctx.font = font;
    // Multi-line cells: the longest line counts.
    for (const line of text.split('\n')) widths[c] = Math.max(widths[c]!, ctx.measureText(line).width + 26);
  };
  header?.forEach((h, c) => fit(h, `600 ${FONT}`, c));
  // Every row of the first thousand, then a sample (an odd stride, so repeating patterns still vary).
  const measureRow = (r: number) => rows[r]!.forEach((v, c) => c < cols && fit(v, FONT, c));
  for (let r = 0; r < Math.min(rows.length, 1000); r++) measureRow(r);
  const step = Math.max(1, Math.floor(rows.length / 2000)) | 1;
  for (let r = 1000; r < rows.length; r += step) measureRow(r);
  return widths.map((w) => Math.min(Math.ceil(w), 420));
}

const EMPTY: CsvParseResult = { rows: [], columnCount: 0, delimiter: ',', truncated: false };

export default function CsvRenderer({ data, detection, options, onInfo }: RendererProps) {
  const [delimiter, setDelimiter] = useState<string | undefined>(detection.kind === 'tsv' ? '\t' : undefined);
  // Decoded and parsed in the worker for large files.
  const result = useParsed('csv', data, options, { encoding: detection.encoding, delimiter, maxRows: MAX_ROWS + 1 });
  const parsed = result.status === 'ready' ? result.model : EMPTY;
  const [hasHeader, setHasHeader] = useState(true);
  const { m } = useI18n();

  const header = hasHeader ? parsed.rows[0] : undefined;
  const body = useMemo(() => (hasHeader ? parsed.rows.slice(1) : parsed.rows).slice(0, MAX_ROWS), [parsed, hasHeader]);
  const truncated = parsed.truncated || parsed.rows.length > MAX_ROWS;
  const cols = parsed.columnCount;

  const virtual = body.length > VIRTUAL_MIN_ROWS;
  const blockCount = virtual ? Math.ceil(body.length / BLOCK_ROWS) : 0;
  const tableRef = useRef<HTMLTableElement>(null);
  const near = useNearBlocks(tableRef, blockCount);
  const rowsIn = useCallback((b: number) => Math.min(BLOCK_ROWS, body.length - b * BLOCK_ROWS), [body.length]);
  const { height, measure } = useBlockHeights(useCallback((b: number) => rowsIn(b) * ROW_PX, [rowsIn]));
  const widths = useMemo(() => (virtual ? columnWidths(header, body, cols) : undefined), [virtual, header, body, cols]);
  const rowNumWidth = Math.max(44, String(body.length).length * 8 + 20);

  // Windowed: search reads every row; printing prints the whole table.
  useEffect(() => {
    if (!virtual) {
      onInfo?.({ searchIndex: undefined, print: undefined });
      return;
    }
    const element = (b: number) => tableRef.current?.querySelector(`[data-block="${b}"]`) ?? null;
    onInfo?.({
      searchIndex: {
        units: blockCount,
        // Cells are blocks in the DOM, so each one is its own line of text (row number first).
        text: (b) => {
          let out = '';
          for (let r = b * BLOCK_ROWS; r < b * BLOCK_ROWS + rowsIn(b); r++) {
            out += `${r + 1}\n`;
            for (let c = 0; c < cols; c++) if (body[r]![c]) out += `${body[r]![c]}\n`;
          }
          return out;
        },
        element,
        reveal: (b) => element(b)?.scrollIntoView({ block: 'start' }),
      },
    });
  }, [virtual, blockCount, body, cols, rowsIn, onInfo]);

  const row = (r: number) => (
    <tr key={r}>
      <th scope="row" className="dp-table__rownum">
        {r + 1}
      </th>
      {Array.from({ length: cols }, (_, c) => {
        const v = body[r]![c] ?? '';
        return (
          <td key={c} data-numeric={v !== '' && !Number.isNaN(Number(v)) ? true : undefined}>
            {v}
          </td>
        );
      })}
    </tr>
  );

  if (result.status === 'pending') {
    return (
      <div className="dp-message" role="status">
        <div className="dp-spinner" aria-hidden />
        <span>{m.reading}</span>
      </div>
    );
  }
  if (result.status === 'error') {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{m.openFailed}</strong>
        <span>{result.error.message}</span>
      </div>
    );
  }

  return (
    <div className="dp-table-wrap">
      <div className="dp-subbar">
        <span>
          {m.rowsAndColumns(body.length, truncated, cols)}
          {truncated && ` · ${m.showingFirst(MAX_ROWS)}`}
        </span>
        <label className="dp-check">
          {m.delimiter}
          <select className="dp-select" value={parsed.delimiter} onChange={(e) => setDelimiter(e.target.value)}>
            {DELIMITERS.map((d) => (
              <option key={d} value={d}>
                {m.delimiterName(d)}
              </option>
            ))}
          </select>
        </label>
        <label className="dp-check">
          <input type="checkbox" checked={hasHeader} onChange={(e) => setHasHeader(e.target.checked)} /> {m.firstRowHeader}
        </label>
      </div>
      {/* Scrolls on its own (the header stays in view), so it is a keyboard stop. */}
      <div className="dp-table-scroll" tabIndex={0} role="region" aria-label={m.tableArea}>
        <table
          ref={tableRef}
          className="dp-table"
          data-virtual={virtual || undefined}
          style={widths ? { tableLayout: 'fixed', width: rowNumWidth + widths.reduce((a, w) => a + w, 0) } : undefined}
        >
          {widths && (
            <colgroup>
              <col style={{ width: rowNumWidth }} />
              {widths.map((w, c) => (
                <col key={c} style={{ width: w }} />
              ))}
            </colgroup>
          )}
          <thead>
            <tr>
              <th className="dp-table__corner" aria-hidden />
              {Array.from({ length: cols }, (_, c) => (
                <th key={c} scope="col">
                  {header ? header[c] ?? '' : columnName(c)}
                </th>
              ))}
            </tr>
          </thead>
          {virtual ? (
            // One <tbody> per group of rows; groups far from the view are a single spacer row.
            Array.from({ length: blockCount }, (_, b) =>
              near.has(b) ? (
                <tbody key={b} data-block={b} ref={measure(b)}>
                  {Array.from({ length: rowsIn(b) }, (_, i) => row(b * BLOCK_ROWS + i))}
                </tbody>
              ) : (
                <tbody key={b} data-block={b} aria-hidden>
                  <tr style={{ height: height(b) }}>
                    <td colSpan={cols + 1} />
                  </tr>
                </tbody>
              ),
            )
          ) : (
            <tbody>{body.map((_, r) => row(r))}</tbody>
          )}
        </table>
      </div>
    </div>
  );
}
