import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cellAt, extractText, openXls, parseXls, XlsUnsupportedError } from '../src';
import { decompile, type FormulaContext } from '../src/xls/formula';
import { rkValue } from '../src/xls/biff';
import { readHyperlink } from '../src/xls/hyperlink';
import { cfbFile } from './ppt-builder';
import { biff, blank, boolErr, font, formula, label, labelSst, number, ptg, R, rk, str16, u16, u32, workbookStream, xf, xlsFile, type WorkbookSpec } from './xls-builder';

const one = (records: Uint8Array[], spec: Partial<WorkbookSpec> = {}) => parseXls(xlsFile({ sheets: [{ name: 'Sheet1', records }], ...spec }));
const at = (wb: ReturnType<typeof parseXls>, r: number, c: number, sheet = 0) => cellAt(wb.sheets[sheet]!.cells, r, c);

describe('BIFF8 numbers', () => {
  it('decodes RK values: integers, doubles and the ÷100 flag', () => {
    expect(rkValue(((42 << 2) | 2) >>> 0)).toBe(42);
    expect(rkValue(((-7 << 2) | 2) >>> 0)).toBe(-7);
    expect(rkValue(((1234 << 2) | 3) >>> 0)).toBe(12.34);
    // 1.5 is 0x3FF8000000000000: its top 32 bits are the RK.
    expect(rkValue(0x3ff80000)).toBe(1.5);
    expect(rkValue(0x3ff80001)).toBe(0.015);
  });
});

describe('cell records (X-2)', () => {
  it('reads NUMBER, RK, MULRK, LABEL, LABELSST, BOOLERR and styled BLANK / MULBLANK', () => {
    const wb = one(
      [
        number(0, 0, 3.25),
        rk(0, 1, 12),
        biff(R.mulRk, u16(1), u16(0), u16(15), u32(((5 << 2) | 2) >>> 0), u16(15), u32(((6 << 2) | 2) >>> 0), u16(1)),
        label(2, 0, 'plain label'),
        label(2, 1, 'Ünïcødé → ok'),
        labelSst(3, 0, 1),
        boolErr(4, 0, 1, false),
        boolErr(4, 1, 0x07, true),
        blank(5, 0, 15),
        blank(5, 1, 16),
        biff(R.mulBlank, u16(6), u16(0), u16(16), u16(15), u16(16), u16(2)),
      ],
      { strings: ['first', 'second'], xfs: [xf({ fill: { pattern: 1, fore: 10 } })] },
    );
    expect(at(wb, 0, 0)).toMatchObject({ type: 'number', value: 3.25, text: '3.25' });
    expect(at(wb, 0, 1)?.value).toBe(12);
    expect([at(wb, 1, 0)?.value, at(wb, 1, 1)?.value]).toEqual([5, 6]);
    expect(at(wb, 2, 0)?.text).toBe('plain label');
    expect(at(wb, 2, 1)?.text).toBe('Ünïcødé → ok');
    expect(at(wb, 3, 0)?.text).toBe('second');
    expect(at(wb, 4, 0)).toMatchObject({ type: 'boolean', value: true, text: 'TRUE' });
    expect(at(wb, 4, 1)).toMatchObject({ type: 'error', text: '#DIV/0!' });
    // A blank cell is kept only when its format shows something (here a fill).
    expect(at(wb, 5, 0)).toBeUndefined();
    expect(at(wb, 5, 1)).toMatchObject({ text: '', style: 16 });
    expect([at(wb, 6, 0)?.style, at(wb, 6, 1), at(wb, 6, 2)?.style]).toEqual([16, undefined, 16]);
    expect(wb.styles[16]?.fill).toEqual({ color: '#ff0000' });
    expect(wb.sheets[0]).toMatchObject({ rowCount: 7, colCount: 3 });
  });

  it('shows formulas’ cached results (number, STRING, boolean, error) with their text', () => {
    const wb = one([
      number(0, 0, 2),
      number(0, 1, 3),
      formula(1, 0, 5, [...ptg.ref(0, 0), ...ptg.ref(0, 1), ...ptg.add]),
      formula(1, 1, { kind: 0 }, [...ptg.str('a'), ...ptg.str('b'), 0x08]),
      biff(R.string, str16('ab')),
      formula(1, 2, { kind: 1, v: 1 }, [0x1d, 1]),
      formula(1, 3, { kind: 2, v: 0x2a }, [0x22, 0, ...u16(10)]),
      formula(2, 0, 5, [...ptg.area(0, 0, 0, 1), ...ptg.sum(1)]),
    ]);
    expect(at(wb, 1, 0)).toMatchObject({ type: 'number', value: 5, formula: 'A1+B1' });
    expect(at(wb, 1, 1)).toMatchObject({ type: 'string', text: 'ab', formula: '"a"&"b"' });
    expect(at(wb, 1, 2)).toMatchObject({ type: 'boolean', value: true, formula: 'TRUE' });
    expect(at(wb, 1, 3)).toMatchObject({ type: 'error', text: '#N/A', formula: 'NA()' });
    expect(at(wb, 2, 0)?.formula).toBe('SUM(A1:B1)');
  });

  it('gives each cell of a shared formula its own references (SHRFMLA)', () => {
    // =A1*2 down B1:B3, written once relative to the cell.
    const rgce = [...ptg.refN(0, -1), ...ptg.int(2), ...ptg.mul];
    const shared = biff(R.shrFmla, u16(0), u16(2), [1, 1], [0, 3], u16(rgce.length), rgce);
    const wb = one([number(0, 0, 1), number(1, 0, 2), number(2, 0, 3), formula(0, 1, 2, ptg.exp(0, 1)), shared, formula(1, 1, 4, ptg.exp(0, 1)), formula(2, 1, 6, ptg.exp(0, 1))]);
    expect([0, 1, 2].map((r) => at(wb, r, 1)?.formula)).toEqual(['A1*2', 'A2*2', 'A3*2']);
    expect(at(wb, 2, 1)?.value).toBe(6);
  });
});

describe('workbook globals (X-1, X-4)', () => {
  it('reads sheet names and states, skipping none of the tabs', () => {
    const wb = parseXls(
      xlsFile({
        sheets: [
          { name: 'Shown', records: [label(0, 0, 'a')] },
          { name: 'Hidden', state: 1, records: [label(0, 0, 'b')] },
          { name: 'Very', state: 2, records: [] },
        ],
      }),
    );
    expect(wb.sheets.map((s) => [s.name, s.state])).toEqual([
      ['Shown', 'visible'],
      ['Hidden', 'hidden'],
      ['Very', 'veryHidden'],
    ]);
    expect(at(wb, 0, 0, 1)?.text).toBe('b');
  });

  it('applies fonts (index 4 skipped), number formats, alignment, borders, fills and the palette', () => {
    const wb = one([number(0, 0, 1234.5, 16), number(0, 1, 45000, 17), label(0, 2, 'x', 18)], {
      fonts: [font(), font(), font(), font(), font('Courier New', 14, { bold: true, italic: true, icv: 12, underline: 1 })],
      formats: [[164, '#,##0.00 "kg"']],
      xfs: [xf({ font: 5, fmt: 164, h: 2, v: 1, wrap: true, indent: 2, rotation: 45, border: { bottom: 6, left: 1, color: 12 } }), xf({ fmt: 14 }), xf({ fill: { pattern: 4, fore: 13 } })],
      head: [biff(R.palette, u16(56), ...Array.from({ length: 56 }, (_, i) => (i === 4 ? [0x12, 0x34, 0x56, 0] : [0, 0, 0, 0])))],
    });
    const s = wb.styles[16]!;
    expect(s.font).toMatchObject({ name: 'Courier New', size: 14, bold: true, italic: true, underline: 'single', color: '#123456' });
    expect(s.align).toEqual({ horizontal: 'center', vertical: 'center', wrap: true, indent: 2, rotation: 45, shrink: false });
    expect(s.border.bottom).toEqual({ style: 'double', color: '#123456' });
    expect(s.border.left?.style).toBe('thin');
    expect(at(wb, 0, 0)?.text).toBe('1,234.50 kg');
    expect(at(wb, 0, 1)).toMatchObject({ type: 'date', text: '3/15/2023' });
    expect(wb.styles[18]?.fill).toEqual({ color: '#000000', pattern: 'lightGray' });
  });

  it('counts dates from 1904 when DATEMODE says so', () => {
    const wb = one([number(0, 0, 0, 16)], { head: [biff(0x0022, u16(1))], xfs: [xf({ fmt: 14 })] });
    expect(wb.date1904).toBe(true);
    expect(at(wb, 0, 0)?.text).toBe('1/1/1904');
  });

  it('decodes shared strings split across CONTINUE records, 8-bit and UTF-16', () => {
    const strings = ['short', 'x'.repeat(300), 'Ελληνικά '.repeat(30), 'end'];
    const wb = one(
      strings.map((_, i) => labelSst(i, 0, i)),
      { strings, sstChunk: 200 },
    );
    expect(strings.map((_, i) => at(wb, i, 0)?.text)).toEqual(strings);
  });

  it('keeps rich-text runs of shared strings with their fonts', () => {
    // "plain bold": runs at 0 (font 0) and 6 (font 5, bold).
    const rich = biff(
      R.sst,
      u32(1),
      u32(1),
      u16(10),
      [0x08],
      u16(2),
      [...'plain bold'].map((c) => c.charCodeAt(0)),
      u16(0),
      u16(0),
      u16(6),
      u16(5),
    );
    const wb = one([labelSst(0, 0, 0)], { fonts: [font(), font(), font(), font(), font('Arial', 10, { bold: true })], tail: [rich] });
    expect(at(wb, 0, 0)?.runs).toEqual([
      { text: 'plain ', font: expect.objectContaining({ bold: false }) },
      { text: 'bold', font: expect.objectContaining({ bold: true }) },
    ]);
  });

  it('reads defined names, local and global, with their areas', () => {
    const name = (text: string, itab: number, rgce: number[], grbit = 0) =>
      biff(R.name, u16(grbit), [0, text.length], u16(rgce.length), u16(0), u16(itab), [0, 0, 0, 0], [0, ...[...text].map((c) => c.charCodeAt(0))], rgce);
    const wb = parseXls(
      xlsFile({
        sheets: [
          { name: 'Data', records: [] },
          { name: 'My Sheet', records: [] },
        ],
        tail: [
          biff(R.supBook, u16(2), u16(0x0401)),
          biff(R.externSheet, u16(2), u16(0), u16(0), u16(0), u16(0), u16(1), u16(1)),
          name('Totals', 0, ptg.area3d(0, 1, 4, 1, 1)),
          name('Local', 2, ptg.area3d(1, 0, 0, 0, 0)),
          name('Rate', 0, [0x1f, ...new Uint8Array(new Float64Array([0.07]).buffer)]),
          biff(R.name, u16(0x20), [0, 1], u16(11), u16(0), u16(1), [0, 0, 0, 0], [0, 6], ptg.area3d(0, 0, 9, 0, 3)),
        ],
      }),
    );
    expect(wb.definedNames).toEqual([
      { name: 'Totals', formula: 'Data!$B$2:$B$5', hidden: false, areas: [{ sheet: 0, range: { r1: 1, c1: 1, r2: 4, c2: 1 } }] },
      { name: 'Local', formula: "'My Sheet'!$A$1", hidden: false, scope: 1, areas: [{ sheet: 1, range: { r1: 0, c1: 0, r2: 0, c2: 0 } }] },
      { name: 'Rate', formula: '0.07', hidden: false, areas: [] },
      { name: '_xlnm.Print_Area', formula: 'Data!$A$1:$D$10', hidden: false, scope: 0, areas: [{ sheet: 0, range: { r1: 0, c1: 0, r2: 9, c2: 3 } }] },
    ]);
  });
});

describe('layout (X-3)', () => {
  it('reads column widths, hidden columns and rows, row heights, defaults, merges, frozen panes and gridlines', () => {
    const wb = one([
      biff(R.defColWidth, u16(10)),
      biff(R.defaultRowHeight, u16(0), u16(300)),
      biff(R.colInfo, u16(1), u16(2), u16(20 * 256), u16(15), u16(0), u16(0)),
      biff(R.colInfo, u16(3), u16(3), u16(10 * 256), u16(15), u16(1), u16(0)),
      biff(R.row, u16(2), u16(0), u16(1), u16(600), u16(0), u16(0), u16(0x40), u16(0x0f)),
      biff(R.row, u16(4), u16(0), u16(1), u16(300), u16(0), u16(0), u16(0x20), u16(0x0f)),
      label(0, 0, 'title'),
      biff(R.mergedCells, u16(1), u16(0), u16(1), u16(0), u16(3)),
      biff(R.window2, u16(0x0008 | 0x0040), u16(0), u16(0), u32(0)),
      biff(R.pane, u16(1), u16(2), u16(2), u16(1), [0, 0]),
    ]);
    const s = wb.sheets[0]!;
    expect(s.defaultRowHeight).toBe(20);
    expect(s.cols.get(1)?.width).toBeGreaterThan(s.cols.get(3)!.width!);
    expect(s.cols.get(2)).toEqual(s.cols.get(1));
    expect(s.cols.get(3)?.hidden).toBe(true);
    expect(s.rows.get(2)).toEqual({ height: 40 });
    expect(s.rows.get(4)?.hidden).toBe(true);
    expect(s.merges).toEqual([{ r1: 0, r2: 1, c1: 0, c2: 3 }]);
    expect([s.frozenRows, s.frozenCols]).toEqual([2, 1]);
    expect(s.showGridLines).toBe(false);
    expect(s.rightToLeft).toBe(true);
    expect([s.rowCount, s.colCount]).toEqual([2, 4]);
  });
});

/** A HyperlinkObject with a URL moniker (and an optional location). */
function hlink(r1: number, c1: number, url: string | undefined, location?: string) {
  const hstr = (s: string) => [...u32(s.length + 1), ...[...s, '\0'].flatMap((c) => u16(c.charCodeAt(0)))];
  const urlMoniker = [0xe0, 0xc9, 0xea, 0x79, 0xf9, 0xba, 0xce, 0x11, 0x8c, 0x82, 0x00, 0xaa, 0x00, 0x4b, 0xa9, 0x0b];
  const flags = (url ? 0x03 : 0) | (location ? 0x08 : 0);
  const moniker = url ? [...urlMoniker, ...u32((url.length + 1) * 2), ...[...url, '\0'].flatMap((c) => u16(c.charCodeAt(0)))] : [];
  return biff(R.hlink, u16(r1), u16(r1), u16(c1), u16(c1), new Uint8Array(16), u32(2), u32(flags), moniker, location ? hstr(location) : []);
}

describe('links and notes (X-5)', () => {
  it('reads URL and in-workbook hyperlinks; unsafe schemes are dropped', () => {
    const d = hlink(0, 0, 'https://example.com/a', 'top').subarray(4);
    expect(readHyperlink(d)).toEqual({ range: { r1: 0, r2: 0, c1: 0, c2: 0 }, href: 'https://example.com/a#top' });
    const wb = one([label(0, 0, 'web'), label(1, 0, 'inside'), label(2, 0, 'bad'), hlink(0, 0, 'https://example.com/'), hlink(1, 0, undefined, 'Sheet1!B2'), hlink(2, 0, 'javascript:alert(1)')]);
    expect([at(wb, 0, 0)?.link, at(wb, 1, 0)?.link, at(wb, 2, 0)?.link]).toEqual(['https://example.com/', '#Sheet1!B2', undefined]);
  });

  it('reads a note’s author and the text of its text box (OBJ + TXO + CONTINUE)', () => {
    const obj = biff(R.obj, u16(0x15), u16(0x12), u16(0x19), u16(7), u16(0), new Uint8Array(12), u32(0));
    const txo = biff(R.txo, u16(0x212), u16(0), new Uint8Array(6), u16(11), u16(16), u32(0));
    const text = biff(
      R.continue,
      [0],
      [...'Check this.'].map((c) => c.charCodeAt(0)),
    );
    const runs = biff(R.continue, new Uint8Array(16));
    const note = biff(R.note, u16(1), u16(2), u16(0), u16(7), str16('Ana'), [0]);
    const wb = one([label(0, 0, 'x'), obj, txo, text, runs, note]);
    expect(wb.sheets[0]!.comments).toEqual([{ row: 1, col: 2, threaded: false, thread: [{ author: 'Ana', text: 'Check this.' }] }]);
    expect(wb.sheets[0]).toMatchObject({ rowCount: 2, colCount: 3 });
  });
});

describe('formula text', () => {
  const ctx: FormulaContext = { sheetNames: ['S1', 'Two Words'], names: ['Rate'], xti: [{ book: 0, first: 1, last: 1 }], books: [{ kind: 'self', sheets: [], names: [] }] };
  it('writes operators, functions, names, 3-D references, whole columns and errors', () => {
    expect(decompile(Uint8Array.from([...ptg.ref(0, 0, false), ...ptg.int(2), 0x07, 0x15, 0x13]), ctx)).toBe('-($A$1^2)');
    expect(decompile(Uint8Array.from([0x23, ...u32(1), ...ptg.int(100), ...ptg.mul]), ctx)).toBe('Rate*100');
    expect(decompile(Uint8Array.from([0x3a, ...u16(0), ...u16(4), ...u16(2)]), ctx)).toBe("'Two Words'!$C$5");
    expect(decompile(Uint8Array.from([...ptg.area(0, 0xffff, 1, 2), 0x41, ...u16(76)]), ctx)).toBe('ROWS(B:C)');
    expect(decompile(Uint8Array.from([0x1c, 0x17]), ctx)).toBe('#REF!');
    // VLOOKUP(A1, B:C, 2, FALSE) with PtgFuncVar (102), and IF with an attribute token in between.
    expect(decompile(Uint8Array.from([...ptg.ref(0, 0), ...ptg.area(0, 0xffff, 1, 2), ...ptg.int(2), 0x1d, 0, 0x42, 4, ...u16(102)]), ctx)).toBe('VLOOKUP(A1,B:C,2,FALSE)');
    expect(decompile(Uint8Array.from([...ptg.ref(0, 0), 0x19, 0x02, ...u16(4), ...ptg.str('y'), 0x19, 0x08, ...u16(3), ...ptg.str('n'), 0x42, 3, ...u16(1)]), ctx)).toBe('IF(A1,"y","n")');
    expect(decompile(Uint8Array.from([...ptg.ref(0, 0), 0x19, 0x10, ...u16(0)]), ctx)).toBe('SUM(A1)');
    // Unknown tokens give no text rather than a wrong one.
    expect(decompile(Uint8Array.from([0x18, 0, 0]), ctx)).toBeUndefined();
  });
  it('places built-in functions at their Ftab indexes', () => {
    const name = (i: number) => decompile(Uint8Array.from([0x42, 0, ...u16(i)]), ctx)?.replace('()', '');
    expect([4, 102, 221, 336, 345, 359, 368].map(name)).toEqual(['SUM', 'VLOOKUP', 'TODAY', 'CONCATENATE', 'SUMIF', 'HYPERLINK', 'BAHTTEXT']);
  });
});

describe('opening (X-6) and refusing', () => {
  it('reads the globals when opened and each sheet only when asked', () => {
    const file = xlsFile({
      sheets: [
        { name: 'A', records: [label(0, 0, 'a')] },
        { name: 'B', records: [label(0, 0, 'b')] },
      ],
    });
    const reader = openXls(file);
    expect(reader.workbook.sheets.map((s) => [s.name, s.pending])).toEqual([
      ['A', true],
      ['B', true],
    ]);
    const { sheet } = reader.readSheet(1);
    expect(cellAt(sheet.cells, 0, 0)?.text).toBe('b');
    expect(reader.workbook.sheets[0]!.pending).toBe(true);
    expect(reader.readSheet(1).sheet).toBe(sheet);
    expect(() => reader.readSheet(5)).toThrow(RangeError);
  });

  it('reads a 65,536-row sheet in well under a second', () => {
    const records: Uint8Array[] = [];
    for (let r = 0; r < 65536; r++) records.push(biff(R.row, u16(r), u16(0), u16(3), u16(255), u16(0), u16(0), u16(0x100), u16(0x0f)));
    for (let r = 0; r < 65536; r++) records.push(rk(r, 0, r), labelSst(r, 1, r % 3), number(r, 2, r / 4));
    const file = xlsFile({ sheets: [{ name: 'Big', records }], strings: ['a', 'b', 'c'] });
    const t = performance.now();
    const reader = openXls(file);
    const { sheet } = reader.readSheet(0);
    const ms = performance.now() - t;
    expect(sheet.rowCount).toBe(65536);
    expect(cellAt(sheet.cells, 65535, 2)?.value).toBe(65535 / 4);
    expect(ms).toBeLessThan(1000);
  });

  it('names Excel 5/95 workbooks and refuses encrypted ones', () => {
    const err = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return e as XlsUnsupportedError;
      }
      return undefined;
    };
    expect(err(() => parseXls(xlsFile({ bofVersion: 0x0500, sheets: [] })))).toMatchObject({ name: 'XlsUnsupportedError', reason: 'old-version' });
    expect(err(() => parseXls(cfbFile({ Book: workbookStream({ sheets: [] }) })))).toMatchObject({ reason: 'old-version' });
    expect(err(() => parseXls(xlsFile({ head: [biff(R.filePass, u16(0), new Uint8Array(4))], sheets: [] })))?.reason).toBe('encrypted');
  });

  it('shows the sheets it can read when one sheet’s offset is broken or its records end early', () => {
    const wb = parseXls(
      xlsFile({
        sheets: [
          { name: 'Broken', badOffset: true, records: [label(0, 0, 'lost')] },
          { name: 'Fine', records: [label(0, 0, 'kept'), Uint8Array.from([0x04, 0x02, 0xff, 0xff, 1])] },
        ],
      }),
    );
    expect(wb.sheets[0]!.unsupported).toContain('parts of this file couldn’t be read');
    expect(at(wb, 0, 0, 1)?.text).toBe('kept');
    expect(wb.sheets[1]!.unsupported).toContain('parts of this file couldn’t be read');
  });

  it('extracts one sheet unit per visible sheet', () => {
    const file = xlsFile({
      sheets: [
        { name: 'A', records: [label(0, 0, 'alpha'), number(0, 1, 2)] },
        { name: 'H', state: 1, records: [label(0, 0, 'hidden')] },
      ],
    });
    const out = extractText(file, { type: 'xls' });
    expect(out.units.map((u) => u.kind)).toEqual(['sheet']);
    expect(out.text).toContain('alpha');
    expect(out.text).not.toContain('hidden');
  });
});

/** Files to fuzz: a built workbook, and the corpus and demo .xls files when they are there. */
function fuzzInputs(): Array<[string, Uint8Array]> {
  const out: Array<[string, Uint8Array]> = [
    [
      'built',
      xlsFile({
        strings: ['a', 'b'],
        sheets: [
          {
            name: 'S',
            records: [
              labelSst(0, 0, 1),
              number(0, 1, 2),
              formula(1, 0, 3, [...ptg.ref(0, 1), ...ptg.int(1), ...ptg.add]),
              biff(R.mergedCells, u16(1), u16(0), u16(1), u16(0), u16(1)),
              hlink(0, 0, 'https://a.example/'),
            ],
          },
        ],
      }),
    ],
  ];
  const root = join(import.meta.dirname, '../../..');
  for (const dir of [join(root, 'corpus/files/poi'), join(root, 'apps/demo/public/samples'), join(root, 'apps/demo/scripts/converted')]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)
      .filter((f) => f.endsWith('.xls'))
      .slice(0, 8))
      out.push([f, new Uint8Array(readFileSync(join(dir, f)))]);
  }
  return out;
}

describe('hostile .xls files (N-1)', () => {
  // Deterministic pseudo-random positions, so a failure reproduces.
  const rand = (seed: number) => () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;

  for (const [name, file] of fuzzInputs()) {
    it(`${name}: truncated and bit-flipped copies parse or fail with an Error, quickly`, () => {
      const next = rand(file.length);
      const started = Date.now();
      const variants: Uint8Array[] = [];
      for (const frac of [0.1, 0.3, 0.5, 0.7, 0.9, 0.99]) variants.push(file.slice(0, Math.floor(file.length * frac)));
      for (let i = 0; i < 40; i++) {
        const v = file.slice();
        for (let k = 0; k < 1 + (i % 8); k++) v[Math.floor(next() * v.length)]! ^= 1 << Math.floor(next() * 8);
        variants.push(v);
      }
      for (const v of variants) {
        const t = Date.now();
        try {
          const wb = parseXls(v);
          expect(Array.isArray(wb.sheets)).toBe(true);
        } catch (e) {
          expect(e).toBeInstanceOf(Error);
          expect(e).not.toBeInstanceOf(RangeError);
          expect(e).not.toBeInstanceOf(TypeError);
        }
        expect(Date.now() - t).toBeLessThan(2000);
      }
      expect(Date.now() - started).toBeLessThan(20000);
    });
  }
});
