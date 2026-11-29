import { existsSync, readFileSync } from 'node:fs';
import { cellAt } from '../src/xlsx/cells';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { columnIndex, columnLetters, detect, parseCellRef, parseXlsx } from '../src';
import { applyTint } from '../src/xlsx/colors';
// The demo's sample builder doubles as a realistic fixture.
// @ts-expect-error -- plain JS module without types
import { buildSampleXlsx } from '../../../apps/demo/scripts/xlsx-sample.mjs';

const wb = parseXlsx(buildSampleXlsx() as Uint8Array);
const sheet = (name: string) => wb.sheets.find((s) => s.name === name)!;
const cell = (name: string, ref: string) => {
  const { row, col } = parseCellRef(ref)!;
  return cellAt(sheet(name).cells, row, col);
};

describe('cell references', () => {
  it('converts between letters and indexes', () => {
    expect(columnIndex('A')).toBe(0);
    expect(columnIndex('Z')).toBe(25);
    expect(columnIndex('AA')).toBe(26);
    expect(columnIndex('XFD')).toBe(16383);
    expect(columnLetters(0)).toBe('A');
    expect(columnLetters(27)).toBe('AB');
    expect(parseCellRef('$C$12')).toEqual({ row: 11, col: 2 });
  });
});

describe('parseXlsx: workbook', () => {
  it('is detected as xlsx', () => {
    expect(detect({ bytes: buildSampleXlsx() as Uint8Array }).kind).toBe('xlsx');
  });

  it('reads sheets in order with their state', () => {
    expect(wb.sheets.map((s) => [s.name, s.state])).toEqual([
      ['Summary', 'visible'],
      ['Data', 'visible'],
      ['Formats', 'visible'],
      ['Rules', 'visible'],
      ['Secret', 'hidden'],
      ['Cost mix', 'visible'],
    ]);
  });

  it('reads tab colours from theme and rgb', () => {
    expect(sheet('Summary').tabColor).toBe('#4472c4');
    expect(sheet('Data').tabColor).toBe('#70ad47');
  });

  it('reads the default font', () => {
    expect(wb.defaultFont).toMatchObject({ name: 'Calibri', size: 11 });
  });
});

describe('parseXlsx: cells', () => {
  it('formats dates, currency and percentages like Excel', () => {
    expect(cell('Summary', 'A4')).toMatchObject({ type: 'date', text: 'Jan 2026' });
    expect(cell('Summary', 'B4')).toMatchObject({ type: 'number', value: 48200, text: '$48,200.00 ' });
    expect(cell('Summary', 'D6')).toMatchObject({ text: '($2,610.25)', formatColor: '#ff0000', formula: 'B6-C6' });
    expect(cell('Summary', 'E4')?.text).toBe('34.1%');
  });

  it('reads shared strings, rich text, booleans and errors', () => {
    expect(cell('Summary', 'A1')).toMatchObject({ type: 'string', text: 'Quarterly budget' });
    const rich = cell('Summary', 'A13')!;
    expect(rich.text).toBe('Rich text: bold, red italic and big');
    expect(rich.runs?.map((r) => [r.text, r.font?.bold, r.font?.color])).toEqual([
      ['Rich text: ', undefined, undefined],
      ['bold', true, '#000000'],
      [', ', undefined, undefined],
      ['red italic', undefined, '#c00000'],
      [' and ', undefined, undefined],
      ['big', undefined, '#4472c4'],
    ]);
    expect(cell('Summary', 'B15')).toMatchObject({ type: 'boolean', text: 'TRUE' });
    expect(cell('Summary', 'A15')).toMatchObject({ type: 'error', text: '#DIV/0!' });
  });

  it('applies the format sheet samples', () => {
    const shown = (row: number) => cell('Formats', `C${row}`)!.text;
    expect(shown(2)).toBe('1234.5678');
    expect(shown(5)).toBe('72.50 kg');
    expect(shown(7)).toBe('($1,234.50)');
    expect(cell('Formats', 'C8')).toMatchObject({ text: '-42', formatColor: '#ff0000' });
    expect(shown(9)).toBe('zero');
    expect(shown(10)).toBe('2.8M');
    expect(shown(12)).toBe('2 3/4');
    expect(shown(14)).toBe('Saturday, November 21, 2026');
    expect(shown(15)).toBe('4:30 PM');
    expect(shown(16)).toBe('36:05:00');
    expect(shown(17)).toBe('555-123-4567');
    expect(shown(18)).toBe('hello (text)');
  });

  it('resolves hyperlinks', () => {
    expect(cell('Summary', 'A14')?.link).toBe('https://example.com/');
    expect(cell('Summary', 'B14')?.link).toBe('#Data!A1');
  });
});

describe('parseXlsx: layout', () => {
  it('reads merges, frozen panes, sizes and gridlines', () => {
    const s = sheet('Summary');
    expect(s.merges).toContainEqual({ r1: 0, c1: 0, r2: 0, c2: 4 });
    expect(s.merges).toContainEqual({ r1: 3, c1: 6, r2: 6, c2: 6 });
    expect([s.frozenRows, s.frozenCols]).toEqual([3, 0]);
    expect([sheet('Data').frozenRows, sheet('Data').frozenCols]).toEqual([1, 1]);
    expect(s.rows.get(0)?.height).toBe(48); // 36pt
    // Stored width 14 (already includes padding) at a 7px max digit width, per ECMA-376 §18.3.1.13.
    expect(s.cols.get(0)?.width).toBe(98);
    expect(s.defaultRowHeight).toBe(20);
    expect(sheet('Formats').showGridLines).toBe(false);
    expect(sheet('Data').rowCount).toBe(61);
    expect(sheet('Data').colCount).toBe(7);
  });
});

describe('parseXlsx: styles', () => {
  const style = (name: string, ref: string) => wb.styles[cell(name, ref)!.style]!;

  it('resolves theme colours with tint', () => {
    const title = style('Summary', 'A1');
    expect(title.fill?.color).toBe('#4472c4');
    expect(title.font).toMatchObject({ bold: true, size: 18, color: '#ffffff' });
    expect(title.align).toMatchObject({ horizontal: 'center', vertical: 'center' });
    // accent1 lightened by 80%
    expect(style('Summary', 'B3').fill?.color).toBe('#dae3f3');
  });

  it('reads borders, gradients and wrapping', () => {
    expect(style('Summary', 'B3').border.bottom).toEqual({ style: 'medium', color: '#4472c4' });
    expect(style('Summary', 'B10').border.top?.style).toBe('double');
    expect(style('Summary', 'A16').fill?.gradient).toBe('linear-gradient(90deg, #4472c4 0%, #ed7d31 100%)');
    expect(style('Summary', 'G4').align.wrap).toBe(true);
    expect(style('Summary', 'D15').align.indent).toBe(2);
  });
});

describe('applyTint', () => {
  it('matches Excel for common theme tints', () => {
    expect(applyTint('4472C4', 0.79998168889431442)).toBe('DAE3F3');
    expect(applyTint('4472C4', -0.249977111117893)).toBe('2F5597');
    expect(applyTint('FFFFFF', -0.249977111117893)).toBe('BFBFBF');
  });
});

describe('parseXlsx: robustness', () => {
  it('handles a minimal workbook with inline strings and no styles', () => {
    const file = zipSync({
      '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>'),
      '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
      'xl/workbook.xml': strToU8('<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/s.xml"/></Relationships>'),
      'xl/worksheets/s.xml': strToU8('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row><c t="inlineStr"><is><t>no refs</t></is></c><c><v>2</v></c></row><row><c t="d"><v>2023-03-15</v></c><c t="str"><f>A1</f><v>line_x000D_break</v></c></row></sheetData></worksheet>'),
    });
    const w = parseXlsx(file);
    const s = w.sheets[0]!;
    expect(cellAt(s.cells, 0, 0)?.text).toBe('no refs');
    expect(cellAt(s.cells, 0, 1)?.text).toBe('2');
    expect(cellAt(s.cells, 1, 0)).toMatchObject({ type: 'date', value: 45000, text: '2023-03-15' });
    expect(cellAt(s.cells, 1, 1)?.text).toBe('line\rbreak');
  });

  it('explains a non-workbook ZIP', () => {
    expect(() => parseXlsx(zipSync({ 'a.txt': strToU8('x') }))).toThrow(/workbook/);
  });
});

describe.skipIf(!existsSync(join(import.meta.dirname, '../../../corpus/files/poi/picture-and-shape-same-size.xlsx')))('sheet shapes', () => {
  it('reads shapes and text boxes from the drawing with the shape reader', () => {
    const bytes = new Uint8Array(readFileSync(join(import.meta.dirname, '../../../corpus/files/poi/picture-and-shape-same-size.xlsx')));
    const sheet = parseXlsx(bytes).sheets[0]!;
    const shapes = sheet.drawings.filter((d) => d.kind === 'shapes');
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.elements!.length).toBeGreaterThan(0);
    expect(shapes[0]!.frame!.w).toBeGreaterThan(0);
    expect(sheet.unsupported).not.toContain('shapes and text boxes');
  });
});
