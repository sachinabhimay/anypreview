import { describe, expect, it } from 'vitest';
import { parseDocx, parseRtf } from '@anypreview/core';
import { tablePiece } from '../src/renderers/docx/tableGrid';

type Piece = ReturnType<typeof tablePiece>;
const cell = (name: string, rowSpan = 1, colSpan = 1) => ({ colSpan, rowSpan, blocks: [], borders: {}, vAlign: 'top', padding: { top: 0, right: 0, bottom: 0, left: 0 }, name });
const table = (rows: Array<Array<ReturnType<typeof cell>>>, header = 0) =>
  ({ rows: rows.map((cells, i) => ({ header: i < header, cells })) }) as unknown as Parameters<typeof tablePiece>[0];
/** Each drawn row as "name@col/rowSpan", with "+" for a continued merge. */
const show = (piece: Piece) => piece.map((row) => row.map((d) => `${(d.cell as unknown as { name: string }).name}@${d.col}/${d.rowSpan}${d.continued ? '+' : ''}`).join(' '));

// | A | M | B |    M spans rows 0-3 in column 1.
// | C |   | D |
// | E |   | F |
// | G |   | H |
const merged = table([[cell('A'), cell('M', 4), cell('B')], [cell('C'), cell('D')], [cell('E'), cell('F')], [cell('G'), cell('H')]]);

describe('Word table pieces', () => {
  it('draws a whole table as laid out', () => {
    expect(show(tablePiece(merged, [0, 1, 2, 3]))).toEqual(['A@0/1 M@1/4 B@2/1', 'C@0/1 D@2/1', 'E@0/1 F@2/1', 'G@0/1 H@2/1']);
  });

  it('cuts a merge at the end of a page and continues it on the next, keeping the other cells in their columns', () => {
    expect(show(tablePiece(merged, [0, 1]))).toEqual(['A@0/1 M@1/2 B@2/1', 'C@0/1 D@2/1']);
    expect(show(tablePiece(merged, [2, 3]))).toEqual(['E@0/1 M@1/2+ F@2/1', 'G@0/1 H@2/1']);
    // A merge that ends on the page's first row.
    expect(show(tablePiece(merged, [3]))).toEqual(['G@0/1 M@1/1+ H@2/1']);
  });

  it('continues a merge below repeated header rows', () => {
    const t = table([[cell('H1'), cell('H2'), cell('H3')], ...merged.rows.map((r) => r.cells as unknown as Array<ReturnType<typeof cell>>)], 1);
    expect(show(tablePiece(t, [0, 3, 4]))).toEqual(['H1@0/1 H2@1/1 H3@2/1', 'E@0/1 M@1/2+ F@2/1', 'G@0/1 H@2/1']);
  });

  it('places cells after a merge spanning several columns', () => {
    // | A | W W | B |  W spans two columns and three rows.
    const t = table([[cell('A'), cell('W', 3, 2), cell('B')], [cell('C'), cell('D')], [cell('E'), cell('F')]]);
    expect(show(tablePiece(t, [1, 2]))).toEqual(['C@0/1 W@1/2+ D@3/1', 'E@0/1 F@3/1']);
  });

  it('continues a merge in the first column', () => {
    const t = table([[cell('M', 3), cell('A')], [cell('B')], [cell('C')]]);
    expect(show(tablePiece(t, [1, 2]))).toEqual(['M@0/2+ B@1/1', 'C@1/1']);
  });
});

describe('Word table pieces from parsed files', () => {
  const columnsOf = (piece: Piece) => piece.map((row) => row.map((d) => d.col));

  it('DOCX vMerge', async () => {
    // @ts-expect-error -- plain JS module without types
    const { buildMergedTableDocx } = await import('../../../apps/demo/scripts/docx-sample.mjs');
    const doc = parseDocx(buildMergedTableDocx({ rows: 4 }) as Uint8Array);
    const t = doc.sections[0]!.blocks.find((b) => b.type === 'table')!;
    if (t.type !== 'table') throw new Error('no table');
    expect(t.rows[1]!.cells[1]!.rowSpan).toBe(4);
    expect(columnsOf(tablePiece(t, [0, 3, 4]))).toEqual([[0, 1, 2], [0, 1, 2], [0, 2]]);
    expect(tablePiece(t, [0, 3, 4])[1]![1]!.continued).toBe(true);
  });

  it('RTF \\clvmrg', () => {
    const row = (first: boolean, a: string, b: string) => `\\trowd\\cellx2000${first ? '\\clvmgf' : '\\clvmrg'}\\cellx4000\\cellx6000 ${a}\\cell ${first ? 'Merged' : ''}\\cell ${b}\\cell\\row`;
    const rtf = `{\\rtf1\\ansi ${row(true, 'A', 'B')}${row(false, 'C', 'D')}${row(false, 'E', 'F')}\\pard End\\par}`;
    const doc = parseRtf(new TextEncoder().encode(rtf));
    const t = doc.sections[0]!.blocks.find((b) => b.type === 'table')!;
    if (t.type !== 'table') throw new Error('no table');
    expect(columnsOf(tablePiece(t, [2]))).toEqual([[0, 1, 2]]);
    expect(tablePiece(t, [2])[0]![1]).toMatchObject({ continued: true, rowSpan: 1 });
  });
});
