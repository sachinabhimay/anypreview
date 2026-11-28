import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import {
  columnLetters,
  copyRange,
  cellAt,
  expandToMerges,
  textAt,
  parseCellRef,
  rangeOf,
  type CellRange,
  type BorderEdge,
  type Cell,
  type CellStyle,
  type FontStyle,
  type Sheet,
  type SheetComment,
  type SheetDrawing,
  type TextRun,
  type Workbook,
} from '@anypreview/core';
import type { RendererProps } from '../../types';
import { fontFamily } from '../../fonts';
import { ChartView } from '../../chart/ChartView';
import { useBlobUrls } from '../../useObjectUrl';
import { CfIcon } from './CfIcon';
import { ElementView, SlideContext } from '../pptx/slide';
import { fitNumber, fontString, measureText, useFontsVersion } from './cellFit';
import { onTabListKeyDown } from '../../a11y';
import { useI18n } from '../../messages';
import { cloneForPrint, type PrintJob } from '../../print';
import { useBlockHeights, useNearBlocks } from '../../virtual';
import { useWorkbook, type WorkbookState } from '../../parse';

/** Excel's limits: rows and columns beyond these are never laid out. */
const MAX_ROWS = 1_048_576;
const MAX_COLS = 16_384;
/** Sheets with more visible rows than this mount groups of rows only near the view. */
const VIRTUAL_MIN_ROWS = 2000;
const BLOCK_ROWS = 100;
/** Sheets with more (unfrozen) columns than this mount only the columns near the view. */
const VIRTUAL_MIN_COLS = 64;
/** Column windows move in steps of this many columns, so scrolling re-renders rarely. */
const COL_CHUNK = 16;
const HEADER_HEIGHT = 20;
const GRIDLINE = '1px solid #e1e1e1';
/** Horizontal padding plus the right border of a cell. */
const CELL_CHROME = 7;
/** Room a number may use before it counts as too wide: the cell minus its border and part of the padding (Excel's margins are ~2px). */
const FIT_CHROME = 5;
/** Smallest size a drag can give a column / row, so its edge stays reachable. */
const MIN_COL = 4;
const MIN_ROW = 4;

/** Column widths / row heights the viewer changed, by index (CSS px at 100%). */
interface SizeOverrides {
  cols: Record<number, number>;
  rows: Record<number, number>;
}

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
  /** The active cell (shown in the formula bar). */
  row: number;
  col: number;
  /** The range's other corner when more than one cell is selected. */
  end?: { row: number; col: number };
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
  const wantRows = Math.min(MAX_ROWS, Math.max(sheet.rowCount + 10, 40));
  const rows: number[] = [];
  for (let r = 0; r < wantRows; r++) if (!sheet.rows.get(r)?.hidden) rows.push(r);

  const spans: Layout['spans'] = new Map();
  const covered = new Set<string>();
  // First index in a sorted list at or after `v` (layouts can have a million rows).
  const lowerBound = (list: number[], v: number) => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]! < v) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const between = (list: number[], a: number, b: number) => {
    const out: number[] = [];
    for (let i = lowerBound(list, a); i < list.length && list[i]! <= b; i++) out.push(list[i]!);
    return out;
  };
  for (const m of sheet.merges) {
    // Span counts only visible rows/columns; anchor at the first visible cell of the range.
    const vr = between(rows, m.r1, m.r2);
    const vc = between(allCols, m.c1, m.c2);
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

export default function XlsxRenderer({ data, detection, zoom: zoomRequest, options, onInfo, registerNavigation }: RendererProps) {
  // Spreadsheets have no page to fit: fit modes mean 100%.
  const zoom = typeof zoomRequest === 'number' ? zoomRequest : 1;
  const { m } = useI18n();
  // The sheet on screen (undefined: the first visible one). Kept here so the workbook hook can read
  // it in place during render.
  const [active, setActive] = useState<number>();
  const book = useWorkbook(detection.kind === 'ods' ? 'ods' : 'xlsx', data, options, active);
  if (book.status === 'pending' || !book.workbook) {
    if (book.status === 'error') return <ReadFailed error={book.error!} />;
    return (
      <div className="dp-message" role="status">
        <div className="dp-spinner" aria-hidden />
        <span>{m.reading}</span>
      </div>
    );
  }
  return <WorkbookView wb={book.workbook} book={book} active={active} setActive={setActive} zoom={zoom} onInfo={onInfo} registerNavigation={registerNavigation} />;
}

function ReadFailed({ error }: { error: Error }) {
  const { m } = useI18n();
  return (
    <div className="dp-message dp-message--error" role="alert">
      <strong>{m.readFailed('spreadsheet')}</strong>
      <span>{error.message}</span>
    </div>
  );
}

function WorkbookView({
  wb,
  book,
  active: activeSheet,
  setActive,
  zoom,
  onInfo,
  registerNavigation,
}: { wb: Workbook; book: WorkbookState; active: number | undefined; setActive: (i: number) => void; zoom: number } & Pick<RendererProps, 'onInfo' | 'registerNavigation'>) {
  const visible = useMemo(() => wb.sheets.map((s, i) => ({ s, i })).filter(({ s }) => s.state === 'visible'), [wb]);
  const { m } = useI18n();
  const rootRef = useRef<HTMLDivElement>(null);
  // Printing prints the sheet on screen, as Excel's default "active sheet" does.
  useEffect(() => {
    onInfo?.({ print: () => (rootRef.current ? sheetPrintJob(rootRef.current) : {}) });
  }, [onInfo]);
  const active = activeSheet ?? visible[0]?.i ?? 0;
  const [selection, setSelection] = useState<Selection>({ row: 0, col: 0 });
  const [pendingScroll, setPendingScroll] = useState<Selection>();
  // Resized columns and rows, kept per sheet so switching tabs doesn't lose them.
  const [sizes, setSizes] = useState<Record<number, SizeOverrides>>({});
  const onResize = useCallback(
    (kind: 'cols' | 'rows', index: number, size: number | undefined) =>
      setSizes((all) => {
        const cur = all[active] ?? { cols: {}, rows: {} };
        const next = { ...cur[kind] };
        if (size === undefined) delete next[index];
        else next[index] = size;
        return { ...all, [active]: { ...cur, [kind]: next } };
      }),
    [active],
  );
  const sheet = wb.sheets[active];
  // Sheets are read when their tab is first shown.
  const { load } = book;
  useEffect(() => {
    if (sheet?.pending) load(active);
  }, [sheet, active, load]);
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

  if (!sheet) return <div className="dp-message">{m.noVisibleSheets}</div>;
  const selected = sheet.pending ? undefined : cellAt(sheet.cells, selection.row, selection.col);
  const formulaText = selected ? (selected.formula ? `=${selected.formula}` : selected.type === 'string' ? String(selected.value) : selected.text) : '';

  return (
    <div ref={rootRef} className="dp-xl">
      <div className="dp-xl__formula">
        <span className="dp-xl__ref">{`${columnLetters(selection.col)}${selection.row + 1}`}</span>
        <span className="dp-xl__fx" aria-hidden>
          fx
        </span>
        <span className="dp-xl__value" title={formulaText}>
          {formulaText}
        </span>
      </div>
      {!sheet.pending && sheet.unsupported.length > 0 && (
        <div className="dp-xl__notice">{m.notShownYet(sheet.unsupported)}</div>
      )}
      {sheet.pending ? (
        book.sheetError(active) ? (
          <ReadFailed error={book.sheetError(active)!} />
        ) : (
          <div className="dp-message dp-xl__loading" role="status">
            <div className="dp-spinner" aria-hidden />
            <span>{m.reading}</span>
          </div>
        )
      ) : sheet.isChartSheet ? (
        <ChartSheetView key={active} sheet={sheet} zoom={zoom} />
      ) : (
      <SheetGrid
        key={active}
        wb={wb}
        sheet={sheet}
        media={media}
        zoom={zoom}
        sizes={sizes[active]}
        onResize={onResize}
        selection={selection}
        onSelect={setSelection}
        onLink={followLink}
        scrollTo={pendingScroll}
        onScrolled={() => setPendingScroll(undefined)}
        onInfo={onInfo}
      />
      )}
      {visible.length > 0 && (
        <div className="dp-xl__tabs" role="tablist" aria-label={m.sheets} onKeyDown={onTabListKeyDown}>
          {visible.map(({ s, i }) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === active}
              tabIndex={i === active ? 0 : -1}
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
  sizes?: SizeOverrides;
  onResize: (kind: 'cols' | 'rows', index: number, size: number | undefined) => void;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onLink: (href: string) => void;
  scrollTo?: Selection;
  onScrolled: () => void;
  onInfo?: RendererProps['onInfo'];
}

function SheetGrid({ wb, sheet, media, zoom, sizes, onResize, selection, onSelect, onLink, scrollTo, onScrolled, onInfo }: GridProps) {
  const layout = useMemo(() => computeLayout(sheet), [sheet]);
  const { m } = useI18n();
  const styleCss = useMemo(() => wb.styles.map(baseCss), [wb]);
  const styleFont = useMemo(() => wb.styles.map((st) => fontString(st.font)), [wb]);
  useFontsVersion();
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const guideRef = useRef<HTMLDivElement>(null);
  const comments = useMemo(() => new Map(sheet.comments.map((cm) => [`${cm.row},${cm.col}`, cm])), [sheet]);
  // The comment shown: the one under the pointer, else the one on the cell the user clicked
  // (so touch and keyboard users can read it too; not the default A1 selection on load).
  const [hoverComment, setHoverComment] = useState<string>();
  const [pinnedComment, setPinnedComment] = useState<string>();
  const shownComment = hoverComment ?? pinnedComment;

  const colWidth = (c: number) => sizes?.cols[c] ?? sheet.cols.get(c)?.width ?? sheet.defaultColWidth;
  const rowHeight = (r: number) => sizes?.rows[r] ?? sheet.rows.get(r)?.height ?? sheet.defaultRowHeight;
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
    if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    else {
      scrollToRowRef.current(scrollTo.row);
      scrollToColRef.current(scrollTo.col);
    }
    onScrolled();
  }, [scrollTo, onScrolled]);

  const cellOfSheet = (r: number, c: number) => cellAt(sheet.cells, r, c);
  const scrollToRowRef = useRef<(r: number) => void>(() => {});
  const scrollToColRef = useRef<(c: number) => void>(() => {});

  // ---------- range selection ----------
  const range: CellRange = useMemo(
    () => expandToMerges(rangeOf(selection, selection.end ?? selection), sheet.merges),
    [selection, sheet.merges],
  );
  const multi = range.r1 !== range.r2 || range.c1 !== range.c2;
  const inRange = (r: number, c: number) => multi && r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2;
  const dragRef = useRef<'cells' | 'cols' | 'rows' | undefined>(undefined);
  // Latest selection, so fast key repeats and drags never act on a stale render.
  const selRef = useRef(selection);
  selRef.current = selection;
  const select = (s: Selection) => {
    selRef.current = s;
    onSelect(s);
  };
  const firstRow = layout.rows[0] ?? 0;
  const lastRow = layout.rows[layout.rows.length - 1] ?? 0;
  const firstCol = layout.cols[0] ?? 0;
  const lastCol = layout.cols[layout.cols.length - 1] ?? 0;
  const mergeAt = (r: number, c: number) => sheet.merges.find((m) => r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2);
  const focusGrid = () => tableRef.current?.focus({ preventScroll: true });
  // Cells get ids so the grid can point screen readers at the active one (aria-activedescendant).
  const uid = useId();
  const cellId = (r: number, c: number) => `${uid}-c${r}-${c}`;
  const activeMerge = mergeAt(selection.row, selection.col);
  const activeId = cellId(activeMerge ? activeMerge.r1 : selection.row, activeMerge ? activeMerge.c1 : selection.col);
  const reveal = (r: number, c: number) => {
    const m = mergeAt(r, c);
    const td = scrollRef.current?.querySelector<HTMLElement>(`[data-cell="${m ? m.r1 : r},${m ? m.c1 : c}"]`);
    if (td) td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    else {
      scrollToRowRef.current(m ? m.r1 : r);
      scrollToColRef.current(m ? m.c1 : c);
    }
  };

  useEffect(() => {
    const up = () => (dragRef.current = undefined);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, []);

  // Copy the selected range (Ctrl/Cmd+C or the browser's Copy) as TSV plus an HTML table.
  useEffect(() => {
    const onCopy = (e: ClipboardEvent) => {
      const host = scrollRef.current;
      if (!host || !host.contains(document.activeElement)) return;
      // Text the user selected in the page (e.g. inside a comment card) copies as usual.
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString()) return;
      const { text, html } = copyRange(sheet, wb.styles, range);
      e.clipboardData?.setData('text/plain', text);
      e.clipboardData?.setData('text/html', html);
      e.preventDefault();
    };
    document.addEventListener('copy', onCopy);
    return () => document.removeEventListener('copy', onCopy);
  }, [sheet, wb.styles, range]);

  /** One step from (r, c) through visible rows / columns, leaving merged blocks by their far edge. */
  /**
   * Ctrl+Arrow, as in Excel: from a filled cell with a filled neighbour, go to the last filled cell
   * of that run; otherwise go to the next filled cell (or the edge of the grid if there is none).
   */
  const edge = (list: number[], from: number, dir: number, filled: (k: number) => boolean) => {
    let k = list.indexOf(from);
    const inside = (i: number) => i >= 0 && i < list.length;
    if (filled(k) && inside(k + dir) && filled(k + dir)) {
      while (inside(k + dir) && filled(k + dir)) k += dir;
    } else {
      k += dir;
      while (inside(k) && !filled(k)) k += dir;
      if (!inside(k)) k = dir > 0 ? list.length - 1 : 0;
    }
    return list[Math.min(Math.max(k, 0), list.length - 1)]!;
  };
  const step = (r: number, c: number, dr: number, dc: number, toEdge: boolean) => {
    const m = mergeAt(r, c);
    const has = (row: number, col: number) => !!textAt(sheet.cells, row, col);
    if (dr) {
      const from = m ? (dr > 0 ? m.r2 : m.r1) : r;
      const i = layout.rows.indexOf(from);
      r = toEdge ? edge(layout.rows, from, dr, (k) => has(layout.rows[k]!, c)) : (layout.rows[Math.min(Math.max(i + dr, 0), layout.rows.length - 1)] ?? r);
    }
    if (dc) {
      const from = m ? (dc > 0 ? m.c2 : m.c1) : c;
      const i = layout.cols.indexOf(from);
      c = toEdge ? edge(layout.cols, from, dc, (k) => has(r, layout.cols[k]!)) : (layout.cols[Math.min(Math.max(i + dc, 0), layout.cols.length - 1)] ?? c);
    }
    return { row: r, col: c };
  };

  const onGridKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.altKey) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      select({ row: firstRow, col: firstCol, end: { row: lastRow, col: lastCol } });
      return;
    }
    const dirs: Record<string, [number, number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [1, 0], ArrowLeft: [-1, 0] };
    const d = dirs[e.key];
    if (!d) return;
    e.preventDefault();
    const horizontal = e.key === 'ArrowRight' || e.key === 'ArrowLeft';
    const rtl = sheet.rightToLeft && horizontal ? -1 : 1;
    const [dr, dc] = horizontal ? [0, d[0] * rtl] : [d[0], 0];
    if (e.shiftKey) {
      const cur = selRef.current;
      const end = cur.end ?? cur;
      const next = step(end.row, end.col, dr, dc, mod);
      select({ row: cur.row, col: cur.col, end: next });
      reveal(next.row, next.col);
    } else {
      const next = step(selRef.current.row, selRef.current.col, dr, dc, mod);
      const m = mergeAt(next.row, next.col);
      const at = m ? { row: m.r1, col: m.c1 } : next;
      select(at);
      // Show the cell's comment, as a click does, so keyboard users can read it.
      const k = `${at.row},${at.col}`;
      setPinnedComment(comments.has(k) ? k : undefined);
      reveal(next.row, next.col);
    }
  };

  const cellPointerDown = (e: ReactPointerEvent<HTMLElement>, r: number, c: number) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('a[href]')) return;
    if (e.pointerType === 'mouse') e.preventDefault(); // no text selection while dragging a range
    focusGrid();
    if (e.shiftKey) select({ row: selRef.current.row, col: selRef.current.col, end: { row: r, col: c } });
    else select({ row: r, col: c });
    if (e.pointerType === 'mouse') dragRef.current = 'cells';
  };
  const cellPointerEnter = (r: number, c: number) => {
    if (dragRef.current !== 'cells') return;
    select({ row: selRef.current.row, col: selRef.current.col, end: { row: r, col: c } });
  };
  const headerPointerDown = (e: ReactPointerEvent<HTMLElement>, kind: 'cols' | 'rows', index: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    focusGrid();
    const cols = kind === 'cols';
    const end = cols ? { row: lastRow, col: index } : { row: index, col: lastCol };
    if (e.shiftKey) {
      const a = cols ? { row: firstRow, col: selRef.current.col } : { row: selRef.current.row, col: firstCol };
      select({ ...a, end });
    } else select({ ...(cols ? { row: firstRow, col: index } : { row: index, col: firstCol }), end });
    if (e.pointerType === 'mouse') dragRef.current = kind;
  };
  const headerPointerEnter = (kind: 'cols' | 'rows', index: number) => {
    if (dragRef.current !== kind) return;
    select({ row: selRef.current.row, col: selRef.current.col, end: kind === 'cols' ? { row: lastRow, col: index } : { row: index, col: lastCol } });
  };

  // The range outline, measured from the corner cells after layout.
  const outlineRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = outlineRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return;
    const corner = (r: number, c: number) => {
      const m = mergeAt(r, c);
      return canvas.querySelector<HTMLElement>(`td[data-cell="${m ? m.r1 : r},${m ? m.c1 : c}"]`);
    };
    // Nearest visible rows / columns inside the range (hidden ones have no cells).
    const vr = layout.rows.filter((x) => x >= range.r1 && x <= range.r2);
    const vc = layout.cols.filter((x, i) => x >= range.c1 && x <= range.c2 && colShown(i));
    const a = multi && vr.length && vc.length ? corner(vr[0]!, vc[0]!) : null;
    const b = multi && vr.length && vc.length ? corner(vr[vr.length - 1]!, vc[vc.length - 1]!) : null;
    if (!a || !b) {
      box.hidden = true;
      return;
    }
    const scale = screenScale();
    const host = canvas.getBoundingClientRect();
    const ra = a.getBoundingClientRect();
    const rb = b.getBoundingClientRect();
    const left = Math.min(ra.left, rb.left);
    const right = Math.max(ra.right, rb.right);
    box.hidden = false;
    box.style.left = `${(left - host.left) / scale}px`;
    box.style.top = `${(ra.top - host.top) / scale}px`;
    box.style.width = `${(right - left) / scale}px`;
    box.style.height = `${(rb.bottom - ra.top) / scale}px`;
  });
  const styleOf = (r: number, c: number, cell: Cell | undefined) =>
    cell?.style ?? sheet.rows.get(r)?.style ?? sheet.cols.get(c)?.style ?? 0;

  const totalWidth = rowHeaderWidth + layout.cols.reduce((a, c) => a + colWidth(c), 0);

  /** Screen px per sheet px (CSS zoom on the canvas). */
  const screenScale = () => {
    const el = canvasRef.current;
    return el && el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : zoom;
  };

  // Drag a column's right edge or a row's bottom edge. The DOM is updated directly while dragging
  // (re-rendering every cell per pointer move is too slow); the size is committed on release.
  const startResize = (e: ReactPointerEvent<HTMLElement>, kind: 'cols' | 'rows', index: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    const table = tableRef.current;
    const canvas = canvasRef.current;
    if (!table || !canvas) return;
    handle.setPointerCapture(e.pointerId);
    const scale = screenScale();
    const horizontal = kind === 'cols';
    const dir = horizontal && sheet.rightToLeft ? -1 : 1;
    const start = horizontal ? colWidth(index) : rowHeight(index);
    const origin = horizontal ? e.clientX : e.clientY;
    const colEl = horizontal ? table.querySelector<HTMLElement>(`col[data-col="${index}"]`) : null;
    const rowEl = horizontal ? null : table.querySelector<HTMLElement>(`tr[data-row="${index}"]`);
    const guide = guideRef.current;
    let size = start;
    const apply = () => {
      if (colEl) {
        colEl.style.width = `${size}px`;
        const w = `${totalWidth - start + size}px`;
        table.style.width = w;
        canvas.style.width = w;
      }
      if (rowEl) rowEl.style.height = `${size}px`;
      if (guide) {
        guide.hidden = false;
        guide.textContent = horizontal ? m.resizeWidth(Math.round(size)) : m.resizeHeight(Math.round(size));
        const rect = handle.getBoundingClientRect();
        const host = scrollRef.current!.getBoundingClientRect();
        guide.style.left = `${rect.left - host.left + scrollRef.current!.scrollLeft + 8}px`;
        guide.style.top = `${rect.top - host.top + scrollRef.current!.scrollTop + 8}px`;
      }
    };
    const move = (ev: PointerEvent) => {
      const delta = ((horizontal ? ev.clientX : ev.clientY) - origin) / scale;
      size = Math.max(horizontal ? MIN_COL : MIN_ROW, Math.round(start + dir * delta));
      apply();
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      if (guide) guide.hidden = true;
      if (size !== start) onResize(kind, index, size);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  // Double-click an edge: fit the column / row to its widest / tallest content, as Excel does.
  const autoFit = (kind: 'cols' | 'rows', index: number) => {
    const table = tableRef.current;
    if (!table) return;
    const scale = screenScale();
    const horizontal = kind === 'cols';
    const cells = horizontal
      ? [...table.querySelectorAll<HTMLTableCellElement>(`td[data-cell$=",${index}"]`)].filter((td) => td.colSpan === 1)
      : [...table.querySelectorAll<HTMLTableCellElement>(`tr[data-row="${index}"] > td`)].filter((td) => td.rowSpan === 1);
    let max = 0;
    const range = document.createRange();
    for (const td of cells) {
      // Measure the real value, not the "###" shown when it didn't fit.
      const full = td.dataset.full;
      if (horizontal && full !== undefined) {
        const font = getComputedStyle(td).font;
        max = Math.max(max, measureText(full, font));
        continue;
      }
      if (!td.textContent) continue;
      range.selectNodeContents(td);
      const r = range.getBoundingClientRect();
      max = Math.max(max, (horizontal ? r.width : r.height) / scale);
    }
    if (horizontal) onResize('cols', index, max ? Math.ceil(max + CELL_CHROME + 2) : sheet.defaultColWidth);
    else onResize('rows', index, max ? Math.ceil(max + 4) : sheet.defaultRowHeight);
  };

  // ---------- windowing (large sheets) ----------
  const virtual = layout.rows.length > VIRTUAL_MIN_ROWS;
  // Blocks of ~100 rows (indexes into layout.rows); a block never splits a merge, and the first
  // one also holds the frozen rows (always mounted, they stick to the top).
  const blocks = useMemo(() => {
    if (!virtual) return [];
    const reach = layout.rows.map((_, i) => i);
    const indexOf = new Map(layout.rows.map((r, i) => [r, i]));
    for (const [key, span] of layout.spans) {
      const i = indexOf.get(Number(key.split(',')[0]));
      if (i !== undefined) reach[i] = Math.max(reach[i]!, i + span.rowSpan - 1);
    }
    const frozenEnd = layout.rows.findIndex((r) => r >= sheet.frozenRows);
    const out: Array<[number, number]> = [];
    for (let start = 0; start < layout.rows.length; ) {
      let end = Math.min(layout.rows.length, start + BLOCK_ROWS);
      if (start === 0 && frozenEnd > end) end = frozenEnd;
      for (let i = start; i < end; i++) end = Math.max(end, reach[i]! + 1);
      out.push([start, Math.min(end, layout.rows.length)]);
      start = end;
    }
    return out;
  }, [virtual, layout, sheet.frozenRows]);
  // Row tops (sheet px from the top of the grid) for placeholders and scrolling to unmounted rows.
  const rowTops = useMemo(() => {
    const tops = new Float64Array(layout.rows.length + 1);
    tops[0] = HEADER_HEIGHT;
    layout.rows.forEach((r, i) => (tops[i + 1] = tops[i]! + rowHeight(r)));
    return tops;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, sizes, sheet]);
  const nearBlocks = useNearBlocks(tableRef, blocks.length, '100%', 1);
  const blockEstimate = useCallback((b: number) => rowTops[blocks[b]![1]]! - rowTops[blocks[b]![0]]!, [rowTops, blocks]);
  const { height: blockHeight, measure: measureBlock } = useBlockHeights(blockEstimate);
  const renderBody = (row: (r: number) => ReactNode) => {
    if (!virtual) return <tbody data-block={colsVirtual ? 0 : undefined}>{layout.rows.map(row)}</tbody>;
    return blocks.map(([a, b], i) =>
      i === 0 || nearBlocks.has(i) ? (
        <tbody key={i} data-block={i} ref={measureBlock(i)}>
          {layout.rows.slice(a, b).map(row)}
        </tbody>
      ) : (
        <tbody key={i} data-block={i} aria-hidden>
          <tr style={{ height: blockHeight(i) }}>
            <td colSpan={gridColumns} className="dp-xl__placeholder" />
          </tr>
        </tbody>
      ),
    );
  };
  /** Scroll so sheet row `r` is in view even if its block is not mounted (it mounts on arrival). */
  const scrollToRow = (r: number) => {
    const scroller = scrollRef.current;
    const i = layout.rows.indexOf(r);
    if (!scroller || i < 0) return;
    const scale = screenScale();
    const top = rowTops[i]! * scale;
    const bottom = rowTops[i + 1]! * scale;
    const fi = layout.rows.findIndex((x) => x >= sheet.frozenRows);
    const frozen = (rowTops[Math.max(0, fi)] ?? HEADER_HEIGHT) * scale;
    if (top < scroller.scrollTop + frozen) scroller.scrollTop = top - frozen;
    else if (bottom > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = bottom - scroller.clientHeight + 4;
  };
  scrollToRowRef.current = scrollToRow;

  // ---------- column windowing (wide sheets) ----------
  // Frozen columns are always mounted; the others only in a window around the view, with a spacer
  // column for each run of unmounted ones. A window never splits a merge. Indexes are into layout.cols.
  const nFrozen = useMemo(() => {
    const i = layout.cols.findIndex((c) => c >= sheet.frozenCols);
    return i < 0 ? layout.cols.length : i;
  }, [layout, sheet.frozenCols]);
  const colIndex = useMemo(() => new Map(layout.cols.map((c, i) => [c, i])), [layout]);
  const mergeCols = useMemo(() => {
    const out: Array<[number, number]> = [];
    for (const [key, span] of layout.spans) {
      const i = span.colSpan > 1 ? colIndex.get(Number(key.split(',')[1])) : undefined;
      if (i !== undefined) out.push([i, i + span.colSpan - 1]);
    }
    return out;
  }, [layout, colIndex]);
  const colsVirtual = layout.cols.length - nFrozen > VIRTUAL_MIN_COLS && !mergeCols.some(([a, b]) => a < nFrozen && b >= nFrozen);
  // Column lefts (sheet px from the left edge of the first column).
  const colLefts = useMemo(() => {
    const lefts = new Float64Array(layout.cols.length + 1);
    layout.cols.forEach((c, i) => (lefts[i + 1] = lefts[i]! + colWidth(c)));
    return lefts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, sizes, sheet]);
  /** The window of columns covering sheet px `lo`…`hi`, widened to whole chunks and merges. */
  const windowFor = useCallback(
    (lo: number, hi: number): [number, number] => {
      const n = layout.cols.length;
      const at = (x: number) => {
        let a = 0;
        let b = n;
        while (a < b) {
          const mid = (a + b) >> 1;
          if (colLefts[mid + 1]! <= x) a = mid + 1;
          else b = mid;
        }
        return Math.min(a, n - 1);
      };
      let a = Math.max(nFrozen, at(lo));
      let b = Math.max(a + 1, at(hi) + 1);
      a = nFrozen + Math.floor((a - nFrozen) / COL_CHUNK) * COL_CHUNK;
      b = Math.min(n, nFrozen + Math.ceil((b - nFrozen) / COL_CHUNK) * COL_CHUNK);
      for (let changed = true; changed; ) {
        changed = false;
        for (const [ma, mb] of mergeCols) {
          if (ma < a && mb >= a) [a, changed] = [ma, true];
          if (ma < b && mb >= b) [b, changed] = [mb + 1, true];
        }
      }
      return [a, b];
    },
    [layout, colLefts, nFrozen, mergeCols],
  );
  const [colWin, setColWin] = useState<[number, number]>();
  const win: [number, number] = !colsVirtual ? [nFrozen, layout.cols.length] : (colWin ?? windowFor(0, 2000));
  const colShown = (i: number) => i < nFrozen || (i >= win[0] && i < win[1]);
  const leftGap = colsVirtual ? colLefts[win[0]]! - colLefts[nFrozen]! : 0;
  const rightGap = colsVirtual ? colLefts[layout.cols.length]! - colLefts[win[1]]! : 0;
  /** One entry per mounted column (frozen, then the window), with the spacers in between. */
  const slots = <T,>(fn: (c: number, ci: number) => T, gap: (side: 'l' | 'r', width: number) => T): T[] => {
    const out: T[] = [];
    for (let i = 0; i < nFrozen; i++) out.push(fn(layout.cols[i]!, i));
    if (leftGap > 0) out.push(gap('l', leftGap));
    for (let i = win[0]; i < win[1]; i++) out.push(fn(layout.cols[i]!, i));
    if (rightGap > 0) out.push(gap('r', rightGap));
    return out;
  };
  const gridColumns = 1 + nFrozen + (win[1] - win[0]) + (leftGap > 0 ? 1 : 0) + (rightGap > 0 ? 1 : 0);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!colsVirtual || !el) return;
    const update = () => {
      const scale = screenScale();
      const x = Math.abs(el.scrollLeft) / scale - rowHeaderWidth;
      const view = el.clientWidth / scale;
      const next = windowFor(x - view, x + 2 * view);
      setColWin((cur) => (cur && cur[0] === next[0] && cur[1] === next[1] ? cur : next));
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colsVirtual, windowFor, rowHeaderWidth, zoom]);
  /** Scroll so sheet column `c` is in view even if it is not mounted (it mounts on arrival). */
  scrollToColRef.current = (c: number) => {
    const el = scrollRef.current;
    const i = colIndex.get(c);
    if (!el || i === undefined || i < nFrozen) return;
    const scale = screenScale();
    const fixed = (rowHeaderWidth + colLefts[nFrozen]!) * scale;
    const left = (rowHeaderWidth + colLefts[i]!) * scale;
    const right = (rowHeaderWidth + colLefts[i + 1]!) * scale;
    const cur = Math.abs(el.scrollLeft);
    let next = cur;
    if (left < cur + fixed) next = left - fixed;
    else if (right > cur + el.clientWidth) next = right - el.clientWidth + 4;
    if (next !== cur) el.scrollLeft = sheet.rightToLeft ? -next : next;
  };

  // Windowed sheets: search reads every cell's shown text from the sheet, block by block. With
  // windowed columns, matches are found cell by cell, so ones in unmounted columns can be revealed.
  useEffect(() => {
    if (!virtual && !colsVirtual) {
      onInfo?.({ searchIndex: undefined });
      return;
    }
    const units = virtual ? blocks : [[0, layout.rows.length] as [number, number]];
    const element = (b: number) => tableRef.current?.querySelector(`tbody[data-block="${b}"]`) ?? null;
    const shown = (r: number, c: number) => sheet.conditional.get(r)?.get(c)?.text ?? textAt(sheet.cells, r, c);
    const parts = (b: number) => {
      const out: Array<{ text: string; element: () => Element | null; reveal: () => void }> = [];
      const [a, e] = units[b]!;
      for (let i = a; i < e; i++) {
        const r = layout.rows[i]!;
        for (const c of layout.cols) {
          if (layout.covered.has(`${r},${c}`)) continue;
          const t = shown(r, c);
          if (!t) continue;
          out.push({
            text: t,
            element: () => tableRef.current?.querySelector(`td[data-cell="${r},${c}"]`) ?? null,
            reveal: () => {
              scrollToRowRef.current(r);
              scrollToColRef.current(c);
            },
          });
        }
      }
      return out;
    };
    onInfo?.({
      searchIndex: {
        units: units.length,
        text: (b) => {
          let out = '';
          const [a, e] = units[b]!;
          for (let i = a; i < e; i++) {
            const r = layout.rows[i]!;
            for (const c of layout.cols) {
              if (layout.covered.has(`${r},${c}`)) continue;
              const t = shown(r, c);
              if (t) out += `${t}\n`;
            }
          }
          return out;
        },
        element,
        reveal: (b) => scrollToRowRef.current(layout.rows[units[b]![0]]!),
        parts: colsVirtual ? parts : undefined,
      },
    });
    return () => onInfo?.({ searchIndex: undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [virtual, colsVirtual, blocks, layout, sheet, onInfo]);

  return (
    <div ref={scrollRef} className="dp-xl__scroll" dir={sheet.rightToLeft ? 'rtl' : undefined} onKeyDown={onGridKeyDown}>
      <div ref={canvasRef} className="dp-xl__canvas" style={{ zoom, width: totalWidth }}>
      <table
        ref={tableRef}
        className="dp-xl__grid"
        style={{ width: totalWidth }}
        role="grid"
        tabIndex={0}
        aria-label={m.sheetGrid(sheet.name)}
        aria-multiselectable
        aria-readonly
        aria-activedescendant={activeId}
        onFocus={(e) => {
          // Arriving by keyboard on a cell with a comment shows it, as a click would.
          if (e.target !== e.currentTarget || dragRef.current) return;
          const k = `${activeMerge ? activeMerge.r1 : selection.row},${activeMerge ? activeMerge.c1 : selection.col}`;
          if (comments.has(k)) setPinnedComment(k);
        }}
      >
        <colgroup>
          <col style={{ width: rowHeaderWidth }} />
          {slots(
            (c) => <col key={c} data-col={c} style={{ width: colWidth(c) }} />,
            (side, width) => <col key={`gap-${side}`} className="dp-xl__colgap" style={{ width }} />,
          )}
        </colgroup>
        <thead>
          <tr style={{ height: HEADER_HEIGHT }}>
            <th
              className="dp-xl__corner"
              title={m.selectAll}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                focusGrid();
                onSelect({ row: firstRow, col: firstCol, end: { row: lastRow, col: lastCol } });
              }}
            >
              <span className="dp-sr">{m.selectAll}</span>
            </th>
            {slots(
              (c) => (
              <th
                key={c}
                className="dp-xl__colhead"
                data-active={(c >= range.c1 && c <= range.c2) || undefined}
                onPointerDown={(e) => headerPointerDown(e, 'cols', c)}
                onPointerEnter={() => headerPointerEnter('cols', c)}
                // Above the other column headers, which scroll underneath.
                style={stickyLeft.has(c) ? { left: stickyLeft.get(c), zIndex: 6 } : undefined}
              >
                {columnLetters(c)}
                <span
                  className="dp-xl__resize dp-xl__resize--col"
                  aria-hidden
                  title={m.resizeHint}
                  onPointerDown={(e) => startResize(e, 'cols', c)}
                  onDoubleClick={() => autoFit('cols', c)}
                />
              </th>
              ),
              (side) => <th key={`gap-${side}`} className="dp-xl__colgap" aria-hidden />,
            )}
          </tr>
        </thead>
        {renderBody((r) => {
            const top = stickyTop.get(r);
            return (
              <tr key={r} data-row={r} style={{ height: rowHeight(r) }}>
                <th
                  className="dp-xl__rowhead"
                  data-active={(r >= range.r1 && r <= range.r2) || undefined}
                  onPointerDown={(e) => headerPointerDown(e, 'rows', r)}
                  onPointerEnter={() => headerPointerEnter('rows', r)}
                  style={top !== undefined ? { top, zIndex: 5 } : undefined}
                >
                  {r + 1}
                  <span
                    className="dp-xl__resize dp-xl__resize--row"
                    aria-hidden
                    title={m.resizeHint}
                    onPointerDown={(e) => startResize(e, 'rows', r)}
                    onDoubleClick={() => autoFit('rows', r)}
                  />
                </th>
                {slots((c, ci) => {
                  const key = `${r},${c}`;
                  if (layout.covered.has(key)) return null;
                  const cell = cellOfSheet(r, c);
                  const span = layout.spans.get(key);
                  const style = wb.styles[styleOf(r, c, cell)] ?? wb.styles[0]!;
                  const css: CSSProperties = { ...styleCss[styleOf(r, c, cell)] };
                  css.textAlign = horizontalAlign(style, cell);
                  if (cell?.formatColor) css.color = cell.formatColor;
                  const cf = sheet.conditional.get(r)?.get(c);
                  if (cf?.scaleColor) {
                    css.backgroundColor = cf.scaleColor;
                    css.backgroundImage = undefined;
                  }
                  if (cf?.style) {
                    if (cf.style.font) Object.assign(css, fontCss(cf.style.font));
                    if (cf.style.fill?.color) {
                      css.backgroundColor = cf.style.fill.color;
                      css.backgroundImage = undefined;
                    }
                  }
                  if (cf?.textColor) css.color = cf.textColor;

                  // Each grid line is drawn once, by the cell on its left / above.
                  const spanEnd = span ? span.r2 : r;
                  const rightNeighbor = layout.cols[ci + (span?.colSpan ?? 1)];
                  const rightNStyle = rightNeighbor !== undefined ? wb.styles[styleOf(r, rightNeighbor, cellOfSheet(r, rightNeighbor))] : undefined;
                  const belowStyle = wb.styles[styleOf(spanEnd + 1, c, cellOfSheet(spanEnd + 1, c))];
                  const right = heavier(style.border.right, rightNStyle?.border.left);
                  const bottom = heavier(style.border.bottom, belowStyle?.border.top);
                  const filled = !!(style.fill?.color || style.fill?.gradient);
                  css.borderRight = right ? edgeCss(right) : sheet.showGridLines && !filled ? GRIDLINE : '1px solid transparent';
                  css.borderBottom = bottom ? edgeCss(bottom) : sheet.showGridLines && !filled ? GRIDLINE : '1px solid transparent';
                  // Left / top borders of the first column / row have no cell before them.
                  if (ci === 0 && style.border.left) css.borderLeft = edgeCss(style.border.left);
                  if (r === layout.rows[0] && style.border.top) css.borderTop = edgeCss(style.border.top);
                  const cfBorder = cf?.style?.border;
                  if (cfBorder) {
                    if (cfBorder.right) css.borderRight = edgeCss(cfBorder.right);
                    if (cfBorder.bottom) css.borderBottom = edgeCss(cfBorder.bottom);
                    if (cfBorder.left) css.borderLeft = edgeCss(cfBorder.left);
                    if (cfBorder.top) css.borderTop = edgeCss(cfBorder.top);
                  }

                  // Text that doesn't fit spills into empty cells to the right, as in Excel.
                  const text = cf?.text ?? cell?.text ?? '';
                  const nextEmpty = rightNeighbor === undefined || !cellOfSheet(r, rightNeighbor)?.text;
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
                  let content: ReactNode = cell?.runs && !cf?.text ? <Runs runs={cell.runs} /> : text;
                  // Numbers and dates never spill or wrap: too wide, they shorten or show "####".
                  let full: string | undefined;
                  if (text && (cell?.type === 'number' || cell?.type === 'date') && !style.align.wrap && !style.align.shrink && !style.align.rotation) {
                    let available = -FIT_CHROME - (style.align.indent ? style.align.indent * 9 : 0) - (cf?.icon ? 16 : 0);
                    for (let k = 0; k < (span?.colSpan ?? 1); k++) {
                      const cc = layout.cols[ci + k];
                      if (cc !== undefined) available += colWidth(cc);
                    }
                    const general = /^general$/i.test(style.numFmt || 'General');
                    const font = cf?.style?.font ? fontString({ ...style.font, ...cf.style.font }) : styleFont[styleOf(r, c, cell)]!;
                    const shown = fitNumber(text, cell.value as number, general && cell.type === 'number' && !cf?.text, available, font);
                    if (shown !== text) {
                      full = text;
                      content = shown;
                    }
                  }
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

                  if (cf?.showValue === false) content = null;
                  const comment = comments.get(key);
                  if (cf?.dataBar || cf?.icon) {
                    const bar = cf.dataBar;
                    content = (
                      <>
                        {bar && (
                          <span
                            className="dp-xl__databar"
                            style={{
                              left: `${bar.start * 100}%`,
                              width: `${(bar.end - bar.start) * 100}%`,
                              background: bar.gradient ? `linear-gradient(${bar.negative ? 'to left' : 'to right'}, ${bar.color}, ${bar.color}22)` : bar.color,
                              borderColor: bar.borderColor ?? (bar.gradient ? bar.color : 'transparent'),
                            }}
                          />
                        )}
                        {cf.icon && <CfIcon set={cf.icon.set} index={cf.icon.index} />}
                        <span className="dp-xl__cftext">{content}</span>
                      </>
                    );
                    if (cf.icon) css.paddingLeft = 19;
                  }
                  const classes = [
                    isSelected && 'dp-xl__sel',
                    inRange(r, c) && !isSelected && 'dp-xl__inrange',
                    spills && 'dp-xl__spill',
                    (cf?.dataBar || cf?.icon) && 'dp-xl__cfcell',
                    comment && (comment.threaded ? 'dp-xl__hasthread' : 'dp-xl__hasnote'),
                  ];

                  return (
                    <td
                      key={c}
                      id={cellId(r, c)}
                      aria-selected={isSelected || inRange(r, c)}
                      data-cell={key}
                      rowSpan={span && span.rowSpan > 1 ? span.rowSpan : undefined}
                      colSpan={span && span.colSpan > 1 ? span.colSpan : undefined}
                      className={classes.filter(Boolean).join(' ') || undefined}
                      onMouseEnter={comment ? () => setHoverComment(key) : undefined}
                      onMouseLeave={comment ? () => setHoverComment(undefined) : undefined}
                      style={css}
                      title={full}
                      data-full={full}
                      onPointerDown={(e) => {
                        cellPointerDown(e, r, c);
                        if (!e.shiftKey) setPinnedComment(comment ? key : undefined);
                      }}
                      onPointerEnter={() => cellPointerEnter(r, c)}
                    >
                      {spills ? <span className="dp-xl__spilltext">{content}</span> : content}
                    </td>
                  );
                }, (side) => <td key={`gap-${side}`} className="dp-xl__colgap" aria-hidden />)}
              </tr>
            );
          })}
      </table>
      <div ref={outlineRef} className="dp-xl__range" hidden aria-hidden />
      {sheet.drawings.map((d, i) => {
        const box = drawingBox(d, sheet, layout, rowHeaderWidth, colWidth, rowHeight);
        return box ? <DrawingView key={i} d={d} box={box} media={media} /> : null;
      })}
      </div>
      {shownComment && comments.get(shownComment) && (
        <CommentPopover key={shownComment} comment={comments.get(shownComment)!} table={tableRef} canvas={canvasRef} rtl={sheet.rightToLeft} />
      )}
      <div ref={guideRef} className="dp-xl__sizeguide" hidden aria-hidden data-search-skip />
      {(layout.truncatedRows || layout.truncatedCols) && (
        <div className="dp-xl__truncated">
          {m.largeSheet(layout.rows.length, layout.cols.length)}
        </div>
      )}
    </div>
  );
}

/** A note or comment thread, placed beside its cell like Excel's hover card. */
function CommentPopover({ comment, table, canvas, rtl }: { comment: SheetComment; table: React.RefObject<HTMLTableElement | null>; canvas: React.RefObject<HTMLDivElement | null>; rtl: boolean }) {
  const [pos, setPos] = useState<{ x: number; y: number }>();
  const { m, locale } = useI18n();
  useLayoutEffect(() => {
    const td = table.current?.querySelector<HTMLElement>(`[data-cell="${comment.row},${comment.col}"]`);
    const host = canvas.current;
    if (!td || !host) {
      setPos(undefined);
      return;
    }
    const scale = host.offsetWidth ? host.getBoundingClientRect().width / host.offsetWidth : 1;
    const a = td.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    setPos({ x: ((rtl ? a.left : a.right) - h.left) / scale + (rtl ? -8 : 8), y: (a.top - h.top) / scale });
  }, [comment, table, canvas, rtl]);
  if (!pos) return null;
  const date = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  };
  return (
    <div
      className={`dp-xl__comment${comment.threaded ? ' dp-xl__comment--thread' : ''}`}
      role="note"
      aria-label={comment.threaded ? m.comment : m.note}
      style={rtl ? { right: `calc(100% - ${pos.x}px)`, top: pos.y } : { left: pos.x, top: pos.y }}
    >
      {comment.thread.map((e, i) => (
        <div key={i} className="dp-xl__comment-entry">
          {(e.author || e.date) && comment.threaded && (
            <div className="dp-xl__comment-head">
              <strong>{e.author ?? m.unknownAuthor}</strong>
              {e.date && <span>{date(e.date)}</span>}
            </div>
          )}
          <div className="dp-xl__comment-body">{e.runs ? <Runs runs={e.runs} /> : e.text}</div>
        </div>
      ))}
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
  const { m } = useI18n();
  if (d.kind === 'chart' && d.chart) {
    return (
      <div className="dp-xl__drawing" style={style}>
        <ChartView chart={d.chart} width={box.w} height={box.h} label={d.name} />
      </div>
    );
  }
  if (d.kind === 'shapes' && d.elements && d.frame) {
    // The shapes keep their own coordinates; map their bounding frame onto the anchor box.
    const sx = d.frame.w ? box.w / d.frame.w : 1;
    const sy = d.frame.h ? box.h / d.frame.h : 1;
    return (
      <div className="dp-xl__drawing dp-xl__shapes" style={style}>
        <div style={{ position: 'absolute', left: 0, top: 0, width: d.frame.w, height: d.frame.h, transform: `scale(${sx}, ${sy})`, transformOrigin: 'top left' }}>
          <div style={{ position: 'absolute', left: -d.frame.x, top: -d.frame.y }}>
            <SlideContext.Provider value={{ media, onSlideLink: () => {} }}>
              {d.elements.map((el, i) => (
                <ElementView key={i} el={el} />
              ))}
            </SlideContext.Provider>
          </div>
        </div>
      </div>
    );
  }
  const url = d.src ? media.get(d.src) : undefined;
  if (d.kind === 'image' && url) {
    return <img className="dp-xl__drawing" src={url} alt={d.name ?? ''} style={{ ...style, objectFit: 'fill' }} draggable={false} />;
  }
  return (
    <div className="dp-xl__drawing dp-xl__drawing--placeholder" style={style}>
      {d.name ?? m.drawing}
    </div>
  );
}

/** A chart sheet: one chart filling the view. */
/** Printable area (CSS px) that fits both Letter and A4 with the print margins: long and short side. */
const PRINT_LONG = 940;
const PRINT_SHORT = 680;

/**
 * The sheet on screen, as Excel prints it by default: the used range (plus any drawings), no
 * headings or gridlines, no selection, scaled to fit the page width.
 */
function sheetPrintJob(root: HTMLElement): PrintJob {
  const chart = root.querySelector('.dp-xl__chartsheet');
  if (chart) {
    const copy = cloneForPrint(chart);
    copy.style.width = '100%';
    return { flow: copy, landscape: true };
  }
  const canvas = root.querySelector<HTMLElement>('.dp-xl__canvas');
  const table = canvas?.querySelector<HTMLTableElement>('table');
  if (!canvas || !table) return {};
  const headerW = parseFloat(table.querySelector<HTMLElement>('colgroup col')?.style.width ?? '') || 0;
  const headerH = parseFloat((table.tHead?.rows[0] as HTMLElement | undefined)?.style.height ?? '') || 20;
  const rows = [...table.tBodies[0]!.rows];
  // Extent of drawings (charts, pictures, shapes) in sheet px, so they are kept whole.
  let drawRight = 0;
  let drawBottom = 0;
  for (const d of canvas.querySelectorAll<HTMLElement>('.dp-xl__drawing')) {
    drawRight = Math.max(drawRight, (parseFloat(d.style.left) || 0) + (parseFloat(d.style.width) || 0));
    drawBottom = Math.max(drawBottom, (parseFloat(d.style.top) || 0) + (parseFloat(d.style.height) || 0));
  }
  // Used range: the last row / column with something in it.
  let lastRow = -1;
  rows.forEach((tr, i) => {
    if ([...tr.cells].some((td) => td.tagName === 'TD' && (td.textContent?.trim() || td.querySelector('img, svg')))) lastRow = i;
  });
  // Last used column, from cell positions and the column widths (sheet px, unaffected by zoom).
  const dataCols = [...table.querySelectorAll<HTMLElement>('col[data-col]')].map((c) => ({ c: Number(c.dataset.col), w: parseFloat(c.style.width) || 0 }));
  let lastIdx = -1;
  for (const td of table.querySelectorAll<HTMLTableCellElement>('tbody td')) {
    if (!td.textContent?.trim() && !td.querySelector('img, svg')) continue;
    const c = Number(td.dataset.cell?.split(',')[1]);
    lastIdx = Math.max(lastIdx, dataCols.findIndex((x) => x.c === c) + td.colSpan - 1);
  }
  const cellsWidth = dataCols.slice(0, lastIdx + 1).reduce((a, x) => a + x.w, 0);
  let y = headerH;
  let keepRows = 0;
  let height = 0;
  rows.forEach((tr, i) => {
    if (i <= lastRow || y < drawBottom) {
      keepRows = i + 1;
      height = y + (parseFloat(tr.style.height) || tr.offsetHeight) - headerH;
    }
    y += parseFloat(tr.style.height) || tr.offsetHeight;
  });
  height = Math.max(height, drawBottom - headerH);
  const width = Math.max(cellsWidth, drawRight - headerW, 1);

  const copy = cloneForPrint(canvas);
  copy.style.zoom = '1';
  copy.querySelector('.dp-xl__range')?.remove();
  // Spacers for columns not mounted (wide sheets): the copy keeps the mounted columns only.
  copy.querySelectorAll('.dp-xl__colgap').forEach((el) => el.remove());
  const copyRows = [...copy.querySelectorAll('tbody > tr')];
  copyRows.slice(keepRows).forEach((tr) => tr.remove());
  for (const td of copy.querySelectorAll<HTMLElement>('td')) {
    td.classList.remove('dp-xl__sel', 'dp-xl__inrange', 'dp-xl__hasnote', 'dp-xl__hasthread');
    td.removeAttribute('aria-selected');
    // Gridlines are for the screen (Excel doesn't print them by default).
    for (const side of ['Right', 'Bottom'] as const) {
      if (td.style[`border${side}Color`] === 'rgb(225, 225, 225)') td.style[`border${side}Color`] = 'transparent';
    }
    if (td.style.position === 'sticky') td.style.position = '';
    td.style.boxShadow = '';
  }
  // Fit the width; and if it then only just misses one page, fit that page too (as Excel scales).
  const landscape = width > PRINT_SHORT;
  const [pageW, pageH] = landscape ? [PRINT_LONG, PRINT_SHORT] : [PRINT_SHORT, PRINT_LONG];
  let zoom = Math.min(1, pageW / Math.max(1, width));
  if (height * zoom > pageH && height * zoom < pageH * 1.15) zoom = pageH / height;
  const clip = document.createElement('div');
  clip.style.cssText = `overflow:hidden;width:${width}px;height:${height}px;zoom:${zoom}`;
  copy.style.marginLeft = `${-headerW}px`;
  copy.style.marginTop = `${-headerH}px`;
  clip.append(copy);
  return {
    flow: clip,
    landscape,
    css: '.dp-print .dp-xl__colhead, .dp-print .dp-xl__rowhead, .dp-print .dp-xl__corner { visibility: hidden; } .dp-print .dp-xl__resize { display: none; } .dp-print tr { break-inside: avoid; }',
  };
}

function ChartSheetView({ sheet, zoom }: { sheet: Sheet; zoom: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  const { m } = useI18n();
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
        <div className="dp-message">{m.noChart}</div>
      )}
    </div>
  );
}
