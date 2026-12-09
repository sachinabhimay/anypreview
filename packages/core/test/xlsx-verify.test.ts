import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { parseXlsx } from '../src';
import { createEditSession, openXlsxForEditing, XlsxEditError } from '../src/edit';
import { frozenWorkbook, planFor, reportWorkbook, runScenario, tablesWorkbook, type Library } from '../../../tests/xlsx-verify/cases.ts';
import { checkXlsx } from '../../../tests/xlsx-verify/ooxml-check.ts';
import { knownIssue } from '../../../tests/xlsx-verify/known-issues.ts';
import { pivotSheets } from '../../../tests/xlsx-verify/pivots.ts';
import { WorkbookBuilder } from '../../../tests/visual/fixtures/xlsx';

/**
 * XE1H: every editing operation, applied to workbooks with merges, tables, frozen panes, names and
 * charts, saves a package that passes the structural checks Excel is strict about. The same matrix
 * runs in CI against the corpus, LibreOffice and the Open XML SDK validator (tests/xlsx-verify/run.ts).
 */
const lib: Library = { core: { parseXlsx }, edit: { openXlsxForEditing, createEditSession, XlsxEditError } };

const SOURCES = { report: reportWorkbook, tables: tablesWorkbook, frozen: frozenWorkbook };

describe('edited workbooks pass the package checks (XE1H)', () => {
  for (const [name, build] of Object.entries(SOURCES)) {
    describe(name, () => {
      const source = { name, bytes: build() };
      it('starts from a clean workbook', () => {
        expect(checkXlsx(source.bytes)).toEqual([]);
      });
      const { scenarios, error } = planFor(lib, source);
      it('has scenarios', () => {
        expect(error).toBeUndefined();
        expect(scenarios.length).toBeGreaterThan(20);
      });
      it.each(scenarios.map((s) => [s.name, s] as const))('%s', async (_n, scenario) => {
        const result = await runScenario(lib, source, scenario);
        expect(result.error).toBeUndefined();
        if (!result.saved) return;
        const problems = checkXlsx(result.saved).filter((p) => !knownIssue(p));
        expect(problems).toEqual([]);
        // The saved file opens in the library again.
        expect(() => parseXlsx(result.saved!)).not.toThrow();
      });
    });
  }
});

describe('the package checks catch what Excel repairs', () => {
  const base = () => {
    const wb = new WorkbookBuilder();
    wb.sheet('S').row('A1', ['Name', 'Value']).row('A2', ['a', 1]).row('A3', ['b', 2]).table('A1:B3');
    return wb;
  };
  const messages = (bytes: Uint8Array) => checkXlsx(bytes).map((p) => p.message);
  const patch = (bytes: Uint8Array, path: string, fn: (xml: string) => string) => {
    const files = unzipSync(bytes);
    files[path] = strToU8(fn(strFromU8(files[path]!)));
    return zipSync(files);
  };

  it('a table whose header cell differs from its column name', () => {
    const bytes = patch(base().build(), 'xl/sharedStrings.xml', (x) => x.replace('>Name<', '>Other<'));
    expect(messages(bytes)).toContainEqual(expect.stringContaining('header cell A1 says "Other", but its column is named "Name"'));
  });
  it('a table ref that does not match its columns', () => {
    const bytes = patch(base().build(), 'xl/tables/table1.xml', (x) => x.replace('ref="A1:B3"', 'ref="A1:C3"'));
    expect(messages(bytes)).toContainEqual(expect.stringContaining('3 columns wide but has 2 tableColumns'));
  });
  it('duplicate table names', () => {
    const wb = base();
    wb.sheet('S').row('D1', ['K', 'V']).row('D2', ['x', 1]).table('D1:E2', { name: 'Table1' });
    expect(messages(wb.build())).toContainEqual(expect.stringMatching(/table (name|displayName) Table1 is also used/));
  });
  it('overlapping merges and a merge over a table', () => {
    const wb = base();
    wb.sheet('S').merge('D1:E2').merge('E2:F3').merge('B2:B3');
    const m = messages(wb.build());
    expect(m).toContain('merges D1:E2 and E2:F3 overlap');
    expect(m).toContainEqual(expect.stringContaining('contains merged cells B2:B3'));
  });
  it('a stale calculation chain', () => {
    const bytes = patch(base().build(), '[Content_Types].xml', (x) => x.replace('</Types>', '<Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/></Types>'));
    const files = unzipSync(patch(bytes, 'xl/_rels/workbook.xml.rels', (x) => x.replace('</Relationships>', '<Relationship Id="rIdC" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="calcChain.xml"/></Relationships>')));
    files['xl/calcChain.xml'] = strToU8('<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="B2" i="1"/></calcChain>');
    expect(messages(zipSync(files))).toContain('entry S!B2 is not a formula cell (a stale calculation chain)');
  });
  it('elements out of order, rows out of order, bad shared string index and uniqueCount', () => {
    let bytes = patch(base().build(), 'xl/worksheets/sheet1.xml', (x) => x.replace(/(<sheetData>.*<\/sheetData>)/, '<mergeCells count="1"><mergeCell ref="D1:E1"/></mergeCells>$1').replace('<row r="2">', '<row r="5">').replace('<v>0</v>', '<v>99</v>'));
    bytes = patch(bytes, 'xl/sharedStrings.xml', (x) => x.replace(/uniqueCount="\d+"/, 'uniqueCount="1"'));
    const m = messages(bytes);
    expect(m).toContain('<sheetData> comes after <mergeCells>');
    expect(m).toContain('row 3 comes after row 5');
    expect(m).toContainEqual(expect.stringContaining('shared string index 99'));
    expect(m).toContainEqual(expect.stringMatching(/^uniqueCount="1" but \d+ strings$/));
  });
  it('a part without a content type, a dangling relationship, and XML that is not well formed', () => {
    const files = unzipSync(base().build());
    files['xl/extra.bin'] = new Uint8Array([1]);
    files['xl/worksheets/sheet1.xml'] = strToU8(strFromU8(files['xl/worksheets/sheet1.xml']!).replace('</sheetData>', '</sheetDat>'));
    files['xl/_rels/workbook.xml.rels'] = strToU8(strFromU8(files['xl/_rels/workbook.xml.rels']!).replace('</Relationships>', '<Relationship Id="rIdX" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/></Relationships>'));
    const m = messages(zipSync(files));
    expect(m).toContain('has no content type');
    expect(m).toContain('rIdX points at xl/theme/theme1.xml, which is not in the package');
    expect(m).toContainEqual(expect.stringContaining('</sheetDat> closes <sheetData>'));
  });
  it('a cell with two values', () => {
    const bytes = patch(base().build(), 'xl/worksheets/sheet1.xml', (x) => x.replace('<v>1</v>', '<v>1</v><v/>'));
    expect(messages(bytes)).toContainEqual(expect.stringContaining('<v> appears twice'));
  });
  it('a reference past the last row and a duplicate defined name', () => {
    const wb = base();
    wb.sheet('S').set('D1', { formula: 'SUM(A1:A1048577)' });
    wb.name('X', 'S!$A$1').name('x', 'S!$A$2');
    const m = messages(wb.build());
    expect(m).toContainEqual(expect.stringContaining('A1048577 is outside the sheet'));
    expect(m).toContain('defined name x appears twice in the same scope');
  });
});

describe('pivotSheets', () => {
  it('finds the sheets with a pivot table, decoding their names once', () => {
    const wb = new WorkbookBuilder();
    // In the XML: name="A&amp;lt;B" and name="Plain &amp; simple".
    wb.sheet('A&lt;B').set('A1', 1);
    wb.sheet('Plain & simple').set('A1', 2);
    wb.sheet('No pivot').set('A1', 3);
    const files = unzipSync(wb.build());
    expect(strFromU8(files['xl/workbook.xml']!)).toContain('name="A&amp;lt;B"');
    const pivotRel = (n: number) =>
      strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotTable" Target="../pivotTables/pivotTable${n}.xml"/></Relationships>`);
    files['xl/worksheets/_rels/sheet1.xml.rels'] = pivotRel(1);
    files['xl/worksheets/_rels/sheet2.xml.rels'] = pivotRel(2);
    expect([...pivotSheets(zipSync(files))].sort()).toEqual(['A&lt;B', 'Plain & simple']);
  });
});
