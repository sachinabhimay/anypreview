import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { cellAt, parseXlsx } from '../src';
import { createEditSession, openXlsxForEditing, parseCellInput, patchSheetXml, XlsxEditError, type XlsxCellInput } from '../src/edit';
import { setFullCalcOnLoad } from '../src/edit/xlsx';
import { readZip } from '../src/zip/archive';
import { WorkbookBuilder } from '../../../tests/visual/fixtures/xlsx';
// @ts-expect-error -- plain JS module without types
import { buildSampleXlsx } from '../../../apps/demo/scripts/xlsx-sample.mjs';

const edits = (...list: Array<[number, number, XlsxCellInput]>) => new Map(list.map(([r, c, v]) => [`${r},${c}`, v]));
const sheet = (data: string, prefix = '') => `<?xml version="1.0"?><${prefix}worksheet xmlns${prefix ? `:${prefix.slice(0, -1)}` : ''}="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><${prefix}sheetData>${data}</${prefix}sheetData></${prefix}worksheet>`;

describe('parseCellInput', () => {
  it('reads entries as Excel does', () => {
    expect(parseCellInput('')).toEqual({ kind: 'blank' });
    expect(parseCellInput('42')).toEqual({ kind: 'number', value: 42 });
    expect(parseCellInput('-1,234.5')).toEqual({ kind: 'number', value: -1234.5 });
    expect(parseCellInput('12.5%')).toEqual({ kind: 'number', value: 0.125 });
    expect(parseCellInput('1e3')).toEqual({ kind: 'number', value: 1000 });
    expect(parseCellInput('TRUE')).toEqual({ kind: 'boolean', value: true });
    expect(parseCellInput('=SUM(A1:A3)')).toEqual({ kind: 'formula', formula: 'SUM(A1:A3)' });
    expect(parseCellInput("'=not a formula")).toEqual({ kind: 'string', value: '=not a formula' });
    expect(parseCellInput("'007")).toEqual({ kind: 'string', value: '007' });
    expect(parseCellInput('hello')).toEqual({ kind: 'string', value: 'hello' });
    expect(parseCellInput('1.2.3')).toEqual({ kind: 'string', value: '1.2.3' });
  });

  it('keeps text-formatted cells as text, and reads dates only in date-formatted cells', () => {
    expect(parseCellInput('42', { numFmt: '@' })).toEqual({ kind: 'string', value: '42' });
    expect(parseCellInput('2024-03-01', { numFmt: 'yyyy-mm-dd' })).toEqual({ kind: 'number', value: 45352 });
    expect(parseCellInput('3/1/2024', { numFmt: 'm/d/yyyy' })).toEqual({ kind: 'number', value: 45352 });
    expect(parseCellInput('2024-03-01', { numFmt: 'General' })).toEqual({ kind: 'string', value: '2024-03-01' });
    // Days a month does not have stay text.
    expect(parseCellInput('2/31/2026', { numFmt: 'm/d/yyyy' })).toEqual({ kind: 'string', value: '2/31/2026' });
    expect(parseCellInput('2025-02-29', { numFmt: 'yyyy-mm-dd' })).toEqual({ kind: 'string', value: '2025-02-29' });
    expect(parseCellInput('2024-02-29', { numFmt: 'yyyy-mm-dd' }).kind).toBe('number');
  });
});

describe('patchSheetXml', () => {
  it('replaces a cell keeping its style, and inserts cells and rows in order', () => {
    const xml = sheet('<row r="1" spans="1:3"><c r="A1" s="3"><v>1</v></c><c r="C1" t="s"><v>0</v></c></row><row r="4"><c r="A4"><v>9</v></c></row>');
    const out = patchSheetXml(xml, edits([0, 0, { kind: 'number', value: 5 }], [0, 1, { kind: 'string', value: 'x & <y>' }], [2, 1, { kind: 'boolean', value: true }]));
    expect(out).toContain('<row r="1"><c r="A1" s="3"><v>5</v></c><c r="B1" t="inlineStr"><is><t xml:space="preserve">x &amp; &lt;y&gt;</t></is></c><c r="C1" t="s"><v>0</v></c></row>');
    expect(out).toContain('<row r="3"><c r="B3" t="b"><v>1</v></c></row><row r="4">');
  });

  it('writes formulas without a cached value, and blanks styled cells', () => {
    const xml = sheet('<row r="2"><c r="A2" s="7"><v>3</v></c><c r="B2"><v>4</v></c></row>');
    const out = patchSheetXml(xml, edits([1, 0, { kind: 'blank' }], [1, 1, { kind: 'formula', formula: 'A2*2' }]));
    expect(out).toContain('<row r="2"><c r="A2" s="7"/><c r="B2"><f>A2*2</f></c></row>');
    // Unstyled blank cells go away.
    expect(patchSheetXml(xml, edits([1, 1, { kind: 'blank' }]))).toContain('<row r="2"><c r="A2" s="7"><v>3</v></c></row>');
  });

  it('works with namespace prefixes, an empty <sheetData/>, and rows and cells without r', () => {
    const prefixed = sheet('<x:row r="1"><x:c r="A1"><x:v>1</x:v></x:c></x:row>', 'x:');
    expect(patchSheetXml(prefixed, edits([0, 1, { kind: 'number', value: 2 }]))).toContain('<x:c r="B1"><x:v>2</x:v></x:c></x:row>');
    const empty = '<worksheet><sheetData/></worksheet>';
    expect(patchSheetXml(empty, edits([0, 0, { kind: 'number', value: 1 }]))).toBe('<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>');
    const implicit = sheet('<row><c><v>1</v></c><c><v>2</v></c></row><row><c><v>3</v></c></row>');
    const out = patchSheetXml(implicit, edits([1, 0, { kind: 'number', value: 30 }], [0, 1, { kind: 'number', value: 20 }]));
    expect(out).toContain('<c><v>1</v></c><c r="B1"><v>20</v></c></row><row><c r="A2"><v>30</v></c></row>');
  });

  it('refuses cells that would break shared, array or data-table formulas', () => {
    const shared = sheet('<row r="1"><c r="A1"><f t="shared" ref="A1:A3" si="0">B1*2</f><v>2</v></c></row><row r="2"><c r="A2"><f t="shared" si="0"/><v>4</v></c></row>');
    expect(() => patchSheetXml(shared, edits([0, 0, { kind: 'number', value: 1 }]))).toThrow(XlsxEditError);
    // Cells that use the shared formula can be changed.
    expect(patchSheetXml(shared, edits([1, 0, { kind: 'number', value: 1 }]))).toContain('<c r="A2"><v>1</v></c>');
    const array = sheet('<row r="1"><c r="A1"><f t="array" ref="A1:B2">MMULT(C1:D2,E1:F2)</f><v>1</v></c></row>');
    expect(() => patchSheetXml(array, edits([1, 1, { kind: 'number', value: 1 }]))).toThrow(/array formula \(A1:B2\)/);
    expect(patchSheetXml(array, edits([3, 3, { kind: 'number', value: 1 }]))).toContain('<c r="D4">');
  });

  it('finds the anchor of a shared formula after a self-closing cell', () => {
    const xml = sheet('<row r="1"><c r="A1" s="1"/><c r="B1"><f t="shared" ref="B1:B3" si="0">A1*2</f><v>0</v></c></row>');
    expect(() => patchSheetXml(xml, edits([0, 1, { kind: 'number', value: 5 }]))).toThrow(/B1 holds a shared formula/);
    expect(patchSheetXml(xml, edits([0, 0, { kind: 'number', value: 5 }]))).toContain('<c r="A1" s="1"><v>5</v></c>');
  });
});

describe('setFullCalcOnLoad', () => {
  it('sets the flag on an existing <calcPr>', () => {
    expect(setFullCalcOnLoad('<workbook><sheets/><calcPr calcId="1"/></workbook>')).toBe('<workbook><sheets/><calcPr calcId="1" fullCalcOnLoad="1"/></workbook>');
  });
  it('adds <calcPr> after <definedNames>, in schema order', () => {
    expect(setFullCalcOnLoad('<x:workbook><x:sheets><x:sheet/></x:sheets><x:definedNames><x:definedName/></x:definedNames></x:workbook>')).toBe(
      '<x:workbook><x:sheets><x:sheet/></x:sheets><x:definedNames><x:definedName/></x:definedNames><x:calcPr fullCalcOnLoad="1"/></x:workbook>',
    );
    expect(setFullCalcOnLoad('<workbook><sheets><sheet/></sheets><externalReferences><externalReference/></externalReferences></workbook>')).toBe(
      '<workbook><sheets><sheet/></sheets><externalReferences><externalReference/></externalReferences><calcPr fullCalcOnLoad="1"/></workbook>',
    );
  });
});

describe('XLSX editing round trip', () => {
  it('edits cells in the sample workbook; other parts stay byte for byte', async () => {
    const bytes: Uint8Array = await buildSampleXlsx();
    const { model, driver, sheetPaths } = openXlsxForEditing(bytes);
    expect(sheetPaths[0]).toMatch(/^xl\/worksheets\//);
    const session = createEditSession(driver, bytes, model);
    expect(await session.save()).toBe(bytes);
    session.dispatch({ type: 'xlsx.setCells', sheet: 0, cells: [[0, 0, { kind: 'string', value: 'Edited title' }], [40, 2, { kind: 'number', value: 1234.5 }], [41, 2, { kind: 'formula', formula: 'C41*2' }]] });
    const saved = await session.save();

    const wb = parseXlsx(saved);
    expect(cellAt(wb.sheets[0]!.cells, 0, 0)?.value).toBe('Edited title');
    expect(cellAt(wb.sheets[0]!.cells, 40, 2)?.value).toBe(1234.5);
    expect(cellAt(wb.sheets[0]!.cells, 41, 2)?.formula).toBe('C41*2');
    const files = unzipSync(saved);
    expect(strFromU8(files['xl/workbook.xml']!)).toContain('fullCalcOnLoad="1"');
    // Untouched parts are the same bytes as before.
    const before = readZip(bytes);
    const after = readZip(saved);
    const raw = (b: Uint8Array, a: typeof before, path: string) => {
      const e = a.entries.find((x) => x.path === path)!;
      return b.subarray(e.offset, e.offset + 30 + e.path.length + e.compressedSize);
    };
    for (const e of before.entries) {
      if (e.path === sheetPaths[0] || e.path === 'xl/workbook.xml') continue;
      expect(Buffer.from(raw(saved, after, e.path)).equals(Buffer.from(raw(bytes, before, e.path))), e.path).toBe(true);
    }
  });

  it('drops the calculation chain with its relationship and content type', () => {
    const base = {
      '[Content_Types].xml': strToU8('<Types><Override PartName="/xl/workbook.xml" ContentType="a"/><Override PartName="/xl/calcChain.xml" ContentType="b"/></Types>'),
      '_rels/.rels': strToU8('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
      'xl/workbook.xml': strToU8('<workbook xmlns:r="r"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="191029"/></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="calcChain.xml"/></Relationships>'),
      'xl/worksheets/sheet1.xml': strToU8(sheet('<row r="1"><c r="A1"><f>1+1</f><v>2</v></c></row>')),
      'xl/calcChain.xml': strToU8('<calcChain><c r="A1" i="1"/></calcChain>'),
    };
    const bytes = zipSync(base);
    const { model, driver } = openXlsxForEditing(bytes);
    const session = createEditSession(driver, bytes, model);
    session.dispatch({ type: 'xlsx.setCells', sheet: 0, cells: [[0, 0, { kind: 'number', value: 5 }]] });
    return session.save().then((saved) => {
      const files = unzipSync(saved);
      expect(files['xl/calcChain.xml']).toBeUndefined();
      expect(strFromU8(files['xl/_rels/workbook.xml.rels']!)).not.toContain('calcChain');
      expect(strFromU8(files['[Content_Types].xml']!)).not.toContain('calcChain');
      expect(strFromU8(files['xl/workbook.xml']!)).toContain('<calcPr calcId="191029" fullCalcOnLoad="1"/>');
    });
  });

  it('undo restores the cell as in the file', async () => {
    const bytes: Uint8Array = await buildSampleXlsx();
    const { model, driver } = openXlsxForEditing(bytes);
    const session = createEditSession(driver, bytes, model);
    session.dispatch({ type: 'xlsx.setCells', sheet: 0, cells: [[0, 0, { kind: 'blank' }]] });
    expect(session.getState().model.edits.get(0)?.get('0,0')).toEqual({ kind: 'blank' });
    session.undo();
    expect(session.getState().model.edits.size).toBe(0);
    expect(await session.save()).toBe(bytes);
  });
});

const root = join(import.meta.dirname, '../../..');
const manifestPath = join(root, 'corpus/manifest.json');
const corpus = existsSync(manifestPath)
  ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as { files: Array<{ file: string; format: string; tier: string; password?: string }> }).files.filter(
      (f) => f.format === 'xlsx' && f.tier !== 'robustness' && !f.password && existsSync(join(root, 'corpus/files', f.file)),
    )
  : [];

describe.skipIf(!corpus.length)('XLSX editing on the corpus', () => {
  it.each(corpus.map((f) => [f.file] as const))('%s: an edited cell reads back, the file still parses', async (file) => {
    const bytes = new Uint8Array(readFileSync(join(root, 'corpus/files', file)));
    let opened;
    try {
      opened = openXlsxForEditing(bytes);
    } catch {
      return; // not an editable workbook (e.g. strict OOXML or damaged): nothing to check
    }
    const index = opened.sheetPaths.findIndex(Boolean);
    if (index < 0) return;
    const session = createEditSession(opened.driver, bytes, opened.model);
    // A cell far from the data, so formula blocks never cover it.
    session.dispatch({ type: 'xlsx.setCells', sheet: index, cells: [[9999, 200, { kind: 'string', value: 'AnyPreview edit' }]] });
    const saved = await session.save();
    const wb = parseXlsx(saved);
    expect(cellAt(wb.sheets[index]!.cells, 9999, 200)?.value).toBe('AnyPreview edit');
  });
});

describe('editing a table header (XE1H)', () => {
  const table = () => {
    const wb = new WorkbookBuilder();
    wb.sheet('S').row('A1', ['Name', 'Qty', 'Note']).row('A2', ['a', 1, 'x']).row('A3', ['b', 2, 'y']).table('A1:C3');
    return wb.build();
  };
  const columns = (bytes: Uint8Array) => [...strFromU8(unzipSync(bytes)['xl/tables/table1.xml']!).matchAll(/<tableColumn [^>]*name="([^"]*)"/g)].map((m) => m[1]);
  const save = async (cells: Array<[number, number, XlsxCellInput]>) => {
    const bytes = table();
    const file = openXlsxForEditing(bytes);
    const session = createEditSession(file.driver, bytes, file.model);
    session.dispatch({ type: 'xlsx.setCells', sheet: 0, cells });
    return session.save();
  };

  it('renames the table column, as Excel does, so the header and the column name agree', async () => {
    const out = await save([[0, 0, { kind: 'string', value: 'Full <name> & "title"' }], [0, 1, { kind: 'number', value: 2024 }]]);
    expect(columns(out)).toEqual(['Full &lt;name&gt; &amp; &quot;title&quot;', '2024', 'Note']);
    const s = parseXlsx(out).sheets[0]!;
    expect(cellAt(s.cells, 0, 0)?.value).toBe('Full <name> & "title"');
    // A number typed into a header is stored as its text.
    expect(cellAt(s.cells, 0, 1)?.value).toBe('2024');
    expect(s.tables[0]!.columns.map((c) => c.name)).toEqual(['Full <name> & "title"', '2024', 'Note']);
  });

  it('names a cleared header ColumnN and numbers a name another column has', async () => {
    const out = await save([[0, 0, { kind: 'blank' }], [0, 2, { kind: 'string', value: 'qty' }]]);
    expect(columns(out)).toEqual(['Column1', 'Qty', 'qty2']);
    expect(cellAt(parseXlsx(out).sheets[0]!.cells, 0, 2)?.value).toBe('qty2');
  });

  it('refuses a formula in a header cell', () => {
    const bytes = table();
    const file = openXlsxForEditing(bytes);
    const session = createEditSession(file.driver, bytes, file.model);
    expect(() => session.dispatch({ type: 'xlsx.setCells', sheet: 0, cells: [[0, 1, { kind: 'formula', formula: 'A2' }]] })).toThrow(XlsxEditError);
    // Below the header, formulas are fine.
    session.dispatch({ type: 'xlsx.setCells', sheet: 0, cells: [[1, 1, { kind: 'formula', formula: 'A2' }]] });
  });
});
