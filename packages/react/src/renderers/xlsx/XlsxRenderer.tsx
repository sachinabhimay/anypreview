import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { CellRange, Cell, Sheet, Workbook } from '@anypreview/core';
import { sheetCharts } from '@anypreview/core/internal/extract/sheets';
import { forEachCellIn, selectionStats } from '@anypreview/core/internal/xlsx/aggregate';
import { cellAt, textAt } from '@anypreview/core/internal/xlsx/cells';
import { copyRange, expandToMerges, rangeOf } from '@anypreview/core/internal/xlsx/clipboard';
import { definedNameLabel, resolveGoTo } from '@anypreview/core/internal/xlsx/names';
import { formatValue } from '@anypreview/core/internal/xlsx/numfmt';
import { columnLetters, parseCellRef } from '@anypreview/core/internal/xlsx/address';
import type { RendererEditing, RendererProps } from '../../types';
import { cellViewFor, inputText, useXlsxEditing, useXlsxModel, type XlsxEditing } from './editing';
import { HeaderMenu, type StructureAction } from './HeaderMenu';
import { NameBox } from './NameBox';
import { StatusBar } from './StatusBar';
import { useBlobUrls } from '../../useObjectUrl';
import { CfIcon } from './CfIcon';
import { fitNumber, fontString, measureText, useFontsVersion } from './cellFit';
import { onTabKeyDown } from '../../a11y';
import { useI18n } from '../../messages';
import { useBlockHeights, useNearBlockState } from '../../virtual';
import { useWorkbook, type WorkbookState } from '../../parse';
import { edgeCss, fontCss, heavier, horizontalAlign } from './styles';
import { SheetStyles } from './tables';
import { blocksIn, computeLayout, HEADER_HEIGHT } from './layout';
import { Runs } from './Runs';
import { CommentPopover } from './CommentPopover';
import { drawingBox, DrawingView } from './drawings';
import { sheetPrintJob } from './print';
import { ChartSheetView } from './ChartSheetView';
import { spillAt, spillsFromOutside, textAnchor, type OverflowModel, type Spill } from './overflow';
import { cellCitation, cellShapes, citationsInRows, citedCellsRect, sheetOfPage } from '../../citations/cell-look';
import type { CellShape, CitationCells, CitationSheetGrid } from '../../citations/hosts';

/** Sheets with more visible rows than this mount groups of rows only near the view. */
const VIRTUAL_MIN_ROWS = 2000;
const BLOCK_ROWS = 100;
/** Sheets with more (unfrozen) columns than this mount only the columns near the view. */
const VIRTUAL_MIN_COLS = 64;
/** Column windows move in steps of this many columns, so scrolling re-renders rarely. */
const COL_CHUNK = 16;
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

interface Selection {
  /** The active cell (shown in the formula bar). */
  row: number;
  col: number;
  /** The range's other corner when more than one cell is selected. */
  end?: { row: number; col: number };
  /** Earlier ranges of a multi-range selection (Ctrl/Cmd+click, or `A1,C3:D4` in the name box). */
  more?: CellRange[];
}

export default function XlsxRenderer({ data, detection, zoom: zoomRequest, options, onInfo, registerNavigation, editing }: RendererProps) {
  // Spreadsheets have no page to fit: fit modes mean 100%.
  const zoom = typeof zoomRequest === 'number' ? zoomRequest : 1;
  const { m } = useI18n();
  // The sheet on screen (undefined: the first visible one). Kept here so the workbook hook can read
  // it in place during render.
  const [active, setActive] = useState<number>();
  // Editing (E3): XLSX values and formulas, loaded only when editing is on.
  const xl = useXlsxEditing(data, detection.kind, editing, onInfo);
  // Once rows or columns change (XE1), the grid reads the restructured file, in place so the view
  // (selection, scroll) stays as it is.
  const model = useXlsxModel(xl?.session);
  const shown = xl && model.structure?.length ? xl.viewBytes(model) : data;
  const restructured = shown !== data;
  const parseOptions = useMemo(() => (restructured ? { ...options, workers: false } : options), [restructured, options]);
  const book = useWorkbook(detection.kind === 'ods' ? 'ods' : detection.kind === 'xls' ? 'xls' : 'xlsx', shown, parseOptions, active);
  if (book.status === 'pending' || !book.workbook) {
    if (book.status === 'error') return <ReadFailed error={book.error!} />;
    return (
      <div className="dp-message" role="status">
        <div className="dp-spinner" aria-hidden />
        <span>{m.reading}</span>
      </div>
    );
  }
  return <WorkbookView wb={book.workbook} book={book} active={active} setActive={setActive} zoom={zoom} onInfo={onInfo} registerNavigation={registerNavigation} xl={xl} editing={editing} />;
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
  xl,
  editing,
}: { wb: Workbook; book: WorkbookState; active: number | undefined; setActive: (i: number) => void; zoom: number; xl?: XlsxEditing; editing?: RendererEditing } & Pick<RendererProps, 'onInfo' | 'registerNavigation'>) {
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
  }, [visible, registerNavigation, setActive]);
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

  // ---- citations (C3): the sheets cell citations point at, and the cited cells to draw ----
  const { sheetError } = book;
  const [cited, setCited] = useState<readonly CellShape[]>([]);
  // Sheets a citation is waiting for (read on demand, like a tab shown for the first time).
  const waiters = useRef(new Map<number, Array<(grid: CitationSheetGrid | undefined) => void>>());
  const gridOf = (s: Sheet): CitationSheetGrid => ({ rows: s.isChartSheet ? 0 : s.rowCount, cols: s.isChartSheet ? 0 : s.colCount, merges: s.merges });
  useEffect(() => {
    for (const [i, list] of waiters.current) {
      const s = wb.sheets[i];
      const failed = sheetError(i);
      if (s && !s.pending) list.forEach((done) => done(gridOf(s)));
      else if (!s || failed) list.forEach((done) => done(undefined));
      else continue;
      waiters.current.delete(i);
    }
  }, [wb, sheetError]);
  useEffect(() => {
    const host: CitationCells = {
      sheets: wb.sheets.map((s) => ({ name: s.name, hidden: s.state !== 'visible' })),
      names: wb.definedNames,
      sheet: (i) => {
        const s = wb.sheets[i];
        if (!s) return undefined;
        if (!s.pending) return gridOf(s);
        if (sheetError(i)) return undefined;
        load(i);
        return new Promise((done) => waiters.current.set(i, [...(waiters.current.get(i) ?? []), done]));
      },
      paint: (results, activeId) => setCited((prev) => cellShapes(prev, host.sheets, results, activeId)),
      show: (r, part = 0) => {
        const at = r.sheets?.[part] ?? r;
        const i = sheetOfPage(host.sheets, at.page);
        const range = at.cells?.[0];
        if (i === undefined || !range) return;
        setActive(i);
        // Lay the grid out far enough to draw the range, then scroll it into view.
        setReach((all) => {
          const cur = all[i];
          return { ...all, [i]: { row: Math.max(cur?.row ?? 0, range.r2), col: Math.max(cur?.col ?? 0, range.c2) } };
        });
        setPendingScroll({ row: range.r1, col: range.c1, end: { row: range.r2, col: range.c2 } });
      },
      rect: (id) => citedCellsRect(rootRef.current, id),
    };
    onInfo?.({ citationCells: host });
    return () => onInfo?.({ citationCells: undefined });
  }, [wb, sheetError, load, setActive, onInfo]);
  const sheetCited = useMemo(() => cited.filter((c) => c.sheet === active), [cited, active]);

  // ---- editing: an edit layer over the sheet, a cell editor and the formula bar share one text ----
  const model = useXlsxModel(xl?.session);
  const sheetEdits = model.edits.get(active);
  const restructured = !!model.structure?.length;
  const cellView = useMemo(() => (sheet ? cellViewFor(wb, sheet, sheetEdits, restructured) : () => undefined), [wb, sheet, sheetEdits, restructured]);
  // Cells the edits touch, as [row, col] (edited cells may not be in the file's cells).
  const editedPositions = useMemo(() => [...(sheetEdits?.keys() ?? [])].map((k) => k.split(',').map(Number) as [number, number]), [sheetEdits]);

  // ---- status bar (X6): figures for the selection, over the cells that exist ----
  const selectedRanges = useMemo(
    () => (sheet ? [...(selection.more ?? []), expandToMerges(rangeOf(selection, selection.end ?? selection), sheet.merges)] : []),
    [sheet, selection],
  );
  const stats = useMemo(() => {
    if (!sheet || sheet.pending || sheet.isChartSheet) return undefined;
    const one = selectedRanges.length === 1 && selectedRanges[0]!.r1 === selectedRanges[0]!.r2 && selectedRanges[0]!.c1 === selectedRanges[0]!.c2;
    if (one) return undefined;
    const edited = sheetEdits?.size || restructured;
    return selectionStats(sheet.cells, selectedRanges, edited ? { cell: cellView, extra: editedPositions } : undefined);
  }, [sheet, selectedRanges, sheetEdits, restructured, cellView, editedPositions]);
  const formatStat = useCallback(
    (n: number, style: number | undefined) => formatValue(n, (style !== undefined && wb.styles[style]?.numFmt) || 'General', { date1904: wb.date1904 }).text,
    [wb],
  );

  // ---- name box (X6): the active cell, or the defined name the selection matches; Go To ----
  // Rows and columns Go To reached beyond what each sheet lays out, so the target can be drawn.
  const [reach, setReach] = useState<Record<number, { row: number; col: number }>>({});
  const [focusGridSoon, setFocusGridSoon] = useState(0);
  useEffect(() => {
    if (focusGridSoon) rootRef.current?.querySelector<HTMLElement>('table[role="grid"]')?.focus({ preventScroll: true });
  }, [focusGridSoon, active, sheet?.pending]);
  const nameList = useMemo(
    () =>
      wb.definedNames
        .filter((n) => !n.hidden && n.areas.length > 0 && (n.scope === undefined || n.scope === active))
        .map((n) => definedNameLabel(n))
        .filter((label, i, all) => all.indexOf(label) === i)
        .sort((a, b) => a.localeCompare(b)),
    [wb, active],
  );
  const selectedName = useMemo(() => {
    if (selectedRanges.length !== 1) return undefined;
    const g = selectedRanges[0]!;
    const same = (n: Workbook['definedNames'][number]) =>
      !n.hidden && n.areas.length === 1 && n.areas[0]!.sheet === active && n.areas[0]!.range.r1 === g.r1 && n.areas[0]!.range.c1 === g.c1 && n.areas[0]!.range.r2 === g.r2 && n.areas[0]!.range.c2 === g.c2;
    const hit = wb.definedNames.find((n) => n.scope === active && same(n)) ?? wb.definedNames.find((n) => n.scope === undefined && same(n));
    return hit && definedNameLabel(hit);
  }, [wb, active, selectedRanges]);
  const goTo = (text: string): string | undefined => {
    const result = resolveGoTo(text, wb.sheets, wb.definedNames, active);
    if (!result.ok) {
      const typed = text.trim();
      return result.error === 'unknownName'
        ? m.goToUnknownName(typed)
        : result.error === 'notAReference'
          ? m.goToNotARange(typed)
          : result.error === 'unknownSheet'
            ? m.goToUnknownSheet
            : result.error === 'manySheets'
              ? m.goToManySheets
              : m.goToInvalid;
    }
    const last = result.ranges[result.ranges.length - 1]!;
    const single = last.r1 === last.r2 && last.c1 === last.c2;
    if (result.sheet !== active) setActive(result.sheet);
    setSelection({ row: last.r1, col: last.c1, end: single ? undefined : { row: last.r2, col: last.c2 }, more: result.ranges.length > 1 ? result.ranges.slice(0, -1) : undefined });
    setReach((all) => {
      const cur = all[result.sheet];
      return { ...all, [result.sheet]: { row: Math.max(cur?.row ?? 0, last.r1), col: Math.max(cur?.col ?? 0, last.c1) } };
    });
    setPendingScroll({ row: last.r1, col: last.c1 });
    setFocusGridSoon((n) => n + 1);
    return undefined;
  };
  // A change the editor refused (Excel's message), until the next change or dismissed.
  const [notice, setNotice] = useState<string>();
  const structure = useCallback(
    (type: StructureOpType, axis: 'row' | 'col', at: number, count: number) => {
      if (!xl) return;
      try {
        xl.session.dispatch({ type, sheet: active, axis, at, count });
        setNotice(undefined);
      } catch (err) {
        if (!xl.isEditError(err)) throw err;
        setNotice(err.message);
      }
    },
    [xl, active],
  );
  const writable = !!xl && !!editing && editing.mode !== 'view' && !!xl.sheetPaths[active] && !!sheet && !sheet.pending && !sheet.isChartSheet;
  const [editor, setEditorState] = useState<CellEditor>();
  // Also a ref: closing the editor moves focus, and the blur that follows must not commit again.
  const editorRef = useRef<CellEditor | undefined>(undefined);
  const setEditor = useCallback((next: CellEditor | undefined) => {
    editorRef.current = next;
    setEditorState(next);
  }, []);
  const gridApi = useRef<GridApi>(null);
  const commitEdit = useCallback(
    (move?: [number, number]) => {
      const open = editorRef.current;
      if (!open || !xl || !sheet) return;
      setEditor(undefined);
      const before = inputText(cellView(open.row, open.col), wb);
      if (open.value !== before) {
        const style = cellView(open.row, open.col)?.style ?? cellAt(sheet.cells, open.row, open.col)?.style ?? 0;
        const input = xl.parse(open.value, { numFmt: wb.styles[style]?.numFmt, date1904: wb.date1904 });
        xl.session.dispatch({ type: 'xlsx.setCells', sheet: active, cells: [[open.row, open.col, input]] });
      }
      if (move) gridApi.current?.move(open.row, open.col, move[0], move[1]);
      gridApi.current?.focus();
    },
    [xl, sheet, cellView, wb, active, setEditor],
  );
  const cancelEdit = useCallback(() => {
    setEditor(undefined);
    gridApi.current?.focus();
  }, [setEditor]);
  // Leaving Editing mode closes the editor, keeping what was typed.
  useEffect(() => {
    if (!writable && editorRef.current) commitEdit();
  }, [writable]); // eslint-disable-line react-hooks/exhaustive-deps
  // Another sheet: the open editor commits to the sheet it was on (this cleanup still has that one).
  useEffect(
    () => () => {
      if (editorRef.current) commitEdit();
    },
    [active], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const gridEdit: GridEdit | undefined = writable
    ? {
        editor,
        enterBehavior: editing!.enterBehavior,
        start: (mode, initial, at) => {
          const row = at?.row ?? selection.row;
          const col = at?.col ?? selection.col;
          setEditor({ row, col, mode, where: 'cell', value: initial ?? inputText(cellView(row, col), wb) });
        },
        change: (value) => editorRef.current && setEditor({ ...editorRef.current, value }),
        toggleMode: () => editorRef.current && setEditor({ ...editorRef.current, mode: editorRef.current.mode === 'enter' ? 'edit' : 'enter' }),
        commit: commitEdit,
        cancel: cancelEdit,
        structure,
        clear: (ranges) => {
          // Only cells that exist are visited (the file's and edited ones), so whole columns are cheap.
          const seen = new Set<string>();
          const cells: XlsxOpCells = [];
          const add = (r: number, c: number) => {
            const k = `${r},${c}`;
            if (seen.has(k) || !cellView(r, c)?.text) return;
            seen.add(k);
            cells.push([r, c, { kind: 'blank' }]);
          };
          for (const g of ranges) {
            forEachCellIn(sheet!.cells, g, (_i, r, c) => add(r, c));
            for (const [r, c] of editedPositions) if (r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2) add(r, c);
          }
          if (cells.length) xl!.session.dispatch({ type: 'xlsx.setCells', sheet: active, cells });
        },
      }
    : undefined;

  if (!sheet) return <div className="dp-message">{m.noVisibleSheets}</div>;
  const selected = sheet.pending ? undefined : cellView(selection.row, selection.col);
  const formulaText = selected ? (selected.formula ? `=${selected.formula}` : selected.type === 'string' ? String(selected.value) : selected.text) : '';
  const barValue = editor ? editor.value : writable ? inputText(selected, wb) : formulaText;

  return (
    <div ref={rootRef} className="dp-xl">
      <div className="dp-xl__formula">
        <NameBox value={selectedName ?? `${columnLetters(selection.col)}${selection.row + 1}`} names={nameList} onGo={goTo} onDone={() => setFocusGridSoon((n) => n + 1)} />
        <span className="dp-xl__fx" aria-hidden>
          fx
        </span>
        {writable ? (
          <input
            className="dp-xl__value dp-xl__input"
            aria-label={m.formulaBar(`${columnLetters(selection.col)}${selection.row + 1}`)}
            value={barValue}
            onFocus={() => !editorRef.current && setEditor({ row: selection.row, col: selection.col, mode: 'edit', where: 'bar', value: inputText(selected, wb) })}
            onChange={(e) => setEditor({ ...(editorRef.current ?? { row: selection.row, col: selection.col, mode: 'edit', where: 'bar' }), value: e.target.value })}
            onBlur={() => editorRef.current?.where === 'bar' && commitEdit()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitEdit([e.shiftKey ? -1 : 1, 0]);
              } else if (e.key === 'Tab') {
                e.preventDefault();
                commitEdit([0, e.shiftKey ? -1 : 1]);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancelEdit();
              } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') commitEdit();
            }}
          />
        ) : (
          <span className="dp-xl__value" title={formulaText}>
            {formulaText}
          </span>
        )}
      </div>
      {notice && (
        <div className="dp-xl__notice dp-xl__notice--error" role="alert">
          <span>{notice}</span>
          <button type="button" className="dp-btn dp-btn--text" onClick={() => setNotice(undefined)}>
            {m.dismiss}
          </button>
        </div>
      )}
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
        reach={reach[active]}
        cited={sheetCited}
        scrollTo={pendingScroll}
        onScrolled={() => setPendingScroll(undefined)}
        onInfo={onInfo}
        cellView={cellView}
        edit={gridEdit}
        api={gridApi}
      />
      )}
      <div className="dp-xl__bottom">
      {visible.length > 0 && (
        <div className="dp-xl__tabs" role="tablist" aria-label={m.sheets}>
          {visible.map(({ s, i }) => (
            <button
              key={i}
              type="button"
              role="tab"
              onKeyDown={onTabKeyDown}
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
        <StatusBar stats={stats} format={formatStat} />
      </div>
    </div>
  );
}

/** The open cell editor: where, what is typed, and how arrows behave ("enter": commit and move). */
interface CellEditor {
  row: number;
  col: number;
  value: string;
  mode: 'enter' | 'edit';
  /** Typing in the cell, or in the formula bar. */
  where: 'cell' | 'bar';
}
type XlsxOpCells = Array<[number, number, { kind: 'blank' }]>;
type StructureOpType = 'xlsx.insert' | 'xlsx.delete' | 'xlsx.hide' | 'xlsx.unhide';

/** What the grid needs for editing, from the workbook view. */
interface GridEdit {
  editor?: CellEditor;
  enterBehavior: 'edit' | 'moveDown';
  start: (mode: CellEditor['mode'], initial?: string, at?: { row: number; col: number }) => void;
  change: (value: string) => void;
  toggleMode: () => void;
  commit: (move?: [number, number]) => void;
  cancel: () => void;
  clear: (ranges: CellRange[]) => void;
  /** Insert, delete, hide or show rows or columns (XE1). */
  structure: (type: StructureOpType, axis: 'row' | 'col', at: number, count: number) => void;
}

/** What the workbook view can ask of the grid. */
interface GridApi {
  move: (row: number, col: number, dr: number, dc: number) => void;
  focus: () => void;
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
  /** A cell Go To went to: rows and columns are laid out at least that far. */
  reach?: { row: number; col: number };
  /** Citations of cells on this sheet (C3), drawn on their cells. */
  cited: readonly CellShape[];
  scrollTo?: Selection;
  onScrolled: () => void;
  onInfo?: RendererProps['onInfo'];
  /** Cells as edited (the edit layer over the packed cells). */
  cellView: (r: number, c: number) => Cell | undefined;
  edit?: GridEdit;
  api: React.RefObject<GridApi | null>;
}

function SheetGrid({ wb, sheet, media, zoom, sizes, onResize, selection, onSelect, onLink, reach, cited, scrollTo, onScrolled, onInfo, cellView, edit, api }: GridProps) {
  const reachRow = reach?.row ?? 0;
  const reachCol = reach?.col ?? 0;
  const layout = useMemo(() => computeLayout(sheet, { row: reachRow, col: reachCol }), [sheet, reachRow, reachCol]);
  const { m } = useI18n();
  // Cell styles, with table styles laid under the cells of styled tables (tables.ts).
  const styler = useMemo(() => new SheetStyles(wb, sheet), [wb, sheet]);
  const { styles: cellStyles, css: styleCss, fonts: styleFont } = styler;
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
  const hiddenRowAt = (r: number) => !!sheet.rows.get(r)?.hidden;
  const hiddenColAt = (c: number) => !!sheet.cols.get(c)?.hidden;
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

  // A range (a cited one): its far corner first, then its first cell, so a range that fits is all in view.
  const showTarget = (t: Selection) => {
    let drawn = true;
    const go = (row: number, col: number) => {
      const el = scrollRef.current?.querySelector<HTMLElement>(`[data-cell="${row},${col}"]`);
      if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      else {
        drawn = false;
        scrollToRowRef.current(row);
        scrollToColRef.current(col);
      }
    };
    if (t.end) go(t.end.row, t.end.col);
    go(t.row, t.col);
    return drawn;
  };
  // Cells scrolled to before they were drawn: shown again by their real boxes once they mount.
  const unshown = useRef<Selection>(undefined);
  useEffect(() => {
    if (!scrollTo) return;
    if (!showTarget(scrollTo)) {
      // C3I: mount the rows and columns the new position shows in this same update. Left to the scroll
      // event and the IntersectionObserver, they came in a re-render each, too slow on slow machines.
      mountViewRef.current();
      unshown.current = scrollTo;
    }
    onScrolled();
  }, [scrollTo, onScrolled]);
  useLayoutEffect(() => {
    const t = unshown.current;
    const has = (row: number, col: number) => !!scrollRef.current?.querySelector(`[data-cell="${row},${col}"]`);
    if (!t || !has(t.row, t.col) || (t.end && !has(t.end.row, t.end.col))) return;
    unshown.current = undefined;
    showTarget(t);
  });

  const cellOfSheet = cellView;
  const scrollToRowRef = useRef<(r: number) => void>(() => {});
  const scrollToColRef = useRef<(c: number) => void>(() => {});
  const mountViewRef = useRef<() => void>(() => {});

  // ---------- range selection ----------
  const range: CellRange = useMemo(
    () => expandToMerges(rangeOf(selection, selection.end ?? selection), sheet.merges),
    [selection, sheet.merges],
  );
  const more = selection.more;
  const multi = range.r1 !== range.r2 || range.c1 !== range.c2 || !!more?.length;
  const within = (g: CellRange, r: number, c: number) => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2;
  const inRange = (r: number, c: number) => multi && (within(range, r, c) || !!more?.some((g) => within(g, r, c)));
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
    const has = (row: number, col: number) => !!cellView(row, col)?.text;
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

  // The workbook view moves the selection after a commit from the formula bar.
  api.current = {
    move: (r, c, dr, dc) => {
      const next = step(r, c, dr, dc, false);
      const m = mergeAt(next.row, next.col);
      select(m ? { row: m.r1, col: m.c1 } : next);
      reveal(next.row, next.col);
    },
    focus: focusGrid,
  };

  const onGridKeyDown = (e: ReactKeyboardEvent<HTMLTableElement>) => {
    // The cell editor keeps its own keys (arrows move its caret in editing mode, Ctrl+A selects its text).
    if (e.defaultPrevented || e.target instanceof HTMLTextAreaElement) return;
    const mod = e.ctrlKey || e.metaKey;
    // Editing (Excel's keys): typing replaces the cell, F2 or Enter edits it, Delete clears the
    // selection, Backspace clears the cell and types, Tab moves right.
    if (edit && !e.altKey && e.target === tableRef.current) {
      const cur = selRef.current;
      if (e.key === 'F2' || (e.key === 'Enter' && !e.shiftKey && !mod && edit.enterBehavior === 'edit')) {
        e.preventDefault();
        edit.start('edit');
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        api.current?.move(cur.row, cur.col, e.key === 'Enter' ? (e.shiftKey ? -1 : 1) : 0, e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : 0);
        return;
      }
      if (e.key === 'Delete') {
        e.preventDefault();
        edit.clear([...(more ?? []), range]);
        return;
      }
      // Excel's Ctrl+Shift+= (Ctrl++) inserts and Ctrl+- deletes the selected rows or columns.
      if (mod && (e.key === '+' || (e.shiftKey && e.key === '='))) {
        e.preventDefault();
        runStructure(selectionAxis(), 'insertBefore');
        return;
      }
      if (mod && !e.shiftKey && (e.key === '-' || e.key === 'Subtract')) {
        e.preventDefault();
        runStructure(selectionAxis(), 'delete');
        return;
      }
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        e.preventDefault();
        const td = scrollRef.current?.querySelector<HTMLElement>(`[data-cell="${cur.row},${cur.col}"]`);
        const box = (td ?? tableRef.current!).getBoundingClientRect();
        setMenu({ axis: selectionAxis(), x: box.left, y: box.bottom });
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        edit.start('enter', '');
        return;
      }
      if (e.key.length === 1 && !mod) {
        e.preventDefault();
        edit.start('enter', e.key);
        return;
      }
    }
    if (e.altKey) return;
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
      select({ row: cur.row, col: cur.col, end: next, more: cur.more });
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
    const cur = selRef.current;
    if (e.shiftKey) select({ row: cur.row, col: cur.col, end: { row: r, col: c }, more: cur.more });
    // Ctrl/Cmd+click starts another range and keeps the ones selected so far, as in Excel.
    else if (e.ctrlKey || e.metaKey) select({ row: r, col: c, more: [...(cur.more ?? []), expandToMerges(rangeOf(cur, cur.end ?? cur), sheet.merges)] });
    else select({ row: r, col: c });
    if (e.pointerType === 'mouse') dragRef.current = 'cells';
  };
  const cellPointerEnter = (r: number, c: number) => {
    if (dragRef.current !== 'cells') return;
    select({ row: selRef.current.row, col: selRef.current.col, end: { row: r, col: c }, more: selRef.current.more });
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

  // ---------- rows and columns (editing, XE1) ----------
  const [menu, setMenu] = useState<{ axis: 'row' | 'col'; x: number; y: number }>();
  // The rows and columns picked, not widened to merged cells as the range outline is.
  const picked = rangeOf(selection, selection.end ?? selection);
  const wholeRows = picked.c1 <= firstCol && picked.c2 >= lastCol;
  const wholeCols = picked.r1 <= firstRow && picked.r2 >= lastRow;
  /** Shortcuts act on columns when whole columns are selected, otherwise on the selected rows. */
  const selectionAxis = (): 'row' | 'col' => (wholeCols && !wholeRows ? 'col' : 'row');
  const runStructure = (axis: 'row' | 'col', action: StructureAction) => {
    if (!edit) return;
    const [a, b] = axis === 'row' ? [picked.r1, picked.r2] : [picked.c1, picked.c2];
    const count = b - a + 1;
    if (action === 'insertBefore') edit.structure('xlsx.insert', axis, a, count);
    else if (action === 'insertAfter') edit.structure('xlsx.insert', axis, b + 1, count);
    else edit.structure(action === 'delete' ? 'xlsx.delete' : action === 'hide' ? 'xlsx.hide' : 'xlsx.unhide', axis, a, count);
  };
  const hiddenIn = (axis: 'row' | 'col') => {
    const [a, b] = axis === 'row' ? [picked.r1, picked.r2] : [picked.c1, picked.c2];
    for (const [i, info] of axis === 'row' ? sheet.rows : sheet.cols) if (info.hidden && i >= a && i <= b) return true;
    return false;
  };
  const headerContextMenu = (e: React.MouseEvent, kind: 'cols' | 'rows', index: number) => {
    if (!edit) return;
    e.preventDefault();
    const cols = kind === 'cols';
    // A header outside the selected rows or columns selects its own first, as in Excel.
    const inside = cols ? wholeCols && index >= picked.c1 && index <= picked.c2 : wholeRows && index >= picked.r1 && index <= picked.r2;
    if (!inside) select(cols ? { row: firstRow, col: index, end: { row: lastRow, col: index } } : { row: index, col: firstCol, end: { row: index, col: lastCol } });
    setMenu({ axis: cols ? 'col' : 'row', x: e.clientX, y: e.clientY });
  };
  const closeMenu = useCallback((refocus: boolean) => {
    setMenu(undefined);
    if (refocus) tableRef.current?.focus({ preventScroll: true });
  }, []);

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
  const styleOf = (r: number, c: number, cell: Cell | undefined) => styler.of(r, c, cell);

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
  const [nearBlocks, setNearBlocks] = useNearBlockState(tableRef, blocks.length, '100%', 1);
  const blockEstimate = useCallback((b: number) => rowTops[blocks[b]![1]]! - rowTops[blocks[b]![0]]!, [rowTops, blocks]);
  const { height: blockHeight, measure: measureBlock } = useBlockHeights(blockEstimate);
  // Frozen rows stick to the top, so their block stays mounted; without them it windows like the rest.
  const pinFirstBlock = sheet.frozenRows > 0;
  const renderBody = (row: (r: number) => ReactNode) => {
    if (!virtual) return <tbody data-block={colsVirtual ? 0 : undefined}>{layout.rows.map(row)}</tbody>;
    return blocks.map(([a, b], i) =>
      (i === 0 && pinFirstBlock) || nearBlocks.has(i) ? (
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
  /** The column window for the scroll position now: the view and one view's width on each side. */
  const colWindowNow = (el: HTMLElement) => {
    const scale = screenScale();
    const x = Math.abs(el.scrollLeft) / scale - rowHeaderWidth;
    const view = el.clientWidth / scale;
    const next = windowFor(x - view, x + 2 * view);
    setColWin((cur) => (cur && cur[0] === next[0] && cur[1] === next[1] ? cur : next));
  };
  /**
   * Mount what the scroll position now shows: the column window the scroll event would set, and
   * just the row blocks in view. The row observer adds the blocks around them after they are drawn.
   */
  mountViewRef.current = () => {
    const el = scrollRef.current;
    if (!el) return;
    if (colsVirtual) colWindowNow(el);
    if (virtual) {
      const scale = screenScale();
      const y = el.scrollTop / scale;
      const starts = [...blocks.map(([a]) => a), layout.rows.length];
      setNearBlocks(new Set(blocksIn(rowTops, starts, y, y + el.clientHeight / scale)));
    }
  };
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!colsVirtual || !el) return;
    const update = () => colWindowNow(el);
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
    // screenScale reads the DOM each call; it is a new function every render on purpose.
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

  // ---------- text overflow (XL-1…XL-6), from the sheet model ----------
  const overflow: OverflowModel = {
    cols: layout.cols,
    lefts: colLefts,
    frozen: nFrozen,
    cell: cellOfSheet,
    style: (r, c, cell) => cellStyles[styleOf(r, c, cell)] ?? cellStyles[0]!,
    merged: (r, c) => layout.spans.has(`${r},${c}`) || layout.covered.has(`${r},${c}`),
    need: (r, c, cell, style) => {
      const text = sheet.conditional.get(r)?.get(c)?.text ?? cell.text;
      return measureText(text, styleFont[styleOf(r, c, cell)]!) + CELL_CHROME + (style.align.indent ? style.align.indent * 9 - 1 : 0);
    },
    decorated: (r, c) => {
      const cf = sheet.conditional.get(r)?.get(c);
      return !!(cf?.dataBar || cf?.icon || cf?.showValue === false);
    },
    rtl: sheet.rightToLeft,
  };
  /** The box an overflowing text is drawn in, placed from the cell `host` (sheet px, so any zoom). */
  const spillBox = (r: number, s: Spill, host: number, content: ReactNode, copy: boolean) => {
    const c = layout.cols[s.owner]!;
    const cell = cellOfSheet(r, c);
    const si = styleOf(r, c, cell);
    const style = cellStyles[si] ?? cellStyles[0]!;
    // Padding on screen (physical sides), then in column order: right-to-left sheets mirror it.
    const indent = style.align.indent ? 2 + style.align.indent * 9 : 3;
    const padLeft = style.align.horizontal === 'right' ? 3 : indent;
    const padRight = style.align.horizontal === 'right' ? indent : 3;
    const rtl = sheet.rightToLeft;
    const at = textAnchor(s, colLefts, rtl ? { left: padRight, right: padLeft } : { left: padLeft, right: padRight });
    // The box and its text stay in the flow, so a tall overflowing text (a big rich-text run, say)
    // still sizes its row. The host cell has no horizontal padding; the box starts at the column
    // where the overflow starts (a negative margin) and takes no room on the line itself, so two
    // boxes in one cell each start at the cell's edge. Offsets are along the line: mirrored in
    // right-to-left sheets.
    const width = colLefts[s.b + 1]! - colLefts[s.a]!;
    const shift = colLefts[s.a]! - colLefts[host]!;
    const [x, k] = at.center !== undefined ? [at.center, 50] : at.left !== undefined ? [at.left, 0] : [width - at.right!, 100];
    const textCss: CSSProperties = { [rtl ? 'right' : 'left']: x, transform: k ? `translateX(${rtl ? k : -k}%)` : undefined };
    const boxCss: CSSProperties = { width, marginInlineStart: shift, marginInlineEnd: -(width + shift) };
    if (copy) {
      const own = styleCss[si] ?? {};
      for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'textDecoration', 'textDecorationStyle', 'color'] as const) if (own[k] !== undefined) (boxCss as Record<string, unknown>)[k] = own[k];
      if (cell?.formatColor) boxCss.color = cell.formatColor;
      const cfColor = sheet.conditional.get(r)?.get(c)?.textColor;
      if (cfColor) boxCss.color = cfColor;
    }
    return (
      <span
        key={`spill-${s.owner}`}
        className="dp-xl__spillbox"
        data-spill={`${r},${c}`}
        data-spill-mode={s.mode}
        aria-hidden={copy || undefined}
        data-search-skip={copy || undefined}
        style={boxCss}
      >
        <span className="dp-xl__spilltext" style={textCss}>
          {content}
        </span>
      </span>
    );
  };

  // Windowed sheets: search reads every cell's shown text from the sheet, block by block. With
  // windowed columns, matches are found cell by cell, so ones in unmounted columns can be revealed.
  // Then one unit a chart (C0G): charts are drawn after the grid, always mounted.
  useEffect(() => {
    if (!virtual && !colsVirtual) {
      onInfo?.({ searchIndex: undefined });
      return;
    }
    const units = virtual ? blocks : [[0, layout.rows.length] as [number, number]];
    const charts = sheetCharts(sheet);
    const chartAt = (b: number) => charts[b - units.length];
    const chartElement = (b: number) => canvasRef.current?.querySelector(`[data-drawing="${chartAt(b)!.drawing}"] svg`) ?? null;
    const chartUnit = (b: number) => chartAt(b)!.lines.map((l) => `${l}\n`).join('');
    const showChart = (b: number) => chartElement(b)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const element = (b: number) => (chartAt(b) ? chartElement(b) : (tableRef.current?.querySelector(`tbody[data-block="${b}"]`) ?? null));
    const shown = (r: number, c: number) => sheet.conditional.get(r)?.get(c)?.text ?? textAt(sheet.cells, r, c);
    const parts = (b: number) => {
      const out: Array<{ text: string; element: () => Element | null; reveal: () => void }> = [];
      if (chartAt(b)) return [{ text: chartUnit(b), element: () => chartElement(b), reveal: () => showChart(b) }];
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
        units: units.length + charts.length,
        text: (b) => {
          if (chartAt(b)) return chartUnit(b);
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
        reveal: (b) => (chartAt(b) ? showChart(b) : scrollToRowRef.current(layout.rows[units[b]![0]]!)),
        parts: colsVirtual ? parts : undefined,
      },
    });
    return () => onInfo?.({ searchIndex: undefined });
  }, [virtual, colsVirtual, blocks, layout, sheet, onInfo]);

  return (
    <div ref={scrollRef} className="dp-xl__scroll" dir={sheet.rightToLeft ? 'rtl' : undefined}>
      <div ref={canvasRef} className="dp-xl__canvas" style={{ zoom, width: totalWidth }}>
      <table
        ref={tableRef}
        className="dp-xl__grid"
        style={{ width: totalWidth }}
        role="grid"
        tabIndex={0}
        onKeyDown={onGridKeyDown}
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
                onContextMenu={(e) => headerContextMenu(e, 'cols', c)}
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
              (side) => <td key={`gap-${side}`} className="dp-xl__colgap" />,
            )}
          </tr>
        </thead>
        {renderBody((r) => {
            const top = stickyTop.get(r);
            const rowCites = cited.length ? citationsInRows(cited, cited[0]!.sheet, r) : undefined;
            return (
              <tr key={r} data-row={r} style={{ height: rowHeight(r) }}>
                <th
                  className="dp-xl__rowhead"
                  data-active={(r >= range.r1 && r <= range.r2) || undefined}
                  onPointerDown={(e) => headerPointerDown(e, 'rows', r)}
                  onPointerEnter={() => headerPointerEnter('rows', r)}
                  onContextMenu={(e) => headerContextMenu(e, 'rows', r)}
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
                {(() => {
                  // Overflow from cells outside the column window, drawn by the window's edge cells.
                  const outside = colsVirtual ? spillsFromOutside(overflow, r, win[0], win[1]) : [];
                  const hosted = new Map<number, Spill[]>();
                  for (const s of outside) {
                    const h = s.owner < win[0] ? win[0] : win[1] - 1;
                    hosted.set(h, [...(hosted.get(h) ?? []), s]);
                  }
                  return slots((c, ci) => {
                  const key = `${r},${c}`;
                  if (layout.covered.has(key)) return null;
                  const cell = cellOfSheet(r, c);
                  const span = layout.spans.get(key);
                  const style = cellStyles[styleOf(r, c, cell)] ?? cellStyles[0]!;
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
                  const rightNStyle = rightNeighbor !== undefined ? cellStyles[styleOf(r, rightNeighbor, cellOfSheet(r, rightNeighbor))] : undefined;
                  const belowStyle = cellStyles[styleOf(spanEnd + 1, c, cellOfSheet(spanEnd + 1, c))];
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

                  // Text that doesn't fit overflows into empty neighbours, as in Excel (overflow.ts).
                  const text = cf?.text ?? cell?.text ?? '';
                  const spill = text && !span && cell?.type === 'string' ? spillAt(overflow, r, ci) : undefined;
                  const guests = hosted.get(ci);
                  if (spill || guests) {
                    // The overflow box places itself from the cell's edge (see spillBox).
                    css.paddingLeft = 0;
                    css.paddingRight = 0;
                    css.textAlign = 'start';
                    if (!spill && guests) css.verticalAlign = styleCss[styleOf(r, layout.cols[guests[0]!.owner]!, cellOfSheet(r, layout.cols[guests[0]!.owner]!))]?.verticalAlign;
                  }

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
                  // A cited cell (C3): its range's edges and a tint, above the frozen pane's line.
                  const cite = rowCites?.length
                    ? cellCitation(rowCites, { r1: r, c1: c, r2: span?.r2 ?? r, c2: span?.c2 ?? c }, { hiddenRow: hiddenRowAt, hiddenCol: hiddenColAt, rtl: sheet.rightToLeft })
                    : undefined;
                  if (cite) css.boxShadow = css.boxShadow ? `${cite.boxShadow}, ${css.boxShadow}` : cite.boxShadow;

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
                    (spill || guests) && 'dp-xl__spillhost',
                    (cf?.dataBar || cf?.icon) && 'dp-xl__cfcell',
                    styler.filterButton(r, c) && 'dp-xl__filtercell',
                    comment && (comment.threaded ? 'dp-xl__hasthread' : 'dp-xl__hasnote'),
                    cite?.className,
                  ];

                  return (
                    <td
                      key={c}
                      id={cellId(r, c)}
                      aria-selected={isSelected || inRange(r, c)}
                      data-cell={key}
                      data-citation-cells={cite?.ids}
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
                      onDoubleClick={edit ? () => edit.start('edit', undefined, { row: r, col: c }) : undefined}
                    >
                      {edit?.editor?.where === 'cell' && edit.editor.row === r && edit.editor.col === c ? (
                        <CellTextarea edit={edit} label={m.cellEditor(`${columnLetters(c)}${r + 1}`)} />
                      ) : spill ? (
                        spillBox(r, spill, ci, content, false)
                      ) : (
                        content
                      )}
                      {styler.filterButton(r, c) && <span className="dp-xl__filter" aria-hidden data-search-skip />}
                      {guests?.map((s) => {
                        const oc = layout.cols[s.owner]!;
                        const owner = cellOfSheet(r, oc);
                        const t = sheet.conditional.get(r)?.get(oc)?.text ?? owner?.text ?? '';
                        return spillBox(r, s, ci, owner?.runs && t === owner.text ? <Runs runs={owner.runs} /> : t, true);
                      })}
                    </td>
                  );
                }, (side) => <td key={`gap-${side}`} className="dp-xl__colgap" />);
                })()}
              </tr>
            );
          })}
      </table>
      <div ref={outlineRef} className="dp-xl__range" hidden aria-hidden />
      {sheet.drawings.map((d, i) => {
        const box = drawingBox(d, sheet, layout, rowHeaderWidth, colWidth, rowHeight);
        return box ? <DrawingView key={i} d={d} box={box} media={media} index={i} /> : null;
      })}
      </div>
      {shownComment && comments.get(shownComment) && (
        <CommentPopover key={shownComment} comment={comments.get(shownComment)!} table={tableRef} canvas={canvasRef} rtl={sheet.rightToLeft} />
      )}
      <div ref={guideRef} className="dp-xl__sizeguide" hidden aria-hidden data-search-skip />
      {menu && edit && (
        <HeaderMenu
          axis={menu.axis}
          x={menu.x}
          y={menu.y}
          count={menu.axis === 'row' ? picked.r2 - picked.r1 + 1 : picked.c2 - picked.c1 + 1}
          canUnhide={hiddenIn(menu.axis)}
          onAction={(action) => runStructure(menu.axis, action)}
          onClose={closeMenu}
        />
      )}
      {(layout.truncatedRows || layout.truncatedCols) && (
        <div className="dp-xl__truncated">
          {m.largeSheet(layout.rows.length, layout.cols.length)}
        </div>
      )}
    </div>
  );
}

/** The editor inside a cell (Excel's keys: Enter / Tab commit and move, Alt+Enter a line break, Escape cancels, F2 switches how arrows behave). */
function CellTextarea({ edit, label }: { edit: GridEdit; label: string }) {
  const editor = edit.editor!;
  const ref = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (caret.current === undefined) return;
    ref.current?.setSelectionRange(caret.current, caret.current);
    caret.current = undefined;
  }, [editor.value]);
  return (
    <textarea
      ref={ref}
      className="dp-cell-editor"
      aria-label={label}
      value={editor.value}
      autoFocus // NOSONAR: the user opened this editor (typing, F2, Enter), so focus moves into it
      rows={Math.max(1, editor.value.split('\n').length)}
      onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
      onChange={(e) => edit.change(e.target.value)}
      onBlur={() => edit.commit()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        const mod = e.ctrlKey || e.metaKey;
        const t = e.currentTarget;
        switch (e.key) {
          case 'Enter':
            e.preventDefault();
            if (e.altKey) {
              caret.current = t.selectionStart + 1;
              edit.change(`${t.value.slice(0, t.selectionStart)}\n${t.value.slice(t.selectionEnd)}`);
              return;
            }
            edit.commit(mod ? undefined : [e.shiftKey ? -1 : 1, 0]);
            return;
          case 'Tab':
            e.preventDefault();
            edit.commit([0, e.shiftKey ? -1 : 1]);
            return;
          case 'Escape':
            e.preventDefault();
            edit.cancel();
            return;
          case 'F2':
            e.preventDefault();
            edit.toggleMode();
            return;
          case 'ArrowUp':
          case 'ArrowDown':
          case 'ArrowLeft':
          case 'ArrowRight':
            if (editor.mode !== 'enter') return;
            e.preventDefault();
            edit.commit([e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0, e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0]);
            return;
        }
        // Saving while typing keeps what was typed: commit first, the viewer's save runs next.
        if (mod && e.key.toLowerCase() === 's') edit.commit();
      }}
    />
  );
}
