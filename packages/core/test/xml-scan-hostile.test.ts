// SEC2: worksheet XML scans stay linear on crafted input (SonarQube S8786), and setCellRef.
import { describe, expect, it } from 'vitest';
import { scanCells, scanRows, splitSheetData as splitForEdit } from '../src/edit/sheet-xml';
import { setCellRef } from '../src/edit/xlsx-structure';
import { scanSheetData, splitSheetData } from '../src/xlsx/sheetData';
import { expectWithinSync } from './timing';

/** Runs fn and fails if it takes longer than a generous bound (the old scans took minutes). */
function quickly(fn: () => unknown, ms = 500) {
  expectWithinSync(ms, () => {
    try {
      fn();
    } catch {
      /* damaged input may throw; only the time matters here */
    }
  });
}

describe('setCellRef', () => {
  it('replaces an existing r attribute', () => {
    expect(setCellRef('<c r="A1" s="2"><v>1</v></c>', 'B3')).toBe('<c r="B3" s="2"><v>1</v></c>');
    expect(setCellRef('<x:c t="s" r="A1"><x:v>0</x:v></x:c>', 'C9')).toBe('<x:c t="s" r="C9"><x:v>0</x:v></x:c>');
  });

  it('adds one after the tag name when there is none', () => {
    expect(setCellRef('<c s="2"><v>1</v></c>', 'B3')).toBe('<c r="B3" s="2"><v>1</v></c>');
    expect(setCellRef('<c/>', 'B3')).toBe('<c r="B3"/>');
    // Before, a cell with no attributes at all got the attribute appended after its closing tag.
    expect(setCellRef('<c><v>1</v></c>', 'B3')).toBe('<c r="B3"><v>1</v></c>');
  });

  it('only looks at the start tag', () => {
    expect(setCellRef('<c><is><t> r="x"</t></is></c>', 'A2')).toBe('<c r="A2"><is><t> r="x"</t></is></c>');
  });
});

describe('worksheet scans on hostile XML', () => {
  const openTags = (tag: string, n: number) => `<${tag} `.repeat(n);

  it('splitSheetData (read and edit) with many unclosed <sheetData', () => {
    const xml = `<worksheet>${openTags('sheetData', 50_000)}`;
    quickly(() => splitSheetData(xml));
    quickly(() => splitForEdit(xml));
  });

  it('row and cell scans with many unclosed tags', () => {
    quickly(() => scanSheetData(openTags('row', 50_000), () => undefined));
    quickly(() => scanSheetData(`<row r="1">${openTags('c', 50_000)}</row>`, () => undefined));
    quickly(() => scanRows(openTags('row', 50_000), ''));
    quickly(() => scanCells(openTags('c', 50_000), ''));
  });

  it('setCellRef with a long start tag', () => {
    quickly(() => setCellRef(`<c${' a="1"'.repeat(50_000)}`, 'A1'));
    quickly(() => setCellRef(`<c${' r="'.repeat(50_000)}`, 'A1'));
  });

  it('still splits a normal worksheet the same way', () => {
    expect(splitForEdit('<worksheet><sheetData /></worksheet>')).toEqual({ head: '<worksheet><sheetData>', body: '', tail: '</sheetData></worksheet>', prefix: '' });
    expect(splitForEdit('<x:worksheet><x:sheetData a="1"><x:row/></x:sheetData></x:worksheet>')).toEqual({
      head: '<x:worksheet><x:sheetData a="1">',
      body: '<x:row/>',
      tail: '</x:sheetData></x:worksheet>',
      prefix: 'x:',
    });
  });
});
