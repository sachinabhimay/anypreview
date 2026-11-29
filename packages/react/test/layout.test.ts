import { describe, expect, it } from 'vitest';
import { emptySheet } from '../../core/src/xlsx/parse';
import { computeLayout } from '../src/renderers/xlsx/layout';

const font = { name: 'Calibri', size: 11, bold: false, italic: false, underline: 'none' as const, strike: false };

describe('sheet layout', () => {
  it('shows the used range plus empty grid, skipping hidden rows and columns', () => {
    const sheet = emptySheet('S', 'visible', font);
    sheet.rowCount = 5;
    sheet.colCount = 3;
    sheet.rows.set(1, { hidden: true });
    sheet.cols.set(2, { hidden: true });
    const layout = computeLayout(sheet);
    expect(layout.rows).not.toContain(1);
    expect(layout.cols).not.toContain(2);
    expect(layout.rows.length).toBe(39); // 40 rows at least, one hidden
    expect(layout.cols.length).toBe(11); // 12 columns at least, one hidden
  });

  it('spans merges over visible rows and columns only, anchored at their first visible cell', () => {
    const sheet = emptySheet('S', 'visible', font);
    sheet.rowCount = 4;
    sheet.colCount = 4;
    sheet.rows.set(0, { hidden: true });
    sheet.merges.push({ r1: 0, c1: 0, r2: 2, c2: 1 });
    const layout = computeLayout(sheet);
    expect(layout.spans.get('1,0')).toMatchObject({ rowSpan: 2, colSpan: 2 });
    expect([...layout.covered].sort()).toEqual(['1,1', '2,0', '2,1']);
  });

  it('reaches every Excel column', () => {
    const sheet = emptySheet('S', 'visible', font);
    sheet.colCount = 16_384;
    expect(computeLayout(sheet).cols.length).toBe(16_384);
  });
});
