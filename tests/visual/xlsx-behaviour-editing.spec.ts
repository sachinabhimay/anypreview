import { expect, test, type Page } from './fixtures/test';
import { cellAt, parseXlsx } from '../../packages/core/src/index';
import { WorkbookBuilder, type SheetBuilder } from './fixtures/xlsx';
import { cell, edges, mustSpill, openWorkbook, spill } from './fixtures/xlsx-page';

/**
 * Excel editing, first behaviour checks (T1): values typed into workbooks built in the test,
 * overflow that follows the edits, undo / redo, and saves re-parsed with @anypreview/core.
 */

test.use({ viewport: { width: 1280, height: 900 } });

const LONG = 'A long report title that needs several columns';

async function open(page: Page, fn: (s: SheetBuilder) => void) {
  const wb = new WorkbookBuilder();
  fn(wb.sheet('Sheet1'));
  await openWorkbook(page, wb.build(), { query: '&edit=1&mode=edit' });
}
async function type(page: Page, ref: string, text: string) {
  await cell(page, ref).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}
async function save(page: Page) {
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.dp-toolbar__status')).toHaveText('Saved');
  const b64 = (await page.evaluate(() => window.__edit.savedBase64)).at(-1)!;
  return parseXlsx(Uint8Array.from(Buffer.from(b64, 'base64')));
}
const near = (a: number, b: number, tol = 2) => expect(Math.abs(a - b), `${a} ≈ ${b}`).toBeLessThanOrEqual(tol);

test('typing a value next to a title clips the title there', async ({ page }) => {
  await open(page, (s) => s.set('B2', LONG));
  expect((await mustSpill(page, 'B2')).box.right).toBeGreaterThan((await edges(page, 'D2')).right);
  await type(page, 'D2', '7');
  await expect(cell(page, 'D2')).toHaveText('7');
  await expect.poll(async () => Math.round((await mustSpill(page, 'B2')).box.right - (await edges(page, 'D2')).left)).toBeLessThanOrEqual(2);
});

test('clearing the value that blocked a title lets it spill again', async ({ page }) => {
  await open(page, (s) => s.set('B2', LONG).set('C2', 'x'));
  near((await mustSpill(page, 'B2')).box.right, (await edges(page, 'C2')).left);
  await cell(page, 'C2').click();
  await page.keyboard.press('Delete');
  await expect(cell(page, 'C2')).toHaveText('');
  await expect.poll(async () => (await mustSpill(page, 'B2')).box.right > (await edges(page, 'D2')).right).toBe(true);
});

test('a long value typed into a cell spills right, and is saved as text', async ({ page }) => {
  await open(page, (s) => s.set('A1', 'seed'));
  await type(page, 'B3', LONG);
  await expect(cell(page, 'B3')).toHaveText(LONG);
  const g = await mustSpill(page, 'B3');
  expect(g.shown.width).toBeCloseTo(g.text.width, 0);
  const wb = await save(page);
  const c = cellAt(wb.sheets[0]!.cells, 2, 1);
  expect(c?.type).toBe('string');
  expect(c?.value).toBe(LONG);
});

test('a typed formula with a text result spills', async ({ page }) => {
  await open(page, (s) => s.set('A1', 'Quarterly'));
  await type(page, 'B4', '=A1&" report for every region and team"');
  await expect(cell(page, 'B4')).toHaveText('Quarterly report for every region and team');
  await mustSpill(page, 'B4');
  const wb = await save(page);
  expect(cellAt(wb.sheets[0]!.cells, 3, 1)?.formula).toBe('A1&" report for every region and team"');
});

test('a typed number never spills', async ({ page }) => {
  await open(page, (s) => s.set('A1', 'seed'));
  await type(page, 'B2', '123456789012345678');
  await expect(cell(page, 'B2')).not.toHaveText('');
  await expect(spill(page, 'B2')).toHaveCount(0);
});

test('the cell editor replaces the overflow while it is open', async ({ page }) => {
  await open(page, (s) => s.set('B2', LONG));
  await mustSpill(page, 'B2');
  await cell(page, 'B2').dblclick();
  await expect(cell(page, 'B2').locator('textarea')).toBeVisible();
  await expect(spill(page, 'B2')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await mustSpill(page, 'B2');
});

test('editing a value, then saving: the re-parsed workbook has it, and the rest is kept', async ({ page }) => {
  await open(page, (s) => s.set('A1', 'Name').set('B1', 'Amount').set('A2', 'North').set('B2', 10).set('B3', { formula: 'B2*2', result: 20 }).merge('D1:E1'));
  await type(page, 'B2', '25');
  await expect(cell(page, 'B3')).toHaveText('50');
  const wb = await save(page);
  const s = wb.sheets[0]!;
  expect(cellAt(s.cells, 1, 1)?.value).toBe(25);
  expect(cellAt(s.cells, 2, 1)?.formula).toBe('B2*2');
  expect(cellAt(s.cells, 0, 0)?.value).toBe('Name');
  expect(s.merges).toEqual([expect.objectContaining({ r1: 0, c1: 3, r2: 0, c2: 4 })]);
});

test('undo and redo a typed value', async ({ page }) => {
  await open(page, (s) => s.set('B2', 'before'));
  await type(page, 'B2', 'after');
  await expect(cell(page, 'B2')).toHaveText('after');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'B2')).toHaveText('before');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(cell(page, 'B2')).toHaveText('after');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+y');
  await expect(cell(page, 'B2')).toHaveText('after');
});

test('undo brings back a title\'s overflow after a blocking value is typed', async ({ page }) => {
  await open(page, (s) => s.set('B2', LONG));
  await type(page, 'C2', 'x');
  await expect.poll(async () => Math.round((await mustSpill(page, 'B2')).box.right - (await edges(page, 'C2')).left)).toBeLessThanOrEqual(2);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'C2')).toHaveText('');
  await expect.poll(async () => (await mustSpill(page, 'B2')).box.right > (await edges(page, 'D2')).right).toBe(true);
});

test('an undone edit is not saved', async ({ page }) => {
  await open(page, (s) => s.set('B2', 1).set('B3', 2));
  await type(page, 'B2', '100');
  await type(page, 'B3', '200');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'B3')).toHaveText('2');
  const wb = await save(page);
  expect(cellAt(wb.sheets[0]!.cells, 1, 1)?.value).toBe(100);
  expect(cellAt(wb.sheets[0]!.cells, 2, 1)?.value).toBe(2);
});

test('copying an edited cell, and a total that follows it, copies what they show', async ({ page }) => {
  await open(page, (s) => s.set('B2', 100).set('B3', 5).set('B4', { formula: 'SUM(B2:B3)', result: 105 }));
  await type(page, 'B2', '500');
  await expect(cell(page, 'B4')).toHaveText('505');
  await cell(page, 'B2').click();
  await cell(page, 'B4').click({ modifiers: ['Shift'] });
  const text = await page.evaluate(() => {
    const data = new DataTransfer();
    const ev = new ClipboardEvent('copy', { bubbles: true, cancelable: true });
    // Firefox ignores clipboardData in the event's init dictionary; attach it directly.
    Object.defineProperty(ev, 'clipboardData', { value: data });
    document.activeElement!.dispatchEvent(ev);
    return data.getData('text/plain');
  });
  expect(text).toBe('500\r\n5\r\n505');
});

test('search in a sheet too long to draw whole finds edited text, and not the text it replaced', async ({ page }) => {
  await open(page, (s) => {
    for (let r = 1; r <= 2500; r++) s.set(`A${r}`, `row ${r}`);
    s.set('B2', 'before');
  });
  await type(page, 'B2', 'after');
  await page.getByRole('button', { name: 'Find in document' }).click();
  await page.locator('.dp-search__input').fill('after');
  await expect(page.locator('.dp-search__status')).toHaveText('1 of 1', { timeout: 15_000 });
  await page.locator('.dp-search__input').fill('before');
  await expect(page.locator('.dp-search__status')).toHaveText('No results', { timeout: 15_000 });
});
