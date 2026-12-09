import { expect, test, type Page } from '@playwright/test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { cellAt, parseXlsx } from '../../packages/core/src/index';
import { WorkbookBuilder } from './fixtures/xlsx';
import { cell, openWorkbook } from './fixtures/xlsx-page';

/**
 * Excel rows and columns in editing mode (XE1): insert, delete, hide and unhide from the header menu
 * and the keyboard, in workbooks built in the test. Each test checks the grid, undo, and the saved
 * file re-read with @anypreview/core (formulas, merges, conditional formats, tables).
 */

test.use({ viewport: { width: 1280, height: 900 } });

const rowHead = (page: Page, n: number) => page.locator('.dp-xl th.dp-xl__rowhead', { hasText: new RegExp(`^${n}$`) });
const colHead = (page: Page, letters: string) => page.locator('.dp-xl th.dp-xl__colhead', { hasText: new RegExp(`^${letters}$`) });

async function open(page: Page, bytes: Uint8Array) {
  await openWorkbook(page, bytes, { query: '&edit=1&mode=edit' });
}
async function menu(page: Page, header: ReturnType<typeof rowHead>, item: string) {
  await header.click({ button: 'right' });
  const m = page.getByRole('menu');
  await expect(m).toBeVisible();
  await m.getByRole('menuitem', { name: item, exact: true }).click();
  await expect(m).toBeHidden();
}
async function save(page: Page) {
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.dp-toolbar__status')).toHaveText('Saved');
  const b64 = (await page.evaluate(() => window.__edit.savedBase64)).at(-1)!;
  const bytes = Uint8Array.from(Buffer.from(b64, 'base64'));
  return { wb: parseXlsx(bytes), part: (path: string) => strFromU8(unzipSync(bytes)[path]!) };
}

/** Sheet1 with B2:B10 = 2…10 and their total in B11; Sheet2!A1 points at Sheet1!B5. */
function totals() {
  const wb = new WorkbookBuilder();
  const s = wb.sheet('Sheet1');
  for (let r = 2; r <= 10; r++) s.set(`B${r}`, r);
  s.set('B11', { formula: 'SUM(B2:B10)', result: 54 });
  wb.sheet('Sheet2').set('A1', { formula: 'Sheet1!B5', result: 5 });
  return wb.build();
}

test('deleting a row shifts formulas on every sheet, turns lost references into #REF!, and undoes in one step', async ({ page }) => {
  await open(page, totals());
  await expect(cell(page, 'B11')).toHaveText('54');
  await menu(page, rowHead(page, 5), 'Delete row');
  // The total moved up and was recalculated without the deleted 5.
  await expect(cell(page, 'B10')).toHaveText('49');
  await expect(cell(page, 'B5')).toHaveText('6');
  await cell(page, 'B10').click();
  await expect(page.getByRole('textbox', { name: /Formula bar/ })).toHaveValue('=SUM(B2:B9)');

  let saved = await save(page);
  expect(cellAt(saved.wb.sheets[0]!.cells, 9, 1)?.formula).toBe('SUM(B2:B9)');
  expect(cellAt(saved.wb.sheets[1]!.cells, 0, 0)?.formula).toBe('#REF!');
  expect(cellAt(saved.wb.sheets[1]!.cells, 0, 0)?.text).toBe('#REF!');
  await page.getByRole('tab', { name: 'Sheet2' }).click();
  await expect(cell(page, 'A1')).toHaveText('#REF!');

  // One undo brings both sheets back.
  await page.getByRole('tab', { name: 'Sheet1' }).click();
  await cell(page, 'A1').click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'B11')).toHaveText('54');
  await expect(cell(page, 'B5')).toHaveText('5');
  await page.getByRole('tab', { name: 'Sheet2' }).click();
  await expect(cell(page, 'A1')).toHaveText('5');
  // Back where it started: saving writes the formulas as they were.
  await page.getByRole('tab', { name: 'Sheet1' }).click();
  await cell(page, 'D1').click();
  await page.keyboard.type('x');
  await page.keyboard.press('Enter');
  saved = await save(page);
  expect(cellAt(saved.wb.sheets[0]!.cells, 10, 1)?.formula).toBe('SUM(B2:B10)');
  expect(cellAt(saved.wb.sheets[1]!.cells, 0, 0)?.formula).toBe('Sheet1!B5');
});

test('Ctrl+Shift+= inserts a column before the selected one, moving merges and conditional formats', async ({ page }) => {
  const wb = new WorkbookBuilder();
  const s = wb.sheet('Sheet1').set('A1', 'Quarterly title').merge('A1:D1');
  for (let r = 2; r <= 20; r++) s.set(`B${r}`, r * 10);
  const files = unzipSync(wb.build());
  const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!).replace(
    '</mergeCells>',
    '</mergeCells><conditionalFormatting sqref="B2:B20"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>100</formula></cfRule></conditionalFormatting>',
  );
  files['xl/worksheets/sheet1.xml'] = strToU8(sheet);
  await open(page, zipSync(files));

  await colHead(page, 'B').click();
  await page.keyboard.press('ControlOrMeta+Shift+Equal');
  await expect(cell(page, 'C3')).toHaveText('30');
  await expect(cell(page, 'B3')).toHaveText('');
  // The merge now spans A1:E1.
  await expect(cell(page, 'A1')).toHaveAttribute('colspan', '5');

  const saved = await save(page);
  const s1 = saved.wb.sheets[0]!;
  expect(s1.merges).toEqual([{ r1: 0, c1: 0, r2: 0, c2: 4 }]);
  expect(s1.conditionalFormats[0]!.ranges).toEqual([{ r1: 1, c1: 2, r2: 19, c2: 2 }]);
  expect(saved.part('xl/worksheets/sheet1.xml')).toContain('<conditionalFormatting sqref="C2:C20">');

  // Ctrl+- deletes it again.
  await colHead(page, 'B').click();
  await page.keyboard.press('ControlOrMeta+Minus');
  await expect(cell(page, 'B3')).toHaveText('30');
  await expect(cell(page, 'A1')).toHaveAttribute('colspan', '4');
});

test('inserting several rows below a selection keeps formulas pointing at the same cells', async ({ page }) => {
  await open(page, totals());
  await rowHead(page, 3).click();
  await rowHead(page, 4).click({ modifiers: ['Shift'] });
  await menu(page, rowHead(page, 4), 'Insert 2 rows below');
  await expect(cell(page, 'B7')).toHaveText('5');
  await expect(cell(page, 'B13')).toHaveText('54');
  const saved = await save(page);
  expect(cellAt(saved.wb.sheets[0]!.cells, 12, 1)?.formula).toBe('SUM(B2:B12)');
  expect(cellAt(saved.wb.sheets[1]!.cells, 0, 0)?.formula).toBe('Sheet1!B7');
});

test('hiding and unhiding columns and rows from the header menu', async ({ page }) => {
  const wb = new WorkbookBuilder();
  wb.sheet('Sheet1').row('A1', ['a', 'b', 'c', 'd']).row('A2', [1, 2, 3, 4]).set('A3', 'three');
  await open(page, wb.build());

  await menu(page, colHead(page, 'C'), 'Hide column');
  await expect(colHead(page, 'C')).toHaveCount(0);
  await expect(cell(page, 'C1')).toHaveCount(0);
  await menu(page, rowHead(page, 3), 'Hide row');
  await expect(rowHead(page, 3)).toHaveCount(0);

  let saved = await save(page);
  expect(saved.wb.sheets[0]!.cols.get(2)?.hidden).toBe(true);
  expect(saved.wb.sheets[0]!.rows.get(2)?.hidden).toBe(true);
  expect(cellAt(saved.wb.sheets[0]!.cells, 2, 0)?.value).toBe('three');

  // Select the columns on both sides of the hidden one, then Unhide.
  await colHead(page, 'B').click();
  await colHead(page, 'D').click({ modifiers: ['Shift'] });
  await menu(page, colHead(page, 'D'), 'Unhide columns');
  await expect(cell(page, 'C1')).toHaveText('c');
  await rowHead(page, 2).click();
  await rowHead(page, 4).click({ modifiers: ['Shift'] });
  await menu(page, rowHead(page, 2), 'Unhide rows');
  await expect(cell(page, 'A3')).toHaveText('three');

  saved = await save(page);
  expect(saved.wb.sheets[0]!.cols.get(2)?.hidden).toBeFalsy();
  expect(saved.wb.sheets[0]!.rows.get(2)?.hidden).toBeFalsy();
});

test('the menu works from the keyboard', async ({ page }) => {
  await open(page, totals());
  await rowHead(page, 2).click();
  await page.keyboard.press('Shift+F10');
  const m = page.getByRole('menu', { name: 'Row actions' });
  await expect(m).toBeVisible();
  await expect(m.getByRole('menuitem', { name: 'Insert 1 row above' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(m.getByRole('menuitem', { name: 'Delete row' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(m).toBeHidden();
  await expect(page.getByRole('grid')).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'B3')).toHaveText('2');
});

test('tables grow with inserted rows and columns, and their header row cannot be deleted', async ({ page }) => {
  const wb = new WorkbookBuilder();
  wb.sheet('Sheet1').row('B2', ['Name', 'Qty']).row('B3', ['pens', 4]).row('B4', ['ink', 2]).table('B2:C4');
  await open(page, wb.build());

  await menu(page, rowHead(page, 4), 'Insert 1 row above');
  await menu(page, colHead(page, 'C'), 'Insert 1 column left');
  await expect(cell(page, 'C2')).toHaveText('Column1');
  await expect(cell(page, 'D5')).toHaveText('2');

  await menu(page, rowHead(page, 2), 'Delete row');
  await expect(page.getByRole('alert')).toContainText('header row of table Table1');
  await expect(cell(page, 'B2')).toHaveText('Name');

  const saved = await save(page);
  const t = saved.wb.sheets[0]!.tables[0]!;
  expect(t.ref).toEqual({ r1: 1, c1: 1, r2: 4, c2: 3 });
  expect(t.columns.map((c) => c.name)).toEqual(['Name', 'Column1', 'Qty']);
  expect(saved.part('xl/tables/table1.xml')).toContain('<autoFilter ref="B2:D5"');
});

test('rows inserted inside frozen rows are frozen too, and survive the save (XE1G)', async ({ page }) => {
  const wb = new WorkbookBuilder();
  const s = wb.sheet('Sheet1').freeze(2, 0);
  for (let r = 1; r <= 30; r++) s.set(`A${r}`, `row ${r}`);
  await open(page, wb.build());
  // Frozen rows carry their sticky offset.
  await expect(rowHead(page, 2)).toHaveAttribute('style', /top:/);
  await expect(rowHead(page, 3)).not.toHaveAttribute('style', /top:/);

  await menu(page, rowHead(page, 2), 'Insert 1 row above');
  await expect(cell(page, 'A3')).toHaveText('row 2');
  await expect(rowHead(page, 3)).toHaveAttribute('style', /top:/);
  await expect(rowHead(page, 4)).not.toHaveAttribute('style', /top:/);

  const saved = await save(page);
  expect(saved.wb.sheets[0]!.frozenRows).toBe(3);
  expect(saved.part('xl/worksheets/sheet1.xml')).toMatch(/<pane ySplit="3" topLeftCell="A4"/);
});

/** Sheet1!A1:C4: a table "Sales" (Name, Qty, Price) with a total row; Sheet2 sums its Qty column. */
function salesTable() {
  const wb = new WorkbookBuilder();
  wb.sheet('Sheet1').row('A1', ['Name', 'Qty', 'Price']).row('A2', ['pens', 4, 2]).row('A3', ['ink', 2, 9]).row('A4', ['Total', { formula: 'SUBTOTAL(109,Sales[Qty])', result: 6 }]).set('A6', 'after').table('A1:C4', { name: 'Sales', totals: true });
  wb.sheet('Sheet2').set('A1', { formula: 'SUM(Sales[Qty])', result: 6 });
  return wb.build();
}

test('deleting all the rows of a table removes it, and formulas that used it show #REF! (XE1C)', async ({ page }) => {
  await open(page, salesTable());
  await rowHead(page, 1).click();
  await rowHead(page, 4).click({ modifiers: ['Shift'] });
  await menu(page, rowHead(page, 4), 'Delete 4 rows');
  await expect(cell(page, 'A2')).toHaveText('after');
  await page.getByRole('tab', { name: 'Sheet2' }).click();
  await expect(cell(page, 'A1')).toHaveText('#REF!');

  const saved = await save(page);
  expect(saved.wb.sheets[0]!.tables).toEqual([]);
  expect(cellAt(saved.wb.sheets[1]!.cells, 0, 0)?.formula).toBe('SUM(#REF!)');
  expect(saved.part('xl/worksheets/sheet1.xml')).not.toContain('tablePart');
});

test('deleting the total row of a table turns its totals off (XE1C)', async ({ page }) => {
  await open(page, salesTable());
  await menu(page, rowHead(page, 4), 'Delete row');
  await expect(cell(page, 'A4')).toHaveText('');
  await expect(cell(page, 'A5')).toHaveText('after');
  await page.getByRole('tab', { name: 'Sheet2' }).click();
  await expect(cell(page, 'A1')).toHaveText('6');

  const saved = await save(page);
  const t = saved.wb.sheets[0]!.tables[0]!;
  expect(t.ref).toEqual({ r1: 0, c1: 0, r2: 2, c2: 2 });
  expect(t.totalsRowCount).toBe(0);
  expect(cellAt(saved.wb.sheets[1]!.cells, 0, 0)?.formula).toBe('SUM(Sales[Qty])');
});
