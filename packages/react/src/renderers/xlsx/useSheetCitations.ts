/** Citations of cells (C3): the sheets they point at, read on demand, and the cited cells to draw. */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Sheet, Workbook } from '@anypreview/core';
import { cellShapes, citedCellsRect, sheetOfPage } from '../../citations/cell-look';
import type { CellShape, CitationCells, CitationSheetGrid } from '../../citations/hosts';
import type { RendererProps } from '../../types';
import type { WorkbookState } from '../../useWorkbook';
import type { Selection } from './grid-types';

interface Options {
  wb: Workbook;
  book: WorkbookState;
  /** The sheet on screen. */
  active: number;
  rootRef: RefObject<HTMLDivElement | null>;
  onInfo: RendererProps['onInfo'];
  /** Open a sheet with a range of it in view. Kept stable. */
  show: (sheet: number, range: Selection) => void;
}

const gridOf = (s: Sheet): CitationSheetGrid => ({ rows: s.isChartSheet ? 0 : s.rowCount, cols: s.isChartSheet ? 0 : s.colCount, merges: s.merges });

/** Returns the cited cells on the sheet on screen. */
export function useSheetCitations({ wb, book, active, rootRef, onInfo, show }: Options): readonly CellShape[] {
  const { load, sheetError } = book;
  const [cited, setCited] = useState<readonly CellShape[]>([]);
  // Sheets a citation is waiting for (read on demand, like a tab shown for the first time).
  const waiters = useRef(new Map<number, Array<(grid: CitationSheetGrid | undefined) => void>>());
  useEffect(() => {
    for (const [i, list] of waiters.current) {
      const s = wb.sheets[i];
      if (s?.pending && !sheetError(i)) continue;
      const grid = s && !s.pending ? gridOf(s) : undefined;
      for (const done of list) done(grid);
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
        if (i !== undefined && range) show(i, { row: range.r1, col: range.c1, end: { row: range.r2, col: range.c2 } });
      },
      rect: (id) => citedCellsRect(rootRef.current, id),
    };
    onInfo?.({ citationCells: host });
    return () => onInfo?.({ citationCells: undefined });
  }, [wb, sheetError, load, show, rootRef, onInfo]);
  return useMemo(() => cited.filter((c) => c.sheet === active), [cited, active]);
}
