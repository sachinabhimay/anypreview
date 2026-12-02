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

describe('parseCsv sources', () => {
  const slice = (text: string, r: ReturnType<typeof parseCsv>, i: number) => text.slice(r.source!.rowStarts[i], r.source!.rowEnds[i]);

  it('records each row span, excluding line endings, including quoted newlines', () => {
    const text = 'a,b\r\n"x\ny",2\r\n\r\nlast,1';
    const r = parseCsv(text, { sources: true });
    expect(r.rows).toEqual([['a', 'b'], ['x\ny', '2'], [''], ['last', '1']]);
    expect([0, 1, 2, 3].map((i) => slice(text, r, i))).toEqual(['a,b', '"x\ny",2', '', 'last,1']);
    expect(r.source).toMatchObject({ lineEnding: '\r\n', trailingNewline: false, quoting: 'minimal' });
  });

  it('detects the line ending, trailing newline and quote-everything style', () => {
    expect(parseCsv('"a","b"\n"1","2"\n', { sources: true }).source).toMatchObject({ lineEnding: '\n', trailingNewline: true, quoting: 'all' });
    expect(parseCsv('a\rb\r', { sources: true }).source).toMatchObject({ lineEnding: '\r', trailingNewline: true });
    expect(parseCsv('only', { sources: true }).source).toMatchObject({ lineEnding: '\r\n', trailingNewline: false });
  });

  it('rebuilds the original text exactly from the spans', () => {
    const text = 'h1;h2\n"q;1";2\nx;"y ""z"""\n';
    const r = parseCsv(text, { sources: true });
    const s = r.source!;
    const rebuilt = r.rows.map((_, i) => text.slice(s.rowStarts[i], s.rowEnds[i])).join(s.lineEnding) + (s.trailingNewline ? s.lineEnding : '');
    expect(rebuilt).toBe(text);
  });

  it('leaves the result unchanged without the option', () => {
    expect(parseCsv('a,b\n1,2').source).toBeUndefined();
  });
});
