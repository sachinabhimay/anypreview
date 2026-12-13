import { describe, expect, it } from 'vitest';
import type { CellRange, Workbook } from '@anypreview/core';
import { emptySheet } from '../../core/src/xlsx/sheet';
import { gridGeometry } from '../src/renderers/xlsx/geometry';
import { internalLink, nameOfRange, namesFor } from '../src/renderers/xlsx/go-to';
import { columnsWindow, computeLayout, HEADER_HEIGHT, rowBlocks } from '../src/renderers/xlsx/layout';
import { step, type Terrain } from '../src/renderers/xlsx/selection';

const font = { name: 'Calibri', size: 11, bold: false, italic: false, underline: 'none' as const, strike: false };
const blank = () => emptySheet('S', 'visible', font);

describe('moving around the grid', () => {
  // Filled: A1, B1, C1 and E1; A3. Row 2 (index 1) is hidden; B4:C5 is merged.
  const filled = new Set(['0,0', '0,1', '0,2', '0,4', '2,0']);
  const merges: CellRange[] = [{ r1: 3, c1: 1, r2: 4, c2: 2 }];
  const terrain: Terrain = {
    layout: { rows: [0, 2, 3, 4, 5], cols: [0, 1, 2, 3, 4, 5] },
    mergeAt: (r, c) => merges.find((m) => r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2),
    filled: (r, c) => filled.has(`${r},${c}`),
  };
  const go = (row: number, col: number, dr: number, dc: number, toEdge = false) => Object.values(step(terrain, { row, col }, dr, dc, toEdge));

  it('steps over hidden rows and stops at the edges', () => {
    expect(go(0, 0, 1, 0)).toEqual([2, 0]);
    expect(go(0, 0, -1, 0)).toEqual([0, 0]);
    expect(go(5, 5, 0, 1)).toEqual([5, 5]);
  });

  it('leaves a merged block by its far edge', () => {
    expect(go(3, 1, 1, 0)).toEqual([5, 1]);
    expect(go(3, 1, 0, 1)).toEqual([3, 3]);
    expect(go(4, 2, 0, -1)).toEqual([4, 0]);
  });

  it('Ctrl+Arrow goes to the end of a filled run, then the next filled cell, then the edge', () => {
    expect(go(0, 0, 0, 1, true)).toEqual([0, 2]);
    expect(go(0, 2, 0, 1, true)).toEqual([0, 4]);
    expect(go(0, 4, 0, 1, true)).toEqual([0, 5]);
    expect(go(0, 4, 0, -1, true)).toEqual([0, 2]);
    expect(go(5, 0, -1, 0, true)).toEqual([2, 0]);
  });
});

describe('grid geometry', () => {
  it("uses the viewer's sizes over the file's, and places frozen rows and columns", () => {
    const sheet = blank();
    Object.assign(sheet, { defaultColWidth: 60, defaultRowHeight: 20, frozenRows: 2, frozenCols: 2 });
    sheet.cols.set(0, { width: 100 });
    sheet.rows.set(0, { hidden: true });
    const layout = computeLayout(sheet);
    const g = gridGeometry(sheet, layout, { cols: { 1: 30 }, rows: { 1: 50 } });
    expect([g.colWidth(0), g.colWidth(1), g.colWidth(2)]).toEqual([100, 30, 60]);
    expect(Array.from(g.colLefts.subarray(0, 4))).toEqual([0, 100, 130, 190]);
    expect(Array.from(g.rowTops.subarray(0, 3))).toEqual([HEADER_HEIGHT, HEADER_HEIGHT + 50, HEADER_HEIGHT + 70]);
    // Row 0 is hidden, so only row 1 is frozen on screen.
    expect([...g.stickyTop]).toEqual([[1, HEADER_HEIGHT]]);
    expect([...g.stickyLeft]).toEqual([
      [0, g.rowHeaderWidth],
      [1, g.rowHeaderWidth + 100],
    ]);
    expect([g.frozenCols, g.lastFrozenRow, g.lastFrozenCol]).toEqual([2, 1, 1]);
    expect(g.totalWidth).toBe(g.rowHeaderWidth + g.colLefts[layout.cols.length]!);
  });
});

describe('windowing', () => {
  it('never splits a merge between row blocks, and keeps the frozen rows in the first', () => {
    const sheet = blank();
    sheet.rowCount = 490;
    sheet.merges.push({ r1: 298, c1: 0, r2: 304, c2: 0 });
    expect(rowBlocks(computeLayout(sheet), 130)).toEqual([
      [0, 130],
      [130, 230],
      [230, 330],
      [330, 430],
      [430, 500],
    ]);
    expect(rowBlocks(computeLayout(sheet), 0).slice(0, 4)).toEqual([
      [0, 100],
      [100, 200],
      [200, 305],
      [305, 405],
    ]);
  });

  it('widens the column window to whole chunks and whole merges', () => {
    const lefts = Array.from({ length: 101 }, (_, i) => i * 10);
    expect(columnsWindow(lefts, 0, [], 0, 100)).toEqual([0, 16]);
    expect(columnsWindow(lefts, 2, [], 400, 500)).toEqual([34, 66]);
    expect(columnsWindow(lefts, 2, [[30, 36], [64, 70]], 400, 500)).toEqual([30, 71]);
    // Past either end.
    expect(columnsWindow(lefts, 0, [], -500, -100)).toEqual([0, 16]);
    expect(columnsWindow(lefts, 0, [], 5000, 6000)).toEqual([96, 100]);
  });
});

describe('name box', () => {
  const area = (sheet: number, r1: number, c1: number, r2 = r1, c2 = c1) => ({ sheet, range: { r1, c1, r2, c2 } });
  const name = (n: string, areas: ReturnType<typeof area>[], extra = {}) => ({ name: n, hidden: false, areas, ...extra }) as unknown as Workbook['definedNames'][number];
  const names = [name('Total', [area(0, 1, 1)]), name('Data', [area(0, 0, 0, 5, 5)]), name('Local', [area(0, 1, 1)], { scope: 0 }), name('Hidden', [area(0, 3, 3)], { hidden: true }), name('Other', [area(1, 0, 0)], { scope: 1 })];

  it('lists what can be gone to from a sheet', () => {
    expect(namesFor(names, 0)).toEqual(['Data', 'Local', 'Total']);
    expect(namesFor(names, 1)).toEqual(['Data', 'Other', 'Total']);
  });

  it("names a range, the sheet's own name first", () => {
    expect(nameOfRange(names, 0, { r1: 1, c1: 1, r2: 1, c2: 1 })).toBe('Local');
    expect(nameOfRange(names, 0, { r1: 0, c1: 0, r2: 5, c2: 5 })).toBe('Data');
    expect(nameOfRange(names, 0, { r1: 3, c1: 3, r2: 3, c2: 3 })).toBeUndefined();
  });

  it('reads links inside the workbook', () => {
    expect(internalLink('#Sheet2!$B$4')).toEqual({ sheet: 'Sheet2', cell: 'B4' });
    expect(internalLink("#'My sheet'!A1")).toEqual({ sheet: 'My sheet', cell: 'A1' });
    expect(internalLink("#'Bob''s data'!$B$4")).toEqual({ sheet: "Bob's data", cell: 'B4' });
    expect(internalLink("#'A!B'!C3")).toEqual({ sheet: 'A!B', cell: 'C3' });
    expect(internalLink('https://example.com')).toBeUndefined();
  });
});
