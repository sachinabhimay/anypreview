import { lazy, Suspense, useMemo, useState } from 'react';
import type { CsvParseResult } from '@anypreview/core';
import type { RendererProps } from '../types';
import { useI18n } from '../messages';
import { useParsed } from '../parse';
import { CsvTable } from './csv/CsvTable';

// The editable grid is its own chunk, loaded only when editing is on.
const CsvEditor = lazy(() => import('./csv/CsvEditor'));

/** Rows shown at most (parsing more than a million rows needs the streaming parser still to come). */
const MAX_ROWS = 1_000_000;

const DELIMITERS = [',', '\t', ';', '|'] as const;
const EMPTY: CsvParseResult = { rows: [], columnCount: 0, delimiter: ',', truncated: false };

export default function CsvRenderer({ data, detection, options, onInfo, editing }: RendererProps) {
  const [delimiter, setDelimiter] = useState<string | undefined>(detection.kind === 'tsv' ? '\t' : undefined);
  // Decoded and parsed in the worker for large files.
  // With editing on, the parse also records where each row is, so saving rewrites only edited rows.
  const result = useParsed('csv', data, options, { encoding: detection.encoding, delimiter, maxRows: MAX_ROWS + 1, sources: !!editing || undefined });
  const parsed = result.status === 'ready' ? result.model : EMPTY;
  const [hasHeader, setHasHeader] = useState(true);
  const { m } = useI18n();

  const header = hasHeader ? parsed.rows[0] : undefined;
  const body = useMemo(() => (hasHeader ? parsed.rows.slice(1) : parsed.rows).slice(0, MAX_ROWS), [parsed, hasHeader]);
  const truncated = parsed.truncated || parsed.rows.length > MAX_ROWS;
  const cols = parsed.columnCount;

  const editable = !!editing && !truncated && result.status === 'ready' && !!result.model.source;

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
          {/* Fixed while editing: reading the file another way would drop the changes. */}
          <select className="dp-select" value={parsed.delimiter} onChange={(e) => setDelimiter(e.target.value)} disabled={editable}>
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
      {editable ? (
        <Suspense fallback={<CsvTable header={header} body={body} cols={cols} onInfo={onInfo} />}>
          <CsvEditor data={data} parsed={parsed} encoding={detection.encoding} hasHeader={hasHeader} editing={editing!} onInfo={onInfo} />
        </Suspense>
      ) : (
        <CsvTable header={header} body={body} cols={cols} onInfo={onInfo} />
      )}
    </div>
  );
}
