/** One sheet drawn as a grid. The parts it is put together from: geometry, windowing, selection, keyboard, resize, cell. */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Cell, Sheet, Workbook } from '@anypreview/core';
import { columnLetters } from '@anypreview/core/internal/xlsx/address';
import { citationsInRows } from '../../citations/cell-look';
import type { CellShape } from '../../citations/hosts';
import { useI18n } from '../../messages';
import type { RendererProps } from '../../types';
import { renderCell } from './cell';
import { useFontsVersion } from './cellFit';
import { CommentPopover } from './CommentPopover';
import { drawingBox, DrawingView } from './drawings';
import { gridGeometry } from './geometry';
import type { CellPosition, GridApi, GridEdit, ResizeLine, Selection, SizeOverrides } from './grid-types';
import { gridKeyHandler } from './keyboard';
import { computeLayout, HEADER_HEIGHT } from './layout';
import { spillsFromOutside, type Spill } from './overflow';
import { useCopyRange, useRangeOutline } from './range-outline';
import { useLineResize } from './resize';
import type { CellScene } from './scene';
import { useSheetSearch } from './search-index';
import { useGridSelection, type GridSelection } from './selection';
import { overflowModel } from './spill';
import { useStructureMenu } from './structure-menu';
import { SheetStyles } from './tables';
import { useGridWindow, type GridRefs, type GridWindow } from './windowing';

export interface GridProps {
  wb: Workbook;
  sheet: Sheet;
  media: Map<string, string>;
  zoom: number;
  sizes?: SizeOverrides;
  onResize: ResizeLine;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onLink: (href: string) => void;
  /** A cell Go To went to: rows and columns are laid out at least that far. */
  reach?: CellPosition;
  /** Citations of cells on this sheet (C3), drawn on their cells. */
  cited: readonly CellShape[];
  scrollTo?: Selection;
  onScrolled: () => void;
  onInfo?: RendererProps['onInfo'];
  /** Cells as edited (the edit layer over the packed cells). */
  cellView: (r: number, c: number) => Cell | undefined;
  edit?: GridEdit;
  api: RefObject<GridApi | null>;
}

const drawnCell = (refs: GridRefs, { row, col }: CellPosition) => refs.scroll.current?.querySelector<HTMLElement>(`[data-cell="${row},${col}"]`);

/** Scroll a cell into view. False when it is not drawn yet: the view went to where it will be. */
function showCell(refs: GridRefs, win: GridWindow, at: CellPosition): boolean {
  const el = drawnCell(refs, at);
  if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  else {
    win.scrollTo.row(at.row);
    win.scrollTo.col(at.col);
  }
  return !!el;
}

/** Scrolls to a cell or range asked for from outside the grid (Go To, links, citations). */
function useScrollRequest(refs: GridRefs, win: GridWindow, target: Selection | undefined, onScrolled: () => void): void {
  // A range (a cited one): its far corner first, then its first cell, so a range that fits is all in view.
  const show = (t: Selection) => {
    const end = !t.end || showCell(refs, win, t.end);
    return showCell(refs, win, t) && end;
  };
  // Cells scrolled to before they were drawn: shown again by their real boxes once they mount.
  const unshown = useRef<Selection>(undefined);
  useEffect(() => {
    if (!target) return;
    if (!show(target)) {
      // C3I: mount the rows and columns the new position shows in this same update. Left to the scroll
      // event and the IntersectionObserver, they came in a re-render each, too slow on slow machines.
      win.mountView();
      unshown.current = target;
    }
    onScrolled();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, onScrolled]);
  useLayoutEffect(() => {
    const t = unshown.current;
    if (!t || !drawnCell(refs, t) || (t.end && !drawnCell(refs, t.end))) return;
    unshown.current = undefined;
    show(t);
  });
}

/** Comments by cell, and the one shown: under the pointer, else on the cell the user clicked. */
function useComments(sheet: Sheet) {
  const byCell = useMemo(() => new Map(sheet.comments.map((cm) => [`${cm.row},${cm.col}`, cm])), [sheet]);
  const [hovered, setHovered] = useState<string>();
  // So touch and keyboard users can read them too (not the default A1 selection on load).
  const [pinned, setPinned] = useState<string>();
  const key = hovered ?? pinned;
  return {
    byCell,
    shown: key ? byCell.get(key) : undefined,
    setHovered,
    setPinned,
    /** Pin the comment of a cell reached from the keyboard, or unpin the last one. */
    pinAt: ({ row, col }: CellPosition) => setPinned(byCell.has(`${row},${col}`) ? `${row},${col}` : undefined),
  };
}

/** Text overflowing from columns outside the window, by the window's edge column that draws it. */
function guestsIn(scene: CellScene, win: GridWindow, r: number): Map<number, Spill[]> {
  const hosted = new Map<number, Spill[]>();
  if (!win.colsVirtual) return hosted;
  const [first, end] = win.columns;
  for (const s of spillsFromOutside(scene.overflow, r, first, end)) {
    const host = s.owner < first ? first : end - 1;
    hosted.set(host, [...(hosted.get(host) ?? []), s]);
  }
  return hosted;
}

export function SheetGrid({ wb, sheet, media, zoom, sizes, onResize, selection, onSelect, onLink, reach, cited, scrollTo, onScrolled, onInfo, cellView, edit, api }: GridProps) {
  const { m } = useI18n();
  const reachRow = reach?.row ?? 0;
  const reachCol = reach?.col ?? 0;
  const layout = useMemo(() => computeLayout(sheet, { row: reachRow, col: reachCol }), [sheet, reachRow, reachCol]);
  const geometry = useMemo(() => gridGeometry(sheet, layout, sizes), [sheet, layout, sizes]);
  // Cell styles, with table styles laid under the cells of styled tables (tables.ts).
  const styler = useMemo(() => new SheetStyles(wb, sheet), [wb, sheet]);
  useFontsVersion();
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const refs = useMemo<GridRefs>(() => ({ scroll: scrollRef, canvas: canvasRef, table: tableRef }), []);
  const focusGrid = () => tableRef.current?.focus({ preventScroll: true });

  const win = useGridWindow({ sheet, layout, geometry, zoom, refs });
  useScrollRequest(refs, win, scrollTo, onScrolled);
  const sel: GridSelection = useGridSelection({
    sheet,
    layout,
    selection,
    onSelect,
    filled: (r, c) => !!cellView(r, c)?.text,
    reveal: (at) => void showCell(refs, win, sel.anchorOf(at)),
    focusGrid,
  });
  useCopyRange(scrollRef, sheet, wb.styles, sel.range, cellView);
  const structure = useStructureMenu({ sheet, edit, sel, refs });
  const outlineRef = useRangeOutline({ layout, sel, win, refs });
  const resize = useLineResize({ sheet, geometry, refs, screenScale: win.screenScale, onResize, m });
  useSheetSearch({ sheet, cellView, layout, win, refs, onInfo });
  const comments = useComments(sheet);

  // The workbook view moves the selection after a commit from the formula bar.
  api.current = { move: (row, col, dr, dc) => void sel.move({ row, col }, dr, dc), focus: focusGrid };

  // Cells get ids so the grid can point screen readers at the active one (aria-activedescendant).
  const uid = useId();
  const cellId = (r: number, c: number) => `${uid}-c${r}-${c}`;
  const active = sel.anchorOf(selection);
  const scene: CellScene = {
    sheet,
    layout,
    geometry,
    styler,
    cellView,
    overflow: overflowModel({ sheet, layout, geometry, styler, cellView }),
    comments: comments.byCell,
    selection,
    sel,
    edit,
    cellId,
    onLink,
    onHoverComment: comments.setHovered,
    onPinComment: comments.setPinned,
    m,
  };
  const { stickyTop, stickyLeft, colWidth, rowHeight, rowHeaderWidth, totalWidth } = geometry;
  const gapCell = (side: 'l' | 'r') => <td key={`gap-${side}`} className="dp-xl__colgap" />;

  const columnHeader = (c: number) => (
    <th
      key={c}
      className="dp-xl__colhead"
      data-active={(c >= sel.range.c1 && c <= sel.range.c2) || undefined}
      onPointerDown={(e) => sel.onHeaderDown(e, 'cols', c)}
      onPointerEnter={() => sel.onHeaderEnter('cols', c)}
      onContextMenu={(e) => structure.onHeaderContextMenu(e, 'cols', c)}
      // Above the other column headers, which scroll underneath.
      style={stickyLeft.has(c) ? { left: stickyLeft.get(c), zIndex: 6 } : undefined}
    >
      {columnLetters(c)}
      <span className="dp-xl__resize dp-xl__resize--col" aria-hidden title={m.resizeHint} onPointerDown={(e) => resize.start(e, 'cols', c)} onDoubleClick={() => resize.autoFit('cols', c)} />
    </th>
  );
  const rowHeader = (r: number) => (
    <th
      className="dp-xl__rowhead"
      data-active={(r >= sel.range.r1 && r <= sel.range.r2) || undefined}
      onPointerDown={(e) => sel.onHeaderDown(e, 'rows', r)}
      onPointerEnter={() => sel.onHeaderEnter('rows', r)}
      onContextMenu={(e) => structure.onHeaderContextMenu(e, 'rows', r)}
      style={stickyTop.has(r) ? { top: stickyTop.get(r), zIndex: 5 } : undefined}
    >
      {r + 1}
      <span className="dp-xl__resize dp-xl__resize--row" aria-hidden title={m.resizeHint} onPointerDown={(e) => resize.start(e, 'rows', r)} onDoubleClick={() => resize.autoFit('rows', r)} />
    </th>
  );
  const renderRow = (r: number) => {
    const cites = cited.length ? citationsInRows(cited, cited[0]!.sheet, r) : undefined;
    const guests = guestsIn(scene, win, r);
    return (
      <tr key={r} data-row={r} style={{ height: rowHeight(r) }}>
        {rowHeader(r)}
        {win.slots<ReactNode>((c, ci) => (layout.covered.has(`${r},${c}`) ? null : renderCell(scene, r, c, ci, guests.get(ci), cites)), gapCell)}
      </tr>
    );
  };
  const body = !win.rowsVirtual ? (
    <tbody data-block={win.colsVirtual ? 0 : undefined}>{layout.rows.map(renderRow)}</tbody>
  ) : (
    win.blocks.map(([first, end], i) =>
      win.blockMounted(i) ? (
        <tbody key={i} data-block={i} ref={win.measureBlock(i)}>
          {layout.rows.slice(first, end).map(renderRow)}
        </tbody>
      ) : (
        <tbody key={i} data-block={i} aria-hidden>
          <tr style={{ height: win.blockHeight(i) }}>
            <td colSpan={win.cellsInRow} className="dp-xl__placeholder" />
          </tr>
        </tbody>
      ),
    )
  );

  return (
    <div ref={scrollRef} className="dp-xl__scroll" dir={sheet.rightToLeft ? 'rtl' : undefined}>
      <div ref={canvasRef} className="dp-xl__canvas" style={{ zoom, width: totalWidth }}>
        <table
          ref={tableRef}
          className="dp-xl__grid"
          style={{ width: totalWidth }}
          role="grid"
          tabIndex={0}
          onKeyDown={gridKeyHandler({ sel, edit, structure, rightToLeft: sheet.rightToLeft, onMoved: comments.pinAt })}
          aria-label={m.sheetGrid(sheet.name)}
          aria-multiselectable
          aria-readonly
          aria-activedescendant={cellId(active.row, active.col)}
          onFocus={(e) => {
            // Arriving by keyboard on a cell with a comment shows it, as a click would.
            if (e.target !== e.currentTarget || sel.dragging.current) return;
            if (comments.byCell.has(`${active.row},${active.col}`)) comments.pinAt(active);
          }}
        >
          <colgroup>
            <col style={{ width: rowHeaderWidth }} />
            {win.slots(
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
                  sel.selectAll();
                }}
              >
                <span className="dp-sr">{m.selectAll}</span>
              </th>
              {win.slots(columnHeader, gapCell)}
            </tr>
          </thead>
          {body}
        </table>
        <div ref={outlineRef} className="dp-xl__range" hidden aria-hidden />
        {sheet.drawings.map((d, i) => {
          const box = drawingBox(d, sheet, layout, rowHeaderWidth, colWidth, rowHeight);
          return box ? <DrawingView key={i} d={d} box={box} media={media} index={i} /> : null;
        })}
      </div>
      {comments.shown && <CommentPopover key={`${comments.shown.row},${comments.shown.col}`} comment={comments.shown} table={tableRef} canvas={canvasRef} rtl={sheet.rightToLeft} />}
      <div ref={resize.guideRef} className="dp-xl__sizeguide" hidden aria-hidden data-search-skip />
      {structure.menu}
      {(layout.truncatedRows || layout.truncatedCols) && <div className="dp-xl__truncated">{m.largeSheet(layout.rows.length, layout.cols.length)}</div>}
    </div>
  );
}
