import { describe, expect, it } from 'vitest';
import { parseRange } from '../src/xlsx/address';
import { applyTint, DEFAULT_THEME } from '../src/xlsx/colors';
import { BUILTIN_TABLE_STYLES, builtinTableStyle, readTable, tableAt, tableCellFormat } from '../src/xlsx/tables';
import { parseXml } from '../src/xml/parse';
import type { SheetTable } from '../src/xlsx/types';

const theme = DEFAULT_THEME;
const tint = (i: number, t = 0) => `#${applyTint(theme[i]!, t).toLowerCase()}`;
const ACCENT1 = 4;

describe('built-in table styles', () => {
  it('knows all 60 names and nothing else', () => {
    expect(BUILTIN_TABLE_STYLES).toHaveLength(60);
    for (const name of BUILTIN_TABLE_STYLES) expect(builtinTableStyle(name, theme), name).toBeDefined();
    expect(builtinTableStyle('TableStyleLight22', theme)).toBeUndefined();
    expect(builtinTableStyle('TableStyleMedium0', theme)).toBeUndefined();
    expect(builtinTableStyle('PivotStyleLight16', theme)).toBeUndefined();
  });

  it('draws Medium2 (Excel’s default) in accent 1', () => {
    const s = builtinTableStyle('TableStyleMedium2', theme)!;
    expect(s.headerRow).toEqual({ font: { bold: true, color: tint(0) }, fill: { color: tint(ACCENT1) } });
    expect(s.firstRowStripe?.fill?.color).toBe(tint(ACCENT1, 0.79998168889431442));
    const line = { style: 'thin', color: tint(ACCENT1, 0.39997558519241921) };
    expect(s.wholeTable?.border).toEqual({ top: line, right: line, bottom: line, left: line, horizontal: line });
    expect(s.totalRow?.border?.top).toEqual({ style: 'double', color: tint(ACCENT1) });
  });

  it('uses the workbook theme, not Office’s', () => {
    const custom = [...theme];
    custom[ACCENT1 + 1] = '123456';
    expect(builtinTableStyle('TableStyleMedium3', custom)!.headerRow?.fill?.color).toBe('#123456');
  });

  it('draws the neutral variants in dk1 and grey', () => {
    const light1 = builtinTableStyle('TableStyleLight1', theme)!;
    expect(light1.wholeTable?.font?.color).toBe(tint(1));
    expect(light1.firstRowStripe?.fill?.color).toBe(tint(0, -0.14999847407452621));
    // Light 2–7 colour the text in a darker accent.
    expect(builtinTableStyle('TableStyleLight2', theme)!.wholeTable?.font?.color).toBe(tint(ACCENT1, -0.249977111117893));
  });

  it('pairs accents in Dark 9–11', () => {
    const dark10 = builtinTableStyle('TableStyleDark10', theme)!;
    expect(dark10.wholeTable?.fill?.color).toBe(tint(6, 0.79998168889431442));
    expect(dark10.headerRow?.fill?.color).toBe(tint(7));
  });
});

const xml = (s: string) => parseXml(s);

describe('readTable', () => {
  it('reads ref, header, totals, columns, filter and style options', () => {
    const t = readTable(
      xml(`<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="Sales" displayName="Sales" ref="B2:D7" totalsRowCount="1">
        <autoFilter ref="B2:D6"><filterColumn colId="1" hiddenButton="1"/></autoFilter>
        <tableColumns count="3"><tableColumn id="1" name="Region"/><tableColumn id="2" name="Q1"/><tableColumn id="3" name="Q2"/></tableColumns>
        <tableStyleInfo name="TableStyleMedium9" showFirstColumn="1" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/>
      </table>`),
      parseRange,
      new Map(),
      theme,
    )!;
    expect(t).toMatchObject({
      name: 'Sales',
      ref: { r1: 1, c1: 1, r2: 6, c2: 3 },
      headerRowCount: 1,
      totalsRowCount: 1,
      columns: [{ name: 'Region' }, { name: 'Q1' }, { name: 'Q2' }],
      autoFilter: true,
      hiddenButtons: [1],
      style: { name: 'TableStyleMedium9', showFirstColumn: true, showLastColumn: false, showRowStripes: true, showColumnStripes: false },
    });
    expect(t.style?.elements?.headerRow?.fill?.color).toBe(tint(ACCENT1));
  });

  it('reads a table without a header row, filter or style', () => {
    const t = readTable(xml('<table name="T" ref="A1:B3" headerRowCount="0"/>'), parseRange, new Map(), theme)!;
    expect(t).toMatchObject({ headerRowCount: 0, totalsRowCount: 0, autoFilter: false });
    expect(t.style).toBeUndefined();
  });

  it('prefers a custom style of the same name, and leaves unknown names unstyled', () => {
    const custom = new Map([['Mine', { headerRow: { fill: { color: '#ff0000' } } }]]);
    const info = (name: string) => readTable(xml(`<table ref="A1:B3"><tableStyleInfo name="${name}"/></table>`), parseRange, custom, theme)!;
    expect(info('Mine').style?.elements?.headerRow?.fill?.color).toBe('#ff0000');
    expect(info('NoSuchStyle').style).toMatchObject({ name: 'NoSuchStyle', elements: undefined });
  });

  it('ignores a table without a valid ref', () => {
    expect(readTable(xml('<table name="T"/>'), parseRange, new Map(), theme)).toBeUndefined();
  });
});

function table(style: string, options: Partial<NonNullable<SheetTable['style']>> = {}, extra: Partial<SheetTable> = {}): SheetTable {
  return {
    name: 'T',
    displayName: 'T',
    // A1:C6: header row 1, body rows 2–5, totals row 6.
    ref: { r1: 0, c1: 0, r2: 5, c2: 2 },
    headerRowCount: 1,
    totalsRowCount: 1,
    columns: [],
    autoFilter: true,
    hiddenButtons: [],
    style: {
      name: style,
      showFirstColumn: false,
      showLastColumn: false,
      showRowStripes: true,
      showColumnStripes: false,
      elements: builtinTableStyle(style, theme),
      ...options,
    },
    ...extra,
  };
}

describe('tableCellFormat', () => {
  const pale = tint(ACCENT1, 0.79998168889431442);

  it('formats the header, alternate body rows and the totals row', () => {
    const t = table('TableStyleMedium2');
    expect(tableCellFormat(t, 0, 1)?.fill?.color).toBe(tint(ACCENT1));
    expect(tableCellFormat(t, 0, 1)?.font).toMatchObject({ bold: true, color: tint(0) });
    expect(tableCellFormat(t, 1, 1)?.fill?.color).toBe(pale);
    expect(tableCellFormat(t, 2, 1)?.fill).toBeUndefined();
    expect(tableCellFormat(t, 3, 1)?.fill?.color).toBe(pale);
    expect(tableCellFormat(t, 5, 1)?.font?.bold).toBe(true);
    expect(tableCellFormat(t, 5, 1)?.border.top?.style).toBe('double');
  });

  it('puts outer borders on the table’s edges and inside lines between rows', () => {
    const t = table('TableStyleMedium2');
    const f = tableCellFormat(t, 2, 0)!;
    expect(f.border.left?.style).toBe('thin');
    expect(f.border.top?.style).toBe('thin'); // horizontal inside line
    expect(f.border.right).toBeUndefined(); // Medium2 has no vertical lines
    expect(tableCellFormat(t, 2, 2)!.border.right?.style).toBe('thin');
  });

  it('turns stripes and first / last columns on and off with the options', () => {
    const plain = table('TableStyleMedium9', { showRowStripes: false });
    expect(tableCellFormat(plain, 2, 1)?.fill?.color).toBe(pale);
    expect(tableCellFormat(plain, 1, 1)?.fill?.color).toBe(pale);
    const cols = table('TableStyleMedium9', { showRowStripes: false, showFirstColumn: true, showLastColumn: true });
    expect(tableCellFormat(cols, 2, 0)?.fill?.color).toBe(tint(ACCENT1));
    expect(tableCellFormat(cols, 2, 2)?.font?.bold).toBe(true);
    expect(tableCellFormat(cols, 2, 1)?.font?.bold).toBeUndefined();
    const bands = table('TableStyleMedium9', { showRowStripes: false, showColumnStripes: true });
    expect(tableCellFormat(bands, 2, 0)?.fill?.color).toBe(tint(ACCENT1, 0.59999389629810485));
    expect(tableCellFormat(bands, 2, 1)?.fill?.color).toBe(pale);
    // Column stripes don't reach into the header or totals.
    expect(tableCellFormat(bands, 5, 0)?.fill?.color).toBe(tint(ACCENT1));
  });

  it('honours stripe sizes and the corner cells of custom styles', () => {
    const t = table('Custom', { showFirstColumn: true }, {});
    t.style!.elements = {
      firstRowStripe: { size: 2, fill: { color: '#111111' } },
      secondRowStripe: { fill: { color: '#222222' } },
      firstHeaderCell: { fill: { color: '#333333' } },
      headerRow: { fill: { color: '#444444' } },
    };
    expect([1, 2, 3, 4].map((r) => tableCellFormat(t, r, 1)?.fill?.color)).toEqual(['#111111', '#111111', '#222222', '#111111']);
    expect(tableCellFormat(t, 0, 0)?.fill?.color).toBe('#333333');
    expect(tableCellFormat(t, 0, 1)?.fill?.color).toBe('#444444');
  });

  it('returns nothing outside the table or for a table without a style', () => {
    const t = table('TableStyleMedium2');
    expect(tableCellFormat(t, 6, 0)).toBeUndefined();
    expect(tableCellFormat(t, 0, 3)).toBeUndefined();
    expect(tableCellFormat({ ...t, style: undefined }, 1, 1)).toBeUndefined();
    expect(tableAt([t], 3, 2)).toBe(t);
    expect(tableAt([t], 3, 3)).toBeUndefined();
  });
});

describe('parseXlsx: tables', () => {
  it('reads table parts and custom table styles from a workbook', async () => {
    const { WorkbookBuilder } = await import('../../../tests/visual/fixtures/xlsx');
    const { parseXlsx } = await import('../src/xlsx/parse');
    const b = new WorkbookBuilder();
    b.tableStyle('Brand', { headerRow: { fill: 'C00000', bold: true }, wholeTable: { border: { vertical: 'medium:7F7F7F' } }, firstRowStripe: { fill: 'FFF2CC', size: 2 } });
    const s = b.sheet('Sales');
    s.row('B2', ['Region', 'Q1']).row('B3', ['North', 1]).row('B4', ['Total', 1]);
    s.table('B2:C4', { style: 'Brand', totals: true, hiddenButtons: [1] });
    b.sheet('Other').row('A1', ['x', 'y']).row('A2', [1, 2]).table('A1:B2', { name: 'Other', style: 'TableStyleLight9', firstColumn: true });
    const wb = parseXlsx(b.build());
    const brand = wb.tableStyles.get('Brand')!;
    expect(brand.headerRow).toEqual({ font: { bold: true }, fill: { color: '#c00000' } });
    expect(brand.wholeTable?.border?.vertical).toEqual({ style: 'medium', color: '#7f7f7f' });
    expect(brand.firstRowStripe?.size).toBe(2);
    const [t] = wb.sheets[0]!.tables;
    expect(t).toMatchObject({ name: 'Table1', ref: { r1: 1, c1: 1, r2: 3, c2: 2 }, headerRowCount: 1, totalsRowCount: 1, autoFilter: true, hiddenButtons: [1] });
    expect(t!.columns.map((c) => c.name)).toEqual(['Region', 'Q1']);
    expect(t!.style?.elements).toBe(brand);
    const other = wb.sheets[1]!.tables[0]!;
    expect(other).toMatchObject({ name: 'Other', style: { name: 'TableStyleLight9', showFirstColumn: true, showRowStripes: true } });
    expect(other.style?.elements?.headerRow?.fill?.color).toBe(tint(ACCENT1));
  });

  it('gives sheets without tables an empty list', async () => {
    const { WorkbookBuilder } = await import('../../../tests/visual/fixtures/xlsx');
    const { parseXlsx } = await import('../src/xlsx/parse');
    const b = new WorkbookBuilder();
    b.sheet('A').set('A1', 1);
    expect(parseXlsx(b.build()).sheets[0]!.tables).toEqual([]);
  });
});
