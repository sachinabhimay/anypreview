import { expect, test, type Page } from '@playwright/test';
import { applyTint, DEFAULT_THEME } from '../../packages/core/src/index';
import { WorkbookBuilder, type SheetBuilder } from './fixtures/xlsx';
import { cell, openWorkbook } from './fixtures/xlsx-page';

/**
 * Excel tables (X2, XL-7…XL-9): workbooks with tables built in the test, checked by the colours,
 * fonts and borders the grid computes for their cells.
 */

test.use({ viewport: { width: 1280, height: 900 } });

/** A theme colour with a tint, as the CSS rgb() string the browser reports. */
function rgb(theme: number, tint = 0): string {
  const hex = applyTint(DEFAULT_THEME[theme]!, tint);
  const n = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16);
  return `rgb(${n(0)}, ${n(2)}, ${n(4)})`;
}
const hexRgb = (hex: string) => `rgb(${Number.parseInt(hex.slice(0, 2), 16)}, ${Number.parseInt(hex.slice(2, 4), 16)}, ${Number.parseInt(hex.slice(4, 6), 16)})`;

const ACCENT1 = 4;
const WHITE = 'rgb(255, 255, 255)';
const NONE = 'rgba(0, 0, 0, 0)';
const PALE = (accent = ACCENT1) => rgb(accent, 0.79998168889431442);
const SOFT = (accent = ACCENT1) => rgb(accent, 0.59999389629810485);
const LINE = (accent = ACCENT1) => rgb(accent, 0.39997558519241921);

/** A table of sales in B2:D7 when `totals` is set (header row 2, data rows 3–6, totals row 7). */
function sales(s: SheetBuilder, totals = false) {
  s.row('B2', ['Region', 'Q1', 'Q2']);
  s.row('B3', ['North', 120, 135]);
  s.row('B4', ['South', 98, 101]);
  s.row('B5', ['East', 143, 150]);
  s.row('B6', ['West', 87, 92]);
  if (totals) s.row('B7', ['Total', { formula: 'SUBTOTAL(109,C3:C6)', result: 448 }, { formula: 'SUBTOTAL(109,D3:D6)', result: 478 }]);
  for (const c of 'BCD') s.width(c, 12);
}

async function open(page: Page, build: (wb: WorkbookBuilder, s: SheetBuilder) => void) {
  const wb = new WorkbookBuilder();
  build(wb, wb.sheet('Sales'));
  await openWorkbook(page, wb.build());
}

type Css = Record<string, string>;
async function css(page: Page, ref: string): Promise<Css> {
  return cell(page, ref).evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      background: s.backgroundColor,
      color: s.color,
      weight: s.fontWeight,
      bottom: `${s.borderBottomWidth} ${s.borderBottomStyle} ${s.borderBottomColor}`,
      right: `${s.borderRightWidth} ${s.borderRightStyle} ${s.borderRightColor}`,
    };
  });
}
const filterButtons = (page: Page) => page.locator('.dp-xl td[data-cell] .dp-xl__filter');

test('Medium2 header: accent fill, white bold text', async ({ page }) => {
  await open(page, (_, s) => {
    sales(s);
    s.table('B2:D6', { style: 'TableStyleMedium2' });
  });
  const h = await css(page, 'C2');
  expect(h.background).toBe(rgb(ACCENT1));
  expect(h.color).toBe(WHITE);
  expect(h.weight).toBe('700');
  // Cells outside the table keep the sheet's look.
  expect((await css(page, 'E2')).background).toBe(NONE);
});

test('banded rows alternate the pale accent, with light lines between rows', async ({ page }) => {
  await open(page, (_, s) => {
    sales(s);
    s.table('B2:D6', { style: 'TableStyleMedium2' });
  });
  expect((await css(page, 'C3')).background).toBe(PALE());
  expect((await css(page, 'C4')).background).toBe(NONE);
  expect((await css(page, 'C5')).background).toBe(PALE());
  expect((await css(page, 'C3')).color).toBe('rgb(0, 0, 0)');
  expect((await css(page, 'C3')).weight).toBe('400');
  // Medium2 has horizontal lines (inside and around), and no vertical ones inside.
  expect((await css(page, 'C3')).bottom).toBe(`1px solid ${LINE()}`);
  expect((await css(page, 'C6')).bottom).toBe(`1px solid ${LINE()}`);
  expect((await css(page, 'D4')).right).toBe(`1px solid ${LINE()}`);
  expect((await css(page, 'C4')).right).not.toContain(LINE());
});

test('turning banded rows off leaves the body plain', async ({ page }) => {
  await open(page, (_, s) => {
    sales(s);
    s.table('B2:D6', { style: 'TableStyleMedium2', rowStripes: false });
  });
  expect((await css(page, 'C3')).background).toBe(NONE);
  expect((await css(page, 'C5')).background).toBe(NONE);
});

test('banded columns alternate down the data rows only', async ({ page }) => {
  await open(page, (_, s) => {
    sales(s);
    s.table('B2:D6', { style: 'TableStyleMedium9', rowStripes: false, columnStripes: true });
  });
  expect((await css(page, 'B3')).background).toBe(SOFT());
  expect((await css(page, 'C3')).background).toBe(PALE());
  expect((await css(page, 'D6')).background).toBe(SOFT());
  // The header keeps its own fill.
  expect((await css(page, 'B2')).background).toBe(rgb(ACCENT1));
});

test('totals row: bold, with a double line above it', async ({ page }) => {
  await open(page, (_, s) => {
    sales(s, true);
    s.table('B2:D7', { style: 'TableStyleMedium2', totals: true });
  });
  const t = await css(page, 'C7');
  expect(t.weight).toBe('700');
  expect(t.background).toBe(NONE);
  // The line between the last data row and the totals is drawn by the row above: the heavier wins.
  expect((await css(page, 'C6')).bottom).toBe(`3px double ${rgb(ACCENT1)}`);
  await expect(cell(page, 'C7')).toHaveText('448');
});

test('first and last column are drawn when the table asks for them', async ({ page }) => {
  await open(page, (_, s) => {
    sales(s, true);
    s.table('B2:D7', { style: 'TableStyleMedium9', totals: true, firstColumn: true, lastColumn: true });
  });
  for (const ref of ['B3', 'B5', 'D4']) {
    const c = await css(page, ref);
    expect(c.background, ref).toBe(rgb(ACCENT1));
    expect(c.color, ref).toBe(WHITE);
    expect(c.weight, ref).toBe('700');
  }
  // Middle column: the body's banding, black text.
  expect((await css(page, 'C3')).background).toBe(SOFT());
  expect((await css(page, 'C4')).background).toBe(PALE());
  expect((await css(page, 'C4')).color).toBe('rgb(0, 0, 0)');
  // White grid lines inside, a thick white line under the header.
  expect((await css(page, 'C3')).right).toBe(`1px solid ${WHITE}`);
  expect((await css(page, 'C2')).bottom).toBe(`3px solid ${WHITE}`);
});

test('without first / last column options those columns are ordinary', async ({ page }) => {
  await open(page, (_, s) => {
    sales(s);
    s.table('B2:D6', { style: 'TableStyleMedium9' });
  });
  expect((await css(page, 'B3')).background).toBe(SOFT());
  expect((await css(page, 'B3')).weight).toBe('400');
});

test('a dark style and a light style from other families', async ({ page }) => {
  await open(page, (_, s) => {
    sales(s);
    s.table('B2:D6', { style: 'TableStyleDark3', name: 'Dark' });
    s.row('F2', ['Name', 'Score']);
    s.row('F3', ['Ann', 1]);
    s.row('F4', ['Bo', 2]);
    s.table('F2:G4', { style: 'TableStyleLight1', name: 'Light' });
  });
  // Dark3: accent 2 body, black header, white text.
  expect((await css(page, 'C4')).background).toBe(rgb(5));
  expect((await css(page, 'C4')).color).toBe(WHITE);
  expect((await css(page, 'C3')).background).toBe(rgb(5, -0.249977111117893));
  expect((await css(page, 'C2')).background).toBe(rgb(1));
  // Light1: no header fill, a black line under the header, grey bands.
  expect((await css(page, 'F2')).background).toBe(NONE);
  expect((await css(page, 'F2')).bottom).toBe(`1px solid ${rgb(1)}`);
  expect((await css(page, 'F3')).background).toBe(rgb(0, -0.14999847407452621));
});

test('a custom table style from styles.xml: stripe size, header and inside borders', async ({ page }) => {
  await open(page, (wb, s) => {
    wb.tableStyle('Brand', {
      wholeTable: { border: { vertical: 'medium:7F7F7F', bottom: 'thick:203864' } },
      headerRow: { fill: 'C00000', color: 'FFFFFF', bold: true },
      firstRowStripe: { fill: 'FFF2CC', size: 2 },
      secondRowStripe: { fill: 'DDEBF7' },
    });
    sales(s);
    s.table('B2:D6', { style: 'Brand' });
  });
  const h = await css(page, 'C2');
  expect(h.background).toBe(hexRgb('C00000'));
  expect(h.color).toBe(WHITE);
  expect(h.weight).toBe('700');
  expect(await Promise.all(['C3', 'C4', 'C5', 'C6'].map(async (r) => (await css(page, r)).background))).toEqual([
    hexRgb('FFF2CC'),
    hexRgb('FFF2CC'),
    hexRgb('DDEBF7'),
    hexRgb('FFF2CC'),
  ]);
  expect((await css(page, 'B4')).right).toBe(`2px solid ${hexRgb('7F7F7F')}`);
  expect((await css(page, 'D4')).right).not.toContain(hexRgb('7F7F7F'));
  expect((await css(page, 'C6')).bottom).toBe(`3px solid ${hexRgb('203864')}`);
});

test('formatting set on a cell wins over the table style', async ({ page }) => {
  await open(page, (_, s) => {
    sales(s);
    s.set('C3', 120, { fill: 'FFFF00', color: 'C00000' });
    s.set('D4', 101, { border: '00B050' });
    s.set('B2', 'Region', { italic: true });
    s.table('B2:D6', { style: 'TableStyleMedium2' });
  });
  const c3 = await css(page, 'C3');
  expect(c3.background).toBe(hexRgb('FFFF00'));
  expect(c3.color).toBe(hexRgb('C00000'));
  // Its neighbour in the same band keeps the table's fill.
  expect((await css(page, 'B3')).background).toBe(PALE());
  // A border set on the cell replaces the table's line on that edge.
  expect((await css(page, 'D4')).bottom).toBe(`1px solid ${hexRgb('00B050')}`);
  // An italic header keeps the table's fill, colour and weight.
  const b2 = await cell(page, 'B2').evaluate((el) => getComputedStyle(el).fontStyle);
  expect(b2).toBe('italic');
  expect((await css(page, 'B2')).background).toBe(rgb(ACCENT1));
  expect((await css(page, 'B2')).color).toBe(WHITE);
});

test('header cells show filter buttons, view-only, except hidden ones', async ({ page }) => {
  await open(page, (_, s) => {
    sales(s);
    s.table('B2:D6', { style: 'TableStyleMedium2', hiddenButtons: [1] });
  });
  await expect(filterButtons(page)).toHaveCount(2);
  await expect(cell(page, 'B2').locator('.dp-xl__filter')).toHaveCount(1);
  await expect(cell(page, 'C2').locator('.dp-xl__filter')).toHaveCount(0);
  await expect(cell(page, 'D2').locator('.dp-xl__filter')).toHaveAttribute('aria-hidden', 'true');
  // The button sits inside its cell, at the right edge, and the header text still reads alone.
  const [btn, td] = await Promise.all([
    cell(page, 'D2').locator('.dp-xl__filter').boundingBox(),
    cell(page, 'D2').boundingBox(),
  ]);
  expect(btn!.x + btn!.width).toBeLessThanOrEqual(td!.x + td!.width + 0.5);
  expect(btn!.x).toBeGreaterThan(td!.x + td!.width / 2);
  await expect(cell(page, 'D2')).toHaveText('Q2');
  // Clicking it just selects the cell under it; nothing opens.
  await cell(page, 'D2').click({ position: { x: btn!.x - td!.x + btn!.width / 2, y: btn!.y - td!.y + btn!.height / 2 } });
  await expect(cell(page, 'D2')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('tables without an AutoFilter or a header row show no filter buttons', async ({ page }) => {
  await open(page, (_, s) => {
    sales(s);
    s.table('B2:D6', { style: 'TableStyleMedium2', filter: false });
    s.row('F3', ['a', 1]);
    s.row('F4', ['b', 2]);
    s.table('F3:G4', { style: 'TableStyleMedium2', header: false, name: 'NoHeader' });
  });
  await expect(filterButtons(page)).toHaveCount(0);
  // With no header row, banding starts at the table's first row.
  expect((await css(page, 'F3')).background).toBe(PALE());
  expect((await css(page, 'F4')).background).toBe(NONE);
});
