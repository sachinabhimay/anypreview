import { useMemo, useState } from 'react';
import { decodeText, parseCsv } from '@doc-preview/core';
import type { RendererProps } from '../types';

/** Phase 1 renders a plain table; phase 2 swaps in a virtualized grid for large files. */
const MAX_ROWS = 5000;

const DELIMITER_LABELS: Record<string, string> = { ',': 'Comma', '\t': 'Tab', ';': 'Semicolon', '|': 'Pipe' };

export function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

export default function CsvRenderer({ data, detection }: RendererProps) {
  const text = useMemo(() => decodeText(data, detection.encoding).text, [data, detection.encoding]);
  const [delimiter, setDelimiter] = useState<string | undefined>(detection.kind === 'tsv' ? '\t' : undefined);
  const parsed = useMemo(() => parseCsv(text, { delimiter, maxRows: MAX_ROWS + 1 }), [text, delimiter]);
  const [hasHeader, setHasHeader] = useState(true);

  const header = hasHeader ? parsed.rows[0] : undefined;
  const body = (hasHeader ? parsed.rows.slice(1) : parsed.rows).slice(0, MAX_ROWS);
  const truncated = parsed.truncated || parsed.rows.length > MAX_ROWS;
  const cols = parsed.columnCount;

  return (
    <div className="dp-table-wrap">
      <div className="dp-subbar">
        <span>
          {body.length.toLocaleString()}
          {truncated ? '+' : ''} rows · {cols} columns
          {truncated && ` · showing first ${MAX_ROWS.toLocaleString()}`}
        </span>
        <label className="dp-check">
          Delimiter
          <select className="dp-select" value={parsed.delimiter} onChange={(e) => setDelimiter(e.target.value)}>
            {Object.entries(DELIMITER_LABELS).map(([d, label]) => (
              <option key={label} value={d}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="dp-check">
          <input type="checkbox" checked={hasHeader} onChange={(e) => setHasHeader(e.target.checked)} /> First row is header
        </label>
      </div>
      <div className="dp-table-scroll">
        <table className="dp-table">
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
          <tbody>
            {body.map((row, r) => (
              <tr key={r}>
                <th scope="row" className="dp-table__rownum">
                  {r + 1}
                </th>
                {Array.from({ length: cols }, (_, c) => {
                  const v = row[c] ?? '';
                  return (
                    <td key={c} data-numeric={v !== '' && !Number.isNaN(Number(v)) ? true : undefined}>
                      {v}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
