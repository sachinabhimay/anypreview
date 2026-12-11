import { describe, expect, it } from 'vitest';
import { parseDocx } from '@anypreview/core';
import { contentHeight, mergedPiece, mergedRowHeights, paginate, type Measurements, type MergedCell } from '../src/renderers/docx/paginate';
// @ts-expect-error -- plain JS module without types
import { buildSampleDocx } from '../../../apps/demo/scripts/docx-sample.mjs';

const doc = parseDocx(buildSampleDocx() as Uint8Array);

describe('Word pagination', () => {
  it('places every block once, in order, without overfilling a column', () => {
    const m: Measurements = { blocks: doc.sections.map((s) => s.blocks.map(() => 180)), rows: new Map(), cuts: new Map(), notes: new Map(), refs: new Map() };
    const pages = paginate(doc, m);
    // Tables split into row ranges and paragraphs into slices; each block counts once, where it starts.
    const placed = [...new Set(pages.flatMap((p) => p.regions.flatMap((r) => r.columns.flat())).map((it) => `${it.section}:${it.block}`))];
    // Breaks start a new page or column; they are not placed themselves.
    const expected = doc.sections.flatMap((s, si) => s.blocks.flatMap((b, bi) => (b.type === 'pageBreak' ? [] : [`${si}:${bi}`])));
    expect(placed).toEqual(expected);
    for (const p of pages) for (const r of p.regions) for (const h of r.heights) expect(h).toBeLessThanOrEqual(contentHeight(doc.sections[r.section]!) + 0.5);
    expect(pages.length).toBeGreaterThan(1);
  });
});

/** A one-section document of plain paragraphs on a page with 1000 px of room for text. */
function paragraphs(n: number, keepNext: number[] = []) {
  const para = (i: number) => ({ type: 'paragraph', inlines: [], style: { widowControl: false }, keepNext: keepNext.includes(i) });
  const page = { width: 800, height: 1200, marginTop: 100, marginBottom: 100, marginLeft: 100, marginRight: 100, columns: 1, columnGap: 0 };
  return { sections: [{ page, startsNewPage: true, blocks: Array.from({ length: n }, (_, i) => para(i)) }] } as unknown as Parameters<typeof paginate>[0];
}
const measured = (heights: number[], extra: Partial<Measurements> = {}): Measurements => ({ blocks: [heights], rows: new Map(), cuts: new Map(), notes: new Map(), refs: new Map(), ...extra });
const startPage = (pages: ReturnType<typeof paginate>, block: number) => pages.findIndex((p) => p.regions.some((r) => r.columns.flat().some((it) => it.block === block)));

describe('Word pagination: floating pictures', () => {
  it('keeps a paragraph on the page with the picture hanging below it', () => {
    // Block 1 is 100 px tall at y 800; its picture reaches 300 px down, past the 1000 px of room.
    const doc = paragraphs(2);
    const pages = paginate(doc, measured([800, 100], { floats: new Map([['0:1', [[0, 300]]]]) }));
    expect(startPage(pages, 1)).toBe(1);
  });

  it('lets later paragraphs wrap beside the picture on the same page', () => {
    const doc = paragraphs(3);
    const pages = paginate(doc, measured([100, 100, 100], { floats: new Map([['0:1', [[0, 300]]]]) }));
    expect(pages).toHaveLength(1);
  });

  it('does not cut a paragraph through its picture', () => {
    // Block 1 (400 px, lines every 50 px) starts at y 700; its picture covers its first 350 px.
    const doc = paragraphs(2);
    const cuts = new Map([['0:1', [50, 100, 150, 200, 250, 300, 350]]]);
    const pages = paginate(doc, measured([700, 400], { cuts, floats: new Map([['0:1', [[0, 350]]]]) }));
    const first = pages[0]!.regions[0]!.columns[0]!.find((it) => it.block === 1);
    // Without the picture it would be cut at 300; with it, the first cut below the picture is out of room.
    expect(first).toBeUndefined();
    expect(startPage(pages, 1)).toBe(1);
  });

  it('keeps a heading with the next paragraph and its picture', () => {
    // Heading (keep with next) at y 700; the next paragraph is short but its picture is 300 px tall.
    const doc = paragraphs(3, [1]);
    const pages = paginate(doc, measured([700, 50, 60], { floats: new Map([['0:2', [[0, 300]]]]) }));
    expect(startPage(pages, 1)).toBe(1);
    expect(startPage(pages, 2)).toBe(1);
  });

  it('gives a paragraph continued on the next page the pictures it wrapped around', () => {
    // Block 1 has a 200 px picture; block 2 (600 px, lines every 50 px) wraps beside it and is cut at the page end.
    const doc = paragraphs(3);
    const wrap = { side: 'right' as const, top: 0, height: 150, width: 200 };
    const cuts = new Map([['0:2', Array.from({ length: 11 }, (_, k) => 50 * (k + 1))]]);
    const pages = paginate(doc, measured([600, 50, 600], { cuts, floats: new Map([['0:1', [[0, 200]]]]), wraps: new Map([['0:2', [wrap]]]) }));
    const items = pages.flatMap((p) => p.regions.flatMap((r) => r.columns.flat())).filter((it) => it.block === 2);
    expect(items).toHaveLength(2);
    expect(items[0]!.wraps).toBeUndefined();
    expect(items[1]!.wraps).toEqual([wrap]);
  });
});

/**
 * A paragraph `before` px tall, then a table of a header row and `rows` body rows 40 px tall (1000
 * px of room per page), its middle column merged over `span` rows from row `from`.
 */
function mergedTable({ before = 500, rows = 20, from = 5, span = 10, height = 800, pad = 10, header = true } = {}) {
  const cell = (rowSpan = 1) => ({ colSpan: 1, rowSpan, blocks: [], borders: {}, padding: { top: 0, right: 0, bottom: 0, left: 0 } });
  const tableRows = Array.from({ length: rows + 1 }, (_, r) => ({
    header: header && r === 0,
    cells: r === from ? [cell(), cell(span), cell()] : r > from && r < from + span ? [cell(), cell()] : [cell(), cell(), cell()],
  }));
  const base = paragraphs(1);
  base.sections[0]!.blocks.push({ type: 'table', rows: tableRows, columns: [100, 100, 100] } as never);
  // Content with a line every 20 px.
  const merge: MergedCell = { row: from, col: 1, span, height, pad, cuts: Array.from({ length: height / 20 - 1 }, (_, k) => 20 * (k + 1)) };
  const heights = mergedRowHeights(Array<number>(rows + 1).fill(40), [merge]);
  const m = measured([before, heights.reduce((a, b) => a + b, 0)], { rows: new Map([['0:1', heights]]), merges: new Map([['0:1', [merge]]]) });
  return { doc: base, m, merge, heights };
}
const tablePieces = (pages: ReturnType<typeof paginate>) => pages.flatMap((p) => p.regions.flatMap((r) => r.columns.flat())).filter((it) => it.block === 1);

describe('Word pagination: vertically merged cells', () => {
  it('lays rows out as Word does: a merged cell taller than its rows makes the last of them taller', () => {
    const merge: MergedCell = { row: 1, col: 0, span: 3, height: 200, pad: 10, cuts: [] };
    expect(mergedRowHeights([40, 40, 40, 40, 40], [merge])).toEqual([40, 40, 40, 130, 40]);
    // Content that fits changes nothing.
    expect(mergedRowHeights([40, 40, 40, 40, 40], [{ ...merge, height: 50 }])).toEqual([40, 40, 40, 40, 40]);
  });

  it('cuts the merged content between lines at the page edge and carries the rest to the next page', () => {
    const { doc, m } = mergedTable();
    const pages = paginate(doc, m);
    const [one, two] = tablePieces(pages);
    // Page 1: 500 px paragraph, header, rows 1-11 (980 px). The merge has rows 5-11 there: 280 px,
    // 270 px for content after padding, so it is cut at the last line at or above 270.
    expect(one!.rows).toEqual([0, 12]);
    expect(one!.cells).toEqual([{ row: 5, col: 1, from: 0, to: 260 }]);
    expect(one!.heights).toEqual(Array(12).fill(40));
    // Page 2: the header again, then rows 12-20. The merge's last row (14) holds the other 540 px.
    expect(two!.rows).toEqual([12, 21]);
    expect(two!.repeatHeader).toBe(true);
    expect(two!.cells).toEqual([{ row: 5, col: 1, from: 260 }]);
    expect(two!.heights).toEqual([40, 40, 40, 540 + 10 - 80, ...Array(6).fill(40)]);
    // Nothing overfills a page.
    for (const p of pages) for (const r of p.regions) for (const h of r.heights) expect(h).toBeLessThanOrEqual(1000.5);
  });

  it('pushes the rows after the merge down when its last row grows on the next page', () => {
    // Without a header row the next page starts with row 12; the merge's growth counts toward the page.
    const { doc, m } = mergedTable({ header: false, rows: 40, span: 10, height: 1000 });
    const pages = paginate(doc, m);
    const pieces = tablePieces(pages);
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    const [one, two] = pieces;
    expect(two!.cells![0]!.from).toBe(one!.cells![0]!.to);
    // Row 14 ends the merge on page 2 and holds the rest of its content; the rows after it move
    // down, and fewer of them fit on the page than at 40 px each.
    const grown = two!.heights![14 - two!.rows![0]]!;
    expect(grown).toBe(1000 - one!.cells![0]!.to! + 10 - 80);
    expect(sum(two!.heights!)).toBeLessThanOrEqual(1000);
    expect(two!.rows![1]).toBe(two!.rows![0] + 3 + Math.floor((1000 - 80 - grown) / 40));
    // Page 1 holds the paragraph and its rows within the page.
    expect(500 + sum(one!.heights!)).toBeLessThanOrEqual(1000);
  });

  it('carries a merge over three pages', () => {
    const { doc, m, merge } = mergedTable({ before: 0, rows: 60, from: 2, span: 55, height: 2000, header: false });
    const pieces = tablePieces(paginate(doc, m));
    expect(pieces.length).toBeGreaterThanOrEqual(3);
    const clips = pieces.flatMap((p) => p.cells ?? []);
    // Each piece takes on where the one before stopped, and the last shows the rest.
    for (let i = 1; i < clips.length; i++) expect(clips[i]!.from).toBe(clips[i - 1]!.to);
    expect(clips[0]!.from).toBe(0);
    expect(clips[clips.length - 1]!.to).toBeUndefined();
    for (const c of clips.slice(0, -1)) expect(merge.cuts).toContain(c.to);
  });

  it('never cuts where no line break is (a floating picture): all of it goes on', () => {
    const merge: MergedCell = { row: 0, col: 0, span: 4, height: 300, pad: 0, cuts: [] };
    const shown = new Map<MergedCell, number>();
    expect(mergedPiece([40, 40, 40, 180], [merge], 0, 2, shown).cells).toEqual([{ row: 0, col: 0, from: 0, to: 0 }]);
    const rest = mergedPiece([40, 40, 40, 180], [merge], 2, 4, shown);
    expect(rest.cells).toEqual([{ row: 0, col: 0, from: 0 }]);
    expect(rest.heights).toEqual([40, 260]);
  });

  it('draws a whole table with its rows as laid out and no clips', () => {
    const { doc, m, heights } = mergedTable({ before: 0, rows: 10, span: 3, height: 200 });
    const [only] = tablePieces(paginate(doc, m));
    expect(only!.heights).toEqual(heights);
    expect(only!.cells).toBeUndefined();
  });
});

/**
 * W1C: a paragraph `before` px tall, then a two-column table: a 40 px header row, row 1 whose left
 * cell holds `height` px of content (a line every 20 px) and whose right cell holds 20 px, then a
 * 40 px row. 1000 px of room per page.
 */
function tallRowTable({ before = 200, height = 1500, pad = 10, cantSplit = false, header = true } = {}) {
  const cell = () => ({ colSpan: 1, rowSpan: 1, blocks: [], borders: {}, padding: { top: 0, right: 0, bottom: 0, left: 0 } });
  const rows = [
    { header, cells: [cell(), cell()] },
    { header: false, cantSplit, cells: [cell(), cell()] },
    { header: false, cells: [cell(), cell()] },
  ];
  const base = paragraphs(1);
  base.sections[0]!.blocks.push({ type: 'table', rows, columns: [100, 100] } as never);
  const left: MergedCell = { row: 1, col: 0, span: 1, height, pad, cuts: Array.from({ length: height / 20 - 1 }, (_, k) => 20 * (k + 1)) };
  const right: MergedCell = { row: 1, col: 1, span: 1, height: 20, pad, cuts: [] };
  const own = [40, height + pad, 40];
  const m = measured([before, own.reduce((a, b) => a + b, 0)], { rows: new Map([['0:1', own]]), rowCells: new Map([['0:1', [left, right]]]) });
  return { doc: base, m };
}

describe('Word pagination: a row taller than a page (W1C)', () => {
  it('breaks the row between its lines and draws the rest on the next page', () => {
    const { doc, m } = tallRowTable();
    const pages = paginate(doc, m);
    const pieces = tablePieces(pages);
    // Page 1: the header fits after the paragraph, but the row needs a page of its own: page 2
    // starts with the header again (40 px) and 960 px of the row: 950 px of content, cut at 940.
    // Page 1: the paragraph (200 px), the header (40 px) and 760 px of the row, 750 of content: cut at 740.
    expect(pieces.map((p) => [p.rows, p.repeatHeader])).toEqual([
      [[0, 2], false],
      [[1, 3], true],
    ]);
    expect(startPage(pages, 1)).toBe(0);
    const cut = pieces.find((p) => p.cells?.some((c) => c.to !== undefined))!;
    expect(cut.cells).toEqual([
      { row: 1, col: 0, from: 0, to: 740 },
      { row: 1, col: 1, from: 0, to: undefined },
    ]);
    // The rest: 760 px of the left cell; the right cell, shown in full already, draws nothing.
    const rest = pieces[pieces.indexOf(cut) + 1]!;
    expect(rest.rows).toEqual([1, 3]);
    expect(rest.cells).toEqual([
      { row: 1, col: 0, from: 740 },
      { row: 1, col: 1, from: 20 },
    ]);
    expect(rest.heights).toEqual([40, 760 + 10, 40]);
    expect(pieces[0]!.heights).toEqual([40, 760]);
    for (const p of pages) for (const r of p.regions) for (const h of r.heights) expect(h).toBeLessThanOrEqual(1000.5);
  });

  it('carries a row over as many pages as it needs', () => {
    const { doc, m } = tallRowTable({ height: 3000, header: false });
    const pieces = tablePieces(paginate(doc, m));
    const left = pieces.flatMap((p) => p.cells ?? []).filter((c) => c.col === 0);
    // Each piece starts where the one before stopped, and the last one shows the rest.
    for (let i = 1; i < left.length; i++) expect(left[i]!.from).toBe(left[i - 1]!.to);
    expect(left.at(-1)!.to).toBeUndefined();
    expect(left.length).toBeGreaterThanOrEqual(4);
  });

  it('keeps a cantSplit row whole', () => {
    const { doc, m } = tallRowTable({ cantSplit: true });
    const pieces = tablePieces(paginate(doc, m));
    expect(pieces.some((p) => p.cells?.length)).toBe(false);
    expect(pieces.filter((p) => p.rows![0] <= 1 && 1 < p.rows![1])).toHaveLength(1);
  });
});
