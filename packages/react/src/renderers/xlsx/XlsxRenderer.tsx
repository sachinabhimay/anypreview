import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  columnLetters,
  parseCellRef,
  parseXlsx,
  type BorderEdge,
  type Cell,
  type CellStyle,
  type FontStyle,
  type Sheet,
  type SheetDrawing,
  type TextRun,
  type Workbook,
} from '@doc-preview/core';
import type { RendererProps } from '../../types';
import { fontFamily } from '../../fonts';
import { ChartView } from '../../chart/ChartView';
import { useBlobUrls } from '../../useObjectUrl';

/** Phase 1 renders plain DOM; beyond this many cells we truncate (virtualized grid comes later). */
const MAX_CELLS = 60_000;
const MAX_COLS = 200;
const HEADER_HEIGHT = 20;
const GRIDLINE = '1px solid #e1e1e1';

function fontCss(font: Partial<FontStyle>): CSSProperties {
  const css: CSSProperties = {};
  if (font.name) css.fontFamily = fontFamily(font.name);
  if (font.size) css.fontSize = `${font.size}pt`;
  if (font.bold !== undefined) css.fontWeight = font.bold ? 700 : 400;
  if (font.italic !== undefined) css.fontStyle = font.italic ? 'italic' : 'normal';
  const deco = [font.underline && font.underline !== 'none' ? 'underline' : '', font.strike ? 'line-through' : ''].filter(Boolean).join(' ');
  if (deco) css.textDecoration = deco;
  if (font.underline === 'double') css.textDecorationStyle = 'double';
  if (font.color) css.color = font.color;
  if (font.vertAlign) {
    css.verticalAlign = font.vertAlign === 'superscript' ? 'super' : 'sub';
    css.fontSize = `${(font.size ?? 11) * 0.7}pt`;
  }
  return css;
}

const BORDER_CSS: Record<BorderEdge['style'], string> = {
  thin: '1px solid',
  hair: '1px dotted',
  medium: '2px solid',
  thick: '3px solid',
  double: '3px double',
  dashed: '1px dashed',
  dotted: '1px dotted',
  mediumDashed: '2px dashed',
  dashDot: '1px dashed',
  mediumDashDot: '2px dashed',
  dashDotDot: '1px dotted',
  mediumDashDotDot: '2px dotted',
  slantDashDot: '2px dashed',
};

const edgeCss = (e: BorderEdge) => `${BORDER_CSS[e.style]} ${e.color}`;

/** Where two cells share an edge and both define a border, the heavier one is drawn (as Excel does). */
const BORDER_WEIGHT: Record<BorderEdge['style'], number> = {
  hair: 1, dotted: 2, dashDotDot: 3, dashDot: 4, dashed: 5, thin: 6,
  mediumDashDotDot: 7, slantDashDot: 8, mediumDashDot: 9, mediumDashed: 10, medium: 11, thick: 12, double: 13,
};

function heavier(a: BorderEdge | undefined, b: BorderEdge | undefined): BorderEdge | undefined {
  if (!a) return b;
  if (!b) return a;
  return BORDER_WEIGHT[b.style] > BORDER_WEIGHT[a.style] ? b : a;
}

function horizontalAlign(style: CellStyle, cell: Cell | undefined): CSSProperties['textAlign'] {
  switch (style.align.horizontal) {
    case 'left':
    case 'fill':
      return 'left';
    case 'center':
    case 'centerContinuous':
    case 'distributed':
      return 'center';
    case 'right':
      return 'right';
    case 'justify':
      return 'justify';
    default:
      // "General": numbers and dates right, booleans and errors centred, text left.
      if (!cell) return 'left';
      if (cell.type === 'number' || cell.type === 'date') return 'right';
      if (cell.type === 'boolean' || cell.type === 'error') return 'center';
      return 'left';
  }
}

/** Static part of a style, shared by every cell using it. */
function baseCss(style: CellStyle): CSSProperties {
  const css: CSSProperties = { ...fontCss(style.font) };
  if (style.fill?.gradient) css.backgroundImage = style.fill.gradient;
  else if (style.fill?.color) css.backgroundColor = style.fill.color;
  css.verticalAlign = style.align.vertical === 'top' ? 'top' : style.align.vertical === 'center' ? 'middle' : 'bottom';
  css.whiteSpace = style.align.wrap ? 'pre-wrap' : 'pre';
  if (style.align.wrap) css.overflowWrap = 'anywhere';
  if (style.align.indent) {
    const pad = 2 + style.align.indent * 9;
    if (style.align.horizontal === 'right') css.paddingRight = pad;
    else css.paddingLeft = pad;
  }
  return css;
}

function Runs({ runs }: { runs: TextRun[] }) {
  return (
    <>
      {runs.map((r, i) => (
        <span key={i} style={r.font ? fontCss(r.font) : undefined}>
          {r.text}
        </span>
      ))}
    </>
  );
}

interface Selection {
  row: number;
  col: number;
}

interface Layout {
  rows: number[];
  cols: number[];
  truncatedRows: boolean;
  truncatedCols: boolean;
  /** "r,c" of the top-left cell → spans in visible rows/cols. */
  spans: Map<string, { rowSpan: number; colSpan: number; r2: number; c2: number }>;
  covered: Set<string>;
}

function computeLayout(sheet: Sheet): Layout {
  // Show the used range plus some empty grid, like Excel does.
  const wantCols = Math.min(MAX_COLS, Math.max(sheet.colCount + 3, 12));
  const allCols: number[] = [];
  for (let c = 0; c < wantCols; c++) if (!sheet.cols.get(c)?.hidden) allCols.push(c);
  const maxRows = Math.max(1, Math.floor(MAX_CELLS / Math.max(1, allCols.length)));
  const wantRows = Math.max(sheet.rowCount + 10, 40);
  const rows: number[] = [];
  for (let r = 0; r < wantRows && rows.length < maxRows; r++) if (!sheet.rows.get(r)?.hidden) rows.push(r);

  const spans: Layout['spans'] = new Map();
  const covered = new Set<string>();
  for (const m of sheet.merges) {
    // Span counts only visible rows/columns; anchor at the first visible cell of the range.
    const vr = rows.filter((r) => r >= m.r1 && r <= m.r2);
    const vc = allCols.filter((c) => c >= m.c1 && c <= m.c2);
    if (!vr.length || !vc.length) continue;
    const anchor = `${vr[0]},${vc[0]}`;
    spans.set(anchor, { rowSpan: vr.length, colSpan: vc.length, r2: m.r2, c2: m.c2 });
    for (const r of vr) for (const c of vc) if (`${r},${c}` !== anchor) covered.add(`${r},${c}`);
  }
  return {
    rows,
    cols: allCols,
    truncatedRows: rows.length < sheet.rowCount - [...sheet.rows.values()].filter((r) => r.hidden).length,
    truncatedCols: sheet.colCount > MAX_COLS,
    spans,
    covered,
  };
}

export default function XlsxRenderer({ data, zoom: zoomRequest, onInfo, registerNavigation }: RendererProps) {
  // Spreadsheets have no page to fit: fit modes mean 100%.
  const zoom = typeof zoomRequest === 'number' ? zoomRequest : 1;
  const parsed = useMemo((): { wb: Workbook } | { error: Error } => {
    try {
      return { wb: parseXlsx(data) };
    } catch (err) {
      return { error: err instanceof Error ? err : new Error(String(err)) };
    }
  }, [data]);

  if ('error' in parsed) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>The spreadsheet could not be read.</strong>
        <span>{parsed.error.message}</span>
      </div>
    );
  }
  return <WorkbookView wb={parsed.wb} zoom={zoom} onInfo={onInfo} registerNavigation={registerNavigation} />;
}

function WorkbookView({ wb, zoom, onInfo, registerNavigation }: { wb: Workbook; zoom: number } & Pick<RendererProps, 'onInfo' | 'registerNavigation'>) {
  const visible = useMemo(() => wb.sheets.map((s, i) => ({ s, i })).filter(({ s }) => s.state === 'visible'), [wb]);
  const [active, setActive] = useState(visible[0]?.i ?? 0);
  const [selection, setSelection] = useState<Selection>({ row: 0, col: 0 });
  const [pendingScroll, setPendingScroll] = useState<Selection>();
  const sheet = wb.sheets[active];
  // Sheets are the "pages" for navigation.
  const activeIndex = Math.max(0, visible.findIndex((v) => v.i === active));
  useEffect(() => {
    onInfo?.({ pageCount: visible.length, currentPage: activeIndex + 1, pageLabel: 'sheet', scale: zoom });
  }, [visible.length, activeIndex, zoom, onInfo]);
  useEffect(() => {
    registerNavigation?.({
      goTo: (n) => {
        const target = visible[Math.min(Math.max(n, 1), visible.length) - 1];
        if (!target) return;
        setActive(target.i);
        setSelection({ row: 0, col: 0 });
      },
    });
    return () => registerNavigation?.(null);
  }, [visible, registerNavigation]);
  const media = useBlobUrls(wb.media, () => [...wb.media].map(([p, m]) => [p, new Blob([m.bytes as BlobPart], { type: m.mime })] as [string, Blob]));

  const followLink = (href: string) => {
    // Internal links look like "#Sheet2!B4" or "#'My sheet'!A1".
    const m = /^#'?(.+?)'?!\$?([A-Z]+\$?\d+)/i.exec(href);
    if (!m) return;
    const idx = wb.sheets.findIndex((s) => s.name === m[1]);
    const ref = parseCellRef(m[2]!.replace(/\$/g, ''));
    if (idx < 0 || !ref) return;
    setActive(idx);
    setSelection(ref);
    setPendingScroll(ref);
  };

  if (!sheet) return <div className="dp-message">This workbook has no visible sheets.</div>;
  const selected = sheet.cells.get(selection.row)?.get(selection.col);
  const formulaText = selected ? (selected.formula ? `=${selected.formula}` : selected.type === 'string' ? String(selected.value) : selected.text) : '';

  return (
    <div className="dp-xl">
      <div className="dp-xl__formula">
        <span className="dp-xl__ref">{`${columnLetters(selection.col)}${selection.row + 1}`}</span>
        <span className="dp-xl__fx" aria-hidden>
          fx
        </span>
        <span className="dp-xl__value" title={formulaText}>
          {formulaText}
        </span>
      </div>
      {sheet.unsupported.length > 0 && (
        <div className="dp-xl__notice">Not shown yet: {sheet.unsupported.join(', ')}.</div>
      )}
      {sheet.isChartSheet ? (
        <ChartSheetView key={active} sheet={sheet} zoom={zoom} />
      ) : (
      <SheetGrid
        key={active}
        wb={wb}
        sheet={sheet}
        media={media}
        zoom={zoom}
        selection={selection}
        onSelect={setSelection}
        onLink={followLink}
        scrollTo={pendingScroll}
        onScrolled={() => setPendingScroll(undefined)}
      />
      )}
      {visible.length > 0 && (
        <div className="dp-xl__tabs" role="tablist" aria-label="Sheets">
          {visible.map(({ s, i }) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === active}
              className="dp-xl__tab"
              style={s.tabColor ? ({ '--dp-tab-color': s.tabColor } as CSSProperties) : undefined}
              onClick={() => {
                setActive(i);
                setSelection({ row: 0, col: 0 });
              }}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface GridProps {
  wb: Workbook;
  sheet: Sheet;
  media: Map<string, string>;
  zoom: number;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onLink: (href: string) => void;
  scrollTo?: Selection;
  onScrolled: () => void;
}

function SheetGrid({ wb, sheet, media, zoom, selection, onSelect, onLink, scrollTo, onScrolled }: GridProps) {
  const layout = useMemo(() => computeLayout(sheet), [sheet]);
  const styleCss = useMemo(() => wb.styles.map(baseCss), [wb]);
  const scrollRef = useRef<HTMLDivElement>(null);

  const colWidth = (c: number) => sheet.cols.get(c)?.width ?? sheet.defaultColWidth;
  const rowHeight = (r: number) => sheet.rows.get(r)?.height ?? sheet.defaultRowHeight;
  const rowHeaderWidth = Math.max(36, String((layout.rows[layout.rows.length - 1] ?? 0) + 1).length * 8 + 14);

  // Offsets for frozen (sticky) rows and columns.
  const stickyTop = new Map<number, number>();
  {
    let y = HEADER_HEIGHT;
    for (const r of layout.rows) {
      if (r >= sheet.frozenRows) break;
      stickyTop.set(r, y);
      y += rowHeight(r);
    }
  }
  const stickyLeft = new Map<number, number>();
  {
    let x = rowHeaderWidth;
    for (const c of layout.cols) {
      if (c >= sheet.frozenCols) break;
      stickyLeft.set(c, x);
      x += colWidth(c);
    }
  }
  const lastFrozenRow = [...stickyTop.keys()].pop();
  const lastFrozenCol = [...stickyLeft.keys()].pop();

  useEffect(() => {
    if (!scrollTo) return;
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-cell="${scrollTo.row},${scrollTo.col}"]`);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    onScrolled();
  }, [scrollTo, onScrolled]);

  const cellAt = (r: number, c: number) => sheet.cells.get(r)?.get(c);
  const styleOf = (r: number, c: number, cell: Cell | undefined) =>
    cell?.style ?? sheet.rows.get(r)?.style ?? sheet.cols.get(c)?.style ?? 0;

  const totalWidth = rowHeaderWidth + layout.cols.reduce((a, c) => a + colWidth(c), 0);

  return (
    <div ref={scrollRef} className="dp-xl__scroll" dir={sheet.rightToLeft ? 'rtl' : undefined}>
      <div className="dp-xl__canvas" style={{ zoom, width: totalWidth }}>
      <table className="dp-xl__grid" style={{ width: totalWidth }}>
        <colgroup>
          <col style={{ width: rowHeaderWidth }} />
          {layout.cols.map((c) => (
            <col key={c} style={{ width: colWidth(c) }} />
          ))}
        </colgroup>
        <thead>
          <tr style={{ height: HEADER_HEIGHT }}>
            <th className="dp-xl__corner" />
            {layout.cols.map((c) => (
              <th
                key={c}
                className="dp-xl__colhead"
                data-active={c === selection.col || undefined}
                style={stickyLeft.has(c) ? { left: stickyLeft.get(c), zIndex: 5 } : undefined}
              >
                {columnLetters(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {layout.rows.map((r) => {
            const top = stickyTop.get(r);
            return (
              <tr key={r} style={{ height: rowHeight(r) }}>
                <th
                  className="dp-xl__rowhead"
                  data-active={r === selection.row || undefined}
                  style={top !== undefined ? { top, zIndex: 5 } : undefined}
                >
                  {r + 1}
                </th>
                {layout.cols.map((c, ci) => {
                  const key = `${r},${c}`;
                  if (layout.covered.has(key)) return null;
                  const cell = cellAt(r, c);
                  const span = layout.spans.get(key);
                  const style = wb.styles[styleOf(r, c, cell)] ?? wb.styles[0]!;
                  const css: CSSProperties = { ...styleCss[styleOf(r, c, cell)] };
                  css.textAlign = horizontalAlign(style, cell);
                  if (cell?.formatColor) css.color = cell.formatColor;

                  // Each grid line is drawn once, by the cell on its left / above.
                  const lastRow = span ? span.r2 : r;
                  const rightNeighbor = layout.cols[ci + (span?.colSpan ?? 1)];
                  const rightNStyle = rightNeighbor !== undefined ? wb.styles[styleOf(r, rightNeighbor, cellAt(r, rightNeighbor))] : undefined;
                  const belowStyle = wb.styles[styleOf(lastRow + 1, c, cellAt(lastRow + 1, c))];
                  const right = heavier(style.border.right, rightNStyle?.border.left);
                  const bottom = heavier(style.border.bottom, belowStyle?.border.top);
                  const filled = !!(style.fill?.color || style.fill?.gradient);
                  css.borderRight = right ? edgeCss(right) : sheet.showGridLines && !filled ? GRIDLINE : '1px solid transparent';
                  css.borderBottom = bottom ? edgeCss(bottom) : sheet.showGridLines && !filled ? GRIDLINE : '1px solid transparent';
                  // Left / top borders of the first column / row have no cell before them.
                  if (ci === 0 && style.border.left) css.borderLeft = edgeCss(style.border.left);
                  if (r === layout.rows[0] && style.border.top) css.borderTop = edgeCss(style.border.top);

                  // Text that doesn't fit spills into empty cells to the right, as in Excel.
                  const text = cell?.text ?? '';
                  const nextEmpty = rightNeighbor === undefined || !cellAt(r, rightNeighbor)?.text;
                  const spills =
                    !!text && !span && !style.align.wrap && cell?.type === 'string' && css.textAlign === 'left' && nextEmpty;

                  const top = stickyTop.get(r);
                  const left = stickyLeft.get(c);
                  if (top !== undefined || left !== undefined) {
                    css.position = 'sticky';
                    if (top !== undefined) css.top = top;
                    if (left !== undefined) css.left = left;
                    css.zIndex = top !== undefined && left !== undefined ? 4 : 3;
                    css.backgroundColor ??= '#ffffff';
                  }
                  if (r === lastFrozenRow) css.boxShadow = 'inset 0 -1px 0 #9aa0a6';
                  if (c === lastFrozenCol) css.boxShadow = `${css.boxShadow ? `${css.boxShadow}, ` : ''}inset -1px 0 0 #9aa0a6`;

                  const isSelected = selection.row === r && selection.col === c;
                  let content: ReactNode = cell?.runs ? <Runs runs={cell.runs} /> : text;
                  if (cell?.link && text) {
                    const external = !cell.link.startsWith('#');
                    content = (
                      <a
                        href={external ? cell.link : undefined}
                        target={external ? '_blank' : undefined}
                        rel={external ? 'noopener noreferrer nofollow' : undefined}
                        onClick={(e) => {
                          if (!external) {
                            e.preventDefault();
                            // Don't let the cell's own click re-select it after jumping.
                            e.stopPropagation();
                            onLink(cell.link!);
                          }
                        }}
                        role={external ? undefined : 'link'}
                        tabIndex={external ? undefined : 0}
                      >
                        {content}
                      </a>
                    );
                  }
                  if (style.align.rotation) {
                    const rot = style.align.rotation;
                    content = (
                      <span className="dp-xl__rotated" style={rot === 255 ? { writingMode: 'vertical-rl', textOrientation: 'upright' } : { transform: `rotate(${rot <= 90 ? -rot : rot - 90}deg)` }}>
                        {content}
                      </span>
                    );
                  }

                  return (
                    <td
                      key={c}
                      data-cell={key}
                      rowSpan={span && span.rowSpan > 1 ? span.rowSpan : undefined}
                      colSpan={span && span.colSpan > 1 ? span.colSpan : undefined}
                      className={[isSelected && 'dp-xl__sel', spills && 'dp-xl__spill'].filter(Boolean).join(' ') || undefined}
                      style={css}
                      onClick={() => onSelect({ row: r, col: c })}
                    >
                      {spills ? <span className="dp-xl__spilltext">{content}</span> : content}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {sheet.drawings.map((d, i) => {
        const box = drawingBox(d, sheet, layout, rowHeaderWidth, colWidth, rowHeight);
        return box ? <DrawingView key={i} d={d} box={box} media={media} /> : null;
      })}
      </div>
      {(layout.truncatedRows || layout.truncatedCols) && (
        <div className="dp-xl__truncated">
          Showing the first {layout.rows.length.toLocaleString()} rows and {layout.cols.length} columns. Large-sheet support is coming.
        </div>
      )}
    </div>
  );
}

/** Pixel position of a drawing over the grid, from its cell anchors and the visible column/row sizes. */
function drawingBox(
  d: SheetDrawing,
  sheet: Sheet,
  layout: { rows: number[]; cols: number[] },
  rowHeaderWidth: number,
  colWidth: (c: number) => number,
  rowHeight: (r: number) => number,
): { x: number; y: number; w: number; h: number } | undefined {
  const xOf = (col: number, off: number) => {
    let x = rowHeaderWidth;
    for (const c of layout.cols) {
      if (c >= col) break;
      x += colWidth(c);
    }
    // Beyond the rendered columns: extend with default widths.
    const last = layout.cols[layout.cols.length - 1] ?? -1;
    if (col > last + 1) x += (col - last - 1) * sheet.defaultColWidth;
    return x + (sheet.cols.get(col)?.hidden ? 0 : off);
  };
  const yOf = (row: number, off: number) => {
    let y = HEADER_HEIGHT;
    for (const r of layout.rows) {
      if (r >= row) break;
      y += rowHeight(r);
    }
    const last = layout.rows[layout.rows.length - 1] ?? -1;
    if (row > last + 1) y += (row - last - 1) * sheet.defaultRowHeight;
    return y + (sheet.rows.get(row)?.hidden ? 0 : off);
  };
  if (d.from) {
    const x = xOf(d.from.col, d.from.colOff);
    const y = yOf(d.from.row, d.from.rowOff);
    if (d.to) return { x, y, w: Math.max(1, xOf(d.to.col, d.to.colOff) - x), h: Math.max(1, yOf(d.to.row, d.to.rowOff) - y) };
    if (d.size) return { x, y, ...{ w: d.size.w, h: d.size.h } };
  }
  if (d.pos && d.size) return { x: rowHeaderWidth + d.pos.x, y: HEADER_HEIGHT + d.pos.y, w: d.size.w, h: d.size.h };
  return undefined;
}

function DrawingView({ d, box, media }: { d: SheetDrawing; box: { x: number; y: number; w: number; h: number }; media: Map<string, string> }) {
  const style: CSSProperties = { position: 'absolute', left: box.x, top: box.y, width: box.w, height: box.h };
  if (d.kind === 'chart' && d.chart) {
    return (
      <div className="dp-xl__drawing" style={style}>
        <ChartView chart={d.chart} width={box.w} height={box.h} label={d.name} />
      </div>
    );
  }
  const url = d.src ? media.get(d.src) : undefined;
  if (d.kind === 'image' && url) {
    return <img className="dp-xl__drawing" src={url} alt={d.name ?? ''} style={{ ...style, objectFit: 'fill' }} draggable={false} />;
  }
  return (
    <div className="dp-xl__drawing dp-xl__drawing--placeholder" style={style}>
      {d.name ?? 'Drawing'}
    </div>
  );
}

/** A chart sheet: one chart filling the view. */
function ChartSheetView({ sheet, zoom }: { sheet: Sheet; zoom: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize({ w: Math.max(200, el.clientWidth - 32), h: Math.max(160, el.clientHeight - 32) });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const chart = sheet.drawings.find((d) => d.kind === 'chart')?.chart;
  return (
    <div ref={ref} className="dp-xl__chartsheet">
      {chart ? (
        <div style={{ zoom }}>
          <ChartView chart={chart} width={size.w / zoom} height={size.h / zoom} label={sheet.name} />
        </div>
      ) : (
        <div className="dp-message">This chart sheet has no chart that can be shown yet.</div>
      )}
    </div>
  );
}
