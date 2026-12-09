import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { parseXlsx } from '../src';
import { columnLetters } from '../src/xlsx/parse';
import { findDefinedName, formatReference, MAX_COLS, MAX_ROWS, parseAreaRef, parseReference, quoteSheetName, resolveGoTo, splitSheetPrefix } from '../src/xlsx/names';
import { forEachCellIn, selectionStats } from '../src/xlsx/aggregate';
import { packCells } from '../src/xlsx/cells';
import type { Cell } from '../src/xlsx/types';

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

/** A workbook with the given sheets (all empty but A1) and `<definedNames>` body. */
function workbook(sheets: Array<{ name: string; state?: string; missing?: boolean }>, names: string): Uint8Array {
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8(
      `<workbook ${NS}><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"${s.state ? ` state="${s.state}"` : ''}/>`).join('')}</sheets><definedNames>${names}</definedNames></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/s${i + 1}.xml"/>`).join('')}</Relationships>`,
    ),
  };
  sheets.forEach((s, i) => {
    if (!s.missing) files[`xl/worksheets/s${i + 1}.xml`] = strToU8(`<worksheet ${NS}><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`);
  });
  return zipSync(files);
}

describe('parseAreaRef', () => {
  it('reads cells, ranges, whole columns and whole rows', () => {
    expect(parseAreaRef('B3')).toEqual({ r1: 2, c1: 1, r2: 2, c2: 1 });
    expect(parseAreaRef('$c$4:a1')).toEqual({ r1: 0, c1: 0, r2: 3, c2: 2 });
    expect(parseAreaRef('C:E')).toEqual({ r1: 0, c1: 2, r2: MAX_ROWS - 1, c2: 4 });
    expect(parseAreaRef('$5:2')).toEqual({ r1: 1, c1: 0, r2: 4, c2: MAX_COLS - 1 });
    expect(parseAreaRef('XFD1048576')).toEqual({ r1: MAX_ROWS - 1, c1: MAX_COLS - 1, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 });
  });

  it('refuses what is not a reference or lies outside the grid', () => {
    for (const bad of ['', 'A', '5', 'A0', 'XFE1', 'A1048577', 'ABCD1', 'A1:C', 'A:3', '1A', 'A1B', 'A1:', 'Totals', '$', 'A 1']) expect(parseAreaRef(bad), bad).toBeUndefined();
  });

  it('stays fast on long hostile input', () => {
    const t = performance.now();
    expect(parseReference(`${'A'.repeat(100_000)}1`)).toBeUndefined();
    expect(parseReference(`'${"''".repeat(50_000)}`)).toBeUndefined();
    expect(parseReference(','.repeat(100_000))).toBeUndefined();
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe('parseReference', () => {
  it('reads sheet prefixes, quoted names and several areas', () => {
    expect(parseReference('Sheet2!A1')).toEqual([{ sheet: 'Sheet2', range: { r1: 0, c1: 0, r2: 0, c2: 0 } }]);
    expect(parseReference("'Q1 ''24'!B2:B9")).toEqual([{ sheet: "Q1 '24", range: { r1: 1, c1: 1, r2: 8, c2: 1 } }]);
    expect(parseReference("=('My, sheet'!$A$1,C3:D4)")).toEqual([
      { sheet: 'My, sheet', range: { r1: 0, c1: 0, r2: 0, c2: 0 } },
      { range: { r1: 2, c1: 2, r2: 3, c2: 3 } },
    ]);
  });

  it('refuses 3-D, external and malformed prefixes', () => {
    for (const bad of ['Sheet1:Sheet3!A1', '[1]Sheet1!A1', "'Sheet1!A1", '!A1', 'Sheet1!', 'A1,,B2', '#REF!', 'OFFSET(A1,0,0)']) expect(parseReference(bad), bad).toBeUndefined();
    expect(splitSheetPrefix("''!A1")).toBeUndefined();
  });
});

describe('formatReference / quoteSheetName', () => {
  it('writes ranges and quotes sheet names that need it', () => {
    expect(formatReference({ r1: 1, c1: 1, r2: 4, c2: 1 }, columnLetters)).toBe('B2:B5');
    expect(formatReference({ r1: 0, c1: 2, r2: MAX_ROWS - 1, c2: 3 }, columnLetters)).toBe('C:D');
    expect(formatReference({ r1: 4, c1: 0, r2: 4, c2: MAX_COLS - 1 }, columnLetters, 'Data')).toBe('Data!5:5');
    expect(quoteSheetName('Q1 data')).toBe("'Q1 data'");
    expect(quoteSheetName("Bob's")).toBe("'Bob''s'");
    expect(quoteSheetName('A1')).toBe("'A1'");
    expect(quoteSheetName('2024')).toBe("'2024'");
  });
});

describe('definedNames', () => {
  const bytes = workbook(
    [{ name: 'Data' }, { name: 'Gone', missing: true }, { name: 'Q1 data' }, { name: 'Secret', state: 'hidden' }],
    [
      '<definedName name="Totals">Data!$B$2:$B$5</definedName>',
      '<definedName name="Rate" comment="VAT">0.2</definedName>',
      '<definedName name="Local" localSheetId="2">\'Q1 data\'!$C$3</definedName>',
      '<definedName name="Local">Data!$A$1</definedName>',
      '<definedName name="Lost" localSheetId="1">Gone!$A$1</definedName>',
      '<definedName name="_xlnm.Print_Area" localSheetId="0">Data!$A$1:$D$20</definedName>',
      '<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Data!$A$1:$D$5</definedName>',
      '<definedName name="Split">(Data!$A$1,\'Q1 data\'!$A$1)</definedName>',
      '<definedName name="Spread">(\'Q1 data\'!$B$2,Secret!$A$1,Data!$C$3,\'Q1 data\'!$D$4)</definedName>',
      '<definedName name="HalfHidden">(Secret!$A$1,Data!$E$5)</definedName>',
      '<definedName name="Broken">#REF!</definedName>',
      '<definedName name="InSecret">Secret!$A$1</definedName>',
    ].join(''),
  );
  const wb = parseXlsx(bytes);

  it('reads workbook and sheet scope, mapping localSheetId past missing sheets', () => {
    expect(wb.sheets.map((s) => s.name)).toEqual(['Data', 'Q1 data', 'Secret']);
    const byName = (n: string, scope?: number) => wb.definedNames.find((d) => d.name === n && d.scope === scope);
    expect(byName('Totals')).toEqual({ name: 'Totals', formula: 'Data!$B$2:$B$5', hidden: false, areas: [{ sheet: 0, range: { r1: 1, c1: 1, r2: 4, c2: 1 } }] });
    expect(byName('Rate')).toMatchObject({ formula: '0.2', comment: 'VAT', areas: [] });
    expect(byName('Local', 1)?.areas).toEqual([{ sheet: 1, range: { r1: 2, c1: 2, r2: 2, c2: 2 } }]);
    expect(byName('_xlnm._FilterDatabase', 0)?.hidden).toBe(true);
    expect(byName('Broken')?.areas).toEqual([]);
    // Scoped to a sheet whose part is missing: dropped.
    expect(wb.definedNames.some((d) => d.name === 'Lost')).toBe(false);
  });

  it('prefers a sheet-scoped name on its own sheet', () => {
    expect(findDefinedName(wb.definedNames, 'local', 1)?.scope).toBe(1);
    expect(findDefinedName(wb.definedNames, 'LOCAL', 0)?.scope).toBeUndefined();
    expect(findDefinedName(wb.definedNames, 'Print_Area', 0)?.name).toBe('_xlnm.Print_Area');
    expect(findDefinedName(wb.definedNames, 'Print_Area', 1)).toBeUndefined();
  });

  it('resolves what the name box is given', () => {
    const go = (s: string, current = 0) => resolveGoTo(s, wb.sheets, wb.definedNames, current);
    expect(go('c7', 1)).toEqual({ ok: true, sheet: 1, ranges: [{ r1: 6, c1: 2, r2: 6, c2: 2 }] });
    expect(go("'q1 DATA'!A1:B2")).toEqual({ ok: true, sheet: 1, ranges: [{ r1: 0, c1: 0, r2: 1, c2: 1 }] });
    expect(go('A1,C3')).toMatchObject({ ok: true, sheet: 0, ranges: [{ r1: 0 }, { r1: 2 }] });
    expect(go('totals', 1)).toMatchObject({ ok: true, sheet: 0, ranges: [{ r1: 1, c1: 1, r2: 4, c2: 1 }], name: { name: 'Totals' } });
    expect(go('Local', 1)).toMatchObject({ ok: true, sheet: 1, ranges: [{ r1: 2, c1: 2 }] });
    expect(go("'Q1 data'!Local", 0)).toMatchObject({ ok: true, sheet: 1 });
    expect(go('Data!Local', 1)).toEqual({ ok: false, error: 'unknownName' });
    expect(go('Nope')).toEqual({ ok: false, error: 'unknownName' });
    expect(go('Rate')).toEqual({ ok: false, error: 'notAReference' });
    expect(go('Split')).toEqual({ ok: false, error: 'manySheets' });
    expect(go('Data!A1,Q1!B2')).toEqual({ ok: false, error: 'unknownSheet' });
    expect(go("Data!A1,'Q1 data'!B2")).toEqual({ ok: false, error: 'manySheets' });
    expect(go('Missing!A1')).toEqual({ ok: false, error: 'unknownSheet' });
    expect(go('Secret!A1')).toEqual({ ok: false, error: 'unknownSheet' });
    expect(go('InSecret')).toEqual({ ok: false, error: 'unknownSheet' });
    for (const bad of ['', '   ', 'A1:', '1st', 'A1+B2', "'open!A1"]) expect(go(bad), bad).toEqual({ ok: false, error: 'invalid' });
  });

  it('resolves a name over several sheets for citations (C3D), in workbook order, without hidden sheets', () => {
    const go = (s: string) => resolveGoTo(s, wb.sheets, wb.definedNames, 0, { manySheets: true });
    expect(go('Spread')).toEqual({
      ok: true,
      sheet: 0,
      ranges: [{ r1: 2, c1: 2, r2: 2, c2: 2 }],
      name: expect.objectContaining({ name: 'Spread' }),
      areas: [
        { sheet: 0, range: { r1: 2, c1: 2, r2: 2, c2: 2 } },
        { sheet: 1, range: { r1: 1, c1: 1, r2: 1, c2: 1 } },
        { sheet: 1, range: { r1: 3, c1: 3, r2: 3, c2: 3 } },
      ],
    });
    // Only one visible sheet left: an ordinary one-sheet result.
    const half = go('HalfHidden');
    expect(half).toMatchObject({ ok: true, sheet: 0, ranges: [{ r1: 4, c1: 4 }] });
    expect(half).not.toHaveProperty('areas');
    // References across sheets stay refused; one-sheet names are unchanged.
    expect(go("Data!A1,'Q1 data'!B2")).toEqual({ ok: false, error: 'manySheets' });
    expect(go('Totals')).not.toHaveProperty('areas');
    expect(resolveGoTo('Spread', wb.sheets, wb.definedNames, 0)).toEqual({ ok: false, error: 'manySheets' });
  });

  it('is empty for workbooks without names', () => {
    expect(parseXlsx(workbook([{ name: 'One' }], '')).definedNames).toEqual([]);
  });
});

describe('selectionStats', () => {
  const cell = (value: Cell['value'], type: Cell['type'], style = 0, extra: Partial<Cell> = {}): Cell => ({ value, type, text: String(value), style, ...extra });
  const rows = new Map<number, Map<number, Cell>>([
    [1, new Map([[1, cell(1, 'number', 3)]])],
    [2, new Map([[1, cell(2, 'number')], [2, cell('', 'string')]])],
    [3, new Map([[1, cell(3, 'number')], [3, cell(true, 'boolean')]])],
    [4, new Map([[1, cell('x', 'string')], [2, cell('', 'string', 0, { formula: 'IF(1,"")' })]])],
    [7, new Map([[1, cell(45000, 'date', 5)]])],
  ]);
  const store = packCells(rows);
  const B2_B5 = { r1: 1, c1: 1, r2: 4, c2: 1 };

  it('gives Excel’s figures for B2:B5 = 1, 2, 3, "x" (acceptance 6)', () => {
    expect(selectionStats(store, [B2_B5])).toEqual({ count: 4, numericCount: 3, sum: 6, average: 2, min: 1, max: 3, hasError: false, style: 3 });
  });

  it('skips blanks and booleans, counts formulas that return ""', () => {
    const s = selectionStats(store, [{ r1: 0, c1: 0, r2: 9, c2: 9 }]);
    expect(s).toMatchObject({ count: 7, numericCount: 4, sum: 45006, min: 1, max: 45000 });
  });

  it('adds every range of a multi-range selection, overlaps included', () => {
    const s = selectionStats(store, [B2_B5, { r1: 3, c1: 1, r2: 7, c2: 1 }]);
    expect(s).toMatchObject({ count: 7, numericCount: 5, sum: 6 + 3 + 45000 });
  });

  it('flags errors and has no numbers for text-only selections', () => {
    const withError = packCells(new Map([[0, new Map([[0, cell(1, 'number')], [1, cell('#DIV/0!', 'error')]])]]));
    expect(selectionStats(withError, [{ r1: 0, c1: 0, r2: 0, c2: 1 }])).toMatchObject({ count: 2, hasError: true, numericCount: 1 });
    const text = selectionStats(store, [{ r1: 4, c1: 1, r2: 4, c2: 1 }]);
    expect(text).toEqual({ count: 1, numericCount: 0, sum: 0, hasError: false });
  });

  it('reads through an edit layer, adding cells the store lacks', () => {
    const view = { cell: (r: number, c: number) => (r === 1 && c === 1 ? cell(10, 'number') : r === 9 && c === 1 ? cell(5, 'number') : packed(r, c)), extra: [[9, 1] as const, [1, 1] as const] };
    const packed = (r: number, c: number) => rows.get(r)?.get(c);
    expect(selectionStats(store, [{ r1: 0, c1: 1, r2: 20, c2: 1 }], view)).toMatchObject({ count: 6, sum: 10 + 2 + 3 + 45000 + 5 });
  });

  it('visits only stored cells, even for whole columns', () => {
    const seen: string[] = [];
    forEachCellIn(store, { r1: 0, c1: 2, r2: MAX_ROWS - 1, c2: 3 }, (_i, r, c) => seen.push(`${r},${c}`));
    expect(seen).toEqual(['2,2', '3,3', '4,2']);
  });

  it('sums a million numbers within 50 ms', () => {
    const big = new Map<number, Map<number, Cell>>();
    for (let r = 0; r < 100_000; r++) {
      const row = new Map<number, Cell>();
      for (let c = 0; c < 10; c++) row.set(c, cell(1, 'number'));
      big.set(r, row);
    }
    const s = packCells(big);
    selectionStats(s, [{ r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 }]); // warm up
    const t = performance.now();
    const stats = selectionStats(s, [{ r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 }]);
    expect(performance.now() - t).toBeLessThan(50);
    expect(stats.sum).toBe(1_000_000);
  });
});

