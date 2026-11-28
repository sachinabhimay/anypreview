import { describe, expect, it } from 'vitest';
import { allCells, cellAt, cellCount, emptyCells, packCells, textAt } from '../src/xlsx/cells';
import type { Cell } from '../src/xlsx/types';

const rows = (entries: Array<[number, number, Cell]>) => {
  const m = new Map<number, Map<number, Cell>>();
  for (const [r, c, cell] of entries) m.set(r, (m.get(r) ?? new Map()).set(c, cell));
  return m;
};

describe('packCells', () => {
  const cells: Array<[number, number, Cell]> = [
    [4, 2, { type: 'number', value: 12.5, text: '12.50', style: 3, formula: 'A1*2', formatColor: '#ff0000' }],
    [0, 0, { type: 'string', value: 'Hello', text: 'Hello', style: 0, link: 'https://example.com/' }],
    [0, 7, { type: 'boolean', value: false, text: 'FALSE', style: 0 }],
    [0, 3, { type: 'string', value: '  padded', text: 'padded', style: 1, runs: [{ text: 'padded', font: { bold: true } }] }],
    [70_000, 16_383, { type: 'error', value: '#N/A', text: '#N/A', style: 0 }],
    [2, 1, { type: 'date', value: 45000, text: '2023-03-15', style: 2 }],
  ];
  const store = packCells(rows(cells));

  it('returns every cell as it was given, with no empty keys', () => {
    for (const [r, c, cell] of cells) expect(cellAt(store, r, c)).toStrictEqual(cell);
    expect(cellCount(store)).toBe(cells.length);
  });

  it('finds nothing where there is no cell', () => {
    for (const [r, c] of [[0, 1], [1, 0], [4, 3], [70_000, 0], [99, 99]] as const) expect(cellAt(store, r, c)).toBeUndefined();
    expect(cellAt(emptyCells(), 0, 0)).toBeUndefined();
  });

  it('reads text without building a cell', () => {
    expect(textAt(store, 4, 2)).toBe('12.50');
    expect(textAt(store, 4, 1)).toBeUndefined();
  });

  it('orders cells by row, then column, whatever order they were added in', () => {
    expect([...allCells(store)].map(([r, c]) => [r, c])).toEqual([[0, 0], [0, 3], [0, 7], [2, 1], [4, 2], [70_000, 16_383]]);
  });

  it('keeps optional columns out when no cell uses them, and survives structured clone', () => {
    const plain = packCells(rows([[0, 0, { type: 'number', value: 1, text: '1', style: 0 }]]));
    expect(Object.keys(plain).sort()).toEqual(['cols', 'num', 'rowStart', 'rows', 'style', 'text', 'type']);
    const copy = structuredClone(store);
    for (const [r, c, cell] of cells) expect(cellAt(copy, r, c)).toStrictEqual(cell);
  });
});
