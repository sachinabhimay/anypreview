import { describe, expect, it } from 'vitest';
import { detectDelimiter, parseCsv } from '../src';

describe('parseCsv', () => {
  it('parses quoted fields, escaped quotes and embedded newlines', () => {
    const r = parseCsv('a,b,c\n"x, y","say ""hi""","line1\nline2"\r\n1,2,3');
    expect(r.rows).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'say "hi"', 'line1\nline2'],
      ['1', '2', '3'],
    ]);
    expect(r.columnCount).toBe(3);
  });

  it('keeps empty trailing fields and handles CR-only line endings', () => {
    expect(parseCsv('a,,\r1,2,').rows).toEqual([
      ['a', '', ''],
      ['1', '2', ''],
    ]);
  });

  it('does not add a phantom row for a trailing newline', () => {
    expect(parseCsv('a,b\n1,2\n').rows).toHaveLength(2);
  });

  it('truncates at maxRows', () => {
    const r = parseCsv('1\n2\n3\n4\n', { maxRows: 2 });
    expect(r.rows).toEqual([['1'], ['2']]);
    expect(r.truncated).toBe(true);
  });
});

describe('detectDelimiter', () => {
  it.each([
    ['a,b,c\n1,2,3\n', ','],
    ['a;b;c\n1,5;2,5;3\n', ';'],
    ['a\tb\n1\t2\n', '\t'],
    ['a|b|c\n1|2|3\n', '|'],
    ['"x;y",b\n"1;2",3\n', ','],
  ])('%j → %j', (input, expected) => {
    expect(detectDelimiter(input)).toBe(expected);
  });
});
