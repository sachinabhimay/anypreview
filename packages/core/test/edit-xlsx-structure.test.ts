import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { cellAt, parseXlsx } from '../src';
import { createEditSession, openXlsxForEditing, XlsxEditError, type XlsxOp, type XlsxStructureOp } from '../src/edit';
import { WorkbookBuilder } from '../../../tests/visual/fixtures/xlsx';
import { expectWithin } from './timing';

/** Changes parts of a built workbook (for things the builder doesn't write). */
function withParts(bytes: Uint8Array, fn: (parts: Record<string, string>) => void): Uint8Array {
  const files = unzipSync(bytes);
  const parts: Record<string, string> = {};
  for (const [k, v] of Object.entries(files)) parts[k] = strFromU8(v);
  fn(parts);
  const out: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(parts)) out[k] = strToU8(v);
  return zipSync(out);
}
const part = (bytes: Uint8Array, path: string) => strFromU8(unzipSync(bytes)[path]!);
const has = (bytes: Uint8Array, path: string) => path in unzipSync(bytes);
const rel = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
const addRels = (parts: Record<string, string>, path: string, rels: string) => {
  parts[path] = parts[path] ? parts[path]!.replace('</Relationships>', `${rels}</Relationships>`) : `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`;
};
/** Puts XML into a worksheet just before `</worksheet>` or after `</sheetData>`. */
const afterData = (parts: Record<string, string>, sheet: number, xml: string) => {
  const p = `xl/worksheets/sheet${sheet}.xml`;
  parts[p] = parts[p]!.replace('</sheetData>', `</sheetData>${xml}`);
};

async function edit(bytes: Uint8Array) {
  const file = openXlsxForEditing(bytes);
  // The row and column engine loads on its own.
  await file.ready();
  const session = createEditSession(file.driver, bytes, file.model);
  const op = (o: Omit<XlsxStructureOp, 'type'> & { type: XlsxStructureOp['type'] }) => session.dispatch(o as XlsxOp);
  const save = async () => {
    const out = await session.save();
    return { bytes: out, wb: parseXlsx(out) };
  };
  return { file, session, op, save };
}

describe('inserting and deleting rows', () => {
  it('shifts formulas on every sheet and turns lost references into #REF! (acceptance 7)', async () => {
    const wb = new WorkbookBuilder();
    const s1 = wb.sheet('Sheet1');
    for (let r = 2; r <= 10; r++) s1.set(`B${r}`, r);
    s1.set('B11', { formula: 'SUM(B2:B10)', result: 54 });
    wb.sheet('Sheet2').set('A1', { formula: 'Sheet1!B5', result: 5 }).set('A2', { formula: 'Sheet1!B7*2', result: 14 });
    const { op, save, session, file } = await edit(wb.build());
    op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 4, count: 1 });
    let out = await save();
    expect(cellAt(out.wb.sheets[0]!.cells, 9, 1)?.formula).toBe('SUM(B2:B9)');
    expect(cellAt(out.wb.sheets[0]!.cells, 4, 1)?.value).toBe(6);
    expect(cellAt(out.wb.sheets[1]!.cells, 0, 0)?.formula).toBe('#REF!');
    expect(cellAt(out.wb.sheets[1]!.cells, 0, 0)?.text).toBe('#REF!');
    expect(cellAt(out.wb.sheets[1]!.cells, 1, 0)?.formula).toBe('Sheet1!B6*2');
    // The viewer reads the same structure without the save's extras.
    expect(cellAt(parseXlsx(file.viewBytes(session.getState().model)).sheets[0]!.cells, 9, 1)?.formula).toBe('SUM(B2:B9)');
    // One undo step puts both back.
    expect(session.undo()).toBe(true);
    expect(session.getState().model.structure ?? []).toEqual([]);
    expect(session.redo()).toBe(true);
    session.undo();
    session.dispatch({ type: 'xlsx.setCells', sheet: 0, cells: [[0, 0, { kind: 'number', value: 1 }]] });
    out = await save();
    expect(cellAt(out.wb.sheets[0]!.cells, 10, 1)?.formula).toBe('SUM(B2:B10)');
    expect(cellAt(out.wb.sheets[1]!.cells, 0, 0)?.formula).toBe('Sheet1!B5');
  });

  it('inserts rows, moving cells, row sizes and growing ranges', async () => {
    const wb = new WorkbookBuilder();
    wb.sheet('Data').set('A1', 'top').set('A3', 'moves').set('B3', { formula: 'SUM(A1:A3)' }).height(3, 30).merge('A3:C3');
    const { op, save } = await edit(wb.build());
    op({ type: 'xlsx.insert', sheet: 0, axis: 'row', at: 1, count: 2 });
    const { wb: out, bytes } = await save();
    const s = out.sheets[0]!;
    expect(cellAt(s.cells, 0, 0)?.value).toBe('top');
    expect(cellAt(s.cells, 4, 0)?.value).toBe('moves');
    expect(cellAt(s.cells, 4, 1)?.formula).toBe('SUM(A1:A5)');
    expect(s.rows.get(4)?.height).toBe(40);
    expect(s.merges).toEqual([{ r1: 4, c1: 0, r2: 4, c2: 2 }]);
    expect(part(bytes, 'xl/workbook.xml')).toContain('fullCalcOnLoad="1"');
  });

  it('keeps cell edits on their cells, and shifts edited formulas', async () => {
    const wb = new WorkbookBuilder();
    wb.sheet('S').set('A1', 1).set('A5', 5);
    const { op, save, session } = await edit(wb.build());
    session.dispatch({ type: 'xlsx.setCells', sheet: 0, cells: [[5, 0, { kind: 'formula', formula: 'A1+A5' }], [2, 1, { kind: 'number', value: 9 }]] });
    op({ type: 'xlsx.insert', sheet: 0, axis: 'row', at: 2, count: 1 });
    expect([...session.getState().model.edits.get(0)!.entries()]).toEqual([
      ['6,0', { kind: 'formula', formula: 'A1+A6' }],
      ['3,1', { kind: 'number', value: 9 }],
    ]);
    const s = (await save()).wb.sheets[0]!;
    expect(cellAt(s.cells, 6, 0)?.formula).toBe('A1+A6');
    expect(cellAt(s.cells, 3, 1)?.value).toBe(9);
    expect(cellAt(s.cells, 5, 0)?.value).toBe(5);
  });

  it('expands shared formulas a change would split', async () => {
    const bytes = withParts(new WorkbookBuilder().build(), (p) => {
      p['xl/worksheets/sheet1.xml'] = p['xl/worksheets/sheet1.xml']!.replace(
        /<sheetData>.*<\/sheetData>/,
        '<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B4" si="0">A1*2</f><v>2</v></c></row>' +
          '<row r="2"><c r="A2"><v>2</v></c><c r="B2"><f t="shared" si="0"/><v>4</v></c></row>' +
          '<row r="3"><c r="A3"><v>3</v></c><c r="B3"><f t="shared" si="0"/><v>6</v></c></row>' +
          '<row r="4"><c r="A4"><v>4</v></c><c r="B4"><f t="shared" si="0"/><v>8</v></c></row></sheetData>',
      );
    });
    const { op, save } = await edit(bytes);
    op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 1, count: 1 });
    const s = (await save()).wb.sheets[0]!;
    expect([0, 1, 2].map((r) => cellAt(s.cells, r, 1)?.formula)).toEqual(['A1*2', 'A2*2', 'A3*2']);
  });

  it('refuses to push cells off the sheet', async () => {
    const bytes = withParts(new WorkbookBuilder().build(), (p) => {
      p['xl/worksheets/sheet1.xml'] = p['xl/worksheets/sheet1.xml']!.replace(/<sheetData>.*<\/sheetData>/, '<sheetData><row r="1048576"><c r="A1048576"><v>1</v></c></row></sheetData>');
    });
    const { op, session } = await edit(bytes);
    expect(() => op({ type: 'xlsx.insert', sheet: 0, axis: 'row', at: 0, count: 1 })).toThrow(XlsxEditError);
    expect(session.getState().model.structure ?? []).toEqual([]);
  });

  it('refuses to change part of an array formula', async () => {
    const bytes = withParts(new WorkbookBuilder().build(), (p) => {
      p['xl/worksheets/sheet1.xml'] = p['xl/worksheets/sheet1.xml']!.replace(
        /<sheetData>.*<\/sheetData>/,
        '<sheetData><row r="1"><c r="A1"><f t="array" ref="A1:A3">{1;2;3}</f><v>1</v></c></row><row r="2"><c r="A2"><v>2</v></c></row><row r="3"><c r="A3"><v>3</v></c></row></sheetData>',
      );
    });
    const { op } = await edit(bytes);
    expect(() => op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 1, count: 1 })).toThrow(/part of an array/);
    expect(() => op({ type: 'xlsx.insert', sheet: 0, axis: 'row', at: 1, count: 1 })).toThrow(/part of an array/);
  });
});

describe('inserting and deleting columns', () => {
  it('moves merges and conditional formats (acceptance 8)', async () => {
    const wb = new WorkbookBuilder();
    wb.sheet('S').set('A1', 'Title').merge('A1:D1');
    for (let r = 2; r <= 20; r++) wb.sheet('S').set(`B${r}`, r);
    const bytes = withParts(wb.build(), (p) => {
      const path = 'xl/worksheets/sheet1.xml';
      p[path] = p[path]!.replace('</mergeCells>', '</mergeCells><conditionalFormatting sqref="B2:B20"><cfRule type="expression" priority="1"><formula>B2&gt;10</formula></cfRule></conditionalFormatting>');
    });
    const { op, save } = await edit(bytes);
    op({ type: 'xlsx.insert', sheet: 0, axis: 'col', at: 1, count: 1 });
    const { wb: out, bytes: saved } = await save();
    const s = out.sheets[0]!;
    expect(s.merges).toEqual([{ r1: 0, c1: 0, r2: 0, c2: 4 }]);
    expect(s.conditionalFormats[0]!.ranges).toEqual([{ r1: 1, c1: 2, r2: 19, c2: 2 }]);
    expect(part(saved, 'xl/worksheets/sheet1.xml')).toContain('<formula>C2&gt;10</formula>');
    expect(cellAt(s.cells, 5, 2)?.value).toBe(6);
  });

  it('re-anchors conditional formats whose top-left cell is deleted, and drops those wholly deleted', async () => {
    const bytes = withParts(new WorkbookBuilder().build(), (p) =>
      afterData(
        p,
        1,
        '<conditionalFormatting sqref="A2:A10"><cfRule type="expression" priority="1"><formula>A2&gt;5</formula></cfRule></conditionalFormatting>' +
          '<conditionalFormatting sqref="C3"><cfRule type="expression" priority="2"><formula>TRUE</formula></cfRule></conditionalFormatting>' +
          '<dataValidations count="1"><dataValidation type="list" sqref="A2:A4"><formula1>$C$1:$C$3</formula1></dataValidation></dataValidations>',
      ),
    );
    const { op, save } = await edit(bytes);
    op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 1, count: 2 });
    const xml = part((await save()).bytes, 'xl/worksheets/sheet1.xml');
    expect(xml).toContain('<conditionalFormatting sqref="A2:A8"><cfRule type="expression" priority="1"><formula>A2&gt;5</formula>');
    expect(xml).not.toContain('sqref="C3"');
    expect(xml).toContain('<dataValidation type="list" sqref="A2"><formula1>$C$1:$C$1</formula1>');
  });

  it('grows and shrinks tables, naming new columns in the header row', async () => {
    const wb = new WorkbookBuilder();
    wb.sheet('S').row('A1', ['Name', 'Qty', 'Price']).row('A2', ['a', 1, 2]).row('A3', ['b', 3, 4]).table('A1:C3');
    const { op, save, session } = await edit(wb.build());
    op({ type: 'xlsx.insert', sheet: 0, axis: 'col', at: 1, count: 1 });
    let out = await save();
    let t = out.wb.sheets[0]!.tables[0]!;
    expect(t.ref).toEqual({ r1: 0, c1: 0, r2: 2, c2: 3 });
    expect(t.columns.map((c) => c.name)).toEqual(['Name', 'Column1', 'Qty', 'Price']);
    expect(cellAt(out.wb.sheets[0]!.cells, 0, 1)?.value).toBe('Column1');
    expect(part(out.bytes, 'xl/tables/table1.xml')).toContain('<autoFilter ref="A1:D3"');
    op({ type: 'xlsx.delete', sheet: 0, axis: 'col', at: 2, count: 2 });
    op({ type: 'xlsx.insert', sheet: 0, axis: 'row', at: 2, count: 1 });
    out = await save();
    t = out.wb.sheets[0]!.tables[0]!;
    expect(t.ref).toEqual({ r1: 0, c1: 0, r2: 3, c2: 1 });
    expect(t.columns.map((c) => c.name)).toEqual(['Name', 'Column1']);
    expect(part(out.bytes, 'xl/tables/table1.xml')).toContain('<tableColumns count="2">');
    expect(() => op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 0, count: 1 })).toThrow(/header row of table/);
    expect(session.getState().model.structure).toHaveLength(3);
  });
});

describe('workbook parts', () => {
  it('shifts defined names, print titles, hyperlinks, autofilters, notes, threaded comments, drawings and charts', async () => {
    const wb = new WorkbookBuilder();
    wb.sheet('Data').set('A1', 'h').set('A5', 'x').set('A9', 'y');
    wb.sheet('Other').set('A1', 'link');
    const bytes = withParts(wb.build(), (p) => {
      p['xl/workbook.xml'] = p['xl/workbook.xml']!.replace(
        '</sheets>',
        '</sheets><definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">Data!$A$1:$C$9</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">Data!$1:$2</definedName><definedName name="Gone">Data!$A$3</definedName></definedNames>',
      );
      afterData(p, 1, '<autoFilter ref="A1:C9"/><hyperlinks><hyperlink ref="A5" location="Data!A9" display="y"/><hyperlink ref="A3" location="Data!A1"/></hyperlinks><legacyDrawing r:id="rIdV"/>');
      afterData(p, 2, '<hyperlinks><hyperlink ref="A1" location="\'Data\'!A9"/><hyperlink ref="A2" location="Data!A3"/><hyperlink ref="A3" r:id="rIdW" location="Data!A3"/></hyperlinks>');
      p['xl/comments1.xml'] = '<?xml version="1.0"?><comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors><author>me</author></authors><commentList><comment ref="A5" authorId="0"><text><t>keep</t></text></comment><comment ref="A3" authorId="0"><text><t>gone</t></text></comment></commentList></comments>';
      p['xl/drawings/vmlDrawing1.vml'] =
        '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel"><v:shape id="_x0000_s1"><x:ClientData ObjectType="Note"><x:Anchor>1, 15, 3, 2, 3, 15, 7, 4</x:Anchor><x:Row>4</x:Row><x:Column>0</x:Column></x:ClientData></v:shape><v:shape id="_x0000_s2"><x:ClientData ObjectType="Note"><x:Anchor>1, 15, 1, 2, 3, 15, 5, 4</x:Anchor><x:Row>2</x:Row><x:Column>0</x:Column></x:ClientData></v:shape></xml>';
      p['xl/threadedComments/threadedComment1.xml'] = '<?xml version="1.0"?><ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"><threadedComment ref="A9" id="{1}"><text>t</text></threadedComment><threadedComment ref="A3" id="{2}"><text>u</text></threadedComment></ThreadedComments>';
      p['xl/drawings/drawing1.xml'] =
        '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"><xdr:twoCellAnchor><xdr:from><xdr:col>1</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>2</xdr:row><xdr:rowOff>500</xdr:rowOff></xdr:from><xdr:to><xdr:col>4</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>9</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to></xdr:twoCellAnchor></xdr:wsDr>';
      p['xl/charts/chart1.xml'] = '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:val><c:numRef><c:f>Data!$B$2:$B$9</c:f></c:numRef></c:val></c:chartSpace>';
      addRels(p, 'xl/worksheets/_rels/sheet1.xml.rels', rel('rIdC', 'comments', '../comments1.xml') + rel('rIdV', 'vmlDrawing', '../drawings/vmlDrawing1.vml') + rel('rIdD', 'drawing', '../drawings/drawing1.xml') + '<Relationship Id="rIdT" Type="http://schemas.microsoft.com/office/2017/10/relationships/threadedComment" Target="../threadedComments/threadedComment1.xml"/>');
    });
    const { op, save } = await edit(bytes);
    op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 2, count: 1 });
    const out = (await save()).bytes;
    const wbXml = part(out, 'xl/workbook.xml');
    expect(wbXml).toContain('localSheetId="0">Data!$A$1:$C$8</definedName>');
    expect(wbXml).toContain('localSheetId="0">Data!$1:$2</definedName>');
    expect(wbXml).toContain('<definedName name="Gone">#REF!</definedName>');
    const s1 = part(out, 'xl/worksheets/sheet1.xml');
    expect(s1).toContain('<autoFilter ref="A1:C8"/>');
    expect(s1).toContain('<hyperlinks><hyperlink ref="A4" location="Data!A8" display="y"/></hyperlinks>');
    expect(part(out, 'xl/worksheets/sheet2.xml')).toContain(`location="'Data'!A8"`);
    // Links into the deleted row: an internal one goes, a web link loses its location.
    expect(part(out, 'xl/worksheets/sheet2.xml')).toContain('<hyperlinks><hyperlink ref="A1" location="\'Data\'!A8"/><hyperlink ref="A3" r:id="rIdW"/></hyperlinks>');
    const comments = part(out, 'xl/comments1.xml');
    expect(comments).toContain('<comment ref="A4" authorId="0">');
    expect(comments).not.toContain('gone');
    const vml = part(out, 'xl/drawings/vmlDrawing1.vml');
    expect(vml).toContain('<x:Row>3</x:Row>');
    expect(vml).not.toContain('_x0000_s2');
    expect(vml).toMatch(/<x:Anchor>\s*1, 15, 2, 2, 3, 15, 6, 4<\/x:Anchor>/);
    const threaded = part(out, 'xl/threadedComments/threadedComment1.xml');
    expect(threaded).toContain('ref="A8"');
    expect(threaded).not.toContain('{2}');
    const drawing = part(out, 'xl/drawings/drawing1.xml');
    expect(drawing).toContain('<xdr:from><xdr:col>1</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>2</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>');
    expect(drawing).toContain('<xdr:row>8</xdr:row>');
    expect(part(out, 'xl/charts/chart1.xml')).toContain('<c:f>Data!$B$2:$B$8</c:f>');
  });

  it('copies untouched parts byte for byte', async () => {
    const wb = new WorkbookBuilder();
    wb.sheet('A').set('A1', 1);
    wb.sheet('B').set('A1', 2);
    const bytes = wb.build();
    const { op, save } = await edit(bytes);
    op({ type: 'xlsx.insert', sheet: 0, axis: 'row', at: 0, count: 1 });
    const out = (await save()).bytes;
    expect(part(out, 'xl/worksheets/sheet2.xml')).toBe(part(bytes, 'xl/worksheets/sheet2.xml'));
    expect(part(out, 'xl/styles.xml')).toBe(part(bytes, 'xl/styles.xml'));
  });
});

describe('hiding and showing', () => {
  it('hides rows and columns, with or without entries, and shows them again', async () => {
    const wb = new WorkbookBuilder();
    wb.sheet('S').set('A1', 1).set('A3', 3).width('C', 20);
    const { op, save } = await edit(wb.build());
    op({ type: 'xlsx.hide', sheet: 0, axis: 'row', at: 1, count: 3 });
    op({ type: 'xlsx.hide', sheet: 0, axis: 'col', at: 1, count: 3 });
    let s = (await save()).wb.sheets[0]!;
    expect([1, 2, 3].map((r) => s.rows.get(r)?.hidden)).toEqual([true, true, true]);
    expect(s.rows.get(0)?.hidden).toBeFalsy();
    expect([1, 2, 3].map((c) => s.cols.get(c)?.hidden)).toEqual([true, true, true]);
    expect(cellAt(s.cells, 2, 0)?.value).toBe(3);
    op({ type: 'xlsx.unhide', sheet: 0, axis: 'row', at: 2, count: 1 });
    op({ type: 'xlsx.unhide', sheet: 0, axis: 'col', at: 0, count: 3 });
    const saved = await save();
    s = saved.wb.sheets[0]!;
    expect([1, 2, 3].map((r) => !!s.rows.get(r)?.hidden)).toEqual([true, false, true]);
    expect([1, 2, 3].map((c) => !!s.cols.get(c)?.hidden)).toEqual([false, false, true]);
    expect(part(saved.bytes, 'xl/worksheets/sheet1.xml')).toMatch(/<cols><col min="2" max="2" width="[\d.]+"\/><col min="3" max="3" width="20" customWidth="1"\/><col min="4" max="4" width="[\d.]+" hidden="1"\/><\/cols>/);
  });
});

describe('long adversarial input', () => {
  it('handles attributes padded with many spaces in linear time', async () => {
    const bytes = withParts(new WorkbookBuilder().build(), (p) => {
      const path = 'xl/worksheets/sheet1.xml';
      p[path] = p[path]!.replace('<sheetData>', `<cols><col min="2" max="2" width="12"${' '.repeat(200_000)}/></cols><sheetData>`);
    });
    // Each try edits a fresh session and times only the edits and the save.
    await expectWithin(1500, async () => {
      const { op, save } = await edit(bytes);
      const t = performance.now();
      op({ type: 'xlsx.hide', sheet: 0, axis: 'col', at: 1, count: 1 });
      op({ type: 'xlsx.insert', sheet: 0, axis: 'col', at: 0, count: 1 });
      const out = await save();
      const took = performance.now() - t;
      expect(out.wb.sheets[0]!.cols.get(2)?.hidden).toBe(true);
      return took;
    });
  });
});

describe('loading', () => {
  it('refuses row and column changes until the engine has loaded, then takes them', async () => {
    const bytes = new WorkbookBuilder().build();
    const file = openXlsxForEditing(bytes);
    const session = createEditSession(file.driver, bytes, file.model);
    expect(() => session.dispatch({ type: 'xlsx.insert', sheet: 0, axis: 'row', at: 0, count: 1 })).toThrow(XlsxEditError);
    await file.ready();
    session.dispatch({ type: 'xlsx.insert', sheet: 0, axis: 'row', at: 0, count: 1 });
    expect(session.getState().model.structure).toHaveLength(1);
  });
});

describe('frozen panes (XE1G)', () => {
  const frozen = (rows: number, cols: number) => {
    const wb = new WorkbookBuilder();
    const s = wb.sheet('S').freeze(rows, cols);
    for (let r = 1; r <= 8; r++) s.set(`A${r}`, r);
    return wb.build();
  };
  const pane = (bytes: Uint8Array) => /<pane\b[^>]*\/>/.exec(part(bytes, 'xl/worksheets/sheet1.xml'))?.[0];

  it('freezes rows inserted inside the frozen area, and not those inserted below it', async () => {
    const { op, save } = await edit(frozen(2, 0));
    op({ type: 'xlsx.insert', sheet: 0, axis: 'row', at: 1, count: 2 });
    let out = await save();
    expect(out.wb.sheets[0]!.frozenRows).toBe(4);
    expect(pane(out.bytes)).toBe('<pane ySplit="4" topLeftCell="A5" activePane="bottomRight" state="frozen"/>');
    op({ type: 'xlsx.insert', sheet: 0, axis: 'row', at: 4, count: 1 });
    out = await save();
    expect(out.wb.sheets[0]!.frozenRows).toBe(4);
    expect(pane(out.bytes)).toContain('topLeftCell="A6"');
  });

  it('unfreezes deleted rows and columns, merging panes when an axis has none left', async () => {
    const { op, save } = await edit(frozen(3, 2));
    op({ type: 'xlsx.delete', sheet: 0, axis: 'col', at: 1, count: 3 });
    let out = await save();
    expect([out.wb.sheets[0]!.frozenCols, out.wb.sheets[0]!.frozenRows]).toEqual([1, 3]);
    expect(pane(out.bytes)).toBe('<pane xSplit="1" ySplit="3" topLeftCell="B4" activePane="bottomRight" state="frozen"/>');
    op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 0, count: 3 });
    out = await save();
    expect([out.wb.sheets[0]!.frozenCols, out.wb.sheets[0]!.frozenRows]).toEqual([1, 0]);
    expect(pane(out.bytes)).toBe('<pane xSplit="1" topLeftCell="B1" activePane="topRight" state="frozen"/>');
    op({ type: 'xlsx.delete', sheet: 0, axis: 'col', at: 0, count: 1 });
    out = await save();
    expect(pane(out.bytes)).toBeUndefined();
    expect(out.wb.sheets[0]!.frozenCols).toBe(0);
  });

  it('keeps one selection per pane when panes merge', async () => {
    const bytes = withParts(frozen(2, 0), (p) => {
      const path = 'xl/worksheets/sheet1.xml';
      p[path] = p[path]!.replace(/<sheetView\b[^>]*>[\s\S]*?<\/sheetView>|<sheetView\b[^>]*\/>/, '<sheetView workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/><selection activeCell="A1" sqref="A1"/><selection pane="bottomLeft" activeCell="A5" sqref="A5"/></sheetView>');
      if (!p[path]!.includes('<sheetViews>')) p[path] = p[path]!.replace('<sheetFormatPr', '<sheetViews><sheetView workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/><selection activeCell="A1" sqref="A1"/><selection pane="bottomLeft" activeCell="A5" sqref="A5"/></sheetView></sheetViews><sheetFormatPr');
    });
    const { op, save } = await edit(bytes);
    op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 0, count: 2 });
    const xml = part((await save()).bytes, 'xl/worksheets/sheet1.xml');
    expect(xml).toContain('<sheetView workbookViewId="0"><selection activeCell="A3" sqref="A3"/></sheetView>');
  });
});

describe('extension ranges, controls and objects (XE1G)', () => {
  const x14 = 'xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"';
  const sparklines = (sheet: string) =>
    `<extLst><ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}" ${x14}><x14:sparklineGroups><x14:sparklineGroup displayEmptyCellsAs="gap"><x14:sparklines>` +
    `<x14:sparkline><xm:f>${sheet}!A2:E2</xm:f><xm:sqref>F2</xm:sqref></x14:sparkline>` +
    `<x14:sparkline><xm:f>${sheet}!A3:E3</xm:f><xm:sqref>F3</xm:sqref></x14:sparkline>` +
    `</x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>`;

  it('moves sparklines with their cells, drops those whose cell is deleted, and turns lost data into #REF!', async () => {
    const wb = new WorkbookBuilder();
    wb.sheet('Data').row('A2', [1, 2, 3, 4, 5]).row('A3', [5, 4, 3, 2, 1]);
    wb.sheet('Other').set('A1', 'x');
    const bytes = withParts(wb.build(), (p) => {
      p['xl/worksheets/sheet1.xml'] = p['xl/worksheets/sheet1.xml']!.replace('</worksheet>', `${sparklines('Data')}</worksheet>`);
      p['xl/worksheets/sheet2.xml'] = p['xl/worksheets/sheet2.xml']!.replace('</worksheet>', `${sparklines('Data')}</worksheet>`);
    });
    const { op, save } = await edit(bytes);
    op({ type: 'xlsx.insert', sheet: 0, axis: 'row', at: 0, count: 1 });
    let out = (await save()).bytes;
    let s1 = part(out, 'xl/worksheets/sheet1.xml');
    expect(s1).toContain('<x14:sparkline><xm:f>Data!A3:E3</xm:f><xm:sqref>F3</xm:sqref></x14:sparkline>');
    expect(s1).toContain('<x14:sparkline><xm:f>Data!A4:E4</xm:f><xm:sqref>F4</xm:sqref></x14:sparkline>');
    // Another sheet's sparklines read the same data: their data moves, their cells stay.
    let s2 = part(out, 'xl/worksheets/sheet2.xml');
    expect(s2).toContain('<xm:f>Data!A3:E3</xm:f><xm:sqref>F2</xm:sqref>');

    // Deleting row 3 (the first sparkline's cell and data): it goes; the other sheet's shows #REF!.
    op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 2, count: 1 });
    out = (await save()).bytes;
    s1 = part(out, 'xl/worksheets/sheet1.xml');
    expect(s1.match(/<x14:sparkline>/g)).toHaveLength(1);
    expect(s1).toContain('<xm:f>Data!A3:E3</xm:f><xm:sqref>F3</xm:sqref>');
    s2 = part(out, 'xl/worksheets/sheet2.xml');
    expect(s2).toContain('<xm:f>#REF!</xm:f><xm:sqref>F2</xm:sqref>');

    // The last one gone: the group, the extension and the list go too.
    op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 2, count: 1 });
    s1 = part((await save()).bytes, 'xl/worksheets/sheet1.xml');
    expect(s1).not.toContain('extLst');
  });

  it('moves x14 ignored errors and drops an unknown extension that loses its range', async () => {
    const wb = new WorkbookBuilder();
    wb.sheet('S').set('A1', 1);
    const bytes = withParts(wb.build(), (p) => {
      p['xl/worksheets/sheet1.xml'] = p['xl/worksheets/sheet1.xml']!.replace(
        '</worksheet>',
        `<extLst><ext uri="{01252117-D84E-4E92-8308-4BE1C098FCBB}" ${x14}><x14:ignoredErrors><x14:ignoredError numberStoredAsText="1"><xm:sqref>B4:B9</xm:sqref></x14:ignoredError></x14:ignoredErrors></ext>` +
          `<ext uri="{UNKNOWN}" ${x14}><x99:thing xmlns:x99="urn:x"><xm:f>S!$C$2</xm:f><xm:sqref>C2</xm:sqref></x99:thing></ext>` +
          `<ext uri="{KEEP}" ${x14}><x99:thing xmlns:x99="urn:x"><xm:f>S!$C$9</xm:f><xm:sqref>C9</xm:sqref></x99:thing></ext></extLst></worksheet>`,
      );
    });
    const { op, save } = await edit(bytes);
    op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 1, count: 2 });
    const xml = part((await save()).bytes, 'xl/worksheets/sheet1.xml');
    expect(xml).toContain('<xm:sqref>B2:B7</xm:sqref>');
    expect(xml).not.toContain('{UNKNOWN}');
    expect(xml).toContain('<xm:f>S!$C$7</xm:f><xm:sqref>C7</xm:sqref>');
  });

  it('moves form control and OLE object anchors and their linked cells; a link into deleted cells is removed', async () => {
    const wb = new WorkbookBuilder();
    wb.sheet('S').set('A1', 1).set('B5', true).set('B9', true);
    const anchor = (row: number) =>
      `<anchor moveWithCells="1"><from><xdr:col>2</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></from><to><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row + 1}</xdr:row><xdr:rowOff>0</xdr:rowOff></to></anchor>`;
    const bytes = withParts(wb.build(), (p) => {
      const path = 'xl/worksheets/sheet1.xml';
      p[path] = p[path]!
        .replace('<worksheet ', '<worksheet xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ')
        .replace(
          '</worksheet>',
          `<oleObjects><oleObject progId="Package" shapeId="1026" r:id="rIdO"><objectPr defaultSize="0" r:id="rIdO">${anchor(7)}</objectPr></oleObject></oleObjects>` +
            `<controls><control shapeId="1025" r:id="rIdP" name="Check Box 1"><controlPr defaultSize="0" linkedCell="$B$9">${anchor(8)}</controlPr></control>` +
            `<control shapeId="1027" r:id="rIdQ" name="Check Box 2"><controlPr defaultSize="0" linkedCell="$B$5">${anchor(4)}</controlPr></control></controls></worksheet>`,
        );
      p['xl/ctrlProps/ctrlProp1.xml'] = '<formControlPr xmlns="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" objectType="CheckBox" fmlaLink="$B$9"/>';
      p['xl/ctrlProps/ctrlProp2.xml'] = '<formControlPr xmlns="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" objectType="CheckBox" fmlaLink="$B$5"/>';
      p['xl/drawings/vmlDrawing1.vml'] =
        '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel"><v:shape id="_x0000_s1025"><x:ClientData ObjectType="Checkbox"><x:Anchor>2, 0, 8, 0, 3, 0, 9, 0</x:Anchor><x:FmlaLink>$B$9</x:FmlaLink></x:ClientData></v:shape><v:shape id="_x0000_s1027"><x:ClientData ObjectType="Checkbox"><x:Anchor>2, 0, 4, 0, 3, 0, 5, 0</x:Anchor><x:FmlaLink>$B$5</x:FmlaLink></x:ClientData></v:shape></xml>';
      addRels(
        p,
        'xl/worksheets/_rels/sheet1.xml.rels',
        '<Relationship Id="rIdP" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/ctrlProp" Target="../ctrlProps/ctrlProp1.xml"/><Relationship Id="rIdQ" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/ctrlProp" Target="../ctrlProps/ctrlProp2.xml"/>' +
          rel('rIdV', 'vmlDrawing', '../drawings/vmlDrawing1.vml'),
      );
    });
    const { op, save } = await edit(bytes);
    op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 3, count: 2 });
    const out = (await save()).bytes;
    const xml = part(out, 'xl/worksheets/sheet1.xml');
    expect(xml).toContain('<objectPr defaultSize="0" r:id="rIdO"><anchor moveWithCells="1"><from><xdr:col>2</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>5</xdr:row>');
    expect(xml).toContain('<controlPr defaultSize="0" linkedCell="$B$7"><anchor moveWithCells="1"><from><xdr:col>2</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>6</xdr:row>');
    expect(xml).toContain('<controlPr defaultSize="0"><anchor');
    expect(part(out, 'xl/ctrlProps/ctrlProp1.xml')).toContain('fmlaLink="$B$7"');
    expect(part(out, 'xl/ctrlProps/ctrlProp2.xml')).not.toContain('fmlaLink');
    const vml = part(out, 'xl/drawings/vmlDrawing1.vml');
    expect(vml).toContain('<x:FmlaLink>$B$7</x:FmlaLink>');
    expect(vml.match(/FmlaLink/g)).toHaveLength(2);
  });

  it('moves PivotTables whole, and refuses to cut through one or delete all of its source', async () => {
    const wb = new WorkbookBuilder();
    wb.sheet('Report').set('A1', 'r');
    wb.sheet('Data').row('A1', ['k', 'v']).row('A2', ['a', 1]).row('A3', ['b', 2]);
    const bytes = withParts(wb.build(), (p) => {
      p['xl/pivotTables/pivotTable1.xml'] =
        '<pivotTableDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" name="PivotTable1" cacheId="1"><location ref="B5:C8" firstHeaderRow="1" firstDataRow="1" firstDataCol="1" rowPageCount="1" colPageCount="1"/></pivotTableDefinition>';
      p['xl/pivotCache/pivotCacheDefinition1.xml'] = '<pivotCacheDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cacheSource type="worksheet"><worksheetSource ref="A1:B3" sheet="Data"/></cacheSource></pivotCacheDefinition>';
      addRels(p, 'xl/worksheets/_rels/sheet1.xml.rels', rel('rIdPv', 'pivotTable', '../pivotTables/pivotTable1.xml'));
      addRels(p, 'xl/_rels/workbook.xml.rels', rel('rIdPc', 'pivotCacheDefinition', 'pivotCache/pivotCacheDefinition1.xml'));
    });
    const { op, save, session } = await edit(bytes);
    // Inside it, or into its page field (row 3) and the blank row under it.
    expect(() => op({ type: 'xlsx.insert', sheet: 0, axis: 'row', at: 6, count: 1 })).toThrow(/part of PivotTable PivotTable1/);
    expect(() => op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 2, count: 1 })).toThrow(/PivotTable1/);
    expect(() => op({ type: 'xlsx.delete', sheet: 0, axis: 'col', at: 2, count: 1 })).toThrow(/PivotTable1/);
    expect(() => op({ type: 'xlsx.delete', sheet: 1, axis: 'row', at: 0, count: 3 })).toThrow(/source data of a PivotTable/);
    expect(session.getState().model.structure ?? []).toEqual([]);
    op({ type: 'xlsx.insert', sheet: 0, axis: 'row', at: 0, count: 2 });
    op({ type: 'xlsx.insert', sheet: 0, axis: 'col', at: 0, count: 1 });
    op({ type: 'xlsx.insert', sheet: 1, axis: 'row', at: 2, count: 1 });
    const out = (await save()).bytes;
    expect(part(out, 'xl/pivotTables/pivotTable1.xml')).toContain('<location ref="C7:D10"');
    expect(part(out, 'xl/pivotCache/pivotCacheDefinition1.xml')).toContain('<worksheetSource ref="A1:B4" sheet="Data"/>');
  });

  it('leaves external link caches and references into other workbooks alone', async () => {
    const wb = new WorkbookBuilder();
    wb.sheet('Sheet1').set('A1', 1).set('B1', { formula: '[1]Sheet1!A5+A5', result: 0 });
    const link = '<externalLink xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><externalBook><sheetNames><sheetName val="Sheet1"/></sheetNames><sheetDataSet><sheetData sheetId="0"><row r="5"><cell r="A5"><v>7</v></cell></row></sheetData></sheetDataSet></externalBook></externalLink>';
    const bytes = withParts(wb.build(), (p) => {
      p['xl/externalLinks/externalLink1.xml'] = link;
      addRels(p, 'xl/_rels/workbook.xml.rels', rel('rIdX', 'externalLink', 'externalLinks/externalLink1.xml'));
    });
    const { op, save } = await edit(bytes);
    op({ type: 'xlsx.insert', sheet: 0, axis: 'row', at: 0, count: 3 });
    const out = await save();
    expect(cellAt(out.wb.sheets[0]!.cells, 3, 1)?.formula).toBe('[1]Sheet1!A5+A8');
    expect(part(out.bytes, 'xl/externalLinks/externalLink1.xml')).toBe(link);
  });
});

describe('table edge cases (XE1C)', () => {
  /** Sales!A1:C4 (Name, Qty, Price, with a total row), and formulas on another sheet that read it. */
  const sales = (totals = true) => {
    const wb = new WorkbookBuilder();
    wb.sheet('Sales').row('A1', ['Name', 'Qty', 'Price']).row('A2', ['a', 1, 2]).row('A3', ['b', 3, 4]).row('A4', ['Total', { formula: 'SUBTOTAL(109,Sales[Qty])', result: 4 }]).table('A1:C4', { name: 'Sales', totals });
    wb.sheet('Sum')
      .set('A1', { formula: 'SUM(Sales[Qty])', result: 4 })
      .set('A2', { formula: 'SUM(Sales[Price])', result: 6 })
      .set('A3', { formula: 'ROWS(Sales)', result: 2 })
      .set('A4', { formula: 'SUM(Sales[[Qty]:[Price]])', result: 10 });
    return wb;
  };
  const tableType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml';

  it('removes the table when all its rows are deleted, and turns references to it into #REF!', async () => {
    const wb = sales();
    wb.name('Qtys', 'Sales[Qty]');
    const { op, save } = await edit(wb.build());
    op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 0, count: 4 });
    const out = await save();
    expect(out.wb.sheets[0]!.tables).toEqual([]);
    expect(has(out.bytes, 'xl/tables/table1.xml')).toBe(false);
    const sheet = part(out.bytes, 'xl/worksheets/sheet1.xml');
    expect(sheet).not.toContain('tablePart');
    expect(part(out.bytes, 'xl/worksheets/_rels/sheet1.xml.rels')).not.toContain('table1.xml');
    expect(part(out.bytes, '[Content_Types].xml')).not.toContain(tableType);
    const f = [0, 1, 2, 3].map((r) => cellAt(out.wb.sheets[1]!.cells, r, 0));
    expect(f.map((c) => c?.formula)).toEqual(['SUM(#REF!)', 'SUM(#REF!)', 'ROWS(#REF!)', 'SUM(#REF!)']);
    expect(f[0]?.text).toBe('#REF!');
    expect(part(out.bytes, 'xl/workbook.xml')).toContain('<definedName name="Qtys">#REF!</definedName>');
  });

  it('removes the table when all its columns are deleted', async () => {
    const { op, save } = await edit(sales().build());
    op({ type: 'xlsx.delete', sheet: 0, axis: 'col', at: 0, count: 3 });
    const out = await save();
    expect(out.wb.sheets[0]!.tables).toEqual([]);
    expect(has(out.bytes, 'xl/tables/table1.xml')).toBe(false);
    expect(cellAt(out.wb.sheets[1]!.cells, 0, 0)?.formula).toBe('SUM(#REF!)');
  });

  it('turns totals off when the total row is deleted', async () => {
    const { op, save } = await edit(sales().build());
    op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 3, count: 1 });
    const out = await save();
    const t = out.wb.sheets[0]!.tables[0]!;
    expect(t.ref).toEqual({ r1: 0, c1: 0, r2: 2, c2: 2 });
    expect(t.totalsRowCount).toBe(0);
    const xml = part(out.bytes, 'xl/tables/table1.xml');
    expect(xml).not.toContain('totalsRowCount');
    expect(xml).toContain('<autoFilter ref="A1:C3"');
    expect(cellAt(out.wb.sheets[1]!.cells, 0, 0)?.formula).toBe('SUM(Sales[Qty])');
  });

  it('grows the AutoFilter with rows inserted at the total row (XE1H-1)', async () => {
    const { op, save } = await edit(sales().build());
    op({ type: 'xlsx.insert', sheet: 0, axis: 'row', at: 3, count: 1 });
    const out = await save();
    expect(out.wb.sheets[0]!.tables[0]!.ref).toEqual({ r1: 0, c1: 0, r2: 4, c2: 2 });
    expect(part(out.bytes, 'xl/tables/table1.xml')).toContain('<autoFilter ref="A1:C4"');
  });

  it('keeps one data row when all of them are deleted', async () => {
    const wb = sales(false);
    wb.sheet('Sales').set('A6', 'below');
    const { op, save } = await edit(wb.build());
    op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 1, count: 3 });
    const out = await save();
    const t = out.wb.sheets[0]!.tables[0]!;
    expect(t.ref).toEqual({ r1: 0, c1: 0, r2: 1, c2: 2 });
    expect(part(out.bytes, 'xl/tables/table1.xml')).toContain('<autoFilter ref="A1:C2"');
  });

  it('refuses to leave a table with a total row and no data, or to take another table\'s row', async () => {
    const { op, session } = await edit(sales().build());
    expect(() => op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 1, count: 2 })).toThrow(/needs at least one row of data. Turn off its total row/);
    const wb = sales(false);
    wb.sheet('Sales').row('A5', ['k']).row('A6', ['x']).table('A5:A6', { name: 'Next' });
    const two = await edit(wb.build());
    expect(() => two.op({ type: 'xlsx.delete', sheet: 0, axis: 'row', at: 1, count: 3 })).toThrow(/belongs to table Next/);
    expect(session.getState().model.structure ?? []).toEqual([]);
  });

  it('turns structured references to a deleted column into #REF!, everywhere', async () => {
    const wb = sales(false);
    const bytes = withParts(wb.build(), (p) => {
      p['xl/tables/table1.xml'] = p['xl/tables/table1.xml']!.replace(
        '<tableColumn id="3" name="Price"/>',
        '<tableColumn id="3" name="Price"/><tableColumn id="4" name="Cost"><calculatedColumnFormula>Sales[[#This Row],[Qty]]*Sales[[#This Row],[Price]]</calculatedColumnFormula></tableColumn><tableColumn id="5" name="Each"><calculatedColumnFormula>[@Price]</calculatedColumnFormula></tableColumn>',
      ).replace('ref="A1:C4"', 'ref="A1:E4"').replace('count="3"', 'count="5"');
      // Cells inside the table, written as Excel writes them and as typed.
      p['xl/worksheets/sheet1.xml'] = p['xl/worksheets/sheet1.xml']!
        .replace('</row><row r="3">', '<c r="D2"><f>Sales[[#This Row],[Qty]]*Sales[[#This Row],[Price]]</f><v>2</v></c><c r="E2"><f>[@Price]</f><v>2</v></c></row><row r="3">');
      // The fixture edits above must have landed.
      expect(p['xl/worksheets/sheet1.xml']).toContain('<c r="E2"><f>[@Price]</f>');
      expect(p['xl/tables/table1.xml']).toContain('ref="A1:E4"');
      expect(p['xl/tables/table1.xml']).toContain('name="Each"');
    });
    const { op, save, session } = await edit(bytes);
    session.dispatch({ type: 'xlsx.setCells', sheet: 0, cells: [[2, 4, { kind: 'formula', formula: '[@Price]+1' }]] });
    op({ type: 'xlsx.delete', sheet: 0, axis: 'col', at: 2, count: 1 });
    const out = await save();
    const t = out.wb.sheets[0]!.tables[0]!;
    expect(t.columns.map((c) => c.name)).toEqual(['Name', 'Qty', 'Cost', 'Each']);
    const table = part(out.bytes, 'xl/tables/table1.xml');
    expect(table).toContain('<calculatedColumnFormula>Sales[[#This Row],[Qty]]*#REF!</calculatedColumnFormula>');
    expect(table).toContain('<calculatedColumnFormula>#REF!</calculatedColumnFormula>');
    const s0 = out.wb.sheets[0]!.cells;
    expect(cellAt(s0, 1, 2)?.formula).toBe('Sales[[#This Row],[Qty]]*#REF!');
    expect(cellAt(s0, 1, 3)?.formula).toBe('#REF!');
    expect(cellAt(s0, 2, 3)?.formula).toBe('#REF!+1');
    const s1 = out.wb.sheets[1]!.cells;
    expect([0, 1, 2, 3].map((r) => cellAt(s1, r, 0)?.formula)).toEqual(['SUM(Sales[Qty])', 'SUM(#REF!)', 'ROWS(Sales)', 'SUM(Sales[[Qty]:[Qty]])']);
  });
});

describe('formulas that lose a reference (XE1H)', () => {
  it('replace an empty cached value instead of adding a second <v>', async () => {
    const wb = new WorkbookBuilder();
    wb.sheet('S').set('A1', 1).set('B1', 2).set('C1', { formula: 'A1+B1' });
    // An empty cached value, as Apache POI writes it.
    const bytes = withParts(wb.build(), (p) => {
      p['xl/worksheets/sheet1.xml'] = p['xl/worksheets/sheet1.xml']!.replace(/<f>A1\+B1<\/f>(<v>[^<]*<\/v>)?/, '<f>A1+B1</f><v/>');
    });
    expect(part(bytes, 'xl/worksheets/sheet1.xml')).toContain('<f>A1+B1</f><v/>');
    const { op, save } = await edit(bytes);
    op({ type: 'xlsx.delete', sheet: 0, axis: 'col', at: 0, count: 1 });
    const out = await save();
    const xml = part(out.bytes, 'xl/worksheets/sheet1.xml');
    expect(xml).toContain('<c t="e" r="B1"><f>#REF!+A1</f><v>#REF!</v></c>');
  });
});
