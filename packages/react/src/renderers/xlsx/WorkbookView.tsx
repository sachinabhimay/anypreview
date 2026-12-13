/** A workbook: formula bar, the sheet on screen, sheet tabs and status bar. */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { CellRange, Sheet, Workbook } from '@anypreview/core';
import { columnLetters, parseCellRef } from '@anypreview/core/internal/xlsx/address';
import { selectionStats } from '@anypreview/core/internal/xlsx/aggregate';
import { resolveGoTo } from '@anypreview/core/internal/xlsx/names';
import { formatValue } from '@anypreview/core/internal/xlsx/numfmt';
import { onTabKeyDown } from '../../a11y';
import { useI18n } from '../../messages';
import type { RendererEditing, RendererProps } from '../../types';
import { useBlobUrls } from '../../useObjectUrl';
import type { WorkbookState } from '../../useWorkbook';
import { Loading, ReadFailed } from '../Message';
import { ChartSheetView } from './ChartSheetView';
import { cellViewFor, inputText, useXlsxModel, type XlsxEditing } from './editing';
import { goToError, internalLink, nameOfRange, namesFor } from './go-to';
import type { CellPosition, Lines, Selection, SizeOverrides } from './grid-types';
import { NameBox } from './NameBox';
import { sheetPrintJob } from './print';
import { isSingleCell, selectedRange } from './selection';
import { SheetGrid } from './SheetGrid';
import { StatusBar } from './StatusBar';
import { useCellEditing, type BarEditing } from './useCellEditing';
import { useSheetCitations } from './useSheetCitations';

const FIRST_CELL: Selection = { row: 0, col: 0 };

interface WorkbookViewProps extends Pick<RendererProps, 'onInfo' | 'registerNavigation'> {
  wb: Workbook;
  book: WorkbookState;
  /** The sheet on screen; undefined: the first visible one. */
  active: number | undefined;
  setActive: (i: number) => void;
  zoom: number;
  xl?: XlsxEditing;
  editing?: RendererEditing;
}

export function WorkbookView({ wb, book, active: activeSheet, setActive, zoom, onInfo, registerNavigation, xl, editing }: WorkbookViewProps) {
  const { m } = useI18n();
  const visible = useMemo(() => wb.sheets.map((s, i) => ({ s, i })).filter(({ s }) => s.state === 'visible'), [wb]);
  const active = activeSheet ?? visible[0]?.i ?? 0;
  const sheet = wb.sheets[active];
  const rootRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<Selection>(FIRST_CELL);
  const [pendingScroll, setPendingScroll] = useState<Selection>();
  const [sizes, onResize] = useSizes(active);
  // Rows and columns Go To reached beyond what each sheet lays out, so the target can be drawn.
  const [reach, setReach] = useState<Record<number, CellPosition>>({});
  const extendReach = useCallback((i: number, { row, col }: CellPosition) => setReach((all) => ({ ...all, [i]: { row: Math.max(all[i]?.row ?? 0, row), col: Math.max(all[i]?.col ?? 0, col) } })), []);

  // Printing prints the sheet on screen, as Excel's default "active sheet" does.
  useEffect(() => {
    onInfo?.({ print: () => (rootRef.current ? sheetPrintJob(rootRef.current) : {}) });
  }, [onInfo]);
  // Sheets are read when their tab is first shown.
  const { load } = book;
  useEffect(() => {
    if (sheet?.pending) load(active);
  }, [sheet, active, load]);
  const openSheet = useCallback(
    (i: number) => {
      setActive(i);
      setSelection(FIRST_CELL);
    },
    [setActive],
  );
  // Sheets are the "pages" for navigation.
  const activeIndex = Math.max(0, visible.findIndex((v) => v.i === active));
  useEffect(() => {
    onInfo?.({ pageCount: visible.length, currentPage: activeIndex + 1, pageLabel: 'sheet', scale: zoom });
  }, [visible.length, activeIndex, zoom, onInfo]);
  useEffect(() => {
    registerNavigation?.({
      goTo: (n) => {
        const target = visible[Math.min(Math.max(n, 1), visible.length) - 1];
        if (target) openSheet(target.i);
      },
    });
    return () => registerNavigation?.(null);
  }, [visible, registerNavigation, openSheet]);
  const media = useBlobUrls(wb.media, () => [...wb.media].map(([p, m]) => [p, new Blob([m.bytes as BlobPart], { type: m.mime })] as [string, Blob]));

  const followLink = (href: string) => {
    const link = internalLink(href);
    const i = link ? wb.sheets.findIndex((s) => s.name === link.sheet) : -1;
    const cell = link && parseCellRef(link.cell);
    if (i < 0 || !cell) return;
    setActive(i);
    setSelection(cell);
    extendReach(i, cell);
    setPendingScroll(cell);
  };
  const showRange = useCallback(
    (i: number, range: Selection) => {
      setActive(i);
      // Lay the grid out far enough to draw the range, then scroll it into view.
      extendReach(i, range.end ?? range);
      setPendingScroll(range);
    },
    [setActive, extendReach],
  );
  const cited = useSheetCitations({ wb, book, active, rootRef, onInfo, show: showRange });

  // ---- the sheet as edited, and editing it ----
  const model = useXlsxModel(xl?.session);
  const edits = model.edits.get(active);
  const restructured = !!model.structure?.length;
  const cellView = useMemo(() => (sheet ? cellViewFor(wb, sheet, edits, restructured) : () => undefined), [wb, sheet, edits, restructured]);
  const editedPositions = useMemo(() => [...(edits?.keys() ?? [])].map((k) => k.split(',').map(Number) as [number, number]), [edits]);
  const { writable, editor, gridApi, gridEdit, notice, dismissNotice, bar } = useCellEditing({ wb, sheet, active, xl, editing, selection, cellView, editedPositions });

  // ---- status bar (X6): figures for the selection, over the cells that exist ----
  const ranges = useMemo(() => (sheet ? [...(selection.more ?? []), selectedRange(selection, sheet.merges)] : []), [sheet, selection]);
  const stats = useMemo(() => {
    if (!sheet || sheet.pending || sheet.isChartSheet || (ranges.length === 1 && isSingleCell(ranges[0]!))) return undefined;
    return selectionStats(sheet.cells, ranges, edits?.size || restructured ? { cell: cellView, extra: editedPositions } : undefined);
  }, [sheet, ranges, edits, restructured, cellView, editedPositions]);
  const formatStat = useCallback(
    (n: number, style: number | undefined) => formatValue(n, (style !== undefined && wb.styles[style]?.numFmt) || 'General', { date1904: wb.date1904 }).text,
    [wb],
  );

  // ---- name box (X6): the active cell, or the defined name the selection matches; Go To ----
  const [focusGridSoon, setFocusGridSoon] = useState(0);
  const focusGrid = () => setFocusGridSoon((n) => n + 1);
  useEffect(() => {
    if (focusGridSoon) rootRef.current?.querySelector<HTMLElement>('table[role="grid"]')?.focus({ preventScroll: true });
  }, [focusGridSoon, active, sheet?.pending]);
  const nameList = useMemo(() => namesFor(wb.definedNames, active), [wb, active]);
  const selectedName = useMemo(() => (ranges.length === 1 ? nameOfRange(wb.definedNames, active, ranges[0]!) : undefined), [wb, active, ranges]);
  const goTo = (text: string): string | undefined => {
    const result = resolveGoTo(text, wb.sheets, wb.definedNames, active);
    if (!result.ok) return goToError(m, result.error, text.trim());
    const at = result.sheet;
    if (at !== active) setActive(at);
    const next = selectionOf(result.ranges);
    setSelection(next);
    extendReach(at, next);
    setPendingScroll({ row: next.row, col: next.col });
    focusGrid();
    return undefined;
  };

  if (!sheet) return <div className="dp-message">{m.noVisibleSheets}</div>;
  const selected = sheet.pending ? undefined : cellView(selection.row, selection.col);
  const cellName = `${columnLetters(selection.col)}${selection.row + 1}`;
  const formulaText = selected ? (selected.formula ? `=${selected.formula}` : selected.type === 'string' ? String(selected.value) : selected.text) : '';
  const error = book.sheetError(active);

  return (
    <div ref={rootRef} className="dp-xl">
      <div className="dp-xl__formula">
        <NameBox value={selectedName ?? cellName} names={nameList} onGo={goTo} onDone={focusGrid} />
        <span className="dp-xl__fx" aria-hidden>
          fx
        </span>
        {writable ? (
          <FormulaInput label={m.formulaBar(cellName)} value={editor ? editor.value : inputText(selected, wb)} bar={bar} />
        ) : (
          <span className="dp-xl__value" title={formulaText}>
            {editor ? editor.value : formulaText}
          </span>
        )}
      </div>
      {notice && (
        <div className="dp-xl__notice dp-xl__notice--error" role="alert">
          <span>{notice}</span>
          <button type="button" className="dp-btn dp-btn--text" onClick={dismissNotice}>
            {m.dismiss}
          </button>
        </div>
      )}
      {!sheet.pending && sheet.unsupported.length > 0 && <div className="dp-xl__notice">{m.notShownYet(sheet.unsupported)}</div>}
      {sheet.pending ? (
        error ? (
          <ReadFailed what="spreadsheet" error={error} />
        ) : (
          <Loading className="dp-xl__loading" />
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
          sizes={sizes}
          onResize={onResize}
          selection={selection}
          onSelect={setSelection}
          onLink={followLink}
          reach={reach[active]}
          cited={cited}
          scrollTo={pendingScroll}
          onScrolled={() => setPendingScroll(undefined)}
          onInfo={onInfo}
          cellView={cellView}
          edit={gridEdit}
          api={gridApi}
        />
      )}
      <div className="dp-xl__bottom">
        {visible.length > 0 && <SheetTabs sheets={visible} active={active} onOpen={openSheet} />}
        <StatusBar stats={stats} format={formatStat} />
      </div>
    </div>
  );
}

/** The last range selected, with the ones before it. */
function selectionOf(ranges: CellRange[]): Selection {
  const last = ranges[ranges.length - 1]!;
  return {
    row: last.r1,
    col: last.c1,
    end: isSingleCell(last) ? undefined : { row: last.r2, col: last.c2 },
    more: ranges.length > 1 ? ranges.slice(0, -1) : undefined,
  };
}

/** Resized columns and rows, kept per sheet so switching tabs doesn't lose them. */
function useSizes(active: number) {
  const [sizes, setSizes] = useState<Record<number, SizeOverrides>>({});
  const onResize = useCallback(
    (kind: Lines, index: number, size: number | undefined) =>
      setSizes((all) => {
        const cur = all[active] ?? { cols: {}, rows: {} };
        const next = { ...cur[kind] };
        if (size === undefined) delete next[index];
        else next[index] = size;
        return { ...all, [active]: { ...cur, [kind]: next } };
      }),
    [active],
  );
  return [sizes[active], onResize] as const;
}

function FormulaInput({ label, value, bar }: { label: string; value: string; bar: BarEditing }) {
  return (
    <input
      className="dp-xl__value dp-xl__input"
      aria-label={label}
      value={value}
      onFocus={bar.focus}
      onChange={(e) => bar.change(e.target.value)}
      onBlur={bar.blur}
      onKeyDown={(e) => {
        const back = e.shiftKey ? -1 : 1;
        if (e.key === 'Enter') {
          e.preventDefault();
          bar.commit([back, 0]);
        } else if (e.key === 'Tab') {
          e.preventDefault();
          bar.commit([0, back]);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          bar.cancel();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') bar.commit();
      }}
    />
  );
}

function SheetTabs({ sheets, active, onOpen }: { sheets: Array<{ s: Sheet; i: number }>; active: number; onOpen: (i: number) => void }) {
  const { m } = useI18n();
  return (
    <div className="dp-xl__tabs" role="tablist" aria-label={m.sheets}>
      {sheets.map(({ s, i }) => (
        <button
          key={i}
          type="button"
          role="tab"
          onKeyDown={onTabKeyDown}
          aria-selected={i === active}
          tabIndex={i === active ? 0 : -1}
          className="dp-xl__tab"
          style={s.tabColor ? ({ '--dp-tab-color': s.tabColor } as CSSProperties) : undefined}
          onClick={() => onOpen(i)}
        >
          {s.name}
        </button>
      ))}
    </div>
  );
}
