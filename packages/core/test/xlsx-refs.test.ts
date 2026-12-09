import { describe, expect, it } from 'vitest';
import { scanFormulaRefs, shiftFormula, shiftIndex, shiftRange, shiftSpan, shiftSqref, shiftTableRefs, translateFormula, type SheetShift, type TableChange } from '../src/xlsx/refs';

const rows = (at: number, delta: number, sheet = 'Sheet1'): SheetShift => ({ sheet, axis: 'row', at, delta });
const cols = (at: number, delta: number, sheet = 'Sheet1'): SheetShift => ({ sheet, axis: 'col', at, delta });

describe('shiftIndex and shiftSpan', () => {
  it('moves rows after an insert and drops deleted ones', () => {
    expect(shiftIndex(3, { axis: 'row', at: 4, delta: 2 })).toBe(3);
    expect(shiftIndex(4, { axis: 'row', at: 4, delta: 2 })).toBe(6);
    expect(shiftIndex(4, { axis: 'row', at: 4, delta: -2 })).toBeUndefined();
    expect(shiftIndex(6, { axis: 'row', at: 4, delta: -2 })).toBe(4);
    expect(shiftIndex(1_048_575, { axis: 'row', at: 0, delta: 1 })).toBeUndefined();
  });

  it('grows and shrinks spans as Excel does', () => {
    // Inserted inside: grows; at its first row: moves; just after it: unchanged.
    expect(shiftSpan(2, 5, { axis: 'row', at: 3, delta: 2 })).toEqual([2, 7]);
    expect(shiftSpan(2, 5, { axis: 'row', at: 2, delta: 2 })).toEqual([4, 7]);
    expect(shiftSpan(2, 5, { axis: 'row', at: 6, delta: 2 })).toEqual([2, 5]);
    // Deleted: partly shrinks, wholly goes.
    expect(shiftSpan(2, 5, { axis: 'row', at: 4, delta: -3 })).toEqual([2, 3]);
    expect(shiftSpan(2, 5, { axis: 'row', at: 0, delta: -3 })).toEqual([0, 2]);
    expect(shiftSpan(2, 5, { axis: 'row', at: 2, delta: -4 })).toBeUndefined();
    expect(shiftSpan(2, 5, { axis: 'row', at: 0, delta: -1 })).toEqual([1, 4]);
  });
});

describe('scanFormulaRefs', () => {
  const texts = (f: string) => scanFormulaRefs(f).map((r) => f.slice(r.start, r.end));

  it('finds cell, range, whole-row and whole-column references', () => {
    expect(texts('SUM(A1:B2)+$C$3*D$4-$E5')).toEqual(['A1:B2', '$C$3', 'D$4', '$E5']);
    expect(texts('SUM(A:A)+COUNT(3:5)+B:$D')).toEqual(['A:A', '3:5', 'B:$D']);
  });

  it('reads sheet prefixes, quoted names and 3-D references', () => {
    const refs = scanFormulaRefs("Sheet2!A1+'My ''data'''!B2:C3+Jan:Mar!D4");
    expect(refs.map((r) => r.sheets)).toEqual([['Sheet2'], ["My 'data'"], ['Jan', 'Mar']]);
  });

  it('skips strings, names, functions, numbers, structured references and arrays', () => {
    expect(texts('"A1"&LOG10(100)&Rate2&1.5E3&Table1[[#This Row],[A1]]&{1,2;"B3",4}&TAX_A1')).toEqual([]);
    expect(texts('IF(A1>0,"x",B1)')).toEqual(['A1', 'B1']);
  });

  it('marks references into other workbooks', () => {
    const refs = scanFormulaRefs("[1]Sheet1!A1+'[2]My data'!B2");
    expect(refs.map((r) => r.external)).toEqual([true, true]);
  });

  it('does not read names longer than three letters, or past the last column, as references', () => {
    expect(texts('ABCD1+XFE1+A1048577')).toEqual([]);
    expect(texts('XFD1048576')).toEqual(['XFD1048576']);
  });
});

describe('shiftFormula', () => {
  it('moves relative, absolute and mixed references alike', () => {
    expect(shiftFormula('A5+$A$5+A$5+$A5+A4', rows(4, 1), 'Sheet1')).toBe('A6+$A$6+A$6+$A6+A4');
    expect(shiftFormula('C1+$C$1+B1', cols(2, 2), 'Sheet1')).toBe('E1+$E$1+B1');
  });

  it('grows ranges that rows are inserted into and shrinks those they are deleted from', () => {
    expect(shiftFormula('SUM(B2:B10)', rows(4, 1), 'Sheet1')).toBe('SUM(B2:B11)');
    expect(shiftFormula('SUM(B2:B10)', rows(4, -1), 'Sheet1')).toBe('SUM(B2:B9)');
    expect(shiftFormula('SUM($B$2:$B$10)', rows(0, -1), 'Sheet1')).toBe('SUM($B$1:$B$9)');
  });

  it('turns references to deleted cells into #REF!', () => {
    expect(shiftFormula('A5*2', rows(4, -1), 'Sheet1')).toBe('#REF!*2');
    expect(shiftFormula('SUM(A5:B6)', rows(4, -2), 'Sheet1')).toBe('SUM(#REF!)');
    expect(shiftFormula('Sheet1!B5', rows(4, -1), 'Sheet2')).toBe('#REF!');
    expect(shiftFormula('C:C', cols(2, -1), 'Sheet1')).toBe('#REF!');
  });

  it('moves whole rows with row changes and whole columns with column changes only', () => {
    expect(shiftFormula('SUM(3:5)+SUM(C:C)', rows(3, 2), 'Sheet1')).toBe('SUM(3:7)+SUM(C:C)');
    expect(shiftFormula('SUM(3:5)+SUM(C:C)', cols(0, 1), 'Sheet1')).toBe('SUM(3:5)+SUM(D:D)');
  });

  it('changes only references to the sheet whose rows change', () => {
    expect(shiftFormula('A5+Sheet2!A5+Sheet1!A5', rows(0, 1), 'Sheet1')).toBe('A6+Sheet2!A5+Sheet1!A6');
    expect(shiftFormula('A5+Sheet1!A5', rows(0, 1), 'Sheet2')).toBe('A5+Sheet1!A6');
    expect(shiftFormula("'my sheet'!A5", rows(0, 1, 'My Sheet'), undefined)).toBe("'my sheet'!A6");
    // Defined names have no sheet of their own.
    expect(shiftFormula('A5', rows(0, 1), undefined)).toBe('A5');
    // 3-D and external references are left alone, as in Excel.
    expect(shiftFormula('SUM(Sheet1:Sheet3!A5)+[1]Sheet1!A5', rows(0, 1), 'Sheet1')).toBe('SUM(Sheet1:Sheet3!A5)+[1]Sheet1!A5');
  });

  it('keeps everything that is not a reference exactly as written', () => {
    const f = 'IF( A5 > 0 , "A5" & Name5 , {1,2} ) + Table1[Col]';
    expect(shiftFormula(f, rows(0, 1), 'Sheet1')).toBe('IF( A6 > 0 , "A5" & Name5 , {1,2} ) + Table1[Col]');
  });

  it('turns references pushed past the last row into #REF!', () => {
    expect(shiftFormula('A1048576', rows(0, 1), 'Sheet1')).toBe('#REF!');
    expect(shiftFormula('A1:A1048576', rows(5, 1), 'Sheet1')).toBe('A1:A1048576');
  });
});

describe('translateFormula', () => {
  it('moves relative parts only', () => {
    expect(translateFormula('A1+$A$1+A$1+$A1+B:B+2:2', 2, 1)).toBe('B3+$A$1+B$1+$A3+C:C+4:4');
    expect(translateFormula('A1', -1, 0)).toBe('#REF!');
    expect(translateFormula('Sheet2!A1*2', 1, 0)).toBe('Sheet2!A2*2');
  });
});

describe('ranges in attributes', () => {
  it('shifts ranges and lists of ranges', () => {
    expect(shiftRange('A1:D1', cols(1, 1))).toBe('A1:E1');
    expect(shiftRange('B2', rows(1, -1))).toBeUndefined();
    expect(shiftSqref('B2:B20 D4', cols(1, 1))).toBe('C2:C20 E4');
    expect(shiftSqref('B2 D4', cols(1, -1))).toBe('C4');
    expect(shiftSqref('B2', cols(1, -1))).toBe('');
  });
});

describe('long adversarial input', () => {
  // Each finishes in well under a second; a backtracking scan would take minutes.
  it('scans long runs of letters, names and prefixes in linear time', () => {
    const t = performance.now();
    expect(scanFormulaRefs('A'.repeat(200_000))).toEqual([]);
    expect(scanFormulaRefs(`${'A'.repeat(100_000)}:${'A'.repeat(100_000)}`)).toEqual([]);
    expect(scanFormulaRefs('A1+'.repeat(20_000)).length).toBe(20_000);
    expect(shiftFormula(`${'Sheet1'.repeat(30_000)}!A1+'${"x'".repeat(30_000)}`, rows(0, 1), 'Sheet1')).toContain('A1');
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe('structured references (XE1C)', () => {
  const sales = (deleted: number[], removed = false): Map<string, TableChange> =>
    new Map([['sales', { removed, columns: ['Name', 'Qty', 'Unit [£]', 'Price'], deleted: new Set(deleted) }]]);

  it('turns references to a deleted column into #REF!, in every form', () => {
    const t = sales([1]);
    expect(shiftTableRefs('SUM(Sales[Qty])', t)).toBe('SUM(#REF!)');
    expect(shiftTableRefs('Sales[[#Headers],[Qty]]', t)).toBe('#REF!');
    expect(shiftTableRefs('Sales[[#This Row],[Qty]]*2', t)).toBe('#REF!*2');
    expect(shiftTableRefs('sales[@Qty]+sales[@[Qty]]', t)).toBe('#REF!+#REF!');
    // Unqualified: the table holding the formula.
    expect(shiftTableRefs('[@Qty]*[@Price]', t, 'Sales')).toBe('#REF!*[@Price]');
    expect(shiftTableRefs('[@Qty]', t, 'Other')).toBe('[@Qty]');
  });

  it('keeps references to the columns left, and to other tables, byte for byte', () => {
    const t = sales([1]);
    for (const f of ['Sales[Price]', 'Sales[[#This Row],[Name]]', 'Sales[#All]', 'Sales[]', 'ROWS(Sales)', 'Other[Qty]', '"Sales[Qty]"', "'Sales[Qty]'!A1", '[1]!Sales[Qty]', "Sales[[#Headers],[Unit '[£']]]"])
      expect(shiftTableRefs(f, t)).toBe(f);
  });

  it('matches escaped column names', () => {
    expect(shiftTableRefs("SUM(Sales[Unit '[£']])", sales([2]))).toBe('SUM(#REF!)');
    expect(shiftTableRefs("Sales[[#Totals],[Unit '[£']]]", sales([2]))).toBe('#REF!');
  });

  it('shrinks column ranges to the columns left, and loses them when none is', () => {
    expect(shiftTableRefs('SUM(Sales[[Qty]:[Price]])', sales([1]))).toBe("SUM(Sales[[Unit '[£']]:[Price]])");
    expect(shiftTableRefs("SUM(Sales[[#Data],[Name]:[Unit '[£']]])", sales([2]))).toBe('SUM(Sales[[#Data],[Name]:[Qty]])');
    expect(shiftTableRefs("SUM(Sales[[Qty]:[Unit '[£']]])", sales([1, 2]))).toBe('SUM(#REF!)');
  });

  it('turns every reference to a removed table into #REF!', () => {
    const t = sales([], true);
    expect(shiftTableRefs('SUM(Sales[Qty])+ROWS(Sales)+COUNTA(Sales[#All])', t)).toBe('SUM(#REF!)+ROWS(#REF!)+COUNTA(#REF!)');
    // Not a function, a sheet or a reference on a sheet named like it.
    expect(shiftTableRefs('SALES(1)+Sales!A1+Data!Sales', t)).toBe('SALES(1)+Sales!A1+Data!Sales');
  });

  it('scans long runs in linear time', () => {
    const t0 = performance.now();
    const t = sales([1]);
    shiftTableRefs('Sales['.repeat(20_000), t);
    shiftTableRefs(`Sales[${"'".repeat(50_000)}]`, t);
    shiftTableRefs('[[Qty]:'.repeat(20_000), t, 'Sales');
    expect(shiftTableRefs('Sales[Qty]+'.repeat(20_000) + '1', t)).toBe('#REF!+'.repeat(20_000) + '1');
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});
