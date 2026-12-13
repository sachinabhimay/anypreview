/**
 * Search in windowed sheets: every cell's shown text, edits included, is read block by block. With
 * windowed columns, matches are found cell by cell, so ones in unmounted columns can be revealed.
 * Then one unit a chart (C0G): charts are drawn after the grid, always mounted.
 */
import { useEffect } from 'react';
import type { Sheet } from '@anypreview/core';
import { sheetCharts } from '@anypreview/core/internal/extract/sheets';
import type { RendererProps, SearchIndex } from '../../types';
import type { Layout } from './layout';
import type { CellScene } from './scene';
import type { GridRefs, GridWindow } from './windowing';

interface Source {
  sheet: Sheet;
  /** Cells as edited. */
  cellView: CellScene['cellView'];
  layout: Layout;
  /** Rows of each unit, as [first, end) indexes into `layout.rows`. */
  units: Array<[number, number]>;
  /** Columns are windowed too. */
  byCell: boolean;
  refs: GridRefs;
  scrollTo: GridWindow['scrollTo'];
}

function sheetSearchIndex({ sheet, cellView, layout, units, byCell, refs, scrollTo }: Source): SearchIndex {
  const charts = sheetCharts(sheet);
  const chartAt = (b: number) => charts[b - units.length];
  const chartElement = (b: number) => refs.canvas.current?.querySelector(`[data-drawing="${chartAt(b)!.drawing}"] svg`) ?? null;
  const chartText = (b: number) => chartAt(b)!.lines.map((l) => `${l}\n`).join('');
  const showChart = (b: number) => chartElement(b)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  /** Each cell of a unit that shows text, in reading order. */
  const eachText = (b: number, visit: (text: string, r: number, c: number) => void) => {
    const [a, e] = units[b]!;
    for (let i = a; i < e; i++) {
      const r = layout.rows[i]!;
      for (const c of layout.cols) {
        if (layout.covered.has(`${r},${c}`)) continue;
        const t = sheet.conditional.get(r)?.get(c)?.text ?? cellView(r, c)?.text;
        if (t) visit(t, r, c);
      }
    }
  };
  const parts: SearchIndex['parts'] = (b) => {
    if (chartAt(b)) return [{ text: chartText(b), element: () => chartElement(b), reveal: () => showChart(b) }];
    const out: ReturnType<NonNullable<SearchIndex['parts']>> = [];
    eachText(b, (text, r, c) =>
      out.push({
        text,
        element: () => refs.table.current?.querySelector(`td[data-cell="${r},${c}"]`) ?? null,
        reveal: () => {
          scrollTo.row(r);
          scrollTo.col(c);
        },
      }),
    );
    return out;
  };
  return {
    units: units.length + charts.length,
    text: (b) => {
      if (chartAt(b)) return chartText(b);
      let out = '';
      eachText(b, (t) => (out += `${t}\n`));
      return out;
    },
    element: (b) => (chartAt(b) ? chartElement(b) : (refs.table.current?.querySelector(`tbody[data-block="${b}"]`) ?? null)),
    reveal: (b) => (chartAt(b) ? showChart(b) : scrollTo.row(layout.rows[units[b]![0]]!)),
    parts: byCell ? parts : undefined,
  };
}

export function useSheetSearch({ sheet, cellView, layout, win, refs, onInfo }: { sheet: Sheet; cellView: CellScene['cellView']; layout: Layout; win: GridWindow; refs: GridRefs; onInfo: RendererProps['onInfo'] }): void {
  const { rowsVirtual, colsVirtual, blocks, scrollTo } = win;
  useEffect(() => {
    if (!rowsVirtual && !colsVirtual) {
      onInfo?.({ searchIndex: undefined });
      return;
    }
    const units: Source['units'] = rowsVirtual ? blocks : [[0, layout.rows.length]];
    onInfo?.({ searchIndex: sheetSearchIndex({ sheet, cellView, layout, units, byCell: colsVirtual, refs, scrollTo }) });
    return () => onInfo?.({ searchIndex: undefined });
  }, [rowsVirtual, colsVirtual, blocks, layout, sheet, cellView, refs, scrollTo, onInfo]);
}
