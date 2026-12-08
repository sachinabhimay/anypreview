import { expect, test, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { cellAt, parseXlsx } from '../../packages/core/src/index';

/** Excel editing (E3): typing values and formulas, the formula bar, totals that follow, and patched saves. */

test.use({ viewport: { width: 1280, height: 900 } });

async function open(page: Page, file = 'budget.xlsx', query = '&mode=edit') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light&toolbar=1&edit=1${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await expect(page.locator('.dp-xl table')).toBeVisible();
}
const cell = (page: Page, ref: string) => {
  const m = /^([A-Z]+)(\d+)$/.exec(ref)!;
  const col = m[1]!.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return page.locator(`.dp-xl td[data-cell="${Number(m[2]) - 1},${col}"]`);
};
const status = (page: Page) => page.locator('.dp-toolbar__status');
const bar = (page: Page) => page.getByRole('textbox', { name: /^Formula bar/ });
async function save(page: Page) {
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(status(page)).toHaveText('Saved');
  const b64 = (await page.evaluate(() => window.__edit.savedBase64)).at(-1)!;
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}

test('typing a number keeps the cell format, and totals and formulas follow', async ({ page }) => {
  await open(page);
  await expect(cell(page, 'B10')).toHaveText(/\$316,350\.75/);
  await cell(page, 'B4').click();
  await page.keyboard.type('50000');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'B4')).toHaveText(/\$50,000\.00/);
  await expect(cell(page, 'B10')).toHaveText(/\$318,150\.75/);
  await expect(page.getByRole('combobox', { name: 'Name box' })).toHaveValue('B5');
  await expect(status(page)).toHaveText('Unsaved changes');

  const saved = await save(page);
  const wb = parseXlsx(saved);
  expect(cellAt(wb.sheets[0]!.cells, 3, 1)?.value).toBe(50000);
  expect(strFromU8(unzipSync(saved)['xl/workbook.xml']!)).toContain('fullCalcOnLoad="1"');
});

test('a formula is computed in the view and saved as a formula', async ({ page }) => {
  await open(page);
  await cell(page, 'H4').click();
  await page.keyboard.type('=B4*2');
  await page.keyboard.press('Tab');
  await expect(cell(page, 'H4')).toHaveText('96400');
  await expect(page.getByRole('combobox', { name: 'Name box' })).toHaveValue('I4');
  const saved = await save(page);
  expect(cellAt(parseXlsx(saved).sheets[0]!.cells, 3, 7)?.formula).toBe('B4*2');
});

test('F2 edits in place, Escape cancels, and the formula bar edits the same cell', async ({ page }) => {
  await open(page);
  await cell(page, 'A4').click();
  await page.keyboard.press('F2');
  await page.keyboard.type(' (est.)');
  await page.keyboard.press('Escape');
  await expect(cell(page, 'A4')).toHaveText('Jan 2026');

  await expect(bar(page)).toHaveValue('Jan 2026');
  await bar(page).fill('January');
  await bar(page).press('Enter');
  await expect(cell(page, 'A4')).toHaveText('January');
  await expect(page.getByRole('combobox', { name: 'Name box' })).toHaveValue('A5');
});

test('in editing mode (F2) the arrows and Ctrl+A stay in the cell', async ({ page }) => {
  await open(page);
  await cell(page, 'A4').click();
  await page.keyboard.press('F2');
  const editor = page.locator('.dp-cell-editor');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('X');
  await expect(editor).toHaveValue('Jan 20X26');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('March');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'A4')).toHaveText('March');
});

test('Delete clears the selection; undo brings it back', async ({ page }) => {
  await open(page);
  await cell(page, 'B4').click();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Delete');
  await expect(cell(page, 'B4')).toHaveText('');
  await expect(cell(page, 'B5')).toHaveText('');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'B4')).toHaveText(/\$48,200\.00/);
  await expect(cell(page, 'B5')).toHaveText(/\$51,900\.00/);
});

test('another sheet can be edited, and the save patches it', async ({ page }) => {
  await open(page);
  await page.getByRole('tab', { name: 'Data' }).click();
  await expect(page.locator('.dp-xl table')).toBeVisible();
  await cell(page, 'A2').click();
  await page.keyboard.type('Edited');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'A2')).toHaveText('Edited');
  const saved = await save(page);
  const wb = parseXlsx(saved);
  const index = wb.sheets.findIndex((s) => s.name === 'Data');
  expect(cellAt(wb.sheets[index]!.cells, 1, 0)?.value).toBe('Edited');
});

test('Viewing mode: the formula bar is read-only and typing changes nothing', async ({ page }) => {
  await open(page, 'budget.xlsx', '');
  await expect(bar(page)).toHaveCount(0);
  await cell(page, 'B4').click();
  await page.keyboard.type('1');
  await expect(cell(page, 'B4')).toHaveText(/\$48,200\.00/);
  await expect(page.locator('.dp-cell-editor')).toHaveCount(0);
});

test('OpenDocument spreadsheets are not editable', async ({ page }) => {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/budget.ods')}&theme=light&toolbar=1&edit=1&mode=edit`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await expect(page.locator('.dp-xl table')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Mode' })).toHaveCount(0);
});
