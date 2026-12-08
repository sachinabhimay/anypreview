// The demo's tables.xlsx: Excel tables (ListObjects) in built-in table styles from several families
// and a custom one, with banding, totals, first / last column, a cell formatted over its table's
// style, and filter buttons. Built with the workbook builder the behaviour tests use
// (tests/visual/fixtures/xlsx.ts, loaded with Node's type stripping).
import { WorkbookBuilder } from '../../../tests/visual/fixtures/xlsx.ts';

const REGIONS = [
  ['North', 120, 135, 128, 141],
  ['South', 98, 101, 110, 104],
  ['East', 143, 150, 139, 162],
  ['West', 87, 92, 95, 99],
  ['Central', 112, 108, 117, 121],
];

/** A five-column sales table at `top` (1-based row), starting in column B; returns the next free row. */
function salesTable(s, top, title, spec) {
  s.set(`B${top}`, title, { bold: true, size: 13, color: '1F3864' });
  const head = top + 1;
  s.row(`B${head}`, ['Region', 'Q1', 'Q2', 'Q3', 'Q4']);
  REGIONS.forEach((r, i) => s.row(`B${head + 1 + i}`, r));
  let last = head + REGIONS.length;
  if (spec.totals) {
    last += 1;
    const sum = (col) => ({ formula: `SUBTOTAL(109,${col}${head + 1}:${col}${last - 1})`, result: REGIONS.reduce((a, r) => a + r['BCDEF'.indexOf(col)], 0) });
    s.row(`B${last}`, ['Total', sum('C'), sum('D'), sum('E'), sum('F')]);
  }
  s.table(`B${head}:F${last}`, spec);
  return last + 3;
}

export function buildTablesXlsx() {
  const wb = new WorkbookBuilder();
  wb.tableStyle('Brand', {
    wholeTable: { border: { top: 'medium:203864', bottom: 'medium:203864', horizontal: 'D9D9D9' } },
    headerRow: { fill: '203864', color: 'FFFFFF', bold: true },
    totalRow: { bold: true, border: { top: 'double:203864' } },
    firstRowStripe: { fill: 'EAF0FA', size: 2 },
    firstColumn: { bold: true },
  });
  const s = wb.sheet('Tables');
  s.width('A', 3);
  for (const c of 'BCDEF') s.width(c, 13);
  s.width('G', 4);
  for (const c of 'HIJKL') s.width(c, 13);
  s.set('B1', 'Excel tables in their table styles', { bold: true, size: 16, color: '1F4E79' });

  let row = 3;
  row = salesTable(s, row, 'TableStyleMedium2 (Excel’s default), banded rows, totals', { name: 'Medium2', style: 'TableStyleMedium2', totals: true });
  row = salesTable(s, row, 'TableStyleMedium9, first and last column, banded columns', {
    name: 'Medium9', style: 'TableStyleMedium9', rowStripes: false, columnStripes: true, firstColumn: true, lastColumn: true,
  });
  row = salesTable(s, row, 'TableStyleLight9, totals', { name: 'Light9', style: 'TableStyleLight9', totals: true });
  row = salesTable(s, row, 'TableStyleDark3, no filter buttons', { name: 'Dark3', style: 'TableStyleDark3', filter: false });
  row = salesTable(s, row, 'Custom style "Brand" (styles.xml), two-row stripes', { name: 'Brand', style: 'Brand', totals: true, firstColumn: true });

  // A cell formatted directly keeps its own fill and font colour inside a table.
  const other = wb.sheet('Overrides');
  other.width('A', 3);
  for (const c of 'BCD') other.width(c, 16);
  other.set('B1', 'Formatting on a cell wins over the table style', { bold: true, size: 14, color: '1F4E79' });
  other.row('B3', ['Item', 'Status', 'Owner']);
  other.row('B4', ['Design review', 'Done', 'Ana']);
  other.row('B5', ['Load test', 'Blocked', 'Ben']);
  other.row('B6', ['Release notes', 'Open', 'Cy']);
  other.set('C5', 'Blocked', { fill: 'FFC7CE', color: '9C0006', bold: true });
  other.table('B3:D6', { name: 'Tasks', style: 'TableStyleMedium4', hiddenButtons: [2] });
  return wb.build();
}
