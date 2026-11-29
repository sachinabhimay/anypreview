import { describe, expect, it } from 'vitest';
import { scanSheetData, splitSheetData, type RawCell } from '../src/xlsx/sheetData';

function scan(xml: string) {
  const rows: Array<{ attrs: Record<string, string>; cells: RawCell[] }> = [];
  scanSheetData(xml, (attrs, cells) => void rows.push({ attrs, cells }));
  return rows;
}

describe('splitSheetData', () => {
  it('cuts out sheetData and leaves an empty one in place', () => {
    const xml = '<worksheet><cols/><sheetData><row r="1"/></sheetData><mergeCells count="0"/></worksheet>';
    expect(splitSheetData(xml)).toEqual({ rest: '<worksheet><cols/><sheetData/><mergeCells count="0"/></worksheet>', sheetData: '<row r="1"/>' });
  });

  it('handles prefixes and sheets without data', () => {
    expect(splitSheetData('<x:worksheet><x:sheetData><x:row/></x:sheetData></x:worksheet>')).toEqual({ rest: '<x:worksheet><x:sheetData/></x:worksheet>', sheetData: '<x:row/>' });
    expect(splitSheetData('<worksheet><sheetData/></worksheet>')).toEqual({ rest: '<worksheet><sheetData/></worksheet>' });
    expect(splitSheetData('<worksheet/>').sheetData).toBeUndefined();
    // <sheetDataX> is not sheetData.
    expect(splitSheetData('<worksheet><sheetDataX/></worksheet>').sheetData).toBeUndefined();
  });
});

describe('scanSheetData', () => {
  it('reads rows, attributes, values, formulas and self-closing cells', () => {
    const rows = scan(
      '<row r="1" ht="20" customHeight="1"><c r="A1" s="2" t="s"><v>3</v></c><c r="B1"/><c r="C1"><f>SUM(A1:B1)</f><v>4.5</v></c></row>' +
        '<row r="3" hidden="1"/>',
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]!.attrs).toEqual({ r: '1', ht: '20', customHeight: '1' });
    expect(rows[0]!.cells).toEqual([
      { attrs: { r: 'A1', s: '2', t: 's' }, value: '3' },
      { attrs: { r: 'B1' } },
      { attrs: { r: 'C1' }, formula: 'SUM(A1:B1)', value: '4.5' },
    ]);
    expect(rows[1]).toEqual({ attrs: { r: '3', hidden: '1' }, cells: [] });
  });

  it('decodes entities and CDATA, keeps shared-formula followers without text', () => {
    const [row] = scan('<row r="1"><c r="A1" t="str"><f t="shared" ref="A1:A3" si="0">&quot;a&quot;&amp;B1</f><v>x &lt; y</v></c><c r="A2"><f t="shared" si="0"/><v><![CDATA[1<2]]></v></c></row>');
    expect(row!.cells[0]).toMatchObject({ formula: '"a"&B1', value: 'x < y' });
    expect(row!.cells[1]!.formula).toBeUndefined();
    expect(row!.cells[1]!.value).toBe('1<2');
  });

  it('parses inline rich strings on their own, with any prefix', () => {
    const [row] = scan('<x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:r><x:rPr><x:b/></x:rPr><x:t>Bold</x:t></x:r><x:r><x:t xml:space="preserve"> text</x:t></x:r></x:is></x:c></x:row>');
    const is = row!.cells[0]!.inline!;
    expect(is.name).toBe('is');
    expect(JSON.stringify(is)).toContain('Bold');
  });

  it('stops when asked (row limits)', () => {
    let n = 0;
    scanSheetData('<row r="1"/><row r="2"/><row r="3"/>', () => ++n < 2);
    expect(n).toBe(2);
  });

  it('does not take <cols> or <col> for cells', () => {
    const [row] = scan('<row r="1"><c r="A1"><v>1</v></c><customThing/></row>');
    expect(row!.cells).toHaveLength(1);
  });
});
