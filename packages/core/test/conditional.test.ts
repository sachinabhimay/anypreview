import { describe, expect, it } from 'vitest';
import { evaluateFormula, FormulaUnsupported, parseCellRef, parseXlsx, type FormulaContext, type FormulaScalar } from '../src';
// @ts-expect-error -- plain JS module without types
import { buildSampleXlsx } from '../../../apps/demo/scripts/xlsx-sample.mjs';

const wb = parseXlsx(buildSampleXlsx() as Uint8Array);
const rules = wb.sheets.find((s) => s.name === 'Rules')!;
const cf = (ref: string) => {
  const { row, col } = parseCellRef(ref)!;
  return rules.conditional.get(row)?.get(col);
};

describe('formula evaluator', () => {
  const grid: Record<string, FormulaScalar> = { A1: 10, A2: 20, A3: 'apple', B1: 'Late order', B2: null, C1: true };
  const ctx = (row = 0, col = 0, baseRow = 0, baseCol = 0): FormulaContext => ({
    value: (r, c) => grid[`${String.fromCharCode(65 + c)}${r + 1}`] ?? null,
    row,
    col,
    baseRow,
    baseCol,
    today: 46000,
  });
  const ev = (f: string, c = ctx()) => evaluateFormula(f, c);

  it('does arithmetic, comparison and text', () => {
    expect(ev('1+2*3^2')).toBe(19);
    expect(ev('-A1+A2')).toBe(10);
    expect(ev('50%')).toBe(0.5);
    expect(ev('A1>=10')).toBe(true);
    expect(ev('"a"&"b"&1')).toBe('ab1');
    expect(ev('A3="APPLE"')).toBe(true);
    expect(ev('1/0')).toEqual({ error: '#DIV/0!' });
  });

  it('passes errors through SUM, AVERAGE, MAX and MIN, as Excel does; COUNT skips them', () => {
    expect(ev('SUM(#REF!)')).toEqual({ error: '#REF!' });
    expect(ev('SUM(A1,#REF!)+1')).toEqual({ error: '#REF!' });
    expect(ev('MAX(A1:A2,1/0)')).toEqual({ error: '#DIV/0!' });
    expect(ev('COUNT(A1:A2,#REF!)')).toBe(2);
    expect(ev('SUM(A1:A3)')).toBe(30);
  });

  it('shifts relative references from the rule origin', () => {
    // Written for A1, evaluated at A2: A1 → A2, $A$1 stays.
    expect(ev('A1', ctx(1, 0))).toBe(20);
    expect(ev('$A$1', ctx(1, 0))).toBe(10);
    expect(ev('$A1*2', ctx(1, 3))).toBe(40);
  });

  it('supports common functions', () => {
    expect(ev('MOD(ROW(),2)=0', ctx(1, 0))).toBe(true);
    expect(ev('AND(A1>5,OR(FALSE,C1))')).toBe(true);
    expect(ev('NOT(ISERROR(SEARCH("late",B1)))')).toBe(true);
    expect(ev('ISBLANK(B2)')).toBe(true);
    expect(ev('SUM(A1:A2)+AVERAGE(A1:A2)')).toBe(45);
    expect(ev('COUNTIF(A1:A3,">15")')).toBe(1);
    expect(ev('LEFT(A3,3)&UPPER(RIGHT(A3,2))')).toBe('appLE');
    expect(ev('IF(A1>100,"big","small")')).toBe('small');
    expect(ev('ROUND(2.345,2)')).toBe(2.35);
  });

  it('refuses what it cannot evaluate', () => {
    expect(() => ev('VLOOKUP(1,A1:B2,2)')).toThrow(FormulaUnsupported);
    expect(() => ev('Sheet2!A1')).toThrow(FormulaUnsupported);
  });
});

describe('conditional formatting', () => {
  it('reads every rule and its dxf', () => {
    expect(rules.conditionalFormats).toHaveLength(7);
    expect(rules.unsupported).toEqual([]);
    expect(wb.dxfs.length).toBeGreaterThanOrEqual(5);
  });

  it('applies cellIs, containsText, duplicate, top 10 and expression rules', () => {
    expect(cf('F4')?.style?.fill?.color).toBe('#c6efce'); // 1250 > 1000
    expect(cf('F2')?.style?.fill).toBeUndefined(); // 340
    expect(cf('E3')?.style?.fill?.color).toBe('#ffc7ce'); // "Late"
    expect(cf('E5')?.style?.fill?.color).toBe('#ffc7ce'); // "Late (blocked)"
    expect(cf('E4')?.style).toBeUndefined(); // "On track"
    expect(cf('A2')?.style?.fill?.color).toBe('#ffeb9c'); // North twice
    expect(cf('A3')?.style).toBeUndefined();
    expect(cf('B4')?.style?.border?.top?.color).toBe('#4472c4'); // highest sales
    expect(cf('E2')?.style?.font?.bold).toBe(true); // $D2>=85 across the row
    expect(cf('E3')?.style?.font?.bold).toBeUndefined();
  });

  it('merges styles with the higher-priority rule winning', () => {
    // Duplicate (priority 7) and bold row (priority 9) both match A2.
    expect(cf('A2')?.style?.font).toMatchObject({ bold: true, italic: true, color: '#9c5700' });
  });

  it('computes colour scales', () => {
    expect(cf('D2')?.scaleColor).toBe('#63be7b'); // max → green
    expect(cf('D5')?.scaleColor).toBe('#f8696b'); // min → red
  });

  it('computes data bars, including the 2010 extension and negatives', () => {
    expect(cf('B4')?.dataBar).toMatchObject({ start: 0, end: 1, gradient: false });
    expect(cf('B3')?.dataBar?.end).toBeCloseTo(8300 / 15100, 5); // autoMin = 0, minLength 0
    const neg = cf('F5')!.dataBar!;
    expect(neg.negative).toBe(true);
    expect(neg.color).toBe('#ff0000');
    expect(neg.end).toBeCloseTo(560 / 2280, 5); // the axis
    expect(cf('F2')?.dataBar?.start).toBeCloseTo(560 / 2280, 5);
  });

  it('picks icons from thresholds', () => {
    expect(cf('C2')?.icon).toEqual({ set: '3Arrows', index: 2 }); // 12% ≥ 10%
    expect(cf('C5')?.icon).toEqual({ set: '3Arrows', index: 1 }); // 1% ≥ 0
    expect(cf('C3')?.icon).toEqual({ set: '3Arrows', index: 0 }); // -4%
  });
});

describe('comments', () => {
  it('reads legacy notes with their formatting', () => {
    const note = rules.comments.find((c) => c.row === 0 && c.col === 0)!;
    expect(note.threaded).toBe(false);
    expect(note.thread[0]!.author).toBe('Dana Reviewer');
    expect(note.thread[0]!.runs?.[0]).toMatchObject({ text: 'Dana Reviewer:', font: { bold: true } });
  });

  it('prefers threaded comments over their placeholder note and keeps replies in order', () => {
    const thread = rules.comments.find((c) => c.row === 0 && c.col === 1)!;
    expect(thread.threaded).toBe(true);
    expect(thread.thread.map((e) => e.author)).toEqual(['Sam Analyst', 'Dana Reviewer']);
    expect(thread.thread[0]!.text).toBe('Should the bars start at zero?');
    expect(rules.comments).toHaveLength(2);
  });
});
