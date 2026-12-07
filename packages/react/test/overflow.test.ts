import { describe, expect, it } from 'vitest';
import type { Cell, CellStyle } from '@anypreview/core';
import { spillAt, spillMode, spillsFromOutside, textAnchor, type OverflowModel } from '../src/renderers/xlsx/overflow';

const font = { name: 'Calibri', size: 11, bold: false, italic: false, underline: 'none' as const, strike: false };
const style = (align: Partial<CellStyle['align']> = {}): CellStyle =>
  ({ font, border: {}, numFmt: 'General', align: { wrap: false, indent: 0, rotation: 0, shrink: false, ...align } }) as CellStyle;
const text = (t: string): Cell => ({ type: 'string', value: t, text: t, style: 0 });

/** One row of `n` 10-px columns; `need` is the text width (10 px per character). */
function model(n: number, cells: Record<number, Cell>, styles: Record<number, CellStyle> = {}, opts: { frozen?: number; merged?: number[] } = {}): OverflowModel {
  const cols = Array.from({ length: n }, (_, i) => i);
  return {
    cols,
    lefts: Array.from({ length: n + 1 }, (_, i) => i * 10),
    frozen: opts.frozen ?? 0,
    cell: (_r, c) => cells[c],
    style: (_r, c) => styles[c] ?? style(),
    merged: (_r, c) => !!opts.merged?.includes(c),
    need: (_r, _c, cell) => cell.text.length * 10,
  };
}

describe('text overflow', () => {
  it('only text overflows, and not when wrapped, shrunk, rotated or filled', () => {
    expect(spillMode(style(), text('x'))).toBe('left');
    expect(spillMode(style({ horizontal: 'right' }), text('x'))).toBe('right');
    expect(spillMode(style({ horizontal: 'center' }), text('x'))).toBe('center');
    expect(spillMode(style({ horizontal: 'centerContinuous' }), text('x'))).toBe('across');
    for (const h of ['fill', 'justify', 'distributed'] as const) expect(spillMode(style({ horizontal: h }), text('x'))).toBeUndefined();
    expect(spillMode(style({ wrap: true }), text('x'))).toBeUndefined();
    expect(spillMode(style({ shrink: true }), text('x'))).toBeUndefined();
    expect(spillMode(style({ rotation: 90 }), text('x'))).toBeUndefined();
    expect(spillMode(style(), { type: 'number', value: 1, text: '1', style: 0 })).toBeUndefined();
    expect(spillMode(style(), { type: 'error', value: '#N/A', text: '#N/A', style: 0 })).toBeUndefined();
  });

  it('left text runs right until it fits, and stops at a value', () => {
    expect(spillAt(model(10, { 1: text('abc') }), 0, 1)).toMatchObject({ a: 1, b: 3 });
    expect(spillAt(model(10, { 1: text('abcdef'), 4: text('x') }), 0, 1)).toMatchObject({ a: 1, b: 3 });
    expect(spillAt(model(10, { 1: text('a') }), 0, 1)).toBeUndefined();
  });

  it('a formula returning "" and a merged cell both stop it', () => {
    const blank: Cell = { type: 'string', value: '', text: '', style: 0, formula: '""' };
    expect(spillAt(model(10, { 1: text('abcdef'), 3: blank }), 0, 1)).toMatchObject({ b: 2 });
    expect(spillAt(model(10, { 1: text('abcdef') }, {}, { merged: [4] }), 0, 1)).toMatchObject({ b: 3 });
  });

  it('right text runs left; centred text runs both ways', () => {
    expect(spillAt(model(10, { 5: text('abc') }, { 5: style({ horizontal: 'right' }) }), 0, 5)).toMatchObject({ a: 3, b: 5 });
    expect(spillAt(model(10, { 5: text('abc') }, { 5: style({ horizontal: 'center' }) }), 0, 5)).toMatchObject({ a: 4, b: 6 });
  });

  it('never crosses the frozen edge', () => {
    expect(spillAt(model(10, { 1: text('abcdef') }, {}, { frozen: 3 }), 0, 1)).toMatchObject({ a: 1, b: 2 });
    expect(spillAt(model(10, { 4: text('abcdef') }, { 4: style({ horizontal: 'right' }) }, { frozen: 3 }), 0, 4)).toMatchObject({ a: 3, b: 4 });
  });

  it('Center Across Selection centres on its run of empty centerContinuous cells', () => {
    const cc = style({ horizontal: 'centerContinuous' });
    const s = spillAt(model(10, { 0: text('a') }, { 0: cc, 1: cc, 2: cc, 3: style() }), 0, 0)!;
    expect(s).toMatchObject({ a: 0, b: 2, runEnd: 2, mode: 'across' });
    expect(textAnchor(s, model(10, {}).lefts, { left: 3, right: 3 })).toEqual({ center: 15 });
  });

  it('finds overflow reaching into a column window from outside it', () => {
    const m = model(100, { 10: text('x'.repeat(30)), 90: text('y'.repeat(30)) }, { 90: style({ horizontal: 'right' }) });
    const found = spillsFromOutside(m, 0, 30, 70);
    expect(found.map((s) => s.owner)).toEqual([10, 90]);
    // A value in between stops it.
    const blocked = model(100, { 10: text('x'.repeat(30)), 20: text('z') });
    expect(spillsFromOutside(blocked, 0, 30, 70)).toEqual([]);
  });
});
