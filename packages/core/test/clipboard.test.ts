import { describe, expect, it } from 'vitest';
import { cellAt, packCells } from '../src/xlsx/cells';
import { copyRange, expandToMerges, rangeLabel, rangeOf, rowsToTsv, columnLetters } from '../src';
import { emptySheet } from '../src/xlsx/sheet';
import { FALLBACK_FONT } from '../src/xlsx/styles';
import type { Cell, CellStyle } from '../src/xlsx/types';

const plain: CellStyle = { font: FALLBACK_FONT, border: {}, numFmt: 'General', align: { wrap: false, indent: 0, rotation: 0, shrink: false } };
const bold: CellStyle = { ...plain, font: { ...FALLBACK_FONT, bold: true, color: '#ff0000' }, fill: { color: '#ffff00' } };

function sheetWith(cells: Array<[number, number, string, number?]>) {
  const s = emptySheet('S', 'visible', FALLBACK_FONT);
  const byRow = new Map<number, Map<number, Cell>>();
  for (const [r, c, text, style] of cells) {
    const row = byRow.get(r) ?? new Map<number, Cell>();
    row.set(c, { type: 'string', value: text, text, style: style ?? 0 });
    byRow.set(r, row);
  }
  s.cells = packCells(byRow);
  return s;
}

describe('range helpers', () => {
  it('normalises corners and labels ranges', () => {
    const r = rangeOf({ row: 4, col: 2 }, { row: 1, col: 0 });
    expect(r).toEqual({ r1: 1, c1: 0, r2: 4, c2: 2 });
    expect(rangeLabel(r, columnLetters)).toBe('A2:C5');
    expect(rangeLabel({ r1: 0, c1: 1, r2: 0, c2: 1 }, columnLetters)).toBe('B1');
  });

  it('grows a range to cover merges it touches, transitively', () => {
    const merges = [
      { r1: 0, c1: 1, r2: 2, c2: 2 },
      { r1: 2, c1: 3, r2: 4, c2: 3 },
    ];
    expect(expandToMerges({ r1: 1, c1: 0, r2: 1, c2: 1 }, merges)).toEqual({ r1: 0, c1: 0, r2: 2, c2: 2 });
    expect(expandToMerges({ r1: 1, c1: 1, r2: 2, c2: 3 }, merges)).toEqual({ r1: 0, c1: 1, r2: 4, c2: 3 });
  });

  it('quotes TSV fields that need it', () => {
    expect(rowsToTsv([['a', 'b\tc'], ['say "hi"', 'x\ny']])).toBe('a\t"b\tc"\r\n"say ""hi"""\t"x\ny"');
  });
});

describe('copyRange', () => {
  it('copies displayed text as TSV and styled HTML', () => {
    const s = sheetWith([
      [0, 0, 'Item', 1],
      [0, 1, 'Cost'],
      [1, 0, 'A & B'],
      [1, 1, '$1.00'],
    ]);
    const { text, html } = copyRange(s, [plain, bold], { r1: 0, c1: 0, r2: 1, c2: 2 });
    expect(text).toBe('Item\tCost\t\r\nA & B\t$1.00\t');
    expect(html).toContain('font-weight:bold');
    expect(html).toContain('background-color:#ffff00');
    expect(html).toContain('A &amp; B');
    expect(html.match(/<tr>/g)).toHaveLength(2);
  });

  it('leaves out hidden rows and columns and turns merges into spans', () => {
    const s = sheetWith([
      [0, 0, 'Title'],
      [1, 0, 'a'],
      [1, 1, 'hidden col'],
      [1, 2, 'c'],
      [2, 0, 'hidden row'],
    ]);
    s.cols.set(1, { hidden: true });
    s.rows.set(2, { hidden: true });
    s.merges.push({ r1: 0, c1: 0, r2: 0, c2: 2 });
    const { text, html } = copyRange(s, [plain], { r1: 0, c1: 0, r2: 2, c2: 2 });
    expect(text).toBe('Title\t\r\na\tc');
    expect(html).toContain('colspan="2"');
    expect(html).not.toContain('hidden');
  });

  it('copies the cells as shown when they were edited', () => {
    const s = sheetWith([[0, 0, '100'], [0, 1, 'same']]);
    const edited: Cell = { type: 'string', value: '500', text: '500', style: 1 };
    const { text, html } = copyRange(s, [plain, bold], { r1: 0, c1: 0, r2: 0, c2: 1 }, (r, c) => (c === 0 ? edited : cellAt(s.cells, r, c)));
    expect(text).toBe('500\tsame');
    expect(html).toContain('font-weight:bold');
    expect(html).not.toContain('100');
  });
});
