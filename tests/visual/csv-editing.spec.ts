import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/** CSV editing (E2): the grid's keyboard model, clipboard, rows and columns, and lossless saving. */

const samples = join(import.meta.dirname, '../../apps/demo/public/samples');
const people = readFileSync(join(samples, 'people.csv'), 'utf8');

async function open(page: Page, file = 'people.csv', query = '&mode=edit') {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light&toolbar=1&edit=1${query}`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  // A large file reports "loaded" while the worker is still parsing it (100,000 rows in large.csv):
  // the grid follows, later on a busy machine. worker.spec gives the same file 20 s.
  await expect(page.getByRole('grid', { name: 'Table' })).toBeVisible({ timeout: 20_000 });
}
const grid = (page: Page) => page.getByRole('grid', { name: 'Table' });
/** A body cell by row and column (0-based, header excluded). */
const cell = (page: Page, r: number, c: number) => page.locator(`.dp-table td[data-cell="${r},${c}"]`);
const editor = (page: Page) => page.locator('.dp-cell-editor');
const saved = async (page: Page) => {
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.dp-toolbar__status')).toHaveText('Saved');
  const all = await page.evaluate(() => window.__edit.saved);
  return all[all.length - 1]!;
};
/** The original text with line `i` (0-based, header is 0) replaced. */
const withLine = (i: number, line: string) => people.split('\n').map((l, j) => (j === i ? line : l)).join('\n');

test('typing replaces a cell; Enter commits and moves down; only that line changes on save', async ({ page }) => {
  await open(page);
  await cell(page, 1, 1).click();
  await page.keyboard.type('Alan M. Turing');
  await expect(editor(page)).toHaveValue('Alan M. Turing');
  await page.keyboard.press('Enter');
  await expect(cell(page, 1, 1)).toHaveText('Alan M. Turing');
  await expect(cell(page, 2, 1)).toHaveAttribute('data-active', 'true');
  expect(await saved(page)).toBe(withLine(2, '2,Alan M. Turing,alan@example.com,Wilmslow,1936-05-28,99.1'));
});

test('Escape cancels; F2 edits keeping the text; arrows commit in typing mode only', async ({ page }) => {
  await open(page);
  await cell(page, 0, 3).click();
  await page.keyboard.type('Paris');
  await page.keyboard.press('Escape');
  await expect(cell(page, 0, 3)).toHaveText('London');

  await page.keyboard.press('F2');
  await page.keyboard.type(', UK');
  // In editing mode the arrows move the caret, so the cell stays open.
  await page.keyboard.press('ArrowLeft');
  await expect(editor(page)).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(cell(page, 0, 3)).toHaveText('London, UK');
  await expect(cell(page, 0, 4)).toHaveAttribute('data-active', 'true');

  await page.keyboard.type('1843-12-10');
  await page.keyboard.press('ArrowDown');
  await expect(cell(page, 0, 4)).toHaveText('1843-12-10');
  await expect(cell(page, 1, 4)).toHaveAttribute('data-active', 'true');
  // A field with a comma is quoted when saved.
  expect(await saved(page)).toBe(withLine(1, '1,Ada Lovelace,ada@example.com,"London, UK",1843-12-10,98.5'));
});

test('Alt+Enter adds a line break in the cell', async ({ page }) => {
  await open(page);
  await cell(page, 2, 3).click();
  await page.keyboard.press('F2');
  await page.keyboard.press('Alt+Enter');
  await page.keyboard.type('USA');
  await page.keyboard.press('Enter');
  await expect(cell(page, 2, 3)).toHaveText('New York, NY\nUSA');
  expect(await saved(page)).toBe(withLine(3, '3,Grace Hopper,grace@example.com,"New York, NY\nUSA",1952-01-01,97.3'));
});

test('Shift+arrows select a range; Delete clears it; undo brings it back', async ({ page }) => {
  await open(page);
  await cell(page, 0, 4).click();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(grid(page).locator('td[aria-selected="true"]')).toHaveCount(4);
  await page.keyboard.press('Delete');
  await expect(cell(page, 1, 5)).toHaveText('');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 1, 5)).toHaveText('99.1');
  await expect(cell(page, 0, 4)).toHaveText('1843-07-10');
});

/** A text box outside the viewer, to put text on the clipboard and read it back with real keys. */
async function scratch(page: Page) {
  await page.evaluate(() => {
    if (document.getElementById('scratch')) return;
    const t = document.createElement('textarea');
    t.id = 'scratch';
    Object.assign(t.style, { position: 'fixed', right: '0', bottom: '0', width: '200px', height: '60px', zIndex: '9' });
    document.body.append(t);
  });
  return page.locator('#scratch');
}
/** Put text on the clipboard by copying it from the scratch box. */
async function clip(page: Page, text: string) {
  const box = await scratch(page);
  await box.fill(text);
  await box.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+c');
}

test('pasting a block fills from the active cell; one value fills the selection', async ({ page }) => {
  await open(page);
  await clip(page, 'Rome\tx\nOslo\ty');
  await cell(page, 0, 3).click();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(cell(page, 0, 3)).toHaveText('Rome');
  await expect(cell(page, 1, 4)).toHaveText('y');

  await clip(page, '0');
  await cell(page, 3, 5).click();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(cell(page, 3, 5)).toHaveText('0');
  await expect(cell(page, 4, 5)).toHaveText('0');
  // A paste is one undo step.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 3, 5)).toHaveText('96.0');
  await expect(cell(page, 4, 5)).toHaveText('95.4');
});

test('copying a range puts tab-separated text on the clipboard; cut clears it', async ({ page }) => {
  await open(page);
  await cell(page, 0, 1).click();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('ControlOrMeta+c');
  const box = await scratch(page);
  await box.focus();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(box).toHaveValue('Ada Lovelace\nAlan Turing');

  await cell(page, 2, 3).click();
  await page.keyboard.press('ControlOrMeta+x');
  await expect(cell(page, 2, 3)).toHaveText('');
  await box.fill('');
  await box.focus();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(box).toHaveValue('New York, NY');
});

test('rows and columns can be inserted and deleted', async ({ page }) => {
  await open(page);
  await cell(page, 0, 0).click();
  await page.getByRole('button', { name: 'Insert row below' }).click();
  await page.keyboard.type('11');
  await page.keyboard.press('Enter');
  await expect(cell(page, 1, 0)).toHaveText('11');
  await page.getByRole('button', { name: 'Insert column right' }).click();
  await expect(page.locator('.dp-table thead th[scope="col"]')).toHaveCount(7);
  await cell(page, 2, 0).click();
  await page.getByRole('button', { name: 'Delete rows' }).click();
  await expect(cell(page, 2, 0)).toHaveText('3');
  const text = await saved(page);
  const lines = text.split('\n');
  expect(lines[0]).toBe('id,,name,email,city,joined,score');
  expect(lines[1]).toBe('1,,Ada Lovelace,ada@example.com,London,1843-07-10,98.5');
  expect(lines[2]).toBe('11,,,,,,');
  expect(lines[3]).toBe('3,,Grace Hopper,grace@example.com,"New York, NY",1952-01-01,97.3');
});

test('Viewing mode: the grid can be moved through and copied, not edited', async ({ page }) => {
  await open(page, 'people.csv', '');
  await expect(grid(page)).toHaveAttribute('aria-readonly', 'true');
  await expect(page.getByRole('button', { name: 'Insert row above' })).toHaveCount(0);
  await cell(page, 0, 1).click();
  await page.keyboard.press('ArrowDown');
  await expect(cell(page, 1, 1)).toHaveAttribute('data-active', 'true');
  await page.keyboard.type('x');
  await expect(editor(page)).toHaveCount(0);
  await expect(cell(page, 1, 1)).toHaveText('Alan Turing');
});

test('a large windowed file: Ctrl+End reaches the last row and it can be edited', async ({ page }) => {
  await open(page, 'large.csv');
  await cell(page, 0, 0).click();
  await page.keyboard.press('ControlOrMeta+End');
  const last = cell(page, 99_999, 5);
  await expect(last).toBeVisible();
  await expect(last).toHaveAttribute('data-active', 'true');
  await page.keyboard.type('refunded');
  await page.keyboard.press('Enter');
  await expect(last).toHaveText('refunded');
  const text = await saved(page);
  const original = readFileSync(join(samples, 'large.csv'), 'utf8');
  // Only the last line differs.
  const a = text.split('\n');
  const b = original.split('\n');
  expect(a.length).toBe(b.length);
  expect(a.filter((line, i) => line !== b[i])).toHaveLength(1);
  expect(a[100_000]).toMatch(/,refunded$/);
});
