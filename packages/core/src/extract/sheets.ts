/**
 * Search text from parsed document models, mirroring what each renderer of `@anypreview/react`
 * draws (see `SearchText`). Keep these in step with the renderers: the Playwright test
 * `tests/visual/extract-text.spec.ts` compares them with the DOM for every demo sample.
 * One module per format, so a renderer that reuses one (long decks use `slideText`) loads only it.
 */
import { chartText } from '../chart/text';
import type { Sheet, SheetDrawing, Workbook } from '../xlsx/types';

// ---------- Excel, OpenDocument spreadsheets (renderers/xlsx) ----------

/**
 * One sheet's text as the grid shows it: every cell's shown text, row by row, left to right, each
 * on its own line. Hidden rows and columns, and cells covered by a merge, are left out; a merged
 * area shows the text of its first visible cell. Numbers too wide for their column are drawn
 * shortened ("1.2E+07", "####"); the text has the full value.
 */
export function sheetText(sheet: Sheet): string {
  const store = sheet.cells;
  const rowHidden = (r: number) => !!sheet.rows.get(r)?.hidden;
  const colHidden = (c: number) => !!sheet.cols.get(c)?.hidden;

  // Merges: the first visible cell of each range is its anchor; the other cells are covered.
  const covered = new Set<string>();
  for (const m of sheet.merges) {
    let anchor: string | undefined;
    for (let r = m.r1; r <= m.r2; r++) {
      if (rowHidden(r)) continue;
      for (let c = m.c1; c <= m.c2; c++) {
        if (colHidden(c)) continue;
        const key = `${r},${c}`;
        if (anchor === undefined) anchor = key;
        else covered.add(key);
      }
    }
  }

  const lines: string[] = [];
  for (let ri = 0; ri < store.rows.length; ri++) {
    const r = store.rows[ri]!;
    if (rowHidden(r)) continue;
    const cf = sheet.conditional.get(r);
    for (let i = store.rowStart[ri]!; i < store.rowStart[ri + 1]!; i++) {
      const c = store.cols[i]!;
      if (colHidden(c) || covered.has(`${r},${c}`)) continue;
      const rule = cf?.get(c);
      if (rule?.showValue === false) continue;
      const text = rule?.text ?? store.text[i];
      if (text) lines.push(text);
    }
  }
  return lines.join('\n');
}

/** A drawing the grid can place: anchored to cells (two corners, or a corner and a size), or at a position with a size. */
const placed = (d: SheetDrawing) => !!((d.from && (d.to || d.size)) || (d.pos && d.size));

/**
 * The searchable text of a sheet's charts (C0G): each chart the sheet draws, in file order, with
 * its place in `sheet.drawings` and its title, axis titles and data labels (`chartText`). Charts
 * are drawn after the grid, so their text comes after the cells. A chart sheet draws its first chart.
 */
export function sheetCharts(sheet: Sheet): Array<{ drawing: number; lines: string[] }> {
  const out: Array<{ drawing: number; lines: string[] }> = [];
  for (const [i, d] of sheet.drawings.entries()) {
    if (d.kind !== 'chart') continue;
    if (sheet.isChartSheet) return d.chart ? [{ drawing: i, lines: chartText(d.chart) }] : [];
    if (d.chart && placed(d)) out.push({ drawing: i, lines: chartText(d.chart) });
  }
  return out;
}

/** The sheets the workbook shows as tabs (hidden ones are left out), with their workbook index: cells, then charts. */
export function workbookTexts(wb: Workbook): Array<{ index: number; name: string; text: string }> {
  const out: Array<{ index: number; name: string; text: string }> = [];
  wb.sheets.forEach((sheet, index) => {
    if (sheet.state !== 'visible') return;
    const cells = sheet.isChartSheet ? '' : sheetText(sheet);
    const charts = sheetCharts(sheet).flatMap((c) => c.lines);
    out.push({ index, name: sheet.name, text: [cells, ...charts].filter(Boolean).join('\n') });
  });
  return out;
}
