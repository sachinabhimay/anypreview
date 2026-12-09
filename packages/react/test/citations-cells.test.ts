import { describe, expect, it } from 'vitest';
import type { DefinedName } from '@anypreview/core';
import { clipToGrid, resolveCells } from '../src/citations/cells';
import { findShape, resolveSlide, shapeCorners } from '../src/citations/slides';
import { cellCitation, cellShapes, citationsInRows, sheetOfPage } from '../src/citations/cell-look';
import { resolveCitations } from '../src/citations/resolve';
import { fromW3C, toW3C } from '../src/citations/adapters';
import { cellsToFragment, fragmentToCells } from '../src/citations/adapters/csv-fragment';
import type { CitationCells, CitationSheetGrid, CitationSlides } from '../src/citations/hosts';
import type { CellsTarget, CitationCellRange } from '../src/citations/types';

const range = (r1: number, c1: number, r2 = r1, c2 = c1): CitationCellRange => ({ r1, c1, r2, c2 });

/**
 * A workbook: "Data" (30 rows, 10 columns, B3:C4 merged), "Secret" (hidden), "Q1 data" (still to
 * be read), and an empty "Blank" sheet. Names: Totals (workbook), Here (scoped to Data), Spread
 * (two areas), Rate (a constant).
 */
function workbook(opts: { anySheetName?: boolean } = {}) {
  const grids: Record<number, CitationSheetGrid> = {
    0: { rows: 30, cols: 10, merges: [range(2, 1, 3, 2)] },
    1: { rows: 5, cols: 5, merges: [] },
    2: { rows: 40, cols: 6, merges: [range(9, 0, 9, 3)] },
    3: { rows: 0, cols: 0, merges: [] },
  };
  const loads: number[] = [];
  const name = (n: string, areas: DefinedName['areas'], scope?: number): DefinedName => ({ name: n, formula: '', hidden: false, areas, ...(scope !== undefined ? { scope } : {}) });
  const host: CitationCells = {
    sheets: [{ name: 'Data' }, { name: 'Secret', hidden: true }, { name: 'Q1 data' }, { name: 'Blank' }],
    names: [
      name('Totals', [{ sheet: 0, range: range(1, 1, 4, 1) }]),
      name('Here', [{ sheet: 0, range: range(1, 7) }], 0),
      name('Here', [{ sheet: 2, range: range(0, 0) }], 2),
      name('Spread', [
        { sheet: 2, range: range(0, 0) },
        { sheet: 2, range: range(9, 1) },
      ]),
      name('Rate', []),
      // On every sheet (C3D): the hidden one is left out, Blank has no cells, Q1 data's two ranges stay together.
      name('Across', [
        { sheet: 2, range: range(0, 0) },
        { sheet: 1, range: range(0, 0) },
        { sheet: 0, range: range(4, 4) },
        { sheet: 3, range: range(0, 0) },
        { sheet: 2, range: range(9, 1) },
      ]),
      name('Nowhere', [
        { sheet: 3, range: range(0, 0) },
        { sheet: 0, range: range(99, 0) },
      ]),
    ],
    ...opts,
    sheet: (i) => {
      if (i !== 2) return grids[i];
      loads.push(i);
      // Read on demand, like a tab shown for the first time.
      return Promise.resolve(grids[i]);
    },
    paint: () => {},
    show: () => {},
    rect: () => undefined,
  };
  return { host, loads };
}

const cells = (sheet: string | number, r: string): CellsTarget => ({ type: 'cells', sheet, range: r });
const resolve = (t: CellsTarget, host = workbook().host) => resolveCells('c', t, host);

describe('cell citations: A1 references', () => {
  it('reads a cell, a range and a reversed range', async () => {
    expect(await resolve(cells('Data', 'E5'))).toMatchObject({ id: 'c', status: 'found', page: 1, pageEnd: 1, cells: [range(4, 4)] });
    expect((await resolve(cells('Data', 'D6:F9'))).cells).toEqual([range(5, 3, 8, 5)]);
    expect((await resolve(cells('Data', 'F9:D6'))).cells).toEqual([range(5, 3, 8, 5)]);
    expect((await resolve(cells('Data', '$D$6:$F$9'))).cells).toEqual([range(5, 3, 8, 5)]);
  });

  it('reads whole columns and rows, clipped to the used range', async () => {
    // C:D touches the merged B3:C4, so it takes in column B.
    expect((await resolve(cells('Data', 'C:D'))).cells).toEqual([range(0, 1, 29, 3)]);
    expect((await resolve(cells('Data', 'E:F'))).cells).toEqual([range(0, 4, 29, 5)]);
    expect((await resolve(cells('Data', '3:5'))).cells).toEqual([range(2, 0, 4, 9)]);
    // Partly outside: clipped.
    expect((await resolve(cells('Data', 'H28:Z99'))).cells).toEqual([range(27, 7, 29, 9)]);
  });

  it('reads several areas', async () => {
    expect((await resolve(cells('Data', 'A1,E5:F6'))).cells).toEqual([range(0, 0), range(4, 4, 5, 5)]);
  });

  it('widens a range to the merged areas it touches', async () => {
    // B3:C4 is merged: C4 alone, and A4:B4, both cover it.
    expect((await resolve(cells('Data', 'C4'))).cells).toEqual([range(2, 1, 3, 2)]);
    expect((await resolve(cells('Data', 'A4:B4'))).cells).toEqual([range(2, 0, 3, 2)]);
    expect((await resolve(cells('Data', 'E5'))).cells).toEqual([range(4, 4)]);
  });

  it('numbers sheets by the tabs shown (hidden sheets are not counted)', async () => {
    expect(await resolve(cells(1, 'A1'))).toMatchObject({ status: 'found', page: 1 });
    // Sheet 2 is "Q1 data": "Secret" is hidden.
    expect(await resolve(cells(2, 'A1'))).toMatchObject({ status: 'found', page: 2 });
    expect(await resolve(cells('q1 DATA', 'A1'))).toMatchObject({ status: 'found', page: 2 });
  });

  it('lets a sheet prefix in the range win over the citation’s sheet', async () => {
    expect(await resolve(cells('Data', "'Q1 data'!A10"))).toMatchObject({ id: 'c', status: 'found', page: 2, pageEnd: 2, cells: [range(9, 0, 9, 3)] });
  });

  it('reads a sheet that is still to be read, after reading it', async () => {
    const { host, loads } = workbook();
    expect(await resolve(cells('Q1 data', 'B2'), host)).toMatchObject({ status: 'found', page: 2 });
    expect(loads).toEqual([2]);
  });
});

describe('cell citations: defined names', () => {
  it('reads workbook names', async () => {
    // B2:B5, widened to the merged B3:C4 it touches.
    expect(await resolve(cells('Q1 data', 'Totals'))).toMatchObject({ id: 'c', status: 'found', page: 1, pageEnd: 1, cells: [range(1, 1, 4, 2)] });
  });
  it('prefers the name scoped to the cited sheet', async () => {
    expect((await resolve(cells('Data', 'Here'))).cells).toEqual([range(1, 7)]);
    expect(await resolve(cells('Q1 data', 'Here'))).toMatchObject({ page: 2, cells: [range(0, 0)] });
    expect(await resolve(cells('Data', "'Q1 data'!Here"))).toMatchObject({ page: 2, cells: [range(0, 0)] });
  });
  it('reads names with several areas', async () => {
    expect((await resolve(cells(1, 'Spread'))).cells).toEqual([range(0, 0), range(9, 0, 9, 3)]);
  });
  it('reads a name over several sheets: one part a sheet, in workbook order (C3D)', async () => {
    const r = await resolve(cells('Q1 data', 'Across'));
    expect(r).toEqual({
      id: 'c',
      status: 'found',
      page: 1,
      pageEnd: 2,
      cells: [range(4, 4)],
      top: expect.any(Number),
      sheets: [
        { page: 1, name: 'Data', cells: [range(4, 4)] },
        { page: 2, name: 'Q1 data', cells: [range(0, 0), range(9, 0, 9, 3)] },
      ],
    });
    // Its parts are all outside their sheets' used ranges.
    expect(await resolve(cells(1, 'Nowhere'))).toMatchObject({ status: 'not-found', reason: 'out-of-range' });
    // One sheet's names have no parts.
    expect(await resolve(cells(1, 'Totals'))).not.toHaveProperty('sheets');
  });
});

describe('cell citations: what can’t be shown (§6)', () => {
  it('an unknown or hidden sheet, or an unknown name', async () => {
    expect(await resolve(cells('Nope', 'A1'))).toEqual({ id: 'c', status: 'not-found', reason: 'no-match' });
    expect(await resolve(cells('Secret', 'A1'))).toEqual({ id: 'c', status: 'not-found', reason: 'no-match' });
    expect(await resolve(cells('Data', 'Nope!A1'))).toEqual({ id: 'c', status: 'not-found', reason: 'no-match' });
    expect(await resolve(cells('Data', 'NoSuchName'))).toEqual({ id: 'c', status: 'not-found', reason: 'no-match' });
  });
  it('a sheet number out of range', async () => {
    for (const n of [0, 4, 1.5, -1, NaN]) expect(await resolve(cells(n, 'A1'))).toEqual({ id: 'c', status: 'not-found', reason: 'out-of-range' });
  });
  it('cells outside the used range, and an empty sheet', async () => {
    expect(await resolve(cells('Data', 'Z99'))).toEqual({ id: 'c', status: 'not-found', reason: 'out-of-range', page: 1 });
    expect(await resolve(cells('Blank', 'A1'))).toEqual({ id: 'c', status: 'not-found', reason: 'out-of-range', page: 3 });
  });
  it('an empty workbook', async () => {
    const host = { ...workbook().host, sheets: [] };
    expect(await resolve(cells(1, 'A1'), host)).toEqual({ id: 'c', status: 'not-found', reason: 'out-of-range' });
  });
  it('a range that is not a reference', async () => {
    for (const r of ['', 'A1:', 'A0', 'XFE1', 'A1:B', '1:A', 'A1048577', 'Rate', "'Data!A1", 'Sheet1:Sheet3!A1'])
      expect((await resolve(cells('Data', r))).status, r).toBe('not-found');
    expect(await resolve(cells('Data', 'Rate'))).toMatchObject({ reason: 'invalid' });
    expect(await resolve({ type: 'cells', sheet: 'Data', range: 5 as unknown as string })).toMatchObject({ reason: 'invalid' });
  });
  it('documents without sheets', async () => {
    expect(await resolveCells('c', cells(1, 'A1'), undefined)).toEqual({ id: 'c', status: 'unsupported', reason: 'target' });
  });
});

describe('cell citations: CSV (one sheet, any name)', () => {
  const csv = (): CitationCells => ({ sheets: [{ name: '' }], anySheetName: true, sheet: () => ({ rows: 4, cols: 3, merges: [] }), paint: () => {}, show: () => {}, rect: () => undefined });
  it('takes any sheet name and prefix', async () => {
    expect(await resolve(cells('data.csv', 'B2:C3'), csv())).toMatchObject({ id: 'c', status: 'found', page: 1, pageEnd: 1, cells: [range(1, 1, 2, 2)] });
    expect(await resolve(cells(1, "'whatever'!A1"), csv())).toMatchObject({ status: 'found', cells: [range(0, 0)] });
    expect(await resolve(cells(2, 'A1'), csv())).toMatchObject({ status: 'not-found', reason: 'out-of-range' });
  });
});

describe('clipToGrid', () => {
  it('keeps the part inside', () => {
    expect(clipToGrid(range(0, 0, 99, 99), { rows: 3, cols: 2 })).toEqual(range(0, 0, 2, 1));
    expect(clipToGrid(range(5, 0), { rows: 3, cols: 2 })).toBeUndefined();
  });
});

describe('through resolveCitations', () => {
  it('resolves cells and slides with the hosts, and as unsupported without them', async () => {
    const list = [
      { id: 'a', target: cells('Data', 'B2') },
      { id: 'b', target: { type: 'slide' as const, slide: 1 } },
    ];
    const res = await resolveCitations(list, undefined, { pageCount: 3, cells: workbook().host, slides: deck() });
    expect(res.map((r) => r.status)).toEqual(['found', 'found']);
    const none = await resolveCitations(list, undefined, { pageCount: 3 });
    expect(none.map((r) => [r.status, r.reason])).toEqual([
      ['unsupported', 'target'],
      ['unsupported', 'target'],
    ]);
  });
});

// ---------- slides ----------

/** A 1000 × 500 px deck: slide 1 has a title, a group with two members, and a rotated arrow. */
function deck(): CitationSlides {
  return {
    count: 2,
    width: 1000,
    height: 500,
    shapes: (i) =>
      i === 0
        ? [
            { id: '2', name: 'Title 1', x: 100, y: 50, w: 800, h: 100, rotation: 0, depth: 0 },
            { id: '5', name: 'Group 4', x: 100, y: 200, w: 400, h: 200, rotation: 0, depth: 0 },
            { id: '6', name: 'Box A', x: 100, y: 200, w: 100, h: 100, rotation: 0, depth: 1 },
            { id: '7', name: 'Box B', x: 300, y: 300, w: 200, h: 100, rotation: 0, depth: 1 },
            { id: '9', name: 'Arrow', x: 600, y: 200, w: 200, h: 100, rotation: 90, depth: 0 },
          ]
        : [],
  };
}

describe('slide citations', () => {
  it('a whole slide', () => {
    expect(resolveSlide('s', { type: 'slide', slide: 2 }, deck())).toEqual({ id: 's', status: 'found', page: 2, pageEnd: 2 });
  });
  it('a shape by name, id or place', () => {
    const title = resolveSlide('s', { type: 'slide', slide: 1, shape: 'title 1' }, deck());
    expect(title).toEqual({ id: 's', status: 'found', page: 1, pageEnd: 1, region: [0.1, 0.1, 0.9, 0.1, 0.9, 0.3, 0.1, 0.3] });
    expect(resolveSlide('s', { type: 'slide', slide: 1, shape: '7' }, deck()).region).toEqual([0.3, 0.6, 0.5, 0.6, 0.5, 0.8, 0.3, 0.8]);
    expect(resolveSlide('s', { type: 'slide', slide: 1, shape: '#7' }, deck()).region).toEqual([0.3, 0.6, 0.5, 0.6, 0.5, 0.8, 0.3, 0.8]);
    // Places count the slide's own top-level shapes: 2 is the arrow, not a group member.
    expect(findShape(deck().shapes(0)!, 2)?.name).toBe('Arrow');
    expect(findShape(deck().shapes(0)!, 1)?.name).toBe('Group 4');
  });
  it('turns a rotated shape about its centre', () => {
    // 200 × 100 at (600, 200), turned 90°: 100 wide and 200 tall around (700, 250).
    const pts = shapeCorners(deck().shapes(0)![4]!, 1000, 500);
    const xs = pts.filter((_, i) => i % 2 === 0);
    const ys = pts.filter((_, i) => i % 2 === 1);
    expect(Math.min(...xs)).toBeCloseTo(0.65, 6);
    expect(Math.max(...xs)).toBeCloseTo(0.75, 6);
    expect(Math.min(...ys)).toBeCloseTo(0.3, 6);
    expect(Math.max(...ys)).toBeCloseTo(0.7, 6);
  });
  it('reports what can’t be shown', () => {
    expect(resolveSlide('s', { type: 'slide', slide: 3 }, deck())).toEqual({ id: 's', status: 'not-found', reason: 'out-of-range' });
    expect(resolveSlide('s', { type: 'slide', slide: 0 }, deck())).toMatchObject({ status: 'not-found', reason: 'out-of-range' });
    expect(resolveSlide('s', { type: 'slide', slide: 1, shape: 'Nope' }, deck())).toEqual({ id: 's', status: 'not-found', reason: 'no-match', page: 1 });
    expect(resolveSlide('s', { type: 'slide', slide: 1, shape: 3 }, deck())).toEqual({ id: 's', status: 'not-found', reason: 'out-of-range', page: 1 });
    expect(resolveSlide('s', { type: 'slide', slide: 1 }, undefined)).toEqual({ id: 's', status: 'unsupported', reason: 'target' });
  });
});

// ---------- drawing ----------

describe('cell shapes from results', () => {
  const sheets = [{ name: 'A' }, { name: 'B', hidden: true }, { name: 'C' }];
  it('maps pages to sheets (hidden ones are not pages) and keeps only shown citations', () => {
    expect(sheetOfPage(sheets, 2)).toBe(2);
    expect(sheetOfPage(sheets, 3)).toBeUndefined();
    const results = [
      { id: 'x', status: 'found' as const, page: 2, cells: [range(0, 0)] },
      { id: 'y', status: 'not-found' as const, page: 1, cells: [range(0, 0)] },
      { id: 'z', status: 'found' as const, page: 1 },
    ];
    const shapes = cellShapes([], sheets, results, 'x');
    expect(shapes).toEqual([{ id: 'x', sheet: 2, ranges: [range(0, 0)], active: true }]);
    // The same drawing: the same array, so the grid does not draw again.
    expect(cellShapes(shapes, sheets, results, 'x')).toBe(shapes);
    expect(cellShapes(shapes, sheets, results, undefined)).not.toBe(shapes);
  });
  it('draws each sheet’s part of a name over several sheets (C3D)', () => {
    const r = { id: 'n', status: 'found' as const, page: 1, pageEnd: 2, cells: [range(0, 0)], sheets: [{ page: 1, name: 'A', cells: [range(0, 0)] }, { page: 2, name: 'C', cells: [range(1, 1), range(2, 2)] }] };
    expect(cellShapes([], sheets, [r], undefined)).toEqual([
      { id: 'n', sheet: 0, ranges: [range(0, 0)], active: false },
      { id: 'n', sheet: 2, ranges: [range(1, 1), range(2, 2)], active: false },
    ]);
  });
});

describe('cell look', () => {
  const shapes = [
    { id: 'a', sheet: 0, ranges: [range(1, 1, 2, 2)], active: false },
    { id: 'b b', sheet: 0, ranges: [range(2, 2)], active: true },
    { id: 'c', sheet: 1, ranges: [range(1, 1)], active: false },
  ];
  it('finds the ranges crossing a row on a sheet', () => {
    expect(citationsInRows(shapes, 0, 1).map((c) => c.id)).toEqual(['a']);
    expect(citationsInRows(shapes, 0, 2).map((c) => c.id)).toEqual(['a', 'b b']);
    expect(citationsInRows(shapes, 0, 3)).toEqual([]);
  });
  it('draws the range’s outer edges only, and both citations on a shared cell', () => {
    const row1 = citationsInRows(shapes, 0, 1);
    const topLeft = cellCitation(row1, range(1, 1))!;
    expect(topLeft.ids).toBe('a');
    expect(topLeft.active).toBe(false);
    expect(topLeft.boxShadow).toContain('inset 0 2px 0 0'); // top
    expect(topLeft.boxShadow).toContain('inset 2px 0 0 0'); // left
    expect(topLeft.boxShadow).not.toContain('inset 0 -2px'); // no bottom
    const shared = cellCitation(citationsInRows(shapes, 0, 2), range(2, 2))!;
    expect(shared.ids).toBe('a b%20b');
    expect(shared.active).toBe(true);
    expect(shared.className).toBe('dp-citation-cell dp-citation-cell--active');
    expect(cellCitation(row1, range(1, 5))).toBeUndefined();
  });
  it('puts an edge on the first drawn row when the range starts on hidden rows, and mirrors right-to-left', () => {
    const cites = citationsInRows([{ id: 'a', sheet: 0, ranges: [range(0, 0, 5, 0)], active: false }], 0, 3);
    const hiddenRow = (r: number) => r < 3;
    expect(cellCitation(cites, range(3, 0), { hiddenRow })!.boxShadow).toContain('inset 0 2px 0 0');
    expect(cellCitation(cites, range(3, 0))!.boxShadow).not.toContain('inset 0 2px 0 0');
    expect(cellCitation(cites, range(3, 0), { rtl: true })!.boxShadow).toContain('inset -2px 0 0 0');
  });
});

// ---------- W3C ----------

describe('W3C: cells as RFC 7111 fragments', () => {
  it('maps cells on the first sheet both ways', () => {
    expect(toW3C(cells(1, 'B2:D9'))).toEqual({ type: 'FragmentSelector', conformsTo: 'http://tools.ietf.org/rfc/rfc7111', value: 'cell=2,2-9,4' });
    expect(cellsToFragment(cells(1, 'A1,C3'))).toBe('cell=1,1;3,3');
    expect(cellsToFragment(cells(1, 'C:E'))).toBe('col=3-5');
    expect(cellsToFragment(cells(1, '3:3'))).toBe('row=3');
    expect(fromW3C({ type: 'FragmentSelector', conformsTo: 'http://tools.ietf.org/rfc/rfc7111', value: 'cell=2,2-9,4' })).toEqual(cells(1, 'B2:D9'));
    expect(fromW3C({ type: 'FragmentSelector', value: '#row=5-*' })).toEqual(cells(1, '5:1048576'));
    expect(fragmentToCells('col=2;4-5')).toEqual(cells(1, 'B:B,D:E'));
    expect(fragmentToCells('cell=4,1;x,1;10-5')).toEqual(cells(1, 'A4'));
  });
  it('has no selector for other sheets, names, mixed areas or slides', () => {
    for (const t of [cells('Data', 'A1'), cells(2, 'A1'), cells(1, 'Totals'), cells(1, 'A1,C:C'), cells(1, 'Data!A1')]) expect(toW3C(t)).toBeUndefined();
    expect(toW3C({ type: 'slide', slide: 2, shape: 'Title 1' })).toBeUndefined();
    expect(fragmentToCells('cell=x')).toBeUndefined();
    expect(fragmentToCells('rows=1')).toBeUndefined();
  });
});

describe('document order of cells (C5B ordering)', () => {
  it('orders cell citations on a sheet by their top-left cell, row first', async () => {
    const { documentOrder } = await import('../src/citations/order');
    const host = workbook().host;
    const list = [
      { id: 'low', target: cells('Data', 'A9') },
      { id: 'right', target: cells('Data', 'D2') },
      { id: 'left', target: cells('Data', 'B2') },
      { id: 'multi', target: cells('Data', 'E8,A1') },
    ];
    const res = await resolveCitations(list, undefined, { pageCount: 2, cells: host });
    expect(documentOrder(res)).toEqual(['multi', 'left', 'right', 'low']);
  });
});
