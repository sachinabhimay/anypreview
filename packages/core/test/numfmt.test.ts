import { describe, expect, it } from 'vitest';
import { builtinFormat, formatGeneral, formatValue, isoToSerial, serialToDate } from '../src/xlsx/numfmt';

const f = (v: number | string | boolean, code: string, date1904 = false) => formatValue(v, code, { date1904 }).text;

describe('General', () => {
  it.each([
    [0, '0'],
    [1234.5, '1234.5'],
    [-5, '-5'],
    [0.1 + 0.2, '0.3'],
    [1 / 3, '0.333333333'],
    [123456789012, '1.23457E+11'],
    [1e-10, '1E-10'],
    [12345678901, '12345678901'],
  ])('%s → %s', (v, expected) => expect(formatGeneral(v)).toBe(expected));
});

describe('number formats', () => {
  it.each<[number, string, string]>([
    [1234.5, '0', '1235'],
    [3.14159, '0.00', '3.14'],
    [1234567, '#,##0', '1,234,567'],
    [-1234.5, '#,##0.00', '-1,234.50'],
    [0.256, '0%', '26%'],
    [0.256, '0.00%', '25.60%'],
    [12345, '0.00E+00', '1.23E+04'],
    [0.00012, '0.00E+00', '1.20E-04'],
    [12345, '##0.0E+0', '12.3E+3'],
    [1234567, '#,##0,', '1,235'],
    [1234567, '0.0,,', '1.2'],
    [5, '#.##', '5.'],
    [1.5, '0.0#', '1.5'],
    [1.25, '0.0#', '1.25'],
    [5551234, '000-0000', '555-1234'],
    [123, '00000', '00123'],
    [0, '#', ''],
    [0, '0', '0'],
    [0.5, '#.00', '.50'],
    [-5, '0;(0)', '(5)'],
    [0, '0;(0);"zero"', 'zero'],
    [2500, '[>=1000]#,##0,"K";0', '3K'],
    [500, '[>=1000]#,##0,"K";0', '500'],
    [1.5, '# ?/?', '1 1/2'],
    [0.5, '?/8', '4/8'],
    [42, '"Total: "0', 'Total: 42'],
    [42, '0\\ "pcs"', '42 pcs'],
    [1234.5, '[$€-407]#,##0.00', '€1,234.50'],
    [-0.0001, '0.00', '0.00'],
  ])('%s with %s → %j', (v, code, expected) => expect(f(v, code)).toBe(expected));

  it('applies currency built-ins with colour and padding', () => {
    expect(formatValue(1234.5, builtinFormat(8))).toEqual({ text: '$1,234.50 ', color: undefined });
    expect(formatValue(-1234.5, builtinFormat(8))).toEqual({ text: '($1,234.50)', color: '#ff0000' });
  });

  it('shows a dash for zero in accounting format', () => {
    expect(f(0, builtinFormat(44))).toContain('-');
    expect(f(1234.5, builtinFormat(44))).toContain('$');
    expect(f(1234.5, builtinFormat(44))).toContain('1,234.50');
  });
});

describe('text and booleans', () => {
  it.each<[string | boolean, string, string]>([
    ['abc', '@', 'abc'],
    ['abc', 'General', 'abc'],
    ['x', '0;-0;0;"Text: "@', 'Text: x'],
    ['x', '0.00', 'x'],
    [true, 'General', 'TRUE'],
    [false, '0', 'FALSE'],
  ])('%j with %s → %j', (v, code, expected) => expect(f(v, code)).toBe(expected));
});

describe('dates and times', () => {
  // 45000 = Wednesday 15 March 2023
  it.each<[number, string, string]>([
    [45000, 'yyyy-mm-dd', '2023-03-15'],
    [45000, 'm/d/yyyy', '3/15/2023'],
    [45000, 'd-mmm-yy', '15-Mar-23'],
    [45000, 'dddd, mmmm d, yyyy', 'Wednesday, March 15, 2023'],
    [45000, 'ddd mmm', 'Wed Mar'],
    [45000, 'mmmmm', 'M'],
    [45000.75, 'h:mm AM/PM', '6:00 PM'],
    [45000.25, 'h:mm a/p', '6:00 a'],
    [0.5, 'hh:mm:ss', '12:00:00'],
    [45000.5, 'yyyy-mm-dd hh:mm', '2023-03-15 12:00'],
    [1.5, '[h]:mm:ss', '36:00:00'],
    [61.2 / 86400, 'mm:ss.0', '01:01.2'],
    [0.999999, 'h:mm:ss', '0:00:00'],
    [1, 'yyyy-mm-dd', '1900-01-01'],
    [59, 'yyyy-mm-dd', '1900-02-28'],
    [60, 'yyyy-mm-dd', '1900-02-29'],
    [61, 'yyyy-mm-dd', '1900-03-01'],
    [45000, builtinFormat(14), '3/15/2023'],
    [45000.5, builtinFormat(22), '3/15/2023 12:00'],
  ])('%s with %s → %j', (v, code, expected) => expect(f(v, code)).toBe(expected));

  it('supports the 1904 date system', () => {
    expect(f(0, 'yyyy-mm-dd', true)).toBe('1904-01-01');
    expect(f(43538, 'yyyy-mm-dd', true)).toBe('2023-03-15');
  });

  it('converts ISO dates to serials and back', () => {
    expect(isoToSerial('2023-03-15')).toBe(45000);
    expect(isoToSerial('2023-03-15T18:00:00')).toBe(45000.75);
    expect(serialToDate(45000)).toMatchObject({ y: 2023, m: 3, d: 15, dow: 3 });
  });
});
