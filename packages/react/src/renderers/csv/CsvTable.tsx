/**
 * The CSV/TSV table: windowed above 1,000 rows (groups of rows mount only near the view), with
 * search and printing over every row. The editor (CsvEditor) draws the same table with `grid`
 * hooks for its cells and keys.
 */
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type HTMLAttributes, type ReactNode, type Ref, type RefObject, type TdHTMLAttributes } from 'react';
import type { RendererProps } from '../../types';
import { useI18n } from '../../messages';
import { useBlockHeights, useNearBlocks } from '../../virtual';
import { cellCitation, cellShapes, citationsInRows, citedCellsRect, type RowCitation } from '../../citations/cell-look';
import type { CellShape } from '../../citations/hosts';

export function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** Above this many rows the table is windowed: groups of rows mount only near the view. */
const VIRTUAL_MIN_ROWS = 1000;
export const BLOCK_ROWS = 200;
/** Row height before a block has been measured (13px text, 6px padding, border). */
const ROW_PX = 29;
/** A CSV file is one unnamed sheet for cell citations. */
const SHEETS = [{ name: '' }];
const FONT = "13px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

/** Column widths for the windowed table, from the header and a sample of rows (so they never jump). */
function columnWidths(header: readonly string[] | undefined, rows: readonly (readonly string[])[], cols: number): number[] {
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

/** What an editable grid adds to the table. Rows and columns are body coordinates. */
export interface GridHooks {
  table: HTMLAttributes<HTMLTableElement>;
  /** Receives the table element (the table keeps its own ref for windowing). */
  tableRef?: RefObject<HTMLTableElement | null>;
  cell: (r: number, c: number) => TdHTMLAttributes<HTMLTableCellElement>;
  /** Content for a cell instead of its text (the cell editor). */
  content?: (r: number, c: number) => ReactNode | undefined;
}

export interface TableHandle {
  /** Scroll a cell into view, mounting its group of rows first if needed. */
  reveal: (r: number, c: number) => void;
}

export interface CsvTableProps {
  header?: readonly string[];
  body: readonly (readonly string[])[];
  cols: number;
  onInfo: RendererProps['onInfo'];
  grid?: GridHooks;
  handle?: Ref<TableHandle>;
}

export function CsvTable({ header, body, cols, onInfo, grid, handle }: CsvTableProps) {
  const { m } = useI18n();
  const virtual = body.length > VIRTUAL_MIN_ROWS;
  const blockCount = virtual ? Math.ceil(body.length / BLOCK_ROWS) : 0;
  const tableRef = useRef<HTMLTableElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const near = useNearBlocks(tableRef, blockCount);
  const rowsIn = useCallback((b: number) => Math.min(BLOCK_ROWS, body.length - b * BLOCK_ROWS), [body.length]);
  const { height, measure } = useBlockHeights(useCallback((b: number) => rowsIn(b) * ROW_PX, [rowsIn]));
  // Widths come from the rows as opened; edits do not make columns jump.
  const widthsKey = virtual ? `${body.length}:${cols}:${header ? 1 : 0}` : '';
  const widths = useMemo(() => (virtual ? columnWidths(header, body, cols) : undefined), [widthsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const rowNumWidth = Math.max(44, String(body.length).length * 8 + 20);

  /** Scroll a body cell into view, mounting its group of rows first if needed. */
  const reveal = useCallback(
    (r: number, c: number) => {
      const find = () => tableRef.current?.querySelector<HTMLElement>(`tbody [data-cell="${r},${c}"], tbody tr[data-row="${r}"] > td:nth-of-type(${c + 1})`);
      const el = find();
      if (el) {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        return;
      }
      // Not mounted: scroll to where its group is, then to the cell once the group has mounted.
      const scroller = scrollRef.current;
      if (!scroller || !virtual) return;
      const b = Math.floor(r / BLOCK_ROWS);
      let top = 0;
      for (let i = 0; i < b; i++) top += height(i);
      scroller.scrollTop = top + (r % BLOCK_ROWS) * ROW_PX - scroller.clientHeight / 2;
      requestAnimationFrame(() => requestAnimationFrame(() => find()?.scrollIntoView({ block: 'nearest', inline: 'nearest' })));
    },
    [virtual, height],
  );
  useImperativeHandle(handle, () => ({ reveal }), [reveal]);

  // Citations of cells (C3). Rows count the file's lines, as a spreadsheet numbers them: with the
  // header row on, row 1 is the header.
  const [cited, setCited] = useState<readonly CellShape[]>([]);
  const headerRows = header ? 1 : 0;
  useEffect(() => {
    onInfo?.({
      citationCells: {
        sheets: SHEETS,
        anySheetName: true,
        sheet: () => ({ rows: body.length + headerRows, cols, merges: [] }),
        paint: (results, active) => setCited((prev) => cellShapes(prev, SHEETS, results, active)),
        show: (r) => {
          const range = r.cells?.[0];
          if (!range) return;
          if (range.r1 < headerRows) {
            scrollRef.current?.scrollTo({ top: 0 });
            tableRef.current?.querySelector<HTMLElement>(`thead th:nth-of-type(${range.c1 + 1})`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          } else reveal(range.r1 - headerRows, range.c1);
        },
        rect: (id) => citedCellsRect(scrollRef.current, id),
      },
    });
    return () => onInfo?.({ citationCells: undefined });
  }, [body.length, headerRows, cols, reveal, onInfo]);
  const citeCell = (cites: readonly RowCitation[] | undefined, fileRow: number, c: number) => (cites?.length ? cellCitation(cites, { r1: fileRow, c1: c, r2: fileRow, c2: c }) : undefined);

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
        // Cells are blocks in the DOM, so each one is its own line of text (row numbers are not searched).
        text: (b) => {
          let out = '';
          for (let r = b * BLOCK_ROWS; r < b * BLOCK_ROWS + rowsIn(b); r++) {
            for (let c = 0; c < cols; c++) if (body[r]![c]) out += `${body[r]![c]}\n`;
          }
          return out;
        },
        element,
        reveal: (b) => element(b)?.scrollIntoView({ block: 'start' }),
      },
    });
  }, [virtual, blockCount, body, cols, rowsIn, onInfo]);

  const row = (r: number) => {
    const cites = cited.length ? citationsInRows(cited, 0, r + headerRows) : undefined;
    return (
      <tr key={r} data-row={r} aria-rowindex={grid ? r + 2 : undefined}>
        <th scope="row" className="dp-table__rownum" data-search-skip>
          {r + 1}
        </th>
        {Array.from({ length: cols }, (_, c) => {
          const v = body[r]![c] ?? '';
          const content = grid?.content?.(r, c);
          const g = grid?.cell(r, c);
          const cite = citeCell(cites, r + headerRows, c);
          return (
            <td
              key={c}
              data-cell={grid ? `${r},${c}` : undefined}
              data-numeric={v !== '' && !Number.isNaN(Number(v)) ? true : undefined}
              {...g}
              data-citation-cells={cite?.ids}
              className={[g?.className, cite?.className].filter(Boolean).join(' ') || undefined}
              style={cite ? { ...g?.style, boxShadow: cite.boxShadow } : g?.style}
            >
              {content ?? v}
            </td>
          );
        })}
      </tr>
    );
  };
  const headCites = header && cited.length ? citationsInRows(cited, 0, 0) : undefined;

  return (
    // Scrolls on its own (the header stays in view), so it is a keyboard stop, unless the grid
    // itself takes focus.
    <div ref={scrollRef} className="dp-table-scroll" tabIndex={grid ? undefined : 0} role="region" aria-label={m.tableArea}>
      <table
        ref={(el) => {
          tableRef.current = el;
          if (grid?.tableRef) grid.tableRef.current = el;
        }}
        className="dp-table"
        data-virtual={virtual || undefined}
        style={widths ? { tableLayout: 'fixed', width: rowNumWidth + widths.reduce((a, w) => a + w, 0) } : undefined}
        {...grid?.table}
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
          <tr aria-rowindex={grid ? 1 : undefined}>
            <td className="dp-table__corner" />
            {Array.from({ length: cols }, (_, c) => {
              const cite = citeCell(headCites, 0, c);
              return (
                // Without a header row the columns are named A, B, C…: names, not data.
                <th
                  key={c}
                  scope="col"
                  data-search-skip={header ? undefined : true}
                  data-citation-cells={cite?.ids}
                  className={cite?.className}
                  style={cite ? { boxShadow: cite.boxShadow } : undefined}
                >
                  {header ? header[c] ?? '' : columnName(c)}
                </th>
              );
            })}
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
  );
}
